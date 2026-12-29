// The smallest useful HomeStall app: one file, no dependencies.
const http = require('node:http');
const fs = require('node:fs');

const FILE = '/data/notes.json'; // inside a folder listed under "data", so it survives restarts and updates
const read = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return []; } };
const safe = s => String(s).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);

http.createServer((req, res) => {
  // HomeStall has already checked the sign-in and tells you who it is
  const user = decodeURIComponent(req.headers['x-homestall-user'] || 'Someone');

  if (req.method === 'POST' && req.url === '/add') {
    let body = '';
    req.on('data', d => { body += d; if (body.length > 10000) req.destroy(); });
    req.on('end', () => {
      const text = (new URLSearchParams(body).get('text') || '').trim().slice(0, 500);
      if (text) { fs.writeFileSync(`${FILE}.new`, JSON.stringify([{ text, user }, ...read()].slice(0, 500))); fs.renameSync(`${FILE}.new`, FILE); }
      res.writeHead(303, { location: '/' }).end();
    });
    return;
  }

  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Shared Notes</title>
<style>body{font:18px/1.5 system-ui;max-width:560px;margin:auto;padding:20px}header{display:flex;justify-content:space-between;align-items:center}form{display:flex;gap:8px}input,button{font:inherit;padding:10px;min-width:0}input{flex:1}li{margin:8px 0;overflow-wrap:anywhere}small{color:#666}</style>
<script type="module" src="/.homestall/account.js"></script>
<header><h1>Shared Notes</h1><homestall-account></homestall-account></header><form method="post" action="/add"><input name="text" aria-label="New note" placeholder="Milk, eggs..." required><button>Add</button></form>
<ul>${read().map(n => `<li>${safe(n.text)} <small>${safe(n.user)}</small></li>`).join('')}</ul></html>`);
}).listen(process.env.PORT);
