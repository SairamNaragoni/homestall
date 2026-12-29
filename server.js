import fs from 'node:fs';
import path from 'node:path';
import QRCode from 'qrcode';
import * as A from './lib/apps.js';
import * as auth from './lib/auth.js';
import * as certs from './lib/certs.js';
import { all, fail, get, meta, note, setMeta } from './lib/db.js';
import { FILES, boxLog, checkEngine, folderInfo } from './lib/docker.js';
import { listen, openGate, recheck } from './lib/gate.js';

const PUBLIC = path.join(import.meta.dirname, 'public'), TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json', '.crt': 'application/x-x509-ca-cert' };
const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; manifest-src 'self'; font-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";
if (process.argv[2] === 'new-password') { // docker exec homestall node server.js new-password EMAIL
  const u = auth.findUser(process.argv[3]) || get('SELECT id, name FROM users WHERE name = ?', process.argv[3] || ''); if (!u) { console.error(`No one is called "${process.argv[3] || ''}". People: ${all('SELECT name FROM users').map(x => x.name).join(', ') || 'none yet'}`); process.exit(1); }
  console.log(`New password for ${u.name}: ${await auth.resetPassword(u.id)}\nAll their devices were signed out. Sign in, then change it under your name.`); process.exit(0);
}
await checkEngine().catch(e => { console.error(e.message); process.exit(1); });
if (certs.isHome(process.env.HOMESTALL_IP || '')) setMeta('ip', process.env.HOMESTALL_IP);
const leaf = certs.start([meta('ip') || '']), tlsOptions = { ...leaf, SNICallback: certs.pick };

const body = req => new Promise((ok, bad) => { let n = 0; const b = []; req.on('data', d => { n += d.length; if (n > 1e5) { bad(fail(413, 'Too much data')); req.destroy(); } else b.push(d); }); req.on('end', () => { try { ok(b.length ? JSON.parse(Buffer.concat(b)) : {}); } catch { bad(fail(400, 'Bad request')); } }); req.on('error', bad); });
const view = (a, user) => ({ id: a.id, port: a.port, name: a.config.name, description: a.config.description, icon: !!A.iconFile(a.id), files: a.config.data.length ? a.files : 'none', ...A.health(a, user), ...(user.admin && { version: a.version, source: a.source, config: a.config, folder: FILES && a.config.data.length ? `${FILES}/${a.id}` : undefined, all: A.together(a), job: A.jobFor(a.id), canGoBack: !!a.previous, everyone: !!a.everyone, update: A.newer.has(a.id) }) });
const signedIn = u => u || (() => { throw fail(401, 'Please sign in'); })(), admin = u => signedIn(u).admin ? u : (() => { throw fail(403, 'Only an admin can do this'); })();
const mine = (u, id) => { const a = A.app(id); if (!a || !auth.mayOpen(signedIn(u), id)) throw fail(404, 'That app does not exist'); return a; };
const control = (u, id) => { const a = mine(u, id); if (a.files !== 'private' && !u.admin) throw fail(403, 'Everyone uses this app together, so only an admin can do this'); return a; };

