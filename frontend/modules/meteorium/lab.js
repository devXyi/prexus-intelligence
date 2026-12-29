/* Data Lab — signed-in page with no analytics, model scripts, or third-party JS. */
(() => {
  'use strict';
  const api='https://prexus-intelligence.onrender.com',base='/api/v1/lab';
  const $=id=>document.getElementById(id), val=id=>$(id).value;
  const token=localStorage.getItem('prx_token');
  const desired=Number(new URLSearchParams(location.search).get('draws'));
  const exact=window.MetoTools.budgets.includes(desired);
  const leave=()=>location.replace('landing.html');
  if(!token)return leave();
  addEventListener('storage',()=>{if(localStorage.getItem('prx_token')!==token)location.reload();});
  addEventListener('pageshow',e=>{if(e.persisted)location.reload();});
  const show=(id,yes)=>{$(id).hidden=!yes;};
  const note=(id,msg='',bad=false)=>{$(id).textContent=msg;$(id).classList.toggle('error',bad);};
  const node=(tag,s)=>{const el=document.createElement(tag);el.textContent=s;return el;};
  const fmt=n=>n.toLocaleString('en-US',{maximumFractionDigits:5});
  const pct=p=>(100*p).toFixed(4)+'%';
  function fill(id,choices){$(id).replaceChildren(...choices.map(([v,t])=>new Option(t,v)));}
  function table(id,headers,rows){
    const t=document.createElement('table'),h=t.createTHead().insertRow();
    headers.forEach(k=>h.append(node('th',k)));
    const body=t.createTBody();
    for(const r of rows){const tr=body.insertRow();r.forEach(v=>tr.append(node('td',v??'—')));}
    $(id).replaceChildren(t);
  }
  function metrics(id,items){
    $(id).replaceChildren(...items.map(([k,v])=>{
      const box=node('div','');box.append(node('small',k),node('b',fmt(v)));return box;
    }));
  }
  function save(name,data,mime='application/json'){
    const b=new Blob([typeof data==='string'?data:JSON.stringify(data)],{type:mime});
    const a=document.createElement('a');a.download=name;a.href=URL.createObjectURL(b);a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),15000);
  }
  async function request(path,body,signal){
    if(token!==localStorage.getItem('prx_token')){leave();throw Error('Session changed.');}
    const res=await fetch(api+path,{method:body?'POST':'GET',credentials:'omit',cache:'no-store',redirect:'error',
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined,
      signal:signal?AbortSignal.any([signal,AbortSignal.timeout(85000)]):AbortSignal.timeout(85000)});
    if(res.status===401){leave();throw Error('Sign in again.');}
    const obj=await res.json().catch(()=>null);
    if(res.status===429)throw Error('Rate limit reached. Retry shortly.');
    if(!res.ok||!obj)throw Error(typeof obj?.error==='string'?obj.error:'Request unavailable. Check your connection and retry.');
    return obj;
  }

  let mode='own',datasets=[],files=[],columns=[],source=null,prepared=null,receipt=null,worker=null;
  let network=null,simulation=null,expiry=0;
  const modes={
    own:'Read numeric records from your own files or paste a table. Each row should represent the same period or type of scenario.',
    history:'Use daily historical records from one public dataset at a time. Select a consistent season and location.',
    match:'Combine one company measure with historical weather at the same site. Match one row per UTC date.',
    forecast:'Inspect the next four six-hour model samples. Forecast hours are not independent ensemble members.'
  };
  function stopWorker(){
    if(worker)worker.terminate();
    worker=null;show('stop',false);$('prepare').disabled=false;
  }
  function clearResult(){
    simulation?.abort();simulation=null;
    receipt=null;show('results',false);show('cancel',false);$('run').disabled=false;
    note('run-note');note('reply');$('explain').open=false;
  }
  function invalidate(){
    clearResult();stopWorker();prepared=null;
    show('review',false);show('scenario',false);show('empty',true);$('consent').checked=false;
    note('inspect');
  }
  function resetFeed(){
    clearTimeout(expiry);network?.abort();network=null;
    source=null;show('feed',false);note('source-note');$('fetch').disabled=false;
    invalidate();mapping();
  }
  function selectMode(next){
    mode=next;files=[];columns=[];source=null;
    for(const b of document.querySelectorAll('[data-mode]'))b.setAttribute('aria-pressed',b.dataset.mode===mode);
    for(const id of ['files','folder','manual','replay'])$(id).value='';
    $('preview').replaceChildren();note('file-info');
    show('private',mode==='own'||mode==='match');show('public',mode!=='own');
    note('purpose',modes[mode]);show('dates',mode!=='forecast');
    note('public-title',mode==='forecast'?'Forecast model':'Daily history');
    note('empty-title',mode==='forecast'?'Read a model run':'Build a population');
    note('guide',mode==='forecast'?'The source table shows issue time, valid times, location and units. Choose an offshore point for waves.':'Use records that are comparable in location, units and time scale. Each run is a conditional scenario.');
    show('steps',mode!=='forecast');show('replay',mode!=='forecast');
    $('replay').parentElement.hidden=mode==='forecast';
    fill('source',datasets.filter(d=>d.enabled&&d.type===(mode==='forecast'?'forecast':'history')).map(d=>[d.id,d.label]));
    resetFeed();queryNote();
  }
  document.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>selectMode(b.dataset.mode));
  $('clear').onclick=()=>location.reload();
  const day=ms=>new Date(ms).toISOString().slice(0,10);
  $('to').value=day(Date.now()-14*86400000);$('from').value=day(Date.now()-103*86400000);
  $('to').max=$('from').max=day(Date.now()-86400000);
  function queryNote(){
    note('location-note',!val('source')?'No direct source is enabled.':(val('source')==='power'?
      'NASA POWER receives the coordinates and date range.':'Open-Meteo file requests reveal an approximate grid location.')+
      ' Check public locations only.'+(mode==='forecast'?'':' Choose up to 366 complete UTC days.'));
    $('fetch').disabled=!val('source');
  }
  $('query').oninput=()=>{resetFeed();queryNote();};
  $('mumbai').onclick=()=>{resetFeed();$('lat').value='19.076';$('lon').value='72.878';queryNote();};
  $('fetch').onclick=async()=>{
    resetFeed();
    const query={dataset:val('source'),lat:$('lat').valueAsNumber,lon:$('lon').valueAsNumber};
    if(![query.lat,query.lon].every(Number.isFinite)||Math.abs(query.lat)>90||Math.abs(query.lon)>180)
      return note('source-note','Enter valid latitude and longitude.',true);
    if(mode!=='forecast'){
      query.start=val('from');query.end=val('to');
      const span=Date.parse(query.end)-Date.parse(query.start);
      if(!(span>=0&&span<366*86400000)||query.end>$('to').max)return note('source-note','Choose 1–366 complete days ending before today.',true);
    }
    const job=network=new AbortController();
    $('fetch').disabled=true;note('source-note','Reading source and checking coverage…');
    try{
      const out=await request(base+'/series',query,job.signal);
      if(job!==network)return;
      if(out.dataset!==query.dataset||out.requested.lat!==query.lat||out.requested.lon!==query.lon||!out.rows?.length||
          !/^[0-9a-f]{64}$/.test(out.snapshot_sha256)||out.data_class!==(mode==='forecast'?'FORECAST':'REANALYSIS'))throw Error('Unexpected source response.');
      const remaining=Date.parse(out.expires_at)-Date.now();
      if(mode==='forecast'){
        if(!(remaining>0))throw Error('Forecast has expired. Fetch a new run.');
        expiry=setTimeout(()=>{resetFeed();note('source-note','Forecast expired. Fetch a new run.',true);},remaining);
      }
      const units=out.units,keys=Object.keys(units),isFc=mode==='forecast';
      const options=keys.map(k=>[k,k+' · '+units[k]]);
      fill('px',options);fill('py',mode==='match'?options:[['','None'],...options]);
      table('public-table',[isFc?'Valid at UTC':'UTC day',...options.map(o=>o[1])],
        out.rows.map(r=>[isFc?r.valid_at.slice(0,16).replace('T',' '):r.date,...keys.map(k=>r[k])]));
      note('source-note',out.label+' · '+out.data_class+' · '+out.rows.length+' rows · '+out.missing_values+' missing values');
      note('credit',(isFc?'Run '+out.model_run.slice(0,16).replace('T',' ')+' UTC. ':'')+
        (out.grid?'Grid '+out.grid.lat+'°, '+out.grid.lon+'°. ':'')+out.method+' '+out.attribution+
        ' Retrieved '+out.retrieved_at.slice(0,16).replace('T',' ')+' UTC.');
      $('provider').href=out.dataset==='power'?'https://power.larc.nasa.gov/':'https://registry.opendata.aws/open-meteo/';
      $('licence').href='https://creativecommons.org/licenses/by/4.0/';
      source=out;show('feed',true);mapping();
    }catch(e){if(job===network)note('source-note',e.message,true);}
    finally{if(job===network){network=null;$('fetch').disabled=false;}}
  };
  $('download').onclick=()=>{if(source)save(source.dataset+'.json',source);};
  function mapping(){
    show('mapping',mode!=='forecast'&&(mode==='own'||!!source)&&(mode==='history'||columns.length>0));
    show('own-map',mode!=='history');show('public-map',mode!=='own');show('first-public',mode==='history');
    show('day-label',mode==='match');show('identity-label',mode==='own');
    show('pair-label',mode==='own');show('pair-rule',mode==='own'&&!!val('y'));
    note('duplicate-note',mode==='match'?'Invalid and unmatched dates are excluded. Conflicting same-day values block the run.':
      'Duplicate files are excluded. Without an ID, repeated rows count as repeated observations. ID checks support 250,000 distinct keys.');
  }
  function read(action,input,config,onReady){
    stopWorker();
    const active=worker=new Worker('modules/meteorium/lab-reader.js?v=1');
    show('stop',true);$('prepare').disabled=true;
    active.onerror=e=>{if(active===worker){e.preventDefault();stopWorker();note('inspect','Import failed. Check file encoding and browser support.',true);}};
    active.onmessage=({data})=>{
      if(active!==worker)return;
      if(data.progress){
        const p=data.progress;note('inspect','Reading file '+p.file+' of '+p.files+' · '+fmt(p.read)+' records');return;
      }
      stopWorker();note('inspect');
      if(data.error)return note('inspect',data.error,true);
      onReady(data.result);
    };
    active.postMessage({action,files:input,config});
  }
  const rules=[['number','Any finite number'],['nonnegative','Zero or greater'],['temperature','Temperature · °C'],['percent','Percent · 0 to 100']];
  fill('x-rule',rules);fill('y-rule',rules);
  function ingest(selected){
    invalidate();files=[];columns=[];mapping();$('preview').replaceChildren();note('file-info');
    if(!selected.length)return note('inspect','No supported files selected.',true);
    note('inspect','Checking the first file…');
    read('preview',selected,null,r=>{
      files=selected;columns=r.keys;
      note('file-info',fmt(r.count)+' file(s) · '+fmt(r.size)+' bytes · Preview from the first file');
      table('preview',columns.slice(0,10),r.examples.map(row=>row.slice(0,10)));
      const opts=columns.map(k=>[k,k]);
      fill('x',opts);fill('y',[['','None'],...opts]);fill('identity',[['','None'],...opts]);fill('day',opts);
      const date=columns.find(k=>/^date|^day$/i.test(k));
      if(date)$('day').value=date;
      const number=columns.find((k,i)=>k!==date&&r.examples.some(row=>/^[-+]?\d/.test(row[i])));
      if(number)$('x').value=number;
      mapping();
    });
  }
  $('browse').onclick=()=>$('files').click();
  $('browse-folder').onclick=()=>$('folder').click();
  $('files').onchange=e=>ingest([...e.target.files]);
  $('folder').onchange=e=>{
    const all=[...e.target.files],selected=all.filter(f=>/\.(csv|tsv|jsonl|ndjson)(\.gz)?$/i.test(f.name));
    if(selected.length!==all.length&&!confirm('Read '+selected.length+' supported files and skip '+(all.length-selected.length)+' other files?'))return;
    ingest(selected);
  };
  $('drop').ondragover=e=>{e.preventDefault();$('drop').classList.add('dragging');};
  $('drop').ondragleave=()=>$('drop').classList.remove('dragging');
  $('drop').ondrop=e=>{e.preventDefault();$('drop').classList.remove('dragging');ingest([...e.dataTransfer.files]);};
  $('manual').oninput=()=>{invalidate();files=[];columns=[];$('preview').replaceChildren();note('file-info');mapping();};
  $('paste').onclick=()=>ingest([new File([val('manual')],val('manual').split('\n')[0].includes('\t')?'paste.tsv':'paste.csv')]);
  $('template').onclick=()=>save('meteorium-records.csv','date,rain_mm,loss_inr\r\n','text/csv');
  $('stop').onclick=()=>{stopWorker();note('inspect','Import cancelled.');};
  $('mapping').oninput=()=>{invalidate();mapping();};
  $('mapping').onsubmit=e=>{
    e.preventDefault();invalidate();
    const listed=mode==='history',paired=mode==='match',publicY=val('py');
    const x={key:listed?val('px'):val('x'),rule:listed?'number':val('x-rule')};
    const y=listed||paired?(publicY?{key:publicY,rule:'number'}:null):(val('y')?{key:val('y'),rule:val('y-rule')}:null);
    const identity=mode==='own'?val('identity'):'';
    if(identity&&(identity===x.key||identity===y?.key))return note('inspect','An ID must be distinct from the measures.',true);
    const input=listed?[new File([source.rows.map(r=>JSON.stringify(r)).join('\n')],'public.jsonl')]:files;
    const config={x,y,identity,date:paired?val('day'):null,join:paired?source:null,source_id:source?.snapshot_sha256??null,
      precision:val('precision')===''?null:Number(val('precision')),missing:listed?[]:val('missing').split(',').map(x=>x.trim()).filter(Boolean)};
    read('prepare',input,config,batch=>review(batch,listed?source.units[x.key]:null,(listed||paired)&&y?source.units[y.key]:null));
  };

  const reducers=[['sum','Sum'],['mean','Mean'],['max','Maximum'],['min','Minimum']];
  function field(id,title,units,options){
    const section=node('div',''),grid=node('div','');grid.className='grid';
    section.append(node('h3',title),grid);$('controls').append(section);
    function input(type,key,label,choices){
      const wrapper=node('label',label),el=document.createElement(choices?'select':'input');
      el.id=id+'-'+key;el.required=true;wrapper.append(el);grid.append(wrapper);
      if(choices)fill(el.id,choices);else el.type=type;
      if(options)el.value=options[key];
      return el;
    }
    input(null,'reducer','Across each trial',reducers);
    const unit=input('text','unit','Units');unit.maxLength=32;unit.placeholder='e.g. mm';
    if(units){unit.value=units;unit.readOnly=true;}
    input(null,'comparison','Condition',[['gt','Greater than'],['lt','Less than']]);
    const t=input('number','threshold','Threshold');t.step='any';t.min=-1e15;t.max=1e15;
  }
  function review(batch,unit1,unit2,settings){
    prepared=batch;
    const {stats:s,min,max,metadata:m}=batch.manifest;
    note('population',fmt(s.accepted)+' rows');
    const excluded=s.invalid+s.unmatched+s.duplicate+s.malformed;
    metrics('quality',[['Read',s.read],['Excluded',excluded],['Distinct',batch.points.length]]);
    note('limits',m.x.key+' range '+fmt(min)+' to '+fmt(max)+'. '+fmt(s.files)+' input file(s).');
    note('issues',[
      s.duplicate_files&&fmt(s.duplicate_files)+' duplicate files skipped',
      s.invalid&&fmt(s.invalid)+' invalid or missing values',s.duplicate&&fmt(s.duplicate)+' duplicate IDs or days',
      s.unmatched&&fmt(s.unmatched)+' unmatched dates',s.malformed&&fmt(s.malformed)+' malformed rows',
      s.rounded&&fmt(s.rounded)+' rounded rows',s.accepted<30&&'Small population. Treat results with caution.',
      batch.points.length===1&&'No variation in these records.'
    ].filter(Boolean).join(' · '));
    table('pairs',[m.x.key,...(m.y?[m.y.key]:[]),'Count'],batch.points.slice(0,20).map(([a,b,c])=>m.y?[a,b,c]:[a,c]));
    $('controls').replaceChildren();field('a',m.x.key,unit1,settings?.primary);
    if(m.y)field('b','AND · '+m.y.key,unit2,settings?.secondary);
    $('seed').value=settings?.seed??crypto.getRandomValues(new Uint32Array(1))[0];
    $('budget').value=settings?.budget??(exact?desired:100000);$('periods').value=settings?.periods??1;
    $('stopping').value=settings?(settings.stopping||'adaptive'):(exact?'fixed':'adaptive');
    $('consent').checked=false;
    show('empty',false);show('review',true);show('scenario',true);
    $('review').scrollIntoView({block:'nearest'});
  }
  $('replay').onchange=async e=>{
    const f=e.target.files[0];
    if(!f)return;
    try{
      if(f.size>3*1024*1024)throw Error();
      const saved=JSON.parse(await f.text());
      const {manifest,request:q}=saved;
      async function digest(data){
        const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(data)));
        return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
      }
      const hex=await digest(manifest);
      if(q.version!=='joint-empirical-v1'||manifest.schema!=='meteorium-import-v1'||
        !window.MetoTools.budgets.includes(q.budget)||!['fixed','adaptive',undefined].includes(q.stopping)||
        hex!==q.manifest_sha256||await digest(q.points)!==manifest.population_sha256||!Array.isArray(q.points)||!q.points.length||q.points.length>12000||
        !q.points.every(p=>Array.isArray(p)&&p.length===3&&Number.isFinite(p[0])&&
          (q.secondary?Number.isFinite(p[1]):p[1]===null)&&Number.isSafeInteger(p[2])&&p[2]>0)||
        q.points.reduce((n,p)=>n+p[2],0)!==manifest.stats.accepted||!!manifest.metadata.y!==!!q.secondary)throw Error();
      selectMode('own');
      review({manifest,manifest_sha256:hex,points:q.points},null,null,q);
      prepared.replay=saved.result?.simulation_id;
      prepared.reference=saved.reference;
      note('inspect','Local replay. Review all inputs. The previous result is not reused.');
    }catch{invalidate();note('inspect','Invalid or incompatible Data lab receipt.',true);}
  };
  function specification(id){
    return {reducer:val(id+'-reducer'),comparison:val(id+'-comparison'),unit:val(id+'-unit').trim(),threshold:$(id+'-threshold').valueAsNumber};
  }
  $('scenario').oninput=()=>clearResult();
  $('cancel').onclick=()=>{clearResult();note('run-note','Request cancelled.');};
  $('scenario').onsubmit=async e=>{
    e.preventDefault();
    if(!prepared||!$('consent').checked||simulation)return;
    if(!val('a-unit').trim()||prepared.manifest.metadata.y&&!val('b-unit').trim())return note('run-note','Enter a unit for each measure.',true);
    const {manifest,manifest_sha256,points}=prepared;
    const q={version:'joint-empirical-v1',manifest_sha256,points,rows:manifest.stats.accepted,
      primary:specification('a'),secondary:manifest.metadata.y?specification('b'):null,
      periods:$('periods').valueAsNumber,seed:$('seed').valueAsNumber,budget:Number(val('budget'))};
    if(val('stopping')==='fixed')q.stopping='fixed';
    if(new TextEncoder().encode(JSON.stringify(q)).length>1048576)return note('run-note','Population too large. Split or round explicitly.',true);
    clearResult();
    const job=simulation=new AbortController();
    note('run-note',(q.stopping?'Running exactly ':'Running up to ')+fmt(q.budget)+' draws…');$('run').disabled=true;show('cancel',true);
    try{
      const r=await request(base+'/runs',q,job.signal);
      if(job!==simulation)return;
      if(q.stopping==='fixed')window.MetoTools.checkFixed(q,r);
      if(!r.simulation_id||r.provenance?.client_manifest_sha256!==manifest_sha256||
         r.provenance.rows!==q.rows||r.provenance.random_seed!==q.seed||r.calibrated!==false||
         !Number.isFinite(r.probability)||r.sampling.event_count/r.sampling.draws!==r.probability)throw Error('Simulation receipt could not be verified.');
      receipt={manifest,request:q,result:r,reference:prepared.reference||source||null};
      report(q,r);
      note('run-note',prepared.replay?(prepared.replay===r.simulation_id?'Replay identifier matches.':'Run differs from saved version or inputs.'):'');
    }catch(err){if(job===simulation)note('run-note',err.message,true);}
    finally{if(job===simulation){simulation=null;$('run').disabled=false;show('cancel',false);}}
  };
  function report(q,r){
    const m=receipt.manifest.metadata,s=r.sampling,limits=s.mc_ci_95.map(pct),qt=r.primary_quantiles;
    const clause=(name,spec)=>spec.reducer+' of '+name+(spec.comparison==='gt'?' > ':' < ')+spec.threshold+' '+spec.unit;
    note('definition',clause(m.x.key,q.primary)+(q.secondary?' AND '+clause(m.y.key,q.secondary):'')+' · '+q.periods+' record(s) per trial');
    note('probability',pct(r.probability));
    const met=r.status==='CONVERGED';
    note('precision-state',met?'Sampling target met':'Precision target not met · budget reached');
    $('precision-state').classList.toggle('ok',met);
    note('uncertainty','95% numerical interval '+limits[0]+' to '+limits[1]+'. '+fmt(s.event_count)+' events in '+fmt(s.draws)+' independent trials. Target ±0.3 percentage points, plus a relative bound for rare events.');
    metrics('summary',[['Primary P05',qt.p05],['Median',qt.p50],['Primary P95',qt.p95]]);
    note('caution','Primary trial quantiles in '+q.primary.unit+'. '+r.limitation+
      (r.warnings.includes('one_sided_sample')?' Seeing only one outcome does not establish certainty.':''));
    table('trace',['Draws','Events','Estimate','95% bounds'],s.trace.map(t=>[fmt(t.draws),fmt(t.hits),pct(t.probability),t.bounds.map(pct).join(' – ')]));
    note('proof',(q.stopping?'Fixed count':'Adaptive')+' · Seed '+q.seed+' · '+r.provenance.model+' · '+r.provenance.rng+' · NumPy '+r.provenance.numpy+
      '. Exact binomial intervals with Bonferroni adjustment across planned checks. Quantile rank error bound '+pct(qt.rank_error_95)+
      '. No historical forecast skill established. Snapshot '+r.provenance.input_snapshot_id);
    note('prompt','Explain this uncalibrated empirical resampling exercise in four sentences. Each trial independently samples '+q.periods+
      ' whole rows with replacement from '+q.rows+' records. '+s.event_count+' of '+s.draws+
      ' trials met the specified event. The estimate is '+pct(r.probability)+' with a simultaneous 95% numerical interval of '+limits.join(' to ')+
      '. Precision target '+(met?'met':'not met')+'. Explain the limitations. Do not invent forecast accuracy, weather or loss amounts.');
    $('ask').disabled=false;show('results',true);$('results').focus();
  }
  $('save').onclick=()=>{if(receipt)save('meteorium-run-'+receipt.result.simulation_id.slice(0,12)+'.json',receipt);};
  $('ask').onclick=async()=>{
    const current=receipt;if(!current)return;
    $('ask').disabled=true;note('reply','Waiting for Meto…');
    try{
      const response=await request('/api/v1/ai/free',{max_tokens:800,messages:[{role:'user',content:$('prompt').textContent}]});
      const text=response.choices?.[0]?.message?.content?.trim();
      if(!text)throw Error('The model returned no text.');
      if(current===receipt)note('reply','Meto · '+(response.model||'model unreported')+'\n'+text);
    }catch(e){if(current===receipt)note('reply','Meto unavailable. '+e.message,true);}
    finally{if(current===receipt)$('ask').disabled=false;}
  };
  function directory(){
    const wrap=$('directory-items');
    function link(name,url,description){
      const a=node('a',name+' ↗');a.href=url;a.rel='noopener noreferrer';a.target='_blank';
      a.append(node('small',description));wrap.append(a);
    }
    for(const d of datasets)link(d.label,d.id==='power'?'https://power.larc.nasa.gov/':'https://registry.opendata.aws/open-meteo/',
      (d.enabled?'Direct · ':'Disabled · ')+d.type+' · CC BY 4.0');
    for(const [name,href,type] of references)link(name,href,'External · '+type);
  }
  const references=[
    ["India Meteorological Department","https://dsp.imdpune.gov.in/home_freedataaccess.php","India station records · check use terms"],
    ["India Open Government Data","https://www.data.gov.in/","India agriculture and rainfall"],
    ["Bhuvan • NRSC","https://bhuvan.nrsc.gov.in/","Indian geospatial layers"],
    ["NOAA GEFS","https://registry.opendata.aws/noaa-gefs/","Weather ensembles · GRIB2"],
    ["NOAA GHCN-Daily","https://www.ncei.noaa.gov/products/land-based-station/global-historical-climatology-network-daily","Daily station weather · check station rights"],
    ["NOAA IBTrACS","https://www.ncei.noaa.gov/products/international-best-track-archive","Tropical cyclone tracks · CSV"],
    ["NOAA Climate Prediction Center","https://www.cpc.ncep.noaa.gov/","Seasonal outlooks"],
    ["NASA FIRMS","https://firms.modaps.eosdis.nasa.gov/download/","Thermal detections · account for archives"],
    ["NASA IMERG","https://gpm.nasa.gov/data/imerg","Precipitation estimates"],
    ["NASA Worldview","https://worldview.earthdata.nasa.gov/","Observe and inspect satellite layers"],
    ["Copernicus CDS","https://cds.climate.copernicus.eu/datasets","Climate and reanalysis archives"],
    ["Copernicus GloFAS","https://global-flood.emergency.copernicus.eu/","River flood context"],
    ["Copernicus Data Space","https://dataspace.copernicus.eu/","Sentinel land and ocean imagery"],
    ["Copernicus Marine","https://marine.copernicus.eu/","Ocean observations and forecasts"],
    ["CHIRPS","https://www.chc.ucsb.edu/data/chirps","Precipitation history · raster"],
    ["FAO FAOSTAT","https://www.fao.org/faostat/en/","Crops, land use and production"],
    ["FAO AQUASTAT","https://www.fao.org/aquastat/en/","Water and agriculture"],
    ["USGS EarthExplorer","https://earthexplorer.usgs.gov/","Terrain and satellite archives"],
    ["USGS Water Data","https://waterdata.usgs.gov/","US gauges and hydrology"],
    ["ECMWF Open Data","https://www.ecmwf.int/en/forecasts/datasets/open-data","Deterministic and ensemble forecasts"],
    ["AWS Registry of Open Data","https://registry.opendata.aws/","Public dataset catalogue"],
    ["OpenAQ","https://openaq.org/","Station air quality · API registration"],
    ["ISRIC SoilGrids","https://soilgrids.org/","Soil properties · gridded data"],
    ["Global Forest Watch","https://www.globalforestwatch.org/","Forest change and cover"],
    ["Global Surface Water","https://global-surface-water.appspot.com/","JRC historical water extent"],
    ["JAXA GSMaP","https://sharaku.eorc.jaxa.jp/GSMaP/","Satellite precipitation"],
    ["DWD open data","https://opendata.dwd.de/","German meteorological archives"],
    ["Environment Canada","https://api.weather.gc.ca/","Canadian weather and climate"],
    ["Météo-France","https://meteo.data.gouv.fr/","French meteorological datasets"],
    ["Met Office","https://www.metoffice.gov.uk/research/climate/maps-and-data","Climate series and maps"]
  ];
  request(base+'/sources').then(out=>{
    if(!Array.isArray(out.sources)||out.version!==1)throw Error('Source list unavailable.');
    datasets=out.sources;directory();selectMode('own');show('load',false);show('lab',true);
  }).catch(e=>note('load',e.message+' Reload to retry.',true));
})();
