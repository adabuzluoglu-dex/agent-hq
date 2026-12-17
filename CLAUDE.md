# Agent HQ: instructions for Claude

Claude Code reads this file by itself when it opens this folder. It is the short version. **Read `HANDOFF.md` next**: it has the whole history, a map of the code, every feature's details, the gotchas and the release recipe.

Last updated 2026-12-17, when the work moved from a cloud session to the user's own computer.

---

## The project

**Agent HQ** is a local AI host and manager.

- Ten AI agents work on the user's tasks around the clock, in a 3D headquarters (a 2.5D hall on weak PCs).
- The models run on the user's PC, usually through Ollama.
- The team can also work in a real Chrome with the user's accounts, on the local AI or on Claude.

Where things live:

- **Repo:** `adabuzluoglu-dex/agent-hq` (public), branch `main`.
- **Website:** https://adabuzluoglu-dex.github.io/agent-hq/, built from `site/` on every push.
- **Releases:** https://github.com/adabuzluoglu-dex/agent-hq/releases. The newest is **v0.14.0**, with 5 packages: Windows x64, macOS arm64/x64, Linux x64/arm64.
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
- **No GitHub release and no version bump unless the user says so.** They say it every 5–6 requests. For 0.14 it was "githubı ve siteyi güncelle". The recipe is in `HANDOFF.md` §6.
- **A zip after every update** (standing request). At the end of every round of Agent HQ changes, once it's pushed:
  1. Build the Windows package: `node scripts/build-package.js --os windows --arch x64`.
  2. Give the user `dist/AgentHQ-Windows-x64.zip` (about 35 MB). Say where it is, or open the folder.
  3. "zip dosyasını ver" means the same.
- **Privacy:** never put the user's personal details (email, name) in commits, files or requests to outside services.
- **Before every push:**
  - Run `npm run check`. All 19 suites must pass.
  - For UI changes, take a screenshot and look at it. Check 400 px width too: no horizontal scroll.
- **After a push:** CI (`.github/workflows/packages.yml`) tests real packages on Windows, macOS and Linux. Wait for it.
  - CI re-run rule: re-run at most once, and only when a job died before any test ran (for example, macOS never got a machine; that happened 3 times on 2026-12-17). Never push empty commits.
- **Code style:**
  - Comments explain *why*, in plain sentences.
  - Interface texts are short and friendly.
  - Every new feature gets a test in `scripts/check-*.js`, a section in `README.md` and an entry in `HANDOFF.md` §4.
- **UI rules:**
  - No `confirm()` or `alert()` in the app. Use the double-tap `armed()` pattern instead.
  - Colours, radii and sizes come from the tokens in `public/style.css`. `check-looks.js` refuses literal radii such as `99px`; use `var(--pill)`.
  - A look must never set `--rail-w` or `--panel-w`.
- **API rules:**
  - Every POST sends `Content-Type: application/json`. The server refuses others: this is the CSRF guard.
  - The terminal, and the Chat's Chrome, work only from this PC (`here`). Other devices see the browser's settings, never its tabs.

## Where things stand (2026-12-17)

1. **v0.14.0 is released.** It contains:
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
2. **After the release, the "polish" commit is on `main`, not released.** The user asked to check every new system against the old ones and make every feature reachable from everywhere it makes sense:
   - **Chat → team:** the local AI's chat can give agents tasks (`team_task`, `team_tasks`, `team_result`; the 👥 Team chip, on by default).
   - **`agent task` options:** `--claude`, `--local`, `--browser` and `--file PATH` (repeatable).
   - **New `agent` commands:** `agent chrome [start|stop]` and `agent accounts`.
   - **Console window:** `/task … --claude | --local | --browser`.
   - Tests are in `check-chat.js` (6b) and `check-cli.js`.
   - Details are in `HANDOFF.md` §4, "The polish round after 0.14".
