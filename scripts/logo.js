// Draws Agent HQ's logo in every size and place it is used, from the one
// drawing below: the gold diamond (the building), with the night inside it and
// the AI core, a turquoise crystal, in the middle.
//
//   node scripts/logo.js      (needs Playwright's Chromium, like the browser checks)
//
//   public/icons/logo.svg, logo-small.svg   the interface (small: under 40 px)
//   public/icons/icon-*.png                 phones, tablets, notifications
//   public/favicon.ico
//   desktop/art/                            the Windows program and its installer
//   site/icon.svg, site/touch.png           the website
//
// The files are kept in the repository, so nobody needs this to build.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const at = (p) => path.join(ROOT, p);

// A square standing on its corner, with round corners: `rx`.
const diamond = (side, rx, extra = '', cy = 256) => `<rect x="${256 - side / 2}" y="${cy - side / 2}" width="${side}" height="${side}" rx="${rx}" transform="rotate(45 256 ${cy})" ${extra}/>`;

const DEFS = `<defs>
<linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffe7a3"/><stop offset=".45" stop-color="#f7bd45"/><stop offset="1" stop-color="#e08a1e"/></linearGradient>
<linearGradient id="n" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1c2f52"/><stop offset="1" stop-color="#0a1020"/></linearGradient>
<linearGradient id="e" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8ffff2"/><stop offset="1" stop-color="#2fcfc6"/></linearGradient>
</defs>`;

// The whole drawing.
export const LOGO = `${DEFS}
${diamond(388, 104, 'fill="url(#g)"')}
${diamond(364, 94, 'fill="none" stroke="#fff6d6" stroke-opacity=".55" stroke-width="8"')}
${diamond(276, 74, 'fill="#b8660f" fill-opacity=".55"', 250)}
${diamond(268, 70, 'fill="url(#n)"', 258)}
${diamond(116, 26, 'fill="url(#e)"')}
<path d="M256 186 L318 248 Q256 232 194 248 Z" fill="#fff" fill-opacity=".38"/>`;

// Small, only what still reads: the diamond, the night, the crystal.
export const SMALL = `${DEFS}
${diamond(400, 100, 'fill="url(#g)"')}
${diamond(268, 60, 'fill="#0d1628"')}
${diamond(128, 22, 'fill="#45e3d8"')}`;

const svg = (inner, box = '0 0 512 512') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}">${inner.replace(/\n/g, '')}</svg>\n`;

