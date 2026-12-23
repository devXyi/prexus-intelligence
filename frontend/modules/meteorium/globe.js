/**
 * globe.js — Meteorium 3D Globe Module
 * CesiumJS orthographic Earth + Three.js heatwave overlay
 * Climate risk layers, warning tabs, asset pins, RCP 8.5 animation
 *
 * Repo: frontend/modules/meteorium/globe.js
 * Depends: CesiumJS 1.114, Three.js r128
 * Usage: const globe = new MeteoGlobe(container, assets, opts); globe.init();
 */

'use strict';

/* ──────────────────────────────────────────────
   CONSTANTS
   ────────────────────────────────────────────── */
var GLOBE_COLORS = {
  CRITICAL:  { r:239, g:68,  b:68  },
  HIGH:      { r:245, g:158, b:11  },
  ELEVATED:  { r:249, g:115, b:22  },
  MODERATE:  { r:14,  g:165, b:233 },
  LOW:       { r:16,  g:185, b:129 },
};

var RISK_ZONES = [
  // [label, type, lat,lon, radiusKm, risk]
  { label:'Sao Paulo Fire Basin',    type:'wildfire', lat:-23.5, lon:-46.6, r:220, risk:.87, sev:'CRITICAL' },
  { label:'Mumbai Flood Zone',       type:'flood',    lat:18.9,  lon:72.8,  r:160, risk:.71, sev:'HIGH' },
  { label:'Chennai Heat Corridor',   type:'heat',     lat:13.1,  lon:80.3,  r:180, risk:.65, sev:'HIGH' },
  { label:'Deccan Drought Belt',     type:'drought',  lat:17.0,  lon:76.0,  r:380, risk:.61, sev:'ELEVATED' },
  { label:'Shanghai Transition',     type:'transition',lat:31.2, lon:121.5, r:140, risk:.61, sev:'ELEVATED' },
  { label:'Australia Drought Arc',   type:'drought',  lat:-25.0, lon:133.0, r:500, risk:.55, sev:'ELEVATED' },
  { label:'Sahel Aridity Zone',      type:'drought',  lat:15.0,  lon:20.0,  r:600, risk:.58, sev:'ELEVATED' },
  { label:'Siberian Fire Zone',      type:'wildfire', lat:62.0,  lon:105.0, r:450, risk:.42, sev:'MODERATE' },
];

var HEATWAVE_SOURCES = [
  { lat:-23.5, lon:-46.6, intensity:1.0 },
  { lat:18.9,  lon:72.8,  intensity:.85 },
  { lat:13.1,  lon:80.3,  intensity:.88 },
  { lat:28.6,  lon:77.2,  intensity:.72 },
  { lat:31.2,  lon:121.5, intensity:.70 },
  { lat:15.0,  lon:30.0,  intensity:.65 },
  { lat:-25.0, lon:133.0, intensity:.60 },
];

/* ──────────────────────────────────────────────
   HELPERS
   ────────────────────────────────────────────── */
function riskScore(s) {
  if (!Number.isFinite(s)) return { label:'UNASSESSED', col:'#90A8BF', gCol:{r:144,g:168,b:191} };
  if (s >= .85) return { label:'CRITICAL', col:'#EF4444', gCol:GLOBE_COLORS.CRITICAL };
  if (s >= .65) return { label:'HIGH',     col:'#F59E0B', gCol:GLOBE_COLORS.HIGH };
  if (s >= .45) return { label:'ELEVATED', col:'#F97316', gCol:GLOBE_COLORS.ELEVATED };
  if (s >= .25) return { label:'MODERATE', col:'#0EA5E9', gCol:GLOBE_COLORS.MODERATE };
  return { label:'LOW', col:'#10B981', gCol:GLOBE_COLORS.LOW };
}

function pct(v) { return Number.isFinite(v) ? (v * 100).toFixed(1) + '%' : '—'; }

function latLonToCartesian3(lat, lon, alt) {
  alt = alt || 0;
  return Cesium.Cartesian3.fromDegrees(lon, lat, alt);
}

/* ──────────────────────────────────────────────
   CLIMATE HEATMAP CANVAS
   Equirectangular projection overlay on the globe
   ────────────────────────────────────────────── */
function buildHeatmapCanvas(zones, assets, time, activeLayers) {
  var W = 4096, H = 2048;
  var cvs = document.createElement('canvas');
  cvs.width = W; cvs.height = H;
  var ctx = cvs.getContext('2d');
  ctx.clearRect(0, 0, W, H);

  // RCP 8.5 time scale factor (0 at 2023, 1 at 2050)
  var tf = (time - 2023) / 27;

  zones.forEach(function(z) {
    // Check if layer is active or all shown
    var layerActive = activeLayers.all ||
      (z.type === 'wildfire'   && activeLayers.wildfire) ||
      (z.type === 'flood'      && activeLayers.flood) ||
      (z.type === 'heat'       && activeLayers.heat) ||
      (z.type === 'drought'    && activeLayers.drought) ||
      (z.type === 'transition' && activeLayers.political);
    if (!layerActive) return;

    var rs = riskScore(z.risk);
    var gc = rs.gCol;
    var alpha = Math.min(0.72, (z.risk + tf * 0.2) * 0.82);

    // Convert lat/lon to canvas pixels (equirectangular)
    var cx = (z.lon + 180) / 360 * W;
    var cy = (90 - z.lat) / 180 * H;
    // Give each zone enough screen area to remain legible at global zoom.
    var cr = Math.max(70, (z.r / 16000) * W) * (1 + tf * 0.4);

    var grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, cr);
    grad.addColorStop(0,   'rgba(' + gc.r + ',' + gc.g + ',' + gc.b + ',' + alpha + ')');
    grad.addColorStop(0.4, 'rgba(' + gc.r + ',' + gc.g + ',' + gc.b + ',' + (alpha * 0.6) + ')');
    grad.addColorStop(1,   'rgba(' + gc.r + ',' + gc.g + ',' + gc.b + ',0)');
    ctx.beginPath();
    ctx.arc(cx, cy, cr, 0, Math.PI * 2);
    ctx.fillStyle = grad;
    ctx.fill();
  });

  // Asset-level micro halos
  assets.forEach(function(a) {
    var rs = riskScore(a.cr);
    var gc = rs.gCol;
    if (a.cr < 0.3) return;
    var cx = (a.lon + 180) / 360 * W;
    var cy = (90 - a.lat) / 180 * H;
    var cr = 40 + a.cr * 60;
    var grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, cr);
    var al = a.cr * 0.45;
    grad.addColorStop(0, 'rgba(' + gc.r + ',' + gc.g + ',' + gc.b + ',' + al + ')');
    grad.addColorStop(1, 'rgba(' + gc.r + ',' + gc.g + ',' + gc.b + ',0)');
    ctx.beginPath();
    ctx.arc(cx, cy, cr, 0, Math.PI * 2);
    ctx.fillStyle = grad;
    ctx.fill();
  });

  return cvs;
}

