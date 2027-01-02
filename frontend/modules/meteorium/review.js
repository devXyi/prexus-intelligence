/* One public point in flight at a time. Measurements never leave this page. */
(function(){
  'use strict';
  const $=id=>document.getElementById(id),core=window.MeteoriumReview;
  const demo=window.METEORIUM_DEMO===true,mode=demo?'sample':'production';
  const gateway='https://prexus-intelligence.onrender.com';
  const stamp=t=>new Date(t).toISOString().slice(0,16).replace('T',' ');
  const num=x=>Number.isFinite(x)?Number(x.toFixed(5)).toString():'Missing';
  const node=(tag,s,cls)=>{const e=document.createElement(tag);if(s!=null)e.textContent=s;if(cls)e.className=cls;return e;};
  const note=(id,msg)=>{$(id).textContent=msg;};
  let token=null,sites=[],active=null,results=[],expiry,archiveVersion=0;
  const chosen=new Set();
  const current=item=>item.report && Date.parse(item.report.expires_at)>Date.now();
  function sessionOK(){
    if(demo)return !localStorage.getItem('prx_token');
    if(!token || token!==localStorage.getItem('prx_token')){
      $('content').hidden=true;active?.abort();location.replace('landing.html');return false;
    }
    return true;
  }
  async function request(path,body,signal){
    if(demo || !sessionOK())throw Error('No production session.');
    const res=await fetch(gateway+path,{method:body?'POST':'GET',credentials:'omit',cache:'no-store',redirect:'error',
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:body?JSON.stringify(body):undefined,
      signal:signal?AbortSignal.any([signal,AbortSignal.timeout(85000)]):AbortSignal.timeout(45000)});
    if(res.status===401){$('content').hidden=true;location.replace('landing.html');throw Error('Sign in again.');}
    if(res.status===403)throw Error('Your account needs access to this operation.');
    if(res.status===429)throw Error('Source busy. Wait before retrying.');
    if(res.status===424)throw Error('No verified forecast returned for this point.');
    if(!res.ok)throw Error('Service unavailable. Try again later.');
    const data=await res.json();
    if(!sessionOK())throw Error('Session changed.');
    return data;
  }
  function table(headers,rows){
    const t=node('table'),head=t.createTHead().insertRow(),body=t.createTBody();
    headers.forEach(s=>head.append(node('th',s)));
    for(const row of rows){
      const tr=body.insertRow();
      row.forEach((v,i)=>{
        const cell=tr.insertCell();cell.dataset.label=headers[i];
        if(v instanceof Node)cell.append(v);else cell.textContent=v;
      });
    }
    return t;
  }
  function reset(){
    if(active)return;
    clearTimeout(expiry);
    if(results.length){
      results=[];$('queue').replaceChildren();$('summary').hidden=true;
      $('download').hidden=$('handoff').hidden=true;note('transfer','');note('progress','Inputs changed. Run a new comparison.');
    }
    $('consent').checked=false;note('problem','');
    note('picked',(chosen.size+Number($('extra').checked))+' of 5 selected');
  }
  function point(){
    const enabled=$('extra').checked;
    $('point').hidden=!enabled;$('public-name').disabled=$('lat').disabled=$('lon').disabled=!enabled;reset();
  }
  function options(){
    const needle=$('search').value.toLowerCase().trim(),area=$('sites');
    area.replaceChildren();
    for(const [i,p] of sites.entries()){
      if(needle && !p.name.toLowerCase().includes(needle))continue;
      const check=node('input'),label=node('label',null,'check'),span=node('span',p.name);
      check.type='checkbox';check.checked=chosen.has(i);
      check.onchange=()=>{if(check.checked)chosen.add(i);else chosen.delete(i);reset();};
      span.append(node('small',p.lat+'°, '+p.lon+'°'));
      label.append(check,span);area.append(label);
    }
    if(!area.childElementCount && sites.length)area.append(node('p','No matching sites.'));
  }
  function ruleNote(){
    const rain=$('metric').value==='precipitation';
    note('limit-label','Review at or above ('+(rain?'mm':'°C')+')');
    note('rule-note',rain?'Only complete future six-hour periods. Rainfall alone cannot establish flooding.':'Temperature at four six-hour endpoints. Brief peaks between samples can be missed.');
  }
  $('metric').onchange=()=>{$('threshold').value='';ruleNote();reset();};
  $('search').oninput=options;
  $('extra').onchange=point;
  $('mumbai').onclick=()=>{$('lat').value='19.076';$('lon').value='72.878';reset();};
  for(const id of ['lat','lon','threshold','public-name'])$(id).oninput=reset;
  async function init(){
    if(demo){
      if(!window.sampleReview || !sessionOK()){
        document.body.textContent='Test data unavailable. Reload to try again.';return;
      }
      $('back').href=$('home').href='meteorium.html?demo=1';
      $('sample').hidden=false;$('lab-link').hidden=true;
      note('context','Demo · Test data only');
      note('consent-text','Use these points with synthetic sample values.');
      note('run','Compare sample forecasts');
    }else{
      token=localStorage.getItem('prx_token');
      if(!sessionOK())return;
      addEventListener('storage',sessionOK);
      addEventListener('pageshow',sessionOK);
    }
    $('content').hidden=false;ruleNote();point();
    try{
      const list=demo?window.sampleReview.sites:await request('/assets');
      const raw=Array.isArray(list)?list:list?.assets;
      if(!Array.isArray(raw))throw Error('Invalid portfolio response.');
      sites=raw.map(s=>({name:String(s?.name||s?.asset_name||s?.id||'Unnamed site').slice(0,256),
        lat:s?.latitude??s?.lat,lon:s?.longitude??s?.lon})).filter(core.validPoint);
      $('search').hidden=sites.length<5;options();
      note('count',raw.length?(sites.length+' of '+raw.length+' sites have coordinates. '+(raw.length-sites.length)+' omitted.'):'No saved sites. Start with a public point.');
      if(!sites.length&&!active&&!results.length&&!$('extra').checked){$('extra').checked=true;point();}
    }catch(_){
      note('count','Portfolio unavailable. You can still check a public point.');
      if(!active&&!results.length&&!$('extra').checked){$('extra').checked=true;point();}
    }
  }
  function period(w){
    return w.start===w.end?stamp(w.end):stamp(w.start)+' – '+(w.start.slice(0,10)===w.end.slice(0,10)?stamp(w.end).slice(-5):stamp(w.end));
  }
  function value(v,q){
    if(v===null)return 'Missing';
    return v>=q.threshold?node('strong',num(v),'cross'):num(v);
  }
  function ruleName(q){
    return (q.metric==='precipitation'?'6 h rain':'2 m temperature')+' ≥ '+q.threshold+' '+core.units[q.metric];
  }
  function panel(item){
    const {name,q,report:r,error}=item;
    const box=node('article',null,'result'),bar=node('div',null,'bar');
    box.append(bar,node('p',q.lat+'°, '+q.lon+'° · '+ruleName(q)));
    bar.append(node('h3',name));
    if(!current(item)){
      bar.append(node('span',r?'Expired':'Unavailable','error'));
      box.append(node('p',r?'The source window ended. Run another comparison.':error));return box;
    }
    bar.append(node('span',['Both cross','Models disagree','One crosses · gap','Coverage gap','Unavailable','Both below'][core.rank(r)],'flag'));
    box.append(node('p',(r.first_crossing?'First flagged time '+stamp(r.first_crossing):
      r.coverage==='complete'?'All paired readings are below the rule.':'No crossing in available readings. Coverage is incomplete.')+
      ' · '+r.paired+'/'+r.windows.length+' paired · Refresh by '+stamp(r.expires_at)));
    box.append(table(['UTC','IFS ('+r.unit+')','GFS ('+r.unit+')','Gap ('+r.unit+')','Result'],
      r.windows.map(w=>[period(w),...w.values.map(v=>value(v,q)),w.available===2?num(Math.abs(w.values[0]-w.values[1])):'—',core.labels[w.status]])));
    const details=node('details');details.append(node('summary','Model runs and grid distances'));
    for(const [i,s] of r.sources.entries()){
      details.append(node('h3',core.names[i]));
      if(s.status!=='usable'){details.append(node('p','Source '+s.status+'. Review the other model independently.'));continue;}
      details.append(node('p','Run '+stamp(s.model_run)+' · Retrieved '+stamp(s.retrieved_at)),
        node('p','Grid '+s.grid.lat+'°, '+s.grid.lon+'° · '+s.offset_km+' km from the selected point'),
        node('small',s.attribution+' Snapshot '+s.snapshot_sha256));
    }
    box.append(details);return box;
  }
  function draw(){
    clearTimeout(expiry);
    const rows=results.filter(current);
    const sorted=results.slice().sort((a,b)=>{
      const d=core.rank(current(a)?a.report:null)-core.rank(current(b)?b.report:null);
      return d || (Date.parse(a.report?.first_crossing)||Infinity)-(Date.parse(b.report?.first_crossing)||Infinity);
    });
    $('queue').replaceChildren(...sorted.map(panel));
    const crossing=rows.filter(x=>x.report.first_crossing).length;
    const partial=rows.filter(x=>x.report.coverage==='partial').length;
    const unavailable=results.length-rows.length;
    $('summary').hidden=!results.length;
    note('summary',rows.length+' current · '+crossing+' with a crossing · '+partial+' with gaps · '+unavailable+' unavailable or expired');
    $('download').hidden=!!active || rows.length===0 || results.some(x=>x.report&&!current(x));
    $('handoff').hidden=demo||!window.prepareEpisteme||$('download').hidden;
    if($('handoff').hidden)note('transfer','');
    if(rows.length){
      const next=Math.min(...rows.map(x=>Date.parse(x.report.expires_at)));
      expiry=setTimeout(draw,Math.max(1,next-Date.now()+1));
    }
  }
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&results.length)draw();});
  $('cancel').onclick=()=>active?.abort();
  $('request').onsubmit=async event=>{
    event.preventDefault();
    if(active||!sessionOK()||!$('consent').checked)return;
    const pts=Array.from(chosen,i=>sites[i]);
    if($('extra').checked)pts.push({name:$('public-name').value.trim()||'Public point',lat:$('lat').valueAsNumber,lon:$('lon').valueAsNumber});
    if(!pts.length||pts.length>5)return note('problem','Choose one to five sites.');
    if(new Set(pts.map(p=>p.lat+'|'+p.lon)).size!==pts.length)return note('problem','Choose each set of coordinates only once.');
    const batch=pts.map(({name,lat,lon})=>({name,q:{lat,lon,metric:$('metric').value,threshold:$('threshold').valueAsNumber}}));
    try{batch.forEach(x=>core.rule(x.q));}catch(_){return note('problem','Check the coordinates and threshold. Rainfall limits must be positive.');}
    const controller=active=new AbortController();
    results=[];draw();note('problem','');
    $('fields').disabled=true;$('cancel').hidden=false;$('file').disabled=true;
    for(const item of batch){
      if(controller.signal.aborted)break;
      note('progress','Checking '+(results.length+1)+' of '+batch.length+' · '+item.name);
      try{
        const r=demo?await window.sampleReview.request(item.q):await request('/api/v1/lab/review',item.q,controller.signal);
        if(controller.signal.aborted || !sessionOK())break;
        item.report=core.validate(r,item.q,demo);
      }catch(err){
        if(controller.signal.aborted)break;
        item.error=err.name==='TimeoutError'?'Timed out. Retry this point.':err.message;
      }
      results.push(item);draw();
    }
    if(controller.signal.aborted)for(const item of batch.slice(results.length))results.push({...item,error:'Cancelled before completion.'});
    active=null;$('fields').disabled=false;$('cancel').hidden=true;$('file').disabled=false;
    note('progress',(controller.signal.aborted?'Stopped':'Finished')+' · '+batch.length+' selected · '+ruleName(batch[0].q));
    draw();
  };
  function save(data,name){
    const link=node('a');
    link.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
    link.download='meteorium-'+mode+'-'+name+'.json';link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),20000);
  }
  $('handoff').onclick=()=>{
    const snapshot=results;
    if(!demo&&window.prepareEpisteme)window.prepareEpisteme(snapshot,
      ()=>!active&&snapshot===results&&sessionOK(),msg=>note('transfer',msg));
  };
  $('download').onclick=async()=>{
    if(!sessionOK() || active || !results.some(current) || results.some(x=>x.report&&!current(x))){draw();return;}
    const snapshot=results;
    const packet=await core.seal({format:'meteorium-review-1',mode,exported_at:new Date().toISOString(),sites:snapshot});
    if(results===snapshot && sessionOK() && !snapshot.some(x=>x.report&&!current(x)))save(packet,'evidence');
  };
  function verification(item){
    const {report:r,name,q}=item, wrap=node('section',null,'verify');
    wrap.append(node('h3',name+' · '+ruleName(q)),node('p',q.lat+'°, '+q.lon+'° · Archived '+stamp(r.issued_at)+' UTC'));
    if(!r.windows.some(w=>Date.parse(w.end)<=Date.now() && w.available)){
      wrap.append(node('p','No completed windows with forecasts. Reopen this file after the first period ends.'));return wrap;
    }
    const form=node('form'),box=node('div',null,'out-grid'),source=node('input'),src=node('label','Observation source and station');
    source.required=true;source.maxLength=160;source.autocomplete='off';src.append(source);
    const inputs=r.windows.map(w=>{
      const label=node('label',period(w)+' UTC · '+r.unit),input=node('input');
      input.type='number';input.step='any';input.min=r.unit==='mm'?'0':'-273.15';
      input.disabled=Date.parse(w.end)>Date.now() || !w.available;
      if(input.disabled)input.placeholder=w.available?'Not complete':'No forecasts';
      label.append(input);box.append(label);return input;
    });
    const submit=node('button','Compare observations'),output=node('div');
    submit.type='submit';output.setAttribute('role','status');
    form.append(node('p',r.unit==='mm'?'Enter the measured total over each exact six-hour period. Leave unmatched windows blank.':
      'Use measured 2 m temperature at the exact endpoint. Leave unmatched windows blank.'),src,box,submit,output);
    wrap.append(form);
    form.oninput=()=>output.replaceChildren();
    form.onsubmit=e=>{
      e.preventDefault();
      const readings=inputs.map(x=>x.disabled||x.value===''?null:x.valueAsNumber);
      if(!source.value.trim()||!readings.some(Number.isFinite)){
        output.textContent='Enter a source and at least one matched value.';return;
      }
      const scores=core.score(r,readings),download=node('button','Save comparison');
      output.replaceChildren(table(['Model','Pairs','Hits','False alarms','Misses','Correct negatives','MAE','Bias'],
        scores.map((s,i)=>[core.names[i],s.n,s.hits,s.falseAlarms,s.misses,s.correctNegatives,num(s.mae),num(s.bias)])),
        node('p','MAE is mean absolute error. Bias is forecast minus measurement. Both use '+r.unit+'. Missing pairs are excluded. These user-entered results cannot establish forecast skill.'),download);
      download.type='button';
      const audit={format:'meteorium-outcomes-1',mode,site:item,source:source.value.trim(),
        observed:readings.map((value,i)=>({start:r.windows[i].start,end:r.windows[i].end,value})),scores,recorded_at:new Date().toISOString()};
      download.onclick=async()=>{if(sessionOK())save(await core.seal(audit),'verification');};
    };
    return wrap;
  }
  $('file').onchange=async()=>{
    const version=++archiveVersion;
    const file=$('file').files[0];
    note('file-note','');$('outcomes').replaceChildren();
    if(!file || !sessionOK())return;
    try{
      if(file.size>1048576)throw Error();
      const data=await core.read(JSON.parse(await file.text()),demo);
      if(archiveVersion!==version || !sessionOK())return;
      const valid=data.sites.filter(x=>x.report);
      $('outcomes').replaceChildren(node('p',valid.length+' of '+data.sites.length+' archived sites have forecasts. The checksum checks file consistency only. Measurements are self-reported.'),...valid.map(verification));
    }catch(_){
      if(archiveVersion===version)note('file-note','Use an unchanged evidence file from this environment, up to 1 MiB.');
    }
  };
  window.addEventListener('load',init,{once:true});
})();
