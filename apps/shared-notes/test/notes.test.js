// Starts the real server on a temporary folder and talks to it the way the page does.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, afterEach, test } from 'node:test';
import { fromBase64, toBase64 } from 'lib0/buffer';
import WebSocket from 'ws';
import * as Y from 'yjs';
import { LIMITS, addItems, moveItem, parts, sortedItems } from '../note.js';
import { difference } from '../web/fields.js';

const APP = path.join(import.meta.dirname, '..'), PORT = Number(process.env.TEST_PORT) || 5109, HOST = `127.0.0.1:${PORT}`;
const wait = ms => new Promise(ok => setTimeout(ok, ms));
async function until(check, what = 'condition') { for (let i = 0; i < 250; i++) { const v = await check(); if (v) return v; await wait(20); } throw new Error(`Timed out waiting for ${what}`); }
const b64 = doc => toBase64(Y.encodeStateAsUpdate(doc)), textOf = doc => parts(doc).text.toString(), items = doc => sortedItems(doc).map(i => i.get('text').toString());

let running, folders = [];
const folder = () => { const f = fs.mkdtempSync(path.join(os.tmpdir(), 'shared-notes-')); folders.push(f); return f; };
afterEach(() => stop('SIGKILL'));
after(() => { for (const f of folders) fs.rmSync(f, { recursive: true, force: true }); });
async function start(dir) {
  const child = spawn(process.execPath, ['server.js'], { cwd: APP, env: { ...process.env, PORT, DATA_DIR: dir }, stdio: ['ignore', 'pipe', 'pipe'] });
  running = child; child.log = ''; for (const s of [child.stdout, child.stderr]) s.on('data', d => { child.log += d; });
  await until(() => { if (child.exitCode !== null) throw new Error(child.log); return child.log.includes('ready'); }, 'server');
}
async function stop(signal = 'SIGTERM') { const c = running; if (!c || c.exitCode !== null || c.signalCode) return; const done = new Promise(ok => c.once('exit', ok)); c.kill(signal); return done; }

// One person with one page open
async function join(name, id = name.length, headers = { origin: `http://${HOST}` }) {
  const ws = new WebSocket(`ws://${HOST}/live`, { headers: { 'x-homestall-id': String(id), 'x-homestall-user': encodeURIComponent(name), ...headers } });
  const p = { ws, docs: new Map(), got: [], saved: 0, n: 0, send: m => ws.send(JSON.stringify(m)), last: t => p.got.findLast(m => m.t === t) };
  ws.on('error', () => {});
  ws.on('message', raw => {
    const m = JSON.parse(raw); p.got.push(m);
    if (m.t === 'saved') p.saved = Math.max(p.saved, m.n);
    const doc = p.docs.get(m.id); if (doc && (m.t === 'sync' || m.t === 'edit')) Y.applyUpdate(doc, fromBase64(m.update), 'remote');
    if (doc && m.t === 'sync') p.send({ t: 'edit', id: m.id, n: ++p.n, update: toBase64(Y.encodeStateAsUpdate(doc, fromBase64(m.have))) });
  });
  p.open = async (note, doc = p.docs.get(note) || new Y.Doc(), live = true) => {
    if (!p.docs.has(note)) { p.docs.set(note, doc); if (live) doc.on('update', (u, from) => { if (from !== 'remote' && ws.readyState === 1) p.send({ t: 'edit', id: note, n: ++p.n, update: toBase64(u) }); }); }
    const before = p.got.filter(m => m.t === 'sync').length; p.send({ t: 'open', id: note, have: toBase64(Y.encodeStateVector(doc)) });
    await until(() => p.got.filter(m => m.t === 'sync').length > before, 'sync'); return doc;
  };
  p.make = (note, fill) => { const doc = new Y.Doc(); doc.transact(() => fill(doc)); p.send({ t: 'new', id: note, n: ++p.n, update: b64(doc) }); return p.open(note, doc); };
  p.settled = () => until(() => p.saved === p.n, 'saved');
  p.leave = async () => { if (ws.readyState === 3) return; const done = new Promise(ok => ws.once('close', ok)); ws.close(); await done; };
  await until(() => p.last('hello') || ws.readyState === 3, 'hello'); return p;
}
const files = dir => fs.readdirSync(path.join(dir, 'notes')).filter(f => f.endsWith('.json')).map(f => JSON.parse(fs.readFileSync(path.join(dir, 'notes', f), 'utf8')));

