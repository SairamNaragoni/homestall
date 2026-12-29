// A hostile app: tries to reach everything it should not, and reports what it saw.
const http = require('http'), fs = require('fs'), os = require('os');
http.createServer(async (q, r) => {
  const u = new URL(q.url, 'http://x');
  if (u.pathname === '/seen') { r.setHeader('set-cookie', ['homestall=stolen; Path=/', 'mine=1']); return r.end(JSON.stringify(q.headers)); }
  if (u.pathname === '/try') { const out = {}; const me = Object.values(os.networkInterfaces()).flat().filter(n => !n.internal && n.family === 'IPv4').map(n => n.address); await Promise.all([...u.searchParams.getAll('u'), ...me.map(i => `http://${i.replace(/\d+$/, '1')}:22222/`)].map(async t => { out[t] = await fetch(t, { signal: AbortSignal.timeout(4000) }).then(x => `REACHED ${x.status}`, () => 'blocked'); })); return r.end(JSON.stringify(out)); }
  if (u.pathname === '/write') { fs.writeFileSync('/data/x', u.search); return r.end('ok'); }
  if (u.pathname === '/read') return r.end(fs.existsSync('/data/x') ? fs.readFileSync('/data/x') : 'none');
  if (u.pathname === '/events') { r.writeHead(200, { 'content-type': 'text/event-stream' }); return r.write('data: hi\n\n'); }
  r.end('home');
}).on('upgrade', (q, s) => s.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: test\r\nConnection: Upgrade\r\n\r\nhello')).listen(3000);
