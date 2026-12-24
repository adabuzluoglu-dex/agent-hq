# Contributing to Agent HQ

Thank you for helping. Small, focused pull requests are the easiest to review and merge. For anything large, open an issue first, so nobody builds something twice.

## Good places to start

- **A bug report** with steps to repeat it
- **A translation**: copy `public/locales/en.json`, translate the values, and add the language in `public/js/i18n.js` and `server/runtime.js` ([how](docs/guide.md#languages))
- **A test** for something that has none
- **Running it** on hardware we haven't seen, and telling us how it went

## Set up

You need Node.js 20 or newer (CI uses 22) and Git. [Ollama](https://ollama.com/download) is only needed to use the app: the tests bring their own pretend AI.

1. Fork the repository on GitHub, then:

   ```bash
   git clone https://github.com/YOUR-NAME/agent-hq.git
   cd agent-hq
   git remote add upstream https://github.com/adabuzluoglu-dex/agent-hq.git
   npm ci
   ```

2. Run it with a data folder of its own, so your real one stays untouched:

   ```bash
   DATA_DIR=./data-dev npm start                        # macOS, Linux
   $env:DATA_DIR='./data-dev'; npm start                # Windows PowerShell
   ```

3. Open http://localhost:3000. There is no build step: after changing `public/`, reload the page; after changing `server/`, restart.

[Project structure](docs/guide.md#project-structure) says what each file does. `HANDOFF.md` has the history and the reasons behind it.

## Branches

Branch from `main`, and name the branch after what it does:

| Prefix | For | Example |
|---|---|---|
| `feat/` | something new | `feat/french-locale` |
| `fix/` | a bug | `fix/chat-scroll` |
| `docs/` | documentation | `docs/linux-setup` |
| `test/` | tests | `test/calendar-times` |

## Tests

```bash
npm run check                  # all 20 suites, several minutes
node scripts/check-chat.js     # one suite while you work
```

- All suites must pass before you open a pull request. CI runs them again on Windows, macOS and Linux.
- `check-browser.js` and `check-studio.js` use Chrome, Edge or Chromium and ffmpeg when they find them. Without them, those parts are skipped with a note.
- If you changed the 3D view (`public/js/world3d*.js`), also run `node scripts/check-3d.js --browser`. It needs [Playwright](https://playwright.dev) with Chromium.
- There is no linter yet. Follow the style of the file you're in.

## Rules of the code

- **Dependencies:** there are three at run time. Please don't add one without asking in an issue.
- **Comments** say *why*, in plain sentences.
- **Texts** in the interface live in `public/locales/en.json` and `tr.json`, and both always have the same keys. If you don't speak Turkish, add the English text to both and say so in the pull request.
- **No `alert()` or `confirm()`** in the interface.
- **Colours and sizes** come from the tokens in `public/style.css`.
- **Safety:** anything that sends, buys, deletes or runs a command goes through the approval code. Never weaken it as a side effect.
- **A new feature** comes with a test in `scripts/check-*.js`, a section in `docs/guide.md` and a line under *Unreleased* in `CHANGELOG.md`.
- **Never commit** keys, your `data` folder, `.env`, or screenshots with personal details.

## Pull request

1. Bring your branch up to date: `git fetch upstream && git rebase upstream/main`
2. Write commit messages that say what changed and why.
3. Push to your fork and open a pull request against `main`. The template asks what changed and how you tested it.
4. For a visible change, add a picture at desktop width and at 400 px. Nothing may scroll sideways.

By contributing, you agree that your work is released under the [MIT License](LICENSE).
