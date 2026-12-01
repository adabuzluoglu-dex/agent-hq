import { spawn, execFile } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

// The user's own programs (.bat, .cmd, .exe, .ps1 on Windows) that an agent
// may run with the run_app tool. Only the user can add one, in the agent's
// Apps tab; the agent picks which app, its arguments and its input.
//
// The app gets its input three ways, so it can use whichever suits it:
//   - arguments (%1 %2 … in a .bat file)
//   - standard input (set /p in a .bat file)
//   - environment: AGENT_INPUT (the input text), AGENT_INPUT_FILE (a file
//     holding it), AGENT_NAME, AGENT_ID and AGENT_WORKSPACE (a folder whose
//     files show up in the agent's Files tab)
// It runs in its own folder; what it prints is the agent's result.

const WINDOWS = process.platform === 'win32';
export const APP_EXTENSIONS = WINDOWS ? ['.bat', '.cmd', '.exe', '.ps1'] : ['', '.sh', '.py', '.js', '.mjs'];
const MAX_APPS = 10;
const MAX_ARGS = 20;
const MAX_ARG_CHARS = 2000;
const MAX_INPUT_CHARS = 200_000;
const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;
const MAX_RESULT_CHARS = 20_000;
export const DEFAULT_TIMEOUT_MINUTES = 10;

// Command shells and script hosts would let an agent run anything at all.
const BLOCKED = /^(cmd|command|powershell|powershell_ise|pwsh|wscript|cscript|mshta|rundll32|regsvr32|wsl|bash|sh|zsh|dash|fish|ksh|conhost|explorer|python\d*(\.\d+)?|pythonw|py|node|deno|bun|ruby|perl|php|osascript)(\.exe)?$/i;

// cmd.exe treats these specially even inside quotes (%VAR%, !VAR!, the quote
// itself), so they never reach a .bat/.cmd file as arguments.
const CMD_UNSAFE = /["%!^&|<>\r\n\0]/;
const CONTROL = /[\r\n\0]/;

const appError = (key, vars) => Object.assign(new Error(key), { vars });

function kindOf(file) {
  const ext = path.extname(file).toLowerCase();
  if (WINDOWS && (ext === '.bat' || ext === '.cmd')) return 'cmd';
  if (WINDOWS && ext === '.ps1') return 'ps1';
  return 'direct';
}

// File Explorer's "Copy as path" wraps the path in quotes.
function cleanPath(raw) {
  return String(raw || '').trim().replace(/^"(.*)"$/, '$1').trim();
}

function inside(child, parent) {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

export function checkAppPath(raw, dataDir) {
  const file = cleanPath(raw);
  if (!file) throw appError('apps.err.noPath');
  if (!path.isAbsolute(file)) throw appError('apps.err.notAbsolute');
  const ext = path.extname(file).toLowerCase();
  if (!WINDOWS && (ext === '.bat' || ext === '.cmd' || ext === '.exe')) throw appError('apps.err.windowsOnly');
  if (WINDOWS && !APP_EXTENSIONS.includes(ext)) throw appError('apps.err.type', { types: APP_EXTENSIONS.join(' ') });
  if (BLOCKED.test(path.basename(file))) throw appError('apps.err.shell');
  if (WINDOWS && /["%]/.test(file)) throw appError('apps.err.chars');
  // An agent can write files in the data folder, so an app there could be
  // rewritten by the agent itself.
  if (inside(path.resolve(file), path.resolve(dataDir))) throw appError('apps.err.dataDir');
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    throw appError('apps.err.missing', { path: file });
  }
  if (!stat.isFile()) throw appError('apps.err.missing', { path: file });
  if (!WINDOWS && kindOf(file) === 'direct') {
    try {
      fs.accessSync(file, fs.constants.X_OK);
    } catch {
      throw appError('apps.err.notExecutable');
    }
  }
  return file;
}

// Validates the list from the Apps tab. Throws an error whose message is a
// translation key (and .vars), naming the app that's wrong.
export function normalizeApps(list, dataDir) {
  if (!Array.isArray(list)) throw appError('apps.err.list');
  if (list.length > MAX_APPS) throw appError('apps.err.tooMany', { max: MAX_APPS });
  const names = new Set();
  return list.map((raw) => {
    const name = String(raw?.name || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!name) throw appError('apps.err.noName');
    if (names.has(name.toLowerCase())) throw appError('apps.err.sameName', { name });
    names.add(name.toLowerCase());
    try {
      return {
        name,
        path: checkAppPath(raw.path, dataDir),
        description: String(raw.description || '').trim().slice(0, 1500),
        timeoutMinutes: Math.min(120, Math.max(1, Math.round(Number(raw.timeoutMinutes) || DEFAULT_TIMEOUT_MINUTES))),
      };
    } catch (err) {
      err.vars = { ...err.vars, name };
      throw err;
    }
  });
}

function checkArgs(app, args) {
  if (args === undefined || args === null) return [];
  if (!Array.isArray(args)) throw new Error('"args" must be a list of strings');
  if (args.length > MAX_ARGS) throw new Error(`At most ${MAX_ARGS} arguments`);
  const unsafe = kindOf(app.path) === 'cmd' ? CMD_UNSAFE : CONTROL;
  return args.map((value) => {
    const arg = String(value ?? '');
    if (arg.length > MAX_ARG_CHARS) throw new Error(`An argument is longer than ${MAX_ARG_CHARS} characters; send long text as "input" instead`);
    if (unsafe.test(arg)) {
      throw new Error(`Argument ${JSON.stringify(arg.slice(0, 60))} contains characters that can't be passed safely (${kindOf(app.path) === 'cmd' ? '" % ! ^ & | < > or a line break' : 'a line break'}). Send text like this as "input" instead: the app gets it on standard input and in AGENT_INPUT / AGENT_INPUT_FILE.`);
    }
    return arg;
  });
}

function command(app, args) {
  const kind = kindOf(app.path);
  if (kind === 'cmd') {
    // cmd /s strips the outer quotes and runs the rest as written; every
    // part is quoted and can't contain a quote or %.
    const line = [app.path, ...args].map((p) => `"${p}"`).join(' ');
    return { file: process.env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c', `"${line}"`], verbatim: true };
  }
  if (kind === 'ps1') {
    return { file: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned', '-File', app.path, ...args], verbatim: false };
  }
  return { file: app.path, args, verbatim: false };
}

// The apps running now: Agent HQ stops them when it closes (a task's run
// stops with its task too; a "Test" in the Apps tab has nothing else to stop it).
const RUNNING = new Set();

export function stopAllApps() {
  for (const child of RUNNING) killTree(child);
  return RUNNING.size;
}

export const appsRunning = () => RUNNING.size;

function killTree(child) {
  if (!child.pid) return;
  if (WINDOWS) execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], () => {});
  else {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      child.kill('SIGKILL');
    }
  }
}

// Programs print UTF-8, or the Windows code page for older ones.
function decode(buf) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder(WINDOWS ? 'windows-1254' : 'latin1').decode(buf);
  }
}