// Who may call what: open = anyone, user = signed in, admin = admins only.
// "METHOD /path": [who, handler({ user, params, data, req, res })]
const routes = {
  'GET /api/state': ['open', ({ user }) => ({ setup: auth.needsSetup(), signup: auth.signupOpen(), user, ip: meta('ip') || null, ...(user?.admin && { folder: FILES || undefined, moving: A.moving() || undefined }), port: A.BASE, apps: user ? A.apps().filter(a => auth.mayOpen(user, a.id)).map(a => view(a, user)) : [] })],
  'POST /api/setup': ['open', async ({ data, req, res }) => { const id = await auth.setup(data); res.setHeader('set-cookie', auth.startSession(id, req)); note(auth.person(id).name, 'set up HomeStall'); }],
  'POST /api/signup': ['open', async ({ data, req, res }) => { const id = await auth.signUp(data, req.socket.remoteAddress); res.setHeader('set-cookie', auth.startSession(id, req)); note(auth.person(id).name, 'created an account'); }],
  'POST /api/login': ['open', async ({ data, req, res }) => { res.setHeader('set-cookie', auth.startSession(await auth.login(data, req.socket.remoteAddress), req)); }],
  'POST /api/logout': ['open', ({ req, res }) => { auth.logout(req); res.setHeader('set-cookie', auth.endCookie); }],
  'POST /api/link': ['open', ({ data }) => ({ kind: auth.linkKind(data.token) })],
  'POST /api/join': ['open', async ({ data, req, res }) => { const kind = auth.linkKind(data.token), id = await auth.useLink(data); res.setHeader('set-cookie', auth.startSession(id, req)); if (kind === 'invite') note(auth.person(id).name, 'joined'); }],

  'GET /api/profile': ['user', ({ user }) => auth.profile(user.id)],
  'POST /api/profile': ['user', ({ user, data }) => auth.saveProfile(user.id, data)],
  'POST /api/password': ['user', async ({ user, data, req, res }) => { await auth.changePassword(user.id, data); res.setHeader('set-cookie', auth.startSession(user.id, req)); }],
  'POST /api/device': ['user', ({ user, data }) => link(auth.makeLink({ user: user.id, minutes: 5 }), data)],
  'GET /api/devices': ['user', ({ user, req }) => auth.devices(user.id, req)],
  'DELETE /api/devices/:id': ['user', ({ user, params }) => { auth.signOutDevice(user.id, params.id); }],
  'POST /api/apps/:id/start': ['user', async ({ user, params }) => { await A.wake(A.spaceFor(mine(user, params.id), user)).catch(e => { throw e.status ? e : fail(502, e.message); }); }],
  'POST /api/apps/:id/restart': ['user', async ({ user, params }) => { control(user, params.id); await A.restart(params.id, user).catch(e => { throw e.status ? e : fail(502, e.message); }); }],
  'POST /api/apps/:id/sleep': ['user', ({ user, params }) => { control(user, params.id); return A.putToSleep(params.id, user); }],
  'GET /api/apps/:id/log': ['user', async ({ user, params }) => ({ log: await boxLog(A.spaceFor(control(user, params.id), user)) })], // your own copy only
  'GET /api/apps/:id/copy': ['user', async ({ user, params, req, res }) => {
    if (!['same-origin', 'none', undefined].includes(req.headers['sec-fetch-site'])) throw fail(403, 'Not allowed');
    mine(user, params.id); A.ownFiles(params.id, user); res.setHeader('content-type', 'application/gzip'); res.setHeader('content-disposition', `attachment; filename="${params.id}-${new Date().toISOString().slice(0, 10)}.tar.gz"`);
    try { await A.download(params.id, user, res); res.end(); } catch (e) { if (!res.headersSent) { res.removeHeader('content-type'); res.removeHeader('content-disposition'); } throw e; }
  }],
  'POST /api/apps/:id/restore': ['user', async ({ user, params, req }) => { mine(user, params.id); await A.restore(params.id, user, req); }],

  'POST /api/invite': ['admin', ({ data }) => { if (!Array.isArray(data.apps)) throw fail(400, 'Bad app list'); return link(auth.makeLink({ apps: data.apps.map(String).slice(0, 100), minutes: 1440 }), data); }],
  'POST /api/signups': ['admin', ({ user, data }) => { auth.setSignup(data.open === true); note(user.name, `switched new accounts ${data.open === true ? 'on' : 'off'}`); }],
  'GET /api/people': ['admin', () => auth.people()],
  'POST /api/people/:id/apps': ['admin', ({ user, params, data }) => { const p = auth.person(params.id); auth.setGrants(p.id, data.apps); note(user.name, `changed which apps ${p.name} may open`); }],
  'POST /api/people/:id/role': ['admin', ({ user, params, data }) => { const p = auth.setRole(params.id, data.role); note(user.name, `made ${p.name} ${data.role === 'admin' ? 'an admin' : 'a user'}`); }],
  'DELETE /api/people/:id': ['admin', async ({ user, params, data }) => { const p = auth.mayRemove(params.id, user.id); A.still(); auth.lockOut(p.id); recheck(); await A.leave(p.id, p.name, data.deleteFiles === true); auth.removePerson(p.id); note(user.name, `removed ${p.name}${data.deleteFiles === true ? ' and deleted their files' : ''}`); }],
  'GET /api/overview': ['admin', () => A.overview()],
  'GET /api/storage': ['admin', async () => ({ folder: FILES || null, ...(FILES && await folderInfo().catch(e => ({ error: e.message }))) })],
  'POST /api/storage': ['admin', ({ user, data }) => { A.moveFolder(data.folder, user); }],
  'GET /api/activity': ['admin', () => all('SELECT * FROM activity ORDER BY at DESC LIMIT 100')],
  'POST /api/spaces/:id/delete': ['admin', async ({ user, params }) => { const s = await A.deleteFormer(params.id); note(user.name, `deleted files left by ${s.former}`); }],
  'POST /api/kept/:id/delete': ['admin', async ({ user, params }) => { note(user.name, `deleted the kept files of ${await A.deleteKept(params.id)}`); }],
  'GET /api/included': ['admin', () => A.included()],
  'POST /api/inspect': ['admin', ({ data }) => A.inspect(data.source)],
  'POST /api/install': ['admin', ({ user, data }) => ({ job: A.install(String(data.ticket), data.answers, user) })],
  'GET /api/jobs/:id': ['admin', ({ params }) => A.job(params.id)],
  'POST /api/update': ['admin', async ({ user, data }) => { if (data.id) return { apps: await A.update([String(data.id)], user) }; const { apps, failed } = await A.lookForUpdates(); return { apps: await A.update(apps, user), failed }; }],
  'POST /api/manage/:id/stop': ['admin', async ({ user, params }) => { await A.stopAll(params.id); note(user.name, `stopped ${A.app(params.id).config.name}`); }],
  'POST /api/manage/:id/restart': ['admin', async ({ user, params }) => { await A.restartAll(params.id, user).catch(e => { throw e.status ? e : fail(502, e.message); }); note(user.name, `restarted ${A.app(params.id).config.name}`); }],
  'POST /api/updates': ['admin', () => A.lookForUpdates()],
  'POST /api/apps/:id/check': ['admin', ({ params }) => A.checkUpdate(params.id)],
  'POST /api/apps/:id/back': ['admin', async ({ user, params }) => { await A.goBack(params.id); note(user.name, `went back to an earlier ${A.app(params.id).config.name}`); }],
  'POST /api/apps/:id/settings': ['admin', async ({ user, params, data }) => { await A.settings(params.id, data, user); note(user.name, `changed the settings of ${A.app(params.id).config.name}`); }],
  'POST /api/apps/:id/remove': ['admin', async ({ user, params, data }) => { const n = A.app(params.id)?.config.name; await A.remove(params.id, data.deleteData === true); note(user.name, `removed ${n}${data.deleteData === true ? ' and its files' : ''}`); }],
};
async function link(token, { origin }) { // where a phone can reach us: the address in use, unless that is "localhost"
  let u; try { u = new URL(origin); } catch { u = new URL('http://localhost'); } const host = certs.isHome(u.hostname) && !u.hostname.startsWith('127.') ? u.hostname : meta('ip') || 'localhost', url = `http://${host}:${A.BASE}/#/join/${token}`;
  return { url, qr: await QRCode.toString(url, { type: 'svg', margin: 1 }) };
}
const table = Object.entries(routes).map(([k, [who, fn]]) => { const [m, p] = k.split(' '), keys = []; return { m, re: new RegExp(`^${p.replace(/:(\w+)/g, (_, n) => { keys.push(n); return '([\\w-]+)'; })}$`), keys, who, fn }; });

