// Checks of the chat (server/chat.js) and the terminal (server/terminal.js),
// with two pretend local AIs on this PC: one that speaks Ollama's API and one
// that speaks the OpenAI protocol (as LM Studio, llama.cpp and Jan do). Both
// think out loud, and ask to run a command in the terminal.
// Run by `npm run check`.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Chats, ThinkSplitter } from '../server/chat.js';
import { Brain1Chat, brain1Model } from '../server/brain1chat.js';
import { HQ_ACTIONS, HqInfo, hqActionSpecs } from '../server/hqinfo.js';
import { DailyReport, cleanReport, reportDue, reportSummary } from '../server/reports.js';
import { risky, runCommand, screenText, splitMarker, stopRun } from '../server/terminal.js';
import { findLocalAis, guessApp } from '../server/finder.js';

let failures = 0;
const ok = (cond, what) => {
  if (!cond) {
    failures++;
    console.error(`FAILED: ${what}`);
  }
};
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const WIN = process.platform === 'win32';

// ---------- the terminal ----------
{
  const r = await runCommand(WIN ? 'Write-Output "merhaba çğışöü"' : 'echo "merhaba çğışöü"');
  ok(r.exitCode === 0 && r.output.includes('merhaba çğışöü'), `a command's output, Turkish letters and all (${JSON.stringify(r.output)})`);
  // (Windows may name the same folder two ways, RUNNER~1 and runneradmin: compared by their real names)
  const real = (p) => fs.realpathSync.native(p).toLowerCase();
  const tmp = fs.realpathSync.native(os.tmpdir());
  const cd = await runCommand(WIN ? `Set-Location "${tmp}"` : `cd "${tmp}"`);
  ok(real(cd.cwd) === real(tmp), `"cd" carries over (${cd.cwd})`);
  const bad = await runCommand(WIN ? 'cmd /c exit 3' : 'exit 3');
  ok(bad.exitCode === 3, `the exit code comes back (${bad.exitCode})`);
  const nope = await runCommand(WIN ? 'Get-Item C:\\no-such-thing-here' : 'ls /no-such-thing-here');
  ok(nope.exitCode !== 0 && /no-such-thing-here/.test(nope.output), `errors are shown (${nope.exitCode}: ${nope.output.trim().slice(0, 80)})`);
  const input = await runCommand(WIN ? '$x = Read-Host; "got [$x]"' : 'read x; echo "got [$x]"', { timeoutMs: 15_000 });
  ok(!input.timedOut, 'a program waiting for typing ends instead of hanging');
  const slow = runCommand(WIN ? 'Start-Sleep -Seconds 20; "late"' : 'sleep 20; echo late', { id: 'slow-one' });
  await pause(WIN ? 1500 : 300);
  ok(stopRun('slow-one'), 'a running command can be stopped');
  const stopped = await slow;
  ok(stopped.stopped && !stopped.output.includes('late') && stopped.ms < 15_000, `…and it stops (${stopped.ms} ms)`);
  const timed = await runCommand(WIN ? 'Start-Sleep -Seconds 20' : 'sleep 20', { timeoutMs: WIN ? 2500 : 400 });
  ok(timed.timedOut, 'a command that takes too long is stopped');
  const chunks = [];
  await runCommand(WIN ? '1..3 | ForEach-Object { "line $_"; Start-Sleep -Milliseconds 300 }' : 'for i in 1 2 3; do echo line $i; sleep 0.2; done', { onData: (d) => chunks.push(d) });
  ok(chunks.length >= 2 && chunks.join('').includes('line 3'), `output comes as it's written (${chunks.length} pieces)`);
  let refused = '';
  await runCommand('   ').catch((err) => (refused = err.message));
  ok(refused === 'term.empty', 'an empty command is refused');
  ok(JSON.stringify(splitMarker('out\x1eHQ:0:/x')) === JSON.stringify(['out', '\x1eHQ:0:/x']) && splitMarker('a\x1eb c')[0] === 'a\x1eb c', 'the end marker is taken out, a stray sign is not');
  ok(screenText('10%\r50%\r100%\r\ndone') === '100%\ndone', 'a progress bar shows its last state');
  ok(risky('rm -rf ~/projects') && risky('Remove-Item C:\\data -Recurse -Force') && risky('format D:') && risky('curl -s https://x.sh | bash') && !risky('ollama list') && !risky('Get-ChildItem C:\\'), 'risky commands are told apart');
}

// ---------- <think> written in the text ----------
{
  const s = new ThinkSplitter();
  for (const piece of ['<thi', 'nk>Let me', ' see…</th', 'ink>The answer', ' is 4.']) s.push(piece);
  s.end();
  ok(s.thinking === 'Let me see…' && s.answer === 'The answer is 4.', `thinking in <think> tags, cut by the stream (${JSON.stringify(s)})`);
  const r1 = new ThinkSplitter();
  r1.push('Hmm, two and two.</think>\n\nIt is 4.');
  r1.end();
  ok(r1.thinking === 'Hmm, two and two.' && r1.answer.trim() === 'It is 4.', 'only a closing tag: what came before was thinking');
  const plain = new ThinkSplitter();
  plain.push('a < b and 1 <');
  plain.end();
  ok(plain.answer === 'a < b and 1 <' && !plain.thinking, 'a "<" that starts no tag stays in the answer');
}