// On a tile, for the places that cut icons out themselves (phones). `scale`: of the drawing in it.
const tile = (scale, radius) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><defs><radialGradient id="sky" cx=".5" cy=".36" r=".8"><stop offset="0" stop-color="#2b4a7d"/><stop offset=".55" stop-color="#152543"/><stop offset="1" stop-color="#0a1020"/></radialGradient><radialGradient id="glow" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#7eb0ff" stop-opacity=".5"/><stop offset="1" stop-color="#7eb0ff" stop-opacity="0"/></radialGradient></defs>
<rect width="512" height="512" rx="${radius}" fill="url(#sky)"/><circle cx="256" cy="256" r="${300 * scale + 40}" fill="url(#glow)"/>
<g transform="translate(${256 - 256 * scale} ${256 - 256 * scale}) scale(${scale})">${LOGO}</g></svg>`;

// The night behind the installer's pictures and the start screen: a few stars, and the building's floors below.
const stars = (w, h, n, seed = 7) => {
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  return Array.from({ length: n }, () => `<circle cx="${(rnd() * w).toFixed(1)}" cy="${(rnd() * h).toFixed(1)}" r="${(0.6 + rnd() * 1.3).toFixed(2)}" fill="${rnd() > 0.7 ? '#ffd98a' : '#cfe4ff'}" opacity="${(0.25 + rnd() * 0.6).toFixed(2)}"/>`).join('');
};
const fontFace = () => `@font-face{font-family:SG;src:url(data:font/woff2;base64,${fs.readFileSync(at('public/fonts/space-grotesk-latin.woff2')).toString('base64')});font-weight:300 700}`;

// The installer's picture at the side (164 × 314 at 100 %; drawn at 2x, Windows scales it).
const side = () => `<style>${fontFace()}body{margin:0}</style><svg xmlns="http://www.w3.org/2000/svg" width="328" height="628" viewBox="0 0 164 314"><defs>
<linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0a1226"/><stop offset=".6" stop-color="#1b3058"/><stop offset="1" stop-color="#3b4f7a"/></linearGradient>
<radialGradient id="gl" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#7eb0ff" stop-opacity=".5"/><stop offset="1" stop-color="#7eb0ff" stop-opacity="0"/></radialGradient></defs>
<rect width="164" height="314" fill="url(#bg)"/>${stars(164, 200, 46)}
<circle cx="82" cy="102" r="86" fill="url(#gl)"/><svg x="26" y="46" width="112" height="112" viewBox="0 0 512 512">${LOGO}</svg>
<text x="82" y="186" text-anchor="middle" font-family="SG" font-weight="700" font-size="21" fill="#fff" letter-spacing="-.4">Agent HQ</text>
${city()}</svg>`;
// Ten lit offices, one for each agent.
function city() {
  const houses = [[4, 40, 26], [32, 64, 22], [56, 48, 24], [82, 78, 24], [108, 54, 22], [132, 38, 28]];
  let lit = 0;
  return houses.map(([x, h, w], i) => {
    let out = `<rect x="${x}" y="${314 - h}" width="${w}" height="${h + 6}" rx="4" fill="${i % 2 ? '#0c1730' : '#101d3a'}"/>`;
    for (let y = 314 - h + 8; y < 306; y += 12) for (let k = 0; k < 2; k++) {
      const on = (i * 5 + y + k * 7) % 3 === 0 && lit < 10;
      if (on) lit++;
      out += `<rect x="${x + 5 + k * (w / 2 - 2)}" y="${y}" width="${w / 2 - 7}" height="6" rx="1.5" fill="${on ? (lit % 3 ? '#ffd27a' : '#5ff0e4') : '#22335a'}"/>`;
    }
    return out;
  }).join('');
}
// macOS' icons are a tile with air around it (824 of 1024), and a soft shadow.
const macTile = () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><defs><filter id="sh" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="12" stdDeviation="14" flood-opacity=".32"/></filter></defs><g filter="url(#sh)"><svg x="100" y="100" width="824" height="824" viewBox="0 0 512 512">${tile(0.8, 115).replace(/^<svg[^>]*>|<\/svg>$/g, '')}</svg></g></svg>`;
// The window of the .dmg (640 × 420): the program on the left, the Applications folder on the right, an arrow between them.
const dmg = () => `<style>${fontFace()}body{margin:0}</style><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 420"><defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f4f7fd"/><stop offset="1" stop-color="#d5e0f3"/></linearGradient><linearGradient id="ar" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#f7bd45"/><stop offset="1" stop-color="#2fcfc6"/></linearGradient></defs>
<rect width="640" height="420" fill="url(#bg)"/><svg x="205" y="26" width="46" height="46" viewBox="0 0 512 512">${LOGO}</svg><text x="262" y="59" font-family="SG" font-weight="700" font-size="30" fill="#101d3a" letter-spacing="-.6">Agent HQ</text>
<path d="M276 210h74m-22-20 22 20-22 20" fill="none" stroke="url(#ar)" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
<text x="320" y="352" text-anchor="middle" font-family="SG" font-weight="500" font-size="16" fill="#31456e">Drag Agent HQ into Applications</text><text x="320" y="376" text-anchor="middle" font-family="SG" font-size="14" fill="#5b6f97">Agent HQ’yu Applications klasörüne sürükle</text></svg>`;
// The strip at the top of the other pages (150 × 57), on the wizard's white.
const header = () => `<style>${fontFace()}body{margin:0}</style><svg xmlns="http://www.w3.org/2000/svg" width="300" height="114" viewBox="0 0 150 57"><rect width="150" height="57" fill="#fff"/>
<text x="95" y="34.5" text-anchor="end" font-family="SG" font-weight="700" font-size="17" fill="#101d3a" letter-spacing="-.3">Agent HQ</text><svg x="100" y="6" width="45" height="45" viewBox="0 0 512 512">${LOGO}</svg></svg>`;

