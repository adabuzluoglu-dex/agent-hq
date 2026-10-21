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

## Play on your iPad

There are two ways. Pick the first if you don't want to keep a computer running.

### Option 1: the web version on claude.ai (no computer, no API key)

Open **https://claude.ai/artifact/EGjxRbD6uGBECqo1A9csr8** in Safari or the Claude app on the iPad, signed in to your Claude account. The first time an agent starts a task, Claude asks whether the page may use Claude. Choose **Allow**.

The agents think with Claude through your own Claude account. Each task counts toward your Claude usage, like a chat message. Your tasks and results are saved to your account, so they're still there next time, on any device. Nobody else can see them.

Compared with the full version below, the web version:

- **can't browse the web.** Agents answer from what Claude already knows, and say when something may be out of date.
- **only works while the page is open.** Tasks that are still waiting when you come back start when you tap **Start working**.
- **can't repeat tasks automatically.** Tap **Run again** on a task to repeat it.
- **runs two agents at a time.** The others wait their turn.

The web version is built from the same code as the full version, with `web/transport.js` in place of the server. To rebuild it after changing the game, run `npm run build:web`, which writes `web/dist/agent-hq.html`.

### Option 2: run the full version on a computer and play on the iPad

The agents run on a computer, so they can browse the web and work 24/7 even while the iPad is asleep. The iPad is the screen you play on.

1. On the computer, start the HQ in iPad mode:
   ```bash
   npm run ipad
   ```
2. The terminal prints a **QR code**. Point your iPad's **Camera** app at it and tap the link. You can also click **📱** in the game's top bar on the computer to show the same QR code. The iPad must be on the same Wi-Fi as the computer.
3. In Safari on the iPad, tap **Share → Add to Home Screen**. **Agent HQ** now opens full screen from its own icon, like a normal app.

On iPad you drag with one finger to move around the office, pinch to zoom, and tap an agent (or their room) to give them a task. In portrait the panel becomes a sheet at the bottom; tap its handle to hide it and see more of the office.

The iPad link includes a private access code, created automatically and saved in `data/access-token`. Anyone on your Wi-Fi without the code can't control your team. Delete that file and restart to get a new code. This also signs out every device.

**Away from home?** Install [Tailscale](https://tailscale.com) (free) on the computer and the iPad, then open `http://<computer-name>:3000/?token=<code>` from anywhere. **No computer to leave on?** Run the Docker image on a small cloud server (see *Running 24/7*) with `ACCESS_TOKEN` set, ideally behind HTTPS.

## Give the agents a brain

Open **⚙️ Settings** in the game. You can give the whole team one brain, or give each agent its own (open an agent → **AI brain** tab).

| Provider | What you need | Notes |
|---|---|---|
| **Anthropic Claude** | An API key from [console.anthropic.com](https://console.anthropic.com) | Default model `claude-opus-5-5`. Uses Anthropic's built-in web search and web fetch tools. |
| **OpenAI** | An OpenAI API key | Set the model you want (default `gpt-4.1`). |
| **OpenAI-compatible** | Base URL + key | OpenRouter, Groq, and other online APIs. |

You can also set keys as environment variables: `ANTHROPIC_API_KEY=… npm start`.

Keys are saved only on your computer in `data/config.json`.

## Giving tasks

Click an agent in the office or in the side panel, type the task, and choose how often it should run:

- **Just once**: the agent does it and reports back.
- **Every 15 min / hour / 6 hours / day / week**: the task re-runs on that schedule, forever, as long as the app is running. Each run receives the previous result, so the agent can report only what changed. Good for news monitoring, price tracking and daily briefings.

Each agent works on one task at a time; all ten work in parallel. Results show up in the task view, and longer deliverables are saved as files in the agent's **Files** tab (stored in `data/workspace/<agent>/`).

### Giving an agent files

Open an agent, go to the **Files** tab and tap **Add files**. Add PDFs, photos, or text files (notes, CSV, code, and so on). The agent reads all of its files with every task. For example, give Ledger your bank statement PDF, or give Pixel photos of a room you want to redecorate. An agent can have up to 12 files.

- In the full version, Claude reads PDFs and images directly, and text files are included as text. Images can be up to 5 MB and PDFs up to 20 MB. OpenAI-compatible providers can't read PDFs, so they get only the file names.
- In the web version, photos are shrunk before they're saved, and PDFs are turned into text. A scanned PDF has no text, so add photos of its pages instead.

### Choosing how strong each agent's AI is

In ⚙️ **Settings** pick the team's model and thinking effort. To override them for one agent, use that agent's **AI brain** tab.

| Model | Best for |
|---|---|
| Claude Fable 5.1 | The hardest tasks. Most capable and slowest. |
| Claude Opus 5.5 | Hard tasks that need careful work |
| Claude Sonnet 5.5 | Most tasks. Fast and strong. |
| Claude Haiku 5.5 | Simple, quick tasks |

**Thinking effort** sets how long the agent thinks before answering. Higher effort gives better answers to hard tasks, but takes longer and costs more. In the web version, if your Claude plan doesn't include the model you picked, Claude answers with the closest model available, and the task's activity log says so.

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
| `HOST` | `127.0.0.1` | Interface to listen on. `npm run ipad` uses `0.0.0.0` so other devices on your Wi-Fi can connect. |
| `ACCESS_TOKEN` | auto | Access code required when `HOST` isn't localhost. If unset, one is generated and saved in `data/access-token`. |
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
  connect.js    iPad mode: access code, Wi-Fi addresses, QR codes
web/
  transport.js  In-page engine for the web version (Claude via your account, saved tasks)
scripts/build-web.js  Bundles the web version into one HTML file (`npm run build:web`)
  runtime.js    24/7 scheduler: runs each agent's queue, recurring tasks, pause/cancel
  providers.js  AI brains: Claude (Anthropic SDK), OpenAI and compatible APIs, demo
  tools.js      What agents can do: web search, page reader, files, delegation
  agents.js     The 10 agents and their personalities
  config.js     Settings and per-agent brain overrides
  store.js      Task persistence (data/state.json)
public/
  js/world.js   Floor plan: rooms, doors, furniture, hangout spots, pathfinding
  js/render.js  Isometric 2.5D renderer
  js/game.js    Agent movement and behaviour, camera (drag to pan, scroll/pinch to zoom)
  js/ui.js      Side panel, task views, settings, live updates
  js/transport.js  Connection to the server (swapped out in the web version)
  locales/      Translations
  manifest.webmanifest, icons/   Home Screen app (iPad/iPhone/Android)
scripts/check.js  Checks that every room and spot is reachable (`npm run check`)
```
