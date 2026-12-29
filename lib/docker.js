// The only file that talks to Docker. Every space (one copy of an app with its files) gets its own closed network;
// HomeStall is the only other member.
import { execFile, spawn } from 'node:child_process';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

export const PREFIX = process.env.HOMESTALL_PREFIX || 'homestall';
const SELF = process.env.HOMESTALL_CONTAINER || os.hostname(), SUBNET = process.env.HOMESTALL_SUBNET || '10.213';
export const docker = (args, timeout = 60000) => new Promise((ok, bad) => execFile('docker', args, { timeout, maxBuffer: 1 << 24 }, (e, out, err) => e ? bad(Object.assign(new Error((err || e.message).trim().split('\n').slice(-3).join('\n')), { docker: true })) : ok(out.trim())));
// The data folder on this computer. Without one, files stay in Docker's own storage.
export let FILES = '';
const quiet = p => p.catch(() => null);
// Apps live in these networks. They must never talk to HomeStall itself, only answer it.
export const fromApp = address => (address || '').replace(/^::ffff:/, '').startsWith(`${SUBNET}.`);
export const names = id => ({ box: `${PREFIX}-app-${id}`, net: `${PREFIX}-net-${id}`, data: i => `${PREFIX}-${FILES ? 'files' : 'data'}-${id}-${i}` });
const OPEN = `${PREFIX}-internet`;

