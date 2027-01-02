/* Pure calculations and validated inputs for the climate workspace. */
(function(scope){
  'use strict';
  const day=86400000;
  const tasks={research:'Rainfall study',station:'Station rainfall study',finance:'Branch exposure',government:'Shift brief',other:'Forecast brief',grid:'Local raster screen'};
  const ranks=['Both cross','Models disagree','One crosses · gap','Coverage gap','Unavailable','Both below'];
  const check=(ok,msg)=>{if(!ok)throw Error(msg);};
  const utc=ms=>new Date(ms).toISOString().slice(0,10);
  function date(s){
    const ms=Date.parse(s);
    check(typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(ms)&&utc(ms)===s,'Check the UTC dates.');
    return ms;
  }
  function text(s,limit){
    check(typeof s==='string'&&s.trim()&&s.length<=limit&&!/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(s),'Use short, single-line labels.');
    return s.trim();
  }
  function sites(rows,limit){
    check(Array.isArray(rows)&&rows.length>0&&rows.length<=limit,'Select 1–'+limit+' distinct locations.');
    const seen=new Set();
    return rows.map(({name,lat,lon,inr,lgd})=>{
      check(Number.isFinite(lat)&&Number.isFinite(lon)&&Math.abs(lat)<=90&&Math.abs(lon)<=180,'Check latitude and longitude.');
      const key=[lat,Math.abs(lat)===90?0:lon===180?-180:lon].join('/');
      check(!seen.has(key),'Use each location once. Consolidate duplicate coordinates.');seen.add(key);
      check(inr===null||Number.isSafeInteger(inr)&&inr>=0&&inr<=9e12,'Use whole rupees up to 9 trillion or leave the amount blank.');
      const site={name:text(name,160),lat,lon,inr};
      if(lgd!=null&&lgd!==''){
        check(typeof lgd==='string'&&/^[1-9][0-9]{0,5}$/.test(lgd),'Check the LGD district code.');
        site.lgd=lgd;
      }
      return site;
    });
  }
  function csv(raw,limit){
    const lines=raw.trim().split(/\r\n?|\n/);
    const header=lines.shift()?.trim(),withDistrict=header==='site,lat,lon,inr,lgd';
    check(withDistrict||header==='site,lat,lon,inr','Use site,lat,lon,inr with an optional final lgd column.');
    const decimal=/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;
    return sites(lines.map((line,i)=>{
      const p=line.split(',').map(v=>v.trim());
      check(p.length===(withDistrict?5:4)&&!line.includes('"')&&decimal.test(p[1])&&decimal.test(p[2])&&/^\d*$/.test(p[3]),'Check line '+(i+2)+'. Use plain fields and integer INR.');
      return {name:p[0],lat:Number(p[1]),lon:Number(p[2]),inr:p[3]?Number(p[3]):null,lgd:p[4]};
    }),limit);
  }
  function plan(input,demo,now=Date.now()){
    const {task,metric,threshold,start,end}=input;
    check(input.format==='meteorium-plan-1'&&input.mode===(demo?'sample':'production')&&Object.hasOwn(tasks,task),'Choose a plan from this environment.');
    const p={format:input.format,mode:input.mode,task,sites:sites(input.sites,task==='grid'?1000:5)};
    if(!['grid','finance'].includes(task))p.sites.forEach(s=>{s.inr=null;});
    if(task==='station'){
      check(p.sites.length===1&&/^[a-f0-9]{64}$/.test(input.stationHash),'Choose one site and attach the station CSV.');
      return {...p,origin:text(input.origin,150),stationHash:input.stationHash,...stationOptions(input,now)};
    }
    if(task==='research'){
      const days=(date(end)-date(start))/day+1;
      check(start>='1981-01-01'&&end<utc(now)&&days>=5&&days<=366,'Select 5–366 completed UTC days since 1981.');
      return {...p,start,end};
    }
    check(Number.isFinite(threshold),'Enter a threshold in the stated units.');
    if(task==='grid'){
      check(/^[a-f0-9]{64}$/.test(input.gridHash),'Choose a valid raster file.');
      return {...p,threshold,gridHash:input.gridHash,unit:text(input.unit,20),source:text(input.source,150)};
    }
    check(metric==='precipitation'?threshold>0:metric==='temperature_2m'&&threshold>=-273.15,'Check the measure and threshold. Rainfall must be positive.');
    return {...p,metric,threshold};
  }
  // A local file has its own station-day definition. Never match it to UTC
  // grids without an independent time convention and station-quality review.
  function stationOptions(input,now){
    const {basis='reported',first='',last=''}=input;
    check(basis==='reported'||basis==='india0830','Check the station reporting day.');
    if(first!==''||last!==''){
      check(first&&last,'Enter both expected dates or leave both blank.');
      const span=(date(last)-date(first))/day+1;
      check(first>='1800-01-01'&&span>=5&&span<=366,'Expect 5–366 calendar days.');
      check(completed(last,basis,now),'The final reporting day is incomplete.');
    }
    return {basis,first,last};
  }
  // An Indian 08:30 IST report is labelled by the ending date at 03:00 UTC.
  // For an unknown clock require a past date and user confirmation.
  function completed(key,basis,now){
    return basis==='india0830'?date(key)+3*3600000<=now:key<utc(now);
  }
  function station(raw,now=Date.now(),options={}){
    const {basis,first,last}=stationOptions(options,now);
    const lines=raw.replace(/^\uFEFF/,'').trim().split(/\r\n?|\n/);
    check(lines.shift()==='date,rain_mm'&&lines.length<=366,'Use date,rain_mm with up to 366 daily records.');
    const values=new Map();
    let start=Infinity,end=-Infinity;
    for(const line of lines){
      const [key,x,...extra]=line.split(',').map(s=>s.trim()),ms=date(key);
      check(!values.has(ms)&&key>='1800-01-01'&&completed(key,basis,now),'Check duplicate dates, future dates or incomplete days.');
      check(!extra.length&&typeof x==='string'&&(x===''||/^(?:\d+\.?\d*|\.\d+)$/.test(x)),'Use daily millimetres or a blank. Resolve trace and quality flags before import.');
      values.set(ms,x===''?null:Number(x));
      start=Math.min(start,ms);end=Math.max(end,ms);
    }
    check(values.size>0,'Choose a station file with dated records.');
    if(first){
      check(start>=date(first)&&end<=date(last),'File includes dates outside the expected period.');
      start=date(first);end=date(last);
    }
    const days=1+(end-start)/day;
    check(days>=5&&days<=366,'Cover 5–366 calendar days including the first and last day.');
    const rows=Array.from({length:days},(_,i)=>({date:utc(start+i*day),PRECTOTCORR:values.get(start+i*day)??null}));
    const study=rainfall(rows);
    if(basis==='india0830'){
      study.reportingPeriod={basis,startUTC:new Date(start-day+3*3600000).toISOString(),
        endUTC:new Date(end+3*3600000).toISOString()};
      if(study.summary)study.summary.daysAtLeast2_5mm=rows.filter(r=>r.PRECTOTCORR>=2.5).length;
    }
    return {rows,study};
  }
  // All rows must have been validated by the source reader. Missing dates
  // cannot join two spells. Suppress period extrema unless all days exist.
  function rainfall(rows){
    check(Array.isArray(rows)&&rows.length>=5&&rows.length<=366,'Check the study length.');
    const base=date(rows[0].date);
    let dry=0,longest=0,wetDays=0,total=0,max1=-1,max5=-1,oneEnd,fiveEnd,windows=0;
    const missing=[];
    rows.forEach(({date:key,PRECTOTCORR:x},i)=>{
      check(key===utc(base+i*day)&&(x===null||Number.isFinite(x)&&x>=0&&x<=1e15),'Inconsistent daily rainfall series.');
      if(x===null){missing.push(key);dry=0;return;}
      total+=x;
      if(x>max1){max1=x;oneEnd=key;}
      if(x<1)longest=Math.max(longest,++dry);
      else{wetDays++;dry=0;}
      if(i>=4){
        const block=rows.slice(i-4,i+1);
        if(block.some(r=>r.PRECTOTCORR===null))return;
        windows++;
        // Do not move a tied maximum when a reordered decimal sum differs by one rounding bit.
        const amount=Number(block.reduce((sum,r)=>sum+r.PRECTOTCORR,0).toPrecision(14));
        if(amount>max5){max5=amount;fiveEnd=key;}
      }
    });
    return {expected:rows.length,available:rows.length-missing.length,missing,completeFiveDayWindows:windows,
      summary:missing.length?null:{totalMm:Number(total.toPrecision(14)),wetDays,drySpellDays:longest,maxDayMm:max1,maxDay:oneEnd,
        maxFiveMm:Number(max5.toPrecision(14)),fiveStart:utc(date(fiveEnd)-4*day),fiveEnd}};
  }
  function classify(item,review,now=Date.now()){
    if(!item.report)return {rank:4,label:'Unavailable',gap:true,crossing:false};
    if(Date.parse(item.report.expires_at)<=now)return {rank:4,label:'Expired',gap:true,crossing:false};
    const rank=review.rank(item.report);
    return {rank,label:ranks[rank],gap:item.report.coverage!=='complete',crossing:rank<=2};
  }
  function gridCheck(layer,site,threshold){
    const value=layer.sample(site.lat,site.lon);
    check(value===null||Number.isFinite(value),'Invalid grid cell.');
    const gap=value===null,crossing=!gap&&value>=threshold;
    return {value,gap,crossing,rank:gap?4:crossing?0:5,label:gap?'No coverage':crossing?'At or above':'Below'};
  }
  // A gap supersedes a below-threshold reading. A positive finding survives
  // other missing windows. Show the overlap separately, never double count.
  function reconcile(rows){
    const group=()=>({sites:0,knownINR:0,unvalued:0});
    const out={total:group(),crossing:group(),unknown:group(),below:group(),crossingWithGaps:group()};
    for(const {site,signal} of rows){
      const add=g=>{
        g.sites++;
        if(site.inr===null)g.unvalued++;
        else g.knownINR+=site.inr;
        check(Number.isSafeInteger(g.knownINR),'Exposure exceeds the exact whole-rupee range.');
      };
      add(out.total);
      add(signal.crossing?out.crossing:signal.gap?out.unknown:out.below);
      if(signal.crossing&&signal.gap)add(out.crossingWithGaps);
    }
    return out;
  }
  function change(previous,next){
    if(!previous||!next)return null;
    const pairs=next.windows.map(w=>[previous.windows.find(old=>old.start===w.start&&old.end===w.end),w]).filter(([a])=>a);
    return {matched:pairs.length,changed:pairs.filter(([a,b])=>a.status!==b.status).length,
      newWindows:next.windows.length-pairs.length};
  }
  scope.MeteoriumDeskCore={tasks,sites,csv,plan,rainfall,station,classify,gridCheck,reconcile,change,utc};
})(typeof window==='undefined'?module.exports:window);
