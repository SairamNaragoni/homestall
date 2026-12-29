import { GENDERS, passwordChecks } from '/rules.js';
const root = document.getElementById('app'), h = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) if (v == null || v === false) continue; else if (k.startsWith('on')) e[k] = v; else if (k in e && k !== 'list' && typeof v !== 'string') e[k] = v; else e.setAttribute(k, v === true ? '' : v);
  e.append(...kids.flat(9).filter(x => x != null && x !== false)); return e;
};
async function api(method, url, data) {
  let r; try { r = await fetch(url, { method, headers: { 'x-homestall': '1', 'content-type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify(data || {}) }); } catch { throw new Error('HomeStall cannot be reached. Is the computer on, and are you on the home Wi-Fi?'); }
  const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(j.error || 'Something went wrong'), { status: r.status }); return j;
}
let toastT; const toast = t => { const e = document.getElementById('toast'); e.textContent = t; clearTimeout(toastT); toastT = setTimeout(() => { e.textContent = ''; }, 4000); };
const show = (...k) => { root.replaceChildren(...k.flat().filter(Boolean)); scrollTo(0, 0); };
const go = to => { if (location.hash === to) route(); else location.hash = to; };
const act = (label, fn, cls = '') => h('button', { type: 'button', class: cls, onclick: async e => { const b = e.currentTarget; b.disabled = true; try { await fn(); } catch (x) { toast(x.message); } finally { b.disabled = false; } } }, label);
const top = (title, ...right) => h('header', {}, h('button', { type: 'button', class: 'icon', 'aria-label': 'Back', onclick: () => go('#/') }, '←'), h('h1', {}, title), right);
const pic = (a, cls = '') => h('span', { class: `pic ${cls}`, 'aria-hidden': 'true' }, a.icon ? h('img', { src: `/api/icon/${a.id}?v=${a.version}`, alt: '' }) : a.name[0].toUpperCase());
// to: the page inside the app that a link pointed at. It can only ever be a page of that app
const appUrl = (port, to) => { let p = ''; try { p = decodeURIComponent(to || '').replace(/^\/+/, ''); } catch { /* damaged link */ } return `${location.protocol}//${location.hostname}:${port}/${p}`; };
const field = (label, props) => h('label', {}, label, h('input', props));
function form(fields, button, submit) {
  const err = h('p', { class: 'error', role: 'alert' }), b = h('button', { class: 'main' }, button);
  return h('form', { onsubmit: async e => { e.preventDefault(); err.textContent = ''; b.disabled = true; try { await submit(Object.fromEntries(new FormData(e.target))); } catch (x) { err.textContent = x.message; } finally { b.disabled = false; } } }, fields, err, b);
}
const today = () => new Date().toLocaleDateString('en-CA');
const about = (p = {}) => [h('div', { class: 'two' }, field('First name', { name: 'first', autocomplete: 'given-name', required: true, maxlength: '40', value: p.first }), field('Last name', { name: 'last', autocomplete: 'family-name', required: true, maxlength: '40', value: p.last })),
  field('Email address', { name: 'email', type: 'email', autocomplete: 'username', autocapitalize: 'off', required: true, maxlength: '200', value: p.email }),
  h('div', { class: 'two' }, field('Date of birth', { name: 'born', type: 'date', autocomplete: 'bday', required: true, min: `${new Date().getFullYear() - 120}-01-01`, max: today(), value: p.born }), h('label', {}, 'Gender', h('select', { name: 'gender', required: true }, h('option', { value: '' }, 'Choose'), Object.entries(GENDERS).map(([v, t]) => h('option', { value: v, selected: v === p.gender }, t)))))];
function passwords(known, label = 'Password') { // known: details that are not in the same form
  const list = h('ul', { class: 'checks', 'aria-label': 'Password rules' }), one = field(label, { name: 'password', type: 'password', autocomplete: 'new-password', required: true, maxlength: '128' }), two = field('Confirm password', { name: 'confirm', type: 'password', autocomplete: 'new-password', required: true, maxlength: '128' }), a = one.querySelector('input'), b = two.querySelector('input');
  const paint = () => { const all = passwordChecks(a.value, known || Object.fromEntries(new FormData(a.form))); list.replaceChildren(...all.map(([t, ok]) => h('li', { class: ok ? 'ok' : '' }, h('span', { 'aria-hidden': 'true' }, ok ? '✓' : '○'), t, h('span', { class: 'hide' }, ok ? ' (done)' : ' (needed)')))); a.setCustomValidity(all.every(([, ok]) => ok) ? '' : 'Please follow the password rules below'); b.setCustomValidity(b.value === a.value ? '' : 'The two passwords are not the same'); };
  setTimeout(() => { if (a.form) { a.form.addEventListener('input', paint); paint(); } }); return [one, list, two];
}
const newAccount = () => [...about(), ...passwords(), h('p', { class: 'small soft' }, 'Admins see your name and email address. Your date of birth and gender are shown only to you, and apps receive only your name.')];
const card = (title, text, body) => show(h('div', { class: 'narrow' }, h('h1', {}, title), h('p', { class: 'soft' }, text), body));
let S = {}, turn = 0;
// A page that loads slowly must not appear after you have moved on
const LEFT = Symbol('left'), load = async p => { const mine = turn, r = await p; if (mine !== turn) throw LEFT; return r; };

// ---------- getting in ----------
const setup = code => card('Welcome to HomeStall', 'Create your account. You will be the admin: you add apps and invite people.', form(newAccount(), 'Create account', async d => { await api('POST', '/api/setup', { ...d, code }); go('#/'); }));
async function enter(port, to) { if (/^\d+$/.test(port || '')) { const s = await api('GET', '/api/state'); if (s.apps.some(a => a.port === Number(port))) return location.assign(appUrl(port, to)); } go('#/'); }
const login = (port, to) => card(port ? 'Sign in with HomeStall' : 'Sign in', port ? 'You go straight to the app afterwards.' : 'Use your HomeStall account.', [form([field('Email address', { name: 'email', autocomplete: 'username', autocapitalize: 'off', inputmode: 'email', required: true }), field('Password', { name: 'password', type: 'password', autocomplete: 'current-password', required: true })], 'Sign in', async d => { await api('POST', '/api/login', d); await enter(port, to); }),
  S.signup ? h('p', { class: 'swap' }, 'New here? ', h('a', { href: `#/signup/${port || ''}${to ? `/${to}` : ''}` }, 'Create an account')) : h('p', { class: 'soft small swap' }, 'No account? Ask an admin for an invite.'), h('p', { class: 'soft small' }, 'Older account without an email address? Enter your name instead. Forgot your password? Ask an admin.')]);
const signup = (port, to) => S.signup ? card('Create your account', 'You can use it on all your devices at home.', [form(newAccount(), 'Create account', async d => { await api('POST', '/api/signup', d); await enter(port, to); }), h('p', { class: 'swap' }, 'Already have an account? ', h('a', { href: `#/login/${port || ''}${to ? `/${to}` : ''}` }, 'Sign in'))]) : login(port, to);
async function join(token) {
  let kind; try { kind = (await api('POST', '/api/link', { token })).kind; } catch (e) { return card('This link does not work', e.message, h('a', { class: 'btn', href: '#/' }, 'Go to sign in')); }
  if (kind === 'device') return card('Sign in on this device?', 'This link signs you in without typing a password.', act('Sign in here', async () => { await api('POST', '/api/join', { token }); go('#/'); }, 'main'));
  card('You are invited', 'Create your account for this home.', form(newAccount(), 'Join', async d => { await api('POST', '/api/join', { ...d, token }); go('#/'); }));
}

// ---------- home ----------
const WORDS = { awake: 'Running', starting: 'Starting', updating: 'Updating', asleep: 'Asleep', broken: 'Broken' };
const pill = st => h('span', { class: `pill ${st}` }, WORDS[st]);
const ago = t => { if (!t) return 'never'; const m = Math.round((Date.now() - t) / 60000); return m < 2 ? 'just now' : m < 60 ? `${m} minutes ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }); };
const size = b => b == null ? '' : b < 1e6 ? `${Math.ceil(b / 1e3)} KB` : b < 1e9 ? `${(b / 1e6).toFixed(1)} MB` : `${(b / 1e9).toFixed(2)} GB`;
const tab = a => ({ href: appUrl(a.port), target: '_blank', rel: 'noopener' });
const nav = here => h('header', {}, h('a', { class: 'brand', href: '#/' }, h('img', { src: '/icon.png', alt: '' }), 'HomeStall'), h('a', { class: 'btn phone', href: '#/phone', 'aria-current': here === 'phone' ? 'page' : null }, 'Use on phone'), h('nav', {}, [['', 'Apps'], ...(S.user.admin ? [['admin', 'Admin']] : []), ['me', S.user.name]].map(([p, t]) => h('a', { href: `#/${p}`, 'aria-current': p === here ? 'page' : null }, t))));
const adminTop = here => [nav('admin'), h('nav', { class: 'tabs', 'aria-label': 'Admin' }, [['apps', 'Apps'], ['people', 'People'], ['storage', 'Storage'], ['activity', 'Activity']].map(([p, t]) => h('a', { href: `#/admin/${p}`, 'aria-current': p === here ? 'page' : null }, t)))];
function home() {
  const sum = h('p', { class: 'soft', role: 'status' }), cards = new Map();
  const paint = () => { const n = k => S.apps.filter(a => k.includes(a.state)).length; sum.textContent = [[n(['awake', 'starting', 'updating']), 'running'], [n(['asleep']), 'asleep'], [n(['broken']), 'broken']].filter(([c]) => c).map(x => x.join(' ')).join(', '); for (const a of S.apps) cards.get(a.id)?.replaceChildren(pill(a.state), a.update ? h('span', { class: 'pill new' }, 'Update') : ''); };
  show(nav(''), h('div', { class: 'title' }, h('div', { class: 'grow' }, h('h1', {}, 'Your apps'), sum), S.user.admin && h('a', { class: 'btn main', href: '#/add' }, 'Add app')),
    S.user.noEmail && h('div', { class: 'card row' }, h('div', { class: 'grow' }, h('b', {}, 'Finish your account'), h('div', { class: 'soft small' }, 'Add your email address and details. You then sign in with your email.')), h('a', { class: 'btn main', href: '#/me' }, 'Add details')),
    !S.apps.length && h('div', { class: 'card empty' }, h('h2', {}, 'No apps yet'), h('p', { class: 'soft' }, S.user.admin ? 'Add one from the included apps, or paste a git link.' : 'An admin has not shared any apps with you yet.')),
    h('div', { class: 'grid' }, S.apps.map(a => { const st = h('div', { class: 'pills' }); cards.set(a.id, st); return h('div', { class: 'app card' }, h('a', { class: 'open', ...tab(a) }, pic(a), h('span', { class: 'grow' }, h('b', {}, a.name), h('span', { class: 'soft small' }, a.description || ''))), h('div', { class: 'foot' }, st, h('a', { class: 'more', href: `#/app/${a.id}`, 'aria-label': `Settings of ${a.name}` }, 'Settings'))); })));
  paint(); const mine = turn;
  (async () => { while (mine === turn) { await new Promise(r => setTimeout(r, 4000)); if (mine !== turn) return; if (document.hidden) continue; try { const s = await api('GET', '/api/state'); if (mine !== turn) return; const same = s.user && s.apps.map(a => a.id).join() === S.apps.map(a => a.id).join(); S = s; if (!same) return route(); paint(); } catch { sum.textContent = 'HomeStall cannot be reached right now.'; } } })();
}

// ---------- you ----------
function qrCard(l, text) { return h('div', { class: 'card' }, Object.assign(h('div', { class: 'qr', role: 'img', 'aria-label': 'QR code' }), { innerHTML: l.qr }), h('p', {}, text), h('p', { class: 'small soft', style: 'overflow-wrap:anywhere' }, l.url)); }
const box = (title, ...k) => h('div', { class: 'card' }, h('h2', {}, title), ...k);
let installer; // Chrome offers this only on the secure address, when the app can be installed
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installer = e; if (location.hash === '#/phone') route(); });
async function phone() {
  const safe = location.protocol === 'https:', code = h('div'), fresh = async () => qrCard(await api('POST', '/api/device', { origin: location.origin }), 'It signs in as you, once, within 5 minutes. Show it only to your own devices.');
  code.append(await load(fresh()));
  show(nav('phone'), h('div', { class: 'title' }, h('div', { class: 'grow' }, h('h1', {}, 'Use HomeStall on your phone'), h('p', { class: 'soft' }, 'Scan the code with the phone camera, on your home Wi-Fi.')), act('New code', async () => code.replaceChildren(await fresh()))), code,
    box('Put it on the home screen',
      h('p', {}, h('b', {}, 'iPhone: '), 'in Safari, tap Share, then Add to Home Screen.'),
      safe ? h('p', {}, h('b', {}, 'Android: '), installer ? 'tap the button below.' : 'in Chrome, tap the ⋮ menu, then Install app or Add to Home screen. The name depends on your Chrome version.')
        : h('p', {}, h('b', {}, 'Android: '), 'Chrome only installs from the secure address. Do the steps below on the phone first.'),
      safe && installer && act('Install HomeStall', async () => { const i = installer; installer = null; await i.prompt(); route(); })),
    box('Secure connection', safe ? h('p', {}, 'You are using the secure (https) address.') : [h('p', {}, 'Needed once per phone to install HomeStall on Android and to save many photos at once. It also stops others on your Wi-Fi from reading along. Do these steps on the phone:'), h('ol', {},
      h('li', {}, h('a', { href: '/homestall.crt' }, 'Download the home certificate'), '. If Chrome warns about the file, choose Keep.'),
      h('li', {}, h('b', {}, 'Android: '), 'open the phone’s Settings, search for “CA certificate”, tap it, choose Install anyway and pick homestall.crt. On Samsung it is under Security and privacy, More security settings, Install from phone storage.'),
      h('li', {}, h('b', {}, 'iPhone: '), 'Settings, Profile Downloaded, Install. Then General, About, Certificate Trust Settings, and turn it on.'),
      h('li', {}, h('a', { href: `https://${location.host}/#/phone` }, 'Open the secure address'), ', then install from there.')), h('p', { class: 'small soft' }, 'Android may then say that your network could be monitored. That is its standard message for any certificate you add yourself. This one only works for home addresses.')]));
}
async function me() {
  const [devices, mine] = await load(Promise.all([api('GET', '/api/devices'), api('GET', '/api/profile')]));
  show(nav('me'), h('div', { class: 'title' }, h('div', { class: 'grow' }, h('h1', {}, S.user.name), h('p', { class: 'soft' }, S.user.admin ? 'Admin' : 'User')), act('Sign out', async () => { await api('POST', '/api/logout'); go('#/'); })),
    box('Your details', form([...about(mine), mine.email && field('Current password (only to change your email address)', { name: 'old', type: 'password', autocomplete: 'current-password' })].filter(Boolean), 'Save', async d => { await api('POST', '/api/profile', d); toast('Saved'); await route(); })),
    box('Signed in on', devices.map(d => h('div', { class: 'line' }, h('div', { class: 'grow' }, h('b', {}, d.device), h('div', { class: 'soft small' }, d.here ? 'This device' : `Last used ${ago(d.seen)}`)), !d.here && act('Sign out', async () => { await api('DELETE', `/api/devices/${d.id}`); toast('That device was signed out'); route(); })))),
    box('Change password', form([field('Current password', { name: 'old', type: 'password', autocomplete: 'current-password', required: true }), ...passwords(mine, 'New password')], 'Change', async d => { await api('POST', '/api/password', d); toast('Password changed. Other devices were signed out.'); go('#/'); })));
}

// ---------- adding and updating ----------
const FILES = { private: 'Each person has their own private files', shared: 'Everyone uses the same files together', none: 'Does not keep any files' };
function choose(name, value) { return h('div', { class: 'choice' }, ['private', 'shared'].map(v => h('label', { class: 'check' }, h('input', { type: 'radio', name, value: v, checked: v === value }), FILES[v]))); }
function asks(c, before) {
  const net = i => i === true ? ['Can use the internet and other devices in your home. ', h('b', { class: 'warn' }, 'It could send your files out.')] : Array.isArray(i) ? ['Its pages may contact only: ', h('b', {}, i.join(', '))] : 'No internet access. Your files stay here.';
  const changed = before && JSON.stringify(before.internet) !== JSON.stringify(c.internet);
  return h('ul', { class: 'asks' }, h('li', {}, net(c.internet), changed && h('b', { class: 'warn' }, ' (this is new)')), h('li', {}, c.data.length ? 'Keeps files in its own folder. It cannot see your other files or other apps.' : 'Does not keep any files.'), h('li', {}, c.keepAwake ? 'Stays on all the time.' : `Sleeps after ${c.sleepAfterMinutes} minutes without use.`));
}
function add() {
  const list = h('div', { class: 'stack' }); const look = async source => review(await api('POST', '/api/inspect', { source }));
  show(top('Add app'), h('div', { class: 'card' }, form(field('Paste a git link', { name: 'source', placeholder: 'https://github.com/someone/app', required: true, autocapitalize: 'off', autocomplete: 'off', spellcheck: 'false' }), 'Continue', d => look(d.source))), h('h2', {}, 'Included apps'), list);
  api('GET', '/api/included').then(x => list.replaceChildren(...x.map(a => h('div', { class: 'card row' }, pic(a, 'small'), h('div', { class: 'grow' }, h('b', {}, a.name), h('div', { class: 'soft small' }, a.description || '')), S.apps.some(i => i.source === a.source) ? h('span', { class: 'soft small' }, 'Installed') : act('Get', () => look(a.source)))))).catch(e => toast(e.message));
}
function review(r) {
  const c = r.config, update = !!r.before, guess = r.missing && !update && h('div', { class: 'card' }, h('p', {}, 'This repo has no homestall.json, so please check these guesses. The app’s own instructions usually list them.'), field('Name', { name: 'name', value: c.name, maxlength: '40', required: true }), field('Port the app listens on', { name: 'port', value: String(c.port), inputmode: 'numeric', required: true }), field('Folders where it keeps files (comma between them)', { name: 'data', value: c.data.join(', '), placeholder: '/app/data' }), h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'internet' }), 'Allow internet access (it could send your files out)'));
  const files = !update && (c.data.length || guess) && h('div', { class: 'card' }, h('h2', {}, 'Whose files?'), choose('files', c.files === 'shared' && !guess ? 'shared' : 'private'));
  show(top(update ? `Update ${c.name}` : c.name), c.description && h('p', {}, c.description), h('p', { class: 'soft small' }, `From ${r.from}, version ${r.version}`), !guess && h('div', { class: 'card' }, h('h2', {}, 'This app'), asks(c, r.before)),
    form([guess, files, h('p', { class: 'small soft' }, 'Only install apps from people you trust. HomeStall keeps apps apart, but no wall is perfect.')].filter(Boolean), update ? 'Update' : 'Install', async d => { const answers = guess ? { name: d.name, port: Number(d.port), data: d.data.split(',').map(s => s.trim()).filter(Boolean), internet: d.internet === 'on', files: d.files } : { files: d.files }; progress((await api('POST', '/api/install', { ticket: r.ticket, answers })).job, c.name); }));
}
const showUpdate = review;
async function progress(id, name) {
  const mine = ++turn, step = h('p', { role: 'status' }), log = h('pre'), end = h('div', { class: 'acts' }); show(top(name), h('div', { class: 'card' }, step, h('details', {}, h('summary', {}, 'Details'), log), end));
  while (mine === turn) {
    let j; try { j = await api('GET', `/api/jobs/${id}`); } catch (e) { step.textContent = e.message; if (e.status) return; await new Promise(r => setTimeout(r, 2000)); continue; }
    step.textContent = j.state === 'working' ? `${j.step}…` : j.state === 'done' ? 'Ready to use.' : 'This did not work. Nothing was changed.'; log.textContent = j.log.join('\n');
    if (j.state === 'failed') { step.className = 'error'; end.replaceChildren(h('pre', { class: 'error' }, j.error), h('a', { class: 'btn', href: '#/' }, 'Back to apps')); return; }
    if (j.state === 'done') { S = await api('GET', '/api/state'); const a = S.apps.find(x => x.id === j.app); end.replaceChildren(h('a', { class: 'btn main', ...tab(a) }, `Open ${a.name}`), h('a', { class: 'btn', href: '#/admin/people' }, 'Share it'), h('a', { class: 'btn', href: '#/' }, 'Back to apps')); return; }
    await new Promise(r => setTimeout(r, 1000));
  }
}

