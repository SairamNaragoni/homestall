// The page: list of notes, search, trash, and which note is open.
import { parts } from '../note.js';
import { h, icon } from './dom.js';
import { openEditor } from './editor.js';
import { act, create, docs, net, search, show, start } from './sync.js';

const $ = id => document.getElementById(id);
let editor = null, open = null, names = [], found = null, signedOut = false, quietTimer;

function ago(time) {
  const s = (Date.now() + net.clock - time) / 1000;
  if (s < 60) return 'just now'; if (s < 3600) return `${Math.floor(s / 60)} min ago`; if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  const days = Math.floor(s / 86400); return days === 1 ? 'yesterday' : days < 7 ? `${days} days ago` : new Date(time).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}
let toastTimer;
function toast(text, action, onclick) {
  clearTimeout(toastTimer); const box = $('toast');
  box.replaceChildren(h('span', {}, text), ...action ? [h('button', { type: 'button', onclick: () => { box.replaceChildren(); onclick(); } }, action)] : []);
  toastTimer = setTimeout(() => box.replaceChildren(), 7000);
}
const nameOf = n => n.title.trim() || n.preview || (n.list ? 'Untitled list' : 'Untitled note');

function drawList() {
  if (!net.me) return;
  const trash = route().trash || !!(open && net.notes.get(open)?.trashed), q = $('search').value.trim().toLowerCase();
  const all = [...net.notes.values()], hits = n => !q || (found?.q === q && found.ids.has(n.id)) || `${n.title} ${n.preview}`.toLowerCase().includes(q);
  const time = n => trash ? n.trashed.at : n.edited.at;
  const list = all.filter(n => !!n.trashed === trash && hits(n)).sort((a, b) => (trash ? 0 : b.pinned - a.pinned) || time(b) - time(a));
  const focused = document.activeElement?.closest?.('#notes a')?.getAttribute('href');
  $('notes').replaceChildren(...list.map(n => {
    const lines = [h('b', {}, nameOf(n))];
    if (n.preview && n.title.trim()) lines.push(h('span', { className: 'preview' }, n.preview));
    const count = n.total ? n.left ? `${n.left} left` : 'All done' : '';
    lines.push(h('span', { className: 'soft small' }, [count, trash ? `Deleted by ${n.trashed.by}, ${ago(n.trashed.at)}` : `${n.edited.by}, ${ago(n.edited.at)}`].filter(Boolean).join(' · ')));
    const a = h('a', { href: `#/n/${n.id}` }, h('span', { className: 'words' }, ...lines)); if (n.pinned && !trash) { const p = h('span', { className: 'pinned', title: 'Pinned' }, icon('pin'), h('span', { className: 'hide' }, 'Pinned')); a.append(p); }
    if (n.id === open) a.setAttribute('aria-current', 'true');
    return h('li', {}, a);
  }));
  if (focused) $('notes').querySelector(`a[href="${focused}"]`)?.focus({ preventScroll: true });
  $('none').textContent = list.length ? '' : q ? 'Nothing found.' : trash ? 'The trash is empty.' : 'No notes yet. Start a list or a note, and everyone at home can add to it.';
  const binned = all.filter(n => n.trashed).length, link = $('trash-link');
  $('trash-head').hidden = !trash; $('empty-trash').hidden = !binned; link.hidden = !trash && !binned; link.textContent = trash ? 'Back to all notes' : `Trash (${binned})`; link.href = trash ? '#/' : '#/trash';
}

function drawState(d) {
  if (d && d.id !== open || !editor) return;
  const now = docs.get(open); clearTimeout(quietTimer);
  const go = () => editor?.status({ note: net.notes.get(open), names: net.online ? names : [], ago, signedOut });
  if (d && !now.unsent && net.online && !now.problem) quietTimer = setTimeout(go, 400); else go(); // no flicker between two letters
}

