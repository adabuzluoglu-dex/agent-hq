/* torunlarai.eu: motion
   Everything on the site that moves with the scroll lives here. No libraries.

   In the HTML:
   data-scene="pin" --len:300      the .stage inside stays on screen while 300% of a screen scrolls by
   data-scene="rise" --len:150     the same, but the progress already runs while the layer slides in
   data-scene="pass"               progress runs from "enters at the bottom" to "leaves at the top"
   data-fly="0: y40 o0 | .3o: y0 o1"   keyframes over the scene's progress. x,y = % of the screen, z = px,
                                   s = scale, r/rx/ry = degrees, o = opacity, f = frame (0..1) of its 3D object.
                                   Letter after the time = easing: i in, o out, l linear, none = smooth.
   data-fly-s="…"                  the same, for small screens
   data-float="8 3 7"              idle drift: px, degrees, seconds.   data-depth="1" how far it follows the pointer
   data-at=".5"                    gets the class "on" once the scene's progress is past .5
   data-pack="tooth"               a canvas that shows assets/3d/tooth-*.bin (frames of a ray-traced object)
   data-under=".3"                 at rest it starts just under the text of the opening (.3 = from its middle to its top edge, in heights)
   data-film                       a film of a place: it glides to the nearest whole frame when the scroll rests, so nothing looks doubled
   data-after="core"               its film starts loading only after that other one has arrived
   data-on="name"                  a special scene: the ones below, or a page's own in window.adaHooks (js/product.js)
   data-words                      the words of a heading fly in one by one
   data-asm                        the children fly in from all around and take their places
   .sheet                          a layer: the next one slides over it */