// ---------- one app ----------
function appPage(id) {
  const a = S.apps.find(x => x.id === id); if (!a) return go('#/'); const admin = S.user.admin, c = a.config, spot = h('div'), own = a.files === 'private', may = own || admin, run = (m, p, t) => async () => { try { await api('POST', `/api/apps/${id}/${p}`); toast(t); } finally { if (location.hash === `#/app/${id}`) await route(); } };
  const set = (k, label, on) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: on, onchange: async e => { const t = e.target; t.disabled = true; try { await api('POST', `/api/apps/${id}/settings`, { [k]: t.checked }); toast('Saved'); } catch (x) { t.checked = !t.checked; toast(x.message); } finally { t.disabled = false; } } }), label);
  const pickFile = h('input', { type: 'file', accept: '.gz,.tgz,application/gzip', hidden: true, onchange: () => { const f = pickFile.files[0]; if (!f) return; ask(`Replace ${own ? 'your' : 'everyone’s'} files in ${a.name} with “${f.name}”?`, 'What is there now will be replaced. Download a copy first if you may need it.', 'Replace', async () => { const r = await fetch(`/api/apps/${id}/restore`, { method: 'POST', headers: { 'x-homestall': '1' }, body: f }), j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'That did not work'); spot.replaceChildren(); toast('Your files are back'); }); pickFile.value = ''; } });
  const ask = (title, text, yes, fn, extra) => { spot.replaceChildren(h('div', { class: 'card ask' }, h('h2', {}, title), h('p', {}, text), extra, h('div', { class: 'acts' }, act(yes, fn, 'bad'), act('Cancel', async () => spot.replaceChildren())))); spot.scrollIntoView({ block: 'center' }); };
  show(top(a.name), h('div', { class: 'card' }, h('div', { class: 'row' }, pic(a, 'small'), h('div', { class: 'grow' }, h('div', { class: 'pills' }, pill(a.state)), h('div', { class: 'soft small' }, a.state === 'asleep' ? 'It starts by itself when you open it.' : a.description || '')), h('a', { class: 'btn main', ...tab(a) }, 'Open')),
      a.error && h('pre', { class: 'error' }, a.error),
      h('div', { class: 'acts' }, a.state === 'asleep' && act('Start', run('POST', 'start', 'Running')), may && ['awake', 'broken'].includes(a.state) && act('Restart', run('POST', 'restart', 'Restarted')), may && a.state === 'awake' && act('Stop', run('POST', 'sleep', 'Stopped. It starts again when someone opens it.')), may && act('Show log', async () => { const { log } = await api('GET', `/api/apps/${id}/log`); spot.replaceChildren(h('div', { class: 'card' }, h('h2', {}, 'Log'), h('pre', {}, log || 'The log is empty.'))); }))), spot,
    a.files !== 'none' && box(own ? 'Your files' : 'Shared files', h('p', {}, own ? 'Only your sign-in can open these files here. Admins cannot open them through HomeStall.' : 'Everyone with this app sees and changes the same files.'), a.folder && h('p', { class: 'soft small' }, `On the computer: ${a.folder}`), may && h('div', { class: 'acts' }, h('a', { class: 'btn', href: `/api/apps/${id}/copy` }, 'Download a copy'), act('Put a copy back', async () => pickFile.click()), pickFile), may && h('p', { class: 'small soft', style: 'margin:10px 0 0' }, 'The app stops for a moment while the copy is made.')),
    admin && box('Settings', set('everyone', 'Everyone with an account may open it', a.everyone), set('internet', 'Allow full internet access (it could send files out)', c.internet === true), set('keepAwake', 'Keep it on all the time', c.keepAwake), Array.isArray(c.internet) && h('p', { class: 'small soft' }, `Its pages may contact: ${c.internet.join(', ')}`),
      a.files !== 'none' && h('div', { class: 'line' }, h('div', { class: 'grow' }, h('b', {}, 'Whose files'), h('div', { class: 'soft small' }, FILES[a.files])), act('Change', async () => ask(own ? 'Share one set of files with everyone?' : 'Give each person their own files?', own ? 'Your files in this app become visible to everyone who may open it.' : 'The files there now become yours alone. Everyone else starts empty.', 'Change', async () => { await api('POST', `/api/apps/${id}/settings`, { files: own ? 'shared' : 'private' }); toast('Changed'); await route(); })))),
    admin && box('Version', h('p', { class: 'soft small' }, `${a.version}, from ${a.source}`), h('div', { class: 'acts' }, act(a.update ? 'See the update' : 'Check for update', async () => { const r = await api('POST', `/api/apps/${id}/check`); if (r.current) toast('You have the latest version'); else review(r); }, a.update ? 'main' : ''), a.canGoBack && act('Go back to the last version', run('POST', 'back', 'Went back. Files were not changed.')))),
    admin && act('Remove app', async () => { const wipe = h('input', { type: 'checkbox' }); ask(`Remove ${a.name}?`, a.files === 'none' ? 'It keeps no files.' : 'Files are kept, and come back if you install it again.', 'Remove', async () => { await api('POST', `/api/apps/${id}/remove`, { deleteData: wipe.checked }); toast('Removed'); go('#/'); }, a.files !== 'none' && h('label', { class: 'check' }, wipe, 'Also delete everyone’s files in it. This cannot be undone')); }, 'bad'));
}

