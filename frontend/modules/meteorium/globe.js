/* Meteorium · Cesium asset pins, stored scores and mapped features. */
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

function makeWarningBillboard(asset, rs) {
  function svgText(v, n) {
    return String(v || '').slice(0, n).replace(/[<>&]/g, function(ch){ return '&#'+ch.charCodeAt(0)+';'; });
  }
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
    '<text x="8" y="34" font-family="\'Martian Mono\',monospace" font-size="9" fill="#E0F0FF" opacity="0.9">' + svgText(asset.name, 22) + '</text>',
    // Type indicator
    '<text x="160" y="17.5" font-family="\'Martian Mono\',monospace" font-size="7" fill="#7BA4C0" text-anchor="end">' + svgText(asset.type, 6).toUpperCase() + '</text>',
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
  this.assetEntities = {};
  this.warningBillboards = [];
  this.destroyed = false;
  this._billboardUrls = [];
  this._warningVisible = {};
  this._animFrame = null;
}

MeteoGlobe.prototype.init = function() {
  this._initCesium();
  this._addGlowAtmosphere();

  this._addAssetPins();

  this._bindEvents();
};

/* ── CESIUM INIT ── */
MeteoGlobe.prototype._initCesium = function() {
  var self = this;

  // Set Cesium Ion token (user should replace with their own from cesium.com/ion)
  if (window.CESIUM_ION_TOKEN) {
    Cesium.Ion.defaultAccessToken = window.CESIUM_ION_TOKEN;
  }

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
    baseLayer: new Cesium.ImageryLayer(new Cesium.UrlTemplateImageryProvider({
      url:'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      maximumLevel:19,
      credit:'Esri, Maxar, Earthstar Geographics, and the GIS User Community'
    })),
    terrainProvider: new Cesium.EllipsoidTerrainProvider(),
  });

  this.baseImageryLayer = this.viewer.imageryLayers.get(0);
  this.mapType = 'satellite';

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
  scene.backgroundColor = Cesium.Color.BLACK;
  scene.globe.baseColor = new Cesium.Color(0.02, 0.06, 0.12, 1.0);
  scene.globe.enableLighting = false;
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
    destination: Cesium.Cartesian3.fromDegrees(79, 22, 13500000),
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

function motionDuration(seconds) {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 0 : seconds;
}
MeteoGlobe.prototype.zoom = function(factor) {
  var camera=this.viewer.camera, current=camera.positionCartographic;
  camera.flyTo({
    destination: Cesium.Cartesian3.fromRadians(current.longitude,current.latitude,
      Math.min(35000000,Math.max(120,current.height*factor))),
    orientation:{heading:camera.heading,pitch:camera.pitch,roll:camera.roll},
    duration:motionDuration(.32)
  });
};

MeteoGlobe.prototype.point = function(p) {
  var world = Cesium.Cartesian3.fromDegrees(p.lon,p.lat);
  // In unit-sphere space a surface point faces the camera above its tangent plane.
  var ellipsoid = this.scene.globe.ellipsoid;
  var camera = ellipsoid.transformPositionToScaledSpace(this.viewer.camera.positionWC);
  var normal = ellipsoid.transformPositionToScaledSpace(world);
  if(Cesium.Cartesian3.dot(camera,normal)<1)return null;
  var pos = this.scene.cartesianToCanvasCoordinates(world);
  return pos ? [pos.x,pos.y] : null;
};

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
    if (!Number.isFinite(asset.cr) || asset.cr < 0.45) return;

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
  this.warningBillboards.forEach(function(wb) {
    wb.entity.billboard.show = wb.asset.cr >= 0.65;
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
        // Selecting a stored asset must not start an external locality lookup.
        return;
      }
    }
    var ray = self.viewer.camera.getPickRay(click.position);
    var cartesian = ray && self.scene.globe.pick(ray, self.scene);
    if (!cartesian) return;
    var cartographic = Cesium.Cartographic.fromCartesian(cartesian);
    var lon = Cesium.Math.toDegrees(cartographic.longitude);
    var lat = Cesium.Math.toDegrees(cartographic.latitude);
    if(self.opts.onLocationSelect) self.opts.onLocationSelect({lat:lat,lon:lon});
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
            duration: motionDuration(1.2),
            orientation: { heading:0, pitch: -Math.PI/2, roll:0 }
          });
        }
      }
    }
  }, Cesium.ScreenSpaceEventType.LEFT_DOUBLE_CLICK);

  this._cesiumHandler = handler;
};

/* ── CAMERA CONTROLS ── */
MeteoGlobe.prototype.flyToAsset = function(asset, alt) {
  if (!asset || !Number.isFinite(asset.lon) || !Number.isFinite(asset.lat)) return;
  alt = alt || (this.mapType === 'satellite' ? 850000 : 3000000);
  this.viewer.camera.flyTo({
    destination: Cesium.Cartesian3.fromDegrees(asset.lon, asset.lat, alt),
    duration: motionDuration(1.1),
    orientation: { heading:0, pitch: -Math.PI/2, roll:0 }
  });
};

MeteoGlobe.prototype.flyToGlobal = function() {
  this.viewer.camera.flyTo({
    destination: Cesium.Cartesian3.fromDegrees(79, 22, 13500000),
    duration: motionDuration(1.3),
    orientation: { heading:0, pitch: -Math.PI/2, roll:0 }
  });
};

// Replace only registry entities. Preserve independent, time-limited FIRMS markers.
MeteoGlobe.prototype.replaceAssets = function(assets) {
  var entities = this.viewer.entities, self = this;
  this.assets.forEach(function(a) {
    entities.removeById('asset_' + a.id);
    entities.removeById('warn_' + a.id);
  });
  this._billboardUrls.forEach(function(url){ URL.revokeObjectURL(url); });
  this._billboardUrls = [];
  this.assets = [];
  this.assetEntities = {};
  this.warningBillboards = [];
  this._warningVisible = {};
  assets.forEach(function(a) {
    if (Number.isFinite(a.lat) && Number.isFinite(a.lon)) self.addAsset(a);
  });
  this.scene.requestRender();
};

MeteoGlobe.prototype.addAsset = function(asset) {
  this.assets.push(asset);
  this._addSingleAssetPin(asset);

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
  if (!Number.isFinite(asset.cr) || asset.cr < 0.45) return; // Only ELEVATED and above get a tab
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
  if (this._cesiumHandler) this._cesiumHandler.destroy();
  this._billboardUrls.forEach(function(u){ URL.revokeObjectURL(u); });
  if (this.viewer && !this.viewer.isDestroyed()) this.viewer.destroy();
};

/* ──────────────────────────────────────────────
   EXPORT
   ────────────────────────────────────────────── */
window.MeteoGlobe = MeteoGlobe;
window.GlobeRiskScore = riskScore;
