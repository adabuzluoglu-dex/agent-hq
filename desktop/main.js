// Agent HQ as a program (Windows, macOS, Linux): a window of its own around the interface, a
// start screen, and an icon by the clock. Agent HQ itself runs beside it,
// exactly as in the .zip package (server.js). Closing the window leaves the
// agents at work; "Quit Agent HQ" on the icon ends everything.
//
// The program's folder belongs to the installer. What the person makes is in
//   …/data      the same data folder as in the .zip
//   …/window    what the window remembers, and its log
// of its folder in the person's home (server/datadir.js says where), and
// neither an update nor the uninstaller touches it.
//
//   Agent HQ.exe [--background]   only the icon by the clock (Start with Windows)
//   Agent HQ.exe --quit           ends the one that runs (the installer uses it)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { app, BrowserWindow, clipboard, dialog, Menu, nativeImage, Notification, screen, session, shell, Tray, WebContentsView } from 'electron';
import { copyOldData, findOldData } from './old-data.js';
import { portFree, Server } from './server.js';
import { words } from './words.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NAME = 'Agent HQ';
const ID = 'com.agenthq.app';
const STRIP = 36; // the height of the title strip
const NIGHT = '#0a1020';
const WINDOWS = process.platform === 'win32';
const MAC = process.platform === 'darwin';
const APP = process.env.AGENT_HQ_APP || (MAC ? path.join(process.resourcesPath, 'hq', 'app') : path.join(path.dirname(process.execPath), 'app'));
const { programHome } = await import(pathToFileURL(path.join(APP, 'server', 'datadir.js')));
const login = await import(pathToFileURL(path.join(APP, 'server', 'shortcut.js')));
const NODE = process.env.AGENT_HQ_NODE || path.join(APP, 'node', WINDOWS ? 'node.exe' : 'bin/node');
const HOME = process.env.AGENT_HQ_HOME || programHome();
const DATA = path.join(HOME, 'data');
const art = (name) => path.join(HERE, 'art', name);
const quiet = process.argv.includes('--background');

app.setName(NAME);
app.setPath('userData', path.join(HOME, 'window'));
app.setAppUserModelId(ID);

let win = null; // the frame with the title strip
let view = null; // the interface in it
let splash = null;
let tray = null;
let server = null;
let leaving = false;
let placed = false; // the interface has drawn itself, and is in its place
let t = words('en');

// ---------- what the window remembers ----------
const MEMORY = path.join(HOME, 'window', 'remember.json');
let memory = {};
try {
  memory = JSON.parse(fs.readFileSync(MEMORY, 'utf8'));
} catch {
  // (the first start)
}
function remember(patch) {
  Object.assign(memory, patch);
  try {
    fs.mkdirSync(path.dirname(MEMORY), { recursive: true });
    fs.writeFileSync(MEMORY, JSON.stringify(memory));
  } catch {
    // (only the window's size)
  }
}
function note(text) {
  try {
    fs.mkdirSync(path.join(HOME, 'window'), { recursive: true });
    fs.appendFileSync(path.join(HOME, 'window', 'window.log'), `${new Date().toISOString()} ${text}\n`);
  } catch {
    // (nowhere to write)
  }
}

// ---------- the start screen ----------
function openSplash() {
  splash = new BrowserWindow({ width: 460, height: 340, frame: false, transparent: true, resizable: false, maximizable: false, show: false, icon: art(WINDOWS ? 'icon.ico' : 'icon.png'), title: NAME, webPreferences: { sandbox: true } });
  splash.loadFile(path.join(HERE, 'splash.html'), { query: { say: t('starting') } });
  splash.once('ready-to-show', () => splash?.show());
}
const splashSay = (text) => splash?.webContents.executeJavaScript(`document.getElementById('say').textContent = ${JSON.stringify(text)}`).catch(() => {});
function closeSplash() {
  splash?.destroy();
  splash = null;
}

