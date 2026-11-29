## Agent HQ 0.13: one window, and a package that extracts and removes cleanly

| | Download | Then |
|---|---|---|
| 🪟 Windows 10 / 11 | **AgentHQ-Windows-x64.zip** | Right-click › *Extract All*, double-click **Start Agent HQ** |
| 🍎 macOS, Apple Silicon | **AgentHQ-macOS-arm64.zip** | Install [Ollama](https://ollama.com/download), unzip, double-click **Start Agent HQ.command** |
| 🍎 macOS, Intel | **AgentHQ-macOS-x64.zip** | the same |
| 🐧 Linux, x64 | **AgentHQ-Linux-x64.tar.gz** | Install [Ollama](https://ollama.com/download/linux), `tar xzf`, then `./agent-hq` |
| 🐧 Linux, ARM | **AgentHQ-Linux-arm64.tar.gz** | the same |

Each package includes Node.js. On Windows the first start installs Ollama too, and on every system Agent HQ downloads the model that suits the computer and loads it.

### New in 0.13

- 🪟 **One window: the Agent HQ console.** *Start Agent HQ* opens one window that stays open (Agent HQ and the Ollama it starts still have no windows of their own). Type there to talk to the local AI: the reply streams in, its thinking shows on one line, and a command it wants to run asks first. `/task nova …` gives an agent a task, and finished tasks show up there. `/help` lists the rest.
- ⏻ **Closing the window stops Agent HQ**, and the Ollama it started, so nothing keeps running unseen. `/background` keeps it running without the window (as Start with Windows does).
- 📦 **Every file arrives.** The package went from about 1,430 files to about 140: its libraries are bundled into one file each, with short paths, so Windows' *Extract All* no longer leaves files out (such as `api.js`). Every start checks the package's list of files; if one is missing, it says which, and what to do. Opened inside the .zip without extracting, *Start Agent HQ* says so.
- 🗑️ **Removing it**: `/uninstall` in the window stops everything and turns off Start with Windows, and then the folder can be deleted. Ollama no longer works inside Agent HQ's folder, so it can't keep the folder from being deleted.
- 🩺 *Check the local AI* runs its check, then stays open as the console.

### New in 0.12

- 🍎🐧 **macOS and Linux packages**, ready to run like the Windows one.
- 🫥 **No pop-up windows**: Agent HQ and the Ollama it starts run without windows of their own; none pops up when a model loads. If it can't start, the browser says why.
- 🧹 **A clean folder**: just **Start Agent HQ**, **Check the local AI** and a short **READ ME**; everything else is in `app/`. Phones and iPads (📱 › Open to this Wi-Fi), Start with Windows (🔌 Connections) and the Improve round (🎓 Training) are in the app now.
- 🖼️ **Graphics: High, Low or Off** (Settings › Graphics on this device). Without a graphics card the browser draws with the processor: Low uses about a quarter of that, Off (no map, just the panels) about a sixteenth. Auto picks Low by itself on such a PC.
- 🧠 **The right model without a graphics card**: the setup picks the small `qwen3:4b` there, and with a card, the strongest model that fits in the card's own memory. AMD cards on Linux are found too.

### Also in this version

- 💬 **Chat** with the local AI of your choice (Ollama, LM Studio, llama.cpp, Jan…): its thinking shows as it thinks, and with your OK it runs commands in the terminal (risky ones always ask).
- ⌨️ **Terminal**, shared by you and the chat. 🌐 **Local Web**: a search engine over the articles on your PC. 🔍 **Search this PC** for every local AI.
- ✨ **The first start sets everything up**, and **eight looks** for the guild hall.

From 0.12: close Agent HQ (Settings › Stop Agent HQ), then extract the new version to the same place and replace the files; your data in `app/data` stays. (Old files in `app/node_modules` can stay too, or delete that folder first for a clean start.) From 1.x: the same, and your data moves into `app/data` by itself.

Everything the AI reads and writes stays on your computer.
