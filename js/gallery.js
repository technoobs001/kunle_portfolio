/* =========================================================================
   Gallery page behaviour
   - starts the curtain once the hero art has decoded
   - reads gallery/manifest.json and builds the scrapbook (no per-photo edits)
   - responsive <picture> markup (AVIF/WebP, srcset + sizes), lazy loading
   - lays frames out with the layout values saved in the manifest, so the
     arrangement is stable: adding photos never moves the existing ones
   ========================================================================= */
(function () {
  'use strict';

  var MANIFEST_URL = 'gallery/manifest.json';
  var stage = document.querySelector('[data-scrapbook]');
  var note = document.querySelector('[data-gallery-note]');
  var hero = document.querySelector('.hero');

  /* ---------- hero: wait for the art, then let the curtain go ------------ */
  function startCurtain() { hero.classList.add('is-ready'); }
  (function () {
    var imgs = hero.querySelectorAll('.hero__painting, .hero__curtain');
    var done = false;
    function go() { if (!done) { done = true; startCurtain(); } }
    var jobs = [].map.call(imgs, function (img) {
      return img.decode ? img.decode().catch(function () {}) : Promise.resolve();
    });
    Promise.all(jobs).then(go);
    setTimeout(go, 2500);                         // never wait forever
  })();

  if (!stage) return;

  /* ---------- manifest -------------------------------------------------- */
  function loadManifest() {
    return fetch(MANIFEST_URL, { cache: 'no-cache' })       // revalidates; images themselves are immutable
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .catch(function () {
        // opened straight from disk (file://): fall back to the script copy
        return new Promise(function (resolve, reject) {
          var s = document.createElement('script');
          s.src = 'gallery/manifest.js';
          s.onload = function () { window.__GALLERY_MANIFEST__ ? resolve(window.__GALLERY_MANIFEST__) : reject(); };
          s.onerror = reject;
          document.head.appendChild(s);
        });
      });
  }

  /* ---------- layout ---------------------------------------------------- */
  // Logical stage widths: sizes are expressed in "units" of the stage, and the
  // stage scales with the viewport, so proportions are identical everywhere.
  var CONFIG = {
    wide:   { W: 1440, bottom: 30, columns: 3 },
    narrow: { W: 1440, bottom: 30, columns: 2 }
  };
  var mq = window.matchMedia('(min-width: 1000px)');
  var items = [];
  var design = { canvas_width: 1440, stage_top: 0 };     // from the manifest (see gallery/design.json)

  // small deterministic hash -> 0..1 (so every photo keeps the same personality)
  function hash01(seed, n) {
    var x = Math.sin((seed % 100003) * 12.9898 + n * 78.233) * 43758.5453;
    return x - Math.floor(x);
  }

  // Keep the manifest order, but never let three of one shape (or two of the same frame) sit
  // together: pull a different photo forward from the next few. Stable: only the tail changes
  // when photos are added.
  function mixOrder(list) {
    var rest = list.slice(), out = [];
    while (rest.length) {
      var pick = 0, a = out[out.length - 1], b = out[out.length - 2];
      var runOfThree = a && b && a.orientation === b.orientation && rest[0].orientation === a.orientation;
      var sameFrame = a && rest[0].frame && rest[0].frame === a.frame;
      if (runOfThree || sameFrame) {
        for (var j = 1; j < Math.min(rest.length, 6); j++) {
          var ok = (!runOfThree || rest[j].orientation !== a.orientation) && (!a || !rest[j].frame || rest[j].frame !== a.frame);
          if (ok) { pick = j; break; }
        }
      }
      out.push(rest.splice(pick, 1)[0]);
    }
    return out;
  }

  function computeLayout(list, cfg) {
    // 1) frames pinned by the design layout keep their exact position and size
    var pinnedBottom = 0, havePins = false, scaleX = cfg.W / (design.canvas_width || cfg.W);
    var out = new Array(list.length);
    var free = [], freeIdx = [];
    list.forEach(function (it, i) {
      var pin = it.layout && it.layout.pin;
      if (pin) {
        var w = pin.w * scaleX, h = w / (it.width / it.height);
        var y = (pin.y - (design.stage_top || 0)) * scaleX;
        out[i] = { x: pin.x * scaleX, y: y, w: w, h: h, rot: 0 };
        pinnedBottom = Math.max(pinnedBottom, y + h);
        havePins = true;
      } else { free.push(it); freeIdx.push(i); }
    });
    // 2) every other photograph is packed into the space below the design block
    var startY = havePins ? pinnedBottom + 70 : 0;
    var rest = packFree(free, cfg, startY);
    freeIdx.forEach(function (idx, k) { out[idx] = rest.boxes[k]; });
    var bottom = Math.max(pinnedBottom, rest.bottom || 0);
    return { boxes: out, height: bottom + cfg.bottom };
  }

  function packFree(list, cfg, startY) {
    if (!list.length) return { boxes: [], bottom: startY };
    var columns = cfg.columns;
    var margin = columns === 2 ? 40 : 60;
    var gutterX = columns === 2 ? 30 : 38;
    var gutterY = columns === 2 ? 52 : 58;
    var cellW = (cfg.W - 2 * margin - (columns - 1) * gutterX) / columns;
    var w = cellW * 0.92;
    var inset = (cellW - w) / 2;
    var rowTop = startY, bottom = startY, out = [];

    // A steady three-across finish balances the loose frames without disturbing the pinned
    // collage above. The small, deterministic offsets keep the rows from feeling mechanical.
    for (var start = 0; start < list.length; start += columns) {
      var rowBottom = rowTop;
      for (var col = 0; col < columns && start + col < list.length; col++) {
        var it = list[start + col];
        var L = it.layout || {};
        var h = w / (it.width / it.height);
        var yOffset = hash01(L.seed || 1, 43) * 12;
        var y = rowTop + yOffset;
        var x = margin + col * (cellW + gutterX) + inset;
        out.push({ x: x, y: y, w: w, h: h, rot: L.rotation || 0 });
        rowBottom = Math.max(rowBottom, y + h);
      }
      bottom = rowBottom;
      rowTop = rowBottom + gutterY;
    }
    return { boxes: out, bottom: bottom };
  }

  /* ---------- rendering ------------------------------------------------- */
  var io = ('IntersectionObserver' in window) ? new IntersectionObserver(function (entries) {
    entries.forEach(function (en) {
      if (en.isIntersecting) { en.target.classList.add('is-in'); io.unobserve(en.target); }
    });
  }, { rootMargin: '0px 0px -8% 0px' }) : null;

  function srcset(list, base) {
    return list.map(function (v) { return base + v.src + ' ' + v.w + 'w'; }).join(', ');
  }

  var base = '';
  function build() {
    var cfg = mq.matches ? CONFIG.wide : CONFIG.narrow;
    var lay = computeLayout(items, cfg);
    stage.style.aspectRatio = cfg.W + ' / ' + Math.round(lay.height);
    var existing = stage.children;
    var rebuild = existing.length !== items.length;
    if (rebuild) stage.textContent = '';

    items.forEach(function (it, i) {
      var b = lay.boxes[i];
      var fig = rebuild ? document.createElement('figure') : existing[i];
      if (rebuild) {
        fig.className = 'frame';
        fig.tabIndex = 0;
        fig.setAttribute('role', 'button');
        fig.setAttribute('aria-label', 'View larger: ' + (it.alt || 'painting'));
        fig.dataset.index = i;
        var pic = document.createElement('picture');
        ['avif', 'webp'].forEach(function (fmt) {
          if (it.sources && it.sources[fmt] && it.sources[fmt].length) {
            var s = document.createElement('source');
            s.type = 'image/' + fmt;
            s.srcset = srcset(it.sources[fmt], base);
            pic.appendChild(s);
          }
        });
        var img = document.createElement('img');
        var webp = (it.sources && it.sources.webp) || [];
        var fallback = webp[Math.floor((webp.length - 1) / 2)] || webp[0];
        img.src = base + fallback.src;
        img.width = it.width;
        img.height = it.height;
        img.alt = it.alt || '';
        if (it.title) img.title = it.title;
        img.loading = 'lazy';                                   // below the fold: load on demand
        img.decoding = 'async';
        pic.appendChild(img);
        fig.appendChild(pic);
        stage.appendChild(fig);
        if (io) io.observe(fig); else fig.classList.add('is-in');
      }
      fig.style.left = (b.x / cfg.W * 100).toFixed(3) + '%';
      fig.style.top = (b.y / cfg.W * 100).toFixed(3) + 'cqw';
      fig.style.width = (b.w / cfg.W * 100).toFixed(3) + '%';
      fig.style.setProperty('--rot', b.rot + 'deg');
      var sizes = (b.w / cfg.W * 100).toFixed(1) + 'vw';          // tells the browser which file to fetch
      [].forEach.call(fig.querySelectorAll('source'), function (s) { s.sizes = sizes; });
      fig.querySelector('img').sizes = sizes;
    });
  }


  /* ---------- lightbox ---------------------------------------------------- */
  var lb = document.getElementById('lightbox');
  var viewer = null;

  function setupLightbox() {
    if (viewer || !lb || typeof lb.showModal !== 'function') return;
    var picture = lb.querySelector('.lightbox__picture');
    var srcAvif = picture.querySelector('source[type="image/avif"]');
    var srcWebp = picture.querySelector('source[type="image/webp"]');
    var img = lb.querySelector('.lightbox__img');
    var count = lb.querySelector('.lightbox__count');
    var prevBtn = lb.querySelector('.lightbox__nav--prev');
    var nextBtn = lb.querySelector('.lightbox__nav--next');
    var closeBtn = lb.querySelector('.lightbox__close');
    var current = -1, closing = false, token = 0, opener = null;
    var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    // hidden picture used to warm the cache for the neighbouring paintings
    var warm = document.createElement('div');
    warm.setAttribute('aria-hidden', 'true');
    warm.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;opacity:0;pointer-events:none';
    document.body.appendChild(warm);

    function fill(it, dest) {                         // dest = {avif, webp, img}
      var S = it.sources || {};
      var sizes = '(max-width: 700px) 96vw, 80vw';
      if (S.avif && S.avif.length) { dest.avif.srcset = srcset(S.avif, base); dest.avif.sizes = sizes; } else dest.avif.removeAttribute('srcset');
      dest.webp.srcset = srcset(S.webp, base); dest.webp.sizes = sizes;
      var big = S.webp[S.webp.length - 1];
      dest.img.src = base + big.src;                   // largest version as the fallback
      dest.img.sizes = sizes;
    }

    function prefetch(i) {
      var it = items[(i + items.length) % items.length];
      var pic = document.createElement('picture');
      var a = document.createElement('source'), w = document.createElement('source'), im = document.createElement('img');
      a.type = 'image/avif'; w.type = 'image/webp';
      pic.appendChild(a); pic.appendChild(w); pic.appendChild(im);
      fill(it, { avif: a, webp: w, img: im });
      warm.textContent = '';
      warm.appendChild(pic);
    }

    function wrap(i) { return (i + items.length) % items.length; }

    function show(i, how) {                            // how: open | next | prev
      var my = ++token;
      current = wrap(i);
      var it = items[current];
      lb.classList.add('is-loading');
      img.classList.remove('anim-open', 'anim-next', 'anim-prev');
      fill(it, { avif: srcAvif, webp: srcWebp, img: img });
      img.alt = it.alt || '';
      count.textContent = (current + 1) + ' / ' + items.length;
      var ready = img.decode ? img.decode().catch(function () {}) : new Promise(function (r) { img.onload = r; });
      ready.then(function () {
        if (my !== token) return;                      // a newer request superseded this one
        lb.classList.remove('is-loading');
        if (!reduce) { void img.offsetWidth; img.classList.add('anim-' + how); }
        prefetch(current + 1);
        setTimeout(function () { if (my === token) prefetch(current - 1); }, 700);
      });
    }

    function open(i, from) {
      if (lb.open) return;
      opener = from || null;
      closing = false;
      lb.classList.toggle('is-single', items.length < 2);
      lb.showModal();
      show(i, 'open');
      requestAnimationFrame(function () { requestAnimationFrame(function () { lb.classList.add('is-open'); }); });
      closeBtn.focus({ preventScroll: true });
    }

    function close() {
      if (!lb.open || closing) return;
      closing = true;
      lb.classList.remove('is-open');
      var done = function () {
        if (lb.open) lb.close();
        closing = false;
        if (opener && opener.focus) opener.focus({ preventScroll: true });
      };
      if (reduce) done(); else setTimeout(done, 480);
    }

    function step(d) { if (items.length > 1 && lb.open && !closing) show(current + d, d > 0 ? 'next' : 'prev'); }

    prevBtn.addEventListener('click', function () { step(-1); });
    nextBtn.addEventListener('click', function () { step(1); });
    closeBtn.addEventListener('click', close);
    lb.addEventListener('cancel', function (e) { e.preventDefault(); close(); });          // Esc
    lb.addEventListener('click', function (e) {                                            // click on the veil
      if (e.target === lb || e.target.classList.contains('lightbox__figure')) close();
    });
    lb.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowRight') { e.preventDefault(); step(1); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
    });
    // keep the page behind from scrolling while the viewer is open
    ['wheel', 'touchmove'].forEach(function (ev) {
      lb.addEventListener(ev, function (e) { e.preventDefault(); }, { passive: false });
    });
    // swipe left / right
    var sx = null, sy = 0;
    lb.addEventListener('pointerdown', function (e) { if (e.pointerType !== 'mouse') { sx = e.clientX; sy = e.clientY; } });
    lb.addEventListener('pointerup', function (e) {
      if (sx === null) return;
      var dx = e.clientX - sx, dy = e.clientY - sy; sx = null;
      if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4) step(dx < 0 ? 1 : -1);
    });
    lb.addEventListener('pointercancel', function () { sx = null; });

    // open from the gallery (click, Enter or Space)
    function figureOf(t) { return t.closest ? t.closest('.frame') : null; }
    stage.addEventListener('click', function (e) {
      var f = figureOf(e.target); if (f) open(+f.dataset.index, f);
    });
    stage.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      var f = figureOf(e.target); if (f) { e.preventDefault(); open(+f.dataset.index, f); }
    });
    viewer = { open: open, close: close };
  }

  function showNote(text) { note.textContent = text; note.hidden = false; }

  loadManifest().then(function (m) {
    base = 'gallery/';
    items = (m.items || []).filter(function (it) {
      return it && it.sources && it.sources.webp && it.sources.webp.length && it.width && it.height;
    });
    if (!items.length) {
      showNote('The archive is being prepared. Add photographs to gallery/images and run process_images.py.');
      return;
    }
    design = m.design || design;
    // the design block first, in reading order (top to bottom, left to right); then the rest, mixed
    var pinned = items.filter(function (it) { return it.layout && it.layout.pin; })
      .sort(function (a, b) { return Math.round(a.layout.pin.y / 200) - Math.round(b.layout.pin.y / 200) || a.layout.pin.x - b.layout.pin.x; });
    var others = mixOrder(items.filter(function (it) { return !(it.layout && it.layout.pin); }));
    items = pinned.concat(others);
    build();
    setupLightbox();
    var t;
    (mq.addEventListener ? mq.addEventListener.bind(mq, 'change') : mq.addListener.bind(mq))(function () {
      clearTimeout(t); t = setTimeout(build, 60);
    });
  }).catch(function () {
    showNote('The gallery could not be loaded. If you opened this page from disk, start serve.py and visit the address it prints.');
  });
})();
