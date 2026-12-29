# HomeStall

Your own app store at home. Paste a git link, tap the app, and use it from any phone or computer in the house. Your files stay on your computer.

- **Private:** apps have no internet access unless you allow it.
- **Light:** apps sleep when nobody uses them and wake when you tap them.
- **Any language:** if it runs in Docker and has a web page, it can be an app.

> **Early version.** Tested on Linux. The Windows and Mac installers are written but have not been tried on a real machine yet.

## Install

Run one line on the computer that will run HomeStall. You do not need to clone anything.

**Linux and Mac**, in a terminal:

    curl -fsSL https://raw.githubusercontent.com/SairamNaragoni/homestall/main/install.sh | sh

**Windows 10 and 11**, in PowerShell:

    powershell -ExecutionPolicy Bypass -c "irm https://raw.githubusercontent.com/SairamNaragoni/homestall/main/install.ps1 | iex"

The installer checks for Docker 28 or newer and offers to install what is missing (Docker Engine on Linux, Rancher Desktop on Windows and Mac; both are open source). Then it starts HomeStall and shows a link. Open the link and create your account.

If you use the downloaded files, Windows and Mac may warn that the file comes from an unknown developer, because it is not signed. A first install on Windows may need one restart.

Only want to know if a Linux or Mac computer is ready? Add `-s -- --check` to the end of the line.

**Prefer to read the code first?** [Download the ZIP](https://github.com/SairamNaragoni/homestall/archive/refs/heads/main.zip) and unpack it, or run `git clone https://github.com/SairamNaragoni/homestall`. In that folder, double-click `Install HomeStall.cmd` on Windows or `Install HomeStall.command` on Mac, or run `./install.sh` on Linux.

## Use it on your phone

1. On the computer, open HomeStall and tap **Use on phone** at the top.
2. Scan the code with the phone camera, on your home Wi-Fi.
3. Add it to the home screen: **Share, Add to Home Screen** on iPhone (Safari), or **⋮, Add to Home screen** on Android (Chrome).

### Secure address (optional)
Some phone features, such as saving many photos at once, need `https`. It also stops others on your Wi-Fi from reading along. Tap your name and follow **Secure connection**. The certificate you install only works for home addresses, never for real websites.

## People and roles
There are two roles:

| | Admin | User |
|---|---|---|
| Open apps | All | Only those shared with them |
| Own private files, copies, devices | Yes | Yes |
| Add, update and remove apps | Yes | No |
| Invite and remove people, change roles | Yes | No |
| See the Health page | Yes | No |

Whoever sets up HomeStall is the first admin. HomeStall always keeps at least one.

**Creating an account:** anyone on your home network can open HomeStall and tap **Create an account**. They enter their first and last name, email address, date of birth, gender and a strong password. They join as a user, and see an app only when:
- an admin shares it with them under **People**, or
- an admin turns on **Everyone with an account may open it** on the app's **Manage** page.

Admins can switch off new accounts under **People**, and can still invite someone with a code.

Email addresses are used to sign in. HomeStall sends no email, so it cannot check that an address belongs to the person.

## Private and shared files
Each app works in one of two ways, chosen when you install it and shown on its **Manage** page:

- **Private:** every person gets their own separate copy of the app and its files. Nobody else can open them in HomeStall, not even an admin.
- **Shared:** everyone uses the same files, as in Shared Notes.

Someone who controls the computer itself can still reach all files on its disk. See [docs/SECURITY.md](docs/SECURITY.md).

On **Manage** you can also **Download a copy** of your files and **Put a copy back**.

## What the status means
- **Running** (green): ready now
- **Asleep** (grey): stopped to save memory. It starts by itself when you open it
- **Starting** or **Updating** (orange)
- **Broken** (red): it stopped by itself, did not start, or has not answered for a while. **Manage** shows why and has a **Restart** button

## Included apps
- **[Carousel Creator](https://github.com/SairamNaragoni/homestall-carousel-creator):** panoramic Instagram carousels from your photos
- **PDF Tools:** [BentoPDF](https://github.com/alam00000/bentopdf). Merging, splitting and reordering work offline. Some advanced tools download extra parts from the internet and will not work while it is blocked. Office conversion also needs the secure address.
- **Shared Notes:** a small example for app builders

## Build your own app
See [docs/BUILD-AN-APP.md](docs/BUILD-AN-APP.md).

## Good to know
- **Update HomeStall:** run the same install line again. If you cloned the repo, run `git pull` first, then the installer. Apps, people and files are kept.
- **Forgot your password:** on the computer, run `docker exec homestall node server.js new-password YOUR-EMAIL`. It prints a new one.
- **Address changed:** if the computer gets a new address, run the installer again and scan a new code. Most routers can reserve a fixed address.
- **More apps:** there is room for 19. For 39, end the install line with `| HOMESTALL_PORTS=40 sh`, or run `HOMESTALL_PORTS=40 ./install.sh` in a clone. Each extra place uses about 5 MB of memory.
- **Backups:** there is no automatic backup yet. Use **Download a copy** on each app's **Manage** page, and keep it on another disk.
- **Updates:** once a day HomeStall asks the git host of each app whether there is a newer version. It never installs one by itself.
- **How safe is it?** See [docs/SECURITY.md](docs/SECURITY.md).

## Tests
`npm test` starts a separate HomeStall in Docker on ports 4800-4809 and removes it afterwards.

## Licence
[AGPL-3.0-or-later](LICENSE). Every feature is open, with no paid version. The Montserrat font has its own [open licence](public/montserrat-LICENSE.txt).