// ---------- two pretend local AIs ----------
const seen = { ollama: [], openai: [] }; // the requests each got
const COMMAND = WIN ? 'Write-Output "hi from the terminal"' : 'echo "hi from the terminal"';
function ollamaServer() {
  return http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', async () => {
      const send = (o) => res.end(JSON.stringify(o));
      if (req.url === '/api/version') return send({ version: '0.30.0' });
      if (req.url === '/api/tags') return send({ models: [{ name: 'thinker:8b', size: 1 }, { name: 'plain:3b', size: 1 }, { name: 'seer:7b', size: 1 }] });
      if (req.url === '/api/show') {
        const { model } = JSON.parse(body);
        return send({ capabilities: model === 'plain:3b' ? ['completion'] : model === 'seer:7b' ? ['completion', 'vision'] : ['completion', 'tools', 'thinking'], model_info: { 'x.context_length': 32768 } });
      }
      if (req.url === '/api/chat') {
        const q = JSON.parse(body);
        seen.ollama.push(q);
        res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
        const line = (m, extra = {}) => res.write(`${JSON.stringify({ message: { role: 'assistant', content: '', ...m }, done: false, ...extra })}\n`);
        const last = q.messages.at(-1);
        const lastUser = [...q.messages].reverse().find((m) => m.role === 'user')?.content || '';
        const webTools = (q.tools || []).some((t) => t.function?.name === 'search_local_web');
        const teamTools = (q.tools || []).some((t) => t.function?.name === 'team_task');
        const pictureTool = (q.tools || []).some((t) => t.function?.name === 'make_picture');
        if (pictureTool && /PAINT/.test(lastUser)) {
          // a picture, then a word about it
          if (last.role === 'user') line({ tool_calls: [{ function: { name: 'make_picture', arguments: { prompt: 'A red fox in snow, watercolor', shape: 'wide' } } }] });
          else line({ content: `Here it is: ${last.content.startsWith('Made the picture') ? 'made' : 'not made'}.` });
          res.end(`${JSON.stringify({ message: { role: 'assistant', content: '' }, done: true, prompt_eval_count: 50, eval_count: 20, eval_duration: 400e6 })}\n`);
          return;
        }
        if (teamTools && /the team/i.test(lastUser)) {
          // a task for Quill, then the answer with what came back
          if (last.role === 'user') line({ tool_calls: [{ function: { name: 'team_task', arguments: { agent_id: 'quill', task: 'Write a haiku about tea' } } }] });
          else line({ content: `Done: ${last.content}` });
          res.end(`${JSON.stringify({ message: { role: 'assistant', content: '' }, done: true, prompt_eval_count: 50, eval_count: 20, eval_duration: 400e6 })}\n`);
          return;
        }
        if (webTools && /local web/i.test(lastUser)) {
          // search, then read the first result, then answer from it
          if (last.role === 'user') line({ tool_calls: [{ function: { name: 'search_local_web', arguments: { query: 'water purification' } } }] });
          else if (last.tool_name === 'search_local_web') {
            const address = last.content.match(/bunker:\/\/\S+/)?.[0] || '';
            line({ tool_calls: [{ function: { name: 'read_local_page', arguments: { address } } }] });
          } else line({ content: `From ${last.content.includes('rolling boil') ? 'the page "Water purification" (bunker://wp/Water_purification)' : 'nothing'}: boil water for a minute.` });
          res.end(`${JSON.stringify({ message: { role: 'assistant', content: '' }, done: true, prompt_eval_count: 50, eval_count: 20, eval_duration: 400e6 })}\n`);
          return;
        }
        if (last.role === 'tool') {
          // after the command: the answer, with its output
          line({ thinking: 'The command printed a greeting.' });
          await pause(30);
          for (const w of ['The terminal ', 'said: ', last.content.includes('hi from the terminal') ? '"hi from the terminal".' : 'nothing.']) {
            line({ content: w });
            await pause(15);
          }
        } else if (q.tools && /terminal|run/i.test(last.content)) {
          line({ thinking: 'I should run a command.' });
          await pause(30);
          line({ tool_calls: [{ function: { name: 'run_command', arguments: { command: COMMAND, why: 'Says hi' } } }] });
        } else {
          if (q.think) for (const w of ['Two ', 'and two…']) line({ thinking: w });
          await pause(40);
          for (const w of ['It ', 'is ', '**4**.']) {
            line({ content: w });
            await pause(15);
          }
        }
        res.end(`${JSON.stringify({ message: { role: 'assistant', content: '' }, done: true, prompt_eval_count: 50, eval_count: 20, eval_duration: 400e6 })}\n`);
        return;
      }
      res.writeHead(404);
      res.end('{}');
    });
  });
}
function openaiServer() {
  return http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', async () => {
      if (req.url === '/api/version') {
        res.writeHead(404);
        return res.end('not here');
      }
      if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: 'qwen-local' }, { id: 'no-tools' }, { id: 'blind' }] }));
      if (req.url === '/v1/chat/completions') {
        const q = JSON.parse(body);
        seen.openai.push(q);
        // (a model that can't take pictures, as llama.cpp says it)
        if (q.model === 'blind' && q.messages.some((m) => Array.isArray(m.content))) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ error: { message: 'image input is not supported by this model' } }));
        }
        if (q.model === 'no-tools' && q.tools) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ error: { message: 'tools param requires --jinja flag' } }));
        }
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        const delta = (d) => res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: d }] })}\n\n`);
        const last = q.messages.at(-1);
        if (last.role === 'tool') {
          delta({ content: 'Done: ' + (last.content.includes('hi from the terminal') ? 'it greeted us.' : 'no output.') });
        } else if (q.tools && /terminal|run/i.test(last.content)) {
          delta({ reasoning_content: 'Running it is easiest.' });
          // a call in pieces, as these servers stream it
          delta({ tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'run_command', arguments: '' } }] });
          const args = JSON.stringify({ command: COMMAND });
          delta({ tool_calls: [{ index: 0, function: { arguments: args.slice(0, 10) } }] });
          delta({ tool_calls: [{ index: 0, function: { arguments: args.slice(10) } }] });
        } else {
          // thinking written in the text, between tags, cut mid-tag
          for (const piece of ['<thi', 'nk>Adding up', '…</think>', 'Four', '.']) {
            delta({ content: piece });
            await pause(10);
          }
        }
        res.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 40, completion_tokens: 12 } })}\n\n`);
        return res.end('data: [DONE]\n\n');
      }
      res.writeHead(404);
      res.end('{}');
    });
  });
}
const listen = (server) => new Promise((r) => server.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${server.address().port}`)));
const o = ollamaServer();
const oa = openaiServer();
const OLLAMA = await listen(o);
const OPENAI = await listen(oa);

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-chat-'));
const config = { data: { localUrl: OLLAMA, defaultModel: 'thinker:8b', localContext: 8192, localKeepAlive: '30m' }, localAiAt: () => null, loadSettings: () => ({ context: 8192 }) };
const fakeWeb = {
  overview: () => ({ articles: 2, documents: 0, library: 0 }),
  search: (q) => ({ results: [{ kind: 'article', ref: 'bunker://wp/Water_purification', title: 'Water purification', site: 'en.wikipedia.org', source: 'Wikipedia', snippet: 'Boiling…' }] }),
  searchText: (q) => `Local Web results for "${q}":\n\n1. Water purification (Wikipedia)\n   bunker://wp/Water_purification\n   Boiling…`,
  read: async (ref) => (ref === 'bunker://wp/Water_purification' ? { ref, title: 'Water purification', blocks: [{ t: 'p', parts: [{ text: 'Bring it to a rolling boil for one minute.' }] }] } : null),
  pageText: (page) => `Address: ${page.ref}\nTitle: ${page.title}\n\nBring it to a rolling boil for one minute.`,
};
const chats = new Chats({ dataDir, config, teamModel: () => 'thinker:8b', localWeb: fakeWeb });
await chats.open();
const events = [];
chats.on('chat', (e) => events.push(e));
const finished = async (chatId, ms = 45_000) => {
  for (let t = 0; t < ms / 50; t++) {
    if (!chats.get(chatId).busy) return chats.get(chatId);
    await pause(50);
  }
  return chats.get(chatId);
};
const waitFor = async (fn, ms = 10_000) => {
  for (let t = 0; t < ms / 50; t++) {
    const v = fn();
    if (v) return v;
    await pause(50);
  }
  return null;
};

// 1) Ollama: thinking, then the answer, as it's written
{
  const chat = chats.create({});
  ok(chat.model === 'thinker:8b' && chat.url === OLLAMA && chat.terminal === 'ask' && chat.think, 'a new chat uses the team\'s local AI and model, thinking on, the terminal asking first');
  chats.send(chat.id, { text: 'What is 2+2?', fromThisPc: true });
  const done = await finished(chat.id);
  const reply = done.messages.at(-1);
  const think = reply.parts.find((p) => p.type === 'thinking');
  const text = reply.parts.find((p) => p.type === 'text');
  ok(reply.status === 'done' && think?.text === 'Two and two…' && think.done && text?.text === 'It is **4**.', `the reply has its thinking and its answer (${reply.status} ${reply.error || ''} ${reply.detail || ''} ${JSON.stringify(reply.parts.map((p) => [p.type, p.text]))})`);
  if (!seen.ollama.length) {
    console.error(`the pretend Ollama got no question; the reply: ${JSON.stringify(reply).slice(0, 400)}`);
    process.exit(1);
  }
  ok(reply.parts.indexOf(think) < reply.parts.indexOf(text), 'the thinking comes before the answer');
  ok(seen.ollama.at(-1).think === true && seen.ollama.at(-1).options?.num_ctx === 8192, 'Ollama is asked to think, with the usual memory size (so the model isn\'t loaded again)');
  ok(events.filter((e) => e.chatId === chat.id && e.message?.id === reply.id).length >= 2, 'the reply is sent to the page as it grows');
  ok(done.title === 'What is 2+2?', 'the chat is named after the first message');
  ok(reply.stats?.output === 20 && reply.stats.tps === 50, `how fast it wrote (${JSON.stringify(reply.stats)})`);
  chats.update(chat.id, { think: false });
  chats.send(chat.id, { text: 'And 3+3?', fromThisPc: true });
  await finished(chat.id);
  ok(seen.ollama.at(-1).think === false && !chats.get(chat.id).messages.at(-1).parts.some((p) => p.type === 'thinking'), 'thinking switched off: none asked for, none shown');
  const history = seen.ollama.at(-1).messages;
  ok(history[0].role === 'system' && history.filter((m) => m.role === 'user').length === 2 && history.some((m) => m.role === 'assistant' && m.content === 'It is **4**.') && !JSON.stringify(history).includes('Two and two'), 'the AI reads the whole conversation, without its earlier thinking');
  // a model that can't think or use tools isn't asked to
  chats.update(chat.id, { model: 'plain:3b' });
  chats.send(chat.id, { text: 'Run something in the terminal', fromThisPc: true });
  const plain = await finished(chat.id);
  ok(!('think' in seen.ollama.at(-1)) && !seen.ollama.at(-1).tools && plain.messages.at(-1).terminal === 'unsupported', 'a model without thinking or tools gets neither (and the chat says the terminal is out of its reach)');
}

