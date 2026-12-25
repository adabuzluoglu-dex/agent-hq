// The Agent HQ window (its console): the one window that stays open. Agent
// HQ itself runs without a window (started here if it isn't, and opened in
// the browser); what you type here goes to the chat with the local AI, and
// /commands do the rest. Agent HQ started here stops when this window is
// closed, so nothing keeps running unseen; /background keeps it running.
//
//   node scripts/console.js [--no-open] [--check]   (--check: check the local AI first)
//
// Without a keyboard (stdin isn't a terminal) it only starts Agent HQ (and
// checks), and Agent HQ keeps running.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { LOG, PORT, ROOT, logTail, openBrowser, running, start, stop, token, uninstall, url } from './launch.js';

const BASE = `http://127.0.0.1:${PORT}`;
const VERSION = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version || '';
  } catch {
    return '';
  }
})();
const color = process.stdout.isTTY && !process.env.NO_COLOR;
const dim = (s) => (color ? `\x1b[2m${s}\x1b[22m` : s);
const bold = (s) => (color ? `\x1b[1m${s}\x1b[22m` : s);
const gold = (s) => (color ? `\x1b[33m${s}\x1b[39m` : s);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(pathname, { method = 'GET', body } = {}) {
  const res = await fetch(BASE + pathname, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Access-Token': token() },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return data;
}

// The interface's words, for the keys the server answers with.
let words = null;
function say(key) {
  if (!words) {
    try {
      words = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'locales', 'en.json'), 'utf8'));
    } catch {
      words = {};
    }
  }
  return Object.hasOwn(words, key) ? words[key].replace(/\{\w+\}/g, '') : key;
}

const HELP = `
  ${bold('Type anything')}           to talk to the local AI (it answers here, as in the Chat)
  ${bold('/task <agent> <what>')}    give an agent a task, e.g. /task nova find the best planners
                         (--claude, --gemini or --local: who does it; --browser: in your Chrome)
  ${bold('/agents')}                 what every agent is doing
  ${bold('/status')}                 Agent HQ and the local AI
  ${bold('/new')}                    a new chat
  ${bold('/ai claude')}              chat with Claude instead (or gemini, brain1, local; a model after a colon:
                         /ai claude:claude-opus-5-5); it uses the same tools as in the Chat
  ${bold('/open')}                   open Agent HQ in the browser
  ${bold('/check')}                  check the local AI and fix what it can
  ${bold('/log')}                    the last lines of Agent HQ's log
  ${bold('/background')}             keep Agent HQ running without this window, and close it
  ${bold('/stop')}                   stop Agent HQ and close this window
  ${bold('/quit')}                   close this window (Agent HQ started here stops with it)
  ${bold('/uninstall')}              stop Agent HQ and take it out of Start with Windows, to delete its folder
`;

let rl = null;
let busy = false; // a reply is coming in
let chatId = '';
let chatAi = {}; // the next chat's AI: {} = the local AI, or { url: 'cloud' | 'brain1', model }
const replies = new Map(); // assistant message id -> what's printed of it
let waiting = null; // { messageId, resolve } while a reply comes in
const taskStatus = new Map(); // task id -> its last status
let agents = [];
let owned = false; // started here: it stops when this window closes
let restarting = 0; // when it said it starts again (the iPad setting)
let leaving = false; // stopping it from here: no "it has stopped" of its own

// Prints a line without breaking what's being typed at the prompt.
function note(text) {
  if (!rl || busy) return console.log(text);
  readline.clearLine(process.stdout, 0);
  readline.cursorTo(process.stdout, 0);
  console.log(text);
  rl.prompt(true);
}

const agentName = (id) => agents.find((a) => a.id === id)?.name || id;

// ---------- the live events ----------

async function follow() {
  for (;;) {
    try {
      const res = await fetch(`${BASE}/api/events`, { headers: { 'X-Access-Token': token() } });
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const name = /^event: (.+)$/m.exec(block)?.[1];
          const data = /^data: (.*)$/m.exec(block)?.[1];
          if (name && data) {
            try {
              onEvent(name, JSON.parse(data));
            } catch {
              // (one event that can't be read)
            }
          }
        }
      }
    } catch {
      // (Agent HQ went away for a moment)
    }
    // (starting again, for the iPad: it's back in a few seconds)
    for (let i = 0; i < 80 && Date.now() - restarting < 60_000 && !(await running()); i++) await sleep(750);
    if (leaving) return;
    if (!(await running())) {
      if (leaving) return;
      note(gold('\nAgent HQ has stopped. Start it again with Start Agent HQ.'));
      await sleep(2500);
      process.exit(0);
    }
    await sleep(1500);
  }
}

