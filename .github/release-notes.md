## Agent HQ 0.14: a 3D headquarters, Chrome and your accounts, Claude or the local AI

| | Download | Then |
|---|---|---|
| 🪟 Windows 10 / 11 | **AgentHQ-Windows-x64.zip** | Right-click › *Extract All*, double-click **Start Agent HQ** |
| 🍎 macOS, Apple Silicon | **AgentHQ-macOS-arm64.zip** | Install [Ollama](https://ollama.com/download), unzip, double-click **Start Agent HQ.command** |
| 🍎 macOS, Intel | **AgentHQ-macOS-x64.zip** | the same |
| 🐧 Linux, x64 | **AgentHQ-Linux-x64.tar.gz** | Install [Ollama](https://ollama.com/download/linux), `tar xzf`, then `./agent-hq` |
| 🐧 Linux, ARM | **AgentHQ-Linux-arm64.tar.gz** | the same |

Each package includes Node.js. On Windows the first start installs Ollama too, and on every system Agent HQ downloads the model that suits the computer and loads it.

### New in 0.14

- 🏙️ **A 3D headquarters.** Graphics: High shows the ten agents in a realistic office floor high above a city: glass and steel, soft shadows, the sun and the city's lights following the clock. Auto picks 3D with a graphics card and the 2.5D hall without one, and steps down by itself when frames slow. The graphics picker in Settings shows what each choice needs, this device's graphics card and its frames a second.
- 🧭 **Chrome and your accounts.** The team, the Chat and Claude Code work in a real Chrome: they open sites, read them, click and type, in the accounts you signed in to. Agent HQ uses its own Chrome profile (your everyday Chrome stays as it is), or connects to your open Chrome. Each task and chat gets its own tab, with a picture on the new 🧭 Accounts page.
  - 36 sites are recognised (Gmail, Outlook, GitHub, Instagram, X, YouTube, Amazon…); you choose which ones the team may use, and sites with money are off until you turn them on.
  - Buying, paying, deleting, sending and posting ask you first. Password and card fields are never typed into.
  - API keys for GitHub, Discord, Telegram, Slack, Notion, OpenAI, Hugging Face, Airtable, Stripe or any API of your own stay on your PC: the AI uses the service without seeing the key.
- ✳️ **Claude or the local AI, for each agent and each task.** “Who does it” in the task box, in each agent's brain tab and on the Accounts page. Claude works with Brain 1's key, within a limit of steps a day (300 to start); without a key, offline, or past the limit, the local AI carries on and the log says why.
- ✨ **Any feature, any time.** An agent that needs the browser, the terminal (asking you first), the documents, Local Web or another ability in the middle of a task switches it on by itself.
- 💬 **Claude Code in the Chat.** Pick it in the Chat's list: it writes code and works on your PC with your Claude key, after a short guide to Agent HQ (on by default, you can read it or switch it off). Modes: everything, edits only, ask first, or plan. It can use Agent HQ's Chrome and give the team tasks too.
- 📎 **Files with a task or a chat message.** Drop, paste or pick them; sub-tasks and follow-ups get them too, and models that see read the pictures.
- 🛰️ **A server for your other devices** (🛰️ Server in the rail): people with their own sign-in, roles and a second step; API keys with limits; HTTPS with its own certificate; an OpenAI- and Ollama-style model API; a security check-up with one-click fixes; invite links; alerts for heat, memory and disks; logs and an audit trail.
- ⚡ **Power from your other PCs.** Other computers join with a key and run agents' steps for this one: the fastest PC that has the model first, a speed test, Wake-on-LAN, lending hours. A PC that goes away hands its work back.
- ⌨️ **The `agent` command**, like `ollama`: `agent run`, `pull`, `list`, `ps`, `create`, `search`, `sizes`… plus `task`, `login` to another computer's Agent HQ, `pool`, `server`, `user` and `key`. **Any model**: an Ollama name, a Hugging Face repo or link, a .gguf link or a .gguf file on your PC, with the sizes that fit your memory.
- 🧠 **One model in memory at a time**, so a big model isn't pushed out mid-task; Agent HQ can take over an Ollama started elsewhere to apply its settings, and measures flash attention and the batch size for your PC.
- 🌱 **Our own AI grows up**: a tutor (Brain 1 or the local AI) teaches it while the team is idle; after 10 million tokens it becomes Brain 3 and answers like any local AI. Versions, export and import.
- 🎨 **Every look sets the shape**: the panel's width, the text size, buttons and frames change with each of the eight looks.
- 🐞 Fixed: the team's library tools had stopped working; restoring a backup without keys no longer removes Brain 1's keys; a self-made HTTPS certificate could fail to load about once in 256 starts.

### New in 0.13

- 🪟 **One window: the Agent HQ console.** *Start Agent HQ* opens one window that stays open (Agent HQ and the Ollama it starts still have no windows of their own). Type there to talk to the local AI: the reply streams in, its thinking shows on one line, and a command it wants to run asks first. `/task nova …` gives an agent a task, and finished tasks show up there. `/help` lists the rest.
- ⏻ **Closing the window stops Agent HQ**, and the Ollama it started, so nothing keeps running unseen. `/background` keeps it running without the window (as Start with Windows does).
- 📦 **Every file arrives.** The package went from about 1,430 files to about 140: its libraries are bundled into one file each, with short paths, so Windows' *Extract All* no longer leaves files out (such as `api.js`). Every start checks the package's list of files; if one is missing, it says which, and what to do. Opened inside the .zip without extracting, *Start Agent HQ* says so.
- 🗑️ **Removing it**: `/uninstall` in the window stops everything and turns off Start with Windows, and then the folder can be deleted. Ollama no longer works inside Agent HQ's folder, so it can't keep the folder from being deleted.
- 🩺 *Check the local AI* runs its check, then stays open as the console.

From 0.12 or 0.13: close Agent HQ (close its window, or Settings › Stop Agent HQ), then extract the new version to the same place and replace the files; your data in `app/data` stays. From 1.x: the same, and your data moves into `app/data` by itself.

Everything the local AI reads and writes stays on your computer; what you give to Claude goes to Anthropic on your own key.