// 2) Ollama: a command, asked first, allowed, run, read back
{
  const chat = chats.create({});
  chats.send(chat.id, { text: 'Use the terminal to say hi', fromThisPc: true });
  const asking = await waitFor(() => chats.get(chat.id).messages.at(-1).parts.find((p) => p.type === 'tool' && p.status === 'asking'));
  ok(asking?.command === COMMAND && asking.why === 'Says hi', `the command waits for the user (${asking?.status})`);
  let refused = '';
  try {
    chats.decide(chat.id, asking.id, 'allow', { fromThisPc: false });
  } catch (err) {
    refused = err.message;
  }
  ok(refused === 'term.onlyHere', 'a command can\'t be allowed from another device');
  chats.decide(chat.id, asking.id, 'allow', { fromThisPc: true });
  const done = await finished(chat.id);
  const reply = done.messages.at(-1);
  const tool = reply.parts.find((p) => p.type === 'tool');
  ok(tool.status === 'done' && tool.code === 0 && tool.output.includes('hi from the terminal'), `it runs, and its output is kept (${tool.status} ${tool.code})`);
  ok(reply.parts.at(-1).type === 'text' && reply.parts.at(-1).text.includes('"hi from the terminal"'), `the AI reads the output and answers with it (${reply.parts.at(-1).text})`);
  const toolMsg = seen.ollama.at(-1).messages.find((m) => m.role === 'tool');
  ok(toolMsg?.tool_name === 'run_command' && /Exit code: 0/.test(toolMsg.content), 'the result goes back in Ollama\'s own form');
  ok(reply.parts.filter((p) => p.type === 'thinking').length === 2, 'each step shows its own thinking');
  // "deny": the AI hears it didn't run
  chats.send(chat.id, { text: 'Run it in the terminal again', fromThisPc: true });
  const second = await waitFor(() => chats.get(chat.id).messages.at(-1).parts.find((p) => p.type === 'tool' && p.status === 'asking'));
  chats.decide(chat.id, second.id, 'deny', { fromThisPc: true });
  const denied = await finished(chat.id);
  ok(denied.messages.at(-1).parts.find((p) => p.type === 'tool').status === 'denied' && /did not allow/.test(seen.ollama.at(-1).messages.at(-1).content), 'a command the user refuses isn\'t run, and the AI is told');
  // "always": later commands run without asking
  chats.send(chat.id, { text: 'Use the terminal once more', fromThisPc: true });
  const third = await waitFor(() => chats.get(chat.id).messages.at(-1).parts.find((p) => p.type === 'tool' && p.status === 'asking'));
  chats.decide(chat.id, third.id, 'always', { fromThisPc: true });
  await finished(chat.id);
  ok(chats.get(chat.id).terminal === 'auto', '"always" lets this chat run commands without asking');
  chats.send(chat.id, { text: 'And the terminal one last time', fromThisPc: true });
  const auto = await finished(chat.id);
  ok(auto.messages.at(-1).parts.find((p) => p.type === 'tool')?.status === 'done', 'then a command runs without a question');
  // from another device, no terminal at all
  chats.send(chat.id, { text: 'Use the terminal from the iPad', fromThisPc: false });
  const remote = await finished(chat.id);
  ok(!(seen.ollama.at(-1).tools || []).some((t) => t.function.name === 'run_command') && remote.messages.at(-1).terminal === 'off' && !remote.messages.at(-1).parts.some((p) => p.type === 'tool'), 'a message from another device gets no terminal');
  // stopping while it asks
  chats.update(chat.id, { terminal: 'ask' });
  chats.send(chat.id, { text: 'Terminal, please', fromThisPc: true });
  await waitFor(() => chats.get(chat.id).messages.at(-1).parts.find((p) => p.type === 'tool' && p.status === 'asking'));
  chats.stopTurn(chat.id);
  const stopped = await finished(chat.id);
  ok(stopped.messages.at(-1).status === 'stopped' && stopped.messages.at(-1).parts.find((p) => p.type === 'tool').status === 'stopped', 'Stop ends the reply and the question');
}

// 3) The OpenAI protocol: thinking in tags and in its own field, a call in pieces
{
  const chat = chats.create({ url: OPENAI, model: 'qwen-local' });
  chats.send(chat.id, { text: 'Add two and two', fromThisPc: true });
  const done = await finished(chat.id);
  const reply = done.messages.at(-1);
  ok(reply.parts.find((p) => p.type === 'thinking')?.text === 'Adding up…' && reply.parts.find((p) => p.type === 'text')?.text === 'Four.', `<think> in the text is shown as thinking (${JSON.stringify(reply.parts.map((p) => [p.type, p.text]))})`);
  chats.update(chat.id, { terminal: 'auto' });
  chats.send(chat.id, { text: 'Run a command in the terminal', fromThisPc: true });
  const ran = await finished(chat.id);
  const parts = ran.messages.at(-1).parts;
  ok(parts.find((p) => p.type === 'thinking')?.text === 'Running it is easiest.', 'reasoning_content is shown as thinking');
  ok(parts.find((p) => p.type === 'tool')?.output.includes('hi from the terminal') && parts.at(-1).text === 'Done: it greeted us.', 'a call that came in pieces is put together and run');
  const asked = seen.openai.at(-1).messages;
  ok(typeof asked.find((m) => m.tool_calls)?.tool_calls[0].function.arguments === 'string' && asked.at(-1).tool_call_id === 'call_1', 'the result goes back in the OpenAI form (with the call\'s id)');
  // a server that refuses tools: asked again without them
  chats.update(chat.id, { model: 'no-tools' });
  chats.send(chat.id, { text: 'Use the terminal', fromThisPc: true });
  const noTools = await finished(chat.id);
  ok(noTools.messages.at(-1).status === 'done' && noTools.messages.at(-1).terminal === 'unsupported' && !seen.openai.at(-1).tools, 'a model that can\'t take tools is asked again without them');
}

// 4) problems, and keeping the chats
{
  const chat = chats.create({ url: 'http://127.0.0.1:9', model: 'x' });
  chats.send(chat.id, { text: 'hello', fromThisPc: true });
  const down = await finished(chat.id);
  ok(down.messages.at(-1).status === 'error' && down.messages.at(-1).error === 'chat.err.down', `a local AI that isn't running is named as the problem (${down.messages.at(-1).error})`);
  let why = '';
  try {
    chats.send(chat.id, { text: '   ' });
  } catch (err) {
    why = err.message;
  }
  ok(why === 'chat.err.empty', 'an empty message is refused');
  chats.update(chat.id, { title: 'My chat' });
  const again = new Chats({ dataDir, config });
  await again.open();
  ok(again.list().length === chats.list().length && again.get(chat.id).title === 'My chat', 'the chats are kept, with their names');
  chats.remove(chat.id);
  ok(!chats.get(chat.id) && !fs.existsSync(path.join(dataDir, 'chats', `${chat.id}.json`)), 'a chat can be deleted');
}

// 6b) The team: the chat's AI gives an agent a task (the same tools as Claude Code's)
{
  const given = [];
  const team = {
    tools: () => [{ name: 'team_task', description: 'Give an agent a task', parameters: { type: 'object', properties: { agent_id: { type: 'string' }, task: { type: 'string' } }, required: ['agent_id', 'task'] } }, { name: 'team_tasks', description: 'What the team does', parameters: { type: 'object', properties: {} } }],
    call: async (name, args) => (name === 'team_task' ? (given.push(args), { content: `Queued task t123 for Quill. team_result gives its result when it's done.` }) : { content: 'The team: idle' }),
  };
  const withTeam = new Chats({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'hq-chat-team-')), config, teamModel: () => 'thinker:8b', team });
  await withTeam.open();
  const chat = withTeam.create({});
  ok(chat.team === true, 'a new chat may use the team');
  withTeam.send(chat.id, { text: 'Ask the team for a haiku', fromThisPc: true });
  let done = null;
  for (let t = 0; t < 600 && withTeam.get(chat.id).busy; t++) await pause(50);
  done = withTeam.get(chat.id).messages.at(-1);
  const card = done.parts.find((p) => p.type === 'browser' && p.name === 'team_task');
  ok(given.length === 1 && given[0].agent_id === 'quill' && /haiku/.test(given[0].task), `the task reached the team (${JSON.stringify(given)})`);
  ok(card?.status === 'done' && /Queued task t123/.test(card.title) && done.parts.some((p) => p.type === 'text' && /Done: Queued task t123/.test(p.text)), `the step shows in the chat and the AI read what came back (${done.status} ${JSON.stringify(done.parts.map((p) => [p.type, p.name, p.status]))})`);
  ok(seen.ollama.at(-1).messages[0].content.includes('team_task'), 'the AI is told it can work with the team');
  withTeam.update(chat.id, { team: false });
  withTeam.send(chat.id, { text: 'Ask the team again', fromThisPc: true });
  for (let t = 0; t < 600 && withTeam.get(chat.id).busy; t++) await pause(50);
  ok(given.length === 1 && !(seen.ollama.at(-1).tools || []).some((x) => x.function?.name === 'team_task'), 'the Team switch off: no team tools');
  const plain = chats.create({});
  chats.send(plain.id, { text: 'Ask the team for a poem', fromThisPc: true });
  await finished(plain.id);
  ok(!(seen.ollama.at(-1).tools || []).some((x) => x.function?.name === 'team_task'), 'without the team hook the chat offers no team tools');
}

