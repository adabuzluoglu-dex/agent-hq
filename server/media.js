// The studio's workshop (studio.js uses it): ffmpeg (found on this PC, or
// installed once: winget or Homebrew where they are, else a build from a
// trusted host, checked), a voice from the PC itself when Gemini's isn't
// used (Windows' speech, macOS's say, espeak on Linux), and the video
// itself: each scene's picture slowly zooming, its words over it, soft cuts
// between scenes, the voice, music if the user put some in the studio's
// music folder, as a 1080×1920 MP4 (H.264 + AAC) that Instagram, TikTok
// and YouTube Shorts take.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { unzipSync } from 'fflate';

export class MediaError extends Error {
  constructor(key, detail = '') {
    super(key);
    this.key = key;
    this.detail = String(detail || '').slice(0, 400);
  }
}

export const VIDEO_W = 1080;
export const VIDEO_H = 1920;
export const FPS = 30;
const FADE = 0.35; // the soft cut between scenes, in seconds

// ---------- running a program ----------

export function run(cmd, args, { input = null, timeout = 10 * 60_000, signal, cwd } = {}) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(cmd, args, { windowsHide: true, cwd: cwd || os.homedir(), stdio: [input === null ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
    } catch (err) {
      return reject(err);
    }
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out = (out + d).slice(-200_000)));
    child.stderr.on('data', (d) => (err = (err + d).slice(-200_000)));
    const timer = setTimeout(() => child.kill('SIGKILL'), timeout);
    const onAbort = () => child.kill('SIGKILL');
    signal?.addEventListener('abort', onAbort, { once: true });
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve({ code, out, err });
    });
    if (input !== null) {
      child.stdin.on('error', () => {});
      child.stdin.end(input);
    }
  });
}

// ---------- ffmpeg ----------

const exe = (name, platform = process.platform) => (platform === 'win32' ? `${name}.exe` : name);

// Where ffmpeg may be: the one Agent HQ installed, HQ_FFMPEG_BIN, the PATH,
// and the places winget and Homebrew put it.
export function ffmpegCandidates({ dataDir, env = process.env, platform = process.platform, home = os.homedir() } = {}) {
  const own = path.join(dataDir, 'tools', 'ffmpeg');
  const list = [env.HQ_FFMPEG_BIN, path.join(own, 'bin', exe('ffmpeg', platform)), path.join(own, exe('ffmpeg', platform)), 'ffmpeg'];
  if (platform === 'win32') {
    const local = env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    list.push(path.join(local, 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe'), 'C:\\ffmpeg\\bin\\ffmpeg.exe', path.join(env.ProgramFiles || 'C:\\Program Files', 'ffmpeg', 'bin', 'ffmpeg.exe'));
    // (winget's own folder for the package, before its link appears)
    const pkgs = path.join(local, 'Microsoft', 'WinGet', 'Packages');
    try {
      for (const d of fs.readdirSync(pkgs).filter((n) => /ffmpeg/i.test(n))) {
        for (const sub of fs.readdirSync(path.join(pkgs, d))) list.push(path.join(pkgs, d, sub, 'bin', 'ffmpeg.exe'));
      }
    } catch {
      // none
    }
  }
  if (platform === 'darwin') list.push('/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg');
  if (platform === 'linux') list.push('/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/snap/bin/ffmpeg');
  return [...new Set(list.filter(Boolean))];
}

// The H.264 encoder an ffmpeg has (libx264 best; the system's own otherwise).
export function h264Of(encoders) {
  for (const name of ['libx264', 'h264_videotoolbox', 'h264_mf', 'libopenh264', 'h264_nvenc', 'h264_qsv', 'h264_amf']) if (new RegExp(`\\b${name}\\b`).test(encoders)) return name;
  return '';
}

export async function testFfmpeg(bin) {
  try {
    const v = await run(bin, ['-hide_banner', '-version'], { timeout: 20_000 });
    if (v.code !== 0 || !/ffmpeg version/i.test(v.out)) return null;
    const e = await run(bin, ['-hide_banner', '-encoders'], { timeout: 20_000 });
    return { path: bin, version: (v.out.match(/ffmpeg version (\S+)/) || [])[1] || '', h264: h264Of(e.out), aac: /\baac\b/.test(e.out) };
  } catch {
    return null;
  }
}

export async function findFfmpeg(opts) {
  for (const bin of ffmpegCandidates(opts)) {
    if (bin !== 'ffmpeg' && !fs.existsSync(bin)) continue;
    const found = await testFfmpeg(bin);
    if (found?.h264) return found;
  }
  return null;
}

// ---------- installing ffmpeg once ----------

// Builds for Windows and Linux from the FFmpeg-Builds project on GitHub,
// checked against its list of SHA-256 sums.
export const FFMPEG_BUILDS = 'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest';
export function ffmpegBuild(platform = process.platform, arch = process.arch) {
  if (platform === 'win32' && arch === 'x64') return 'ffmpeg-master-latest-win64-gpl.zip';
  if (platform === 'linux' && arch === 'x64') return 'ffmpeg-master-latest-linux64-gpl.tar.xz';
  if (platform === 'linux' && arch === 'arm64') return 'ffmpeg-master-latest-linuxarm64-gpl.tar.xz';
  return '';
}

async function download(url, file, { onProgress, signal } = {}) {
  let res;
  try {
    res = await fetch(url, { redirect: 'follow', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30 * 60_000)]) : AbortSignal.timeout(30 * 60_000) });
  } catch (err) {
    throw new MediaError('media.downloadFailed', err.cause?.message || err.message);
  }
  if (!res.ok || !res.body) throw new MediaError('media.downloadFailed', `HTTP ${res.status}`);
  const total = Number(res.headers.get('content-length')) || 0;
  const hash = crypto.createHash('sha256');
  const out = fs.createWriteStream(file);
  let got = 0;
  try {
    for await (const chunk of res.body) {
      hash.update(chunk);
      got += chunk.length;
      if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
      onProgress?.(total ? Math.round((got / total) * 100) : 0, got);
    }
  } catch (err) {
    out.destroy();
    fs.rmSync(file, { force: true });
    throw new MediaError('media.downloadFailed', err.message);
  }
  await new Promise((r) => out.end(r));
  return hash.digest('hex');
}

