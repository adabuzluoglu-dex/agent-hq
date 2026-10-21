import { Game } from './game.js';
import { LANGUAGES, applyStatic, loadLanguage, t } from './i18n.js';
import { api, features, subscribe } from './transport.js';
const REPEATS = [0, 15, 60, 360, 1440, 10080];
const WORKING = new Set(['thinking', 'searching', 'browsing', 'writing', 'reading', 'delegating']);
const PROVIDERS = ['anthropic', 'openai', 'compatible', 'mock'];

const state = {
  agents: [],
  tasks: new Map(),
  settings: {},
  paused: false,
  view: { name: 'team' },
  openTask: null, // full task (with log) shown in the task view
  connected: false,
  notices: [], // extra banners from the transport: [{key, vars?, action?, actionKey?, bad?}]
};

const $ = (sel, root = document) => root.querySelector(sel);
const panel = $('#panel');
const panelWrap = $('#panel-wrap');
const SHEET_QUERY = matchMedia('(max-width: 700px), (orientation: portrait) and (max-width: 1100px)');

const game = new Game($('#world'), { onSelect: (id) => openAgent(id) });

// ---------- helpers ----------

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function toast(text) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = text;
  $('#toasts').append(el);
  setTimeout(() => el.remove(), 3800);
}

function agentById(id) {
  return state.agents.find((a) => a.id === id);
}