// ---------- the window ----------
const ours = (url) => {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname) && u.port === String(server?.port);
  } catch {
    return false;
  }
};
// Every other address opens in the browser or the program Windows has for it.
function outside(url) {
  if (/^agenthq:\/\/browser/i.test(url)) return void shell.openExternal(`http://localhost:${server.port}/`).catch(() => {});
  if (/^(https?|mailto|tel|ms-settings):/i.test(url)) shell.openExternal(url).catch(() => {});
}
function guard(contents) {
  contents.setWindowOpenHandler(({ url }) => {
    if (ours(url) || url === 'about:blank' || url.startsWith('blob:')) {
      return { action: 'allow', overrideBrowserWindowOptions: { width: 1100, height: 800, autoHideMenuBar: true, icon: art(WINDOWS ? 'icon.ico' : 'icon.png'), title: NAME, backgroundColor: NIGHT, webPreferences: { sandbox: true, plugins: true } } };
    }
    outside(url);
    return { action: 'deny' };
  });
  contents.on('did-create-window', (w) => {
    w.setMenuBarVisibility(false);
    guard(w.webContents);
  });
  contents.on('will-navigate', (e, url) => {
    if (ours(url) || url.startsWith('blob:')) return;
    e.preventDefault();
    outside(url);
  });
  contents.on('context-menu', (e, p) => {
    const items = [];
    const add = (key, click, enabled = true) => items.push({ label: t(key), click, enabled });
    if (p.isEditable) {
      add('cut', () => contents.cut(), p.editFlags.canCut);
      add('copy', () => contents.copy(), p.editFlags.canCopy);
      add('paste', () => contents.paste(), p.editFlags.canPaste);
      add('all', () => contents.selectAll());
    } else if (p.selectionText.trim()) add('copy', () => contents.copy());
    if (p.mediaType === 'image') {
      add('copyImage', () => contents.copyImageAt(p.x, p.y));
      add('saveImage', () => contents.downloadURL(p.srcURL));
    }
    if (p.linkURL && !ours(p.linkURL)) add('copyLink', () => clipboard.writeText(p.linkURL));
    if (items.length) Menu.buildFromTemplate(items).popup();
  });
}
function layout() {
  if (!win || win.isDestroyed()) return;
  const { width, height } = win.getContentBounds();
  const top = win.isFullScreen() ? 0 : STRIP;
  view.setBounds({ x: 0, y: placed ? top : height - 2, width, height: Math.max(0, height - top) });
}
function createWindow() {
  // where it was, if that screen is still there
  const b = memory.bounds;
  const there = b && screen.getAllDisplays().some(({ workArea: a }) => b.x < a.x + a.width - 80 && b.x + b.width > a.x + 80 && b.y >= a.y - 20 && b.y < a.y + a.height - 80);
  const area = screen.getPrimaryDisplay().workAreaSize;
  win = new BrowserWindow({
    ...(there ? b : { width: Math.min(1500, area.width), height: Math.min(940, area.height) }),
    minWidth: 420, minHeight: 480, show: false, autoHideMenuBar: true, title: NAME, icon: art(WINDOWS ? 'icon.ico' : 'icon.png'), backgroundColor: NIGHT,
    titleBarStyle: 'hidden',
    ...(MAC ? { trafficLightPosition: { x: 12, y: 11 } } : { titleBarOverlay: { color: NIGHT, symbolColor: '#dfe7f5', height: STRIP } }),
    webPreferences: { sandbox: true },
  });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(HERE, 'strip.html'), { query: { say: t('starting'), system: process.platform } });
  view = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true, plugins: true } });
  view.setBackgroundColor(NIGHT);
  // (the interface knows it's in this window: public/js/voice.js)
  view.webContents.setUserAgent(`${view.webContents.getUserAgent()} AgentHQ-Window`);
  win.contentView.addChildView(view);
  guard(view.webContents);
  layout();
  for (const e of ['resize', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen']) win.on(e, layout);
  let wait = 0;
  const keep = () => {
    clearTimeout(wait);
    wait = setTimeout(() => win && !win.isDestroyed() && !win.isMinimized() && !win.isFullScreen() && remember({ bounds: win.getNormalBounds(), max: win.isMaximized() }), 400);
  };
  for (const e of ['resize', 'move', 'maximize', 'unmaximize']) win.on(e, keep);
  win.on('focus', () => view.webContents.focus());
  view.webContents.on('render-process-gone', (e, d) => {
    note(`page gone: ${d.reason} ${d.exitCode}`);
    if (d.reason !== 'clean-exit') setTimeout(() => view?.webContents.reload(), 800);
  });
  view.webContents.on('did-fail-load', (e, code, text, url, main) => main && code !== -3 && !leaving && setTimeout(() => view?.webContents.loadURL(url), 1000));
  win.on('close', (e) => {
    if (leaving) return;
    e.preventDefault();
    win.hide();
    if (memory.told) return;
    remember({ told: true });
    if (Notification.isSupported()) new Notification({ title: t('stillTitle'), body: t('stillText'), icon: art('icon.png') }).show();
  });
  win.on('session-end', () => quit()); // (Windows is shutting down)
}
function show() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  if ((memory.max ?? true) && !win.isVisible()) win.maximize(); // (the building wants room)
  win.show();
  win.focus();
}