async function handler(req, res) {
  const url = new URL(req.url, 'http://x'), user = auth.whoIs(req); res.setHeader('x-content-type-options', 'nosniff'); res.setHeader('referrer-policy', 'no-referrer');
  if (user) certs.learn((req.headers.host || '').replace(/:\d+$/, ''));
  try {
    if (url.pathname.startsWith('/api/')) {
      const icon = url.pathname.match(/^\/api\/icon\/([\w-]+)$/); if (icon) { const f = user && auth.mayOpen(user, icon[1]) && A.iconFile(icon[1]); if (!f) throw fail(404, 'No icon'); res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'private, max-age=300', 'content-security-policy': "default-src 'none'; sandbox" }); return fs.createReadStream(f).pipe(res); }
      // Browsers refuse to send this header from another site without our permission, which we never give
      if (req.method !== 'GET' && req.headers['x-homestall'] !== '1') throw fail(403, 'Not allowed');
      for (const r of table) { const m = r.m === req.method && url.pathname.match(r.re); if (!m) continue; if (r.who !== 'open') signedIn(user); if (r.who === 'admin') admin(user); const data = req.method === 'GET' || url.pathname.endsWith('/restore') ? {} : await body(req); if (!data || typeof data !== 'object') throw fail(400, 'Bad request'); const out = await r.fn({ user, data, req, res, params: Object.fromEntries(r.keys.map((k, i) => [k, m[i + 1]])) }); if (req.method !== 'GET') recheck(); if (res.headersSent) return; res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); return res.end(JSON.stringify(out ?? {})); }
      throw fail(404, 'Not found');
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') throw fail(405, 'Not allowed');
    const file = url.pathname === '/homestall.crt' ? certs.caFile : path.join(PUBLIC, path.normalize(decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname))); if (file !== certs.caFile && (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile())) throw fail(404, 'Not found');
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache', 'content-security-policy': CSP }); fs.createReadStream(file).pipe(res);
  } catch (e) { if (!e.status) console.error(e.docker ? e.message : e); if (res.headersSent) return res.destroy(); res.writeHead(e.status || 500, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: e.status || (e.docker && user?.admin) ? e.message : 'Something went wrong. See the HomeStall log.' })); }
}

const gates = new Map();
async function syncGates() { const now = new Map(A.apps().map(a => [a.id, a])); for (const [id, g] of gates) if (!now.has(id)) { (await g).close(); gates.delete(id); } for (const [id, a] of now) if (!gates.has(id)) gates.set(id, openGate(a, tlsOptions)); }
await A.start(() => syncGates().catch(e => console.error(e.message))); await syncGates();
await listen(A.BASE, handler, (q, s) => s.destroy(), tlsOptions);
const code = auth.setupCode(); console.log(`HomeStall is running.\n${code ? `Set it up here: http://localhost:${A.BASE}/#/setup/${code}` : `Open it here: http://localhost:${A.BASE}`}`);
const look = () => A.lookForUpdates().catch(() => {}); setTimeout(look, 60000).unref(); setInterval(look, 864e5).unref();
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => process.exit(0));