/* ──────────────────────────────────────────────
   WARNING TAB BILLBOARD SVG
   ────────────────────────────────────────────── */
function makeWarningBillboard(asset, rs) {
  var color = rs.col;
  var svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="56">',
    '<defs>',
    '  <filter id="glow"><feGaussianBlur stdDeviation="2" result="blur"/>',
    '  <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge></filter>',
    '</defs>',
    // Tab body
    '<rect x="0" y="0" width="200" height="44" rx="3" fill="rgba(2,9,18,0.95)" stroke="' + color + '" stroke-width="1.2"/>',
    // Left accent bar
    '<rect x="0" y="0" width="3" height="44" rx="1" fill="' + color + '"/>',
    // Connector line
    '<line x1="100" y1="44" x2="100" y2="56" stroke="' + color + '" stroke-width="1" stroke-dasharray="2,2"/>',
    '<circle cx="100" cy="56" r="2" fill="' + color + '"/>',
    // Severity badge
    '<rect x="8" y="7" width="50" height="14" rx="2" fill="' + color + '" opacity="0.2"/>',
    '<rect x="8" y="7" width="50" height="14" rx="2" fill="none" stroke="' + color + '" stroke-width="0.8"/>',
    '<text x="33" y="17.5" font-family="\'Martian Mono\',monospace" font-size="8" fill="' + color + '" text-anchor="middle" font-weight="700">' + rs.label + '</text>',
    // Risk score
    '<text x="70" y="17.5" font-family="\'Bebas Neue\',sans-serif" font-size="14" fill="' + color + '">' + pct(asset.cr) + '</text>',
    // Asset name (truncated)
    '<text x="8" y="34" font-family="\'Martian Mono\',monospace" font-size="9" fill="#E0F0FF" opacity="0.9">' + asset.name.slice(0, 22) + '</text>',
    // Type indicator
    '<text x="160" y="17.5" font-family="\'Martian Mono\',monospace" font-size="7" fill="#7BA4C0" text-anchor="end">' + asset.type.slice(0, 6).toUpperCase() + '</text>',
    '</svg>'
  ].join('');

  var blob = new Blob([svg], { type: 'image/svg+xml' });
  return URL.createObjectURL(blob);
}

/* ──────────────────────────────────────────────
   METOGlobe CLASS
   ────────────────────────────────────────────── */
function MeteoGlobe(container, assets, opts) {
  this.container = container;
  this.assets = assets || [];
  this.opts = opts || {};
  this.viewer = null;
  this.scene = null;
  this.threeRenderer = null;
  this.threeScene = null;
  this.threeCamera = null;
  this.particles = null;
  this.heatmapLayer = null;
  this.assetEntities = {};
  this.zoneEntities = [];
  this.warningBillboards = [];
  this.currentTime = 2025;
  this.activeLayers = { all: true, wildfire:false, flood:false, heat:false, drought:false, political:false, supply:false };
  this.destroyed = false;
  this._billboardUrls = [];
  this._warningVisible = {};
  this._animFrame = null;
  this._heatFrame = null;
}

MeteoGlobe.prototype.init = function() {
  this._initCesium();
  this._addGlowAtmosphere();
  this._loadCountryBoundaries();
  this._buildHeatmapLayer();
  this._addRiskZones();
  this._addAssetPins();
  this._addWarningTabs();
  this._bindEvents();
  console.log('[MeteoGlobe] initialized. Assets:', this.assets.length, 'Zones:', RISK_ZONES.length);
};

/* ── CESIUM INIT ── */
MeteoGlobe.prototype._initCesium = function() {
  var self = this;

  // Set Cesium Ion token (user should replace with their own from cesium.com/ion)
  if (window.CESIUM_ION_TOKEN) {
    Cesium.Ion.defaultAccessToken = window.CESIUM_ION_TOKEN;
  }

  // Disable Cesium logo/attribution for cleaner look (keep attribution in prod)
  this.viewer = new Cesium.Viewer(this.container, {
    baseLayerPicker:   false,
    geocoder:          false,
    homeButton:        false,
    sceneModePicker:   false,
    navigationHelpButton: false,
    animation:         false,
    timeline:          false,
    fullscreenButton:  false,
    vrButton:          false,
    infoBox:           false,
    selectionIndicator:false,
    creditContainer:   document.createElement('div'), // hide credits div
    imageryProvider: new Cesium.TileMapServiceImageryProvider({
      url: Cesium.buildModuleUrl('Assets/Textures/NaturalEarthII'),
    }),
    terrainProvider: new Cesium.EllipsoidTerrainProvider(),
  });

  this.baseImageryLayer = this.viewer.imageryLayers.get(0);
  this.mapType = 'natural';

  this.scene = this.viewer.scene;
  var scene = this.scene;

  // Recording-friendly navigation: damp sudden input and slow zoom response.
  var cameraController = scene.screenSpaceCameraController;
  cameraController.inertiaSpin = 0.88;
  cameraController.inertiaTranslate = 0.88;
  cameraController.inertiaZoom = 0.84;
  cameraController.zoomFactor = 2.0;
  cameraController.maximumMovementRatio = 0.06;
  cameraController.minimumZoomDistance = 120;
  cameraController.maximumZoomDistance = 35000000;

  // Dark space background
  scene.backgroundColor = new Cesium.Color(0.008, 0.035, 0.071, 1.0);
  scene.globe.baseColor = new Cesium.Color(0.02, 0.06, 0.12, 1.0);
  scene.globe.enableLighting = true;
  scene.globe.showGroundAtmosphere = true;
  scene.globe.atmosphereLightIntensity = 10.0;
  scene.globe.atmosphereHueShift = 0.0;
  scene.globe.atmosphereSaturationShift = 0.1;

  // Stars
  scene.skyBox = new Cesium.SkyBox({
    sources: {
      positiveX: Cesium.buildModuleUrl('Assets/Textures/SkyBox/tycho2t3_80_px.jpg'),
      negativeX: Cesium.buildModuleUrl('Assets/Textures/SkyBox/tycho2t3_80_mx.jpg'),
      positiveY: Cesium.buildModuleUrl('Assets/Textures/SkyBox/tycho2t3_80_py.jpg'),
      negativeY: Cesium.buildModuleUrl('Assets/Textures/SkyBox/tycho2t3_80_my.jpg'),
      positiveZ: Cesium.buildModuleUrl('Assets/Textures/SkyBox/tycho2t3_80_pz.jpg'),
      negativeZ: Cesium.buildModuleUrl('Assets/Textures/SkyBox/tycho2t3_80_mz.jpg'),
    }
  });
  scene.skyAtmosphere.show = true;

  // Start with a centered, level global view. A straight-down pitch avoids
  // the exaggerated oblique horizon that made the globe look slanted.
  this.viewer.camera.setView({
    destination: Cesium.Cartesian3.fromDegrees(0.0, 12.0, 22000000),
    orientation: { heading:0, pitch: -Math.PI/2, roll:0 }
  });

  // Fog + scene settings
  scene.fog.enabled = true;
  scene.fog.density = 0.0001;
  scene.msaaSamples = 4;

  // Remove default double-click zoom behavior
  this.viewer.cesiumWidget.screenSpaceEventHandler.removeInputAction(
    Cesium.ScreenSpaceEventType.LEFT_DOUBLE_CLICK
  );
};

