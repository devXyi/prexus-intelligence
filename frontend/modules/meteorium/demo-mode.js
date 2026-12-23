/* Meteorium SCENARIO MODE · illustrative data layer
   Turn on:  meteorium.html?demo=1     Turn off: meteorium.html?demo=0
   Mocks /assets /alerts /health /risk/simulate in the browser (no backend, no API keys) and adds a
   "Risk Horizon" panel: pick an asset, drag the horizon year, read hazard probabilities and a seeded future.
   Existing globe / dashboard code is untouched. To remove: delete this file and its one <script> tag. */
(function () {
  'use strict';
  var LS = localStorage, q = new URLSearchParams(location.search);
  if (q.has('demo')) {
    if (q.get('demo') === '0') { LS.removeItem('prx_demo'); if ((LS.getItem('prx_token') || '').indexOf('eyJhbGciOiJub25lIn0') === 0) LS.removeItem('prx_token'); }
    else LS.setItem('prx_demo', '1');
  }
  if (LS.getItem('prx_demo') !== '1') return;
  if (!LS.getItem('prx_token')) LS.setItem('prx_token', 'eyJhbGciOiJub25lIn0.' + btoa(JSON.stringify({ sub: 'demo', name: 'Demo Operator', exp: 4102444800 })) + '.x');

  /* ── Illustrative portfolio (API shape the app normalises) · coordinates approximate ── */
  var now = new Date().toISOString();
  var DB = [
    { id: 'LKO-RET-001', name: 'Lulu Mall, Lucknow', type: 'Retail', country: 'India', cc: 'IND', city: 'Lucknow', latitude: 26.7706, longitude: 81.0001, value_mm: 290, composite_risk: .49, physical_risk: .58, transition_risk: .31, alerts: 1 },
    { id: 'KNP-LOG-002', name: 'Kanpur Cold-Chain Hub', type: 'Logistics', country: 'India', cc: 'IND', city: 'Kanpur', latitude: 26.4686, longitude: 80.2506, value_mm: 78, composite_risk: .57, physical_risk: .66, transition_risk: .42, alerts: 1 },
    { id: 'UKD-ENE-003', name: 'Alaknanda Hydro Plant', type: 'Energy', country: 'India', cc: 'IND', city: 'Srinagar, Uttarakhand', latitude: 30.2237, longitude: 78.7834, value_mm: 370, composite_risk: .67, physical_risk: .74, transition_risk: .35, alerts: 2 }
  ];
  var AL = [
    { alert_id: 'A-101', severity: 'critical', risk_score: .81, asset_id: 'UKD-ENE-003', asset_name: 'Alaknanda Hydro Plant', message: 'Glacial-melt inflow above 1-in-20 threshold; spillway stress rising', source: 'SIM-HYDRO', timestamp: now },
    { alert_id: 'A-102', severity: 'high', risk_score: .68, asset_id: 'KNP-LOG-002', asset_name: 'Kanpur Cold-Chain Hub', message: 'Heatwave advisory: 46°C forecast, cooling load at 94%', source: 'SIM-HEAT', timestamp: now },
    { alert_id: 'A-103', severity: 'elevated', risk_score: .52, asset_id: 'LKO-RET-001', asset_name: 'Lulu Mall, Lucknow', message: 'Gomti basin rainfall surge; drainage at 71% capacity', source: 'SIM-FLOOD', timestamp: now }
  ];

  /* ── Hazard model (nominal, uncalibrated): flood · heat · wildfire · drought ── */
  var HZ = ['Flood', 'Extreme heat', 'Wildfire', 'Drought'], HK = ['flood', 'heat', 'wildfire', 'drought'],
    B = [.04, .08, .02, .04], GR = [1, 1.8, 1.4, 1.1], D = [.08, .02, .06, .03],
    WT = { 'LKO-RET-001': [.45, .55, .05, .25], 'KNP-LOG-002': [.35, .8, .1, .35], 'UKD-ENE-003': [.85, .2, .3, .3] };
  function hash(s) { var h = 2166136261; s = String(s); for (var i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; }
  function rng(s) { return function () { s |= 0; s = s + 1831565813 | 0; var t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  function nz(r) { return Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(6.2832 * r()); }
  function W(a) { if (WT[a.id]) return WT[a.id]; var r = rng(hash(a.id || a.name)); return [0, 0, 0, 0].map(function () { return .1 + r() * .7; }); }
  function val(a) { return +(a.val != null ? a.val : a.value_mm) || 100; }
  function pr(w, h, y) { return Math.min(.6, B[h] * w[h] * (1 + GR[h] * 1.15 * (y - 2023) / 27)); }
  function ev1(v, w, h, r) { return v * D[h] * (.5 + w[h]) * Math.exp(.8 * nz(r) - .32); }
  function mc(a, Y) {
    var w = W(a), v = val(a), r = rng(hash(a.id) + Y), N = 2500, hz = [0, 0, 0, 0], fy = [], L = [], i, y, h, t, any, hs, c = 0;
    for (i = 0; i < Y - 2024; i++) fy.push(0);
    for (i = 0; i < N; i++) {
      t = 0; any = 0; hs = [0, 0, 0, 0];
      for (y = 2025; y <= Y; y++) for (h = 0; h < 4; h++) if (r() < pr(w, h, y)) { t += ev1(v, w, h, r); hs[h] = 1; if (!any) { any = 1; fy[y - 2025]++; } }
      L.push(t); for (h = 0; h < 4; h++) hz[h] += hs[h];
    }
    L.sort(function (x, z) { return x - z; });
    var cum = fy.map(function (n) { return (c += n) / N; });
    return { any: cum[cum.length - 1], hz: hz.map(function (n) { return n / N; }), cum: cum, mean: L.reduce(function (x, z) { return x + z; }, 0) / N, p90: L[N * .9 | 0] };
  }
  function future(a, Y, s) {
    var w = W(a), v = val(a), r = rng(hash(a.id) * 7 + s), ev = [], tot = 0, y, h, l;
    for (y = 2025; y <= Y; y++) for (h = 0; h < 4; h++) if (r() < pr(w, h, y)) { l = ev1(v, w, h, r); tot += l; ev.push([y, h, l]); }
    return { ev: ev, tot: tot };
  }
  function sim(p) {
    var h = Math.max(0, HK.indexOf(p.scenario)), w = (WT[p.asset_id] || [.4, .4, .4, .4])[h], Y = p.rcp_year || 2025, t = (Y - 2023) / 27,
      m = 1 + GR[h] * 1.15 * t, I = +p.intensity || .5, dur = +p.duration_days || 7, V = +p.value_usd_mm || 100,
      fr = Math.min(.85, [.16, .05, .12, .07][h] * (.3 + 1.4 * I) * Math.sqrt(m) * Math.sqrt(1 + dur / 30) * (.5 + w)),
      lam = B[h] * (.5 + w) * m * (1.25 - I);
    return {
      cost_impact: +(V * fr).toFixed(1),
      damage_label: fr < .02 ? 'Minor — operational disruption' : fr < .08 ? 'Moderate — partial asset damage' : fr < .2 ? 'Severe — major structural damage' : 'Catastrophic — asset largely lost',
      insurance_increase_pct: Math.round(6 + 110 * fr + 18 * t),
      probability_pct: Math.max(1, Math.min(97, Math.round(100 * (1 - Math.exp(-lam * Math.max(1, Y - 2024)))))),
      calibrated: false
    };
  }

  /* ── Network shims (only the 4 endpoints above; everything else passes through) ── */
  function route(u, o) {
    var m = ((o && o.method) || 'GET').toUpperCase(), j = function (b, s) { return new Response(JSON.stringify(b), { status: s || 200, headers: { 'Content-Type': 'application/json' } }); };
    if (/\/assets(\?|$)/.test(u)) { if (m === 'POST') { var n = {}; try { n = JSON.parse(o.body || '{}'); } catch (e) { } n.id = n.id || 'DEMO-' + (DB.length + 1); DB.push(n); return j(n, 201); } return j(DB); }
    if (/\/alerts(\?|$)/.test(u)) return j(AL);
    if (/\/health(\?|$)/.test(u)) return j({ status: 'ok', service: 'meteorium-demo' });
    return null;
  }
  var F = window.fetch;
  window.fetch = function (u, o) { var x = route(String((u && u.url) || u), o); return x ? Promise.resolve(x) : F.apply(this, arguments); };
  var XO = XMLHttpRequest.prototype.open, XS = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (m, u) { this._u = String(u); return XO.apply(this, arguments); };
  XMLHttpRequest.prototype.send = function (b) {
    if (!/\/risk\/simulate/.test(this._u || '')) return XS.apply(this, arguments);
    var x = this, body = {}; try { body = JSON.parse(b); } catch (e) { }
    setTimeout(function () { Object.defineProperty(x, 'responseText', { value: JSON.stringify(sim(body)) }); Object.defineProperty(x, 'status', { value: 200 }); if (x.onload) x.onload(); }, 900);
  };

  /* ── Risk Horizon panel ── */
  var css = '#mxd{position:fixed;right:12px;bottom:12px;width:332px;max-height:80vh;overflow:auto;z-index:60;background:rgba(2,9,18,.95);border:1px solid rgba(14,165,233,.28);border-radius:6px;font-size:10px;line-height:1.6;color:#7BA4C0;box-shadow:0 0 30px rgba(14,165,233,.14)}' +
    '@media(max-width:700px){#mxd{left:8px;right:8px;width:auto;bottom:8px;max-height:62vh}}' +
    '#mxd .h{display:flex;justify-content:space-between;padding:8px 10px;border-bottom:1px solid rgba(14,165,233,.12);cursor:pointer;letter-spacing:.16em;color:#0EA5E9}' +
    '#mxd .bd{padding:10px}#mxd.c .bd{display:none}#mxd.c .h{border-bottom:0}' +
    '.mxc{display:inline-block;padding:4px 7px;margin:0 4px 4px 0;border:1px solid rgba(14,165,233,.18);border-radius:3px;cursor:pointer}.mxc.on{border-color:#0EA5E9;color:#E0F0FF;background:rgba(14,165,233,.12)}' +
    '.mxb{height:4px;background:#122035;margin:2px 0 8px}.mxb i{display:block;height:100%}' +
    '.mxr{display:flex;justify-content:space-between;color:#E0F0FF}' +
    '#mxn{width:100%;margin-top:8px;padding:7px;background:rgba(14,165,233,.1);border:1px solid #0EA5E9;color:#E0F0FF;border-radius:3px;font:inherit;letter-spacing:.12em;cursor:pointer}';
  var root, cur = null, Y = 2025, seed = 1, cnt = -1;
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function $m(v) { return v >= 1000 ? '$' + (v / 1000).toFixed(1) + 'B' : '$' + v.toFixed(v < 10 ? 1 : 0) + 'M'; }
  function col(p) { return p >= .7 ? '#EF4444' : p >= .45 ? '#F97316' : p >= .25 ? '#0EA5E9' : '#10B981'; }
  function $(id) { return document.getElementById(id); }
  function chips() {
    var as = window.ASSETS || [];
    $('mxc').innerHTML = as.length ? as.map(function (a, i) { return '<span class="mxc' + (cur && cur.id === a.id ? ' on' : '') + '" data-i="' + i + '">' + esc(a.name) + '</span>'; }).join('') : 'Loading assets…';
  }
  function upd() {
    chips();
    if (!cur) { $('mxr').innerHTML = '<div>Select an asset (here or on the globe) to model its climate risk.</div>'; return; }
    var R = mc(cur, Y), F2 = future(cur, Y, seed), v = val(cur);
    $('mxl').textContent = Y;
    $('mxr').innerHTML = '<div style="color:#E0F0FF">' + esc(cur.name) + ' · ' + $m(v) + ' exposed</div>' +
      '<div style="margin:6px 0 2px;letter-spacing:.1em">P(≥1 DAMAGING EVENT BY ' + Y + ')</div><div style="font:34px \'Bebas Neue\',sans-serif;color:' + col(R.any) + '">' + Math.round(R.any * 100) + '%</div>' +
      R.hz.map(function (p, i) { return '<div class="mxr"><span>' + HZ[i] + '</span><span style="color:' + col(p) + '">' + Math.round(p * 100) + '%</span></div><div class="mxb"><i style="width:' + Math.round(p * 100) + '%;background:' + col(p) + '"></i></div>'; }).join('') +
      '<div class="mxr"><span>Expected loss to ' + Y + '</span><span>' + $m(R.mean) + '</span></div><div class="mxr"><span>Severe case (P90)</span><span style="color:#F59E0B">' + $m(R.p90) + '</span></div>';
    var c = $('mxs'), x = c.getContext('2d'), n = R.cum.length;
    x.clearRect(0, 0, 600, 96); x.strokeStyle = '#0EA5E9'; x.lineWidth = 3; x.beginPath();
    R.cum.forEach(function (p, i) { var px = i / Math.max(1, n - 1) * 592 + 4, py = 92 - p * 84; i ? x.lineTo(px, py) : x.moveTo(px, py); }); x.stroke();
    $('mxf').innerHTML = '<div style="margin:8px 0 2px;letter-spacing:.1em;color:#0EA5E9">ONE PLAUSIBLE FUTURE · ' + Y + ' (SEED ' + seed + ')</div>' +
      (F2.ev.length ? F2.ev.slice(0, 6).map(function (e) { return '<div class="mxr"><span>' + e[0] + ' · ' + HZ[e[1]] + '</span><span style="color:#EF4444">' + $m(e[2]) + '</span></div>'; }).join('') + (F2.ev.length > 6 ? '<div>+' + (F2.ev.length - 6) + ' more events</div>' : '') + '<div class="mxr" style="margin-top:3px"><span>Cumulative loss</span><span>' + $m(F2.tot) + '</span></div>' : '<div>No damaging events materialise in this draw.</div>');
  }
  function setYear(y, push) {
    Y = Math.max(2025, y); $('mxy').value = Y;
    var ts = $('tslider'); if (push && ts) { ts.value = Y; ts.dispatchEvent(new Event('input', { bubbles: true })); }
    upd();
  }
  function build() {
    var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
    root = document.createElement('div'); root.id = 'mxd';
    if (matchMedia('(max-width:1060px)').matches) root.classList.add('c');
    root.innerHTML = '<div class="h" id="mxh"><span>◢ RISK HORIZON</span><span><span style="color:#F59E0B">ILLUSTRATIVE</span> ▾</span></div><div class="bd"><div id="mxc"></div>' +
      '<div style="margin:6px 0;display:flex;gap:8px;align-items:center"><span>HORIZON</span><input id="mxy" type="range" min="2025" max="2050" value="2025" style="flex:1;accent-color:#0EA5E9"><b id="mxl" style="color:#E0F0FF">2025</b></div>' +
      '<div id="mxr"></div><canvas id="mxs" width="600" height="96" style="width:100%;height:48px;margin-top:6px"></canvas><div id="mxf"></div>' +
      '<button id="mxn">ROLL ANOTHER FUTURE</button><div style="margin-top:6px;color:#2A4A65">Illustrative scenario · <a href="?demo=0" style="color:#0EA5E9">exit</a></div></div>';
    document.body.appendChild(root);
    if (innerWidth < 700) root.classList.add('c');
    var toggle = $('mxh');
    toggle.tabIndex = 0;
    toggle.setAttribute('role', 'button');
    function indicate() {
      toggle.setAttribute('aria-expanded', String(!root.classList.contains('c')));
    }
    toggle.onclick = function () { root.classList.toggle('c'); indicate(); };
    toggle.onkeydown = function (ev) {
      if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); toggle.click(); }
    };
    indicate();
    $('mxy').oninput = function () { setYear(+this.value, true); };
    $('mxn').onclick = function () { seed++; upd(); };
    $('mxc').onclick = function (e) {
      var t = e.target.closest('.mxc'); if (!t) return; var a = (window.ASSETS || [])[+t.dataset.i]; if (!a) return;
      cur = a; try { window.STATE.simTarget = a; if (window.STATE.globe && window.STATE.globe.flyToAsset) window.STATE.globe.flyToAsset(a); } catch (e2) { }
      upd();
    };
    var ts = $('tslider'); if (ts) ts.addEventListener('input', function () { if (+ts.value !== Y) setYear(+ts.value, false); });
    setInterval(function () {
      var t = window.STATE && window.STATE.simTarget, as = window.ASSETS || [];
      if (t && (!cur || t.id !== cur.id)) { cur = t; upd(); }
      else if (as.length !== cnt) { cnt = as.length; if (!cur && as[0]) cur = as[0]; upd(); }
    }, 500);
    upd();
  }
  if (document.body) build(); else document.addEventListener('DOMContentLoaded', build);
})();
