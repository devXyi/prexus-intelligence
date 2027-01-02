/* Local equirectangular fallback. Coordinates are in degrees, longitudes wrap at 180.
   Land polygons only, no political boundaries. See docs/METEORIUM_V04.md for provenance. */
(function () {
  'use strict';
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const wrap = lon => ((lon + 180) % 360 + 360) % 360 - 180;
  const valid = a => a && Number.isFinite(a.lat) && Math.abs(a.lat) <= 90 &&
    Number.isFinite(a.lon) && Math.abs(a.lon) <= 180;

  let sharedRelief;
  class SiteMap {
    constructor(host, select, choose) {
      this.host = host;
      this.select = select;
      this.choose = choose;
      this.zoomLevel = 1;
      this.round = !!window.MeteoriumEarth;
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
        '<canvas tabindex="0" aria-label="Map. Drag or use arrow keys to pan. Plus and minus zoom. Enter selects the center."></canvas>' +
        '<div class="map-key">Loading coastline…</div><output class="map-info" hidden></output>';
      const canvas = this.canvas = this.host.querySelector('canvas');
      this.ctx = canvas.getContext('2d');
      if (!this.ctx) throw Error('Canvas unavailable');
      this.info = this.host.querySelector('output');
      const key = this.host.querySelector('.map-key');
      const credit=()=>{
        if(this.destroyed)return;
        key.textContent=this.round&&this.relief?'Relief · NOAA ETOPO1':
          this.land?'Coastline · Natural Earth 1:110m':'Coordinate grid · Basemap unavailable';
      };
      this.credit=credit;
      if (window.MeteoriumEarth?.relief) {
        sharedRelief ||= window.MeteoriumEarth.relief();
        sharedRelief.then(image=>{
          if(this.destroyed)return;
          this.relief=image;this.mask=null;credit();this.draw();
        }).catch(()=>{sharedRelief=null;});
      }
      fetch('modules/meteorium/land-110m.json?v=1').then(r => {
        if (!r.ok) throw Error('Missing land geometry');
        return r.json();
      }).then(land => {
        if (!Array.isArray(land) || !land.length) throw Error('Empty land geometry');
        if(this.destroyed)return;
        this.land = land;
        if (window.MeteoriumEarth && !this.relief) this.mask=window.MeteoriumEarth.texture(land);
        this.draw();
        credit();
      }).catch(() => {
        this.land = null;
        credit();
        this.draw();
      });
      let drag, pinch;
      const fingers=new Map();
      const distance=()=>{const [a,b]=[...fingers.values()];return Math.hypot(a.x-b.x,a.y-b.y);};
      canvas.onpointerdown = e => {
        if(e.button!==0) return;
        this.stop();
        canvas.setPointerCapture(e.pointerId);
        fingers.set(e.pointerId,{x:e.clientX,y:e.clientY});
        if(fingers.size>1){drag=null;pinch=distance();return;}
        drag = {x:e.clientX,y:e.clientY,lat:this.lat,lon:this.lon,moved:false};
      };
      canvas.onpointermove = e => {
        if(!fingers.has(e.pointerId)) return;
        fingers.set(e.pointerId,{x:e.clientX,y:e.clientY});
        if(fingers.size>1){
          const d=distance();
          if(pinch>0 && d>0) this.zoom(pinch/d,true);
          pinch=d;
          return;
        }
        if (!drag) return;
        const dx = e.clientX-drag.x, dy = e.clientY-drag.y;
        if (!drag.moved && Math.hypot(dx,dy)<5) return;
        drag.moved = true;
        this.lon = wrap(drag.lon-dx/this.scale);
        this.lat = clamp(drag.lat+dy/this.scale,-90,90);
        this.schedule();
      };
      canvas.onpointercancel = e => { fingers.delete(e.pointerId);drag=null; };
      canvas.onpointerup = e => {
        fingers.delete(e.pointerId);
        if (drag && !drag.moved && Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<5) {
          const rect=canvas.getBoundingClientRect();
          const x=e.clientX-rect.left,y=e.clientY-rect.top;
          const hit=this.nearest(x,y);
          this.info.hidden=true;
          if(hit && hit.asset) this.select(hit.asset);
          else {
            const p=hit?.detection || this.coordinates(x,y);
            if(p && this.choose) this.choose({lat:p.lat,lon:p.lon,description:hit?.label});
          }
        }
        drag = null;
      };
      canvas.addEventListener('wheel',e=>{
        e.preventDefault();
        this.zoom(Math.exp(clamp(e.deltaY,-150,150)*.002));
      },{passive:false});
      canvas.onkeydown = e => {
        if(e.key==='Enter' && this.choose) this.choose({lat:this.lat,lon:this.lon});
        else if (['+','=','-'].includes(e.key)) this.zoom(e.key==='-' ? 1.6 : 1/1.6);
        else {
          const delta = {ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,1],ArrowDown:[0,-1]}[e.key];
          if (!delta) return;
          this.stop();
          this.lon=wrap(this.lon+delta[0]*this.width/this.scale/10);
          this.lat=clamp(this.lat+delta[1]*this.height/this.scale/10,-90,90);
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
      return closest || this.labels?.find(r=>x>=r.left && x<=r.right && y>=r.top && y<=r.bottom)?.hit;
    }
    coordinates(x,y){
      if(this.round)return this.camera?.unproject(x,y);
      const lat=this.lat+(this.height/2-y)/this.scale;
      return Math.abs(lat)<=90?{lat,lon:wrap(this.lon+(x-this.width/2)/this.scale)}:null;
    }
    schedule(){
      if(!this.pending)this.pending=requestAnimationFrame(()=>{this.pending=0;this.draw(true);});
      clearTimeout(this.idle);
      this.idle=setTimeout(()=>this.draw(),140);
    }
    stop(){
      if(this.flight){cancelAnimationFrame(this.flight);clearTimeout(this.idle);this.idle=setTimeout(()=>this.draw(),140);}
      this.flight=0;
      this.target=null;
    }
    move(to,duration) {
      this.stop();
      const from={lat:this.lat,lon:this.lon,span:this.span,zoomLevel:this.zoomLevel};
      if(!this.canvas || !duration || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
        Object.assign(this,to);this.draw();return;
      }
      clearTimeout(this.idle);
      if(this.pending)cancelAnimationFrame(this.pending);
      this.pending=0;
      this.target=to;
      const start=performance.now(),delta=wrap(to.lon-from.lon);
      // Shortest route through the date line. Interpolate zoom in log space
      // and pull back on long trips so the arrival stays easy to follow.
      const travel=Math.min(1,Math.hypot(delta,to.lat-from.lat)/65);
      const frame=now=>{
        const t=clamp((now-start)/duration,0,1),s=t*t*(3-2*t);
        const lift=1+Math.sin(Math.PI*s)*travel*1.7;
        this.lon=wrap(from.lon+delta*s);
        this.lat=from.lat+(to.lat-from.lat)*s;
        this.span=Math.min(360,from.span*(to.span/from.span)**s*lift);
        this.zoomLevel=Math.max(.8,from.zoomLevel*(to.zoomLevel/from.zoomLevel)**s/lift);
        if(t<1){this.draw(true);this.flight=requestAnimationFrame(frame);}
        else {this.flight=0;this.target=null;Object.assign(this,to);this.draw();}
      };
      this.flight=requestAnimationFrame(frame);
    }
    zoom(factor,instant=false) {
      const camera=this.target||this;
      const to={lat:camera.lat,lon:camera.lon,zoomLevel:camera.zoomLevel,span:camera.span};
      if(this.round)to.zoomLevel=clamp(to.zoomLevel/factor,.73,90);
      else to.span=clamp(to.span*factor,.04,360);
      if(instant){this.stop();Object.assign(this,to);this.schedule();}
      else this.move(to,260);
    }
    flyToGlobal() { this.move({lon:79,lat:22,span:48,zoomLevel:1},680); }
    flyToAsset(site,alt) {
      if (!valid(site)) return;
      const close=alt===15000, preview=alt===0;
      const span=preview?Math.min(38,this.span):close?Math.max(.04,this.span/3):6;
      const zoomLevel=preview?Math.max(1.45,this.zoomLevel):close?Math.min(90,this.zoomLevel*3):4;
      this.move({lat:site.lat,lon:site.lon,span,zoomLevel},preview?520:800);
    }
    setMode(round){
      this.stop();
      this.round=round;
      this.credit?.();
      this.draw();
    }
    destroy(){
      this.stop();
      this.destroyed=true;
      this.resize?.disconnect();
      clearTimeout(this.idle);
      cancelAnimationFrame(this.pending);
    }
    setSurface(layer){
      this.surface=layer;
      this.draw();
    }
    paintFlat(ctx,w,h,fast,layer){
      const scale=Math.min(1,(fast?430:1550)/Math.max(w,h));
      const buffer=this.fieldBuffer ||= document.createElement('canvas');
      const width=Math.max(1,Math.round(w*scale)),height=Math.max(1,Math.round(h*scale));
      const key=[width,height,w,h,this.lat,this.lon,this.scale].join('/');
      if(buffer.layer!==layer||buffer.key!==key){
        buffer.width=width;buffer.height=height;
        const context=buffer.getContext('2d'),frame=context.createImageData(width,height);
        const color=window.MeteoriumLayers.colors(layer);
        for(let y=0;y<height;y++){
          const lat=this.lat+(height/2-y-.5)*h/(height*this.scale);
          if(Math.abs(lat)>90)continue;
          for(let x=0;x<width;x++){
            const ink=color(lat,wrap(this.lon+(x+.5-width/2)*w/(width*this.scale)));
            if(!ink)continue;
            const i=(y*width+x)*4;
            frame.data[i]=ink[0];frame.data[i+1]=ink[1];frame.data[i+2]=ink[2];frame.data[i+3]=176;
          }
        }
        context.putImageData(frame,0,0);buffer.key=key;buffer.layer=layer;
      }
      ctx.save();ctx.imageSmoothingEnabled=false;
      ctx.drawImage(buffer,0,0,w,h);ctx.restore();
    }
    replaceAssets(list) { this.assets=list.filter(valid); this.draw(); }
    replaceDetections(list) { this.detections=list.filter(valid); this.draw(); }
    point(site) {
      if(this.round)return this.camera.project(site);
      return [this.width/2 + wrap(site.lon-this.lon)*this.scale,
              this.height/2 + (this.lat-site.lat)*this.scale];
    }
    draw(fast=false) {
      if (this.destroyed || !this.canvas) return;
      const w=this.width=this.host.clientWidth, h=this.height=this.host.clientHeight;
      if (!w || !h) return;
      const ctx=this.ctx, pixel=Math.min(window.devicePixelRatio || 1,2);
      if(this.canvas.width!==Math.round(w*pixel))this.canvas.width=Math.round(w*pixel);
      if(this.canvas.height!==Math.round(h*pixel))this.canvas.height=Math.round(h*pixel);
      ctx.setTransform(pixel,0,0,pixel,0,0);
      ctx.clearRect(0,0,w,h);
      const scale=this.scale=Math.max(w/360,Math.min(w,h*1.35)/this.span);
      this.info.hidden=true;
      this.hits=[];
      const layer=this.surface && !(this.surface.expires<=Date.now())?this.surface:null;
      if(this.round) {
        // Leave room for floating controls on short tablet and phone views.
        const compact=w<=820 && !document.body.classList.contains('focus-map');
        const pad=compact?Math.min(150,h*.32):0;
        const fit=compact?Math.min(1,Math.max(1,h-pad)/(.862*h)):1;
        this.camera=new window.MeteoriumEarth(w,h,this.lat,this.lon,this.zoomLevel*fit);
        this.scale=this.camera.radius*Math.PI/180;
        this.camera.paint(ctx,this.mask,fast || (!this.mask && !this.relief),this.relief,layer);
      } else {
      ctx.fillStyle='#101112'; ctx.fillRect(0,0,w,h);
      if (this.land) {
        ctx.save();
        ctx.translate(w/2-this.lon*scale,h/2+this.lat*scale);
        ctx.scale(scale,-scale);
        ctx.fillStyle='#353634'; ctx.strokeStyle='#777875'; ctx.lineWidth=1/scale;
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
      if(layer)this.paintFlat(ctx,w,h,fast,layer);
      const step=[.1,.25,.5,1,2,5,10,15,30,60,90].find(n=>n*scale>=72) || 90;
      ctx.strokeStyle='rgba(240,240,240,.13)'; ctx.fillStyle='#acaeaa'; ctx.font='10px monospace';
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
      }
      const circle=(x,y,r,color)=>{ctx.fillStyle=color;ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();};
      for (const d of this.detections) {
        const xy=this.point(d); if(!xy)continue; const [x,y]=xy;
        circle(x,y,5,'#ffe6ad'); circle(x,y,3.5,'#f56c30');
        this.hits.push({x,y,detection:d,label:'NASA FIRMS · '+d.instrument+' · '+d.acquired});
      }
      const style=getComputedStyle(this.host);
      const accent=style.getPropertyValue('--accent').trim()||'#efc37e';
      const fontSize=clamp(parseFloat(style.fontSize)-1,12,16);
      ctx.font='500 '+fontSize+'px '+style.fontFamily;
      this.labels=[];
      const pins=[];
      for(const asset of this.assets){
        const point=this.point(asset); if(!point)continue;
        const [x,y]=point;
        if(x<0 || x>w || y<0 || y>h) continue;
        const hit={x,y,asset};
        this.hits.push(hit);
        pins.push(hit);
      }
      // Bound label work for large portfolios. Pins remain selectable even if
      // a name would overlap another site or the label budget is exhausted.
      if(!fast){
        const height=fontSize+11;
        for(const hit of pins.slice(0,70)){
          const {x,y,asset}=hit,name=String(asset.name||asset.id);
          let title=name.slice(0,32);
          while(title.length>6 && ctx.measureText(title).width>Math.min(205,w*.36))title=title.slice(0,-1);
          if(title.length<name.length)title+='…';
          const width=ctx.measureText(title).width+16;
          const crowded=pins.some(p=>p!==hit && Math.hypot(p.x-x,p.y-y)<20);
          const offsets=crowded?[-41,15,-70,45]:[-height/2,-39,14,-66,41];
          let placed=false;
          for(const dy of offsets){
            for(const sign of [1,-1]){
              const left=sign>0?x+20:x-20-width,top=y+dy;
              const right=left+width,bottom=top+height;
              if(left<5 || right>w-6 || top<8 || bottom>h-6)continue;
              if(this.labels.some(r=>bottom+4>r.top && top-4<r.bottom && left-5<r.right && right+5>r.left))continue;
              if(pins.some(p=>p.x>left-10 && p.x<right+10 && p.y>top-9 && p.y<bottom+9))continue;
              this.labels.push({left,top,right,bottom,hit});
              ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(sign>0?left:right,top+height/2);
              ctx.lineWidth=1.3;ctx.strokeStyle='rgba(238,235,227,.8)';ctx.stroke();
              ctx.beginPath();ctx.roundRect(left,top,width,height,4);
              ctx.fillStyle='rgba(12,12,12,.94)';ctx.fill();
              ctx.strokeStyle='rgba(255,255,255,.24)';ctx.lineWidth=1;ctx.stroke();
              ctx.fillStyle='#f7f7f4';ctx.fillText(title,left+8,top+fontSize+3);
              placed=true;break;
            }
            if(placed)break;
          }
        }
      }
      for(const {x,y} of pins){
        circle(x,y,8,'rgba(0,0,0,.32)');circle(x,y,6,'#121212');circle(x,y,4,accent);
      }
      if(this.onRender)this.onRender();
    }
  }
  window.MeteoriumSiteMap = SiteMap;
})();