/* ── COUNTRY BOUNDARIES ── */
MeteoGlobe.prototype._loadCountryBoundaries = function() {
  var self = this;
  // Draw country borders as validated polylines rather than loading GeoJSON
  // polygons. Cesium's polygon path can create WallGeometry internally; some
  // GeoJSON rings trigger RangeError: Invalid array length in that path.
  var url = 'https://raw.githubusercontent.com/datasets/geo-countries/master/data/countries.geojson';

  fetch(url).then(function(response) {
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return response.json();
  }).then(function(geojson) {
    if (self.destroyed || !self.viewer || self.viewer.isDestroyed()) return;
    var features = geojson && Array.isArray(geojson.features) ? geojson.features : [];
    var added = 0;

    features.forEach(function(feature) {
      var geometry = feature && feature.geometry;
      if (!geometry || !geometry.coordinates) return;

      var polygons = geometry.type === 'Polygon'
        ? [geometry.coordinates]
        : (geometry.type === 'MultiPolygon' ? geometry.coordinates : []);

      polygons.forEach(function(polygon) {
        if (!Array.isArray(polygon)) return;
        polygon.forEach(function(ring) {
          if (!Array.isArray(ring)) return;
          var coords = [];
          ring.forEach(function(point) {
            if (!Array.isArray(point) || point.length < 2) return;
            var lon = Number(point[0]);
            var lat = Number(point[1]);
            if (!isFinite(lon) || !isFinite(lat) || lon < -180 || lon > 180 || lat < -90 || lat > 90) return;
            if (coords.length >= 2) {
              var n = coords.length;
              if (coords[n - 2] === lon && coords[n - 1] === lat) return;
            }
            coords.push(lon, lat);
          });
          if (coords.length < 4) return;

          // Keep each entity's coordinate array bounded and even-length.
          var chunkSize = 4000;
          for (var offset = 0; offset < coords.length - 2; offset += chunkSize - 2) {
            var part = coords.slice(offset, Math.min(offset + chunkSize, coords.length));
            if (part.length < 4) continue;
            try {
              self.viewer.entities.add({
                polyline: {
                  positions: Cesium.Cartesian3.fromDegreesArray(part),
                  width: 1.15,
                  material: Cesium.Color.fromCssColorString('#68B9D8').withAlpha(0.82),
                  clampToGround: false
                }
              });
              added++;
            } catch (error) {
              console.warn('[MeteoGlobe] Skipped invalid country boundary segment:', error);
            }
          }
        });
      });
    });
    console.log('[MeteoGlobe] Country boundary segments loaded:', added);
  }).catch(function(error) {
    console.warn('[MeteoGlobe] Country boundaries failed to load:', error);
  });
};

/* ── BASE MAP / SATELLITE MODE ── */
MeteoGlobe.prototype.setMapType = function(type) {
  if (!this.viewer || this.viewer.isDestroyed()) return;
  type = type || 'natural';
  var imageryLayers = this.viewer.imageryLayers;
  var oldLayer = this.baseImageryLayer;
  var provider = null;

  if (type === 'satellite') {
    // Esri World Imagery satellite basemap; no API key required.
    provider = new Cesium.UrlTemplateImageryProvider({
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      maximumLevel: 19,
      credit: 'Esri, Maxar, Earthstar Geographics, and the GIS User Community'
    });
  } else if (type === 'dark') {
    provider = new Cesium.TileMapServiceImageryProvider({
      url: Cesium.buildModuleUrl('Assets/Textures/NaturalEarthII')
    });
  } else {
    provider = new Cesium.TileMapServiceImageryProvider({
      url: Cesium.buildModuleUrl('Assets/Textures/NaturalEarthII')
    });
  }

  if (oldLayer) imageryLayers.remove(oldLayer, false);
  this.baseImageryLayer = imageryLayers.addImageryProvider(provider, 0);
  this.baseImageryLayer.alpha = type === 'dark' ? 0.28 : 1.0;
  this.mapType = type;
  if (this.heatmapLayer) {
    // Keep risk heatmap above the basemap when the imagery source changes.
    imageryLayers.raiseToTop(this.heatmapLayer);
  }
  this.scene.requestRender();
};

/* ── HEATMAP LAYER ── */
MeteoGlobe.prototype._buildHeatmapLayer = function() {
  this._rebuildHeatmap();
};

MeteoGlobe.prototype._rebuildHeatmap = function() {
  var self = this;
  if (this.heatmapLayer) {
    this.viewer.imageryLayers.remove(this.heatmapLayer, true);
    this.heatmapLayer = null;
  }

  var cvs = buildHeatmapCanvas(RISK_ZONES, this.assets, this.currentTime, this.activeLayers);

  var provider = new Cesium.SingleTileImageryProvider({
    url: cvs.toDataURL('image/png'),
    rectangle: Cesium.Rectangle.fromDegrees(-180, -90, 180, 90),
  });

  this.heatmapLayer = this.viewer.imageryLayers.addImageryProvider(provider);
  this.heatmapLayer.alpha = 0.88;
  this.heatmapLayer.brightness = 1.18;
  this.heatmapLayer.contrast = 1.12;
};

MeteoGlobe.prototype.setTime = function(year) {
  this.currentTime = year;
  this._rebuildHeatmap();
  this._updateWarningTabVisibility();
  if (this.opts.onTimeChange) this.opts.onTimeChange(year);
};

MeteoGlobe.prototype.setLayers = function(layers) {
  this.activeLayers = layers;
  if (!layers.wildfire && !layers.flood && !layers.heat && !layers.drought && !layers.political && !layers.supply) {
    this.activeLayers.all = true;
  } else {
    this.activeLayers.all = false;
  }
  this._rebuildHeatmap();
  this._updateZoneVisibility();
};

