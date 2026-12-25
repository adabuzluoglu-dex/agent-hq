import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isInstalled } from './datadir.js';

// "Start with Windows": a shortcut to "Start Agent HQ.cmd" (or to the
// installed program) in the user's Startup folder, the same thing as dragging the launcher there by hand.
// The shortcut (.lnk) is written here directly, in Windows' documented
// Shell Link format (MS-SHLLINK), so no script host or PowerShell is needed.

export const startupFolder = () => path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
export const startupShortcut = () => path.join(startupFolder(), 'Agent HQ.lnk');

// Only the Windows package has the launcher the shortcut opens: next to the
// app's folder (AgentHQ\Start Agent HQ.cmd, the app in AgentHQ\app), or in
// it (an older package). Installed, it is the program itself (Agent HQ.exe).
export function launcherOf(root) {
  return [path.join(root, '..', 'Agent HQ.exe'), path.join(root, '..', 'Start Agent HQ.cmd'), path.join(root, 'Start Agent HQ.cmd')].map((p) => path.resolve(p)).find((p) => fs.existsSync(p)) || '';
}

// The installed program on macOS (a LaunchAgent) and Linux (a file in the
// desktop's autostart folder): { file, text } or null when it isn't installed.
export function loginItem(root, { env = process.env, platform = process.platform } = {}) {
  const home = env.HOME || os.homedir();
  if (platform === 'darwin' && isInstalled(root)) {
    const program = path.resolve(root, '..', '..', '..', 'MacOS', 'Agent HQ'); // (…/Agent HQ.app/Contents/Resources/hq/app)
    const x = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    return {
      file: path.join(home, 'Library', 'LaunchAgents', 'com.agenthq.app.plist'),
      text: `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.agenthq.app</string>
  <key>ProgramArguments</key><array><string>${x(program)}</string><string>--background</string></array>
  <key>RunAtLoad</key><true/>
  <key>ProcessType</key><string>Interactive</string>
</dict></plist>
`,
    };
  }
  if (platform === 'linux' && env.APPIMAGE) {
    return {
      file: path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'autostart', 'agent-hq.desktop'),
      text: `[Desktop Entry]\nType=Application\nName=Agent HQ\nIcon=agent-hq\nExec="${env.APPIMAGE.replace(/(["$`\\])/g, '\\$1')}" --background\nTerminal=false\n`,
    };
  }
  return null;
}

export function autostartInfo(root) {
  const item = loginItem(root);
  if (item) return { supported: true, enabled: fs.existsSync(item.file), reason: '', system: process.platform };
  if (process.platform !== 'win32') return { supported: false, enabled: false, reason: 'notWindows' };
  if (!launcherOf(root)) return { supported: false, enabled: false, reason: 'notPackage' };
  return { supported: true, enabled: fs.existsSync(startupShortcut()), reason: '' };
}

// Starts in the background (the launcher's window minimized), without opening the browser.
export function setAutostart(root, on) {
  if (!autostartInfo(root).supported) throw new Error('conn.autostartUnsupported');
  const item = loginItem(root);
  if (item) {
    if (!on) return fs.rmSync(item.file, { force: true });
    fs.mkdirSync(path.dirname(item.file), { recursive: true });
    return fs.writeFileSync(item.file, item.text);
  }
  if (!on) return fs.rmSync(startupShortcut(), { force: true });
  const launcher = launcherOf(root);
  try {
    fs.mkdirSync(startupFolder(), { recursive: true });
    fs.writeFileSync(startupShortcut(), shortcutBytes({
      target: launcher,
      args: '--background',
      workingDir: path.dirname(launcher),
      description: 'Agent HQ',
      showCommand: SHOW_MINIMIZED,
    }));
  } catch {
    throw new Error('conn.autostartFailed');
  }
}

export const SHOW_NORMAL = 1;
export const SHOW_MINIMIZED = 7; // SW_SHOWMINNOACTIVE

const HAS_LINK_INFO = 0x2;
const HAS_NAME = 0x4;
const HAS_WORKING_DIR = 0x10;
const HAS_ARGUMENTS = 0x20;
const IS_UNICODE = 0x80;
const HAS_EXP_STRING = 0x200; // an EnvironmentVariableDataBlock: the target as a path string
const FILE_ATTRIBUTE_ARCHIVE = 0x20;
const DRIVE_FIXED = 3;