function clip(text) {
  if (text.length <= MAX_RESULT_CHARS) return { text, clipped: false };
  const head = Math.floor(MAX_RESULT_CHARS * 0.4);
  return { text: `${text.slice(0, head)}\n\n[… ${text.length - MAX_RESULT_CHARS} characters left out …]\n\n${text.slice(-(MAX_RESULT_CHARS - head))}`, clipped: true };
}

// Runs an app and resolves with what it printed; never rejects for a
// non-zero exit code (that's part of the result).
export async function runApp(app, { args, input = '', signal, env = {}, dataDir }) {
  checkAppPath(app.path, dataDir); // it may have been moved or deleted since it was added
  const argv = checkArgs(app, args);
  const text = String(input ?? '').slice(0, MAX_INPUT_CHARS);
  const inputFile = path.join(os.tmpdir(), `agenthq-input-${crypto.randomBytes(6).toString('hex')}.txt`);
  await fsp.writeFile(inputFile, text);
  if (env.AGENT_WORKSPACE) await fsp.mkdir(env.AGENT_WORKSPACE, { recursive: true });
  const { file, args: spawnArgs, verbatim } = command(app, argv);
  const started = Date.now();
  const timeoutMs = (app.timeoutMinutes || DEFAULT_TIMEOUT_MINUTES) * 60_000;
  try {
    return await new Promise((resolve, reject) => {
      const child = spawn(file, spawnArgs, {
        cwd: path.dirname(app.path),
        env: { ...process.env, ...env, AGENT_INPUT: text.slice(0, 8000), AGENT_INPUT_FILE: inputFile },
        windowsVerbatimArguments: verbatim,
        windowsHide: true,
        detached: !WINDOWS, // its own process group, so it can be stopped with everything it started
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      RUNNING.add(child);
      const chunks = [];
      let size = 0;
      let timedOut = false;
      const collect = (chunk) => {
        if (size >= MAX_OUTPUT_BYTES) return;
        chunks.push(chunk);
        size += chunk.length;
      };
      child.stdout.on('data', collect);
      child.stderr.on('data', collect);
      child.stdin.on('error', () => {}); // the app may exit without reading its input
      child.stdin.end(text);
      const timer = setTimeout(() => {
        timedOut = true;
        killTree(child);
      }, timeoutMs);
      const onAbort = () => killTree(child);
      signal?.addEventListener('abort', onAbort, { once: true });
      child.on('error', (err) => {
        RUNNING.delete(child);
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        reject(err);
      });
      child.on('close', (code) => {
        RUNNING.delete(child);
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        const { text: output, clipped } = clip(decode(Buffer.concat(chunks)).trim());
        resolve({ exitCode: code, output, clipped, timedOut, seconds: (Date.now() - started) / 1000 });
      });
    });
  } finally {
    fsp.rm(inputFile, { force: true }).catch(() => {});
  }
}

export function describeRun(app, run) {
  const how = run.timedOut
    ? `was stopped after ${app.timeoutMinutes} minutes (time limit)`
    : `finished with exit code ${run.exitCode ?? '?'}`;
  return `App "${app.name}" ${how} in ${run.seconds.toFixed(1)} s.\n\nOutput:\n${run.output || '(it printed nothing)'}`;
}
