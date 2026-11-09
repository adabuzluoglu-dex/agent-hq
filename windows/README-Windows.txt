AI AGENT HQ FOR WINDOWS
=======================

Start
-----
Double-click "Start Agent HQ". A black window opens and your browser shows the
guild hall, where your ten agents live and work.
Keep the black window open: the agents work while it runs. Close it to stop them.

The first time, Windows may say "Windows protected your PC" because this app isn't
from the Microsoft Store. Click "More info", then "Run anyway".

Getting around
--------------
The rail on the left leads everywhere: Team, Live, Results, Quests, Missions,
Research, Money, Training, AI usage, Library, Records, Trophies, Connect and
Upgrade. The live feed along the bottom shows each step the team takes, and a
label above every working agent on the map says what it is doing right now
(the speech-bubble button in the map controls turns the labels off).
Keys: H team, W live, I missions, S research, P training, A AI usage.

Live: what they're doing
------------------------
Live shows every agent at work: what it's doing, which step it's on, how fast
its AI writes, and every step of the team. A task shows its steps as a
timeline, the web pages it used and its speed. An agent's Journal tab shows
what it did over the last week, day by day.

Missions and the Research Lab
-----------------------------
Missions has 35 ready-made jobs (make money, research, use AI, learn, create
content, career and business, everyday life): answer a few questions and the
right agents work through it one after another. The Research Lab asks several
agents to research one question from different angles at once; Sage then
writes one report with sources and saves it to the library.

Training and AI usage
---------------------
Agents on the AI on this PC train themselves when they have had nothing to do
for 20 minutes: each picks a skill to improve, practises by making something
for the team library and writes down what it learned. The Training page shows
their skills and lessons ("Train now" to start one). AI usage shows the tokens,
speed and cost of every model, what working locally saved, and a speed test
for each local model.

Give the agents a brain
-----------------------
The first time, a setup window opens in the office. Choose where the AI runs:

- On this PC (free and private): click "Install Ollama" if it isn't installed
  yet (a free app, about 1 GB), then pick a model (the one marked with a star
  fits your PC) and click "Download and connect". Nothing is paid per task.
  16 GB of RAM or a graphics card makes it faster; 8 GB works with a small
  model. Settings > "Offline mode" keeps everything on this PC.
- Online: paste an Anthropic API key (from https://console.anthropic.com) or an
  OpenAI API key and click "Test and connect". The key is checked for free
  before it's saved.

Until the AI is connected, the tasks you give wait in the queue.

The setup then asks about you (your skills, country, budget, time and goal),
shows the Connections, and lets you start the money engine.

You pay the AI provider for what the agents use. Set a daily spending limit in
the setup window or in Settings: work pauses when it's reached and continues
the next day. The top bar shows what was spent today.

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
agents don't spend money or sign up for anything. It uses AI credits: the
daily spending limit in Settings caps the cost. "Stop" ends it.

Connections
-----------
"Connect" on the rail (or the K key, or Settings > Connections) shows
everything the agents can use, each with a Test button:
- Web research: built-in, or a free Brave Search or Tavily key for better results.
- Phone notifications: see below.
- Publishing automation: make a Zapier, Make or n8n automation that starts with
  a webhook, paste its link and click Test. The agents then send it their posts
  (you approve each one, or let them publish automatically) and the automation
  posts them to your accounts. Agent HQ never sees your passwords.
- Work folder: a folder (for example in OneDrive) that gets a copy of every
  file the agents make, one folder per agent.
- Your apps, Phone and iPad, the daily spending limit, and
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
key, the connection, the spending limit), "Try all again" restarts them all.

Agents can ask you a question when they need your decision: a ! appears above
them and a banner shows the question. They also share a team Library of
documents (add your own facts there), and the rail has the Quest log of all
tasks, Records (30 days of work and costs) and Trophies.

Phone notifications
-------------------
Settings > Phone notifications: paste an ntfy.sh topic link (free ntfy app),
a Discord or Slack webhook, or a Telegram bot link, and your phone gets a
message when a task finishes, fails or an agent asks you something.
Tick "Summary of the day" and pick a time to also get one message a day with
what the team did, the results waiting for you, the money you recorded, your
monthly goal and the day's AI cost.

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
Minimum: Windows 10 or 11 (64-bit), 2-core processor, 4 GB RAM, 500 MB free disk,
1280x720 screen, internet connection. No graphics card is needed: the AI runs online.
Recommended: Windows 11, 4 cores, 8 GB RAM, 2 GB free disk, 1920x1080 screen.
Settings > "Minimum PC requirements" checks this PC for you.

Your data
---------
Tasks, settings, API keys and the files you give agents are stored in the "data"
folder next to this file. Delete it to start fresh.
To back up, use Settings > Backup > "Download backup". "Restore a backup" loads
it again, also on another PC.
