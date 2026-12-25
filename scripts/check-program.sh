#!/bin/bash
# Tries the macOS and Linux program the way a person uses it: opened, gone
# through, opened again, started with the computer, killed, quit. Pictures go
# to the second argument's folder.
#
#   scripts/check-program.sh dist/AgentHQ-macOS-arm64.dmg pictures
#   xvfb-run -s "-screen 0 1400x900x24" scripts/check-program.sh dist/AgentHQ-Linux-x86_64.AppImage pictures
#
# It uses the present user's own places: for the CI (it refuses where there is an Agent HQ with data).
set -u
file="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
mkdir -p "$2"; pictures="$(cd "$2" && pwd)"
here="$(cd "$(dirname "$0")/.." && pwd)"
api=http://127.0.0.1:3000
export HQ_CLAUDE_URL=http://127.0.0.1:59999 HQ_GEMINI_URL=http://127.0.0.1:59999 AGENT_HQ_OLD="$pictures"
mac=; [ "$(uname)" = Darwin ] && mac=1
if [ $mac ]; then home="$HOME/Library/Application Support/Agent HQ"; login="$HOME/Library/LaunchAgents/com.agenthq.app.plist"
else home="${XDG_DATA_HOME:-$HOME/.local/share}/agent-hq"; login="${XDG_CONFIG_HOME:-$HOME/.config}/autostart/agent-hq.desktop"; fi
[ -e "$home" ] && { echo "There is an Agent HQ with data here ($home): this check is not for this computer"; exit 1; }

picture() { if [ $mac ]; then screencapture -x "$pictures/$1.png" || true; else import -window root "$pictures/$1.png" 2>/dev/null || true; fi; }
failed() { echo "FAILED: $1"; picture failed; tail -20 "$home/window/window.log" "$home/data/agent-hq.log" "$pictures/output.txt" 2>/dev/null; pkill -f "$program" ; exit 1; }
must() { local what="$1"; shift; if "$@"; then echo "ok: $what"; else failed "$what"; fi; }
answers() { curl -sf -m 3 $api/healthz > /dev/null; }
silent() { ! answers; }
until_() { local n=$(($1 * 2)); shift; for _ in $(seq 1 $n); do "$@" && return 0; sleep 0.5; done; return 1; }
gone() { ! kill -0 "$pid" 2>/dev/null; }
open_() { "$program" "$@" >> "$pictures/output.txt" 2>&1 & pid=$!; }

if [ $mac ]; then
  mount="$(mktemp -d)"
  must "the disk image opens" hdiutil attach -quiet -nobrowse -mountpoint "$mount" "$file"
  ls -la "$mount"
  must "with the way to the Applications folder" test -L "$mount/Applications"
  open "$mount"; sleep 5; picture 1-disk-image
  osascript -e 'tell application "Finder" to close every window' 2>/dev/null
  ditto "$mount/Agent HQ.app" "/Applications/Agent HQ.app"
  hdiutil detach -quiet "$mount" || true
  must "its signature is whole" codesign --verify --deep --strict "/Applications/Agent HQ.app"
  must "it carries its name" test "$(defaults read "/Applications/Agent HQ.app/Contents/Info" CFBundleName)" = "Agent HQ"
  program="/Applications/Agent HQ.app/Contents/MacOS/Agent HQ"
  agent() { "/Applications/Agent HQ.app/Contents/Resources/hq/agent" "$@"; }
else
  chmod +x "$file"; program="$file"
  agent() { "$file" agent "$@"; }
fi

open_ --remote-debugging-port=9444
sleep 2; picture 2-start
must "Agent HQ answers" until_ 90 answers
node "$here/scripts/check-window.js" 9444 || failed "every screen of the window works"
sleep 2; picture 3-window
must "the data is in the person's own folder" test -f "$home/data/config.json"
[ $mac ] || must "it is in the desktop's menu, with its logo" test -f "$(dirname "$home")/applications/agent-hq.desktop" -a -f "$(dirname "$home")/icons/hicolor/256x256/apps/agent-hq.png"
must "the agent command finds it" agent status

# opened again while it runs: the same one comes forward
first=$pid; open_; must "a second one gives way to the first" until_ 20 gone
pid=$first; must "which carries on" answers

curl -sf -X POST -H 'Content-Type: application/json' -d '{"enabled":true}' $api/api/connections/autostart | grep -q '"autostart":{"supported":true,"enabled":true' || failed "it can start with the computer"
must "it can start with the computer" test -f "$login"
if [ $mac ]; then must "in words macOS understands" plutil -lint "$login"; else cat "$login"; fi

# killed: nothing stays behind
kill -9 $(pgrep -f "remote-debugging-port=9444") 2>/dev/null
must "when the program is killed, Agent HQ stops too" until_ 30 silent
sleep 1

# in the background, as at sign-in
open_ --background
must "started in the background, it runs" until_ 90 answers
sleep 3; picture 4-background
must "without a window" grep -q "running in the background" "$home/window/window.log"
must "the task is still there" sh -c "curl -sf $api/api/state | grep -q 'Say hello from the window'"
first=$pid; open_ --quit
pid=$first; must "it quits when it's told to" until_ 30 gone
must "and Agent HQ with it" until_ 10 silent
cp "$home/window/window.log" "$pictures/"
rm -rf "$home" "$login"
echo "OK: the program on $(uname)"