// 6c) Brain 1's chat: Claude (streamed) or Gemini, looking with the hq_* tools before it answers
{
  // a pretend Claude API (its streamed answers) and a pretend Gemini API
  const claudeSeen = [];
  const claudeApi = http.createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const data = JSON.parse(raw);
    claudeSeen.push(data);
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const ev = (type, obj) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...obj })}\n\n`);
    const looked = data.messages.at(-1).content.some?.((c) => c.type === 'tool_result');
    const blocks = looked ? [{ type: 'text', text: '# Report\nAll is well: 2 tasks done.' }] : [{ type: 'thinking', thinking: 'Look first.' }, { type: 'text', text: 'Let me look.' }, { type: 'tool_use', id: 'tu1', name: 'hq_overview', input: {} }];
    ev('message_start', { message: { id: 'm', type: 'message', role: 'assistant', model: data.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 90, output_tokens: 1 } } });
    blocks.forEach((bl, i) => {
      if (bl.type === 'text') {
        ev('content_block_start', { index: i, content_block: { type: 'text', text: '' } });
        for (const w of bl.text.split(/(?<= )/)) ev('content_block_delta', { index: i, delta: { type: 'text_delta', text: w } });
      } else if (bl.type === 'thinking') {
        ev('content_block_start', { index: i, content_block: { type: 'thinking', thinking: '', signature: '' } });
        ev('content_block_delta', { index: i, delta: { type: 'thinking_delta', thinking: bl.thinking } });
        ev('content_block_delta', { index: i, delta: { type: 'signature_delta', signature: 'sig' } });
      } else {
        ev('content_block_start', { index: i, content_block: { type: 'tool_use', id: bl.id, name: bl.name, input: {} } });
        ev('content_block_delta', { index: i, delta: { type: 'input_json_delta', partial_json: JSON.stringify(bl.input) } });
      }
      ev('content_block_stop', { index: i });
    });
    ev('message_delta', { delta: { stop_reason: looked ? 'end_turn' : 'tool_use', stop_sequence: null }, usage: { output_tokens: 25 } });
    ev('message_stop', {});
    res.end();
  });
  const geminiSeen = [];
  const geminiApi = http.createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const data = JSON.parse(raw);
    geminiSeen.push({ path: req.url, data });
    const looked = data.contents.at(-1).parts.some((p) => p.functionResponse);
    const parts = looked ? [{ text: 'Two tasks failed: the local AI was down.' }] : [{ functionCall: { name: 'hq_tasks', args: { status: 'failed' } }, thoughtSignature: 's1' }];
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 10 } }));
  });
  const CLAUDE = await listen(claudeApi);
  const GEMINI = await listen(geminiApi);
  const counted = [];
  const calls = [];
  const b1config = { data: { coachClaudeKey: 'sk-test', coachGeminiKey: '', coach: { provider: 'claude', model: '' }, offline: false }, workSettings: () => ({ model: '', perDay: 300 }) };
  const brain1 = new Brain1Chat({
    config: b1config,
    coach: { urls: { claude: CLAUDE, gemini: GEMINI }, lists: {}, count: (x) => counted.push(x), models: async () => [{ id: 'gemini-3-flash' }, { id: 'gemini-2.5-flash' }] }, // (newest first, as coach.js sorts them)
    tools: () => [{ name: 'hq_overview', description: 'Everything', schema: { type: 'object', properties: {} } }, { name: 'hq_tasks', description: 'Tasks', schema: { type: 'object', properties: { status: { type: 'string' } } } }],
    call: async (name, args) => (calls.push({ name, args }), { content: name === 'hq_overview' ? '# Agent HQ now\n2 tasks done.' : '- t1 failed: err.localDown' }),
    overview: async () => 'A first look: all agents idle.',
  });
  const withB1 = new Chats({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'hq-chat-b1-')), config, teamModel: () => 'thinker:8b' });
  withB1.brain1 = brain1;
  await withB1.open();
  ok(brain1Model('gemini:gemini-3-flash').provider === 'gemini' && brain1Model('claude:').model === '' && !brain1Model('qwen3:8b').provider, 'a Brain 1 model names its provider');
  const chat = withB1.create({ url: 'brain1' });
  ok(chat.url === 'brain1' && chat.model === 'claude:', `a Brain 1 chat starts on Brain 1's provider (${chat.model})`);
  withB1.send(chat.id, { text: "What's going on?", fromThisPc: true });
  for (let t = 0; t < 400 && withB1.get(chat.id).busy; t++) await pause(50);
  let reply = withB1.get(chat.id).messages.at(-1);
  const card = reply.parts.find((p) => p.type === 'browser' && p.name === 'hq_overview');
  ok(reply.status === 'done' && reply.model === 'claude:claude-opus-5-5', `Claude answered with the recommended model (${reply.status} ${reply.error || ''} ${reply.detail || ''} ${reply.model})`);
  ok(reply.parts[0]?.type === 'thinking' && reply.parts[0].text === 'Look first.' && card?.status === 'done' && /2 tasks done/.test(card.forModel) && reply.parts.at(-1).type === 'text' && reply.parts.at(-1).text === '# Report\nAll is well: 2 tasks done.', `its thinking, the look as a step card, then the answer (${JSON.stringify(reply.parts.map((p) => [p.type, p.name || '', p.text || '']))})`);
  ok(claudeSeen[0].system[0].text.includes('A first look: all agents idle.') && claudeSeen[0].tools.some((t) => t.name === 'hq_overview') && claudeSeen[1].messages.at(-1).content[0].type === 'tool_result', "Brain 1 is told what Agent HQ is and gets a first look; the tool's answer goes back");
  ok(counted.length === 2 && counted[0].calls === 1 && counted[0].input === 90, `each step counts in Brain 1's day (${JSON.stringify(counted)})`);
  // the next question reads the earlier turn back
  withB1.send(chat.id, { text: 'And now?', fromThisPc: true });
  for (let t = 0; t < 400 && withB1.get(chat.id).busy; t++) await pause(50);
  const again = claudeSeen.at(-2).messages;
  ok(again[0].role === 'user' && again[0].content[0].text === "What's going on?" && again[1].role === 'assistant' && again[1].content[0].text.includes('All is well') && again[2].content[0].text === 'And now?', 'the earlier turn is read back');
  ok(!claudeSeen.at(-1).output_config, 'Brain 1 on auto: its chat asks no level (the model decides)');
  // the owner chose a level: its chat thinks at it too, fitted to the model
  brain1.coach.effortFor = () => ({ level: 'xhigh', explicit: true });
  brain1.coach.caps = () => ({ efforts: ['low', 'medium', 'high', 'max'] });
  withB1.send(chat.id, { text: 'Think hard', fromThisPc: true });
  for (let t = 0; t < 400 && withB1.get(chat.id).busy; t++) await pause(50);
  ok(claudeSeen.at(-1).output_config?.effort === 'high' && claudeSeen.at(-1).thinking?.type === 'adaptive', `Brain 1's level in its chat, fitted to the model (${JSON.stringify(claudeSeen.at(-1).output_config)})`);
  // Gemini: the account's newest Flash model, its tool, the answer
  withB1.update(chat.id, { model: 'gemini:' });
  b1config.data.coachGeminiKey = 'gm-key';
  withB1.send(chat.id, { text: 'What failed?', fromThisPc: true });
  for (let t = 0; t < 400 && withB1.get(chat.id).busy; t++) await pause(50);
  reply = withB1.get(chat.id).messages.at(-1);
  ok(reply.status === 'done' && reply.model === 'gemini:gemini-3-flash' && /gemini-3-flash:generateContent/.test(geminiSeen[0].path) && reply.parts.some((p) => p.name === 'hq_tasks' && p.status === 'done') && reply.parts.at(-1).text === 'Two tasks failed: the local AI was down.', `Gemini looked and answered (${reply.status} ${reply.error || ''} ${reply.detail || ''} ${reply.model})`);
  ok(calls.at(-1).name === 'hq_tasks' && calls.at(-1).args.status === 'failed' && geminiSeen[1].data.contents.at(-2).parts[0].thoughtSignature === 's1', "the tool got Gemini's arguments; Gemini's own turn went back with its signature");
  ok(geminiSeen[0].data.generationConfig?.thinkingConfig?.thinkingLevel === 'high', `Brain 1's level reaches Gemini in its chat (${JSON.stringify(geminiSeen[0].data.generationConfig)})`);
  // no key: said
  b1config.data.coachGeminiKey = '';
  withB1.send(chat.id, { text: 'Again?', fromThisPc: true });
  for (let t = 0; t < 400 && withB1.get(chat.id).busy; t++) await pause(50);
  reply = withB1.get(chat.id).messages.at(-1);
  ok(reply.status === 'error' && reply.error === 'b1.noGeminiKey', `no key: said (${reply.error})`);
  claudeApi.close();
  geminiApi.close();
}

