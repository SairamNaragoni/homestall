#!/bin/sh
# Installs or updates HomeStall on Linux and Mac. Safe to run again: your apps, people and files are kept.
#   curl -fsSL https://raw.githubusercontent.com/SairamNaragoni/homestall/main/install.sh | sh
# or, from a copy of the repo:
#   ./install.sh          install or update
# Options (after "sh -s --" in the first form):
#   --check  only check that this computer is ready
#   --yes    do not ask before installing Docker
#   --data DIR  keep the files of all apps in DIR (each app in DIR/app-name). Change it later under Admin, Storage
set -eu
WEB=https://raw.githubusercontent.com/SairamNaragoni/homestall/main/install.sh

# Everything is in main(), called on the last line, so a download that breaks off halfway does nothing
main() {
# Run from a copy of the repo, build that copy. Run from the web, Docker fetches the repo itself.
case $0 in
  *install.sh) cd "$(dirname "$0")"; FROM=. ;;
  *) FROM=https://github.com/SairamNaragoni/homestall.git#main ;;
esac
PORT=${HOMESTALL_PORT:-4700}
PORTS=${HOMESTALL_PORTS:-20}
CHECK=no
YES=no
DIR=${HOMESTALL_FILES:-}
while [ $# -gt 0 ]; do
  case $1 in
    --check) CHECK=yes ;;
    --yes) YES=yes ;;
    --data) [ $# -gt 1 ] || { echo "--data needs a folder"; exit 2; }; DIR=$2; shift ;;
    *) echo "Unknown option: $1"; exit 2 ;;
  esac
  shift
done

# again SETTING OPTION: the command to run this installer again
again() {
  if [ "$FROM" = . ]; then echo "${1:+$1 }./install.sh${2:+ $2}"; else echo "curl -fsSL $WEB | ${1:+$1 }sh${2:+ -s -- $2}"; fi
}
say() { printf '%s\n' "$*"; }
stop() { printf '\n%s\n' "$*" >&2; exit 1; }
ask() {
  [ "$YES" = yes ] && return 0
  # Ask the person at the keyboard: when run from the web, standard input is this script
  (: </dev/tty) 2>/dev/null || stop "$1
To agree, run: $(again "" --yes)"
  printf '%s [y/N] ' "$1"
  read -r answer </dev/tty
  case $answer in y | Y | yes | YES) return 0 ;; *) return 1 ;; esac
}

OS=$(uname -s)
PATH="$PATH:$HOME/.rd/bin:/usr/local/bin:/opt/homebrew/bin"
DOCKER=docker

works() { $DOCKER info >/dev/null 2>&1; }
find_docker() {
  command -v docker >/dev/null 2>&1 || return 1
  works && return 0
  if [ "$OS" = Linux ] && command -v sudo >/dev/null 2>&1; then
    # Installed, but this user may not use it, or the service is off
    say "Docker needs your computer password."
    sudo docker info >/dev/null 2>&1 || sudo systemctl enable --now docker >/dev/null 2>&1 || true
    DOCKER="sudo docker"
    works && return 0
  fi
  return 1
}
wait_docker() {
  i=0
  until works; do
    i=$((i + 1))
    [ $i -gt 100 ] && stop "Docker did not start in time. Open it, wait until it says it is running, then run this again."
    sleep 3
  done
}

# 1. Docker
say "Checking Docker..."
if ! find_docker; then
  [ "$CHECK" = yes ] && stop "Not ready: Docker is missing or not running. To set it up, run: $(again)"
  case $OS in
    Linux)
      ask "HomeStall needs Docker, which is free and open source. Install it from get.docker.com now?" || stop "Nothing was changed."
      command -v curl >/dev/null 2>&1 || stop "Please install curl first."
      script=$(mktemp)
      curl -fsSL https://get.docker.com -o "$script" || stop "Could not download Docker. Check your internet connection."
      sudo sh "$script" || stop "Docker could not be installed on this system. See https://docs.docker.com/engine/install/"
      sudo systemctl enable --now docker >/dev/null 2>&1 || true
      DOCKER="sudo docker"
      ;;
    Darwin)
      if [ ! -d "/Applications/Rancher Desktop.app" ]; then
        command -v brew >/dev/null 2>&1 || stop "HomeStall needs Rancher Desktop, which is free and open source.
Download it from https://rancherdesktop.io, open it once, choose \"dockerd (moby)\", then run this again."
        ask "HomeStall needs Rancher Desktop (free, open source) to run apps. Install it with Homebrew now?" || stop "Nothing was changed."
        brew install --cask rancher
      fi
      say "Starting Rancher Desktop. The first start can take a few minutes..."
      if [ -x "$HOME/.rd/bin/rdctl" ]; then RDCTL="$HOME/.rd/bin/rdctl"; else RDCTL="/Applications/Rancher Desktop.app/Contents/Resources/resources/darwin/bin/rdctl"; fi
      "$RDCTL" start --container-engine.name=moby --kubernetes.enabled=false || open -a "Rancher Desktop"
      ;;
    *) stop "This script is for Linux and Mac. On Windows, double-click \"Install HomeStall.cmd\"." ;;
  esac
  wait_docker
fi

