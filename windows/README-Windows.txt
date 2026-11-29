AI AGENT HQ FOR WINDOWS
=======================

Agent HQ runs AI models on this PC, keeps them running, and puts ten AI agents
to work on your tasks. No API key, nothing to pay per task: what the agents
read and write stays on this PC (only their web searches go out, and
Settings > "Offline mode" stops those too).

Start
-----
Double-click "Start Agent HQ". A black window opens and your browser shows the
guild hall, where your ten agents live and work.
Keep the black window open: the agents work while it runs. Close it to stop
them (an Ollama that Agent HQ started stops too and frees the memory).

The first time, Windows may say "Windows protected your PC" because this app isn't
from the Microsoft Store. Click "More info", then "Run anyway".

Set up the local AI (the first time: it does it by itself)
----------------------------------------------------------
The first time Agent HQ starts, it sets up everything it needs by itself:
it installs Ollama (a free app, no administrator needed) with winget,
Windows' own app installer, or else with Ollama's own installer, which it
downloads from ollama.com, checks it's signed by Ollama and runs quietly;
then it starts Ollama, downloads the model that suits this PC and loads it
into memory. The setup window and the black window show each step and the
download's progress (you can close the setup window meanwhile). That's all.
Only if neither way works, click "Download Ollama", run the installer, and
the setup carries on by itself. Another model can be picked in the setup
window, or on the Local AI page later.

From then on the local AI starts by itself whenever Agent HQ starts: Agent HQ
starts Ollama, loads the team's model so the first task starts at once, and
starts Ollama again if it stops or crashes. Tasks you give while it's starting
or loading wait in the queue and run as soon as it's ready. The chip in the
top bar shows where it stands, and a banner gives the fix one click away when
something's wrong (Start it now, Download a model, Use a smaller model...).

The Local AI page
-----------------
"Local AI" on the rail (or the O key) is where you manage the AI on this PC:
- The engine: running or not, its version, the team's model and whether it
  runs on the graphics card or the processor. Start, Restart, Load now, Free
  the memory.
- This PC: memory, graphics card, processor cores and free disk space.
- Models on this PC: size, what each can do (tools, images, thinking), which
  agents use it, its speed. Use for the team, Load / Unload, Test speed,
  Try it (ask it anything), Update and Remove.
- Get more models: the recommended ones, each marked "fits this PC", "tight"
  or "too big", or any model from ollama.com by its name. Downloads show
  their progress and can be cancelled.
- How the local AI runs: start it with Agent HQ, how long a model stays in
  memory, how much text it reads at once, how many agents use it at once.
- Check everything: the doctor (see below).

Model         Download   Your PC should have
qwen3:4b      2.5 GB     8 GB RAM            light, fine for most tasks
bonsai-2:9b   3.2 GB     8 GB RAM            small, also reads images
qwen3:8b      5.2 GB     16 GB RAM           good balance
ornith-1.5:9b 6.6 GB     16 GB RAM           newer, also reads images
qwen3.8:27b   18 GB      32 GB RAM or a 24 GB graphics card   strongest

No graphics card (a mini PC, a server): the processor runs the AI, and the
bigger the model the slower, so the setup picks qwen3:4b there. To keep the
screen smooth too: Settings > Graphics on this device > Low (fewer frames and
effects) or Off (no map, just the panels). Auto chooses Low by itself when
the browser draws without a graphics card.

Check the local AI (the doctor)
-------------------------------
Double-click "Check the local AI" (Agent HQ must be running), or click "Check
everything" on the Local AI page. It checks Ollama, its version, the model,
tools, memory, a test answer and its speed, the graphics card and disk space,
and fixes what it can.

Getting better over time
------------------------
The agents and the model improve by themselves while nothing else waits:
- Speed tuning: Agent HQ measures how the team's model runs fastest on this
  PC (how much text it reads at once, so that all of it fits on the graphics
  card) and always loads it that way, so it's loaded once and stays fast.
  gemma4:12b, for example, comes with room for 256,000 tokens and doesn't
  fit on a home graphics card like that. It measures the first time the team
  is idle (tasks wait a moment), when something changes, and every week.
  The Training page shows the speed before and after.
- Reviews: after a task, its agent scores its own result 1-10, says what
  would have made it better and keeps one lesson for next time.
- Playbooks: after a few lessons, an agent writes 5 to 8 rules from them and
  its best work, and follows them in every task (its Skills tab shows them).
