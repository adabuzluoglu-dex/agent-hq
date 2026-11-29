import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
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
      // other cards: Windows keeps each display adapter's name and memory in the registry
      for (const gpu of await windowsAdapters()) {
        if (!/basic (display|render)|remote|virtual|mirror/i.test(gpu.name)) list.push({ name: gpu.name, vramGB: round1(gpu.bytes / 1024 ** 3), usedGB: 0 });
      }
    } else if (process.platform === 'darwin' && process.arch === 'arm64') {
      // Apple chips share the computer's memory with the graphics
      list.push({ name: 'Apple GPU', vramGB: round1(os.totalmem() / 1024 ** 3), usedGB: 0, shared: true });
    } else if (process.platform === 'linux') {
      // AMD (and Intel Arc) cards on Linux say their memory in /sys
      list.push(...linuxCards());
    }
  }
  gpuCache = { at: Date.now(), list, names: smi.trim() ? null : list };
  return list;
}
const round1 = (n) => Math.round(n * 10) / 10;

// Graphics cards on Linux with memory of their own, from the kernel's
// drivers (amdgpu, xe): [{ name, vramGB, usedGB }].
export function linuxCards(root = '/sys/class/drm') {
  const out = [];
  let cards = [];
  try {
    cards = fs.readdirSync(root).filter((d) => /^card\d+$/.test(d));
  } catch {
    return out;
  }
  for (const card of cards) {
    const dev = path.join(root, card, 'device');
    const read = (f) => {
      try {
        return fs.readFileSync(path.join(dev, f), 'utf8').trim();
      } catch {
        return '';
      }
    };
    const total = Number(read('mem_info_vram_total')) || 0;
    if (total < 1024 ** 3) continue; // (none, or a few hundred MB carved out of the main memory)
    out.push({ name: read('product_name') || 'Graphics card', vramGB: round1(total / 1024 ** 3), usedGB: round1((Number(read('mem_info_vram_used')) || 0) / 1024 ** 3) });
  }
  return out;
}

// Windows' display adapters, read from their driver keys: [{ name, bytes }].
const ADAPTERS = 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}';
async function windowsAdapters() {
  const out = [];
  for (let i = 0; i < 8; i++) {
    const text = await run('reg', ['query', `${ADAPTERS}\\${String(i).padStart(4, '0')}`]);
    if (!text) break;
    const value = (name) => text.match(new RegExp(`^\\s*${name.replace(/\./g, '\\.')}\\s+REG_\\w+\\s+(.+)$`, 'mi'))?.[1].trim() || '';
    const name = value('DriverDesc');
    // the exact size (a 64-bit number); older drivers only have the 32-bit one
    const qw = value('HardwareInformation.qwMemorySize');
    const dw = value('HardwareInformation.MemorySize');
    let bytes = 0;
    if (/^0x[0-9a-f]+$/i.test(qw)) bytes = Number(BigInt(qw));
    else if (/^0x[0-9a-f]+$/i.test(dw)) bytes = Number(dw);
    else if (/^[0-9a-f]{8}$/i.test(dw)) bytes = Buffer.from(dw, 'hex').readUInt32LE(); // REG_BINARY, little-endian
    if (name) out.push({ name, bytes });
  }
  return out;
}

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
    // (windowsHide: Agent HQ runs in the background, and cmd would flash a window)
    spawn(cmd, args, { stdio: 'ignore', detached: true, windowsHide: true, ...opts })
      .on('error', () => console.log(`   Open ${url} in your browser.`))
      .unref();
  } catch {
    console.log(`   Open ${url} in your browser.`);
  }
}
