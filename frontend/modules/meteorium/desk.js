/* A bounded, user-initiated site workflow. Never send site names, INR or
   imported rasters to the lab, a chat provider or a background service. */
(() => {
  'use strict';
  const core=window.MeteoriumDeskCore,review=window.MeteoriumReview;
  const surface=window.MeteoriumDeskMap,report=window.MeteoriumDeskReport;
  const by=id=>document.getElementById(id),$=key=>by('desk-'+key),desk=by('desk');
  const demo=window.METEORIUM_DEMO===true,mode=demo?'sample':'production',token=tok();
  const session=()=>demo?!localStorage.getItem('prx_token'):!!token&&token===tok();
  if(!session())return;
  const task=()=>$('task').value;
  const limit=()=>task()==='grid'?1000:task()==='station'?1:5;
  const isForecast=t=>!['research','station','grid'].includes(t);
  const note=(id,msg)=>{$(id).textContent=msg;};
  function node(tag,txt,cls){
    const el=document.createElement(tag);
    if(txt!=null)el.textContent=txt;
    if(cls)el.className=cls;
    return el;
  }
  function button(label,fn){
    const b=node('button',label);b.type='button';b.onclick=fn;return b;
  }
  const xyz=p=>Number(p.lat.toFixed(5))+'°, '+Number(p.lon.toFixed(5))+'°';
  const roles={finance:'NBFC & finance',research:'Climate research',government:'Public agency',other:'Public sites'};
  let points=[],choices=[],grid=null,gauge=null,expectedHash=null,generation=0;
  let result=null,active=null,timer,expiry,remaining=0,visible=25,firstVisit=false;
  const problems=msg=>{note('error',msg);if(msg)$('error').scrollIntoView({block:'nearest'});};
  const day=86400000;
  $('start').value=core.utc(Date.now()-103*day);
  $('end').value=core.utc(Date.now()-14*day);
  $('start').max=$('end').max=core.utc(Date.now()-day);
  $('demo').hidden=!demo;
  $('verify').href='review.html?demo='+(demo?'1':'0');
  function choicesList(){
    choices=[...(demo&&window.sampleReview?window.sampleReview.sites:[]),
      ...ASSETS.filter(review.validPoint),{name:'Mumbai centre',lat:19.076,lon:72.8777},
      {name:'Lucknow centre',lat:26.8467,lon:80.9462},{name:'Chennai centre',lat:13.0827,lon:80.2707}];
    $('asset').replaceChildren(new Option('Select a public site',''),...choices.map((s,i)=>new Option(s.name,i)));
  }
  function places(){
    const amounts=['finance','grid'].includes(task());
    note('site-count','Locations · '+points.length+' of '+limit()+(amounts?' · INR optional':''));
    const list=$('sites');list.replaceChildren();
    points.slice(0,25).forEach((p,i)=>{
      const row=node('div',null,'desk-place');
      const home=button(p.name,()=>surface.focus(p,false));
      home.append(node('small',xyz(p)));row.append(home);
      if(amounts){
        const field=node('input');
        field.type='number';field.min='0';field.max='9000000000000';field.step='1';field.placeholder='₹ amount';
        field.setAttribute('aria-label',p.name+' · whole INR');
        field.value=p.inr??'';
        field.oninput=()=>{
          p.inr=field.validity.badInput?NaN:field.value===''?null:field.valueAsNumber;
          invalidate();
        };
        row.append(field);
      }
      const remove=button('×',()=>{points.splice(i,1);invalidate();places();});
      remove.className='close';remove.setAttribute('aria-label','Remove '+p.name);
      row.append(remove);list.append(row);
    });
    if(points.length>25)list.append(node('p','Showing the first 25. All '+points.length+' sites will be screened. Edit the CSV for bulk changes.'));
  }
  function stop(message){
    clearTimeout(timer);timer=null;remaining=0;
    active?.abort();active=null;
    $('fields').disabled=false;$('stop').hidden=true;$('watch').checked=false;
    if(message)note('status',message);
  }
  function invalidate(){
    if(active||timer)stop();
    generation++;clearTimeout(expiry);result=null;
    $('results').hidden=true;$('consent').checked=false;
    note('error','');note('status','');
    surface.forecasts([],false);
  }
  function addPoint(p){
    if(!session()||active||timer||!p)return false;
    if(desk.hidden)open();
    try{
      points=core.sites([...points,{name:p.asset?.name||p.city||p.name||'Point '+(points.length+1),
        lat:p.lat,lon:p.lon,inr:null}],limit());
      invalidate();places();$('inputs').open=true;
      $('sites').scrollIntoView({block:'nearest'});return true;
    }catch(err){problems(err.message);return false;}
  }
  function configure(){
    const t=task(),local=t==='grid',study=t==='research',station=t==='station';
    $('dates').hidden=!study;$('grid').hidden=!local;$('rule').hidden=study||station;
    $('station').hidden=!station;$('origin').required=station;
    $('first').disabled=$('last').disabled=!station;
    $('measure').hidden=local;$('unit-box').hidden=!local;
    $('watch-box').hidden=!isForecast(t)||demo;
    $('watch').checked=false;$('example').hidden=!demo||local||station;
    $('threshold').required=!study&&!station;$('crs').required=local;
    $('unit').required=$('source').required=local;
    $('start').required=$('end').required=study;
    $('start').disabled=$('end').disabled=!study;
    $('threshold').disabled=study||station;
    note('description',{
      station:'Select one public point. Import 5–366 completed days. Dates are sorted, skipped days remain missing and duplicates are rejected. Station records stay on this device.',
      research:'Find the wettest day, wettest five days and longest dry spell in NASA POWER daily reanalysis. Incomplete periods are withheld.',
      finance:'Check branches against IFS and GFS. Use non-sensitive test amounts in whole rupees. Site valuations are never assumed to be loans.',
      government:'Prepare a handover with flagged times in IST and UTC, coverage gaps and follow-up checks. Verify official warnings independently.',
      other:'Compare IFS and GFS for future six-hour rain totals or 2 m temperature at six-hour endpoints. Each site counts once.',
      grid:'Check up to 1,000 public sites against a local numerical grid. Uncovered cells remain unknown. No upload.'
    }[t]);
    note('consent-note',station?'I verified the station, reporting day and units. Run locally.':local?'Use this grid and these sites on this device.':demo?'Use synthetic training data only.':
      study?'Send these public coordinates and dates to Meteorium and NASA POWER.':
      'Send public coordinates and the rule to Meteorium. Data hosts can infer the area. Names and amounts stay here.');
    note('run',study||station?'Run study':local?'Screen sites':'Prepare brief');
    places();
  }
  function open(){
    if(!session())return;
    navigate('globe');
    desk.hidden=false;
    $('open').setAttribute('aria-expanded','true');
    window.mapWorkspace.localMap();
    choicesList();surface.draw();
    $('task').focus({preventScroll:true});
  }
  function close(){
    if(active||timer)stop('Stopped. Reopen and run to check again.');
    desk.hidden=true;by('layer-key').hidden=true;
    $('open').setAttribute('aria-expanded','false');surface.draw();
    if(location.hash==='#workspace')history.replaceState(null,'',location.pathname+location.search);
  }
  $('open').onclick=$('menu').onclick=open;
  $('close').onclick=()=>{close();$('open').focus();};
  window.MeteoriumDesk={addPoint,close};
  $('add').onclick=()=>{if($('asset').value!==''&&addPoint(choices[Number($('asset').value)]))$('asset').value='';};
  $('clear').onclick=()=>{points=[];invalidate();places();};
  $('task').onchange=()=>{
    invalidate();$('threshold').value='';expectedHash=null;
    if(task()!=='grid')surface.setGrid(null,'');
    else if(grid&&$('crs').checked)surface.setGrid(grid,$('unit').value);
    configure();
  };
  $('metric').onchange=()=>{$('threshold').value='';invalidate();};
  for(const k of ['start','end','threshold','source','unit','origin'])$(k).oninput=()=>{
    invalidate();if(k==='unit')surface.updateUnit($('unit').value);
  };
  const stationOptions=()=>({basis:$('basis').value,first:$('first').value,last:$('last').value});
  function readGauge(){
    gauge.data=null;
    const data=core.station(gauge.raw,Date.now(),stationOptions());
    gauge.data=data;
    note('gauge-info',data.rows[0].date+' to '+data.rows.at(-1).date+' · '+data.study.available+' of '+data.study.expected+' days present.');
  }
  for(const k of ['basis','first','last'])$(k).onchange=()=>{
    invalidate();if(!gauge)return;
    try{readGauge();}catch(e){note('gauge-info','Check the file and reporting period.');problems(e.message);}
  };
  $('watch').onchange=()=>{$('consent').checked=false;};
  $('crs').onchange=()=>{
    invalidate();surface.setGrid($('crs').checked?grid:null,$('unit').value);
  };
  $('example').onclick=()=>{
    if(!demo||!window.sampleReview||['grid','station'].includes(task()))return;
    points=window.sampleReview.sites.map((s,i)=>({...s,inr:task()==='finance'?[1500000,3000000,null][i]:null}));
    $('metric').value='precipitation';$('threshold').value=task()==='research'?'':'10';
    invalidate();places();$('inputs').open=true;
  };
  const category=key=>{
    if(!Object.hasOwn(roles,key))return;
    note('role',roles[key]);
    if(!points.length&&!active&&!result){$('task').value=key;configure();}
  };
  document.addEventListener('meteorium-category',e=>{
    category(e.detail.category);
    firstVisit=e.detail.first;
    if(firstVisit&&document.readyState==='complete'&&!location.hash)open();
  });
  document.addEventListener('meteorium-assets',choicesList);
  addEventListener('load',()=>{
    category(window.MeteoriumCategory||'other');choicesList();configure();
    if(location.hash==='#workspace'||(firstVisit&&!location.hash))open();
  });
  document.querySelectorAll('[data-view]').forEach(el=>el.addEventListener('click',()=>{if(!desk.hidden)close();}));
  addEventListener('hashchange',()=>{if(location.hash==='#workspace')open();});
  $('surface').value='sun';

  function currentPlan(){
    if(task()==='grid'){
      if(!grid||!$('crs').checked)throw Error('Select a grid and confirm its coordinate system.');
      if(expectedHash&&expectedHash!==grid.hash)throw Error('This file differs from the plan. Choose the original raster.');
    }
    if(task()==='station'){
      if(!gauge||expectedHash&&expectedHash!==gauge.hash)throw Error('Attach the station CSV for this study.');
      readGauge();
    }
    return core.plan({...stationOptions(),origin:$('origin').value,stationHash:gauge?.hash,format:'meteorium-plan-1',mode,task:task(),sites:points,start:$('start').value,end:$('end').value,
      metric:$('metric').value,threshold:$('threshold').valueAsNumber,unit:$('unit').value,
      source:$('source').value,gridHash:grid?.hash},demo);
  }
  function restore(p){
    invalidate();points=p.sites;$('task').value=p.task;expectedHash=p.gridHash||p.stationHash||null;
    $('threshold').value=p.threshold??'';$('metric').value=p.metric||'precipitation';
    if(p.start){$('start').value=p.start;$('end').value=p.end;}
    $('unit').value=p.unit||'';$('source').value=p.source||'';
    grid=null;gauge=null;$('origin').value=p.origin||'';
    $('basis').value=p.basis||'reported';$('first').value=p.first||'';$('last').value=p.last||'';
    note('gauge-info','Reattach the original station CSV with the date,rain_mm header.');
    note('file-info','Reattach a WGS84 corner-origin raster.');
    $('crs').checked=false;surface.setGrid(null,'');
    configure();$('inputs').open=true;
    note('status',p.stationHash?'Reattach the same station CSV before running.':p.gridHash?'Plan opened. Reattach the same grid and confirm its coordinates.':'Plan opened. Review the inputs before running.');
  }
  for(const key of ['csv','plan','file','gauge'])$(key).onchange=async()=>{
    const input=$(key),file=input.files[0];input.value='';
    if(!file||!session())return;
    invalidate();const ticket=generation;
    if(key==='gauge'){gauge=null;note('gauge-info','Reading station data locally…');}
    if(key==='file'){
      grid=null;$('crs').checked=false;surface.setGrid(null,'');note('file-info','Reading raster locally…');
    }
    try{
      if(file.size>(key==='file'?8388608:1048576))throw Error('File is too large.');
      const raw=await file.text();
      if(!session()||generation!==ticket)return;
      if(key==='plan')restore(core.plan(JSON.parse(raw),demo));
      if(key==='csv'){
        points=core.csv(raw,limit());places();$('inputs').open=true;
        note('status',points.length+' sites imported on this device.');
      }
      if(key==='file'||key==='gauge'){
        const data=key==='file'?window.MeteoriumLayers.raster(raw):null;
        const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer())),
          x=>x.toString(16).padStart(2,'0')).join('');
        if(!session()||generation!==ticket)return;
        if(expectedHash&&expectedHash!==hash)throw Error('File differs from this plan. Reattach the original file.');
        if(key==='gauge'){
          gauge={raw,hash};readGauge();
          return;
        }
        grid=Object.assign(data,{hash});
        note('file-info',data.header.ncols+' × '+data.header.nrows+' cells · '+data.count+' valid · '+data.header.cellsize+'° · range '+data.min+' to '+data.max);
      }
    }catch(err){
      if(generation!==ticket)return;
      if(key==='gauge')note('gauge-info',gauge?'Check the file and reporting period.':'No station file loaded.');
      if(key==='file')note('file-info','No raster loaded.');
      problems(err instanceof SyntaxError?'Choose a valid plan JSON file.':err.message);
    }
  };
  function save(key,value,plain=false){
    if(!session())return;
    const a=node('a');
    a.download='meteorium-'+mode+'-'+key+'-'+core.utc(Date.now())+(plain?'.txt':'.json');
    a.href=URL.createObjectURL(new Blob([plain?value:JSON.stringify(value,null,2)],{type:plain?'text/plain;charset=utf-8':'application/json'}));
    a.click();setTimeout(()=>URL.revokeObjectURL(a.href),20000);
  }
  $('save-plan').onclick=()=>{try{save('plan',currentPlan());note('status','Plan includes coordinates and entered amounts. Keep it private.');}catch(e){problems(e.message);}};

  const labRoutes={series:API_BASE+'/api/v1/lab/series',review:API_BASE+'/api/v1/lab/review'};
  async function fetchLab(route,q,signal){
    if(demo||!session())throw Error('No active production session.');
    if(!Object.hasOwn(labRoutes,route))throw Error('Unknown lab request.');
    const res=await fetch(labRoutes[route],{
      method:'POST',credentials:'omit',redirect:'error',cache:'no-store',
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:JSON.stringify(q),signal:AbortSignal.any([signal,AbortSignal.timeout(85000)])
    });
    if(res.status===401&&session()){stop('Sign in again.');handleExpired();throw Error('Sign in again.');}
    if(res.status===403)throw Error('Permission or public data access unavailable.');
    if(res.status===424)throw Error('No verified data for this query.');
    if(res.status===429)throw Error('Source is busy. Retry later.');
    if(!res.ok)throw Error('Service unavailable.');
    const data=await res.json();
    if(!session())throw Error('Session changed.');
    return data;
  }
  async function evaluate(p,site,signal,previous){
    const {lat,lon}=site;
    if(p.task==='station')return {site,series:{data_class:'USER_SUPPLIED',rows:gauge.data.rows,
      source:p.origin,units:{PRECTOTCORR:'mm/day'},file_sha256:gauge.hash},study:gauge.data.study};
    if(p.task==='grid')return {site,cell:core.gridCheck(grid,site,p.threshold)};
    if(p.task==='research'){
      const q={dataset:'power',lat,lon,start:p.start,end:p.end};
      const series=demo?window.sampleReview.rainfall(q):await fetchLab('series',q,signal);
      if(!demo){
        window.MetoTools.series(series,q,'PRECTOTCORR');
        if(!series.attribution||!series.source||!Number.isFinite(Date.parse(series.retrieved_at)))
          throw Error('Incomplete source metadata.');
      }
      return {site,q,series,study:core.rainfall(series.rows)};
    }
    const q={lat,lon,metric:p.metric,threshold:p.threshold};
    const data=demo?await window.sampleReview.request(q):await fetchLab('review',q,signal);
    const r=review.validate(data,q,demo);
    return {site,q,report:r,change:core.change(previous?.report,r)};
  }
  function rowView(row){
    const {site,signal,notes,table}=row;
    const box=node('article',null,'desk-row'),line=node('div',null,'desk-line');
    const show=button(site.name,()=>surface.focus(site,isForecast(result.plan.task)));
    show.title='Locate '+site.name;
    line.append(show,node('span',signal.label));box.append(line,node('small',xyz(site)));
    for(const info of notes)box.append(node('p',info));
    if(table.length){
      const t=node('table'),head=t.createTHead().insertRow(),body=t.createTBody();
      for(const s of ['UTC','IFS','GFS'])head.append(node('th',s));
      for(const [time,a,b,label] of table){
        const tr=body.insertRow();tr.insertCell().append(node('span',time),node('br'),node('small',label));
        for(const val of [a,b])tr.insertCell().append(node(val!=='—'&&Number(val)>=result.plan.threshold?'strong':'span',val));
      }
      box.append(t);
    }
    return box;
  }
  const expired=run=>run.items.some(x=>x.report&&Date.parse(x.report.expires_at)<=Date.now());
  const usable=run=>run.items.some(x=>x.report)&&!expired(run);
  function render(zoom=false){
    clearTimeout(expiry);
    const run=result;
    if(!run||!session())return;
    const out=report.build(run,core,review);
    note('title',out.title);note('meta',out.meta);
    const totals=$('totals');totals.replaceChildren();
    for(const [label,value] of out.totals){
      const row=node('div',null,'desk-total');row.append(node('span',label),node('b',value));totals.append(row);
    }
    $('rows').replaceChildren(...out.rows.slice(0,visible).map(rowView));
    $('more').hidden=visible>=out.rows.length;
    $('results').hidden=false;
    const forecast=isForecast(run.plan.task);
    $('data').disabled=forecast&&!usable(run);
    $('handoff').hidden=demo||!forecast||!usable(run)||!window.prepareEpisteme;
    if($('handoff').hidden||zoom)note('transfer','');
    note('warning',out.warning+' '+out.credit+(forecast&&expired(run)?' Expired forecasts were removed from the screen. Run again.':''));
    if(forecast){
      surface.forecasts(run.items,zoom&&usable(run));
      const now=Date.now(),times=run.items.filter(x=>x.report).map(x=>Date.parse(x.report.expires_at)).filter(t=>t>now);
      if(times.length)expiry=setTimeout(()=>render(false),Math.max(1,Math.min(...times)-now+1));
    }
  }
  $('more').onclick=()=>{visible+=50;render();};
  $('brief').onclick=()=>{
    if(result&&session())save('brief',report.build(result,core,review).brief,true);
  };
  $('handoff').onclick=()=>{
    const run=result;
    if(demo||!run||!isForecast(run.plan.task)||!window.prepareEpisteme)return;
    const {metric,threshold}=run.plan;
    const items=run.items.map(({site,report})=>({name:site.name,report,q:{lat:site.lat,lon:site.lon,metric,threshold}}));
    window.prepareEpisteme(items,()=>run===result&&session()&&usable(run),msg=>note('transfer',msg));
  };
  $('data').onclick=async()=>{
    const run=result;
    if(!run||!session())return;
    const forecast=isForecast(run.plan.task);
    if(forecast&&!usable(run)){render();return;}
    const {exposure,warning,credit}=report.build(run,core,review);
    const p=run.plan;
    const archive={format:forecast?'meteorium-review-1':'meteorium-study-1',mode,
      exported_at:new Date().toISOString(),started:run.started,plan:p,exposure,warning,credit,
      sites:run.items.map(({site,...data})=>({name:site.name,
        q:forecast?{lat:site.lat,lon:site.lon,metric:p.metric,threshold:p.threshold}:{lat:site.lat,lon:site.lon},...data}))};
    if(p.task==='grid')archive.grid={header:grid.header,hash:p.gridHash,method:'Local grid, no interpolation. Hash of original file bytes.'};
    const packet=await review.seal(archive);
    if(run===result&&(!forecast||usable(run)))save('evidence',packet);
  };
  function allowed(){
    return session()&&!desk.hidden&&!document.hidden&&STATE.view==='globe'&&!document.body.classList.contains('focus-map');
  }
  function start(plan,repeat=false){
    run(plan,repeat).catch(()=>{
      stop('Workflow stopped.');
      result=null;$('results').hidden=true;
      surface.forecasts([],false);
      problems('The workflow could not be verified. Check the inputs and retry.');
    });
  }
  async function run(plan,repeat=false){
    if(!allowed()||active)return;
    const last=repeat?result:null;
    const job=active=new AbortController(),items=[],started=new Date().toISOString();
    timer=null;generation++;clearTimeout(expiry);result=null;
    $('results').hidden=true;$('fields').disabled=true;$('stop').hidden=false;
    $('inputs').open=false;visible=25;surface.forecasts([],false);
    note('error','');note('stop','Stop');
    $('status').scrollIntoView({block:'nearest'});
    for(const [i,site] of plan.sites.entries()){
      if(!allowed()||job!==active)break;
      if(i%20===0||plan.task!=='grid')note('status','Checking '+(i+1)+' of '+plan.sites.length+' · '+site.name);
      try{
        const item=await evaluate(plan,site,job.signal,last?.items[i]);
        if(job!==active||!session())return;
        items.push(item);
      }catch(e){
        if(job.signal.aborted||job!==active||!session())return;
        items.push({site,error:e.name==='TimeoutError'?'Timed out.':e.name==='TypeError'?'Source or connection unavailable.':e.message});
      }
    }
    if(active!==job)return;
    if(!allowed()||items.length!==plan.sites.length){stop('Stopped. Run again while the workspace is visible.');return;}
    active=null;result={plan,items,started};
    render(true);
    const failed=items.filter(x=>x.error).length;
    let summary=items.length+' checked · '+failed+' unavailable · '+report.stamp(started)+' UTC';
    if(remaining&&usable(result)){
      note('stop','Stop repeats');
      summary+=' · '+remaining+' more, next at '+report.stamp(Date.now()+600000)+' UTC';
      timer=setTimeout(()=>{
        if(!allowed())return stop('Repeats stopped. Run again when ready.');
        remaining--;start(plan,true);
      },600000);
    }else{
      if(remaining)summary+=' · Repeats stopped because no current batch was available.';
      stop();
    }
    note('status',summary);
    if(!repeat)$('status').scrollIntoView({block:'start'});
  }
  $('form').onsubmit=e=>{
    e.preventDefault();
    if(!session()||!$('consent').checked||active||timer)return;
    try{
      const plan=currentPlan();
      remaining=!demo&&isForecast(plan.task)&&$('watch').checked?2:0;
      start(plan);
    }catch(err){problems(err.message);}
  };
  $('stop').onclick=()=>stop('Stopped. No further requests will run.');
  function check(){
    if((timer||active)&&!allowed())stop('Stopped while the workspace was hidden. Run again to continue.');
    if(!session()){stop();clearTimeout(expiry);desk.hidden=true;return;}
    if(result&&!document.hidden)render();
  }
  document.addEventListener('visibilitychange',check);
  addEventListener('storage',check);
  addEventListener('pageshow',check);
  addEventListener('pagehide',()=>{if(timer||active)stop('Stopped on leaving the page.');});
  const observer=new MutationObserver(check);
  observer.observe(document.body,{attributes:true,attributeFilter:['class']});
  observer.observe(by('globe-view'),{attributes:true,attributeFilter:['style']});
})();
