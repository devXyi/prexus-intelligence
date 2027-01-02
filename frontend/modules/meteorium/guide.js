/* A shared, replayable guide. Its only actions are local navigation and selection. */
(function(){
  'use strict';
  const $=id=>document.getElementById(id);
  const mapPage=!!$('globe-view'),demo=!!window.METEORIUM_DEMO;
  const pages=[
    ['start','Start here','Explore your first site',
      'An asset is a real place you want to monitor, such as a warehouse, farm or power plant. You can explore a location without creating a record.',
      [mapPage?'Choose Try Mumbai below to move the map to a public reference point. This skips typing coordinates.':'On the map, search for Mumbai to explore a public reference point without typing coordinates.',
       demo?'Choose Add asset, check the prefilled details and confirm with Add to demo.':'Select Signals to review the coordinates. Check location sends those coordinates to external providers.',
       demo?'Open Overview to see the updated sample portfolio. Choose a site to return to the map.':'To keep a site, return to the map and use Add asset. Give it a name and verify the pin before saving.'],
      demo?'Demo mode uses sample assets and alerts. Changes disappear on reload. Live climate checks and AI requests are off.':'Selecting a point on the local map does not save a record or start a climate check.'],
    ['globe','Map','Find a location',
      'Use the map to explore a site, check its coordinates and decide whether to save it.',
      ['Search a saved name, one of the listed cities or two decimal coordinates. Enter latitude first, then longitude, separated by a comma.',
       'Drag to rotate. Scroll, pinch or press + and − to zoom. Reset returns to India. Focus mode hides other controls.',
       'Select a pin to reopen a saved asset. Accent dots are assets on the local map. Orange dots show thermal detections. Satellite uses its own risk colors.'],
      'The local globe shows terrain. The flat map shows approximate coasts. Satellite imagery loads from an external service. Address lookup sends the point to OpenStreetMap.'],
    ['portfolio','Assets','Save and find your sites',
      'Assets lists registered sites, their reported values and any scores on file. A new site can be unassessed.',
      ['Choose Add asset, enter a recognizable name and select a point on the map or enter coordinates. Negative values mean south or west.',
       'Address, type, country and valuation are optional. IND is the three-letter code for India. Enter 0.5 for a site worth 500,000 US dollars.',
       'Confirm the location and save. Use View on map to find it again. A positive valuation is required for the site simulator.'],
      'Saving a location does not calculate a score. A dash means a value was not supplied or cannot be verified.'],
    ['desk','Climate workspace','Hand over a repeatable task',
      'Use Workspace on the map to build a study or prepare a handover. Your work category sets a starting point. Change it in Profile & settings.',
      ['Select a site on the map and choose Add to workspace. You can also load a site CSV. Never enter borrower details.',
       'For a branch or shift brief, set your own threshold and confirm the points. For a rainfall study, use NASA POWER or upload one station record. For a local raster, confirm the grid coordinates and units.',
       'Select a layer to inspect values. Forecast cells represent samples only. Save the plan to rerun it and save the evidence to preserve this run.'],
      'A blank part of a weather layer has no mapped value. The solar layer models the angle of the Sun, independent of cloud and air temperature.'],
    ['watch','Branch watch','Which branches still need a call?',
      'In the map menu, open Branch watch. Use a register of public test sites, or open it directly from a forecast brief.',
      ['Import site,lgd,inr with distinct labels and official LGD district codes. Leave unknown amounts blank.',
       'Check districts to request recent NDMA Sachet bulletins. Read the original and check for changes. A partial batch cannot rule out other warnings.',
       'Select a branch, add an owner, due time in IST and a note. Save the handover before leaving. Open that file on the next shift and refresh the evidence.'],
      'Only recorded notes travel with the file. Assignments are local and do not notify anyone. A balance is not a loss estimate.'],
    ['review','Forecast review','Compare two forecast models',
      'A crossing means a model reached your threshold. It is a reason to look at the site. It does not measure damage or event probability.',
      ['Choose up to five public sites or enter a point. Verify coordinates. Your rule applies to every site selected.',
       'Rain covers complete six-hour periods. Temperature is sampled at the times shown. Check UTC times, coverage and each grid distance.',
       'Save evidence before expiry. After the forecast period ends, enter matching observations locally to see errors, hits, misses and false alarms.'],
      'Two models can share errors. Missing evidence cannot establish that a site is clear. Use official warnings and local checks for decisions.'],
    ['signals','Signals','Check weather and fire detections',
      'Signals checks a public location for satellite detections, weather forecasts and historical conditions.',
      ['Select a site or use the coordinates from the map. Review them before choosing Check location.',
       'Read the source, time and coverage alongside each result. A model forecast describes possible future conditions. Reanalysis reconstructs past conditions.',
       'Checks refresh while the page is visible. Remove a location to stop checking it. Export available evidence when you need a record.'],
      'Partial means coverage is incomplete. Stale means evidence has expired. A clear scan cannot rule out a fire.'],
    ['dashboard','Overview','Read the portfolio summary',
      'Overview brings together saved sites, reported value, recorded risk scores and alerts.',
      ['Check how many sites have valid coordinates. Only reported valuations contribute to the total.',
       'Physical risk relates to hazards such as heat or floods. Transition risk relates to changes in policy, markets or technology. Composite is the combined score on record.',
       'The weighted score gives more influence to higher-value sites with a score. Filter the register by band or name, then choose a row to locate it.'],
      'A 60% stored score is a rating. It does not mean a 60% chance of damage. Unassessed sites have no usable score.'],
    ['alerts','Alerts','Review an alert',
      'Alerts lists records linked to assets. Use severity to prioritize review and check the evidence before acting.',
      ['Read the asset, message, source and timestamp. The alert score belongs to that record.',
       'Open View on map to confirm the location. Use Signals to check current coverage separately.',
       'An empty list means no alerts were returned. An unavailable feed means coverage is unknown.'],
      'These records do not replace current local warnings or emergency services.'],
    ['sim','Site simulator','Test one hypothetical event',
      'Use the simulator for a single valued site. It illustrates what might happen under your assumptions.',
      ['Choose a saved asset with a reported value, then pick flood, fire, heat or drought.',
       'Adjust the scenario year, intensity and duration. The year affects the scenario while map evidence keeps its original time.',
       'Run the simulation. Compare losses as you vary one input at a time. Review the assumptions and any limitations shown.'],
      'These estimates are illustrative. The simulator does not establish the probability of a real event.'],
    ['plan','Company Monte Carlo','Model a loss across sites',
      'Monte Carlo runs many trials of an event you define. It estimates possible losses if that event occurs.',
      ['Save a company name in Profile and register at least one asset. Name the event, set the valuation date, choose INR or USD and document your assumptions.',
       'Use full currency units here. For each affected site, enter replacement cost and damage percentages from minimum to most likely to maximum. Include lost margin, outage days and insurance terms.',
       'Choose common severity to align damage percentiles across sites or independent draws to sample separately. Save inputs or choose Save & run.'],
      'The median is the middle result. About 95% of simulated losses fall at or below P95. The model does not estimate how often the event occurs.'],
    ['lab','Data lab','Run a scenario from records',
      'Data lab samples numeric records. Choose this workflow for observed values or historical series.',
      ['Import a table with column names, choose Public history for one location, or use Match by date to pair a daily metric with a public series. Forecasts are for context.',
       'Choose the measure and units. Check missing codes, duplicates and how many rows were excluded. Review the exact event rule and records per trial.',
       'Adaptive runs can finish early when the sampling target is met. Fixed runs use every draw. Review the sharing notice before running and save the replay JSON privately.'],
      'More trials reduce sampling noise. They cannot correct biased data, incompatible units or missing observations.'],
    ['history','Run history','Revisit a company run',
      'Run history keeps saved company simulations organized by revision.',
      ['Choose a revision by scenario and date. Read the assumptions, valuation date and currency.',
       'Compare mean retained loss, median, the 95th percentile and the average of the worst 5% of trials.',
       'Use these inputs to prepare a new scenario, or download the JSON record for review. Keep the seed and input order fixed for repeatability.'],
      'Data lab uses separate replay files. It does not add company runs to this history.'],
    ['chat','Meto AI','Ask a question or run Monte Carlo',
      demo?'Sign in for model chat and Monte Carlo. Both are off in the test environment.':'Model chat answers questions. Run Monte Carlo opens Meteorium’s numerical engine.',
      ['For questions, check the provider before typing. Only share information approved for that provider.',
       'For a simulation, choose Run Monte Carlo or type “Run 1m draws”. Set a public point and period for NASA POWER or paste numeric records. The Mumbai example uses historical rainfall.',
       'Preview the event and exclusions. Approve the run to see the trial count and sampling interval in chat. Save the replay file privately and reopen it in Data lab.'],
      'Simulation commands and receipts stay out of model messages. The interval measures sampling noise. It cannot establish real-world forecast accuracy.'],
    ['sources','Data sources','Check what is available',
      'Review coverage for the locations checked in Signals. The status can differ across providers.',
      ['NASA FIRMS identifies thermal anomalies from satellites. Detections can have several causes.',
       'Open-Meteo supplies model forecasts. ERA5 supplies historical reanalysis when enabled.',
       'If a source is unchecked, start a location check in Signals. Inspect Source evidence for time, quality and attribution.'],
      'A provider listed here may have no data for your chosen time or location.'],
    ['pipeline','Processing pipeline','Follow a reading to the dashboard',
      'The pipeline explains the system design, from data providers to the dashboard.',
      ['Acquisition checks incoming responses. Storage retains records according to the deployment.',
       'Geospatial processing relates records to locations. Features summarize available indicators for analysis.',
       'Models use data and assumptions. The gateway delivers results to authorized users.'],
      'This diagram describes the architecture. Use Data sources to check actual coverage.'],
    ['profile','Account & agent','Manage access and preferences',
      'Open the menu for Profile & settings, My agent, personal key options and sign out.',
      ['Profile holds your name, company and account details. Your role determines which actions are available.',
       'My agent lets you choose a provider, model and instructions. Only enter credentials in the designated key field. Never paste keys into chat.',
       'Open Appearance settings to change theme, accent, font or size. Preview the changes and choose Save to use them in this browser.'],
      'Demo has no account tools. Sign in with an authorized account for company analysis, data imports and provider settings.'],
    ['keys','Shortcuts','Use the map with a keyboard',
      'On the dashboard, press ? to reopen this guide. When editing a field, shortcuts stay out of the way.',
      ['Press / to search for a location. Press the down arrow to enter the results and Enter to choose one.',
       'Tab to the map. Use arrow keys to pan, + or − to zoom and Enter to select the centre.',
       'F toggles focus mode. Escape closes an open dialog, clears a selection or exits focus mode.'],
      'The globe respects the reduced motion preference on your device.']
  ];
  const node=(tag,content,cls)=>{
    const el=document.createElement(tag);el.textContent=content;if(cls)el.className=cls;return el;
  };
  const wrapper=document.createElement('template');
  wrapper.innerHTML=`<dialog id="handbook" aria-labelledby="guide-title">
  <div class="guide-bar"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 6Q8 3 2 4v15q6-1 10 2 4-3 10-2V4q-6-1-10 2v15"/></svg><h2 id="guide-title">Beginner guide</h2><button class="close" id="guide-close" aria-label="Close guide">×</button></div>
  <div class="guide-layout">
    <div id="guide-sections" aria-label="Guide sections"></div>
    <article id="guide-page" aria-live="polite" tabindex="-1"></article>
  </div>
  <div class="guide-footer"><button id="guide-prev" class="tool">Back</button><span id="guide-step"></span><button id="guide-next" class="tool primary">Next</button></div>
</dialog>`;
  const dialog=wrapper.content.firstElementChild;
  document.body.appendChild(dialog);
  const list=$('guide-sections'),page=$('guide-page');
  const introKey='meteorium.intro.v1.'+(demo?'demo':'workspace');
  let index=0;
  function hideIntro(){
    if(!mapPage)return;
    $('first-visit').hidden=$('mobile-guide').hidden=true;
    try{localStorage.setItem(introKey,'done');}catch(_){}
  }
  if(mapPage){
    // Production onboarding is governed by the saved account category, not a second browser-local welcome.
    // Keep the guide available on demand; only local developer previews show the introductory card.
    let hidden=!demo;
    if(demo)try{hidden=localStorage.getItem(introKey)==='done';}catch(_){}
    $('first-visit').hidden=$('mobile-guide').hidden=hidden;
    $('dismiss-intro').onclick=hideIntro;
  }
  const shortcuts={
    watch:['Open Branch watch',()=>window.MeteoriumWatch.open()],
    desk:['Open workspace',()=>$('desk-open').click()],
    start:['Try Mumbai',()=>window.mapWorkspace.inspect({lat:19.076,lon:72.8777,city:'Mumbai',country:'India',cc:'IND',description:'India · Verify the exact site before saving.'})],
    sim:['Open simulator',()=>$('open-sim').click()],
    chat:['Open Meto AI',()=>$('chat-tab').click()],
    profile:['Open appearance',()=>document.querySelector('[data-appearance]').click()]
  };
  const links={review:'review.html?demo='+(demo?'1':'0'),plan:'company.html#plan',lab:'lab.html',history:'company.html#history'};
  function display(i){
    index=i;
    const [key,title,heading,lead,items,note]=pages[i];
    for(const [j,b] of Array.from(list.children).entries()){
      if(i===j)b.setAttribute('aria-current','step');else b.removeAttribute('aria-current');
    }
    const steps=node('ol','');
    for(const item of items)steps.append(node('li',item));
    page.replaceChildren(node('h3',heading),node('p',lead),steps,node('p',note,'guide-note'));
    if(mapPage && key!=='keys'){
      if(links[key]){
        if(!demo || key==='review'){
          const a=node('a','Open '+title+' ↗','guide-go');a.href=links[key];page.append(a);
        }else page.append(node('small','Available after sign-in with the appropriate access.'));
      }else{
        const [label,act]=shortcuts[key]||['Open '+title,()=>navigate(key)];
        const go=node('button',label+' →','guide-go');
        go.onclick=()=>{dialog.close();act();};page.append(go);
      }
    }
    $('guide-prev').disabled=i===0;
    $('guide-step').textContent=(i+1)+' of '+pages.length;
    $('guide-next').textContent=i===pages.length-1?'Finish':'Next';
    page.scrollTop=0;
    list.children[i].scrollIntoView({block:'nearest',inline:'nearest'});
  }
  for(const [i,entry] of pages.entries()){
    const b=node('button',entry[1]);b.onclick=()=>display(i);list.appendChild(b);
  }
  function open(topic){
    if(!topic){
      if(mapPage){
        topic=!$('rpanel').hidden?($('assistant').hidden?'sim':'chat'):
          STATE.view==='globe'?'start':STATE.view;
      }else topic=$('review')?'review':$('lab')?'lab':location.hash.slice(1).split('/')[0]||'plan';
    }
    if(topic==='agent')topic='profile';
    if(topic==='run')topic='history';
    dialog.showModal();
    display(Math.max(0,pages.findIndex(p=>p[0]===topic)));
    $('guide-close').focus({preventScroll:true});
  }
  $('guide-close').onclick=()=>dialog.close();
  $('guide-prev').onclick=()=>display(index-1);
  $('guide-next').onclick=()=>{
    if(index===pages.length-1){hideIntro();dialog.close();}
    else display(index+1);
  };
  document.addEventListener('click',e=>{
    const b=e.target.closest('[data-guide]');if(b)open(b.dataset.guide);
  });
  function explain(key,panel){
    if(!panel || key==='dashboard' || (demo && ['signals','sources'].includes(key)))return;
    const entry=pages.find(p=>p[0]===key);if(!entry)return;
    const bar=node('div','','view-intro'),help=node('button','Read guide','inline-help');
    help.dataset.guide=key;
    bar.append(node('p',entry[3]),help);panel.prepend(bar);
  }
  window.MeteoriumGuide={open,explain};
})();
