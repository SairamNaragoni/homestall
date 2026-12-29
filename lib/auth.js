// Accounts, sign-in and one-time links. Only hashes of passwords, sessions and links are stored.
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { GENDERS, passwordChecks } from '../public/rules.js';
import { all, fail, get, meta, run, setMeta } from './db.js';

const scrypt = promisify(crypto.scrypt), COOKIE = 'homestall', DAY = 864e5, KEEP = 90 * DAY;
const sha = t => crypto.createHash('sha256').update(t).digest('hex');
const token = () => crypto.randomBytes(24).toString('base64url');
const same = (a, b) => { const x = Buffer.from(sha(a)), y = Buffer.from(sha(b)); return crypto.timingSafeEqual(x, y); };

async function hashPassword(p) { const salt = crypto.randomBytes(16); return `${salt.toString('hex')}:${(await scrypt(p, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 128e6 })).toString('hex')}`; }
async function checkPassword(p, stored) { const [salt, want] = stored.split(':').map(x => Buffer.from(x, 'hex')); return crypto.timingSafeEqual(await scrypt(p, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 128e6 }), want); }
const nobody = await hashPassword(token()); // unknown names take as long as wrong passwords

// ---------- who someone is ----------
const EMAIL = /^[^\s@<>"',;:\\()[\]]{1,64}@[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i;
function cleanProfile(d) {
  const part = (v, what) => { v = String(v ?? '').trim().replace(/\s+/g, ' '); if (!/^[\p{L}\p{M}][\p{L}\p{M} .'’-]{0,39}$/u.test(v)) throw fail(400, `Please check the ${what}. Use up to 40 letters.`); return v; };
  const p = { first: part(d.first, 'first name'), last: part(d.last, 'last name'), email: String(d.email ?? '').trim().toLowerCase(), gender: String(d.gender ?? ''), born: String(d.born ?? '') };
  if (p.email.length > 200 || !EMAIL.test(p.email)) throw fail(400, 'Please check the email address');
  if (!Object.hasOwn(GENDERS, p.gender)) throw fail(400, 'Please choose a gender');
  const t = /^\d{4}-\d\d-\d\d$/.test(p.born) ? new Date(`${p.born}T00:00:00Z`) : null, year = new Date().getUTCFullYear();
  if (!t || Number.isNaN(+t) || t.toISOString().slice(0, 10) !== p.born || +t > Date.now() || t.getUTCFullYear() < year - 120) throw fail(400, 'Please check the date of birth');
  return p;
}
function cleanPassword(password, confirm, about) {
  if (typeof password !== 'string') throw fail(400, 'Please enter a password'); const bad = passwordChecks(password, about).filter(([, ok]) => !ok).map(([t]) => t);
  if (bad.length) throw fail(400, `This password is not strong enough. Still needed: ${bad.join('; ')}.`); if (password !== confirm) throw fail(400, 'The two passwords are not the same'); return password;
}
const emailFree = (email, except = 0) => { if (get('SELECT 1 FROM users WHERE email = ? AND id <> ?', email, except)) throw fail(409, 'There is already an account with this email address'); };
// The name shown to others and passed to apps. Two people with the same name get "Sam Lee" and "Sam Lee 2".
const freeName = (p, except = 0) => { const base = `${p.first} ${p.last}`; let n = base; for (let i = 2; get('SELECT 1 FROM users WHERE name = ? AND id <> ?', n, except); i++) n = `${base} ${i}`; return n; };
const checkNew = d => { const p = cleanProfile(d); cleanPassword(d.password, d.confirm, p); emailFree(p.email); return p; };

export const needsSetup = () => !get('SELECT 1 FROM users LIMIT 1');
export function setupCode() { if (!needsSetup()) return null; if (!meta('setup')) setMeta('setup', process.env.HOMESTALL_SETUP_CODE || token()); return meta('setup'); }
async function addUser(d, admin) {
  const p = checkNew(d), hash = await hashPassword(d.password); emailFree(p.email); // nothing waits between this check and the insert
  return Number(run('INSERT INTO users (name, hash, admin, created, email, first, last, gender, born) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', freeName(p), hash, admin ? 1 : 0, Date.now(), p.email, p.first, p.last, p.gender, p.born).lastInsertRowid);
}
let settingUp = false;
export async function setup(d) {
  if (settingUp || !needsSetup() || !same(String(d.code ?? ''), setupCode())) throw fail(403, 'This setup link is not valid. Open the link the installer showed.');
  settingUp = true; try { const id = await addUser(d, true); run("DELETE FROM meta WHERE k = 'setup'"); return id; } finally { settingUp = false; }
}
// Anyone on the home network may make a user account. It opens nothing until an app is shared with that person or with everyone.
export const signupOpen = () => meta('signup') !== 'closed';
export const setSignup = open => setMeta('signup', open ? 'open' : 'closed');
const made = new Map();
export async function signUp(d, address) {
  if (needsSetup()) throw fail(403, 'HomeStall is not set up yet'); if (!signupOpen()) throw fail(403, 'New accounts are switched off. Ask an admin for an invite.');
  checkNew(d); const t = (made.get(address) || []).filter(x => x > Date.now() - 36e5); if (t.length >= 10) throw fail(429, 'Too many new accounts from here. Try again in an hour.');
  if (get('SELECT count(*) n FROM users').n >= 500) throw fail(403, 'HomeStall has no room for more accounts'); if (made.size > 5000) made.clear(); made.set(address, [...t, Date.now()]);
  return addUser(d, false);
}
export const profile = id => get('SELECT name, email, first, last, gender, born FROM users WHERE id = ?', id);
export async function saveProfile(id, d) {
  const p = cleanProfile(d), u = get('SELECT * FROM users WHERE id = ?', id);
  if (u.email && u.email.toLowerCase() !== p.email && !await checkPassword(String(d.old ?? '').slice(0, 200), u.hash)) throw fail(403, 'To change your email address, enter your current password');
  emailFree(p.email, id); run('UPDATE users SET name = ?, email = ?, first = ?, last = ?, gender = ?, born = ? WHERE id = ?', freeName(p, id), p.email, p.first, p.last, p.gender, p.born, id);
}
// By email. Accounts from before emails were asked for can still use their name until they add one.
export const findUser = who => { who = String(who ?? '').trim(); return get('SELECT * FROM users WHERE email = ?', who) || get('SELECT * FROM users WHERE name = ? AND email IS NULL', who); };

// ---------- signing in ----------
const tries = new Map(); // name + address -> { n, until }
export async function login({ email, password }, address) {
  const key = `${String(email).trim().toLowerCase().slice(0, 200)}|${address}`, t = tries.get(key);
  if (t?.until > Date.now()) throw fail(429, `Too many tries. Wait ${Math.ceil((t.until - Date.now()) / 1000)} seconds.`);
  const n = (t?.n || 0) + 1; if (tries.size > 5000) tries.clear();
  tries.set(key, { n, until: n >= 5 ? Date.now() + Math.min(300, 5 * 2 ** (n - 5)) * 1000 : 0 }); // counted before the slow check, so parallel guesses count too
  const u = findUser(email);
  if (!await checkPassword(String(password ?? '').slice(0, 200), u?.hash || nobody) || !u) throw fail(401, 'Wrong email or password');
  tries.delete(key); return u.id;
}
export function deviceName(ua = '') {
  const on = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Macintosh/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '', by = /Edg/.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /Chrome|CriOS/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : '';
  return [on, by].filter(Boolean).join(', ') || 'Unknown device';
}
export function startSession(user, req) { const t = token(), now = Date.now(); run('DELETE FROM sessions WHERE seen < ?', now - KEEP); run('INSERT INTO sessions (token, user, seen, device, created) VALUES (?, ?, ?, ?, ?)', sha(t), user, now, deviceName(req.headers['user-agent']), now); return `${COOKIE}=${t}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${KEEP / 1000}`; }
export const devices = (user, req) => { const mine = sha(readCookie(req) || ''); return all('SELECT rowid AS id, token, device, seen FROM sessions WHERE user = ? ORDER BY seen DESC', user).map(({ token: t, ...d }) => ({ ...d, here: t === mine })); };
export const signOutDevice = (user, id) => run('DELETE FROM sessions WHERE rowid = ? AND user = ?', Number(id), user);
export const endCookie = `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
const readCookie = req => (req.headers.cookie || '').split(';').map(c => c.trim()).find(c => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
export function whoIs(req) {
  const t = readCookie(req); if (!t) return null;
  const s = get('SELECT s.token, s.seen, s.device, u.id, u.name, u.admin, u.email FROM sessions s JOIN users u ON u.id = s.user WHERE s.token = ?', sha(t));
  if (!s || s.seen < Date.now() - KEEP) return null;
  if (s.device === 'Unknown device') { const n = deviceName(req.headers['user-agent']); if (n !== s.device) run('UPDATE sessions SET device = ? WHERE token = ?', n, s.token); } // signed in before devices were recorded
  if (s.seen < Date.now() - DAY / 4) run('UPDATE sessions SET seen = ? WHERE token = ?', Date.now(), s.token);
  return { id: s.id, name: s.name, admin: !!s.admin, role: s.admin ? 'admin' : 'user', noEmail: !s.email };
}
export const logout = req => { const t = readCookie(req); if (t) run('DELETE FROM sessions WHERE token = ?', sha(t)); };
// Apps must never see the HomeStall cookie, and must not be able to set it
export const withoutOurCookie = header => (header || '').split(';').map(c => c.trim()).filter(c => c && !c.startsWith(`${COOKIE}=`)).join('; ');
export const isOurCookie = setCookie => new RegExp(`^\\s*${COOKIE}\\s*=`, 'i').test(setCookie);
export async function changePassword(user, { old, password, confirm }) {
  const u = get('SELECT * FROM users WHERE id = ?', user); if (!await checkPassword(String(old ?? '').slice(0, 200), u.hash)) throw fail(403, 'The current password is wrong');
  run('UPDATE users SET hash = ? WHERE id = ?', await hashPassword(cleanPassword(password, confirm, u)), user); run('DELETE FROM sessions WHERE user = ?', user);
}

export async function resetPassword(user) { const p = crypto.randomBytes(12).toString('base64url'); run('UPDATE users SET hash = ? WHERE id = ?', await hashPassword(p), user); run('DELETE FROM sessions WHERE user = ?', user); return p; }

// ---------- one-time links (shown as QR codes) ----------
export function makeLink({ user = null, apps = [], minutes }) { const t = token(); run('DELETE FROM links WHERE expires < ?', Date.now()); run('INSERT INTO links VALUES (?, ?, ?, ?)', sha(t), user, JSON.stringify(apps), Date.now() + minutes * 60000); return t; }
const readLink = t => { const l = get('SELECT * FROM links WHERE token = ? AND expires > ?', sha(String(t ?? '')), Date.now()); if (!l) throw fail(410, 'This link was already used or has expired. Ask for a new one.'); return l; };
export const linkKind = t => readLink(t).user ? 'device' : 'invite';
export async function useLink({ token: t, ...d }) {
  const l = readLink(t);
  if (!l.user) checkNew(d); // before the link is used up
  if (!run('DELETE FROM links WHERE token = ?', l.token).changes) throw fail(410, 'This link was already used');
  if (l.user) return l.user;
  const id = await addUser(d, false); setGrants(id, JSON.parse(l.apps)); return id;
}

// ---------- who may open what ----------
export const mayOpen = (user, app) => user.admin || !!get('SELECT 1 FROM apps WHERE id = ? AND everyone = 1 AND removed = 0', app) || !!get('SELECT 1 FROM grants WHERE user = ? AND app = ?', user.id, app);
export function setGrants(user, apps) { if (!Array.isArray(apps)) throw fail(400, 'Bad app list'); run('DELETE FROM grants WHERE user = ?', user); for (const a of apps) if (get('SELECT 1 FROM apps WHERE id = ?', String(a))) run('INSERT OR IGNORE INTO grants VALUES (?, ?)', user, a); }
export const people = () => all('SELECT id, name, admin, email FROM users ORDER BY created').map(u => ({ id: u.id, name: u.name, email: u.email, role: u.admin ? 'admin' : 'user', apps: all('SELECT app FROM grants WHERE user = ?', u.id).map(g => g.app), seen: get('SELECT max(seen) s FROM sessions WHERE user = ?', u.id).s, hasFiles: get('SELECT count(*) n FROM spaces WHERE owner = ?', u.id).n > 0 }));
export const person = id => get('SELECT id, name, admin FROM users WHERE id = ?', Number(id)) || (() => { throw fail(404, 'That person does not exist'); })();
const keepAnAdmin = p => { if (p.admin && get('SELECT count(*) n FROM users WHERE admin = 1').n < 2) throw fail(400, 'HomeStall needs at least one admin. Make someone else an admin first.'); };
// The two roles. admin: apps, people, settings. user: opens the apps shared with them and controls their own files.
export function setRole(id, role) { if (!['admin', 'user'].includes(role)) throw fail(400, 'The role must be admin or user'); const p = person(id); if (role === 'user') keepAnAdmin(p); run('UPDATE users SET admin = ? WHERE id = ?', role === 'admin' ? 1 : 0, p.id); return p; }
export function mayRemove(id, me) { const p = person(id); if (p.id === me) throw fail(400, 'You cannot remove yourself'); keepAnAdmin(p); return p; }
export const lockOut = id => { run('DELETE FROM sessions WHERE user = ?', id); run('DELETE FROM links WHERE user = ?', id); };
export const removePerson = id => run('DELETE FROM users WHERE id = ?', id); // refuses while they still own files
