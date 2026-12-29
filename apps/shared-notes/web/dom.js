// Small helpers. Text always goes in as text, never as HTML, so nothing a person types can run.
export function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) if (k.startsWith('aria')) e.setAttribute(`aria-${k.slice(4).toLowerCase()}`, v); else e[k] = v;
  e.append(...kids); return e;
}
export function icon(name) {
  const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), use = document.createElementNS(NS, 'use');
  use.setAttribute('href', `#i-${name}`); svg.setAttribute('aria-hidden', 'true'); svg.append(use); return svg;
}
export const button = (name, label, onclick, className = '') => h('button', { type: 'button', className: `icon ${className}`, title: label, ariaLabel: label, onclick }, icon(name));
