const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const watch=require('../modules/meteorium/watch-core.js').MeteoriumWatchCore;
const core=require('../modules/meteorium/desk-core.js').MeteoriumDeskCore;
const review=require('../modules/meteorium/review-core.js').MeteoriumReview;
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const NOW=Date.parse('2026-09-01T10:00Z');
const iso=ms=>new Date(NOW+ms).toISOString();
const item={identifier:'I',sender:'fixture',sent:iso(-50),kind:'Alert',link_id:'1',event:'Rain',language:'en-IN',
  sha256:'a'.repeat(64),districts:['1','2'],severity:'Moderate',effective:iso(-50),expires:iso(120000)};
function feed(){
  return {version:'sachet-district-v1',source:'https://sachet.ndma.gov.in/cap_public_website/rss/rss_india.xml',
    checked_at:iso(0),refresh_by:iso(180000),listed:104,attempted:3,invalid_links:2,unreadable:1,ignored:0,
    unmapped:1,superseded:0,records:[item,{...item,language:'hi-IN',event:'वर्षा'},
      {...item,districts:['1'],identifier:'II',link_id:'2',sha256:'b'.repeat(64)}]};
}
const register='site,lgd,inr\nNorth,1,4500\nEast,2,\nWest,3,1200\nSouth,,0';
function data(){
  const d=watch.start(watch.csv(register,core),'production',null,NOW);
  d.snapshot=watch.snapshot(feed(),NOW);d.attempted=true;return d;
}
const view=(d,dt=0,options={})=>watch.evaluate(d,core,review,{now:NOW+dt,...options});
const entry=(d,fields={})=>({...{i:0,owner:'Desk A',note:'Call logged',at:iso(0),due:null,status:'Reviewed',
  basis:view(d).rows.find(r=>r.i===0).basis},...fields});
