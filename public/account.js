// <homestall-account></homestall-account>: shows who is signed in, inside any app.
// Served by HomeStall at /.homestall/account.js on every app's own address. Outside HomeStall the tag simply stays empty.
const css = new CSSStyleSheet(); css.replaceSync(`
:host{display:inline-block;position:relative;font:15px/1.4 system-ui,sans-serif}*{box-sizing:border-box}[hidden]{display:none!important}
button{width:44px;height:44px;padding:4px;border:0;background:none;cursor:pointer;border-radius:50%}button span{display:grid;place-items:center;width:36px;height:36px;border-radius:50%;background:#f0a04b;color:#3a2408;font-weight:700;font-size:14px}
:focus-visible{outline:3px solid #f0a04b;outline-offset:2px}div{position:absolute;right:0;top:50px;z-index:1000;width:max-content;max-width:min(280px,80vw);background:#fff;color:#14342f;border:1px solid #cfd8d5;border-radius:12px;padding:14px;text-align:left;box-shadow:0 8px 24px #0002}
p{margin:0 0 8px;color:#5c706b;overflow-wrap:anywhere}b{display:block;color:#14342f}a{display:flex;align-items:center;min-height:44px;color:#14342f;font-weight:600}`);
customElements.define('homestall-account', class extends HTMLElement {
  async connectedCallback() {
    if (this.shadowRoot) return; const root = this.attachShadow({ mode: 'open' }); root.adoptedStyleSheets = [css];
    let me; try { const r = await fetch('/.homestall/me'); if (!r.ok) return; me = await r.json(); } catch { return; }
    const make = (tag, props, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
    const box = make('div', { hidden: true }, make('p', {}, 'Signed in with HomeStall as', make('b', {}, me.name)), make('a', { href: `${me.home}/#/` }, 'All apps'), make('a', { href: `${me.home}/#/me` }, 'Your account and sign out'));
    const b = make('button', { type: 'button' }, make('span', {}, me.name.split(' ').map(w => [...w][0]).filter((_, i, a) => !i || i === a.length - 1).join('').toUpperCase()));
    b.setAttribute('aria-label', `Signed in as ${me.name}`); b.setAttribute('aria-expanded', 'false');
    const set = open => { box.hidden = !open; b.setAttribute('aria-expanded', open); }; b.onclick = () => set(box.hidden);
    document.addEventListener('click', e => { if (!e.composedPath().includes(this)) set(false); }); this.addEventListener('keydown', e => { if (e.key === 'Escape' && !box.hidden) { set(false); b.focus(); } });
    root.append(b, box);
  }
});