(function () {
  'use strict';
  var root = document.documentElement, body = document.body;
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var clamp = function (v, a, b) { return v < a ? a : v > b ? b : v; };
  var lerp = function (a, b, t) { return a + (b - a) * t; };
  var smooth = function (t) { return t * t * (3 - 2 * t); };
  var span = function (a, b, v) { return clamp((v - a) / (b - a), 0, 1); };
  var EASE = {
    l: function (t) { return t; },
    i: function (t) { return t * t * t; },
    o: function (t) { return 1 - Math.pow(1 - t, 3); },
    s: function (t) { return t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
  };

  /* ---------- Still or moving ---------- */
  var KEY = 'ada-motion', pref = null;
  try { pref = localStorage.getItem(KEY); } catch (e) {}
  // an old browser without overflow:clip cannot pin a scene inside a layer, so it gets the still version too
  var able = !!(window.CSS && CSS.supports && CSS.supports('overflow', 'clip') && window.IntersectionObserver);
  var still = !able || pref === 'off' || (pref !== 'on' && matchMedia('(prefers-reduced-motion: reduce)').matches);
  root.classList.add(still ? 'still' : 'moving');
  $$('[data-motion-toggle]').forEach(function (b) {
    b.setAttribute('aria-pressed', String(!still));
    b.addEventListener('click', function () {
      try { localStorage.setItem(KEY, still ? 'on' : 'off'); } catch (e) {}
      location.reload();
    });
  });

  var small = matchMedia('(max-width: 820px)');
  window.adaKit = { clamp: clamp, lerp: lerp, span: span, smooth: smooth, EASE: EASE, small: small, still: still };
  var saver = !!(navigator.connection && navigator.connection.saveData);
  var BASE = (function () {
    var s = document.currentScript; return s ? s.src.replace(/js\/motion\.js.*$/, '') : '';
  })();
  var V = (function () { var s = document.currentScript, m = s && s.src.match(/\?.*$/); return m ? m[0] : ''; })();

  /* ---------- Frame packs: one file, many WebP frames, usable while it is still downloading ---------- */
  var packs = {};
  function Pack(name) {
    this.name = name; this.n = 0; this.w = this.h = 0; this.blobs = []; this.bm = []; this.busy = {}; this.users = []; this.state = 0; this.keep = 0; this.stamp = 0;
  }
  Pack.prototype.load = function () {
    if (this.state) return; this.state = 1;
    var self = this, buf = new Uint8Array(0), order = null, sizes = null, off = 0, k = 0, pos = 0;
    var eat = function () {
      if (!order) {
        if (buf.length < 12) return;
        var d = new DataView(buf.buffer, buf.byteOffset); var n = d.getUint16(4, true); var head = 12 + n * 6;
        if (buf.length < head) return;
        self.n = n; self.w = d.getUint16(6, true); self.h = d.getUint16(8, true); order = []; sizes = [];
        for (var i = 0; i < n; i++) { order.push(d.getUint16(12 + i * 6, true)); sizes.push(d.getUint32(14 + i * 6, true)); }
        off = head;
        // small objects stay decoded; long sequences keep only a window of frames around the current one
        self.keep = n * self.w * self.h < 9e6 ? n : Math.max(10, Math.floor(11e6 / (self.w * self.h)));
      }
      while (k < self.n && buf.length >= off + sizes[k]) {
        self.blobs[order[k]] = new Blob([buf.slice(off, off + sizes[k])], { type: 'image/webp' }); off += sizes[k]; k++;
        self.stamp++; self.users.forEach(function (u) { u.dirty = true; });
        wake();
      }
    };
    fetch(BASE + 'assets/3d/' + this.name + '.bin' + V).then(function (r) {
      if (!r.ok) throw new Error(r.status);
      if (!r.body || !r.body.getReader) return r.arrayBuffer().then(function (a) { buf = new Uint8Array(a); eat(); });
      var total = +r.headers.get('content-length') || 0, rd = r.body.getReader(), store = new Uint8Array(total || 1 << 20);
      return (function next() {
        return rd.read().then(function (c) {
          if (c.done) return;
          if (pos + c.value.length > store.length) { var g = new Uint8Array(Math.max(store.length * 2, pos + c.value.length)); g.set(store.subarray(0, pos)); store = g; }
          store.set(c.value, pos); pos += c.value.length; buf = store.subarray(0, pos); eat(); return next();
        });
      })();
    }).then(function () { self.state = 2; }).catch(function () { self.state = 3; });
  };
  Pack.prototype.decode = function (i) {
    var self = this; if (this.bm[i] || this.busy[i] || !this.blobs[i]) return; this.busy[i] = 1;
    var done = function (b) { self.busy[i] = 0; if (!b) return; self.bm[i] = b; self.stamp++; self.users.forEach(function (u) { u.dirty = true; }); wake(); };
    if (window.createImageBitmap) createImageBitmap(this.blobs[i]).then(done, function () { done(null); });
    else { var im = new Image(), u = URL.createObjectURL(this.blobs[i]); im.onload = function () { done(im); URL.revokeObjectURL(u); }; im.src = u; }
  };
  Pack.prototype.near = function (i) {               // the closest frame that is ready to draw
    for (var d = 0; d < this.n; d++) { if (this.bm[i - d]) return i - d; if (this.bm[i + d]) return i + d; } return -1;
  };
  Pack.prototype.want = function (f, dir) {          // decode around f, forget what is far away
    if (!this.n) return; var i = Math.round(f), a = Math.max(2, this.keep >> 1), self = this, c = 0;
    this.decode(i);
    for (var d = 1; d <= a && c < 4; d++) { var p = i + d * (dir || 1), q = i - d * (dir || 1); [p, q].forEach(function (j) { if (j >= 0 && j < self.n && !self.bm[j] && !self.busy[j]) { if (!self.blobs[j]) return; self.decode(j); c++; } }); }
    if (this.keep < this.n) for (var j = 0; j < this.n; j++) if (this.bm[j] && Math.abs(j - i) > this.keep) { if (this.bm[j].close) this.bm[j].close(); this.bm[j] = null; }
  };
  Pack.prototype.rest = function () {                // its scene is off screen: keep one picture, give the memory back
    if (this.users.some(function (u) { return u.scene && u.scene.live; })) return; var k = -1;
    for (var j = 0; j < this.n; j++) if (this.bm[j]) { if (k < 0) k = j; else { if (this.bm[j].close) this.bm[j].close(); this.bm[j] = null; } }
  };
  function pack(name) { return packs[name] || (packs[name] = new Pack(name)); }

  /* ---------- A canvas that shows one object at a given angle ---------- */
  var sprites = [];
  function Sprite(cv) {
    this.cv = cv; this.cx = cv.getContext('2d'); this.blend = cv.hasAttribute('data-blend'); this.film = cv.hasAttribute('data-film'); this.at = -1; this.f = +(cv.getAttribute('data-f') || .5); this.last = -1; this.dirty = true; this.dir = 1; this.seen = -1;
    var nm = cv.getAttribute('data-pack'), hasS = cv.getAttribute('data-size') !== 'l';
    this.pack = pack(nm + (small.matches || hasS ? '-s' : '-l')); this.pack.users.push(this); sprites.push(this); cv._sp = this;
  }
  Sprite.prototype.draw = function () {
    var p = this.pack; if (!p.n) return;
    if (this.cv.width !== p.w || this.cv.height !== p.h) { this.cv.width = p.w; this.cv.height = p.h; this.dirty = true; }
    var x = clamp(this.f, 0, 1) * (p.n - 1);
    if (this.film) { this.goal = resting ? Math.round(x) : x; if (this.at < 0 || Math.abs(this.goal - this.at) > 6) this.at = this.goal; x = this.at; }
    if (!this.dirty && Math.abs(x - this.last) < .04) return;
    if (this.last >= 0 && x !== this.last) this.dir = x > this.last ? 1 : -1;
    p.want(x, this.dir); var a = Math.floor(x), t = x - a, c = this.cx, i = p.near(Math.round(x)); if (i < 0) return;
    var key = this.blend ? x.toFixed(2) + p.stamp : i; this.last = x; this.dirty = false; if (key === this.seen) return; this.seen = key;
    c.clearRect(0, 0, p.w, p.h); c.globalAlpha = 1;
    if (this.blend && p.bm[a] && p.bm[a + 1] && t > .03) { c.drawImage(p.bm[a], 0, 0); c.globalAlpha = t; c.drawImage(p.bm[a + 1], 0, 0); c.globalAlpha = 1; }
    else c.drawImage(p.bm[i], 0, 0);
    if (!this.cv.classList.contains('ok')) this.cv.classList.add('ok');
  };
  Sprite.prototype.settle = function (dt) {          // one step toward the frame it should show; true while on its way
    if (!this.film || this.at < 0) return false; var x = clamp(this.f, 0, 1) * (this.pack.n - 1), d = (resting ? Math.round(x) : x) - this.at;
    if (Math.abs(d) < .012) { if (d) { this.at += d; this.draw(); } return false; } this.at += d * (1 - Math.exp(-dt / (resting ? 150 : 45))); this.draw(); return true;
  };
  var resting = true, moved = 0;
  $$('canvas[data-pack]').forEach(function (c) { new Sprite(c); });
  function begin(cv) {
    var first = packs[cv.getAttribute('data-after') + (small.matches ? '-s' : '-l')];
    if (first && first.state < 2) setTimeout(function () { begin(cv); }, 250); else cv._sp.pack.load();
  }
  if (!saver) {
    if ('IntersectionObserver' in window) {
      var lo = new IntersectionObserver(function (es) {
        es.forEach(function (e) { if (e.isIntersecting) { begin(e.target); lo.unobserve(e.target); } });
      }, { rootMargin: '140% 40% 140% 40%' });
      sprites.forEach(function (s) { lo.observe(s.cv); });
    } else sprites.forEach(function (s) { s.pack.load(); });
  }

  /* ---------- Keyframes ---------- */
  function parse(str) {
    var tr = {}; if (!str) return null;
    str.split('|').forEach(function (part) {
      var m = part.match(/^\s*(\d*\.?\d+)([iols]?)\s*:(.*)$/); if (!m) return; var t = +m[1], e = m[2] || 's';
      m[3].replace(/([a-zA-Z]+)(-?\d*\.?\d+)/g, function (_, k, v) { (tr[k] || (tr[k] = [])).push([t, +v, e]); });
    });
    return tr;
  }
  function at(tr, k, p, d) {
    var a = tr[k]; if (!a) return d; if (p <= a[0][0]) return a[0][1];
    for (var i = 1; i < a.length; i++) if (p <= a[i][0]) { var q = (p - a[i - 1][0]) / (a[i][0] - a[i - 1][0]); return a[i - 1][1] + (a[i][1] - a[i - 1][1]) * EASE[a[i][2]](q); }
    return a[a.length - 1][1];
  }

  /* ---------- Scenes and layers ---------- */
  var vw = innerWidth, vh = innerHeight, cur = window.pageYOffset, hooks = {}, sheets = [], scenes = [], piles = $$('.pile').map(function (p) { return $$('.plate', p).map(function (el) { return { el: el, c: -1 }; }); });
  function setupScenes() {
    var seen = function (el) { return getComputedStyle(el).display !== 'none'; };   // inside a frame the last layer is left out
    sheets = $$('.sheet').filter(seen).map(function (el) { return { el: el, dark: el.getAttribute('data-theme') === 'dark', top: 0, h: 0, c: -1 }; });
    scenes = $$('[data-scene]').filter(seen).map(function (el, si) {
      var s = { el: el, stage: $('.stage', el), pin: el.getAttribute('data-scene') !== 'pass', rise: el.getAttribute('data-scene') === 'rise', name: el.getAttribute('data-on'), p: 0, last: -9, live: false };
      s.fly = $$('[data-fly],[data-float],[data-depth]', el).filter(function (n) { return n.closest('[data-scene]') === el; }).map(function (n, i) {
        var fl = (n.getAttribute('data-float') || '').split(/\s+/).map(Number), cv = n.matches('canvas') ? n : $('canvas[data-pack]', n);
        return { el: n, big: parse(n.getAttribute('data-fly')) || {}, sm: parse(n.getAttribute('data-fly-s')), a: fl[0] || 0, ar: fl[1] || 0, T: fl[2] || 7, ph: (i * 2.399 + si) % 6.283, d: +(n.getAttribute('data-depth') || 0), sp: cv && cv._sp && !cv.hasAttribute('data-fly') || cv === n ? cv && cv._sp : null, o: -1 };
      });
      s.at = $$('[data-at]', el).filter(function (n) { return n.closest('[data-scene]') === el; }).map(function (n) { return { el: n, t: +n.getAttribute('data-at'), end: +(n.getAttribute('data-until') || 9), on: null }; });
      s.sprites = sprites.filter(function (u) { return el.contains(u.cv) && u.cv.closest('[data-scene]') === el; }); s.sprites.forEach(function (u) { u.scene = s; });
      return s;
    });
  }
  setupScenes();

  function measure() {
    // for a moment nothing is sticky or transformed, so every natural position can simply be read
    vw = root.clientWidth; vh = innerHeight; var y = window.pageYOffset; root.classList.add('measuring');
    scenes.forEach(function (s) {
      if (!s.pin || still) return; var len = parseFloat(getComputedStyle(s.el).getPropertyValue('--len')) || 100;
      s.sh = Math.max(vh, s.stage.offsetHeight); s.el.style.height = Math.round(s.sh + (len - 100) / 100 * vh) + 'px';
    });
    sheets.forEach(function (s) { s.top = natTop(s.el, y); s.h = s.el.offsetHeight; s.el._s = s; });
    scenes.forEach(function (s) { s.top = natTop(s.el, y); s.h = s.el.offsetHeight; s.last = -9; });
    piles.forEach(function (p) { p.forEach(function (c) { c.y = natTop(c.el, y); c.h = c.el.offsetHeight; }); });
    scenes.forEach(function (s) { s.fly.forEach(function (q) {
      var u = +q.el.getAttribute('data-under'), c = u && $('.hero-copy', s.el); if (!c) return;
      var y0 = clamp((c.offsetTop + c.offsetHeight + vh * .026 + q.el.offsetHeight * (u - .5) - q.el.offsetTop) / vh * 100, 12, 78);
      [q.big, q.sm].forEach(function (t) { if (t && t.y) t.y[0][1] = t.y[1][1] = y0; });
    }); });
    marks.forEach(function (k) { k.y = natTop(k.to, y); });
    docH = Math.max(1, root.scrollHeight - vh);
    Object.keys(hooks).forEach(function (k) { if (hooks[k].measure) hooks[k].measure(); });
    root.classList.remove('measuring');
    if (!still) {
      sheets.forEach(function (s) { s.el.style.top = Math.min(0, vh - s.h) + 'px'; });
      scenes.forEach(function (s) { if (s.pin) s.stage.style.top = Math.min(0, vh - s.sh) + 'px'; });
      piles.forEach(function (p) { p.forEach(function (c) { c.st = parseFloat(getComputedStyle(c.el).top) || 0; }); });
    }
    wake();
  }
  window.adaMeasure = measure;
  function natTop(el, y) { return el.getBoundingClientRect().top + y; }
  var docH = 1;

  /* ---------- Finding your way: the dock, the nav colour, the ring around the photo ---------- */
  var dock = $('.dock'), nav = $('.nav'), brand = $('.brand'), marks = [], active = null;
  if (dock) marks = $$('a[href^="#"]', dock).map(function (a) { return { a: a, to: document.getElementById(a.getAttribute('href').slice(1)), y: 0 }; }).filter(function (m) { return m.to; });
  function wayfinding(y) {
    var dark = false, i, here = null; for (i = 0; i < sheets.length; i++) if (y + 26 >= sheets[i].top) dark = sheets[i].dark;
    if (nav && nav._d !== dark) { nav._d = dark; nav.classList.toggle('is-dark', dark); }
    var read = clamp(y / docH, 0, 1).toFixed(3); if (brand && brand._r !== read) { brand._r = read; brand.style.setProperty('--sp', read); }
    if (!dock) return; for (i = 0; i < marks.length; i++) if (y + vh * .5 >= marks[i].y) here = marks[i];
    var show = !!here && sheets.length && y > sheets[0].top + sheets[0].h - vh * .5 && y < docH - vh * .55; if (dock._s !== show) { dock._s = show; dock.classList.toggle('show', show); }
    var dd = false; for (i = 0; i < sheets.length; i++) if (y + vh - 60 >= sheets[i].top) dd = sheets[i].dark; if (dock._d !== dd) { dock._d = dd; dock.classList.toggle('is-dark', dd); }
    if (here !== active) {
      if (active) active.a.removeAttribute('aria-current'); active = here;
      if (here) { here.a.setAttribute('aria-current', 'true'); var bx = here.a.parentNode; while (bx && bx !== dock && bx.scrollWidth <= bx.clientWidth) bx = bx.parentNode; if (bx) bx.scrollTo({ left: here.a.offsetLeft - (bx.clientWidth - here.a.offsetWidth) / 2, behavior: still ? 'auto' : 'smooth' }); }
    }
  }
  function goTo(id, instant) {
    var el = document.getElementById(id); if (!el) return false; measure(); root.classList.add('measuring'); var ty0 = natTop(el, window.pageYOffset); root.classList.remove('measuring');
    var y = ty0 - (el.hasAttribute('data-flush') || el.classList.contains('sheet') || el.classList.contains('anchor') ? 0 : 76);
    var sh = el.closest('.sheet'); if (!still && sh && sh !== el && sh._s) y = Math.min(y, sh._s.top + Math.max(0, sh._s.h - vh));   // stop before the next layer starts to cover this one
    var far = Math.abs(y - window.pageYOffset) > vh * 3; root.style.scrollBehavior = 'auto'; window.scrollTo({ top: Math.max(0, y), behavior: instant || still || far ? 'auto' : 'smooth' }); if (instant || far) cur = Math.max(0, y); root.style.scrollBehavior = ''; return true;
  }
  document.addEventListener('click', function (e) {
    var a = e.target.closest('a[href*="#"]'); if (!a || e.metaKey || e.ctrlKey || a.target === '_blank') return; var u = new URL(a.href, location.href);
    if (u.pathname !== location.pathname || u.origin !== location.origin || !u.hash) return; var id = decodeURIComponent(u.hash.slice(1));
    if (goTo(id)) { e.preventDefault(); history.pushState(null, '', u.hash); var t = document.getElementById(id); if (!t.hasAttribute('tabindex')) t.setAttribute('tabindex', '-1'); t.focus({ preventScroll: true }); }
  });
  window.addEventListener('popstate', function () { if (location.hash) goTo(decodeURIComponent(location.hash.slice(1)), true); });
  // bring a preview into view; inside a pinned scene that means scrolling to where the scene is finished
  window.adaShow = function (el) {
    var sc = !still && el.closest('[data-scene="pin"]'); if (!sc) { el.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'center' }); return; }
    measure(); var s = scenes.filter(function (q) { return q.el === sc; })[0]; window.scrollTo({ top: s.top + (s.h - vh) * .93, behavior: 'smooth' });
  };
  // a link that is hidden under a later layer, or not on stage yet: bring it into view when it gets the focus
  document.addEventListener('focusin', function (e) {
    var el = e.target, sh = !still && el.closest && el.closest('.sheet'); if (!sh || !sh._s || el.hasAttribute('tabindex') || !el.matches(':focus-visible')) return;
    var y = window.pageYOffset, lo, hi, box = el.closest('[data-scene]'), s = box && scenes.filter(function (q) { return q.el === box; })[0];
    if (s && s.pin) { lo = s.top; hi = s.top + s.h - s.sh; var at = el.closest('[data-at]'); if (at) lo += (hi - lo) * Math.min(1, +at.getAttribute('data-at') + .06); else if (s.name === 'hero') hi = lo + (hi - lo) * .05; }
    else {
      root.classList.add('measuring'); var t = natTop(el, y); root.classList.remove('measuring'); lo = t - vh * .72; hi = Math.min(t - vh * .22, sh._s.top + Math.max(0, sh._s.h - vh));
      piles.forEach(function (p) { p.forEach(function (c, i) { var nx = p[i + 1]; if (nx && c.el.contains(el)) hi = Math.min(hi, nx.y - nx.st - c.h); }); }); lo = Math.min(lo, hi);
    }
    if (y < lo - 2 || y > hi + 2) { root.style.scrollBehavior = 'auto'; window.scrollTo(0, Math.max(0, clamp(y, lo, hi))); root.style.scrollBehavior = ''; }
  });

  if (still) {                                          // no motion: show every scene finished, objects at rest
    $$('[data-at]').forEach(function (n) { n.classList.add('on'); }); $$('.rv,[data-inview],[data-asm],[data-words]').forEach(function (n) { n.classList.add('in'); });
    var paint = function () { sprites.forEach(function (s) { var r = s.cv.getAttribute('data-rest'); s.f = r == null ? .5 : +r; s.draw(); }); };
    var wake = function () { requestAnimationFrame(paint); };
    addEventListener('scroll', function () { requestAnimationFrame(function () { wayfinding(window.pageYOffset); }); }, { passive: true }); addEventListener('resize', measure); addEventListener('load', measure); measure(); wayfinding(window.pageYOffset); if (location.hash) setTimeout(function () { goTo(decodeURIComponent(location.hash.slice(1)), true); }, 60); return;
  }

  /* ---------- Words that fly in ---------- */
  function split(el) {
    if (el._raw === el.innerHTML) return; var n = 0;
    var wrap = function (node) { var o = document.createElement('span'); o.className = 'w'; var d = n++, q = (d * 137.5) * Math.PI / 180; o.style.cssText = '--i:' + d + ';--wx:' + (Math.cos(q) * 34).toFixed(0) + 'px;--wy:' + (30 + Math.sin(q) * 26).toFixed(0) + 'px;--wr:' + (Math.sin(q * 1.7) * 16).toFixed(1) + 'deg'; o.appendChild(node); return o; };
    (function walk(p) {
      Array.prototype.slice.call(p.childNodes).forEach(function (c) {
        if (c.nodeType === 3) { var f = document.createDocumentFragment(); c.nodeValue.split(/(\s+)/).forEach(function (w) { if (!w) return; f.appendChild(/^\s+$/.test(w) ? document.createTextNode(' ') : wrap(document.createTextNode(w))); }); p.replaceChild(f, c); }
        else if (c.nodeType === 1 && c.tagName !== 'BR') { if (/\bgrad|tgrad|hqgrad/.test(c.className)) { var words = c.textContent.split(/\s+/).filter(Boolean), g = document.createDocumentFragment(), L = words.length; words.forEach(function (w, i) { var s = c.cloneNode(false); s.textContent = w; s.style.setProperty('--gs', L * 100 + '%'); s.style.setProperty('--gp', (L > 1 ? i / (L - 1) * 100 : 0) + '%'); g.appendChild(wrap(s)); if (i < L - 1) g.appendChild(document.createTextNode(' ')); }); p.replaceChild(g, c); } else walk(c); }
      });
    })(el);
    el._raw = el.innerHTML;
  }
  var worded = $$('[data-words]'), lit = $$('[data-lit]');
  worded.concat(lit).forEach(split);
  document.addEventListener('langchange', function () { worded.concat(lit).forEach(split); hooks.lit && hooks.lit.collect(); requestAnimationFrame(measure); });

  /* ---------- Children that fly in and assemble ---------- */
  $$('[data-asm]').forEach(function (box) {
    var kids = Array.prototype.slice.call(box.children), far = +(box.getAttribute('data-asm') || 1);
    kids.forEach(function (k, i) {
      var a = (i * 137.5 + 200) * Math.PI / 180, side = i % 2 ? 1 : -1;
      k.classList.add('piece'); k.style.setProperty('--fx', (Math.cos(a) * 26 * far + side * 10 * far).toFixed(1) + 'vw'); k.style.setProperty('--fy', (Math.sin(a) * 22 * far + 14).toFixed(1) + 'vh');
      k.style.setProperty('--fz', (i % 3 === 0 ? 420 : -520) * far + 'px'); k.style.setProperty('--fr', (side * (9 + (i * 7) % 13)).toFixed(0) + 'deg'); k.style.setProperty('--fq', (Math.sin(a) * 38).toFixed(0) + 'deg'); k.style.setProperty('--fd', (i % 6) * .07 + 's');
    });
  });
  var settle = function (el) { el.classList.add('in'); setTimeout(function () { el.classList.add('done'); }, 1900); };
  if ('IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) { settle(e.target); io.unobserve(e.target); } }); }, { rootMargin: '0px 0px -9% 0px', threshold: .08 });
    $$('.rv,[data-inview],[data-asm],[data-words]').forEach(function (el) { io.observe(el); });
  } else $$('.rv,[data-inview],[data-asm],[data-words]').forEach(settle);

  /* ---------- Special scenes ---------- */
  hooks.hero = (function () {                           // the ring rises, the photo flies up into the nav, the ring opens
    var box = $('[data-on="hero"] .ringbox'); if (!box) return {};
    var tilt = $('.ringtilt', box), photo = $('.pf', box), glass = $('.ringfx', box), wheel = $('.wheel', box), cv = $('canvas', box);
    var avatar = $('.brand img'), copy = $('.hero-copy'), stage = $('.stage', box.closest('[data-scene]'));
    var dx = 0, dy = 0, k = .05, ang = 0, hold = null;
    return {
      measure: function () {
        var keepP = photo.style.transform, keepB = box.style.transform;
        photo.style.transform = 'none'; tilt.style.transform = 'none'; box.style.transform = 'translate3d(0,' + (vh * .01).toFixed(1) + 'px,0)';
        var st = stage.getBoundingClientRect(), a = avatar.getBoundingClientRect(), f = photo.getBoundingClientRect(), n = nav.getBoundingClientRect();
        // the ring starts just under the buttons, whatever the language or the window makes of the text above it
        var y0 = clamp((copy.offsetTop + copy.offsetHeight + vh * .028 + box.offsetHeight * .3755 - vh / 2) / vh * 100, 16, 64);
        scenes.forEach(function (s) { s.fly.forEach(function (q) { if (q.el === box) [q.big, q.sm].forEach(function (t) { if (t && t.y) t.y[0][1] = t.y[1][1] = y0; }); }); });
        dx = a.left + a.width / 2 - (f.left + f.width / 2); dy = a.top - n.top + a.height / 2 - (f.top - st.top + f.height / 2); k = a.width / f.width;
        photo.style.transform = keepP; box.style.transform = keepB;
      },
      run: function (p, t, dt) {
        // at rest the colours turn slowly; the first scroll turns them to where the film of the ring begins
        if (p < .004) { ang = (ang + dt * .026) % 360; hold = null; } else if (hold === null) hold = ang;
        var turn = hold === null ? ang : lerp(hold, hold > 180 ? 360 : 0, smooth(span(0, .13, p)));
        wheel.style.transform = 'rotate(' + turn.toFixed(2) + 'deg)';
        var calm = 1 - span(.02, .15, p);
        tilt.style.transform = 'rotateX(' + (-py * 9 * calm).toFixed(2) + 'deg) rotateY(' + (px * 11 * calm).toFixed(2) + 'deg)';
        var go = span(.085, .235, p), e = EASE.s(go), arc = Math.sin(e * Math.PI), landed = go >= 1;
        photo.style.transform = 'translate3d(' + (dx * e).toFixed(1) + 'px,' + (dy * e - arc * vh * .10).toFixed(1) + 'px,0) scale(' + lerp(1, k, e).toFixed(4) + ') rotate(' + (arc * -14).toFixed(2) + 'deg)';
        photo.style.visibility = landed ? 'hidden' : 'visible'; brand.classList.toggle('empty', !landed);
        var film = cv._sp.pack.bm.length > 0;
        glass.style.opacity = film ? 1 - span(.15, .185, p) : 1; cv.style.opacity = film ? span(.145, .17, p) : 0;
        cv._sp.f = span(.185, .66, p); cv._sp.draw();
      }
    };
  })();

  hooks.lit = {                                         // a paragraph that lights up word by word
    el: lit[0], w: [], collect: function () { this.w = this.el ? $$('.w', this.el) : []; this.w.forEach(function (w) { w._o = -1; }); },
    run: function (p) {
      var n = this.w.length, q = span(.06, .80, p) * (n + 6);
      for (var i = 0; i < n; i++) { var o = +(.16 + .84 * clamp((q - i) / 6, 0, 1)).toFixed(2); if (this.w[i]._o !== o) { this.w[i]._o = o; this.w[i].style.opacity = o; } }
    }
  };
  hooks.lit.collect();

  hooks.seq = {                                         // the scroll plays a film of frames: data-seq="from to"
    run: function (p, t, dt, s) {
      if (!s.cv) { s.cv = $('canvas[data-seq]', s.el); s.r = (s.cv.getAttribute('data-seq') || '0 1').split(' ').map(Number); }
      s.cv._sp.f = span(s.r[0], s.r[1], p); s.cv._sp.draw();
    }
  };

  hooks.map = {                                         // price labels ride down with their glass layers
    run: function (p, t, dt, s) {
      hooks.seq.run(p, t, dt, s);
      if (!s.tags) { s.tags = $$('.tag', s.el); s.box = $('.mapbox', s.el); s.from = s.tags.map(function (n) { return [+n.getAttribute('data-x'), +n.getAttribute('data-y')]; }); }
      var q = EASE.s(span(s.r[0] + .02, s.r[1] - .02, p)), w = s.box.clientWidth, h = s.box.clientHeight;
      s.tags.forEach(function (g, i) {
        var x = lerp(s.from[i][0], small.matches ? i * .204 - .01 : .06 + i * .19, q) * w, y = lerp(s.from[i][1], .925, q) * h;
        g.style.transform = 'translate(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px)';
      });
    }
  };

  hooks.looks = {                                       // each look flies past the viewer and lands in the grid
    place: function (s) {
      s.fig = $$('figure', s.el); s.fig.forEach(function (f) { f.style.transform = 'none'; }); s.vw = vw;
      var st = s.stage.getBoundingClientRect(), cx = st.width / 2, cy = s.sh - vh / 2;
      s.c = s.fig.map(function (f) { var r = f.getBoundingClientRect(); return { x: cx - (r.left - st.left + r.width / 2), y: cy - (r.top - st.top + r.height / 2), s: Math.min(vw * .72 / r.width, vh * .78 / r.height) }; });
    },
    run: function (p, t, dt, s) {
      if (!s.fig || s.vw !== vw) this.place(s);
      s.fig.forEach(function (f, i) {
        var start = .03 + i * (.66 / s.fig.length), q = span(start, start + .27, p), side = i % 2 ? 1 : -1, c = s.c[i];
        var land = EASE.s(span(.30, 1, q)), away = 1 - land, big = c.s * lerp(1.9, 1, EASE.o(span(0, .42, q))), o = span(0, .16, q);
        f.style.transform = 'translate3d(' + (away * (c.x + side * vw * .05 * Math.sin(q * 3.1))).toFixed(1) + 'px,' + (away * c.y).toFixed(1) + 'px,0) rotate(' + (side * 7 * away).toFixed(2) + 'deg) scale(' + lerp(big, 1, land).toFixed(4) + ')';
        f.style.opacity = o; f.style.visibility = o ? 'visible' : 'hidden'; f.style.zIndex = q > 0 && q < 1 ? 20 + i : 1;
      });
    }
  };

  Object.keys(window.adaHooks || {}).forEach(function (k) { hooks[k] = window.adaHooks[k]; });

  /* ---------- The loop ---------- */
  var px = 0, py = 0, tx = 0, ty = 0, raf = 0, prev = 0, slow = 0, frames = 0;
  if (matchMedia('(hover: hover)').matches) addEventListener('pointermove', function (e) { tx = e.clientX / vw * 2 - 1; ty = e.clientY / vh * 2 - 1; wake(); }, { passive: true });
  function wake() { if (!raf && scenes) raf = requestAnimationFrame(tick); }
  function tick(t) {
    raf = 0; var dt = Math.min(60, t - prev || 16); prev = t; var y = window.pageYOffset, gap = y - cur, busy = false;
    if (Math.abs(gap) > vh * 2.6) cur = y; else if (Math.abs(gap) < .3) cur = y; else { cur += gap * (1 - Math.exp(-dt / 85)); busy = true; }
    px += (tx - px) * (1 - Math.exp(-dt / 160)); py += (ty - py) * (1 - Math.exp(-dt / 160)); if (Math.abs(tx - px) + Math.abs(ty - py) > .004) busy = true;
    var i, s; if (Math.abs(gap) > .6) moved = t; resting = t - moved > 130; if (!resting) busy = true;
    for (i = 0; i < sheets.length - 1; i++) { s = sheets[i]; var c = +clamp((y + vh - sheets[i + 1].top) / vh, 0, 1).toFixed(3); if (c !== s.c) { s.c = c; s.el.style.setProperty('--c', c); s.el.classList.toggle('covering', c > 0); } }
    for (i = 0; i < piles.length; i++) for (var q = 0; q < piles[i].length - 1; q++) { var d = piles[i][q], nx = piles[i][q + 1], cc = +clamp((y + nx.st + d.h - nx.y) / d.h, 0, 1).toFixed(3); if (cc !== d.c) { d.c = cc; d.el.style.setProperty('--c', cc); } }
    for (i = 0; i < scenes.length; i++) {
      s = scenes[i]; var on = cur + vh * 1.25 > s.top && cur - vh * .4 < s.top + s.h + (s.pin ? vh * .6 : 0); if (!on) { if (s.live) { s.live = false; s.el.classList.remove('live'); play(s, cur > s.top ? 1 : 0, t, dt); s.sprites.forEach(function (u) { u.pack.rest(); }); } continue; } if (!s.live) { s.live = true; s.el.classList.add('live'); s.last = -9; }
      var a = s.pin && !s.rise ? s.top + s.sh - vh : s.top - vh, b = s.pin ? s.top + s.h - vh : s.top + s.h; if (play(s, clamp((cur - a) / (b - a), 0, 1), t, dt)) busy = true;
      for (var g = 0; g < s.sprites.length; g++) if (s.sprites[g].settle(dt)) busy = true;
    }
    wayfinding(y);
    if (frames < 90) { frames++; if (dt > 34) slow++; if (frames === 90 && slow > 45) root.classList.add('lite'); }
    if (busy) wake();
  }
  // put a scene at progress p; returns true while something in it keeps moving on its own
  function play(s, p, t, dt) {
    var moved = Math.abs(p - s.last) > .00005, busy = moved, j; s.p = s.last = p;
    if (s.name && hooks[s.name] && hooks[s.name].run && (moved || s.name === 'hero' || s.sprites.some(function (u) { return u.dirty; }))) { hooks[s.name].run(p, t, dt, s); if (s.name === 'hero' && p < .2) busy = true; }
    for (j = 0; j < s.fly.length; j++) if (fly(s.fly[j], p, t)) busy = true;
    if (moved) for (j = 0; j < s.at.length; j++) { var m = s.at[j], is = p >= m.t && p < m.end; if (is !== m.on) { m.on = is; m.el.classList.toggle('on', is); } }
    return busy;
  }
  function fly(f, p, t) {
    var k = small.matches && f.sm || f.big, o = at(k, 'o', p, 1), el = f.el;
    if (o <= .003) { if (f.o !== 0) { f.o = 0; el.style.visibility = 'hidden'; } return false; }
    if (f.o === 0) el.style.visibility = '';
    var idle = f.a || f.ar, w = t / 1000 * 6.283 / f.T + f.ph;
    var x = at(k, 'x', p, 0) * vw / 100 + (idle ? Math.sin(w) * f.a * .7 : 0) - px * f.d * 22;
    var y = at(k, 'y', p, 0) * vh / 100 + (idle ? Math.cos(w * .83) * f.a : 0) - py * f.d * 16;
    var r = at(k, 'r', p, 0) + (idle ? Math.sin(w * .71) * f.ar : 0), z = at(k, 'z', p, 0), rx = at(k, 'rx', p, 0), ry = at(k, 'ry', p, 0), sc = at(k, 's', p, 1);
    el.style.transform = 'translate3d(' + x.toFixed(2) + 'px,' + y.toFixed(2) + 'px,' + z.toFixed(1) + 'px)' +
      (rx ? ' rotateX(' + rx.toFixed(2) + 'deg)' : '') + (ry ? ' rotateY(' + ry.toFixed(2) + 'deg)' : '') + (r ? ' rotate(' + r.toFixed(2) + 'deg)' : '') + (sc !== 1 ? ' scale(' + sc.toFixed(4) + ')' : '');
    if (o !== f.o) { f.o = o; el.style.opacity = o.toFixed(3); }
    if (f.sp && !f.sp.cv.hasAttribute('data-seq')) { f.sp.f = clamp(at(k, 'f', p, .5) + (idle ? Math.sin(w * .62) * .30 : 0) + px * .16, 0, 1); f.sp.draw(); }
    return !!idle;
  }

  /* ---------- Cards lean toward the pointer ---------- */
  if (matchMedia('(hover: hover)').matches) $$('.tilt').forEach(function (el) {
    el.addEventListener('pointermove', function (e) { var r = el.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - .5, y = (e.clientY - r.top) / r.height - .5; el.style.setProperty('--tx', (-y * 5).toFixed(2) + 'deg'); el.style.setProperty('--ty', (x * 6).toFixed(2) + 'deg'); el.style.setProperty('--gx', ((x + .5) * 100).toFixed(0) + '%'); el.style.setProperty('--gy', ((y + .5) * 100).toFixed(0) + '%'); });
    el.addEventListener('pointerleave', function () { el.style.setProperty('--tx', '0deg'); el.style.setProperty('--ty', '0deg'); });
  });

  addEventListener('scroll', wake, { passive: true });
  var rt = 0, lw = innerWidth, lh = innerHeight;
  addEventListener('resize', function () { if (innerWidth === lw && small.matches && Math.abs(innerHeight - lh) < 130) return; lw = innerWidth; lh = innerHeight; clearTimeout(rt); rt = setTimeout(function () { scenes.forEach(function (s) { s.vw = 0; }); measure(); }, 120); });
  addEventListener('load', measure); if (document.fonts && document.fonts.ready) document.fonts.ready.then(measure);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) { prev = 0; wake(); } });
  measure(); root.classList.add('ready');
  if (location.hash) { var h = decodeURIComponent(location.hash.slice(1)); setTimeout(function () { goTo(h, true); }, 60); addEventListener('load', function () { goTo(h, true); }); }
})();
