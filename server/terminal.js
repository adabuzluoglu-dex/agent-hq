// The terminal: commands run on this PC, in PowerShell on Windows and bash
// elsewhere. Used by the Terminal page (the user types the commands) and by
// the chat (the local AI asks to run one, and the user allows it first).
//
// Each command runs in a shell of its own, started in the folder the last
// one ended in: a "cd" carries over, as in a real terminal, because the
// shell prints where it ended (and how) after the command, behind a marker
// that is taken out of what is shown. There is no keyboard input: a program
// that waits for an answer gets "end of input" and stops, instead of hanging.
//
// Only the PC itself may use it: requests from other devices (the iPad
// mode) are refused by the server (index.js), whatever their access token.

import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { killTree } from './local.js';

const WIN = process.platform === 'win32';
const MARK = '\x1e'; // (a "record separator": never in ordinary output)
const MAX_COMMAND = 16_000; // characters
const MAX_KEEP = 2_000_000; // characters of output kept from one command
const RUNS = new Map(); // id -> { child, stop() }
const MAX_RUNS = 6;

export const shell = () => (WIN ? 'PowerShell' : fs.existsSync('/bin/bash') ? 'bash' : 'sh');
export const homeDir = () => os.homedir();

// A folder to run in: the one given when it exists, else the home folder.
export function startFolder(dir) {
  try {
    if (dir && path.isAbsolute(dir) && fs.statSync(dir).isDirectory()) return path.resolve(dir);
  } catch {
    // gone, or not reachable
  }
  return os.homedir();
}

// Colours and cursor moves out (a program that colours its output anyway).
// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;
export const stripAnsi = (s) => s.replace(ANSI, '');

// Text as a terminal would show it: "\r" goes back to the start of the line
// (progress bars), so only what was written last on each line remains.
export function screenText(raw) {
  return raw
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => (line.includes('\r') ? line.split('\r').filter(Boolean).pop() || '' : line))
    .join('\n');
}

// Windows PowerShell, started with a script file, sometimes writes its
// errors as serialized objects ("#< CLIXML"): their text is what's shown.
export function plainClixml(s) {
  if (!s.includes('#< CLIXML')) return s;
  return s.replace(/#< CLIXML\r?\n?(<Objs[\s\S]*?<\/Objs>)/g, (m, xml) => {
    const parts = [...xml.matchAll(/<S S="(?:Error|Warning|Information|Verbose|Debug)">([\s\S]*?)<\/S>/g)].map((x) => x[1]);
    return parts
      .join('')
      .replace(/_x000D_/g, '')
      .replace(/_x000A_/g, '\n')
      .replace(/_x([0-9A-F]{4})_/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&amp;/g, '&');
  });
}

// The script that runs `command`, then prints the marker: how it ended and where.
function script(command) {
  if (WIN) {
    return [
      '$ProgressPreference = "SilentlyContinue"',
      'try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; $OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}',
      command,
      '$__hqOk = $?',
      '$__hqCode = if ($__hqOk) { 0 } elseif ($LASTEXITCODE) { $LASTEXITCODE } else { 1 }',
      `[Console]::Out.Write([string][char]0x1e + "HQ:" + $__hqCode + ":" + (Get-Location).ProviderPath + [string][char]0x1e)`,
      '',
    ].join('\r\n');
  }
  return `${command}\n__hq_s=$?; printf '\\036HQ:%s:%s\\036' "$__hq_s" "$PWD"\n`;
}

// Some commands are worth a second look even where the chat may run
// commands without asking: deleting many files, formatting, shutting down.
const RISKY = [
  /\brm\s+(-[a-z]*[rf][a-z]*\s+)+/i,
  /\b(remove-item|ri|del|erase|rd|rmdir)\b[^|;&]*(-recurse|\/s\b)/i,
  /\b(format|format-volume|diskpart|mkfs(\.\w+)?|fdisk|parted|clear-disk|initialize-disk)\b/i,
  /\b(shutdown|restart-computer|stop-computer|reboot|poweroff|halt)\b/i,
  /\breg(\.exe)?\s+delete\b|\bremove-itemproperty\b/i,
  /\bdd\s+[^|;&]*\bof=/i,
  /\b(cipher\s+\/w|vssadmin\s+delete|bcdedit|takeown|icacls[^|;&]*\/(grant|reset))/i,
  /:\(\)\s*\{\s*:\|:&\s*\};:/, // a fork bomb
  /\b(curl|wget|iwr|invoke-webrequest|irm|invoke-restmethod)\b[^|]*\|\s*(sh|bash|iex|invoke-expression)\b/i,
  /\bset-executionpolicy\b|\bsudo\b|\brunas\b/i,
];
export const risky = (command) => RISKY.some((re) => re.test(String(command || '')));

// Output up to a marker that may be coming (or has come), and the marker
// part held back: [shown, held]. A marker sign inside ordinary output (very
// rare) is shown like the rest.
const PREFIX = `${MARK}HQ:`;
export function splitMarker(s) {
  for (let from = 0; ; ) {
    const at = s.indexOf(MARK, from);
    if (at < 0) return [s, ''];
    const rest = s.slice(at);
    const close = rest.indexOf(MARK, 1);
    if (PREFIX.startsWith(rest) || (rest.startsWith(PREFIX) && rest.length < 4096 && (close < 0 || close === rest.length - 1))) return [s.slice(0, at), rest];
    from = at + 1;
  }
}