const route = () => { const m = location.hash.match(/^#\/n\/([a-z0-9]+)$/); return { id: m?.[1] || null, trash: location.hash === '#/trash' }; };
const go = (to, replace) => { if (replace) { history.replaceState(null, '', to); follow(); } else location.hash = to; };
const home = () => go(net.notes.get(open)?.trashed ? '#/trash' : '#/');

function follow() {
  if (!net.me) return;
  const { id } = route();
  if (id !== open) {
    editor?.leave(); editor?.close(); editor = null; names = []; open = id; $('toast').replaceChildren();
    const d = show(id); document.body.classList.toggle('reading', !!id);
    if (d) {
      editor = openEditor(d, { toast, back: home, pin: () => act('pin', open, !net.notes.get(open)?.pinned), trash, restore: () => { act('trash', open, false); }, remove });
      $('editor').replaceChildren(editor.el); drawState(); scrollTo(0, 0); $('editor').focus({ preventScroll: true });
    }
  }
  if (!id) $('editor').replaceChildren(h('p', { className: 'soft pick' }, 'Pick a note, or start a new one.'));
  drawList(); drawTitle();
}
const drawTitle = () => { const n = open && net.notes.get(open); document.title = n ? `${nameOf(n)} - Shared Notes` : 'Shared Notes'; };

function trash() { const id = open; editor.leave(); act('trash', id, true); go('#/', true); toast('Moved to trash', 'Undo', () => { act('trash', id, false); go(`#/n/${id}`); }); }
function remove() { const id = open, ask = $('ask'); $('ask-text').textContent = 'Delete this note for good? Nobody can bring it back.'; ask.returnValue = ''; ask.onclose = () => { if (ask.returnValue === 'yes') act('remove', id); }; ask.showModal(); }
$('empty-trash').onclick = () => { const ids = [...net.notes.values()].filter(n => n.trashed).map(n => n.id), ask = $('ask'); $('ask-text').textContent = `Delete ${ids.length === 1 ? '1 note' : `all ${ids.length} notes`} in the trash for good, for everyone? Nobody can bring them back.`; ask.returnValue = ''; ask.onclose = () => { if (ask.returnValue === 'yes') for (const id of ids) act('remove', id); }; ask.showModal(); };
function begin(kind) { $('search').value = ''; const d = create(doc => parts(doc).show.set(kind, true)); go(`#/n/${d.id}`, false); follow(); editor.titleBox.focus(); }

$('new-list').onclick = () => begin('list'); $('new-note').onclick = () => begin('text');
let searchTimer; $('search').oninput = () => { drawList(); clearTimeout(searchTimer); const q = $('search').value.trim().toLowerCase(); if (q) searchTimer = setTimeout(search, 150, q); };
window.addEventListener('hashchange', follow);
setInterval(() => { drawList(); drawState(); }, 60000);

let offlineTimer;
start({
  ready() { signedOut = false; clearTimeout(offlineTimer); offlineTimer = null; if (!$('offline').hidden) $('say').textContent = 'Back online'; $('offline').hidden = true; $('new-list').disabled = $('new-note').disabled = false; follow(); drawState(); if ($('search').value.trim()) $('search').oninput(); },
  offline() { offlineTimer ??= setTimeout(() => { if (net.online) return; $('offline').hidden = false; $('say').textContent = 'You are offline'; if (!net.me) $('none').textContent = 'Cannot connect. Trying again...'; drawState(); }, 1500); },
  signedOut() { signedOut = true; $('none').textContent = 'You are signed out. Reload the page to sign in.'; drawState(); },
  list(id) { drawList(); if (id === open) { drawState(); drawTitle(); } },
  state: drawState,
  who(id, all) { if (id === open) { names = all; drawState(); } },
  found(q, ids) { found = { q, ids: new Set(ids) }; drawList(); },
  gone(id) { if (id === open) { go('#/', true); toast('This note was deleted for good.'); } else drawList(); },
  renamed(from, to) { if (from === open) { open = to; history.replaceState(null, '', `#/n/${to}`); } toast('That note was deleted for good. What you wrote is kept in a new note.'); drawList(); drawState(); },
});
