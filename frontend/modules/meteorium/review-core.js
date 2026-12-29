/* Enforce the evidence contract on live responses and archived reports. */
(function(scope){
  'use strict';
  const models=['ecmwf_ifs025','ncep_gfs013'], names=['ECMWF IFS','NOAA GFS'];
  const units={temperature_2m:'°C',precipitation:'mm'}, step=21600000;
  const labels={both_cross:'Both cross',disagree:'Models disagree',single_crossing:'One crosses · gap',
    missing:'No readings',incomplete:'Coverage gap',below:'Both below'};
  const assert=ok=>{if(!ok)throw Error('Invalid or mismatched evidence.');};
  const finite=Number.isFinite;
  const isHash=x=>typeof x==='string' && /^[0-9a-f]{64}$/.test(x);
  function time(x){
    assert(typeof x==='string' && /(?:Z|[+]00:00)$/.test(x) && finite(Date.parse(x)));
    return Date.parse(x);
  }
  function validPoint(p){return p && finite(p.lat) && finite(p.lon) && Math.abs(p.lat)<=90 && Math.abs(p.lon)<=180;}
  function rule(p){
    assert(validPoint(p) && Object.hasOwn(units,p.metric) && finite(p.threshold));
    assert(p.metric==='precipitation'?p.threshold>0:p.threshold>=-273.15);
  }
  function classify(values,limit){
    const present=values.filter(finite),cross=present.filter(x=>x>=limit).length;
    if(!present.length)return 'missing';
    if(present.length===1)return cross?'single_crossing':'incomplete';
    return ['below','disagree','both_cross'][cross];
  }
  function validate(r,q,demo,now=Date.now(),archive=false){
    rule(q);
    assert(r?.version==='site-review-v1' && r.comparison==='>=' && r.type===(demo?'SAMPLE_SCREEN':'FORECAST_SCREEN'));
    assert(['metric','threshold','lat','lon'].every(k=>q[k]===r.request[k]) && r.unit===units[q.metric]);
    const issued=time(r.issued_at),expires=time(r.expires_at),base=Math.floor(issued/step)*step;
    assert(issued<=now+60000 && expires>issued && expires<=Math.min(issued+600001,base+step));
    if(!archive && now>=expires)throw Error('Forecast expired. Run the review again.');
    const rain=q.metric==='precipitation';
    // Python keeps microseconds while the browser parses milliseconds.
    const skip=rain && (issued>base || r.windows?.length===3)?1:0;
    assert(Array.isArray(r.windows) && r.windows.length===4-skip && isHash(r.report_sha256));
    assert(Array.isArray(r.sources) && r.sources.length===2);
    r.sources.forEach((s,i)=>{
      assert(s.dataset===models[i]);
      if(s.status==='usable'){
        const run=time(s.model_run),retrieved=time(s.retrieved_at);
        assert(run<=base && retrieved>=base && retrieved<=issued && expires<=time(s.expires_at) && expires<=run+18*3600000);
        assert(isHash(s.snapshot_sha256) && validPoint(s.grid) && finite(s.offset_km) && s.offset_km>=0);
        assert(typeof s.attribution==='string' && s.attribution.length>0);
      }else assert(['unavailable','rejected','busy','stale'].includes(s.status));
    });
    let paired=0,readings=0,first=null;
    r.windows.forEach((w,i)=>{
      const end=base+(i+1+skip)*step;
      assert(time(w.end)===end && time(w.start)===(rain?end-step:end));
      assert(Array.isArray(w.values) && w.values.length===2);
      w.values.forEach((v,j)=>assert(v===null||(finite(v)&&r.sources[j].status==='usable'&&v>=(rain?0:-273.15))));
      const n=w.values.filter(finite).length;
      assert(w.available===n && w.status===classify(w.values,q.threshold));
      if(n===2)paired++;
      readings+=n;
      if(first===null && w.values.some(x=>finite(x)&&x>=q.threshold))first=w.start;
    });
    assert(readings>0 && r.first_crossing===first && r.paired===paired);
    assert(r.coverage===(paired===r.windows.length?'complete':'partial'));
    return r;
  }
  function rank(r){
    if(!r)return 4;
    const types=r.windows.map(w=>w.status);
    if(types.includes('both_cross'))return 0;
    if(types.includes('disagree'))return 1;
    if(types.includes('single_crossing'))return 2;
    return r.coverage==='partial'?3:5;
  }
  function score(r,obs,now=Date.now()){
    const limit=r.request.threshold;
    assert(Array.isArray(obs) && obs.length===r.windows.length);
    return models.map((_,j)=>{
      const result={n:0,hits:0,misses:0,falseAlarms:0,correctNegatives:0,mae:null,bias:null};
      let absolute=0,signed=0;
      for(let i=0;i<obs.length;i++){
        if(obs[i]===null)continue;
        const w=r.windows[i],v=obs[i],f=w.values[j];
        assert(time(w.end)<=now && finite(v) && v>=(r.unit==='mm'?0:-273.15));
        if(!finite(f))continue;
        const event=v>=limit;
        const key=f>=limit?(event?'hits':'falseAlarms'):(event?'misses':'correctNegatives');
        result[key]++;result.n++;signed+=f-v;absolute+=Math.abs(f-v);
      }
      if(result.n){result.mae=absolute/result.n;result.bias=signed/result.n;}
      return result;
    });
  }
  const hash=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
    new TextEncoder().encode(JSON.stringify(value)))),x=>x.toString(16).padStart(2,'0')).join('');
  async function seal(data){return {data,checksum:await hash(data)};}
  async function read(packet,demo,now=Date.now()){
    const d=packet?.data;
    assert(d && d.format==='meteorium-review-1' && packet.checksum===await hash(d));
    assert(d.mode===(demo?'sample':'production') && Array.isArray(d.sites) && d.sites.length>0 && d.sites.length<=5);
    for(const site of d.sites){
      assert(typeof site.name==='string' && site.name.length<=256);
      rule(site.q);
      if(site.report)validate(site.report,site.q,demo,now,true);
      else assert(typeof site.error==='string');
    }
    return d;
  }
  scope.MeteoriumReview={models,names,units,labels,validPoint,rule,classify,validate,rank,score,hash,seal,read};
})(typeof window==='undefined'?module.exports:window);
