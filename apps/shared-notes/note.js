// What a note is made of. Used by the server and by the page, so both always agree.
import * as Y from 'yjs';

export const LIMITS = {
  title: 120, text: 50000, items: 1000, item: 500, // characters and counts, enforced while typing
  notes: 1000, note: 2_000_000, message: 3_000_000, // notes in total, bytes per saved note, bytes per message
};
export const validId = id => typeof id === 'string' && /^[a-z0-9]{8,32}$/.test(id);

export const parts = doc => ({ title: doc.getText('title'), text: doc.getText('text'), items: doc.getArray('items'), show: doc.getMap('show') });

// Items are kept in any order and sorted by "pos", so moving one never deletes and re-adds it
const pos = item => Number(item.get('pos')) || 0;
export const sortedItems = doc => parts(doc).items.toArray().filter(i => i instanceof Y.Map && i.get('text') instanceof Y.Text).sort((a, b) => pos(a) - pos(b));

// Room for `count` new positions right after `after` (null: at the start, undefined: at the end)
function positions(all, count, after) {
  const at = after === undefined ? all.length : all.indexOf(after) + 1;
  let low = at ? pos(all[at - 1]) : all.length ? pos(all[0]) - count - 1 : 0, high = at < all.length ? pos(all[at]) : low + count + 1;
  if ((high - low) / (count + 1) < 1e-6) { // no numbers left in between: number everything again
    all.forEach((item, i) => item.set('pos', i < at ? i : i + count));
    low = at - 1; high = at + count;
  }
  return Array.from({ length: count }, (_, i) => low + (high - low) * (i + 1) / (count + 1));
}

export function addItems(doc, lines, by, after) {
  const where = positions(sortedItems(doc), lines.length, after);
  const fresh = lines.map((line, i) => { const item = new Y.Map(); item.set('text', new Y.Text(line)); item.set('done', false); item.set('pos', where[i]); item.set('by', by); return item; });
  parts(doc).items.push(fresh);
  return fresh;
}

export function moveItem(doc, item, after) {
  const others = sortedItems(doc).filter(i => i !== item);
  item.set('pos', positions(others, 1, after)[0]);
}

export function removeItems(doc, gone) {
  const { items } = parts(doc);
  for (let i = items.length - 1; i >= 0; i--) if (gone.includes(items.get(i))) items.delete(i);
}

// The few facts the list of notes shows, plus all words for searching
export function summary(doc) {
  const { title, text, show } = parts(doc), items = sortedItems(doc), left = items.filter(i => !i.get('done')), words = i => i.get('text').toString();
  const body = text.toString();
  return {
    title: title.toString().slice(0, LIMITS.title), list: items.length > 0 || !!show.get('list'), left: left.length, total: items.length,
    preview: (left.length ? left.slice(0, 8).map(words).filter(Boolean).join(', ') : body.slice(0, 400).replace(/\s+/g, ' ').trim()).slice(0, 140),
    words: [title.toString(), body, ...items.map(i => `${i.get('done') ? '[x]' : '[ ]'} ${words(i)}`)].filter(Boolean).join('\n'),
  };
}