// ---------- the icon by the clock ----------
const STARTUP = WINDOWS ? path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', `${NAME}.lnk`) : '';
const autostarts = () => (WINDOWS ? fs.existsSync(STARTUP) : login.autostartInfo(APP).enabled);
const canAutostart = () => WINDOWS || login.autostartInfo(APP).supported;
// (the same shortcut as Connections › Start with Windows writes: one switch, in two places)
function autostart(on) {
  try {
    if (!WINDOWS) login.setAutostart(APP, on);
    else if (on) shell.writeShortcutLink(STARTUP, 'create', { target: process.execPath, args: '--background', appUserModelId: ID, description: NAME });
    else fs.rmSync(STARTUP, { force: true });
  } catch (err) {
    note(`start with Windows: ${err.message}`);
  }
}
function trayMenu() {
  return Menu.buildFromTemplate([
    { label: t('open'), click: show },
    { label: t('browser'), click: () => outside('agenthq://browser') },
    { type: 'separator' },
    ...(canAutostart() ? [{ label: t('autostart'), type: 'checkbox', checked: autostarts(), click: (i) => autostart(i.checked) }] : []),
    { label: t('data'), click: () => shell.openPath(DATA) },
    { type: 'separator' },
    { label: t('quit'), click: () => quit() },
  ]);
}
function createTray() {
  tray = new Tray(WINDOWS ? art('icon.ico') : nativeImage.createFromPath(art('icon.png')).resize({ width: MAC ? 18 : 22 }));
  tray.setToolTip(NAME);
  if (!MAC) tray.on('click', show);
  // (made anew each time: Start with Windows may have changed in the interface)
  if (WINDOWS) tray.on('right-click', () => tray.popUpContextMenu(trayMenu()));
  else if (MAC) for (const e of ['click', 'right-click']) tray.on(e, () => tray.popUpContextMenu(trayMenu()));
  else tray.setContextMenu(trayMenu());
}
// Windows shows a program's notifications only when its Start menu entry carries its identity.
// An AppImage has no installer: it puts itself in the desktop's menu, with its logo. (TryExec: once
// the file is deleted, the entry isn't shown any more.)
function ownMenuEntry() {
  const file = process.env.APPIMAGE;
  if (process.platform !== 'linux' || !file) return;
  const share = path.dirname(HOME);
  const q = `"${file.replace(/(["$`\\])/g, '\\$1')}"`;
  try {
    const icon = path.join(share, 'icons', 'hicolor', '256x256', 'apps', 'agent-hq.png');
    fs.mkdirSync(path.dirname(icon), { recursive: true });
    fs.copyFileSync(art('icon.png'), icon);
    fs.mkdirSync(path.join(share, 'applications'), { recursive: true });
    fs.writeFileSync(path.join(share, 'applications', 'agent-hq.desktop'), `[Desktop Entry]\nType=Application\nName=Agent HQ\nComment=Your AI team, on your own PC\nComment[tr]=Yapay zekâ ekibin, kendi bilgisayarında\nExec=${q}\nTryExec=${file}\nIcon=${icon}\nTerminal=false\nCategories=Office;Utility;\nStartupWMClass=agent-hq\n`);
    if (autostarts()) autostart(true); // (the AppImage may have moved)
  } catch (err) {
    note(`menu entry: ${err.message}`);
  }
}
function ownShortcuts() {
  if (!WINDOWS || !fs.existsSync(path.join(path.dirname(process.execPath), 'Uninstall Agent HQ.exe'))) return;
  const link = path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', `${NAME}.lnk`);
  try {
    if (fs.existsSync(link) && shell.readShortcutLink(link).appUserModelId !== ID) shell.writeShortcutLink(link, 'update', { target: process.execPath, icon: process.execPath, iconIndex: 0, appUserModelId: ID, description: NAME });
    // Start with Windows still opening the unzipped one from before
    if (autostarts() && path.basename(shell.readShortcutLink(STARTUP).target || '').toLowerCase() !== 'agent hq.exe') {
      fs.rmSync(STARTUP, { force: true });
      autostart(true);
    }
  } catch (err) {
    note(`shortcuts: ${err.message}`);
  }
}

