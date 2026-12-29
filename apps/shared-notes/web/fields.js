// Ties a text box to a piece of shared text, without moving the cursor when others type.
const isHigh = c => c >= 0xd800 && c < 0xdc00, isLow = c => c >= 0xdc00 && c < 0xe000;

// What changed between two texts, using the cursor to tell which of several equal letters was typed
export function difference(before, after, cursor) {
  const most = Math.min(before.length, after.length);
  let end = 0; while (end < most && end < after.length - cursor && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  let start = 0; while (start < most - end && before[start] === after[start]) start++;
  while (end < most - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  if (start && isHigh(before.charCodeAt(start - 1))) start--; // never cut an emoji in half
  if (end && isLow(before.charCodeAt(before.length - end))) end--;
  return { start, remove: before.length - start - end, insert: after.slice(start, after.length - end) };
}

export function writeText(text, value, cursor = value.length) {
  const { start, remove, insert } = difference(text.toString(), value, cursor);
  if (remove) text.delete(start, remove);
  if (insert) text.insert(start, insert);
}

// `change(fn)` runs an edit as ours. `lines` is called instead when the box got a line break it should not keep.
export function bind(box, text, { change, typing, lines }) {
  let ours = false;
  const grow = () => { if (box.parentNode?.classList.contains('grow')) box.parentNode.dataset.text = box.value; };
  const set = value => { ours = true; change(() => writeText(text, value, box.selectionEnd)); ours = false; };
  box.value = text.toString(); queueMicrotask(grow);
  const input = () => { if (lines && box.value.includes('\n')) lines(box, set); else set(box.value); grow(); };
  const seen = e => {
    if (ours) return;
    let at = 0;
    for (const part of e.delta) {
      if (part.retain) at += part.retain;
      else if (part.delete) box.setRangeText('', at, at + part.delete, 'preserve');
      else if (typeof part.insert === 'string') { box.setRangeText(part.insert, at, at, 'preserve'); at += part.insert.length; }
    }
    const now = text.toString(); if (box.value !== now) box.value = now;
    grow();
  };
  let pause; const composing = yes => { clearTimeout(pause); if (yes) pause = setTimeout(typing, 1500, false); typing(yes); };
  box.addEventListener('input', e => { input(); if (e.isComposing) composing(true); });
  box.addEventListener('compositionstart', () => composing(true));
  box.addEventListener('compositionend', () => setTimeout(composing, 0, false));
  box.addEventListener('blur', () => composing(false));
  text.observe(seen);
  return () => { clearTimeout(pause); text.unobserve(seen); };
}