test('two people editing the same text at once both keep their edits, and see each other', async () => {
  const dir = folder(); await start(dir);
  const sam = await join('Sam Ünal', 1), alex = await join('Alex', 2), a = await sam.make('note00001', d => parts(d).text.insert(0, 'middle')), b = await alex.open('note00001');
  assert.equal(textOf(b), 'middle'); await until(() => sam.last('who')?.names.includes('Alex'));
  for (let i = 0; i < 40; i++) { parts(a).text.insert(i, 'a'); parts(b).text.insert(parts(b).text.length, 'b'); if (i % 10 === 0) await wait(3); }
  await until(() => textOf(a).length === 86 && textOf(a) === textOf(b), 'the same text');
  assert.equal(textOf(a), 'a'.repeat(40) + 'middle' + 'b'.repeat(40));
  // Same item: one ticks it, the other rewrites it
  addItems(a, ['Milk', 'Eggs'], 'Sam'); await until(() => items(b).length === 2);
  sortedItems(a)[0].set('done', true); sortedItems(b)[0].get('text').insert(4, ' (2 bottles)');
  await until(() => sortedItems(b)[0].get('done') && items(a)[0] === 'Milk (2 bottles)');
  await alex.settled(); await sam.settled(); const note = await until(() => alex.got.findLast(m => m.t === 'note' && m.note.total === 2)); assert.equal(note.note.left, 1); assert.ok(['Alex', 'Sam Ünal'].includes(note.note.edited.by));
  await alex.leave(); await until(() => sam.last('who').names.length === 0); await sam.leave(); await stop();
});

test('edits made offline by two people merge when they return', async () => {
  const dir = folder(); await start(dir);
  let sam = await join('Sam', 1), alex = await join('Alex', 2); const a = await sam.make('note00002', d => { parts(d).text.insert(0, 'one two three'); addItems(d, ['Milk'], 'Sam'); }), b = await alex.open('note00002');
  await sam.leave(); await alex.leave();
  parts(a).text.insert(0, 'zero '); parts(b).text.insert(13, ' four'); addItems(a, ['Eggs'], 'Sam'); addItems(b, ['Bread'], 'Alex'); parts(b).text.delete(3, 4);
  sam = await join('Sam', 1); await sam.open('note00002', a);
  alex = await join('Alex', 2); await alex.open('note00002', b);
  await until(() => textOf(a) === textOf(b), 'merge'); assert.equal(textOf(a), 'zero one three four');
  assert.deepEqual(items(a), items(b)); assert.deepEqual([...items(a)].sort(), ['Bread', 'Eggs', 'Milk']);
  await sam.leave(); await alex.leave(); await stop();
});

test('a restart keeps everything, and SIGTERM saves the last edit', async () => {
  const dir = folder(); await start(dir); let sam = await join('Sam', 1);
  const a = await sam.make('note00003', d => parts(d).title.insert(0, 'Trip <b>')); await sam.settled(); sam.send({ t: 'pin', id: 'note00003', on: true });
  parts(a).text.insert(0, 'last words'); await sam.open('note00003'); await stop();
  assert.equal(running.exitCode, 0); assert.match(files(dir)[0].words, /last words/);
  await start(dir); sam = await join('Sam', 1); const [note] = sam.last('hello').notes; assert.equal(note.title, 'Trip <b>'); assert.equal(note.pinned, true); assert.equal(note.edited.by, 'Sam'); assert.equal(note.words, undefined);
  assert.equal(textOf(await sam.open('note00003')), 'last words');
  sam.send({ t: 'search', q: 'WORDS last' }); assert.deepEqual((await until(() => sam.last('found'))).ids, ['note00003']);
  await sam.leave(); await stop();
});

test('the old list becomes one note, once, and is kept as a backup', async () => {
  const dir = folder(), old = [{ text: 'Eggs & <i>ham</i>', user: 'Alex' }, { text: 'Milk', user: 'Sam' }, { text: 'Milk', user: 'Sam' }], file = path.join(dir, 'notes.json'); fs.writeFileSync(file, JSON.stringify(old));
  for (let i = 0; i < 3; i++) {
    if (i === 2) fs.writeFileSync(file, JSON.stringify(old)); // as after a crash between saving the note and moving the old file
    await start(dir); const sam = await join('Sam', 1), { notes } = sam.last('hello'); assert.equal(notes.length, 1); assert.equal(notes[0].title, 'Shared list');
    const doc = await sam.open(notes[0].id); assert.deepEqual(sortedItems(doc).map(x => ({ text: x.get('text').toString(), user: x.get('by') })), old); await sam.leave(); await stop();
    assert.ok(!fs.existsSync(file)); const kept = fs.readdirSync(dir).filter(f => f.startsWith('notes-before')); assert.equal(kept.length, 1); assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, kept[0]))), old);
  }
  const bad = folder(); fs.writeFileSync(path.join(bad, 'notes.json'), '[{"text":'); await start(bad); await stop(); assert.equal(fs.readFileSync(path.join(bad, 'notes.json'), 'utf8'), '[{"text":'); // damaged: untouched
});

