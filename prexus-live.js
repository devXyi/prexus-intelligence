/* Prexus live risk simulation: drop-in module for index.html.
   Add before </body>:  <script src="prexus-live.js" defer></script>
   Inserts a "Live Simulation" section before #modules, adds nav/footer links,
   and fixes keyboard focus and low-contrast hero stat captions. */
(function () {
  'use strict';
  var anchor = document.getElementById('modules');
  if (!anchor) return;

  /* ---------- styles (reuse the site's tokens) ---------- */
  var st0 = document.createElement('style');
  st0.textContent = `
a:focus-visible,button:focus-visible,input:focus-visible{outline:1px solid var(--ice);outline-offset:3px}
.hero-stat-source{color:rgba(232,217,200,.36)}
.sim-section{padding:100px 0;background:radial-gradient(ellipse 60% 50% at 85% 0%,rgba(232,217,200,.03),transparent 55%),var(--deep);border-top:1px solid var(--wire-soft);border-bottom:1px solid var(--wire-soft)}
.sim-inner{max-width:1100px;margin:0 auto;padding:0 48px}
.sim-box{margin-top:48px;border:1px solid var(--wire);border-radius:4px;overflow:hidden;background:rgba(8,8,8,.72)}
.sim-grid{display:grid;grid-template-columns:minmax(0,1.55fr) minmax(300px,1fr)}
.sim-stage{position:relative;min-height:440px;border-right:1px solid var(--wire-soft)}
.sim-stage canvas{position:absolute;inset:0;width:100%;height:100%;display:block}
.sim-panel{padding:22px 24px;display:flex;flex-direction:column;gap:20px}
.sim-label{margin-bottom:10px;font:400 9px var(--f-data);letter-spacing:.14em;text-transform:uppercase;color:rgba(232,217,200,.42)}
.sim-seg{display:grid;grid-template-columns:repeat(3,1fr);border:1px solid var(--wire);border-radius:3px;overflow:hidden}
.sim-seg button{padding:10px 4px;background:none;border:0;border-right:1px solid var(--wire-soft);font:400 9.5px var(--f-data);letter-spacing:.06em;color:rgba(232,217,200,.5);transition:background .2s,color .2s}
.sim-seg button:last-child{border-right:0}
.sim-seg button:hover{color:var(--ice)}
.sim-seg button[aria-pressed=true]{background:rgba(232,217,200,.1);color:var(--ice)}
.sim-row{display:grid;grid-template-columns:1fr auto;align-items:baseline;gap:0 12px;margin-bottom:10px}
.sim-row label{font:400 10px var(--f-data);letter-spacing:.06em;color:rgba(232,217,200,.72)}
.sim-row output{min-width:3.4em;text-align:right;font:400 10px var(--f-data);color:var(--ice)}
.sim-row input{grid-column:1/-1}
.sim-year{display:flex;align-items:center;gap:12px}
.sim-year .sim-row{flex:1;margin:0}
.sim-play{flex:0 0 auto;width:36px;height:36px;display:grid;place-items:center;border:1px solid var(--wire);border-radius:50%;background:none;color:var(--ice);transition:border-color .2s,background .2s}
.sim-play:hover{border-color:rgba(232,217,200,.4);background:rgba(232,217,200,.06)}
input.sim-r{-webkit-appearance:none;appearance:none;width:100%;height:28px;margin:0;background:transparent;cursor:pointer}
input.sim-r::-webkit-slider-runnable-track{height:1px;background:var(--wire-strong)}
input.sim-r::-moz-range-track{height:1px;background:var(--wire-strong)}
input.sim-r::-webkit-slider-thumb{-webkit-appearance:none;width:14px;height:14px;margin-top:-7px;border:0;border-radius:50%;background:var(--ice);box-shadow:0 0 0 4px rgba(232,217,200,.1)}
input.sim-r::-moz-range-thumb{width:14px;height:14px;border:0;border-radius:50%;background:var(--ice);box-shadow:0 0 0 4px rgba(232,217,200,.1)}
.sim-reads{display:grid;grid-template-columns:repeat(4,1fr);border-top:1px solid var(--wire-soft)}
.sim-read{padding:18px 24px;border-right:1px solid var(--wire-soft)}
.sim-read:last-child{border-right:0}
.sim-read b{display:block;font:400 30px/1 var(--f-display);letter-spacing:.04em;color:var(--ice)}
.sim-read span{display:block;margin-top:6px;font:400 8px var(--f-data);letter-spacing:.14em;text-transform:uppercase;color:var(--muted)}
.sim-note{max-width:720px;margin-top:16px;font:300 13px/1.7 var(--f-serif);color:rgba(232,217,200,.4)}
@media(max-width:900px){
.sim-section{padding:64px 0}.sim-inner{padding:0 24px}
.sim-grid{grid-template-columns:1fr}
.sim-stage{min-height:320px;border-right:0;border-bottom:1px solid var(--wire-soft)}
.sim-reads{grid-template-columns:1fr 1fr}
.sim-read:nth-child(2){border-right:0}
.sim-read:nth-child(-n+2){border-bottom:1px solid var(--wire-soft)}
}`;
  document.head.appendChild(st0);

  /* ---------- markup ---------- */
  var H = [['Drought', 82], ['Heat stress', 74], ['Wildfire', 87], ['Flood', 20]];
  var rows = H.map(function (h, i) {
    return '<div class="sim-row"><label for="sim-h' + i + '">' + h[0] + '</label><output id="sim-h' + i + 'o">' + h[1] + '%</output>' +
      '<input class="sim-r" id="sim-h' + i + '" type="range" min="0" max="100" value="' + h[1] + '"></div>';
  }).join('');
  var PLAY = '<svg width="10" height="12" viewBox="0 0 10 12" aria-hidden="true"><path d="M0 0l10 6-10 6z" fill="currentColor"/></svg>';
  var PAUSE = '<svg width="10" height="12" viewBox="0 0 10 12" aria-hidden="true"><path d="M0 0h3.5v12H0zM6.5 0H10v12H6.5z" fill="currentColor"/></svg>';

  var sec = document.createElement('section');
  sec.className = 'sim-section';
  sec.id = 'simulation';
  sec.setAttribute('aria-labelledby', 'sim-h');
  sec.innerHTML = `<div class="sim-inner">
<div class="section-eyebrow">Live Simulation</div>
<h2 class="section-h2" id="sim-h">Run the Risk Engine<br/>In Your Browser</h2>
<p class="section-lead reveal">A scaled-down version of the Layer 5 Monte Carlo core. Set hazard intensity for one asset, choose a climate scenario and a horizon, and watch 10,000 loss draws settle into a distribution with its VaR and CVaR.</p>
<div class="sim-box reveal">
<div class="sim-grid">
<div class="sim-stage"><canvas id="sim-c" role="img" aria-label="Simulated loss distribution"></canvas></div>
<div class="sim-panel">
<div><div class="sim-label">Climate scenario</div>
<div class="sim-seg" id="sim-ssp"><button type="button" aria-pressed="false">SSP1-2.6</button><button type="button" aria-pressed="true">SSP2-4.5</button><button type="button" aria-pressed="false">SSP5-8.5</button></div></div>
<div><div class="sim-label">Horizon</div>
<div class="sim-year"><button type="button" class="sim-play" id="sim-play" aria-label="Play horizon"></button>
<div class="sim-row"><label for="sim-y">Year</label><output id="sim-yo">2050</output><input class="sim-r" id="sim-y" type="range" min="2025" max="2100" value="2050"></div></div></div>
<div><div class="sim-label">Hazard intensity today</div>${rows}</div>
</div></div>
<div class="sim-reads" role="group" aria-label="Simulation results">
<div class="sim-read"><b id="sr-e">–</b><span>Expected annual loss</span></div>
<div class="sim-read"><b id="sr-v">–</b><span>VaR 95%</span></div>
<div class="sim-read"><b id="sr-c">–</b><span>CVaR 95%</span></div>
<div class="sim-read"><b id="sr-a">–</b><span>Compound amplifier</span></div>
</div></div>
<p class="sim-note">Illustrative parameters on a single hypothetical asset, not client data or a forecast. The production engine applies the same method in compiled Rust (about 12 ms for 10,000 draws) with IPCC AR6-calibrated damage functions.</p>
</div>`;
  anchor.parentNode.insertBefore(sec, anchor);

  /* nav + footer links */
  function addLink(box, sel, cls) {
    var ref = box && box.querySelector(sel);
    if (!ref) return null;
    var a = document.createElement('a');
    a.href = '#simulation'; a.textContent = 'Simulation';
    if (cls) a.dataset.section = 'simulation';
    ref.parentNode.insertBefore(a, ref);
    return a;
  }
  addLink(document.querySelector('.nav-links'), 'a[data-section="modules"]', true);
  addLink(document.querySelector('.footer-links'), 'a[href="#modules"]', false);
  new IntersectionObserver(function (e) {
    if (!e[0].isIntersecting) return;
    document.querySelectorAll('.nav-links a[data-section]').forEach(function (l) {
      l.classList.toggle('active', l.dataset.section === 'simulation');
    });
  }, { threshold: 0.25 }).observe(sec);

  /* ---------- model ---------- */
  var N = 10000, B = 56, P = [], Z = new Float64Array(N), L = new Float64Array(N), S = new Float64Array(N);
  var cur = new Float64Array(B), tgt = new Float64Array(B);
  var K = [0.2, 0.55, 1.05], WT = [0.9, 0.7, 1, 0.8];
  var state = { ssp: 1, year: 2050, v: [82, 74, 87, 20] }, out = {}, xmax = 0.1;
  var reduce = window.matchMedia('(prefers-reduced-motion:reduce)').matches;

  (function seed() { /* fixed normals so sliders move the curve smoothly */
    var s = 1234567, i, u, v, m;
    function r() { s = s + 0x6D2B79F5 | 0; var t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }
    for (i = 0; i < N; i += 2) {
      u = r() || 1e-9; v = r(); m = Math.sqrt(-2 * Math.log(u));
      Z[i] = m * Math.cos(6.283185307 * v); Z[i + 1] = m * Math.sin(6.283185307 * v);
    }
  })();

  function model() {
    var f = 1 + K[state.ssp] * Math.pow((state.year - 2025) / 75, 1.3), i, j, mx = 0, base = 0.002, pair = 0;
    var h = state.v.map(function (x) { return Math.min(1, x / 100 * f); });
    for (i = 0; i < 4; i++) { base += 0.012 * WT[i] * h[i] * h[i]; mx = Math.max(mx, h[i]); }
    for (i = 0; i < 4; i++) for (j = i + 1; j < 4; j++) pair += Math.min(h[i], h[j]);
    var amp = Math.min(3.5, 1 + 0.6 * pair), mu = Math.min(0.9, base * amp), sg = 0.5 + 0.45 * mx, e = 0, x;
    for (i = 0; i < N; i++) { x = Math.min(1, mu * Math.exp(sg * Z[i] - sg * sg / 2)); L[i] = x; S[i] = x; e += x; }
    S.sort();
    var vi = Math.floor(0.95 * N), c = 0;
    for (i = vi; i < N; i++) c += S[i];
    out = { e: e / N, v: S[vi], c: c / (N - vi), a: amp, x99: S[Math.floor(0.995 * N)] };
  }

  /* ---------- canvas ---------- */
  var q = function (id) { return sec.querySelector('#' + id); };
  var cv = q('sim-c'), cx = cv.getContext('2d'), W = 0, Ht = 0;
  var pc = function (x) { return (x * 100).toFixed(1) + '%'; };
  var vis = false, raf = 0, last = 0;
  for (var n = 0; n < 150; n++) P.push({ k: Math.random() * N | 0, x: 20 + Math.random() * 300, y: Math.random() * 320, v: 0.8 + Math.random() * 1.4 });

  function size() {
    var r = cv.getBoundingClientRect(), d = Math.min(window.devicePixelRatio || 1, 2);
    W = r.width; Ht = r.height; cv.width = W * d; cv.height = Ht * d; cx.setTransform(d, 0, 0, d, 0, 0);
  }

  function marker(v, col, label, row, pl, pw, by) {
    var x = pl + Math.min(v / xmax, 1) * pw, right = x > W - 130;
    cx.strokeStyle = col; cx.lineWidth = 1; cx.setLineDash([3, 4]);
    cx.beginPath(); cx.moveTo(x, row + 6); cx.lineTo(x, by); cx.stroke(); cx.setLineDash([]);
    cx.fillStyle = col; cx.textAlign = right ? 'right' : 'left'; cx.textBaseline = 'middle';
    cx.fillText(label, x + (right ? -6 : 6), row);
  }

  function draw(dt) {
    if (!W || !out.v) return;
    var pl = 20, pr = 20, pt = 60, pb = 36, pw = W - pl - pr, ph = Ht - pt - pb, bw = pw / B, by = pt + ph, i;
    var vb = Math.floor(out.v / xmax * B), k = Math.min(1, 0.14 * dt);
    cx.clearRect(0, 0, W, Ht);
    for (i = 0; i < B; i++) {
      cur[i] += (tgt[i] - cur[i]) * k;
      var bh = cur[i] * ph * 0.9;
      cx.fillStyle = i >= vb ? 'rgba(245,158,11,.5)' : 'rgba(232,217,200,.24)';
      cx.fillRect(pl + i * bw + 0.5, by - bh, Math.max(1, bw - 1), bh);
    }
    if (!reduce) {
      for (i = 0; i < P.length; i++) {
        var p = P[i], tx = pl + Math.min(L[p.k] / xmax, 0.995) * pw;
        p.x += (tx - p.x) * Math.min(1, 0.1 * dt); p.y += p.v * dt;
        var b = Math.max(0, Math.min(B - 1, Math.floor((p.x - pl) / bw)));
        if (p.y >= by - cur[b] * ph * 0.9) {
          p.k = Math.random() * N | 0;
          p.x = pl + Math.min(L[p.k] / xmax, 0.995) * pw; p.y = pt - 14 - Math.random() * 30;
        }
        cx.fillStyle = 'rgba(232,217,200,' + 0.7 * Math.max(0, Math.min(1, (p.y - (pt - 20)) / 30)) + ')';
        cx.beginPath(); cx.arc(p.x, p.y, 1.5, 0, 6.2832); cx.fill();
      }
    }
    cx.font = '400 10px "Martian Mono", monospace';
    marker(out.v, 'rgba(232,217,200,.85)', 'VaR 95  ' + pc(out.v), 18, pl, pw, by);
    marker(out.c, 'rgba(245,158,11,.95)', 'CVaR 95  ' + pc(out.c), 36, pl, pw, by);
    cx.strokeStyle = 'rgba(232,217,200,.2)'; cx.beginPath(); cx.moveTo(pl, by + 0.5); cx.lineTo(W - pr, by + 0.5); cx.stroke();
    cx.fillStyle = 'rgba(232,217,200,.4)'; cx.textBaseline = 'alphabetic';
    cx.textAlign = 'left'; cx.fillText('0%', pl, by + 22);
    cx.textAlign = 'right'; cx.fillText(Math.round(xmax * 100) + '%', W - pr, by + 22);
    cx.textAlign = 'center'; cx.fillText('Annual loss, % of asset value', W / 2, by + 22);
  }

  function frame(t) {
    raf = 0;
    var dt = Math.min(3, (t - last) / 16.7) || 1; last = t;
    draw(dt);
    if (vis && !reduce) raf = requestAnimationFrame(frame);
  }
  function kick() { if (!raf && vis && !reduce) raf = requestAnimationFrame(frame); }

  function update() {
    model();
    xmax = Math.min(1, Math.max(0.04, out.x99 * 1.1));
    var c = new Float64Array(B), m = 1, i, b;
    for (i = 0; i < N; i++) { b = Math.floor(L[i] / xmax * B); if (b < B) c[b]++; }
    for (i = 0; i < B; i++) if (c[i] > m) m = c[i];
    for (i = 0; i < B; i++) tgt[i] = c[i] / m;
    q('sr-e').textContent = pc(out.e); q('sr-v').textContent = pc(out.v);
    q('sr-c').textContent = pc(out.c); q('sr-a').textContent = out.a.toFixed(2) + '×';
    cv.setAttribute('aria-label', 'Simulated loss distribution. Expected annual loss ' + pc(out.e) + ', VaR 95 ' + pc(out.v) + ', CVaR 95 ' + pc(out.c) + ', compound amplifier ' + out.a.toFixed(2) + ' times.');
    if (reduce) { cur.set(tgt); draw(0); } else kick();
  }

  /* ---------- controls ---------- */
  var yr = q('sim-y'), yo = q('sim-yo'), pb = q('sim-play'), yf = 2050, playing = false, pt0 = 0;
  pb.innerHTML = PLAY;

  H.forEach(function (_, i) {
    var el = q('sim-h' + i), o = q('sim-h' + i + 'o');
    el.addEventListener('input', function () { state.v[i] = +el.value; o.textContent = el.value + '%'; update(); });
  });
  var seg = q('sim-ssp').querySelectorAll('button');
  seg.forEach(function (b, i) {
    b.addEventListener('click', function () {
      state.ssp = i;
      seg.forEach(function (x, j) { x.setAttribute('aria-pressed', j === i ? 'true' : 'false'); });
      update();
    });
  });
  function setPlay(on) {
    playing = on; pb.innerHTML = on ? PAUSE : PLAY;
    pb.setAttribute('aria-label', on ? 'Pause horizon' : 'Play horizon');
    if (on) { if (yf >= 2100) yf = 2025; pt0 = 0; requestAnimationFrame(tick); }
  }
  function tick(ts) {
    if (!playing) return;
    if (!pt0) pt0 = ts;
    yf = Math.min(2100, yf + (ts - pt0) / 1000 * 7); pt0 = ts;
    yr.value = Math.round(yf); state.year = +yr.value; yo.textContent = state.year;
    update();
    if (yf >= 2100) setPlay(false); else requestAnimationFrame(tick);
  }
  yr.addEventListener('input', function () { yf = +yr.value; state.year = yf; yo.textContent = yf; setPlay(false); update(); });
  pb.addEventListener('click', function () { setPlay(!playing); });

  /* ---------- lifecycle ---------- */
  function onResize() { size(); draw(0); }
  if (window.ResizeObserver) new ResizeObserver(onResize).observe(cv); else window.addEventListener('resize', onResize);
  new IntersectionObserver(function (e) {
    vis = e[0].isIntersecting;
    if (vis) { size(); if (reduce) draw(0); else kick(); }
  }).observe(cv.parentNode);

  update();
})();
