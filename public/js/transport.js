// How the interface talks to the agents: the Agent HQ server on this PC.

export const features = {
  repeat: true, // recurring tasks
  files: true, // agents save files
  uploads: true, // you attach files to agents
  uploadMax: 100 * 1024 * 1024,
  system: true, // "this PC" check against the PC requirements
  ipad: true, // "open on iPad" QR code
  setup: true, // first-run setup: the local AI, about you, connections
  team: true, // whole-team projects led by Sage
  memory: true, // each agent's editable memory
  notifications: true, // desktop notifications when tasks finish
  download: true, // save a result as a .md file
  apps: true, // run the user's own programs (.bat, .exe…)
  debugger: true, // AI debugger in the task view (the team's model)
  priority: true, // normal / high / urgent tasks
  schedule: true, // daily, weekday and weekly tasks at a set time, or a later start
  chains: true, // "then hand the result to…" steps
  templates: true, // saved task templates
  questlog: true, // every task in one searchable list
  library: true, // the team's shared documents
  records: true, // stats and trophies
  rest: true, // send an agent to rest (it takes no new tasks)
  abilities: true, // turn tools on or off per agent
  notify: true, // phone notifications through a webhook (ntfy, Discord, Slack, Telegram)
  backup: true, // download and restore everything as a zip
  clear: true, // clear finished tasks
  search: true, // search every task and answer on the server
  engine: true, // the Money engine: every agent works an income sector on a schedule
  local: true, // AI that runs on this PC (Ollama, LM Studio…)
  connections: true, // one screen to connect search, publishing, a work folder, startup…
  upgrade: true, // the one-click upgrade of the AI on this PC
  exportResults: true, // every result as Markdown files in a zip (and the earnings as a CSV file)
  workHours: true, // the team starts tasks only in the hours you choose
  research: true, // the Research Lab: one question, several agents, one report
  training: true, // agents train themselves when idle (skills, lessons)
  usage: true, // the AI usage page: tokens, speed and cost per model, speed tests
  host: true, // the local AI's host: started with the app, its state, downloads, the doctor
  coach: true, // Brain 1: Agent HQ's own brain on Claude or Gemini, which checks and improves the local AI
  own: true, // our own AI: a small model of our own that learns on this PC and takes over small decisions
  bunker: true, // bunker mode: an offline library on a drive of the user's, for when the internet is gone
  documents: true, // the documents folder: the user's own documents, searched and read by the agents on this PC
  images: true, // pictures: the agents make images with the image app on this PC (ComfyUI, a Stable Diffusion WebUI)
  chat: true, // the chat: talk with a local AI of your choice, see its thinking, let it use the terminal
  terminal: true, // the terminal: commands on this PC (only from the PC itself)
  server: true, // the Server page: other devices, people, API keys, the model gateway, HTTPS, security, logs
  web: true, // Local Web: the articles downloaded to this PC (the offline library), searched and read like the web
  accounts: true, // the user's Chrome and internet accounts for the team, and who does the work (the local AI or Claude)
  hintKey: 'team.hint',
};

// Access token for when the HQ is opened from another device (iPad). It
// arrives in the link once and is remembered on this device.
const TOKEN = (() => {
  const fromUrl = new URLSearchParams(location.search).get('token');
  try {
    if (fromUrl) localStorage.setItem('hq-token', fromUrl);
    return fromUrl || localStorage.getItem('hq-token') || '';
  } catch {
    return fromUrl || '';
  }
})();

// Signed out (a session that ended, a password changed elsewhere): to the
// sign-in page, and back here afterwards.
function signIn() {
  if (location.pathname.startsWith('/login')) return;
  location.href = `/login.html?next=${encodeURIComponent(location.pathname + location.search.replace(/([?&])token=[^&]*&?/, '$1').replace(/[?&]$/, ''))}`;
}
async function failed(res) {
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && data.error === 'auth.required') signIn();
  return Object.assign(new Error(data.error || res.statusText), { vars: data.vars, detail: data.detail, status: res.status });
}

// Who this page is (the Server page and the top bar use it): { who, here, mayCommand, … }.
export async function whoAmI() {
  const res = await fetch('/auth/me', { headers: TOKEN ? { 'X-Access-Token': TOKEN } : {} });
  return res.json();
}

export async function signOut() {
  try {
    localStorage.removeItem('hq-token');
  } catch {
    // (private window)
  }
  await fetch('/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => {});
  location.href = '/login.html';
}

export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(TOKEN ? { 'X-Access-Token': TOKEN } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw await failed(res);
  return res.json().catch(() => ({}));
}

// A picture from the server (a browser tab's), as a URL for an <img>.
export async function apiBlob(path) {
  const res = await fetch(path, { headers: TOKEN ? { 'X-Access-Token': TOKEN } : {}, cache: 'no-store' });
  if (!res.ok) throw await failed(res);
  return URL.createObjectURL(await res.blob());
}

// A request whose answer comes as lines of JSON while the server works
// (the terminal's output): onItem(object) for each line, as it arrives.
export async function apiStream(path, body, onItem, { signal } = {}) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(TOKEN ? { 'X-Access-Token': TOKEN } : {}) },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) throw await failed(res);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let rest = '';
  for (;;) {
    const { value, done } = await reader.read();
    rest += decoder.decode(value || new Uint8Array(), { stream: !done });
    const lines = rest.split('\n');
    rest = lines.pop();
    for (const line of lines) if (line.trim()) onItem(JSON.parse(line));
    if (done) break;
  }
  if (rest.trim()) onItem(JSON.parse(rest));
}

// Sends a file's raw bytes (any type, up to features.uploadMax).
export async function uploadFile(agentId, file) {
  const res = await fetch(`/api/agents/${agentId}/files?name=${encodeURIComponent(file.name)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream', ...(TOKEN ? { 'X-Access-Token': TOKEN } : {}) },
    body: file,
  });
  if (!res.ok) throw await failed(res);
  return res.json().catch(() => ({}));
}

// Saves what the server sends at `path` (a backup, an agent's file) as a download.
export async function downloadFile(path, filename) {
  const res = await fetch(path, { headers: TOKEN ? { 'X-Access-Token': TOKEN } : {} });
  if (!res.ok) throw await failed(res);
  const url = URL.createObjectURL(await res.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// Sends a file's raw bytes to `path` (e.g. restoring a backup).
export async function sendFile(path, file) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream', ...(TOKEN ? { 'X-Access-Token': TOKEN } : {}) },
    body: file,
  });
  if (!res.ok) throw await failed(res);
  return res.json().catch(() => ({}));
}

const EVENTS = ['closing', 'snapshot', 'agent', 'agentConfig', 'task', 'log', 'notes', 'uploads', 'paused', 'draft', 'achievement', 'library', 'local', 'upgrade', 'earnings', 'health', 'hours', 'training', 'host', 'growth', 'debug', 'coach', 'own', 'bunker', 'documents', 'images', 'chat', 'terminal', 'claudecode', 'browser', 'accounts', 'studio', 'autonomy'];

// Calls on(name, data) for every live event, plus 'connected'/'disconnected'.
export function subscribe(on) {
  const es = new EventSource(`/api/events${TOKEN ? `?token=${encodeURIComponent(TOKEN)}` : ''}`);
  for (const name of EVENTS) es.addEventListener(name, (e) => on(name, JSON.parse(e.data)));
  es.onerror = () => {
    on('disconnected');
    // signed out meanwhile? (the stream can't say why it ended)
    whoAmI().then((me) => !me.signedIn && signIn()).catch(() => {});
  };
  es.onopen = () => on('connected');
}
