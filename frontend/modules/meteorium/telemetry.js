/* Meteorium live telemetry.
   Reads NASA FIRMS, Open-Meteo and Copernicus ERA5 through the gateway's POST /telemetry,
   shows them in the Signals and Sources views and plots fire detections on the globe.
   Loaded from the bottom of demo-mode.js. Does nothing in demo mode. */
(function () {
  'use strict';
  if (localStorage.getItem('prx_demo') === '1') return;

  var MAX_ASSETS = 10, REFRESH_MS = 600000, POLL_MS = 15000, MAX_POLLS = 40;
  var places = {};              // key -> {name, lat, lon, data, error, busy, polls}
  var queue = [], running = false, fireDots = [], started = false;

  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function when(iso) { return iso ? esc(String(iso).slice(0, 16).replace('T', ' ')) + ' UTC' : '—'; }
  function all() { return Object.keys(places).map(function (k) { return places[k]; }); }
  function tag(status) {
    var m = { live: ['green', 'LIVE'], pending: ['amber', 'PENDING'], not_configured: ['amber', 'NOT SET UP'], error: ['red', 'ERROR'] }[status] || ['dim', 'NOT CHECKED'];
    return '<span class="tag ' + m[0] + '">' + m[1] + '</span>';
  }

  /* ── Fetching: one location at a time, to stay gentle on a small server ── */
  function load(p) {
    p.busy = true; draw();
    return fetch(API_BASE + '/telemetry', {
      method: 'POST', headers: authH(), body: JSON.stringify({ lat: p.lat, lon: p.lon }),
      signal: AbortSignal.timeout(90000)
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        // The gateway reports errors as {error}; the data engine as {detail}.
        if (r.status === 401 && d.error) { handleExpired(); return; }
        if (r.status === 401) throw new Error('Data engine rejected the gateway. ENGINE_SECRET must match on both Render services.');
        if (!r.ok) throw new Error(d.error || d.detail || 'HTTP ' + r.status);
        p.data = d; p.error = null;
      });
    }).catch(function (e) {
      p.error = e && e.name === 'TimeoutError' ? 'No answer in 90 s. The server may still be waking up.' : (e && e.message) || 'Request failed';
    }).then(function () {
      p.busy = false;
      // ERA5 jobs queue on the Copernicus side, so check back for a while.
      if (p.data && p.data.era5 && p.data.era5.status === 'pending' && p.polls < MAX_POLLS) {
        p.polls++;
        setTimeout(function () { enqueue(p); }, POLL_MS);
      }
      plot(); draw();
    });
  }
  function enqueue(p, first) {
    if (queue.indexOf(p) < 0) queue[first ? 'unshift' : 'push'](p);
    pump();
  }
  function pump() {
    if (running || !queue.length) return;
    running = true;
    var done = function () { running = false; pump(); };
    load(queue.shift()).then(done, done);
  }

  function syncAssets() {
    var keep = {};
    (window.ASSETS || []).slice(0, MAX_ASSETS).forEach(function (a) {
      if (!a.lat && !a.lon) return;
      var k = 'asset:' + a.id;
      keep[k] = 1;
      if (!places[k] || places[k].lat !== a.lat || places[k].lon !== a.lon) places[k] = { name: a.name, lat: a.lat, lon: a.lon, polls: 0 };
    });
    Object.keys(places).forEach(function (k) { if (k.indexOf('asset:') === 0 && !keep[k]) delete places[k]; });
  }
  function refresh() {
    syncAssets();
    all().forEach(function (p) { p.polls = 0; enqueue(p); });
  }
  function start() {
    refresh();
    if (started) return;
    started = true;
    setInterval(function () { if (!document.hidden) refresh(); }, REFRESH_MS);
  }

  /* ── Globe: one marker per FIRMS detection ── */
  function plot() {
    var g = window.STATE && STATE.globe;
    if (!g || !g.viewer || !window.Cesium) return;
    try {
      fireDots.forEach(function (e) { g.viewer.entities.remove(e); });
      fireDots = [];
      var seen = {};
      all().forEach(function (p) {
        var f = p.data && p.data.firms;
        ((f && f.fires) || []).forEach(function (x) {
          var id = x.lat + ',' + x.lon + ',' + x.acquired;
          if (seen[id]) return;
          seen[id] = 1;
          fireDots.push(g.viewer.entities.add({
            position: Cesium.Cartesian3.fromDegrees(x.lon, x.lat),
            point: { pixelSize: 8, color: Cesium.Color.ORANGERED, outlineColor: Cesium.Color.YELLOW, outlineWidth: 1, disableDepthTestDistance: 2000000 }
          }));
        });
      });
      g.viewer.scene.requestRender();
    } catch (e) { console.warn('[telemetry] globe markers:', e); }
  }

  /* ── Views ── */
  function fireText(f) {
    if (f.status !== 'live') return esc(f.error);
    var failed = Object.keys(f.instruments || {}).filter(function (k) { return f.instruments[k] !== 'ok'; });
    var note = failed.length ? ' Not answering: ' + esc(failed.join(', ')) + '.' : '';
    if (!f.count) return 'No detections within ' + f.radius_km + ' km in the last 2 days. Checked ' + when(f.fetched_at) + '.' + note;
    return '<b style="color:#F97316">' + f.count + ' detections</b> within ' + f.radius_km + ' km · nearest ' + f.nearest_km + ' km · peak ' + f.max_frp_mw + ' MW · latest ' + when(f.latest_acquired) + '.' + note;
  }
  function weatherText(w) {
    if (w.status !== 'live') return esc(w.error);
    var v = {};
    (w.readings || []).forEach(function (r) { v[r.variable] = r; });
    var out = [];
    var t = v.temp_anomaly_c && v.temp_anomaly_c.detail, rain = v.precip_anomaly_pct && v.precip_anomaly_pct.detail;
    if (t && t.today_mean_c != null) out.push('today ' + esc(t.today_mean_c) + ' °C');
    if (rain && rain.week_mm != null) out.push('7-day rain ' + esc(rain.week_mm) + ' mm');
    if (v.wind_speed_ms) out.push('wind ' + esc(v.wind_speed_ms.value) + ' m/s');
    if (v.drought_index) out.push('drought index ' + Number(v.drought_index.value).toFixed(2));
    if (v.heat_stress_prob_7d) out.push('heat stress ' + Math.round(v.heat_stress_prob_7d.value * 100) + '%');
    return out.join(' · ') || 'Received, no readings for this point.';
  }
  function era5Text(e) {
    if (e.status === 'pending') return 'Job queued at Copernicus. This updates by itself.';
    if (e.status !== 'live') return esc(e.error);
    return esc(e.period.start) + ' to ' + esc(e.latest_date) + ': mean ' + e.temp_mean_c + ' °C · max ' + e.temp_max_c + ' °C · rain ' + (e.precip_total_mm == null ? '—' : e.precip_total_mm + ' mm') + ' · peak wind ' + (e.wind_max_ms == null ? '—' : e.wind_max_ms + ' m/s') + '. Reanalysis, about 5 days behind.';
  }
  function row(name, status, text) {
    return '<div style="margin-bottom:9px">' + tag(status) + ' <b style="color:var(--ice)">' + name + '</b><div>' + text + '</div></div>';
  }
  function card(p, i) {
    var d = p.data, h = '';
    if (p.busy && !d) h += '<div>Fetching… the first request can take a minute while the server wakes.</div>';
    if (p.error) h += row('Request', 'error', esc(p.error));
    if (d) h += row('NASA FIRMS', d.firms.status, fireText(d.firms)) + row('Open-Meteo', d.weather.status, weatherText(d.weather)) + row('Copernicus ERA5', d.era5.status, era5Text(d.era5));
    return '<div class="panel" style="margin-top:10px"><div class="ph"><div class="pt">' + esc(p.name) + '</div>' +
      '<button type="button" data-fly="' + i + '" class="tag cobalt" style="cursor:pointer">Show on globe</button></div>' +
      '<div style="padding:10px 14px;font-size:10px;line-height:1.7;color:var(--steel)">' + (h || 'Waiting in queue…') + '</div></div>';
  }
  function ordered() {   // locations checked by hand first, newest on top
    var keys = Object.keys(places);
    var custom = keys.filter(function (k) { return k.indexOf('pt:') === 0; }).reverse();
    return custom.concat(keys.filter(function (k) { return k.indexOf('asset:') === 0; })).map(function (k) { return places[k]; });
  }
  function sourceRows() {
    var out = [['NASA FIRMS VIIRS / MODIS', 'firms'], ['Open-Meteo', 'weather'], ['Copernicus ERA5 (CDS)', 'era5']].map(function (s) {
      var blocks = all().map(function (p) { return p.data && p.data[s[1]]; }).filter(Boolean);
      var live = blocks.filter(function (b) { return b.status === 'live'; });
      var status = live.length ? 'live' : blocks[0] && blocks[0].status;
      var note = live.length ? live.length + ' of ' + blocks.length + ' locations answering'
        : blocks[0] ? esc(blocks[0].error || 'Waiting for Copernicus') : 'Open Signals to check a location';
      return row(s[0], status, note);
    }).join('');
    return out + '<div style="margin-top:4px;color:var(--ghost)">Sentinel Hub, Planet Labs and CMIP6 are not connected. Carbon Monitor feeds risk scoring only; its status is not shown here.</div>';
  }
  function draw() {
    try {
      var cards = $('tm-cards'), sources = $('tm-sources'), chip = $('tm-chip'), list = ordered();
      if (cards) cards.innerHTML = list.length ? list.map(card).join('') : '<div class="panel" style="margin-top:10px"><div style="padding:14px;font-size:10px;color:var(--steel)">No assets yet. Add one, or check any location above.</div></div>';
      if (sources) sources.innerHTML = sourceRows();
      if (chip) {
        var fires = {}, any = false, busy = false;
        list.forEach(function (p) {
          busy = busy || p.busy;
          var f = p.data && p.data.firms;
          if (f && f.status === 'live') { any = true; f.fires.forEach(function (x) { fires[x.lat + ',' + x.lon + ',' + x.acquired + ',' + x.instrument] = 1; }); }
        });
        var failed = list.some(function (p) { return p.error || (p.data && p.data.firms.status !== 'live'); });
        chip.textContent = any ? 'NASA FIRMS · ' + Object.keys(fires).length + ' detections nearby' : busy ? 'NASA FIRMS · checking…' : failed ? 'NASA FIRMS · not available, tap for why' : 'LIVE TELEMETRY';
      }
    } catch (e) { console.warn('[telemetry] draw:', e); }
  }

  function buildSignals(el) {
    var box = 'background:var(--clo);border:1px solid var(--whi);color:var(--ice);border-radius:3px;padding:8px;font-family:inherit';
    el.innerHTML = '<div class="panel"><div class="ph"><div class="pt">Live Telemetry</div><button type="button" id="tm-refresh" class="tag cobalt" style="cursor:pointer">Refresh</button></div>' +
      '<div style="padding:10px 14px;display:flex;flex-wrap:wrap;gap:6px">' +
      '<input id="tm-lat" inputmode="decimal" placeholder="Latitude" style="' + box + ';flex:1;min-width:100px;font-size:16px">' +
      '<input id="tm-lon" inputmode="decimal" placeholder="Longitude" style="' + box + ';flex:1;min-width:100px;font-size:16px">' +
      '<button type="button" id="tm-check" style="' + box + ';cursor:pointer;font-size:10px">CHECK LOCATION</button>' +
      '<div id="tm-msg" style="width:100%;font-size:10px;color:var(--amber)"></div></div></div><div id="tm-cards"></div>';
    $('tm-refresh').onclick = refresh;
    $('tm-check').onclick = function () {
      var lat = Number($('tm-lat').value.trim() || NaN), lon = Number($('tm-lon').value.trim() || NaN);
      if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) { $('tm-msg').textContent = 'Enter a latitude from -90 to 90 and a longitude from -180 to 180.'; return; }
      $('tm-msg').textContent = '';
      var k = 'pt:' + lat.toFixed(3) + ',' + lon.toFixed(3);
      places[k] = places[k] || { name: lat.toFixed(3) + ', ' + lon.toFixed(3), lat: lat, lon: lon };
      places[k].polls = 0;
      enqueue(places[k], true);
      draw();
    };
    $('tm-cards').onclick = function (ev) {
      var b = ev.target.closest('[data-fly]');
      var p = b && ordered()[+b.getAttribute('data-fly')];
      if (!p) return;
      navigate('globe');
      if (STATE.globe && STATE.globe.flyToAsset) STATE.globe.flyToAsset(p, 500000);
      setTimeout(plot, 500);
    };
    syncAssets();
    all().forEach(function (p) { if (!p.data && !p.busy) enqueue(p); });
    draw();
  }
  function buildSources(el) {
    el.innerHTML = '<div class="panel"><div class="ph"><div class="pt">Data Source Registry</div></div><div id="tm-sources" style="padding:12px 14px;font-size:10px;line-height:1.7;color:var(--steel)"></div></div>';
    draw();
  }

  /* ── API health: a sleeping free-tier server needs far longer than 5 s ── */
  function setApi(dot, label, mode) {
    if ($('api-dot')) $('api-dot').className = 'sd ' + dot;
    if ($('api-lbl')) $('api-lbl').textContent = label;
    if ($('rp-dot')) $('rp-dot').className = 'sd ' + dot;
    if ($('rp-mode')) $('rp-mode').textContent = mode;
  }
  function checkAPI(attempt) {
    attempt = typeof attempt === 'number' ? attempt : 1;
    if (!STATE.apiOnline) setApi('warn', attempt === 1 ? 'CONNECTING' : 'WAKING SERVER', 'CONNECTING');
    fetch(API_BASE + '/health', { signal: AbortSignal.timeout(attempt === 1 ? 10000 : 45000) })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        STATE.apiOnline = true;
        setApi('live', 'API ONLINE', 'LIVE');
      })
      .catch(function () {
        if (attempt < 4) { setTimeout(function () { checkAPI(attempt + 1); }, 4000); return; }
        STATE.apiOnline = false;
        setApi('warn', 'API UNREACHABLE', 'UNREACHABLE');
      });
  }

  function addChip() {
    var host = $('globe-view');
    if (!host || $('tm-chip')) return;
    var css = document.createElement('style');
    css.textContent = '#tm-chip{position:absolute;top:10px;left:50%;transform:translateX(-50%);z-index:20;white-space:nowrap;background:rgba(2,9,18,.94);border:1px solid var(--whi);color:var(--ice);border-radius:3px;padding:7px 11px;font-family:inherit;font-size:9px;letter-spacing:.1em;cursor:pointer}' +
      /* The page has no phone layout: the side panels squeeze the middle column to nothing. */
      '@media(max-width:760px){#tm-chip{position:fixed;top:auto;bottom:12px;z-index:150;padding:11px 14px}' +
      '#panel-signals.view-panel.active,#panel-sources.view-panel.active{position:fixed;top:44px;left:52px;right:0;bottom:0;z-index:150;background:#030b14}}';
    document.head.appendChild(css);
    if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
    var b = document.createElement('button');
    b.id = 'tm-chip'; b.type = 'button'; b.textContent = 'LIVE TELEMETRY';
    b.onclick = function () { navigate('signals'); };
    host.appendChild(b);
  }

  /* Swap in the live versions of the page's functions before its load handler runs. */
  function install() {
    var loadAssets = window.loadAssets;
    window.loadAssets = function (cb) {
      return loadAssets(function () { if (cb) cb.apply(this, arguments); start(); });
    };
    window.buildSignals = buildSignals;
    window.buildSources = buildSources;
    window.checkAPI = checkAPI;
    addChip();
    if (window.STATE && STATE.assetsLoaded) { checkAPI(); start(); }   // page already booted
    if (window.STATE && (STATE.view === 'signals' || STATE.view === 'sources')) navigate(STATE.view);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install);
  else install();
})();
