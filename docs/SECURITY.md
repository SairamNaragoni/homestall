# How HomeStall protects you, and what it does not do

## What it does
- **Sign-in for everything.** No app answers before HomeStall has checked who is asking and whether the app is shared with them.
- **Two roles.** Admins manage apps and people. Users only open what is shared with them. Every request is checked on the server, and taking an app away also closes pages that are already open.
- **Private files are really separate.** Each person has their own container, closed network and storage for a private app, so even a bug in the app cannot show one person's files to another. When someone is removed, their files are deleted or stay closed. Nobody inherits them.
- **Setup is locked** to the link the installer shows, so nobody on your Wi-Fi can claim a new HomeStall first.
- **Strong passwords.** At least 10 characters with small and capital letters, a number and a symbol. Common passwords, runs such as 1234, and your own name, email or birth date are refused. The server checks this, not just the page.
- **Little is shown.** Admins see names and email addresses. Date of birth and gender are shown only to the person themselves. Apps receive only the name.
- **Apps cannot sign in or create accounts.** HomeStall refuses connections coming from the closed app networks.
- **Passwords** are stored only as salted scrypt hashes. Repeated wrong guesses have to wait longer and longer.
- **QR codes** work once. Codes for your own devices last 5 minutes, invites 24 hours.
- **Apps are kept apart.** Each has its own closed network and its own files. An app cannot reach the internet, your computer, your home network or another app.
- **Web pages are held back too.** A page in your browser may only contact its own app, so it cannot quietly upload your file.
- **Apps never see your sign-in cookie.**

## Where things are stored
- **People, roles, shares, devices and who owns which files:** a SQLite database in the Docker volume `homestall-hub`.
- **Files:** in the data folder, `~/HomeStall` on Linux unless you chose another, one folder per app and person. On Windows and Mac, one Docker volume each.

## What to be careful about
- **Anyone on your network can create an account,** guests included. It opens nothing until an app is shared with them or with everyone. You can switch this off under **Admin, People**.
- **Email addresses are not verified,** because HomeStall sends no email. Check who someone is before sharing private things or making them an admin.
- **Files are not encrypted on the disk.** HomeStall keeps people out of each other's files, but whoever controls the computer can read everything on it, or reset a password and sign in as that person.
- **Allowing internet access** gives an app the internet and your home network, including HomeStall's own sign-in and sign-up pages. It could then send your files out.
- **A hostile app has ways to leak small amounts,** for example by sending your browser to another website with data in the address, or by using browser video-call features (WebRTC). Install only apps you trust.
- **Containers are a strong wall, not a perfect one.** Building an app also runs its code, with internet access, before it has any of your files.
- **HomeStall controls Docker,** which is as powerful as an administrator account. An admin can install any app, so make someone an admin only if you would trust them with the computer. Use a long password.
- **Plain http can be read by others on your Wi-Fi.** Use the secure address if you do not trust everyone on it.
- **Do not open HomeStall to the internet** through your router. It is made for home networks.

## Why no "Sign in with Google"
- Google only sends people back to a public web address with https, not to a home address such as 192.168.1.20.
- Every sign-in would need the internet and tell Google about it.
- Passkeys have a similar limit: they need a real domain name.

HomeStall keeps its own accounts instead. Phones sign in by scanning a code, so passwords are rarely typed.