// ---------- the start ----------
const ask = (opts) => dialog.showMessageBox(splash || win || undefined, { title: NAME, noLink: true, icon: nativeImage.createFromPath(art('icon.png')), ...opts }).then((r) => r.response);

async function offerOldData() {
  if (fs.existsSync(path.join(DATA, 'config.json')) || memory.askedOld || quiet) return;
  splashSay(t('looking'));
  await new Promise((r) => setTimeout(r, 300)); // (the start screen is drawn first)
  const roots = process.env.AGENT_HQ_OLD ? [process.env.AGENT_HQ_OLD] : (MAC ? ['desktop', 'downloads', 'home'] : ['desktop', 'documents', 'downloads', 'home']).map((k) => app.getPath(k)).concat(WINDOWS ? ['C:\\'] : []);
  const [old] = findOldData(roots, { not: DATA });
  if (!old) return;
  const day = new Date(old.at).toLocaleDateString(app.getLocale(), { day: 'numeric', month: 'long', year: 'numeric' });
  const answer = await ask({ type: 'question', message: t('oldTitle'), detail: t('oldText', { dir: old.dir, day }), buttons: [t('oldYes'), t('oldNo')], defaultId: 0, cancelId: 1 });
  if (answer !== 0) return remember({ askedOld: true });
  if (!(await stopOther())) return;
  splashSay(t('copying'));
  try {
    await copyOldData(old.data, DATA);
    remember({ askedOld: true });
    note(`data copied from ${old.dir}`);
  } catch (err) {
    note(`copying: ${err.stack}`);
    await ask({ type: 'warning', message: t('copyFailed'), detail: t('copyFailedText', { err: err.message }), buttons: [t('ok')] });
  }
}

// An Agent HQ started some other way holds the port (and maybe the data): it is asked to go first.
async function stopOther() {
  const other = new Server({ app: APP, node: NODE, dataDir: DATA, port: server.port });
  if (!(await other.answers())) return true;
  const go = quiet ? 1 : await ask({ type: 'question', message: t('otherTitle'), detail: t('otherText'), buttons: [t('otherYes'), t('otherNo')], defaultId: 0, cancelId: 1 });
  if (go !== 0) {
    await quit();
    return false;
  }
  return other.stop();
}