export async function checkEngine() {
  const v = await docker(['version', '--format', '{{.Server.Version}}']).catch(() => { throw new Error('Docker is not running, or HomeStall is not allowed to use it.'); });
  if (parseInt(v) < 28) throw new Error(`Docker ${v} is too old. HomeStall needs version 28 or newer to cut apps off from the internet.`);
  return v;
}
export function stream(args, onLine, timeout = 30 * 60000) { // long jobs: builds and downloads
  return new Promise((ok, bad) => {
    const p = spawn('docker', args, { timeout, env: { ...process.env, BUILDKIT_PROGRESS: 'plain' } }), tail = [];
    const feed = d => { for (const l of String(d).split(/\r?\n/)) if (l.trim()) { tail.push(l); if (tail.length > 40) tail.shift(); onLine(l); } };
    p.stdout.on('data', feed); p.stderr.on('data', feed); p.on('error', bad);
    p.on('close', c => c === 0 ? ok() : bad(new Error(tail.slice(-12).join('\n') || 'Docker stopped unexpectedly')));
  });
}
export async function joinNetwork(id, slot) {
  const { net } = names(id);
  if (!await quiet(docker(['network', 'inspect', net]))) await docker(['network', 'create', '--internal', '-o', 'com.docker.network.bridge.gateway_mode_ipv4=isolated', '--subnet', `${SUBNET}.${slot >> 4}.${(slot & 15) * 16}/28`, '--label', `${PREFIX}=1`, net]);
  await docker(['network', 'connect', net, SELF]).catch(e => { if (!/already exists|already connected/i.test(e.message)) throw e; });
}
export async function createBox(id, image, c) {
  const n = names(id); await quiet(docker(['rm', '-f', n.box]));
  const a = ['create', '--init', '--name', n.box, '--network', n.net, '--label', `${PREFIX}=1`, '--memory', `${c.memoryMb}m`, '--pids-limit', '1024', '--security-opt', 'no-new-privileges', '--cap-drop', 'NET_RAW', '--log-opt', 'max-size=5m', '--log-opt', 'max-file=2'];
  for (const [i, d] of c.data.entries()) a.push('-v', `${n.data(i)}:${d}`);
  for (const [k, v] of Object.entries({ PORT: c.port, ...(c.data.length && !c.image && { DATA_DIR: c.data[0] }), ...c.env, HOMESTALL: 1 })) a.push('-e', `${k}=${v}`);
  await docker([...a, image]);
  if (c.internet === true) {
    if (!await quiet(docker(['network', 'inspect', OPEN]))) await docker(['network', 'create', '-o', 'com.docker.network.bridge.enable_icc=false', '--subnet', `${SUBNET}.255.0/24`, '--label', `${PREFIX}=1`, OPEN]); // apps on it cannot see each other
    await docker(['network', 'connect', OPEN, n.box]);
  }
}
export const boxRunning = id => quiet(docker(['inspect', '-f', '{{.State.Running}}', names(id).box])).then(s => s === null ? null : s === 'true');
export const boxLog = id => new Promise(ok => execFile('docker', ['logs', '--tail', '80', names(id).box], { timeout: 10000 }, (e, o, x) => ok(`${o || ''}${x || ''}`.trim())));
export const stopBox = id => quiet(docker(['stop', '-t', '10', names(id).box]));
export const answers = (id, port) => new Promise(ok => { const r = http.get({ host: names(id).box, port, path: '/', timeout: 4000, agent: false }, x => { x.destroy(); ok(true); }); r.on('error', () => ok(false)); r.on('timeout', () => r.destroy()); });
export async function whyStopped(id) { const s = await quiet(docker(['inspect', '-f', '{{.State.OOMKilled}} {{.State.ExitCode}}', names(id).box])); return s?.startsWith('true') ? 'It ran out of memory.' : `It stopped by itself${s ? ` (code ${s.split(' ')[1]})` : ''}.`; }
export async function startBox(id, port, limit = 60000) {
  const end = Date.now() + limit; await docker(['start', names(id).box]).catch(e => { throw FILES && /mount/.test(e.message) && /no such file/i.test(e.message) ? gone() : e; });
  for (let i = 0; ; i++) {
    if (await answers(id, port)) return;
    if (i % 8 === 7 && await boxRunning(id) !== true) throw new Error(`The app stopped right after starting. ${await whyStopped(id)}\n${(await boxLog(id)).split('\n').slice(-8).join('\n')}`);
    if (Date.now() > end) { await stopBox(id); throw new Error(`The app did not answer on port ${port} within ${limit / 1000} seconds. Check "port" in homestall.json.`); }
    await sleep(Math.min(50 + i * 25, 400));
  }
}
export const dropBox = async id => { await stopBox(id); await quiet(docker(['rm', '-f', names(id).box])); }; // the files stay
const SPACE = `${PREFIX}-app-`;
export async function running() { return new Set((await docker(['ps', '--filter', `label=${PREFIX}=1`, '--format', '{{.Names}}'])).split('\n').filter(n => n.startsWith(SPACE)).map(n => n.slice(SPACE.length))); }
export async function memory() { const up = [...await running()]; if (!up.length) return {}; return Object.fromEntries((await docker(['stats', '--no-stream', '--format', '{{.Name}}|{{.MemUsage}}', ...up.map(k => SPACE + k)])).split('\n').map(l => { const [n, m] = l.split('|'); return [n.slice(SPACE.length), m.split(' / ')[0]]; })); }

