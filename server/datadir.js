import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Where this Agent HQ keeps its data: DATA_DIR, when it's set; otherwise the
// data folder beside the app. The installed program (Windows, macOS, the
// Linux AppImage) can't use that one, because an update replaces the whole
// program: a small file in the app (installed.json) says so, and the data is in
//   Windows   %LOCALAPPDATA%\Agent HQ\data
//   macOS     ~/Library/Application Support/Agent HQ/data
//   Linux     ~/.local/share/agent-hq/data
// The server, the launcher, the window and the `agent` command all ask here,
// so they never look at two different folders.
export function dataDirOf(root, env = process.env, platform = process.platform) {
  if (env.DATA_DIR) return path.resolve(env.DATA_DIR);
  return path.join(isInstalled(root) ? programHome(env, platform) : root, 'data');
}

// The installed program's folder in the person's home: its data, and what its window remembers.
export function programHome(env = process.env, platform = process.platform) {
  const home = env.HOME || os.homedir();
  if (platform === 'win32') return path.join(env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'Agent HQ');
  if (platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'Agent HQ');
  return path.join(env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'agent-hq');
}

export const isInstalled = (root) => fs.existsSync(path.join(root, 'installed.json'));