async function begin() {
  t = words(app.getLocale(), process.platform);
  if (!quiet) openSplash();
  createTray();
  ownShortcuts();
  ownMenuEntry();
  server = new Server({ app: APP, node: NODE, dataDir: DATA, port: Number(process.env.PORT) || 3000 });
  await offerOldData();
  if (leaving || !(await stopOther())) return;
  // (another program has the port: the next free one)
  for (let p = server.port, i = 0; i < 20; i++, p++) {
    if (await portFree(p)) {
      server.port = p;
      break;
    }
  }
  splashSay(t('starting'));
  const ses = session.defaultSession;
  const ALLOWED = ['notifications', 'clipboard-read', 'clipboard-sanitized-write', 'fullscreen', 'pointerLock'];
  ses.setPermissionRequestHandler((wc, permission, done) => done(ALLOWED.includes(permission) && ours(wc.getURL())));
  ses.setPermissionCheckHandler((wc, permission, origin) => ALLOWED.includes(permission) && ours(origin || wc?.getURL()));
  createWindow();
  let first = true;
  server.on('up', () => {
    note(`Agent HQ answers on ${server.port}`);
    if (!first) return; // (it fell and stood up again: the page comes back by itself)
    first = false;
    let opened = false;
    const open = async () => {
      if (opened) return;
      opened = true;
      if (quiet) return note('running in the background');
      // (the page draws its first picture only once its window is shown, and on a PC without a
      // graphics card that takes seconds: until then it waits at the window's lower edge, two
      // pixels in sight (out of sight it wouldn't draw), and the frame shows the logo, strip.html)
      show();
      closeSplash();
      const drawn = view.webContents.executeJavaScript('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 150))))').catch(() => {});
      await Promise.race([drawn, new Promise((r) => setTimeout(r, 20_000))]);
      placed = true;
      layout();
      note('window open');
    };
    view.webContents.once('did-finish-load', () => setTimeout(open, 400));
    setTimeout(() => !leaving && open(), 45_000); // (whatever the page does, a window)
    view.webContents.loadURL(`http://localhost:${server.port}/`);
  });
  server.on('gone', () => setTimeout(() => quit(), 2500)); // (its own goodbye is read first)
  server.on('failed', async (log) => {
    note(`failed: ${log}`);
    closeSplash();
    if (leaving) return;
    const again = await ask({ type: 'error', message: t('failTitle'), detail: t('failText', { log }), buttons: [t('again'), t('close')], defaultId: 0, cancelId: 1 });
    if (again !== 0) return quit();
    server.falls = [];
    server.start();
  });
  await server.start();
}

async function quit() {
  if (leaving) return;
  leaving = true;
  note('quitting');
  win?.hide();
  closeSplash();
  tray?.destroy();
  await server?.stop();
  app.exit(0);
}

const page = () => view?.webContents;
const zoom = (step) => page()?.setZoomLevel(step ? Math.max(-3, Math.min(4, page().getZoomLevel() + step)) : 0);
// the keys people know, although no menu is shown
const key = (accelerator, click) => ({ label: accelerator, accelerator, click });
Menu.setApplicationMenu(Menu.buildFromTemplate([
  ...(MAC ? [{ role: 'appMenu' }] : []),
  { label: 'Edit', submenu: ['undo', 'redo', 'cut', 'copy', 'paste', 'selectAll'].map((role) => ({ role })) },
  { label: 'View', submenu: [key('F5', () => page()?.reload()), key('CmdOrCtrl+R', () => page()?.reload()), key('F11', () => win?.setFullScreen(!win.isFullScreen())), key('CmdOrCtrl+Plus', () => zoom(0.5)), key('CmdOrCtrl+=', () => zoom(0.5)), key('CmdOrCtrl+-', () => zoom(-0.5)), key('CmdOrCtrl+0', () => zoom(0))] },
  ...(MAC ? [{ role: 'windowMenu' }] : []),
]));

if (!app.requestSingleInstanceLock() || process.argv.includes('--quit')) app.exit(0); // (the running one hears it below)
else {
  app.on('second-instance', (e, argv) => (argv.includes('--quit') ? quit() : argv.includes('--background') ? null : show()));
  app.on('activate', () => placed && show()); // (macOS: its picture in the Dock)
  app.on('window-all-closed', () => {}); // (the icon by the clock stays)
  app.on('child-process-gone', (e, d) => note(`${d.type} gone: ${d.reason} ${d.exitCode}`));
  app.on('before-quit', (e) => {
    if (leaving) return;
    e.preventDefault();
    quit();
  });
  process.on('uncaughtException', (err) => note(err.stack || err));
  process.on('unhandledRejection', (err) => note(err?.stack || err));
  app.whenReady().then(begin).catch((err) => {
    note(err.stack);
    dialog.showErrorBox(NAME, String(err.message));
    app.exit(1);
  });
}
