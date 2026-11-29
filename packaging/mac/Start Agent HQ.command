#!/bin/bash
# Starts Agent HQ and opens it in your browser. This window stays open as
# Agent HQ's console: type to talk to the local AI, /task gives an agent a
# task, /help lists the rest. Closing this window stops Agent HQ
# (/background keeps it running without the window).
cd "$(dirname "$0")/app" 2>/dev/null && [ -x node/bin/node ] && [ -f scripts/console.js ] || {
  echo
  echo "  Agent HQ isn't completely extracted. Double-click the downloaded .zip"
  echo "  file again, open the new AgentHQ folder and start Agent HQ there."
  echo
  read -n 1 -s -r -p "Press any key to close."
  exit 1
}
exec ./node/bin/node scripts/console.js "$@"