// ---------- people ----------
async function people() {
  const list = await load(api('GET', '/api/people')), spot = h('div'), boxes = on => S.apps.map(a => h('label', { class: 'check' }, h('input', { type: 'checkbox', value: a.id, checked: a.everyone || on(a.id), disabled: a.everyone }), a.name, a.everyone && h('span', { class: 'soft small' }, 'open to everyone'))), read = e => [...e.querySelectorAll('input:checked:not(:disabled)')].map(i => i.value), pick = h('div', {}, boxes(() => false));
  show(...adminTop('people'), h('div', { class: 'title' }, h('div', { class: 'grow' }, h('h1', {}, 'People'), h('p', { class: 'soft' }, 'Admins manage apps and people. Users open the apps you share with them.'))),
    list.map(p => { const b = h('div', {}, boxes(x => p.apps.includes(x))), admin = p.role === 'admin', self = p.id === S.user.id, sure = h('div');
      const role = async to => { await api('POST', `/api/people/${p.id}/role`, { role: to }); toast('Saved'); route(); };
      const ask = (text, yes, fn, extra) => sure.replaceChildren(h('div', { class: 'ask' }, h('p', {}, text), extra, h('div', { class: 'acts' }, act(yes, fn, 'bad'), act('Cancel', async () => sure.replaceChildren()))));
      return h('div', { class: 'card' }, h('div', { class: 'row' }, h('div', { class: 'grow' }, h('b', {}, p.name, self && ' (you)'), h('div', { class: 'soft small' }, [p.email, `last here ${ago(p.seen)}`].filter(Boolean).join(', '))), h('span', { class: `pill ${admin ? 'admin' : 'user'}` }, admin ? 'Admin' : 'User')),
        admin ? h('p', { class: 'soft small', style: 'margin:8px 0 0' }, 'Can open every app.') : [h('p', { style: 'margin:12px 0 0' }, 'May open:'), b],
        h('div', { class: 'acts' }, !admin && act('Save', async () => { await api('POST', `/api/people/${p.id}/apps`, { apps: read(b) }); toast('Saved'); }, 'main'), admin ? act('Make user', async () => ask(`${self ? 'You' : p.name} will no longer manage apps and people, and can only open apps that are shared.`, 'Make user', () => role('user'))) : act('Make admin', async () => ask(`${p.name} will be able to add and remove apps and people, including you.`, 'Make admin', () => role('admin'))),
          !self && act('Remove', async () => { const wipe = h('input', { type: 'checkbox' }); ask(`Remove ${p.name}? They are signed out everywhere.${p.hasFiles ? ' Their private files are kept closed until you delete them under Storage.' : ''}`, 'Remove', async () => { await api('DELETE', `/api/people/${p.id}`, { deleteFiles: wipe.checked }); toast('Removed'); route(); }, p.hasFiles && h('label', { class: 'check' }, wipe, 'Delete their private files now. This cannot be undone')); }, 'bad')), sure); }),
    box('New accounts', h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: S.signup, onchange: async e => { const t = e.target; try { await api('POST', '/api/signups', { open: t.checked }); toast('Saved'); } catch (x) { t.checked = !t.checked; toast(x.message); } } }), 'Anyone on the home network can create an account'), h('p', { class: 'soft small' }, 'New people join as users. They can open the apps you share with them, and apps that are open to everyone.')),
    box('Invite someone', h('p', {}, 'An invite lets you choose the apps before they join. Which apps may they open?'), S.apps.length ? pick : h('p', { class: 'soft' }, 'No apps yet. You can share apps later.'), h('div', { class: 'acts' }, act('Make invite code', async () => spot.replaceChildren(qrCard(await api('POST', '/api/invite', { apps: read(pick), origin: location.origin }), 'They scan this on your home Wi-Fi and create their account. It works once, for 24 hours.')), 'main'))), spot);
}

