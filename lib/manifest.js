// Reads and checks homestall.json. Everything here comes from strangers' repos, so nothing is trusted.
import fs from 'node:fs';
import path from 'node:path';
import { fail } from './db.js';

const HOST = /^(\*\.)?([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/;
const KEYS = ['name', 'description', 'icon', 'port', 'data', 'internet', 'sleepAfterMinutes', 'keepAwake', 'files', 'memoryMb', 'image', 'env'];
const text = (v, max, what) => { if (typeof v !== 'string' || !v.trim() || v.length > max || /[\0-\x1f\x7f]/.test(v)) throw fail(400, `homestall.json: "${what}" must be text of up to ${max} characters`); return v.trim(); };
const whole = (v, lo, hi, what) => { if (!Number.isInteger(v) || v < lo || v > hi) throw fail(400, `homestall.json: "${what}" must be a whole number from ${lo} to ${hi}`); return v; };

export function checkConfig(c) {
  if (!c || typeof c !== 'object' || Array.isArray(c)) throw fail(400, 'homestall.json must be an object');
  for (const k of Object.keys(c)) if (!KEYS.includes(k)) throw fail(400, `homestall.json: "${k}" is not a known setting. Known: ${KEYS.join(', ')}`);
  const o = { name: text(c.name, 40, 'name'), port: whole(c.port, 1, 65535, 'port') };
  if (c.description) o.description = text(c.description, 200, 'description');
  if (c.icon) { o.icon = text(c.icon, 200, 'icon'); if (!/\.(png|jpe?g|webp)$/i.test(o.icon)) throw fail(400, 'homestall.json: "icon" must be a png, jpg or webp file'); }
  o.data = (c.data == null ? [] : [c.data].flat()).map(d => { d = text(d, 200, 'data'); if (!/^\/[\w./-]+$/.test(d) || path.posix.normalize(d) !== d || d.split('/').length < 2 || /^\/(proc|sys|dev|etc|run|bin|sbin|lib|lib64|usr\/?$|usr\/(bin|sbin|lib))(\/|$)/.test(d)) throw fail(400, `homestall.json: "data" folder ${d} is not allowed. Use a full path such as /app/data`); return d; });
  if (o.data.length > 8) throw fail(400, 'homestall.json: at most 8 data folders');
  o.internet = Array.isArray(c.internet) ? c.internet.map(h => { if (typeof h !== 'string' || !HOST.test(h)) throw fail(400, `homestall.json: "internet" address ${h} is not valid. Use a name such as cdn.example.com`); return h; }) : c.internet === undefined ? false : c.internet;
  if (typeof o.internet !== 'boolean' && !Array.isArray(o.internet)) throw fail(400, 'homestall.json: "internet" must be true, false or a list of addresses');
  if (Array.isArray(o.internet) && !o.internet.length) o.internet = false;
  if (Array.isArray(o.internet) && o.internet.length > 20) throw fail(400, 'homestall.json: at most 20 internet addresses');
  o.sleepAfterMinutes = c.sleepAfterMinutes === undefined ? 15 : whole(c.sleepAfterMinutes, 1, 1440, 'sleepAfterMinutes');
  if (c.keepAwake !== undefined && typeof c.keepAwake !== 'boolean') throw fail(400, 'homestall.json: "keepAwake" must be true or false');
  o.keepAwake = !!c.keepAwake;
  if (c.files !== undefined && !['private', 'shared'].includes(c.files)) throw fail(400, 'homestall.json: "files" must be "private" or "shared"');
  o.files = !o.data.length ? 'shared' : c.files || 'private'; // each person gets their own files unless the app is made for sharing
  o.memoryMb = c.memoryMb === undefined ? 2048 : whole(c.memoryMb, 64, 16384, 'memoryMb');
  if (c.image) { o.image = text(c.image, 200, 'image'); if (!/^[a-z0-9][\w.\/:@-]*$/i.test(o.image)) throw fail(400, 'homestall.json: "image" is not a valid image name'); }
  o.env = {}; for (const [k, v] of Object.entries(c.env || {})) { if (!/^[A-Z_][A-Z0-9_]{0,60}$/i.test(k) || !['string', 'number', 'boolean'].includes(typeof v) || String(v).length > 1000) throw fail(400, `homestall.json: "env" entry ${k} is not valid`); o.env[k] = String(v); }
  return o;
}
// A file inside the repo, never outside it (links could point anywhere)
export function inside(dir, file) { const root = fs.realpathSync(dir); let f; try { f = fs.realpathSync(path.join(root, file)); } catch { return null; } return f.startsWith(root + path.sep) && fs.statSync(f).isFile() ? f : null; }

// Returns { config, missing }: `missing` is true when the person must confirm guesses because there is no homestall.json
export function readRepo(dir, fallbackName) {
  const mf = inside(dir, 'homestall.json'), df = inside(dir, 'Dockerfile');
  if (mf) {
    let raw; if (fs.statSync(mf).size > 65536) throw fail(400, 'homestall.json is too big');
    try { raw = JSON.parse(fs.readFileSync(mf, 'utf8')); } catch (e) { throw fail(400, `homestall.json is not valid JSON: ${e.message}`); }
    const config = checkConfig(raw); if (!df && !config.image) throw fail(400, 'This repo needs a Dockerfile, or an "image" in homestall.json'); return { config, missing: false };
  }
  if (!df) throw fail(400, 'This repo has no homestall.json and no Dockerfile, so HomeStall does not know how to run it. See docs/BUILD-AN-APP.md.');
  const d = fs.readFileSync(df, 'utf8'), last = d.slice(d.toUpperCase().lastIndexOf('\nFROM ') + 1);
  const port = Number(last.match(/^\s*EXPOSE\s+(\d+)/im)?.[1]) || 8080, vols = [...last.matchAll(/^\s*VOLUME\s+(.+)$/gim)].flatMap(m => m[1].match(/\/[\w./-]+/g) || []);
  return { config: checkConfig({ name: fallbackName.slice(0, 40), port, data: vols.slice(0, 8) }), missing: true };
}
