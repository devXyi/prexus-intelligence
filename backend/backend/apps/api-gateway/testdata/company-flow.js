// Runs only on the loopback test server. No passwords or tokens in diagnostics.
(async()=>{
  if(location.hostname!=='127.0.0.1')return;
  const frame=document.querySelector('iframe');
  const doc=()=>frame.contentDocument;
  const el=id=>doc()?.getElementById(id);
  const click=id=>el(id).click();
  const enter=(field,value)=>{
    if(typeof field==='string')field=el(field);
    field.value=value;
    field.dispatchEvent(new Event('input',{bubbles:true}));
    field.dispatchEvent(new Event('change',{bubbles:true}));
  };
  let stage='boot';
  async function wait(label,ok){
    stage=label;
    for(let i=0;i<190;i++){
      if(ok())return;
      await new Promise(resolve=>setTimeout(resolve,40));
    }
    throw Error('timed out');
  }
  function fits(){
    if(doc().documentElement.scrollWidth>doc().documentElement.clientWidth+1)throw Error('overflow');
  }
  try {
    await wait('portal',()=>el('auth-btn')&&doc().readyState==='complete');
    frame.src='/frontend/review.html?demo=1';
    frame.width='390';
    await wait('sample review',()=>el('sites')?.children.length===3&&doc().documentElement.clientWidth<=390);
    fits();
    el('sites').querySelector('input').click();
    enter('threshold','10');click('consent');click('run');
    await wait('sample disagreement',()=>el('queue')?.querySelector('.result .flag')?.textContent==='Models disagree');
    fits();
    frame.width='1250';
    frame.src='/frontend/landing.html';
    await wait('portal after demo',()=>el('auth-btn')&&doc().readyState==='complete');
    enter('inp-email','browser@example.test');enter('inp-pw','initial-long-password');click('auth-btn');
    await wait('login',()=>el('page-modules')?.classList.contains('active'));
    if(!doc().querySelector('a[href="meteorium.html?demo=0"]')||doc().querySelector('a[href*="demo=1"]'))throw Error('wrong session links');
    frame.src='/frontend/review.html?demo=1';
    await wait('signed-in review',()=>el('count')?.textContent.includes('No saved sites'));
    if(doc().location.search!=='?demo=0'||!el('sample').hidden||el('sites').children.length||frame.contentWindow.sampleReview)throw Error('sample leaked');
    click('mumbai');enter('threshold','10');click('consent');click('run');
    await wait('unavailable forecasts',()=>el('queue')?.textContent.includes('No verified forecast'));
    if(el('queue').querySelector('.flag')||!el('download').hidden)throw Error('unexpected fallback');
    frame.src='/frontend/meteorium.html?demo=1';
    await wait('empty register',()=>el('tb-assets')?.textContent==='0 assets');
    if(doc().location.search!=='?demo=0'||!el('demo-flag').hidden||frame.contentWindow.METEORIUM_DEMO!==false)throw Error('demo enabled after login');
    const canvas=doc().querySelector('#globe-container canvas'), rect=canvas.getBoundingClientRect();
    canvas.setPointerCapture=()=>{};
    for(const type of ['pointerdown','pointerup'])canvas.dispatchEvent(new PointerEvent(type,{pointerId:1,clientX:rect.x+rect.width/2,clientY:rect.y+rect.height/2}));
    await wait('map pick',()=>!el('drop-marker').hidden);click('drop-marker');
    enter('f-name','Factory North');enter('f-address','Local fixture');click('modal-submit');
    await wait('save asset',()=>el('tb-assets').textContent==='1 asset');
    click('menu-toggle');doc().querySelector('a[href="company.html#profile"]').click();
    await wait('profile',()=>el('profile')&&!el('profile').hidden);
    enter('full-name','Analyst');enter('org-name','Example Holdings');
    el('profile-form').querySelector('button').click();
    await wait('profile update',()=>el('company-name').textContent==='Example Holdings');
    doc().querySelector('a[href="#plan"]').click();
    await wait('plan',()=>!el('plan').hidden&&!el('plan-form').hidden);
    enter('scenario','Flood');enter('basis','Synthetic browser test');enter('as-of','2026-01-02');
    enter('currency','INR');enter('dependence','common');
    const inputs={replacement:1000,damage_min_pct:10,damage_mode_pct:10,damage_max_pct:10,
      margin_per_day:5,outage_days:2,deductible:10,property_limit:70};
    for(const [key,value] of Object.entries(inputs))enter(doc().querySelector('[data-term="'+key+'"]'),value);
    fits();click('run');
    await wait('run receipt',()=>el('receipt')?.querySelector('.stat b'));
    if(!el('receipt').querySelector('.stat b').textContent.includes('40.00'))throw Error('wrong retained loss');
    frame.width='390';fits();
    doc().querySelector('a[href="#history"]').click();
    await wait('history',()=>el('run-list').querySelector('.run-item'));
    const previous=doc();
    frame.contentWindow.location.reload();
    await wait('history reload',()=>doc()!==previous&&el('run-list')?.querySelector('.run-item'));
    el('run-list').querySelector('.run-item').click();
    await wait('mobile report',()=>el('receipt')?.textContent.includes('Factory North'));
    fits();
    click('restore');await wait('restore',()=>!el('plan').hidden);
    const site=doc().querySelector('#site-rows select').value;
    const header='asset_id,replacement,margin_per_day,outage_days,damage_min_pct,damage_mode_pct,damage_max_pct,deductible,property_limit';
    function csv(row){
      const transfer=new DataTransfer();
      transfer.items.add(new File([header+'\n'+site+','+row],'company.csv',{type:'text/csv'}));
      el('import').files=transfer.files;
      el('import').dispatchEvent(new Event('change'));
    }
    frame.contentWindow.confirm=()=>true;
    csv('2000,5,2,10,10,10,0,');
    await wait('missing CSV term',()=>el('import-status').textContent.includes('Property limit'));
    if(doc().querySelector('[data-term="replacement"]').value!=='1000')throw Error('partial import');
    csv('2000,5,2,10,10,10,0,0');
    await wait('CSV loaded',()=>el('import-status').textContent.includes('CSV loaded'));
    click('run');
    await wait('CSV receipt',()=>!el('report').hidden&&el('receipt').querySelector('.stat b')?.textContent.includes('210.00'));
    fits();doc().querySelector('a[href="#agent"]').click();
    await wait('agent config',()=>!el('agent').hidden);
    enter('agent-label','My analyst');enter('instructions','Explain loss drivers');click('save-agent');
    await wait('agent save',()=>!el('chat-agent').hidden);fits();
    click('chat-agent');
    await wait('agent selected',()=>el('model-picker')?.value==='agent'&&!el('ai-send').disabled);
    enter('ai-input','What is P95?');click('ai-send');
    await wait('agent reply',()=>el('ai-chat').textContent.includes('Browser test response'));
    const log=el('ai-chat');
    if(!log.querySelector('.ai-reply h4')||!log.querySelector('strong')||log.querySelector('img'))throw Error('unsafe formatting');
    enter('ai-input','Run the simulation of 1m draws');click('ai-send');
    await wait('simulation command',()=>el('mc-dialog').open);
    if(el('mc-budget').value!=='1000000'||el('mc-limit').value!==''||el('mc-consent').checked)throw Error('assumed inputs');
    fits();click('mc-example');click('mc-preview');
    await wait('simulation preview',()=>!el('mc-review').hidden);
    if(!el('mc-stats').textContent.includes('92 of 92')||el('mc-consent').checked)throw Error('bad preview');
    fits();click('mc-consent');click('mc-run');
    await wait('fixed simulation',()=>log.querySelector('.mc-result')?.textContent.includes('1,000,000 events in 1,000,000 draws'));
    if(el('mc-dialog').open||!log.querySelector('[data-save-mc]'))throw Error('missing replay');
    enter('ai-input','What is P95?');click('ai-send');
    await wait('chat after simulation',()=>log.querySelectorAll('.ai-reply h4').length===2);
    fits();
    if(el('tb-assets').textContent!=='1 asset')await wait('asset reload',()=>el('tb-assets').textContent==='1 asset');
    frame.src='/frontend/lab.html?draws=1000000';
    await wait('lab session',()=>el('lab')&&!el('lab').hidden);
    fits();
    const transfer=new DataTransfer();
    transfer.items.add(new File(['rain_amount,private-marker\n0,x\n10,x\n20,x\n20,x\n,x'],'fixture.csv',{type:'text/csv'}));
    el('files').files=transfer.files;
    el('files').dispatchEvent(new Event('change'));
    await wait('file preview',()=>!el('mapping').hidden);
    click('prepare');
    await wait('numeric preview',()=>el('population').textContent==='4 rows');
    if(el('budget').value!=='1000000'||el('stopping').value!=='fixed'||el('consent').checked)throw Error('lost count');
    enter('stopping','adaptive');
    fits();
    enter('a-unit','mm');enter('a-threshold','10');enter('budget','10000');
    click('consent');click('run');
    await wait('sample run',()=>el('probability').textContent==='50.0000%');
    if(el('prompt').textContent.includes('private-marker'))throw Error('identifier leak');
    fits();
    frame.width='1280';
    await wait('wide lab',()=>doc().documentElement.clientWidth>1000);
    fits();
    enter('a-threshold','12');
    if(!el('results').hidden)throw Error('stale lab receipt');
    stage='ok';
  }catch(e){stage+=' '+e.name+' '+e.message.slice(0,80);}
  await fetch('/done',{method:'POST',body:stage});
})();