function duration(ms) {
  const s = Math.round(Math.abs(ms) / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h`;
  return `${Math.round(h / 24)}d`;
}
function relTime(ts) {
  const diff = ts - Date.now();
  if (Math.abs(diff) < 5000) return t('time.now');
  return diff > 0 ? t('time.in', { t: duration(diff) }) : t('time.ago', { t: duration(diff) });
}
function clockTime(ts) {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
function fmtTokens(n) {
  return n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n || 0);
}

function statusPill(status) {
  const cls = WORKING.has(status) ? 'busy' : status === 'done' ? 'ok' : status === 'error' ? 'bad' : '';
  return `<span class="pill ${cls}">${esc(t(`status.${status}`))}</span>`;
}
function taskPill(status) {
  const cls = { running: 'busy', done: 'ok', failed: 'bad', queued: 'warn' }[status] || '';
  return `<span class="pill ${cls}">${esc(t(`task.status.${status}`))}</span>`;
}

// Small, safe Markdown subset: headings, bold, italics, code, links, lists.
function markdown(src) {
  const blocks = String(src || '').split(/```/);
  return blocks
    .map((part, i) => {
      if (i % 2) return `<pre>${esc(part.replace(/^\w*\n/, ''))}</pre>`;
      const inline = (s) =>
        esc(s)
          .replace(/`([^`]+)`/g, '<code>$1</code>')
          .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
          .replace(/(^|[\s(])\*([^*\n]+)\*/g, '$1<em>$2</em>')
          .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
          .replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2" target="_blank" rel="noopener noreferrer">$2</a>');
      const out = [];
      let list = null;
      let para = [];
      const flush = () => {
        if (para.length) out.push(`<p>${para.join('\n')}</p>`);
        para = [];
      };
      for (const line of part.split('\n')) {
        const h = line.match(/^(#{1,4})\s+(.*)/);
        const li = line.match(/^\s*(?:[-*•]|\d+\.)\s+(.*)/);
        if (h) {
          flush();
          if (list) out.push('</ul>'), (list = null);
          out.push(`<h3>${inline(h[2])}</h3>`);
        } else if (li) {
          flush();
          if (!list) out.push('<ul>'), (list = true);
          out.push(`<li>${inline(li[1])}</li>`);
        } else if (!line.trim()) {
          flush();
          if (list) out.push('</ul>'), (list = null);
        } else {
          if (list) out.push('</ul>'), (list = null);
          para.push(inline(line));
        }
      }
      flush();
      if (list) out.push('</ul>');
      return out.join('');
    })
    .join('');
}

function tasksFor(agentId) {
  return [...state.tasks.values()].filter((x) => x.agentId === agentId).sort((a, b) => b.createdAt - a.createdAt);
}

function avatar(a) {
  return `<div class="avatar" style="background:${esc(a.color)}">${esc(a.emoji)}</div>`;
}

// ---------- top bar & banners ----------

function renderTop() {
  const tasks = [...state.tasks.values()];
  const working = state.agents.filter((a) => WORKING.has(a.live?.status)).length;
  $('#chip-working').textContent = `● ${t('top.working', { n: working })}`;
  $('#chip-queued').textContent = t('top.queued', { n: tasks.filter((x) => x.status === 'queued').length });
  $('#chip-done').textContent = t('top.done', { n: state.agents.reduce((s, a) => s + (a.stats?.done || 0), 0) });
  const pause = $('#btn-pause');
  pause.innerHTML = `<span aria-hidden="true">${state.paused ? '▶' : '⏸'}</span> <span class="label">${esc(t(state.paused ? 'top.resume' : 'top.pause'))}</span>`;
  pause.title = t(state.paused ? 'top.resume' : 'top.pause');

  const banners = [];
  if (!state.connected) banners.push(`<div class="banner bad">${esc(t('conn.lost'))}</div>`);
  if (state.paused) banners.push(`<div class="banner">${esc(t('top.paused'))}</div>`);
  if (state.agents.some((a) => a.brain.effective.provider === 'mock')) banners.push(`<div class="banner">🧪 ${esc(t('top.demo'))}</div>`);
  for (const n of state.notices) {
    const button = n.action ? ` <button class="primary" data-notice-action="${esc(n.action)}">${esc(t(n.actionKey))}</button>` : '';
    banners.push(`<div class="banner${n.bad ? ' bad' : ''}">${esc(t(n.key, n.vars))}${button}</div>`);
  }
  $('#banners').innerHTML = banners.join('');
}

function updateClock() {
  $('#clock').textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function updateGameLabels() {
  const labels = { living: t('rooms.living'), kitchen: t('rooms.kitchen'), meeting: t('rooms.meeting'), server: t('rooms.server') };
  for (const a of state.agents) labels[`office${a.office}`] = `${a.emoji} ${t('rooms.office', { name: a.name.toLocaleUpperCase() })}`;
  game.setLabels(labels);
}

// ---------- team view ----------

function repeatSelect(label = '') {
  if (!features.repeat) return '<input type="hidden" name="repeat" value="0" />';
  return `<select name="repeat"${label ? ` aria-label="${esc(label)}"` : ''}>${REPEATS.map((m) => `<option value="${m}">${esc(t(`repeat.${m}`))}</option>`).join('')}</select>`;
}

function renderTeam() {
  panel.innerHTML = `
    <h2>${esc(t('team.title'))}</h2>
    <p class="hint">${esc(t(features.hintKey))}</p>
    <div class="agent-list" id="agent-list"></div>
    <h3>${esc(t('team.broadcast'))}</h3>
    <form id="quick-form" class="box">
      <select name="agent">${state.agents.map((a) => `<option value="${a.id}">${esc(a.emoji)} ${esc(a.name)} — ${esc(t(`roles.${a.role}`))}</option>`).join('')}</select>
      <label></label>
      <textarea name="prompt" required placeholder="${esc(t('team.broadcastPlaceholder'))}"></textarea>
      <div class="row" style="margin-top:8px">
        ${repeatSelect()}
        <button class="primary" type="submit">${esc(t('team.send'))}</button>
      </div>
    </form>`;
  renderAgentList();
  $('#quick-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    await assignTask(f.agent.value, f.prompt.value, Number(f.repeat.value));
    f.prompt.value = '';
  });
}

function renderAgentList() {
  const list = $('#agent-list');
  if (!list) return;
  list.innerHTML = state.agents
    .map((a) => {
      const live = a.live || {};
      const queued = tasksFor(a.id).filter((x) => x.status === 'queued').length;
      const sub = live.activity && live.status !== 'idle' ? live.activity : t(`roles.${a.role}`);
      return `<button class="agent-card" data-agent="${a.id}">
        ${avatar(a)}
        <div><div class="name">${esc(a.name)}</div><div class="sub">${esc(sub)}</div></div>
        <div style="text-align:right">${statusPill(live.status || 'idle')}${queued ? `<div class="sub">${esc(t('top.queued', { n: queued }))}</div>` : ''}</div>
      </button>`;
    })
    .join('');
}

// ---------- agent view ----------

function openAgent(id, tab = 'tasks') {
  state.view = { name: 'agent', id, tab };
  if (document.body.dataset.sheet === 'collapsed') setSheet('normal');
  game.select(id);
  renderPanel();
}

function renderAgent() {
  const a = agentById(state.view.id);
  if (!a) return backToTeam();
  const tab = state.view.tab;
  panel.innerHTML = `
    <div class="topnav">
      <button class="ghost" data-action="team">${esc(t('agent.back'))}</button>
      <button class="ghost" data-action="locate">📍 ${esc(t('agent.locate'))}</button>
    </div>
    <div class="agent-head">
      ${avatar(a)}
      <div class="meta">
        <h2>${esc(a.name)}</h2>
        <div id="agent-live"></div>
      </div>
    </div>
    <form id="task-form" class="box">
      <label for="task-prompt" style="margin-top:0">${esc(t('agent.giveTask', { name: a.name }))}</label>
      <textarea id="task-prompt" name="prompt" required placeholder="${esc(t('agent.placeholder'))}"></textarea>
      <div class="row" style="margin-top:8px">
        ${repeatSelect(t('agent.repeat'))}
        <button class="primary" type="submit">${esc(t('agent.assign'))}</button>
      </div>
    </form>
    <div class="tabs">
      ${['tasks', 'brain', ...(features.files ? ['files'] : [])].map((k) => `<button data-tab="${k}" class="${tab === k ? 'active' : ''}">${esc(t(`agent.${k}`))}</button>`).join('')}
    </div>
    <div id="tab-body"></div>`;
  renderAgentLive();
  if (tab === 'tasks') renderAgentTasks();
  if (tab === 'brain') renderBrain(a);
  if (tab === 'files') renderFiles(a);
  $('#task-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    await assignTask(a.id, e.target.prompt.value, Number(e.target.repeat.value));
    e.target.prompt.value = '';
  });
}

function renderAgentLive() {
  const el = $('#agent-live');
  const a = agentById(state.view.id);
  if (!el || !a) return;
  const live = a.live || {};
  el.innerHTML = `
    <div class="pills" style="margin-top:2px">${statusPill(live.status || 'idle')}<span class="pill">${esc(t(`roles.${a.role}`))}</span></div>
    <div class="activity">${esc(live.status !== 'idle' ? live.activity : t(features.tokens ? 'agent.stats' : 'agent.statsShort', { done: a.stats.done, failed: a.stats.failed, tokens: fmtTokens(a.stats.inputTokens + a.stats.outputTokens) }))}</div>`;
}

function renderAgentTasks() {
  const body = $('#tab-body');
  if (!body || state.view.tab !== 'tasks') return;
  const tasks = tasksFor(state.view.id);
  body.innerHTML = tasks.length
    ? `<div class="task-list">${tasks.map(taskRow).join('')}</div>`
    : `<p class="empty">${esc(t('agent.noTasks'))}</p>`;
}

function taskRow(task) {
  const from = task.from === 'you' ? '' : `<span>${esc(t('task.from', { who: agentById(task.from)?.name || task.from }))}</span>`;
  const repeat = task.repeatMinutes ? `<span>🔁 ${esc(t(`repeat.${task.repeatMinutes}`) || task.repeatMinutes + 'm')}</span>` : '';
  const when = task.status === 'queued' && task.nextRunAt > Date.now() ? relTime(task.nextRunAt) : relTime(task.createdAt);
  return `<button class="task-item" data-task="${task.id}">
    <div class="prompt">${esc(task.prompt)}</div>
    <div class="meta">${taskPill(task.status)}${repeat}${from}<span>${esc(when)}</span></div>
  </button>`;
}

function renderBrain(a) {
  const b = a.brain;
  const providerLabel = (p) => t(`brain.${p}`);
  $('#tab-body').innerHTML = `
    <form id="brain-form">
      <p class="hint" style="margin-top:10px">${esc(t('brain.using', { provider: providerLabel(b.effective.provider), model: b.effective.model || '—' }))}</p>
      ${features.providers ? providerFields(a) : ''}
      <label>${esc(t('brain.name'))}</label>
      <input name="name" value="${esc(b.name)}" placeholder="${esc(a.name)}" maxlength="24" />
      <label>${esc(t('brain.instructions'))}</label>
      <textarea name="instructions" placeholder="${esc(t('brain.instructionsHint'))}">${esc(b.instructions)}</textarea>
      <div class="row" style="margin-top:10px"><span></span><button class="primary" type="submit">${esc(t('brain.save'))}</button></div>
    </form>`;
  $('#brain-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const body = { name: f.name.value, instructions: f.instructions.value };
    if (features.providers) {
      Object.assign(body, { provider: f.provider.value, model: f.model.value, baseUrl: f.baseUrl.value });
      if (f.apiKey.value) body.apiKey = f.apiKey.value;
    }
    await saveAgentConfig(a.id, body);
  });
}

function providerFields(a) {
  const b = a.brain;
  return `
      <label>${esc(t('brain.provider'))}</label>
      <select name="provider">
        <option value="default">${esc(t('brain.default'))}</option>
        ${PROVIDERS.map((p) => `<option value="${p}" ${b.provider === p ? 'selected' : ''}>${esc(t(`brain.${p}`))}</option>`).join('')}
      </select>
      <label>${esc(t('brain.model'))}</label>
      <input name="model" value="${esc(b.model)}" placeholder="${esc(t('brain.modelHint'))}" list="model-suggestions" />
      <datalist id="model-suggestions">
        <option value="claude-opus-5-5"></option><option value="claude-sonnet-5-5"></option><option value="claude-haiku-5-5"></option>
      </datalist>
      <label>${esc(t('brain.apiKey'))}</label>
      <div class="keyrow">
        <input name="apiKey" type="password" autocomplete="off" placeholder="${esc(b.apiKeySet ? t('brain.keySet') : '')}" />
        ${b.apiKeySet ? `<button type="button" data-action="clear-agent-key">${esc(t('settings.clear'))}</button>` : ''}
      </div>
      <label>${esc(t('brain.baseUrl'))}</label>
      <input name="baseUrl" value="${esc(b.baseUrl)}" placeholder="https://openrouter.ai/api/v1" />`;
}

async function saveAgentConfig(id, body) {
  try {
    const view = await api(`/api/agents/${id}/config`, { method: 'PUT', body });
    replaceAgent(view);
    toast(t('brain.saved'));
    renderPanel();
  } catch (err) {
    toast(err.message);
  }
}

async function renderFiles(a) {
  const body = $('#tab-body');
  body.innerHTML = '<p class="empty">…</p>';
  try {
    const files = await api(`/api/agents/${a.id}/notes`);
    if (state.view.name !== 'agent' || state.view.tab !== 'files' || state.view.id !== a.id) return;
    body.innerHTML = files.length
      ? `<div class="task-list">${files.map((f) => `<button class="file" data-file="${esc(f.name)}"><span>📄 ${esc(f.name)}</span><small>${esc(relTime(f.modified))}</small></button>`).join('')}</div>`
      : `<p class="empty">${esc(t('agent.noFiles'))}</p>`;
  } catch (err) {
    body.innerHTML = `<p class="empty">${esc(err.message)}</p>`;
  }
}

async function openFile(agentId, name) {
  try {
    const note = await api(`/api/agents/${agentId}/notes/${encodeURIComponent(name)}`);
    $('#viewer-title').textContent = note.name;
    $('#viewer-body').innerHTML = /\.(md|txt)$/i.test(note.name) ? markdown(note.content) : `<pre>${esc(note.content)}</pre>`;
    $('#viewer').showModal();
  } catch (err) {
    toast(err.message);
  }
}

// ---------- task view ----------

async function openTask(id) {
  state.view = { name: 'task', id, agentId: state.tasks.get(id)?.agentId };
  state.openTask = null;
  renderPanel();
  try {
    state.openTask = await api(`/api/tasks/${id}`);
    if (state.view.name === 'task' && state.view.id === id) renderTaskDetails();
  } catch (err) {
    toast(err.message);
  }
}

function renderTask() {
  const task = state.tasks.get(state.view.id);
  if (!task) return backToTeam();
  const a = agentById(task.agentId);
  panel.innerHTML = `
    <div class="topnav"><button class="ghost" data-action="back-agent">${esc(t('task.back'))}</button></div>
    <div class="agent-head">${avatar(a)}<div class="meta"><h2>${esc(a.name)}</h2><div class="activity">${esc(t(`roles.${a.role}`))}</div></div></div>
    <div class="box md" style="white-space:pre-wrap">${esc(task.prompt)}</div>
    <div id="task-details"></div>`;
  renderTaskDetails();
}

function renderTaskDetails() {
  const el = $('#task-details');
  const summary = state.tasks.get(state.view.id);
  if (!el || !summary) return;
  // Live summaries cut long results short; the full text comes with the opened task.
  const full = state.openTask?.id === summary.id && summary.resultTruncated ? { ...summary, result: state.openTask.result } : summary;
  const meta = [
    taskPill(summary.status),
    summary.runs ? `<span class="pill">${esc(t('task.runs', { n: summary.runs }))}</span>` : '',
    summary.repeatMinutes ? `<span class="pill">🔁 ${esc(t(`repeat.${summary.repeatMinutes}`))}</span>` : '',
    summary.repeatMinutes && summary.status === 'queued' ? `<span class="pill">${esc(t('task.next', { time: relTime(summary.nextRunAt) }))}</span>` : '',
  ].join(' ');
  const running = summary.status === 'running';
  const actions = [
    running || summary.status === 'queued' ? `<button data-action="cancel-task">⏹ ${esc(t('task.cancel'))}</button>` : '',
    !running ? `<button data-action="retry-task">↻ ${esc(t('task.retry'))}</button>` : '',
    `<button class="danger" data-action="delete-task">🗑 ${esc(t('task.delete'))}</button>`,
  ].join('');
  let result = '';
  if (full.result) result = `<h3>${esc(t('task.result'))}</h3><div class="box md">${markdown(full.result)}</div>`;
  else if (running) result = `<p class="hint" style="margin-top:12px">⏳ ${esc(t('task.waiting'))}</p>`;
  else if (summary.status === 'queued') result = `<p class="hint" style="margin-top:12px">${esc(t('task.queuedMsg'))}</p>`;
  if (summary.error) result += `<h3>${esc(t('task.error'))}</h3><div class="box" style="color:var(--bad)">${esc(t(summary.error))}</div>`;
  const log = state.openTask?.id === summary.id ? state.openTask.log : [];
  el.innerHTML = `
    <div class="pills">${meta}</div>
    <div class="pills">${actions}</div>
    ${result}
    <h3>${esc(t('task.log'))}</h3>
    <div class="box log" id="task-log">${log.map(logLine).join('')}</div>`;
  const logEl = $('#task-log');
  logEl.scrollTop = logEl.scrollHeight;
}

function logLine(e) {
  return `<div><time>${esc(clockTime(e.t))}</time><span class="k-${esc(e.kind)}">${esc(e.text)}</span></div>`;
}

// ---------- actions ----------

async function assignTask(agentId, prompt, repeatMinutes) {
  if (!prompt.trim()) return;
  try {
    const task = await api(`/api/agents/${agentId}/tasks`, { method: 'POST', body: { prompt, repeatMinutes } });
    state.tasks.set(task.id, task);
    toast(t('toast.assigned', { name: agentById(agentId)?.name }));
    refresh();
  } catch (err) {
    toast(err.message);
  }
}

function backToTeam() {
  state.view = { name: 'team' };
  game.select(null);
  renderPanel();
}

function replaceAgent(view) {
  const i = state.agents.findIndex((a) => a.id === view.id);
  if (i >= 0) state.agents[i] = view;
  game.setAgents(state.agents);
  updateGameLabels();
}

panel.addEventListener('click', async (e) => {
  const target = e.target.closest('[data-agent],[data-task],[data-tab],[data-file],[data-action]');
  if (!target) return;
  if (target.dataset.agent) return openAgent(target.dataset.agent);
  if (target.dataset.task) return openTask(target.dataset.task);
  if (target.dataset.tab) {
    state.view.tab = target.dataset.tab;
    return renderPanel();
  }
  if (target.dataset.file) return openFile(state.view.id, target.dataset.file);
  const action = target.dataset.action;
  try {
    if (action === 'team') backToTeam();
    if (action === 'locate') game.focus(state.view.id);
    if (action === 'back-agent') openAgent(state.view.agentId);
    if (action === 'clear-agent-key') await saveAgentConfig(state.view.id, { apiKey: null });
    if (action === 'cancel-task') await api(`/api/tasks/${state.view.id}/cancel`, { method: 'POST', body: {} });
    if (action === 'retry-task') await api(`/api/tasks/${state.view.id}/retry`, { method: 'POST', body: {} });
    if (action === 'delete-task') {
      const agentId = state.view.agentId;
      await api(`/api/tasks/${state.view.id}`, { method: 'DELETE' });
      state.tasks.delete(state.view.id);
      openAgent(agentId);
    }
  } catch (err) {
    toast(err.message);
  }
});

$('#btn-pause').addEventListener('click', async () => {
  try {
    const res = await api('/api/pause', { method: 'POST', body: { paused: !state.paused } });
    state.paused = res.paused;
    renderTop();
  } catch (err) {
    toast(err.message);
  }
});
$('#btn-recenter').addEventListener('click', () => game.resetCamera());
$('#btn-ipad').addEventListener('click', openIpadDialog);
$('#btn-ipad').hidden = !features.ipad;
$('#banners').addEventListener('click', async (e) => {
  const action = e.target.closest('[data-notice-action]')?.dataset.noticeAction;
  if (!action) return;
  try {
    await api(`/api/${action}`, { method: 'POST', body: {} });
  } catch (err) {
    toast(err.message);
  }
});
$('#viewer-close').addEventListener('click', () => $('#viewer').close());

const langSelect = $('#lang');
langSelect.innerHTML = Object.entries(LANGUAGES).map(([code, name]) => `<option value="${code}">${esc(name)}</option>`).join('');
langSelect.addEventListener('change', async () => {
  await setLanguage(langSelect.value);
  api('/api/settings', { method: 'PUT', body: { language: langSelect.value } }).catch((err) => toast(err.message));
});

async function setLanguage(code) {
  langSelect.value = code;
  await loadLanguage(code);
  updateGameLabels();
  renderTop();
  renderPanel();
}

// ---------- settings dialog ----------

function keyField(name, label, isSet, fromEnv) {
  const hint = isSet ? t('settings.keySaved') : fromEnv ? t('settings.keyEnv') : '';
  return `<label>${esc(label)}</label>
    <div class="keyrow">
      <input name="${name}" type="password" autocomplete="off" placeholder="${esc(hint)}" />
      ${isSet ? `<button type="button" data-clear="${name}">${esc(t('settings.clear'))}</button>` : ''}
    </div>`;
}

function openSettings() {
  const s = state.settings;
  const dlg = $('#settings');
  dlg.innerHTML = `
    <form method="dialog" id="settings-form">
      <div class="dialog-body">
        <h2>⚙️ ${esc(t('settings.title'))}</h2>
        ${features.providers ? providerSettings(s) : accountSettings(s)}
      </div>
      <div class="dialog-foot">
        <button value="cancel" formnovalidate>${esc(t('settings.close'))}</button>
        <button class="primary" value="save">${esc(t('settings.save'))}</button>
      </div>
    </form>`;
  bindSettingsForm(dlg);
  dlg.showModal();
}

// Settings when the agents run on Claude through the viewer's own account.
function accountSettings(s) {
  return `
        <p class="hint" style="margin-top:8px">${esc(t('settings.accountNote'))}</p>
        <label>${esc(t('settings.depth'))}</label>
        <select name="modelTier">${['quick', 'default', 'complex'].map((d) => `<option value="${d}" ${s.modelTier === d ? 'selected' : ''}>${esc(t(`depth.${d}`))}</option>`).join('')}</select>`;
}

function providerSettings(s) {
  return `
        <h3>${esc(t('settings.brain'))}</h3>
        <label>${esc(t('settings.provider'))}</label>
        <select name="defaultProvider">
          <option value="auto">${esc(t('settings.auto'))}</option>
          ${PROVIDERS.map((p) => `<option value="${p}" ${s.defaultProvider === p ? 'selected' : ''}>${esc(t(`brain.${p}`))}</option>`).join('')}
        </select>
        <label>${esc(t('settings.model'))}</label>
        <input name="defaultModel" value="${esc(s.defaultModel)}" placeholder="${esc(t('brain.modelHint'))}" list="model-suggestions-s" />
        <datalist id="model-suggestions-s"><option value="claude-opus-5-5"></option><option value="claude-sonnet-5-5"></option><option value="claude-haiku-5-5"></option></datalist>
        <h3>${esc(t('settings.keys'))}</h3>
        ${keyField('anthropicApiKey', t('settings.anthropicKey'), s.anthropicApiKeySet, s.anthropicApiKeyFromEnv)}
        ${keyField('openaiApiKey', t('settings.openaiKey'), s.openaiApiKeySet, s.openaiApiKeyFromEnv)}
        <label>${esc(t('settings.openaiBase'))}</label>
        <input name="openaiBaseUrl" value="${esc(s.openaiBaseUrl)}" />
        <label>${esc(t('settings.compatibleBase'))}</label>
        <input name="compatibleBaseUrl" value="${esc(s.compatibleBaseUrl)}" placeholder="https://openrouter.ai/api/v1" />
        ${keyField('compatibleApiKey', t('settings.compatibleKey'), s.compatibleApiKeySet, false)}
        <h3>${esc(t('settings.work'))}</h3>
        <div class="row">
          <div><label>${esc(t('settings.effort'))}</label>
            <select name="effort">${['low', 'medium', 'high', 'xhigh', 'max'].map((e) => `<option ${s.effort === e ? 'selected' : ''}>${e}</option>`).join('')}</select></div>
          <div><label>${esc(t('settings.maxSteps'))}</label><input name="maxSteps" type="number" min="1" max="100" value="${esc(s.maxSteps)}" /></div>
        </div>
        <p class="note">🔒 ${esc(t('settings.note'))}</p>`;
}

function bindSettingsForm(dlg) {
  const form = $('#settings-form');
  const cleared = new Set();
  form.addEventListener('click', (e) => {
    const name = e.target.dataset?.clear;
    if (!name) return;
    cleared.add(name);
    e.target.disabled = true;
    form[name].placeholder = '';
  });
  form.addEventListener('submit', async (e) => {
    if (e.submitter?.value !== 'save') return;
    e.preventDefault();
    const body = {};
    for (const el of form.elements) {
      if (!el.name) continue;
      if (el.type === 'password') {
        if (el.value) body[el.name] = el.value;
        else if (cleared.has(el.name)) body[el.name] = null;
      } else body[el.name] = el.value;
    }
    try {
      state.settings = await api('/api/settings', { method: 'PUT', body });
      dlg.close();
      toast(t('settings.saved'));
    } catch (err) {
      toast(err.message);
    }
  });
}
$('#btn-settings').addEventListener('click', openSettings);

// ---------- iPad / other devices ----------

async function openIpadDialog() {
  const dlg = $('#ipad');
  let info = { lan: false };
  try {
    info = await api('/api/connect');
  } catch (err) {
    toast(err.message);
  }
  const homeScreen = `<h3>${esc(t('ipad.homeTitle'))}</h3>
    <ol class="steps"><li>${esc(t('ipad.home1'))}</li><li>${esc(t('ipad.home2'))}</li><li>${esc(t('ipad.home3'))}</li></ol>`;
  let body;
  if (info.lan && info.urls?.length) {
    const [main, ...others] = info.urls;
    body = `
      <p class="hint">${esc(t('ipad.scan'))}</p>
      <div class="ipad-qr">${main.qr}</div>
      <div class="ipad-url">${esc(main.url)}</div>
      ${others.length ? `<p class="note">${esc(t('ipad.others'))}</p>${others.map((u) => `<div class="ipad-url" style="margin-top:6px">${esc(u.url)} <small>(${esc(u.name)})</small></div>`).join('')}` : ''}
      <p class="note">${esc(t('ipad.sameWifi'))}</p>
      ${homeScreen}`;
  } else {
    body = `
      <p class="hint">${esc(t('ipad.localOnly'))}</p>
      <ol class="steps">
        <li>${esc(t('ipad.step1'))}</li>
        <li>${t('ipad.step2', { cmd: '<code class="cmd">npm run ipad</code>' })}</li>
        <li>${esc(t('ipad.step3'))}</li>
      </ol>
      ${homeScreen}`;
  }
  dlg.innerHTML = `
    <div class="dialog-body"><h2>📱 ${esc(t('ipad.title'))}</h2>${body}</div>
    <div class="dialog-foot"><button class="primary" value="close">${esc(t('settings.close'))}</button></div>`;
  dlg.querySelector('button[value=close]').addEventListener('click', () => dlg.close());
  dlg.showModal();
}

// ---------- bottom sheet (iPad portrait, phones) ----------

function setSheet(mode) {
  document.body.dataset.sheet = mode;
}
$('#sheet-handle').addEventListener('click', () => {
  setSheet(document.body.dataset.sheet === 'normal' ? 'collapsed' : 'normal');
});
// Give the on-screen keyboard room: typing a task expands the sheet.
panel.addEventListener('focusin', (e) => {
  if (SHEET_QUERY.matches && e.target.matches('input, textarea')) setSheet('expanded');
});
panel.addEventListener('focusout', (e) => {
  if (SHEET_QUERY.matches && !panel.contains(e.relatedTarget) && document.body.dataset.sheet === 'expanded') setSheet('normal');
});
// Stop Safari from zooming the whole page on pinch (the map handles pinch itself).
for (const type of ['gesturestart', 'gesturechange']) document.addEventListener(type, (e) => e.preventDefault());

// ---------- rendering & live updates ----------

function renderPanel() {
  if (state.view.name === 'team') renderTeam();
  else if (state.view.name === 'agent') renderAgent();
  else if (state.view.name === 'task') renderTask();
  applyStatic(panel);
}

// Update the parts that change with live events without wiping form inputs.
function refresh() {
  renderTop();
  if (state.view.name === 'team') renderAgentList();
  if (state.view.name === 'agent') {
    renderAgentLive();
    renderAgentTasks();
  }
  if (state.view.name === 'task') renderTaskDetails();
}

function applySnapshot(snap) {
  state.agents = snap.agents;
  state.tasks = new Map(snap.tasks.map((x) => [x.id, x]));
  state.settings = snap.settings;
  state.paused = snap.paused;
  game.setAgents(state.agents);
  for (const a of state.agents) game.setStatus(a.id, a.live?.status || 'idle');
  updateGameLabels();
}

function connect() {
  subscribe(async (name, data) => {
    switch (name) {
      case 'snapshot': {
        const firstLoad = !state.agents.length;
        applySnapshot(data);
        state.connected = true;
        if (firstLoad || langSelect.value !== state.settings.language) await setLanguage(state.settings.language || 'en');
        else {
          renderTop();
          renderPanel();
        }
        break;
      }
      case 'agent': {
        const a = agentById(data.id);
        if (!a) return;
        a.live = { status: data.status, activity: data.activity, taskId: data.taskId };
        if (data.stats) a.stats = data.stats;
        game.setStatus(a.id, data.status);
        refresh();
        break;
      }
      case 'agentConfig':
        replaceAgent(data);
        refresh();
        break;
      case 'task': {
        const task = data;
        if (task.deleted) state.tasks.delete(task.id);
        else {
          const prev = state.tasks.get(task.id);
          state.tasks.set(task.id, task);
          const agentName = agentById(task.agentId)?.name;
          const finished = prev?.status === 'running' && task.status !== 'running';
          if (finished && task.lastOutcome === 'done') toast(t('toast.done', { name: agentName }));
          if (finished && task.lastOutcome === 'failed') toast(t('toast.failed', { name: agentName }));
          if (finished && state.openTask?.id === task.id) {
            api(`/api/tasks/${task.id}`).then((full) => {
              state.openTask = full;
              refresh();
            });
          }
        }
        refresh();
        break;
      }
      case 'log': {
        const { taskId, entry } = data;
        if (state.openTask?.id !== taskId) return;
        state.openTask.log.push(entry);
        const logEl = $('#task-log');
        if (logEl) {
          logEl.insertAdjacentHTML('beforeend', logLine(entry));
          logEl.scrollTop = logEl.scrollHeight;
        }
        break;
      }
      case 'notes':
        if (state.view.name === 'agent' && state.view.id === data.agentId && state.view.tab === 'files') renderFiles(agentById(data.agentId));
        break;
      case 'paused':
        state.paused = data.paused;
        renderTop();
        break;
      case 'notices':
        state.notices = data;
        renderTop();
        break;
      case 'connected':
        state.connected = true;
        renderTop();
        break;
      case 'disconnected':
        state.connected = false;
        renderTop();
        break;
    }
  });
}

function layout() {
  const sheet = SHEET_QUERY.matches;
  game.setInsets(sheet ? 0 : panelWrap.offsetWidth + 24, sheet ? panelWrap.offsetHeight + 16 : 0);
}
window.addEventListener('resize', layout);
new ResizeObserver(layout).observe(panelWrap);
setSheet('normal');

updateClock();
setInterval(updateClock, 15000);
setInterval(() => {
  if (state.view.name !== 'task') refresh(); // keep relative times fresh
}, 30000);
await loadLanguage('en');
layout();
connect();
