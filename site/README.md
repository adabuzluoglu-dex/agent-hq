# Agent HQ website

The product page for Agent HQ: one static page, no build step.

```
site/
  index.html   the page (English in the HTML; Turkish in site.js)
  site.css     the design: light and dark, with the system or the toggle
  site.js      English / Turkish, light / dark, the chat demo in the hero, the download for the visitor's system
  assets/      screenshots of the app, and og.jpg for link previews
  fonts/       Bricolage Grotesque, Figtree and JetBrains Mono (SIL Open Font License, see OFL.txt)
```

**See it locally:** `npx http-server site` (or `python3 -m http.server -d site`), then open the address it prints.

**Put it online:** any static host serves the `site` folder as it is: GitHub Pages (a Pages workflow that uploads the `site` folder, or its files on a `gh-pages` branch), Netlify, Cloudflare Pages or Vercel (publish folder `site`, no build command).

**The download buttons** point to the newest release (`/releases/latest/download/AgentHQ-<system>-<arch>.zip` or `.tar.gz`), so they keep working when a new version is published. The big button at the top offers the visitor's own system: Windows gets its package at once, a Mac or Linux goes to the choice (Apple Silicon or Intel, x64 or ARM). The version shown (v0.2.3) changes with the next release; the SHA-256 of every file is on the release page.

**The chat demo** at the top is plain HTML, not a screenshot, so it follows the language and works with the keyboard: *Allow*, *Always allow in this chat* and *Don't run* do what they do in the app, and *Start again* plays the thinking again (instantly when the visitor prefers less motion).

**Screenshots:** the pictures in `assets/` were taken from the running app in the dark theme, with a pretend local AI so the agents look busy. The 3D headquarters (`hq3d.jpg`, also cropped for `og.jpg`; `hq-card.jpg`, a crop) is 1440 × 900 at 1.5×, drawn in headless Chromium with SwiftShader and `?graphics=3d` at full detail, with the page's and the server's clocks moved to a December afternoon. `hq-walk.jpg` is the view of someone walking about, without the interface, at 1×. `looks3d.jpg` (the look chooser) and `rail3d.jpg` (the menu's 3D things, put side by side) are from the same view. `autonomous.jpg`, `studio.jpg` and `who-does-it.jpg` are parts of the pages at 2× with Graphics: Off; the studio's channel is a made-up one, its three videos were really made by the studio (cards, no voice). The 0.14 pages (`accounts.jpg`, `chat-chrome.jpg`, `server.jpg`) are crops of 1440 × 900 at 2×, resized to 1600 px wide; the Chrome tabs show real sites opened by the agents' tasks. The older pictures (chat, Local Web, terminal, Search this PC, the setup window, the 2.5D looks) are from 0.13. Keep the names to replace them.
