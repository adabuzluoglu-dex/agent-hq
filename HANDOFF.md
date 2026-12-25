# Agent HQ — handoff for the next AI

This file is for an AI picking up work on **Agent HQ**. It covers:

- what the project is
- how the user wants you to work
- what has been done
- where things stand right now
- what comes next

It was written on 2026-12-01 and last updated on 2026-12-21, after the 🤖 autonomous team (§4). The work moved from a cloud session to the user's own computer on 2026-12-17 (see §5), and some rounds since were done in a cloud session again. `CLAUDE.md` has the short version; Claude Code reads it by itself.

---

## 1. The project in one minute

**Agent HQ** is a local AI host and manager. It has a **realistic 3D headquarters** (and, on weak PCs, the older 2.5D "guild hall") where **10 AI agents** work on the user's tasks around the clock. The models run on the user's own PC, usually through Ollama (LM Studio, llama.cpp and Jan also work).

- **Repo:** `adabuzluoglu-dex/agent-hq`, public, branch `main`.
  - Push with `git -c push.negotiate=true push origin main`.
- **Website:** https://adabuzluoglu-dex.github.io/agent-hq/
  - It is built from `site/` by `.github/workflows/pages.yml` on every push.
- **Releases:** https://github.com/adabuzluoglu-dex/agent-hq/releases
  - Each release has 5 packages: Windows x64, macOS arm64 and x64, Linux x64 and arm64.
- **Stack:**
  - Node.js 22, ES modules. The server is plain `node:http` with no framework.
  - The front end is vanilla JS plus a canvas (`public/`), and three.js r170 for the 3D view, vendored in `public/vendor/three/` and loaded through the import map in `index.html` (no bundler).
  - There are three dependencies: `@anthropic-ai/sdk`, `fflate` and `qrcode-terminal`. The only dev dependency is `esbuild`, used for packaging.
- **Languages:** the UI is in English and Turkish.
  - Every user-facing string lives in `public/locales/en.json` and `tr.json`.
  - The two files always have the same keys.

### The three brains (central idea)

- **Brain 2:** the local model (Ollama…). It does **all** the team's work.
- **Brain 1:** optional. It runs on Claude or Gemini with the user's own API key (`server/coach.js`).
  - It only **checks and coaches**: reviews, sending weak work back once, playbooks, a weekly check-up, debug reports, and tutoring our own AI.
  - It never does a task. It has a calls-per-day limit.
- **Brain 3 / "our own AI":** a tiny transformer written from scratch in `server/own/`, with no ML library.
  - It trains only on this PC.
  - It becomes "Brain 3" (a usable local AI) after reading **10 million tokens**.

---

## 2. How the user wants you to work (read this first)

- **Language:** the user writes in Turkish, sometimes English. **Answer in Turkish.** Keep answers short and concrete.
- **Releases:**
  - **Do not publish a GitHub release, and do not bump the version, unless the user says so.**
  - The user said: *"don't release every version with every command, in 5–6 commands I will tell you"*.
  - Pushing code to `main` is fine and expected.
- **A zip after every update (the user's standing request, 2026-12-17):** at the end of every round of Agent HQ changes, once it's pushed, build the Windows package and send it (as below) without being asked.
- **"Give me the zip file"** means:
  1. Build the Windows package: `node scripts/build-package.js --os windows --arch x64`.
  2. Send `dist/AgentHQ-Windows-x64.zip` to the user as a file. It is about 33 MB.
  3. Check first that it was built from the current `main`.
- **No pull requests.** Commit straight to `main` of `agent-hq`.
- **Commit messages:**
  - Write a clear body that says what changed and why.
  - End it with the attribution lines your environment asks for.
  - Don't put your model name in code, docs or commits.
- **Privacy:** never put the user's personal details (email, name) in commits, files or requests to outside services.
- **Before you push:**
  - Run `npm run check`. It has 21 suites and all must print `OK` (check-browser.js and check-studio.js drive a real headless Chrome when one is found; check-studio.js makes real videos when ffmpeg is there).
  - For UI changes, take a Playwright screenshot and look at it. Chromium is preinstalled; `require('playwright')` works.
  - Check at 400 px width: no horizontal scroll.
- **After a push:**
  - CI (`.github/workflows/packages.yml`) builds and smoke-tests real packages on Windows, macOS and Linux. Wait for it to pass.
  - Read the runs from the public API, e.g. `curl -s https://api.github.com/repos/adabuzluoglu-dex/agent-hq/actions/runs/<id>/jobs`.
  - On the user's own computer: `git push` with their login, and the Actions tab on GitHub (or `gh run list` / `gh run view` when `gh` is installed). In the old cloud session only `gh api` (REST) worked.
- **Code style:**
  - Comments explain *why*, in plain English sentences.
  - Interface texts are short and friendly.
  - New features get a test in `scripts/check-*.js` and a section in `docs/guide.md` (the long guide; the packages ship it as `app/README.md`). `README.md` is the short project page.
- **The user's messages are terse and sometimes cut off.** Read for intent; ask only when the answer would change what you do.

---

## 3. Map of the code

```
server/
  index.js        HTTP server, every /api route, SSE /api/events, whoIs()/guard() (who is
                  asking and what their role may do), /auth/* (sign in/out, /auth/ca),
                  /api/me, /api/server/* (the Server page), the gateway's /v1 and /ollama,
                  /healthz, /metrics, HTTPS on a second port (startHttps), /own/v1 (Brain 3),
                  shutdown, the "owner window" watch
  access.js       people, roles (api < viewer < operator < admin), scrypt passwords, sessions,
                  TOTP second step, API keys (only SHA-256 kept), lock-outs, allowed addresses
                  (net.BlockList), audit log; data/access.json (0600), data/audit.jsonl
  tls.js          own certificate authority + server certificates, written in plain JS (ASN.1),
                  renewed when a name/address changes or 30 days before the end; or own files
  gateway.js      model API: /v1 (OpenAI) and /ollama/api (Ollama) → the local AI, with the
                  key's models, rpm, daily tokens; a queue (parallel/queue); usage (gateway.json)
  monitor.js      samples every 5 s (CPU per core, memory, nvidia-smi GPUs, disks, network,
                  temperatures, event-loop lag), 1 h + 24 h history, prometheus()
  service.js      systemd (system or user + linger) / launchd service; addresses(); tailscale()
  pool.js         ⚡ Power, the mother: join keys (HQJ1.), codes (30 min), helpers (hqw_ tokens,
                  only hashes; data/pool.json 0600), long-poll jobs, Ollamas by address,
                  targets() and speeds (EWMA tok/s) for providers.js
  lend.js         ⚡ Power, a helper: data/lend.json (0600), hello every 10 s, one long-poll
                  loop per place, runs /api/chat on its own Ollama and streams it back
  httpc.js        node http/https requests with a custom CA (fetch can't), inspectTls()
  runtime.js      the agents' work loop (tasks, steps, tools), training, reviews, think()
  providers.js    talks to local AIs (Ollama / OpenAI-style), runTask()
  host.js         keeps the local AI (Ollama) running; phases: notInstalled/down/ready…
  local.js        Ollama: detect, install (winget or its own installer), start hidden, models
  coach.js        Brain 1 (Claude via the official SDK, or Gemini): ask(), jobs, daily limit
  config.js       data/config.json, cleaners (cleanOwn, cleanCoach…), COACH_JOBS
  own/            our own AI (Brain 3):
    net.js        transformer + hand-written backprop + Adam; STAGES (seed…forest, 6 sizes)
    bpe.js        byte-pair tokenizer (1024 tokens), MARKS {doc, task, answer, end}
    mind.js       child process that learns; commands: learn, pause, score, say, answer,
                  snapshot, state, exit
    index.js      OwnAI: what it reads, its instinct jobs (plan/ready/lane), Brain 3,
                  versions, export/import, view()
    tutor.js      Brain 1 or Brain 2 gives it lessons (lessons.jsonl)
    package.js    export .zip format, readOwnPackage() validation, versionOf()
    serve.js      OpenAI-compatible endpoint /own/v1/models, /own/v1/chat/completions
    instinct.js   small logistic learners + Job (earned/lost by accuracy)
  bunker/         offline library (ZIM files: Wikipedia etc.) + index
  chat.js         Chat page backend (any local AI, thinking, terminal tool with approval, Local
                  Web, Chrome and the team's tools); a chat whose AI is "claude-code" goes to
                  claudecode.js
  claudecode.js   Claude Code in the Chat: finds or downloads the native Claude Code program,
                  runs it per message (-p, stream-json), maps its messages to chat parts
  cc-approve.js   tiny MCP server Claude Code starts for "ask first" modes: its approve tool
                  asks the user in the chat (POST /api/chat/<id>/cc-approve)
  hq-mcp.js       MCP server Claude Code starts in every mode ("hq"): Agent HQ's tools from
                  GET /api/tools/mcp, each call POST /api/tools/call (chat + turn ids)
  browser.js      🧭 the user's Chrome: findBrowsers(), own profile (data/chrome-profile,
                  --remote-debugging-port=0 + DevToolsActivePort) or attach; Cdp over Node's
                  WebSocket; a tab per owner (task:<id>, chat:<id>, login:<site>); pageSnapshot()
                  (numbered text), click/type/press/scroll/back/screenshot; policy ask|read|free,
                  importantAction(), urlProblem(), never passwords/cards; session(owner,{approve})
  accounts.js     🔑 SERVICES (38 sites, sign-in cookies) + APIS (key services); data/accounts.json
                  (0600); check() from Storage.getCookies; blocked(url) = browser.guard;
                  teamRequest() adds the key server-side, same origin + path only
  gemini.js       ✦ Gemini: geminiStep() (generateContent, tools as functionDeclarations, the
                  model's turns kept with their thoughtSignature), geminiSchema(), mediaModels(),
                  geminiImage() (image models / Imagen), geminiSpeech() (TTS → WAV), geminiVideo() (Veo)
  cloudloop.js    Claude or Gemini writing one chat reply with tools (claudeReply, geminiReply): the
                  Chat's Claude/Gemini (chat.js cloudAnswer) and Brain 1's chat
  brain1chat.js   🧠 Brain 1 in the Chat: Claude (stream, thinking) or Gemini with hq_* + team tools
  hqinfo.js       what Brain 1 reads: hq_overview, hq_tasks, hq_task, hq_activity, hq_screen, hq_studio, hq_autonomy
  studio.js       🎬 the Money engine's studio: channels, write → render → approve → post (a browser
                  task with studio {kind, files, trusted}) → stats; tick() = autopilot; data/studio.json
  autonomy.js     🤖 the autonomous team: the owner's questions and brief, the permissions in one place
                  (verdict() answers runtime.approve), ideas → ventures → plans/steps/reviews on
                  Claude or Gemini, requests, lessons into memory; data/autonomy.json
  media.js        ffmpeg (found / installed, checked), the PC's voice, composeArgs() (zoompan, xfade,
                  the words as overlays, voices with adelay), the cover
  manifesto.js    the manifesto appended to Claude Code's system prompt (this PC, Agent HQ,
                  its API, what it can and can't do, the permission mode)
  terminal.js     shared terminal; stopAllRuns() on shutdown
  importer.js     a .gguf file brought into Ollama (blob + /api/create)
  anymodel.js     any model: resolveModelRef() (a name, hf.co / huggingface.co / ollama.com /
                  modelscope links, a .gguf link or path), searchHf(), hfModelFiles() (sizes),
                  downloadGguf(), hashGguf() (a file on this PC, read in place)
  apps.js         the user's own programs agents may run; stopAllApps() on shutdown
  documents.js, pdf.js, images.js, localweb.js, finder.js, shortcut.js (Start with Windows .lnk)
public/
  index.html, style.css, js/ui.js (all UI, about 10,800 lines; the Server page is the
                  renderServer()/renderSrv*() block before renderPanel()), locales/
  login.html, js/login.js   the sign-in page other devices get (open without signing in)
  js/game.js      the agents' behaviour, camera, minimap; draws the 2.5D hall or hands each
                  frame to the 3D view (Graphics '3d')
  js/world.js     the floor plan both views share (rooms, items, spots, walls, pathfinding)
  js/world3d.js   the 3D headquarters (class World3D): build steps, merging, lights per group,
                  screens, labels (CSS2D), people's states, camera. Mixes in world3d-rooms.js
  js/world3d-rooms.js  `Rooms`: materials(), box/cyl/pipe/put(prop), floors, walls, ceiling, doors,
                       furniture per item kind (make_<kind>) and the 3D-only extras (extra_<kind>)
  js/world3d-props.js  loadWorld(): models/world; surface(name, { like, tint, rough }), prop(name, { far })
  js/world3d-light.js  RoomLight (a volume of light per lamp group), FloorMirror, aimSun + soft shadows,
                       slabs() (tiles without repeats), natural() (ground without repeats)
  js/world3d-picture.js  Picture: MSAA scene → AO → join → TAA → bloom → meter → film; levels 2, 1, 0
  js/world3d-nav.js    pure: the walking map (furniture where it really stands), walkPath, slide
  js/world3d-items.js  `Items`: buildThings, pointAt (precise picking), setHot/outlineOf, hold, aim, placeFor
  js/world3d-walk.js   `Walk`: startWalk/stopWalk, updateWalker, keys + pointer lock + touch, lookAhead
  js/world3d-fx.js     Effects: confetti, water, steam, sparks (one Points draw)
  js/world3d-hands.js  `Hands`: the mug, tablet or phone of a pose, placed by the finger joints
  js/rail3d.js        `Rail3D`: the rail's places as small 3D things while the view is 3D
  js/looks3d.js       `Looks3D`: the look chooser's cards as small 3D worlds while the view is 3D
  js/world-things.js   pure: THINGS (sign + acts), PLACES, keyOf(kind, item), ASKING
  js/world-card.js     WorldCard (the card in the world; everything it does comes in as deps from ui.js), WalkHud
  js/world3d-sky.js    Sky: sun/moon light + shadows, sky dome shader (clouds, stars), fog, PMREM env
  js/world3d-city.js   City: ground, the HQ's lot, streets + markings, neighbours (facade shader with
                       rooms behind the windows), trees, lamps, traffic lights, cars + traffic
  js/world3d-people.js, world3d-motion.js   real people (models/people) and how they move
  js/world3d-kit.js    roundedBox/lathe/cushion/drape/bookRow, solidUV (real-size textures), leafCard
  js/world3d-plan.js   pure numbers: street grid, maxHeight (line of sight), litShare, signalAt, EXTRAS
  js/sun.js            pure: placeOf(timezone), sunAt(date, lat, lon), sunTimes, sunDirection
  models/world/, models/people/   the 3D view's CC0 packs (built by scripts/world and scripts/people)
  vendor/three/   three.js r170 + the addons used (OrbitControls, CSS2DRenderer, RoundedBoxGeometry…)
scripts/
  launch.js       start/stop/status/check/restart/uninstall; missingFiles() check of app/files.txt
  console.js      the "Agent HQ window" REPL (talk to the local AI, /task, /stop, /background…)
  agent.js        the `agent` command, like `ollama` (run, pull, list, ps, show, rm, cp, create,
                  search, sizes, own, agents, task, chrome, accounts, serve, start, stop,
                  install…); talks to the
                  running Agent HQ, starting it when needed; Ollama-style REPL and progress bars
  remote.js       the `agent` command's other computers: ~/.agent-hq/remotes.json (0600,
                  AGENT_HQ_CONFIG), pickTarget(); request()/inspectTls() come from server/httpc.js
  build-package.js  builds the 5 packages; bundles deps with esbuild; writes app/files.txt
  doctor.js, improve.js, hq.js, check*.js (tests; check-cli.js runs every agent command
                  against a pretend Ollama and a real Agent HQ; check-server.js the accounts,
                  TOTP, lock-outs, TLS, the gateway and the CLI signing in "from elsewhere";
                  check-pool.js ⚡ Power with two real Agent HQs; check-engine.js one model
                  in memory against a pretend Ollama, thinking, start settings, num_batch)
packaging/        launchers + READ ME per OS (windows/*.cmd, mac/*.command, linux/agent-hq),
                  and the `agent` command's launcher (windows/agent.cmd, mac/agent, linux/agent)
site/             the website (index.html, site.css, site.js with the Turkish texts)
.github/workflows/packages.yml   CI for 3 OS + the release job
.github/release-notes.md         notes of the next release (body of the GitHub release)
```

**Data folder** (`data/`, or `app/data` in packages): `config.json`, `state.json`, `chats/`, `workspace/`, plus `own/`. The `own/` folder holds:

- `tokenizer.json`, `model.bin`, `mind.json`
- `experience.jsonl`, `pages.jsonl`, `library.jsonl`, `lessons.jsonl`
- `own.json`
- `versions/<id>/`

**Package layout** (what the user extracts):

```
AgentHQ/
  Start Agent HQ(.cmd/.command)  (Linux: agent-hq)
  Check the local AI(.cmd/.command)
  READ ME.txt
  app/   node runtime, server, public, scripts, node_modules (bundled), files.txt, data/
```

---

## 4. What has been done (history)

### Glass interface and character studio

The shared chrome uses `public/glass.css` and offline line icons. Team and agent panels open the wardrobe in place. The selected character is the first entry in the role's bounded `wardrobe` array, stored through the existing agent config endpoint. `characters.js` validates the fields on both sides. `studio-preview.js` renders only on demand. The office replaces a changed mesh while retaining its location, label and current task. Desk view shows a simulated terminal, with no change to execution. Run `node scripts/check-3d.js --wardrobe` with Playwright for the optional visual and persistence test. Set `HQ_BROWSER_CHANNEL=chrome` for installed Chrome and `HQ_SHOTS` to a scratch directory to keep screenshots.

| Version / commit | What |
|---|---|
| **1.0.0** (release) | Guild hall, 10 agents, Ollama host, Brain 1 coach, our own AI (learning, instincts), bunker mode, missions, money engine, research lab, earnings, training, achievements, 8 looks, iPad/LAN mode with QR + access token, backups, PDF and documents, voice, pictures (ComfyUI / SD WebUI), Windows package |
| **1.1.0** (`f5612c7`) | 💬 Chat with any local AI (thinking shown, terminal tool asks first); 🌐 Local Web (search engine over downloaded articles); one shared ⌨️ Terminal; local-AI finder (searches every port); Ollama installs itself without winget; first start sets everything up; new website |
| `8efa8ea` | Graphics: **High / Low / Off**, Auto picks Low on a PC without a GPU; GPU-aware model choice (a small `qwen3:4b` on CPU only) |
| **0.12.0** (`3bfc843`) | The user asked for "version 0.12", so the numbering went from 1.1 to 0.12. Changes: no visible windows (hidden server and hidden Ollama console); clean folder (only *Start Agent HQ*, *Check the local AI*, *READ ME*, `app/`); **macOS and Linux packages**; CI on 3 OS; release with 5 packages |
| **0.13.0** (`791dc22`) | See below |
| **0.14.0** (released 2026-12-17) | Everything below that says "on main": the tutor and Brain 3, the .gguf import, Claude Code in the Chat, the 3D headquarters and the graphics picker, the `agent` command and any model, the server and ⚡ Power, the engine work, the looks' shapes, files with tasks and chats, Chrome and the accounts. New website sections and screenshots, release notes. The sections below keep their old "(on main, not released)" titles: all of it is in 0.14.0 |
| **0.2.1** (released 2026-12-22) | The user chose the number ("not v0.15 but v0.2.1, I'm skipping versions"): it comes after 0.14.0 although it sorts below it. Nothing in the app compares versions, and the release workflow marks the newest one itself (`make_latest`). In it: everything from "The polish round after 0.14" down: Gemini, Brain 1's chat with its actions, report and effort, the Money engine 2.0 and the 🎬 studio, Claude everywhere, pictures in the Chat, rescue, the character studio and the glass interface, the 3D headquarters' second and third versions, the 🤖 autonomous team |
| **0.2.2** (released 2026-12-23) | The rail and the look chooser in 3D while the view is 3D; `npm run lines` |
| **0.2.3** (released 2026-12-24) | Revolut, a bank's page always asks, the open-source files |
| **0.2.4** (released 2026-12-25) | Agent HQ as a program: `.exe`, `.dmg`, `.AppImage`; one logo |

The newest release is **v0.2.4**, so `releases/latest` serves 0.2.4. There are older tags v0.2.3, v0.2.2, v0.2.1, v0.14.0, v0.13.0, v0.12.0, v1.0.0 and v1.1.0.

### 0.13.0 (`791dc22`)

- **Extraction bug fixed.** Windows' *Extract All* was leaving files out (e.g. the SDK's `api.js`).
  - Dependencies are now bundled into one file each with esbuild.
  - The zip went from 1,434 to about 139 files; the longest path is 77 characters.
