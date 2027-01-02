const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
if(!globalThis.crypto)globalThis.crypto=require('node:crypto').webcrypto;
const src=name=>fs.readFileSync(path.join(__dirname,'../modules/meteorium',name+'.js'),'utf8');
const core=require('../modules/meteorium/desk-core.js').MeteoriumDeskCore;
const review=require('../modules/meteorium/review-core.js').MeteoriumReview;
const report=require('../modules/meteorium/desk-report.js').MeteoriumDeskReport;
const math=require('../modules/meteorium/layers.js').MeteoriumLayers;
const date=Date.parse('2024-02-26');
const dates=values=>values.map((PRECTOTCORR,i)=>({date:core.utc(date+86400000*i),PRECTOTCORR}));
const sites=[{name:'Point',lat:0,lon:0,inr:null}];
const plan={format:'meteorium-plan-1',mode:'sample',sites,task:'finance',metric:'precipitation',threshold:10};
const raw='NCOLS 3\nNROWS 2\nXLLCORNER -1\nYLLCORNER -1\nCELLSIZE 1\nNODATA_VALUE -9999\n2 0 -9999\n8 5 -2\n';
function sample(){
  const window={METEORIUM_DEMO:true,MeteoriumReview:review};
  vm.runInNewContext(src('review-sample'),{window,localStorage:{getItem:()=>null}});
  return window.sampleReview;
}
test('new workspace scripts parse and IDs remain unique',()=>{
  const html=fs.readFileSync(path.join(__dirname,'../meteorium.html'),'utf8').split('<script>')[0];
  const ids=[...html.matchAll(/\sid="([^"]+)"/g)].map(m=>m[1]);
  const extra=ids.filter((key,i)=>ids.indexOf(key)!==i);
  assert.deepEqual(extra,[]);
  for(const name of ['desk','desk-map','desk-core','desk-report','layers','category'])new vm.Script(src(name));
  for(const name of ['desk','desk-map'])for(const m of src(name).matchAll(/\$\('([a-z0-9-]+)'\)/g))
    assert.ok(ids.includes('desk-'+m[1]),m[1]);
});
test('daily totals respect leap day, order, equality and a sliding 5 day window',()=>{
  const data=dates([0,.5,1,5,3,8,6,0]);
  const r=core.rainfall(data);
  assert.equal(r.completeFiveDayWindows,4);
  assert.deepEqual(r.summary,{totalMm:23.5,wetDays:5,drySpellDays:2,maxDayMm:8,maxDay:'2024-03-02',
    maxFiveMm:23,fiveStart:'2024-02-28',fiveEnd:'2024-03-03'});
  assert.equal(core.rainfall(dates([0,0,0,0,0])).summary.drySpellDays,5);
  assert.equal(core.rainfall(dates([1,1,1,1,1])).summary.drySpellDays,0);
});
test('missing rain cannot create a dry spell or a period extreme',()=>{
  const r=core.rainfall(dates([null,0,5,1,2,3]));
  assert.equal(r.summary,null);assert.equal(r.available,5);assert.equal(r.completeFiveDayWindows,1);
  assert.deepEqual(r.missing,['2024-02-26']);
  for(const x of [-1,NaN,Infinity,'0',false])assert.throws(()=>core.rainfall(dates([0,1,x,3,4])));
  assert.throws(()=>core.rainfall(dates([0,1,2,3,4]).reverse()));
  assert.throws(()=>core.rainfall(dates([0,1,2,3,4,5]).filter((_,i)=>i!==2)));
});
test('study plans enforce real completed UTC dates and a bounded series',()=>{
  const p={...plan,task:'research',start:'2024-01-01',end:'2024-12-31'};
  const now=Date.parse('2025-01-01T00:00Z');
  assert.equal(core.plan(p,true,now).end,p.end);
  for(const changes of [{start:'2023-12-31'},{start:'2024-02-30'},{end:'2024-01-04'},{end:'2025-01-01'}])
    assert.throws(()=>core.plan({...p,...changes},true,now));
});
test('plans do not import consent, executable options or a test into production',()=>{
  assert.deepEqual(core.plan({...plan,watch:true,consent:true,endpoint:'wrong'},true),plan);
  assert.throws(()=>core.plan(plan,false));
  for(const x of [{threshold:0},{threshold:null},{threshold:'10'},{task:'constructor'},{metric:'flood'},{sites:[]},
    {sites:[{...sites[0],name:'new\nline'}]},{sites:[{...sites[0],inr:-1}]}])
    assert.throws(()=>core.plan({...plan,...x},true));
  assert.equal(core.plan({...plan,metric:'temperature_2m',threshold:0},true).threshold,0);
});
test('CSV distinguishes blank valuation from zero, rejects invalid and duplicate points',()=>{
  const first='site,lat,lon,inr\n';
  const rows=core.csv(first+'A,0,0,\nB,-5,1,0\nC,2,2,120',5);
  assert.deepEqual(rows.map(x=>x.inr),[null,0,120]);
  for(const bad of ['A,91,0,1','A,,0,','A,0,0,2.5','A,0,0,=5','A,0,0,12\nB,0,0,3','A,0,180,10\nB,0,-180,',
    'A,90,16,1\nB,90,-4,1','A,0,1,NaN','A,0,1,10000000000000'])assert.throws(()=>core.csv(first+bad,5));
  assert.throws(()=>core.sites(rows,2));
});
test('grid origin and row orientation, zero, missing and half-open edges',()=>{
  const grid=math.raster(raw);
  assert.equal(grid.count,5);assert.equal(grid.min,-2);assert.equal(grid.max,8);
  assert.equal(grid.sample(-1,-1),8);assert.equal(grid.sample(0,-.5),2);
  assert.equal(grid.sample(0,0),0);assert.equal(grid.sample(.5,1.5),null);
  assert.equal(grid.sample(-.5,1.1),-2);assert.equal(grid.sample(.2,2),null);
  assert.equal(grid.sample(1,0),null);assert.equal(grid.sample(.5,359.5),2);
  assert.equal(math.colors(grid)(.5,1.5),null);
  assert.equal(core.gridCheck(grid,sites[0],0).crossing,true);
});
test('ambiguous grids, bad extents, bad data, NoData-only inputs are rejected',()=>{
  for(const bad of [raw.replace('NROWS 2','NROWS 9'),raw.replace('3','2000000'),raw.replace('2 0','2'),
    raw.replace('XLLCORNER','XLLCENTER'),raw.replace('CELLSIZE 1','CELLSIZE 0'),
    raw.replace('YLLCORNER -1','YLLCORNER 90'),raw.replace('2 0','2 NaN'),raw.replace('2 0','2 =5'),
    raw.split('2 0 ')[0]+'-9999 -9999 -9999\n-9999 -9999 -9999'])assert.throws(()=>math.raster(bad));
});
test('solar elevation at solstice, midnight, pole and date line',()=>{
  const sun=math.solar(Date.parse('2024-06-21T12:00:00Z'));
  assert.ok(Math.abs(sun.sample(0,0)-66.56)<.2);
  assert.ok(Math.abs(sun.sample(90,80)-23.44)<.1);
  assert.ok(sun.sample(0,-180)<-66);
  assert.ok(Math.abs(sun.sample(0,180)-sun.sample(0,-180))<1e-8);
  assert.ok(math.solar(Date.parse('2025-03-20T00:00Z')).sample(0,0)<-87);
  assert.throws(()=>math.solar(NaN));
});
test('only valid current native cells render, including across the date line',async()=>{
  const q={lat:0,lon:179.99,metric:'precipitation',threshold:10};
  const r=await sample().request(q),t=r.windows[0].end;
  review.validate(r,q,true);
  const layer=math.footprints([{report:r}],0,t);
  assert.equal(layer.sample(0,-179.99),r.windows[0].values[0]);
  assert.equal(layer.sample(0,179),null);
  assert.equal(math.footprints([{report:r}],1,t,Date.parse(r.expires_at)),null);
  assert.equal(math.footprints([{report:r}],1,'absent'),null);
  const changed=structuredClone(r);changed.windows[0].values[0]+=5;
  assert.equal(math.footprints([{report:r},{report:changed}],0,t),null);
  changed.sources[0].model_run='other';
  assert.equal(math.footprints([{report:r},{report:changed}],0,t),null);
  r.sources[0].grid.dx=1;
  assert.equal(math.footprints([{report:r}],0,t),null);
});
test('the example brief reconciles INR, partial crossings, outages and expiry',async()=>{
  const provider=sample(),items=[];
  for(const [i,s] of provider.sites.entries()){
    const q={lat:s.lat,lon:s.lon,metric:'precipitation',threshold:10};
    items.push({site:{...s,inr:[1500000,3000000,null][i]},q,report:await provider.request(q)});
  }
  items.push({site:{...sites[0],inr:10},error:'Unavailable'});
  const run={items,plan,started:'2025-01-01T00:00Z'};
  const out=report.build(run,core,review);
  assert.deepEqual(out.exposure.total,{sites:4,knownINR:4500010,unvalued:1});
  assert.deepEqual(out.exposure.crossing,{sites:3,knownINR:4500000,unvalued:1});
  assert.equal(out.exposure.crossingWithGaps.sites,1);assert.equal(out.exposure.unknown.knownINR,10);
  assert.match(out.brief,/Training/);assert.match(out.brief,/IST/);
  assert.deepEqual(out.rows.map(x=>x.signal.rank),[0,1,2,4]);
  const stale=report.build(run,core,review,Date.now()+700000);
  assert.equal(stale.exposure.unknown.knownINR,4500010);assert.equal(stale.exposure.crossing.sites,0);
  assert.doesNotMatch(stale.brief,/First flagged/);
});
test('a below reading cannot clear a gap or make an unavailable site safe',()=>{
  const rows=[{site:{inr:25},signal:{crossing:false,gap:false}},
    {site:{inr:20},signal:{crossing:false,gap:true}},{site:{inr:0},signal:{crossing:true,gap:true}}];
  const out=core.reconcile(rows);
  assert.equal(out.below.knownINR,25);assert.equal(out.unknown.knownINR,20);assert.equal(out.crossingWithGaps.sites,1);
  assert.equal(out.total.knownINR,out.below.knownINR+out.unknown.knownINR+out.crossing.knownINR);
});
test('change summaries compare identical periods only',()=>{
  const a={start:'a',end:'b',status:'missing'},b={start:'b',end:'c',status:'below'};
  assert.deepEqual(core.change({windows:[a,b]},{windows:[{...b,status:'disagree'},{...a,end:'x'}]}),
    {matched:1,changed:1,newWindows:1});
});
test('a 1,000-site raster screen reconciles all locations and the cap is enforced',()=>{
  const list=Array.from({length:1000},(_,i)=>({name:'Area '+i,lat:0,lon:-1+i*.003,inr:20}));
  const grid=math.raster(raw);
  const rows=core.sites(list,1000).map(site=>({site,signal:core.gridCheck(grid,site,1)}));
  const out=core.reconcile(rows);
  assert.deepEqual([out.crossing.sites,out.below.sites,out.unknown.sites],[334,333,333]);
  assert.equal(out.total.knownINR,20000);
  assert.throws(()=>core.sites(list.concat(sites),1000));
});

