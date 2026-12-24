/*
 * Draws approved messages as speech bubbles: the element type "messages".
 * One file for both the editor (src/components/MessageBubbles.jsx) and the vMix page (OVERLAY_HTML in
 * backend/server.py). After a change, raise VERSION here and in both of those places: browsers and vMix
 * keep an old copy otherwise (messages.test.js checks it).
 */
(function (root) {
  'use strict';
  var VERSION = '1';
  var PAD = 20, GAP = 22;  // room for the shadow, and between two bubbles

  function number(v, fallback, lo, hi) { v = parseFloat(v); return Math.min(hi, Math.max(lo, isFinite(v) ? v : fallback)); }
  function oneOf(v, list) { return list.indexOf(v) < 0 ? list[0] : v; }

  // Elements are free-form JSON: fill in what is missing and keep numbers inside their limits.
  function settings(el) {
    var p = (el && el.props) || {}, st = (el && el.style) || {};
    return {
      seconds: number(p.seconds, 12, 3, 120), max: Math.round(number(p.max, 1, 1, 4)), repeat: !!p.repeat,
      side: oneOf(p.side, ['left', 'right', 'alternate']), shadow: p.shadow !== false,
      bubble: p.bubbleColor || '#ffffff', nameColor: p.nameColor || '#5f6da6',
      color: st.color || '#0f172a', size: number(st.fontSize, 44, 10, 400), weight: st.fontWeight || 600,
      font: st.fontFamily || "'Outfit','Plus Jakarta Sans',Arial,sans-serif"
    };
  }

  /*
   * What should be on screen at `now`, oldest first: [{id, start, end}]. Every approved message gets a turn,
   * from its approval or once there is room. With `repeat` they take turns again after that.
   * It only depends on the approvals and the clock, so every open page shows the same.
   * `begun` holds the start of messages that already had their turn, so taking one away moves no other.
   */
  function turns(items, s, now, begun) {
    var life = s.seconds * 1000, step = life / s.max, out = [], prev = -Infinity;
    items.forEach(function (m) {
      var key = m.id + '@' + m.at;
      var start = begun && begun[key] !== undefined ? begun[key] : Math.max(m.at, prev + step);
      if (begun && start <= now) begun[key] = start;
      prev = Math.max(prev, start);
      if (start <= now && now < start + life) out.push({ id: m.id, start: start, end: start + life });
    });
    if (s.repeat && items.length) {
      var n = items.length, every = life / Math.min(s.max, n), first = prev + step, last = Math.floor((now - first) / every);
      for (var k = Math.max(0, last - Math.min(s.max, n) + 1); k <= last; k++) {
        var from = first + k * every;
        if (now < from + life) out.push({ id: items[k % n].id, start: from, end: from + life, again: true });
      }
    }
    return out;
  }

  function mount(host, element, opts) {
    opts = opts || {};
    var still = !!opts.still;    // for the editor: the bubbles stay, so they can be styled
    var s = settings(element), items = [], hold = false, offset = 0, begun = {}, shown = [], refused = {}, count = 0, timer = null, gone = false;
    if (root.ClaraNowPlaying) root.ClaraNowPlaying.loadFonts();
    var box = document.createElement('div');
    box.style.cssText = 'position:relative;width:100%;height:100%;display:flex;flex-direction:column;justify-content:flex-end;box-sizing:border-box;padding:' + PAD + 'px;overflow:hidden;';
    host.appendChild(box);

    function bubble(m, right) {
      var wrap = document.createElement('div'), body = document.createElement('div'), text = document.createElement('div'), tail = document.createElement('div');
      wrap.setAttribute('data-message', m.id);
      wrap.style.cssText = 'position:relative;flex:0 0 auto;max-width:92%;margin-top:' + GAP + 'px;transform-origin:' + (right ? '100%' : '0') + ' 100%;';
      wrap.style.alignSelf = right ? 'flex-end' : 'flex-start';
      if (s.shadow) wrap.style.filter = 'drop-shadow(0 6px 14px rgba(0,0,0,.28))';
      body.style.cssText = 'position:relative;box-sizing:border-box;text-align:left;line-height:1.25;overflow-wrap:anywhere;';
      body.style.background = s.bubble; body.style.color = s.color; body.style.fontFamily = s.font; body.style.fontWeight = s.weight;
      if (m.name) {
        var name = document.createElement('div');
        name.textContent = m.name;
        name.style.cssText = 'font-size:.62em;font-weight:700;margin-bottom:.25em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
        name.style.color = s.nameColor;
        body.appendChild(name);
      }
      text.textContent = m.text;
      text.style.cssText = 'white-space:pre-line;display:-webkit-box;-webkit-box-orient:vertical;overflow:hidden;';
      body.appendChild(text);
      tail.style.cssText = 'position:absolute;bottom:0;width:0;height:0;border-style:solid;border-color:transparent;';
      tail.style.borderBottomColor = s.bubble;
      wrap.appendChild(tail); wrap.appendChild(body); box.appendChild(wrap);
      fit(wrap, body, text, tail, right);
      return wrap;
    }

    // A long message gets smaller letters, and if that is not enough it ends in an ellipsis.
    function fit(wrap, body, text, tail, right) {
      var room = (box.clientHeight - 2 * PAD) / s.max - GAP, size = s.size;
      function set() {
        body.style.fontSize = size + 'px'; body.style.padding = size * 0.5 + 'px ' + size * 0.7 + 'px'; body.style.borderRadius = size * 0.75 + 'px';
        body.style[right ? 'borderBottomRightRadius' : 'borderBottomLeftRadius'] = 0;  // the tail continues this corner
        var t = size * 0.42;
        body.style.marginLeft = right ? 0 : t + 'px'; body.style.marginRight = right ? t + 'px' : 0;
        tail.style.borderWidth = right ? '0 ' + 2 * t + 'px ' + 2 * t + 'px 0' : '0 0 ' + 2 * t + 'px ' + 2 * t + 'px';
        tail.style.left = right ? 'auto' : 0; tail.style.right = right ? 0 : 'auto';
      }
      set();
      if (room <= 0) return;
      while (wrap.offsetHeight > room && size > s.size * 0.5) { size = Math.max(s.size * 0.5, size - Math.max(1, s.size * 0.04)); set(); }
      if (wrap.offsetHeight > room) {
        var line = size * 1.25, extra = wrap.offsetHeight - text.offsetHeight;
        text.style.webkitLineClamp = String(Math.max(1, Math.floor((room - extra) / line)));
      }
    }

    function animate(node, frames, ms, easing, done) {
      if (still || !node.animate) { if (done) done(); return; }
      var a = node.animate(frames, { duration: ms, easing: easing, fill: 'backwards' });
      if (done) { a.onfinish = done; a.oncancel = done; }
    }

    // Changes the bubbles and lets the ones that stay slide to their new place.
    function rearrange(change) {
      var before = shown.map(function (b) { return [b, b.node.offsetTop]; });
      change();
      before.forEach(function (x) {
        var by = x[1] - x[0].node.offsetTop;
        if (by && x[0].node.parentNode === box && shown.indexOf(x[0]) >= 0) animate(x[0].node, [{ transform: 'translateY(' + by + 'px)' }, { transform: 'none' }], 420, 'cubic-bezier(.2,.8,.2,1)');
      });
    }

    function add(turn, m) {
      var right = s.side === 'right' || (s.side === 'alternate' && count % 2 === 1);
      count++;
      rearrange(function () {
        var node = bubble(m, right);
        shown.push({ id: turn.id, end: turn.end, node: node, sig: sig(m) });
        animate(node, [{ opacity: 0, transform: 'scale(.3)' }, { opacity: 1, transform: 'scale(1.04)', offset: 0.7 }, { opacity: 1, transform: 'none' }], 520, 'cubic-bezier(.2,.9,.3,1)');
      });
    }

    function drop(b) {
      rearrange(function () {
        var node = b.node, top = node.offsetTop, left = node.offsetLeft, w = node.offsetWidth;
        shown.splice(shown.indexOf(b), 1);
        // Out of the column, so the others can move while it fades.
        node.style.position = 'absolute'; node.style.margin = 0; node.style.top = top + 'px'; node.style.left = left + 'px'; node.style.width = w + 'px'; node.style.maxWidth = 'none';
        animate(node, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.85)' }], 320, 'ease-in', function () { if (node.parentNode) node.parentNode.removeChild(node); });
      });
    }

    function sig(m) { return m.name + '\u0001' + m.text; }

    function tick() {
      if (gone) return;
      var now = Date.now() + offset, byId = {};
      items.forEach(function (m) { byId[m.id] = m; });
      var due = turns(items, s, now, begun);
      shown.slice().forEach(function (b) {
        var m = byId[b.id];
        // Two turns of the same message right after each other are one long turn, unless starts are on hold.
        due.forEach(function (t) { if (t.id === b.id && t.end > b.end && !(t.again && hold)) b.end = t.end; });
        if (!m || m.text !== undefined && sig(m) !== b.sig || now >= b.end) drop(b);
      });
      due.forEach(function (t) {
        var key = t.id + '@' + t.start;
        if (refused[key] || shown.length >= s.max || shown.some(function (b) { return b.id === t.id; })) return;
        // A repeat is an automatic start: that waits while somebody speaks. An approval is by hand.
        if (t.again && hold) { refused[key] = true; return; }
        add(t, byId[t.id]);
      });
    }

    function drawStill() {
      box.innerHTML = ''; shown = []; count = 0;
      items.slice(-s.max).forEach(function (m) { add({ id: m.id, end: Infinity }, m); });
    }

    if (!still) timer = setInterval(tick, 250);

    return {
      // {items: [{id, at, name, text}] oldest first, now: clock of the server in ms, hold}
      update: function (d) {
        items = d.items || []; hold = !!d.hold;
        if (d.now) offset = d.now - Date.now();
        if (still) drawStill(); else tick();
      },
      setElement: function (next) { s = settings(next); if (still) drawStill(); },
      destroy: function () { gone = true; clearInterval(timer); if (box.parentNode) box.parentNode.removeChild(box); }
    };
  }

  root.ClaraMessages = { VERSION: VERSION, settings: settings, turns: turns, mount: mount };
})(window);
