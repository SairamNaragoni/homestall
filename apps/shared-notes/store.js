// Notes on disk: one JSON file per note, always written completely and then renamed into place.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as Y from 'yjs';
import { fromBase64, toBase64 } from 'lib0/buffer';
import { addItems, parts, summary, validId } from './note.js';

const TRASH_DAYS = 30, SAVE_AFTER = 250;

export function openStore(root, onSaved) {
  const dir = path.join(root, 'notes'), notes = new Map(), file = id => path.join(dir, `${id}.json`);
  fs.mkdirSync(dir, { recursive: true });

  for (const name of fs.readdirSync(dir)) {
    if (name.endsWith('.new')) { fs.rmSync(path.join(dir, name), { force: true }); continue; } // half written when the power went
    const id = name.replace(/\.json$/, ''); if (!validId(id)) continue;
    try { const { doc, ...facts } = JSON.parse(fs.readFileSync(file(id), 'utf8')); add({ ...facts, id, size: doc.length * 0.75 }); } catch (e) { console.error(`Cannot read ${name}, leaving it alone:`, e.message); }
  }
  bringOldList();
  emptyOldTrash();
  setInterval(emptyOldTrash, 3600_000).unref();

  function add(facts) { const n = { facts, id: facts.id, size: facts.size || 0, doc: null, open: 0, waiting: [], timer: null, writing: null }; delete facts.size; notes.set(n.id, n); return n; }

  function load(n) {
    if (!n.doc) { const doc = new Y.Doc(); Y.applyUpdate(doc, fromBase64(JSON.parse(fs.readFileSync(file(n.id), 'utf8')).doc)); n.doc = doc; }
    return n.doc;
  }
  function rest(n) { if (n.doc && !n.open && !n.timer && !n.writing) { n.doc.destroy(); n.doc = null; } } // keep only notes in use in memory

  function create(id, by) { const n = add({ id, pinned: false, trashed: null, created: { by, at: Date.now() }, edited: { by, at: Date.now() } }); n.doc = new Y.Doc(); return n; }

  // Calls `saved` once everything up to now is really on disk
  function change(n, saved, wait = SAVE_AFTER) { load(n); if (saved) n.waiting.push(saved); n.timer ??= setTimeout(function due() { if (n.writing) { n.timer = setTimeout(due, 50); return; } n.timer = null; write(n); }, wait); }

  function contents(n) { // the whole note without its history, so files stay small
    const state = Y.encodeStateAsUpdate(n.doc); n.size = state.length; Object.assign(n.facts, summary(n.doc));
    return JSON.stringify({ ...n.facts, doc: toBase64(state) });
  }
  function write(n) {
    const waiting = n.waiting; n.waiting = [];
    n.writing = (async () => {
      try {
        const temp = `${file(n.id)}.new`, f = await fs.promises.open(temp, 'w');
        try { await f.writeFile(contents(n)); await f.sync(); } finally { await f.close(); }
        await fs.promises.rename(temp, file(n.id)); await syncDir();
      } catch (e) { console.error('Could not save, trying again:', e.message); n.waiting.unshift(...waiting); return false; }
      return true;
    })().then(ok => {
      n.writing = null;
      if (n.gone) return fs.rmSync(file(n.id), { force: true });
      if (!ok) return change(n, null, 5000);
      for (const saved of waiting) saved(); onSaved(n); rest(n);
    });
    return n.writing;
  }
  async function syncDir() { try { const d = await fs.promises.open(dir, 'r'); try { await d.sync(); } finally { await d.close(); } } catch { /* not every disk can */ } } // makes the rename survive a power cut

  function remove(n) { n.gone = true; clearTimeout(n.timer); n.timer = null; notes.delete(n.id); if (!n.writing) fs.rmSync(file(n.id), { force: true }); }
  function emptyOldTrash() { for (const n of [...notes.values()]) if (n.facts.trashed && Date.now() - n.facts.trashed.at > TRASH_DAYS * 86400_000) remove(n); }

  const close = () => Promise.all([...notes.values()].map(async n => { await n.writing; if (n.timer) { clearTimeout(n.timer); n.timer = null; await write(n); } }));

  // Version 1 kept one list in notes.json. The note's id comes from the file's content, so a crash halfway never loses or doubles it.
  function bringOldList() {
    const old = path.join(root, 'notes.json'); if (!fs.existsSync(old)) return;
    const raw = fs.readFileSync(old); let list;
    try { list = JSON.parse(raw); if (!Array.isArray(list)) throw new Error('not a list'); } catch (e) { return console.error('Cannot read the old notes.json, leaving it alone:', e.message); }
    const hash = crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16), id = `old${hash}`;
    if (list.length && !notes.has(id)) {
      const n = create(id, String(list[0]?.user ?? 'Someone')), { title, show } = parts(n.doc);
      n.doc.transact(() => { title.insert(0, 'Shared list'); show.set('list', true); for (const e of list) addItems(n.doc, [String(e?.text ?? '').replace(/\s+/g, ' ')], String(e?.user ?? 'Someone')); });
      n.facts.edited.at = fs.statSync(old).mtimeMs;
      fs.writeFileSync(`${file(id)}.new`, contents(n), { flush: true }); fs.renameSync(`${file(id)}.new`, file(id)); rest(n);
    }
    fs.renameSync(old, path.join(root, `notes-before-update-${hash}.json`));
  }

  return { notes, load, rest, create, change, remove, close };
}
