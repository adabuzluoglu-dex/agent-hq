/* torunlarai.eu: site script
   Icons, English/Turkish, the "find" window, live site previews and live GitHub data.
   Everything that moves with the scroll is in motion.js. */
(function () {
  'use strict';

  // the folder of the site, so the same script also works one level down (agent-hq/, dental-ai/)
  var ROOT = (function () { var c = document.currentScript; return c ? c.getAttribute('src').replace(/js\/site\.js.*$/, '') : ''; })();
  // shown live inside the Projects page (that frame has this name): the ways out and the dock are left to the page around it
  if (window.name === 'ada-live') document.documentElement.classList.add('framed');

  /* ---------- Icons (inline so they also work when the page is opened as a file) ---------- */
  var S = function (id, body, vb) {
    return '<symbol id="i-' + id + '" viewBox="' + (vb || '0 0 24 24') + '">' + body + '</symbol>';
  };
  var sprite =
    S('gh', '<path fill="currentColor" stroke="none" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z"/>', '0 0 16 16') +
    S('repo', '<path fill="currentColor" stroke="none" d="M2 2.5A2.5 2.5 0 0 1 4.5 0h8.75a.75.75 0 0 1 .75.75v12.5a.75.75 0 0 1-.75.75h-2.5a.75.75 0 0 1 0-1.5h1.75v-2h-8a1 1 0 0 0-.71 1.7.75.75 0 1 1-1.07 1.05A2.5 2.5 0 0 1 2 11.5v-9Zm10.5-1V9h-8c-.36 0-.69.07-1 .21V2.5a1 1 0 0 1 1-1h8ZM5 12.25v3.25a.25.25 0 0 0 .4.2l1.45-1.09a.25.25 0 0 1 .3 0l1.45 1.09a.25.25 0 0 0 .4-.2v-3.25a.25.25 0 0 0-.25-.25h-3.5a.25.25 0 0 0-.25.25Z"/>', '0 0 16 16') +
    S('hq', '<path d="M16 2 30 16 16 30 2 16Z" fill="#f4b740" stroke="none"/><path d="M16 8 24 16 16 24 8 16Z" fill="#07080d" stroke="none"/><path d="M16 12 20 16 16 20 12 16Z" fill="#3ddbd0" stroke="none"/>', '0 0 32 32') +
    S('arrow', '<path d="M5 12h14M13 6l6 6-6 6"/>') +
    S('ext', '<path d="M7 17 17 7M8 7h9v9"/>') +
    S('down', '<path d="M12 5v14M6 13l6 6 6-6"/>') +
    S('brain', '<path d="M9.5 3A2.5 2.5 0 0 0 7 5.5v.1A3 3 0 0 0 4.5 9a3 3 0 0 0 .6 4.9A3 3 0 0 0 7 19a2.5 2.5 0 0 0 5 .5V5.5A2.5 2.5 0 0 0 9.5 3Z"/><path d="M14.5 3A2.5 2.5 0 0 1 17 5.5v.1A3 3 0 0 1 19.5 9a3 3 0 0 1-.6 4.9A3 3 0 0 1 17 19a2.5 2.5 0 0 1-5 .5"/>') +
    S('cap', '<path d="M2 9l10-5 10 5-10 5L2 9Z"/><path d="M6 11v5c0 1.5 2.7 3 6 3s6-1.5 6-3v-5M22 9v6"/>') +
    S('users', '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.6 3.3-6 6.5-6s5.9 2.4 6.5 6M16 4.6a3.5 3.5 0 0 1 0 6.8M18.5 14.5c1.7.9 2.8 2.9 3 5.5"/>') +
    S('globe', '<circle cx="12" cy="12" r="9.5"/><path d="M2.5 12h19M12 2.5c2.6 2.8 3.9 6 3.9 9.5s-1.3 6.7-3.9 9.5c-2.6-2.8-3.9-6-3.9-9.5S9.4 5.3 12 2.5Z"/>') +
    S('briefcase', '<rect x="3" y="7" width="18" height="13" rx="2.5"/><path d="M8.5 7V5.5A1.5 1.5 0 0 1 10 4h4a1.5 1.5 0 0 1 1.5 1.5V7M3 12.5h18"/>') +
    S('award', '<circle cx="12" cy="9" r="6"/><path d="M8.5 13.9 7 22l5-3 5 3-1.5-8.1"/>') +
    S('mail', '<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="m3 7 9 6 9-6"/>') +
    S('pin', '<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21Z"/><circle cx="12" cy="9.5" r="2.5"/>') +
    S('lang', '<path d="M4 5h9M8.5 3v2M6 5c.8 3.2 3 5.8 6 7.2M11 5c-.8 3.5-3.4 6.4-7 8"/><path d="M12.5 21l4-10 4 10M14 17.5h5"/>') +
    S('map', '<path d="M9 4 3 6.5V20l6-2.5 6 2.5 6-2.5V4l-6 2.5L9 4Z"/><path d="M9 4v13.5M15 6.5V20"/>') +
    S('chat', '<path d="M21 12a8.5 8.5 0 0 1-12.4 7.6L3 21l1.4-5A8.5 8.5 0 1 1 21 12Z"/>') +
    S('doc', '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>') +
    S('video', '<rect x="2.5" y="6" width="13" height="12" rx="2.5"/><path d="m15.5 10.5 6-3.5v10l-6-3.5"/>') +
    S('lock', '<rect x="4" y="10.5" width="16" height="10.5" rx="2.5"/><path d="M8 10.5V7a4 4 0 0 1 8 0v3.5"/>') +
    S('star', '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9L12 3Z"/>') +
    S('download', '<path d="M12 3v12M7 10l5 5 5-5M4 20h16"/>') +
    S('spark', '<path d="M12 3c.6 4.2 2.8 6.4 7 7-4.2.6-6.4 2.8-7 7-.6-4.2-2.8-6.4-7-7 4.2-.6 6.4-2.8 7-7Z"/><path d="M19 3v4M17 5h4"/>') +
    S('heart', '<path d="M12 20s-7.5-4.4-9-9.2C1.9 7.3 4.2 4 7.6 4c2 0 3.4 1.1 4.4 2.6C13 5.1 14.4 4 16.4 4c3.4 0 5.7 3.3 4.6 6.8C19.5 15.6 12 20 12 20Z"/>') +
    S('search', '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>') +
    S('menu', '<path d="M4 8.5h16M4 15.5h16"/>') +
    S('shield', '<path d="M12 3 4.5 6v5.5c0 4.6 3.2 8.3 7.5 9.5 4.3-1.2 7.5-4.9 7.5-9.5V6L12 3Z"/>') +
    S('tablet', '<rect x="4.5" y="2.5" width="15" height="19" rx="2.5"/><path d="M11 18.5h2"/>') +
    S('cpu', '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9.5" y="9.5" width="5" height="5" rx="1"/><path d="M9 2.5V6M15 2.5V6M9 18v3.5M15 18v3.5M2.5 9H6M2.5 15H6M18 9h3.5M18 15h3.5"/>') +
    S('bolt', '<path d="M13 2.5 5 13.5h6l-1 8 8-11h-6l1-8Z"/>') +
    S('term', '<rect x="2.5" y="4" width="19" height="16" rx="2"/><path d="m7 9.5 3 2.5-3 2.5M12.5 15H17"/>') +
    S('monitor', '<rect x="2.5" y="4" width="19" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>') +
    S('sliders', '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.2"/><circle cx="9" cy="17" r="2.2"/>') +
    S('check', '<path d="m4.5 12.5 5 5 10-11"/>') +
    S('stop', '<path d="M8 2.5h8L21.5 8v8L16 21.5H8L2.5 16V8L8 2.5Z"/><path d="M8 12h8"/>') +
    S('eye', '<path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12Z"/><circle cx="12" cy="12" r="2.8"/>') +
    S('walk', '<circle cx="13" cy="4" r="2"/><path d="m7.5 21 3-6.5-1-4.5 3.5-2.5 2 3.5 3 1.5M10.5 14.5l3 2 1 4.5M9.5 10 7 11.5 6.5 14.5"/>') +
    S('send', '<path d="M21 3 3 10.5l7 3 3 7L21 3ZM10 13.5 21 3"/>') +
    S('plus', '<path d="M12 5v14M5 12h14"/>') +
    S('home', '<path d="m3.5 11 8.5-7 8.5 7M6 9.5V20h12V9.5M10 20v-5.5h4V20"/>') +
    S('moon', '<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z"/>') +
    S('tooth', '<path d="M7.5 3.5c-2.6 0-4 2-4 4.6 0 2.3 1 3.6 1.6 5.4.7 2.2.8 7 2.7 7 1.7 0 1.6-4.6 4.2-4.6s2.5 4.6 4.2 4.6c1.9 0 2-4.8 2.7-7 .6-1.8 1.6-3.1 1.6-5.4 0-2.6-1.4-4.6-4-4.6-1.8 0-2.7 1-4.5 1s-2.7-1-4.5-1Z"/>');
  document.body.insertAdjacentHTML('afterbegin',
    '<svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true" style="position:absolute;width:0;height:0;overflow:hidden">' + sprite + '</svg>');
  document.documentElement.classList.remove('no-js');

  /* ---------- English / Turkish ---------- */
  var KEY = 'ada-lang';
  var original = new WeakMap();
  var ATTRS = ['aria-label', 'alt', 'title', 'content', 'placeholder', 'src'];
  var lang = 'en';
  document.querySelectorAll('[data-tr]').forEach(function (el) { original.set(el, el.innerHTML); });

  function applyLang(l) {
    lang = l;
    document.documentElement.lang = l;
    document.querySelectorAll('[data-tr]').forEach(function (el) {
      if (!original.has(el)) original.set(el, el.innerHTML);
      el.innerHTML = l === 'tr' ? el.getAttribute('data-tr') : original.get(el);
    });
    ATTRS.forEach(function (a) {
      document.querySelectorAll('[data-tr-' + a + ']').forEach(function (el) {
        if (!el.hasAttribute('data-en-' + a)) el.setAttribute('data-en-' + a, el.getAttribute(a) || '');
        el.setAttribute(a, el.getAttribute(l === 'tr' ? 'data-tr-' + a : 'data-en-' + a));
      });
    });
    document.querySelectorAll('[data-lang-toggle]').forEach(function (b) {
      b.textContent = l === 'tr' ? 'EN' : 'TR';
      b.setAttribute('aria-label', l === 'tr' ? 'Switch to English' : 'Türkçeye geç');
    });
    document.dispatchEvent(new CustomEvent('langchange', { detail: l }));
  }

  var saved = null;
  try { saved = localStorage.getItem(KEY); } catch (e) {}
  var first = saved || ((navigator.language || '').toLowerCase().indexOf('tr') === 0 ? 'tr' : 'en');
  if (first === 'tr') applyLang('tr');

  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-lang-toggle]');
    if (!b) return;
    var next = lang === 'tr' ? 'en' : 'tr';
    try { localStorage.setItem(KEY, next); } catch (err) {}
    applyLang(next);
  });

  /* ---------- Find: a small index of the whole site, in both languages ---------- */
  var INDEX = [
    ['spark', 'ic-amber', 'Projects', 'Projeler', 'Torunlar Dental AI and Agent HQ', 'Torunlar Dental AI ve Agent HQ', 'projects.html', 'work products built ürün yaptığım işler'],
    ['', 'ic-white', 'Torunlar Dental AI', 'Torunlar Dental AI', 'Campaigns for dental clinics in 23 languages', 'Diş klinikleri için 23 dilde kampanya', 'dental-ai/', 'project product site dentist clinic whatsapp tourism proje ürün diş klinik turizm kampanya hasta'],
    ['hq', 'ic-dark', 'Agent HQ', 'Agent HQ', 'Your AI team on your own PC', 'Bilgisayarındaki yapay zekâ ekibin', 'agent-hq/', 'project product site agents local ai ollama claude gemini proje ürün ajan yerel yapay zeka ekip'],
    ['map', 'ic-blue', 'EU price map', 'AB fiyat haritası', '244 regions in five price levels, to try yourself', 'Beş fiyat düzeyinde 244 bölge, kendin dene', 'dental-ai/#price-map', 'eurostat region tier bölge harita düzey implant torunlar'],
    ['chat', 'ic-green', 'A smart inbox for clinics', 'Klinikler için akıllı gelen kutusu', 'Read in Turkish, answer in German', 'Türkçe oku, Almanca cevapla', 'dental-ai/#inbox', 'message reply translate patient torunlar mesaj cevap çeviri hasta'],
    ['video', 'ic-pink', 'Video studio for clinics', 'Klinikler için video stüdyosu', 'Three sizes at once, with subtitles', 'Üç boyut bir arada, altyazılı', 'dental-ai/#video', 'reels story subtitle torunlar hikaye altyazı'],
    ['shield', 'ic-ink', 'Patient privacy', 'Hasta gizliliği', 'Consent, STOP in 23 languages, local AI', 'İzin, 23 dilde STOP, yerel yapay zekâ', 'dental-ai/#privacy', 'gdpr kvkk consent torunlar izin veri'],
    ['home', 'ic-amber', 'A day at the headquarters', 'Genel merkezde bir gün', "Agent HQ's 3D building from morning to night", "Sabahtan geceye Agent HQ'nun 3D binası", 'agent-hq/#building', '3d office film building bina ofis'],
    ['users', 'ic-violet', 'The ten agents', 'On ajan', 'Nova, Atlas, Quill, Byte and the others', 'Nova, Atlas, Quill, Byte ve ötekiler', 'agent-hq/#team', 'echo sage pixel ledger scout hermes team researcher writer ekip araştırmacı yazar'],
    ['cpu', 'ic-blue', 'Which AI fits my PC?', 'Bilgisayarıma hangi yapay zekâ uyar?', 'Pick your memory, see the model', 'Belleğini seç, modeli gör', 'agent-hq/#ai', 'model memory ram qwen ollama bellek agent hq'],
    ['bolt', 'ic-amber', 'The Money engine', 'Para motoru', 'A team that finds its own work', 'Kendi işini bulan ekip', 'agent-hq/#money', 'autonomous studio video earn otonom kazanç stüdyo agent hq'],
    ['monitor', 'ic-violet', 'Eight looks of Agent HQ', "Agent HQ'nun sekiz görünümü", 'From pixel art to hologram', 'Piksel sanattan holograma', 'agent-hq/#looks', 'theme skin dungeon island space neon tema zindan ada uzay neon piksel'],
    ['download', 'ic-green', 'Download Agent HQ', "Agent HQ'yu indir", 'Windows, macOS and Linux', 'Windows, macOS ve Linux', 'agent-hq/#download', 'install setup mac windows linux kur kurulum indir'],
    ['repo', 'ic-ink', 'Code on GitHub', "GitHub'daki kodlar", 'Live repositories', 'Canlı depolar', 'projects.html#github', 'open source repository kaynak kodu açık depo'],
  ];
  var fold = function (x) { return x.toLocaleLowerCase('tr').replace(/ı/g, 'i').normalize('NFD').replace(/[\u0300-\u036f]/g, ''); };
  var find = document.querySelector('.find');
  if (find && find.showModal) {
    var box = find.querySelector('input'), list = find.querySelector('.find-list'), sel = 0;
    var show = function () {
      var q = fold(box.value.trim()).split(/\s+/).filter(Boolean), tr = lang === 'tr';
      var hits = INDEX.map(function (r) {
        var title = fold(r[tr ? 3 : 2] + ' ' + r[tr ? 2 : 3]), all = title + ' ' + fold(r.slice(4, 6).join(' ') + ' ' + r[7]);
        return { r: r, s: q.every(function (w) { return all.indexOf(w) > -1; }) ? q.reduce(function (n, w) { return n + (title.indexOf(w) === 0 ? 3 : title.indexOf(w) > -1 ? 2 : 1); }, 0) : -1 };
      }).filter(function (h) { return h.s >= 0; }).sort(function (a, b) { return b.s - a.s; });
      sel = 0;
      list.innerHTML = hits.length ? hits.map(function (h, i) {
        var r = h.r, out = /^https/.test(r[6]), to = /^(https|mailto)/.test(r[6]) ? r[6] : 'https://torunlarai.eu/' + r[6];
        return '<a href="' + to + '"' + (out ? ' target="_blank" rel="noopener"' : '') + (i ? '' : ' class="sel"') + '><span class="ic ' + r[1] + '">' + (r[0] ? '<svg class="i"><use href="#i-' + r[0] + '"/></svg>' : '<img src="' + ROOT + 'assets/torunlar-logo.svg" alt="">') + '</span><span><b>' + r[tr ? 3 : 2] + '</b><small>' + r[tr ? 5 : 4] + '</small></span></a>';
      }).join('') : '<p class="find-none">' + (tr ? 'Bununla ilgili bir şey yok. “diller”, “diş” ya da “indir” yazmayı dene.' : 'Nothing here for that. Try “languages”, “dental” or “download”.') + '</p>';
    };
    var move = function (d) {
      var a = list.querySelectorAll('a'); if (!a.length) return; a[sel].classList.remove('sel'); sel = (sel + d + a.length) % a.length; a[sel].classList.add('sel'); a[sel].scrollIntoView({ block: 'nearest' });
    };
    var open = function () { box.value = ''; show(); find.showModal(); box.focus(); list.scrollTop = 0; };
    document.querySelectorAll('[data-find]').forEach(function (b) { b.addEventListener('click', open); });
    box.addEventListener('input', show);
    box.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); move(e.key === 'ArrowDown' ? 1 : -1); }
      if (e.key === 'Enter') { var a = list.querySelector('a.sel'); if (a) { e.preventDefault(); a.click(); } }
    });
    find.addEventListener('click', function (e) { if (e.target === find || e.target.closest('.find-x') || e.target.closest('.find-list a')) find.close(); });
    document.addEventListener('keydown', function (e) {
      var typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName || '');
      if (!find.open && ((e.key === '/' && !typing && !e.ctrlKey && !e.metaKey) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k'))) { e.preventDefault(); open(); }
    });
  } else document.querySelectorAll('[data-find]').forEach(function (b) { b.hidden = true; });

  /* ---------- Live site previews ---------- */
  // on a computer the preview is a whole desktop page drawn smaller, so it looks exactly like the site itself
  var fit = function (f, box) {
    var set = function () {
      var w = box.clientWidth, h = box.clientHeight, k = innerWidth > 820 ? Math.min(1, w / 1360) : 1; if (!w) return;
      f.style.width = Math.round(w / k) + 'px'; f.style.height = Math.round(h / k) + 'px'; f.style.transform = k < 1 ? 'scale(' + k.toFixed(4) + ')' : ''; f.style.transformOrigin = '0 0';
    };
    set(); addEventListener('resize', set); f._fit = set;
  };
  document.querySelectorAll('[data-live-btn]').forEach(function (btn) {
    var frame = document.getElementById(btn.getAttribute('aria-controls'));
    if (!frame) return;
    btn.addEventListener('click', function () {
      var live = !frame.classList.contains('is-live');
      var screen = frame.querySelector('.screen') || frame;
      var img = screen.querySelector('img');
      var iframe = screen.querySelector('iframe');
      if (live && !iframe) {
        iframe = document.createElement('iframe');
        iframe.name = 'ada-live';
        iframe.src = frame.getAttribute('data-live');
        iframe.title = frame.getAttribute('data-live-title') || 'Live site';
        iframe.setAttribute('loading', 'lazy');
        screen.appendChild(iframe);
        fit(iframe, screen);
      }
      frame.classList.toggle('is-live', live);
      if (iframe) { iframe.hidden = !live; if (live) iframe._fit(); }
      img.style.visibility = live ? 'hidden' : '';
      var url = frame.querySelector('.url-text');
      if (url) url.textContent = frame.getAttribute(live ? 'data-live-url' : 'data-shot-url');
      btn.setAttribute('aria-pressed', String(live));
      if (window.adaMeasure) window.adaMeasure();          // the frame may have changed its height
      if (live) { if (window.adaShow) window.adaShow(frame); else frame.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
    });
  });

  /* ---------- Live GitHub ---------- */
  var liveBox = document.querySelector('[data-repos]');
  if (!liveBox && document.querySelector('[data-release]')) {
    var RK = 'ada-hq-release', relShow = function (t) { if (/^v?\d[\w.\-]*$/.test(t || '')) document.querySelectorAll('[data-release]').forEach(function (el) { el.textContent = t; }); }, kept = null;
    try { kept = JSON.parse(sessionStorage.getItem(RK)); } catch (e) {}
    if (kept && Date.now() - kept.t < 600000) relShow(kept.v);
    else fetch('https://api.github.com/repos/adabuzluoglu-dex/agent-hq/releases/latest', { headers: { Accept: 'application/vnd.github+json' } }).then(function (r) { if (!r.ok) throw 0; return r.json(); }).then(function (d) {
      relShow(d.tag_name); try { sessionStorage.setItem(RK, JSON.stringify({ t: Date.now(), v: d.tag_name })); } catch (e) {}
    }).catch(function () {});
  }
  if (liveBox) {
    var USER = 'adabuzluoglu-dex';
    var CK = 'ada-gh-v2';
    var gh = null, done = false;
    var COLORS = { JavaScript: '#f1e05a', TypeScript: '#3178c6', Swift: '#F05138', Python: '#3572A5', HTML: '#e34c26', CSS: '#663399', Kotlin: '#A97BFF' };
    var esc = function (s) {
      return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
      });
    };
    var ago = function (iso) {
      var s = (Date.parse(iso) - Date.now()) / 1000;
      var rtf = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' });
      var units = [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]];
      for (var i = 0; i < units.length; i++) {
        if (Math.abs(s) >= units[i][1] || units[i][0] === 'minute') return rtf.format(Math.round(s / units[i][1]), units[i][0]);
      }
    };
    var get = function (path) {
      return fetch('https://api.github.com/' + path, { headers: { Accept: 'application/vnd.github+json' } })
        .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); });
    };
    var render = function () {
      if (!done) return;
      var status = document.querySelector('[data-gh-status]');
      if (!gh) {
        if (status) status.textContent = lang === 'tr' ? 'GitHub’a ulaşılamadı; kayıtlı bilgiler gösteriliyor.' : 'GitHub is out of reach, so this shows saved info.';
        return;
      }
      var u = gh.user;
      document.querySelectorAll('[data-gh]').forEach(function (el) {
        var v = u[el.getAttribute('data-gh')];
        if (v != null && v !== '') el.textContent = v;
      });
      liveBox.innerHTML = gh.repos.map(function (r) {
        var desc = r.description || (lang === 'tr' ? 'Açıklama yok.' : 'No description.');
        var updated = lang === 'tr' ? ago(r.pushed) + ' güncellendi' : 'Updated ' + ago(r.pushed);
        return '<a class="repo" href="' + esc(r.url) + '" target="_blank" rel="noopener">' +
          '<span class="repo-top"><svg class="i"><use href="#i-repo"/></svg><b>' + esc(r.name) + '</b><span class="vis">' + (lang === 'tr' ? 'Herkese açık' : 'Public') + '</span></span>' +
          '<p>' + esc(desc) + '</p>' +
          '<span class="repo-meta">' +
          (r.lang ? '<span class="ld" style="--c:' + (COLORS[r.lang] || '#8b8b93') + '">' + esc(r.lang) + '</span>' : '') +
          '<span><svg class="i"><use href="#i-star"/></svg> ' + r.stars + '</span>' +
          '<span>' + esc(updated) + '</span></span></a>';
      }).join('');
      if (gh.rel) document.querySelectorAll('[data-release]').forEach(function (el) { el.textContent = gh.rel; });
      if (status) {
        status.classList.add('ok');
        status.textContent = lang === 'tr' ? 'GitHub’dan canlı' : 'Live from GitHub';
      }
    };
    try {
      var c = JSON.parse(sessionStorage.getItem(CK));
      if (c && Date.now() - c.t < 600000) gh = c;
    } catch (e) {}
    (gh ? Promise.resolve(gh) : Promise.all([
      get('users/' + USER),
      get('users/' + USER + '/repos?sort=pushed&per_page=30'),
      get('repos/' + USER + '/agent-hq/releases/latest').catch(function () { return null; })
    ]).then(function (a) {
      var d = {
        t: Date.now(),
        user: { public_repos: a[0].public_repos, followers: a[0].followers, bio: a[0].bio, name: a[0].name },
        repos: a[1].filter(function (r) { return !r.fork && !r.private; }).map(function (r) {
          return { name: r.name, url: r.html_url, description: r.description, lang: r.language, stars: r.stargazers_count, pushed: r.pushed_at };
        }),
        rel: a[2] && a[2].tag_name
      };
      try { sessionStorage.setItem(CK, JSON.stringify(d)); } catch (e) {}
      return d;
    })).then(function (d) { gh = d; done = true; render(); }, function () { gh = null; done = true; render(); });
    document.addEventListener('langchange', render);
  }
})();
