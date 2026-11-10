import os from 'node:os';
import fs from 'node:fs';
import { execFile, spawn } from 'node:child_process';

// Facts about this computer for the "PC requirements" check in Settings.
export function systemInfo(dataDir) {
  let os_ = { platform: process.platform, name: process.platform, build: null };
  if (process.platform === 'win32') {
    // os.version() says "Windows 10" on Windows 11 too; the build number tells them apart.
    const build = Number(os.release().split('.')[2]) || 0;
    os_ = { platform: 'win32', name: build >= 22000 ? 'Windows 11' : 'Windows 10', build };
  } else if (process.platform === 'darwin') os_.name = 'macOS';
  else if (process.platform === 'linux') os_.name = 'Linux';

  let freeDiskGB = null;
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    const st = fs.statfsSync(dataDir);
    freeDiskGB = (st.bavail * st.bsize) / 1024 ** 3;
  } catch {
    // statfs isn't available everywhere; the check then shows "unknown"
  }
  const cpus = os.cpus();
  return {
    os: os_,
    arch: process.arch,
    cpuCores: cpus.length,
    cpuModel: cpus[0]?.model?.replace(/\s+/g, ' ').trim() || '',
    totalMemGB: os.totalmem() / 1024 ** 3,
    freeDiskGB,
    node: process.versions.node,
    appMemMB: process.memoryUsage().rss / 1024 ** 2,
  };
}

// Runs a small system tool and gives its output ('' when it isn't there or fails).
function run(cmd, args, timeout = 5000) {
  return new Promise((resolve) => {
    try {
      execFile(cmd, args, { timeout, windowsHide: true, maxBuffer: 1 << 20 }, (err, stdout) => resolve(err ? '' : String(stdout || '')));
    } catch {
      resolve('');
    }
  });
}

// The graphics cards of this PC: [{ name, vramGB, usedGB }] (vramGB 0 when
// it can't be read). A local AI is many times faster when the model fits in
// a card's memory. The list is kept: cards don't change while the app runs.
let gpuCache = null;
export async function gpuInfo({ fresh = false } = {}) {
  if (gpuCache && !fresh && Date.now() - gpuCache.at < 60_000) return gpuCache.list;
  const names = gpuCache?.names;
  let list = [];
  // NVIDIA cards say exactly how much memory they have and use
  const smi = await run('nvidia-smi', ['--query-gpu=name,memory.total,memory.used', '--format=csv,noheader,nounits']);
  for (const line of smi.split(/\r?\n/)) {
    const [name, total, used] = line.split(',').map((x) => x.trim());
    if (name && Number(total) > 0) list.push({ name, vramGB: round1(Number(total) / 1024), usedGB: round1(Number(used) / 1024) });
  }
  if (!list.length) {
    if (names) list = names;
    else if (process.platform === 'win32') {
      // other cards: Windows knows the name (its memory figure stops at 4 GB, so it's only a lower limit)
      const out = await run('powershell', ['-NoProfile', '-NonInteractive', '-Command', "Get-CimInstance Win32_VideoController | ForEach-Object { $_.Name + '|' + $_.AdapterRAM }"], 8000);
      for (const line of out.split(/\r?\n/)) {
        const [name, ram] = line.split('|').map((x) => x.trim());
        if (name && !/basic (display|render)|remote|virtual|mirror/i.test(name)) list.push({ name, vramGB: Number(ram) > 0 ? round1(Number(ram) / 1024 ** 3) : 0, usedGB: 0, atLeast: Number(ram) >= 4 * 1024 ** 3 - 1024 ** 2 });
      }
    } else if (process.platform === 'darwin' && process.arch === 'arm64') {
      // Apple chips share the computer's memory with the graphics
      list.push({ name: 'Apple GPU', vramGB: round1(os.totalmem() / 1024 ** 3), usedGB: 0, shared: true });
    }
  }
  gpuCache = { at: Date.now(), list, names: smi.trim() ? null : list };
  return list;
}
const round1 = (n) => Math.round(n * 10) / 10;

// Memory and processor of this PC, for the local AI: what a model can use.
export function memoryInfo() {
  const cpus = os.cpus();
  return {
    ramGB: round1(os.totalmem() / 1024 ** 3),
    freeRamGB: round1(os.freemem() / 1024 ** 3),
    cpu: cpus[0]?.model?.replace(/\s+/g, ' ').trim() || '',
    cores: cpus.length,
  };
}

// Free space (GB) on the disk of a folder, or null when it can't be read.
export function freeDiskGB(dir) {
  try {
    const st = fs.statfsSync(dir);
    return round1((st.bavail * st.bsize) / 1024 ** 3);
  } catch {
    return null;
  }
}

// Opens a URL in the default browser (used by the Windows launcher).
export function openBrowser(url) {
  const [cmd, args, opts] =
    process.platform === 'win32'
      ? ['cmd', ['/c', 'start', '""', url], { windowsVerbatimArguments: true }]
      : process.platform === 'darwin'
        ? ['open', [url], {}]
        : ['xdg-open', [url], {}];
  try {
    spawn(cmd, args, { stdio: 'ignore', detached: true, ...opts })
      .on('error', () => console.log(`   Open ${url} in your browser.`))
      .unref();
  } catch {
    console.log(`   Open ${url} in your browser.`);
  }
}
