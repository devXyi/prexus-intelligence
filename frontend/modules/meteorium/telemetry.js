/* Meteorium live telemetry.
   Reads NASA FIRMS, Open-Meteo and Copernicus ERA5 through the gateway's POST /api/v1/observations,
   shows them in the Signals and Sources views and plots fire detections on the globe.
   Loaded by meteorium.html. No external telemetry requests in demo mode. */
(function () {
  'use strict';
  if (window.METEORIUM_DEMO) return;

  var MAX_PLACES = 10, REFRESH_MS = 600000, POLL_MS = 15000, MAX_POLLS = 40;
  var places = {};              // key -> {name, lat, lon, data, error, busy, polls}
  var queue = [], running = false, fireDots = [], started = false;

  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function when(iso) { return iso ? esc(String(iso).slice(0, 16).replace('T', ' ')) + ' UTC' : '—'; }
  function all() { return Object.keys(places).map(function (k) { return places[k]; }); }
  function tag(status) {
    var m = { live: ['green', 'AVAILABLE'], partial: ['amber', 'PARTIAL'], stale: ['amber', 'STALE'],  pending: ['amber', 'PENDING'], not_configured: ['amber', 'NOT SET UP'], error: ['red', 'ERROR'] }[status] || ['dim', 'NOT CHECKED'];
    return '<span class="tag ' + m[0] + '">' + m[1] + '</span>';
  }

  /* ── Fetching: one location at a time, to stay gentle on a small server ── */
  function expiry(data) {
    if (data.schema_version !== '1.0' || !Array.isArray(data.evidence) || data.evidence.length !== 3) {
      throw new Error('Evidence contract unavailable. Please retry.');
    }
    var deadline = Date.now() + REFRESH_MS;
    ['firms','weather','era5'].forEach(function (key) {
      var record = data.evidence.find(function (e) { return e.field === key; });
      if (!record || record.quality !== data[key].status) throw new Error('Unverified source status.');
      if (record.quality === 'live' || record.quality === 'partial') {
        var until = Date.parse(record.expires_at);
        if (!Number.isFinite(until) || !/^[0-9a-f]{64}$/.test(record.normalized_sha256)) throw new Error('Missing source evidence.');
        var block = data[key];
        if (key === 'firms' && (!Array.isArray(block.fires) ||
            !(Number.isInteger(block.count) && block.count >= block.fires.length ||
              record.quality === 'partial' && block.count === null && !block.fires.length))) {
          throw new Error('Incomplete satellite response.');
        }
        if (key === 'weather' && (!Array.isArray(block.readings) || !block.readings.length ||
            block.readings.some(function(r){ return !Number.isFinite(r.value); }))) {
          throw new Error('Incomplete forecast response.');
        }
        if (key === 'era5' && (!block.period || !block.latest_date)) throw new Error('Incomplete reanalysis period.');
        deadline = Math.min(deadline, until);
      }
    });
    return deadline;
  }

  function load(p) {
    clearTimeout(p.timer);
    p.busy = true; draw();
    return fetch(API_BASE + '/api/v1/observations', {
      method: 'POST', headers: authH(), body: JSON.stringify({ lat: p.lat, lon: p.lon }),
      signal: AbortSignal.timeout(90000)
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        // The gateway reports errors as {error}; the data engine as {detail}.
        if (r.status === 401 && d.error) { handleExpired(); return; }
        if (r.status === 401) throw new Error('Data engine rejected the gateway. ENGINE_SECRET must match on both Render services.');
        if (!r.ok) throw new Error(d.error || d.detail || 'HTTP ' + r.status);
        if (!d.firms || !d.weather || !d.era5 || d.lat !== p.lat || d.lon !== p.lon) throw new Error('Could not verify this location. Please retry.');
        p.expires = expiry(d);
        p.data = d;
        p.error = null;
      });
    }).catch(function (e) {
      p.error = e && e.name === 'TimeoutError' ? 'No answer in 90 s. The server may still be waking up.' : (e && e.message) || 'Request failed';
    }).then(function () {
      p.busy = false;
      // ERA5 jobs queue on the Copernicus side, so check back for a while.
      if (all().indexOf(p) < 0) return;
      clearTimeout(p.expiryTimer);
      if (p.data && !stale(p)) {
        p.expiryTimer = setTimeout(function () { plot(); draw(); }, p.expires - Date.now() + 1);
      }
      if (!p.error && p.data && p.data.era5.status === 'pending' && p.polls < MAX_POLLS) {
        p.polls++;
        p.timer = setTimeout(function () { if (!document.hidden) enqueue(p); }, POLL_MS);
      }
      plot(); draw();
    });
  }
  function enqueue(p, first) {
    if (p.busy || all().indexOf(p) < 0) return;
    if (queue.indexOf(p) < 0) queue[first ? 'unshift' : 'push'](p);
    pump();
  }
  function pump() {
    if (running || !queue.length) return;
    running = true;
    var done = function () { running = false; pump(); };
    load(queue.shift()).then(done, done);
  }

  function refresh() {
    all().forEach(function (p) { p.polls = 0; enqueue(p); });
  }
  function stale(p) {
    return !!(p.error || (p.data && Date.now() >= p.expires));
  }
  function start() {
    if (started) return;
    started = true;
    setInterval(function () { if (!document.hidden) refresh(); }, REFRESH_MS);
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) return;
      plot(); draw();
      all().forEach(function(p) {
        if (stale(p) || (p.data && p.data.era5.status === 'pending')) enqueue(p);
      });
    });
  }

  /* ── Globe: one marker per FIRMS detection ── */
  function plot() {
    var g = window.STATE && STATE.globe;
    if (!g) return;
    try {
      var seen = new Set(), dots = [];
      all().forEach(function (p) {
        var f = !stale(p) && p.data && p.data.firms;
        if (!f || (f.status !== 'live' && f.status !== 'partial')) return;
        (f.fires || []).forEach(function (x) {
          if (!Number.isFinite(x.lat) || Math.abs(x.lat)>90 || !Number.isFinite(x.lon) || Math.abs(x.lon)>180) return;
          var id = [x.lat,x.lon,x.acquired,x.instrument].join(',');
          if (seen.has(id)) return;
          seen.add(id);
          dots.push(x);
        });
      });
      if (g.replaceDetections) { g.replaceDetections(dots); return; }
      if (!g.viewer || !window.Cesium) return;
      fireDots.forEach(function (e) { g.viewer.entities.remove(e); });
      fireDots = [];
      dots.forEach(function (x) {
        fireDots.push(g.viewer.entities.add({
          position: Cesium.Cartesian3.fromDegrees(x.lon, x.lat),
          point: { pixelSize: 8, color: Cesium.Color.ORANGERED, outlineColor: Cesium.Color.YELLOW, outlineWidth: 1, disableDepthTestDistance: 2000000 }
        }));
      });
      g.viewer.scene.requestRender();
    } catch (e) { console.warn('[telemetry] map markers:', e); }
  }

  /* ── Views ── */
  function fireText(f) {
    if (f.status !== 'live' && f.status !== 'partial') return esc(f.error);
    var failed = Object.keys(f.instruments || {}).filter(function (k) { return f.instruments[k] !== 'ok'; });
    var note = (f.count > f.fires.length ? ' Showing the closest '+f.fires.length+' records.' : '') + (failed.length ? ' Not answering: ' + esc(failed.join(', ')) + '.' : '');
    if (f.count == null || (!f.count && (failed.length || f.status === 'partial'))) return 'No detections from responding instruments. Coverage incomplete.' + note;
    if (!f.count) return 'No detections within ' + esc(f.radius_km) + ' km in the last 2 days. Checked ' + when(f.fetched_at) + '.' + note;
    return '<b style="color:#F97316">' + f.count + (f.count === 1 ? ' detection' : ' detections') + '</b> within ' + esc(f.radius_km) + ' km · nearest ' + esc(f.nearest_km) + ' km · peak ' + esc(f.max_frp_mw) + ' MW · latest ' + when(f.latest_acquired) + '. Checked ' + when(f.fetched_at) + '.' + note;
  }
  function weatherText(w) {
    if (w.status !== 'live' && w.status !== 'partial') return esc(w.error);
    var v = Object.create(null);
    (w.readings || []).forEach(function (r) { v[r.variable] = r; });
    if (w.channel === 'open_data') {
      function metric(key, name, unit) {
        var r = v[key], ok = r && Number.isFinite(r.value) && r.unit === unit;
        return '<div><dt>' + name + '</dt><dd>' +
          (ok ? esc(Number(r.value.toFixed(2))) + ' ' + (unit === 'degC' ? '°C' : unit)
              : '<span>Unavailable</span>') + '</dd></div>';
      }
      return '<div class="tm-window">24 h · ' + when(w.window_start) + ' to ' + when(w.window_end) + '</div>' +
        '<dl class="tm-weather">' +
          metric('temperature_2m_sample_peak_24h','Highest sample · 2 m','degC') +
          metric('precipitation_sum_24h','Total precipitation','mm') +
          metric('wind_speed_ms','Mean wind · 10 m','m/s') +
          metric('wind_gust_max_24h','Peak gust · 10 m','m/s') +
        '</dl>3-hour intervals · IFS run ' + when(w.model_run) +
        '<br>Aggregated from <a href="https://registry.opendata.aws/open-meteo/" target="_blank" rel="noopener noreferrer">Open-Meteo / ECMWF</a>' +
        ' · <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">CC BY 4.0</a>' +
        (w.attribution ? '<br>' + esc(w.attribution) : '');
    }
    var out = [];
    if (v.temperature_2m_max) out.push('daily high ' + esc(v.temperature_2m_max.value) + ' °C');
    if (v.precipitation_sum) out.push('7-day precipitation ' + esc(v.precipitation_sum.value) + ' mm');
    if (v.wind_speed_ms) out.push('mean wind ' + esc(v.wind_speed_ms.value) + ' m/s');
    if (v.heat_stress_prob_7d) {
      var sample = v.heat_stress_prob_7d;
      out.push(Math.round(sample.value * 100) + '% of ' + esc(sample.detail && sample.detail.valid_samples || 'unknown') + ' valid forecast hours above 35 °C');
    }
    return 'Forecast · ' + (out.join(' · ') || 'No summary available') + ' · retrieved ' + when(w.fetched_at);
  }
  function era5Text(e) {
    if (e.status === 'pending') return 'Copernicus processing. Refresh if still pending after 10 minutes.';
    if (e.status !== 'live' && e.status !== 'partial') return esc(e.error);
    function measure(n,unit){ return Number.isFinite(n) ? n+' '+unit : '—'; }
    return esc(e.period.start) + ' to ' + esc(e.latest_date) + ' · mean ' + measure(e.temp_mean_c,'°C') +
      ' · max ' + measure(e.temp_max_c,'°C') + ' · rain ' + measure(e.precip_total_mm,'mm') +
      ' · peak wind ' + measure(e.wind_max_ms,'m/s') + '. Historical reanalysis.';
  }
  function exportable(p) {
    return p.data && !stale(p) && p.data.evidence.some(function(e){ return e.quality==='live' || e.quality==='partial'; });
  }
  function row(name, status, text) {
    return '<div class="tm-row">' + tag(status) + '<div><b>' + name + '</b><div>' + text + '</div></div></div>';
  }
  function card(p, i) {
    var d = p.data, h = '';
    if (p.busy) h += '<p class="tm-note">Checking sources… A sleeping service can take a minute to respond.</p>';
    if (p.error) h += row('Request', 'error', esc(p.error));
    if (d) {
      function state(b) { return stale(p) ? 'stale' : b.status; }
      h += '<div class="tm-note">Evidence v1 · ' + esc(stale(p)?'STALE':d.status) + ' · ' + when(d.generated_at) + '</div>';
      h += row('NASA FIRMS · thermal detections', state(d.firms), fireText(d.firms))
        + row('<a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">Open-Meteo</a> · ECMWF forecast', state(d.weather), weatherText(d.weather))
        + row('Copernicus ERA5 · historical', state(d.era5), era5Text(d.era5));
      h += '<details class="tm-note"><summary>Source evidence</summary>' +
        d.evidence.map(function(e) {
          return '<p>' + esc(e.provider) + ' · ' + esc(stale(p) ? 'STALE' : e.data_class) +
            '<br>' + esc(e.dataset) + ' · ' + esc(e.spatial_resolution || 'Resolution unavailable') +
            '<br>Retrieved ' + when(e.retrieved_at) +
            (e.field === 'weather' && d.weather.grid ? '<br>Nearest grid point ' +
              esc(d.weather.grid.lat) + '°, ' + esc(d.weather.grid.lon) + '°' : '') +
            (e.observed_at ? '<br>Latest observation ' + when(e.observed_at) : '') +
            (e.valid_from ? '<br>Period ' + esc(e.valid_from) + ' to ' + esc(e.valid_to) : '') +
            (e.normalized_sha256 ? '<br>Fingerprint ' + esc(e.normalized_sha256.slice(0, 16)) : '') + '</p>';
        }).join('') + '</details>';
    }
    return '<div class="panel" style="margin-top:10px"><div class="ph"><div class="pt">' + esc(p.name) + '</div><div class="tm-actions">' +
      '<button type="button" data-fly="' + i + '" class="tm-action">Globe</button>' +
      (exportable(p) ? '<button type="button" data-export="' + i + '" class="tm-action">Save JSON</button>' : '') +
      '<button type="button" data-remove="' + i + '" class="tm-action">Remove</button></div></div>' +
      '<div class="tm-detail">' + (h || 'Waiting in queue…') + '</div></div>';
  }
  function ordered() {   // locations checked by hand first, newest on top
    return all().reverse();
  }
  function sourceRows() {
    var out = [['NASA FIRMS VIIRS / MODIS', 'firms'], ['Open-Meteo', 'weather'], ['Copernicus ERA5 (CDS)', 'era5']].map(function (s) {
      var list = all();
      var states = list.map(function (p) {
        if (p.error) return 'error';
        if (stale(p)) return 'stale';
        return p.data ? p.data[s[1]].status : 'pending';
      });
      var live = states.filter(function (state) { return state === 'live'; }).length;
      var status = states.every(function (v) { return v === states[0]; }) ? states[0] : 'partial';
      var note = list.length ? live + ' of ' + list.length + ' locations with complete responses. See Signals for details.' : 'Check a location in Signals to see coverage.';
      return row(s[0], status, note);
    }).join('');
    return out + '<p class="tm-note">NASA FIRMS reports satellite thermal anomalies. Multiple detections may describe one event. A clear scan cannot rule out fire. Weather is a model forecast. ERA5 is historical reanalysis. These inputs do not establish loss probabilities.</p>';
  }
  function draw() {
    try {
      var cards = $('tm-cards'), sources = $('tm-sources'), chip = $('tm-chip'), list = ordered();
      if (cards) cards.innerHTML = list.length ? list.map(card).join('') : '<div class="panel" style="margin-top:10px"><div style="padding:14px;font-size:10px;color:var(--steel)">No checks running. Review the coordinates and choose Check location when ready.</div></div>';
      if (sources) sources.innerHTML = sourceRows();
      if ($('tm-refresh')) $('tm-refresh').hidden = !list.length;
      if (chip) {
        var ready = list.filter(function(p){ return p.data && !stale(p) && p.data.firms.status === 'live'; }).length;
        chip.textContent = !list.length ? 'Check climate signals' : 'FIRMS coverage · ' + ready + '/' + list.length + ' locations';
      }
    } catch (e) { console.warn('[telemetry] draw:', e); }
  }

  function buildSignals(el) {
    el.innerHTML = '<section class="panel"><div class="ph"><div class="pt">Check a location</div><button type="button" id="tm-refresh" class="tm-action">Refresh</button></div>' +
      '<form id="tm-form" class="tm-entry"><label class="tm-wide">Portfolio location<select id="tm-asset"><option value="">Enter coordinates</option></select></label>' +
      '<label>Latitude<input id="tm-lat" type="number" step="any" min="-90" max="90" required placeholder="19.076"></label>' +
      '<label>Longitude<input id="tm-lon" type="number" step="any" min="-180" max="180" required placeholder="72.878"></label>' +
      '<div class="tm-actions tm-wide"><button type="button" class="inline-help" id="tm-pick">Choose on map</button><button type="button" class="inline-help" id="tm-example">Use Mumbai coordinates</button></div>' +
      '<p class="tm-note tm-wide">Checking shares coordinates with external data providers. Use public sites only. Checks refresh every 10 minutes while this page is visible, until you remove the location.</p>' +
      '<button type="submit" id="tm-check" class="tm-action tm-wide">Check location</button>' +
      '<div id="tm-msg" role="status" class="tm-wide"></div></form></section><div id="tm-cards" aria-live="polite"></div>';
    var select = $('tm-asset'), latEl = $('tm-lat'), lonEl = $('tm-lon');
    function fillOptions() {
      (window.ASSETS || []).forEach(function(a, i) {
        if (Number.isFinite(a.lat) && Number.isFinite(a.lon)) select.add(new Option(a.name, String(i)));
      });
    }
    fillOptions();
    if (!STATE.assetsLoaded) document.addEventListener('meteorium-assets', fillOptions, {once:true});
    $('tm-example').onclick=function(){
      select.value='';latEl.value='19.076';lonEl.value='72.8777';$('tm-check').focus();
    };
    $('tm-pick').onclick=function(){navigate('globe');};
    select.onchange = function(){
      var a = ASSETS[select.value];
      latEl.value = a ? a.lat : '';
      lonEl.value = a ? a.lon : '';
    };
    latEl.oninput = lonEl.oninput = function(){ select.value = ''; };
    $('tm-refresh').onclick = refresh;
    $('tm-form').onsubmit = function (ev) {
      ev.preventDefault();
      var lat = latEl.valueAsNumber, lon = lonEl.valueAsNumber;
      if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) { $('tm-msg').textContent = 'Enter valid coordinates.'; return; }
      var k = 'pt:' + lat + ',' + lon;
      if (!places[k] && all().length >= MAX_PLACES) { $('tm-msg').textContent = 'Remove a location to check another.'; return; }
      $('tm-msg').textContent = '';
      var asset = ASSETS[select.value];
      places[k] = places[k] || {name: asset ? asset.name : lat.toFixed(4) + ', ' + lon.toFixed(4), lat:lat, lon:lon, key:k};
      places[k].polls = 0;
      start();
      enqueue(places[k], true);
      draw();
    };
    $('tm-cards').onclick = function (ev) {
      var b = ev.target.closest('button');
      if (!b) return;
      var p = ordered()[Number(b.dataset.fly || b.dataset.export || b.dataset.remove)];
      if (!p) return;
      if (b.hasAttribute('data-remove')) {
        clearTimeout(p.timer); clearTimeout(p.expiryTimer);
        queue = queue.filter(function(x){return x !== p;});
        delete places[p.key];
        plot(); draw(); return;
      }
      if (b.hasAttribute('data-export')) {
        if (!exportable(p)) { draw(); return; }
        var blob = new Blob([JSON.stringify({product:'Meteorium', version:1, calibrated:false,
          notice:'Thermal detections, forecast and historical context. No verified loss probabilities.',
          telemetry:p.data}, null, 2)], {type:'application/json'});
        var link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = 'meteorium-' + Date.now() + '.json';
        link.click();
        setTimeout(function(){URL.revokeObjectURL(link.href);}, 1000);
        return;
      }
      if (window.mapWorkspace?.inspect) window.mapWorkspace.inspect({lat:p.lat,lon:p.lon,description:p.name});
      else { navigate('globe'); if (STATE.globe && STATE.globe.flyToAsset) STATE.globe.flyToAsset(p, 500000); }
      setTimeout(plot, 500);
    };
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
    fetch(API_BASE + '/ready', { signal: AbortSignal.timeout(attempt === 1 ? 10000 : 45000) })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (health) {
        if (health.status !== 'ready' || health.db !== 'ok') throw new Error('Unexpected gateway response');
        STATE.apiOnline = true;
        setApi('live', 'API READY', 'CONNECTED');
      })
      .catch(function () {
        if (attempt < 4) { setTimeout(function () { checkAPI(attempt + 1); }, 4000); return; }
        STATE.apiOnline = false;
        setApi('warn', 'API UNREACHABLE', 'UNREACHABLE');
      });
  }

  /* Swap in the live versions of the page's functions before its load handler runs. */
  function install() {
    window.buildSignals = buildSignals;
    window.buildSources = buildSources;
    window.checkAPI = checkAPI;
    document.addEventListener('meteorium-map-ready', draw);
    if (window.STATE && (STATE.view === 'signals' || STATE.view === 'sources')) navigate(STATE.view);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install);
  else install();
})();
