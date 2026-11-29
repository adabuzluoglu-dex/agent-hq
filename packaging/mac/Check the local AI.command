#!/bin/bash
# Checks the local AI from end to end and fixes what it can (it starts
# Agent HQ first, if it isn't running). Then this window stays open as
# Agent HQ's console, like "Start Agent HQ".
cd "$(dirname "$0")/app" 2>/dev/null && [ -x node/bin/node ] && [ -f scripts/console.js ] || {
  echo
  echo "  Agent HQ isn't completely extracted. Double-click the downloaded .zip"
  echo "  file again, open the new AgentHQ folder and try there."
  echo
  read -n 1 -s -r -p "Press any key to close."
  exit 1
}
exec ./node/bin/node scripts/console.js --check --no-open
