import { renderWardrobe, startDesign, studioPortrait, preparePortraits } from './character-studio.js';
import { icon, installIcons } from './interface-icons.js';
import { WalkHud, WorldCard } from './world-card.js';
import { PLACES } from './world-things.js';
import { Game } from './game.js';
import { LANGUAGES, applyStatic, loadLanguage, t } from './i18n.js';
import { api, apiBlob, apiStream, features, subscribe, uploadFile, downloadFile, sendFile, signOut, whoAmI } from './transport.js';
import { levelOf, modelName } from './models.js';
import { markdown, esc } from './markdown.js';
import { charStyle, drawCharacter, portrait, setCharStyle, skinOf } from './sprites.js';
import { THEMES, THEME_IDS, themeById } from './themes.js';
import { plain, quantizeCanvas, setTheme, themed } from './tint.js';
import { drawSkyLife, paintSky } from './atmosphere.js';
import { play, setSound, soundOn, resumeIfOn } from './sound.js';
import { SECTORS, ENGINE_JOBS, BUSINESS_FIELDS, engineJobSettings, runsPerDay } from './sectors.js';
import { LOCAL_TYPES, localType, localTypeUrl } from './localtypes.js';
import { Attachments, draggedFiles, fileIcon, sizeText } from './attach.js';
import { CURRENCIES, EARNING_SOURCES, earningsCsv } from './earnings.js';
import { MISSIONS, MISSION_CATS, missionById, missionSteps } from './missions.js';
import { canListen, canSpeak, inWindow, listen, onSpeaking, parseCommand, saveVoicePrefs, speak, speakingId, stopSpeaking, voicePrefs, voices } from './voice.js';

const REPEATS = [0, 15, 60, 360, 1440, 10080];
const CLOCK_SCHEDULES = ['daily', 'weekdays', 'weekly'];
const PRIORITIES = ['normal', 'high', 'urgent'];
const WORKING = new Set(['thinking', 'searching', 'browsing', 'writing', 'reading', 'delegating', 'waiting', 'running', 'studying', 'asking', 'checking']);
// How a model answers: it thinks first (medium), or answers straight away (low, faster).
const EFFORTS = ['auto', 'medium', 'low'];
const ABILITIES = [
  ['web', '🌐'], ['watch', '🔔'], ['files', '📎'], ['library', '📚'], ['team', '🤝'], ['memory', '🧠'], ['calc', '🧮'], ['ask', '❓'], ['apps', '⚒️'], ['publish', '📤'], ['earnings', '💵'], ['documents', '📂'], ['images', '🎨'],
  ['browser', '🧭'], ['accounts', '🔑'], ['terminal', '⌨️'], ['localweb', '🗺️'],
];
const MAX_CHAIN_STEPS = 3;
const PAGE = { results: 60, quest: 100, agent: 60 }; // rows a long list shows before "Show more"

// The task list counts its changes, so the lists made from it are built again
// only when something changed (with hundreds of tasks, building them several
// times a second while the team works made typing and scrolling stutter).
// Agent names and colours, shown on the lists too, count as a change.
let dataVersion = 0;
const dataChanged = () => dataVersion++;
class TaskMap extends Map {
  set(key, value) {
    dataVersion++;
    return super.set(key, value);
  }
  delete(key) {
    dataVersion++;
    return super.delete(key);
  }
  clear() {
    dataVersion++;
    super.clear();
  }
}
// fn's answer, worked out again only after the data changed.
function memo(fn) {
  let at = -1;
  let value;
  return () => {
    if (at !== dataVersion) {
      value = fn();
      at = dataVersion;
    }
    return value;
  };
}
// Sets an element's HTML only when it is different: same-looking updates
// leave the page (and anything being clicked or scrolled) alone.
function setHtml(el, html) {
  if (!el || el._html === html) return false;
  el.innerHTML = html;
  el._html = html;
  return true;
}

const state = {
  agents: [],
  tasks: new TaskMap(),
  settings: {},
  paused: false,
  view: { name: 'team' },
  openTask: null, // full task (with log) shown in the task view
  connected: false,
  debugPending: null, // task id the AI debugger is working on
  notices: [], // extra banners from the transport: [{key, vars?, action?, actionKey?, bad?}]
  aiReady: true, // false until a model is chosen for the team
  achievements: {},
  libraryCount: 0,
  drafts: new Map(), // task id -> the answer being written
  portraits: new Map(),
  quest: { filter: 'all', agent: '', query: '', results: null, limit: PAGE.quest },
  results: { filter: 'new', agent: '', query: '', limit: PAGE.results }, // the results board
  agentLimit: PAGE.agent, // rows on an agent's task list
  feed: [], // the team's latest steps: [{ t, kind, text, taskId, agentId }]
  feedOpen: false, // the live feed at the bottom is opened up
  bubbles: true, // what each agent is doing, shown above it on the map
  missionCat: 'money',
  mission: null, // the mission whose form is open
  research: null, // the Research Lab's projects (loaded from the server)
  training: null, // every agent's skills and trainings
  usage: null, // the AI usage page
  host: null, // the local AI's host: { phase, model, loaded, pulls, setup… } (server/host.js)
  earnings: null, // { list, summary } from the earnings tracker
  armed: new Map(), // two-tap confirmations: key -> timer
  minimap: true,
};

const $ = (sel, root = document) => root.querySelector(sel);
const panel = $('#panel');
installIcons();
// The places on the rail are 3D things while the headquarters is in 3D
// (rail3d.js); without it, or if they can't be drawn, the line icons stay.
let rail3d = null;
async function railIn3d() {
  const wanted = () => document.documentElement.hasAttribute('data-view3d');
  try {
    if (wanted() && !rail3d) {
      const { Rail3D } = await import('./rail3d.js');
      rail3d ||= new Rail3D($('#toolbar'));
    }
    if (wanted()) rail3d.show();
    else rail3d?.hide();
  } catch (err) {
    console.warn('The rail stays flat:', err);
    rail3d?.hide();
  }
}
new MutationObserver(() => {
  railIn3d();
  if ($('#looks').open) drawLooks(); // (the first start: the window is open before the 3D view is ready)
  if (document.documentElement.hasAttribute('data-view3d')) {
    preparePortraits(state.agents).then(ok => { if (ok && state.view.name === 'team') renderRoster(); });
  }
}).observe(document.documentElement, { attributes: true, attributeFilter: ['data-view3d'] });
const panelWrap = $('#panel-wrap');
const SHEET_QUERY = matchMedia('(max-width: 760px), (orientation: portrait) and (max-width: 1100px)');

// ---------- graphics: how the headquarters is drawn on this device ----------
// 'auto' (what suits this device's graphics card: 3D, or the 2.5D hall when
// it draws without one or can't draw 3D; a step down when the map draws
// slowly), '3d' (High: the realistic 3D headquarters), 'high' (Medium: the
// 2.5D hall), 'low' (the 2.5D hall with fewer frames and effects) or 'off'
// (no map: the panels take its place). The 3D view has its own detail
// (Auto, Full, Balanced, Fast). Both are kept on this device (they're about
// its drawing); ?graphics=off in the address sets it too.
const GRAPHICS = ['auto', '3d', 'high', 'low', 'off'];
const DETAIL3D = ['auto', '2', '1', '0'];
const GRAPHICS_ICON = { auto: '🪄', '3d': '🏙️', high: '🏛️', low: '🪶', off: '⏻' };
const graphics = { choice: 'auto', auto: '3d', why: '', offered: false, since: performance.now(), detail: 'auto', no3d: '' };
const stored = (key, list) => {
  try {
    const v = localStorage.getItem(key);
    return list.includes(v) ? v : null;
  } catch {
    return null; // (no storage here)
  }
};
const store = (key, value) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // (for this visit)
  }
};
graphics.choice = stored('hq-graphics', GRAPHICS) || 'auto';
graphics.detail = stored('hq-detail3d', DETAIL3D) || 'auto';
{
  const fromUrl = new URLSearchParams(location.search).get('graphics');
  if (GRAPHICS.includes(fromUrl)) {
    graphics.choice = fromUrl;
    store('hq-graphics', fromUrl);
  }
}

// This device's graphics card, once: its name, whether the browser draws
// WebGL in software (then the full map costs most of a processor core: a
// browser that would refuses WebGL when asked to fail on a major
// performance caveat, or its renderer's name says so) and whether it has
// WebGL 2 (the 3D headquarters needs it).
const gpu = probeGpu();
function probeGpu() {
  const out = { name: '', software: false, webgl2: false };
  const lose = (gl) => gl?.getExtension('WEBGL_lose_context')?.loseContext();
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2') || c.getContext('webgl') || c.getContext('experimental-webgl');
    if (!gl) {
      out.software = true;
      return out;
    }
    out.webgl2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    out.name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || '');
    lose(gl);
    const strict = document.createElement('canvas').getContext('webgl', { failIfMajorPerformanceCaveat: true });
    if (!strict) out.software = true;
    lose(strict);
    if (/swiftshader|llvmpipe|softpipe|software|basic render/i.test(out.name)) out.software = true;
  } catch {
    // (no answer: as if it had one)
  }
  return out;
}

// "ANGLE (Intel, Intel(R) UHD Graphics 620 (0x00005917) Direct3D11 vs_5_0 ps_5_0, D3D11)" -> "Intel(R) UHD Graphics 620"
function gpuName(raw = gpu.name) {
  let n = String(raw || '');
  const angle = n.match(/^ANGLE \((.*)\)$/);
  if (angle) {
    const parts = angle[1].split(', ');
    n = parts.length >= 2 ? parts[1] : parts[0];
  }
  return n.replace(/ANGLE Metal Renderer: /i, '').replace(/\s*\(0x[0-9a-f]+\)/gi, '').replace(/\s*Direct3D.*$/i, '').replace(/\/PCIe\/SSE2$/i, '').trim().slice(0, 64);
}

// What suits this device: Auto's start, and the picker's "recommended".
const suggestedGraphics = () => (gpu.software ? 'low' : !gpu.webgl2 || graphics.no3d ? 'high' : '3d');
function resetAuto() {
  graphics.auto = suggestedGraphics();
  graphics.why = gpu.software ? 'noGpu' : !gpu.webgl2 ? 'no3d' : graphics.no3d === 'lost' ? 'lost3d' : graphics.no3d ? 'no3d' : '';
  graphics.offered = false;
}
resetAuto();
const graphicsNow = () => (graphics.choice === 'auto' ? graphics.auto : graphics.choice);
const detailFor = (d) => (d === 'auto' ? 'auto' : Number(d));
document.documentElement.dataset.graphics = graphicsNow();

// the 3D headquarters' cards and what shows while one walks about (made below, once the page is ready)
let worldCard = null;
let walkHud = null;

const game = new Game($('#world'), {
  onSelect: (id) => openAgent(id),
  quality: graphicsNow(),
  canvas3d: $('#world3d'),
  labels3d: $('#world3d-labels'),
  detail3d: detailFor(graphics.detail),
  // the 3D view can't start here (no WebGL 2, it failed, or the graphics card
  // kept dropping it): the 2.5D hall stays, and the picker says why
  on3dFail: (reason) => {
    graphics.no3d = reason;
    if (graphics.choice === 'auto') resetAuto();
    else toast(t(reason === 'lost' ? 'graphics.lost3d' : 'graphics.no3d'));
    document.documentElement.dataset.graphics = game.quality;
    graphicsChanged();
  },
  on3dState: () => graphicsChanged(),
});

function setGraphics(choice) {
  graphics.choice = GRAPHICS.includes(choice) ? choice : 'auto';
  store('hq-graphics', graphics.choice);
  if (graphics.choice === '3d') graphics.no3d = ''; // (chosen: tried again)
  if (graphics.choice === 'auto') resetAuto(); // a fresh look at this device
  applyGraphics();
}

function setDetail3d(detail) {
  graphics.detail = DETAIL3D.includes(detail) ? detail : 'auto';
  store('hq-detail3d', graphics.detail);
  graphics.since = performance.now();
  game.setDetail3d(detailFor(graphics.detail));
}

function applyGraphics() {
  graphics.since = performance.now(); // (a moment to settle before Auto judges it)
  game.setQuality(graphicsNow());
  document.documentElement.dataset.graphics = game.quality;
  layout();
  graphicsChanged();
}

// The graphics changed (or the 3D view got further loading): the loading
// note on the map, and the picker in Settings when it's open.
function graphicsChanged() {
  const el = $('#world3d-loading');
  const loading = (game.loading3d || game.lostWaiting) && game.quality === '3d';
  el.hidden = !loading;
  if (loading) {
    const pct = Math.round(game.load3d * 100);
    el.querySelector('[data-load-text]').textContent = t('graphics.loading3d', { pct });
    el.querySelector('.w3-bar b').style.width = `${pct}%`;
  }
  $('#mapdock [data-tool="walk"]').hidden = !game.view3d;
  if (game.view3d && worldCard && !stored('hq-tip-3d', ['1'])) {
    // once on every device: that the building can be used
    store('hq-tip-3d', '1');
    toast(t('w3.tip'), { action: { label: t('w3.tipWalk'), run: () => game.view3d?.startWalk() } });
  }
  // (another setting was chosen, or the graphics card went away, while walking)
  if (!game.view3d && walkHud && document.documentElement.hasAttribute('data-walk')) game.onWalk(false);
  refreshGraphicsPicker();
}

// Auto: until the map can't keep up (fewer than 25 frames a second; the 3D
// view only once it's built and has turned its effects off), 3D, then the
// 2.5D hall, then Low; if even Low can't keep up, offer to turn the map off.
setInterval(() => {
  if (graphics.choice !== 'auto' || document.hidden || game.loading3d || performance.now() - graphics.since < 5000) return;
  const gap = game.frameGap();
  if (!gap) return;
  if (graphics.auto === '3d') {
    if (!game.view3d || gap <= 40 || game.effects3d() !== 0) return;
    graphics.auto = 'high';
    graphics.why = 'slow3d';
    applyGraphics();
    toast(t('graphics.auto2d'));
  } else if (graphics.auto === 'high' && gap > 40) {
    graphics.auto = 'low';
    graphics.why = 'slow';
    applyGraphics();
    toast(t('graphics.autoLow'), { action: { label: t('graphics.turnOff'), run: () => setGraphics('off') } });
  } else if (graphics.auto === 'low' && gap > 110 && !graphics.offered) {
    graphics.offered = true;
    toast(t('graphics.stillSlow'), { action: { label: t('graphics.turnOff'), run: () => setGraphics('off') } });
  }
}, 2500);
// the look used last on this device, until the server says (no flash of the other colours)
try {
  const saved = localStorage.getItem('hq-skin');
  if (saved) {
    document.documentElement.dataset.skin = themeById(saved).id;
    setCharStyle(themeById(saved));
    setTheme(saved);
  }
} catch {
  // (no storage here)
}
game.attachMinimap($('#minimap'));

try {
  state.minimap = localStorage.getItem('hq-minimap') !== 'off';
  state.feedOpen = localStorage.getItem('hq-feed') === 'open';
  state.bubbles = localStorage.getItem('hq-bubbles') !== 'off';
} catch {
  // keep the defaults
}
game.setBubbles(state.bubbles);

// ---------- helpers ----------

const MAX_TOASTS = 3;
// action: { label, run } adds a button (e.g. "Open" on a finished task).
function toast(text, { gold = false, html = false, action = null } = {}) {
  const el = document.createElement('div');
  el.className = `toast${gold ? ' gold' : ''}${action ? ' has-action' : ''}`;
  const body = document.createElement('span');
  if (html) body.innerHTML = text;
  else body.textContent = text;
  el.append(body);
  if (action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = action.label;
    button.addEventListener('click', () => {
      el.remove();
      action.run();
    });
    el.append(button);
  }
  const box = $('#toasts');
  box.append(el);
  // when the whole team finishes at once, only the newest few stay up
  while (box.children.length > MAX_TOASTS) box.firstElementChild.remove();
  setTimeout(() => el.remove(), action ? 9000 : gold ? 5200 : 3800);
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
const formats = new Map();
// A date in the page's language (page = false: the browser's own). The
// formatters are kept: making one for every date slowed long lists down.
function fmtDate(ts, options, page = true) {
  const lang = page ? document.documentElement.lang || undefined : undefined;
  const key = `${lang}|${JSON.stringify(options)}`;
  if (!formats.has(key)) formats.set(key, new Intl.DateTimeFormat(lang, options));
  return formats.get(key).format(ts);
}
const DATE_TIME = { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' };
function clockTime(ts) {
  return fmtDate(ts, { hour: '2-digit', minute: '2-digit' }, false);
}
function fmtTokens(n) {
  return n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n || 0);
}
const money = (usd) => `$${(usd || 0) < 1 ? (usd || 0).toFixed(3) : usd.toFixed(2)}`; // what the same work would cost online

function statusBadge(status) {
  const cls = status === 'asking' ? 'gold' : WORKING.has(status) ? 'busy' : status === 'done' ? 'ok' : status === 'error' ? 'bad' : '';
  return `<span class="badge ${cls}">${esc(t(`status.${status}`))}</span>`;
}
function taskBadge(task) {
  if (task.question && !task.question.answer) return `<span class="badge gold">❓ ${esc(t('task.status.asking'))}</span>`;
  const cls = { running: 'busy', done: 'ok', failed: 'bad', queued: 'warn' }[task.status] || '';
  return `<span class="badge ${cls}">${esc(t(`task.status.${task.status}`))}</span>`;
}
function priorityBadge(task) {
  if (!task.priority || task.priority === 'normal') return '';
  return `<span class="badge ${task.priority === 'urgent' ? 'bad' : 'warn'}">${task.priority === 'urgent' ? '🔥' : '⬆️'} ${esc(t(`priority.${task.priority}`))}</span>`;
}

function repeatLabel(minutes) {
  const key = `repeat.${minutes}`;
  return t(key) === key ? `${minutes} min` : t(key);
}
function weekday(day) {
  const d = new Date(2024, 0, 7 + Number(day)); // 7 Jan 2024 was a Sunday
  return d.toLocaleDateString(document.documentElement.lang || undefined, { weekday: 'long' });
}
function scheduleLabel(task) {
  if (task.schedule) {
    const { kind, time, day } = task.schedule;
    return t(`schedule.${kind}`, { time, day: kind === 'weekly' ? weekday(day) : '' });
  }
  return task.repeatMinutes ? repeatLabel(task.repeatMinutes) : '';
}

// Agents level up as they finish tasks: 1 → Lv 2, 4 → Lv 3, 9 → Lv 4 …
function xp(done = 0) {
  const level = levelOf(done);
  const from = (level - 1) ** 2;
  const to = level ** 2;
  return { level, pct: Math.round(((done - from) / Math.max(1, to - from)) * 100) };
}

function ideasFor(a) {
  const key = `ideas.${a.id}`;
  const text = t(key);
  return text === key ? [] : text.split('|').map((s) => s.trim()).filter(Boolean);
}

function classTitle(a) {
  return `${t(`classes.${a.id}`)} · ${t(`roles.${a.role}`)}`;
}

function portraitOf(a) {
  if (document.documentElement.dataset.skin === 'classic' || a.brain?.wardrobe?.length) {
    return studioPortrait(Math.max(0, state.agents.findIndex(x => x.id === a.id)), a);
  }
  const key = `${a.id}:${a.color}`;
  if (!state.portraits.has(key)) {
    try {
      const index = state.agents.findIndex((x) => x.id === a.id);
      state.portraits.set(key, portrait({ ...a, skin: skinOf(Math.max(0, index)) }, 96));
    } catch {
      state.portraits.set(key, '');
    }
  }
  return state.portraits.get(key);
}
function avatar(a, big = false) {
  return `<img class="portrait${big ? ' big' : ''}" src="${portraitOf(a)}" alt="" style="--hue:${esc(a.color)}" />`;
}

// Every task, newest first, and each agent's (shared lists: copy before changing).
const tasksByAge = memo(() => [...state.tasks.values()].sort((a, b) => b.createdAt - a.createdAt));
const tasksByAgent = memo(() => {
  const out = new Map();
  for (const task of tasksByAge()) {
    if (!out.has(task.agentId)) out.set(task.agentId, []);
    out.get(task.agentId).push(task);
  }
  return out;
});
function tasksFor(agentId) {
  return tasksByAgent().get(agentId) || [];
}

// The place that's open is lit on the rail.
function markPlace() {
  const place = { localai: 'localai', team: 'team', wardrobe: 'team', agent: 'team', task: 'team', live: 'live', results: 'results', questlog: 'questlog', missions: 'missions', research: 'research', engine: 'engine', training: 'training', usage: 'usage', library: 'library', server: 'server', terminal: 'terminal', chat: 'chat', web: 'web' }[state.view.name];
  for (const b of document.querySelectorAll('#toolbar [data-tool]')) b.classList.toggle('active', b.dataset.tool === place);
}

// ---------- what the agents are doing ----------

const FEED_MAX = 200;
// The icon of a step: its tool, or what kind of line it is.
const TOOL_ICONS = {
  web_search: '🔎', fetch_url: '🌐', web_fetch: '🌐', watch_page: '🔔', calculate: '🧮', publish: '📤', save_note: '💾', read_note: '📖', list_notes: '🗂️',
  library_list: '📚', library_search: '📚', library_read: '📚', library_write: '📚', delegate_task: '📨', wait_for_teammates: '⏳', ask_user: '❓',
  record_earning: '💵', remember: '🧠', run_app: '⚒️',
};
const KIND_ICONS = { thought: '💭', info: '•', error: '⚠️', result: '✅', tool: '🔧' };
const stepTool = (e) => (e.kind === 'tool' ? String(e.text).match(/^([a-z_]+)/)?.[1] || '' : '');
const logIcon = (e) => (e.kind === 'tool' ? TOOL_ICONS[stepTool(e)] || '🔧' : KIND_ICONS[e.kind] || '•');
// A step in words: "web_search: etsy planners" becomes "Searched: etsy planners".
function stepHtml(e) {
  if (e.kind !== 'tool') return esc(t(e.text));
  const m = String(e.text).match(/^([a-z_]+)( \(before starting\))?: ?([\s\S]*)$/);
  if (!m) return esc(e.text);
  const key = `step.${m[1]}`;
  const verb = t(key) === key ? m[1] : t(key);
  return `<b>${esc(verb)}</b>${m[3] ? ` ${esc(m[3])}` : ''}`;
}
const isWorking = (a) => WORKING.has(a?.live?.status);
// A writing speed worth showing (tokens a second): not 0, not impossibly fast.
const realTps = (v) => (v > 0 && v < 5000 ? v : 0);
// What an agent is doing, for its label on the map (null when it isn't working).
function activityOf(a) {
  const live = a.live || {};
  if (!isWorking(a) || !live.activity) return null;
  return { text: t(live.activity), step: live.step || 0, max: live.maxSteps || 0, tps: realTps(live.tps) };
}
// "Step 3 of 25 · 38 t/s"
function stepText(live) {
  if (!live?.maxSteps) return '';
  return [t('live.step', { n: live.step || 0, of: live.maxSteps }), realTps(live.tps) ? `${Math.round(live.tps)} t/s` : ''].filter(Boolean).join(' · ');
}
const stepPct = (live) => (live?.maxSteps ? Math.max(4, Math.min(100, Math.round(((live.step || 0) / live.maxSteps) * 100))) : 0);
// Queued and due now (a recurring or scheduled task waiting for its time isn't).
const waiting = (x) => x.status === 'queued' && !(x.nextRunAt > Date.now());

function questions() {
  return [...state.tasks.values()].filter((x) => x.question && !x.question.answer);
}

// A destructive button asks to be tapped twice (dialogs like confirm()
// don't work in every place this page runs).
function armed(key, button) {
  if (state.armed.has(key)) {
    clearTimeout(state.armed.get(key));
    state.armed.delete(key);
    return true;
  }
  const original = button.innerHTML;
  button.classList.add('armed');
  button.textContent = t('confirm.again');
  state.armed.set(key, setTimeout(() => {
    state.armed.delete(key);
    button.classList.remove('armed');
    button.innerHTML = original;
  }, 3500));
  return false;
}

// ---------- top bar, toolbar & banners ----------

function renderTop() {
  const tasks = [...state.tasks.values()];
  const working = state.agents.filter((a) => WORKING.has(a.live?.status)).length;
  const queued = tasks.filter(waiting).length;
  const chipW = $('#chip-working');
  chipW.textContent = `${t('top.working', { n: working })}`;
  chipW.classList.toggle('on', working > 0);
  $('#chip-queued').textContent = `${t('top.queued', { n: queued })}`;
  const chipDone = $('#chip-done');
  chipDone.textContent = `${t('top.done', { n: state.agents.reduce((s, a) => s + (a.stats?.done || 0), 0) })}`;
  chipDone.title = t('results.title');
  renderHostChip();
  renderMe();
  const pause = $('#btn-pause');
  pause.innerHTML = `<span aria-hidden="true">${icon(state.paused ? 'play' : 'pause')}</span> <span class="label">${esc(t(state.paused ? 'top.resume' : 'top.pause'))}</span>`;
  pause.title = t(state.paused ? 'top.resume' : 'top.pause');
  pause.setAttribute('aria-label', pause.title);
  $('#btn-settings').setAttribute('aria-label', t('top.settings'));

  const active = tasks.filter((x) => x.status === 'running' || (x.question && !x.question.answer)).length;
  const countActive = $('#count-active');
  countActive.hidden = !features.questlog || !active;
  countActive.textContent = String(active);
  const fresh = unreadCount();
  const countNew = $('#count-new');
  countNew.hidden = !fresh;
  countNew.textContent = String(fresh);
  $('#toolbar [data-tool="results"]').classList.toggle('glow', fresh > 0);
  $('#toolbar [data-tool="upgrade"]').hidden = !features.upgrade;
  const unlocked = Object.keys(state.achievements || {}).length;
  const countTrophies = $('#count-trophies');
  countTrophies.hidden = !unlocked;
  countTrophies.textContent = String(unlocked);
  $('#count-host').hidden = !hostTrouble();
  $('#count-bunker').hidden = !features.bunker || !state.bunkerSnap?.trouble;
  const countWorking = $('#count-working');
  countWorking.hidden = !working;
  countWorking.textContent = String(working);
  markPlace();
  $('#mapdock [data-tool="sound"]').innerHTML = icon(soundOn() ? 'volume' : 'sound');
  $('#mapdock [data-tool="sound"]').classList.toggle('on', soundOn());
  $('#mapdock [data-tool="follow"]').classList.toggle('on', Boolean(game.followId));
  $('#mapdock [data-tool="minimap"]').classList.toggle('on', state.minimap);
  $('#mapdock [data-tool="bubbles"]').classList.toggle('on', state.bubbles);
  $('#feed').classList.toggle('busy', working > 0);
  if ($('#minimap').hidden !== !state.minimap) {
    $('#minimap').hidden = !state.minimap;
    document.body.classList.toggle('minimap-off', !state.minimap);
    layout(); // the live feed gets the room the minimap had
  }

  const banners = [];
  if (!state.connected) banners.push(`<div class="banner frame bad"><span>${esc(t('conn.lost'))}</span></div>`);
  if (state.paused) banners.push(`<div class="banner frame"><span>${esc(t('top.paused'))}</span></div>`);
  // outside work hours the team rests (urgent tasks still start)
  const hours = state.hours;
  if (features.workHours && hours?.on && !hours.open && !state.paused) {
    banners.push(`<div class="banner frame"><span>🌙 ${esc(t('hours.banner', { from: hours.from, to: hours.to }))}</span><button data-ui-action="settings">${esc(t('top.settings'))}</button></div>`);
  }
  // no internet, and the agents use the offline library (bunker mode)
  const bk = state.bunkerSnap;
  if (features.bunker && bk?.online === false && bk.ready && bk.mode !== 'off') {
    banners.push(`<div class="banner frame"><span>🛡️ ${esc(t('bunker.banner'))}</span><button data-ui-action="bunker">${esc(t('bunker.title'))}</button></div>`);
  }
  const hostSays = hostBanners();
  banners.push(...hostSays);
  if (features.setup && !state.aiReady && !hostSays.length) {
    banners.push(`<div class="banner frame bad"><span>🔌 ${esc(t('setup.banner'))}</span><button class="primary" data-ui-action="setup">${esc(t('setup.open'))}</button></div>`);
  }
  // the AI isn't answering: say so, and that the work waits and tries again
  // (the host's own banner already says it when the local AI is the reason)
  const h = state.health;
  if (h && Date.now() - h.at < 30 * 60_000 && state.aiReady && !(hostTrouble() && ['err.localDown', 'err.network', 'err.localModel'].includes(h.error))) {
    const fix = features.connections ? `<button data-ui-action="connections">🔌 ${esc(t('conn.title'))}</button>` : '';
    const problem = t(h.error);
    banners.push(`<div class="banner frame bad"><span>⚠️ ${esc(problem)}${/again|tekrar/i.test(problem) ? '' : ` ${esc(t('health.retry'))}`}</span>${fix}</div>`);
  }
  for (const task of questions().slice(0, 3)) {
    const a = agentById(task.agentId);
    banners.push(`<div class="banner frame quest"><span>${esc(t('ask.banner', { name: a?.name || task.agentId, question: task.question.text.slice(0, 110) }))}</span><button class="primary" data-ui-action="answer" data-task-id="${esc(task.id)}">${esc(t('ask.answer'))}</button></div>`);
  }
  for (const n of state.notices) {
    const button = n.action ? `<button class="primary" data-notice-action="${esc(n.action)}">${esc(t(n.actionKey))}</button>` : '';
    banners.push(`<div class="banner frame${n.bad ? ' bad' : ''}"><span>${esc(t(n.key, n.vars))}</span>${button}</div>`);
  }
  $('#banners').innerHTML = banners.join('');
}

// ---------- the local AI's host: its chip and its banners ----------

let hostChanged = null; // set by the Local AI page while it's open

const HOST_BUSY = new Set(['checking', 'starting', 'loading']);
const HOST_BAD = new Set(['notInstalled', 'down', 'needsKey', 'noModel', 'modelMissing', 'loadFailed']);
const sameModel = (a, b) => a === b || `${a}:latest` === b || a === `${b}:latest`;
// The host as the screens use it (null in the web version or while nobody is on the local AI).
const hostState = () => (features.host && state.host?.enabled ? state.host : null);
const hostTrouble = () => HOST_BAD.has(hostState()?.phase);
// Is the team's model in memory right now?
const hostLoaded = (h) => (h.loaded || []).some((m) => sameModel(m.id, h.model));

function renderHostChip() {
  const chip = $('#chip-host');
  const h = hostState();
  chip.hidden = !h;
  if (!h) return;
  const asleep = h.phase === 'ready' && h.kind === 'ollama' && !hostLoaded(h);
  const key = asleep ? 'asleep' : h.phase;
  const icon = HOST_BUSY.has(h.phase) ? '⏳' : h.phase === 'ready' ? '🖥️' : h.phase === 'needsKey' ? '🔑' : '⚠️';
  chip.className = `stat host ${h.phase === 'ready' ? (asleep ? 'asleep' : 'ok') : HOST_BUSY.has(h.phase) ? 'busy' : 'bad'}`;
  chip.innerHTML = `<span aria-hidden="true">${icon}</span><span>${esc(t(`host.chip.${key}`, { model: h.model || '', sec: h.waited || 0 }))}</span>`;
  chip.title = t(`host.title.${key}`, { model: h.model || '', app: h.app || 'Ollama', version: h.version || '', url: h.url });
}

const gbOf = (bytes) => (bytes / 1e9).toFixed(1);
function hostBanners() {
  const h = hostState();
  if (!h) return [];
  const out = [];
  const btn = (action, label, { primary = true, model = '' } = {}) => `<button${primary ? ' class="primary"' : ''} data-ui-action="${action}"${model ? ` data-model="${esc(model)}"` : ''}>${esc(label)}</button>`;
  const banner = (text, buttons = '', cls = 'bad') => out.push(`<div class="banner frame ${cls}"><span>${text}</span>${buttons}</div>`);
  // the model's speed is being measured: tasks start right after
  if (state.improving?.kind === 'speed') banner(`⏱️ ${esc(t('speed.banner', { model: modelName(state.improving.model || h.model || '') }))}`, btn('training', t('speed.open'), { primary: false }), 'info');
  // the one-click setup, step by step
  const su = h.setup;
  const settingUp = su && !['done', 'failed'].includes(su.step);
  if (settingUp && su.step !== 'download') banner(`⏳ ${esc(su.step === 'fetch' && su.total ? t('host.setup.fetchPct', { pct: Math.round((su.done / su.total) * 100), done: gb(su.done), total: gb(su.total) }) : t(`host.setup.${su.step}`, { model: su.model || '', detail: su.detail || '' }))}`, su.step === 'byHand' ? `<a class="button-link" href="${esc(su.url || 'https://ollama.com/download/windows')}" target="_blank" rel="noopener noreferrer">⬇️ ${esc(t('host.action.getOllama'))}</a>` : '', 'info');
  // downloads, each with its progress
  for (const p of h.pulls || []) {
    const pct = p.total ? Math.round((p.completed / p.total) * 100) : 0;
    const text = p.total ? t('host.banner.pull', { model: p.model, pct, done: gbOf(p.completed), total: gbOf(p.total) }) : t('host.banner.pullStart', { model: p.model });
    banner(`⬇️ ${esc(text)}<span class="meter wide" aria-hidden="true"><span style="width:${pct}%"></span></span>`, btn('host-cancel', t('host.action.cancel'), { primary: false, model: p.model }), 'info');
  }
  if (h.pullError && !(h.pulls || []).some((p) => p.model === h.pullError.model)) {
    banner(`⚠️ ${esc(t('host.banner.pullFailed', { model: h.pullError.model, error: h.pullError.error }))}`, btn('host-pull', t('host.action.retry'), { model: h.pullError.model }));
  }
  if (settingUp) return out;
  if (su?.step === 'failed' && Date.now() - su.at < 10 * 60_000 && h.phase !== 'ready') {
    banner(`⚠️ ${esc(t('host.setup.failed', { error: t(su.error) }))}${su.detail ? ` <small>${esc(su.detail.split('\n').pop().slice(0, 160))}</small>` : ''}`, btn('host-setup', t('host.action.retry')) + btn('localai', t('host.action.open'), { primary: false }));
    return out;
  }
  const downloading = (model) => (h.pulls || []).some((p) => sameModel(p.model, model));
  switch (h.phase) {
    case 'starting':
      banner(`⏳ ${esc(t('host.banner.starting', { sec: h.waited || 0 }))}`, '', 'info');
      break;
    case 'loading':
      banner(`⏳ ${esc(t('host.banner.loading', { model: h.model }))}`, '', 'info');
      break;
    case 'notInstalled':
      if (h.canInstall) banner(`🖥️ ${esc(t('host.banner.notInstalled'))}`, btn('host-setup', t('host.action.setup')));
      else banner(`🖥️ ${esc(t('host.banner.notInstalledManual'))} <a href="https://ollama.com/download" target="_blank" rel="noopener noreferrer">ollama.com/download</a>`, btn('localai', t('host.action.open'), { primary: false }));
      break;
    case 'down':
      if (h.here && h.installed) banner(`⚠️ ${esc(t('host.banner.down'))}${h.error ? ` <small>${esc(h.error.split('\n').pop().slice(0, 160))}</small>` : ''}`, btn('host-start', t('host.action.start')) + btn('localai', t('host.action.doctor'), { primary: false }));
      else banner(`⚠️ ${esc(t('host.banner.downRemote', { url: h.url }))}`, btn('localai', t('host.action.open'), { primary: false }));
      break;
    case 'needsKey':
      banner(`🔑 ${esc(t('host.banner.needsKey', { url: h.url }))}`, btn('localai', t('host.action.open')));
      break;
    case 'noModel':
      if (!downloading(h.suggested.id)) banner(`🧠 ${esc(t('host.banner.noModel', { model: h.suggested.id, size: h.suggested.size }))}`, btn('host-use', t('host.action.download', { model: h.suggested.id }), { model: h.suggested.id }) + btn('localai', t('host.action.pick'), { primary: false }));
      break;
    case 'modelMissing':
      if (h.model && !downloading(h.model)) banner(`🧠 ${esc(t('host.banner.modelMissing', { model: h.model }))}`, btn('host-pull', t('host.action.download', { model: h.model }), { model: h.model }) + btn('localai', t('host.action.pick'), { primary: false }));
      else if (!h.model) banner(`🧠 ${esc(t('host.banner.modelNone'))}`, btn('localai', t('host.action.pick')));
      break;
    case 'loadFailed':
      if (h.memory) banner(`⚠️ ${esc(t('host.banner.noMemory', { model: h.model }))}`, (h.smaller && !downloading(h.smaller) ? btn('host-use', t('host.action.smaller', { model: h.smaller }), { model: h.smaller }) : '') + btn('localai', t('host.action.open'), { primary: false }));
      else banner(`⚠️ ${esc(t('host.banner.loadFailed', { model: h.model, error: (h.error || '').split('\n').pop().slice(0, 160) }))}`, btn('host-start', t('host.action.retry')) + btn('localai', t('host.action.doctor'), { primary: false }));
      break;
    default:
  }
  return out;
}

// What a click on the host's banners (and its chip) does.
async function hostAction(action, model = '') {
  try {
    if (action === 'localai') return openLocalAi();
    if (action === 'host-setup') await api('/api/host/setup', { method: 'POST', body: {} });
    if (action === 'host-start') state.host = await api('/api/host/start', { method: 'POST', body: {} });
    if (action === 'host-pull') await api('/api/host/pull', { method: 'POST', body: { model } });
    if (action === 'host-cancel') await api('/api/host/cancel', { method: 'POST', body: { model } });
    if (action === 'host-use') state.host = await api('/api/host/use', { method: 'POST', body: { model } });
    renderTop();
  } catch (err) {
    toast(t(err.message));
  }
}

function updateClock() {
  const now = new Date();
  const h = now.getHours();
  $('#clock').textContent = `${now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

function updateGameLabels() {
  game.setChatLines(t('chat.lines').split('|').map((l) => l.trim()).filter(Boolean));
  const labels = Object.fromEntries(['hall', 'tavern', 'warroom', 'vault', 'treasury', 'library', 'forge'].map((id) => [id, t(`rooms.${id}`)]));
  for (const a of state.agents) labels[`office${a.office}`] = `${a.emoji} ${t('rooms.office', { name: a.name.toLocaleUpperCase() })}`;
  game.setLabels(labels);
  // the same rooms in the 3D headquarters: a modern AI company's floor
  const labels3d = Object.fromEntries(['hall', 'tavern', 'warroom', 'vault', 'treasury', 'library', 'forge'].map((id) => [id, t(`rooms3d.${id}`)]));
  for (const a of state.agents) labels3d[`office${a.office}`] = `${a.emoji} ${t('rooms3d.office', { name: a.name })}`;
  game.labels3d = labels3d;
  // what's written on the building's own screens
  game.words3d = {
    ...Object.fromEntries(['board', 'clear', 'needs', 'team', 'today', 'pulse'].map((k) => [k, t(`w3.screen.${k}`)])),
    ...Object.fromEntries(['thinking', 'searching', 'browsing', 'writing', 'reading', 'delegating', 'waiting', 'running', 'studying', 'checking', 'painting'].map((k) => [`st_${k}`, t(`status.${k}`)])),
  };
}

function updateWorld() {
  // the AI core in the hall shows how the local AI is doing
  const h = hostState();
  const today = new Date().setHours(0, 0, 0, 0);
  const doneToday = [...state.tasks.values()].filter((x) => !x.parentId && (x.lastDoneAt || 0) >= today).length;
  game.setWorldState({
    aiState: !state.aiReady ? 'none' : !h || h.phase === 'ready' ? 'ok' : HOST_BUSY.has(h.phase) ? 'busy' : 'down',
    loaded: Boolean(h && hostLoaded(h)),
    hoard: 0.35 + 0.65 * Math.min(1, doneToday / 12),
    doneToday,
    lightTheme: matchMedia('(prefers-color-scheme: light)').matches,
  });
  // a scroll over the head of each agent with results you haven't seen
  game.setUnread(Object.fromEntries(state.agents.map((a) => [a.id, unreadCount(a.id)])));
}

// ---------- the task composer ----------

function chainRow(agentId = '', prompt = '') {
  return `<div class="chain-step">
    <select name="chainAgent" aria-label="${esc(t('chain.agent'))}">${state.agents.map((a) => `<option value="${a.id}" ${a.id === agentId ? 'selected' : ''}>${esc(a.emoji)} ${esc(a.name)}</option>`).join('')}</select>
    <textarea name="chainPrompt" rows="1" placeholder="${esc(t('chain.placeholder'))}">${esc(prompt)}</textarea>
    <button type="button" class="icon ghost" data-chain-remove aria-label="${esc(t('chain.remove'))}">✕</button>
  </div>`;
}

// One form for giving tasks: the agent view (agentId) or the quick form (team).
function composer(id, { agentId = null, team = false } = {}) {
  const a = agentId ? agentById(agentId) : null;
  const templates = (state.settings.templates || []).filter((tp) => team || !tp.agentId || tp.agentId === agentId);
  const repeatOptions = [
    ...(features.repeat ? REPEATS : [0]).map((m) => `<option value="${m}">${esc(t(`repeat.${m}`))}</option>`),
    ...(features.schedule ? CLOCK_SCHEDULES.map((k) => `<option value="${k}">${esc(t(`repeat.${k}`))}</option>`) : []),
  ];
  const days = [1, 2, 3, 4, 5, 6, 0].map((d) => `<option value="${d}">${esc(weekday(d))}</option>`).join('');
  const hasOptions = features.priority || features.repeat || features.schedule || features.chains || features.templates;
  return `
    <form class="composer box" id="${id}-form" autocomplete="off">
      ${team ? `<label for="${id}-agent" style="margin-top:0">${esc(t('team.who'))}</label><select id="${id}-agent" name="agent">
        ${features.team ? `<option value="team">👥 ${esc(t('team.whole'))}</option>` : ''}
        ${state.agents.map((x) => `<option value="${x.id}">${esc(x.emoji)} ${esc(x.name)} — ${esc(t(`roles.${x.role}`))}</option>`).join('')}
      </select>` : `<label for="${id}-prompt" style="margin-top:0">${esc(t('agent.giveTask', { name: a.name }))}</label>`}
      <textarea id="${id}-prompt" name="prompt" required placeholder="${esc(t(team ? 'team.broadcastPlaceholder' : 'agent.placeholder'))}"></textarea>
      ${features.uploads ? `<div class="att-list" data-att-list hidden></div>` : ''}
      ${a?.files ? `<p class="note" style="margin:0">📎 ${esc(t('files.attachedHint', { n: a.files, name: a.name }))}</p>` : ''}
      ${a ? `<div class="ideas" aria-label="${esc(t('ideas.label'))}">${ideasFor(a).map((idea) => `<button type="button" class="idea" data-idea="${esc(idea)}">💡 ${esc(idea)}</button>`).join('')}</div>` : ''}
      ${hasOptions ? `<details class="more" id="${id}-more"><summary>${esc(t('compose.more'))}</summary>
        <div class="options">
          ${features.priority ? `<div><label for="${id}-priority">${esc(t('compose.priority'))}</label><select id="${id}-priority" name="priority">${PRIORITIES.map((p) => `<option value="${p}">${esc(t(`priority.${p}`))}</option>`).join('')}</select></div>` : ''}
          ${features.accounts ? `<div><label for="${id}-brain">${esc(t('compose.brain'))}</label><select id="${id}-brain" name="brain">${brainOptions()}</select></div>` : ''}
          ${features.repeat || features.schedule ? `<div><label for="${id}-repeat">${esc(t('agent.repeat'))}</label><select id="${id}-repeat" name="repeat">${repeatOptions.join('')}</select></div>` : ''}
          ${features.schedule ? `<div data-sched hidden><label for="${id}-time">${esc(t('compose.at'))}</label><input type="time" id="${id}-time" name="time" value="09:00" /></div>
          <div data-sched-day hidden><label for="${id}-day">${esc(t('compose.day'))}</label><select id="${id}-day" name="day">${days}</select></div>
          <div class="wide"><label for="${id}-start">${esc(t('compose.startAt'))}</label><input type="datetime-local" id="${id}-start" name="startAt" /></div>` : ''}
          ${features.chains ? `<div class="wide"><label>${esc(t('chain.label'))}</label><div data-chain></div><button type="button" data-chain-add style="margin-top:6px">⛓️ ${esc(t('chain.add'))}</button></div>` : ''}
          ${features.templates ? `<div class="wide"><label for="${id}-template">${esc(t('templates.label'))}</label><div class="row">
            <select id="${id}-template" data-template-pick><option value="">${esc(t(templates.length ? 'templates.pick' : 'templates.none'))}</option>${templates.map((tp) => `<option value="${esc(tp.id)}">📜 ${esc(tp.name)}</option>`).join('')}</select>
            <button type="button" data-template-save>${esc(t('templates.save'))}</button></div></div>` : ''}
        </div>
      </details>` : ''}
      <div class="row">${features.uploads ? `<span class="att-pick"><button type="button" class="ghost small att-btn" data-att-pick title="${esc(t(team ? 'attach.tipTeam' : 'attach.tip', { name: a?.name || '' }))}">📎 <span>${esc(t('attach.add'))}</span></button><input type="file" multiple hidden data-att-input aria-label="${esc(t('attach.add'))}" /></span>` : ''}<span class="note" style="margin:0" data-compose-note></span><button class="primary" type="submit">${esc(t(team ? 'team.send' : 'agent.assign'))}</button></div>
    </form>`;
}

// ---------- files with a task or a chat message (attach.js) ----------

// Each box keeps its picked files while the page is drawn again.
const attachBoxes = new Map();
function attachmentsFor(key) {
  if (!attachBoxes.has(key)) attachBoxes.set(key, new Attachments({ say: (k, vars) => toast(t(k, vars)) }));
  return attachBoxes.get(key);
}

// 📎, the files dropped on `zone` and the ones pasted into `input`, drawn into `list`.
function bindAttach(att, { zone, list, input }) {
  const draw = () => {
    if (!list?.isConnected) return;
    list.innerHTML = att.html(t);
    list.hidden = !att.items.length;
  };
  att.onChange = draw;
  draw();
  zone.addEventListener('click', (e) => {
    if (e.target.closest('[data-att-pick]')) zone.querySelector('[data-att-input]')?.click();
    const rm = e.target.closest('[data-att-remove]');
    if (rm) att.remove(rm.dataset.attRemove);
  });
  zone.addEventListener('change', (e) => {
    if (!e.target.matches('[data-att-input]')) return;
    att.add(e.target.files);
    e.target.value = '';
  });
  let depth = 0;
  const leave = () => {
    depth = 0;
    zone.classList.remove('att-drop');
  };
  zone.addEventListener('dragenter', (e) => {
    if (!draggedFiles(e)) return;
    e.preventDefault();
    depth++;
    zone.classList.add('att-drop');
  });
  zone.addEventListener('dragover', (e) => {
    if (!draggedFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  });
  zone.addEventListener('dragleave', (e) => {
    if (!draggedFiles(e)) return;
    depth = Math.max(0, depth - 1);
    if (!depth) zone.classList.remove('att-drop');
  });
  zone.addEventListener('drop', (e) => {
    if (!draggedFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    leave();
    att.add(e.dataTransfer.files);
  });
  // a pasted screenshot or copied file (pasted text stays text)
  input?.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.files || [])];
    if (!files.length || e.clipboardData.getData('text/plain')) return;
    e.preventDefault();
    att.add(files);
  });
}

// A file dropped anywhere else isn't opened by the browser in place of the app.
for (const type of ['dragover', 'drop']) {
  window.addEventListener(type, (e) => {
    // (a file box of its own still takes it)
    if (draggedFiles(e) && !e.defaultPrevented && !e.target.closest?.('input[type=file]')) {
      e.preventDefault();
      if (type === 'drop') toast(t('attach.dropHere'));
    }
  });
}

// The files given with a task or sent in the chat, as chips that open them.
// path(f): where the server shows one (GET).
function givenChips(files, path) {
  if (!files?.length) return '';
  return `<div class="given">${files.map((f) => `<button type="button" class="file-chip given-chip${f.kind === 'image' ? ' pic' : ''}" data-given="${esc(path(f))}" title="${esc(`${f.name} · ${sizeText(f.size || 0)}`)}">${f.kind === 'image' ? `<img alt="" data-thumb-src="${esc(path(f))}" />` : `<span aria-hidden="true">${fileIcon(f.kind)}</span> `}<span class="given-name">${esc(f.name)}</span></button>`).join('')}</div>`;
}

async function openGiven(path) {
  try {
    const f = await api(path);
    let html;
    if (f.kind === 'image') html = `<img src="${esc(f.dataUrl)}" alt="${esc(f.name)}" style="max-width:100%;border-radius:8px" />`;
    else if (f.kind === 'text') html = (/\.(md|markdown|txt)$/i.test(f.name) ? markdown(f.text) : `<pre>${esc(f.text)}</pre>`) + (f.truncated ? `<p class="note">${esc(t('files.truncated'))}</p>` : '');
    else html = `<p class="hint">${esc(f.note || t('attach.noPreview'))}</p>`;
    showViewer(f.name, html);
  } catch (err) {
    toast(t(err.message));
  }
}

function bindComposer(id, { agentId = null, team = false } = {}) {
  const form = $(`#${id}-form`);
  if (!form) return;
  const att = features.uploads ? attachmentsFor(`${id}:${agentId || 'team'}`) : null;
  if (att) bindAttach(att, { zone: form, list: form.querySelector('[data-att-list]'), input: form.prompt });
  const chain = form.querySelector('[data-chain]');
  const syncSchedule = () => {
    const v = form.repeat?.value;
    const clock = CLOCK_SCHEDULES.includes(v);
    form.querySelector('[data-sched]')?.toggleAttribute('hidden', !clock);
    form.querySelector('[data-sched-day]')?.toggleAttribute('hidden', v !== 'weekly');
  };
  form.addEventListener('change', (e) => {
    if (e.target.name === 'repeat') syncSchedule();
    if (e.target.matches('[data-template-pick]') && e.target.value) {
      const tp = (state.settings.templates || []).find((x) => x.id === e.target.value);
      if (tp) {
        form.prompt.value = tp.prompt;
        if (form.priority) form.priority.value = tp.priority || 'normal';
        if (team && form.agent && tp.agentId) form.agent.value = tp.agentId;
      }
      e.target.value = '';
    }
  });
  form.addEventListener('click', async (e) => {
    if (e.target.closest('[data-chain-add]')) {
      if (chain.children.length >= MAX_CHAIN_STEPS) return toast(t('chain.max', { n: MAX_CHAIN_STEPS }));
      const next = state.agents.find((x) => x.id !== (team ? form.agent.value : agentId)) || state.agents[0];
      chain.insertAdjacentHTML('beforeend', chainRow(next.id));
    }
    if (e.target.closest('[data-chain-remove]')) e.target.closest('.chain-step').remove();
    if (e.target.closest('[data-template-save]')) {
      const prompt = form.prompt.value.trim();
      if (!prompt) return toast(t('templates.empty'));
      try {
        await api('/api/templates', { method: 'POST', body: { name: prompt.slice(0, 60), prompt, agentId: team ? (form.agent.value === 'team' ? '' : form.agent.value) : agentId, priority: form.priority?.value || 'normal' } });
        toast(t('templates.saved'));
      } catch (err) {
        toast(t(err.message));
      }
    }
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const prompt = form.prompt.value.trim();
    if (!prompt) return;
    if (att?.busy) return toast(t('attach.wait'));
    const body = { prompt, priority: form.priority?.value || 'normal', ...(att?.count ? { files: att.ids() } : {}), ...(form.brain?.value ? { brain: form.brain.value } : {}) };
    const repeat = form.repeat?.value || '0';
    if (CLOCK_SCHEDULES.includes(repeat)) body.schedule = { kind: repeat, time: form.time.value || '09:00', ...(repeat === 'weekly' ? { day: Number(form.day.value) } : {}) };
    else body.repeatMinutes = Number(repeat) || 0;
    if (form.startAt?.value) body.startAt = new Date(form.startAt.value).getTime();
    if (chain) {
      body.then = [...chain.querySelectorAll('.chain-step')]
        .map((row) => ({ agentId: row.querySelector('[name=chainAgent]').value, prompt: row.querySelector('[name=chainPrompt]').value.trim() }))
        .filter((s) => s.prompt);
    }
    const target = team ? form.agent.value : agentId;
    const ok = target === 'team' ? await assignTeamTask(body) : await assignTask(target, body);
    if (ok) {
      doneTyping();
      att?.clear();
      // the next task starts from the defaults again
      form.prompt.value = '';
      if (chain) chain.innerHTML = '';
      if (form.startAt) form.startAt.value = '';
      if (form.priority) form.priority.value = 'normal';
      if (form.repeat) form.repeat.value = '0';
      syncSchedule();
    }
  });
  syncSchedule();
}

// Outside work hours a task (unless urgent) waits for them: the message says so.
const waitsForHours = (body) => features.workHours && state.hours?.on && !state.hours.open && body?.priority !== 'urgent';

async function assignTask(agentId, body) {
  try {
    const task = await api(`/api/agents/${agentId}/tasks`, { method: 'POST', body });
    state.tasks.set(task.id, task);
    const name = agentById(agentId)?.name;
    toast(waitsForHours(body) && state.aiReady ? t('hours.assigned', { name, from: state.hours.from }) : t(state.aiReady ? 'toast.assigned' : 'toast.assignedWaiting', { name }));
    play('assign');
    askNotificationPermission();
    refresh();
    return true;
  } catch (err) {
    toast(t(err.message));
    return false;
  }
}

async function assignTeamTask(body) {
  try {
    const task = await api('/api/team/tasks', { method: 'POST', body });
    state.tasks.set(task.id, task);
    toast(waitsForHours(body) ? t('hours.assigned', { name: agentById('sage')?.name, from: state.hours.from }) : t('team.assigned', { name: agentById('sage')?.name }));
    play('assign');
    askNotificationPermission();
    refresh();
    return true;
  } catch (err) {
    toast(t(err.message));
    return false;
  }
}

// ---------- team view ----------

function renderTeam() {
  panel.innerHTML = `
    <div class="row head-row"><h2>${esc(t('team.title'))}</h2>${debugBtn('team')}</div>
    <p class="hint team-hint">${esc(t(features.hintKey))}</p>
    <div id="today"></div>
    <div id="new-results"></div>
    <div class="studio-entry">
      <button class="primary" data-create-person>${icon('plus')} ${esc(t('wardrobe.create'))}</button>
      <button data-edit-person>${icon('person')} ${esc(t('wardrobe.title'))}</button>
    </div>
    <h3>${esc(t('team.roster'))}</h3>
    <div class="roster" id="roster"></div>
    <div id="engine-card"></div>
    <h3>${esc(t('team.broadcast'))}</h3>
    ${composer('quick', { team: true })}`;
  renderTeamLive();
  bindComposer('quick', { team: true });
}

// The parts of the team view that follow the work.
function renderTeamLive() {
  setHtml($('#today'), todayTiles());
  setHtml($('#new-results'), newResultsStrip());
  setHtml($('#engine-card'), engineCard());
  renderRoster();
}

// Today at a glance, at the top of the team view.
function todayTiles() {
  const startOfDay = new Date(new Date().setHours(0, 0, 0, 0)).getTime();
  const tasks = tasksByAge();
  const working = state.agents.filter(isWorking).length;
  const doneToday = tasks.filter((x) => !x.parentId && (x.lastDoneAt || 0) >= startOfDay).length;
  const queued = tasks.filter(waiting).length;
  return `<div class="today">
    <button class="today-tile live" data-action="live"><b>${working}</b><span>${esc(t('today.working'))}</span></button>
    <button class="today-tile ok" data-action="results"><b>${doneToday}</b><span>${esc(t('today.done'))}</span></button>
    <button class="today-tile gold" data-action="results"><b>${unreadCount()}</b><span>${esc(t('today.new'))}</span></button>
    <button class="today-tile" data-action="questlog"><b>${queued}</b><span>${esc(t('today.queued'))}</span></button>
  </div>`;
}

function heroCard(a) {
  const live = a.live || {};
  const queued = tasksFor(a.id).filter(waiting).length;
  const asking = live.status === 'asking';
  const resting = a.brain?.paused;
  const busy = isWorking(a);
  const { level, pct } = xp(a.stats?.done);
  const fresh = unreadCount(a.id);
  const sub = live.activity && live.status !== 'idle' ? t(live.activity) : classTitle(a);
  // while it works: how far into its steps it is, and how fast it writes
  const work = busy && live.maxSteps
    ? `<div class="work"><div class="stepbar"><span style="width:${stepPct(live)}%"></span></div><small>${esc(stepText(live))}${live.place ? ` · ${esc(t('agent.onPc', { pc: live.place }))}` : ''}</small></div>`
    : `<div class="xp" title="${esc(t('level.progress', { pct }))}"><span style="width:${pct}%"></span></div>`;
  return `<button class="hero${asking ? ' asking' : ''}${resting ? ' resting' : ''}${busy ? ' busy' : ''}" data-agent="${a.id}" style="--hue:${esc(a.color)}">
        ${avatar(a)}
        <div style="min-width:0"><div class="name"><span>${esc(a.name)}</span><span class="lvl" title="${esc(t('level.title'))}">${esc(t('level.short', { n: level }))}</span>${resting ? ' 💤' : ''}${a.brain?.provider === 'local' ? `<span title="${esc(t('live.ownModel', { model: modelName(a.brain.effective.model) }))}" aria-label="${esc(t('live.ownModel', { model: modelName(a.brain.effective.model) }))}">🧠</span>` : ''}</div>
          <div class="sub">${esc(sub)}</div>
          ${work}</div>
        <div class="state">${statusBadge(live.status || 'idle')}${fresh ? `<span class="badge new" title="${esc(t('results.newFor', { n: fresh, name: a.name }))}">📬 ${fresh}</span>` : ''}${queued ? `<small>${esc(t('top.queued', { n: queued }))}</small>` : ''}</div>
      </button>`;
}

// Live updates come several times a second: only the heroes that changed are
// drawn again (and keep focus if they had it).
function renderRoster() {
  const list = $('#roster');
  if (!list) return;
  const cards = state.agents.map((a) => ({ id: a.id, html: heroCard(a) }));
  const shown = [...list.children];
  if (shown.length !== cards.length || cards.some((c, i) => shown[i].dataset.agent !== c.id)) {
    list.innerHTML = cards.map((c) => c.html).join('');
    [...list.children].forEach((el, i) => (el._html = cards[i].html));
    return;
  }
  cards.forEach((c, i) => {
    const el = shown[i];
    if (el._html === c.html) return;
    const tpl = document.createElement('template');
    tpl.innerHTML = c.html.trim();
    const next = tpl.content.firstElementChild;
    next._html = c.html;
    const focused = document.activeElement === el;
    el.replaceWith(next);
    if (focused) next.focus({ preventScroll: true });
  });
}

// ---------- the Money engine ----------

// Engine tasks still going (recurring ones wait, queued, between runs).
function engineTasks() {
  return [...state.tasks.values()].filter((x) => x.engine && (x.status === 'queued' || x.status === 'running'));
}

function engineNext() {
  const tasks = engineTasks();
  const busy = tasks.filter((x) => x.status === 'running').map((x) => agentById(x.agentId)?.name || x.agentId);
  if (busy.length) return t('engine.nowWorking', { names: [...new Set(busy)].join(', ') });
  const next = tasks.filter((x) => x.status === 'queued').sort((a, b) => a.nextRunAt - b.nextRunAt)[0];
  if (!next) return '';
  const name = agentById(next.agentId)?.name || next.agentId;
  return next.nextRunAt > Date.now() ? t('engine.next', { name, time: relTime(next.nextRunAt) }) : t('engine.nextDue', { name });
}

// The card at the top of the team view: one click starts everything.
function engineCard() {
  if (!features.engine) return '';
  const going = engineTasks();
  return `<div class="engine-card">
    <span class="coin" aria-hidden="true">💰</span>
    <div style="min-width:0"><b>${esc(t('engine.title'))}</b>
      <small>${esc(going.length ? t('engine.cardRunning', { n: going.length, next: engineNext() }) : t('engine.cardIdle'))}</small></div>
    ${going.length
      ? `<button data-action="engine-open">${esc(t('engine.open'))}</button>`
      : `<button class="primary" data-action="engine-start-all">▶ ${esc(t('engine.startShort'))}</button>`}
  </div>`;
}

function openEngine() {
  state.view = { name: 'engine' };
  game.select(null);
  if (document.body.dataset.sheet === 'collapsed') setSheet('normal');
  renderPanel();
}

function jobSchedule(job) {
  return features.schedule ? scheduleLabel({ schedule: job.schedule }) : t('engine.oncePerClick');
}

// The Money engine's page: an overview, the sectors (each job's settings),
// the studio (videos for Instagram, TikTok, YouTube Shorts), the earnings
// and what the agents know about the user.
const ENGINE_TABS = [['auto', '🤖'], ['overview', '📊'], ['sectors', '🧭'], ['studio', '🎬'], ['earnings', '💵'], ['profile', '👤']];
const eng = {
  tab: stored('hq-engine-tab', ENGINE_TABS.map(([k]) => k)) || 'auto', editJob: '', studio: null, studioLoading: false, filter: 'all', editChannel: '', adding: false,
  // the autonomous team's page: its view, the parts left open or closed, the forms with unsaved input
  auto: null, autoLoading: false, autoOpen: {}, autoDirty: new Set(), autoEditBrief: false,
};

function renderEngine() {
  panel.innerHTML = `
    <div class="topnav"><button class="ghost" data-action="team">${esc(t('agent.back'))}</button>${debugBtn('engine')}</div>
    <h2 style="margin-top:8px">💰 ${esc(t('engine.title'))}</h2>
    <p class="hint" id="eng-hint"></p>
    <div class="tabs eng-tabs" role="tablist">${ENGINE_TABS.filter(([k]) => k !== 'studio' || features.accounts).map(([k, icon]) => `<button role="tab" data-eng-tab="${k}" aria-selected="${eng.tab === k}" class="${eng.tab === k ? 'active' : ''}">${icon} ${esc(t(`eng.tab.${k}`))}</button>`).join('')}</div>
    <div id="eng-body"></div>`;
  renderEngineTab();
}

function renderEngineTab() {
  const body = $('#eng-body');
  if (!body) return;
  const tab = eng.tab === 'studio' && !features.accounts ? 'overview' : eng.tab;
  // (the autonomous team has its own words: it may spend and post when the owner allows it)
  const hint = $('#eng-hint');
  if (hint) hint.textContent = t(tab === 'auto' ? 'auto.hint' : features.schedule ? 'engine.hint' : 'engine.hintWeb');
  if (tab === 'auto') {
    body.innerHTML = `<div id="auto">${eng.auto ? '' : `<p class="empty">${esc(t('local.checking'))}</p>`}</div>`;
    eng.autoDirty.clear();
    if (eng.auto) renderAutonomy();
    loadAutonomy();
  }
  if (tab === 'overview') {
    body.innerHTML = '<div id="engine-live"></div><div id="eng-kpis"></div><div id="eng-waiting"></div><div id="eng-latest"></div>';
    renderEngineLive();
    if (!state.earnings) fetchEarnings();
    if (features.accounts && !eng.studio) loadStudio();
    if (!eng.auto) loadAutonomy();
  }
  if (tab === 'sectors') {
    body.innerHTML = `<div id="engine-live"></div><h3>${esc(t('engine.sectors'))}</h3><div id="engine-sectors"></div><p class="note">${esc(t(features.files ? 'engine.howto' : 'engine.howtoWeb'))}</p>`;
    renderEngineLive();
  }
  if (tab === 'studio') {
    body.innerHTML = '<div id="studio"></div>';
    loadStudio();
  }
  if (tab === 'earnings') {
    body.innerHTML = `<div id="earnings" class="earn"><p class="empty">${esc(t('local.checking'))}</p></div>`;
    loadEarnings();
  }
  if (tab === 'profile') {
    const business = state.settings.business || {};
    const fields = BUSINESS_FIELDS.map(([key]) => `
        <label for="biz-${key}">${esc(t(`biz.${key}`))}</label>
        <input id="biz-${key}" name="${key}" maxlength="600" value="${esc(business[key] || '')}" placeholder="${esc(t(`biz.${key}.ph`))}" />`).join('');
    body.innerHTML = `<form id="engine-form" class="box composer" style="margin-top:8px">
        <h3 style="margin-top:0">${esc(t('engine.profile'))}</h3>
        <p class="note" style="margin:0">${esc(t('engine.profileHint'))}</p>
        ${fields}
        <div class="row" style="margin-top:10px"><span></span><button class="primary" type="submit">${esc(t('engine.saveProfile'))}</button></div>
      </form>`;
    $('#engine-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('/api/settings', { method: 'PUT', body: { business: businessForm() } });
        toast(t('engine.profileSaved'));
      } catch (err) {
        toast(t(err.message));
      }
    });
  }
}

// The earnings for the overview's numbers (the Earnings tab draws them in full).
async function fetchEarnings() {
  try {
    state.earnings = await api('/api/earnings');
  } catch {
    return;
  }
  if (state.view.name === 'engine' && eng.tab === 'overview') renderEngineLive();
}

// The overview: the money this month, the jobs, the week's results, the
// studio, the online AIs today; what waits for the user; the newest results.
function engineOverviewHtml() {
  const lang = document.documentElement.lang || undefined;
  const money = (v, c) => `${(Math.round(v * 100) / 100).toLocaleString(lang, { maximumFractionDigits: 2 })} ${c}`;
  const s = state.earnings?.summary;
  const main = s?.main;
  const g = state.earnings?.goal;
  const going = engineTasks();
  const week = Date.now() - 7 * 86_400_000;
  const results = [...state.tasks.values()].filter((x) => x.engine && x.digest && (x.lastDoneAt || x.finishedAt || 0) > week);
  const st = eng.studio;
  const vids = st?.videos || [];
  const views = vids.reduce((n, v) => n + (v.stats?.at(-1)?.views || 0), 0);
  const cloud = ['claude', 'gemini'].map((p) => state[p]).filter((v) => v?.keySet);
  const tile = (icon, label, value, sub = '') => `<div class="eng-kpi"><small>${icon} ${esc(label)}</small><b>${esc(value)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}</div>`;
  const kpis = [
    tile('💵', t('eng.kpi.month'), main ? money(s.currencies[main].month, main) : '—', g ? t('eng.kpi.goal', { pct: g.pct }) : t('eng.kpi.noGoal')),
    tile('🧭', t('eng.kpi.jobs'), `${going.length} / ${ENGINE_JOBS.length}`, engineNext() || t('engine.idle')),
    tile('📜', t('eng.kpi.results'), String(results.length), t('eng.kpi.unread', { n: results.filter((x) => x.unread).length })),
    ...(features.accounts ? [tile('🎬', t('eng.kpi.videos'), String(vids.filter((v) => v.status === 'posted' && v.postedAt > week).length), t('eng.kpi.videosSub', { ready: vids.filter((v) => v.status === 'ready' || v.status === 'approved').length, views: compactNumber(views) }))] : []),
    ...(cloud.length ? [tile('☁️', t('eng.kpi.cloud'), cloud.map((v) => `${v.today?.steps || 0}/${v.perDay}`).join(' · '), cloud.map((v) => (v === state.claude ? 'Claude' : 'Gemini')).join(' · '))] : []),
    ...(eng.auto ? [tile('🤖', t('auto.kpi.tile'), t(`auto.state.${eng.auto.status?.state || 'off'}`), t('auto.kpi.tileSub', { n: eng.auto.stats?.active || 0, money: autoMoney(eng.auto.stats?.income) }))] : []),
  ].join('');
  // what waits for the user: questions of the engine's and studio's tasks first, videos to approve
  const asking = [...state.tasks.values()].filter((x) => x.question && !x.question.answer && x.status !== 'done').sort((a, b) => Number(Boolean(b.engine || b.studio)) - Number(Boolean(a.engine || a.studio)));
  const toApprove = vids.filter((v) => v.status === 'ready');
  const autoWaits = (eng.auto?.requests?.length || 0) + (eng.auto?.ownerQuestions || []).filter((q) => !q.answer).length;
  const waiting = [
    ...(autoWaits ? [`<li><span>🤖 ${esc(t('auto.waitsN', { n: autoWaits }))}</span><button type="button" class="small" data-eng-tab="auto">${esc(t('auto.open'))}</button></li>`] : []),
    ...asking.slice(0, 6).map((x) => `<li><span>❓ <b>${esc(agentById(x.agentId)?.name || x.agentId)}</b>: ${esc(String(x.question.text).slice(0, 160))}</span><button type="button" class="small" data-task="${esc(x.id)}">${esc(t('eng.answer'))}</button></li>`),
    ...toApprove.slice(0, 6).map((v) => `<li><span>🎬 ${esc(t('eng.toApprove', { title: v.title || v.id }))}</span><button type="button" class="small" data-studio-v="watch" data-id="${esc(v.id)}">▶ ${esc(t('studio.watch'))}</button><button type="button" class="small primary" data-studio-v="approve" data-id="${esc(v.id)}">✅ ${esc(t('studio.approve'))}</button></li>`),
  ];
  const latest = [...state.tasks.values()].filter((x) => (x.engine || x.studio) && x.digest).sort((a, b) => (b.lastDoneAt || b.finishedAt || 0) - (a.lastDoneAt || a.finishedAt || 0)).slice(0, 6);
  return {
    kpis: `<div class="eng-kpis">${kpis}</div>${g ? `<div class="goal-bar" role="progressbar" aria-label="${esc(t('goal.title'))}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${g.pct}"><span style="width:${g.pct}%"></span></div>` : ''}`,
    waiting: `<h3>⏳ ${esc(t('eng.waiting'))}</h3>${waiting.length ? `<ul class="eng-waiting">${waiting.join('')}</ul>` : `<p class="empty">${esc(t('eng.nothingWaits'))}</p>`}`,
    latest: latest.length ? `<h3>📜 ${esc(t('eng.latest'))}</h3><div class="eng-latest">${latest.map((x) => `<button type="button" class="last-result${x.unread ? ' new' : ''}" data-task="${esc(x.id)}">${x.studio ? '🎬' : '📜'} <b>${esc(x.digest.title)}</b> <small>${esc(agentById(x.agentId)?.name || '')} · ${esc(relTime(x.lastDoneAt || x.finishedAt))}${x.unread ? ` · ✨ ${esc(t('results.new'))}` : ''}</small></button>`).join('')}</div>` : '',
  };
}

// ---------- 🎬 the studio (the Money engine's videos) ----------
//
// Channels (the user's Instagram, TikTok and YouTube accounts with what
// each is about), the videos the team makes for them, and posting: the
// server's studio.js does the work; this draws it and sends the user's say.

const STUDIO_STYLES = ['tips', 'facts', 'story', 'howto', 'product', 'quotes', 'news'];
const STUDIO_VISUALS = ['auto', 'gemini', 'local', 'veo', 'cards'];
const STUDIO_VOICES = ['auto', 'gemini', 'system', 'none'];
const GEMINI_VOICE_NAMES = ['Kore', 'Puck', 'Charon', 'Zephyr', 'Fenrir', 'Leda', 'Orus', 'Aoede', 'Callirrhoe', 'Autonoe', 'Enceladus', 'Iapetus', 'Umbriel', 'Despina', 'Achernar', 'Sulafat'];

async function loadStudio() {
  if (eng.studioLoading) return;
  eng.studioLoading = true;
  try {
    eng.studio = await api('/api/studio');
  } catch (err) {
    if ($('#studio')) $('#studio').innerHTML = `<p class="note">${esc(t(err.message))}</p>`;
    return;
  } finally {
    eng.studioLoading = false;
  }
  if (state.view.name !== 'engine') return;
  if (eng.tab === 'studio') renderStudio();
  if (eng.tab === 'overview') renderEngineLive();
}

const statusIcon = { writing: '✍️', making: '⚙️', ready: '🎞️', approved: '✅', posting: '📤', posted: '🚀', failed: '⚠️', rejected: '🚫' };

function renderStudio() {
  const box = $('#studio');
  const st = eng.studio;
  if (!box || !st) return;
  const ff = st.ffmpeg;
  const inst = st.installing;
  // what the studio has to work with
  const chip = (ok, icon, text, extra = '') => `<span class="studio-chip ${ok === true ? 'ok' : ok === false ? 'bad' : 'meh'}">${icon} ${esc(text)}${extra}</span>`;
  const tools = `<div class="box studio-tools">
    <div class="studio-chips">
      ${ff.found ? chip(true, '🎞️', t('studio.ffmpegOk', { v: ff.version.slice(0, 18), enc: ff.h264 })) : chip(false, '🎞️', t('studio.ffmpegMissing'))}
      ${chip(st.browser ? true : false, '🧭', t(st.browser ? 'studio.chromeOk' : 'studio.chromeMissing'))}
      ${chip(st.pictures.gemini || st.pictures.local ? true : null, '🖼️', st.pictures.gemini ? t('studio.picsGemini') : st.pictures.local ? t('studio.picsLocal') : t('studio.picsCards'))}
      ${chip(st.voice.gemini || st.voice.system ? true : null, '🗣️', st.voice.gemini ? t('studio.voiceGemini') : st.voice.system ? t('studio.voiceSystem', { how: st.voice.system }) : t('studio.voiceNone'))}
      ${chip(st.media?.video ? true : null, '🎥', st.media?.video ? t('studio.veoOk', { model: st.media.video }) : t('studio.veoNo'))}
    </div>
    ${!ff.found ? `<p class="note">${esc(t('studio.ffmpegWhy'))}</p>
      ${inst && !inst.error ? `<div class="acc-meter"><span style="width:${inst.progress || 2}%"></span></div><p class="note">⏳ ${esc(t('studio.installing', { pct: inst.progress || 0 }))} <small>${esc(inst.line || '')}</small></p>`
        : `<div class="row"><span class="note" style="margin:0">${inst?.error ? `⚠️ ${esc(t(inst.error))} ${esc(inst.detail || '')}` : ''}</span><button type="button" class="primary" data-studio="install">⬇️ ${esc(t('studio.install'))}</button></div>`}` : ''}
    ${!st.pictures.gemini || !st.voice.gemini ? `<p class="note">${esc(t('studio.geminiTip'))} <button type="button" class="link" data-studio="keys">${esc(t('studio.addGemini'))}</button></p>` : ''}
  </div>`;
  // the channels
  const channels = st.channels.map((c) => {
    const p = st.platforms[c.platform];
    const acc = c.account || {};
    const signed = acc.on === true ? `<span class="badge ok">✅ ${esc(t('studio.signedIn'))}</span>` : `<button type="button" class="link" data-studio="signin">🔑 ${esc(t('studio.signIn', { site: p.name }))}</button>`;
    return `<div class="studio-channel${c.on ? '' : ' off'}" style="--hue:${esc(c.accent)}">
      <div class="studio-ch-head"><span class="studio-ch-icon" aria-hidden="true">${p.icon}</span>
        <div style="min-width:0"><b>${esc(c.name)}</b> <small>${esc(p.name)}</small>
          <p class="note" style="margin:2px 0 0">${esc(c.niche || t('studio.noNiche'))}</p></div></div>
      <div class="studio-badges">
        ${signed}
        ${c.autopilot ? `<span class="badge">🤖 ${esc(t('studio.autopilotOn'))}</span>` : ''}
        ${c.autoPost ? `<span class="badge warn">🚀 ${esc(t('studio.autoPostOn'))}</span>` : ''}
        <span class="badge">🗓️ ${esc(t('studio.perWeek', { n: c.perWeek, times: c.times.join(', ') }))}</span>
        <span class="badge">⏱️ ${c.seconds} s</span>
        <span class="badge">🎞️ ${c.counts.ready} · 🚀 ${c.counts.posted} · 👁 ${compactNumber(c.counts.views)}</span>
      </div>
      <div class="row studio-make">
        <input type="text" maxlength="300" data-studio-topic="${esc(c.id)}" placeholder="${esc(t('studio.topicPh'))}" aria-label="${esc(t('studio.topic'))}" />
        <button type="button" class="primary" data-studio="make" data-id="${esc(c.id)}" ${ff.found ? '' : 'disabled'}>🎬 ${esc(t('studio.make'))}</button>
        <button type="button" class="ghost" data-studio="edit" data-id="${esc(c.id)}" title="${esc(t('studio.edit'))}">⚙️</button>
        <button type="button" class="ghost danger" data-studio="del" data-id="${esc(c.id)}" title="${esc(t('studio.delete'))}">${state.armed.has(`studio-del-${c.id}`) ? '❓' : '🗑'}</button>
      </div>
      <details class="studio-topics" data-key="topics-${esc(c.id)}"${eng.openTopics === c.id ? ' open' : ''}>
        <summary>🗂️ ${esc(t('studio.topics', { n: c.topics?.length || 0 }))}</summary>
        <p class="note" style="margin:4px 0">${esc(t('studio.topicsHint'))}</p>
        <textarea rows="4" data-studio-topics="${esc(c.id)}" placeholder="${esc(t('studio.topicsPh'))}" aria-label="${esc(t('studio.topicsLabel'))}">${esc((c.topics || []).join('\n'))}</textarea>
        <div class="row studio-topic-acts">
          <button type="button" class="small" data-studio="topics-save" data-id="${esc(c.id)}">💾 ${esc(t('settings.save'))}</button>
          <button type="button" class="small ghost" data-studio="topics-find" data-id="${esc(c.id)}" ${c.findingTopics ? 'disabled' : ''}>🔍 ${esc(t(c.findingTopics ? 'studio.findingTopics' : 'studio.findTopics'))}</button>
        </div>
      </details>
      ${eng.editChannel === c.id ? studioChannelForm(c) : ''}
    </div>`;
  }).join('');
  // the videos
  const filters = [['all', t('studio.f.all')], ['ready', t('studio.f.ready')], ['posted', t('studio.f.posted')], ['failed', t('studio.f.failed')]];
  const shown = st.videos.filter((v) => eng.filter === 'all' || (eng.filter === 'ready' ? ['ready', 'approved'].includes(v.status) : eng.filter === 'failed' ? ['failed', 'rejected'].includes(v.status) : v.status === eng.filter));
  const videos = shown.map((v) => studioVideoCard(v, st)).join('');
  const best = st.best?.best?.length ? `<h3>🏆 ${esc(t('studio.best'))}</h3><ol class="studio-best">${st.best.best.map((b) => `<li><b>${esc(b.title)}</b> <small>“${esc(b.hook)}” · 👁 ${compactNumber(b.views)} · ❤️ ${compactNumber(b.likes)} · 💬 ${compactNumber(b.comments)}</small></li>`).join('')}</ol>` : '';
  box.innerHTML = `
    <p class="hint" style="margin-top:6px">${esc(t('studio.hint'))}</p>
    ${tools}
    <h3>📺 ${esc(t('studio.channels'))}</h3>
    ${channels || `<p class="empty">${esc(t('studio.noChannels'))}</p>`}
    ${eng.adding ? studioChannelForm(null) : `<div class="row"><span></span><button type="button" class="primary" data-studio="add">＋ ${esc(t('studio.addChannel'))}</button></div>`}
    <h3>🎞️ ${esc(t('studio.videos'))}</h3>
    <div class="studio-filters" role="tablist">${filters.map(([k, label]) => `<button type="button" role="tab" class="chip${eng.filter === k ? ' on' : ''}" aria-selected="${eng.filter === k}" data-studio-filter="${k}">${esc(label)}</button>`).join('')}</div>
    ${videos ? `<div class="studio-grid">${videos}</div>` : `<p class="empty">${esc(t('studio.noVideos'))}</p>`}
    ${best}
    <p class="note">${esc(t('studio.honest'))}</p>`;
}

function studioVideoCard(v, st) {
  const c = st.channels.find((x) => x.id === v.channelId);
  const p = c ? st.platforms[c.platform] : null;
  const s = v.stats?.at(-1);
  const b = (what, label, cls = '', title = '') => `<button type="button" class="small ${cls}" data-studio-v="${what}" data-id="${esc(v.id)}"${title ? ` title="${esc(title)}" aria-label="${esc(title)}"` : ''}>${label}</button>`;
  // (a post that didn't happen: the user can say it did after all)
  const unsure = v.error === 'studio.notConfirmed' || v.error === 'studio.postFailed' ? [b('posted', `✔️ ${esc(t('studio.markPosted'))}`)] : [];
  const acts = {
    // (the caption is changed in the video's window: Watch)
    ready: [b('watch', `▶ ${esc(t('studio.watch'))}`), b('approve', `✅ ${esc(t('studio.approve'))}`, 'primary'), b('post', `🚀 ${esc(t(unsure.length ? 'studio.postAgain' : 'studio.post'))}`), ...unsure, b('reject', '🚫', 'ghost', t('studio.reject'))],
    approved: [b('watch', `▶ ${esc(t('studio.watch'))}`), b('post', `🚀 ${esc(t(unsure.length ? 'studio.postAgain' : 'studio.post'))}`, 'primary'), ...unsure],
    posted: [b('watch', `▶ ${esc(t('studio.watch'))}`), ...(v.postUrl ? [`<a class="button small" href="${esc(v.postUrl)}" target="_blank" rel="noopener noreferrer">🔗 ${esc(t('studio.open'))}</a>`] : []), b('stats', `📊 ${esc(t('studio.stats'))}`)],
    failed: [...(v.files?.video ? [b('watch', `▶ ${esc(t('studio.watch'))}`), b('post', `🚀 ${esc(t('studio.postAgain'))}`), b('posted', `✔️ ${esc(t('studio.markPosted'))}`)] : []), b('remake', `🔁 ${esc(t('studio.remake'))}`)],
    rejected: [b('remake', `🔁 ${esc(t('studio.remake'))}`)],
  }[v.status] || [];
  const del = !['writing', 'making', 'posting'].includes(v.status) ? `<button type="button" class="small ghost danger" data-studio-v="delete" data-id="${esc(v.id)}" title="${esc(t('studio.delete'))}">${state.armed.has(`studio-vdel-${v.id}`) ? '❓' : '🗑'}</button>` : '';
  const cover = v.files?.cover ? `<img src="/api/studio/videos/${esc(v.id)}/cover?v=${v.readyAt || 0}" alt="" loading="lazy" />` : `<span class="studio-cover-wait" aria-hidden="true">${statusIcon[v.status] || '🎬'}</span>`;
  return `<div class="studio-video ${esc(v.status)}">
    <button type="button" class="studio-cover" data-studio-v="${v.files?.video ? 'watch' : 'log'}" data-id="${esc(v.id)}" aria-label="${esc(v.title || t('studio.untitled'))}">${cover}${v.seconds ? `<span class="studio-dur">${Math.round(v.seconds)} s</span>` : ''}</button>
    <div class="studio-video-body">
      <b>${esc(v.title || (v.topic ? v.topic : t('studio.untitled')))}</b>
      <small>${p ? `${p.icon} ${esc(c.name)} · ` : ''}${statusIcon[v.status] || ''} ${esc(t(`studio.s.${v.status}`))} · ${esc(relTime(v.postedAt || v.readyAt || v.createdAt))}</small>
      ${s ? `<small class="studio-stats">👁 ${s.views !== undefined ? compactNumber(s.views) : '–'} · ❤️ ${s.likes !== undefined ? compactNumber(s.likes) : '–'} · 💬 ${s.comments !== undefined ? compactNumber(s.comments) : '–'}${s.shares !== undefined ? ` · 🔁 ${compactNumber(s.shares)}` : ''}</small>` : ''}
      ${v.error && v.status !== 'posted' && v.status !== 'posting' ? `<small class="studio-err">⚠️ ${esc(t(v.error))}${v.detail ? ` — ${esc(String(v.detail).slice(0, 160))}` : ''}</small>` : ''}
      ${v.status === 'posting' && v.postTask ? `<small>📤 <button type="button" class="link" data-task="${esc(v.postTask)}">${esc(t('studio.postingTask'))}</button></small>` : ''}
      <div class="studio-acts">${acts.join('')}${del}</div>
    </div>
  </div>`;
}

// A channel's settings (a new one when c is null).
function studioChannelForm(c) {
  const st = eng.studio;
  const v = c || { platform: 'instagram', name: '', niche: '', audience: '', language: '', style: 'tips', tone: '', seconds: 30, voice: 'auto', voiceName: 'Kore', visuals: 'auto', brain: '', agentId: 'echo', perWeek: 3, times: ['18:00'], cta: '', hashtags: '', autopilot: false, autoPost: false, on: true };
  const sel = (name, list, cur, label = (x) => t(`studio.${name}.${x}`)) => `<select name="${name}">${list.map((x) => `<option value="${esc(x)}" ${String(cur) === String(x) ? 'selected' : ''}>${esc(label(x))}</option>`).join('')}</select>`;
  return `<form class="box studio-form" data-studio-form="${esc(c?.id || 'new')}" autocomplete="off">
    <h3 style="margin-top:0">${esc(t(c ? 'studio.editChannel' : 'studio.newChannel'))}</h3>
    <div class="studio-platforms">${Object.entries(st.platforms).map(([k, p]) => `<label class="choice"><input type="radio" name="platform" value="${k}" ${v.platform === k ? 'checked' : ''} /><span><strong>${p.icon} ${esc(p.name)}</strong></span></label>`).join('')}</div>
    <div class="acc-task-row">
      <label><span>${esc(t('studio.name'))}</span><input name="name" maxlength="60" value="${esc(v.name)}" placeholder="@my.channel" /></label>
      <label><span>${esc(t('studio.language'))}</span><input name="language" maxlength="30" value="${esc(v.language)}" placeholder="${esc(t('studio.languagePh'))}" /></label>
    </div>
    <label>${esc(t('studio.niche'))}</label><input name="niche" maxlength="300" value="${esc(v.niche)}" placeholder="${esc(t('studio.nichePh'))}" />
    <label>${esc(t('studio.audience'))}</label><input name="audience" maxlength="200" value="${esc(v.audience)}" placeholder="${esc(t('studio.audiencePh'))}" />
    <div class="acc-task-row">
      <label><span>${esc(t('studio.styleLabel'))}</span>${sel('style', STUDIO_STYLES, v.style)}</label>
      <label><span>${esc(t('studio.length'))}</span>${sel('seconds', [15, 30, 45, 60], v.seconds, (x) => `${x} s`)}</label>
      <label><span>${esc(t('studio.tone'))}</span><input name="tone" maxlength="100" value="${esc(v.tone)}" placeholder="${esc(t('studio.tonePh'))}" /></label>
    </div>
    <div class="acc-task-row">
      <label><span>${esc(t('studio.visualsLabel'))}</span>${sel('visuals', STUDIO_VISUALS, v.visuals)}</label>
      <label><span>${esc(t('studio.voiceLabel'))}</span>${sel('voice', STUDIO_VOICES, v.voice)}</label>
      <label><span>${esc(t('studio.voiceName'))}</span>${sel('voiceName', GEMINI_VOICE_NAMES, v.voiceName, (x) => x)}</label>
    </div>
    <div class="acc-task-row">
      <label><span>${esc(t('compose.brain'))}</span><select name="brain">
        <option value="" ${v.brain ? '' : 'selected'}>🤖 ${esc(t('brain.choice.auto'))}</option>
        <option value="local" ${v.brain === 'local' ? 'selected' : ''}>🏠 ${esc(t('brain.choice.local'))}</option>
        <option value="claude" ${v.brain === 'claude' ? 'selected' : ''} ${state.claude?.keySet || v.brain === 'claude' ? '' : 'disabled'}>✳️ Claude</option>
        <option value="gemini" ${v.brain === 'gemini' ? 'selected' : ''} ${state.gemini?.keySet || v.brain === 'gemini' ? '' : 'disabled'}>✦ Gemini</option>
      </select></label>
      <label><span>${esc(t('studio.agent'))}</span><select name="agentId">${state.agents.map((a) => `<option value="${a.id}" ${v.agentId === a.id ? 'selected' : ''}>${esc(a.emoji)} ${esc(a.name)}</option>`).join('')}</select></label>
    </div>
    <p class="note" style="margin-top:2px">${esc(t('studio.brainTip'))}</p>
    <div class="acc-task-row">
      <label><span>${esc(t('studio.perWeekLabel'))}</span><input name="perWeek" type="number" min="0" max="21" value="${esc(v.perWeek)}" /></label>
      <label><span>${esc(t('studio.times'))}</span><input name="times" value="${esc(v.times.join(', '))}" placeholder="12:30, 19:00" /></label>
    </div>
    <div class="acc-task-row">
      <label><span>${esc(t('studio.cta'))}</span><input name="cta" maxlength="150" value="${esc(v.cta)}" placeholder="${esc(t('studio.ctaPh'))}" /></label>
      <label><span>${esc(t('studio.hashtags'))}</span><input name="hashtags" maxlength="200" value="${esc(v.hashtags)}" placeholder="#tips #daily" /></label>
    </div>
    <label class="ability"><input type="checkbox" name="autopilot" ${v.autopilot ? 'checked' : ''} /><span>🤖 ${esc(t('studio.autopilot'))}<small>${esc(t('studio.autopilotHint'))}</small></span></label>
    <label class="ability"><input type="checkbox" name="autoPost" ${v.autoPost ? 'checked' : ''} /><span>🚀 ${esc(t('studio.autoPost'))}<small>${esc(t('studio.autoPostHint'))}</small></span></label>
    <label class="ability"><input type="checkbox" name="on" ${v.on ? 'checked' : ''} /><span>✅ ${esc(t('studio.on'))}</span></label>
    <div class="row"><button type="button" class="ghost" data-studio="cancel">${esc(t('eng.close'))}</button><button type="submit" class="primary">${esc(t('settings.save'))}</button></div>
  </form>`;
}

// A video in the viewer: the player, its caption, its scenes, its log.
function studioWatch(v) {
  const st = eng.studio;
  const c = st?.channels.find((x) => x.id === v.channelId);
  const tags = (v.hashtags || []).map((x) => `#${x}`).join(' ');
  const made = v.made ? [v.made.visuals && t(`studio.visuals.${v.made.visuals}`), v.made.veo && '🎥 Veo', v.made.voice !== 'none' && `🗣️ ${t(`studio.voice.${v.made.voice}`)}`, v.made.music && '🎵', v.made.words && '🔤'].filter(Boolean).join(' · ') : '';
  showViewer(`🎬 ${v.title || t('studio.untitled')}`, `<div class="studio-watch">
      ${v.files?.video ? `<video src="/api/studio/videos/${esc(v.id)}/video?v=${v.readyAt || 0}" controls playsinline preload="metadata"></video>` : ''}
      <div class="studio-watch-side">
        <p class="note" style="margin-top:0">${c ? `${st.platforms[c.platform].icon} ${esc(c.name)} · ` : ''}${esc(t(`studio.s.${v.status}`))}${v.seconds ? ` · ${Math.round(v.seconds)} s` : ''}${made ? ` · ${esc(made)}` : ''}</p>
        <h4>${esc(t('studio.caption'))}</h4>
        <form data-studio-caption="${esc(v.id)}"><textarea name="caption" rows="5" maxlength="2200">${esc(v.caption || '')}</textarea>
          <input name="hashtags" value="${esc(tags)}" aria-label="${esc(t('studio.hashtags'))}" />
          <div class="row"><span></span><button type="submit" class="small">${esc(t('settings.save'))}</button></div></form>
        <h4>${esc(t('studio.scenes'))}</h4>
        <ol class="studio-scenes">${(v.scenes || []).map((s) => `<li><b>${esc(s.text).replace(/\*([^*]+)\*/g, '<mark>$1</mark>')}</b><br /><small>🗣️ ${esc(s.say)}</small></li>`).join('')}</ol>
        <details><summary>${esc(t('studio.log'))}</summary><ul class="studio-log">${(v.log || []).map((l) => `<li><small>${esc(new Date(l.t).toLocaleTimeString())}</small> ${esc(l.text)}</li>`).join('')}</ul></details>
      </div>
    </div>`);
}

// ---------- 🤖 the autonomous team (the Money engine's first tab) ----------
//
// The agents find, start and run money-making ventures by themselves on
// Claude or Gemini (server/autonomy.js). The owner answers the questions
// first, sets every permission in one card, then follows the ventures,
// answers the team's questions when they like and allows what was refused.
// A form being edited isn't drawn again under the owner's fingers: each
// part of the page is drawn on its own, and a part with unsaved input waits.

const AUTO_PERMS = [['post', '📣'], ['message', '✉️'], ['api', '🔌'], ['terminal', '⌨️'], ['spend', '💳']];
const AUTO_KIND = { ideas: '💡', plan: '🗺️', step: '🛠️', review: '🧭' };
const AUTO_STATUS = { active: '🟢', paused: '⏸️', done: '🏁', dropped: '🗑️' };

async function loadAutonomy() {
  if (eng.autoLoading) return;
  eng.autoLoading = true;
  try {
    eng.auto = await api('/api/autonomy');
  } catch (err) {
    if ($('#auto')) $('#auto').innerHTML = `<p class="note">${esc(t(err.message))}</p>`;
    return;
  } finally {
    eng.autoLoading = false;
  }
  if (state.view.name !== 'engine') return;
  if (eng.tab === 'auto') renderAutonomy();
  if (eng.tab === 'overview') renderEngineLive();
}

const autoName = (id) => {
  const a = agentById(id);
  return a ? `${a.emoji || '🤖'} ${a.name}` : id;
};
const autoMoney = (v) => (Math.round((Number(v) || 0) * 100) / 100).toLocaleString(document.documentElement.lang || undefined, { maximumFractionDigits: 2 });

// A <details> that stays as the owner left it when the page is drawn again.
function autoDetails(key, open, summary, body, cls = '') {
  const isOpen = eng.autoOpen[key] ?? open;
  return `<details class="auto-part ${cls}" data-auto-open="${key}" ${isOpen ? 'open' : ''}><summary>${summary}</summary><div class="auto-part-body">${body}</div></details>`;
}

function renderAutonomy() {
  const box = $('#auto');
  const a = eng.auto;
  if (!box || !a) return;
  if (!box.querySelector('#auto-head')) {
    box.innerHTML = '<div id="auto-head"></div><div id="auto-wait"></div><div id="auto-s-questions"></div><div id="auto-s-brief"></div><div id="auto-s-perms"></div><div id="auto-ventures"></div><div id="auto-ideas"></div><div id="auto-learn"></div><div id="auto-feed"></div>';
  }
  $('#auto-head').innerHTML = autoHeadHtml(a);
  // (a part with unsaved input is left as it is)
  const dirty = (...k) => k.some((x) => eng.autoDirty.has(x));
  if (!dirty('wait')) $('#auto-wait').innerHTML = autoWaitHtml(a);
  const setup = autoSetupParts(a);
  if (!dirty('answers', 'followups')) $('#auto-s-questions').innerHTML = setup.questions;
  if (!dirty('brief')) $('#auto-s-brief').innerHTML = setup.brief;
  if (!dirty('perms')) $('#auto-s-perms').innerHTML = setup.perms;
  $('#auto-ventures').innerHTML = autoVenturesHtml(a);
  $('#auto-ideas').innerHTML = autoIdeasHtml(a);
  $('#auto-learn').innerHTML = autoLearnHtml(a);
  $('#auto-feed').innerHTML = autoFeedHtml(a);
}

// The state, the switch, the numbers, and who does what right now.
function autoHeadHtml(a) {
  const s = a.status || { state: 'off' };
  const ready = a.brief?.ready && !a.missing.length;
  const icon = s.state === 'working' ? '🟢' : s.state === 'waiting' ? '⏳' : '⚪';
  const title = s.state === 'working' ? t('auto.state.working') : s.state === 'waiting' ? t('auto.state.waiting') : t('auto.state.off');
  const why = s.why ? t(s.why) : !ready ? t('auto.why.brief') : '';
  const c = a.cloud || {};
  const brain = a.perms.brain === 'gemini' ? '✦ Gemini' : '✳️ Claude';
  const steps = ['questions', 'brief', 'perms', 'run'];
  const at = !a.missing.length ? (a.brief?.ready ? (a.on ? 4 : 3) : 2) : 1;
  const tile = (label, value, sub = '') => `<div class="eng-kpi"><small>${esc(label)}</small><b>${esc(value)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}</div>`;
  const work = (a.work || []).map((w) => `<li>${AUTO_KIND[w.kind] || '🛠️'} <b>${esc(autoName(w.agentId))}</b> <small>${esc(t(`auto.kind.${w.kind}`))}${w.status === 'running' ? ` · ${esc(t('auto.now'))}` : ''}</small><span>${esc(w.prompt)}</span></li>`).join('');
  return `<div class="box auto-head auto-${esc(s.state)}">
    <div class="auto-head-top">
      <div class="auto-state"><span class="auto-dot">${icon}</span><div><b>${esc(title)}</b>${why ? `<small>${esc(why)}</small>` : `<small>${esc(t('auto.goal'))}</small>`}</div></div>
      <div class="auto-switch">${a.on
        ? `<button type="button" class="ghost" data-auto="stop">⏹ ${esc(t('auto.stop'))}</button>`
        : `<button type="button" class="primary" data-auto="start" ${ready && a.here ? '' : 'disabled'}>▶ ${esc(t('auto.start'))}</button>`}</div>
    </div>
    <ol class="auto-steps">${steps.map((k, i) => `<li class="${i + 1 < at ? 'done' : i + 1 === at ? 'now' : ''}">${i + 1 < at ? '✓' : `${i + 1}.`} ${esc(t(`auto.step.${k}`))}</li>`).join('')}</ol>
    <div class="eng-kpis">
      ${tile(`🚀 ${t('auto.kpi.ventures')}`, String(a.stats.active || 0), t('auto.kpi.ideas', { n: a.ideas.length }))}
      ${tile(`🛠️ ${t('auto.kpi.steps')}`, String(a.stats.done || 0), t('auto.kpi.failed', { n: a.stats.failed || 0 }))}
      ${tile(`💵 ${t('auto.kpi.income')}`, autoMoney(a.stats.income), t('auto.kpi.cost', { n: autoMoney(a.stats.cost) }))}
      ${tile(`${brain}`, `${c.today?.steps || 0} / ${c.perDay || 0}`, t(c.keySet ? 'auto.kpi.stepsToday' : 'auto.kpi.noKey'))}
    </div>
    ${work ? `<h4>${esc(t('auto.working'))}</h4><ul class="auto-work">${work}</ul>` : ''}
    ${a.here ? '' : `<p class="note">${esc(t('auto.onlyHere'))}</p>`}
  </div>`;
}

// What waits for the owner: the requests (allow with one click) and the team's questions.
function autoWaitHtml(a) {
  const reqs = a.requests || [];
  const open = (a.ownerQuestions || []).filter((q) => !q.answer);
  if (!reqs.length && !open.length) return '';
  const perm = (p) => (p ? t(`auto.perm.${p}`) : t('auto.perm.never'));
  return `<h3>⏳ ${esc(t('auto.waitTitle'))}</h3><ul class="eng-waiting auto-wait">
    ${reqs.map((r) => `<li><span>🔓 <b>${esc(autoName(r.agentId))}</b> ${esc(t('auto.req.wanted'))}: ${esc(r.text)}${r.count > 1 ? ` <small>×${r.count}</small>` : ''}<br /><small>${esc(t('auto.req.needs', { perm: perm(r.perm) }))}</small></span>
      ${r.perm && a.here ? `<button type="button" class="small primary" data-auto="allow" data-id="${esc(r.id)}">✅ ${esc(t('auto.req.allow'))}</button>` : ''}
      ${a.here ? `<button type="button" class="small ghost" data-auto="dismiss" data-id="${esc(r.id)}">${esc(t('auto.req.dismiss'))}</button>` : ''}</li>`).join('')}
    ${open.map((q) => `<li><span>❓ <b>${esc(autoName(q.agentId))}</b>: ${esc(q.text)}<br /><small>${esc(t('auto.q.noWait'))}</small></span>
      ${a.here ? `<form class="auto-answer" data-auto-answer="${esc(q.id)}"><input name="answer" maxlength="1200" placeholder="${esc(t('auto.q.answerPh'))}" aria-label="${esc(t('auto.q.answerPh'))}" /><button type="submit" class="small primary">${esc(t('eng.answer'))}</button></form>` : ''}</li>`).join('')}
  </ul>`;
}

// ① the questions ② the brief ③ the permissions
function autoSetupParts(a) {
  const answers = a.brief?.answers || {};
  const ready = a.brief?.ready;
  const disabled = a.here ? '' : 'disabled';
  const field = (q) => {
    const label = `<b>${esc(t(`auto.q.${q.id}`))}</b>${q.required ? ' <span class="auto-req" aria-hidden="true">*</span>' : ''}`;
    if (q.kind === 'text') return `<li><label for="aq-${q.id}">${label}</label><textarea id="aq-${q.id}" name="${q.id}" rows="2" maxlength="1200" placeholder="${esc(t(`auto.q.${q.id}.ph`))}" ${q.required ? 'required' : ''} ${disabled}>${esc(answers[q.id] || '')}</textarea></li>`;
    const multi = q.kind === 'multi';
    const chosen = multi ? answers[q.id] || [] : [answers[q.id]];
    // (a group, not a fieldset: its legend would leave the list's number beside the options)
    return `<li><div role="group" aria-labelledby="aq-${q.id}"><span class="auto-ql" id="aq-${q.id}">${label}</span><div class="auto-opts">${q.options.map((o) => `<label class="auto-opt"><input type="${multi ? 'checkbox' : 'radio'}" name="${q.id}" value="${o}" ${chosen.includes(o) ? 'checked' : ''} ${disabled} /><span>${esc(t(`auto.q.${q.id}.o.${o}`))}</span></label>`).join('')}</div></div></li>`;
  };
  const answered = a.questions.filter((q) => answers[q.id] !== undefined).length;
  const questions = `<form data-auto-form="answers" class="auto-form" autocomplete="off">
      <p class="note">${esc(t('auto.q.hint'))}</p>
      <ol class="auto-questions">${a.questions.map(field).join('')}</ol>
      ${a.here ? `<div class="auto-acts"><button type="submit" value="save" class="ghost">💾 ${esc(t('auto.q.save'))}</button><button type="submit" value="brief" class="ghost">📝 ${esc(t('auto.q.skip'))}</button><button type="submit" value="followups" class="primary">✨ ${esc(t('auto.q.next'))}</button></div>` : ''}
    </form>`;
  const fu = a.brief?.followups || [];
  const followups = fu.length ? `<form data-auto-form="followups" class="auto-form" autocomplete="off">
      <p class="note">${esc(t('auto.f.hint'))}</p>
      <ol class="auto-questions">${fu.map((f, i) => `<li><label for="af-${i}"><b>${esc(f.q)}</b></label><textarea id="af-${i}" name="f${i}" rows="2" maxlength="1200" ${disabled}>${esc(f.a || '')}</textarea></li>`).join('')}</ol>
      ${a.here ? `<div class="auto-acts"><button type="submit" value="brief" class="primary">📝 ${esc(t('auto.f.write'))}</button></div>` : ''}
    </form>` : '';
  const brief = ready
    ? (eng.autoEditBrief
      ? `<form data-auto-form="brief" class="auto-form"><textarea name="summary" rows="14" maxlength="6000">${esc(a.brief.summary)}</textarea><div class="auto-acts"><button type="button" class="ghost" data-auto="brief-cancel">${esc(t('eng.close'))}</button><button type="submit" class="primary">💾 ${esc(t('settings.save'))}</button></div></form>`
      : `<div class="md auto-brief">${markdown(a.brief.summary)}</div>${a.here ? `<div class="auto-acts"><button type="button" class="ghost small" data-auto="brief-edit">✏️ ${esc(t('auto.b.edit'))}</button></div>` : ''}`)
    : `<p class="empty">${esc(t('auto.b.none'))}</p>`;
  return {
    questions: autoDetails('questions', !ready, `① ${esc(t('auto.step.questions'))} <small>${esc(t('auto.q.count', { n: answered, of: a.questions.length }))}</small>`, questions + followups),
    brief: autoDetails('brief', false, `② ${esc(t('auto.step.brief'))} <small>${esc(ready ? t('auto.b.ready') : t('auto.b.notYet'))}</small>`, brief),
    perms: autoDetails('perms', ready && !a.on, `③ ${esc(t('auto.step.perms'))} <small>${esc(t('auto.p.sub'))}</small>`, autoPermsHtml(a), 'auto-perms-part'),
  };
}

// Every permission of the autonomous work, in one card.
function autoPermsHtml(a) {
  const p = a.perms;
  const disabled = a.here ? '' : 'disabled';
  // (the chosen AI's numbers come with this page, fresh; the other one's from the snapshot)
  const cloud = (k) => (p.brain === k ? a.cloud : state[k]);
  const brainOpt = (k, name) => {
    const c = cloud(k);
    const sub = c?.keySet ? t('auto.p.usage', { n: c.today?.steps || 0, of: c.perDay }) : t('auto.p.noKey');
    return `<label class="choice"><input type="radio" name="brain" value="${k}" ${p.brain === k ? 'checked' : ''} ${disabled} /><span><strong>${name}</strong><small>${esc(sub)}</small></span></label>`;
  };
  const chosen = cloud(p.brain);
  const agents = state.agents.map((ag) => `<label class="auto-opt"><input type="checkbox" name="agents" value="${ag.id}" ${!p.agents.length || p.agents.includes(ag.id) ? 'checked' : ''} ${disabled} /><span>${esc(ag.emoji)} ${esc(ag.name)}</span></label>`).join('');
  const radio = (name, value, label, sub = '') => `<label class="choice"><input type="radio" name="${name}" value="${value}" ${p[name] === value ? 'checked' : ''} ${disabled} /><span><strong>${label}</strong>${sub ? `<small>${esc(sub)}</small>` : ''}</span></label>`;
  return `<form data-auto-form="perms" class="auto-form auto-perms" autocomplete="off">
    <p class="note">${esc(t('auto.p.hint'))}</p>
    <fieldset><legend>🧠 ${esc(t('auto.p.brain'))}</legend>
      <div class="auto-choices">${brainOpt('claude', '✳️ Claude')}${brainOpt('gemini', '✦ Gemini')}</div>
      ${chosen?.keySet ? '' : `<div class="auto-key"><input type="password" name="key" autocomplete="off" placeholder="${esc(t('auto.p.keyPh', { name: p.brain === 'gemini' ? 'Gemini' : 'Claude' }))}" aria-label="${esc(t('auto.p.keyPh', { name: p.brain === 'gemini' ? 'Gemini' : 'Claude' }))}" ${disabled} /><button type="button" class="small" data-auto="key" ${disabled}>🔑 ${esc(t('auto.p.connect'))}</button></div>`}
      <label class="auto-inline"><span>${esc(t('auto.p.perDay'))}</span><input type="number" name="perDay" min="10" max="5000" step="10" value="${esc(String(chosen?.perDay || a.cloud?.perDay || 300))}" ${disabled} /></label>
      <p class="note">${esc(t('auto.p.perDayHint'))}</p>
    </fieldset>
    <fieldset><legend>👥 ${esc(t('auto.p.team'))}</legend>
      <div class="auto-opts">${agents}</div>
      <label class="auto-inline"><span>${esc(t('auto.p.ventures'))}</span><input type="number" name="ventures" min="1" max="6" value="${esc(String(p.ventures))}" ${disabled} /></label>
      <div class="auto-choices">${radio('hours', 'always', `🌙 ${esc(t('auto.p.always'))}`)}${radio('hours', 'team', `🕘 ${esc(t('auto.p.teamHours'))}`)}</div>
    </fieldset>
    <fieldset><legend>🌐 ${esc(t('auto.p.browser'))}</legend>
      <div class="auto-choices">${radio('browser', 'off', `🚫 ${esc(t('auto.p.browser.off'))}`)}${radio('browser', 'read', `👀 ${esc(t('auto.p.browser.read'))}`)}${radio('browser', 'act', `🖱️ ${esc(t('auto.p.browser.act'))}`)}</div>
    </fieldset>
    <fieldset><legend>✅ ${esc(t('auto.p.free'))}</legend>
      ${AUTO_PERMS.map(([k, icon]) => `<label class="ability"><input type="checkbox" name="${k}" ${p[k] ? 'checked' : ''} ${disabled} /><span>${icon} ${esc(t(`auto.perm.${k}`))}<small>${esc(t(`auto.perm.${k}.hint`))}</small></span></label>`).join('')}
      <label class="auto-inline"><span>💳 ${esc(t('auto.p.spendLimit'))}</span><input type="number" name="spendLimit" min="0" max="1000000" value="${esc(String(p.spendLimit))}" ${disabled} /></label>
    </fieldset>
    <p class="note auto-never">🚫 ${esc(t('auto.p.never'))}</p>
    ${a.here ? `<div class="auto-acts"><button type="submit" class="primary">💾 ${esc(t('auto.p.save'))}</button></div>` : ''}
  </form>`;
}

function autoVenturesHtml(a) {
  const list = a.ventures || [];
  if (!list.length) return `<h3>🚀 ${esc(t('auto.v.title'))}</h3><p class="empty">${esc(t(a.on ? 'auto.v.soon' : 'auto.v.none'))}</p>`;
  const card = (v) => {
    const last = v.metrics?.at(-1);
    const log = (v.log || []).slice().reverse().map((l) => `<li class="${l.ok === false ? 'bad' : ''}"><small>${esc(relTime(l.at))} · ${esc(autoName(l.agentId))}</small> ${l.kind && AUTO_KIND[l.kind] ? AUTO_KIND[l.kind] : '📝'} ${esc(l.text)}</li>`).join('');
    const acts = a.here ? [
      v.status === 'active' ? `<button type="button" class="small ghost" data-auto="pause" data-id="${esc(v.id)}">⏸️ ${esc(t('auto.v.pause'))}</button>` : '',
      v.status === 'paused' ? `<button type="button" class="small primary" data-auto="resume" data-id="${esc(v.id)}">▶ ${esc(t('auto.v.resume'))}</button>` : '',
      v.status === 'active' || v.status === 'paused' ? `<button type="button" class="small ghost" data-auto="drop" data-id="${esc(v.id)}">🗑️ ${esc(t('auto.v.drop'))}</button>` : '',
    ].join('') : '';
    return `<article class="auto-venture ${esc(v.status)}">
      <div class="auto-v-head"><b>${esc(v.title)}</b><span class="auto-badge ${esc(v.status)}">${AUTO_STATUS[v.status] || ''} ${esc(t(`auto.v.${v.status}`))}</span></div>
      <small>${esc(t('auto.v.owner', { who: autoName(v.owner) }))} · ${esc(t('auto.v.steps', { n: v.steps || 0 }))}${v.pending ? ` · ${esc(t('auto.v.going', { n: v.pending }))}` : ''}${v.planned ? '' : ` · ${esc(t('auto.v.planning'))}`}</small>
      <div class="auto-v-money"><span>💵 ${esc(autoMoney(v.income))}</span><span>💸 ${esc(autoMoney(v.cost))}</span>${last ? `<span>📈 ${esc(last.text)}</span>` : ''}</div>
      ${v.idea ? `<p>${esc(v.idea)}</p>` : ''}
      ${v.money ? `<small>💰 ${esc(v.money)}</small>` : ''}
      ${v.reason ? `<small class="auto-reason">ℹ️ ${esc(v.reason)}</small>` : ''}
      ${v.lessons?.length ? `<small>🎓 ${esc(v.lessons.slice(-3).join(' · '))}</small>` : ''}
      ${log ? autoDetails(`log-${v.id}`, false, `${esc(t('auto.v.log'))} (${v.log.length})`, `<ul class="auto-log">${log}</ul>`) : ''}
      ${acts ? `<div class="auto-acts">${acts}</div>` : ''}
    </article>`;
  };
  return `<h3>🚀 ${esc(t('auto.v.title'))}</h3><div class="auto-grid">${list.map(card).join('')}</div>`;
}

function autoIdeasHtml(a) {
  const ideas = a.ideas || [];
  if (!ideas.length) return '';
  const card = (i) => `<article class="auto-idea">
      <div class="auto-v-head"><b>${esc(i.title)}</b><span class="auto-score" title="${esc(t('auto.i.score'))}">${esc(String(i.score))}/10</span></div>
      <small>${esc(t('auto.i.by', { who: autoName(i.by) }))}${i.owner ? ` · ${esc(t('auto.i.owner', { who: autoName(i.owner) }))}` : ''}</small>
      ${i.idea ? `<p>${esc(i.idea)}</p>` : ''}
      ${i.money ? `<small>💰 ${esc(i.money)}</small>` : ''}
      <small>${[i.cost && `💸 ${i.cost}`, i.firstIncome && `⏱️ ${i.firstIncome}`, i.risk && `⚠️ ${i.risk}`].filter(Boolean).map(esc).join(' · ')}</small>
      ${i.needs ? `<small>🙋 ${esc(i.needs)}</small>` : ''}
      ${a.here ? `<div class="auto-acts"><button type="button" class="small ghost" data-auto="idea-drop" data-id="${esc(i.id)}">${esc(t('auto.i.drop'))}</button><button type="button" class="small primary" data-auto="idea-start" data-id="${esc(i.id)}">▶ ${esc(t('auto.i.start'))}</button></div>` : ''}
    </article>`;
  return `<h3>💡 ${esc(t('auto.i.title'))}</h3><p class="note">${esc(t('auto.i.hint'))}</p><div class="auto-grid">${ideas.map(card).join('')}</div>`;
}

// What the team learned, and each agent's memory of it.
function autoLearnHtml(a) {
  const lessons = a.lessons || [];
  const mem = Object.entries(a.memory || {}).filter(([, l]) => l.length);
  if (!lessons.length && !mem.length) return '';
  const team = lessons.length ? `<ul class="auto-lessons">${lessons.slice(0, 12).map((l) => `<li>🎓 ${esc(l.text)} <small>${esc(autoName(l.agentId))} · ${esc(relTime(l.at))}</small></li>`).join('')}</ul>` : '';
  const agents = mem.length ? `<div class="auto-memory">${mem.map(([id, l]) => `<div class="auto-mem"><b>${esc(autoName(id))}</b><ul>${l.slice(0, 4).map((x) => `<li>${esc(x)}</li>`).join('')}</ul><button type="button" class="small ghost" data-auto="memory" data-id="${esc(id)}">🧠 ${esc(t('auto.l.open'))}</button></div>`).join('')}</div>` : '';
  return `<h3>🎓 ${esc(t('auto.l.title'))}</h3><p class="note">${esc(t('auto.l.hint'))}</p>${team}${agents ? autoDetails('memory', false, `🧠 ${esc(t('auto.l.memory'))}`, agents) : ''}`;
}

function autoFeedHtml(a) {
  const events = a.events || [];
  const answered = (a.ownerQuestions || []).filter((q) => q.answer);
  const feed = events.length ? `<ul class="auto-feed">${events.slice(0, 30).map((e) => `<li><small>${esc(relTime(e.at))}</small> ${esc(e.text)}</li>`).join('')}</ul>` : '';
  const qa = answered.length ? `<ul class="auto-feed">${answered.slice(0, 20).map((q) => `<li>❓ ${esc(q.text)}<br />↪ <b>${esc(q.answer)}</b> <small>${esc(autoName(q.agentId))} · ${esc(relTime(q.answeredAt))}</small></li>`).join('')}</ul>` : '';
  return `${feed ? autoDetails('feed', false, `📡 ${esc(t('auto.feed'))}`, feed) : ''}${qa ? autoDetails('answered', false, `💬 ${esc(t('auto.answered'))}`, qa) : ''}`;
}

// The answers in a form, as the server takes them.
function autoAnswersOf(form) {
  const out = {};
  for (const q of eng.auto?.questions || []) {
    if (q.kind === 'multi') out[q.id] = [...form.querySelectorAll(`[name="${q.id}"]:checked`)].map((x) => x.value);
    else if (q.kind === 'choice') out[q.id] = form.querySelector(`[name="${q.id}"]:checked`)?.value || '';
    else out[q.id] = form.querySelector(`[name="${q.id}"]`)?.value || '';
  }
  return out;
}

function autoPermsOf(form) {
  const checked = [...form.querySelectorAll('[name="agents"]:checked')].map((x) => x.value);
  return {
    perms: {
      brain: form.querySelector('[name="brain"]:checked')?.value || 'claude',
      agents: checked.length === state.agents.length ? [] : checked,
      ventures: Number(form.ventures.value) || 3,
      hours: form.querySelector('[name="hours"]:checked')?.value || 'always',
      browser: form.querySelector('[name="browser"]:checked')?.value || 'read',
      ...Object.fromEntries(AUTO_PERMS.map(([k]) => [k, form[k].checked])),
      spendLimit: Number(form.spendLimit.value) || 0,
    },
    perDay: Number(form.perDay.value) || 0,
  };
}

async function autoSend(path, body, method = 'POST') {
  eng.auto = await api(`/api/autonomy${path}`, { method, body });
  renderAutonomy();
  return eng.auto;
}

panel.addEventListener('toggle', (e) => {
  const d = e.target.closest?.('[data-auto-open]');
  if (d) eng.autoOpen[d.dataset.autoOpen] = d.open;
}, true);

panel.addEventListener('input', (e) => {
  const f = e.target.closest?.('[data-auto-form]');
  if (f) eng.autoDirty.add(f.dataset.autoForm);
  if (e.target.closest?.('[data-auto-answer]')) eng.autoDirty.add('wait');
});

panel.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-auto]');
  if (!b || !panel.contains(b)) return;
  const what = b.dataset.auto;
  const id = b.dataset.id ? encodeURIComponent(b.dataset.id) : '';
  try {
    if (what === 'start') {
      await autoSend('/start', {});
      toast(`🤖 ${t('auto.started')}`);
    } else if (what === 'stop') {
      if (!armed('auto-stop', b)) return;
      await autoSend('/stop', {});
      toast(t('auto.stopped'));
    } else if (what === 'allow' || what === 'dismiss') {
      await autoSend(`/requests/${id}`, { allow: what === 'allow' });
      if (what === 'allow') toast(`✅ ${t('auto.req.allowed')}`);
    } else if (what === 'pause' || what === 'resume') {
      await autoSend(`/ventures/${id}`, { action: what });
    } else if (what === 'drop') {
      if (!armed(`auto-drop-${id}`, b)) return;
      await autoSend(`/ventures/${id}`, { action: 'drop' });
    } else if (what === 'idea-start' || what === 'idea-drop') {
      await autoSend(`/ideas/${id}`, { action: what === 'idea-start' ? 'start' : 'drop' });
      if (what === 'idea-start') toast(`🚀 ${t('auto.i.started')}`);
    } else if (what === 'brief-edit' || what === 'brief-cancel') {
      eng.autoEditBrief = what === 'brief-edit';
      eng.autoDirty.delete('brief');
      eng.autoOpen.brief = true;
      $('#auto-s-brief').innerHTML = autoSetupParts(eng.auto).brief;
    } else if (what === 'memory') {
      openAgent(b.dataset.id, 'brain');
    } else if (what === 'key') {
      // the online AI's key, saved when it works (the same as Accounts › Who does it)
      const form = b.closest('form');
      const provider = form.querySelector('[name="brain"]:checked')?.value || 'claude';
      const key = form.key.value.trim();
      if (!key) return toast(t('coach.noKey'));
      b.disabled = true;
      await api('/api/coach/key', { method: 'POST', body: { provider, key } });
      toast(`🔑 ${t('auto.p.keySaved')}`);
      eng.autoDirty.delete('perms');
      await loadAutonomy();
    }
  } catch (err) {
    b.disabled = false;
    toast(`${t(err.message)}${err.detail ? ` (${err.detail})` : ''}`);
  }
});

panel.addEventListener('submit', async (e) => {
  const answer = e.target.closest('[data-auto-answer]');
  const form = e.target.closest('[data-auto-form]');
  if (!answer && !form) return;
  e.preventDefault();
  const button = e.submitter || form?.querySelector('[type="submit"]');
  try {
    if (answer) {
      const text = answer.answer.value.trim();
      if (!text) return;
      eng.autoDirty.delete('wait');
      await autoSend(`/questions/${encodeURIComponent(answer.dataset.autoAnswer)}`, { answer: text });
      return toast(t('auto.q.thanks'));
    }
    const kind = form.dataset.autoForm;
    const act = e.submitter?.value || '';
    if (button) button.disabled = true;
    if (kind === 'answers') {
      const answers = autoAnswersOf(form);
      if (act === 'save') {
        eng.autoDirty.delete('answers');
        await autoSend('/answers', { answers }, 'PUT');
        toast(t('auto.q.saved'));
      } else {
        toast(`✨ ${t(act === 'brief' ? 'auto.b.writing' : 'auto.f.asking')}`);
        if (act === 'brief') eng.autoOpen.brief = true;
        eng.autoDirty.delete('answers');
        await autoSend(act === 'brief' ? '/brief' : '/followups', { answers });
        if (act === 'brief') eng.autoOpen.questions = false;
      }
    }
    if (kind === 'followups') {
      const list = [...form.querySelectorAll('textarea')].map((x) => x.value);
      toast(`✨ ${t('auto.b.writing')}`);
      eng.autoDirty.delete('followups');
      eng.autoOpen.questions = false;
      eng.autoOpen.brief = true;
      eng.autoOpen.perms = true;
      await autoSend('/brief', { followups: list });
    }
    if (kind === 'brief') {
      eng.autoEditBrief = false;
      eng.autoDirty.delete('brief');
      await autoSend('/brief', { summary: form.summary.value }, 'PUT');
      toast(t('settings.saved'));
    }
    if (kind === 'perms') {
      eng.autoDirty.delete('perms');
      await autoSend('/settings', autoPermsOf(form), 'PUT');
      toast(`🔐 ${t('auto.p.saved')}`);
    }
  } catch (err) {
    toast(`${t(err.message)}${err.detail ? ` (${err.detail})` : ''}`);
  } finally {
    if (button) button.disabled = false;
  }
});

panel.addEventListener('click', async (e) => {
  const tab = e.target.closest('[data-eng-tab]');
  if (tab && panel.contains(tab)) {
    eng.tab = tab.dataset.engTab;
    store('hq-engine-tab', eng.tab);
    for (const b of panel.querySelectorAll('[data-eng-tab]')) {
      b.classList.toggle('active', b === tab);
      b.setAttribute('aria-selected', String(b === tab));
    }
    renderEngineTab();
    return;
  }
  const job = e.target.closest('[data-eng-job]');
  if (job && panel.contains(job)) {
    eng.editJob = eng.editJob === job.dataset.engJob ? '' : job.dataset.engJob;
    renderEngineLive();
    return;
  }
  const filter = e.target.closest('[data-studio-filter]');
  if (filter && panel.contains(filter)) {
    eng.filter = filter.dataset.studioFilter;
    renderStudio();
    return;
  }
  const sb = e.target.closest('[data-studio]');
  const vb = e.target.closest('[data-studio-v]');
  if ((!sb || !panel.contains(sb)) && (!vb || !panel.contains(vb))) return;
  try {
    if (sb) {
      const what = sb.dataset.studio;
      const id = sb.dataset.id;
      if (what === 'install') await api('/api/studio/ffmpeg/install', { method: 'POST', body: {} });
      if (what === 'keys') return openAccounts('brain');
      if (what === 'signin') return openAccounts('sites');
      if (what === 'add') {
        eng.adding = true;
        eng.editChannel = '';
        return renderStudio();
      }
      if (what === 'cancel') {
        eng.adding = false;
        eng.editChannel = '';
        return renderStudio();
      }
      if (what === 'edit') {
        eng.editChannel = eng.editChannel === id ? '' : id;
        eng.adding = false;
        return renderStudio();
      }
      if (what === 'del') {
        if (!armed(`studio-del-${id}`, sb)) return;
        await api(`/api/studio/channels/${encodeURIComponent(id)}`, { method: 'DELETE' });
      }
      if (what === 'make') {
        const topic = panel.querySelector(`[data-studio-topic="${CSS.escape(id)}"]`)?.value || '';
        await api(`/api/studio/channels/${encodeURIComponent(id)}/make`, { method: 'POST', body: { topic } });
        toast(`🎬 ${t('studio.making')}`);
      }
      // the topic list: kept as written (one per line), or looked for by the channel's agent
      if (what === 'topics-save') {
        const topics = (panel.querySelector(`[data-studio-topics="${CSS.escape(id)}"]`)?.value || '').split('\n');
        eng.openTopics = id;
        await api(`/api/studio/channels/${encodeURIComponent(id)}/topics`, { method: 'PUT', body: { topics } });
        toast(t('studio.topicsSaved'));
        await loadStudio();
      }
      if (what === 'topics-find') {
        eng.openTopics = id;
        await api(`/api/studio/channels/${encodeURIComponent(id)}/find-topics`, { method: 'POST', body: {} });
        toast(`🔍 ${t('studio.findingTopicsToast')}`);
        await loadStudio();
      }
    }
    if (vb) {
      const what = vb.dataset.studioV;
      const id = vb.dataset.id;
      const v = eng.studio?.videos.find((x) => x.id === id);
      if (what === 'watch' || what === 'log' || what === 'caption') {
        if (v) studioWatch(v);
        return;
      }
      if (what === 'delete') {
        if (!armed(`studio-vdel-${id}`, vb)) return;
        await api(`/api/studio/videos/${encodeURIComponent(id)}`, { method: 'DELETE' });
      } else if (what === 'posted') {
        await api(`/api/studio/videos/${encodeURIComponent(id)}/posted`, { method: 'POST', body: {} });
      } else {
        await api(`/api/studio/videos/${encodeURIComponent(id)}/${what}`, { method: 'POST', body: {} });
        toast({ approve: `✅ ${t('studio.approved')}`, post: `🚀 ${t('studio.posting')}`, remake: `🔁 ${t('studio.making')}`, stats: `📊 ${t('studio.statsAsked')}`, reject: `🚫 ${t('studio.rejected')}` }[what] || t('settings.saved'));
      }
    }
    await loadStudio();
  } catch (err) {
    toast(`${t(err.message)}${err.detail ? ` (${err.detail})` : ''}`);
  }
});

panel.addEventListener('submit', async (e) => {
  const jobForm = e.target.closest('[data-eng-form]');
  const chForm = e.target.closest('[data-studio-form]');
  if (!jobForm && !chForm) return;
  e.preventDefault();
  try {
    if (jobForm) {
      const f = jobForm;
      const id = f.dataset.engForm;
      const schedule = f.kind.value ? { kind: f.kind.value, time: f.time.value || '09:00', ...(f.kind.value === 'weekly' ? { day: Number(f.day.value) } : {}) } : null;
      state.settings = await api('/api/settings', { method: 'PUT', body: { engineJobs: { [id]: { on: f.on.checked, brain: f.brain.value, schedule, notes: f.notes.value } } } });
      eng.editJob = '';
      toast(t('eng.jobSaved'));
      renderEngineLive();
    }
    if (chForm) {
      const f = chForm;
      const id = f.dataset.studioForm;
      const body = Object.fromEntries(['platform', 'name', 'niche', 'audience', 'language', 'style', 'seconds', 'tone', 'visuals', 'voice', 'voiceName', 'brain', 'agentId', 'perWeek', 'times', 'cta', 'hashtags'].map((k) => [k, f[k]?.value ?? '']));
      for (const k of ['autopilot', 'autoPost', 'on']) body[k] = f[k].checked;
      if (body.autoPost && !body.autopilot) body.autopilot = true;
      await api(id === 'new' ? '/api/studio/channels' : `/api/studio/channels/${encodeURIComponent(id)}`, { method: id === 'new' ? 'POST' : 'PUT', body });
      eng.adding = false;
      eng.editChannel = '';
      toast(t('studio.saved'));
      await loadStudio();
    }
  } catch (err) {
    toast(`${t(err.message)}${err.detail ? ` (${err.detail})` : ''}`);
  }
});

// the caption, edited in the viewer
document.addEventListener('submit', async (e) => {
  const f = e.target.closest?.('[data-studio-caption]');
  if (!f) return;
  e.preventDefault();
  try {
    await api(`/api/studio/videos/${encodeURIComponent(f.dataset.studioCaption)}`, { method: 'PUT', body: { caption: f.caption.value, hashtags: f.hashtags.value } });
    toast(t('studio.saved'));
    await loadStudio();
  } catch (err) {
    toast(t(err.message));
  }
});

// ---------- the earnings tracker (in the Money engine view) ----------

const sourceName = (id) => (id === 'other' ? t('earn.other') : t(`sector.${id}`));

// The currency the user records in: the last one used here, or one named in
// "Tell the agents about you", or US dollars.
function defaultCurrency() {
  try {
    const last = localStorage.getItem('hq-currency');
    if (last) return last;
  } catch {
    // fine
  }
  const named = Object.values(state.settings.business || {}).join(' ').toUpperCase().match(new RegExp(`\\b(${CURRENCIES.join('|')})\\b`));
  return named?.[1] || 'USD';
}

async function loadEarnings() {
  const box = $('#earnings');
  if (!box) return;
  try {
    state.earnings = await api('/api/earnings');
  } catch (err) {
    box.innerHTML = `<p class="note">${esc(t(err.message))}</p>`;
    return;
  }
  if ($('#earnings')) renderEarnings();
}

function renderEarnings() {
  const box = $('#earnings');
  const view = state.earnings;
  if (!box || !view) return;
  const s = view.summary;
  const lang = document.documentElement.lang || undefined;
  const amount = (v, c) => `${(Math.round(v * 100) / 100).toLocaleString(lang, { maximumFractionDigits: 2 })} ${c}`;
  const main = s.main;
  const tiles = s.order.slice(0, 3).map((c) => {
    const x = s.currencies[c];
    return `<div class="earn-tile"><small>${esc(t('earn.month'))}</small><b>${esc(amount(x.month, c))}</b>
      <span>${esc(t('earn.week', { v: amount(x.week, c) }))} · ${esc(t('earn.all', { v: amount(x.all, c) }))}</span></div>`;
  }).join('');
  const sources = Object.entries(s.bySource).filter(([, v]) => v[main]).sort((a, b) => b[1][main] - a[1][main]);
  const top = Math.max(1, ...sources.map(([, v]) => Math.abs(v[main])));
  const bySource = sources.length ? `<div class="earn-sources">${sources.map(([id, v]) => `<div class="earn-source"><span>${esc(sourceName(id))}</span><div class="meter"><span style="width:${Math.max(2, Math.round((Math.abs(v[main]) / top) * 100))}%"></span></div><b>${esc(amount(v[main], main))}</b></div>`).join('')}</div>` : '';
  const today = new Date().toLocaleDateString('sv');
  const cur = defaultCurrency();
  const form = `<form id="earn-form" class="earn-form" autocomplete="off">
      <div class="row" style="flex-wrap:wrap">
        <div style="flex:1 1 110px"><label for="earn-amount">${esc(t('earn.amount'))}</label><input id="earn-amount" name="amount" type="number" step="any" required placeholder="9.99" /></div>
        <div style="flex:0 1 90px"><label for="earn-currency">${esc(t('earn.currency'))}</label><input id="earn-currency" name="currency" list="earn-currencies" maxlength="3" value="${esc(cur)}" style="text-transform:uppercase" /></div>
        <div style="flex:1 1 150px"><label for="earn-source">${esc(t('earn.source'))}</label><select id="earn-source" name="source">${EARNING_SOURCES.map((id) => `<option value="${id}">${esc(sourceName(id))}</option>`).join('')}</select></div>
      </div>
      <div class="row" style="flex-wrap:wrap">
        <div style="flex:2 1 180px"><label for="earn-note">${esc(t('earn.note'))}</label><input id="earn-note" name="note" maxlength="200" placeholder="${esc(t('earn.notePh'))}" /></div>
        <div style="flex:1 1 130px"><label for="earn-date">${esc(t('earn.date'))}</label><input id="earn-date" name="date" type="date" value="${today}" max="${today}" /></div>
      </div>
      <datalist id="earn-currencies">${CURRENCIES.map((c) => `<option value="${c}"></option>`).join('')}</datalist>
      <div class="row" style="margin-top:8px"><span class="note" style="margin:0">${esc(t('earn.hint'))}</span><button class="primary" type="submit">💵 ${esc(t('earn.add'))}</button></div>
    </form>`;
  const recent = view.list.slice(0, 12).map((e) => `<li><span class="earn-amt ${e.amount < 0 ? 'neg' : ''}">${esc(amount(e.amount, e.currency))}</span>
      <span class="earn-what">${esc(sourceName(e.source))}${e.note ? ` · ${esc(e.note)}` : ''}<small>${esc(new Date(e.at).toLocaleDateString(lang))}${e.by ? ` · ${esc(t('earn.by', { name: agentById(e.by)?.name || e.by }))}` : ''}</small></span>
      <button type="button" class="icon ghost danger" data-earn-delete="${esc(e.id)}" aria-label="${esc(t('task.delete'))}">🗑</button></li>`).join('');
  // the monthly goal: a bar, and how much a day is still needed
  const g = view.goal;
  const goalSet = state.settings.incomeGoal?.amount > 0;
  const goalCard = g ? `<div class="goal-card${g.reached ? ' reached' : ''}">
      <div class="goal-head"><b>🎯 ${esc(t('goal.title'))}</b><span>${esc(amount(g.earned, g.currency))} / ${esc(amount(g.amount, g.currency))}</span></div>
      <div class="goal-bar" role="progressbar" aria-label="${esc(t('goal.title'))}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${g.pct}"><span style="width:${g.pct}%"></span></div>
      <p class="note">${esc(g.reached ? t('goal.reached') : t('goal.progress', { pct: g.pct, left: amount(g.left, g.currency), days: g.daysLeft, perDay: amount(g.perDay, g.currency) }))}</p>
    </div>` : '';
  const goalForm = `<details class="more goal-edit"><summary>🎯 ${esc(t(goalSet ? 'goal.change' : 'goal.set'))}</summary>
      <form id="goal-form" class="row" style="flex-wrap:wrap;align-items:flex-end;margin-top:6px" autocomplete="off">
        <div style="flex:1 1 120px"><label for="goal-amount">${esc(t('goal.amount'))}</label><input id="goal-amount" name="amount" type="number" min="0" step="any" value="${esc(goalSet ? state.settings.incomeGoal.amount : '')}" placeholder="1000" /></div>
        <div style="flex:0 1 90px"><label for="goal-currency">${esc(t('earn.currency'))}</label><input id="goal-currency" name="currency" list="earn-currencies" maxlength="3" value="${esc(goalSet ? state.settings.incomeGoal.currency : cur)}" style="text-transform:uppercase" /></div>
        <button class="primary" type="submit">${esc(t('goal.save'))}</button>
      </form>
      <p class="note">${esc(t('goal.hint'))}</p>
    </details>`;
  box.innerHTML = `
    <div class="goal-zone">${goalCard}${goalForm}</div>
    ${s.order.length ? `<div class="earn-tiles">${tiles}</div>
      ${main ? barChart(s.days, { value: (d) => d.totals[main] || 0, label: (d) => `${d.date}: ${amount(d.totals[main] || 0, main)}`, format: (v) => (v ? String(Math.round(v)) : '0'), fitWidth: box.clientWidth || panel.clientWidth - 40 }) : ''}
      ${bySource ? `<p class="note" style="margin:8px 0 4px">${esc(t('earn.bySource', { cur: main }))}</p>${bySource}` : ''}` : `<p class="note" style="margin-top:0">${esc(t('earn.empty'))}</p>`}
    ${form}
    ${recent ? `<ul class="earn-list">${recent}</ul>` : ''}
    ${view.list.length ? `<div class="row earn-tools"><span></span><button type="button" data-action="earn-csv">⬇️ ${esc(t(features.exportResults ? 'earn.csv' : 'earn.csvCopy'))}</button></div>` : ''}`;
  bindChartTips(box);
  $('#goal-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      state.settings = await api('/api/settings', { method: 'PUT', body: { incomeGoal: { amount: f.amount.value || 0, currency: f.currency.value } } });
      toast(`🎯 ${t(Number(f.amount.value) > 0 ? 'goal.saved' : 'goal.removed')}`);
      await loadEarnings();
      $('.goal-zone')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    } catch (err) {
      toast(t(err.message));
    }
  });
  $('#earn-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const currency = f.currency.value.trim().toUpperCase();
    try {
      state.earnings = await api('/api/earnings', { method: 'POST', body: { amount: f.amount.value, currency, source: f.source.value, note: f.note.value, at: f.date.value ? new Date(`${f.date.value}T12:00:00`).getTime() : Date.now() } });
      try {
        localStorage.setItem('hq-currency', currency);
      } catch {
        // fine
      }
      toast(`💵 ${t('earn.added', { v: amount(Number(f.amount.value), currency) })}`, { gold: true });
      play('level');
      renderEarnings();
    } catch (err) {
      toast(t(err.message));
    }
  });
}

// The earnings for a spreadsheet: a CSV file (PC version), or copied to the
// clipboard where pages can't download (iPad version). The copy runs right
// in the click, which browsers ask for.
function exportEarnings() {
  if (features.exportResults) {
    downloadFile(`/api/earnings/csv?lang=${encodeURIComponent(document.documentElement.lang || 'en')}`, `agent-hq-earnings-${new Date().toLocaleDateString('sv')}.csv`).catch((err) => toast(t(err.message)));
    return;
  }
  const csv = earningsCsv(state.earnings?.list || [], { source: sourceName, by: (id) => agentById(id)?.name || id, head: t('earn.csvHead') }).replace(/^﻿/, '');
  const copied = () => toast(`📋 ${t('earn.csvCopied', { n: state.earnings?.list?.length || 0 })}`);
  const fallback = () => showViewer(t('earn.csv'), `<p class="note">${esc(t('earn.csvSelect'))}</p><textarea class="csv-box" rows="12" readonly>${esc(csv)}</textarea>`);
  try {
    navigator.clipboard.writeText(csv).then(copied, fallback);
  } catch {
    fallback();
  }
}

// The parts of the engine view that change as the agents work.
function renderEngineLive() {
  const live = $('#engine-live');
  const list = $('#engine-sectors');
  if (!live) return;
  if ($('#eng-kpis')) {
    const o = engineOverviewHtml();
    setHtml($('#eng-kpis'), o.kpis);
    setHtml($('#eng-waiting'), o.waiting);
    setHtml($('#eng-latest'), o.latest);
  }
  const going = engineTasks();
  const running = going.length > 0;
  const runs = ENGINE_JOBS.reduce((n, job) => n + runsPerDay(job.schedule), 0);
  const costNotes = `${t('engine.runs', { n: runs.toFixed(1) })} ${t('engine.localCost')}`;
  live.innerHTML = `
    <div class="box engine-status">
      <p style="margin:0 0 10px"><b>${esc(running ? t('engine.running', { n: going.length, next: engineNext() }) : t('engine.idle'))}</b></p>
      <div class="row" style="flex-wrap:wrap">
        ${running
          ? `<button data-action="engine-now">⏩ ${esc(t('engine.now'))}</button><button class="danger" data-action="engine-stop">⏹ ${esc(t('engine.stop'))}</button>`
          : `<button class="primary big" data-action="engine-start">▶ ${esc(t('engine.start'))}</button>`}
      </div>
      ${features.setup && !state.aiReady ? `<p class="note">🔌 ${esc(t('engine.noAi'))}</p>` : ''}
      ${costNotes ? `<p class="note">${esc(costNotes)}</p>` : ''}
      <p class="note">${esc(t('engine.honest'))}</p>
    </div>`;
  if (!list) return;
  // the sectors the user unticked stay unticked
  const off = new Set([...list.querySelectorAll('[data-sector]:not(:checked)')].map((el) => el.dataset.sector));
  const sectors = state.agents.filter((a) => SECTORS[a.id]).map((a) => {
    const jobs = SECTORS[a.id].jobs.map((job) => {
      const task = going.find((x) => x.engine === job.id);
      const status = task ? (task.status === 'running' ? `<span class="badge busy">${esc(t('engine.working'))}</span>` : `<span class="badge">${esc(task.nextRunAt > Date.now() ? t('engine.nextRun', { time: relTime(task.nextRunAt) }) : t('engine.upNext'))}</span>`) : '';
      // what this job delivered last time
      const latest = [...state.tasks.values()]
        .filter((x) => x.engine === job.id && x.digest && x.result && (x.lastDoneAt || x.status === 'done'))
        .sort((x, y) => (y.lastDoneAt || y.finishedAt) - (x.lastDoneAt || x.finishedAt))[0];
      const last = latest ? `<button type="button" class="last-result${latest.unread ? ' new' : ''}" data-task="${esc(latest.id)}">📜 <b>${esc(latest.digest.title)}</b> <small>${esc(relTime(latest.lastDoneAt || latest.finishedAt))}${latest.unread ? ` · ✨ ${esc(t('results.new'))}` : ''}</small></button>` : '';
      const js = engineJobSettings(state.settings.engineJobs, job);
      const who = { claude: '✳️ Claude', gemini: '✦ Gemini', local: `🏠 ${t('brain.choice.local')}` }[js.brain] || '';
      return `<span class="job${js.on ? '' : ' off'}">🗓️ ${esc(jobSchedule({ schedule: js.schedule }))}${js.on ? '' : ` <span class="badge">${esc(t('eng.jobOff'))}</span>`}${who ? ` <span class="badge">${esc(who)}</span>` : ''}${js.notes ? ' <span class="badge" title="' + esc(js.notes) + '">📝</span>' : ''} ${status}${task ? ` <button type="button" class="link" data-task="${esc(task.id)}">${esc(t('engine.open'))}</button>` : ''} <button type="button" class="ghost small" data-eng-job="${esc(job.id)}" aria-expanded="${eng.editJob === job.id}" title="${esc(t('eng.jobSettings'))}">⚙️</button></span>${last}${eng.editJob === job.id ? engineJobForm(job, js) : ''}`;
    }).join('');
    const on = going.some((x) => x.agentId === a.id);
    return `<div class="sector" style="--hue:${esc(a.color)}">
      ${running ? `<span class="sector-dot${on ? ' on' : ''}" aria-hidden="true"></span>` : `<input type="checkbox" data-sector="${a.id}" ${off.has(a.id) ? '' : 'checked'} aria-label="${esc(t(`sector.${a.id}`))}" />`}
      ${avatar(a)}
      <div style="min-width:0"><div class="name"><b>${esc(a.name)}</b> · ${esc(t(`sector.${a.id}`))}</div>
        <small>${esc(t(`sector.${a.id}.desc`))}</small>
        <div class="jobs">${jobs}</div></div>
    </div>`;
  }).join('');
  list.innerHTML = (running ? '' : `<p class="note" style="margin:0 0 8px">${esc(t('engine.pick'))}</p>`) + `<div class="sector-list">${sectors}</div>`;
}

// A job's own settings: on or off, who does it, its schedule, notes for the agent.
function engineJobForm(job, js) {
  const days = [1, 2, 3, 4, 5, 6, 0].map((d) => `<option value="${d}" ${js.schedule.day === d ? 'selected' : ''}>${esc(new Date(2024, 0, 7 + d).toLocaleDateString(document.documentElement.lang || undefined, { weekday: 'long' }))}</option>`).join('');
  const kind = js.custom ? js.schedule.kind : '';
  return `<form class="box eng-job-form" data-eng-form="${esc(job.id)}">
    <label class="ability"><input type="checkbox" name="on" ${js.on ? 'checked' : ''} /><span>${esc(t('eng.jobOn'))}<small>${esc(t('eng.jobOnHint'))}</small></span></label>
    <div class="acc-task-row">
      <label><span>${esc(t('compose.brain'))}</span><select name="brain">
        <option value="" ${js.brain ? '' : 'selected'}>🤖 ${esc(t('brain.choice.auto'))}</option>
        <option value="local" ${js.brain === 'local' ? 'selected' : ''}>🏠 ${esc(t('brain.choice.local'))}</option>
        <option value="claude" ${js.brain === 'claude' ? 'selected' : ''} ${state.claude?.keySet || js.brain === 'claude' ? '' : 'disabled'}>✳️ Claude</option>
        <option value="gemini" ${js.brain === 'gemini' ? 'selected' : ''} ${state.gemini?.keySet || js.brain === 'gemini' ? '' : 'disabled'}>✦ Gemini</option>
      </select></label>
      <label><span>${esc(t('eng.when'))}</span><select name="kind">
        <option value="" ${kind ? '' : 'selected'}>${esc(t('eng.whenDefault', { when: jobSchedule(job) }))}</option>
        ${['daily', 'weekdays', 'weekly'].map((k) => `<option value="${k}" ${kind === k ? 'selected' : ''}>${esc(t(`eng.when.${k}`))}</option>`).join('')}
      </select></label>
      <label><span>${esc(t('compose.day'))}</span><select name="day">${days}</select></label>
      <label><span>${esc(t('compose.at'))}</span><input type="time" name="time" value="${esc(js.schedule.time || '09:00')}" /></label>
    </div>
    <label for="eng-notes-${esc(job.id)}">${esc(t('eng.notes'))}</label>
    <textarea id="eng-notes-${esc(job.id)}" name="notes" rows="2" maxlength="600" placeholder="${esc(t('eng.notesPh'))}">${esc(js.notes)}</textarea>
    <div class="row"><button type="button" class="ghost" data-eng-job="${esc(job.id)}">${esc(t('eng.close'))}</button><button type="submit" class="primary">${esc(t('settings.save'))}</button></div>
  </form>`;
}

function businessForm() {
  const form = $('#engine-form');
  return form ? Object.fromEntries(BUSINESS_FIELDS.map(([key]) => [key, form[key].value])) : null;
}

async function startEngine(agents = null) {
  try {
    const business = businessForm();
    const res = await api('/api/engine/start', { method: 'POST', body: { ...(agents ? { agents } : {}), ...(business ? { business } : {}) } });
    if (res.created) {
      toast(t('engine.started', { n: res.created }), { gold: true });
      play('level');
      askNotificationPermission();
    } else toast(t('engine.startedNone'));
    if (state.view.name === 'engine') renderEngineLive();
    else refresh();
  } catch (err) {
    toast(t(err.message));
  }
}

// ---------- agent view ----------

function openAgent(id, tab = 'tasks') {
  if (state.view.id !== id) state.agentLimit = PAGE.agent;
  state.view = { name: 'agent', id, tab };
  if (document.body.dataset.sheet === 'collapsed') setSheet('normal');
  game.select(id);
  renderPanel();
}

function renderAgent() {
  const a = agentById(state.view.id);
  if (!a) return backToTeam();
  const tab = state.view.tab;
  const tabs = ['tasks', 'journal', ...(features.training ? ['skills'] : []), 'brain', ...(features.files || features.uploads ? ['files'] : []), ...(features.apps ? ['apps'] : [])];
  panel.innerHTML = `
    <div class="topnav">
      <button class="ghost" data-action="team">${esc(t('agent.back'))}</button>
      <div class="row" style="flex:0 0 auto">
        <button class="ghost" data-action="locate" title="${esc(t('agent.locate'))}">${icon('recenter')}</button>
        <button class="ghost${game.followId === a.id ? ' on' : ''}" data-action="follow" title="${esc(t('tool.follow'))}">${icon('follow')}</button>
        ${features.rest ? `<button class="ghost" data-action="rest" title="${esc(t(a.brain?.paused ? 'rest.wake' : 'rest.sleep'))}">${icon(a.brain?.paused ? 'play' : 'pause')}</button>` : ''}
        ${debugBtn('agent', a.id)}
      </div>
    </div>
    <div class="agent-head" style="--hue:${esc(a.color)}">
      ${avatar(a, true)}
      <div class="meta">
        <h2>${esc(a.name)} <span class="lvl" title="${esc(t('level.title'))}">${esc(t('level.short', { n: levelOf(a.stats?.done) }))}</span></h2>
        <div class="sub" style="font-size:12px;color:var(--ink-soft)">${esc(classTitle(a))}</div>
        ${features.engine && SECTORS[a.id] ? `<button class="link sector-link" data-action="engine-open">${icon('engine')} ${esc(t(`sector.${a.id}`))}</button>` : ''}
        <div class="xp"><span style="width:${xp(a.stats?.done).pct}%"></span></div>
      </div>
    </div>
    <div class="studio-entry">
      <button data-edit-person>${icon('person')} ${esc(t('wardrobe.edit'))}</button>
      ${game.view3d ? `<button data-desk>${icon('localai')} ${esc(t('wardrobe.desk'))}</button>` : ''}
    </div>
    <div id="agent-live"></div>
    ${a.brain?.paused ? `<p class="note" style="margin-top:4px">💤 ${esc(t('rest.note', { name: a.name }))}</p>` : ''}
    ${composer('agent', { agentId: a.id })}
    <div class="tabs" role="tablist">
      ${tabs.map((k) => `<button role="tab" aria-selected="${tab === k}" data-tab="${k}" class="${tab === k ? 'active' : ''}">${esc(t(`agent.${k}`))}</button>`).join('')}
    </div>
    <div id="tab-body"></div>`;
  renderAgentLive();
  if (tab === 'tasks') renderAgentTasks();
  if (tab === 'journal') renderJournal(a);
  if (tab === 'skills') renderSkills(a);
  if (tab === 'brain') renderBrain(a);
  if (tab === 'files') renderFiles(a);
  if (tab === 'apps') renderApps(a);
  bindComposer('agent', { agentId: a.id });
}


function renderAgentTasks() {
  const body = $('#tab-body');
  if (!body || state.view.tab !== 'tasks') return;
  const tasks = tasksFor(state.view.id);
  const finished = tasks.filter(clearable).length;
  setHtml(body, tasks.length
    ? `<div class="task-list">${tasks.slice(0, state.agentLimit).map((x) => taskRow(x)).join('')}</div>
      ${moreButton(tasks.length - state.agentLimit, 'more-agent')}
      ${finished && features.clear ? `<div class="row" style="margin-top:10px"><span></span><button class="danger" data-action="clear-agent">🧹 ${esc(t('quest.clear', { n: finished }))}</button></div>` : ''}`
    : `<p class="empty">${esc(t('agent.noTasks'))}</p>`);
}

// Finished tasks "Clear" removes (recurring and starred ones stay).
const clearable = (x) => ['done', 'failed', 'cancelled'].includes(x.status) && !x.repeatMinutes && !x.schedule && !x.starred;

// "Show more" under a long list.
function moreButton(left, action) {
  return left > 0 ? `<div class="more-row"><button data-action="${action}">${esc(t('list.more', { n: left }))}</button></div>` : '';
}

function taskRow(task, { who = false } = {}) {
  const a = agentById(task.agentId);
  // a finished task shows what it delivered; the task text is in its tooltip
  const delivered = task.digest && task.result && (task.status === 'done' || (task.status === 'queued' && task.lastDoneAt));
  const from = task.autonomy ? `<span>🤖 ${esc(t('auto.badge'))}</span>` : task.from === 'you' ? '' : `<span>${esc(t('task.from', { who: agentById(task.from)?.name || task.from }))}</span>`;
  const sched = scheduleLabel(task);
  const kind = task.team ? `<span>👥 ${esc(t('team.badge'))}</span>` : task.chainLength ? `<span>⛓️ ${esc(t('chain.step', { n: task.chainStep, of: task.chainLength }))}</span>` : task.followUpOf ? `<span>↩️ ${esc(t('followup.badge'))}</span>` : '';
  const when = task.status === 'queued' && task.nextRunAt > Date.now() ? relTime(task.nextRunAt) : relTime(task.createdAt);
  const asking = task.question && !task.question.answer;
  return `<button class="task-item${asking ? ' asking' : ''}${task.unread ? ' new' : ''}${delivered ? ' delivered' : ''}" data-task="${task.id}" ${delivered ? `title="${esc(task.prompt.slice(0, 300))}"` : ''}>
    ${who && a ? `<div class="who"><img src="${portraitOf(a)}" alt="" />${esc(a.name)}</div>` : ''}
    <div class="prompt">${delivered ? `<b>${esc(task.digest.title)}</b>` : esc(task.prompt)}</div>
    ${task.snippet ? `<div class="snippet">…${esc(task.snippet.replace(/[#*`>|_~]+/g, ' ').replace(/\s+/g, ' ').trim())}…</div>` : delivered && task.digest.summary ? `<div class="snippet">${esc(task.digest.summary)}</div>` : ''}
    <div class="meta">${task.unread ? `<span class="badge new">✨ ${esc(t('results.new'))}</span>` : ''}${taskBadge(task)}${priorityBadge(task)}${kind}${task.brain === 'claude' || task.perf?.claude ? '<span title="Claude">✳️</span>' : task.brain === 'gemini' || task.perf?.gemini ? '<span title="Gemini">✦</span>' : ''}${task.browser ? `<span title="${esc(t('acc.title'))}">🧭</span>` : ''}${sched ? `<span>🔁 ${esc(sched)}</span>` : ''}${task.attached?.length ? `<span title="${esc(task.attached.map((f) => f.name).join(', '))}">📎 ${task.attached.length}</span>` : ''}${from}<span>${esc(when)}</span></div>
  </button>`;
}

function renderBrain(a) {
  const b = a.brain;
  // (no choice of its own: whoever does the team's work by default)
  const who = b.worker || state.defaultWorker || 'local';
  const using = (who === 'claude' ? t('brain.usingClaude', { model: b.claudeModel || state.claude?.model || 'Claude' }) : who === 'gemini' ? t('brain.usingGemini', { model: b.geminiModel || state.gemini?.model || 'Gemini' }) : t('brain.using', { model: b.effective.model ? modelName(b.effective.model) : t('model.none') })) +
    (b.effective.effort && b.effective.effort !== 'auto' ? ` · ${t(`effort.${b.effective.effort}`)}` : '');
  const abilities = features.abilities ? `
      <h3>${esc(t('abilities.title'))}</h3>
      <p class="note" style="margin:0 0 8px">${esc(t('abilities.hint', { name: a.name }))}</p>
      <div class="abilities">${ABILITIES.map(([k, icon]) => `
        <label class="ability"><input type="checkbox" id="ability-${k}" name="ability-${k}" ${b.abilities?.[k] !== false ? 'checked' : ''} />
          <span>${icon} ${esc(t(`abilities.${k}`))}<small>${esc(t(`abilities.${k}.desc`))}</small></span></label>`).join('')}</div>` : '';
  $('#tab-body').innerHTML = `
    <form id="brain-form">
      <p class="hint" style="margin-top:10px">${esc(using)}</p>
      ${brainFields(a)}
      ${abilities}
      ${features.memory ? `<h3>${esc(t('memory.title'))}</h3><label for="memory-text" style="margin-top:0">${esc(t('memory.label', { name: a.name }))}</label>
      <textarea id="memory-text" name="memory" rows="6" placeholder="${esc(t('memory.empty'))}" disabled>…</textarea>
      <p class="note" style="margin-top:4px">${esc(t('memory.hint', { name: a.name }))}</p>` : ''}
      <h3>${esc(t('brain.identity'))}</h3>
      <label for="brain-name">${esc(t('brain.name'))}</label>
      <input id="brain-name" name="name" value="${esc(b.name)}" placeholder="${esc(a.name)}" maxlength="24" />
      <label for="brain-instructions">${esc(t('brain.instructions'))}</label>
      <textarea id="brain-instructions" name="instructions" placeholder="${esc(t('brain.instructionsHint'))}">${esc(b.instructions)}</textarea>
      <div class="row" style="margin-top:12px"><span></span><button class="primary" type="submit">${esc(t('brain.save'))}</button></div>
    </form>`;
  $('#brain-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    // the model, and the local AI app it runs in ('' = the team's)
    const body = { name: f.name.value, instructions: f.instructions.value, model: pickedModel(f, 'model'), effort: f.effort.value, baseUrl: f.localAi?.value || '' };
    if (f.worker) Object.assign(body, { worker: f.worker.value, claudeModel: f.claudeModel?.value.trim() || '', geminiModel: f.geminiModel?.value.trim() || '' });
    if (features.abilities) body.abilities = Object.fromEntries(ABILITIES.map(([k]) => [k, f[`ability-${k}`].checked]));
    if (features.memory && !f.memory.disabled && f.memory.value !== f.memory.defaultValue) {
      await api(`/api/agents/${a.id}/memory`, { method: 'PUT', body: { text: f.memory.value } }).catch((err) => toast(t(err.message)));
    }
    await saveAgentConfig(a.id, body);
  });
  // Page watch needs the web: it's off while the web is off, and comes back with it.
  const form = $('#brain-form');
  const syncWatch = () => {
    if (!form['ability-web'] || !form['ability-watch']) return;
    form['ability-watch'].disabled = !form['ability-web'].checked;
  };
  form.addEventListener('change', (e) => {
    if (e.target.name === 'ability-web' && e.target.checked) form['ability-watch'].checked = true;
    // Claude, Gemini or the local AI: the fields that go with the choice
    if (e.target.name === 'worker') {
      const who = e.target.value || state.defaultWorker || 'local';
      form.querySelector('[data-brain-claude]').hidden = who !== 'claude';
      form.querySelector('[data-brain-gemini]').hidden = who !== 'gemini';
      form.querySelector('[data-brain-local]').hidden = e.target.value !== 'local';
    }
    syncWatch();
  });
  syncWatch();
  if (features.memory) loadMemory(a.id);
}

async function loadMemory(agentId) {
  try {
    const { text } = await api(`/api/agents/${agentId}/memory`);
    const box = $('#memory-text');
    if (!box || state.view.id !== agentId) return;
    box.value = box.defaultValue = text;
    box.disabled = false;
  } catch {
    // leave it disabled
  }
}

// A model picker: the models downloaded to this PC (and the one set, if it
// isn't there), and "Other model" with a box to type any name.
function modelPicker(name, value, defaultLabel) {
  const here = hostState()?.models || [];
  const models = [...new Set([...here, ...(value ? [value] : [])])];
  return `
      <label for="pick-${name}">${esc(t('model.label'))}</label>
      <select id="pick-${name}" name="${name}Choice" data-model-picker="${name}">
        <option value="">${esc(defaultLabel)}</option>
        ${models.map((id) => `<option value="${esc(id)}" ${value === id ? 'selected' : ''}>${here.includes(id) ? '✅' : '⬇️'} ${esc(modelName(id))}</option>`).join('')}
        <option value="__custom">${esc(t('model.custom'))}</option>
      </select>
      <input name="${name}" value="" placeholder="qwen3:8b" aria-label="${esc(t('model.custom'))}" style="margin-top:6px" hidden />`;
}

function pickedModel(form, name) {
  const choice = form[`${name}Choice`]?.value ?? '';
  return choice === '__custom' ? form[name].value.trim() : choice;
}

function effortPicker(name, value, defaultLabel) {
  return `
      <label for="pick-${name}">${esc(t('effort.label'))}</label>
      <select id="pick-${name}" name="${name}">
        <option value="">${esc(defaultLabel)}</option>
        ${EFFORTS.map((e) => `<option value="${e}" ${value === e ? 'selected' : ''}>${esc(t(`effort.${e}`))}</option>`).join('')}
      </select>`;
}

// Show the custom-model box only when "Other model" is picked.
document.addEventListener('change', (e) => {
  const name = e.target.dataset?.modelPicker;
  if (!name) return;
  const box = e.target.form?.[name];
  if (box) box.hidden = e.target.value !== '__custom';
});

// An agent's model: the team's, or one of its own; in the team's local AI or another local AI app.
function brainFields(a) {
  const b = a.brain;
  const team = state.settings.defaultModel ? modelName(state.settings.defaultModel) : t('model.none');
  const others = (state.settings.localAis || []).filter((x) => x.url !== state.settings.localUrl);
  const c = state.claude || {};
  const g = state.gemini || {};
  // its own choice, or '' (whoever does the team's work by default)
  const own = b.worker || '';
  const who = own || state.defaultWorker || 'local';
  const claude = who === 'claude';
  const gemini = who === 'gemini';
  const defName = { local: `🏠 ${t('brain.choice.local')}`, claude: '✳️ Claude', gemini: '✦ Gemini' }[state.defaultWorker || 'local'];
  const coachModels = (p) => (state.coach?.provider === p ? state.coach?.models || [] : []);
  return `
      ${features.accounts ? `<label for="brain-worker">${esc(t('brain.who', { name: a.name }))}</label>
      <select id="brain-worker" name="worker" data-brain-worker>
        <option value="" ${own ? '' : 'selected'}>⭐ ${esc(t('brain.choice.default', { who: defName }))}</option>
        <option value="local" ${own === 'local' ? 'selected' : ''}>🏠 ${esc(t('brain.choice.local'))}</option>
        <option value="claude" ${own === 'claude' ? 'selected' : ''} ${c.keySet || own === 'claude' ? '' : 'disabled'}>✳️ ${esc(t(c.keySet ? 'brain.choice.claude' : 'brain.choice.claudeNoKey'))}</option>
        <option value="gemini" ${own === 'gemini' ? 'selected' : ''} ${g.keySet || own === 'gemini' ? '' : 'disabled'}>✦ ${esc(t(g.keySet ? 'brain.choice.gemini' : 'brain.choice.geminiNoKey'))}</option>
      </select>
      <div data-brain-claude ${claude ? '' : 'hidden'}>
        <label for="brain-claude-model">${esc(t('claude.model'))}</label>
        <input id="brain-claude-model" name="claudeModel" value="${esc(b.claudeModel || '')}" placeholder="${esc(c.model || '')}" list="brain-claude-models" spellcheck="false" />
        <datalist id="brain-claude-models">${coachModels('claude').map((m) => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join('')}</datalist>
        <p class="note" style="margin-top:4px">${esc(t('brain.claudeNote', { n: c.left ?? 0 }))}</p>
      </div>
      <div data-brain-gemini ${gemini ? '' : 'hidden'}>
        <label for="brain-gemini-model">${esc(t('gemini.model'))}</label>
        <input id="brain-gemini-model" name="geminiModel" value="${esc(b.geminiModel || '')}" placeholder="${esc(g.model || t('gemini.modelAuto'))}" list="brain-gemini-models" spellcheck="false" />
        <datalist id="brain-gemini-models">${coachModels('gemini').map((m) => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join('')}</datalist>
        <p class="note" style="margin-top:4px">${esc(t('brain.geminiNote', { n: g.left ?? 0 }))}</p>
      </div>` : ''}
      <div data-brain-local ${claude || gemini ? 'hidden' : ''}>
      ${modelPicker('model', b.model, t('model.teamDefault', { model: team }))}
      ${others.length || b.baseUrl ? `<label for="brain-localai">${esc(t('localais.forAgent'))}</label>
      <div class="row"><select id="brain-localai" name="localAi">
        <option value="">⭐ ${esc(t('localais.teamOne'))}</option>
        ${others.map((x) => `<option value="${esc(x.url)}" ${b.baseUrl === x.url ? 'selected' : ''}>${esc(localType(x.type).icon)} ${esc(x.name)} · ${esc(x.url)}</option>`).join('')}
      </select><button type="button" data-action="local-ais" title="${esc(t('localais.title'))}">🧩</button></div>` : ''}
      </div>
      ${effortPicker('effort', b.effort, t('effort.teamDefault', { effort: t(`effort.${state.settings.effort || 'auto'}`) }))}
      <p class="note" style="margin-top:4px">${esc(t('brain.modelNote'))}</p>`;
}

async function saveAgentConfig(id, body, { quiet = false } = {}) {
  try {
    const view = await api(`/api/agents/${id}/config`, { method: 'PUT', body });
    replaceAgent(view);
    if (!quiet) toast(t('brain.saved'));
    renderPanel();
    return view;
  } catch (err) {
    toast(t(err.message));
    return null;
  }
}

async function renderFiles(a) {
  const body = $('#tab-body');
  body.innerHTML = '<p class="empty">…</p>';
  try {
    const [uploads, notes] = await Promise.all([
      features.uploads ? api(`/api/agents/${a.id}/files`) : [],
      features.files ? api(`/api/agents/${a.id}/notes`) : [],
    ]);
    if (state.view.name !== 'agent' || state.view.tab !== 'files' || state.view.id !== a.id) return;
    let html = '';
    if (features.uploads) {
      html += `
        <h3>${esc(t('files.yours', { name: a.name }))}</h3>
        <p class="hint">${esc(t('files.hint', { name: a.name }))}</p>
        <label class="upload-btn"><input type="file" id="file-input" multiple hidden />📎 ${esc(t('files.add'))}</label>
        ${uploads.length
          ? `<div class="task-list" style="margin-top:10px">${uploads.map((f) => `
            <div class="file-row">
              <button class="file" data-upload="${esc(f.id)}"><span>${FILE_ICONS[f.kind] || '📄'} ${esc(f.name)}</span><small>${esc(fmtSize(f.size))}</small></button>
              <button class="icon danger" data-remove-upload="${esc(f.id)}" aria-label="${esc(t('files.remove'))}" title="${esc(t('files.remove'))}">🗑</button>
            </div>`).join('')}</div>`
          : `<p class="empty">${esc(t('files.none'))}</p>`}`;
    }
    if (features.files) {
      html += `<h3>${esc(t('files.made', { name: a.name }))}</h3>` + (notes.length
        ? `<div class="task-list">${notes.map((f) => `<div class="file-row"><button class="file" data-file="${esc(f.name)}"><span>📄 ${esc(f.name)}</span><small>${esc(relTime(f.modified))}</small></button>${features.download ? `<button class="icon" data-download-note="${esc(f.name)}" title="${esc(t('task.download'))}" aria-label="${esc(t('task.download'))}">⬇️</button>` : ''}</div>`).join('')}</div>`
        : `<p class="empty">${esc(t('agent.noFiles'))}</p>`);
    }
    body.innerHTML = html;
  } catch (err) {
    body.innerHTML = `<p class="empty">${esc(t(err.message))}</p>`;
  }
}

// The user's own programs (.bat, .exe…) this agent may run.
function appRow(app = {}, i = Date.now()) {
  return `
    <fieldset class="box app-row">
      <label for="app-name-${i}">${esc(t('apps.name'))}</label>
      <input id="app-name-${i}" name="name" value="${esc(app.name || '')}" maxlength="40" placeholder="${esc(t('apps.namePlaceholder'))}" data-saved-name="${esc(app.name || '')}" />
      <label for="app-path-${i}">${esc(t('apps.path'))}</label>
      <input id="app-path-${i}" name="path" value="${esc(app.path || '')}" spellcheck="false" autocomplete="off" placeholder="C:\\Users\\…\\marketing\\app.bat" />
      <label for="app-desc-${i}">${esc(t('apps.description'))}</label>
      <textarea id="app-desc-${i}" name="description" rows="3" placeholder="${esc(t('apps.descriptionPlaceholder'))}">${esc(app.description || '')}</textarea>
      <label for="app-time-${i}">${esc(t('apps.timeout'))}</label>
      <input id="app-time-${i}" name="timeoutMinutes" type="number" min="1" max="120" value="${esc(app.timeoutMinutes || 10)}" />
      <details class="app-test">
        <summary>▶ ${esc(t('apps.test'))}</summary>
        <label for="app-args-${i}">${esc(t('apps.testArgs'))}</label>
        <textarea id="app-args-${i}" name="testArgs" rows="2" spellcheck="false"></textarea>
        <label for="app-input-${i}">${esc(t('apps.testInput'))}</label>
        <textarea id="app-input-${i}" name="testInput" rows="2"></textarea>
        <div class="row" style="margin-top:8px"><span></span><button type="button" data-app-action="test">▶ ${esc(t('apps.run'))}</button></div>
        <pre class="app-output" hidden></pre>
      </details>
      <div class="row" style="margin-top:8px"><span></span><button type="button" class="danger" data-app-action="remove">🗑 ${esc(t('apps.remove'))}</button></div>
    </fieldset>`;
}

function renderApps(a) {
  const apps = a.brain.apps || [];
  $('#tab-body').innerHTML = `
    <form id="apps-form">
      <p class="hint" style="margin-top:10px">${esc(t('apps.hint', { name: a.name }))}</p>
      <p class="note">${esc(t('apps.pathHelp'))}</p>
      <div id="app-rows">${apps.map((app, i) => appRow(app, i)).join('')}</div>
      ${apps.length ? '' : `<p class="empty" id="apps-empty">${esc(t('apps.none', { name: a.name }))}</p>`}
      <p class="setup-error" id="apps-error" role="alert" hidden></p>
      <div class="row" style="margin-top:10px">
        <button type="button" data-app-action="add">＋ ${esc(t('apps.add'))}</button>
        <button class="primary" type="submit">${esc(t('brain.save'))}</button>
      </div>
      <p class="note">${esc(t('apps.safety', { name: a.name }))}</p>
    </form>`;
  const form = $('#apps-form');
  const rows = () => [...form.querySelectorAll('.app-row')];
  const showError = (err) => {
    const box = $('#apps-error');
    box.textContent = err ? t(err.message, err.vars || {}) : '';
    box.hidden = !err;
  };
  const save = async () => {
    const body = {
      apps: rows().map((row) => ({
        name: row.querySelector('[name=name]').value,
        path: row.querySelector('[name=path]').value,
        description: row.querySelector('[name=description]').value,
        timeoutMinutes: row.querySelector('[name=timeoutMinutes]').value,
      })),
    };
    showError(null);
    try {
      const view = await api(`/api/agents/${a.id}/apps`, { method: 'PUT', body });
      replaceAgent(view);
      // Show the cleaned-up paths (e.g. without the quotes from "Copy as path").
      rows().forEach((row, i) => {
        const app = view.brain.apps[i];
        row.querySelector('[name=path]').value = app.path;
        row.querySelector('[name=name]').value = row.querySelector('[name=name]').dataset.savedName = app.name;
      });
      return true;
    } catch (err) {
      showError(err);
      return false;
    }
  };
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (await save()) toast(t('apps.saved'));
  });
  form.addEventListener('click', async (e) => {
    const button = e.target.closest('[data-app-action]');
    if (!button) return;
    const action = button.dataset.appAction;
    const row = button.closest('.app-row');
    if (action === 'add') {
      $('#apps-empty')?.remove();
      $('#app-rows').insertAdjacentHTML('beforeend', appRow());
      rows().at(-1).querySelector('[name=name]').focus();
    }
    if (action === 'remove') row.remove();
    if (action === 'test') {
      const out = row.querySelector('.app-output');
      button.disabled = true;
      out.hidden = false;
      out.textContent = t('apps.saving');
      if (!(await save())) {
        out.hidden = true;
        button.disabled = false;
        return;
      }
      out.textContent = t('apps.running');
      const args = row.querySelector('[name=testArgs]').value.split('\n').map((s) => s.trim()).filter(Boolean);
      try {
        const run = await api(`/api/agents/${a.id}/apps/test`, {
          method: 'POST',
          body: { name: row.querySelector('[name=name]').value.trim(), args, input: row.querySelector('[name=testInput]').value },
        });
        const how = run.timedOut ? t('apps.timedOut') : t('apps.exitCode', { code: run.exitCode ?? '?' });
        out.textContent = `${how} · ${run.seconds.toFixed(1)} s\n\n${run.output || t('apps.noOutput')}`;
        out.classList.toggle('bad', run.timedOut || run.exitCode !== 0);
      } catch (err) {
        out.textContent = t(err.message, err.vars || {});
        out.classList.add('bad');
      } finally {
        button.disabled = false;
      }
    }
  });
}

const FILE_ICONS = { image: '🖼️', pdf: '📕', text: '📄', office: '📝', archive: '🗜️', other: '📦' };

function fmtSize(bytes) {
  return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

async function uploadFiles(agentId, fileList) {
  for (const file of fileList) {
    const vars = { file: file.name, max: fmtSize(features.uploadMax) };
    if (file.size > features.uploadMax) {
      toast(t('files.tooBig', vars));
      continue;
    }
    toast(t('files.reading', vars));
    try {
      await uploadFile(agentId, file);
      toast(t('files.added', vars));
    } catch (err) {
      toast(t(err.message, vars));
    }
  }
  const a = agentById(agentId);
  if (a && state.view.name === 'agent' && state.view.id === agentId && state.view.tab === 'files') renderFiles(a);
}

function showViewer(title, html, foot = '') {
  $('#viewer-title').textContent = title;
  $('#viewer-body').innerHTML = html;
  $('#viewer-foot').innerHTML = foot;
  if (!$('#viewer').open) $('#viewer').showModal();
}

async function openUpload(agentId, fileId) {
  try {
    const f = await api(`/api/agents/${agentId}/files/${fileId}`);
    let html;
    if (f.kind === 'image') html = `<img src="${esc(f.dataUrl)}" alt="${esc(f.name)}" style="max-width:100%;border-radius:8px" />`;
    else if (f.kind === 'text') html = (/\.(md|markdown|txt)$/i.test(f.name) ? markdown(f.text) : `<pre>${esc(f.text)}</pre>`) + (f.truncated ? `<p class="note">${esc(t('files.truncated'))}</p>` : '');
    else if (f.kind === 'other') html = `<p class="hint">${esc(t('files.otherPreview', { name: agentById(agentId)?.name, note: f.note }))}</p>`;
    else html = `<p class="hint">${esc(t('files.pdfPreview', { name: agentById(agentId)?.name }))}</p>`;
    showViewer(f.name, html);
  } catch (err) {
    toast(t(err.message));
  }
}

async function openFile(agentId, name) {
  try {
    const note = await api(`/api/agents/${agentId}/notes/${encodeURIComponent(name)}`);
    const content = note.content ?? '';
    let html;
    if (note.kind === 'image') html = `<img src="${esc(note.dataUrl)}" alt="${esc(note.name)}" style="max-width:100%;border-radius:8px" />`;
    else if (note.kind === 'other') html = `<p class="hint">${esc(note.note)}</p>`;
    else html = /\.(md|txt)$/i.test(note.name) ? markdown(content) : `<pre>${esc(content)}</pre>`;
    const foot = features.download ? `<button data-viewer-download="${esc(note.name)}" data-agent-id="${esc(agentId)}">⬇️ ${esc(t('task.download'))}</button>` : '';
    showViewer(note.name, html, foot);
  } catch (err) {
    toast(t(err.message));
  }
}

// ---------- task view ----------

async function openTask(id) {
  state.view = { name: 'task', id, agentId: state.tasks.get(id)?.agentId };
  if (document.body.dataset.sheet === 'collapsed') setSheet('normal');
  state.openTask = null;
  if (state.view.agentId) game.select(state.view.agentId);
  renderPanel();
  try {
    state.openTask = await api(`/api/tasks/${id}`);
    if (state.openTask.draft) state.drafts.set(id, state.openTask.draft);
    if (state.view.name === 'task' && state.view.id === id) renderTaskDetails();
    markSeen(id);
  } catch (err) {
    toast(t(err.message));
  }
}

function renderTask() {
  const task = state.tasks.get(state.view.id);
  if (!task) return backToTeam();
  const a = agentById(task.agentId);
  panel.innerHTML = `
    <div class="topnav"><button class="ghost" data-action="back-agent">${esc(t('task.back'))}</button></div>
    <div class="agent-head">${avatar(a)}<div class="meta"><h2>${esc(a.name)}</h2><div class="activity">${esc(classTitle(a))}</div></div></div>
    <div class="box prompt-box">${esc(task.prompt)}${task.attached?.length ? `<div class="given-head">📎 ${esc(t('attach.withTask', { n: task.attached.length }))}</div>${givenChips(task.attached, (f) => `/api/tasks/${task.id}/given/${f.id}`)}` : ''}</div>
    <div id="task-details"></div>
    <form id="followup-form" class="box composer" style="margin-top:14px">
      <label for="followup-text" style="margin-top:0">${esc(t('followup.label', { name: a.name }))}</label>
      <textarea id="followup-text" name="prompt" required placeholder="${esc(t('followup.placeholder'))}"></textarea>
      <div class="row"><span></span><button class="primary" type="submit">${esc(t('followup.send'))}</button></div>
    </form>`;
  renderTaskDetails();
  $('#followup-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const next = await api(`/api/tasks/${task.id}/followup`, { method: 'POST', body: { prompt: e.target.prompt.value } });
      state.tasks.set(next.id, next);
      toast(t('toast.assigned', { name: a.name }));
      play('assign');
      askNotificationPermission();
      e.target.prompt.value = '';
      doneTyping();
      openTask(next.id);
    } catch (err) {
      toast(t(err.message));
    }
  });
}

function questionCard(task) {
  const q = task.question;
  if (!q || q.answer) return '';
  const a = agentById(task.agentId);
  return `
    <div class="quest-card" id="quest-card">
      <h4>❗ ${esc(t('ask.title', { name: a?.name || task.agentId }))}</h4>
      <div class="question">${esc(q.text)}</div>
      ${q.options?.length ? `<div class="choices-row">${q.options.map((o) => `<button type="button" data-answer="${esc(o)}">${esc(o)}</button>`).join('')}</div>` : ''}
      <form id="answer-form" class="composer" style="margin-top:8px">
        <textarea id="answer-text" name="answer" rows="2" placeholder="${esc(t('ask.placeholder'))}"></textarea>
        <div class="row"><span class="note" style="margin:0">${esc(t('ask.timeout', { hours: state.settings.askTimeoutHours || 24, time: relTime(q.askedAt + (state.settings.askTimeoutHours || 24) * 3600_000) }))}</span><button class="primary" type="submit">${esc(t('ask.answer'))}</button></div>
      </form>
    </div>`;
}

async function sendAnswer(taskId, answer) {
  if (!String(answer).trim()) return;
  try {
    await api(`/api/tasks/${taskId}/answer`, { method: 'POST', body: { answer } });
    doneTyping();
    toast(t('ask.sent'));
    play('assign');
  } catch (err) {
    toast(t(err.message));
  }
}

// ifChanged: skip the redraw when nothing about this task changed (live
// updates from the other agents arrive every second or so).
let taskDetailsShown = '';
function renderTaskDetails({ ifChanged = false } = {}) {
  const el = $('#task-details');
  const summary = state.tasks.get(state.view.id);
  if (!el || !summary) return;
  const open = state.openTask?.id === summary.id ? state.openTask : null;
  const signature = JSON.stringify([summary, open ? [open.log.length, Boolean(open.debug), open.qa?.length, open.result?.length] : null, state.debugPending, state.drafts.has(summary.id), document.documentElement.lang]);
  if (ifChanged && signature === taskDetailsShown && el.childElementCount) return;
  taskDetailsShown = signature;
  // whatever the user is typing in keeps its place
  const active = el.contains(document.activeElement) && document.activeElement.id ? document.activeElement : null;
  const caret = active && 'selectionStart' in active ? [active.selectionStart, active.selectionEnd] : null;
  // keep what the user is typing in the answer and feedback boxes
  const typed = $('#answer-text')?.value || '';
  const typedFeedback = $('#feedback-text')?.value;
  // Live summaries cut long results short; the full text comes with the opened task.
  const full = state.openTask?.id === summary.id && summary.resultTruncated ? { ...summary, result: state.openTask.result } : summary;
  const retrying = summary.status === 'queued' && summary.lastOutcome === 'retrying';
  const sched = scheduleLabel(summary);
  const meta = [
    taskBadge(summary),
    priorityBadge(summary),
    summary.team ? `<span class="badge">👥 ${esc(t('team.badge'))}</span>` : '',
    summary.chainLength ? `<span class="badge">⛓️ ${esc(t('chain.step', { n: summary.chainStep, of: summary.chainLength }))}</span>` : '',
    summary.runs ? `<span class="badge">${esc(t('task.runs', { n: summary.runs }))}</span>` : '',
    summary.training ? `<span class="badge violet">🎓 ${esc(t('training.badge'))}</span>` : '',
    summary.research ? `<span class="badge">🔬 ${esc(t('research.badge'))}</span>` : '',
    summary.mission ? `<span class="badge">🧩 ${esc(t('missions.step', { n: summary.mission.step, of: summary.mission.of }))}</span>` : '',
    sched ? `<span class="badge">🔁 ${esc(sched)}</span>` : '',
    (sched || retrying || summary.nextRunAt > Date.now()) && summary.status === 'queued' ? `<span class="badge">${esc(t(retrying ? 'task.retryAt' : 'task.next', { time: relTime(summary.nextRunAt) }))}</span>` : '',
  ].join(' ');
  const running = summary.status === 'running';
  const actions = [
    running || summary.status === 'queued' ? `<button data-action="cancel-task">⏹ ${esc(t('task.cancel'))}</button>` : '',
    !running ? `<button data-action="retry-task">↻ ${esc(t('task.retry'))}</button>` : '',
    features.priority && summary.status === 'queued' ? `<select data-action-priority aria-label="${esc(t('compose.priority'))}" style="width:auto">${PRIORITIES.map((p) => `<option value="${p}" ${summary.priority === p ? 'selected' : ''}>${esc(t(`priority.${p}`))}</option>`).join('')}</select>` : '',
    !running && features.debugger ? `<button data-action="debug-task" class="${summary.status === 'failed' ? 'primary' : ''}" ${state.debugPending === summary.id ? 'disabled' : ''}>🐞 ${esc(t('debug.button'))}</button>` : '',
    full.result && !running && !summary.digest ? `<button data-action="copy-result">📋 ${esc(t('task.copy'))}</button>` : '',
    full.result && !running && !summary.digest && canSpeak ? speakButton(summary.id) : '',
    full.result && !running && !summary.digest && features.download ? `<button data-action="download-result">⬇️ ${esc(t('task.download'))}</button>` : '',
    `<button class="danger" data-action="delete-task">🗑 ${esc(t('task.delete'))}</button>`,
  ].join('');
  let result = questionCard(summary);
  const draft = state.drafts.get(summary.id);
  if (running && draft) result += `<h3>${esc(t('task.writing'))}</h3><div class="box md draft" id="task-draft">${markdown(draft)}</div>`;
  else if (full.result && summary.digest) result += `${resultHero(summary)}<h3>${esc(t('results.full'))}</h3><div class="box md result-body">${cachedMarkdown(summary.id, full.result)}</div>`;
  else if (full.result) result += `<h3>${esc(t('task.result'))}</h3><div class="box md">${cachedMarkdown(summary.id, full.result)}</div>`;
  else if (running) result += `<p class="hint" style="margin-top:12px">⏳ ${esc(t('task.waiting'))}</p>`;
  else if (summary.status === 'queued') result += `<p class="hint" style="margin-top:12px">${esc(t(summary.nextRunAt > Date.now() ? 'task.scheduledMsg' : 'task.queuedMsg', { time: relTime(summary.nextRunAt) }))}</p>`;
  if (summary.error) {
    result += `<h3>${esc(t(retrying ? 'task.retrying' : 'task.error'))}</h3><div class="box" style="color:${retrying ? 'var(--warn)' : 'var(--bad)'}">${esc(t(summary.error))}</div>`;
  }
  // hand-off chains: the step before this one, and the next (once handed on, its task)
  const previous = summary.handoffFrom && state.tasks.get(summary.handoffFrom);
  if (previous) result += `<h3>${esc(t('chain.prev'))}</h3><div class="task-list">${taskRow(previous, { who: true })}</div>`;
  const handed = summary.handedTo && state.tasks.get(summary.handedTo);
  if (handed) result += `<h3>${esc(t('chain.next'))}</h3><div class="task-list">${taskRow(handed, { who: true })}</div>`;
  else if (summary.then?.length) {
    result += `<h3>${esc(t('chain.next'))}</h3><div class="box stack">${summary.then.map((s, i) => `<div>⛓️ ${i + 1}. <b>${esc(agentById(s.agentId)?.name || s.agentId)}</b>: ${esc(s.prompt)}</div>`).join('')}</div>`;
  }
  if (summary.history?.length) {
    result += `<h3>🕘 ${esc(t('results.earlierTitle', { n: summary.history.length }))}</h3><div class="result-list">${summary.history.slice(0, 30).map((h, i) => resultCard({ task: summary, at: h.at, digest: h.digest || { title: summary.prompt.slice(0, 90), summary: '', steps: [] }, files: h.files || [], rating: h.rating, run: i + 1 }, { compact: true })).join('')}</div>`;
  }
  result += debugSection(summary);
  const qa = state.openTask?.id === summary.id ? state.openTask.qa || [] : [];
  if (qa.length) result += `<h3>${esc(t('ask.history'))}</h3><div class="box stack">${qa.map((x) => `<div><b>❓ ${esc(x.q)}</b><br>↳ ${esc(x.a)}</div>`).join('')}</div>`;
  const log = state.openTask?.id === summary.id ? state.openTask.log : [];
  const sources = sourcesIn(log, full.result);
  el.innerHTML = `
    <div class="pills">${meta}</div>
    ${perfBadges(summary)}
    <div class="pills">${actions}</div>
    ${result}
    ${sources.length ? `<h3>🔗 ${esc(t('task.sources', { n: sources.length }))}</h3><div class="sources">${sources.slice(0, 25).map((u) => `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(u.replace(/^https?:\/\/(www\.)?/, ''))}</a>`).join('')}</div>` : ''}
    <h3>${esc(t('task.log'))}</h3>
    <div class="box log" id="task-log">${log.map(logLine).join('') || `<span class="empty">${esc(t('task.noLog'))}</span>`}</div>`;
  const logEl = $('#task-log');
  logEl.scrollTop = logEl.scrollHeight;
  const draftEl = $('#task-draft');
  if (draftEl) draftEl.scrollTop = draftEl.scrollHeight;
  const answerBox = $('#answer-text');
  if (answerBox && typed) answerBox.value = typed;
  const feedbackBox = $('#feedback-text');
  if (feedbackBox && typedFeedback !== undefined) feedbackBox.value = typedFeedback;
  if (active) {
    const again = document.getElementById(active.id);
    again?.focus({ preventScroll: true });
    if (again && caret) {
      try {
        again.setSelectionRange(...caret);
      } catch {
        // not a text box
      }
    }
  }
  $('#answer-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    sendAnswer(summary.id, e.target.answer.value);
  });
}

// Rendering a long result is slow; the task view redraws often while the
// team works, so the last few are kept.
const markdownCache = new Map();
function cachedMarkdown(id, text) {
  const key = `${id}:${text.length}:${text.slice(-40)}`;
  if (!markdownCache.has(key)) {
    if (markdownCache.size > 12) markdownCache.delete(markdownCache.keys().next().value);
    markdownCache.set(key, markdown(text));
  }
  return markdownCache.get(key);
}

// The top of a finished task: what was delivered, the next steps to tick
// off, the files made, and the user's verdict.
function resultHero(task) {
  const d = task.digest;
  const a = agentById(task.agentId);
  const steps = d.steps || [];
  const checked = new Set(task.checked || []);
  const files = task.files || [];
  const pct = steps.length ? Math.round((checked.size / steps.length) * 100) : 0;
  const at = task.lastDoneAt || task.finishedAt;
  const kicker = [
    `✅ ${t('results.finishedAt', { time: relTime(at) })}`,
    task.status !== 'done' ? t('results.latest') : '',
  ].filter(Boolean).join(' · ');
  const feedback = task.rating ? `
    <div class="rh-feedback">
      <label for="feedback-text">${esc(t(task.rating > 0 ? 'results.likedWhat' : 'results.betterHow', { name: a?.name || '' }))}</label>
      <textarea id="feedback-text" rows="2" maxlength="600" placeholder="${esc(t(task.rating > 0 ? 'results.likedPh' : 'results.betterPh'))}">${esc(task.feedback || '')}</textarea>
      <div class="row"><span class="note" style="margin:0">${esc(t('results.remembers', { name: a?.name || '' }))}</span>
        <button type="button" data-action="feedback-save">${esc(t('results.saveFeedback'))}</button>
        ${task.rating < 0 ? `<button type="button" class="primary" data-action="feedback-redo">↻ ${esc(t('results.redo', { name: a?.name || '' }))}</button>` : ''}</div>
    </div>` : '';
  return `<div class="result-hero${task.unread ? ' new' : ''}" style="--hue:${esc(a?.color || '#888')}">
    <div class="rh-kicker">${esc(kicker)}</div>
    <h3 class="rh-title">${esc(d.title)}</h3>
    ${d.summary ? `<p class="rh-summary">${esc(d.summary)}</p>` : ''}
    ${task.check && features.coach ? checkLine(task.check) : ''}
    ${steps.length ? `<div class="rh-steps">
      <div class="rh-steps-head"><b>✅ ${esc(t('results.nextSteps'))}</b><span>${esc(t('results.stepsDone', { done: checked.size, n: steps.length }))}</span></div>
      <div class="progress" aria-hidden="true"><span style="width:${pct}%"></span></div>
      <ul>${steps.map((step, i) => `<li><label class="step${checked.has(i) ? ' done' : ''}"><input type="checkbox" data-step-check="${i}" ${checked.has(i) ? 'checked' : ''} /><span>${esc(step)}</span></label></li>`).join('')}</ul>
    </div>` : ''}
    ${files.length ? `<div class="rh-files"><span class="note" style="margin:0">${esc(t('results.made', { name: a?.name || '' }))}</span>${files.map((f) => `<button type="button" class="file-chip${/\.(png|jpe?g|webp)$/i.test(f) ? ' pic' : ''}" ${features.files ? `data-result-file="${esc(f)}" data-agent-id="${esc(task.agentId)}"` : 'disabled'}>${/\.(png|jpe?g|webp)$/i.test(f) && features.files ? `<img alt="" data-thumb="${esc(f)}" data-thumb-agent="${esc(task.agentId)}" />` : '📄 '}${esc(f)}</button>`).join('')}</div>` : ''}
    <div class="rh-actions">
      <button type="button" data-action="read-result">📖 ${esc(t('results.read'))}</button>
      <button type="button" data-action="copy-result">📋 ${esc(t('task.copy'))}</button>
      ${canSpeak ? speakButton(task.id) : ''}
      ${features.download ? `<button type="button" data-action="download-result">⬇️ ${esc(t('task.download'))}</button>` : ''}
      <button type="button" class="${task.starred ? 'on' : ''}" data-action="star" aria-pressed="${Boolean(task.starred)}" title="${esc(t('results.starHint'))}">${task.starred ? '⭐' : '☆'} ${esc(t(task.starred ? 'results.starred' : 'results.star'))}</button>
      <span class="spacer"></span>
      <span class="rate" role="group" aria-label="${esc(t('results.rate'))}">
        <button type="button" class="icon${task.rating > 0 ? ' on' : ''}" data-rate="1" title="${esc(t('results.good'))}" aria-pressed="${task.rating > 0}">👍</button>
        <button type="button" class="icon${task.rating < 0 ? ' on' : ''}" data-rate="-1" title="${esc(t('results.bad'))}" aria-pressed="${task.rating < 0}">👎</button>
      </span>
    </div>
    ${feedback}
  </div>`;
}

async function toggleStep(i, input) {
  const task = state.tasks.get(state.view.id);
  if (!task || !(input instanceof HTMLInputElement)) return;
  const set = new Set(task.checked || []);
  if (input.checked) set.add(i);
  else set.delete(i);
  task.checked = [...set].sort((x, y) => x - y);
  dataChanged();
  input.closest('.step')?.classList.toggle('done', input.checked);
  const all = task.digest?.steps?.length && set.size === task.digest.steps.length;
  if (input.checked) play(all ? 'level' : 'assign');
  if (all) toast(`<b>${esc(t('results.allDone'))}</b>`, { gold: true, html: true });
  try {
    state.tasks.set(task.id, await api(`/api/tasks/${task.id}/checks`, { method: 'POST', body: { checked: task.checked } }));
  } catch (err) {
    toast(t(err.message));
  }
  refresh();
}

async function rateResult(value) {
  const task = state.tasks.get(state.view.id);
  if (!task) return;
  const next = task.rating === value ? 0 : value;
  try {
    state.tasks.set(task.id, await api(`/api/tasks/${task.id}/rate`, { method: 'POST', body: { rating: next, note: next === task.rating ? task.feedback : '' } }));
    if (next) toast(t(next > 0 ? 'results.thanks' : 'results.sorry', { name: agentById(task.agentId)?.name }));
    renderTaskDetails();
    if (next < 0) $('#feedback-text')?.focus();
  } catch (err) {
    toast(t(err.message));
  }
}

async function sendFeedback(redo) {
  const task = state.tasks.get(state.view.id);
  if (!task) return;
  const note = $('#feedback-text')?.value.trim() || '';
  const name = agentById(task.agentId)?.name;
  state.tasks.set(task.id, await api(`/api/tasks/${task.id}/rate`, { method: 'POST', body: { rating: task.rating || -1, note } }));
  if (!redo) {
    toast(t('results.feedbackSaved', { name }));
    return renderTaskDetails();
  }
  const next = await api(`/api/tasks/${task.id}/followup`, { method: 'POST', body: { prompt: t('results.redoPrompt', { note: note || t('results.redoDefault') }) } });
  state.tasks.set(next.id, next);
  toast(t('toast.assigned', { name }));
  play('assign');
  openTask(next.id);
}

// The whole result in the large reader.
async function openReader() {
  const id = state.view.id;
  const full = state.openTask?.id === id ? state.openTask : await api(`/api/tasks/${id}`);
  const files = full.files?.length && features.files
    ? `<div class="rh-files" style="margin-top:14px">${full.files.map((f) => `<button type="button" class="file-chip" data-reader-file="${esc(f)}" data-agent-id="${esc(full.agentId)}">📄 ${esc(f)}</button>`).join('')}</div>`
    : '';
  showViewer(full.digest?.title || full.prompt.slice(0, 80), cachedMarkdown(full.id, full.result) + files);
}

// The AI debugger's report on a task.
function debugSection(summary) {
  if (!features.debugger) return '';
  if (state.debugPending === summary.id) return `<h3>🐞 ${esc(t('debug.title'))}</h3><p class="hint">⏳ ${esc(t('debug.working'))}</p>`;
  const debug = state.openTask?.id === summary.id ? state.openTask.debug : null;
  if (!debug) return '';
  return `
    <h3>🐞 ${esc(t('debug.title'))}</h3>
    <div class="box md debug-report">${markdown(debug.text)}</div>
    <p class="note">${esc(debug.by && debug.by !== 'local' ? t('debug.metaCoach', { model: debug.model, time: relTime(debug.at) }) : t('debug.meta', { model: modelName(debug.model) || debug.model, time: relTime(debug.at) }))}</p>
    ${debug.retry ? `<div class="box" style="margin-top:8px">
      <label for="debug-retry-text" style="margin-top:0">${esc(t('debug.suggested'))}</label>
      <textarea id="debug-retry-text" rows="4">${esc(debug.retry)}</textarea>
      <div class="row" style="margin-top:8px"><span></span><button class="primary" data-action="debug-retry">↻ ${esc(t('debug.runSuggested'))}</button></div>
    </div>` : ''}`;
}

function logLine(e) {
  return `<div><time>${esc(clockTime(e.t))}</time><i aria-hidden="true">${logIcon(e)}</i><span class="k-${esc(e.kind)}">${stepHtml(e)}</span></div>`;
}

// The web pages a task used: from its steps and its answer.
function sourcesIn(log = [], result = '') {
  const urls = new Set();
  for (const text of [...log.filter((e) => e.kind === 'tool').map((e) => e.text), result || '']) {
    for (const m of String(text).matchAll(/https?:\/\/[^\s)<>"'\]|]+/g)) urls.add(m[0].replace(/[.,;:!?]+$/, ''));
  }
  return [...urls];
}

// How a task ran: steps, tokens, writing speed, the model and where it ran.
function perfBadges(task) {
  const p = task.perf;
  const live = task.status === 'running' ? agentById(task.agentId)?.live : null;
  if (!p && !live?.maxSteps) return '';
  const steps = live?.maxSteps ? stepText(live) : p?.steps ? t('task.perfSteps', { n: p.steps }) : '';
  const tokens = p ? (p.input || 0) + (p.output || 0) : 0;
  return `<div class="pills perf">
    ${steps ? `<span class="badge${live ? ' busy' : ''}">🪜 ${esc(steps)}</span>` : ''}
    ${tokens ? `<span class="badge" title="${esc(t('task.perfTokensTitle', { inp: fmtTokens(p.input || 0), out: fmtTokens(p.output || 0) }))}">🔤 ${esc(fmtTokens(tokens))}</span>` : ''}
    ${realTps(p?.tps) && !live ? `<span class="badge">⚡ ${esc(Math.round(p.tps))} t/s</span>` : ''}
    ${p?.ms >= 1000 ? `<span class="badge" title="${esc(t('task.perfTime'))}">⏱️ ${esc(duration(p.ms))}</span>` : ''}
    ${p?.model ? `<span class="badge">${p.local ? '🖥️' : '☁️'} ${esc(modelName(p.model))}</span>` : ''}
  </div>`;
}

// ---------- quest log ----------

function openQuestLog() {
  state.view = { name: 'questlog' };
  game.select(null);
  if (document.body.dataset.sheet === 'collapsed') setSheet('normal');
  renderPanel();
}

function questMatches(task) {
  const f = state.quest.filter;
  if (state.quest.agent && task.agentId !== state.quest.agent) return false;
  if (f === 'active') return task.status === 'queued' || task.status === 'running';
  if (f === 'needs') return task.question && !task.question.answer;
  if (f === 'done') return task.status === 'done';
  if (f === 'failed') return task.status === 'failed';
  if (f === 'recurring') return Boolean(task.repeatMinutes || task.schedule);
  return true;
}

function renderQuestLog() {
  const q = state.quest;
  const filters = ['all', 'active', 'needs', 'done', 'failed', ...(features.repeat ? ['recurring'] : [])];
  panel.innerHTML = `
    <div class="topnav"><button class="ghost" data-action="team">${esc(t('agent.back'))}</button>${debugBtn('questlog')}</div>
    <h2 style="margin-top:8px">📜 ${esc(t('quest.title'))}</h2>
    <p class="hint">${esc(t('quest.hint'))}</p>
    <div class="row">
      <input id="quest-search" type="search" placeholder="${esc(t('quest.search'))}" value="${esc(q.query)}" aria-label="${esc(t('quest.search'))}" />
      <select id="quest-agent" aria-label="${esc(t('quest.agent'))}" style="max-width:150px"><option value="">${esc(t('quest.everyone'))}</option>${state.agents.map((a) => `<option value="${a.id}" ${q.agent === a.id ? 'selected' : ''}>${esc(a.emoji)} ${esc(a.name)}</option>`).join('')}</select>
    </div>
    <div class="filters" role="group">${filters.map((f) => `<button class="${q.filter === f ? 'on' : ''}" data-quest-filter="${f}">${esc(t(`quest.f.${f}`))}</button>`).join('')}</div>
    <div id="quest-list"></div>`;
  renderQuestList();
  let timer = null;
  $('#quest-search').addEventListener('input', (e) => {
    clearTimeout(timer);
    q.query = e.target.value;
    timer = setTimeout(searchQuests, 300);
  });
  $('#quest-agent').addEventListener('change', (e) => {
    q.agent = e.target.value;
    q.limit = PAGE.quest;
    renderQuestList();
  });
}

async function searchQuests() {
  const q = state.quest;
  const n = (q.searched = (q.searched || 0) + 1); // a slower, older search doesn't win
  let results = null;
  if (!q.query.trim()) results = null;
  else if (features.search) {
    try {
      results = await api(`/api/search?q=${encodeURIComponent(q.query)}`);
    } catch {
      results = [];
    }
  } else {
    const words = q.query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
    results = [...state.tasks.values()].filter((x) => words.every((w) => `${x.prompt}\n${x.result}`.toLocaleLowerCase().includes(w)));
  }
  if (n !== q.searched) return;
  q.results = results;
  q.limit = PAGE.quest;
  q.shown = n; // the list is drawn again for these results
  renderQuestList();
}

function renderQuestList() {
  const box = $('#quest-list');
  if (!box) return;
  const q = state.quest;
  const key = `${dataVersion}|${q.filter}|${q.agent}|${q.limit}|${q.shown || 0}|${Math.floor(Date.now() / 30000)}`;
  if (box._key === key) return;
  box._key = key;
  const list = (q.results ?? tasksByAge()).filter(questMatches);
  const finished = tasksByAge().filter(clearable).length;
  setHtml(box, (list.length ? `<div class="task-list">${list.slice(0, q.limit).map((x) => taskRow(x, { who: true })).join('')}</div>${moreButton(list.length - q.limit, 'more-quests')}` : `<p class="empty">${esc(t(q.results ? 'quest.noResults' : 'quest.empty'))}</p>`) +
    (finished && features.clear ? `<div class="row" style="margin-top:12px"><span class="note" style="margin:0">${esc(t('quest.count', { n: state.tasks.size }))}</span><button class="danger" data-action="clear-all">🧹 ${esc(t('quest.clear', { n: finished }))}</button></div>` : ''));
}

// ---------- finished work: the results board ----------

// Every result to look at, newest first: each task's latest result, tasks
// that failed, and the earlier results of recurring tasks (`run` > 0).
// Parts done for a teammate are left out: their lead's result has them.
const resultEntries = memo(() => {
  const out = [];
  for (const task of state.tasks.values()) {
    if (task.parentId) continue;
    if (task.status === 'failed') out.push({ task, at: task.finishedAt || task.createdAt, failed: true, unread: Boolean(task.unread), run: 0 });
    const at = task.lastDoneAt || (task.status === 'done' ? task.finishedAt : 0);
    if (at && task.result) {
      out.push({ task, at, digest: task.digest || { title: task.prompt.slice(0, 90), summary: '', steps: [] }, files: task.files || [], unread: Boolean(task.unread) && task.status !== 'failed', run: 0 });
    }
    (task.history || []).forEach((h, i) => out.push({ task, at: h.at, digest: h.digest || { title: task.prompt.slice(0, 90), summary: '', steps: [] }, files: h.files || [], rating: h.rating, run: i + 1 }));
  }
  return out.sort((a, b) => b.at - a.at);
});

// Results not opened yet, for everyone ('') and for each agent.
const unreadCounts = memo(() => {
  const counts = new Map([['', 0]]);
  for (const x of state.tasks.values()) {
    if (!x.unread || x.parentId) continue;
    counts.set('', counts.get('') + 1);
    counts.set(x.agentId, (counts.get(x.agentId) || 0) + 1);
  }
  return counts;
});
const unreadCount = (agentId = null) => unreadCounts().get(agentId || '') || 0;
const unreadEntries = memo(() => resultEntries().filter((e) => e.unread));

// What a result search looks through (kept with the entry while nothing changes).
function haystack(e) {
  if (e.hay === undefined) e.hay = `${e.digest?.title || ''} ${e.digest?.summary || ''} ${e.task.prompt} ${agentById(e.task.agentId)?.name || ''}`.toLocaleLowerCase();
  return e.hay;
}

function dayLabel(ts) {
  const startOf = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((startOf(new Date()) - startOf(new Date(ts))) / 86400_000);
  if (days === 0) return t('results.today');
  if (days === 1) return t('results.yesterday');
  return fmtDate(ts, { weekday: 'long', day: 'numeric', month: 'long' });
}

// One result as a card. Current results open the task; earlier runs open in
// the reader.
function resultCard(e, { compact = false } = {}) {
  const { task } = e;
  const a = agentById(task.agentId);
  const open = e.run ? `data-result-run="${e.run}" data-result-task="${esc(task.id)}"` : `data-task="${esc(task.id)}"`;
  const who = a ? `<span class="who"><img src="${portraitOf(a)}" alt="" />${esc(a.name)}</span>` : '';
  const when = `<time title="${esc(fmtDate(e.at, DATE_TIME))}">${esc(relTime(e.at))}</time>`;
  const isNew = (e.unread ? `<span class="badge new">✨ ${esc(t('results.new'))}</span>` : '') + (task.starred && !e.run ? `<span class="star" title="${esc(t('results.starred'))}">⭐</span>` : '');
  const sector = task.engine ? `<span class="badge">💰 ${esc(t(`sector.${task.agentId}`))}</span>` : '';
  if (e.failed) {
    return `<button class="result-card failed${e.unread ? ' new' : ''}" ${open} style="--hue:${esc(a?.color || '#888')}">
      <div class="rc-head">${who}${isNew}<span class="spacer"></span>${when}</div>
      <h4>⚠️ ${esc(t('results.failed'))}</h4>
      <p class="rc-summary">${esc(task.prompt.slice(0, 200))}</p>
      ${task.error ? `<p class="rc-error">${esc(t(task.error))}</p>` : ''}
    </button>`;
  }
  const d = e.digest;
  const steps = d.steps || [];
  const checked = new Set(e.run ? [] : task.checked || []);
  const stepsHtml = !compact && steps.length ? `<ul class="rc-steps">${steps.slice(0, 3).map((s, i) => `<li class="${checked.has(i) ? 'done' : ''}">${checked.has(i) ? '☑' : '☐'} ${esc(s)}</li>`).join('')}${steps.length > 3 ? `<li class="more">${esc(t('results.moreSteps', { n: steps.length - 3 }))}</li>` : ''}</ul>` : '';
  const rating = e.run ? e.rating : task.rating;
  const foot = [
    steps.length && !e.run ? `<span>✅ ${esc(t('results.stepsDone', { done: checked.size, n: steps.length }))}</span>` : '',
    e.files?.length ? `<span>📄 ${esc(e.files.length === 1 ? e.files[0] : t('results.files', { n: e.files.length }))}</span>` : '',
    e.run ? `<span>🕘 ${esc(t('results.earlier'))}</span>` : '',
    !e.run && task.check && features.coach ? `<span title="${esc(t(task.check.late ? 'check.byLate' : 'check.by', { model: task.check.model || '' }))}">🧠 ${task.check.before ? `${task.check.before} → ` : ''}${task.check.score}/10</span>` : '',
    rating > 0 ? '<span>👍</span>' : rating < 0 ? '<span>👎</span>' : '',
  ].filter(Boolean).join('');
  return `<button class="result-card${e.unread ? ' new' : ''}${compact ? ' compact' : ''}${e.run ? ' old' : ''}" ${open} style="--hue:${esc(a?.color || '#888')}">
    <div class="rc-head">${who}${isNew}${compact ? '' : sector}<span class="spacer"></span>${when}</div>
    <h4>${esc(d.title)}</h4>
    ${d.summary && !compact ? `<p class="rc-summary">${esc(d.summary)}</p>` : ''}
    ${stepsHtml}
    ${foot && !compact ? `<div class="rc-foot">${foot}</div>` : ''}
  </button>`;
}

function openResults() {
  if (state.results.filter === 'new' && !unreadCount()) state.results.filter = 'all';
  state.view = { name: 'results' };
  game.select(null);
  if (document.body.dataset.sheet === 'collapsed') setSheet('normal');
  renderPanel();
}

function renderResults() {
  const r = state.results;
  const unread = unreadCount();
  panel.innerHTML = `
    <div class="topnav"><button class="ghost" data-action="team">${esc(t('agent.back'))}</button>${debugBtn('results')}</div>
    <h2 style="margin-top:8px">📬 ${esc(t('results.title'))}</h2>
    <p class="hint">${esc(t('results.hint'))}</p>
    <div class="row">
      <input id="results-search" type="search" value="${esc(r.query)}" placeholder="${esc(t('results.search'))}" aria-label="${esc(t('results.search'))}" />
      <select id="results-agent" aria-label="${esc(t('quest.agent'))}" style="max-width:150px"><option value="">${esc(t('quest.everyone'))}</option>${state.agents.map((a) => `<option value="${a.id}" ${r.agent === a.id ? 'selected' : ''}>${esc(a.emoji)} ${esc(a.name)}</option>`).join('')}</select>
    </div>
    <div class="row" style="margin-top:6px;justify-content:flex-end;flex-wrap:wrap">
      <button data-action="results-seen" ${unread ? '' : 'hidden'}>✓ ${esc(t('results.markSeen'))}</button>
      ${features.exportResults ? `<button data-action="results-export">⬇️ ${esc(t('results.export'))}</button>` : ''}
    </div>
    <div class="filters" role="group" id="results-filters"></div>
    <div id="results-list"></div>`;
  $('#results-agent').addEventListener('change', (e) => {
    r.agent = e.target.value;
    r.limit = PAGE.results;
    renderResultList();
  });
  // the list follows the search a moment after typing stops
  let timer = null;
  $('#results-search').addEventListener('input', (e) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      r.query = e.target.value;
      r.limit = PAGE.results;
      renderResultList();
    }, 150);
  });
  renderResultList();
}

function renderResultList() {
  const box = $('#results-list');
  if (!box) return;
  const r = state.results;
  // nothing changed since the last time (live updates come several times a second)
  const key = `${dataVersion}|${r.filter}|${r.agent}|${r.query}|${r.limit}|${Math.floor(Date.now() / 30000)}`;
  if (box._key === key) return;
  box._key = key;
  const unread = unreadCount(r.agent || null);
  const failed = resultEntries().filter((e) => e.failed && (!r.agent || e.task.agentId === r.agent)).length;
  const filters = ['new', 'all', 'starred', ...(features.engine ? ['engine'] : []), 'failed'];
  const count = { new: unread, failed };
  setHtml($('#results-filters'), filters.map((f) => `<button class="${r.filter === f ? 'on' : ''}" data-results-filter="${f}">${esc(t(`results.f.${f}`))}${count[f] ? ` (${count[f]})` : ''}</button>`).join(''));
  panel.querySelector('[data-action="results-seen"]')?.toggleAttribute('hidden', !unread);
  const words = r.query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const list = resultEntries().filter((e) => {
    if (r.agent && e.task.agentId !== r.agent) return false;
    if (r.filter === 'new' && !e.unread) return false;
    if (r.filter === 'starred' && !(e.task.starred && !e.run)) return false;
    if (r.filter === 'engine' && !(e.task.engine && !e.failed)) return false;
    if (r.filter === 'failed' && !e.failed) return false;
    return !words.length || words.every((w) => haystack(e).includes(w));
  });
  if (!list.length) {
    // say why the list is empty: nothing yet, nothing matches, or this filter is empty
    const any = resultEntries().length > 0;
    const why = !any ? t('results.empty')
      : words.length ? t('results.noMatch', { q: r.query.trim() })
        : { new: t('results.noneNew'), failed: t('results.noProblems'), starred: t('results.noStarred'), engine: t('results.noEngine') }[r.filter]
          || t('results.noneForAgent', { name: agentById(r.agent)?.name || '' });
    const button = any && r.filter !== 'all' ? `<button data-results-filter="all">${esc(t('results.showAll'))}</button>`
      : !any && features.engine ? `<button class="primary" data-action="engine-open">💰 ${esc(t('engine.title'))}</button>` : '';
    setHtml(box, `<div class="empty-state"><p class="empty">${esc(why)}</p>${button}</div>`);
    return;
  }
  let day = '';
  const html = [];
  for (const e of list.slice(0, r.limit)) {
    const label = dayLabel(e.at);
    if (label !== day) {
      day = label;
      html.push(`<h3 class="day">${esc(label)}</h3>`);
    }
    html.push(resultCard(e));
  }
  // problems: one button tries every failed task again
  const retryAll = r.filter === 'failed' && failed ? `<div class="row retry-all"><span class="note" style="margin:0">${esc(t('results.retryHint'))}</span><button class="primary" data-action="retry-failed">↻ ${esc(t('results.retryAll', { n: failed }))}</button></div>` : '';
  setHtml(box, `${retryAll}<div class="result-list">${html.join('')}</div>${moreButton(list.length - r.limit, 'more-results')}`);
}

// New results at the top of the team view.
function newResultsStrip() {
  const fresh = unreadEntries();
  if (!fresh.length) return '';
  return `<section class="new-results">
    <div class="nr-head"><b>📬 ${esc(t('results.newTitle', { n: fresh.length }))}</b><button class="link" data-action="results">${esc(t('results.seeAll'))}</button></div>
    <div class="result-list">${fresh.slice(0, 3).map((e) => resultCard(e, { compact: true })).join('')}</div>
  </section>`;
}

// An earlier result of a recurring task, in the reader.
async function openOldResult(taskId, run) {
  try {
    const full = await api(`/api/tasks/${taskId}`);
    const h = full.history?.[run - 1];
    if (!h) return toast(t('results.gone'));
    const a = agentById(full.agentId);
    const head = `<p class="note" style="margin-top:0">${esc(t('results.oldMeta', { name: a?.name || full.agentId, time: new Date(h.at).toLocaleString() }))}</p>`;
    const files = h.files?.length ? `<p class="note">📄 ${h.files.map((f) => esc(f)).join(', ')}</p>` : '';
    showViewer(h.digest?.title || full.prompt.slice(0, 80), head + markdown(h.result) + files);
  } catch (err) {
    toast(t(err.message));
  }
}

async function markSeen(taskId) {
  const task = state.tasks.get(taskId);
  if (!task?.unread) return;
  task.unread = false; // right away on this screen; the server confirms
  dataChanged();
  try {
    await api(`/api/tasks/${taskId}/seen`, { method: 'POST', body: {} });
  } catch {
    // the next update shows it as it is
  }
  updateWorld();
  renderTop();
}

// ---------- the live feed (bottom of the map) ----------

// A step of an agent, as a line of the feed.
function feedItem(f) {
  const a = agentById(f.agentId);
  return `<li><button type="button" class="feed-item k-${esc(f.kind)}" data-task="${esc(f.taskId)}" style="--hue:${esc(a?.color || '#888')}">
    ${a ? `<img src="${portraitOf(a)}" alt="" />` : '<span></span>'}
    <span class="fi-who">${esc(a?.name || f.agentId || '')}</span>
    <span class="fi-text">${logIcon(f)} ${stepHtml(f)}</span>
    <time>${esc(clockTime(f.t))}</time>
  </button></li>`;
}

function addFeed(entry) {
  state.feed.push(entry);
  if (state.feed.length > FEED_MAX) state.feed.splice(0, state.feed.length - FEED_MAX);
  scheduleFeed();
}

let feedQueued = false;
function scheduleFeed() {
  if (feedQueued) return;
  feedQueued = true;
  requestAnimationFrame(() => {
    feedQueued = false;
    renderFeed();
    if (state.view.name === 'live') renderLiveList();
  });
}

function renderFeed() {
  const last = state.feed.at(-1);
  setHtml($('#feed-ticker'), last ? `<ol class="live-list">${feedItem(last)}</ol>` : `<span class="empty" style="padding:0">${esc(t('feed.empty'))}</span>`);
  if (state.feedOpen) setHtml($('#feed-list'), state.feed.slice(-40).reverse().map(feedItem).join(''));
}

function setFeedOpen(open) {
  state.feedOpen = open;
  $('#feed').classList.toggle('open', open);
  $('#feed-toggle').setAttribute('aria-expanded', String(open));
  try {
    localStorage.setItem('hq-feed', open ? 'open' : 'closed');
  } catch {
    // fine
  }
  renderFeed();
  layout();
}
panel.addEventListener('submit', (e) => {
  const docsForm = e.target.closest('[data-docs-form]');
  if (docsForm) {
    e.preventDefault();
    const dir = docsForm.path.value.trim();
    if (dir) addDocsFolder(dir);
    return;
  }
  const docsSearch = e.target.closest('[data-docs-search]');
  if (docsSearch) {
    e.preventDefault();
    searchDocs(docsSearch.q.value);
    return;
  }
  const form = e.target.closest('[data-try]');
  if (!form) return;
  e.preventDefault();
  sendTry(form);
});
$('#feed-toggle').addEventListener('click', () => setFeedOpen(!state.feedOpen));
$('#feed-open').addEventListener('click', () => openLive());
$('#feed').addEventListener('click', (e) => {
  const id = e.target.closest('[data-task]')?.dataset.task;
  if (!id) return;
  if (state.tasks.has(id)) openTask(id);
  else toast(t('results.gone'));
});
setFeedOpen(state.feedOpen);

function toggleBubbles() {
  state.bubbles = !state.bubbles;
  game.setBubbles(state.bubbles);
  try {
    localStorage.setItem('hq-bubbles', state.bubbles ? 'on' : 'off');
  } catch {
    // fine
  }
  toast(t(state.bubbles ? 'bubbles.on' : 'bubbles.off'));
  renderTop();
}

// The header of a place in the panel.
function viewHead(icon, title, hint, debug = '') {
  return `<div class="topnav"><button class="ghost" data-action="team">${esc(t('agent.back'))}</button>${debug ? debugBtn(debug) : ''}</div>
    <div class="view-head"><h2><span class="vh-icon" aria-hidden="true">${icon}</span>${esc(title)}</h2>${hint ? `<p class="hint" style="margin:0">${esc(hint)}</p>` : ''}</div>`;
}

function openView(name) {
  state.view = { name };
  game.select(null);
  if (document.body.dataset.sheet === 'collapsed') setSheet('normal');
  renderPanel();
  renderTop();
}

// ---------- Live: who is working on what, and every step ----------

function openLive() {
  openView('live');
}

function renderLive() {
  panel.innerHTML = `${viewHead('📡', t('live.title'), t('live.hint'), 'live')}
    <h3>${esc(t('live.now'))}</h3>
    <div id="now-list" class="now-list"></div>
    <h3>${esc(t('live.steps'))}</h3>
    <div class="row" style="margin-bottom:6px">
      <select id="live-agent" aria-label="${esc(t('quest.agent'))}"><option value="">${esc(t('quest.everyone'))}</option>${state.agents.map((a) => `<option value="${a.id}">${esc(a.emoji)} ${esc(a.name)}</option>`).join('')}</select>
    </div>
    <ol id="live-list" class="live-list"></ol>`;
  $('#live-agent').addEventListener('change', () => {
    $('#live-list')._html = null;
    renderLiveList();
  });
  renderLiveNow();
  renderLiveList();
}

function renderLiveNow() {
  const box = $('#now-list');
  if (!box) return;
  const busy = state.agents.filter(isWorking);
  setHtml(box, busy.length
    ? busy.map((a) => {
      const live = a.live || {};
      const task = live.taskId && state.tasks.get(live.taskId);
      return `<button type="button" class="now-card" ${task ? `data-task="${esc(task.id)}"` : `data-agent="${a.id}"`} style="--hue:${esc(a.color)}">
        ${avatar(a)}
        <div style="min-width:0">
          <div class="row" style="justify-content:space-between"><b>${esc(a.name)}</b>${statusBadge(live.status)}</div>
          <div class="nc-what">${esc(t(live.activity || ''))}</div>
          ${live.maxSteps ? `<div class="stepbar"><span style="width:${stepPct(live)}%"></span></div>` : ''}
          <div class="nc-nums">${stepText(live) ? `<span>${esc(stepText(live))}</span>` : ''}${live.model ? `<span>${live.local ? '🖥️' : '☁️'} ${esc(modelName(live.model))}</span>` : ''}${live.place ? `<span>${esc(t('agent.onPc', { pc: live.place }))}</span>` : ''}${task?.startedAt ? `<span>⏱️ ${esc(relTime(task.startedAt))}</span>` : ''}</div>
          ${task && t(live.activity || '') !== (task.digest?.title || task.prompt) ? `<div class="note" style="margin:4px 0 0">📜 ${esc((task.digest?.title || task.prompt).slice(0, 120))}</div>` : ''}
        </div>
      </button>`;
    }).join('')
    : `<p class="empty">${esc(t('live.nobody'))}</p>`);
}

function renderLiveList() {
  const list = $('#live-list');
  if (!list) return;
  const who = $('#live-agent')?.value || '';
  const items = state.feed.filter((f) => !who || f.agentId === who).slice(-100).reverse();
  setHtml(list, items.length ? items.map(feedItem).join('') : `<li class="empty">${esc(t('feed.empty'))}</li>`);
}

// ---------- an agent: live card, journal, skills ----------

function renderAgentLive() {
  const el = $('#agent-live');
  const a = agentById(state.view.id);
  if (!el || !a) return;
  const live = a.live || {};
  const busy = isWorking(a);
  const stats = t('agent.stats', { done: a.stats.done, failed: a.stats.failed, tokens: fmtTokens(a.stats.inputTokens + a.stats.outputTokens) });
  const task = live.taskId && state.tasks.get(live.taskId);
  setHtml(el, `<div class="live-card${busy ? ' busy' : ''}">
    <div class="lc-top">${statusBadge(live.status || 'idle')}<span class="lc-nums">${a.brain?.effective?.model ? `<span>🖥️ ${esc(modelName(a.brain.effective.model))}</span>` : ''}</span></div>
    <div class="lc-what">${esc(busy && live.activity ? t(live.activity) : stats)}</div>
    ${busy && live.maxSteps ? `<div class="stepbar"><span style="width:${stepPct(live)}%"></span></div><div class="lc-nums"><span>${esc(stepText(live))}</span>${live.place ? `<span>${esc(t('agent.onPc', { pc: live.place }))}</span>` : ''}${task?.startedAt ? `<span>⏱️ ${esc(relTime(task.startedAt))}</span>` : ''}</div>` : ''}
    ${task && busy ? `<button class="link" data-task="${esc(task.id)}" style="justify-self:start">📜 ${esc((task.digest?.title || task.prompt).slice(0, 100))}</button>` : ''}
  </div>`);
}

const JOURNAL_ICONS = { result: '✅', error: '⚠️', info: '•' };
async function renderJournal(a) {
  const body = $('#tab-body');
  body.innerHTML = `<p class="empty">${esc(t('local.checking'))}</p>`;
  let j;
  try {
    j = await api(`/api/agents/${a.id}/journal`);
  } catch (err) {
    body.innerHTML = `<p class="note">${esc(t(err.message))}</p>`;
    return;
  }
  if (state.view.name !== 'agent' || state.view.id !== a.id || state.view.tab !== 'journal') return;
  if (!j.items.length) {
    body.innerHTML = `<p class="empty">${esc(t('journal.empty', { name: a.name }))}</p>`;
    return;
  }
  const byDay = new Map();
  for (const e of j.items) {
    const date = new Date(e.t).toLocaleDateString('sv');
    if (!byDay.has(date)) byDay.set(date, []);
    byDay.get(date).push(e);
  }
  const html = [];
  for (const [date, items] of byDay) {
    const d = j.days.find((x) => x.date === date) || {};
    html.push(`<h4>${esc(dayLabel(items[0].t))}</h4>
      <div class="jr-sum">
        <div class="today-tile ok"><b>${d.results || 0}</b><span>${esc(t('journal.results'))}</span></div>
        <div class="today-tile live"><b>${d.searches || 0}</b><span>${esc(t('journal.searches'))}</span></div>
        <div class="today-tile"><b>${d.pages || 0}</b><span>${esc(t('journal.pages'))}</span></div>
        <div class="today-tile gold"><b>${d.files || 0}</b><span>${esc(t('journal.files'))}</span></div>
      </div>`);
    let lastTask = '';
    for (const e of items.slice(0, 60)) {
      const task = e.taskId !== lastTask ? `<small>📜 ${esc(e.title)}</small>` : '';
      lastTask = e.taskId;
      html.push(`<button type="button" class="jr" data-task="${esc(e.taskId)}"><time>${esc(clockTime(e.t))}</time><span class="jr-icon">${e.kind === 'tool' ? logIcon(e) : JOURNAL_ICONS[e.kind] || '•'}</span><span class="jr-text">${stepHtml(e)}${task}</span></button>`);
    }
  }
  body.innerHTML = `<div class="journal">${html.join('')}</div>`;
}

async function renderSkills(a) {
  const body = $('#tab-body');
  if (!state.training) {
    body.innerHTML = `<p class="empty">${esc(t('local.checking'))}</p>`;
    await loadTraining({ render: false });
  }
  if (state.view.name !== 'agent' || state.view.id !== a.id || state.view.tab !== 'skills') return;
  const me = state.training?.agents?.find((x) => x.id === a.id);
  if (!me) {
    body.innerHTML = `<p class="note">${esc(t('training.unavailable'))}</p>`;
    return;
  }
  body.innerHTML = `${trainCard(a, me, { full: true })}<div id="agent-growth" style="margin-top:10px"></div>`;
  if (state.growth) renderAgentGrowth(a.id);
  loadGrowth();
}

// ---------- missions ----------

function openMissions() {
  openView('missions');
}

function missionTeam(m) {
  return [...new Set(m.steps.map((s) => s.agentId))].map((id) => agentById(id)).filter(Boolean);
}
const L = () => (document.documentElement.lang === 'tr' ? 'tr' : 'en');

function renderMissions() {
  const m = state.mission && missionById(state.mission);
  if (m) return renderMissionForm(m);
  const cat = state.missionCat;
  panel.innerHTML = `${viewHead('🧩', t('missions.title'), t('missions.hint'), 'missions')}
    <div class="cat-tabs" role="tablist">${MISSION_CATS.map((c) => `<button type="button" role="tab" aria-selected="${c.id === cat}" class="${c.id === cat ? 'on' : ''}" data-cat="${c.id}">${c.icon} ${esc(c[L()] || c.en)}</button>`).join('')}</div>
    <div class="mission-grid">${MISSIONS.filter((x) => x.cat === cat && (!x.lab || features.research)).map((x) => `
      <button type="button" class="mission-card" data-mission="${x.id}">
        <span class="mc-icon" aria-hidden="true">${x.icon}</span>
        <b>${esc(x.title[L()] || x.title.en)}</b>
        <small>${esc(x.desc[L()] || x.desc.en)}</small>
        <span class="mc-team">${(x.lab ? ['sage', 'nova', 'scout', 'atlas'].map(agentById).filter(Boolean) : missionTeam(x)).map((a) => `<img src="${portraitOf(a)}" alt="${esc(a.name)}" title="${esc(a.name)}" />`).join('')}</span>
      </button>`).join('')}</div>
    <h3>${esc(t('missions.yours'))}</h3>
    <div id="mission-runs" class="stack"></div>`;
  renderMissionRuns();
}

// "Who does it" for a task, a mission or a research project: the agents' own
// choice (or the team's default), the local AI, Claude or Gemini.
function brainOptions(cur = '') {
  return `<option value="" ${cur ? '' : 'selected'}>🤖 ${esc(t('brain.choice.auto'))}</option>
    <option value="local" ${cur === 'local' ? 'selected' : ''}>🏠 ${esc(t('brain.choice.local'))}</option>
    <option value="claude" ${cur === 'claude' ? 'selected' : ''} ${state.claude?.keySet || cur === 'claude' ? '' : 'disabled'}>✳️ ${esc(t(state.claude?.keySet ? 'brain.choice.claude' : 'brain.choice.claudeNoKey'))}</option>
    <option value="gemini" ${cur === 'gemini' ? 'selected' : ''} ${state.gemini?.keySet || cur === 'gemini' ? '' : 'disabled'}>✦ ${esc(t(state.gemini?.keySet ? 'brain.choice.gemini' : 'brain.choice.geminiNoKey'))}</option>`;
}

function renderMissionForm(m) {
  const lang = L();
  const preview = missionSteps(m, Object.fromEntries(m.fields.map((f) => [f.id, `[${f[lang] || f.en}]`])), lang);
  panel.innerHTML = `<div class="topnav"><button class="ghost" data-action="missions-back">${esc(t('missions.back'))}</button></div>
    <div class="view-head"><h2><span class="vh-icon" aria-hidden="true">${m.icon}</span>${esc(m.title[lang] || m.title.en)}</h2><p class="hint" style="margin:0">${esc(m.desc[lang] || m.desc.en)}</p></div>
    ${m.lab ? `<div class="box"><p style="margin:0">${esc(t('missions.labHint'))}</p><div class="row" style="margin-top:10px"><span></span><button class="primary" data-action="research-open">🔬 ${esc(t('research.open'))}</button></div></div>` : `
    <form id="mission-form" class="box mission-form" autocomplete="off">
      ${m.fields.map((f) => `<label for="mf-${f.id}" style="${f === m.fields[0] ? 'margin-top:0' : ''}">${esc(f[lang] || f.en)}${f.required ? '' : ` <small style="font-weight:400">(${esc(t('missions.optional'))})</small>`}</label>
        ${f.long ? `<textarea id="mf-${f.id}" name="${f.id}" rows="3" ${f.required ? 'required' : ''} placeholder="${esc(f.ph?.[lang] || f.ph?.en || '')}"></textarea>` : `<input id="mf-${f.id}" name="${f.id}" ${f.required ? 'required' : ''} maxlength="200" placeholder="${esc(f.ph?.[lang] || f.ph?.en || '')}" />`}`).join('')}
      ${features.priority ? `<label for="mf-priority">${esc(t('compose.priority'))}</label><select id="mf-priority" name="priority">${PRIORITIES.map((p) => `<option value="${p}">${esc(t(`priority.${p}`))}</option>`).join('')}</select>` : ''}
      ${features.accounts ? `<label for="mf-brain">${esc(t('compose.brain'))}</label><select id="mf-brain" name="brain">${brainOptions()}</select>` : ''}
      <div class="row" style="margin-top:12px"><span class="note" style="margin:0">${esc(m.schedule ? t('missions.weekly') : t('missions.chainNote', { n: m.steps.length }))}</span><button class="primary" type="submit">▶ ${esc(t('missions.start'))}</button></div>
    </form>
    <h3>${esc(t('missions.how'))}</h3>
    <ol class="mission-steps">${preview.map((s) => {
      const a = agentById(s.agentId);
      return `<li>${a ? `<img src="${portraitOf(a)}" alt="" />` : '<span></span>'}<span><b style="color:var(--ink)">${esc(a?.name || s.agentId)}</b>: ${esc(s.prompt.slice(0, 160))}${s.prompt.length > 160 ? '…' : ''}</span></li>`;
    }).join('')}</ol>`}`;
  $('#mission-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    // by name through the form's elements: a field called "length" isn't the form's length
    const field = (name) => e.target.elements.namedItem(name);
    const values = Object.fromEntries(m.fields.map((fl) => [fl.id, field(fl.id)?.value || '']));
    const priority = field('priority')?.value || 'normal';
    const brain = field('brain')?.value || '';
    try {
      const task = await api(`/api/missions/${m.id}`, { method: 'POST', body: { values, priority, brain } });
      state.tasks.set(task.id, task);
      toast(waitsForHours({ priority }) ? t('hours.assigned', { name: agentById(task.agentId)?.name, from: state.hours.from }) : t('missions.started', { name: agentById(task.agentId)?.name }));
      play('assign');
      askNotificationPermission();
      doneTyping();
      state.mission = null;
      renderMissions();
    } catch (err) {
      toast(t(err.message, { field: err.field || '' }));
    }
  });
}

// Missions that ran or run: grouped by their run, newest first.
function missionRuns() {
  const runs = new Map();
  for (const task of tasksByAge()) {
    if (!task.mission?.run) continue;
    if (!runs.has(task.mission.run)) runs.set(task.mission.run, []);
    runs.get(task.mission.run).push(task);
  }
  return [...runs.values()].map((tasks) => tasks.sort((a, b) => (a.mission.step || 0) - (b.mission.step || 0)));
}

function renderMissionRuns() {
  const box = $('#mission-runs');
  if (!box) return;
  const runs = missionRuns().slice(0, 12);
  setHtml(box, runs.length ? runs.map((steps) => {
    const first = steps[0];
    const m = missionById(first.mission.id);
    const of = first.mission.of || steps.length;
    const done = steps.filter((x) => x.status === 'done' && !x.then?.length).length + steps.filter((x) => x.handedTo).length;
    const last = steps.at(-1);
    const failed = steps.some((x) => x.status === 'failed');
    const finished = last.status === 'done' && !last.then?.length && (last.mission.step || 1) >= of;
    return `<button type="button" class="mission-run" data-task="${esc(last.id)}">
      <div class="mr-head"><b>${m ? `${m.icon} ${esc(m.title[L()] || m.title.en)}` : '🧩'}</b>${finished ? `<span class="badge ok">✓ ${esc(t('missions.finished'))}</span>` : failed ? `<span class="badge bad">⚠️ ${esc(t('task.status.failed'))}</span>` : `<span class="badge busy">${esc(t('missions.step', { n: Math.min(of, done + 1), of }))}</span>`}</div>
      <div class="stepbar"><span style="width:${Math.round((Math.min(done, of) / of) * 100)}%"></span></div>
      <ol class="mission-steps">${Array.from({ length: of }, (_, i) => {
        const task = steps.find((x) => (x.mission.step || 1) === i + 1);
        const a = task ? agentById(task.agentId) : null;
        const cls = task && (task.handedTo || (task.status === 'done' && !task.then?.length)) ? 'done' : task?.status === 'running' ? 'now' : '';
        return `<li class="${cls}">${a ? `<img src="${portraitOf(a)}" alt="" />` : '<span></span>'}<span>${task ? esc((task.digest?.title || task.prompt).slice(0, 90)) : '…'}</span></li>`;
      }).join('')}</ol>
    </button>`;
  }).join('') : `<p class="empty">${esc(t('missions.none'))}</p>`);
}

// ---------- the Research Lab ----------

const ANGLE_AGENTS = { facts: 'nova', news: 'scout', market: 'atlas', people: 'echo', money: 'ledger', tech: 'byte', how: 'hermes' };
const DEPTH_ANGLES = { quick: [], standard: ['facts', 'news', 'market'], deep: ['facts', 'news', 'market', 'people', 'money'] };

function openResearch() {
  if (!features.research) return;
  openView('research');
}

function renderResearch() {
  panel.innerHTML = `${viewHead('🔬', t('research.title'), t('research.hint'), 'research')}
    <form id="research-form" class="box composer" autocomplete="off">
      <label for="rx-question" style="margin-top:0">${esc(t('research.question'))}</label>
      <textarea id="rx-question" name="question" rows="3" required maxlength="2000" placeholder="${esc(t('research.questionPh'))}"></textarea>
      <label>${esc(t('research.depth'))}</label>
      <div class="seg" role="radiogroup">${['quick', 'standard', 'deep'].map((d) => `<label><input type="radio" name="depth" value="${d}" ${d === 'standard' ? 'checked' : ''} /><span>${esc(t(`research.depth.${d}`))}<small>${esc(t(`research.depth.${d}.note`))}</small></span></label>`).join('')}</div>
      <div id="rx-angles">
        <label>${esc(t('research.angles'))}</label>
        <div class="angle-list">${Object.keys(ANGLE_AGENTS).map((id) => {
          const a = agentById(ANGLE_AGENTS[id]);
          return `<label class="angle"><input type="checkbox" name="angle" value="${id}" ${DEPTH_ANGLES.standard.includes(id) ? 'checked' : ''} />${a ? `<img src="${portraitOf(a)}" alt="" />` : '<span></span>'}<span>${esc(t(`research.angle.${id}`))}<small>${esc(a?.name || '')}</small></span></label>`;
        }).join('')}</div>
      </div>
      ${features.accounts ? `<label for="rx-brain">${esc(t('compose.brain'))}</label><select id="rx-brain" name="brain">${brainOptions()}</select>` : ''}
      <div class="row" style="margin-top:8px"><span class="note" style="margin:0">${esc(t('research.note'))}</span><button class="primary" type="submit">🔬 ${esc(t('research.start'))}</button></div>
    </form>
    <h3>${esc(t('research.projects'))}</h3>
    <div id="rx-list" class="stack"><p class="empty">${esc(t('local.checking'))}</p></div>`;
  const form = $('#research-form');
  form.addEventListener('change', (e) => {
    if (e.target.name !== 'depth') return;
    const depth = e.target.value;
    $('#rx-angles').hidden = depth === 'quick';
    for (const box of form.querySelectorAll('[name=angle]')) box.checked = DEPTH_ANGLES[depth].includes(box.value);
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const depth = form.depth.value;
    const angles = [...form.querySelectorAll('[name=angle]:checked')].map((x) => x.value);
    if (depth !== 'quick' && !angles.length) return toast(t('research.noAngles'));
    try {
      const res = await api('/api/research', { method: 'POST', body: { question: form.question.value, depth, angles, brain: form.brain?.value || '' } });
      for (const task of [res.report, ...res.parts]) state.tasks.set(task.id, task);
      toast(res.parts.length ? t('research.started', { n: res.parts.length }) : t('research.startedOne', { name: agentById(res.report.agentId)?.name || '' }));
      play('assign');
      askNotificationPermission();
      form.question.value = '';
      doneTyping();
      loadResearch();
    } catch (err) {
      toast(t(err.message));
    }
  });
  loadResearch();
}

let researchAt = 0;
let researchTimer = null;
// Task changes while the Research Lab is open: its projects are loaded again
// (at most every two seconds).
function researchChanged() {
  if (researchAt === dataVersion) return;
  researchAt = dataVersion;
  clearTimeout(researchTimer);
  researchTimer = setTimeout(() => state.view.name === 'research' && loadResearch(), 1500);
}

async function loadResearch() {
  try {
    state.research = await api('/api/research');
  } catch (err) {
    setHtml($('#rx-list'), `<p class="note">${esc(t(err.message))}</p>`);
    return;
  }
  renderResearchList();
}

function renderResearchList() {
  const box = $('#rx-list');
  if (!box) return;
  const list = state.research || [];
  setHtml(box, list.length ? list.map((r) => {
    const running = r.status === 'running' || r.parts.some((p) => p.status === 'running' || p.status === 'queued') || r.status === 'queued';
    const done = r.status === 'done';
    const partsDone = r.parts.filter((p) => p.status === 'done').length;
    return `<div class="rx-card${done ? ' done' : running ? ' running' : ''}">
      <div class="rx-head"><b>${esc(r.digest?.title && done ? r.digest.title : r.question)}</b>${taskBadge({ status: r.status })}</div>
      <div class="rc-head"><span class="badge">${esc(t(`research.depth.${r.depth}`))}</span>${r.parts.length ? `<span>${esc(t('research.anglesDone', { n: partsDone, of: r.parts.length }))}</span>` : ''}<span>🔗 ${esc(t('research.sources', { n: r.sources.length }))}</span><span class="spacer"></span><time>${esc(relTime(r.createdAt))}</time></div>
      ${done && r.digest?.summary ? `<p class="rc-summary">${esc(r.digest.summary)}</p>` : ''}
      ${r.parts.length ? `<div class="rx-angles">${r.parts.map((p) => {
        const a = agentById(p.agentId);
        return `<button type="button" class="rx-angle" data-task="${esc(p.id)}">${a ? `<img src="${portraitOf(a)}" alt="" />` : '<span></span>'}<span>${esc(t(`research.angle.${p.angle}`))} · <b>${esc(a?.name || p.agentId)}</b></span>${taskBadge({ status: p.status })}</button>`;
      }).join('')}</div>` : ''}
      ${!done && r.searches.length ? `<div class="rx-searches">${r.searches.slice(0, 6).map((q) => `<span>🔎 ${esc(q.query.slice(0, 60))}</span>`).join('')}</div>` : ''}
      <div class="rx-actions">${done || r.status === 'failed' ? `<button class="${done ? 'primary' : ''}" data-task="${esc(r.id)}">📖 ${esc(t(done ? 'research.openReport' : 'research.openTask'))}</button>` : `<button data-task="${esc(r.id)}">📜 ${esc(t('research.openTask'))}</button>`}</div>
    </div>`;
  }).join('') : `<p class="empty">${esc(t('research.none'))}</p>`);
}

// ---------- training ----------

function openTraining() {
  if (!features.training) return;
  openView('training');
}

async function loadTraining({ render = true } = {}) {
  try {
    state.training = await api('/api/training');
  } catch (err) {
    setHtml($('#train-list'), `<p class="note">${esc(t(err.message))}</p>`);
    return;
  }
  if (!render) return;
  if (state.view.name === 'training') renderTrainingList();
  if (state.view.name === 'agent' && state.view.tab === 'skills') renderSkills(agentById(state.view.id));
}

function renderTraining() {
  const s = state.training?.settings || state.settings.training || { on: true, perDay: 1 };
  panel.innerHTML = `${viewHead('🎓', t('training.title'), t('training.hint'), 'training')}
    <form id="train-settings" class="box">
      <label class="ability" style="margin:0"><input type="checkbox" name="on" ${s.on ? 'checked' : ''} /><span>${esc(t('training.on'))}<small>${esc(t('training.onHint'))}</small></span></label>
      <div class="row" style="margin-top:8px;flex-wrap:wrap">
        <div style="flex:1 1 150px"><label for="train-per-day" style="margin-top:0">${esc(t('training.perDay'))}</label><select id="train-per-day" name="perDay">${[1, 2, 3, 4, 5].map((n) => `<option value="${n}" ${Number(s.perDay) === n ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
      </div>
    </form>
    <div class="row" style="margin-top:10px"><span class="note" style="margin:0">${esc(t('training.allHint'))}</span><button class="primary" data-action="train-all">🏋️ ${esc(t('training.all'))}</button></div>
    <p id="train-next" class="note train-next"></p>
    <div id="growth-box" style="margin-top:12px"><p class="empty">${esc(t('local.checking'))}</p></div>
    <h3>${esc(t('training.agents'))}</h3>
    <div id="train-list" class="train-grid"><p class="empty">${esc(t('local.checking'))}</p></div>`;
  $('#train-settings').addEventListener('change', async (e) => {
    const f = e.currentTarget;
    try {
      state.settings = await api('/api/settings', { method: 'PUT', body: { training: { on: f.on.checked, perDay: Number(f.perDay.value) } } });
      toast(t('settings.saved'));
      loadTraining();
    } catch (err) {
      toast(t(err.message));
    }
  });
  if (state.training) renderTrainingList();
  loadTraining();
  // the switches of the self-improvement
  $('#growth-box').addEventListener('change', async (e) => {
    const f = e.target.closest('#growth-settings');
    if (!f) return;
    try {
      state.settings = await api('/api/settings', { method: 'PUT', body: { improve: Object.fromEntries(['speed', 'reviews', 'playbooks', 'exams', 'tune'].map((k) => [k, f[k].checked])) } });
      toast(t('settings.saved'));
    } catch (err) {
      toast(t(err.message));
    }
  });
  if (state.growth) renderGrowth();
  loadGrowth();
}

// Why an agent isn't training now, in words.
function trainState(me) {
  const going = state.training?.going?.find((g) => g.agentId === me.id);
  if (going) return `<span class="badge violet">🎓 ${esc(t(going.status === 'running' ? 'training.now' : 'training.queued'))}</span>`;
  if (me.problem === 'off') return `<span class="badge">${esc(t('training.problem.off'))}</span>`;
  if (me.problem) return `<span class="badge${me.problem === 'doneToday' ? ' ok' : ' warn'}">${esc(t(`training.problem.${me.problem}`))}</span>`;
  return `<span class="badge">${esc(t('training.ready'))}</span>`;
}

// Who trains next by itself, and when; or why nobody does.
function trainNextText() {
  const n = state.training?.next;
  if (!n) return '';
  if (n.agentId) {
    const name = agentById(n.agentId)?.name || n.agentId;
    const min = Math.ceil(n.inMs / 60_000);
    return `⏭️ ${t(min <= 0 ? 'training.next.now' : 'training.next.in', { name, min })}`;
  }
  return `⏸️ ${t(`training.next.${n.why}`, { min: state.training.idleMinutes || 20 })}`;
}

function trainCard(a, me, { full = false } = {}) {
  const last = me.history?.[0];
  const going = state.training?.going?.some((g) => g.agentId === me.id);
  const failed = me.failed && !going ? `<div class="tc-last tc-failed">⚠️ ${esc(t('training.failed', { error: t(me.failed.error || 'err.unknown') }))} · ${esc(relTime(me.failed.at))}${me.failed.taskId && state.tasks.has(me.failed.taskId) ? ` · <button class="link" data-task="${esc(me.failed.taskId)}">${esc(t('results.open'))}</button>` : ''}</div>` : '';
  return `<div class="train-card${going ? ' going' : ''}" style="--hue:${esc(a.color)}">
    <div class="tc-head">${avatar(a)}<div style="min-width:0"><b>${esc(a.name)}</b><small>${esc(modelName(me.model || '') || t('training.local'))} · ${esc(t('training.today', { n: me.trainedToday }))}</small></div>${trainState(me)}</div>
    <div class="skills">${me.skills.map((sk) => `<div class="skill"><b>${esc(t(`skill.${sk.id}`))}</b><span class="lvl">${esc(t('level.short', { n: sk.level }))}</span><div class="skill-bar" title="${esc(t('training.xp', { xp: sk.xp }))}"><span style="width:${Math.max(2, sk.pct)}%"></span></div></div>`).join('')}</div>
    ${failed}
    ${last ? `<div class="tc-last">🏋️ <b>${esc(last.title || t(`skill.${last.skill}`))}</b> · ${esc(relTime(last.at))}${last.taskId && state.tasks.has(last.taskId) ? ` · <button class="link" data-task="${esc(last.taskId)}">${esc(t('results.open'))}</button>` : ''}</div>` : `<div class="tc-last">${esc(t('training.never'))}</div>`}
    ${me.lessons?.length ? (full ? `<h3 style="margin:6px 0 2px">${esc(t('training.lessons'))}</h3><ul class="lessons">${me.lessons.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : `<details class="more"><summary>${esc(t('training.lessonsN', { n: me.lessons.length }))}</summary><ul class="lessons" style="margin-top:6px">${me.lessons.slice(0, 6).map((l) => `<li>${esc(l)}</li>`).join('')}</ul></details>`) : ''}
    ${full && me.history?.length > 1 ? `<h3 style="margin:6px 0 2px">${esc(t('training.history'))}</h3><div class="journal">${me.history.slice(0, 10).map((h) => `<button type="button" class="jr" ${h.taskId ? `data-task="${esc(h.taskId)}"` : ''}><time>${esc(fmtDate(h.at, { day: 'numeric', month: 'short' }))}</time><span class="jr-icon">🎓</span><span class="jr-text">${esc(h.title || '')}<small>${esc(t(`skill.${h.skill}`))}</small></span></button>`).join('')}</div>` : ''}
    <div class="row"><span></span><button data-action="train-now" data-agent-id="${a.id}" ${going || me.cant ? 'disabled' : ''} ${me.cant ? `title="${esc(t(`training.problem.${me.cant}`))}"` : ''}>🏋️ ${esc(t('training.trainNow'))}</button></div>
  </div>`;
}

function renderTrainingList() {
  const box = $('#train-list');
  if (!box || !state.training) return;
  const next = $('#train-next');
  if (next) next.textContent = trainNextText();
  setHtml(box, state.training.agents.map((me) => {
    const a = agentById(me.id);
    return a ? trainCard(a, me) : '';
  }).join(''));
}

async function trainNow(id) {
  try {
    const res = await api(`/api/training/${id}`, { method: 'POST', body: {} });
    toast(t(res.started.length ? 'training.started' : 'training.nobody', { n: res.started.length, name: agentById(id)?.name || '' }));
    if (res.started.length) play('assign');
    loadTraining();
  } catch (err) {
    toast(t(err.message, { name: agentById(id)?.name || '' }));
  }
}

// ---------- getting better: reviews, the exam, tuning, playbooks ----------

state.growth = null; // GET /api/growth

let growthTimer = null;
async function loadGrowth() {
  try {
    state.growth = await api('/api/growth');
  } catch (err) {
    setHtml($('#growth-box'), `<p class="note">${esc(t(err.message))}</p>`);
    return;
  }
  renderGrowth();
  if (state.view.name === 'agent' && state.view.tab === 'skills') renderAgentGrowth(state.view.id);
}
// a 'growth' event: the page follows (at most twice a second)
function growthChanged(data) {
  if (data?.exam) toast(`🎓 <b>${esc(t('growth.examDone', { model: modelName(data.exam.model), score: data.exam.score, of: data.exam.of }))}</b>`, { gold: data.exam.score === data.exam.of, html: true });
  if (data?.playbook && data.rules?.length) toast(t('growth.playbookDone', { name: agentById(data.playbook)?.name || data.playbook }));
  if (data?.speed) {
    const s = data.speed;
    const faster = s.from?.tps && s.tps > s.from.tps * 1.05;
    toast(`⚡ <b>${esc(faster ? t('speed.doneFaster', { model: modelName(s.model), from: s.from.tps, to: s.tps }) : t('speed.done', { model: modelName(s.model), tps: s.tps }))}</b>`, { gold: faster, html: true });
  }
  if (data?.advice?.best) toast(`🧭 <b>${esc(t('advice.done', { model: modelName(data.advice.best) }))}</b>`, { gold: true, html: true });
  if (data?.adviceError) toast(`⚠️ ${esc(t(data.adviceError.error))}`, { html: true });
  if (data?.speedFailed) toast(`⚠️ ${esc(t(data.speedFailed.error))}${data.speedFailed.detail ? ` (${esc(data.speedFailed.detail.slice(0, 120))})` : ''}`, { html: true });
  if ('running' in (data || {})) {
    const was = state.improving?.kind;
    state.improving = data.running;
    // the banner of the speed tuning comes and goes
    if ((was === 'speed') !== (data.running?.kind === 'speed')) renderTop();
  }
  if (state.growth && 'running' in (data || {})) state.growth.running = data.running;
  clearTimeout(growthTimer);
  growthTimer = setTimeout(() => {
    if (state.view.name === 'training' || (state.view.name === 'agent' && state.view.tab === 'skills')) loadGrowth();
  }, 500);
  renderGrowth();
}

// A small line chart of scores over the weeks (null: no reviews that week).
function sparkline(values, max = 10) {
  const pts = values.map((v, i) => (v == null ? null : [i * 14 + 2, 30 - (v / max) * 26])).filter(Boolean);
  if (!pts.length) return '<span class="spark empty">–</span>';
  return `<svg class="spark" viewBox="0 0 102 32" width="102" height="32" aria-hidden="true">
    <polyline points="${pts.map((p) => p.join(',')).join(' ')}" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />
    ${pts.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="2.4" fill="currentColor" />`).join('')}
  </svg>`;
}

// "Best AI for this PC": Brain 1 or the local AI picks the model (server/advisor.js).
const PROVIDER_NAMES = { claude: 'Claude', gemini: 'Gemini', local: '' };
function adviceWho(by, advisor) {
  return by === 'local' ? t('advice.byLocal', { model: modelName(advisor) }) : `${PROVIDER_NAMES[by] || 'Brain 1'}${advisor ? ` (${advisor})` : ''}`;
}
function adviceModelHtml(m, { best = false } = {}) {
  const fit = m.fit === 'yes' ? `<span class="badge ok">${esc(t('advice.fits'))}</span>` : m.fit === 'tight' ? `<span class="badge warn">${esc(t('advice.tight'))}</span>` : m.fit === 'no' ? `<span class="badge bad">${esc(t('advice.tooBig', { ram: m.ramGB }))}</span>` : '';
  const here = m.installed ? `<span class="badge">${esc(t('advice.here'))}</span>` : `<span class="badge">${esc(t('advice.download', { size: m.sizeGB }))}</span>`;
  const tools = m.tools === false ? `<span class="badge bad">${esc(t('advice.noTools'))}</span>` : '';
  const action = m.team
    ? `<span class="badge ok">✅ ${esc(t('advice.inUse'))}</span>`
    : m.fit === 'no' || m.tools === false
      ? '' // (a model this PC can't run, or one that can't use tools: not one click away)
      : `<button type="button" class="${best ? 'primary' : ''}" data-growth="advice-use" data-model="${esc(m.model)}">${esc(m.installed ? t('advice.use') : t('advice.downloadUse', { size: m.sizeGB }))}</button>`;
  return `<div class="adv-model${best ? ' best' : ''}">
    <div class="adv-name"><b>${best ? '⭐ ' : ''}${esc(modelName(m.model))}</b>${fit}${here}${tools}</div>
    ${m.why || m.when ? `<p>${esc(m.why || m.when)}</p>` : ''}
    ${action ? `<div class="row adv-do">${action}</div>` : ''}
  </div>`;
}
function adviceBox(g) {
  const a = g.advice;
  if (!a) return '';
  const last = a.last;
  const coachWho = PROVIDER_NAMES[a.coach.provider] || 'Brain 1';
  const running = a.running ? `<div class="gx-running">⏳ ${esc(t(a.running.by === 'local' ? 'advice.runningLocal' : 'advice.runningCoach', { who: coachWho, model: modelName(a.local.model) }))}</div>` : '';
  const err = a.error && !a.running && (!last || a.error.at > last.at) ? `<p class="note bad">⚠️ ${esc(t(a.error.error))}${a.error.detail ? ` (${esc(a.error.detail)})` : ''}</p>` : '';
  const pc = last?.pc ? (last.pc.gpu && last.pc.vramGB ? t('advice.pc', { ram: last.pc.ramGB ?? '?', gpu: last.pc.gpu, vram: last.pc.vramGB }) : t('advice.pcNoGpu', { ram: last.pc.ramGB ?? '?', gpu: last.pc.gpu || t('advice.noGpu') })) : '';
  const answer = last ? `<div class="adv-answer">
      <small class="note">${esc(t('advice.from', { who: adviceWho(last.by, last.advisor), when: relTime(last.at) }))}${pc ? ` · ${esc(pc)}` : ''}</small>
      ${last.summary ? `<p class="adv-summary">${esc(last.summary)}</p>` : ''}
      ${last.best ? adviceModelHtml(last.best, { best: true }) : `<p class="note">${esc(t('advice.noPick'))}</p>`}
      ${last.unknown ? `<p class="note">${esc(t('advice.unknown', { name: last.unknown }))}</p>` : ''}
      ${last.alternatives?.length ? `<h4>${esc(t('advice.alternatives'))}</h4>${last.alternatives.map((m) => adviceModelHtml(m)).join('')}` : ''}
      ${last.tips?.length ? `<h4>${esc(t('advice.tips'))}</h4><ul class="adv-tips">${last.tips.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
      ${last.numbers ? `<small class="note">${esc(t('advice.numbers', { model: modelName(last.numbers) }))}</small>` : ''}
    </div>` : `<p class="note" style="margin:0">${esc(t('advice.none'))}</p>`;
  const ask = (by, label, problem) => `<div class="adv-ask"><button type="button" ${by === 'coach' ? 'class="primary"' : ''} data-growth="advice-${by}" ${problem || a.running ? 'disabled' : ''}>${label}</button>${problem ? `<small>${esc(t(problem))}${by === 'coach' ? ` <button type="button" class="link" data-growth="coach">${esc(t('advice.connect'))}</button>` : ''}</small>` : ''}</div>`;
  return `<div class="box growth advice">
    <div class="gx-top"><div><b>🧭 ${esc(t('advice.title'))}</b><small>${esc(t('advice.hint'))}</small></div></div>
    <div class="row adv-asks">
      ${ask('coach', `🧠 ${esc(t('advice.askCoach', { who: coachWho }))}`, a.coach.problem)}
      ${ask('local', `🖥️ ${esc(t('advice.askLocal', { model: modelName(a.local.model) || '–' }))}`, a.local.problem)}
    </div>
    ${running}${err}${answer}
    <small class="note">🔒 ${esc(t('advice.privacy'))}</small>
  </div>`;
}

function renderGrowth() {
  const box = $('#growth-box');
  const g = state.growth;
  if (!box || !g) return;
  const run = g.running;
  const e = g.exams.find((x) => x.model === g.model) || g.exams[0];
  const prev = e ? g.exams.find((x) => x !== e && x.model === e.model) : null;
  const tuned = e && g.tuning[e.model];
  const busy = (kind) => run?.kind === kind;
  const exam = e ? `<div class="gx-exam">
      <div class="gx-score"><b>${e.score}<small>/${e.of}</small></b><span>${esc(t('growth.examOf', { model: modelName(e.model) }))}</span>${prev ? `<span class="${e.score > prev.score ? 'up' : e.score < prev.score ? 'down' : ''}">${esc(t('growth.lastTime', { score: prev.score, of: prev.of }))}</span>` : ''}</div>
      <div class="gx-questions">${e.results.map((r) => `<span class="gq ${r.ok ? 'ok' : 'no'}" title="${esc(r.ok ? '' : (r.error || r.answer || '').slice(0, 160))}">${r.ok ? '✅' : '❌'} ${esc(t(`growth.q.${r.id}`))}</span>`).join('')}</div>
      <small class="note">${esc([relTime(e.at), tuned ? (tuned.temperature === null || tuned.temperature === undefined ? t('growth.tunedOwn') : t('growth.tuned', { temperature: tuned.temperature })) : '', e.ms ? t('growth.perAnswer', { sec: (e.ms / 1000).toFixed(1) }) : ''].filter(Boolean).join(' · '))}</small>
    </div>` : `<p class="note" style="margin:0">${esc(t('growth.noExam'))}</p>`;
  const progress = run && run.kind !== 'speed' ? `<div class="gx-running">⏳ ${esc(run.kind === 'exam' ? t('growth.examRunning', { step: run.step || 0, of: run.of || 0, model: modelName(run.model) }) : run.kind === 'review' ? t('growth.reviewing', { name: agentById(run.agentId)?.name || '' }) : t('growth.writingPlaybook', { name: agentById(run.agentId)?.name || '' }))}${run.kind === 'exam' && run.of ? `<span class="meter wide"><span style="width:${Math.round(((run.step || 0) / run.of) * 100)}%"></span></span>` : ''}</div>` : '';
  const rows = g.agents.map((x) => {
    const a = agentById(x.id);
    if (!a) return '';
    const trend = x.trend > 0 ? `<span class="up">▲ ${x.trend}</span>` : x.trend < 0 ? `<span class="down">▼ ${Math.abs(x.trend)}</span>` : '';
    const latest = x.latest[0];
    return `<div class="gx-agent" style="--hue:${esc(a.color)}">
      <img src="${portraitOf(a)}" alt="" />
      <div style="min-width:0"><b>${esc(a.name)}</b><small>${x.reviews ? esc(t('growth.reviews', { n: x.reviews })) : esc(t('growth.noReviews'))}${x.playbook.length ? ` · 📘 ${esc(t('growth.rules', { n: x.playbook.length }))}` : ''}</small>
        ${latest?.lesson ? `<small class="gx-lesson">💡 ${esc(latest.lesson)}</small>` : ''}</div>
      <div class="gx-num">${x.reviews ? `<b>${x.score}</b>${trend}` : '–'}</div>
      <div class="gx-spark">${sparkline(x.weeks)}</div>
      <button type="button" class="ghost icon" data-growth="playbook" data-agent-id="${a.id}" title="${esc(t('growth.writePlaybook'))}" ${run ? 'disabled' : ''}>📘</button>
    </div>`;
  }).join('');
  const on = g.settings || {};
  setHtml(box, `${brainsBox(g)}${adviceBox(g)}${ownBox(g)}${speedBox(g)}<div class="box growth">
    <div class="gx-top"><div><b>📈 ${esc(t('growth.title'))}</b><small>${esc(t('growth.hint'))}</small></div>
      <div class="gx-team"><b>${g.team.reviews ? g.team.score : '–'}</b><small>${esc(t('growth.teamScore', { n: g.team.reviews }))}</small></div></div>
    ${progress}
    ${exam}
    <div class="row gx-actions">
      <button type="button" class="primary" data-growth="exam" ${run || !g.model ? 'disabled' : ''}>🎓 ${esc(busy('exam') ? t('growth.examBusy') : t('growth.runExam'))}</button>
      <button type="button" data-growth="tune" ${run || !g.model ? 'disabled' : ''} title="${esc(t('growth.tuneHint'))}">🎛️ ${esc(t('growth.tune'))}</button>
      <button type="button" data-growth="review" ${run ? 'disabled' : ''}>🔍 ${esc(t('growth.reviewNow'))}</button>
    </div>
    <h4>${esc(t('growth.agents'))}</h4>
    <div class="gx-agents">${rows}</div>
    <details class="more"><summary>${esc(t('growth.settings'))}</summary>
      <form id="growth-settings" class="gx-settings">
        ${['speed', 'reviews', 'playbooks', 'exams', 'tune'].map((k) => `<label class="ability"><input type="checkbox" name="${k}" ${on[k] !== false ? 'checked' : ''} /><span>${esc(t(`growth.on.${k}`))}<small>${esc(t(`growth.on.${k}.hint`))}</small></span></label>`).join('')}
      </form>
    </details>
  </div>`);
}

// Flash attention as the tuning measured it (off and on: how fast each read the prompt)
function flashFact(p, sp) {
  const f = p.flashTried;
  if (!f) return '';
  if (p.flashError) return t('speed.flashFailed');
  const on = sp.flash !== false;
  return t(on ? 'speed.flashOn' : 'speed.flashOff', { on: f.on?.promptTps || 0, off: f.off?.promptTps || 0 });
}

// The speed of the team's model on this PC, and the tuning that keeps it fast
// (server/speed.js): what it is now, what it was, how it changed over the days.
function speedBox(g) {
  const sp = g.speed;
  if (!sp || !sp.can) return '';
  const run = g.running?.kind === 'speed' ? g.running : null;
  const p = sp.profile && !sp.profile.provisional && sp.profile.tps ? sp.profile : null;
  const from = sp.history?.[0]?.from || p?.before || null;
  const gain = p && from?.tps && p.tps > from.tps * 1.05 ? Math.round((p.tps / from.tps - 1) * 100) : 0;
  const where = (pct) => (pct === null || pct === undefined ? '' : pct >= 99 ? t('speed.onGpu') : pct > 0 ? t('speed.partGpu', { pct }) : t('speed.onCpu'));
  const k = (n) => `${Math.round(n / 1024)}K`;
  const progress = run ? `<div class="gx-running">⏱️ ${esc(
    run.step === 'context' ? t('speed.step.context', { ctx: k(run.ctx), n: run.n || 1, of: run.of || 1 })
      : run.step === 'threads' ? t('speed.step.threads', { threads: run.threads })
        : run.step === 'server' ? t('speed.step.server')
          : run.step === 'lanes' ? t('speed.step.lanes')
          : run.step === 'flash' ? t('speed.step.flash', { mode: t(`speed.flash.${run.flash === 'off' ? 'off' : 'on'}`), n: run.n || 1, of: run.of || 2 })
          : run.step === 'batch' ? t('speed.step.batch', { size: run.batch, n: run.n || 1, of: run.of || 1 })
          : run.step === 'load' ? t('speed.step.load', { model: modelName(run.model) })
            : t('speed.step.start', { model: modelName(run.model) }))}${run.tps ? ` · ${esc(t('speed.tps', { tps: run.tps }))}` : ''}${run.promptTps ? ` · ${esc(t('speed.promptTps', { tps: run.promptTps }))}` : ''}<small>${esc(t('speed.wait'))}</small></div>` : '';
  // the model's real speed in the agents' work, day by day
  const days = (sp.days || []).slice(-14);
  const top = Math.max(1, p?.tps || 0, ...days.map((d) => d.tps || 0));
  const chart = days.some((d) => d.tps) ? `<div class="sp-chart" role="img" aria-label="${esc(t('speed.chart'))}">${days.map((d) => `<span class="sp-bar${d.tps ? '' : ' none'}" title="${esc(d.tps ? t('speed.day', { date: fmtDate(new Date(`${d.date}T12:00:00`).getTime(), { day: 'numeric', month: 'short' }), tps: d.tps, n: d.answers }) : fmtDate(new Date(`${d.date}T12:00:00`).getTime(), { day: 'numeric', month: 'short' }))}"><i style="height:${d.tps ? Math.max(6, Math.round((d.tps / top) * 100)) : 2}%"></i></span>`).join('')}</div><small class="note sp-chart-note">${esc(t('speed.chart'))}</small>` : '';
  const facts = p ? [
    t('speed.reads', { ctx: p.ctx.toLocaleString() }) + (p.ctx < sp.context ? ` (${t('speed.readsLess', { wanted: sp.context.toLocaleString() })})` : ''),
    where(p.gpuPct),
    p.threads ? t('speed.threads', { n: p.threads }) : '',
    p.kv ? t('speed.kv') : '',
    p.lanes === 1 || (p.parallel === 1 && sp.ours) ? t('speed.oneAtOnce') : p.lanes > 1 && p.lanesTried ? t('speed.lanes', { n: p.lanes }) : '',
    flashFact(p, sp),
    p.batch ? (p.batch.ok ? t('speed.batchOn', { size: p.batch.size }) : t('speed.batchOff', { size: p.batch.size })) : '',
  ].filter(Boolean) : [];
  const think = sp.thinking ? `<p class="note sp-think">💭 ${esc(t(`speed.think.${sp.thinking.helps}`, { score: sp.thinking.score, of: sp.thinking.of, x: sp.thinking.plainMs ? (sp.thinking.ms / sp.thinking.plainMs).toFixed(1) : '?' }))} ${esc(t(`speed.effort.${sp.effort || 'auto'}`))}</p>` : '';
  const fitted = sp.profile?.provisional ? `<p class="note">⚠️ ${esc(t('speed.fitted', { ctx: sp.profile.ctx.toLocaleString(), from: (sp.profile.fittedFrom || sp.context).toLocaleString() }))}</p>` : '';
  return `<div class="box growth speedbox${p ? '' : ' untuned'}">
    <div class="gx-top"><div><b>⚡ ${esc(t('speed.title', { model: modelName(g.model) }))}</b><small>${esc(t('speed.hint'))}</small></div>
      <div class="gx-team"><b>${p ? p.tps : sp.recent || '–'}</b><small>${esc(t('speed.unit'))}</small></div></div>
    ${progress}
    ${p ? `<div class="sp-facts">${facts.map((x) => `<span>${esc(x)}</span>`).join('')}</div>
      ${gain ? `<p class="sp-gain up">▲ ${esc(t('speed.gain', { pct: gain, from: from.tps, to: p.tps }))}${from.gpuPct !== null && from.gpuPct < 99 && p.gpuPct >= 99 ? ` ${esc(t('speed.gainGpu', { pct: from.gpuPct }))}` : ''}</p>` : from && !from.ok && from.error ? `<p class="sp-gain up">▲ ${esc(t('speed.gainFit'))}</p>` : `<p class="note">${esc(t('speed.best'))}</p>`}
      <small class="note">${esc(t('speed.tunedAt', { time: relTime(p.at) }))} · ${esc(t('speed.again'))}</small>`
    : `${fitted}<p class="note">${esc(sp.ready ? t('speed.notYet') : t('speed.notReady'))}</p>`}
    ${chart}
    ${think}
    ${!sp.ours && p && p.gpuPct !== null && p.gpuPct > 0 && p.gpuPct < 99 ? `<p class="note">💡 ${esc(t('speed.oursTip'))}</p>` : ''}
    ${p && sp.keepAlive !== 'forever' && sp.keepAlive !== '2h' && p.loadMs >= 4000 ? `<p class="note sp-keep">💡 ${esc(t('speed.keepTip', { sec: Math.round(p.loadMs / 1000), keep: t(`speed.keep.${sp.keepAlive}`) }))} <button type="button" class="link" data-growth="keep">${esc(t('speed.keepDo'))}</button></p>` : ''}
    <div class="row gx-actions"><button type="button" class="primary" data-growth="speed" ${g.running || !sp.ready ? 'disabled' : ''}>⏱️ ${esc(run ? t('speed.busy') : t('speed.tune'))}</button></div>
  </div>`;
}

async function growthClick(target) {
  const what = target.dataset.growth;
  if (what === 'coach') return openCoach();
  if (what.startsWith('own-')) return ownAction(what, target);
  try {
    if (what === 'advice-coach' || what === 'advice-local') {
      await api('/api/growth/advice', { method: 'POST', body: { by: what === 'advice-local' ? 'local' : 'coach' } });
      toast(t(what === 'advice-local' ? 'advice.startedLocal' : 'advice.startedCoach'));
      return loadGrowth();
    }
    if (what === 'advice-use') {
      state.host = await api('/api/host/use', { method: 'POST', body: { model: target.dataset.model } });
      toast(t('advice.using', { model: modelName(target.dataset.model) }), { gold: true });
      renderTop();
      return loadGrowth();
    }
    if (what === 'checkup') {
      await api('/api/coach/checkup', { method: 'POST', body: {} });
      toast(t('brains.checkupStarted'));
      return;
    }
    if (what === 'note-del') {
      state.coach = await api(`/api/coach/notes?n=${Number(target.dataset.n)}`, { method: 'DELETE' });
      if (state.growth) state.growth.coach = { ...state.coach };
      return renderGrowth();
    }
    if (what === 'exam' || what === 'tune') await api('/api/growth/exam', { method: 'POST', body: { tune: what === 'tune' } });
    if (what === 'speed') await api('/api/growth/speed', { method: 'POST', body: {} });
    if (what === 'keep') {
      state.settings = await api('/api/settings', { method: 'PUT', body: { localKeepAlive: 'forever' } });
      toast(t('speed.keepDone'), { gold: true });
      return loadGrowth();
    }
    if (what === 'review') await api('/api/growth/review', { method: 'POST', body: {} });
    if (what === 'playbook') await api(`/api/growth/playbook/${target.dataset.agentId}`, { method: 'POST', body: {} });
    toast(t(`growth.started.${what}`));
    loadGrowth();
  } catch (err) {
    toast(t(err.message));
  }
}

// The agent's own page (Skills tab): its playbook and its latest reviews.
function renderAgentGrowth(agentId) {
  const box = $('#agent-growth');
  const x = state.growth?.agents.find((a) => a.id === agentId);
  if (!box || !x) return;
  setHtml(box, `<div class="box growth">
    <div class="gx-top"><div><b>📈 ${esc(t('growth.title'))}</b><small>${esc(x.reviews ? t('growth.agentScore', { score: x.score, n: x.reviews }) : t('growth.noReviews'))}</small></div><div class="gx-spark">${sparkline(x.weeks)}</div></div>
    <h4>📘 ${esc(t('growth.playbook'))}</h4>
    ${x.playbook.length ? `<ol class="playbook">${x.playbook.map((r) => `<li>${esc(r)}</li>`).join('')}</ol>` : `<p class="note" style="margin:0">${esc(t('growth.noPlaybook'))}</p>`}
    ${x.latest.length ? `<h4>🔍 ${esc(t('growth.latest'))}</h4><div class="gx-reviews">${x.latest.map((r) => `<button type="button" class="gx-review" data-task="${esc(r.taskId)}"><b class="sc s${Math.round(r.score / 2.5)}">${r.score}</b><span><b>${esc(r.title)}</b>${r.better ? `<small>➕ ${esc(r.better)}</small>` : ''}${r.lesson ? `<small>💡 ${esc(r.lesson)}</small>` : ''}</span><time>${esc(relTime(r.at))}</time></button>`).join('')}</div>` : ''}
  </div>`);
}

// ---------- our own AI (server/own) ----------
//
// A small language model written for Agent HQ from scratch, which learns on
// this PC from the team's work. The Training page shows what it is, how much
// it has learned, what it writes now, and the jobs it has earned.

state.own = null; // the server's view of it (GET /api/own; also in state.growth.own)
const OWN_ICON = { plan: '⚡', ready: '🏁', lane: '🛣️' };
const LEARN_MINUTES = [0, 15, 60, 240, 1440];
const WEB_PER_DAY = [0, 10, 20, 50];
const hostOf = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
};

// What it reads on the web: the pages the agents read, pages and topics you give it, what it looks up itself.
function ownWebBox(v) {
  const w = v.web;
  if (!w) return '';
  const today = w.today.team + w.today.self + w.today.you;
  const latest = w.latest.length ? `<ul class="own-pages">${w.latest.map((p) => `<li><span class="badge">${esc(t(`own.web.from.${p.from}`))}</span> <a href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">${esc(p.title || hostOf(p.url))}</a> <small>${esc(hostOf(p.url))} · ${esc(relTime(p.at))}</small></li>`).join('')}</ul>` : '';
  return `<h4>🌐 ${esc(t('own.web.title'))}</h4>
    <div class="own-web">
      <p class="note">${esc(w.offline ? t('own.web.offline') : !w.on ? t('own.web.off') : t('own.web.read', { n: w.pages, today }))}${w.on && !w.offline && w.last ? ` ${esc(t('own.web.last', { topic: w.last.topic, n: w.last.pages, time: relTime(w.last.at) }))}` : ''}</p>
      ${latest}
      <form class="row own-read" data-own-read>
        <input type="text" name="what" maxlength="300" placeholder="${esc(t('own.web.ph'))}" aria-label="${esc(t('own.web.ph'))}" ${w.offline ? 'disabled' : ''} />
        <button type="submit" ${w.offline ? 'disabled' : ''}>📖 ${esc(t('own.web.readIt'))}</button>
      </form>
      <div class="row own-web-set">
        <label class="own-check"><input type="checkbox" data-own="web" ${w.on ? 'checked' : ''} /> ${esc(t('own.web.on'))}</label>
        <label class="own-minutes">${esc(t('own.web.perDay'))} <select data-own="webPerDay" ${w.on ? '' : 'disabled'}>${WEB_PER_DAY.map((n) => `<option value="${n}" ${n === w.perDay ? 'selected' : ''}>${esc(t(`own.web.perDay.${n}`))}</option>`).join('')}</select></label>
      </div>
      <small class="note">${esc(t('own.web.hint'))}</small>
    </div>`;
}
const bigNumber = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 10_000 ? `${Math.round(n / 1000)}K` : Number(n || 0).toLocaleString());
// a time saved, in words: "9 s", "4 min", "2 h"
const savedTime = (ms) => (ms < 60_000 ? t('own.sec', { n: Math.round(ms / 1000) }) : ms < 3600_000 ? t('own.min', { n: Math.round(ms / 60_000) }) : t('own.hours', { n: (ms / 3600_000).toFixed(1) }));

function ownEvent(data) {
  if (data?.view) {
    state.own = data.view;
    if (state.growth) state.growth.own = data.view;
  }
  if (data?.change === 'took') {
    toast(`🌱 <b>${esc(t('own.took', { job: t(`own.job.${data.job}`) }))}</b>`, { gold: true, html: true });
    play('achievement');
  }
  if (data?.change === 'back') toast(`🌱 ${esc(t('own.gaveBack', { job: t(`own.job.${data.job}`) }))}`, { html: true });
  if (data?.change === 'brain3') {
    toast(`🧠 <b>${esc(t('own.brain3.now'))}</b>`, { gold: true, html: true });
    play('achievement');
  }
  if (data?.lesson) toast(`🧑‍🏫 ${esc(t('own.tutor.done', { score: data.lesson.score, by: t(`own.tutor.by.${data.lesson.by}`) }))}`, { gold: data.lesson.score >= 7, html: true });
  if (data?.lessonFailed) toast(`🧑‍🏫 ${esc(t(data.lessonFailed))}`, { html: true });
  // (not while a choice in the box is open: it would close under the finger)
  const box = $('#growth-box');
  if (state.view.name !== 'training' || (box?.contains(document.activeElement) && document.activeElement.tagName === 'SELECT')) return;
  renderGrowth();
}

function ownJobLine(j) {
  const name = t(`own.job.${j.id}`);
  let badge = '';
  let line = '';
  if (!j.on) badge = `<span class="badge">${esc(t('own.phase.off'))}</span>`;
  else if (j.id === 'ready') {
    badge = j.phase === 'back' ? `<span class="badge warn">${esc(t('own.phase.back'))}</span>` : `<span class="badge ok">${esc(t('own.phase.doing'))}</span>`;
    line = j.phase === 'back' ? t(`own.back.${j.backWhy || 'wrong'}`)
      : [
        j.hits ? t('own.ready.hits', { n: j.hits, time: savedTime(j.savedMs) }) : t('own.ready.none'),
        j.now ? t('own.ready.now', { name: agentById(j.now.agentId)?.name || j.now.agentId }) : '',
        j.guessRight !== null && j.guesses >= 5 ? t('own.ready.guess', { right: j.guessRight, rule: j.ruleRight ?? 0 }) : '',
      ].filter(Boolean).join(' · ');
  } else {
    badge = { learning: `<span class="badge">${esc(t('own.phase.learning'))}</span>`, watching: `<span class="badge violet">${esc(t('own.phase.watching'))}</span>`, doing: `<span class="badge ok">${esc(t('own.phase.doing'))}</span>`, back: `<span class="badge warn">${esc(t('own.phase.back'))}</span>` }[j.phase] || '';
    line = j.phase === 'learning' ? t(`own.${j.id}.learning`, { n: j.examples, of: j.minExamples })
      : j.phase === 'watching' ? (j.sure ? t('own.watching', { right: j.right, n: j.sure, need: j.need, at: j.takeAt }) : t('own.watchingNone', { need: j.need, at: j.takeAt }))
        : j.phase === 'doing' ? [t('own.doing', { right: j.right, n: j.sure }), j.acted ? t('own.used', { n: j.acted, time: savedTime(j.savedMs) }) : ''].filter(Boolean).join(' · ')
          : `${t(`own.back.${j.backWhy || 'wrong'}`)}${j.sure ? ` ${t('own.watching', { right: j.right, n: j.sure, need: j.need, at: j.takeAt })}` : ''}`;
  }
  return `<div class="own-job${j.on ? '' : ' off'}">
    <span class="own-icon" aria-hidden="true">${OWN_ICON[j.id] || '•'}</span>
    <div style="min-width:0"><b>${esc(name)}</b> ${badge}<small>${esc(t(`own.job.${j.id}.hint`))}</small>${line ? `<small class="own-proof">${esc(line)}</small>` : ''}</div>
    <label class="own-switch" title="${esc(t('own.jobSwitch', { job: name }))}"><input type="checkbox" data-own="job" data-job="${j.id}" ${j.on ? 'checked' : ''} aria-label="${esc(t('own.jobSwitch', { job: name }))}" /></label>
  </div>`;
}

function ownBox(g) {
  if (!features.own) return '';
  const v = g.own || state.own;
  if (!v) return '';
  const m = v.mind;
  const head = `<div class="gx-top"><div><b>🌱 ${esc(t('own.title'))}</b><small>${esc(t('own.hint'))}</small></div>
      ${v.on && v.savedMs >= 1000 ? `<div class="gx-team"><b>${esc(savedTime(v.savedMs))}</b><small>${esc(t('own.saved'))}</small></div>` : ''}</div>`;
  if (!v.on) {
    return `<div class="box growth ownbox off">${head}
      <div class="row gx-actions"><button type="button" class="primary" data-growth="own-on">🌱 ${esc(t('own.switchOn'))}</button></div></div>`;
  }
  const status = v.learning ? `<div class="gx-running">📖 ${esc(m?.tps && m.learning ? t(m.next ? 'own.growingNow' : 'own.learningNow', { tps: m.tps.toLocaleString(), threads: m.threads || 1, stage: m.next ? t(`own.stage.${m.next.stageName}`) : '' }) : t('own.learning'))}</div>` : '';
  const vals = (m?.evals || []).map((e) => e.val).filter((x) => typeof x === 'number');
  const top = Math.max(...vals, 0.1);
  const low = Math.min(...vals, top) - 0.02;
  const curve = vals.length > 2 ? `<svg class="own-curve" viewBox="0 0 200 40" preserveAspectRatio="none" role="img" aria-label="${esc(t('own.curve'))}"><polyline points="${vals.map((x, i) => `${((i / (vals.length - 1)) * 200).toFixed(1)},${(37 - ((x - low) / Math.max(0.02, top - low)) * 34).toFixed(1)}`).join(' ')}" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke" /></svg>` : '';
  const body = m ? `
      <div class="sp-facts">
        <span>${esc(t('own.stageOf', { name: t(`own.stage.${m.stageName}`), n: m.stage + 1, of: m.stages }))}</span>
        <span>${esc(t('own.params', { n: bigNumber(m.params) }))}</span>
        <span>${esc(t('own.read', { n: bigNumber(m.tokens) }))}</span>
        <span>${esc(t('own.fromTasks', { n: v.tasks }))}</span>
        ${m.docs?.pages ? `<span>${esc(t('own.fromPages', { n: m.docs.pages }))}</span>` : ''}
        <span>${esc(t('own.age', { time: duration(Date.now() - m.bornAt) }))}</span>
      </div>
      ${status}
      ${m.val !== null && m.val !== undefined ? `<div class="own-loss"><div><b>${esc(t('own.loss', { from: m.firstVal ?? '?', to: m.val }))}</b><small>${esc(t('own.lossHint'))}</small></div>${curve}</div>` : ''}
      ${m.sample ? `<p class="own-says">“${esc(m.sample)}”<small>${esc(t('own.saysHint'))} <button type="button" class="link" data-growth="own-say">${esc(t('own.sayMore'))}</button></small></p>` : ''}
      ${m.next ? `<p class="note">🌿 ${esc(t('own.growing', { stage: t(`own.stage.${m.next.stageName}`), params: bigNumber(m.next.params), val: m.next.val ?? '–', now: m.next.toBeat ?? m.val ?? '–' }))}</p>`
    : !v.learning && m.resting === 'learned' ? `<p class="note">😌 ${esc(m.nextStage ? t('own.restingGrow', { stage: t(`own.stage.${m.nextStage.name}`), n: bigNumber(m.nextStage.needs), have: bigNumber(m.corpus) }) : t('own.resting'))}</p>` : ''}`
    : `<p class="note">${esc(v.learnMinutes ? t('own.notBorn') : t('own.notBornOff'))}</p>`;
  return `<div class="box growth ownbox">
    ${head}
    ${body}
    ${ownBrain3Box(v)}
    ${ownTutorBox(v, g)}
    ${ownVersionsBox(v)}
    ${ownWebBox(v)}
    <h4>${esc(t('own.jobs'))}</h4>
    <div class="own-jobs">${v.jobs.map(ownJobLine).join('')}</div>
    <label class="own-minutes">${esc(t('own.learnTime'))} <select data-own="minutes">${LEARN_MINUTES.map((n) => `<option value="${n}" ${n === v.learnMinutes ? 'selected' : ''}>${esc(t(`own.minutes.${n}`))}</option>`).join('')}</select></label>
    <div class="row gx-actions own-actions">
      <button type="button" class="primary" data-growth="own-teach" ${v.learning || g.running ? 'disabled' : ''}>${v.teachQueued && !v.learning ? `⏳ ${esc(t('own.teachWaiting', { min: v.teachQueued }))}` : `🎓 ${esc(v.learning ? t('own.learning') : t('own.teach'))}`}</button>
      <span class="spacer"></span>
      <button type="button" class="ghost" data-growth="own-off">${esc(t('own.switchOff'))}</button>
    </div>
    <small class="note">${esc(t('own.today', { min: Math.round(v.learnedTodayMs / 60_000) }))} · ${esc(t('own.private'))}</small>
  </div>`;
}

// Brain 3: how far it is (10 million tokens), and once it is: where it
// answers, and a box to ask it something.
function ownBrain3Box(v) {
  const b = v.brain3;
  if (!b) return '';
  if (!b.is) {
    const share = Math.min(100, Math.round((b.tokens / b.at) * 100));
    return `<div class="own-b3">
      <div class="row" style="justify-content:space-between;gap:8px"><b>🧠 ${esc(t('own.brain3.title'))}</b><small>${esc(t('own.brain3.progress', { n: bigNumber(b.tokens), of: bigNumber(b.at) }))}</small></div>
      <div class="own-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${share}" aria-label="${esc(t('own.brain3.title'))}"><i style="width:${share}%"></i></div>
      <small class="note">${esc(t('own.brain3.hint', { of: bigNumber(b.at) }))}</small>
    </div>`;
  }
  const where = `${location.origin}/own/v1`;
  return `<div class="own-b3 is">
    <div class="row" style="justify-content:space-between;gap:8px"><b>🧠 ${esc(t('own.brain3.is'))}</b><small>${esc(t('own.brain3.since', { time: relTime(b.since) }))}</small></div>
    <small class="note">${esc(t('own.brain3.isHint'))}</small>
    <div class="own-addr"><code>${esc(where)}</code> <small>${esc(t('own.brain3.model'))} <code>our-own-ai</code></small></div>
    <form class="row own-ask" data-own-ask>
      <input type="text" name="q" maxlength="2000" placeholder="${esc(t('own.brain3.askPh'))}" aria-label="${esc(t('own.brain3.askPh'))}" />
      <button type="submit">💬 ${esc(t('own.brain3.ask'))}</button>
    </form>
    <p class="own-says" id="own-answer" hidden></p>
  </div>`;
}

// Its tutor: who teaches it (Brain 1, Brain 2), how often, its marks, the last lesson.
function ownTutorBox(v, g) {
  const tu = v.tutor;
  if (!tu) return '';
  const who = tu.who ? t(`own.tutor.by.${tu.who}`) : '';
  const tr = tu.trend || {};
  const marks = tu.grades?.length ? `<span class="own-marks" aria-label="${esc(t('own.tutor.marks'))}">${tu.grades.slice(-12).map((x) => `<i class="s${Math.round(x.score / 2.5)}" title="${x.score}/10 · ${esc(t(`own.tutor.by.${x.by}`))} · ${esc(relTime(x.at))}" style="height:${4 + x.score * 2}px"></i>`).join('')}</span>` : '';
  const facts = [
    tu.lessons ? t('own.tutor.count', { n: tu.lessons }) : t('own.tutor.none'),
    t('own.tutor.today', { n: tu.today, of: tu.perDay }),
    tr.average !== null && tr.average !== undefined ? t('own.tutor.average', { n: tr.average }) : '',
    tr.up !== null && tr.up !== undefined ? t(tr.up > 0 ? 'own.tutor.up' : tr.up < 0 ? 'own.tutor.down' : 'own.tutor.same', { n: Math.abs(tr.up).toFixed(1) }) : '',
  ].filter(Boolean).map((x) => `<span>${esc(x)}</span>`).join('');
  const l = tu.last;
  const last = l ? `<details class="own-lesson">
      <summary><b class="sc s${Math.round(l.score / 2.5)}">${l.score}</b> ${esc(t('own.tutor.last', { by: t(`own.tutor.by.${l.by}`), time: relTime(l.at) }))}</summary>
      <div class="own-lesson-body">
        <small>${esc(t('own.tutor.q'))}</small><p>${esc(l.prompt)}</p>
        <small>${esc(t('own.tutor.its'))}</small><p class="own-says">${esc(l.own || '…')}</p>
        <small>${esc(t('own.tutor.better'))}</small><p>${esc(l.better)}</p>
        ${l.lessons?.length ? `<small>${esc(t('own.tutor.lessons'))}</small><ul>${l.lessons.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
        ${l.read?.length ? `<small>${esc(t('own.tutor.read'))}</small><p>${l.read.map((x) => esc(x)).join(' · ')}</p>` : ''}
      </div>
    </details>` : '';
  const state1 = tu.teaching ? `⏳ ${t('own.tutor.teaching', { by: t(`own.tutor.by.${tu.teaching}`) })}`
    : tu.tutor === 'off' ? t('own.tutor.off')
      : who ? t('own.tutor.who', { by: who }) : t(tu.tutor === 'coach' ? 'own.tutor.noCoach' : 'own.tutor.noOne');
  return `<h4>🧑‍🏫 ${esc(t('own.tutor.title'))}</h4>
    <div class="own-tutor">
      <p class="note">${esc(t('own.tutor.hint'))}</p>
      <div class="row own-tutor-set">
        <label class="own-minutes">${esc(t('own.tutor.choose'))} <select data-own="tutor">${['auto', 'coach', 'local', 'off'].map((k) => `<option value="${k}" ${k === tu.tutor ? 'selected' : ''}>${esc(t(`own.tutor.opt.${k}`))}</option>`).join('')}</select></label>
        <label class="own-minutes">${esc(t('own.tutor.perDay'))} <select data-own="lessonsPerDay" ${tu.tutor === 'off' ? 'disabled' : ''}>${[0, 5, 10, 25, 50].map((n) => `<option value="${n}" ${n === tu.perDay ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
      </div>
      <p class="note">${esc(state1)}${tu.error && !tu.teaching ? ` · ⚠️ ${esc(t(tu.error))}` : ''}</p>
      <div class="sp-facts">${facts}${marks}</div>
      ${last}
      <div class="row gx-actions"><button type="button" data-growth="own-lesson" ${!tu.who || tu.teaching || g.running ? 'disabled' : ''}>🧑‍🏫 ${esc(t('own.tutor.now'))}</button></div>
    </div>`;
}

// Its versions, and taking it elsewhere: export (now, or a version), import.
let ownWithLessons = false;
function ownVersionsBox(v) {
  const m = v.mind;
  const list = v.versions || [];
  const rows = list.map((x) => `<li>
      <span class="own-v"><b>v${esc(x.version)}</b> <small>${esc(t(`own.stage.${x.stageName}`))} · ${esc(t('own.read', { n: bigNumber(x.tokens) }))} · ${esc(relTime(x.savedAt))} · ${esc(t(`own.versions.why.${x.why || 'saved'}`))}</small></span>
      <span class="row own-v-act">
        <button type="button" class="ghost" data-growth="own-export-v" data-id="${esc(x.id)}" title="${esc(t('own.versions.export'))}">⬇️</button>
        <button type="button" class="ghost" data-growth="own-restore" data-id="${esc(x.id)}">${esc(t('own.versions.use'))}</button>
        <button type="button" class="ghost icon" data-growth="own-delete-v" data-id="${esc(x.id)}" title="${esc(t('own.versions.delete'))}" aria-label="${esc(t('own.versions.delete'))}">✕</button>
      </span>
    </li>`).join('');
  const imported = v.imported ? `<p class="note">📥 ${esc(t(v.imported.why === 'restore' ? 'own.versions.restored' : 'own.versions.imported', { version: v.imported.version, from: v.imported.from, time: relTime(v.imported.at) }))}</p>` : '';
  return `<h4>📦 ${esc(t('own.versions.title'))}</h4>
    <div class="own-versions">
      <p class="note">${esc(m?.version ? t('own.versions.now', { version: m.version }) : t('own.versions.none'))} ${esc(t('own.versions.hint'))}</p>
      ${imported}
      <div class="row gx-actions own-actions">
        <button type="button" class="primary" data-growth="own-export" ${m ? '' : 'disabled'}>⬇️ ${esc(t('own.versions.exportNow'))}</button>
        <button type="button" data-growth="own-save-version" ${m ? '' : 'disabled'}>💾 ${esc(t('own.versions.save'))}</button>
        <label class="button-link own-import">⬆️ ${esc(t('own.versions.import'))}<input type="file" accept=".zip,application/zip" data-own-import hidden /></label>
      </div>
      <label class="own-check own-lessons-opt"><input type="checkbox" data-own-lessons ${ownWithLessons ? 'checked' : ''} /> ${esc(t('own.versions.withLessons'))}</label>
      ${rows ? `<ul class="own-vlist">${rows}</ul>` : ''}
    </div>`;
}

async function ownAction(what, el = null) {
  try {
    if (what === 'own-lesson') {
      state.own = (await api('/api/own/lesson', { method: 'POST', body: {} })).view;
      toast(t('own.tutor.started'));
    }
    if (what === 'own-export' || what === 'own-export-v') {
      const id = what === 'own-export-v' ? el.dataset.id : '';
      toast(t('own.versions.exporting'));
      await downloadFile(`/api/own/export?${new URLSearchParams({ ...(id ? { version: id } : {}), ...(ownWithLessons && !id ? { lessons: '1' } : {}) })}`, `our-own-ai-${new Date().toLocaleDateString('sv')}.zip`);
      return;
    }
    if (what === 'own-save-version') {
      const res = await api('/api/own/versions', { method: 'POST', body: {} });
      state.own = res.view;
      toast(t('own.versions.saved', { version: res.version.version }), { gold: true });
    }
    if (what === 'own-restore') {
      if (!armed(`own-restore-${el.dataset.id}`, el)) return;
      const res = await api(`/api/own/versions/${encodeURIComponent(el.dataset.id)}/restore`, { method: 'POST', body: {} });
      state.own = res.view;
      toast(t('own.versions.back', { version: res.restored.version }), { gold: true });
    }
    if (what === 'own-delete-v') {
      if (!armed(`own-delete-${el.dataset.id}`, el)) return;
      state.own = (await api(`/api/own/versions/${encodeURIComponent(el.dataset.id)}`, { method: 'DELETE' })).view;
    }
    if (what === 'own-teach') {
      const res = await api('/api/own/teach', { method: 'POST', body: { minutes: 5 } });
      // (the team works: it's kept for when the team is idle, and the button says so)
      state.own = res.view;
      toast(t(res?.queued ? 'own.teachQueued' : 'own.teaching'));
    }
    if (what === 'own-say') {
      const res = await api('/api/own/say', { method: 'POST', body: { start: '' } });
      const v = state.growth?.own || state.own;
      if (v?.mind) v.mind.sample = res.text;
    }
    if (what === 'own-on' || what === 'own-off') state.own = await api('/api/own', { method: 'PUT', body: { on: what === 'own-on' } });
    if (state.growth && state.own && what !== 'own-say') state.growth.own = state.own;
    renderGrowth();
  } catch (err) {
    toast(t(err.message));
  }
}

// its switches: a job on or off, how long it may learn a day
document.addEventListener('change', async (e) => {
  if (e.target.matches?.('[data-own-lessons]')) {
    ownWithLessons = e.target.checked;
    return;
  }
  if (e.target.matches?.('[data-own-import]') && e.target.files?.length) {
    const file = e.target.files[0];
    e.target.value = '';
    toast(t('own.versions.importing', { name: file.name }));
    try {
      const res = await sendFile(`/api/own/import?name=${encodeURIComponent(file.name)}`, file);
      state.own = res.view;
      if (state.growth) state.growth.own = res.view;
      toast(t('own.versions.importDone', { version: res.imported.version, n: bigNumber(res.imported.tokens) }), { gold: true });
    } catch (err) {
      toast(t(err.message));
    }
    return renderGrowth();
  }
  const el = e.target.closest?.('[data-own]');
  if (!el) return;
  try {
    const body = el.dataset.own === 'job' ? { jobs: { [el.dataset.job]: el.checked } }
      : el.dataset.own === 'web' ? { web: el.checked }
        : el.dataset.own === 'webPerDay' ? { webPerDay: Number(el.value) }
          : el.dataset.own === 'tutor' ? { tutor: el.value }
            : el.dataset.own === 'lessonsPerDay' ? { lessonsPerDay: Number(el.value) } : { learnMinutes: Number(el.value) };
    state.own = await api('/api/own', { method: 'PUT', body });
    if (state.growth) state.growth.own = state.own;
    toast(t('settings.saved'));
    el.blur();
    renderGrowth();
  } catch (err) {
    toast(t(err.message));
  }
});

// "Ask it" (Brain 3): a question, answered the way it learned.
document.addEventListener('submit', async (e) => {
  const form = e.target.closest?.('[data-own-ask]');
  if (!form) return;
  e.preventDefault();
  const q = form.q.value.trim();
  if (!q) return;
  const out = $('#own-answer');
  const button = form.querySelector('button');
  button.disabled = true;
  try {
    const res = await api('/api/own/answer', { method: 'POST', body: { prompt: q } });
    out.textContent = res.text || '…';
    out.hidden = false;
  } catch (err) {
    toast(t(err.message));
  }
  button.disabled = false;
});

// "Read it": a web address, or a topic it looks up and reads the top pages of.
document.addEventListener('submit', async (e) => {
  const form = e.target.closest?.('[data-own-read]');
  if (!form) return;
  e.preventDefault();
  const what = form.what.value.trim();
  if (!what) return;
  const button = form.querySelector('button');
  button.disabled = true;
  button.textContent = `⏳ ${t('own.web.reading')}`;
  try {
    const res = await api('/api/own/read', { method: 'POST', body: /^https?:\/\//i.test(what) ? { url: what } : { topic: what } });
    state.own = res.view;
    if (state.growth) state.growth.own = res.view;
    toast(res.pages.length ? t('own.web.gotIt', { n: res.pages.length }) : t(res.found ? 'own.web.nothingNew' : 'own.web.nothingFound'), { gold: res.pages.length > 0 });
    form.what.value = '';
  } catch (err) {
    toast(`${t(err.message)}${err.detail && err.message === 'own.readFailed' ? ` (${String(err.detail).slice(0, 120)})` : ''}`);
  }
  renderGrowth();
});

// You start writing a task for an agent: the big model reads that agent's
// instructions ahead (our own AI's "ready the next agent"), at most once a minute.
const readySent = {};
document.addEventListener('focusin', (e) => {
  if (!features.own || !e.target.matches?.('form.composer textarea[name="prompt"]')) return;
  const id = state.view.name === 'agent' ? state.view.id : e.target.form?.agent?.value;
  if (!id || id === 'team' || !agentById(id) || Date.now() - (readySent[id] || 0) < 60_000) return;
  readySent[id] = Date.now();
  api(`/api/agents/${id}/ready`, { method: 'POST', body: {} }).catch(() => {});
});

// ---------- looks (themes.js, tint.js) ----------
//
// The hall, the agents and the interface in one style each: picked when
// Agent HQ first opens, changed in Settings or with V.

// The look's lettering in the hall: once its font file is loaded, the hall's
// cached art is drawn again with it (canvas text can't wait for a font).
const fontsLoaded = new Set();
function loadLookFont(th) {
  if (!th.font || fontsLoaded.has(th.font) || !document.fonts?.load) return;
  fontsLoaded.add(th.font);
  Promise.all([document.fonts.load(`400 16px ${th.font}`), document.fonts.load(`700 16px ${th.font}`)]).then(() => {
    if (themeById(state.settings.theme || document.documentElement.dataset.skin).font === th.font) game.restyle();
  }).catch(() => {});
}

function applyTheme(id) {
  const th = themeById(id || 'classic');
  document.documentElement.dataset.skin = th.id;
  setCharStyle(th);
  loadLookFont(th);
  try {
    localStorage.setItem('hq-skin', th.id);
  } catch {
    // (only to paint the right colours before the server answers)
  }
  if (!setTheme(th.id)) return;
  game.restyle();
  state.portraits.clear();
  renderTop();
  renderPanel();
}

// A small picture of a look, drawn the way the hall is in it: its sky, a
// corner of the hall (floor, wall, a torch) on its island if it has one,
// three agents in its style, what floats in its air.
function drawLookPreview(canvas, th) {
  // (sharp in a window a look scales too: CSS zoom)
  const dpr = Math.min(2, window.devicePixelRatio || 1) * (canvas.currentCSSZoom || 1);
  const w = canvas.clientWidth || 220;
  const h = canvas.clientHeight || 120;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const px = th.render?.pixel || 0;
  // (the pixel look: drawn small and blown up, as in the hall)
  const target = px ? Object.assign(document.createElement('canvas'), { width: Math.ceil(w / px), height: Math.ceil(h / px) }) : canvas;
  const k = px ? 1 / px : dpr;
  const raw = target.getContext('2d', px ? { willReadFrequently: true } : undefined);
  const sw = Math.ceil(w / (px || 1));
  const sh = Math.ceil(h / (px || 1));
  const sky = paintSky(th, sw, sh);
  raw.drawImage(sky, 0, 0, target.width, target.height);
  raw.setTransform(target.width / sw, 0, 0, target.height / sh, 0, 0);
  drawSkyLife(raw, sw, sh, 40, th, sky.extra, raw, 0.3);
  const ctx = themed(raw, 'world', th);
  ctx.setTransform(k, 0, 0, k, 0, 0);
  const tw = 34;
  const th2 = 17;
  const ox = w / 2;
  const oy = h * 0.5;
  const at = (gx, gy) => [ox + (gx - gy) * (tw / 2), oy + (gx + gy) * (th2 / 2) - th2];
  const poly = (pts, fill, stroke = 'rgba(16,10,8,0.7)', lw = 0.8) => {
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lw;
      ctx.stroke();
    }
  };
  if (th.ground === 'island') {
    const [T, R, B, L] = [at(-0.6, -0.6), at(4.6, -0.6), at(4.6, 4.6), at(-0.6, 4.6)];
    poly([L, [L[0], L[1] + 8], [B[0] - 12, B[1] + 30], [B[0], B[1] + 44], [B[0] + 14, B[1] + 28], [R[0], R[1] + 8], R, B], '#6e5444');
    poly([L, B, [B[0], B[1] + 8], [L[0], L[1] + 8]], '#a8784c');
    poly([B, R, [R[0], R[1] + 8], [B[0], B[1] + 8]], '#87603e');
    poly([T, R, B, L], '#8ccf63');
  } else {
    plain(ctx, () => {
      ctx.fillStyle = `rgba(0,0,0,${0.35 * (th.shadow ?? 1)})`;
      ctx.beginPath();
      ctx.ellipse(ox, oy + th2 * 1.8, tw * 2.6, th2 * 2, 0, 0, Math.PI * 2);
      ctx.fill();
    });
  }
  // the floor: a few iso tiles of wood and stone, and a rug
  const tiles = ['#6b4a2c', '#5a3e25', '#4f4a44', '#5d5750'];
  for (let gy = 0; gy < 4; gy++) {
    for (let gx = 0; gx < 4; gx++) {
      const [x, y] = at(gx, gy);
      poly([[x, y], [x + tw / 2, y + th2 / 2], [x, y + th2], [x - tw / 2, y + th2 / 2]], (gx + gy) % 3 === 1 && gx > 0 && gy > 0 ? '#7a3030' : tiles[(gx * 3 + gy) % tiles.length], 'rgba(16,10,8,0.5)', 0.6);
    }
  }
  // the back wall along the far side, with a torch
  const [wl, wt] = [at(0, 4), at(0, 0)];
  const wallH = 30;
  poly([wl, wt, [wt[0], wt[1] - wallH], [wl[0], wl[1] - wallH]], '#4d4852');
  ctx.strokeStyle = 'rgba(16,10,8,0.45)';
  ctx.lineWidth = 0.6;
  for (let k2 = 1; k2 < 4; k2++) {
    ctx.beginPath();
    ctx.moveTo(wl[0], wl[1] - (wallH * k2) / 4);
    ctx.lineTo(wt[0], wt[1] - (wallH * k2) / 4);
    ctx.stroke();
  }
  poly([[wl[0], wl[1] - wallH], [wt[0], wt[1] - wallH], [wt[0] + 3, wt[1] - wallH - 2], [wl[0] + 3, wl[1] - wallH - 2]], '#6a6470');
  const tx0 = (wl[0] + wt[0]) / 2;
  const ty0 = (wl[1] + wt[1]) / 2 - wallH * 0.55;
  plain(ctx, () => {
    const light = ctx.createRadialGradient(tx0, ty0, 0, tx0, ty0, 40);
    light.addColorStop(0, `rgba(255,180,90,${0.5 * (th.glow ?? 1)})`);
    light.addColorStop(1, 'rgba(255,180,90,0)');
    ctx.fillStyle = light;
    ctx.fillRect(tx0 - 40, ty0 - 40, 80, 80);
  });
  ctx.fillStyle = '#3a2a1e';
  ctx.fillRect(tx0 - 1, ty0 + 2, 2, 7);
  ctx.fillStyle = '#ffb347';
  ctx.beginPath();
  ctx.ellipse(tx0, ty0, 2.6, 4.4, 0, 0, Math.PI * 2);
  ctx.fill();
  // three agents, in the look's style
  const was = charStyle();
  setCharStyle(th);
  ctx.tintMode = 'chars';
  const pick = (state.agents.length ? state.agents : []).slice(0, 3);
  pick.forEach((a, i) => {
    ctx.save();
    ctx.translate(ox + (i - 1) * 34, oy + th2 * 1.4 + (i === 1 ? 6 : 0));
    ctx.scale(1.25, 1.25);
    try {
      drawCharacter(ctx, { ...a, skin: skinOf(i), index: i }, { x: 0, y: 0, pose: 'stand', front: true, dir: i === 2 ? -1 : 1, walk: 0, t: 0.6 + i, working: false, mood: i === 1 ? 'happy' : '' });
    } catch {
      // (a preview without its agents is still a preview)
    }
    ctx.restore();
  });
  ctx.tintMode = 'world';
  setCharStyle(was);
  // what floats in the air
  const spots = [[0.14, 0.3], [0.3, 0.16], [0.7, 0.24], [0.86, 0.42], [0.2, 0.7], [0.8, 0.72], [0.55, 0.12]];
  plain(ctx, () => {
    for (const [i, [fx, fy]] of spots.entries()) {
      const x = fx * w;
      const y = fy * h;
      if (th.particles === 'sparkles') {
        const s2 = 2 + (i % 3);
        ctx.fillStyle = ['#ffc4dd', '#fff09a', '#bff2d6', '#d6c6ff'][i % 4];
        ctx.beginPath();
        ctx.moveTo(x, y - s2 * 2);
        ctx.quadraticCurveTo(x, y, x + s2 * 2, y);
        ctx.quadraticCurveTo(x, y, x, y + s2 * 2);
        ctx.quadraticCurveTo(x, y, x - s2 * 2, y);
        ctx.quadraticCurveTo(x, y, x, y - s2 * 2);
        ctx.fill();
      } else if (th.particles === 'bits') {
        ctx.fillStyle = 'rgba(127,240,255,0.7)';
        ctx.font = '600 8px ui-monospace, Menlo, Consolas, monospace';
        ctx.fillText(i % 2 ? '1' : '0', x, y);
      } else if (th.particles === 'dust') {
        ctx.fillStyle = 'rgba(159,216,255,0.8)';
        ctx.fillRect(x, y, 1.4, 1.4);
      }
    }
  });
  if (px) {
    if (th.world?.palette) quantizeCanvas(target, th.world.palette);
    const out = canvas.getContext('2d');
    out.imageSmoothingEnabled = false;
    out.drawImage(target, 0, 0, canvas.width, canvas.height);
  }
  const out = canvas.getContext('2d');
  out.setTransform(1, 0, 0, 1, 0, 0);
  if (th.particles === 'rain') {
    out.strokeStyle = 'rgba(160,225,255,0.35)';
    out.lineWidth = dpr;
    out.beginPath();
    for (let i = 0; i < 26; i++) {
      const x = ((i * 47) % w) * dpr;
      const y = ((i * 31) % h) * dpr;
      out.moveTo(x, y);
      out.lineTo(x + 2 * dpr, y - 10 * dpr);
    }
    out.stroke();
  }
  if (th.render?.scan) {
    out.fillStyle = 'rgba(0,0,0,0.16)';
    for (let y = 0; y < canvas.height; y += Math.round(3 * dpr)) out.fillRect(0, y, canvas.width, Math.round(dpr));
  }
}

// The pictures on the looks' cards: small worlds in 3D while the headquarters
// is in 3D (looks3d.js), else drawn as the 2.5D hall is.
let looks3d = null;
async function drawLooks() {
  const dlg = $('#looks');
  const in3d = () => document.documentElement.hasAttribute('data-view3d');
  const flat = () => {
    looks3d?.close();
    delete dlg.dataset.in3d;
    for (const c of dlg.querySelectorAll('[data-preview]')) drawLookPreview(c, themeById(c.dataset.preview));
  };
  dlg.querySelector('[data-looks-hint]').textContent = t(in3d() ? 'looks.hint3d' : 'looks.hint');
  if (!in3d()) return flat();
  try {
    const { Looks3D } = await import('./looks3d.js');
    if (!dlg.open || !in3d()) return;
    dlg.dataset.in3d = '';
    looks3d ||= new Looks3D();
    looks3d.open(dlg);
  } catch (err) {
    console.warn('The looks stay flat:', err);
    flat();
  }
}

let looksPick = '';
let looksFirst = false;
function openLooks({ first = false } = {}) {
  const dlg = $('#looks');
  looksFirst = first;
  looksPick = state.settings.theme || 'classic';
  dlg.innerHTML = `<div class="dialog-body looks">
      <div class="looks-head"><h2>${first ? '<img class="logo" src="/icons/logo.svg" alt="" />' : '✨'} ${esc(t(first ? 'looks.welcome' : 'looks.title'))}</h2><p class="hint" data-looks-hint></p></div>
      <div class="looks-grid">${THEMES.map((th) => `<button type="button" class="look-card${th.id === looksPick ? ' on' : ''}" data-look="${th.id}" aria-pressed="${th.id === looksPick}">
        <canvas class="look-preview" data-preview="${th.id}" aria-hidden="true"></canvas>
        <span class="look-genre">${esc(t(`looks.${th.id}.genre`))}</span>
        <span class="look-name"><b>${th.icon} ${esc(t(`looks.${th.id}`))}</b>${th.cute ? `<span class="badge">${esc(t('looks.cute'))}</span>` : ''}</span>
        <small>${esc(t(`looks.${th.id}.hint`))}</small>
        <span class="look-swatches">${th.swatch.map((c) => `<i style="background:${c}"></i>`).join('')}</span>
      </button>`).join('')}</div>
    </div>
    <div class="dialog-foot"><small class="note" style="margin:0">${esc(t('looks.later'))}</small><button type="button" class="primary" data-look-ok>${esc(t('looks.choose'))}</button></div>`;
  if (!dlg.open) dlg.showModal();
  requestAnimationFrame(drawLooks);
}

$('#looks').addEventListener('close', () => looks3d?.close());

async function chooseLook(id) {
  const first = looksFirst;
  looksFirst = false;
  applyTheme(id);
  try {
    state.settings = await api('/api/settings', { method: 'PUT', body: { theme: id } });
  } catch (err) {
    toast(t(err.message));
  }
  if ($('#looks').open) $('#looks').close();
  toast(t('looks.done', { name: t(`looks.${id}`) }), { gold: true });
  if (first && features.setup && !state.aiReady) openSetup();
}

$('#looks').addEventListener('click', (e) => {
  const card = e.target.closest('[data-look]');
  if (card) {
    looksPick = card.dataset.look;
    applyTheme(looksPick); // (seen behind the window at once)
    for (const b of $('#looks').querySelectorAll('[data-look]')) {
      b.classList.toggle('on', b.dataset.look === looksPick);
      b.setAttribute('aria-pressed', String(b.dataset.look === looksPick));
    }
    return;
  }
  if (e.target.closest('[data-look-ok]')) chooseLook(looksPick);
});
// closed without choosing: the first time, what's picked is kept; later, the look goes back
$('#looks').addEventListener('cancel', (e) => {
  if (looksFirst) {
    e.preventDefault();
    chooseLook(looksPick);
  } else applyTheme(state.settings.theme || 'classic');
});

// ---------- bunker mode (server/bunker) ----------
//
// Ready for the internet going away: an offline library (Wikipedia, medical
// and emergency guides…) on a drive the user picks, which the agents search
// and read when there's no internet, and which our own AI learns from.

state.bunker = null; // GET /api/bunker
state.bunkerDrives = null;
state.bunkerKit = null;
state.bunkerFind = null;
state.bunkerSearch = null;
const KIND_ICON = { nvme: '⚡', ssd: '🟢', hdd: '🐢' };
const PACK_GROUPS = ['survive', 'know', 'more'];
const FEEDS = [0, 5_000_000, 20_000_000, 50_000_000];
// A pack's edition from its name: wikipedia_en_all_nopic_2026-06 → 2026-06.
const editionOf = (name) => String(name || '').match(/_(\d{4}-\d{2}[a-z]?)$/)?.[1] || '';
// "eng" → "English" (Kiwix gives three-letter codes, sometimes several: "eng,fra")
const langNames = new Map();
function langName(codes) {
  const lang = document.documentElement.lang || 'en';
  if (!langNames.has(lang)) {
    try {
      langNames.set(lang, new Intl.DisplayNames([lang], { type: 'language' }));
    } catch {
      langNames.set(lang, null);
    }
  }
  const names = langNames.get(lang);
  return String(codes || '').split(',').filter(Boolean).map((c) => {
    try {
      return names?.of(c.trim()) || c;
    } catch {
      return c;
    }
  }).join(', ');
}
const bkSize = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(n >= 100e9 ? 0 : 1)} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`);

function openBunker() {
  if (!features.bunker) return;
  openView('bunker');
}

async function loadBunker({ kit = false } = {}) {
  try {
    const [view, drives] = await Promise.all([api('/api/bunker'), api('/api/bunker/drives')]);
    state.bunker = view;
    state.bunkerDrives = drives;
    if (!state.own) state.own = await api('/api/own').catch(() => null);
  } catch (err) {
    setHtml($('#bunker-body'), `<p class="note">${esc(t(err.message))}</p>`);
    return;
  }
  if (state.view.name === 'bunker') renderBunkerBody();
  if (kit || !state.bunkerKit) {
    try {
      state.bunkerKit = await api(`/api/bunker/kit${kit ? '?fresh=1' : ''}`);
    } catch (err) {
      state.bunkerKit = { error: err.message, items: [] };
    }
    if (state.view.name === 'bunker') renderBunkerBody();
  }
  api('/api/bunker/online').then((r) => {
    if (state.bunker) state.bunker.online = r.online;
    if (state.view.name === 'bunker') renderBunkerBody();
  }).catch(() => {});
}

// What the page shows, without the numbers that change every second while a
// pack downloads or is indexed: when only those changed, the page isn't
// built again (a button being clicked would be swapped out under the mouse),
// its bars and lines are updated in place.
const bunkerShape = (v) => JSON.stringify([v.dir, v.spareDir, v.mode, v.missing, v.missingWhy, v.online, v.offlineMode, v.ready, v.library.ready, v.library.packs,
  v.packs.map((p) => [p.name, p.state, p.error, p.detail, p.step?.step || '', p.newer?.name || '']),
  [v.copy?.at, v.copy?.here, v.copy?.inUse, v.copy?.behind, v.copy?.wanted, v.copy?.auto, v.copy?.error?.at, v.copy?.running?.step, v.copy?.running?.file]]);

// The copy's line while it copies.
function copyProgress(c) {
  const r = c.running;
  if (!r) return { pct: 0, text: '' };
  if (r.step === 'database') return { pct: 100, text: t('bunker.copy.db') };
  return { pct: r.total ? Math.min(100, Math.floor((r.done / r.total) * 100)) : 0, text: t('bunker.copy.files', { file: r.file || '…', done: bkSize(r.done), total: bkSize(r.total) }) };
}

function bunkerHead(v) {
  return v.missing ? t(v.missingWhy === 'bunker.needNode' ? 'bunker.needNode' : 'bunker.missing') : v.ready ? t('bunker.ready', { n: Number(v.library.articles).toLocaleString() }) : v.dir ? t('bunker.notReady') : t('bunker.notSet');
}

function bunkerChecksHtml(v) {
  return bunkerChecks(v).map((c) => `<li class="lvl-${c.ok ? 'ok' : 'warn'}"><span aria-hidden="true">${c.ok ? '✅' : '⬜'}</span><div>${esc(c.text)}</div></li>`).join('');
}

function patchBunker(v) {
  const box = $('#bunker-body');
  if (!box || state.bunkerShape !== bunkerShape(v)) return false;
  for (const p of v.packs) {
    const row = [...box.querySelectorAll('.bk-row')].find((r) => r.dataset.name === p.name);
    if (!row) return false;
    const st = packState(p);
    const bar = row.querySelector('.bk-bar span');
    if (bar) bar.style.width = `${st.pct}%`;
    const line = row.querySelector('.bk-st');
    if (line && line.textContent !== st.text) line.textContent = st.text;
  }
  const head = box.querySelector('.bk-status .gx-top b');
  if (head) head.textContent = bunkerHead(v);
  const checks = box.querySelector('.bk-checks');
  if (checks) checks.innerHTML = bunkerChecksHtml(v);
  if (v.copy?.running) {
    const cp = copyProgress(v.copy);
    const bar = box.querySelector('.bk-copy .bk-bar span');
    if (bar) bar.style.width = `${cp.pct}%`;
    const line = box.querySelector('.bk-copy-st');
    if (line && line.textContent !== cp.text) line.textContent = cp.text;
  }
  box._html = null; // (the next full build writes the page whatever it was)
  return true;
}

function bunkerEvent(data) {
  if (data?.view) {
    state.bunker = data.view;
    const v = data.view;
    state.bunkerSnap = { set: Boolean(v.dir), ready: v.ready, online: v.online, mode: v.mode, trouble: Boolean(v.dir) && (v.missing || v.packs.some((p) => p.state === 'error')) };
  }
  if (data?.packReady) toast(`🛡️ <b>${esc(t('bunker.packReady', { n: Number(data.packReady.articles).toLocaleString() }))}</b>`, { gold: true, html: true });
  renderTop();
  if (state.view.name !== 'bunker' || !state.bunker) return;
  if (patchBunker(state.bunker)) return;
  // (not while something in the page is being typed or chosen)
  const busy = $('#bunker-body')?.contains(document.activeElement) && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName);
  if (!busy) renderBunkerBody();
}

function renderBunker() {
  panel.innerHTML = `${viewHead('🛡️', t('bunker.title'), t('bunker.hint'))}<div id="bunker-body"><p class="empty">${esc(t('local.checking'))}</p></div>`;
  if (state.bunker) renderBunkerBody();
  loadBunker();
}

function packState(p) {
  const pct = (a, b) => (b ? Math.min(100, Math.floor((a / b) * 100)) : 0);
  if (p.state === 'downloading') {
    const going = t('bunker.st.downloading', { have: bkSize(p.have), size: bkSize(p.size) });
    const speed = p.speed > 0 ? ` · ${t('bunker.st.speed', { speed: `${(p.speed / 1e6).toFixed(1)} MB/s`, eta: duration(((p.size - p.have) / p.speed) * 1000) })}` : '';
    return { pct: pct(p.have, p.size), text: going + speed, cls: 'live' };
  }
  if (p.state === 'waiting') return { pct: pct(p.have, p.size), text: t('bunker.st.waiting', { have: bkSize(p.have), size: bkSize(p.size) }), cls: 'warn' };
  if (p.state === 'queued') return { pct: pct(p.have, p.size), text: t('bunker.st.queued'), cls: '' };
  if (p.state === 'paused') return { pct: pct(p.have, p.size), text: t('bunker.st.paused', { have: bkSize(p.have), size: bkSize(p.size) }), cls: '' };
  if (p.state === 'downloaded') return { pct: 100, text: t('bunker.st.downloaded'), cls: '' };
  if (p.state === 'verifying' || p.step?.step === 'verify') return { pct: p.step ? pct(p.step.done, p.step.total) : 0, text: t('bunker.st.verifying'), cls: 'live' };
  if (p.state === 'indexing') {
    const s = p.step;
    if (s?.step === 'list') return { pct: pct(s.done, s.total), text: t('bunker.st.listing'), cls: 'live' };
    if (s?.step === 'optimize') return { pct: 100, text: t('bunker.st.optimizing'), cls: 'live' };
    return { pct: pct(s?.done ?? p.indexed, s?.total ?? p.total), text: t('bunker.st.indexing', { done: Number(s?.done ?? p.indexed).toLocaleString(), total: Number(s?.total ?? p.total).toLocaleString() }), cls: 'live' };
  }
  if (p.state === 'ready') return { pct: 100, text: t('bunker.st.ready', { n: Number(p.articles).toLocaleString() }), cls: 'ok' };
  return { pct: 0, text: `${t(p.error || 'bunker.failed')}${p.detail ? ` (${p.detail})` : ''}`, cls: 'bad' };
}

function bunkerChecks(v) {
  const h = state.host;
  const own = state.own;
  const readyPacks = v.packs.filter((p) => p.state === 'ready').length;
  const measured = v.dir && Object.entries(v.measured || {}).find(([d]) => v.dir.toLowerCase().startsWith(d.toLowerCase()))?.[1];
  return [
    { ok: h?.phase === 'ready', text: h?.phase === 'ready' ? t('bunker.ck.ai', { model: modelName(h.model) || '' }) : t('bunker.ck.noAi') },
    { ok: Boolean(v.dir && !v.missing), text: v.missing ? (v.missingWhy?.startsWith('bunker.') ? t(v.missingWhy) : t('bunker.ck.missing', { dir: v.dir })) : v.dir ? t('bunker.ck.drive', { dir: v.dir, kind: measured ? t(`bunker.kind.${measured.kind}`) : t('bunker.kind.unknown') }) : t('bunker.ck.noDrive') },
    { ok: readyPacks > 0, text: v.missing ? t('bunker.ck.packsAway') : v.packs.length ? t('bunker.ck.packs', { ready: readyPacks, n: v.packs.length, articles: Number(v.library.articles).toLocaleString() }) : t('bunker.ck.noPacks') },
    { ok: v.mode !== 'off', text: t(`bunker.ck.mode.${v.mode}`) },
    { ok: Boolean(own?.library?.docs), text: own?.library?.docs ? t('bunker.ck.own', { n: own.library.docs }) : t('bunker.ck.noOwn') },
  ];
}

// The copy of the library on the spare drive (the hard disk, say).
function copyBox(v) {
  const c = v.copy || {};
  let body;
  if (!v.spareDir) body = `<p class="note">${esc(t('bunker.copy.noSpare'))}</p>`;
  else if (c.inUse) body = `<p class="note">${esc(t('bunker.copy.inUse'))}</p>`;
  else if (c.running) {
    const cp = copyProgress(c);
    body = `<div class="bk-bar live"><span style="width:${cp.pct}%"></span></div><small class="bk-copy-st live">${esc(cp.text)}</small>`;
  } else {
    const size = v.packs.filter((p) => p.state === 'ready' && !p.spare).reduce((n, p) => n + (p.size || 0), 0) + (v.dbBytes || 0);
    const state = c.at
      ? `${esc(t('bunker.copy.made', { n: c.packs, size: bkSize(c.bytes || 0), when: relTime(c.at) }))} ${c.behind ? esc(t(c.auto === false ? 'bunker.copy.behindOff' : 'bunker.copy.behind')) : `✅ ${esc(t('bunker.copy.upToDate'))}`}`
      : esc(t('bunker.copy.none'));
    body = `<p class="note">${state}${c.wanted ? ` ${esc(t('bunker.copy.waiting'))}` : ''}</p>
      ${c.error ? `<p class="note bad">⚠️ ${esc(t(c.error.error))}${c.error.detail ? ` (${esc(c.error.detail)})` : ''}</p>` : ''}
      <div class="row bk-copy-do">
        ${c.at ? `<label class="own-check"><input type="checkbox" data-bunker="copy-auto" ${c.auto !== false ? 'checked' : ''} /> ${esc(t('bunker.copy.auto'))}</label>` : ''}
        <button type="button" ${c.at ? '' : 'class="primary"'} data-bunker="copy" ${v.ready && !c.wanted ? '' : 'disabled'}>🗂️ ${esc(c.at ? t('bunker.copy.now') : t('bunker.copy.make', { size: bkSize(size) }))}</button>
      </div>`;
  }
  return `<div class="box bk-copy"><div class="gx-top"><div><b>🗂️ ${esc(t('bunker.copy.title'))}</b><small>${esc(t('bunker.copy.hint'))}</small></div></div>${body}</div>`;
}

function renderBunkerBody() {
  const box = $('#bunker-body');
  const v = state.bunker;
  if (!box || !v) return;
  const net = v.offlineMode ? `<span class="badge warn">✈️ ${esc(t('bunker.net.offlineMode'))}</span>` : v.online === false ? `<span class="badge bad">🔴 ${esc(v.downSince ? t('bunker.net.downFor', { time: duration(Date.now() - v.downSince) }) : t('bunker.net.down'))}</span>` : v.online ? `<span class="badge ok">🟢 ${esc(t('bunker.net.up'))}</span>` : '';
  const head = `<div class="box bk-status${v.ready ? ' ready' : ''}">
      <div class="gx-top"><div><b>${esc(bunkerHead(v))}</b>
        <small>${esc(v.missing && v.missingWhy !== 'bunker.needNode' ? t('bunker.missingHint') : v.ready ? t(`bunker.mode.${v.mode}.hint`) : t('bunker.why'))}</small></div>${net}</div>
      <ul class="checks bk-checks">${bunkerChecksHtml(v)}</ul>
      ${v.missing && v.copy?.here && !v.copy.inUse ? `<div class="row bk-usecopy"><span class="note" style="margin:0">${esc(t('bunker.copy.canUse', { dir: v.copy.dir }))}</span><button type="button" class="primary" data-bunker="use-copy">🗂️ ${esc(t('bunker.copy.use'))}</button></div>` : ''}
      <label class="own-minutes">${esc(t('bunker.modeLabel'))} <select data-bunker="mode">${['auto', 'always', 'off'].map((m) => `<option value="${m}" ${m === v.mode ? 'selected' : ''}>${esc(t(`bunker.mode.${m}`))}</option>`).join('')}</select></label>
    </div>`;
  // the drives
  const drives = state.bunkerDrives || [];
  const best = drives.filter((d) => d.measured && d.free > 20e9).sort((a, b) => a.measured.syncMs - b.measured.syncMs)[0];
  const driveRows = drives.filter((d) => d.total > 1e9).map((d) => {
    const m = d.measured;
    const used = Math.round(((d.total - d.free) / d.total) * 100);
    return `<div class="bk-drive${d.bunker ? ' on' : ''}">
      <div class="bk-drive-name"><b>💽 ${esc(d.path)}</b>${d.app ? `<span class="badge">${esc(t('bunker.drive.app'))}</span>` : ''}${d.bunker ? `<span class="badge ok">🛡️ ${esc(t('bunker.drive.bunker'))}</span>` : ''}${d.spare ? `<span class="badge">${esc(t('bunker.drive.spare'))}</span>` : ''}${best && best.path === d.path && !d.bunker ? `<span class="badge violet">★ ${esc(t('bunker.drive.best'))}</span>` : ''}</div>
      <div class="bk-bar" title="${esc(t('bunker.drive.free', { free: bkSize(d.free), total: bkSize(d.total) }))}"><span style="width:${used}%"></span></div>
      <small>${esc(t('bunker.drive.free', { free: bkSize(d.free), total: bkSize(d.total) }))}${m ? ` · ${KIND_ICON[m.kind] || ''} ${esc(t(`bunker.kind.${m.kind}`))} · ${esc(t('bunker.drive.measured', { ms: m.syncMs, mbs: m.seqMBs }))}` : ''}</small>
      <div class="row bk-drive-do">
        <button type="button" data-bunker="measure" data-drive="${esc(d.path)}">⏱️ ${esc(m ? t('bunker.drive.again') : t('bunker.drive.measure'))}</button>
        ${d.bunker ? '' : `<button type="button" class="${best && best.path === d.path ? 'primary' : ''}" data-bunker="use" data-drive="${esc(d.path)}">🛡️ ${esc(t('bunker.drive.use'))}</button>`}
        ${d.bunker || d.spare || !v.dir ? '' : `<button type="button" class="ghost" data-bunker="spare" data-drive="${esc(d.path)}">${esc(t('bunker.drive.useSpare'))}</button>`}
      </div>
    </div>`;
  }).join('');
  const drivesBox = `<h3>💽 ${esc(t('bunker.drives'))}</h3>
    <p class="note">${esc(t('bunker.drivesHint'))}</p>
    <div class="bk-drives">${driveRows || `<p class="empty">${esc(t('local.checking'))}</p>`}</div>
    <form class="row own-read" data-bunker-form="dir"><input type="text" name="dir" placeholder="${esc(t('bunker.dirPh'))}" aria-label="${esc(t('bunker.dirPh'))}" value="${esc(v.dir || '')}" /><button type="submit">${esc(t('bunker.dirUse'))}</button></form>
    ${copyBox(v)}
    ${v.dir ? `<small class="note">${esc(t('bunker.dirNow', { dir: v.dir }))}${v.space ? ` · ${esc(t('bunker.drive.free', { free: bkSize(v.space.free), total: bkSize(v.space.total) }))}` : ''}${v.spareDir ? ` · ${esc(t('bunker.spareNow', { dir: v.spareDir }))}` : ''}</small>` : ''}`;
  // the packs: the kit, and those added
  const added = new Map(v.packs.map((p) => [p.name, p]));
  const kit = state.bunkerKit;
  // the room left once the packs already added are in (each with its part of the index), as the server counts it
  const INDEX_SHARE = 0.35;
  const toCome = v.packs.filter((p) => p.state !== 'ready').reduce((n, p) => n + Math.max(0, (p.size || 0) - (p.have || 0)) + (p.size || 0) * INDEX_SHARE, 0);
  const free = Math.max(0, (v.space?.free || 0) + (v.spareSpace?.free || 0) - toCome);
  const olderHere = (i) => v.packs.some((p) => p.book && p.book === i.book && (p.flavour || '') === (i.flavour || ''));
  const chosen = kit?.items?.filter((i) => !added.has(i.name) && (state.bunkerPick ? state.bunkerPick.has(i.name) : i.pick && !olderHere(i))) || [];
  const chosenSize = chosen.reduce((n, i) => n + i.size, 0);
  const kitRows = (kit?.items || []).length ? PACK_GROUPS.map((g) => {
    const items = kit.items.filter((i) => i.group === g);
    if (!items.length) return '';
    return `<h4>${esc(t(`bunker.group.${g}`))}</h4>${items.map((i) => {
      const have = added.get(i.name);
      const older = !have && v.packs.find((p) => p.book && p.book === i.book && (p.flavour || '') === (i.flavour || ''));
      const on = !have && (state.bunkerPick ? state.bunkerPick.has(i.name) : i.pick && !older);
      return `<label class="bk-pack${have ? ' have' : ''}"><input type="checkbox" data-bunker="pick" value="${esc(i.name)}" ${on ? 'checked' : ''} ${have ? 'disabled' : ''} />
        <span><b>${esc(i.title)}</b> <small>${esc(langName(i.language))}${i.flavour ? ` · ${esc(i.flavour)}` : ''}</small><small>${esc(t(`bunker.pack.${i.book}`, {}) !== `bunker.pack.${i.book}` ? t(`bunker.pack.${i.book}`) : i.description || '')}</small></span>
        <span class="bk-size">${esc(bkSize(i.size))}${have ? `<small>${esc(t('bunker.added'))}</small>` : older ? `<small>${esc(t('bunker.olderHere'))}</small>` : ''}</span></label>`;
    }).join('')}`;
  }).join('') : kit?.error ? `<p class="note">⚠️ ${esc(t(kit.error))}</p>` : `<p class="empty">${esc(t('local.checking'))}</p>`;
  const packsBox = `<h3>📦 ${esc(t('bunker.kit'))}</h3>
    <p class="note">${esc(t('bunker.kitHint'))}${kit?.offline ? ` ${esc(t('bunker.kitOffline'))}` : ''}</p>
    <div class="bk-kit">${kitRows}</div>
    ${kit?.items?.length ? `<div class="row bk-kit-do"><span class="note" style="margin:0">${esc(t('bunker.chosen', { n: chosen.length, size: bkSize(chosenSize), free: v.dir ? bkSize(free) : '–' }))}${v.dir && chosenSize * (1 + INDEX_SHARE) > free ? ` ⚠️ ${esc(t('bunker.tooBig'))}` : ''}</span>
      <button type="button" class="primary" data-bunker="download" ${!v.dir || !chosen.length ? 'disabled' : ''}>⬇️ ${esc(t('bunker.download'))}</button></div>${v.dir ? '' : `<small class="note">${esc(t('bunker.pickDriveFirst'))}</small>`}` : ''}
    <form class="row own-read" data-bunker-form="find"><input type="text" name="q" placeholder="${esc(t('bunker.findPh'))}" aria-label="${esc(t('bunker.findPh'))}" /><button type="submit">🔎 ${esc(t('bunker.find'))}</button></form>
    ${state.bunkerFind ? `<div class="bk-found">${state.bunkerFind.length ? state.bunkerFind.map((i) => `<div class="bk-pack"><span><b>${esc(i.title)}</b> <small>${esc(langName(i.language))}${i.flavour ? ` · ${esc(i.flavour)}` : ''} · ${esc(i.name)}</small><small>${esc(i.description)}</small></span><span class="bk-size">${esc(bkSize(i.size))}</span>${added.has(i.name) ? `<small>${esc(t('bunker.added'))}</small>` : `<button type="button" data-bunker="add" data-name="${esc(i.name)}" ${v.dir ? '' : 'disabled'}>➕</button>`}</div>`).join('') : `<p class="empty">${esc(t('bunker.foundNone'))}</p>`}</div>` : ''}`;
  const mine = v.packs.length ? `<h3>🗄️ ${esc(t('bunker.mine'))}</h3><div class="bk-mine">${v.packs.map((p) => {
    const st = packState(p);
    const going = ['downloading', 'queued', 'waiting', 'verifying', 'indexing', 'downloaded'].includes(p.state);
    return `<div class="bk-row" data-name="${esc(p.name)}">
      <div class="bk-row-head"><b>${esc(p.title)}</b><small>${esc(langName(p.language))} · ${esc(bkSize(p.size))}${p.spare ? ` · ${esc(t('bunker.drive.spare'))}` : ''}${editionOf(p.name) ? ` · ${esc(editionOf(p.name))}` : ''}</small>${p.newer ? `<span class="badge violet">🆕 ${esc(t('bunker.newer', { date: editionOf(p.newer.name) || '' }))}</span>` : ''}</div>
      <div class="bk-bar ${st.cls}"><span style="width:${st.pct}%"></span></div>
      <small class="bk-st ${st.cls}">${esc(st.text)}</small>
      <div class="row bk-row-do">
        ${going ? `<button type="button" class="ghost" data-bunker="pause" data-name="${esc(p.name)}">⏸️ ${esc(t('bunker.pause'))}</button>` : ''}
        ${['paused', 'error', 'waiting'].includes(p.state) ? `<button type="button" data-bunker="resume" data-name="${esc(p.name)}">▶️ ${esc(t('bunker.resume'))}</button>` : ''}
        ${p.newer && !added.has(p.newer.name) ? `<button type="button" data-bunker="add" data-name="${esc(p.newer.name)}">🆕 ${esc(t('bunker.update', { size: bkSize(p.newer.size) }))}</button>` : ''}
        <button type="button" class="ghost danger" data-bunker="remove" data-name="${esc(p.name)}">🗑 ${esc(t('bunker.remove'))}</button>
      </div>
    </div>`;
  }).join('')}</div>` : '';
  // searching the library
  const sr = state.bunkerSearch;
  const searchBox = `<h3>🔎 ${esc(t('bunker.search'))}</h3>
    <form class="row own-read" data-bunker-form="search"><input type="search" name="q" placeholder="${esc(t('bunker.searchPh'))}" aria-label="${esc(t('bunker.searchPh'))}" value="${esc(sr?.q || '')}" ${v.ready ? '' : 'disabled'} /><button type="submit" ${v.ready ? '' : 'disabled'}>🔎</button></form>
    ${v.ready ? '' : `<small class="note">${esc(t('bunker.searchLater'))}</small>`}
    ${sr ? `<div class="bk-results">${sr.results.length ? sr.results.map((r) => `<button type="button" class="bk-result" data-bunker="read" data-ref="${esc(`bunker://${r.packName}/${r.path}`)}"><b>${esc(r.title)}</b><small>${esc(r.packTitle)}</small><span>${esc(r.lead || '')}</span></button>`).join('') : `<p class="empty">${esc(t('bunker.noResults'))}</p>`}<small class="note">${esc(t('bunker.searchTime', { n: sr.results.length, ms: sr.ms }))}</small></div>` : ''}`;
  // our own AI and the library
  const o = state.own;
  const pj = o?.mind?.projection;
  const perDay = Math.max(1, (o?.learnMinutes === 1440 ? 8 * 60 : o?.learnMinutes || 60) * 60);
  const days = (tokens, tps) => (tps > 0 ? Math.max(1, Math.round(tokens / (tps * perDay))) : 0);
  const ownBox2 = o ? `<h3>🌱 ${esc(t('bunker.own'))}</h3>
    <div class="box bk-own">
      <p class="note">${esc(t('bunker.ownHint'))}</p>
      <label class="own-minutes">${esc(t('bunker.feed'))} <select data-bunker="feed">${FEEDS.map((n) => `<option value="${n}" ${n === o.library?.feed ? 'selected' : ''}>${esc(n ? t('bunker.feedN', { n: n / 1e6 }) : t('bunker.feed0'))}</option>`).join('')}</select></label>
      <small class="note">${esc(o.library?.docs ? t('bunker.fed', { n: o.library.docs.toLocaleString(), tokens: (o.library.tokens / 1e6).toFixed(1) }) : t('bunker.notFed'))}${o.library?.whole ? ` ${esc(t('bunker.fedWhole'))}` : ''}</small>
      ${pj ? `<p class="note">📈 ${esc(t('bunker.grow', { stage: t(`own.stage.${pj.stageName}`), params: (pj.params / 1e6).toFixed(1), until: (pj.untilGrow / 1e6).toFixed(1), days1: days(pj.untilGrow, o.mind.tps) || '?', days2: days(pj.toLearn, pj.tps) || '?' }))}</p>` : ''}
      <p class="note bk-honest">ℹ️ ${esc(t('bunker.honest', { biggest: ((o.mind?.biggest || 32e6) / 1e6).toFixed((o.mind?.biggest || 32e6) < 10e6 ? 1 : 0) }))}</p>
    </div>` : '';
  setHtml(box, `${head}${drivesBox}${packsBox}${mine}${searchBox}${ownBox2}`);
  state.bunkerShape = bunkerShape(v);
}

async function bunkerAction(el) {
  const what = el.dataset.bunker;
  const v = state.bunker;
  try {
    if (what === 'measure') {
      el.disabled = true;
      el.textContent = `⏳ ${t('bunker.drive.measuring')}`;
      const m = await api('/api/bunker/measure', { method: 'POST', body: { drive: el.dataset.drive } });
      toast(t('bunker.drive.result', { kind: t(`bunker.kind.${m.kind}`), ms: m.syncMs, mbs: m.seqMBs }));
    }
    if (what === 'use' || what === 'spare') {
      state.bunker = await api('/api/bunker', { method: 'PUT', body: { [what === 'use' ? 'dir' : 'spareDir']: el.dataset.drive } });
      toast(t(what === 'use' ? 'bunker.dirSet' : 'bunker.spareSet', { dir: what === 'use' ? state.bunker.dir : state.bunker.spareDir }), { gold: what === 'use' });
    }
    if (what === 'download') {
      const names = [...document.querySelectorAll('[data-bunker="pick"]:checked:not(:disabled)')].map((x) => x.value);
      const res = await api('/api/bunker/packs', { method: 'POST', body: { names } });
      state.bunker = res.view;
      state.bunkerPick = new Set();
      toast(t('bunker.queued', { n: res.added.length }), { gold: true });
    }
    if (what === 'copy') {
      state.bunker = await api('/api/bunker/copy', { method: 'POST', body: {} });
      toast(t('bunker.copy.started'));
    }
    if (what === 'use-copy') {
      state.bunker = await api('/api/bunker', { method: 'PUT', body: { dir: state.bunker.copy.dir } });
      toast(t('bunker.copy.using'), { gold: true });
    }
    if (what === 'add') {
      const res = await api('/api/bunker/packs', { method: 'POST', body: { names: [el.dataset.name] } });
      state.bunker = res.view;
    }
    if (what === 'pause' || what === 'resume') state.bunker = await api(`/api/bunker/packs/${encodeURIComponent(el.dataset.name)}/${what}`, { method: 'POST', body: {} });
    if (what === 'remove') {
      if (!armed(`bunker-remove-${el.dataset.name}`, el)) return;
      state.bunker = await api(`/api/bunker/packs/${encodeURIComponent(el.dataset.name)}`, { method: 'DELETE' });
    }
    if (what === 'read') {
      const a = await api(`/api/bunker/read?ref=${encodeURIComponent(el.dataset.ref)}`);
      return showViewer(a.title, `<p class="note">${esc(t('bunker.fromPack', { pack: a.pack }))} · <code>${esc(a.ref)}</code></p><div class="md">${markdown(a.text.slice(0, 60_000))}</div>`);
    }
  } catch (err) {
    toast(`${t(err.message)}${err.detail ? ` (${String(err.detail).slice(0, 120)})` : ''}`);
  }
  void v;
  loadBunker();
}

document.addEventListener('click', (e) => {
  const el = e.target.closest?.('#bunker-body [data-bunker]');
  if (!el || el.tagName === 'SELECT' || el.type === 'checkbox') return;
  e.preventDefault();
  bunkerAction(el);
});
document.addEventListener('change', async (e) => {
  const el = e.target.closest?.('#bunker-body [data-bunker]');
  if (!el) return;
  try {
    if (el.dataset.bunker === 'pick') {
      state.bunkerPick = new Set([...document.querySelectorAll('[data-bunker="pick"]:checked:not(:disabled)')].map((x) => x.value));
      return renderBunkerBody();
    }
    if (el.dataset.bunker === 'mode') state.bunker = await api('/api/bunker', { method: 'PUT', body: { mode: el.value } });
    if (el.dataset.bunker === 'copy-auto') state.bunker = await api('/api/bunker', { method: 'PUT', body: { copyAuto: el.checked } });
    if (el.dataset.bunker === 'feed') {
      state.own = await api('/api/own', { method: 'PUT', body: { libraryFeed: Number(el.value) } });
      if (state.growth) state.growth.own = state.own;
    }
    toast(t('settings.saved'));
    el.blur();
    renderBunkerBody();
  } catch (err) {
    toast(t(err.message));
  }
});
document.addEventListener('submit', async (e) => {
  const form = e.target.closest?.('[data-bunker-form]');
  if (!form) return;
  e.preventDefault();
  const kind = form.dataset.bunkerForm;
  const button = form.querySelector('button');
  try {
    button.disabled = true;
    if (kind === 'dir') {
      state.bunker = await api('/api/bunker', { method: 'PUT', body: { dir: form.dir.value } });
      toast(t('bunker.dirSet', { dir: state.bunker.dir }), { gold: true });
      return loadBunker();
    }
    if (kind === 'find') {
      state.bunkerFind = (await api(`/api/bunker/find?q=${encodeURIComponent(form.q.value)}`)).items;
    }
    if (kind === 'search') {
      const q = form.q.value.trim();
      if (!q) return;
      const res = await api(`/api/bunker/search?q=${encodeURIComponent(q)}`);
      state.bunkerSearch = { q, ...res };
    }
    renderBunkerBody();
  } catch (err) {
    toast(`${t(err.message)}${err.detail ? ` (${String(err.detail).slice(0, 120)})` : ''}`);
  } finally {
    button.disabled = false;
  }
});

// ---------- Brain 1: Agent HQ's own brain (server/coach.js) ----------
//
// Two brains: Brain 2, the AI on this PC, does every task; Brain 1 is Agent
// HQ's own brain on Claude or Gemini, and it only checks the local AI's work
// and makes it better.

state.coach = null; // the server's coach view (no keys)
let coachForm = null; // what the user typed in the Brain 1 window: { provider, key, model, models, testing, result, error }
const SERVICE = { claude: 'Claude', gemini: 'Gemini' };
const COACH_JOBS = ['reviews', 'redo', 'playbooks', 'checkup', 'debug', 'teach'];
// How hard Brain 1 thinks (config.js COACH_EFFORTS): auto = each job its own
const COACH_EFFORTS = ['auto', 'low', 'medium', 'high', 'xhigh', 'max'];
const COACH_LEVELS = COACH_EFFORTS.slice(1);
// The level a Claude model takes (coach.js fitEffort): the one chosen, else the nearest below, else its lowest.
function fitEffortUi(level, efforts) {
  if (!Array.isArray(efforts) || !efforts.length || efforts.includes(level)) return level;
  const at = COACH_LEVELS.indexOf(level);
  const below = efforts.filter((e) => COACH_LEVELS.indexOf(e) <= at).sort((a, b) => COACH_LEVELS.indexOf(b) - COACH_LEVELS.indexOf(a));
  return below[0] || [...efforts].sort((a, b) => COACH_LEVELS.indexOf(a) - COACH_LEVELS.indexOf(b))[0];
}
// What the chosen level means for Brain 1's service and model, in one line.
function coachEffortNote(v) {
  const e = v.effort || 'auto';
  if (e === 'auto') return t('coach.effort.autoHint');
  const parts = [t('coach.effortHint')];
  if (v.provider === 'gemini' && ['xhigh', 'max'].includes(e)) parts.push(t('coach.effortGemini'));
  if (v.provider === 'claude') {
    const m = (v.models || []).find((x) => x.id === v.model);
    const fit = fitEffortUi(e, m?.efforts);
    if (fit !== e) parts.push(t('coach.effortFits', { model: coachModelName(v), level: t(`coach.effort.${fit}`) }));
  }
  return parts.join(' ');
}

const coachModelName = (v, id = v?.model) => (v?.models || []).find((m) => m.id === id)?.name || id || '';

function coachEvent(data) {
  if (data?.view) state.coach = data.view;
  if (data?.checkup) toast(`🩺 <b>${esc(t('brains.checkupDone', { model: modelName(data.checkup.model) }))}</b>`, { gold: true, html: true });
  if (state.growth && state.coach) state.growth.coach = { ...state.coach };
  if (state.view.name === 'training') renderGrowth();
  if ($('#coach')?.open) renderCoach();
  if (state.view.name === 'chat') renderChatParts();
}

// Brain 1's check of a result, on the result itself.
function checkLine(c) {
  const better = c.score < 9 && c.better ? `<small>➕ ${esc(c.better)}</small>` : '';
  return `<div class="rh-check" title="${esc(t(c.late ? 'check.byLate' : 'check.by', { model: c.model || '' }))}">
    <b class="sc s${Math.round(c.score / 2.5)}">${c.score}</b>
    <span><b>🧠 ${esc(t('check.line', { score: c.score }))}</b>${c.before ? `<small>🔁 ${esc(t('check.redone', { before: c.before, score: c.score }))}</small>` : ''}${better}</span>
  </div>`;
}

// The Training page: the two brains side by side, and Brain 1's latest check-up.
function brainsBox(g) {
  if (!features.coach) return '';
  const v = g.coach || state.coach;
  if (!v) return '';
  const run = v.running;
  const service = SERVICE[v.provider] || '';
  const sp = g.speed?.profile;
  const b2 = [t('brains.b2Does'), sp?.tps ? t('speed.tps', { tps: sp.tps }) : '', g.team?.reviews ? t('brains.score', { score: g.team.score }) : ''].filter(Boolean).join(' · ');
  const state1 = !v.provider ? t('brains.offHint')
    : v.on ? `${t('brains.b1Jobs')} · ${t('brains.today', { n: v.today.calls, max: v.perDay })}`
      : t('coach.status.problem', { service, why: t(v.problem) });
  const running = run ? `<div class="gx-running">⏳ ${esc(run.kind === 'checkup' ? t('brains.running.checkup') : t(`brains.running.${run.kind}`, { name: agentById(run.agentId)?.name || '' }))}</div>` : '';
  const c = v.checkups?.[0];
  const checkup = c ? `<div class="br-checkup">
      <div class="row" style="justify-content:space-between"><b>🩺 ${esc(t('brains.checkup', { model: modelName(c.model) }))}</b><small class="note" style="margin:0">${esc(relTime(c.at))}</small></div>
      <p>${esc(c.summary)}</p>
      ${c.strengths.length || c.weaknesses.length ? `<div class="br-cols">
        ${c.strengths.length ? `<div><h4>✅ ${esc(t('brains.strengths'))}</h4><ul>${c.strengths.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
        ${c.weaknesses.length ? `<div><h4>⚠️ ${esc(t('brains.weaknesses'))}</h4><ul>${c.weaknesses.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
      </div>` : ''}
      ${c.advice.length ? `<h4>💡 ${esc(t('brains.advice'))}</h4><ul>${c.advice.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
    </div>` : v.on && v.jobs.checkup ? `<p class="note" style="margin:0">${esc(t('brains.noCheckup'))}</p>` : '';
  const notes = v.notes?.length ? `<h4>📝 ${esc(t('brains.notes'))}</h4><ul class="br-notes">${v.notes.map((n, i) => `<li><span>${esc(n)}</span><button type="button" class="ghost icon" data-growth="note-del" data-n="${i}" title="${esc(t('brains.noteDel'))}" aria-label="${esc(t('brains.noteDel'))}">✕</button></li>`).join('')}</ul>` : '';
  // Brain 3: our own AI, once it has read 10 million tokens (until then, how far it is)
  const own = features.own ? g.own || state.own : null;
  const b3v = own?.on ? own.brain3 : null;
  const b3 = b3v ? `<div class="br br3${b3v.is ? ' on' : ''}">
        <span class="br-tag">${esc(t('brains.b3'))}</span>
        <b>${esc(b3v.is ? `${t(`own.stage.${own.mind?.stageName || 'seed'}`)} · v${own.mind?.version || ''}` : t('brains.b3Soon'))}</b>
        <small>${esc(b3v.is ? t('brains.b3Does') : t('own.brain3.progress', { n: bigNumber(b3v.tokens), of: bigNumber(b3v.at) }))}</small>
        ${b3v.is ? '' : `<div class="own-bar"><i style="width:${Math.min(100, Math.round((b3v.tokens / b3v.at) * 100))}%"></i></div>`}
      </div>` : '';
  return `<div class="box growth brains">
    <div class="gx-top"><div><b>🧠 ${esc(t(b3 ? 'brains.title3' : 'brains.title'))}</b><small>${esc(t(b3 ? 'brains.hint3' : 'brains.hint'))}</small></div></div>
    <div class="br-pair${b3 ? ' trio' : ''}">
      <div class="br br1${v.on ? ' on' : ''}${v.provider && !v.on ? ' warn' : ''}">
        <span class="br-tag">${esc(t('brains.b1'))}</span>
        <b>${esc(v.provider ? `${service} · ${coachModelName(v)}` : t('brains.off'))}</b>
        <small>${esc(state1)}</small>
        ${running}
        <div class="row gx-actions">
          <button type="button" class="${v.provider ? '' : 'primary'}" data-growth="coach">🧠 ${esc(v.provider ? t('brains.settings') : t('brains.connect'))}</button>
          ${v.provider ? `<button type="button" data-growth="checkup" ${!v.on || !v.jobs.checkup || run ? 'disabled' : ''}>🩺 ${esc(t('brains.checkupNow'))}</button>` : ''}
        </div>
      </div>
      <div class="br br2 on">
        <span class="br-tag">${esc(t('brains.b2'))}</span>
        <b>${esc(modelName(g.model) || t('training.local'))}</b>
        <small>${esc(b2)}</small>
      </div>
      ${b3}
    </div>
    ${checkup}
    ${notes}
  </div>`;
}

async function openCoach() {
  if (!features.coach) return;
  const v = state.coach || {};
  coachForm = { provider: v.provider || 'claude', key: '', model: v.model || '', models: v.models || [], testing: false, result: null, error: '' };
  const dlg = $('#coach');
  renderCoach();
  if (!dlg.open) dlg.showModal();
  try {
    state.coach = await api('/api/coach');
    renderCoach();
  } catch {
    // the window works with what it has
  }
}

function renderCoach() {
  const dlg = $('#coach');
  const v = state.coach || { keys: {}, jobs: {}, today: { calls: 0, input: 0, output: 0 }, days: [], perDay: 100 };
  const f = coachForm || { provider: 'claude', models: [] };
  const service = SERVICE[f.provider];
  const here = v.provider === f.provider;
  const status = !v.provider ? `<p class="coach-status off">○ ${esc(t('coach.status.off'))}</p>`
    : v.on ? `<p class="coach-status on">● ${esc(t('coach.status.on', { service: SERVICE[v.provider], model: coachModelName(v) }))}</p>`
      : `<p class="coach-status warn">● ${esc(t('coach.status.problem', { service: SERVICE[v.provider], why: t(v.problem) }))}</p>`;
  const models = f.models.length ? f.models : here && v.model ? [{ id: v.model, name: coachModelName(v) }] : [];
  const top = Math.max(1, ...(v.days || []).map((d) => d.calls));
  const result = f.error ? `<p class="note bad">⚠️ ${esc(t(f.error))}${f.detail ? ` <small>${esc(String(f.detail).slice(0, 200))}</small>` : ''}</p>`
    : f.result ? `<p class="note ok">✅ ${esc(t('coach.connected', { service: SERVICE[f.result.provider], model: coachModelName({ models: f.models }, f.result.model), sec: (f.result.ms / 1000).toFixed(1) }))}</p>` : '';
  setHtml(dlg, `<form method="dialog" class="dialog-body" id="coach-form">
      <h2>🧠 ${esc(t('coach.title'))}</h2>
      <p class="hint" style="margin-top:6px">${esc(t('coach.hint'))}</p>
      ${status}
      <h3>1. ${esc(t('coach.service'))}</h3>
      <div class="coach-services">${['claude', 'gemini'].map((p) => `<label class="coach-service${f.provider === p ? ' on' : ''}"><input type="radio" name="provider" value="${p}" ${f.provider === p ? 'checked' : ''} /><b>${esc(t(`coach.${p}`))}</b><small>${esc(t(`coach.about.${p}`))}</small>${v.keys?.[p] ? `<span class="badge ok">🔑 ${esc(t('coach.hasKey'))}</span>` : ''}</label>`).join('')}</div>
      <h3>2. ${esc(t('coach.key'))}</h3>
      <input type="password" name="key" autocomplete="off" spellcheck="false" placeholder="${esc(v.keys?.[f.provider] ? t('coach.keySaved') : t('coach.keyPh'))}" value="${esc(f.key || '')}" />
      <p class="note">${esc(t(`coach.keyWhere.${f.provider}`))} ${esc(t('coach.keyLocal'))}</p>
      <h3>3. ${esc(t('coach.model'))}</h3>
      <div class="row" style="gap:6px">
        <select name="model" style="flex:1;min-width:0" ${models.length ? '' : 'disabled'}>${models.length ? models.map((m) => `<option value="${esc(m.id)}" ${m.id === f.model ? 'selected' : ''}>${esc(m.name && m.name !== m.id ? `${m.name} (${m.id})` : m.id)}</option>`).join('') : `<option>${esc(t('coach.modelFirst'))}</option>`}</select>
        <button type="button" data-coach="models" ${f.testing ? 'disabled' : ''}>↻ ${esc(t('coach.loadModels'))}</button>
      </div>
      <p class="note">${esc(t(`coach.modelHint.${f.provider}`))}</p>
      <div class="row" style="margin-top:8px"><span>${result}</span><button type="button" class="primary" data-coach="connect" ${f.testing ? 'disabled' : ''}>${esc(f.testing ? t('coach.connecting') : t('coach.connect', { service }))}</button></div>
      ${v.provider === 'claude' && v.fallbacks ? `<p class="note">🛟 ${esc(t('coach.fallbacks'))}</p>` : ''}
      <h3>4. ${esc(t('coach.effort'))}</h3>
      <div class="coach-efforts" role="radiogroup" aria-label="${esc(t('coach.effort'))}">${COACH_EFFORTS.map((e) => `<label><input type="radio" name="effort" value="${e}" ${(v.effort || 'auto') === e ? 'checked' : ''} /><span>${esc(t(`coach.effort.${e}`))}</span></label>`).join('')}</div>
      <p class="note">${esc(coachEffortNote(v))}</p>
      <h3>${esc(t('coach.jobs'))}</h3>
      <div class="gx-settings" id="coach-jobs">${COACH_JOBS.map((k) => `<label class="ability"><input type="checkbox" name="job-${k}" ${v.jobs?.[k] !== false ? 'checked' : ''} /><span>${esc(t(`coach.job.${k}`))}<small>${esc(t(`coach.job.${k}.hint`, { n: v.redoBelow || 5 }))}</small></span></label>`).join('')}</div>
      <div class="row" style="margin-top:8px;flex-wrap:wrap;align-items:flex-end">
        <div style="flex:0 1 180px"><label for="coach-per-day" style="margin-top:0">${esc(t('coach.perDay'))}</label><input id="coach-per-day" name="perDay" type="number" min="5" max="2000" step="5" value="${esc(String(v.perDay || 100))}" /></div>
        <p class="note" style="flex:1 1 220px;margin:0">${esc(t('coach.perDayHint'))}</p>
      </div>
      <h3>${esc(t('coach.usage'))}</h3>
      <div class="sp-chart" role="img" aria-label="${esc(t('coach.usage'))}">${(v.days || []).map((d) => `<span class="sp-bar${d.calls ? '' : ' none'}" title="${esc(`${fmtDate(new Date(`${d.date}T12:00:00`).getTime(), { day: 'numeric', month: 'short' })}: ${d.calls}`)}"><i style="height:${d.calls ? Math.max(6, Math.round((d.calls / top) * 100)) : 2}%"></i></span>`).join('')}</div>
      <p class="note">${esc(t('coach.usageToday', { calls: v.today.calls, input: v.today.input.toLocaleString(), output: v.today.output.toLocaleString() }))}</p>
      <div class="box coach-privacy">
        <b>🔒 ${esc(t('coach.privacy.title'))}</b>
        <ul>${['tasks', 'lessons', 'checkup', 'debug'].map((k) => `<li>${esc(t(`coach.privacy.${k}`))}</li>`).join('')}</ul>
        <small>${esc(t('coach.privacy.not'))}</small>
      </div>
    </form>
    <div class="dialog-foot">
      ${v.provider ? `<button type="button" class="danger" data-coach="forget">${esc(t('coach.forget'))}</button><button type="button" data-coach="disconnect">${esc(t('coach.disconnect'))}</button>` : ''}
      <span class="spacer"></span>
      <button type="button" class="primary" data-coach="close">${esc(t('settings.close'))}</button>
    </div>`);
}

async function coachAction(act) {
  const what = act.dataset.coach;
  const dlg = $('#coach');
  const form = $('#coach-form');
  if (form) Object.assign(coachForm, { key: form.key.value.trim(), model: form.model.disabled ? coachForm.model : form.model.value });
  if (what === 'close') return dlg.close();
  if (what === 'models' || what === 'connect') {
    Object.assign(coachForm, { testing: true, error: '', detail: '', result: null });
    renderCoach();
    try {
      if (what === 'models') {
        const res = await api('/api/coach/models', { method: 'POST', body: { provider: coachForm.provider, key: coachForm.key } });
        coachForm.models = res.models;
        if (!res.models.some((m) => m.id === coachForm.model)) coachForm.model = res.models[0]?.id || '';
      } else {
        const res = await api('/api/coach/connect', { method: 'POST', body: { provider: coachForm.provider, key: coachForm.key, model: coachForm.model } });
        Object.assign(coachForm, { result: res, models: res.models, model: res.model, key: '' });
        state.coach = res.view;
        toast(`🧠 ${t('coach.connected', { service: SERVICE[res.provider], model: coachModelName({ models: res.models }, res.model), sec: (res.ms / 1000).toFixed(1) })}`, { gold: true });
        play('achievement');
      }
    } catch (err) {
      Object.assign(coachForm, { error: err.message, detail: err.detail || '' });
    }
    coachForm.testing = false;
    renderCoach();
    if (state.view.name === 'training') loadGrowth();
    return;
  }
  if (what === 'disconnect' || what === 'forget') {
    try {
      state.coach = await api('/api/coach/disconnect', { method: 'POST', body: { forget: what === 'forget' } });
      toast(t('coach.disconnected'));
      Object.assign(coachForm, { result: null, error: '', key: '' });
      renderCoach();
      if (state.view.name === 'training') loadGrowth();
    } catch (err) {
      toast(t(err.message));
    }
  }
}

// The Brain 1 window: its buttons, the service choice, the switches.
document.addEventListener('click', (e) => {
  const act = e.target.closest('#coach [data-coach]');
  if (act) {
    e.preventDefault();
    coachAction(act);
  }
});
document.addEventListener('change', async (e) => {
  const form = e.target.closest('#coach-form');
  if (!form || !coachForm) return;
  if (e.target.name === 'provider') {
    const v = state.coach || {};
    Object.assign(coachForm, { provider: e.target.value, key: '', model: v.provider === e.target.value ? v.model : '', models: v.provider === e.target.value ? v.models || [] : [], result: null, error: '' });
    return renderCoach();
  }
  if (e.target.name === 'model') {
    coachForm.model = e.target.value;
    // a connected service: another model is saved at once
    if (state.coach?.provider === coachForm.provider) {
      try {
        state.coach = await api('/api/coach/settings', { method: 'PUT', body: { model: e.target.value } });
        toast(t('coach.saved'));
      } catch (err) {
        toast(t(err.message));
      }
    }
    return;
  }
  if (e.target.name === 'effort') {
    try {
      state.coach = await api('/api/coach/settings', { method: 'PUT', body: { effort: e.target.value } });
      toast(t('coach.effortSaved', { level: t(`coach.effort.${state.coach.effort || 'auto'}`) }));
      renderCoach();
    } catch (err) {
      toast(t(err.message));
    }
    return;
  }
  if (e.target.name.startsWith('job-') || e.target.name === 'perDay') {
    try {
      state.coach = await api('/api/coach/settings', { method: 'PUT', body: { jobs: Object.fromEntries(COACH_JOBS.map((k) => [k, form[`job-${k}`].checked])), perDay: Number(form.perDay.value) || 100 } });
      toast(t('coach.saved'));
    } catch (err) {
      toast(t(err.message));
    }
  }
});
$('#coach')?.addEventListener('close', () => {
  coachForm = null;
});
// Enter in the key field tests and connects; the form itself never closes the window
document.addEventListener('submit', (e) => {
  if (e.target.id === 'coach-form') e.preventDefault();
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || !e.target.matches?.('#coach input[name="key"]')) return;
  e.preventDefault();
  const go = $('#coach [data-coach="connect"]');
  if (go && !go.disabled) coachAction(go);
});

// ---------- Debug with AI for a screen (server/debugger.js) ----------

state.debug = {}; // key ('results', 'agent:nova'…) -> { report, running }
let debugOpen = null; // the screen the debug window is about: { section, agentId, key }
let debugPoll = null;
const DEBUG_TITLES = {
  localai: 'localai.title', team: 'team.title', live: 'live.title', results: 'results.title', questlog: 'quest.title', engine: 'engine.title',
  missions: 'missions.title', research: 'research.title', training: 'training.title', usage: 'usage.title', library: 'library.title',
  records: 'records.title', connections: 'conn.title', settings: 'settings.title', upgrade: 'upgrade.title',
};
const debugKey = (section, agentId) => (section === 'agent' ? `agent:${agentId}` : section);

// The "Debug with AI" button of a screen.
function debugBtn(section, agentId = '') {
  if (!features.debugger) return '';
  return `<button type="button" class="ghost debug-btn" data-debug="${section}"${agentId ? ` data-agent-id="${esc(agentId)}"` : ''} title="${esc(t('dbg.button.hint'))}">${icon('research')} <span>${esc(t('debug.button'))}</span></button>`;
}

function debugTitle(section, agentId) {
  return section === 'agent' ? t('dbg.agentTitle', { name: agentById(agentId)?.name || agentId }) : t(DEBUG_TITLES[section] || section);
}

// Opens the debug window of a screen: the last report at once, and a new look.
async function openDebug(section, agentId = '') {
  const key = debugKey(section, agentId);
  debugOpen = { section, agentId, key };
  const dlg = $('#debugger');
  try {
    const r = await api(`/api/debug/${section}${section === 'agent' ? `?agent=${encodeURIComponent(agentId)}` : ''}`);
    state.debug[key] = { report: r.report, running: r.running };
  } catch {
    // shown when the new one comes
  }
  renderDebug();
  if (!dlg.open) dlg.showModal();
  startDebug();
}

async function startDebug() {
  if (!debugOpen) return;
  const { section, agentId, key } = debugOpen;
  try {
    await api(`/api/debug/${section}`, { method: 'POST', body: { agentId } });
    state.debug[key] = { ...(state.debug[key] || {}), running: state.debug[key]?.running || { at: Date.now(), step: 'checks' } };
  } catch (err) {
    toast(t(err.message));
  }
  renderDebug();
  // in case a live update gets lost: a look every few seconds while it runs
  clearInterval(debugPoll);
  debugPoll = setInterval(async () => {
    const open = $('#debugger').open && debugOpen?.key === key;
    if (!open || !state.debug[key]?.running) return clearInterval(debugPoll);
    try {
      const r = await api(`/api/debug/${section}${section === 'agent' ? `?agent=${encodeURIComponent(agentId)}` : ''}`);
      state.debug[key] = { report: r.report || state.debug[key].report, running: r.running };
      renderDebug();
    } catch {
      // the next look
    }
  }, 4000);
}

// A "debug" event: a screen's checks are in, the AI thinks, or its report is done.
function debugEvent(data) {
  const cur = state.debug[data.key] || {};
  state.debug[data.key] = { report: data.report !== undefined ? data.report : cur.report, running: 'running' in data ? data.running : cur.running };
  if ($('#debugger').open && debugOpen?.key === data.key) renderDebug();
  else if (data.report && !data.running && !data.report.pending && cur.running) toast(`🐞 ${esc(t('dbg.ready', { place: debugTitle(data.report.section, data.report.agentId) }))}`, { html: true });
}

// A check's values, readable: error codes and the local AI's state in words.
function debugVars(vars = {}) {
  const out = {};
  for (const [k, v] of Object.entries(vars)) {
    if (typeof v === 'string' && /^(err|local|host|upgrade|conn|debug|doctor|coach)\./.test(v)) out[k] = t(v);
    else if (k === 'phase') out[k] = t(`dbg.phase.${v}`);
    else if (k === 'why') out[k] = t(/^[a-z]+$/.test(v) && ['resting', 'noModel', 'paused', 'hours', 'waiting'].includes(v) ? `dbg.why.${v}` : `dbg.phase.${v}`);
    else out[k] = v;
  }
  return out;
}

function fixLabel(fix) {
  const i = fix.indexOf(':');
  const kind = i < 0 ? fix : fix.slice(0, i);
  const arg = i < 0 ? '' : fix.slice(i + 1);
  if (kind === 'pull') return t('localai.getAndUse', { model: arg });
  if (kind === 'use') return t('localai.useModel', { model: arg });
  if (kind === 'wake') return t('dbg.fix.wake', { name: agentById(arg)?.name || arg });
  if (kind === 'train') return t('dbg.fix.train', { name: agentById(arg)?.name || arg });
  if (kind === 'open') return t('dbg.fix.open', { place: t(DEBUG_TITLES[arg] || arg) });
  return { install: t('host.action.setup'), start: t('host.action.start'), update: t('upgrade.open'), settings: t('top.settings'), key: t('localais.title'), tune: t('speed.tune'), coach: t('brains.settings'), checkup: t('brains.checkupNow') }[kind] || t(`dbg.fix.${kind}`);
}

function fixButton(fix) {
  if (!fix) return '';
  if (fix === 'download') return '<a class="button-link" href="https://ollama.com/download" target="_blank" rel="noopener noreferrer">ollama.com/download</a>';
  return `<button type="button" data-dbg="fix" data-fix="${esc(fix)}">${esc(fixLabel(fix))}</button>`;
}

function renderDebug() {
  const dlg = $('#debugger');
  if (!debugOpen) return;
  const { section, agentId, key } = debugOpen;
  const { report, running } = state.debug[key] || {};
  const sec = running ? Math.max(0, Math.round((Date.now() - running.at) / 1000)) : 0;
  const status = running ? t(running.step === 'ai' ? 'dbg.thinking' : running.step === 'queued' ? 'dbg.queued' : 'dbg.checking', { sec }) : '';
  const checks = report?.checks || [];
  const fresh = report && !(running && !report.pending); // not the last report while a new look runs
  // the AI's fix buttons that the checks don't show already
  const aiFixes = (report?.fixes || []).filter((f) => !checks.some((c) => c.level !== 'ok' && c.fix === f));
  const aiPart = report?.text
    ? `<div class="box md debug-report">${markdown(report.text)}</div>
       ${aiFixes.length ? `<div class="row dbg-fixes"><span class="note" style="margin:0">${esc(t('dbg.aiFixes'))}</span>${aiFixes.map(fixButton).join('')}</div>` : ''}
       <small class="note">${esc(report.by && report.by !== 'local' ? t('dbg.byCoach', { model: report.model || '', sec: Math.round((report.aiMs || 0) / 1000) }) : t('dbg.byModel', { model: modelName(report.model || ''), sec: Math.round((report.aiMs || 0) / 1000) }))}</small>`
    : report?.aiError
      ? `<p class="note">⚠️ ${esc(t(report.aiError))}${report.aiDetail ? ` <small>${esc(report.aiDetail)}</small>` : ''}</p>`
      : report?.pending || running ? `<p class="note">⏳ ${esc(status || t('dbg.queued', { sec }))}</p>` : `<p class="note">${esc(t('dbg.noReport'))}</p>`;
  setHtml(dlg, `<div class="dialog-body">
      <h2>🐞 ${esc(t('dbg.title', { place: debugTitle(section, agentId) }))}</h2>
      <p class="hint" style="margin-top:6px">${esc(t('dbg.hint'))}</p>
      ${running ? `<div class="gx-running">⏳ ${esc(status)}</div>` : ''}
      <div class="${fresh ? '' : 'dbg-old'}">
        <h3>🔎 ${esc(t('dbg.checks'))}</h3>
        ${checks.length ? `<ul class="checks">${checks.map((c) => `<li class="lvl-${c.level}"><span aria-hidden="true">${DOCTOR_ICON[c.level] || 'ℹ️'}</span><div style="min-width:0">${esc(t(c.text, debugVars(c.vars)))}${c.detail ? `<small>${esc(String(c.detail).split('\n').pop().slice(0, 220))}</small>` : ''}</div>${c.level === 'ok' ? '' : fixButton(c.fix)}</li>`).join('')}</ul>` : `<p class="note">${esc(running ? status : t('dbg.noReport'))}</p>`}
        <h3>🤖 ${esc(t('dbg.aiTitle'))}</h3>
        ${aiPart}
        ${report?.at ? `<small class="note" style="display:block;margin-top:8px">${esc(t('dbg.at', { time: relTime(report.at) }))}</small>` : ''}
      </div>
    </div>
    <div class="dialog-foot">
      <button type="button" data-dbg="again" ${running ? 'disabled' : ''}>↻ ${esc(t('dbg.again'))}</button>
      <button type="button" class="primary" data-dbg="close">${esc(t('settings.close'))}</button>
    </div>`);
}

function openPlace(place) {
  const go = {
    localai: openLocalAi, settings: openSettings, connections: () => openSetup({ step: 'connect' }), engine: openEngine, training: openTraining, bunker: openBunker,
    library: openLibrary, results: openResults, questlog: openQuestLog, upgrade: openUpgrade, records: openRecords, usage: openUsage,
    research: openResearch, missions: openMissions, live: openLive, team: () => openView('team'),
  }[place];
  if (go) go();
}

async function runFix(target) {
  const fix = target.dataset.fix;
  const i = fix.indexOf(':');
  const kind = i < 0 ? fix : fix.slice(0, i);
  const arg = i < 0 ? '' : fix.slice(i + 1);
  const post = (path, body = {}) => api(path, { method: 'POST', body });
  const leave = (fn) => {
    $('#debugger').close();
    fn();
  };
  if (kind === 'open') return leave(() => openPlace(arg));
  if (kind === 'settings') return leave(openSettings);
  if (kind === 'update') return leave(openUpgrade);
  if (kind === 'key') return leave(openLocalAis);
  if (kind === 'coach') return leave(openCoach);
  target.disabled = true;
  try {
    if (kind === 'install') await post('/api/host/setup', {});
    if (kind === 'start') state.host = await post('/api/host/restart');
    if (kind === 'pull' || kind === 'use') state.host = await post('/api/host/use', { model: arg });
    if (kind === 'resume') await post('/api/pause', { paused: false });
    if (kind === 'retry-failed') await post('/api/tasks/retry-failed');
    if (kind === 'online') state.settings = await api('/api/settings', { method: 'PUT', body: { offline: false } });
    if (kind === 'exam') await post('/api/growth/exam', { tune: false });
    if (kind === 'tune') await post('/api/growth/speed');
    if (kind === 'review') await post('/api/growth/review');
    if (kind === 'checkup') await post('/api/coach/checkup');
    if (kind === 'engine-start') await post('/api/engine/start');
    if (kind === 'wake') await saveAgentConfig(arg, { paused: false }, { quiet: true });
    if (kind === 'train') await post(`/api/training/${arg}`);
    toast(t('dbg.fixed', { what: fixLabel(fix) }), { gold: true });
    target.textContent = `✓ ${fixLabel(fix)}`;
    renderTop();
  } catch (err) {
    toast(`${t(err.message)}${err.detail ? ` (${String(err.detail).slice(0, 140)})` : ''}`);
    target.disabled = false;
  }
}

// The debug buttons are on screens in the panel and in windows.
document.addEventListener('click', (e) => {
  const open = e.target.closest('[data-debug]');
  if (open) {
    e.preventDefault();
    return void openDebug(open.dataset.debug, open.dataset.agentId || '');
  }
  const act = e.target.closest('#debugger [data-dbg]');
  if (!act) return;
  if (act.dataset.dbg === 'close') {
    $('#debugger').close();
    clearInterval(debugPoll);
  }
  if (act.dataset.dbg === 'again') startDebug();
  if (act.dataset.dbg === 'fix') runFix(act);
});

// ---------- AI usage ----------

function openUsage() {
  if (!features.usage) return;
  openView('usage');
}

function renderUsage() {
  panel.innerHTML = `${viewHead('📈', t('usage.title'), t('usage.hint'), 'usage')}
    <div id="usage-body"><p class="empty">${esc(t('local.checking'))}</p></div>`;
  if (state.usage) renderUsageBody();
  loadUsage();
}

async function loadUsage() {
  try {
    state.usage = await api('/api/usage');
  } catch (err) {
    setHtml($('#usage-body'), `<p class="note">${esc(t(err.message))}</p>`);
    return;
  }
  if (state.view.name === 'usage') renderUsageBody();
}

const benching = new Set();
function renderUsageBody() {
  const box = $('#usage-body');
  const u = state.usage;
  if (!box || !u) return;
  const lang = document.documentElement.lang || undefined;
  const fastest = Math.max(1, ...u.models.map((m) => realTps(m.tps) || realTps(m.bench?.tps)));
  const tiles = `<div class="usage-tiles">
    <div class="stat-tile"><b>${esc(u.totals.calls.toLocaleString(lang))}</b><span>${esc(t('usage.calls'))}</span></div>
    <div class="stat-tile"><b>${esc(fmtTokens(u.totals.input + u.totals.output))}</b><span>${esc(t('usage.tokens'))}</span></div>
    <div class="stat-tile"><b>${esc(duration(u.totals.ms))}</b><span>${esc(t('usage.time'))}</span></div>
    <div class="stat-tile saved"><b>${esc(money(u.totals.saved))}</b><span title="${esc(t('usage.savedTitle', { input: u.onlinePrice.input, output: u.onlinePrice.output }))}">${esc(t('usage.saved'))}</span></div>
  </div>`;
  const chart = u.days.some((d) => d.input || d.output)
    ? `<h3>${esc(t('usage.days'))}</h3>${barChart(u.days, { stacked: ['input', 'output'], label: (d) => `${d.date}: ${t('usage.dayTip', { input: fmtTokens(d.input), output: fmtTokens(d.output), calls: d.calls, time: duration(d.ms) })}`, format: (v) => fmtTokens(v), fitWidth: box.clientWidth || panel.clientWidth - 40 })}
      <div class="legend"><span><i style="background:var(--live)"></i>${esc(t('usage.read'))}</span><span><i style="background:var(--violet)"></i>${esc(t('usage.written'))}</span></div>`
    : '';
  const loaded = u.local?.loaded?.length
    ? `<h3>${esc(t('usage.loaded'))}</h3><div class="loaded">${u.local.loaded.map((m) => `<span class="chip" title="${esc(t('usage.until', { time: clockTime(m.until) }))}">🧠 ${esc(m.id)} · ${esc(t('usage.mem', { gb: m.vramGB || m.sizeGB }))}</span>`).join('')}</div>`
    : '';
  const models = u.models.length ? u.models.map((m) => {
    const b = m.bench;
    const tps = realTps(m.tps) || realTps(b?.tps);
    return `<div class="model-row local">
      <div class="mr-top"><b>${esc(m.id)}</b><span class="badge busy">🖥️ ${esc(t('usage.local'))}</span></div>
      <div class="mr-nums">
        <div><b>${esc(m.calls.toLocaleString(lang))}</b><span>${esc(t('usage.calls'))}</span></div>
        <div><b>${esc(fmtTokens(m.input + m.output))}</b><span>${esc(t('usage.tokens'))}</span></div>
        <div><b>${tps ? esc(`${Math.round(tps)} t/s`) : '–'}</b><span>${esc(t('usage.speed'))}</span></div>
        <div><b>${esc(money(m.saved))}</b><span>${esc(t('usage.saved'))}</span></div>
      </div>
      ${tps ? `<div class="speed"><div class="stepbar"><span style="width:${Math.round((tps / fastest) * 100)}%"></span></div><span>${esc(t('usage.timeTotal', { time: duration(m.ms) }))}</span></div>` : ''}
      ${b ? `<div class="note" style="margin:0">⚡ ${esc(benchText(b))} · ${esc(relTime(b.at))}</div>` : ''}
      <div class="row"><span></span><button data-action="bench" data-model="${esc(m.id)}" ${benching.has(m.id) ? 'disabled' : ''}>${benching.has(m.id) ? `⏳ ${esc(t('usage.benching'))}` : `⚡ ${esc(t('usage.bench'))}`}</button></div>
    </div>`;
  }).join('') : `<p class="empty">${esc(t('usage.none'))}</p>`;
  const agents = `<div class="table-wrap"><table class="records-table"><thead><tr><th>${esc(t('usage.agent'))}</th><th>${esc(t('usage.model'))}</th><th>${esc(t('usage.tokens'))}</th><th>✅</th></tr></thead><tbody>${u.agents.map((x) => {
    const a = agentById(x.id);
    return `<tr><td>${esc(a?.emoji || '')} ${esc(a?.name || x.id)}</td><td style="text-align:left">${x.model ? `${x.own ? '🧠' : '🖥️'} ${esc(modelName(x.model))}` : '—'}</td><td>${esc(fmtTokens(x.tokens))}</td><td>${x.done}</td></tr>`;
  }).join('')}</tbody></table></div>`;
  setHtml(box, `${tiles}${chart}${loaded}<h3>${esc(t('usage.models'))}</h3><div class="model-list">${models}</div><p class="note">${esc(t('usage.benchHint'))}</p><h3>${esc(t('usage.agents'))}</h3>${agents}`);
  bindChartTips(box);
}

// A speed test's result in words.
function benchText(b) {
  if (!b.ok) return t('usage.benchFailed', { error: b.error === 'slow' ? t('usage.tooSlow') : b.error });
  return t('usage.benchResult', { tps: b.tps, read: b.promptTps, load: (b.loadMs / 1000).toFixed(1), tools: t(b.tools === true ? 'usage.toolsYes' : b.tools === false ? 'usage.toolsNo' : 'usage.toolsUnknown') });
}

async function runBench(model) {
  benching.add(model);
  renderUsageBody();
  try {
    await api('/api/local/bench', { method: 'POST', body: { model } });
    toast(t('usage.benchStarted', { model }));
  } catch (err) {
    benching.delete(model);
    toast(t(err.message));
    renderUsageBody();
  }
}
// the speed test reports back as a 'local' event
const benchListener = (data) => {
  if (data.phase !== 'bench' || !data.result) return;
  benching.delete(data.model);
  toast(data.result.ok ? t('usage.benchDone', { model: data.model, tps: data.result.tps }) : t('usage.benchFailed', { error: data.result.error }));
};

// ---------- the Local AI page: the engine, this PC, the models, how it runs ----------

// What the page loaded from the server: { state, hardware, models, loaded }, and the doctor's last report.
state.localai = null;
state.doctor = null;
state.tries = {}; // the "Try it" box: model -> { prompt, answer, busy }

function openLocalAi() {
  if (!features.host) return;
  openView('localai');
}

function renderLocalAi() {
  panel.innerHTML = `${viewHead('🖥️', t('localai.title'), t('localai.hint'), 'localai')}
    <div id="lai-engine"></div>
    <div id="lai-doctor"></div>
    <h3>💻 ${esc(t('localai.pc'))}</h3>
    <div id="lai-pc" class="lp-pc"><p class="empty">${esc(t('local.checking'))}</p></div>
    <h3>🧠 ${esc(t('localai.models'))}</h3>
    <div id="lai-models" class="lp-models"><p class="empty">${esc(t('local.checking'))}</p></div>
    <h3>⬇️ ${esc(t('localai.get'))}</h3>
    <div id="lai-pulls"></div>
    <div id="lai-import-state"></div>
    <div id="lai-get" class="lp-get"></div>
    <form id="lai-pull-form" class="row lp-pull-form" autocomplete="off">
      <input name="model" placeholder="${esc(t('localai.anyPh'))}" aria-label="${esc(t('localai.any'))}" spellcheck="false" maxlength="2000" />
      <button type="submit" class="primary">⬇️ ${esc(t('localai.anyGet'))}</button>
      <button type="button" id="lai-hf-search">🔎 ${esc(t('localai.anySearch'))}</button>
    </form>
    <p class="note" style="margin-top:4px">${esc(t('localai.anyHint'))} <a href="https://ollama.com/search" target="_blank" rel="noopener noreferrer">ollama.com/search</a> · <a href="https://huggingface.co/models?library=gguf&sort=trending" target="_blank" rel="noopener noreferrer">huggingface.co</a></p>
    <div id="lai-hf" class="lp-hf"></div>
    ${state.here === false ? '' : `<div class="box lp-import">
      <b>📥 ${esc(t('localai.import.title'))}</b>
      <p class="note">${esc(t('localai.import.hint'))}</p>
      <div class="row lp-import-row">
        <label class="button-link">📂 ${esc(t('localai.import.choose'))}<input type="file" accept=".gguf" id="lai-import-file" hidden /></label>
        <input id="lai-import-name" maxlength="120" spellcheck="false" placeholder="${esc(t('localai.import.name'))}" aria-label="${esc(t('localai.import.name'))}" hidden />
        <button type="button" class="primary" id="lai-import-go" hidden>📥 ${esc(t('localai.import.go'))}</button>
      </div>
      <small class="note" id="lai-import-picked" hidden></small>
    </div>`}
    <h3>⚙️ ${esc(t('localai.perf'))}</h3>
    <form id="lai-perf" class="box">${perfFields(state.settings)}
      <div class="row" style="margin-top:8px"><span></span><button class="primary" type="submit">${esc(t('settings.save'))}</button></div>
    </form>
    <h3>🧰 ${esc(t('localai.more'))}</h3>
    <div class="lp-more">
      <button type="button" data-lai="apps">🧩 ${esc(t('localais.title'))}</button>
      ${features.upgrade ? `<button type="button" data-lai="upgrade">⚡ ${esc(t('upgrade.open'))}</button>` : ''}
      ${features.usage ? `<button type="button" data-lai="usage">📈 ${esc(t('usage.title'))}</button>` : ''}
      <button type="button" data-lai="settings">⚙️ ${esc(t('settings.title'))}</button>
    </div>
    <p class="note">⌨️ <b>${esc(t('localai.cliTitle'))}</b> · ${esc(t('localai.cli'))}</p>`;
  // a name or a link is got; words are searched for on Hugging Face
  $('#lai-pull-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const ref = e.target.model.value.trim();
    if (!ref) return;
    if (looksLikeWords(ref)) return laiSearch(ref);
    if (await laiAdd(ref)) e.target.model.value = '';
  });
  $('#lai-hf-search').addEventListener('click', () => {
    const q = $('#lai-pull-form').model.value.trim();
    if (q) laiSearch(q.replace(/^https?:\/\/(www\.)?(huggingface\.co|hf\.co)\//i, ''));
    else $('#lai-pull-form').model.focus();
  });
  $('#lai-import-file')?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    laiImportFile = file;
    const name = $('#lai-import-name');
    name.value = suggestModelName(file.name);
    name.hidden = false;
    $('#lai-import-go').hidden = false;
    const picked = $('#lai-import-picked');
    picked.textContent = t('localai.import.picked', { file: file.name, size: file.size >= 1e9 ? `${gbOf(file.size)} GB` : `${Math.max(1, Math.round(file.size / 1e6))} MB` });
    picked.hidden = false;
    name.focus();
  });
  $('#lai-import-go')?.addEventListener('click', laiImport);
  $('#lai-perf').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      state.settings = await api('/api/settings', {
        method: 'PUT',
        body: { localAutoStart: f.localAutoStart.checked, localPreload: f.localPreload.checked, localKeepAlive: f.localKeepAlive.value, localContext: f.localContext.value, localParallel: f.localParallel.value, localBatchOn: f.localBatchOn.checked, localBatch: f.localBatch.value },
      });
      toast(t('settings.saved'));
    } catch (err) {
      toast(t(err.message));
    }
  });
  hostChanged = laiHostChanged;
  renderLaiHf();
  renderLaiEngine();
  if (state.localai) renderLaiLists();
  loadLocalAi();
}

let laiLoading = null;
let laiAgain = false;
async function loadLocalAi() {
  if (laiLoading) {
    laiAgain = true;
    return laiLoading;
  }
  laiLoading = (async () => {
    try {
      state.localai = await api('/api/host');
      state.host = state.localai.state;
    } catch (err) {
      setHtml($('#lai-models'), `<p class="note">${esc(t(err.message))}</p>`);
      return;
    }
    if (state.view.name !== 'localai') return;
    renderLaiEngine();
    renderLaiLists();
  })().finally(() => {
    laiLoading = null;
    if (laiAgain) {
      laiAgain = false;
      loadLocalAi();
    }
  });
  return laiLoading;
}

// A "host" event while the page is open: the engine card follows at once; the
// lists are loaded again when models came, went, or went in or out of memory.
let laiShown = '';
function laiHostChanged() {
  renderLaiEngine();
  renderLaiPulls();
  const h = state.host;
  const key = `${h?.phase} ${h?.model} ${(h?.models || []).join(',')} ${(h?.loaded || []).map((m) => m.id).join(',')}`;
  if (key !== laiShown) {
    laiShown = key;
    loadLocalAi();
  }
}

// One model in memory on this PC's Ollama (server/providers.js): whose turn it
// is, a model being swapped in, other models' work waiting, or the engine held
// for a moment (a restart, the speed test, taking Ollama over). Nothing shows
// while only the team's model works and nothing waits.
function laiTurnBox(h) {
  const tv = h.kind === 'ollama' && h.here !== false ? h.turn : null;
  if (!tv) return '';
  const lines = [];
  if (tv.held) lines.push(`<li class="lt-held">⏸️ ${esc(t(`localai.turn.held.${['restart', 'tune', 'takeover'].includes(tv.held) ? tv.held : 'hold'}`))}</li>`);
  else if (tv.switching) lines.push(`<li class="lt-switch">🔄 ${esc(t('localai.turn.switching', { model: modelName(tv.switching) }))}</li>`);
  else if (tv.model && h.model && !sameModel(tv.model, h.model)) lines.push(`<li>🔁 ${esc(t('localai.turn.other', { model: modelName(tv.model), team: modelName(h.model) }))}</li>`);
  for (const w of tv.waiting || []) lines.push(`<li class="lt-wait">⏳ ${esc(t('localai.turn.waiting', { model: modelName(w.model), n: w.n, time: duration(Math.max(0, Date.now() - w.since)) }))}</li>`);
  if (!lines.length) return '';
  return `<div class="le-turn" role="status"><b>${esc(t('localai.turn.title'))}</b><ul>${lines.join('')}</ul><small>${esc(t('localai.turn.why'))}</small></div>`;
}

// (while something waits for its turn, how long it has waited goes on counting on the page)
let laiTurnTimer = null;
function laiTurnTick() {
  clearTimeout(laiTurnTimer);
  laiTurnTimer = null;
  if (!state.host?.turn?.waiting?.length || state.view.name !== 'localai') return;
  laiTurnTimer = setTimeout(() => {
    laiTurnTimer = null;
    // (only the card: a button in focus on the page stays in focus)
    const card = state.view.name === 'localai' && state.host ? $('#lai-engine .le-turn') : null;
    if (!card) return;
    const html = laiTurnBox(state.host);
    if (html) card.outerHTML = html;
    else card.remove();
    laiTurnTick();
  }, 5000);
}

const PHASE_ICON = { ready: '🟢', checking: '⏳', starting: '⏳', loading: '⏳', notInstalled: '⚪', down: '🔴', needsKey: '🔑', noModel: '🟡', modelMissing: '🟡', loadFailed: '🔴' };
function renderLaiEngine() {
  const box = $('#lai-engine');
  const h = state.host;
  if (!box || !h) return;
  const asleep = h.phase === 'ready' && h.kind === 'ollama' && !hostLoaded(h);
  const mem = (h.loaded || []).find((m) => sameModel(m.id, h.model));
  const where = mem ? (mem.vramGB >= mem.sizeGB * 0.95 ? t('localai.onGpu', { gb: mem.vramGB }) : mem.vramGB > 0.1 ? t('localai.split', { pct: Math.round((mem.vramGB / mem.sizeGB) * 100), gb: mem.sizeGB }) : t('localai.onCpu', { gb: mem.sizeGB })) : '';
  const su = h.setup && !['done', 'failed'].includes(h.setup.step) ? h.setup : null;
  const buttons = [];
  if (su?.step === 'byHand') buttons.push(`<a class="button-link" href="${esc(su.url || 'https://ollama.com/download/windows')}" target="_blank" rel="noopener noreferrer">⬇️ ${esc(t('host.action.getOllama'))}</a>`);
  if (h.phase === 'notInstalled' && h.canInstall && !su) buttons.push(`<button class="primary" data-lai="setup">⬇️ ${esc(t('host.action.setup'))}</button>`);
  if (h.phase === 'notInstalled' && !h.canInstall) buttons.push(`<a class="button-link" href="https://ollama.com/download" target="_blank" rel="noopener noreferrer">⬇️ ollama.com/download</a>`);
  if (['down', 'loadFailed'].includes(h.phase) && h.installed) buttons.push(`<button class="primary" data-lai="start">▶ ${esc(t('host.action.start'))}</button>`);
  if (['noModel', 'modelMissing'].includes(h.phase)) buttons.push(`<button class="primary" data-lai="setup">⬇️ ${esc(t('localai.setupModel'))}</button>`);
  if (h.ours && HOST_BUSY.has(h.phase) === false && ['ready', 'loadFailed', 'noModel', 'modelMissing'].includes(h.phase)) buttons.push(`<button data-lai="restart">↻ ${esc(t('localai.restart'))}</button>`);
  if (h.phase === 'ready' && h.model && h.kind === 'ollama') buttons.push(asleep ? `<button data-lai="load" data-model="${esc(h.model)}">🧠 ${esc(t('localai.load'))}</button>` : `<button data-lai="unload" data-model="${esc(h.model)}">💤 ${esc(t('localai.unload'))}</button>`);
  buttons.push(`<button data-lai="doctor">🩺 ${esc(t('localai.doctor'))}</button>`);
  setHtml(box, `<div class="lp-engine box ${h.phase === 'ready' ? 'ok' : HOST_BUSY.has(h.phase) || su ? 'busy' : 'bad'}">
    <div class="le-top">
      <span class="le-core" aria-hidden="true"></span>
      <div style="min-width:0">
        <b>${PHASE_ICON[h.phase] || '⚪'} ${esc(su ? t(`host.setup.${su.step}`, { model: su.model || '', detail: '' }) : t(`localai.phase.${asleep ? 'asleep' : h.phase}`, { app: h.app || 'Ollama', version: h.version || '', model: h.model || '', sec: h.waited || 0 }))}</b>
        <small>${esc([h.app ? `${h.app}${h.version ? ` ${h.version}` : ''}` : '', h.url, h.ours ? t('localai.ours') : h.kind ? t('localai.notOurs') : ''].filter(Boolean).join(' · '))}</small>
      </div>
    </div>
    ${h.model ? `<div class="le-model"><span>⭐ ${esc(t('localai.teamModel'))}: <b>${esc(modelName(h.model))}</b></span>${mem ? `<span>🧠 ${esc(where)}</span>` : asleep ? `<span>💤 ${esc(t('localai.resting'))}</span>` : ''}${h.loadMs ? `<span>⏱️ ${esc(t('localai.loadedIn', { sec: (h.loadMs / 1000).toFixed(1) }))}</span>` : ''}</div>` : ''}
    ${h.error && h.phase !== 'ready' ? `<pre class="app-output le-error">${esc(h.error.slice(-600))}</pre>` : ''}
    ${laiTurnBox(h)}
    ${h.takeover?.ok && h.takeover.took && h.ours ? `<p class="note le-took">🔁 ${esc(t('localai.takenOver', { name: h.takeover.took.app || h.takeover.took.name || 'Ollama' }))}</p>` : ''}
    ${h.takeover && !h.takeover.ok && h.takeover.error && !h.ours ? `<p class="note">⚠️ ${esc(t('localai.takeoverFailed'))}</p><pre class="app-output le-error">${esc(h.takeover.error.slice(-400))}</pre>` : ''}
    ${h.switchError && h.phase === 'ready' && Date.now() - (h.switchError.at || 0) < 30 * 60_000 ? `<p class="note">⚠️ ${esc(t(h.switchError.memory ? 'localai.switchNoMemory' : 'localai.switchFailed', { model: modelName(h.switchError.model) }))}</p>` : ''}
    ${su?.detail ? `<pre class="app-output le-error">${esc(su.detail)}</pre>` : ''}
    <div class="row le-actions">${buttons.join('')}</div>
  </div>`);
  laiTurnTick();
}

function renderLaiLists() {
  const o = state.localai;
  if (!o) return;
  laiShown = `${o.state.phase} ${o.state.model} ${(o.state.models || []).join(',')} ${(o.state.loaded || []).map((m) => m.id).join(',')}`;
  const hw = o.hardware;
  const gpu = hw.gpus.find((g) => !g.shared) || hw.gpus[0];
  setHtml($('#lai-pc'), `
    <div class="stat-tile"><b>${esc(`${hw.ramGB} GB`)}</b><span>${esc(t('localai.ram', { free: hw.freeRamGB }))}</span></div>
    <div class="stat-tile"><b>${esc(gpu ? (gpu.vramGB ? `${gpu.vramGB}${gpu.atLeast ? '+' : ''} GB` : '✓') : '—')}</b><span title="${esc(gpu?.name || '')}">${esc(gpu ? t(gpu.shared ? 'localai.gpuShared' : 'localai.gpu', { name: gpu.name }) : t('localai.noGpu'))}</span></div>
    <div class="stat-tile"><b>${esc(String(hw.cores))}</b><span title="${esc(hw.cpu)}">${esc(t('localai.cores'))}</span></div>
    <div class="stat-tile"><b>${esc(hw.diskFreeGB === null ? '?' : `${Math.round(hw.diskFreeGB)} GB`)}</b><span>${esc(t('localai.disk'))}</span></div>`);
  // the models on this PC
  const up = ['ready', 'loading', 'loadFailed', 'modelMissing', 'noModel'].includes(o.state.phase);
  setHtml($('#lai-models'), !up ? `<p class="empty">${esc(t('localai.modelsDown'))}</p>` : o.models.length ? o.models.map(laiModelCard).join('') : `<p class="empty">${esc(t('localai.noModels'))}</p>`);
  renderLaiGet();
  renderLaiPulls();
}

function laiModelCard(m) {
  const busy = benching.has(m.id);
  const tr = state.tries[m.id];
  const mem = m.loaded;
  const caps = [
    m.embedding ? '' : m.tools === true ? `<span class="cap ok" title="${esc(t('localai.cap.toolsHint'))}">🛠️ ${esc(t('localai.cap.tools'))}</span>` : m.tools === false ? `<span class="cap no" title="${esc(t('localai.cap.noToolsHint'))}">🚫 ${esc(t('localai.cap.noTools'))}</span>` : '',
    m.vision ? `<span class="cap">👁️ ${esc(t('localai.cap.vision'))}</span>` : '',
    m.thinking ? `<span class="cap">💭 ${esc(t('localai.cap.thinking'))}</span>` : '',
    m.embedding ? `<span class="cap">🔢 ${esc(t('localai.cap.embedding'))}</span>` : '',
  ].join('');
  const facts = [m.params, m.quantization, m.size ? `${(m.size / 1e9).toFixed(1)} GB` : '', m.contextLength ? t('localai.context', { k: Math.round(m.contextLength / 1024) }) : ''].filter(Boolean).join(' · ');
  const users = m.users.map(agentById).filter(Boolean);
  return `<div class="lp-model${m.team ? ' team' : ''}${mem ? ' in-memory' : ''}">
    <div class="lm-top"><b>${esc(modelName(m.id))}</b>${m.team ? `<span class="badge gold">⭐ ${esc(t('localai.teams'))}</span>` : ''}${mem ? `<span class="badge busy" title="${esc(t('usage.until', { time: clockTime(mem.until) }))}">🧠 ${esc(t('localai.inMemory', { gb: mem.vramGB || mem.sizeGB }))}</span>` : ''}</div>
    <div class="lm-facts">${esc(facts)}</div>
    ${caps ? `<div class="lm-caps">${caps}</div>` : ''}
    ${users.length ? `<div class="lm-users">${users.length === state.agents.length ? `<span>👥 ${esc(t('localai.everyone'))}</span>` : `${users.map((a) => `<img src="${portraitOf(a)}" alt="${esc(a.name)}" title="${esc(a.name)}" />`).join('')}`}</div>` : ''}
    ${m.speed?.tps ? `<div class="note" style="margin:0">🏎️ ${esc(t('speed.card', { tps: m.speed.tps, ctx: m.speed.ctx.toLocaleString() }))}${m.speed.gpuPct !== null && m.speed.gpuPct !== undefined ? ` · ${esc(m.speed.gpuPct >= 99 ? t('speed.onGpu') : m.speed.gpuPct > 0 ? t('speed.partGpu', { pct: m.speed.gpuPct }) : t('speed.onCpu'))}` : ''}</div>` : m.speed?.provisional ? `<div class="note" style="margin:0">⚠️ ${esc(t('speed.fitted', { ctx: m.speed.ctx.toLocaleString(), from: (m.speed.fittedFrom || 0).toLocaleString() }))}</div>` : ''}
    ${m.bench ? `<div class="note" style="margin:0">⚡ ${esc(benchText(m.bench))} · ${esc(relTime(m.bench.at))}</div>` : ''}
    <div class="lm-actions">
      ${!m.team && !m.embedding ? `<button type="button" class="primary" data-lai="use" data-model="${esc(m.id)}">⭐ ${esc(t('localai.useTeam'))}</button>` : ''}
      ${!m.embedding ? (mem ? `<button type="button" data-lai="unload" data-model="${esc(m.id)}">💤 ${esc(t('localai.unloadShort'))}</button>` : `<button type="button" data-lai="load" data-model="${esc(m.id)}">🧠 ${esc(t('localai.loadShort'))}</button>`) : ''}
      ${!m.embedding ? `<button type="button" data-lai="bench" data-model="${esc(m.id)}" ${busy ? 'disabled' : ''}>${busy ? `⏳ ${esc(t('usage.benching'))}` : `⚡ ${esc(t('usage.bench'))}`}</button>` : ''}
      ${!m.embedding ? `<button type="button" data-lai="try-open" data-model="${esc(m.id)}">💬 ${esc(t('localai.try'))}</button>` : ''}
      <button type="button" data-lai="update" data-model="${esc(m.id)}" title="${esc(t('localai.updateHint'))}">⬆️ ${esc(t('localai.update'))}</button>
      <button type="button" class="danger" data-lai="remove" data-model="${esc(m.id)}" ${m.team ? `title="${esc(t('localai.removeTeam'))}"` : ''}>🗑 ${esc(t('localai.remove'))}</button>
    </div>
    ${tr ? `<form class="lm-try" data-try="${esc(m.id)}"><textarea name="prompt" rows="2" placeholder="${esc(t('localai.tryPh'))}">${esc(tr.prompt || '')}</textarea>
      <div class="row"><span class="note" style="margin:0">${esc(t('localai.tryHint'))}</span><button type="submit" class="primary" ${tr.busy ? 'disabled' : ''}>${tr.busy ? '⏳' : '➤'} ${esc(t('localai.ask'))}</button></div>
      ${tr.answer ? `<div class="box md lm-answer">${markdown(tr.answer.text || '')}</div><small class="note">${esc([tr.answer.tps ? `${Math.round(tr.answer.tps)} t/s` : '', t('localai.answeredIn', { sec: (tr.answer.ms / 1000).toFixed(1) }), tr.answer.loadMs > 1000 ? t('localai.loadedFirst', { sec: (tr.answer.loadMs / 1000).toFixed(1) }) : ''].filter(Boolean).join(' · '))}</small>` : ''}
      ${tr.error ? `<p class="note bad">⚠️ ${esc(tr.error)}</p>` : ''}
    </form>` : ''}
  </div>`;
}

function renderLaiGet() {
  const o = state.localai;
  if (!o || !$('#lai-get')) return;
  const here = new Set(o.models.map((m) => m.id.replace(/:latest$/, '')));
  const pulling = new Set((state.host?.pulls || []).map((p) => p.model));
  const list = o.hardware.recommended.filter((r) => !here.has(r.id));
  setHtml($('#lai-get'), list.length ? list.map((r) => `<div class="lp-rec fit-${r.fits}">
      <div style="min-width:0"><b>${esc(r.id)}</b>${r.id === o.hardware.suggested ? `<span class="badge gold">★ ${esc(t('local.suggested'))}</span>` : ''}${r.vision ? `<span class="cap">👁️ ${esc(t('localai.cap.vision'))}</span>` : ''}${r.moe ? `<span class="cap" title="${esc(t('localai.cap.moeHint'))}">⚡ ${esc(t('localai.cap.moe'))}</span>` : ''}
        <small>${esc(t('localai.recFacts', { size: r.size, ram: r.ram }))} · ${esc(t(`localai.fits.${r.fits}`))}</small></div>
      <button type="button" ${r.fits === 'no' ? '' : 'class="primary"'} data-lai="pull" data-model="${esc(r.id)}" ${pulling.has(r.id) ? 'disabled' : ''}>⬇️ ${esc(t('localai.download'))}</button>
    </div>`).join('') : `<p class="note" style="margin:0">${esc(t('localai.allHere'))}</p>`);
}

function renderLaiPulls() {
  const box = $('#lai-pulls');
  if (!box) return;
  const h = state.host || {};
  const rows = (h.pulls || []).map((p) => {
    const pct = p.total ? Math.round((p.completed / p.total) * 100) : 0;
    return `<div class="lp-pull"><div class="row"><span>⬇️ <b>${esc(p.model)}</b> ${p.total ? esc(t('localai.pullPct', { pct, done: gbOf(p.completed), total: gbOf(p.total) })) : esc(p.status || '…')}</span><button type="button" data-lai="cancel" data-model="${esc(p.model)}">${esc(t('host.action.cancel'))}</button></div><div class="meter wide"><span style="width:${pct}%"></span></div></div>`;
  });
  if (h.pullError) rows.push(`<p class="note bad">⚠️ ${esc(t('host.banner.pullFailed', { model: h.pullError.model, error: h.pullError.error }))}</p>`);
  setHtml(box, rows.join(''));
  renderLaiGet();
  renderLaiImport();
  renderLaiHf();
}

// ---------- a model file (.gguf) brought into Ollama ----------

let laiImportFile = null;

// Ollama's name for it, from the file's name (the same rule as the server's importer.js).
function suggestModelName(filename) {
  const clean = (s) => s.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/-{2,}/g, '-').replace(/^[-._]+|[-._]+$/g, '').slice(0, 60);
  const base = String(filename || '').split(/[\\/]/).pop().replace(/\.gguf$/i, '');
  const m = /^(.*?)[-_.]((?:i?q\d[\w]*)|f16|f32|bf16)$/i.exec(base);
  const name = clean(m ? m[1] : base) || 'imported-model';
  return m ? `${name}:${clean(m[2])}` : name;
}

async function laiImport() {
  const file = laiImportFile;
  const name = $('#lai-import-name')?.value.trim().toLowerCase() || '';
  if (!file) return;
  if (!/^[a-z0-9][a-z0-9._-]{0,79}(:[a-z0-9][a-z0-9._-]{0,79})?$/.test(name)) return toast(t('models.import.badName'));
  const go = $('#lai-import-go');
  go.disabled = true;
  try {
    await sendFile(`/api/host/import?${new URLSearchParams({ name, file: file.name })}`, file);
    toast(t('localai.import.done', { name }), { gold: true });
    laiImportFile = null;
    loadLocalAi();
  } catch (err) {
    // (refused while the file still came in: the reason is in the host's state)
    const failed = state.host?.importing?.phase === 'failed' ? state.host.importing.error : '';
    toast(t(failed || err.message || 'models.import.failed'));
  }
  if (go.isConnected) go.disabled = false;
}

function renderLaiImport() {
  const box = $('#lai-import-state');
  if (!box) return;
  const j = state.host?.importing;
  if (!j || Date.now() - j.at > 6 * 3600_000) return setHtml(box, '');
  const pct = j.total ? Math.min(100, Math.round((j.bytes / j.total) * 100)) : 0;
  const line = j.phase === 'receiving' ? t('localai.import.receiving', { name: j.name, pct, done: gbOf(j.bytes), total: gbOf(j.total) })
    : j.phase === 'downloading' ? (j.total ? t('localai.import.downloading', { name: j.name, pct, done: gbOf(j.bytes), total: gbOf(j.total) }) : t('localai.import.downloadingSoFar', { name: j.name, done: gbOf(j.bytes) }))
      : j.phase === 'reading' ? t('localai.import.reading', { name: j.name, pct, done: gbOf(j.bytes), total: gbOf(j.total) })
    : j.phase === 'sending' ? t('localai.import.sending', { name: j.name })
      : j.phase === 'creating' ? t('localai.import.creating', { name: j.name, status: j.status || '…' })
        : j.phase === 'done' ? t('localai.import.done', { name: j.name })
          : t('localai.import.failed', { name: j.name, error: `${t(j.error)}${j.detail ? ` (${j.detail})` : ''}` });
  const reading = ['receiving', 'downloading', 'reading'].includes(j.phase);
  const stoppable = j.phase === 'downloading' || j.phase === 'reading';
  setHtml(box, `<div class="lp-pull"><div class="row"><span class="${j.phase === 'failed' ? 'bad' : ''}">${j.phase === 'done' ? '✅' : j.phase === 'failed' ? '⚠️' : '⏳'} ${esc(line)}</span>${stoppable ? `<button type="button" data-lai="import-cancel">${esc(t('host.action.cancel'))}</button>` : ''}</div>${reading || ['sending', 'creating'].includes(j.phase) ? `<div class="meter wide"><span style="width:${reading ? pct : 100}%"></span></div>` : ''}</div>`);
}

async function laiPull(model) {
  try {
    await api('/api/host/pull', { method: 'POST', body: { model } });
    toast(t('localai.pullStarted', { model }));
  } catch (err) {
    toast(t(err.message));
  }
}

// ---------- any model: a name, a link or a .gguf (server/anymodel.js), and Hugging Face ----------

// search words, not a model's name or link
const looksLikeWords = (s) => /\s/.test(s.trim()) && !/^(https?:\/\/|(ollama|agent)\s+(run|pull)\s|[a-z]:[\\/]|[/~])/i.test(s.trim());

async function laiAdd(ref) {
  try {
    const r = await api('/api/host/add', { method: 'POST', body: { ref } });
    toast(r.kind === 'ollama' ? t('localai.pullStarted', { model: r.model }) : t('localai.import.started', { name: r.model }));
    return true;
  } catch (err) {
    toast(t(err.message));
    return false;
  }
}

// what Hugging Face has: { q, busy, error, results, sizes: { id: { open, busy, data, error } } }
state.hf = null;
async function laiSearch(q) {
  state.hf = { q, busy: true, results: [], sizes: {} };
  renderLaiHf();
  try {
    const r = await api(`/api/host/search?${new URLSearchParams({ q })}`);
    if (state.hf?.q === q) state.hf = { ...state.hf, busy: false, results: r.results };
  } catch (err) {
    if (state.hf?.q === q) state.hf = { ...state.hf, busy: false, error: err.message };
  }
  renderLaiHf();
}

async function laiSizes(id) {
  const all = state.hf?.sizes;
  if (!all) return;
  if (all[id] && !all[id].error) {
    all[id].open = !all[id].open;
    return renderLaiHf();
  }
  all[id] = { open: true, busy: true };
  renderLaiHf();
  try {
    all[id] = { open: true, data: await api(`/api/host/files?${new URLSearchParams({ id })}`) };
  } catch (err) {
    all[id] = { open: true, error: err.message };
  }
  renderLaiHf();
}

// how a size fits this PC's memory: the file, and about a fifth more as it works
function hfFit(bytes, ramGB) {
  const need = (bytes * 1.2) / 1024 ** 3 + 1;
  return !ramGB ? '' : need <= ramGB * 0.75 ? 'yes' : need <= ramGB ? 'tight' : 'no';
}

const compactNumber = (n) => {
  try {
    return new Intl.NumberFormat(document.documentElement.lang || undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(n);
  } catch {
    return String(n);
  }
};

function renderLaiHf() {
  const box = $('#lai-hf');
  if (!box) return;
  const h = state.hf;
  if (!h) return setHtml(box, '');
  const head = `<div class="row lp-hf-head"><b>🤗 ${esc(t('localai.hf.title', { q: h.q }))}</b><button type="button" class="ghost icon" data-lai="hf-close" aria-label="${esc(t('settings.close'))}">✕</button></div>`;
  if (h.busy) return setHtml(box, `${head}<p class="note">🔎 ${esc(t('localai.hf.searching'))}</p>`);
  if (h.error) return setHtml(box, `${head}<p class="note bad">⚠️ ${esc(t(h.error))}</p>`);
  if (!h.results.length) return setHtml(box, `${head}<p class="note">${esc(t('localai.hf.none', { q: h.q }))}</p>`);
  const pulling = new Set((state.host?.pulls || []).map((p) => p.model));
  const rows = h.results.map((m) => {
    const sz = h.sizes[m.id];
    const updated = Date.parse(m.updated);
    let sizes = '';
    if (sz?.open) {
      if (sz.busy) sizes = `<p class="note">${esc(t('localai.hf.readingSizes'))}</p>`;
      else if (sz.error) sizes = `<p class="note bad">⚠️ ${esc(t(sz.error))}</p>`;
      else if (!sz.data.quants.length) sizes = `<p class="note">${esc(t('localai.hf.noFiles'))}</p>`;
      else {
        const d = sz.data;
        const about = [d.arch, d.params ? t('localai.hf.params', { n: compactNumber(d.params) }) : '', d.context ? t('localai.hf.context', { n: d.context.toLocaleString() }) : '', d.vision ? `👁️ ${t('localai.cap.vision')}` : ''].filter(Boolean).join(' · ');
        // the one to take: the usual Q4_K_M where it fits, or the biggest that fits well
        const fitting = d.quants.filter((q) => hfFit(q.bytes, d.ramGB) === 'yes');
        const usual = d.quants.find((q) => q.quant === 'Q4_K_M' && hfFit(q.bytes, d.ramGB) !== 'no');
        const pick = usual || fitting.at(-1) || null;
        sizes = `${about ? `<small class="note">${esc(about)}</small>` : ''}<div class="lp-hf-sizes">${d.quants.map((q) => {
          const fit = hfFit(q.bytes, d.ramGB);
          return `<div class="lp-hf-size fit-${fit}${q === pick ? ' pick' : ''}"><span><b>${esc(q.quant)}</b> ${esc(gbOf(q.bytes))} GB${q.files > 1 ? ` · ${esc(t('localai.hf.files', { n: q.files }))}` : ''}</span><small>${q === pick ? `★ ${esc(t('local.suggested'))} · ` : ''}${fit ? esc(t(`localai.fits.${fit}`)) : ''}</small><button type="button" ${q === pick ? 'class="primary"' : ''} data-lai="hf-get" data-model="${esc(q.model)}" ${pulling.has(q.model) ? 'disabled' : ''} aria-label="${esc(t('localai.anyGet'))} ${esc(q.quant)}">⬇️</button></div>`;
        }).join('')}</div>`;
      }
    }
    return `<div class="lp-hf-model"><div class="lp-rec">
        <div style="min-width:0"><b class="lp-hf-name">${esc(m.id)}</b>${m.gated ? `<span class="badge">🔒 ${esc(t('localai.hf.gated'))}</span>` : ''}
          <small>${esc(t('localai.hf.facts', { downloads: compactNumber(m.downloads), likes: compactNumber(m.likes) }))}${updated ? ` · ${esc(relTime(updated))}` : ''}</small></div>
        <div class="row lp-hf-actions"><button type="button" data-lai="hf-sizes" data-id="${esc(m.id)}" aria-expanded="${sz?.open ? 'true' : 'false'}">📏 ${esc(t('localai.hf.sizes'))}</button><button type="button" class="primary" data-lai="hf-get" data-model="${esc(m.model)}" ${pulling.has(m.model) ? 'disabled' : ''}>⬇️ ${esc(t('localai.anyGet'))}</button></div>
      </div>${sizes}</div>`;
  });
  setHtml(box, `${head}${rows.join('')}<small class="note">${esc(t('localai.hf.hint'))}</small>`);
}

// The doctor: every check, and the fix for each problem one click away.
const DOCTOR_ICON = { ok: '✅', info: 'ℹ️', warn: '⚠️', bad: '❌' };
async function runDoctor() {
  const box = $('#lai-doctor');
  if (!box) return;
  box.innerHTML = `<div class="box lp-doctor"><p style="margin:0">🩺 ${esc(t('localai.doctorRunning'))}</p></div>`;
  try {
    state.doctor = await api('/api/host/doctor');
  } catch (err) {
    box.innerHTML = `<div class="box lp-doctor"><p class="note bad">${esc(t(err.message))}</p></div>`;
    return;
  }
  renderDoctor();
  loadLocalAi();
}

function doctorFix(fix) {
  if (!fix) return '';
  const [what, model = ''] = fix.split(':');
  if (what === 'download') return '<a class="button-link" href="https://ollama.com/download" target="_blank" rel="noopener noreferrer">ollama.com/download</a>';
  const label = { install: t('host.action.setup'), start: t('host.action.start'), update: t('upgrade.open'), pull: t('localai.getAndUse', { model }), use: t('localai.useModel', { model }), settings: t('top.settings'), key: t('localais.title'), tune: t('speed.tune') }[what] || what;
  return `<button type="button" data-lai="fix" data-fix="${esc(fix)}">${esc(label)}</button>`;
}

function renderDoctor() {
  const box = $('#lai-doctor');
  const d = state.doctor;
  if (!box || !d) return;
  setHtml(box, `<div class="box lp-doctor ${d.ok ? 'ok' : 'bad'}">
    <div class="row"><b>🩺 ${esc(t(d.ok ? 'localai.doctorOk' : 'localai.doctorBad'))}</b><button type="button" class="ghost icon" data-lai="doctor-close" aria-label="${esc(t('settings.close'))}">✕</button></div>
    <ul class="checks">${d.checks.map((c) => `<li class="lvl-${c.level}"><span aria-hidden="true">${DOCTOR_ICON[c.level]}</span><div style="min-width:0">${esc(t(c.text, c.vars))}${c.detail ? `<small>${esc(c.detail.split('\n').pop().slice(0, 220))}</small>` : ''}</div>${c.level === 'ok' ? '' : doctorFix(c.fix)}</li>`).join('')}</ul>
    <small class="note">${esc(t('localai.doctorAt', { time: clockTime(d.at) }))}</small>
  </div>`);
}

// Clicks on the Local AI page.
async function laiClick(target) {
  const what = target.dataset.lai;
  const model = target.dataset.model || '';
  const post = (path, body = {}) => api(path, { method: 'POST', body });
  try {
    if (what === 'hf-get') {
      target.disabled = true;
      await laiAdd(model);
      return;
    }
    if (what === 'hf-sizes') return laiSizes(target.dataset.id);
    if (what === 'hf-close') {
      state.hf = null;
      return renderLaiHf();
    }
    if (what === 'import-cancel') return void (await post('/api/host/import-cancel'));
    if (what === 'apps') return openLocalAis();
    if (what === 'upgrade') return openUpgrade();
    if (what === 'usage') return openUsage();
    if (what === 'settings') return openSettings();
    if (what === 'doctor') return runDoctor();
    if (what === 'doctor-close') {
      state.doctor = null;
      $('#lai-doctor').innerHTML = '';
      return;
    }
    if (what === 'setup') return void (await post('/api/host/setup', {}));
    if (what === 'start') state.host = await post('/api/host/start');
    if (what === 'restart') {
      target.disabled = true;
      state.host = await post('/api/host/restart');
    }
    if (what === 'load') {
      target.disabled = true;
      toast(t('localai.loading', { model }));
      state.host = await post('/api/host/load', { model });
      toast(t('localai.loaded', { model }));
    }
    if (what === 'unload') state.host = await post('/api/host/unload', { model });
    if (what === 'use') {
      state.host = await post('/api/host/use', { model });
      toast(t('localai.used', { model: modelName(model) }), { gold: true });
    }
    if (what === 'pull' || what === 'update') return laiPull(model);
    if (what === 'cancel') return void (await post('/api/host/cancel', { model }));
    if (what === 'bench') {
      benching.add(model);
      renderLaiLists();
      await post('/api/local/bench', { model });
      return toast(t('usage.benchStarted', { model }));
    }
    if (what === 'try-open') {
      if (state.tries[model]) delete state.tries[model];
      else state.tries[model] = { prompt: '' };
      return renderLaiLists();
    }
    if (what === 'remove') {
      if (!armed(`lai-remove-${model}`, target)) return;
      state.host = await post('/api/host/remove', { model });
      toast(t('localai.removed', { model }));
    }
    if (what === 'fix') {
      const [kind, m = ''] = target.dataset.fix.split(':');
      if (kind === 'install') await post('/api/host/setup', {});
      if (kind === 'start') state.host = await post('/api/host/restart');
      if (kind === 'update') return openUpgrade();
      if (kind === 'settings') return openSettings();
      if (kind === 'key') return openLocalAis();
      if (kind === 'tune') {
        await post('/api/growth/speed');
        return openTraining();
      }
      if (kind === 'pull' || kind === 'use') {
        state.host = await post('/api/host/use', { model: m });
        toast(t('localai.used', { model: m }), { gold: true });
      }
      setTimeout(() => state.view.name === 'localai' && runDoctor(), 1500);
    }
    renderTop();
    loadLocalAi();
  } catch (err) {
    toast(`${t(err.message)}${err.detail ? ` (${String(err.detail).slice(0, 140)})` : ''}`);
    target.disabled = false;
  }
}

// The "Try it" box: one question to one model.
async function sendTry(form) {
  const model = form.dataset.try;
  const prompt = form.prompt.value.trim();
  if (!prompt) return;
  state.tries[model] = { prompt, busy: true };
  renderLaiLists();
  try {
    const res = await api('/api/host/try', { method: 'POST', body: { model, prompt } });
    state.tries[model] = res.ok ? { prompt, answer: res } : { prompt, error: `${t(res.error)}${res.detail ? ` (${res.detail})` : ''}` };
  } catch (err) {
    state.tries[model] = { prompt, error: t(err.message) };
  }
  if (state.view.name === 'localai') renderLaiLists();
}

// ---------- library ----------

function openLibrary() {
  state.view = { name: 'library' };
  game.select(null);
  if (document.body.dataset.sheet === 'collapsed') setSheet('normal');
  renderPanel();
}

async function renderLibrary() {
  panel.innerHTML = `
    <div class="topnav"><button class="ghost" data-action="team">${esc(t('agent.back'))}</button>${debugBtn('library')}</div>
    <h2 style="margin-top:8px">📚 ${esc(t('library.title'))}</h2>
    <p class="hint">${esc(t('library.hint'))}</p>
    ${features.documents ? `<section class="box docs" id="docs-box"><p class="empty">…</p></section>` : ''}
    <h3>${esc(t('library.team'))}</h3>
    <div id="library-list"><p class="empty">…</p></div>
    <h3>${esc(t('library.new'))}</h3>
    <form id="library-form" class="box composer">
      <label for="library-name" style="margin-top:0">${esc(t('library.name'))}</label>
      <input id="library-name" name="name" required maxlength="80" placeholder="${esc(t('library.namePlaceholder'))}" />
      <label for="library-content">${esc(t('library.content'))}</label>
      <textarea id="library-content" name="content" rows="6" required placeholder="${esc(t('library.contentPlaceholder'))}"></textarea>
      <div class="row"><span></span><button class="primary" type="submit">${esc(t('library.save'))}</button></div>
    </form>`;
  $('#library-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      await api(`/api/library/${encodeURIComponent(f.name.value.trim())}`, { method: 'PUT', body: { content: f.content.value } });
      toast(t('library.saved'));
      f.reset();
      loadLibraryList();
    } catch (err) {
      toast(t(err.message));
    }
  });
  loadLibraryList();
  if (features.documents) loadDocs();
}

// ---------- the documents folder (server/documents.js) ----------
//
// Folders of the user's own documents (PDF, Word, Excel, PowerPoint, text)
// that the agents may search and read, on this PC.

state.docs = null; // GET /api/documents
state.docsSearch = { q: '', results: null };
const DOC_KIND_ICON = { pdf: '📕', office: '📘', html: '🌐', text: '📄' };

async function loadDocs() {
  try {
    state.docs = await api('/api/documents');
  } catch (err) {
    state.docs = { error: err.message };
  }
  renderDocs();
}

function renderDocs() {
  const box = $('#docs-box');
  const v = state.docs;
  if (!box || !v) return;
  if (v.error) {
    box.innerHTML = `<p class="empty">${esc(t(v.error))}</p>`;
    return;
  }
  const kinds = Object.entries(v.kinds || {}).map(([k, n]) => `${DOC_KIND_ICON[k] || '📄'} ${n}`).join(' · ');
  const scanning = v.scanning
    ? `<div class="docs-scan"><div class="bar"><i style="width:${v.progress.total ? Math.round((v.progress.done / v.progress.total) * 100) : 4}%"></i></div><small>${esc(v.progress.total ? t('docs.reading', { done: v.progress.done, total: v.progress.total, name: v.progress.current || '' }) : t('docs.looking'))}</small></div>`
    : '';
  const why = (note) => t(`docs.note.${note}`);
  const focusSearch = document.activeElement?.id === 'docs-q';
  box.innerHTML = `
    <div class="docs-head"><h3>📂 ${esc(t('docs.title'))}</h3>${v.folders.length ? `<button class="ghost small" data-docs="scan" ${v.scanning ? 'disabled' : ''}>🔄 ${esc(t('docs.scan'))}</button>` : ''}</div>
    <p class="hint">${esc(t('docs.hint'))}</p>
    ${v.folders.length ? `<ul class="docs-folders">${v.folders.map((f) => `<li><span class="docs-path" title="${esc(f.path)}">📁 ${esc(f.path)}</span><small>${esc(f.problem ? t(f.problem) : t('docs.inFolder', { n: f.files }))}</small><button class="ghost small" data-docs="remove" data-path="${esc(f.path)}" aria-label="${esc(t('docs.remove'))}">✕</button></li>`).join('')}</ul>` : ''}
    <form class="docs-add" data-docs-form>
      <input id="docs-path" name="path" autocomplete="off" spellcheck="false" placeholder="${esc(t('docs.pathPlaceholder'))}" aria-label="${esc(t('docs.pathLabel'))}" />
      <button class="${v.folders.length ? '' : 'primary'}" type="submit">${esc(t('docs.add'))}</button>
    </form>
    ${v.suggest?.length ? `<div class="docs-suggest"><small>${esc(t('docs.suggest'))}</small>${v.suggest.map((x) => `<button class="chip" data-docs="add" data-path="${esc(x.path)}">📁 ${esc(x.name)}</button>`).join('')}</div>` : ''}
    ${scanning}
    ${v.folders.length ? `<p class="docs-stat">${esc(t('docs.stat', { files: v.files, pages: v.pages }))}${kinds ? ` <span class="muted">· ${esc(kinds)}</span>` : ''}${v.lastScan && !v.scanning ? ` <span class="muted">· ${esc(t('docs.scanned', { time: relTime(v.lastScan) }))}</span>` : ''}</p>` : ''}
    ${v.skipped?.length ? `<details class="docs-skipped"><summary>${esc(t('docs.skipped', { n: v.skipped.length }))}</summary><ul>${v.skipped.map((x) => `<li><span title="${esc(x.path)}">${esc(x.name)}</span><small>${esc(why(x.note))}</small></li>`).join('')}</ul></details>` : ''}
    ${v.files ? `<form class="docs-search" data-docs-search role="search">
      <input id="docs-q" name="q" type="search" value="${esc(state.docsSearch.q)}" placeholder="${esc(t('docs.searchPlaceholder'))}" aria-label="${esc(t('docs.searchLabel'))}" />
      <button type="submit">🔎 ${esc(t('docs.search'))}</button>
    </form>
    <div id="docs-results">${docsResults()}</div>
    <p class="note">${esc(t('docs.agents'))}</p>` : ''}`;
  if (focusSearch) $('#docs-q')?.focus();
}

function docsResults() {
  const r = state.docsSearch.results;
  if (!r) return '';
  if (!r.length) return `<p class="empty">${esc(t('docs.none', { q: state.docsSearch.q }))}</p>`;
  return `<div class="task-list">${r.map((h) => `<button class="file docs-hit" data-docs="open" data-id="${h.id}" data-page="${h.page || 0}"><span>📄 ${esc(h.name)}${h.page ? ` <span class="docs-pagelabel">· ${esc(t('docs.page', { n: h.page }))}</span>` : ''}</span><small>${esc(h.snippet)}</small></button>`).join('')}</div>`;
}

async function openDocText(id, page = 0) {
  try {
    const d = await api(`/api/documents/file?id=${encodeURIComponent(id)}&page=${page || 0}`);
    const where = d.paged ? t('docs.fromPage', { n: d.from, of: d.pages || '?' }) : t('docs.fromPart', { n: d.from, of: d.parts });
    const text = esc(d.text || t('docs.noText')).replace(/^\[Page (\d+)\]$/gm, (m, n) => `<b class="docs-pg">${esc(t('docs.pageHead', { n }))}</b>`);
    const body = `<p class="note" style="margin-top:0">${esc(d.path)} · ${esc(where)}</p><div class="docs-text">${text}</div>`;
    const foot = d.next ? `<button class="primary" data-docs-next="${d.id}" data-page="${d.next}">${esc(t(d.paged ? 'docs.nextPage' : 'docs.nextPart', { n: d.next }))} →</button>` : '';
    showViewer(`📄 ${d.name}`, body, foot);
  } catch (err) {
    toast(t(err.message));
  }
}

async function docsAction(btn) {
  const what = btn.dataset.docs;
  try {
    if (what === 'scan') {
      state.docs = await api('/api/documents/scan', { method: 'POST', body: {} });
      renderDocs();
    } else if (what === 'remove') {
      state.docs = await api('/api/documents/folders', { method: 'DELETE', body: { path: btn.dataset.path } });
      toast(t('docs.removed'));
      renderDocs();
    } else if (what === 'add') {
      await addDocsFolder(btn.dataset.path);
    } else if (what === 'open') {
      openDocText(btn.dataset.id, Number(btn.dataset.page) || 0);
    }
  } catch (err) {
    toast(t(err.message));
  }
}

async function addDocsFolder(dir) {
  try {
    state.docs = await api('/api/documents/folders', { method: 'POST', body: { path: dir } });
    toast(t('docs.added'), { gold: true });
    renderDocs();
  } catch (err) {
    toast(t(err.message));
  }
}

async function searchDocs(q) {
  state.docsSearch.q = q;
  if (!q.trim()) {
    state.docsSearch.results = null;
  } else {
    try {
      state.docsSearch.results = (await api(`/api/documents/search?q=${encodeURIComponent(q)}`)).results;
    } catch (err) {
      toast(t(err.message));
      return;
    }
  }
  const box = $('#docs-results');
  if (box) box.innerHTML = docsResults();
}

async function loadLibraryList() {
  const box = $('#library-list');
  if (!box) return;
  try {
    const docs = await api('/api/library');
    if (state.view.name !== 'library') return;
    box.innerHTML = docs.length
      ? `<div class="task-list">${docs.map((d) => `<button class="file" data-doc="${esc(d.name)}"><span>📜 ${esc(docTitle(d.name))}</span><small>${esc(`${byName(d.by)} · ${relTime(d.updated)}`)}</small></button>`).join('')}</div>`
      : `<p class="empty">${esc(t('library.empty'))}</p>`;
  } catch (err) {
    box.innerHTML = `<p class="empty">${esc(t(err.message))}</p>`;
  }
}

const docTitle = (name) => name.replace(/\.md$/i, '');
const byName = (by) => (!by || by === 'you' ? t('library.you') : agentById(by)?.name || by);

async function openDoc(name, edit = false) {
  try {
    const doc = await api(`/api/library/${encodeURIComponent(name)}`);
    const body = edit
      ? `<textarea id="doc-edit" rows="18" style="min-height:50vh">${esc(doc.content)}</textarea>`
      : markdown(doc.content) + `<p class="note">${esc(t('library.meta', { by: byName(doc.by), time: relTime(doc.updated) }))}</p>`;
    const foot = edit
      ? `<button data-doc-action="cancel" data-doc-name="${esc(doc.name)}">${esc(t('settings.close'))}</button><button class="primary" data-doc-action="save" data-doc-name="${esc(doc.name)}">${esc(t('library.save'))}</button>`
      : `<button class="danger" data-doc-action="delete" data-doc-name="${esc(doc.name)}">🗑 ${esc(t('library.delete'))}</button><button data-doc-action="edit" data-doc-name="${esc(doc.name)}">✏️ ${esc(t('library.edit'))}</button>`;
    showViewer(`📜 ${docTitle(doc.name)}`, body, foot);
  } catch (err) {
    toast(t(err.message));
  }
}

// ---------- records (stats) & trophies ----------

// fitWidth: the room it's shown in (a chart in the side panel is narrower than one in a window)
function barChart(days, { value, label, format, stacked = null, fitWidth = 0, xlabel = (d) => d.date.slice(5) }) {
  // drawn at about the size it's shown, so the text stays readable on phones
  const width = Math.round(Math.max(260, Math.min(800, fitWidth || window.innerWidth - 90)));
  const height = fitWidth ? 140 : 170;
  const pad = { l: 34, r: 8, t: 10, b: 22 };
  const max = Math.max(...days.map((d) => (stacked ? stacked.reduce((s, k) => s + d[k], 0) : value(d))), 0);
  const niceMax = max <= 0 ? 1 : (() => {
    const p = 10 ** Math.floor(Math.log10(max));
    return [1, 2, 2.5, 5, 10].map((m) => m * p).find((m) => m >= max);
  })();
  const plotW = width - pad.l - pad.r;
  const plotH = height - pad.t - pad.b;
  const band = plotW / days.length;
  const bw = Math.min(24, band - 2);
  const y = (v) => pad.t + plotH - (v / niceMax) * plotH;
  const ticks = [0, niceMax / 2, niceMax];
  const bar = (x, y0, y1, cls, round) => {
    const h = Math.max(0, y0 - y1);
    if (h <= 0) return '';
    const r = round ? Math.min(4, bw / 2, h) : 0;
    return `<path class="bar ${cls}" d="M${x},${y0} L${x},${y1 + r} Q${x},${y1} ${x + r},${y1} L${x + bw - r},${y1} Q${x + bw},${y1} ${x + bw},${y1 + r} L${x + bw},${y0} Z"></path>`;
  };
  let marks = '';
  days.forEach((d, i) => {
    const x = pad.l + i * band + (band - bw) / 2;
    const tip = label(d);
    if (stacked) {
      let base = y(0);
      stacked.forEach((k, j) => {
        const v = d[k];
        if (!v) return;
        const top = y(stacked.slice(0, j + 1).reduce((s, kk) => s + d[kk], 0));
        const last = stacked.slice(j + 1).every((kk) => !d[kk]);
        marks += bar(x, base - (j ? 2 : 0), top, k, last);
        base = top;
      });
    } else marks += bar(x, y(0), y(value(d)), '', true);
    marks += `<rect x="${pad.l + i * band}" y="${pad.t}" width="${band}" height="${plotH}" fill="transparent" data-tip="${esc(tip)}" tabindex="0"></rect>`;
  });
  const grid = ticks.map((v) => `<line class="grid" x1="${pad.l}" x2="${width - pad.r}" y1="${y(v)}" y2="${y(v)}"></line><text x="${pad.l - 5}" y="${y(v) + 3}" text-anchor="end">${esc(format(v))}</text>`).join('');
  const every = band * 5 < 40 ? 10 : 5;
  const last = days.length - 1;
  const xlabels = days.map((d, i) => {
    if (i === last) return `<text x="${width - pad.r}" y="${height - 6}" text-anchor="end">${esc(xlabel(d))}</text>`;
    if (i % every || last - i < every) return ''; // no label crowding the last one
    return `<text x="${pad.l + i * band + band / 2}" y="${height - 6}" text-anchor="middle">${esc(xlabel(d))}</text>`;
  }).join('');
  return `<div class="chart-wrap"><svg class="chart" viewBox="0 0 ${width} ${height}" role="img">${grid}${marks}${xlabels}</svg><div class="chart-tip" hidden></div></div>`;
}

// A tooltip that follows the day under the pointer (or keyboard focus).
function bindChartTips(root) {
  for (const wrap of root.querySelectorAll('.chart-wrap')) {
    const tip = wrap.querySelector('.chart-tip');
    const show = (e) => {
      const target = e.target.closest?.('[data-tip]');
      if (!target) return;
      const box = target.getBoundingClientRect();
      const host = wrap.getBoundingClientRect();
      tip.textContent = target.dataset.tip;
      tip.hidden = false;
      // (the screen's pixels into the panel's own: a look can scale the panel, CSS zoom)
      const k = wrap.currentCSSZoom || 1;
      const half = tip.offsetWidth / 2;
      tip.style.left = `${Math.max(half, Math.min(host.width / k - half, (box.left + box.width / 2 - host.left) / k))}px`;
    };
    const hide = () => (tip.hidden = true);
    wrap.addEventListener('pointermove', show);
    wrap.addEventListener('focusin', show);
    wrap.addEventListener('pointerleave', hide);
    wrap.addEventListener('focusout', hide);
  }
}

async function openRecords() {
  const dlg = $('#modal');
  let s;
  let earned = null;
  try {
    [s, earned] = await Promise.all([api('/api/stats'), api('/api/earnings').catch(() => null)]);
  } catch (err) {
    return toast(t(err.message));
  }
  const days = s.days;
  const done30 = days.reduce((n, d) => n + d.done, 0);
  const failed30 = days.reduce((n, d) => n + d.failed, 0);
  const tokens30 = days.reduce((n, d) => n + (d.tokens || 0), 0);
  const minutes30 = days.reduce((n, d) => n + (d.minutes || 0), 0);
  const rate = done30 + failed30 ? Math.round((done30 / (done30 + failed30)) * 100) : 100;
  const agents = [...s.agents].sort((a, b) => b.done - a.done);
  dlg.innerHTML = `
    <div class="dialog-body">
      <div class="row head-row"><h2>📊 ${esc(t('records.title'))}</h2>${debugBtn('records')}</div>
      <p class="hint" style="margin-top:6px">${esc(t('records.hint'))}</p>
      <div class="stat-grid">
        <div class="stat-tile"><b>${done30}</b><span>${esc(t('records.done30'))}</span></div>
        <div class="stat-tile"><b>${rate}%</b><span>${esc(t('records.rate'))}</span></div>
        <div class="stat-tile"><b>${esc(fmtTokens(tokens30))}</b><span>${esc(t('records.tokens30'))}</span></div>
        <div class="stat-tile"><b>${s.open}</b><span>${esc(t('records.open'))}</span></div>
      </div>
      ${profitBox(earned?.summary, minutes30)}
      <p class="note">${esc(t('records.tip'))}</p>
      <h3>${esc(t('records.tokenChart'))}</h3>
      ${barChart(days, { value: (d) => d.tokens || 0, label: (d) => `${d.date}: ${t('records.tokenTip', { tokens: fmtTokens(d.tokens || 0), minutes: d.minutes || 0 })}`, format: (v) => fmtTokens(v) })}
      <h3>${esc(t('records.taskChart'))}</h3>
      <div class="legend"><span><i style="background:var(--ok)"></i>✅ ${esc(t('records.done'))}</span><span><i style="background:var(--bad)"></i>⚠️ ${esc(t('records.failed'))}</span></div>
      ${barChart(days, { stacked: ['done', 'failed'], label: (d) => `${d.date}: ✅ ${d.done} · ⚠️ ${d.failed}`, format: (v) => String(Math.round(v)) })}
      <details><summary class="note" style="cursor:pointer">${esc(t('records.table'))}</summary>
        <div class="table-wrap"><table class="records-table"><thead><tr><th>${esc(t('records.day'))}</th><th>✅</th><th>⚠️</th><th>${esc(t('records.tokens'))}</th></tr></thead>
        <tbody>${[...days].reverse().map((d) => `<tr><td>${esc(d.date)}</td><td>${d.done}</td><td>${d.failed}</td><td>${esc(fmtTokens(d.tokens || 0))}</td></tr>`).join('')}</tbody></table></div>
      </details>
      <h3>${esc(t('records.agents'))}</h3>
      <div class="table-wrap"><table class="records-table">
        <thead><tr><th>${esc(t('records.agent'))}</th><th>${esc(t('records.level'))}</th><th>✅</th><th>⚠️</th><th>${esc(t('records.tokens'))}</th></tr></thead>
        <tbody>${agents.map((x) => {
          const a = agentById(x.id);
          return `<tr><td>${esc(a?.emoji || '')} ${esc(a?.name || x.id)}</td><td>${x.level}</td><td>${x.done}</td><td>${x.failed}</td><td>${esc(fmtTokens(x.tokens))}</td></tr>`;
        }).join('')}</tbody>
      </table></div>
    </div>
    <div class="dialog-foot"><button class="primary" value="close" autofocus>${esc(t('settings.close'))}</button></div>`;
  dlg.querySelector('[value=close]').addEventListener('click', () => dlg.close());
  bindChartTips(dlg);
  dlg.showModal();
}

// Money made over the last 30 days (the AI on this PC costs nothing per task).
function profitBox(summary, minutes30) {
  if (!summary?.order?.length) return '';
  const lang = document.documentElement.lang || undefined;
  const fmt = (v, c) => `${(Math.round(v * 100) / 100).toLocaleString(lang, { maximumFractionDigits: 2 })} ${c}`;
  const earned = summary.order.map((c) => fmt(summary.currencies[c].days30, c)).join(' · ');
  return `<div class="box profit-box">
    <div>💵 <b>${esc(t('records.earned30', { v: earned }))}</b></div>
    <div class="note" style="margin:4px 0 0">${esc(t('records.aiFree30', { minutes: minutes30 }))}</div>
  </div>`;
}

async function openTrophies() {
  const dlg = $('#modal');
  let list = [];
  try {
    list = features.records ? (await api('/api/stats')).achievements : [];
  } catch (err) {
    return toast(t(err.message));
  }
  const unlocked = list.filter((a) => a.at).length;
  dlg.innerHTML = `
    <div class="dialog-body">
      <h2>🏆 ${esc(t('trophies.title'))}</h2>
      <p class="hint" style="margin-top:6px">${esc(t('trophies.hint', { n: unlocked, of: list.length }))}</p>
      <div class="trophies">${list.map((a) => `
        <div class="trophy ${a.at ? 'unlocked' : 'locked'}">
          <span class="icon" aria-hidden="true">${a.at ? a.icon : '🔒'}</span>
          <b>${esc(t(`ach.${a.id}`))}</b>
          <small>${esc(t(`ach.${a.id}.desc`))}</small>
          ${a.at ? `<small>${esc(new Date(a.at).toLocaleDateString())}</small>` : ''}
        </div>`).join('')}</div>
    </div>
    <div class="dialog-foot"><button class="primary" value="close" autofocus>${esc(t('settings.close'))}</button></div>`;
  dlg.querySelector('[value=close]').addEventListener('click', () => dlg.close());
  dlg.showModal();
}

function openHelp() {
  const dlg = $('#modal');
  const keys = [
    ['/', 'help.k.task'], ['1 … 0', 'help.k.agent'], ['Esc', 'help.k.back'], ['O', 'help.k.localai'], ['H', 'help.k.team'], ['W', 'help.k.live'], ['I', 'help.k.missions'],
    ...(features.research ? [['S', 'help.k.research']] : []), ...(features.training ? [['P', 'help.k.training']] : []), ...(features.usage ? [['A', 'help.k.usage']] : []),
    ['D', 'help.k.results'], ['L', 'help.k.questlog'], ['B', 'help.k.library'],
    ['R', 'help.k.records'], ['T', 'help.k.trophies'], ['F', 'help.k.follow'], ['+ / −', 'help.k.zoom'], ['C', 'help.k.recenter'],
    ['M', 'help.k.sound'], ['N', 'help.k.minimap'], ['E', 'help.k.engine'], ...(features.connections ? [['K', 'help.k.connections']] : []), ...(features.bunker ? [['G', 'help.k.bunker']] : []), ['V', 'help.k.looks'], ...(features.chat ? [['Q', 'help.k.chat']] : []), ...(features.terminal ? [['X', 'help.k.terminal']] : []), ...(features.web ? [['Z', 'help.k.web']] : []), ...(features.server ? [['Y', 'help.k.server']] : []), ...(canListen ? [['J', 'help.k.voice']] : []), ...(features.upgrade ? [['U', 'help.k.upgrade']] : []), ['?', 'help.k.help'],
  ];
  dlg.innerHTML = `
    <div class="dialog-body">
      <h2>📖 ${esc(t('help.title'))}</h2>
      <p class="hint" style="margin-top:6px">${esc(t('help.intro'))}</p>
      <h3>${esc(t('help.map'))}</h3>
      <ul class="steps">${['help.m1', 'help.m2', ...(game.view3d ? ['help.m3d1', 'help.m3d2'] : []), 'help.m3', 'help.m4', 'help.m5'].map((k) => `<li>${esc(t(k))}</li>`).join('')}</ul>
      <h3>${esc(t('help.keys'))}</h3>
      <div class="shortcuts">${keys.map(([k, label]) => `<span><kbd>${esc(k)}</kbd></span><span>${esc(t(label))}</span>`).join('')}</div>
    </div>
    <div class="dialog-foot"><button class="primary" value="close" autofocus>${esc(t('settings.close'))}</button></div>`;
  dlg.querySelector('[value=close]').addEventListener('click', () => dlg.close());
  dlg.showModal();
}

// ---------- notifications ----------

function askNotificationPermission() {
  try {
    if (features.notifications && 'Notification' in window && Notification.permission === 'default') Notification.requestPermission();
  } catch {
    // not available here
  }
}

function notify(title, body, taskId = null) {
  try {
    if (!features.notifications || !document.hidden || Notification.permission !== 'granted') return;
    const n = new Notification(title, { body: String(body).slice(0, 180), icon: '/icons/logo-256.png', tag: taskId ? `agent-hq-${taskId}` : 'agent-hq' });
    if (taskId) {
      n.onclick = () => {
        window.focus();
        openTask(taskId);
        n.close();
      };
    }
  } catch {
    // not available here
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
  dataChanged(); // names and colours show on the lists
  game.setAgents(state.agents);
  updateGameLabels();
}

function openWardrobe(index, create = false) {
  const agent = state.agents[index];
  if (!agent) return;
  const draft = startDesign(agent, index, create);
  const old = state.view.draft;
  if (state.view.name === 'wardrobe' && old?.slot === -1 && draft.slot === -1) {
    // The creator may choose the role after styling the character.
    for (const key of ['name','look','tab','angle','close']) draft[key] = old[key];
  }
  const from = state.view.name === 'agent' ? state.view : state.view.from;
  state.view = { name: 'wardrobe', id: agent.id, draft, from };
  game.select(agent.id);
  if (document.body.dataset.sheet === 'collapsed') setSheet('normal');
  renderPanel();
}

function showWardrobe() {
  const view = state.view;
  const exit = () => view.from ? openAgent(view.from.id, view.from.tab) : backToTeam();
  renderWardrobe(panel, view.draft, state.agents, {
    exit, change: openWardrobe,
    save: async body => {
      try {
        const updated = await api(`/api/agents/${view.id}/config`, { method: 'PUT', body });
        replaceAgent(updated);
        toast(t('wardrobe.applied'));
        if (state.view === view) openAgent(view.id);
      } catch (err) {
        toast(t(err.message));
      }
    },
  });
}

panel.addEventListener('click', e => {
  const b = e.target.closest('[data-edit-person], [data-create-person], [data-desk]');
  if (!b) return;
  const a = agentById(state.view.id) || state.agents[0];
  if (b.hasAttribute('data-desk')) {
    if (game.followId) game.follow(null);
    game.view3d?.deskView(a.office);
    return;
  }
  openWardrobe(state.agents.indexOf(a), b.hasAttribute('data-create-person'));
});

// ---------- panel clicks ----------

panel.addEventListener('change', async (e) => {
  if (e.target.id === 'file-input' && e.target.files?.length) {
    uploadFiles(state.view.id, [...e.target.files]);
    e.target.value = '';
  }
  if (e.target.matches('[data-action-priority]')) {
    try {
      await api(`/api/tasks/${state.view.id}/priority`, { method: 'POST', body: { priority: e.target.value } });
    } catch (err) {
      toast(t(err.message));
    }
  }
});

panel.addEventListener('click', async (e) => {
  const docsBtn = e.target.closest('[data-docs]');
  if (docsBtn) return docsAction(docsBtn);
  const idea = e.target.closest('[data-idea]')?.dataset.idea;
  if (idea) {
    const box = $('#agent-prompt');
    box.value = idea;
    box.focus();
    return;
  }
  const answer = e.target.closest('[data-answer]')?.dataset.answer;
  if (answer !== undefined) return sendAnswer(state.view.id, answer);
  const filter = e.target.closest('[data-quest-filter]')?.dataset.questFilter;
  if (filter) {
    state.quest.filter = filter;
    state.quest.limit = PAGE.quest;
    return renderQuestLog();
  }
  const lai = e.target.closest('[data-lai]');
  if (lai) return laiClick(lai);
  const grow = e.target.closest('[data-growth]');
  if (grow) return growthClick(grow);
  const missionCard = e.target.closest('[data-mission]')?.dataset.mission;
  if (missionCard) {
    state.mission = missionCard;
    renderPanel();
    panel.scrollTop = 0;
    return;
  }
  const cat = e.target.closest('[data-cat]')?.dataset.cat;
  if (cat) {
    state.missionCat = cat;
    return renderMissions();
  }
  const earnDelete = e.target.closest('[data-earn-delete]');
  if (earnDelete) {
    if (!armed(`earn-${earnDelete.dataset.earnDelete}`, earnDelete)) return;
    try {
      state.earnings = await api(`/api/earnings/${earnDelete.dataset.earnDelete}`, { method: 'DELETE' });
      renderEarnings();
    } catch (err) {
      toast(t(err.message));
    }
    return;
  }
  const resultsFilter = e.target.closest('[data-results-filter]')?.dataset.resultsFilter;
  if (resultsFilter) {
    state.results.filter = resultsFilter;
    state.results.limit = PAGE.results;
    return renderResultList();
  }
  const oldRun = e.target.closest('[data-result-run]');
  if (oldRun) return openOldResult(oldRun.dataset.resultTask, Number(oldRun.dataset.resultRun));
  const resultFile = e.target.closest('[data-result-file]');
  if (resultFile) return openFile(resultFile.dataset.agentId, resultFile.dataset.resultFile);
  const step = e.target.closest('[data-step-check]');
  if (step) return toggleStep(Number(step.dataset.stepCheck), step);
  const rating = e.target.closest('[data-rate]');
  if (rating) return rateResult(Number(rating.dataset.rate));
  const doc = e.target.closest('[data-doc]')?.dataset.doc;
  if (doc) return openDoc(doc);
  const dl = e.target.closest('[data-download-note]')?.dataset.downloadNote;
  if (dl) return downloadFile(`/api/agents/${state.view.id}/notes/${encodeURIComponent(dl)}?download=1`, dl).catch((err) => toast(t(err.message)));
  const given = e.target.closest('[data-given]')?.dataset.given;
  if (given) return openGiven(given);
  const target = e.target.closest('[data-agent],[data-task],[data-tab],[data-file],[data-upload],[data-remove-upload],[data-action]');
  if (!target) return;
  if (target.dataset.agent) return openAgent(target.dataset.agent);
  if (target.dataset.task) return openTask(target.dataset.task);
  if (target.dataset.tab) {
    state.view.tab = target.dataset.tab;
    return renderPanel();
  }
  if (target.dataset.file) return openFile(state.view.id, target.dataset.file);
  if (target.dataset.upload) return openUpload(state.view.id, target.dataset.upload);
  if (target.dataset.removeUpload) {
    if (!armed(`upload-${target.dataset.removeUpload}`, target)) return;
    try {
      await api(`/api/agents/${state.view.id}/files/${target.dataset.removeUpload}`, { method: 'DELETE' });
      toast(t('files.removed'));
      renderFiles(agentById(state.view.id));
    } catch (err) {
      toast(t(err.message));
    }
    return;
  }
  const action = target.dataset.action;
  try {
    if (action === 'team') backToTeam();
    if (action === 'engine-open') openEngine();
    if (action === 'results') openResults();
    if (action === 'more-results') {
      state.results.limit += PAGE.results;
      renderResultList();
    }
    if (action === 'earn-csv') exportEarnings();
    if (action === 'live') openLive();
    if (action === 'missions-back') {
      state.mission = null;
      renderPanel();
    }
    if (action === 'research-open') openResearch();
    if (action === 'train-now') await trainNow(target.dataset.agentId);
    if (action === 'train-all') await trainNow('all');
    if (action === 'bench') await runBench(target.dataset.model);
    if (action === 'retry-failed') {
      const res = await api('/api/tasks/retry-failed', { method: 'POST', body: state.results.agent ? { agentId: state.results.agent } : {} });
      toast(t('results.retried', { n: res.retried }));
      play('assign');
    }
    if (action === 'more-quests') {
      state.quest.limit += PAGE.quest;
      renderQuestList();
    }
    if (action === 'more-agent') {
      state.agentLimit += PAGE.agent;
      renderAgentTasks();
    }
    if (action === 'results-seen') {
      const res = await api('/api/tasks/seen', { method: 'POST', body: state.results.agent ? { agentId: state.results.agent } : {} });
      toast(t('results.marked', { n: res.changed }));
    }
    if (action === 'read-result') openReader();
    if (action === 'star') {
      const task = state.tasks.get(state.view.id);
      if (task) {
        state.tasks.set(task.id, await api(`/api/tasks/${task.id}/star`, { method: 'POST', body: { starred: !task.starred } }));
        toast(t(task.starred ? 'results.unstarredToast' : 'results.starredToast'));
        renderTaskDetails();
      }
    }
    if (action === 'results-export') {
      await downloadFile('/api/results/export', `agent-hq-results-${new Date().toLocaleDateString('sv')}.zip`);
    }
    if (action === 'feedback-save' || action === 'feedback-redo') await sendFeedback(action === 'feedback-redo');
    if (action === 'engine-start-all') await startEngine();
    if (action === 'engine-start') await startEngine([...panel.querySelectorAll('[data-sector]:checked')].map((el) => el.dataset.sector));
    if (action === 'engine-now') {
      const res = await api('/api/engine/now', { method: 'POST', body: {} });
      toast(waitsForHours() ? t('hours.later', { from: state.hours.from }) : t('engine.nowStarted', { n: res.started }));
    }
    if (action === 'engine-stop') {
      if (!armed('engine-stop', target)) return;
      const res = await api('/api/engine/stop', { method: 'POST', body: {} });
      toast(t('engine.stopped', { n: res.stopped }));
    }
    if (action === 'locate') game.focus(state.view.id);
    if (action === 'follow') {
      game.follow(game.followId === state.view.id ? null : state.view.id);
      renderTop();
      renderPanel();
    }
    if (action === 'rest') {
      const a = agentById(state.view.id);
      await saveAgentConfig(a.id, { paused: !a.brain?.paused }, { quiet: true });
      toast(t(a.brain?.paused ? 'rest.woke' : 'rest.slept', { name: a.name }));
    }
    if (action === 'back-agent') openAgent(state.view.agentId);
    if (action === 'local-ais') openLocalAis();
    if (action === 'cancel-task') await api(`/api/tasks/${state.view.id}/cancel`, { method: 'POST', body: {} });
    if (action === 'retry-task') await api(`/api/tasks/${state.view.id}/retry`, { method: 'POST', body: {} });
    if (action === 'speak-result') {
      const id = state.view.id;
      if (speakingId() === id) return stopSpeaking();
      const full = state.openTask?.id === id ? state.openTask : await api(`/api/tasks/${id}`);
      const a = agentById(full.agentId);
      if (!speak(full.result, { id, agentIndex: state.agents.indexOf(a) })) toast(t('voice.nothing'));
      return;
    }
    if (action === 'copy-result') {
      const full = state.openTask?.id === state.view.id ? state.openTask : await api(`/api/tasks/${state.view.id}`);
      try {
        await navigator.clipboard.writeText(full.result);
        toast(t('task.copied'));
      } catch {
        toast(t('task.copyFailed'));
      }
    }
    if (action === 'download-result') {
      const full = state.openTask?.id === state.view.id ? state.openTask : await api(`/api/tasks/${state.view.id}`);
      const name = `${agentById(full.agentId)?.name || 'agent'}-${full.prompt.slice(0, 40).replace(/[^\p{L}\p{N}\- ]+/gu, '').trim().replace(/\s+/g, '-') || 'result'}.md`;
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([full.result], { type: 'text/markdown' }));
      link.download = name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 5000);
    }
    if (action === 'debug-task') {
      const id = state.view.id;
      state.debugPending = id;
      renderTaskDetails();
      try {
        const debug = await api(`/api/tasks/${id}/debug`, { method: 'POST', body: {} });
        if (state.openTask?.id === id) state.openTask.debug = debug;
      } catch (err) {
        toast(t(err.message));
      } finally {
        state.debugPending = null;
        if (state.view.name === 'task' && state.view.id === id) renderTaskDetails();
      }
    }
    if (action === 'debug-retry') {
      const prompt = $('#debug-retry-text')?.value.trim();
      const agentId = state.view.agentId;
      if (prompt) {
        const task = await api(`/api/agents/${agentId}/tasks`, { method: 'POST', body: { prompt } });
        state.tasks.set(task.id, task);
        toast(t('toast.assigned', { name: agentById(agentId)?.name }));
        openTask(task.id);
      }
    }
    if (action === 'delete-task') {
      if (!armed(`task-${state.view.id}`, target)) return;
      const agentId = state.view.agentId;
      await api(`/api/tasks/${state.view.id}`, { method: 'DELETE' });
      state.tasks.delete(state.view.id);
      toast(t('task.deleted'));
      openAgent(agentId);
    }
    if (action === 'clear-agent' || action === 'clear-all') {
      if (!armed(action, target)) return;
      const res = await api('/api/tasks/clear', { method: 'POST', body: action === 'clear-agent' ? { agentId: state.view.id } : {} });
      toast(t('quest.cleared', { n: res.removed }));
    }
  } catch (err) {
    toast(t(err.message));
  }
});

// ---------- the viewer's buttons (library docs, files) ----------

$('#viewer').addEventListener('click', async (e) => {
  const docsNext = e.target.closest('[data-docs-next]');
  if (docsNext) return openDocText(docsNext.dataset.docsNext, Number(docsNext.dataset.page) || 0);
  const file = e.target.closest('[data-reader-file]');
  if (file) return openFile(file.dataset.agentId, file.dataset.readerFile);
  const b = e.target.closest('[data-doc-action],[data-viewer-download]');
  if (!b) return;
  if (b.dataset.viewerDownload) {
    downloadFile(`/api/agents/${b.dataset.agentId}/notes/${encodeURIComponent(b.dataset.viewerDownload)}?download=1`, b.dataset.viewerDownload).catch((err) => toast(t(err.message)));
    return;
  }
  const name = b.dataset.docName;
  const action = b.dataset.docAction;
  try {
    if (action === 'edit') return openDoc(name, true);
    if (action === 'cancel') return openDoc(name);
    if (action === 'save') {
      await api(`/api/library/${encodeURIComponent(name)}`, { method: 'PUT', body: { content: $('#doc-edit').value } });
      toast(t('library.saved'));
      openDoc(name);
      loadLibraryList();
    }
    if (action === 'delete') {
      if (!armed(`doc-${name}`, b)) return;
      await api(`/api/library/${encodeURIComponent(name)}`, { method: 'DELETE' });
      $('#viewer').close();
      toast(t('library.deleted'));
      loadLibraryList();
    }
  } catch (err) {
    toast(t(err.message));
  }
});
$('#viewer-close').addEventListener('click', () => $('#viewer').close());

// ---------- top bar & toolbar ----------

// Who is signed in (on another device): the chip in the top bar, to one's account.
function renderMe() {
  const b = $('#btn-me');
  const me = state.me;
  if (!b) return;
  b.hidden = !me?.who || me.here;
  if (b.hidden) return;
  b.innerHTML = `<span aria-hidden="true">${me.secure ? '🔒' : '👤'}</span> <span class="label">${esc(me.who.name)}</span>`;
  b.title = t('me.chip', { name: me.who.name, role: t(`srv.role.${me.who.role}`) });
}
$('#btn-me').addEventListener('click', () => {
  state.srv.tab = 'people';
  openServer();
});

$('#btn-pause').addEventListener('click', async () => {
  try {
    const res = await api('/api/pause', { method: 'POST', body: { paused: !state.paused } });
    state.paused = res.paused;
    renderTop();
  } catch (err) {
    toast(t(err.message));
  }
});

function toggleSound() {
  setSound(!soundOn());
  if (soundOn()) play('done');
  toast(t(soundOn() ? 'sound.on' : 'sound.off'));
  renderTop();
}

function toggleMinimap() {
  state.minimap = !state.minimap;
  try {
    localStorage.setItem('hq-minimap', state.minimap ? 'on' : 'off');
  } catch {
    // fine
  }
  renderTop();
}

function toggleFollow() {
  const id = state.view.name === 'agent' || state.view.name === 'task' ? state.view.agentId || state.view.id : null;
  if (game.followId) game.follow(null);
  else if (id && agentById(id)) game.follow(id);
  else toast(t('tool.followPick'));
  renderTop();
}

const TOOLS = {
  team: () => backToTeam(),
  localai: () => openLocalAi(),
  terminal: () => openTerminal(),
  chat: () => openChat(),
  web: () => openWeb(),
  accounts: () => openAccounts(),
  server: () => openServer(),
  live: () => openLive(),
  missions: () => openMissions(),
  research: () => (features.research ? openResearch() : null),
  training: () => (features.training ? openTraining() : null),
  bunker: () => (features.bunker ? openBunker() : null),
  voice: () => (canListen || inWindow ? openVoiceCommand() : null),
  looks: () => openLooks(),
  usage: () => (features.usage ? openUsage() : null),
  bubbles: toggleBubbles,
  engine: () => (features.engine ? openEngine() : null),
  connections: () => (features.connections ? openSetup({ step: 'connect' }) : null),
  results: openResults,
  upgrade: () => (features.upgrade ? openUpgrade() : null),
  questlog: () => (features.questlog ? openQuestLog() : null),
  library: () => (features.library ? openLibrary() : toast(t('feature.serverOnly'))),
  records: () => (features.records ? openRecords() : toast(t('feature.serverOnly'))),
  trophies: () => (features.records ? openTrophies() : toast(t('feature.serverOnly'))),
  follow: toggleFollow,
  zoomin: () => game.zoomBy(1.25),
  zoomout: () => game.zoomBy(0.8),
  recenter: () => game.resetCamera(),
  minimap: toggleMinimap,
  sound: toggleSound,
  ipad: () => openIpadDialog(),
  help: openHelp,
  walk: () => game.view3d?.startWalk(),
};

// ---------- the 3D headquarters: cards on things and people, walking about (world-card.js) ----------

// While one walks about the panels are away; a place opened from a card brings the panel back over the view.
const showPanel = () => {
  if (game.view3d?.walker) document.documentElement.dataset.walk = 'open';
};
const hidePanel = () => {
  if (document.documentElement.dataset.walk === 'open') document.documentElement.dataset.walk = '';
};
worldCard = new WorldCard({
  el: $('#world-card'), game, t, esc, play, toast,
  agents: () => state.agents,
  features: () => features,
  portrait: portraitOf,
  small: () => SHEET_QUERY.matches,
  asking: () => [...state.tasks.values()].filter((x) => x.question && !x.question.answer),
  unread: () => unreadCount(),
  statusOf: (a) => (a.live?.activity && a.live.status !== 'idle' ? t(a.live.activity) : a.brain?.paused ? `💤 ${t('w3.resting', { name: a.name })}` : classTitle(a)),
  assign: (id, prompt) => assignTask(id, { prompt, priority: 'normal' }),
  assignTeam: (prompt) => assignTeamTask({ prompt, priority: 'normal' }),
  answer: sendAnswer,
  open: (place) => {
    showPanel();
    if (PLACES[place].tab) {
      eng.tab = PLACES[place].tab;
      store('hq-engine-tab', eng.tab);
      openEngine();
    } else if (place === 'settings') openSettings();
    else TOOLS[place]?.();
  },
  openAgent: (id, tab) => {
    showPanel();
    openAgent(id, tab);
  },
  openTask: (id) => {
    showPanel();
    openTask(id);
  },
  wardrobe: (id) => {
    showPanel();
    openWardrobe(state.agents.findIndex((a) => a.id === id));
  },
  rest: async (id) => {
    const a = agentById(id);
    if (await saveAgentConfig(id, { paused: !a.brain?.paused }, { quiet: true })) toast(t(a.brain?.paused ? 'rest.woke' : 'rest.slept', { name: a.name }));
  },
  follows: (id) => {
    game.follow(game.followId === id ? null : id);
    renderTop();
  },
  clear: async (button) => {
    if (!armed('w3-clear', button)) return false;
    try {
      toast(t('quest.cleared', { n: (await api('/api/tasks/clear', { method: 'POST', body: {} })).removed }));
      return true;
    } catch (err) {
      toast(t(err.message));
      return false;
    }
  },
});
walkHud = new WalkHud({ el: $('#walk-hud'), game, t, esc, nameOf: (thing) => worldCard.nameOf(thing) });
game.thingName = (thing) => worldCard.nameOf(thing);
// a click in the 3D view: a card on the person or the thing; an office's floor is its agent's
game.onPoint = (on) => {
  hidePanel();
  if (on.person) {
    const { id } = on.person.r;
    worldCard.show(on);
    if (game.view3d.walker || SHEET_QUERY.matches) game.select(id);
    else openAgent(id);
    return;
  }
  if (on.thing) return worldCard.show(on);
  worldCard.close();
  const a = on.office === undefined ? null : state.agents.find((x) => x.office === on.office);
  if (a) openAgent(a.id);
};
game.onWalk = (on) => {
  worldCard.close();
  document.documentElement.toggleAttribute('data-walk', on);
  if (on) walkHud.start();
  else walkHud.stop();
  layout();
  renderTop();
};
game.onRoom = (id) => walkHud.room(game.labels3d?.[id]);
game.onStep = (floor) => play(`step-${floor}`);
game.onMeet = (id) => game.say(id, worldCard.line('w3.lines.hello'), 2.6);
document.addEventListener('pointerdown', (e) => {
  if (e.target.id === 'world3d') hidePanel();
}, true);

for (const bar of [$('#toolbar'), $('#mapdock')]) {
  bar.addEventListener('click', (e) => {
    const tool = e.target.closest('[data-tool]')?.dataset.tool;
    if (tool) TOOLS[tool]?.();
  });
}
$('#btn-ipad').hidden = !features.ipad;
$('#chip-done').addEventListener('click', openResults);
$('#chip-host').addEventListener('click', () => openLocalAi());
for (const [tool, flag] of [['localai', 'host'], ['engine', 'engine'], ['connections', 'connections'], ['upgrade', 'upgrade'], ['library', 'library'], ['records', 'records'], ['trophies', 'records'], ['questlog', 'questlog'], ['research', 'research'], ['training', 'training'], ['usage', 'usage'], ['bunker', 'bunker'], ['terminal', 'terminal'], ['chat', 'chat'], ['web', 'web'], ['accounts', 'accounts']]) {
  $(`#toolbar [data-tool="${tool}"]`).hidden = !features[flag];
}

$('#banners').addEventListener('click', async (e) => {
  const ui = e.target.closest('[data-ui-action]');
  if (ui && /^(host-|localai$)/.test(ui.dataset.uiAction)) return hostAction(ui.dataset.uiAction, ui.dataset.model || '');
  if (ui?.dataset.uiAction === 'setup') return openSetup();
  if (ui?.dataset.uiAction === 'settings') return openSettings();
  if (ui?.dataset.uiAction === 'training') return openTraining();
  if (ui?.dataset.uiAction === 'bunker') return openBunker();
  if (ui?.dataset.uiAction === 'connections') return openSetup({ step: 'connect' });
  if (ui?.dataset.uiAction === 'answer') return openTask(ui.dataset.taskId);
  const action = e.target.closest('[data-notice-action]')?.dataset.noticeAction;
  if (!action) return;
  try {
    await api(`/api/${action}`, { method: 'POST', body: {} });
  } catch (err) {
    toast(t(err.message));
  }
});

const langSelect = $('#lang');
langSelect.innerHTML = Object.entries(LANGUAGES).map(([code, name]) => `<option value="${code}">${esc(name)}</option>`).join('');
langSelect.addEventListener('change', async () => {
  await setLanguage(langSelect.value);
  api('/api/settings', { method: 'PUT', body: { language: langSelect.value } }).catch((err) => toast(t(err.message)));
});

async function setLanguage(code) {
  langSelect.value = code;
  await loadLanguage(code);
  updateGameLabels();
  renderTop();
  renderFeed(); // (the live bar is outside the panel: it kept the language it was first drawn in)
  renderPanel();
}

// ---------- keyboard shortcuts ----------

document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const typing = e.target.closest?.('input, textarea, select, [contenteditable]');
  const dialogOpen = document.querySelector('dialog[open]');
  if (game.view3d?.walker) {
    // walking about, the letters are for walking (world3d-walk.js); Esc goes back a step at a time
    if (e.key !== 'Escape' || dialogOpen || typing) return;
    if (worldCard.on) worldCard.close();
    else if (document.documentElement.dataset.walk === 'open') hidePanel();
    else game.view3d.stopWalk();
    return;
  }
  if (e.key === 'Escape' && !dialogOpen && !typing) {
    if (game.view3d?.aiming) return game.view3d.endAim(null);
    if (worldCard.on) return worldCard.close();
  }
  if (e.key === 'Escape') {
    if (dialogOpen || typing) return; // the browser closes dialogs; Esc in a box leaves it
    if (state.view.name === 'task') return openAgent(state.view.agentId);
    if (state.view.name !== 'team') return backToTeam();
    return;
  }
  if (typing || dialogOpen) return;
  const key = e.key.toLowerCase();
  if (e.key === '/') {
    e.preventDefault();
    ($('#chat-input') || $('#agent-prompt') || $('#quick-prompt') || $('#followup-text'))?.focus();
    return;
  }
  if (/^[0-9]$/.test(e.key)) {
    const a = state.agents[(Number(e.key) + 9) % 10];
    if (a) openAgent(a.id);
    return;
  }
  const map = { y: 'server', q: 'chat', x: 'terminal', z: 'web', j: 'voice', v: 'looks', g: 'bunker', o: 'localai', h: 'team', w: 'live', i: 'missions', s: 'research', p: 'training', a: 'usage', d: 'results', e: 'engine', k: 'connections', u: 'upgrade', l: 'questlog', b: 'library', r: 'records', t: 'trophies', f: 'follow', c: 'recenter', m: 'sound', n: 'minimap', '+': 'zoomin', '=': 'zoomin', '-': 'zoomout', '?': 'help' };
  if (map[key] || map[e.key]) {
    e.preventDefault();
    TOOLS[map[key] || map[e.key]]();
  }
  const pan = { arrowleft: [80, 0], arrowright: [-80, 0], arrowup: [0, 80], arrowdown: [0, -80] }[key];
  if (pan) {
    e.preventDefault();
    game.panBy(...pan);
  }
});

// ---------- voice (voice.js) ----------
//
// Say a task instead of typing it (a 🎤 in every task box, and a voice
// command: J, or the 🎤 in the top bar), and hear results read out.

const speechLang = () => (document.documentElement.lang === 'tr' ? 'tr-TR' : 'en-US');
const micBlocked = () => Boolean(state.settings.offline);

function speakButton(taskId) {
  const on = speakingId() === taskId;
  return `<button type="button" data-action="speak-result" data-speak-id="${esc(taskId)}" aria-pressed="${on}">${on ? '⏹' : '🔊'} ${esc(t(on ? 'voice.stop' : 'voice.read'))}</button>`;
}
// (the buttons follow the reading: Stop while it reads, Read aloud after)
onSpeaking(() => {
  for (const b of document.querySelectorAll('[data-speak-id]')) b.outerHTML = speakButton(b.dataset.speakId);
});

function voiceError(code) {
  if (!code || code === 'no-speech' || code === 'aborted') return code === 'no-speech' ? toast(t('voice.err.no-speech')) : null;
  toast(t(`voice.err.${['not-allowed', 'service-not-allowed', 'network', 'audio-capture', 'unsupported', 'language-not-supported'].includes(code) ? code : 'failed'}`));
}

// A 🎤 next to the task boxes: what you say is written into the box.
let dictation = null; // { stop, box, button }
function addMics(root = document) {
  if (!canListen) return;
  for (const box of root.querySelectorAll('form.composer textarea[name="prompt"], form.composer textarea[name="answer"], form.composer textarea[name="question"], #answer-text')) {
    if (box.dataset.mic) continue;
    box.dataset.mic = '1';
    const wrap = document.createElement('div');
    wrap.className = 'mic-wrap';
    box.replaceWith(wrap);
    wrap.append(box);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mic';
    btn.dataset.mic = '1';
    btn.textContent = '🎤';
    btn.title = t(micBlocked() ? 'voice.offline' : 'voice.dictate');
    btn.setAttribute('aria-label', t('voice.dictate'));
    wrap.append(btn);
  }
}
new MutationObserver(() => {
  addMics(panel);
  loadThumbs(panel);
}).observe(panel, { childList: true, subtree: true });

// Small pictures of the images an agent made, on its result (kept, so a
// result redrawn every second while the team works doesn't ask again).
const thumbs = new Map(); // agent|file -> data URL (or a promise of one)
function loadThumbs(root) {
  // (and the pictures given with a task or sent in the chat: by the path that shows them)
  for (const img of root.querySelectorAll('img[data-thumb-src]:not([src])')) {
    const key = img.dataset.thumbSrc;
    if (typeof thumbs.get(key) === 'string') {
      if (thumbs.get(key)) img.src = thumbs.get(key);
      continue;
    }
    if (!thumbs.has(key)) {
      thumbs.set(key, api(key)
        .then((f) => {
          thumbs.set(key, f.dataUrl || '');
          for (const el of panel.querySelectorAll('img[data-thumb-src]:not([src])')) if (el.dataset.thumbSrc === key && f.dataUrl) el.src = f.dataUrl;
        })
        .catch(() => thumbs.delete(key)));
    }
  }
  for (const img of root.querySelectorAll('img[data-thumb]:not([src])')) {
    const key = `${img.dataset.thumbAgent}|${img.dataset.thumb}`;
    if (typeof thumbs.get(key) === 'string') {
      img.src = thumbs.get(key);
      continue;
    }
    if (!thumbs.has(key)) {
      thumbs.set(key, api(`/api/agents/${img.dataset.thumbAgent}/notes/${encodeURIComponent(img.dataset.thumb)}`)
        .then((n) => {
          thumbs.set(key, n.dataUrl || '');
          for (const el of panel.querySelectorAll('img[data-thumb]:not([src])')) if (`${el.dataset.thumbAgent}|${el.dataset.thumb}` === key && n.dataUrl) el.src = n.dataUrl;
        })
        .catch(() => thumbs.delete(key)));
    }
  }
}

function stopDictation() {
  dictation?.stop();
}

function dictate(btn) {
  const box = btn.parentElement.querySelector('textarea');
  if (dictation) {
    const same = dictation.button === btn;
    stopDictation();
    if (same) return;
  }
  if (micBlocked()) return toast(t('voice.offline'));
  const base = box.value.replace(/\s+$/, '');
  const sep = base ? ' ' : '';
  btn.classList.add('on');
  box.focus();
  // (the box may be drawn again while listening, e.g. the answer box of a
  // task that updates: what's heard goes to the one on screen)
  const target = () => (box.isConnected ? box : (box.id && document.getElementById(box.id)) || box);
  const session = listen({
    lang: speechLang(),
    onText: (final, interim) => {
      const el = target();
      el.value = `${base}${sep}${[final, interim].filter(Boolean).join(' ')}`;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    },
    onEnd: (err, final) => {
      btn.classList.remove('on');
      const el = target();
      el.value = `${base}${final ? sep + final : ''}`;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      if (dictation?.button === btn) dictation = null;
      voiceError(err);
      el.focus();
    },
  });
  dictation = { stop: () => session.stop(), box, button: btn };
}
panel.addEventListener('click', (e) => {
  const mic = e.target.closest('button.mic');
  if (!mic) return;
  e.preventDefault();
  e.stopPropagation();
  dictate(mic);
}, true);

// The voice command: "Nova, research the best-selling planners" (or, with no
// name, to the agent on screen or the whole team). It's shown before it's sent.
const voiceInWindow = /Windows/.test(navigator.userAgent) ? 'voice.inWindow' : 'voice.inWindow.other';
let voiceCmd = null;
function openVoiceCommand() {
  if (inWindow) return toast(t(voiceInWindow), { action: { label: t('app.openBrowser'), run: openInBrowser } });
  if (!canListen) return toast(t('voice.err.unsupported'));
  if (micBlocked()) return toast(t('voice.offline'));
  if (voiceCmd?.session) return voiceCmd.session.stop();
  stopSpeaking();
  const box = $('#voice-cmd');
  const onScreen = state.view.name === 'agent' ? state.view.id : state.view.name === 'task' ? state.tasks.get(state.view.id)?.agentId : null;
  const me = { onScreen, text: '' };
  voiceCmd = me;
  box.hidden = false;
  box.innerHTML = `<div class="vc-listen"><span class="vc-dot" aria-hidden="true"></span><div><b>${esc(t('voice.listening'))}</b><small>${esc(t('voice.say'))}</small><p class="vc-text" id="vc-text" aria-live="polite"></p></div><button type="button" class="ghost" data-vc="stop">${esc(t('voice.done'))}</button></div>`;
  // (a listening stopped by "Again" ends a moment later: then it's no longer this one)
  me.session = listen({
    lang: speechLang(),
    continuous: false,
    onText: (final, interim) => {
      if (voiceCmd !== me) return;
      me.text = final;
      const el = $('#vc-text');
      if (el) el.textContent = [final, interim].filter(Boolean).join(' ');
    },
    onEnd: (err, final) => {
      if (voiceCmd !== me) return;
      me.session = null;
      if (!final) {
        box.hidden = true;
        voiceCmd = null;
        return voiceError(err || 'no-speech');
      }
      showVoiceCommand(final);
    },
  });
}

function showVoiceCommand(text) {
  const box = $('#voice-cmd');
  const cmd = parseCommand(text, state.agents.map((a) => ({ id: a.id, name: a.name })));
  const agentId = cmd.agentId || voiceCmd.onScreen || null;
  const to = agentId ? agentById(agentId) : null;
  voiceCmd = { ...voiceCmd, agentId, prompt: cmd.prompt };
  box.innerHTML = `<div class="vc-confirm">
      <div class="vc-to">${to ? `${esc(to.emoji)} ${esc(t('voice.to', { name: to.name }))}` : `👥 ${esc(t('voice.toTeam'))}`}</div>
      <textarea id="vc-prompt" rows="2" aria-label="${esc(t('voice.task'))}">${esc(cmd.prompt)}</textarea>
      <div class="vc-actions">
        <button type="button" class="ghost" data-vc="cancel">${esc(t('voice.cancel'))}</button>
        <button type="button" data-vc="again">🎤 ${esc(t('voice.again'))}</button>
        <button type="button" class="primary" data-vc="send">${esc(t('voice.send'))}</button>
      </div>
    </div>`;
  $('#vc-prompt').focus();
}

async function sendVoiceCommand() {
  const prompt = $('#vc-prompt')?.value.trim();
  if (!prompt) return toast(t('voice.nothing'));
  const { agentId } = voiceCmd;
  try {
    const task = agentId
      ? await api(`/api/agents/${agentId}/tasks`, { method: 'POST', body: { prompt } })
      : await api('/api/team/tasks', { method: 'POST', body: { prompt } });
    if (task?.id) state.tasks.set(task.id, task);
    toast(t('toast.assigned', { name: agentId ? agentById(agentId).name : t('team.whole') }));
    play('assign');
    closeVoiceCommand();
  } catch (err) {
    toast(t(err.message));
  }
}

function closeVoiceCommand() {
  voiceCmd?.session?.abort?.();
  voiceCmd = null;
  $('#voice-cmd').hidden = true;
}

$('#voice-cmd').addEventListener('click', (e) => {
  const what = e.target.closest('[data-vc]')?.dataset.vc;
  if (what === 'stop') voiceCmd?.session?.stop();
  if (what === 'cancel') closeVoiceCommand();
  if (what === 'again') {
    closeVoiceCommand();
    openVoiceCommand();
  }
  if (what === 'send') sendVoiceCommand();
});
// Esc stops the voice command wherever the focus is
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && voiceCmd && !$('#voice-cmd').hidden) {
    e.stopImmediatePropagation();
    closeVoiceCommand();
  }
}, true);
$('#voice-cmd').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeVoiceCommand();
  if (e.key === 'Enter' && !e.shiftKey && e.target.id === 'vc-prompt') {
    e.preventDefault();
    sendVoiceCommand();
  }
});
if (canListen || inWindow) {
  $('#btn-voice').hidden = false;
  $('#btn-voice').addEventListener('click', () => openVoiceCommand());
}

// Reading out by itself (Settings › Voice): finished work and agents' questions.
async function readOutDone(task) {
  if (!canSpeak || !voicePrefs().auto) return;
  try {
    const full = await api(`/api/tasks/${task.id}`);
    const a = agentById(task.agentId);
    const head = t('voice.finished', { name: a?.name || '' });
    const body = String(full.digest?.summary || full.result || '').slice(0, 900);
    speak(`${head}. ${task.digest?.title || ''}. ${body}`, { id: task.id, agentIndex: state.agents.indexOf(a) });
  } catch {
    // (nothing to read)
  }
}
function readOutQuestion(a, text) {
  if (!canSpeak || !voicePrefs().auto) return;
  speak(`${t('ask.title', { name: a.name })}. ${text}`, { agentIndex: state.agents.indexOf(a) });
}

// Settings › Voice (this device's own: voices differ from one device to the next).
function voiceSettings() {
  if (!canListen && !canSpeak) return '';
  const p = voicePrefs();
  const lang = document.documentElement.lang === 'tr' ? 'tr' : 'en';
  const list = voices().slice().sort((x, y) => Number(!x.lang.toLowerCase().startsWith(lang)) - Number(!y.lang.toLowerCase().startsWith(lang)) || x.name.localeCompare(y.name));
  const rates = [0.8, 0.9, 1, 1.1, 1.25, 1.5];
  return `
        <h3>🎙️ ${esc(t('voice.title'))}</h3>
        <p class="note" style="margin-top:0">${esc(canListen ? t('voice.listenHint') : t(inWindow ? voiceInWindow : 'voice.err.unsupported'))}</p>
        ${canSpeak ? `<div class="row">
          <div><label for="set-voice">${esc(t('voice.voice'))}</label><select id="set-voice" data-voice-pref="voice">
            <option value="">${esc(t('voice.auto'))}</option>
            ${list.map((v) => `<option value="${esc(v.voiceURI)}" ${v.voiceURI === p.voice ? 'selected' : ''}>${esc(v.name)} · ${esc(v.lang)}${v.localService === false ? ` · ${esc(t('voice.online'))}` : ''}</option>`).join('')}
          </select></div>
          <div><label for="set-voice-rate">${esc(t('voice.rate'))}</label><select id="set-voice-rate" data-voice-pref="rate">${rates.map((r) => `<option value="${r}" ${Number(p.rate) === r ? 'selected' : ''}>${r}×</option>`).join('')}</select></div>
        </div>
        <label class="ability" style="margin-top:6px"><input type="checkbox" id="set-voice-auto" data-voice-pref="auto" ${p.auto ? 'checked' : ''} /><span>${esc(t('voice.autoRead'))}<small>${esc(t('voice.autoReadHint'))}</small></span></label>
        <label class="ability"><input type="checkbox" id="set-voice-agents" data-voice-pref="perAgent" ${p.perAgent ? 'checked' : ''} /><span>${esc(t('voice.perAgent'))}<small>${esc(t('voice.perAgentHint'))}</small></span></label>
        <label class="ability"><input type="checkbox" id="set-voice-online" data-voice-pref="onlineVoices" ${p.onlineVoices ? 'checked' : ''} /><span>${esc(t('voice.onlineVoices'))}<small>${esc(t('voice.onlineVoicesHint'))}</small></span></label>
        <div class="row"><span class="note" style="margin:0">${esc(t('voice.deviceOnly'))}</span><button type="button" data-voice-test>🔊 ${esc(t('voice.test'))}</button></div>` : ''}`;
}
document.addEventListener('change', (e) => {
  const el = e.target.closest?.('[data-voice-pref]');
  if (!el) return;
  const key = el.dataset.voicePref;
  saveVoicePrefs({ [key]: el.type === 'checkbox' ? el.checked : key === 'rate' ? Number(el.value) : el.value });
});
document.addEventListener('click', (e) => {
  if (!e.target.closest?.('[data-voice-test]')) return;
  if (speakingId() === 'test') return stopSpeaking();
  speak(t('voice.sample'), { id: 'test', lang: document.documentElement.lang === 'tr' ? 'tr' : 'en' });
});
// (the voices arrive a moment after the page loads)
if (canSpeak) window.speechSynthesis.addEventListener?.('voiceschanged', () => {});

// ---------- settings dialog ----------

function keyField(name, label, isSet, fromEnv, placeholder = '') {
  const hint = isSet ? t('settings.keySaved') : fromEnv ? t('settings.keyEnv') : placeholder;
  return `<label for="set-${name}">${esc(label)}</label>
    <div class="keyrow">
      <input id="set-${name}" name="${name}" type="password" autocomplete="off" placeholder="${esc(hint)}" />
      ${isSet ? `<button type="button" data-clear="${name}">${esc(t('settings.clear'))}</button>` : ''}
    </div>`;
}

function openSettings() {
  const s = state.settings;
  const dlg = $('#settings');
  dlg.innerHTML = `
    <form method="dialog" id="settings-form">
      <div class="dialog-body">
        <div class="row head-row"><h2>⚙️ ${esc(t('settings.title'))}</h2>${debugBtn('settings')}</div>
        ${features.connections ? `<div class="box row" style="margin-top:12px"><span class="note" style="margin:0">${esc(t('settings.connectionsHint'))}</span><button type="button" data-settings-action="connections">🔌 ${esc(t('conn.title'))}</button></div>` : ''}
        ${features.coach ? `<div class="box row" style="margin-top:8px"><span class="note" style="margin:0">${esc(t('settings.coachHint'))}</span><button type="button" data-settings-action="coach">🧠 ${esc(t('brains.settings'))}</button></div>` : ''}
        <div class="box row" style="margin-top:8px"><span class="note" style="margin:0">${esc(t('looks.settings', { name: `${themeById(s.theme).icon} ${t(`looks.${themeById(s.theme).id}`)}` }))}</span><button type="button" data-settings-action="looks">✨ ${esc(t('looks.change'))}</button></div>
        ${graphicsSettings()}
        ${localSettings(s)}
        ${features.workHours ? workHoursSettings(s) : ''}
        ${features.notify ? notifySettings(s) : ''}
        ${features.templates ? templateSettings(s) : ''}
        ${features.backup ? backupSettings() : ''}
        ${voiceSettings()}
        ${requirementsSection()}
        ${state.here ? `<h3>⏻ ${esc(t('settings.stop.title'))}</h3>
        <div class="box row"><span class="note" style="margin:0">${esc(t(inWindow ? 'settings.stop.hintWindow' : 'settings.stop.hint'))}</span><button type="button" class="danger" data-settings-action="quit">${esc(t('settings.stop.button'))}</button></div>` : ''}
        <div class="about"><img class="logo" src="/icons/logo.svg" alt="" /><div><b>Agent HQ</b> <span class="note" id="about-version"></span><br /><a href="https://adabuzluoglu-dex.github.io/agent-hq/" target="_blank" rel="noopener noreferrer">${esc(t('app.website'))}</a> · <a href="https://github.com/adabuzluoglu-dex/agent-hq" target="_blank" rel="noopener noreferrer">GitHub</a></div>${inWindow ? `<button type="button" data-settings-action="browser">${esc(t('app.openBrowser'))}</button>` : ''}</div>
      </div>
      <div class="dialog-foot">
        <button value="cancel" formnovalidate>${esc(t('settings.close'))}</button>
        <button class="primary" value="save">${esc(t('settings.save'))}</button>
      </div>
    </form>`;
  bindSettingsForm(dlg);
  dlg.showModal();
  api('/healthz').then((h) => ($('#about-version').textContent = `v${h.version}`)).catch(() => {});
  fillDeviceCheck();
}

// Graphics on this device: changed at once (not with Save; it's this device's,
// not the team's). Cards for the five choices (what each draws, which suits
// this device, which is drawing now, 3D loading or unavailable here), this
// device's graphics card and frame rate, and the 3D view's detail.
function graphicsSettings() {
  return `
        <div class="box gfx" style="margin-top:8px" data-gfx-box>${graphicsPicker()}</div>`;
}

// What the picker shows (redrawn when this changes).
function graphicsState() {
  return [graphics.choice, graphics.auto, graphics.why, graphics.no3d, graphics.detail, game.quality, game.loading3d, game.lostWaiting, Boolean(game.view3d), game.effects3d()].join('|');
}

function graphicsPicker() {
  const shown = game.quality; // what's drawn now (3D: once it's loaded)
  const loading = (game.loading3d || game.lostWaiting) && shown === '3d';
  const in3d = shown === '3d' && game.view3d;
  const rec = suggestedGraphics();
  const why = graphics.why ? ` (${t(`graphics.why.${graphics.why}`)})` : '';
  const drawing = shown === '3d' && !in3d ? 'high' : shown; // (the 2.5D hall while 3D loads)
  const badge = (cls, text) => `<span class="gfx-badge ${cls}">${esc(text)}</span>`;
  const card = (g) => {
    const on = g === graphics.choice;
    const badges = [];
    if (g === rec) badges.push(badge('rec', t('graphics.recommended')));
    if (g === '3d' && loading) badges.push(badge('load', t('graphics.loadingBadge', { pct: Math.round(game.load3d * 100) })));
    else if (g === '3d' && graphics.no3d) badges.push(badge('bad', t('graphics.unavailable')));
    else if (g !== 'auto' && g === drawing) badges.push(badge('now', t('graphics.inUse')));
    let desc = t(`graphics.desc.${g}`);
    if (g === 'auto') desc += ` ${t('graphics.autoIs', { mode: t(`graphics.short.${graphics.auto}`) })}${why}`;
    if (g === '3d' && graphics.no3d) desc += ` ${t(`graphics.no3dWhy.${graphics.no3d}`)}`;
    else if (g === '3d' && gpu.software) desc += ` ${t('graphics.slowHere')}`;
    return `<label class="gfx-card${on ? ' on' : ''}"><input type="radio" name="gfx" value="${g}" data-settings-graphics ${on ? 'checked' : ''} />
            <span class="gfx-icon" aria-hidden="true">${GRAPHICS_ICON[g]}</span>
            <span class="gfx-text"><b>${esc(t(`graphics.name.${g}`))}</b><small>${esc(desc)}</small></span>
            <span class="gfx-badges">${badges.join('')}</span></label>`;
  };
  const card3d = graphics.choice === '3d' || (graphics.choice === 'auto' && graphics.auto === '3d');
  const level = game.effects3d();
  const detail = card3d
    ? `<div class="gfx-detail">
            <span class="gfx-detail-title">${esc(t('graphics.detail.title'))}</span>
            <div class="gfx-seg" role="radiogroup" aria-label="${esc(t('graphics.detail.title'))}">${DETAIL3D.map((d) => `<label class="${d === graphics.detail ? 'on' : ''}"><input type="radio" name="gfx-detail" value="${d}" data-settings-detail3d ${d === graphics.detail ? 'checked' : ''} /><span>${esc(t(`graphics.detail.${d}`))}</span></label>`).join('')}</div>
            <small>${esc(t('graphics.detail.hint'))}${graphics.detail === 'auto' && level >= 0 ? ` ${esc(t('graphics.detail.autoNow', { level: t(`graphics.detail.${level}`) }))}` : ''}</small>
          </div>`
    : '';
  const device = gpu.software ? t('graphics.device.software') : gpuName() || t('graphics.device.unknown');
  return `
          <div class="gfx-head"><label>🖼️ ${esc(t('graphics.title'))}</label><span class="gfx-now">${esc(t('graphics.drawing', { mode: t(`graphics.short.${drawing}`) }))}</span></div>
          <div class="gfx-device"><span title="${esc(gpu.name)}">🎮 ${esc(device)}</span><span data-gfx-fps>${esc(graphicsFps())}</span></div>
          <div class="gfx-cards" role="radiogroup" aria-label="${esc(t('graphics.title'))}">${GRAPHICS.map(card).join('')}</div>
          ${detail}
          <p class="note" style="margin:8px 0 0">${esc(t('graphics.hint'))}${shown === 'off' ? ` ${esc(t('graphics.offNote'))}` : ''}${in3d ? ` ${esc(t('graphics.controls3d'))}` : ''}</p>`;
}

// the frame rate now ("58 frames a second"), or a dash
function graphicsFps() {
  const gap = game.quality === 'off' ? 0 : game.frameGap(6);
  return gap ? t('graphics.fps', { n: Math.max(1, Math.round(1000 / gap)) }) : '—';
}

// The picker again (Settings open), keeping the focus where it was.
let graphicsDrawn = '';
function refreshGraphicsPicker() {
  const box = document.querySelector('#settings[open] [data-gfx-box]');
  if (!box) return;
  const state = graphicsState();
  if (state === graphicsDrawn && !game.loading3d) return;
  graphicsDrawn = state;
  const focused = box.contains(document.activeElement) ? document.activeElement : null;
  box.innerHTML = graphicsPicker();
  if (focused?.name) box.querySelector(`input[name="${focused.name}"][value="${focused.value}"]`)?.focus();
}
// the frame rate, and what Auto changed meanwhile, while the picker is open
setInterval(() => {
  const fps = document.querySelector('#settings[open] [data-gfx-fps]');
  if (!fps) return;
  fps.textContent = graphicsFps();
  if (graphicsState() !== graphicsDrawn) refreshGraphicsPicker();
}, 1000);

// The hours the team works in (urgent tasks start at any time).
function workHoursSettings(s) {
  const h = s.workHours || { on: false, from: '09:00', to: '18:00' };
  return `
        <h3>🕘 ${esc(t('hours.title'))}</h3>
        <label class="ability" style="margin-top:6px"><input type="checkbox" name="workOn" ${h.on ? 'checked' : ''} /><span>${esc(t('hours.toggle'))}<small>${esc(t('hours.hint'))}</small></span></label>
        <div class="row">
          <div><label for="set-work-from">${esc(t('hours.from'))}</label><input id="set-work-from" name="workFrom" type="time" value="${esc(h.from)}" /></div>
          <div><label for="set-work-to">${esc(t('hours.to'))}</label><input id="set-work-to" name="workTo" type="time" value="${esc(h.to)}" /></div>
        </div>`;
}

// What to send to the phone, and the summary of the day (Settings and Connections).
const NOTIFY_EVENTS = ['done', 'failed', 'question', 'daily'];
function notifyChoices(s, sendNow) {
  const on = s.notifyOn || {};
  return `
        <div class="row" style="flex-wrap:wrap;margin-top:8px">
          ${['done', 'failed', 'question'].map((k) => `<label class="ability" style="flex:1 1 140px"><input type="checkbox" name="notify-${k}" ${on[k] !== false ? 'checked' : ''} /><span>${esc(t(`notify.on.${k}`))}</span></label>`).join('')}
        </div>
        <div class="row daily-row">
          <label class="ability" style="flex:1 1 220px"><input type="checkbox" name="notify-daily" ${on.daily ? 'checked' : ''} /><span>📊 ${esc(t('notify.on.daily'))}<small>${esc(t('notify.dailyHint'))}</small></span></label>
          <input type="time" name="notifyDailyAt" value="${esc(s.notifyDailyAt || '20:00')}" aria-label="${esc(t('notify.dailyAt'))}" title="${esc(t('notify.dailyAt'))}" />
          <button type="button" ${sendNow}>📊 ${esc(t('notify.dailyNow'))}</button>
        </div>`;
}
const notifyBody = (form) => ({
  notifyOn: Object.fromEntries(NOTIFY_EVENTS.map((k) => [k, Boolean(form[`notify-${k}`]?.checked)])),
  notifyDailyAt: form.notifyDailyAt?.value || '20:00',
});

function notifySettings(s) {
  return `
        <h3>${esc(t('notify.title'))}</h3>
        <p class="note" style="margin-top:4px">${esc(t('notify.hint'))}</p>
        ${keyField('notifyUrl', t('notify.url'), s.notifyUrlSet, false, 'https://ntfy.sh/my-agents')}
        ${s.notifyHost ? `<p class="note" style="margin-top:4px">${esc(t('notify.sendsTo', { host: s.notifyHost }))}</p>` : ''}
        ${notifyChoices(s, 'data-settings-action="notify-daily"')}
        <div class="row" style="margin-top:8px"><span class="note" style="margin:0" id="notify-result"></span><button type="button" data-settings-action="notify-test">🔔 ${esc(t('notify.test'))}</button></div>
        <label for="set-ask">${esc(t('ask.timeoutLabel'))}</label>
        <input id="set-ask" name="askTimeoutHours" type="number" min="0.25" max="168" step="any" value="${esc(s.askTimeoutHours ?? 24)}" />`;
}

function templateSettings(s) {
  const list = s.templates || [];
  return `
        <h3>${esc(t('templates.title'))}</h3>
        ${list.length ? `<div class="task-list" style="margin-top:6px">${list.map((tp) => `<div class="file-row"><div class="file"><span>📜 ${esc(tp.name)}</span><small>${esc(tp.agentId ? agentById(tp.agentId)?.name || tp.agentId : t('templates.anyone'))}</small></div><button type="button" class="icon danger" data-settings-action="template-delete" data-template-id="${esc(tp.id)}" aria-label="${esc(t('templates.delete'))}">🗑</button></div>`).join('')}</div>` : `<p class="note" style="margin-top:4px">${esc(t('templates.hint'))}</p>`}`;
}

function backupSettings() {
  return `
        <h3>${esc(t('backup.title'))}</h3>
        <p class="note" style="margin-top:4px">${esc(t('backup.hint'))}</p>
        <div class="row" style="flex-wrap:wrap;margin-top:6px">
          <label class="ability" style="flex:1 1 160px"><input type="checkbox" id="backup-files" /><span>${esc(t('backup.withFiles'))}</span></label>
          <label class="ability" style="flex:1 1 160px"><input type="checkbox" id="backup-keys" /><span>${esc(t('backup.withKeys'))}</span></label>
        </div>
        <div class="row" style="margin-top:8px;flex-wrap:wrap">
          <button type="button" data-settings-action="backup-download">⬇️ ${esc(t('backup.download'))}</button>
          <button type="button" data-settings-action="backup-restore">⬆️ ${esc(t('backup.restore'))}</button>
          <input type="file" id="backup-file" accept=".zip,application/zip" hidden />
        </div>
        <p class="note" id="backup-result"></p>`;
}

// ---------- first-run setup (server version) ----------

const gb = (bytes) => `${(bytes / 1e9).toFixed(1)} GB`;
let localListener = null; // the setup window's handler for "local" events
let setupHostListener = null; // …and for the host's state, while its AI step is open

// ---------- the setup: AI, about you, connections, ready ----------

const SETUP_STEPS = [['ai', '🧠'], ['about', '💼'], ['connect', '🔌'], ['ready', '✅']];

function stepper(current) {
  return `<ol class="stepper">${SETUP_STEPS.map(([id, icon], i) => `<li class="${id === current ? 'on' : ''}"><button type="button" data-step="${id}" ${id === current ? 'aria-current="step"' : ''}><span class="n">${i + 1}</span> ${icon} <span class="label">${esc(t(`setup.step.${id}`))}</span></button></li>`).join('')}</ol>`;
}

// opts: { step: 'ai' | 'about' | 'connect' | 'ready' }
function openSetup(opts = {}) {
  const dlg = $('#setup');
  if (typeof opts === 'string') opts = { step: 'ai' };
  dlg.onclick = (e) => {
    const step = e.target.closest('[data-step]')?.dataset.step;
    if (step) setupStep(step);
    if (e.target.closest('[data-setup-action="local-ais"]')) openLocalAis();
  };
  dlg.onclose = () => {
    if (!dlg.open) localListener = null;
  };
  setupStep(opts.step || 'ai', opts);
  if (!dlg.open) dlg.showModal();
}

function setupStep(step, opts = {}) {
  const dlg = $('#setup');
  localListener = null;
  setupHostListener = null;
  if (step === 'ai') return setupStepAI(dlg);
  if (step === 'about') return setupStepAbout(dlg);
  if (step === 'connect') return setupStepConnect(dlg);
  return setupStepReady(dlg);
}

function setupStepAbout(dlg) {
  const business = state.settings.business || {};
  dlg.innerHTML = `
    <form id="about-form">
      <div class="dialog-body">
        ${stepper('about')}
        <h2>💼 ${esc(t('setup.about.title'))}</h2>
        <p class="hint" style="margin-top:6px">${esc(t('setup.about.intro'))}</p>
        ${BUSINESS_FIELDS.map(([key]) => `
        <label for="about-${key}">${esc(t(`biz.${key}`))}</label>
        <input id="about-${key}" name="${key}" maxlength="600" value="${esc(business[key] || '')}" placeholder="${esc(t(`biz.${key}.ph`))}" />`).join('')}
      </div>
      <div class="dialog-foot">
        <button type="button" data-step="ai">‹ ${esc(t('setup.back'))}</button>
        <button type="button" data-step="connect">${esc(t('setup.skip'))}</button>
        <button class="primary" type="submit">${esc(t('setup.saveNext'))} ›</button>
      </div>
    </form>`;
  $('#about-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target;
    try {
      state.settings = await api('/api/settings', { method: 'PUT', body: { business: Object.fromEntries(BUSINESS_FIELDS.map(([key]) => [key, form[key].value])) } });
      setupStep('connect');
    } catch (err) {
      toast(t(err.message));
    }
  });
}

// ---------- the Connections step ----------

function setupStepConnect(dlg) {
  dlg.innerHTML = `
    <div class="dialog-body">
      ${stepper('connect')}
      <div class="row head-row"><h2>🔌 ${esc(t('conn.title'))}</h2>${debugBtn('connections')}</div>
      <p class="hint" style="margin-top:6px">${esc(t('conn.intro'))}</p>
      <div id="conn-list" class="conn-list"><p class="empty">${esc(t('local.checking'))}</p></div>
    </div>
    <div class="dialog-foot">
      <button type="button" data-step="about">‹ ${esc(t('setup.back'))}</button>
      <button class="primary" type="button" data-step="ready">${esc(t('setup.next'))} ›</button>
    </div>`;
  loadConnections();
}

let connStatus = null;

async function loadConnections(open = null) {
  const box = $('#conn-list');
  if (!box) return;
  try {
    connStatus = await api('/api/connections');
  } catch (err) {
    box.innerHTML = `<p class="empty">${esc(t(err.message))}</p>`;
    return;
  }
  // keep open the cards the user had open
  const opened = new Set([...box.querySelectorAll('details.conn[open]')].map((d) => d.id));
  if (open) opened.add(`conn-${open}`);
  const c = connStatus;
  const s = state.settings;
  if (features.images) c.images = await api('/api/images').catch(() => null);
  const cards = [connAI(c), connSearch(c, s), connNotify(c, s), connPublish(c, s), connFolder(c, s), features.images && c.images ? connImages(c.images) : '', features.apps ? connApps(c) : '', connDevices(c), connAutostart(c)];
  box.innerHTML = cards.join('');
  for (const id of opened) document.getElementById(id)?.setAttribute('open', '');
}

function connCard(id, icon, ok, status, body) {
  return `<details class="conn" id="conn-${id}">
    <summary><span class="conn-icon" aria-hidden="true">${icon}</span>
      <span class="conn-title"><b>${esc(t(`conn.${id}`))}</b><small>${esc(t(`conn.${id}.what`))}</small></span>
      <span class="badge ${ok ? 'ok' : ''}" title="${esc(status)}">${ok ? '✅ ' : ''}${esc(status)}</span></summary>
    <div class="conn-body">${body}</div>
  </details>`;
}

const connResult = '<p class="note conn-result" aria-live="polite"></p>';
const secretInput = (name, isSet, placeholder = '') => `<input name="${name}" type="password" autocomplete="off" spellcheck="false" placeholder="${esc(isSet ? t('settings.keySaved') : placeholder)}" />`;

function connAI(c) {
  const status = c.ai.ready ? `${t('brain.local')} · ${modelName(c.ai.model)}` : t('conn.notConnected');
  return connCard('ai', '🧠', c.ai.ready, status, `
    <p class="note" style="margin-top:0">${esc(t(c.ai.ready ? 'conn.ai.ready' : 'conn.ai.missing'))}</p>
    <div class="row"><span></span>${features.local ? `<button type="button" data-conn-action="local-ais">🧩 ${esc(t('localais.title'))}</button>` : ''}${features.upgrade ? `<button type="button" data-conn-action="upgrade">⚡ ${esc(t('upgrade.open'))}</button>` : ''}<button type="button" class="${c.ai.ready ? '' : 'primary'}" data-step="ai">${esc(t(c.ai.ready ? 'conn.change' : 'conn.connect'))}</button></div>`);
}

function connSearch(c, s) {
  const p = c.search.provider;
  const status = c.search.offline ? t('conn.search.offlineOn') : p === 'builtin' ? t('conn.search.builtin') : `${t(`conn.search.${p}`)}${(p === 'brave' ? c.search.braveSet : c.search.tavilySet) ? '' : ` · ${t('conn.noKey')}`}`;
  const choice = (id, note) => `<label class="choice"><input type="radio" name="searchProvider" value="${id}" ${p === id ? 'checked' : ''} /><span><strong>${esc(t(`conn.search.${id}`))}</strong><small>${esc(t(note))}</small></span></label>`;
  return connCard('search', '🔎', !c.search.offline, status, `
    <form data-conn="search">
      <fieldset class="choices" style="margin-top:0">
        ${choice('builtin', 'conn.search.builtin.note')}
        ${choice('brave', 'conn.search.brave.note')}
        ${choice('tavily', 'conn.search.tavily.note')}
      </fieldset>
      <div data-show="brave" ${p === 'brave' ? '' : 'hidden'}><label>${esc(t('conn.search.braveKey'))}</label>${secretInput('braveApiKey', c.search.braveSet)}
        <p class="note" style="margin-top:4px">${esc(t('conn.getKey'))} <a href="https://brave.com/search/api/" target="_blank" rel="noopener noreferrer">brave.com/search/api</a></p></div>
      <div data-show="tavily" ${p === 'tavily' ? '' : 'hidden'}><label>${esc(t('conn.search.tavilyKey'))}</label>${secretInput('tavilyApiKey', c.search.tavilySet)}
        <p class="note" style="margin-top:4px">${esc(t('conn.getKey'))} <a href="https://tavily.com" target="_blank" rel="noopener noreferrer">tavily.com</a></p></div>
      <label class="ability" style="margin-top:10px"><input type="checkbox" name="offline" ${s.offline ? 'checked' : ''} /><span>📴 ${esc(t('local.offline'))}<small>${esc(t('local.offlineHint'))}</small></span></label>
      <div class="row"><span></span><button type="button" data-conn-test="search">${esc(t('conn.test'))}</button><button class="primary" type="submit">${esc(t('settings.save'))}</button></div>
      ${connResult}
    </form>`);
}

function connNotify(c, s) {
  return connCard('notify', '🔔', c.notify.set, c.notify.set ? s.notifyHost || t('conn.on') : t('conn.notSet'), `
    <form data-conn="notify">
      <p class="note" style="margin-top:0">${esc(t('notify.hint'))}</p>
      <label>${esc(t('notify.url'))}</label>${secretInput('notifyUrl', c.notify.set, 'https://ntfy.sh/my-agents')}
      ${notifyChoices(s, 'data-conn-test="daily"')}
      <div class="row" style="margin-top:8px"><span></span><button type="button" data-conn-test="notify">🔔 ${esc(t('notify.test'))}</button><button class="primary" type="submit">${esc(t('settings.save'))}</button></div>
      ${connResult}
    </form>`);
}

function connPublish(c, s) {
  const mode = c.publish.mode;
  return connCard('publish', '📤', c.publish.set, c.publish.set ? `${s.publishHost} · ${t(`conn.publish.${mode}`)}` : t('conn.notSet'), `
    <form data-conn="publish">
      <p class="note" style="margin-top:0">${esc(t('conn.publish.how'))}</p>
      <ol class="steps" style="margin:6px 0 0">
        <li>${esc(t('conn.publish.s1'))} <a href="https://zapier.com" target="_blank" rel="noopener noreferrer">Zapier</a> · <a href="https://www.make.com" target="_blank" rel="noopener noreferrer">Make</a> · <a href="https://n8n.io" target="_blank" rel="noopener noreferrer">n8n</a></li>
        <li>${esc(t('conn.publish.s2'))}</li>
        <li>${esc(t('conn.publish.s3'))}</li>
      </ol>
      <label>${esc(t('conn.publish.url'))}</label>${secretInput('publishUrl', c.publish.set, 'https://hooks.zapier.com/hooks/catch/…')}
      <fieldset class="choices">
        ${['ask', 'auto'].map((m) => `<label class="choice"><input type="radio" name="publishMode" value="${m}" ${mode === m ? 'checked' : ''} /><span><strong>${esc(t(`conn.publish.${m}`))}</strong><small>${esc(t(`conn.publish.${m}.note`))}</small></span></label>`).join('')}
      </fieldset>
      <p class="note">${esc(t('conn.publish.fields'))}</p>
      <div class="row"><span></span><button type="button" data-conn-test="publish">${esc(t('conn.test'))}</button><button class="primary" type="submit">${esc(t('settings.save'))}</button></div>
      ${connResult}
    </form>`);
}

function connFolder(c, s) {
  const status = !c.folder.set ? t('conn.notSet') : c.folder.ok ? c.folder.path : t(c.folder.error);
  return connCard('folder', '📁', c.folder.set && c.folder.ok, status, `
    <form data-conn="folder">
      <p class="note" style="margin-top:0">${esc(t('conn.folder.hint'))}</p>
      <label>${esc(t('conn.folder.path'))}</label>
      <input name="workFolder" value="${esc(s.workFolder || '')}" spellcheck="false" placeholder="C:\\Users\\…\\OneDrive\\Agent HQ" />
      <div class="row" style="margin-top:8px"><span></span><button type="button" data-conn-test="folder">${esc(t('conn.test'))}</button><button class="primary" type="submit">${esc(t('settings.save'))}</button></div>
      ${connResult}
    </form>`);
}

// Pictures: the image app on this PC (server/images.js).
function connImages(v) {
  const app = (k) => t(`conn.images.app.${k}`);
  const status = v.kind === 'off' ? t('conn.off') : v.ready ? `${app(v.found.kind)} · ${v.model}` : v.found ? t('conn.images.noModel') : t('conn.images.notFound');
  const models = v.found?.models || [];
  return connCard('images', '🎨', v.ready, status, `
    <form data-conn="images">
      <p class="note" style="margin-top:0">${esc(t(v.ready ? 'conn.images.ready' : 'conn.images.hint'))}</p>
      <div class="row">
        <div><label for="img-kind">${esc(t('conn.images.kind'))}</label><select id="img-kind" name="kind">${['auto', 'comfyui', 'a1111', 'off'].map((k) => `<option value="${k}" ${v.kind === k ? 'selected' : ''}>${esc(t(`conn.images.kind.${k}`))}</option>`).join('')}</select></div>
        <div><label for="img-url">${esc(t('conn.images.url'))}</label><input id="img-url" name="url" value="${esc(v.url || '')}" spellcheck="false" placeholder="${esc(v.found?.url || 'http://127.0.0.1:8188')}" /></div>
      </div>
      ${models.length ? `<label for="img-model">${esc(t('conn.images.model'))}</label><select id="img-model" name="model"><option value="">${esc(t('conn.images.firstModel', { name: models[0] }))}</option>${models.map((m) => `<option value="${esc(m)}" ${v.chosen === m ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select>` : ''}
      <div class="row" style="margin-top:8px"><span></span><button type="button" data-images="detect">🔄 ${esc(t('conn.images.look'))}</button><button type="button" data-images="test" ${v.ready ? '' : 'disabled'}>🖼️ ${esc(t('conn.images.test'))}</button><button class="primary" type="submit">${esc(t('settings.save'))}</button></div>
      ${connResult}
      <div class="img-test" hidden></div>
    </form>`);
}

function connApps(c) {
  return connCard('apps', '⚒️', c.apps.count > 0, c.apps.count ? t('conn.apps.count', { n: c.apps.count, agents: c.apps.agents }) : t('conn.notSet'), `
    <p class="note" style="margin-top:0">${esc(t('conn.apps.hint'))}</p>
    <div class="row"><select data-conn-agent aria-label="${esc(t('quest.agent'))}">${state.agents.map((a) => `<option value="${a.id}" ${a.id === 'echo' ? 'selected' : ''}>${esc(a.emoji)} ${esc(a.name)}${a.brain?.apps?.length ? ` (${a.brain.apps.length})` : ''}</option>`).join('')}</select>
      <button type="button" data-conn-action="apps">⚒️ ${esc(t('conn.apps.open'))}</button></div>`);
}

function connDevices(c) {
  return connCard('devices', '📱', c.devices.lan, t(c.devices.lan ? 'conn.devices.on' : 'conn.devices.off'), `
    <p class="note" style="margin-top:0">${esc(t('conn.devices.hint'))}</p>
    ${features.ipad ? `<div class="row"><span></span><button type="button" data-conn-action="devices">📱 ${esc(t('conn.devices.show'))}</button></div>` : ''}`);
}

function connAutostart(c) {
  const a = c.autostart;
  if (!a.supported) {
    return connCard('autostart', '🚀', false, t('conn.autostart.na'), `<p class="note" style="margin-top:0">${esc(t(`conn.autostart.${a.reason || 'notWindows'}`))}</p>`);
  }
  const own = a.system ? '.login' : ''; // (macOS and Linux: no word of Windows)
  return connCard('autostart', '🚀', a.enabled, t(a.enabled ? 'conn.on' : 'conn.off'), `
    <label class="ability"><input type="checkbox" data-conn-action="autostart" ${a.enabled ? 'checked' : ''} /><span>${esc(t(`conn.autostart.toggle${own}`))}<small>${esc(t('conn.autostart.hint'))}</small></span></label>
    ${connResult}`);
}

// What each connection form saves.
function connBody(kind, form) {
  const secret = (name) => (form[name]?.value ? { [name]: form[name].value } : {});
  if (kind === 'search') return { searchProvider: form.searchProvider.value, offline: form.offline.checked, ...secret('braveApiKey'), ...secret('tavilyApiKey') };
  if (kind === 'notify') return { ...secret('notifyUrl'), ...notifyBody(form) };
  if (kind === 'publish') return { ...secret('publishUrl'), publishMode: form.publishMode.value };
  if (kind === 'folder') return { workFolder: form.workFolder.value };
  return {};
}

// Bound once: the cards are redrawn inside the same dialog.
function bindConnections(dlg) {
  const result = (form, text, bad = false) => {
    const el = form?.querySelector('.conn-result');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('bad', bad);
  };
  const save = async (form) => {
    if (form.dataset.conn === 'images') {
      await api('/api/images', { method: 'PUT', body: { kind: form.kind.value, url: form.url.value, model: form.model?.value || '' } });
      return;
    }
    state.settings = await api('/api/settings', { method: 'PUT', body: connBody(form.dataset.conn, form) });
  };
  dlg.addEventListener('change', (e) => {
    if (e.target.name === 'searchProvider') {
      const form = e.target.form;
      for (const el of form.querySelectorAll('[data-show]')) el.hidden = el.dataset.show !== e.target.value;
    }
  });
  dlg.addEventListener('submit', async (e) => {
    const form = e.target.closest('[data-conn]');
    if (!form) return;
    e.preventDefault();
    try {
      await save(form);
      toast(t('settings.saved'));
      await loadConnections(form.dataset.conn);
    } catch (err) {
      result(form, `⚠️ ${t(err.message)}`, true);
    }
  });
  dlg.addEventListener('click', async (e) => {
    const img = e.target.closest('[data-images]');
    if (img) {
      const form = img.closest('form');
      if (img.dataset.images === 'detect') {
        result(form, t('conn.testing'));
        await api('/api/images/detect', { method: 'POST', body: {} }).catch(() => null);
        return loadConnections('images');
      }
      result(form, t('conn.images.making'));
      img.disabled = true;
      const r = await api('/api/images/test', { method: 'POST', body: {} }).catch((err) => ({ ok: false, error: err.message }));
      img.disabled = false;
      if (!r.ok) return result(form, `⚠️ ${t(r.error)}${r.detail ? ` (${r.detail})` : ''}`, true);
      result(form, `✅ ${t('conn.images.made', { model: r.model, w: r.width, h: r.height })}`);
      const box = form.querySelector('.img-test');
      box.innerHTML = `<img src="${esc(r.dataUrl)}" alt="${esc(t('conn.images.test'))}" />`;
      box.hidden = false;
      return;
    }
    const test = e.target.closest('[data-conn-test]');
    const action = e.target.closest('[data-conn-action]');
    if (test) {
      const form = test.closest('form');
      const kind = test.dataset.connTest === 'daily' ? 'notify' : test.dataset.connTest;
      result(form, t('conn.testing'));
      try {
        await save(form);
        if (test.dataset.connTest === 'daily') {
          await api('/api/notify/daily', { method: 'POST', body: {} });
          result(form, `✅ ${t('notify.dailySent')}`);
        } else if (kind === 'notify') {
          await api('/api/notify/test', { method: 'POST', body: {} });
          result(form, `✅ ${t('notify.sent')}`);
        } else {
          const r = await api('/api/connections/test', { method: 'POST', body: { kind } });
          if (r.ok) result(form, `✅ ${t(`conn.ok.${kind}`, { n: r.found || 0 })}`);
          else result(form, `⚠️ ${t(r.error)}${r.detail ? ` (${r.detail})` : ''}`, true);
        }
        await loadConnections(kind);
        // the fresh card has a fresh result line; show it there too
        const again = $(`#conn-${kind} .conn-result`);
        if (again && form.querySelector('.conn-result')) again.textContent = form.querySelector('.conn-result').textContent;
      } catch (err) {
        result(form, `⚠️ ${t(err.message, err.vars || {})}`, true);
      }
    }
    if (action?.dataset.connAction === 'apps') {
      const id = dlg.querySelector('[data-conn-agent]').value;
      dlg.close();
      openAgent(id, 'apps');
    }
    if (action?.dataset.connAction === 'devices') openIpadDialog();
    if (action?.dataset.connAction === 'upgrade') {
      dlg.close();
      openUpgrade();
    }
    if (action?.dataset.connAction === 'local-ais') openLocalAis();
  });
  dlg.addEventListener('change', async (e) => {
    if (e.target.dataset?.connAction !== 'autostart') return;
    const box = e.target.closest('.conn-body');
    try {
      await api('/api/connections/autostart', { method: 'POST', body: { enabled: e.target.checked } });
      await loadConnections('autostart');
    } catch (err) {
      e.target.checked = !e.target.checked;
      const el = box?.querySelector('.conn-result');
      if (el) el.textContent = `⚠️ ${t(err.message)}`;
    }
  });
}

if (features.connections) bindConnections($('#setup'));

// ---------- the last step: what's connected, and go ----------

async function setupStepReady(dlg) {
  dlg.innerHTML = `
    <div class="dialog-body">
      ${stepper('ready')}
      <h2>✅ ${esc(t('setup.ready.title'))}</h2>
      <p class="hint" style="margin-top:6px">${esc(t('setup.ready.intro'))}</p>
      <ul class="ready-list" id="ready-list"><li>${esc(t('local.checking'))}</li></ul>
      ${features.engine ? `<div class="box engine-status" style="margin-top:12px" id="ready-engine"></div>` : ''}
    </div>
    <div class="dialog-foot">
      <button type="button" data-step="connect">‹ ${esc(t('setup.back'))}</button>
      <button class="primary" type="button" value="done">${esc(t('setup.done.button'))}</button>
    </div>`;
  dlg.querySelector('[value=done]').addEventListener('click', () => dlg.close());
  let c;
  try {
    c = await api('/api/connections');
  } catch (err) {
    $('#ready-list').innerHTML = `<li>${esc(t(err.message))}</li>`;
    return;
  }
  if (!$('#ready-list')) return;
  const row = (ok, key, step, optional = true) => `<li class="${ok ? 'ok' : ''}"><span aria-hidden="true">${ok ? '✅' : optional ? '⚪' : '⚠️'}</span> ${esc(t(key))}${ok ? '' : ` <button type="button" class="link" data-step="${step}">${esc(t('conn.connect'))}</button>`}</li>`;
  $('#ready-list').innerHTML = [
    row(c.ai.ready, 'conn.ai', 'ai', false),
    row(c.business.filled > 0, 'setup.step.about', 'about'),
    row(!c.search.offline, 'conn.search', 'connect'),
    row(c.notify.set, 'conn.notify', 'connect'),
    row(c.publish.set, 'conn.publish', 'connect'),
    row(c.folder.set && c.folder.ok, 'conn.folder', 'connect'),
    ...(c.autostart.supported ? [row(c.autostart.enabled, 'conn.autostart', 'connect')] : []),
  ].join('');
  const box = $('#ready-engine');
  if (box) {
    const going = engineTasks().length > 0;
    box.innerHTML = going
      ? `<p style="margin:0">💰 ${esc(t('setup.ready.engineOn'))}</p>`
      : `<p style="margin:0 0 10px">💰 ${esc(t('setup.ready.engine'))}</p><button class="primary big" type="button" data-ready="engine" ${c.ai.ready ? '' : 'disabled'}>▶ ${esc(t('engine.start'))}</button>`;
    box.querySelector('[data-ready=engine]')?.addEventListener('click', async () => {
      await startEngine();
      dlg.close();
    });
  }
}

// The first step of the setup: the AI on this PC. One click does what's
// missing (Windows: installs Ollama; starts it; downloads the chosen model;
// loads it), and the steps show as they happen.
function setupStepAI(dlg) {
  const s = state.settings;
  dlg.innerHTML = `
    <form id="setup-form">
      <div class="dialog-body">
        <div class="setup-logo" aria-hidden="true"><img class="logo" src="/icons/logo.svg" alt="" /></div>
        ${stepper('ai')}
        <h2>🖥️ ${esc(t('setup.title'))}</h2>
        <p class="hint" style="margin-top:6px">${esc(t('setup.intro'))}</p>
        <div class="box local-status" id="local-status" aria-live="polite">${esc(t('local.checking'))}</div>
        <div id="setup-pc" class="setup-pc"></div>
        <label for="setup-local-model">${esc(t('local.model'))}</label>
        <select id="setup-local-model" name="localModel"></select>
        <input id="setup-local-custom" name="localCustom" placeholder="qwen3:8b" aria-label="${esc(t('model.custom'))}" style="margin-top:6px" hidden />
        <p class="note" id="setup-model-note"></p>
        <p id="setup-auto" class="note setup-auto" hidden>✨ ${esc(t('setup.auto'))}</p>
        <div id="local-pull" class="pull" hidden><div class="meter"><span></span></div><small></small><a id="local-byhand" class="button-link" href="https://ollama.com/download/windows" target="_blank" rel="noopener noreferrer" hidden>⬇️ ${esc(t('host.action.getOllama'))}</a></div>
        <details class="more" style="margin-top:8px"><summary>${esc(t('local.advanced'))}</summary>
          <label for="setup-local-url">${esc(t('local.url'))}</label>
          <input id="setup-local-url" name="localUrl" value="${esc(s.localUrl || 'http://127.0.0.1:11434')}" spellcheck="false" />
          <p class="note" style="margin-top:4px">${esc(t('local.urlHint'))}</p>
          <button type="button" class="link" data-setup-action="local-ais">🧩 ${esc(t('localais.otherApps'))}</button>
        </details>
        <p class="note">🔒 ${esc(t('local.note'))}</p>
        <p class="setup-error" id="setup-error" role="alert" hidden></p>
      </div>
      <div class="dialog-foot">
        <button type="button" value="later">${esc(t('setup.later'))}</button>
        ${state.aiReady ? `<button type="button" data-step="about">${esc(t('setup.keep'))} ›</button>` : ''}
        <button class="primary" type="submit">${esc(t('setup.connect'))}</button>
      </div>
    </form>`;
  const form = $('#setup-form');
  const submit = form.querySelector('[type=submit]');
  const error = $('#setup-error');
  const showError = (key, detail = '') => {
    error.textContent = key ? `${t(key)}${detail ? ` (${String(detail).split('\n').pop().slice(0, 200)})` : ''}` : '';
    error.hidden = !key;
  };
  let local = null; // what's at the address: { running, kind, models, recommended, suggested, ollamaInstalled, canInstall, ramGB }
  let running = false; // the one-click setup is under way
  const picked = () => (form.localModel.value === '__custom' ? form.localCustom.value.trim() : form.localModel.value);
  const installed = (id) => local?.models.some((m) => m.id === id || m.id === `${id}:latest`);

  // the button says what one click will do
  const updateSubmit = () => {
    if (running || !form.isConnected) return; // (the setup may have moved on to its next step)
    const model = picked();
    submit.textContent = !local ? t('setup.connect')
      : !local.running && !local.ollamaInstalled ? t(local.canInstall ? 'setup.installAll' : 'setup.connect')
        : model && !installed(model) && local.kind !== 'openai' ? t('local.downloadConnect')
          : t('setup.connect');
    const r = local?.recommended?.find((x) => x.id === model);
    $('#setup-model-note').textContent = r ? t('setup.modelNote', { size: r.size, ram: r.ram }) : model && installed(model) ? t('setup.modelHere') : '';
  };

  function renderLocal() {
    const box = $('#local-status');
    if (!local || !box) return;
    const h = state.host;
    const app = local.kind === 'ollama' ? `Ollama ${local.version}` : t('local.otherApp');
    if (local.running) box.innerHTML = `✅ ${esc(t('local.running', { app }))}${local.models.length ? '' : ` ${esc(t('local.noModels'))}`}`;
    else if (local.others.length) {
      const o = local.others[0];
      box.innerHTML = `🔎 ${esc(t('local.foundOther', { app: o.app, url: o.url }))} <button type="button" data-local="use" data-url="${esc(o.url)}">${esc(t('local.useIt'))}</button>`;
    } else if (local.ollamaInstalled) box.innerHTML = `⏳ ${esc(h?.phase === 'starting' ? t('host.banner.starting', { sec: h.waited || 0 }) : t('local.notRunningAuto'))}`;
    else {
      box.innerHTML = `${esc(t(local.canInstall ? 'setup.notInstalled' : 'local.none'))}${local.canInstall ? '' : `<div class="row" style="margin-top:8px;flex-wrap:wrap"><a class="button-link" href="https://ollama.com/download" target="_blank" rel="noopener noreferrer">${esc(t('local.download'))}</a><button type="button" data-local="check">↻ ${esc(t('local.check'))}</button></div><p class="note" style="margin:6px 0 0">${esc(t('local.downloadHint'))}</p>`}`;
    }
    $('#setup-pc').innerHTML = local.ramGB ? `<span>💻 ${esc(t(local.noGpu ? 'setup.pcNoGpu' : 'setup.pc', { ram: local.ramGB }))}</span>` : '';
    // the models: downloaded first, then the recommended ones for this PC
    const select = form.localModel;
    const keep = select.value;
    const options = [];
    for (const m of local.models) options.push(`<option value="${esc(m.id)}">✅ ${esc(m.id)}${m.size ? ` · ${gb(m.size)}` : ''}</option>`);
    if (local.kind !== 'openai') {
      for (const r of local.recommended.filter((x) => !installed(x.id))) {
        const star = r.id === local.suggested ? ` · ★ ${t('local.suggested')}` : '';
        options.push(`<option value="${esc(r.id)}">⬇️ ${esc(r.id)} · ${r.size} GB · ${esc(t('local.forRam', { ram: r.ram }))}${star}</option>`);
      }
    }
    options.push(`<option value="__custom">${esc(t('model.custom'))}</option>`);
    select.innerHTML = options.join('');
    const want = [keep, s.defaultModel, local.suggested].find((v) => v && [...select.options].some((o) => o.value === v || o.value === `${v}:latest`));
    if (want) select.value = [...select.options].some((o) => o.value === want) ? want : `${want}:latest`;
    else if (local.models.length) select.value = local.models[0].id;
    form.localCustom.hidden = select.value !== '__custom';
    updateSubmit();
  }

  const localUrl = () => form.localUrl.value.trim() || 'http://127.0.0.1:11434';
  async function checkLocal() {
    try {
      local = await api(`/api/local/status?url=${encodeURIComponent(localUrl())}`);
      renderLocal();
    } catch (err) {
      $('#local-status').textContent = t(err.message);
    }
  }

  // the one-click setup's steps, from the host
  const showSetup = (h) => {
    const su = h?.setup;
    const box = $('#local-pull');
    if (!su || !running || !box) return;
    const p = (h.pulls || [])[0];
    box.hidden = false;
    // (Ollama's installer being downloaded, or the model)
    const fetching = su.step === 'fetch' && su.total;
    const pct = fetching ? Math.round((su.done / su.total) * 100) : p?.total ? Math.round((p.completed / p.total) * 100) : su.step === 'done' ? 100 : 0;
    box.querySelector('.meter span').style.width = `${pct}%`;
    box.querySelector('small').textContent = fetching
      ? t('host.setup.fetchPct', { pct, done: gb(su.done), total: gb(su.total) })
      : su.step === 'download' && p?.total
        ? t('local.pullingPct', { model: p.model, pct, done: gb(p.completed), total: gb(p.total) })
        : t(`host.setup.${su.step}`, { model: su.model || '', detail: su.detail || '', error: t(su.error || '') });
    // no winget on this PC: the user runs Ollama's installer, the setup waits for it
    const byHand = box.querySelector('#local-byhand');
    byHand.hidden = su.step !== 'byHand';
    if (su.url) byHand.href = su.url;
    submit.textContent = t(`setup.busy.${su.step}`, { model: su.model || '' });
  };

  form.addEventListener('click', (e) => {
    const b = e.target.closest('[data-local]');
    if (!b) return;
    if (b.dataset.local === 'check') checkLocal();
    if (b.dataset.local === 'use') {
      form.localUrl.value = b.dataset.url;
      checkLocal();
    }
  });
  form.addEventListener('change', (e) => {
    if (e.target.name === 'localUrl') checkLocal();
    form.localCustom.hidden = form.localModel.value !== '__custom';
    updateSubmit();
  });
  form.addEventListener('input', (e) => {
    if (e.target.name === 'localCustom') updateSubmit();
  });
  form.querySelector('[value=later]').addEventListener('click', () => dlg.close());
  // while the dialog is open: the host's state (Ollama starting by itself, a download…)
  setupHostListener = (h) => {
    if (!dlg.open) return (setupHostListener = null);
    if (running) return showSetup(h);
    // the setup started by itself (the first start) while this window is open: it's followed here
    if (h.setup && !['done', 'failed'].includes(h.setup.step)) return follow();
    if (!local?.running && ['ready', 'noModel', 'modelMissing', 'loading', 'loadFailed'].includes(h.phase)) checkLocal();
    else renderLocal();
  };
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (running) return;
    const model = picked();
    if (!model && local?.running) return showError('err.noModel');
    showError(null);
    running = true;
    submit.disabled = true;
    try {
      if (localUrl() !== state.settings.localUrl) state.settings = await api('/api/settings', { method: 'PUT', body: { localUrl: localUrl() } });
      // another local AI app (LM Studio…): its model is checked and used as it is
      if (local?.kind === 'openai') {
        const res = await api('/api/setup', { method: 'POST', body: { baseUrl: localUrl(), model } });
        return done(res.name);
      }
      const end = setupEnd();
      await api('/api/host/setup', { method: 'POST', body: { model } });
      const result = await end;
      if (result.step === 'failed') throw Object.assign(new Error(result.error), { detail: result.detail });
      done(result.model);
    } catch (err) {
      showError(err.message, err.detail || '');
      $('#local-pull').hidden = true;
    } finally {
      running = false;
      submit.disabled = false;
      updateSubmit();
    }
  });
  function done(name) {
    state.aiReady = true;
    toast(t('setup.done', { name: modelName(name) }), { gold: true });
    play('level');
    setupStep('about'); // on to the rest of the setup
  }
  // the end of the setup (done or failed), as the host says it
  function setupEnd() {
    return new Promise((resolve) => {
      const was = setupHostListener;
      setupHostListener = (h) => {
        was?.(h);
        if (h.setup && ['done', 'failed'].includes(h.setup.step)) resolve(h.setup);
      };
    });
  }
  // A setup already under way (it started by itself on the first start):
  // its steps are shown here, and the window goes on when it's done.
  async function follow() {
    if (running) return;
    running = true;
    submit.disabled = true;
    $('#setup-auto')?.removeAttribute('hidden');
    showSetup(state.host);
    try {
      const result = await setupEnd();
      if (result.step === 'failed') throw Object.assign(new Error(result.error), { detail: result.detail });
      if (dlg.open) done(result.model);
    } catch (err) {
      showError(err.message, err.detail || '');
      $('#local-pull').hidden = true;
    } finally {
      running = false;
      submit.disabled = false;
      updateSubmit();
    }
  }
  // (what's on this PC is shown first, then the setup under way follows it)
  if (state.host?.setup && !['done', 'failed'].includes(state.host.setup.step)) checkLocal().finally(follow);
  else checkLocal();
}

// ---------- PC requirements ----------

// [label, minimum, recommended, check id] — the texts are translation keys.
const REQUIREMENTS = [
  ['req.os', 'req.os.min', 'req.os.rec', 'os'],
  ['req.cpu', 'req.cpu.min', 'req.cpu.rec', 'cpu'],
  ['req.ram', 'req.ram.min', 'req.ram.rec', 'ram'],
  ['req.gpu', 'req.gpu.min', 'req.gpu.rec', 'gpu'],
  ['req.disk', 'req.disk.min', 'req.disk.rec', 'disk'],
  ['req.localai', 'req.localai.min', 'req.localai.rec', 'localai'],
  ['req.screen', 'req.screen.min', 'req.screen.rec', 'screen'],
  ['req.browser', 'req.browser.min', 'req.browser.rec', 'browser'],
  ['req.internet', 'req.internet.min', 'req.internet.rec', 'internet'],
];

function requirementsSection() {
  const rows = REQUIREMENTS.map(
    ([label, min, rec, id]) => `<tr><th scope="row">${esc(t(label))}</th><td>${esc(t(min))}</td><td>${esc(t(rec))}</td><td data-check="${id}">${esc(t('req.checking'))}</td></tr>`,
  ).join('');
  return `
        <h3>${esc(t('req.title'))}</h3>
        <p class="note" style="margin-top:4px">${esc(t('req.intro'))}</p>
        <div class="req-wrap">
          <table class="req">
            <thead><tr><th scope="col">${esc(t('req.item'))}</th><th scope="col">${esc(t('req.min'))}</th><th scope="col">${esc(t('req.rec'))}</th><th scope="col">${esc(t('req.this'))}</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
        <p class="note">${esc(t('req.note247'))}</p>`;
}

// level: ok (meets recommended), fine (meets minimum), warn (below minimum).
function grade(value, min, rec) {
  if (value == null) return 'unknown';
  return value >= rec ? 'ok' : value >= min ? 'fine' : 'warn';
}

async function fillDeviceCheck() {
  const set = (id, level, text) => {
    const cell = $(`#settings [data-check="${id}"]`);
    if (!cell) return;
    const icon = { ok: '✅', fine: '✅', warn: '⚠️', unknown: '❔' }[level];
    cell.className = `check-${level}`;
    cell.textContent = `${icon} ${text}`;
    cell.title = t(`req.level.${level}`);
  };
  const width = Math.round(screen.width * (window.devicePixelRatio || 1));
  const height = Math.round(screen.height * (window.devicePixelRatio || 1));
  set('screen', width >= 1920 && height >= 1080 ? 'ok' : width >= 1280 ? 'fine' : 'warn', `${width} × ${height}`);
  const modern = typeof HTMLDialogElement === 'function' && CSS.supports('color', 'color-mix(in srgb, red, blue)');
  set('browser', modern ? 'ok' : 'warn', t(modern ? 'req.browser.ok' : 'req.browser.old'));
  set('internet', navigator.onLine ? 'ok' : 'warn', t(navigator.onLine ? 'req.online' : 'req.offline'));
  // the graphics card and the model for this PC, from the local AI's host
  api('/api/host').then(({ hardware: hw }) => {
    const gpu = hw.gpus.find((g) => !g.shared) || hw.gpus[0];
    if (!gpu) set('gpu', 'fine', t('req.gpu.none'));
    else set('gpu', gpu.shared || gpu.vramGB >= 7.5 ? 'ok' : 'fine', `${gpu.name}${gpu.vramGB ? ` · ${gpu.vramGB}${gpu.atLeast ? '+' : ''} GB` : ''}`);
    set('localai', hw.ramGB >= 15.5 || hw.vramGB >= 7.5 ? 'ok' : hw.ramGB >= 7.5 ? 'fine' : 'warn', hw.ramGB < 7.5 ? t('req.localai.small') : t('req.localai.this', { model: hw.suggested }));
  }).catch(() => ['gpu', 'localai'].forEach((id) => set(id, 'unknown', t('req.unknown'))));
  try {
    const sys = await api('/api/system');
    const win = sys.os.platform === 'win32';
    const osOk = !['ia32', 'arm'].includes(sys.arch) && (!win || sys.os.build >= 19041);
    set('os', !osOk ? 'warn' : win && sys.os.build < 22000 ? 'fine' : 'ok', `${sys.os.name}${sys.os.build ? ` (build ${sys.os.build})` : ''}, ${sys.arch === 'x64' || sys.arch === 'arm64' ? '64-bit' : sys.arch}`);
    set('cpu', grade(sys.cpuCores, 2, 4), t('req.cores', { n: sys.cpuCores }) + (sys.cpuModel ? ` · ${sys.cpuModel}` : ''));
    // An "8 GB" PC reports a little less than 8, so the thresholds sit just below.
    set('ram', grade(sys.totalMemGB, 7.5, 15.5), t('req.gb', { n: sys.totalMemGB.toFixed(1) }));
    set('disk', grade(sys.freeDiskGB, 6, 20), sys.freeDiskGB == null ? t('req.unknown') : t('req.free', { n: sys.freeDiskGB.toFixed(1) }));
  } catch {
    for (const id of ['os', 'cpu', 'ram', 'disk']) set(id, 'unknown', t('req.unknown'));
  }
}

// The team's model and how the AI on this PC runs.
function localSettings(s) {
  return `
        <h3>🖥️ ${esc(t('settings.brain'))}</h3>
        <div class="row" style="margin-top:4px;flex-wrap:wrap"><span class="note" style="margin:0">${esc(t('local.settingsHint'))}</span><button type="button" data-settings-action="localai">🖥️ ${esc(t('localai.title'))}</button><button type="button" data-settings-action="local-ais">🧩 ${esc(t('localais.title'))}</button></div>
        ${modelPicker('defaultModel', s.defaultModel, t('model.none'))}
        <label for="set-effort">${esc(t('effort.label'))}</label>
        <select id="set-effort" name="effort">${EFFORTS.map((e) => `<option value="${e}" ${s.effort === e ? 'selected' : ''}>${esc(t(`effort.${e}`))}</option>`).join('')}</select>
        <h3>⚙️ ${esc(t('localai.perf'))}</h3>
        ${perfFields(s)}
        <label for="set-local-url">${esc(t('local.url'))}</label>
        <input id="set-local-url" name="localUrl" value="${esc(s.localUrl || '')}" placeholder="http://127.0.0.1:11434" spellcheck="false" />
        <p class="note" style="margin-top:4px">${esc(t('local.urlHint'))}</p>
        <label class="ability" style="margin-top:10px"><input type="checkbox" name="offline" ${s.offline ? 'checked' : ''} /><span>📴 ${esc(t('local.offline'))}<small>${esc(t('local.offlineHint'))}</small></span></label>
        <label class="ability" style="margin-top:6px"><input type="checkbox" name="localWebBoost" ${s.localWebBoost ? 'checked' : ''} /><span>🌐 ${esc(t('local.webBoost'))}<small>${esc(t('local.webBoostHint'))}</small></span></label>
        ${features.upgrade ? `<label class="ability" style="margin-top:6px"><input type="checkbox" name="autoUpgrade" ${s.autoUpgrade ? 'checked' : ''} /><span>📅 ${esc(t('upgrade.auto'))}<small>${esc(t('upgrade.autoHint'))}</small></span></label>
        <div class="row" style="margin-top:8px"><span class="note" style="margin:0">${esc(t('upgrade.settingsHint'))}</span><button type="button" data-settings-action="upgrade">⚡ ${esc(t('upgrade.open'))}</button></div>` : ''}
        <h3>${esc(t('settings.work'))}</h3>
        <label for="set-steps">${esc(t('settings.maxSteps'))}</label><input id="set-steps" name="maxSteps" type="number" min="1" max="100" value="${esc(s.maxSteps)}" />
        <p class="note">🔒 ${esc(t('settings.note'))}</p>`;
}

// How the local AI runs: started with Agent HQ, the model loaded at once, how
// long it stays in memory, how much it reads at once and how many agents use it.
function perfFields(s) {
  return `
        <label class="ability" style="margin-top:4px"><input type="checkbox" name="localAutoStart" ${s.localAutoStart !== false ? 'checked' : ''} /><span>🚀 ${esc(t('localai.autoStart'))}<small>${esc(t('localai.autoStartHint'))}</small></span></label>
        <label class="ability" style="margin-top:6px"><input type="checkbox" name="localPreload" ${s.localPreload !== false ? 'checked' : ''} /><span>🧠 ${esc(t('localai.preload'))}<small>${esc(t('localai.preloadHint'))}</small></span></label>
        <div class="row" style="flex-wrap:wrap">
          <div style="flex:1 1 140px"><label for="set-keep">${esc(t('localai.keepAlive'))}</label>
            <select id="set-keep" name="localKeepAlive">${['5m', '30m', '2h', 'forever'].map((k) => `<option value="${k}" ${(s.localKeepAlive || '30m') === k ? 'selected' : ''}>${esc(t(`localai.keep.${k}`))}</option>`).join('')}</select></div>
          <div style="flex:1 1 140px"><label for="set-local-ctx">${esc(t('local.context'))}</label>
            <select id="set-local-ctx" name="localContext">${[8192, 16384, 32768, 65536].map((n) => `<option value="${n}" ${Number(s.localContext) === n ? 'selected' : ''}>${esc(t(`local.ctx.${n}`))}</option>`).join('')}</select></div>
          <div style="flex:1 1 100px"><label for="set-local-par">${esc(t('local.parallel'))}</label>
            <select id="set-local-par" name="localParallel">${[1, 2, 3, 4].map((n) => `<option value="${n}" ${Number(s.localParallel) === n ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
        </div>
        <label class="ability" style="margin-top:6px"><input type="checkbox" name="localBatchOn" data-batch-toggle ${s.localBatchOn ? 'checked' : ''} /><span>📦 ${esc(t('localai.batch'))}<small>${esc(t('localai.batchHint'))}</small></span></label>
        <div class="row" data-batch-size style="flex-wrap:wrap" ${s.localBatchOn ? '' : 'hidden'}>
          <div style="flex:1 1 140px"><label for="set-local-batch">${esc(t('localai.batchSize'))}</label>
            <select id="set-local-batch" name="localBatch">${[256, 512, 1024, 2048].map((n) => `<option value="${n}" ${Number(s.localBatch || 512) === n ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
        </div>
        <p class="note" style="margin-top:4px">${esc(t('localai.perfHint'))}</p>`;
}

// (the size of num_batch shows while its switch is on, in Settings and on the local AI page)
document.addEventListener('change', (e) => {
  if (!e.target.matches?.('[data-batch-toggle]')) return;
  const box = e.target.closest('form')?.querySelector('[data-batch-size]');
  if (box) box.hidden = !e.target.checked;
});

function bindSettingsForm(dlg) {
  const form = $('#settings-form');
  const cleared = new Set();
  graphicsDrawn = graphicsState();
  form.addEventListener('change', (e) => {
    if (e.target.matches('[data-settings-graphics]')) {
      setGraphics(e.target.value);
      if (graphicsNow() !== '3d') toast(t('graphics.changed', { mode: t(`graphics.short.${graphicsNow()}`) })); // (3D: its loading note says)
    } else if (e.target.matches('[data-settings-detail3d]')) setDetail3d(e.target.value);
  });
  form.addEventListener('click', async (e) => {
    const name = e.target.dataset?.clear;
    if (name) {
      cleared.add(name);
      e.target.disabled = true;
      form[name].placeholder = '';
      return;
    }
    const action = e.target.closest('[data-settings-action]')?.dataset.settingsAction;
    if (action === 'notify-test' || action === 'notify-daily') {
      const out = $('#notify-result');
      out.textContent = t('notify.sending');
      try {
        if (form.notifyUrl.value) await api('/api/settings', { method: 'PUT', body: { notifyUrl: form.notifyUrl.value } });
        await api(action === 'notify-daily' ? '/api/notify/daily' : '/api/notify/test', { method: 'POST', body: {} });
        out.textContent = `✅ ${t(action === 'notify-daily' ? 'notify.dailySent' : 'notify.sent')}`;
      } catch (err) {
        out.textContent = `⚠️ ${t(err.message, err.vars || {})}`;
      }
    }
    if (action === 'upgrade') {
      dlg.close();
      openUpgrade();
    }
    if (action === 'browser') return openInBrowser();
    if (action === 'quit') {
      // two clicks: the first one asks
      const btn = e.target.closest('[data-settings-action]');
      if (!btn.dataset.armed) {
        btn.dataset.armed = '1';
        btn.classList.add('armed');
        btn.textContent = t('settings.stop.confirm');
        return;
      }
      dlg.close();
      stopAgentHq();
    }
    if (action === 'local-ais') {
      dlg.close();
      openLocalAis();
    }
    if (action === 'local-setup' || action === 'localai') {
      dlg.close();
      openLocalAi();
    }
    if (action === 'connections') {
      dlg.close();
      openSetup({ step: 'connect' });
    }
    if (action === 'looks') {
      $('#settings').close();
      return openLooks();
    }
    if (action === 'coach') {
      dlg.close();
      openCoach();
    }
    if (action === 'template-delete') {
      try {
        await api(`/api/templates/${e.target.closest('[data-template-id]').dataset.templateId}`, { method: 'DELETE' });
        e.target.closest('.file-row').remove();
      } catch (err) {
        toast(t(err.message));
      }
    }
    if (action === 'backup-restore') $('#backup-file').click();
    if (action === 'backup-download') {
      const q = new URLSearchParams({ files: $('#backup-files').checked ? '1' : '0', keys: $('#backup-keys').checked ? '1' : '0' });
      $('#backup-result').textContent = t('backup.preparing');
      try {
        await downloadFile(`/api/backup?${q}`, `agent-hq-backup-${new Date().toLocaleDateString('sv')}.zip`);
        $('#backup-result').textContent = `✅ ${t('backup.downloaded')}`;
      } catch (err) {
        $('#backup-result').textContent = `⚠️ ${t(err.message)}`;
      }
    }
  });
  form.addEventListener('change', async (e) => {
    if (e.target.id !== 'backup-file' || !e.target.files?.length) return;
    const out = $('#backup-result');
    out.textContent = t('backup.restoring');
    try {
      const res = await sendFile('/api/backup', e.target.files[0]);
      out.textContent = `✅ ${t('backup.restored', { n: res.tasks })}`;
      toast(t('backup.restored', { n: res.tasks }), { gold: true });
    } catch (err) {
      out.textContent = `⚠️ ${t(err.message)}`;
    }
    e.target.value = '';
  });
  form.addEventListener('submit', async (e) => {
    if (e.submitter?.value !== 'save') return;
    e.preventDefault();
    const body = {};
    for (const el of form.elements) {
      if (!el.name || el.type === 'file' || el.type === 'checkbox') continue;
      if (el.type === 'password') {
        if (el.value) body[el.name] = el.value;
        else if (cleared.has(el.name)) body[el.name] = null;
      } else body[el.name] = el.value;
    }
    for (const picker of form.querySelectorAll('[data-model-picker]')) {
      const name = picker.dataset.modelPicker;
      body[name] = pickedModel(form, name);
      delete body[`${name}Choice`];
    }
    if (features.notify) Object.assign(body, notifyBody(form));
    if (features.workHours && form.workOn) {
      body.workHours = { on: form.workOn.checked, from: form.workFrom.value, to: form.workTo.value };
      delete body.workFrom;
      delete body.workTo;
    }
    for (const name of ['offline', 'localWebBoost', 'autoUpgrade', 'localAutoStart', 'localPreload', 'localBatchOn']) if (form[name]) body[name] = form[name].checked;
    try {
      state.settings = await api('/api/settings', { method: 'PUT', body });
      dlg.close();
      toast(t('settings.saved'));
    } catch (err) {
      toast(t(err.message));
    }
  });
}
$('#btn-settings').addEventListener('click', openSettings);

// ---------- the Terminal: commands on this PC (server/terminal.js) ----------
//
// One terminal for the Terminal page and the chat: the same folder, and one
// list of what ran, the AI's commands among them (marked with their chat).
// Commands run on the server; their output comes as 'terminal' events (to
// this PC's pages only). Each command can be handed to the chat to explain.
// The chat shows the same terminal in a pane of its own.

const term = {
  info: null, // { shell, home, quick, here }
  cwd: '',
  entries: [], // the server's list: [{ id, command, cwd, by, chatId, chatTitle, at, running, output, code, ms, stopped }]
  history: [],
  hist: -1, // where ↑/↓ is in the history (-1: the line being typed)
};
const TERM_SHOWN = 300_000; // characters shown of one command
try {
  term.history = JSON.parse(localStorage.getItem('hq-term-history') || '[]').slice(-100);
} catch {
  // (no storage here)
}

function openTerminal() {
  if (!features.terminal) return;
  openView('terminal');
}

// What a terminal shows: "\r" goes back to the start of the line (progress bars).
const screenOf = (raw) =>
  raw
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => (line.includes('\r') ? line.split('\r').filter(Boolean).pop() || '' : line))
    .join('\n');

const termPrompt = (cwd) => (term.info?.shell === 'PowerShell' ? `PS ${cwd}>` : `${cwd.replace(term.info?.home || '\u0000', '~')} $`);
const secondsText = (ms) => (ms < 1000 ? `${Math.max(0, Math.round(ms || 0))} ms` : `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`);

function termBlock(e) {
  const end = e.running
    ? `<span class="term-live">⏳ ${esc(t('term.running'))}</span>`
    : `<span class="${e.code ? 'term-bad' : 'term-ok'}">${e.stopped ? `⏹ ${esc(t('term.stopped'))}` : e.code ? `✗ ${esc(t('term.exit', { code: e.code }))}` : '✓'}</span> · ${esc(secondsText(e.ms))}`;
  const out = screenOf(e.output || '');
  return `<div class="term-block${e.by === 'chat' || e.by === 'agent' ? ' by-ai' : ''}" data-entry="${esc(e.id)}">
    ${e.by === 'chat' ? `<button type="button" class="term-by" data-term="chat" data-chat-id="${esc(e.chatId)}" title="${esc(t('term.fromChatTip'))}">✨ ${esc(t('term.fromChat', { title: e.chatTitle || t('chat.untitled') }))}</button>` : ''}
    ${e.by === 'agent' ? `<span class="term-by">🤖 ${esc(t('term.fromAgent', { name: e.chatTitle || '' }))}</span>` : ''}
    <div class="term-cmd"><span class="term-prompt">${esc(termPrompt(e.cwd))}</span> <span class="term-typed">${esc(e.command)}</span>
      <span class="term-acts"><button type="button" class="term-act" data-term="again" data-id="${esc(e.id)}" title="${esc(t('term.again'))}" aria-label="${esc(t('term.again'))}">↻</button>${features.chat && !e.running ? `<button type="button" class="term-act" data-term="ask" data-id="${esc(e.id)}" title="${esc(t('term.askTip'))}">💬 ${esc(t('term.ask'))}</button>` : ''}</span></div>
    <pre class="term-text">${esc(out.length > TERM_SHOWN ? `…\n${out.slice(-TERM_SHOWN)}` : out)}</pre>
    <div class="term-end">${end}</div>
  </div>`;
}

const termLogHtml = () => (term.entries.length ? term.entries.map(termBlock).join('') : `<p class="term-welcome">${esc(t('term.welcome'))}</p>`);
const termRunning = () => [...term.entries].reverse().find((e) => e.running);

// The box to type a command in (the Terminal page's, or the chat's pane's).
function termFormHtml(id) {
  if (term.info && !term.info.here) return `<p class="note term-only">🔒 ${esc(t('term.onlyHere'))}</p>`;
  const busy = Boolean(termRunning());
  return `<form class="term-in" id="${id}-form" data-term-form autocomplete="off">
    <label class="term-prompt" for="${id}-input">${esc(termPrompt(term.cwd || term.info?.home || ''))}</label>
    <textarea id="${id}-input" rows="1" spellcheck="false" autocapitalize="off" autocomplete="off" data-term-input aria-label="${esc(t('term.inputLabel'))}" placeholder="${esc(t('term.placeholder'))}"></textarea>
    <button type="submit" class="primary" ${busy ? 'hidden' : ''}>${esc(t('term.run'))}</button>
    <button type="button" class="danger" data-term="stop" ${busy ? '' : 'hidden'}>⏹ ${esc(t('term.stop'))}</button>
  </form>`;
}

function renderTerminal() {
  const info = term.info;
  panel.innerHTML = `${viewHead('⌨️', t('term.title'), t('term.hint'))}
    <div class="term" id="term">
      <div class="term-bar"><span class="term-shell" data-term-where>${esc(info ? `${info.shell} · ${term.cwd || info.home}` : t('local.checking'))}</span>
        <span style="flex:1"></span>
        ${features.chat ? `<button type="button" class="ghost small" data-term="open-chat" title="${esc(t('term.toChatTip'))}">💬 ${esc(t('nav.chat'))}</button>` : ''}
        <button type="button" class="ghost small" data-term="home" title="${esc(t('term.homeTip'))}">🏠</button>
        <button type="button" class="ghost small" data-term="clear">${esc(t('term.clear'))}</button></div>
      <div class="term-out" id="term-out" data-term-out role="log" aria-live="off">${termLogHtml()}</div>
      <div data-term-form-box="term">${termFormHtml('term')}</div>
      ${info?.quick?.length ? `<div class="term-quick"><small>${esc(t('term.quick'))}</small>${info.quick.map((q) => `<button type="button" class="chip" data-term="quick" data-command="${esc(q.command)}" title="${esc(q.command)}">${esc(q.label)}</button>`).join('')}</div>` : ''}
      <p class="note" style="margin:8px 0 0">${esc(t(info?.shell === 'PowerShell' ? 'term.notePs' : 'term.note'))} ${esc(t('term.shared'))}</p>
    </div>`;
  scrollTerm(true);
  if (!info) loadTerminal();
}

async function loadTerminal() {
  try {
    const v = await api('/api/terminal');
    term.info = { shell: v.shell, home: v.home || '', quick: v.quick || [], here: v.here };
    term.cwd = v.cwd || v.home || '';
    term.entries = v.entries || [];
  } catch (err) {
    toast(t(err.message));
    return;
  }
  if (state.view.name === 'terminal') renderPanel();
  if (state.view.name === 'chat') renderChatTerm();
}

function scrollTerm(force = false) {
  for (const out of document.querySelectorAll('[data-term-out]')) {
    if (force || out._atEnd !== false) out.scrollTop = out.scrollHeight;
  }
}

// A 'terminal' event: a command as it runs (or ends), the folder, a clear.
let termQueued = new Set();
let termFrame = 0;
function terminalEvent(data) {
  if (data.entry) {
    const at = term.entries.findIndex((e) => e.id === data.entry.id);
    if (at >= 0) term.entries[at] = data.entry;
    else term.entries = [...term.entries, data.entry].slice(-100);
    termQueued.add(data.entry.id);
  }
  if (data.cwd) term.cwd = data.cwd;
  if (data.clear) {
    term.entries = data.entries || [];
    termQueued.add('*');
  }
  if (termFrame) return;
  termFrame = requestAnimationFrame(paintTerminal);
}

// Draws what changed in every terminal on screen (the page's, the chat's pane).
function paintTerminal() {
  termFrame = 0;
  const all = termQueued.has('*');
  const ids = termQueued;
  termQueued = new Set();
  for (const out of document.querySelectorAll('[data-term-out]')) {
    const atEnd = out.scrollHeight - out.scrollTop - out.clientHeight < 40;
    if (all || !term.entries.length || out.querySelector('.term-welcome')) out.innerHTML = termLogHtml();
    else {
      for (const id of ids) {
        const e = term.entries.find((x) => x.id === id);
        const el = out.querySelector(`[data-entry="${CSS.escape(id)}"]`);
        if (!e) continue;
        if (el) el.outerHTML = termBlock(e);
        else out.insertAdjacentHTML('beforeend', termBlock(e));
      }
      // (the oldest go when the list is full)
      while (out.children.length > term.entries.length) out.firstElementChild.remove();
    }
    if (atEnd) out.scrollTop = out.scrollHeight;
  }
  // the prompt shows the folder; Run turns into Stop while one runs
  const busy = Boolean(termRunning());
  for (const form of document.querySelectorAll('[data-term-form]')) {
    form.querySelector('.term-prompt').textContent = termPrompt(term.cwd || term.info?.home || '');
    form.querySelector('[type=submit]').hidden = busy;
    form.querySelector('[data-term="stop"]').hidden = !busy;
  }
  for (const el of document.querySelectorAll('[data-term-where]')) el.textContent = `${term.info?.shell || ''} · ${term.cwd}`;
  const badge = $('#count-term');
  if (badge) {
    badge.hidden = !busy;
    badge.textContent = busy ? '●' : '';
  }
}

async function runTerminal(command) {
  const text = String(command || '').trim();
  if (!text) return;
  if (text === 'clear' || text === 'cls') return clearTerminal();
  term.history = [...term.history.filter((h) => h !== text), text].slice(-100);
  term.hist = -1;
  try {
    localStorage.setItem('hq-term-history', JSON.stringify(term.history));
  } catch {
    // (kept for this visit)
  }
  for (const out of document.querySelectorAll('[data-term-out]')) out._atEnd = true;
  try {
    await api('/api/terminal/run', { method: 'POST', body: { command: text } });
    scrollTerm(true);
  } catch (err) {
    toast(t(err.message));
  }
}

async function stopTerminal() {
  const e = termRunning();
  if (e) await api('/api/terminal/stop', { method: 'POST', body: { id: e.id } }).catch((err) => toast(t(err.message)));
}

async function clearTerminal() {
  try {
    await api('/api/terminal/clear', { method: 'POST', body: {} });
  } catch (err) {
    toast(t(err.message));
  }
  document.querySelector('[data-term-input]')?.focus();
}

// "Ask the chat": the command and its output go into the chat's box, to send as it is or with a question.
function askChatAbout(entryId) {
  const e = term.entries.find((x) => x.id === entryId);
  if (!e) return;
  const out = screenOf(e.output || '').trim();
  const text = `${t('term.askText', { command: e.command, code: e.code ?? '?' })}\n\`\`\`\n${out.length > 3000 ? `…\n${out.slice(-3000)}` : out || t('term.noOutput')}\n\`\`\`\n${t(e.code ? 'term.askWhy' : 'term.askWhat')}`;
  if (state.view.name !== 'chat') openChat();
  requestAnimationFrame(() => {
    const box = $('#chat-input');
    if (!box) return;
    box.value = text;
    box.dispatchEvent(new Event('input', { bubbles: true }));
    box.focus();
    box.setSelectionRange(box.value.length, box.value.length);
  });
}

panel.addEventListener('submit', (e) => {
  if (!e.target.matches('[data-term-form]')) return;
  e.preventDefault();
  const box = e.target.querySelector('[data-term-input]');
  const text = box.value;
  box.value = '';
  box.style.height = '';
  runTerminal(text);
});
panel.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-term]');
  if (!b) return;
  const what = b.dataset.term;
  if (what === 'stop') stopTerminal();
  if (what === 'clear') clearTerminal();
  if (what === 'home') await api('/api/terminal/cd', { method: 'POST', body: {} }).catch((err) => toast(t(err.message)));
  if (what === 'quick') runTerminal(b.dataset.command);
  if (what === 'ask') askChatAbout(b.dataset.id);
  if (what === 'open-chat') openChat();
  if (what === 'chat') openChat(b.dataset.chatId);
  if (what === 'again') {
    const entry = term.entries.find((x) => x.id === b.dataset.id);
    const box = b.closest('.term, .chat-term')?.querySelector('[data-term-input]') || document.querySelector('[data-term-input]');
    if (entry && box) {
      box.value = entry.command;
      box.focus();
    }
  }
});
panel.addEventListener('keydown', (e) => {
  if (!e.target.matches?.('[data-term-input]')) return;
  const box = e.target;
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    box.form.requestSubmit();
    return;
  }
  // Ctrl+C with nothing selected stops the command, as in a terminal
  if (e.key === 'c' && (e.ctrlKey || e.metaKey) && termRunning() && box.selectionStart === box.selectionEnd) {
    e.preventDefault();
    stopTerminal();
    return;
  }
  if (e.key === 'l' && e.ctrlKey) {
    e.preventDefault();
    clearTerminal();
    return;
  }
  const oneLine = !box.value.includes('\n');
  if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && oneLine && term.history.length) {
    e.preventDefault();
    if (e.key === 'ArrowUp') term.hist = term.hist < 0 ? term.history.length - 1 : Math.max(0, term.hist - 1);
    else term.hist = term.hist < 0 ? -1 : term.hist + 1 >= term.history.length ? -1 : term.hist + 1;
    box.value = term.hist < 0 ? '' : term.history[term.hist];
    box.setSelectionRange(box.value.length, box.value.length);
  }
});
panel.addEventListener('input', (e) => {
  if (!e.target.matches?.('[data-term-input]')) return;
  // (the box grows with a command of several lines)
  e.target.style.height = 'auto';
  e.target.style.height = `${Math.min(160, e.target.scrollHeight)}px`;
});
// (scrolled up to read: new output doesn't pull the terminal down)
panel.addEventListener('scroll', (e) => {
  const out = e.target;
  if (out.matches?.('[data-term-out]')) out._atEnd = out.scrollHeight - out.scrollTop - out.clientHeight < 40;
}, true);

// ---------- the Chat: talk with a local AI of your choice (server/chat.js) ----------
//
// Like a chat with Claude: the AI's thinking shows as it thinks (then folds
// into "Thought for 8 s"), the answer is written in as it comes, and when it
// wants to run a command in the terminal, the command is shown with Allow /
// Always / Deny (on this PC only). Chats are kept on the server.

const chat = {
  list: null, // [{ id, title, updatedAt, model, url, count, busy }]
  here: true, // this page runs on the PC itself (the terminal is allowed)
  current: '', // the chat on screen ('' = a new one, not started yet)
  chats: new Map(), // id -> the whole chat
  ais: null, // the local AIs and their models: [{ url, name, type, kind, running, models, main }]
  aisAt: 0,
  draft: { url: '', model: '', think: true, terminal: 'ask', web: true, browser: true, team: true }, // for a new chat
  open: new Set(), // thinking and command parts the user opened (message id:part index)
  closed: new Set(), // …and the ones they closed while they were still live
  listShown: false, // the chat list over the conversation (narrow panels)
  editing: '', // the chat whose name is being changed
  termShown: false, // the PC's terminal in a pane under the conversation
};
try {
  Object.assign(chat.draft, JSON.parse(localStorage.getItem('hq-chat-draft') || '{}'));
  chat.termShown = localStorage.getItem('hq-chat-term') === 'open';
} catch {
  // (the defaults)
}
const saveChatDraft = () => {
  try {
    localStorage.setItem('hq-chat-draft', JSON.stringify(chat.draft));
  } catch {
    // (for this visit)
  }
};

function openChat(chatId) {
  if (!features.chat) return;
  if (typeof chatId === 'string') chat.current = chatId;
  openView('chat');
}

// The settings of the chat on screen (or of the new one).
const chatSettings = () => (chat.current && chat.chats.get(chat.current)) || chat.draft;

async function loadChats() {
  try {
    const r = await api('/api/chat');
    chat.list = r.list;
    chat.here = r.here;
  } catch (err) {
    toast(t(err.message));
    chat.list = [];
  }
  if (chat.current && !chat.chats.has(chat.current)) await loadChat(chat.current);
  if (state.view.name === 'chat') renderChatParts();
}

async function loadChat(chatId) {
  try {
    chat.chats.set(chatId, await api(`/api/chat/${encodeURIComponent(chatId)}`));
  } catch {
    if (chat.current === chatId) chat.current = '';
  }
}

async function loadChatAis(force = false) {
  if (!force && chat.ais && Date.now() - chat.aisAt < 30_000) return;
  try {
    const r = await api(`/api/chat/ais${force ? '?deep=1' : ''}`);
    chat.ais = r.ais;
    chat.aisAt = Date.now();
    // a new chat starts with the team's AI and model, until another is picked
    const d = chat.draft;
    const main = r.ais.find((x) => x.main);
    const has = (url, model) => r.ais.some((x) => x.url === url && x.models.includes(model));
    if (!d.url || !has(d.url, d.model)) {
      d.url = main?.url || '';
      d.model = main?.models.includes(r.teamModel) ? r.teamModel : main?.models[0] || r.teamModel || '';
    }
  } catch (err) {
    chat.ais = chat.ais || [];
  }
  if (state.view.name === 'chat') renderChatParts();
}

function renderChat() {
  chatRedraw(); // (the language may have changed)
  panel.innerHTML = `<div class="chat${chat.listShown ? ' list-shown' : ''}" id="chat">
      <aside class="chat-side" id="chat-side" aria-label="${esc(t('chat.list'))}"></aside>
      <section class="chat-main">
        <div class="chat-top">
          <button type="button" class="ghost small chat-back" data-action="team">${esc(t('agent.back'))}</button>
          <button type="button" class="ghost small chat-listbtn" data-chat="list" aria-label="${esc(t('chat.list'))}" title="${esc(t('chat.list'))}">☰</button>
          ${features.terminal && chat.here ? `<button type="button" class="chip-toggle" data-chat="term" aria-pressed="${chat.termShown}" title="${esc(t('chat.termPaneTip'))}">⌨️<span class="ct-label"> ${esc(t('term.title'))}</span></button>` : ''}
          <div class="chat-pickers" id="chat-pickers"></div>
        </div>
        <div class="chat-log" id="chat-log" role="log" aria-live="polite"></div>
        <section class="chat-term term" id="chat-term" aria-label="${esc(t('term.title'))}" ${chat.termShown ? '' : 'hidden'}></section>
        <form class="composer chat-composer" id="chat-form" autocomplete="off">
          ${features.uploads ? `<div class="att-list" id="chat-att" data-att-list hidden></div><span class="att-pick"><button type="button" class="ghost chat-attach" data-att-pick aria-label="${esc(t('attach.add'))}" title="${esc(t('attach.tipChat'))}">📎</button><input type="file" multiple hidden data-att-input aria-label="${esc(t('attach.add'))}" /></span>` : ''}
          <textarea id="chat-input" name="prompt" rows="1" aria-label="${esc(t('chat.inputLabel'))}"></textarea>
          <div class="chat-send"><button type="submit" class="primary" id="chat-go" aria-label="${esc(t('chat.send'))}" title="${esc(t('chat.sendTip'))}">↑</button><button type="button" class="danger" id="chat-stop" data-chat="stop" aria-label="${esc(t('chat.stop'))}" title="${esc(t('chat.stop'))}" hidden>■</button></div>
        </form>
        <p class="chat-foot" id="chat-foot"></p>
      </section>
    </div>`;
  if (features.uploads) bindAttach(attachmentsFor('chat'), { zone: $('#chat-form'), list: $('#chat-att'), input: $('#chat-input') });
  renderChatParts({ scroll: true });
  renderChatTerm();
  if (!chat.list) loadChats();
  loadChatAis();
  loadCcStatus();
}

// The PC's terminal under the conversation: the same one as the Terminal
// page, with the AI's commands in it as they run, and a box to type in.
function renderChatTerm() {
  const pane = $('#chat-term');
  if (!pane) return;
  pane.hidden = !chat.termShown;
  const btn = $('[data-chat="term"]');
  if (btn) btn.setAttribute('aria-pressed', String(chat.termShown));
  if (!chat.termShown) return;
  if (!term.info) {
    pane.innerHTML = `<p class="empty">${esc(t('local.checking'))}</p>`;
    loadTerminal();
    return;
  }
  pane.innerHTML = `<div class="term-bar"><span aria-hidden="true">⌨️</span><span class="term-shell" data-term-where>${esc(`${term.info.shell} · ${term.cwd || term.info.home}`)}</span>
      <span style="flex:1"></span>
      <button type="button" class="ghost small" data-term="clear">${esc(t('term.clear'))}</button>
      <button type="button" class="ghost small" data-chat="term-page" title="${esc(t('term.pageTip'))}">⤢</button>
      <button type="button" class="ghost small" data-chat="term" aria-label="${esc(t('term.hide'))}" title="${esc(t('term.hide'))}">✕</button></div>
    <div class="term-out" data-term-out id="chat-term-out" role="log" aria-live="off">${termLogHtml()}</div>
    ${termFormHtml('chat-term')}`;
  scrollTerm(true);
}

// The parts of the chat page, each drawn only when it changed.
function renderChatParts({ scroll = false } = {}) {
  if (state.view.name !== 'chat' || !$('#chat')) return;
  $('#chat').classList.toggle('list-shown', chat.listShown);
  $('#chat').classList.toggle('narrow', panel.clientWidth < 640);
  setHtml($('#chat-side'), chatListHtml());
  setHtml($('#chat-pickers'), chatPickersHtml());
  const c = chat.current ? chat.chats.get(chat.current) : null;
  const log = $('#chat-log');
  const atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
  if (drawChatLog(log, c?.messages || []) && (scroll || atEnd)) log.scrollTop = log.scrollHeight;
  const busy = Boolean(c?.busy);
  $('#chat-go').hidden = busy;
  $('#chat-stop').hidden = !busy;
  const s = chatSettings();
  $('#chat-input').placeholder = isB1(s) ? t('b1.placeholder') : t('chat.placeholder', { model: chatModelLabel(s.url, s.model) || t('chat.noModel') });
  const cloudP = isCloudChat(s) ? (String(s.model).startsWith('gemini') ? 'gemini' : 'claude') : '';
  const ai = cloudP ? chat.ais?.find((x) => x.url === 'cloud' && x.type === cloudP) : chat.ais?.find((x) => x.url === s.url);
  setHtml($('#chat-foot'), isCc(s) ? ccFootHtml(s)
    : isB1(s) ? esc(t(ai && !ai.running ? 'b1.needKey' : 'b1.foot'))
    : cloudP ? (ai && !ai.running ? `🔑 ${esc(t(`chat.${cloudP}NeedKey`))} <button type="button" class="link" data-chat="b1-keys">${esc(t('chat.addKey'))}</button>` : esc(t(chat.here ? 'chat.cloudFoot' : 'chat.footnoteRemote', { name: cloudP === 'gemini' ? 'Gemini' : 'Claude' })))
    : ai && !ai.running ? `⚠️ ${esc(t('chat.aiDown', { name: chatAiName(ai) }))} <button type="button" class="link" data-chat="localai">${esc(t('chat.openLocalAi'))}</button>` : esc(t(chat.here ? 'chat.footnote' : 'chat.footnoteRemote')));
  renderChatBadge();
}

const chatAiName = (ai) => ai.name || localType(ai.type).name || ai.url;

// Under the box, for Claude Code: what it still needs (its program, the Claude
// key), what it may do here, and the manifesto when asked for.
function ccFootHtml(s) {
  const st = chat.cc || chat.ais?.find((x) => x.url === 'claude-code')?.cc || null;
  const lines = [];
  if (!chat.here) lines.push(`🔒 ${esc(t('cc.onlyHere'))}`);
  if (st && !st.key) lines.push(`🔑 ${esc(t('cc.needKey'))} <button type="button" class="link" data-chat="cc-key">${esc(t('brains.connect'))}</button>`);
  const inst = st?.installing;
  if (st && st.program === 'missing') {
    if (inst && ['looking', 'downloading', 'unpacking'].includes(inst.phase)) {
      const pct = inst.total ? Math.round((inst.bytes / inst.total) * 100) : 0;
      lines.push(`⏳ ${esc(t(`cc.install.${inst.phase}`, { pct, mb: Math.round(inst.bytes / 1e6) }))}${inst.total ? `<span class="meter wide"><span style="width:${pct}%"></span></span>` : ''}`);
    } else {
      lines.push(`📦 ${esc(t('cc.needProgram'))} ${chat.here ? `<button type="button" class="primary small" data-chat="cc-install">⬇️ ${esc(t('cc.install'))}</button>` : ''}${inst?.phase === 'failed' ? ` <span class="bad">⚠️ ${esc(t(inst.error))}${inst.detail ? ` (${esc(inst.detail)})` : ''}</span>` : ''}`);
    }
  }
  if (st?.ready || st?.program !== 'missing') {
    const mode = ccOf(s).mode;
    lines.push(`${mode === 'full' ? '⚠️' : '🛡️'} ${esc(t(`cc.modeHint.${mode}`))}`);
  }
  if (chat.ccManifestoText) lines.push(`<details class="cc-manifesto" open><summary>📜 ${esc(t('cc.manifestoTitle'))}</summary><pre>${esc(chat.ccManifestoText)}</pre></details>`);
  return lines.map((l) => `<div class="cc-foot-line">${l}</div>`).join('');
}

async function loadCcStatus() {
  try {
    chat.cc = await api('/api/claude-code');
  } catch {
    // (shown again on the next look)
  }
  if (state.view.name === 'chat') renderChatParts();
}

// The conversation, message by message: only a message that changed is drawn
// again (a reply as it's written), not the whole chat with all its Markdown.
// A message's drawing is kept until it, or what it shows besides (a box
// opened, the reading aloud, the language), changes.
const drawn = new WeakMap(); // message -> { epoch, html }
let chatEpoch = 0;
const chatRedraw = () => chatEpoch++;
function messageHtml(m) {
  const last = chat.chats.get(chat.current)?.messages.at(-1) === m;
  const hit = drawn.get(m);
  if (hit && hit.epoch === chatEpoch && hit.last === last) return hit.html;
  const html = chatMessageHtml(m);
  drawn.set(m, { epoch: chatEpoch, last, html });
  return html;
}
function drawChatLog(log, messages) {
  if (!messages.length) return setHtml(log, chatWelcomeHtml());
  if (log.querySelector('.chat-welcome')) setHtml(log, '');
  log._html = null;
  let changed = false;
  const keep = new Set(messages.map((m) => `cm-${m.id}`));
  for (const el of [...log.children]) {
    if (!keep.has(el.id)) {
      el.remove();
      changed = true;
    }
  }
  let before = null;
  for (const m of messages) {
    const html = messageHtml(m);
    let el = log.querySelector(`#cm-${CSS.escape(m.id)}`);
    if (!el || el._html !== html) {
      const tmp = document.createElement('div');
      tmp.innerHTML = html;
      const fresh = tmp.firstElementChild;
      fresh._html = html;
      if (el) el.replaceWith(fresh);
      else if (before) before.after(fresh);
      else log.prepend(fresh);
      // (thinking and a command's output, while they come, show their newest line)
      for (const box of fresh.querySelectorAll('.cm-think.live .cm-think-text, .cm-tool.running .cm-tool-out pre')) box.scrollTop = box.scrollHeight;
      el = fresh;
      changed = true;
    }
    before = el;
  }
  return changed;
}

function chatListHtml() {
  if (!chat.list) return `<p class="empty">${esc(t('local.checking'))}</p>`;
  const lang = document.documentElement.lang || undefined;
  const day = (ms) => {
    const d = new Date(ms);
    const today = new Date();
    if (d.toDateString() === today.toDateString()) return d.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });
    return d.toLocaleDateString(lang, { day: 'numeric', month: 'short' });
  };
  return `<button type="button" class="primary chat-new" data-chat="new">＋ ${esc(t('chat.new'))}</button>
    ${chat.list.length ? `<ol class="chat-list">${chat.list.map((c) => `<li class="${c.id === chat.current ? 'on' : ''}">
      ${chat.editing === c.id
        ? `<input class="chat-rename" id="chat-rename" data-id="${esc(c.id)}" value="${esc(c.title)}" maxlength="120" aria-label="${esc(t('chat.rename'))}" />`
        : `<button type="button" class="chat-item" data-chat="open" data-id="${esc(c.id)}"><span>${c.busy ? '<i class="chat-dot" aria-hidden="true"></i>' : ''}${esc(c.title || t('chat.untitled'))}</span><small>${esc(day(c.updatedAt))} · ${esc(chatModelLabel(c.url, c.model))}</small></button>
        <span class="chat-item-acts"><button type="button" class="ghost small" data-chat="rename" data-id="${esc(c.id)}" title="${esc(t('chat.rename'))}" aria-label="${esc(t('chat.rename'))}">✏️</button><button type="button" class="ghost small" data-chat="delete" data-id="${esc(c.id)}" title="${esc(t('chat.delete'))}" aria-label="${esc(t('chat.delete'))}">${state.armed.has(`chat-del-${c.id}`) ? '❓' : '🗑'}</button></span>`}
    </li>`).join('')}</ol>` : `<p class="empty">${esc(t('chat.none'))}</p>`}`;
}

// Claude Code's settings of a chat (or of the next one): how much it may do, the manifesto first.
const CC_MODES = ['full', 'edits', 'ask', 'plan'];
const ccOf = (s) => ({ mode: s?.cc?.mode || s?.ccMode || 'full', manifesto: (s?.cc ? s.cc.manifesto : s?.ccManifesto) !== false });
const isCc = (s) => s?.url === 'claude-code';
// Brain 1's chat: its models are "claude:<id>" or "gemini:<id>" ('' after the colon: Brain 1's own, or the newest)
const isB1 = (s) => s?.url === 'brain1';
const b1Label = (m) => {
  const [p, ...rest] = String(m || '').split(':');
  const id = rest.join(':');
  return `${p === 'gemini' ? '✦ Gemini' : '✳️ Claude'}${id ? ` · ${id}` : ''}`;
};
// Claude or Gemini themselves, online, with the chat's tools: models "claude:<id>", "gemini:<id>"
const isCloudChat = (s) => s?.url === 'cloud';
const chatModelLabel = (url, model) => (url === 'brain1' ? `🧠 ${b1Label(model)}` : url === 'cloud' ? b1Label(model) : modelName(model));
const aiIcon = (ai) => (ai.type === 'claude-code' || ai.type === 'claude' ? '✳️' : ai.type === 'gemini' ? '✦' : ai.type === 'brain1' ? '🧠' : localType(ai.type).icon);

function chatPickersHtml() {
  const s = chatSettings();
  const ais = chat.ais || [];
  const options = ais
    .filter((ai) => ai.running && ai.models.length)
    .map((ai) => `<optgroup label="${esc(`${aiIcon(ai)} ${chatAiName(ai)}`)}">${ai.models.map((m) => `<option value="${esc(`${ai.url}|${m}`)}" ${ai.url === s.url && m === s.model ? 'selected' : ''}>${esc(ai.type === 'brain1' || ai.kind === 'cloud' ? b1Label(m) : modelName(m))}</option>`).join('')}</optgroup>`)
    .join('');
  if (isCc(s)) {
    const cc = ccOf(s);
    return `<label class="chat-model"><span class="sr-only">${esc(t('chat.model'))}</span><select id="chat-model" data-chat-set="model" aria-label="${esc(t('chat.model'))}">${options}</select></label>
      <label class="chat-ai-term cc-mode${cc.mode === 'full' ? ' full' : ''}" title="${esc(t('cc.modeTip'))}"><span aria-hidden="true">🛡️</span><select id="chat-cc-mode" data-chat-set="ccMode" aria-label="${esc(t('cc.mode'))}" ${chat.here ? '' : 'disabled'}>
        ${CC_MODES.map((v) => `<option value="${v}" ${cc.mode === v ? 'selected' : ''}>${esc(t(`cc.mode.${v}`))}</option>`).join('')}
      </select></label>
      <button type="button" class="chip-toggle" data-chat="cc-manifesto" aria-pressed="${cc.manifesto ? 'true' : 'false'}" title="${esc(t('cc.manifestoTip'))}" aria-label="${esc(t('cc.manifesto'))}">📜<span class="ct-label"> ${esc(t('cc.manifesto'))}</span></button>
      <button type="button" class="ghost small" data-chat="cc-manifesto-show" title="${esc(t('cc.manifestoShow'))}" aria-label="${esc(t('cc.manifestoShow'))}">👁</button>`;
  }
  const known = ais.some((ai) => ai.url === s.url && ai.models.includes(s.model));
  if (isB1(s)) {
    // Brain 1: its model, and a full report with one click
    return `<label class="chat-model"><span class="sr-only">${esc(t('chat.model'))}</span><select id="chat-model" data-chat-set="model" aria-label="${esc(t('chat.model'))}">
        ${!known && s.model ? `<option value="${esc(`${s.url}|${s.model}`)}" selected>${esc(b1Label(s.model))}</option>` : ''}${options}
      </select></label>
      <button type="button" class="primary small" data-chat="b1-report" title="${esc(t('b1.reportTip'))}">📊 ${esc(t('b1.report'))}</button>
      <label class="chat-ai-term b1-effort" title="${esc(t('b1.effortTip'))}"><span aria-hidden="true">🧠</span><select data-chat-b1-effort aria-label="${esc(t('b1.effort'))}" ${chat.here ? '' : 'disabled'}>
        ${COACH_EFFORTS.map((e) => `<option value="${e}" ${(state.coach?.effort || 'auto') === e ? 'selected' : ''}>${esc(t(`coach.effort.${e}`))}</option>`).join('')}
      </select></label>
      <label class="chat-ai-term b1-daily" title="${esc(t('b1.dailyTip'))}"><input type="checkbox" data-chat-b1-daily ${state.settings?.brain1Report?.on ? 'checked' : ''} ${chat.here ? '' : 'disabled'} /><span>📰 ${esc(t('b1.daily'))}</span>
        <input type="time" data-chat-b1-time value="${esc(state.settings?.brain1Report?.time || '08:00')}" aria-label="${esc(t('b1.dailyTime'))}" ${chat.here ? '' : 'disabled'} /></label>`;
  }
  return `<label class="chat-model"><span class="sr-only">${esc(t('chat.model'))}</span><select id="chat-model" data-chat-set="model" aria-label="${esc(t('chat.model'))}">
      ${!known && s.model ? `<option value="${esc(`${s.url}|${s.model}`)}" selected>${esc(chatModelLabel(s.url, s.model))}</option>` : ''}
      ${options || (chat.ais ? `<option value="">${esc(t('chat.noAi'))}</option>` : `<option value="">${esc(t('local.checking'))}</option>`)}
    </select></label>
    <button type="button" class="ghost small" data-chat="ais" title="${esc(t('chat.findAi'))}" aria-label="${esc(t('chat.findAi'))}">🔍</button>
    <button type="button" class="chip-toggle" data-chat="think" aria-pressed="${s.think ? 'true' : 'false'}" title="${esc(t('chat.thinkTip'))}" aria-label="${esc(t('chat.think'))}">💭<span class="ct-label"> ${esc(t('chat.think'))}</span></button>
    ${features.web ? `<button type="button" class="chip-toggle" data-chat="web" aria-pressed="${s.web !== false ? 'true' : 'false'}" title="${esc(t('chat.webTip'))}" aria-label="${esc(t('web.name'))}">🌐<span class="ct-label"> ${esc(t('web.name'))}</span></button>` : ''}
    ${features.accounts ? `<button type="button" class="chip-toggle" data-chat="browser" aria-pressed="${s.browser !== false ? 'true' : 'false'}" title="${esc(t('chat.browserTip'))}" aria-label="Chrome" ${chat.here ? '' : 'disabled'}>🧭<span class="ct-label"> Chrome</span></button>` : ''}
    <button type="button" class="chip-toggle" data-chat="team" aria-pressed="${s.team !== false ? 'true' : 'false'}" title="${esc(t('chat.teamTip'))}" aria-label="${esc(t('chat.team'))}">👥<span class="ct-label"> ${esc(t('chat.team'))}</span></button>
    <label class="chat-ai-term" title="${esc(t('chat.terminalTip'))}"><span aria-hidden="true">🤖</span><select id="chat-terminal" data-chat-set="terminal" aria-label="${esc(t('chat.terminal'))}" ${chat.here ? '' : 'disabled'}>
      ${['off', 'ask', 'auto'].map((v) => `<option value="${v}" ${s.terminal === v ? 'selected' : ''}>${esc(t(`chat.terminal.${v}`))}</option>`).join('')}
    </select></label>`;
}

function chatWelcomeHtml() {
  const s = chatSettings();
  const cc = isCc(s);
  const b1 = isB1(s);
  const kind = cc ? 'cc' : b1 ? 'b1' : 'chat';
  const ideas = cc ? ['cc.idea.app', 'cc.idea.tidy', 'cc.idea.agents', 'cc.idea.fix'] : b1 ? ['b1.idea.today', 'b1.idea.failed', 'b1.idea.money', 'b1.idea.best'] : ['chat.idea.explain', 'chat.idea.disk', 'chat.idea.models', 'chat.idea.email'];
  // Brain 1's chat from a local AI's welcome: one click there (or how to get it, without a key)
  const b1Ai = chat.ais?.find((x) => x.type === 'brain1');
  const online = chat.ais?.filter((x) => x.kind === 'cloud' && x.running) || [];
  const onNow = isCloudChat(s) ? (String(s.model).startsWith('gemini') ? 'gemini' : 'claude') : '';
  const toCloud = online.filter((x) => x.type !== onNow).map((x) => `<button type="button" class="chip" data-chat="cloud-new" data-p="${esc(x.type)}">${aiIcon(x)} ${esc(t('chat.cloudStart', { name: x.name }))}</button>`).join('');
  const toB1 = !cc && !b1 && chat.ais ? `<div class="chat-ideas chat-b1-hint">${b1Ai?.running ? `<button type="button" class="chip" data-chat="b1-new">🧠 ${esc(t('b1.start'))}</button>` : `<button type="button" class="link" data-chat="b1-keys">🧠 ${esc(t('b1.needKey'))}</button>`}${toCloud}</div>` : '';
  return `<div class="chat-welcome">
    <div class="chat-hello" aria-hidden="true">${cc ? '✳️' : b1 ? '🧠' : onNow === 'gemini' ? '✦' : onNow ? '✳️' : '💬'}</div>
    <h2>${esc(onNow ? t('chat.cloudHello', { name: onNow === 'gemini' ? 'Gemini' : 'Claude' }) : t(`${kind}.hello`))}</h2>
    <p class="hint">${esc(onNow ? t('chat.cloudHelloHint') : t(`${kind}.helloHint`))}</p>
    <div class="chat-ideas">${ideas.map((k) => `<button type="button" class="chip" data-chat="idea" data-text="${esc(t(k))}">${esc(t(k))}</button>`).join('')}</div>
    ${toB1}
  </div>`;
}

const secondsOf = (ms) => (ms < 1000 ? t('chat.lessThanSecond') : t('chat.seconds', { n: Math.round(ms / 1000) }));

function chatMessageHtml(m) {
  if (m.role === 'user') {
    const files = m.files?.length ? givenChips(m.files, (f) => `/api/chat/${encodeURIComponent(chat.current)}/files/${f.id}`).replace('class="given"', 'class="given cm-files"') : '';
    return `<div class="cm user" id="cm-${esc(m.id)}">${files}${m.text ? `<div class="cm-bubble">${esc(m.text)}</div>` : ''}</div>`;
  }
  const live = m.status === 'streaming';
  const parts = m.parts.map((p, i) => chatPartHtml(m, p, i, live)).join('');
  const waiting = live && !m.parts.some((p) => (p.type === 'text' && p.text) || (p.type === 'thinking' && !p.done) || (p.type === 'tool' && p.status !== 'done' && p.status !== 'denied'));
  const answer = m.parts.filter((p) => p.type === 'text').map((p) => p.text).join('\n\n');
  const speaking = speakingId() === `chat-${m.id}`;
  const lastReply = chat.chats.get(chat.current)?.messages.at(-1)?.id === m.id;
  const stats = m.stats?.cost !== undefined ? [m.stats.cost ? `$${m.stats.cost.toFixed(m.stats.cost < 0.1 ? 4 : 2)}` : '', m.stats.turns ? t('cc.steps', { n: m.stats.turns }) : '', m.stats.ms ? secondsOf(m.stats.ms) : ''].filter(Boolean).join(' · ')
    : [m.stats?.tps ? `${t('chat.tps', { n: m.stats.tps })} · ${secondsOf(m.stats.ms)}` : m.stats?.ms ? secondsOf(m.stats.ms) : '', m.pc ? t('chat.onPc', { pc: m.pc }) : ''].filter(Boolean).join(' · ');
  return `<div class="cm ai${live ? ' live' : ''}" id="cm-${esc(m.id)}">
    <div class="cm-who">${m.url === 'brain1' ? `<span aria-hidden="true">🧠</span> Brain 1 · ${esc(b1Label(m.model))}` : m.url === 'cloud' ? esc(b1Label(m.model)) : `<span aria-hidden="true">✨</span> ${esc(modelName(m.model))}`}</div>
    ${parts}
    ${waiting ? `<div class="cm-dots" aria-label="${esc(t('chat.writing'))}"><i></i><i></i><i></i></div>` : ''}
    ${m.tools === 'unsupported' || m.terminal === 'unsupported' ? `<p class="cm-note">🧰 ${esc(t('chat.noTools'))}</p>` : ''}
    ${m.ccNote ? `<p class="cm-note">🛡️ ${esc(t(m.ccNote))}</p>` : ''}
    ${m.status === 'error' ? `<div class="cm-error">⚠️ ${esc(t(m.error || 'chat.err.ai', { url: m.url }))}${m.detail ? `<small>${esc(m.detail)}</small>` : ''}</div>` : ''}
    ${m.status === 'stopped' ? `<p class="cm-note">⏹ ${esc(t('chat.stopped'))}</p>` : ''}
    ${!live ? `<div class="cm-acts">
      ${answer ? `<button type="button" class="ghost small" data-chat="copy" data-id="${esc(m.id)}" title="${esc(t('chat.copy'))}">📋 <span>${esc(t('chat.copy'))}</span></button>` : ''}
      ${answer && canSpeak ? `<button type="button" class="ghost small" data-chat="speak" data-id="${esc(m.id)}" aria-pressed="${speaking}">${speaking ? '⏹' : '🔊'} <span>${esc(t(speaking ? 'voice.stop' : 'voice.read'))}</span></button>` : ''}
      ${lastReply ? `<button type="button" class="ghost small" data-chat="retry" title="${esc(t('chat.retryTip'))}">↻ <span>${esc(t('chat.retry'))}</span></button>` : ''}
      ${stats ? `<small class="cm-stats">${esc(stats)}</small>` : ''}
    </div>` : ''}
  </div>`;
}

function chatPartHtml(m, p, i, live) {
  const key = `${m.id}:${i}`;
  if (p.type === 'thinking') {
    // open while it thinks (unless closed), folded once done (unless opened)
    const open = p.done ? chat.open.has(key) : !chat.closed.has(key);
    const label = p.done ? t('chat.thought', { time: secondsOf(p.ms) }) : t('chat.thinking');
    return `<details class="cm-think${p.done ? '' : ' live'}" data-key="${esc(key)}" ${open ? 'open' : ''}><summary><span aria-hidden="true">💭</span> ${esc(label)}</summary><div class="cm-think-text">${esc(p.text)}</div></details>`;
  }
  if (p.type === 'text') return `<div class="cm-text md">${webLinks(codeCopies(markdown(p.text)))}${live && i === m.parts.length - 1 ? '<span class="cm-caret" aria-hidden="true"></span>' : ''}</div>`;
  if (p.type === 'web') {
    const search = p.name === 'search_local_web';
    const head = search ? t('chat.web.searched', { q: p.query }) : t('chat.web.read', { title: p.title || p.address });
    if (p.status === 'running') return `<div class="cm-web running"><span aria-hidden="true">🌐</span> ${esc(search ? t('chat.web.searching', { q: p.query }) : t('chat.web.reading'))}</div>`;
    if (!search) return `<div class="cm-web"><span aria-hidden="true">📄</span> ${esc(t('chat.web.readLabel'))} ${p.title ? `<button type="button" class="cm-web-link" data-chat="web-open" data-ref="${esc(p.address)}">${esc(p.title)}</button>` : `<i>${esc(p.address)}</i>`}</div>`;
    const open = chat.open.has(key);
    return `<details class="cm-web" data-key="${esc(key)}" ${open ? 'open' : ''}><summary><span aria-hidden="true">🌐</span> ${esc(head)} <small>${esc(t('chat.web.found', { n: p.results.length }))}</small></summary>
      ${p.results.length ? `<ol class="cm-web-list">${p.results.map((r) => `<li><button type="button" class="cm-web-link" data-chat="web-open" data-ref="${esc(r.ref)}">${esc(r.title)}</button> <small>${esc(r.source || r.site)}</small></li>`).join('')}</ol>` : ''}
    </details>`;
  }
  if (p.type === 'browser') return browserPartHtml(p, key);
  if (p.type === 'picture') {
    // a picture the AI made: painting, then the picture itself (opens full size), or why it couldn't
    const src = p.file ? `/api/chat/${encodeURIComponent(chat.current)}/files/${encodeURIComponent(p.file.id)}?raw=1` : '';
    return `<figure class="cm-pic ${esc(p.status)}">
      ${src ? `<a href="${esc(src)}" target="_blank" rel="noopener"><img src="${esc(src)}" alt="${esc(p.prompt)}" loading="lazy" ${p.file.width ? `width="${p.file.width}" height="${p.file.height}"` : ''} /></a>` : p.status === 'running' ? `<div class="cm-pic-wait" aria-live="polite">🎨 ${esc(t('chat.painting'))}</div>` : ''}
      <figcaption><span aria-hidden="true">🎨</span> ${esc(p.prompt)}${p.model ? ` <small>· ${esc(p.model)}</small>` : ''}</figcaption>
      ${p.status === 'error' ? `<small class="cm-pic-err">⚠️ ${esc(t('chat.pictureFailed'))}${p.note ? ` — ${esc(p.note)}` : ''}</small>` : ''}
    </figure>`;
  }
  if (p.type === 'tool' && p.cc) return ccToolHtml(p, key);
  if (p.type === 'tool') {
    const status = {
      asking: `<span class="cm-tool-st ask">⏸ ${esc(t('chat.tool.asking'))}</span>`,
      running: `<span class="cm-tool-st run">⏳ ${esc(t('chat.tool.running'))}</span>`,
      done: `<span class="cm-tool-st ${p.code ? 'bad' : 'ok'}">${p.code ? `✗ ${esc(t('term.exit', { code: p.code }))}` : '✓'} · ${esc(secondsText(p.ms))}</span>`,
      denied: `<span class="cm-tool-st bad">🚫 ${esc(t('chat.tool.denied'))}</span>`,
      stopped: `<span class="cm-tool-st bad">⏹ ${esc(t('term.stopped'))}</span>`,
    }[p.status] || '';
    const shown = p.output ? screenOf(p.output) : '';
    const open = p.status === 'running' ? !chat.closed.has(key) : chat.open.has(key);
    return `<div class="cm-tool ${esc(p.status)}${p.risky ? ' risky' : ''}">
      <div class="cm-tool-head"><span aria-hidden="true">⌨️</span> <b>${esc(p.why || t('chat.tool.title'))}</b>${status}${p.termId && chat.here ? `<button type="button" class="ghost small" data-chat="show-term" data-term-id="${esc(p.termId)}" title="${esc(t('chat.tool.inTerminal'))}" aria-label="${esc(t('chat.tool.inTerminal'))}">⤵</button>` : ''}</div>
      <pre class="cm-tool-cmd"><span class="term-prompt">${esc(term.info?.shell === 'PowerShell' ? 'PS>' : '$')}</span> ${esc(p.command)}</pre>
      ${p.risky && p.status === 'asking' ? `<p class="cm-risky">⚠️ ${esc(t('chat.tool.risky'))}</p>` : ''}
      ${p.status === 'asking' ? (chat.here ? `<div class="cm-ask">
        <button type="button" class="primary small" data-chat="allow" data-tool="${esc(p.id)}">✓ ${esc(t('chat.tool.allow'))}</button>
        ${p.risky ? '' : `<button type="button" class="small" data-chat="always" data-tool="${esc(p.id)}">${esc(t('chat.tool.always'))}</button>`}
        <button type="button" class="ghost small" data-chat="deny" data-tool="${esc(p.id)}">${esc(t('chat.tool.deny'))}</button>
      </div>` : `<p class="cm-note">🔒 ${esc(t('chat.tool.onlyHere'))}</p>`) : ''}
      ${shown ? `<details class="cm-tool-out" data-key="${esc(key)}" ${open ? 'open' : ''}><summary>${esc(t('chat.tool.output', { n: shown.split('\n').length }))}</summary><pre>${esc(shown.slice(-40_000))}</pre></details>` : ''}
    </div>`;
  }
  return '';
}

// A step in the user's Chrome (or with their accounts): what it does, where
// it is, the question when it asks first, the page as the AI read it.
const BROWSER_ICONS = { browser_open: '🧭', browser_read: '📖', browser_click: '👆', browser_type: '⌨️', browser_press: '⌨️', browser_scroll: '🖱️', browser_back: '↩️', accounts_list: '🔑', account_api: '🔌', team_task: '📝', team_tasks: '👥', team_result: '📬', hq_overview: '🔭', hq_screen: '🖥️', hq_tasks: '📋', hq_task: '📄', hq_activity: '📡', hq_studio: '🎬', hq_autonomy: '🤖', hq_retry_task: '🔁', hq_cancel_task: '⏹', hq_agent_rest: '😴', hq_engine: '💰', hq_studio_video: '🎬', hq_default_worker: '🧠' };
function browserPartHtml(p, key) {
  const a = p.args || {};
  const what = {
    browser_open: () => t('chat.br.open', { url: a.url || '' }),
    browser_read: () => (a.find ? t('chat.br.find', { q: a.find }) : t('chat.br.read')),
    browser_click: () => t('chat.br.click', { n: a.ref }),
    browser_type: () => t('chat.br.type', { n: a.ref, text: String(a.text || '').slice(0, 80) }),
    browser_press: () => t('chat.br.press', { key: a.key || '' }),
    browser_scroll: () => t('chat.br.scroll'),
    browser_back: () => t('chat.br.back'),
    accounts_list: () => t('chat.br.accounts'),
    account_api: () => t('chat.br.api', { method: a.method || 'GET', path: a.path || '', name: a.account || '' }),
    hq_overview: () => t('b1.br.overview'),
    hq_screen: () => t('b1.br.screen', { screen: a.screen || '' }),
    hq_tasks: () => t('b1.br.tasks'),
    hq_task: () => t('b1.br.task', { id: a.task_id || '' }),
    hq_activity: () => t('b1.br.activity'),
    hq_studio: () => t('b1.br.studio'),
    hq_autonomy: () => t('b1.br.autonomy'),
    hq_retry_task: () => t('b1.br.retry', { id: a.task_id || '' }),
    hq_cancel_task: () => t('b1.br.cancel', { id: a.task_id || '' }),
    hq_agent_rest: () => t(a.rest ? 'b1.br.rest' : 'b1.br.wake', { name: agentById(a.agent_id)?.name || a.agent_id || '' }),
    hq_engine: () => t(`b1.br.engine.${['start', 'stop', 'now'].includes(a.action) ? a.action : 'start'}`),
    hq_studio_video: () => t('b1.br.studioVideo'),
    hq_default_worker: () => t('b1.br.defaultWorker', { who: { local: t('brain.choice.local'), claude: 'Claude', gemini: 'Gemini' }[a.who] || a.who || '' }),
    team_task: () => t('chat.br.teamTask', { name: agentById(a.agent_id)?.name || a.agent_id || '', text: String(a.task || '').slice(0, 90) }),
    team_tasks: () => t('chat.br.teamTasks'),
    team_result: () => t('chat.br.teamResult', { id: a.task_id || '' }),
  }[p.name]?.() || p.name;
  const status = {
    asking: `<span class="cm-tool-st ask">⏸ ${esc(t('chat.tool.asking'))}</span>`,
    running: `<span class="cm-tool-st run">⏳ ${esc(t('chat.tool.running'))}</span>`,
    done: '<span class="cm-tool-st ok">✓</span>',
    error: `<span class="cm-tool-st bad">⚠️ ${esc(t('chat.br.error'))}</span>`,
    denied: `<span class="cm-tool-st bad">🚫 ${esc(t('chat.tool.denied'))}</span>`,
    stopped: `<span class="cm-tool-st bad">⏹ ${esc(t('term.stopped'))}</span>`,
  }[p.status] || '';
  const open = chat.open.has(key);
  return `<div class="cm-tool cm-br ${esc(p.status)}">
    <div class="cm-tool-head"><span aria-hidden="true">${BROWSER_ICONS[p.name] || '🧭'}</span> <b>${esc(what)}</b>${status}${p.name.startsWith('browser_') && chat.here ? `<button type="button" class="ghost small" data-chat="br-look" title="${esc(t('chat.br.look'))}" aria-label="${esc(t('chat.br.look'))}">👁</button>` : ''}</div>
    ${p.title || p.url ? `<p class="cm-br-page">📄 ${esc(p.title || '')}${p.url ? ` <small>${esc(p.url)}</small>` : ''}</p>` : ''}
    ${p.note && p.status === 'error' ? `<p class="cm-br-note">${esc(p.note)}</p>` : ''}
    ${p.status === 'asking' ? `<p class="cm-risky">❓ ${esc(p.question)}</p>${chat.here ? `<div class="cm-ask">
      <button type="button" class="primary small" data-chat="allow" data-tool="${esc(p.id)}">✓ ${esc(t('chat.tool.allow'))}</button>
      <button type="button" class="ghost small" data-chat="deny" data-tool="${esc(p.id)}">${esc(t('chat.tool.deny'))}</button>
    </div>` : `<p class="cm-note">🔒 ${esc(t('chat.tool.onlyHere'))}</p>`}` : ''}
    ${p.forModel && p.status !== 'asking' ? `<details class="cm-tool-out" data-key="${esc(key)}" ${open ? 'open' : ''}><summary>${esc(t('chat.br.seen'))}</summary><pre>${esc(p.forModel.slice(0, 30_000))}</pre></details>` : ''}
  </div>`;
}

// A tool Claude Code uses: what it does, its state, the question when it asks, what came back.
const CC_ICONS = { Bash: '⌨️', PowerShell: '⌨️', Read: '📖', Write: '📝', Edit: '✏️', MultiEdit: '✏️', NotebookEdit: '✏️', Glob: '🔎', Grep: '🔎', WebFetch: '🌐', WebSearch: '🌐', Task: '🤖', Agent: '🤖', TodoWrite: '✅' };
function ccToolHtml(p, key) {
  const status = {
    asking: `<span class="cm-tool-st ask">⏸ ${esc(t('chat.tool.asking'))}</span>`,
    running: `<span class="cm-tool-st run">⏳ ${esc(t('chat.tool.running'))}</span>`,
    done: `<span class="cm-tool-st ${p.code ? 'bad' : 'ok'}">${p.code ? `✗ ${esc(t('cc.toolError'))}` : '✓'}${p.ms ? ` · ${esc(secondsText(p.ms))}` : ''}</span>`,
    denied: `<span class="cm-tool-st bad">🚫 ${esc(t('chat.tool.denied'))}</span>`,
    stopped: `<span class="cm-tool-st bad">⏹ ${esc(t('term.stopped'))}</span>`,
  }[p.status] || '';
  const shell = p.tool === 'Bash' || p.tool === 'PowerShell';
  const shown = p.output ? screenOf(p.output) : '';
  const open = chat.open.has(key);
  return `<div class="cm-tool cc ${esc(p.status)}">
    <div class="cm-tool-head"><span aria-hidden="true">${CC_ICONS[p.tool] || '🧰'}</span> <b>${esc(p.tool || t('chat.tool.title'))}</b>${status}</div>
    <pre class="cm-tool-cmd">${shell ? `<span class="term-prompt">${esc(term.info?.shell === 'PowerShell' ? 'PS>' : '$')}</span> ` : ''}${esc(p.command)}</pre>
    ${p.status === 'asking' ? (chat.here ? `<div class="cm-ask">
      <button type="button" class="primary small" data-chat="allow" data-tool="${esc(p.id)}">✓ ${esc(t('chat.tool.allow'))}</button>
      <button type="button" class="small" data-chat="always" data-tool="${esc(p.id)}" title="${esc(t('cc.alwaysTip', { tool: p.tool }))}">${esc(t('cc.always', { tool: p.tool }))}</button>
      <button type="button" class="ghost small" data-chat="deny" data-tool="${esc(p.id)}">${esc(t('chat.tool.deny'))}</button>
    </div>` : `<p class="cm-note">🔒 ${esc(t('chat.tool.onlyHere'))}</p>`) : ''}
    ${shown ? `<details class="cm-tool-out" data-key="${esc(key)}" ${open ? 'open' : ''}><summary>${esc(t('chat.tool.output', { n: shown.split('\n').length }))}</summary><pre>${esc(shown.slice(-40_000))}</pre></details>` : ''}
  </div>`;
}

// Local Web addresses in an answer (bunker://pack/Page) become links that open the page.
const webLinks = (html) =>
  html
    .split(/(<pre[\s\S]*?<\/pre>)/)
    .map((piece) => (piece.startsWith('<pre') ? piece : piece.replace(/bunker:\/\/[^\s<>"')\]]+/g, (ref) => {
      // (the text is escaped already: the address goes in as it is; its name is
      // unescaped, decoded and escaped again, so "%3C…" can't become a tag)
      let name = (ref.split('/').slice(3).join('/') || ref).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, '&');
      try {
        name = decodeURIComponent(name);
      } catch {
        // (a stray "%": shown as it is)
      }
      return `<button type="button" class="cm-web-link" data-chat="web-open" data-ref="${ref}">🌐 ${esc(name.replace(/_/g, ' '))}</button>`;
    })))
    .join('');

// A "copy" button on each code block of an answer.
const codeCopies = (html) => html.replace(/<pre data-lang="([^"]*)"><code>/g, (m, lang) => `<pre data-lang="${lang}"><button type="button" class="code-copy" data-chat="code" aria-label="${esc(t('chat.copy'))}">📋</button><code>`).replace(/<pre><code>/g, `<pre><button type="button" class="code-copy" data-chat="code" aria-label="${esc(t('chat.copy'))}">📋</button><code>`);

function renderChatBadge() {
  const busy = (chat.list || []).filter((c) => c.busy).length;
  const asking = [...chat.chats.values()].some((c) => c.messages.at(-1)?.parts?.some((p) => (p.type === 'tool' || p.type === 'browser') && p.status === 'asking'));
  const el = $('#count-chat');
  if (!el) return;
  el.hidden = !busy && !asking;
  el.textContent = asking ? '?' : busy ? String(busy) : '';
  el.classList.toggle('bad', asking);
}

// ---------- sending, and what comes back ----------

async function sendChat(text) {
  const said = String(text || '').trim();
  const att = features.uploads ? attachmentsFor('chat') : null;
  if (!said && !att?.count) return;
  const s = chatSettings();
  if (!s.model) {
    if (said) $('#chat-input').value = said;
    return toast(t('chat.err.noModel'));
  }
  try {
    let id = chat.current;
    if (!id) {
      const created = await api('/api/chat', { method: 'POST', body: { url: s.url, model: s.model, think: s.think, terminal: s.terminal, web: s.web !== false, browser: s.browser !== false, team: s.team !== false, ccMode: ccOf(s).mode, ccManifesto: ccOf(s).manifesto } });
      chat.chats.set(created.id, created);
      chat.current = id = created.id;
    }
    const updated = await api(`/api/chat/${encodeURIComponent(id)}/send`, { method: 'POST', body: { text: said, ...(att?.count ? { files: att.ids() } : {}) } });
    att?.clear(); // (the chat has them now)
    chat.chats.set(id, updated);
    chat.listShown = false;
    renderChatParts({ scroll: true });
  } catch (err) {
    toast(t(err.message));
    $('#chat-input').value = said; // (not lost)
  }
}

// A 'chat' event: the list, a chat's settings, or a message as it grows.
function chatEvent(data) {
  if (data.list) {
    chat.list = data.list;
    for (const c of data.list) {
      const full = chat.chats.get(c.id);
      if (full) full.busy = c.busy;
    }
  }
  if (data.chatId && data.settings) {
    const c = chat.chats.get(data.chatId);
    if (c) Object.assign(c, data.settings);
  }
  if (data.chatId && data.message) {
    const c = chat.chats.get(data.chatId);
    if (c) {
      const at = c.messages.findIndex((m) => m.id === data.message.id);
      if (at >= 0) c.messages[at] = data.message;
      else c.messages.push(data.message);
      c.busy = data.message.role === 'assistant' ? data.message.status === 'streaming' : c.busy;
      // a question while the chat isn't on screen: say so
      const asking = data.message.parts?.some((p) => (p.type === 'tool' || p.type === 'browser') && p.status === 'asking');
      if (asking && (state.view.name !== 'chat' || chat.current !== data.chatId) && !c.toldAsk) {
        c.toldAsk = true;
        toast(t('chat.tool.waiting', { title: c.title || t('chat.untitled') }), { action: { label: t('chat.open'), run: () => openChat(data.chatId) } });
      }
      if (!asking) c.toldAsk = false;
    }
  }
  if (state.view.name === 'chat') renderChatParts();
  else renderChatBadge();
}

// The thinking and output boxes keep the way the user left them. (Their
// clicks are what count: a box drawn open fires a 'toggle' of its own.)
panel.addEventListener('click', (e) => {
  const sum = e.target.closest('.cm-think > summary, .cm-tool-out > summary, .cm-web > summary');
  const d = sum?.parentElement;
  if (!d?.dataset.key) return;
  const opening = !d.open;
  const live = d.classList.contains('live') || d.closest('.cm-tool')?.classList.contains('running');
  if (opening) {
    chat.open.add(d.dataset.key);
    chat.closed.delete(d.dataset.key);
  } else {
    chat.open.delete(d.dataset.key);
    if (live) chat.closed.add(d.dataset.key);
  }
  // (so the next drawing of the message keeps it the way it is now)
  chatRedraw();
});

panel.addEventListener('submit', (e) => {
  if (e.target.id !== 'chat-form') return;
  e.preventDefault();
  const box = $('#chat-input');
  const text = box.value;
  const att = features.uploads ? attachmentsFor('chat') : null;
  if ((!text.trim() && !att?.items.length) || chatSettings().busy) return;
  if (att?.busy) return toast(t('attach.wait'));
  if (!text.trim() && !att?.count) return toast(t('attach.failedAll'));
  box.value = '';
  box.style.height = '';
  sendChat(text);
});
panel.addEventListener('keydown', (e) => {
  if (e.target.id === 'chat-input' && e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    if (!chat.chats.get(chat.current)?.busy) e.target.form.requestSubmit();
  }
  if (e.target.id === 'chat-rename') {
    if (e.key === 'Enter') {
      e.preventDefault();
      renameChat(e.target.dataset.id, e.target.value);
    }
    if (e.key === 'Escape') {
      chat.editing = '';
      renderChatParts();
    }
  }
});
panel.addEventListener('focusout', (e) => {
  if (e.target.id === 'chat-rename') renameChat(e.target.dataset.id, e.target.value);
});
panel.addEventListener('input', (e) => {
  if (e.target.id !== 'chat-input') return;
  e.target.style.height = 'auto';
  e.target.style.height = `${Math.min(220, e.target.scrollHeight)}px`;
});
panel.addEventListener('change', async (e) => {
  // how hard Brain 1 thinks (the same setting as in its window)
  if (e.target.matches?.('[data-chat-b1-effort]')) {
    try {
      state.coach = await api('/api/coach/settings', { method: 'PUT', body: { effort: e.target.value } });
      toast(t('coach.effortSaved', { level: t(`coach.effort.${state.coach.effort || 'auto'}`) }));
    } catch (err) {
      toast(t(err.message));
    }
    return;
  }
  // Brain 1's morning report: on or off, and its time
  if (e.target.matches?.('[data-chat-b1-daily], [data-chat-b1-time]')) {
    const box = e.target.closest('.b1-daily');
    const brain1Report = { on: box.querySelector('[data-chat-b1-daily]').checked, time: box.querySelector('[data-chat-b1-time]').value || '08:00' };
    try {
      state.settings = await api('/api/settings', { method: 'PUT', body: { brain1Report } });
      toast(t(brain1Report.on ? 'b1.dailyOn' : 'b1.dailyOff', { time: brain1Report.time }));
    } catch (err) {
      toast(t(err.message));
    }
    return;
  }
  const what = e.target.dataset?.chatSet;
  if (!what) return;
  const patch = {};
  if (what === 'model') {
    const [url, ...rest] = e.target.value.split('|');
    patch.url = url;
    patch.model = rest.join('|');
  }
  if (what === 'terminal') patch.terminal = e.target.value;
  if (what === 'ccMode') patch.ccMode = e.target.value;
  if (patch.url === 'claude-code') loadCcStatus();
  await changeChat(patch);
});

async function changeChat(patch) {
  Object.assign(chat.draft, patch);
  saveChatDraft();
  if (chat.current) {
    try {
      chat.chats.set(chat.current, await api(`/api/chat/${encodeURIComponent(chat.current)}`, { method: 'PUT', body: patch }));
    } catch (err) {
      toast(t(err.message));
    }
  }
  renderChatParts();
}

async function renameChat(chatId, title) {
  if (chat.editing !== chatId) return;
  chat.editing = '';
  try {
    if (title.trim()) await api(`/api/chat/${encodeURIComponent(chatId)}`, { method: 'PUT', body: { title } });
  } catch (err) {
    toast(t(err.message));
  }
  renderChatParts();
}

panel.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-chat]');
  if (!b || !panel.contains(b)) return;
  const what = b.dataset.chat;
  const c = chat.current ? chat.chats.get(chat.current) : null;
  try {
    if (what === 'new') {
      chat.current = '';
      chat.listShown = false;
      renderChatParts({ scroll: true });
      $('#chat-input')?.focus();
    }
    if (what === 'open') {
      chat.current = b.dataset.id;
      chat.listShown = false;
      if (!chat.chats.has(chat.current)) await loadChat(chat.current);
      renderChatParts({ scroll: true });
    }
    if (what === 'list') {
      chat.listShown = !chat.listShown;
      renderChatParts();
    }
    if (what === 'rename') {
      chat.editing = b.dataset.id;
      renderChatParts();
      const box = $('#chat-rename');
      box?.focus();
      box?.select();
    }
    if (what === 'delete') {
      const key = `chat-del-${b.dataset.id}`;
      if (!state.armed.has(key)) {
        state.armed.set(key, setTimeout(() => {
          state.armed.delete(key);
          renderChatParts();
        }, 3000));
        toast(t('chat.deleteAgain'));
        return renderChatParts();
      }
      clearTimeout(state.armed.get(key));
      state.armed.delete(key);
      await api(`/api/chat/${encodeURIComponent(b.dataset.id)}`, { method: 'DELETE' });
      chat.chats.delete(b.dataset.id);
      if (chat.current === b.dataset.id) chat.current = '';
      chat.list = chat.list.filter((x) => x.id !== b.dataset.id);
      renderChatParts();
    }
    if (what === 'think') await changeChat({ think: !chatSettings().think });
    if (what === 'cc-manifesto') {
      const on = !ccOf(chatSettings()).manifesto;
      const cur = chat.current ? chat.chats.get(chat.current) : null;
      if (cur?.cc) cur.cc.manifesto = on;
      await changeChat({ ccManifesto: on });
    }
    if (what === 'cc-manifesto-show') {
      if (chat.ccManifestoText) chat.ccManifestoText = '';
      else chat.ccManifestoText = (await api(`/api/claude-code/manifesto?${new URLSearchParams(chat.current ? { chat: chat.current } : { mode: ccOf(chatSettings()).mode })}`)).text;
      renderChatParts();
    }
    if (what === 'cc-install') {
      chat.cc = await api('/api/claude-code/install', { method: 'POST', body: {} });
      toast(t('cc.installStarted'));
      renderChatParts();
    }
    if (what === 'cc-key') openCoach();
    if (what === 'web') await changeChat({ web: chatSettings().web === false });
    if (what === 'browser') await changeChat({ browser: chatSettings().browser === false });
    if (what === 'team') await changeChat({ team: chatSettings().team === false });
    if (what === 'br-look') openAccounts('chrome');
    if (what === 'web-open') openWeb(b.dataset.ref);
    if (what === 'term') {
      chat.termShown = !chat.termShown;
      try {
        localStorage.setItem('hq-chat-term', chat.termShown ? 'open' : '');
      } catch {
        // (for this visit)
      }
      renderChatTerm();
      if (chat.termShown) $('#chat-term-input')?.focus();
    }
    if (what === 'term-page') openTerminal();
    if (what === 'show-term') {
      chat.termShown = true;
      renderChatTerm();
      const el = $(`#chat-term-out [data-entry="${CSS.escape(b.dataset.termId)}"]`);
      el?.scrollIntoView({ block: 'nearest' });
      el?.classList.add('flash');
    }
    if (what === 'ais') {
      await loadChatAis(true);
      toast(t('chat.aisFound', { n: (chat.ais || []).filter((x) => x.running).length }));
    }
    if (what === 'localai') openLocalAis();
    if (what === 'b1-report') return sendChat(t('b1.reportAsk'));
    if (what === 'b1-keys') return openAccounts('brain');
    if (what === 'cloud-new') {
      const ai = chat.ais?.find((x) => x.kind === 'cloud' && x.type === b.dataset.p);
      chat.current = '';
      await changeChat({ url: 'cloud', model: ai?.models?.[0] || `${b.dataset.p}:` });
      return;
    }
    if (what === 'b1-new') {
      const ai = chat.ais?.find((x) => x.type === 'brain1');
      chat.current = '';
      await changeChat({ url: 'brain1', model: ai?.models?.[0] || 'claude:' });
      return;
    }
    if (what === 'idea') {
      const box = $('#chat-input');
      box.value = b.dataset.text;
      box.focus();
      box.dispatchEvent(new Event('input', { bubbles: true }));
    }
    if (what === 'stop' && c) await api(`/api/chat/${encodeURIComponent(c.id)}/stop`, { method: 'POST', body: {} });
    if (what === 'retry' && c) chat.chats.set(c.id, await api(`/api/chat/${encodeURIComponent(c.id)}/retry`, { method: 'POST', body: {} }));
    if ((what === 'allow' || what === 'always' || what === 'deny') && c) {
      b.disabled = true;
      await api(`/api/chat/${encodeURIComponent(c.id)}/decide`, { method: 'POST', body: { toolId: b.dataset.tool, decision: what } });
    }
    if (what === 'copy' || what === 'speak') {
      const m = c?.messages.find((x) => x.id === b.dataset.id);
      const text = m ? m.parts.filter((p) => p.type === 'text').map((p) => p.text).join('\n\n') : '';
      if (what === 'copy') {
        await navigator.clipboard.writeText(text);
        toast(t('chat.copied'));
      } else if (speakingId() === `chat-${m.id}`) stopSpeaking();
      else speak(text, { id: `chat-${m.id}` });
    }
    if (what === 'code') {
      await navigator.clipboard.writeText(b.parentElement.querySelector('code')?.textContent || '');
      toast(t('chat.copied'));
    }
  } catch (err) {
    toast(t(err.message));
  }
});
// (the Read aloud buttons follow the reading)
onSpeaking(() => {
  chatRedraw();
  if (state.view.name === 'chat') renderChatParts();
});

// ---------- Local Web: the articles downloaded to this PC, searched like the web (server/localweb.js) ----------
//
// A search page like a web search engine's: a home with one big search box,
// results with their site and a snippet, pages whose links lead to the other
// downloaded articles, a list of every article, and a random one. The pages
// come as blocks of text and are drawn here (nothing in them can run).

const web = {
  overview: null, // { articles, packs, documents, library }
  mode: 'home', // 'home' | 'results' | 'read' | 'browse'
  q: '',
  source: 'all',
  page: 1,
  results: [],
  more: false,
  ms: 0,
  reading: null, // the page being read
  browse: null, // { pack, items, next, after }
  stack: [], // where Back goes
  loading: false,
};
const WEB_SOURCES = ['all', 'articles', 'docs', 'library'];

function openWeb(target) {
  if (!features.web) return;
  openView('web');
  if (typeof target === 'string' && target) webOpen(target);
}

// A colour of its own for each site, for its little round badge.
const siteHue = (site) => [...String(site)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
const webBadge = (site, letter) => `<span class="lw-fav" style="--h:${siteHue(site)}" aria-hidden="true">${esc((letter || site || '?').replace(/^www\./, '')[0].toUpperCase())}</span>`;

// The words of the search in bold, in text that is escaped as it is cut.
function webMarked(text, q) {
  const words = [...new Set(String(q).toLocaleLowerCase().split(/\s+/).filter((w) => w.length > 1))];
  if (!words.length) return esc(text);
  const fold = (s) => s.toLocaleLowerCase('tr').replace(/ı/g, 'i').normalize('NFD').replace(/\p{M}/gu, '');
  // (a folded copy, letter for letter, to find the words without marks or ı/i)
  const plain = [...text].map((ch) => fold(ch)[0] || ch).join('');
  const wanted = words.map(fold);
  const marks = new Array(plain.length).fill(false);
  for (const w of wanted) {
    let at = 0;
    while ((at = plain.indexOf(w, at)) >= 0) {
      // (only where a word starts: "bread" in "breads", not in "flatbreads")
      if (at === 0 || !/[\p{L}\p{N}]/u.test(plain[at - 1])) for (let i = at; i < at + w.length; i++) marks[i] = true;
      at += w.length;
    }
  }
  const chars = [...text];
  let out = '';
  let open = false;
  chars.forEach((ch, i) => {
    if (marks[i] && !open) {
      out += '<b>';
      open = true;
    }
    if (!marks[i] && open) {
      out += '</b>';
      open = false;
    }
    out += esc(ch);
  });
  return open ? `${out}</b>` : out;
}

function webSearchForm(big = false) {
  return `<form class="lw-search${big ? ' big' : ''}" data-web-form role="search">
    <input type="search" name="q" value="${esc(web.q)}" placeholder="${esc(t('web.placeholder'))}" aria-label="${esc(t('web.search'))}" autocomplete="off" spellcheck="false" />
    <button type="submit" aria-label="${esc(t('web.search'))}">${WEB_GLASS}</button>
  </form>`;
}
const WEB_GLASS = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M15.5 15.5 21 21" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg>';
// Local Web's own mark: a globe in a house
const WEB_LOGO = '<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M8 30 32 9l24 21" fill="none" stroke="var(--lw-accent)" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="32" cy="38" r="17" fill="var(--lw-accent)"/><path d="M15 38h34M32 21c-6 6-6 28 0 34M32 21c6 6 6 28 0 34" fill="none" stroke="#fff" stroke-width="2.6"/></svg>';

function renderWeb() {
  const o = web.overview;
  const top = web.mode === 'home' ? '' : `<header class="lw-top">
      <button type="button" class="lw-brand" data-web="home" aria-label="${esc(t('web.home'))}">${WEB_LOGO}<span>${esc(t('web.name'))}</span></button>
      ${webSearchForm()}
    </header>
    <nav class="lw-tabs" aria-label="${esc(t('web.sources'))}">
      ${WEB_SOURCES.map((s) => `<button type="button" class="${web.mode === 'results' && web.source === s ? 'on' : ''}" data-web="source" data-source="${s}">${esc(t(`web.src.${s}`))}</button>`).join('')}
      <span style="flex:1"></span>
      <button type="button" class="${web.mode === 'browse' ? 'on' : ''}" data-web="browse">📚 ${esc(t('web.allArticles'))}</button>
      <button type="button" data-web="random">🎲 ${esc(t('web.random'))}</button>
    </nav>`;
  panel.innerHTML = `<div class="lw" id="lw">
    <div class="lw-bar"><button type="button" class="ghost small" data-action="team">${esc(t('agent.back'))}</button>${web.stack.length && web.mode !== 'home' ? `<button type="button" class="lw-back" data-web="back">← ${esc(t('web.back'))}</button>` : ''}</div>
    ${top}
    <div class="lw-main" id="lw-main">${webMainHtml()}</div>
  </div>`;
  if (!o) loadWeb();
  // (on a phone the keyboard would come up and the sheet cover the rail: there it waits for a tap)
  if (web.mode === 'home' && !SHEET_QUERY.matches) panel.querySelector('.lw-search input')?.focus({ preventScroll: true });
}

function webMainHtml() {
  const o = web.overview;
  if (web.loading) return `<p class="lw-loading">${esc(t('web.loading'))}</p>`;
  if (web.mode === 'home') {
    if (!o) return `<p class="lw-loading">${esc(t('local.checking'))}</p>`;
    const empty = !o.articles && !o.documents && !o.library;
    return `<div class="lw-home">
      <div class="lw-logo">${WEB_LOGO}<span>${esc(t('web.name'))}</span></div>
      <p class="lw-tagline">${esc(o.articles ? t('web.tagline', { n: o.articles.toLocaleString(document.documentElement.lang || undefined) }) : t('web.taglineEmpty'))}</p>
      ${webSearchForm(true)}
      ${empty ? `<div class="lw-empty"><p>${esc(t('web.empty'))}</p><button type="button" class="lw-btn" data-web="bunker">🛡️ ${esc(t('web.getArticles'))}</button></div>` : `<div class="lw-home-links">
        ${o.articles ? `<button type="button" class="lw-btn" data-web="browse">📚 ${esc(t('web.allArticles'))}</button><button type="button" class="lw-btn" data-web="random">🎲 ${esc(t('web.random'))}</button>` : ''}
      </div>
      <div class="lw-packs">${o.packs.map((p) => `<button type="button" class="lw-pack" data-web="browse" data-pack="${esc(p.name)}">${webBadge(p.site, p.title)}<span><b>${esc(p.title)}</b><small>${esc(p.site)} · ${esc(t('web.articlesN', { n: p.count.toLocaleString(document.documentElement.lang || undefined) }))}</small></span></button>`).join('')}
        ${o.documents ? `<button type="button" class="lw-pack" data-web="source-go" data-source="docs">${webBadge('docs', '📂')}<span><b>${esc(t('web.src.docs'))}</b><small>${esc(t('web.filesN', { n: o.documents }))}</small></span></button>` : ''}
        ${o.library ? `<button type="button" class="lw-pack" data-web="source-go" data-source="library">${webBadge('library', '📚')}<span><b>${esc(t('web.src.library'))}</b><small>${esc(t('web.filesN', { n: o.library }))}</small></span></button>` : ''}
      </div>`}
      <p class="lw-private">🔒 ${esc(t('web.private'))}</p>
    </div>`;
  }
  if (web.mode === 'results') {
    if (!web.results.length) return `<div class="lw-none"><p>${esc(t('web.noResults', { q: web.q }))}</p><ul><li>${esc(t('web.tip1'))}</li><li>${esc(t('web.tip2'))}</li></ul></div>`;
    return `<p class="lw-meta">${esc(t('web.resultsMeta', { s: (web.ms / 1000).toFixed(2) }))}</p>
      <div class="lw-results">${web.results.map((r) => `<article class="lw-r">
        <div class="lw-site">${webBadge(r.site, r.kind === 'doc' ? '📂' : r.kind === 'library' ? '📚' : r.source || r.site)}<div><b>${esc(r.kind === 'article' ? r.source || r.site : r.kind === 'doc' ? t('web.src.docs') : t('web.src.library'))}</b><small>${esc([r.site, ...r.crumbs].join(' › '))}</small></div></div>
        <h3><button type="button" class="lw-title" data-web-ref="${esc(r.ref)}">${esc(r.title)}</button></h3>
        ${r.snippet ? `<p class="lw-snip">${webMarked(r.snippet, web.q)}</p>` : ''}
      </article>`).join('')}</div>
      ${web.more ? `<button type="button" class="lw-more" data-web="more">${esc(t('web.more'))}</button>` : ''}`;
  }
  if (web.mode === 'read') {
    const p = web.reading;
    if (!p) return `<p class="lw-none">${esc(t('web.notFound'))}</p>`;
    return `<article class="lw-page">
      <div class="lw-site">${webBadge(p.site, p.kind === 'doc' ? '📂' : p.kind === 'library' ? '📚' : p.source || p.site)}<div><b>${esc(p.source || p.site)}</b><small>${esc([p.site, ...(p.crumbs || [])].join(' › '))}</small></div></div>
      <h1>${esc(p.title)}</h1>
      <div class="lw-body">${p.markdown ? markdown(p.markdown) : webBlocksHtml(p.blocks || [])}</div>
      <div class="lw-page-acts">
        ${features.chat ? `<button type="button" class="lw-btn" data-web="ask">💬 ${esc(t('web.ask'))}</button>` : ''}
        ${p.kind === 'doc' && p.next ? `<button type="button" class="lw-btn" data-web-ref="doc:${esc(p.docId)}:${esc(p.next)}">${esc(t('web.nextPart'))} →</button>` : ''}
        ${p.kind === 'article' ? `<button type="button" class="lw-btn" data-web="random">🎲 ${esc(t('web.random'))}</button>` : ''}
      </div>
    </article>`;
  }
  if (web.mode === 'browse') {
    const b = web.browse;
    const o2 = web.overview;
    return `<div class="lw-browse">
      <h2>📚 ${esc(t('web.allArticles'))}</h2>
      <div class="lw-chips"><button type="button" class="${!b?.pack ? 'on' : ''}" data-web="browse">${esc(t('web.everyPack'))}</button>${(o2?.packs || []).map((p) => `<button type="button" class="${b?.pack === p.name ? 'on' : ''}" data-web="browse" data-pack="${esc(p.name)}">${esc(p.title)} <small>${esc(p.count.toLocaleString(document.documentElement.lang || undefined))}</small></button>`).join('')}</div>
      ${!b ? `<p class="lw-loading">${esc(t('web.loading'))}</p>` : b.items.length ? `<ol class="lw-list" start="${b.from || 1}">${b.items.map((i) => `<li><button type="button" class="lw-title" data-web-ref="${esc(i.ref)}">${esc(i.title)}</button><small>${esc(i.source)}</small>${i.lead ? `<p>${esc(i.lead)}</p>` : ''}</li>`).join('')}</ol>
        ${b.next ? `<button type="button" class="lw-more" data-web="browse-next">${esc(t('web.nextArticles'))}</button>` : ''}` : `<p class="lw-none">${esc(t('web.noArticles'))}</p>`}
    </div>`;
  }
  return '';
}

// An article's blocks, its links leading on to the other downloaded pages.
function webBlocksHtml(blocks) {
  const parts = (ps) =>
    ps
      .map((p) =>
        p.to?.startsWith('bunker://')
          ? `<button type="button" class="lw-link" data-web-ref="${esc(p.to)}">${esc(p.text)}</button>`
          : p.to
            ? `<a href="${esc(p.to)}" target="_blank" rel="noopener noreferrer" class="lw-ext">${esc(p.text)}</a>`
            : esc(p.text),
      )
      .join('');
  let html = '';
  let list = false;
  for (const b of blocks) {
    if (b.t !== 'li' && list) {
      html += '</ul>';
      list = false;
    }
    if (b.t === 'li' && !list) {
      html += '<ul>';
      list = true;
    }
    if (b.t === 'h') html += `<h${Math.min(6, Math.max(2, b.level))}>${esc(b.text)}</h${Math.min(6, Math.max(2, b.level))}>`;
    else if (b.t === 'pre') html += `<pre>${esc(b.text)}</pre>`;
    else if (b.t === 'li') html += `<li>${parts(b.parts)}</li>`;
    else if (b.t === 'quote') html += `<blockquote>${parts(b.parts)}</blockquote>`;
    else html += `<p>${parts(b.parts)}</p>`;
  }
  return list ? `${html}</ul>` : html;
}

function webDraw() {
  if (state.view.name !== 'web') return;
  const main = $('#lw-main');
  if (!main) return renderWeb();
  renderWeb();
  panel.scrollTop = 0;
}

async function loadWeb() {
  try {
    web.overview = await api('/api/web');
  } catch (err) {
    toast(t(err.message));
    web.overview = { articles: 0, packs: [], documents: 0, library: 0 };
  }
  if (state.view.name === 'web') renderWeb();
}

// Where Back goes: the search, page or list on screen before.
const webPlace = () => ({ mode: web.mode, q: web.q, source: web.source, page: web.page, results: web.results, more: web.more, ms: web.ms, reading: web.reading, browse: web.browse });
function webPush() {
  if (web.mode !== 'home' || web.stack.length) web.stack = [...web.stack, webPlace()].slice(-30);
}

async function webSearch(q, { source = web.source, page = 1, push = true } = {}) {
  const query = String(q || '').trim();
  if (!query) return;
  if (push && page === 1) webPush();
  web.q = query;
  web.source = source;
  web.page = page;
  web.mode = 'results';
  web.loading = page === 1;
  webDraw();
  try {
    const r = await api(`/api/web/search?${new URLSearchParams({ q: query, source, page: String(page) })}`);
    web.results = page > 1 ? [...web.results, ...r.results] : r.results;
    web.more = r.more;
    web.ms = r.ms;
  } catch (err) {
    toast(t(err.message));
  }
  web.loading = false;
  webDraw();
}

async function webOpen(ref) {
  webPush();
  web.mode = 'read';
  web.loading = true;
  webDraw();
  try {
    web.reading = await api(`/api/web/read?ref=${encodeURIComponent(ref)}`);
  } catch {
    web.reading = null;
  }
  web.loading = false;
  webDraw();
}

async function webBrowse(pack = '', after = 0) {
  if (!after) webPush();
  web.mode = 'browse';
  const from = after ? (web.browse?.from || 1) + (web.browse?.items.length || 0) : 1;
  web.browse = after ? web.browse : null;
  webDraw();
  try {
    const r = await api(`/api/web/browse?${new URLSearchParams({ pack, after: String(after), n: '50' })}`);
    web.browse = { pack, items: r.items, next: r.next, from };
  } catch (err) {
    toast(t(err.message));
  }
  webDraw();
}

panel.addEventListener('submit', (e) => {
  if (!e.target.matches('[data-web-form]')) return;
  e.preventDefault();
  webSearch(e.target.q.value, { source: web.mode === 'results' ? web.source : 'all' });
});
panel.addEventListener('click', async (e) => {
  const link = e.target.closest('[data-web-ref]');
  if (link && panel.contains(link) && state.view.name === 'web') {
    e.preventDefault();
    return webOpen(link.dataset.webRef);
  }
  const b = e.target.closest('[data-web]');
  if (!b || !panel.contains(b)) return;
  const what = b.dataset.web;
  if (what === 'home') {
    webPush();
    web.mode = 'home';
    web.q = '';
    webDraw();
  }
  if (what === 'back') {
    const prev = web.stack.pop();
    if (prev) Object.assign(web, prev);
    else web.mode = 'home';
    webDraw();
  }
  if (what === 'source') return web.q ? webSearch(web.q, { source: b.dataset.source, push: false }) : null;
  if (what === 'source-go') {
    web.source = b.dataset.source;
    web.mode = 'results';
    web.results = [];
    webDraw();
    panel.querySelector('.lw-search input')?.focus();
  }
  if (what === 'more') return webSearch(web.q, { page: web.page + 1, push: false });
  if (what === 'browse') return webBrowse(b.dataset.pack || '');
  if (what === 'browse-next') return webBrowse(web.browse?.pack || '', web.browse?.next || 0);
  if (what === 'random') {
    try {
      const r = await api('/api/web/random');
      if (r.ref) webOpen(r.ref);
      else toast(t('web.noArticles'));
    } catch (err) {
      toast(t(err.message));
    }
  }
  if (what === 'bunker') openBunker();
  if (what === 'ask') askChatAboutPage(web.reading);
});

// "Ask the chat": the page goes to the chat, which reads it with its Local Web tool.
function askChatAboutPage(p) {
  if (!p) return;
  openChat();
  requestAnimationFrame(() => {
    const box = $('#chat-input');
    if (!box) return;
    box.value = t('web.askText', { title: p.title, ref: p.ref });
    box.dispatchEvent(new Event('input', { bubbles: true }));
    box.focus();
    box.setSelectionRange(box.value.length, box.value.length);
  });
}

// ---------- Local AIs: other local AI apps, scanned, added, given out ----------

let laiType = 'lmstudio'; // the kind picked in "Add a local AI"

function openLocalAis() {
  if (!features.local) return;
  const dlg = $('#modal');
  dlg.innerHTML = `
    <div class="dialog-body">
      <h2>🧩 ${esc(t('localais.title'))}</h2>
      <p class="hint" style="margin-top:6px">${esc(t('localais.intro'))}</p>
      <h3>${esc(t('localais.yours'))}</h3>
      <div id="lai-list" class="lai-list"><p class="empty">${esc(t('local.checking'))}</p></div>
      <div class="row" style="margin-top:8px"><span class="note" style="margin:0">${esc(t('localais.scanHint'))}</span><button type="button" data-lai="scan">🔍 ${esc(t('localais.scan'))}</button></div>
      <div id="lai-scan" class="lai-list" style="margin-top:6px"></div>
      <h3>${esc(t('localais.add'))}</h3>
      <div class="lai-types" role="group" aria-label="${esc(t('localais.add'))}">${LOCAL_TYPES.map((x) => `<button type="button" class="lai-type" data-lai-type="${x.id}"><span aria-hidden="true">${x.icon}</span><b>${esc(x.name || t('localais.custom'))}</b><small>${x.port ? `:${x.port}` : esc(t('localais.anyAddress'))}</small></button>`).join('')}</div>
      <form id="lai-form" class="box" style="margin-top:10px" autocomplete="off">
        <p class="note" id="lai-how" style="margin:0"></p>
        <div class="row" style="margin-top:6px">
          <div><label for="lai-name">${esc(t('localais.name'))}</label><input id="lai-name" name="name" maxlength="40" /></div>
          <div><label for="lai-url">${esc(t('localais.address'))}</label><input id="lai-url" name="url" spellcheck="false" placeholder="http://127.0.0.1:8080" /></div>
        </div>
        <label for="lai-key">${esc(t('localais.key'))}</label>
        <input id="lai-key" name="apiKey" type="password" autocomplete="off" placeholder="${esc(t('localais.keyHint'))}" />
        <div class="row" style="margin-top:10px"><span class="note" style="margin:0" id="lai-result" aria-live="polite"></span><button type="button" data-lai="test">${esc(t('conn.test'))}</button><button class="primary" type="submit">➕ ${esc(t('localais.addButton'))}</button></div>
      </form>
    </div>
    <div class="dialog-foot"><button type="button" value="close">${esc(t('settings.close'))}</button></div>`;
  dlg.onclose = null;
  dlg.onclick = (e) => localAiClick(e, dlg);
  $('#lai-form').addEventListener('submit', (e) => {
    e.preventDefault();
    addLocalAi();
  });
  pickLocalType(laiType);
  if (!dlg.open) dlg.showModal();
  loadLocalAis();
}

function pickLocalType(id) {
  laiType = id;
  const type = localType(id);
  for (const el of document.querySelectorAll('.lai-type')) el.classList.toggle('on', el.dataset.laiType === id);
  const form = $('#lai-form');
  if (!form) return;
  form.name.value = type.name;
  form.url.value = localTypeUrl(type);
  const how = $('#lai-how');
  how.innerHTML = `${type.icon} ${esc(t(`localtype.${type.id}.how`))}${type.site ? ` <a href="${esc(type.site)}" target="_blank" rel="noopener noreferrer">${esc(new URL(type.site).host)}</a>` : ''}`;
  $('#lai-result').textContent = '';
}

const laiStatus = (p) => (p.running ? (p.needsKey ? `🔑 ${t('localais.needsKey')}` : `✅ ${t(p.models.length === 1 ? 'localais.runningOne' : 'localais.running', { n: p.models.length })}`) : `⚠️ ${t('localais.down')}`);

// One local AI: its status and models, who uses it, and the "use it" row.
function localAiCard(ai, { main = false } = {}) {
  const type = localType(ai.type);
  const who = ai.users.length === state.agents.length ? t('localais.usedTeam') : ai.users.length ? ai.users.map((id) => agentById(id)?.name || id).join(', ') : t('localais.unused');
  const models = ai.models.slice(0, 8).map((m) => `<span class="chip">${esc(m)}</span>`).join('') + (ai.models.length > 8 ? `<span class="chip">+${ai.models.length - 8}</span>` : '');
  const ready = ai.running && !ai.needsKey && ai.models.length;
  return `<div class="lai-card${ai.running ? '' : ' down'}" data-lai-url="${esc(ai.url)}">
    <div class="lai-head"><span class="lai-icon" aria-hidden="true">${type.icon}</span>
      <div style="min-width:0"><b>${esc(ai.name || type.name || ai.url)}</b>${main ? ` <span class="badge gold">⭐ ${esc(t('localais.main'))}</span>` : ''}<small>${esc([type.name !== (ai.name || type.name) ? type.name : '', ai.url, ai.kind === 'ollama' ? t('localais.ollamaApi') : ai.kind ? t('localais.openaiApi') : ''].filter(Boolean).join(' · '))}</small></div>
      <span class="badge ${ready ? 'ok' : ai.running ? 'warn' : 'bad'}">${esc(laiStatus(ai))}</span></div>
    ${models ? `<div class="lai-models">${models}</div>` : ''}
    <p class="note" style="margin:6px 0 0">👥 ${esc(t('localais.usedBy', { who }))}</p>
    <div class="row lai-use" style="margin-top:8px;flex-wrap:wrap">
      ${ready ? `<select data-lai-who aria-label="${esc(t('localais.who'))}"><option value="">👥 ${esc(t('localais.theTeam'))}</option>${state.agents.map((a) => `<option value="${a.id}">${esc(a.emoji)} ${esc(a.name)}</option>`).join('')}</select>
      <select data-lai-model aria-label="${esc(t('model.label'))}">${ai.models.map((m) => `<option value="${esc(m)}">${esc(m)}</option>`).join('')}</select>
      <button type="button" class="primary" data-lai="use">${esc(t('localais.use'))}</button>` : `<span class="note" style="margin:0">${esc(t(ai.running ? (ai.needsKey ? 'localais.addKey' : 'localais.noModels') : 'localais.startIt', { name: type.name || ai.name }))}</span>`}
      <button type="button" data-lai="refresh" title="${esc(t('conn.test'))}">↻</button>
      ${main ? '' : `<button type="button" class="danger" data-lai="remove" data-lai-id="${esc(ai.id)}">🗑</button>`}
    </div>
  </div>`;
}

async function loadLocalAis() {
  const box = $('#lai-list');
  if (!box) return;
  try {
    const view = await api('/api/local/ais');
    if (!$('#lai-list')) return;
    box.innerHTML = localAiCard(view.main, { main: true }) + view.list.map((ai) => localAiCard(ai)).join('');
  } catch (err) {
    box.innerHTML = `<p class="setup-error">${esc(t(err.message))}</p>`;
  }
}

async function addLocalAi() {
  const form = $('#lai-form');
  const out = $('#lai-result');
  out.textContent = t('conn.testing');
  try {
    await api('/api/local/ais', { method: 'POST', body: { type: laiType, name: form.name.value, url: form.url.value, apiKey: form.apiKey.value } });
    out.textContent = `✅ ${t('localais.added')}`;
    form.apiKey.value = '';
    play('assign');
    await loadLocalAis();
    $('#lai-scan').innerHTML = '';
  } catch (err) {
    out.textContent = `⚠️ ${t(err.message)}`;
  }
}

// What the deep search found: the local AIs running on this PC (on any
// port), the apps installed but not running, and the model files on disk.
function finderHtml(f) {
  const gb = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`);
  const running = f.running.map((r) => {
    const type = localType(r.type);
    const label = r.name || type.name || t('localais.custom');
    const what = [r.url, r.process, r.kind === 'ollama' ? t('localais.ollamaApi') : t('localais.openaiApi')].filter(Boolean).join(' · ');
    const models = r.needsKey ? `🔑 ${t('localais.needsKey')}` : t(r.models.length === 1 ? 'finder.modelsOne' : 'finder.models', { n: r.models.length });
    const action = r.known
      ? `<span class="badge ok">✓ ${esc(t('finder.known'))}</span>`
      : `<button type="button" data-lai="${r.needsKey ? 'key-found' : 'add-found'}" data-url="${esc(r.url)}" data-type="${esc(r.type)}">${r.needsKey ? `🔑 ${esc(t('localais.addWithKey'))}` : `➕ ${esc(t('localais.addButton'))}`}</button>`;
    return `<div class="lai-found"><span>${type.icon} <b>${esc(label)}</b> <small>${esc(what)}</small><br><small>${esc(models)}${r.models.length ? `: ${esc(r.models.slice(0, 4).join(', '))}${r.models.length > 4 ? '…' : ''}` : ''}</small></span>${action}</div>`;
  });
  const stopped = f.installed.filter((x) => !x.running).map((x) => {
    const type = localType(x.type);
    return `<div class="lai-found"><span>${type.icon} <b>${esc(type.name)}</b> <small>${esc(t('finder.notRunning'))}</small><br><small class="lai-path">${esc(x.path)}</small>${x.canStart ? '' : `<br><small>${esc(t(`localtype.${x.type}.how`))}</small>`}</span>${x.canStart ? `<button type="button" data-lai="start-app" data-type="${esc(x.type)}">▶ ${esc(t('finder.start'))}</button>` : ''}</div>`;
  });
  const files = f.files.map((x) => `<li>${localType(x.type).icon} ${esc(t(x.type === 'ollama' ? 'finder.ollamaFiles' : 'finder.files', { name: x.name, n: x.count, size: gb(x.bytes) }))} <small class="lai-path">${esc(x.dir)}</small></li>`);
  return `<p class="note" style="margin:0 0 6px">${esc(t('finder.done', { n: f.running.length, s: (f.ms / 1000).toFixed(1) }))}</p>
    ${running.length ? `<h4>${esc(t('finder.running'))}</h4>${running.join('')}` : `<p class="note" style="margin:0">${esc(t('localais.noneFound'))}</p>`}
    ${stopped.length ? `<h4>${esc(t('finder.installed'))}</h4>${stopped.join('')}` : ''}
    ${files.length ? `<h4>${esc(t('finder.onDisk'))}</h4><ul class="finder-files">${files.join('')}</ul>` : ''}`;
}

async function localAiClick(e, dlg) {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.value === 'close') return dlg.close();
  if (b.dataset.laiType) return pickLocalType(b.dataset.laiType);
  const action = b.dataset.lai;
  const card = b.closest('[data-lai-url]');
  try {
    if (action === 'test') {
      const form = $('#lai-form');
      $('#lai-result').textContent = t('conn.testing');
      const p = await api('/api/local/probe', { method: 'POST', body: { url: form.url.value, apiKey: form.apiKey.value } });
      $('#lai-result').textContent = `${laiStatus(p)}${p.models.length ? `: ${p.models.slice(0, 5).join(', ')}` : ''}`;
    }
    if (action === 'scan') {
      const box = $('#lai-scan');
      box.innerHTML = `<p class="empty">🔍 ${esc(t('finder.searching'))}</p>`;
      b.disabled = true;
      const found = await api('/api/local/find');
      b.disabled = false;
      box.innerHTML = finderHtml(found);
    }
    if (action === 'start-app') {
      b.disabled = true;
      b.textContent = t('finder.starting');
      const r = await api('/api/local/startapp', { method: 'POST', body: { type: b.dataset.type } });
      toast(t(r.started ? 'finder.started' : 'finder.notStarted', { name: localType(b.dataset.type).name }));
      if (r.started) $('#lai-scan').innerHTML = finderHtml(await api('/api/local/find'));
      else b.disabled = false;
    }
    if (action === 'add-found') {
      await api('/api/local/ais', { method: 'POST', body: { type: b.dataset.type, url: b.dataset.url, name: b.dataset.type === 'custom' ? '' : localType(b.dataset.type).name } });
      b.closest('.lai-found')?.remove();
      toast(t('localais.added'));
      await loadLocalAis();
    }
    if (action === 'key-found') {
      // it wants a key: fill in the form and ask for it
      pickLocalType(b.dataset.type);
      $('#lai-form').url.value = b.dataset.url;
      $('#lai-key').focus();
      $('#lai-result').textContent = `🔑 ${t('localais.needsKey')}`;
    }
    if (action === 'refresh') await loadLocalAis();
    if (action === 'remove') {
      if (!armed(`lai-${b.dataset.laiId}`, b)) return;
      await api(`/api/local/ais/${b.dataset.laiId}`, { method: 'DELETE' });
      toast(t('localais.removed'));
      await loadLocalAis();
    }
    if (action === 'use' && card) {
      const who = card.querySelector('[data-lai-who]').value;
      const model = card.querySelector('[data-lai-model]').value;
      b.disabled = true;
      await api('/api/local/use', { method: 'POST', body: { url: card.dataset.laiUrl, model, ...(who ? { agentId: who } : {}) } });
      toast(t(who ? 'localais.usedOne' : 'localais.usedAll', { name: agentById(who)?.name || '', model }), { gold: !who });
      play('level');
      await loadLocalAis();
    }
  } catch (err) {
    toast(`⚠️ ${t(err.message)}${err.detail ? ` (${err.detail})` : ''}`);
    b.disabled = false;
  }
}

// ---------- the one-click upgrade of the local AI ----------

const UPGRADE_STEPS = [['internet', '🌐'], ['ollama', '🖥️'], ['models', '🧠'], ['stronger', '⬆️'], ['study', '🎓']];
const STEP_STATE = { waiting: '⏳', running: '🔄', done: '✅', skipped: '⏭️', failed: '⚠️' };
let upgradeListener = null;

async function openUpgrade() {
  if (!features.upgrade) return;
  const dlg = $('#modal');
  dlg.innerHTML = `
    <div class="dialog-body">
      <div class="row head-row"><h2>⚡ ${esc(t('upgrade.title'))}</h2>${debugBtn('upgrade')}</div>
      <p class="hint" style="margin-top:6px">${esc(t('upgrade.intro'))}</p>
      <div id="upgrade-body"><p class="empty">${esc(t('local.checking'))}</p></div>
    </div>
    <div class="dialog-foot" id="upgrade-foot"><button type="button" value="close">${esc(t('settings.close'))}</button></div>`;
  // the close event comes a moment later: reopened by then, it's still open
  dlg.onclose = () => {
    if (!dlg.open) upgradeListener = null;
  };
  dlg.onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.value === 'close') dlg.close();
    if (b.value === 'run') runUpgrade();
    if (b.value === 'local-setup') {
      dlg.close();
      openSetup('local');
    }
    if (b.value === 'again') loadUpgrade();
    if (b.value === 'results') {
      dlg.close();
      openResults();
    }
  };
  upgradeListener = (data) => {
    if (data.steps) renderUpgradeRun(data.steps, false);
    if (data.done) renderUpgradeRun(data.summary, true, data.at);
  };
  if (!dlg.open) dlg.showModal();
  await loadUpgrade();
}

async function loadUpgrade() {
  const box = $('#upgrade-body');
  let plan;
  try {
    plan = await api('/api/upgrade');
  } catch (err) {
    if (box) box.innerHTML = `<p class="setup-error">${esc(t(err.message))}</p>`;
    return;
  }
  if (!box || !$('#modal').open) return;
  if (plan.running) return renderUpgradeRun(plan.steps, false);
  const o = plan.options || {};
  const line = (id) => {
    const p = plan;
    if (id === 'internet') return t(p.offline ? 'upgrade.plan.internetOffline' : 'upgrade.plan.internetOn') + (p.local && !p.webBoost ? ` ${t('upgrade.plan.boost')}` : '');
    if (id === 'ollama') {
      if (p.ollama.other) return t('upgrade.ollama.other');
      if (!p.ollama.installed) return t(p.ollama.canUpdate ? 'upgrade.plan.ollamaInstall' : 'upgrade.ollama.install');
      if (p.ollama.updatable) return t(p.ollama.canUpdate ? 'upgrade.plan.ollamaUpdate' : 'upgrade.ollama.manual', { version: p.ollama.version, latest: p.ollama.latest });
      return t(p.ollama.version ? 'upgrade.plan.ollamaCheck' : 'upgrade.plan.ollamaStart', { version: p.ollama.version });
    }
    if (id === 'models') return p.models.length ? t('upgrade.plan.models', { models: p.models.map((m) => t(m.agents === 1 ? 'upgrade.plan.modelUseOne' : 'upgrade.plan.modelUse', { model: m.id, n: m.agents })).join(', ') }) : t('upgrade.noLocal');
    if (id === 'stronger') {
      if (!p.local) return t('upgrade.noLocal');
      if (!p.stronger) return t('upgrade.stronger.best', { model: p.main, ram: Math.round(p.ramGB) });
      return t(p.stronger.toolsMissing ? 'upgrade.plan.noTools' : 'upgrade.plan.stronger', { from: p.stronger.from, to: p.stronger.to, size: p.stronger.size, ram: Math.round(p.ramGB) });
    }
    if (!p.local) return t('upgrade.noLocal');
    return p.study ? t(p.study === 1 ? 'upgrade.plan.studyOne' : 'upgrade.plan.study', { n: p.study }) : t('upgrade.study.nothing');
  };
  const last = plan.last ? `<details class="more" style="margin-top:12px"><summary>${esc(t('upgrade.last', { time: relTime(plan.last.at) }))}</summary>${upgradeList(plan.last.summary)}</details>` : '';
  box.innerHTML = `
    ${plan.local ? '' : `<div class="box row" style="margin:10px 0"><span class="note" style="margin:0">🖥️ ${esc(t('upgrade.noLocalBox'))}</span><button type="button" value="local-setup">${esc(t('local.setup'))}</button></div>`}
    <div class="upgrade-plan">
      ${UPGRADE_STEPS.map(([id, icon]) => `<label class="ability upgrade-step"><input type="checkbox" name="up-${id}" ${o[id] !== false ? 'checked' : ''} /><span><b>${icon} ${esc(t(`upgrade.step.${id}`))}</b><small>${esc(line(id))}</small></span></label>`).join('')}
    </div>
    <label class="ability" style="margin-top:10px"><input type="checkbox" id="up-auto" ${plan.auto ? 'checked' : ''} /><span>📅 ${esc(t('upgrade.auto'))}<small>${esc(t('upgrade.autoHint'))}</small></span></label>
    <p class="note">${esc(t('upgrade.note'))}</p>
    ${last}`;
  $('#upgrade-foot').innerHTML = `<button type="button" value="close">${esc(t('settings.close'))}</button><button type="button" class="primary big" value="run">⚡ ${esc(t('upgrade.run'))}</button>`;
}

function upgradeList(steps) {
  return `<ul class="upgrade-run">${(steps || []).map((s) => {
    const icon = UPGRADE_STEPS.find(([id]) => id === s.id)?.[1] || '•';
    const pct = s.progress?.total ? Math.round((s.progress.completed / s.progress.total) * 100) : null;
    return `<li class="${esc(s.state)}"><span class="st" aria-hidden="true">${STEP_STATE[s.state] || '•'}</span>
      <div><b>${icon} ${esc(t(`upgrade.step.${s.id}`))}</b><span>${esc(t(s.text || (s.state === 'waiting' ? 'upgrade.waiting' : `upgrade.${s.id}.running`), s.vars || {}))}</span>
        ${pct !== null ? `<div class="pull"><div class="meter"><span style="width:${pct}%"></span></div><small>${esc(`${gb(s.progress.completed)} / ${gb(s.progress.total)} · ${pct}%`)}</small></div>` : ''}
        ${s.detail ? `<small class="detail">${esc(t(s.detail))}</small>` : ''}</div></li>`;
  }).join('')}</ul>`;
}

function renderUpgradeRun(steps, done, at = Date.now()) {
  const box = $('#upgrade-body');
  if (!box) return;
  const studying = done && steps.some((s) => s.id === 'study' && s.state === 'done' && s.vars?.n);
  box.innerHTML = `${upgradeList(steps)}${done ? `<p class="hint" style="margin-top:12px">✅ ${esc(t('upgrade.finished', { time: clockTime(at) }))}</p>` : `<p class="hint" style="margin-top:12px">${esc(t('upgrade.working'))}</p>`}`;
  $('#upgrade-foot').innerHTML = done
    ? `${studying ? `<button type="button" value="results">📬 ${esc(t('results.title'))}</button>` : ''}<button type="button" value="again">${esc(t('upgrade.back'))}</button><button type="button" class="primary" value="close">${esc(t('setup.done.button'))}</button>`
    : `<button type="button" value="close">${esc(t('upgrade.hide'))}</button>`;
}

async function runUpgrade() {
  const options = Object.fromEntries(UPGRADE_STEPS.map(([id]) => [id, Boolean($(`#upgrade-body [name="up-${id}"]`)?.checked)]));
  if (!Object.values(options).some(Boolean)) return toast(t('upgrade.pickOne'));
  try {
    await api('/api/upgrade', { method: 'POST', body: { options, auto: Boolean($('#up-auto')?.checked), run: true } });
    renderUpgradeRun(UPGRADE_STEPS.map(([id]) => ({ id, state: options[id] ? 'waiting' : 'skipped', text: options[id] ? '' : 'upgrade.off' })), false);
    play('assign');
  } catch (err) {
    toast(t(err.message));
  }
}

// ---------- iPad / other devices ----------

async function openIpadDialog() {
  if (!features.ipad) return;
  const dlg = $('#ipad');
  let info = { lan: false };
  try {
    info = await api('/api/connect');
  } catch (err) {
    toast(t(err.message));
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
    if (info.here) body += `<div class="box row" style="margin-top:14px"><span class="note" style="margin:0">${esc(t('ipad.closeLanHint'))}</span><button type="button" data-ipad-lan="off">${esc(t('ipad.closeLan'))}</button></div>`;
  } else {
    body = `
      <p class="hint">${esc(t('ipad.localOnly'))}</p>
      <div class="box row"><span class="note" style="margin:0">${esc(t('ipad.openLanHint'))}</span><button type="button" class="primary" data-ipad-lan="on">${esc(t('ipad.openLan'))}</button></div>
      ${homeScreen}`;
  }
  dlg.innerHTML = `
    <div class="dialog-body"><h2>📱 ${esc(t('ipad.title'))}</h2>${body}</div>
    <div class="dialog-foot"><button class="primary" value="close" autofocus>${esc(t('settings.close'))}</button></div>`;
  dlg.querySelector('button[value=close]').addEventListener('click', () => dlg.close());
  dlg.querySelector('[data-ipad-lan]')?.addEventListener('click', (e) => {
    dlg.close();
    restartAgentHq({ lan: e.currentTarget.dataset.ipadLan === 'on' });
  });
  dlg.showModal();
}

// ---------- stopping and starting again (from this PC only) ----------

// The Windows program's window: Agent HQ in the browser too (desktop/main.js hears this address).
function openInBrowser() {
  window.open('agenthq://browser');
}

// A screen over everything while Agent HQ is stopped or starting again.
function halt(kind) {
  let el = $('#halt');
  if (!el) {
    el = document.createElement('div');
    el.id = 'halt';
    el.setAttribute('role', 'alertdialog');
    el.setAttribute('aria-live', 'assertive');
    document.body.append(el);
  }
  el.innerHTML = `<div class="halt-box"><div class="halt-crest" aria-hidden="true"><img class="logo" src="/icons/logo.svg" alt="" /></div><h2>${esc(t(`halt.${kind}.title`))}</h2><p>${esc(t(kind === 'stopped' && inWindow ? 'halt.stopped.textWindow' : `halt.${kind}.text`))}</p></div>`;
}

async function stopAgentHq() {
  try {
    await api('/api/quit', { method: 'POST', body: {} });
  } catch (err) {
    return toast(t(err.message));
  }
  state.stopped = true;
  halt('stopped');
}

// Starts again open to the Wi-Fi (iPad mode) or only to this PC; the page
// opens again by itself once it answers.
async function restartAgentHq({ lan }) {
  try {
    await api('/api/restart', { method: 'POST', body: { lan } });
  } catch (err) {
    return toast(t(err.message));
  }
  halt('restarting');
  const began = Date.now();
  await new Promise((r) => setTimeout(r, 1500));
  while (Date.now() - began < 90_000) {
    try {
      const c = await api('/api/connect');
      if (c.lan === lan) return location.reload();
    } catch {
      // (not up yet)
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  halt('stopped');
}

// ---------- bottom sheet (iPad portrait, phones) ----------

function setSheet(mode) {
  document.body.dataset.sheet = mode;
}

// After sending something on a phone or iPad, the keyboard goes away and the
// panel shrinks back, so the map shows the agent getting to work.
function doneTyping() {
  if (!SHEET_QUERY.matches) return;
  document.activeElement?.blur();
  if (document.body.dataset.sheet === 'expanded') setSheet('normal');
}
$('#sheet-handle').addEventListener('click', () => {
  setSheet(document.body.dataset.sheet === 'normal' ? 'collapsed' : 'normal');
});
// Give the on-screen keyboard room: typing a task expands the sheet. A tick
// box, a choice or a slider brings up no keyboard, so the sheet stays (and
// the rail stays in reach).
const NO_KEYBOARD = new Set(['checkbox', 'radio', 'range', 'color', 'file', 'button', 'submit', 'reset', 'image']);
panel.addEventListener('focusin', (e) => {
  const typing = e.target.matches('textarea') || (e.target.matches('input') && !NO_KEYBOARD.has(e.target.type));
  if (SHEET_QUERY.matches && typing) setSheet('expanded');
});
panel.addEventListener('focusout', (e) => {
  if (SHEET_QUERY.matches && !panel.contains(e.relatedTarget) && document.body.dataset.sheet === 'expanded') setSheet('normal');
});
// Stop Safari from zooming the whole page on pinch (the map handles pinch itself).
for (const type of ['gesturestart', 'gesturechange']) document.addEventListener(type, (e) => e.preventDefault());
// Browsers start sound only after a tap; pick the ambience up on the first one.
document.addEventListener('pointerdown', resumeIfOn, { once: true });

// ---------- rendering & live updates ----------

// Re-rendering the panel must not throw away what the user was typing.
// What the user typed or picked in the panel, and the hand-off steps they
// added, so re-rendering a view (a live update, a save) keeps them, and each
// view gets its own draft back when the user returns to it.
function captureInputs() {
  const saved = { text: new Map(), picks: new Map(), checks: new Map(), chains: new Map(), open: new Set(), focused: null };
  for (const el of panel.querySelectorAll('textarea[id], input[id]:not([type=file]):not([type=checkbox]):not([type=radio])')) if (el.value) saved.text.set(el.id, el.value);
  for (const el of panel.querySelectorAll('select[id]')) saved.picks.set(el.id, el.value);
  for (const el of panel.querySelectorAll('input[type=checkbox][id]')) saved.checks.set(el.id, el.checked);
  for (const box of panel.querySelectorAll('form[id] [data-chain]')) {
    const steps = [...box.querySelectorAll('.chain-step')].map((row) => [row.querySelector('[name=chainAgent]').value, row.querySelector('[name=chainPrompt]').value]);
    if (steps.length) saved.chains.set(box.closest('form').id, steps);
  }
  for (const d of panel.querySelectorAll('details[open][id]')) saved.open.add(d.id);
  if (document.activeElement?.id && panel.contains(document.activeElement)) saved.focused = document.activeElement.id;
  return saved;
}

function restoreInputs(saved, { focus = true } = {}) {
  const here = (id) => {
    const el = document.getElementById(id);
    return el && panel.contains(el) ? el : null;
  };
  // restored choices fire "change", so whatever depends on them follows
  const changed = (el) => el.dispatchEvent(new Event('change', { bubbles: true }));
  for (const [id, value] of saved.text) {
    const el = here(id);
    if (el && el.value !== value) el.value = value;
  }
  for (const [id, value] of saved.picks) {
    const el = here(id);
    if (el && el.value !== value && [...el.options].some((o) => o.value === value)) {
      el.value = value;
      changed(el);
    }
  }
  for (const [id, on] of saved.checks) {
    const el = here(id);
    if (el && el.checked !== on) {
      el.checked = on;
      changed(el);
    }
  }
  for (const [formId, steps] of saved.chains) {
    const box = here(formId)?.querySelector('[data-chain]');
    if (box && !box.children.length) box.innerHTML = steps.map(([agentId, prompt]) => chainRow(agentId, prompt)).join('');
  }
  for (const id of saved.open) here(id)?.setAttribute('open', '');
  if (focus && saved.focused) here(saved.focused)?.focus({ preventScroll: true });
}

// Opening another view starts it at the top, with its own draft (if any).
let shownView = '';
const viewDrafts = new Map();
// ---------- the Server page: Agent HQ as a server for other devices ----------
//
// How the server is doing (live charts), how other devices reach it (the
// network, HTTPS, Tailscale, a service), who may come in (people, sessions,
// the devices open now), the API keys and the model gateway, security
// (allowed addresses, lockouts, the audit log) and the logs.

const SRV_TABS = ['overview', 'access', 'power', 'people', 'keys', 'gateway', 'security', 'logs'];
state.srv = { denied: false, error: '', tab: 'overview', range: '1h', overview: null, metrics: null, users: null, keys: null, sessions: null, devices: null, lockouts: null, audit: null, auditQ: '', gateway: null, logs: null, logFile: 'app', logAuto: true, logFilter: '', newKey: null, twoStep: null, me: null, busy: new Set(), confirm: '' };
let srvTimer = null;

// ---------- 🧭 Chrome and accounts (browser.js, accounts.js) ----------

// The rail shows how many tabs the AI uses in the browser now.
function tabsCount(n) {
  const el = $('#count-tabs');
  if (!el) return;
  el.hidden = !n;
  el.textContent = n ? String(n) : '';
}
//
// The user's Chrome for the team, the Chat and Claude Code: how Agent HQ
// connects to it, what an AI may do there, the tabs in use (with a picture
// of each), the internet accounts signed in there and the API keys, and who
// does the work: the local AI or Claude. Live: the 'browser' and 'accounts'
// events (only on this PC's pages).

const acc = { tab: 'chrome', browser: null, accounts: null, filter: '', shots: new Map(), shotAt: new Map(), loading: false, saving: false };
const ACC_TABS = [['chrome', '🧭'], ['sites', '🔑'], ['keys', '🗝️'], ['brain', '🧠']];
const ACC_GROUPS = ['google', 'social', 'work', 'shop', 'media', 'ai', 'money', 'custom'];

function openAccounts(tab) {
  if (!features.accounts) return;
  if (typeof tab === 'string' && ACC_TABS.some(([k]) => k === tab)) acc.tab = tab;
  openView('accounts');
  loadAccounts();
}

async function loadAccounts() {
  if (acc.loading) return;
  acc.loading = true;
  try {
    const [b, a] = await Promise.all([api('/api/browser'), api('/api/accounts')]);
    acc.browser = b;
    acc.accounts = a;
  } catch (err) {
    toast(t(err.message));
  } finally {
    acc.loading = false;
  }
  if (state.view.name === 'accounts') renderPanel();
}

function renderAccounts() {
  const head = viewHead('🧭', t('acc.title'), t('acc.hint'));
  if (!acc.browser || !acc.accounts) {
    panel.innerHTML = `${head}<p class="empty">${esc(t('local.checking'))}</p>`;
    if (!acc.loading) loadAccounts();
    return;
  }
  const here = acc.browser.here !== false;
  const body = { chrome: accChromeHtml, sites: accSitesHtml, keys: accKeysHtml, brain: accBrainHtml }[acc.tab] || accChromeHtml;
  panel.innerHTML = `${head}
    <div class="tabs acc-tabs" role="tablist">${ACC_TABS.map(([k, icon]) => `<button role="tab" data-acc-tab="${k}" aria-selected="${acc.tab === k}" class="${acc.tab === k ? 'active' : ''}">${icon} ${esc(t(`acc.tab.${k}`))}</button>`).join('')}</div>
    ${here ? '' : `<p class="note">🔒 ${esc(t('acc.onlyHere'))}</p>`}
    <div class="acc-body">${body(here)}</div>`;
  if (acc.tab === 'chrome') accLoadShots();
}

// ----- the Chrome tab: the connection, a task for the browser, the tabs, the settings -----

function accChromeHtml(here) {
  const b = acc.browser;
  const s = b.settings;
  const name = b.using?.name || (b.using?.attach ? t('acc.yourChrome') : '') || b.found[0]?.name || 'Chrome';
  const status = b.connected
    ? `✅ ${esc(t('acc.connected', { name }))}${b.version ? ` <small>${esc(b.version.replace('/', ' '))}</small>` : ''}${b.headless ? ` <span class="badge">${esc(t('acc.hidden'))}</span>` : ''}`
    : b.connecting
      ? `⏳ ${esc(t('acc.connecting'))}`
      : !b.found.length && s.mode === 'own'
        ? `⚠️ ${esc(t('acc.notFound'))}`
        : `○ ${esc(t('acc.off', { name }))}`;
  const tabs = b.tabs || [];
  return `
    <div class="box acc-status${b.connected ? ' on' : ''}">
      <div class="acc-status-line">${status}</div>
      ${b.error ? `<p class="note acc-bad">⚠️ ${esc(t(b.error))}${b.detail ? `<br /><small>${esc(b.detail)}</small>` : ''}</p>` : ''}
      ${!b.found.length && s.mode === 'own' ? `<p class="note">${esc(t('acc.install'))} <a href="https://www.google.com/chrome/" target="_blank" rel="noopener noreferrer">google.com/chrome</a></p>` : ''}
      <div class="row acc-actions"><span></span>
        ${b.connected
          ? `<button type="button" data-acc="front" ${b.headless ? 'disabled' : ''}>🪟 ${esc(t('acc.front'))}</button><button type="button" data-acc="stop">⏹ ${esc(t(b.launched ? 'acc.stop' : 'acc.detach'))}</button>`
          : `<button type="button" class="primary" data-acc="start" ${here && (b.found.length || s.mode === 'attach') ? '' : 'disabled'}>▶ ${esc(t(s.mode === 'attach' ? 'acc.connect' : 'acc.start'))}</button>`}
      </div>
    </div>
    ${accTaskBox(here)}
    <h3>${esc(t('acc.tabsTitle'))}</h3>
    <p class="note" style="margin-top:0">${esc(t('acc.tabsHint'))}</p>
    ${tabs.length ? `<div class="acc-tablist">${tabs.map(accTabCard).join('')}</div>` : `<p class="empty">${esc(t('acc.noTabs'))}</p>`}
    <form class="box acc-settings" data-acc-form="browser">
      <h3 style="margin-top:0">${esc(t('acc.how'))}</h3>
      <fieldset class="choices">
        ${['own', 'attach'].map((m) => `<label class="choice"><input type="radio" name="mode" value="${m}" ${s.mode === m ? 'checked' : ''} /><span><strong>${esc(t(`acc.mode.${m}`))}</strong><small>${esc(t(`acc.mode.${m}.note`))}</small></span></label>`).join('')}
      </fieldset>
      <div data-acc-show="attach" ${s.mode === 'attach' ? '' : 'hidden'}>
        <label for="acc-address">${esc(t('acc.address'))}</label>
        <input id="acc-address" name="address" value="${esc(s.address)}" placeholder="${esc(t('acc.addressAuto'))}" spellcheck="false" />
        <p class="note">${esc(t('acc.addressHint'))}</p>
      </div>
      <div data-acc-show="own" ${s.mode === 'own' ? '' : 'hidden'}>
        <label for="acc-kind">${esc(t('acc.which'))}</label>
        <select id="acc-kind" name="kind">
          <option value="auto" ${s.kind === 'auto' ? 'selected' : ''}>${esc(t('acc.kind.auto', { name: b.found[0]?.name || 'Chrome' }))}</option>
          ${b.found.map((f) => `<option value="${esc(f.kind)}" ${s.kind === f.kind ? 'selected' : ''}>${esc(f.name)}</option>`).join('')}
          <option value="path" ${s.kind === 'path' ? 'selected' : ''}>${esc(t('acc.kind.path'))}</option>
        </select>
        <div data-acc-path ${s.kind === 'path' ? '' : 'hidden'}><input name="path" value="${esc(s.path)}" placeholder="C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" spellcheck="false" aria-label="${esc(t('acc.kind.path'))}" /></div>
        <label class="ability"><input type="checkbox" name="visible" ${s.visible && b.canShow ? 'checked' : ''} ${b.canShow ? '' : 'disabled'} /><span>🪟 ${esc(t('acc.visible'))}<small>${esc(t(b.canShow ? 'acc.visibleHint' : 'acc.noScreen'))}</small></span></label>
        <p class="note">📁 ${esc(t('acc.profile'))}<br /><code class="acc-path">${esc(b.profile)}</code></p>
      </div>
      <h3>${esc(t('acc.policy'))}</h3>
      <fieldset class="choices">
        ${['ask', 'read', 'free'].map((p) => `<label class="choice"><input type="radio" name="policy" value="${p}" ${s.policy === p ? 'checked' : ''} /><span><strong>${esc(t(`acc.policy.${p}`))}</strong><small>${esc(t(`acc.policy.${p}.note`))}</small></span></label>`).join('')}
      </fieldset>
      <p class="note">🔒 ${esc(t('acc.never'))}</p>
      <label class="ability"><input type="checkbox" name="allowLocal" ${s.allowLocal ? 'checked' : ''} /><span>🏠 ${esc(t('acc.allowLocal'))}<small>${esc(t('acc.allowLocalHint'))}</small></span></label>
      <label class="ability"><input type="checkbox" name="keepTabs" ${s.keepTabs ? 'checked' : ''} /><span>📑 ${esc(t('acc.keepTabs'))}<small>${esc(t('acc.keepTabsHint'))}</small></span></label>
      <div class="row"><span></span><button type="submit" class="primary" ${here ? '' : 'disabled'}>${esc(t('settings.save'))}</button></div>
    </form>`;
}

// A task for the browser: which agent, and who does it (the local AI or Claude).
function accTaskBox(here) {
  const worker = acc.browser.settings.worker || 'auto';
  const c = acc.browser.claude || state.claude || {};
  return `<form class="box acc-task" data-acc-form="task">
    <label for="acc-task-text" style="margin-top:0">🧭 ${esc(t('acc.task'))}</label>
    <textarea id="acc-task-text" name="prompt" rows="3" required placeholder="${esc(t('acc.taskPlaceholder'))}"></textarea>
    <div class="acc-task-row">
      <label><span>${esc(t('acc.taskWho'))}</span><select name="agent">${state.agents.map((a) => `<option value="${a.id}" ${a.id === 'hermes' ? 'selected' : ''}>${esc(a.emoji)} ${esc(a.name)}</option>`).join('')}</select></label>
      <label><span>${esc(t('acc.taskBrain'))}</span><select name="brain">
        <option value="" ${worker === 'auto' ? 'selected' : ''}>🤖 ${esc(t('brain.choice.auto'))}</option>
        <option value="local" ${worker === 'local' ? 'selected' : ''}>🏠 ${esc(t('brain.choice.local'))}</option>
        <option value="claude" ${worker === 'claude' ? 'selected' : ''} ${c.keySet ? '' : 'disabled'}>✳️ ${esc(t(c.keySet ? 'brain.choice.claude' : 'brain.choice.claudeNoKey'))}</option>
        <option value="gemini" ${worker === 'gemini' ? 'selected' : ''} ${(acc.browser.gemini || state.gemini || {}).keySet ? '' : 'disabled'}>✦ ${esc(t((acc.browser.gemini || state.gemini || {}).keySet ? 'brain.choice.gemini' : 'brain.choice.geminiNoKey'))}</option>
      </select></label>
      <button type="submit" class="primary" ${here ? '' : 'disabled'}>${esc(t('agent.assign'))}</button>
    </div>
  </form>`;
}

function accTabCard(x) {
  const shot = acc.shots.get(x.owner);
  const kind = x.owner.startsWith('task:') ? '🤖' : x.owner.startsWith('chat:') ? '💬' : x.owner.startsWith('login:') ? '🔑' : '🧭';
  const url = x.url && x.url !== 'about:blank' ? x.url : '';
  return `<div class="acc-tabcard${x.busy ? ' busy' : ''}">
    <button type="button" class="acc-shot" data-acc="shot" data-owner="${esc(x.owner)}" title="${esc(t('acc.look'))}" aria-label="${esc(t('acc.look'))}">${shot ? `<img src="${shot}" alt="" />` : '<span aria-hidden="true">👁</span>'}</button>
    <div class="acc-tabinfo"><b>${kind} ${esc(x.label)}</b><small>${esc(x.title || url || t('acc.blank'))}</small>${url ? `<small class="acc-url">${esc(url)}</small>` : ''}${x.busy ? `<small class="acc-busy">⏳ ${esc(t('acc.working'))}</small>` : ''}</div>
    <div class="acc-tabbtns">
      <button type="button" class="ghost small" data-acc="front" data-owner="${esc(x.owner)}" title="${esc(t('acc.front'))}" aria-label="${esc(t('acc.front'))}" ${acc.browser.headless ? 'disabled' : ''}>🪟</button>
      <button type="button" class="ghost small" data-acc="close-tab" data-owner="${esc(x.owner)}" title="${esc(t('acc.closeTab'))}" aria-label="${esc(t('acc.closeTab'))}">✕</button>
    </div>
  </div>`;
}

// A picture of each tab (taken again when it changed, at most every 8 seconds).
async function accLoadShots(force = '') {
  const b = acc.browser;
  if (!b?.connected || b.here === false) return;
  for (const x of (b.tabs || []).slice(0, 8)) {
    const key = `${x.url}|${x.used}`;
    const was = acc.shotAt.get(x.owner);
    if (force !== x.owner && was && (was.key === key || Date.now() - was.at < 8000)) continue;
    acc.shotAt.set(x.owner, { key, at: Date.now() });
    try {
      const url = await apiBlob(`/api/browser/tabs/${encodeURIComponent(x.owner)}/shot`);
      const old = acc.shots.get(x.owner);
      if (old) URL.revokeObjectURL(old);
      acc.shots.set(x.owner, url);
      const btn = panel.querySelector(`.acc-shot[data-owner="${CSS.escape(x.owner)}"]`);
      if (btn) btn.innerHTML = `<img src="${url}" alt="" />`;
    } catch {
      // (the tab closed meanwhile)
    }
  }
}

// ----- the accounts: signed in, in Agent HQ's Chrome -----

function accSitesHtml(here) {
  const v = acc.accounts;
  const f = acc.filter.trim().toLocaleLowerCase();
  const sites = v.sites.filter((x) => !f || x.name.toLocaleLowerCase().includes(f) || (x.covers || '').toLocaleLowerCase().includes(f));
  const on = v.sites.filter((x) => x.on || x.manual).length;
  const off = !acc.browser.connected;
  const groups = ACC_GROUPS.map((g) => [g, sites.filter((x) => x.group === g)]).filter(([, list]) => list.length);
  return `
    <p class="hint" style="margin-top:6px">${esc(t('acc.sitesHint'))}</p>
    <div class="row acc-sitebar">
      <input type="search" data-acc-filter value="${esc(acc.filter)}" placeholder="${esc(t('acc.filter'))}" aria-label="${esc(t('acc.filter'))}" />
      <button type="button" data-acc="check" ${here ? '' : 'disabled'}>🔄 ${esc(t('acc.check'))}</button>
    </div>
    <p class="note">${esc(t('acc.signedIn', { n: on }))}${off ? ` · ${esc(t('acc.browserOff'))}` : ''}</p>
    ${groups.map(([g, list]) => `<h3>${esc(t(`acc.group.${g}`))}</h3><div class="acc-sites">${list.map((x) => accSiteCard(x, here)).join('')}</div>`).join('')}
    ${sites.length ? '' : `<p class="empty">${esc(t('acc.noMatch'))}</p>`}
    <form class="box acc-add" data-acc-form="site">
      <h3 style="margin-top:0">➕ ${esc(t('acc.addSite'))}</h3>
      <p class="note" style="margin-top:0">${esc(t('acc.addSiteHint'))}</p>
      <div class="acc-task-row">
        <label><span>${esc(t('acc.siteName'))}</span><input name="name" maxlength="40" placeholder="${esc(t('acc.siteNamePh'))}" /></label>
        <label><span>${esc(t('acc.siteUrl'))}</span><input name="url" required placeholder="example.com/login" spellcheck="false" /></label>
        <button type="submit" ${here ? '' : 'disabled'}>${esc(t('acc.add'))}</button>
      </div>
    </form>`;
}

function accSiteCard(x, here) {
  const st = x.on ? 'on' : x.on === false ? 'off' : 'unknown';
  const badge = x.on
    ? `<span class="badge ok">✅ ${esc(t(x.manual && !x.detect ? 'acc.markedOn' : 'acc.on'))}</span>`
    : x.on === false
      ? `<span class="badge">○ ${esc(t('acc.notOn'))}</span>`
      : `<span class="badge">? ${esc(t(x.detect ? 'acc.notChecked' : 'acc.unknown'))}</span>`;
  return `<div class="acc-site ${st}${x.allowed ? '' : ' blocked'}" data-site="${esc(x.id)}">
    <div class="acc-site-head"><span class="acc-site-icon" aria-hidden="true">${esc(x.icon)}</span><span class="acc-site-name"><b>${esc(x.name)}</b>${x.covers ? `<small>${esc(x.covers)}</small>` : ''}</span>${badge}</div>
    <div class="acc-site-btns">
      <button type="button" class="${x.on ? 'ghost' : 'primary'} small" data-acc="connect" data-id="${esc(x.id)}" ${here ? '' : 'disabled'}>${esc(t(x.on ? 'acc.open' : 'acc.signIn'))}</button>
      ${x.on || x.manual ? `<button type="button" class="ghost small" data-acc="forget" data-id="${esc(x.id)}" ${here ? '' : 'disabled'}>${esc(t('acc.signOut'))}</button>` : ''}
      ${!x.detect ? `<label class="acc-mini"><input type="checkbox" data-acc-site="manual" data-id="${esc(x.id)}" ${x.manual ? 'checked' : ''} ${here ? '' : 'disabled'} /> ${esc(t('acc.iSignedIn'))}</label>` : ''}
      <label class="acc-mini${x.sensitive ? ' warn' : ''}" title="${esc(t(x.sensitive ? 'acc.sensitive' : 'acc.allowedTip'))}"><input type="checkbox" data-acc-site="allowed" data-id="${esc(x.id)}" ${x.allowed ? 'checked' : ''} ${here ? '' : 'disabled'} /> ${esc(t('acc.teamMay'))}</label>
      ${x.custom ? `<button type="button" class="ghost small" data-acc="remove-site" data-id="${esc(x.id)}" title="${esc(t('acc.remove'))}" aria-label="${esc(t('acc.remove'))}" ${here ? '' : 'disabled'}>🗑</button>` : ''}
    </div>
  </div>`;
}

// ----- API keys -----

function accKeysHtml(here) {
  const v = acc.accounts;
  return `
    <p class="hint" style="margin-top:6px">${esc(t('acc.keysHint'))}</p>
    <div class="acc-keys">${v.apis.map((a) => accKeyCard(a, here)).join('')}</div>
    <form class="box acc-add" data-acc-form="api">
      <h3 style="margin-top:0">➕ ${esc(t('acc.addApi'))}</h3>
      <p class="note" style="margin-top:0">${esc(t('acc.addApiHint'))}</p>
      <label>${esc(t('acc.siteName'))}</label><input name="name" maxlength="40" placeholder="My shop API" />
      <label>${esc(t('acc.apiBase'))}</label><input name="base" required placeholder="https://api.example.com/v1" spellcheck="false" />
      <div class="acc-task-row">
        <label><span>${esc(t('acc.apiHeader'))}</span><input name="header" value="Authorization" spellcheck="false" /></label>
        <label><span>${esc(t('acc.apiPrefix'))}</span><input name="prefix" value="Bearer " spellcheck="false" /></label>
        <label><span>${esc(t('acc.apiTest'))}</span><input name="test" placeholder="/me" spellcheck="false" /></label>
      </div>
      <div class="row"><span></span><button type="submit" ${here ? '' : 'disabled'}>${esc(t('acc.add'))}</button></div>
    </form>`;
}

function accKeyCard(a, here) {
  const test = a.test ? (a.test.ok ? `<span class="badge ok">✅ ${esc(a.test.who || t('acc.keyOk'))}</span>` : `<span class="badge bad" title="${esc(a.test.error || '')}">⚠️ ${esc(t('acc.keyBad'))}</span>`) : a.set ? `<span class="badge">🔑 ${esc(a.hint)}</span>` : `<span class="badge">${esc(t('conn.notSet'))}</span>`;
  return `<form class="acc-key${a.set ? ' set' : ''}" data-acc-form="key" data-id="${esc(a.id)}">
    <div class="acc-site-head"><span class="acc-site-icon" aria-hidden="true">${esc(a.icon)}</span><span class="acc-site-name"><b>${esc(a.name)}</b><small>${a.custom ? esc(a.base) : a.docs ? `<a href="${esc(a.docs)}" target="_blank" rel="noopener noreferrer">${esc(t('acc.getKey'))}</a>` : ''}</small></span>${test}</div>
    <div class="acc-key-row">
      <input name="key" type="password" autocomplete="off" spellcheck="false" placeholder="${esc(a.set ? t('settings.keySaved') : t('acc.keyPh'))}" aria-label="${esc(t('acc.key', { name: a.name }))}" ${here ? '' : 'disabled'} />
      <button type="submit" class="small" ${here ? '' : 'disabled'}>${esc(t('settings.save'))}</button>
      ${a.set ? `<button type="button" class="ghost small" data-acc="test-key" data-id="${esc(a.id)}" ${here ? '' : 'disabled'}>${esc(t('conn.test'))}</button><button type="button" class="ghost small" data-acc="remove-key" data-id="${esc(a.id)}" title="${esc(t('acc.remove'))}" aria-label="${esc(t('acc.remove'))}" ${here ? '' : 'disabled'}>🗑</button>` : ''}
      ${a.custom ? `<button type="button" class="ghost small" data-acc="remove-api" data-id="${esc(a.id)}" title="${esc(t('acc.removeApi'))}" aria-label="${esc(t('acc.removeApi'))}" ${here ? '' : 'disabled'}>✕</button>` : ''}
    </div>
    <label class="acc-mini${a.sensitive ? ' warn' : ''}" title="${esc(t(a.sensitive ? 'acc.sensitive' : 'acc.allowedTip'))}"><input type="checkbox" data-acc-key="allowed" data-id="${esc(a.id)}" ${a.allowed ? 'checked' : ''} ${here && a.set ? '' : 'disabled'} /> ${esc(t('acc.teamMay'))}</label>
  </form>`;
}

// ----- who does the work: the local AI or Claude -----

function accBrainHtml(here) {
  const b = acc.browser;
  const c = b.claude || state.claude || {};
  const g = b.gemini || state.gemini || {};
  const worker = b.settings.worker || 'auto';
  // Claude's or Gemini's card: its state, today's steps against the limit, its model
  const cloudCard = (p, v, icon) => {
    const pct = v.perDay ? Math.min(100, Math.round(((v.today?.steps || 0) / v.perDay) * 100)) : 0;
    const said = !v.keySet ? t(`${p}.noKey`) : v.problem ? t(v.problem) : t(`${p}.ready`, { model: v.model || t('gemini.modelAuto') });
    const models = state.coach?.provider === p ? state.coach?.models || [] : [];
    return `<div class="box acc-claude">
      <h3 style="margin-top:0">${icon} ${esc(t(`${p}.title`))}</h3>
      <p class="note" style="margin-top:0">${esc(said)}</p>
      <details class="more"${v.keySet ? '' : ' open'}><summary>🔑 ${esc(t(v.keySet ? 'cloud.changeKey' : `${p}.addKey`))}</summary>
        <form data-acc-form="${p}-key" class="acc-task-row" autocomplete="off">
          <label><span>${esc(t('cloud.key'))}</span><input name="key" type="password" required spellcheck="false" placeholder="${esc(p === 'gemini' ? 'AIza…' : 'sk-ant-…')}" /></label>
          <button type="submit" class="primary" ${here ? '' : 'disabled'}>${esc(t('cloud.saveKey'))}</button>
        </form>
        <p class="note">${esc(t(`${p}.keyWhere`))}</p>
      </details>
      <div class="acc-meter" role="img" aria-label="${esc(t('claude.today', { n: v.today?.steps || 0, of: v.perDay || 0 }))}"><span style="width:${pct}%"></span></div>
      <p class="note">${esc(t('claude.today', { n: v.today?.steps || 0, of: v.perDay || 0 }))} · ${esc(t('claude.tokens', { input: (v.today?.input || 0).toLocaleString(), output: (v.today?.output || 0).toLocaleString() }))}</p>
      <form data-acc-form="${p}" class="acc-task-row">
        <label><span>${esc(t(`${p}.model`))}</span><input name="model" value="${esc(state.settings[`${p}Work`]?.model || '')}" placeholder="${esc(v.model || (p === 'gemini' ? t('gemini.modelAuto') : ''))}" list="acc-${p}-models" spellcheck="false" /></label>
        <datalist id="acc-${p}-models">${models.map((m) => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join('')}</datalist>
        <label><span>${esc(t('claude.perDay'))}</span><input name="perDay" type="number" min="10" max="5000" step="10" value="${esc(v.perDay || 300)}" /></label>
        <button type="submit" ${here ? '' : 'disabled'}>${esc(t('settings.save'))}</button>
      </form>
      <p class="note">${esc(t(`${p}.costNote`))}</p>
    </div>`;
  };
  // who does the team's work when nothing else chose: every feature that gives the team work follows it
  const def = state.defaultWorker || 'local';
  const defName = { local: `🏠 ${t('brain.choice.local')}`, claude: '✳️ Claude', gemini: '✦ Gemini' };
  return `
    <form class="box acc-default" data-acc-form="default">
      <h3 style="margin-top:0">🧠 ${esc(t('acc.defaultTitle'))}</h3>
      <p class="note" style="margin-top:0">${esc(t('acc.defaultHint'))}</p>
      <fieldset class="choices">
        ${[['local', '🏠'], ['claude', '✳️'], ['gemini', '✦']].map(([k, icon]) => `<label class="choice"><input type="radio" name="defaultWorker" value="${k}" ${def === k ? 'checked' : ''} ${(k === 'claude' && !c.keySet && def !== 'claude') || (k === 'gemini' && !g.keySet && def !== 'gemini') ? 'disabled' : ''} ${here ? '' : 'disabled'} /><span><strong>${icon} ${esc(t(`acc.default.${k}`))}</strong><small>${esc(t(`acc.default.${k}.note`))}</small></span></label>`).join('')}
      </fieldset>
      ${def !== 'local' && (def === 'claude' ? c : g).problem ? `<p class="note warn-text">⚠️ ${esc(t((def === 'claude' ? c : g).problem))} ${esc(t('acc.defaultFallback'))}</p>` : ''}
    </form>
    <form class="box" data-acc-form="rescue">
      <h3 style="margin-top:0">🛟 ${esc(t('acc.rescueTitle'))}</h3>
      <p class="note" style="margin-top:0">${esc(t('acc.rescueHint'))}</p>
      <fieldset class="choices">
        ${[['off', '✋'], ['claude', '✳️'], ['gemini', '✦']].map(([k, icon]) => `<label class="choice"><input type="radio" name="rescue" value="${k}" ${(state.rescue || 'off') === k ? 'checked' : ''} ${(k === 'claude' && !c.keySet && state.rescue !== 'claude') || (k === 'gemini' && !g.keySet && state.rescue !== 'gemini') ? 'disabled' : ''} ${here ? '' : 'disabled'} /><span><strong>${icon} ${esc(t(`acc.rescue.${k}`))}</strong></span></label>`).join('')}
      </fieldset>
    </form>
    <form class="box" data-acc-form="worker">
      <h3 style="margin-top:0">${esc(t('acc.workerTitle'))}</h3>
      <p class="note" style="margin-top:0">${esc(t('acc.workerHint'))}</p>
      <fieldset class="choices">
        ${[['auto', '🤖'], ['local', '🏠'], ['claude', '✳️'], ['gemini', '✦']].map(([k, icon]) => `<label class="choice"><input type="radio" name="worker" value="${k}" ${worker === k ? 'checked' : ''} ${(k === 'claude' && !c.keySet) || (k === 'gemini' && !g.keySet) ? 'disabled' : ''} /><span><strong>${icon} ${esc(t(`acc.worker.${k}`))}</strong><small>${esc(t(`acc.worker.${k}.note`))}</small></span></label>`).join('')}
      </fieldset>
    </form>
    ${cloudCard('claude', c, '✳️')}
    ${cloudCard('gemini', g, '✦')}
    <h3>${esc(t('acc.agentsTitle'))}</h3>
    <p class="note" style="margin-top:0">${esc(t('acc.agentsHint'))}</p>
    <div class="acc-agents">${state.agents.map((a) => `<label class="acc-agent"><span><img src="${portraitOf(a)}" alt="" /> ${esc(a.name)} <small>${esc(t(`roles.${a.role}`))}</small></span>
      <select data-acc-agent="${a.id}" aria-label="${esc(t('brain.who', { name: a.name }))}">
        <option value="" ${!['local', 'claude', 'gemini'].includes(a.brain?.worker) ? 'selected' : ''}>⭐ ${esc(t('brain.choice.default', { who: defName[def] }))}</option>
        <option value="local" ${a.brain?.worker === 'local' ? 'selected' : ''}>🏠 ${esc(t('brain.choice.local'))}</option>
        <option value="claude" ${a.brain?.worker === 'claude' ? 'selected' : ''} ${c.keySet || a.brain?.worker === 'claude' ? '' : 'disabled'}>✳️ Claude</option>
        <option value="gemini" ${a.brain?.worker === 'gemini' ? 'selected' : ''} ${g.keySet || a.brain?.worker === 'gemini' ? '' : 'disabled'}>✦ Gemini</option>
      </select></label>`).join('')}</div>
    <form class="box" data-acc-form="team">
      <h3 style="margin-top:0">${esc(t('acc.teamTitle'))}</h3>
      <label class="ability"><input type="checkbox" name="anyFeature" ${b.anyFeature !== false ? 'checked' : ''} /><span>✨ ${esc(t('acc.anyFeature'))}<small>${esc(t('acc.anyFeatureHint'))}</small></span></label>
      <label for="acc-commands">⌨️ ${esc(t('acc.commands'))}</label>
      <select id="acc-commands" name="teamCommands">${['ask', 'free'].map((k) => `<option value="${k}" ${b.teamCommands === k ? 'selected' : ''}>${esc(t(`acc.commands.${k}`))}</option>`).join('')}</select>
      <p class="note">${esc(t('acc.commandsHint'))}</p>
      <div class="row"><span></span><button type="submit" ${here ? '' : 'disabled'}>${esc(t('settings.save'))}</button></div>
    </form>`;
}

// ----- what the page does -----

async function accRun(fn, okKey = '') {
  try {
    const out = await fn();
    if (okKey) toast(t(okKey));
    return out;
  } catch (err) {
    toast(`${t(err.message)}${err.detail ? ` (${err.detail})` : ''}`);
    return null;
  }
}

panel.addEventListener('click', async (e) => {
  if (state.view.name !== 'accounts') return;
  const tab = e.target.closest('[data-acc-tab]');
  if (tab) {
    acc.tab = tab.dataset.accTab;
    renderPanel();
    return;
  }
  const b = e.target.closest('[data-acc]');
  if (!b || b.disabled) return;
  const what = b.dataset.acc;
  const id = b.dataset.id || '';
  const owner = b.dataset.owner || '';
  if (what === 'start') {
    acc.browser = { ...acc.browser, connecting: true };
    renderPanel();
    const v = await accRun(() => api('/api/browser/start', { method: 'POST', body: {} }));
    if (v) acc.browser = { ...acc.browser, ...v };
    await loadAccounts();
  }
  if (what === 'stop') {
    const v = await accRun(() => api('/api/browser/stop', { method: 'POST', body: {} }));
    if (v) acc.browser = { ...acc.browser, ...v };
    renderPanel();
  }
  if (what === 'front') await accRun(() => api('/api/browser/front', { method: 'POST', body: { owner } }));
  if (what === 'refresh') await loadAccounts();
  if (what === 'shot') accLoadShots(owner);
  if (what === 'close-tab') {
    await accRun(() => api(`/api/browser/tabs/${encodeURIComponent(owner)}`, { method: 'DELETE' }));
    await loadAccounts();
  }
  if (what === 'check') {
    const v = await accRun(() => api('/api/accounts/check', { method: 'POST', body: {} }));
    if (v) acc.accounts = { ...acc.accounts, ...v };
    await loadAccounts();
  }
  if (what === 'connect') {
    const ok = await accRun(() => api(`/api/accounts/sites/${encodeURIComponent(id)}/connect`, { method: 'POST', body: {} }));
    if (ok) toast(t('acc.signInNow'), { gold: true });
    await loadAccounts();
  }
  if (what === 'forget') {
    if (!armed(`acc-forget-${id}`, b)) return;
    await accRun(() => api(`/api/accounts/sites/${encodeURIComponent(id)}/forget`, { method: 'POST', body: {} }), 'acc.signedOut');
    await loadAccounts();
  }
  if (what === 'remove-site') {
    await accRun(() => api(`/api/accounts/sites/${encodeURIComponent(id)}`, { method: 'DELETE' }));
    await loadAccounts();
  }
  if (what === 'test-key') {
    const r = await accRun(() => api(`/api/accounts/keys/${encodeURIComponent(id)}/test`, { method: 'POST', body: {} }));
    if (r) toast(r.ok ? t('acc.keyWorks', { who: r.who || '' }) : `${t('acc.keyBad')}: ${r.error || r.status}`);
    await loadAccounts();
  }
  if (what === 'remove-key') {
    await accRun(() => api(`/api/accounts/keys/${encodeURIComponent(id)}`, { method: 'DELETE' }));
    await loadAccounts();
  }
  if (what === 'remove-api') {
    await accRun(() => api(`/api/accounts/apis/${encodeURIComponent(id)}`, { method: 'DELETE' }));
    await loadAccounts();
  }
  if (what === 'claude-key' || what === 'gemini-key') openCoach();
});

panel.addEventListener('change', async (e) => {
  if (state.view.name !== 'accounts') return;
  const el = e.target;
  // the browser settings form shows what goes with its choices
  const form = el.closest('[data-acc-form="browser"]');
  if (form) {
    form.querySelectorAll('[data-acc-show]').forEach((d) => (d.hidden = d.dataset.accShow !== form.mode.value));
    const path = form.querySelector('[data-acc-path]');
    if (path) path.hidden = form.kind.value !== 'path';
  }
  if (el.dataset.accSite) {
    const body = { [el.dataset.accSite]: el.checked };
    const v = await accRun(() => api(`/api/accounts/sites/${encodeURIComponent(el.dataset.id)}`, { method: 'PUT', body }));
    if (v) await loadAccounts();
  }
  if (el.dataset.accKey === 'allowed') {
    await accRun(() => api(`/api/accounts/keys/${encodeURIComponent(el.dataset.id)}`, { method: 'PUT', body: { allowed: el.checked } }));
    await loadAccounts();
  }
  if (el.dataset.accAgent) {
    await saveAgentConfig(el.dataset.accAgent, { worker: el.value }, { quiet: true });
    toast(t('brain.saved'));
  }
  if (el.name === 'rescue' && el.closest('[data-acc-form="rescue"]')) {
    const v = await accRun(() => api('/api/settings', { method: 'PUT', body: { rescue: el.value } }), 'brain.saved');
    if (v) state.rescue = el.value;
  }
  if (el.name === 'defaultWorker' && el.closest('[data-acc-form="default"]')) {
    const v = await accRun(() => api('/api/settings', { method: 'PUT', body: { defaultWorker: el.value } }), 'brain.saved');
    if (v) {
      state.defaultWorker = el.value;
      renderPanel();
    }
  }
  if (el.name === 'worker' && el.closest('[data-acc-form="worker"]')) {
    const v = await accRun(() => api('/api/browser/settings', { method: 'PUT', body: { worker: el.value } }), 'brain.saved');
    if (v) acc.browser = { ...acc.browser, ...v };
  }
});

panel.addEventListener('input', (e) => {
  if (state.view.name !== 'accounts' || !e.target.matches('[data-acc-filter]')) return;
  acc.filter = e.target.value;
  const box = panel.querySelector('.acc-body');
  if (!box) return;
  const at = e.target.selectionStart;
  box.innerHTML = accSitesHtml(acc.browser.here !== false);
  const input = box.querySelector('[data-acc-filter]');
  input?.focus();
  input?.setSelectionRange(at, at);
});

panel.addEventListener('submit', async (e) => {
  if (state.view.name !== 'accounts') return;
  const form = e.target.closest('[data-acc-form]');
  if (!form) return;
  e.preventDefault();
  const kind = form.dataset.accForm;
  if (kind === 'browser') {
    const body = { mode: form.mode.value, kind: form.kind?.value || 'auto', path: form.path?.value || '', address: form.address?.value || '', policy: form.policy.value, allowLocal: form.allowLocal.checked, keepTabs: form.keepTabs.checked };
    if (form.visible && !form.visible.disabled) body.visible = form.visible.checked;
    const v = await accRun(() => api('/api/browser/settings', { method: 'PUT', body }), 'brain.saved');
    if (v) acc.browser = { ...acc.browser, ...v };
    renderPanel();
  }
  if (kind === 'task') {
    const prompt = form.prompt.value.trim();
    if (!prompt) return;
    const t1 = await accRun(() => api(`/api/agents/${form.agent.value}/tasks`, { method: 'POST', body: { prompt, browser: true, ...(form.brain.value ? { brain: form.brain.value } : {}) } }));
    if (t1) {
      form.prompt.value = '';
      toast(t('acc.taskSent', { name: agentById(form.agent.value)?.name || '' }));
    }
  }
  if (kind === 'site') {
    const v = await accRun(() => api('/api/accounts/sites', { method: 'POST', body: { name: form.name.value, url: form.url.value } }));
    if (v) {
      form.reset();
      await loadAccounts();
    }
  }
  if (kind === 'key') {
    const key = form.key.value.trim();
    if (!key) return;
    const v = await accRun(() => api(`/api/accounts/keys/${encodeURIComponent(form.dataset.id)}`, { method: 'PUT', body: { key } }));
    if (v) {
      form.key.value = '';
      const r = await accRun(() => api(`/api/accounts/keys/${encodeURIComponent(form.dataset.id)}/test`, { method: 'POST', body: {} }));
      if (r) toast(r.ok ? t('acc.keyWorks', { who: r.who || '' }) : `${t('acc.keySavedBad')}: ${r.error || r.status}`);
      await loadAccounts();
    }
  }
  if (kind === 'api') {
    const v = await accRun(() => api('/api/accounts/apis', { method: 'POST', body: { name: form.name.value, base: form.base.value, header: form.header.value, prefix: form.prefix.value, test: form.test.value } }));
    if (v) {
      form.reset();
      await loadAccounts();
    }
  }
  if (kind === 'claude-key' || kind === 'gemini-key') {
    const provider = kind.split('-')[0];
    const ok = await accRun(() => api('/api/coach/key', { method: 'POST', body: { provider, key: form.key.value.trim() } }), 'cloud.keySaved');
    if (ok) {
      form.reset();
      await loadAccounts();
    }
  }
  if (kind === 'claude' || kind === 'gemini') {
    await accRun(() => api('/api/settings', { method: 'PUT', body: { [`${kind}Work`]: { model: form.model.value.trim(), perDay: Number(form.perDay.value) || 300 } } }), 'brain.saved');
    await loadAccounts();
  }
  if (kind === 'team') {
    await accRun(() => api('/api/settings', { method: 'PUT', body: { anyFeature: form.anyFeature.checked, teamCommands: form.teamCommands.value } }), 'brain.saved');
    await loadAccounts();
  }
});

function openServer() {
  if (!features.server) return;
  openView('server');
}

const srvBytes = (n) => {
  if (n === null || n === undefined || !Number.isFinite(n)) return '–';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = Math.abs(n);
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${u[i]}`;
};
const srvRate = (n) => (n === null || n === undefined ? '–' : `${srvBytes(n)}/s`);
const srvWhen = (ts) => (ts ? `${fmtDate(ts, DATE_TIME)} · ${relTime(ts)}` : '–');
const srvUptime = (secs) => duration((secs || 0) * 1000);
const srvRole = (r) => t(`srv.role.${r}`);
// A certificate's name as people write it ("IP Address:0:0:0:0:0:0:0:1" is ::1).
function srvName(n) {
  const v = String(n).replace(/^DNS:|^IP Address:/, '');
  if (!/^[0-9a-f:]+$/i.test(v) || !v.includes(':')) return v;
  const full = v.split(':').map((x) => x.replace(/^0+(?=.)/, '').toLowerCase()).join(':');
  const runs = [...`:${full}:`.matchAll(/:(?:0:)+/g)].sort((a, b) => b[0].length - a[0].length);
  if (!runs.length) return full;
  const r = runs[0];
  const s = `:${full}:`;
  return `${s.slice(0, r.index)}::${s.slice(r.index + r[0].length)}`.replace(/^:(?!:)|(?<!:):$/g, '');
}

// A small area chart of one value over time (0..max).
function srvChart(points, key, { max = 100, format = (v) => `${Math.round(v)}%`, height = 96, cls = '' } = {}) {
  const pts = (points || []).filter((p) => p[key] !== null && p[key] !== undefined);
  const width = Math.max(260, Math.min(760, (panel.clientWidth || 400) - 40));
  if (pts.length < 2) return `<div class="srv-chart empty" style="height:${height}px">${esc(t('srv.collecting'))}</div>`;
  const t0 = pts[0].at;
  const t1 = pts[pts.length - 1].at;
  const top = Math.max(max, 1e-9);
  const x = (at) => ((at - t0) / Math.max(1, t1 - t0)) * (width - 2) + 1;
  const y = (v) => height - 2 - (Math.min(v, top) / top) * (height - 6);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.at).toFixed(1)},${y(p[key]).toFixed(1)}`).join('');
  const area = `${line}L${x(t1).toFixed(1)},${height}L${x(t0).toFixed(1)},${height}Z`;
  const last = pts[pts.length - 1][key];
  const peak = Math.max(...pts.map((p) => p[key]));
  return `<div class="srv-chart ${cls}">
    <svg viewBox="0 0 ${width} ${height}" width="100%" height="${height}" preserveAspectRatio="none" role="img" aria-label="${esc(t('srv.chartLabel', { now: format(last), peak: format(peak) }))}">
      <line class="grid" x1="0" x2="${width}" y1="${y(top / 2)}" y2="${y(top / 2)}"></line>
      <path class="area" d="${area}"></path><path class="line" d="${line}"></path>
    </svg>
    <div class="srv-chart-legend"><span>${esc(t('srv.now'))} <b>${esc(format(last))}</b></span><span>${esc(t('srv.peak'))} <b>${esc(format(peak))}</b></span><span>${esc(format(top))}</span></div>
  </div>`;
}
const srvMeter = (frac, cls = '') => `<div class="srv-meter ${cls}${frac > 0.9 ? ' hot' : frac > 0.75 ? ' warm' : ''}"><span style="width:${Math.max(0, Math.min(100, Math.round((frac || 0) * 100)))}%"></span></div>`;

function renderServer() {
  const s = state.srv;
  if (!SRV_TABS.includes(s.tab)) s.tab = 'overview';
  // (only an admin sees the server; the others, their own account)
  if (state.me?.who && state.me.who.role !== 'admin') s.denied = true;
  if (s.denied) s.tab = 'people';
  const tabs = s.denied ? ['people'] : SRV_TABS;
  panel.innerHTML = `${viewHead('🛰️', t('srv.title'), t(s.denied ? 'srv.hintMine' : 'srv.hint'))}
    <div id="srv-status"></div>
    <div class="tabs" role="tablist"${s.denied ? ' hidden' : ''}>${tabs.map((k) => `<button role="tab" aria-selected="${s.tab === k}" data-srv-tab="${k}" class="${s.tab === k ? 'active' : ''}">${esc(t(`srv.tab.${k}`))}</button>`).join('')}</div>
    <div id="srv-body"><p class="empty">${esc(t('local.checking'))}</p></div>`;
  renderSrvStatus();
  renderSrvBody();
  srvLoad();
  clearInterval(srvTimer);
  srvTimer = setInterval(() => {
    if (state.view.name !== 'server') {
      clearInterval(srvTimer);
      srvTimer = null;
      return;
    }
    if (document.hidden) return;
    const tab = state.srv.tab;
    if (tab === 'overview') srvFetch('metrics');
    if (tab === 'gateway') srvFetch('gateway');
    if (tab === 'power' && !state.srv.confirm && !panel.querySelector('#srv-body form :focus')) srvFetch('pool');
    if (tab === 'logs' && state.srv.logAuto) srvFetch('logs');
    if (tab === 'people' && !state.srv.denied) srvFetch('devices');
  }, 5000);
}

// What each tab needs from the server.
const SRV_NEEDS = {
  overview: ['overview', 'metrics', 'alerts'],
  access: ['overview'],
  people: ['overview', 'users', 'sessions', 'devices', 'me', 'invites'],
  keys: ['overview', 'keys', 'gateway'],
  gateway: ['overview', 'gateway'],
  power: ['overview', 'pool'],
  security: ['overview', 'checkup', 'lockouts', 'audit'],
  logs: ['logs'],
};
async function srvLoad() {
  await Promise.all((state.srv.denied ? ['me'] : SRV_NEEDS[state.srv.tab]).map((what) => srvFetch(what, { quiet: true })));
  if (state.view.name === 'server') renderSrvBody();
}
async function srvFetch(what, { quiet = false } = {}) {
  const s = state.srv;
  const url = {
    overview: '/api/server',
    metrics: `/api/server/metrics?range=${s.range}`,
    users: '/api/server/users',
    keys: '/api/server/keys',
    sessions: '/api/server/sessions',
    devices: '/api/server/devices',
    lockouts: '/api/server/lockouts',
    audit: `/api/server/audit?limit=200&q=${encodeURIComponent(s.auditQ)}`,
    gateway: '/api/server/gateway',
    pool: '/api/server/pool',
    checkup: '/api/server/checkup',
    alerts: '/api/server/alerts',
    invites: '/api/server/invites',
    logs: `/api/server/logs?file=${s.logFile}&lines=400`,
    me: '/api/me',
  }[what];
  try {
    s[what] = await api(url);
    if (what !== 'me') s.error = '';
  } catch (err) {
    // (only an admin sees the server: the others, their own account)
    if (err.message === 'auth.adminOnly') {
      const first = !s.denied;
      s.denied = true;
      s.tab = 'people';
      if (first && state.view.name === 'server') renderServer();
      return;
    }
    s.error = err.message;
  }
  if (!quiet && state.view.name === 'server') {
    if (what === 'metrics' && s.tab === 'overview') renderSrvOverview();
    else if (what === 'logs' && s.tab === 'logs') renderSrvLogText();
    else renderSrvBody();
  }
}

// The line at the top: how other devices reach this server right now.
function renderSrvStatus() {
  const box = $('#srv-status');
  const o = state.srv.overview;
  if (!box) return;
  if (!o) {
    box.innerHTML = state.srv.error ? `<p class="note bad">⚠️ ${esc(t(state.srv.error))}</p>` : '';
    return;
  }
  const http = o.listen.http;
  const h = o.listen.https;
  const parts = [
    http.lan ? `<span class="badge ok">📶 ${esc(t('srv.st.network', { port: http.port }))}</span>` : `<span class="badge">🏠 ${esc(t('srv.st.thisPc'))}</span>`,
    h.running ? `<span class="badge ok">🔒 HTTPS :${h.port}</span>` : h.error ? `<span class="badge bad">🔒 ${esc(t(h.error))}</span>` : '',
    o.reach.tailscale?.running ? `<span class="badge violet">🛰️ Tailscale</span>` : '',
    o.service?.installed ? `<span class="badge ${o.service.active ? 'ok' : ''}">⚙️ ${esc(t('srv.st.service'))}</span>` : '',
    `<span class="badge">👥 ${esc(t('srv.st.counts', { users: o.counts.users, keys: o.counts.keys, devices: o.counts.devices }))}</span>`,
    o.counts.lockouts ? `<span class="badge bad">🔒 ${esc(t('srv.st.locked', { n: o.counts.lockouts }))}</span>` : '',
  ];
  const count = $('#count-server');
  if (count) {
    count.hidden = !o.counts.lockouts;
    count.textContent = String(o.counts.lockouts);
  }
  box.innerHTML = `<div class="srv-strip">${parts.filter(Boolean).join('')}</div>${state.srv.error ? `<p class="note bad">⚠️ ${esc(t(state.srv.error))}</p>` : ''}`;
}

function renderSrvBody() {
  const box = $('#srv-body');
  if (!box) return;
  renderSrvStatus();
  const s = state.srv;
  if (s.denied && s.tab !== 'people') s.tab = 'people';
  const render = { overview: renderSrvOverview, access: renderSrvAccess, power: renderSrvPower, people: renderSrvPeople, keys: renderSrvKeys, gateway: renderSrvGateway, security: renderSrvSecurity, logs: renderSrvLogs }[s.tab];
  render();
  applyStatic(box);
}

// ---------- overview ----------

function renderSrvOverview() {
  const box = $('#srv-body');
  const m = state.srv.metrics;
  if (!box) return;
  if (!m) {
    box.innerHTML = `<p class="empty">${esc(t('local.checking'))}</p>`;
    return;
  }
  const n = m.now;
  const memFrac = n.mem.used / n.mem.total;
  const disk = m.disks?.[0];
  const gpus = n.gpus || [];
  const gpuUtil = gpus.length ? Math.round(gpus.reduce((a, g) => a + (g.util || 0), 0) / gpus.length) : null;
  const series = m.series || [];
  const tiles = `<div class="srv-tiles">
    <div class="stat-tile"><b>${esc(`${Math.round(n.cpu)}%`)}</b><span>${esc(t('srv.cpu', { cores: m.machine.cores }))}</span>${srvMeter(n.cpu / 100)}</div>
    <div class="stat-tile"><b>${esc(srvBytes(n.mem.used))}</b><span>${esc(t('srv.memOf', { total: srvBytes(n.mem.total) }))}</span>${srvMeter(memFrac)}</div>
    ${gpus.length ? `<div class="stat-tile"><b>${esc(`${gpuUtil}%`)}</b><span>${esc(t('srv.gpus', { n: gpus.length }))}</span>${srvMeter(gpuUtil / 100)}</div>` : ''}
    ${disk ? `<div class="stat-tile"><b>${esc(srvBytes(disk.free))}</b><span>${esc(t('srv.diskFree', { total: srvBytes(disk.total) }))}</span>${srvMeter(1 - disk.free / disk.total)}</div>` : ''}
    <div class="stat-tile"><b>${n.net.rx === null ? '–' : `↓${esc(srvRate(n.net.rx))}`}</b><span>${n.net.tx === null ? esc(t('srv.netNone')) : `↑${esc(srvRate(n.net.tx))} · ${esc(t('srv.net'))}`}</span></div>
    <div class="stat-tile"><b>${esc(n.load.map((v) => v.toFixed(1)).join(' '))}</b><span>${esc(t('srv.load'))}</span></div>
  </div>`;
  const seg = `<div class="seg srv-range" role="radiogroup">${['1h', '24h'].map((r) => `<label><input type="radio" name="srv-range" value="${r}" ${state.srv.range === r ? 'checked' : ''} /><span>${esc(t(`srv.range.${r}`))}</span></label>`).join('')}</div>`;
  const charts = `<div class="srv-charts">
    <div><h4>🧮 ${esc(t('srv.cpuTitle'))}</h4>${srvChart(series, 'cpu', { max: 100 })}</div>
    <div><h4>🧠 ${esc(t('srv.memTitle'))}</h4>${srvChart(series, 'mem', { max: n.mem.total, format: srvBytes, cls: 'violet' })}</div>
    ${series.some((p) => p.gpu !== null) ? `<div><h4>🎮 ${esc(t('srv.gpuTitle'))}</h4>${srvChart(series, 'gpu', { max: 100, cls: 'live' })}</div>` : ''}
    ${series.some((p) => p.rx !== null) ? `<div><h4>🌐 ${esc(t('srv.netTitle'))}</h4>${srvChart(series, 'rx', { max: Math.max(1024, ...series.map((p) => Math.max(p.rx || 0, p.tx || 0))), format: srvRate, cls: 'info' })}</div>` : ''}
  </div>`;
  const cores = `<div class="srv-cores" title="${esc(t('srv.coresHint'))}">${n.cores.map((c, i) => `<i style="--v:${Math.round(c)}%" title="${esc(`#${i}: ${Math.round(c)}%`)}"></i>`).join('')}</div>`;
  const gpuList = gpus.length ? `<h3>🎮 ${esc(t('srv.gpuList'))}</h3><div class="srv-list">${gpus.map((g) => `<div class="box srv-gpu">
      <div class="row"><b>${esc(g.name)}</b><span class="shrink">${g.temp !== null ? `🌡️ ${esc(g.temp)}°C` : ''} ${g.power !== null ? `⚡ ${esc(Math.round(g.power))} W` : ''}</span></div>
      <div class="srv-kv"><span>${esc(t('srv.gpuUse'))}</span>${srvMeter((g.util || 0) / 100)}<b>${esc(g.util ?? '–')}%</b></div>
      <div class="srv-kv"><span>${esc(t('srv.gpuMem'))}</span>${srvMeter(g.memUsed / g.memTotal)}<b>${esc(srvBytes(g.memUsed))} / ${esc(srvBytes(g.memTotal))}</b></div>
    </div>`).join('')}</div>` : '';
  const ai = m.localAi || {};
  const facts = [
    [t('srv.f.host'), m.machine.hostname],
    [t('srv.f.os'), `${m.machine.os} · ${m.machine.arch}`],
    [t('srv.f.cpu'), `${m.machine.cpuModel} · ${m.machine.cores} ${t('srv.f.cores')}`],
    [t('srv.f.mem'), srvBytes(m.machine.memTotal) + (n.mem.swapTotal ? ` · swap ${srvBytes(n.mem.swapUsed)} / ${srvBytes(n.mem.swapTotal)}` : '')],
    [t('srv.f.up'), srvUptime(m.machine.uptime)],
    ...(n.temp !== null ? [[t('srv.f.temp'), `${n.temp}°C`]] : []),
    [t('srv.f.app'), `${t('srv.f.appUp', { time: srvUptime(m.process.uptime) })} · ${srvBytes(n.proc.rss)} · ${n.proc.cpu}% · pid ${m.process.pid} · Node ${m.process.node}${m.process.service ? ` · ${m.process.service}` : ''}`],
    [t('srv.f.lag'), `${n.proc.lagMs} ms`],
    ...(m.disks || []).map((d) => [t('srv.f.disk', { which: d.labels.map((l) => t(`srv.disk.${l}`)).join(' + ') }), `${srvBytes(d.free)} ${t('srv.free')} / ${srvBytes(d.total)} · ${d.path}`]),
  ];
  const now = `<div class="srv-tiles three">
    <div class="stat-tile"><b>${esc(ai.phase === 'ready' ? '✅' : ai.phase ? '⏳' : '–')} ${esc(ai.model ? modelName(ai.model) : '–')}</b><span>${esc(t('srv.localAi', { n: (ai.loaded || []).length }))}</span></div>
    <div class="stat-tile"><b>${esc(`${m.tasks?.running || 0} / ${m.tasks?.queued || 0}`)}</b><span>${esc(t('srv.tasks'))}</span></div>
    <div class="stat-tile"><b>${esc(String(m.devices || 0))} · ${esc(String(m.gateway?.lastMinute || 0))}</b><span>${esc(t('srv.devicesGw'))}</span></div>
  </div>`;
  setHtml(box, `${srvAlertsBox()}${tiles}${now}<div class="row srv-h"><h3>📈 ${esc(t('srv.history'))}</h3>${seg}</div>${charts}<h3>🧩 ${esc(t('srv.cores', { n: n.cores.length }))}</h3>${cores}${gpuList}
    <h3>🖥️ ${esc(t('srv.machine'))}</h3><dl class="srv-facts">${facts.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
    <p class="note">📡 ${esc(t('srv.metricsHint'))} <code>/metrics</code> · <code>/healthz</code> · <code>agent top</code></p>`);
}

// 🚨 the server's alerts: open ones first, then the ended ones; their limits
function srvAlertsBox() {
  const a = state.srv.alerts;
  if (!a) return '';
  const st = a.settings;
  const icon = { cpu: '🧮', mem: '🧠', disk: '💾', temp: '🌡️', helper: '⚡', signins: '🔐' };
  const vars = (x) => ({ ...x.vars, ...(x.vars.free ? { free: srvBytes(x.vars.free) } : {}) });
  const row = (x) => `<div class="srv-alert ${x.endedAt ? 'ended' : x.level}">
      <span class="srv-alert-icon" aria-hidden="true">${icon[x.kind] || '🚨'}</span>
      <div><b>${esc(t(`alert.${x.kind}.title`, vars(x)))}</b><br /><small class="note">${esc(t(`alert.${x.kind}.text`, vars(x)))}</small><br />
        <small class="note">${esc(x.endedAt ? t('srv.al.ended', { from: fmtDate(x.at, DATE_TIME), to: clockTime(x.endedAt) }) : t('srv.al.since', { when: relTime(x.at) }))}</small></div>
      <button type="button" class="ghost icon" data-srv="alert-dismiss" data-id="${esc(x.id)}" title="${esc(t('srv.al.dismiss'))}">✕</button>
    </div>`;
  const open = a.active;
  const ended = a.list.filter((x) => x.endedAt).slice(0, 8);
  const opened = state.srv.alertForm;
  const form = opened ? `<form id="srv-alert-form" class="srv-form srv-alert-form">
      <label class="ability" style="margin:0"><input type="checkbox" name="on" ${st.on ? 'checked' : ''} /><span>🚨 ${esc(t('srv.al.on'))}<small>${esc(t('srv.al.onHint'))}</small></span></label>
      <label class="ability"><input type="checkbox" name="notify" ${st.notify ? 'checked' : ''} /><span>🔔 ${esc(t('srv.al.notify'))}<small>${esc(t('srv.al.notifyHint'))}</small></span></label>
      <div class="srv-grid3">
        <label>${esc(t('srv.al.cpu'))}<input name="cpu" type="number" min="50" max="100" value="${esc(st.cpu)}" /></label>
        <label>${esc(t('srv.al.mem'))}<input name="mem" type="number" min="50" max="100" value="${esc(st.mem)}" /></label>
        <label>${esc(t('srv.al.disk'))}<input name="disk" type="number" min="50" max="100" value="${esc(st.disk)}" /></label>
        <label>${esc(t('srv.al.temp'))}<input name="temp" type="number" min="50" max="110" value="${esc(st.temp)}" /></label>
        <label>${esc(t('srv.al.minutes'))}<input name="minutes" type="number" min="1" max="60" value="${esc(st.minutes)}" /></label>
        <label>${esc(t('srv.al.failures'))}<input name="failures" type="number" min="3" max="1000" value="${esc(st.failures)}" /></label>
      </div>
      <div class="row" style="margin-top:8px"><button type="button" data-srv="alert-form">${esc(t('srv.cancel'))}</button><button class="primary" type="submit">${esc(t('settings.save'))}</button></div>
    </form>` : '';
  return `<div class="box srv-alerts${open.length ? ' open' : ''}">
    <div class="row"><b>🚨 ${esc(t('srv.al.title'))}</b><span class="shrink">${st.on ? (open.length ? `<span class="badge bad">${esc(t('srv.al.open', { n: open.length }))}</span>` : `<span class="badge ok">${esc(t('srv.al.none'))}</span>`) : `<span class="badge">${esc(t('srv.al.off'))}</span>`}
      ${ended.length ? `<button type="button" class="ghost" data-srv="alert-clear">${esc(t('srv.al.clear'))}</button>` : ''}<button type="button" class="ghost" data-srv="alert-form">⚙️ ${esc(t('srv.al.limits'))}</button></span></div>
    ${open.length ? `<div class="srv-alert-list">${open.map(row).join('')}</div>` : `<p class="note" style="margin:6px 0 0">${esc(t(st.on ? 'srv.al.quiet' : 'srv.al.offHint', { cpu: st.cpu, mem: st.mem, disk: st.disk, temp: st.temp, minutes: st.minutes }))}</p>`}
    ${ended.length ? `<details class="srv-alert-old"><summary>${esc(t('srv.al.earlier', { n: ended.length }))}</summary><div class="srv-alert-list">${ended.map(row).join('')}</div></details>` : ''}
    ${form}
  </div>`;
}

// ---------- remote access ----------

function srvBase() {
  const o = state.srv.overview;
  if (location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') return location.origin;
  const u = o?.reach.urls.find((x) => x.scheme === 'https') || o?.reach.urls.find((x) => x.scheme === 'http');
  return u ? u.url.replace(/\/$/, '') : location.origin;
}

function renderSrvAccess() {
  const box = $('#srv-body');
  const o = state.srv.overview;
  if (!o) return;
  const h = o.settings.https;
  const hs = o.listen.https;
  const you = o.you || {};
  const conf = state.srv.confirm;
  const mode = `<div class="box srv-mode">
    <div class="srv-mode-now">${o.listen.http.lan ? `📶 <b>${esc(t('srv.open.now.on'))}</b> <span>${esc(t('srv.open.now.onHint', { port: o.listen.http.port }))}</span>` : `🏠 <b>${esc(t('srv.open.now.off'))}</b> <span>${esc(t('srv.open.now.offHint'))}</span>`}</div>
    ${conf === 'open' || conf === 'close' ? `<p class="note">${esc(t(conf === 'open' ? 'srv.open.confirmOn' : 'srv.open.confirmOff'))}</p>
      <div class="row"><span></span><button type="button" data-srv="cancel">${esc(t('srv.cancel'))}</button><button type="button" class="primary" data-srv="${conf === 'open' ? 'open-yes' : 'close-yes'}">${esc(t('srv.open.restart'))}</button></div>`
      : `<div class="row"><span class="note" style="margin:0">${esc(t('srv.open.hint'))}</span>${o.listen.http.lan ? `<button type="button" data-srv="close">🏠 ${esc(t('srv.open.off'))}</button>` : `<button type="button" class="primary" data-srv="open">📶 ${esc(t('srv.open.on'))}</button>`}</div>`}
  </div>`;
  const cert = hs.info ? `<dl class="srv-facts">
      <dt>${esc(t('srv.tls.source'))}</dt><dd>${esc(t(`srv.tls.src.${hs.info.source}`))} · ${esc(hs.info.subject || '')}</dd>
      <dt>${esc(t('srv.tls.until'))}</dt><dd>${esc(fmtDate(hs.info.notAfter, DATE_TIME))}</dd>
      <dt>${esc(t('srv.tls.fp'))}</dt><dd><code class="srv-fp">${esc(hs.info.fingerprint)}</code></dd>
      ${hs.info.caFingerprint ? `<dt>${esc(t('srv.tls.caFp'))}</dt><dd><code class="srv-fp">${esc(hs.info.caFingerprint)}</code></dd>` : ''}
      <dt>${esc(t('srv.tls.names'))}</dt><dd class="srv-names">${(hs.info.names || []).map((n) => `<code>${esc(srvName(n))}</code>`).join(' ')}</dd>
    </dl>
    <div class="row srv-btns">${hs.info.source === 'self' ? `<button type="button" data-srv="ca">⬇️ ${esc(t('srv.tls.downloadCa'))}</button><button type="button" data-srv="renew">🔄 ${esc(t('srv.tls.renew'))}</button>` : ''}</div>
    ${hs.info.source === 'self' ? `<details class="srv-how"><summary>📲 ${esc(t('srv.tls.howTitle'))}</summary><ul>${['ios', 'android', 'windows', 'mac', 'linux', 'cli'].map((k) => `<li>${esc(t(`srv.tls.how.${k}`))}</li>`).join('')}</ul></details>` : ''}` : '';
  const httpsForm = `<form id="srv-https-form" class="box srv-form">
    <label class="ability" style="margin:0"><input type="checkbox" name="on" ${h.on ? 'checked' : ''} /><span>🔒 ${esc(t('srv.tls.on'))}<small>${esc(t('srv.tls.onHint'))}</small></span></label>
    <div class="srv-grid2">
      <label>${esc(t('srv.tls.port'))}<input name="port" type="number" min="1" max="65535" value="${esc(h.port)}" /></label>
      <label>${esc(t('srv.tls.cert'))}<select name="cert"><option value="self" ${h.cert === 'self' ? 'selected' : ''}>${esc(t('srv.tls.src.self'))}</option><option value="files" ${h.cert === 'files' ? 'selected' : ''}>${esc(t('srv.tls.src.files'))}</option></select></label>
    </div>
    <div class="srv-files" ${h.cert === 'files' ? '' : 'hidden'}>
      <label>${esc(t('srv.tls.certFile'))}<input name="certFile" value="${esc(h.certFile)}" placeholder="/etc/letsencrypt/live/example.com/fullchain.pem" spellcheck="false" /></label>
      <label>${esc(t('srv.tls.keyFile'))}<input name="keyFile" value="${esc(h.keyFile)}" placeholder="/etc/letsencrypt/live/example.com/privkey.pem" spellcheck="false" /></label>
    </div>
    <label>${esc(t('srv.tls.extra'))}<input name="names" value="${esc(h.names.join(', '))}" placeholder="ai.example.com, 203.0.113.7" spellcheck="false" /></label>
    <label class="ability" style="margin:6px 0 0"><input type="checkbox" name="only" ${h.only ? 'checked' : ''} /><span>${esc(t('srv.tls.only'))}<small>${esc(t('srv.tls.onlyHint'))}</small></span></label>
    ${hs.error ? `<p class="note bad">⚠️ ${esc(t(hs.error))}${hs.detail ? ` · ${esc(hs.detail)}` : ''}</p>` : ''}
    <div class="row" style="margin-top:8px"><span class="note" style="margin:0">${hs.running ? `✅ ${esc(t('srv.tls.running', { port: hs.port }))}` : ''}</span><button class="primary" type="submit">${esc(t('settings.save'))}</button></div>
  </form>`;
  const ts = o.reach.tailscale || {};
  const urls = o.reach.urls.length ? `<div class="srv-urls">${o.reach.urls.map((u, i) => `<div class="srv-url">
      <span class="badge ${u.kind === 'tailscale' ? 'violet' : u.kind === 'public' ? 'warn' : ''}">${esc(t(`srv.kind.${u.kind}`))}</span>
      <code>${esc(u.url)}</code>
      <button type="button" class="ghost icon" data-srv="copy" data-text="${esc(u.url)}" title="${esc(t('srv.copy'))}">📋</button>
      <button type="button" class="ghost icon" data-srv="qr" data-i="${i}" title="QR">🔳</button>
    </div><div class="srv-qr" id="srv-qr-${i}" hidden></div>`).join('')}</div>` : `<p class="note">${esc(t('srv.urls.none'))}</p>`;
  const tailscale = `<div class="box srv-ts">${ts.running
    ? `<b>🛰️ ${esc(t('srv.ts.on'))}</b><p class="note">${esc(t('srv.ts.onHint', { name: ts.name || ts.ips?.[0] || '' }))}</p>`
    : ts.installed ? `<b>🛰️ ${esc(t('srv.ts.off'))}</b><p class="note">${esc(t('srv.ts.offHint'))}</p>`
      : `<b>🛰️ ${esc(t('srv.ts.none'))}</b><p class="note">${esc(t('srv.ts.noneHint'))} <a href="https://tailscale.com/download" target="_blank" rel="noopener noreferrer">tailscale.com/download</a></p>`}
    <details class="srv-how"><summary>🌍 ${esc(t('srv.internet.title'))}</summary><ul>${['tailscale', 'funnel', 'cloudflare', 'router', 'vpn'].map((k) => `<li>${esc(t(`srv.internet.${k}`))}</li>`).join('')}</ul></details>
  </div>`;
  const sv = o.service;
  const service = sv ? `<div class="box srv-service">
    <div class="row"><b>⚙️ ${esc(t(`srv.svc.kind.${sv.kind}`))}</b><span class="shrink">${sv.installed ? `<span class="badge ${sv.active ? 'ok' : ''}">${esc(t(sv.active ? 'srv.svc.active' : 'srv.svc.installed'))}</span>` : `<span class="badge">${esc(t('srv.svc.not'))}</span>`}</span></div>
    <p class="note">${esc(t(`srv.svc.hint.${sv.kind}`))}${sv.running ? ` ${esc(t('srv.svc.runningAs', { kind: sv.running }))}` : ''}</p>
    ${sv.file ? `<p class="note"><code>${esc(sv.file)}</code>${sv.linger === false && sv.installed ? ` · ⚠️ ${esc(t('srv.svc.linger'))}` : ''}</p>` : ''}
    ${sv.kind === 'windows' ? `<div class="row"><span></span><button type="button" data-srv="autostart">🔌 ${esc(t('srv.svc.windows'))}</button></div>`
      : you.mayCommand ? `<div class="row"><span></span>${sv.installed ? `<button type="button" data-srv="svc-remove">🗑 ${esc(t('srv.svc.remove'))}</button>` : `<button type="button" class="primary" data-srv="svc-install">⚙️ ${esc(t('srv.svc.install'))}</button>`}</div>`
        : `<p class="note">${esc(t('srv.svc.cli'))} <code>agent service install</code></p>`}
  </div>` : '';
  setHtml(box, `${mode}
    <h3>🔒 HTTPS</h3>${httpsForm}${cert}
    <h3>🌐 ${esc(t('srv.urls.title'))}</h3><p class="note" style="margin-top:0">${esc(t('srv.urls.hint'))}</p>${urls}
    <h3>🛰️ ${esc(t('srv.ts.title'))}</h3>${tailscale}
    <h3>⚙️ ${esc(t('srv.svc.title'))}</h3>${service}
    <h3>🔑 ${esc(t('srv.code.title'))}</h3><p class="note" style="margin-top:0">${esc(t('srv.code.hint', { code: o.accessCode }))}${features.ipad ? ` <button type="button" class="ghost" data-srv="ipad">📱 ${esc(t('srv.code.qr'))}</button>` : ''}</p>`);
}

// ---------- people ----------

function renderSrvPeople() {
  const box = $('#srv-body');
  const s = state.srv;
  const me = s.me || {};
  const you = s.overview?.you || {};
  const admin = !s.denied;
  const signedIn = me.who && !me.here ? `<div class="box srv-signed"><span>${me.secure ? '🔒' : '👤'} ${esc(t('srv.me.signedIn', { name: me.who.name, role: srvRole(me.who.role) }))}${me.secure ? '' : ` · <span class="note">${esc(t('login.notSecure'))}</span>`}</span><button type="button" data-srv="sign-out">🚪 ${esc(t('srv.signOut'))}</button></div>` : '';
  const mine = me.who?.kind === 'user' ? `<h3>🙂 ${esc(t('srv.me.title', { name: me.who.name }))}</h3>
    <form id="srv-pw-form" class="box srv-form" autocomplete="off">
      <b>${esc(t('srv.me.password'))}</b>
      <div class="srv-grid2"><label>${esc(t('srv.me.old'))}<input type="password" name="old" autocomplete="current-password" required /></label><label>${esc(t('srv.me.new'))}<input type="password" name="password" autocomplete="new-password" minlength="8" required /></label></div>
      <div class="row"><span class="note" style="margin:0">${esc(t('srv.me.pwHint'))}</span><button class="primary" type="submit">${esc(t('settings.save'))}</button></div>
    </form>
    <div class="box srv-form">
      <div class="row"><b>📲 ${esc(t('srv.me.twoStep'))}</b><span class="shrink">${me.twoStep ? `<span class="badge ok">${esc(t('srv.me.on'))}</span>` : `<span class="badge">${esc(t('srv.me.off'))}</span>`}</span></div>
      <p class="note">${esc(t('srv.me.twoStepHint'))}</p>
      ${s.twoStep ? `<div class="srv-2fa"><div class="srv-qr-img">${s.twoStep.qr}</div><div><p class="note">${esc(t('srv.me.scan'))}</p><code class="srv-fp">${esc(s.twoStep.secret.replace(/(.{4})/g, '$1 ').trim())}</code>
          <form id="srv-2fa-form" class="row" style="margin-top:8px"><input name="code" inputmode="numeric" maxlength="7" placeholder="123456" autocomplete="one-time-code" /><button class="primary" type="submit">${esc(t('srv.me.confirm'))}</button></form></div></div>`
        : me.twoStep ? `<form id="srv-2fa-off" class="row"><input type="password" name="password" placeholder="${esc(t('srv.me.old'))}" autocomplete="current-password" /><button type="submit">${esc(t('srv.me.turnOff'))}</button></form>`
          : `<div class="row"><span></span><button type="button" class="primary" data-srv="2fa-start">${esc(t('srv.me.turnOn'))}</button></div>`}
    </div>` : '';
  if (!admin || !s.users) {
    const out = me.signedIn === undefined ? `<p class="empty">${esc(t('local.checking'))}</p>` : '';
    setHtml(box, `${signedIn}${mine}${!admin ? (mine ? '' : `<p class="note">🔐 ${esc(t('srv.adminOnly'))}</p>`) : out}`);
    return;
  }
  const roles = ['viewer', 'operator', 'admin'];
  const users = s.users.length ? `<div class="srv-list">${s.users.map((u) => `<div class="box srv-user${u.disabled ? ' off' : ''}">
      <div class="row"><b>👤 ${esc(u.name)}</b><span class="shrink">${u.twoStep ? '<span class="badge ok">📲 2FA</span>' : ''} ${u.disabled ? `<span class="badge bad">${esc(t('srv.user.disabled'))}</span>` : ''}</span></div>
      <div class="note" style="margin:2px 0 6px">${esc(t('srv.user.last', { when: u.lastLoginAt ? relTime(u.lastLoginAt) : t('srv.never'), n: u.sessions }))}</div>
      <div class="row srv-btns">
        <select data-srv-role="${esc(u.id)}" aria-label="${esc(t('srv.user.role'))}">${roles.map((r) => `<option value="${r}" ${u.role === r ? 'selected' : ''}>${esc(srvRole(r))}</option>`).join('')}</select>
        <button type="button" data-srv="user-pw" data-id="${esc(u.id)}">🔑 ${esc(t('srv.user.pw'))}</button>
        <button type="button" data-srv="user-toggle" data-id="${esc(u.id)}" data-off="${u.disabled ? '0' : '1'}">${u.disabled ? `▶️ ${esc(t('srv.user.enable'))}` : `⏸ ${esc(t('srv.user.disable'))}`}</button>
        ${u.twoStep ? `<button type="button" data-srv="user-2fa" data-id="${esc(u.id)}">📲 ${esc(t('srv.user.reset2fa'))}</button>` : ''}
        <button type="button" class="ghost" data-srv="user-del" data-id="${esc(u.id)}">🗑</button>
      </div>
      ${s.confirm === `pw:${u.id}` ? `<form class="row srv-inline" data-srv-form="user-pw" data-id="${esc(u.id)}"><input type="password" name="password" minlength="8" placeholder="${esc(t('srv.me.new'))}" autocomplete="new-password" required /><button class="primary" type="submit">${esc(t('settings.save'))}</button></form>` : ''}
      ${s.confirm === `del:${u.id}` ? `<div class="row srv-inline"><span class="note" style="margin:0">${esc(t('srv.user.delConfirm', { name: u.name }))}</span><button type="button" data-srv="cancel">${esc(t('srv.cancel'))}</button><button type="button" class="danger" data-srv="user-del-yes" data-id="${esc(u.id)}">${esc(t('srv.delete'))}</button></div>` : ''}
    </div>`).join('')}</div>` : `<p class="note">${esc(t('srv.users.none'))}</p>`;
  const add = `<form id="srv-user-form" class="box srv-form" autocomplete="off">
    <b>➕ ${esc(t('srv.users.add'))}</b>
    <div class="srv-grid3">
      <label>${esc(t('login.name'))}<input name="name" maxlength="40" required autocapitalize="off" spellcheck="false" /></label>
      <label>${esc(t('login.password'))}<input type="password" name="password" minlength="8" required autocomplete="new-password" /></label>
      <label>${esc(t('srv.user.role'))}<select name="role">${roles.map((r) => `<option value="${r}" ${r === 'operator' ? 'selected' : ''}>${esc(srvRole(r))}</option>`).join('')}</select></label>
    </div>
    <div class="row"><span class="note" style="margin:0">${esc(t('srv.roles.hint'))}</span><button class="primary" type="submit">${esc(t('srv.users.addGo'))}</button></div>
  </form>`;
  const sessions = (s.sessions || []).length ? `<div class="table-wrap"><table class="records-table srv-table"><thead><tr><th>${esc(t('srv.sess.who'))}</th><th>${esc(t('srv.sess.device'))}</th><th>${esc(t('srv.sess.seen'))}</th><th></th></tr></thead><tbody>${s.sessions.map((x) => `<tr>
      <td>${esc(x.who)} <small class="note">${esc(srvRole(x.role))}</small>${x.current ? ` <span class="badge ok">${esc(t('srv.sess.this'))}</span>` : ''}</td>
      <td>${esc(x.device)}<br /><small class="note">${esc(x.ip)}</small></td>
      <td>${esc(relTime(x.lastSeenAt))}<br /><small class="note">${esc(t('srv.sess.until', { when: fmtDate(x.expiresAt, DATE_TIME) }))}</small></td>
      <td>${x.current ? '' : `<button type="button" class="ghost" data-srv="sess-end" data-id="${esc(x.id)}" title="${esc(t('srv.sess.end'))}">✕</button>`}</td></tr>`).join('')}</tbody></table></div>
      <div class="row"><span></span><button type="button" data-srv="sess-others">${esc(t('srv.sess.others'))}</button></div>` : `<p class="note">${esc(t('srv.sess.none'))}</p>`;
  const devices = (s.devices || []).length ? `<div class="srv-list">${s.devices.map((d) => `<div class="srv-device">
      <span>${d.kind === 'pc' ? '🖥️' : /iPad|iPhone|Android/.test(d.device) ? '📱' : '💻'}</span>
      <div><b>${esc(d.who)}</b> <small class="note">${esc(srvRole(d.role))}</small><br /><small class="note">${esc(d.device)} · ${esc(d.ip)}${d.secure ? ' · 🔒' : ''} · ${esc(relTime(d.since))}</small></div>
      ${d.kind === 'pc' || d.sessionId === you.sessionId ? '' : `<button type="button" class="ghost" data-srv="dev-end" data-id="${esc(d.id)}">${esc(t('srv.dev.end'))}</button>`}
    </div>`).join('')}</div>` : `<p class="note">${esc(t('srv.dev.none'))}</p>`;
  setHtml(box, `${signedIn}${mine}<h3>👥 ${esc(t('srv.users.title'))}</h3>${users}${add}${srvInvitesBox(roles)}
    <h3>📡 ${esc(t('srv.dev.title'))}</h3>${devices}
    <h3>🔐 ${esc(t('srv.sess.title'))}</h3>${sessions}`);
}

// ---------- API keys ----------

function srvExamples(key) {
  const base = srvBase();
  const k = key || 'ahq_…';
  return {
    curl: `curl ${base}/v1/chat/completions \\\n  -H "Authorization: Bearer ${k}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"qwen3:8b","messages":[{"role":"user","content":"Hello"}]}'`,
    python: `from openai import OpenAI\nclient = OpenAI(base_url="${base}/v1", api_key="${k}")\nr = client.chat.completions.create(model="qwen3:8b", messages=[{"role": "user", "content": "Hello"}])\nprint(r.choices[0].message.content)`,
    agent: `agent login ${base} --key ${k}\nagent run qwen3:8b`,
    ollama: `curl ${base}/ollama/api/chat -H "Authorization: Bearer ${k}" \\\n  -d '{"model":"qwen3:8b","messages":[{"role":"user","content":"Hello"}]}'`,
  };
}
function srvCode(examples) {
  return `<div class="srv-examples">${Object.entries(examples).map(([k, code]) => `<details${k === 'curl' ? ' open' : ''}><summary>${esc(t(`srv.ex.${k}`))}<button type="button" class="ghost icon" data-srv="copy" data-text="${esc(code)}" title="${esc(t('srv.copy'))}">📋</button></summary><pre><code>${esc(code)}</code></pre></details>`).join('')}</div>`;
}

function renderSrvKeys() {
  const box = $('#srv-body');
  const s = state.srv;
  if (!s.keys) return;
  const usage = new Map((s.gateway?.keys || []).map((k) => [k.id, k]));
  const roles = ['api', 'viewer', 'operator', 'admin'];
  const fresh = s.newKey ? `<div class="box srv-newkey">
      <b>🔑 ${esc(t('srv.key.made', { name: s.newKey.name }))}</b>
      <p class="note">${esc(t('srv.key.once'))}</p>
      <div class="row"><code class="srv-fp srv-secret">${esc(s.newKey.key)}</code><button type="button" class="primary" data-srv="copy" data-text="${esc(s.newKey.key)}">📋 ${esc(t('srv.copy'))}</button></div>
      ${srvCode(srvExamples(s.newKey.key))}
      <div class="row"><span></span><button type="button" data-srv="key-done">${esc(t('srv.key.done'))}</button></div>
    </div>` : '';
  const form = `<form id="srv-key-form" class="box srv-form" autocomplete="off">
    <b>➕ ${esc(t('srv.key.new'))}</b>
    <div class="srv-grid2">
      <label>${esc(t('srv.key.name'))}<input name="name" maxlength="60" required placeholder="${esc(t('srv.key.namePh'))}" /></label>
      <label>${esc(t('srv.user.role'))}<select name="role">${roles.map((r) => `<option value="${r}">${esc(srvRole(r))}</option>`).join('')}</select></label>
    </div>
    <label>${esc(t('srv.key.models'))}<input name="models" placeholder="qwen3:8b, gpt-oss" spellcheck="false" /></label>
    <div class="srv-grid3">
      <label>${esc(t('srv.key.rpm'))}<input name="rpm" type="number" min="0" placeholder="0 = ${esc(t('srv.key.noLimit'))}" /></label>
      <label>${esc(t('srv.key.daily'))}<input name="dailyTokens" type="number" min="0" placeholder="0 = ${esc(t('srv.key.noLimit'))}" /></label>
      <label>${esc(t('srv.key.days'))}<input name="days" type="number" min="0" max="3650" placeholder="0 = ${esc(t('srv.key.never'))}" /></label>
    </div>
    <div class="row"><span class="note" style="margin:0">${esc(t('srv.key.roleHint'))}</span><button class="primary" type="submit">${esc(t('srv.key.create'))}</button></div>
  </form>`;
  const list = s.keys.length ? `<div class="srv-list">${s.keys.map((k) => {
    const u = usage.get(k.id);
    return `<div class="box srv-key${k.expired ? ' off' : ''}">
      <div class="row"><b>🔑 ${esc(k.name)}</b><span class="shrink"><span class="badge">${esc(srvRole(k.role))}</span>${k.expired ? ` <span class="badge bad">${esc(t('srv.key.expired'))}</span>` : ''}</span></div>
      <div class="note srv-keymeta"><code>${esc(k.prefix)}</code> · ${esc(t('srv.key.by', { who: k.owner || k.createdBy || '–', when: fmtDate(k.createdAt, DATE_TIME) }))}${k.expiresAt ? ` · ${esc(t('srv.key.until', { when: fmtDate(k.expiresAt, DATE_TIME) }))}` : ''}</div>
      <div class="note srv-keymeta">${k.models.length ? `🧠 ${esc(k.models.join(', '))} · ` : ''}${k.rpm ? `⏱ ${esc(t('srv.key.rpmN', { n: k.rpm }))} · ` : ''}${k.dailyTokens ? `🎫 ${esc(t('srv.key.dailyN', { n: fmtTokens(k.dailyTokens) }))} · ` : ''}${k.lastUsedAt ? esc(t('srv.key.used', { when: relTime(k.lastUsedAt), ip: k.lastIp, device: k.lastUa })) : esc(t('srv.key.unused'))}</div>
      ${u ? `<div class="note srv-keymeta">📊 ${esc(t('srv.key.usage', { requests: u.requests, tokens: fmtTokens(u.input + u.output), today: fmtTokens(u.today) }))}</div>` : ''}
      ${k.dailyTokens && u ? srvMeter(u.today / k.dailyTokens) : ''}
      ${s.confirm === `key:${k.id}` ? `<div class="row srv-inline"><span class="note" style="margin:0">${esc(t('srv.key.revokeConfirm'))}</span><button type="button" data-srv="cancel">${esc(t('srv.cancel'))}</button><button type="button" class="danger" data-srv="key-revoke-yes" data-id="${esc(k.id)}">${esc(t('srv.key.revoke'))}</button></div>`
        : `<div class="row"><span></span><button type="button" class="ghost" data-srv="key-revoke" data-id="${esc(k.id)}">🗑 ${esc(t('srv.key.revoke'))}</button></div>`}
    </div>`;
  }).join('')}</div>` : `<p class="note">${esc(t('srv.key.none'))}</p>`;
  setHtml(box, `${fresh}${form}<h3>🔑 ${esc(t('srv.key.list'))}</h3>${list}`);
}

// ---------- the model gateway ----------

function renderSrvGateway() {
  const box = $('#srv-body');
  const g = state.srv.gateway;
  if (!g) return;
  const st = g.settings;
  const base = srvBase();
  const form = `<form id="srv-gw-form" class="box srv-form">
    <label class="ability" style="margin:0"><input type="checkbox" name="on" ${st.on ? 'checked' : ''} /><span>🚪 ${esc(t('srv.gw.on'))}<small>${esc(t('srv.gw.onHint'))}</small></span></label>
    <div class="srv-grid2">
      <label>${esc(t('srv.gw.parallel'))}<input name="parallel" type="number" min="1" max="64" value="${esc(st.parallel)}" /></label>
      <label>${esc(t('srv.gw.queue'))}<input name="queue" type="number" min="0" max="1000" value="${esc(st.queue)}" /></label>
    </div>
    <label class="ability" style="margin:6px 0 0"><input type="checkbox" name="cors" ${st.cors ? 'checked' : ''} /><span>${esc(t('srv.gw.cors'))}<small>${esc(t('srv.gw.corsHint'))}</small></span></label>
    <div class="row" style="margin-top:8px"><span></span><button class="primary" type="submit">${esc(t('settings.save'))}</button></div>
  </form>`;
  const tiles = `<div class="srv-tiles">
    <div class="stat-tile"><b>${esc(String(g.active))}</b><span>${esc(t('srv.gw.active'))}</span></div>
    <div class="stat-tile"><b>${esc(String(g.waiting))}</b><span>${esc(t('srv.gw.waiting'))}</span></div>
    <div class="stat-tile"><b>${esc(String(g.lastMinute))}</b><span>${esc(t('srv.gw.minute'))}</span></div>
    <div class="stat-tile"><b>${esc(String(g.served))}</b><span>${esc(t('srv.gw.served'))}</span></div>
  </div>`;
  const ends = `<div class="srv-urls">
    <div class="srv-url"><span class="badge">OpenAI</span><code>${esc(base)}/v1</code><button type="button" class="ghost icon" data-srv="copy" data-text="${esc(`${base}/v1`)}">📋</button></div>
    <div class="srv-url"><span class="badge">Ollama</span><code>${esc(base)}/ollama</code><button type="button" class="ghost icon" data-srv="copy" data-text="${esc(`${base}/ollama`)}">📋</button></div>
  </div>`;
  const chart = g.days.some((d) => d.requests) ? barChart(g.days, { value: (d) => d.requests, label: (d) => `${d.date}: ${t('srv.gw.dayTip', { requests: d.requests, tokens: fmtTokens(d.tokens), errors: d.errors })}`, format: (v) => String(Math.round(v)), fitWidth: box.clientWidth || panel.clientWidth - 40 }) : `<p class="note">${esc(t('srv.gw.noneYet'))}</p>`;
  const keys = g.keys.length ? `<div class="table-wrap"><table class="records-table"><thead><tr><th>${esc(t('srv.gw.who'))}</th><th>${esc(t('srv.gw.requests'))}</th><th>${esc(t('usage.tokens'))}</th><th>${esc(t('srv.gw.today'))}</th><th>⚠️</th></tr></thead><tbody>${g.keys.map((k) => `<tr><td>${esc(k.name)}</td><td>${k.requests}</td><td>${esc(fmtTokens(k.input + k.output))}</td><td>${esc(fmtTokens(k.today))}</td><td>${k.errors}</td></tr>`).join('')}</tbody></table></div>` : '';
  const recent = g.recent.length ? `<div class="table-wrap"><table class="records-table srv-table"><thead><tr><th>${esc(t('srv.gw.when'))}</th><th>${esc(t('srv.gw.who'))}</th><th>${esc(t('srv.gw.what'))}</th><th>${esc(t('usage.tokens'))}</th><th>ms</th></tr></thead><tbody>${g.recent.map((r) => `<tr class="${r.status >= 400 ? 'bad' : ''}">
      <td>${esc(clockTime(r.at))}</td><td>${esc(r.who)}<br /><small class="note">${esc(r.ip)}</small></td>
      <td style="text-align:left"><code>${esc(r.route)}</code><br /><small class="note">${esc(r.model || '')} · ${esc(String(r.status))}${r.aborted ? ` · ${esc(t('srv.gw.aborted'))}` : ''}${r.pc ? ` · ⚡ ${esc(r.pc)}` : ''}</small></td>
      <td>${esc(fmtTokens(r.input))} / ${esc(fmtTokens(r.output))}</td><td>${esc(String(r.ms))}</td></tr>`).join('')}</tbody></table></div>` : '';
  setHtml(box, `<p class="note" style="margin-top:0">${esc(t('srv.gw.hint'))}</p>${form}${tiles}
    <h3>🔌 ${esc(t('srv.gw.endpoints'))}</h3>${ends}${srvCode(srvExamples(''))}
    <p class="note">${esc(t('srv.gw.keysHint'))}</p>
    <h3>📊 ${esc(t('srv.gw.days'))}</h3>${chart}
    ${keys ? `<h3>🔑 ${esc(t('srv.gw.perKey'))}</h3>${keys}` : ''}
    ${recent ? `<h3>🕘 ${esc(t('srv.gw.recent'))}</h3>${recent}` : ''}`);
  bindChartTips(box);
}

// ---------- ⚡ power: other PCs run this one's agents too ----------

const srvTps = (v) => (v ? `${v >= 10 ? Math.round(v) : v.toFixed(1)} tok/s` : '–');
function srvHw(hw) {
  if (!hw) return '';
  const gpu = (hw.gpus || []).map((g) => `${g.name}${g.vramGB ? ` · ${g.vramGB} GB` : ''}`).join(', ');
  return [gpu ? `🎮 ${gpu}` : '', hw.cores ? `🧮 ${t('srv.pw.cores', { n: hw.cores })}` : '', hw.ramGB ? `🧠 ${hw.ramGB} GB` : '', hw.os || ''].filter(Boolean).join(' · ');
}
// a PC's card: this one, another Agent HQ, or an Ollama by its address
function srvPcCard(w, team, { local = false } = {}) {
  const s = state.srv;
  const has = team && (w.models || []).some((m) => m === team || m === `${team}:latest`);
  const pull = (w.pulls || []).find((x) => x.model === team);
  const st = local ? (w.ready ? ['ok', t('srv.pw.st.online')] : ['bad', t('srv.pw.st.notReady')])
    : w.paused ? ['', `⏸️ ${t('srv.pw.st.paused')}`]
    : !w.online ? ['bad', t('srv.pw.st.offline')]
    : !w.ready ? ['bad', w.error ? t(w.error) : t('srv.pw.st.notReady')]
    : w.busy ? ['live', t('srv.pw.st.busy', { n: w.busy })] : ['ok', t('srv.pw.st.online')];
  const model = !team ? '' : has ? `<span class="badge ok">✅ ${esc(modelName(team))}</span>` : pull ? `<span class="badge live">⬇️ ${esc(modelName(team))} ${esc(String(pull.pct || 0))}%</span>` : `<span class="badge bad" title="${esc(t('srv.pw.noModelHint'))}">⛔ ${esc(modelName(team))}</span>`;
  const speed = w.speed?.[team];
  const day = (w.history || []).reduce((a, h) => ({ steps: a.steps + h.steps, tokens: a.tokens + h.tokens }), { steps: 0, tokens: 0 });
  const facts = [
    `${t('srv.pw.places')}: <b>${esc(String(w.slots ?? 0))}</b>`,
    `${t('srv.pw.speed')}: <b>${esc(srvTps(speed))}</b>`,
    `${t('srv.pw.done')}: <b>${esc(String(w.done || 0))}</b>`,
    w.tokens ? `${t('usage.tokens')}: <b>${esc(fmtTokens(w.tokens))}</b>` : '',
    day.steps ? esc(t('srv.pw.day', { steps: day.steps, tokens: fmtTokens(day.tokens) })) : '',
    !local && w.online && w.onlineSince ? esc(t('srv.pw.upFor', { time: duration(Date.now() - w.onlineSince) })) : '',
    !local && w.lastSeen && !w.online ? esc(t('srv.pw.seen', { when: relTime(w.lastSeen) })) : '',
    !local && (w.ip || w.url) ? `<code>${esc(w.url || w.ip)}</code>` : '',
  ].filter(Boolean);
  const confirm = s.confirm === `pool-rm:${w.id}`;
  const actions = local ? '' : confirm
    ? `<div class="row srv-btns"><span class="note" style="margin:0">${esc(t(w.kind === 'ollama' ? 'srv.pw.removeOllamaSure' : 'srv.pw.removeSure', { name: w.name }))}</span><button type="button" data-srv="cancel">${esc(t('srv.cancel'))}</button><button type="button" class="danger" data-srv="pool-rm-yes" data-id="${esc(w.id)}">${esc(t('srv.pw.remove'))}</button></div>`
    : `<form class="row srv-btns" data-srv-form="pool-places" data-id="${esc(w.id)}">
        <button type="button" data-srv="pool-pause" data-id="${esc(w.id)}" data-on="${w.paused ? '0' : '1'}">${w.paused ? `▶️ ${esc(t('srv.pw.resume'))}` : `⏸️ ${esc(t('srv.pw.pause'))}`}</button>
        ${w.kind === 'ollama' ? '' : `<label class="srv-places">${esc(t('srv.pw.placesMax'))}<input name="slots" type="number" min="0" max="16" value="${esc(String(w.slotsSet || 0))}" title="${esc(t('srv.pw.placesHint'))}" /></label><button type="submit">${esc(t('settings.save'))}</button>`}
        ${!w.online && w.canWake ? `<button type="button" data-srv="pool-wake" data-id="${esc(w.id)}" title="${esc(t('srv.pw.wakeHint'))}">⏰ ${esc(t('srv.pw.wake'))}</button>` : ''}
        <button type="button" class="ghost" data-srv="pool-rm" data-id="${esc(w.id)}">🗑️ ${esc(t('srv.pw.remove'))}</button>
      </form>`;
  // what it writes right now: whose step, which model, for how long
  const running = (w.running || []).length ? `<ul class="srv-running">${w.running.map((r) => `<li><span class="dot live"></span>${esc(r.label || t('srv.pw.someone'))} · <code>${esc(modelName(r.model || ''))}</code>${r.path && r.path !== '/api/chat' ? ` · <code>${esc(r.path)}</code>` : ''} · ${esc(duration(Date.now() - (r.since || Date.now())))}</li>`).join('')}</ul>` : '';
  const note = !local && w.online && w.note ? `<p class="note srv-keymeta">ℹ️ ${esc(t(w.note, { n: w.ownBusy || 0 }))}</p>` : '';
  return `<div class="box srv-pc${local ? ' here' : ''}${w.paused || (!local && !w.online) ? ' off' : ''}">
    <div class="row"><b>${local ? '🏠' : w.kind === 'ollama' ? '🦙' : '🖥️'} ${esc(w.name || t('srv.pw.thisPc'))}</b><span class="shrink">${local ? `<span class="badge violet">${esc(t('srv.pw.thisPc'))}</span>` : `<span class="badge">${w.kind === 'ollama' ? 'Ollama' : 'Agent HQ'}</span>`} <span class="badge ${st[0]}">${esc(st[1])}</span> ${model}</span></div>
    ${srvHw(w.hw) ? `<p class="note srv-keymeta">${esc(srvHw(w.hw))}</p>` : ''}
    <p class="note srv-keymeta">${facts.join(' · ')}</p>
    ${note}${running}
    ${actions}
  </div>`;
}
// The last 24 hours, hour by hour: steps on this PC and on the helpers.
function srvPowerChart(p, width) {
  const local = p.local.history || [];
  if (!local.length) return '';
  const hours = local.map((h, i) => {
    const away = (p.workers || []).reduce((a, w) => a + (w.history?.[i]?.steps || 0), 0);
    const awayTokens = (p.workers || []).reduce((a, w) => a + (w.history?.[i]?.tokens || 0), 0);
    return { at: h.at, local: h.steps, cloud: away, tokens: h.tokens + awayTokens };
  });
  if (!hours.some((h) => h.local || h.cloud)) return `<p class="note">${esc(t('srv.pw.chartNone'))}</p>`;
  return `${barChart(hours, { stacked: ['local', 'cloud'], label: (h) => `${clockTime(h.at)}: ${t('srv.pw.chartTip', { here: h.local, away: h.cloud, tokens: fmtTokens(h.tokens) })}`, format: (v) => String(Math.round(v)), fitWidth: width, xlabel: (h) => clockTime(h.at) })}
    <p class="note srv-legend"><span class="dot live"></span>${esc(t('srv.pw.thisPc'))} <span class="dot violet"></span>${esc(t('srv.pw.helpers'))}</p>`;
}
// The speed test: one short answer on every PC, timed.
function srvMeasureBox(p, team) {
  const m = p.measuring;
  const last = p.measured;
  const best = last ? Math.max(...last.results.map((r) => r.tps || 0), 0) : 0;
  const rows = last ? [...last.results].sort((a, b) => (b.tps || 0) - (a.tps || 0)).map((r) => `<tr class="${r.error ? 'bad' : ''}">
      <td style="text-align:left">${r.id === 'local' ? '🏠' : '🖥️'} ${esc(r.name || t('srv.pw.thisPc'))}</td>
      <td>${r.tps ? `<b>${esc(srvTps(r.tps))}</b><div class="srv-meter speed"><span style="width:${Math.max(3, Math.round((best ? r.tps / best : 0) * 100))}%"></span></div>` : esc(r.error ? (r.error.startsWith('pool.') ? t(r.error) : r.error) : '–')}</td>
      <td>${r.ms ? esc(duration(r.ms)) : '–'}${r.loadMs > 1500 ? `<br /><small class="note">${esc(t('srv.pw.loaded', { time: duration(r.loadMs) }))}</small>` : ''}</td></tr>`).join('') : '';
  return `<form id="srv-pool-measure" class="box srv-form">
    <b>⏱️ ${esc(t('srv.pw.measure'))}</b>
    <p class="note">${esc(t('srv.pw.measureHint'))}</p>
    <div class="row srv-btns"><input name="model" value="${esc(team)}" placeholder="${esc(t('srv.pw.measureModel'))}" spellcheck="false" autocomplete="off" style="flex:1;min-width:0" /><button class="primary" type="submit" ${m ? 'disabled' : ''}>⏱️ ${esc(t(m ? 'srv.pw.measuring' : 'srv.pw.measureGo', m ? { done: m.done, total: m.total } : {}))}</button></div>
    ${last ? `<p class="note">${esc(t('srv.pw.measured', { model: modelName(last.model), when: relTime(last.at) }))}</p>
      <div class="table-wrap"><table class="records-table"><thead><tr><th style="text-align:left">${esc(t('srv.pw.pc'))}</th><th>${esc(t('srv.pw.speed'))}</th><th>${esc(t('srv.pw.took'))}</th></tr></thead><tbody>${rows}</tbody></table></div>` : ''}
  </form>`;
}
function renderSrvPower() {
  const box = $('#srv-body');
  const s = state.srv;
  const p = s.pool;
  if (!p) return;
  const team = p.local.model || '';
  const helpers = p.workers || [];
  const up = helpers.filter((w) => w.online && w.ready && !w.paused);
  const places = (p.local.slots || 0) + up.reduce((a, w) => a + (w.slots || 0), 0);
  const lentDone = helpers.reduce((a, w) => a + (w.done || 0), 0);
  const lentTokens = helpers.reduce((a, w) => a + (w.tokens || 0), 0);
  const fastest = [p.local.speed?.[team] || 0, ...helpers.map((w) => w.speed?.[team] || 0)].reduce((a, b) => Math.max(a, b), 0);
  const tiles = `<div class="srv-tiles">
    <div class="stat-tile"><b>${esc(`${up.length + 1} / ${helpers.length + 1}`)}</b><span>${esc(t('srv.pw.pcsOnline'))}</span></div>
    <div class="stat-tile"><b>${esc(String(places))}</b><span>${esc(t('srv.pw.placesAll', { here: p.local.slots || 0 }))}</span></div>
    <div class="stat-tile"><b>${esc(String(lentDone))}</b><span>${esc(t('srv.pw.stepsElsewhere', { tokens: fmtTokens(lentTokens) }))}</span></div>
    <div class="stat-tile"><b>${esc(srvTps(fastest))}</b><span>${esc(t('srv.pw.fastest', { model: team ? modelName(team) : '–' }))}</span></div>
  </div>`;
  const mode = p.mode || 'fastest';
  const onForm = `<form id="srv-pool-form" class="box srv-form">
    <label class="ability" style="margin:0"><input type="checkbox" name="on" ${p.on ? 'checked' : ''} /><span>⚡ ${esc(t('srv.pw.on'))}<small>${esc(t('srv.pw.onHint'))}</small></span></label>
    <fieldset class="srv-modes"><legend>${esc(t('srv.pw.mode'))}</legend>
      ${['fastest', 'helpers', 'here'].map((m) => `<label class="ability"><input type="radio" name="mode" value="${m}" ${mode === m ? 'checked' : ''} /><span>${esc(t(`srv.pw.mode.${m}`))}<small>${esc(t(`srv.pw.mode.${m}Hint`))}</small></span></label>`).join('')}
    </fieldset>
    <label class="ability"><input type="checkbox" name="notify" ${p.notify ? 'checked' : ''} /><span>🔔 ${esc(t('srv.pw.notify'))}<small>${esc(t(p.notifyReady ? 'srv.pw.notifyHint' : 'srv.pw.notifyNoUrl'))}</small></span></label>
    <div class="row" style="margin-top:8px"><span class="note" style="margin:0">${esc(t('srv.pw.reachHint'))}</span><button class="primary" type="submit">${esc(t('settings.save'))}</button></div>
  </form>`;
  const list = `<div class="srv-list">${srvPcCard({ ...p.local, id: 'local' }, team, { local: true })}${helpers.map((w) => srvPcCard(w, team)).join('')}</div>`;
  // a join key for another PC (shown once)
  const key = s.poolKey && s.poolKey.expiresAt > Date.now() ? `<div class="box srv-newkey">
      <b>🔗 ${esc(t('srv.pw.keyMade', { time: clockTime(s.poolKey.expiresAt) }))}</b>
      <div class="row"><code class="srv-fp srv-secret">${esc(s.poolKey.key)}</code><button type="button" class="primary" data-srv="copy" data-text="${esc(s.poolKey.key)}">📋 ${esc(t('srv.copy'))}</button></div>
      <ol class="note srv-steps"><li>${esc(t('srv.pw.step1'))}</li><li>${esc(t('srv.pw.step2'))}</li><li>${esc(t('srv.pw.step3'))}</li></ol>
      <div class="srv-url"><span class="badge">CLI</span><code>agent join ${esc(s.poolKey.key)}</code><button type="button" class="ghost icon" data-srv="copy" data-text="${esc(`agent join ${s.poolKey.key}`)}">📋</button></div>
      <div class="row"><span></span><button type="button" data-srv="pool-key-done">${esc(t('srv.key.done'))}</button></div>
    </div>` : '';
  const add = `<div class="box srv-form">
    <b>➕ ${esc(t('srv.pw.add'))}</b>
    <p class="note">${esc(t('srv.pw.addHint'))}</p>
    ${p.open ? '' : `<p class="note bad">⚠️ ${esc(t('srv.pw.notOpen'))}</p>`}
    <p class="note">🔒 ${esc(t(p.secure ? 'srv.pw.secure' : 'srv.pw.notSecure'))}</p>
    <div class="row srv-btns"><button type="button" class="primary" data-srv="pool-key" ${p.open && p.on ? '' : 'disabled'}>🔗 ${esc(t('srv.pw.makeKey'))}</button></div>
    ${key}
  </div>`;
  const ollama = `<form id="srv-pool-ollama-form" class="box srv-form">
    <b>🦙 ${esc(t('srv.pw.ollama'))}</b>
    <p class="note">${esc(t('srv.pw.ollamaHint'))}</p>
    <div class="srv-grid2">
      <label>${esc(t('srv.pw.ollamaUrl'))}<input name="url" required placeholder="http://192.168.1.20:11434" spellcheck="false" autocomplete="off" /></label>
      <label>${esc(t('srv.pw.ollamaName'))}<input name="name" maxlength="40" placeholder="${esc(t('srv.pw.ollamaNamePh'))}" /></label>
      <label>${esc(t('srv.pw.places'))}<input name="slots" type="number" min="1" max="16" value="1" /></label>
    </div>
    <div class="row" style="margin-top:8px"><span></span><button class="primary" type="submit">${esc(t('srv.pw.ollamaAdd'))}</button></div>
  </form>`;
  // this PC lending its power to another one
  const l = p.lend || {};
  const lend = l.joined ? `<div class="box srv-form">
      <div class="row"><b>🤝 ${esc(t('srv.pw.lendingTo', { name: l.mother || l.url }))}</b><span class="shrink">${l.secure ? '<span class="badge ok">🔒 HTTPS</span>' : ''} <span class="badge ${l.paused ? '' : l.connected ? 'ok' : 'bad'}">${esc(l.paused ? t('srv.pw.st.paused') : l.connected ? t('srv.pw.connected') : l.error ? `${t('srv.pw.notConnected')}: ${t(l.error)}` : t('srv.pw.notConnected'))}</span></span></div>
      <p class="note srv-keymeta"><code>${esc(l.url)}</code> · ${esc(t('srv.pw.lent', { done: l.done || 0, tokens: fmtTokens(l.tokens || 0), now: (l.running || []).length }))}${l.ready ? '' : ` · ⚠️ ${esc(t('pool.aiDown'))}`}${l.motherPaused ? ` · ${esc(t('srv.pw.motherPaused'))}` : ''}</p>
      <form id="srv-lend-edit" class="srv-form">
        <label class="ability" style="margin:0"><input type="checkbox" name="paused" ${l.paused ? 'checked' : ''} /><span>⏸️ ${esc(t('srv.pw.lendPause'))}<small>${esc(t('srv.pw.lendPauseHint'))}</small></span></label>
        <label class="ability"><input type="checkbox" name="allowPull" ${l.allowPull ? 'checked' : ''} /><span>⬇️ ${esc(t('srv.pw.allowPull'))}<small>${esc(t('srv.pw.allowPullHint'))}</small></span></label>
        <div class="srv-grid2"><label>${esc(t('srv.pw.lendPlaces'))}<input name="slots" type="number" min="0" max="16" value="${esc(String(l.slotsSet || 0))}" title="${esc(t('srv.pw.lendPlacesHint'))}" /></label></div>
        <label class="ability"><input type="checkbox" name="ownFirst" ${l.ownFirst !== false ? 'checked' : ''} /><span>🏠 ${esc(t('srv.pw.ownFirst'))}<small>${esc(t('srv.pw.ownFirstHint'))}</small></span></label>
        <label class="ability"><input type="checkbox" name="hoursOn" ${l.hours?.on ? 'checked' : ''} /><span>🕘 ${esc(t('srv.pw.hours'))}<small>${esc(t('srv.pw.hoursHint'))}</small></span></label>
        <div class="srv-hours">
          <label>${esc(t('srv.pw.from'))}<input name="from" type="time" value="${esc(l.hours?.from || '18:00')}" /></label>
          <label>${esc(t('srv.pw.to'))}<input name="to" type="time" value="${esc(l.hours?.to || '08:00')}" /></label>
          <div class="srv-days">${[1, 2, 3, 4, 5, 6, 0].map((d) => `<label><input type="checkbox" name="day" value="${d}" ${(l.hours?.days || [0, 1, 2, 3, 4, 5, 6]).includes(d) ? 'checked' : ''} /><span>${esc(srvDayName(d))}</span></label>`).join('')}</div>
        </div>
        ${l.note ? `<p class="note">ℹ️ ${esc(t(l.note, { n: l.ownBusy || 0 }))} · ${esc(t('srv.pw.lendingNow', { n: l.slots, of: l.offered }))}</p>` : ''}
        <div class="row srv-btns" style="margin-top:8px">${s.confirm === 'lend-leave' ? `<span class="note" style="margin:0">${esc(t('srv.pw.leaveSure'))}</span><button type="button" data-srv="cancel">${esc(t('srv.cancel'))}</button><button type="button" class="danger" data-srv="lend-leave-yes">${esc(t('srv.pw.leave'))}</button>` : `<button type="button" class="ghost" data-srv="lend-leave">🚪 ${esc(t('srv.pw.leave'))}</button><span></span><button class="primary" type="submit">${esc(t('settings.save'))}</button>`}</div>
      </form>
    </div>` : `<form id="srv-lend-form" class="box srv-form">
      ${l.removed ? `<p class="note bad">${esc(t('srv.pw.wasRemoved'))}</p>` : ''}
      <p class="note">${esc(t('srv.pw.lendHint'))}</p>
      <label>${esc(t('srv.pw.joinKey'))}<textarea name="key" rows="3" required spellcheck="false" placeholder="HQJ1.…"></textarea></label>
      <div class="srv-grid2"><label>${esc(t('srv.pw.lendPlaces'))}<input name="slots" type="number" min="0" max="16" value="0" title="${esc(t('srv.pw.lendPlacesHint'))}" /></label></div>
      <label class="ability"><input type="checkbox" name="allowPull" checked /><span>⬇️ ${esc(t('srv.pw.allowPull'))}<small>${esc(t('srv.pw.allowPullHint'))}</small></span></label>
      <div class="row" style="margin-top:8px"><span></span><button class="primary" type="submit">🤝 ${esc(t('srv.pw.join'))}</button></div>
    </form>`;
  setHtml(box, `<p class="note" style="margin-top:0">${esc(t('srv.pw.hint'))}</p>
    <p class="note">👁️ ${esc(t('srv.pw.privacy'))}</p>
    ${onForm}${tiles}
    <h3>🖥️ ${esc(t('srv.pw.pcs'))}</h3>${list}
    <h3>📊 ${esc(t('srv.pw.chart'))}</h3>${srvPowerChart(p, box.clientWidth || panel.clientWidth - 40)}
    ${srvMeasureBox(p, team)}
    ${add}${ollama}
    <h3>🤝 ${esc(t('srv.pw.lend'))}</h3>${lend}
    <p class="note">⌨️ <code>agent pool</code> · <code>agent pool key</code> · <code>agent pool measure</code> · <code>agent pool mode fastest|helpers|here</code> · <code>agent pool wake PC</code> · <code>agent join KEY</code> · <code>agent leave</code></p>`);
  bindChartTips(box);
}
// a weekday's short name in the page's language (0 = Sunday)
function srvDayName(d) {
  return new Date(2024, 0, 7 + d).toLocaleDateString(document.documentElement.lang || undefined, { weekday: 'short' });
}

// 🔗 invite links: a person makes their own account (their own name and
// password), with the role chosen here; nobody sends a password around
function srvInvitesBox(roles) {
  const s = state.srv;
  const fresh = s.newInvite;
  const made = fresh ? `<div class="box srv-newkey">
      <b>🔗 ${esc(t('srv.inv.made', { role: srvRole(fresh.role), when: fmtDate(fresh.expiresAt, DATE_TIME) }))}</b>
      <p class="note">${esc(t('srv.inv.madeHint'))}</p>
      ${(fresh.links.length ? fresh.links : [`${location.origin}/login.html?invite=${fresh.code}`]).slice(0, 4).map((l) => `<div class="srv-url"><code class="srv-secret">${esc(l)}</code><button type="button" class="ghost icon" data-srv="copy" data-text="${esc(l)}">📋</button></div>`).join('')}
      <div class="row"><span></span><button type="button" data-srv="invite-done">${esc(t('srv.key.done'))}</button></div>
    </div>` : '';
  const list = (s.invites || []).length ? `<div class="srv-list">${s.invites.map((i) => `<div class="srv-device"><span>🔗</span>
      <div><b>${esc(srvRole(i.role))}</b>${i.note ? ` · ${esc(i.note)}` : ''}<br /><small class="note">${esc(t('srv.inv.row', { used: i.used, uses: i.uses, when: fmtDate(i.expiresAt, DATE_TIME), by: i.createdBy || '–' }))}${i.names.length ? ` · ${esc(i.names.join(', '))}` : ''}</small></div>
      <button type="button" class="ghost" data-srv="invite-revoke" data-id="${esc(i.id)}">${esc(t('srv.inv.revoke'))}</button></div>`).join('')}</div>` : '';
  return `<form id="srv-invite-form" class="box srv-form">
    <b>🔗 ${esc(t('srv.inv.title'))}</b>
    <p class="note">${esc(t('srv.inv.hint'))}</p>
    <div class="srv-grid3">
      <label>${esc(t('srv.user.role'))}<select name="role">${roles.map((r) => `<option value="${r}" ${r === 'operator' ? 'selected' : ''}>${esc(srvRole(r))}</option>`).join('')}</select></label>
      <label>${esc(t('srv.inv.days'))}<input name="days" type="number" min="1" max="30" value="7" /></label>
      <label>${esc(t('srv.inv.uses'))}<input name="uses" type="number" min="1" max="50" value="1" /></label>
    </div>
    <label>${esc(t('srv.inv.note'))}<input name="note" maxlength="60" placeholder="${esc(t('srv.inv.notePh'))}" /></label>
    <div class="row" style="margin-top:8px"><span class="note" style="margin:0">${esc(t('srv.inv.roleHint'))}</span><button class="primary" type="submit">🔗 ${esc(t('srv.inv.make'))}</button></div>
    ${made}${list}
  </form>`;
}

// 🛡️ the security check-up: each setting the way an attacker reads it, with a fix
function srvCheckupBox() {
  const c = state.srv.checkup;
  if (!c) return '';
  const icon = { ok: '✅', info: 'ℹ️', warn: '⚠️', bad: '⛔' };
  const items = c.items.map((i) => {
    const v = { ...i.vars };
    return `<div class="srv-check ${i.level}">
      <span aria-hidden="true">${icon[i.level]}</span>
      <div><b>${esc(t(`checkup.${i.id}.${i.level}`, v))}</b><br /><small class="note">${esc(t(`checkup.${i.id}.${i.level}Hint`, v))}</small></div>
      <span class="srv-check-do">${i.fix ? `<button type="button" class="${i.level === 'bad' ? 'primary' : ''}" data-srv="checkup-fix" data-id="${esc(i.fix)}">🛠️ ${esc(t(`checkup.fix.${i.fix}`))}</button>` : i.level !== 'ok' && i.tab && i.tab !== 'security' ? `<button type="button" class="ghost" data-srv-tab="${esc(i.tab)}">${esc(t('checkup.open'))} →</button>` : ''}</span>
    </div>`;
  }).join('');
  const problems = c.items.filter((i) => i.level === 'bad' || i.level === 'warn').length;
  return `<div class="box srv-checkup">
    <div class="row"><b>🛡️ ${esc(t('checkup.title'))}</b><span class="shrink"><span class="srv-score ${c.grade}">${esc(String(c.score))}<small>/100</small></span><button type="button" class="ghost" data-srv="checkup-again">↻</button></span></div>
    <p class="note" style="margin:4px 0 8px">${esc(t(`checkup.grade.${c.grade}`, { n: problems }))}</p>
    <div class="srv-checks">${items}</div>
  </div>`;
}

// ---------- security ----------

function renderSrvSecurity() {
  const box = $('#srv-body');
  const s = state.srv;
  const o = s.overview;
  if (!o) return;
  const st = o.settings;
  const you = o.you || {};
  const allow = `<form id="srv-allow-form" class="box srv-form">
    <b>🧱 ${esc(t('srv.sec.allow'))}</b>
    <p class="note">${esc(t('srv.sec.allowHint'))}</p>
    <textarea name="allow" rows="4" spellcheck="false" placeholder="192.168.1.0/24&#10;100.64.0.0/10">${esc(st.allow.join('\n'))}</textarea>
    <div class="row srv-btns"><button type="button" data-srv="preset" data-preset="lan">🏠 ${esc(t('srv.sec.presetLan'))}</button><button type="button" data-srv="preset" data-preset="tailscale">🛰️ Tailscale</button><button type="button" data-srv="preset" data-preset="">🌍 ${esc(t('srv.sec.presetAny'))}</button></div>
    <div class="row"><span class="note" style="margin:0">${esc(t('srv.sec.you', { ip: you.ip || '?' }))}</span><button class="primary" type="submit">${esc(t('settings.save'))}</button></div>
  </form>`;
  const switches = `<form id="srv-sec-form" class="box srv-form">
    <label class="ability" style="margin:0"><input type="checkbox" name="remoteAdmin" ${st.remoteAdmin ? 'checked' : ''} ${you.here ? '' : 'disabled'} /><span>⌨️ ${esc(t('srv.sec.remoteAdmin'))}<small>${esc(t(you.here ? 'srv.sec.remoteAdminHint' : 'srv.sec.remoteAdminHere'))}</small></span></label>
    <label class="ability"><input type="checkbox" name="notifyLogins" ${st.notifyLogins ? 'checked' : ''} /><span>🔔 ${esc(t('srv.sec.notify'))}<small>${esc(t('srv.sec.notifyHint'))}</small></span></label>
    <label class="ability"><input type="checkbox" name="metricsPublic" ${st.metricsPublic ? 'checked' : ''} /><span>📡 ${esc(t('srv.sec.metrics'))}<small>${esc(t('srv.sec.metricsHint'))}</small></span></label>
    <div class="row" style="margin-top:8px"><span></span><button class="primary" type="submit">${esc(t('settings.save'))}</button></div>
  </form>`;
  const locks = (s.lockouts || []).length ? `<div class="srv-list">${s.lockouts.map((l) => `<div class="srv-device"><span>🔒</span><div><b>${esc(l.ip)}</b>${l.name ? ` · ${esc(l.name)}` : ''}<br /><small class="note">${esc(t('srv.sec.lockedUntil', { when: clockTime(l.until) }))}</small></div><button type="button" class="ghost" data-srv="unlock" data-id="${esc(l.id)}">${esc(t('srv.sec.unlock'))}</button></div>`).join('')}</div>` : `<p class="note">${esc(t('srv.sec.noLocks'))}</p>`;
  const audit = (s.audit || []).length ? `<div class="srv-audit">${s.audit.map((e) => `<div class="srv-ev ${/failed|locked/.test(e.event) || e.status >= 400 ? 'bad' : ''}">
      <span class="when">${esc(fmtDate(e.at, DATE_TIME))}</span>
      <span class="what">${esc(t(`srv.ev.${e.event}`) === `srv.ev.${e.event}` ? e.event : t(`srv.ev.${e.event}`))}</span>
      <span class="who">${esc([e.who || e.name, e.ip, e.ua].filter(Boolean).join(' · '))}</span>
      ${e.path || e.detail ? `<span class="detail">${esc([e.method, e.path, e.status, e.detail].filter(Boolean).join(' '))}</span>` : ''}
    </div>`).join('')}</div>` : `<p class="note">${esc(t('srv.sec.noAudit'))}</p>`;
  setHtml(box, `${srvCheckupBox()}${allow}${switches}
    <h3>🔒 ${esc(t('srv.sec.locks'))}</h3>${locks}
    <h3>📜 ${esc(t('srv.sec.audit'))}</h3>
    <form id="srv-audit-form" class="row"><input name="q" value="${esc(s.auditQ)}" placeholder="${esc(t('srv.sec.auditPh'))}" /><button type="submit">🔎</button></form>
    ${audit}`);
}

// ---------- logs ----------

function renderSrvLogs() {
  const box = $('#srv-body');
  const s = state.srv;
  setHtml(box, `<div class="row srv-logbar">
      <div class="seg" role="radiogroup">${['app', 'ollama', 'audit'].map((f) => `<label><input type="radio" name="srv-log" value="${f}" ${s.logFile === f ? 'checked' : ''} /><span>${esc(t(`srv.log.${f}`))}</span></label>`).join('')}</div>
    </div>
    <div class="row srv-logbar"><input id="srv-log-filter" value="${esc(s.logFilter)}" placeholder="${esc(t('srv.log.filter'))}" /><label class="srv-auto"><input type="checkbox" id="srv-log-auto" ${s.logAuto ? 'checked' : ''} /> ${esc(t('srv.log.auto'))}</label><button type="button" data-srv="log-copy">📋</button></div>
    <pre id="srv-log" class="srv-log" tabindex="0"></pre>`);
  renderSrvLogText();
}
function renderSrvLogText() {
  const pre = $('#srv-log');
  const l = state.srv.logs;
  if (!pre) return;
  if (!l) {
    pre.textContent = t('local.checking');
    return;
  }
  const words = state.srv.logFilter.toLowerCase().split(/\s+/).filter(Boolean);
  const lines = l.lines.filter((x) => words.every((w) => x.toLowerCase().includes(w)));
  const atBottom = pre.scrollHeight - pre.scrollTop - pre.clientHeight < 40;
  pre.textContent = lines.length ? lines.join('\n') : t('srv.log.empty');
  if (atBottom || !pre.dataset.shown) pre.scrollTop = pre.scrollHeight;
  pre.dataset.shown = '1';
}

// ---------- what the buttons and forms do ----------

async function srvDo(fn, { reload = [], ok = '' } = {}) {
  try {
    const out = await fn();
    if (ok) toast(ok, { gold: true });
    await Promise.all(reload.map((w) => srvFetch(w, { quiet: true })));
    if (state.view.name === 'server') renderSrvBody();
    return out;
  } catch (err) {
    toast(`${t(err.message, err.vars || {})}${err.detail ? ` (${String(err.detail).slice(0, 140)})` : ''}`);
    return null;
  }
}

async function srvCopy(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast(t('srv.copied'));
  } catch {
    toast(text);
  }
}

panel.addEventListener('click', async (e) => {
  if (state.view.name !== 'server') return;
  const tab = e.target.closest('[data-srv-tab]');
  if (tab) {
    state.srv.tab = tab.dataset.srvTab;
    state.srv.confirm = '';
    // the check-up's "open" buttons also carry data-srv-tab, so match by name
    for (const b of panel.querySelectorAll('[role="tab"][data-srv-tab]')) {
      const on = b.dataset.srvTab === state.srv.tab;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', String(on));
    }
    renderSrvBody();
    srvLoad();
    return;
  }
  const b = e.target.closest('[data-srv]');
  if (!b) return;
  const s = state.srv;
  const id = b.dataset.id;
  const post = (path, body = {}) => api(path, { method: 'POST', body });
  switch (b.dataset.srv) {
    case 'cancel':
      s.confirm = '';
      return renderSrvBody();
    case 'copy':
      return srvCopy(b.dataset.text);
    case 'qr': {
      const holder = $(`#srv-qr-${b.dataset.i}`);
      const u = s.overview.reach.urls[Number(b.dataset.i)];
      if (!holder || !u) return;
      if (!holder.hidden) {
        holder.hidden = true;
        return;
      }
      try {
        const got = await api(`/api/server/qr?text=${encodeURIComponent(u.url)}`);
        holder.innerHTML = got.svg;
        holder.hidden = false;
      } catch (err) {
        toast(t(err.message));
      }
      return;
    }
    case 'open':
    case 'close':
      s.confirm = b.dataset.srv;
      return renderSrvBody();
    case 'open-yes':
    case 'close-yes':
      s.confirm = '';
      await srvDo(() => post('/api/server/open', { lan: b.dataset.srv === 'open-yes' }), { ok: t('srv.open.restarting') });
      return;
    case 'ca':
      return downloadFile('/api/server/tls/ca', 'agent-hq-ca.crt').catch((err) => toast(t(err.message)));
    case 'renew':
      return srvDo(() => post('/api/server/tls/renew'), { reload: ['overview'], ok: t('srv.tls.renewed') });
    case 'svc-install': {
      const out = await srvDo(() => post('/api/server/service/install'), { reload: ['overview'] });
      if (out) toast(out.ok ? t('srv.svc.installed') : t('srv.svc.failed', { detail: out.steps.filter((x) => !x.ok).map((x) => `${x.step}: ${x.detail}`).join('; ') }), { gold: out.ok });
      return;
    }
    case 'svc-remove':
      return srvDo(() => post('/api/server/service/remove'), { reload: ['overview'], ok: t('srv.svc.removed') });
    case 'autostart':
      return openSetup({ step: 'connect' });
    case 'ipad':
      return openIpadDialog();
    case '2fa-start':
      s.twoStep = await srvDo(() => post('/api/me/two-step/start'));
      return renderSrvBody();
    case 'user-pw':
      s.confirm = s.confirm === `pw:${id}` ? '' : `pw:${id}`;
      return renderSrvBody();
    case 'user-del':
      s.confirm = `del:${id}`;
      return renderSrvBody();
    case 'user-del-yes':
      s.confirm = '';
      return srvDo(() => api(`/api/server/users/${encodeURIComponent(id)}`, { method: 'DELETE' }), { reload: ['users', 'sessions'], ok: t('srv.user.deleted') });
    case 'user-toggle':
      return srvDo(() => api(`/api/server/users/${encodeURIComponent(id)}`, { method: 'PATCH', body: { disabled: b.dataset.off === '1' } }), { reload: ['users', 'sessions'] });
    case 'user-2fa':
      return srvDo(() => api(`/api/server/users/${encodeURIComponent(id)}`, { method: 'PATCH', body: { twoStep: false } }), { reload: ['users'], ok: t('srv.user.reset2faDone') });
    case 'sess-end':
      return srvDo(() => api(`/api/server/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }), { reload: ['sessions', 'devices'] });
    case 'sess-others':
      return srvDo(() => api('/api/server/sessions/others', { method: 'DELETE' }), { reload: ['sessions', 'devices'], ok: t('srv.sess.othersDone') });
    case 'dev-end':
      return srvDo(() => api(`/api/server/devices/${encodeURIComponent(id)}`, { method: 'DELETE' }), { reload: ['devices', 'sessions'] });
    case 'key-done':
      s.newKey = null;
      return renderSrvBody();
    case 'key-revoke':
      s.confirm = `key:${id}`;
      return renderSrvBody();
    case 'key-revoke-yes':
      s.confirm = '';
      return srvDo(() => api(`/api/server/keys/${encodeURIComponent(id)}`, { method: 'DELETE' }), { reload: ['keys'], ok: t('srv.key.revoked') });
    case 'unlock':
      return srvDo(() => api(`/api/server/lockouts/${encodeURIComponent(id)}`, { method: 'DELETE' }), { reload: ['lockouts', 'overview'] });
    case 'preset': {
      const box = $('#srv-allow-form textarea');
      const list = b.dataset.preset ? s.overview.presets[b.dataset.preset] : [];
      box.value = [...new Set([...(b.dataset.preset ? box.value.split(/[\s,]+/).filter(Boolean) : []), ...list])].join('\n');
      return;
    }
    case 'checkup-fix': {
      const got = await srvDo(() => post('/api/server/checkup/fix', { id }), { reload: ['overview'] });
      if (got) {
        s.checkup = got;
        renderSrvBody();
        toast(t('checkup.fixed'), { gold: true });
      }
      return;
    }
    case 'checkup-again':
      await srvFetch('checkup');
      return renderSrvBody();
    case 'alert-form':
      s.alertForm = !s.alertForm;
      return renderSrvBody();
    case 'alert-dismiss':
      return srvDo(() => api(`/api/server/alerts/${encodeURIComponent(id)}`, { method: 'DELETE' }), { reload: ['alerts'] });
    case 'alert-clear':
      return srvDo(() => api('/api/server/alerts/*', { method: 'DELETE' }), { reload: ['alerts'] });
    case 'invite-done':
      s.newInvite = null;
      return renderSrvBody();
    case 'invite-revoke':
      return srvDo(() => api(`/api/server/invites/${encodeURIComponent(id)}`, { method: 'DELETE' }), { reload: ['invites'], ok: t('srv.inv.revoked') });
    case 'pool-key': {
      const got = await srvDo(() => post('/api/server/pool/key'));
      if (got) {
        s.poolKey = got;
        renderSrvBody();
      }
      return;
    }
    case 'pool-key-done':
      s.poolKey = null;
      return renderSrvBody();
    case 'pool-pause':
      return srvDo(() => api(`/api/server/pool/workers/${encodeURIComponent(id)}`, { method: 'PATCH', body: { paused: b.dataset.on === '1' } }), { reload: ['pool'] });
    case 'pool-wake': {
      const got = await srvDo(() => post(`/api/server/pool/workers/${encodeURIComponent(id)}/wake`));
      if (got) toast(t('srv.pw.wakeSent', { n: got.sent }), { gold: true });
      return;
    }
    case 'pool-rm':
      s.confirm = `pool-rm:${id}`;
      return renderSrvBody();
    case 'pool-rm-yes':
      s.confirm = '';
      return srvDo(() => api(`/api/server/pool/workers/${encodeURIComponent(id)}`, { method: 'DELETE' }), { reload: ['pool'], ok: t('srv.pw.removed') });
    case 'lend-leave':
      s.confirm = 'lend-leave';
      return renderSrvBody();
    case 'lend-leave-yes':
      s.confirm = '';
      return srvDo(() => api('/api/server/lend', { method: 'DELETE' }), { reload: ['pool'], ok: t('srv.pw.left') });
    case 'sign-out':
      return signOut();
    case 'log-copy':
      return srvCopy($('#srv-log')?.textContent || '');
    default:
  }
});

panel.addEventListener('change', (e) => {
  if (state.view.name !== 'server') return;
  const s = state.srv;
  if (e.target.name === 'srv-range') {
    s.range = e.target.value;
    s.metrics = null;
    renderSrvOverview();
    srvFetch('metrics');
  }
  if (e.target.name === 'srv-log') {
    s.logFile = e.target.value;
    s.logs = null;
    renderSrvLogText();
    srvFetch('logs');
  }
  if (e.target.id === 'srv-log-auto') s.logAuto = e.target.checked;
  if (e.target.name === 'cert' && e.target.form?.id === 'srv-https-form') $('#srv-https-form .srv-files').hidden = e.target.value !== 'files';
  if (e.target.dataset.srvRole) {
    srvDo(() => api(`/api/server/users/${encodeURIComponent(e.target.dataset.srvRole)}`, { method: 'PATCH', body: { role: e.target.value } }), { reload: ['users'], ok: t('srv.user.roleDone') });
  }
});

panel.addEventListener('input', (e) => {
  if (state.view.name !== 'server' || e.target.id !== 'srv-log-filter') return;
  state.srv.logFilter = e.target.value;
  renderSrvLogText();
});

panel.addEventListener('submit', async (e) => {
  if (state.view.name !== 'server') return;
  const f = e.target;
  const s = state.srv;
  const known = ['srv-https-form', 'srv-user-form', 'srv-key-form', 'srv-gw-form', 'srv-allow-form', 'srv-sec-form', 'srv-audit-form', 'srv-pw-form', 'srv-2fa-form', 'srv-2fa-off', 'srv-pool-form', 'srv-pool-ollama-form', 'srv-lend-form', 'srv-lend-edit', 'srv-pool-measure', 'srv-invite-form', 'srv-alert-form'];
  if (!known.includes(f.id) && !f.dataset.srvForm) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  const put = (body) => api('/api/server/settings', { method: 'PUT', body });
  const num = (v) => Number(v) || 0;
  if (f.id === 'srv-https-form') {
    const body = { https: { on: f.on.checked, port: num(f.port.value), only: f.only.checked, cert: f.cert.value, certFile: f.certFile.value.trim(), keyFile: f.keyFile.value.trim(), names: f.names.value.split(/[\s,]+/).filter(Boolean) } };
    const out = await srvDo(() => put(body));
    if (out) {
      s.overview = { ...s.overview, ...out };
      renderSrvBody();
      toast(out.listen.https.running ? t('srv.tls.running', { port: out.listen.https.port }) : out.listen.https.error ? t(out.listen.https.error) : t('srv.saved'), { gold: out.listen.https.running });
    }
  }
  if (f.id === 'srv-user-form') {
    const out = await srvDo(() => api('/api/server/users', { method: 'POST', body: { name: f.name.value.trim(), password: f.password.value, role: f.role.value } }), { reload: ['users', 'overview'] });
    if (out) toast(t('srv.users.added', { name: out.name }), { gold: true });
  }
  if (f.dataset.srvForm === 'user-pw') {
    s.confirm = '';
    await srvDo(() => api(`/api/server/users/${encodeURIComponent(f.dataset.id)}`, { method: 'PATCH', body: { password: f.password.value } }), { reload: ['users', 'sessions'], ok: t('srv.user.pwDone') });
  }
  if (f.id === 'srv-key-form') {
    const out = await srvDo(() => api('/api/server/keys', { method: 'POST', body: { name: f.name.value.trim(), role: f.role.value, models: f.models.value, rpm: num(f.rpm.value), dailyTokens: num(f.dailyTokens.value), days: num(f.days.value) } }), { reload: ['keys', 'overview'] });
    if (out) {
      s.newKey = out;
      renderSrvBody();
    }
  }
  if (f.id === 'srv-gw-form') {
    await srvDo(() => put({ gateway: { on: f.on.checked, parallel: num(f.parallel.value), queue: num(f.queue.value), cors: f.cors.checked } }), { reload: ['gateway', 'overview'], ok: t('srv.saved') });
  }
  if (f.id === 'srv-pool-form') {
    await srvDo(() => api('/api/server/pool', { method: 'PUT', body: { on: f.on.checked, mode: f.mode.value, notify: f.notify.checked } }), { reload: ['pool'], ok: t('srv.saved') });
  }
  if (f.id === 'srv-invite-form') {
    const out = await srvDo(() => api('/api/server/invites', { method: 'POST', body: { role: f.role.value, days: num(f.days.value) || 7, uses: num(f.uses.value) || 1, note: f.note.value.trim() } }), { reload: ['invites', 'overview'] });
    if (out) {
      s.newInvite = out;
      renderSrvBody();
    }
  }
  if (f.id === 'srv-alert-form') {
    const body = { on: f.on.checked, notify: f.notify.checked };
    for (const k of ['cpu', 'mem', 'disk', 'temp', 'minutes', 'failures']) body[k] = num(f[k].value);
    const out = await srvDo(() => api('/api/server/alerts', { method: 'PUT', body }), { ok: t('srv.saved') });
    if (out) {
      s.alerts = out;
      s.alertForm = false;
      renderSrvBody();
    }
  }
  if (f.id === 'srv-pool-measure') {
    const model = f.model.value.trim();
    if (!model) return toast(t('pool.noModel'));
    // (it takes a while: the page shows how far it got meanwhile)
    s.pool = { ...s.pool, measuring: { model, since: Date.now(), total: 1 + (s.pool.workers || []).length, done: 0 } };
    renderSrvBody();
    const out = await srvDo(() => api('/api/server/pool/measure', { method: 'POST', body: { model } }), { reload: ['pool'] });
    if (out) {
      const best = [...out.results].sort((a, b) => (b.tps || 0) - (a.tps || 0))[0];
      toast(best?.tps ? t('srv.pw.measureDone', { name: best.name || t('srv.pw.thisPc'), speed: srvTps(best.tps) }) : t('srv.pw.measureNone'), { gold: Boolean(best?.tps) });
    } else await srvFetch('pool', { quiet: true }).then(renderSrvBody);
  }
  if (f.dataset.srvForm === 'pool-places') {
    await srvDo(() => api(`/api/server/pool/workers/${encodeURIComponent(f.dataset.id)}`, { method: 'PATCH', body: { slots: num(f.slots.value) } }), { reload: ['pool'], ok: t('srv.saved') });
  }
  if (f.id === 'srv-pool-ollama-form') {
    const out = await srvDo(() => api('/api/server/pool/ollamas', { method: 'POST', body: { url: f.url.value.trim(), name: f.name.value.trim(), slots: num(f.slots.value) || 1 } }), { reload: ['pool'] });
    if (out) toast(t('srv.pw.ollamaAdded', { name: out.name, n: (out.models || []).length }), { gold: true });
  }
  if (f.id === 'srv-lend-form') {
    const btn = f.querySelector('button[type=submit]');
    btn.disabled = true;
    const out = await srvDo(() => api('/api/server/lend', { method: 'POST', body: { key: f.key.value.trim(), slots: num(f.slots.value), allowPull: f.allowPull.checked } }), { reload: ['pool'] });
    btn.disabled = false;
    if (out) toast(t('srv.pw.joined', { name: out.mother || out.url }), { gold: true });
  }
  if (f.id === 'srv-lend-edit') {
    const hours = { on: f.hoursOn.checked, from: f.from.value, to: f.to.value, days: [...f.querySelectorAll('input[name=day]:checked')].map((x) => Number(x.value)) };
    await srvDo(() => api('/api/server/lend', { method: 'PATCH', body: { paused: f.paused.checked, allowPull: f.allowPull.checked, slots: num(f.slots.value), ownFirst: f.ownFirst.checked, hours } }), { reload: ['pool'], ok: t('srv.saved') });
  }
  if (f.id === 'srv-allow-form') {
    await srvDo(() => put({ allow: f.allow.value.split(/[\s,]+/).filter(Boolean) }), { reload: ['overview'], ok: t('srv.saved') });
  }
  if (f.id === 'srv-sec-form') {
    const body = { notifyLogins: f.notifyLogins.checked, metricsPublic: f.metricsPublic.checked };
    if (!f.remoteAdmin.disabled) body.remoteAdmin = f.remoteAdmin.checked;
    await srvDo(() => put(body), { reload: ['overview'], ok: t('srv.saved') });
  }
  if (f.id === 'srv-audit-form') {
    s.auditQ = f.q.value.trim();
    await srvFetch('audit', { quiet: true });
    renderSrvBody();
  }
  if (f.id === 'srv-pw-form') {
    const ok = await srvDo(() => api('/api/me/password', { method: 'POST', body: { old: f.old.value, password: f.password.value } }), { ok: t('srv.me.pwDone') });
    if (ok) f.reset();
  }
  if (f.id === 'srv-2fa-form') {
    const ok = await srvDo(() => api('/api/me/two-step/confirm', { method: 'POST', body: { code: f.code.value.replace(/\s/g, '') } }), { reload: ['me'], ok: t('srv.me.twoStepOn') });
    if (ok) {
      s.twoStep = null;
      renderSrvBody();
    }
  }
  if (f.id === 'srv-2fa-off') {
    await srvDo(() => api('/api/me/two-step/off', { method: 'POST', body: { password: f.password.value } }), { reload: ['me'], ok: t('srv.me.twoStepOff') });
  }
}, true);

function renderPanel() {
  const render = () => {
    if (state.view.name === 'team') renderTeam();
    else if (state.view.name === 'wardrobe') showWardrobe();
    else if (state.view.name === 'agent') renderAgent();
    else if (state.view.name === 'task') renderTask();
    else if (state.view.name === 'questlog') renderQuestLog();
    else if (state.view.name === 'library') renderLibrary();
    else if (state.view.name === 'engine') renderEngine();
    else if (state.view.name === 'results') renderResults();
    else if (state.view.name === 'live') renderLive();
    else if (state.view.name === 'missions') renderMissions();
    else if (state.view.name === 'research') renderResearch();
    else if (state.view.name === 'training') renderTraining();
    else if (state.view.name === 'bunker') renderBunker();
    else if (state.view.name === 'usage') renderUsage();
    else if (state.view.name === 'localai') renderLocalAi();
    else if (state.view.name === 'terminal') renderTerminal();
    else if (state.view.name === 'chat') renderChat();
    else if (state.view.name === 'web') renderWeb();
    else if (state.view.name === 'server') renderServer();
    else if (state.view.name === 'accounts') renderAccounts();
  };
  const key = `${state.view.name}:${state.view.id || ''}`;
  if (key === shownView) {
    const saved = captureInputs();
    render();
    restoreInputs(saved);
  } else {
    if (shownView && !shownView.startsWith('wardrobe:')) viewDrafts.set(shownView, captureInputs());
    shownView = key;
    render();
    const saved = viewDrafts.get(key);
    if (saved) restoreInputs(saved, { focus: false });
    panel.scrollTop = 0;
  }
  applyStatic(panel);
  markPlace();
  // the Chat and the Terminal get a wider panel
  document.documentElement.toggleAttribute('data-wide-panel', WIDE_VIEWS.has(state.view.name));
}
const WIDE_VIEWS = new Set(['chat', 'terminal', 'web', 'server', 'accounts']);

// Live events come in bursts while the team works (several a second): they
// redraw at most once per frame.
let refreshQueued = false;
function scheduleRefresh() {
  if (refreshQueued) return;
  refreshQueued = true;
  requestAnimationFrame(() => {
    refreshQueued = false;
    refresh();
  });
}

// Update the parts that change with live events without wiping form inputs.
function refresh() {
  renderTop();
  worldCard?.refresh();
  if (state.view.name === 'team') renderTeamLive();
  if (state.view.name === 'results') renderResultList();
  if (state.view.name === 'engine') renderEngineLive();
  if (state.view.name === 'agent') {
    renderAgentLive();
    renderAgentTasks();
  }
  if (state.view.name === 'task') renderTaskDetails({ ifChanged: true });
  if (state.view.name === 'questlog' && !state.quest.results) renderQuestList();
  if (state.view.name === 'live') renderLiveNow();
  if (state.view.name === 'missions') renderMissionRuns();
  if (state.view.name === 'research') researchChanged();
}

function applySnapshot(snap) {
  state.agents = snap.agents;
  state.tasks = new TaskMap(snap.tasks.map((x) => [x.id, x]));
  dataChanged();
  state.settings = snap.settings;
  state.paused = snap.paused;
  state.aiReady = snap.aiReady ?? true;
  state.achievements = snap.achievements || {};
  state.libraryCount = snap.libraryCount || 0;
  state.health = snap.health || null;
  state.host = snap.host || null;
  state.improving = snap.improving || null;
  state.coach = snap.coach || null;
  state.bunkerSnap = snap.bunker || null;
  state.claude = snap.claude || null; // Claude doing the team's work: key, today's steps, limit
  state.gemini = snap.gemini || null; // Gemini, the same
  state.defaultWorker = snap.defaultWorker || 'local'; // who does the team's work when nothing else chose
  state.rescue = snap.rescue || 'off'; // who takes over a task the local AI couldn't do
  state.browserSnap = snap.browser || null; // the user's Chrome: connected, tabs
  tabsCount(snap.browser?.tabs || 0);
  state.hours = snap.hours || null;
  game.setAgents(state.agents);
  for (const a of state.agents) {
    game.setStatus(a.id, a.live?.status || 'idle');
    game.setActivity(a.id, activityOf(a));
  }
  state.feed = (snap.feed || []).slice(-FEED_MAX);
  scheduleFeed();
  updateGameLabels();
  updateWorld();
}

// Agent HQ starts again (opened to the network, a new setting): the page
// comes back by itself once it answers again.
let restartWait = null;
function backAfterRestart() {
  if (restartWait) return;
  const until = Date.now() + 90_000;
  restartWait = setInterval(async () => {
    if (Date.now() > until) {
      clearInterval(restartWait);
      restartWait = null;
      return;
    }
    try {
      const res = await fetch('/healthz', { cache: 'no-store' });
      if (res.ok) {
        clearInterval(restartWait);
        location.reload();
      }
    } catch {
      // (not yet)
    }
  }, 2500);
}

function connect() {
  subscribe(async (name, data) => {
    switch (name) {
      case 'closing':
        toast(t(data.restart ? 'srv.restartingNow' : 'srv.closingNow'), { gold: true });
        if (data.restart) backAfterRestart();
        break;
      case 'snapshot': {
        const firstLoad = !state.agents.length;
        applySnapshot(data);
        state.connected = true;
        if (firstLoad || langSelect.value !== state.settings.language) await setLanguage(state.settings.language || 'en');
        else {
          renderTop();
          renderPanel();
        }
        applyTheme(state.settings.theme);
        if (firstLoad && !THEME_IDS.includes(state.settings.theme)) openLooks({ first: true });
        else if (firstLoad && features.setup && !state.aiReady) openSetup();
        break;
      }
      case 'agent': {
        const a = agentById(data.id);
        if (!a) return;
        const wasAsking = a.live?.status === 'asking';
        // all it's doing: status, activity and task, and while it works the
        // step it's on of its limit, how fast it writes and which model
        a.live = { ...data };
        delete a.live.id;
        delete a.live.stats;
        if (data.stats) {
          const before = levelOf(a.stats?.done);
          a.stats = data.stats;
          const now = levelOf(a.stats.done);
          if (now > before) {
            toast(`<b>${esc(t('level.up', { name: a.name, n: now }))}</b>`, { gold: true, html: true });
            game.celebrate(a.id, t('level.upShort'));
            play('level');
          }
        }
        if (data.status === 'asking' && !wasAsking) {
          play('question');
          readOutQuestion(a, data.activity || '');
          notify(t('ask.title', { name: a.name }), data.activity || '');
        }
        game.setStatus(a.id, data.status);
        game.setActivity(a.id, activityOf(a));
        scheduleRefresh();
        break;
      }
      case 'browser': {
        // the user's Chrome: connected, its tabs (this PC's pages only)
        acc.browser = acc.browser ? { ...acc.browser, ...data } : null;
        tabsCount((data.tabs || []).length);
        if (state.view.name === 'accounts' && acc.tab === 'chrome') renderPanel();
        break;
      }
      case 'accounts':
        acc.accounts = acc.accounts ? { ...acc.accounts, ...data } : null;
        if (state.view.name === 'accounts' && acc.tab !== 'chrome' && acc.tab !== 'brain') renderPanel();
        break;
      case 'agentConfig':
        replaceAgent(data);
        scheduleRefresh();
        break;
      case 'task': {
        const task = data;
        if (task.deleted) {
          const wasNew = state.tasks.get(task.id)?.unread;
          state.tasks.delete(task.id);
          state.drafts.delete(task.id);
          if (wasNew) updateWorld();
          // the task on screen was deleted (here or elsewhere)
          if (state.view.name === 'task' && state.view.id === task.id) return openAgent(task.agentId);
        } else {
          const prev = state.tasks.get(task.id);
          state.tasks.set(task.id, task);
          const agentName = agentById(task.agentId)?.name;
          const finished = prev?.status === 'running' && task.status !== 'running';
          if (finished) state.drafts.delete(task.id);
          const watching = state.view.name === 'task' && state.view.id === task.id;
          if (finished && task.lastOutcome === 'done') {
            const title = task.digest?.title || task.prompt;
            if (!task.parentId) {
              toast(`<b>${esc(t('toast.done', { name: agentName }))}:</b> ${esc(title.slice(0, 90))}`, { html: true, action: watching ? null : { label: t('results.open'), run: () => openTask(task.id) } });
              notify(t('toast.done', { name: agentName }), title, task.id);
            }
            play('done');
            if (!task.parentId) readOutDone(task);
          }
          if (finished && task.lastOutcome === 'failed') {
            toast(t('toast.failed', { name: agentName }), { action: watching ? null : { label: t('results.open'), run: () => openTask(task.id) } });
            notify(t('toast.failed', { name: agentName }), t(task.error), task.id);
            play('fail');
          }
          // a result that arrives while it's on screen is already seen
          if (watching && task.unread && !document.hidden) markSeen(task.id);
          if (prev?.unread !== task.unread) updateWorld();
          if (finished && task.lastOutcome === 'retrying') toast(t('toast.retrying', { name: agentName }));
          if (state.openTask?.id === task.id && (finished || prev?.question?.text !== task.question?.text || prev?.qaCount !== task.qaCount)) {
            api(`/api/tasks/${task.id}`).then((full) => {
              state.openTask = full;
              refresh();
            }).catch(() => {});
          }
        }
        scheduleRefresh();
        break;
      }
      case 'draft': {
        state.drafts.set(data.taskId, data.text);
        if (state.view.name === 'task' && state.view.id === data.taskId) {
          const box = $('#task-draft');
          if (box) {
            box.innerHTML = markdown(data.text);
            box.scrollTop = box.scrollHeight;
          } else renderTaskDetails();
        }
        break;
      }
      case 'log': {
        const { taskId, entry } = data;
        addFeed({ ...entry, taskId, agentId: data.agentId || state.tasks.get(taskId)?.agentId });
        if (state.openTask?.id !== taskId) return;
        state.openTask.log.push(entry);
        const logEl = $('#task-log');
        if (logEl) {
          logEl.querySelector('.empty')?.remove();
          logEl.insertAdjacentHTML('beforeend', logLine(entry));
          logEl.scrollTop = logEl.scrollHeight;
        }
        break;
      }
      case 'achievement': {
        state.achievements = { ...state.achievements, [data.id]: data.at };
        toast(`🏆 <b>${esc(t('ach.unlocked'))}</b> ${esc(t(`ach.${data.id}`))}`, { gold: true, html: true });
        play('achievement');
        renderTop();
        break;
      }
      case 'growth':
        growthChanged(data);
        break;
      case 'debug':
        debugEvent(data);
        break;
      case 'coach':
        coachEvent(data);
        break;
      case 'bunker':
        bunkerEvent(data);
        break;
      case 'documents':
        // the documents folder: a scan's progress, folders added or removed
        state.docs = data.view;
        if (state.view.name === 'library') renderDocs();
        break;
      case 'own':
        ownEvent(data);
        break;
      case 'chat':
        // a reply as it's written, a question about a command, the list of chats
        chatEvent(data);
        break;
      case 'claudecode':
        // Claude Code's program being downloaded, or ready
        chat.cc = data;
        if (state.view.name === 'chat') renderChatParts();
        break;
      case 'terminal':
        // the PC's terminal (this PC's pages only): a command as it runs, the folder
        terminalEvent(data);
        break;
      case 'host':
        // the local AI: starting, loading, ready, a download's progress…
        state.host = data;
        renderTop();
        updateWorld();
        if (state.view.name === 'localai') hostChanged?.();
        setupHostListener?.(data);
        break;
      case 'local':
        localListener?.(data);
        // a model's speed test finished: the AI usage page shows it
        benchListener(data);
        if (data.phase === 'bench' && state.view.name === 'usage') loadUsage();
        if (data.phase === 'bench' && data.result && state.view.name === 'localai') loadLocalAi();
        break;
      case 'training':
        if (data.levelUp) {
          toast(`🎓 <b>${esc(t('training.levelUp', { name: agentById(data.agentId)?.name, skill: t(`skill.${data.skill}`) }))}</b>`, { gold: true, html: true });
          play('level');
        }
        if (state.view.name === 'training' || (state.view.name === 'agent' && state.view.tab === 'skills')) loadTraining();
        break;
      case 'upgrade':
        upgradeListener?.(data);
        if (data.done) {
          toast(`⚡ <b>${esc(t('upgrade.doneToast'))}</b>`, { gold: true, html: true, action: upgradeListener ? null : { label: t('results.open'), run: openUpgrade } });
          play('level');
        }
        break;
      case 'library':
        if (state.view.name === 'library') loadLibraryList();
        break;
      case 'earnings':
        if (state.view.name === 'engine') {
          loadEarnings();
          if (eng.tab === 'overview') fetchEarnings();
        }
        break;
      case 'studio':
        if (state.view.name === 'engine' && (eng.tab === 'studio' || eng.tab === 'overview')) loadStudio();
        break;
      case 'autonomy':
        if (state.view.name === 'engine' && (eng.tab === 'auto' || eng.tab === 'overview')) loadAutonomy();
        break;
      case 'health':
        state.health = data.health;
        renderTop();
        break;
      case 'hours': // work hours began or ended
        state.hours = data;
        renderTop();
        break;
      case 'uploads':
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
  // the rail and banners sit below the top bar, however many rows it wraps to
  const root = document.documentElement.style;
  const topBottom = Math.round($('#topbar').getBoundingClientRect().bottom);
  root.setProperty('--top-bottom', `${topBottom}px`);
  const tools = $('#toolbar');
  const toolBottom = Math.round(tools.getBoundingClientRect().bottom);
  root.setProperty('--tool-bottom', `${toolBottom}px`);
  if (sheet) {
    game.setInsets(0, panelWrap.offsetHeight + 16, toolBottom + 8, 0);
    return;
  }
  // the map fits between the rail, the panel, the top bar and the live feed
  const feed = $('#feed');
  const feedTop = feed.offsetParent ? feed.getBoundingClientRect().top : innerHeight;
  game.setInsets(panelWrap.offsetWidth + 20, Math.max(0, innerHeight - feedTop) + 8, topBottom + 8, Math.round(tools.getBoundingClientRect().right) + 4);
}
window.addEventListener('resize', layout);
new ResizeObserver(layout).observe(panelWrap);
// (the chat lays itself out for the panel's width)
new ResizeObserver(() => $('#chat')?.classList.toggle('narrow', panel.clientWidth < 640)).observe(panel);
new ResizeObserver(layout).observe($('#topbar'));
new ResizeObserver(layout).observe($('#toolbar'));
new ResizeObserver(layout).observe($('#feed'));
setSheet('normal');

updateClock();
setInterval(updateClock, 15000);
setInterval(() => {
  if (state.view.name !== 'task') refresh(); // keep relative times fresh
}, 30000);
await loadLanguage('en');
layout();
renderTop();
connect();
whoAmI().then((me) => {
  state.me = me;
  renderMe();
}).catch(() => {});
api('/api/connect').then((c) => {
  state.here = Boolean(c.here);
  state.lan = Boolean(c.lan);
}).catch(() => {});
