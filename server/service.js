import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { selfRun } from './selfrun.js';

// Agent HQ as a service of the operating system: it starts when the server
// starts (before anyone signs in), and again by itself if it ever stops
// with an error.
//
//   Linux   systemd: a system service (/etc/systemd/system) when run as root,
//           otherwise a user service (~/.config/systemd/user) with "linger",
//           so that it runs without anyone signed in
//   macOS   launchd: a LaunchAgent (~/Library/LaunchAgents)
//   Windows Start with Windows (🔌 Connections): a shortcut in the Startup folder
//
// Stopping Agent HQ on purpose (Settings › Stop Agent HQ, `agent stop`)
// keeps it stopped until the next start of the server.

const NAME = 'agent-hq';
const LABEL = 'com.agenthq.server';

const run = (cmd, args, timeout = 15_000) => new Promise((resolve) => {
  try {
    execFile(cmd, args, { timeout, windowsHide: true }, (err, stdout, stderr) => resolve({ ok: !err, out: String(stdout || '').trim(), err: String(stderr || err?.message || '').trim() }));
  } catch (err) {
    resolve({ ok: false, out: '', err: err.message });
  }
});

const isRoot = () => typeof process.getuid === 'function' && process.getuid() === 0;

export function servicePlan({ root, dataDir, port }) {
  const [node, [entry, ...more]] = selfRun(root, 'server');
  const folder = process.env.APPIMAGE ? os.homedir() : root; // (an AppImage's own folder is gone when it stops)
  const log = path.join(dataDir, 'agent-hq.log');
  if (process.platform === 'linux') {
    const system = isRoot();
    const file = system ? `/etc/systemd/system/${NAME}.service` : path.join(os.homedir(), '.config', 'systemd', 'user', `${NAME}.service`);
    const q = (s) => (/[\s"\\]/.test(s) ? `"${s.replace(/(["\\])/g, '\\$1')}"` : s);
    const text = `# Agent HQ: made by "agent service install" (agent service remove takes it away)
[Unit]
Description=Agent HQ (local AI host and agents)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=${q(folder)}
ExecStart=${[node, entry, ...more].map(q).join(' ')}
Environment=DATA_DIR=${q(dataDir)}
Environment=PORT=${port}
Environment=AGENT_HQ_SERVICE=systemd
Environment=AGENT_HQ_LAUNCHER=1
StandardOutput=append:${log}
StandardError=append:${log}
Restart=on-failure
RestartSec=5
TimeoutStopSec=20
LimitNOFILE=65535

[Install]
WantedBy=${system ? 'multi-user.target' : 'default.target'}
`;
    return { kind: 'systemd', scope: system ? 'system' : 'user', file, text, name: NAME };
  }
  if (process.platform === 'darwin') {
    const file = path.join(os.homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`);
    const x = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const text = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key><array><string>${x(node)}</string><string>${x(entry)}</string></array>
  <key>WorkingDirectory</key><string>${x(root)}</string>
  <key>EnvironmentVariables</key><dict>
    <key>DATA_DIR</key><string>${x(dataDir)}</string>
    <key>PORT</key><string>${port}</string>
    <key>AGENT_HQ_SERVICE</key><string>launchd</string>
    <key>AGENT_HQ_LAUNCHER</key><string>1</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>StandardOutPath</key><string>${x(log)}</string>
  <key>StandardErrorPath</key><string>${x(log)}</string>
</dict>
</plist>
`;
    return { kind: 'launchd', scope: 'user', file, text, name: LABEL };
  }
  return { kind: 'windows', scope: 'user', file: '', text: '', name: 'Start with Windows' };
}

const systemctl = (plan, ...args) => run('systemctl', plan.scope === 'user' ? ['--user', ...args] : args);

export async function serviceStatus(opts) {
  const plan = servicePlan(opts);
  const installed = plan.file ? fs.existsSync(plan.file) : false;
  let active = null;
  let enabled = null;
  if (plan.kind === 'systemd' && installed) {
    active = (await systemctl(plan, 'is-active', plan.name)).out === 'active';
    enabled = (await systemctl(plan, 'is-enabled', plan.name)).out === 'enabled';
  }
  if (plan.kind === 'launchd' && installed) {
    const r = await run('launchctl', ['list', LABEL]);
    active = r.ok && /"PID"\s*=/.test(r.out);
    enabled = r.ok;
  }
  let linger = null;
  if (plan.kind === 'systemd' && plan.scope === 'user') linger = fs.existsSync(`/var/lib/systemd/linger/${os.userInfo().username}`);
  return { kind: plan.kind, scope: plan.scope, file: plan.file, installed, active, enabled, linger, running: process.env.AGENT_HQ_SERVICE || '', text: plan.text };
}

// Puts the service in place and turns it on. { ok, steps: [{ step, ok, detail }] }.
// start: false writes it for the next start of the server only (when this
// Agent HQ runs already: two on one port would not do).
export async function installService(opts, { start = false } = {}) {
  const plan = servicePlan(opts);
  const steps = [];
  const step = (name, r) => {
    steps.push({ step: name, ok: r.ok, detail: (r.err || r.out || '').slice(0, 400) });
    return r.ok;
  };
  if (plan.kind === 'windows') return { ok: false, kind: plan.kind, steps: [{ step: 'windows', ok: false, detail: 'service.windows' }] };
  try {
    fs.mkdirSync(path.dirname(plan.file), { recursive: true });
    fs.writeFileSync(plan.file, plan.text, { mode: 0o644 });
    step('write', { ok: true, out: plan.file });
  } catch (err) {
    step('write', { ok: false, err: err.message });
    return { ok: false, kind: plan.kind, file: plan.file, steps };
  }
  if (plan.kind === 'systemd') {
    if (!step('reload', await systemctl(plan, 'daemon-reload'))) return { ok: false, kind: plan.kind, file: plan.file, steps };
    step('enable', await systemctl(plan, 'enable', plan.name));
    if (plan.scope === 'user') step('linger', await run('loginctl', ['enable-linger', os.userInfo().username]));
    if (start) step('start', await systemctl(plan, 'start', plan.name));
  }
  if (plan.kind === 'launchd') {
    const uid = typeof process.getuid === 'function' ? process.getuid() : 501;
    if (start) step('load', await run('launchctl', ['bootstrap', `gui/${uid}`, plan.file]));
    else step('enable', await run('launchctl', ['enable', `gui/${uid}/${LABEL}`]));
  }
  return { ok: steps.every((s) => s.ok || s.step === 'linger'), kind: plan.kind, scope: plan.scope, file: plan.file, steps };
}

export async function removeService(opts) {
  const plan = servicePlan(opts);
  const steps = [];
  if (plan.kind === 'systemd') {
    steps.push({ step: 'disable', ...(await systemctl(plan, 'disable', plan.name)) });
  }
  if (plan.kind === 'launchd') {
    const uid = typeof process.getuid === 'function' ? process.getuid() : 501;
    steps.push({ step: 'unload', ...(await run('launchctl', ['bootout', `gui/${uid}/${LABEL}`])) });
  }
  let removed = false;
  if (plan.file && fs.existsSync(plan.file)) {
    const text = fs.readFileSync(plan.file, 'utf8');
    // (only our own file)
    if (/Agent HQ|com\.agenthq\.server/.test(text)) {
      fs.rmSync(plan.file, { force: true });
      removed = true;
    }
  }
  if (plan.kind === 'systemd') await systemctl(plan, 'daemon-reload');
  return { ok: removed || !plan.file, removed, kind: plan.kind, file: plan.file, steps: steps.map((s) => ({ step: s.step, ok: s.ok, detail: (s.err || s.out || '').slice(0, 300) })) };
}

// ---------- the network: addresses, Tailscale ----------

// Every address of this server, with what kind of network it's on.
export function addresses() {
  const out = [];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if (a.internal) continue;
      const ip = a.address.split('%')[0];
      if (a.family === 'IPv6' && /^fe80/i.test(ip)) continue;
      let kind = 'lan';
      if (/^tailscale|^utun/i.test(name) && inRange(ip, ['100.64.0.0/10', 'fd7a:115c:a1e0::/48'])) kind = 'tailscale';
      else if (inRange(ip, ['100.64.0.0/10', 'fd7a:115c:a1e0::/48'])) kind = 'tailscale';
      else if (/^(docker|br-|veth|virbr|vboxnet|vmnet|cni|flannel|podman)/i.test(name)) kind = 'virtual';
      else if (/^(tun|tap|wg|ppp|zt)/i.test(name)) kind = 'vpn';
      else if (!inRange(ip, ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', 'fc00::/7', '169.254.0.0/16'])) kind = 'public';
      out.push({ name, address: ip, family: a.family === 'IPv6' || a.family === 6 ? 6 : 4, kind });
    }
  }
  const order = { tailscale: 0, lan: 1, public: 2, vpn: 3, virtual: 4 };
  return out.sort((x, y) => order[x.kind] - order[y.kind] || x.family - y.family);
}

function inRange(ip, ranges) {
  const v = net.isIP(ip);
  if (!v) return false;
  const list = new net.BlockList();
  for (const r of ranges) {
    const [a, p] = r.split('/');
    if (net.isIP(a) === v) list.addSubnet(a, Number(p), v === 4 ? 'ipv4' : 'ipv6');
  }
  return list.check(ip, v === 4 ? 'ipv4' : 'ipv6');
}

// Tailscale: a private network between your devices, from anywhere, with no
// port to open. Is it here, and what is this server called on it?
let tsCache = { at: 0, info: null };
export async function tailscale() {
  if (Date.now() - tsCache.at < 60_000 && tsCache.info) return tsCache.info;
  const bins = process.platform === 'win32'
    ? ['tailscale', 'C:\\Program Files\\Tailscale\\tailscale.exe']
    : process.platform === 'darwin' ? ['tailscale', '/Applications/Tailscale.app/Contents/MacOS/Tailscale'] : ['tailscale'];
  let info = { installed: false, running: false, name: '', ips: [], tailnet: '' };
  for (const bin of bins) {
    const r = await run(bin, ['status', '--json'], 4000);
    if (!r.ok && !r.out) continue;
    info.installed = true;
    try {
      const j = JSON.parse(r.out);
      info.running = j.BackendState === 'Running';
      info.name = String(j.Self?.DNSName || '').replace(/\.$/, '');
      info.ips = Array.isArray(j.Self?.TailscaleIPs) ? j.Self.TailscaleIPs : [];
      info.tailnet = j.CurrentTailnet?.Name || j.MagicDNSSuffix || '';
    } catch {
      // an older version, or it's stopped
    }
    break;
  }
  if (!info.installed && addresses().some((a) => a.kind === 'tailscale')) info = { ...info, installed: true, running: true, ips: addresses().filter((a) => a.kind === 'tailscale').map((a) => a.address) };
  tsCache = { at: Date.now(), info };
  return info;
}
