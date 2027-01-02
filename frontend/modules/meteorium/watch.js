/* Branch watch. State is private to the current page and its signed-in session. */
(()=>{
  'use strict';
  const w=window.MeteoriumWatchCore,core=window.MeteoriumDeskCore,review=window.MeteoriumReview;
  const demo=window.METEORIUM_DEMO===true,mode=demo?'sample':'production',token=tok();
  const valid=()=>demo?!localStorage.getItem('prx_token'):!!token&&tok()===token;
  if(!valid())return;
  const dialog=document.getElementById('watch'),$=k=>document.getElementById('watch-'+k);
  const make=(tag,txt,cls)=>{
    const el=document.createElement(tag);if(txt!=null)el.textContent=txt;
    if(cls)el.className=cls;return el;
  };
  const message=txt=>{$('message').textContent=txt;};
  let data=null,view=null,archive=false,historicForecast=false,chosen=null,limit=30;
  let timer,request,generation=0,modified=false,editing=false,basis='';
  function cancel(){
    generation++;request?.abort();request=null;clearTimeout(timer);
    $('refresh').disabled=false;
  }
  function changed(value=true){
    modified=value;
    $('private').textContent=value?'Unsaved work · Save before leaving.':'No autosave. Keep exported files private.';
  }
  function download(name,format,str){
    if(!valid())return;
    const a=make('a');
    a.href=URL.createObjectURL(new Blob([str],{type:format+';charset=utf-8'}));
    a.download='meteorium-'+mode+'-'+name;
    a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  }
  function resetFilter(){
    limit=30;$('search').value='';$('filter').value='all';
  }
  function replace(next,imported=false){
    if(modified&&!confirm('Replace unsaved work? Cancel to save your handover first.'))return;
    cancel();data=next;archive=imported;historicForecast=imported&&!!next.forecasts;
    changed(false);resetFilter();chosen=null;
    message(imported?'Reopened as history. Check districts again and rerun forecasts for current evidence.':'');
    $('help').open=false;$('body').scrollTop=0;
    render(true);
  }
  function open(run){
    if(!valid())return;
    window.closeMeteoDrawer?.();
    if(!dialog.open)dialog.showModal();
    if(run){
      try{
        const next=w.fromRun(run,mode);
        // Only carry work across a rerun when the ordered site identities agree.
        if(data&&data.sites.length===next.sites.length&&data.sites.every((s,i)=>
          ['name','lat','lon','inr'].every(k=>s[k]===next.sites[i][k]))){
          cancel();
          next.sites.forEach((s,i)=>{if(!s.lgd)s.lgd=data.sites[i].lgd;});
          data.sites=next.sites;data.forecasts=next.forecasts;historicForecast=false;
          if(archive){data.snapshot=null;archive=false;}
          changed();resetFilter();message('Forecast review updated. Check any changes before closing work.');
        }else replace(next);
      }catch(e){message(e.message);}
    }
    render(true);
  }
  window.MeteoriumWatch={open};
  document.querySelectorAll('[data-watch]').forEach(b=>b.onclick=()=>open());
  $('close').onclick=()=>dialog.close();
  $('workspace').onclick=()=>{dialog.close();document.getElementById('desk-open').click();};
  dialog.onclose=()=>{cancel();if(data)render();};
  $('template').onclick=()=>download('register.csv','text/csv','site,lgd,inr\r\n');
  $('import').onclick=()=>$('csv').click();
  $('resume').onclick=()=>$('file').click();
  for(const key of ['csv','file'])$(key).onchange=async()=>{
    const f=$(key).files[0];$(key).value='';
    if(!valid()||!f)return;
    cancel();const ticket=generation;
    try{
      if(f.size>(key==='csv'?1024*1024:12*1024*1024))throw Error('Oversized file. Use a 1 MiB CSV or a 12 MiB handover.');
      const raw=await f.text();
      const next=key==='csv'?w.start(w.csv(raw,core),mode):await w.restore(JSON.parse(raw),mode,review,core);
      if(valid()&&ticket===generation)replace(next,key==='file');
    }catch(e){
      if(ticket===generation)message(e instanceof SyntaxError||e instanceof TypeError?'Choose a valid register or handover.':e.message);
    }finally{if(ticket===generation)render();}
  };
  $('refresh').onclick=async()=>{
    if(demo||!data||request||!valid())return;
    cancel();
    const controller=request=new AbortController(),ticket=generation;
    $('refresh').disabled=true;
    message('Checking recent national bulletins. No branch data is sent.');
    try{
      const res=await fetch(API_BASE+'/api/v1/lab/sachet',{method:'GET',credentials:'omit',redirect:'error',
        cache:'no-store',headers:{Authorization:'Bearer '+token},
        signal:AbortSignal.any([controller.signal,AbortSignal.timeout(35000)])});
      if(!valid()||ticket!==generation)return;
      if(res.status===401){handleExpired();return;}
      if(!res.ok)throw Error();
      const s=w.snapshot(await res.json());
      if(!valid()||ticket!==generation)return;
      data.snapshot=s;message('');
    }catch(_){
      if(!valid()||ticket!==generation)return;
      data.snapshot=null;
      message('District check unavailable. Check NDMA directly and retry later. No older match has been carried forward.');
    }finally{
      if(valid()&&ticket===generation){
        request=null;$('refresh').disabled=false;
        data.attempted=true;archive=false;changed();render();
      }
    }
  };
  function evaluate(){return w.evaluate(data,core,review,{archive,historicForecast});}
  function render(reset=false){
    clearTimeout(timer);
    if(!valid())return;
    $('kicker').textContent=demo?'Meteorium / Training only':'Meteorium / Operations pilot';
    $('welcome').hidden=!!data;$('board').hidden=!data;
    $('save').disabled=$('brief').disabled=!data;
    if(!data||!dialog.open)return;
    view=evaluate();
    const {total,crossing,unknown,crossingWithGaps}=view.totals;
    const sums=$('summary');sums.replaceChildren();
    for(const [name,value,hint] of [
      ['Open work',view.pending,view.overdue+' overdue'],
      ['Flagged',crossing.sites+' / '+total.sites,crossingWithGaps.sites+' also have gaps'],
      ['Flagged balance',crossing.sites&&crossing.unvalued===crossing.sites?'Unknown':w.money(crossing.knownINR),crossing.unvalued+' amounts missing'],
      ['Other gaps',unknown.sites,'Without a known flag']]){
      const el=make('div');el.append(make('p',name),make('strong',value),make('small',hint));sums.append(el);
    }
    const s=data.snapshot;
    $('source').textContent=demo?'Developer preview · No live bulletins':archive?'Saved handover · Historical evidence':
      view.current?'NDMA Sachet · Checked '+w.stamp(s.checked_at):view.expired?'District check expired':
      data.attempted?'District source unavailable':'Check recent NDMA Sachet bulletins';
    const coded=data.sites.filter(site=>site.lgd).length;
    $('coverage').textContent=(s?w.coverage(s)+' · ':'')+coded+' of '+total.sites+' sites have district codes. '+
      (view.current?'Recheck by '+w.stamp(s.refresh_by)+'. ':'')+
      (historicForecast?'Saved forecasts are historical. ':'')+
      'Known register total '+w.money(total.knownINR)+' · '+total.unvalued+' amounts missing.';
    $('refresh').hidden=demo;
    $('refresh').textContent=data.attempted?'Refresh districts':'Check districts';
    if(reset)chosen=null;
    listing();
    if(view.next)timer=setTimeout(()=>render(),Math.min(2147483647,Math.max(1,view.next-Date.now()+5)));
  }
  function listing(){
    if(!view)return;
    const term=$('search').value.toLowerCase().trim(),filter=$('filter').value;
    const rows=view.rows.filter(r=>(filter==='all'||r[filter])&&
      [r.site.name,r.site.lgd,r.last?.owner].some(v=>v?.toLowerCase().includes(term)));
    const list=$('list');list.replaceChildren();
    $('more').hidden=rows.length<=limit;
    if(!rows.length){
      chosen=null;list.append(make('p','No branches match these filters.'));$('detail').hidden=true;return;
    }
    const row=rows.find(r=>r.i===chosen)||rows[0];
    const selected=chosen!==row.i;
    chosen=row.i;
    const visible=rows.slice(0,limit);
    if(!visible.includes(row))visible.push(row);
    for(const r of visible){
      const el=make('button',null,'bw-item');
      el.setAttribute('aria-pressed',String(chosen===r.i));
      const left=make('span'),right=make('span');
      const status=r.overdue?'Overdue':r.status==='Unassigned'&&!r.queue?'Monitor':r.status;
      left.append(make('b',r.site.name),make('small',[r.district,r.outlook].join(' · ')));
      right.append(make('b',w.money(r.site.inr)),make('small',status+(r.last?' · '+r.last.owner:'')));
      el.dataset.urgent=r.overdue?'late':r.flag?'flag':r.gap?'gap':'none';
      el.append(left,right);
      el.onclick=()=>{
        chosen=r.i;listing();detail(r,true);
        if(matchMedia('(max-width: 760px)').matches)$('detail').scrollIntoView({block:'start'});
      };
      list.append(el);
    }
    detail(row,selected);
  }
  function detail(r,reset){
    $('detail').hidden=false;
    const el=$('evidence'),site=r.site;
    el.replaceChildren(make('span','LGD '+(site.lgd||'missing')+'  /  '+r.status,'caption'),make('h2',site.name),
      make('p',r.reason));
    const report=data.forecasts?.reports[r.i];
    if(data.forecasts){
      const f=data.forecasts,rain=f.metric==='precipitation';
      const forecast=make('details');
      forecast.append(make('summary',r.outlook+' · '+(rain?'6 h rain':'2 m air temperature')+' ≥ '+f.threshold+(rain?' mm':' °C')));
      if(report){
        forecast.append(make('p',(r.weather.rank===4?'Historical only · ':'')+'Issued '+w.stamp(report.issued_at)+' · expires '+w.stamp(report.expires_at)));
        for(const win of report.windows)forecast.append(make('p',w.stamp(win.start)+(rain?' – '+w.stamp(win.end):'')+
          ' · IFS '+(win.values[0]??'—')+' / GFS '+(win.values[1]??'—')+' '+report.unit));
        for(const source of report.sources)forecast.append(make('p',source.dataset+' · '+(source.status==='usable'?w.stamp(source.model_run)+' · '+source.offset_km+' km from site':source.status)));
      }else forecast.append(make('p','Forecast was unavailable for this site.'));
      el.append(forecast);
    }
    const historyOnly=!!data.snapshot&&!view.current;
    const notices=historyOnly?data.snapshot.records.filter(a=>a.districts.includes(site.lgd)):r.records;
    if(notices.length){
      const alerts=make('details');
      alerts.open=!historyOnly;
      alerts.append(make('summary',historyOnly?'Historical district evidence · Check for updates':'District matches · Language versions grouped by bulletin'));
      const groups=new Map();
      for(const record of notices){
        if(!groups.has(record.sha256))groups.set(record.sha256,[]);
        groups.get(record.sha256).push(record);
      }
      for(const group of groups.values()){
        const a=group[0],box=make('section',null,'bw-bulletin');
        for(const item of group){
          const line=make('p',item.language+' · '+item.event+' · '+item.severity);line.lang=item.language;
          box.append(line,make('small',(Date.parse(item.effective)>Date.now()?'Upcoming · ':'')+w.stamp(item.effective)+' – '+w.stamp(item.expires)));
        }
        const link=make('a','Original bulletin ↗');
        link.href=w.bulletinURL(a.link_id);link.target='_blank';link.rel='noreferrer noopener';
        box.append(make('small',a.kind+' · '+a.sender+' · '+w.stamp(a.sent)),link);alerts.append(box);
      }
      el.append(alerts);
    }
    if(reset){
      editing=false;basis=r.basis;
      $('code').value=site.lgd;$('owner').value=r.last?.owner||'';
      $('status').value=r.status==='Escalated'?'Escalated':'Assigned';
      $('due').value=r.last?.due&&!r.overdue?w.stamp(r.last.due).slice(0,16).replace(' ','T'):'';
      $('note').value='';$('error').textContent='';due();
    }else if(r.basis!==basis){
      // A fetch that finishes before typing is the starting evidence for this note.
      // Keep the original basis for a draft so a mid-edit change requires review.
      if(!editing){basis=r.basis;$('error').textContent='';}
      else $('error').textContent='Evidence changed while editing. Check the new details before recording.';
    }
    $('code-box').hidden=demo;
    const history=$('history');history.replaceChildren();
    for(const a of data.log.filter(x=>x.i===chosen).reverse()){
      const div=make('div');
      div.append(make('b',a.status+' · '+a.owner),make('p',a.note),make('small',w.stamp(a.at)+(a.due?' · Due '+w.stamp(a.due):'')));
      history.append(div);
    }
  }
  function due(){
    const closed=$('status').value==='Reviewed';
    $('due-label').hidden=closed;$('due').disabled=closed;
  }
  $('form').oninput=()=>{editing=true;};
  $('status').onchange=due;
  $('code-save').onclick=()=>{
    if(!valid()||chosen===null)return;
    const code=$('code').value.trim();
    if(!w.validCode(code)){$('error').textContent='Enter a positive district code of up to six digits or leave it blank.';return;}
    data.sites[chosen].lgd=code;changed();render();
  };
  $('form').onsubmit=e=>{
    e.preventDefault();
    if(!data||!valid()||chosen===null)return;
    try{
      const row=evaluate().rows.find(r=>r.i===chosen);
      if(basis!==row.basis){
        render();basis=row.basis;
        throw Error('Evidence changed. Check the current details, then submit again.');
      }
      if(data.log.length>=3000)throw Error('History full. Save this handover and start a new register.');
      const status=$('status').value;
      const a=w.action({i:chosen,at:new Date().toISOString(),owner:$('owner').value.trim(),
        note:$('note').value.trim(),status,basis,due:status==='Reviewed'?null:new Date($('due').value+'+05:30').toISOString()},data.sites.length,Date.now());
      data.log.push(a);changed();chosen=null;render();
      message('Recorded locally for '+row.site.name+'. Save the handover before leaving.');
    }catch(err){$('error').textContent=err.message;}
  };
  $('search').oninput=$('filter').onchange=()=>{limit=30;listing();};
  $('more').onclick=()=>{limit+=50;listing();};
  $('brief').onclick=()=>{if(data&&valid())download('shift.txt','text/plain',w.brief(data,evaluate()));};
  $('save').onclick=async()=>{
    if(!data||!valid())return;
    try{
      const snapshot=JSON.stringify(data),packet=await review.seal(JSON.parse(snapshot));
      if(!valid()||JSON.stringify(data)!==snapshot)return;
      const text=JSON.stringify(packet);
      if(new Blob([text]).size>12*1024*1024)throw Error();
      download('handover.json','application/json',text);
      changed(false);message('Download requested. Check the saved file before leaving. It contains site details, balances and notes.');
    }catch(_){message('Handover could not be saved. Save the text brief and check available space.');}
  };
  function check(){
    if(valid()){if(dialog.open)render();return;}
    cancel();data=null;view=null;modified=false;dialog.close();dialog.replaceChildren();
  }
  window.addEventListener('storage',check);window.addEventListener('pageshow',check);
  document.addEventListener('visibilitychange',check);
  window.addEventListener('pagehide',cancel);
  window.addEventListener('beforeunload',e=>{
    if(modified&&valid()){e.preventDefault();e.returnValue=true;}
  });
})();
