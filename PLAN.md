# HomeStall plan

## Why
- Simple tools (carousels, PDF merging) ask you to upload private files to someone's website, or pay.
- Moving files between phone and PC by hand is slow. Start on one, continue on the other.
- With AI, people can build their own small apps. They need an easy place to run them.

## Requirements
1. Works on Android, iPhone and computers.
2. Easy install: one command on the PC, then scan a QR code. No config files to edit.
3. Efficient: only the hub is always on. Apps start when opened and stop when idle.
4. Apps install from any git repo that can be packaged.
5. Reuse existing open source where it fits. OpenRun was tried first and could not block internet access per app, so HomeStall has its own small engine on top of Docker.
6. Completely open source. No paid tier, and no dependency that keeps features behind one.
7. Files stay on the home machine. Apps have no internet access unless you allow it.

## What people see
Four screens, with no server vocabulary:

| Screen | What it does |
|---|---|
| **Home** | Grid of app icons. Tap to open; shows "Starting..." while an app wakes |
| **Add app** | Paste a git link, see what the app wants in plain words, tap Install |
| **App settings** | Update, go back a version, keep awake, internet on/off, storage used, remove |
| **People** | Invite someone by QR code and choose which apps they can open |

Words like RBAC, bindings, syncs, staging and containers never appear.

## How it fits together
```
phone / PC browser --> HomeStall (sign-in, home screen, installer, gate)
                          |  one closed network per app
                       app container + its own data
                          |
                       Docker (build, start, stop, isolate)
```

| Part | Choice | Why |
|---|---|---|
| Phone and PC | Web app added to the home screen | One version for iPhone and Android |
| Engine | Our own thin layer (about 60 lines) on Docker | OpenRun was tried first, see below |
| HomeStall | Node.js and its built-in SQLite, one dependency (`qrcode`) | Same language as Carousel Creator |
| Each app's address | Its own port on the same computer | Works without a domain and keeps apps apart in the browser |
| Docker on Windows and Mac | Rancher Desktop | Open source |

### Why not OpenRun
Tested version 1.2612.230 on Linux, 2026-12-28.
- **Good:** 70 MB of memory, wake under 0.3 seconds, logins worked, files survived sleep.
- **Could not block internet access.** The network setting was saved but not applied, and it reaches apps through published ports, which closed Docker networks do not have.
- **Broke ordinary Dockerfiles.** It copies source files readable only by root, so apps that run as a normal user fail.
- Runs a second "staging" copy of each app.

## App format
See [docs/BUILD-AN-APP.md](docs/BUILD-AN-APP.md).

## Status

| Part | State |
|---|---|
| Own sign-up, sign-in by email, invites, admin and user roles, device list | Done |
| Private files per person, copies and putting them back | Done |
| Health: running, asleep, broken; memory, storage, activity | Done |
| Install from git, update, go back, remove | Done |
| Sleep and wake | Done. Carousel Creator wakes in about 0.25 seconds; the hub uses about 26 MB, not counting Docker and its port helpers |
| Internet blocking, server and pages | Done, tested with a hostile app |
| Linux installer | Done |
| Windows and Mac installers | Written, not tried on real machines |
| Real iPhone and Android | To do |
| Automatic backups | To do. Copies can be downloaded by hand |
| Raspberry Pi | To do. Needs a 64-bit system |

### Later
Drive-style storage, Android photo backup, public app list, publishing a ready-made image so installing does not build anything.

## Risks
- **HTTPS at home:** phones need a trusted certificate for some features, such as saving several photos at once. This is the hardest part of "easy install".
- **Untrusted apps:** containers reduce the danger but are not a perfect wall. Updates need approval.
- **iPhone:** web apps are expected to do less than on Android, for example receiving photos from the share menu. Not checked on a real phone yet.
- **One machine, one disk:** without a second copy, a disk failure loses everything.

## Open decisions
- Licence: AGPL-3.0-or-later (decided 2026-12-28).
- Where to publish the repo, and when.