- **Missing-file check.** Every start checks `app/files.txt` and names any missing file.
- **Launchers detect a non-extracted .zip.** If started from inside the .zip, they say to extract it first.
- **Closing and deleting fixed.**
  - *Start Agent HQ* opens **one console window that stays open** (`scripts/console.js`). In it you can type to talk to the local AI, and use `/task <agent> <what>`, `/agents`, `/status`, `/new`, `/open`, `/check`, `/log`, `/background`, `/stop`, `/quit` and `/uninstall`.
  - Closing the window **stops Agent HQ**: the server watches the window's process ID (`AGENT_HQ_OWNER_PID`).
  - `/background` keeps it running.
  - `/uninstall` stops everything and removes the Start-with-Windows shortcut, so the folder can be deleted.
  - Ollama and its installer now run with the home folder as working directory, so they don't lock the app folder.
- **CI additions:**
  - Windows extracts the zip with Explorer's own engine (Shell.Application) and checks every file.
  - It tests that closing the window stops the server, then runs uninstall and deletes the folder.

### `fad5441` (on main, **not released**)

These are our own AI features the user asked for:

- **Tutor** (`server/own/tutor.js`):
  - While the team is idle (lessons per day: 0, 5, 10, 25 or 50; default 10), our own AI answers one of the team's recent tasks.
  - Brain 1 or Brain 2 marks the answer 0–10 and writes a better answer, 2–3 short lessons, and 0–2 topics to read.
  - The lessons go to `lessons.jsonl`. The mind learns from them, reading each one twice, and reads the suggested topics on the web.
  - Setting `own.tutor`: `auto` (Brain 1 if it can, else Brain 2), `coach`, `local` or `off`.
  - Brain 1 has a new job switch, `teach`.
- **Brain 3** (`server/own/serve.js`):
  - At `BRAIN3_TOKENS` (10M; the env var `HQ_BRAIN3_TOKENS` overrides it), our own AI is promoted.
  - It answers OpenAI-style at **`/own/v1`** (`/models` and `/chat/completions`, streamed or not; model id `our-own-ai`).
  - The Chat lists it as "Our own AI · Brain 3".
  - The Training page has an "Ask it" box and shows three brains.
  - New achievement: `three_brains`.
  - A Bearer token counts as the access code (LAN mode).
- **Versions, export and import** (`server/own/package.js`, plus methods in `server/own/index.js`):
  - **Versions:**
    - Saved by themselves when it grows a size, when it becomes Brain 3, and before an import or a restore; they can also be saved by hand.
    - The newest 6 are kept in `data/own/versions/`.
    - Version number = `stage+1 . millions of tokens read` (e.g. 4.12).
  - **Export** is one `.zip` containing:
    - `own-ai.json` (manifest with SHA-256 of each file)
    - `tokenizer.json`
    - `model.bin` (weights only, without the Adam state)
    - `mind.json`
    - `lessons.jsonl`, only when asked
  - **Import** validates everything first: format, hashes, tokenizer, and that the model shape matches a STAGE. It saves the current one as a version, swaps the files, and restarts the mind.
- **API routes:**
  - `GET/PUT /api/own`
  - `POST /api/own/lesson`, `/api/own/answer`
  - `GET/POST /api/own/versions`, `POST /api/own/versions/:id/restore`, `DELETE /api/own/versions/:id`
  - `GET /api/own/export?version=&lessons=1`
  - `POST /api/own/import?name=` (raw zip body)
- **Test:** `scripts/check-brain3.js` runs a real mind process with these env vars: `HQ_OWN_MAX_STAGE=0`, `HQ_OWN_THREADS=1`, `HQ_BRAIN3_TOKENS=4000`, `HQ_TUTOR_EVERY_MS=1000`.
- **UI fix:** the brain cards stack when the panel is narrow.
- **CI:** green on all 3 OS.

### The commit after `fad5441` (on main, **not released**)

It followed the user's "continue the code":

- **Import a .gguf model file into Ollama** (`server/importer.js`):
  - It lives on the Local AI page, under "Import a model file".
  - The upload streams to `data/imports` while its SHA-256 is computed; anything without the `GGUF` magic is refused.
  - Then `HEAD`/`POST /api/blobs/sha256:<hex>` (201), then `POST /api/create {model, files: {"<file>.gguf": "sha256:<hex>"}}`, reading the streamed status lines.
  - Progress shows as `host.state.importing`. The route is `POST /api/host/import?name=&file=` (this PC only).
  - The Ollama API was checked against its docs.
- **Brain 3 remembers the conversation:**
  - `serve.js turnsOf()` reads the earlier turns.
  - `bpe.js conversationTokens()` writes them as task/answer pairs, newest first, within half its context.
- **The agents' apps stop on shutdown on every OS:**
  - `apps.js` tracks the running apps, and `stopAllApps()` runs in `shutdown()`.
  - A task's runs already stopped when the task was aborted; a "Test" run in the Apps tab did not.
- **Tests:** in `check-setup.js` (a fake Ollama for the import; an app with a child process, stopped) and in `check-brain3.js` (conversation tokens).

### `df293f4`: Claude Code in the Chat (on main, **not released**)

The user asked (in Turkish) to connect Claude Code to the Chat through the API key, so it writes code and takes over the computer, with a manifesto sent first (optional) so it knows the system and what it can and can't do.

- **The AI list of the Chat** has "Claude Code" (`url: 'claude-code'`). It uses Brain 1's Claude API key (Settings › Brain 1); without one, the chat says so and offers to open Brain 1.
- **The program** (`server/claudecode.js`): Claude Code's own native binary.
  - An installed `claude` (PATH, `~/.local/bin`, `~/.claude/local`) is used if found; else it is downloaded **on demand** from npm (`@anthropic-ai/claude-agent-sdk-<os>-<arch>`, sha512 checked, extracted as it streams) into `data/claude-code/<version>/`. It is not bundled: its licence is commercial.
  - `HQ_CLAUDE_BIN` overrides it (a `.js`/`.mjs` runs under node; the tests use a fake one).
  - Each message runs `claude -p --output-format stream-json --verbose --include-partial-messages --model M --permission-mode X [--resume S] [--append-system-prompt-file F]`, the prompt on stdin. The session id is kept per chat, so the conversation continues.
