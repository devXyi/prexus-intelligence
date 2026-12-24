/* Orthographic 3D map. The same camera projects pins and inverts pointer events.
   Natural Earth land mask, decorative lighting only. No hazard texture or tile service. */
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
      // Red = land, green = edge. Deterministic grain provides subtle print-like relief.
      ctx.strokeStyle='#0f0';ctx.lineWidth=.19;ctx.stroke();
      const pixels=ctx.getImageData(0,0,c.width,c.height).data;
      const mask=new Uint8Array(c.width*c.height);
      for(let i=0;i<mask.length;i++)mask[i]=pixels[i*4+1]-pixels[i*4]>25?2:pixels[i*4]>100?1:0;
      return mask;
    }
    paint(ctx,mask,fast) {
      const {x,y,radius:r,c,s,lon}=this;
      const gradient=(stops,outer)=>{
        const g=ctx.createRadialGradient(x,y,0,x,y,r*outer);
        for(const [offset,color] of stops)g.addColorStop(offset,color);
        return g;
      };
      ctx.save();
      ctx.fillStyle=gradient([[0,'#095d7020'],[.66,'#126b9036'],[.72,'#1888ac55'],[.77,'#09518224'],[1,'#04243e00']],1.38);
      ctx.fillRect(0,0,x*2,y*2);
      ctx.strokeStyle='#7dbed02c';ctx.lineWidth=.75;
      for(const k of [1.065,1.13]){
        ctx.setLineDash(k<1.1?[1,5]:[18,18,1,18]);
        ctx.beginPath();ctx.arc(x,y,k*r,0,Math.PI*2);ctx.stroke();
      }
      ctx.setLineDash([]);
      const left=Math.max(0,Math.floor(x-r)), top=Math.max(0,Math.floor(y-r));
      const width=2*(x-left),height=2*(y-top);
      const scale=Math.min(fast ? .72 : (window.devicePixelRatio||1),(fast?390:1350)/Math.max(width,height));
      const surface=document.createElement('canvas');
      const w=surface.width=Math.max(1,Math.round(width*scale)),h=surface.height=Math.max(1,Math.round(height*scale));
      const layer=surface.getContext('2d'),frame=layer.createImageData(w,h),pixels=frame.data;
      const dx=width/(w*r),dy=height/(h*r);
      for(let j=0;j<h;j++){
        const b=(h/2-j-.5)*dy;
        for(let i=0;i<w;i++){
          const a=(i+.5-w/2)*dx;
          const zz=1-a*a-b*b;
          if(zz<0)continue;
          const z=Math.sqrt(zz),phi=Math.asin(clamp(b*c+z*s,-1,1))/rad;
          const lambda=lon+Math.atan2(a,z*c-b*s)/rad;
          const u=Math.floor((lambda+180)*4096/360)&4095;
          const v=clamp(Math.floor((90-phi)*2048/180),0,2047);
          const land=mask?mask[v*4096+u]:0;
          const sun=clamp(-.58*a+.53*b+.62*z,0,1);
          const light=.36+.64*sun, rim=(1-z)**3*(.45+sun*.85);
          const noise=(((u*15731 ^ v*789221 ^ u*v*71)&255)/255-.5);
          const grain=noise*(land?12:3);
          const grid=Math.min(Math.abs(phi-Math.round(phi/15)*15),Math.abs(lambda-Math.round(lambda/15)*15)*Math.cos(phi*rad));
          const line=Math.max(0,1-grid*r*rad/1.15)*13;
          const at=(j*w+i)*4;
          pixels[at]=light*(land===2?118:land?42:8)+rim*42+grain+line*.6;
          pixels[at+1]=light*(land===2?204:land?108:43)+rim*164+grain+line;
          pixels[at+2]=light*(land===2?219:land?124:69)+rim*215+grain+line;
          pixels[at+3]=255;
        }
      }
      layer.putImageData(frame,0,0);
      ctx.drawImage(surface,left,top,width,height);
      ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);
      ctx.strokeStyle='#87edff99';ctx.shadowColor='#30c8ff';ctx.shadowBlur=10;ctx.lineWidth=1.4;ctx.stroke();
      ctx.restore();
    }
  }
  window.MeteoriumEarth=Earth;
})();