test('the dialog and inputs exist and the only district request is a fixed authenticated GET',()=>{
  const ui=read('modules/meteorium/watch.js'),html=read('meteorium.html');
  new vm.Script(ui);
  for(const [,key] of ui.matchAll(/\$\('([a-z-]+)'\)/g))assert.ok(html.includes('id="watch-'+key+'"'),key);
  assert.equal(ui.match(/fetch\(/g).length,1);
  assert.ok(ui.includes("fetch(API_BASE+'/api/v1/lab/sachet',{method:'GET'"));
  assert.ok(ui.includes("Authorization:'Bearer '+token"));
  assert.doesNotMatch(ui,/innerHTML|localStorage\.setItem|sessionStorage|indexedDB/);
});
test('register validates codes, exact whole rupees, missing amounts and distinct labels',()=>{
  const header='site,lgd,inr\n';
  for(const raw of ['A,0,1','A,01,2','A,1,0.2','A,2,-1','a,1,1\nA,1,2','A,1,5,4','A,1,9e2','A,1,9000000000001'])
    assert.throws(()=>watch.csv(header+raw,core),raw);
  const [site]=watch.csv('site,lat,lon,inr,lgd\nA,1,2,0,23',core);
  assert.deepEqual(site,{name:'A',lat:1,lon:2,inr:0,lgd:'23'});
  assert.equal(watch.csv('site,lat,lon,inr\nA,1,2,',core)[0].lgd,'');
  assert.throws(()=>core.csv('site,lat,lon,inr,lgd\nA,1,2,0,x',5));
});
test('1000 branches reconcile at the maximum amount, 1001 fails',()=>{
  const rows=Array.from({length:1000},(_,i)=>'Branch '+i+',1,9000000000000');
  const csv='site,lgd,inr\n'+rows.join('\n');
  const d=data();d.sites=watch.csv(csv,core);
  assert.equal(view(d).totals.crossing.knownINR,9000000000000000);
  assert.throws(()=>watch.csv(csv+'\nextra,1,1',core));
});
test('two bulletins and a language variant never double-count a branch or lose blanks',()=>{
  const v=view(data());
  assert.equal(v.rows.find(r=>r.i===0).records.length,3);
  assert.deepEqual(v.totals.total,{sites:4,knownINR:5700,unvalued:1});
  assert.deepEqual(v.totals.crossing,{sites:2,knownINR:4500,unvalued:1});
  assert.equal(v.totals.unknown.sites,1);
  assert.equal(v.partial,true);assert.equal(v.pending,3);
  assert.match(watch.brief(data(),v,NOW),/Known ₹4,500 · Missing amounts 1/);
  assert.match(watch.brief(data(),v,NOW),/3 of 104/);
});
test('future effective time, individual expiry and snapshot expiry force a fresh decision',()=>{
  const d=data();d.snapshot.records=[{...item,effective:iso(60000)}];
  const a=view(d);assert.equal(a.next,NOW+60000);
  d.log.push(entry(d));
  assert.equal(view(d).pending,2);
  assert.equal(view(d,60000).rows.find(r=>r.i===0).status,'Recheck');
  assert.equal(view(d,120000).totals.crossing.sites,0);
  assert.equal(view(d,180000).totals.unknown.sites,4);
  assert.equal(view(d,180000).current,false);
  d.snapshot=null;
  assert.equal(view(d).totals.unknown.sites,4);
});
test('missing or malformed metadata, unsafe links and stale evidence fail closed',()=>{
  for(const invalid of [{source:'bad'},{attempted:25},{refresh_by:iso(999000)},{listed:0},
    ...[{sender:'\u202ev'},{link_id:'1&other=x'},{districts:['']},{severity:'Critical'},{expires:iso(0)}]
      .map(change=>({records:[{...item,...change}]}))])
    assert.throws(()=>watch.snapshot({...feed(),...invalid},NOW));
  assert.throws(()=>watch.snapshot(feed(),NOW+180000));
});
test('assigned work requires an owner, note and future check time, overdue sorts first',()=>{
  const d=data();
  for(const fields of [{owner:' '},{note:''},{status:'Assigned'},{status:'Done'},{i:5},{due:iso(1)},{status:'Escalated',due:iso(-1)}])
    assert.throws(()=>watch.action(entry(d,fields),4,NOW));
  const i=2;
  d.log.push(watch.action(entry(d,{i,status:'Assigned',due:iso(500),basis:view(d).rows.find(r=>r.i===i).basis}),4,NOW));
  assert.equal(view(d).next,NOW+500);
  assert.equal(view(d,501).rows[0].i,2);assert.equal(view(d,501).overdue,1);
  assert.equal(watch.stamp(iso(0)),'2026-09-01 15:30 IST');
});
test('handover restores history only and rejects tampering and cross-environment input',async()=>{
  const d=data();d.log.push(entry(d));
  const packet=await review.seal(d);
  const restored=await watch.restore(structuredClone(packet),'production',review,core,NOW);
  const v=view(restored,0,{archive:true});
  assert.equal(v.current,false);assert.equal(v.totals.crossing.sites,0);assert.equal(v.totals.unknown.sites,4);
  assert.equal(restored.log[0].owner,'Desk A');
  await assert.rejects(watch.restore(packet,'sample',review,core,NOW));
  d.log[0].owner='Changed';
  await assert.rejects(watch.restore(packet,'production',review,core,NOW));
  d.log[0].status='Done';
  await assert.rejects(watch.restore(await review.seal(d),'production',review,core,NOW));
});
test('a signed-out forecast carries the same rupees and a gap into follow-up, then ages out',async()=>{
  const window={METEORIUM_DEMO:true,MeteoriumReview:review};
  vm.runInNewContext(read('modules/meteorium/review-sample.js'),{window,localStorage:{getItem:()=>null}});
  const values=[1500000,3000000,null];
  const plan={mode:'sample',task:'finance',threshold:10,metric:'precipitation'};
  const items=await Promise.all(window.sampleReview.sites.map(async(s,i)=>({site:{...s,inr:values[i]},
    report:await window.sampleReview.request({lat:s.lat,lon:s.lon,metric:plan.metric,threshold:plan.threshold})})));
  const d=watch.fromRun({plan,items},'sample');
  const v=watch.evaluate(d,core,review);
  assert.equal(v.totals.crossing.knownINR,4500000);
  assert.equal(v.totals.crossingWithGaps.sites,1);
  assert.throws(()=>watch.fromRun({plan,items},'production'));
  await watch.restore(await review.seal(d),'sample',review,core);
  d.sites[0].lat=0;
  await assert.rejects(watch.restore(await review.seal(d),'sample',review,core));
  assert.equal(watch.evaluate(d,core,review,{now:Date.now()+86400000}).totals.unknown.sites,3);
});

test('bulletin URLs always use one fixed HTTPS origin and a decimal document ID',()=>{
  assert.equal(watch.bulletinURL('00123'),'https://sachet.ndma.gov.in/cap_public_website/FetchXMLFile?identifier=00123');
  for(const id of [null,'',23,'-12','1&second=2','https://example.org/','0'.repeat(41)])
    assert.throws(()=>watch.bulletinURL(id));
});

test('an unreadable batch without any usable area cannot silently close a branch',()=>{
  const d=data();d.snapshot.records=[];
  const s=view(d);
  assert.equal(s.pending,4);
  assert.equal(s.totals.unknown.sites,4);
  assert.equal(s.rows[0].district,'No usable areas');
});
