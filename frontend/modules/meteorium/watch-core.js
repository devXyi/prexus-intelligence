/* Local decision record. The only public lookup is a fixed national snapshot.
   A district match never asserts an event at the branch. */
(function(scope){
  'use strict';
  const feed='https://sachet.ndma.gov.in/cap_public_website/rss/rss_india.xml';
  const statuses=['Assigned','Escalated','Reviewed'];
  const check=(ok,msg='Check the file format and values.')=>{if(!ok)throw Error(msg);};
  const validCode=code=>typeof code==='string'&&/^(?:[1-9]\d{0,5})?$/.test(code);
  const money=n=>n==null?'Amount missing':'₹'+n.toLocaleString('en-IN');
  const stamp=t=>new Date(Date.parse(t)+19800000).toISOString().slice(0,16).replace('T',' ')+' IST';
  const time=s=>typeof s==='string'&&/(?:Z|\+00:00)$/.test(s)&&Number.isFinite(Date.parse(s));
  const clean=(s,n)=>typeof s==='string'&&s.length<=n&&s.trim().length>0&&!/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(s);
  const digest=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);

  function roster(sites){
    check(Array.isArray(sites)&&sites.length&&sites.length<=1000,'Use 1–1,000 branches.');
    const seen=new Set();
    return sites.map(({name,lgd='',inr,lat,lon},i)=>{
      const key=clean(name,160)&&name.trim().normalize('NFKC').toLowerCase();
      check(key&&!seen.has(key),'Use a distinct branch label on row '+(i+2)+'.');
      seen.add(key);
      check(validCode(lgd),'Check the district code on row '+(i+2)+'.');
      check(inr===null||Number.isSafeInteger(inr)&&inr>=0&&inr<=9e12,'Use whole rupees or leave the amount blank on row '+(i+2)+'.');
      const site={name:name.trim(),lgd,inr};
      if(lat!==undefined||lon!==undefined){
        check(Number.isFinite(lat)&&Math.abs(lat)<=90&&Number.isFinite(lon)&&Math.abs(lon)<=180);
        Object.assign(site,{lat,lon});
      }
      return site;
    });
  }
  function csv(text,core){
    const lines=text.trim().split(/\r\n?|\n/);
    if(lines[0].trim()!=='site,lgd,inr')return roster(core.csv(text,1000));
    return roster(lines.slice(1).map((line,i)=>{
      const [name,lgd,amount,...other]=line.split(',').map(v=>v.trim());
      check(!line.includes('"')&&!other.length&&typeof amount==='string'&&/^\d*$/.test(amount),'Check CSV row '+(i+2)+'. Use plain fields and whole rupees.');
      return {name,lgd,inr:amount?Number(amount):null};
    }));
  }
  function snapshot(s,now=Date.now(),historic=false){
    check(s?.version==='sachet-district-v1'&&s.source===feed&&time(s.checked_at)&&time(s.refresh_by));
    const start=Date.parse(s.checked_at),end=Date.parse(s.refresh_by);
    check(start<=now+60000&&end-start===180000&&(historic||end>now),'The district snapshot has expired or the clock differs. Refresh and check NDMA.');
    for(const k of ['listed','attempted','invalid_links','unreadable','unmapped','ignored','superseded'])
      check(Number.isSafeInteger(s[k])&&s[k]>=0);
    check(s.attempted>0&&s.attempted<=24&&s.listed>=s.attempted+s.invalid_links&&s.unreadable+s.ignored<=s.attempted);
    check(Array.isArray(s.records)&&s.records.length<=s.attempted*12);
    for(const a of s.records){
      check(clean(a.event,240)&&clean(a.language,32)&&clean(a.sender,192)&&clean(a.identifier,192));
      check(['Alert','Update'].includes(a.kind)&&['Extreme','Severe','Moderate','Minor','Unknown'].includes(a.severity));
      check(typeof a.link_id==='string'&&/^\d{1,40}$/.test(a.link_id)&&digest(a.sha256));
      check(time(a.sent)&&time(a.effective)&&time(a.expires)&&Date.parse(a.sent)<=start&&Date.parse(a.expires)>Math.max(start,Date.parse(a.effective)));
      check(Array.isArray(a.districts)&&a.districts.length>0&&a.districts.length<=1000&&a.districts.every(d=>validCode(d)&&d));
    }
    return s;
  }
  function start(sites,mode,forecasts=null,now=Date.now()){
    return {format:'meteorium-watch-1',mode,started:new Date(now).toISOString(),sites:roster(sites),
      forecasts,snapshot:null,attempted:false,log:[]};
  }
  function fromRun(run,mode){
    check(run.plan.mode===mode&&['finance','other','government'].includes(run.plan.task)&&run.items.length<=5);
    return start(run.items.map(x=>x.site),mode,{metric:run.plan.metric,threshold:run.plan.threshold,
      reports:run.items.map(x=>x.report||null)});
  }
  function action(a,n,now){
    check(Number.isInteger(a.i)&&a.i>=0&&a.i<n&&clean(a.owner,60)&&clean(a.note,300)&&statuses.includes(a.status),
      'Enter the owner or team and a short single-line note.');
    check(time(a.at)&&Date.parse(a.at)<=now+60000&&clean(a.basis,24000));
    check(a.due===null||time(a.due)&&Date.parse(a.due)>Date.parse(a.at),'Choose a future check time.');
    check(a.status==='Reviewed'?a.due===null:!!a.due,'Set the next check time for open work.');
    return a;
  }
  async function restore(packet,mode,review,core,now=Date.now()){
    const d=packet?.data;
    check(d?.format==='meteorium-watch-1'&&d.mode===mode&&digest(packet.checksum)&&packet.checksum===await review.hash(d),
      'The handover changed or belongs to another environment.');
    check(time(d.started)&&Date.parse(d.started)<=now+60000&&typeof d.attempted==='boolean');
    d.sites=roster(d.sites);
    if(d.snapshot){check(d.attempted);snapshot(d.snapshot,now,true);}
    if(d.forecasts){
      const {metric,threshold,reports}=d.forecasts;
      core.sites(d.sites,5);
      check(Array.isArray(reports)&&reports.length===d.sites.length);
      reports.forEach((r,i)=>{
        const {lat,lon}=d.sites[i],q={lat,lon,metric,threshold};
        review.rule(q);
        if(r!==null)review.validate(r,q,mode==='sample',now,true);
      });
    }
    check(Array.isArray(d.log)&&d.log.length<=3000);
    d.log.forEach(a=>action(a,d.sites.length,now));
    return d;
  }
  function evaluate(d,core,review,options={}){
    const {now=Date.now(),archive=false}=options;
    const snap=d.snapshot,expired=!!snap&&Date.parse(snap.refresh_by)<=now;
    const current=!!snap&&!expired&&!archive;
    const failed=d.attempted&&!current;
    const partial=!!snap&&(snap.listed>snap.attempted||snap.unreadable>0||snap.unmapped>0);
    const noUsableAreas=current&&!snap.records.length&&(snap.unreadable>0||snap.unmapped>0);
    const districts=new Map(),latest=new Map();
    const next=new Set();
    d.log.forEach(a=>latest.set(a.i,a));
    if(current){
      next.add(Date.parse(snap.refresh_by));
      for(const a of snap.records){
        if(Date.parse(a.expires)<=now)continue;
        next.add(Date.parse(a.expires));
        if(Date.parse(a.effective)>now)next.add(Date.parse(a.effective));
        for(const code of new Set(a.districts)){
          if(!districts.has(code))districts.set(code,[]);
          districts.get(code).push(a);
        }
      }
    }
    const rows=d.sites.map((site,i)=>{
      const records=districts.get(site.lgd)||[];
      const report=d.forecasts?.reports[i];
      const old=!!options.historicForecast||archive;
      const weather=d.forecasts?core.classify({report:old?null:report},review,now):null;
      if(report&&!old)next.add(Date.parse(report.expires_at));
      const flag=!!(records.length||weather?.crossing);
      const districtGap=failed||noUsableAreas||current&&!site.lgd;
      const gap=!!(districtGap||weather?.gap||(!d.forecasts&&!d.attempted));
      const district=!d.attempted?'Not checked':archive?'Saved copy':expired?'Refresh due':failed?'Unavailable':
        !site.lgd?'Code missing':noUsableAreas?'No usable areas':records.length?'District match':'No match in batch';
      const outlook=!weather?'No forecast requested':old?'Saved forecast':weather.label;
      // Reopen reviewed work when the evidence, availability or validity changes.
      const keys=[...new Set(records.map(a=>a.sha256+(Date.parse(a.effective)>now?'F':'A')))].sort();
      const basis=JSON.stringify([site.lgd,district,partial,outlook,report?.report_sha256||null,keys]);
      const last=latest.get(i),changed=!!last&&last.basis!==basis;
      const done=!!last&&last.status==='Reviewed'&&!changed;
      const overdue=!done&&!!last?.due&&Date.parse(last.due)<=now;
      if(last?.due)next.add(Date.parse(last.due));
      const status=changed?'Recheck':last?.status||'Unassigned';
      const queue=!!(!done&&(flag||gap||changed||last));
      const reason=records.length?'Check the original bulletin and confirm local conditions.':
        weather?.crossing?'Check the forecast window with the site team.':
        current&&!site.lgd?'Verify the branch’s LGD district code.':
        gap?'Recover missing evidence and check the official source.':
        changed?'Check the change against the previous note.':'Continue routine monitoring. A missing match cannot rule out a warning.';
      return {i,site,records,weather,flag,gap,queue,district,outlook,status,done,overdue,last,basis,reason,
        signal:{crossing:flag,gap}};
    }).sort((a,b)=>Number(b.overdue)-Number(a.overdue)||Number(b.queue)-Number(a.queue)||
      Number(b.flag)-Number(a.flag)||Number(b.gap)-Number(a.gap)||a.i-b.i);
    const future=[...next].filter(ms=>ms>now);
    return {rows,current,expired,partial,totals:core.reconcile(rows),pending:rows.filter(x=>x.queue).length,
      overdue:rows.filter(x=>x.overdue).length,next:future.length?Math.min(...future):null};
  }
  function coverage(s){
    return s.attempted+' of '+s.listed+' feed links attempted · '+s.unreadable+' unreadable · '+s.unmapped+
      ' unmapped area entries · '+s.ignored+' excluded · '+s.superseded+' superseded';
  }
  function bulletinURL(id){
    check(typeof id==='string'&&/^[0-9]{1,40}$/.test(id),'Invalid bulletin reference.');
    const url=new URL('https://sachet.ndma.gov.in/cap_public_website/FetchXMLFile');
    url.searchParams.set('identifier',id);
    return url.href;
  }
  function brief(d,v,now=Date.now()){
    const t=v.totals;
    const lines=['METEORIUM  /  BRANCH WATCH     '+(d.mode==='sample'?'TRAINING ONLY':'PILOT'),stamp(new Date(now).toISOString()),
      'A district match or forecast crossing requires local verification. Amounts are entered balances, never estimated losses.',
      'This is a partial check. Confirm updates and cancellations at https://sachet.ndma.gov.in/ before acting.',
      'Sites '+t.total.sites+' · Known '+money(t.total.knownINR)+' · Missing amounts '+t.total.unvalued,
      'Flagged '+t.crossing.sites+' · Known '+money(t.crossing.knownINR)+' · Missing amounts '+t.crossing.unvalued+
      ' · Flagged with gaps '+t.crossingWithGaps.sites,
      'Open '+v.pending+' · Overdue '+v.overdue+' · Gaps without a flag '+t.unknown.sites,
      d.snapshot?(v.current?'Snapshot ':'HISTORICAL snapshot ')+stamp(d.snapshot.checked_at)+' · '+coverage(d.snapshot):
        d.attempted?'Sachet unavailable.':'District check not requested.'];
    if(d.forecasts)lines.push('Rule '+d.forecasts.metric+' ≥ '+d.forecasts.threshold+' '+(d.forecasts.metric==='precipitation'?'mm / 6 h':'°C'),
      d.mode==='sample'?'Synthetic forecasts':'ECMWF IFS and NOAA GFS via Open-Meteo · nearest cells · https://registry.opendata.aws/open-meteo/ · CC BY 4.0 https://creativecommons.org/licenses/by/4.0/');
    for(const r of v.rows){
      const {site,last}=r;
      lines.push('',site.name+' · LGD '+(site.lgd||'missing')+' · '+money(site.inr),
        r.district+' / '+r.outlook+' · '+r.status+(r.overdue?' · OVERDUE':''),r.reason);
      const report=d.forecasts?.reports[r.i];
      if(report&&r.weather.rank!==4)lines.push('Forecast issued '+stamp(report.issued_at)+' · expires '+stamp(report.expires_at)+
        (report.first_crossing?' · first crossing '+stamp(report.first_crossing):''));
      for(const a of r.records)lines.push(a.event+' · '+a.language+' · '+a.sender+' · '+a.severity+' · '+stamp(a.effective)+' to '+stamp(a.expires)+' · '+bulletinURL(a.link_id));
      if(last)lines.push('Last entry · '+last.owner+' · '+stamp(last.at)+' · '+last.status+' · '+last.note+(last.due?' · Due '+stamp(last.due):''));
    }
    return lines.join('\n');
  }
  scope.MeteoriumWatchCore={csv,start,fromRun,snapshot,action,restore,evaluate,brief,validCode,money,stamp,coverage,bulletinURL,statuses};
})(typeof window==='undefined'?module.exports:window);
