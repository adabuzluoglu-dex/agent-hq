import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { monitorEventLoopDelay } from 'node:perf_hooks';

// How the server is doing, for the Server page, `agent top` and /metrics:
// every 5 seconds the processor (all of it and each core), memory and swap,
// the disks, the network, the graphics cards (nvidia-smi), temperatures and
// Agent HQ's own process. The last hour is kept at 5 seconds, the last day
// at a minute.

const EVERY_MS = 5000;
const FINE = 720; // an hour at 5 s
const COARSE = 1440; // a day at 1 min

const read = (file) => {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
};
const run = (cmd, args, timeout = 4000) => new Promise((resolve) => {
  try {
    execFile(cmd, args, { timeout, windowsHide: true, maxBuffer: 1 << 20 }, (err, out) => resolve(err ? '' : String(out || '')));
  } catch {
    resolve('');
  }
});
const r1 = (n) => Math.round(n * 10) / 10;

export class Monitor {
  constructor({ dataDir, modelsDir = '', extra = () => ({}) }) {
    this.dataDir = dataDir;
    this.modelsDir = modelsDir;
    this.extra = extra; // live facts from Agent HQ (models in memory, tasks, devices)
    this.fine = [];
    this.coarse = [];
    this.minute = [];
    this.last = null;
    this.prevCpu = os.cpus();
    this.prevNet = netTotals();
    this.prevAt = Date.now();
    this.prevProc = process.cpuUsage();
    this.gpus = [];
    this.gpuAt = 0;
    this.gpuTool = null; // null: not looked for yet; '' none
    this.watchedAt = 0;
    this.loop = monitorEventLoopDelay({ resolution: 20 });
    this.loop.enable();
    this.startedAt = Date.now();
  }

  start() {
    this.sample();
    this.timer = setInterval(() => this.sample(), EVERY_MS);
    this.timer.unref?.();
  }
  stop() {
    clearInterval(this.timer);
  }

  // Someone looks (the Server page, `agent top`, /metrics): the graphics
  // cards are asked more often (every 10 s instead of every minute).
  watched() {
    this.watchedAt = Date.now();
  }

  sample() {
    const at = Date.now();
    const secs = Math.max(0.5, (at - this.prevAt) / 1000);
    // processor: the share of time not idle since the last sample, per core
    const cpus = os.cpus();
    const cores = cpus.map((c, i) => {
      const p = this.prevCpu[i]?.times || c.times;
      const busy = (c.times.user - p.user) + (c.times.nice - p.nice) + (c.times.sys - p.sys) + (c.times.irq - p.irq);
      const all = busy + (c.times.idle - p.idle);
      return all > 0 ? Math.round((busy / all) * 1000) / 10 : 0;
    });
    this.prevCpu = cpus;
    const cpu = cores.length ? r1(cores.reduce((a, b) => a + b, 0) / cores.length) : 0;
    // memory: what programs can still get (Linux says it exactly)
    const total = os.totalmem();
    const info = process.platform === 'linux' ? meminfo() : null;
    const available = info?.MemAvailable ?? os.freemem();
    const swapTotal = info?.SwapTotal || 0;
    const swapUsed = swapTotal ? swapTotal - (info.SwapFree || 0) : 0;
    // network: bytes a second in and out (Linux)
    const net = netTotals();
    const rx = net && this.prevNet ? Math.max(0, (net.rx - this.prevNet.rx) / secs) : null;
    const tx = net && this.prevNet ? Math.max(0, (net.tx - this.prevNet.tx) / secs) : null;
    this.prevNet = net;
    // Agent HQ itself
    const proc = process.cpuUsage(this.prevProc);
    this.prevProc = process.cpuUsage();
    const mem = process.memoryUsage();
    // (the histogram counts from one 20 ms tick to the next: what's beyond that is the lag)
    const lag = Math.max(0, this.loop.mean / 1e6 - 20);
    this.loop.reset();
    this.prevAt = at;

    const s = {
      at,
      cpu,
      cores,
      load: os.loadavg().map(r1),
      mem: { total, used: total - available, available, swapTotal, swapUsed },
      net: { rx: rx === null ? null : Math.round(rx), tx: tx === null ? null : Math.round(tx) },
      proc: { cpu: r1(((proc.user + proc.system) / 1e6 / secs) * 100), rss: mem.rss, heap: mem.heapUsed, lagMs: r1(Number.isFinite(lag) ? lag : 0) },
      gpus: this.gpus,
      temp: temperature(),
    };
    this.last = s;
    this.fine.push(point(s));
    if (this.fine.length > FINE) this.fine.shift();
    this.minute.push(point(s));
    if (at - (this.minute[0]?.at || at) >= 60_000) {
      this.coarse.push(average(this.minute));
      if (this.coarse.length > COARSE) this.coarse.shift();
      this.minute = [];
    }
    // the graphics cards: every 10 s while watched, every minute otherwise
    const gpuEvery = Date.now() - this.watchedAt < 10 * 60_000 ? 10_000 : 60_000;
    if (at - this.gpuAt >= gpuEvery) {
      this.gpuAt = at;
      this.readGpus().catch(() => {});
    }
    return s;
  }