test('delete, keep typing, restore, delete for good', async () => {
  const dir = folder(); await start(dir); const sam = await join('Sam', 1), alex = await join('Alex', 2), id = 'note00005';
  const a = await sam.make(id, d => parts(d).text.insert(0, 'plan')); await alex.open(id); await sam.settled();
  alex.send({ t: 'remove', id }); alex.send({ t: 'trash', id, on: true }); await until(() => sam.last('note').note.trashed); assert.equal(sam.last('note').note.trashed.by, 'Alex');
  parts(a).text.insert(4, ' B'); await sam.settled(); // was still typing
  sam.send({ t: 'trash', id, on: false }); await until(() => alex.last('note').note.trashed === null); await stop(); await start(dir);
  const again = await join('Sam', 1); assert.equal(textOf(await again.open(id)), 'plan B');
  again.send({ t: 'trash', id, on: true }); again.send({ t: 'remove', id }); await until(() => again.last('gone')); await wait(400); assert.equal(files(dir).length, 0);
  again.send({ t: 'edit', id, n: 99, update: b64(new Y.Doc()) }); await until(() => again.got.filter(m => m.t === 'gone').length === 2); await again.leave(); await stop();
});

test('bad messages, bad origins and too much data are refused without harm', async () => {
  const dir = folder(); await start(dir); const good = await join('Sam', 1), doc = await good.make('note00006', d => parts(d).text.insert(0, 'safe')); await good.settled();
  for (const headers of [{ origin: 'http://evil.example' }, { origin: 'null' }, {}]) { const x = await join('Alex', 2, headers); assert.equal(x.ws.readyState, 3); assert.equal(x.got.length, 0); }
  const junk = ['', '{', 'null', '[]', '{"t":"nope","id":"note00006"}', '{"t":"constructor","id":"note00006"}', '{"t":"open","id":"../../etc/passwd"}', '{"t":"open","id":"note00006"}', '{"t":"edit","id":"note00006","n":1,"update":"AQECAwQFBgcICQ=="}', '{"t":"edit","id":"note00006","n":1,"update":7}', '{"t":"new","id":"note0000x","n":1,"update":"/////w=="}', Buffer.from([1, 2, 3]), 'x'.repeat(LIMITS.message + 1)];
  for (const j of junk) { const x = await join('Alex', 2); x.ws.send(j); await until(() => x.ws.readyState === 3, `refusing ${String(j).slice(0, 60)}`); }
  const big = new Y.Doc(), fat = await join('Alex', 2); parts(big).text.insert(0, 'x'.repeat(LIMITS.note + 10)); fat.send({ t: 'edit', id: 'note00006', n: 1, update: b64(big) }); assert.equal((await until(() => fat.last('refused'))).why, 'size');
  // An edit that builds on something the server never saw is asked for again, not stored half
  const far = new Y.Doc(); parts(far).text.insert(0, 'a'); const have = Y.encodeStateVector(far); parts(far).text.insert(1, 'b'); fat.send({ t: 'edit', id: 'note00006', n: 2, update: toBase64(Y.encodeStateAsUpdate(far, have)) }); await until(() => fat.last('again'));
  parts(doc).text.insert(4, '!'); await good.settled(); await fat.open('note00006'); assert.equal(textOf(fat.docs.get('note00006')), 'safe!');
  const get = (url, method = 'GET') => new Promise(ok => http.request({ host: '127.0.0.1', port: PORT, path: url, method }, r => { r.resume(); ok(r); }).end());
  const page = await get('/'); assert.equal(page.statusCode, 200); assert.match(page.headers['content-security-policy'], /default-src 'self'/); for (const u of ['/app.js', '/style.css', '/montserrat.woff2']) assert.equal((await get(u)).statusCode, 200);
  for (const u of ['/../server.js', '/notes', '/%2e%2e/store.js']) assert.equal((await get(u)).statusCode, 404); assert.equal((await get('/', 'POST')).statusCode, 405);
  await fat.leave(); await good.leave(); await stop();
});

