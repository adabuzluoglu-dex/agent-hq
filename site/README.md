# Agent HQ website

The product page for Agent HQ: one static page, no build step. It is a copy of https://torunlarai.eu/agent-hq/, which is made in the torunlarai.eu site's own repository; change it there and copy it here again, so the two stay the same.

```
site/
  index.html     the page (English in the HTML, Turkish in the data-tr attributes)
  css/, js/      the design, the English / Turkish switch, the scroll animations and the download for the visitor's system
  assets/3d/     the 3D objects: each .bin is a set of WebP frames that turns as you scroll (-s small screens, -l large)
  assets/hq/     screenshots of the app; look-*.jpg are the eight looks
  fonts/         Inter and Space Grotesk (SIL Open Font License, see the OFL-*.txt files)
```

**See it locally:** `python3 -m http.server -d site`, then open the address it prints.

**Links:** the canonical address is torunlarai.eu/agent-hq/; the links to the author's pages and to Torunlar Dental AI, and the site search, lead to torunlarai.eu.

**The download buttons** point to the newest release (`/releases/latest/download/…`), and the version in the hero is read from the newest release when the page opens, so neither needs a change for a new version.