  async readGpus() {
    if (this.gpuTool === '') return;
    const out = await run('nvidia-smi', ['--query-gpu=index,name,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw,power.limit', '--format=csv,noheader,nounits']);
    if (!out.trim()) {
      // (not there: looked for again in 10 minutes)
      this.gpuTool = '';
      setTimeout(() => { this.gpuTool = null; }, 10 * 60_000).unref?.();
      this.gpus = [];
      return;
    }
    this.gpuTool = 'nvidia-smi';
    this.gpus = out.trim().split(/\r?\n/).map((line) => {
      const [index, name, util, used, totalMb, temp, power, limit] = line.split(',').map((x) => x.trim());
      const num = (x) => (Number.isFinite(Number(x)) ? Number(x) : null);
      return { index: num(index), name, util: num(util), memUsed: num(used) * 1024 ** 2, memTotal: num(totalMb) * 1024 ** 2, temp: num(temp), power: num(power), powerLimit: num(limit) };
    });
  }

  disks() {
    const out = [];
    const seen = new Set();
    for (const [label, dir] of [['data', this.dataDir], ['models', this.modelsDir]]) {
      if (!dir) continue;
      try {
        const st = fs.statfsSync(dir);
        const key = `${st.blocks}:${st.bsize}:${st.bfree}`;
        if (seen.has(key)) {
          out.find((d) => d.key === key).labels.push(label);
          continue;
        }
        seen.add(key);
        out.push({ key, labels: [label], path: dir, total: st.blocks * st.bsize, free: st.bavail * st.bsize });
      } catch {
        // (not there yet)
      }
    }
    return out.map(({ key, ...d }) => d);
  }

  // The Server page and `agent top`: now, and a range of history.
  view(range = '1h') {
    this.watched();
    const cpus = os.cpus();
    return {
      now: this.last || this.sample(),
      series: range === '24h' ? this.coarse : this.fine,
      range,
      machine: {
        hostname: os.hostname(),
        os: `${osName()} ${os.release()}`,
        arch: process.arch,
        cpuModel: cpus[0]?.model?.replace(/\s+/g, ' ').trim() || '',
        cores: cpus.length,
        memTotal: os.totalmem(),
        uptime: os.uptime(),
      },
      process: { pid: process.pid, node: process.version, startedAt: this.startedAt, uptime: Math.round(process.uptime()), service: process.env.AGENT_HQ_SERVICE || '', launcher: Boolean(process.env.AGENT_HQ_LAUNCHER) },
      disks: this.disks(),
      ...this.extra(),
    };
  }

