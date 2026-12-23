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
    localStorage:{getItem:k=>demo && k==='prx_demo'?'1':null},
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
  for (const code of [app, telemetry,read('modules/meteorium/globe.js'),read('modules/meteorium/workspace.js'),read('modules/meteorium/demo-mode.js')]) {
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
    assert.equal(url,c.API_BASE+'/telemetry');
    assert.deepEqual(JSON.parse(opts.body),{lat:0,lon:0});
    if (requests>1) throw new Error('offline');
    return {ok:true,status:200,json:async()=>({
      lat:0,lon:0,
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

test('new assets stay unassessed and fractional million amounts survive rendering',()=>{
  const c={};
  vm.runInNewContext(app.slice(app.indexOf('function markUnassessed'), app.indexOf('function rcl(')),c);
  const asset=c.markUnassessed({cr:0,pr:0,tr:0});
  assert.equal(c.rl(asset.cr),'UNASSESSED');
  assert.equal(c.pct(asset.cr),'—');
  assert.equal(c.markUnassessed({cr:0,pr:0.04,tr:0}).cr,0);
  assert.equal(c.pct(0),'0.0%');
  assert.equal(c.usd(.25),'$250K');
  assert.equal(c.usd(10.6),'$10.6M');
});
