<img src="public/icons/logo.svg" width="112" alt="">

# Agent HQ

**Ten AI agents that work on your tasks around the clock, on models that run on your own PC, in a 3D headquarters you can walk into.**

[![License: MIT](https://img.shields.io/github/license/adabuzluoglu-dex/agent-hq)](LICENSE)
[![Packages](https://github.com/adabuzluoglu-dex/agent-hq/actions/workflows/packages.yml/badge.svg?branch=main)](https://github.com/adabuzluoglu-dex/agent-hq/actions/workflows/packages.yml)
[![Release](https://img.shields.io/github/v/release/adabuzluoglu-dex/agent-hq)](https://github.com/adabuzluoglu-dex/agent-hq/releases/latest)
[![Live demo](https://img.shields.io/badge/live%20demo-website-f4b740)](https://adabuzluoglu-dex.github.io/agent-hq/)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen)](CONTRIBUTING.md)

![The Agent HQ headquarters in 3D: glass offices round a lobby, a café and a server room, the agents at their desks with their tasks above them, and the team list on the right.](docs/images/hq3d.jpg)

**[Website and chat demo](https://adabuzluoglu-dex.github.io/agent-hq/) · [Download](https://github.com/adabuzluoglu-dex/agent-hq/releases/latest) · [Guide](docs/guide.md) · [Changelog](CHANGELOG.md)** · Windows, macOS, Linux · English and Türkçe

## Why this exists

Most agent tools ask you to choose:

- **Cloud agents** are capable, but your files and prompts leave your computer, and every step costs money.
- **Local model runners** are private and free to use, but they give you a chat box, not a team that carries on with your work.
- **Agent frameworks** give you building blocks, and leave the scheduling, the memory, the permissions and the interface to you.

Agent HQ is a finished application between the three. It runs a team on local models by default, uses Claude or Gemini only where you say so, asks before actions that matter, and shows what every agent is doing at a glance. It is meant for people who want agents at home without writing code, and it is small enough in dependencies to read and change.

## Key features

- **A team, not a chat box.** Ten agents with their own roles, queues, notebooks and schedules. They hand work to each other, share a library and ask you when they need an answer.
- **Local first, cloud by choice.** Ollama, LM Studio, llama.cpp, Jan and other OpenAI-style local servers. Add a model by its Ollama name, a Hugging Face link or a `.gguf` file. Claude and Gemini work with your own key, for the whole team, one agent or one task, within a limit of steps a day.
- **A 3D headquarters.** A WebGL building where you click people and things to give work, or walk about yourself. PCs without a graphics card get a 2.5D isometric hall in eight styles.
- **A real browser, with limits.** Agents can use Chrome with accounts you signed in to. By default, sending, buying and deleting ask first. Passwords and card numbers are never typed.
- **Works offline.** Bunker mode searches a downloaded library (Wikipedia, guides and more, in Kiwix's format) without the internet.
- **Autonomous work inside one permissions card.** A team can look for and run its own projects on Claude or Gemini. What isn't allowed is skipped and shown to you as a request.
- **A server for your other devices.** People and roles, API keys, HTTPS, and an OpenAI- and Ollama-style model API. Other PCs can lend their power.
- **Few dependencies.** Plain Node.js and browser JavaScript: three packages at run time, three.js included in the repository, no front-end build step.

Every feature is described in the **[guide](docs/guide.md)**.

## Live demo

**https://adabuzluoglu-dex.github.io/agent-hq/** shows the app in pictures and has a small interactive demo of the chat. The app itself runs on your computer, because that's where the models are.

## Architecture

```mermaid
flowchart LR
  subgraph Browser["Interface (browser)"]
    UI["Panels<br/>public/js/ui.js"]
    World["3D headquarters / 2.5D hall<br/>world3d*.js, game.js"]
  end
  subgraph Server["Agent HQ (Node.js, no framework)"]
    API["REST and live updates<br/>server/index.js"]
    Runtime["Agent loop: queues, tools, approvals<br/>server/runtime.js"]
    Providers["Model providers<br/>server/providers.js"]
    Tools["Tools: web, files, documents, Chrome<br/>server/tools.js, browser.js"]
    Data[("Your data<br/>data/")]
  end
  subgraph Models["Models"]
    Local["Local: Ollama, LM Studio,<br/>llama.cpp… (GGUF)"]
    Cloud["Optional, your key:<br/>Claude, Gemini"]
  end
  UI <-->|"HTTP + SSE"| API
  World <--> UI
  API <--> Runtime
  Runtime --> Providers
  Runtime --> Tools
  Runtime <--> Data
  Providers --> Local
  Providers -.-> Cloud
```

1. You give a task in the interface, the terminal (`agent task`) or the chat. It joins an agent's queue.
2. The agent loop picks who does it (the task's choice, the agent's, or the team's default) and sends the prompt and the tools to that model.
3. The model asks for tools. Agent HQ runs them, stops at the ones that need your yes, and feeds the results back until the task is done.
4. Each step reaches the interface as a live event, so the agent in the building does what the task is doing.

[Project structure](docs/guide.md#project-structure) lists what each file does.

## Quick start

**Without a terminal:** download the program from the [newest release](https://github.com/adabuzluoglu-dex/agent-hq/releases/latest). Node.js is included.

| | Download | Then |
|---|---|---|
| Windows 10 / 11 | [AgentHQ-Setup-x64.exe](https://github.com/adabuzluoglu-dex/agent-hq/releases/latest/download/AgentHQ-Setup-x64.exe) | Double-click, *Install* |
| macOS 13+ | [Apple Silicon](https://github.com/adabuzluoglu-dex/agent-hq/releases/latest/download/AgentHQ-macOS-arm64.dmg) · [Intel](https://github.com/adabuzluoglu-dex/agent-hq/releases/latest/download/AgentHQ-macOS-x64.dmg) | Drag it into *Applications* |
| Linux | [x64](https://github.com/adabuzluoglu-dex/agent-hq/releases/latest/download/AgentHQ-Linux-x86_64.AppImage) · [ARM](https://github.com/adabuzluoglu-dex/agent-hq/releases/latest/download/AgentHQ-Linux-aarch64.AppImage) | `chmod +x`, then open it |

Your system warns you the first time, because the programs aren't signed: the [guide](docs/guide.md#the-program-windows-macos-linux) says what to press. On Windows, Ollama is installed for you; on macOS and Linux, install [Ollama](https://ollama.com/download) first. Packages that open in your browser, also for servers, are on the same page.

**From source** (Node.js 20 or newer, and Ollama):

```bash
git clone https://github.com/adabuzluoglu-dex/agent-hq.git
cd agent-hq
npm install
npm start
```

Open **http://localhost:3000**. The setup window downloads a model that fits your computer. 8 GB of memory is the minimum; 16 GB or a graphics card with 8 GB is much better.

| Command | What it does |
|---|---|
| `npm start` | runs Agent HQ |
| `npm run ipad` | runs it open to your network, with an access code |
| `npm run doctor` | checks the local AI of a running Agent HQ |
| `npm run check` | runs all 21 test suites |
| `npm run build:all` | builds the packages in `dist/` |

### Environment variables

None are required, and **no API key belongs in one**: you add keys in the app, and they stay on your computer. For optional settings (port, data folder, other addresses), copy the template. Agent HQ doesn't load `.env` by itself, so pass it to Node.js (20.6 or newer):

```bash
cp .env.example .env
node --env-file=.env server/index.js
```

The full list is in the guide under [Configuration](docs/guide.md#configuration).

## Status

Agent HQ is young and moves fast. The test suites and the packages run on Windows, macOS and Linux for every push. Browser work and video posting are tested against pretend sites, not against real Gmail, Instagram, TikTok, YouTube or bank accounts, so watch the first run on an account that matters to you.

## Roadmap

No dates, in rough order:

- [ ] Try the browser and the video studio on real accounts, and write down what each site needs
- [ ] Measure the 3D view on more graphics cards and tune its levels
- [ ] A linter and formatter, and smaller modules out of the largest files (`public/js/ui.js`)
- [ ] More interface languages
- [ ] Models split over several `.gguf` files
- [ ] Agents running on Agent HQ's own small model

Ideas and votes are welcome in the [issues](https://github.com/adabuzluoglu-dex/agent-hq/issues).

## Contributing

Bug reports, translations, tests and code are all welcome. [CONTRIBUTING.md](CONTRIBUTING.md) has the setup and the rules, and everyone here follows the [Code of Conduct](CODE_OF_CONDUCT.md). Please report security problems privately, as [SECURITY.md](SECURITY.md) describes.

## License

[MIT](LICENSE). The people, furniture and surfaces of the 3D view are CC0 ([people](public/models/people/LICENSE.md), [furniture and surfaces](public/models/world/LICENSE.md)), three.js is MIT, and the fonts are under the SIL Open Font License.
