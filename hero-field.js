/* Hero character field: a lit grid of monospace glyphs behind the hero.
   - Moving the mouse over empty space brings in a soft glow that trails the
     cursor and slowly shifts hue (blue → violet → magenta). It lights the glyphs.
   - When the cursor rests, nearby glyphs fly in, scramble (amber) and settle
     into a two-line white phrase centred on the cursor.
   - After a few seconds the glow goes out and the phrase scatters into glyphs.
     Nothing returns until the mouse moves again.
   - Only a real mouse starts it. Touch screens, and a page loaded under a
     resting cursor, show just the still grid. Over the copy or the photo
     nothing happens.
   - prefers-reduced-motion: a still grid, no glow, no phrases.            */
(() => {
  const hero = document.getElementById('hero'), cv = document.getElementById('hero-field');
  if (!hero || !cv) return;
  const ctx = cv.getContext('2d'), reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const vis = document.getElementById('hero-visual');
  if (vis && !reduce) vis.classList.add('entering');

  // Two short lines each. Keep every line under ~20 characters.
  const PHRASES = [
    ['fast sites', 'sell more'],
    ['back up first,', 'then update'],
    ['white screen?', "I'll fix it"],
    ['fewer plugins,', 'more speed'],
    ['secure the login,', 'sleep better'],
    ['fixed today,', 'not someday'],
    ['a slow site', 'costs sales'],
    ['updates done', 'without drama'],
    ['monthly care,', 'zero surprises'],
    ['clean code,', 'happy clients'],
  ];
  const CH = '<>/{}[]();=+*#$_.:-|~!?%&@^0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const T = { rest: 230, gather: 760, hold: 2400, out: 900 };

  const pick = () => CH[Math.random() * CH.length | 0];
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const lerp = (a, b, k) => a + (b - a) * k;
  const easeOut = k => 1 - Math.pow(1 - k, 3);

  let W = 0, H = 0, cell = 28, cols = 0, rows = 0, cw = 8, fs = 13, lh = 18, R = 240, RG = 300;
  let grid = [], mask = [], copyRects = [], visRect = null, small = false;
  let L = 0, Lt = 0, state = 'idle', st = 0, idleAt = 0, phrase = null, clearBox = null, clearUntil = 0;
  let quiet = false, parts = [], pi = Math.random() * PHRASES.length | 0, hue = 250;
  const P = { x: 0, y: 0, has: false, mouseAt: -1, moveAt: -1e9, armX: -1e4, armY: -1e4 };
  const lag = [{ x: 0, y: 0, k: .32, w: .55 }, { x: 0, y: 0, k: .15, w: .35 }, { x: 0, y: 0, k: .07, w: .25 }];

  // ---------- layout ----------
  function rel(el) {
    const h = hero.getBoundingClientRect(), r = el.getBoundingClientRect();
    return { l: r.left - h.left, t: r.top - h.top, r: r.right - h.left, b: r.bottom - h.top };
  }
  function layout() {
    copyRects = [...hero.querySelectorAll('.hero-copy > *')].map(rel);
    visRect = vis ? rel(vis) : null;
    mask = new Float32Array(cols * rows);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const x = c * cell + cell / 2, y = r * cell + cell / 2;
      let m = 1;
      for (const b of copyRects) if (x > b.l - cell / 2 && x < b.r + cell / 2 && y > b.t - cell / 2 && y < b.b + cell / 2) { m = .22; break; }
      if (y < 92) m *= .45;
      mask[r * cols + c] = m;
    }
    quiet = false;
  }
  function size() {
    const r = hero.getBoundingClientRect(), dpr = Math.min(devicePixelRatio || 1, 2);
    W = r.width; H = r.height; small = W < 820;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    cell = W < 700 ? 24 : 28; fs = W < 700 ? 12 : 13; lh = fs + 6; R = W < 700 ? 170 : 240; RG = W < 700 ? 210 : 300;
    cols = Math.ceil(W / cell); rows = Math.ceil(H / cell);
    ctx.font = `500 ${fs}px "IBM Plex Mono",Menlo,Consolas,monospace`;
    cw = ctx.measureText('0').width;
    grid = Array.from({ length: cols * rows }, () => ({ c: pick(), on: Math.random() < .6, b: .7 + Math.random() * .6 }));
    layout();
    quiet = false;
    if (reduce) draw(0);
  }

  const inside = (x, y, b, m = 0) => x > b.l - m && x < b.r + m && y > b.t - m && y < b.b + m;
  // Where the glow may live: below the header, off the photo, and (on desktop) off the copy.
  function fieldOK(x, y) {
    if (y < 92 || x < 0 || x > W || y > H) return false;
    if (visRect && inside(x, y, visRect, 14)) return false;
    if (!small) for (const b of copyRects) if (inside(x, y, b, 14)) return false;
    return true;
  }
  function boxHits(b) {
    if (b.l < 8 || b.r > W - 8 || b.t < 96 || b.b > H - 8) return true;
    for (const k of copyRects.concat(visRect ? [visRect] : []))
      if (b.l < k.r + 10 && b.r > k.l - 10 && b.t < k.b + 10 && b.b > k.t - 10) return true;
    return false;
  }
  function phraseBox(lines, cx, cy) {
    const w = Math.max(...lines.map(s => s.length)) * cw, h = lh * lines.length;
    return { l: cx - w / 2 - cell / 2, r: cx + w / 2 + cell / 2, t: cy - h / 2 - cell / 2, b: cy + h / 2 + cell / 2 };
  }

  // ---------- phrase life cycle ----------
  function startPhrase(t) {
    const lines = PHRASES[pi % PHRASES.length];
    const w = Math.max(...lines.map(s => s.length)) * cw;
    const cx = clamp(P.x, w / 2 + 16, W - w / 2 - 16), cy = P.y;
    const box = phraseBox(lines, cx, cy);
    state = 'gather'; st = t;
    if (boxHits(box)) { phrase = { px: P.x, py: P.y }; return; } // no room: glow only
    pi++;
    phrase = { px: P.x, py: P.y, cx, cy };
    clearBox = box; clearUntil = Infinity;
    lines.forEach((line, i) => {
      const x0 = cx - line.length * cw / 2, ty = cy + (i - (lines.length - 1) / 2) * lh;
      [...line].forEach((ch, k) => {
        if (ch === ' ') return;
        const a = Math.random() * Math.PI * 2, d = 50 + Math.random() * 120;
        const tx = x0 + k * cw + cw / 2;
        parts.push({ ch, g: pick(), flip: 0, mode: 'in', sx: tx + Math.cos(a) * d, sy: ty + Math.sin(a) * d * .8,
          tx, ty, x: 0, y: 0, vx: 0, vy: 0, t0: t + Math.random() * 170, dur: 430 + Math.random() * 140, out: 0 });
      });
    });
  }
  function scatter(t, keepGlow) {
    for (const p of parts) if (p.mode !== 'out') {
      const dx = p.x - (phrase && phrase.cx || p.x), dy = p.y - (phrase && phrase.cy || p.y);
      const a = Math.atan2(dy + (Math.random() - .5) * 20, dx + (Math.random() - .5) * 40), v = 70 + Math.random() * 170;
      p.mode = 'out'; p.out = t + Math.random() * 120; p.vx = Math.cos(a) * v; p.vy = Math.sin(a) * v;
    }
    clearUntil = t + 450;
    phrase = null;
    if (keepGlow) { state = 'roam'; st = t; } else { state = 'fade'; st = t; }
  }

  // ---------- per frame ----------
  let lastT = 0;
  function update(t) {
    const dt = Math.min(.05, (t - lastT) / 1000 || 0); lastT = t;
    hue = 262 + 38 * Math.sin(t * .0006);
    const ok = P.has && fieldOK(P.x, P.y), moving = t - P.moveAt < 120;

    if (state === 'idle') {
      Lt = 0;
      if (ok && moving && Math.hypot(P.x - P.armX, P.y - P.armY) > 24) { state = 'roam'; st = t; }
    } else if (state === 'roam') {
      Lt = ok ? 1 : 0;
      if (!ok && L < .03) { state = 'idle'; idleAt = t; P.armX = -1e4; }
      else if (ok && !moving && t - P.moveAt > T.rest && L > .4) startPhrase(t);
    } else if (state === 'gather' || state === 'hold') {
      Lt = 1;
      if (!ok || Math.hypot(P.x - phrase.px, P.y - phrase.py) > 60) scatter(t, ok);
      else if (state === 'gather' && t - st > T.gather) { state = 'hold'; st = t; }
      else if (state === 'hold' && t - st > T.hold) scatter(t, false);
    } else if (state === 'fade') {
      Lt = 0;
      if (t - st > T.out) { state = 'idle'; idleAt = t; P.armX = P.x; P.armY = P.y; }
    }

    L += (Lt - L) * (Lt > L ? .14 : .2);
    if (L < .02 && Lt > 0) for (const g of lag) { g.x = P.x; g.y = P.y; }
    for (const g of lag) { g.x += (P.x - g.x) * g.k; g.y += (P.y - g.y) * g.k; }

    for (const p of parts) {
      if (t > p.flip) { p.g = pick(); p.flip = t + 45 + Math.random() * 40; }
      if (p.mode === 'in') {
        const k = easeOut(clamp((t - p.t0) / p.dur, 0, 1));
        p.x = lerp(p.sx, p.tx, k); p.y = lerp(p.sy, p.ty, k);
      } else if (t > p.out) {
        p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= .96; p.vy *= .96;
      }
    }
    parts = parts.filter(p => p.mode === 'in' || t < p.out + 750);
  }

  function draw(t) {
    ctx.clearRect(0, 0, W, H);
    // glow, trailing the cursor
    if (L > .004) {
      ctx.globalCompositeOperation = 'screen';
      lag.forEach((g, i) => {
        const r = RG * (.85 + i * .12), a = g.w * L;
        const gr = ctx.createRadialGradient(g.x, g.y, 0, g.x, g.y, r);
        gr.addColorStop(0, `hsla(${hue},90%,66%,${Math.min(1, .95 * a).toFixed(3)})`);
        gr.addColorStop(.35, `hsla(${hue},85%,56%,${(.45 * a).toFixed(3)})`);
        gr.addColorStop(.7, `hsla(${hue},80%,48%,${(.12 * a).toFixed(3)})`);
        gr.addColorStop(1, `hsla(${hue},80%,50%,0)`);
        ctx.fillStyle = gr; ctx.fillRect(g.x - r, g.y - r, 2 * r, 2 * r);
      });
      ctx.globalCompositeOperation = 'source-over';
    }
    // glyph grid, lit by the bottom light and the glow
    ctx.font = `500 ${fs}px "IBM Plex Mono",Menlo,Consolas,monospace`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const gx = lag[1].x, gy = lag[1].y, cb = t < clearUntil ? clearBox : null;
    for (let r = 0; r < rows; r++) {
      const y = r * cell + cell / 2, yk = clamp((y / H - .4) / .6, 0, 1), amb = .03 + .2 * yk * yk;
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c, g = grid[i];
        if (!g.on) continue;
        const x = c * cell + cell / 2;
        if (cb && inside(x, y, cb)) continue;
        let cl = 0;
        if (L > .004) { const d = Math.hypot(x - gx, y - gy); if (d < R) cl = L * Math.pow(1 - d / R, 1.4); }
        const a = Math.min(.95, (amb + cl * .9) * g.b) * mask[i];
        if (a < .02) continue;
        ctx.fillStyle = cl > amb ? `hsla(${hue | 0},70%,${(78 + cl * 18) | 0}%,${a.toFixed(3)})` : `rgba(188,178,255,${a.toFixed(3)})`;
        ctx.fillText(g.c, x, y);
      }
    }
    // phrase particles
    for (const p of parts) {
      let a, col, ch;
      if (p.mode === 'in') {
        const age = t - p.t0;
        if (age < -120) continue;
        const k = clamp(age / p.dur, 0, 1);
        a = .3 + .7 * k;
        if (age < p.dur) { ch = p.g; col = `hsla(${hue | 0},85%,78%,`; }
        else if (age < p.dur + 260) { ch = age < p.dur + 110 ? p.g : p.ch; col = 'rgba(255,181,71,'; }
        else { ch = p.ch; col = 'rgba(250,248,242,'; }
      } else {
        a = t < p.out ? 1 : Math.max(0, 1 - (t - p.out) / 750);
        ch = p.g; col = `hsla(${hue | 0},85%,76%,`;
      }
      if (a < .02) continue;
      ctx.fillStyle = col + a.toFixed(3) + ')';
      ctx.fillText(ch, p.x, p.y);
    }
  }

  // ---------- loop and events ----------
  let raf = 0, last = 0, running = false;
  function loop(t) {
    raf = requestAnimationFrame(loop);
    if (t - last < 30) return; last = t;
    update(t);
    const busy = L > .004 || parts.length || state !== 'idle';
    if (busy || !quiet) draw(t);
    quiet = !busy;
  }
  function start() { if (!running && !reduce) { running = true; raf = requestAnimationFrame(loop); } }
  function stop() { running = false; cancelAnimationFrame(raf); }

  const touchOnly = matchMedia('(hover: none)').matches;
  let seen = null;
  addEventListener('pointermove', e => {
    if ((e.pointerType !== 'mouse' && e.pointerType !== 'pen') || touchOnly) return;
    const r = hero.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    const now = performance.now();
    // Browsers send a move event when a page loads under a resting cursor: only a real move counts.
    if (!seen) { seen = { x: e.clientX, y: e.clientY }; return; }
    if (P.mouseAt < 0 && Math.hypot(e.clientX - seen.x, e.clientY - seen.y) < 3) return;
    if (P.has && Math.hypot(x - P.x, y - P.y) > 1.5) P.moveAt = now;
    if (P.mouseAt < 0) P.moveAt = now;
    P.x = x; P.y = y; P.has = true; P.mouseAt = now;
  }, { passive: true });
  // Mouse leaves the window: the glow goes out and any phrase scatters.
  document.addEventListener('mouseout', e => { if (!e.relatedTarget) { P.has = false; P.mouseAt = -1; seen = null; } });
  let rz; addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(size, 120); });
  new IntersectionObserver(([en]) => en.isIntersecting ? start() : stop()).observe(hero);
  document.addEventListener('visibilitychange', () => document.hidden ? stop() : start());
  const go = () => { size(); start(); setTimeout(layout, 900); };
  (document.fonts && document.fonts.load) ? document.fonts.load('500 13px "IBM Plex Mono"').then(go, go) : go();
})();
