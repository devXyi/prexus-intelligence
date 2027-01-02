// Run with node --test frontend/tests/meteorium.test.cjs. No network or API keys.
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const html = read('meteorium.html');
// The page has one application script. Read that exact source block only.
// Fail loudly if its entry point moves or another inline block is added.
const marker = '<script>';
const start = html.indexOf(marker);
const end = html.indexOf('</script>', start);
assert.ok(start >= 0 && end > start && html.lastIndexOf(marker) === start);
const app = html.slice(start + marker.length, end);
const telemetry = read('modules/meteorium/telemetry.js');
const settle = () => new Promise(resolve => setImmediate(resolve));

function harness(demo = false) {
  const elements = {};
  const get = id => elements[id] ||= {id, style:{},dataset:{},appendChild(){},add(){},value:'',innerHTML:''};
  const context = {
    console, AbortSignal, Date, API_BASE:'https://gateway.invalid',
    METEORIUM_DEMO:demo, MetoTools:tools, localStorage:{getItem:()=>null},
    ASSETS:[], STATE:{assetsLoaded:true}, authH:()=>({}), qs:get,
    document:{readyState:'interactive',getElementById:get,createElement:get,addEventListener(){}},
    setInterval(){}, setTimeout(){}, clearTimeout(){}, Option:class {},
  };
  context.window = context;
  vm.createContext(context);
  return {context,get};
}

test('all inline and workspace scripts parse', () => {
  assert.ok(app);
  for (const code of [app, telemetry,read('modules/meteorium/controls.js'),read('modules/meteorium/guide.js'),
    read('modules/meteorium/appearance.js'),read('modules/meteorium/globe.js'),read('modules/meteorium/workspace.js'),read('modules/meteorium/demo-mode.js')]) {
    new vm.Script(code);
  }
});

test('demo mode never installs the live telemetry client', () => {
  const {context} = harness(true);
  vm.runInContext(telemetry,context);
  assert.equal(context.buildSignals, undefined);
});

test('consent, equator, partial coverage, failed refresh and removal',async () => {
  const {context:c,get} = harness();
  let requests = 0;
  c.ASSETS.push({name:'<b>Site</b>',lat:0,lon:0});
  c.fetch = async (url,opts) => {
    requests++;
    assert.equal(url,c.API_BASE+'/api/v1/observations');
    assert.deepEqual(JSON.parse(opts.body),{lat:0,lon:0});
    if (requests>1) throw new Error('offline');
    return {ok:true,status:200,json:async()=>({
      lat:0,lon:0, schema_version:'1.0', status:'partial',
      evidence:[{field:'firms',quality:'partial',data_class:'OBSERVED',provider:'NASA FIRMS',
                 expires_at:new Date(Date.now()+60000).toISOString(), normalized_sha256:'a'.repeat(64)},
                {field:'weather',quality:'error'},{field:'era5',quality:'not_configured'}],
      firms:{status:'partial',instruments:{a:'ok',b:'error'},count:0,fires:[]},
      weather:{status:'error',error:'<img onerror=bad>'},
      era5:{status:'not_configured',error:'CDS unavailable'}
    })};
  };
  vm.runInContext(telemetry,c);
  c.buildSignals(get('panel-signals'));
  assert.equal(requests,0);
  get('tm-asset').value='0';
  get('tm-lat').valueAsNumber=0;
  get('tm-lon').valueAsNumber=0;
  get('tm-form').onsubmit({preventDefault(){}});
  await settle();
  const cards = get('tm-cards');
  assert.equal(requests,1);
  assert.match(cards.innerHTML,/PARTIAL/);
  assert.match(cards.innerHTML,/NASA FIRMS · OBSERVED/);
  assert.match(cards.innerHTML,/Coverage incomplete/);
  assert.doesNotMatch(cards.innerHTML,/<img|<b>Site/);
  assert.match(cards.innerHTML,/Save JSON/);
  get('tm-refresh').onclick();
  await settle();
  assert.match(cards.innerHTML,/STALE/);
  assert.doesNotMatch(cards.innerHTML,/Save JSON/);
  cards.onclick({target:{closest:()=>({dataset:{remove:'0'},hasAttribute:k=>k==='data-remove'})}});
  get('tm-refresh').onclick();
  await settle();
  assert.equal(requests,2);
});

