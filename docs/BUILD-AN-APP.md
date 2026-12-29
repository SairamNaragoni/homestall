# Build an app for HomeStall

An app is a **public git repo** with two files:

1. a `Dockerfile` that starts a web server
2. a `homestall.json` that describes it

Use any language. If it serves a web page, it works.

## Start from the example
These three small files are a complete app: a list the whole house can add to. For a bigger example, with live editing, see [`apps/shared-notes`](../apps/shared-notes).

**homestall.json**
```json
{
  "name": "House List",
  "description": "A list the whole house can add to",
  "port": 3000,
  "data": "/data",
  "files": "shared"
}
```

**Dockerfile**
```dockerfile
FROM node:24-alpine
WORKDIR /app
COPY server.js .
RUN mkdir /data && chown node:node /data
USER node
CMD ["node", "server.js"]
```

**server.js**
```js
const http = require('node:http'), fs = require('node:fs');
const FILE = `${process.env.DATA_DIR || '/data'}/list.json`;
const read = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return []; } };
const safe = s => String(s).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);

http.createServer((req, res) => {
  const user = decodeURIComponent(req.headers['x-homestall-user'] || 'Someone'); // already signed in
  if (req.method === 'POST') {
    let body = '';
    req.on('data', d => { body += d; if (body.length > 10000) req.destroy(); });
    req.on('end', () => {
      const text = (new URLSearchParams(body).get('text') || '').trim();
      if (text) { fs.writeFileSync(`${FILE}.new`, JSON.stringify([...read(), { text, user }])); fs.renameSync(`${FILE}.new`, FILE); }
      res.writeHead(303, { location: '/' }).end();
    });
    return;
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html><meta name="viewport" content="width=device-width"><title>House List</title>
<script type="module" src="/.homestall/account.js"></script><homestall-account></homestall-account>
<h1>House List</h1><form method="post"><input name="text" aria-label="New item" required><button>Add</button></form>
<ul>${read().map(n => `<li>${safe(n.text)} (${safe(n.user)})</li>`).join('')}</ul>`);
}).listen(process.env.PORT);
```

## Try it on your computer
```sh
docker build -t my-app .
docker run --rm -p 3000:3000 -e PORT=3000 my-app
```
Open http://localhost:3000. If the page loads, HomeStall can run it.

## Install it
Push the repo to a public git host. In HomeStall, tap **Add app** and paste the link. An app in a subfolder works too: paste the link to that folder, such as `https://github.com/you/repo/tree/main/my-app`.

When you push a change, open the app's **Settings**, then tap **Check for update**.

## Five rules
1. **Listen on all addresses** (`0.0.0.0`), not `localhost`, on the port in `homestall.json`. HomeStall also passes it as `PORT`.
2. **Save files only in your data folder.** Read its path from the `DATA_DIR` variable. Everything else is lost on an update. See [Where files go](#where-files-go).
3. **Do not count on the internet.** It is blocked by default, for your server and your web pages. Put fonts, scripts and models inside the app. Downloads while the Dockerfile builds are fine.
4. **Use relative links**, such as `/api/notes`. Never write an address or port into your pages.
5. **Expect to be stopped at any time.** Your app sleeps when unused. Write files completely, then rename them into place.

## Where files go
The person running HomeStall chooses one data folder. Every app has its own namespace in it, named after the app:

```
<data folder>/<app-name>/<person or shared>/files
```

- HomeStall connects your `data` path to that folder and sets `DATA_DIR` to it. You never see the real location, and you cannot reach another app's folder.
- **Every app must follow this:** no files anywhere else, and no fixed paths of your own.
- `<app-name>` comes from `name` in `homestall.json`: "Shared Notes" becomes `shared-notes`. Do not change it later.

## homestall.json

| Setting | Needed | Default | Meaning |
|---|---|---|---|
| `name` | yes | | Up to 40 characters |
| `port` | yes | | The port your server listens on |
| `description` | | | One line, up to 200 characters |
| `icon` | | first letter | A square png, jpg or webp in the repo, under 4 MB |
| `data` | | nothing kept | Folder to keep, or a list of up to 8. Full paths, such as `/app/data` |
| `files` | | `private` | `private`: each person gets their own copy of your app with its own files. `shared`: everyone uses one copy together |
| `internet` | | `false` | `false`: none. `true`: full access, including devices at home. A list such as `["cdn.example.com"]`: your **web pages** may contact those addresses; your server stays blocked |
| `sleepAfterMinutes` | | `15` | 1 to 1440 |
| `keepAwake` | | `false` | `true` for apps with background work |
| `memoryMb` | | `2048` | Memory limit, 64 to 16384 |
| `image` | | | Use a ready-made image instead of a Dockerfile. Add its `@sha256:...` so updates are deliberate |
| `env` | | | Fixed settings for your app, such as `{ "THEME": "dark" }`. Never put secrets here; the repo is public |

Unknown settings are refused, so typing mistakes show up at install.

**No `homestall.json`?** HomeStall can still install a repo with a Dockerfile. It guesses the port and folders and asks the person to check them.

## Sign in with HomeStall
Every app gets this without doing anything. Nobody reaches your app before signing in, so **do not build your own login or store passwords**.

**Show who is signed in.** Add these two lines. They put a round account button on your page, with links to all apps and to signing out:
```html
<script type="module" src="/.homestall/account.js"></script>
<homestall-account></homestall-account>
```
Outside HomeStall the button does not appear, so the same page still works on your own computer.

**On your server,** every request carries these headers. People cannot fake them:

| Header | Example | Use |
|---|---|---|
| `x-homestall-id` | `3` | Never changes. Store this one to remember whose something is |
| `x-homestall-user` | `Sam%20Lee` | The name to show. Decode it with `decodeURIComponent`. People can change it |
| `x-homestall-role` | `user` | `admin` or `user` |

**In your page,** `fetch('/.homestall/me')` returns `{ id, name, role, home, link }`. `home` is the address of HomeStall. `link` is the address of your app for other devices at home; use it when you make links to share.

Links to a page inside your app, such as `/s/abc`, still open that page after someone signs in.

With `"files": "private"` you do not need any of this to separate people: HomeStall runs one copy of your app per person. Use the id in shared apps.

The variable `HOMESTALL=1` tells your server that it runs inside HomeStall. Addresses starting with `/.homestall/` never reach your app.

## Sleeping
An app sleeps when it has had no visitors for `sleepAfterMinutes`. An open connection (a live update stream or a WebSocket) keeps it awake. The next visit starts it, and visitors see a "Starting" page if that takes more than about two seconds, so keep startup quick.

## Own home-screen icon
If your app has a web manifest, load it with sign-in, or the browser cannot read it:
```html
<link rel="manifest" href="/manifest.json" crossorigin="use-credentials">
```

## If something goes wrong

| You see | Usual cause |
|---|---|
| "did not answer on port ..." | Wrong `port`, or the server listens on `localhost` only |
| "stopped right after starting" | The message below it shows your app's own error |
| "permission denied" when saving | Create the data folder and give it to your user in the Dockerfile, as in the example |
| Missing fonts, icons or scripts | The page loads them from the internet. Put them in the app |
| Files gone after an update | The folder is not listed under `data` |

**Settings, Show log** shows what your app printed.
