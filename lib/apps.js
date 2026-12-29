// Installing, updating, waking and sleeping apps.
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import * as D from './docker.js';
import { DATA, all, fail, folderName, get, meta, note, run, setMeta, slug } from './db.js';
import { checkConfig, inside, readRepo } from './manifest.js';

const ROOT = path.join(import.meta.dirname, '..'), WORK = path.join(DATA, 'work'), ICONS = path.join(DATA, 'icons');
export const BASE = Number(process.env.HOMESTALL_PORT || 4700), LAST = BASE + Number(process.env.HOMESTALL_PORTS || 20) - 1;
for (const d of [WORK, ICONS]) fs.mkdirSync(d, { recursive: true });
const row = a => a && { ...a, config: JSON.parse(a.config), previous: a.previous && JSON.parse(a.previous) };
export const app = id => row(get('SELECT * FROM apps WHERE id = ? AND removed = 0', String(id)));
export const apps = () => all('SELECT * FROM apps WHERE removed = 0 ORDER BY created').map(row);
export const keptApps = () => all('SELECT * FROM apps WHERE removed = 1 ORDER BY created').map(row);
const anyApp = id => row(get('SELECT * FROM apps WHERE id = ?', id));
const need = id => app(id) || (() => { throw fail(404, 'That app is not installed'); })();

