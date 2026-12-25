## Agent HQ 0.2.4: a program of its own, on Windows, macOS and Linux

**The program**: Agent HQ in its own window, with an icon by the clock.

| | Download | Then |
|---|---|---|
| 🪟 Windows 10 / 11 | **AgentHQ-Setup-x64.exe** | Double-click, *Install* |
| 🍎 macOS 13 or newer, Apple Silicon | **AgentHQ-macOS-arm64.dmg** | Open, drag Agent HQ into *Applications* |
| 🍎 macOS 13 or newer, Intel | **AgentHQ-macOS-x64.dmg** | the same |
| 🐧 Linux, x64 | **AgentHQ-Linux-x86_64.AppImage** | Make it executable (`chmod +x`), double-click |
| 🐧 Linux, ARM | **AgentHQ-Linux-aarch64.AppImage** | the same |

**The package**, as before: a folder that opens in your browser and needs no installing. Also for servers.

| | Download | Then |
|---|---|---|
| 🪟 Windows | **AgentHQ-Windows-x64.zip** | Right-click › *Extract All*, double-click **Start Agent HQ** |
| 🍎 macOS | **AgentHQ-macOS-arm64.zip** (Apple Silicon), **AgentHQ-macOS-x64.zip** (Intel) | Unzip, double-click **Start Agent HQ.command** |
| 🐧 Linux | **AgentHQ-Linux-x64.tar.gz**, **AgentHQ-Linux-arm64.tar.gz** | `tar xzf`, then `./agent-hq` |

On macOS and Linux, install [Ollama](https://ollama.com/download) first; on Windows, Agent HQ installs it. Then it downloads the model that suits the computer.

**The first time, your system will warn you**, because the programs aren't signed with a bought certificate:

- **Windows** ("Windows protected your PC"): *More info › Run anyway*. If *Smart App Control* blocks it, there is no such button: use the .zip.
- **macOS**: open it once, then *System Settings › Privacy & Security › Open Anyway*.

### New in 0.2.4

- 🪟 **Agent HQ as a program**: a setup wizard on Windows, an app on macOS, one file on Linux. Closing the window leaves the agents at work. It can start with the computer, and a new version keeps your data.
- 📦 **Your data comes along.** If you used Agent HQ from its unzipped folder, the program finds it at its first start and offers to bring your agents, tasks, chats and settings over. The old folder stays as it is.
- 🔶 **One logo everywhere**: the gold diamond with its turquoise crystal.
- 🐞 Fixed: files sent at the same moment could change order; at night, people in lit rooms turned dark when seen from far away; a thing's name stuck out from under its open card in 3D; the words on the "Agent HQ has stopped" screen could be unreadable; Claude Code was pointed at the short README instead of the full guide when run from source.

Not in the program's window: the voice command. It needs the speech service of Edge or Chrome, so its button opens Agent HQ in your browser.

### New in 0.2.3

- 🏦 **Revolut and Revolut Business** on the Accounts page. Like the other money sites, they're off for the team until you switch them on. Not tried with a real Revolut account yet.
- 🛡️ **A bank's page always asks first**: every button, Enter, sent field and upload there, whatever the browser's setting is. The autonomous team can only read it.
- 🤝 **Ready for contributors**: a short README, a [contributing guide](https://github.com/adabuzluoglu-dex/agent-hq/blob/main/CONTRIBUTING.md), a code of conduct, a [security policy](https://github.com/adabuzluoglu-dex/agent-hq/blob/main/SECURITY.md), a [changelog](https://github.com/adabuzluoglu-dex/agent-hq/blob/main/CHANGELOG.md), an `.env.example`, and issue and pull request templates. The long README is now the [guide](https://github.com/adabuzluoglu-dex/agent-hq/blob/main/docs/guide.md).

### New in 0.2.2

- 🧊 **The rail in 3D.** With 3D graphics, each of the 21 places on the left is a small 3D thing (a globe for Local Web, gold coins for the Money engine, a cup for the trophies…) that turns when you point at it or open it.
- ✨ **Choosing a look in 3D.** Each of the eight looks is a small 3D world on its card: a torch-lit dungeon, a floating island, a castle of blocks, a space station, a sketchbook, a toon town, a hologram and a neon city in the rain. The 3D building itself stays as it is; a look changes the screens and the 2.5D hall.
- With the 2.5D hall, both stay as they were.
- 🔢 `npm run lines` counts the lines of code, for those who run it from source.

### New in 0.2.1

(The 0.2 versions come after 0.14, although their numbers look smaller.)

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

**Updating the package** from 0.12, 0.13, 0.14 or an earlier 0.2: close Agent HQ (close its window, or Settings › Stop Agent HQ), then extract the new version to the same place and replace the files; your data in `app/data` stays. From 1.x: the same, and your data moves into `app/data` by itself.

Everything the local AI reads and writes stays on your computer; what you give to Claude goes to Anthropic, and what you give to Gemini to Google, on your own key.
