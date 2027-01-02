const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');
const root = path.join(__dirname,'..');
const read = name => fs.readFileSync(path.join(root,name),'utf8');
const {MeteoriumReview: core} = require('../modules/meteorium/review-core.js');
const {MeteoriumTransfer: transfer} = require('../modules/meteorium/handoff.js');

async function synthetic(){
  const window={METEORIUM_DEMO:true,MeteoriumReview:core};
  vm.runInNewContext(read('modules/meteorium/review-sample.js'),{window,localStorage:{getItem:()=>null}});
  const q={lat:26.85,lon:80.95,metric:'precipitation',threshold:20};
  const report=structuredClone(await window.sampleReview.request(q));
  report.type='FORECAST_SCREEN';
  for(const s of report.sources)Object.assign(s,{label:'Test',licence:'Synthetic',source:'Test',run_url:'Test'});
  return {site:{name:'Point A',lat:q.lat,lon:q.lon,inr:183746,asset_id:'PRIVATE-ID'},q,report};
}

test('Episteme export uses only public fields and keeps explicit gaps',async()=>{
  const item=await synthetic(),missing={q:{...item.q,lon:79},name:'Other',error:'private text'};
  const data=transfer(core,[item,missing]);
  const raw=JSON.stringify(data);
  assert.doesNotMatch(raw,/183746|PRIVATE-ID|private text|inr|asset_id/);
  assert.equal(data.sites[1].error,'Forecast unavailable.');
  assert.equal(data.sites[0].name,'Point A');
  assert.deepEqual(await core.read(await core.seal(data),false),data);
});

test('reject demo, expired, duplicate, mixed, orphaned and unrecognized records',async()=>{
  const item=await synthetic();
  assert.throws(()=>transfer(core,[item],Date.parse(item.report.expires_at)));
  assert.throws(()=>transfer(core,[item,item]));
  assert.throws(()=>transfer(core,[{name:'A',q:item.q}]));
  assert.throws(()=>transfer(core,[item,{name:'B',q:{...item.q,lon:77,threshold:5}}]));
  assert.throws(()=>transfer(core,[{...item,report:{...item.report,type:'SAMPLE_SCREEN'}}]));
  item.report.sources[0].private_field=true;
  assert.throws(()=>transfer(core,[item]));
});

test('the standalone app starts in production and supplies both icon sizes',()=>{
  const manifest=JSON.parse(read('meteorium.webmanifest'));
  assert.equal(manifest.name,'Meteorium');
  assert.equal(manifest.display,'standalone');
  assert.equal(manifest.start_url,'./meteorium.html?demo=0');
  for(const icon of manifest.icons){
    const data=fs.readFileSync(path.join(root,icon.src));
    assert.equal(data.readUInt32BE(16)+'x'+data.readUInt32BE(20),icon.sizes);
  }
  for(const name of ['landing','review','company','lab','meteorium']){
    const page=read(name+'.html');
    assert.match(page,/rel="manifest" href="meteorium.webmanifest"/);
    assert.match(page,/modules\/meteorium\/install.js/);
  }
});

test('offline handling never intercepts account API requests or serves stale forecasts',async()=>{
  let handler,answer;
  const self={location:{origin:'https://example.test'},registration:{scope:'https://example.test/frontend/'},
    addEventListener:(type,f)=>{if(type==='fetch')handler=f;}};
  vm.runInNewContext(read('meteorium-worker.js'),{self,URL,Response,Set,fetch:async()=>{throw Error('offline')}});
  const check=(url,mode='navigate',method='GET')=>{
    answer=null;
    handler({request:{url,mode,method},respondWith:r=>answer=r});
    return answer;
  };
  assert.equal(check('https://prexus-intelligence.onrender.com/me'),null);
  assert.equal(check('https://example.test/frontend/meteorium.html','cors','POST'),null);
  assert.equal(check('https://example.test/frontend/pricing.html'),null);
  const offline=await check('https://example.test/frontend/meteorium.html?demo=0');
  assert.equal(offline.status,503);
  assert.equal(offline.headers.get('Cache-Control'),'no-store');
  assert.match(await offline.text(),/Retry Continuum/);
});
