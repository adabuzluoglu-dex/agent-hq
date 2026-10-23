import os from 'node:os';
import fs from 'node:fs';
import { spawn } from 'node:child_process';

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
