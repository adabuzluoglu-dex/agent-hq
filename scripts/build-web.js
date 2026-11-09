// Builds the web version (for iPad and any browser, hosted on claude.ai) as
// ONE self-contained HTML file: web/dist/agent-hq.html.
//
// It reuses the game and interface from public/ unchanged and swaps the
// server connection (public/js/transport.js) for the in-page engine in
// web/transport.js. Each module is wrapped in its own scope, imports become
// lookups of the wrapped module's exports, and the translations are inlined.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

// Dependency order: every module comes after the modules it imports.
const MODULES = [
  ['./world.js', 'public/js/world.js'],
  ['./iso.js', 'public/js/iso.js'],
  ['./art-room.js', 'public/js/art-room.js'],
  ['./art-items.js', 'public/js/art-items.js'],
  ['./sprites.js', 'public/js/sprites.js'],
  ['./render.js', 'public/js/render.js'],
  ['./models.js', 'public/js/models.js'],
  ['./sectors.js', 'public/js/sectors.js'],
  ['./digest.js', 'public/js/digest.js'],
  ['./earnings.js', 'public/js/earnings.js'],
  ['./missions.js', 'public/js/missions.js'],
  ['./journal.js', 'public/js/journal.js'],
  ['./localtypes.js', 'public/js/localtypes.js'],
  ['./game.js', 'public/js/game.js'],
  ['./i18n.js', 'public/js/i18n.js'],
  ['./markdown.js', 'public/js/markdown.js'],
  ['./sound.js', 'public/js/sound.js'],
  ['./extract.js', 'public/js/extract.js'],
  ['./agents.js', 'server/agents.js'],
  ['./transport.js', 'web/transport.js'],
  ['./ui.js', 'public/js/ui.js'],
];

// The page can't load files from elsewhere, so fonts go in as data URIs.
function inlineFonts(css) {
  return css.replace(/url\('\/fonts\/([\w.-]+\.woff2)'\)/g, (_, file) => {
    const data = fs.readFileSync(path.join(ROOT, 'public/fonts', file)).toString('base64');
    return `url('data:font/woff2;base64,${data}')`;
  });
}

const varName = (spec) => `__mod_${path.basename(spec, '.js').replace(/\W/g, '_')}`;

function wrap(spec, source) {
  const exported = [];
  let body = source.replace(/^import\s*\{([^}]*)\}\s*from\s*'([^']+)';?\s*$/gm, (_, names, from) => {
    if (!MODULES.some(([s]) => s === from)) throw new Error(`${spec}: unknown import ${from}`);
    const fields = names.split(',').map((n) => n.trim()).filter(Boolean).map((n) => n.replace(/\s+as\s+/, ': '));
    return `const { ${fields.join(', ')} } = ${varName(from)};`;
  });
  if (/^\s*import\s/m.test(body)) throw new Error(`${spec}: unsupported import form`);
  body = body.replace(/^export\s+((?:async\s+)?function\*?|class|const|let)\s+([A-Za-z_$][\w$]*)/gm, (_, kind, name) => {
    exported.push(name);
    return `${kind} ${name}`;
  });
  if (/^export\s/m.test(body)) throw new Error(`${spec}: unsupported export form`);
  // async so a module may use top-level await (ui.js does)
  return `const ${varName(spec)} = await (async () => {\n${body}\nreturn { ${exported.join(', ')} };\n})();\n`;
}

function build() {
  const html = read('public/index.html');
  const bodyMatch = html.match(/<body>([\s\S]*)<\/body>/);
  if (!bodyMatch) throw new Error('public/index.html has no <body>');
  // ui.js hides what the web version doesn't support (e.g. the 📱 button)
  const body = bodyMatch[1].replace(/\s*<script[^>]*src="\/js\/ui\.js"[^>]*><\/script>/, '');

  const locales = {};
  for (const file of fs.readdirSync(path.join(ROOT, 'public/locales'))) {
    if (file.endsWith('.json')) locales[path.basename(file, '.json')] = JSON.parse(read(`public/locales/${file}`));
  }

  const script = [
    `globalThis.HQ_LOCALES = ${JSON.stringify(locales)};`,
    ...MODULES.map(([spec, file]) => wrap(spec, read(file))),
  ].join('\n');
  if (script.includes('</script')) throw new Error('bundle contains </script');

  // The claude.ai page skeleton supplies <!doctype>, <head> and <body>, so the
  // file starts with its own <title> and <style>.
  const out = [
    '<title>Agent HQ</title>',
    `<style>\n${inlineFonts(read('public/style.css'))}</style>`,
    body.trim(),
    `<script type="module">\n${script}</script>`,
    '',
  ].join('\n');

  const dest = path.join(ROOT, 'web/dist/agent-hq.html');
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, out);
  console.log(`Built ${path.relative(ROOT, dest)} (${(out.length / 1024).toFixed(0)} KB)`);
}

build();
