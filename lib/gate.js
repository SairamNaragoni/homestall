// The gate in front of every app: checks who is asking, wakes the app, and stops its pages from sending data out.
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import * as A from './apps.js';
import * as auth from './auth.js';
import { keepFresh } from './certs.js';
import { meta } from './db.js';
import { fromApp, names } from './docker.js';

// One port speaks both http and https: the first byte tells them apart
export function listen(port, handler, upgrade, tlsOptions) {
  const opt = { requestTimeout: 0, headersTimeout: 30000 }, plain = http.createServer(opt, handler), safe = https.createServer({ ...tlsOptions, ...opt }, handler);
  const forget = keepFresh(safe);
  for (const s of [plain, safe]) { s.on('upgrade', upgrade); s.on('clientError', (e, k) => k.destroy()); } safe.on('tlsClientError', () => {});
  const open = new Set(); // Node only tracks connections for servers that listen themselves, so we do it here
  const srv = net.createServer(k => { if (fromApp(k.remoteAddress)) return k.destroy(); open.add(k); k.on('close', () => open.delete(k)); k.on('error', () => {}); k.setTimeout(30000, () => k.destroy()); k.once('data', b => { k.setTimeout(0); k.pause(); k.unshift(b); (b[0] === 22 ? safe : plain).emit('connection', k); process.nextTick(() => k.resume()); }); });
  return new Promise((ok, bad) => { srv.once('error', bad); srv.listen(port, '0.0.0.0', () => ok({ close: () => { forget(); srv.close(); for (const k of open) k.destroy(); } })); });
}
export const secure = req => !!req.socket.encrypted;
export const page = (res, status, title, text, extra = '') => { res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'" }); res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>${extra}<style>body{font:17px/1.5 system-ui;margin:0;min-height:100vh;display:grid;place-content:center;text-align:center;padding:24px;background:#e6ebe9;color:#14342f}h1{font-size:24px;margin:0 0 8px}p{margin:0;max-width:34em;white-space:pre-wrap;overflow-wrap:anywhere}</style><h1>${esc(title)}</h1><p>${esc(text)}</p>`); };
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const wantsPage = req => req.method === 'GET' && /text\/html/.test(req.headers.accept || '');

// What the app's own pages may contact. Without this, a page could send your file away from inside your browser.
export function pageRules(internet) {
  if (internet === true) return "frame-ancestors 'self'";
  const x = Array.isArray(internet) ? ' ' + internet.map(h => `https://${h}`).join(' ') : '', self = `'self' data: blob:${x}`;
  return `default-src ${self} 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval'; connect-src ${self}; form-action 'self'; frame-src 'self' blob: data:; frame-ancestors 'self'; base-uri 'self'; object-src 'self' blob:`;
}
const HOP = ['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'proxy-connection', 'te', 'trailer', 'transfer-encoding', 'upgrade'];
// Another page (even another HomeStall app) must not act here with your sign-in
function foreign(req) {
  const o = req.headers.origin, site = req.headers['sec-fetch-site'];
  if (o) { let h = ''; try { h = new URL(o).host; } catch { /* "null" */ } if (h !== req.headers.host && !(o === 'null' && req.method === 'GET')) return true; }
  return !!site && site !== 'same-origin' && site !== 'none' && req.headers['sec-fetch-mode'] !== 'navigate';
}
function allowed(req, id) { const u = auth.whoIs(req); return !u ? 401 : !auth.mayOpen(u, id) ? 403 : foreign(req) ? 403 : u; }
function headers(req, user) {
  const h = { ...req.headers }, drop = [...HOP, ...(req.headers.connection || '').toLowerCase().split(',').map(s => s.trim())]; for (const k of Object.keys(h)) if (drop.includes(k) || /^x-(homestall|forwarded)/.test(k)) delete h[k];
  const c = auth.withoutOurCookie(h.cookie); if (c) h.cookie = c; else delete h.cookie;
  return { ...h, 'x-forwarded-for': req.socket.remoteAddress || '', 'x-forwarded-proto': secure(req) ? 'https' : 'http', 'x-forwarded-host': req.headers.host || '', 'x-homestall-user': encodeURIComponent(user.name), 'x-homestall-id': String(user.id), 'x-homestall-role': user.role };
}
const agent = new http.Agent({ keepAlive: true, maxSockets: 256, timeout: 60000 });

// Every request and open connection right now. After any change to people or sharing, those no longer allowed are cut.
const open = new Set();
export function recheck() { for (const c of open) { const u = auth.whoIs(c.req), a = A.app(c.id); if (!u || !a || !auth.mayOpen(u, c.id) || A.spaceFor(a, u) !== c.key) c.cut(); } }

// "Sign in with HomeStall" for apps: who is here, and a ready-made account button
const BUTTON = fs.readFileSync(new URL('../public/account.js', import.meta.url));
function ours(req, res, user, port) {
  const file = req.method === 'GET' && req.url.split('?')[0], send = (type, body) => { res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }); res.end(body); };
  if (file === '/.homestall/account.js') return send('text/javascript', BUTTON);
  if (file === '/.homestall/me') return send('application/json', JSON.stringify({ id: user.id, name: user.name, role: user.role, home: `${secure(req) ? 'https' : 'http'}://${(req.headers.host || '').replace(/:\d+$/, '')}:${A.BASE}`, link: meta('ip') ? `${secure(req) ? 'https' : 'http'}://${meta('ip')}:${port}` : undefined }));
  res.writeHead(404); res.end();
}

