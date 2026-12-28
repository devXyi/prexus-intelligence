/* Signed-in, account-scoped company workspace. No analytics or third-party scripts. */
(() => {
  'use strict';
  const API='https://prexus-intelligence.onrender.com', root='/api/v1/company';
  const $=id=>document.getElementById(id);
  const token=localStorage.getItem('prx_token');
  const leave=()=>location.replace('landing.html');
  if(!token) return leave();
  let user, assets=[], state, agent, receipt, ready=false, dirty=false, saving=false;
  let currency='', reportRequest=0, profileDirty=false, agentDirty=false;
  const rows=$('site-rows');
  const node=(tag,txt,cls)=>{
    const el=document.createElement(tag);
    if(txt!=null) el.textContent=txt;
    if(cls) el.className=cls;
    return el;
  };
  function status(id,msg='',bad=false) {
    $(id).textContent=msg;
    $(id).classList.toggle('error',bad);
  }
  function logout(){
    dirty=agentDirty=profileDirty=false;
    if(localStorage.getItem('prx_token')===token){
      for(const k of ['prx_token','prx_user','prx_demo'])localStorage.removeItem(k);
    }
    leave();
  }
  addEventListener('storage',()=>{if(localStorage.getItem('prx_token')!==token)logout();});
  addEventListener('pageshow',e=>{if(e.persisted)location.reload();});
  addEventListener('beforeunload',e=>{
    if(dirty||agentDirty||profileDirty){e.preventDefault();e.returnValue=true;}
  });
  $('signout').onclick=()=>{if(!(dirty||agentDirty||profileDirty)||confirm('Discard unsaved changes and sign out?'))logout();};
  $('retry').onclick=()=>location.reload();
  async function api(path,method='GET',body){
    if(token!==localStorage.getItem('prx_token')){logout();throw Error('Session changed.');}
    let r;
    try{
      r=await fetch(API+path,{method,cache:'no-store',redirect:'error',credentials:'omit',
        headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
        body:body==null?undefined:JSON.stringify(body),signal:AbortSignal.timeout(85000)});
    }catch(_){throw Error('Gateway unavailable. Check your connection and retry.');}
    if(r.status===401){logout();throw Error('Sign in again.');}
    if(r.status===204)return;
    const d=await r.json().catch(()=>null);
    if(r.status===403)throw Error('Your role does not have access to this operation.');
    if(r.status===429)throw Error('Too many requests. Retry shortly.');
    if(!r.ok || !d)throw Error(d?.error||'Unable to complete request. Retry after reloading.');
    return d;
  }
  function showProfile(){
    $('email').value=user.email;
    $('role').value=user.role==='ORG_ADMIN'?'Organization · standard workspace access':user.role;
    $('org-name').value=user.org_name||'';
    $('full-name').value=user.full_name||'';
    $('company-name').textContent=user.org_name||'Set up company';
    $('avatar').textContent=(user.full_name||user.email).split(/\s+/).slice(0,2).map(w=>w[0]).join('').toUpperCase();
  }
  $('profile-form').oninput=()=>{profileDirty=true;status('profile-status');};
  $('profile-form').onsubmit=async e=>{
    e.preventDefault();
    const full_name=$('full-name').value.trim(),org_name=$('org-name').value.trim();
    if(!full_name||!org_name)return status('profile-status','Enter your name and company.',true);
    e.submitter.disabled=true;
    try{
      await api('/me','PUT',{full_name,org_name});
      user=await api('/me');
      localStorage.setItem('prx_user',JSON.stringify(user));
      profileDirty=false;showProfile();
      if(state?.plan && state.company!==user.org_name)markDirty();
      checkGate();
      status('profile-status','Profile saved. Existing run records are unchanged.');
    }catch(err){status('profile-status',err.message,true);}
    finally{e.submitter.disabled=false;}
  };
  const terms=[
    ['replacement','Replacement cost',1e14],
    ['margin_per_day','Lost margin / day',1e12],
    ['outage_days','Outage days',365],
    ['damage_min_pct','Min damage %',100],
    ['damage_mode_pct','Most likely %',100],
    ['damage_max_pct','Max damage %',100],
    ['deductible','Deductible',1e14],
    ['property_limit','Property limit',1e14]
  ];
  const asset=id=>assets.find(a=>a.id===id);
  const fmt=(n,cc)=>new Intl.NumberFormat(cc==='INR'?'en-IN':'en-US',{style:'currency',currency:cc,maximumFractionDigits:2}).format(n);
  function markDirty(){
    dirty=true;
    $('revision').textContent='Unsaved changes';
    $('run').textContent='Save & run';
    status('plan-status');
  }
  function checkGate(){
    const gate=$('plan-gate');
    gate.replaceChildren();
    const blocked=(msg,url,label)=>{
      gate.append(msg+' ');
      const a=node('a',label);a.href=url;gate.append(a);
    };
    if(!state)gate.textContent='Portfolio access unavailable. Reload the workspace to try again.';
    else if(!user.org_name?.trim())blocked('Save your company name before running a scenario.','#profile','Set up profile →');
    else if(!assets.length)blocked('Start by adding a site on the map.','meteorium.html?demo=0','Go to map →');
    gate.hidden=!gate.childNodes.length;
    $('plan-form').hidden=!gate.hidden;
  }
  function updateSites(){
    $('count').textContent=rows.children.length+' of '+assets.length+' sites';
    $('add-site').disabled=rows.children.length>=Math.min(50,assets.length);
    const selected=[...rows.querySelectorAll('select')].map(s=>s.value);
    for(const row of rows.children){
      const select=row.querySelector('select');
      for(const opt of select.options)opt.disabled=opt.value!==select.value && selected.includes(opt.value);
      const selectedSite=asset(select.value);
      row.querySelector('summary').textContent=selectedSite?.name||'Select a saved site';
      row.querySelector('[data-valuation]').hidden=currency!=='USD'||!(selectedSite?.value_mm>0);
    }
  }
  function addRow(data={}){
    const row=node('details');row.open=true;
    const grid=node('div',null,'grid');
    const pick=node('select');pick.required=true;
    pick.add(new Option('Choose site',''));
    const selected=[...rows.querySelectorAll('select')].map(s=>s.value);
    for(const a of assets)pick.add(new Option(a.name+' · '+a.id,a.id));
    pick.value=data.asset_id??assets.find(a=>!selected.includes(a.id))?.id??'';
    const title=node('label','Saved asset','wide');title.append(pick);grid.append(title);
    const input={};
    for(const [field,label,max] of terms){
      const caption=node('label',label);
      const el=node('input');
      el.type='number';el.inputMode='decimal';el.step='any';el.min='0';el.max=String(max);
      el.dataset.term=field;el.required=true;el.value=data[field]??'';
      el.oninput=()=>{for(const n of Object.values(input))n.setCustomValidity('');};
      input[field]=el;caption.append(el);grid.append(caption);
    }
    const controls=node('div',null,'actions');
    function action(label,cb){
      const b=node('button',label);b.type='button';
      b.onclick=()=>{cb();updateSites();markDirty();};
      controls.append(b);return b;
    }
    action('Use USD asset value',()=>{input.replacement.value=asset(pick.value).value_mm*1e6;input.replacement.oninput();}).dataset.valuation='';
    action('No interruption',()=>{input.margin_per_day.value=input.outage_days.value=0;});
    action('Uninsured',()=>{input.deductible.value=input.property_limit.value=0;});
    action('Remove site',()=>row.remove()).className='danger';
    pick.onchange=()=>{
      for(const n of Object.values(input)){n.value='';n.setCustomValidity('');}
      updateSites();markDirty();
    };
    row.append(node('summary'),grid,controls);rows.append(row);updateSites();
  }
  function units(){
    $('units').textContent=currency?'Enter full '+currency+' amounts, not millions. Enter 0 for terms that do not apply.':'Select a currency before entering amounts.';
  }
  $('currency').onchange=()=>{
    const money=[...rows.querySelectorAll('[data-term]')].filter(n=>['replacement','margin_per_day','deductible','property_limit'].includes(n.dataset.term));
    if(currency && money.some(n=>n.value!=='')){
      if(!confirm('Changing currency clears monetary inputs. No exchange rate will be applied.')){$('currency').value=currency;return;}
      for(const n of money)n.value='';
    }
    currency=$('currency').value;units();updateSites();
  };
  $('add-site').onclick=()=>{addRow();markDirty();rows.lastChild.querySelector('select').focus();};
  function staged(){
    dirty=false;
    $('revision').textContent=state.revision?'Revision '+state.revision:'New';
    $('run').textContent=state.revision?'Run saved inputs':'Save & run';
  }
  function populate(plan){
    $('scenario').value=plan?.scenario||'';
    $('basis').value=plan?.basis||'';
    $('as-of').value=plan?.as_of||'';
    $('dependence').value=plan?.dependence||'';
    $('draws').value=plan?.draws||10000;
    $('currency').value=currency=plan?.currency||'';
    $('seed').value=plan?.seed||(crypto.getRandomValues(new Uint32Array(1))[0]||1);
    rows.replaceChildren();
    if(plan){
      for(const site of plan.sites)addRow(site);
      for(const row of rows.children)row.open=!row.querySelector('select').value;
    }else if(assets.length)addRow();
    units();updateSites();staged();
    status('plan-status');status('import-status');
    if(plan&&state.company!==user.org_name){
      markDirty();status('plan-status','The profile company has changed. Review the sites before saving.',true);
    }
  }
  const form=$('plan-form');
  form.oninput=markDirty;
  form.addEventListener('invalid',e=>{const row=e.target.closest('details');if(row)row.open=true;},true);
  function planInput(){
    const sites=[];
    for(const row of rows.children){
      const site={asset_id:row.querySelector('select').value};
      for(const n of row.querySelectorAll('[data-term]'))site[n.dataset.term]=n.valueAsNumber;
      if(!asset(site.asset_id) || sites.some(x=>x.asset_id===site.asset_id)){row.open=true;throw Error('Select a different saved asset for each row.');}
      if(site.replacement<=0 || site.damage_min_pct>site.damage_mode_pct || site.damage_mode_pct>site.damage_max_pct){
        row.open=true;
        row.querySelector('[data-term='+(site.replacement<=0?'replacement':'damage_mode_pct')+']').focus();
        throw Error('Check replacement cost and the order of the damage range for '+asset(site.asset_id).name+'.');
      }
      sites.push(site);
    }
    if(!sites.length)throw Error('Include at least one saved site.');
    return {scenario:$('scenario').value.trim(),basis:$('basis').value.trim(),currency:$('currency').value,
      as_of:$('as-of').value,dependence:$('dependence').value,draws:Number($('draws').value),seed:$('seed').valueAsNumber,sites};
  }
  $('reload').onclick=()=>{
    if(dirty && !confirm('Discard unsaved company inputs?'))return;
    dirty=false;location.reload();
  };
  form.onsubmit=async e=>{
    e.preventDefault();
    if(saving)return;
    const run=e.submitter===$('run');
    if(profileDirty)return status('plan-status','Save your profile first.',true);
    saving=true;
    try{
      const plan=planInput();
      form.inert=true;
      if(dirty || !state.revision || !sameInputs(plan,state.plan)){
        status('plan-status','Saving inputs…');
        const saved=await api(root,'PUT',{revision:state.revision,company:user.org_name,plan});
        if(!Number.isInteger(saved.revision))throw Error('Save not confirmed. Reload the workspace.');
        Object.assign(state,saved,{plan});staged();
      }
      if(!run){status('plan-status','Inputs saved. You can return to this revision later.');return;}
      status('plan-status','Calculating and saving the result…');
      const r=await api(root+'/runs','POST',{revision:state.revision});
      if(!r.result||r.revision!==state.revision)throw Error('Result unavailable. Check run history.');
      receipt=r;
      state.runs=[{revision:r.revision,scenario:r.plan.scenario,currency:r.plan.currency,mean_retained:r.result.mean_retained,created_at:r.created_at},
        ...state.runs.filter(x=>x.revision!==r.revision)].slice(0,30);
      status('plan-status','Run saved in history.');
      location.hash='run/'+r.revision;
    }catch(err){status('plan-status',err.message,true);}
    finally{form.inert=false;saving=false;}
  };
  function sameInputs(a,b){
    return !!b && Object.keys(a).filter(k=>k!=='sites').every(k=>a[k]===b[k])&&a.sites.length===b.sites.length&&
      a.sites.every((s,i)=>Object.keys(s).every(k=>s[k]===b.sites[i][k]));
  }
  function download(name,content,type){
    const link=node('a');
    link.href=URL.createObjectURL(new Blob([content],{type}));
    link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(link.href),30000);
  }
  const columns=['asset_id',...terms.map(t=>t[0])];
  $('template').onclick=()=>{
    const ids=assets.map(a=>a.id);
    if(ids.some(id=>!/^[a-z0-9][a-z0-9._ -]*$/i.test(id)))return status('import-status','Use the form for assets with special characters in their IDs.',true);
    download('meteorium-sites.csv',[columns.join(','),...ids.map(id=>id+','.repeat(terms.length))].join('\r\n'),'text/csv');
  };
  $('import').onchange=async e=>{
    const file=e.target.files[0];e.target.value='';
    if(!file)return;
    try{
      if(!currency)throw Error('Select the input currency first.');
      if(file.size>100000)throw Error('Choose a CSV smaller than 100 KB.');
      const selectedCurrency=currency;
      const lines=(await file.text()).trim().split(/\r?\n/);
      if(lines.shift()!==columns.join(',')||lines.length<1||lines.length>50)throw Error('Use the original CSV columns and 1–50 sites.');
      const ids=new Set();
      const data=lines.map((line,i)=>{
        const fields=line.split(',').map(v=>v.trim()), id=fields[0];
        if(!asset(id)||ids.has(id)||fields.length!==columns.length)throw Error('Check the ID and columns on line '+(i+2)+'.');
        ids.add(id);
        const site={asset_id:id};
        terms.forEach(([k,label,max],j)=>{
          const s=fields[j+1];
          if(!/^\d+(\.\d+)?$/.test(s)||+s>max||(!j&&+s<=0))throw Error('Check '+label+' on line '+(i+2)+'.');
          site[k]=+s;
        });
        if(site.damage_min_pct>site.damage_mode_pct||site.damage_mode_pct>site.damage_max_pct)throw Error('Check damage bounds on line '+(i+2)+'.');
        return site;
      });
      if(currency!==selectedCurrency)throw Error('Currency changed. Review the units and import again.');
      if(saving||!confirm('Replace the site rows in this draft with '+data.length+' sites in '+currency+'?'))return;
      rows.replaceChildren();
      for(const item of data){addRow(item);rows.lastChild.open=false;}
      markDirty();status('import-status','CSV loaded. Review the site inputs before saving.');
    }catch(err){status('import-status',err.message,true);}
  };
  function historyList(){
    const list=$('run-list');list.replaceChildren();
    if(!state){list.append(node('p','Run history unavailable.'));return;}
    if(!state.runs.length){list.append(node('p','Run your first scenario to see its results here.'));return;}
    for(const item of state.runs){
      const link=node('a',null,'run-item'),name=node('span',item.scenario);
      link.href='#run/'+item.revision;
      name.append(node('small','Revision '+item.revision+' · '+new Date(item.created_at).toLocaleString()));
      link.append(name,node('span',fmt(item.mean_retained,item.currency)+' mean →'));list.append(link);
    }
  }
  function chart(r,format){
    const box=node('div',null,'box');
    box.append(node('h2','Retained loss distribution'),node('p','Trial counts by retained loss. The right end shows larger losses.'));
    if(r.sample_min===r.sample_max){
      box.append(node('p','Every trial returned '+format(r.sample_min)+'.'));return box;
    }
    const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');
    svg.setAttribute('class','chart');svg.setAttribute('viewBox','0 0 500 130');
    svg.setAttribute('preserveAspectRatio','none');svg.setAttribute('role','img');
    const step=(r.sample_max-r.sample_min)/r.counts.length,peak=Math.max(...r.counts);
    const labels=[];
    r.counts.forEach((count,i)=>{
      const rect=document.createElementNS(ns,'rect'),title=document.createElementNS(ns,'title');
      const height=count*124/peak;
      for(const [k,v] of Object.entries({x:i*25,y:130-height,width:22,height}))rect.setAttribute(k,v);
      title.textContent=format(r.sample_min+i*step)+' to '+format(r.sample_min+(i+1)*step)+' · '+count+' trials';
      labels.push(title.textContent);rect.append(title);svg.append(rect);
    });
    svg.setAttribute('aria-label',labels.join('. '));
    const range=node('div',null,'line small');
    range.append(node('span',format(r.sample_min)),node('span',format(r.sample_max)));
    box.append(svg,range);return box;
  }
  function report(r){
    const box=$('receipt'),p=r.plan,x=r.result,money=v=>fmt(v,p.currency);
    box.replaceChildren(node('div','Revision '+r.revision+' · '+r.company,'eyebrow'),node('h1',p.scenario),
      node('p',new Date(r.created_at).toLocaleString()+' · '+p.sites.length+' sites · '+p.draws.toLocaleString()+' trials · '+p.currency),
      node('div','Modelled · Uncalibrated. These losses assume the event occurs. They are not annual estimates, quotes or forecasts.','notice'));
    const stats=node('div',null,'stats');
    for(const [label,v] of [['Mean retained loss',x.mean_retained],['95th percentile',x.p95],['Median',x.p50],['Mean of worst 5%',x.worst_5pct_mean]]){
      const stat=node('div',null,'stat');stat.append(node('small',label),node('b',money(v)));stats.append(stat);
    }
    box.append(stats,chart(x,money));
    const losses=node('div',null,'box'),wrap=node('div',null,'table'),table=node('table');
    losses.append(node('h2','Average loss by site'),node('p','Mean gross loss '+money(x.mean_gross)+' · Mean property recovery '+money(x.mean_recovery)));
    const headings=node('tr');
    for(const h of ['Site','Property','Interruption','Recovery','Retained'])headings.append(node('th',h));
    table.append(headings);
    for(const site of x.sites){
      const tr=node('tr');tr.append(node('td',r.asset_names[site.asset_id]));
      for(const v of [site.mean_property,site.interruption,site.mean_recovery,site.mean_retained])tr.append(node('td',money(v)));
      table.append(tr);
    }
    wrap.append(table);losses.append(wrap);box.append(losses);
    const assumptions=node('div',null,'box');
    assumptions.append(node('h2','Evidence & assumptions'),node('p',p.basis),
      node('p','Valuation date '+p.as_of+' · '+(p.dependence==='common'?'Common percentile':'Independent draws')+' · Triangular damage and fixed interruption'),
      node('p','P90 '+money(x.p90)+' · P99 '+money(x.p99)+' · Standard error of the mean '+money(x.mean_standard_error)),
      node('p','Standard error measures sampling noise. It excludes errors in the input assumptions.'),
      node('p',x.model_version+' · Seed '+p.seed,'small'));
    const detail=node('details');detail.append(node('summary','View original site inputs'));
    for(const site of p.sites){
      detail.append(node('p',r.asset_names[site.asset_id]+' · '+terms.map(([k,label])=>label+' '+site[k]).join(' • ')));
    }
    assumptions.append(detail);box.append(assumptions);
    $('export').disabled=false;$('report-actions').hidden=false;
  }
  $('export').onclick=()=>download('meteorium-run-'+receipt.revision+'.json',JSON.stringify(receipt,null,2),'application/json');
  $('restore').onclick=()=>{
    if(saving || (dirty&&!confirm('Replace unsaved inputs with this run?')))return;
    populate(receipt.plan);markDirty();location.hash='plan';
  };
  $('print').onclick=()=>window.print();
  $('copy').onclick=async()=>{
    const r=receipt.result;
    try{
      await navigator.clipboard.writeText('Explain this uncalibrated, conditional Monte Carlo scenario. No frequency estimated. '+receipt.plan.currency+
        ' mean retained loss '+r.mean_retained.toFixed(2)+', P95 '+r.p95.toFixed(2)+', worst 5% mean '+r.worst_5pct_mean.toFixed(2)+'.');
      status('copy-status','Copied totals only. Review them before sharing with a provider.');
    }catch(_){status('copy-status','Clipboard access blocked. Use Download JSON for a private copy.',true);}
  };
  const info={
    free:['OpenRouter Free · automatic','OpenRouter selects an available free model for each request. The provider can vary. Use public information only.'],
    router:['GPT-OSS 120B · pinned','Only this free model can answer. If the endpoint is unavailable, select OpenRouter Free or connect your own model.'],
    local:['Local deployment','Uses the model configured by your operator on the gateway host.'],
    fireworks:['Fireworks · deployed model','Use a deployed chat model ID, including #accounts/…/deployments/… for a LoRA adapter. The key needs model-read and inference access.','accounts/team/models/model#accounts/team/deployments/id'],
    openai:['OpenAI · existing fine-tune','Use a supported existing chat fine-tune and a direct OpenAI key. Access ends when its base model is retired.','ft:base-model:organization:suffix:id']
  };
  function providerChanged(){
    const p=$('provider').value,external=p==='fireworks'||p==='openai';
    const same=agent?.provider===p;
    $('model-field').hidden=$('key-field').hidden=!external;
    $('model').required=external;
    $('model').value=external&&same?agent.model:'';
    $('model').placeholder=info[p]?.[2]||'';
    $('key').value='';$('key').required=external&&!same;
    $('key').placeholder=same?'Leave blank to reuse this model’s key':'Enter a restricted API key';
    $('provider-info').textContent=info[p]?.[1]||'No eligible connection available.';
    $('disclosure').textContent=!p?'':(external?'Saving checks model access with the provider. Your key is encrypted in storage. Provider charges may apply. ':'')+
      'Your instructions and chat messages go to the selected model. Company records and run results stay separate. Keep secrets out of instructions.';
    $('save-agent').textContent=external?'Verify & save':'Save agent';
  }
  function showAgent(a){
    agent=a;
    const allowed=[...$('provider').options].some(o=>o.value===agent?.provider);
    $('agent-state').textContent=a?(allowed?'Saved':'Unavailable'):'No agent';
    $('agent-label').value=a?.label||'';
    $('instructions').value=a?.instructions||'';
    if(allowed)$('provider').value=a.provider;
    else if(a)$('provider').value='';
    $('chat-agent').hidden=!allowed;
    $('delete-agent').hidden=!agent;
    $('save-agent').disabled=!$('provider').length;
    providerChanged();agentDirty=false;
  }
  function agentInfo(cfg){
    $('personal-claude').hidden=cfg.local_only;
    $('provider').replaceChildren();
    for(const p of cfg.providers)if(info[p])$('provider').add(new Option(info[p][0],p));
    showAgent(cfg.agent);
  }
  $('provider').onchange=providerChanged;
  $('agent-form').oninput=()=>{agentDirty=true;$('chat-agent').hidden=true;status('agent-status');};
  $('agent-form').onsubmit=async e=>{
    e.preventDefault();
    const provider=$('provider').value;
    if(!provider)return;
    const external=['openai','fireworks'].includes(provider);
    const body={label:$('agent-label').value.trim(),instructions:$('instructions').value.trim(),provider,
      version:agent?.version||'',model:external?$('model').value.trim():'',key:external?$('key').value.trim():''};
    $('key').value='';$('agent-form').inert=true;status('agent-status','Checking configuration…');
    try{
      showAgent(await api('/me/agent','PUT',body));
      status('agent-status','Agent saved. Send a message in Meto AI to check inference.');
    }catch(err){status('agent-status',err.message,true);}
    finally{$('agent-form').inert=false;}
  };
  $('delete-agent').onclick=async()=>{
    if(!agent||!confirm('Remove the saved agent and its personal key from this account?'))return;
    $('agent-form').inert=true;
    try{
      await api('/me/agent/'+agent.version,'DELETE');
      showAgent(null);status('agent-status','Agent removed. Revoke unused keys at the provider.');
    }catch(err){status('agent-status',err.message,true);}
    finally{$('agent-form').inert=false;}
  };
  async function route(){
    if(!ready)return;
    const id=++reportRequest;
    const hash=location.hash.slice(1);
    const run=/^run\/([1-9]\d*)$/.exec(hash);
    const tab=run?'report':['agent','profile','history','plan'].includes(hash)?hash:'plan';
    for(const p of document.querySelectorAll('main>section'))p.hidden=p.id!==tab;
    for(const a of document.querySelectorAll('nav a')){
      if(a.hash==='#'+(run?'history':tab))a.setAttribute('aria-current','page');
      else a.removeAttribute('aria-current');
    }
    window.scrollTo(0,0);
    if(tab==='history')historyList();
    if(run){
      $('report-actions').hidden=true;$('export').disabled=true;
      status('copy-status');$('receipt').textContent='Opening saved run…';
      try{
        const data=receipt?.revision===+run[1]?receipt:await api(root+'/runs/'+run[1]);
        if(id!==reportRequest)return;
        receipt=data;report(data);
      }catch(err){if(id===reportRequest)$('receipt').textContent=err.message;}
    }
  }
  addEventListener('hashchange',route);
  async function boot(){
    try{
      user=await api('/me');showProfile();
      const [portfolio,settings]=await Promise.allSettled([Promise.all([api('/assets'),api(root)]),api('/me/agent')]);
      if(portfolio.status==='fulfilled'){
        [assets,state]=portfolio.value;
        populate(state.plan);
      }else{
        status('load',portfolio.reason.message,true);$('retry').hidden=false;
      }
      if(settings.status==='fulfilled')agentInfo(settings.value);
      else status('agent-status',settings.reason.message,true);
      checkGate();$('load').hidden=!!state;ready=true;route();
    }catch(err){status('load',err.message,true);$('retry').hidden=false;}
  }
  boot();
})();