// HKO Monthly Weather Summary, September 2023, table 4.1.1.
// https://www.hko.gov.hk/en/publica/mws/files/mws202309.pdf
// Station reporting dates only. This is a calculation test, not model validation.
test('local station import reproduces the HKO 7–16 September 2023 calculation',()=>{
  const daily=[215.7,425,9.8,67.4,20.5,0.9,2.5,103.5,28.5,4.3];
  const lines=daily.map((n,i)=>core.utc(Date.UTC(2023,8,7+i))+','+n).reverse();
  const {rows,study}=core.station('date,rain_mm\n'+lines.join('\n'));
  assert.equal(study.completeFiveDayWindows,6);
  assert.deepEqual(study.summary,{totalMm:878.1,wetDays:9,drySpellDays:1,maxDayMm:425,maxDay:'2023-09-08',
    maxFiveMm:738.4,fiveStart:'2023-09-07',fiveEnd:'2023-09-11'});
  const p=core.plan({...plan,task:'station',origin:'HKO · station dates',stationHash:'e'.repeat(64)},true);
  const out=report.build({plan:p,items:[{site:p.sites[0],series:{rows},study}],started:'2024-03-01'},core,review);
  assert.match(out.brief,/738.4 mm/);
  assert.match(out.brief,/User-supplied daily station/);
  assert.doesNotMatch(out.brief,/reanalysis|UTC days/);
});
test('station files preserve absent and blank days and reject ambiguous observations',()=>{
  const csv='date,rain_mm\n2023-09-01,2\n2023-09-04,\n2023-09-05,0';
  assert.deepEqual(core.station(csv).study.missing,['2023-09-02','2023-09-03','2023-09-04']);
  assert.equal(core.station(csv).study.summary,null);
  for(const extra of ['2023-09-01,1','2023-09-06,Tr','2023-09-06,-1','2023-09-06,2,4','2023-09-31,0','2025-01-01,3'])
    assert.throws(()=>core.station(csv+'\n'+extra));
  assert.throws(()=>core.station(csv.replace('rain_mm','rain_in')));
  assert.throws(()=>core.station(csv,Date.parse('2023-09-05')));
  assert.throws(()=>core.plan({...plan,task:'station',origin:'Unbound file'},true));
});
test('switching out of monetary work omits hidden INR amounts from the plan',()=>{
  for(const task of ['other','government','research']){
    const input={...plan,task,sites:[{...sites[0],inr:3000}],start:'2024-01-01',end:'2024-01-07'};
    assert.equal(core.plan(input,true).sites[0].inr,null);
    assert.equal(input.sites[0].inr,3000);
  }
});