// Runs one command. onData(text) as output comes (colours taken out).
// Resolves { output, exitCode, cwd, ms, timedOut, stopped, truncated }.
export function runCommand(command, { cwd, timeoutMs = 0, onData = null, id = crypto.randomUUID().slice(0, 12) } = {}) {
  const text = String(command || '').replace(/\r\n/g, '\n').trim();
  if (!text) return Promise.reject(new Error('term.empty'));
  if (text.length > MAX_COMMAND) return Promise.reject(new Error('term.tooLong'));
  if (RUNS.size >= MAX_RUNS) return Promise.reject(new Error('term.busy'));
  const dir = startFolder(cwd);
  const started = Date.now();
  let file = '';
  let child;
  const env = { ...process.env, NO_COLOR: '1', TERM: 'dumb', PAGER: 'cat', GIT_PAGER: 'cat', PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' };
  try {
    if (WIN) {
      // (a script file, not -Command: no length limit and no quoting to get
      // wrong; with a byte order mark, or Windows PowerShell reads it wrongly)
      file = path.join(os.tmpdir(), `agent-hq-${id}.ps1`);
      fs.writeFileSync(file, `﻿${script(text)}`, 'utf8');
      child = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    } else {
      child = spawn(shell() === 'bash' ? '/bin/bash' : '/bin/sh', ['-c', script(text)], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    }
  } catch (err) {
    if (file) fs.rm(file, { force: true }, () => {});
    return Promise.reject(err);
  }
  return new Promise((resolve) => {
    let output = '';
    let truncated = false;
    let held = ''; // what came after a marker sign: the marker, or (rarely) output
    let timedOut = false;
    let stopped = false;
    const keep = (s) => {
      if (!s) return;
      if (output.length < MAX_KEEP) output += s.slice(0, MAX_KEEP - output.length);
      if (output.length >= MAX_KEEP && s) truncated = true;
      onData?.(s);
    };
    const outDecoder = new TextDecoder('utf-8');
    const errDecoder = new TextDecoder('utf-8');
    child.stdout.on('data', (buf) => {
      const [show, hold] = splitMarker(held + stripAnsi(outDecoder.decode(buf, { stream: true })));
      held = hold;
      keep(show);
    });
    child.stderr.on('data', (buf) => keep(plainClixml(stripAnsi(errDecoder.decode(buf, { stream: true })))));
    const timer = timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          stop();
        }, timeoutMs)
      : null;
    const stop = () => {
      if (child.exitCode !== null || child.killed) return;
      if (WIN) killTree(child.pid);
      else {
        try {
          process.kill(-child.pid, 'SIGTERM');
        } catch {
          child.kill('SIGTERM');
        }
        setTimeout(() => {
          try {
            process.kill(-child.pid, 'SIGKILL');
          } catch {
            // ended already
          }
        }, 2000).unref();
      }
    };
    RUNS.set(id, {
      stop: () => {
        stopped = true;
        stop();
      },
    });
    let done = false;
    const finish = (code) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      RUNS.delete(id);
      if (file) fs.rm(file, { force: true }, () => {});
      held += outDecoder.decode();
      const m = held.match(new RegExp(`^${MARK}HQ:(-?\\d+):(.*)${MARK}$`, 's'));
      if (!m && held) keep(held); // (a stray sign, and the command ended before any marker)
      const where = m ? startFolder(m[2].trim()) : dir;
      resolve({
        id,
        output,
        exitCode: m ? Number(m[1]) : code ?? (stopped || timedOut ? 130 : 1),
        cwd: where,
        ms: Date.now() - started,
        timedOut,
        stopped,
        truncated,
      });
    };
    child.on('error', (err) => {
      keep(`${err.message}\n`);
      finish(127);
    });
    child.on('close', (code) => finish(code));
  });
}

export function stopRun(id) {
  const run = RUNS.get(id);
  if (!run) return false;
  run.stop();
  return true;
}

export const running = () => RUNS.size;

// Commands that help to look after the local AI, for the Terminal page.
export function quickCommands() {
  if (WIN) {
    return [
      { label: 'ollama list', command: 'ollama list' },
      { label: 'ollama ps', command: 'ollama ps' },
      { label: 'nvidia-smi', command: 'nvidia-smi' },
      { label: 'GPU', command: 'Get-CimInstance Win32_VideoController | Select-Object Name, AdapterRAM, DriverVersion | Format-List' },
      { label: 'RAM', command: 'Get-CimInstance Win32_OperatingSystem | Select-Object @{n="Free GB";e={[math]::Round($_.FreePhysicalMemory/1MB,1)}}, @{n="Total GB";e={[math]::Round($_.TotalVisibleMemorySize/1MB,1)}} | Format-List' },
      { label: 'Disk', command: 'Get-PSDrive -PSProvider FileSystem | Select-Object Name, @{n="Free GB";e={[math]::Round($_.Free/1GB,1)}}, @{n="Used GB";e={[math]::Round($_.Used/1GB,1)}}' },
      { label: 'OLLAMA_*', command: 'Get-ChildItem Env: | Where-Object Name -like "OLLAMA*"' },
      { label: 'Ports', command: 'Get-NetTCPConnection -State Listen -LocalAddress 127.0.0.1,0.0.0.0,::1 -ErrorAction SilentlyContinue | Sort-Object LocalPort | Select-Object LocalAddress, LocalPort, OwningProcess -First 40' },
    ];
  }
  return [
    { label: 'ollama list', command: 'ollama list' },
    { label: 'ollama ps', command: 'ollama ps' },
    { label: 'nvidia-smi', command: 'nvidia-smi' },
    { label: 'RAM', command: 'free -h 2>/dev/null || vm_stat' },
    { label: 'Disk', command: 'df -h' },
    { label: 'OLLAMA_*', command: 'env | grep -i ^ollama || echo "(none)"' },
    { label: 'Ports', command: 'ss -ltn 2>/dev/null || lsof -nP -iTCP -sTCP:LISTEN' },
  ];
}
