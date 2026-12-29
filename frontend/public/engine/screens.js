/*
 * Draws what one TV shows: a part of the picture that runs over all screens, or content of its own.
 * One file for the preview (src/components/screens/WallView.jsx) and the TV page (TV_HTML in backend/server.py).
 * After a change, raise VERSION here and in both SCREENS_VERSION constants (src/lib/screens.js and server.py):
 * TVs that are on load the new version by themselves. Old TV browsers run this, so no modern syntax.
 */
(function (root) {
  'use strict';
  var VERSION = '4';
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

  // Asked on every frame, and slow on a TV: remembered until the next second.
  var said = {};
  function dateText(t, locale, zone, how) {
    var sec = Math.floor(t), id = locale + zone + JSON.stringify(how), last = said[id];
    if (last && last.sec === sec) return last.text;
    var text = '';
    try { how.timeZone = zone || 'Europe/Brussels'; text = new Intl.DateTimeFormat(locale, how).format(new Date(t * 1000)); } catch (e) { /* an old browser, or an unknown time zone */ }
    said[id] = { sec: sec, text: text };
    return text;
  }
  function clockText(item, t) {
    var o = { hour: '2-digit', minute: '2-digit', hour12: false };
    if (item.seconds_shown) o.second = '2-digit';
    return dateText(t, 'en-GB', item.timezone, o);
  }

  /** What a text can fill in: {title}, {presenter} and so on. `live` is {now, next} with who is on air and who comes after. */
  function wordsOf(song, live, item, t) {
    var a = live.now || {}, b = live.next || {};
    return { title: song.title || '', artist: song.artist || '', presenter: a.presenter || '', show: a.show || '', start: a.start || '', end: a.end || '',
      'next presenter': b.presenter || '', 'next show': b.show || '', 'next start': b.start || '', 'next end': b.end || '', clock: clockText(item, t),
      day: dateText(t, 'nl-BE', item.timezone, { weekday: 'long' }), date: dateText(t, 'nl-BE', item.timezone, { day: 'numeric', month: 'long' }) };
  }
  /** Whether a part shows now, by its setting "when". */
  function isOn(when, song, live) {
    var has = !!(song.title || song.artist);
    return when === 'song' ? has : when === 'no_song' ? !has : when === 'live' ? !!live.now && !root.ClaraNowPlaying.isStation(live.now) : when === 'not_live' ? !live.now || root.ClaraNowPlaying.isStation(live.now) : when === 'next' ? !!live.next : true;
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

  var OFF = { show: false };
  // The designs for what the engine of Now playing draws here. `a` is the area; all of them are made for its shape.
  function designOf(item, a) {
    if (item._design) return item._design;
    var r = a.w / a.h, big = item.size / 100, W = Math.round(clamp(TALL * r, 16, 7680)), H = Math.max(16, Math.round(W / r)), least = Math.min(1, W / H);
    var plain = { extras: [], background: 'none', pulse: 0, ringLine: 0, transition: 'fade' };
    if (item.kind === 'bar') {
      H = 200; W = Math.round(clamp(H * r, 60, 7680));
      var line = { show: true, color: item.color, size: 92, weight: item.weight, font: item.font };
      return { width: W, height: H, style: Object.assign(plain, { content: 'presenter', noPresenter: 'show', showPhoto: false, pLabel: OFF, pName: OFF, pShow: OFF, pTime: OFF,
        barX: 0.5, barW: 99, barY: 50, barH: clamp(1.1 * item.size, 2, 120), barAccent: false, barColor: item.accent, barTrack: item.color, barDot: item.color, barTimes: item.times, barTime: line,
        barPlace: W < 1500 && item.times !== 'none' ? 'below' : 'side' }) };
    }
    if (item.kind === 'photo') {
      // Room for a head that comes out of the ring.
      var free = item.look === 'full', rings = item.look === 'rings', room = free ? 1 : rings ? 0.8 : 0.87, size = 100 * least * big * room;
      return { width: W, height: H, style: Object.assign(plain, { content: 'presenter', noPresenter: 'show', showBar: false, pLabel: OFF, pName: OFF, pShow: OFF, pTime: OFF,
        photoShape: free ? 'free' : item.look === 'vinyl' ? 'circle' : item.look, photoSize: size, photoX: 50, photoY: free || rings ? 50 : 50 + size * 0.07, photoBg: item.accent,
        ringCount: rings ? 4 : 1, ringSpread: 0.27, ringLine: rings ? 0.5 : 0, ringWidth: 3, ringColor: item.color, pulse: rings ? 3 : 0 }) };
    }
    if (item.kind === 'programme') {
      var n = item.rows, week = item.layout === 'week', cards = item.layout === 'cards';
      var f = (week ? Math.min(W * 0.0145, 34) : cards ? Math.min(W / n * 0.1, 70) : Math.min(H * (item.heading ? 0.72 : 0.94) / n * 0.34, W / 13)) * big, gap = f * (week ? 0.35 : 0.3);
      var text = function (k, color, weight, on) { return { show: on !== false, size: f * k, color: color, weight: weight, font: item.font, accent: false, upper: false }; };
      return { width: W, height: H, style: { content: 'schedule', showCover: false, background: 'none', gSpan: week ? 'week' : item.span, gLook: item.layout, gRows: n, gSec: 12, gX: 0, gY: 0, gW: 100, gH: 100,
        gGap: gap, gRound: f * 0.45, gBox: item.color, gPhoto: item.photos, gPhotoBg: item.accent, accent: item.accent, textAnim: 'fade', gDotsSize: Math.max(3, f * 0.18), gDotsColor: item.color,
        gLabel: OFF, gDay: text(week ? 1.15 : 1.5, item.color, 800, week || item.heading), gDate: text(week ? 0.8 : 0.8, item.color, 500, week || item.heading),
        gTime: text(0.85, item.accent, 700), gShow: text(1, item.color, item.weight), gWho: text(0.72, item.color, 500), gBadge: { show: true, size: f * 0.5, color: '#0b1020', weight: 700 } } };
    }
    // A cover in one of the shapes. On a wide wall the rings spread out until they reach the outer screens; in a box of its own they stay inside it.
    var vinyl = item.look === 'vinyl', base = item.size * least, whole = Math.sqrt(a.w * a.w + a.h * a.h) / (a.h * base / 100);
    var wantRings = a.boxed ? 100 * least / base * 0.95 : whole;
    return { width: W, height: H, style: {
      shape: item.look, showText: false, coverSize: base, ringCount: a.boxed && item.look !== 'rings' ? 1 : 10, ringSpread: clamp((wantRings - 1) / 2.34, a.boxed ? 0.1 : 1, 3), ringWidth: 3, coverX: 50, coverY: 50, whenEmpty: 'keep',
      ringLine: vinyl || (a.boxed && item.look !== 'rings') ? 0 : 0.5, ringColor: a.boxed ? item.color : '#ffffff', spin: vinyl ? 8 : 0, pulse: vinyl || (a.boxed && item.look !== 'rings') ? 0 : 4, shadow: vinyl || !!item.shadow, transition: vinyl ? 'flip' : 'ripple' } };
  }

  // With the engine of Now playing: a design, or something in one of its shapes over the whole area.
  function songLayer(item) {
    var el = div(FULL), hold = div('position:absolute;transform-origin:top left'), view = null, song = null, last = '', area = null;
    el.appendChild(hold);
    function place(a) {
      area = a;
      var d = designOf(item, a);
      var kx = a.w / d.width, ky = a.h / d.height, k = item._design && item.fit === 'cover' ? Math.max(kx, ky) : Math.min(kx, ky);
      var left = (a.w - d.width * k) / 2, top = (a.h - d.height * k) / 2;
      hold.style.width = d.width + 'px'; hold.style.height = d.height + 'px';
      hold.style.left = left + 'px'; hold.style.top = top + 'px'; hold.style.transform = 'scale(' + k + ')';
      // Only the part that is on this screen gets drawn.
      var x = clamp((a.x - left) / k, 0, d.width), y = clamp((a.y - top) / k, 0, d.height);
      var part = { x: x, y: y, w: clamp((a.x + a.sw - left) / k, 0, d.width) - x, h: clamp((a.y + a.sh - top) / k, 0, d.height) - y };
      hold.style.display = part.w >= 1 && part.h >= 1 ? 'block' : 'none';
      if (hold.style.display === 'none') return;
      var key = JSON.stringify([d, part]);
      if (!view) { view = root.ClaraNowPlaying.mount(hold, d, part); if (song) view.update(song); }
      else if (key !== last) view.setDesign(d, part);
      last = key;
    }
    return {
      el: el, place: place,
      set: function (next) { item = next; if (area) place(area); },
      song: function (s, values, live) {
        if (item.kind === 'photo' || item.kind === 'bar') song = { onAir: item.who === 'next' && item.kind === 'photo' ? live.next : live.now };
        else if (item.kind === 'programme') song = { onAir: { guide: live.guide } };
        else if (item._design) {
          song = root.ClaraNowPlaying.songOf(item._design, values);
          if (item._sample) {
            var o = song.onAir;
            if (!song.title && !song.artist) song = { title: s.title, artist: s.artist, artwork: s.artwork, onAir: o };
            if (o && live.sample && !o.presenter && !o.show && !/"show"/.test(o.guide || '')) song.onAir = live.sample;
          }
        } else song = s;
        if (view) view.update(song);
      },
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
    text.style.fontWeight = item.weight || 700; text.style.textAlign = item.align; text.style.textTransform = item.upper ? 'uppercase' : 'none';
    if (item.shadow) text.style.textShadow = '0 .04em .16em rgba(0,0,0,.65)';
    stage.appendChild(text); el.appendChild(stage);
    // In a box of its own a text may use all of it, so it lines up with what is above and below.
    var tight = item.backdrop === 'none', filled = item.kind === 'text' && item.text.indexOf('{') >= 0, ticks = filled && /\{(clock|day|date)\}/i.test(item.text), heard = [{}, {}];

    function fit() {
      if (!wide) return;
      var max = TALL * (tight ? 0.88 : 0.8) * item.size / 100, lo = 8, hi = max;
      text.style.transform = 'none';
      if (item.run) {
        text.style.whiteSpace = 'pre'; text.style.width = 'auto'; text.style.left = 0;
        text.style.fontSize = max + 'px';
        while (text.childNodes.length > 1) text.removeChild(text.lastChild);
        run = text.offsetWidth;
        // Repeated, so there is always a part of it on the wall.
        if (run) for (var c = Math.min(60, Math.ceil(wide / run)); c > 0; c--) text.appendChild(text.firstChild.cloneNode(true));
      } else {
        var bw = wide * (tight ? 1 : 0.9), bh = TALL * (tight ? 1 : 0.88);
        text.style.width = bw + 'px'; text.style.left = (wide - bw) / 2 + 'px';
        for (var n = 0; n < 12; n++) {
          var mid = (lo + hi) / 2; text.style.fontSize = mid + 'px';
          if (text.offsetHeight <= bh && text.scrollWidth <= Math.ceil(bw)) lo = mid; else hi = mid;
        }
        text.style.fontSize = lo + 'px';
      }
      text.style.top = (TALL - text.offsetHeight) * (item.valign === 'top' ? 0 : item.valign === 'bottom' ? 1 : 0.5) + 'px';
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
    function fill(t) { write([root.ClaraNowPlaying.fillIn(item.text, wordsOf(heard[0], heard[1], item, t))], ticks); }
    if (item.kind === 'text' && !filled) write([item.text], true);
    return {
      el: el, refit: fit,
      place: function (a) {
        var k = a.h / TALL, w = a.w / k;
        stage.style.transform = 'scale(' + k + ')'; stage.style.width = w + 'px';
        if (Math.abs(w - wide) > 0.5) { wide = w; fit(); }
      },
      song: function (s, values, live) {
        if (filled) { heard = [s, live]; fill(now()); }
        else if (item.kind === 'title') write([s.title || '']);
        else if (item.kind === 'artist') write([s.artist || '']);
        else if (item.kind === 'song') write([s.title || '', s.artist || '']);
      },
      tick: function (t) {
        if (item.kind === 'clock') write([clockText(item, t)], true);
        else if (ticks) fill(t);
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

  /**
   * Parts with a place of their own, in % of the area. The parts keep their element when something changes, so a TV
   * does not flash while somebody edits.
   */
  function freeLayer(item) {
    var el = div(FULL), nodes = {}, area = null, heard = null;
    // What says how a part is drawn, and not where.
    function look(p) { var c = {}; Object.keys(p).forEach(function (k) { if (['x', 'y', 'w', 'h', 'turn', 'opacity', 'round', 'border', 'border_color', 'when', 'hidden'].indexOf(k) < 0) c[k] = p[k]; }); return JSON.stringify(c); }
    function clear(n) { if (n.inner && n.inner.destroy) n.inner.destroy(); if (n.hold) n.wrap.removeChild(n.hold); n.inner = n.hold = null; }
    function placeOne(p, n, z) {
      var a = area, w = a.w * p.w / 100, h = a.h * p.h / 100, x = a.w * p.x / 100, y = a.h * p.y / 100, st = n.wrap.style, turn = p.turn || 0;
      // Turned parts reach outside their box.
      var far = turn ? Math.sqrt(w * w + h * h) / 2 : 0, cx = x + w / 2, cy = y + h / 2;
      var l = turn ? cx - far : x, t = turn ? cy - far : y, r = turn ? cx + far : x + w, b = turn ? cy + far : y + h;
      var seen = !p.hidden && r > a.x && l < a.x + a.sw && b > a.y && t < a.y + a.sh;
      st.display = seen ? 'block' : 'none';
      if (!seen) { clear(n); n.key = ''; return; }
      var round = Math.min(w, h) * (p.round || 0) / 200, clip = round || ['image', 'video', 'scene', 'overlay', 'now_playing'].indexOf(p.kind) >= 0;
      st.left = x + 'px'; st.top = y + 'px'; st.width = w + 'px'; st.height = h + 'px'; st.zIndex = z;
      st.transform = turn ? 'rotate(' + turn + 'deg)' : 'none'; st.overflow = clip ? 'hidden' : 'visible'; st.borderRadius = round + 'px';
      st.background = p.backdrop === 'color' || p.kind === 'box' ? p.background : 'transparent';
      st.boxShadow = p.shadow && (p.backdrop === 'color' || ['box', 'image', 'video'].indexOf(p.kind) >= 0 || (p.kind === 'cover' && p.look === 'full')) ? '0 ' + a.h * 0.008 + 'px ' + a.h * 0.03 + 'px rgba(0,0,0,.45)' : 'none';
      var line = a.h * (p.border || 0) / 1000;
      n.line.style.cssText = FULL + 'box-sizing:border-box;z-index:1;pointer-events:none;border-radius:' + round + 'px;' + (line ? 'border:' + line + 'px solid ' + p.border_color : 'display:none');
      var key = look(p), all = p.x <= 0.5 && p.y <= 0.5 && p.x + p.w >= 99.5 && p.y + p.h >= 99.5, made = false;
      if (key !== n.key) {
        n.key = key;
        if (n.inner && n.inner.set && n.kind === p.kind && !p._design === !n.design) n.inner.set(p);
        else { clear(n); n.inner = innerOf(p); made = true; if (n.inner) { n.hold = div(FULL); n.hold.appendChild(n.inner.el); n.wrap.insertBefore(n.hold, n.line); } }
        n.kind = p.kind; n.design = !!p._design;
      }
      if (n.inner && n.inner.place) n.inner.place({ w: w, h: h, x: turn ? 0 : a.x - x, y: turn ? 0 : a.y - y, sw: turn ? w : a.sw, sh: turn ? h : a.sh, boxed: !all });
      if (heard && n.inner && n.inner.song) n.inner.song(heard[0], heard[1], heard[2]);
      if (made && n.inner && n.inner.tick) n.inner.tick(now());
      dim(p, n);
    }
    function dim(p, n) { n.wrap.style.opacity = !heard || isOn(p.when, heard[0], heard[2]) ? (p.opacity == null ? 1 : p.opacity) : 0; }
    function draw() {
      if (!area) return;
      var used = {};
      item.parts.forEach(function (p, i) {
        var n = nodes[p.id];
        if (!n) { n = nodes[p.id] = { wrap: div('position:absolute;transition:opacity .6s'), line: div(''), key: '' }; n.wrap.appendChild(n.line); el.appendChild(n.wrap); }
        used[p.id] = 1;
        placeOne(p, n, i + 1);
      });
      Object.keys(nodes).forEach(function (id) { if (!used[id]) { clear(nodes[id]); el.removeChild(nodes[id].wrap); delete nodes[id]; } });
    }
    function each(f) { item.parts.forEach(function (p) { var n = nodes[p.id]; if (n) f(p, n, n.inner || {}); }); }
    return {
      el: el, set: function (next) { item = next; draw(); }, place: function (a) { area = a; draw(); },
      song: function (s, values, live) { heard = [s, values, live]; each(function (p, n, i) { if (i.song) i.song(s, values, live); dim(p, n); }); },
      tick: function (t) { each(function (p, n, i) { if (i.tick) i.tick(t); }); },
      refit: function () { each(function (p, n, i) { if (i.refit) i.refit(); }); },
      destroy: function () { each(function (p, n) { clear(n); }); }
    };
  }

  function innerOf(item) {
    if (TEXT_KINDS.indexOf(item.kind) >= 0) return textLayer(item);
    if (item.kind === 'cover') return item.look === 'full' ? coverLayer(item) : songLayer(item);
    if (['photo', 'bar', 'programme'].indexOf(item.kind) >= 0) return songLayer(item);
    if (item.kind === 'now_playing') return item._design ? songLayer(item) : null;
    if (item.kind === 'scene' || item.kind === 'overlay') return item._frame ? frameLayer(item) : null;
    if (item.kind === 'image' || item.kind === 'video') return mediaLayer(item);
    return item.kind === 'free' ? freeLayer(item) : null;
  }

  function makeLayer(item) {
    var inner = innerOf(item);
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
      box: box, id: item.id, kind: item.kind,
      /** Another version of the same free layout, without fading. */
      set: function (next) {
        if ((next.backdrop === 'cover') !== !!blur) return false;
        box.style.background = next.background; inner.set(next);
        return true;
      },
      place: function (a) {
        area.style.left = -a.x + 'px'; area.style.top = -a.y + 'px'; area.style.width = a.w + 'px'; area.style.height = a.h + 'px';
        if (blur) blur.el.style.filter = 'blur(' + a.h * 0.006 + 'px) saturate(1.3) brightness(.6)';
        if (inner && inner.place) inner.place(a);
      },
      song: function (s, values, live) { if (blur) blur.show(root.ClaraNowPlaying.imageUrl(s.artwork)); if (inner && inner.song) inner.song(s, values, live); },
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
    // Who is on air and who comes after, and the programme.
    function liveNow() {
      var of = function (content) { return root.ClaraNowPlaying.songOf({ show_source_id: wall.show_source_id, style: { content: content } }, values).onAir; };
      var o = of('next'), guide = (of('schedule') || {}).guide || '', real = function (x) { return x && (x.presenter || x.show) ? x : null; }, mine = sample && sample.onAir;
      if (mine && !real(o)) o = mine;
      if (mine && guide.indexOf('"show"') < 0) guide = mine.guide;
      return { now: real(o), next: real(o && o.next), guide: guide, sample: mine };
    }
    function sing() { layer.song(songNow(), values, liveNow()); }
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
        if (layer && item && layer.kind === 'free' && item.kind === 'free' && layer.id === item.id && layer.set(item)) { place(true); sing(); layer.tick(t); return; }
        var gone = layer;
        layer = item ? makeLayer(item) : null;
        if (layer) {
          host.insertBefore(layer.box, black);
          place(true); sing();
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
        if (layer) sing();
      },
      destroy: function () {
        dead = true; root.cancelAnimationFrame(raf);
        if (document.fonts && document.fonts.removeEventListener) document.fonts.removeEventListener('loadingdone', refit);
        old.slice().forEach(drop); if (layer) layer.destroy();
        host.textContent = '';
      }
    };
  }

  root.ClaraScreens = { VERSION: VERSION, RATIOS: RATIOS, sizeOf: sizeOf, boundsOf: boundsOf, areaOf: areaOf, itemAt: itemAt, isOn: isOn, mount: mount };
})(typeof window !== 'undefined' ? window : globalThis);