test('Signals shows a keyless forecast with real zero, missing intervals, attribution and run', async () => {
  const {context:c,get} = harness();
  c.fetch = async () => ({ok:true, json:async()=>({
    schema_version:'1.0', lat:0, lon:0, status:'partial',
    evidence:[{field:'firms',quality:'error'},{field:'era5',quality:'error'},
      {field:'weather',quality:'partial',data_class:'FORECAST',provider:'Open-Meteo / ECMWF',
       expires_at:new Date(Date.now()+60000).toISOString(),normalized_sha256:'a'.repeat(64)}],
    firms:{status:'error'},era5:{status:'error'},
    weather:{status:'partial',channel:'open_data',model_run:'2026-12-28T06:00:00Z',
      window_start:'2026-12-28T12:00:00Z',window_end:'2026-12-29T12:00:00Z',
      grid:{lat:0,lon:0},readings:[
        {variable:'precipitation_sum_24h',value:0,unit:'mm'},
        {variable:'temperature_2m_sample_peak_24h',value:23.5,unit:'degC'}]}
  })});
  vm.runInContext(telemetry,c);
  c.buildSignals(get('panel-signals'));
  get('tm-lat').valueAsNumber=0;
  get('tm-lon').valueAsNumber=0;
  get('tm-form').onsubmit({preventDefault(){}});
  await settle();
  const card = get('tm-cards').innerHTML;
  assert.match(card,/IFS run 2026-12-28 06:00 UTC/);
  assert.match(card,/2026-12-29 12:00 UTC/);
  assert.match(card,/Highest sample.*23.5 °C/);
  assert.match(card,/Total precipitation.*>0 mm/);
  assert.match(card,/Mean wind.*Unavailable/);
  assert.match(card,/Nearest grid point 0°, 0°/);
  assert.match(card,/CC BY 4.0/);
  assert.doesNotMatch(card,/daily high|7-day|>0 m\/s/);
});

test('chat sends the newest question without the local welcome or portfolio',()=>{
  const {context:c,get}=harness();
  let body;
  c.AI_MODEL='claude';
  c.ASSETS=[{name:'PRIVATE-ASSET',val:200,cr:.4}];
  c.CHAT={claude:[{r:'b',t:'Private welcome'}]};
  c.MODEL_CFG={claude:{endpoint:'/claude',label:'Claude',buildPayload:(messages,system)=>({messages,system})}};
  c.XMLHttpRequest=class {open(){} setRequestHeader(){} send(raw){body=JSON.parse(raw);}};
  const fn=(start,end)=>app.slice(app.indexOf(start),app.indexOf(end,app.indexOf(start)));
  vm.runInContext(fn('function textHTML','function pct') + fn('function buildCtx','function getWelcome') +
    fn('function renderChat','function sendAI') + fn('function sendAI',"qs('ai-send').addEventListener"),c);
  get('ai-input').value='What causes <heat>?';
  c.sendAI();
  assert.deepEqual(body.messages,[{role:'user',content:'What causes <heat>?'}]);
  assert.doesNotMatch(JSON.stringify(body),/PRIVATE-ASSET|Private welcome/);
  assert.doesNotMatch(get('ai-chat').innerHTML,/<heat>/);
});

test('a routed reply identifies the actual model and locks the conversation until complete',()=>{
  const {context:c,get}=harness();
  c.AI_MODEL='openai';
  c.CHAT={openai:[{r:'b',t:'Welcome'}]};
  c.MODEL_CFG={openai:{name:'GPT-OSS',label:'GPT-OSS',endpoint:'/openai',buildPayload:messages=>({messages}),parseResponse:d=>d.answer}};
  let request;
  c.XMLHttpRequest=class {open(){} setRequestHeader(){} send(){request=this;}};
  vm.runInContext(section('function textHTML','function pct')+section('function buildCtx','function getWelcome')+
    section('function renderChat',"qs('ai-send').addEventListener"),c);
  get('ai-input').value='Explain rain';
  c.sendAI();
  assert.equal(get('model-picker').disabled,true);
  request.status=200;
  request.responseText=JSON.stringify({model:'routed/test:free',answer:'Precipitation'});
  request.onload();
  assert.equal(get('model-picker').disabled,false);
  assert.match(get('ai-chat').innerHTML,/routed\/test:free/);
  assert.doesNotMatch(get('ai-chat').innerHTML,/GPT-OSS/);
});

test('new assets stay unassessed and fractional million amounts survive rendering',()=>{
  const c={};
  vm.runInNewContext(app.slice(app.indexOf('function markUnassessed'), app.indexOf('function rcl(')),c);
  const asset=c.markUnassessed({cr:0,pr:0,tr:0});
  assert.equal(c.rl(asset.cr),'UNASSESSED');
  assert.equal(c.pct(asset.cr),'—');
  assert.equal(c.markUnassessed({cr:0,pr:0.04,tr:0}).cr,0);
  assert.equal(c.pct(0),'0.0%');
  assert.equal(c.markUnassessed({cr:.5,pr:.5,tr:.5}).cr,null);
  assert.equal(c.usd(.25),'$250K');
  assert.equal(c.usd(10.6),'$10.6M');
});

function section(from, until) {
  const start=app.indexOf(from), end=app.indexOf(until,start);
  assert.ok(start>=0 && end>start);
  return app.slice(start,end);
}

