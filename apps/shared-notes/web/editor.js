// The open note: title, text and checklist.
import * as Y from 'yjs';
import { LIMITS, addItems, moveItem, parts, removeItems, sortedItems } from '../note.js';
import { bind } from './fields.js';
import { composing, net } from './sync.js';
import { button, h } from './dom.js';

const MINE = 'mine';

export function openEditor(d, { toast, back, pin, trash, restore, remove }) {
  const { doc } = d, { title, text, items, show } = parts(doc);
  const undo = new Y.UndoManager([title, text, items, show], { trackedOrigins: new Set([MINE]) });
  const change = fn => doc.transact(fn, MINE);
  const step = fn => { undo.stopCapturing(); change(fn); undo.stopCapturing(); }; // its own step for "undo"
  const ways = { change, typing: yes => composing(d, yes) };
  const stops = [], rows = new Map(); let moving = false;

  // Building the page
  const undoB = button('undo', 'Undo', () => undo.undo()), redoB = button('redo', 'Redo', () => undo.redo());
  const pinB = button('pin', 'Pin to the top', () => pin()), binB = button('bin', 'Move to trash', () => trash());
  const state = h('span', { className: 'state' }), who = h('p', { className: 'who soft' }), banner = h('div', { className: 'banner', hidden: true });
  const titleBox = h('input', { className: 'title', maxLength: LIMITS.title, placeholder: 'Title', ariaLabel: 'Title', autocomplete: 'off', enterKeyHint: 'next' });
  const textBox = h('textarea', { maxLength: LIMITS.text, placeholder: 'Write something...', ariaLabel: 'Text' }), textPart = h('div', { className: 'grow text' }, textBox);
  const todo = h('ul', { className: 'items', ariaLabel: 'To do' }), done = h('ul', { className: 'items', ariaLabel: 'Ticked' });
  const addBox = h('input', { placeholder: 'Add an item', ariaLabel: 'Add an item', maxLength: LIMITS.item, autocomplete: 'off', enterKeyHint: 'enter' });
  const addForm = h('form', { className: 'add' }, h('span', { className: 'plus', ariaHidden: 'true' }, '+'), addBox, h('button', {}, 'Add'));
  const doneName = h('summary'), clear = h('button', { type: 'button', className: 'plain' }, 'Remove ticked items'), donePart = h('details', { open: true }, doneName, done, clear);
  const listPart = h('div', { className: 'list' }, todo, addForm, donePart);
  const moreList = h('button', { type: 'button', className: 'plain' }, 'Add a checklist'), moreText = h('button', { type: 'button', className: 'plain' }, 'Add text');
  const body = h('fieldset', {}, h('legend', { className: 'hide' }, 'Note'), titleBox, who, textPart, listPart, h('div', { className: 'more' }, moreText, moreList));
  const waiting = h('p', { className: 'soft wait' });
  const el = h('div', { className: 'note' }, h('div', { className: 'bar' }, button('back', 'All notes', back, 'back'), state, undoB, redoB, pinB, binB), banner, waiting, body);

  // Checklist
  function row(item) {
    const words = item.get('text'), tick = h('input', { type: 'checkbox' }), box = h('textarea', { rows: 1, maxLength: LIMITS.item, enterKeyHint: 'enter', autocapitalize: 'sentences' });
    const by = h('span', { className: 'by soft' }), handle = button('move', '', null, 'handle'), x = button('x', '', () => drop([item]), 'x');
    const li = h('li', {}, h('label', { className: 'tick' }, tick), h('div', { className: 'grow' }, box), by, x, handle);
    const stop = bind(box, words, { ...ways, lines(b, set) {
      const all = b.value.split('\n').map(l => l.slice(0, LIMITS.item)), tail = b.value.length - b.selectionEnd, first = all.shift(), rest = all.filter((l, i) => l.trim() || i === all.length - 1);
      b.value = first; undo.stopCapturing(); set(first);
      if (!first && !rest.some(Boolean)) return addBox.focus(); // Enter on an empty item: done with this spot
      const fresh = add(rest, item); if (!fresh) return;
      const next = rows.get(fresh.at(-1)).box; next.focus(); next.setSelectionRange(next.value.length - tail, next.value.length - tail);
    } });
    tick.onchange = () => step(() => item.set('done', tick.checked));
    box.onkeydown = e => {
      if (e.key === 'Backspace' && !box.value) { e.preventDefault(); const prev = li.previousElementSibling?.querySelector('textarea') || addBox; prev.focus(); if (items.toArray().includes(item)) change(() => removeItems(doc, [item])); }
    };
    box.onblur = () => { if (!moving && !box.value.trim()) setTimeout(() => { if (document.activeElement !== box && !words.toString().trim() && items.toArray().includes(item)) change(() => removeItems(doc, [item])); }); };
    drag(handle, li, item);
    return { li, box, stop, draw() {
      const name = words.toString() || 'empty item', from = item.get('by');
      tick.checked = !!item.get('done'); li.classList.toggle('done', tick.checked);
      tick.ariaLabel = `Tick ${name}`; box.ariaLabel = 'Item'; x.ariaLabel = `Remove ${name}`; handle.ariaLabel = `Move ${name}. Use the up and down arrow keys`;
      by.textContent = typeof from === 'string' && from !== net.me.name && from !== 'Someone' ? from.split(' ')[0] : ''; by.title = by.textContent && `Added by ${from}`;
    } };
  }
  function add(lines, after) {
    if (items.length + lines.length > LIMITS.items) { toast('This list is full. Remove some items first.'); return null; }
    let fresh; step(() => { fresh = addItems(doc, lines, net.me.name, after); }); draw(); return fresh;
  }
  function drop(gone) {
    const near = gone.length === 1 && rows.get(gone[0])?.li.nextElementSibling?.querySelector('.tick input');
    step(() => removeItems(doc, gone)); draw(); (near || addBox).focus({ preventScroll: true });
    const last = undo.undoStack.at(-1); // "Undo" in the message only while this is still the latest change
    toast(gone.length === 1 ? 'Item removed' : `${gone.length} items removed`, 'Undo', () => { if (undo.undoStack.at(-1) === last) undo.undo(); else toast('Use the undo arrow at the top to go back further.'); });
  }
  const group = item => sortedItems(doc).filter(i => !!i.get('done') === !!item.get('done'));
  function drag(handle, li, item) {
    let from = null, target;
    const mark = () => { for (const r of rows.values()) r.li.classList.remove('above', 'below'); };
    const end = () => { from = null; li.classList.remove('dragging'); li.style.transform = ''; mark(); };
    handle.onpointerdown = e => { from = e.clientY + scrollY; target = undefined; handle.setPointerCapture(e.pointerId); li.classList.add('dragging'); };
    handle.onpointermove = e => {
      if (from === null) return;
      const edge = 70; if (e.clientY < edge + 60) scrollBy(0, -8); else if (e.clientY > innerHeight - edge) scrollBy(0, 8);
      li.style.transform = `translateY(${e.clientY + scrollY - from}px)`; mark(); target = undefined;
      const others = group(item).filter(i => i !== item), below = others.findIndex(i => { const r = rows.get(i).li.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; });
      const at = below < 0 ? others.length : below; if (!others.length) return;
      target = at ? others[at - 1] : null;
      if (at < others.length) rows.get(others[at]).li.classList.add('above'); else rows.get(others[at - 1]).li.classList.add('below');
    };
    handle.onpointerup = () => { if (from === null) return; end(); if (target !== undefined) { step(() => moveItem(doc, item, target)); draw(); } };
    handle.onpointercancel = end;
    handle.onkeydown = e => {
      const by = { ArrowUp: -1, ArrowDown: 1 }[e.key]; if (!by) return; e.preventDefault();
      const all = group(item), to = all.indexOf(item) + by; if (to < 0 || to >= all.length) return;
      step(() => moveItem(doc, item, by > 0 ? all[to] : all[to - 1] || null)); draw(); handle.focus();
    };
  }
  function place(list, wanted) { // moves as little as possible, so nobody loses their cursor
    wanted.forEach((r, i) => { if (list.children[i] !== r.li) list.insertBefore(r.li, list.children[i] || null); });
  }
  function draw() {
    const all = sortedItems(doc), focus = document.activeElement, spot = focus?.tagName === 'TEXTAREA' && [focus.selectionStart, focus.selectionEnd];
    moving = true;
    for (const [item, r] of rows) if (!all.includes(item)) { r.stop(); r.li.remove(); rows.delete(item); }
    for (const item of all) { if (!rows.has(item)) rows.set(item, row(item)); rows.get(item).draw(); }
    const ticked = all.filter(i => i.get('done'));
    place(todo, all.filter(i => !i.get('done')).map(i => rows.get(i))); place(done, ticked.map(i => rows.get(i)));
    if (focus !== document.activeElement && focus?.isConnected && el.contains(focus)) { focus.focus({ preventScroll: true }); if (spot) focus.setSelectionRange(...spot); }
    moving = false;
    donePart.hidden = !ticked.length; doneName.textContent = `Ticked (${ticked.length})`;
    const list = !!show.get('list') || all.length > 0, words = !!show.get('text') || text.length > 0;
    listPart.hidden = !list; textPart.hidden = !words && list; moreList.hidden = list; moreText.hidden = !textPart.hidden;
    undoB.disabled = !undo.canUndo(); redoB.disabled = !undo.canRedo();
  }

  stops.push(bind(titleBox, title, ways), bind(textBox, text, ways));
  titleBox.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); (textPart.hidden ? addBox : textBox).focus(); } };
  const take = () => { const line = addBox.value.trim(); if (line && add([line])) addBox.value = ''; };
  addForm.onsubmit = e => { e.preventDefault(); take(); addBox.focus(); };
  addBox.onblur = () => { if (!moving) take(); }; // on phones people type and simply leave
  addBox.onpaste = e => { const lines = e.clipboardData.getData('text').split(/\r?\n/).map(l => l.trim().slice(0, LIMITS.item)).filter(Boolean); if (lines.length > 1) { e.preventDefault(); add(lines); } };
  clear.onclick = () => drop(sortedItems(doc).filter(i => i.get('done')));
  moreList.onclick = () => { step(() => show.set('list', true)); draw(); addBox.focus(); };
  moreText.onclick = () => { step(() => show.set('text', true)); draw(); textBox.focus(); };
  const turn = back => { if (back) undo.undo(); else undo.redo(); };
  body.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && !e.altKey && e.target !== addBox && ['z', 'y'].includes(e.key.toLowerCase())) { e.preventDefault(); turn(e.key.toLowerCase() === 'z' && !e.shiftKey); } });
  body.addEventListener('beforeinput', e => { if (e.target !== addBox && e.inputType.startsWith('history')) { e.preventDefault(); turn(e.inputType === 'historyUndo'); } });

  let queued = false; const soon = () => { if (!queued) { queued = true; queueMicrotask(() => { queued = false; draw(); }); } };
  doc.on('afterTransaction', soon); undo.on('stack-item-added', soon); undo.on('stack-item-popped', soon);
  draw();

  return {
    el, titleBox,
    leave() { if (addBox.value.trim()) take(); composing(d, false); },
    close() { doc.off('afterTransaction', soon); undo.destroy(); for (const s of stops) s(); for (const r of rows.values()) r.stop(); el.remove(); },
    // Everything around the note itself: saved or not, who is here, trash
    status({ note, names, ago, signedOut }) {
      const binned = note?.trashed;
      waiting.hidden = d.ready; body.hidden = !d.ready; waiting.textContent = net.online ? 'Opening...' : 'You are offline. This note opens when the connection is back.';
      body.disabled = !!binned; for (const b of [undoB, redoB, pinB, binB]) b.hidden = !!binned || !d.ready;
      pinB.disabled = binB.disabled = !net.online || !note; pinB.ariaPressed = !!note?.pinned; pinB.ariaLabel = pinB.title = note?.pinned ? 'Unpin' : 'Pin to the top';
      state.textContent = !net.online ? 'Offline' : d.problem ? 'Not saved' : d.unsent ? 'Saving...' : d.ready ? 'Saved' : '';
      who.replaceChildren(note ? `${note.edited.by}, ${ago(note.edited.at)}` : 'New', ...names.map(n => h('span', { className: 'here' }, `${n} is here`)));
      const full = d.problem === 'count' ? 'There are too many notes. Delete some you no longer need, then change this one again.' : d.problem && 'This note is too big to save. Remove some text, or continue in a new note.';
      const say = signedOut ? ['You are signed out. Your changes are kept on this device.', ['Sign in', () => location.reload()]]
        : binned ? [`${binned.by} moved this note to the trash. Nothing in it is lost.`, ['Restore', restore, 'main'], ['Delete for good', remove, 'bad']]
        : full ? [full] : !net.online && d.ready ? ['You are offline. Keep writing: your changes are kept on this device and shared when you are back.'] : null;
      const key = JSON.stringify([say?.map(x => Array.isArray(x) ? x[0] : x), net.online]); if (banner.dataset.key === key) return;
      banner.dataset.key = key; banner.hidden = !say; banner.replaceChildren(...say ? [h('p', {}, say[0]), ...say.slice(1).map(([name, onclick, className = '']) => h('button', { type: 'button', onclick, className, disabled: !net.online && !signedOut }, name))] : []);
    },
  };
}
