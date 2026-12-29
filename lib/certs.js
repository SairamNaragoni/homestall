// HTTPS at home without a domain: HomeStall is its own small certificate authority.
// The authority is limited to home addresses, so trusting it on a phone cannot be used to fake real websites.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import tls from 'node:tls';
import { DATA, meta, setMeta } from './db.js';

const DIR = path.join(DATA, 'certs'), f = n => path.join(DIR, n), ssl = (...a) => execFileSync('openssl', a, { stdio: 'pipe' });
export const isHome = ip => net.isIPv4(ip) && /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(ip);
export const caFile = f('ca.crt');
const servers = new Set();
export const keepFresh = s => { servers.add(s); return () => servers.delete(s); };
let context = null, names = new Set();
function makeLeaf() {
  fs.writeFileSync(f('leaf.cnf'), `basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=serverAuth\nsubjectAltName=${[...names].map(n => net.isIP(n) ? `IP:${n}` : `DNS:${n}`).join(',')}\n`);
  ssl('ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', f('leaf.key')); ssl('req', '-new', '-key', f('leaf.key'), '-subj', '/CN=HomeStall', '-out', f('leaf.csr'));
  ssl('x509', '-req', '-in', f('leaf.csr'), '-CA', f('ca.crt'), '-CAkey', f('ca.key'), '-CAcreateserial', '-days', '390', '-sha256', '-extfile', f('leaf.cnf'), '-out', f('leaf.crt'));
  const key = fs.readFileSync(f('leaf.key')), cert = Buffer.concat([fs.readFileSync(f('leaf.crt')), fs.readFileSync(f('ca.crt'))]); context = tls.createSecureContext({ key, cert }); for (const s of servers) s.setSecureContext({ key, cert }); return { key, cert };
}
export function start(ips) {
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  if (!fs.existsSync(f('ca.crt'))) {
    fs.writeFileSync(f('ca.cnf'), '[req]\ndistinguished_name=dn\nx509_extensions=v3\nprompt=no\n[dn]\nCN=HomeStall home certificate\n[v3]\nbasicConstraints=critical,CA:TRUE,pathlen:0\nkeyUsage=critical,keyCertSign,cRLSign\nsubjectKeyIdentifier=hash\nnameConstraints=critical,permitted;IP:10.0.0.0/255.0.0.0,permitted;IP:172.16.0.0/255.240.0.0,permitted;IP:192.168.0.0/255.255.0.0,permitted;IP:169.254.0.0/255.255.0.0,permitted;IP:127.0.0.0/255.0.0.0,permitted;DNS:local,permitted;DNS:localhost\n');
    ssl('ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', f('ca.key')); fs.chmodSync(f('ca.key'), 0o600); ssl('req', '-x509', '-new', '-key', f('ca.key'), '-sha256', '-days', '3650', '-config', f('ca.cnf'), '-out', f('ca.crt'));
  }
  names = new Set(['localhost', '127.0.0.1', ...JSON.parse(meta('addresses') || '[]'), ...ips.filter(isHome)]);
  let days = 0; setInterval(() => { if (++days % 30 === 0) makeLeaf(); }, 864e5).unref(); return makeLeaf();
}
// The computer's address can change; add the new one when a signed-in person uses it
export function learn(ip) { if (!isHome(ip) || names.has(ip)) return; names.add(ip); setMeta('addresses', JSON.stringify([...names].filter(n => net.isIP(n)).slice(-8))); makeLeaf(); }
export const pick = (_name, done) => done(null, context);
