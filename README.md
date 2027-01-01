# HomeStall

Your own app store at home. Install apps from git, use them on any phone or computer in the house, and keep your files on your own computer.

- **Private:** apps have no internet access unless you allow it.
- **Light:** apps sleep when unused and wake when you open them.
- **Open:** any app with a Dockerfile and a web page can run here.

> Early version, tested on Linux. The Windows and Mac installers have not been tried on real machines yet.

## Install

**Linux and Mac**

    curl -fsSL https://raw.githubusercontent.com/SairamNaragoni/homestall/main/install.sh | sh

**Windows 10 and 11** (PowerShell)

    powershell -ExecutionPolicy Bypass -c "irm https://raw.githubusercontent.com/SairamNaragoni/homestall/main/install.ps1 | iex"

It checks for Docker 28 or newer, offers to install it if missing, and shows a link. Open the link to create the admin account.

**To update,** run the same line again. Apps, accounts and files are kept.

**From a clone:** run `./install.sh`, or double-click `Install HomeStall.cmd` (Windows) or `Install HomeStall.command` (Mac).

## On your phone

Tap **Use on phone** and scan the code on your home Wi-Fi. To add it to the home screen:

- **iPhone:** in Safari, tap **Share, Add to Home Screen**.
- **Android:** follow **Secure connection** on the same page once, then tap **Install HomeStall**.

## People and files

- **Admins** manage apps and people. **Users** open the apps shared with them.
- Anyone on your network can create a user account. Admins can switch this off under **Admin, People**.
- **Private apps** give each person their own files, which other people, admins included, cannot open in HomeStall. **Shared apps** use one set of files for everyone.

## Where files are kept

On Linux, in `~/HomeStall`, with one folder per app, such as `~/HomeStall/carousel-creator`. To start with another folder, end the install line with `sh -s -- --data /path/to/folder`.

To move everything later, open **Admin, Storage**. Files are copied and compared, and the old folder is left alone. Accounts are kept separately, in the Docker volume `homestall-hub`.

Windows and Mac keep files in Docker's own storage for now.

## Included apps

- **[Carousel Creator](https://github.com/SairamNaragoni/homestall-carousel-creator):** Instagram carousels from your photos
- **[Home Drive](https://github.com/SairamNaragoni/homestall-drive):** photos, videos and files, with albums and sharing
- **[Reels](https://github.com/SairamNaragoni/homestall-reels):** reels cut to the beat of a song, from your photos and clips
- **[Scan to PDF](https://github.com/SairamNaragoni/homestall-scan):** photograph paper, get a clean searchable PDF
- **[Split Bills](https://github.com/SairamNaragoni/homestall-split):** who paid, and who owes whom
- **[Transcribe](https://github.com/SairamNaragoni/homestall-transcribe):** recordings to text, in English and Telugu
- **PDF Tools:** merge, split and reorder PDFs, using [BentoPDF](https://github.com/alam00000/bentopdf)
- **Shared Notes:** notes and checklists everyone can edit at the same time

## Common tasks

| Task | How |
|---|---|
| Start, stop, update or uninstall apps | **Admin, Apps** |
| Back up an app's files | Copy the data folder while the app is stopped, or use **Download a copy** in the app's settings. There is no automatic backup yet |
| Reset a password | `docker exec homestall node server.js new-password EMAIL` |
| The computer's address changed | Run the installer again, then scan a new code |
| Run more than 19 apps | Linux and Mac: end the install line with `HOMESTALL_PORTS=40 sh` instead of `sh` |

## More

- [Build an app](docs/BUILD-AN-APP.md)
- [Security: what it protects, and what it does not](docs/SECURITY.md)
- [Plan and status](PLAN.md)

## Licence

[AGPL-3.0-or-later](LICENSE). No paid version. The Montserrat font has its [own licence](public/montserrat-LICENSE.txt).