/* ── RISK ZONE POLYGONS ── */
MeteoGlobe.prototype._addRiskZones = function() {
  var self = this;
  this.zoneEntities = [];

  RISK_ZONES.forEach(function(z) {
    var rs = riskScore(z.risk);
    var gc = rs.gCol;

    // Build a circle approximation
    var positions = [];
    var N = 64;
    for (var i = 0; i < N; i++) {
      var angle = (i / N) * Math.PI * 2;
      var latOffset = (z.r / 111) * Math.cos(angle);
      var lonOffset = (z.r / (111 * Math.cos(z.lat * Math.PI / 180))) * Math.sin(angle);
      positions.push(Cesium.Cartesian3.fromDegrees(z.lon + lonOffset, z.lat + latOffset));
    }

    var entity = self.viewer.entities.add({
      id: 'zone_' + z.label.replace(/\s/g,'_'),
      name: z.label,
      polygon: {
        hierarchy: new Cesium.PolygonHierarchy(positions),
        material: new Cesium.ColorMaterialProperty(
          new Cesium.Color(gc.r/255, gc.g/255, gc.b/255, 0.12)
        ),
        outline: true,
        outlineColor: new Cesium.Color(gc.r/255, gc.g/255, gc.b/255, 0.5),
        outlineWidth: 1.5,
        heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
      },
      // Store metadata
      properties: { type: z.type, sev: z.sev, risk: z.risk }
    });

    self.zoneEntities.push({ entity: entity, type: z.type });
  });
};

MeteoGlobe.prototype._updateZoneVisibility = function() {
  var self = this;
  this.zoneEntities.forEach(function(ze) {
    var type = ze.type;
    ze.entity.show = self.activeLayers.all ||
      (type === 'wildfire'   && self.activeLayers.wildfire) ||
      (type === 'flood'      && self.activeLayers.flood) ||
      (type === 'heat'       && self.activeLayers.heat) ||
      (type === 'drought'    && self.activeLayers.drought) ||
      (type === 'transition' && self.activeLayers.political);
  });
};

/* ── ASSET PINS ── */
MeteoGlobe.prototype._addAssetPins = function() {
  var self = this;
  this.assetEntities = {};

  this.assets.forEach(function(asset) {
    var rs = riskScore(asset.cr);

    // Custom pin SVG
    var pinColor = rs.col.replace('#', '');
    var pinSvg = [
      '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="40">',
      '<defs><filter id="s"><feDropShadow dx="0" dy="2" stdDeviation="2" flood-color="' + rs.col + '" flood-opacity="0.8"/></filter></defs>',
      '<path d="M16 0 C7.16 0 0 7.16 0 16 C0 28 16 40 16 40 C16 40 32 28 32 16 C32 7.16 24.84 0 16 0z" fill="rgba(2,9,18,0.9)" stroke="' + rs.col + '" stroke-width="1.5" filter="url(#s)"/>',
      '<circle cx="16" cy="16" r="6" fill="' + rs.col + '" opacity="0.9"/>',
      '<circle cx="16" cy="16" r="10" fill="' + rs.col + '" opacity="0.15"/>',
      '</svg>'
    ].join('');

    var pinBlob = new Blob([pinSvg], { type: 'image/svg+xml' });
    var pinUrl = URL.createObjectURL(pinBlob);
    self._billboardUrls.push(pinUrl);

    var entity = self.viewer.entities.add({
      id: 'asset_' + asset.id,
      name: asset.name,
      position: Cesium.Cartesian3.fromDegrees(asset.lon, asset.lat, 0),
      billboard: {
        image: pinUrl,
        width: 32,
        height: 40,
        verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
        pixelOffset: new Cesium.Cartesian2(0, 0),
        heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
        eyeOffset: new Cesium.Cartesian3(0, 0, -500),
        scaleByDistance: new Cesium.NearFarScalar(1000000, 1.2, 20000000, 0.6),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      },
      properties: asset
    });

    // Pulse ring for critical assets
    if (asset.cr >= 0.65) {
      self.viewer.entities.add({
        position: Cesium.Cartesian3.fromDegrees(asset.lon, asset.lat, 100),
        ellipse: {
          semiMajorAxis: 60000 + asset.cr * 80000,
          semiMinorAxis: 60000 + asset.cr * 80000,
          heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
          material: new Cesium.ColorMaterialProperty(
            new Cesium.Color(
              rs.gCol.r/255, rs.gCol.g/255, rs.gCol.b/255,
              0.08 + Math.random() * 0.06
            )
          ),
          outline: true,
          outlineColor: new Cesium.Color(rs.gCol.r/255, rs.gCol.g/255, rs.gCol.b/255, 0.4),
          outlineWidth: 1,
        }
      });
    }

    self.assetEntities[asset.id] = entity;
  });
};

/* ── WARNING TABS ── */
MeteoGlobe.prototype._addWarningTabs = function() {
  var self = this;
  this.warningBillboards = [];
  this._warningVisible = {};

  this.assets.forEach(function(asset) {
    var rs = riskScore(asset.cr);
    // Only show warning tabs for ELEVATED and above
    if (asset.cr < 0.45) return;

    var billboardUrl = makeWarningBillboard(asset, rs);
    self._billboardUrls.push(billboardUrl);

    var entity = self.viewer.entities.add({
      id: 'warn_' + asset.id,
      position: Cesium.Cartesian3.fromDegrees(asset.lon, asset.lat, 800000 + asset.cr * 400000),
      billboard: {
        image: billboardUrl,
        width: 200,
        height: 56,
        verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
        horizontalOrigin: Cesium.HorizontalOrigin.CENTER,
        heightReference: Cesium.HeightReference.NONE,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
        scaleByDistance: new Cesium.NearFarScalar(500000, 1.3, 15000000, 0.7),
        translucencyByDistance: new Cesium.NearFarScalar(500000, 1.0, 18000000, 0.0),
        show: asset.cr >= 0.65, // Only CRITICAL/HIGH visible by default
      },
    });

    self.warningBillboards.push({ entity: entity, asset: asset, rs: rs });
    self._warningVisible[asset.id] = asset.cr >= 0.65;
  });
};

MeteoGlobe.prototype._updateWarningTabVisibility = function() {
  var tf = (this.currentTime - 2023) / 27;
  this.warningBillboards.forEach(function(wb) {
    // As time progresses, lower threshold for showing tabs
    var threshold = 0.65 - tf * 0.15;
    wb.entity.billboard.show = wb.asset.cr >= threshold;
  });
};

/* ── ATMOSPHERE GLOW ── */
MeteoGlobe.prototype._addGlowAtmosphere = function() {
  this.scene.skyAtmosphere.hueShift = -0.05;
  this.scene.skyAtmosphere.saturationShift = 0.1;
  this.scene.skyAtmosphere.brightnessShift = 0.1;
  this.scene.globe.atmosphereMieScaleHeight = 11000;
  this.scene.globe.atmosphereRayleighScaleHeight = 10000;
};

