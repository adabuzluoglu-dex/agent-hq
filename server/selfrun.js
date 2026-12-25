import path from 'node:path';

// How Agent HQ starts one of its own scripts again, in a process of its own.
// Usually that is its Node.js with the script. A Linux AppImage's files are
// only there while the AppImage runs, in a folder with another name each time:
// what must outlive it (or be written down for later) goes through the
// AppImage's file, whose AppRun knows these words (scripts/build-installer.js).
const SCRIPT = { server: 'server/index.js', launch: 'scripts/launch.js', agent: 'scripts/agent.js' };

export function selfRun(root, what, args = [], env = process.env) {
  if (process.platform === 'linux' && env.APPIMAGE) return [env.APPIMAGE, [what === 'agent' ? what : `--${what}`, ...args]];
  return [process.execPath, [path.join(root, ...SCRIPT[what].split('/')), ...args]];
}
