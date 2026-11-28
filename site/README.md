# Agent HQ website

The product page for Agent HQ 1.1: one static page, no build step.

```
site/
  index.html   the page (English in the HTML; Turkish in site.js)
  site.css     the design: light and dark, with the system or the toggle
  site.js      English / Turkish, light / dark, the chat demo in the hero, copying the checksum
  assets/      screenshots of the app, and og.jpg for link previews
  fonts/       Bricolage Grotesque, Figtree and JetBrains Mono (SIL Open Font License, see OFL.txt)
```

**See it locally:** `npx http-server site` (or `python3 -m http.server -d site`), then open the address it prints.

**Put it online:** any static host serves the `site` folder as it is: GitHub Pages (a Pages workflow that uploads the `site` folder, or its files on a `gh-pages` branch), Netlify, Cloudflare Pages or Vercel (publish folder `site`, no build command).

**The download buttons** point to the newest release (`/releases/latest/download/AgentHQ-Windows-x64.zip`), so they keep working when a new version is published. The version, size and SHA-256 shown in the download card are v1.1.0's: change them with the next release.

**The chat demo** at the top is plain HTML, not a screenshot, so it follows the language and works with the keyboard: *Allow*, *Always allow in this chat* and *Don't run* do what they do in the app, and *Start again* plays the thinking again (instantly when the visitor prefers less motion).

**New screenshots:** the pictures in `assets/` were taken from the running app in the dark theme: the hall at 1440 × 900 (1.5×), the panels and windows (chat, Local Web, terminal, Search this PC, the setup window) at 2× and resized to 1600 px wide, and the looks as crops of the hall. Keep the names to replace them.
