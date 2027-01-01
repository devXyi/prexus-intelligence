/* Orthographic 3D map. The same camera projects pins and inverts pointer events.
   The relief image and coastline are basemaps, never measurements of risk. */
(function () {
  'use strict';
  const rad = Math.PI / 180;
  const wrap = x => ((x + 180) % 360 + 360) % 360 - 180;
  const clamp = (x,a,b) => Math.max(a,Math.min(x,b));
  class Earth {
    constructor(w,h,lat,lon,zoom=1) {
      this.x=w/2;
      this.y=h/2;
      this.radius=Math.min(w*.452,h*.431)*zoom;
      this.lat=lat; this.lon=lon;
      this.s=Math.sin(lat*rad);this.c=Math.cos(lat*rad);
    }
    project(p) {
      const phi=p.lat*rad, d=(p.lon-this.lon)*rad;
      const z=Math.cos(phi)*Math.cos(d), y=Math.sin(phi);
      if(this.s*y+this.c*z < -1e-9) return null;
      return [this.x+this.radius*Math.cos(phi)*Math.sin(d),this.y-this.radius*(this.c*y-this.s*z)];
    }
    unproject(x,y) {
      const a=(x-this.x)/this.radius,b=(this.y-y)/this.radius,r2=a*a+b*b;
      if(r2>1+1e-10) return null;
      const z=Math.sqrt(Math.max(0,1-r2));
      return {lat:Math.asin(clamp(b*this.c+z*this.s,-1,1))/rad,
        lon:wrap(this.lon+Math.atan2(a,z*this.c-b*this.s)/rad)};
    }
    static texture(land){
      const c=document.createElement('canvas');
      c.width=4096;c.height=2048;
      const ctx=c.getContext('2d',{willReadFrequently:true});
      ctx.translate(c.width/2,c.height/2);
      ctx.scale(c.width/360,-c.height/180);
      ctx.beginPath();
      for(const poly of land) for(const ring of poly) {
        for(let i=0;i<ring.length;i++){
          const [lon,lat]=ring[i];
          if(i)ctx.lineTo(lon,lat);else ctx.moveTo(lon,lat);
        }
        ctx.closePath();
      }
      ctx.fillStyle='#fff';ctx.fill('evenodd');
      // Red = land, green = coast.
      ctx.strokeStyle='#0f0';ctx.lineWidth=.19;ctx.stroke();
      const pixels=ctx.getImageData(0,0,c.width,c.height).data;
      const mask=new Uint8Array(c.width*c.height);
      for(let i=0;i<mask.length;i++)mask[i]=pixels[i*4+1]-pixels[i*4]>25?2:pixels[i*4]>100?1:0;
      return mask;
    }
    static async relief() {
      const image=new Image();
      image.src='modules/meteorium/etopo1.jpg';
      await image.decode();
      const canvas=document.createElement('canvas');
      canvas.width=4096; canvas.height=2048;
      const ctx=canvas.getContext('2d',{willReadFrequently:true});
      ctx.drawImage(image,0,0,canvas.width,canvas.height);
      const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
      // Normalize the shaded relief into one channel. Keep a clear shoreline
      // even in low-lying areas and separate depth from land by tone.
      const tone=new Uint8ClampedArray(canvas.width*canvas.height);
      for(let i=0;i<tone.length;i++){
        const r=pixels[4*i],g=pixels[4*i+1],b=pixels[4*i+2];
        const water=b>r+22 && b>g-12;
        tone[i]=water ? clamp(12+.23*g+.08*r,14,75) :
          clamp((.45*r+.44*g+.11*b)*.92+5,85,226);
      }
      canvas.width=canvas.height=1;
      return tone;
    }
    paint(ctx,mask,fast,relief,overlay) {
      const {x,y,radius:r,c,s,lon}=this;
      ctx.save();
      const left=Math.max(0,Math.floor(x-r)),top=Math.max(0,Math.floor(y-r));
      const width=2*(x-left),height=2*(y-top);
      // Limit per-frame work on integrated graphics. The final frame always
      // uses the full camera transform and a higher resolution.
      const scale=Math.min(fast ? .84 : (window.devicePixelRatio||1)*1.35,(fast?490:1550)/Math.max(width,height));
      const w=Math.max(1,Math.round(width*scale)),h=Math.max(1,Math.round(height*scale));
      const surface=ctx.earthBuffer || (ctx.earthBuffer=document.createElement('canvas'));
      if(surface.width!==w||surface.height!==h){
        surface.width=w;surface.height=h;surface.frame=null;
      }
      // Reuse the projected surface for pin, preference and panel updates.
      // A moving camera or a newly loaded texture invalidates the cached frame.
      const key=[w,h,width,height,r,this.lat,lon,fast].join('/');
      if(surface.key!==key || surface.overlay!==overlay || surface.source!==(relief||mask) || !surface.frame){
        const color=overlay && window.MeteoriumLayers.colors(overlay);
        const layer=surface.getContext('2d');
        const frame=surface.frame || (surface.frame=layer.createImageData(w,h)),pixels=frame.data;
        const dx=width/(w*r),dy=height/(h*r);
        const step=r>2400?2:r>740?5:15;
        for(let j=0;j<h;j++){
          const b=(h/2-j-.5)*dy;
          for(let i=0;i<w;i++){
            const a=(i+.5-w/2)*dx, zz=1-a*a-b*b, at=(j*w+i)*4;
            if(zz<0){pixels[at+3]=0;continue;}
            const z=Math.sqrt(zz),phi=Math.asin(clamp(b*c+z*s,-1,1))/rad;
            const lambda=lon+Math.atan2(a,z*c-b*s)/rad;
            const tx=(lambda+180)*4096/360-.5,ty=clamp((90-phi)*2048/180-.5,0,2047);
            const col=Math.floor(tx),u=col&4095,v=Math.floor(ty),k=v*4096+u;
            const land=mask?.[k];
            let sample=relief?relief[k]:land?157:41;
            if(relief && !fast){
              // Bilinear texture sampling wraps at 180° and clamps at the poles.
              const fx=tx-col,fy=ty-v,east=v*4096+((u+1)&4095),rowOffset=v<2047?4096:0;
              const north=sample+(relief[east]-sample)*fx;
              const south=relief[k+rowOffset]+(relief[east+rowOffset]-relief[k+rowOffset])*fx;
              sample=north+(south-north)*fy;
            }
            const light=clamp(-.53*a+.58*b+.69*z,0,1);
            const edge=1-z, rim=edge*edge*edge*(28+light*80);
            const grid=Math.min(Math.abs(phi-Math.round(phi/step)*step),Math.abs(lambda-Math.round(lambda/step)*step)*Math.cos(phi*rad));
            const line=Math.max(0,1-grid*r*rad/1.05)*(sample>80?16:25);
            const gray=(sample+(land===2&&!relief?55:0))*(.27+.76*light)+rim+line;
            pixels[at]=gray*(sample>80?1.03:.88);
            pixels[at+1]=gray;
            pixels[at+2]=gray*(sample>80?.93:1.06);
            if(color){
              const ink=color(phi,lambda);
              if(ink)for(let channel=0;channel<3;channel++)
                pixels[at+channel]=pixels[at+channel]*.31+ink[channel]*.69;
            }
            pixels[at+3]=255;
          }
        }
        layer.putImageData(frame,0,0);
        surface.key=key;surface.overlay=overlay;
        surface.source=relief||mask;
      }
      ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.clip();
      ctx.drawImage(surface,left,top,width,height);
      ctx.strokeStyle='rgba(222,223,216,.56)';ctx.lineWidth=1.8;ctx.stroke();
      ctx.restore();
    }
  }
  window.MeteoriumEarth=Earth;
})();
