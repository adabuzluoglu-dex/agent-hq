## Agent HQ 0.2.1: a headquarters you can walk into, a team that finds its own work, a video studio

| | Download | Then |
|---|---|---|
| 🪟 Windows 10 / 11 | **AgentHQ-Windows-x64.zip** | Right-click › *Extract All*, double-click **Start Agent HQ** |
| 🍎 macOS, Apple Silicon | **AgentHQ-macOS-arm64.zip** | Install [Ollama](https://ollama.com/download), unzip, double-click **Start Agent HQ.command** |
| 🍎 macOS, Intel | **AgentHQ-macOS-x64.zip** | the same |
| 🐧 Linux, x64 | **AgentHQ-Linux-x64.tar.gz** | Install [Ollama](https://ollama.com/download/linux), `tar xzf`, then `./agent-hq` |
| 🐧 Linux, ARM | **AgentHQ-Linux-arm64.tar.gz** | the same |

Each package includes Node.js. On Windows the first start installs Ollama too, and on every system Agent HQ downloads the model that suits the computer and loads it.

### New in 0.2.1

(0.2.1 comes after 0.14: it is the newest version, although the number looks smaller.)

- 🏙️ **A headquarters that looks real, and that you can use.** The 3D view is new from the ground up: real people, photographed oak, marble, wool and leather, real furniture, lamps that light the room they stand in, floors that reflect, and a smooth picture. Outside is a city block with trees, a few cars and a sky that follows your clock and time zone.
  - **Click anything.** 143 things in the building have a card with what they're for: the telescope asks Nova for research, the easel Pixel for a design, the shelves open the team library, the gold the Money engine. Lamps, the fire, the coffee bar and the chess board work too.
  - **Click a person** to give them a task on the spot, answer their question, or send them to a room, on a coffee break or to rest.
  - 🚶 **Walk about yourself**, with W A S D and the mouse, or with your thumbs on a phone. Doors open, lights come on, and people say hello.
  - 👤 **A character studio** for the ten agents: faces, hair, glasses, clothes and proportions.
  - The 2.5D hall and its eight looks are as they were, for PCs without a graphics card.
- 🤖 **The autonomous team** (Money › Autonomous). Answer 21 questions, look over the brief that Claude or Gemini writes from them, and set every permission in one card: which AI and how many steps a day, Chrome off, read or act, posting, messages, commands, and spending up to a monthly limit. Then the agents look for ideas, start ventures, work on them around the clock and remember what they learned. Whatever isn't allowed is skipped and becomes a request you can allow with one click. It costs money on your own Claude or Gemini key, and nobody can promise it will earn any.
- 🎬 **A video studio** for Instagram, TikTok and YouTube Shorts: a script, pictures, a voice, words on the screen and music become a 1080 × 1920 video. You approve it, an agent posts it in Chrome on the account you signed in to, and the next scripts learn from what did best. Each channel can have a topic list and an autopilot.
- 💰 **Money engine 2.0**: an overview with what's waiting for you, and for each job its own switch, AI, schedule and notes.
- ✦ **Gemini**, next to Claude and the local AI, everywhere you choose who does the work. It makes pictures, voices and short clips too, with your own key.
- ✳️ **Claude and Gemini for everything**: in the Chat with all its tools, in research and missions, or as the whole team's default with one click. **Rescue** hands a task the local AI couldn't do to one of them, once.
- 🧠 **Brain 1 in the Chat**: ask what's going on and it reads the whole headquarters and reports. It can act too, asking you before each step, and send a report every morning. You choose how hard it thinks, from low to max.
- 🖼️ **Pictures in the Chat**, made by the image AI on your PC, or by Gemini.
- 👥 **The Chat gives the team tasks**, and the `agent` command does more: `agent task … --claude`, `--gemini`, `--browser` and `--file`, `agent chrome`, `agent accounts`, `agent run claude`.
- 🐞 Fixed: the Accounts page got no live updates; on a phone the Chat's model list was squeezed to a sliver; a tool that takes a list was always refused; the live bar stayed in the old language after a switch; `agent user uninvite` and `agent key revoke` by ID sometimes said “Not found”; the `agent` command gave up when a connection broke once.

**Good to know:** the packages are bigger, because the 3D people and furniture come with them and nothing is downloaded later. Posting was tested on pretend sites, not on the real Instagram, TikTok or YouTube, whose pages change often: watch the first post on each account. If the 3D view isn't smooth, choose *Balanced* or *Fast* under Settings › Graphics; Auto steps down by itself.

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

From 0.12, 0.13 or 0.14: close Agent HQ (close its window, or Settings › Stop Agent HQ), then extract the new version to the same place and replace the files; your data in `app/data` stays. From 1.x: the same, and your data moves into `app/data` by itself.

Everything the local AI reads and writes stays on your computer; what you give to Claude goes to Anthropic, and what you give to Gemini to Google, on your own key.