/* ── THREE.JS HEATWAVE OVERLAY ── */
MeteoGlobe.prototype._initThreeOverlay = function() {
  var self = this;
  var W = this.container.clientWidth;
  var H = this.container.clientHeight;

  // Create canvas overlay on top of Cesium
  this._threeCanvas = document.createElement('canvas');
  this._threeCanvas.style.cssText = 'position:absolute;top:0;left:0;pointer-events:none;z-index:5';
  this._threeCanvas.width = W;
  this._threeCanvas.height = H;
  this.container.style.position = 'relative';
  this.container.appendChild(this._threeCanvas);

  // Three.js renderer
  this.threeRenderer = new THREE.WebGLRenderer({
    canvas: this._threeCanvas,
    alpha: true,
    antialias: false,
  });
  this.threeRenderer.setSize(W, H);
  this.threeRenderer.setClearColor(0x000000, 0);
  this.threeRenderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

  // Orthographic camera (screen space for 2D overlay)
  this.threeCamera = new THREE.OrthographicCamera(-W/2, W/2, H/2, -H/2, 0.1, 1000);
  this.threeCamera.position.z = 10;

  // Scene
  this.threeScene = new THREE.Scene();

  // Build heatwave particles
  this._buildHeatwaveParticles(W, H);

  // Handle resize
  window.addEventListener('resize', function() {
    var nW = self.container.clientWidth;
    var nH = self.container.clientHeight;
    self._threeCanvas.width = nW;
    self._threeCanvas.height = nH;
    self.threeRenderer.setSize(nW, nH);
    self.threeCamera.left   = -nW/2;
    self.threeCamera.right  =  nW/2;
    self.threeCamera.top    =  nH/2;
    self.threeCamera.bottom = -nH/2;
    self.threeCamera.updateProjectionMatrix();
    self._rebuildHeatwaveParticles(nW, nH);
  });
};

MeteoGlobe.prototype._buildHeatwaveParticles = function(W, H) {
  var self = this;
  if (this.particles) {
    this.threeScene.remove(this.particles);
    this.particles.geometry.dispose();
    this.particles.material.dispose();
  }

  var COUNT = 1800;
  var positions = new Float32Array(COUNT * 3);
  var velocities = new Float32Array(COUNT * 3);
  var opacities  = new Float32Array(COUNT);
  var sizes      = new Float32Array(COUNT);
  var heatSource = new Float32Array(COUNT); // 0-1 intensity

  for (var i = 0; i < COUNT; i++) {
    // Assign each particle to a random heatwave source
    var src = HEATWAVE_SOURCES[Math.floor(Math.random() * HEATWAVE_SOURCES.length)];
    // Random spread around source (will be mapped to screen later)
    positions[i*3]   = (src.lon / 360 + 0.5) * W - W/2 + (Math.random() - 0.5) * 120;
    positions[i*3+1] = (0.5 - src.lat / 180) * H - H/2 + (Math.random() - 0.5) * 80;
    positions[i*3+2] = 0;
    velocities[i*3]   = (Math.random() - 0.5) * 0.3;
    velocities[i*3+1] = 0.2 + Math.random() * 0.8;  // drift upward
    velocities[i*3+2] = 0;
    opacities[i]  = Math.random();
    sizes[i]      = 2 + Math.random() * 4;
    heatSource[i] = src.intensity;
  }

  var geo = new THREE.BufferGeometry();
  geo.setAttribute('position',   new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('opacity',    new THREE.BufferAttribute(opacities, 1));
  geo.setAttribute('psize',      new THREE.BufferAttribute(sizes, 1));
  geo.setAttribute('heatSource', new THREE.BufferAttribute(heatSource, 1));
  geo._velocities = velocities;

  var mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: [
      'attribute float opacity;',
      'attribute float psize;',
      'attribute float heatSource;',
      'varying float vOpacity;',
      'varying float vHeat;',
      'void main() {',
      '  vOpacity = opacity;',
      '  vHeat = heatSource;',
      '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
      '  gl_PointSize = psize;',
      '}'
    ].join('\n'),
    fragmentShader: [
      'varying float vOpacity;',
      'varying float vHeat;',
      'void main() {',
      '  vec2 uv = gl_PointCoord - vec2(0.5);',
      '  float d = length(uv);',
      '  if (d > 0.5) discard;',
      '  float fade = 1.0 - d * 2.0;',
      '  fade = fade * fade;',
      // Heat color: amber → red → white core
      '  vec3 coldColor = vec3(0.96, 0.62, 0.04);',  // amber
      '  vec3 hotColor  = vec3(0.94, 0.27, 0.27);',  // red
      '  vec3 coreColor = vec3(1.0, 0.82, 0.6);',    // warm white
      '  vec3 col = mix(coldColor, hotColor, vHeat);',
      '  col = mix(col, coreColor, fade * 0.4);',
      '  float alpha = vOpacity * fade * vHeat * 0.45;',
      '  gl_FragColor = vec4(col, alpha);',
      '}'
    ].join('\n'),
  });

  this.particles = new THREE.Points(geo, mat);
  this.threeScene.add(this.particles);
  this._particleCount = COUNT;
  this._particleW = W;
  this._particleH = H;
};

MeteoGlobe.prototype._rebuildHeatwaveParticles = function(W, H) {
  this._buildHeatwaveParticles(W, H);
};

MeteoGlobe.prototype._startHeatwaveAnimation = function() {
  var self = this;
  var t = 0;

  function loop() {
    if (self.destroyed) return;
    self._heatFrame = requestAnimationFrame(loop);
    t += 0.012;

    var geo = self.particles.geometry;
    var pos = geo.attributes.position.array;
    var vel = geo._velocities;
    var op  = geo.attributes.opacity.array;
    var W   = self._particleW;
    var H   = self._particleH;

    for (var i = 0; i < self._particleCount; i++) {
      // Drift up + slight wave
      pos[i*3]   += vel[i*3]   + Math.sin(t + i * 0.5) * 0.08;
      pos[i*3+1] += vel[i*3+1];

      // Fade out as particle rises
      op[i] -= 0.004;
      if (op[i] <= 0) {
        // Reset particle to its heatwave source
        var src = HEATWAVE_SOURCES[Math.floor(Math.random() * HEATWAVE_SOURCES.length)];
        pos[i*3]   = (src.lon / 360 + 0.5) * W - W/2 + (Math.random() - 0.5) * 100;
        pos[i*3+1] = (0.5 - src.lat / 180) * H - H/2 + (Math.random() - 0.5) * 60;
        op[i] = 0.2 + Math.random() * 0.8;
      }
    }

    geo.attributes.position.needsUpdate = true;
    geo.attributes.opacity.needsUpdate  = true;

    self.threeRenderer.render(self.threeScene, self.threeCamera);
  }

  loop();
};

/* ── LOCAL AREA INTELLIGENCE (OpenStreetMap / Overpass) ──
   Loads real mapped buildings, roads, rail, waterways and utilities around
   the clicked coordinate. Coverage depends on OpenStreetMap mapping density. */