test('a verified empty portfolio is distinct from invalid assets or missing alert scores', async()=>{
  const {context:c,get}=harness();
  c.document.dispatchEvent=()=>{};
  c.Event=class {};
  c.console={warn(){}};
  c.emptyState=msg=>msg;
  vm.runInContext(section('function textHTML','function tok')+
    section('function syncAssetPins','function checkAPI')+
    section('function buildAlerts','function buildSignals'),c);
  const panel=get('panel');
  let data=[];
  c.fetch=async()=>({ok:true,status:200,json:async()=>data});
  await new Promise(done=>c.loadAssets(done));
  c.buildPortfolio(panel);
  assert.equal(c.STATE.assetsLoaded,true);
  assert.match(panel.innerHTML,/No assets registered/);
  await new Promise(done=>c.loadAlerts(done));
  c.buildAlerts(panel);
  assert.match(panel.innerHTML,/No stored scores/);
  data=[{id:'01',name:'Site',lat:0,lon:0,cr:0,pr:0,tr:0}];
  await new Promise(done=>c.loadAssets(done));
  assert.equal(c.ASSETS[0].cr,null);
  assert.equal(c.ASSETS[0].val,null);
  assert.equal(c.ASSETS[0].lat,0);
  data={};
  await new Promise(done=>c.loadAssets(done));
  c.buildPortfolio(panel);
  assert.equal(c.STATE.assetsLoaded,false);
  assert.match(panel.innerHTML,/feed unavailable/);
  data=[{asset_id:'01',severity:'HIGH'}];
  await new Promise(done=>c.loadAlerts(done));
  c.buildAlerts(panel);
  assert.equal(c.STATE.alertsLoaded,false);
  assert.match(panel.innerHTML,/Coverage is unknown/);
});

test('an AI outage leaves a retryable error and no invented analysis',()=>{
  const {context:c,get}=harness();
  c.AI_MODEL='claude';
  c.CHAT={claude:[{r:'b',t:'Welcome'}]};
  c.MODEL_CFG={claude:{name:'Claude',label:'Claude',endpoint:'/claude',buildPayload:messages=>({messages})}};
  c.XMLHttpRequest=class {open(){} setRequestHeader(){} send(){ this.onerror(); }};
  vm.runInContext(section('function textHTML','function pct')+section('function buildCtx','function getWelcome')+
    section('function renderChat',"qs('ai-send').addEventListener"),c);
  get('ai-input').value='What is my exposure?';
  c.sendAI();
  const failure=c.CHAT.claude.at(-1);
  assert.equal(failure.failed,true);
  assert.match(failure.t,/^Claude could not respond\. Network error/);
  assert.doesNotMatch(failure.t,/[%$]|exposure|loss/i);
  assert.equal(get('ai-send').disabled,false);
  assert.equal(get('model-picker').disabled,false);
});

test('a freshly received response cannot renew expired evidence or enable its export',async()=>{
  const {context:c,get}=harness();
  c.fetch=async()=>({ok:true,status:200,json:async()=>({
    lat:0,lon:0,schema_version:'1.0',status:'partial',generated_at:new Date().toISOString(),
    evidence:[{field:'firms',quality:'live',expires_at:new Date(Date.now()-5000).toISOString(),normalized_sha256:'b'.repeat(64)},
      {field:'era5',quality:'not_configured'},{field:'weather',quality:'error'}],
    firms:{status:'live',count:0,instruments:{viirs:'ok'},fires:[]},
    era5:{status:'not_configured'},weather:{status:'error'}
  })});
  vm.runInContext(telemetry,c);
  c.buildSignals(get('panel-signals'));
  get('tm-lat').valueAsNumber=0;
  get('tm-lon').valueAsNumber=0;
  get('tm-form').onsubmit({preventDefault(){}});
  await settle();
  assert.match(get('tm-cards').innerHTML,/STALE/);
  assert.doesNotMatch(get('tm-cards').innerHTML,/Save JSON|>AVAILABLE</);
});

test('only explicit signed-out loopback previews can enable demo mode',()=>{
  for(const hostname of ['prexus.in','devxyi.github.io','localhost.evil.test','localhost','127.0.0.1','[::1]'])for(const review of [true,false])for(const login of [false,true])for(const search of ['','?demo=0','?demo=1','?demo=true']){
    const scripts=[],events={},redirects=[],documentElement={};
    let token=login?'session':null;
    const window={addEventListener:(k,f)=>events[k]=f};
    const location={hostname,search,replace:p=>redirects.push(p)};
    vm.runInNewContext(read('modules/meteorium/mode.js'),{window,location,URLSearchParams,
      history:{replaceState:(a,b,p)=>redirects.push(p)},localStorage:{getItem:k=>k==='prx_token'?token:'1'},
      document:{documentElement,addEventListener:(k,f)=>events[k]=f,getElementById:id=>id==='review'?review:id==='desk'&&!review,
        createElement:()=>({}),head:{appendChild:s=>scripts.push(s.src)}}});
    const demo=['localhost','127.0.0.1','[::1]'].includes(hostname)&&search==='?demo=1'&&!login;
    const prod=review?'review.html?demo=0':'meteorium.html?demo=0';
    assert.equal(window.METEORIUM_DEMO,demo);
    assert.deepEqual(scripts,demo?[...(review?[]:['modules/meteorium/demo-mode.js?v=7']),'modules/meteorium/review-sample.js?v=2']:[]);
    assert.deepEqual(redirects,!demo && search==='?demo=1'?[prod]:[]);
    if(demo){
      events.storage();assert.equal(redirects.length,0);
      token='signed-in';events.storage();events.pageshow();events.focus();events.visibilitychange();
      assert.equal(documentElement.hidden,true);assert.deepEqual(redirects,[prod]);
    }
  }
  assert.doesNotMatch(read('landing.html'),/meteorium[.]html[?]demo=1/);
  assert.doesNotMatch(html,/<script[^>]+(?:demo-mode|dashboard|signals|analysis|ai|predict)\.js/);
  assert.doesNotMatch(read('modules/meteorium/globe.js'),/RISK_ZONES|HEATWAVE_SOURCES|Math\.random/);
});

