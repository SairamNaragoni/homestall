#!/bin/sh
# Installs or updates HomeStall on Linux and Mac. Safe to run again: your apps, people and files are kept.
#   ./install.sh          install or update
#   ./install.sh --check  only check that this computer is ready
#   ./install.sh --yes    do not ask before installing Docker
set -eu
cd "$(dirname "$0")"
PORT=${HOMESTALL_PORT:-4700}
PORTS=${HOMESTALL_PORTS:-20}
CHECK=no
YES=no
for a in "$@"; do
  case $a in
    --check) CHECK=yes ;;
    --yes) YES=yes ;;
    *) echo "Unknown option: $a"; exit 2 ;;
  esac
done

say() { printf '%s\n' "$*"; }
stop() { printf '\n%s\n' "$*" >&2; exit 1; }
ask() {
  [ "$YES" = yes ] && return 0
  [ -t 0 ] || stop "$1 Run ./install.sh --yes to agree."
  printf '%s [y/N] ' "$1"
  read -r answer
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
  [ "$CHECK" = yes ] && stop "Not ready: Docker is missing or not running. Run ./install.sh to set it up."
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
if $DOCKER container inspect homestall >/dev/null 2>&1; then
  OLD=yes
  # Keep the ports chosen last time: phones have them saved
  before() { $DOCKER container inspect -f '{{range .Config.Env}}{{println .}}{{end}}' homestall | sed -n "s/^$1=//p"; }
  [ -n "${HOMESTALL_PORT:-}" ] || PORT=$(before HOMESTALL_PORT)
  [ -n "${HOMESTALL_PORTS:-}" ] || PORTS=$(before HOMESTALL_PORTS)
fi
LAST=$((PORT + PORTS - 1))
if [ $OLD = no ] && command -v curl >/dev/null 2>&1; then
  code=0
  curl -s -o /dev/null -m 2 "http://127.0.0.1:$PORT/" || code=$?
  [ $code -eq 7 ] || stop "Port $PORT is already used by another program. Try: HOMESTALL_PORT=4800 ./install.sh"
fi
if [ "$CHECK" = yes ]; then
  say "This computer is ready for HomeStall."
  exit 0
fi

# 4. Build first, so a failed build never touches a working HomeStall
say "Preparing HomeStall..."
$DOCKER build -q -t homestall:latest . >/dev/null || stop "HomeStall could not be built. See the message above."
CODE=$(LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | dd bs=1 count=32 2>/dev/null)
[ $OLD = yes ] && $DOCKER rm -f homestall >/dev/null
$DOCKER run -d --name homestall --hostname homestall --restart unless-stopped --log-opt max-size=5m \
  -p "0.0.0.0:$PORT-$LAST:$PORT-$LAST" \
  -v /var/run/docker.sock:/var/run/docker.sock -v homestall-hub:/data \
  -e "HOMESTALL_CONTAINER=homestall" -e "HOMESTALL_PORT=$PORT" -e "HOMESTALL_PORTS=$PORTS" \
  -e "HOMESTALL_IP=$IP" -e "HOMESTALL_SETUP_CODE=$CODE" homestall:latest >/dev/null \
  || stop "HomeStall could not start. If the message above says a port is in use, try: HOMESTALL_PORT=4800 ./install.sh"

# 5. Make sure it really answers
i=0
until LINK=$($DOCKER logs homestall 2>&1 | grep -o "http://localhost:${PORT}[^ ]*" | tail -n 1) && [ -n "$LINK" ]; do
  i=$((i + 1))
  [ $i -gt 60 ] && { $DOCKER logs --tail 15 homestall; stop "HomeStall did not start. The messages above say why."; }
  sleep 1
done
say ""
say "HomeStall is running. Open this on this computer:"
say ""
say "  $LINK"
say ""
[ -n "$IP" ] && say "On your phones, scan the code under \"Use on phone\" in HomeStall."
if [ -t 1 ]; then
  if [ "$OS" = Darwin ]; then open "$LINK" || true; elif command -v xdg-open >/dev/null 2>&1; then xdg-open "$LINK" >/dev/null 2>&1 || true; fi
fi
