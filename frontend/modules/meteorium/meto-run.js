/* Native Monte Carlo action. No generated code, model-supplied parameters or
   LLM requests. Authorization and admission are enforced by the lab gateway. */
(function(){
  'use strict';
  const token=tok(),core=window.MetoTools;
  if(window.METEORIUM_DEMO || !token || !core)return;
  const $=key=>document.getElementById('mc-'+key),val=k=>$(k).value,num=k=>$(k).valueAsNumber;
  const note=(k,t)=>{$(k).textContent=t;};
  const fmt=n=>n.toLocaleString('en-US',{maximumSignificantDigits:7});
  const pct=x=>(100*x).toFixed(4)+'%';
  const dialog=$('dialog'),log=qs('ai-chat');
  const labLinks=new Map(core.budgets.map(n=>[String(n),'lab.html?draws='+n]));
  const endpoints={series:API_BASE+'/api/v1/lab/series',runs:API_BASE+'/api/v1/lab/runs'};
  const fields={PRECTOTCORR:['Daily rainfall','mm'],T2M_MAX:['Daily high','°C'],T2M_MIN:['Daily low','°C'],WS10M:['Wind at 10 m','m/s']};
  const date=days=>new Date(Date.now()-days*86400000).toISOString().slice(0,10);
  let job=null,draft=null,command='';
  function current(){return token===tok() && !window.METEORIUM_DEMO;}
  function abort(){
    job?.abort();job=null;
    $('cancel').hidden=true;$('fields').disabled=$('consent').disabled=$('run').disabled=$('edit').disabled=false;
  }
  function edit(){
    abort();draft=null;$('consent').checked=false;
    $('review').hidden=true;$('setup').hidden=false;note('status','');
    dialog.scrollTop=0;
  }
  function close(){
    abort();draft=null;command='';$('setup').reset();$('consent').checked=false;
    if(dialog.open)dialog.close();
  }
  function busy(label){
    $('fields').disabled=$('consent').disabled=$('run').disabled=$('edit').disabled=true;
    $('cancel').hidden=false;note('status',label);
    $('status').scrollIntoView({block:'nearest'});
    job=new AbortController();return job;
  }
  function failure(e){
    note('status',e.name==='TimeoutError'?'Request timed out. Check the connection and retry.':
      e.name==='TypeError'?'Service unavailable. Check your connection and retry.':e.message);
    $('status').scrollIntoView({block:'nearest'});
  }
  function signalPoint(){
    const lat=qs('tm-lat')?.valueAsNumber,lon=qs('tm-lon')?.valueAsNumber;
    return Number.isFinite(lat)&&Number.isFinite(lon)&&Math.abs(lat)<=90&&Math.abs(lon)<=180?{lat,lon}:null;
  }
  let selectableAssets=[];
  function assetOptions(){
    const select=$('asset');
    select.replaceChildren(new Option('Choose a saved asset (optional)',''));
    selectableAssets=STATE.assetsLoaded?ASSETS.filter(a=>Number.isFinite(a.lat)&&Number.isFinite(a.lon)&&Math.abs(a.lat)<=90&&Math.abs(a.lon)<=180):[];
    selectableAssets.forEach((a,i)=>select.add(new Option(a.name+' ('+a.lat+', '+a.lon+')',String(i))));
    select.disabled=!selectableAssets.length;
    note('asset-status',STATE.assetsLoaded?(selectableAssets.length?'Select an asset to fill coordinates locally.':'No saved assets with valid coordinates.'):'Saved assets unavailable or still loading.');
  }
  $('asset').onchange=()=>{const value=val('asset');if(value==='')return;const a=selectableAssets[Number(value)];if(!a)return;$('lat').value=a.lat;$('lon').value=a.lon;};
  document.addEventListener('meteorium-assets',()=>{if(dialog.open&&!job&&!val('asset')&&!$('setup').hidden)assetOptions();});
  function labels(){
    const own=val('source')==='own',metric=val('metric');
    $('public').hidden=$('public').disabled=$('variable').hidden=own;
    $('own').hidden=$('own').disabled=!own;
    $('reducer').querySelector('option[value="sum"]').disabled=!own&&metric!=='PRECTOTCORR';
    if(!own&&metric!=='PRECTOTCORR'&&val('reducer')==='sum')$('reducer').value='max';
    const unit=own?val('unit').trim():fields[metric]?.[1]||'';
    note('limit-label','Threshold'+(unit?' ('+unit+')':''));
    $('lab').href=labLinks.get(val('budget'))||'lab.html';
  }
  function open(draws,msg=''){
    if(!current()||dialog.open)return;
    edit();$('setup').reset();command=msg;assetOptions();
    if(msg)qs('ai-input').value='';
    $('budget').value=draws||'';
    $('from').max=$('to').max=date(1);
    $('signals').hidden=!signalPoint();
    const parsed=msg?core.parameters(msg,date(0)):null;
    if(parsed){
      const {values,missing,issues}=parsed;
      for(const key of ['source','budget','lat','lon','from','to','metric','periods','reducer','comparison','limit'])
        $(key).value=values[key]??'';
      note('intro',parsed.complete?'Complete public-history command. Fetching and running the specified event; cancel at any time.':
        'Recognized inputs are filled. '+[missing.length?'Complete: '+missing.join(', ')+'.':'',...issues].filter(Boolean).join(' '));
    }else{
      $('source').value='power';$('metric').value='PRECTOTCORR';$('reducer').value='sum';$('comparison').value='gt';
      $('from').value=date(103);$('to').value=date(14);
      note('intro','Choose a supported draw count, data and event. The engine runs only after your approval.');
    }
    labels();dialog.showModal();
    if(parsed?.complete&&$('setup').reportValidity())void prepareRun(true);
  }
  $('example').onclick=()=>{$('asset').value='';
    $('lat').value='19.076';$('lon').value='72.878';
    $('from').value='2024-06-01';$('to').value='2024-08-31';
    $('source').value='power';$('metric').value='PRECTOTCORR';$('periods').value=3;$('reducer').value='sum';
    $('comparison').value='gt';$('limit').value=100;labels();
  };
  $('signals').onclick=()=>{
    const p=signalPoint();if(!p)return;$('asset').value='';
    $('lat').value=p.lat;$('lon').value=p.lon;
  };
  $('setup').oninput=e=>{if(e.target===$('lat')||e.target===$('lon'))$('asset').value='';
    if(e.target===$('metric')||e.target===$('source'))$('limit').value='';
    note('status','');labels();
  };
  $('close').onclick=close;
  dialog.oncancel=e=>{e.preventDefault();close();};
  $('edit').onclick=edit;
  $('cancel').onclick=()=>{abort();$('consent').checked=false;note('status','Cancelled. No result was accepted.');};
  $('open').hidden=false;
  $('open').onclick=()=>open(null);
  addEventListener('pagehide',close);
  async function request(path,body,signal){
    if(!current())throw Error('Session changed. Sign in again.');
    const res=await fetch(endpoints[path],{
      method:'POST',body:JSON.stringify(body),headers:authH(),credentials:'omit',redirect:'error',cache:'no-store',
      signal:AbortSignal.any([signal,AbortSignal.timeout(85000)])});
    if(res.status===401&&current()){handleExpired();throw Error('Sign in again.');}
    if(res.status===403)throw Error('Access unavailable. Check your account permissions and enabled data sources.');
    if(res.status===429)throw Error('The service is busy. Retry in a moment.');
    if(res.status===424)throw Error('No verified history returned. Try a different period.');
    if(!res.ok)throw Error(res.status===422?'The engine rejected these inputs. Review them and retry.':'Service unavailable. Try again later.');
    const data=await res.json();
    if(!current())throw Error('Session changed. Sign in again.');
    return data;
  }
  // Reuse Data lab's numeric reader and replay format. Only selected values
  // enter the worker. Its manifest stays local except for the fingerprint.
  function prepare(rows,key,id,signal){
    return new Promise((resolve,reject)=>{
      const file=new File([rows.map(row=>JSON.stringify(row)).join('\n')],'records.jsonl');
      const worker=new Worker('modules/meteorium/lab-reader.js?v=1');
      const stop=()=>{worker.terminate();reject(new DOMException('Cancelled','AbortError'));};
      if(signal.aborted)return stop();
      signal.addEventListener('abort',stop,{once:true});
      function finish(){
        signal.removeEventListener('abort',stop);worker.terminate();
      }
      worker.onmessage=({data})=>{
        if(data.progress)return;
        finish();
        if(data.error)reject(Error(data.error));else resolve(data.result);
      };
      worker.onerror=()=>{finish();reject(Error('Local data reader unavailable. Reload to retry.'));};
      worker.postMessage({action:'prepare',files:[file],config:{
        x:{key,rule:'number'},y:null,identity:'',date:null,join:null,source_id:id,precision:null,missing:[]
      }});
    });
  }
  function description(q,key){
    const metric=fields[key]?.[0]||'Pasted values';
    const rule={sum:'sum',max:'maximum',mean:'mean',min:'minimum'}[q.primary.reducer];
    return metric+' · '+rule+' of '+q.periods+(q.periods===1?' record':' records')+
      (q.primary.comparison==='gt'?' > ':' < ')+q.primary.threshold+' '+q.primary.unit;
  }
  function origin(data){
    if(!data)return 'Pasted numeric records';
    const q=data.requested;
    return 'NASA POWER · '+q.lat+'°, '+q.lon+'° · '+q.start+' to '+q.end+' UTC';
  }
  $('setup').onsubmit=e=>{e.preventDefault();void prepareRun(false);};
  async function prepareRun(automatic){
    if(job||!current()||!$('setup').reportValidity())return;
    const own=val('source')==='own',key=own?'value':val('metric');
    const primary={unit:own?val('unit').trim():fields[key]?.[1]||'',reducer:val('reducer'),
      comparison:val('comparison'),threshold:num('limit')};
    const periods=num('periods'),budget=Number(val('budget'));
    const task=busy(own?'Checking records locally…':'Checking NASA POWER history…');
    try{
      if(!core.budgets.includes(budget)||!primary.unit||/[<>\x00-\x1f]/.test(primary.unit)||
        !['sum','mean','max','min'].includes(primary.reducer)||!['gt','lt'].includes(primary.comparison)||
        !Number.isFinite(primary.threshold)||!Number.isInteger(periods)||periods<1||periods>31)
        throw Error('Check the draw count, event, periods and units.');
      let reference=null,rows;
      if(own){
        const lines=val('numbers').trim().split(/\r?\n/);
        if(lines.length<2||lines.length>2000)throw Error('Paste 2–2,000 records, one per line.');
        rows=lines.map(value=>({value}));
      }else{
        const query={dataset:'power',lat:num('lat'),lon:num('lon'),start:val('from'),end:val('to')};
        const span=(Date.parse(query.end)-Date.parse(query.start))/86400000;
        if(!(span>=1 && span<366 && query.end<date(0)))throw Error('Select 2–366 complete UTC days before today.');
        reference=await request('series',query,task.signal);
        if(task!==job)return;
        rows=core.series(reference,query,key);
      }
      const batch=await prepare(rows,key,reference?.snapshot_sha256??null,task.signal);
      if(task!==job||!current())return;
      const {manifest,points,manifest_sha256}=batch,stats=manifest.stats;
      if(own&&stats.accepted!==rows.length)throw Error('Each line must contain one valid number. Check blanks, units or separators.');
      const q={version:'joint-empirical-v1',manifest_sha256,points,rows:stats.accepted,primary,secondary:null,
        periods,seed:crypto.getRandomValues(new Uint32Array(1))[0],budget,stopping:'fixed'};
      draft={request:q,reference,manifest};
      note('rule',description(q,key));
      note('origin',origin(reference));
      note('stats',q.rows+' of '+rows.length+' records accepted · '+(rows.length-q.rows)+' excluded. Range '+fmt(manifest.min)+' to '+fmt(manifest.max)+' '+primary.unit+'. Seed '+q.seed+'.');
      note('caution',[q.rows<30?'Small sample.':'',points.length===1?'All retained values are identical.':'',
        'Each trial samples '+periods+' independent record'+(periods===1?'':'s')+' with replacement.'].filter(Boolean).join(' '));
      note('run','Run '+fmt(budget)+' draws');note('status','');
      $('setup').hidden=true;$('review').hidden=false;$('consent').checked=false;
      dialog.scrollTop=0;if(!automatic)$('consent').focus();
    }catch(error){if(task===job){draft=null;failure(error);}}
    finally{if(task===job)abort();}
    // A complete, explicit public-data command is authorization for this one run.
    // Never auto-submit pasted/private data or a manually edited/partial command.
    if(automatic&&draft&&dialog.open&&current())await executeRun(true);
  }
  $('review').onsubmit=e=>{e.preventDefault();void executeRun(false);};
  async function executeRun(automatic){
    if(job||!draft||!current()||(!automatic&&!$('consent').checked))return;
    if(automatic&&(!draft.reference||val('source')!=='power'))return;
    const q=draft.request,task=busy('Running exactly '+fmt(q.budget)+' draws…');
    try{
      const result=await request('runs',q,task.signal);
      if(task!==job||!current())return;
      core.checkFixed(q,result);
      const messages=CHAT[AI_MODEL];
      if(!messages.length)messages.push({r:'b',t:getWelcome(AI_MODEL)});
      messages.push({r:'u',t:command||'Run '+fmt(q.budget)+' draws',local:true},
        {r:'b',t:'Monte Carlo result',local:true,receipt:{...draft,result}});
      close();renderChat();
    }catch(error){
      if(task===job){$('consent').checked=false;failure(error);}
    }finally{if(task===job)abort();}
  }
  function summary(receipt,i){
    const {request:q,result:r,manifest,reference}=receipt,s=r.sampling,qt=r.primary_quantiles;
    const line=t=>'<p>'+textHTML(t)+'</p>';
    return '<div class="ai-bub mc-result"><div class="ai-lbl">METEORIUM ENGINE · MODELLED</div>'+
      line(description(q,manifest.metadata.x.key))+'<strong>'+pct(r.probability)+'</strong>'+
      line(fmt(s.event_count)+' events in '+fmt(s.draws)+' draws')+
      line('95% sampling interval '+s.mc_ci_95.map(pct).join(' – '))+
      line('P05 / median / P95 · '+[qt.p05,qt.p50,qt.p95].map(fmt).join(' / ')+' '+q.primary.unit)+
      line(origin(reference)+' · '+q.rows+' retained · '+(manifest.stats.read-q.rows)+' excluded')+
      line((r.status==='CONVERGED'?'Precision target met.':'Precision target missed.')+' Uncalibrated resampling of independent records. No forecast skill established.')+
      (s.event_count===0||s.event_count===s.draws?line('A single outcome in all trials does not establish certainty.'):'')+
      '<small class="reply-model">Seed '+q.seed+' · Run '+r.simulation_id.slice(0,12)+'</small>'+
      '<button type="button" class="inline-help" data-save-mc="'+i+'">Save Data lab replay</button></div>';
  }
  log.addEventListener('click',e=>{
    const index=e.target.closest('button[data-save-mc]')?.dataset.saveMc;
    if(index==null||!current())return;
    const receipt=CHAT[AI_MODEL][Number(index)]?.receipt;
    if(!receipt)return;
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([JSON.stringify(receipt)],{type:'application/json'}));
    a.download='meteorium-run-'+receipt.result.simulation_id.slice(0,12)+'.json';a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),15000);
  });
  window.MetoRun={open,summary};
})();
