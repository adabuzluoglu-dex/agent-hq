<img src="../public/icons/logo.svg" width="96" alt="">

# Agent HQ: the guide

*Every feature, setting and folder. New here? Start with the [project page](https://github.com/adabuzluoglu-dex/agent-hq#readme).*

**[Website](https://adabuzluoglu-dex.github.io/agent-hq/) · [Download](https://github.com/adabuzluoglu-dex/agent-hq/releases/latest) · English and Türkçe · Windows, macOS, Linux**

![The Agent HQ headquarters in 3D on a winter afternoon: glass offices round a lobby, a café and a server room, the agents at their desks with their tasks above them, and the team list on the right.](images/hq3d.jpg)

**A local AI host and manager, with a guild hall to watch it work.** Agent HQ runs AI models on your own PC (with [Ollama](https://ollama.com), or LM Studio, llama.cpp, Jan…), keeps them running, and puts **10 AI agents** to work on your tasks around the clock: research, writing, plans, products to sell, code. There's no API key, nothing to pay per task, and what the agents read and write never leaves your PC (only their web searches go out, and **Offline mode** stops those too). With **bunker mode** they keep working when the internet is gone, from an offline library of Wikipedia, medical and survival guides on a drive of yours (see [🛡️ Bunker mode](#️-bunker-mode-ready-for-the-internet-going-away)). If you want, you can give Agent HQ a second brain on Claude or Gemini whose only job is to check the local AI's work and make the local AI better (see [🧠 Two brains](#-two-brains-brain-1-checks-and-coaches-the-local-ai)); it never does your tasks.

It's also a **realistic 3D headquarters** where the agents live and work: a glass pavilion on its own city block, with daylight that follows your clock, real people at their desks, and everything in it there to be used: click any thing or person, or walk about yourself (see [🏙️ The 3D headquarters](#️-the-3d-headquarters)). On a PC without a graphics card it is the 2.5D isometric dungeon guild hall instead. Each agent has a stone chamber of their own, with a bed, a desk, a bookshelf, a chest and their banner. Around the chambers lie the **Great Hall** with its long feast table and fireplace, the **Tavern**, the **War Room** with its map table, the **Arcane Vault** with the **AI core** (a great crystal that shows how the AI on your PC is doing), the **Treasury**, the **Library** and the **Forge**. The hall floats over a starry night sky; torches flicker and day and night follow your clock.

When agents are idle they wander: they warm up by the fire, have an ale in the tavern, read in the library, or go to bed at night. When you give them a task they walk to their desk, a stream of light runs from the AI core to them, and a label shows what they're doing (🔎 searching, 🌐 reading a page, 📝 writing…). They study in the library while using the team library, hammer at the forge while running your apps, gather in the War Room while waiting for teammates, and stand at the quest board with a ❗ when they need your answer.

| Agent | Class | Role | | Agent | Class | Role |
|---|---|---|---|---|---|---|
| 🔭 Nova | Archmage | Researcher | | 🧭 Sage | Paladin | Strategist & team lead |
| 📈 Atlas | Alchemist | Market analyst | | 🎨 Pixel | Illusionist | Designer |
| ✍️ Quill | Bard | Writer | | 💰 Ledger | Merchant | Finance |
| 💻 Byte | Artificer | Engineer | | 📰 Scout | Ranger | News scout |
| 📣 Echo | Herald | Marketer | | 🗂️ Hermes | Courier | Personal assistant |

## Character studio

In **Team**, choose **Create character**, select a role, give the character a name and choose **Save**. Each of the ten roles keeps up to twelve named designs. Select a saved name and save again to put that character back in the office. Jobs, model settings and permissions stay with the role.

Open an agent and choose **Edit character** to change their face, hair, glasses, clothes and proportions in the side panel. Drag the preview to turn it and switch between face and full body. On a phone the controls use the existing bottom sheet. The 3D office and preview use the same local model. Without WebGL, the studio shows a simplified portrait.

In 3D, **Desk view** zooms in on the workstation. The Claude Code terminal artwork reflects the agent's activity without displaying private task contents, launching a shell or changing which service runs the work. Use the map's recenter button to return to the whole building.

## 🧭 Getting around

The screen is a command centre laid over the guild hall:

- **The rail on the left** has a labelled button for every place: 🏠 **Team**, 💬 **Chat**, 🌐 **Local Web**, 📡 **Live**, 📬 **Results**, 📜 **Quests**, 🧩 **Missions**, 🔬 **Research**, 💰 **Money**, 🎓 **Training**, 📈 **AI usage**, 📚 **Library**, 📊 **Records**, 🏆 **Trophies**, 🛡️ **Bunker**, 🔌 **Connect**, ⚡ **Upgrade** and ⌨️ **Terminal**. Counters show new results, agents at work and tasks in progress. On a phone or a portrait iPad the rail runs across the top.
- **With 3D graphics the rail is 3D too:** each place is a small real thing (a globe for Local Web, gold coins for the Money engine, a cup for the trophies…) that turns when you point at it or open it. With the 2.5D hall the rail keeps its line icons.
- **The panel on the right** holds whatever is open; on phones and iPads it's a sheet you pull up or down.
- **The live feed** along the bottom shows the team's newest step as it happens (a search, a page read, a file saved, a finished result); open it for the last 40 steps, and tap a step to open its task.
- **Above every working agent on the map** a label says what it is doing right now ("🔎 etsy planner trends 2026", "📝 writing…"), with a thin bar for the steps it has used. 💬 in the map controls turns the labels off.
- **The map controls** (above the minimap): follow an agent, zoom, the whole map, the activity labels, the minimap, sound, iPad and help.

### 🎨 Looks

When Agent HQ first opens, you pick its look; **Settings** › *Look* (or `V`) changes it any time. Each look draws the guild hall as a **different kind of game**, with its own art style, its own world around the hall, its own effects and characters, and dresses every screen to match.

| | Look | Kind of game | What you see |
|---|---|---|---|
| 🏰 | **Classic Dungeon** | fantasy RPG | torch-lit stone halls under a starry night (dark glass or light, as your system is set) |
| 🏡 | **Cozy Island** | life sim | the hall on a sunny **floating island** of grass, clouds drifting by, sparkles in the air, soft pastels and **cute characters**: round little agents with big heads, big shiny eyes and rosy cheeks |
| 👾 | **Retro Pixel** | 8-bit arcade | real **pixel art**: the hall drawn small and blown up in chunky pixels, every colour from an old console's palette, under a striped pixel sunset; pixel lettering |
| 🚀 | **Space Station** | sci-fi | steel and blue lights among the stars, a ringed planet, shooting stars; the crew in **glass space helmets**; screen lines |
| ✏️ | **Sketchbook** | hand-drawn | a notebook page with ruled lines and doodles; every line drawn by hand (a little bent), dark parts **shaded in pencil**; handwriting |
| 🎨 | **Cartoon Town** | toon | **thick black outlines**, bold flat colours in a few bands of light and shade, a sunny sky with a cartoon sun, the hall on a grassy island; cute characters |
| 💠 | **Hologram** | strategy screen | the hall as a **see-through projection**: glowing cyan edges over a grid that runs to the horizon, bits of light rising, a scan line passing |
| 🌃 | **Neon City** | cyberpunk | **rain** and neon over a city skyline at night, blinking antennas, flying cars; agents with **glowing visors** |

With 3D graphics the picker shows each look as a small 3D world that turns when you point at it (the 3D building itself stays as it is; a look changes the screens and the 2.5D hall). With the 2.5D hall it shows each one drawn in its own style with your agents; a click tries it on the whole app behind the window. Retro Pixel is the lightest on the PC (it draws a smaller picture).

A look changes the interface's **shape and sizes** too, not only its colours: how wide the panel and the rail are, how big the text and buttons are, how corners, borders and headings are drawn, and what decorates every frame. Cozy Island is roomy with round pill buttons and a stitched seam; Retro Pixel square with stepped pixel borders and chunky buttons; Space Station compact with corner brackets and instrument-style headings; Sketchbook large handwriting with hand-drawn edges and a red margin line; Cartoon Town big, with ink-outlined buttons that press in; Hologram thin glowing lines and scan lines; Neon City cut corners and a neon line. When you change the look, the panel and the rail slide to their new sizes and the map makes room.

### 🏙️ The 3D headquarters

With **Graphics: High** (the default on a PC with a graphics card) the agents work in a realistic 3D building drawn with WebGL ([three.js](https://threejs.org), included): a modern glass pavilion on its own city block, cut away at hip height on the camera's sides so you see into every room. It is the same floor plan as the 2.5D hall, and everything in it works the same way:

| In the 2.5D hall | In the 3D headquarters |
|---|---|
| an agent's stone chamber (bed, desk, chest, banner) | its private office behind glass: oak floor, a rug in its colour, a daybed, a desk with **two screens that show its work** while it works, its own tools (the analyst's curved screen, the engineer's server rack, the designer's easel…) |
| Great Hall, quest board | the **lobby** with a fireplace, sofa and long table; the **task board** screen lists who waits for your answer |
| Tavern | the **café**: coffee bar, espresso machine, fridges, tables |
| War Room | the **meeting room**: conference table, wall screen |
| Arcane Vault, the AI core | the **server room**: racks around the **AI core**, a glowing sphere in a glass column (blue when the local AI is ready, amber while it starts, red when it's down, grey without a model) |
| Treasury | the **treasury**: gold bars in a glass case, fewer as the day's budget goes |
| Forge | the **maker lab**: an industrial 3D printer, a robot arm, benches |
| Library | the **library**: tall shelves, a reading desk, a hologram |

The agents are real people: faces, skin, hair and clothes made from photographs and body scans, each their own person (and yours to change, see the character studio). They look around, blink, talk with their hands; they walk the halls, sit and type at their desks while they work, chat on the sofa, rest on their daybed at night, and jump for joy when a task is done. Above each one floats its name tag with its level, what it is doing right now (and how far), what it says, ❗ when it needs you and 📜 for results you haven't seen. Glass doors slide open as someone comes.

**Outside:** an entrance plaza with a steel sculpture under the canopy, two long reflecting pools, lawns with clipped hedges and rows of trees that sway a little in the wind, garden lights; sidewalks with street trees and lamps, streets with lanes and crossings, traffic lights at the four corners, and **a few cars** that drive by, stop at red and go at green (never many). Across the streets stand low-rise neighbours with shops and garden courts, a park to the east, and farther off the city's skyline. The neighbours are kept low enough that they never stand between the camera and the floor.

**Day and night follow your real clock.** The sun stands where it really stands now: its height and direction are worked out from the PC's date and time at a place guessed from its time zone (the time zone's main city; nothing is asked for or sent), so it rises and sets at the right local time with the season's day length. The sky goes from midday blue through sunset to a starry night with slow clouds, and the reflections follow it. In the evening the street lamps, the city's windows (more lit at 8 p.m. than at 3 a.m.), the cars' headlights, the garden lights and the pools' underwater lights come on, and off again in the morning. Inside, each room's light switches by itself: an office's lamps are on while its agent is in it and awake, dim to a night light while it sleeps and go off when it leaves; the meeting room and the library light up when someone is there; the corridors and the lobby stay lit, dimmer after midnight.

**Real materials, real light.** The oak, marble, terrazzo, wool, leather, brick and grass are photographed surfaces with their own relief and polish, and the armchairs, lamps, plants, vases, the chess set and the croissants on the bar are real pieces, scanned or modelled in detail (all CC0, from Poly Haven and ambientCG; the people from MakeHuman). They come with Agent HQ, so nothing is downloaded and it works offline. Every lamp, screen and fire lights the room round it and the faces near it; polished floors mirror the room; the sun's shadows are sharp where a thing touches the floor and softer farther away; behind the neighbours' windows there are rooms. The camera works like a real one: it joins many frames into one smooth picture (no jagged edges, no shimmering leaves), its exposure follows the light as an eye does, bright things glow a little, and the picture is developed like film.

It's also built to run well: the furniture is merged into a few meshes per material, repeated pieces, the city's buildings, trees, lamps and cars are instances (simpler ones when they're far), each person is one skinned mesh with lighter versions for a distance, small things cast no shadow, and the shadows are drawn finer only near what you look at.

**Everything can be used.** Point at anything in the building and it gets a soft outline and its name; click it and a card opens right there with what it's for:

- **Give work where it belongs.** Every office has a tool of its agent's craft: the telescope asks Nova for research, the market screen Atlas for an analysis, the writing stand Quill for a text, the rack Byte for code, the easel Pixel for a design, the globe Scout for news… Say what you need in the card's box and send it; the task is put the way that work needs (sources, a table, the complete code). You can hand it to someone else with a click on their face.
- **Agent HQ's places stand where they make sense:** the library's shelves open the team library and the knowledge packs, the task board your tasks and whoever waits for your answer, the AI core the local AI, the gold the Money engine, the racks the server and the AI usage, the laser cutter the video studio, the robot arm the autonomous team, the parcels in the corridor the finished work, the sculptures your trophies.
- **The rest is the house:** switch a room's lamps or the fire, water a plant, spin a globe, wave at the robot arm, hang another painting, make a coffee (whoever is free comes for a cup), call everyone who's free to the meeting table, invite two of them to the chess board. The recycling bin clears finished tasks (tap twice).

**Click a person** to give them a task on the spot, answer their question, send them somewhere (a room, or any place you point at), on a coffee break or to rest, follow them or change how they look. Someone at work stays at work.

**Walk about yourself:** the walking figure (🚶) by the map takes you down into the building. The roof closes, and you're there: W A S D or the arrow keys walk, the mouse looks, Shift hurries, E uses what's straight ahead (on a phone or tablet: a pad for your thumb, a finger to look, a tap to use). You bump into the furniture, doors slide open, the lights come on in the room you enter, people look up when you come close and turn to you when you talk to them. Esc goes back up.

**From above:** drag to move, right-drag (or two fingers) to turn, scroll or pinch to zoom, double-click to look closer; the 🎯 ＋ − buttons, the keyboard and the minimap work as before. *Follow* keeps the camera on an agent.

**Switching to 3D** is smooth: the 2.5D hall stays on screen while the 3D building is put together a step at a time (a note on the map says how far it is), its shaders are compiled in the background, and it fades in once it's whole. Choosing another setting meanwhile stops it; choosing 3D again starts it again. If the browser takes the graphics card away (a driver update, the PC waking from sleep, too many 3D pages open), the 2.5D hall shows for a moment and the 3D view comes back by itself; the third time in a minute, the 2.5D hall stays.

**3D detail** (under High in Settings › Graphics): **Full** (every effect at the screen's sharpness, floors that reflect), **Balanced** (no reflections in the floors, a little less sharp, smaller shadow maps redrawn every other frame), **Fast** (no glow, clouds or soft corner shadows, one pixel per pixel, edges still smoothed) or **Auto**, which starts at Full and steps down while the frames are slow; if even Fast is slow, Auto graphics switches to the 2.5D hall. A browser without WebGL 2 gets the 2.5D hall, and the picker says why.

### 🖼️ Graphics: smooth without a graphics card

**Settings** › *Graphics on this device* sets how the headquarters is drawn in this browser. It changes at once (no Save) and shows a card for each choice: what it draws, which one is **recommended** for this device, which one is **in use** (and how far the 3D view is while it loads, or why it can't run here), this device's graphics card and the frames a second right now.

| | What you get | Where it helps |
|---|---|---|
| **Auto** (the default) | High (3D), or the 2.5D hall when this browser draws without a graphics card, can't draw 3D, or the map can't keep 25 frames a second (judged a few seconds after each change, and the 3D view only once it's built and has turned its effects down) | everywhere |
| **High** | the realistic 3D headquarters | a PC with a graphics card |
| **Medium** | the 2.5D hall, with everything, as smooth as the screen | a PC with a weak graphics card |
| **Low** | the 2.5D hall at 12 frames a second, one pixel per pixel, without the coloured glow, sparks, rain and the blur behind the panels | a server, a virtual machine or remote desktop, an old laptop |
| **Off** | no map at all: the panels take its place, the live feed runs along the bottom | the lightest; the agents work the same |

The looks (🎨) change the 2.5D hall and the colours, shape and sizes of the panels; the 3D headquarters keeps its own look.

Without a graphics card the browser draws everything with the processor. On such a machine, with six agents at work, the 2.5D hall at Medium kept almost two processor cores busy and still managed only about 19 frames a second. Low used about a quarter of that, and Off about a sixteenth. When even Low is slow, Auto offers to turn the map off. The choice (and the 3D detail) is kept per device, so a phone can show the map while the server's own screen doesn't; `?graphics=off` (or `3d`, `high`, `low`, `auto`) in the address sets it too (`high` is Medium). Choosing Auto again looks at the device afresh.

## 📡 See what they're doing, and what they did

- **📡 Live** (`W`): every agent at work with what it's doing, the step it's on out of its limit, how fast its AI writes (tokens a second), which AI it uses and for how long; below, every step of the team, newest first, for everyone or one agent.
- **Each agent's card** on the team view shows the same while it works: its activity and a progress bar of its steps.
- **A task** shows how it ran: steps, tokens read and written, writing speed, time and the model that ran it, the **sources** it used (every web page, one click to open), and its steps as a **timeline** with an icon for each (🔎 searched, 🌐 read a page, 💾 saved a file, 📚 wrote to the library, 📨 handed a part to a teammate, ✅ finished…).
- **📓 Journal** (an agent's Journal tab): what the agent did over the last week, day by day: its results, searches, pages read and files saved, then every step with the task it belonged to.

## Quick start

### Download

| | Download | Then |
|---|---|---|
| 🪟 **Windows** 10 / 11 | [AgentHQ-Windows-x64.zip](https://github.com/adabuzluoglu-dex/agent-hq/releases/latest/download/AgentHQ-Windows-x64.zip) | Right-click › **Extract All**, then double-click **Start Agent HQ** |
| 🍎 **macOS**, Apple Silicon (M1–M4) | [AgentHQ-macOS-arm64.zip](https://github.com/adabuzluoglu-dex/agent-hq/releases/latest/download/AgentHQ-macOS-arm64.zip) | Install [Ollama](https://ollama.com/download), unzip, double-click **Start Agent HQ.command** |
| 🍎 **macOS**, Intel | [AgentHQ-macOS-x64.zip](https://github.com/adabuzluoglu-dex/agent-hq/releases/latest/download/AgentHQ-macOS-x64.zip) | the same |
| 🐧 **Linux**, x64 | [AgentHQ-Linux-x64.tar.gz](https://github.com/adabuzluoglu-dex/agent-hq/releases/latest/download/AgentHQ-Linux-x64.tar.gz) | Install [Ollama](https://ollama.com/download/linux), `tar xzf` it, then `./agent-hq` |
| 🐧 **Linux**, ARM (Raspberry Pi 5, ARM servers) | [AgentHQ-Linux-arm64.tar.gz](https://github.com/adabuzluoglu-dex/agent-hq/releases/latest/download/AgentHQ-Linux-arm64.tar.gz) | the same |

Every package includes Node.js, so nothing else is needed. All of them are on the [Releases](https://github.com/adabuzluoglu-dex/agent-hq/releases) page too.

### The program: Windows, macOS, Linux

Agent HQ as a program has a window of its own instead of a browser tab. Everything else is the same as in the packages above.

| | Download | Then |
|---|---|---|
| 🪟 **Windows** 10 / 11 | [AgentHQ-Setup-x64.exe](https://github.com/adabuzluoglu-dex/agent-hq/releases/latest/download/AgentHQ-Setup-x64.exe) | Double-click, *Install*. The wizard speaks English or Turkish and needs no administrator password |
| 🍎 **macOS** 13 or newer | [Apple Silicon](https://github.com/adabuzluoglu-dex/agent-hq/releases/latest/download/AgentHQ-macOS-arm64.dmg) · [Intel](https://github.com/adabuzluoglu-dex/agent-hq/releases/latest/download/AgentHQ-macOS-x64.dmg) | Open it and drag Agent HQ into *Applications* |
| 🐧 **Linux** | [x64](https://github.com/adabuzluoglu-dex/agent-hq/releases/latest/download/AgentHQ-Linux-x86_64.AppImage) · [ARM](https://github.com/adabuzluoglu-dex/agent-hq/releases/latest/download/AgentHQ-Linux-aarch64.AppImage) | `chmod +x` it (or *Properties › Executable*) and double-click. It puts itself in your menu |

**Your system warns you the first time**, because the programs aren't signed with a bought certificate:

- **Windows** ("Windows protected your PC"): **More info › Run anyway**. *Smart App Control*, on some new PCs, has no such button: use the .zip there.
- **macOS** says it can't check the app: close that, open **System Settings › Privacy & Security** and click **Open Anyway**.

- **Closing the window doesn't stop the agents.** The gold diamond by the clock (macOS: in the menu bar) opens the window again, opens Agent HQ in the browser, starts it with the computer, opens the data folder, or quits. Some Linux desktops don't show such icons: open Agent HQ again for the window, and quit with Settings › *Stop Agent HQ*.
- **Your earlier Agent HQ.** If you used one from its unzipped folder, the first start finds it and offers to bring its agents, tasks, chats and settings over. The old folder stays as it is. (macOS asks whether Agent HQ may look into your Desktop and Downloads: that's what for.)
- **Your data** is in `%LOCALAPPDATA%\Agent HQ\data` (macOS: `~/Library/Application Support/Agent HQ/data`, Linux: `~/.local/share/agent-hq/data`). A new version is installed over the old one and leaves the data alone, and so does removing the program. Delete that folder yourself if you no longer need it.
- **By voice:** the voice command (`J`) needs the speech service of Edge or Chrome: open Agent HQ in the browser for it. In this window your system's own dictation types what you say (Windows: **Windows + H**).
- **The `agent` command** comes along: `"%LOCALAPPDATA%\Programs\Agent HQ\agent.cmd" install` on Windows, `"/Applications/Agent HQ.app/Contents/Resources/hq/agent" install` on macOS, `./AgentHQ-Linux-x86_64.AppImage agent install` on Linux puts it on your PATH.

### What's in the folder

```
AgentHQ/
  Start Agent HQ          starts it, opens it in your browser, and stays open as its console
  Check the local AI      checks the local AI from end to end and fixes what it can
  READ ME.txt             the same, in a few lines
  agent                   the command line: agent run, agent pull… (see below)
  app/                    the program, Node.js, and your data (app/data)
```

On macOS the two launchers end in `.command`; on Linux there's one script for everything: `./agent-hq` (start, with its console), `./agent-hq start` (in the background), `./agent-hq stop`, `./agent-hq status`, `./agent-hq check`, `./agent-hq uninstall`.

**One window: the Agent HQ console.** *Start Agent HQ* opens one window that stays open (Agent HQ itself, and the Ollama it starts, run without windows of their own). Type there to talk to the local AI, as in 💬 Chat: the reply streams in, the model's thinking shows on one line, and a command it wants to run in the terminal asks first (`y` once, `a` always in this chat, `n` no). Finished tasks show up there too.

```
/task <agent> <what>   give an agent a task, e.g. /task nova find the best planners (--claude or --local: who does it; --browser: in your Chrome)
/agents                what every agent is doing        /status   Agent HQ and the local AI
/new                   a new chat                       /open     open it in the browser
/check                 check the local AI               /log      the last lines of its log
/background            keep it running without this window, and close it
/stop                  stop Agent HQ                    /uninstall   stop everything, to delete the folder
```

**Closing the window stops Agent HQ** (and an Ollama it started, which frees the memory), so nothing keeps running unseen. To keep it running without the window, type `/background` (or turn on 🔌 Connections › Start with Windows); then ⚙️ **Settings › Stop Agent HQ** (or `./agent-hq stop`) stops it. If it can't start (another program on its port, say), it says why, in the window and in the browser. What it writes goes to `app/data/agent-hq.log`.

**Removing it:** type `/uninstall` in its window (or `./agent-hq uninstall`): it stops everything and turns off Start with Windows. Then the folder can be deleted. Ollama and its models stay; uninstall Ollama like any other program if you no longer need it.

**Phones and iPads**, **starting with Windows** and the **Improve** round are in the app itself: the 📱 button, 🔌 Connections › Start with Windows, and 🎓 Training.

**A new version:** close Agent HQ, extract the new one to the same place and replace the files; your data in `app/data` stays (the data of a 1.x package, next to the launchers, moves into `app/data` by itself).

### Windows: everything is set up the first time

**Everything it needs is set up by itself the first time.** Agent HQ installs Ollama (with winget, Windows' own app installer, or else with Ollama's own installer, which it downloads from ollama.com, checks it's signed by Ollama and runs quietly; no administrator needed), starts it, downloads the model that suits your PC and loads it. The setup window shows each step and the download's progress; you can close it meanwhile. From then on the local AI starts whenever Agent HQ starts. Only if neither way works does the setup show a **Download Ollama** button: run that installer, and the setup carries on by itself. (Pick another model in the setup window, or in 🖥️ **Local AI** later; `autoSetup: false` in `app/data/config.json` stops the first-start setup.)

If Windows shows "Windows protected your PC", click **More info › Run anyway**: the app isn't from the Microsoft Store.

**Extract it first** (right-click › **Extract All**): started from inside the opened .zip, *Start Agent HQ* says so. Every start checks that all of the package's files are there (they're listed in `app/files.txt`); if some are missing, it names them and says what to do: extract the .zip again into a short folder (your Desktop, or `C:\AgentHQ`). The package is small for that: its few libraries are bundled into one file each, about 140 files in all.

If Windows says *Access to the Compressed (zipped) Folder is denied*, or files are missing after you extract it, your antivirus blocked the package. Every Windows package is scanned with Microsoft Defender before it's published, so it's a false alarm: in **Windows Security › Virus & threat protection › Protection history**, open the blocked item and choose **Allow**, then download the zip again and extract it with **Extract All**.

### macOS and Linux

Install [Ollama](https://ollama.com/download) first (on Linux: `curl -fsSL https://ollama.com/install.sh | sh`). Agent HQ does the rest: it starts Ollama, downloads the model that suits the computer and loads it.

On a Mac, the first time, macOS may say it can't check **Start Agent HQ.command**: open **System Settings › Privacy & Security** and click **Open Anyway** (or right-click the file › Open). Its Terminal window is Agent HQ's console, as on Windows.

On a Linux server: `./agent-hq start --lan --no-open` opens it to the other devices on your network, with a private code in the link (`./agent-hq status` prints the address).

### Building the packages

`npm run build:all` builds them all in `dist/` (on any OS: the dependencies are plain JavaScript), or one at a time: `npm run build:installer` (the Windows program; it needs [NSIS](https://nsis.sourceforge.io)), `npm run build:program` (the program for the system you're on: the `.dmg` needs a Mac and `dmgbuild`, the AppImage Linux and `squashfs-tools`), `npm run build:windows`, `npm run build:mac`, `npm run build:linux`. Each dependency is bundled into one file (with esbuild, a development dependency), and the build checks that the bundles work before it packs them.

### PC requirements

The AI runs on your PC, so memory matters most: the more it has, or the more memory its graphics card has, the bigger and better the model it can run.

| | Minimum | Recommended |
|---|---|---|
| Operating system | Windows 10 (64-bit), macOS 12 or Linux | Windows 11 (64-bit) |
| Processor | 2 cores (Intel Core i3 / AMD Ryzen 3, 2015 or newer) | 4 cores or more |
| Memory | 8 GB | 16 GB or more |
| Graphics | Not needed: the processor can run the model | A graphics card with 8 GB+ memory: many times faster |
| Free disk space | 6 GB (Agent HQ, Ollama and a small model) | 20 GB or more, for bigger models |
| Screen | 1280 × 720 | 1920 × 1080 |
| Browser | Edge, Chrome or Firefox from 2023 or newer | Microsoft Edge |
| Internet | Only to download models and for web research | Broadband |

**Settings › PC requirements** and the **🖥️ Local AI** page check your PC (memory, graphics card, disk) and say which model fits.

**No graphics card (a server, a mini PC):** the processor runs the AI, many times slower than a graphics card, and the bigger the model the slower: a 27b model writes a word or two a second there. So on a PC without a graphics card that helps (none, or one with less than about 4 GB of memory of its own) the setup picks the small `qwen3:4b`, however much memory there is. With a graphics card it picks the strongest model that fits in the card's own memory. You can pick another in the setup window or 🖥️ **Local AI** any time. To keep the screen smooth too, see [Graphics](#️-graphics-smooth-without-a-graphics-card).

### Any OS, from source

Requires Node.js 20 or newer, and [Ollama](https://ollama.com/download) on macOS and Linux (Agent HQ installs it for you only on Windows). `npm start` runs it in this terminal; `node scripts/launch.js` runs it in the background, as the packages do.

```bash
npm install
npm start
```

Open **http://localhost:3000**. Agent HQ starts Ollama if it isn't running, and the setup window downloads and loads a model. Tasks you give before it's ready wait in the queue and start by themselves.

The command-line tools work against a running Agent HQ:

```bash
npm run doctor            # check the local AI from end to end (add -- --fix to fix what it can)
npm run improve           # the exam, the tuning, reviews and playbooks, now
```

## Play on your iPad

The agents and the AI run on your computer, so they can browse the web and work 24/7 even while the iPad is asleep. The iPad is the screen you play on.

1. On the computer, click **📱** (in the map controls) › **Open to this Wi-Fi**. Agent HQ starts again, open to the devices on your Wi-Fi (the first time, Windows may ask to allow it: choose *Private networks*), and remembers it. (From a terminal: `npm run ipad`, or `./agent-hq start --lan` on Linux.)
2. **📱** now shows a **QR code**. Point your iPad's **Camera** app at it and tap the link. The iPad must be on the same Wi-Fi as the computer. **Only this computer** in the same window closes it again.
3. In Safari on the iPad, tap **Share → Add to Home Screen**. **Agent HQ** now opens full screen from its own icon, like a normal app.

On iPad you drag with one finger to move around the office, pinch to zoom, and tap an agent (or their room) to give them a task. In portrait the panel becomes a sheet at the bottom; tap its handle to hide it and see more of the office.

The iPad link includes a private access code, created automatically and saved in `data/access-token`. Anyone on your Wi-Fi without the code can't control your team. Delete that file and restart to get a new code. This also signs out every device.

**Away from home?** Install [Tailscale](https://tailscale.com) (free) on the computer and the iPad, then open `http://<computer-name>:3000/?token=<code>` from anywhere.

## ⌨️ The `agent` command: Ollama's commands, for Agent HQ

Every package comes with an `agent` command that works like `ollama`: `agent run`, `agent pull`, `agent list`, `agent ps`… It talks to Agent HQ (and starts it in the background when it isn't running), so whatever it does shows in the app too, and it can do more than Ollama's: any model from Hugging Face, our own AI, the team.

```bash
agent run qwen3:8b                         # talk to a model (downloaded first when it isn't here)
agent run qwen3:8b "write a haiku" --verbose
echo "summarise this" | agent run qwen3:4b # piped text works too
agent run claude                           # Claude, through Agent HQ (your key); also gemini, claude:<model>
agent pull gpt-oss:120b                    # Ollama's library
agent pull hf.co/unsloth/Qwen3-4B-GGUF:Q4_K_M
agent pull https://huggingface.co/unsloth/Qwen3-4B-GGUF/blob/main/Qwen3-4B-Q4_K_M.gguf
agent pull ./my-model.gguf --name mine     # a .gguf file on this PC
agent search qwen3 coder                   # find models on Hugging Face
agent sizes unsloth/Qwen3-235B-A22B-GGUF   # its sizes, and which fit this PC's memory
agent list | ps | show | stop | rm | cp | create NAME -f Modelfile | use MODEL
agent own                                  # our own AI: how far it is, learn, read, ask, export…
agent run our-own-ai                       # talk to it once it's Brain 3
agent task nova "find the best planners" --wait
agent task hermes "sum up this invoice" --claude --browser --file invoice.pdf
agent chrome | chrome start | chrome stop   # 🧭 the Chrome the team uses, and its tabs
agent accounts                             # 🔑 the sites signed in there, the API keys
agent status | start | stop | serve | logs | doctor | setup
```

`agent run` without a prompt opens a chat like Ollama's: `>>>`, the model's thinking dimmed between *Thinking...* and *...done thinking.*, `"""` for several lines, `/set system …`, `/set think` and `/set nothink`, `/set verbose`, `/show info`, `/load MODEL`, `/clear`, `/bye`; Ctrl+C stops an answer. `--verbose` prints the same speed figures as `ollama run --verbose`. A download shows its progress bar, and Ctrl+C cancels it. `agent help` lists everything.

**Any model.** `agent pull` (and **⬇️ Get** on the Local AI page) takes a model's name in Ollama's library, a Hugging Face model (`hf.co/USER/REPO`, with `:Q4_K_M` or another size, or just its link: a link to one `.gguf` file picks that size), a link to a `.gguf` file anywhere on the web, or a `.gguf` file on this PC. Ollama downloads Hugging Face models itself; a `.gguf` from elsewhere is downloaded by Agent HQ and made an Ollama model, as an import is. `agent create` makes a model from a Modelfile (`FROM`, `SYSTEM`, `PARAMETER`, `TEMPLATE`, `MESSAGE`, `LICENSE`), and its `FROM` may be a `.gguf` file too.

**From any folder:** `agent install` puts it on the PATH (on Windows in your user's PATH; elsewhere a small script in `/usr/local/bin` or `~/.local/bin`), and `agent install --remove` takes it away. Without that, run it from the Agent HQ folder: `agent` (Windows), `./agent` (macOS, Linux). From source it's `npm run agent -- …`, or `npm link` once.

**A big server (lots of memory, no graphics card):** the processor runs the model, and the memory sets how big it can be. Models built from many small experts (*mixture of experts*, ⚡ on the Local AI page) use only a few of them for each word, so they're fast on a processor for their size: `qwen3:30b` from 48 GB of memory, `gpt-oss:120b` from about 120 GB, and from Hugging Face, with 256 GB, `Qwen3-235B-A22B` in a size that fits (`agent sizes unsloth/Qwen3-235B-A22B-GGUF` shows which). The setup picks such a model by itself on a PC without a graphics card that has the memory. Our own AI learns on more cores there (up to 32, and never more than a quarter of the memory allows), and `agent own budget 1440` lets it learn all day. On Linux:

```bash
tar xzf AgentHQ-Linux-x64.tar.gz && cd AgentHQ
./agent install                 # "agent" from any folder
agent setup gpt-oss:120b        # Ollama (install it first: curl -fsSL https://ollama.com/install.sh | sh) and the model
agent run gpt-oss:120b
./agent-hq start --lan --no-open   # the app, open to the other devices on your network
```

## 🛰️ The server: other devices, people, keys, HTTPS and a model API

Agent HQ can be the AI server of a home, a team or a lab: one computer (a big one, or one with a graphics card) runs the local AI and the agents, and the others (laptops, phones, an iPad, programs, other computers' `agent` command) connect to it. Everything for that is on the **🛰️ Server** page in the left rail. Only admins see all of it; everyone else sees their own account there.

**🚨 Alerts** (on top of Overview). Every 30 seconds Agent HQ reads its own meters and warns when the processor or memory stays over its limit for a few minutes (95% and 92% for 5 minutes, at first; a model loading doesn't count), a graphics card or the processor runs hot (85 °C), a disk fills (92%), a helper PC goes away, or someone guesses passwords (20 failed sign-ins in 15 minutes). Each alert is listed once while it lasts, with a phone notification when it starts, and ends by itself when things are back to normal; a dismissed one doesn't ring again while it lasts. Every limit can be changed on the page or with `agent server alerts limits`.

**📈 Overview.** The processor (each core), memory, graphics cards (memory, use, temperature), disks and network over the last hour or 24 hours, the local AI and the tasks, Agent HQ itself (memory, uptime, how quickly it answers), and the devices connected right now.

**🌐 Access.** How other devices reach this computer: its addresses on the network and on [Tailscale](https://tailscale.com), each with a QR code; **Open to the network** or **Only this PC**; **HTTPS** on a second port (3443) with a certificate Agent HQ makes itself, from its own certificate authority (devices trust it once: download it from the page, or check its fingerprint), or your own certificate files; **Other devices only over HTTPS** (plain HTTP from elsewhere is sent there); **Start with the machine** (a systemd service on Linux, launchd on macOS, Start with Windows on Windows), so it runs from boot, before anyone signs in, and comes back by itself after a crash.

**👥 People.** Accounts with a name and a password (scrypt), each with a role:

| Role | May |
|---|---|
| **Viewer** | see everything, change nothing |
| **Operator** | use the HQ: tasks, chat, models, the library… |
| **Admin** | also the Server page, settings, backups, people and keys |
| **API** (keys only) | the model API, nothing else |

**🔗 Invite links.** Instead of choosing someone's password and sending it to them: make a link with a role (viewer, operator or admin), for one person or a few, for 1 to 30 days. They open it on their device, choose their own name and password, and are signed in at once. The link is shown once (only its hash is kept), the list says who used it, and it can be taken back. A wrong code counts as a wrong password (so guessing locks that address out), and every invite made, used, refused and revoked is in the audit log.

Each person can change their own password and turn on a **second step** (a code from an authenticator app: scan the QR code), and sees where they're signed in. Admins add, change, switch off and remove people (the last admin stays), sign out a device, or every device at once. The access code (`data/access-token`) still signs in as the owner.

**🔑 API keys.** For programs and other computers: a name, a role, the models it may use (`qwen3` means every size of it), requests a minute, tokens a day, an end date. A key is shown once; only its SHA-256 is kept. The list says when and from where each was used last.

**🚪 Model API.** The local AI, for any program, with a key, OpenAI's way and Ollama's way:

```bash
# OpenAI's way (any OpenAI library or app: base URL + key)
curl http://SERVER:3000/v1/chat/completions -H "Authorization: Bearer ahq_…" \
  -H "Content-Type: application/json" -d '{"model":"qwen3:8b","messages":[{"role":"user","content":"Hi"}]}'
# Ollama's way (OLLAMA_HOST-style apps: base URL SERVER:3000/ollama)
curl http://SERVER:3000/ollama/api/chat -H "Authorization: Bearer ahq_…" -d '{"model":"qwen3:8b","messages":[…]}'
```

`/v1/models`, `/v1/chat/completions`, `/v1/completions`, `/v1/embeddings`, and Ollama's `/api/chat`, `generate`, `embed`, `tags`, `show`, `ps`, `version` (and for operators `pull`, `copy`, `create`, `blobs`; admins `delete`). Answers stream as they come. A key sees only its models. The gateway runs a few answers at once and queues the rest (both set on the page), counts each key's tokens and speed, and lists the newest requests. Our own AI is a model there too once it's Brain 3.

**🛡️ Security check-up** (on top of Security). The server's settings read the way an attacker would: a score out of 100 and a list, the worst first, each with what it means. Passwords over plain HTTP on the network, any address on the internet allowed to try passwords, admins without the second step, admin commands from other devices, `/metrics` without a key, no sign-in notifications, admin keys and keys nobody used for 90 days, other websites allowed to call the model API, failed sign-ins today, helper PCs over plain HTTP, open invite links (an admin one most of all), not running as a service. Where one click can mend it there's a button (turn on HTTPS, HTTPS only, home network + Tailscale only, admin commands only from this PC, a key for `/metrics`, sign-in notifications, CORS off); the rest open the tab where it's set. `agent server checkup` prints the same and exits with 2 while something is red, for scripts.

**🛡️ Security.** **Allowed addresses** (single addresses and ranges; *Home network* and *Tailscale* in one click; nobody can lock themselves out, and this PC always may); too many wrong passwords and that address (or that name from it) waits 15 minutes, and the page lets it in again; **Admins from other devices may run commands** (the Terminal, Claude Code, the agents' programs: off unless switched on at the PC itself); a phone notification when someone signs in from a new address; `/metrics` without a key, or not. The **audit log** keeps every sign-in, failed sign-in, lock-out and change made from elsewhere, searchable.

**📜 Logs.** Agent HQ's, Ollama's and the audit log, live, filterable, copyable.

For monitors: `/healthz` answers anyone (`{"ok":true}`, nothing private), and `/metrics` is Prometheus's format (processor, memory, graphics cards, disks, the local AI, tasks, the gateway's requests and tokens per key).

### ⚡ Power: other PCs run this one's agents too

One Agent HQ (the "mother") can use the power of other PCs: its agents' model requests run on them too, so more agents work at the same time, and each step goes to the fastest PC that is free. A gaming PC with a graphics card next to a small server, a few old laptops, a lab full of computers: they all work for one team. It's on **🛰️ Server › ⚡ Power**.

- **Add a PC.** Press **Make a join key** on the mother and paste the key on the other PC (it has Agent HQ and its local AI) under **Lend this PC's power**, or run `agent join KEY` there. The key holds the mother's addresses, a code that works for 30 minutes (for as many PCs as you like), and the fingerprint of the mother's certificate, so with HTTPS the helper checks it talks to the right PC. The helper connects to the mother, never the other way round: it works from behind any router, as long as it can reach the mother (the same network, or Tailscale). It gets a token of its own (only its hash is kept), comes back by itself after a restart, and leaves with **Leave** or `agent leave`.
- **What runs where.** Each step of a task (one request to the model) runs on one PC: a model isn't split over PCs, which would be slower over a network than on one. With 2 places here and 3 on a helper, 5 agents work at once. A task keeps to the PC that answered its last step (that PC still has the task's text in memory); new work goes to the fastest free PC, measured in tokens a second for each model (before that, a graphics card where the mother has none counts as faster). This PC's own settings (threads, graphics card layers) stay here; the helper uses its own.
- **The team's model.** A helper without the team's model gets no work for it; when its owner allows downloads (on by default), it downloads it by itself.
- **When a helper goes away.** Turned off, crashed or unplugged in the middle of a step: the step runs again elsewhere (after 3 failures, the task stays on the mother). It shows as offline, and as online again when it's back.
- **Control.** Pause a helper, give it fewer places, remove it (its token stops working); switch the whole thing off. On the helper: pause (for a game, say), its places, downloads allowed or not. The list shows each PC's hardware, whether it has the model (or how far the download is), its speed, its steps and tokens.
- **Just an Ollama.** A PC with only Ollama can be added by its address (`OLLAMA_HOST=0.0.0.0` there): the mother calls it directly. Anyone on that network can use that Ollama, so only on a network you trust.
- **Not only the agents.** The **💬 Chat** page and the **model API** (`/v1/…` and `/ollama/…` for your programs, with keys) use the helpers too: a chat's answer, or a program's request, goes to a free helper that has the model when it is faster than this PC or this PC is full. The commands and Local Web still run on the mother; the helper only writes. A chat's answer says which PC wrote it, and so does the model API's list of requests.
- **Where the work goes first.** *The fastest PC* (the default: measured speeds, and a PC with the model already in memory counts a little faster), *Helpers first* (keeps the mother free for you), or *This PC first* (helpers take only what doesn't fit).
- **The speed test.** **Measure** (or `agent pool measure`) has every PC write the same short answer with the same model at once, timed by the AI's own counts; the places then start from real speeds instead of guesses.
- **Watching it.** Each PC's card shows what it writes right now (which agent, the Chat or a key, which model, for how long), how long it has been online, and its last 24 hours; a chart shows the last 24 hours hour by hour, here and on the helpers. The agents' cards show **⚡ on Gaming PC** while their step runs there. `/metrics` has each helper's state, places, work, tokens and speed.
- **Helpers going and coming.** In the audit log, and as a phone notification (when notifications are set up) when a helper goes offline or comes back.
- **Waking a helper.** A helper sends its network cards' addresses; **Wake** (or `agent pool wake NAME`) sends it a Wake-on-LAN packet when it's asleep (on the same network, with waking allowed in its BIOS/UEFI).
- **The helper's owner decides.** *My own work first* (on by default): while the helper's own agents work, it lends one place fewer for each place they use. *Lend only at set hours*: e.g. 22:00 to 07:00, or weekends; outside them it lends nothing. Both show on the mother's card.

A helper sees the requests it runs (the agents' text and what they read), so add only PCs you trust; and use HTTPS (or Tailscale) for PCs outside your home network.

```bash
agent pool                     # this PC and its helpers: state, places, model, speed, steps
agent pool key                 # a join key (agent pool key | clip on Windows)
agent join HQJ1.…              # on the helper (--slots 2 --no-pull --name "Gaming PC")
agent lend                     # on the helper: how it goes (lend pause | resume)
agent pool pause "Gaming PC"   # pool resume | places NAME N | remove NAME | on | off
agent pool add http://192.168.1.20:11434 --name "Office PC" --slots 2
agent pool measure             # the speed test, on every PC at once
agent pool mode helpers        # fastest | helpers | here
agent pool wake "Gaming PC"    # Wake-on-LAN
agent lend hours 22:00-07:00   # on the helper: lend only then (--days sat,sun ; hours off)
agent lend own-first off       # on the helper: lend all places, whatever its own agents do
agent leave                    # on the helper: stop lending
```

### The `agent` command on another computer

```bash
agent login https://ai-box.lan:3443        # name, password (and the code, with the second step)
                                           # its own certificate: trusted once its fingerprint is checked
agent remote                               # the servers signed in to (* where commands go now)
agent run qwen3:8b                         # that computer's AI, through its model API
agent agents | task nova "…" | status | top
agent remote use local                     # back to this PC (or: --remote NAME for one command)
agent logout                               # signed out, and its key revoked there
```

Every command works there: models (`pull` takes a `.gguf` from this computer to that one), `run`, `own`, the team, and for admins the server itself: `agent server` (how it's reached), `server open|close`, `server https on --only`, `server allow add 192.168.1.0/24`, `server gateway --parallel 2`, `user add ada --role operator`, `user invite --role viewer --days 3` (a link; `user invites`, `user uninvite ID`), `key create robot --models qwen3 --rpm 60`, `server checkup` (and `server checkup fix https-on`), `server alerts` (`on|off|clear`, `limits --cpu 90 --disk 95`), `sessions`, `devices`, `lockouts`, `audit login-failed`, `logs ollama`, `top` (live, with the helper PCs and open alerts), `service install`. In scripts: `AGENT_HQ_URL` and `AGENT_HQ_KEY` (and `AGENT_HQ_CA` for a certificate file); `agent key create NAME` prints only the key and `agent user invite` only the link when piped. The list of servers is kept in `~/.agent-hq/remotes.json`, readable only by you.

**Safe by default:** Agent HQ listens only to this PC until you open it; other devices sign in (the sign-in page) before they see anything; cookies are HttpOnly and SameSite; other sites can't send requests; passwords and keys are kept only as hashes; commands from elsewhere are off; and on the open internet use HTTPS (or Tailscale), allowed addresses, and the second step for admins.

## 🖥️ The local AI

### It starts with Agent HQ and keeps running

You don't start the AI yourself. From the moment Agent HQ opens, it:

- **finds the local AI** at its address and **starts Ollama** when it's installed but not running (waiting as long as a cold start takes, up to a minute and a half);
- **picks a model** when none was chosen yet and one is downloaded (the strongest that fits your PC);
- **loads the team's model into memory**, so the first task starts at once;
- **keeps watching**: if Ollama stops or crashes it's started again, and a task that was running at that moment starts again the moment it's back; a model downloaded or removed outside Agent HQ is noticed;
- and **says at every moment where things stand**: in its log (`app/data/agent-hq.log`), in a chip in the top bar (🖥️ the model, ⏳ starting or loading, ⚠️ a problem), and in a banner with the fix one click away (**Start it now**, **Download qwen3:8b**, **Use qwen3:4b** when a model doesn't fit in memory…).

Tasks you give while the local AI is starting, loading or down don't fail: they wait in the queue and start by themselves when it's ready. When Agent HQ closes, the models leave memory and an Ollama it started stops; one you were already running is left alone.

If Ollama won't start, its own words are shown (its log is kept in `data/ollama.log`). On Windows, when it isn't installed, **Set up the local AI** installs it with winget (or, when winget isn't there, with Ollama's own installer from ollama.com, run only once Windows confirms it's signed by Ollama), downloads the model for your PC and loads it, step by step. Ollama's installer is the only program Agent HQ downloads and runs by itself; when neither way works, the setup waits while you run the installer yourself.

### 🖥️ The Local AI page

**🖥️ Local AI** on the rail (or `O`) is where you manage the AI on your PC:

- **The engine**: whether it runs, its version, whether Agent HQ started it, the team's model and where it sits (on the graphics card, split, or on the processor), how long it took to load; **Start**, **Restart**, **Load now** / **Free the memory**.
- **This PC**: memory (and how much is free), the graphics card and its memory, processor cores, and free disk space for models.
- **Models on this PC**: each with its size, parameters, quantization, how much text it reads at once, and what it can do (🛠️ tools, 👁️ images, 💭 thinking), whether it's in memory, which agents use it and its speed test. Per model: **Use for the team**, **Load** / **Unload**, **⚡ Test speed**, **💬 Try it** (ask it anything, straight to the model, with its speed), **⬆️ Update** (download its newest version) and **🗑 Remove**.
- **Get more models**: the recommended ones, each marked *fits this PC*, *tight* or *too big*, with ★ on the best one and ⚡ on those fast on a processor; or **any model**: its name on [ollama.com](https://ollama.com/search), a [Hugging Face](https://huggingface.co/models?library=gguf) model or its link, or a link to a `.gguf` file, in one box (**⬇️ Get**). Words instead of a name search Hugging Face: each result shows its downloads, and **Sizes** lists the sizes it comes in, each marked as fitting this PC's memory or not, with the best pick marked. Downloads show their progress here and in a banner on every screen, and can be cancelled.
- **📥 Import a model file**: a `.gguf` file you already have (from Hugging Face, LM Studio or elsewhere) becomes an Ollama model the team can use, without downloading it again. **Choose a .gguf file…**, check its name in Ollama (made from the file's name: `Qwen2.5-7B-Instruct-Q4_K_M.gguf` becomes `qwen2.5-7b-instruct:q4_k_m`), **Import**. The file is read with its SHA-256 (anything that doesn't start like a GGUF file is refused at once), handed to Ollama as a blob, and Ollama makes the model from it; the progress shows here, and the model is in the list when it's done. Ollama keeps its own copy, so it needs free space for the file twice while it imports; the copy Agent HQ kept meanwhile is deleted. On this PC only, with Ollama as the local AI (one that can make models from files: Local AI › Update if it says it's too old).
- **How the local AI runs**: start it with Agent HQ, load the team's model at once, how long a model stays in memory after its last answer (5 minutes, 30 minutes, 2 hours or always), how much text it reads at once, and how many agents use it at the same time.

| Model | Download | Your PC should have | |
|---|---|---|---|
| `qwen3:4b` | 2.5 GB | 8 GB RAM | Light; fine for most tasks |
| `bonsai-2:9b` | 3.2 GB | 8 GB RAM | Small and also reads images |
| `qwen3:8b` | 5.2 GB | 16 GB RAM | Good balance |
| `ornith-1.5:9b` | 6.6 GB | 16 GB RAM | Newer, also reads images |
| `gemma4:12b` | 8.0 GB | 16 GB RAM, best with a 12 GB graphics card | Reads images, uses tools, thinks first; tuned for speed by Agent HQ (see below) |
| `qwen3.8:27b` | 18 GB | 32 GB RAM, or a graphics card with 24 GB | Strongest; writes the best work |

Agents need a model with **tool** support to search the web, save files and work with teammates. A model without it still answers, and Agent HQ searches the web for it before each task.

### 🩺 The doctor

**Check everything** on the Local AI page (or **Check the local AI** on Windows, or `npm run doctor`) checks the local AI from end to end: Ollama installed and running, its version, the team's model downloaded, whether it can use tools, whether it fits in memory, a test answer and its speed, whether it runs on the graphics card or the processor, free disk space, and whether the agents use too many different models (they then take turns in memory, which is slow). Each problem comes with its fix one click away; `npm run doctor -- --fix` applies them from the command line.

### 📈 Getting better over time

The agents and the model improve by themselves, on your PC, while nothing else waits:

- **⚡ Speed tuning.** How fast a model writes depends on how it's loaded on *your* PC. The text it reads at once needs memory next to the model itself, and when the two don't fit on the graphics card together, part of the model runs on the processor at a fraction of the speed. (`gemma4:12b` comes with room for 256,000 tokens: loaded like that it doesn't fit on any home graphics card, and on a 16 GB PC it doesn't load at all.) So Agent HQ **measures**: it loads the team's model reading as much as your settings say and then less, lets it write the same short text each time, and reads how much of it ran on the graphics card and how many tokens a second it wrote. It keeps the largest size that is (nearly) as fast as the fastest, tries the processor's thread counts when the processor is involved, and for an Ollama it started itself also a setting that keeps the reading memory in half the space, and serving one agent at a time at full speed. The result is the model's **speed profile**, and *every* request to the model is made with it, so it's loaded once and stays loaded (asking for a model in two different ways makes Ollama load it twice, which takes seconds to minutes each time). It also reads a long prompt with flash attention off and on (Ollama started again for each, only when Agent HQ runs it and you didn't set `OLLAMA_FLASH_ATTENTION` yourself) and keeps the faster one, and when **Read prompts in bigger pieces (num_batch)** is on in ⚙️ Settings it measures your size against 512: a model that reads slower with it or runs out of memory goes without it. Our own AI doesn't learn while it measures. It measures by itself the first time the team is idle (tasks you give meanwhile wait a moment and start right after), again when something changes (the settings, Ollama, your hardware), when the model's real speed in the agents' work drops, and every week.
- **🔍 Reviews.** After a task is finished, its agent reads its own result again and scores it 1–10 against the task: what was good, what would have made it better, and one lesson for next time. The lesson goes into its memory and it follows it in every task.
- **📘 Playbooks.** Once an agent has gathered a few new lessons, it rewrites them with its best-rated work into a playbook: 5 to 8 rules that go into its instructions for every task (its **Skills** tab shows them).
- **🎓 The exam.** Every week the team's model answers the same seven questions, checked automatically: a calculation with the calculator tool, exact JSON, a word limit, a reasoning trap, pulling facts out of text, Turkish, and a numbered plan. The same exam every time, so the score shows whether a new model, a setting or an update made the team better or worse.
- **🎛️ Tuning.** The exam is taken with the model's own settings, a careful and a creative one (temperature 0.3 and 0.8), and the best is used for all the model's work. A model that can think before it answers takes it once more with thinking, which shows whether thinking makes *this* model better and how much longer it takes.
- **🏋️ Training** (below): idle agents practise their skills and make reusable things for the team library.

**🎓 Training** (`P`) shows it all: the model's speed on this PC (tokens a second, how much it reads at once, how much of it runs on the graphics card, how much faster it is than before the tuning, and its real speed in the agents' work over the last 14 days) with **Tune for speed now**, the team's review score, the last exam with each question ✅/❌ and the score the time before, each agent's score with its trend over 8 weeks and its latest lesson, and buttons to **Run the exam**, **Tune the model**, **Review now** or write an agent's playbook now. *What runs by itself* switches each loop on or off. `npm run improve` does a round of all of it at once and prints where every agent stands. `npm run check` tests our own AI's engine (its gradients against measured slopes, among others).

### 🧠 Two brains: Brain 1 checks and coaches the local AI

Agent HQ can have two brains:

| | Brain 2: the AI on this PC | Brain 1: Agent HQ's own brain |
|---|---|---|
| Runs on | Ollama (or another local AI app) | Claude or Gemini, with your own API key |
| Does | **all the work**: every task of every agent, every word of every result | **only checks and improves the local AI**. It never does a task and never writes a result |
| Costs | nothing per task | what that service charges per question (you set a daily limit) |

Brain 1 is optional and off until you connect it: **🎓 Training** › **Connect Claude or Gemini** (or ⚙️ Settings › **Brain 1**). Pick the service, paste your API key ([console.anthropic.com](https://console.anthropic.com) for Claude, [aistudio.google.com](https://aistudio.google.com) for Gemini), pick a model from the list your key can use (Claude Opus 5.5 unless you choose another; for Gemini the newest Flash model, quick and cheap enough to read every answer), and press **Test and connect**: it asks the model one short question first and saves only when that works. The key is kept on your PC (in `data/config.json`) and goes only to that service; it never comes back to the screen.

**🧠 How hard it thinks (effort).** Step 4 of the Brain 1 window: **Auto**, **Low**, **Medium**, **High**, **Extra high** or **Max**.

- **Auto** (the default): each job thinks as much as it needs. Check-ups think hardest, checks and debugging medium, our own AI's lessons lightly. In its chat the model decides.
- **Any other level** applies to all of Brain 1's work and to its chat. Higher thinks deeper and catches more, but it's slower and uses more tokens.
- **Claude** gets the nearest level its model has: Max on a model that stops at High is High. The window says when that happens.
- **Gemini** thinks at low, medium or high: Extra high and Max are its high. A Gemini model that takes no level is asked without one.
- **🧠 Effort** at the top of Brain 1's chat changes the same setting.

What Brain 1 does (each can be switched off in its window):

- **✅ Checks every answer before you see it.** When an agent finishes, Brain 1 reads the task and the local model's answer and scores it 1–10: what was good, what would make it better, and one lesson that goes into the agent's memory. The agent shows *🧠 Brain 1 is checking*, the result shows the score, and the scores go into the same history as the agents' own reviews.
- **🔁 Sends weak work back once.** Work scored 5 or lower that the local model can clearly fix (a missing part, wrong numbers, the wrong format or language, placeholders left in) goes back to the same local agent **once**, with Brain 1's notes on *what* to fix, never the fixed text. Brain 1 checks the second try too, and the better of the two answers is kept (the result says *4/10 became 9/10*). Team projects, Research Lab reports and tasks that handed out parts aren't sent back.
- **📘 Writes the agents' playbooks** from their lessons and their checked work: short rules a small model can follow.
- **🩺 A weekly check-up of the local model.** It reads the exam results, the scores and remarks of the checked work, the errors and loops, and the model's speed on this PC, finds the patterns, and writes **coach notes**: a few concrete instructions the local model reads with every task from then on (you can take any of them out on the Training page), plus advice for you (for example: tune for speed, give long tasks more steps). **Check-up now** runs one at once, and `npm run improve` ends with one.
- **🐞 Debug with AI** reports come from Brain 1, so they also work while the local AI is down or busy.
- **🧑‍🏫 Teaches our own AI** as its [tutor](#-our-own-ai-a-small-model-of-our-own-that-learns-on-your-pc): marks what our own AI wrote, and writes the better answer and short lessons it learns from (a few questions a day, as many as *Lessons a day* allows).

When Brain 1 can't answer (no internet, the day's limit reached, a declined question, the service busy), nothing stops: the answer reaches you as the local model wrote it, and the local AI reviews it itself later. **Offline mode** switches Brain 1 off too. With Claude, a question Claude's safety checks decline is answered by the model Anthropic recommends for it in the same call (server-side fallback).

**What is sent to the service**, and only while Brain 1 is on: the task text and the local AI's answer (checks and second tries), an agent's lessons and the titles and scores of its checked work (playbooks), the local model's exam answers, scores, error counts and speed (check-ups), one of the team's tasks and what our own AI wrote about it (its tutor's lessons), this PC's memory, graphics card, processor and disk with the names and measured numbers of its models (Best AI for this PC), and what a screen or task shows (debugging). Never: your API keys, your uploaded files, the agents' memories and saved notes. **Disconnect and delete the keys** removes them from your PC.

### 🌱 Our own AI: a small model of our own that learns on your PC

Besides the local model that does the work, Agent HQ has an AI of its own: a small language model **written for Agent HQ from scratch** (its tokenizer, its neural network, its training code: `server/own/`, no library and no borrowed weights) and **trained only on your PC**, from the app's own words and from every task your team finishes.

What it honestly is: tiny. It starts as a *seed* of about 170,000 numbers; `gemma4:12b` has 12 billion. A model that can do your tasks can't be trained on a home PC (that takes a data center and months), so **it does not do tasks**, and at first it writes word salad. What it does:

- **It learns whenever the team is idle**, in one-minute sessions at low priority on half the processor's cores (at most 4, or 32 on a big server) (up to an hour a day by default; *Learning time a day* changes that), and stops the moment a task starts. The Training page shows how much it has read, its loss on text it never learned from (about 6.9 = knows nothing; lower is better), and what it writes by itself right now.
- **It grows.** When it has stopped getting better at its size (or has read 20 tokens for each of its numbers) and the team has given it enough to read, a bigger one (*sprout*, *sapling*, *tree*: up to about 5 million numbers) grows next to it and takes its place once it knows more. With the [bunker's library](#️-bunker-mode-ready-for-the-internet-going-away) to read it can grow on to *grove* and *forest* (about 32 million).
- **It takes small decisions off the big model's hands, so the team gets faster.** Each is a job it has to *earn*: it watches first and guesses; every guess is made before the outcome is known and scored after, so the share it gets right is an honest number. Agent HQ acts on its guesses only once it has been right often enough, and takes the job back when it gets worse.
  - ⚡ **Plan or go.** A model that can think plans at the start of every task. Our own AI learns from your team's history which tasks turn out to be quick ones (one step, no tools, a short answer); once 90% of 30 sure guesses were right, such a task is answered straight away, without the plan. If the work scores lower where the plan was skipped, the job goes back.
  - 🏁 **Ready the next agent.** While the team is idle, the local model reads the instructions and tools of the agent that works next: the one you've started writing to, one whose scheduled task starts in the next minutes, or our AI's guess from your rhythm (used only when it has been right more often than "the same agent again"). Ollama keeps what it read, so that task starts without the wait for it. Agent HQ measures whether the start really got shorter, and pauses this for a week if the local AI app doesn't keep what it read.
  - 🛣️ **Fast lane past the check** (with Brain 1 connected). It learns which answers Brain 1 finds fine; once 95% of 40 sure guesses were right, such an answer reaches you at once and Brain 1 checks it afterwards. Weak-looking answers still go through the check first.

**🌐 It reads the web.** Besides the team's work it learns from web pages: the text of every page your agents open, pages and topics you give it (*What it reads on the web* › paste an address or write a topic › **Read it**: it looks the topic up and reads the top pages), and, while the team is idle, the topics of your latest tasks, which it looks up by itself (up to 20 pages a day; *Looks up by itself* sets 0, 10, 20 or 50). Public web pages only, through the same reader the agents use (never your PC or your home network), at most 15,000 characters a page, the newest 1,500 pages kept. **Offline mode** stops all of it, and *Learn from the web* switches it off.

**🧑‍🏫 Its tutor: a bigger AI develops it while it runs.** While the team is idle, a few times a day (*Lessons a day*: 0, 5, 10, 25 or 50; 10 by default), our own AI gets a lesson: it answers one of your team's recent tasks the way it has learned to, and the tutor marks that answer from 0 to 10, writes the better answer (at most 120 words), two or three short lessons on what it got wrong or needs to know, and up to two topics worth reading about. The lessons go into `data/own/lessons.jsonl`, and our own AI learns from every one of them (twice over: they're written for it); the topics it reads on the web, when it may. The marks over time show whether it gets better (*average mark 4.2/10, ▲ 1.3 better lately*), and the last lesson is there to read: the question, what it wrote, the better answer. *Tutor* chooses who teaches:

- **Auto** (the default): Brain 1 when it's connected and may (its *Teach our own AI* switch, within its calls a day), otherwise Brain 2.
- **Brain 1** (Claude or Gemini): the best tutor. It is sent the task's text and what our own AI wrote, and nothing else.
- **Brain 2** (the AI on this PC): nothing leaves the PC. A small model's lesson is used as long as its JSON can be read.
- **None**: it learns by itself.

**A lesson now** gives one at once. Neither tutor ever does a task of your team's: the better answers are for our own AI to learn from, and you don't see them as results.

**🧠 Brain 3: at 10 million tokens it becomes a local AI of its own.** The Training page shows how far it is (*3.4M of 10M tokens*). Once it has read 10 million tokens it is **Brain 3**, the third brain next to Brain 1 and Brain 2, and you can talk to it:

- in **💬 Chat**: pick *Our own AI · Brain 3* in the list of AIs (it answers with text only: no terminal, no thinking);
- in the *Ask it* box on the Training page;
- from **any program on this PC** that talks to a local AI the OpenAI way (as to LM Studio or llama.cpp): the address is `http://localhost:3000/own/v1`, the model `our-own-ai` (`GET /own/v1/models`, `POST /own/v1/chat/completions`, streamed or not). When Agent HQ is open to your Wi-Fi, other devices send its access code as their API key.

It answers what you wrote last, after the conversation so far (as much of it as fits in what it can see: its context is 64 to 512 tokens, by its size), the way it learned your team's tasks are answered. Be honest with yourself about what to expect: at 10 million tokens its answers are short and often wrong; they get better as it grows and learns from its tutor. Read 10 million tokens is a long way at first: the [bunker's library](#️-bunker-mode-ready-for-the-internet-going-away) (*Feed it the library*) and the web get it there much sooner than the team's work alone. Achievement: 🧠 *Three Brains*.

**📦 Versions, export and import.** Our own AI keeps **versions** of itself by itself: each time it grows a size, when it becomes Brain 3, and before an import or a going back; **Save a version** keeps one now. The newest six are kept, each with its version number: the size it is (1 to 6) and the millions of tokens it has read (version **4.12** = the fourth size, 12 million tokens). Any version can be exported, or used again (**Use this one**; what it was is kept as a version first).

- **Export it** saves it, as it is right now while it keeps learning, as one `.zip` (`our-own-ai-tree-v4.12-2026-11-29.zip`): its tokenizer, its model (without what it needs to go on learning, which it makes anew: a third of the size, up to about 22 MB), its own record (its size, the tokens it read, how it measured over time), and `own-ai.json`, which says what it is with a SHA-256 of each file. Its tutor's lessons come along only if you tick *with its lessons* (they quote your team's tasks).
- **Import one…** takes such a file, from another PC or an older export, and checks it from end to end before anything changes: that it's an export of our own AI, that every file is whole, that its tokenizer and model can be read and are one of its sizes. Then the one in use is kept as a version, and the imported one takes its place: it goes on learning here, from this PC's work, and is Brain 3 at once if it has read 10 million tokens. Lessons that came with it are added to the ones here.

**🎓 Training** › *Our own AI* shows all of it: its size and age, each job with its proof (*right 91% of its last 44 sure guesses*) and the time it saved, **Teach it now** (five minutes of learning; pressed while the team works, it's kept and starts once the team has been idle a little while), its tutor, Brain 3, its versions, and a switch for each job and for the whole thing. Everything it keeps is in `data/own` (it's part of the backup) and never leaves your PC, unless you export it.

### 🧭 Best AI for this PC

**🎓 Training** › *Best AI for this PC* has an AI look at this PC and say which local model the team should use. It is given the PC's memory, graphics card (and its memory), processor and free disk; every model in the recommended list and every model already downloaded, each with its size, the memory it needs, whether it fits this PC and whether it can use tools; what was measured here (the speed test, the speed in real work, exam scores, the scores of checked work); and what the team worked on in the last 30 days. You choose who looks:

- **Ask Brain 1** (Claude or Gemini, when connected): the strongest judge. It gets only those numbers and model names, never your tasks, results or files.
- **Ask the local AI**: the team's own model answers, and nothing leaves the PC. A small model's answer is still used when it isn't the JSON it was asked for: the first model it names counts.

The answer is checked against Agent HQ's own numbers: only a model from the list counts (a made-up name is left out, and said), and each pick shows whether it fits this PC, whether it's downloaded, and whether it can use tools. **Use for the team** (or **Download and use**) switches the team to it in one click; a model too big for this PC or one without tools gets no button. The answer also has other good choices with when each is better, tips for this PC, and Agent HQ's own pick by memory alone to compare.

### 🏋️ Training: agents practise their skills

The Training page says who trains next and when, or why nobody does (training switched off, the team is busy, outside work hours, everyone trained today). **Train now** and **Train everyone now** always work, also when training by itself is off or an agent already trained today; a training that fails doesn't use up the day's training, and its card says what stopped it.

When an agent has had nothing to do for 20 minutes, it gives itself a **training task**: it looks at its recent results and your 👍/👎 feedback, picks one of its skills to improve (Nova: research, products, writing; Quill: writing, SEO, editing; Byte: coding, automation, research; and so on), practises it by making something reusable for the team (a checklist, a template, a short guide with good and bad examples, a brief of what works right now) and saves it to the 📚 library. It ends with 3 to 5 lessons, which go into its memory and guide all its later work.

Every training grows that skill (+40 XP; a level every 100), and so do finished tasks and your 👍. **🎓 Training** shows each agent's skills, its last training, the lessons it keeps and whether it can train now; each agent's **Skills** tab has the same with its whole training history and its playbook.

Rules: one training at a time for the team, never while real work waits, and at most one a day per agent (up to five in the Training page). **Train now** starts one for an agent at once; **Train everyone now** for all who can. Turn it off with the switch at the top. A trained agent's result appears in its tasks and in the Live feed, not as a new result for you.

### 🧩 Other local AI apps

Besides Ollama, Agent HQ works with any AI app that runs on your PC or your home network. Open **🧩 Local AIs** (the Local AI page, ⚙️ Settings, the AI card in 🔌 Connections, or *Use another local AI app* in the setup):

- **Search this PC** asks every program listening on the PC whether it's a local AI, on any port (not only the usual ones), and names the program; **Add** puts one in your list. It also lists the AI apps that are installed but not running (**Start** starts Ollama, or LM Studio through its `lms` command), and how many models each keeps on disk.
- Or pick a kind and add it yourself: the address is filled in and the window says how to start it. A server started with an API key (vLLM, LocalAI) takes its key here; it stays on this PC.

| App | Address | |
|---|---|---|
| Ollama | `:11434` | Agent HQ starts it, can install it and downloads models |
| LM Studio | `:1234` | Developer tab › start the server |
| llama.cpp | `:8080` | `llama-server -m model.gguf --jinja` (`--jinja` lets the model use tools) |
| Jan | `:1337` | Settings › Local API Server |
| LocalAI | `:8080` | |
| vLLM | `:8000` | `vllm serve <model>`, with `--api-key` if you like |
| KoboldCpp | `:5001` | |
| text-generation-webui | `:5000` | start it with `--api` |
| GPT4All | `:4891` | Settings › Local API Server |
| llamafile | `:8080` | |
| Msty | `:10000` | its address is in Msty's settings |
| Other | any | anything that speaks the OpenAI chat API or Ollama's |

Each one in the list shows whether it runs, its models, and who uses it. Pick **the whole team** or one agent and a model, and press **Use it**: it's tested first. So the team can run on Ollama while Byte uses a coding model in LM Studio, for example (an agent's **AI brain** tab shows its local AI too). Removing one sends its agents back to the team's AI.

### ⚡ One-click upgrade

Press **⚡ Upgrade** on the rail (or `U`). The window shows what each step will do on your PC; untick any you don't want and press **Upgrade now**:

1. 🌐 **Connect to the internet.** Offline mode goes off, a real web search checks that it works, and local models start **searching the web before each task**, so even small models work with current information.
2. 🖥️ **Update Ollama** when a newer version is out (on Windows it updates by itself; elsewhere it tells you where to get it). If Ollama isn't installed or running, it's installed or started.
3. 🧠 **Update the models** the agents use to their newest version (only what changed is downloaded).
4. ⬆️ **Stronger model.** If your PC has the memory for a stronger model (for example 16 GB for `qwen3:8b`, 32 GB for `qwen3.8:27b`), or the team's model can't use tools, it downloads the better one, checks it answers, and moves the team to it.
5. 🎓 **Agents study and improve.** Every agent that has finished work reads its recent results and your 👍/👎 feedback, and writes lessons for itself.

Tick **Upgrade by itself every week** and the same steps run once a week while no agent is busy.

### How the local AI runs

Small models on a PC need some help to work as agents. Agent HQ:

- **Loads each model once, the fastest way.** Every request (loading it at start, tasks, reviews, the exam, speed tests, *Try it*, the doctor) asks for the model with the same reading size and threads: the ones the speed tuning measured as fastest on this PC, never more than your setting, and never more than the model was made for. A model that doesn't fit in memory with your setting is loaded reading less instead of not at all.
- **Keeps one model in memory.** Two models in memory at once share the graphics card, and then both run partly on the processor at a fraction of their speed. So the Ollama on this PC has one model at a time: work for another model (a Chat with another model, the model API, *Try it*, an agent with its own model) waits until the tasks of the model in memory are done, then the others leave memory and the waiting one is loaded with its own settings. Tasks that use the same model stay together; while another model waits no new task joins in, and a task in the middle of a long job keeps the turn for about three minutes at most before the waiting model gets its turn in between, so nothing waits forever. A model that doesn't fit when its turn comes: the one before it is loaded back and the request says why. The 🖥️ Local AI page shows whose turn it is, a model being swapped in and what waits (`agent ps` and `agent top` too). Helper PCs and AIs on other computers aren't part of this.
- **Starts Ollama with its own settings.** Flash attention, the memory type of the text a model reads and how many agents it serves at once only take effect when Ollama starts. An Ollama that the Ollama app (or a command window) had already started is taken over: stopped and started again by Agent HQ, with your own `OLLAMA_*` settings kept (where the models are, the address, anything you set) and Agent HQ's added where you set none. Only Ollama's own processes on this PC are ever stopped, never while an answer is being written; an Ollama that runs as a system service (a Windows service, or Linux's installer's service under its own user) is used as it is, without stopping it. When it can't be done the Local AI page and the doctor say why; it's tried again after half an hour, then an hour, and then only when you press Start (never again by itself when it can't work, such as a service that starts Ollama again at once). Changing one of those settings starts Ollama again by itself.
- **Offers each task only the tools it needs.** A model reads its tools again with every step, and a small one picks wrongly or gets stuck when it has many. The team tools, the library, page watching and earnings are left out when a task clearly has no use for them (a plain task gets 8 tools instead of 16); every tool still works when the agent asks for it.
- **Stops a model that got stuck.** A reply that turns into the same sentence written again and again is stopped after a few repeats and asked for again (with a penalty for repeating, then without tools), instead of filling the model's memory for minutes. One step writes at most about 3,000 words; a longer answer carries on in the next step.
- **Thinks where it helps.** For models that can think before they answer, *Plan first, then work* (the default) thinks at the start of a task to plan it and answers the following steps straight away; when the exam shows that thinking makes the model better, it thinks at every step, and when it makes it worse, never. *Think before every step* and *Answer straight away* in ⚙️ Settings set it yourself; *Answer straight away* sends "no thinking" with every request (and the Chat, *Try it* and the doctor follow it), whatever the exam found. An old Ollama or a model that doesn't take that is asked again without it.
- **Keeps the instructions in view.** When a long task outgrows the model's memory, older search results, long files the agent already saved and then the middle of the task are shortened, so the agent's instructions and the task are never pushed out.
- **Understands tool calls written as text.** Small models sometimes write a search or a file save out as text instead of making it; those are recognised and run.
- **Stops repeat loops.** A call repeated with exactly the same words isn't run again, and after three repeats the agent writes its answer with what it has.
- **Carries long answers on.** An answer that hits the model's length limit is continued in the next step, so e-books and big guides arrive whole.
- **Uses the tuned setting** the exam found best for the model.
- **Measures speed.** Every answer's writing speed (tokens a second) is shown live and kept per model.

Good to know:

- **Speed** depends on your PC. A graphics card makes models many times faster. The Local AI page sets how many agents use the model at the same time (2 by default; the others wait their turn) and how much text it reads at once (16K tokens; more needs more memory).
- **Research still uses the internet** (web search and page reading) so the Money engine has current prices and trends. Turn on **Offline mode** in Settings and nothing leaves your PC: the agents then work from what the model knows.
- **Files:** models read text, PDFs (Agent HQ reads them for the model), Office documents and zips; photos only with a model that reads images.
- **One model for everyone is fastest.** Agents can have a model of their own (**AI brain** tab), but different models take turns in the PC's memory.

### 📈 AI usage and speed tests

**📈 AI usage** (`A`) shows every answer the agents got from the AI on this PC: per model the answers, tokens read and written, writing speed and the time it spent, and what the same tokens would have cost with an online AI service (**saved**, at about $3 per million tokens read and $15 per million written). A 30-day chart shows the tokens read and written, the **In memory** row shows which models Ollama holds right now (with their memory and until when), and a table shows each agent's model and tokens.

**⚡ Test speed** on a model asks it a short question and a tool question: you see how fast it writes and reads, how long it takes to load, and whether it can use tools. Use it to pick the best model for your PC.

### What it costs

Nothing per task: the AI runs on your PC. The cost is your PC's electricity and memory while it works. Brain 1 (optional) is paid to Anthropic or Google per question with your own key: one question per check, second try, playbook, check-up or debug report, never more than the daily limit you set in its window (100 by default); its window shows the questions and tokens of the last 14 days. If the local AI stops in the middle of a task, Agent HQ starts it again and the task goes on; a problem waiting won't fix (a model that doesn't fit in memory, one that isn't downloaded) stops the task with a message saying what to do.

## 🛡️ Bunker mode: ready for the internet going away

The local AI already runs without the internet; what the agents lose is the web. Bunker mode gives them a library to use instead: Wikipedia, medical and emergency guides, repair manuals and more, downloaded once to a drive of yours while the internet still works. Open it with 🛡️ **Bunker** on the rail (or `G`).

**1. Pick the drive.** The Bunker page lists your drives with their free space. **Measure** times each one (a 128 MB write, then 40 small safe writes) and says whether it's a fast NVMe SSD, an SSD or a hard disk; ★ marks the best one with room. **Use the SSD, and an M.2 NVMe one is best**: every search jumps around the index and the pack files, and an SSD does that 10 to 100 times faster than a hard disk, so searches take milliseconds instead of seconds, and indexing goes faster too. A hard disk does fine as the **spare** (*Use as spare*): packs that don't fit on the library drive go there (all of Project Gutenberg is about 220 GB), and it holds the library's copy (below). Or type any folder.

**2. Pick what to download.** The kit is chosen for getting through without the internet. The sizes are the real ones from the [Kiwix](https://kiwix.org) library, which makes these packs (ZIM files) from the original sites; the page adds them up against the free space.

| | Packs |
|---|---|
| **Health and survival** (ticked) | ready.gov emergency guides, WikiProject Medicine, LibreTexts medicine, Appropedia (water, food, shelter, energy with simple means), iFixit repair guides, NHS medicines A to Z |
| **Knowledge** (ticked) | Turkish and English Wikipedia (text only), Wikivoyage, Wikibooks |
| **Big extras** | Wiktionary, Project Gutenberg |

The ticked kit comes to roughly 60 to 70 GB, plus room for its search index (up to about 20 GB for all of English Wikipedia), so it fits on a 512 GB SSD with plenty to spare. **Find** looks up any other pack in the Kiwix catalog (a topic or a language).

**3. Let it fill.** Packs download one at a time, at low priority, and carry on through anything: closing the page, a dropped connection (the pack waits, tries again and goes on from where it stopped), restarting Agent HQ. Each is checked against its MD5 checksum, then indexed. English Wikipedia (some 7 million articles) takes the longest to index, roughly an hour on an SSD. **Pause**, **Carry on** and **Remove** work on each pack. When Kiwix has a newer edition of a pack (Wikipedia gets one every few months), the pack says *New edition* and **Update** downloads it; the older one is removed once the new one is ready. Packs are placed by the room there really is: what the packs already added still need, and their part of the index, are counted before a new one goes on the library drive, else on the spare.

**🗂️ A copy on the spare drive.** **Make a copy** puts the library's packs and its database on the spare drive (in `library-copy`; packs that are on the spare already aren't copied twice), and **Keep it up to date by itself** copies each new pack when the drives have nothing else to do. If the library's drive fails or is unplugged, the Bunker page says so and offers **Use the copy**: the agents keep their library. Plugging the drive back in is noticed within seconds, and so is a library folder moved to another drive: its packs are found in their new place.

**The database** is one file, `bunker.db` (SQLite, which comes with Node.js), in the `AgentHQ-Bunker` folder next to the packs: the packs and how far each got, every article's title, address and first lines, and a full-text index of their words (ranked with BM25, titles counting most). The articles themselves stay in the pack files. Searches take a few milliseconds, and Turkish works with or without Turkish letters (*yanik* finds *Yanık*). **Search the library** on the page opens any article to read.

**When the internet goes**, nothing has to be switched. With *Use the library: When the internet is down* (the default), a web search or page read that fails on the network gets the library's answer instead, and for the next minutes the agents go straight to the library; a banner says so. In **Offline mode** the agents keep `web_search` and `fetch_url`, and both use the library. The agents are told there is no internet, cite the `bunker://` addresses they read, and say when something may be out of date; a link to a Wikipedia article opens the same article from the library. *Always, instead of the internet* uses only the library; *Never* switches it off.

**🌱 Our own AI reads it too.** While the PC is quiet it takes library articles to learn from (about 20 million tokens by default; *Library articles for it to read* sets none, 5, 20 or 50 million). That gives it real language and facts to learn, and the reading to grow past *tree*: *grove* (about 15 million numbers) and *forest* (about 32 million, with the 50 million setting), each once it has read enough. The Bunker page shows when it grows next and how many days of learning that takes at your PC's speed: months, for the biggest sizes.

**What it can't become:** a large language model like `gemma4:12b` (12 billion numbers) is trained on thousands of graphics cards for weeks. On one PC our own AI grows to about 32 million numbers, some 370 times smaller, and more text doesn't change that: the limit is the computing power, not the reading. So in bunker mode the knowledge comes from the library, searched and read by the local AI that already runs on your PC, and our own AI keeps doing the small jobs that make the team faster.

## 💰 The Money engine: earn online with one click

Press **💰 Money** on the rail (or **Start** on the Money engine card above the team list) and every agent starts working its own online-income sector, on its own schedule:

| Agent | Sector | What it hands you | When |
|---|---|---|---|
| 📰 Scout | Opportunity radar | The 5 best ways to earn online right now | Every morning |
| 🧭 Sage | Leading the engine | The week's plan, and a short to-do list of what to publish, post or send today | Mondays, and every morning |
| 🔭 Nova | Digital products | A complete e-book, guide or template pack, with price and listing, ready for Gumroad, Etsy or Payhip | Weekly |
| 📈 Atlas | E-commerce | 5 products to sell with real prices and margins, and a finished listing | Weekly |
| ✍️ Quill | Content and blogging | A finished SEO article for your blog, Medium or Substack | Weekdays |
| 📣 Echo | Social media and affiliates | Posts and a short-video script promoting what the team made (posted through your publishing automation, if you connected one) | Daily |
| 🎨 Pixel | Designs to sell | 5 print-on-demand or template designs with AI image prompts and listings | Weekly |
| 💻 Byte | Small tools and tech services | A small tool, template or automation to sell, with the code | Weekly |
| 🗂️ Hermes | Freelance clients | 3 paid jobs you could get, with proposals ready to send, and a gig to publish | Weekdays |
| 💰 Ledger | Money and pricing | Your income tracker, profit by sector, prices, tax and fee notes | Sundays |

The first round starts right away. After that each job runs at its time (about 5 runs a day in all), builds on its earlier results and on what teammates saved in the library, and ends with **✅ Your next steps**: exactly what to do with the work today. Results are in each agent's tasks and **Files** tab; with phone notifications on, you get them on your phone.

Before starting, open **Tell the agents about you** and fill in what you can do, your country and currency, your budget, your time, your platforms, your goal and what to avoid. Every agent reads it before every task. Untick any sectors you don't want. **Run all now** starts every waiting job at once, and **Stop** ends them all.

### 💵 Earnings: see what really makes money

The Money engine screen has an **Earnings** tracker. Record each sale, paid gig or affiliate payout (a refund or fee with a minus sign): amount, currency, which sector it came from, what it was and when. You see this month, the last 7 days and all time per currency, a 30-day chart, and which sectors bring in the most. You can also just tell an agent ("I sold 2 planners for $9 each today"): it records it for you with its *Earnings* ability, marked "added by …" so you can check it.

The agents read it too: Ledger and Sage get the whole picture for the money report and the plan, and every other sector learns how much its own work brought in, so it builds on what sells and changes what doesn't. Amounts in different currencies are never added together.

**🎯 Monthly goal.** Set how much you want to earn this month (for example *10,000 TRY*). A bar shows how far you are and about how much a day is still needed; reaching it wins the *On Target* trophy. Every agent in the Money engine sees the goal and how far along you are, and favours work that brings money in soon.

**⬇️ Download as CSV** saves the tracker for Excel, Google Sheets or your accountant, with the headings in your language.

What to expect:

- **The agents prepare; you publish and get paid.** They write the products, listings, posts and proposals, but they don't spend your money, open accounts, or send anything in your name, except through the publishing automation or apps you connected for that, or what you allow the 🤖 autonomous team (below). Nobody can promise income: what you earn depends on you publishing, selling and following up.
- **It's free per task**: the local AI on your PC does the work (see *The local AI* above). The Money engine screen shows the runs per day; if your PC is slow, untick a few sectors or use **🕘 Work hours** so the team works while you don't need the PC.
- **Honest work only.** The agents are told to stay legal and within platform rules: no spam, fake reviews, copied content or misleading claims, and affiliate links are marked.

### 📊 The Money engine's screen: overview, each job your way

The 💰 Money screen has six tabs:

- **🤖 Autonomous**: the team that starts and runs ventures by itself (below).
- **📊 Overview**: whether the engine runs, and tiles for this month's income against the goal, the jobs going, the results this week, the videos posted this week (and their views) and the online AI used today. **Waiting for you** lists what needs you: an agent's question, a video to watch and approve. Below are the newest results.
- **🧭 Sectors**: every agent's job with its schedule. **⚙️** opens the job's own settings: **on or off** (a job that is off never starts; switched off while it runs, it stops), **who does it** (the agent's own choice, the local AI, Claude or Gemini), **its own schedule** (daily, weekdays or weekly, at the time you choose) and **notes for the agent** (*only Etsy and Gumroad*, *in Turkish*, *my niche is home fitness*), which go into the job's task every time. Jobs already going follow the change at once.
- **🎬 Studio**: short videos for Instagram, TikTok and YouTube Shorts (below).
- **💵 Earnings** and **👤 About you**: the tracker and what the agents know about you.

The tab you were on is remembered.

### 🤖 The autonomous team: the agents start and run ventures by themselves

The first tab of 💰 Money, **🤖 Autonomous**, hands the whole job to the team. The agents look for ways to make you money, start them as ventures, run them, learn from what works and what doesn't, and keep going around the clock, on **Claude** or **Gemini** (never quietly on the local AI). Nobody asks you each time: you answer the questions once, set the permissions once, and the team decides.

1. **① Questions.** 21 questions about you:
   - who you are and what you can do, your languages, your market and currency
   - the money you can put in, and what the team may spend a month
   - your time, your income goal and the risk you accept
   - the accounts you have, whether you can invoice, and how you get paid
   - the topics you know and those to avoid, whether your face or voice may appear, what you can make, physical products or not, what you already have
   - the kinds of income you like, what the team must **never** do, how often you want a report, and anything else

   Five are needed (who, market, goal, risk, time). **✨ Next** has Claude or Gemini read your answers and ask the 6 to 10 follow-ups that matter most for you.
2. **② Your brief.** Claude or Gemini writes it from your answers, and you can edit it. Every task of the team reads it.
3. **③ Permissions**, all in one card:
   - **Who does the work:** Claude or Gemini (its key can be added right there), and **how many steps a day** at most. Each step is one answer of the AI, so this is what limits the cost.
   - **The team:** who takes part (all ten or some), **how many ventures at once** (1 to 6), and **around the clock** or only in the work hours.
   - **Your Chrome and accounts:** don't use them, read only, or use them.
   - **Without asking you:** post and publish, write to people, change things through your API keys, run commands on this PC, spend money (up to a monthly limit).

   These apply only to the autonomous work; your other settings stay as they are. Whatever is allowed, the team never types passwords or card numbers, deletes things, runs risky commands, spams, writes fake reviews, or breaks laws or platform rules.
4. **▶ Start.** Then the loop runs by itself:
   - **Ideas:** an agent (Scout first) researches what people pay for right now and proposes 4 to 6 ventures that fit you. Each comes with how it makes money, its first steps, the cost, the time to the first income, the risk and an honest score.
   - **Ventures:** the best ideas become ventures, as many as you allow at once, each with an owner agent. The owner plans it and takes the first step, then queues the next steps for itself or the teammate best at each; free teammates help. A venture has at most three steps going, and each agent does one task at a time.
   - **Numbers:** the agents report what really happened: money received, costs, views, followers, sales, and the status. Money received also goes in your earnings.
   - **Review:** Sage looks at every venture each day (or after 14 steps) and keeps, pivots or drops each one, then writes the team's lessons. Three failed steps in a row pause a venture until the review or you look at it. With phone notifications on, the review also comes to your phone as the team's report, daily or weekly (your answer).
   - **Learning and memory:** every task ends with its lessons. They go into the agent's own memory (the notebook every one of its tasks reads) and into the team's lessons, which every next idea and step reads. Your answers go into the asking agent's memory too.
5. **When you have a moment.** Nobody waits for you:
   - An agent's question goes on your list and the work goes on with a stated assumption; your answer reaches the team.
   - An action the permissions don't allow is skipped and shows up as a request. **✅ Allow** turns that permission on from then on.

You can pause, resume or stop any venture, start an idea now or drop it, and **⏹ Stop** the whole team (what waits is cancelled; what runs finishes). Brain 1 in the Chat sees the autonomous work too (`hq_autonomy`) and puts it in its reports. Changes are made only on the PC Agent HQ runs on (or by an admin, when that's allowed).

Nothing is guaranteed: real income depends on the market, your accounts and your time. An online AI costs money per step, so the daily step limit is your budget.

### 🎬 The studio: videos for Instagram, TikTok and YouTube Shorts

The studio makes short vertical videos (1080×1920, H.264 and AAC, the format the three sites want), posts them on your accounts in Agent HQ's Chrome, reads their numbers and makes the next ones like the ones that did best.

**A channel** is one of your accounts: the site (📸 Instagram Reels, 🎵 TikTok, ▶️ YouTube Shorts), its name or @handle, what it's about and who watches, the language, the style (tips, facts, a story, how-to, a product, quotes, news), the tone, the length (15 to 60 seconds), the pictures and the voice, who writes it (the agent and its brain), how many a week and at what times, a call to action and the tags always added.

**A video**, from **🎬 Make a video** (with a topic, or the channel picks one):

1. **Written** by the channel's brain (the local AI, Claude or Gemini): a title, a hook in the first seconds, 4 to 7 scenes (the words on screen with the key words starred, what the voice says, a picture prompt), the caption and the tags. It knows the channel's recent videos (no repeats) and which did best and worst.
2. **Made**: a picture for each scene (**Gemini**'s image model, **the image AI on this PC**, or a **designed card** drawn by Chrome), a **Veo** clip to open with if you choose it, a **voice** (Gemini's natural voices, or the PC's own: Windows' speech, macOS's *say*, *espeak* on Linux; or none), the words drawn over each scene by Chrome (the starred words highlighted, a progress bar, your @handle), soft cuts between scenes, a slow zoom on each picture, and music if you put songs in `data/studio/music`. **ffmpeg** puts it together; if this PC has none, **Install ffmpeg** gets it once (winget or Homebrew where they are, else a build checked against its SHA-256).
3. **Watched and approved** by you: ▶ plays it, with its caption and tags to change, its scenes and what happened. **✅ Approve**, **🚀 Post now**, **🚫** to reject, **🔁 Make it again**.
4. **Posted** by the channel's agent in Chrome, on your account: it opens the site's upload, puts the video in, types the caption and shares it, then tells the studio the post's link. **Only a video you approved** (or any video of a channel set to **Post without asking me**) is uploaded and shared without asking again, and only on that site; anything else on the page (deleting, following, buying) still asks. An upload that isn't approved asks first, like a click that sends. If the post doesn't happen, the video waits as it was, with what went wrong, and **It's posted** records a post you made yourself.
5. **Followed**: a day, three days and a week later an agent reads its views, likes, comments, shares and saves (*1.2K* and Turkish *1,2 B* both read as 1,200), and **What works best** shows the winners.

**📝 The topic list** (per channel, under *Next topics*): write the topics you want, one a line, and the next videos are made about them in order (a video with no topic takes the first one). **🔎 Find topics** has the channel's agent research what's trending in its niche this week on the web and in Chrome and add 8 specific topics to the list (`studio_topics`), none it already has or made. On autopilot, when fewer than 3 are left, the agent looks for more by itself, once a week.

**🤖 Autopilot** (per channel): it keeps two videos ready (at most four made a day), and on its days at its times posts the oldest approved one (or any ready one, with **Post without asking me** on), at most once a day per channel and spread over the week. A post that fails makes the channel wait four hours, and a video is tried three times at most.

Sign in to each site on the **🧭 Accounts** page first; the studio shows whether you are. The sites change their pages: posting goes best with Claude or Gemini doing it. Platforms may limit accounts that post a lot or too fast, and everything the team writes must be true and your own. You decide what goes out.

## 🧩 Missions: ready-made jobs for anything

**🧩 Missions** (`I`) has 35 ready-made jobs in seven groups. Pick one, answer a few questions, and the right agents work through it one after another, each getting the result of the step before (a hand-off chain you can follow in each task). Your missions show below the catalogue with their steps and progress.

| Group | Missions |
|---|---|
| 💰 Make money | Launch a digital product · Print-on-demand designs · Freelance gig kit · Affiliate content plan · Price my product or service · Find my best side hustle |
| 🔬 Research | Deep research (Research Lab) · Market research report · Competitor analysis · Compare before buying · Fact-check a claim · Weekly trend watch (every Monday) |
| 🤖 Use AI | Prompt pack for my work · Automate a chore with AI · The best AI tools for me · Design my own AI assistant · Get more from local AI |
| 🎓 Learn | Learn a skill in 30 days · Explain it simply · Exam study plan · Language practice pack |
| ✍️ Create content | Blog post, idea to publish · YouTube video · Newsletter issue · A week of social posts · Write an e-book |
| 💼 Career & business | Business plan · CV and cover letter · Job search plan · Pitch deck outline · Client email templates |
| 🏠 Everyday life | Plan a trip · Weekly meal plan · Monthly budget · Gift ideas |

For example **Launch a digital product** asks for a topic and who it's for; Scout finds what sells right now, Nova makes the whole product and saves it as a file, and Echo writes the sales listing and five launch posts. **Who does it** picks the local AI, Claude or Gemini for every step (or leaves it to each agent's own choice). Missions come in English and Turkish (the agents write in your language). The missions are in `public/js/missions.js`: add your own there.

## 🔬 Research Lab: one question, several agents

**🔬 Research** (`S`) researches one question from several angles at the same time. Pick how deep:

- **Quick**: one agent (Nova) researches and writes the report.
- **Standard**: three angles, each to its own agent: 📚 facts and evidence (Nova), 📰 what's new (Scout), 📈 market and numbers (Atlas).
- **Deep**: five angles with more steps each, adding 💬 what people say (Echo) and 💰 costs and money (Ledger). You can also pick 🛠️ how it works (Byte) and 🗂️ how to act on it (Hermes).

**Who does it** picks the local AI, Claude or Gemini for every angle and the report (or leaves it to each agent's own choice). Each agent searches the web widely, reads the best sources and writes its findings with links; when every angle is done, Sage writes one report (a short answer, key findings with sources, where sources disagree, next steps, all the sources) and saves it to the 📚 library so the team can use it later. While it runs you see each angle's progress and the searches being made; afterwards, the report and every source.

## 🧭 Chrome and your accounts: the team works in a real browser

**🧭 Accounts** on the rail gives the team, the 💬 Chat's AI and Claude Code a real **Chrome** (or Edge, Brave or Chromium: whichever this PC has). They open sites, read them, click, type, scroll and take pictures of pages, **in the accounts you signed in to there**: your Gmail, Instagram, shop, GitHub, Notion… Agent HQ talks to the browser through Chrome's own DevTools protocol, so there is nothing more to install.

- **Agent HQ's own Chrome profile** (the default): Agent HQ starts the browser with a profile of its own (`data/chrome-profile`), shown, or hidden on a PC without a screen. Sign in there **once** to the accounts the team may use and they stay signed in; your everyday Chrome isn't touched. (Chrome only allows remote control of a profile that isn't the everyday one, so this way always works.) It opens by itself when an AI first needs it, and closes with Agent HQ.
- **Connect to my open Chrome**: your own Chrome with all your accounts. Switch its remote debugging on in `chrome://inspect/#remote-debugging` (Chrome asks you once to allow it), or start it with `--remote-debugging-port=9222` and a profile folder of its own, and connect; Agent HQ finds it by itself or by the address you give.
- **Every task, chat and sign-in has a tab of its own**, so agents working at once don't get in each other's way. The Chrome tab of the page lists the tabs in use with a live picture of each (tap it for a fresh one), **Show the window** and **✕**. A task's tab closes when it's done (or stays, if you choose), and tabs nobody used for 45 minutes close by themselves.
- **How an AI reads a page**: as text, with everything it can click or type into numbered (`[12] button "Sign in"`, `[13] textbox "Email"`); it clicks and types by those numbers. Lists, checkboxes, pop-ups (Escape), endless feeds (scrolling loads more), links that open a new tab (the work goes on there; *back* closes it), frames of the same site and cookie banners all work. A picture of the page goes to an AI that can see it (Claude), and into the agent's files.
- **What an AI may do there** is your choice: **Ask me before important steps** (the default: it reads, clicks and types by itself, but anything that sends, posts, buys, pays, deletes, books or signs up asks you first, in the task or the chat, with the button's name), **Only read** (open, read, scroll, pictures), or **Everything without asking**.
- **Never**, whatever you choose: an AI types no password and no card number or security code (you sign in and pay yourself), and it opens no page on this PC or your local network unless you allow that; Agent HQ's own address never. Signing in, the tabs' pictures and everything on the page work only on the PC itself, not from another device.

### 🔑 Accounts

The **Accounts** tab lists 38 sites in groups (Google and mail, social media, work and developer, shopping and selling, music and video, AI, money): Google (Gmail, Drive, Calendar…), YouTube, Microsoft, iCloud, Instagram, Facebook, X, TikTok, LinkedIn, Reddit, Pinterest, Discord, WhatsApp Web, Telegram Web, GitHub, Slack, Notion, Trello, Canva, Dropbox, Amazon, Etsy, eBay, Trendyol, Hepsiburada, Shopify, Spotify, Netflix, Twitch, Steam, ChatGPT, Claude, Hugging Face, PayPal and Stripe; add any other site with its address.

- **Sign in** opens the site's sign-in page in Agent HQ's Chrome, in front; you sign in yourself. Whether a site is signed in is read from the browser's cookies (only their names; nothing is sent anywhere): ✅ *Signed in* / ○ *Not signed in*. For sites whose sign-in can't be told that way, tick **I signed in**. **Sign out** deletes that site's cookies.
- **Team may use**: switch a site off and no AI can open it, signed in or not. Money sites (PayPal, Stripe, Revolut, Revolut Business) are off until you switch them on. **Revolut** is a bank, so there every button asks you first, whatever it's called and also when you let the team act without asking; the autonomous team only reads it. After signing in, mark it as signed in yourself: it has no sign-in cookie Agent HQ knows.
- The agents see what's connected with **accounts_list**.

### 🗝️ API keys

Services that give keys: **GitHub**, a **Discord** or **Telegram** bot, **Slack**, **Notion**, **OpenAI**, **Hugging Face**, **Airtable**, **Stripe**, and **any API you add** (its address, the header and what goes before the key; http only inside your local network). The key stays in `data/accounts.json` (readable only by your user account); an AI names the service and the path (`account_api`: `github`, `GET /user/repos`), and **Agent HQ adds the key: the AI never sees it**, and it can't send it to another address or outside the service's API. Anything but GET asks you first (in "Only read" it isn't allowed). **Save** tests the key with a request that only reads and shows whose it is. Money services are the team's only when you say so.

### 🧠 Who does it: the local AI, Claude or Gemini

Every piece of work can be done by **the local AI** (free, private, on this PC), by **Claude** (much better on real websites and long jobs, and it sees the pages' pictures; it uses your Claude key, the one Brain 1 uses, and costs money on your Claude account) or by **✦ Gemini** (Google's; fast, sees pictures and PDFs too, with your Gemini key):

- **For everything at once**: **Who does the work by default** at the top of the *Who does it* tab: the local AI, Claude or Gemini. Every agent without a choice of its own works on it (*The team's default* in its list), and so does every feature that gives the team work: tasks, missions, the Research Lab, the Money engine and its studio, training, the browser's work. Without a key, in Offline mode or past the day's limit, the local AI goes on, and the log says why.
- **Each agent**: its **AI brain** tab (or the list on the *Who does it* tab) has **Who does its work**: the team's default, the local AI, or Claude or Gemini with the model you pick.
- **Each task**: every task box has **Who does it** under *More*: the agent's own choice, the local AI, Claude or Gemini; so do missions and the Research Lab. A follow-up, the parts it hands to teammates and the next steps of a chain go on the same way.
- **Browser and account work**: the Chrome tab's task box (*What should be done in the browser?*) gives the task to the agent you pick, on the brain the *Who does it* tab chooses.
- **✦ Gemini**: the same choices everywhere (each agent, each task, the browser's work, `agent task --gemini`, the console's `/task … --gemini`). Add its key on the *Who does it* tab (**Check and save**: it's tried first, and Brain 1 stays as it is) and pick a model, or leave it to the newest Flash. Gemini thinks as it needs, uses every tool, gets the pages' pictures and your PDFs, and has its own steps a day (300 by default). Without a key or past its limit, the local AI does the work and the log says why.
- **🛟 Claude rescue**: under *If the local AI can't do it*, choose **Claude** or **Gemini** (off by default). A task the local AI fails (no answer, broken tool calls, too long, its retries spent) is then done once more by that AI, at once, and its log says so. It happens once per task; without a key, offline or past the day's limit, the task fails as before. Training and study stay on the local AI.
- **Claude's limits**: the steps a day (300 by default, 10 to 5,000), today's steps and tokens on the *Who does it* tab, and the model (Brain 1's when it's on Claude, else the recommended one). Without a key, in Offline mode, or past the limit, the work is done by the local AI and the task's log says why; near the limit Claude writes its answer with what it has. Work Claude did isn't checked by Brain 1 again. Claude works with every feature at once, thinks as it needs (adaptive thinking), reads PDFs and pictures you give the task, and its instructions and tools are cached between steps to cost less.

### ✨ Any feature, any time

A task starts with the tools it seems to need (a local model works better with few to choose from). With **The team may use any feature, any time** (on by default), the agent can turn on **any other feature in the middle of the task** with one call (`use_feature`): the browser, your accounts, the terminal, Local Web, your documents, pictures, the team library, teammates, page watching, earnings, publishing, your apps. Its tools are there from the next step on. The new abilities (**🧭 Chrome**, **🔑 Accounts**, **⌨️ Terminal**, **🗺️ Local Web**) are switches in each agent's Abilities like the others. The team's commands in the terminal ask you first (or run by themselves, if you choose; risky ones always ask) and show in the ⌨️ Terminal page with the agent's name.

## 🔌 Connections: everything the agents can use

Press **🔌 Connect** on the rail (or `K`, or **⚙️ Settings › Connections**) to see everything the agents are connected to, on one screen. It's also the third step of the setup. Only the AI is required; each of the others gives the agents a new way to work for you. Every card shows whether it's connected, and most have a **Test** button that tries it for real.

| Connection | What it does | How to connect |
|---|---|---|
| 🧠 **Local AI** | What the agents think with | Ollama on this PC, started by Agent HQ, or another local AI app, see *The local AI* above |
| 🔎 **Web research** | How agents search the internet | **Built-in** (free, no key), or more reliable results with a free [Brave Search API](https://brave.com/search/api/) or [Tavily](https://tavily.com) key. If a key stops working, the built-in search takes over. **Offline mode** turns research off. |
| 🔔 **Phone notifications** | A message when work is done, fails or they need you | An ntfy.sh, Discord, Slack or Telegram link, see [Phone notifications](#phone-notifications) |
| 📤 **Publishing automation** | Lets agents post to your accounts | A webhook from [Zapier](https://zapier.com), [Make](https://www.make.com) or [n8n](https://n8n.io), see below |
| 📁 **Work folder** | A copy of every file the agents make, one folder per agent | The full path of a folder, for example in OneDrive, Google Drive or Dropbox, so the files reach all your devices |
| ⚒️ **Your apps** | Programs and scripts the agents may run | Opens an agent's Apps tab, see [Giving an agent your own apps](#giving-an-agent-your-own-apps) |
| 📱 **Phone and iPad** | Run the HQ from your other devices | Shows the QR code, see [Play on your iPad](#play-on-your-ipad) |
| 🚀 **Start with Windows** | Agents keep working after a restart | One switch (Windows package): Agent HQ starts minimized when you sign in |

**The publishing automation** is how the agents can publish without ever seeing your passwords. Make an automation that starts with a webhook ("Webhooks by Zapier › Catch Hook", Make's "Custom webhook" or n8n's "Webhook" node), paste its link in the card and press **Test**: your automation receives a test post. Then add the steps that post to your accounts (Instagram, X, LinkedIn, Pinterest, WordPress, Etsy, a Google Sheet…). Agents with the **📤 Publishing** ability then get a `publish` tool, and each post arrives as JSON:

```json
{ "app": "agent-hq", "agent": "Echo", "agentId": "echo", "channel": "instagram", "title": "…", "text": "…",
  "link": "…", "hashtags": "#… #…", "image_prompt": "…", "schedule_at": "2026-11-02T09:00", "task": { "id": "…", "prompt": "…" } }
```

Choose **Ask me first** (the default) and every post waits for your OK as a question in the banner, or **Publish automatically** once you trust them. Switch it off for an agent in its **Abilities**.

## Giving tasks

Click an agent on the map or in the side panel and type the task. While the agent works, its answer appears in the task view as it's being written. Open **More options** to choose:

- **Priority**: *Normal*, *High* (⬆️) or *Urgent* (🔥). An agent always picks its most urgent waiting task first. You can change the priority of a waiting task in its view.
- **Repeat**: *Just once*, or *every 15 min / hour / 6 hours / day / week*, or at a set time: *every day*, *weekdays* or *every week on a set day*, for example "every weekday at 08:30". Each run receives the previous result, so the agent can report only what changed. Good for news monitoring, price tracking and daily briefings.
- **Start later**: a date and time for the task to start.
- **Hand-off chain**: *Then hand the result to…* another agent with its own instructions, up to three more steps. For example: Nova researches → Quill writes a blog post from the research → Echo turns it into social posts. Each step starts when the one before finishes, with its result.
- **Templates**: *Save as template* keeps a task you give often; pick it next time from the template list. Delete templates in ⚙️ Settings.

Each agent works on one task at a time; all ten work in parallel. Results show up in the task view, and longer deliverables are saved as files in the agent's **Files** tab (stored in `data/workspace/<agent>/`). To give an agent a break, tap **💤** in its view: a resting agent goes to bed and takes no new tasks until you wake it with **☀️**.

### Giving an agent files

Open an agent, go to the **Files** tab and tap **Add files**. Any file can be added. The agent reads all of its files with every task. For example, give Ledger your bank statement PDF, give Pixel photos of a room you want to redecorate, or give Byte a .zip of a project. An agent can have up to 20 files, of up to 100 MB each.

| File | What the agent gets |
|---|---|
| Photos (JPG, PNG, GIF, WebP) | The picture itself, with a model that can see pictures (the Local AI page marks them 👁️). Other models get the file's name |
| PDF | Its text, page by page: Agent HQ reads PDFs itself (Turkish letters, compressed and copy-protected PDFs included). A scanned PDF (pages that are pictures) or one that needs a password to open is named, with why |
| Word, Excel, PowerPoint (.docx, .xlsx, .pptx) and OpenDocument | Their text. Excel sheets become tables |
| Text and code (.txt, .csv, .json, .md, .py, …), and any other file that contains text | The text |
| **.zip** | Its list of files, and every file inside it read as above (up to 500 files and 200 MB unpacked) |
| Anything else (audio, video, programs, .rar, HEIC photos) | The file's name, size and what kind of file it is, so the agent knows it's there |

Zips are unpacked in memory only: nothing inside them is saved or run on your PC. Old Office formats (.doc, .xls, .ppt) and RAR/7-Zip archives can't be read: save them as .docx/.xlsx/.pptx or .zip.

### Files for one task

A file that only matters for one task goes with the task instead: **📎 Add files** under the task box (on the Team page and in an agent's view), or drop the files on the box, or paste a screenshot into it. Each file is sent as soon as you pick it and shows as a chip (a small picture or an icon, its name and size, ✕ to take it back); up to 10 files of up to 100 MB each, read the same way as in the table above. The agent reads them before its own files, and they stay with that task only: its sub-tasks (a whole-team project), follow-ups and the next steps of a hand-off chain get them too, and a repeating task has them every time. The task shows them under its text (📎 in the list); click one to look at it. Stored in `data/task-files/<box>/`; they go within the hour after the task is deleted. A file picked but never sent is deleted after a day.

### Choosing each agent's model

In ⚙️ **Settings** (or the **🖥️ Local AI** page) pick the team's model. To give one agent another model, or another local AI app, use that agent's **AI brain** tab: for example a bigger model for Sage's plans and a small, fast one for Scout's daily radar. The models list shows only what's downloaded on this PC, with its size; the Local AI page says which ones fit your memory.

**Thinking** sets when a model that can think first (like Qwen 3 or Gemma 4) does so: *Plan first, then work* (the default) thinks at the start of a task and answers the steps after it straight away; *Think before every step* is the most careful and the slowest; *Answer straight away* is the fastest. Models that can't think ignore it.

### What agents can do

- 🔎 **Search the web** and 🌐 **read web pages** (built-in DuckDuckGo/Bing search and a page reader, or Brave/Tavily with a free key; **Offline mode** turns them off)
- 🔔 **Watch a web page**: in a recurring task ("tell me when the price on this page drops"), the agent sees exactly which lines changed since the last check
- 📝 **Save, read and list files** in their own workspace
- 📚 **Read and write the team library**, documents the whole team shares (see below)
- 📨 **Delegate** part of a task to a teammate, then ⏳ **wait for their results** and use them. Sage, the strategist, is good at splitting big goals across the team.
- 🧠 **Remember** things about you for later tasks
- 🧮 **Calculate** exactly (sums, percentages, loans, unit prices) instead of guessing
- ❓ **Ask you a question** when they can't decide alone (see below)
- ⚙️ **Run your own apps** (`.bat`, `.exe`, …) that you added in their **Apps** tab
- 📂 **Search and read your documents**: the folders you chose in the Library (see *Your documents* below)
- 🎨 **Make pictures** with the image AI on this PC (see *Pictures* below)
- 🧭 **Use your Chrome** and the accounts signed in there, 🔑 **call APIs with your keys**, ⌨️ **run commands** in the PC's terminal (asking you first) and 🗺️ **search Local Web** (see *Chrome and your accounts* above); and turn on any of these in the middle of a task when it needs them

Each agent's **AI brain** tab has an **Abilities** list: switch off what you don't want that agent to do, for example the web for an agent that should only work from your files.

### Questions for you

When an agent needs something only you know ("Which color should the logo be?"), it asks. A **❗** appears above it at the quest board, a banner shows the question, and the task waits. Answer in the banner or the task view, by tapping one of the suggested answers or writing your own, and the agent carries on with it. If you don't answer within 24 hours (change this in ⚙️ Settings), the agent continues without your answer and says what it assumed.

### The team library

**📚 Library** on the rail holds documents the whole team shares, written in Markdown: facts about your business, your brand voice, product details, research to reuse. Agents look things up there when a task needs it and save what they learn for their teammates. Add, edit and delete documents yourself too. They're stored in `data/library/`.

### Quest log, records and trophies

- **📜 Quest log** lists every task of the whole team. Filter it (active, needs you, done, failed, recurring), pick one agent, or search all tasks and answers. Clear finished tasks there or in an agent's task list.
- **📊 Records** shows the last 30 days: tasks done per day, the AI's tokens and time per day, the success rate and each agent's totals, also as a table.
- **🏆 Trophies**: the guild wins 26 trophies along the way, like *First Quest*, *Chain Reaction*, *First Coin*, *On Target*, *Practice Makes Perfect*, *Deep Diver*, *Mission Complete* and *Living Legend*.

### 📂 Your documents

**📚 Library** › *Your documents* takes folders of your own documents: PDFs, Word, Excel, PowerPoint, OpenDocument, text, Markdown, CSV and web pages. Write a folder's path (or tap one of the usual ones, such as Documents) and **Add the folder**: Agent HQ reads every document in it and its subfolders into a word index on this PC (`data/documents.db`), a page at a time. The agents then **search them and read them by themselves** when a task is about your documents ("What's the deposit in my rental contract?", "Sum up last quarter's invoices"), and say which document and page each fact comes from. It works without the internet.

- The documents are only read, never changed, and never leave the PC. Hidden folders, temporary Office files and program folders are skipped.
- The folders are checked when Agent HQ starts, every 15 minutes and with **Scan again**: new and changed documents are read, deleted ones forgotten. A folder on a drive that isn't plugged in keeps its documents until the drive is back.
- Reading happens in the background, one document at a time, so the app stays quick.
- **Couldn't be read** lists the scanned PDFs (pictures of pages, no text), the ones that need a password, and any that are damaged.
- The search box on the page finds the same as the agents do, and opens each document at the right page.
- Up to 10 folders and 20,000 documents. Switch it off for an agent in its **Abilities** (📂 Your documents).

### 🎨 Pictures

Agents can make real pictures with an **image AI on this PC**, the way the local AI writes their text. Install a free image app and start it:

- **ComfyUI** (the desktop app from comfy.org), at `http://127.0.0.1:8188`, or
- **Stable Diffusion WebUI**: Forge, AUTOMATIC1111 or SD.Next, started with `--api`, at `http://127.0.0.1:7860`.

Agent HQ finds it by itself (checking again every few minutes) and uses the model you downloaded in it. **🔌 Connections** › *Pictures* shows what it found, lets you pick the model or another address, and makes a **test picture**. From then on **Pixel** can always make pictures, and every other agent when a task asks for one (a cover, a product mockup, a social post, a logo idea). The picture is drawn at the size its model is made for (SDXL 1024 px, SD 1.5 512 px; square, portrait, landscape, 9:16 or 16:9), with few steps for quick "turbo" models, saved as PNG in the agent's **Files** (and your work folder), and shown on the result. While it draws, the agent sits at its desk with 🎨. Nothing goes online. A graphics card with 8 GB or more makes it quick; on a processor it takes minutes.

(Ollama's own image generation is only on macOS so far and has no documented API for apps, so Agent HQ uses ComfyUI or the WebUI.)

### 💬 Chat with your local AI

**💬 Chat** on the rail (or `Q`) is a chat with the local AI on your PC, the way a chat with Claude looks. Pick any local AI app and model at the top: the team's, the ones in **🧩 Local AIs**, or one **🔍 Search this PC** just found (Ollama, LM Studio, llama.cpp, Jan, vLLM, KoboldCpp… anything that speaks Ollama's API or the OpenAI protocol).

- The answer is written in as it comes, with Markdown, tables and code blocks (each with a copy button).
- **💭 Thinking**: models that can think first (Qwen 3, DeepSeek R1, Gemma…) show their thinking as they think; it folds into *Thought for 6 s* once the answer begins, and opens with a click. Switch it off for quicker answers. Thinking sent in its own field (Ollama, LM Studio, llama.cpp) and inside `<think>` tags both work.
- **🧭 Chrome** (on by default, only on this PC): the AI uses your Chrome and accounts in the chat's own tab. Each step is a card (*Opened…*, *Clicked [5]*, *Typed into [3]…*) with the page's title and what the AI saw; a click that sends, posts, buys or deletes asks you first (**Allow** / **Don't**). 👁 opens the tab's picture on the Accounts page.
- **👥 Team** (on by default): the chat's AI gives your agents tasks (`team_task`: an agent, the task, the local AI or Claude, in your Chrome or not), sees what the team does (`team_tasks`) and reads a task's result (`team_result`), the same tools Claude Code has. Each one is a card in the chat (*Gave Quill a task…*). Ask it *"have Nova research this and tell me when it's done"*.
- **⌨️ The terminal**: with *Terminal: ask me* (the default), the AI can ask to run a command on the PC. You see the command and why, and choose **Allow**, **Always allow in this chat** or **Don't run**; its output is shown, the AI reads it and carries on. *Terminal: just run* runs them without asking, except risky ones (deleting many files, formatting, shutting down, piping a download into a shell), which always ask. *No terminal* switches it off. Models that can't use tools answer in words.
- Copy, read aloud, **Again** (a new answer), **Stop**; chats are kept in `data/chats/`, named after their first message, and can be renamed or deleted.
- Only the PC itself can let the AI use the terminal: a message sent from the iPad gets no terminal, and commands can't be allowed from another device.
- **⌨️ Terminal** at the top opens the PC's terminal under the conversation: the same one as the Terminal page (below), so you see the AI's commands run there and can type your own.
- **🌐 Local Web** (on by default): the AI can search the articles downloaded to this PC, your documents and the team library, and read a page. Its searches show as cards with their results, and the pages it names in its answer are links that open them in Local Web.
- **🖼️ Pictures**: ask *"draw a fox in the snow"* and the AI makes it (`make_picture`, square, portrait, landscape, 9:16 or 16:9) with the image AI on this PC, or with **Gemini**'s image model when there's none and a Gemini key is added. The picture shows in the chat (click to open it), is kept with the chat's files, and the AI is told it's there. Claude and Gemini in the Chat can do it too.
- **📎 Files**: the 📎 button (or a drop, or a pasted screenshot) sends files with a message, up to 10 at a time; a message can be only files. Text, PDFs, Office files and zips are read into the message, as for the agents; pictures go to a model that can see them (the pictures of the latest 3 messages with pictures go with every answer, older ones are named), and a model that can't see is told their names. An app whose model refuses pictures is asked again without them, and remembered. Claude Code gets the files' paths and reads them itself. The files show above the message (click to open), are kept in `data/chat-files/<chat>/`, and go when the chat is deleted.

### ✳️ Claude Code in the Chat

Pick **Claude Code** at the top of 💬 Chat and you talk to Anthropic's coding agent, running **on this PC** with your Claude API key (the one Brain 1 uses: connect Claude in 🎓 Training first). It writes code and whole projects, runs commands, installs programs, edits any file your user account can, searches the web, and drives Agent HQ itself through its local API (it can give the agents tasks and read their results). Its words stream in as it writes, its thinking shows, and every tool it uses is a card in the chat: the command or file, and what came back. Each message shows what it cost (`$0.0123 · 3 steps · 12 s`); it is billed to your Claude account.

- **What it may do** (per chat, at the top): **Full control** (the default: everything without asking, as your user account; ⏹ stops it at once), **Edits freely, asks for commands**, **Asks before commands and edits**, or **Only reads and plans**. When it asks, the card shows **Allow**, **Always** (that tool, in this chat) and **Don't run**; only this PC can answer, and Claude Code only works from this PC. (Run as root, as on some Linux servers, Claude Code allows no full control: there it changes files by itself and asks before commands.)
- **📜 The manifesto** (on by default, the 👁 button shows it): before Claude Code starts, it's told what Agent HQ is, where everything is on this PC, what runs right now (the local AI and its models, the agents and their tasks, Brain 1, Brain 3), how to drive Agent HQ through its API (in PowerShell on Windows, curl elsewhere), and what it can and can't do here (no screen or mouse control; don't stop Agent HQ, delete its data or touch its app folder unless asked; never reveal the keys). It works faster that way, knowing the system. It's made anew for every message, from the live state, and added to Claude Code's own instructions; switch it off with 📜.
- **Getting it**: Claude Code's program isn't part of Agent HQ's download (it's about 400 MB, and it's Anthropic's software, under Anthropic's terms). The first time, **Get Claude Code** downloads it from Anthropic's official npm package for this system (`@anthropic-ai/claude-agent-sdk-<system>-<processor>`, about 130 MB), checks it against the SHA-512 the npm registry publishes, and keeps it in `data/claude-code`. A Claude Code already installed on this PC is used instead.
- **Agent HQ's own tools** (`mcp__hq__…`, in every mode): your **Chrome** in the chat's own tab (`browser_open`, `browser_read`, `browser_click`, `browser_type`, `browser_press`, `browser_scroll`, `browser_back`, `browser_screenshot`), your **accounts** (`accounts_list`, `account_api` with your keys, which it never sees), **Local Web**, your **documents** and the **team library**, and **the team** (`team_task` gives an agent a task on the local AI or on Claude, `team_tasks`, `team_result`). A click that sends or buys asks you in the chat first. They come from a small MCP server of Agent HQ's (`server/hq-mcp.js`) that asks Agent HQ for each call.
- One conversation is one Claude Code session: each message goes on with it (`--resume`), so it remembers what it did. Under the hood it's Claude Code's print mode (`claude -p --output-format stream-json`); asking first goes through a small MCP server of Agent HQ's (`server/cc-approve.js`, `--permission-prompt-tool`).

### ✳️ Claude and Gemini in the Chat

Pick **✳️ Claude** or **✦ Gemini** at the top of 💬 Chat (or **Chat with Claude** in a new chat's welcome) and you talk to them online with your own key, in the same chat as a local AI's: the thinking as it comes, Markdown, and **every tool**: ⌨️ the terminal (each command asks first, as always), 🌐 Local Web, 🧭 your Chrome (a click that sends asks first) and 👥 the team. Files work too: their text goes into the message, and the pictures of your newest messages go to the model, which sees them.

- The model is picked at the top (each one your key may use); with none picked, the one the team's work uses.
- Each answer counts in Claude's or Gemini's day on the *Who does it* tab, but the day's limit doesn't stop a chat: it's for the team's work. Without a key, or in Offline mode, the chat says so.
- It reads the whole conversation back, whoever wrote the earlier answers (a local AI too), with the commands and pages it used; switch the AI in the middle of a chat and the next one knows what was done.
- In the 🖥️ **Agent HQ window** type `/ai claude` (or `gemini`, `brain1`, `local`), and on any terminal `agent run claude`.

### 🧠 Brain 1 in the Chat: what's going on, analysed

Pick **🧠 Brain 1** at the top of 💬 Chat and you talk to Agent HQ's own brain on Claude or Gemini (with your key; pick the model at the top). It sees everything in Agent HQ and reports on it: which agents work on what, what's queued, what failed and why, what waits for you, the local AI and its models, Claude's and Gemini's work today, the Money engine and its income, the studio's channels and videos, Chrome and your accounts. Ask *"what's going on?"*, *"why did Quill's task fail?"* or press **📊 Full report** for the whole picture with problems and next steps.

- It reads with its own tools (`hq_overview`, `hq_tasks`, `hq_task`, `hq_activity`, `hq_screen` for any screen's checks, `hq_studio`), each one a card in the chat, and thinks as it goes (the thinking folds away).
- It can act through the team: give an agent a task, see the team's tasks and read a result (the same 👥 team tools as the chat).
- **It does things too, each one asked first**: try a failed task again (`hq_retry_task`), cancel one (`hq_cancel_task`), let an agent rest or wake it (`hq_agent_rest`), start, stop or run the Money engine now (`hq_engine`), have a studio channel make a video (`hq_studio_video`), and choose who does the team's work (`hq_default_worker`). Each shows as a card with the question (*"Try Quill's task again?"*) and **Allow** / **Don't**; only this PC can answer, and a message from another device gets no such tools.
- **📰 Morning report**: tick **Every morning** under the Brain 1 picker and choose the hour. Each day at that time Brain 1 writes a short report (what was done, what failed and why, money and the studio, what waits for you, what to do today) in its own chat, *Brain 1's reports*, and sends its first lines to your phone when phone notifications are set up. It never acts by itself in it.
- **🧠 Effort** next to *Full report*: how hard Brain 1 thinks, the same setting as in its window (see *Two brains* above).
- Each step counts in Brain 1's day. Without a key it says where to add one; the local AI's chat offers **🧠 Brain 1** when one is there.

### 🌐 Local Web

**🌐 Local Web** on the rail (or `Z`) is a search engine over what's downloaded to the PC, with the look of a web search: the articles of the offline library (Wikipedia, WikiVoyage, medical and repair guides… downloaded in 🛡️ **Bunker**), your documents and the team library. Nothing you search leaves the PC.

- The front page has one big search box, the packs you have and their article counts, **All articles** (every article, pack by pack) and **Random article**.
- Results show each page's site and address (`en.wikipedia.org › wiki › Water purification`) and a snippet with your words in bold; **All / Articles / Your documents / Team library** narrow them down. Turkish works without Turkish letters ("yanik" finds "Yanık").
- A result opens as a clean page, with its headings and lists and **its links leading to the other downloaded articles**, so the library can be browsed like the web; **Back** goes back. The menus, footers and references are left out, and nothing in a page can run in the app.
- **Ask the chat about this page** hands the page to the chat, which reads it and sums it up.

### ⌨️ Terminal

**⌨️ Terminal** on the rail (or `X`) runs commands on the PC, for any adjustment: `ollama list`, `ollama ps`, `nvidia-smi`, environment variables, ports. Commands run in PowerShell on Windows (bash elsewhere), each in the folder the last one ended in, so `cd` carries over. The output comes in as it's written; `↑`/`↓` bring back earlier commands, `Ctrl+C` (or **Stop**) stops one, `Ctrl+L` clears. There's no keyboard input: a program that waits for typing ends instead of hanging. It works only on the PC itself, never from another device.

The chat and the Terminal page share **one terminal**: the same folder (a `cd` you type is where the AI's next command runs, and the other way round) and one list of what ran, kept across reloads. The AI's commands show up in it, marked with the chat they came from (a click opens that chat), and the AI sees the newest commands you ran, so you can ask it *why did that fail?*. **💬 Ask** on any command puts it and its output in the chat's box.

### 🎙️ Voice

- **Say it instead of typing it.** Every task box has a 🎤: what you say is written into the box.
- **Voice command:** press `J` (or 🎤 in the top bar) and say an agent's name and the task: "Nova, find the best-selling planners this month" (or in Turkish, "Nova'ya bu ay en çok satan ajandaları bul"). The task is shown to check, then **Send**. With no name it goes to the agent on screen, or to the whole team.
- **Read aloud.** 🔊 on every result reads it with the voices installed on the PC (Turkish ones included), without the formatting.
- ⚙️ **Settings › Voice**: the voice and speed, read finished work and agents' questions aloud by themselves, a slightly different voice for each agent, and whether Edge's online voices may be used. These settings are each device's own.

Listening uses the browser's speech recognition: Edge and Chrome send the sound to their makers' speech services to turn it into text, so it needs the internet and is off in **Offline mode**. Reading aloud works offline with the PC's own voices. Agent HQ never records anything.

### Phone notifications

In ⚙️ **Settings › Phone notifications**, paste a link and your phone gets a message when a task finishes, fails or an agent has a question (choose which):

| Service | Link |
|---|---|
| [ntfy](https://ntfy.sh) (free app, no account) | `https://ntfy.sh/<a-topic-name-only-you-know>` |
| Discord | A channel's webhook URL |
| Slack | An incoming-webhook URL |
| Telegram | `https://api.telegram.org/bot<token>/sendMessage?chat_id=<your-chat-id>` |
| Anything else | Gets JSON: `{event, title, text, task}` |

**Send a test** checks the link right away.

**📊 Summary of the day**: tick it and pick a time (20:00 unless you change it), and once a day you get one message with what the team did: tasks done and failed, what finished today, results you haven't opened, questions waiting for you, the money you recorded today and this month and your monthly goal. **Send it now** sends today's right away. If the PC was off at that time, it comes as soon as Agent HQ runs again that day.

### Backup and restore

**⚙️ Settings › Backup › Download backup** saves everything in one `.zip`: tasks and results, settings, apps, templates, the agents' memories, the files they made and the library. Tick the boxes to also include the files you gave the agents, and your keys and links (web search keys, the notification and publishing links). **Restore a backup** loads such a zip, here or on another PC. The agents stop for a moment, then carry on from the backup. Keys and links you've already set on this PC are kept. The models themselves aren't in the backup: Ollama keeps them, and the setup downloads them again on a new PC.

### Sound and keyboard

**🔇** in the map controls turns on sound: a quiet dungeon ambience with crackling torches, and chimes when tasks finish, agents level up or ask you something. Press **?** for help. Shortcuts:

| Key | Does | | Key | Does |
|---|---|---|---|---|
| `/` | Write a task | | `F` | Follow the open agent with the camera |
| `1` … `0` | Open agent 1 … 10 | | `+` `−` | Zoom |
| `Esc` | Go back | | `C` | Show the whole map |
| `L` | Quest log | | `M` | Sound on/off |
| `B` | Library | | `N` | Minimap on/off |
| `R` / `T` | Records / Trophies | | Arrow keys | Move the map |
| `E` | Money engine | | `K` | Connections |
| `D` | Finished work | | `U` | Upgrade the local AI |
| `H` | The team | | `W` | Live |
| `I` | Missions | | `S` | Research Lab |
| `P` | Training | | `A` | AI usage |
| `G` | Bunker | | `V` | Looks |
| `J` | Voice command | | `?` | Help |

### AI debugger

When a task fails (or the result isn't what you wanted), open it and tap **🐞 Debug with AI**. The debugger reads the task, its activity log, the error, the result, the agent's AI settings and its apps, and explains **what happened**, **why** and **how to fix it**: a setting to change, a fix for your `.bat` file, or a better way to word the task. When rewording would help, it suggests new task text that you can edit and run with **Run again with this**.

It uses Brain 1 when it's connected, else Claude or Gemini when the team's work goes to it by default (Accounts › Who does it), else the team's model from ⚙️ Settings, not the agent's own, so it still works when an agent's own model or local AI app is the problem. It also sees how the local AI is doing right now (running, loading, which models are downloaded). The report is saved with the task.

#### 🐞 Debug with AI on every screen

Most screens have a **🐞 Debug with AI** button at the top: the Local AI page, the team, each agent, Live, Finished work, the Quest log, the Money engine, Missions, the Research Lab, Training, AI usage, the Library, Records, Connections, Settings and the Upgrade. Press it and:

1. **Agent HQ checks the screen itself** first, in a second: for example a resting agent with tasks waiting, failed tasks and what they failed with, the local AI not running or its model missing, Offline mode blocking research, an empty *Tell the agents about you*, a model that reads more text than it can, an exam question the model gets wrong, an app file that isn't there any more. Each problem has its fix one click away (*Wake Echo up*, *Try failed tasks again*, *Download qwen3:8b*, *Switch Offline mode off*, *Start the Money engine*, *Run the exam*, *Open the Local AI*…).
2. **Then the AI reads it all** (Brain 1 when it's connected, else the AI on this PC) (what the screen shows, the checks, recent errors, and for the Local AI the end of Ollama's log) and explains **what's happening**, **the problems** (also ones the checks missed) and **how to fix them**, step by step, in your language, with fix buttons of its own.

The checks work even when the local AI doesn't: then the window says why the AI part is missing. One debug runs at a time (the model has one thing to think about); the last report of each screen is kept, so it's still there when you come back.

### Giving an agent your own apps

Agents can run programs you made, like a `.bat` file that posts to social media or exports a report. Open the agent (for example Echo, the marketer), go to the **Apps** tab and tap **Add app**:

- **Name** and **What it does**: the agent reads these to decide when and how to use the app. Say what arguments and input it expects and what it prints.
- **Full path to the file**: in File Explorer, hold Shift, right-click the file, choose **Copy as path** and paste it.
- **Test** runs the app right there with the arguments and input you type, and shows what it printed.

Windows apps can be `.bat`, `.cmd`, `.exe` or PowerShell `.ps1` files (on macOS/Linux, any executable file). When the agent runs one, the app gets:

| What | How the app reads it |
|---|---|
| Arguments the agent picks | `%1`, `%2`, … (`%~1` without quotes) |
| Text the agent sends (a post, an email, a list) | Standard input (`set /p TEXT=`), the `AGENT_INPUT` environment variable, or the file named by `AGENT_INPUT_FILE` (best for long text) |
| Where to save files for the user | The folder in `AGENT_WORKSPACE`: files saved there show up in the agent's **Files** tab |
| Who is running it | `AGENT_NAME`, `AGENT_ID` |

The app runs in its own folder. Everything it prints, and its exit code, goes back to the agent. It's stopped if it runs past its time limit (10 minutes by default) or the task is cancelled.

A minimal example:

```bat
@echo off
rem post.bat  platform  (the post text comes on standard input)
set /p TEXT=
echo Posting to %~1: %TEXT%
rem … your own code …
echo Done: https://example.com/post/123
```

Only add programs you trust: the agent runs them without asking each time, with input it chooses, also while you're away. For safety, command shells and script runners (cmd, PowerShell, Python, …) can't be added, apps can't be inside the `data` folder (agents can write there), and arguments for `.bat`/`.cmd` files can't contain `" % ! ^ & | < >` (cmd would treat them as commands); the agent is told to send such text as input instead.

### Working together and remembering

These ideas come from earlier multi-agent projects: Stanford's *Generative Agents* (memory), *AI Town* (agents chatting in a shared space), and *ChatDev*, *MetaGPT* and *CrewAI* (a team that splits a project into roles).

- 👥 **Team projects**. In **Quick task**, choose **Whole team**. Sage plans the project, hands parts to the right teammates (they work in parallel), waits for their results and combines everything into one deliverable.
- 🧠 **Memory.** Each agent keeps a notebook: a line for every finished task, your 👍 / 👎 feedback, plus anything it decides to `remember` about you (preferences, goals, facts). The notebook goes into every task, so agents get better at working for you. When it gets full, old task lines go first and what you taught the agent stays. Read or edit it in the agent's **AI brain** tab.
- ✍️ **Better answers.** Agents plan bigger tasks, check their work against the task before answering, and deliver it in the same shape every time: a title, a short summary, the deliverable, then the next steps and sources. If an agent uses up its steps (Settings › max steps), it writes the best answer it can with what it has instead of failing; a very long answer that hits the length limit carries on where it stopped.
- 💬 **Replies.** Under every finished result, write a reply ("make it shorter", "turn it into a table") and the same agent continues from its earlier answer.
- ⭐ **Levels.** Agents level up as they finish tasks; the level shows on their name tag and card.
- 💡 **Ideas.** Each agent suggests example tasks that fit their role. Tap one to fill in the task box.
- 📋 **Copy** any result, or **download** it as Markdown.
- 🔔 **Notifications**. When a task finishes while the tab is in the background, your browser shows a notification (if you allow it).
- 🍺 Agents who meet in the tavern or the great hall chat for a moment.

Agents can't run code (other than the apps you give them), spend money, send emails (only the notifications you set up, to you), or touch files outside their workspace and the team library. The page reader also refuses to open local or private-network addresses, so a malicious web page can't make an agent reach into your computer or home network. If you want more abilities, add tools in `server/tools.js`.

## 📬 Finished work: see what your agents delivered

When an agent finishes, you see it right away:

- a message at the bottom with what it delivered and an **Open** button (and a desktop or phone notification, if you turned those on);
- a glowing 📜 scroll over the agent's head on the map, a 📬 badge on its card, and a counter on **📬 Results** on the rail, until you open the result;
- **New results** at the top of the team list.

**📬 Finished work** (📬 Results on the rail, the `D` key, or the *done* counter in the top bar) lists everything the team delivered, newest first and grouped by day. Each result is a card with its title, a short summary, the next steps and the files the agent made. Search them, filter by *New*, *All*, *⭐ Starred*, *Money engine* or *Problems* (tasks that couldn't finish), or by agent, and **Mark all as seen**. Fixed what stopped them (a model, the local AI, a link)? **↻ Try all again** under *Problems* sends every failed task back to work at once. Long lists show the newest first, with **Show more** for the rest. **Download all (.zip)** saves every result as a Markdown file, one folder per agent. The Money engine screen also shows each sector's latest result.

Open a result and you get:

- the title and summary on top, then **✅ Your next steps** as a checklist you can tick off (it's saved, and ticking them all wins a trophy);
- the files the agent made in this task, one tap to open;
- **📖 Read** for the whole result in a large reader, **Copy** and **Download**;
- **👍 / 👎**: tell the agent what you liked or what should be better. It remembers this in its notebook and follows it in the next tasks. After a 👎, **Ask … to redo it** sends your feedback straight back as a follow-up;
- **⭐ Star** a result to keep it: starred results are never cleared or removed to make room (Agent HQ keeps the newest 600 tasks; results you haven't opened yet are kept too, up to 1,200 tasks in all);
- **Earlier results**: recurring tasks (and the Money engine's daily jobs) keep their last 30 results, so yesterday's article or last week's plan is never overwritten. Search finds them too.

## Running 24/7

The agents work for as long as the server runs, including when the browser is closed. Tasks and results are saved to `data/` within a second of changing, so after a restart everything picks up where it left off. Agent HQ also keeps a safety copy of the tasks (hourly) and the settings: if a file is ever damaged, for example by a power cut in the middle of saving, it's set aside and Agent HQ carries on from the copy instead of starting empty.

When the AI stops answering (Ollama closed, the internet down, the AI service busy), a banner says so; waiting tasks try again by themselves, and the banner goes away once work finishes again.

On Windows, turn on **🔌 Connections › Start with Windows**, and set sleep to *Never* (Settings › System › Power › Screen and sleep). On Linux, `./agent-hq start --no-open` runs it in the background; to start it again after a reboot, or to run it from source, use pm2 or Docker:

```bash
# pm2
npm install -g pm2
pm2 start server/index.js --name agent-hq
pm2 save && pm2 startup        # start again after reboots

# or Docker
docker build -t agent-hq .
docker run -d --restart unless-stopped -p 127.0.0.1:3000:3000 -v agent-hq-data:/data \
  --add-host=host.docker.internal:host-gateway agent-hq
```

In Docker, run Ollama on the host (or in its own container) and set the local AI's address in ⚙️ Settings to `http://host.docker.internal:11434`.

Use **⏸ Pause all** in the top bar to stop all work immediately. Work that's in progress goes back into the queue. Recurring tasks keep your PC busy every time they run, so give them sensible schedules.

**🕘 Work hours** (⚙️ Settings › Work hours): let the team work only in the hours you choose, for example 09:00 to 18:00, or at night while you don't use the PC (22:00 to 07:00 works too). Outside them a 🌙 banner says the team is resting and when it starts again; new and scheduled tasks wait, work already running finishes, and **urgent** tasks still start right away (so do the parts of a team project that's already running).

## Configuration

| Env var | Default | Meaning |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `HOST` | `127.0.0.1` | Interface to listen on. iPad mode (📱 › Open to this Wi-Fi, `npm run ipad` or `--lan`) uses `0.0.0.0` so other devices on your Wi-Fi can connect. |
| `ACCESS_TOKEN` | auto | Access code required when `HOST` isn't localhost. If unset, one is generated and saved in `data/access-token`. |
| `AGENT_HQ_URL`, `AGENT_HQ_KEY`, `AGENT_HQ_CA` | | The `agent` command: another computer's Agent HQ, a key for it, its certificate authority's file |
| `AGENT_HQ_PASSWORD` | | `agent login` without asking for the password |
| `AGENT_HQ_CONFIG` | `~/.agent-hq` | Where the `agent` command keeps the servers it signed in to |
| `DATA_DIR` | `./data` | Where tasks, settings and agent files are stored |
| `OLLAMA_MODELS` | Ollama's default | Where Ollama keeps its models, also used for the free disk space check |
| `TRAIN_IDLE_MINUTES` | `20` | How long an agent has nothing to do before it trains itself |
| `HQ_CLAUDE_URL`, `HQ_GEMINI_URL` | the services' own | Other addresses for Claude and Gemini: Brain 1, the team's work, the studio's media (a proxy, or a test server) |
| `HQ_OWN` | on | `off` switches our own AI off entirely |
| `HQ_CHROME_BIN` | the first found | The browser Agent HQ starts for the team (Chrome, Edge, Brave or Chromium) |
| `HQ_CHROME_FLAGS` | | More command-line switches for that browser (e.g. `--no-sandbox` on a test machine) |
| `HQ_FFMPEG_BIN` | the first found | The ffmpeg the studio makes its videos with |
| `HQ_STUDIO_START` | the sites' own | One page the studio's posting opens instead of the sites' upload pages (for tests) |
| `HQ_OWN_THREADS` | half the cores: at most 4, or 32 on a PC with 16 cores or more (and a quarter of the memory ÷ 512 MB) | Processor cores our own AI learns on (at most 64) |

## Languages

The interface ships in **English** and **Türkçe**. Agents answer in the selected language. To add a language:

1. Copy `public/locales/en.json` to `public/locales/<code>.json` and translate the values.
2. Add the code to `LANGUAGES` in `public/js/i18n.js`, and to `LANGUAGE_NAMES` in `server/runtime.js` so agents reply in it.

## Project structure

```
server/
  index.js      HTTP server, REST API, live updates (Server-Sent Events)
  runtime.js    24/7 scheduler: runs each agent's queue, recurring tasks, retries, waiting for the
                local AI, and the self-improvement loop (reviews, playbooks, the weekly exam)
  host.js       The local AI host: starts Ollama with Agent HQ and keeps it running, setup,
                downloads, loading models into memory, hardware, the doctor
  providers.js  Talking to the local AI: Ollama's API and OpenAI-compatible local servers
  local.js      Local AI on this PC: finds Ollama/LM Studio, downloads models, starts and installs Ollama
  importer.js   A model file (.gguf) brought into Ollama: read with its SHA-256, a blob, the model made from it
  anymodel.js   Any model: a name, a Hugging Face or ollama.com link, a .gguf link or file, made something
                Ollama can get; Hugging Face search and a model's sizes; .gguf downloads
  claudecode.js Claude Code in the Chat: its program (found or downloaded and checked), each message a run, its lines as the chat's parts
  cc-approve.js The MCP server Claude Code asks "may I?" through, in the chats where it asks first
  manifesto.js  What Claude Code is told first: Agent HQ, this PC, what runs now, its API, what it can and can't do
  hq-mcp.js     The MCP server that gives Claude Code Agent HQ's tools (Chrome, accounts, Local Web, the team)
  browser.js    The user's Chrome for the team: found or connected to (DevTools protocol), a tab per task or
                chat, pages as numbered text, clicks and typing, what asks first, what is never done
  accounts.js   The user's internet accounts: signed-in sites read from the browser, which ones the team may
                use, API keys added to requests by Agent HQ (never shown to an AI)
  gemini.js     Gemini for the team: tools as function declarations, a step of work, pictures (Gemini image
                models and Imagen), voices (text to speech, as WAV) and Veo clips
  cloudloop.js  Claude or Gemini writing one chat reply with tools (streamed thinking and words, the tool
                calls run by the caller): the Chat's Claude and Gemini, and Brain 1's chat
  brain1chat.js Brain 1 in the Chat: Claude or Gemini with Agent HQ's own tools, thinking and step cards
  hqinfo.js     What Brain 1 reads (the overview, tasks, a task, the activity, a screen's checks, the studio) and the actions it may take, each asked first
  reports.js    Brain 1's morning report: when it's due, its chat, the phone notification
  pictures.js   One way to make a picture: the image AI on this PC, else Gemini's image model
  studio.js     The Money engine's studio: channels, scripts, making a video, approving, posting in Chrome,
                the numbers, the autopilot
  media.js      The studio's workshop: ffmpeg (found or installed, checked), the PC's own voice, the video
  improve.js    Getting better over time: review and playbook prompts, the exam and its scoring
  speed.js      Speed tuning: measures how a model runs fastest on this PC and keeps its speed profile
  advisor.js    Best AI for this PC: the facts of this PC and its models, Brain 1's or the local AI's pick, checked
  coach.js      Brain 1: Agent HQ's own brain on Claude (the official SDK) or Gemini, which checks the
                local AI's answers, sends weak work back once, writes playbooks and gives check-ups
  own/          Our own AI, written from scratch:
    bpe.js        its tokenizer (byte-pair encoding, learned from the text it reads)
    net.js        its neural network: a small transformer with hand-written backpropagation and Adam
    mind.js       the process that learns in the background, on several cores, and grows by stages
    learn-worker.js  one more core for the learning
    instinct.js   its instincts (small learners on the team's history) and how a job is earned and lost
    index.js      what it learns from (the team's work, web pages, the bunker's library), its jobs
                  (plan or go, ready the next agent, fast lane), Brain 3, its versions, export and import, its view
    tutor.js      its tutor: Brain 1 or Brain 2 marks what it wrote and writes the lessons it learns from
    package.js    an export as one .zip, checked from end to end on import
    serve.js      Brain 3: our own AI answering the OpenAI way at /own/v1
  bunker/       Bunker mode: the offline library
    index.js      drives and their speed, the Kiwix catalog and the kit, downloads that resume, the
                  internet check, reading and searching for the agents and our own AI
    zim.js        reads ZIM files (Kiwix's format) in plain JavaScript
    library.js    the database (bunker.db, SQLite): packs, articles, the full-text index, search
    indexer.js    the background process that checks a pack and indexes its articles
    text.js       an article's text out of its HTML
                (public/js/localtypes.js lists the kinds of local AI app it knows)
  connections.js  The Connections screen: what's connected, a real test of each, starting with Windows
  upgrade.js    The one-click upgrade: internet, Ollama and model updates, a stronger model, self-study
  training.js   Self-training: skills, XP, the practice brief, what a training taught
  research.js   The Research Lab: angles, the report brief, sources
  errors.js     Clear messages for local AI errors, and the connection test
                (the AI debugger of a task lives in runtime.js: debugTask)
  debugger.js   Debug with AI for every screen: each screen's own checks with one-click fixes,
                and the team's model explaining what's wrong and how to fix it
  shortcut.js   Start with Windows: the startup shortcut, written by Agent HQ itself
  tools.js      What agents can do: web search, page reader, files, delegation, memory,
                the library, the calculator, page watching, questions for you, publishing
  memory.js     Each agent's notebook (data/memory/<agent>.md)
  library.js    The team library (data/library/)
  calc.js       The agents' safe calculator
  watch.js      Page watching: what changed on a page since the last check
  schedule.js   Clock schedules (daily, weekdays, weekly)
  notify.js     Phone notifications (ntfy, Discord, Slack, Telegram, any webhook)
  achievements.js  The trophies
  backup.js     Backup zips and restoring them
  apps.js       Runs the user's own programs (.bat, .exe…) for the run_app tool
  agents.js     The 10 agents and their personalities
  config.js     Settings and per-agent brain overrides
  store.js      Tasks, AI usage and the growth record (data/state.json)
  connect.js    iPad mode: access code, Wi-Fi addresses, QR codes
  access.js     People, roles, passwords (scrypt), sessions, the second step (TOTP), API keys, lock-outs,
                the allowed addresses, the audit log (data/access.json, data/audit.jsonl)
  tls.js        HTTPS: its own certificate authority and the server's certificates (written in plain
                JavaScript), or certificate files of your own
  gateway.js    The model API: /v1 (OpenAI's way) and /ollama (Ollama's), keys, models, limits, a queue, usage
  monitor.js    The server's processor, memory, graphics cards, disks and network over time, /metrics
  service.js    Start with the machine (systemd, launchd), the addresses, Tailscale
  pool.js       ⚡ Power (the mother): join keys, the helper PCs and their tokens, the requests they run
  lend.js       ⚡ Power (a helper): this PC lending its power to another Agent HQ
  httpc.js      Requests to another Agent HQ with its own certificate authority (for lend.js and the CLI)
  uploads.js    Files given to agents: storage, and what each task gets
  pdf.js        Reads PDFs without a library: text page by page, fonts' Unicode tables, copy-protected PDFs
  documents.js  Your documents: folders of PDFs, Word, Excel… read into a word index the agents search (and its worker)
  images.js     Pictures: ComfyUI or a Stable Diffusion WebUI on this PC, found by itself, and the agents' generate_image
  system.js     PC check: memory, graphics card and disk; opening the browser
public/
  js/world.js   Floor plan: rooms, doors, furniture, hangout spots, pathfinding
  js/world3d.js The realistic 3D headquarters (Graphics: High): the same floor plan as a glass pavilion,
                its doors, its screens, lights that switch room by room, the camera; drawn with three.js
  js/world3d-rooms.js  The rooms: floors, glass walls, ceilings and every piece of furniture
  js/world3d-props.js  Loads the photographed surfaces and the real furniture (models/world)
  js/world3d-light.js  The lamps' light in the rooms, the floors that reflect, the sun's soft shadows
  js/world3d-picture.js  The camera: many frames joined into one, corner shadows, glow, exposure, film
  js/world3d-items.js, world3d-fx.js  Pointing at things and people, their outline; confetti, water, steam
  js/world3d-walk.js   Walking about the building oneself
  js/world3d-hands.js  What people hold: a mug, a tablet, a phone
  js/rail3d.js         The rail's places as small 3D things
  js/looks3d.js        The looks to choose from as small 3D worlds
  js/world-things.js   What every thing in the building is for
  js/world-card.js     The card of a thing or a person, and the screen while walking
  js/world3d-nav.js    Where one can walk: people go round the furniture where it really stands
  js/world3d-sky.js    The sky, the sun and the moon where they are now, clouds, stars, the reflections
  js/world3d-city.js   The block, the streets, trees, lamps, traffic lights, the neighbours and a few cars
  js/world3d-people.js, world3d-motion.js  The agents as real people, and how they move
  js/world3d-kit.js    Soft-edged shapes, cushions, books, leaves; a few surfaces painted in code
  js/world3d-plan.js   The city plan in numbers (streets, how tall a neighbour may be, the lights' cycle)
  js/sun.js            Where the sun is, from the PC's clock and a place guessed from its time zone
  models/world/  The 3D view's surfaces and furniture (CC0; made by scripts/world)
  models/people/ The people's bodies, clothes and hair (CC0; made by scripts/people)
  vendor/three/ three.js r170 and the addons the 3D view uses (MIT licence), loaded through the page's import map
  js/iso.js     Isometric geometry and drawing helpers
  js/art-room.js   Floors, stone walls, rugs, banners, torches
  js/art-items.js  Furniture and props, still and animated (fire, crystals, forge)
  js/sprites.js    The agents as fantasy adventurers (cute round characters, space helmets, visors), and their portraits
  js/voice.js      Voice: tasks said out loud (the browser's speech recognition) and results read aloud
  js/themes.js     The looks, each a kind of game: colour rules, drawing effects, sky, ground, particles, characters
  js/tint.js       Draws every canvas in the chosen look: colours into its palette, and its effects (outlines,
                   hand-drawn lines, pencil shading, see-through hologram, the pixel palette)
  js/render.js  The renderer: cached sprites, depth sorting, light and shadow
  js/atmosphere.js The skies (night, day, space, paper, grid, city, retro), the hall's shadow or its island,
                   the AI core's rings and light streams, the vignette
  js/game.js    Agent movement and behaviour, chats, camera, minimap; draws the 2.5D hall, or hands the
                frame to the 3D view
  js/ui.js      The interface: rail, panel views, the Local AI page, live feed, missions, research,
                training and getting better, AI usage, settings
  js/missions.js   The 35 ready-made missions (shared with the server)
  js/journal.js    An agent's journal of the last week (shared)
  js/markdown.js   Safe Markdown for agents' answers
  js/sound.js   Sound effects and ambience (Web Audio, no files)
  fonts/        Cinzel, Space Grotesk, Nunito, Pixelify Sans and Patrick Hand (SIL Open Font License)
  js/models.js  Model names, file kinds, levels
  js/sectors.js The Money engine: each agent's sector, jobs, schedules and rules
  js/transport.js  Connection to the server (REST and live updates)
  login.html, js/login.js  The sign-in page for other devices (name, password, the second step)
  js/extract.js Reads any file: zips, Office documents, text detection
  locales/      Translations
  manifest.webmanifest, icons/   Home Screen app (iPad/iPhone/Android)
desktop/        The program for Windows, macOS and Linux: its window (main.js), Agent HQ beside it (server.js), bringing over older data
                (old-data.js), its words, what packs it (installer.nsi, dmg.py, AppRun) and the pictures (art/, made by scripts/logo.js)
packaging/      The launchers and READ ME of each package (windows/, mac/, linux/)
scripts/
  hq.js             Shared helpers for the scripts below: finds and talks to a running Agent HQ
  doctor.js         Checks the local AI from the command line (`npm run doctor`, `--fix` repairs)
  improve.js        Runs the exam and tunes the model now (`npm run improve`)
  launch.js         Starts Agent HQ in the background, opens it, stops it, uninstalls it (the packages' launchers)
  console.js        The Agent HQ window: talk to the local AI, give tasks, /help (what Start Agent HQ opens)
  agent.js          The `agent` command, like `ollama`: run, pull, list, ps, show, rm, cp, create, search,
                    sizes, own, task, serve, install… (`agent help`)
  build-package.js  Builds the packages (`npm run build:all`, or build:windows, build:mac, build:linux)
  build-installer.js  Builds the program for Windows (.exe), macOS (.dmg) and Linux (.AppImage)
  logo.js           Draws the logo in every size and place
  check-desktop.js  Checks the program as far as any system can
  check-program.sh  The same on a real macOS and Linux (the CI)
  check-installer.ps1, check-window.js  Install, open, update and uninstall it on a real Windows (the CI)
  check.js          Checks that every room and spot is reachable (`npm run check`)
  check-cli.js      Checks the `agent` command against a pretend Ollama: every command, any model, Modelfiles
  remote.js         The `agent` command and other computers: the servers signed in to, their certificates
  check-server.js   Checks the server: accounts, the second step, lock-outs, addresses, HTTPS, the model API,
                    /metrics, the `agent` command signing in from elsewhere
  check-pool.js     Checks ⚡ Power: two real Agent HQs and pretend Ollamas, joining over HTTPS, tasks spread
                    over both, a helper dying in the middle of a step, an Ollama by its address, `agent pool`
  check-engine.js   Checks how the local AI runs: thinking as you chose, Ollama's start settings, num_batch, the
                    speed test's choices, and one model in memory against a pretend Ollama (turns, a swap, a
                    model that doesn't fit, holds)
  check-3d.js       Checks the 3D headquarters: three.js complete, a 3D model for every piece of furniture, the
                    settings and languages (`--browser`: opens it in a headless browser too)
.github/workflows/packages.yml  Builds and tests the packages on Windows, macOS and Linux for every push; makes the releases
.github/workflows/pages.yml     Publishes the website (site/) on GitHub Pages
.github/release-notes.md        The notes of the next release
```
