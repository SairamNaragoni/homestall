// Keeps this page and the server the same. Yjs merges the edits; this file only makes sure every edit arrives.
import * as Y from 'yjs';
import { fromBase64, toBase64 } from 'lib0/buffer';

const REMOTE = 'remote', TAB = newId();
export const net = { me: null, online: false, notes: new Map(), clock: 0 };
export const docs = new Map(); // notes opened on this page: id -> { doc, live, unsent, ... }
let on, ws, tries = 0, retry, heard = 0, asleep = false, hiddenTimer, current = null, version;

export function newId() { return [...crypto.getRandomValues(new Uint8Array(16))].map(b => (b % 36).toString(36)).join(''); }
const send = m => { if (ws?.readyState === 1) ws.send(JSON.stringify(m)); };
const haveOf = d => toBase64(Y.encodeStateVector(d.doc));

function make(id, doc = new Y.Doc()) {
  // live: the server knows everything we had when this connection started. sent: number of the last edit we sent
  const d = { id, doc, ready: false, live: false, unsent: false, isNew: false, sent: 0, held: [], problem: null };
  doc.on('update', (update, origin) => {
    if (origin === REMOTE) return;
    if (!d.unsent) { d.unsent = true; d.since = Date.now(); }
    if (d.problem) { clearTimeout(d.again); d.again = setTimeout(open, 800, d); } // it was refused before; perhaps it is short enough now
    else if (d.live) push(d, update);
    keep(d); on.state(d);
  });
  docs.set(id, d); return d;
}
function push(d, update) { send({ t: 'edit', id: d.id, n: ++d.sent, update: toBase64(update) }); }
function open(d) {
  d.live = false; d.problem = null;
  if (d.isNew) send({ t: 'new', id: d.id, n: ++d.sent, update: toBase64(Y.encodeStateAsUpdate(d.doc)) });
  send({ t: 'open', id: d.id, have: haveOf(d), quiet: d !== current });
}
function take(d, update) { if (d.composing) d.held.push(update); else Y.applyUpdate(d.doc, update, REMOTE); }

// Phone keyboards break when text changes under a half-typed word, so others' edits wait until the word is done
export function composing(d, yes) { d.composing = yes; if (!yes) for (const u of d.held.splice(0)) Y.applyUpdate(d.doc, u, REMOTE); }

export function create(fill) { const d = make(newId()); d.isNew = d.ready = true; d.doc.transact(() => fill(d.doc)); return d; }
export function show(id) {
  const before = current; current = id ? docs.get(id) || make(id) : null;
  if (before && before !== current) send({ t: 'leave', id: before.id });
  if (current && net.online) open(current);
  return current;
}
export const act = (t, id, yes) => send({ t, id, on: yes });
export const search = q => send({ t: 'search', q });

// Edits the server does not have yet are also kept in this browser, in case the page closes first
const store = () => { try { return window.localStorage; } catch { return null; } };
const prefix = () => `notes:${net.me.id}:`;
function keep(d) { d.keeping ??= setTimeout(keepNow, 400, d); }
function keepNow(d) {
  clearTimeout(d.keeping); d.keeping = null; const s = store(), key = `${prefix()}${d.id}:${TAB}`; if (!s) return;
  try { if (d.unsent) s.setItem(key, JSON.stringify({ isNew: d.isNew, doc: toBase64(Y.encodeStateAsUpdate(d.doc)) })); else s.removeItem(key); } catch { /* full or blocked: the edits are still in this page */ }
}
export function keepAll() { if (net.me) for (const d of docs.values()) if (d.unsent) keepNow(d); }
function bringBack() {
  const s = store(); if (!s) return;
  for (const key of Object.keys(s)) {
    const [, id, tab] = key.startsWith(prefix()) ? key.slice(prefix().length - 1).split(':') : []; if (!tab || tab === TAB) continue;
    try {
      const kept = JSON.parse(s.getItem(key)), d = docs.get(id) || make(id);
      Y.applyUpdate(d.doc, fromBase64(kept.doc), REMOTE); d.isNew ||= kept.isNew && !net.notes.has(id); d.ready = d.unsent = true; d.since = Date.now(); keepNow(d);
    } catch { /* damaged */ }
    s.removeItem(key);
  }
}