// ---------- the data folder: <data folder>/<app>/<who>/files ----------
// HomeStall never has the folder open itself; short-lived helpers do each step, so it can be changed while HomeStall runs.
const placed = new Map(), SAFE = /^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*$/, before = (id, i) => `${PREFIX}-data-${id}-${i}`;
export function setFolder(p) { FILES = p; placed.clear(); }
const gone = () => new Error(`The data folder ${FILES} cannot be found. If it is on another disk, connect that disk and try again.`);
const bind = (src, dst, ro = '') => ['--mount', `type=bind,src=${src},dst=${dst}${ro}`];
const SUMS = 'sums() { (cd "$1" && find . -type f ! -name .homestall-copying -exec sha256sum {} + | sort); }; ';
async function onFolder(command, more = [], timeout = 60000) { try { return await docker(await helper([...bind(FILES, '/files'), ...more], `[ -e /files/.homestall ] || { echo GONE >&2; exit 9; }; ${command}`), timeout); } catch (e) { throw /GONE|bind source path does not exist/.test(e.message) ? gone() : e; } }
// A Docker volume that points at the folder: Docker then gives it the owner the app expects
export async function place(id, folder, n) {
  if (!FILES || placed.get(id) === n) return; if (!SAFE.test(folder)) throw new Error('Bad folder name');
  for (let i = 0; i < n; i++) {
    const last = `files${i ? `-${i + 1}` : ''}`, device = path.posix.join(FILES, folder, last), vol = names(id).data(i), now = await quiet(docker(['volume', 'inspect', '-f', '{{.Options.device}}', vol])); if (now === device) continue;
    await dropBox(id); if (now !== null) await docker(['volume', 'rm', vol]);
    const old = now === null && await quiet(docker(['volume', 'inspect', before(id, i)])) !== null; if (old) console.log(`Moving files to ${device}`);
    // Files from before there was a data folder are copied, compared, and only then used. The old volume stays as it was.
    await onFolder(`o=$(stat -c %u:%g /files); for d in ${path.dirname(folder)} ${folder}; do [ -d /files/$d ] || { mkdir /files/$d && chown $o /files/$d; } || exit 1; done; cd /files/${folder}; [ -d ${last} ] && exit 0; ${old ? `${SUMS} rm -rf ${last}.part; mkdir ${last}.part && cp -a /old/. ${last}.part/ && [ "$(sums /old)" = "$(sums ${last}.part)" ] && mv ${last}.part ${last}` : `mkdir ${last}`}`, old ? ['-v', `${before(id, i)}:/old:ro`] : [], 6 * 36e5);
    await docker(['volume', 'create', '--driver', 'local', '--opt', 'type=none', '--opt', 'o=bind', '--opt', `device=${device}`, '--label', `${PREFIX}=1`, vol]);
  }
  placed.set(id, n);
}
export async function unplace(id, n) { placed.delete(id); await dropBox(id); if (FILES) for (let i = 0; i < n; i++) await quiet(docker(['volume', 'rm', names(id).data(i)])); } // forgets where the files are, never the files
export async function folderInfo() { const [free, used] = (await onFolder("df -k /files | tail -1 | awk '{print $(NF-2)}'; du -sk /files | cut -f1", [], 300000)).split('\n').map(n => Number(n) * 1024); return { free, used }; }
// Makes an empty folder ready on this computer and returns the free space there. Never touches a folder that has something in it.
export async function newFolder(p) {
  const why = { NOTEMPTY: `${p} already has files in it. Choose a new or empty folder.`, NOTFOLDER: `${p} is not a folder.`, FAILED: `${p} could not be created.` };
  try {
    return 1024 * Number(await docker(await helper([...bind(path.posix.dirname(p), '/parent'), '-e', `NAME=${path.posix.basename(p)}`], 'cd /parent; d="./$NAME"; if [ -e "$d" ]; then [ -d "$d" ] || { echo NOTFOLDER >&2; exit 1; }; [ ! -e "$d/.homestall-copying" ] || find "$d" -mindepth 1 -delete; [ -z "$(ls -A "$d")" ] || { echo NOTEMPTY >&2; exit 1; }; else mkdir "$d" && chown "$(stat -c %u:%g .)" "$d" && chmod 700 "$d" || { echo FAILED >&2; exit 1; }; fi; touch "$d/.homestall-copying" || { echo FAILED >&2; exit 1; }; df -k "$d" | tail -1 | awk \'{print $(NF-2)}\'')));
  } catch (e) { const k = Object.keys(why).find(x => e.message.includes(x)); throw new Error(k ? why[k] : /bind source path does not exist/.test(e.message) ? `The folder ${path.posix.dirname(p)} does not exist on this computer.` : e.message); }
}
export const fillFolder = async p => { // from the current folder, or a first, empty one
  const end = 'echo "HomeStall keeps the files of your apps here. Keep this file." > /new/.homestall && rm /new/.homestall-copying';
  if (FILES) await onFolder(`${SUMS} cp -a /files/. /new/ && [ "$(sums /files)" = "$(sums /new)" ] && rm /new/.homestall-copying`, bind(p, '/new'), 12 * 36e5); else await docker(await helper(bind(p, '/new'), end));
};
export const emptyFolder = async p => quiet(docker(await helper(bind(p, '/new'), 'find /new -mindepth 1 -delete'), 600000)); // only for a move that did not finish