- **Modes** (per chat): `full` (bypassPermissions, the user's chosen default), `edits` (acceptEdits), `ask` (default: every tool asks), `plan`. As root, `full` falls back to `edits` (Claude Code refuses bypass as root) and the chat says so.
- **Asking first:** for `edits`/`ask`, `server/cc-approve.js` is passed as an MCP server with `--permission-prompt-tool mcp__agenthq__approve`; the question shows in the chat with Yes / Always / No.
- **The manifesto** (`server/manifesto.js`, on by default, a chip to switch it off, 👁 to read it): made fresh for each message from the live state; appended to Claude Code's system prompt.
- **The chat shows** its text, thinking, each tool as a card (command, file, output), the cost and turns of each answer.
- **Test:** `scripts/check-claude-code.js` (a fake claude, a fake registry, the root fallback).

### The 3D commit: the realistic 3D headquarters (on main, **not released**)

The same request ended: *"we'll change the system's design, a full remake: design a hyperrealistic 3D game, but take care to keep the same features"*. The user chose: a **modern AI headquarters** (glass and steel office floor, city view), **stylized humans**, and **keep the 2.5D view for weak PCs**.

- **Graphics** now has 5 choices: Auto, **High = 3D** (`'3d'`), **Medium = the 2.5D hall** (`'high'`, the old High), Low (2.5D), Off. Auto picks 3D with a GPU and Low without one; if 3D is slow even after it turned its effects off, Auto steps down to the 2.5D hall. No WebGL 2 → the 2.5D hall (`on3dFail`).
- **How it hangs together:** `Game` (game.js) keeps all behaviour (walking, spots, statuses, chats, celebrations). With quality `'3d'` it lazily imports `world3d.js`, and each frame calls `view3d.render(dt)` instead of `draw()`. Camera calls (focus, follow, zoomBy, panBy, resetCamera, setInsets) and the minimap are passed on. `game.followId` is shared (World3D reads and writes the game's).
- **World3D** maps the grid 1:1 to metres (x → X, y → Z). Every item kind of `world.js` has a `make_<kind>` model (checked by `check-3d.js`); static meshes are merged per material. The office screens are canvas textures showing the agent's work; the AI core's colour follows `game.world.aiState`; the gold bars follow `hoard`; sun, sky, lamps and the city's windows follow `game.clock`.
- **People:** a capsule rig per agent (shirt in its colour, skin from the same 10 tones as the 2.5D sprites, hair colour); poses stand / walk / sit (typing at the desk while working) / sleep (on the daybed).
- **Labels** are HTML (CSS2DRenderer in `#world3d-labels`): name, level, status icon, activity with a progress line, speech, ❗ when asking, 📜 unread. Room names come from `game.labels3d` (locale keys `rooms3d.*`), hidden when far away on small screens.
- **Effects:** PMREM RoomEnvironment, PCF soft shadows (4096), GTAO, bloom (threshold 1.6: only lights glow), ACES. `adapt()` drops GTAO, then all effects and the pixel ratio, when frames are slow (see the graphics-switching commit below).
- **Camera:** OrbitControls (left drag pans, right drag turns, wheel zooms to the cursor; one finger pans, two turn and zoom). `fit()` searches the distance at which the floor's corners fit the uncovered part of the screen (portrait screens look along the floor from the east).
- **Test:** `scripts/check-3d.js` (static: imports resolve through the import map, a model for each item kind, locales). `node scripts/check-3d.js --browser` also opens it in headless Chromium (SwiftShader): it starts, 10 name tags, a click opens the agent, switching to 2.5D and back.
- **Gotcha:** in headless Chromium the page draws with SwiftShader (seconds per frame), so Playwright's `click()` times out on the 3D page; dispatch events with `page.evaluate` instead. Auto never picks 3D there (no GPU), so use `?graphics=3d`.

### The graphics-switching commit (on main, **not released**)

The user wrote (Turkish): *"I see a problem in switching graphics: fix the bugs, go over it, and update the graphics picker."* Found and fixed:

- **No sign of loading:** switching to 3D left the 2.5D hall up for seconds with nothing said, then the page froze while the shaders compiled. Now `World3D.build()` builds in 8 steps with a frame between them (cancellable), compiles shaders with `compileAsync` (`KHR_parallel_shader_compile`; plain `compile` without it), draws one frame unseen (`data-loading3d` keeps the canvas laid out but hidden), then fades in over the 2.5D hall. `#world3d-loading` shows the per cent on the map.
- **Races:** switching away while it builds sets `building3d.cancelled`; the build stops at its next step and `release3d()` disposes it and swaps in a fresh canvas. Choosing 3D again meanwhile restarts it once the old build lets go.
- **Lost WebGL context** (driver reset, sleep, too many contexts) had no handler: the 3D view froze. Now `webglcontextlost` → `game.lost3d()`: the 2.5D hall, a new 3D view after 1.5 s; the third loss in a minute → `fail3d('lost')`.
- **Leaked context** when the `World3D` constructor threw after making its renderer: now released (`canvas3dUsed`).
- **Auto** judged the 3D view while it was still loading (its frames were the 2.5D hall's) and could step down twice in a row right after a change; it now waits for the build and 5 s after every change (`graphics.since`), and only steps 3D down once its effects are at 0. Choosing Auto again re-reads the device (`resetAuto`); `?graphics=3d` followed by Auto no longer kept '3d' on a GPU-less browser.
- **Effects:** the composer's pixel ratio never followed the renderer's (`composer.setPixelRatio` in `resize`); `adapt()` steps 2 → 1 → 0 through `applyQuality()` (AO, pixel ratio 2 / 1.5 / 1, shadow map 4096 / 2048 / 1024).
- **White glare** over half the floor around 13:00–15:00: the sun stood opposite the camera and mirrored in the glossy dark-marble treasury floor, and sunlit white marble crossed the bloom threshold. The sun now comes from the camera's side (`z = +0.3`), polished floors are a little rougher, the bloom threshold is 1.6 and its strength 0.22 by day, 0.45 at night.
- **Picker** (`graphicsPicker()` in ui.js): radio cards for the 5 choices with icon, name, description and badges (*Recommended here* = `suggestedGraphics()`, *In use* = what's drawn, *Loading n%*, *Not available here* with the reason), this device's GPU (`probeGpu()`, `gpuName()`) and frames a second, and the **3D detail** segmented control (Auto / Full / Balanced / Fast → `hq-detail3d`, `game.setDetail3d`, `World3D.setDetail`). It redraws itself when the state changes (`graphicsState()`, a 1 s timer while open), keeping the focus.
- **Test:** `check-3d.js --browser` now drives the picker: switching during loading and back, Off and on, a fixed detail, and a forced context loss.

### The agent-command commit (on main, **not released**)

The user wrote (Turkish): *"just as Ollama starts in cmd with `ollama run`, make the same `agent run`, `agent pull`, etc.; give the system an interface where every AI model can be loaded, and one that develops and writes its own AI. A server with 256 GB RAM is ready."* Built:

- **`agent` command** (`scripts/agent.js`, launchers `agent.cmd` / `agent` in every package, `bin` in package.json): Ollama's commands with Ollama's look (progress bar, `>>>` REPL with `/set`, `/show`, `/load`, `"""`, thinking dimmed, `--verbose` stats), plus `search`, `sizes`, `own …`, `agents`, `task`, `serve`, `start`, `stop`, `status`, `setup`, `doctor`, `install` (PATH on Windows, a shim in /usr/local/bin or ~/.local/bin elsewhere). It works through Agent HQ's API (`X-Access-Token`), and starts Agent HQ in the background when it isn't running. `run` talks to Ollama directly (`/api/chat`), to our own AI (`our-own-ai` → `/own/v1`) or to an OpenAI-style local AI. `create` reads a Modelfile (`parseModelfile`); a `FROM` that is a .gguf file is imported under a temporary name first.
- **Any model** (`server/anymodel.js`, `POST /api/host/add {ref, name?}`, `POST /api/host/import-cancel`, `GET /api/host/search`, `GET /api/host/files`): one box on the Local AI page (and `agent pull`) takes an Ollama name, a Hugging Face repo or link (Ollama pulls `hf.co/USER/REPO:QUANT` itself), a link to a .gguf anywhere (Agent HQ downloads it, then `createInOllama`), or a .gguf on this PC (only from this PC; read in place, no copy). Words search Hugging Face (GGUF, by downloads); **Sizes** lists the quants with "fits / tight / too big" against this PC's memory and a suggested pick. Gated models → `any.gated`.
- **Big servers:** RECOMMENDED gained `qwen3:30b` (MoE, 32 GB) and `gpt-oss:120b` (MoE, 96 GB, `big`: hidden where it doesn't fit). Without a useful GPU the setup picks `gpt-oss:120b` from 120 GB, `qwen3:30b` from 48 GB, else `qwen3:4b`. Our own AI learns on up to 32 cores on a PC with 16 or more (`mind.js` THREADS; never more than a quarter of the memory ÷ 512 MB; `HQ_OWN_THREADS` up to 64).
- **The 256 GB server** was not reachable from the cloud session (no computer folders were shared). The user was told to run the Linux package there (`./agent install`, `agent setup`, `agent pull …`, `./agent-hq start --lan --no-open`), or to share a folder through Remote Control in the Claude desktop app on that computer.
- **Honest limit:** our own AI still trains in plain JavaScript on the processor; more memory and cores make it learn faster, not make it a large model. A big server's real gain is running big MoE models through Ollama.
- **Test:** `scripts/check-cli.js` (in `npm run check`): the resolver and Hugging Face parsing with a fake fetch, Modelfile parsing, then every command against a pretend Ollama (models, blobs, `/api/create`) and a file server.

### The server commit (on main, **not released**)

The user wrote (Turkish): *"make the app a very comprehensive server interface that can be connected to remotely; add every detail you can think of."* Built:

- **Identity** (`whoIs` in index.js): a request from this PC (loopback socket, no proxy headers, Host localhost/127.0.0.1/::1) is `pc` (admin, `here`). Everything else needs a session cookie (`hq_session`, HttpOnly, SameSite=Strict), the access code (`owner`), or an `ahq_…` key (`Authorization: Bearer`, `X-API-Key`, `X-Access-Token`, `?token=`). A request through a proxy on this PC counts as remote, with the proxy's X-Forwarded-For as its address (the tests use that). `guard()`: api keys only for the gateway, viewers GET only, `adminOnly()` routes.
- **Accounts** (`server/access.js`): roles, scrypt, sessions (12 h, or 30 days that renew), TOTP (a code works once: `lastStep`), keys with models/rpm/daily tokens/expiry, lock-out (10 fails an address, 5 a name from an address, 15 min; never this PC), allowed addresses (`wouldAllow` refuses a list that would lock the admin out), `remoteAdmin` only settable here, notifications on a new address, audit log (5 MB, then `.1.jsonl`).
- **HTTPS** (`server/tls.js`): a second port (default 3443, listens on 0.0.0.0), own CA (ECDSA P-256), server cert 397 days with every name and address of this PC + Tailscale + the extra names; `https.only` sends plain HTTP from elsewhere there (308). `/auth/ca` gives the CA.
- **Gateway** (`server/gateway.js`), **monitor** (`server/monitor.js`), **service** (`server/service.js`), `/healthz`, `/metrics`.
- **The Server page** (🛰️ in the rail, `state.srv`, polled every 5 s): Overview, Access (addresses + QR, open/close, HTTPS, CA, service), People, API keys, Model API, Security (allowed addresses, lock-outs, audit), Logs (the app's log from memory when it wasn't started by the launcher). Non-admins see only their own account (password, second step, sessions). The top bar's `#btn-me` chip shows who is signed in.
- **The `agent` command on other computers** (`scripts/remote.js` + agent.js): `login` (http→https redirect followed, own CA trusted by fingerprint or `--yes`, re-exec with `NODE_EXTRA_CA_CERTS` in `withServerCa()` because fetch reads extra CAs only at start), `logout` (revokes its key), `remote list|use|add|remove`, `--remote NAME|URL|local`, `AGENT_HQ_URL`/`AGENT_HQ_KEY`/`AGENT_HQ_CA`; `server …`, `user …`, `key …`, `sessions`, `devices`, `audit`, `lockouts`, `top`, `service`. `run` on a remote talks to its AI through the gateway; `pull ./file.gguf` uploads the blob to the remote.
- **Test:** `scripts/check-server.js` (in `npm run check`). The CLI part needs another address of this computer (127.0.0.2, or a network address) and is skipped with a note when none answers.

### The ⚡ Power commit (on main, **not released**)

The user wrote: *"add a feature on server part where one mother pc can run and remotely connect to the other connected pc's and it will use their power to run for ai that is run on the main/mother pc … make its agents run faster"*. Built (Server › ⚡ Power, `agent pool|join|lend|leave`):

- **Protocol** (all under `/pool/`, before the sign-in gate, its own `hqw_` token): `POST /pool/join {code,name,hw,id}` → `{id,token,mother,name}`; `POST /pool/hello` every 10 s (models, loaded, ready, slots, pulls, error, lent) → `{slots,paused,want}`; `GET /pool/work` long-polls 25 s → a job `{id,op:'chat',body}` or 204; `POST /pool/work/:id` streams the Ollama ndjson back (chunked); `POST /pool/work/:id/fail`; `POST /pool/leave`. The helper always connects to the mother (works behind NAT). A wrong code counts as a failed sign-in for lock-outs.
- **Join key** `HQJ1.` + base64url `{u: urls, c: code, f: CA fingerprint}`; HTTPS addresses first. With a self-made certificate the helper requires `signedByCa` and the key's fingerprint (`pool.fingerprint` otherwise), then pins that CA for every request (`server/httpc.js`, since fetch can't take a CA).
- **Scheduling** (`providers.js`): `slots` hold `{busy, owner, freedAt, target, gone}`; `syncSlots()` = this PC's `localLimit` + each `pool.targets()` helper's places. A task returns to the place it used last (the helper has its KV cache); otherwise the fastest open place by `pool.speedOf(target, model)` (EWMA tok/s); unmeasured helpers score `own × pool.guess(hw)` (3 with a ≥4 GB GPU where the mother has none, 0.3 the other way round, else 0.9 so this PC goes first). Only helpers that have the model are used; `pool.ask(model)` puts it in their `want` (they pull it when `allowPull`). `release.pc` names the PC (not `release.name`: a function's `name` is read-only).
- **Failover:** a remote error, a non-ok answer or a stream cut before `done` throws `elsewhere` → `release.forget()`, the step runs again (`step--`); after 3 the task is `localOnly`. `pool.offline()` (35 s without hello, or the leave) rejects jobs not started and destroys started ones. `PICKUP_MS` (20 s) only fails a job nobody took.
- **What crosses:** `portableBody()` drops num_thread, num_gpu, main_gpu, num_batch, low_vram, use_mmap, use_mlock, numa; the helper adds its own `num_thread` from its `config.speedOf(model)`.
- **Ollamas by address** (`pool.addOllama`, tested with /api/tags, polled every 20 s) are called directly with `portableBody`.
- **Instance id** `data/instance-id`: a PC can't join itself (`pool.self`). A helper removed by the mother forgets the join (`lend.removed()`), and a 401 from a mother it already left is ignored.
- **Test:** `scripts/check-pool.js` (in `npm run check`): unit tests of the key and the book, then a mother (HTTPS on) and a helper (separate DATA_DIRs) with pretend Ollamas: bad key/code/fingerprint, the pull, 4 tasks over both PCs, options per PC, pause, `SIGKILL` of the helper mid-step (steps redone on the mother), the restart rejoining by itself, `agent pool` commands, remove, an Ollama by address, the pool off. It needs a network address of this computer (skipped with a note when there's none).
- **Honest limits:** one request runs on one PC (no splitting a model over PCs; over a network that's slower). The gain is more agents at once, and steps going to faster (GPU) PCs. Helpers see the prompts they run.

### The second ⚡ Power commit (on main, **not released**)

The user wrote (Turkish): *"bütün özelliklere yeni feature lar ekle ve geliştir bu ikisini o kadar detaylı yap ki kodunun üstünde yaz"*, read as: add features everywhere, and develop Server and ⚡ Power in depth. For Power:

- **Generic jobs.** `pool.request(id, path, body, signal, {label})` for any path in `POOL_PATHS` (Ollama's /api/chat|generate|embed|embeddings, OpenAI's /v1/chat/completions|completions|embeddings); `pool.chat()` is `/api/chat`. Helpers say `caps: ['chat','http']` in their hello; a job is `{op:'chat'}` (an agent's step, streamed, failures go back as `fail`) or `{op:'http', path}` (as the requester sent it; the helper uploads its status and type in `X-Pool-Status`/`X-Pool-Type`, so the model API's errors pass through). An old helper (no `http` cap) only gets /api/chat.
- **`takeHelper(model, {label, http})`** (providers.js) takes a free helper place at once, or null, for requests outside the agents' line: only when the helper has the model and scores higher than this PC, or this PC's places are all taken. Used by the **gateway** (`gateway.pool`; a 404/5xx or an error from the helper falls back to this PC; `recent[].pc` says who answered) and the **Chat** (`chats.pool`; `ollamaStep({via})`; a failure before anything came retries here and skips helpers for 60 s; `reply.pc`).
- **Routing modes** `pool.data.mode`: `fastest` | `helpers` (this PC scores 1e-6) | `here` (1e9). A helper with the model in memory (`loaded`) scores ×1.15. `PUT /api/server/pool {on, mode, notify}` → `pool.settings()`.
- **Speed test** `POST /api/server/pool/measure {model?}` → `pool.measure(model, {local})`: one short non-streamed `/api/chat` (num_predict 160, temperature 0) on this PC and every helper with the model, at once; tok/s from `eval_count / eval_duration` (the last line, so a streamed answer works too); the result replaces the speed estimate and is kept as `data.measured`.
- **Watching:** `running` per PC (pool: every request; this PC's agents: `providers.activity()`), `onlineSince`, `history` (steps and tokens per hour, 48 h kept in pool.json, saved every 5 min, shown for 24 h), `/metrics` gauges `agenthq_pool_*`. Agents: the runtime's `ctx.onPlace(pc)` sets `live.place` (cleared at idle) → card badge, `agent agents`.
- **Events:** `onEvent({type:'online'|'offline'})` after 2 minutes away/online → the audit log, and a phone notification when `pool.data.notify` and notifications are set up (`poolEvent` in index.js).
- **Wake-on-LAN:** the helper's hello sends its non-internal MACs; `POST /api/server/pool/workers/:id/wake` sends the magic packet (`magicPacket()`) to 255.255.255.255 and each interface's directed broadcast, ports 9 and 7.
- **Helper's owner:** `ownFirst` (default on: lend `offered − ownBusy()`, where index.js gives `providers.activity().local.length`) and `hours {on, from, to, days}` (`inHours()`, over midnight belongs to the start day); outside: slots 0, `note: 'pool.hours'` shown on the mother.
- **CLI:** `agent pool measure|mode|notify|wake`, `agent lend hours|own-first`. **Test:** check-pool.js adds the magic packet, `inHours`, history, the speed test, the model API (OpenAI and Ollama ways) and a Chat on the helper, the modes, the running list, lending hours, wake and /metrics.

### The Server commit after it (on main, **not released**)

The same request, for 🛰️ Server:

- **🛡️ Security check-up** (`server/checkup.js`, pure): `checkup(snapshot)` → `{score, grade, items: [{id, level ok|info|warn|bad, vars, fix, tab}]}`, worst first; score = 100 − 25 per bad − 8 per warn; grade great ≥90, good ≥70, fair ≥45, weak. `securityCheckup()` in index.js builds the snapshot (lan, https state, allow, users with twoStep, keys, gateway, 24 h `login-failed` from the audit log, lock-outs, pool helpers, invites, service). Items: open, https, allow, accounts, twoStep, remoteAdmin, metrics, notify, keys (admin keys; never-ending keys unused 90 days), cors, failures, pool (helpers over plain HTTP), invites, service. `GET /api/server/checkup`; `POST /api/server/checkup/fix {id}` maps a `FIXES` id to a `setSettings` patch (`allow-lan` checks `wouldAllow`; `https-only` needs HTTPS running → `checkup.httpsFirst`; `remote-admin-off` may be done from elsewhere), audits `checkup-fix`, restarts HTTPS when it changed, answers the new check-up. Words: `checkup.<id>.<level>` and `…Hint` in the locales.
- **🔗 Invite links** (access.js): `createInvite({role, note, days 1–30, uses 1–50}, by)` → the list row + `code` (`hqi_` + 18 random bytes, base64url; only its sha256 is kept in access.json; at most 50 open; never the `api` role). `peekInvite(code, ip)` / `acceptInvite({code, name, password, remember, ip, ua})`: a wrong code is `failed(ip)` (lock-outs) and `invite-failed` in the audit log; accepting runs `addUser` (the usual name/password rules), counts the use, notifies, and returns `login()`. Routes: `GET /auth/invite?code=` and `POST /auth/invite` (before the sign-in gate, `ipAllowed` checked, sets the session cookie); `GET|POST /api/server/invites` (POST adds `links` from `reachableAt()`), `DELETE /api/server/invites/:id`. The sign-in page reads `?invite=`, shows the role and the end, asks for a name and the password twice.
- **🚨 Alerts** (`server/alerts.js`, data/alerts.json): `observe(sample)` every 30 s from `monitor.last`; cpu/mem/temp (the hottest of the CPU and the GPUs) only when every reading of the last `minutes` was over the limit (and there are readings for most of the window); disks at once; sign-ins from `access.recentFailures()` (15 min); helpers from the pool's events (`alerts.helper(e)`). `raise()` lists one alert per kind+subject while it lasts (no new message), notifies once (`words()` fills `alert.<kind>.title|text` in the PC's language), audits `alert`; it ends when the value is 3 below the limit. `dismiss(id)` hides an open one until it ends (so it doesn't ring again), removes an ended one; `*` clears the ended. `GET|PUT /api/server/alerts`, `DELETE /api/server/alerts/:id|*`. `/metrics` `agenthq_alerts_active`; the overview counts `alerts` and `invites`.
- **UI** (ui.js): `srvAlertsBox()` on Overview (open ones, the earlier ones folded, the limits form), `srvInvitesBox()` on People (form, the new link shown once with copy buttons, the open ones with Revoke), `srvCheckupBox()` on top of Security (score, items, Fix buttons, Open → buttons that switch tabs; the tab click handler now marks tabs by name since those buttons carry `data-srv-tab` too).
- **CLI:** `agent server checkup [--all] [--json]` (exit 2 while something is red), `agent server checkup fix ID`, `agent server alerts [on|off|clear|dismiss ID|limits --cpu N …]`, `agent user invite [--role --days --uses --note]` (only the link when piped), `agent user invites`, `agent user uninvite ID`; `agent top` lists the helper PCs and the open alerts. New value flags: uses, note, cpu, mem, disk, temp, minutes, failures, notify.
- **Test:** check-server.js adds invites (unit: roles, uses, revoke, guessing locks out, hash only, kept over a restart), the check-up (wide open = 3, half, locked = 100, only this PC), alerts with a fake clock (a peak is no alert, one message, a dip inside the window, heat, disks, sign-ins, helpers, dismiss, off, messages off, kept), and end to end: check-up + a fix + a refused fix, an invite used from "another device", used up, revoked, the alerts API, `/metrics`, and the CLI commands. check-pool.js checks `agent top` with a helper.

### The engine commit (from the user's "AgentHQ V0.6" zip; on main, **not released**)

The user changed the Windows package on their own PC (another session) and sent it back as a zip; those 16 files were taken over as they were (`server/local.js, providers.js, host.js, speed.js, config.js, chat.js, gateway.js, index.js, runtime.js, own/index.js, own/tutor.js, own/mind.js, bunker/index.js`, `public/js/ui.js`, both locales), then built on:

- **One model in memory** (providers.js): `turn = {model, inflight, members, switching, holds, failed}` for this PC's Ollama only (`setEngine({base…})`, `gatedBase`). `turnFor(req)` → go | wait | switch | adopt | fail; `switchTo` unloads the others, waits for Ollama to let go, warms the model with `optionsFor`; a failed load warms the one before back, `onError`, fails the requests (`err.localMemory` / `err.overloaded`), `FAILED_MS` 60 s. `holdEngine({signal, why})` for restarts, the takeover and the speed test. `modelTurn(model, {owner, keep, base})` for work outside the agents' places (Chat, gateway WRITES, Try it, host load/doctor, bench). `readAhead` and our own AI's tutor are `noSwitch` (they never load a model). **New here:** `turnView()` (model, since, switching, held = why, waiting [{model, n, since}]) and `onTurn` → host `state.turn` → the Local AI page (`laiTurnBox`), `agent ps`, `agent top` (metrics `localAi.turn`).
- **Thinking** (local.js `thinkFor`): 'low' sends `think:false` always; `thinkRefused` + `NO_THINK` ask again without it; host `thinkOf` for the Chat/Try it/doctor.
- **Taking Ollama over** (local.js `takeOverOllama` / `stopForeignOllama`: only a process named *ollama* listening on the port, and its *ollama* parent app; `engineEnv` keeps the user's `OLLAMA_*`, `hostFits`, flash always '0'/'1'; `engineSignature` → `own.sig`; host `wantsTakeover` (localAutoStart on, nothing busy, 30 min after a failure), `applyEngineSettings` after a settings PUT. **New here:** the Local AI page says when it was taken over (`localai.takenOver`).
- **num_batch**: `localBatchOn`/`localBatch` (config `batchFor`: 0 when the profile says that size isn't ok), `runOptions` adds it; the speed test's `batchTest` (`batchWorks`) and `flashTest` (`chooseFlash`), due reason `'batch'`.
- **Our own AI**: `teach()` → `'queued'` while the team works (`teachPending`, started by `tick` after QUIET_MS idle; `pause()` keeps the rest); learning, web reading and the library feed stop when the team needs the PC. **New here:** the button says *Waiting for the team (5 min)*.
- **Test:** new `scripts/check-engine.js` (in `npm run check`): thinkFor/thinkRefused, engineSignature/hostFits/engineEnv, cleanBatch/batchFor/runOptions, chooseFlash/batchWorks, the teach queue on a bare OwnAI, and the turns against a pretend Ollama (wait, swap order, onSwitch/onTurn, no line-jumping, a model that doesn't fit → the one before back, fail fast, holds, another computer not held, keep + yieldSlot, abort).

### The engine bug round after it (on main, **not released**)

The user asked to find the mistakes in that work. Found and fixed (each with a check in check-engine.js that fails on the old code):

- **Taking Ollama over stopped the user's Ollama again and again.** A takeover that couldn't work (Linux's Ollama service under its own user, a Windows service, a program that starts Ollama again at once) was retried every 30 min forever, each time stopping Ollama and holding every request ~15 s. Now `takeoverPlan(me, parent, {uid})` (local.js, pure) decides first: not Ollama → left alone; another user's process (POSIX uid ≠ ours, unless root) or a Windows service parent (services.exe, nssm, winsw, srvany) → used as it is, nothing stopped; an `ollama*` parent app → app then server. Refusals are `permanent`. host.js `takeoverDue(last)` (pure): permanent → never by itself; else after 30 min, then 60, at most 3 tries; force (Start/Restart) always. A user's own Ollama orphaned to PID 1 is still taken over (only the uid decides on POSIX).
- **A dead Ollama of ours stayed "ours".** `own` wasn't cleared when the Ollama Agent HQ started exited by itself; a later Ollama (the app) then counted as ours, and a restart would `taskkill /T` the old PID, which Windows may have given to another program. spawnEngine's `exit` now clears `own`.
- **A no-load request (reading ahead, the tutor) blocked the model in memory.** It sat in the line as "another model waits", so no new task for the current model started until everything drained, and then it failed anyway. Now it fails at once when another model has the turn and never counts as waiting (`othersWaiting()` skips `noSwitch`). `modelTurn` takes `noSwitch` too.
- **Another model could wait for ever.** A long task kept the turn as a "member" step after step. `TURN_FAIR_MS` (3 min, `HQ_TURN_FAIR_MS` for tests): once another model's request has waited that long, members don't go on and the switch happens after the answers in flight; the task goes on after, its model loaded back. The nextLocal timer wakes for it.
- **LM Studio and other apps got model turns** through the model API (the gateway gated by address only). `setEngine({kind})` from bringUp; `gatedBase` only for Ollama.
- **UI:** the turn card's wait time counts on (only the card is redrawn every 5 s, so focus stays; no aria-live). Texts say "about three minutes at most".
- **Second pass:** our own AI's web reading (`maybeReadWeb`) marked its topic as used before reading; when the team needed the PC and stopped it before a page came, the topic was never looked up. Now it's put back (and `webAt` reset) when it stopped with no page read. `POST /api/own/teach` says `started: false` when the mind couldn't start (was true for anything but "queued"). Reviewed and fine: speed.js (flash test, num_batch, `only: 'batch'`), the chat's `localStep`, the gateway's turn, the bench's turn, `host.load`, the CLI's turn lines.
- **Self-made HTTPS certificates: about 1 in 256 couldn't be read** (found by a red Windows CI run: "asn1 … illegal padding"). tls.js wrote the random 16-byte serial as it was; when it started with a 0 byte followed by one under 0x80, the DER INTEGER wasn't in its shortest form, so HTTPS didn't come up at that start (the next start made it again). `derInteger` (exported) now strips such bytes. check-server.js: the encoding cases and 1500 certificates that must all be readable (fails on the old code).

### The looks commit: each look sets the interface's shape and sizes (on main, **not released**)

The user asked for the panel to change with every look, sizes included, and to look good. Before, all 8 looks had the same 420 px panel, 78 px rail and 14 px text; only colours and fonts changed.

- **Shape tokens** on `:root` in style.css (the comment above them lists them all): `--k-text` (a `zoom` on `#panel`, `.dialog-body`, `.dialog-foot`; a window's width is multiplied by it, so its inside keeps its layout), `--k-panel` (`--panel-w: calc(var(--panel-base) * var(--k-panel))`; the screen sets `--panel-base`, 380 px under 1350 px), `--rail-base` (the rail; `--rail-w: var(--rail-base)` so a phone's `--rail-w: 0px` still wins: a look must **never** set `--rail-w` or `--panel-w`, its `[data-skin]` selector would beat the phone's `:root`), `--rail-btn/-icon/-label`, `--bar-h`, `--pad`, `--bw`, `--blur`, `--ctl-r`, `--pill`, `--radius/-sm/-xs` (every fixed border-radius of 7–20 px and 99/999 now uses one of these), `--h2`, `--h3` (+ `-case`, `-track`, `-weight`, `-font`), `--frame-deco` (drawn over every frame's glass).
- **Each look** (section "each look's shape and sizes"): cozy roomy with pill buttons and a stitched seam; pixel square with notched stepped borders and bevelled buttons; space compact with corner brackets and monospace headings; sketch big handwriting, hand-drawn corners, a red margin line and a wavy heading line; cartoon big with ink-outlined buttons that press in; hologram compact, brackets and scan lines, glowing headings; cyber cut corners (clip-path), a neon top line, diamond headings. Panel on a 1440 px screen: classic 420, cozy 449, pixel 428, space 399, sketch 441, cartoon 449, hologram 395, cyber 412; rail 70–88. A phone keeps its bottom sheet (text zoom at most 1.05).
- **Changing the look** moves the panel and the rail to their new widths in 0.4 s (desktop only); the ResizeObserver in `layout()` fits the map as they go.
- **Zoom and JS:** the chart tooltip divides by `currentCSSZoom`; the look previews draw at `dpr × currentCSSZoom`.
- check-looks.js: `:root` has every token, every look sets its own (with bounds), no two looks share a shape, no screen size sets `--panel-w` itself, no look sets `--rail-w`/`--panel-w`.

### The files commit: files with one task, and in the chat (on main, **not released**)

The user asked for file upload in both the chat and the team ("hem chat kısmına hem de ekip kısmına dosya yükleme ekle").

- **Staging**: the browser sends each picked file at once (`POST /api/files?name=`, raw bytes) into `data/uploads-staged/inbox/` (`saveUpload(..., { staged: true })`, 200 waiting at most, a day old ones go: `pruneStaged`); `DELETE /api/files/:id` takes one back. Sending the task or the message names the ids (`files: [...]`, at most `MAX_GIVEN` = 10); `moveUploads` moves them into a **box**: `data/task-files/<box>/` (a random 12-character box per task: `task.attached` `[{ id, name, kind, size }]` + `task.box`) or `data/chat-files/<chat>/` (`message.files`). **`task.files` already meant the files an agent saved**, hence the new names.
- **Tasks**: `runtime.givenBoxes(task)` walks `parentId` / `followUpOf` / `handoffFrom` (8 deep, loop-safe), so sub-tasks, follow-ups and chain steps get the files; `loadAttachments(dir, agent, { given, own })` puts them before the agent's own files, in one budget (`filesForAi`: a long text that is the first not to fit comes in part). `GET /api/tasks/:id/given/:fid` shows one. `tidyGiven()` (start + hourly) removes boxes no task/chat uses and old staged files. Backups with files include `task-files`.
- **Chat** (server/chat.js): `check()` before the files are taken; `givenFiles(chat)` digests each user message's files; `conversation()` puts the text in the message and the pictures of the last `IMAGE_TURNS` = 3 messages with pictures as Ollama `images` (turned into OpenAI `image_url` parts after `fitContext`, so base64 isn't counted as tokens). Ollama says which models see (`capabilities` has `vision`); an OpenAI-protocol app that refuses pictures is retried without them and remembered (`noVision`). Claude Code gets the paths in the prompt and `--add-dir <chat files folder>`.
- **UI**: `public/js/attach.js` (`Attachments`: the chips, uploads, ✕, kept per box while the page redraws); `bindAttach()` in ui.js wires 📎, drop (dashed outline), paste; a drop anywhere else is caught (no navigating away). Chips under the task's text (`givenChips`, `openGiven`, thumbnails via `img[data-thumb-src]` in `loadThumbs`), 📎 n in the task row, pictures/chips above a chat message. CSS "files given with a task or a chat message".
- Checks: check-docs (staging, moving, budget, prune, `givenBoxes`), check-chat (vision/non-vision Ollama, OpenAI parts, refusing app, 3 picture turns, files deleted with the chat), check-claude-code (paths, `--add-dir`), check-server (viewer refused, one task only, odd ids ignored, viewer can open the task's file).

### The Chrome and accounts commit (on main, **not released**)

The user wrote (Turkish): *"add connecting Chrome and connecting all internet accounts, and while doing it add parts to choose Claude or the local AI, and let the team use all the other features of the system whenever it wants"*. Built:

- **🧭 Chrome** (`server/browser.js`, no new dependency: CDP over Node 22's global `WebSocket`).
  - `findBrowsers()`: Chrome, Edge, Brave, Chromium per OS (`HQ_CHROME_BIN` first; cached a minute). Settings `config.data.browser` (`cleanBrowser`): `mode` own|attach, `kind`, `path`, `address`, `visible`, `policy` ask|read|free, `allowLocal`, `keepTabs`, `worker` auto|local|claude.
  - **own**: starts the browser with `--remote-debugging-port=0 --user-data-dir=data/chrome-profile` (Chrome 136+ refuses remote debugging of the default profile, so this always works), reads `DevToolsActivePort`; reuses a browser from before when that file still answers; `--headless=new` when hidden or no screen (Linux without DISPLAY); `--no-sandbox` only as root on Linux; `HQ_CHROME_FLAGS` adds more (the checks use it). Closed in `shutdown()`.
  - **attach**: an address (`http://host:9222` → `/json/version`, or `ws://…`), or found by itself (DevToolsActivePort in the everyday profiles, then 127.0.0.1:9222); a 60 s wait for Chrome's "allow" prompt (chrome://inspect remote debugging).
  - **Tabs**: `tab(owner)` = `Target.createTarget({background})` + flat session; one action at a time per tab (`run`); a link that opens a new tab is adopted (`watch().done()`, `tab.stack`; `back()` closes it); idle tabs (45 min) closed; a task's tab released at the end (`runtime.run` finally) unless `keepTabs`; a chat's when the chat is deleted.
  - **Waiting**: load event, or `Page.frameNavigated` + `document.readyState === 'complete'` (pages from the back-forward cache and tabs adopted after loading send no load event: that cost 25 s each before).
  - **Reading**: `pageSnapshot()` runs in the page (shadow DOM, same-site frames, `checkVisibility`), keeps the elements in `window.__hqRefs`; `formatSnapshot()` gives 12,000 characters, or the lines with `find` words; `fromView` after scrolling.
  - **Acting**: real mouse events at the element's centre (`elementFromPoint` check; covered → `el.click()`), `Input.insertText` (select-all first), lists by option text, keys by name. `importantAction()`: strong words (buy, pay, delete… / satın al, öde, sil…) ask even on links; other words (send, post, share, submit, follow… / gönder, paylaş…) and form submits ask on buttons; search forms and cookie banners never. Enter in a non-search field and `type(submit)` ask too. Password fields and card fields (`autocomplete=cc-*`, card/cvv names) are always refused. `urlProblem()`: http(s) only, no private/loopback addresses unless `allowLocal`, Agent HQ's own port never; checked after every navigation too (`checkHere`). `guard` = accounts.blocked.
  - **Pictures**: a hidden browser activates the tab first; a shown one doesn't for the Accounts page's thumbnails (`front: false`: the user may be signing in there; background tabs of a shown window draw fine).
- **🔑 Accounts** (`server/accounts.js`): 38 sites with sign-in cookies (only names compared, e.g. Google `SID`, GitHub `logged_in=yes`, Amazon `/^(sess-)?at-(main|acb…)$/`); sites with no known cookie get "I signed in". `connect` = `browser.showLogin` in front; `forget` deletes the site's cookies (`Network.deleteCookies`); `allowed` per site (money sites off by default). 9 key services + any API (http only to private addresses); the key is put into the request by `request()` (header or `{key}` in the path, Telegram), redacted from answers; same origin and under the base path only; non-GET asks (`teamRequest`), `read` refuses.
- **Tools** (`server/tools.js`): abilities `browser` (8 tools), `accounts` (accounts_list, account_api), `terminal` (run_command → `runtime.teamCommand`: asks unless `teamCommands: 'free'`, risky always asks, shown in the Terminal page as `by: 'agent'`), `localweb` (local_web_search/read). `use_feature` (`featureTool(list)`, `FEATURES`): the features allowed but not in the task's focus; `ctx.useFeature` adds `toolsFor({ only })` to `ctx.tools`, and the providers now read `ctx.tools` at every step. `config.anyFeature` (default on). Tool results may carry `{ image }` (browser_screenshot). `validate` checks number fields.
- **Claude or the local AI**:
  - `runtime.brainFor(agentId, task)`: `task.brain` ('local'|'claude') or the agent's `worker`; Claude needs `coachClaudeKey`, no Offline mode and steps left today (`claudeToday()`, `growth.claudeWork[day]`, `config.claudeWork.perDay`, default 300), else the local brain with `fellBack` (logged). `config.claudeBrain()`: agent's `claudeModel` > `claudeWork.model` > Brain 1's when on Claude > `CLAUDE_MODEL` (moved to config.js). `hostWait(agentId, task)`: a Claude task doesn't wait for the local AI. Follow-ups, delegated parts and chain steps keep `brain` and `browser`.
  - `providers.js runClaude()`: the SDK's `messages.stream(...).finalMessage()`, adaptive thinking + `output_config.effort` (dropped per model when refused), cached system + newest message, images/PDFs of the task as blocks, screenshot images in tool results (newest 3 kept; old results shortened past 600k characters), `tool_choice: none` at the last step or one step before the day's limit, refusal → `err.claudeRefused`. Brain 1 doesn't review Claude's own work. Claude gets every allowed tool (no focus, no use_feature).
- **The Chat** (`chat.js`): `chat.browser` (default on, only from this PC) offers `BROWSER_TOOLS`; each call is a `browser` part (args, title, url, note, `forModel`), asking through `turn.waiting` like a command (Allow / Don't), in the conversation as a tool call.
- **Claude Code**: `hq-mcp.js` in every mode (`--mcp-config` always; the approve server only for ask/edits). `/api/tools/call` runs MCP_TOOLS in the chat's tab, approvals through `claudeCode.approve`; `team_task`, `team_tasks`, `team_result`. The manifesto lists the tools.
- **API** (`accountsRoute` in index.js; GET views for anyone who may see settings, without the tabs' addresses from elsewhere; the rest only `mayCommand`): `/api/browser` (+ `start`, `stop`, `front`, `settings`, `tabs/:owner/shot`, `DELETE tabs/:owner`), `/api/accounts` (+ `check`, `sites`, `sites/:id` PUT/DELETE, `sites/:id/connect|forget`, `keys/:id` PUT/DELETE, `keys/:id/test`, `apis`), `/api/tools/mcp`, `/api/tools/call`. Live: `browser` and `accounts` events to this PC's pages (`broadcastSoon`). The snapshot has `claude` and `browser`.
- **UI** (ui.js "🧭 Chrome and accounts"): the rail's 🧭 Accounts (a count of tabs in use), tabs Chrome (status, a task for the browser with agent + brain, tabs with pictures, connection/visible/policy/local network/keep tabs), Accounts (groups, filter, sign in/out, I signed in, team may use, add a site), API keys (save = test, remove, team may use, add an API), Who does it (browser work's brain, Claude's state/day meter/model/limit, each agent's worker, any feature, the team's commands). Agent brain tab: *Who does its work* + Claude model; composer: *Who does it*; task rows ✳️/🧭; chat 🧭 chip and browser step cards; terminal lines by an agent.
- **Fixed on the way**: the team library tools had been broken since 1.1: `runtime.run`'s ctx had `library` twice (the team Library, then the bunker's offline library or null, which won), so `library_list/search/read/write` failed with "Cannot read properties of null". The offline library is `ctx.offline` now (tools.js `webSearch`/`fetchUrl`, `research()`).
- **Test**: `scripts/check-browser.js` (in `npm run check`): the pure parts, the accounts with a fake fetch, the tools, the settings, hq-mcp against a pretend Agent HQ, `runClaude` against a pretend Claude API (SSE), then with a real browser (hidden): the page as text, search + Enter, back, password/card refused, list, checkbox, editable, cookie banner, asking before sending/buying, read-only and free, new-tab links, scrolling, pictures, tabs per owner, signed-in sites from cookies, sign-out, a blocked site, starting again; and the whole server with a pretend Ollama: library_list in a task, `use_feature` → browser → a click that asks → answered → sent, the tab gone after, Claude Code's tools (open, picture, a click outside a turn refused, team_task/result), a Claude task without a key done by the local AI, the chat's browser steps with a yes, a deleted chat's tab, another device refused. Skips the browser parts with a note when no browser is found.

---

### The polish round after 0.14 (in 0.2.1)

The user asked (Turkish) to go over every new system, check how it works with the older ones, and make every feature usable from everywhere it makes sense. Found and built:

- **The Chat gives the team tasks** (👥 Team chip, on by default): the local AI's chat gets `team_task`, `team_tasks`, `team_result`, the same tools as Claude Code (index.js `chatTeam` = `mcpTools()`/`mcpCall()` filtered to `TEAM_TOOLS`; chat.js `teamCall`). Each call is a step card (a part of type `browser` with the tool's name, so it is kept in the conversation and stopped on load like the browser's). Test in check-chat.js (6b).
- **The `agent` command**: `agent task … --claude | --local`, `--browser`, `--file PATH` (more than once: `opts.files`; each uploaded to `/api/files` first); `agent chrome [start|stop]` (connected, the tabs); `agent accounts` (signed-in sites, API keys). Test of the parsing in check-cli.js.
- **The console window**: `/task <agent> <what> --claude | --local | --browser`.
- Checked and already joined up: the team's tasks reach every feature (`use_feature`, all abilities on by default), files go with tasks and chats (Claude Code too), Claude or the local AI per agent/task (follow-ups, sub-tasks and chains keep it), Claude Code has Chrome/accounts/Local Web/documents/library/team, missions and research run through the same runtime.

### `224727e`: ✦ Gemini does the team's work; 🧠 Brain 1 gets a chat (in 0.2.1)

The user asked (Turkish): *"update the money engine and make it very advanced; let it make special videos for Instagram, TikTok and the like, autonomously, and post and manage them on the signed-in accounts; add a Brain 1 chat to the Chat that analyses and reports everything going on; and add the Gemini API"*. This commit is the Gemini and Brain 1 half:

- **✦ Gemini as a third worker** (`server/gemini.js`, `providers.js runGemini`): `WORKERS = ['local','claude','gemini']` (config.js; `CLOUD_WORKERS`); `geminiWork {model:'', perDay:300}`; `config.geminiBrain(agentId)` (model '' = the newest Flash, resolved by `runtime.geminiModelFor` through `coach.models('gemini')` / `geminiDefault`; `HQ_GEMINI_URL`); runtime `isCloud`, `brainFor`, `cloudProblem(provider)` (`${provider}.noKey|offline|limit`), `workToday(provider)` (`growth.geminiWork`), `cloudView`/`geminiView`; `ctx.cloudLeft` / `ctx.onCloudStep` (runClaude uses them too). The model's turns go back as they came (with their `thoughtSignature`), function responses in a user turn, the PDFs and pictures as `inlineData`, `toolConfig NONE` at the last step, a model that refuses thinking asked again without it. `providers.geminiError` maps coach.* keys to `err.gemini*`. Everywhere a brain is chosen: the agent's brain tab, the composer, the task row ✦, Accounts › Who does it (`cloudCard` with an inline key form → `POST /api/coach/key {provider,key}`: tested with `coach.models`, saved, Brain 1 unchanged), `agent task --gemini`, the console's `--gemini`, MCP `team_task` brain enum.
- **Media from Gemini** (for the studio): `mediaModels(list)` picks image (Gemini image models first, Imagen), speech (TTS) and video (Veo, preferring fast) from the account's model list; `geminiImage` (9:16), `geminiSpeech` (PCM L16 24 kHz → `pcmToWav`), `geminiVideo` (`predictLongRunning`, polls the operation, downloads the file with the key).
- **🧠 Brain 1 in the Chat** (`server/brain1chat.js`, `server/hqinfo.js`): the chat type `brain1` (url `'brain1'`; model `claude:<id>` or `gemini:<id>`; `/api/chat/ais` lists it with its keys). `Brain1Chat.answer()`: Claude streamed with thinking (retried without adaptive thinking when refused; the system prompt cached) or Gemini via `geminiStep`; 14 steps at most; each step counted in Brain 1's day (`coach.count`). Tools: `hqToolSpecs()` (hq_overview, hq_screen with debugger.js's SECTIONS, hq_tasks, hq_task, hq_activity, hq_studio) answered by `HqInfo.call()`, and the team tools through `mcpCall`. Step cards are parts of type `browser` with the hq_* name. UI: 🧠 in the AI picker, **📊 Full report**, ideas, a 🧠 chip in the local chat's welcome.
- **Fixed on the way**: new chats ignored the draft's 👥 team switch (now sent in the create body).
- **Test**: `scripts/check-studio.js` (new, 20th suite): geminiSchema, pcmToWav, runGemini against a pretend Gemini API (tools, the signature back, a picture after a tool, steps counted, the limit → NONE, a model that refuses thinking, a wrong key / no key), mediaModels, geminiImage (Gemini and Imagen), geminiSpeech, geminiVideo. check-chat.js 6c: Brain 1 with a pretend Claude (SSE) and Gemini.

### The Money engine 2.0 and 🎬 studio commit (in 0.2.1)

The other half of the same request:

- **Money engine 2.0** (ui.js `renderEngine`): tabs `ENGINE_TABS` overview / sectors / studio / earnings / profile (remembered in localStorage `hq-engine-tab`). Overview: KPI tiles (this month vs the goal, jobs going, results this week, videos posted this week, online AI today), **Waiting for you** (questions, videos to approve), newest results. Sectors: each job's **⚙️ settings** (`config.engineJobs[jobId] = {on, brain, schedule, notes}`; `cleanEngineJobs` / `engineJobSettings` in sectors.js; `config.update` merges per job). `runtime.startEngine` skips jobs that are off and uses their brain and schedule; `enginePrompt(job)` adds the user's notes; `applyEngineSettings()` (called by `PUT /api/settings` with `engineJobs`) makes going jobs follow: off → cancelled, the prompt/brain/schedule updated (`nextRunAt` again).
- **🎬 The studio** (`server/studio.js`, `server/media.js`): channels (`cleanChannel`: platform instagram|tiktok|youtube, niche, audience, language, style, tone, seconds 15/30/45/60, voice auto|gemini|system|none + a Gemini voice, visuals auto|gemini|local|veo|cards, brain, agentId, perWeek, times, cta, hashtags, accent, autopilot, autoPost). `make()` queues `build()` (one video at a time): `write()` asks the channel's brain (Claude SDK / geminiStep / `runtime.think`) for a JSON script (`scriptRequest`: recent titles, what did best and worst, the tags; asked again once without JSON; `cleanScript`), then `render()`: pictures (Gemini / the image AI on this PC / a card from Chrome / one colour by ffmpeg), a Veo clip for scene 1 when asked (checked with `mediaSeconds`; `veoPollMs`), a voice per scene (Gemini TTS or `speakLocal`; a scene lasts its voice + 0.45 s), the words over each scene (`overlayHtml` → `browser.renderPng(transparent)`), music from `data/studio/music`, `composeVideo` (zoompan from a 1.25× copy, `tpad` for short clips, xfade 0.35 s, `adelay` + `amix normalize=0`, anullsrc when silent, libx264 + AAC + faststart) and `coverOf`. Statuses: writing → making → ready → approved → posting → posted, failed, rejected.
  - **Posting**: `post()` adds a browser task for the channel's agent (`priority high`, `studio {kind:'post', videoId, files:[video], trusted:[host] when approved or autoPost}`, `postFrom`, `postTries`); `postPrompt` has the site's steps, the file and the caption. The task has `studio_posted` / `studio_stats` (tools.js ability `studio`, only on studio tasks) and `browser_upload` (`DOM.setFileInputFiles` on the page's file box, hidden ones too; `runtime.uploadable()`: the task's studio files, the agent's own files, uploads, attached boxes; realpath-checked). **An upload asks like a click that sends** (browser.js `upload` with `approve`, `{action:'upload', file}`); `runtime.approve` lets a trusted studio task's upload of its own file and its share click (STUDIO_CLICKS, never STRONG_CLICKS) through on the trusted host only. `posted()` keeps a link only from the platform's host (youtu.be too) and only from the task that posts it, and schedules the numbers' checks (+24 h, 72 h, 168 h). A post task that ends without `studio_posted`, fails or is deleted (`taskGone`) puts the video back as it was (`postFrom`: never "approved" without the user) with `studio.notConfirmed` / `studio.postFailed`; **It's posted** = `markPosted`. `countOf` reads "1.2K", Turkish "1,2 B" / "3,4 Mn", "1,234" and "1.234".
  - **Autopilot** (`tick()`, every minute from index.js): due number checks; per channel with autopilot keeps 2 waiting (4 made a day at most, one at a time); `postDue()` (its time reached, none posted today, the week's number spread); a channel waits 4 h after a failed post (`RETRY_AFTER`), a video 3 tries at most; a posting video whose task is gone or ended unseen is put back (safety net for a missed event).
  - **ffmpeg**: `findFfmpeg` (HQ_FFMPEG_BIN, data/tools/ffmpeg, PATH, winget/Homebrew places; needs an H.264 encoder) and `installFfmpeg` (winget Gyan.FFmpeg / brew; else BtbN's latest build checked against `checksums.sha256`, only ffmpeg/ffprobe extracted; macOS without brew: evermeet.cx).
  - **API** (`studioRoute` in index.js): `GET /api/studio` (+ `videos/:id/video|cover` with HTTP ranges, `sendRanged`), the rest only `mayCommand`: `ffmpeg/install`, `channels` POST / PUT / DELETE / `:id/make`, `videos/:id` PUT / DELETE / `approve` / `reject` / `post` / `posted` / `remake` / `stats`. SSE `studio`. Brain 1's `hq_studio` = `reportText()`; `overviewText()` in hq_overview.
  - **UI**: the 🎬 Studio tab (tool chips, Install ffmpeg, channels with sign-in state and badges, make with a topic, filters, video cards with covers and actions, a viewer with the player, caption and tags, scenes and log, What works best), the channel form.
- **Fixed on the way**: the client's SSE `EVENTS` list lacked `browser` and `accounts`, so the Accounts page never got its live updates (transport.js).
- **Test** (check-studio.js): cleanChannel, countOf (English and Turkish), scoreOf, cleanScript, overlayHtml, composeArgs (inputs, fades, voices, music, a held clip, silence), ffmpegCandidates / ffmpegBuild / h264Of, the engine's job settings, `installFfmpeg` from a pretend host (the Windows zip, a bad checksum, none; a real tar.xz on Linux); with ffmpeg: two real videos (Gemini pictures and voices, a Veo clip, silence), posting (not approved → back as it was; approved → trusted; links), numbers, the next script knowing the best, `hq_studio`, a deleted post task; the autopilot (two at a time, its time, a failed post waits, once a day, four a day, paused). With ffmpeg and Chrome, the whole server: a channel, a video with Chrome's words, the player's ranges, the cover, a post not approved (the upload asks, a no), approved (posted without asking on a pretend site that receives the MP4 and the caption), the numbers read, the engine's notes / off / switched off. CI's Linux job installs ffmpeg for it.

### "Every feature can use Claude" (in 0.2.1)

The user wrote (Turkish): *"and let every feature be able to use Claude"*. An inventory found where only the local AI could work: the Chat (only local AIs, Claude Code and Brain 1), the Research Lab and missions (no choice), "Debug with AI" (Brain 1 or local), the console and `agent run`. Built:

- **`server/cloudloop.js`**: `claudeReply()` (the SDK's stream: thinking and text into the reply's parts with their `step`, tool calls run by the caller's `run(call, step)`, `tool_result` back with an image when there is one, the system prompt and the newest message cached, adaptive thinking dropped per model when refused, `tool_choice: none` at the last step, a `max_tokens` stop runs no half-written call) and `geminiReply()` (geminiStep; signatures kept as they came). `cloudModel('claude:<id>')`. Brain 1's chat (`brain1chat.js`) now uses them too (its `Brain1Error` = `CloudError`, `brain1Model` = `cloudModel`).
- **The Chat with Claude or Gemini** (`chat.js`, url `CLOUD = 'cloud'`, model `claude:<id>` / `gemini:<id>`; `''` = the work model): `cloudAnswer()` with the local chat's own tools (`run_command` asked first unless "just run"/risky, Local Web, `BROWSER_TOOLS`, the team), each run through the same methods as a local AI's (`command`, `webCall`, `browserCall`, `teamCall`: same cards and approvals); `cloudTool()` refuses a tool the chat doesn't allow (terminal and Chrome only from this PC). History: `claudeHistory()` rebuilds every earlier step as `tool_use`/`tool_result` blocks (ids kept, or `hq_<part id>`; a tool this chat no longer offers is told as text; thinking left out; consecutive same-role messages merged, tool results first), `geminiHistory()` tells earlier steps as text (a call Gemini didn't write would need its signature). Pictures of the newest 3 messages with pictures as image blocks / inlineData; files' text up to 150,000 characters. `systemPrompt(..., { cloud })` says who it is and that its tools run on the PC. Errors as a chat says them (`CHAT_ERRORS`: chat.err.claudeDown… instead of a task's "tries again by itself"). index.js `cloudChat` = { apiKey, baseURL, model (the work model, Gemini's newest Flash), count → `runtime.countCloud` (the day's meter; the limit doesn't stop a chat), offline }; `/api/chat/ais` lists `{ url: 'cloud', type: 'claude'|'gemini', kind: 'cloud', running: key, models }`. UI: ✳️/✦ in the picker and the reply's header, its own welcome, a "Chat with Claude/Gemini" chip, a key hint in the footer.
- **The team's default** (`config.defaultWorker`: local | claude | gemini; snapshot `defaultWorker`): `runtime.brainFor` = the task's choice > the agent's `worker` > the default > local. An agent's `worker` is now stored when it's `local` too (to stay local whatever the default), `''` = the default (`publicAgentConfig().worker` is `''` then). UI: a card at the top of Accounts › Who does it; "⭐ The team's default (…)" in each agent's list and brain tab. Training, the Money engine, the studio, missions and research follow it (the day's limit and the fallback to the local AI protect the budget).
- **Research Lab and missions**: `brain` in `POST /api/research` (`startResearch({ brain })`: every angle and the report) and `POST /api/missions/:id` (the chain's next steps keep it); a "Who does it" select in both forms (`brainOptions()` in ui.js, also the composer's).
- **Helpers that aren't tasks**: `runtime.cloudThink({ provider, system, prompt })` (no tools; the work key and model; counted) and `runtime.defaultCloud()`. "Debug with AI" (debugger.js) asks Brain 1, else the default Claude/Gemini, else the local AI (and runs without a local AI when one of the first two can). The studio's scripts use `cloudThink` (its own Claude/Gemini code is gone).
- **The console** (`/ai claude|gemini|brain1|local[:model]`: the next chat's AI) and **`agent run claude|gemini[:model]`** (scripts/agent.js `onlineModel`, `hqAnswer`: a chat on Agent HQ with the terminal, Chrome and team off, the newest message sent, the answer read as it grows; `/clear` starts a new chat).
- **Fixed on the way**: on a phone the Chat's model list was squeezed to an 18 px sliver (local chats too): it has a row of its own now.
- **Tests**: check-chat 6d (a Claude chat: the command asks, runs, its result back with its id; the next turn reads the call and result back as blocks; a "no"; another device: no terminal, earlier calls as text; a picture as an image block; Gemini's call, signature and text history; no key; offline), check-browser (the default worker in config; through the server: a task with no choice goes to the default, without a key the local AI does it; research and missions choose), check-cli (`onlineModel`; `agent run claude` against a pretend Claude through the server; Gemini without its key).

### Five features built on the new systems (in 0.2.1)

The user wrote (Turkish): *"suggest new features based on these and add them"*. Five were proposed and built:

- **🖼️ Pictures in the Chat** (`server/pictures.js`, `Pictures({ images, config, coach })`): one `generate({ prompt, negative, shape, count, seed })` that uses the image AI on this PC when it's ready, else Gemini's image model (its key; `''` when offline; the model looked up once an hour). `maker` is `local` | `gemini` | `''`, `ready` says whether pictures can be made. The runtime gets it as `images` (so the team's `generate_image` falls back to Gemini too, keeping `.jpg` when Gemini sends JPEG). The Chat's `make_picture` tool ({ prompt, shape }: square, portrait, landscape, tall, wide) is offered when `pictures.ready`, on a local AI and on Claude/Gemini (`pictureCall`): the file goes to the chat's files as `<fileId>--<name>.<ext>`, the part is `{ kind: 'picture', file: { id, name, kind: 'image', size, width, height } }`, the model is told "Made the picture …". UI: `figure.cm-pic`.
- **🛟 Claude rescue** (`config.rescue`: off | claude | gemini; Accounts › Who does it, *If the local AI can't do it*): in `runtime.run`'s catch, a non-transient failure of work the local AI did (not training or study) with `rescuer(task, brain)` set (the provider can work now: `cloudProblem`) queues the task again at once with `task.rescueBrain`, `rescues += 1`, attempts reset; the next run's `brainFor` gets `{ ...task, brain: rescue }`, and the field is deleted at the start of the run so it applies once (a transient error during the rescue keeps it). Log: "The local AI couldn't do it (err.empty), so Gemini takes it over now".
- **🧠 Brain 1 acts** (`hqinfo.js` `HQ_ACTIONS`, `hqActionSpecs({ studio })`, `question(name, args)` in tr/en, `act(name, args)`): retry or cancel a task, rest/wake an agent, start/stop/run the Money engine, make a studio video, set the team's default. `brain1chat.js` asks before each (part status `asking` with the question, `turn.waiting`, 30 minutes), says "The owner didn't allow it" on a no, and offers the action tools only when the message came from this PC (`answer(..., { fromThisPc })`). `hqInfo.hq.changed` broadcasts a snapshot after an action.
- **📰 The morning report** (`server/reports.js`; `config.brain1Report` = { on, time, chatId, last }, cleaned by `cleanReport`): `DailyReport.tick()` runs every minute from index.js; when due (`reportDue`: on, past the time, not yet today) it marks the day first, then asks Brain 1 (locale `b1.reportAsk`) in its own chat (*Brain 1's reports*, made again if deleted), with no action tools (`fromThisPc: false`), waits for the answer and sends `reportSummary(text)` (Markdown stripped, first lines) to the phone with event `daily` whenever `notifyUrl` is set. UI: *Every morning* and the hour under the Brain 1 picker (`[data-chat-b1-daily]`, `[data-chat-b1-time]`).
- **🎬 The studio's topic list** (`studio.js`: `channel.topics` up to 30, `topicsAt`; `cleanTopics`, `addTopics`, `setTopics`, `findTopics`, `findingTopics`, `topicsPrompt`): `make()` with no topic takes the first one ("From the topic list: …"). `findTopics` gives the channel's agent a task (`studio: { kind: 'topics' }`) to research trends and call the new `studio_topics` tool (ability `studio`). The autopilot looks for topics when fewer than 3 are left, once in 7 days. Routes: `PUT /api/studio/channels/:id/topics`, `POST /api/studio/channels/:id/find-topics`. UI: *Next topics* in each channel card.
- **Fixed on the way**: the tool validator (`tools.js validate`) only accepted text for required fields, so a required list (`studio_topics`' `topics`) was always refused; lists are checked as lists now (one line of text is accepted too).
- **Tests**: check-chat 6b/6d (pictures on a local AI and on Claude), 6e (Brain 1's actions: asked, allowed, refused, another device, Turkish questions), 6f (the report: when due, cleaned, summary, run, phone, its chat made again), 6g (a local chat's picture: jpg, wide, read back, none offered when not ready); check-studio (the topic list, `findTopics`, one at a time, `studio_topics`, the autopilot finds topics once a week; in the whole server, a task the local AI answers empty is rescued by Gemini, and fails with rescue off).

### The 3D headquarters, second version (in 0.2.1)

The user wrote (Turkish): *"we'll make the design 3D again, keeping the 2.5D; as realistic as it can possibly look, hyperrealistic, but optimised; don't forget the artistic designs; soft edges, avoid the hexagon look; everything in its place and orderly; a day-night cycle equal to the real clock, the lights adjusting and switching off; add cars, not many, but some"*. The 2.5D hall and its looks are untouched. Built:

- **The setting:** the floor is now a ground-level glass pavilion on its own block (`world3d-city.js`): a stone plinth, an entrance with steps, a canopy and the AGENT HQ sign at the north corridor's west end (glass double door; the west wall is light stone panels outside, oak slats inside), the north curtain wall full height, the south and east walls cut at 1.1 m with a dark section cap, a dark section line along the roof's edge. Outside: a granite apron and entrance plaza with a polished steel sculpture (a TubeGeometry loop), two reflecting pools either side of a path (underwater light at night), lawns with mowing stripes, clipped hedges, rows of trees, benches, bike racks, garden bollards. The street grid (`world3d-plan.js`): blocks 74 × 60 m with 12 m streets and 4 m sidewalks, the HQ's block (0, 0); markings, crossings and stop lines, traffic lights at the four corners round the HQ, street lamps and street trees in pits. Neighbours: perimeter blocks (houses side by side round a garden court, shop awnings, roof units and solar panels), a park east of the HQ, taller blocks farther and a downtown skyline to the north-west. **`maxHeight()`** keeps every building under the line of sight from the floor at the lowest camera angle (`MIN_ELEVATION` 0.42 rad; the controls' `maxPolarAngle` follows it), so nothing stands between the camera and an agent.
- **The buildings** are two InstancedMeshes of a unit box with a facade shader (`facadeMaterial`, onBeforeCompile): windows by the metre along the facade from the world position (each building its own rhythm from a seed), shop fronts on the ground floor, slab lines, roofs; at night windows light by chance, `litShare(hour)` of them (more at 8 p.m. than at 3 a.m.). The seed and the height are **flat varyings**: interpolated, the hash amplified tiny differences into speckles.
- **Cars** (`carGeometry`: extruded side profiles with bevels for the body, a narrower glass cabin, black trims, mirrors; sedan, hatchback, SUV) are instances per kind (body with instance colours and a clear-coat paint, glass + trim, head and tail lights, one InstancedMesh for all wheels, additive headlight pools on the road). `updateTraffic()`: 8 lanes (right-hand traffic) through the HQ's four crossings, a car every 10–38 s per lane, car-following, braking for red and late amber (`signalAt()`, 40 s cycle, never green both ways); a few parked cars.
- **Trees:** a trunk with a bough into each of 5–8 leafy lumps that overlap round a full middle (one on top, a ring a little lower); each lump is alpha-tested leaf cards on its surface facing out but tilted each its own way, the middle's cards fill what the lumps leave between them, and vertex colours darken the crown's inside and underside (leaves shading leaves). The leaf texture is many small sprays over a shadowed under-layer (a lobed outline, full inside). Far away, the foliage shader raises the alpha with the texture's mip level (its smaller copies would average the leaves' edges away and the crowns would thin to holes). The user then asked for no gaps between the trees: street trees stand four to a lamp (their crowns meet), the HQ's rows are 4–6 m apart, the park has groves, the courts are full; shrubs (a trunk-less crown, `bush`) grow in the tree pits and in clumps on the lawns. The vertex shader sways them in the wind; near ones cast shadows, far ones don't.
- **The sky and real time** (`sun.js`, `world3d-sky.js`): `placeOf(timezone)` (≈100 zones' main cities; else a latitude for the region and the longitude the offset implies), `sunAt()` (NOAA's formulas), `sunDirection()` (x east, z south). The sky dome shader: horizon-to-zenith gradient, the sun's glow and disc, sunset tints, fbm clouds, stars and a moon; keyframes by the sun's height set the sky, the sun's colour and strength, the hemisphere light, the environment's strength, the exposure and the fog. The one shadowed DirectionalLight is the sun (its shadow never lower than 7°) and, once the sun is 2.5° down, the moon. The environment map is PMREM-rendered from the same sky (plus a ground disc and a ring of blocks) when the sun has moved 1.6° or every 3 minutes. `state` = { daylight, lightsOn, windows, night } drives everything else.
- **Lights that switch:** the floor has a baked night light map (`buildNightLights`, 16 px/m, uv1) of pools per light group (each room, desk lamps, floor lamps, corridor downlights, the fire, the core); `updateNightLights()` sets each group's target at dark: an office 1 while its agent is in it and awake, 0.1 asleep, 0 away; the meeting room and library on when occupied; the café and lab low when empty; corridors and lobby on (0.55 after 1 a.m.). Groups fade (~0.4 s) and the canvas is redrawn only while something fades. Lamp shades glow with their group. Four ceiling PointLights follow the lit offices round them (a light everywhere would light the lawns too). Outside: the ground's night light map (street lamps, bollards, tree uplights, the glass's spill), lamp lenses, car lights, pool lights.
- **Soft edges, orderly, art:** `box()` is a rounded box by default (one segment under 3 cm: its smooth normals still round it), round things have 40 sides or are lathes with soft rims; plants have curved leaves on a turned pot; furniture keeps its footprints from `world.js` with calmer rugs (a border in the agent's colour), day beds with a throw in its colour. Art: an abstract painting with a picture light over the lobby's armchair, a living wall at the south corridor's end, bronze sculptures in the corridors, the plaza's steel loop. **Sliding glass doors** in every doorway (instanced leaves, `updateDoors()` opens them when an agent is within 1.7 m).
- **Surfaces** (`world3d-kit.js`): painted canvases with a relief turned into a normal map: oak/walnut planks, marble and granite slabs, terrazzo, carpet and wool weaves, pavers, asphalt, concrete, grass, hedge, bark, leaves, brushed metal, water ripples. The floor's soft shadows under furniture and along walls are baked (`bakeFloorShade`, a box-blurred mask as the floors' `aoMap`, uv1).
- **People** (`world3d-people.js`): a lathe torso, ten haircuts, glasses on three, short or long sleeves; all parts merged into **one SkinnedMesh** with vertex colours and 11 bones named like the old groups, so the poses didn't change.
- **Speed:** static meshes merged per material (glass too; small things cast no shadow), instances for the city, one draw per person; `renderer.shadowMap.autoUpdate = false` and a redraw every frame on Full, every 2nd on Balanced, every 3rd on Fast; the composer always runs (MSAA 4, or 2 on Fast: edges are smooth at every level); bloom and the vignette from Balanced, GTAO and clouds-free sky details by level. About 1.1M triangles a frame on Balanced in the test scene. The build is still in steps with a frame between them (canvas textures ~1.4 s in the test container).
- **Tests:** check-3d (the new modules are used; shadows redrawn by level; the camera's lowest angle; Istanbul's sunrise and sunset in December and June; noon in the south; long southern summer days; an unknown zone's guess; neighbours under the line of sight; the HQ inside its block; evening windows; the traffic lights never green both ways). `--browser` passes as before.
- **How it was looked at:** a harness page with a pretend game (agents at desks, asleep, on the sofa, in the meeting room) rendered in headless Chromium with `page.clock.setFixedTime` and `timezoneId: 'Europe/Istanbul'`: day, sunset, night, close-ups, the street, the entrance, the lobby, a phone.

### The 3D headquarters, third version: real people, real rooms (in 0.2.1)

The user wrote (Turkish), with a zip of a glass design and character studio (`5ae3c82`): *"we'll make a new design: take the design in the file I sent, more hyperrealistic and detailed; items everywhere should be interactive; let us give the characters jobs; we'll design something game-like; smoother graphics, a Cyberpunk 2077 feel in terms of graphics, not in terms of design; make the characters human; tidy up everywhere"*. Only the rendering quality is the reference: nothing of that game is copied. The 2.5D hall is untouched.

- **People** (`world3d-people.js`, `world3d-motion.js`, `scripts/people`, `models/people`): MakeHuman's CC0 data made into a pack: a woman's and a man's body on a 54-joint skeleton, 7 outfits, 14 cuts, beards, glasses, 8 face shapes, sliders for the proportions, three levels of detail. `characters.js` holds the looks (`appearance`, `fits`, `dressed`). `Motion` moves the joints itself (walk, sit, type, read, hold a mug, wave, sleep…), no animation files.
- **Surfaces and furniture** (`world3d-props.js`, `scripts/world`, `models/world`, 11 MB): 21 photographed surfaces and 41 models from Poly Haven and ambientCG (CC0). `surface(name, { like: '#rrggbb' })` gives a surface that colour on average, whatever its photograph's; the ones with `tint: 1` are neutral. `prop(name, { far })` gives a model's parts; `Rooms.put()` collects them and `buildProps()` draws each kind as two InstancedMeshes (near and far, `placeProps()` re-sorts them a few times a second).
- **Rooms** (`world3d-rooms.js`, mixed into `World3D` with `Object.assign`): every `make_<kind>` rebuilt in real sizes and materials; `EXTRAS` (world3d-plan.js) is furniture the 2.5D hall doesn't have. Three static groups: `static`, `inside` (the ceiling, the front walls' upper part: only when walking about) and `above` (their cut edges: only from above); `setIndoors()`. `thing(kind, item, make)` notes every mesh and prop a piece adds; `mergeStatic()` then knows which stretch of which merged mesh belongs to it (`thing.parts`, `thing.box`): that's what pointing and lighting up use.
- **Light** (`world3d-light.js`): `RoomLight` replaces the floor's night light map and the point lights: lamps belong to groups (`office3`, `hall`, `fire`, `core`, `screen3`, `always`…), each baked once into a grid of half a metre (light and its direction); `set()` adds the groups by how bright they are now into three small 3D textures every lit material reads (`light(mat)`, also people's). `FloorMirror` draws the scene from under the floor at half size with mip levels; the floors mix it in by their roughness (Full only). `aimSun()` moves the sun's shadow camera to what's looked at, in whole texels; the PCF chunk of three.js is replaced by one that searches for what casts the shadow and widens with the distance (two numbers ride in `shadow.radius`: the frame, and the metres the map covers).
- **Picture** (`world3d-picture.js`) replaces EffectComposer, GTAO, bloom and output passes: one scene render into a half-float target with MSAA and a depth texture; ambient occlusion from the depth alone (half size, bilateral); optional light shafts; TAA (Halton jitter, YCoCg variance clipping, Catmull-Rom history); a mip-chain bloom without a threshold; exposure from a 1×1 meter; ACES curve, a light grade, grain that hides banding.
- **Outside:** photographed asphalt, paving and grass (`natural()` mixes a second scale in patches), clear water over a tiled floor, new leaf cards, light through leaves, and a facade shader with openings that have depth and a room behind every pane (interior mapping), curtains, sills, brick and plaster.
- **Walking** (`world3d-nav.js`): in 3D the agents use `walkPath` (A* on quarter metres, straightened, rounded corners) at a walking pace instead of the tile path; the 2.5D hall keeps `findPath`.
- **Everything can be used** (`world-things.js`): 53 kinds of things (143 in the building), each with a sign and `acts` in a small grammar (`ask:own`, `open:library`, `go:couch`, `gather:war:5`, `switch:light`, `do:water`…). `Items.pointAt()` finds the thing or person under the pointer: boxes first, then the triangles of the thing's own stretch of the merged meshes (under 1 ms). The outline: the thing's shape again on layer `HOT` (sharing the merged attributes, one geometry with groups per material), drawn white into a half-size mask, and the film pass draws a line and a halo from it. `game.onPoint({ person | thing | floor })` hands a click to ui.js, which opens the `WorldCard`; `view.hold()` keeps the thing lit while the card is open and `view.screenOf()` keeps the card beside it (at the bottom on phones and while walking).
- **Tasks in the world:** a thing's box puts the task its own way (`w3.put.<key>` with `{text}`), a person's card sends it as it is; both use `assignTask`/`assignTeamTask`. New in `Game`: `isFree`, `send(id, spot | { x, y, turn }, seconds)`, `freeSpots(tag)`, `gather(tag, most)`, `say(id, text)`, `r.stay`; statuses still win (work calls people back to their desks).
- **Walking about** (`world3d-walk.js`): the camera flies down to 1.64 m in 1.35 s, `setIndoors(true)` below 3.1 m; `slide()` collides with the same map the agents use; `data-walk` on the root element hides the panels (`data-walk="open"`: a place opened from a card brings the panel back over the view). E, a click or a tap uses what's ahead (3.4 m). `stateOf` makes people look at you, and turn to you while their card is open. Keyboard shortcuts are off while walking.
- **Gotchas:** a patch that uses `vHqPos` must come after `WORLD(s)` (its varying is declared before `#include <common>`). Never `dispose()` a geometry that shares its attributes with another: three.js drops the shared buffers. The pack's address carries `props.json`'s `v`: rebuild with `scripts/world` so it changes. A person's far material (`farMat`) is on its mesh only while they are far, so walking the meshes misses it: whatever is done to all of a person's materials must be done to `person.farMat` too (it once missed the rooms' lamps, and people turned black from afar at night). SwiftShader needs ~3 s a frame at Full. The Node checks can't see whether the view starts: after any change to a `world3d*.js` run `node scripts/check-3d.js --browser` before pushing (one push went out with a view that didn't start).
- **Tests** (check-3d): the pack is whole, nothing asked for is missing and nothing in it is unused; every extra stands on the floor and in nothing else; a way from everywhere to everywhere that goes through no furniture; every vendored addon is used. Every piece of the plan is a thing or plainly not one, every act leads somewhere, every card is drawn whole in both languages (WorldCard runs in Node with a stub element), a real person's far version is lit by the rooms' lamps, also after `redress()` (three.js and `World3D` load in Node through the page's import map, with `registerHooks`), and the agents do as asked (sent, seated, gathered, called back by work) in a `Game` without a page.

### 🤖 The autonomous team (in 0.2.1)

The user wrote (Turkish): *"now I want the agents to work on their own and set up work for themselves without asking permission; they'll run on the Claude or Gemini API; they need to ask a lot of questions beforehand; gather the needed permissions in one section you can set; there the agents work nonstop with the single goal of making me money; they'll generate and find ideas for me and carry them out, learn from their mistakes and do better; every agent will have memory"*. Built:

- **`server/autonomy.js`** (`Autonomy`, data in `data/autonomy.json`): `QUESTIONS` (21: text, choice or multi; `REQUIRED` who, market, goal, risk, time), `answersText`, `followups()` (Claude or Gemini asks 6–10 more, JSON `{"questions": []}`, `parseQuestions`), `finishBrief(answers, { ai })` (the brief in Markdown; `ai: false` keeps the facts), `thinker()` (the chosen AI, else the other one when only it has a key). `PERM_DEFAULTS`/`cleanPerms`: brain, agents ([] = all), ventures (1–6), hours (always | team), browser (off | read | act), post, message, api, terminal, spend + spendLimit.
- **The loop** (`tick()`, every 5 s from index.js, works every 15 s, and 100 ms after any of its tasks ends): `blocked()` (no brief, the AI's `cloudProblem`, paused, outside the hours) → the status; a review by Sage every 20 h or after 14 finished steps (the first a day after the start); an ideas task (Scout, Nova, Sage or Atlas) when fewer than 3 new ideas are left and it's 4 h since the last, or nothing is left and there's room; the best ideas become ventures while `active < perms.ventures` (`startIdea`); every free participant gets its own venture's **plan** (until one finished: `planned`) or next **step**, else helps the planned venture with the least going. One task of this work per agent, at most `PENDING_STEPS` (3) per venture. `queue()` → `runtime.addTask({ brain, browser, autonomy: { kind, ventureId, why, by } })`. Three failed tasks in a row hold the loop for 5, 10, 20… up to 60 minutes (`failStreak`, `holdUntil`, why `auto.why.failing`; **Start** resets it), so a wrong key can't make it queue failing tasks in a loop. Resting agents don't take part; a venture whose owner left the team gets Sage (or the first one) as its owner.
- **Its tools** (ability `autonomy`, only on its tasks, like the studio's): `propose_venture`, `venture_step`, `venture_update` (income, cost, metric, status, lesson, note), `note_for_owner`. `ask_user` in this work doesn't wait (`ask()`: the owner's list, "decide now with an assumption"). `promptFor(task)` adds the goal, the brief, the answered questions, what may be done, the ventures, the team's lessons, the job by kind (ideas, plan, step, review) and "How to finish" (venture_update, record_earning for real money, venture_step, note_for_owner, a `## Lessons` ending).
- **Permissions, one place, no prompts:** `runtime.approve` answers its tasks with `autonomy.verdict()` (`verdict(perms, info)`): command → terminal and not `risky()`; api → `api`, DELETE never; click/type/enter/upload → browser `act`, then delete-like labels never, buy-like labels need `spend` with a limit, uploads need `post`, messaging hosts/paths/labels need `message`, the rest `post`. A refusal becomes a request (`request()`), `settleRequest(id, allow)` turns that permission on. To make this the one place: `browser.session(owner, { policy })` (a tab's own policy: 'ask' when `act`, so every important action goes through approve, else 'read'), `ctx.policy = 'ask'` for account_api, `teamCommand` always approves for these tasks, `publishContent` uses the `post` permission (a request when not allowed). Browser tools are left out with browser `off`.
- **Learning and memory:** `taskEnded(task)` (runtime 'task' events): the result in the venture's log, `lessonsFrom(task.result)` (the bullets under `## Lessons` / `## Dersler`) → `memory.addLessons` (the agent's notebook, which every task reads) and the team's lessons; three failed steps in a row pause the venture (its queued steps cancelled); a finished plan sets `planned`; the owner's answers go to the asking agent's memory (`memory.add`).
- **Runtime changes:** an agent without a local model still runs tasks whose brain is Claude/Gemini (tick: `problem` only skips 'resting'); autonomy tasks wait while their AI can't (`cloudProblem`), never go to the local AI (a fallback brain re-queues the task 30 min later), may start outside the work hours when the owner chose around the clock (`startsAnytime`), aren't marked unread and send no done/failed notifications. `taskPrompt` says "the autonomous work" as who gave it.
- **Phone:** a team question (event `question`) and the review as the owner's report (`report`, daily or weekly by the `report` answer; event `done`), when notifications are on.
- **Routes** (`autonomyRoute`; GET for everyone who may read, the rest `mayCommand`): `GET /api/autonomy` (view + `here`), `PUT settings` ({ perms, perDay } → `claudeWork`/`geminiWork`), `PUT answers`, `POST followups`, `POST brief` ({ answers, followups, ai }), `PUT brief` ({ summary }), `POST start|stop`, `POST questions/:id` ({ answer }), `POST requests/:id` ({ allow }), `POST ventures/:id` ({ action: pause | resume | drop }), `POST ideas/:id` ({ action: start | drop }). SSE `autonomy`.
- **UI** (`ui.js`, the Money engine's first tab `auto`): the state card (start/stop, the steps ①–④, ventures, steps, income, the AI's steps today, who works on what now), *When you have a moment* (requests with Allow/Dismiss, questions with an answer box), ① the questions (+ the follow-ups), ② the brief (edit), ③ the permissions card (with the key and steps a day), the ventures (log, numbers, lessons, pause/resume/stop), the ideas (start now/drop), the lessons and each agent's memory, the activity and answered questions. Each part is drawn on its own and a form with unsaved input isn't redrawn (`eng.autoDirty`); `<details>` stay as left (`eng.autoOpen`). The tab has its own hint (the engine's says the agents never spend). The overview has a 🤖 tile and a line in *Waiting for you*; a task card shows 🤖. Brain 1: `hq_autonomy` and a part in `hq_overview`. Locales `auto.*`, `eng.tab.auto`, `b1.br.autonomy`.
- **Tests:** check-studio (the permissions, every verdict, lessons, questions, answers; the loop with a pretend team: no start without the brief or a key, ideas first, ventures by score with their owners, plans before helpers, the three-step limit, numbers, a question and its answer in memory, a request allowed and one dismissed, three failures pause, resume, stop cancels, kept on disk; and the whole server on a pretend Gemini **with no local AI**: follow-ups, the brief, the permissions and steps a day, start, an idea → a venture → its plan with a step, numbers, a question and a command refused into a request, the tools and the prompt the AI got, the lessons in the memory files, allow, answer, stop).

### 🧠 Brain 1's effort (in 0.2.1)

The user wrote (Turkish): *"let Brain 1 have an effort choice"*. Built:

- **`config.coach.effort`**: `COACH_EFFORTS` = auto, low, medium, high, xhigh, max (`cleanCoach`; default `auto`).
- **`coach.js`**: `effortFor(jobLevel)` gives the owner's level, or on auto each job's own level as before (checkup `high`, reviews/redo/debug `medium`, teach `low`).
  - Claude: `fitEffort(level, efforts)` picks the nearest level the model has (the same, else the nearest below, else its lowest). The levels come from the Models API (`capabilities.effort.<level>.supported`, kept per model as `efforts` in `lists`; `[]` = not known, the level is sent as chosen).
  - Gemini: only when the owner chose a level, `generationConfig.thinkingConfig.thinkingLevel = geminiLevel(level)` (low, medium or high; xhigh and max are high). A 400 that mentions thinking drops it and remembers the model (`noLevel`).
- **Brain 1's chat** (`brain1chat.js` → `cloudloop.js`): `claudeReply({ effort })` sends `output_config.effort` (a model that refuses it is asked again without, `noEffort`). `geminiReply({ level })` → `geminiStep({ level })` adds the thinking level, dropped once and remembered (`refuses` 'level') before thinking itself is dropped. On auto the chat sends no level, as before.
- **Route and UI**:
  - `PUT /api/coach/settings` takes `effort`; `coach.view()` has `effort`, and its `models` carry `efforts`.
  - The Brain 1 window's step **4. How hard it thinks** (`.coach-efforts`) is saved at once, with a note on what the level means for the service and model (`coachEffortNote`, `fitEffortUi`).
  - Brain 1's chat header has the same choice (`[data-chat-b1-effort]`). A change from either place redraws the other (`coachEvent`).
  - Locales: `coach.effort*`, `b1.effort*`.
- **Tests** in check-chat 6c (the chat on auto sends no level; with a level, Claude gets it fitted and Gemini gets `thinkingLevel`) and 6h (`fitEffort`, `geminiLevel`, `cleanCoach`; a real `Coach` against a pretend Claude and Gemini: auto keeps each job's level, the owner's level for every job fitted to the model, an unknown model gets it as chosen, Gemini on auto sends none, Max is Gemini's high, a 2.5 model that refuses the level is asked again without it and that is remembered).
- **Looked over with the glass design (`5ae3c82`) afterwards:** no class or id of the design clashes with the autonomous team's or Brain 1's; every screen of both was looked at in light and dark, at 1440 and 400 px; and both features were clicked through in a real browser on a pretend Gemini (questions, brief, permissions, start, a request allowed, an answer, pause/resume, the two-tap stop, the effort from both places). Fixed on the way: the live bar (`renderFeed`, outside the panel) stayed in English after the language switched (`setLanguage` draws it again now), and the engine's hint no longer says nobody ever spends money (the autonomous team may, when the owner allows it).

### The rail in 3D (in 0.2.2)

The user wrote (Turkish): *"when there are 3D graphics, replace the panel-choosing part with 3D"*. While `data-view3d` is set, `rail3d.js` puts a canvas in each rail button and hides the line icon (`#toolbar[data-rail3d]`); the buttons, names and counters are the same elements. `THINGS3D` has one function per `data-tool`. One small renderer draws them all; a thing is drawn again only while it turns (pointed at, focused, or just opened; never with reduced motion). `hide()` gives the graphics context back. If anything fails, the line icons stay. A new place on the rail needs a thing in `THINGS3D`: check-3d says so.

### The look chooser in 3D (in 0.2.2)

The user wrote (Turkish): *"make the look-choosing part 3D while 3D is used; while 2.5D is used let the old one stay"*. `drawLooks()` in ui.js draws the cards of `#looks`: with `data-view3d` through `looks3d.js` (`WORLDS`, one per look id: its sky, sun and `make(add, light)`; `ink`/`toon` add outlines, `holo` wires, `pixel` a small render blown up, `rain`), else `drawLookPreview` as before. One renderer, one world a frame at first, then only the card pointed at or picked turns. It closes with the window. When the 3D view starts or stops while the window is open, the cards change with it. A new look needs a world: check-3d says so.

### The open-source files (in 0.2.3)

The user asked for the repository to be ready for an open-source program: a short `README.md`, the long one moved to `docs/guide.md`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, `CHANGELOG.md`, `.env.example` (Agent HQ doesn't read `.env` by itself: `node --env-file=.env server/index.js`), issue and pull request templates, and the repository's fields in `package.json`.

### Revolut (in 0.2.3)

The user wrote (Turkish): *"add Revolut to the account connecting too"*. Two sites in `SERVICES` (accounts.js, group money, `sensitive`): Revolut and Revolut Business, marked signed in by hand. With them `isBank(url)` (browser.js): on a bank's page every button, Enter/Space, sent field and upload asks, also with the policy "act without asking"; only links to pages don't, unless their words move money. In the autonomous team's work `verdict()` never lets anything but reading through there. The bank's own app confirms sign-ins, so the user signs in themselves in the window "Connect" opens. Not tried with a real Revolut account. No API key entry: Revolut Business' API signs with a certificate, which `account_api` can't do.

### The program for Windows, macOS and Linux, and the logo (in 0.2.4)

The user: "exe haline getir … her tarafa logo tasarla", then "logo ilk tasarım olsun" and "gülücüğü kaldır": the website's first mark, a gold diamond with a turquoise crystal. It had a smiling face for a while; the user had it removed, so never give it one.

- **The logo** is one drawing in `scripts/logo.js` (`LOGO`, and `SMALL` for under 40 px). It writes every file: `public/icons/`, `public/favicon.ico`, `desktop/art/`, `site/icon.svg`, `site/touch.png`. Change it there and run it; the files are kept in the repository. The website is a copy of torunlarai.eu/agent-hq/: its icon has to change there too, or the next copy brings the old one back.
- **`desktop/`** is an Electron window around the unchanged .zip package. Agent HQ runs on its own Node.js through `scripts/launch.js`, with the window's process id as `AGENT_HQ_OWNER_PID`, so it stops when the window's program is gone. `server.js` listens to `/api/events` to tell a stop (`closing`), a restart and a fall apart, and starts it again after a fall.
- **The data** of the installed one is in `%LOCALAPPDATA%\Agent HQ\data`. `server/datadir.js` decides (DATA_DIR, then `app/installed.json`, then `data` beside the app); the server, the launcher and the `agent` command all ask it.
- **The interface** knows the window by its user agent (`inWindow` in `public/js/voice.js`). Electron has no speech recognition: there the voice button points to the browser and Windows + H.
- **The installer** (`desktop/installer.nsi`) has one fixed folder, which it empties at an update: nothing of the person's may ever be written there. `Agent HQ.exe --quit` closes the running one first.
- **Electron's version** is pinned with its SHA-256 in `scripts/build-installer.js`.
- **Tests:** `check-desktop.js` (any system), and the CI job `installer` on a real Windows: `check-installer.ps1` installs, opens, updates over the running program, kills and uninstalls it; `check-window.js` goes through every place in the window. Its pictures are the run's `installer-pictures` artifact.
- **macOS and Linux** (the user, before 0.2.4: "her os için", and chose "önce onlara da program yap"): the same `desktop/`, packed by `scripts/build-installer.js --os mac|linux`.
  - The `.dmg` can only be made on a Mac (`codesign`, `dmgbuild`). It's signed ad hoc (`-`), which Apple Silicon needs to start anything at all.
  - The AppImage's files are only there while it runs, under another path each time. What must outlive it goes through the file itself: `server/selfrun.js`, `desktop/AppRun` (`agent`, `--server`, `--launch`).
  - `loginItem` in `server/shortcut.js` starts it with the computer: a LaunchAgent on macOS, `~/.config/autostart` on Linux.
  - CI job `program`: four real computers (Mac with Apple Silicon and with Intel, Linux x64 and ARM) run `check-program.sh`. The release takes the very files that were tried.
- Not signed: Windows' SmartScreen and macOS' Gatekeeper warn, and Windows' Smart App Control blocks it. Bought certificates would end that.

## 5. Current state (where things stand)

- **v0.2.4 is released** (2026-12-25): 10 files, all the work in §4. `package.json` is 0.2.4. (v0.2.1 was released on 2026-12-22.)
- **v0.14.0** was released on 2026-12-17 (tag on `4940119`).
- **Not tried with real accounts or keys:** posting on the real Instagram, TikTok and YouTube (their upload pages change; the steps in `postPrompt` follow them as they were known), and real Gemini/Claude keys for the studio's media. Everything is tested against pretend sites and APIs.
- **The website** (`site/`) shows v0.2.3: 🏙️ the headquarters with three pictures (`hq3d.jpg`, also `og.jpg`; `hq-card.jpg`; `hq-walk.jpg`), a new 💰 Money section with the 🤖 autonomous team (`autonomous.jpg`) and the 🎬 studio (`studio.jpg`), Gemini in *Who does it* (`who-does-it.jpg`), the 3D menus (`looks3d.jpg`, `rail3d.jpg`), an open-source section, and new FAQ answers. A push sometimes fails to publish with "Fetching artifact metadata failed": that is GitHub's, and running the **Website** workflow by hand publishes it. The other pictures are from 0.13 and 0.14. How they were made is in `site/README.md`.
- The README starts with the website link and the 3D picture.
- **The repo's "About" text on GitHub** still says "2.5D guild hall": the cloud session wasn't allowed to change repository settings. Suggested text (the user may set it in ⚙️ About): *A local AI host and manager with a 3D headquarters: ten AI agents work on your tasks 24/7 on your own PC, in a real Chrome with your accounts, on the local AI or on Claude.*
- **The work moved to the user's own computer** on 2026-12-17. Nothing is left in the old cloud session: everything is in this repo.
- **Leftovers:**
  - The remote branch `claude/v0.12` still exists: deleting it was refused by the git proxy. The user can delete it on GitHub.
  - The old private repo `game-ai` is gone (404); everything lives in `agent-hq`.

---

## 6. What comes next

### When the user says "release" (they said they'll say so every 5–6 requests)

1. Bump the version in `package.json` and `package-lock.json` with `npm version X.Y.Z --no-git-tag-version`. The user names the number; so far: 1.1 → 0.12 → 0.13 → 0.14 → 0.2.1 → 0.2.2 → 0.2.3 → 0.2.4. Ask when they don't say one. ("githubı ve siteyi güncelle" meant this whole recipe for 0.14.)
2. Add a "New in X.Y.Z" section on top of `.github/release-notes.md` for what came after the last release.
3. Update `site/index.html` (English) and `site/site.js` (Turkish) in the same places as before:
   - the version (`<span class="ver">`)
   - the release pill
   - the eyebrow
   - the rows in the "What's new" list
4. Commit and push, then wait for CI to pass. The site's links go to `releases/latest`, so they work before and after the release; the version it shows is live a minute after the push.
5. Make the release by running the **Packages** workflow by hand with input `release=vX.Y.Z` (`gh api -X POST repos/adabuzluoglu-dex/agent-hq/actions/workflows/packages.yml/dispatches -f ref=main -f "inputs[release]=vX.Y.Z"`), or by pushing tag `vX.Y.Z`. The `release` job rebuilds the 5 packages, takes the 5 programs the run tried, and publishes them with the notes. New file names go on the website only after the release, or its links break in between.

### Ideas discussed but not built (only if the user wants them)

- **Agents running on Brain 3.** It is technically reachable as an OpenAI-style local AI, but it has no tools and is weak.
- **Split GGUF files** (several shards, `-00001-of-00003`) from a plain link or a file: the importer takes one file. `hfModelFiles` already groups the parts of a size; whether Ollama's own `hf.co/…` pull takes split sizes depends on its version.

### Honest limits to keep in mind

- Our own AI is tiny: about 170K parameters at "seed", about 32M at "forest". At 10M tokens its answers are short and often wrong. Don't promise more.
- Brain 2 tutoring needs the local model to return parseable JSON. Failures wait 30 minutes and show the error.
- The console-close behaviour is tested in CI with a stand-in process, not with a real closed window on a real PC.

---

## 7. Handy commands

```bash
npm ci                                   # install (dev deps include esbuild)
npm start                                # run from source (http://localhost:3000)
npm run check                            # all 21 test suites
node scripts/check-server.js             # just the server: accounts, TLS, gateway, remote CLI (about 20 s)
node scripts/check-3d.js --browser       # the 3D headquarters in headless Chromium (about 40 s)
node scripts/check-brain3.js             # just our own AI / Brain 3 (about 25 s)
node scripts/check-browser.js            # Chrome, accounts, use_feature, Claude's loop, the chat in the browser (about 30 s)
node scripts/check-studio.js             # Gemini, the studio (videos made with ffmpeg, posted on a pretend site), the engine's job settings (about 30 s)
node scripts/build-package.js --os windows --arch x64   # -> dist/AgentHQ-Windows-x64.zip
node scripts/build-installer.js [--fast] # -> dist/AgentHQ-Setup-x64.exe (needs NSIS)
npm run build:all                        # everything
node scripts/launch.js status|stop|uninstall

# a quick live test of Brain 3 (promotes after 4,000 tokens instead of 10M)
PORT=3941 DATA_DIR=/tmp/hq HQ_BRAIN3_TOKENS=4000 HQ_OWN_MAX_STAGE=0 HQ_OWN_QUIET_MS=1000 \
  HQ_CLAUDE_URL=http://127.0.0.1:59999 node server/index.js
curl -X POST localhost:3941/api/own/teach -H 'Content-Type: application/json' -d '{"minutes":2}'
curl localhost:3941/own/v1/models
```

**Useful env vars:**

- `PORT`, `DATA_DIR`
- `HQ_OWN=off`
- `HQ_OWN_MAX_STAGE`, `HQ_OWN_THREADS`, `HQ_OWN_QUIET_MS`
- `HQ_BRAIN3_TOKENS`, `HQ_TUTOR_EVERY_MS`
- `HQ_CLAUDE_URL`, `HQ_GEMINI_URL` (point Claude and Gemini at a fake server in tests: Brain 1, the team's work, the studio's media)
- `HQ_FFMPEG_BIN` (the studio's ffmpeg), `HQ_STUDIO_START` (one page the studio's posting opens instead of the sites', for tests)
- `AGENT_HQ_OWNER_PID` (the console window that owns the server)
- `ACCESS_TOKEN` (the access code), `HOST` (`0.0.0.0` = open to the network)
- `AGENT_HQ_URL`, `AGENT_HQ_KEY`, `AGENT_HQ_CA`, `AGENT_HQ_CONFIG`, `AGENT_HQ_PASSWORD` (the `agent` command and other computers)

---

## 8. Lessons learned (gotchas)

### Windows processes

- `detached: true` → no console at all. Console children (Ollama's model runners) then pop up black windows.
- Not detached + `windowsHide` + piped stdio → a hidden console that the children share, and libuv's job object kills them with the parent.
- Ollama is started the second way. The server itself is started detached by `launch.js`.

### Windows Explorer "Extract All"

- It was leaving files out of the original 1,434-file zip (e.g. `api.js`). Bundling cut it to about 139 files with a longest path of 77 characters, and the missing files stopped.
- Long paths (over 260 characters) and antivirus scans were the suspects; neither was proven.
- `app/files.txt` plus `missingFiles()` now catch it either way.

### The mind's messages

- The mind's `state` reply has **no `id`**, so don't `ask('state')` and wait for it. The mind announces `{ready:true, view}` by itself when it starts.

### Remote requests in tests

- Use `X-Forwarded-For: <ip>` from 127.0.0.1 to play another device (the server trusts a proxy on this PC). For the `agent` command, which can't add headers, use another address of this computer (127.0.0.2 on Linux/Windows, a LAN address) with the server on `HOST=0.0.0.0`.
- A Host header that isn't localhost makes even a loopback request "remote" (e.g. http://192.0.2.2:4211 from the same machine).

### Checks that failed now and then (found by the 0.2.1 release)

- **Ports:** the checks start their servers on `await freePort()` (`scripts/free-port.js`), never on a random number in a range: the old range of check-studio held 6000, which `fetch` refuses ("bad port").
- **IDs** (`randomId` in access.js and pool.js) never start with `-`: the `agent` command took such an ID for an option.
- **`agent` over HTTPS** once got ECONNRESET on a macOS runner; why is not known. `api()` in agent.js now asks a GET or DELETE once more when the connection broke.

### Checks on the user's PC (found when the work moved to a Windows laptop with Node 24)

- GitHub's Windows machines give `TEMP` as a short 8.3 path (`C:\Users\RUNNER~1\…`) while `LOCALAPPDATA` is the long one. A check that keeps files under `os.tmpdir()` slips past the documents folder's system-folder rule there, but not on an ordinary PC, where TEMP is inside `%LOCALAPPDATA%`. Make such test folders in the home folder on Windows and macOS, as check-docs.js does.
- On a laptop's CPU our own AI's `measure()` takes seconds (about 3.6 s on a Ryzen 5 5500U), and a learning session right after an import or a fresh start begins with one. A check that gives the mind one short session should allow a few.
- A PC without `CI` set runs the first-start setup: a hand-started Agent HQ with a new `DATA_DIR` installs Ollama or pulls a model by itself. Set `AGENTHQ_NO_AUTOSETUP=1` for anything but real use; every check that starts a server does.
- A stand-in server that ends a streamed response a beat after its last byte lets the next request come on the same kept-alive connection first. Node 24's fetch then missed that next response being cut short until undici's 5-minute body timeout, and Node 22's failed before any of it came. End such responses with their last piece (check-setup.js).
- `node scripts/check-3d.js --browser` draws in software, and there the 3D view's first frame alone takes about 4 minutes on that laptop: longer than the 150 s the check waits, so it says that the view didn't start. With longer waits every check passes. On its graphics card (`--enable-gpu --use-angle=d3d11`) the view starts in about 25 s, which is the way to take pictures there.
- `npm run check` chains the suites with `&&`: one failure hides every later suite. To see them all, run the `check-*.js` files one by one.

### Other

- `serve.js` imports `BRAIN3_TOKENS` from `own/index.js`. Don't make `own/index.js` import `serve.js` (that would be a cycle).
- Build artefacts (`build/`, `dist/`) are git-ignored.