const got = {
  hello(m) {
    if (net.me && net.me.id !== m.me.id || version && version !== m.version) { keepAll(); return location.reload(); } // another person signed in, or the app was updated
    const first = !net.me; version = m.version; net.me = m.me; net.clock = m.now - Date.now(); net.online = true; tries = 0;
    net.notes = new Map(m.notes.map(n => [n.id, n]));
    if (first) bringBack();
    for (const d of docs.values()) if (d.unsent || d === current) open(d);
    on.ready(first);
  },
  note(m) { net.notes.set(m.note.id, m.note); on.list(m.note.id); },
  sync(m) {
    const d = docs.get(m.id); if (!d) return;
    Y.applyUpdate(d.doc, fromBase64(m.update), REMOTE); d.ready = d.live = true;
    const have = fromBase64(m.have), theirs = Y.decodeStateVector(have);
    const ahead = [...Y.decodeStateVector(Y.encodeStateVector(d.doc))].some(([who, n]) => n > (theirs.get(who) || 0));
    if (d.unsent || ahead) { if (!d.unsent) { d.unsent = true; } d.since = Date.now(); push(d, Y.encodeStateAsUpdate(d.doc, have)); }
    on.state(d);
  },
  edit(m) { const d = docs.get(m.id); if (d?.ready) take(d, fromBase64(m.update)); },
  saved(m) { const d = docs.get(m.id); if (!d) return; d.isNew = false; d.since = Date.now(); if (m.n === d.sent) { d.unsent = false; keepNow(d); on.state(d); } },
  again(m) { const d = docs.get(m.id); if (d) open(d); },
  refused(m) { const d = docs.get(m.id); if (d) { d.live = false; d.problem = m.why; on.state(d); } },
  gone(m) {
    net.notes.delete(m.id); const d = docs.get(m.id);
    if (d) {
      docs.delete(m.id);
      if (d.unsent) { const old = d.id; keepAll(); store()?.removeItem(`${prefix()}${old}:${TAB}`); d.id = newId(); d.isNew = true; docs.set(d.id, d); keepNow(d); open(d); return on.renamed(old, d.id); } // never drop what someone typed
      if (d === current) current = null;
    }
    on.gone(m.id);
  },
  who(m) { on.who(m.id, m.names); },
  found(m) { on.found(m.q, m.ids); },
};

function connect() {
  clearTimeout(retry); if (ws || asleep) return;
  const s = ws = new WebSocket(new URL('live', location.href.split('#')[0]).href.replace(/^http/, 'ws')); heard = Date.now();
  s.onmessage = e => { if (s !== ws) return; heard = Date.now(); const m = JSON.parse(e.data); got[m.t]?.(m); };
  s.onclose = () => { if (s === ws) lost(); };
}
function lost() {
  const s = ws; ws = null; if (s) { s.onclose = null; s.close(); }
  net.online = false; for (const d of docs.values()) d.live = false;
  if (!asleep) { retry = setTimeout(connect, Math.min(15000, 500 * 2 ** tries++) * (0.7 + Math.random() * 0.6)); if (tries === 3) checkSignIn(); }
  on.offline();
}
async function checkSignIn() { try { if ((await fetch('/.homestall/me')).status === 401) on.signedOut(); } catch { /* really offline */ } }

export function start(handlers) {
  on = handlers; connect();
  setInterval(() => { // a dead connection often looks open, so notice silence and edits that are never confirmed
    if (ws && (Date.now() - heard > 45000 || net.online && [...docs.values()].some(d => d.unsent && !d.problem && Date.now() - d.since > 15000))) { tries = 0; lost(); }
  }, 5000);
  const wake = () => { clearTimeout(hiddenTimer); asleep = false; tries = 0; if (ws && Date.now() - heard > 30000) lost(); connect(); };
  window.addEventListener('online', wake);
  window.addEventListener('pageshow', wake);
  window.addEventListener('pagehide', keepAll);
  // A tab nobody looks at lets go after two minutes, so the app can sleep
  const rest = () => { if ([...docs.values()].some(d => d.unsent && !d.problem)) { hiddenTimer = setTimeout(rest, 30000); return; } asleep = true; if (ws) lost(); clearTimeout(retry); };
  document.addEventListener('visibilitychange', () => { if (document.hidden) { keepAll(); clearTimeout(hiddenTimer); hiddenTimer = setTimeout(rest, 120000); } else wake(); });
}
