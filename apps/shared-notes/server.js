// Shared Notes: serves the page and passes edits between everyone who is looking at the same note.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { WebSocketServer } from 'ws';
import * as Y from 'yjs';
import { fromBase64, toBase64 } from 'lib0/buffer';
import { LIMITS, validId } from './note.js';
import { openStore } from './store.js';

const PORT = process.env.PORT || 3000, DATA = process.env.DATA_DIR || '/data';

// The page. Everything it needs is in here; it never loads anything from the internet.
const FILES = { '/': ['web/index.html', 'text/html; charset=utf-8'], '/app.js': ['dist/app.js', 'text/javascript'], '/style.css': ['web/style.css', 'text/css'], '/icon.svg': ['web/icon.svg', 'image/svg+xml'], '/montserrat.woff2': ['web/montserrat.woff2', 'font/woff2'] };
const pages = new Map(Object.entries(FILES).map(([url, [name, type]]) => { const body = fs.readFileSync(new URL(name, import.meta.url)); return [url, { body, type, etag: `"${crypto.createHash('sha256').update(body).digest('hex').slice(0, 20)}"` }]; }));
const VERSION = [...pages.values()].map(p => p.etag.slice(1, 5)).join('');

const server = http.createServer((req, res) => {
  const page = pages.get(req.url.split('?')[0]);
  if (!page || !['GET', 'HEAD'].includes(req.method)) { res.writeHead(page ? 405 : 404, { 'content-type': 'text/plain' }); return res.end('Not found'); }
  const headers = { 'content-type': page.type, etag: page.etag, 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'" };
  if (req.headers['if-none-match'] === page.etag) { res.writeHead(304, headers); return res.end(); }
  res.writeHead(200, headers); res.end(req.method === 'HEAD' ? undefined : page.body);
});

const people = new Set(); // one entry per open page
const send = (p, message) => { if (p.ws.readyState !== 1) return; if (p.ws.bufferedAmount > 4 * LIMITS.message) return p.ws.terminate(); p.ws.send(JSON.stringify(message)); };
const sendAll = message => { for (const p of people) send(p, message); };
const facts = n => { const { words, ...rest } = n.facts; return rest; };
const store = openStore(DATA, n => sendAll({ t: 'note', note: facts(n) }));

function sendWho(n) {
  const here = [...people].filter(p => p.note === n);
  for (const p of here) send(p, { t: 'who', id: n.id, names: [...new Map(here.filter(o => o !== p && o.key !== p.key).map(o => [o.key, o.name])).values()] });
}
function leave(p) { const n = p.note; if (!n) return; p.note = null; n.open--; store.rest(n); sendWho(n); }

// Would this edit make the note too big? The quick guess is nearly always enough.
function tooBig(n, update) {
  if (n.size + update.length <= LIMITS.note) return false;
  const now = Y.encodeStateAsUpdate(n.doc), trial = new Y.Doc(); Y.applyUpdate(trial, now); Y.applyUpdate(trial, update);
  const size = Y.encodeStateAsUpdate(trial).length; return size > LIMITS.note && size > now.length;
}

const actions = {
  open(p, m, n) {
    if (!m.quiet && p.note !== n) { leave(p); p.note = n; n.open++; }
    const doc = store.load(n);
    send(p, { t: 'sync', id: n.id, update: toBase64(Y.encodeStateAsUpdate(doc, fromBase64(m.have))), have: toBase64(Y.encodeStateVector(doc)) });
    if (!m.quiet) sendWho(n);
    store.rest(n);
  },
  leave(p) { leave(p); },
  edit(p, m, n) {
    const update = fromBase64(m.update); Y.decodeUpdate(update); // throws on damaged data before it can touch the note
    const doc = store.load(n);
    if (tooBig(n, update)) { store.rest(n); return send(p, { t: 'refused', id: n.id, why: 'size' }); }
    const pass = u => { n.facts.edited = { by: p.name, at: Date.now() }; const text = toBase64(u); for (const o of people) if (o !== p && o.note === n) send(o, { t: 'edit', id: n.id, update: text }); };
    doc.on('update', pass); try { Y.applyUpdate(doc, update); } finally { doc.off('update', pass); }
    n.size += update.length;
    // Parts are missing before this edit: forget it and ask for everything again
    if (doc.store.pendingStructs || doc.store.pendingDs) { doc.store.pendingStructs = doc.store.pendingDs = null; store.change(n); return send(p, { t: 'again', id: n.id }); }
    store.change(n, () => send(p, { t: 'saved', id: n.id, n: m.n }));
  },
  pin(p, m, n) { n.facts.pinned = !!m.on; store.change(n, null, 0); },
  trash(p, m, n) { n.facts.trashed = m.on ? { by: p.name, at: Date.now() } : null; store.change(n, null, 0); },
  remove(p, m, n) { if (!n.facts.trashed) return; for (const o of people) if (o.note === n) o.note = null; store.remove(n); sendAll({ t: 'gone', id: n.id }); },
};

function receive(p, raw) {
  const m = JSON.parse(raw);
  if (m.t === 'search') { const q = String(m.q).slice(0, 100).toLowerCase().split(/\s+/); return send(p, { t: 'found', q: m.q, ids: [...store.notes.values()].filter(n => { const all = (n.facts.words || '').toLowerCase(); return q.every(w => all.includes(w)); }).map(n => n.id) }); }
  if (!validId(m.id)) throw new Error('bad id');
  let n = store.notes.get(m.id);
  if (m.t === 'new') {
    if (!n) { if (store.notes.size >= LIMITS.notes) return send(p, { t: 'refused', id: m.id, why: 'count' }); Y.decodeUpdate(fromBase64(m.update)); n = store.create(m.id, p.name); }
    return actions.edit(p, m, n);
  }
  if (!Object.hasOwn(actions, m.t)) throw new Error('unknown message');
  if (!n) return send(p, { t: 'gone', id: m.id });
  actions[m.t](p, m, n);
}

const wss = new WebSocketServer({ noServer: true, maxPayload: LIMITS.message });
let guests = 0;
server.on('upgrade', (req, socket, head) => {
  socket.on('error', () => {});
  let from; try { from = new URL(req.headers.origin).host; } catch { /* none */ }
  if (req.url.split('?')[0] !== '/live' || !from || from !== req.headers.host || people.size >= 200) return socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
  wss.handleUpgrade(req, socket, head, ws => {
    let name = 'Someone'; try { name = decodeURIComponent(req.headers['x-homestall-user'] || name).slice(0, 80); } catch { /* keep */ }
    const id = req.headers['x-homestall-id'] || '', p = { ws, name, key: id || `guest${++guests}`, note: null, alive: true };
    people.add(p);
    ws.on('pong', () => { p.alive = true; });
    ws.on('error', () => {});
    ws.on('close', () => { people.delete(p); leave(p); });
    ws.on('message', (raw, binary) => { try { if (binary) throw new Error('not text'); receive(p, raw.toString()); } catch (e) { console.error('Refused a message:', e.message); ws.close(1008, 'Not understood'); } });
    send(p, { t: 'hello', me: { id, name }, now: Date.now(), version: VERSION, notes: [...store.notes.values()].map(facts) });
  });
});
// Finds dead connections, and tells pages that this one still works
setInterval(() => { for (const p of people) { if (!p.alive) { p.ws.terminate(); continue; } p.alive = false; p.ws.ping(); send(p, { t: 'beat' }); } }, 20000).unref();

let stopping = false;
async function stop() {
  if (stopping) return; stopping = true;
  server.close(); for (const p of people) p.ws.close(1001);
  await store.close(); process.exit(0);
}
process.on('SIGTERM', stop); process.on('SIGINT', stop);

server.listen(PORT, '0.0.0.0', () => console.log(`Shared Notes is ready on port ${PORT}`));
