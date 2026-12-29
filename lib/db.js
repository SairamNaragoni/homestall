import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const DATA = path.resolve(process.env.HOMESTALL_DATA || 'data');
fs.mkdirSync(DATA, { recursive: true });
export const db = new DatabaseSync(path.join(DATA, 'homestall.db'));
db.exec(`
PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, hash TEXT NOT NULL, admin INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, seen INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS links (token TEXT PRIMARY KEY, user INTEGER REFERENCES users(id) ON DELETE CASCADE, apps TEXT NOT NULL DEFAULT '[]', expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS apps (id TEXT PRIMARY KEY, port INTEGER NOT NULL UNIQUE, source TEXT NOT NULL, config TEXT NOT NULL, version TEXT NOT NULL, image TEXT NOT NULL, previous TEXT, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS grants (user INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, app TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE, PRIMARY KEY (user, app));
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
`);
// The random end keeps a new person away from the files of an earlier person with the same name
export const slug = s => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24).replace(/-$/, '');
export const folderName = (app, who) => `${app}/${(who && slug(who)) || (who ? 'person' : 'shared')}-${crypto.randomBytes(4).toString('hex')}`;
// ---------- upgrades, one step per version ----------
const version = () => db.prepare('PRAGMA user_version').get().user_version;
function keepCopy(n) { const copy = path.join(DATA, `before-upgrade-${n}.db`); if (db.prepare('SELECT count(*) n FROM users').get().n && !fs.existsSync(copy)) db.exec(`VACUUM INTO '${copy.replace(/'/g, "''")}'`); }
if (version() < 1) {
  keepCopy(1);
  const base = Number(process.env.HOMESTALL_PORT || 4700);
  db.exec(`BEGIN;
    ALTER TABLE sessions ADD COLUMN device TEXT NOT NULL DEFAULT 'Unknown device';
    ALTER TABLE sessions ADD COLUMN created INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE apps ADD COLUMN files TEXT NOT NULL DEFAULT 'shared' CHECK (files IN ('private', 'shared'));
    -- One row per running copy of an app and its files. owner: the only person who may open it. No owner and no former owner: shared.
    ALTER TABLE apps ADD COLUMN removed INTEGER NOT NULL DEFAULT 0; -- 1: uninstalled, but its files were kept
    CREATE TABLE spaces (key TEXT PRIMARY KEY, app TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE, owner INTEGER REFERENCES users(id), former TEXT, slot INTEGER NOT NULL UNIQUE, error TEXT, created INTEGER NOT NULL);
    CREATE UNIQUE INDEX one_space_each ON spaces (app, ifnull(owner, 0)) WHERE former IS NULL;
    CREATE TABLE activity (at INTEGER NOT NULL, who TEXT NOT NULL, what TEXT NOT NULL);
    INSERT INTO spaces SELECT id, id, NULL, NULL, (port - ${base}) * 16, NULL, created FROM apps;`);
  // With a single person there is no doubt whose files these are
  const only = db.prepare('SELECT id FROM users').all(); if (only.length === 1) for (const a of db.prepare('SELECT id, config FROM apps').all()) if (JSON.parse(a.config).data.length) { db.prepare("UPDATE apps SET files = 'private' WHERE id = ?").run(a.id); db.prepare('UPDATE spaces SET owner = ? WHERE app = ?').run(only[0].id, a.id); }
  db.exec('PRAGMA user_version = 1; COMMIT;');
}
if (version() < 2) {
  keepCopy(2);
  db.exec(`BEGIN;
    ALTER TABLE users ADD COLUMN email TEXT COLLATE NOCASE; -- empty only for accounts made before version 2
    ALTER TABLE users ADD COLUMN first TEXT; ALTER TABLE users ADD COLUMN last TEXT; ALTER TABLE users ADD COLUMN gender TEXT; ALTER TABLE users ADD COLUMN born TEXT;
    CREATE UNIQUE INDEX one_email_each ON users (email) WHERE email IS NOT NULL;
    ALTER TABLE apps ADD COLUMN everyone INTEGER NOT NULL DEFAULT 0; -- 1: every account may open it
    PRAGMA user_version = 2; COMMIT;`);
}
if (version() < 3) { // gender is now male, female or other; anything else is asked again
  keepCopy(3);
  db.exec("BEGIN; UPDATE users SET gender = CASE gender WHEN 'man' THEN 'male' WHEN 'woman' THEN 'female' WHEN 'nonbinary' THEN 'other' ELSE NULL END; PRAGMA user_version = 3; COMMIT;");
}
if (version() < 4) { // where each copy's files are, inside the data folder: app/who-xxxx
  keepCopy(4); db.exec('BEGIN; ALTER TABLE spaces ADD COLUMN folder TEXT;');
  for (const s of db.prepare('SELECT s.key, s.app, s.former, u.name FROM spaces s LEFT JOIN users u ON u.id = s.owner').all()) db.prepare('UPDATE spaces SET folder = ? WHERE key = ?').run(folderName(s.app, s.name || s.former), s.key);
  db.exec('PRAGMA user_version = 4; COMMIT;');
}
const cache = new Map();
const q = sql => { if (!cache.has(sql)) cache.set(sql, db.prepare(sql)); return cache.get(sql); };
export const get = (sql, ...a) => q(sql).get(...a);
export const all = (sql, ...a) => q(sql).all(...a);
export const run = (sql, ...a) => q(sql).run(...a);
export const meta = k => get('SELECT v FROM meta WHERE k = ?', k)?.v;
export const setMeta = (k, v) => run('INSERT INTO meta VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', k, String(v));
export function note(who, what) { run('INSERT INTO activity VALUES (?, ?, ?)', Date.now(), who, what); run('DELETE FROM activity WHERE at < (SELECT at FROM activity ORDER BY at DESC LIMIT 1 OFFSET 999)'); }
export const fail = (status, message) => Object.assign(new Error(message), { status });
