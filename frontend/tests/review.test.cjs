const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=n=>fs.readFileSync(path.join(__dirname,'../modules/meteorium',n),'utf8');
const core=require('../modules/meteorium/review-core.js').MeteoriumReview;
const q={lat:0,lon:0,threshold:10,metric:'precipitation'};
function sample(demo=true,token=null){
  const window={METEORIUM_DEMO:demo,MeteoriumReview:core};
  vm.runInNewContext(read('review-sample.js'),{window,localStorage:{getItem:()=>token}});
  return window.sampleReview;
}
test('sample source refuses any signed-in session',()=>{
  new vm.Script(read('review.js'));
  assert.equal(sample(false),undefined);assert.equal(sample(true,'auth'),undefined);
  assert.equal(sample(false,'auth'),undefined);assert.ok(sample());
});
test('exact threshold, zero and missing values',()=>{
  assert.equal(core.classify([0,0],0),'both_cross');
  assert.equal(core.classify([0,10],10),'disagree');
  assert.equal(core.classify([0,null],10),'incomplete');
  assert.equal(core.classify([null,null],10),'missing');
  assert.equal(core.classify([10,null],10),'single_crossing');
  assert.throws(()=>core.rule({...q,lat:null}));
  assert.throws(()=>core.rule({...q,threshold:0}));
});
test('site, mode, forecast time, expiry and category must all match',async()=>{
  const report=await sample().request(q);
  assert.equal(core.rank(core.validate(report,q,true)),1);
  assert.throws(()=>core.validate(report,q,false));
  assert.throws(()=>core.validate(report,{...q,lat:1},true));
  assert.throws(()=>core.validate(report,q,true,Date.parse(report.expires_at)));
  const live=structuredClone(report);live.type='FORECAST_SCREEN';
  assert.ok(core.validate(live,q,false));
  const invalid=structuredClone(report);invalid.windows[0].status='both_cross';
  assert.throws(()=>core.validate(invalid,q,true));
  invalid.windows[0].status='below';invalid.windows.reverse();
  assert.throws(()=>core.validate(invalid,q,true));
});
test('archive detects edits and cross-environment use, allows expired evidence for verification only',async()=>{
  const report=await sample().request(q);
  const receipt=await core.seal({format:'meteorium-review-1',mode:'sample',sites:[{name:'T',q,report}]});
  await core.read(receipt,true,Date.parse(report.expires_at)+1);
  await assert.rejects(core.read(receipt,false));
  receipt.data.sites[0].name='changed';
  await assert.rejects(core.read(receipt,true));
});
test('only completed windows with matching inputs count in categorical scores and error',()=>{
  const end='2020-01-02T00:00:00Z';
  const r={request:q,unit:'mm',windows:[[10,9],[11,12],[3,null],[7,8],[17,10]].map(values=>({values,end}))};
  const [a,b]=core.score(r,[10,5,11,2,null]);
  assert.deepEqual(a,{n:4,hits:1,falseAlarms:1,misses:1,correctNegatives:1,mae:19/4,bias:3/4});
  assert.equal(b.n,3);assert.equal(b.misses,1);
  assert.throws(()=>core.score(r,[-1,null,null,null,null]));
  assert.throws(()=>core.score(r,[1,null,null,null,null],Date.parse(end)-1000));
  assert.equal(core.score(r,[null,null,null,null,null])[0].mae,null);
});