// winget or Homebrew, when the PC has them (they keep ffmpeg up to date).
async function packageManager(platform, onLine) {
  const cmd = platform === 'win32' ? ['winget', ['install', '--id', 'Gyan.FFmpeg', '-e', '--silent', '--accept-package-agreements', '--accept-source-agreements']] : platform === 'darwin' ? ['brew', ['install', 'ffmpeg']] : null;
  if (!cmd) return false;
  try {
    onLine?.(`${cmd[0]} ${cmd[1].join(' ')}`);
    const r = await run(cmd[0], cmd[1], { timeout: 20 * 60_000 });
    return r.code === 0;
  } catch {
    return false;
  }
}

// managers: false skips winget and Homebrew (the checks install from a pretend host).
export async function installFfmpeg({ dataDir, platform = process.platform, arch = process.arch, onProgress, onLine, signal, buildsUrl = FFMPEG_BUILDS, managers = true } = {}) {
  if (managers && (await packageManager(platform, onLine))) {
    const found = await findFfmpeg({ dataDir, platform });
    if (found) return found;
  }
  const name = ffmpegBuild(platform, arch);
  const own = path.join(dataDir, 'tools', 'ffmpeg');
  fs.mkdirSync(own, { recursive: true });
  if (!name) {
    // a Mac without Homebrew: the build evermeet.cx makes (Intel; Apple Silicon runs it too)
    if (platform !== 'darwin') throw new MediaError('media.noBuild', `${platform} ${arch}`);
    const zip = path.join(own, 'ffmpeg.zip');
    onLine?.('evermeet.cx/ffmpeg');
    await download('https://evermeet.cx/ffmpeg/getrelease/zip', zip, { onProgress, signal });
    const files = unzipSync(fs.readFileSync(zip), { filter: (f) => /(^|\/)ffmpeg$/.test(f.name) });
    const bin = Object.values(files)[0];
    if (!bin) throw new MediaError('media.badDownload', 'No ffmpeg in the zip');
    fs.writeFileSync(path.join(own, 'ffmpeg'), bin, { mode: 0o755 });
    fs.rmSync(zip, { force: true });
  } else {
    const file = path.join(own, name);
    onLine?.(`${buildsUrl}/${name}`);
    const sums = await fetch(`${buildsUrl}/checksums.sha256`, { redirect: 'follow', signal: AbortSignal.timeout(60_000) }).then((r) => (r.ok ? r.text() : ''), () => '');
    const want = (sums.split(/\r?\n/).find((l) => l.trim().endsWith(name)) || '').trim().split(/\s+/)[0];
    if (!/^[0-9a-f]{64}$/i.test(want || '')) throw new MediaError('media.noChecksum', name);
    const got = await download(`${buildsUrl}/${name}`, file, { onProgress, signal });
    if (got.toLowerCase() !== want.toLowerCase()) {
      fs.rmSync(file, { force: true });
      throw new MediaError('media.badDownload', 'The download did not match its checksum');
    }
    const bin = path.join(own, 'bin');
    fs.mkdirSync(bin, { recursive: true });
    if (name.endsWith('.zip')) {
      // only ffmpeg and ffprobe come out of the zip
      const files = unzipSync(fs.readFileSync(file), { filter: (f) => /\/bin\/ff(mpeg|probe)\.exe$/i.test(f.name) });
      for (const [n, data] of Object.entries(files)) fs.writeFileSync(path.join(bin, path.basename(n)), data);
    } else {
      const r = await run('tar', ['-xJf', file, '-C', own, '--strip-components=1', '--wildcards', '*/bin/ffmpeg', '*/bin/ffprobe'], { timeout: 10 * 60_000 });
      if (r.code !== 0) throw new MediaError('media.badDownload', r.err.slice(-300));
    }
    fs.rmSync(file, { force: true });
  }
  const found = await findFfmpeg({ dataDir, platform });
  if (!found) throw new MediaError('media.installFailed');
  return found;
}

