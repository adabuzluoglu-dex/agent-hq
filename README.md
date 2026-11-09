# 🏰 AI Agent HQ

A 2.5D isometric dungeon guild hall where **10 AI agents** live, walk around and work on your tasks around the clock.

Each agent has a stone chamber of their own, with a bed, a desk, a bookshelf, a chest and their banner. Around the chambers lie the **Great Hall** with its long feast table and fireplace, the **Tavern**, the **War Room** with its map table, the **Arcane Vault** with a glowing crystal fountain, the **Treasury**, the **Library** and the **Forge**. Torches flicker, the crystals glow, and day and night follow your clock.

When agents are idle they wander: they warm up by the fire, have an ale in the tavern, read in the library, or go to bed at night. When you give them a task they walk to their desk, their crystal ball lights up, and a bubble shows what they're doing (💭 thinking, 🔎 searching, 🌐 reading a page, 📝 writing…). They study in the library while using the team library, hammer at the forge while running your apps, gather in the War Room while waiting for teammates, and stand at the quest board with a ❗ when they need your answer.

| Agent | Class | Role | | Agent | Class | Role |
|---|---|---|---|---|---|---|
| 🔭 Nova | Archmage | Researcher | | 🧭 Sage | Paladin | Strategist & team lead |
| 📈 Atlas | Alchemist | Market analyst | | 🎨 Pixel | Illusionist | Designer |
| ✍️ Quill | Bard | Writer | | 💰 Ledger | Merchant | Finance |
| 💻 Byte | Artificer | Engineer | | 📰 Scout | Ranger | News scout |
| 📣 Echo | Herald | Marketer | | 🗂️ Hermes | Courier | Personal assistant |

## 🧭 Getting around

The screen is a command centre laid over the guild hall:

- **The rail on the left** has a labelled button for every place: 🏠 **Team**, 📡 **Live**, 📬 **Results**, 📜 **Quests**, 🧩 **Missions**, 🔬 **Research**, 💰 **Money**, 🎓 **Training**, 📈 **AI usage**, 📚 **Library**, 📊 **Records**, 🏆 **Trophies**, 🔌 **Connect** and ⚡ **Upgrade**. Counters show new results, agents at work and tasks in progress. On a phone or a portrait iPad the rail runs across the top.
- **The panel on the right** holds whatever is open; on phones and iPads it's a sheet you pull up or down.
- **The live feed** along the bottom shows the team's newest step as it happens (a search, a page read, a file saved, a finished result); open it for the last 40 steps, and tap a step to open its task.
- **Above every working agent on the map** a label says what it is doing right now ("🔎 etsy planner trends 2026", "📝 writing…"), with a thin bar for the steps it has used. 💬 in the map controls turns the labels off.
- **The map controls** (above the minimap): follow an agent, zoom, the whole map, the activity labels, the minimap, sound, iPad and help.

The interface comes in a dark glass look and a light one; it follows your system's setting (and claude.ai's theme switch in the web version).

## 📡 See what they're doing, and what they did

