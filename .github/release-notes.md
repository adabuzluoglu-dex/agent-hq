## Agent HQ 0.12: Windows, macOS and Linux

| | Download | Then |
|---|---|---|
| 🪟 Windows 10 / 11 | **AgentHQ-Windows-x64.zip** | Right-click › *Extract All*, double-click **Start Agent HQ** |
| 🍎 macOS, Apple Silicon | **AgentHQ-macOS-arm64.zip** | Install [Ollama](https://ollama.com/download), unzip, double-click **Start Agent HQ.command** |
| 🍎 macOS, Intel | **AgentHQ-macOS-x64.zip** | the same |
| 🐧 Linux, x64 | **AgentHQ-Linux-x64.tar.gz** | Install [Ollama](https://ollama.com/download/linux), `tar xzf`, then `./agent-hq` |
| 🐧 Linux, ARM | **AgentHQ-Linux-arm64.tar.gz** | the same |

Each package includes Node.js. On Windows the first start installs Ollama too, and on every system Agent HQ downloads the model that suits the computer and loads it.

### New in 0.12

- 🍎🐧 **macOS and Linux packages**, ready to run like the Windows one.
- 🫥 **No windows**: Agent HQ and the Ollama it starts run in the background. No black window to keep open, and none popping up when a model loads. Stop it in **Settings › Stop Agent HQ** (or `./agent-hq stop`). If it can't start, the browser says why.
- 🧹 **A clean folder**: just **Start Agent HQ**, **Check the local AI** and a short **READ ME**; everything else is in `app/`. Phones and iPads (📱 › Open to this Wi-Fi), Start with Windows (🔌 Connections) and the Improve round (🎓 Training) are in the app now.
- 🖼️ **Graphics: High, Low or Off** (Settings › Graphics on this device). Without a graphics card the browser draws with the processor: Low uses about a quarter of that, Off (no map, just the panels) about a sixteenth. Auto picks Low by itself on such a PC.
- 🧠 **The right model without a graphics card**: the setup picks the small `qwen3:4b` there, and with a card, the strongest model that fits in the card's own memory. AMD cards on Linux are found too.

### Also in this version

- 💬 **Chat** with the local AI of your choice (Ollama, LM Studio, llama.cpp, Jan…): its thinking shows as it thinks, and with your OK it runs commands in the terminal (risky ones always ask).
- ⌨️ **Terminal**, shared by you and the chat. 🌐 **Local Web**: a search engine over the articles on your PC. 🔍 **Search this PC** for every local AI.
- ✨ **The first start sets everything up**, and **eight looks** for the guild hall.

Moving from 1.x: extract the new version to the same place and replace the files; your data moves into `app/data` by itself.

Everything the AI reads and writes stays on your computer.