// ---------- files of a space, handled by a throwaway container that sees only those folders and no network ----------
let own; const image = async () => own ||= await docker(['inspect', '-f', '{{.Image}}', SELF]);
const helper = async (mounts, command, more = []) => ['run', '--rm', '--log-driver', 'none', ...more, '--network', 'none', '--security-opt', 'no-new-privileges', '--cap-drop', 'ALL', '--cap-add', 'CHOWN', '--cap-add', 'DAC_OVERRIDE', '--cap-add', 'FOWNER', '--label', `${PREFIX}=1`, ...mounts, await image(), 'sh', '-c', command];
export async function sizes(spaces) { // [{ key, folders }] -> { key: bytes }
  const m = spaces.flatMap(s => Array.from({ length: s.folders }, (_, i) => ['-v', `${names(s.key).data(i)}:/files/${s.key}/${i}:ro`])).flat(); if (!m.length) return {};
  return Object.fromEntries((await docker(await helper(m, 'cd /files && du -sk *'), 120000)).split('\n').map(l => { const [kb, k] = l.split('\t'); return [k, Number(kb) * 1024]; }));
}
const mounts = (id, n, ro = '') => Array.from({ length: n }, (_, i) => ['-v', `${names(id).data(i)}:/files/${i}${ro}`]).flat();
export async function saveFiles(id, folders, out) { // a .tar.gz with folders 0, 1, ...
  const p = spawn('docker', await helper(mounts(id, folders, ':ro'), 'tar -C /files -czf - .'), { stdio: ['ignore', 'pipe', 'pipe'] }); let err = ''; p.stderr.on('data', d => { err += d; }); out.on('close', () => p.kill());
  p.stdout.pipe(out, { end: false }); return new Promise((ok, bad) => { p.on('error', bad); p.on('close', c => c === 0 ? ok() : bad(new Error(err.trim() || 'Could not read the files'))); });
}
export async function checkFiles(id, folders, input) { return feedFiles(id, folders, input, "tar -tzf - > /tmp/list && [ -s /tmp/list ] && ! grep -qvE '^(\\./)?([0-7](/.*)?)?$' /tmp/list && ! grep -qE '(^|/)\\.\\.(/|$)' /tmp/list"); }
export async function putFiles(id, folders, input) { return feedFiles(id, folders, input, 'for d in /files/*; do find "$d" -mindepth 1 -maxdepth 1 -exec rm -rf {} +; done; tar -C /files -xzf -'); }
async function feedFiles(id, folders, input, command) {
  const p = spawn('docker', await helper(mounts(id, folders), command, ['-i']), { stdio: ['pipe', 'ignore', 'pipe'] }); let err = ''; p.stderr.on('data', d => { err += d; }); p.stdin.on('error', () => {}); input.pipe(p.stdin);
  return new Promise((ok, bad) => { input.on('error', bad); p.on('error', bad); p.on('close', c => c === 0 ? ok() : bad(new Error(err.trim() || 'That file is not a HomeStall copy'))); });
}
export async function removeBox(id, folders, withData, folder) {
  const n = names(id); await quiet(docker(['rm', '-f', n.box])); await quiet(docker(['network', 'disconnect', '-f', n.net, SELF])); await quiet(docker(['network', 'rm', n.net]));
  if (!withData) return; placed.delete(id);
  for (let i = 0; i < folders; i++) for (const v of new Set([n.data(i), before(id, i)])) await quiet(docker(['volume', 'rm', v]));
  if (FILES && SAFE.test(folder)) await onFolder(`rm -rf /files/${folder}; rmdir /files/${path.dirname(folder)} 2>/dev/null; true`, [], 600000);
}
export const removeImage = i => i?.startsWith(`${PREFIX}/`) ? quiet(docker(['image', 'rm', i])) : null;