export function openGate(app, tlsOptions) {
  const id = app.id;
  const enter = (req, key, cut) => { const s = A.state(key), me = { req, id, key, cut }; let out = false; s.open++; s.last = Date.now(); open.add(me); return () => { if (!out) { out = true; s.open--; s.last = Date.now(); open.delete(me); } }; };
  async function handler(req, res) {
    const user = allowed(req, id);
    if (user === 401) { if (!wantsPage(req)) { res.writeHead(401, { 'content-type': 'text/plain' }); return res.end('Sign in to HomeStall first'); } const name = (req.headers.host || '').replace(/:\d+$/, ''); res.writeHead(302, { location: `${secure(req) ? 'https' : 'http'}://${name}:${A.BASE}/#/login/${app.port}${req.url === '/' || req.url.length > 1500 ? '' : `/${encodeURIComponent(req.url)}`}`, 'cache-control': 'no-store' }); return res.end(); }
    if (user === 403) { if (wantsPage(req)) return page(res, 403, 'Not shared with you', 'Ask an admin to give you this app.'); res.writeHead(403); return res.end('Not allowed'); }
    if (req.url.startsWith('/.homestall/')) return ours(req, res, user, app.port); // answered here, so it works while the app sleeps
    const a = A.app(id), key = A.spaceFor(a, user), st = A.state(key), host = names(key).box; res.on('close', enter(req, key, () => res.destroy()));
    try {
      const waking = A.wake(key); waking.catch(() => {});
      if (st.state !== 'awake' && wantsPage(req)) { const slow = await Promise.race([waking.then(() => false), new Promise(ok => setTimeout(ok, 2500, true))]); if (slow) return page(res, 503, `Starting ${a.config.name}`, 'This page opens by itself in a moment.', '<meta http-equiv="refresh" content="1">'); }
      await waking;
    } catch (e) {
      if (wantsPage(req)) return e.status === 503 ? page(res, 503, 'One moment', e.message, '<meta http-equiv="refresh" content="3">') : page(res, 502, 'This app did not start', user.admin || a.files === 'private' ? e.message : 'Ask an admin to check it.');
      res.writeHead(e.status || 502); return res.end('This app is not available right now');
    }
    if (res.destroyed) return;
    const c = A.app(id).config, up = http.request({ host, port: c.port, method: req.method, path: req.url, headers: headers(req, user), agent });
    up.on('response', r => {
      const h = { ...r.headers }; for (const k of HOP) delete h[k];
      if (h['set-cookie']) { h['set-cookie'] = h['set-cookie'].filter(x => !auth.isOurCookie(x)); if (!h['set-cookie'].length) delete h['set-cookie']; }
      h['content-security-policy'] = [pageRules(c.internet), ...[h['content-security-policy'] || []].flat()]; h['referrer-policy'] = 'same-origin'; delete h['clear-site-data'];
      // Two people may use one browser, so it must never show one person's kept pages to the other
      h.vary = h.vary ? `${h.vary}, Cookie` : 'Cookie'; if (!/no-store/.test(h['cache-control'] || '')) h['cache-control'] = (h['cache-control'] || 'no-cache').replace(/\bpublic\b/, 'private');
      res.writeHead(r.statusCode, r.statusMessage, h); r.on('data', () => { st.last = Date.now(); }); r.on('error', () => res.destroy()); r.pipe(res);
    });
    up.on('error', e => { if (res.destroyed) return; if (/ECONNREFUSED|ECONNRESET|ENOTFOUND|EHOSTUNREACH/.test(e.code)) A.lost(key).catch(() => {}); if (res.headersSent) return res.destroy(); page(res, 502, 'The app stopped answering', 'Reload the page to start it again.'); });
    res.on('close', () => up.destroy()); req.pipe(up);
  }
  async function upgrade(req, socket, head) {
    socket.on('error', () => {}); const no = s => socket.end(`HTTP/1.1 ${s}\r\nConnection: close\r\n\r\n`); const user = allowed(req, id);
    if (typeof user === 'number') return no(user === 401 ? '401 Unauthorized' : '403 Forbidden');
    const key = A.spaceFor(A.app(id), user); socket.on('close', enter(req, key, () => socket.destroy())); try { await A.wake(key); } catch { return no('502 Bad Gateway'); }
    const up = net.connect(A.app(id).config.port, names(key).box, () => { const h = { ...headers(req, user), connection: 'Upgrade', upgrade: req.headers.upgrade }; up.write(`${req.method} ${req.url} HTTP/1.1\r\n${Object.entries(h).flatMap(([k, v]) => [v].flat().map(x => `${k}: ${x}`)).join('\r\n')}\r\n\r\n`); if (head.length) up.write(head); up.pipe(socket); socket.pipe(up); });
    up.on('error', () => socket.destroy()); up.on('close', () => socket.destroy()); socket.on('close', () => up.destroy());
  }
  return listen(app.port, (q, s) => handler(q, s).catch(e => { console.error(id, e.message); s.destroy(); }), (q, k, h) => upgrade(q, k, h).catch(() => k.destroy()), tlsOptions);
}
