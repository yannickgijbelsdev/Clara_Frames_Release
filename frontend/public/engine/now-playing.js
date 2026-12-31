/*
 * Draws a "Now playing" design: the cover in a moving shape, with title and artist, and when the song leaves
 * the screen the presenter who is live: photo, name, show, and a bar that shows how far the show is. It can
 * also show the presenter who comes after, or page through the programme of a day or a week.
 * One file for both the editor (src/components/NowPlayingView.jsx) and the vMix page (OVERLAY_HTML in
 * backend/server.py), so they can't look different. After a change, raise VERSION here and in both of
 * those places: browsers and vMix keep an old copy otherwise (now-playing.test.js checks it).
 */
(function (root) {
  'use strict';
  var VERSION = '16';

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

  // Every line of text has these too. `free`: it has a place of its own instead of one in its block. x is the left
  // side, y the middle and w the width, in % of the design; for gTime, gShow and gWho in % of the box of a show.
  var LINE = { free: false, x: 50, y: 50, w: 40, align: '', opacity: 1, spacing: 0, italic: false, turn: 0, before: '', after: '' };
  var LINE_LIMITS = { size: [6, 600], x: [-50, 150], y: [-50, 150], w: [1, 150], opacity: [0, 1], spacing: [-0.2, 1], turn: [-180, 180] };
  // Texts, images and boxes that somebody added. `on`: 'always', 'main' (not during the intro), 'intro', 'song' or 'presenter'. x and y are the top left corner, for a text the left side and the middle.
  var EXTRA = { id: '', type: 'text', x: 10, y: 50, w: 30, h: 10, on: 'always', behind: false, hidden: false, opacity: 1, turn: 0, shadow: false,
    text: 'Text', size: 48, weight: 700, color: '#ffffff', accent: false, font: '', align: 'left', upper: false, italic: false, spacing: 0,
    src: '', fit: 'contain', round: 0, border: 0, borderColor: '#ffffff' };
  var EXTRA_LIMITS = { size: [6, 600], x: [-50, 150], y: [-50, 150], w: [0.5, 200], h: [0.2, 200], opacity: [0, 1], spacing: [-0.2, 1], turn: [-180, 180], round: [0, 1000], border: [0, 100] };

  var DEFAULTS = {
    extras: [],
    // First only a few words, such as 'Nu op GRK', and then the rest. introWhen: when it comes on screen ('start'), or also at every new song or presenter ('each').
    introOn: false, introSec: 2.5, introAnim: 'letters', introOut: 'zoom', introWhen: 'start', introShow: '', introHtml: '', introName: '', introBox: false, introBoxColor: '#1d5fa8', introBoxAccent: false, introRound: 30,
    intro: { show: true, text: 'Nu op GRK', color: '#ffffff', size: 150, weight: 800, font: '', upper: false, accent: false, x: 5, y: 50, w: 90, align: 'center', free: true },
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
    whenEmpty: 'hide',
    // What the design shows: only the 'song', 'both' (the song and then the presenter), only the 'presenter',
    // the presenter and the 'next' one, or the 'schedule' of a day or a week
    content: 'song', songSec: 20, noPresenter: 'song',
    // With 'presenter': one show as 'Name' or 'Name@1 10:00', whether it is on now or not. Empty: whoever is on now.
    ofShow: '',
    // Photo of the presenter. Rings, movement, effects and background are those of the song.
    showPhoto: true, photoShape: 'rings', photoSize: 50, photoX: 50, photoY: 50, photoZoom: 1, photoPop: true, photoBg: '#1d5fa8', fallbackPhoto: '',
    pTextX: 50, pTextY: 50, pTextW: 40, pAlign: 'left', pOrder: 'name',
    pLabel: { show: false, text: 'Live', color: '#ffffff', size: 28, weight: 600, font: '', upper: false, accent: true },
    pName: { show: true, color: '#ffffff', size: 72, weight: 800, font: '', upper: false, accent: false },
    pShow: { show: true, color: '#d5def0', size: 44, weight: 500, font: '', upper: false, accent: false },
    pTime: { show: false, color: '#d5def0', size: 40, weight: 500, font: '', upper: false, accent: false },
    // The next presenter, in the shape and movement of the first
    nShowPhoto: true, nPhotoBg: '#1d5fa8', nPhotoSize: 24, nPhotoX: 58, nPhotoY: 80, nTextX: 68, nTextY: 80, nTextW: 30, nAlign: 'left',
    // nSame: the photo looks like the first one. Otherwise it has these.
    nSame: true, nPhotoShape: 'rings', nPhotoZoom: 1, nPhotoPop: true, nRingCount: 3, nRingLine: 0.35, nRingWidth: 2, nRingColor: '#ffffff',
    nLabel: { show: true, text: 'Straks', color: '#ffffff', size: 28, weight: 600, font: '', upper: false, accent: true },
    nName: { show: true, color: '#ffffff', size: 52, weight: 800, font: '', upper: false, accent: false },
    nShow: { show: true, color: '#d5def0', size: 34, weight: 500, font: '', upper: false, accent: false },
    nTime: { show: true, color: '#d5def0', size: 30, weight: 500, font: '', upper: false, accent: false },
    // The programme. Background, effects and the rings behind it are those of the song.
    // gSpan: 'today', 'tomorrow', the 'week', or 'mixed': the next time of every show, whatever the day.
    // gShows: which shows, as 'Name' or 'Name@1 10:00' (only on Monday at ten). Without any, all shows are on it.
    gShows: [],
    gSpan: 'today', gLook: 'list', gRows: 5, gSec: 10, gPast: false, gX: 5, gY: 6, gW: 90, gH: 88, gGap: 14, gRings: false,
    gLabel: { show: true, text: 'Programma', color: '#ffffff', size: 32, weight: 600, font: '', upper: false, accent: true },
    gDay: { show: true, color: '#ffffff', size: 84, weight: 800, font: '', upper: false, accent: false },
    gDate: { show: true, color: '#d5def0', size: 40, weight: 500, font: '', upper: false, accent: false },
    gTime: { show: true, color: '#ffffff', size: 40, weight: 700, font: '', upper: false, accent: true },
    gShow: { show: true, color: '#ffffff', size: 48, weight: 700, font: '', upper: false, accent: false },
    gWho: { show: true, color: '#d5def0', size: 34, weight: 500, font: '', upper: false, accent: false },
    gPhoto: true, gPhotoBg: '#1d5fa8', gBox: '#ffffff', gBoxOpacity: 0.08, gRound: 22, gNow: true, gNowText: 'Nu live', gDots: true,
    gNowAccent: true, gNowColor: '#5fa8ff', gBadgeAccent: true, gBadgeBg: '#5fa8ff',
    gBadge: { show: true, color: '#0b1020', size: 24, weight: 700, font: '', upper: false, accent: false },
    gDotsFree: false, gDotsX: 50, gDotsY: 95, gDotsSize: 8, gDotsAccent: true, gDotsColor: '#ffffff',
    // gFree: what is in the box of a show has a place of its own, the same in every box. gFreeH is how high the box was then.
    gFree: false, gFreeH: 100, gPhotoX: 0, gPhotoY: 0, gPhotoW: 10, gPhotoH: 100,
    // The bar: how far the show is
    showBar: true, barX: 25, barY: 90, barW: 50, barH: 14, barAccent: true, barColor: '#ffffff', barTrack: '#ffffff', barTrackOpacity: 0.22, barRound: true,
    barMarker: 'dot', barDot: '#ffffff', barShine: true, barTimes: 'ends', barPlace: 'side',
    barTime: { show: true, color: '#ffffff', size: 34, weight: 600, font: '', upper: false, accent: false }
  };
  var LINES = ['label', 'title', 'artist'], SHOW_LINES = ['pLabel', 'pName', 'pShow', 'pTime'];
  var LIMITS = {
    coverSize: [5, 200], coverX: [-50, 150], coverY: [-50, 150], ringCount: [1, RINGS.length], ringSpread: [0.1, 3], ringLine: [0, 1],
    ringWidth: [0.5, 80], bandFade: [0, 1], twist: [0, 90], pulse: [0, 40], speed: [0.5, 60], delay: [0, 5], spin: [0, 120], glow: [0, 1],
    introSec: [0.8, 20], introRound: [0, 400],
    snow: [0, 200], transitionSec: [0.1, 6], bgOpacity: [0, 1], radius: [0, 2000], textX: [-50, 150], textY: [-50, 150], textW: [5, 150], gap: [0, 200],
    songSec: [3, 600], photoSize: [5, 200], photoX: [-50, 150], photoY: [-50, 150], photoZoom: [0.3, 3], pTextX: [-50, 150], pTextY: [-50, 150], pTextW: [5, 150],
    gRows: [1, 12], gSec: [3, 120], gX: [0, 95], gY: [0, 95], gW: [5, 100], gH: [5, 100], gGap: [0, 100], gBoxOpacity: [0, 1], gRound: [0, 200],
    nPhotoSize: [5, 200], nPhotoX: [-50, 150], nPhotoY: [-50, 150], nTextX: [-50, 150], nTextY: [-50, 150], nTextW: [5, 150],
    nPhotoZoom: [0.3, 3], nRingCount: [1, RINGS.length], nRingLine: [0, 1], nRingWidth: [0.5, 80],
    gDotsX: [-50, 150], gDotsY: [-50, 150], gDotsSize: [2, 60], gFreeH: [1, 8000], gPhotoX: [-50, 150], gPhotoY: [-50, 150], gPhotoW: [1, 200], gPhotoH: [1, 200],
    barX: [-50, 150], barY: [-50, 150], barW: [5, 150], barH: [2, 120], barTrackOpacity: [0, 1]
  };

  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

  // `given` over the defaults, with numbers that are numbers inside their limits.
  function filled(defaults, limits, given) {
    var out = Object.assign({}, defaults, given && typeof given === 'object' ? given : {});
    Object.keys(limits).forEach(function (k) { var n = parseFloat(out[k]); out[k] = clamp(isFinite(n) ? n : defaults[k], limits[k][0], limits[k][1]); });
    return out;
  }
  // A design is free-form JSON: fill in what is missing and keep numbers inside their limits.
  function settings(style) {
    var out = {}, given = style || {};
    Object.keys(DEFAULTS).forEach(function (k) {
      var d = DEFAULTS[k], v = given[k];
      if (k === 'extras') out[k] = (Array.isArray(v) ? v : []).filter(function (x) { return x && x.id; }).slice(0, 60).map(function (x) { return filled(EXTRA, EXTRA_LIMITS, x); });
      else if (k === 'gShows') out[k] = (Array.isArray(v) ? v : []).filter(function (x) { return x && typeof x === 'string'; }).slice(0, 300);
      else if (d && typeof d === 'object') out[k] = filled(Object.assign({}, LINE, d), LINE_LIMITS, v);
      else if (typeof d === 'number') { var n = parseFloat(v); out[k] = isFinite(n) ? n : d; if (LIMITS[k]) out[k] = clamp(out[k], LIMITS[k][0], LIMITS[k][1]); }
      else out[k] = typeof v === typeof d ? v : d;
    });
    // After the song always comes what is on, unless somebody chose to keep the song when nobody presents.
    if (out.content === 'both' && given.noPresenter === undefined) out.noPresenter = 'show';
    if (isOneShow(out)) out.noPresenter = 'show';
    out.ringCount = Math.round(out.ringCount); out.gRows = Math.round(out.gRows); out.nRingCount = Math.round(out.nRingCount);
    return out;
  }

  // A design of one show that somebody chose.
  function isOneShow(s) { return !!s && s.content === 'presenter' && !!s.ofShow; }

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

  function loadCover(url, done, patience) {
    var src = imageUrl(url);
    if (!src) { done(null); return; }
    var img = new Image(), finished = false;
    var end = function (ok, readable) {
      if (finished) return;
      finished = true; clearTimeout(late);
      done(ok ? { url: url, img: img, w: img.naturalWidth, h: img.naturalHeight, color: readable ? coverColor(img) : '' } : null);
    };
    var late = setTimeout(function () { end(false); }, patience || 5000);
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

  // The part of a photo with somebody on it. Clara sends an empty picture for a presenter without a photo.
  function subject(c) {
    var all = { x: 0, y: 0, w: c.w, h: c.h, solid: false };
    try {
      var n = 128, cv = document.createElement('canvas'); cv.width = cv.height = n;
      var x = cv.getContext('2d', { willReadFrequently: true }); x.drawImage(c.img, 0, 0, n, n);
      var d = x.getImageData(0, 0, n, n).data, l = n, t = n, r = -1, b = -1, count = 0;
      for (var i = 0; i < n * n; i++) {
        if (d[i * 4 + 3] <= 32) continue;
        var px = i % n, py = (i - px) / n;
        count += 1; l = Math.min(l, px); r = Math.max(r, px); t = Math.min(t, py); b = Math.max(b, py);
      }
      if (count < n * n * 0.05) return null;
      if (count > n * n * 0.97) { all.solid = true; return all; }  // a photo with its background, not a cutout
      return { x: l / n * c.w, y: t / n * c.h, w: (r - l + 1) / n * c.w, h: (b - t + 1) / n * c.h, solid: false };
    } catch (e) { return all; }  // the image host does not allow reading
  }

  // Everybody of a show in one picture, next to each other and equally tall. done(picture or null, all photos arrived)
  function loadPeople(urls, done) {
    var got = [], left = urls.length, complete = true;
    if (!left) { done(null, true); return; }
    urls.forEach(function (url, i) {
      loadCover(url, function (c) {
        if (!c) complete = false;
        var part = c && subject(c);
        if (part) got[i] = { c: c, part: part };
        left -= 1;
        if (left) return;
        got = got.filter(Boolean);
        // The logo of the station is no person: it fills the shape.
        if (got.length === 1 && /\/engine\/grk-logo\.png$/.test(urls[0])) { done({ img: got[0].c.img, w: got[0].c.w, h: got[0].c.h, solid: false, logo: true }, complete); return; }
        if (!got.length) { done(null, complete); return; }
        if (got.length === 1 && got[0].part.solid) { done({ img: got[0].c.img, w: got[0].c.w, h: got[0].c.h, solid: true }, complete); return; }
        var tall = 900, at = 0, wide = 0;
        got.forEach(function (g) { g.w = g.part.w / g.part.h * tall; g.x = at; wide = at + g.w; at += g.w * 0.58; });
        var cv = document.createElement('canvas'); cv.width = Math.ceil(wide); cv.height = tall;
        var x = cv.getContext('2d');
        // The one in the middle stands in front.
        got.slice().sort(function (a, b) { return Math.abs(b.x + b.w / 2 - wide / 2) - Math.abs(a.x + a.w / 2 - wide / 2); })
          .forEach(function (g) { x.drawImage(g.c.img, g.part.x, g.part.y, g.part.w, g.part.h, g.x, 0, g.w, tall); });
        done({ img: cv, w: cv.width, h: tall, solid: false }, complete);
      }, 15000);
    });
  }

  // How far a show is at time t (seconds), from 0 to 1.
  function progressAt(t, o) { return o && o.endAt > o.startAt ? clamp((t * 1000 - o.startAt) / (o.endAt - o.startAt), 0, 1) : 0; }
  // Seconds as 1:05:09 or 5:09.
  function span(sec) {
    sec = Math.max(0, Math.ceil(sec));
    var two = function (n) { return (n < 10 ? '0' : '') + n; }, h = Math.floor(sec / 3600), m = Math.floor(sec / 60) % 60;
    return (h ? h + ':' + two(m) : m) + ':' + two(sec % 60);
  }
  // The clock while the show runs, counted from its start, so the time zone of this computer does not matter.
  function clockAt(t, o) {
    var p = /^(\d+):(\d+)$/.exec(o.start || '');
    if (!p) return '';
    var min = (p[1] * 60 + +p[2] + Math.floor(Math.max(0, t * 1000 - o.startAt) / 60000)) % 1440, h = Math.floor(min / 60), m = min % 60;
    return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
  }

  // From when to when a show is, with the day when that is after the coming night.
  function timesOf(o, t) {
    if (!o || !o.start) return '';
    if (o.when !== undefined) return (o.when ? o.when + ' ' : '') + o.start + (o.end ? ' - ' + o.end : '');
    var p = o.start.split(':'), begin = p[0] * 60 + +p[1], away = o.startAt / 60000 - t / 60;
    return (begin >= 300 && away > begin ? DAYS[new Date(o.startAt + (720 - begin) * 60000).getUTCDay()] + ' ' : '') + o.start + (o.end ? ' - ' + o.end : '');
  }
  // Which show goes in the first place and which in the second. With nobody live, the next one gets the first place.
  function placesOf(o) {
    var real = function (x) { return x && (x.presenter || x.show) ? x : null; }, now = real(o), next = real(o && o.next);
    if (now) { now = Object.assign({}, now); delete now.next; }
    return now || !next ? [now, next] : [Object.assign({ later: true }, next), null];
  }

  var DAYS = ['Zondag', 'Maandag', 'Dinsdag', 'Woensdag', 'Donderdag', 'Vrijdag', 'Zaterdag'];
  var MONTHS = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];
  function dayAfter(day, n) { return new Date(Date.parse(day + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10); }
  // A day like 2026-12-28 in words: {name: 'Maandag', date: '28 december'}. Always the day itself, never "Vandaag" or "Morgen".
  function dayWords(day) {
    var d = new Date(day + 'T12:00:00Z');
    return { name: DAYS[d.getUTCDay()], date: d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()] };
  }
  // Hours without a programme: the music of the station, with nobody live. The server gives it this name.
  function isStation(o) { return !!o && !o.presenter && o.show === 'the feelgood station'; }
  function showName(x) { return String(x.show || x.presenter || '').trim(); }
  // One time of a show in the week, like 'Name@1 10:00' for Monday at ten.
  function slotOf(x) { return showName(x) + '@' + new Date((String(x.start_at || '').slice(0, 10) || x.day) + 'T12:00:00Z').getUTCDay() + ' ' + x.start; }
  // Whether the shows of several days go together, each with its own day.
  function isMixed(s) { return s.gSpan === 'mixed' && s.gLook !== 'week'; }
  /**
   * The pages of the programme at time t (seconds): [{days: [day], shows: [show]}]. `guide` is {today, shows} from the server.
   * What is over is left out, and when nothing is left today, tomorrow comes on. Of chosen shows the first day that has one.
   */
  function pagesOf(s, guide, t) {
    if (!guide || !guide.today || !guide.shows) return [];
    var mixed = isMixed(s), chosen = s.gShows, last = dayAfter(guide.today, 6);
    var left = guide.shows.filter(function (x) {
      return x.day >= guide.today && ((s.gPast && !mixed) || !(x.endAt <= t * 1000)) && (!chosen.length || chosen.indexOf(showName(x)) >= 0 || chosen.indexOf(slotOf(x)) >= 0);
    });
    var of = function (day) { return left.filter(function (x) { return x.day === day; }); }, days = [], out = [], i;
    if (mixed) {
      // Every show once, at its next time. Another presenter, a time that somebody chose, or the hour right after it counts apart.
      var seen = {}, ends = {};
      left = left.filter(function (x) {
        var name = '=' + showName(x), key = chosen.indexOf(slotOf(x)) >= 0 ? '@' + slotOf(x) + x.day : name + '|' + (x.presenter || '');
        if (x.day > last || (seen[key] && ends[name] !== x.startAt)) return false;
        seen[key] = true; ends[name] = x.endAt;
        return true;
      });
      for (i = 0; i < left.length; i += s.gRows) out.push({ days: [], shows: left.slice(i, i + s.gRows) });
      return out;
    }
    if (s.gSpan === 'week' || s.gSpan === 'mixed') for (i = 0; i < 7; i++) days.push(dayAfter(guide.today, i));
    else {
      var day = dayAfter(guide.today, s.gSpan === 'tomorrow' ? 1 : 0);
      for (i = 0; i < (chosen.length ? 6 : 1) && !of(day).length; i++) day = dayAfter(day, 1);
      days = [day];
    }
    if (s.gLook === 'week') return left.some(function (x) { return days.indexOf(x.day) >= 0; }) ? [{ days: days, shows: left.filter(function (x) { return days.indexOf(x.day) >= 0; }) }] : [];
    days.forEach(function (day) { var all = of(day); for (i = 0; i < all.length; i += s.gRows) out.push({ days: [day], shows: all.slice(i, i + s.gRows) }); });
    return out;
  }

  /**
   * The show that a design is about at time t (seconds): on now, or its next time with the day in `when` and `later`.
   * Null when it is not in the coming days. `guide` is the text from the server.
   */
  var readGuide = { text: '', data: null };
  function showOf(s, guide, t) {
    if (guide !== readGuide.text) {
      readGuide = { text: guide, data: null };
      try { readGuide.data = JSON.parse(guide || 'null'); } catch (e) { /* no programme */ }
    }
    var data = readGuide.data, all = ((data && data.shows) || []).filter(function (x) {
      return (showName(x) === s.ofShow || slotOf(x) === s.ofShow) && Date.parse(x.end_at) > t * 1000;
    }).sort(function (a, b) { return Date.parse(a.start_at) - Date.parse(b.start_at); });
    var x = all[0];
    if (!x) return null;
    var startAt = Date.parse(x.start_at), later = startAt > t * 1000, day = dayWords(x.day);
    var photos = x.photos && x.photos.length ? x.photos : !x.presenter && data.logo ? [data.logo] : [];
    return { presenter: x.presenter || '', show: x.show || '', photos: photos, start: x.start || '', end: x.end || '', startAt: startAt, endAt: Date.parse(x.end_at),
      later: later, when: !later ? '' : x.day > dayAfter(data.today, 6) ? day.name + ' ' + day.date : day.name };
  }

  // A text with {show}, {presenter} and so on filled in. It is empty when it only has words that are not known now.
  function fillIn(text, words) {
    var asked = 0, known = 0;
    var out = String(text == null ? '' : text).replace(/\{([a-z ]+)\}/gi, function (all, k) {
      k = k.toLowerCase().trim();
      if (!Object.prototype.hasOwnProperty.call(words, k)) return all;
      asked += 1; if (words[k]) known += 1;
      return words[k] || '';
    });
    return asked && !known ? '' : out;
  }
  // A darker shade of a colour like #5fa8ff or rgb(95,168,255), for light letters on it.
  function deeper(color) {
    var m = /^#([0-9a-f]{6})$/i.exec(color), v = m ? [0, 2, 4].map(function (i) { return parseInt(m[1].substr(i, 2), 16); }) : (String(color).match(/\d+/g) || [29, 95, 168]).slice(0, 3);
    var mid = (+v[0] + +v[1] + +v[2]) / 5;  // darker, and just as lively
    return 'rgb(' + v.map(function (c) { return Math.round(clamp(mid + (c * 0.6 - mid) * 1.5, 0, 255)); }).join(',') + ')';
  }
  function escaped(text) { return String(text).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  /**
   * The page of an intro in HTML. {text}, {letters} and the words of a song or show are filled in as plain text, never as HTML.
   * `look` are the CSS variables that it can use.
   */
  function introPage(html, text, words, look) {
    var all = { text: escaped(text), letters: Array.from(text).map(function (c, i) { return '<span style="--i:' + i + '">' + escaped(c) + '</span>'; }).join('') };
    Object.keys(words).forEach(function (k) { all[k] = escaped(words[k]); });
    var body = String(html).replace(/\{([a-z ]+)\}/g, function (m, k) { return Object.prototype.hasOwnProperty.call(all, k) ? all[k] : m; });
    return '<!DOCTYPE html><meta charset="utf-8"><link rel="stylesheet" href="' + FONTS.replace(/&/g, '&amp;') + '"><style>:root{' + Object.keys(look).map(function (k) { return '--' + k + ':' + String(look[k]).replace(/[<>{};]/g, ''); }).join(';') +
      '}html,body{margin:0;height:100%;overflow:hidden;background:transparent;color:var(--color);font-family:var(--font);font-weight:var(--weight)}</style>' + body;
  }
  function around(l, text) { return text ? (l.before || '') + text + (l.after || '') : ''; }
  // Whether the times stand above the name of the show, because the list is too narrow to have them beside it.
  function isNarrow(s, W) { return W * s.gW / 100 < ((s.gShow.show ? s.gShow.size : 0) + (s.gTime.show ? s.gTime.size : 0)) * 1.18 * 11; }

  /**
   * What has to be on screen: 'song', 'presenter' or 'none'. `state` is {hasSong, songFor: seconds that this song is on,
   * onAir, now}. A show without a presenter counts only when the design says so.
   */
  function phaseOf(s, state) {
    if (s.content === 'song') return 'song';
    if (s.content === 'schedule') return state.pages ? 'schedule' : 'none';
    var alone = s.content === 'presenter' || s.content === 'next';
    var o = state.onAir, live = !!(o && (o.presenter || ((s.content === 'next' || s.noPresenter === 'show') && o.show)) && !(o.endAt && state.now * 1000 > o.endAt + 30000));
    if (alone) return live ? 'presenter' : 'none';
    return live && !(state.hasSong && state.songFor < s.songSec) ? 'presenter' : 'song';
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
   * update({title, artist, artwork, onAir}) shows a song and who is live, setDesign(design) restyles it, destroy() cleans up.
   * hold('song' | 'presenter' | null) keeps one of the two on screen, for a preview.
   * `view` {x, y, w, h}, in pixels of the design: draw only that part, for a design that runs over several screens.
   */
  function mount(host, design, view) {
    var snowing = null, snowLeft = 0, snowAt = 0;  // null: not told yet whether it may snow in this project
    var W, H, V, s, flakes, paths = null, shapes = {}, CX = 0, CY = 0;
    var song = null, cover = null, oldCover = null, blurs = {}, asked = 0, first = true, settled = false, songAt = -1e9;
    var onAir = null, wanted = '', people = null, peopleKey = '', peopleAsked = 0, retryAt = 0, barAt = -1e9;
    var waiting = false;  // behind the intro of a flow: the time of the pages does not run yet
    var introAt = 0, introing = false, introHeld = false;  // the words before the rest, and those words kept still for the editor
    // What is in the ring now and before the change: {kind: 'song' | 'presenter', pic}
    var phase = 'song', held = null, art = { kind: 'song', pic: null }, old = null, changedAt = -1e9;
    var after = null, latest = null;  // the next presenter: a design of its own on top of this one
    var raf = 0, frame = 0, seen = true, dead = false, fitTimer = 0, placed = false, shown = false;

    var box = document.createElement('div');
    box.style.cssText = 'position:absolute;inset:0;overflow:hidden;transition:opacity .6s;opacity:0';
    if (!view) box.setAttribute('data-np-shown', '');  // 'yes' as soon as there is something to see
    var canvas = document.createElement('canvas');
    canvas.style.cssText = 'position:absolute';
    // Only for a design with something between the background and the cover: the background gets a canvas of its own then.
    var under = document.createElement('canvas'), uctx = null;
    under.style.cssText = 'position:absolute;display:none';
    // `el` has the lines that stand together, `loose` those with a place of their own.
    function textBlock(keys) {
      var g = { el: document.createElement('div'), loose: document.createElement('div'), keys: keys, nodes: {}, fitted: 0 };
      g.el.style.cssText = 'position:absolute;display:flex;flex-direction:column;transform:translateY(-50%);transition:opacity .45s';
      g.loose.style.cssText = 'position:absolute;inset:0;transition:opacity .45s';
      keys.forEach(function (k) {
        var hold = document.createElement('div'), row = document.createElement('div'), span = document.createElement('span');
        row.style.cssText = 'overflow:hidden;max-width:100%;width:100%;line-height:1.16;padding:0 0 .06em';
        hold.setAttribute('data-part', k);
        hold.appendChild(row); row.appendChild(span); g.nodes[k] = { hold: hold, row: row, span: span, scroll: null };
      });
      return g;
    }
    var songText = textBlock(LINES), showText = textBlock(SHOW_LINES), bar = makeBar(), guide = makeGuide(), extras = makeExtras(), intro = makeIntro();
    var mid = document.createElement('div');  // the next presenter is drawn in here
    mid.style.cssText = 'position:absolute;inset:0;transition:opacity .45s';
    loadFonts();
    [under, extras.back, canvas, songText.el, songText.loose, showText.el, showText.loose, bar.el, guide.el, mid, intro.el, extras.front].forEach(function (n) { box.appendChild(n); });
    host.appendChild(box);
    var ctx = canvas.getContext('2d'), k = 1;
    // Everything below counts from the corner of the design, also when the canvas is only a part of it.
    function origin(a, b, c, d, e, f) { ctx.setTransform(a, b, c, d, e - V.x * k, f - V.y * k); }

    function accent() { return (phase !== 'presenter' && s.accentCover && cover && cover.color) || s.accent; }
    function fontOf(l) { return l.font || "'Outfit','Plus Jakarta Sans',Arial,sans-serif"; }

    function setDesign(d, part) {
      design = d || {};
      W = clamp(parseInt(design.width, 10) || 1920, 16, 7680); H = clamp(parseInt(design.height, 10) || 1080, 16, 7680);
      V = part || { x: 0, y: 0, w: W, h: H };
      [canvas, under].forEach(function (c) { c.style.left = V.x + 'px'; c.style.top = V.y + 'px'; c.style.width = V.w + 'px'; c.style.height = V.h + 'px'; });
      frame = 0;
      var fallback = s && s.fallbackPhoto;
      s = settings(design.style);
      flakes = makeFlakes(Math.round(s.snow));
      blurs = {};
      box.style.borderRadius = s.radius + 'px';
      songText.order = s.order === 'artist' ? ['label', 'artist', 'title'] : LINES;
      showText.order = s.pOrder === 'show' ? ['pLabel', 'pShow', 'pName', 'pTime'] : SHOW_LINES;
      [[songText, s.showText, s.textX, s.textY, s.textW], [showText, true, s.pTextX, s.pTextY, s.pTextW]].forEach(function (g) {
        var el = g[0].el;
        el.style.display = g[1] ? 'flex' : 'none';
        el.style.left = g[2] + '%'; el.style.top = g[3] + '%'; el.style.width = g[4] + '%'; el.style.gap = s.gap + 'px';
        g[0].loose.style.display = g[1] ? 'block' : 'none';
        g[0].order.forEach(function (k) {
          var hold = g[0].nodes[k].hold, l = s[k];
          hold.style.cssText = l.free ? 'position:absolute;left:' + l.x + '%;top:' + l.y + '%;width:' + l.w + '%;transform:translateY(-50%) rotate(' + l.turn + 'deg)' : 'width:100%' + (l.turn ? ';transform:rotate(' + l.turn + 'deg)' : '');
          hold.style.opacity = l.opacity;
          (l.free ? g[0].loose : el).appendChild(hold);
        });
      });
      styleText(); writeText();
      if (song && !cover) showSong(song, true);  // a new fallback image
      if (fallback !== undefined && fallback !== s.fallbackPhoto && onAir) { wanted = ''; setOnAir(onAir); }
      if (s.content === 'next') {
        var child = nextDesign();
        if (after) after.setDesign(child, part || child.view); else after = mount(mid, child, part || child.view);
        after.hold(held);
      } else if (after) { after.destroy(); after = null; }
      extras.style(); intro.style();
      if (latest) setPlaces(latest);
      decide(); show();
      paint();
    }

    // The next presenter gets the shape and movement of this design, with a place and text of its own.
    function nextDesign() {
      var style = Object.assign({}, design.style, {
        content: 'presenter', noPresenter: 'show', background: 'none', snow: 0, radius: 0, showBar: false, extras: [], introOn: false, ringCount: Math.min(s.ringCount, 3),
        showPhoto: s.nShowPhoto, photoBg: s.nPhotoBg, photoSize: s.nPhotoSize, photoX: s.nPhotoX, photoY: s.nPhotoY, pTextX: s.nTextX, pTextY: s.nTextY, pTextW: s.nTextW, pAlign: s.nAlign,
        pLabel: s.nLabel, pName: s.nName, pShow: s.nShow, pTime: s.nTime
      });
      if (!s.nSame) Object.assign(style, { photoShape: s.nPhotoShape, photoZoom: s.nPhotoZoom, photoPop: s.nPhotoPop, ringCount: s.nRingCount, ringLine: s.nRingLine, ringWidth: s.nRingWidth, ringColor: s.nRingColor, ringColorCover: false });
      // Only the part around the photo is drawn: a second picture of the whole design would be slow without a graphics card.
      var far = Math.max(ringRatio(style.ringCount - 1, s.ringSpread) * (1 + s.pulse / 100), 1.4 * (style.photoZoom || s.photoZoom), s.glow ? 2.1 : 0) * 1.08;
      var r = s.nShowPhoto ? H * s.nPhotoSize / 200 * far : 0, x = W * s.nPhotoX / 100, y = H * s.nPhotoY / 100;
      var l = clamp(Math.floor(x - r), 0, W - 16), t = clamp(Math.floor(y - r), 0, H - 16);
      return { width: W, height: H, style: style, view: { x: l, y: t, w: clamp(Math.ceil(x + r) - l, 16, W - l), h: clamp(Math.ceil(y + r) - t, 16, H - t) } };
    }

    function setPlaces(o) {
      latest = o || {};
      guide.update(s.content === 'schedule' && o ? o.guide : null);
      var places = s.content === 'schedule' ? [null, null] : s.content === 'next' ? placesOf(o) : [o, null];
      if (after) after.update({ onAir: places[1] });
      setOnAir(places[0]);
      extras.tick();
    }
    // The times of a show that is yet to come always show, or nobody knows when it is.
    // The line above a chosen show that is not on yet has a switch of its own.
    function lineOn(k) { if (k === 'pLabel' && isOneShow(s) && onAir && onAir.later) return s.nLabel.show; return s[k].show || (k === 'pTime' && !!(onAir && onAir.later)); }

    function styleText() {
      [songText, showText].forEach(function (g) {
        g.keys.forEach(function (k) {
          var l = s[k], row = g.nodes[k].row.style;
          row.display = lineOn(k) ? 'block' : 'none'; g.nodes[k].hold.style.display = row.display;
          row.letterSpacing = l.spacing + 'em'; row.fontStyle = l.italic ? 'italic' : 'normal';
          row.color = l.accent ? accent() : l.color;
          row.fontWeight = l.weight; row.fontFamily = fontOf(l);
          row.textTransform = l.upper ? 'uppercase' : 'none';
          row.textAlign = l.align || (g === showText ? s.pAlign : s.align);
          row.textShadow = s.textShadow ? '0 2px 14px rgba(0,0,0,.55)' : 'none';
          row.overflow = s.textShadow && s.longText !== 'scroll' ? 'visible' : 'hidden';
        });
      });
      bar.style(); guide.style(); extras.color(); intro.style();
    }

    function writeText() {
      var write = function (g, k, text) { g.nodes[k].span.textContent = around(s[k], text || ''); };
      write(songText, 'label', s.label.text); write(songText, 'title', song && song.title); write(songText, 'artist', song && song.artist);
      // Nobody is live while the station plays its music.
      write(showText, 'pLabel', onAir && onAir.later ? s.nLabel.text : isStation(onAir) ? s.pLabel.text.replace(/^nu live$/i, 'Nu') : s.pLabel.text);
      write(showText, 'pTime', timesOf(onAir, now()));
      write(showText, 'pName', onAir && (onAir.presenter || onAir.show));
      write(showText, 'pShow', onAir && onAir.presenter && onAir.show);
      extras.tick();
      fitText();
    }

    // Long titles become smaller, scroll or wrap, so they never run out of the design.
    function fitText() { fitBlock(songText); fitBlock(showText); }
    function fitBlock(g) {
      g.fitted = g.el.clientWidth;
      g.keys.forEach(function (k) {
        var n = g.nodes[k], span = n.span, l = s[k];
        if (n.scroll) { n.scroll.cancel(); n.scroll = null; }
        n.row.style.fontSize = l.size + 'px';
        n.row.style.textAlign = l.align || (g === showText ? s.pAlign : s.align);
        span.style.cssText = 'display:inline-block;white-space:' + (s.longText === 'wrap' ? 'normal;overflow-wrap:anywhere;max-width:100%' : 'nowrap');
        if (!lineOn(k) || s.longText === 'wrap') return;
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

    function animateText(g, all) {
      if (s.textAnim === 'none') return;
      var from = { 'slide-up': 'translateY(60%)', 'slide-left': 'translateX(8%)', zoom: 'scale(.86)' }[s.textAnim] || 'none', at = 0;
      g.order.forEach(function (k) {
        if (k === g.keys[0] && !all) return;  // the label does not change with the song
        if (!lineOn(k)) return;
        var frames = s.textAnim === 'wipe'
          ? [{ clipPath: 'inset(-20% 100% -20% 0)' }, { clipPath: 'inset(-20% -5% -20% 0)' }]
          : [{ opacity: 0, transform: from }, { opacity: 1, transform: 'none' }];
        g.nodes[k].row.animate(frames, { duration: 700, delay: at, easing: 'cubic-bezier(.2,.7,.2,1)', fill: 'backwards' });
        at += 110;
      });
    }

    // The bar of the show: a track, the part that is over, and a marker at this moment, with the times beside or below it.
    function makeBar() {
      var div = function (css, into) { var n = document.createElement('div'); n.style.cssText = css; if (into) into.appendChild(n); return n; };
      var el = div('position:absolute;display:flex;align-items:center;transform:translateY(-50%);transition:opacity .45s;opacity:0;font-variant-numeric:tabular-nums;line-height:1.1;white-space:nowrap');
      var from = div(''), track = div('position:relative;flex:1 1 auto;min-width:0'), to = div('');
      var back = div('position:absolute;inset:0', track), fill = div('position:absolute;left:0;top:0;bottom:0;width:0;overflow:hidden', track);
      var shine = div('position:absolute;top:0;bottom:0;width:40%;left:0;background:linear-gradient(90deg,transparent,rgba(255,255,255,.75),transparent)', fill);
      var mark = div('position:absolute;top:50%;left:0', track), wave = div('position:absolute', mark), dot = div('position:absolute', mark), bubble = div('position:absolute;transform:translateX(-50%)', mark);
      var row = div('display:flex;justify-content:space-between;width:100%'), last = -1, texts = {};
      if (shine.animate) shine.animate([{ transform: 'translateX(-110%)' }, { transform: 'translateX(260%)', offset: 0.6 }, { transform: 'translateX(260%)' }], { duration: 3600, iterations: Infinity, easing: 'ease-in-out' });
      if (wave.animate) wave.animate([{ transform: 'scale(1)', opacity: 0.55 }, { transform: 'scale(2.3)', opacity: 0, offset: 0.7 }, { transform: 'scale(2.3)', opacity: 0 }], { duration: 2400, iterations: Infinity, easing: 'ease-out' });
      function write(name, node, text) { if (texts[name] !== text) { texts[name] = text; node.textContent = text; } }
      return {
        el: el,
        style: function () {
          var h = s.barH, round = s.barRound ? h / 2 + 'px' : 0, color = s.barAccent ? s.accent : s.barColor, t = s.barTime, below = s.barPlace === 'below', size = s.barMarker === 'line' ? h * 2.2 : h * 1.9;
          el.style.display = s.showBar ? 'flex' : 'none';
          el.style.left = s.barX + '%'; el.style.top = s.barY + '%'; el.style.width = s.barW + '%';
          el.style.flexDirection = below ? 'column' : 'row'; el.style.gap = t.size * 0.45 + (below || s.barMarker === 'none' ? 0 : size * 0.6) + 'px';
          el.style.color = t.accent ? s.accent : t.color; el.style.fontSize = t.size + 'px'; el.style.fontWeight = t.weight; el.style.fontFamily = fontOf(t); el.style.letterSpacing = t.spacing + 'em'; el.style.fontStyle = t.italic ? 'italic' : 'normal';
          el.style.textShadow = s.textShadow ? '0 2px 14px rgba(0,0,0,.55)' : 'none';
          el.textContent = '';
          if (below) { row.appendChild(from); row.appendChild(to); el.appendChild(track); el.appendChild(row); } else { el.appendChild(from); el.appendChild(track); el.appendChild(to); }
          track.style.height = h + 'px'; track.style.flex = below ? '0 0 auto' : '1 1 auto'; track.style.width = below ? '100%' : 'auto';
          back.style.background = s.barTrack; back.style.opacity = s.barTrackOpacity; back.style.borderRadius = fill.style.borderRadius = round;
          fill.style.background = color; shine.style.display = s.barShine ? 'block' : 'none';
          dot.style.display = wave.style.display = s.barMarker === 'none' ? 'none' : 'block';
          var line = s.barMarker === 'line', dw = line ? Math.max(3, h * 0.4) : size;
          [dot, wave].forEach(function (n) { n.style.width = dw + 'px'; n.style.height = size + 'px'; n.style.left = -dw / 2 + 'px'; n.style.top = -size / 2 + 'px'; n.style.borderRadius = line ? dw / 2 + 'px' : '50%'; n.style.background = color; });
          if (line) wave.style.display = 'none';
          dot.style.background = s.barDot; dot.style.boxShadow = line ? 'none' : '0 0 0 ' + h * 0.28 + 'px ' + color + ',0 2px ' + h * 0.8 + 'px rgba(0,0,0,.35)';
          bubble.style.bottom = Math.max(size, h) * 0.5 + t.size * 0.35 + 'px';
          from.style.display = s.barTimes === 'ends' || s.barTimes === 'now' ? 'block' : 'none';
          to.style.display = s.barTimes === 'none' ? 'none' : 'block';
          row.style.justifyContent = s.barTimes === 'left' ? 'flex-end' : 'space-between'; row.style.display = s.barTimes === 'none' ? 'none' : 'flex';
          bubble.style.display = s.barTimes === 'now' ? 'block' : 'none';
          last = -1;
        },
        tick: function (t) {
          if (!onAir || !s.showBar) return;
          // It runs up to this moment when it comes on, and then moves along with the show.
          var p = progressAt(t, onAir) * (1 - Math.pow(1 - clamp((t - barAt - 0.25) / 1.5, 0, 1), 3));
          if (Math.abs(p - last) > 0.00005) { last = p; fill.style.width = mark.style.left = (p * 100).toFixed(3) + '%'; }
          write('from', from, onAir.start || '');
          write('to', to, s.barTimes === 'left' ? span(onAir.endAt / 1000 - t) : onAir.end || '');
          if (s.barTimes === 'now') write('now', bubble, clockAt(t, onAir));
        }
      };
    }

    // What is known now, for the words between { } in the texts that somebody added.
    function words() {
      var t = now(), o = latest || {}, live = o, next = o.next || {}, clock = '';
      if (s.content === 'schedule') { o = guide.around(t); live = o.now || {}; next = o.next || {}; }
      try { clock = new Date(t * 1000).toLocaleTimeString('nl-BE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Brussels' }); } catch (e) { /* an old browser */ }
      return { title: (song && song.title) || '', artist: (song && song.artist) || '', presenter: live.presenter || '', show: live.show || '', start: live.start || '', end: live.end || '',
        'next presenter': next.presenter || '', 'next show': next.show || '', 'next start': next.start || '', 'next end': next.end || '', clock: clock };
    }
    function visible(x) { return x.on === 'always' || (introing ? x.on === 'intro' : x.on === 'main' || x.on === phase); }

    // The words that come before the rest.
    function makeIntro() {
      var el = document.createElement('div'), hold = document.createElement('div'), pill = document.createElement('div'), letterBox = document.createElement('div'), text = null, key = '', page = null, pageKey = '', late = 0;
      el.style.cssText = 'position:absolute;inset:0;pointer-events:none;display:none';
      hold.appendChild(pill); pill.appendChild(letterBox); el.appendChild(hold); hold.setAttribute('data-part', 'intro');
      function said() { return fillIn((phase === 'presenter' && s.content === 'both' && s.introShow) || s.intro.text || '', words()); }
      function isHtml() { return s.introAnim === 'html' && !!s.introHtml; }
      // An intro in HTML runs in a frame that can reach nothing of the page around it.
      function open(still) {
        var l = s.intro, t = said(), size = Math.min(l.size, H * 0.5, W * 0.88 / Math.max(1, Array.from(t).length * (l.upper ? 0.7 : 0.58)));
        var src = introPage(s.introHtml, l.upper ? t.toUpperCase() : t, words(), { w: W + 'px', h: H + 'px', ratio: Math.max(1, W / H).toFixed(2), size: size.toFixed(1) + 'px', accent: accent(), deep: deeper(accent()), color: l.accent ? accent() : l.color, font: fontOf(l).replace(/"/g, "'"), weight: l.weight, sec: (still ? 9999 : s.introSec) + 's' });
        if (page && src === pageKey) return;
        shut();
        pageKey = src; page = document.createElement('iframe');
        page.setAttribute('sandbox', 'allow-scripts'); page.setAttribute('scrolling', 'no'); page.setAttribute('title', 'Intro');
        page.style.cssText = 'position:absolute;left:0;top:0;border:0;background:transparent;pointer-events:none;width:' + W + 'px;height:' + H + 'px';
        page.srcdoc = src; el.appendChild(page);
      }
      function shut() { clearTimeout(late); if (page) page.remove(); page = null; pageKey = ''; }
      function write() {
        var next = said(), l = s.intro, now = next + '|' + JSON.stringify(l) + W;
        if (now === key) return;
        key = now; text = next; letterBox.textContent = '';
        // Words stay whole, and every letter can move by itself.
        text.split(' ').forEach(function (word, i) {
          if (i) letterBox.appendChild(document.createTextNode(' '));
          var w = document.createElement('span'); w.style.cssText = 'display:inline-block;white-space:nowrap'; letterBox.appendChild(w);
          Array.from(word).forEach(function (c) { var n = document.createElement('span'); n.style.display = 'inline-block'; n.textContent = c; w.appendChild(n); });
        });
      }
      function letters() { return letterBox.querySelectorAll('span > span'); }
      return {
        el: el,
        // An intro in HTML can say that it is done: parent.postMessage('clara-intro-done', '*')
        isFrom: function (source) { return !!page && page.contentWindow === source; },
        style: function () {
          hold.style.display = isHtml() ? 'none' : 'block';
          if (isHtml()) { if (introHeld && introing) open(true); return; }
          shut();
          var l = s.intro, c = pill.style, size = Math.min(l.size, H * 0.7);
          hold.style.cssText = 'position:absolute;left:' + l.x + '%;top:' + l.y + '%;width:' + l.w + '%;transform:translateY(-50%) rotate(' + l.turn + 'deg);opacity:' + l.opacity + ';text-align:' + (l.align || 'center');
          c.cssText = 'display:inline-block;max-width:100%;box-sizing:border-box;line-height:1.16;white-space:nowrap';
          if (s.introBox) { c.background = s.introBoxAccent ? accent() : s.introBoxColor; c.borderRadius = s.introRound + 'px'; c.padding = '.18em .5em'; }
          c.color = l.accent ? accent() : l.color; c.fontWeight = l.weight; c.fontFamily = fontOf(l); c.fontStyle = l.italic ? 'italic' : 'normal';
          c.letterSpacing = l.spacing + 'em'; c.textTransform = l.upper ? 'uppercase' : 'none'; c.fontSize = size + 'px';
          if (s.textShadow) c.textShadow = '0 2px 14px rgba(0,0,0,.55)';
          write();
          letterBox.style.display = 'inline-block';
          var room = hold.clientWidth, wide = letterBox.offsetWidth + (s.introBox ? size : 0);
          if (room && wide > room) c.fontSize = Math.max(8, size * room / wide * 0.99) + 'px';
        },
        // `wait`: how long, in ms, what was on screen needs to leave.
        come: function (wait, still) {
          el.style.display = 'block'; el.style.opacity = 1; this.style();
          if (isHtml()) { shut(); late = setTimeout(function () { if (introing && !dead) open(still); }, wait); return; }
          if (still || !el.animate) return;
          var easing = 'cubic-bezier(.2,.7,.2,1)', a = s.introAnim, go = function (n, frames, ms, late, e) { n.animate(frames, { duration: ms, delay: wait + (late || 0), easing: e || easing, fill: 'backwards' }); };
          if (a === 'letters') {
            [].forEach.call(letters(), function (n, i, all) { go(n, [{ opacity: 0, transform: 'translateY(70%) scale(.4)' }, { opacity: 1, transform: 'translateY(-12%) scale(1.12)', offset: 0.6 }, { opacity: 1, transform: 'none' }], 520, i * Math.min(55, 600 / all.length)); });
            if (s.introBox) go(pill, [{ opacity: 0, transform: 'scale(.6)' }, { opacity: 1, transform: 'none' }], 400);
          } else if (a === 'type') {
            [].forEach.call(letters(), function (n, i, all) { go(n, [{ opacity: 0 }, { opacity: 1 }], 1, i * Math.min(90, 900 / all.length)); });
            if (s.introBox) go(pill, [{ opacity: 0 }, { opacity: 1 }], 200);
          } else if (a === 'zoom') go(pill, [{ opacity: 0, transform: 'scale(2.4)' }, { opacity: 1, transform: 'scale(.95)', offset: 0.7 }, { opacity: 1, transform: 'none' }], 700);
          else if (a === 'slide-up') go(pill, [{ opacity: 0, transform: 'translateY(80%)' }, { opacity: 1, transform: 'none' }], 700);
          else if (a === 'slide-left') go(pill, [{ opacity: 0, transform: 'translateX(30%)' }, { opacity: 1, transform: 'none' }], 700);
          else if (a === 'wipe') go(pill, [{ clipPath: 'inset(-20% 100% -20% 0)' }, { clipPath: 'inset(-20% -5% -20% 0)' }], 800);
          else if (a === 'fade') go(pill, [{ opacity: 0 }, { opacity: 1 }], 700);
          else go(pill, [{ opacity: 0 }, { opacity: 1 }], 1);
        },
        leave: function (quick) {
          if (el.style.display === 'none') return;
          if (page) { shut(); el.style.display = 'none'; return; }
          if (quick || !el.animate || s.introOut === 'none') { el.style.display = 'none'; return; }
          var to = { zoom: 'scale(1.7)', shrink: 'scale(.2)', 'slide-up': 'translateY(-90%)', 'slide-left': 'translateX(-30%)' }[s.introOut] || 'none';
          var a = pill.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: to }], { duration: 420, easing: 'cubic-bezier(.5,0,.8,.4)', fill: 'forwards' });
          a.onfinish = function () { a.cancel(); if (!introing) el.style.display = 'none'; };
        }
      };
    }
    // Every time, or only when the design comes on screen? Not while the editor keeps one of the two still.
    function introEach() { return s.introOn && s.introWhen === 'each' && shown && !held && !introHeld && !introing; }
    var LEAVE = 450;  // ms that it takes to leave the screen
    function startIntro(still) {
      var leaves = shown && !still && art.kind !== 'none';
      introing = true; introAt = now() + (leaves ? LEAVE / 1000 : 0);
      old = leaves ? art : null; art = { kind: 'none', pic: null }; changedAt = leaves ? now() : -1e9;
      intro.come(leaves ? LEAVE : 0, still);
    }
    function endIntro(quick) {
      if (!introing) return;
      introing = false; intro.leave(quick);
      setArt(phase); old = null;
      if (!quick) {
        var t = now(); old = { kind: 'none', pic: null }; changedAt = t;
        if (phase === 'song') songAt = t;
        if (phase === 'presenter') { barAt = t; animateText(showText, true); if (after) after.enter(); }
        if (phase === 'song') animateText(songText, true);
        if (phase === 'schedule') guide.start();
        first = false;
      }
      show();
    }

    function makeExtras() {
      var layer = function () { var n = document.createElement('div'); n.style.cssText = 'position:absolute;inset:0;pointer-events:none'; return n; };
      var back = layer(), front = layer(), nodes = [];
      return {
        back: back, front: front,
        style: function () {
          back.textContent = front.textContent = ''; nodes = [];
          under.style.display = 'none';
          s.extras.forEach(function (x) {
            if (x.hidden) return;
            var n = document.createElement('div'), c = n.style, text = x.type === 'text';
            c.cssText = 'position:absolute;box-sizing:border-box;transition:opacity .45s;left:' + x.x + '%;top:' + x.y + '%;width:' + x.w + '%;' + (text ? '' : 'height:' + x.h + '%;') + 'transform:' + (text ? 'translateY(-50%) ' : '') + 'rotate(' + x.turn + 'deg)';
            n.setAttribute('data-part', 'x:' + x.id);
            if (text) {
              c.fontSize = x.size + 'px'; c.fontWeight = x.weight; c.fontFamily = fontOf(x); c.fontStyle = x.italic ? 'italic' : 'normal'; c.letterSpacing = x.spacing + 'em';
              c.textAlign = x.align; c.textTransform = x.upper ? 'uppercase' : 'none'; c.lineHeight = 1.16; c.whiteSpace = 'pre-wrap'; c.overflowWrap = 'anywhere';
              if (x.shadow) c.textShadow = '0 2px 14px rgba(0,0,0,.55)';
            } else {
              c.borderRadius = x.round + 'px'; c.overflow = 'hidden';
              if (x.border) c.border = x.border + 'px solid ' + x.borderColor;
              if (x.shadow) c.boxShadow = '0 12px 48px rgba(0,0,0,.45)';
            }
            if (x.type === 'image' && imageUrl(x.src)) {
              var img = document.createElement('img');
              img.alt = ''; img.src = imageUrl(x.src); img.style.cssText = 'display:block;width:100%;height:100%;max-width:none;object-fit:' + (x.fit === 'cover' ? 'cover' : 'contain');
              n.appendChild(img);
            }
            if (x.behind) under.style.display = 'block';
            (x.behind ? back : front).appendChild(n);
            nodes.push({ el: n, x: x, last: null });
          });
          if (under.style.display === 'block' && !uctx) uctx = under.getContext('2d');
          this.color(); this.tick();
        },
        color: function () {
          nodes.forEach(function (n) { var color = n.x.accent ? accent() : n.x.color; if (n.x.type === 'text') n.el.style.color = color; else if (n.x.type === 'box') n.el.style.background = color; });
        },
        tick: function () {
          if (!nodes.length) return;
          var w = null;
          nodes.forEach(function (n) {
            n.el.style.opacity = visible(n.x) || phase === 'none' ? n.x.opacity : 0;
            if (n.x.type !== 'text') return;
            w = w || words();
            var text = fillIn(n.x.text, w);
            if (text !== n.last) { n.last = text; n.el.textContent = text; }
          });
        }
      };
    }

    // The programme: a page for every day, or more when a day has many shows.
    function makeGuide() {
      var div = function (css, into) { var n = document.createElement('div'); n.style.cssText = css; if (into) into.appendChild(n); return n; };
      var el = div('position:absolute;transition:opacity .45s;opacity:0;font-variant-numeric:tabular-nums;white-space:nowrap'), raw = '', data = null, pages = [], at = 0, since = 0, drawn = '', kept = false, photos = {}, looked = 0;

      function text(k, words, into) {
        if (!s[k].show || !words) return null;
        words = around(s[k], words);
        var l = s[k], row = div('overflow:hidden;white-space:nowrap;line-height:1.18;min-width:0;max-width:100%', into), span = document.createElement('span');
        row.style.fontSize = l.size + 'px'; row.style.fontWeight = l.weight; row.style.fontFamily = fontOf(l); row.style.color = l.accent ? s.accent : l.color;
        row.style.textTransform = l.upper ? 'uppercase' : 'none';
        row.style.textAlign = l.align || 'left'; row.style.letterSpacing = l.spacing + 'em'; row.style.fontStyle = l.italic ? 'italic' : 'normal'; row.style.opacity = l.opacity;
        if (l.turn) row.style.transform = 'rotate(' + l.turn + 'deg)';
        row.setAttribute('data-part', k);
        if (s.textShadow) row.style.textShadow = '0 2px 14px rgba(0,0,0,.55)';
        span.style.display = 'inline-block'; span.textContent = words; row.appendChild(span); row.setAttribute('data-fit', '');
        return row;
      }
      // Long names get smaller, and end in dots when that is not enough.
      function fit(k) {
        [].forEach.call(el.querySelectorAll('[data-fit]'), function (row) {
          var span = row.firstChild, size = parseFloat(row.style.fontSize) * k, room;
          row.style.fontSize = size + 'px'; room = row.clientWidth;
          if (!room || span.offsetWidth <= room) return;
          row.style.fontSize = Math.max(size * (s.gLook === 'week' ? 0.82 : 0.6), size * room / span.offsetWidth * 0.99) + 'px';
          if (span.offsetWidth > room) { span.style.display = 'block'; span.style.overflow = 'hidden'; span.style.textOverflow = 'ellipsis'; }
        });
      }
      function face(show, into, w, h) {
        var cv = document.createElement('canvas'), key = show.photos.join(' '), z = 1.5;
        cv.width = Math.max(1, Math.round(w * z)); cv.height = Math.max(1, Math.round(h * z)); cv.style.cssText = 'position:absolute;left:0;bottom:0;width:' + w + 'px;height:' + h + 'px';
        into.appendChild(cv);
        var draw = function (pic) {
          if (!pic || dead) return;
          var x = cv.getContext('2d'), ph, pw;
          if (pic.solid) { ph = Math.max(cv.height, cv.width * pic.h / pic.w); pw = ph * pic.w / pic.h; x.drawImage(pic.img, (cv.width - pw) / 2, 0, pw, ph); return; }
          // Head and shoulders of one person; a group as wide as there is room.
          ph = Math.min(cv.height * 1.45, cv.width * 1.2 * pic.h / pic.w); pw = ph * pic.w / pic.h;
          x.drawImage(pic.img, (cv.width - pw) / 2, Math.max(cv.height * 0.06, cv.height - ph), pw, ph);
        };
        var use = show.photos.length ? show.photos : s.fallbackPhoto ? [s.fallbackPhoto] : [];
        if (photos[key] && photos[key].pic) { draw(photos[key].pic); return; }
        if (photos[key] && photos[key].wait) { photos[key].wait.push(draw); return; }
        var item = photos[key] = { wait: [draw] };
        loadPeople(use, function (pic) { item.pic = pic; var all = item.wait; item.wait = null; all.forEach(function (f) { f(pic); }); });
      }
      function box(into, css, live) {
        var n = div('position:relative;overflow:hidden;min-width:0;box-sizing:border-box;' + css, into), back = div('position:absolute;inset:0', n);
        n.setAttribute('data-box', '');
        back.style.background = live ? nowColor() : s.gBox; back.style.opacity = live ? Math.max(0.3, s.gBoxOpacity) : s.gBoxOpacity;
        n.style.borderRadius = s.gRound + 'px';
        if (live) n.style.boxShadow = 'inset 0 0 0 3px ' + nowColor();
        return n;
      }
      function nowColor() { return s.gNowAccent ? s.accent : s.gNowColor; }
      function badge(into) {
        var l = s.gBadge, n = div('flex:none;border-radius:99px;padding:.18em .7em;line-height:1.2;white-space:nowrap', into);
        n.style.background = s.gBadgeAccent ? s.accent : s.gBadgeBg; n.style.color = l.accent ? s.accent : l.color; n.style.fontSize = l.size + 'px'; n.style.fontWeight = l.weight; n.style.fontFamily = fontOf(l);
        n.style.textTransform = l.upper ? 'uppercase' : 'none'; n.style.letterSpacing = l.spacing + 'em'; n.style.fontStyle = l.italic ? 'italic' : 'normal'; n.style.opacity = l.opacity; n.textContent = s.gNowText;
        n.setAttribute('data-part', 'gBadge');
      }
      function photo(x, into, css, pw, ph) {
        var p = div('overflow:hidden;background:linear-gradient(rgba(255,255,255,.2),rgba(0,0,0,.2)),' + s.gPhotoBg + ';' + css, into);
        p.setAttribute('data-part', 'gPhoto');
        if (x.photos.length || s.fallbackPhoto) face(x, p, pw, ph);
      }
      // A box with everything in it at the place that somebody gave it.
      function loose(n, x, bw, bh, on) {
        if (s.gPhoto) photo(x, n, 'position:absolute;left:' + s.gPhotoX + '%;top:' + s.gPhotoY + '%;width:' + s.gPhotoW + '%;height:' + s.gPhotoH + '%', bw * s.gPhotoW / 100, bh * s.gPhotoH / 100);
        [['gTime', times(x)], ['gShow', x.show], ['gWho', x.presenter]].forEach(function (y) {
          var l = s[y[0]];
          text(y[0], y[1], div('position:absolute;transform:translateY(-50%);left:' + l.x + '%;top:' + l.y + '%;width:' + l.w + '%', n));
        });
        if (on && s.gBadge.show && s.gNowText) badge(div('position:absolute;transform:translate(-50%,-50%);left:' + s.gBadge.x + '%;top:' + s.gBadge.y + '%', n));
      }
      var times = function (x) { return (isMixed(s) ? dayWords(x.day).name + ' ' : '') + x.start + (x.end ? ' - ' + x.end : ''); };

      function draw(page, t, quiet) {
        var w = W * s.gW / 100, h = H * s.gH / 100, live = function (x) { return s.gNow && x.startAt <= t * 1000 && t * 1000 < x.endAt; };
        el.textContent = '';
        el.style.left = s.gX + '%'; el.style.top = s.gY + '%'; el.style.width = w + 'px'; el.style.height = h + 'px';
        var column = div('position:absolute;inset:0;display:flex;flex-direction:column', el), head = div('flex:none;min-width:0', column), week = s.gLook === 'week';
        var words = week || !page.days.length ? null : dayWords(page.days[0]);
        var heads = [head];
        [['gLabel', s.gLabel.text], ['gDay', words && words.name], ['gDate', words && words.date]].forEach(function (y) {
          var l = s[y[0]], own = l.free && y[1] && div('position:absolute;transform:translateY(-50%);left:' + W * (l.x - s.gX) / 100 + 'px;top:' + H * (l.y - s.gY) / 100 + 'px;width:' + W * l.w / 100 + 'px', el);
          text(y[0], y[1], own ? heads[heads.push(div('', own)) - 1] : head);
        });
        if (head.firstChild) head.style.marginBottom = s.gGap * 1.6 + 'px';
        var body = div('flex:1 1 0;min-height:0;display:flex;gap:' + s.gGap + 'px', column), items = [], k = 1;
        var room = h - head.offsetHeight - (head.firstChild ? s.gGap * 1.6 : 0);
        var dots = !week && s.gDots && pages.length > 1; if (dots && !s.gDotsFree) room -= s.gGap + s.gDotsSize + 4;
        var tall = function (l) { return s[l].show ? s[l].size * 1.18 : 0; };
        if (week) {
          var most = Math.max.apply(null, page.days.map(function (d) { return page.shows.filter(function (x) { return x.day === d; }).length; }).concat(1));
          var top = tall('gDay') + tall('gDate'), pad = 12, cell = (room - top - (most - 1) * s.gGap * 0.6) / most;
          k = s.gFree ? Math.min(1, cell / s.gFreeH) : Math.min(1, (cell - pad) / (tall('gTime') + tall('gShow') + tall('gWho')));
          page.days.forEach(function (d) {
            var col = div('flex:1 1 0;min-width:0;display:flex;flex-direction:column;gap:' + s.gGap * 0.6 + 'px', body), q = dayWords(d), title = div('flex:none;min-width:0;padding:0 4px;height:' + top + 'px', col);
            text('gDay', q.name, title); text('gDate', q.date, title);
            page.shows.filter(function (x) { return x.day === d; }).forEach(function (x) {
              var n = box(col, 'flex:none;padding:0 10px;display:flex;flex-direction:column;justify-content:center;height:' + cell + 'px', live(x)), inner;
              items.push(n);
              if (s.gFree) { loose(n, x, (w - 6 * s.gGap) / 7, cell, false); return; }
              inner = div('position:relative;min-width:0', n);
              text('gTime', times(x), inner); text('gShow', x.show, inner); text('gWho', x.presenter, inner);
            });
          });
        } else if (s.gLook === 'cards') {
          var many = isMixed(s) ? Math.min(s.gRows, pages[0].shows.length) : s.gRows, cw = (w - (many - 1) * s.gGap) / many, need = tall('gTime') + tall('gShow') + tall('gWho') + s.gGap * 2;
          page.shows.forEach(function (x) {
            var n = box(body, 'flex:none;width:' + cw + 'px;height:' + room + 'px', live(x)), ph = Math.max(0, room - need);
            items.push(n);
            if (s.gFree) { k = Math.min(1, room / s.gFreeH); loose(n, x, cw, room, live(x)); return; }
            if (s.gPhoto && ph > 40) photo(x, n, 'position:absolute;left:0;top:0;right:0;height:' + ph + 'px', cw, ph);
            var info = div('position:absolute;left:' + s.gGap * 1.4 + 'px;right:' + s.gGap * 1.4 + 'px;bottom:0;height:' + need + 'px;display:flex;flex-direction:column;justify-content:center;min-width:0', n);
            text('gTime', times(x), info); text('gShow', x.show, info); text('gWho', x.presenter, info);
            if (live(x) && s.gBadge.show && s.gNowText) badge(div('position:absolute;top:' + s.gGap + 'px;left:' + s.gGap + 'px', n));
          });
        } else {
          body.style.flexDirection = 'column';
          var rh = (room - (s.gRows - 1) * s.gGap) / s.gRows, lines = tall('gShow') + tall('gWho'), narrow = isNarrow(s, W), above = narrow || isMixed(s);
          k = s.gFree ? Math.min(1, rh / s.gFreeH) : Math.min(1, rh * 0.86 / (lines + (above ? tall('gTime') : 0)));
          page.shows.forEach(function (x) {
            var n = box(body, 'flex:none;display:flex;align-items:center;gap:' + rh * 0.2 + 'px;padding-right:' + rh * 0.24 + 'px;height:' + rh + 'px' + (s.gPhoto ? '' : ';padding-left:' + rh * 0.24 + 'px'), live(x));
            items.push(n);
            if (s.gFree) { loose(n, x, w, rh, live(x)); return; }
            if (s.gPhoto) photo(x, n, 'position:relative;flex:none;align-self:stretch;width:' + rh * 1.05 + 'px', rh * 1.05, rh);
            if (!above && s.gTime.show) { var a = div('position:relative;flex:none;width:' + s.gTime.size * k * 6.6 + 'px', n); text('gTime', times(x), a); }
            var info = div('position:relative;flex:1 1 0;min-width:0', n);
            if (above) text('gTime', times(x), info);
            text('gShow', x.show, info); text('gWho', x.presenter, info);
            if (live(x) && s.gBadge.show && s.gNowText && !narrow) badge(div('position:relative;flex:none', n));
          });
        }
        if (dots) {
          var d = s.gDotsSize, line = div('display:flex;gap:' + d * 1.25 + 'px;height:' + (d + 4) + 'px;align-items:center;' + (s.gDotsFree
            ? 'position:absolute;transform:translate(-50%,-50%);left:' + W * (s.gDotsX - s.gX) / 100 + 'px;top:' + H * (s.gDotsY - s.gY) / 100 + 'px' : 'flex:none;align-self:flex-start;margin-top:' + s.gGap + 'px'), s.gDotsFree ? el : column);
          line.setAttribute('data-part', 'gDots');
          pages.forEach(function (_, i) { div('height:' + d + 'px;border-radius:' + d + 'px;background:' + (s.gDotsAccent ? s.accent : s.gDotsColor) + ';width:' + (i === at ? d * 5 : d) + 'px;opacity:' + (i === at ? 1 : 0.4), line); });
        }
        fit(1);
        // The lines in a box shrink together when the box is too low; the heads above them do not.
        if (k < 1) items.forEach(function (n) { [].forEach.call(n.querySelectorAll('[data-fit]'), function (row) { row.style.fontSize = parseFloat(row.style.fontSize) * k + 'px'; }); });
        if (quiet || s.textAnim === 'none') return;
        var from = { 'slide-up': 'translateY(40px)', 'slide-left': 'translateX(60px)', zoom: 'scale(.9)', wipe: 'translateX(-60px)' }[s.textAnim] || 'none';
        heads.concat(items).forEach(function (n, i) { n.animate([{ opacity: 0, transform: from }, { opacity: 1, transform: 'none' }], { duration: 600, delay: i * (week ? 18 : 80), easing: 'cubic-bezier(.2,.7,.2,1)', fill: 'backwards' }); });
      }
      function refresh(t, quiet) {
        pages = pagesOf(s, data, t);
        if (!pages.length) { drawn = ''; return; }  // it fades out as it was
        at = Math.min(at, pages.length - 1);
        var page = pages[at], key = JSON.stringify([page, pages.length, at, page.shows.map(function (x) { return x.startAt <= t * 1000 && t * 1000 < x.endAt; })]);
        if (key === drawn) return;
        drawn = key; draw(page, t, quiet);
      }
      return {
        el: el,
        pages: function () { return pages.length; },
        style: function () { el.style.display = s.content === 'schedule' ? 'block' : 'none'; el.toggleAttribute('data-clara-series', s.content === 'schedule'); drawn = ''; if (s.content === 'schedule') refresh(now(), true); },
        update: function (given) {
          given = given || '';
          if (given === raw) return;
          raw = given;
          try { data = raw ? JSON.parse(raw) : null; } catch (e) { data = null; }
          if (data && Array.isArray(data.shows)) data.shows.forEach(function (x) { x.startAt = Date.parse(x.start_at) || 0; x.endAt = Date.parse(x.end_at) || 0; x.photos = Array.isArray(x.photos) ? x.photos : []; }); else data = null;
          if (!pages.length) { at = 0; since = now(); refresh(since, false); } else refresh(now(), true);
        },
        tick: function (t) {
          if (kept) return;
          if (waiting) { since = t; return; }
          if (t - since < s.gSec) { if (t - looked > 5) { looked = t; refresh(t, true); } return; }
          // The last page was on: a flow that waits for it goes on, and this page stays until it is gone.
          if (at + 1 >= pages.length && !el.dispatchEvent(new CustomEvent('clara-series-end', { bubbles: true, cancelable: true }))) { kept = true; return; }
          at = (at + 1) % Math.max(1, pages.length); since = t; refresh(t, false);
        },
        refit: function () { drawn = ''; refresh(now(), true); },
        // From the first page, with its movement.
        start: function () { at = 0; since = now(); drawn = ''; refresh(since, false); },
        // The show that is live at time t, and the one after it.
        around: function (t) {
          var all = (data ? data.shows : []).slice().sort(function (a, b) { return a.startAt - b.startAt; });
          return { now: all.filter(function (x) { return x.startAt <= t * 1000 && t * 1000 < x.endAt; })[0], next: all.filter(function (x) { return x.startAt > t * 1000; })[0] };
        }
      };
    }

    function hasSong(v) { return !!(v && (v.title || v.artist)); }
    function show() {
      var presenter = phase === 'presenter', schedule = phase === 'schedule', was = shown;
      shown = presenter || schedule || (phase === 'song' && (hasSong(song) || s.whenEmpty === 'keep'));
      if (shown && !was && s.introOn && !held && !introHeld && !introing) { shown = false; startIntro(); shown = true; }
      if (!shown && introing && !introHeld) endIntro(true);
      box.style.opacity = shown ? 1 : 0;
      if (!view) box.setAttribute('data-np-shown', shown ? 'yes' : '');
      if (phase === 'none') return;  // it fades out as it was
      songText.el.style.opacity = songText.loose.style.opacity = presenter || schedule || introing ? 0 : 1;
      guide.el.style.opacity = schedule && !introing ? 1 : 0; mid.style.opacity = introing ? 0 : 1;
      showText.el.style.opacity = showText.loose.style.opacity = presenter && !introing ? 1 : 0;
      bar.el.style.opacity = presenter && !introing && onAir && !onAir.later && onAir.endAt > onAir.startAt ? 1 : 0;
      extras.tick();
    }

    function setArt(kind) {
      if (introing) return;  // it comes when the words have gone
      old = art; art = { kind: kind, pic: kind === 'song' ? cover : people };
      changedAt = first || !shown ? -1e9 : now();  // nothing to change from when it was off the screen
    }

    // Song or presenter? Asked all the time: a song leaves the screen by the clock.
    function decide() {
      if (!s) return;
      var t = now(), want = s.content !== 'schedule' && held && (held === 'song' || onAir) ? held : phaseOf(s, { hasSong: hasSong(song), songFor: t - songAt, onAir: onAir, now: t, pages: guide.pages() });
      if (s.content === 'both' && !settled && !held) want = 'none';  // first find out if there is a song
      if (want === phase) return;
      var each = want !== 'none' && phase !== 'none' && introEach();
      phase = want;
      if (each) { startIntro(); styleText(); fitText(); show(); return; }
      if (phase !== 'none') {
        setArt(phase);
        if (phase === 'presenter') barAt = t;
        styleText(); fitText();
        if (!introing) animateText(phase === 'presenter' ? showText : songText, true);
        first = false;
      }
      show();
    }

    function update(v) {
      v = v || {};
      snowing = v.snow !== false;
      var clean = function (x) { return x == null ? '' : String(x).trim(); };
      setPlaces(v.onAir);
      var next = { title: clean(v.title), artist: clean(v.artist), artwork: clean(v.artwork) };
      if (song && next.title === song.title && next.artist === song.artist && next.artwork === song.artwork) return;
      if (!hasSong(next) && s.whenEmpty === 'hide') { song = next; asked += 1; settled = true; decide(); show(); return; }  // fades out with the last song on it
      showSong(next, false);
    }

    function showSong(next, quiet) {
      var turn = asked += 1, same = song && next.title === song.title && next.artist === song.artist;
      song = next;
      var arrive = function (c) {
        if (dead || turn !== asked) return;  // another song came in the meantime
        if (!same && !quiet && phase === 'song' && introEach()) { startIntro(); show(); setTimeout(function () { arrive(c); }, LEAVE); return; }
        var other = !c || !cover || c.url !== cover.url, on = phase === 'song';
        if (other && (c || cover)) {
          oldCover = cover; cover = c; blurs = {};
          if (on) setArt('song');
        }
        if (!same) songAt = now();
        settled = true;
        styleText(); writeText();
        decide(); show();
        if (on && phase === 'song' && !quiet && !same && !introing) animateText(songText, first);
        if (on) first = false;
        if (!raf) paint();
      };
      loadCover(next.artwork, function (c) {
        if (c || !s.fallbackCover) arrive(c); else loadCover(s.fallbackCover, arrive);
      });
    }

    // Who is live. The new presenter comes on when the photo is there.
    function setOnAir(o) {
      o = o && (o.presenter || o.show) ? o : null;
      var key = o ? JSON.stringify(o) : '', photos = o ? o.photos || [] : [];
      if (key === wanted) return;
      wanted = key;
      var turn = peopleAsked += 1, set = photos.join(' ') + '|' + s.fallbackPhoto;
      retryAt = 0;
      var arrive = function (pic) {
        if (dead || turn !== peopleAsked) return;
        var other = !onAir || !o || onAir.presenter !== o.presenter || onAir.show !== o.show, on = phase === 'presenter', newPic = pic !== people;
        if (o && on && other && onAir && introEach()) { startIntro(); show(); setTimeout(function () { arrive(pic); }, LEAVE); return; }
        if (!o) { onAir = null; decide(); return; }  // leaves as it was
        onAir = o; people = pic;
        styleText(); writeText();
        if (on && newPic) setArt('presenter');
        if (on && other && !introing) { barAt = now(); animateText(showText, false); }
        decide(); show();
      };
      if (!o || (set === peopleKey && people)) { arrive(people); return; }
      loadPeople(photos, function (pic, complete) {
        if (turn !== peopleAsked) return;
        if (!complete) retryAt = now() + 30;
        peopleKey = complete ? set : '';
        if (pic || !s.fallbackPhoto) arrive(pic); else loadPeople([s.fallbackPhoto], arrive);
      });
    }

    // By the clock and not since loading, so every page that shows this design moves alike.
    function now() { return Date.now() / 1000; }

    function pathsOf(shape) {
      var key = shape === 'free' ? 'rings' : shape;
      return shapes[key] || (shapes[key] = RINGS.map(function (_, i) { return shapePath(i, key); }));
    }
    function shapePath(i, shape) {
      if (shape === 'rings') return new Path2D(RINGS[i][1]);
      var p = new Path2D(), r = RINGS[i][0];
      if (shape === 'square') { if (p.roundRect) p.roundRect(-r, -r, 2 * r, 2 * r, r * 0.12); else p.rect(-r, -r, 2 * r, 2 * r); }
      else p.arc(0, 0, r, 0, Math.PI * 2);
      return p;
    }
    // Nothing yet, during the intro: at the place of what is to come.
    function asNow(a) { return a.kind === 'none' ? { kind: phase } : a; }
    function shapeOf(a) { a = asNow(a); return a.kind === 'presenter' ? s.photoShape : s.shape; }
    function fillOf(a) { return a.kind !== 'song' ? 'inside' : s.fill; }
    function isOn(a) { return a.kind === 'none' ? false : a.kind === 'schedule' ? s.gRings : a.kind === 'presenter' ? s.showPhoto : s.showCover; }
    function placeOf(a) { a = asNow(a); return a.kind === 'presenter' ? [s.photoX, s.photoY, s.photoSize] : [s.coverX, s.coverY, s.coverSize]; }

    // Puts the origin at the cover and scales so that path i has its size; returns the reach of that ring.
    function onRing(i, t, R, k) {
      var size = R * ringRatio(i, s.ringSpread) * (1 + s.pulse / 100 * pulseAt(t, i, s));
      var f = size / RINGS[i][0] * k;
      origin(f, 0, 0, f, CX * k, CY * k);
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

    // The presenters, standing in the inner ring. Their heads may come out at the top.
    function drawPeople(pic, t, R, k, alpha, zoom, squash) {
      var f, r = RINGS[0][0], free = s.photoShape === 'free', high, wide;
      if (free && !pic) return;
      ctx.save();
      f = onRing(0, t, R, k); ctx.scale(squash * zoom, zoom); ctx.globalAlpha = alpha;
      if (!free) {
        ctx.fillStyle = s.photoBg; ctx.fill(paths[0]);
        ctx.save(); ctx.clip(paths[0]);
        var g = ctx.createLinearGradient(0, -r, 0, r); g.addColorStop(0, 'rgba(255,255,255,.22)'); g.addColorStop(0.55, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(0,0,0,.28)');
        ctx.fillStyle = g; ctx.fillRect(-1.2 * r, -1.2 * r, 2.4 * r, 2.4 * r);
        ctx.restore();
        if (s.ringLine > 0) {
          ctx.globalAlpha = alpha * s.ringLine * (0.5 + 0.5 * pulseAt(t, 0, s));
          ctx.strokeStyle = s.ringColorCover ? accent() : s.ringColor; ctx.lineWidth = s.ringWidth / f; ctx.stroke(paths[0]);
          ctx.globalAlpha = alpha;
        }
      }
      if (pic) {
        if (pic.logo) { if (!free) ctx.clip(paths[0]); drawImage(pic, r * (free ? 0.96 : 1.04)); }
        else if (pic.solid && !free) { ctx.clip(paths[0]); drawImage(pic, r * 1.08 * s.photoZoom); }
        else {
          high = Math.min((free ? 2 : 2.16) * r, 2.2 * r * pic.h / pic.w) * s.photoZoom; wide = high * pic.w / pic.h;
          if (!free) {
            var area = new Path2D(); area.addPath(paths[0]);
            // Turned like the shape itself, or the two would cancel out where they overlap.
            if (s.photoPop) { if (s.photoShape === 'rings') area.rect(r * 0.985, -4 * r, -1.98 * r, 4 * r); else area.rect(-r, -4 * r, 2 * r, 4 * r); }
            ctx.clip(area);
          }
          ctx.drawImage(pic.img, -wide / 2, r * (free ? 1 : 1.02) - high, wide, high);
        }
      }
      ctx.restore();
    }

    // The cover in its shape. `zoom`, `squash` and `alpha` come from the change to a new song.
    function drawArt(a, t, R, k, alpha, zoom, squash) {
      if (!a || !isOn(a) || a.kind === 'schedule') return;
      paths = pathsOf(shapeOf(a));
      if (a.kind === 'presenter') { drawPeople(a.pic, t, R, k, alpha, zoom, squash); return; }
      var c = a.pic;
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
        if (uctx && (under.width !== canvas.width || under.height !== canvas.height)) { under.width = canvas.width; under.height = canvas.height; }
      }
      frame += 1;
      k = canvas.width / V.w;
      var FW = W * k, FH = H * k, t = now(), i;
      var p = clamp((t - changedAt) / s.transitionSec, 0, 1); if (s.transition === 'none') p = 1;
      if (p >= 1) { old = null; oldCover = null; }
      var changing = p < 1 && !!old, e = changing ? ease(p) : 1;
      var ball = changing && s.transition === 'bounce' ? Math.max(0.001, bounce(p)) : 1;
      // The photo can have another place and size than the cover: the ring glides from one to the other.
      var from = changing ? placeOf(old) : placeOf(art), to = placeOf(art);
      CX = W * (from[0] + (to[0] - from[0]) * e) / 100; CY = H * (from[1] + (to[1] - from[1]) * e) / 100;
      var R = H * (from[2] + (to[2] - from[2]) * e) / 200;
      var main = changing && p < (s.transition === 'bounce' ? BOUNCE_TURN : 0.5) ? old : art, fill = fillOf(main);
      var dim = changing ? (isOn(old) ? 1 - e : 0) + (isOn(art) ? e : 0) : isOn(art) ? 1 : 0;

      origin(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1;
      ctx.clearRect(V.x * k, V.y * k, canvas.width, canvas.height);
      var top = ctx, apart = uctx && under.style.display === 'block';
      if (apart) { ctx = uctx; origin(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.clearRect(V.x * k, V.y * k, under.width, under.height); }
      if (s.background !== 'none') {
        ctx.globalAlpha = s.bgOpacity;
        ctx.fillStyle = s.bgColor; ctx.fillRect(0, 0, FW, FH);
        if (s.background === 'cover') {
          var drift = 1 + 0.06 * pulseAt(t, 0, { delay: 0, speed: s.speed * 3 });
          [[oldCover, 1], [cover, oldCover ? e : 1]].forEach(function (b) {
            if (!b[0]) return;
            var bw = FW * drift, bh = FH * drift;
            ctx.globalAlpha = s.bgOpacity * 0.72 * b[1];
            ctx.drawImage(backdrop(b[0]), (FW - bw) / 2, (FH - bh) / 2, bw, bh);
          });
        }
        ctx.globalAlpha = 1;
      }
      ctx = top;

      if (dim > 0) {
        var breath = pulseAt(t, 0, s);
        if (s.glow > 0) {
          origin(k, 0, 0, k, CX * k, CY * k);
          var g = ctx.createRadialGradient(0, 0, R * 0.6 * ball, 0, 0, R * 2 * ball);
          g.addColorStop(0, accent()); g.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.globalAlpha = dim * s.glow * (0.55 + 0.45 * breath); ctx.fillStyle = g;
          ctx.beginPath(); ctx.arc(0, 0, R * 2 * ball, 0, Math.PI * 2); ctx.fill();
          ctx.globalAlpha = 1;
        }
        paths = pathsOf(shapeOf(main));
        // Thin lines of the rings, from the outside in, like on grk.fm.
        if (s.ringLine > 0 && fill !== 'lines') {
          for (i = s.ringCount - 1; i >= 1; i--) strokeRing(i, t, R, k, fill === 'bands' ? ball : 1, dim);
        }
        if (s.shadow && shapeOf(main) !== 'free' && main.kind !== 'schedule') {
          ctx.save(); onRing(0, t, R, k); ctx.scale(ball, ball); ctx.shadowColor = 'rgba(0,0,0,.55)'; ctx.shadowBlur = R * 0.22 * k; ctx.shadowOffsetY = R * 0.07 * k;
          ctx.fillStyle = '#000'; ctx.globalAlpha = 0.9 * dim; if (fill !== 'lines') ctx.fill(paths[0]); ctx.restore();
        }
        var covers = changing && old.kind === 'song' && art.kind === 'song';  // equally large, so the new one can lie over the old
        if (!changing) drawArt(art, t, R, k, 1, 1, 1);
        else if (s.transition === 'bounce') drawArt(p < BOUNCE_TURN ? old : art, t, R, k, 1, ball, 1);
        else if (s.transition === 'flip') drawArt(p < 0.5 ? old : art, t, R, k, 1, 1, Math.max(0.001, Math.abs(Math.cos(e * Math.PI))));
        else if (s.transition === 'zoom') { drawArt(old, t, R, k, 1 - e, 1 + 0.25 * e, 1); drawArt(art, t, R, k, e, 0.8 + 0.2 * e, 1); }
        else if (s.transition === 'ripple') {
          // The new cover spreads from the middle, along with a ring. Heads that come out of it need more room.
          var far = R * ringRatio(fill === 'inside' ? 0 : s.ringCount - 1, s.ringSpread) * 1.15 * (1 + s.pulse / 100) * (covers ? 1 : 1.5 * Math.max(1, s.photoZoom));
          drawArt(old, t, R, k, covers ? 1 : 1 - e, 1, 1);
          ctx.save(); origin(k, 0, 0, k, CX * k, CY * k);
          ctx.beginPath(); ctx.arc(0, 0, Math.max(0.01, far * e), 0, Math.PI * 2); ctx.clip();
          drawArt(art, t, R, k, 1, 1, 1); ctx.restore();
          paths = pathsOf(shapeOf(main));
          var wave = far * e / RINGS[0][0] * k;
          ctx.save(); origin(wave, 0, 0, wave, CX * k, CY * k);
          ctx.globalAlpha = (1 - e) * 0.9 * dim; ctx.strokeStyle = '#fff'; ctx.lineWidth = Math.max(2, R * 0.02) * k / Math.max(wave, 0.001);
          ctx.stroke(paths[0]); ctx.restore();
        } else { drawArt(old, t, R, k, covers ? 1 : 1 - e, 1, 1); drawArt(art, t, R, k, e, 1, 1); }
        paths = pathsOf(shapeOf(main));
        if (s.ringLine > 0 && fill !== 'lines' && main.kind === 'song') {
          if (fill === 'bands') for (i = s.ringCount - 1; i >= 1; i--) strokeRing(i, t, R, k, ball, dim);
          if (s.shape !== 'vinyl') strokeRing(0, t, R, k, ball, dim);
        }
        ctx.globalAlpha = 1;
      }

      snowLeft = clamp(snowLeft + (snowing ? 1 : -1) * Math.min(0.1, Math.max(0, t - snowAt)), 0, 1); snowAt = t;  // it comes and goes in a second
      if (flakes.length && snowLeft) {
        origin(k, 0, 0, k, 0, 0); ctx.fillStyle = '#fff';
        flakes.forEach(function (f) {
          var q = ((t + f.offset) / f.fall) % 1;
          ctx.globalAlpha = f.opacity * snowLeft; ctx.beginPath();
          ctx.arc(f.left * W + f.sway * Math.sin(q * Math.PI * 2), q * (H + 24) - 12, f.size / 2, 0, Math.PI * 2); ctx.fill();
        });
      }
    }

    function strokeRing(i, t, R, k, zoom, dim) {
      var f = onRing(i, t, R, k) * zoom;
      ctx.scale(zoom, zoom);
      ctx.globalAlpha = dim * s.ringLine * (0.5 + 0.5 * pulseAt(t, i, s));
      ctx.strokeStyle = s.ringColorCover ? accent() : s.ringColor; ctx.lineWidth = s.ringWidth / f;
      ctx.stroke(paths[i]);
    }

    function loop() {
      raf = 0;
      if (dead) return;
      if (canvas.isConnected) placed = true;
      else if (placed) { destroy(); return; }  // a flow threw away the overlay that this was in
      decide();
      if (introing && !introHeld && now() - introAt >= s.introSec) endIntro();
      if (frame % 600 === 0 && onAir && showText.nodes.pTime.span.textContent !== around(s.pTime, timesOf(onAir, now()))) writeText();  // past midnight
      if (retryAt && now() > retryAt && onAir) { wanted = ''; setOnAir(onAir); }  // a photo did not arrive
      if (seen) {
        if (frame % 6 === 0) [songText, showText].forEach(function (g) { if (g.el.clientWidth !== g.fitted) fitBlock(g); });
        if (frame % 30 === 0) extras.tick();  // it was hidden until now
        if (phase === 'presenter') bar.tick(now());
        if (phase === 'schedule' && !introing) guide.tick(now());
        paint();
      }
      raf = root.requestAnimationFrame(loop);
    }
    // Stand still where nobody looks, such as further down in a list.
    var io = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(function (l) { seen = l[l.length - 1].isIntersecting; });
    if (io) io.observe(canvas);
    // A font that arrives later has another width.
    var refit = function () { clearTimeout(fitTimer); fitTimer = setTimeout(function () { if (!dead) { fitText(); intro.style(); if (s.content === 'schedule') guide.refit(); } }, 60); };
    if (document.fonts && document.fonts.addEventListener) document.fonts.addEventListener('loadingdone', refit);

    function destroy() {
      if (after) after.destroy();
      dead = true; root.removeEventListener('message', heard); root.cancelAnimationFrame(raf); clearTimeout(fitTimer); if (io) io.disconnect();
      if (document.fonts && document.fonts.removeEventListener) document.fonts.removeEventListener('loadingdone', refit);
      if (box.parentNode) box.parentNode.removeChild(box);
    }

    /**
     * For the editor: where the texts and everything in the programme stand now, in pixels of the design:
     * [{key, x, y, w, h, turn, size: of the letters, box: of the show that it is in}]. `settle` puts what is still moving in at its end first.
     */
    function parts(settle) {
      var hr = host.getBoundingClientRect(), z = hr.width / W, out = [];
      if (!z || !shown) return out;
      if (settle && box.getAnimations) box.getAnimations({ subtree: true }).forEach(function (a) { try { if (a.effect.getTiming().iterations !== Infinity) a.finish(); } catch (e) { /* it has no end */ } });
      var place = function (n) {  // the middle stays where it is when something is turned
        var q = n.getBoundingClientRect(), w = n.offsetWidth, h = n.offsetHeight;
        return { x: (q.left + q.width / 2 - hr.left) / z - w / 2, y: (q.top + q.height / 2 - hr.top) / z - h / 2, w: w, h: h };
      };
      [].forEach.call(box.querySelectorAll('[data-part]'), function (n) {
        var key = n.getAttribute('data-part'), group = key.slice(0, 2) === 'x:' ? null : key === 'intro' ? 'intro' : mid.contains(n) ? 'next' : LINES.indexOf(key) >= 0 ? 'song' : SHOW_LINES.indexOf(key) >= 0 ? 'presenter' : 'schedule';
        if (introing ? group && group !== 'intro' : group && group !== (group === 'next' ? (phase === 'presenter' && 'next') : phase)) return;
        if (!n.offsetWidth || !n.offsetHeight) return;
        if (group === null && n.style.opacity === '0' && phase !== 'none' && !s.extras.some(function (x) { return 'x:' + x.id === key && visible(x); })) return;
        var p = place(n), inner = n.closest('[data-box]'), l = group === 'next' ? s['n' + key.slice(1)] : s[key], type = group === 'song' || group === 'presenter' || group === 'next' ? n.firstChild : n;
        p.key = group === 'next' ? 'n' + key.slice(1) : key; p.turn = (l && l.turn) || 0; p.size = parseFloat(type.style.fontSize) || 0;
        if (inner) p.box = place(inner);
        out.push(p);
      });
      return out;
    }

    function heard(e) { if (e.data === 'clara-intro-done' && introing && !introHeld && intro.isFrom(e.source)) endIntro(); }
    root.addEventListener('message', heard);
    setDesign(design, view);
    raf = root.requestAnimationFrame(loop);
    return { update: update, setDesign: setDesign, destroy: destroy, parts: parts, 
      standBy: function (on) { waiting = !!on; },
      // 'intro' keeps the words of the intro still.
      hold: function (what) {
        var still = what === 'intro';
        held = still ? null : what || null;
        if (still !== introHeld) { if (still) { endIntro(true); introHeld = true; startIntro(true); } else { endIntro(true); introHeld = false; } }
        if (after) after.hold(held);
        decide(); show();
      },
      enter: function () { if (phase !== 'presenter') return; setArt('presenter'); old = { kind: 'none', pic: null }; changedAt = now(); animateText(showText, true); },
      // The words and what comes after them, once.
      playIntro: function () { if (!shown || introHeld) return; endIntro(true); startIntro(); show(); } };
  }

  /** Calls `go` once everything in `node` can be seen: pictures, videos, pages and designs. Never later than `patience` ms. Returns a way to stop waiting. */
  function whenReady(node, go, patience) {
    var until = Date.now() + (patience || 2000), timer, gone = false, all = function (q) { return [].slice.call(node.querySelectorAll(q)); };
    all('iframe').forEach(function (f) { f.addEventListener('load', function () { f._loaded = true; }); });
    var look = function () {
      var ready = all('img').every(function (i) { return i.complete; }) && all('video').every(function (v) { return v.readyState > 1 || v.error; })
        && all('iframe').every(function (f) { return f._loaded; }) && all('[data-np-shown]').every(function (b) { return b.getAttribute('data-np-shown') === 'yes'; });
      if (!ready && Date.now() < until) { timer = setTimeout(look, 25); return; }
      // It comes in as a whole, so a design does not fade in on its own as well.
      all('[data-np-shown]').forEach(function (b) { b.style.transition = 'none'; void b.offsetWidth; setTimeout(function () { b.style.transition = 'opacity .6s'; }, 50); });
      // Two frames, so a canvas is painted too. A page that nobody looks at has no frames.
      var once = function () { clearTimeout(timer); if (!gone) { gone = true; go(); } };
      timer = setTimeout(once, 300);
      root.requestAnimationFrame(function () { root.requestAnimationFrame(once); });
    };
    look();
    return function () { gone = true; clearTimeout(timer); };
  }

  /**
   * `next` takes the place of `old`, which lies right under it in the same parent, without anything of the background coming through.
   * `moves` is the animation of `next` ('' for none), `sec` its length. Calls `done` when `old` can go. Returns a way to end it at once.
   */
  function takeOver(old, next, moves, sec, done) {
    var fades = moves === 'clara-in-fade', adds = !!(root.CSS && CSS.supports && CSS.supports('mix-blend-mode', 'plus-lighter')), timer;
    var end = function () { clearTimeout(timer); next.style.mixBlendMode = ''; next.parentNode && (next.parentNode.style.isolation = ''); done(); };
    next.style.opacity = '';
    if (!moves) { next.style.animation = 'none'; end(); return function () {}; }
    next.style.animation = moves + ' ' + sec + 's ease-out both';
    // Both together are always exactly one whole picture: what the new one still lacks, the old one has.
    if (fades && adds) { next.parentNode.style.isolation = 'isolate'; next.style.mixBlendMode = 'plus-lighter'; old.style.animation = 'clara-ex-fade ' + sec + 's ease-out both'; }
    // One that moves leaves the edges open, so the old one stays until it is nearly there.
    else if (!fades) old.style.animation = 'clara-ex-fade ' + sec * 0.4 + 's ease-in ' + sec * 0.6 + 's both';
    else old.style.animation = 'none';
    // From the very same moment. Left alone, a busy browser can start one a few frames before the other.
    if (next.getAnimations && root.document.timeline) {
      var from = document.timeline.currentTime;
      [old, next].forEach(function (n) { n.getAnimations().forEach(function (a) { a.startTime = from; }); });
    }
    timer = setTimeout(end, sec * 1000 + 60);
    return end;
  }

  // The song in the values of a scene ({"source:field": value}), for the source and fields of a design,
  // and who is live when the design shows that.
  function songOf(design, values) {
    var out = {}, fields = (design && design.fields) || {}, v = values || {};
    ['title', 'artist', 'artwork'].forEach(function (k) { out[k] = v[(design && design.source_id) + ':' + (fields[k] || k)]; });
    if (v['clara:snow'] === 'off') out.snow = false;  // the button for the whole project
    var content = design && design.show_source_id && design.style && design.style.content;
    if (isOneShow(design && design.style)) { out.onAir = content ? showOf(settings(design.style), v[design.show_source_id + ':programme'] || '', Date.now() / 1000) : null; return out; }
    var told = function (of) {
      return { presenter: of('presenter'), show: of('show'), photos: [of('photo'), of('photo2'), of('photo3')].filter(Boolean),
        start: of('start'), end: of('end'), startAt: Date.parse(of('start_at')) || 0, endAt: Date.parse(of('end_at')) || 0 };
    };
    if (content === 'schedule') out.onAir = { guide: v[design.show_source_id + ':programme'] || '' };
    if (content === 'both' || content === 'presenter' || content === 'next') {
      out.onAir = told(function (k) { return v[design.show_source_id + ':' + k] || ''; });
      if (content === 'next') out.onAir.next = told(function (k) { return v[design.show_source_id + ':next_' + k] || ''; });
    }
    return out;
  }

  root.ClaraNowPlaying = { VERSION: VERSION, EXTRA: EXTRA, fillIn: fillIn, introPage: introPage, isNarrow: isNarrow, DEFAULTS: DEFAULTS, LIMITS: LIMITS, RINGS: RINGS, settings: settings, pulseAt: pulseAt, bounce: bounce, phaseOf: phaseOf, progressAt: progressAt, span: span, clockAt: clockAt, timesOf: timesOf, placesOf: placesOf, pagesOf: pagesOf, isStation: isStation, showName: showName, slotOf: slotOf, isMixed: isMixed, isOneShow: isOneShow, showOf: showOf, dayWords: dayWords, songOf: songOf, whenReady: whenReady, takeOver: takeOver, loadFonts: loadFonts, imageUrl: imageUrl, mount: mount };
})(typeof window !== 'undefined' ? window : globalThis);