test('registration sends only persisted fields and waits for a confirmed ID',async()=>{
  const {context:c,get}=harness();
  const button=get('modal-submit');
  let save, body, confirmed=false;
  button.addEventListener=(_,fn)=>{ save=fn; };
  for (const [key,val] of Object.entries({name:'Public site',type:'Energy',country:'India',cc:'ind',lat:'0',lon:'0',val:'0.25'})) get('f-'+key).value=val;
  c.document.dispatchEvent=()=>{};
  c.Event=class {};
  c.MODEL_CFG={};
  get('add-modal').classList={add(){}};
  for (const name of ['updateSimTarget','renderQuickList','updateBadges','renderChat','hideWelcomeOverlay','resetModal','navigate']) c[name]=()=>{};
  c.fetch=async(url,opts)=>{
    assert.equal(url,c.API_BASE+'/assets');
    body=JSON.parse(opts.body);
    return {ok:true,status:201,json:async()=>confirmed?{...body,id:'A1',cr:0,pr:0,tr:0}:{}};
  };
  vm.runInContext(section('function measurement','function pct')+
    section('function syncAssetPins','function loadAssets')+
    section("qs('modal-submit').addEventListener",'/* ===='),
    c);
  const connected=c.fetch;
  c.fetch=async()=>({ok:false,status:403});
  save.call(button);
  await settle();
  assert.equal(c.ASSETS.length,0);
  assert.equal(get('f-name').value,'Public site');
  assert.equal(button.disabled,false);
  assert.match(get('modal-save-status').textContent,/write access/);
  c.fetch=connected;
  save.call(button);
  await settle();
  assert.deepEqual(body,{name:'Public site',type:'Energy',country:'India',cc:'IND',lat:0,lon:0,value_mm:.25});
  assert.equal(c.ASSETS.length,0);
  assert.match(get('modal-save-status').textContent,/Missing asset reference/);
  confirmed=true;
  save.call(button);
  await settle();
  assert.equal(c.ASSETS.length,1);
  assert.equal(c.ASSETS[0].cr,null);
  assert.equal(c.ASSETS[0].val,.25);
  assert.equal(get('modal-save-status').textContent,'');
});

test('an unavailable envelope does not authorize a download or a clear satellite scan',async()=>{
  const {context:c,get}=harness();
  c.fetch=async()=>({ok:true,status:200,json:async()=>({
    lat:0,lon:0,schema_version:'1.0',status:'unavailable',
    evidence:['firms','weather','era5'].map(field=>({field,quality:'error',data_class:'UNAVAILABLE'})),
    firms:{status:'error',error:'Satellite request rejected'},
    weather:{status:'error'},era5:{status:'error'}
  })});
  vm.runInContext(telemetry,c);
  c.buildSignals(get('panel-signals'));
  get('tm-lat').valueAsNumber=0;
  get('tm-lon').valueAsNumber=0;
  get('tm-form').onsubmit({preventDefault(){}});
  await settle();
  assert.match(get('tm-cards').innerHTML,/Satellite request rejected/);
  assert.doesNotMatch(get('tm-cards').innerHTML,/Save JSON|No detections|>AVAILABLE</);
});

test('failed portfolio refresh removes old pins and keeps independent detections',()=>{
  const c={window:{},URL};
  vm.runInNewContext(read('modules/meteorium/globe.js'),c);
  const globe=new c.window.MeteoGlobe(null,[{id:'A1'}]);
  const ids=new Set(['asset_A1','warn_A1','fire_1']);
  globe.viewer={entities:{removeById:id=>ids.delete(id)}};
  globe.scene={requestRender(){}};
  globe.replaceAssets([]);
  assert.deepEqual([...ids],['fire_1']);
  assert.equal(globe.assets.length,0);
});