// ---------- manage: every app on one screen ----------
async function manage() {
  let o = []; const mine = turn, rows = new Map(), review = new Set(), one = n => n === 1;
  const sum = h('p', { class: 'soft', role: 'status' }), files = a => (o.find(x => x.id === a.id)?.spaces || []), total = () => o.flatMap(a => a.spaces).reduce((n, s) => n + (s.bytes || 0), 0);
  const refresh = async () => { const s = await api('GET', '/api/state'); if (mine !== turn) return; const same = s.user?.admin && s.apps.map(a => a.id).join() === S.apps.map(a => a.id).join(); S = s; if (same) paint(); else await route(); };
  const did = (url, text) => async () => { try { await api('POST', url); toast(text); } finally { await refresh(); } };
  const done = r => { r.apps.forEach(x => x.review && review.add(x.id)); const n = k => r.apps.filter(x => x[k]).length, say = [n('job') && `${n('job')} ${one(n('job')) ? 'app is' : 'apps are'} updating`, n('review') && `${n('review')} ${one(n('review')) ? 'needs' : 'need'} your OK first`, n('error') && r.apps.find(x => x.error).error, r.failed?.length && `Could not check ${r.failed.join(', ')}`].filter(Boolean); toast(say.join('. ') || (n('busy') ? 'Already updating' : 'Everything is up to date')); };
  const see = async a => { const r = await api('POST', `/api/apps/${a.id}/check`); if (r.current) { toast('You have the latest version'); await refresh(); } else showUpdate(r); };
  const all = act('Update all', async () => { try { done(await api('POST', '/api/update')); } finally { await refresh(); } }, 'main');
  const row = first => {
    const pills = h('div', { class: 'pills' }), info = h('div', { class: 'soft small' }), acts = h('div', { class: 'acts' }), trouble = h('div'), sure = h('div'); let seen = '';
    const ask = (a) => { const wipe = h('input', { type: 'checkbox' }); sure.replaceChildren(h('div', { class: 'ask' }, h('p', {}, h('b', {}, `Uninstall ${a.name}?`), ' ', a.files === 'none' ? 'It keeps no files.' : 'Files are kept, and come back if you install it again.'), a.files !== 'none' && h('label', { class: 'check' }, wipe, 'Also delete everyone’s files in it. This cannot be undone'), h('div', { class: 'acts' }, act('Uninstall', async () => { await api('POST', `/api/apps/${a.id}/remove`, { deleteData: wipe.checked }); toast('Uninstalled'); await route(); }, 'bad'), act('Cancel', async () => sure.replaceChildren())))); };
    const draw = a => {
      const key = JSON.stringify([a.all, a.job, a.update, a.version, review.has(a.id), files(a)]); if (key === seen) return; seen = key;
      const working = a.job?.state === 'working', st = working ? 'updating' : a.all.state, on = ['awake', 'broken'].includes(st), l = files(a), bytes = l.reduce((n, s) => n + (s.bytes || 0), 0);
      pills.replaceChildren(pill(st), ...(a.update && !working ? [h('span', { class: 'pill new' }, 'Update')] : []));
      info.textContent = working ? `${a.job.step}…` : [a.files === 'private' && a.all.copies > 1 && `${a.all.running} of ${a.all.copies} people’s copies running`, a.files !== 'none' && l.length > 0 && `${size(bytes)} files`, l.filter(s => s.memory).length === 1 && st === 'awake' && `${l.find(s => s.memory).memory} memory`, `version ${a.version.slice(0, 7)}`].filter(Boolean).join(', ');
      trouble.replaceChildren(...(a.job?.state === 'failed' ? [h('pre', { class: 'error' }, `The update did not work, so the old version is still in use.\n${a.job.error}`)] : []), ...(a.error && st === 'broken' ? [h('pre', { class: 'error' }, a.error)] : []));
      acts.replaceChildren(...[h('a', { class: 'btn', ...tab(a) }, 'Open'), !on && act('Start', did(`/api/apps/${a.id}/start`, `${a.name} is running`)), on && act('Stop', did(`/api/manage/${a.id}/stop`, `${a.name} is stopped. It starts again when someone opens it.`)), on && act('Restart', did(`/api/manage/${a.id}/restart`, `${a.name} was restarted`)),
        act(review.has(a.id) ? 'Review update' : a.update ? 'Update' : 'Check for update', async () => { if (review.has(a.id)) return see(a); const r = await api('POST', '/api/update', { id: a.id }); if (r.apps[0].review) return see(a); if (r.apps[0].current) toast('You have the latest version'); else done(r); await refresh(); }, a.update ? 'main' : ''),
        h('a', { class: 'btn', href: `#/app/${a.id}` }, 'Settings'), act('Uninstall', async () => ask(a), 'bad')].filter(Boolean));
      if (working || ['starting', 'updating'].includes(st)) acts.querySelectorAll('button').forEach(b => { b.disabled = true; });
    };
    rows.set(first.id, draw); return h('div', { class: 'card' }, h('div', { class: 'row' }, pic(first, 'small'), h('div', { class: 'grow' }, h('div', { class: 'head' }, h('b', {}, first.name), pills), info)), acts, trouble, sure);
  };
  const paint = () => { const n = k => S.apps.filter(a => k.includes(a.all.state)).length, up = S.apps.filter(a => a.update).length; sum.textContent = `${n(['awake', 'starting', 'updating'])} running, ${n(['asleep'])} asleep, ${n(['broken'])} broken.${o.length ? ` App files use ${size(total())}.` : ''}`; all.textContent = up ? `Update all (${up})` : 'Update all'; S.apps.forEach(a => rows.get(a.id)?.(a)); };
  show(...adminTop('apps'), h('div', { class: 'title wrap' }, h('div', { class: 'grow' }, h('h1', {}, 'Manage apps'), sum), h('div', { class: 'acts' }, h('a', { class: 'btn', href: '#/add' }, 'Add app'), all)),
    S.apps.length ? S.apps.map(row) : h('div', { class: 'card empty' }, h('h2', {}, 'No apps yet'), h('p', { class: 'soft' }, 'Add one from the included apps, or paste a git link.')));
  const measure = () => api('GET', '/api/overview').then(x => { if (mine === turn) { o = x; paint(); } }).catch(() => {}); // takes a moment, so the page does not wait for it
  measure();
  paint(); (async () => { while (mine === turn) { await new Promise(r => setTimeout(r, 2500)); if (mine === turn && !document.hidden) await refresh().catch(() => {}); } })();
}

