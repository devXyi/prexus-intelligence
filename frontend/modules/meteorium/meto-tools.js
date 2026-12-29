/* Pure functions shared by the local Meto command, Data lab and tests.
   Commands are recognized only from the signed-in user's composer. */
(function(root){
  'use strict';
  const budgets=[10000,100000,1000000];
  function intent(message){
    const text=message.trim().toLowerCase().replace(/^(?:hey\s+)?meto(?: ai)?[!, ]+/, '')
      .replace(/^(?:(?:could|would|can|will) you |please |pls |kindly )+/,'');
    if(/^(?:do\s+not|don['’]?t|never)\b/.test(text))return null;
    if(!/^(?:\/(?:simulate|run|mc)\b|simulate\b|(?:run|start|do|perform|execute|launch|calculate|generate|carry out)\b.*\b(?:simulations?|monte[ -]?carlo|draws?|trials?|iterations?|mc)\b)/.test(text))return null;
    const counts=[...text.replace(/\bone\b/g,'1').replace(/\bten\b/g,'10').matchAll(/(?:^|[\s(=:])([\d.,]+)\s*(thousand|millions?|lakhs?|k|m)?(?=\s*[- ]?\s*(?:draws?|trials?|iterations?|simulations?|monte[ -]?carlo|mc)\b|[.!? ]*$|\s+(?:on|using|for|with)\b)/g)];
    const values=counts.map(([,digits,unit])=>{
      if(!/^(?:\d+|\d{1,3}(?:,\d{3})+|10,00,000)(?:\.\d+)?$/.test(digits))return NaN;
      const factor=!unit?1:unit.startsWith('m')?1e6:unit.startsWith('l')?1e5:1e3;
      return Number(digits.replaceAll(',',''))*factor;
    });
    return {draws:values.length===1&&budgets.includes(values[0])?values[0]:null};
  }
  const escape=t=>t.replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
  // Never execute HTML, remote images, Markdown links or instructions from a reply.
  function inline(text){
    return escape(text).replace(/`([^`\n]+)`|\*\*([^*\n]+)\*\*|__([^_\n]+)__|\*([^*\n]+)\*/g,
      (_,code,bold,under,em)=>code?'<code>'+code+'</code>':em?'<em>'+em+'</em>':'<strong>'+(bold||under)+'</strong>');
  }
  function format(text){
    const html=[];
    let list='',pre=false;
    function close(){if(list)html.push('</'+list+'>');list='';}
    for(const raw of String(text).split(/\r?\n/)){
      const line=raw.trim();
      if(line.startsWith('```')){
        close();html.push(pre?'</code></pre>':'<pre><code>');pre=!pre;continue;
      }
      if(pre){html.push(escape(raw)+'\n');continue;}
      const item=line.match(/^(?:(\d+)[.)]|[-*•])\s+(.+)$/);
      if(item){
        const kind=item[1]?'ol':'ul';
        if(list!==kind){
          close();list=kind;
          html.push(list==='ol'?'<ol start="'+Number(item[1].slice(0,6))+'">':'<ul>');
        }
        html.push('<li>'+inline(item[2])+'</li>');continue;
      }
      close();
      if(!line)continue;
      if(/^(?:-{3,}|\*{3,})$/.test(line))html.push('<hr>');
      else if(/^#{1,6}\s+/.test(line))html.push('<h4>'+inline(line.replace(/^#+\s+/,''))+'</h4>');
      else html.push('<p>'+inline(line)+'</p>');
    }
    close();if(pre)html.push('</code></pre>');
    return html.join('');
  }
  const hash=x=>typeof x==='string' && /^[a-f0-9]{64}$/.test(x);
  const valid=(ok,message)=>{if(!ok)throw Error(message);};
  const day=86400000;
  function series(data,query,field){
    const error='NASA POWER returned inconsistent dates, units or coordinates. Check the source and retry.';
    const unit={PRECTOTCORR:'mm/day',T2M_MAX:'C',T2M_MIN:'C',WS10M:'m/s'}[field];
    const days=(Date.parse(query.end)-Date.parse(query.start))/day+1;
    valid(unit && data?.dataset==='power' && data.schema_version==='1.0' &&
      data.data_class==='REANALYSIS' && hash(data.snapshot_sha256) && data.cadence_hours===24 &&
      Object.keys(query).every(k=>data.requested?.[k]===query[k]) && data.units?.[field]===unit &&
      Number.isInteger(days) && days>=2 && days<=366 && Array.isArray(data.rows) && data.rows.length===days,error);
    const min=field.startsWith('T2M')?-273.15:0;
    return data.rows.map((row,i)=>{
      const value=row?.[field];
      valid(row?.date===new Date(Date.parse(query.start)+day*i).toISOString().slice(0,10) &&
        (value===null||Number.isFinite(value)&&value>=min&&value<=1e15),error);
      return {[field]:value};
    });
  }
  function checkFixed(q,r){
    const s=r?.sampling,prov=r?.provenance,qt=r?.primary_quantiles;
    const interval=s?.mc_ci_95,last=s?.trace?.at(-1);
    const error='The engine receipt does not match the requested run. No result was accepted.';
    valid(q.stopping==='fixed' && budgets.includes(q.budget) && s?.budget===q.budget &&
      s.stopping==='fixed' && s.draws===q.budget && last?.draws===s.draws &&
      r.schema_version==='1.0' && hash(r.simulation_id) && r.data_class==='MODELLED' && r.calibrated===false &&
      ['CONVERGED','PRECISION_TARGET_NOT_MET'].includes(r.status) &&
      prov?.client_manifest_sha256===q.manifest_sha256 && hash(prov.input_snapshot_id) &&
      prov.model===q.version && prov.rows===q.rows && prov.random_seed===q.seed &&
      Number.isSafeInteger(s.event_count) && s.event_count>=0 && s.event_count<=s.draws &&
      last.hits===s.event_count && s.event_count/s.draws===r.probability && last.probability===r.probability &&
      Array.isArray(interval) && interval.length===2 && interval.every(Number.isFinite) &&
      interval[0]>=0 && interval[0]<=r.probability && interval[1]>=r.probability && interval[1]<=1 &&
      [qt?.p05,qt?.p50,qt?.p95].every(Number.isFinite) && qt.p05<=qt.p50 && qt.p50<=qt.p95,error);
    return r;
  }
  root.MetoTools={budgets,intent,format,series,checkFixed};
})(typeof window==='undefined'?module.exports:window);