test('2D fallback selects the closest site, wraps the date line and keeps valid layers separate',()=>{
  const c={window:{}};
  vm.runInNewContext(read('modules/meteorium/map2d.js'),c);
  const map=new c.window.MeteoriumSiteMap(null,()=>{});
  map.hits=[{x:428,y:315,label:'Lucknow'},{x:416,y:320,label:'Kanpur'}];
  assert.equal(map.nearest(428,315).label,'Lucknow');
  assert.equal(map.nearest(416,320).label,'Kanpur');
  assert.equal(map.nearest(450,316),undefined);
  map.hits.reverse();
  assert.equal(map.nearest(417,319).label,'Kanpur');
  assert.equal(map.nearest(425,316).label,'Lucknow');
  map.width=600; map.height=400; map.scale=10;
  map.flyToAsset({lat:0,lon:179});
  assert.deepEqual(Array.from(map.point({lat:2,lon:-179})),[320,180]);
  map.replaceAssets([{lat:0,lon:0},{lat:1,lon:null},{lat:91,lon:0}]);
  assert.equal(map.assets.length,1);
  map.replaceDetections([{lat:2,lon:4},{lat:2,lon:250}]);
  map.replaceAssets([]);
  assert.equal(map.detections.length,1);
  map.replaceDetections([]);
  assert.equal(map.detections.length,0);
  const land=JSON.parse(read('modules/meteorium/land-110m.json'));
  assert.equal(land.length,127);
  for(const poly of land) for(const ring of poly) {
    assert.deepEqual(ring[0],ring.at(-1));
    assert.ok(ring.every(([lon,lat])=>Math.abs(lat)<=90 && Math.abs(lon)<=180));
  }
});

test('2D map receives fresh thermal detections and drops them after a failed refresh',async()=>{
  const {context:c,get}=harness();
  let markers=[],online=true;
  c.STATE.globe={replaceDetections:data=>{markers=data;}};
  const dot={lat:0,lon:0,acquired:new Date().toISOString(),instrument:'VIIRS'};
  c.fetch=async()=>{
    if(!online) throw Error('offline');
    return {ok:true,status:200,json:async()=>({
      lat:0,lon:0,schema_version:'1.0',status:'partial',
      evidence:[{field:'firms',quality:'live',expires_at:new Date(Date.now()+60000).toISOString(),normalized_sha256:'b'.repeat(64)},
        {field:'era5',quality:'not_configured'},{field:'weather',quality:'error'}],
      firms:{status:'live',count:1,instruments:{viirs:'ok'},fires:[dot]},
      era5:{status:'not_configured'},weather:{status:'error'}
    })};
  };
  vm.runInContext(telemetry,c);
  c.buildSignals(get('panel-signals'));
  get('tm-lat').valueAsNumber=0;
  get('tm-lon').valueAsNumber=0;
  get('tm-form').onsubmit({preventDefault(){}});
  await settle();
  assert.equal(markers.length,1);
  assert.equal(markers[0],dot);
  online=false;
  get('tm-refresh').onclick();
  await settle();
  assert.equal(markers.length,0);
  assert.match(get('tm-cards').innerHTML,/STALE/);
});

test('small model picker defaults to OpenRouter, hides shared Claude and requires personal opt-in',async()=>{
  assert.doesNotMatch(html,/model-tab|MODEL SELECTOR TABS/);
  for(const [config,expected] of [
    [{free_router:true,openai:true,gemini:true},['free','openai','gemini','helium']],
    [{free_router:true,local_only:true,openai:true},['openai']],
    [{openai:true,gemini:true,claude:true},['openai','gemini','helium']],
    [{openai:true,claude_storage:true,claude:true},['openai','claude']],
    [{claude_storage:true,claude:true},['','claude']],
    [{claude_storage:true,claude:false},[]]
  ]){
    const options=[],elements={}, chosen=[];
    const get=id=>elements[id] ||= {id,appendChild(){}};
    elements['model-picker']={replaceChildren(){options.length=0;},add(o){options.push(o.value);},
      get length(){return options.length;},get value(){return options[0];}};
    const ctx={window:{},document:{getElementById:get,createElement:()=>({setAttribute(){}}),querySelectorAll:()=>[],addEventListener(){}},
      matchMedia:()=>({addEventListener(){}}),location:{search:''},URLSearchParams,AbortSignal,
      tok:()=>true,API_BASE:'https://test.invalid',authH:()=>({}),chooseModel:m=>chosen.push(m),
      Option:function(label,value){this.value=value;},
      fetch:async()=>({status:200,ok:true,json:async()=>config})};
    vm.runInNewContext(read('modules/meteorium/workspace.js'),ctx);
    await settle();
    assert.deepEqual(options,expected);
    assert.deepEqual(chosen,expected[0]?[expected[0]]:[]);
    assert.equal(get('ai-send').disabled,!expected[0]);
    assert.equal(get('manage-key').hidden,config.claude_storage!==true);
  }
});
require('./map-flow.cjs');