// ---------- where files are kept ----------
async function storage() {
  show(...adminTop('storage'), h('h1', {}, 'Storage'), h('p', { class: 'soft', role: 'status' }, 'Measuring files…'));
  const [o, d] = await load(Promise.all([api('GET', '/api/overview'), api('GET', '/api/storage')])), mine = turn, state = h('div', { role: 'status' });
  const del = (text, url) => { const b = act('Delete files', async () => { if (b.dataset.sure) { await api('POST', url); toast('Deleted'); route(); } else { b.dataset.sure = '1'; b.textContent = 'Delete for good?'; toast(text); } }, 'bad'); return b; };
  const left = o.flatMap(a => a.removed ? [h('div', { class: 'line' }, h('div', { class: 'grow' }, a.name, h('div', { class: 'soft small' }, `Uninstalled, ${size(a.spaces.reduce((n, s) => n + (s.bytes || 0), 0))} files kept`)), del(`This deletes every file kept from ${a.name}`, `/api/kept/${a.id}/delete`))] : a.spaces.filter(s => s.former).map(s => h('div', { class: 'line' }, h('div', { class: 'grow' }, `${a.name}: ${s.who}`, h('div', { class: 'soft small' }, `No longer here, ${size(s.bytes || 0)} files kept`)), del(`This deletes the files ${s.who} left behind`, `/api/spaces/${s.key}/delete`))));
  const used = o.filter(a => !a.removed && a.spaces.some(s => !s.former));
  const paint = m => { state.replaceChildren(...(!m ? [] : m.state === 'working' ? [h('p', {}, h('b', {}, `${m.step}…`)), h('p', { class: 'soft small' }, `Moving to ${m.to}. Apps cannot be opened until this is done. You can leave this page.`)] : m.state === 'failed' ? [h('p', { class: 'error' }, `The move did not work: ${m.error} Everything is still where it was.`)] : [h('p', {}, h('b', {}, 'Moved. '), m.from ? `Every file was compared. The old folder ${m.from} was left as it is, so you can delete it when you are happy.` : 'Every file was compared. The old copies are still in Docker’s storage.')])); const b = change.querySelector('button.main'); if (b) b.disabled = m?.state === 'working'; };
  const change = form(field(d.folder ? 'Move everything to' : 'Keep files in this folder', { name: 'folder', placeholder: '/home/me/HomeStall', required: true, autocapitalize: 'off', autocomplete: 'off', spellcheck: 'false' }), d.folder ? 'Move files' : 'Use this folder', async x => { await api('POST', '/api/storage', x); follow(); });
  const follow = async () => { for (;;) { const s = await api('GET', '/api/state').catch(() => null); if (mine !== turn) return; if (s) { paint(s.moving); if (s.moving?.state !== 'working') { if (s.moving?.state === 'done') { S = s; return route(); } return; } } await new Promise(r => setTimeout(r, 1000)); } };
  show(...adminTop('storage'), h('div', { class: 'title' }, h('div', { class: 'grow' }, h('h1', {}, 'Storage'), h('p', { class: 'soft' }, 'Where the files of all apps are kept, with one folder per app.'))),
    box('Data folder', h('p', { style: 'overflow-wrap:anywhere' }, h('b', {}, d.folder || 'Docker’s own storage')), d.error ? h('p', { class: 'error' }, d.error) : d.folder && h('p', { class: 'soft small' }, `${size(d.used)} used, ${size(d.free)} free on that disk`), state),
    box('Change the folder', change, h('p', { class: 'soft small', style: 'margin-top:12px' }, 'Enter a full path on the computer that runs HomeStall. The last folder is created if needed and must be empty. Apps stop while files are copied and compared. The old folder is not deleted.')),
    used.length > 0 && box('Who uses what', used.map(a => a.spaces.filter(s => !s.former).map(s => h('div', { class: 'line' }, h('div', { class: 'grow' }, `${a.name}: ${s.who}`, h('div', { class: 'soft small' }, s.bytes == null ? 'Keeps no files' : `${size(s.bytes)} files`)))))),
    left.length > 0 && box('Files left behind', left),
  );
  paint(S.moving); if (S.moving?.state === 'working') follow();
}
async function activity() {
  const log = await load(api('GET', '/api/activity'));
  show(...adminTop('activity'), h('div', { class: 'title' }, h('div', { class: 'grow' }, h('h1', {}, 'Activity'), h('p', { class: 'soft' }, 'What happened in this HomeStall, newest first.'))),
    h('div', { class: 'card' }, !log.length && h('p', { class: 'soft' }, 'Nothing yet.'), log.map(x => h('div', { class: 'line small' }, h('div', { class: 'grow' }, h('b', {}, x.who), ` ${x.what}`), h('span', { class: 'soft' }, ago(x.at))))));
}

async function route() {
  turn++; const mine = turn, [, page, arg, to] = location.hash.split('/');
  try {
    const s = await api('GET', '/api/state'); if (mine !== turn) return; S = s; if (page === 'setup' && S.setup) return setup(arg); if (page === 'join') return join(arg);
    if (S.setup) return card('Almost there', 'Open the setup link that the installer showed on the computer.', h('span')); if (!S.user) return page === 'signup' ? signup(arg, to) : login(page === 'login' ? arg : null, to);
    if (page === 'login' && S.apps.some(a => a.port === Number(arg))) return location.assign(appUrl(arg, to));
    await ({ me, phone, app: () => appPage(arg), ...(S.user.admin && { add, admin: () => ({ people, storage, activity }[arg] || manage)(), people, manage }) }[page] || home)();
  } catch (e) { if (e !== LEFT && mine === turn) card('HomeStall', e.message, act('Try again', route, 'main')); }
}
addEventListener('hashchange', route); route();