// ---------- fetching a repo ----------
// Included apps are folders in apps/, or have their own repo listed in apps/repos.json
const REPOS = JSON.parse(fs.readFileSync(path.join(ROOT, 'apps', 'repos.json'), 'utf8'));
export function parseSource(s) {
  s = String(s ?? '').trim(); let m;
  if ((m = s.match(/^included:([a-z0-9-]+)$/)) && Object.hasOwn(REPOS, m[1])) return { ...parseSource(REPOS[m[1]].repo), source: s, name: m[1] };
  if (m) return { source: s, included: m[1], name: m[1] };
  let u; try { u = new URL(/^[\w-]+(\.[\w-]+)+\//.test(s) ? `https://${s}` : s); } catch { throw fail(400, 'Paste a link such as https://github.com/someone/their-app'); }
  if (u.protocol !== 'https:' || u.username || u.password) throw fail(400, 'Only https:// links to public repos work');
  let dir = '', branch = ''; const t = u.pathname.match(/^\/([^/]+\/[^/]+)\/(?:-\/)?tree\/([^/]+)\/?(.*)$/);
  if (t) { u.pathname = `/${t[1]}`; branch = decodeURIComponent(t[2]); dir = decodeURIComponent(t[3]).replace(/\/+$/, ''); }
  if (/^-|[^\w./-]|\.\./.test(branch) || /(^|\/)\.\.?(\/|$)|^\/|[\0\\]/.test(dir)) throw fail(400, 'That link is not valid');
  u.hash = u.search = ''; const repo = u.href.replace(/\/+$/, '');
  const known = !branch && !dir && Object.keys(REPOS).find(k => REPOS[k].repo.toLowerCase() === repo.replace(/\.git$/, '').toLowerCase()); if (known) s = `included:${known}`; // pasted link or tapped Get: the same app
  return { source: s, repo, branch, dir, name: (dir || repo).split('/').pop().replace(/\.git$/, '') };
}
const git = (args, cwd) => new Promise((ok, bad) => execFile('git', ['-c', 'core.symlinks=true', '-c', 'protocol.allow=never', '-c', 'protocol.https.allow=always', ...args], { cwd, timeout: 180000, env: { PATH: process.env.PATH, HOME: '/tmp', GIT_TERMINAL_PROMPT: '0' } }, (e, o, x) => e ? bad(fail(400, /not found|could not read Username|Authentication/i.test(x) ? 'Repo not found. Check the link, and that the repo is public.' : /Remote branch/.test(x) ? 'That branch does not exist' : 'Could not download that repo')) : ok(o.trim())));
const ours = f => !/[/\\](node_modules|data)([/\\]|$)/.test(f);
function folderVersion(dir) { const h = crypto.createHash('sha256'); for (const f of fs.readdirSync(dir, { recursive: true }).sort()) { const p = path.join(dir, f); if (ours(p.slice(dir.length)) && fs.statSync(p).isFile()) h.update(f).update(fs.readFileSync(p)); } return h.digest('hex').slice(0, 12); }
async function fetchRepo(source) {
  const s = parseSource(source), dir = fs.mkdtempSync(path.join(WORK, 'r-'));
  try {
    if (s.included) { const from = path.join(ROOT, 'apps', s.included); if (!fs.existsSync(from)) throw fail(404, 'No such included app'); fs.cpSync(from, dir, { recursive: true, filter: f => !/[/\\](node_modules|data)$/.test(f) }); return { ...s, tmp: dir, dir, version: folderVersion(dir) }; }
    await git(['clone', '-q', '--depth', '1', '--single-branch', ...(s.branch ? ['--branch', s.branch] : []), '--', s.repo, dir]);
    const version = (await git(['rev-parse', 'HEAD'], dir)).slice(0, 12); fs.rmSync(path.join(dir, '.git'), { recursive: true, force: true });
    const sub = path.join(dir, s.dir); if (!fs.existsSync(sub) || !fs.realpathSync(sub).startsWith(fs.realpathSync(dir))) throw fail(400, 'That folder does not exist in the repo');
    return { ...s, tmp: dir, dir: sub, version };
  } catch (e) { fs.rmSync(dir, { recursive: true, force: true }); throw e; }
}
export const included = () => Object.entries(REPOS).map(([k, r]) => ({ source: `included:${k}`, name: r.name, description: r.description })).concat(fs.readdirSync(path.join(ROOT, 'apps')).flatMap(n => { try { const { config } = readRepo(path.join(ROOT, 'apps', n), n); return [{ source: `included:${n}`, name: config.name, description: config.description }]; } catch { return []; } }));

// ---------- look first, then install ----------
const waiting = new Map(), jobs = new Map();
const drop = t => { const w = waiting.get(t); waiting.delete(t); if (w) fs.rmSync(w.tmp, { recursive: true, force: true }); };
export async function inspect(source, forApp) {
  const r = await fetchRepo(source); let info; try { info = readRepo(r.dir, r.name); } catch (e) { fs.rmSync(r.tmp, { recursive: true, force: true }); throw e; }
  const t = crypto.randomUUID(); waiting.set(t, { ...r, ...info, forApp }); setTimeout(drop, 30 * 60000, t).unref();
  return { ticket: t, config: info.config, missing: info.missing, version: r.version, from: r.repo || 'Included with HomeStall' };
}
// Settings an admin changed by hand stay as they are when the app is updated
const chosen = id => JSON.parse(meta(`chosen:${id}`) || '{}');
export async function checkUpdate(id) { const a = need(id), r = await inspect(a.source, id); if (r.version === a.version) { drop(r.ticket); newer.delete(id); return { current: true }; } r.config = r.missing ? { ...a.config } : { ...r.config, ...chosen(id) }; waiting.get(r.ticket).config = r.config; return { ...r, before: a.config }; }

// Which apps have a newer version? Only asks the git host for its latest version number.
export const newer = new Set();
export async function lookForUpdates() {
  const failed = [];
  await Promise.all(apps().map(async a => { try {
    const p = parseSource(a.source), v = p.included ? folderVersion(path.join(ROOT, 'apps', p.included)) : (await git(['ls-remote', '--', p.repo, p.branch ? `refs/heads/${p.branch}` : 'HEAD'])).slice(0, 12);
    if (v && v !== a.version) newer.add(a.id); else newer.delete(a.id);
  } catch { failed.push(a.config.name); } })); return { apps: [...newer], failed };
}
// Updates without questions, unless the new version wants something the admin has not agreed to
const differs = (a, b) => ['internet', 'keepAwake', 'data'].some(k => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
export const update = (ids, user) => Promise.all(ids.map(async id => {
  try {
    if (jobFor(id)?.state === 'working') return { id, busy: true };
    const a = need(id), r = await checkUpdate(id); if (r.current) return { id, current: true };
    if (differs(a.config, r.config)) { drop(r.ticket); newer.add(id); return { id, review: true }; }
    return { id, job: install(r.ticket, null, user) };
  } catch (e) { return { id, error: e.message }; }
}));

// ---------- spaces: one copy of an app with its own files ----------
export const spaces = app => all('SELECT s.*, u.name AS person FROM spaces s LEFT JOIN users u ON u.id = s.owner WHERE s.app = ? ORDER BY s.created', app);
const space = key => get('SELECT * FROM spaces WHERE key = ?', key);
const findSpace = (a, user) => a.files === 'private' ? get('SELECT * FROM spaces WHERE app = ? AND owner = ? AND former IS NULL', a.id, user.id) : get('SELECT * FROM spaces WHERE app = ? AND owner IS NULL AND former IS NULL', a.id);
function makeSpace(a, owner) {
  const used = new Set(all('SELECT slot FROM spaces').map(s => s.slot)); let slot = 1; while (used.has(slot)) slot++; if (slot >= 255 * 16) throw fail(400, 'HomeStall is full');
  const key = `${a.id}_${crypto.randomBytes(5).toString('hex')}`; // random, so a new person can never meet an old person's files
  run('INSERT INTO spaces (key, app, owner, slot, created, folder) VALUES (?, ?, ?, ?, ?, ?)', key, a.id, owner, slot, Date.now(), folderName(a.id, owner && get('SELECT name FROM users WHERE id = ?', owner).name)); return space(key);
}
// The one place that decides whose files a request sees
export const spaceFor = (a, user) => (findSpace(a, user) || makeSpace(a, a.files === 'private' ? user.id : null)).key;
export function health(a, user) { const s = findSpace(a, user); if (busy.has(a.id) || busy.has(s?.key)) return { state: 'updating' }; return s ? { state: s.error ? 'broken' : state(s.key).state, error: s.error } : { state: 'asleep' }; }

let chain = Promise.resolve(); // one build at a time, so a small computer stays usable
export function install(ticket, answers, user) {
  const w = waiting.get(ticket); if (!w) throw fail(410, 'This took too long. Please paste the link again.');
  if (w.missing && !w.forApp) w.config = checkConfig({ ...w.config, ...answers, files: answers?.files, image: undefined, icon: undefined }); else if (!w.forApp && answers?.files) w.config = checkConfig({ ...w.config, files: answers.files });
  if (w.forApp && jobFor(w.forApp)?.state === 'working') throw fail(409, 'This app is already being updated');
  waiting.delete(ticket);
  const job = { forApp: w.forApp, id: crypto.randomUUID(), state: 'working', step: 'Waiting for its turn', log: [] }; jobs.set(job.id, job); setTimeout(() => jobs.delete(job.id), 6 * 36e5).unref();
  chain = chain.then(() => build(w, job, user)).then(id => { job.state = 'done'; job.app = id; note(user.name, `${w.forApp ? 'updated' : 'installed'} ${w.config.name}`); }, e => { job.state = 'failed'; job.error = e.message.slice(0, 2000); note(user.name, `could not ${w.forApp ? 'update' : 'install'} ${w.config.name}`); if (!e.status) console.error('install failed:', e.message); }).finally(() => fs.rmSync(w.tmp, { recursive: true, force: true }));
  return job.id;
}
export const job = id => { const j = jobs.get(id); if (!j) throw fail(404, 'No such job'); return { ...j, log: j.log.slice(-60) }; };

export const jobFor = id => { const j = [...jobs.values()].findLast(x => x.forApp === id); return j && j.state !== 'done' ? { state: j.state, step: j.step, error: j.error } : undefined; };

const busy = new Set(); // apps being changed right now; nothing may start meanwhile
async function changing(id, work) {
  if (busy.has(id) || spaces(id).some(s => busy.has(s.key))) throw fail(409, 'This app is busy. Try again in a moment.'); busy.add(id);
  try { await Promise.all(spaces(id).map(s => state(s.key).starting?.catch(() => {}))); return await work(); } finally { busy.delete(id); }
}
async function changingSpace(a, key, work) { // only one person's copy; everyone else carries on
  if (busy.has(a.id) || busy.has(key)) throw fail(409, 'This app is busy. Try again in a moment.'); busy.add(key);
  try { await rest(key); await prepare(key, a); return await work(); } finally { busy.delete(key); }
}
const keepUp = id => { const a = app(id); if (a?.config.keepAwake) for (const s of spaces(id)) if (!s.former) wake(s.key).catch(e => console.error(id, e.message)); };
// Containers are rebuilt from the app's settings on the next visit; files are in volumes and stay
const dropAll = id => Promise.all(spaces(id).map(async s => { await D.dropBox(s.key); state(s.key).state = 'asleep'; run('UPDATE spaces SET error = NULL WHERE key = ?', s.key); }));
const save = (id, v) => run('UPDATE apps SET config = ?, version = ?, image = ?, previous = ? WHERE id = ?', JSON.stringify(v.config), v.version, v.image, v.previous ? JSON.stringify(v.previous) : null, id);
const short = a => ({ config: a.config, version: a.version, image: a.image });

async function build(w, job, user) {
  const old = w.forApp && need(w.forApp), c = w.config, log = l => { job.log.push(l.slice(0, 300)); if (job.log.length > 400) job.log.shift(); };
  const kept = !old && row(get('SELECT * FROM apps WHERE source = ? AND removed = 1', w.source)); // installed before, files kept: everyone gets theirs back
  if (kept && c.data.length < kept.config.data.length) throw fail(400, 'Files kept from this app do not fit the new version. Delete them under Manage first.');
  let id = old?.id || kept?.id; if (!id) { const base = slug(c.name) || 'app'; id = base; for (let i = 2; anyApp(id); i++) id = `${base}-${i}`; }
  const taken = new Set(apps().map(a => a.port)); let port = old?.port; if (!port) { for (port = BASE + 1; taken.has(port); port++); if (port > LAST) throw fail(400, `HomeStall is full (${LAST - BASE} apps). Remove one, or see "More apps" in the README.`); }
  const image = c.image || `${D.PREFIX}/${id}:${w.version}`;
  if (c.image) { job.step = 'Downloading the app'; await D.stream(['pull', image], log); } else { job.step = 'Building the app. The first time can take several minutes'; await D.stream(['build', '--pull', '-t', image, '--label', `${D.PREFIX}=1`, w.dir], log); }
  job.step = 'Starting it';
  if (old && c.data.length < old.config.data.length) throw fail(400, 'The new version keeps fewer folders than the old one, so files could be lost. Not updated.');
  await changing(id, async () => {
    if (old) { await dropAll(id); save(id, { config: c, version: w.version, image, previous: old.image === image ? old.previous : short(old) }); }
    else if (kept) run('UPDATE apps SET removed = 0, port = ?, config = ?, version = ?, image = ?, previous = NULL WHERE id = ?', port, JSON.stringify(c), w.version, image, id);
    else run('INSERT INTO apps (id, port, source, config, version, image, previous, created, files) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)', id, port, w.source, JSON.stringify(c), w.version, image, Date.now(), c.files);
    const key = spaceFor(app(id), user), s = state(key);
    try { s.state = 'starting'; await prepare(key, app(id)); await D.startBox(key, c.port, 120000); s.state = 'awake'; s.last = Date.now(); } catch (e) {
      s.state = 'asleep'; if (old) { log('Going back to the version that worked'); await D.dropBox(key); save(id, { ...short(old), previous: old.previous }); } else if (kept) { await D.removeBox(key, 0, false, space(key)?.folder); putAway(id); } else { await D.removeBox(key, c.data.length, true, space(key)?.folder); run('DELETE FROM apps WHERE id = ?', id); }
      if (image !== old?.image) await D.removeImage(image); throw e;
    }
    if (old?.previous && ![image, old.image].includes(old.previous.image)) await D.removeImage(old.previous.image);
    const icon = c.icon && inside(w.dir, c.icon); if (icon && fs.statSync(icon).size < 4e6) fs.copyFileSync(icon, path.join(ICONS, id)); newer.delete(id);
  });
  keepUp(id); changed(); return id;
}
const putAway = id => { run('UPDATE apps SET removed = 1, everyone = 0, previous = NULL, port = (SELECT min(0, min(port)) - 1 FROM apps) WHERE id = ?', id); run('DELETE FROM grants WHERE app = ?', id); };
export const goBack = id => { const a = need(id); if (!a.previous) throw fail(400, 'There is no earlier version'); return changing(id, async () => { await dropAll(id); save(id, { ...a.previous, previous: short(a) }); }); };
export async function settings(id, { internet, keepAwake, sleepAfterMinutes, files, everyone }, user) {
  const now = Object.entries({ internet, keepAwake, sleepAfterMinutes }).filter(([, v]) => v !== undefined);
  if (everyone !== undefined) run('UPDATE apps SET everyone = ? WHERE id = ?', everyone === true ? 1 : 0, id); if ([internet, keepAwake, sleepAfterMinutes, files].every(x => x === undefined)) return;
  const a = need(id), c = checkConfig({ ...a.config, ...(internet !== undefined && { internet }), ...(keepAwake !== undefined && { keepAwake }), ...(sleepAfterMinutes !== undefined && { sleepAfterMinutes }) });
  await changing(id, async () => {
    if (files !== undefined && files !== a.files) {
      if (!['private', 'shared'].includes(files) || !c.data.length) throw fail(400, 'This app does not keep files');
      const now = spaces(id).filter(s => !s.former);
      if (files === 'private') { for (const s of now) run('UPDATE spaces SET owner = ? WHERE key = ?', user.id, s.key); }
      else { if (now.some(s => s.owner !== user.id)) throw fail(400, 'Other people already have private files in this app, so it cannot be shared. Their files stay private.'); for (const s of now) run('UPDATE spaces SET owner = NULL WHERE key = ?', s.key); }
      run('UPDATE apps SET files = ? WHERE id = ?', files, id);
    }
    if ((c.internet === true) !== (a.config.internet === true) || (files !== undefined && files !== a.files)) await dropAll(id); // also closes pages others still have open
    run('UPDATE apps SET config = ? WHERE id = ?', JSON.stringify(c), id); if (now.length) setMeta(`chosen:${id}`, JSON.stringify({ ...chosen(id), ...Object.fromEntries(now) }));
  }); keepUp(id);
}
export async function remove(id, withData) {
  const a = need(id);
  await changing(id, async () => { for (const s of spaces(id)) { await D.removeBox(s.key, a.config.data.length, withData, space(s.key)?.folder); live.delete(s.key); } if (withData || !a.config.data.length) run('DELETE FROM apps WHERE id = ?', id); else putAway(id); });
  fs.rmSync(path.join(ICONS, id), { force: true }); await D.removeImage(a.image); await D.removeImage(a.previous?.image); newer.delete(id); setMeta(`chosen:${id}`, '{}'); for (const [k, j] of jobs) if (j.forApp === id) jobs.delete(k); changed();
}
export async function deleteKept(id) { still(); const a = anyApp(id); if (!a?.removed) throw fail(404, 'Not found'); for (const s of spaces(id)) { await D.removeBox(s.key, a.config.data.length, true, space(s.key)?.folder); live.delete(s.key); } run('DELETE FROM apps WHERE id = ?', id); return a.config.name; }
// Someone leaves. Their files are deleted, or kept closed: nobody can open a former person's space.
export async function leave(personId, name, deleteFiles) {
  still();
  for (const s of all('SELECT * FROM spaces WHERE owner = ?', personId)) {
    if (deleteFiles) await deleteSpace(s); else { await D.dropBox(s.key); state(s.key).state = 'asleep'; run('UPDATE spaces SET owner = NULL, former = ? WHERE key = ?', name, s.key); }
  }
}
async function deleteSpace(s) { await state(s.key).starting?.catch(() => {}); await D.removeBox(s.key, anyApp(s.app).config.data.length, true, space(s.key)?.folder); live.delete(s.key); run('DELETE FROM spaces WHERE key = ?', s.key); }
export async function deleteFormer(key) { still(); const s = space(key); if (!s?.former) throw fail(404, 'Not found'); await deleteSpace(s); return s; }
export const iconFile = id => { const f = path.join(ICONS, id); return app(id) && fs.existsSync(f) ? f : null; };

// ---------- moving all files to another folder ----------
const FOLDER = path.join(DATA, 'folder'); // the installer reads this file too
let move = null; export const moving = () => move;
export const still = () => { if (move?.state === 'working') throw fail(409, 'Files are being moved to another folder. Try again when that is done.'); };
export function checkPath(p) {
  p = String(p ?? '').trim().replace(/\/+$/, ''); if (!p.startsWith('/') || p.length < 2) throw fail(400, 'Enter the full path of the folder, starting with /');
  if (p.length > 300 || /[\0-\x1f\x7f,:"]/.test(p) || path.posix.normalize(p) !== p || p.endsWith('/..')) throw fail(400, 'That path has characters that cannot be used');
  if (/^\/(proc|sys|dev|etc|run|boot|bin|sbin|lib|lib64|usr|var\/lib\/docker)(\/|$)/.test(p)) throw fail(400, 'That is a system folder. Choose another one.');
  if (p === D.FILES) throw fail(400, 'That is the folder in use now'); if (D.FILES && (p.startsWith(`${D.FILES}/`) || D.FILES.startsWith(`${p}/`))) throw fail(400, 'The new folder cannot be inside the current one, or the other way round'); return p;
}
export function moveFolder(target, user) {
  const p = checkPath(target); still(); const from = D.FILES, m = move = { state: 'working', step: 'Waiting for its turn', to: p, from };
  chain = chain.then(async () => {
    const ids = apps().map(a => a.id), list = all('SELECT key, app FROM spaces'); if (ids.some(id => busy.has(id)) || list.some(s => busy.has(s.key))) throw new Error('An app is busy. Try again in a moment.'); ids.forEach(id => busy.add(id)); let made = false;
    try {
      m.step = 'Checking the new folder'; const used = from ? (await D.folderInfo()).used : 0, free = await D.newFolder(p); made = true; if (used * 1.05 > free) throw new Error('There is not enough free space there.');
      m.step = 'Stopping apps'; for (const s of list) { await rest(s.key); await D.dropBox(s.key); }
      m.step = 'Copying and checking files'; await D.fillFolder(p); D.setFolder(p); for (const s of list) await place(s.key);
      fs.writeFileSync(`${FOLDER}.new`, p); fs.renameSync(`${FOLDER}.new`, FOLDER);
    } catch (e) { if (D.FILES === p) { for (const s of list) await D.unplace(s.key, 8); D.setFolder(from); } if (made) await D.emptyFolder(p); throw e; } finally { ids.forEach(id => busy.delete(id)); ids.forEach(keepUp); }
  }).then(() => { m.state = 'done'; note(user.name, `moved all app files to ${p}`); }, e => { m.state = 'failed'; m.error = e.message.slice(0, 1000); note(user.name, 'could not move the app files. Nothing was changed'); });
}

// ---------- a copy of your files ----------
export function ownFiles(id, user) { const a = need(id); if (!a.config.data.length) throw fail(400, 'This app does not keep files'); if (a.files === 'shared' && !user.admin) throw fail(403, 'These files belong to everyone. Ask an admin for a copy.'); return { a, key: spaceFor(a, user) }; }
export async function download(id, user, out) { const { a, key } = ownFiles(id, user); await place(key); await changingSpace(a, key, () => D.saveFiles(key, a.config.data.length, out)); keepUp(id); }
export async function restore(id, user, input) {
  const { a, key } = ownFiles(id, user), n = a.config.data.length, dir = fs.mkdtempSync(path.join(WORK, 'c-')), sent = path.join(dir, 'new'), safety = path.join(dir, 'old');
  try {
    await place(key); await pipeline(input, fs.createWriteStream(sent)); await D.checkFiles(key, n, fs.createReadStream(sent)).catch(() => { throw fail(400, 'That file is not a copy made by HomeStall. Nothing was changed.'); });
    await changingSpace(a, key, async () => {
      const out = fs.createWriteStream(safety); await D.saveFiles(key, n, out); await new Promise(ok => out.end(ok));
      try { await D.putFiles(key, n, fs.createReadStream(sent)); } catch (e) { await D.putFiles(key, n, fs.createReadStream(safety)); throw e; }
    }); keepUp(id);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// ---------- awake, asleep, broken ----------
const live = new Map(), MINUTE = Number(process.env.HOMESTALL_MINUTE_MS || 60000); // shorter in tests
export const state = key => { if (!live.has(key)) live.set(key, { state: 'asleep', last: 0, open: 0, misses: 0 }); return live.get(key); };
const broken = (key, why) => { state(key).state = 'asleep'; run('UPDATE spaces SET error = ? WHERE key = ?', why.slice(0, 1500), key); };
const place = key => { const s = space(key); return D.place(key, s.folder, anyApp(s.app).config.data.length); };
async function prepare(key, a) { if (await D.boxRunning(key) === null) { await D.joinNetwork(key, space(key).slot); await place(key); await D.createBox(key, a.image, a.config); } }
async function rest(key) { await state(key).starting?.catch(() => {}); state(key).state = 'asleep'; await D.stopBox(key); }
export function wake(key) {
  const s = state(key), sp = space(key), a = need(sp?.app); s.last = Date.now();
  if (busy.has(a.id) || busy.has(key)) return Promise.reject(fail(503, move?.state === 'working' ? 'Files are being moved to another folder. Try again when that is done.' : 'This app is being updated. Try again in a moment.'));
  if (s.state === 'awake') return Promise.resolve();
  return s.starting ||= (async () => {
    s.state = 'starting';
    try { await s.stopping; if (sp.error) await D.stopBox(key); await prepare(key, a); await D.startBox(key, a.config.port); s.state = 'awake'; s.last = Date.now(); s.misses = 0; if (sp.error) run('UPDATE spaces SET error = NULL WHERE key = ?', key); } catch (e) { broken(key, e.message); throw e; } finally { s.starting = null; }
  })();
}
async function sleepNow(key) { const s = state(key); if (s.state !== 'awake') return; s.state = 'asleep'; s.stopping = D.stopBox(key); await s.stopping; s.stopping = null; }
export const putToSleep = async (id, user) => { const a = need(id), key = spaceFor(a, user); if (!busy.has(id) && !busy.has(key)) await sleepNow(key); };
// The app went away while someone was using it
export async function lost(key) { const s = state(key); if (s.state !== 'awake' || await D.boxRunning(key) === true) return; const why = await D.whyStopped(key); if (s.state === 'awake' && space(key) && !busy.has(space(key).app)) broken(key, why); }
export async function restart(id, user) { const a = need(id), key = spaceFor(a, user); if (busy.has(id) || busy.has(key)) throw fail(409, 'This app is busy. Try again in a moment.'); await rest(key); await wake(key); }
// For the admin: every person's copy of an app at once
export function together(a) { const l = spaces(a.id).filter(s => !s.former).map(s => s.error ? 'broken' : state(s.key).state), has = x => l.filter(s => s === x).length; return { copies: l.length, running: has('awake'), broken: has('broken'), state: busy.has(a.id) ? 'updating' : ['broken', 'starting', 'awake'].find(has) || 'asleep' }; }
export const stopAll = async id => changing(need(id).id, () => Promise.all(spaces(id).map(async s => { await rest(s.key); run('UPDATE spaces SET error = NULL WHERE key = ?', s.key); })));
export async function restartAll(id, user) {
  const on = spaces(id).filter(s => !s.former && (s.error || state(s.key).state === 'awake')).map(s => s.key); if (!on.length) on.push(spaceFor(need(id), user));
  await changing(id, () => Promise.all(on.map(rest))); const r = await Promise.allSettled(on.map(wake)), bad = r.find(x => x.status === 'rejected'); if (bad) throw bad.reason;
}
async function tidy() {
  const list = all('SELECT key, app, error FROM spaces').filter(s => state(s.key).state === 'awake'); if (!list.length) return; const config = new Map(apps().map(a => [a.id, a.config])), up = await D.running();
  await Promise.all(list.map(async ({ key, app: id, error }) => {
    const s = state(key), c = config.get(id); if (s.state !== 'awake' || busy.has(id) || busy.has(key) || !c) return;
    if (!up.has(key)) return lost(key);
    if (!c.keepAwake && s.open <= 0 && Date.now() - s.last > c.sleepAfterMinutes * MINUTE) return sleepNow(key);
    // Only reported, never stopped: it may be in the middle of long work
    if (await D.answers(key, c.port)) { s.misses = 0; if (error) run('UPDATE spaces SET error = NULL WHERE key = ?', key); } else if (s.state === 'awake' && ++s.misses === 6) run('UPDATE spaces SET error = ? WHERE key = ?', 'It is running but has not answered for a while. It may be busy, or stuck. Restart it if this does not pass.', key);
  }));
}
// For the admin's overview: who has a space and how it is doing, never what is in it
export async function overview() {
  for (const s of all('SELECT key FROM spaces')) await place(s.key).catch(e => console.error(e.message));
  const list = [...apps(), ...keptApps()], [mem, size] = await Promise.all([D.memory().catch(() => ({})), D.sizes(list.flatMap(a => a.config.data.length ? spaces(a.id).map(s => ({ key: s.key, folders: a.config.data.length })) : [])).catch(() => ({}))]);
  return list.map(a => ({ id: a.id, name: a.config.name, removed: !!a.removed, files: a.config.data.length ? a.files : 'none', spaces: spaces(a.id).map(s => ({ key: s.former ? s.key : undefined, who: s.former || s.person || 'Everyone', former: !!s.former, state: s.error ? 'broken' : state(s.key).state, memory: mem[s.key] || null, bytes: size[s.key] ?? null })) }));
}
let changed = () => {};
export async function start(onChange) {
  changed = onChange; for (const f of fs.readdirSync(WORK)) fs.rmSync(path.join(WORK, f), { recursive: true, force: true }); const chosenFolder = fs.existsSync(FOLDER) ? fs.readFileSync(FOLDER, 'utf8') : process.env.HOMESTALL_FILES || ''; D.setFolder(chosenFolder); if (chosenFolder) fs.writeFileSync(FOLDER, chosenFolder);
  for (const s of all('SELECT key FROM spaces')) await place(s.key).catch(e => broken(s.key, e.message)); const up = await D.running();
  for (const a of apps()) for (const s of spaces(a.id)) try { if (await D.boxRunning(s.key) !== null) await D.joinNetwork(s.key, s.slot); state(s.key).state = up.has(s.key) && !s.error ? 'awake' : 'asleep'; state(s.key).last = Date.now(); if (a.config.keepAwake && !s.former) wake(s.key).catch(e => console.error(a.id, e.message)); } catch (e) { console.error(`${a.id}: ${e.message}`); }
  let going = false; setInterval(async () => { if (going) return; going = true; try { await tidy(); } catch (e) { console.error(e.message); } finally { going = false; } }, MINUTE / 6).unref();
}