# 2. New enough to cut apps off from the internet
VERSION=$($DOCKER version --format '{{.Server.Version}}')
MAJOR=${VERSION%%.*}
[ "$MAJOR" -ge 28 ] 2>/dev/null || stop "Docker $VERSION is too old. HomeStall needs version 28 or newer to keep apps off the internet.
Update Docker, then run this again."
say "Docker $VERSION is ready."

# 3. This computer's address on the home network
if [ "$OS" = Darwin ]; then
  IP=$(ipconfig getifaddr "$(route -n get default 2>/dev/null | awk '/interface:/ {print $2}')" 2>/dev/null || true)
else
  IP=$(ip -4 route get 192.0.2.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p' | head -n 1)
fi
[ -n "$IP" ] || say "No home network found. HomeStall will only open on this computer until you run this again."

OLD=no
WAS=
if $DOCKER container inspect homestall >/dev/null 2>&1; then
  OLD=yes
  # Keep the ports chosen last time: phones have them saved
  before() { $DOCKER container inspect -f '{{range .Config.Env}}{{println .}}{{end}}' homestall | sed -n "s/^$1=//p"; }
  [ -n "${HOMESTALL_PORT:-}" ] || PORT=$(before HOMESTALL_PORT)
  [ -n "${HOMESTALL_PORTS:-}" ] || PORTS=$(before HOMESTALL_PORTS)
  WAS=$($DOCKER run --rm --volumes-from homestall homestall:latest cat /data/folder 2>/dev/null || true)
fi
LAST=$((PORT + PORTS - 1))
if [ $OLD = no ] && command -v curl >/dev/null 2>&1; then
  code=0
  curl -s -o /dev/null -m 2 "http://127.0.0.1:$PORT/" || code=$?
  [ $code -eq 7 ] || stop "Port $PORT is already used by another program. Try: $(again HOMESTALL_PORT=4800)"
fi
if [ "$CHECK" = yes ]; then
  say "This computer is ready for HomeStall."
  exit 0
fi

# 4. The data folder. On Mac it stays in Docker's own storage unless you choose a folder
if [ -n "$WAS" ]; then
  [ -z "$DIR" ] || [ "$DIR" = "$WAS" ] || stop "HomeStall already keeps files in $WAS. To move them, open HomeStall as an admin: Admin, Storage."
  DIR=$WAS
else
  [ -n "$DIR" ] || [ "$OS" = Darwin ] || DIR=$HOME/HomeStall
  if [ -n "$DIR" ]; then
    case $DIR in *,* | *:* | *'"'*) stop "The data folder may not have a comma, colon or quote in its name: $DIR" ;; esac
    [ -d "$DIR" ] || { mkdir -p "$DIR" && chmod 700 "$DIR"; } || stop "Could not create $DIR"
    DIR=$(cd "$DIR" && pwd -P)
    [ -e "$DIR/.homestall" ] || [ -z "$(ls -A "$DIR")" ] || stop "$DIR already has other files in it. Choose a new or empty folder with --data."
  fi
fi

# 5. Build first, so a failed build never touches a working HomeStall
say "Preparing HomeStall..."
$DOCKER build -q -t homestall:latest "$FROM" >/dev/null || stop "HomeStall could not be built. See the message above."
CODE=$(LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | dd bs=1 count=32 2>/dev/null)
[ -z "$DIR" ] || [ -n "$WAS" ] || [ -e "$DIR/.homestall" ] || echo "HomeStall keeps the files of your apps here. Keep this file." >"$DIR/.homestall"
[ $OLD = yes ] && $DOCKER rm -f homestall >/dev/null
[ -n "$DIR" ] && set -- -e "HOMESTALL_FILES=$DIR"
$DOCKER run -d "$@" --name homestall --hostname homestall --restart unless-stopped --log-opt max-size=5m \
  -p "0.0.0.0:$PORT-$LAST:$PORT-$LAST" \
  -v /var/run/docker.sock:/var/run/docker.sock -v homestall-hub:/data \
  -e "HOMESTALL_CONTAINER=homestall" -e "HOMESTALL_PORT=$PORT" -e "HOMESTALL_PORTS=$PORTS" \
  -e "HOMESTALL_IP=$IP" -e "HOMESTALL_SETUP_CODE=$CODE" homestall:latest >/dev/null \
  || stop "HomeStall could not start. If the message above says a port is in use, try: $(again HOMESTALL_PORT=4800)"

# 6. Make sure it really answers
i=0
until LINK=$($DOCKER logs homestall 2>&1 | grep -o "http://localhost:${PORT}[^ ]*" | tail -n 1) && [ -n "$LINK" ]; do
  i=$((i + 1))
  if [ $((i % 20)) -eq 0 ] && $DOCKER logs --tail 1 homestall 2>&1 | grep -q '^Moving files'; then say "Moving files to the data folder..."; i=0; fi
  [ $i -gt 60 ] && { $DOCKER logs --tail 15 homestall; stop "HomeStall did not start. The messages above say why."; }
  sleep 1
done
say ""
say "HomeStall is running. Open this on this computer:"
say ""
say "  $LINK"
say ""
[ -n "$DIR" ] && say "Files of your apps: $DIR"
[ -n "$IP" ] && say "On your phones, scan the code under \"Use on phone\" in HomeStall."
if [ -t 1 ]; then
  if [ "$OS" = Darwin ]; then open "$LINK" || true; elif command -v xdg-open >/dev/null 2>&1; then xdg-open "$LINK" >/dev/null 2>&1 || true; fi
fi
}

main "$@"