test('08:30 IST gauge days keep their UTC interval and a separate 2.5 mm count',()=>{
  const csv='date,rain_mm\n2024-02-27,1\n2024-02-28,2.4\n2024-02-29,2.5\n2024-03-01,11\n2024-03-02,0';
  const options={basis:'india0830',first:'2024-02-27',last:'2024-03-02'};
  const atEnd=Date.parse('2024-03-02T03:00Z');
  assert.throws(()=>core.station(csv,atEnd-1,options));
  assert.throws(()=>core.station(csv,atEnd));
  const {rows,study}=core.station(csv,atEnd,options);
  assert.equal(study.summary.wetDays,4);
  assert.equal(study.summary.daysAtLeast2_5mm,2);
  assert.deepEqual(study.reportingPeriod,{basis:'india0830',
    startUTC:'2024-02-26T03:00:00.000Z',endUTC:'2024-03-02T03:00:00.000Z'});
  const p=core.plan({...plan,task:'station',origin:'Illustrative',stationHash:'c'.repeat(64),...options},true,atEnd);
  assert.equal(p.basis,'india0830');
  const evidence=report.build({plan:p,items:[{site:p.sites[0],series:{rows},study}],started:'2024-03-02'},core,review);
  assert.match(evidence.brief,/2 days ≥ 2.5 mm/);
  assert.match(evidence.brief,/4 days ≥ 1 mm/);
  assert.match(evidence.brief,/08:30 IST/);
  assert.throws(()=>core.plan({...p,basis:'unknown'},true));
  assert.equal(core.station(csv).study.reportingPeriod,undefined);
});
test('station plans catch omissions at either edge and never truncate source days',()=>{
  const csv='date,rain_mm\n2024-02-28,2\n2024-02-29,0\n2024-03-01,4';
  const options={basis:'india0830',first:'2024-02-27',last:'2024-03-02'};
  const result=core.station(csv,Date.now(),options);
  assert.deepEqual(result.study.missing,['2024-02-27','2024-03-02']);
  assert.equal(result.study.summary,null);
  for(const changes of [{first:''},{last:''},{last:'2024-02-28'},{first:'2024-02-29',last:'2024-03-05'},{first:'2024-02-30'},{basis:'UTC'}])
    assert.throws(()=>core.station(csv,Date.now(),{...options,...changes}));
  assert.throws(()=>core.station('date,rain_mm\n',Date.now(),options));
});
test('equal five-day rainfall totals retain the first window despite rounding',()=>{
  const a=core.rainfall(dates([0.3,0.1,0.2,0.4,0.1,0.3]));
  assert.equal(a.summary.maxFiveMm,1.1);
  assert.equal(a.summary.fiveStart,'2024-02-26');
});
