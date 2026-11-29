#!/bin/bash
# Checks the local AI from end to end and fixes what it can.
# (It starts Agent HQ first, in the background, if it isn't running.)
cd "$(dirname "$0")/app" || exit 1
./node/bin/node scripts/launch.js check
echo
read -n 1 -s -r -p "Press any key to close."
