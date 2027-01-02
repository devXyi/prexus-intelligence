/* The layer selector never initiates network requests. */
(() => {
  'use strict';
  const by=id=>document.getElementById(id),$=k=>by('desk-'+k);
  const math=window.MeteoriumLayers,core=window.MeteoriumDeskCore;
  const label=t=>new Date(t).toISOString().slice(0,16).replace('T',' ');
  const select=$('surface'),key=by('layer-key'),reading=by('field-reading');
  const opt=id=>select.querySelector('[value="'+id+'"]');
  const fmt=n=>Number(n.toPrecision(7)).toString();
  let layer,records=[],grid,unit='',point;
  const now=new Date();
  $('day').value=core.utc(now);$('hour').value=now.getUTCHours()*60+now.getUTCMinutes();
  function inspect(){
    reading.hidden=true;
    if(!point||!layer||layer.expires<=Date.now())return;
    const v=layer.sample(point.lat,point.lon);
    reading.textContent=v===null?'No value at this point':key.firstChild.textContent+' · '+fmt(v)+' '+(layer.unit||unit);
    reading.hidden=false;
  }
  function focus(p,zoom){
    const map=STATE.globe;
    if(!map?.setSurface||!p)return;
    map.move({lon:p.lon,lat:p.lat,span:zoom ? .95 : 9,zoomLevel:zoom?80:5},520);
  }
  function draw(centre=false){
    const k=select.value,forecast=k==='0'||k==='1';
    const mode=window.METEORIUM_DEMO?'Sample ':'';
    $('day-box').hidden=$('hour-box').hidden=k!=='sun';
    $('window-box').hidden=!forecast;
    let title='',note='';
    layer=null;
    if(!by('desk').hidden){
      if(k==='sun'){
        const offset=Number($('hour').value),day=Date.parse($('day').value);
        if(Number.isFinite(day)&&$('day').validity.valid){
          layer=math.solar(day+offset*60000);
          const date=label(layer.time);
          $('hour-label').textContent=date.slice(-5)+' UTC';
          title='Solar elevation · '+date+' UTC';
          note='Modelled Sun angle above the horizon using NOAA equations. Negative angles are below the horizon. No clouds, terrain or refraction.';
        }else note='Choose a valid date between 1900 and 2100.';
      }else if(k==='grid'&&grid){
        layer=grid;title='User grid · '+grid.header.cellsize+'° cells';
        note='NoData and areas outside this grid are transparent. Select the map to read a cell.';
      }else if(forecast){
        const end=$('window').value;
        layer=math.footprints(records,Number(k),end);
        if(layer){
          const name=window.MeteoriumReview.names[Number(k)];
          title=mode+name+' · '+label(end)+' UTC';
          note='Run '+label(layer.run)+' UTC · '+layer.cells.length+' sampled cells. '+(layer.unit==='mm'?'Rain in the 6 h ending at this time.':'Air temperature at this time.')+' Blank areas have no mapped reading. Select a result to zoom.';
          if(centre)focus(layer.cells[0],true);
        }else note='No consistent, current cell for this model and time. Try another layer.';
      }else note='Select a layer or run a forecast to inspect model cells.';
    }
    key.hidden=!layer;
    if(layer){
      const head=document.createElement('div'),bar=document.createElement('i');
      head.textContent=title;
      key.dataset.layer=layer.kind;
      key.dataset.uniform=layer.max===layer.min?'yes':'no';
      const range=layer.kind==='sun'?'−90°   ·   Horizon 0°   ·   +90°':
        (layer.min===layer.max?fmt(layer.min):fmt(layer.min)+'  –  '+fmt(layer.max))+' '+(layer.unit||unit);
      key.replaceChildren(head,bar,range);
    }
    $('surface-note').textContent=note;
    STATE.globe?.setSurface?.(layer);
    inspect();
  }
  function forecasts(items,open){
    records=items.filter(x=>x.report&&Date.parse(x.report.expires_at)>Date.now());
    const old=$('window').value;
    const times=[...new Set(records.flatMap(x=>x.report.windows.map(w=>w.end)))].sort();
    $('window').replaceChildren(...times.map(t=>new Option(label(t),t)));
    const first=records.flatMap(x=>x.report.windows.filter(w=>['both_cross','disagree','single_crossing'].includes(w.status)).map(w=>w.end)).sort()[0];
    if(times.length)$('window').value=(!open&&times.includes(old))?old:(first||times[0]);
    for(const m of [0,1])opt(m).disabled=!times.some(t=>math.footprints(records,m,t));
    if(open&&times.length){
      const model=[0,1].find(m=>math.footprints(records,m,$('window').value));
      if(model!==undefined)select.value=String(model);
    }
    if(select.selectedOptions[0]?.disabled)select.value='base';
    draw(open);
  }
  function setGrid(data,units){
    grid=data;unit=units;opt('grid').disabled=!grid;
    if(grid){
      select.value='grid';
      const span=Math.max(grid.north-grid.south,grid.east-grid.west);
      STATE.globe?.move?.({lon:(grid.east+grid.west)/2,lat:(grid.north+grid.south)/2,
        span:Math.max(.04,Math.min(360,span*1.5)),zoomLevel:Math.min(90,Math.max(1,74/span))},620);
    }else if(select.value==='grid')select.value='base';
    draw();
  }
  select.onchange=()=>draw(true);
  $('window').onchange=()=>draw(true);
  $('day').oninput=$('hour').oninput=()=>draw();
  document.addEventListener('meteorium-map-ready',()=>draw());
  document.addEventListener('meteorium-point',e=>{point=e.detail;inspect();});
  window.MeteoriumDeskMap={draw,forecasts,setGrid,focus,updateUnit:s=>{unit=s;draw();}};
})();