// .ico: PNG pictures (Windows Vista and on), the small ones as plain bitmaps, which every program can read.
function ico(images) {
  const entries = images.map(({ size, png, rgba }) => {
    if (size >= 64) return { size, data: png };
    const head = Buffer.alloc(40);
    head.writeUInt32LE(40, 0); head.writeInt32LE(size, 4); head.writeInt32LE(size * 2, 8);
    head.writeUInt16LE(1, 12); head.writeUInt16LE(32, 14); head.writeUInt32LE(size * size * 4, 20);
    const pixels = Buffer.alloc(size * size * 4);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const from = ((size - 1 - y) * size + x) * 4;
      const to = (y * size + x) * 4;
      pixels[to] = rgba[from + 2]; pixels[to + 1] = rgba[from + 1]; pixels[to + 2] = rgba[from]; pixels[to + 3] = rgba[from + 3];
    }
    return { size, data: Buffer.concat([head, pixels, Buffer.alloc(Math.ceil(size / 32) * 4 * size)]) };
  });
  const dir = Buffer.alloc(6 + entries.length * 16);
  dir.writeUInt16LE(1, 2); dir.writeUInt16LE(entries.length, 4);
  let offset = dir.length;
  entries.forEach((e, i) => {
    const o = 6 + i * 16;
    dir[o] = e.size % 256; dir[o + 1] = e.size % 256;
    dir.writeUInt16LE(1, o + 4); dir.writeUInt16LE(32, o + 6);
    dir.writeUInt32LE(e.data.length, o + 8); dir.writeUInt32LE(offset, o + 12);
    offset += e.data.length;
  });
  return Buffer.concat([dir, ...entries.map((e) => e.data)]);
}
// .icns, macOS' icon file: PNG pictures under the names it has for their sizes.
function icns(images) {
  const names = { 16: ['icp4'], 32: ['icp5', 'ic11'], 64: ['ic12'], 128: ['ic07'], 256: ['ic08', 'ic13'], 512: ['ic09', 'ic14'], 1024: ['ic10'] };
  const parts = images.flatMap(({ size, png }) => names[size].map((name) => {
    const head = Buffer.alloc(8);
    head.write(name, 0, 'latin1');
    head.writeUInt32BE(png.length + 8, 4);
    return Buffer.concat([head, png]);
  }));
  const head = Buffer.alloc(8);
  head.write('icns', 0, 'latin1');
  head.writeUInt32BE(8 + parts.reduce((n, p) => n + p.length, 0), 4);
  return Buffer.concat([head, ...parts]);
}
// .bmp, 24 bits: what the installer's maker takes.
function bmp(width, height, rgba) {
  const row = Math.ceil((width * 3) / 4) * 4;
  const out = Buffer.alloc(54 + row * height);
  out.write('BM', 0); out.writeUInt32LE(out.length, 2); out.writeUInt32LE(54, 10);
  out.writeUInt32LE(40, 14); out.writeInt32LE(width, 18); out.writeInt32LE(height, 22);
  out.writeUInt16LE(1, 26); out.writeUInt16LE(24, 28); out.writeUInt32LE(row * height, 34);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const from = ((height - 1 - y) * width + x) * 4;
    const to = 54 + y * row + x * 3;
    out[to] = rgba[from + 2]; out[to + 1] = rgba[from + 1]; out[to + 2] = rgba[from];
  }
  return out;
}

async function main() {
  const { chromium } = createRequire(import.meta.url)('playwright');
  const browser = await chromium.launch();
  const page = await browser.newPage();
  // a picture of `html` (an SVG, perhaps with a style), as PNG and as raw pixels
  const draw = async (html, width, height = width) => {
    await page.setViewportSize({ width, height });
    await page.setContent(`<style>html,body{margin:0;background:transparent}body>svg{display:block;width:${width}px;height:${height}px}</style>${html}`);
    await page.evaluate(() => document.fonts.ready);
    const png = await page.screenshot({ omitBackground: true });
    const rgba = Buffer.from(await page.evaluate(async (src) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.width; c.height = img.height;
      const g = c.getContext('2d');
      g.drawImage(img, 0, 0);
      return Array.from(g.getImageData(0, 0, c.width, c.height).data);
    }, `data:image/png;base64,${png.toString('base64')}`));
    return { size: width, png, rgba };
  };
  const save = (file, data) => {
    fs.mkdirSync(path.dirname(at(file)), { recursive: true });
    fs.writeFileSync(at(file), data);
    console.log(`${file} (${(data.length / 1024).toFixed(1)} KB)`);
  };
  save('public/icons/logo.svg', svg(LOGO));
  save('public/icons/logo-small.svg', svg(SMALL));
  for (const size of [180, 192, 512]) save(`public/icons/icon-${size}.png`, (await draw(tile(0.8, size === 180 ? 0 : 112), size)).png);
  save('public/icons/icon-maskable-512.png', (await draw(tile(0.66, 0), 512)).png);
  save('public/icons/logo-256.png', (await draw(svg(LOGO), 256)).png);
  const sizes = [];
  for (const size of [16, 20, 24, 32, 40, 48, 64, 128, 256]) sizes.push(await draw(svg(size < 40 ? SMALL : LOGO), size));
  save('desktop/art/icon.ico', ico(sizes));
  save('desktop/art/icon.png', sizes.at(-1).png);
  save('desktop/art/logo.svg', svg(LOGO));
  save('public/favicon.ico', ico(sizes.filter((s) => [16, 32, 48].includes(s.size))));
  const s = await draw(side(), 328, 628);
  save('desktop/art/installer-side.bmp', bmp(328, 628, s.rgba));
  const h = await draw(header(), 300, 114);
  save('desktop/art/installer-header.bmp', bmp(300, 114, h.rgba));
  const mac = [];
  for (const size of [16, 32, 64, 128, 256, 512, 1024]) mac.push(await draw(macTile(), size));
  save('desktop/art/icon.icns', icns(mac));
  save('desktop/art/dmg.png', (await draw(dmg(), 640, 420)).png);
  save('desktop/art/dmg@2x.png', (await draw(dmg(), 1280, 840)).png);
  save('site/icon.svg', svg(SMALL));
  save('site/touch.png', (await draw(tile(0.8, 0), 180)).png);
  await browser.close();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
