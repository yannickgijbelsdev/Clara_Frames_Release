/*
 * Draws what one TV shows: a part of the picture that runs over all screens, or content of its own.
 * One file for the preview (src/components/screens/WallView.jsx) and the TV page (TV_HTML in backend/server.py).
 * After a change, raise VERSION here and in both SCREENS_VERSION constants (src/lib/screens.js and server.py):
 * TVs that are on load the new version by themselves. Old TV browsers run this, so no modern syntax.
 */
(function (root) {
  'use strict';
  var VERSION = '2';
  var RATIOS = { '16:9': [16, 9], '21:9': [21, 9], '32:9': [32, 9], '16:10': [16, 10], '4:3': [4, 3], '1:1': [1, 1] };
  var FADE = 0.7;
  var TEXT_KINDS = ['title', 'artist', 'song', 'text', 'clock'];
  // Text is laid out on a stage of this height and then scaled, so it breaks at the same word on every screen.
  var TALL = 1000;

  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
  // By the clock, so all screens do the same at the same moment. The TV page puts Date.now on server time.
  function now() { return Date.now() / 1000; }

  /** The picture of a screen in centimetres. The size of a TV is its diagonal in inches. */
  function sizeOf(screen) {
    var r = RATIOS[screen.ratio] || RATIOS['16:9'], unit = screen.inch * 2.54 / Math.sqrt(r[0] * r[0] + r[1] * r[1]);
    return screen.portrait ? { w: r[1] * unit, h: r[0] * unit } : { w: r[0] * unit, h: r[1] * unit };
  }

  /** The rectangle around screens, in centimetres. */
  function boundsOf(screens) {
    if (!screens.length) return { x: 0, y: 0, w: 1, h: 1 };
    var x = Infinity, y = Infinity, r = -Infinity, b = -Infinity;
    screens.forEach(function (s) { var z = sizeOf(s); x = Math.min(x, s.x); y = Math.min(y, s.y); r = Math.max(r, s.x + z.w); b = Math.max(b, s.y + z.h); });
    return { x: x, y: y, w: r - x, h: b - y };
  }

  /** The canvas that a screen looks at, and where the screen is on it: the whole wall, or only itself. */
  function areaOf(wall, screen) {
    var z = sizeOf(screen), b = screen.use === 'wall' ? boundsOf(wall.screens.filter(function (s) { return s.use === 'wall'; })) : { x: screen.x, y: screen.y, w: z.w, h: z.h };
    return { w: b.w, h: b.h, x: screen.x - b.x, y: screen.y - b.y, sw: z.w, sh: z.h };
  }

  /** Which item of a list is on at time t (seconds). */
  function itemAt(items, t) {
    if (!items || !items.length) return null;
    if (items.length === 1) return items[0];
    var total = items.reduce(function (n, i) { return n + i.seconds; }, 0), at = t % total;
    for (var n = 0; n < items.length; n++) { if (at < items[n].seconds) return items[n]; at -= items[n].seconds; }
    return items[0];
  }

  function clockText(item, t) {
    try {
      var o = { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: item.timezone || 'Europe/Brussels' };
      if (item.seconds_shown) o.second = '2-digit';
      return new Intl.DateTimeFormat('en-GB', o).format(new Date(t * 1000));
    } catch (e) { return ''; }
  }

  function div(css) { var d = document.createElement('div'); d.style.cssText = css; return d; }
  var FULL = 'position:absolute;left:0;top:0;width:100%;height:100%;';

  /** A picture that fades to the next one. `big` asks Apple for a larger cover than the 600 pixels of a source. */
  function fader(fit, css, big) {
    var el = div(FULL), src = null, shown = null;
    function show(url) {
      if (url === src) return;
      src = url;
      var old = shown;
      var swap = function (img) {
        if (src !== url) return;
        shown = img;
        if (img) { img.style.opacity = 0; el.appendChild(img); void img.offsetWidth; img.style.opacity = 1; }
        if (old) { if (!img) old.style.opacity = 0; setTimeout(function () { if (old.parentNode) old.parentNode.removeChild(old); }, FADE * 1000 + 100); }
      };
      if (!url) { swap(null); return; }
      var large = big && /mzstatic\.com\//.test(url) ? url.replace('600x600bb', '1400x1400bb') : url;
      var img = new Image();
      img.style.cssText = FULL + 'object-fit:' + fit + ';transition:opacity ' + FADE + 's;' + css;
      img.onload = function () { swap(img); };
      img.onerror = function () { if (img.src !== url && large !== url) { large = url; img.src = url; } else swap(null); };
      img.src = large;
    }
    return { el: el, show: show };
  }

  /* Each kind makes a layer: { el, place(area in pixels), song(song), tick(t), destroy() }. */

  // With the engine of Now playing: a design, or a cover in one of its shapes over the whole area.
  function songLayer(item) {
    var el = div(FULL), hold = div('position:absolute;transform-origin:top left'), view = null, song = null, last = '';
    el.appendChild(hold);
    return {
      el: el,
      place: function (a) {
        // On a wide wall the rings spread out until they reach the outer screens.
        var base = item.size * Math.min(1, a.w / a.h), wantRings = Math.sqrt(a.w * a.w + a.h * a.h) / (a.h * base / 100);
        var d = item._design || { width: Math.round(clamp(TALL * a.w / a.h, 16, 7680)), height: 0, style: {
          shape: item.look, showText: false, coverSize: base, ringSpread: clamp((wantRings - 1) / 2.34, 1, 3), ringWidth: 3, coverX: 50, coverY: 50, whenEmpty: 'keep',
          ringLine: item.look === 'vinyl' ? 0 : 0.5, spin: item.look === 'vinyl' ? 8 : 0, pulse: item.look === 'vinyl' ? 0 : 4, shadow: item.look === 'vinyl', transition: item.look === 'vinyl' ? 'flip' : 'ripple' } };
        if (!item._design) d.height = Math.max(16, Math.round(d.width * a.h / a.w));
        var kx = a.w / d.width, ky = a.h / d.height, k = item._design && item.fit === 'cover' ? Math.max(kx, ky) : Math.min(kx, ky);
        var left = (a.w - d.width * k) / 2, top = (a.h - d.height * k) / 2;
        hold.style.width = d.width + 'px'; hold.style.height = d.height + 'px';
        hold.style.left = left + 'px'; hold.style.top = top + 'px'; hold.style.transform = 'scale(' + k + ')';
        // Only the part that is on this screen gets drawn.
        var x = clamp((a.x - left) / k, 0, d.width), y = clamp((a.y - top) / k, 0, d.height);
        var part = { x: x, y: y, w: clamp((a.x + a.sw - left) / k, 0, d.width) - x, h: clamp((a.y + a.sh - top) / k, 0, d.height) - y };
        hold.style.display = part.w >= 1 && part.h >= 1 ? 'block' : 'none';
        if (hold.style.display === 'none') return;
        var key = JSON.stringify([d.width, d.height, part]);
        if (!view) { view = root.ClaraNowPlaying.mount(hold, d, part); if (song) view.update(song); }
        else if (key !== last) view.setDesign(d, part);
        last = key;
      },
      song: function (s, values) { song = item._design ? root.ClaraNowPlaying.songOf(item._design, values) : s; if (item._design && !song.title && !song.artist && item._sample) song = { title: s.title, artist: s.artist, artwork: s.artwork, onAir: song.onAir }; if (view) view.update(song); },
      destroy: function () { if (view) view.destroy(); }
    };
  }

  function coverLayer(item) {
    var f = fader(item.fit, '', true);
    return { el: f.el, song: function (s) { f.show(root.ClaraNowPlaying.imageUrl(s.artwork)); } };
  }

  function textLayer(item) {
    var el = div(FULL), stage = div('position:absolute;left:0;top:0;height:' + TALL + 'px;transform-origin:top left;overflow:hidden');
    var text = div('position:absolute;white-space:pre-wrap;line-height:1.12;font-variant-numeric:tabular-nums'), lines = [], wide = 0, run = 0, fitted = '';
    text.style.color = item.color; text.style.fontFamily = item.font || "'Outfit','Plus Jakarta Sans',Arial,sans-serif";
    text.style.fontWeight = 700; text.style.textAlign = item.align; text.style.textTransform = item.upper ? 'uppercase' : 'none';
    stage.appendChild(text); el.appendChild(stage);

    function fit() {
      if (!wide) return;
      var max = TALL * 0.8 * item.size / 100, lo = 8, hi = max;
      text.style.transform = 'none';
      if (item.run) {
        text.style.whiteSpace = 'pre'; text.style.width = 'auto'; text.style.left = 0;
        text.style.fontSize = max + 'px';
        while (text.childNodes.length > 1) text.removeChild(text.lastChild);
        run = text.offsetWidth;
        // Repeated, so there is always a part of it on the wall.
        if (run) for (var c = Math.min(60, Math.ceil(wide / run)); c > 0; c--) text.appendChild(text.firstChild.cloneNode(true));
      } else {
        var bw = wide * 0.9, bh = TALL * 0.88;
        text.style.width = bw + 'px'; text.style.left = wide * 0.05 + 'px';
        for (var n = 0; n < 12; n++) {
          var mid = (lo + hi) / 2; text.style.fontSize = mid + 'px';
          if (text.offsetHeight <= bh && text.scrollWidth <= Math.ceil(bw)) lo = mid; else hi = mid;
        }
        text.style.fontSize = lo + 'px';
      }
      text.style.top = (TALL - text.offsetHeight) / 2 + 'px';
    }
    function write(next, quiet) {
      if (next.join('\n') === lines.join('\n')) return;
      lines = next; text.textContent = '';
      var into = text;
      if (item.run) { into = document.createElement('span'); into.style.cssText = 'display:inline-block;padding-right:.9em'; text.appendChild(into); }
      next.forEach(function (line, i) {
        if (!line) return;
        var row = document.createElement('div'); row.textContent = line;
        if (item.run) { row.style.display = 'inline-block'; if (i) row.style.marginLeft = '.6em'; }
        if (i) { row.style.fontWeight = 500; row.style.opacity = 0.8; if (!item.run) row.style.fontSize = '.6em'; }
        into.appendChild(row);
      });
      var shape = next.join('\n').replace(/\d/g, '0');  // the clock keeps its size while it ticks
      if (shape !== fitted || !quiet) { fitted = shape; fit(); }
      if (!quiet && el.animate) el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE * 1000 });
    }
    if (item.kind === 'text') write([item.text], true);
    return {
      el: el, refit: fit,
      place: function (a) {
        var k = a.h / TALL, w = a.w / k;
        stage.style.transform = 'scale(' + k + ')'; stage.style.width = w + 'px';
        if (Math.abs(w - wide) > 0.5) { wide = w; fit(); }
      },
      song: function (s) {
        if (item.kind === 'title') write([s.title || '']);
        else if (item.kind === 'artist') write([s.artist || '']);
        else if (item.kind === 'song') write([s.title || '', s.artist || '']);
      },
      tick: function (t) {
        if (item.kind === 'clock') write([clockText(item, t)], true);
        if (item.run && run) text.style.transform = 'translateX(' + -((t * item.speed * 12) % run) + 'px)';
      }
    };
  }

  // A scene or overlay on its own page, exactly as vMix gets it.
  function frameLayer(item) {
    var f = item._frame, el = div(FULL), frame = document.createElement('iframe');
    frame.style.cssText = 'position:absolute;border:0;background:transparent;transform-origin:top left;width:' + f.width + 'px;height:' + f.height + 'px';
    frame.setAttribute('scrolling', 'no'); frame.setAttribute('allow', 'autoplay'); frame.tabIndex = -1;
    frame.onload = function () { try { frame.contentWindow.Date.now = function () { return Date.now(); }; } catch (e) { /* another address */ } };
    frame.src = f.url; el.appendChild(frame);
    return {
      el: el, place: function (a) {
        var k = item.fit === 'cover' ? Math.max(a.w / f.width, a.h / f.height) : Math.min(a.w / f.width, a.h / f.height);
        frame.style.left = (a.w - f.width * k) / 2 + 'px'; frame.style.top = (a.h - f.height * k) / 2 + 'px'; frame.style.transform = 'scale(' + k + ')';
      }
    };
  }

  function mediaLayer(item) {
    var url = root.ClaraNowPlaying.imageUrl(item.url), el = div(FULL);
    if (!url) return { el: el };
    if (item.kind === 'image') { var f = fader(item.fit, ''); f.show(url); return { el: f.el }; }
    var v = document.createElement('video');
    v.muted = true; v.loop = true; v.autoplay = true; v.setAttribute('muted', ''); v.setAttribute('playsinline', '');
    v.style.cssText = FULL + 'object-fit:' + item.fit; v.src = url; el.appendChild(v);
    var checked = 0;
    return {
      el: el, destroy: function () { v.removeAttribute('src'); v.load(); },
      tick: function (t) {
        // Every screen plays the same moment: small differences by speed, large ones with a jump.
        if (t - checked < 1 || !(v.duration > 1 && v.duration < Infinity) || v.seeking) return;
        checked = t;
        if (v.paused) { var p = v.play(); if (p && p.catch) p.catch(function () {}); }
        var off = t % v.duration - v.currentTime;
        if (off > v.duration / 2) off -= v.duration; else if (off < -v.duration / 2) off += v.duration;
        if (Math.abs(off) > 0.5) { v.currentTime = t % v.duration; v.playbackRate = 1; } else v.playbackRate = Math.abs(off) > 0.03 ? 1 + clamp(off / 4, -0.08, 0.08) : 1;
      }
    };
  }

  function makeLayer(item) {
    var inner = null;
    if (TEXT_KINDS.indexOf(item.kind) >= 0) inner = textLayer(item);
    else if (item.kind === 'cover') inner = item.look === 'full' ? coverLayer(item) : songLayer(item);
    else if (item.kind === 'now_playing') inner = item._design ? songLayer(item) : null;
    else if (item.kind === 'scene' || item.kind === 'overlay') inner = item._frame ? frameLayer(item) : null;
    else if (item.kind === 'image' || item.kind === 'video') inner = mediaLayer(item);
    // `box` is the screen, `area` the canvas behind it that can be larger.
    var box = div(FULL + 'overflow:hidden;opacity:0;transition:opacity ' + FADE + 's'), area = div('position:absolute'), blur = null;
    box.style.background = item.kind === 'black' ? '#000' : item.background;
    if (item.backdrop === 'cover' && item.kind !== 'black') {
      // Blurred small and then enlarged: a TV can't blur a full screen.
      blur = fader('cover', '');
      blur.el.style.cssText = 'position:absolute;left:-5%;top:-5%;width:11%;height:11%;transform:scale(10);transform-origin:top left;';
      area.appendChild(blur.el);
    }
    if (inner) area.appendChild(inner.el);
    box.appendChild(area);
    return {
      box: box,
      place: function (a) {
        area.style.left = -a.x + 'px'; area.style.top = -a.y + 'px'; area.style.width = a.w + 'px'; area.style.height = a.h + 'px';
        if (blur) blur.el.style.filter = 'blur(' + a.h * 0.006 + 'px) saturate(1.3) brightness(.6)';
        if (inner && inner.place) inner.place(a);
      },
      song: function (s, values) { if (blur) blur.show(root.ClaraNowPlaying.imageUrl(s.artwork)); if (inner && inner.song) inner.song(s, values); },
      tick: function (t) { if (inner && inner.tick) inner.tick(t); },
      refit: function () { if (inner && inner.refit) inner.refit(); },
      destroy: function () { if (inner && inner.destroy) inner.destroy(); if (box.parentNode) box.parentNode.removeChild(box); }
    };
  }

  /**
   * Fills `host`, which has the shape of the screen. show(wall, screenId, values, sample) sets what is on:
   * `wall` as the server sends it to a TV, `values` {"source:field": value}, `sample` a song for a preview without one.
   */
  function mount(host) {
    var wall = null, screen = null, values = {}, sample = null, layer = null, key = null, old = [], raf = 0, dead = false, placed = '';
    var black = div(FULL + 'background:#000;transition:opacity .4s;opacity:0;pointer-events:none');
    var tag = div(FULL + 'display:none;align-items:center;justify-content:center;flex-direction:column;background:#5f6da6;color:#fff;text-align:center;font-family:Outfit,Arial,sans-serif;font-weight:700;line-height:1.1');
    host.appendChild(black); host.appendChild(tag);
    root.ClaraNowPlaying.loadFonts();

    function songNow() {
      var s = root.ClaraNowPlaying.songOf(wall, values);
      return sample && !s.title && !s.artist ? sample : s;
    }
    function place(force) {
      var a = areaOf(wall, screen), k = host.clientWidth / a.sw;
      if (!k || !layer) return;
      var p = { w: a.w * k, h: a.h * k, x: a.x * k, y: a.y * k, sw: a.sw * k, sh: a.sh * k }, now_ = JSON.stringify(p);
      if (force || now_ !== placed) { placed = now_; layer.place(p); }
    }
    function drop(l) { l.destroy(); old = old.filter(function (x) { return x !== l; }); }
    function look() {
      if (!screen) return;
      var t = now(), item = itemAt(screen.use === 'wall' ? wall.items : screen.items, t), next = item ? JSON.stringify(item) + screen.use : '';
      if (next !== key) {
        key = next;
        var gone = layer;
        layer = item ? makeLayer(item) : null;
        if (layer) {
          host.insertBefore(layer.box, black);
          place(true); layer.song(songNow(), values);
          void layer.box.offsetWidth; layer.box.style.opacity = 1;
        }
        if (gone) { if (!layer) gone.box.style.opacity = 0; old.push(gone); setTimeout(function () { drop(gone); }, FADE * 1000 + 100); }
      }
      if (layer) { place(false); layer.tick(t); }
    }
    function loop() { raf = 0; if (dead) return; look(); raf = root.requestAnimationFrame(loop); }
    var refit = function () { if (layer) layer.refit(); };
    if (document.fonts && document.fonts.addEventListener) document.fonts.addEventListener('loadingdone', refit);
    raf = root.requestAnimationFrame(loop);

    return {
      show: function (w, id, v, example) {
        wall = w; values = v || {}; sample = example || null;
        screen = wall.screens.filter(function (s) { return s.id === id; })[0] || null;
        if (!screen) return;
        black.style.opacity = wall.off ? 1 : 0;
        var number = wall.screens.indexOf(screen) + 1;
        tag.style.display = wall.identify ? 'flex' : 'none';
        if (wall.identify) {
          tag.textContent = '';
          [[number, 0.5], [screen.name, 0.08]].forEach(function (x) { var d = document.createElement('div'); d.textContent = x[0]; d.style.fontSize = host.clientHeight * x[1] + 'px'; tag.appendChild(d); });
        }
        look();
        if (layer) layer.song(songNow(), values);
      },
      destroy: function () {
        dead = true; root.cancelAnimationFrame(raf);
        if (document.fonts && document.fonts.removeEventListener) document.fonts.removeEventListener('loadingdone', refit);
        old.slice().forEach(drop); if (layer) layer.destroy();
        host.textContent = '';
      }
    };
  }

  root.ClaraScreens = { VERSION: VERSION, RATIOS: RATIOS, sizeOf: sizeOf, boundsOf: boundsOf, areaOf: areaOf, itemAt: itemAt, mount: mount };
})(typeof window !== 'undefined' ? window : globalThis);
