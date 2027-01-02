/* Surface layers are geographic functions. Null cells are transparent, including
   beyond an input raster. No spatial interpolation or smoothing of weather. */
(function(scope){
  'use strict';
  const rad=Math.PI/180;
  const wrap=x=>((x+180)%360+360)%360-180;
  const number=/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
  function parseNumber(s){
    if(!number.test(s)||!Number.isFinite(Number(s)))throw Error('Expected finite decimal grid values.');
    return Number(s);
  }

  // NOAA GML General Solar Position Calculations, UTC, no refraction or terrain.
  function solar(ms){
    if(!Number.isFinite(ms)||!Number.isFinite(new Date(ms).getTime()))throw Error('Choose a UTC time.');
    const year=new Date(ms).getUTCFullYear(),start=Date.UTC(year,0,1);
    const g=2*Math.PI*(ms-start-43200000)/(Date.UTC(year+1,0,1)-start);
    const {sin,cos,asin}=Math;
    const eq=229.18*(.000075+.001868*cos(g)-.032077*sin(g)-.014615*cos(2*g)-.040849*sin(2*g));
    const decl=.006918-.399912*cos(g)+.070257*sin(g)-.006758*cos(2*g)+.000907*sin(2*g)-.002697*cos(3*g)+.00148*sin(3*g);
    const shift=(((ms-start)%86400000/60000+eq)/4-180)*rad;
    const a=sin(decl),b=cos(decl);
    return {kind:'sun',time:new Date(ms).toISOString(),min:-90,max:90,unit:'°',
      sample(lat,lon){
        const u=sin(lat*rad)*a+cos(lat*rad)*b*cos(lon*rad+shift);
        return asin(Math.max(-1,Math.min(1,u)))/rad;
      }};
  }

  // Strict Esri ASCII corner-origin subset. Coordinate reference system must be
  // confirmed independently because it is not recorded in this format.
  function raster(text){
    if(typeof text!=='string'||text.length>8388608)throw Error('Use a raster up to 8 MiB.');
    const lines=text.trim().split(/\r\n?|\n/);
    const header={};
    for(const key of ['ncols','nrows','xllcorner','yllcorner','cellsize','nodata_value']){
      const pair=lines.shift()?.trim().split(/\s+/);
      if(pair?.length!==2||pair[0].toLowerCase()!==key)throw Error('Expected a '+key+' header in Esri ASCII order.');
      header[key]=parseNumber(pair[1]);
    }
    const {ncols:w,nrows:h,xllcorner:west,yllcorner:south,cellsize:d,nodata_value:missing}=header;
    const east=west+w*d,north=south+h*d;
    if(![w,h].every(n=>Number.isInteger(n)&&n>0&&n<=20000)||w*h>1000000||d<=0||
        west< -180||east>180+1e-9||south< -90||north>90+1e-9||east<=west||north<=south)
      throw Error('Use a lon/lat grid within ±180° and ±90°, up to 1 million cells.');
    if(lines.length!==h)throw Error('Row count does not match the header.');
    const pixels=new Float64Array(w*h);
    let min=Infinity,max=-Infinity,count=0;
    lines.forEach((line,i)=>{
      const cells=line.trim().split(/\s+/);
      if(cells.length!==w)throw Error('Column count differs on row '+(i+1)+'.');
      for(let j=0;j<w;j++){
        const n=parseNumber(cells[j]);
        pixels[i*w+j]=n===missing?NaN:n;
        if(n!==missing){min=Math.min(n,min);max=Math.max(n,max);count++;}
      }
    });
    if(!count||!Number.isFinite(max-min))throw Error('No usable grid range.');
    // Include the west and south boundaries, exclude east and north.
    const index=x=>Math.abs(x-Math.round(x))<1e-9?Math.round(x):Math.floor(x);
    return {kind:'grid',header,west,east,south,north,min,max,count,
      sample(lat,lon){
        if(lon>=180||lon< -180)lon=wrap(lon);
        const x=index((lon-west)/d),y=index((lat-south)/d);
        if(x<0||x>=w||y<0||y>=h)return null;
        const n=pixels[(h-1-y)*w+x];
        return Number.isFinite(n)?n:null;
      }};
  }

  // Sample only the requested model footprints. The same grid cell must have
  // one consistent value and run. Unknown dimensions cannot be painted.
  function footprints(entries,model,end,now=Date.now()){
    if(model!==0&&model!==1)throw Error('Choose IFS or GFS.');
    const cells=new Map();
    let expires=Infinity,unit='',run=null;
    for(const {report:r} of entries){
      if(!r||Date.parse(r.expires_at)<=now)continue;
      const source=r.sources[model],w=r.windows.find(x=>x.end===end);
      if(!w||!Number.isFinite(w.values[model])||source.status!=='usable')continue;
      const {lat,lon,dx,dy}=source.grid;
      if(!(dx>0&&dy>0&&dx<=.25&&dy<=.25&&Number.isFinite(dx)&&Number.isFinite(dy))||
        Math.abs(wrap(lon-r.request.lon))>dx/2+1e-6||Math.abs(lat-r.request.lat)>dy/2+1e-6)continue;
      if(run!==null&&run!==source.model_run)return null;
      run=source.model_run;
      const key=[lat,lon].join('/'),value=w.values[model];
      if(cells.has(key)&&cells.get(key).value!==value)return null;
      cells.set(key,{lat,lon,dx,dy,value});
      unit=r.unit;expires=Math.min(expires,Date.parse(r.expires_at));
    }
    if(!cells.size)return null;
    const list=[...cells.values()],values=list.map(c=>c.value);
    return {kind:'forecast',cells:list,unit,expires,run,min:Math.min(...values),max:Math.max(...values),
      sample(lat,lon){
        for(const c of list){
          if(Math.abs(lat-c.lat)>c.dy/2)continue;
          const x=wrap(lon-c.lon);
          if(x>=-c.dx/2&&x<c.dx/2&&lat<c.lat+c.dy/2)return c.value;
        }
        return null;
      }};
  }

  // Blend against the relief at the projected pixel. Colour ramps and legend
  // use the same stops. The readout always samples the original values.
  function colors(layer){
    const stops=layer.kind==='sun'?[[23,49,117],[109,143,191],[248,183,97],[255,240,164]]:
      [[35,103,155],[57,182,174],[246,207,106],[235,102,81]];
    const ramp=Array.from({length:301},(_,i)=>{
      const left=Math.min(2,Math.floor(i/100));
      return stops[left].map((v,j)=>Math.round(v+(stops[left+1][j]-v)*(i/100-left)));
    });
    return function(lat,lon){
      const value=layer.sample(lat,lon);
      if(value===null)return null;
      const scale=layer.max===layer.min ? .5 : (value-layer.min)/(layer.max-layer.min);
      return ramp[Math.round(300*Math.min(1,Math.max(0,scale)))];
    };
  }
  scope.MeteoriumLayers={solar,raster,footprints,colors};
})(typeof window==='undefined'?module.exports:window);