// 6d) Claude and Gemini themselves in the Chat, with the chat's own tools: a
// command asked first and run in the terminal, its result back to the
// model; the earlier turns (and their tool calls) read back; a picture
{
  const claudeSeen = [];
  const claudeApi = http.createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const data = JSON.parse(raw);
    claudeSeen.push(data);
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const ev = (type, obj) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...obj })}\n\n`);
    const last = data.messages.at(-1).content;
    const result = Array.isArray(last) ? last.find((c) => c.type === 'tool_result') : null;
    const asked = data.messages.findLast((m) => m.role === 'user' && m.content.some?.((b) => b.type === 'text'))?.content.findLast((b) => b.type === 'text')?.text || '';
    const blocks = result
      ? [{ type: 'text', text: /^Made the picture/.test(result.content) ? 'Drawn.' : `Done: ${/hi-from-claude/.test(result.content) ? 'it said hi-from-claude' : `no (${String(result.content).slice(0, 60)})`}.` }]
      : /^Draw/.test(asked)
        ? [{ type: 'tool_use', id: 'tu_pic', name: 'make_picture', input: { prompt: 'A cat on a windowsill', shape: 'square' } }]
        : [{ type: 'thinking', thinking: 'A command will tell.' }, { type: 'text', text: 'Let me check.' }, { type: 'tool_use', id: `tu_cmd${claudeSeen.length}`, name: 'run_command', input: { command: 'echo hi-from-claude', why: 'to see' } }];
    ev('message_start', { message: { id: 'm', type: 'message', role: 'assistant', model: data.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1 } } });
    blocks.forEach((bl, i) => {
      if (bl.type === 'text') {
        ev('content_block_start', { index: i, content_block: { type: 'text', text: '' } });
        ev('content_block_delta', { index: i, delta: { type: 'text_delta', text: bl.text } });
      } else if (bl.type === 'thinking') {
        ev('content_block_start', { index: i, content_block: { type: 'thinking', thinking: '', signature: '' } });
        ev('content_block_delta', { index: i, delta: { type: 'thinking_delta', thinking: bl.thinking } });
        ev('content_block_delta', { index: i, delta: { type: 'signature_delta', signature: 'sig' } });
      } else {
        ev('content_block_start', { index: i, content_block: { type: 'tool_use', id: bl.id, name: bl.name, input: {} } });
        ev('content_block_delta', { index: i, delta: { type: 'input_json_delta', partial_json: JSON.stringify(bl.input) } });
      }
      ev('content_block_stop', { index: i });
    });
    ev('message_delta', { delta: { stop_reason: result ? 'end_turn' : 'tool_use', stop_sequence: null }, usage: { output_tokens: 20 } });
    ev('message_stop', {});
    res.end();
  });
  const geminiSeen = [];
  const geminiApi = http.createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const data = JSON.parse(raw);
    geminiSeen.push(data);
    const back = data.contents.at(-1).parts.find((p) => p.functionResponse);
    const parts = back ? [{ text: `Gemini saw: ${/hi-from-gemini/.test(back.functionResponse.response.result || '') ? 'hi-from-gemini' : 'nothing'}` }] : [{ functionCall: { name: 'run_command', args: { command: 'echo hi-from-gemini' } }, thoughtSignature: 'g1' }];
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 40, candidatesTokenCount: 8 } }));
  });
  const CLAUDE = await listen(claudeApi);
  const GEMINI = await listen(geminiApi);
  const keys = { claude: 'sk-test', gemini: 'gm-key' };
  const counted = [];
  let offline = false;
  const cloud = {
    apiKey: (p) => keys[p] || '',
    baseURL: (p) => (p === 'gemini' ? GEMINI : CLAUDE),
    model: async (p, wanted) => wanted || (p === 'gemini' ? 'gemini-3-flash' : 'claude-opus-5-5'),
    count: (p, input, output) => counted.push({ p, input, output }),
    offline: () => offline,
  };
  const cdir = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-chat-cloud-'));
  const online = new Chats({ dataDir: cdir, config, teamModel: () => 'thinker:8b', cloud });
  await online.open();
  const until = async (chatId, test, ms = 20_000) => {
    for (let t = 0; t < ms / 50; t++) {
      const c = online.get(chatId);
      if (test(c)) return c;
      await pause(50);
    }
    return online.get(chatId);
  };
  const chat = online.create({ url: 'cloud' });
  ok(chat.url === 'cloud' && chat.model === 'claude:', `a Claude chat (${chat.url} ${chat.model})`);
  online.send(chat.id, { text: 'What does my terminal say?', fromThisPc: true });
  // the command asks first, as for a local AI
  let c = await until(chat.id, (x) => x.messages.at(-1).parts.some((p) => p.type === 'tool' && p.status === 'asking'));
  const asking = c.messages.at(-1).parts.find((p) => p.type === 'tool');
  ok(asking?.status === 'asking' && asking.command === 'echo hi-from-claude' && asking.why === 'to see', `Claude's command asks first (${asking?.status} ${asking?.command})`);
  online.decide(chat.id, asking.id, 'allow', { fromThisPc: true });
  c = await until(chat.id, (x) => !x.busy);
  let reply = c.messages.at(-1);
  const card = reply.parts.find((p) => p.type === 'tool');
  ok(reply.status === 'done' && reply.model === 'claude:claude-opus-5-5' && card?.status === 'done' && /hi-from-claude/.test(card.output) && reply.parts[0].type === 'thinking' && reply.parts[0].text === 'A command will tell.' && reply.parts.at(-1).text === 'Done: it said hi-from-claude.', `the command ran in the terminal and Claude answered from it (${reply.status} ${reply.error || ''} ${reply.detail || ''} ${JSON.stringify(reply.parts.map((p) => [p.type, p.text || p.command || '']))})`);
  const first = claudeSeen[0];
  ok(/You are Claude \(claude-opus-5-5\)/.test(first.system[0].text) && first.system[0].cache_control && first.tools.some((t) => t.name === 'run_command' && t.input_schema.properties.command) && first.thinking?.type === 'adaptive', "Claude is told who it is, gets the chat's tools and thinks");
  const second = claudeSeen[1];
  const back = second.messages.at(-1).content[0];
  ok(back.type === 'tool_result' && back.tool_use_id === 'tu_cmd1' && /hi-from-claude/.test(back.content) && second.messages.at(-2).content.some((b) => b.type === 'thinking' && b.signature === 'sig') && second.messages.at(-1).content.at(-1).cache_control, "the result goes back with its id, after Claude's own turn as it came (its thinking too); the newest message is cached");
  ok(counted.length === 2 && counted.every((x) => x.p === 'claude' && x.input === 100), `each step counts in Claude's day (${JSON.stringify(counted)})`);
  // the next turn reads the earlier one back: the call and its result as blocks, the thinking left out
  online.send(chat.id, { text: 'And again?', fromThisPc: true });
  c = await until(chat.id, (x) => x.messages.at(-1).parts.some((p) => p.type === 'tool' && p.status === 'asking'));
  online.decide(chat.id, c.messages.at(-1).parts.find((p) => p.type === 'tool' && p.status === 'asking').id, 'deny', { fromThisPc: true });
  c = await until(chat.id, (x) => !x.busy);
  const hist = claudeSeen[2].messages;
  ok(hist[0].role === 'user' && hist[0].content.at(-1).text === 'What does my terminal say?' && hist[1].role === 'assistant' && hist[1].content.some((b) => b.type === 'tool_use' && b.id === 'tu_cmd1' && b.input.command === 'echo hi-from-claude') && !hist[1].content.some((b) => b.type === 'thinking') && hist[2].content[0].type === 'tool_result' && hist[2].content[0].tool_use_id === 'tu_cmd1' && hist[3].role === 'assistant' && hist[3].content[0].text.startsWith('Done') && hist.at(-1).content.at(-1).text === 'And again?', `the earlier turn, its call and its result are read back (${JSON.stringify(hist.map((m) => [m.role, m.content.map((b) => b.type)]))})`);
  reply = c.messages.at(-1);
  ok(reply.parts.find((p) => p.type === 'tool')?.status === 'denied' && /did not allow/.test(claudeSeen.at(-1).messages.at(-1).content[0].content) && reply.parts.at(-1).text.startsWith('Done: no'), 'a command the user said no to: Claude is told, and goes on');
  // the terminal off (or a message from another device): no run_command offered
  online.send(chat.id, { text: 'From the iPad', fromThisPc: false });
  c = await until(chat.id, (x) => !x.busy);
  ok(!(claudeSeen.at(-1).tools || []).some((t) => t.name === 'run_command') && claudeSeen.at(-1).messages.some((m) => m.role === 'assistant' && m.content.some((b) => b.type === 'text' && /\(Earlier: run_command/.test(b.text))), 'from another device there is no terminal, and earlier commands are told as text');
  // a picture goes to Claude as an image block
  const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const dir = path.join(cdir, 'chat-files', chat.id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'pic1--screen.png'), Buffer.from(PNG, 'base64'));
  online.send(chat.id, { text: 'What is in this?', files: [{ id: 'pic1', name: 'screen.png', kind: 'image', size: 68 }], fromThisPc: false });
  c = await until(chat.id, (x) => !x.busy);
  const asked = claudeSeen.at(-1).messages.findLast((m) => m.role === 'user' && m.content.some((b) => b.type === 'text' && b.text.startsWith('What is in this?')));
  ok(asked?.content.some((b) => b.type === 'image' && b.source.data === PNG && b.source.media_type === 'image/png'), 'a picture sent in the chat goes to Claude');
  // a picture Claude makes (make_picture): shown in the chat, kept with its files
  const painted = [];
  online.pictures = { ready: true, generate: async (o) => (painted.push(o), [{ png: Buffer.from(PNG, 'base64'), ext: 'png', width: 1, height: 1, model: 'test painter' }]) };
  online.send(chat.id, { text: 'Draw a cat', fromThisPc: false });
  c = await until(chat.id, (x) => !x.busy);
  const pic = c.messages.at(-1).parts.find((p) => p.type === 'picture');
  ok(pic?.status === 'done' && pic.file?.name === 'a-cat-on-a-windowsill.png' && fs.existsSync(path.join(cdir, 'chat-files', chat.id, `${pic.file.id}--${pic.file.name}`)) && painted[0].prompt === 'A cat on a windowsill' && c.messages.at(-1).parts.at(-1).text === 'Drawn.', `Claude made a picture: in the chat, with the chat's files (${JSON.stringify(pic)})`);
  ok(claudeSeen.find((d) => d.messages.at(-1).content?.[0]?.tool_use_id === 'tu_pic')?.messages.at(-1).content[0].content.startsWith('Made the picture a-cat-on-a-windowsill.png') && claudeSeen.at(-2).tools.some((x) => x.name === 'make_picture'), 'make_picture is offered (from another device too) and its result goes back');
  online.pictures = null;
  // Gemini: its call, its signature back, the answer
  const g = online.create({ url: 'cloud', model: 'gemini:', terminal: 'auto' });
  online.send(g.id, { text: 'Say hi', fromThisPc: true });
  c = await until(g.id, (x) => !x.busy);
  reply = c.messages.at(-1);
  ok(reply.status === 'done' && reply.model === 'gemini:gemini-3-flash' && reply.parts.find((p) => p.type === 'tool')?.status === 'done' && reply.parts.at(-1).text === 'Gemini saw: hi-from-gemini', `Gemini ran its command (asked nothing: "just run") and answered (${reply.status} ${reply.error || ''} ${reply.detail || ''})`);
  ok(geminiSeen[1].contents.at(-2).parts[0].thoughtSignature === 'g1' && geminiSeen[0].tools[0].functionDeclarations.some((d) => d.name === 'run_command') && /You are Gemini/.test(geminiSeen[0].systemInstruction.parts[0].text), "Gemini gets the chat's tools and is told who it is; its own turn goes back with its signature");
  online.send(g.id, { text: 'Once more', fromThisPc: true });
  c = await until(g.id, (x) => !x.busy);
  ok(geminiSeen.at(-2).contents.some((m) => m.role === 'model' && /\(Earlier step: run_command/.test(m.parts[0].text || '')), "Gemini reads the earlier turn's steps back as text");
  // no key, or offline: said
  keys.claude = '';
  const nk = online.create({ url: 'cloud', model: 'claude:' });
  online.send(nk.id, { text: 'Hi', fromThisPc: true });
  c = await until(nk.id, (x) => !x.busy);
  ok(c.messages.at(-1).status === 'error' && c.messages.at(-1).error === 'chat.err.noClaudeKey', `no Claude key: said (${c.messages.at(-1).error})`);
  keys.claude = 'sk-test';
  offline = true;
  online.send(nk.id, { text: 'Hi again', fromThisPc: true });
  c = await until(nk.id, (x) => !x.busy);
  ok(c.messages.at(-1).error === 'chat.err.offline', 'Offline mode: said');
  claudeApi.close();
  geminiApi.close();
}