function onEvent(name, data) {
  if (name === 'closing') {
    if (data?.restart) {
      restarting = Date.now();
      note(dim('Agent HQ starts again (the iPad setting changed)…'));
    }
    return;
  }
  if (name === 'snapshot') {
    agents = data.agents || agents;
    for (const t of data.tasks || []) taskStatus.set(t.id, t.status);
    return;
  }
  if (name === 'task' && data?.id) {
    const before = taskStatus.get(data.id);
    taskStatus.set(data.id, data.status);
    if (before === data.status) return;
    const who = agentName(data.agentId);
    const text = String(data.title || data.prompt || '').replace(/\s+/g, ' ');
    const title = text.length > 90 ? `${text.slice(0, 89)}…` : text;
    if (data.status === 'done') note(`✅ ${bold(who)} finished: ${title}`);
    else if (data.status === 'failed') note(`⚠️  ${bold(who)} couldn't finish: ${title}${data.error ? dim(` (${say(data.error)})`) : ''}`);
    return;
  }
  if (name === 'agent' && data?.id) {
    const a = agents.find((x) => x.id === data.id);
    const was = a?.live?.status;
    if (a) a.live = { ...data };
    if (data.status === 'asking' && was !== 'asking') note(`❓ ${bold(agentName(data.id))} has a question: ${data.activity || ''} ${dim('(answer it in the browser: /open)')}`);
    return;
  }
  if (name === 'chat' && data?.chatId === chatId && data.message?.role === 'assistant') showReply(data.message);
}

// ---------- the chat ----------

// Prints what's new in the reply: its thinking (shortly), its answer as it's
// written, the commands it wants to run (asking you first) and what they said.
function showReply(m) {
  let seen = replies.get(m.id);
  if (!seen) replies.set(m.id, (seen = { parts: new Map(), asked: new Set() }));
  m.parts.forEach((p, i) => {
    const k = `${i}:${p.type}`;
    const had = seen.parts.get(k) || 0;
    if (p.type === 'thinking') {
      if (!had) {
        process.stdout.write(dim('💭 thinking…\n'));
        seen.parts.set(k, 1);
      }
    } else if (p.type === 'text') {
      const text = p.text || '';
      if (text.length > had) {
        process.stdout.write(text.slice(had));
        seen.parts.set(k, text.length);
      }
    } else if (p.type === 'tool') {
      if (!had) {
        process.stdout.write(`\n⌨️  ${p.why ? `${p.why}\n   ` : ''}${bold(`$ ${p.command || ''}`)}\n`);
        seen.parts.set(k, 1);
      }
      if (p.status === 'asking' && !seen.asked.has(p.id)) {
        seen.asked.add(p.id);
        askToRun(p);
      }
      if (['done', 'failed', 'denied', 'stopped'].includes(p.status) && had < 2) {
        const out = String(p.output || '').trim().split(/\r?\n/).slice(-15).join('\n');
        if (p.status === 'denied') process.stdout.write(dim('   (not run)\n'));
        else if (out) process.stdout.write(`${dim(out.replace(/^/gm, '   '))}\n`);
        seen.parts.set(k, 2);
      }
    } else if (p.type === 'web') {
      // (once it's done: a page's title is known then)
      if (!had && p.status !== 'running') {
        process.stdout.write(dim(`🌐 ${p.query ? `searched Local Web for “${p.query}”` : `read ${p.title || p.address || ''}`}\n`));
        seen.parts.set(k, 1);
      }
    }
  });
  if (['done', 'error', 'stopped'].includes(m.status) && waiting?.messageId === m.id) {
    if (m.status === 'error') process.stdout.write(`\n⚠️  ${say(m.error)}${m.detail ? dim(` (${m.detail})`) : ''}`);
    process.stdout.write('\n\n');
    const done = waiting.resolve;
    waiting = null;
    done();
  }
}

function askToRun(part) {
  const ask = () =>
    rl.question(gold('   Run it? [y]es / [a]lways in this chat / [n]o: '), async (answer) => {
      const a = answer.trim().toLowerCase();
      const decision = a.startsWith('y') ? 'allow' : a.startsWith('a') ? 'always' : a.startsWith('n') ? 'deny' : '';
      if (!decision) return ask();
      try {
        await api(`/api/chat/${chatId}/decide`, { method: 'POST', body: { toolId: part.id, decision } });
      } catch (err) {
        console.log(`⚠️  ${say(err.message)}`);
      }
    });
  ask();
}

