// "Start with Windows" from the command line (the Windows package's
// "Start with Windows" and "Stop starting with Windows" launchers):
//
//   node scripts/autostart.js on    Agent HQ starts by itself when you sign in
//   node scripts/autostart.js off   it doesn't any more
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { autostartInfo, setAutostart } from '../server/shortcut.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const on = process.argv[2] !== 'off';
const info = autostartInfo(ROOT);
if (!info.supported) {
  console.log(info.reason === 'notWindows' ? 'Starting with Windows only works on Windows.' : 'Run this from the Agent HQ folder of the Windows package.');
  process.exit(1);
}
try {
  setAutostart(ROOT, on);
} catch {
  console.log("Couldn't change the startup shortcut.");
  process.exit(1);
}
console.log(on
  ? 'Done. Agent HQ will start by itself when you sign in to Windows.\nTo undo this, run "Stop starting with Windows".'
  : 'Agent HQ will no longer start by itself when you sign in to Windows.');