const u32 = (n) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n >>> 0);
  return b;
};
const utf16 = (s) => Buffer.from(s, 'utf16le');
// a StringData entry: its length in characters, then the text (no terminator)
const stringData = (s) => {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(s.length);
  return Buffer.concat([b, utf16(s)]);
};

// The bytes of a .lnk that opens `target` (a full path to a file on a local
// drive) with `args`, starting in `workingDir`. Windows reads the target from
// its path string (as in a shortcut to "%USERPROFILE%\..."). A LinkInfo can
// hold it too, but Windows trusts it only with the real volume's serial
// number, so it's left out; the second argument can add it (the tests compare).
export function shortcutBytes({ target, args = '', workingDir = '', description = '', showCommand = SHOW_NORMAL }, { linkInfo: withLinkInfo = false, env = true } = {}) {
  if (!path.win32.isAbsolute(target)) throw new Error('The shortcut target must be a full path');
  if (target.length >= 260) throw new Error('The shortcut target is too long');
  for (const s of [args, workingDir, description]) if (s.length > 0x7fff) throw new Error('Too long for a shortcut');
  let flags = IS_UNICODE;
  if (withLinkInfo) flags |= HAS_LINK_INFO;
  if (env) flags |= HAS_EXP_STRING;
  if (description) flags |= HAS_NAME;
  if (workingDir) flags |= HAS_WORKING_DIR;
  if (args) flags |= HAS_ARGUMENTS;

  const header = Buffer.alloc(76);
  header.writeUInt32LE(76, 0); // HeaderSize
  Buffer.from('0114020000000000c000000000000046', 'hex').copy(header, 4); // LinkCLSID
  header.writeUInt32LE(flags, 20);
  header.writeUInt32LE(FILE_ATTRIBUTE_ARCHIVE, 24);
  // creation, access and write times, file size, icon index: 0
  header.writeUInt32LE(showCommand, 60);

  // LinkInfo: the target on a local volume, in ANSI (for old readers) and Unicode
  const headerSize = 0x24;
  const volumeId = Buffer.concat([u32(0x11), u32(DRIVE_FIXED), u32(0), u32(0x10), Buffer.from([0])]);
  const ansi = Buffer.from(`${target.replace(/[^\x20-\x7e]/g, '?')}\0`, 'latin1');
  const suffixAnsi = Buffer.from([0]);
  const unicode = utf16(`${target}\0`);
  const suffixUnicode = Buffer.from([0, 0]);
  const volumeIdOffset = headerSize;
  const basePathOffset = volumeIdOffset + volumeId.length;
  const suffixOffset = basePathOffset + ansi.length;
  const basePathUnicodeOffset = suffixOffset + suffixAnsi.length;
  const suffixUnicodeOffset = basePathUnicodeOffset + unicode.length;
  const linkInfoSize = suffixUnicodeOffset + suffixUnicode.length;
  const linkInfo = Buffer.concat([
    u32(linkInfoSize),
    u32(headerSize),
    u32(1), // VolumeIDAndLocalBasePath
    u32(volumeIdOffset),
    u32(basePathOffset),
    u32(0), // no network path
    u32(suffixOffset),
    u32(basePathUnicodeOffset),
    u32(suffixUnicodeOffset),
    volumeId,
    ansi,
    suffixAnsi,
    unicode,
    suffixUnicode,
  ]);

  const strings = [];
  if (description) strings.push(stringData(description));
  if (workingDir) strings.push(stringData(workingDir));
  if (args) strings.push(stringData(args));

  // EnvironmentVariableDataBlock: the target in ANSI (260 bytes) and Unicode (520 bytes)
  const envBlock = Buffer.alloc(0x314);
  envBlock.writeUInt32LE(0x314, 0);
  envBlock.writeUInt32LE(0xa0000001, 4);
  Buffer.from(target.replace(/[^\x20-\x7e]/g, '?'), 'latin1').copy(envBlock, 8);
  utf16(target).copy(envBlock, 8 + 260);

  return Buffer.concat([header, ...(withLinkInfo ? [linkInfo] : []), ...strings, ...(env ? [envBlock] : []), u32(0) /* TerminalBlock */]);
}