- The weekly exam: the team's model answers the same seven questions every
  week, checked automatically, so you see whether the team got better.
- Tuning: the exam is taken with the model's own settings, a careful and a
  creative one, and once with thinking; the best is used for all its work.
- Training: an agent with nothing to do for 20 minutes practises one of its
  skills and saves something useful to the team library.
The Training page (P) shows it all, says who trains next and when, and has
buttons to tune for speed, run the exam, tune the model or review now. "Train
now" and "Train everyone now" always work, also when training by itself is
switched off.
Settings > Thinking: "Plan first, then work" (the default) lets a model that
can think do so at the start of a task and answer the steps after it straight
away, which is much faster than thinking before every step. Double-click "Improve the local AI" to do a round of all
of it at once (Agent HQ must be running).

Best AI for this PC
-------------------
Training page, "Best AI for this PC": an AI looks at this PC (memory,
graphics card, processor, disk), the models you have and could download,
how fast and how well they ran here, and what the team works on, and says
which model the team should use. Ask Brain 1 (Claude or Gemini: it gets only
those numbers and model names, never your tasks or files) or the local AI
itself (nothing leaves this PC). Its pick is checked: only models from the
list, marked "fits this PC", "tight" or "too big". "Use for the team" (or
"Download and use") switches the team to it in one click.

Our own AI
----------
Agent HQ has a small AI of its own, written from scratch and trained only on
this PC from your team's work (Training page, "Our own AI"). It is tiny next
to the local model and does not do your tasks. It learns whenever the team is
idle (up to an hour a day; it stops the moment a task starts), grows a size
when it has learned what its size can hold, and takes over small decisions
once it has proven it gets them right, so the team gets faster:
- Plan or go: a task it's sure is a quick one is answered straight away,
  without the local model thinking out a plan first.
- Ready the next agent: while the team is idle, the local model reads the
  instructions of the agent that works next (the one you start writing to,
  one whose task starts soon, or its guess), so that task starts without the
  wait.
- Fast lane (with Brain 1): an answer it's sure is fine reaches you at once,
  and Brain 1 checks it afterwards.
It also reads the web: the pages your agents open, pages or topics you give
it ("What it reads on the web", then "Read it"), and while the team is idle
the topics of your latest tasks, which it looks up by itself (up to 20 pages
a day, or 0, 10 or 50). Public web pages only, never your PC or home network.
Offline mode stops it, and "Learn from the web" switches it off.
Each job has to be earned (for example: right in 90% of 30 sure guesses) and
is taken back when it gets worse. The page shows the proof and the time
saved, and has a switch for each job and for the whole thing. Everything it
learns stays in the data\own folder on this PC.

