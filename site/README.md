# Agent HQ website

The product page for Agent HQ: one static page, no build step.

```
site/
  index.html   the page (English in the HTML; Turkish in site.js)
  site.css     the design: dark first, light with the system or the toggle
  site.js      English / Turkish, light / dark, the looks gallery
  assets/      screenshots of the app
  fonts/       Space Grotesk (SIL Open Font License)
```

**See it locally:** `npx http-server site` (or `python3 -m http.server -d site`), then open the address it prints.

**Put it online:** any static host serves the `site` folder as it is: GitHub Pages (a Pages workflow that uploads the `site` folder, or its files on a `gh-pages` branch), Netlify, Cloudflare Pages or Vercel (publish folder `site`, no build command).

**The download button** points to the repository's latest release (`/releases/latest`). Publish a release with `AgentHQ-Windows-x64.zip` attached (from `npm run build:windows`) so the button has a file to give.

**New screenshots:** the pictures in `assets/` were taken from the running app at 1440 × 900 in the dark theme, with several agents at work (the close-ups at twice the resolution). Keep the same names to replace them.