const tools=require('../modules/meteorium/meto-tools.js').MetoTools;
test('Monte Carlo commands retain explicit supported counts and leave uncertain choices open',()=>{
  for(const query of ['Run the simulation of 1m draws','run 1M draws','Please run a 1,000,000-draw simulation',
    'simulate 10 lakh draws','Can you run one million trials?', '/simulate 1000000','Run 10,00,000 simulations']){
    assert.equal(tools.intent(query)?.draws,1000000,query);
  }
  assert.equal(tools.intent('simulate 100k draws').draws,100000);
  assert.equal(tools.intent('run 10,000 trials').draws,10000);
  for(const text of ['Run a simulation','run Monte Carlo with 1.2m draws','run 50000 trials','run 1m draws or 100k draws'])
    assert.equal(tools.intent(text).draws,null,text);
  for(const text of ['What is 1m draws?','How do I run a simulation?','Do not run 1m draws','Explain Monte Carlo','run a report'])
    assert.equal(tools.intent(text),null,text);
});
test('chat command stays local and the next model call excludes all tool data',()=>{
  const {context:c,get}=harness();
  const sent=[],opened=[];
  c.MetoTools=tools;c.MetoRun={open:(n,t)=>opened.push([n,t]),summary:()=>''};
  c.AI_MODEL='helium';
  c.CHAT={helium:[{r:'b',t:'Welcome'}]};
  c.MODEL_CFG={helium:{endpoint:'/gemini',label:'Helium',buildPayload:messages=>messages}};
  c.XMLHttpRequest=class {open(){} setRequestHeader(){} send(raw){sent.push(JSON.parse(raw));}};
  vm.runInContext(section('function textHTML','function pct')+section('function buildCtx','function getWelcome')+
    section('function renderChat',"qs('ai-send').addEventListener"),c);
  const cmd='Run the simulation of 1m draws';
  c.MetoTools=null;get('ai-input').value=cmd;c.sendAI();
  assert.equal(opened.length,0);assert.equal(sent.length,0);
  c.MetoTools=tools;
  get('ai-input').value=cmd;c.sendAI();
  assert.deepEqual(opened,[[1000000,cmd]]);assert.equal(sent.length,0);
  c.CHAT.helium.push({r:'u',t:cmd,local:true},{r:'b',t:'private',local:true,receipt:{private:'internal'}});
  get('ai-input').value='Explain sampling';c.sendAI();
  assert.deepEqual(sent,[[{role:'user',content:'Explain sampling'}]]);
  c.METEORIUM_DEMO=true;get('ai-send').disabled=false;get('ai-input').value=cmd;c.sendAI();
  assert.equal(opened.length,1);assert.equal(sent.length,1);
});
test('chat formatting only emits safe local text markup',()=>{
  const reply=tools.format('### Core fields\n**Time**\n1. Zero\n2. Next\n- *note*\n\n<img src=x onerror=alert(1)>\n[bad](javascript:alert(1))');
  assert.match(reply,/<h4>Core fields<\/h4>/);assert.match(reply,/<strong>Time<\/strong>/);
  assert.match(reply,/<ol start="1"><li>Zero<\/li><li>Next<\/li><\/ol>/);
  assert.match(reply,/<li><em>note<\/em><\/li>/);
  assert.doesNotMatch(reply,/<img|<a |<script|<button|<iframe|###|\*\*/);
});
test('only matching daily UTC series can supply POWER records, zero is preserved',()=>{
  const q={dataset:'power',lat:0,lon:0,start:'2024-02-28',end:'2024-03-01'};
  const d={dataset:'power',requested:q,schema_version:'1.0',data_class:'REANALYSIS',snapshot_sha256:'a'.repeat(64),
    units:{PRECTOTCORR:'mm/day'},cadence_hours:24,rows:[{date:q.start,PRECTOTCORR:0},{date:'2024-02-29',PRECTOTCORR:null},{date:q.end,PRECTOTCORR:30}]};
  assert.deepEqual(tools.series(d,q,'PRECTOTCORR').map(r=>r.PRECTOTCORR),[0,null,30]);
  for(const changes of [{rows:d.rows.slice(1)},{units:{PRECTOTCORR:'mm'}},{data_class:'FORECAST'},
    {requested:{...q,lat:1}},{rows:[d.rows[0],d.rows[0],d.rows[2]]},{rows:[d.rows[0],d.rows[1],{date:q.end,PRECTOTCORR:-999}]}])
    assert.throws(()=>tools.series({...d,...changes},q,'PRECTOTCORR'));
});
test('fixed runs reject a truncated run, mismatched data or inconsistent count',()=>{
  const hash='a'.repeat(64),q={version:'joint-empirical-v1',manifest_sha256:hash,seed:82,stopping:'fixed',budget:1000000,rows:100};
  const r={data_class:'MODELLED',schema_version:'1.0',simulation_id:hash,status:'CONVERGED',calibrated:false,probability:.5,
    sampling:{draws:1e6,budget:1e6,event_count:500000,stopping:'fixed',mc_ci_95:[.49,.51],trace:[{draws:1e6,hits:500000,probability:.5}]},
    provenance:{rows:100,model:q.version,input_snapshot_id:hash,client_manifest_sha256:hash,random_seed:82},
    primary_quantiles:{p05:1,p50:2,p95:3}};
  assert.equal(tools.checkFixed(q,r),r);
  for(const changes of [{draws:5e5},{stopping:'adaptive'},{event_count:501000},{trace:[]},{mc_ci_95:[.61,.7]}])
    assert.throws(()=>tools.checkFixed(q,{...r,sampling:{...r.sampling,...changes}}));
  for(const changes of [{seed:42},{rows:5},{manifest_sha256:'b'.repeat(64)}])
    assert.throws(()=>tools.checkFixed({...q,...changes},r));
});


test('complete public history command reuses every Tokyo input, including duplicate count',()=>{
  const text='Run 1 million Monte Carlo draws using NASA POWER historical precipitation at latitude 35.6762 and longitude 139.6503, from 2023-12-20 to 2024-12-19. Use one daily record per trial, rainfall greater than 50 mm, and exactly 1,000,000 draws. Exclude all subsequent data.';
  const p=tools.parameters(text,'2026-12-31');
  assert.equal(p.complete,true,JSON.stringify(p));
  assert.deepEqual(p.values,{lat:35.6762,lon:139.6503,from:'2023-12-20',to:'2024-12-19',source:'power',metric:'PRECTOTCORR',comparison:'gt',limit:50,unit:'mm',periods:1,budget:1000000,reducer:'mean'});
});
test('partial command retains supplied fields, including zero coordinates and threshold',()=>{
  const p=tools.parameters('Run 100k draws using NASA POWER rainfall lat 0 lon -120.5 below 0 mm','2026-12-31');
  assert.equal(p.complete,false);assert.equal(p.values.lat,0);assert.equal(p.values.lon,-120.5);
  assert.equal(p.values.limit,0);assert.equal(p.values.comparison,'lt');assert.ok(p.missing.includes('from'));
});
test('automatic commands fail closed on conflicting counts, coordinates, unsupported events and units',()=>{
  const base='Run 1m draws using NASA POWER rainfall lat 35.6762 lon 139.6503 from 2023-12-20 to 2024-12-19 one daily record per trial above 50 mm';
  assert.equal(tools.parameters(base,'2026-12-31').complete,true);
  for(const suffix of [' or 100k draws',' lat 0',' or below 2 mm',' and predict thunderstorms',' and forecast flooding',' but do not run',' except weekends',' threshold 30 mm',' in inches',' with private data']){
    assert.equal(tools.parameters(base+suffix,'2026-12-31').complete,false,suffix);
  }
  for(const text of [base.replace('50 mm','50 m/s'),base.replace('35.6762','91'),base.replace('2024-12-19','2024-02-30'),base.replace('2023-12-20','2022-12-20'),base.replace('above','at least'),base.replace('NASA POWER','ERA5'),base.replace('one daily record','three daily records')]){
    assert.equal(tools.parameters(text,'2026-12-31').complete,false,text);
  }
  assert.equal(tools.parameters('Do not run 1m draws'),null);
});


function metoActionHarness({failSeries=false}={}){
  const elements={},calls=[],accepted=[];
  const get=id=>elements[id]??=( {
    value:'',hidden:false,disabled:false,checked:false,open:false,
    get valueAsNumber(){return this.value===''?NaN:Number(this.value);},
    replaceChildren(){},add(){},addEventListener(){},querySelector(){return {disabled:false};},
    scrollIntoView(){},focus(){},reset(){},reportValidity(){return true;},
    showModal(){this.open=true;},close(){this.open=false;}
  });
  let session='test-session';
  const controller=class{
    constructor(){this.signal={aborted:false,addEventListener(){},removeEventListener(){}};}
    abort(){this.signal.aborted=true;}
  };
  const ctx={
    tok:()=>session,qs:get,API_BASE:'https://gateway.invalid',authH:()=>({}),
    METEORIUM_DEMO:false,STATE:{assetsLoaded:true},ASSETS:[],
    document:{getElementById:get,addEventListener(){}},addEventListener(){},Option:class {},
    Date,AbortController:controller,AbortSignal:{any(){},timeout(){}},
    File:class {},Worker:class{
      terminate(){}
      postMessage(){Promise.resolve().then(()=>this.onmessage({data:{result:{
        points:[[1,null,1],[2,null,1]],manifest_sha256:'a'.repeat(64),
        manifest:{stats:{accepted:2,read:2},min:1,max:2,metadata:{x:{key:'PRECTOTCORR'}}}
      }}}));}
    },
    crypto:{getRandomValues:a=>{a[0]=123;return a;}},
    CHAT:{test:[]},AI_MODEL:'test',getWelcome:()=> 'welcome',renderChat(){},handleExpired(){},
    MetoTools:{...tools,checkFixed(q,result){accepted.push([q,result]);}},
    fetch:async(url,options)=>{
      const q=JSON.parse(options.body);calls.push([url.split('/').at(-1),q]);
      if(url.endsWith('/series')){
        if(failSeries)return {ok:false,status:424};
        return {ok:true,json:async()=>({
          dataset:'power',schema_version:'1.0',data_class:'REANALYSIS',snapshot_sha256:'b'.repeat(64),
          cadence_hours:24,requested:q,units:{PRECTOTCORR:'mm/day'},
          rows:[{date:q.start,PRECTOTCORR:1},{date:q.end,PRECTOTCORR:2}]
        })};
      }
      return {ok:true,json:async()=>({simulation_id:'test'})};
    }
  };
  ctx.window=ctx;vm.createContext(ctx);vm.runInContext(read('modules/meteorium/meto-run.js'),ctx);
  return {ctx,calls,accepted,get,changeSession:()=>{session='new-session';}};
}
const directCommand='Run 1m draws using NASA POWER daily rainfall lat 0 lon -120 from 2024-12-18 to 2024-12-19 one daily record per trial above 50 mm';
test('complete chat command fetches history then runs once without a preview click',async()=>{
  const h=metoActionHarness();
  h.ctx.MetoRun.open(1000000,directCommand);await settle();
  assert.deepEqual(h.calls.map(([name])=>name),['series','runs']);
  assert.deepEqual(h.calls[0][1],{dataset:'power',lat:0,lon:-120,start:'2024-12-18',end:'2024-12-19'});
  assert.equal(h.calls[1][1].budget,1000000);assert.equal(h.calls[1][1].stopping,'fixed');
  assert.equal(h.calls[1][1].primary.threshold,50);assert.equal(h.accepted.length,1);
  assert.equal(h.get('mc-dialog').open,false);assert.equal(h.ctx.CHAT.test.at(-1).receipt.result.simulation_id,'test');
});
test('partial prompt preserves fields without network calls; provider errors do not run simulations',async()=>{
  const h=metoActionHarness();
  h.ctx.MetoRun.open(1000000,'Run 1m draws using NASA POWER rainfall latitude 0 longitude -120');await settle();
  assert.equal(h.get('mc-lat').value,0);assert.equal(h.get('mc-lon').value,-120);
  assert.equal(h.get('mc-from').value,'');assert.equal(h.calls.length,0);assert.equal(h.get('mc-dialog').open,true);
  const failed=metoActionHarness({failSeries:true});
  failed.ctx.MetoRun.open(1000000,directCommand);await settle();
  assert.deepEqual(failed.calls.map(([name])=>name),['series']);assert.equal(failed.accepted.length,0);
  assert.match(failed.get('mc-status').textContent,/No verified history/);
});

test('category onboarding opens only after an authenticated empty profile, never during loading or outage',async()=>{
  for(const state of ['saved','empty','offline','old-api','invalid-category']){
    let release,shown=0,events=[];
    const nodes=new Map();
    const node=()=>({hidden:false,open:false,children:[],textContent:'',disabled:false,
      setAttribute(){},append(...els){this.children.push(...els);},
      replaceChildren(){this.children=[];},showModal(){shown++;this.open=true;},
      close(){this.open=false;},querySelector(){return node();}});
    const get=id=>{if(!nodes.has(id))nodes.set(id,node());return nodes.get(id);};
    const memory=new Map([['prx_token','session']]);
    let dialog,warning;
    const document={getElementById:get,createElement:()=>node(),body:{append(n){
      if(n.id==='work-profile'){dialog=n;nodes.set(n.id,n);}
      if(n.id==='work-profile-warning'){warning=n;nodes.set(n.id,n);}
    }},dispatchEvent:e=>events.push(e)};
    const ctx={document,window:{},localStorage:{getItem:k=>memory.get(k),setItem:(k,v)=>memory.set(k,v)},
      location:{replace(){throw Error('unexpected redirect');}},AbortSignal,CustomEvent:class{constructor(type,o){this.type=type;this.detail=o.detail;}},
      fetch:()=>new Promise((resolve,reject)=>{release=()=>state==='offline'?reject(Error('offline')):resolve({ok:true,status:200,json:async()=>({id:'user',...(state==='old-api'?{}:{work_category:state==='saved'?'finance':state==='empty'?'':'unknown'})})});})};
    vm.runInNewContext(read('modules/meteorium/category.js'),ctx);
    assert.equal(shown,0,'must not flash welcome during profile load');
    release();await settle();await settle();
    assert.equal(shown,state==='empty'?1:0,state);
    assert.equal(dialog.open,state==='empty',state);
    assert.equal(warning.hidden,['saved','empty'].includes(state),state);
    if(state==='saved'){
      assert.equal(ctx.window.MeteoriumCategory,'finance');
      assert.equal(events[0].detail.first,false);
      get('work-change').onclick();
      assert.equal(get('work-welcome').hidden,true);
      assert.equal(get('work-title').textContent,'Your work category');
    }
  }
});
