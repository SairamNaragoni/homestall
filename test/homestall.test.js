// Runs a whole HomeStall in Docker on its own ports (4800-4809) and removes it afterwards. Needs Docker 28 or newer.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

const ROOT = path.join(import.meta.dirname, '..'), P = 'hstest', BASE = 4800, U = `http://127.0.0.1:${BASE}`, CODE = 'test-setup-code', PW = 'Maple-River-58';
const who = (first, x = {}) => ({ first, last: 'Test', email: `${first.toLowerCase()}@example.com`, gender: 'other', born: '1990-02-28', password: PW, confirm: PW, ...x });
const d = (...a) => execFileSync('docker', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const call = (method, url, { body, cookie, headers = {} } = {}) => new Promise((ok, bad) => { const r = http.request(url, { method, headers: { ...(url.startsWith(U) && { 'x-homestall': '1' }), ...(cookie && { cookie }), ...(body && { 'content-length': Buffer.byteLength(JSON.stringify(body)) }), ...headers } }, x => { let t = ''; x.on('data', c => { t += c; }); x.on('end', () => { let j; try { j = JSON.parse(t); } catch { /* text */ } ok({ status: x.statusCode, headers: x.headers, text: t, json: j, cookie: x.headers['set-cookie']?.map(c => c.split(';')[0]).join('; ') }); }); }); r.on('error', bad); r.end(body && JSON.stringify(body)); });
const clean = () => { for (const [ls, rm] of [[['ps', '-aq', '--filter', `name=^${P}`], ['rm', '-f']], [['volume', 'ls', '-q', '--filter', `name=^${P}-`], ['volume', 'rm']], [['network', 'ls', '-q', '--filter', `name=^${P}-`], ['network', 'rm']], [['images', '--format', '{{.Repository}}:{{.Tag}}', '--filter', `reference=${P}/*`], ['rmi']]]) { const x = d(...ls).split('\n').filter(Boolean); if (x.length) try { d(...rm, ...new Set(x)); } catch { /* gone */ } } };
let admin, spy, outside;
const FOLDER = `/tmp/${P}-files`, wipe = () => { fs.mkdirSync(FOLDER, { recursive: true }); d('run', '--rm', '-v', `${FOLDER}:/f`, `${P}/hub:1`, 'sh', '-c', 'find /f -mindepth 1 -delete'); fs.rmSync(FOLDER, { recursive: true, force: true }); }, OLD = `${FOLDER}/one`, NEW = `${FOLDER}/two words`;
const run = folder => d('run', '-d', ...(folder ? ['-e', `HOMESTALL_FILES=${OLD}`] : []), '--name', P, '-p', `127.0.0.1:${BASE}-${BASE + 9}:${BASE}-${BASE + 9}`, '-v', '/var/run/docker.sock:/var/run/docker.sock', '-v', `${P}-hub:/data`, '-v', `${ROOT}/test/fixtures/escape:/app/apps/escape:ro`, '-e', `HOMESTALL_PREFIX=${P}`, '-e', `HOMESTALL_PORT=${BASE}`, '-e', 'HOMESTALL_SUBNET=10.214', '-e', 'HOMESTALL_MINUTE_MS=3000', '-e', `HOMESTALL_SETUP_CODE=${CODE}`, '-e', 'HOMESTALL_IP=192.168.77.5', `${P}/hub:1`);
const ready = async () => { for (let i = 0; i < 100; i++) { try { return await call('GET', `${U}/api/state`); } catch { await sleep(150); } } throw new Error(d('logs', P)); };
const install = async (source, cookie = admin) => { const r = await call('POST', `${U}/api/inspect`, { body: { source }, cookie }); assert.equal(r.status, 200, r.text); const { json: { job } } = await call('POST', `${U}/api/install`, { body: { ticket: r.json.ticket }, cookie }); return finish(job); };
const finish = async job => { for (;;) { const { json: j } = await call('GET', `${U}/api/jobs/${job}`, { cookie: admin }); if (j.state === 'done') return j.app; if (j.state === 'failed') throw new Error(j.error); await sleep(300); } };
const box = (id, all = true) => d('ps', ...(all ? ['-a'] : []), '--filter', `name=^${P}-app-${id}(_|$)`, '--format', '{{.Names}}');
const list = async cookie => (await call('GET', `${U}/api/state`, { cookie })).json.apps, find = async (id, cookie = admin) => (await list(cookie)).find(a => a.id === id);
const invite = async (name, apps) => { const token = (await call('POST', `${U}/api/invite`, { body: { apps, origin: U }, cookie: admin })).json.url.split('/').pop(); return (await call('POST', `${U}/api/join`, { body: { token, ...who(name) } })).cookie; };
const people = async () => (await call('GET', `${U}/api/people`, { cookie: admin })).json;
const at = port => `http://127.0.0.1:${port}`;

before(async () => { clean(); d('build', '-q', '-t', `${P}/hub:1`, ROOT); wipe(); outside = http.createServer((q, r) => r.end('host service')); await new Promise(ok => outside.listen(22222, '0.0.0.0', ok)); run(); await ready(); });
after(() => { outside.close(); try { d('rm', '-f', ...d('ps', '-aq', '--filter', `name=^${P}`).split('\n')); } catch { /* none */ } wipe(); clean(); });

test('setup needs the code from the installer, once', async () => {
  const body = who('Owner');
  assert.equal((await call('POST', `${U}/api/setup`, { body: { ...body, code: 'guess' } })).status, 403);
  assert.equal((await call('POST', `${U}/api/setup`, { body: { ...body, password: 'short', code: CODE } })).status, 400);
  const r = await call('POST', `${U}/api/setup`, { body: { ...body, code: CODE } }); assert.equal(r.status, 200, r.text); admin = r.cookie; assert.match(r.headers['set-cookie'][0], /HttpOnly; SameSite=Lax/);
  assert.equal((await call('POST', `${U}/api/setup`, { body: who('Second', { code: CODE }) })).status, 403);
});
test('signing in: wrong password refused, guessing slowed down, other sites refused', async () => {
  const go = password => call('POST', `${U}/api/login`, { body: { email: 'OWNER@example.com', password } });
  assert.equal((await go(PW)).status, 200);
  const s = await Promise.all(Array.from({ length: 12 }, (_, i) => go(`wrong ${i}`))); assert.ok(s.filter(x => x.status === 401).length <= 5); assert.ok(s.some(x => x.status === 429)); assert.equal((await go(PW)).status, 429);
  assert.equal((await call('POST', `${U}/api/logout`, { cookie: admin, headers: { 'x-homestall': '' } })).status, 403);
  for (const p of ['/api/people', '/api/included']) assert.equal((await call('GET', U + p)).status, 401);
});
test('links and repos: only public https links are accepted', async () => {
  for (const source of ['http://github.com/a/b', 'file:///etc', 'ssh://git@github.com/a/b', 'https://u:p@github.com/a/b', 'ext::sh -c id', '--upload-pack=x', 'https://github.com/a/b/tree/--x/', 'https://github.com/a/b/tree/main/../..', 'included:../lib']) assert.equal((await call('POST', `${U}/api/inspect`, { body: { source }, cookie: admin })).status, 400, source);
});
test('a hostile app is contained', async () => {
  const id = await install('included:escape'), app = (await call('GET', `${U}/api/state`, { cookie: admin })).json.apps.find(a => a.id === id); spy = { ...app, url: at(app.port) };
  assert.equal((await call('GET', `${spy.url}/seen`)).status, 401);
  assert.equal((await call('GET', `${spy.url}/seen`, { headers: { accept: 'text/html' } })).headers.location, `http://127.0.0.1:${BASE}/#/login/${app.port}/%2Fseen`, 'remembers which page the link was for');
  const seen = await call('GET', `${spy.url}/seen`, { cookie: `${admin}; own=2`, headers: { 'x-homestall-user': 'Fake', 'x-homestall-id': '99', 'x-homestall-role': 'boss', 'x-forwarded-for': '9.9.9.9' } });
  assert.equal(seen.json.cookie, 'own=2'); assert.equal(seen.json['x-homestall-user'], 'Owner%20Test'); assert.notEqual(seen.json['x-forwarded-for'], '9.9.9.9'); assert.equal(seen.json['x-homestall-id'], '1'); assert.equal(seen.json['x-homestall-role'], 'admin');
  assert.equal((await call('GET', `${spy.url}/.homestall/me`)).status, 401); assert.deepEqual((await call('GET', `${spy.url}/.homestall/me`, { cookie: admin })).json, { id: 1, name: 'Owner Test', role: 'admin', home: U, link: `http://192.168.77.5:${app.port}` }); assert.equal((await call('GET', `${spy.url}/.homestall/me`, { cookie: admin, headers: { origin: 'https://evil.example' } })).status, 403); assert.equal(seen.cookie, 'mine=1'); assert.match(seen.headers['content-security-policy'], /connect-src 'self' data: blob:;/);
  const host = d('network', 'inspect', 'bridge', '-f', '{{(index .IPAM.Config 0).Gateway}}');
  const t = await call('GET', `${spy.url}/try?${['https://example.com', 'http://1.1.1.1', `http://${host}:22222/`, `http://${P}:${BASE}/api/state`].map(u => `u=${encodeURIComponent(u)}`).join('&')}`, { cookie: admin }); assert.ok(Object.keys(t.json).length >= 4); for (const [u, v] of Object.entries(t.json)) assert.equal(v, 'blocked', u);
  for (const headers of [{ origin: at(BASE + 5) }, { origin: 'https://evil.example' }, { 'sec-fetch-site': 'same-site', 'sec-fetch-mode': 'no-cors' }]) assert.equal((await call('POST', `${spy.url}/write`, { cookie: admin, headers })).status, 403);
  assert.equal((await call('GET', `${spy.url}/read`, { cookie: admin, headers: { origin: spy.url } })).status, 200);
});
test('websockets and both http and https work on the same address', async () => {
  const ws = await new Promise((ok, bad) => { const s = net.connect(spy.port, '127.0.0.1', () => s.write(`GET / HTTP/1.1\r\nHost: 127.0.0.1:${spy.port}\r\nCookie: ${admin}\r\nConnection: Upgrade\r\nUpgrade: test\r\n\r\n`)); let t = ''; s.on('data', x => { t += x; if (t.includes('hello')) { s.destroy(); ok(t); } }); s.on('error', bad); setTimeout(() => bad(new Error(t)), 5000).unref(); }); assert.match(ws, /^HTTP\/1.1 101/);
  d('cp', `${P}:/data/certs/ca.crt`, `/tmp/${P}-ca.crt`); assert.equal(execFileSync('curl', ['-s', '--cacert', `/tmp/${P}-ca.crt`, '-o', '/dev/null', '-w', '%{http_code}', `https://127.0.0.1:${BASE}/`], { encoding: 'utf8' }), '200');
});
test('invites: one use, only the shared apps, no admin rights', async () => {
  const notes = await install('included:shared-notes'), port = (await call('GET', `${U}/api/state`, { cookie: admin })).json.apps.find(a => a.id === notes).port;
  const token = (await call('POST', `${U}/api/invite`, { body: { apps: [notes], origin: 'http://localhost:4800' }, cookie: admin })).json.url.split('/').pop(), body = { token, ...who('Guest') };
  const two = await Promise.all([call('POST', `${U}/api/join`, { body }), call('POST', `${U}/api/join`, { body: { ...body, email: 'other@example.com' } })]); assert.deepEqual(two.map(r => r.status).sort(), [200, 410]); const guest = two.find(r => r.status === 200).cookie;
  assert.equal((await call('GET', at(port), { cookie: guest })).status, 200); assert.equal((await call('GET', spy.url, { cookie: guest })).status, 403);
  assert.deepEqual((await call('GET', `${U}/api/state`, { cookie: guest })).json.apps.map(a => a.id), [notes]);
  for (const [m, p] of [['GET', '/api/people'], ['POST', '/api/inspect'], ['POST', '/api/invite'], ['POST', `/api/apps/${notes}/remove`], ['POST', `/api/apps/${notes}/settings`], ['GET', `/api/apps/${notes}/log`], ['POST', `/api/apps/${notes}/restart`], ['POST', `/api/apps/${notes}/sleep`], ['GET', `/api/apps/${notes}/copy`], ['GET', '/api/overview'], ['GET', '/api/activity'], ['POST', '/api/updates'], ['POST', '/api/people/1/role'], ['DELETE', '/api/people/1']]) assert.equal((await call(m, U + p, { cookie: guest, body: m !== 'GET' ? { source: 'included:escape', apps: [] } : undefined })).status, 403, p);
  const id = (await call('GET', `${U}/api/people`, { cookie: admin })).json.find(p => p.role === 'user').id; await call('DELETE', `${U}/api/people/${id}`, { cookie: admin }); assert.equal((await call('GET', at(port), { cookie: guest })).status, 401);
});
test('sleep and wake keep files; an open page keeps the app awake', async () => {
  const s = () => d('inspect', '-f', '{{.State.Running}}', box(spy.id)); await call('GET', `${spy.url}/write?kept`, { cookie: admin });
  await call('POST', `${U}/api/apps/${spy.id}/sleep`, { cookie: admin }); assert.equal(s(), 'false');
  const t = Date.now(), many = await Promise.all(Array.from({ length: 8 }, () => call('GET', `${spy.url}/read`, { cookie: admin }))); assert.ok(many.every(r => r.text === '?kept')); assert.ok(Date.now() - t < 5000);
  const open = http.get(`${spy.url}/events`, { headers: { cookie: admin } }); await sleep(5000); assert.equal(s(), 'true', 'asleep while a page was open');
  open.on('error', () => {}); open.destroy(); for (let i = 0; i < 40 && s() === 'true'; i++) await sleep(250); assert.equal(s(), 'false', 'still awake with nobody there');
});
test('internet can be allowed and taken away again', async () => {
  const set = internet => call('POST', `${U}/api/apps/${spy.id}/settings`, { body: { internet }, cookie: admin }), look = async () => (await call('GET', `${spy.url}/try?u=${encodeURIComponent('https://example.com')}`, { cookie: admin })).json['https://example.com'];
  assert.equal((await set(true)).status, 200); assert.equal(await look(), 'REACHED 200'); await set(false); assert.equal(await look(), 'blocked'); assert.equal((await call('GET', `${spy.url}/read`, { cookie: admin })).text, '?kept');
});
test('private files: each person sees only their own, admins included', async () => {
  const kid = await invite('Kid', [spy.id]), pal = await invite('Pal', [spy.id]), read = async c => (await call('GET', `${spy.url}/read`, { cookie: c })).text;
  assert.notEqual(await read(kid), '?kept'); await call('GET', `${spy.url}/write?kid`, { cookie: kid }); await call('GET', `${spy.url}/write?pal`, { cookie: pal });
  assert.deepEqual(await Promise.all([admin, kid, pal].map(read)), ['?kept', '?kid', '?pal']); assert.equal(box(spy.id).split('\n').length, 3);
  // A copy goes back only into the same person's files, and nonsense is refused
  const get = (url, cookie) => new Promise((ok, bad) => http.get(url, { headers: { cookie } }, x => { const b = []; x.on('data', c => b.push(c)); x.on('end', () => ok({ status: x.statusCode, body: Buffer.concat(b) })); }).on('error', bad));
  const put = (cookie, body) => new Promise((ok, bad) => { const q = http.request(`${U}/api/apps/${spy.id}/restore`, { method: 'POST', headers: { cookie, 'x-homestall': '1' } }, x => { x.resume(); x.on('end', () => ok(x.statusCode)); }); q.on('error', bad); q.end(body); });
  const copy = await get(`${U}/api/apps/${spy.id}/copy`, kid); assert.equal(copy.status, 200); await call('GET', `${spy.url}/write?changed`, { cookie: kid });
  assert.equal(await put(kid, 'not a copy'), 400); assert.equal(await read(kid), '?changed'); assert.equal(await put(kid, copy.body), 200); assert.deepEqual(await Promise.all([kid, pal].map(read)), ['?kid', '?pal']);
  // What an admin can see: who and how much, not what
  const o = (await call('GET', `${U}/api/overview`, { cookie: admin })).json.find(a => a.id === spy.id); assert.deepEqual(o.spaces.map(x => x.who), ['Owner Test', 'Kid Test', 'Pal Test']); assert.ok(o.spaces.every(x => x.bytes > 0 && !x.key));
  // Taking an app away closes pages that are already open
  const id = (await people()).find(p => p.name === 'Pal Test').id, closed = new Promise(ok => http.get(`${spy.url}/events`, { headers: { cookie: pal } }, x => { x.on('error', () => {}); x.on('close', () => ok(true)); x.resume(); }).on('error', () => ok(true)));
  await sleep(800); await call('POST', `${U}/api/people/${id}/apps`, { body: { apps: [] }, cookie: admin }); assert.equal(await Promise.race([closed, sleep(3000)]), true); assert.equal((await call('GET', spy.url, { cookie: pal })).status, 403);
  // A new person with an old name never gets the old files
  await call('DELETE', `${U}/api/people/${id}`, { cookie: admin }); const again = await invite('Pal', [spy.id]); assert.notEqual(await read(again), '?pal');
  const left = (await call('GET', `${U}/api/overview`, { cookie: admin })).json.find(a => a.id === spy.id).spaces.find(x => x.former); assert.equal(left.who, 'Pal Test'); assert.equal((await call('POST', `${U}/api/spaces/${left.key}/delete`, { cookie: kid })).status, 403); assert.equal((await call('POST', `${U}/api/spaces/${left.key}/delete`, { cookie: admin })).status, 200);
  assert.equal((await call('POST', `${U}/api/apps/${spy.id}/settings`, { cookie: admin, body: { files: 'shared' } })).status, 400);
});
test('people can make their own account, with checked details', async () => {
  const go = b => call('POST', `${U}/api/signup`, { body: b }), bad = async (x, re) => { const r = await go(who('Nina', x)); assert.equal(r.status, 400, JSON.stringify(x)); assert.match(r.json.error, re); };
  for (const p of ['Ab1!', 'maple-river-58', 'MAPLE-RIVER-58', 'Maple-River-xy', 'MapleRiver58', 'P@ssw0rd!2', 'Password-2026', 'Maple-1234-Rv', 'Maple-aaaa-58', 'Nina-River-58', 'River-19900228-Q', 'Aa1-'.repeat(33)]) await bad({ password: p, confirm: p }, /not strong enough/);
  await bad({ confirm: 'Maple-River-59' }, /not the same/); await bad({ first: '' }, /first name/); await bad({ last: '<b>' }, /last name/); for (const email of ['', 'nina', 'nina@home', 'a b@example.com']) await bad({ email }, /email/); await bad({ gender: '' }, /gender/); await bad({ gender: 'toString' }, /gender/); await bad({ gender: 'unsaid' }, /gender/); for (const born of ['', '1990-02-30', '2999-01-01', '1800-01-01']) await bad({ born }, /birth/);
  assert.equal((await go(who('Kid', { email: 'KID@example.com' }))).status, 409);
  const r = await go({ ...who('Nina'), admin: true, role: 'admin' }); assert.equal(r.status, 200, r.text); const st = (await call('GET', `${U}/api/state`, { cookie: r.cookie })).json; assert.equal(st.user.role, 'user'); assert.deepEqual(st.apps, []); assert.equal((await call('GET', spy.url, { cookie: r.cookie })).status, 403);
  const all = (cookie, everyone) => call('POST', `${U}/api/apps/${spy.id}/settings`, { body: { everyone }, cookie }); assert.equal((await all(r.cookie, true)).status, 403); await all(admin, true); assert.equal((await call('GET', `${spy.url}/read`, { cookie: r.cookie })).text, 'none'); await all(admin, false); assert.equal((await call('GET', spy.url, { cookie: r.cookie })).status, 403);
  const save = x => call('POST', `${U}/api/profile`, { body: { ...who('Nina'), ...x }, cookie: r.cookie }); assert.equal((await save({ email: 'new@example.com' })).status, 403); assert.equal((await save({ email: 'kid@example.com', old: PW })).status, 409); assert.equal((await save({ email: 'new@example.com', old: PW })).status, 200);
  const seen = JSON.stringify(await people()); assert.ok(seen.includes('new@example.com') && !/1990|gender|born|hash/.test(seen));
  await call('POST', `${U}/api/signups`, { body: { open: false }, cookie: admin }); assert.equal((await go(who('Late'))).status, 403); await call('POST', `${U}/api/signups`, { body: { open: true }, cookie: admin }); assert.equal((await go(who('Late'))).status, 200);
  await sleep(1); const two = await go(who('Late', { email: 'late2@example.com' })); assert.equal(two.status, 200); assert.ok((await people()).some(p => p.name === 'Late Test 2'));
});
test('two roles: a user can become admin and back, and one admin always stays', async () => {
  const kid = (await people()).find(p => p.name === 'Kid Test').id, me = (await people()).find(p => p.name === 'Owner Test').id, role = (id, r) => call('POST', `${U}/api/people/${id}/role`, { body: { role: r }, cookie: admin }), cookie = (await call('POST', `${U}/api/login`, { body: { email: 'kid@example.com', password: PW } })).cookie;
  assert.equal((await call('GET', `${U}/api/people`, { cookie })).status, 403); assert.equal((await role(me, 'user')).status, 400); assert.equal((await role(kid, 'boss')).status, 400);
  assert.equal((await role(kid, 'admin')).status, 200); assert.equal((await call('GET', `${U}/api/people`, { cookie })).status, 200); assert.equal((await call('GET', `${spy.url}/read`, { cookie })).text, '?kid');
  assert.equal((await role(kid, 'user')).status, 200); assert.equal((await call('GET', `${U}/api/people`, { cookie })).status, 403);
});
test('devices: signing one out ends only that one', async () => {
  const c = (await call('POST', `${U}/api/login`, { body: { email: 'kid@example.com', password: PW }, headers: { 'user-agent': 'Mozilla/5.0 (iPhone) Safari' } })).cookie, l = (await call('GET', `${U}/api/devices`, { cookie: c })).json, here = l.find(x => x.here); assert.equal(here.device, 'iPhone, Safari');
  await call('DELETE', `${U}/api/devices/${here.id}`, { cookie: admin }); assert.equal((await call('GET', `${U}/api/devices`, { cookie: c })).status, 200, 'someone else signed it out');
  await call('DELETE', `${U}/api/devices/${here.id}`, { cookie: c }); assert.equal((await call('GET', `${U}/api/devices`, { cookie: c })).status, 401);
});
test('a sign-in without a device name gets one on the next visit', async () => {
  const c = (await call('POST', `${U}/api/login`, { body: { email: 'kid@example.com', password: PW } })).cookie, name = async h => (await call('GET', `${U}/api/devices`, { cookie: c, headers: h })).json.find(x => x.here).device;
  assert.equal(await name({}), 'Unknown device'); assert.equal(await name({ 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) Chrome/140.0 Safari/537.36' }), 'Linux, Chrome');
});
test('health: a crashed app shows as broken, then works again', async () => {
  await call('GET', `${spy.url}/read`, { cookie: admin }); assert.equal((await find(spy.id)).state, 'awake'); const mine = (await call('GET', `${U}/api/overview`, { cookie: admin })).json; assert.ok(mine);
  const boxes = box(spy.id, false).split('\n'); d('kill', ...boxes); let a; for (let i = 0; i < 20; i++) { a = await find(spy.id); if (a.state === 'broken') break; await sleep(250); } assert.equal(a.state, 'broken'); assert.match(a.error, /stopped by itself/);
  assert.equal((await call('POST', `${U}/api/apps/${spy.id}/restart`, { cookie: admin })).status, 200); a = await find(spy.id); assert.equal(a.state, 'awake'); assert.ok(!a.error); assert.equal((await call('GET', `${spy.url}/read`, { cookie: admin })).text, '?kept');
});
test('manage: stop, restart, update one or all; a new permission is never accepted silently', async () => {
  const notes = (await list(admin)).find(a => a.name === 'Shared Notes').id, post = (p, body, cookie = admin) => call('POST', `${U}/api/${p}`, { body: body || {}, cookie }), kid = (await call('POST', `${U}/api/login`, { body: { email: 'kid@example.com', password: PW } })).cookie;
  for (const p of ['update', `manage/${notes}/stop`, `manage/${notes}/restart`]) assert.equal((await post(p, {}, kid)).status, 403, p);
  assert.equal((await post('manage/nope/stop')).status, 404); const people2 = async () => (await find(spy.id)).all;
  await Promise.all([admin, kid].map(c => call('GET', `${spy.url}/read`, { cookie: c }))); assert.ok((await people2()).running >= 2); assert.equal((await post(`manage/${spy.id}/stop`)).status, 200); assert.equal((await people2()).running, 0); assert.equal(box(spy.id, false), '');
  assert.equal((await post(`manage/${spy.id}/restart`)).status, 200); assert.equal((await people2()).state, 'awake'); assert.equal((await call('GET', `${spy.url}/read`, { cookie: kid })).text, '?kid');
  assert.deepEqual((await post('update', { id: notes })).json.apps, [{ id: notes, current: true }]);
  // Two apps get a new version; one of them suddenly wants the internet
  await post(`apps/${notes}/settings`, { keepAwake: true }); const before = await find(notes), edit = js => d('exec', P, 'node', '-e', `const fs=require('fs');${js}`), notesFile = '/app/apps/shared-notes/homestall.json';
  edit(`fs.appendFileSync('/app/apps/shared-notes/server.js','\\n// v2')`); const r = (await post('update')).json; assert.equal(r.apps.length, 1, JSON.stringify(r)); assert.ok(r.apps[0].job, JSON.stringify(r)); assert.equal((await post('update', { id: notes })).json.apps[0].busy, true); await finish(r.apps[0].job);
  const now = await find(notes); assert.notEqual(now.version, before.version); assert.equal(now.config.keepAwake, true, 'the admin\u2019s own setting was lost'); assert.equal(now.update, false); assert.equal(now.job, undefined);
  edit(`const c=JSON.parse(fs.readFileSync('${notesFile}'));c.internet=true;fs.writeFileSync('${notesFile}',JSON.stringify(c))`); assert.deepEqual((await post('update')).json.apps, [{ id: notes, review: true }]); assert.equal((await find(notes)).version, now.version); assert.equal((await find(notes)).update, true);
  // A version that does not work is not kept
  edit(`const c=JSON.parse(fs.readFileSync('${notesFile}'));delete c.internet;fs.writeFileSync('${notesFile}',JSON.stringify(c));fs.writeFileSync('/app/apps/shared-notes/server.js','process.exit(3)')`); const x = (await post('update', { id: notes })).json.apps[0]; await assert.rejects(finish(x.job)); const back = await find(notes); assert.equal(back.version, now.version); assert.equal(back.job.state, 'failed'); assert.equal((await call('GET', at(back.port), { cookie: admin })).status, 200);
});
test('files move into the data folder, one folder per app, and stay there when HomeStall is replaced', async () => {
  const kid = (await call('POST', `${U}/api/login`, { body: { email: 'kid@example.com', password: PW } })).cookie, read = c => call('GET', `${spy.url}/read`, { cookie: c }).then(r => r.text);
  const post = (folder, cookie = admin) => call('POST', `${U}/api/storage`, { body: { folder }, cookie }), info = async () => (await call('GET', `${U}/api/storage`, { cookie: admin })).json, ls = p => fs.readdirSync(p).sort();
  // The folder's disk is not there: apps must not start with empty files
  d('rm', '-f', P); fs.mkdirSync(OLD, { recursive: true }); run(true); await ready(); assert.match((await info()).error, /cannot be found/); assert.equal((await call('GET', `${spy.url}/read`, { cookie: admin })).status, 502);
  fs.writeFileSync(`${OLD}/.homestall`, ''); assert.equal(await read(admin), '?kept'); assert.equal(await read(kid), '?kid'); await call('GET', `${U}/api/overview`, { cookie: admin });
  assert.deepEqual(ls(OLD), ['.homestall', spy.id, 'shared-notes']); const who = ls(`${OLD}/${spy.id}`); assert.ok(who.some(x => x.startsWith('owner-test-')) && who.some(x => x.startsWith('kid-test-')), who.join()); assert.ok(d('volume', 'ls', '-q', '--filter', `name=${P}-data-${spy.id}`), 'the old copy was deleted');
  // Moving to another folder from the dashboard
  assert.equal((await post(NEW, kid)).status, 403); for (const p of ['x', '/', '/etc/x', '/a/../b', '/a,b', OLD, `${OLD}/in`, FOLDER]) assert.equal((await post(p)).status, 400, p);
  const moved = async p => { const r = await post(p); assert.equal(r.status, 200, r.text); for (;;) { const m = (await call('GET', `${U}/api/state`, { cookie: admin })).json.moving; if (m.state !== 'working') return m; await sleep(150); } };
  fs.mkdirSync(`${FOLDER}/full`); fs.writeFileSync(`${FOLDER}/full/mine.txt`, 'mine'); assert.match((await moved(`${FOLDER}/full`)).error, /already has files/); assert.deepEqual(ls(`${FOLDER}/full`), ['mine.txt']); assert.match((await moved(`${FOLDER}/no/where`)).error, /does not exist/); assert.equal(await read(admin), '?kept');
  assert.deepEqual([(await moved(NEW)).state, (await info()).folder], ['done', NEW]); assert.equal(await read(admin), '?kept'); assert.equal(await read(kid), '?kid'); assert.deepEqual(ls(NEW), ['.homestall', spy.id, 'shared-notes']); assert.deepEqual(ls(`${OLD}/${spy.id}`), who);
  await call('GET', `${spy.url}/write?new`, { cookie: admin }); d('rm', '-f', P); run(true); await ready(); assert.equal(await read(admin), '?new'); await call('GET', `${spy.url}/write?kept`, { cookie: admin });
  const o = (await call('GET', `${U}/api/overview`, { cookie: admin })).json.find(a => a.id === spy.id); assert.ok(o.spaces.every(x => x.bytes > 0));
});
test('removing an app keeps files, with their owners, unless asked', async () => {
  const vol = () => (fs.existsSync(`${NEW}/${spy.id}`) ? 'folder' : '') + d('volume', 'ls', '-q', '--filter', `name=${P}-data-${spy.id}_`) + d('volume', 'ls', '-q', '--filter', `name=${P}-files-${spy.id}_`); await call('POST', `${U}/api/apps/${spy.id}/remove`, { cookie: admin }); assert.ok(vol()); const gone = await call('GET', spy.url, { cookie: admin }).catch(e => e); assert.ok(gone instanceof Error, `${gone.status} ${gone.text}`);
  await install('included:escape'); assert.equal((await call('GET', `${spy.url}/read`, { cookie: admin })).text, '?kept');
  const kid = (await call('POST', `${U}/api/login`, { body: { email: 'kid@example.com', password: PW } })).cookie; assert.equal((await call('GET', spy.url, { cookie: kid })).status, 403); await call('POST', `${U}/api/people/${(await people()).find(p => p.name === 'Kid Test').id}/apps`, { body: { apps: [spy.id] }, cookie: admin }); assert.equal((await call('GET', `${spy.url}/read`, { cookie: kid })).text, '?kid');
  await call('POST', `${U}/api/apps/${spy.id}/remove`, { cookie: admin, body: { deleteData: true } }); assert.equal(vol(), '');
});
