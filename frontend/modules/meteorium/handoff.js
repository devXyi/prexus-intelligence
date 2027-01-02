/* Build a new, public-only review from selected forecast results.
   The desktop publisher validates the original bytes again before signing. */
(function(scope){
  'use strict';
  function project(source,fields){
    const allowed=fields.split(' ');
    if(!source||typeof source!=='object'||Object.keys(source).length!==allowed.length||
      !allowed.every(k=>Object.hasOwn(source,k)))throw Error('Unexpected evidence fields. Refresh the review.');
    return Object.fromEntries(allowed.map(k=>[k,source[k]]));
  }
  function transfer(core,items,now=Date.now()){
    if(!Array.isArray(items)||!items.length||items.length>5)throw Error('Choose one to five locations.');
    const names=new Set(),coordinates=new Set(),rules=new Set(),times=[];
    const sites=items.map(item=>{
      const name=item.site?.name??item.name;
      if(typeof name!=='string'||!name||name!==name.trim()||name.length>256||/[\p{C}\p{Zl}\p{Zp}]/u.test(name)||names.has(name))
        throw Error('Use a distinct public name for each location.');
      names.add(name);
      const q=project(item.q,'lat lon metric threshold');
      core.rule(q);
      const coord=[q.lat,Math.abs(q.lat)===90?0:q.lon===180?-180:q.lon].join('/');
      if(coordinates.has(coord))throw Error('Choose each location only once.');
      coordinates.add(coord);
      rules.add(q.metric+'|'+q.threshold);
      if(!item.report)return {name,q,error:'Forecast unavailable.'};
      const r=project(item.report,'version type request unit issued_at expires_at comparison sources windows paired first_crossing coverage report_sha256');
      r.request=project(r.request,'lat lon metric threshold');
      core.validate(r,q,false,now);
      r.windows=r.windows.map(w=>project(w,'start end values available status'));
      r.sources=r.sources.map(s=>{
        if(s.status!=='usable')return project(s,'dataset status');
        const clean=project(s,'dataset status grid offset_km attribution model_run retrieved_at expires_at snapshot_sha256 label licence run_url source');
        clean.grid=project(clean.grid,'lat lon dx dy');
        return clean;
      });
      times.push(Date.parse(r.expires_at));
      return {name,q,report:r};
    });
    if(!times.length||rules.size!==1)throw Error('Use a single rule with at least one current forecast.');
    return {format:'meteorium-review-1',mode:'production',exported_at:new Date(now).toISOString(),sites};
  }
  scope.MeteoriumTransfer=transfer;
  if(typeof document==='undefined'||scope.METEORIUM_DEMO)return;
  scope.prepareEpisteme=async (items,stillValid,status)=>{
    try{
      if(!stillValid())throw Error('Run a new forecast first.');
      const core=scope.MeteoriumReview;
      const data=transfer(core,items);
      const labels=data.sites.map(s=>s.name+'  ·  '+s.q.lat+', '+s.q.lon+(s.report?'':'  ·  unavailable')).join('\n');
      if(!scope.confirm('Export these approved public labels and coordinates?\n\n'+labels+
        '\n\nOnly forecast evidence travels with these points. Enter private asset IDs and amounts in Episteme.'))return;
      const packet=await core.seal(data);
      const blob=new Blob([JSON.stringify(packet,null,2)],{type:'application/json'});
      if(blob.size>524288)throw Error('Select fewer sites. The export exceeds 512 KiB.');
      const expiry=Math.min(...data.sites.filter(x=>x.report).map(x=>Date.parse(x.report.expires_at)));
      if(!stillValid()||Date.now()>=expiry)throw Error('Results changed or expired. Run the forecast again.');
      const link=document.createElement('a');
      link.download='Meteorium-Continuum-'+Date.now()+'.json';
      link.href=URL.createObjectURL(blob);link.click();setTimeout(()=>URL.revokeObjectURL(link.href),30000);
      status('Open the JSON in Meteorium desktop on the signing station. Sign and import the .mep in Episteme before '+new Date(expiry).toISOString().slice(11,19)+' UTC.');
    }catch(err){status(err.message||'Unable to prepare the export. Refresh the review.');}
  };
})(typeof window==='undefined'?module.exports:window);