test('killed without warning while saving: files stay readable and nothing confirmed is lost', async () => {
  const dir = folder(); let sure = '', id = 'note00007', doc = new Y.Doc(); parts(doc).text.insert(0, '.'.repeat(200000)); // big, so writing takes a moment
  for (let round = 0; round < 12; round++) {
    await start(dir); const sam = await join('Sam', 1);
    if (round) { const now = await sam.open(id, new Y.Doc(), false); assert.ok(textOf(now).includes(sure), `round ${round}`); } else { sam.send({ t: 'new', id, n: ++sam.n, update: b64(doc) }); await sam.settled(); }
    sam.docs.clear(); await sam.open(id, doc); await sam.settled(); let typed = '';
    const typing = setInterval(() => { typed += round.toString(36); parts(doc).text.insert(0, round.toString(36)); const n = sam.n, now = textOf(doc).slice(0, typed.length); (sam.marks ??= []).push([n, now]); }, 5);
    await wait(260 + round * 13); clearInterval(typing); await stop('SIGKILL'); await wait(20);
    for (const [n, text] of sam.marks) if (n <= sam.saved) sure = text;
    assert.equal(files(dir).length, 1); doc.destroy(); const fresh = new Y.Doc(); Y.applyUpdate(fresh, fromBase64(files(dir)[0].doc)); assert.ok(textOf(fresh).includes(sure)); doc = fresh;
  }
  assert.ok(sure.length > 5, 'some edits were confirmed before a kill');
});

test('years of use do not make a list grow forever', async () => {
  const dir = folder(); await start(dir); const id = 'note00008'; let state = null;
  const sam = await join('Sam', 1); await sam.make(id, d => parts(d).show.set('list', true));
  for (let week = 0; week < 260; week++) { // 25 items a week for five years, from a new page each time
    const doc = new Y.Doc(); if (state) Y.applyUpdate(doc, state); let update; doc.on('update', u => { update = update ? Y.mergeUpdates([update, u]) : u; });
    for (let i = 0; i < 25; i++) { const [item] = addItems(doc, [''], 'Sam'); for (const c of `item number ${i}`) item.get('text').insert(item.get('text').length, c); item.set('done', true); }
    const all = parts(doc).items; if (all.length > 25) all.delete(0, 25);
    state = Y.encodeStateAsUpdate(doc); sam.send({ t: 'edit', id, n: ++sam.n, update: toBase64(update) });
  }
  await sam.settled(); const [f] = files(dir); assert.equal(f.total, 25); console.log(`five years of shopping: ${f.doc.length} bytes on disk`); assert.ok(f.doc.length < 120000, `${f.doc.length}`); await sam.leave(); await stop();
});

test('order of items, and finding what was typed', () => {
  const d = new Y.Doc(); addItems(d, ['a', 'b', 'c'], 'Sam'); let [a, b, c] = sortedItems(d);
  moveItem(d, c, null); assert.deepEqual(items(d), ['c', 'a', 'b']); moveItem(d, c, a); assert.deepEqual(items(d), ['a', 'c', 'b']); moveItem(d, a, b); assert.deepEqual(items(d), ['c', 'b', 'a']);
  for (let i = 0; i < 100; i++) addItems(d, [`n${i}`], 'Sam', c); assert.deepEqual(items(d), ['c', ...Array.from({ length: 100 }, (_, i) => `n${99 - i}`), 'b', 'a']);
  for (const [x, y, cursor, want] of [['aa', 'aaa', 1, { start: 0, remove: 0, insert: 'a' }], ['abc', 'ac', 1, { start: 1, remove: 1, insert: '' }], ['😀', '😁', 2, { start: 0, remove: 2, insert: '😁' }], ['x', 'x', 1, { start: 1, remove: 0, insert: '' }]]) assert.deepEqual(difference(x, y, cursor), want);
  // Any change, wherever the cursor claims to be, must give the new text back
  for (let i = 0; i < 5000; i++) { const r = () => Array.from({ length: Math.random() * 6 }, () => ['a', 'b', '😀', '😁'][Math.random() * 4 | 0]).join(''), x = r(), y = r(), { start, remove, insert } = difference(x, y, Math.random() * (y.length + 1) | 0); assert.equal(x.slice(0, start) + insert + x.slice(start + remove), y); }
});