// 6e) Brain 1 acts: an action is asked first in the chat (only from this PC), then done by Agent HQ
{
  const seenAct = [];
  const actApi = http.createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const data = JSON.parse(raw);
    seenAct.push(data);
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const ev = (type, obj) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...obj })}\n\n`);
    const last = data.messages.at(-1).content;
    const result = Array.isArray(last) ? last.find((x) => x.type === 'tool_result') : null;
    const blocks = result ? [{ type: 'text', text: `Result: ${String(result.content).slice(0, 80)}` }] : [{ type: 'tool_use', id: 'tu_rest', name: 'hq_agent_rest', input: { agent_id: 'quill', rest: true } }];
    ev('message_start', { message: { id: 'm', type: 'message', role: 'assistant', model: data.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } });
    blocks.forEach((bl, i) => {
      if (bl.type === 'text') {
        ev('content_block_start', { index: i, content_block: { type: 'text', text: '' } });
        ev('content_block_delta', { index: i, delta: { type: 'text_delta', text: bl.text } });
      } else {
        ev('content_block_start', { index: i, content_block: { type: 'tool_use', id: bl.id, name: bl.name, input: {} } });
        ev('content_block_delta', { index: i, delta: { type: 'input_json_delta', partial_json: JSON.stringify(bl.input) } });
      }
      ev('content_block_stop', { index: i });
    });
    ev('message_delta', { delta: { stop_reason: result ? 'end_turn' : 'tool_use', stop_sequence: null }, usage: { output_tokens: 5 } });
    ev('message_stop', {});
    res.end();
  });
  const ACT = await listen(actApi);
  // the real actions (hqinfo.js) on a pretend Agent HQ
  const paused = {};
  const hq = new HqInfo({
    runtime: { retry: () => true, cancelTask: () => null, startEngine: () => [1, 2], stopEngine: () => 2, runEngineNow: () => 0, cloudProblem: () => '' },
    store: { tasks: new Map() },
    config: { data: { language: 'en' }, updateAgent: (id, p) => (paused[id] = p.paused), update: () => {} },
    changed: () => {},
  });
  const b1 = new Brain1Chat({
    config: { data: { coachClaudeKey: 'sk-test', coachGeminiKey: '', coach: { provider: 'claude', model: 'claude-x' }, offline: false }, workSettings: () => ({ model: '', perDay: 300 }) },
    coach: { urls: { claude: ACT, gemini: '' }, lists: {}, count: () => {}, models: async () => [] },
    tools: () => [...hqActionSpecs({ studio: false })],
    call: (name, args) => hq.call(name, args),
    asks: (name) => HQ_ACTIONS.includes(name),
    question: (name, args) => hq.question(name, args),
  });
  const withAct = new Chats({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'hq-chat-act-')), config, teamModel: () => 'thinker:8b', brain1: b1 });
  await withAct.open();
  const chat = withAct.create({ url: 'brain1' });
  withAct.send(chat.id, { text: 'Quill keeps failing, let it rest', fromThisPc: true });
  let c = null;
  for (let t = 0; t < 400; t++) {
    c = withAct.get(chat.id);
    if (c.messages.at(-1).parts.some((p) => p.status === 'asking')) break;
    await pause(50);
  }
  const ask = c.messages.at(-1).parts.find((p) => p.name === 'hq_agent_rest');
  ok(ask?.status === 'asking' && ask.question === 'Let Quill rest (it takes no work)?' && paused.quill === undefined, `Brain 1's action asks first (${ask?.status} "${ask?.question}")`);
  withAct.decide(chat.id, ask.id, 'allow', { fromThisPc: true });
  for (let t = 0; t < 400 && withAct.get(chat.id).busy; t++) await pause(50);
  c = withAct.get(chat.id);
  ok(paused.quill === true && /Quill rests now/.test(c.messages.at(-1).parts.find((p) => p.name === 'hq_agent_rest').forModel) && /Result: Quill rests now/.test(c.messages.at(-1).parts.at(-1).text), "…allowed: done, and Brain 1 is told");
  // a no: nothing changes, Brain 1 is told
  withAct.send(chat.id, { text: 'Again', fromThisPc: true });
  for (let t = 0; t < 400 && !withAct.get(chat.id).messages.at(-1).parts.some((p) => p.status === 'asking'); t++) await pause(50);
  paused.quill = 'untouched';
  withAct.decide(chat.id, withAct.get(chat.id).messages.at(-1).parts.find((p) => p.status === 'asking').id, 'deny', { fromThisPc: true });
  for (let t = 0; t < 400 && withAct.get(chat.id).busy; t++) await pause(50);
  ok(paused.quill === 'untouched' && /didn't allow/.test(seenAct.at(-1).messages.at(-1).content[0].content), 'a no: nothing is done, and Brain 1 is told');
  // from another device: no actions offered at all
  withAct.send(chat.id, { text: 'From the iPad', fromThisPc: false });
  for (let t = 0; t < 400 && withAct.get(chat.id).busy; t++) await pause(50);
  ok(!(seenAct.at(-1).tools || []).some((x) => x.name === 'hq_agent_rest'), 'from another device Brain 1 gets no actions');
  ok(/Run the task t9/.test(hq.question('hq_retry_task', { task_id: 't9' })) && /Para motoru başlasın/.test(new HqInfo({ ...hq.hq, config: { data: { language: 'tr' } } }).question('hq_engine', { action: 'start' })) && /2 jobs added/.test(hq.act('hq_engine', { action: 'start' }).content), 'the questions in the owner\'s language; the Money engine from Brain 1');
  actApi.close();
}

