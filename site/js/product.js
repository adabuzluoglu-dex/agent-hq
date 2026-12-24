/* agent-hq/ and dental-ai/: the scenes and the things to try that only these two pages have.
   Loaded before js/motion.js, which plays the scenes in window.adaHooks. */
(function () {
  'use strict';
  var root = document.documentElement;
  var $ = function (s, r) { return (r || document).querySelector(s); }, $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var tr = function () { return root.lang === 'tr'; }, say = function (en, t) { return tr() ? t : en; };
  var onLang = function (fn) { document.addEventListener('langchange', fn); };
  var again = function (el) { el.classList.remove('flip'); void el.offsetWidth; el.classList.add('flip'); };
  var H = window.adaHooks = {};

  /* ---------- Agent HQ: the mark opens, the camera flies into the crystal, a day passes ---------- */
  var two = function (n) { return (n < 10 ? '0' : '') + n; };
  var hourAt = function (t) { return t < .42 ? 6.4 + t / .42 * 10.8 : 17.2 + (t - .42) / .58 * 5.4; };   // the hours the film was made at
  H.core = {
    run: function (p, t, dt, s) {
      var K = window.adaKit;                             // p: 0 the mark, .09-.24 it opens, .36-.50 it closes and the camera dives in, .53-.98 the day
      if (!s.gem) { s.gem = $('[data-pack="core"]', s.el)._sp; s.day = $('[data-pack="hqday"]', s.el)._sp; s.flood = $('.flood', s.el); s.clock = $('.clock', s.el); s.box = $('.film-in', s.el); }
      var inside = p > .49;
      if (p < .56) { s.gem.f = p < .33 ? .5 * K.EASE.s(K.span(.085, .235, p)) : p < .432 ? .5 + .30 * K.smooth(K.span(.362, .432, p)) : .8 + .2 * K.span(.432, .50, p); s.gem.draw(); }
      s.flood.style.opacity = K.smooth(K.span(.468, .498, p)) * (1 - K.smooth(K.span(.508, .565, p)));
      s.box.style.visibility = inside ? 'visible' : 'hidden';
      if (inside) {
        var f = K.span(.53, .975, p); s.day.f = f; s.day.draw();
        var m = Math.round(hourAt(f) * 60 / 5) * 5, c = two(Math.floor(m / 60)) + ':' + two(m % 60); if (s.clock.textContent !== c) s.clock.textContent = c;
      }
    }
  };

  /* ---------- Torunlar: one implant in three parts ---------- */
  H.implant = {
    run: function (p, t, dt, s) {
      var K = window.adaKit; if (!s.im) s.im = $('[data-pack="implantx"]', s.el)._sp;
      s.im.f = p < .55 ? 1 - K.smooth(K.span(.10, .40, p)) : K.smooth(K.span(.74, .97, p)); s.im.draw();
    }
  };

  /* ---------- Torunlar: a sentence is typed, a poster and a message come out ---------- */
  H.write = {
    run: function (p, t, dt, s) {
      var K = window.adaKit; if (!s.typed) s.typed = $('.typed', s.el);
      var text = s.typed.getAttribute('data-text'), n = Math.round(text.length * K.span(.03, .27, p)), v = text.slice(0, n);
      if (s.typed.textContent !== v) s.typed.textContent = v;
    }
  };

  /* ---------- One of several: small button rows ---------- */
  function choices(box, fn, first) {
    var bs = $$('button', box); if (!bs.length) return;
    var set = function (i, quiet) { bs.forEach(function (b, k) { b.setAttribute('aria-pressed', String(k === i)); }); set.now = i; fn(i, quiet); };
    bs.forEach(function (b, i) { b.addEventListener('click', function () { set(i); }); });
    set(first || 0, true); onLang(function () { fn(set.now, true); }); return set;
  }

  /* which model fits this computer (Agent HQ: main memory, Torunlar: the graphics card's) */
  $$('[data-models]').forEach(function (box) {
    var list = JSON.parse(box.getAttribute('data-models')), out = $('.pick-out', box), bar = $('.meter i', box);
    choices($('.seg', box), function (i, quiet) {
      var m = list[i]; out.innerHTML = '<b></b><p></p>'; out.firstChild.textContent = m[0]; out.lastChild.textContent = tr() ? m[2] : m[1]; bar.style.setProperty('--v', m[3] + '%'); if (!quiet) again(out);
    }, +(box.getAttribute('data-first') || 0));
  });

  /* ---------- Agent HQ: a chat that asks before it acts ---------- */
  var chat = $('[data-chat]');
  if (chat) {
    var body = $('.chat-b', chat), run = 0, stage = 0, answer = '';
    var T = {
      q: ['Which AI models do I have? Check in the terminal.', 'Hangi yapay zekâ modellerim var? Terminalden bak.'],
      think: ['Thought for 1 s', '1 sn düşündü'], why: ['They want the models on this PC. “ollama list” shows them and only reads, so it’s safe to run.', 'Bu bilgisayardaki modelleri görmek istiyor. “ollama list” onları gösterir ve yalnızca okur, yani çalıştırmak güvenli.'],
      cmd: ['Lists the AI models on this PC. It only reads.', 'Bu bilgisayardaki yapay zekâ modellerini listeler. Yalnızca okur.'], yes: ['Allow', 'İzin ver'], no: ['Don’t run', 'Çalıştırma'],
      ok: ['<p>You have <b>3 models</b> on this PC:</p><ul><li><b>qwen3:8b</b>, 5.2 GB, the one the team uses</li><li><b>gemma4:12b</b>, 8.0 GB, which can also read pictures</li><li><b>qwen3:4b</b>, 2.5 GB, small and quick</li></ul>', '<p>Bu bilgisayarda <b>3 model</b> var:</p><ul><li><b>qwen3:8b</b>, 5,2 GB, ekibin kullandığı</li><li><b>gemma4:12b</b>, 8,0 GB, resim de okuyabilir</li><li><b>qwen3:4b</b>, 2,5 GB, küçük ve hızlı</li></ul>'],
      nope: ['<p>All right, I won’t run it. Your models are on the <b>Local AI</b> page too, each with its size.</p>', '<p>Peki, çalıştırmıyorum. Modellerin <b>Yerel YZ</b> sayfasında da var, her biri boyutuyla.</p>']
    };
    var L = function (k) { return T[k][tr() ? 1 : 0]; };
    var paint = function (fresh) {
      var pop = function (n) { return n === fresh ? ' pop' : ''; }, h = '';
      if (stage > 0) h += '<p class="say-me' + pop(1) + '">' + L('q') + '</p>';
      if (stage > 1) h += '<div class="think' + pop(2) + '"><small>' + L('think') + '</small>' + L('why') + '</div>';
      if (stage > 2) h += '<div class="cmd' + pop(3) + '"><p>' + L('cmd') + '</p><code>$ ollama list' + (stage > 3 && answer === 'ok' ? '\nqwen3:8b      5.2 GB\ngemma4:12b    8.0 GB\nqwen3:4b      2.5 GB' : '') + '</code>' + (stage === 3 ? '<div class="btns"><button class="btn btn-gold" type="button" data-yes>' + L('yes') + '</button><button class="btn btn-line" type="button" data-no>' + L('no') + '</button></div>' : '') + '</div>';
      if (stage > 3) h += '<div class="ans' + pop(4) + '">' + L(answer) + '</div>';
      body.innerHTML = h;
    };
    var play = function () {
      var me = ++run; stage = 0; answer = ''; var still = root.classList.contains('still'); if (still) { stage = 3; paint(0); return; }
      [250, 1100, 2300].forEach(function (ms, i) { setTimeout(function () { if (me === run) { stage = i + 1; paint(stage); } }, ms); });
    };
    body.addEventListener('click', function (e) { var y = e.target.closest('[data-yes]'), n = e.target.closest('[data-no]'); if (!y && !n) return; answer = y ? 'ok' : 'nope'; stage = 4; paint(4); $('[data-replay]', chat).focus({ preventScroll: true }); });
    $('[data-replay]', chat).addEventListener('click', play); onLang(function () { paint(0); });
    if ('IntersectionObserver' in window) { var seen = new IntersectionObserver(function (es) { if (es[0].isIntersecting) { seen.disconnect(); play(); } }, { threshold: .3 }); seen.observe(chat); } else play();
  }

  /* ---------- Agent HQ: the permissions of the autonomous team ---------- */
  var perm = $('[data-perm]');
  if (perm) {
    var boxes = $$('input', perm), told = $('.perm-out', perm), last = null;
    var tell = function (b) {
      if (b) last = b; if (!last) last = boxes[0];
      told.textContent = last.getAttribute('data-' + (last.checked ? 'on' : 'off') + (tr() ? '-tr' : '')); if (b) again(told);
    };
    boxes.forEach(function (b) { b.addEventListener('change', function () { tell(b); }); }); tell(); onLang(function () { tell(); });
  }

  /* ---------- Agent HQ: eight looks ---------- */
  var looks = $('[data-looks]');
  if (looks) {
    var big = $('.lookbig', looks);
    choices($('.lookbar', looks), function (i, quiet) {
      var th = $$('.lookbar img', looks)[i]; if (quiet) return; var im = new Image(); im.src = th.src; im.alt = '';
      while (big.children.length > 1) big.removeChild(big.firstChild); big.appendChild(im);
    });
  }

  /* ---------- Agent HQ: the right download first ---------- */
  var DL = 'https://github.com/adabuzluoglu-dex/agent-hq/releases/latest/download/', ua = navigator.userAgent, pf = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '';
  var os = /iPhone|iPad|Android/i.test(ua) || (/Mac/.test(pf) && navigator.maxTouchPoints > 1) ? '' : /Win/.test(pf) ? 'win' : /Mac/.test(pf) ? 'mac' : /Linux/.test(pf) ? 'linux' : '';
  var mine = $('[data-os="' + os + '"]'); if (os && mine) mine.classList.add('mine');
  $$('[data-dl]').forEach(function (a) {
    if (os !== 'win') return;                              // a Mac has two kinds: let people choose below
    a.href = DL + 'AgentHQ-Windows-x64.zip'; var sp = $('span', a) || a; sp.setAttribute('data-tr', 'Windows için indir'); sp.textContent = say('Download for Windows', 'Windows için indir');
    sp.removeAttribute('data-tr'); onLang(function () { sp.textContent = say('Download for Windows', 'Windows için indir'); });
  });

  /* ---------- Torunlar: the price map ---------- */
  var ex = $('[data-map]');
  if (ex) {
    var svg = $('svg', ex), sel = $('select', ex), box = $('input[list]', ex), dl = $('datalist', ex), res = $('.region-out', ex), lv = $$('.levels li', ex), R = null, now = 'DE21';
    var TIER = { T1: ['#0a84c6', .85], T2: ['#0a6fe0', .95], T3: ['#8a3ff0', 1], T4: ['#d81f45', 1.1], T5: ['#b35900', 1.25] }, FILL = { T1: '#5ac8fa', T2: '#0a84ff', T3: '#a259ff', T4: '#ff375f', T5: '#ff9500' };
    var CEN = { Almanya: 'Germany', Avusturya: 'Austria', 'Belçika': 'Belgium', Bulgaristan: 'Bulgaria', 'Çekya': 'Czechia', Danimarka: 'Denmark', Estonya: 'Estonia', Finlandiya: 'Finland', Fransa: 'France', 'Hırvatistan': 'Croatia', Hollanda: 'Netherlands', 'İrlanda': 'Ireland', 'İspanya': 'Spain', 'İsveç': 'Sweden', 'İtalya': 'Italy', 'Güney Kıbrıs': 'Cyprus', Letonya: 'Latvia', Litvanya: 'Lithuania', 'Lüksemburg': 'Luxembourg', Macaristan: 'Hungary', Malta: 'Malta', Polonya: 'Poland', Portekiz: 'Portugal', Romanya: 'Romania', Slovakya: 'Slovakia', Slovenya: 'Slovenia', Yunanistan: 'Greece' };
    var round = function (x) { return Math.round(x / 10 + 1e-9) * 10; }, price = function (t) { return round(+sel.value * TIER[t][1]); };
    var money = function (n) { return tr() ? n.toLocaleString('tr-TR') + ' €' : '€' + n.toLocaleString('en-US'); };
    var fold = function (x) { return x.toLocaleLowerCase('tr').replace(/ı/g, 'i').replace(/ł/g, 'l').replace(/ø/g, 'o').normalize('NFD').replace(/[\u0300-\u036f]/g, ''); };
    var show = function (quiet) {
      var r = R && R.filter(function (q) { return q[0] === now; })[0] || ['DE21', 'Oberbayern', 'Almanya', 'T5', 170, 'München'], t = r[3], c = tr() ? r[2] : CEN[r[2]] || r[2];
      $('.place', res).innerHTML = '<i class="lv" style="--tc:' + TIER[t][0] + '">' + t + '</i> '; $('.place', res).appendChild(document.createTextNode(r[1] + ', ' + c));
      $('.sum', res).textContent = money(price(t));
      $('.body', res).textContent = say('Purchasing power there is ' + r[4] + ', with the EU average at 100. A town in the region: ' + r[5] + '.', 'Alım gücü ' + r[4] + '; AB ortalaması 100. Bölgeden bir şehir: ' + r[5] + '.');
      lv.forEach(function (l, i) { var k = 'T' + (i + 1); l.classList.toggle('on', k === t); $('span', l).textContent = money(price(k)); });
      if (R) $$('.rg', svg).forEach(function (p) { p.classList.toggle('sel', p.getAttribute('data-c') === now); }); if (!quiet) again($('.sum', res));
    };
    var fill = function () { if (R) dl.innerHTML = R.map(function (r) { return '<option value="' + (r[5] + ', ' + r[1]).replace(/"/g, '') + '">'; }).join(''); };
    var load = function () {
      if (R) return; fetch(ex.getAttribute('data-map')).then(function (r) { if (!r.ok) throw 0; return r.json(); }).then(function (d) {
        R = d.r; svg.setAttribute('viewBox', d.vb.join(' ')); var ns = 'http://www.w3.org/2000/svg', g = document.createDocumentFragment();
        d.bg.forEach(function (q) { var p = document.createElementNS(ns, 'path'); p.setAttribute('d', q); p.setAttribute('class', 'land'); g.appendChild(p); });
        R.forEach(function (r) {
          var p = document.createElementNS(ns, 'path'); p.setAttribute('d', r[6]); p.setAttribute('class', 'rg'); p.setAttribute('data-c', r[0]); p.setAttribute('fill', FILL[r[3]]);
          var b = d.inset[r[0]], f; if (b) { f = document.createElementNS(ns, 'rect'); ['x', 'y'].forEach(function (k) { f.setAttribute(k, b[k]); }); f.setAttribute('width', b.w); f.setAttribute('height', b.h); f.setAttribute('rx', 30); f.setAttribute('class', 'inset'); g.appendChild(f); } g.appendChild(p);
        });
        svg.textContent = ''; svg.appendChild(g); fill(); show(true);
      }).catch(function () { svg.closest('.eumap').hidden = true; });
    };
    svg.addEventListener('click', function (e) { var p = e.target.closest('.rg'); if (p) { now = p.getAttribute('data-c'); box.value = ''; show(); } });
    sel.addEventListener('change', function () { show(); });
    var seek = function () {
      var q = fold(box.value.trim()); if (q.length < 2 || !R) return;
      var hit = R.filter(function (r) { return fold(r[5] + ', ' + r[1]) === q; })[0] || R.filter(function (r) { return fold(r[5]).indexOf(q) === 0; })[0] || R.filter(function (r) { return fold(r[1] + ' ' + r[5]).indexOf(q) > -1; })[0];
      if (hit && hit[0] !== now) { now = hit[0]; show(); }
    };
    box.addEventListener('input', seek);
    show(true); onLang(function () { show(true); });
    if ('IntersectionObserver' in window) { var near = new IntersectionObserver(function (es) { if (es[0].isIntersecting) { near.disconnect(); load(); } }, { rootMargin: '120% 0px' }); near.observe(ex); } else load();
  }
})();
