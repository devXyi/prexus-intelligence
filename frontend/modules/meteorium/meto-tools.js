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
    return {draws:values.length&&values.every(v=>v===values[0])&&budgets.includes(values[0])?values[0]:null};
  }
  // Parse only the native public-history action. Unknown clauses never authorize execution.
  function parameters(message, today=new Date().toISOString().slice(0,10)){
    const task=intent(message);
    if(!task)return null;
    const input=message.toLowerCase().trim();
    let rest=input;
    const values={},conflicts=new Set();
    const put=(key,value)=>{
      if(conflicts.has(key))return;
      if(Object.hasOwn(values,key)&&values[key]!==value){delete values[key];conflicts.add(key);}
      else values[key]=value;
    };
    const take=(pattern,fn)=>{rest=rest.replace(pattern,(...args)=>{fn(...args);return ' ';});};
    const number='([-+]?(?:\\d+(?:\\.\\d+)?|\\.\\d+))';
    take(new RegExp('\\b(?:latitude|lat)\\s*[:=]?\\s*'+number+'(?![\\d.])','g'),(_,v)=>put('lat',Number(v)));
    take(new RegExp('\\b(?:longitude|lon|lng)\\s*[:=]?\\s*'+number+'(?![\\d.])','g'),(_,v)=>put('lon',Number(v)));
    take(/\b(?:from|between|start(?: date)?)\s*[:=]?\s*(\d{4}-\d{2}-\d{2})\s*(?:to|and|through|until|end(?: date)?\s*[:=]?)\s*(\d{4}-\d{2}-\d{2})\b/g,(_,a,b)=>{put('from',a);put('to',b);});
    take(/\b(?:start(?: date)?|from)\s*[:=]?\s*(\d{4}-\d{2}-\d{2})\b/g,(_,a)=>put('from',a));
    take(/\b(?:end(?: date)?|to|through|until)\s*[:=]?\s*(\d{4}-\d{2}-\d{2})\b/g,(_,a)=>put('to',a));
    take(/\bnasa\s+power\b/g,()=>put('source','power'));
    take(/\b(?:daily\s+)?(?:rainfall|precipitation|prectotcorr)\b/g,()=>put('metric','PRECTOTCORR'));
    take(/\b(?:daily\s+)?(?:maximum temperature|high temperature|daily high|t2m_max)\b/g,()=>put('metric','T2M_MAX'));
    take(/\b(?:daily\s+)?(?:minimum temperature|low temperature|daily low|t2m_min)\b/g,()=>put('metric','T2M_MIN'));
    take(/\b(?:daily\s+)?(?:wind speed(?: at 10\s*m)?|ws10m)\b/g,()=>put('metric','WS10M'));
    // Consume comparison and its unit together; inclusive operators are not supported.
    take(new RegExp('\\b(?:greater than|above|exceeds?|over|less than|below|under)\\s*'+number+'\\s*(mm(?:/day)?|°c|deg(?:rees)?\\s*c|celsius|m/s)?(?![\\d.])|([<>])(?![=])\\s*'+number+'\\s*(mm(?:/day)?|°c|deg(?:rees)?\\s*c|celsius|m/s)?(?![\\d.])','g'),
      (whole,a,u,op,b,w)=>{put('comparison',op?(op==='>'?'gt':'lt'):/^(?:less|below|under)/.test(whole)?'lt':'gt');put('limit',Number(a??b));if(u||w)put('unit',(u||w).startsWith('mm')?'mm':(u||w)==='m/s'?'m/s':'C');});
    take(/\b(one|\d+)\s*(?:daily\s+)?(?:records?|days?)\s*(?:per|\/)\s*(?:trial|draw|simulation)\b/g,(_,v)=>put('periods',v==='one'?1:Number(v)));
    take(/\b(?:records? per trial|periods)\s*[:=]\s*(\d+)\b/g,(_,v)=>put('periods',Number(v)));
    take(/\b(?:aggregate|aggregation|reducer)\s*[:=]?\s*(sum|mean|average|max(?:imum)?|min(?:imum)?)\b/g,(_,v)=>put('reducer',v==='average'?'mean':v==='maximum'?'max':v==='minimum'?'min':v));
    take(/\b(sum|mean|average|maximum|minimum)\s+of\s+(?:the\s+)?(?:records|days)\b/g,(_,v)=>put('reducer',v==='average'?'mean':v==='maximum'?'max':v==='minimum'?'min':v));
    // Repeated identical counts are fine; intent() rejects competing counts.
    take(/\b(?:one|ten|\d[\d,.]*)\s*(?:thousand|millions?|lakhs?|k|m)?\s*-?\s*(?=(?:monte[ -]?carlo\s+)?(?:draws?|trials?|iterations?|simulations?|mc)\b)/g,()=>{});
    if(task.draws)values.budget=task.draws;
    if(values.periods===1&&!values.reducer&&!conflicts.has('reducer'))values.reducer='mean'; // identity for a single scalar
    const actualDate=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v&&v>='1981-01-01'&&v<today;
    const validField={
      source:v=>v==='power',budget:v=>budgets.includes(v),lat:v=>Number.isFinite(v)&&Math.abs(v)<=90,
      lon:v=>Number.isFinite(v)&&Math.abs(v)<=180,from:actualDate,to:actualDate,
      metric:v=>['PRECTOTCORR','T2M_MAX','T2M_MIN','WS10M'].includes(v),
      periods:v=>Number.isInteger(v)&&v>=1&&v<=31,reducer:v=>['sum','mean','max','min'].includes(v),
      comparison:v=>['gt','lt'].includes(v),limit:v=>Number.isFinite(v)&&Math.abs(v)<=1e15
    };
    for(const [key,check] of Object.entries(validField))if(!check(values[key]))delete values[key];
    const missing=Object.keys(validField).filter(key=>!Object.hasOwn(values,key));
    const issues=[];
    if(conflicts.size)issues.push('Conflicting '+[...conflicts].join(', '));
    if(values.from&&values.to){const span=(Date.parse(values.to)-Date.parse(values.from))/86400000;if(span<1||span>365)issues.push('Choose 2–366 complete UTC days');}
    const unit={PRECTOTCORR:'mm',T2M_MAX:'C',T2M_MIN:'C',WS10M:'m/s'}[values.metric];
    if(values.unit&&unit&&values.unit!==unit){issues.push('Threshold unit does not match measure');delete values.limit;if(!missing.includes('limit'))missing.push('limit');}
    if(!values.unit&&!missing.includes('limit'))issues.push('Confirm threshold unit');
    if(values.reducer==='sum'&&values.metric&&values.metric!=='PRECTOTCORR'){issues.push('Sum is not supported for this public measure');delete values.reducer;if(!missing.includes('reducer'))missing.push('reducer');}
    // Restrict automatic execution to understood clauses; e.g. flood, thunder,
    // forecasting, alternative events, negation or extra units require review.
    rest=rest.replace(/\bexclude all subsequent data\b/g,' ').replace(/\b(?:exactly|run|simulate|simulation|simulations|monte[ -]?carlo|draws?|trials?|iterations?|mc|historical|history|data|using|use|with|at|and|on|for|of|the|a|an|please|pls|kindly|meto|ai|hey|could|would|can|will|you|start|do|perform|execute|launch|calculate|generate|carry out)\b/g,' ').replace(/[\s,;.!?]+/g,'');
    if(rest)issues.push('Review unsupported or ambiguous instructions');
    return {values,missing,issues,complete:missing.length===0&&issues.length===0};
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
  root.MetoTools={budgets,intent,parameters,format,series,checkFixed};
})(typeof window==='undefined'?module.exports:window);