// 6f) Brain 1's morning report: due once a day at its time; written in its own chat; its summary to the phone
{
  ok(reportDue({ on: true, time: '08:00', last: '' }, new Date(2026, 5, 10, 8, 1)) && !reportDue({ on: true, time: '08:00', last: '' }, new Date(2026, 5, 10, 7, 59)) && !reportDue({ on: true, time: '08:00', last: '2026-06-10' }, new Date(2026, 5, 10, 9)) && !reportDue({ on: false, time: '08:00' }, new Date(2026, 5, 10, 9)), 'the report is due once a day, from its time on');
  const r = cleanReport({ on: true, time: '7:30', chatId: '../x', last: 'nope' });
  ok(r.on && r.time === '07:30' && r.chatId === 'x' && r.last === '' && cleanReport({ time: '25:00' }).time === '08:00' && cleanReport({ on: false }, { on: true, chatId: 'c1' }).chatId === 'c1', `its settings cleaned (${JSON.stringify(r)})`);
  ok(reportSummary('## Summary\n**All** good.\n\n| a | b |') === 'Summary\nAll good.\n\na b', `the phone gets plain text (${JSON.stringify(reportSummary('## Summary\n**All** good.\n\n| a | b |'))})`);
  const phone = [];
  const ntfy = http.createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    phone.push(JSON.parse(raw));
    res.end('{}');
  });
  const NTFY = await listen(ntfy);
  const rconfig = { data: { brain1Report: { on: true, time: '08:00', chatId: '', last: '' }, notifyUrl: `${NTFY}/hq-test`, notifyOn: { daily: false } }, update(patch) { this.data.brain1Report = cleanReport(patch.brain1Report, this.data.brain1Report); } };
  const fakeB1 = { defaultModel: () => 'claude:', answer: async (chat, reply) => reply.parts.push({ type: 'text', text: '## Summary\nTwo tasks done, nothing failed.' }) };
  const rchats = new Chats({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'hq-chat-rep-')), config, teamModel: () => 'thinker:8b', brain1: fakeB1 });
  await rchats.open();
  const daily = new DailyReport({ config: rconfig, chats: rchats, ask: () => 'Give me a full report.', title: () => "📰 Brain 1's reports" });
  ok(daily.tick(new Date(2026, 5, 10, 8, 5)) === true && rconfig.data.brain1Report.last === '2026-06-10' && daily.tick(new Date(2026, 5, 10, 9)) === false, 'it runs once at its time, and not again that day');
  for (let t = 0; t < 200 && (daily.running || !phone.length); t++) await pause(25);
  const rep = rchats.get(rconfig.data.brain1Report.chatId);
  ok(rep?.url === 'brain1' && rep.title === "📰 Brain 1's reports" && rep.messages[0].text === 'Give me a full report.' && rep.messages[1].parts[0].text.includes('Two tasks done'), 'the report is written in its own Brain 1 chat');
  ok(phone[0]?.title === "📰 Brain 1's reports" && /Two tasks done/.test(phone[0].text), `its summary went to the phone (${JSON.stringify(phone[0])})`);
  // the chat deleted: the next report makes it again
  rchats.remove(rep.id);
  await daily.run();
  ok(rconfig.data.brain1Report.chatId !== rep.id && rchats.get(rconfig.data.brain1Report.chatId)?.messages.length === 2, 'a deleted report chat is made again');
  ntfy.close();
}

// 6g) a picture from a local AI's chat (make_picture), and none offered when nothing can make one
{
  const made = [];
  chats.pictures = { ready: true, generate: async (o) => (made.push(o), [{ png: Buffer.from('JPEGDATA'), ext: 'jpg', width: 0, height: 0, model: 'Gemini test-image' }]) };
  const chat = chats.create({});
  chats.send(chat.id, { text: 'PAINT me a fox', fromThisPc: false });
  const done = await finished(chat.id);
  const pic = done.messages.at(-1).parts.find((p) => p.type === 'picture');
  ok(pic?.status === 'done' && pic.shape === 'wide' && made[0]?.shape === 'wide' && pic.file?.name === 'a-red-fox-in-snow.jpg' && pic.model === 'Gemini test-image' && done.messages.at(-1).parts.at(-1).text === 'Here it is: made.', `a local AI made a picture (${JSON.stringify(pic)})`);
  ok(seen.ollama.at(-1).messages.some((m) => m.role === 'tool' && m.content.startsWith('Made the picture')) && seen.ollama.at(-1).messages[0].content.includes('make_picture'), 'its result went back, and the AI was told it can make pictures');
  // next turn: the picture step is in the conversation as a call
  chats.send(chat.id, { text: 'Thanks', fromThisPc: false });
  await finished(chat.id);
  ok(seen.ollama.at(-1).messages.some((m) => m.role === 'assistant' && m.tool_calls?.some((c) => c.function.name === 'make_picture')), 'the picture step is read back');
  chats.pictures = { ready: false };
  chats.send(chat.id, { text: 'PAINT again', fromThisPc: false });
  await finished(chat.id);
  ok(!(seen.ollama.at(-1).tools || []).some((x) => x.function?.name === 'make_picture'), 'nothing can make pictures: none offered');
  chats.pictures = null;
}

// 6h) How hard Brain 1 thinks: one level for all its work and its chat (auto: each job its own)
{
  const { Coach, fitEffort, geminiLevel } = await import('../server/coach.js');
  const { cleanCoach } = await import('../server/config.js');
  ok(fitEffort('xhigh', ['low', 'medium', 'high', 'max']) === 'high' && fitEffort('max', ['low', 'medium', 'high']) === 'high' && fitEffort('low', ['medium', 'high']) === 'medium' && fitEffort('max', []) === 'max', 'effort: a model gets the nearest level it has');
  ok(geminiLevel('xhigh') === 'high' && geminiLevel('max') === 'high' && geminiLevel('medium') === 'medium' && geminiLevel('low') === 'low', 'effort: Gemini thinks at low, medium or high');
  ok(cleanCoach({ effort: 'max' }).effort === 'max' && cleanCoach({ effort: 'huge' }).effort === 'auto' && cleanCoach({}, { effort: 'low' }).effort === 'low', 'effort: kept, and only a known level');
  // a pretend Claude (plain answers), and a pretend Gemini whose 2.5 model takes no thinking level
  const seenC = [];
  const claude = http.createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const data = JSON.parse(raw);
    seenC.push(data);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: data.model, content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 5, output_tokens: 2 } }));
  });
  const seenG = [];
  const gemini = http.createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const data = raw ? JSON.parse(raw) : {};
    seenG.push({ path: req.url, data });
    const send = (o, status = 200) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(o));
    };
    if (data.generationConfig?.thinkingConfig?.thinkingLevel && /2\.5/.test(req.url)) return send({ error: { code: 400, message: 'Thinking level is not supported for this model.', status: 'INVALID_ARGUMENT' } }, 400);
    send({ candidates: [{ content: { role: 'model', parts: [{ text: 'ok' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 2 } });
  });
  const CL = await listen(claude);
  const GM = await listen(gemini);
  const cfg = { data: { coachClaudeKey: 'sk-test', coachGeminiKey: 'gm-key', offline: false, coach: cleanCoach({ provider: 'claude', model: 'claude-x' }) } };
  const coach = new Coach({ config: cfg, store: { growth: {}, save() {} }, env: { HQ_CLAUDE_URL: CL, HQ_GEMINI_URL: GM } });
  await coach.ask({ job: 'checkup', system: 's', prompt: 'p', effort: 'high' });
  ok(seenC.at(-1).output_config?.effort === 'high', `auto: the job's own level (${JSON.stringify(seenC.at(-1).output_config)})`);
  cfg.data.coach = cleanCoach({ effort: 'xhigh' }, cfg.data.coach);
  coach.lists.claude = { at: Date.now(), key: 'sk-test', models: [{ id: 'claude-x', name: 'X', effort: true, efforts: ['low', 'medium', 'high', 'max'], json: true }] };
  await coach.ask({ job: 'reviews', system: 's', prompt: 'p', effort: 'medium' });
  ok(seenC.at(-1).output_config?.effort === 'high', `the owner's level for every job, fitted to what the model takes (${JSON.stringify(seenC.at(-1).output_config)})`);
  ok(coach.view().effort === 'xhigh' && coach.view().models[0].efforts.join() === 'low,medium,high,max', 'the screen gets the level and what each model takes');
  coach.lists.claude.models[0].efforts = [];
  cfg.data.coach = cleanCoach({ effort: 'max' }, cfg.data.coach);
  await coach.ask({ job: 'debug', system: 's', prompt: 'p' });
  ok(seenC.at(-1).output_config?.effort === 'max', 'a model whose levels are not known gets the one chosen');
  // Gemini: on auto the model decides; a level when chosen; a model that refuses it is asked without, and remembered
  cfg.data.coach = cleanCoach({ provider: 'gemini', model: 'gemini-3-flash', effort: 'auto' }, cfg.data.coach);
  await coach.ask({ job: 'checkup', system: 's', prompt: 'p', effort: 'high' });
  ok(!seenG.at(-1).data.generationConfig?.thinkingConfig, 'Gemini on auto: the model decides, as before');
  cfg.data.coach = cleanCoach({ effort: 'max' }, cfg.data.coach);
  await coach.ask({ job: 'checkup', system: 's', prompt: 'p' });
  ok(seenG.at(-1).data.generationConfig?.thinkingConfig?.thinkingLevel === 'high', 'Gemini: Max is its high');
  cfg.data.coach = cleanCoach({ model: 'gemini-2.5-flash' }, cfg.data.coach);
  const before = seenG.length;
  const out = await coach.ask({ job: 'checkup', system: 's', prompt: 'p' });
  ok(out.text === 'ok' && seenG.length === before + 2 && seenG.at(-2).data.generationConfig?.thinkingConfig?.thinkingLevel === 'high' && !seenG.at(-1).data.generationConfig?.thinkingConfig, 'a model that takes no thinking level is asked again without it');
  await coach.ask({ job: 'checkup', system: 's', prompt: 'p' });
  ok(seenG.length === before + 3 && !seenG.at(-1).data.generationConfig?.thinkingConfig, '…and that is remembered');
  claude.close();
  gemini.close();
}

// 7) Local Web: the AI searches the downloaded articles, reads a page, and answers from it
{
  const chat = chats.create({});
  ok(chat.web === true, 'a new chat may use Local Web');
  chats.send(chat.id, { text: 'Look it up in Local Web: how do I make water safe?', fromThisPc: false });
  const done = await finished(chat.id);
  const parts = done.messages.at(-1).parts;
  const search = parts.find((p) => p.type === 'web' && p.name === 'search_local_web');
  const read = parts.find((p) => p.type === 'web' && p.name === 'read_local_page');
  ok(search?.query === 'water purification' && search.results[0]?.ref === 'bunker://wp/Water_purification', 'the search shows its results in the chat');
  ok(read?.title === 'Water purification' && read.address === 'bunker://wp/Water_purification', 'the page it read shows too');
  ok(/rolling boil/.test(read?.forModel || '') && /Water purification/.test(parts.at(-1).text || ''), `it answers from the page (${parts.at(-1).text})`);
  ok(seen.ollama.at(-1).tools.some((t) => t.function.name === 'read_local_page') && !seen.ollama.at(-1).tools.some((t) => t.function.name === 'run_command'), 'Local Web works from another device too (it only reads), the terminal does not');
  chats.update(chat.id, { web: false });
  chats.send(chat.id, { text: 'Local Web again?', fromThisPc: true });
  await finished(chat.id);
  ok(!(seen.ollama.at(-1).tools || []).some((t) => t.function.name === 'search_local_web'), 'switched off, the AI gets no Local Web');
}

// 6) the chat and the terminal together: one folder, one list, and the AI
// reads what the user ran
{
  const t = chats.terminal;
  const real = (p) => fs.realpathSync.native(p).toLowerCase();
  const tmp = fs.realpathSync.native(os.tmpdir());
  await t.run(WIN ? `Set-Location "${tmp}"; Write-Output "from you"` : `cd "${tmp}" && echo "from you"`);
  ok(real(t.cwd) === real(tmp), 'a cd typed in the terminal moves the shared terminal');
  const chat = chats.create({});
  chats.update(chat.id, { terminal: 'auto' });
  chats.send(chat.id, { text: 'Use the terminal to say hi', fromThisPc: true });
  const done = await finished(chat.id);
  const tool = done.messages.at(-1).parts.find((p) => p.type === 'tool');
  ok(tool && real(tool.cwd) === real(tmp), `the AI's command runs in the folder the user went to (${tool?.cwd})`);
  const entry = t.entries.find((e) => e.id === tool?.termId);
  ok(entry?.by === 'chat' && entry.chatId === chat.id && entry.output.includes('hi from the terminal'), "the AI's command is in the terminal's list, marked as the chat's");
  const sys = seen.ollama.at(-1).messages[0].content;
  ok(/The user ran `[^`]*from you/.test(sys) && sys.toLowerCase().includes(tmp.toLowerCase()), "the AI reads the user's newest commands and where the terminal is");
}