MeteoGlobe.prototype._clearLocalFeatures = function() {
  (this.localFeatureEntities || []).forEach(function(entity) {
    try { this.viewer.entities.remove(entity); } catch (e) {}
  }, this);
  this.localFeatureEntities = [];
};

MeteoGlobe.prototype._setInspectionSpotlight = function(lon, lat) {
  if (this.inspectionSpotlight) this.inspectionSpotlight.forEach(function(entity){ this.viewer.entities.remove(entity); }, this);
  this.inspectionSpotlight = [];
  var center = Cesium.Cartesian3.fromDegrees(lon, lat, 0);
  [{r:850,a:0.14,o:0.95,w:2.5},{r:1450,a:0.025,o:0.58,w:1.5},{r:2100,a:0,o:0.3,w:1}].forEach(function(v,i){
    this.inspectionSpotlight.push(this.viewer.entities.add({position:center,ellipse:{semiMajorAxis:v.r,semiMinorAxis:v.r,material:Cesium.Color.fromCssColorString('#63d6ff').withAlpha(v.a),outline:true,outlineColor:Cesium.Color.fromCssColorString('#9ce8ff').withAlpha(v.o),outlineWidth:v.w,height:2+i}}));
  },this);
  this.inspectionSpotlight.push(this.viewer.entities.add({position:Cesium.Cartesian3.fromDegrees(lon,lat,12),point:{pixelSize:7,color:Cesium.Color.WHITE,outlineColor:Cesium.Color.fromCssColorString('#42c8f5'),outlineWidth:3,disableDepthTestDistance:Number.POSITIVE_INFINITY}}));
  this.scene.requestRender();
};

MeteoGlobe.prototype._showInspectionStatus = function(title, detail, status) {
  var el = document.getElementById('meteorium-inspection');
  if (!el) {
    el = document.createElement('div');
    el.id = 'meteorium-inspection';
    el.style.cssText = 'position:absolute;left:18px;top:18px;z-index:160;width:min(360px,calc(100% - 36px));padding:16px 18px;background:rgba(12,19,27,.96);border:1px solid rgba(148,163,184,.24);border-left:2px solid #55b8d7;border-radius:7px;color:#e7edf2;font:13px/1.55 "IBM Plex Sans",Arial,sans-serif;box-shadow:0 18px 48px rgba(0,0,0,.42);pointer-events:auto;backdrop-filter:blur(16px)';
    this.container.appendChild(el);
  }
  var safe = function(value){ return String(value).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];}); };
  el.innerHTML = '<div style="display:flex;align-items:center;gap:8px;padding-bottom:10px;border-bottom:1px solid rgba(148,163,184,.16)"><span style="font:600 10px/1.2 \'IBM Plex Sans\',Arial,sans-serif;letter-spacing:.12em;text-transform:uppercase;color:#8ca6b8">SITE INSPECTION</span><span style="margin-left:auto;font:10px \'IBM Plex Mono\',monospace;color:#6e8798">GEO / 01</span><button type="button" id="meteorium-inspection-close" aria-label="Close inspection" style="margin-left:8px;background:none;border:0;color:#9aaab6;cursor:pointer;font-size:18px">×</button></div><div style="font:600 17px/1.25 \'IBM Plex Sans\',Arial,sans-serif;color:#f2f5f7;margin:12px 0 5px">' + safe(title) + '</div><div style="font:11px/1.5 \'IBM Plex Mono\',monospace;color:#8ea3b1">' + safe(detail) + '</div><div style="margin-top:12px;padding:9px 10px;background:rgba(255,255,255,.035);border:1px solid rgba(148,163,184,.12);border-radius:4px;font:600 10px/1.4 \'IBM Plex Sans\',Arial,sans-serif;letter-spacing:.06em;color:' + (status === 'error' ? '#e5a46b' : '#80c8df') + '">' + (status === 'loading' ? 'RETRIEVING MAP FEATURES…' : status === 'error' ? 'MAP DATA SERVICE UNAVAILABLE' : safe(status || '')) + '</div><div style="margin-top:10px;font:10px/1.4 \'IBM Plex Sans\',Arial,sans-serif;color:#718392">Map data © OpenStreetMap contributors. Coverage varies by location.</div>';
  var close = document.getElementById('meteorium-inspection-close');
  if (close) close.onclick = function(){ el.remove(); };
};

MeteoGlobe.prototype._focusInspectionPoint = function(lon, lat, altitude, duration) {
  lon = Number(lon); lat = Number(lat);
  if (!isFinite(lon) || !isFinite(lat) || Math.abs(lon) > 180 || Math.abs(lat) > 90) return;
  this._setInspectionSpotlight(lon, lat);
  if (this.satelliteFocusEntity) this.viewer.entities.remove(this.satelliteFocusEntity);
  this.satelliteFocusEntity = this.viewer.entities.add({
    id: 'meteorium_selected_location',
    position: Cesium.Cartesian3.fromDegrees(lon, lat, 0),
    point: { pixelSize: 11, color: Cesium.Color.WHITE,
      outlineColor: Cesium.Color.fromCssColorString('#42c8f5'),
      outlineWidth: 3, heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
      disableDepthTestDistance: Number.POSITIVE_INFINITY }
  });
  this.viewer.camera.flyTo({
    destination: Cesium.Cartesian3.fromDegrees(lon, lat, altitude || 18000),
    duration: duration || 4.2,
    orientation: { heading:0, pitch:-Math.PI/2, roll:0 }
  });
  this.scene.requestRender();
};

