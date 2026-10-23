// How the interface talks to the agents. This version talks to the Node
// server; the iPad web version (web/transport.js) swaps in an in-page engine
// with the same api()/subscribe() shape.

export const features = {
  providers: true, // choose AI provider, model and API keys
  repeat: true, // recurring tasks
  files: true, // agents save files
  uploads: true, // you attach files to agents
  uploadMax: 100 * 1024 * 1024,
  system: true, // "this PC" check against the PC requirements
  models: true, // choose a Claude model per agent
  ipad: true, // "open on iPad" QR code
  tokens: true, // token usage and cost stats
  setup: true, // first-run "connect your AI" wizard
  team: true, // whole-team projects led by Sage
  memory: true, // each agent's editable memory
  notifications: true, // desktop notifications when tasks finish
  download: true, // save a result as a .md file
  apps: true, // run the user's own programs (.bat, .exe…)
  debugger: true, // AI debugger in the task view (team's general AI)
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

export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(TOKEN ? { 'X-Access-Token': TOKEN } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || res.statusText), { vars: data.vars });
  return data;
}

// Sends a file's raw bytes (any type, up to features.uploadMax).
export async function uploadFile(agentId, file) {
  const res = await fetch(`/api/agents/${agentId}/files?name=${encodeURIComponent(file.name)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream', ...(TOKEN ? { 'X-Access-Token': TOKEN } : {}) },
    body: file,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

const EVENTS = ['snapshot', 'agent', 'agentConfig', 'task', 'log', 'notes', 'uploads', 'paused', 'budget'];

// Calls on(name, data) for every live event, plus 'connected'/'disconnected'.
export function subscribe(on) {
  const es = new EventSource(`/api/events${TOKEN ? `?token=${encodeURIComponent(TOKEN)}` : ''}`);
  for (const name of EVENTS) es.addEventListener(name, (e) => on(name, JSON.parse(e.data)));
  es.onerror = () => on('disconnected');
  es.onopen = () => on('connected');
}