// "/ai claude", "/ai gemini:gemini-3-flash", "/ai brain1", "/ai local": the chat's AI ({} = the local AI)
function aiChoice(want) {
  const m = String(want || '').trim().match(/^(claude|gemini|brain1|local)(?::(\S+))?$/i);
  if (!m) return null;
  const who = m[1].toLowerCase();
  if (who === 'local') return {};
  if (who === 'brain1') return { url: 'brain1', model: m[2] ? (/^(claude|gemini):/.test(m[2]) ? m[2] : `claude:${m[2]}`) : '' };
  return { url: 'cloud', model: `${who}:${m[2] || ''}` };
}

async function chat(text) {
  try {
    if (!chatId) chatId = (await api('/api/chat', { method: 'POST', body: chatAi })).id;
    const sent = await api(`/api/chat/${chatId}/send`, { method: 'POST', body: { text } });
    const reply = sent.messages?.at(-1);
    if (!reply) return;
    busy = true;
    console.log(dim(`✨ ${reply.model || ''}`));
    await new Promise((resolve) => {
      waiting = { messageId: reply.id, resolve };
      // (in case the reply finished before its first event came)
      setTimeout(async () => {
        if (waiting?.messageId !== reply.id) return;
        const now = await api(`/api/chat/${chatId}`).catch(() => null);
        const m = now?.messages?.find((x) => x.id === reply.id);
        if (m) showReply(m);
      }, 1500);
    });
  } catch (err) {
    console.log(`⚠️  ${say(err.message)}`);
  } finally {
    busy = false;
  }
}

// ---------- the commands ----------

async function refreshAgents() {
  try {
    agents = (await api('/api/state')).agents || agents;
  } catch {
    // (the last ones known)
  }
}

async function command(line) {
  const [cmd, ...rest] = line.slice(1).split(/\s+/);
  const arg = rest.join(' ').trim();
  switch (cmd.toLowerCase()) {
    case 'help':
    case '?':
      return console.log(HELP);
    case 'task': {
      // (--claude or --local: who does it; --browser: in the user's Chrome and accounts)
      const flags = new Set(arg.split(/\s+/).filter((w) => /^--(claude|gemini|local|browser)$/i.test(w)).map((w) => w.slice(2).toLowerCase()));
      const [who, ...what] = arg.split(/\s+/).filter((w) => !/^--(claude|gemini|local|browser)$/i.test(w));
      const prompt = what.join(' ').trim();
      await refreshAgents();
      const agent = agents.find((a) => a.id === who?.toLowerCase() || a.name.toLowerCase() === who?.toLowerCase());
      if (!agent || !prompt) return console.log(`Usage: /task <agent> <what to do> [--claude | --gemini | --local] [--browser]. The agents: ${agents.map((a) => a.name).join(', ')}`);
      const body = { prompt, ...(flags.has('claude') ? { brain: 'claude' } : flags.has('gemini') ? { brain: 'gemini' } : flags.has('local') ? { brain: 'local' } : {}), ...(flags.has('browser') ? { browser: true } : {}) };
      try {
        await api(`/api/agents/${agent.id}/tasks`, { method: 'POST', body });
        return console.log(`📝 Given to ${bold(agent.name)}${body.brain === 'claude' ? ' (✳️ Claude)' : body.brain === 'gemini' ? ' (✦ Gemini)' : ''}${body.browser ? ' (🧭 Chrome)' : ''}. You'll see here when it's done.`);
      } catch (err) {
        return console.log(`⚠️  ${say(err.message)}`);
      }
    }
    case 'agents': {
      await refreshAgents();
      for (const a of agents) {
        const s = a.live?.status || 'idle';
        console.log(`  ${a.emoji || '•'} ${bold(a.name.padEnd(7))} ${s === 'idle' ? dim('idle') : gold(s)}${a.live?.activity ? dim(`  ${a.live.activity}`) : ''}`);
      }
      return;
    }
    case 'status': {
      const now = await running();
      if (!now) return console.log('Agent HQ is not running.');
      const st = await api('/api/state').catch(() => null);
      const h = st?.host || {};
      const working = (st?.agents || []).filter((a) => a.live?.status && a.live.status !== 'idle').length;
      console.log(`  Agent HQ   ${url()}${now.lan ? ' (open to the devices on your Wi-Fi)' : ''}`);
      console.log(`  Local AI   ${h.app || 'Ollama'} · ${h.phase || '?'}${h.model ? ` · ${h.model}` : ''}`);
      console.log(`  Agents     ${working} working`);
      return;
    }
    case 'new':
      chatId = '';
      return console.log('A new chat: the next thing you type starts it.');
    case 'ai': {
      const want = String(arg || '').trim().toLowerCase();
      const pick = aiChoice(want);
      if (!pick) return console.log('Which AI? /ai claude, /ai gemini, /ai brain1 or /ai local (a model after a colon: /ai claude:claude-opus-5-5)');
      chatAi = pick;
      chatId = '';
      return console.log(`A new chat with ${pick.url === 'cloud' ? (pick.model.startsWith('gemini') ? 'Gemini' : 'Claude') : pick.url === 'brain1' ? 'Brain 1' : 'the local AI'}: the next thing you type starts it.`);
    }
    case 'open':
      openBrowser(url());
      return console.log(`Opening ${url()}`);
    case 'check':
      rl.pause();
      await new Promise((resolve) => spawn(process.execPath, [path.join(ROOT, 'scripts', 'doctor.js'), '--fix'], { cwd: ROOT, stdio: 'inherit', env: { ...process.env, PORT: String(PORT) } }).on('exit', resolve));
      rl.resume();
      return;
    case 'log':
      return console.log(dim(logTail(20) || `(nothing in ${LOG} yet)`));
    case 'background':
      try {
        await api('/api/console', { method: 'POST', body: { background: true } });
      } catch (err) {
        return console.log(`⚠️  ${say(err.message)}`);
      }
      owned = false;
      console.log('Agent HQ keeps running in the background. Stop it in Agent HQ (Settings › Stop Agent HQ); Start Agent HQ opens this window again.');
      await sleep(1500);
      process.exit(0);
      return;
    case 'stop':
      leaving = true;
      await stop();
      process.exit(0);
      return;
    case 'quit':
    case 'exit':
      await leave();
      return;
    case 'uninstall':
      leaving = true;
      process.exitCode = await uninstall();
      if (process.stdin.isTTY) await new Promise((r) => rl.question('\nPress Enter to close this window.', r));
      process.exit();
      return;
    default:
      return console.log(`Unknown command /${cmd}. /help lists them.`);
  }
}

