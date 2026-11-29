#!/bin/bash
# Starts Agent HQ in the background and opens it in your browser.
# To stop it: in Agent HQ, Settings > Stop Agent HQ.
cd "$(dirname "$0")/app" || exit 1
if ./node/bin/node scripts/launch.js start "$@"; then
  echo
  echo "You can close this window: Agent HQ keeps running."
else
  echo
  read -n 1 -s -r -p "Press any key to close."
fi
