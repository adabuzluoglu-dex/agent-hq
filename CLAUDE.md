# Agent HQ: instructions for Claude

Claude Code reads this file by itself when it opens this folder. It is the short version. **Read `HANDOFF.md` next**: it has the whole history, a map of the code, every feature's details, the gotchas and the release recipe.

Last updated 2026-12-24, with v0.2.3: Gemini, Brain 1's chat, the Money engine 2.0, the 🎬 studio, Claude everywhere, five features on top (chat pictures, rescue, Brain 1 acts, morning report, topic list), the 3D headquarters' second and third versions, and the 🤖 autonomous team. (The work moved from a cloud session to the user's own computer on 2026-12-17.)

---

## The project

**Agent HQ** is a local AI host and manager.

- Ten AI agents work on the user's tasks around the clock, in a 3D headquarters (a 2.5D hall on weak PCs).
- The models run on the user's PC, usually through Ollama.
- The team can also work in a real Chrome with the user's accounts, on the local AI or on Claude.

Where things live:

- **Repo:** `adabuzluoglu-dex/agent-hq` (public), branch `main`.
- **Website:** https://adabuzluoglu-dex.github.io/agent-hq/, built from `site/` on every push.
- **Releases:** https://github.com/adabuzluoglu-dex/agent-hq/releases. The newest is **v0.2.4**, with 10 files: the program (`.exe`, two `.dmg`, two `.AppImage`) and 5 packages (Windows x64, macOS arm64/x64, Linux x64/arm64).
- **Stack:**
  - Node.js 22, ES modules, plain `node:http` with no framework.
  - Vanilla JS front end with three.js r170 vendored in `public/vendor/three/`, and no bundler.
  - Dependencies: `@anthropic-ai/sdk`, `fflate`, `qrcode-terminal`. Dev dependency: `esbuild`, for packaging.
- **UI languages:** English and Turkish. Every string lives in `public/locales/en.json` and `tr.json`, and the two files always have the same keys.

## How the user wants you to work

- **Answer in Turkish**, short and concrete. When a job takes a while, send a short progress note now and then.
- The user's messages are terse, and sometimes cut off or full of typos. Read for intent. Ask only when the answer would really change what you do.
- **Push straight to `main`.** No pull requests and no branches.
  - Commit messages: a clear body saying what changed and why.
  - Never put a model name in code, docs or commits.
- **No GitHub release and no version bump unless the user says so.** They say it every 5–6 requests. For 0.14 it was "githubı ve siteyi güncelle", for 0.2.1 "güncelle ve zip at". The user names the number ("v0.15 değil de v0.2.1 yap, sürüm atlıyorum"), so 0.2.1 comes after 0.14; ask for the next one. The recipe is in `HANDOFF.md` §6.
- **A zip after every update** (standing request). At the end of every round of Agent HQ changes, once it's pushed:
  1. Build the Windows package: `node scripts/build-package.js --os windows --arch x64`.
  2. Give the user `dist/AgentHQ-Windows-x64.zip` (about 52 MB). Say where it is, or open the folder.
  3. "zip dosyasını ver" means the same.
- **Privacy:** never put the user's personal details (email, name) in commits, files or requests to outside services.
- **Before every push:**
  - Run `npm run check`. All 21 suites must pass.
  - For UI changes, take a screenshot and look at it. Check 400 px width too: no horizontal scroll.
- **After a push:** CI (`.github/workflows/packages.yml`) tests real packages on Windows, macOS and Linux. Wait for it.
  - CI re-run rule: re-run at most once, and only when a job died before any test ran (for example, macOS never got a machine; that happened 3 times on 2026-12-17). Never push empty commits.
- **Code style:**
  - Comments explain *why*, in plain sentences.
  - Interface texts are short and friendly.
  - Every new feature gets a test in `scripts/check-*.js`, a section in `docs/guide.md`, a line under *Unreleased* in `CHANGELOG.md` and an entry in `HANDOFF.md` §4. (`README.md` is the short project page.)
- **UI rules:**
  - No `confirm()` or `alert()` in the app. Use the double-tap `armed()` pattern instead.
  - Colours, radii and sizes come from the tokens in `public/style.css`. `check-looks.js` refuses literal radii such as `99px`; use `var(--pill)`.
  - A look must never set `--rail-w` or `--panel-w`.
- **API rules:**
  - Every POST sends `Content-Type: application/json`. The server refuses others: this is the CSRF guard.
  - The terminal, and the Chat's Chrome, work only from this PC (`here`). Other devices see the browser's settings, never its tabs.

## Where things stand (2026-12-23)

**v0.2.3 is released**: everything below, points 1 to 9, is in it (they came with 0.2.1), and the rail and the look chooser in 3D (`public/js/rail3d.js`, `looks3d.js`; HANDOFF.md §4) and `npm run lines`. Then Revolut on the Accounts page and the open-source files (HANDOFF.md §4). **v0.2.4 is released** (2026-12-25): Agent HQ as a program on Windows, macOS and Linux, and one logo (HANDOFF.md §4). Nothing waits for a release.

1. **v0.14.0** contained:
   - the 3D headquarters
   - Chrome and accounts
   - Claude or the local AI for each agent and each task
   - Claude Code in the Chat
   - the server: people, keys, HTTPS, the model API, the check-up, invites, alerts
   - ⚡ Power: other PCs lend their power
   - the `agent` command and any model
   - files with tasks and chats
   - the engine work: one model in memory
   - each look sets the interface's shape
   - our own AI's tutor and Brain 3

   The website and README were updated for it, with new screenshots.
2. **In 0.2.1, the "polish" round.** The user asked to check every new system against the old ones and make every feature reachable from everywhere it makes sense:
   - **Chat → team:** the local AI's chat can give agents tasks (`team_task`, `team_tasks`, `team_result`; the 👥 Team chip, on by default).
   - **`agent task` options:** `--claude`, `--local`, `--browser` and `--file PATH` (repeatable).
   - **New `agent` commands:** `agent chrome [start|stop]` and `agent accounts`.
   - **Console window:** `/task … --claude | --local | --browser`.
   - Tests are in `check-chat.js` (6b) and `check-cli.js`.
   - Details are in `HANDOFF.md` §4, "The polish round after 0.14".
3. **Then** (the user's request: a much better Money engine, videos for Instagram/TikTok made and posted on the signed-in accounts by themselves, a Brain 1 chat that analyses everything, the Gemini API):
   - **✦ Gemini** as a third worker next to the local AI and Claude, everywhere a brain is chosen (`server/gemini.js`, `runGemini`), plus its media: pictures, voices, Veo clips. Its key is added on Accounts › Who does it.
   - **🧠 Brain 1 in the Chat** (`brain1chat.js`, `hqinfo.js`): Claude or Gemini with Agent HQ's own read tools (`hq_*`) and the team tools; **📊 Full report**.
   - **💰 Money engine 2.0**: tabs (overview, sectors, studio, earnings, about you); each job on/off, its brain, its schedule and notes (`config.engineJobs`).
   - **🎬 The studio** (`studio.js`, `media.js`): channels → scripts → pictures, voice, Chrome's words, ffmpeg → a 1080×1920 MP4 → approve → an agent posts it in Chrome (`browser_upload`, `studio_posted`) → its numbers (`studio_stats`) → the next scripts learn from the best. Autopilot per channel. An upload asks first unless the user approved that video.
   - Details and every rule are in `HANDOFF.md` §4.
4. **Then "every feature can use Claude"**: Claude and Gemini in the Chat with all the chat's tools (`cloudloop.js`, url `cloud`); **the team's default** (`defaultWorker`: everything on Claude in one click, Accounts › Who does it); "Who does it" in the Research Lab and missions; Debug with AI on the default Claude/Gemini; the console's `/ai claude` and `agent run claude`.
5. **Then five features built on those**: 🖼️ pictures in the Chat (`make_picture`, `server/pictures.js`: the PC's image AI, else Gemini); 🛟 Claude rescue (`config.rescue`: a task the local AI fails goes once to Claude or Gemini); 🧠 Brain 1 acts (`HQ_ACTIONS` in `hqinfo.js`, each asked first, only from this PC); 📰 Brain 1's morning report (`server/reports.js`, `config.brain1Report`); 🎬 the studio's topic list (`channel.topics`, `studio_topics`, weekly trend search). Details in `HANDOFF.md` §4.
6. **Then the 3D headquarters' second version**: a ground-level glass pavilion on its own block with streets, trees, traffic lights and a few cars (`world3d-city.js`, `world3d-plan.js`), the sun where it really is from the PC's clock and time zone (`sun.js`, `world3d-sky.js`), lights that switch room by room at night, soft edges everywhere, sliding doors, art, one skinned mesh per person (`world3d-people.js`), painted surfaces with relief (`world3d-kit.js`), faster drawing. The 2.5D hall is untouched. Details in `HANDOFF.md` §4.
7. **Then 🤖 the autonomous team** (the user: the agents set up and run money-making work by themselves on the Claude or Gemini API, after many questions, with every permission in one place, nonstop, learning from mistakes, memory in every agent):
   - `server/autonomy.js`: 21 questions → Claude/Gemini follow-ups → the owner's brief; one permissions card (the AI and steps a day, who, ventures at once, hours, Chrome off/read/act, post, message, API, terminal, spend + monthly limit).
   - The loop: ideas (`propose_venture`) → ventures with owner agents → plans and steps (`venture_step`), numbers (`venture_update`), Sage's review; lessons into each agent's memory and the team's.
   - Nobody is asked: `runtime.approve` answers its tasks from the permissions; a refusal is a request the owner allows with one click; questions go on the owner's list (`note_for_owner`, `ask_user` doesn't wait).
   - UI: the Money engine's first tab, 🤖 Autonomous. Brain 1 reads it (`hq_autonomy`). Tests in `check-studio.js`. Details in `HANDOFF.md` §4.
8. **Then 🧠 Brain 1's effort** (the user: "beyin 1 efor seçme gelsin"):
   - `config.coach.effort`: auto or low…max.
   - On auto each job keeps its own level. Otherwise the level applies to all of Brain 1's work and its chat.
   - Claude gets the nearest level its model has (`fitEffort`, the Models API's levels). Gemini gets low, medium or high (`thinkingLevel`).
   - It is set in the Brain 1 window (step 4) and in Brain 1's chat header. Tests are in check-chat 6c and 6h.
9. **Then the 3D headquarters' third version** (the user: a more hyperrealistic, detailed, game-like headquarters on the glass design they uploaded, items one can use everywhere, giving characters jobs in the world, human characters, smoother graphics):
   - Real people (`models/people`, `scripts/people`), photographed surfaces and real furniture (`models/world`, `scripts/world`), all CC0.
   - New modules: `world3d-rooms.js`, `-props.js`, `-light.js`, `-picture.js`, `-nav.js`, `-items.js`, `-walk.js`, `-fx.js`, `world-things.js` (what every thing is for), `world-card.js` (the card in the world).
   - Click any thing or person for its card (tasks, places, switches, sending people); 🚶 walks about the building.
   - Only the rendering quality follows the game the user named, never its design. Details in `HANDOFF.md` §4.
10. **What could come next in the same spirit** (only if the user wants it):
   - Agents running on Brain 3.
   - Split GGUF files.
11. **Not tested with real accounts or keys:** signing in to real Gmail or Instagram in Agent HQ's Chrome, posting on the real Instagram/TikTok/YouTube, and real Gemini/Claude keys for the studio were never tried. The browser and studio parts are tested against pages and APIs served by the tests.

## Running things on this computer

```bash
git clone https://github.com/adabuzluoglu-dex/agent-hq.git   # or: git pull, in an existing clone
cd agent-hq
npm ci                      # install (esbuild included)
npm start                   # run from source: http://localhost:3000 (DATA_DIR=... for a separate data folder)
npm run check               # all 21 test suites (several minutes)
npm run lines               # how many lines of code there are
node scripts/check-chat.js  # one suite at a time while working (each check-*.js runs alone)
node scripts/build-package.js --os windows --arch x64   # -> dist/AgentHQ-Windows-x64.zip
npm run build:installer     # the Windows program: dist/AgentHQ-Setup-x64.exe (needs NSIS; several minutes, --fast for a quick one)
npm run build:program       # the program for the system you're on (.exe, .dmg or .AppImage)
npm run build:all           # the packages and the Windows program
git push origin main
```

- `check-browser.js` and `check-studio.js` drive a real Chrome, Edge or Chromium if they find one; without one they skip those parts with a note. `HQ_CHROME_BIN` points them at a browser.
- `check-studio.js` makes real videos when ffmpeg is on this PC (`HQ_FFMPEG_BIN` names one); without it those parts are skipped with a note. On Windows: `winget install Gyan.FFmpeg`.
- `check-3d.js --browser` and the screenshot scripts need Playwright: `npm i -g playwright` and `npx playwright install chromium`, or run them from a folder where Playwright is installed.
- On Windows, the packages are built and checked by CI on real Windows machines. Locally, `npm run check` works on Windows, macOS and Linux.
- The user's PC has Node 24; CI and the packages use Node 22. The checks pass on both (HANDOFF.md §8 has what that took).
- **GitHub from here:** `git push` with the user's own login. For CI, read the runs at `https://github.com/adabuzluoglu-dex/agent-hq/actions`, or use `gh run list` / `gh run view` if `gh` is installed and signed in.
- **To make a release:** run the **Packages** workflow by hand with `release=vX.Y.Z` (Actions tab → Packages → Run workflow), or `gh workflow run packages.yml -f release=vX.Y.Z`, or push the tag `vX.Y.Z`.

## The useful environment variables

- **Where it runs:** `PORT`, `DATA_DIR`, `HOST`, `ACCESS_TOKEN`.
- **Our own AI:** `HQ_OWN=off`, `HQ_OWN_MAX_STAGE`, `HQ_BRAIN3_TOKENS`.
- **Fakes for tests:**
  - `HQ_CLAUDE_URL` and `HQ_GEMINI_URL`: Brain 1, Claude's and Gemini's work, the studio's media.
  - `HQ_STUDIO_START`: one page the studio's posting opens instead of the real sites.
  - `HQ_FFMPEG_BIN`: the studio's ffmpeg.
  - `HQ_CHROME_BIN` and `HQ_CHROME_FLAGS`: the browser.
  - `HQ_CLAUDE_BIN`: Claude Code.
- **The `agent` command and other computers:** `AGENT_HQ_URL`, `AGENT_HQ_KEY`, `AGENT_HQ_CA`.

## A map in one breath

- **`server/`:**
  - `index.js` holds every route, SSE, who may do what, and the MCP tools for Claude Code and the chat's team tools.
  - `runtime.js` is the agents' work loop: tools, `use_feature`, the local AI, Claude or Gemini via `brainFor`, approvals, the Money engine's jobs.
  - `providers.js` talks to Ollama/OpenAI-style AIs, Claude (`runClaude`) and Gemini (`runGemini`, with `gemini.js`), handles the model turns and Power's places.
  - `chat.js` is the Chat: terminal, Local Web, Chrome and team tools, on a local AI or on Claude/Gemini (`cloudloop.js`). `brain1chat.js` and `hqinfo.js` are Brain 1's chat.
  - `claudecode.js`, `hq-mcp.js` and `manifesto.js` are Claude Code in the Chat.
  - `browser.js` and `accounts.js` are Chrome and the accounts.
  - `studio.js` and `media.js` are the Money engine's 🎬 studio (videos, posting, the autopilot; ffmpeg).
  - `autonomy.js` is the 🤖 autonomous team (the questions, the permissions, ventures, lessons).
  - Others: `tools.js` (the team's tools), `config.js`, `store.js`, `access.js`, `tls.js`, `gateway.js`, `pool.js`, `lend.js`, `monitor.js`, `local.js`, `host.js`, `own/` (our own AI), `bunker/`.
- **`public/`:**
  - `js/ui.js` is all the panels.
  - `js/game.js` holds the agents' behaviour.
  - `js/world3d.js` is the 3D view (with the `world3d-*.js` modules, `world-things.js`, `world-card.js` and `sun.js`).
  - `style.css` holds the tokens and the looks.
  - `locales/` holds the strings.
- **`scripts/`:**
  - `agent.js` is the `agent` command.
  - `console.js` is the Agent HQ window.
  - `launch.js` handles start and stop.
  - `build-package.js` builds the packages.
  - `check-*.js` are the tests.
- **Other folders:**
  - `site/` is the website (English in `index.html`, Turkish in `site.js`).
  - `packaging/` holds the launchers, `desktop/` the program (Windows, macOS, Linux) and its installers.
  - `.github/release-notes.md` is the next release's notes.