// Leaving the window: Agent HQ started here stops with it (closing the
// window does the same, a moment later); one that ran already keeps running.
async function leave() {
  leaving = true;
  if (owned) {
    console.log('Stopping Agent HQ…');
    await stop();
  } else console.log('Agent HQ keeps running in the background. Start Agent HQ opens this window again.');
  process.exit(0);
}

// ---------- start ----------

async function main() {
  const open = !process.argv.includes('--no-open');
  const keyboard = Boolean(process.stdin.isTTY);
  const teal = (s) => (color ? `\x1b[96m${s}\x1b[39m` : s);
  console.log(`\n${gold('   ▄▀▀▄')}\n${gold(' ▄▀')} ${teal('▄▄')} ${gold('▀▄')}   ${bold('Agent HQ')}${VERSION ? ` ${VERSION}` : ''}\n${gold(' ▀▄')} ${teal('▀▀')} ${gold('▄▀')}   ${dim('your AI team')}\n${gold('   ▀▄▄▀')}\n`);
  if (await running()) {
    console.log(`Agent HQ is running: ${url()}`);
    if (open) openBrowser(url());
  } else {
    // (without a keyboard there's no window to close: it runs in the background)
    const code = await start({ open, owner: keyboard ? process.pid : 0 });
    if (code) {
      if (keyboard) await new Promise((r) => readline.createInterface({ input: process.stdin }).question('\nPress Enter to close.', r));
      process.exit(code);
    }
    owned = keyboard;
  }
  if (process.argv.includes('--check')) {
    console.log('');
    await new Promise((resolve) => spawn(process.execPath, [path.join(ROOT, 'scripts', 'doctor.js'), '--fix'], { cwd: ROOT, stdio: 'inherit', env: { ...process.env, PORT: String(PORT) } }).on('exit', resolve));
  }
  if (!keyboard) return;
  await refreshAgents();
  console.log(`\nThis window is Agent HQ's console. ${bold('Type to talk to the local AI')}, or /help for the commands.`);
  console.log(
    dim(
      owned
        ? 'Keep it open while you use Agent HQ: closing it stops Agent HQ (/background keeps it running without it).\n'
        : 'Agent HQ was running already, in the background: closing this window leaves it running (/stop stops it).\n',
    ),
  );
  rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: gold('agent-hq> ') });
  follow();
  rl.on('SIGINT', async () => {
    if (busy && chatId) {
      await api(`/api/chat/${chatId}/stop`, { method: 'POST', body: {} }).catch(() => {});
      return;
    }
    console.log('');
    await leave();
  });
  rl.prompt();
  for await (const raw of rl) {
    const line = raw.trim();
    if (line) {
      rl.pause();
      if (line.startsWith('/')) await command(line);
      else await chat(line);
      rl.resume();
    }
    rl.prompt();
  }
  await leave(); // (the keyboard closed: Ctrl+D)
}

await main();
