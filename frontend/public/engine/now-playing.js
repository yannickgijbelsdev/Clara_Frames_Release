/*
 * Draws a "Now playing" design: the cover in a moving shape, with title and artist.
 * One file for both the editor (src/components/NowPlayingView.jsx) and the vMix page (OVERLAY_HTML in
 * backend/server.py), so they can't look different. After a change, raise VERSION here and in both of
 * those places: browsers and vMix keep an old copy otherwise (now-playing.test.js checks it).
 */
(function (root) {
  'use strict';
  var VERSION = '3';

  // The rings of the grk.fm home banner (heroRings.json in the GRK repo): [radius, path around 0,0].
  // Their movement below (speed, delay per ring, 4% pulse) is that of HeroBackdrop.jsx there.
  var RINGS = [
    [396.2, 'M -2.1 -396.7 C -114.6 -400.4, -234.6 -351.0, -312.3 -254.3 C -395.7 -150.6, -395.8 -35.6, -395.3 -3.5 C -393.1 141.4, -311.4 293.5, -172.6 357.8 C -100.1 391.5, -34.9 390.6, -2.1 389.7 C 32.7 388.9, 212.4 379.9, 320.2 230.7 C 335.5 209.6, 397.2 119.4, 391.1 -3.5 C 381.5 -196.6, 208.3 -389.6, -2.1 -396.7 Z'],
    [476.6, 'M 473.8 -6.7 C 474.5 219.4, 278.7 385.4, 116.2 442.6 C 86.3 453.1, 50.0 465.5, 0.2 466.8 C -229.6 472.9, -477.7 235.8, -473.3 -6.7 C -471.8 -93.2, -438.6 -156.2, -417.5 -196.3 C -405.5 -219.1, -262.0 -481.3, 0.2 -480.3 C 168.5 -479.7, 282.2 -371.0, 315.5 -339.1 C 346.4 -309.6, 473.2 -188.3, 473.8 -6.7 Z'],
    [530.0, 'M 526.8 -7.5 C 526.6 9.0, 524.5 88.9, 481.9 183.6 C 406.9 350.6, 224.4 523.0, 0.2 519.2 C -128.7 517.0, -221.5 457.3, -265.3 428.5 C -311.8 397.7, -525.0 247.0, -526.4 -7.5 C -528.2 -327.8, -192.4 -484.6, -177.4 -491.4 C -89.1 -530.9, -15.7 -533.7, 0.2 -534.1 C 175.0 -538.7, 297.5 -434.5, 332.2 -405.0 C 368.4 -374.2, 530.2 -228.4, 526.8 -7.5 Z'],
    [613.5, 'M 612.5 -11.1 C 612.2 8.0, 609.7 100.5, 560.5 210.1 C 473.6 403.4, 262.4 602.9, 2.9 598.5 C -146.4 596.0, -253.8 527.0, -304.4 493.5 C -358.3 458.0, -605.0 283.4, -606.7 -11.1 C -608.8 -381.8, -220.1 -563.4, -202.7 -571.2 C -100.5 -616.9, -15.6 -620.2, 2.9 -620.7 C 205.2 -626.0, 347.0 -505.4, 387.1 -471.2 C 429.1 -435.6, 616.4 -266.9, 612.5 -11.1 Z'],
    [700.8, 'M 707.2 -7.4 C 706.8 14.4, 704.0 120.0, 647.7 245.2 C 548.5 466.0, 307.3 693.9, 10.8 688.9 C -159.7 686.0, -282.4 607.1, -340.2 569.0 C -401.7 528.3, -683.6 329.0, -685.5 -7.4 C -687.9 -431.0, -243.9 -638.4, -224.0 -647.3 C -107.3 -699.5, -10.2 -703.2, 10.8 -703.8 C 242.0 -709.8, 403.9 -572.1, 449.8 -533.1 C 497.7 -492.4, 711.6 -299.6, 707.2 -7.4 Z'],
    [773.7, 'M 779.6 -11.1 C 779.2 13.0, 776.1 129.6, 714.0 267.9 C 604.4 511.6, 338.2 763.3, 10.8 757.7 C -177.4 754.5, -312.9 667.5, -376.7 625.3 C -444.6 580.5, -755.9 360.3, -757.9 -11.1 C -760.5 -478.7, -270.4 -707.6, -248.4 -717.4 C -119.6 -775.1, -12.4 -779.2, 10.8 -779.8 C 266.0 -786.5, 444.8 -634.5, 495.4 -591.4 C 548.3 -546.4, 784.5 -333.6, 779.6 -11.1 Z'],
    [840.7, 'M 846.1 -11.1 C 845.7 15.1, 842.4 141.8, 774.8 292.0 C 655.8 556.9, 366.5 830.3, 10.8 824.2 C -193.7 820.8, -340.9 726.2, -410.3 680.4 C -484.0 631.7, -822.2 392.5, -824.5 -11.1 C -827.3 -519.1, -294.8 -767.9, -270.8 -778.6 C -130.8 -841.2, -14.5 -845.7, 10.8 -846.3 C 288.1 -853.6, 482.3 -688.4, 537.4 -641.6 C 594.8 -592.8, 851.4 -361.6, 846.1 -11.1 Z'],
    [993.1, 'M 997.6 -41.6 C 997.1 -10.7, 993.2 138.9, 913.4 316.4 C 772.8 629.3, 431.0 952.3, 10.8 945.2 C -230.8 941.1, -404.7 829.4, -486.6 775.3 C -573.8 717.7, -973.3 435.1, -976.0 -41.6 C -979.3 -641.8, -350.2 -935.7, -321.9 -948.3 C -156.5 -1022.3, -19.0 -1027.6, 10.8 -1028.4 C 338.4 -1037.0, 567.8 -841.8, 632.8 -786.5 C 700.7 -728.8, 1003.9 -455.7, 997.6 -41.6 Z'],
    [1180.9, 'M 1176.3 0.9 C 1175.7 37.7, 1171.0 215.6, 1076.1 426.7 C 908.9 798.7, 502.5 1182.8, 2.9 1174.3 C -284.5 1169.5, -491.3 1036.6, -588.7 972.3 C -692.3 903.8, -1167.4 567.8, -1170.5 0.9 C -1174.5 -712.8, -426.4 -1062.2, -392.8 -1077.2 C -196.2 -1165.3, -32.6 -1171.5, 2.9 -1172.5 C 392.4 -1182.7, 665.2 -950.6, 742.5 -884.9 C 823.2 -816.2, 1183.7 -491.4, 1176.3 0.9 Z'],
    [1322.4, 'M 1312.0 1.0 C 1311.4 42.1, 1306.0 241.3, 1199.8 477.7 C 1012.6 894.3, 557.5 1324.4, -2.0 1314.9 C -323.7 1309.4, -555.3 1160.7, -664.3 1088.6 C -780.4 1011.9, -1312.4 635.7, -1315.9 1.0 C -1320.3 -798.2, -482.7 -1189.5, -445.0 -1206.4 C -224.8 -1304.9, -41.7 -1311.9, -2.0 -1313.0 C 434.2 -1324.4, 739.7 -1064.5, 826.3 -990.9 C 916.6 -914.1, 1320.3 -550.4, 1312.0 1.0 Z']

  ];

  var DEFAULTS = {
    // Cover
    showCover: true, shape: 'rings', coverSize: 50, coverX: 50, coverY: 50, fallbackCover: '',
    // Rings around the cover
    fill: 'inside', ringCount: 10, ringSpread: 1, ringLine: 0.35, ringWidth: 2, ringColor: '#ffffff', ringColorCover: false,
    bandFade: 0.6, twist: 0,
    // Movement
    pulse: 4, speed: 5.5, delay: 0.45, spin: 0,
    // Effects
    glow: 0, shadow: false, snow: 0, transition: 'bounce', transitionSec: 1.2,
    accentCover: true, accent: '#5fa8ff',
    // Background
    background: 'none', bgColor: '#0a3a6b', bgOpacity: 1, radius: 0,
    // Text
    showText: true, textX: 50, textY: 50, textW: 40, align: 'left', order: 'title', gap: 8, textShadow: false,
    longText: 'shrink', textAnim: 'slide-up',
    label: { show: false, text: 'Now playing', color: '#ffffff', size: 28, weight: 600, font: '', upper: false, accent: true },
    title: { show: true, color: '#ffffff', size: 72, weight: 800, font: '', upper: false, accent: false },
    artist: { show: true, color: '#d5def0', size: 44, weight: 500, font: '', upper: false, accent: false },
    // Without a song
    whenEmpty: 'hide'
  };
  var LINES = ['label', 'title', 'artist'];
  var LIMITS = {
    coverSize: [5, 200], coverX: [-50, 150], coverY: [-50, 150], ringCount: [1, RINGS.length], ringSpread: [0.1, 3], ringLine: [0, 1],
    ringWidth: [0.5, 80], bandFade: [0, 1], twist: [0, 90], pulse: [0, 40], speed: [0.5, 60], delay: [0, 5], spin: [0, 120], glow: [0, 1],
    snow: [0, 200], transitionSec: [0.1, 6], bgOpacity: [0, 1], radius: [0, 2000], textX: [-50, 150], textY: [-50, 150], textW: [5, 150], gap: [0, 200]
  };

  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

  // A design is free-form JSON: fill in what is missing and keep numbers inside their limits.
  function settings(style) {
    var out = {}, given = style || {};
    Object.keys(DEFAULTS).forEach(function (k) {
      var d = DEFAULTS[k], v = given[k];
      if (d && typeof d === 'object') { out[k] = Object.assign({}, d, v && typeof v === 'object' ? v : {}); out[k].size = clamp(parseFloat(out[k].size) || d.size, 6, 600); }
      else if (typeof d === 'number') { var n = parseFloat(v); out[k] = isFinite(n) ? n : d; if (LIMITS[k]) out[k] = clamp(out[k], LIMITS[k][0], LIMITS[k][1]); }
      else out[k] = typeof v === typeof d ? v : d;
    });
    out.ringCount = Math.round(out.ringCount);
    return out;
  }

  // How far ring i is in its breath at time t (seconds): 0 = small, 1 = large. The wave travels outward.
  function pulseAt(t, i, s) { return (1 - Math.cos(((t - i * s.delay) / s.speed) * Math.PI * 2)) / 2; }
  // Size of ring i compared to the innermost ring.
  function ringRatio(i, spread) { return 1 + (RINGS[i][0] / RINGS[0][0] - 1) * spread; }

  // The size of the ball while the cover changes, from 0 to 1 in time: it swells a little, shrinks to
  // nothing, and shoots out again past its own size. The covers change places at BOUNCE_TURN.
  var BOUNCE_TURN = 0.34;
  function bounce(p) {
    if (p <= 0 || p >= 1) return 1;
    var q;
    if (p < BOUNCE_TURN) { q = p / BOUNCE_TURN; return Math.max(0, 1 + 1.7 * q * q - 2.7 * q * q * q); }
    q = (p - BOUNCE_TURN) / (1 - BOUNCE_TURN);
    return 1 - Math.pow(2, -8 * q) * Math.cos(q * Math.PI * 3) * (1 - q);
  }

  function ease(p) { return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2; }
  function imageUrl(u) {
    if (typeof u !== 'string' || !u) return '';
    try { var x = new URL(u, root.location.href); return /^(https?|data|blob):$/.test(x.protocol) ? x.href : ''; } catch (e) { return ''; }
  }

  // The most present lively colour of a cover, light enough to read on a dark background.
  function coverColor(img) {
    try {
      var c = document.createElement('canvas'); c.width = c.height = 24;
      var x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0, 24, 24);
      var d = x.getImageData(0, 0, 24, 24).data, bins = {}, best = null;
      for (var i = 0; i < d.length; i += 4) {
        var hi = Math.max(d[i], d[i + 1], d[i + 2]), lo = Math.min(d[i], d[i + 1], d[i + 2]);
        var sat = hi ? (hi - lo) / hi : 0, weight = 0.02 + sat * sat * (hi / 255);
        var key = (d[i] >> 6) + '.' + (d[i + 1] >> 6) + '.' + (d[i + 2] >> 6);
        var b = bins[key] || (bins[key] = { w: 0, r: 0, g: 0, b: 0 });
        b.w += weight; b.r += d[i] * weight; b.g += d[i + 1] * weight; b.b += d[i + 2] * weight;
        if (!best || b.w > best.w) best = b;
      }
      var rgb = [best.r / best.w, best.g / best.w, best.b / best.w];
      var light = (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
      if (light < 0.5) { var mix = (0.5 - light) / (1 - light); rgb = rgb.map(function (v) { return v + (255 - v) * mix; }); }
      return 'rgb(' + rgb.map(Math.round).join(',') + ')';
    } catch (e) { return ''; }  // the image host does not allow reading: the fixed colour is used
  }

  function loadCover(url, done) {
    var src = imageUrl(url);
    if (!src) { done(null); return; }
    var img = new Image(), finished = false;
    var end = function (ok, readable) {
      if (finished) return;
      finished = true; clearTimeout(late);
      done(ok ? { url: url, img: img, w: img.naturalWidth, h: img.naturalHeight, color: readable ? coverColor(img) : '' } : null);
    };
    var late = setTimeout(function () { end(false); }, 5000);
    img.crossOrigin = 'anonymous';
    img.onload = function () { end(img.naturalWidth > 1, true); };
    img.onerror = function () {  // no CORS on this host: it can still be shown
      img = new Image();
      img.onload = function () { end(img.naturalWidth > 1, false); };
      img.onerror = function () { end(false); };
      img.src = src;
    };
    img.src = src;
  }

  // The standard fonts of the editor. The vMix page has none of its own, only the uploaded ones.
  var FONTS = 'https://fonts.googleapis.com/css2?family=Outfit:wght@300..800&family=Plus+Jakarta+Sans:wght@300..800&family=JetBrains+Mono:wght@300..800&display=swap';
  function loadFonts() {
    if (document.getElementById('clara-np-fonts')) return;
    var link = document.createElement('link');
    link.id = 'clara-np-fonts'; link.rel = 'stylesheet'; link.href = FONTS;
    document.head.appendChild(link);
  }

  function makeFlakes(count) {
    var s = 1074, rnd = function () { s = (s * 9301 + 49297) % 233280; return s / 233280; }, out = [];
    for (var i = 0; i < count; i++) out.push({ left: rnd(), size: 2 + rnd() * 3.5, opacity: 0.18 + rnd() * 0.32, fall: 16 + rnd() * 18, offset: rnd() * 34, sway: 8 + rnd() * 22 });
    return out;
  }

  /**
   * Puts a design in `host`, which the caller gives the size of the design (and may scale with CSS).
   * update({title, artist, artwork}) shows a song, setDesign(design) restyles it, destroy() cleans up.
   * `view` {x, y, w, h}, in pixels of the design: draw only that part, for a design that runs over several screens.
   */
  function mount(host, design, view) {
    var W, H, V, s, flakes, paths = null, pathShape = '';
    var song = null, cover = null, old = null, changedAt = -1e9, blurs = {}, asked = 0, first = true;
    var raf = 0, frame = 0, seen = true, dead = false, fitTimer = 0, placed = false, fitted = 0;

    var box = document.createElement('div');
    box.style.cssText = 'position:absolute;inset:0;overflow:hidden;transition:opacity .6s;opacity:0';
    var canvas = document.createElement('canvas');
    canvas.style.cssText = 'position:absolute';
    var text = document.createElement('div');
    text.style.cssText = 'position:absolute;display:flex;flex-direction:column;transform:translateY(-50%)';
    var nodes = {};
    LINES.forEach(function (k) {
      var row = document.createElement('div'), span = document.createElement('span');
      row.style.cssText = 'overflow:hidden;max-width:100%;width:100%;line-height:1.16;padding:0 0 .06em';
      row.appendChild(span); nodes[k] = { row: row, span: span, scroll: null };
    });
    loadFonts();
    box.appendChild(canvas); box.appendChild(text); host.appendChild(box);
    var ctx = canvas.getContext('2d'), k = 1;
    // Everything below counts from the corner of the design, also when the canvas is only a part of it.
    function origin(a, b, c, d, e, f) { ctx.setTransform(a, b, c, d, e - V.x * k, f - V.y * k); }

    function accent() { return (s.accentCover && cover && cover.color) || s.accent; }

    function setDesign(d, part) {
      design = d || {};
      W = clamp(parseInt(design.width, 10) || 1920, 16, 7680); H = clamp(parseInt(design.height, 10) || 1080, 16, 7680);
      V = part || { x: 0, y: 0, w: W, h: H };
      canvas.style.left = V.x + 'px'; canvas.style.top = V.y + 'px'; canvas.style.width = V.w + 'px'; canvas.style.height = V.h + 'px';
      frame = 0;
      s = settings(design.style);
      flakes = makeFlakes(Math.round(s.snow));
      blurs = {};
      box.style.borderRadius = s.radius + 'px';
      text.style.display = s.showText ? 'flex' : 'none';
      text.style.left = s.textX + '%'; text.style.top = s.textY + '%'; text.style.width = s.textW + '%'; text.style.gap = s.gap + 'px';
      (s.order === 'artist' ? ['label', 'artist', 'title'] : LINES).forEach(function (k) { text.appendChild(nodes[k].row); });
      styleText(); writeText();
      if (song && !cover) showSong(song, true);  // a new fallback image
      show();
      paint();
    }

    function styleText() {
      LINES.forEach(function (k) {
        var l = s[k], row = nodes[k].row.style;
        row.display = l.show ? 'block' : 'none';
        row.color = l.accent ? accent() : l.color;
        row.fontWeight = l.weight; row.fontFamily = l.font || "'Outfit','Plus Jakarta Sans',Arial,sans-serif";
        row.textTransform = l.upper ? 'uppercase' : 'none';
        row.textAlign = s.align;
        row.textShadow = s.textShadow ? '0 2px 14px rgba(0,0,0,.55)' : 'none';
        row.overflow = s.textShadow && s.longText !== 'scroll' ? 'visible' : 'hidden';
      });
    }

    function writeText() {
      nodes.label.span.textContent = s.label.text || '';
      nodes.title.span.textContent = (song && song.title) || '';
      nodes.artist.span.textContent = (song && song.artist) || '';
      fitText();
    }

    // Long titles become smaller, scroll or wrap, so they never run out of the design.
    function fitText() {
      fitted = text.clientWidth;
      LINES.forEach(function (k) {
        var n = nodes[k], span = n.span, l = s[k];
        if (n.scroll) { n.scroll.cancel(); n.scroll = null; }
        n.row.style.fontSize = l.size + 'px';
        span.style.cssText = 'display:inline-block;white-space:' + (s.longText === 'wrap' ? 'normal;overflow-wrap:anywhere;max-width:100%' : 'nowrap');
        if (!l.show || s.longText === 'wrap') return;
        var room = n.row.clientWidth, wide = span.offsetWidth;
        if (!room || wide <= room) return;
        if (s.longText === 'scroll') {
          n.row.style.textAlign = 'left';
          var far = wide - room, ms = 3000 + far * 14;
          n.scroll = span.animate([{ transform: 'none' }, { transform: 'none', offset: 0.12 }, { transform: 'translateX(' + -far + 'px)', offset: 0.88 }, { transform: 'translateX(' + -far + 'px)' }],
            { duration: ms, iterations: Infinity, direction: 'alternate' });
          return;
        }
        n.row.style.fontSize = Math.max(l.size * 0.45, Math.floor(l.size * room / wide * 10) / 10) + 'px';
        if (span.offsetWidth > room) { span.style.display = 'block'; span.style.overflow = 'hidden'; span.style.textOverflow = 'ellipsis'; }
      });
    }

    function animateText() {
      if (s.textAnim === 'none') return;
      var from = { 'slide-up': 'translateY(60%)', 'slide-left': 'translateX(8%)', zoom: 'scale(.86)' }[s.textAnim] || 'none', at = 0;
      (s.order === 'artist' ? ['label', 'artist', 'title'] : LINES).forEach(function (k) {
        if (k === 'label' && !first) return;  // the label does not change with the song
        if (!s[k].show) return;
        var frames = s.textAnim === 'wipe'
          ? [{ clipPath: 'inset(-20% 100% -20% 0)' }, { clipPath: 'inset(-20% -5% -20% 0)' }]
          : [{ opacity: 0, transform: from }, { opacity: 1, transform: 'none' }];
        nodes[k].row.animate(frames, { duration: 700, delay: at, easing: 'cubic-bezier(.2,.7,.2,1)', fill: 'backwards' });
        at += 110;
      });
    }

    function hasSong(v) { return !!(v && (v.title || v.artist)); }
    function show() { box.style.opacity = hasSong(song) || s.whenEmpty === 'keep' ? 1 : 0; }

    function update(v) {
      v = v || {};
      var clean = function (x) { return x == null ? '' : String(x).trim(); };
      var next = { title: clean(v.title), artist: clean(v.artist), artwork: clean(v.artwork) };
      if (song && next.title === song.title && next.artist === song.artist && next.artwork === song.artwork) return;
      if (!hasSong(next) && s.whenEmpty === 'hide') { song = next; asked += 1; show(); return; }  // fades out with the last song on it
      showSong(next, false);
    }

    function showSong(next, quiet) {
      var turn = asked += 1, same = song && next.title === song.title && next.artist === song.artist;
      song = next;
      var arrive = function (c) {
        if (dead || turn !== asked) return;  // another song came in the meantime
        if (!c || !cover || c.url !== cover.url) {
          if (c || cover) { old = cover; cover = c; blurs = {}; changedAt = first ? -1e9 : now(); }
        }
        styleText(); writeText(); show();
        if (!quiet && !same) animateText();
        first = false;
        if (!raf) paint();
      };
      loadCover(next.artwork, function (c) {
        if (c || !s.fallbackCover) arrive(c); else loadCover(s.fallbackCover, arrive);
      });
    }

    // By the clock and not since loading, so every page that shows this design moves alike.
    function now() { return Date.now() / 1000; }

    function shapePath(i) {
      if (s.shape === 'rings') return new Path2D(RINGS[i][1]);
      var p = new Path2D(), r = RINGS[i][0];
      if (s.shape === 'square') { if (p.roundRect) p.roundRect(-r, -r, 2 * r, 2 * r, r * 0.12); else p.rect(-r, -r, 2 * r, 2 * r); }
      else p.arc(0, 0, r, 0, Math.PI * 2);
      return p;
    }

    // Puts the origin at the cover and scales so that path i has its size; returns the reach of that ring.
    function onRing(i, t, R, k) {
      var size = R * ringRatio(i, s.ringSpread) * (1 + s.pulse / 100 * pulseAt(t, i, s));
      var f = size / RINGS[i][0] * k;
      origin(f, 0, 0, f, W * s.coverX / 100 * k, H * s.coverY / 100 * k);
      return f / k;
    }

    function drawImage(c, half) {
      if (!c) {
        var g = ctx.createLinearGradient(-half, -half, half, half);
        g.addColorStop(0, s.accent); g.addColorStop(1, s.bgColor);
        ctx.fillStyle = g; ctx.fillRect(-half, -half, 2 * half, 2 * half);
        return;
      }
      var side = Math.min(c.w, c.h);
      ctx.drawImage(c.img, (c.w - side) / 2, (c.h - side) / 2, side, side, -half, -half, 2 * half, 2 * half);
    }

    // The cover in its shape. `zoom`, `squash` and `alpha` come from the change to a new song.
    function drawArt(c, t, R, k, alpha, zoom, squash) {
      var angle = s.spin ? (t / s.spin) * Math.PI * 2 % (Math.PI * 2) : 0, i, f, half;
      var last = s.fill === 'bands' ? s.ringCount - 1 : 0;
      var reach = R * ringRatio(s.ringCount - 1, s.ringSpread) * 1.12;
      if (s.shape === 'vinyl') {
        ctx.save(); f = onRing(0, t, R, k); ctx.scale(squash * zoom, zoom); ctx.globalAlpha = alpha;
        ctx.fillStyle = '#0c0c0f'; ctx.fill(paths[0]);
        ctx.lineWidth = 1.2;
        for (i = 0; i < 16; i++) { ctx.strokeStyle = i % 5 ? 'rgba(255,255,255,.07)' : 'rgba(255,255,255,.14)'; ctx.beginPath(); ctx.arc(0, 0, RINGS[0][0] * (0.5 + i * 0.03), 0, Math.PI * 2); ctx.stroke(); }
        ctx.rotate(angle);
        for (i = 0; i < 2; i++) {  // the light on the grooves, so you see it turn
          ctx.fillStyle = 'rgba(255,255,255,.07)'; ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, RINGS[0][0] * 0.97, i * Math.PI, i * Math.PI + 0.5); ctx.fill();
        }
        half = RINGS[0][0] * 0.45;
        ctx.beginPath(); ctx.arc(0, 0, half, 0, Math.PI * 2); ctx.clip(); drawImage(c, half);
        ctx.fillStyle = '#0c0c0f'; ctx.beginPath(); ctx.arc(0, 0, half * 0.07, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
        return;
      }
      if (s.fill === 'lines') {
        // The cover shows through the lines only. All rings look at one image, each through its own movement.
        for (i = s.ringCount - 1; i >= 0; i--) {
          f = onRing(i, t, R, k); ctx.save(); ctx.scale(squash * zoom, zoom);
          var pat = c ? ctx.createPattern(c.img, 'no-repeat') : null;
          if (pat) {
            var side = Math.min(c.w, c.h), m = new DOMMatrix();
            m.rotateSelf(angle * 180 / Math.PI); m.scaleSelf(2 * reach / f / side); m.translateSelf(-c.w / 2, -c.h / 2);
            pat.setTransform(m);
          }
          ctx.globalAlpha = alpha * (1 - s.bandFade * i / RINGS.length);
          ctx.strokeStyle = pat || s.accent; ctx.lineWidth = Math.max(s.ringWidth, 2) / f; ctx.stroke(paths[i]);
          ctx.restore();
        }
        return;
      }
      for (i = last; i >= 0; i--) {
        ctx.save();
        f = onRing(i, t, R, k); ctx.scale(squash * zoom, zoom); ctx.clip(paths[i]);
        ctx.globalAlpha = alpha * (last ? 1 - s.bandFade * i / last * 0.92 : 1);
        ctx.rotate((s.shape === 'square' ? 0 : angle) + (last ? (pulseAt(t, i, s) - 0.5) * s.twist * Math.PI / 180 : 0));
        // In rings, one image lies over all of them; each ring moves its own part of it.
        drawImage(c, last ? reach / f * (s.twist ? 1.2 : 1) : RINGS[0][0] * (s.spin && s.shape !== 'circle' ? 1.2 : 1.08));
        ctx.restore();
      }
    }

    function backdrop(c) {
      var key = c ? c.url : '';
      if (blurs[key]) return blurs[key];
      var b = document.createElement('canvas'); b.width = 320; b.height = Math.max(8, Math.round(320 * H / W));
      var x = b.getContext('2d'), z = Math.max(b.width / c.w, b.height / c.h) * 1.25;
      x.filter = 'blur(18px) saturate(1.35)';
      x.drawImage(c.img, (b.width - c.w * z) / 2, (b.height - c.h * z) / 2, c.w * z, c.h * z);
      return (blurs[key] = b);
    }

    function paint() {
      if (dead || !ctx) return;
      if (frame % 30 === 0) {
        // As many pixels as are really on screen: small in a list, sharp in 4K.
        var shown = canvas.getBoundingClientRect().width * (root.devicePixelRatio || 1);
        var pw = Math.max(1, Math.round(V.w * clamp((shown || V.w) / V.w, 0.1, 2))), ph = Math.max(1, Math.round(pw * V.h / V.w));
        if (Math.abs(pw - canvas.width) > 2 || Math.abs(canvas.height - ph) > 2) { canvas.width = pw; canvas.height = ph; }
      }
      frame += 1;
      if (!paths || pathShape !== s.shape) { pathShape = s.shape; paths = RINGS.map(function (_, i) { return shapePath(i); }); }
      k = canvas.width / V.w;
      var FW = W * k, FH = H * k, t = now(), R = H * s.coverSize / 200, i;
      var p = clamp((t - changedAt) / s.transitionSec, 0, 1); if (s.transition === 'none') p = 1;
      if (p >= 1) old = null;
      var changing = p < 1, e = ease(p);
      var ball = changing && s.transition === 'bounce' ? Math.max(0.001, bounce(p)) : 1;

      origin(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1;
      ctx.clearRect(V.x * k, V.y * k, canvas.width, canvas.height);
      if (s.background !== 'none') {
        ctx.globalAlpha = s.bgOpacity;
        ctx.fillStyle = s.bgColor; ctx.fillRect(0, 0, FW, FH);
        if (s.background === 'cover') {
          var drift = 1 + 0.06 * pulseAt(t, 0, { delay: 0, speed: s.speed * 3 });
          [[changing ? old : null, 1], [cover, changing ? e : 1]].forEach(function (b) {
            if (!b[0]) return;
            var bw = FW * drift, bh = FH * drift;
            ctx.globalAlpha = s.bgOpacity * 0.72 * b[1];
            ctx.drawImage(backdrop(b[0]), (FW - bw) / 2, (FH - bh) / 2, bw, bh);
          });
        }
        ctx.globalAlpha = 1;
      }

      if (s.showCover) {
        var cx = W * s.coverX / 100, cy = H * s.coverY / 100, breath = pulseAt(t, 0, s);
        if (s.glow > 0) {
          origin(k, 0, 0, k, cx * k, cy * k);
          var g = ctx.createRadialGradient(0, 0, R * 0.6 * ball, 0, 0, R * 2 * ball);
          g.addColorStop(0, accent()); g.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.globalAlpha = s.glow * (0.55 + 0.45 * breath); ctx.fillStyle = g;
          ctx.beginPath(); ctx.arc(0, 0, R * 2 * ball, 0, Math.PI * 2); ctx.fill();
          ctx.globalAlpha = 1;
        }
        // Thin lines of the rings, from the outside in, like on grk.fm.
        if (s.ringLine > 0 && s.fill !== 'lines') {
          for (i = s.ringCount - 1; i >= 1; i--) strokeRing(i, t, R, k, s.fill === 'bands' ? ball : 1);
        }
        if (s.shadow) {
          ctx.save(); onRing(0, t, R, k); ctx.scale(ball, ball); ctx.shadowColor = 'rgba(0,0,0,.55)'; ctx.shadowBlur = R * 0.22 * k; ctx.shadowOffsetY = R * 0.07 * k;
          ctx.fillStyle = '#000'; ctx.globalAlpha = 0.9; if (s.fill !== 'lines') ctx.fill(paths[0]); ctx.restore();
        }
        if (!changing) drawArt(cover, t, R, k, 1, 1, 1);
        else if (s.transition === 'bounce') drawArt(p < BOUNCE_TURN ? old : cover, t, R, k, 1, ball, 1);
        else if (s.transition === 'flip') drawArt(p < 0.5 ? old : cover, t, R, k, 1, 1, Math.max(0.001, Math.abs(Math.cos(e * Math.PI))));
        else if (s.transition === 'zoom') { drawArt(old, t, R, k, 1 - e, 1 + 0.25 * e, 1); drawArt(cover, t, R, k, e, 0.8 + 0.2 * e, 1); }
        else if (s.transition === 'ripple') {
          // The new cover spreads from the middle, along with a ring.
          var far = R * ringRatio(s.fill === 'inside' ? 0 : s.ringCount - 1, s.ringSpread) * 1.15 * (1 + s.pulse / 100);
          drawArt(old, t, R, k, 1, 1, 1);
          ctx.save(); origin(k, 0, 0, k, cx * k, cy * k);
          ctx.beginPath(); ctx.arc(0, 0, Math.max(0.01, far * e), 0, Math.PI * 2); ctx.clip();
          drawArt(cover, t, R, k, 1, 1, 1); ctx.restore();
          var wave = far * e / RINGS[0][0] * k;
          ctx.save(); origin(wave, 0, 0, wave, cx * k, cy * k);
          ctx.globalAlpha = (1 - e) * 0.9; ctx.strokeStyle = '#fff'; ctx.lineWidth = Math.max(2, R * 0.02) * k / Math.max(wave, 0.001);
          ctx.stroke(paths[0]); ctx.restore();
        } else { drawArt(old, t, R, k, 1, 1, 1); drawArt(cover, t, R, k, e, 1, 1); }
        if (s.ringLine > 0 && s.fill !== 'lines') {
          if (s.fill === 'bands') for (i = s.ringCount - 1; i >= 1; i--) strokeRing(i, t, R, k, ball);
          if (s.shape !== 'vinyl') strokeRing(0, t, R, k, ball);
        }
        ctx.globalAlpha = 1;
      }

      if (flakes.length) {
        origin(k, 0, 0, k, 0, 0); ctx.fillStyle = '#fff';
        flakes.forEach(function (f) {
          var q = ((t + f.offset) / f.fall) % 1;
          ctx.globalAlpha = f.opacity; ctx.beginPath();
          ctx.arc(f.left * W + f.sway * Math.sin(q * Math.PI * 2), q * (H + 24) - 12, f.size / 2, 0, Math.PI * 2); ctx.fill();
        });
      }
    }

    function strokeRing(i, t, R, k, zoom) {
      var f = onRing(i, t, R, k) * zoom;
      ctx.scale(zoom, zoom);
      ctx.globalAlpha = s.ringLine * (0.5 + 0.5 * pulseAt(t, i, s));
      ctx.strokeStyle = s.ringColorCover ? accent() : s.ringColor; ctx.lineWidth = s.ringWidth / f;
      ctx.stroke(paths[i]);
    }

    function loop() {
      raf = 0;
      if (dead) return;
      if (canvas.isConnected) placed = true;
      else if (placed) { destroy(); return; }  // a flow threw away the overlay that this was in
      if (seen) {
        if (frame % 6 === 0 && text.clientWidth !== fitted) fitText();  // it was hidden until now
        paint();
      }
      raf = root.requestAnimationFrame(loop);
    }
    // Stand still where nobody looks, such as further down in a list.
    var io = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(function (l) { seen = l[l.length - 1].isIntersecting; });
    if (io) io.observe(canvas);
    // A font that arrives later has another width.
    var refit = function () { clearTimeout(fitTimer); fitTimer = setTimeout(function () { if (!dead) fitText(); }, 60); };
    if (document.fonts && document.fonts.addEventListener) document.fonts.addEventListener('loadingdone', refit);

    function destroy() {
      dead = true; root.cancelAnimationFrame(raf); clearTimeout(fitTimer); if (io) io.disconnect();
      if (document.fonts && document.fonts.removeEventListener) document.fonts.removeEventListener('loadingdone', refit);
      if (box.parentNode) box.parentNode.removeChild(box);
    }

    setDesign(design, view);
    raf = root.requestAnimationFrame(loop);
    return { update: update, setDesign: setDesign, destroy: destroy };
  }

  // The song in the values of a scene ({"source:field": value}), for the source and fields of a design.
  function songOf(design, values) {
    var out = {}, fields = (design && design.fields) || {};
    ['title', 'artist', 'artwork'].forEach(function (k) { out[k] = (values || {})[(design && design.source_id) + ':' + (fields[k] || k)]; });
    return out;
  }

  root.ClaraNowPlaying = { VERSION: VERSION, DEFAULTS: DEFAULTS, LIMITS: LIMITS, RINGS: RINGS, settings: settings, pulseAt: pulseAt, bounce: bounce, songOf: songOf, loadFonts: loadFonts, imageUrl: imageUrl, mount: mount };
})(typeof window !== 'undefined' ? window : globalThis);