  // Prometheus' text format, for a monitoring system to collect.
  prometheus(more = {}) {
    this.watched();
    const s = this.last || this.sample();
    const lines = [];
    const metric = (name, help, type, values) => {
      lines.push(`# HELP ${name} ${help}`, `# TYPE ${name} ${type}`);
      for (const [labels, v] of values) if (v !== null && v !== undefined && Number.isFinite(Number(v))) lines.push(`${name}${labels ? `{${labels}}` : ''} ${Number(v)}`);
    };
    const q = (x) => String(x).replace(/["\\\n]/g, '_');
    metric('agenthq_up', 'Agent HQ answers.', 'gauge', [['', 1]]);
    metric('agenthq_uptime_seconds', 'Seconds since Agent HQ started.', 'gauge', [['', Math.round(process.uptime())]]);
    metric('agenthq_cpu_usage_percent', 'Processor use, all cores.', 'gauge', [['', s.cpu]]);
    metric('agenthq_cpu_core_usage_percent', 'Processor use per core.', 'gauge', s.cores.map((v, i) => [`core="${i}"`, v]));
    metric('agenthq_load_average', 'Load average.', 'gauge', [['period="1m"', s.load[0]], ['period="5m"', s.load[1]], ['period="15m"', s.load[2]]]);
    metric('agenthq_memory_bytes', 'Memory.', 'gauge', [['kind="total"', s.mem.total], ['kind="used"', s.mem.used], ['kind="available"', s.mem.available], ['kind="swap_total"', s.mem.swapTotal], ['kind="swap_used"', s.mem.swapUsed]]);
    metric('agenthq_network_bytes_per_second', 'Network traffic.', 'gauge', [['direction="rx"', s.net.rx], ['direction="tx"', s.net.tx]]);
    metric('agenthq_disk_bytes', 'Disk space.', 'gauge', this.disks().flatMap((d) => [[`disk="${q(d.labels.join('+'))}",kind="total"`, d.total], [`disk="${q(d.labels.join('+'))}",kind="free"`, d.free]]));
    metric('agenthq_gpu_utilization_percent', 'Graphics card use.', 'gauge', s.gpus.map((g) => [`gpu="${g.index}",name="${q(g.name)}"`, g.util]));
    metric('agenthq_gpu_memory_bytes', 'Graphics card memory.', 'gauge', s.gpus.flatMap((g) => [[`gpu="${g.index}",kind="used"`, g.memUsed], [`gpu="${g.index}",kind="total"`, g.memTotal]]));
    metric('agenthq_gpu_temperature_celsius', 'Graphics card temperature.', 'gauge', s.gpus.map((g) => [`gpu="${g.index}"`, g.temp]));
    metric('agenthq_temperature_celsius', 'The hottest sensor.', 'gauge', [['', s.temp]]);
    metric('agenthq_process_resident_bytes', 'Agent HQ\'s memory.', 'gauge', [['', s.proc.rss]]);
    metric('agenthq_event_loop_lag_milliseconds', 'How late Agent HQ\'s work runs.', 'gauge', [['', s.proc.lagMs]]);
    for (const [name, m] of Object.entries(more)) metric(`agenthq_${name}`, m.help, m.type || 'gauge', m.values);
    return `${lines.join('\n')}\n`;
  }
}

// Only what the charts need, per sample.
function point(s) {
  return {
    at: s.at,
    cpu: s.cpu,
    mem: s.mem.used,
    rx: s.net.rx,
    tx: s.net.tx,
    gpu: s.gpus.length ? Math.round(s.gpus.reduce((n, g) => n + (g.util || 0), 0) / s.gpus.length) : null,
    gpuMem: s.gpus.length ? s.gpus.reduce((n, g) => n + (g.memUsed || 0), 0) : null,
    load: s.load[0],
  };
}
function average(points) {
  const avg = (k) => {
    const v = points.map((p) => p[k]).filter((x) => x !== null && x !== undefined);
    return v.length ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 10) / 10 : null;
  };
  return { at: points[points.length - 1].at, cpu: avg('cpu'), mem: avg('mem'), rx: avg('rx'), tx: avg('tx'), gpu: avg('gpu'), gpuMem: avg('gpuMem'), load: avg('load') };
}

function meminfo() {
  const out = {};
  for (const line of read('/proc/meminfo').split('\n')) {
    const m = /^(\w+):\s+(\d+)\s*kB/.exec(line);
    if (m) out[m[1]] = Number(m[2]) * 1024;
  }
  return Object.keys(out).length ? out : null;
}

// All interfaces but the loopback (Linux).
function netTotals() {
  const text = read('/proc/net/dev');
  if (!text) return null;
  let rx = 0;
  let tx = 0;
  for (const line of text.split('\n').slice(2)) {
    const [name, rest] = line.split(':');
    if (!rest || name.trim() === 'lo') continue;
    const f = rest.trim().split(/\s+/).map(Number);
    rx += f[0] || 0;
    tx += f[8] || 0;
  }
  return { rx, tx };
}

// The hottest temperature sensor in °C (Linux), or null.
function temperature() {
  if (process.platform !== 'linux') return null;
  let max = null;
  try {
    for (const zone of fs.readdirSync('/sys/class/thermal')) {
      if (!zone.startsWith('thermal_zone')) continue;
      const v = Number(read(path.join('/sys/class/thermal', zone, 'temp')));
      if (v > 0 && v < 150_000) max = Math.max(max ?? 0, v / 1000);
    }
  } catch {
    // (none)
  }
  return max === null ? null : r1(max);
}

function osName() {
  if (process.platform === 'linux') {
    const pretty = /^PRETTY_NAME="?([^"\n]+)"?/m.exec(read('/etc/os-release'))?.[1];
    return pretty || 'Linux';
  }
  return { darwin: 'macOS', win32: 'Windows' }[process.platform] || process.platform;
}

// The last lines of a log file (at most the last 512 KB of it).
export function tailFile(file, lines = 200) {
  try {
    const size = fs.statSync(file).size;
    const from = Math.max(0, size - 512 * 1024);
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(size - from);
    fs.readSync(fd, buf, 0, buf.length, from);
    fs.closeSync(fd);
    const all = buf.toString('utf8').split(/\r?\n/);
    if (from > 0) all.shift(); // (a cut line)
    if (all[all.length - 1] === '') all.pop();
    return { lines: all.slice(-lines), size, at: fs.statSync(file).mtimeMs };
  } catch {
    return { lines: [], size: 0, at: 0 };
  }
}