MeteoGlobe.prototype._inspectLocation = function(lon, lat, label) {
  var self = this;
  if (!isFinite(lon) || !isFinite(lat) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return;
  var requestId = (this._localRequestId || 0) + 1;
  this._localRequestId = requestId;
  this._clearLocalFeatures();
  this._focusInspectionPoint(lon, lat, 18000, 4.2);
  if (this.opts.onLocationSelect) this.opts.onLocationSelect({ lon:lon, lat:lat, label:label || 'Selected location', status:'loading' });
  this._showInspectionStatus(label || lat.toFixed(4) + ', ' + lon.toFixed(4),
    lat.toFixed(5) + '° N/S  ·  ' + lon.toFixed(5) + '° E/W  ·  1.8 km radius', 'loading');

  var radius = 2500;
  var query = '[out:json][timeout:40];(way["building"](around:' + radius + ',' + lat + ',' + lon + ');way["highway"](around:' + radius + ',' + lat + ',' + lon + ');way["waterway"](around:' + radius + ',' + lat + ',' + lon + ');way["railway"](around:' + radius + ',' + lat + ',' + lon + ');way["power"](around:' + radius + ',' + lat + ',' + lon + ');way["man_made"](around:' + radius + ',' + lat + ',' + lon + ');way["landuse"](around:' + radius + ',' + lat + ',' + lon + ');way["natural"](around:' + radius + ',' + lat + ',' + lon + '););out geom;';
  // Use GET to avoid browser CORS preflight, and rotate public Overpass
  // instances because individual community servers rate-limit or go offline.
  function fetchOverpass() {
    var endpoints = [
      'https://ovp.dresel.systems/api-as/interpreter',
      'https://overpass.private.coffee/api/interpreter',
      'https://overpass.kumi.systems/api/interpreter',
      'https://overpass-api.de/api/interpreter',
      'https://overpass.nchc.org.tw/api/interpreter'
    ];
    var lastError = null;
    function attempt(index) {
      if (index >= endpoints.length) return Promise.reject(lastError || new Error('All OpenStreetMap query endpoints failed'));
      var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var timeout = controller ? setTimeout(function(){ controller.abort(); }, 28000) : null;
      var url = endpoints[index] + '?data=' + encodeURIComponent(query);
      return fetch(url, { method:'GET', mode:'cors', credentials:'omit', signal: controller ? controller.signal : undefined })
        .then(function(response) {
          if (!response.ok) throw new Error('Overpass endpoint returned HTTP ' + response.status);
          return response.json();
        })
        .then(function(json) {
          if (!json || !Array.isArray(json.elements)) throw new Error('Invalid OpenStreetMap response');
          return json;
        })
        .catch(function(error) {
          lastError = error;
          return attempt(index + 1);
        })
        .then(function(result) {
          if (timeout) clearTimeout(timeout);
          return result;
        }, function(error) {
          if (timeout) clearTimeout(timeout);
          throw error;
        });
    }
    return attempt(0);
  }
  fetchOverpass().then(function(data) {
    if (self.destroyed || requestId !== self._localRequestId) return;
    var elements = Array.isArray(data.elements) ? data.elements : [];
    var counts = { buildings:0, roads:0, waterways:0, rail:0, utilities:0 };
    elements.forEach(function(item) {
      if (!item || !Array.isArray(item.geometry) || item.geometry.length < 2) return;
      var coords = [];
      item.geometry.forEach(function(p) {
        if (p && isFinite(p.lon) && isFinite(p.lat) && Math.abs(p.lon) <= 180 && Math.abs(p.lat) <= 90) coords.push(p.lon, p.lat);
      });
      if (coords.length < 4) return;
      var tags = item.tags || {};
      var entity = null;
      if (tags.building && coords.length >= 6) {
        var levels = parseFloat(tags['building:levels']);
        var height = parseFloat(tags.height);
        var metres = isFinite(height) ? Math.max(4, Math.min(height, 180)) : (isFinite(levels) ? Math.max(4, Math.min(levels * 3.2, 180)) : 12);
        try {
          entity = self.viewer.entities.add({
            name: tags.name || tags.building || 'Mapped building',
            polygon: {
              hierarchy: Cesium.Cartesian3.fromDegreesArray(coords),
              material: Cesium.Color.fromCssColorString('#8fb7c9').withAlpha(0.62),
              outline: true,
              outlineColor: Cesium.Color.fromCssColorString('#b9d9e6').withAlpha(0.82),
              height: 0,
              extrudedHeight: metres,
              perPositionHeight: false
            }
          });
          counts.buildings++;
        } catch (e) {}
      } else if (tags.waterway) {
        try {
          entity = self.viewer.entities.add({ name: tags.name || tags.waterway,
            polyline: { positions: Cesium.Cartesian3.fromDegreesArray(coords), width: tags.waterway === 'river' ? 4 : 2.5, material: Cesium.Color.fromCssColorString('#36b8e8').withAlpha(0.95), clampToGround: true } });
          counts.waterways++;
        } catch (e) {}
      } else if (tags.highway) {
        var major = /motorway|trunk|primary|secondary/.test(tags.highway);
        try {
          entity = self.viewer.entities.add({ name: tags.name || tags.highway,
            polyline: { positions: Cesium.Cartesian3.fromDegreesArray(coords), width: major ? 2.6 : 1.25, material: Cesium.Color.fromCssColorString(major ? '#f0bd72' : '#d7e1e8').withAlpha(major ? 0.9 : 0.62), clampToGround: true } });
          counts.roads++;
        } catch (e) {}
      } else if (tags.railway) {
        try {
          entity = self.viewer.entities.add({ name: tags.name || tags.railway,
            polyline: { positions: Cesium.Cartesian3.fromDegreesArray(coords), width: 2, material: Cesium.Color.fromCssColorString('#c69be8').withAlpha(0.9), clampToGround: true } });
          counts.rail++;
        } catch (e) {}
      } else if (tags.power) {
        try {
          entity = self.viewer.entities.add({ name: tags.name || tags.power,
            polyline: { positions: Cesium.Cartesian3.fromDegreesArray(coords), width: 1.5, material: Cesium.Color.fromCssColorString('#f3dc76').withAlpha(0.9), clampToGround: true } });
          counts.utilities++;
        } catch (e) {}
      }
      if (entity) self.localFeatureEntities.push(entity);
    });
    if (requestId !== self._localRequestId) return;
    var total = counts.buildings + counts.roads + counts.waterways + counts.rail + counts.utilities;
    var summary = counts.buildings + ' buildings  ·  ' + counts.roads + ' roads  ·  ' + counts.waterways + ' waterways  ·  ' + counts.rail + ' rail  ·  ' + counts.utilities + ' utilities';
    self._showInspectionStatus(label || 'Selected location', summary, total ? 'MAP FEATURES LOADED' : 'NO MAPPED FEATURES IN THIS AREA');
    if (self.opts.onLocationSelect) self.opts.onLocationSelect({ lon:lon, lat:lat, label:label || 'Selected location', status:'loaded', counts:counts, features:elements.slice(0,80).map(function(item){ return { name:(item.tags && (item.tags.name || item.tags.amenity || item.tags.building || item.tags.highway || item.tags.waterway || item.tags.man_made)) || 'Mapped feature', type:(item.tags && (item.tags.building ? 'Building' : item.tags.highway ? 'Road' : item.tags.waterway ? 'Waterway' : item.tags.railway ? 'Railway' : item.tags.power ? 'Utility' : item.tags.amenity || item.tags.man_made)) || 'Map feature' }; }) });
    self.scene.requestRender();
  }).catch(function(error) {
    if (requestId !== self._localRequestId) return;
    console.warn('[MeteoGlobe] Local feature query failed:', error);
    self._showInspectionStatus(label || 'Selected location', 'All public map-data endpoints failed or blocked the request. This is a data-service/network issue, not missing map geometry.', 'error');
  });
};

/* ── EVENTS ── */
MeteoGlobe.prototype._bindEvents = function() {
  var self = this;
  var handler = new Cesium.ScreenSpaceEventHandler(this.viewer.canvas);

  // Hover → highlight
  handler.setInputAction(function(movement) {
    var picked = self.scene.pick(movement.endPosition);
    if (Cesium.defined(picked) && picked.id) {
      var entity = picked.id;
      if (entity.id && entity.id.indexOf('asset_') === 0) {
        var assetId = entity.id.replace('asset_', '');
        var asset = self.assets.find(function(a){ return a.id === assetId; });
        if (asset && self.opts.onHover) self.opts.onHover(asset, movement.endPosition);
      }
    } else {
      if (self.opts.onHover) self.opts.onHover(null, null);
    }
  }, Cesium.ScreenSpaceEventType.MOUSE_MOVE);

  // Click → resolve registered assets robustly, otherwise inspect the clicked terrain.
  handler.setInputAction(function(click) {
    var picked = self.scene.pick(click.position);
    var pickedEntity = picked && picked.id;
    var pickedId = typeof pickedEntity === 'string' ? pickedEntity : (pickedEntity && pickedEntity.id);
    if (pickedId && pickedId.indexOf('asset_') === 0) {
      var assetId = pickedId.slice(6);
      var asset = self.assets.find(function(a){ return String(a.id) === assetId; });
      if (asset) {
        if (self.opts.onSelect) self.opts.onSelect(asset);
        self._inspectLocation(Number(asset.lon), Number(asset.lat), asset.name);
        return;
      }
    }
    var ray = self.viewer.camera.getPickRay(click.position);
    var cartesian = ray && self.scene.globe.pick(ray, self.scene);
    if (!cartesian) return;
    var cartographic = Cesium.Cartographic.fromCartesian(cartesian);
    var lon = Cesium.Math.toDegrees(cartographic.longitude);
    var lat = Cesium.Math.toDegrees(cartographic.latitude);
    self._inspectLocation(lon, lat);
  }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

  // Double-click → deep zoom
  handler.setInputAction(function(dbl) {
    var picked = self.scene.pick(dbl.position);
    if (Cesium.defined(picked) && picked.id) {
      var entity = picked.id;
      if (entity.id && entity.id.indexOf('asset_') === 0) {
        var assetId = entity.id.replace('asset_', '');
        var asset = self.assets.find(function(a){ return a.id === assetId; });
        if (asset) {
          self.viewer.camera.flyTo({
            destination: Cesium.Cartesian3.fromDegrees(asset.lon, asset.lat, self.mapType === 'satellite' ? 350000 : 1800000),
            duration: 3.8,
            orientation: { heading:0, pitch: -Math.PI/4, roll:0 }
          });
        }
      }
    }
  }, Cesium.ScreenSpaceEventType.LEFT_DOUBLE_CLICK);

  this._cesiumHandler = handler;
};

/* ── CAMERA CONTROLS ── */
MeteoGlobe.prototype.flyToAsset = function(asset, alt) {
  alt = alt || (this.mapType === 'satellite' ? 850000 : 3000000);
  this.viewer.camera.flyTo({
    destination: Cesium.Cartesian3.fromDegrees(asset.lon, asset.lat, alt),
    duration: 4.0,
    orientation: { heading:0, pitch: -Math.PI/3.5, roll:0 }
  });
};

MeteoGlobe.prototype.flyToGlobal = function() {
  this.viewer.camera.flyTo({
    destination: Cesium.Cartesian3.fromDegrees(0.0, 12.0, 22000000),
    duration: 4.5,
    orientation: { heading:0, pitch: -Math.PI/2, roll:0 }
  });
};

MeteoGlobe.prototype.addAsset = function(asset) {
  this.assets.push(asset);
  this._addSingleAssetPin(asset);
  this._addSingleWarningTab(asset);
  this._rebuildHeatmap();
};

MeteoGlobe.prototype._addSingleAssetPin = function(asset) {
  var self = this;
  var rs = riskScore(asset.cr);

  var pinSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="40"><path d="M16 0 C7.16 0 0 7.16 0 16 C0 28 16 40 16 40 C16 40 32 28 32 16 C32 7.16 24.84 0 16 0z" fill="rgba(2,9,18,0.9)" stroke="' + rs.col + '" stroke-width="1.5"/><circle cx="16" cy="16" r="6" fill="' + rs.col + '"/></svg>';
  var blob = new Blob([pinSvg], { type: 'image/svg+xml' });
  var url = URL.createObjectURL(blob);
  this._billboardUrls.push(url);

  var entity = this.viewer.entities.add({
    id: 'asset_' + asset.id,
    name: asset.name,
    position: Cesium.Cartesian3.fromDegrees(asset.lon, asset.lat, 0),
    billboard: {
      image: url,
      width: 32, height: 40,
      verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
      heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
      scaleByDistance: new Cesium.NearFarScalar(1000000, 1.2, 20000000, 0.6),
    }
  });
  this.assetEntities[asset.id] = entity;
};

/* ── Add warning tab for a single asset (called on addAsset after init) ── */
MeteoGlobe.prototype._addSingleWarningTab = function(asset) {
  if (asset.cr < 0.45) return; // Only ELEVATED and above get a tab
  var rs = riskScore(asset.cr);
  var billboardUrl = makeWarningBillboard(asset, rs);
  this._billboardUrls.push(billboardUrl);

  var entity = this.viewer.entities.add({
    id: 'warn_' + asset.id,
    position: Cesium.Cartesian3.fromDegrees(asset.lon, asset.lat, 800000 + asset.cr * 400000),
    billboard: {
      image: billboardUrl,
      width: 200,
      height: 56,
      verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
      horizontalOrigin: Cesium.HorizontalOrigin.CENTER,
      heightReference: Cesium.HeightReference.NONE,
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
      scaleByDistance: new Cesium.NearFarScalar(500000, 1.3, 15000000, 0.7),
      translucencyByDistance: new Cesium.NearFarScalar(500000, 1.0, 18000000, 0.0),
      show: asset.cr >= 0.65,
    },
  });
  this.warningBillboards.push({ entity: entity, asset: asset, rs: rs });
};

/* ── DESTROY ── */
MeteoGlobe.prototype.destroy = function() {
  this.destroyed = true;
  if (this._heatFrame) cancelAnimationFrame(this._heatFrame);
  if (this._cesiumHandler) this._cesiumHandler.destroy();
  this._billboardUrls.forEach(function(u){ URL.revokeObjectURL(u); });
  if (this.threeRenderer) {
    this.threeRenderer.dispose();
    this.threeRenderer.forceContextLoss();
  }
  if (this.viewer) this.viewer.destroy();
};

/* ──────────────────────────────────────────────
   EXPORT
   ────────────────────────────────────────────── */
window.MeteoGlobe = MeteoGlobe;
window.GlobeRiskScore = riskScore;
