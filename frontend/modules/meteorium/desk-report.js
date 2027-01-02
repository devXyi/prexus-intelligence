/* Generate the same site findings for the review queue and handover file. */
(function(scope){
  'use strict';
  const fmt=x=>x==null?'—':Number(x.toPrecision(7)).toString();
  const rupees=n=>'₹'+n.toLocaleString('en-IN');
  const stamp=t=>new Date(t).toISOString().slice(0,16).replace('T',' ');
  const next=[
    'Check the official advisory and local observations.',
    'Check the two runs and the nearest station.',
    'Check the available crossing and find the missing forecast.',
    'Obtain missing readings before clearing this site.',
    'Restore coverage and check the official source.',
    'No crossing in these windows. Keep routine checks.'
  ];
  function build(run,core,review,now=Date.now()){
    const {plan:p,items}=run,training=p.mode==='sample',local=p.task==='grid',station=p.task==='station',research=station||p.task==='research';
    const forecast=!local&&!research;
    const amounts=p.task==='finance'||local;
    const meta=station?p.origin+' · '+items[0].series.rows[0].date+' to '+items[0].series.rows.at(-1).date:research?p.start+' to '+p.end+' · UTC days':
      (local?p.source:p.metric==='precipitation'?'6 h rain':'2 m temperature')+
      ' ≥ '+p.threshold+' '+(local?p.unit:review.units[p.metric]);
    const rows=items.map(item=>{
      const site=item.site,notes=[],table=[];
      const signal=research?{label:item.study?.summary?'Complete':item.study?'Incomplete':'Unavailable',rank:item.study?.summary?1:0}:
        local?item.cell:core.classify(item,review,now);
      if(amounts)notes.push(site.inr===null?'INR amount missing':rupees(site.inr)+' entered exposure');
      if(item.error)notes.push(item.error);
      if(local)notes.push(signal.gap?'Outside grid or NoData':fmt(signal.value)+' '+p.unit);
      if(research&&item.study){
        const {available,expected,summary:s,missing}=item.study;
        notes.push(available+'/'+expected+' daily values · '+item.study.completeFiveDayWindows+' complete five-day windows');
        const period=item.study.reportingPeriod;
        if(period)notes.push('Station days end at 08:30 IST · full period '+stamp(period.startUTC)+' to '+stamp(period.endUTC)+' UTC.');
        if(s){
          if(period)notes.push(s.daysAtLeast2_5mm+' days ≥ 2.5 mm · Indian station convention');
          notes.push('Wettest five days · '+fmt(s.maxFiveMm)+' mm · '+s.fiveStart+' to '+s.fiveEnd,
            'Largest daily total · '+fmt(s.maxDayMm)+' mm on '+s.maxDay,
            'Period total · '+fmt(s.totalMm)+' mm · '+s.wetDays+' days ≥ 1 mm · longest dry spell '+s.drySpellDays+' days');
        }else notes.push('Period statistics withheld. First missing day '+missing[0]+'.');
      }
      if(forecast){
        if(signal.rank!==4){
          const r=item.report;
          notes.push(r.paired+'/'+r.windows.length+' windows paired · expires '+stamp(r.expires_at)+' UTC');
          if(r.first_crossing)notes.push('First flagged '+stamp(r.first_crossing)+' UTC · '+stamp(Date.parse(r.first_crossing)+19800000)+' IST');
          for(const w of r.windows){
            const time=(w.start===w.end?stamp(w.end):stamp(w.start)+' – '+(w.end.slice(0,10)===w.start.slice(0,10)?stamp(w.end).slice(-5):stamp(w.end)));
            table.push([time,...w.values.map(v=>v===null?'—':String(v)),review.labels[w.status]]);
          }
          r.sources.forEach((s,i)=>notes.push(review.names[i]+' · '+(s.status==='usable'?'run '+stamp(s.model_run)+' UTC · '+s.offset_km+' km from site':s.status)));
          if(item.change)notes.push(item.change.changed+' of '+item.change.matched+' matching windows changed classification · '+item.change.newWindows+' new');
        }
        notes.push(next[signal.rank]);
      }
      return {site,signal,notes,table};
    }).sort((a,b)=>a.signal.rank-b.signal.rank);
    const totals=[],exposure=research?null:core.reconcile(rows);
    if(research){
      totals.push(['Complete studies',rows.filter(r=>r.signal.rank===1).length+' of '+rows.length]);
    }else{
      for(const [key,title] of [['total','Selected'],['crossing','Crossing'],['unknown','Unresolved'],['below','Below with full coverage']]){
        const group=exposure[key];
        const value=!amounts?'':group.unvalued===group.sites&&group.sites?' · INR unknown':' · '+rupees(group.knownINR);
        totals.push([title,group.sites+value]);
      }
      if(exposure.crossingWithGaps.sites)totals.push(['Of crossings, also missing data',String(exposure.crossingWithGaps.sites)]);
      if(amounts&&exposure.total.unvalued)totals.push(['Sites without an amount',String(exposure.total.unvalued)]);
    }
    const warning=research?'Only complete periods are summarized. Dry days have less than 1 mm. Short periods cannot establish a climate trend or normal.':
      (amounts?'Known whole-rupee amounts only. Exposure is neither expected loss nor a credit recommendation. ':'')+
      (local?'A cell value depends on the supplied grid. Confirm its source, units, time and spatial limits.':
        'Each site counts once. A crossing can coexist with missing forecasts. Unresolved means evidence is missing without a known crossing. Check official warnings. This screen cannot establish flood risk or safety.');
    const title=(training?'Training · ':'')+core.tasks[p.task];
    const credit=station?'User-supplied daily station totals · station reporting days · unverified · SHA-256 '+p.stationHash:
      local?'User-supplied raster · WGS84 · SHA-256 '+p.gridHash:
      training?'Synthetic example · No live forecasts or observations':
      research?'NASA Langley Research Center POWER Project · Daily UTC gridded reanalysis · https://power.larc.nasa.gov/':
        'ECMWF IFS and NOAA GFS via Open-Meteo · https://registry.opendata.aws/open-meteo/ · CC BY 4.0 https://creativecommons.org/licenses/by/4.0/ · Nearest model cells, rain aggregated over six hours.';
    const lines=[title,meta,'Prepared '+new Date(now).toISOString()+' · Started '+run.started,credit,warning,'',
      ...totals.map(pair=>pair.join('    '))];
    if(forecast)lines.push('Check IMD and NDMA before action in India · https://sachet.ndma.gov.in/');
    const sources=new Set();
    for(const {site,signal,notes,table} of rows){
      lines.push('',site.name+' ('+site.lat+', '+site.lon+') · '+signal.label,...notes);
      if(table.length)lines.push('UTC | IFS | GFS | Result',...table.map(row=>row.join(' | ')));
    }
    if(forecast)for(const item of items)for(const s of item.report?.sources||[])if(s.attribution)sources.add(s.attribution);
    lines.push('',...sources);
    return {title,meta,rows,totals,exposure,warning,credit,brief:lines.join('\n')};
  }
  scope.MeteoriumDeskReport={build,stamp};
})(typeof window==='undefined'?module.exports:window);