3. **What could come next in the same spirit** (only if the user wants it):
   - Claude, through the API, as a model in the Chat (today the Chat has the local AIs and Claude Code).
   - A "make a picture" tool in the Chat (the team has image generation; the chat doesn't).
   - Agents running on Brain 3.
   - Split GGUF files.
4. **Not tested with real accounts:** signing in to real Gmail or Instagram in Agent HQ's Chrome was never tried. The browser parts are tested against pages served by the tests.

## Running things on this computer

```bash
git clone https://github.com/adabuzluoglu-dex/agent-hq.git   # or: git pull, in an existing clone
cd agent-hq
npm ci                      # install (esbuild included)
npm start                   # run from source: http://localhost:3000 (DATA_DIR=... for a separate data folder)
npm run check               # all 19 test suites (several minutes)
node scripts/check-chat.js  # one suite at a time while working (each check-*.js runs alone)
node scripts/build-package.js --os windows --arch x64   # -> dist/AgentHQ-Windows-x64.zip
npm run build:all           # all 5 packages
git push origin main
```

- `check-browser.js` drives a real Chrome, Edge or Chromium if it finds one; without one it skips those parts with a note. `HQ_CHROME_BIN` points it at a browser.
- `check-3d.js --browser` and the screenshot scripts need Playwright: `npm i -g playwright` and `npx playwright install chromium`, or run them from a folder where Playwright is installed.
- On Windows, the packages are built and checked by CI on real Windows machines. Locally, `npm run check` works on Windows, macOS and Linux.
- The user's PC has Node 24; CI and the packages use Node 22. The checks pass on both (HANDOFF.md §8 has what that took).
- **GitHub from here:** `git push` with the user's own login. For CI, read the runs at `https://github.com/adabuzluoglu-dex/agent-hq/actions`, or use `gh run list` / `gh run view` if `gh` is installed and signed in.
- **To make a release:** run the **Packages** workflow by hand with `release=vX.Y.Z` (Actions tab → Packages → Run workflow), or `gh workflow run packages.yml -f release=vX.Y.Z`, or push the tag `vX.Y.Z`.

## The useful environment variables

- **Where it runs:** `PORT`, `DATA_DIR`, `HOST`, `ACCESS_TOKEN`.
- **Our own AI:** `HQ_OWN=off`, `HQ_OWN_MAX_STAGE`, `HQ_BRAIN3_TOKENS`.
- **Fakes for tests:**
  - `HQ_CLAUDE_URL` and `HQ_GEMINI_URL`: Brain 1 and Claude's work.
  - `HQ_CHROME_BIN` and `HQ_CHROME_FLAGS`: the browser.
  - `HQ_CLAUDE_BIN`: Claude Code.
- **The `agent` command and other computers:** `AGENT_HQ_URL`, `AGENT_HQ_KEY`, `AGENT_HQ_CA`.

## A map in one breath

- **`server/`:**
  - `index.js` holds every route, SSE, who may do what, and the MCP tools for Claude Code and the chat's team tools.
  - `runtime.js` is the agents' work loop: tools, `use_feature`, Claude or local via `brainFor`, approvals.
  - `providers.js` talks to Ollama/OpenAI-style AIs and Claude (`runClaude`), handles the model turns and Power's places.
  - `chat.js` is the Chat: terminal, Local Web, Chrome and team tools.
  - `claudecode.js`, `hq-mcp.js` and `manifesto.js` are Claude Code in the Chat.
  - `browser.js` and `accounts.js` are Chrome and the accounts.
  - Others: `tools.js` (the team's tools), `config.js`, `store.js`, `access.js`, `tls.js`, `gateway.js`, `pool.js`, `lend.js`, `monitor.js`, `local.js`, `host.js`, `own/` (our own AI), `bunker/`.
- **`public/`:**
  - `js/ui.js` is all the panels.
  - `js/game.js` holds the agents' behaviour.
  - `js/world3d.js` is the 3D view.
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
  - `packaging/` holds the launchers.
  - `.github/release-notes.md` is the next release's notes.
