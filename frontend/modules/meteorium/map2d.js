/* Local equirectangular fallback. Coordinates are in degrees, longitudes wrap at 180.
   Land polygons only, no political boundaries. See docs/METEORIUM_V04.md for provenance. */
(function () {
  'use strict';
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const wrap = lon => ((lon + 180) % 360 + 360) % 360 - 180;
  const valid = a => a && Number.isFinite(a.lat) && Math.abs(a.lat) <= 90 &&
    Number.isFinite(a.lon) && Math.abs(a.lon) <= 180;

  class SiteMap {
    constructor(host, select) {
      this.host = host;
      this.select = select;
      this.assets = [];
      this.detections = [];
      this.land = null;
      this.lon = 79;
      this.lat = 22;
      this.span = 48;
      this.hits = [];
    }
    init() {
      this.host.classList.add('site-map');
      this.host.innerHTML =
        '<canvas tabindex="0" aria-label="2D map. Use arrows to pan, plus or minus to zoom."></canvas>' +
        '<div class="map-caption"><strong>2D MAP</strong><span>3D unavailable</span></div>' +
        '<div class="map-zoom"><button aria-label="Zoom in">+</button><button aria-label="Zoom out">−</button></div>' +
        '<div class="map-legend"><span>Sites</span><span>FIRMS detections</span></div><div class="map-key">Loading coastline…</div><output class="map-info" hidden></output>';
      const canvas = this.canvas = this.host.querySelector('canvas');
      this.ctx = canvas.getContext('2d');
      if (!this.ctx) throw Error('Canvas unavailable');
      this.info = this.host.querySelector('output');
      const key = this.host.querySelector('.map-key');
      fetch('modules/meteorium/land-110m.json?v=1').then(r => {
        if (!r.ok) throw Error('Missing land geometry');
        return r.json();
      }).then(land => {
        if (!Array.isArray(land) || !land.length) throw Error('Empty land geometry');
        this.land = land;
        this.draw();
        key.textContent = 'Natural Earth · 1:110m · Approximate coastline';
      }).catch(() => {
        this.land = null;
        key.textContent = 'Coordinate grid · Coastline unavailable';
        this.draw();
      });
      this.host.querySelectorAll('.map-zoom button').forEach((b,i) => {
        b.onclick = () => this.zoom(i ? 1.6 : 1/1.6);
      });
      let drag;
      canvas.onpointerdown = e => {
        canvas.setPointerCapture(e.pointerId);
        drag = {x:e.clientX,y:e.clientY,lat:this.lat,lon:this.lon,moved:false};
      };
      canvas.onpointermove = e => {
        if (!drag) return;
        const dx = e.clientX-drag.x, dy = e.clientY-drag.y;
        if (!drag.moved && Math.hypot(dx,dy)<4) return;
        drag.moved = true;
        this.lon = wrap(drag.lon-dx/this.scale);
        this.lat = clamp(drag.lat+dy/this.scale,-90,90);
        this.draw();
      };
      canvas.onpointercancel = () => {drag=null;};
      canvas.onpointerup = e => {
        if (drag && !drag.moved) {
          const hit = this.nearest(e.offsetX,e.offsetY);
          if (hit) {
            if (hit.asset) this.select(hit.asset);
            this.info.textContent = hit.label;
          }
          this.info.hidden = !hit;
        }
        drag = null;
      };
      canvas.onkeydown = e => {
        if (['+','=','-'].includes(e.key)) this.zoom(e.key==='-' ? 1.6 : 1/1.6);
        else {
          const delta = {ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,1],ArrowDown:[0,-1]}[e.key];
          if (!delta) return;
          this.lon=wrap(this.lon+delta[0]*this.span/8);
          this.lat=clamp(this.lat+delta[1]*this.span/8,-90,90);
          this.draw();
        }
        e.preventDefault();
      };
      this.resize = new ResizeObserver(() => this.draw());
      this.resize.observe(this.host);
      this.draw();
    }
    nearest(x,y) {
      let closest, distance=15;
      // A larger touch target must never steal a click closer to a neighboring pin.
      // Resolve exact ties in paint order so the visible pin stays selectable.
      for (const hit of this.hits) {
        const d=Math.hypot(x-hit.x,y-hit.y);
        if (d<=distance) { distance=d; closest=hit; }
      }
      return closest;
    }
    zoom(factor) { this.span=clamp(this.span*factor,1,360); this.draw(); }
    flyToGlobal() { this.lon=79; this.lat=22; this.span=48; this.draw(); }
    flyToAsset(site) {
      if (!valid(site)) return;
      this.lon=site.lon; this.lat=site.lat; this.span=6;
      this.draw();
    }
    replaceAssets(list) { this.assets=list.filter(valid); this.draw(); }
    replaceDetections(list) { this.detections=list.filter(valid); this.draw(); }
    point(site) {
      return [this.width/2 + wrap(site.lon-this.lon)*this.scale,
              this.height/2 + (this.lat-site.lat)*this.scale];
    }
    draw() {
      if (!this.canvas) return;
      const w=this.width=this.host.clientWidth, h=this.height=this.host.clientHeight;
      if (!w || !h) return;
      const ctx=this.ctx, pixel=Math.min(window.devicePixelRatio || 1,2);
      this.canvas.width=Math.round(w*pixel);
      this.canvas.height=Math.round(h*pixel);
      ctx.setTransform(pixel,0,0,pixel,0,0);
      const scale=this.scale=Math.max(w/360,Math.min(w,h*1.35)/this.span);
      this.info.hidden=true;
      this.hits=[];
      ctx.fillStyle='#041523'; ctx.fillRect(0,0,w,h);
      if (this.land) {
        ctx.save();
        ctx.translate(w/2-this.lon*scale,h/2+this.lat*scale);
        ctx.scale(scale,-scale);
        ctx.fillStyle='#103143'; ctx.strokeStyle='#407588'; ctx.lineWidth=1/scale;
        for (const offset of [-360,0,360]) {
          if (Math.abs(this.lon-offset)>180+w/(2*scale)) continue;
          ctx.beginPath();
          for (const polygon of this.land) for (const ring of polygon) {
            for (let i=0;i<ring.length;i++) {
              const x=ring[i][0]+offset, y=ring[i][1];
              if (i===0) ctx.moveTo(x,y); else ctx.lineTo(x,y);
            }
            ctx.closePath();
          }
          ctx.fill('evenodd'); ctx.stroke();
        }
        ctx.restore();
      }
      const step=[.1,.25,.5,1,2,5,10,15,30,60,90].find(n=>n*scale>=72) || 90;
      ctx.strokeStyle='rgba(121,196,216,.14)'; ctx.fillStyle='#78a4b7'; ctx.font='10px monospace';
      ctx.beginPath();
      for(let i=Math.ceil((this.lon-w/(2*scale))/step);i*step<=this.lon+w/(2*scale);i++){
        const x=w/2+(i*step-this.lon)*scale;
        ctx.moveTo(x,0); ctx.lineTo(x,h);
        ctx.fillText(+wrap(i*step).toFixed(2)+'°',x+4,h-54);
      }
      for(let i=Math.ceil(-90/step);i*step<=90;i++){
        const y=h/2+(this.lat-i*step)*scale;
        if (y<0 || y>h) continue;
        ctx.moveTo(0,y); ctx.lineTo(w,y); ctx.fillText(+(i*step).toFixed(2)+'°',8,y-5);
      }
      ctx.stroke();
      const circle=(x,y,r,color)=>{ctx.fillStyle=color;ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();};
      for (const d of this.detections) {
        const [x,y]=this.point(d);
        circle(x,y,5,'#ffe6ad'); circle(x,y,3.5,'#f56c30');
        this.hits.push({x,y,label:'NASA FIRMS · '+d.instrument+' · '+d.acquired});
      }
      const labels=[];
      ctx.font='500 12px system-ui, sans-serif';
      for (const asset of this.assets) {
        const [x,y]=this.point(asset);
        if (x<0 || x>w || y<0 || y>h) continue;
        const name=String(asset.name || asset.id);
        const label=name+' · '+asset.lat.toFixed(4)+'°, '+asset.lon.toFixed(4)+'°';
        this.hits.push({x,y,label,asset});
        circle(x,y,13,'rgba(58,192,240,.21)'); circle(x,y,6,'#a4ecff'); circle(x,y,4,'#0082b1');
        const title=name.length>25?name.slice(0,24)+'…':name;
        const size=ctx.measureText(title).width+16;
        const left=clamp(x+11,2,Math.max(2,w-size-4));
        const top=[y-30,y+10,y-55].find(t=>t>0&&t<h-22&&labels.every(r=>Math.abs(r.top-t)>23||left>r.right||left+size<r.left));
        if (top==null) continue;
        labels.push({left,top,right:left+size});
        ctx.fillStyle='rgba(0,12,24,.88)';ctx.fillRect(left,top,size,22);
        ctx.fillStyle='#def3fa';ctx.fillText(title,left+8,top+15);
      }
    }
  }
  window.MeteoriumSiteMap = SiteMap;
})();