- **📡 Live** (`W`): every agent at work with what it's doing, the step it's on out of its limit, how fast its AI writes (tokens a second), which AI it uses and for how long; below, every step of the team, newest first, for everyone or one agent.
- **Each agent's card** on the team view shows the same while it works: its activity and a progress bar of its steps.
- **A task** shows how it ran: steps, tokens read and written, writing speed, time and the model (🖥️ on this PC, ☁️ online), the **sources** it used (every web page, one click to open), and its steps as a **timeline** with an icon for each (🔎 searched, 🌐 read a page, 💾 saved a file, 📚 wrote to the library, 📨 handed a part to a teammate, ✅ finished…).
- **📓 Journal** (an agent's Journal tab): what the agent did over the last week, day by day: its results, searches, pages read and files saved, then every step with the task it belonged to.

## Quick start

### Windows 10 / 11: nothing to install

1. Download the Windows package. Open this repository's **Actions** tab on GitHub, click the latest **Windows package** run, and download **AgentHQ-Windows-x64** under *Artifacts*. A tagged release has the same file as `AgentHQ-Windows-x64.zip`.
2. Unzip it anywhere (right-click › **Extract All**), for example to your Documents folder.
3. Double-click **Start Agent HQ**. The office opens in your browser.

The package includes Node.js, so nothing else is needed. If Windows shows "Windows protected your PC", click **More info › Run anyway**: the app isn't from the Microsoft Store. Keep the black window open while the agents work, and close it to stop them. The other launchers in the folder are:

- **Start Agent HQ (iPad mode)**: also opens the office to an iPad or phone on your Wi-Fi.
- **Start with Windows**: starts the agents automatically every time you sign in, so they keep working 24/7. Undo it with **Stop starting with Windows**.

To build the package yourself, run `npm run build:windows` (on any OS). It writes `dist/AgentHQ-Windows-x64.zip`; add `-- --arch arm64` for Windows on ARM.

### PC requirements

| | Minimum | Recommended |
|---|---|---|
| Operating system | Windows 10 (64-bit), macOS 12 or Linux | Windows 11 (64-bit) |
| Processor | 2 cores (Intel Core i3 / AMD Ryzen 3, 2015 or newer) | 4 cores or more |
| Memory | 4 GB | 8 GB |
| Free disk space | 500 MB | 2 GB (more for many agent files) |
| Screen | 1280 × 720 | 1920 × 1080 |
| Graphics | Any (built-in is fine) | Any |
| Local AI (optional) | 8 GB RAM, for a small model like `qwen3:4b` | 16 GB RAM or more, or a graphics card with 8 GB+ memory |
| Browser | Edge, Chrome or Firefox from 2023 or newer | Microsoft Edge |
| Internet | Broadband | Always-on, for 24/7 work |

With an online AI, no graphics card or powerful PC is needed. Running the AI on your own PC (see [Fully local](#-fully-local-the-ai-on-your-own-pc)) needs more memory, and a graphics card makes it much faster. **Settings › Minimum PC requirements** checks your PC against this table and says which local model fits.

### Any OS, from source

Requires Node.js 20 or newer.

```bash
npm install
npm start
```

Open **http://localhost:3000**. The first time, a setup window asks where the AI should run: on this PC (free, see [Fully local](#-fully-local-the-ai-on-your-own-pc)) or online with an API key. Until one is connected, the tasks you give wait in the queue.

## Play on your iPad

There are two ways. Pick the first if you don't want to keep a computer running.

### Option 1: the web version on claude.ai (no computer, no API key)

Open **https://claude.ai/artifact/EGjxRbD6uGBECqo1A9csr8** in Safari or the Claude app on the iPad, signed in to your Claude account. The first time an agent starts a task, Claude asks whether the page may use Claude. Choose **Allow**.

The agents think with Claude through your own Claude account. Each task counts toward your Claude usage, like a chat message. Your tasks and results are saved to your account, so they're still there next time, on any device. Nobody else can see them.

Compared with the full version below, the web version:

- **can't browse the web.** Agents answer from what Claude already knows, and say when something may be out of date.
- **only works while the page is open.** Tasks that are still waiting when you come back start when you tap **Start working**.
- **can't repeat or schedule tasks.** Tap **Run again** on a task to repeat it.
- **runs two agents at a time.** The others wait their turn.
- **has no team projects, team library, questions, records, trophies, notifications, backups, downloads or spending limits.** Memory, replies, priorities, hand-off chains, templates, the quest log, resting, levels and ideas work the same.

The web version is built from the same code as the full version, with `web/transport.js` in place of the server. To rebuild it after changing the game, run `npm run build:web`, which writes `web/dist/agent-hq.html`.

### Option 2: run the full version on a computer and play on the iPad

The agents run on a computer, so they can browse the web and work 24/7 even while the iPad is asleep. The iPad is the screen you play on.

1. On the computer, start the HQ in iPad mode:
   ```bash
   npm run ipad
   ```
2. The terminal prints a **QR code**. Point your iPad's **Camera** app at it and tap the link. You can also click **📱** in the map controls on the computer to show the same QR code. The iPad must be on the same Wi-Fi as the computer.
3. In Safari on the iPad, tap **Share → Add to Home Screen**. **Agent HQ** now opens full screen from its own icon, like a normal app.

On iPad you drag with one finger to move around the office, pinch to zoom, and tap an agent (or their room) to give them a task. In portrait the panel becomes a sheet at the bottom; tap its handle to hide it and see more of the office.

The iPad link includes a private access code, created automatically and saved in `data/access-token`. Anyone on your Wi-Fi without the code can't control your team. Delete that file and restart to get a new code. This also signs out every device.

**Away from home?** Install [Tailscale](https://tailscale.com) (free) on the computer and the iPad, then open `http://<computer-name>:3000/?token=<code>` from anywhere. **No computer to leave on?** Run the Docker image on a small cloud server (see *Running 24/7*) with `ACCESS_TOKEN` set, ideally behind HTTPS.

## Give the agents a brain

The first time you open the office, a **setup window** walks you through four steps: **🧠 AI**, **💼 About you**, **🔌 Connections** and **✅ Ready**. In the first you pick a provider: **On this PC** (local AI, free and private, see below) or an online AI with an API key and a daily spending limit. **Test and connect** checks the key and model with a free request before saving them, and tells you clearly what's wrong if they don't work. Then you tell the agents about yourself, connect what else they can use (see [Connections](#-connections-everything-the-agents-can-use)), and start the Money engine. You can open it again from the banner, and change everything later in **⚙️ Settings**. You can give the whole team one brain, or give each agent its own (open an agent → **AI brain** tab).

| Provider | What you need | Notes |
|---|---|---|
| **On this PC (local AI)** | [Ollama](https://ollama.com) (free), or LM Studio, llama.cpp or Jan | Nothing to pay per task, and nothing leaves your PC. Agent HQ finds it, starts it, can install Ollama on Windows, and downloads a model for you. |
| **Anthropic Claude** | An API key from [console.anthropic.com](https://console.anthropic.com) | Default model `claude-opus-5-5`. Uses Anthropic's built-in web search and web fetch tools. |
| **OpenAI** | An OpenAI API key | Set the model you want (default `gpt-4.1`). |
| **OpenAI-compatible** | Base URL + key | OpenRouter, Groq, and other online APIs. |

You can also set keys as environment variables: `ANTHROPIC_API_KEY=… npm start`.

Keys are saved only on your computer in `data/config.json`.

## 🖥️ Fully local: the AI on your own PC

The agents can think with an AI model that runs on your computer instead of an online service. There's no API key, nothing to pay per task, and what the agents read and write never leaves your PC.

1. In the setup window (or **⚙️ Settings › Local AI on this PC › Set up local AI**), choose **On this PC**.
2. If Ollama isn't installed: on Windows, press **Install Ollama** (it installs with winget, about 1 GB). Elsewhere, download it from [ollama.com](https://ollama.com/download), install it and press **Check again**. If Ollama is installed but not running, Agent HQ starts it for you, now and every time Agent HQ starts.
3. Pick a model. The list shows the models you have (✅) and good ones to download (⬇️), with the one that fits your PC's memory marked ★. Press **Download and connect**: it downloads with a progress bar, checks the model and connects every agent to it.

| Model | Download | Your PC should have | |
|---|---|---|---|
| `qwen3:4b` | 2.5 GB | 8 GB RAM | Light; fine for most tasks |
| `bonsai-2:9b` | 3.2 GB | 8 GB RAM | Small and also reads images |
| `qwen3:8b` | 5.2 GB | 16 GB RAM | Good balance |
| `ornith-1.5:9b` | 6.6 GB | 16 GB RAM | Newer, also reads images |
| `qwen3.8:27b` | 18 GB | 32 GB RAM, or a graphics card with 24 GB | Strongest; writes the best work |

Any other Ollama model works too (choose **Other model** and type its name), but agents need a model with **tool** support to search the web, save files and work with teammates. A model without it still answers, from what it knows. LM Studio, llama.cpp and Jan also work: Agent HQ finds them at their usual addresses, or set the address under **Advanced**.

Good to know:

- **Speed** depends on your PC. A graphics card makes models many times faster. **Settings › Local AI** sets how many agents use the model at the same time (2 by default; the others wait their turn) and how much text it reads at once (16K tokens; more needs more memory).
- **Research still uses the internet** (web search and page reading) so the Money engine has current prices and trends. Turn on **Offline mode** in Settings and nothing leaves your PC: the agents then work from what the model knows.
- **Files:** local models read text, Office documents and zips; photos only with a model that reads images; PDFs only by name.
- You can mix: keep the team on the local model and give one agent an online AI (or the other way round) in its **AI brain** tab, or another local AI app (see below).
- The web version on claude.ai always uses Claude online; local AI is for the full version.

### 🧩 Other local AI apps

Besides Ollama, Agent HQ works with any AI app that runs on your PC or your home network. Open **🧩 Local AIs** (⚙️ Settings › Local AI, the AI card in 🔌 Connections, or *Use another local AI app* in the setup):

- **Scan this PC** finds the AI apps running at their usual addresses; **Add** puts one in your list.
- Or pick a kind and add it yourself: the address is filled in and the window says how to start it. A server started with an API key (vLLM, LocalAI) takes its key here; it stays on this PC.

| App | Address | |
|---|---|---|
| Ollama | `:11434` | Agent HQ can install it and download models |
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

Each one in the list shows whether it runs, its models, and who uses it. Pick **the whole team** or one agent and a model, and press **Use it**: it's tested first. So the team can run on Ollama while Byte uses a coding model in LM Studio, for example (an agent's **AI brain** tab shows its local AI too). Removing one sends its agents back to the team's AI. When a model in one of these apps can't use tools, the agent carries on without them, and the web is searched for it before it starts.

### ⚡ One-click upgrade: the local AI improves itself

Press **⚡ Upgrade** on the rail (or `U`, or **⚙️ Settings › Local AI › Upgrade**, or the AI card in 🔌 Connections). The window shows what each step will do on your PC; untick any you don't want and press **Upgrade now**:

1. 🌐 **Connect to the internet.** Offline mode goes off, a real web search checks that it works, and local models start **searching the web before each task**, so even small models work with current information.
2. 🖥️ **Update Ollama** when a newer version is out (on Windows it updates by itself with winget; elsewhere it tells you where to get it). If Ollama isn't installed or running, it's installed or started.
3. 🧠 **Update the models** the agents use to their newest version (only what changed is downloaded).
4. ⬆️ **Stronger model.** If your PC has the memory for a stronger model (for example 16 GB for `qwen3:8b`, 32 GB for `qwen3.8:27b`), or the team's model can't use tools (no web search), it downloads the better one, checks it answers, and moves the team to it. Agents with a model of their own keep it.
5. 🎓 **Agents study and improve.** Every agent on the local AI that has finished work reads its recent results and your 👍/👎 feedback, and writes lessons for itself ("In Etsy listings, always …"). The lessons go into its memory and it follows them in every task; its report appears in 📬 Finished work.

Tick **Upgrade by itself every week** and the same steps run once a week while no agent is busy. You can close the window while it runs; a message tells you when it's done.

Models that can't use tools always get the web searched for them: the model writes a search query, Agent HQ searches and reads the top pages, and the findings go into the task. Turn on **Settings › Local AI › Search the web before each task** to do this for every local model.

### How the local AI runs

Small models on a PC need some help to work as agents. Agent HQ:

- **Uses each model's real memory.** It reads how much text the model was made for (from Ollama) and never asks it to hold more, which only costs memory and confuses it.
- **Keeps the instructions in view.** When a long task outgrows the model's memory, older search results, long files the agent already saved and then the middle of the task are shortened, so the agent's instructions and the task are never pushed out (Ollama would otherwise drop the start of the conversation without a word).
- **Understands tool calls written as text.** Small models sometimes write a search or a file save out as text instead of making it; those are recognised and run.
- **Stops repeat loops.** A call repeated with exactly the same words isn't run again, and after three repeats the agent writes its answer with what it has.
- **Keeps the model loaded.** The team's model is loaded when Agent HQ starts and stays in memory between tasks, so answers start quickly.
- **Measures speed.** Every answer's writing speed (tokens a second) is shown live and kept per model (see AI usage below).

### 🎓 Training: agents improve themselves

When an agent on the AI on this PC has had nothing to do for 20 minutes, it gives itself a **training task**: it looks at its recent results and your 👍/👎 feedback, picks one of its skills to improve (Nova: research, products, writing; Quill: writing, SEO, editing; Byte: coding, automation, research; and so on), practises it by making something reusable for the team (a checklist, a template, a short guide with good and bad examples, a brief of what works right now) and saves it to the 📚 library. It ends with 3 to 5 lessons, which go into its memory and guide all its later work.

Every training grows that skill (+40 XP; a level every 100), and so do finished tasks and your 👍. **🎓 Training** (`P`) shows each agent's skills, its last training, the lessons it keeps and whether it can train now; each agent's **Skills** tab has the same with its whole training history.

Rules: one training at a time for the team, never while real work waits, at most one a day per agent (up to five in the Training page), and only on the local AI, where it's free (tick **Agents on a paid AI train too** if you want those as well). **Train now** starts one for an agent at once; **Train everyone now** for all who can. Turn it off with the switch at the top. A trained agent's result appears in its tasks and in the Live feed, not as a new result for you.

### 📈 AI usage and speed tests

**📈 AI usage** (`A`) shows every answer the agents got from an AI: per model the answers, tokens read and written, writing speed, the time it spent and the cost, and for models on this PC what the same work would have cost with Claude Sonnet online (**saved**). A 30-day chart shows tokens on this PC and online, the **In memory** row shows which models Ollama holds right now (with their memory and until when), and a table shows each agent's AI, tokens and cost.

**⚡ Test speed** on a local model asks it a short question and a tool question: you see how fast it writes and reads, how long it takes to load, and whether it can use tools (agents need that to search, save files and work together). Use it to pick the best model for your PC.

### What it costs

With local AI there's nothing to pay per task. With an online AI, you pay the provider for what the agents use. The top bar shows what the team has spent today, each task shows its own cost, and each agent's card shows its total. Set a **daily spending limit** (default $5; 0 means no limit) in the setup window or in Settings: when it's reached, work in progress stops and goes back into the queue, and the team continues when the limit allows (the next day, or after you raise it). Costs are estimated from the provider's token counts and list prices.

If the AI provider is busy or the internet drops, the task waits and tries again by itself after 1, 5 and 15 minutes. Problems the agent can't fix by waiting (a wrong key, no credit, a model you don't have access to) stop the task with a message saying what to do.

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

**⬇️ Download as CSV** (full version) saves the tracker for Excel, Google Sheets or your accountant, with the headings in your language. The web version copies the same table so you can paste it into a spreadsheet.

What to expect:

- **The agents prepare; you publish and get paid.** They write the products, listings, posts and proposals, but they don't spend your money, open accounts, or send anything in your name, except through the publishing automation or apps you connected for that. Nobody can promise income: what you earn depends on you publishing, selling and following up.
- **With local AI it's free per task** (your PC does the work, see [Fully local](#-fully-local-the-ai-on-your-own-pc)). **With an online AI it costs credits.** The Money engine screen shows the runs per day and, once tasks have run, roughly what that costs at your average. The team's daily spending limit stops work for the day when it's reached.
- **Honest work only.** The agents are told to stay legal and within platform rules: no spam, fake reviews, copied content or misleading claims, and affiliate links are marked.
- In the **web version**, one click runs one round of every sector while the page is open (it can't run on a timer). Tap **Start** again the next day.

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

For example **Launch a digital product** asks for a topic and who it's for; Scout finds what sells right now, Nova makes the whole product and saves it as a file, and Echo writes the sales listing and five launch posts. Missions come in English and Turkish (the agents write in your language). The missions are in `public/js/missions.js`: add your own there.

## 🔬 Research Lab: one question, several agents

**🔬 Research** (`S`) researches one question from several angles at the same time. Pick how deep:

- **Quick**: one agent (Nova) researches and writes the report.
- **Standard**: three angles, each to its own agent: 📚 facts and evidence (Nova), 📰 what's new (Scout), 📈 market and numbers (Atlas).
- **Deep**: five angles with more steps each, adding 💬 what people say (Echo) and 💰 costs and money (Ledger). You can also pick 🛠️ how it works (Byte) and 🗂️ how to act on it (Hermes).

Each agent searches the web widely, reads the best sources and writes its findings with links; when every angle is done, Sage writes one report (a short answer, key findings with sources, where sources disagree, next steps, all the sources) and saves it to the 📚 library so the team can use it later. While it runs you see each angle's progress and the searches being made; afterwards, the report and every source. The full version only (it needs teammates working together).

## 🔌 Connections: everything the agents can use

Press **🔌 Connect** on the rail (or `K`, or **⚙️ Settings › Connections**) to see everything the agents are connected to, on one screen. It's also the third step of the setup. Only the AI is required; each of the others gives the agents a new way to work for you. Every card shows whether it's connected, and most have a **Test** button that tries it for real.

| Connection | What it does | How to connect |
|---|---|---|
| 🧠 **AI brain** | What the agents think with | Local AI or an online provider, see [Give the agents a brain](#give-the-agents-a-brain) |
| 🔎 **Web research** | How agents search the internet | **Built-in** (free, no key), or more reliable results with a free [Brave Search API](https://brave.com/search/api/) or [Tavily](https://tavily.com) key. If a key stops working, the built-in search takes over. **Offline mode** turns research off. |
| 🔔 **Phone notifications** | A message when work is done, fails or they need you | An ntfy.sh, Discord, Slack or Telegram link, see [Phone notifications](#phone-notifications) |
| 📤 **Publishing automation** | Lets agents post to your accounts | A webhook from [Zapier](https://zapier.com), [Make](https://www.make.com) or [n8n](https://n8n.io), see below |
| 📁 **Work folder** | A copy of every file the agents make, one folder per agent | The full path of a folder, for example in OneDrive, Google Drive or Dropbox, so the files reach all your devices |
| ⚒️ **Your apps** | Programs and scripts the agents may run | Opens an agent's Apps tab, see [Giving an agent your own apps](#giving-an-agent-your-own-apps) |
| 📱 **Phone and iPad** | Run the HQ from your other devices | Shows the QR code, see [Play on your iPad](#play-on-your-ipad) |
| 🚀 **Start with Windows** | Agents keep working after a restart | One switch (Windows package): Agent HQ starts minimized when you sign in |
| 💸 **Spending limit** | The most the AI may cost in a day | A dollar amount (free with local AI) |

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

Open an agent, go to the **Files** tab and tap **Add files**. Any file can be added. The agent reads all of its files with every task. For example, give Ledger your bank statement PDF, give Pixel photos of a room you want to redecorate, or give Byte a .zip of a project. An agent can have up to 20 files, of up to 100 MB each in the full version and 50 MB each in the web version.

| File | What the agent gets |
|---|---|
| Photos (JPG, PNG, GIF, WebP) | The picture itself |
| PDF | Full version: the document itself (Claude reads text, tables and pictures). Web version: its text |
| Word, Excel, PowerPoint (.docx, .xlsx, .pptx) and OpenDocument | Their text. Excel sheets become tables |
| Text and code (.txt, .csv, .json, .md, .py, …), and any other file that contains text | The text |
| **.zip** | Its list of files, and every file inside it read as above (up to 500 files and 200 MB unpacked) |
| Anything else (audio, video, programs, .rar, HEIC photos in the web version on Windows) | The file's name, size and what kind of file it is, so the agent knows it's there |

Zips are unpacked in memory only: nothing inside them is saved or run on your PC. Old Office formats (.doc, .xls, .ppt) and RAR/7-Zip archives can't be read: save them as .docx/.xlsx/.pptx or .zip. OpenAI-compatible providers can't read PDFs, so they get only the PDF's name.

### Choosing how strong each agent's AI is

In ⚙️ **Settings** pick the team's model and thinking effort. To override them for one agent, use that agent's **AI brain** tab.

| Model | Best for |
|---|---|
| Claude Fable 5.1 | The hardest tasks. Most capable and slowest. |
| Claude Opus 5.5 | Hard tasks that need careful work |
| Claude Sonnet 5.5 | Most tasks. Fast and strong. |
| Claude Haiku 5.5 | Simple, quick tasks |

**Thinking effort** sets how long the agent thinks before answering. Higher effort gives better answers to hard tasks, but takes longer and costs more. In the web version, if your Claude plan doesn't include the model you picked, Claude answers with the closest model available, and the task's activity log says so.

### What agents can do

- 🔎 **Search the web** and 🌐 **read web pages** (Claude uses Anthropic's server-side tools; other providers use built-in DuckDuckGo/Bing search and a page reader)
- 🔔 **Watch a web page**: in a recurring task ("tell me when the price on this page drops"), the agent sees exactly which lines changed since the last check
- 📝 **Save, read and list files** in their own workspace
- 📚 **Read and write the team library**, documents the whole team shares (see below)
- 📨 **Delegate** part of a task to a teammate, then ⏳ **wait for their results** and use them. Sage, the strategist, is good at splitting big goals across the team.
- 🧠 **Remember** things about you for later tasks
- 🧮 **Calculate** exactly (sums, percentages, loans, unit prices) instead of guessing
- ❓ **Ask you a question** when they can't decide alone (see below)
- ⚙️ **Run your own apps** (`.bat`, `.exe`, …) that you added in their **Apps** tab

Each agent's **AI brain** tab has an **Abilities** list: switch off what you don't want that agent to do, for example the web for an agent that should only work from your files. The same tab sets a **daily limit** for that agent alone, on top of the team's spending limit.

### Questions for you

When an agent needs something only you know ("Which color should the logo be?"), it asks. A **❗** appears above it at the quest board, a banner shows the question, and the task waits. Answer in the banner or the task view, by tapping one of the suggested answers or writing your own, and the agent carries on with it. If you don't answer within 24 hours (change this in ⚙️ Settings), the agent continues without your answer and says what it assumed.

### The team library

**📚 Library** on the rail holds documents the whole team shares, written in Markdown: facts about your business, your brand voice, product details, research to reuse. Agents look things up there when a task needs it and save what they learn for their teammates. Add, edit and delete documents yourself too. They're stored in `data/library/`.

### Quest log, records and trophies

- **📜 Quest log** lists every task of the whole team. Filter it (active, needs you, done, failed, recurring), pick one agent, or search all tasks and answers. Clear finished tasks there or in an agent's task list.
- **📊 Records** shows the last 30 days: tasks done per day, AI cost per day, the success rate and each agent's totals, also as a table.
- **🏆 Trophies**: the guild wins 26 trophies along the way, like *First Quest*, *Chain Reaction*, *First Coin*, *On Target*, *Practice Makes Perfect*, *Deep Diver*, *Mission Complete* and *Living Legend*.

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

**📊 Summary of the day**: tick it and pick a time (20:00 unless you change it), and once a day you get one message with what the team did: tasks done and failed, what finished today, results you haven't opened, questions waiting for you, the money you recorded today and this month, your monthly goal and the AI cost of the day. **Send it now** sends today's right away. If the PC was off at that time, it comes as soon as Agent HQ runs again that day.

### Backup and restore

**⚙️ Settings › Backup › Download backup** saves everything in one `.zip`: tasks and results, settings, apps, templates, the agents' memories, the files they made and the library. Tick the boxes to also include the files you gave the agents, and the API keys. **Restore a backup** loads such a zip, here or on another PC. The agents stop for a moment, then carry on from the backup. API keys you've already set on this PC are kept.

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
| `?` | Help | | | |

### AI debugger

When a task fails (or the result isn't what you wanted), open it and tap **🐞 Debug with AI**. The debugger reads the task, its activity log, the error, the result, the agent's AI settings and its apps, and explains **what happened**, **why** and **how to fix it**: a setting to change, a fix for your `.bat` file, or a better way to word the task. When rewording would help, it suggests new task text that you can edit and run with **Run again with this**.

It always uses the team's general AI connection from ⚙️ Settings (the default provider, key and model), not the agent's own brain, so it still works when an agent's own key or model is the problem. A check usually costs a cent or two and counts toward the daily spending limit. The report is saved with the task. Not available in the web version.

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

Only add programs you trust: the agent runs them without asking each time, with input it chooses, also while you're away. For safety, command shells and script runners (cmd, PowerShell, Python, …) can't be added, apps can't be inside the `data` folder (agents can write there), and arguments for `.bat`/`.cmd` files can't contain `" % ! ^ & | < >` (cmd would treat them as commands); the agent is told to send such text as input instead. Apps aren't available in the web version.

### Working together and remembering

These ideas come from earlier multi-agent projects: Stanford's *Generative Agents* (memory), *AI Town* (agents chatting in a shared space), and *ChatDev*, *MetaGPT* and *CrewAI* (a team that splits a project into roles).

- 👥 **Team projects** (full version). In **Quick task**, choose **Whole team**. Sage plans the project, hands parts to the right teammates (they work in parallel), waits for their results and combines everything into one deliverable.
- 🧠 **Memory.** Each agent keeps a notebook: a line for every finished task, your 👍 / 👎 feedback, plus anything it decides to `remember` about you (preferences, goals, facts). The notebook goes into every task, so agents get better at working for you. When it gets full, old task lines go first and what you taught the agent stays. Read or edit it in the agent's **AI brain** tab.
- ✍️ **Better answers.** Agents plan bigger tasks, check their work against the task before answering, and deliver it in the same shape every time: a title, a short summary, the deliverable, then the next steps and sources. If an agent uses up its steps (Settings › max steps), it writes the best answer it can with what it has instead of failing; a very long answer that hits the length limit carries on where it stopped.
- 💬 **Replies.** Under every finished result, write a reply ("make it shorter", "turn it into a table") and the same agent continues from its earlier answer.
- ⭐ **Levels.** Agents level up as they finish tasks; the level shows on their name tag and card.
- 💡 **Ideas.** Each agent suggests example tasks that fit their role. Tap one to fill in the task box.
- 📋 **Copy** any result, or **download** it as Markdown (full version).
- 🔔 **Notifications** (full version). When a task finishes while the tab is in the background, your browser shows a notification (if you allow it).
- 🍺 Agents who meet in the tavern or the great hall chat for a moment.

Agents can't run code (other than the apps you give them), spend money, send emails (only the notifications you set up, to you), or touch files outside their workspace and the team library. The page reader also refuses to open local or private-network addresses, so a malicious web page can't make an agent reach into your computer or home network. If you want more abilities, add tools in `server/tools.js`.

## 📬 Finished work: see what your agents delivered

When an agent finishes, you see it right away:

- a message at the bottom with what it delivered and an **Open** button (and a desktop or phone notification, if you turned those on);
- a glowing 📜 scroll over the agent's head on the map, a 📬 badge on its card, and a counter on **📬 Results** on the rail, until you open the result;
- **New results** at the top of the team list.

**📬 Finished work** (📬 Results on the rail, the `D` key, or the *done* counter in the top bar) lists everything the team delivered, newest first and grouped by day. Each result is a card with its title, a short summary, the next steps and the files the agent made. Search them, filter by *New*, *All*, *⭐ Starred*, *Money engine* or *Problems* (tasks that couldn't finish), or by agent, and **Mark all as seen**. Fixed what stopped them (a key, the connection, the spending limit)? **↻ Try all again** under *Problems* sends every failed task back to work at once. Long lists show the newest first, with **Show more** for the rest. **Download all (.zip)** (full version) saves every result as a Markdown file, one folder per agent. The Money engine screen also shows each sector's latest result.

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

On Windows, turn on **🔌 Connections › Start with Windows** (or run **Start with Windows** in the package folder), and set sleep to *Never* (Settings › System › Power › Screen and sleep). On other systems, or for a server, keep it running in the background like this:

```bash
# pm2
npm install -g pm2
pm2 start server/index.js --name agent-hq
pm2 save && pm2 startup        # start again after reboots

# or Docker
docker build -t agent-hq .
docker run -d --restart unless-stopped -p 127.0.0.1:3000:3000 -v agent-hq-data:/data \
  -e ANTHROPIC_API_KEY=sk-ant-... agent-hq
```

Use **⏸ Pause all** in the top bar to stop all work immediately. Work that's in progress goes back into the queue. Remember that recurring tasks use API credits every time they run.

**🕘 Work hours** (⚙️ Settings › Work hours): let the team work only in the hours you choose, for example 09:00 to 18:00, or at night while you don't use the PC (22:00 to 07:00 works too). Outside them a 🌙 banner says the team is resting and when it starts again; new and scheduled tasks wait, work already running finishes, and **urgent** tasks still start right away (so do the parts of a team project that's already running).

## Configuration

| Env var | Default | Meaning |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `HOST` | `127.0.0.1` | Interface to listen on. `npm run ipad` uses `0.0.0.0` so other devices on your Wi-Fi can connect. |
| `ACCESS_TOKEN` | auto | Access code required when `HOST` isn't localhost. If unset, one is generated and saved in `data/access-token`. |
| `DATA_DIR` | `./data` | Where tasks, settings and agent files are stored |
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` | — | Optional. Keys entered in Settings take precedence. |
| `TRAIN_IDLE_MINUTES` | `20` | How long an agent has nothing to do before it trains itself |

## Languages

The interface ships in **English** and **Türkçe**. Agents answer in the selected language. To add a language:

1. Copy `public/locales/en.json` to `public/locales/<code>.json` and translate the values.
2. Add the code to `LANGUAGES` in `public/js/i18n.js`, and to `LANGUAGE_NAMES` in `server/runtime.js` so agents reply in it.

## Project structure

```
server/
  index.js      HTTP server, REST API, live updates (Server-Sent Events)
  runtime.js    24/7 scheduler: runs each agent's queue, recurring tasks, retries, daily budget
  providers.js  AI brains: Claude (Anthropic SDK), OpenAI and compatible APIs, and local AI
  local.js      Local AI on this PC: finds Ollama/LM Studio, downloads models, starts and installs Ollama
                (public/js/localtypes.js lists the kinds of local AI app it knows)
  connections.js  The Connections screen: what's connected, a real test of each, starting with Windows
  upgrade.js    The one-click upgrade: internet, Ollama and model updates, a stronger model, self-study
  training.js   Self-training: skills, XP, the practice brief, what a training taught
  research.js   The Research Lab: angles, the report brief, sources
  errors.js     Clear messages for AI provider errors, and the free key test
                (the AI debugger lives in runtime.js: debugTask)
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
  store.js      Task persistence and spending (data/state.json)
  connect.js    iPad mode: access code, Wi-Fi addresses, QR codes
  uploads.js    Files given to agents: storage, and what each task gets
  system.js     PC check for Settings, opening the browser
public/
  js/world.js   Floor plan: rooms, doors, furniture, hangout spots, pathfinding
  js/iso.js     Isometric geometry and drawing helpers
  js/art-room.js   Floors, stone walls, rugs, banners, torches
  js/art-items.js  Furniture and props, still and animated (fire, crystals, forge)
  js/sprites.js    The agents as fantasy adventurers, and their portraits
  js/render.js  The renderer: cached sprites, depth sorting, light and shadow
  js/game.js    Agent movement and behaviour, chats, camera, minimap
  js/ui.js      The interface: rail, panel views, live feed, missions, research, training, AI usage, settings
  js/missions.js   The 35 ready-made missions (shared with the server and the web version)
  js/journal.js    An agent's journal of the last week (shared)
  js/markdown.js   Safe Markdown for agents' answers
  js/sound.js   Sound effects and ambience (Web Audio, no files)
  fonts/        Cinzel, the title font (SIL Open Font License)
  js/models.js  Models, prices, file kinds, levels
  js/sectors.js The Money engine: each agent's sector, jobs, schedules and rules
  js/transport.js  Connection to the server (swapped out in the web version)
  js/extract.js Reads any file: zips, Office documents, text detection
  locales/      Translations
  manifest.webmanifest, icons/   Home Screen app (iPad/iPhone/Android)
web/
  transport.js  In-page engine for the web version (Claude via your account, saved tasks)
windows/        Double-click launchers and README for the Windows package
scripts/
  build-web.js      Bundles the web version into one HTML file (`npm run build:web`)
  build-windows.js  Builds the Windows package (`npm run build:windows`)
  check.js          Checks that every room and spot is reachable (`npm run check`)
.github/workflows/windows.yml  Builds and tests the package on Windows for every push
```