// ---------- how long a sound or video is ----------

export async function mediaSeconds(ffmpeg, file) {
  const r = await run(ffmpeg, ['-hide_banner', '-i', file], { timeout: 30_000 }).catch(() => ({ err: '' }));
  const m = String(r.err).match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0;
}

// ---------- a voice from the PC itself ----------

// What this PC can speak with: Windows' speech, macOS's say, espeak on Linux.
export async function systemVoice(platform = process.platform) {
  if (platform === 'win32') return 'windows';
  if (platform === 'darwin') return 'say';
  for (const bin of ['espeak-ng', 'espeak']) {
    const r = await run(bin, ['--version'], { timeout: 10_000 }).catch(() => null);
    if (r && r.code === 0) return bin;
  }
  return '';
}

// One line read aloud into a sound file (WAV, or AIFF on a Mac). lang: 'tr', 'en'…
export async function speakLocal(text, file, { lang = 'en', platform = process.platform, signal } = {}) {
  const how = await systemVoice(platform);
  if (!how) throw new MediaError('media.noVoice');
  const code = String(lang || 'en').toLowerCase().replace(/[^a-z]/g, '').slice(0, 2) || 'en';
  if (how === 'windows') {
    const script = [
      '$ErrorActionPreference = "Stop"',
      '[Console]::InputEncoding = [Text.Encoding]::UTF8',
      'Add-Type -AssemblyName System.Speech',
      '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
      // a voice of the text's language; none for it (and not English): exit 3, no voice at all
      `$v = $null; try { $v = $s.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.TwoLetterISOLanguageName -eq '${code}' } | Select-Object -First 1 } catch {}`,
      `if ($v) { $s.SelectVoice($v.VoiceInfo.Name) } elseif ('${code}' -ne 'en') { exit 3 }`,
      `$s.SetOutputToWaveFile('${file.replace(/'/g, "''")}')`,
      '$s.Speak([Console]::In.ReadToEnd())',
      '$s.Dispose()',
    ].join('; ');
    const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { input: text, timeout: 120_000, signal });
    if (r.code === 3) throw new MediaError('media.noVoiceFor', code);
    if (r.code !== 0 || !fs.existsSync(file)) throw new MediaError('media.voiceFailed', r.err.slice(-300));
    return file;
  }
  if (how === 'say') {
    // macOS: a voice of the text's language (say -v '?' lists them: "Yelda   tr_TR   # Merhaba…")
    let pick = [];
    if (code !== 'en') {
      const list = await run('say', ['-v', '?'], { timeout: 15_000 }).catch(() => ({ out: '' }));
      const name = String(list.out).split('\n').map((l) => l.match(/^(.+?)\s+([a-z]{2,3})[_-][A-Za-z]{2,4}\s+#/)).find((m) => m && m[2] === code)?.[1]?.trim();
      if (!name) throw new MediaError('media.noVoiceFor', code);
      pick = ['-v', name];
    }
    const aiff = file.replace(/\.wav$/i, '.aiff');
    const r = await run('say', [...pick, '-o', aiff], { input: text, timeout: 120_000, signal });
    if (r.code !== 0 || !fs.existsSync(aiff)) throw new MediaError('media.voiceFailed', r.err.slice(-300));
    return aiff;
  }
  const r = await run(how, ['-v', code, '-w', file, '--stdin'], { input: text, timeout: 120_000, signal });
  if (r.code !== 0 || !fs.existsSync(file)) throw new MediaError('media.voiceFailed', r.err.slice(-300));
  return file;
}

// ---------- the video ----------

// The filter that makes the video from its scenes. scenes: [{ seconds,
// clip (a video), still (a picture), overlay (the words, a transparent
// picture) }]; voices: [{ start, file }] in seconds; music: a file or ''.
// The inputs are numbered in this order: each scene's picture or clip and
// its overlay, then the voices, then the music.
export function composeArgs({ scenes, voices = [], music = '', out, h264 = 'libx264', size = [VIDEO_W, VIDEO_H], fps = FPS, fade = FADE }) {
  const [W, H] = size;
  const args = ['-hide_banner', '-y'];
  const filters = [];
  let input = 0;
  const labels = [];
  scenes.forEach((s, i) => {
    const sec = Math.max(1, s.seconds);
    const frames = Math.round(sec * fps);
    if (s.clip) {
      // (a clip shorter than its scene holds its last frame to the end)
      args.push('-i', s.clip);
      filters.push(`[${input}:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},fps=${fps},tpad=stop_mode=clone:stop_duration=${sec.toFixed(3)},trim=duration=${sec.toFixed(3)},setpts=PTS-STARTPTS,settb=AVTB,format=yuv420p[b${i}]`);
    } else {
      // one picture, made into the scene's frames by a slow zoom (in on even
      // scenes, out on odd ones), from a copy a bit bigger than the frame
      args.push('-i', s.still);
      const zoom = i % 2 === 0 ? `min(1+0.10*on/${frames},1.10)` : `max(1.10-0.10*on/${frames},1)`;
      const [bw, bh] = [Math.round((W * 1.25) / 2) * 2, Math.round((H * 1.25) / 2) * 2];
      filters.push(`[${input}:v]scale=${bw}:${bh}:force_original_aspect_ratio=increase,crop=${bw}:${bh},zoompan=z='${zoom}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${W}x${H}:fps=${fps},setpts=PTS-STARTPTS,settb=AVTB,format=yuv420p[b${i}]`);
    }
    input++;
    if (s.overlay) {
      args.push('-loop', '1', '-framerate', String(fps), '-t', sec.toFixed(3), '-i', s.overlay);
      filters.push(`[b${i}][${input}:v]overlay=0:0:shortest=1,format=yuv420p[s${i}]`);
      input++;
    } else filters.push(`[b${i}]null[s${i}]`);
    labels.push({ label: `s${i}`, seconds: sec });
  });
  // the scenes one after another, each fading into the next
  let last = labels[0].label;
  let length = labels[0].seconds;
  for (let i = 1; i < labels.length; i++) {
    const offset = Math.max(0, length - fade);
    filters.push(`[${last}][${labels[i].label}]xfade=transition=fade:duration=${fade}:offset=${offset.toFixed(3)}[x${i}]`);
    last = `x${i}`;
    length = offset + labels[i].seconds;
  }
  filters.push(`[${last}]format=yuv420p[vout]`);
  // the sound: each voice at its place, the music under it, faded out at the end
  const sounds = [];
  voices.forEach((v, i) => {
    args.push('-i', v.file);
    const ms = Math.max(0, Math.round(v.start * 1000));
    filters.push(`[${input}:a]aresample=44100,aformat=channel_layouts=stereo,adelay=${ms}|${ms}[v${i}]`);
    sounds.push(`[v${i}]`);
    input++;
  });
  if (music) {
    args.push('-stream_loop', '-1', '-i', music);
    filters.push(`[${input}:a]aresample=44100,aformat=channel_layouts=stereo,volume=${voices.length ? 0.14 : 0.5},afade=t=out:st=${Math.max(0, length - 1.5).toFixed(3)}:d=1.5[m]`);
    sounds.push('[m]');
    input++;
  }
  if (!sounds.length) {
    args.push('-f', 'lavfi', '-t', length.toFixed(3), '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100');
    sounds.push(`[${input}:a]`);
    input++;
  }
  filters.push(`${sounds.join('')}amix=inputs=${sounds.length}:duration=longest:normalize=0,apad,atrim=duration=${length.toFixed(3)}[aout]`);
  const quality = h264 === 'libx264' ? ['-preset', 'veryfast', '-crf', '21', '-profile:v', 'high'] : ['-b:v', '8M'];
  args.push('-filter_complex', filters.join(';'), '-map', '[vout]', '-map', '[aout]', '-c:v', h264, ...quality, '-pix_fmt', 'yuv420p', '-r', String(fps), '-c:a', 'aac', '-b:a', '160k', '-ar', '44100', '-movflags', '+faststart', '-t', length.toFixed(3), out);
  return { args, seconds: length };
}

export async function composeVideo(ffmpeg, opts, { signal } = {}) {
  const { args, seconds } = composeArgs(opts);
  const r = await run(ffmpeg.path, args, { timeout: 20 * 60_000, signal });
  if (r.code !== 0 || !fs.existsSync(opts.out)) throw new MediaError('media.composeFailed', r.err.split('\n').filter((l) => /error|invalid|no such|failed/i.test(l)).slice(-4).join(' ') || r.err.slice(-400));
  return { file: opts.out, seconds };
}

// The cover: one frame of the video, as a JPEG.
export async function coverOf(ffmpeg, video, out, at = 0.8) {
  const r = await run(ffmpeg.path, ['-hide_banner', '-y', '-ss', String(at), '-i', video, '-frames:v', '1', '-q:v', '3', out], { timeout: 60_000 });
  return r.code === 0 && fs.existsSync(out) ? out : '';
}