Bunker mode: when the internet is gone
--------------------------------------
The local AI runs without the internet; what the agents lose is the web.
Bunker mode gives them a library to use instead: Wikipedia, medical and
emergency guides, repair manuals and more, downloaded once to a drive of
yours while the internet works. "Bunker" on the rail (or the G key):
1. Pick the drive. Measure each drive (it says SSD or hard disk) and click
   "Use for the library" on the best one. Use the SSD, an M.2 NVMe one if you
   have it: searches jump around the files, and an SSD does that 10 to 100
   times faster than a hard disk. A hard disk is fine as the spare ("Use as
   spare"): packs that don't fit go there, and it's a good place for a copy
   of the AgentHQ-Bunker folder.
2. Pick what to download. The ticked kit (health and survival guides,
   Turkish and English Wikipedia text, Wikivoyage, Wikibooks) comes to
   roughly 60 to 70 GB, plus up to about 20 GB for its search index. The
   page adds up the real sizes. Click Download.
3. Let it fill. Packs download one at a time and carry on after a dropped
   connection or a restart, from where they stopped. Each is checked, then
   indexed (English Wikipedia: roughly an hour on an SSD). When there is a
   newer edition of a pack, it says "New edition": "Update" gets it, and
   the old one is removed once the new one is ready.
4. Keep a copy on the hard disk: "Make a copy" (under the drives) copies
   the library to the spare drive, and "Keep it up to date by itself" adds
   each new pack to it. If the SSD fails or is unplugged, the Bunker page
   offers "Use the copy", and the agents keep their library.
The database is the file bunker.db in the AgentHQ-Bunker folder: every
article's title and first lines and an index of their words. Search and read
the library on the Bunker page.
When the internet goes, nothing has to be switched: a web search or page
read that fails gets the library's answer instead, and in Offline mode the
agents search and read only the library. Our own AI reads library articles
too (Bunker page, "Library articles for it to read"), which lets it grow to
its biggest sizes. It stays small (32 million numbers at most; the team's
model has 12 billion): what keeps the agents knowing things offline is the
library, read by the local AI.
This needs no extra install: SQLite comes with the Node.js in this package.

Two brains (optional)
---------------------
Brain 2 is the AI on this PC: it does all of your tasks. Brain 1 is Agent
HQ's own brain on Claude or Gemini, with your own API key, and its only job
is to check the local AI's work and make the local AI better. It never does
your tasks. To connect it: Training (P) > "Connect Claude or Gemini" (or
Settings > Brain 1), pick the service, paste your key, pick a model and press
"Test and connect". Once connected it:
- checks every answer before you see it (a score from 1 to 10 and a lesson
  for the agent's memory),
- sends weak work (5/10 or lower) back to the local agent once, with notes on
  what to fix, and keeps the better of the two answers,
- writes the agents' playbooks,
- gives the local model a weekly check-up and writes coach notes the model
  reads with every task ("Check-up now" runs one at once),
- writes the "Debug with AI" reports.
Each of these can be switched off, and you set the most questions a day
(100 by default). What is sent to the service: the task text and the local
AI's answers, the agents' lessons, the local model's exam results and speed,
and what a screen shows when you debug it. Never your keys, files or the
agents' memories. Offline mode switches Brain 1 off too, and "Disconnect and
delete the keys" removes the key from this PC.

Getting around
--------------
The rail on the left leads everywhere: Team, Live, Results, Quests, Missions,
Research, Money, Training, Local AI, AI usage, Library, Records, Trophies,
Connect and Upgrade. The live feed along the bottom shows each step the team
takes, and a label above every working agent on the map says what it is doing
right now (the speech-bubble button in the map controls turns the labels off).
Keys: H team, W live, I missions, S research, P training, O local AI,
A AI usage, G bunker.

Looks
-----
When Agent HQ first opens, pick its look (Settings > Look, or the V key,
changes it later). Each draws the guild hall as a different kind of game,
with its own art style, world, effects and characters:
  Classic Dungeon  fantasy RPG: torch-lit stone halls under a starry night
  Cozy Island      life sim: a sunny floating island, pastels, sparkles and
                   cute round characters with big shiny eyes
  Retro Pixel      8-bit arcade: chunky pixel art in an old console's colours
  Space Station    sci-fi: stars, a ringed planet, the crew in space helmets
  Sketchbook       hand-drawn: pencil lines and shading on a notebook page
  Cartoon Town     toon: thick outlines, bold colours, cute characters
  Hologram         strategy screen: a see-through projection over a grid
  Neon City        cyberpunk: rain, neon and a skyline; glowing visors
The screens are dressed to match. Retro Pixel is the lightest on the PC.

Your documents
--------------
Library > Your documents: add folders of your own PDFs, Word, Excel,
PowerPoint and text files. Agent HQ reads them into an index on this PC and
the agents search and read them by themselves when a task is about your
documents, saying which document and page each fact comes from. They are
only read, never changed, never sent anywhere. Scanned PDFs (pictures of
pages) and PDFs that need a password are listed as not readable.
PDFs you give an agent (Files tab) are read as text too now.

Pictures
--------
Install a free image app and start it: ComfyUI (comfy.org) or Stable
Diffusion WebUI Forge / AUTOMATIC1111 (with --api). Agent HQ finds it by
itself; Connections > Pictures shows it and makes a test picture. Pixel (and
any agent asked for a picture) then makes real images, saved as PNG in its
files. Nothing goes online.

Chat
----
Chat (Q) talks with the local AI on this PC, like a chat with Claude: pick
any local AI app and model at the top. Its thinking shows as it thinks,
then folds ("Thought for 6 s"). With "Terminal: ask me" it may ask to run a
command in PowerShell: you see it and choose Allow, Always allow in this
chat, or Don't run. Risky commands always ask. Chats are kept in data\chats.

Local Web
---------
Local Web (Z) searches what's downloaded to this PC like a web search
engine: the Bunker's offline articles (Wikipedia and more), your documents
and the team library. Results open as clean pages whose links lead to the
other downloaded articles. All articles and Random article are on its front
page. The chat's AI can search and read Local Web too.

Terminal
--------
Terminal (X) runs PowerShell commands on this PC for any adjustment
(ollama list, nvidia-smi, environment variables...). cd carries over,
Up/Down bring back earlier commands, Ctrl+C stops one. Only on the PC itself.
The chat uses this same terminal: its commands show up here, the Terminal
button in the chat shows it under the conversation, and "Ask" on a command
asks the chat about it.

Finding your local AI
---------------------
Local AIs > Search this PC asks every program listening on the PC whether
it's a local AI (any port), lists the AI apps installed but not running
(Start starts Ollama or LM Studio), and counts the models on disk.

Voice
-----
The microphone button in every task box writes what you say. Press J (or
the microphone at the top) and say "Nova, ..." to give a task out loud.
The speaker button on a result reads it aloud with Windows' own voices.
Settings > Voice: the voice, the speed, and reading finished work aloud.
Speech-to-text uses the browser's online speech service (Edge, Chrome).

Live: what they're doing
------------------------
Live shows every agent at work: what it's doing, which step it's on, how fast
its AI writes, and every step of the team. A task shows its steps as a
timeline, the web pages it used and its speed. An agent's Journal tab shows
what it did over the last week, day by day.

Debug with AI
-------------
Most screens have a "Debug with AI" button at the top (the Local AI page, the
team, each agent, Live, Finished work, the Quest log, the Money engine,
Missions, the Research Lab, Training, AI usage, the Library, Records,
Connections, Settings and the Upgrade). Agent HQ first checks the screen
itself and shows each problem with its fix one click away (for example "Wake
Echo up", "Try failed tasks again", "Download qwen3:8b"); then the AI (Brain 1
when it's connected, else the AI on this PC) reads it all and explains what's
happening, what's wrong and how to fix it.
A failed task has its own "Debug with AI" button too.

Missions and the Research Lab
-----------------------------
Missions has 35 ready-made jobs (make money, research, use AI, learn, create
content, career and business, everyday life): answer a few questions and the
right agents work through it one after another. The Research Lab asks several
agents to research one question from different angles at once; Sage then
writes one report with sources and saves it to the library.

AI usage
--------
AI usage (A) shows, per model, the answers, tokens, writing speed and time,
and what the same work would have cost with an online AI service ("saved").

Other local AI apps
-------------------
Settings > Local AI > "Local AIs" works with LM Studio, llama.cpp, Jan, LocalAI,
vLLM, KoboldCpp, text-generation-webui, GPT4All, llamafile, Msty or any server
that speaks the OpenAI or Ollama API. "Scan this PC" finds the ones running;
or pick one, and the window fills in its address and says how to start it.
Then choose the whole team or one agent and a model, and click "Use it".

One-click upgrade of the local AI
---------------------------------
Click "Upgrade" on the rail at the left (or press U). In one go the local AI
connects to the internet (offline mode off, a real search test, and local
models search the web before each task), Ollama and the models are updated,
the team moves to a stronger model if your PC has the memory for one, and
every agent studies its own results and your thumbs up / down to write
lessons for itself. Untick the steps you don't want. Tick "Upgrade by itself
every week" and it repeats weekly while no agent is busy.

Money engine (earn online with one click)
-----------------------------------------
Click "Money" on the rail at the left (or press E), fill in "Tell the agents
about you" (your skills, country, budget, time, platforms and goal) and click
"Start the money engine". Each agent then works its own sector on a schedule
(opportunities, digital products, e-commerce, articles, social posts, designs,
small tools, freelance clients, money tracking) and prepares finished work,
and every morning Sage gives you a short to-do list. You publish and sell; the
agents don't spend money or sign up for anything. It runs on the local AI, so
it's free per task. "Stop" ends it.

Connections
-----------
"Connect" on the rail (or the K key, or Settings > Connections) shows
everything the agents can use, each with a Test button:
- Local AI: what the agents think with.
- Web research: built-in, or a free Brave Search or Tavily key for better results.
- Phone notifications: see below.
- Publishing automation: make a Zapier, Make or n8n automation that starts with
  a webhook, paste its link and click Test. The agents then send it their posts
  (you approve each one, or let them publish automatically) and the automation
  posts them to your accounts. Agent HQ never sees your passwords.
- Work folder: a folder (for example in OneDrive) that gets a copy of every
  file the agents make, one folder per agent.
- Your apps, Phone and iPad, and
- Start with Windows: one switch, the same as the "Start with Windows" launcher.

Earnings
--------
In the Money engine, the Earnings tracker records the money you really make
(amount, currency, which sector, what it was) and shows this month, the last
7 days, a 30-day chart and the best sectors. Or just tell an agent "I sold 2
planners for $9 today" and it records it. The agents read it and focus on
what sells.

Set a monthly goal (for example 10,000 TRY): a bar shows how far you are and
about how much a day is still needed, and the agents work towards it.
"Download as CSV" saves the tracker for Excel or Google Sheets.

Giving tasks
------------
Click an agent and write the task. Under "More options" you can set a priority,
repeat it (every hour, every day at 09:00, on weekdays...), start it later,
hand the result on to another agent ("then give it to Quill to write a blog
post") and save it as a template. Press ? in the app for all keyboard shortcuts.

Finished work
-------------
When an agent finishes, a message with an Open button appears, a glowing scroll
floats over its head and "Results" on the rail counts the new results.
Results (or the D key) lists everything the team delivered,
newest first: a title, a summary, the next steps and the files made. Open one
to tick off its next steps, read it full screen, and give it a thumbs up or
down: the agent remembers your feedback, and "Ask ... to redo it" sends it
back with your notes. Recurring tasks keep their earlier results. Star a
result to keep it forever; "Download all (.zip)" saves every result as files.
Tasks that couldn't finish are under "Problems": once you fixed the cause (a
model, the local AI, a link), "Try all again" restarts them all.

Agents can ask you a question when they need your decision: a ! appears above
them and a banner shows the question. They also share a team Library of
documents (add your own facts there), and the rail has the Quest log of all
tasks, Records (30 days of work and the AI's tokens) and Trophies.

Phone notifications
-------------------
Settings > Phone notifications: paste an ntfy.sh topic link (free ntfy app),
a Discord or Slack webhook, or a Telegram bot link, and your phone gets a
message when a task finishes, fails or an agent asks you something.
Tick "Summary of the day" and pick a time to also get one message a day with
what the team did, the results waiting for you, the money you recorded and
your monthly goal.

Work hours
----------
Settings > Work hours: let the team work only between two times, for example
09:00 to 18:00, or at night (22:00 to 07:00). Outside them a moon banner says
the team is resting; tasks wait and start again at the set time. Urgent
tasks always start right away.

Your own apps (.bat, .exe)
--------------------------
An agent can run programs you made. Open the agent, go to the Apps tab, click
"Add app" and paste the file's full path (in File Explorer: Shift + right-click
the file > "Copy as path"). Describe what the app does and what input it takes,
then click Test. The app gets the agent's arguments as %1 %2 ..., its text on
standard input (set /p TEXT=) and in AGENT_INPUT / AGENT_INPUT_FILE. Files it
saves in the AGENT_WORKSPACE folder show up in the agent's Files tab.

Other launchers
---------------
Start Agent HQ (iPad mode)    Also lets an iPad or phone on your Wi-Fi open the office.
                              Scan the QR code in the black window with the iPad's camera.
                              If Windows asks about network access, allow "Private networks".
Start with Windows            Starts Agent HQ by itself whenever you sign in, so the
                              agents keep working 24/7. Undo with "Stop starting with Windows".
                              (Connections > Start with Windows does the same.)

Working 24/7
------------
Stop the PC from sleeping: Settings > System > Power > Screen and sleep > set sleep to Never.

PC requirements
---------------
The AI runs on this PC, so memory matters most.
Minimum: Windows 10 or 11 (64-bit), 2-core processor, 8 GB RAM, 6 GB free disk
(Agent HQ, Ollama and a small model), 1280x720 screen. No graphics card is
needed: the processor can run the model. Internet only to download models and
for web research.
Recommended: Windows 11, 4 cores, 16 GB RAM or more, a graphics card with 8 GB+
memory (many times faster), 20 GB free disk, 1920x1080 screen.
Settings > "PC requirements" and the Local AI page check this PC for you.

Your data
---------
Tasks, settings and the files you give agents are stored in the "data" folder
next to this file. Delete it to start fresh. The models are kept by Ollama
(in your user folder, .ollama), not in "data".
To back up, use Settings > Backup > "Download backup". "Restore a backup" loads
it again, also on another PC.
