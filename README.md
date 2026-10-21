# 🏢 AI Agent HQ

A 2.5D isometric office where **10 AI agents** live, walk around and work on your tasks around the clock.

Each agent has their own room (desk, computer, bed, bookshelf). The building also has a living room, a kitchen, a meeting room, a server room and hallways. When an agent is idle they wander around: they watch TV, get coffee, sit in meetings or sleep at night. When you give them a task they walk to their desk, their monitor turns on, and a bubble shows what they're doing (💭 thinking, 🔎 searching, 🌐 reading a page, 📝 writing…).

| Agent | Role | | Agent | Role |
|---|---|---|---|---|
| 🔭 Nova | Researcher | | 🧭 Sage | Strategist & team lead |
| 📈 Atlas | Market analyst | | 🎨 Pixel | Designer |
| ✍️ Quill | Writer | | 💰 Ledger | Finance |
| 💻 Byte | Engineer | | 📰 Scout | News scout |
| 📣 Echo | Marketer | | 🗂️ Hermes | Personal assistant |

## Quick start

Requires Node.js 20 or newer.

```bash
npm install
npm start
```

Open **http://localhost:3000**. With no API key, the team runs in **demo mode**: they act out the work so you can see the office, but they don't think. To give them a real brain, see below.

## Give the agents a brain

Open **⚙️ Settings** in the game. You can give the whole team one brain, or give each agent its own (open an agent → **AI brain** tab).

| Provider | What you need | Notes |
|---|---|---|
| **Anthropic Claude** | An API key from [console.anthropic.com](https://console.anthropic.com) | Default model `claude-opus-5-5`. Uses Anthropic's built-in web search and web fetch tools. |
| **OpenAI** | An OpenAI API key | Set the model you want (default `gpt-4.1`). |
| **Ollama (local)** | [Ollama](https://ollama.com) running on your machine, e.g. `ollama pull llama3.1` | Runs fully on your computer, no API key. Use a model that supports tool calling (llama3.1, qwen2.5, mistral…). |
| **OpenAI-compatible** | Base URL + key | OpenRouter, LM Studio, Groq, vLLM, and others. |

You can also set keys as environment variables: `ANTHROPIC_API_KEY=… npm start`.

Keys are saved only on your computer in `data/config.json`.

## Giving tasks

Click an agent in the office or in the side panel, type the task, and choose how often it should run:

- **Just once**: the agent does it and reports back.
- **Every 15 min / hour / 6 hours / day / week**: the task re-runs on that schedule, forever, as long as the app is running. Each run receives the previous result, so the agent can report only what changed. Good for news monitoring, price tracking and daily briefings.

Each agent works on one task at a time; all ten work in parallel. Results show up in the task view, and longer deliverables are saved as files in the agent's **Files** tab (stored in `data/workspace/<agent>/`).

### What agents can do

- 🔎 **Search the web** and 🌐 **read web pages** (Claude uses Anthropic's server-side tools; other providers use built-in DuckDuckGo/Bing search and a page reader)
- 📝 **Save, read and list files** in their own workspace
- 📨 **Delegate** part of a task to a teammate. Sage, the strategist, is good at splitting big goals across the team.

Agents can't run code, spend money, send emails, or touch files outside their workspace. The page reader also refuses to open local or private-network addresses, so a malicious web page can't make an agent reach into your computer or home network. If you want more abilities, add tools in `server/tools.js`.

## Running 24/7

The agents work for as long as the server runs, including when the browser is closed. Tasks and results are saved to `data/`, so after a restart everything picks up where it left off.

To keep it running in the background:

```bash
# pm2
npm install -g pm2
pm2 start server/index.js --name agent-hq
pm2 save && pm2 startup        # start again after reboots

# or Docker
docker build -t agent-hq .
docker run -d --restart unless-stopped -p 127.0.0.1:3000:3000 -v agent-hq-data:/data \
  -e ANTHROPIC_API_KEY=sk-ant-... agent-hq
```

Use **⏸ Pause all** in the top bar to stop all work immediately. Work that's in progress goes back into the queue. Remember that recurring tasks use API credits every time they run.

## Configuration

| Env var | Default | Meaning |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `HOST` | `127.0.0.1` | Interface to listen on. Keep the default unless you need access from other devices. |
| `ACCESS_TOKEN` | — | Required if `HOST` isn't localhost. Open the game at `http://host:3000/?token=…` |
| `DATA_DIR` | `./data` | Where tasks, settings and agent files are stored |
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` | — | Optional. Keys entered in Settings take precedence. |

## Languages

The interface ships in **English** and **Türkçe**. Agents answer in the selected language. To add a language:

1. Copy `public/locales/en.json` to `public/locales/<code>.json` and translate the values.
2. Add the code to `LANGUAGES` in `public/js/i18n.js`, and to `LANGUAGE_NAMES` in `server/runtime.js` so agents reply in it.

## Project structure

```
server/
  index.js      HTTP server, REST API, live updates (Server-Sent Events)
  runtime.js    24/7 scheduler: runs each agent's queue, recurring tasks, pause/cancel
  providers.js  AI brains: Claude (Anthropic SDK), OpenAI-compatible / Ollama, demo
  tools.js      What agents can do: web search, page reader, files, delegation
  agents.js     The 10 agents and their personalities
  config.js     Settings and per-agent brain overrides
  store.js      Task persistence (data/state.json)
public/
  js/world.js   Floor plan: rooms, doors, furniture, hangout spots, pathfinding
  js/render.js  Isometric 2.5D renderer
  js/game.js    Agent movement and behaviour, camera (drag to pan, scroll/pinch to zoom)
  js/ui.js      Side panel, task views, settings, live updates
  locales/      Translations
scripts/check.js  Checks that every room and spot is reachable (`npm run check`)
```