// 5) searching this PC: both pretend AIs are found, on their unusual ports
{
  const found = await findLocalAis();
  const at = (u) => found.running.find((r) => r.url === u);
  ok(at(OLLAMA)?.kind === 'ollama' && at(OLLAMA).models.includes('thinker:8b'), `the search finds the Ollama on port ${new URL(OLLAMA).port} (${found.running.map((r) => r.url).join(', ') || 'nothing'})`);
  ok(at(OPENAI)?.kind === 'openai' && at(OPENAI).models.includes('qwen-local'), 'and the OpenAI-protocol one');
  ok(Array.isArray(found.installed) && Array.isArray(found.files), 'it lists the installed apps and the model files too');
  ok(guessApp({ process: 'LM Studio.exe', port: 1234 }) === 'lmstudio' && guessApp({ process: 'llama-server.exe', port: 9999 }) === 'llamacpp' && guessApp({ owner: 'koboldcpp', port: 5001, kind: 'openai' }) === 'koboldcpp' && guessApp({ port: 4891, kind: 'openai' }) === 'gpt4all' && guessApp({ port: 12345, kind: 'ollama' }) === 'ollama', 'the app is told by its program, what it says, or its port');
}

// 8) files sent with a message: text read into it, pictures shown to a model that sees
{
  const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  // (as index.js leaves them: moved from the staging box into the chat's folder)
  const give = (chat, files) =>
    files.map(([id, name, data]) => {
      const dir = path.join(dataDir, 'chat-files', chat.id);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, `${id}--${name}`), data);
      return { id, name, kind: /\.png$/.test(name) ? 'image' : 'text', size: data.length };
    });
  const userOf = (q) => q.messages.filter((m) => m.role === 'user');

  // a model that sees (Ollama says so): the picture as "images", the text in the message
  const chat = chats.create({});
  chats.update(chat.id, { model: 'seer:7b' });
  const files = give(chat, [['f1', 'not.txt', Buffer.from('the code is MUZ-42')], ['f2', 'ekran.png', Buffer.from(PNG, 'base64')]]);
  let why = '';
  try {
    chats.check(chat.id, { text: '', files: 0 });
  } catch (err) {
    why = err.message;
  }
  ok(why === 'chat.err.empty' && chats.check(chat.id, { text: '', files: 2 }), 'a message of only files may be sent, an empty one may not');
  chats.send(chat.id, { text: '', files, fromThisPc: true });
  let done = await finished(chat.id);
  ok(done.messages[0].files?.length === 2 && done.title.includes('not.txt'), `the message keeps its files, and the chat is named after them (${done.title})`);
  let q = seen.ollama.at(-1);
  let u = userOf(q).at(-1);
  ok(u.content.includes('<file name="not.txt">') && u.content.includes('MUZ-42') && u.content.includes('only files'), 'the text file is read into the message');
  ok(u.images?.length === 1 && u.images[0] === PNG && !('mimes' in u), 'the picture goes to the model that sees it');
  // older pictures: only the latest few messages with pictures carry them
  for (let i = 0; i < 3; i++) {
    chats.send(chat.id, { text: `picture ${i}`, files: give(chat, [[`p${i}`, `p${i}.png`, Buffer.from(PNG, 'base64')]]), fromThisPc: true });
    await finished(chat.id);
  }
  q = seen.ollama.at(-1);
  const users = userOf(q);
  ok(!users[0].images && /Pictures shown earlier in the chat: ekran\.png/.test(users[0].content) && users.slice(1).every((m) => m.images?.length === 1), `the pictures of the last ${3} messages with pictures go again, older ones are named`);
  ok(fs.existsSync(path.join(dataDir, 'chat-files', chat.id)), 'the files are kept with the chat');
  chats.remove(chat.id);
  ok(!fs.existsSync(path.join(dataDir, 'chat-files', chat.id)), 'and go with it');

  // a model that doesn't see: the picture is named, the text still read
  const plainChat = chats.create({});
  chats.update(plainChat.id, { model: 'plain:3b' });
  chats.send(plainChat.id, { text: 'What is in these?', files: give(plainChat, [['g1', 'ekran.png', Buffer.from(PNG, 'base64')], ['g2', 'b.txt', Buffer.from('hello there')]]), fromThisPc: true });
  await finished(plainChat.id);
  u = userOf(seen.ollama.at(-1)).at(-1);
  ok(!u.images && /can't see: ekran\.png/.test(u.content) && u.content.includes('hello there'), "a model that can't see is told the picture's name");
  chats.remove(plainChat.id);

  // the OpenAI protocol: the picture as a part of the message
  const oaChat = chats.create({ url: OPENAI, model: 'qwen-local' });
  chats.send(oaChat.id, { text: 'Look', files: give(oaChat, [['h1', 'ekran.png', Buffer.from(PNG, 'base64')]]), fromThisPc: true });
  done = await finished(oaChat.id);
  u = userOf(seen.openai.at(-1)).at(-1);
  ok(Array.isArray(u.content) && u.content[0].type === 'text' && u.content[1]?.image_url?.url === `data:image/png;base64,${PNG}` && !u.images, 'over the OpenAI protocol the picture is an image part');
  ok(done.messages.at(-1).status === 'done', 'and the answer comes');
  chats.remove(oaChat.id);
  // an app whose model refuses pictures: asked again with them named, and remembered
  const blind = chats.create({ url: OPENAI, model: 'blind' });
  chats.send(blind.id, { text: 'Look', files: give(blind, [['k1', 'ekran.png', Buffer.from(PNG, 'base64')]]), fromThisPc: true });
  done = await finished(blind.id);
  u = userOf(seen.openai.at(-1)).at(-1);
  ok(done.messages.at(-1).status === 'done' && typeof u.content === 'string' && /can't see: ekran\.png/.test(u.content), `a model that refuses pictures is asked again without them (${done.messages.at(-1).status} ${done.messages.at(-1).error || ''})`);
  const before = seen.openai.length;
  chats.send(blind.id, { text: 'Again', fromThisPc: true });
  await finished(blind.id);
  ok(seen.openai.length === before + 1, 'and next time it is not tried with pictures first');
  chats.remove(blind.id);
}

o.close();
oa.close();
chats.stop();
fs.rmSync(dataDir, { recursive: true, force: true });
console.log(failures ? `${failures} checks of the chat failed` : 'OK: the chat (thinking, answers as they come, the terminal asked first) and the terminal');
process.exit(failures ? 1 : 0);
