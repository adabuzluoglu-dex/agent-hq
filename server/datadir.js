import fs from 'node:fs';
import path from 'node:path';

// Where this Agent HQ keeps its data: DATA_DIR, when it's set; otherwise the
// data folder beside the app. The installed Windows program can't use that
// one, because an update replaces the program's whole folder: the installer
// leaves a small file (installed.json) in the app, and the data is in
//   %LOCALAPPDATA%\Agent HQ\data
// The server, the launcher, the window and the `agent` command all ask here,
// so they never look at two different folders.
export function dataDirOf(root, env = process.env) {
  if (env.DATA_DIR) return path.resolve(env.DATA_DIR);
  if (isInstalled(root) && env.LOCALAPPDATA) return path.join(env.LOCALAPPDATA, 'Agent HQ', 'data');
  return path.join(root, 'data');
}

export const isInstalled = (root) => fs.existsSync(path.join(root, 'installed.json'));
