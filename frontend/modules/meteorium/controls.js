/* Meteorium interactions. Selection is in geographical space, never a screen coordinate. */
(function(){
  'use strict';
  const $=id=>document.getElementById(id);
  const api=window.mapWorkspace={};
  const map=$('globe-container'), pin=$('drop-marker'), card=$('selection'), search=$('find-site');
  const drawer=$('rpanel'), menu=$('tools'), modal=$('add-modal');
  let selected, timer, pendingStyle=0, library, lookupAfter=0, savedDraft=false;
  const labels=new Map();
  const digits=n=>Number(n.toFixed(6));
  const coords=p=>digits(p.lat)+', '+digits(p.lon);
  function toast(msg){
    const el=$('map-toast');
    el.textContent=msg; el.hidden=false;
    clearTimeout(timer);timer=setTimeout(()=>el.hidden=true,3400);
  }
  function tools(open){
    menu.hidden=!open;
    $('menu-toggle').setAttribute('aria-expanded',String(open));
  }
  function panel(mode){
    tools(false);
    drawer.hidden=!mode;
    $('open-chat').setAttribute('aria-expanded',String(!!mode));
    $('assistant').hidden=mode!=='chat';
    $('simulator').hidden=mode!=='sim';
    $('chat-tab').setAttribute('aria-pressed',String(mode==='chat'));
    $('sim-tab').setAttribute('aria-pressed',String(mode==='sim'));
    if(mode){
      if(mode==='chat' && !$('ai-input').disabled)$('ai-input').focus();
      else $(mode+'-tab').focus();
    }
  }
  function closeSearch(){
    $('search-results').hidden=true;
    search.setAttribute('aria-expanded','false');
  }
  window.closeMeteoDrawer=()=>{
    tools(false);panel(null);closeSearch();
    document.body.classList.remove('focus-map');
    $('focus-map').setAttribute('aria-pressed','false');
  };
  $('menu-toggle').onclick=()=>tools(menu.hidden);
  $('open-chat').onclick=()=>panel(drawer.hidden || $('assistant').hidden?'chat':null);
  $('chat-tab').onclick=()=>panel('chat');
  $('open-sim').onclick=$('sim-tab').onclick=()=>panel('sim');
  $('close-tools').onclick=()=>{panel(null);$('open-chat').focus();};
  document.addEventListener('click',e=>{
    if(e.target.closest('[data-guide],[data-appearance]'))tools(false);
  });
  $('demo-flag').hidden=!window.METEORIUM_DEMO;
  $('personal-menu').hidden=window.METEORIUM_DEMO;
  $('logout').hidden=window.METEORIUM_DEMO;
  $('logout').onclick=()=>{localStorage.removeItem('prx_demo');handleExpired();};
  document.querySelectorAll('.suggestions button:not(#mc-open)').forEach(b=>b.onclick=()=>{
    if($('ai-input').disabled)return;
    $('ai-input').value=b.textContent;$('ai-input').focus();
  });
  if(window.METEORIUM_DEMO){
    $('modal-submit').textContent='Add to demo';
    $('save-note').textContent='Demo only. Enter a name and confirm your location. This site disappears on reload.';
    $('first-visit').querySelector('p').textContent='Pick a sample asset or select a point on the globe. Demo changes disappear when you reload.';
    document.querySelector('.suggestions').hidden=true;
    $('simulator').classList.add('example');
    window.addEventListener('load',()=>{
      const horizon=$('mxd');
      if(horizon)$('simulator').appendChild(horizon);
    });
  }

  function positionPin(){
    const g=STATE.globe;
    const camera=$('map-coordinates');
    camera.hidden=!g?.canvas;
    if(g?.canvas){
      const axis=(v,pos,neg)=>Math.abs(v).toFixed(2)+'° '+(v<0?neg:pos);
      camera.textContent=axis(g.lat,'N','S')+'   '+axis(g.lon,'E','W');
    }
    if(!selected || selected.asset || !g){pin.hidden=true;return;}
    const xy=g.point(selected);
    const visible=xy && xy[0]>=0 && xy[0]<=map.clientWidth && xy[1]>=0 && xy[1]<=map.clientHeight;
    pin.hidden=!visible;
    if(visible){
      pin.style.left=xy[0]+'px';pin.style.top=xy[1]+'px';
      card.classList.toggle('opposite',(map.clientWidth<=840 || xy[0]<map.clientWidth/2) && xy[1]>map.clientHeight/2);
    }
  }
  function markSelection(){
    for(const row of $('site-list').querySelectorAll('button')){
      row.setAttribute('aria-pressed',String(!!selected?.asset && row.dataset.site===String(selected.asset.id)));
    }
  }
  function clear(){
    selected=null;pin.hidden=card.hidden=true;$('map-hint').hidden=false;
    card.classList.remove('opposite');markSelection();
  }
  function select(p){
    if(!p || !Number.isFinite(p.lat)|| !Number.isFinite(p.lon) || Math.abs(p.lat)>90 || Math.abs(p.lon)>180)return;
    closeSearch();
    selected=p;
    markSelection();
    $('selection-kind').textContent=p.asset?'Saved asset':p.city?'City centre · Approximate':'Map point · Unsaved';
    const score=$('selected-score');
    score.hidden=!p.asset;
    if(p.asset){
      score.textContent=Number.isFinite(p.asset.cr)?'Stored score  '+pct(p.asset.cr)+' · '+rl(p.asset.cr).toLowerCase():'Unassessed · No stored score';
    }
    if(!window.matchMedia('(prefers-reduced-motion: reduce)').matches){
      card.animate?.([{opacity:.6,translate:'0 6px'},{opacity:1,translate:'0 0'}],{duration:180});
    }
    document.dispatchEvent(new CustomEvent('meteorium-point',{detail:{lat:p.lat,lon:p.lon}}));
    $('selection-title').textContent=p.asset?.name || p.city || 'Selected location';
    $('where').textContent=p.address || p.description || '';
    $('copy-point').textContent=coords(p)+'  ·  Copy';
    $('resolve-location').hidden=!!p.asset || !!p.address;
    $('resolve-location').disabled=false;
    $('resolve-location').textContent='Look up address via OpenStreetMap';
    $('pin-add').textContent=p.asset?'Simulate':'+ Add asset';
    $('point-signals').hidden=window.METEORIUM_DEMO;
    card.hidden=false;
    $('map-hint').hidden=true;
    positionPin();
  }
  function chooseAsset(a){
    STATE.simTarget=a;
    updateSimTarget();
    select({lat:a.lat,lon:a.lon,asset:a,address:a.address,
      description:[a.type,a.country,a.val>0?usd(a.val):''].filter(Boolean).join(' · ')});
  }
  api.locate=function(asset){
    if(!asset || !Number.isFinite(asset.lat) || !Number.isFinite(asset.lon)){
      if (STATE.view!=='globe')navigate('globe');
      toast('No valid coordinates saved for this asset.');
      return;
    }
    navigate('globe');
    chooseAsset(asset);
    STATE.globe?.flyToAsset(asset,1100000);
  };
  $('content').addEventListener('click',event=>{
    const button=event.target.closest('button[data-locate]');
    if(!button)return;
    const asset=ASSETS.find(a=>String(a.id)===button.dataset.locate);
    if(!asset){
      button.textContent='Asset unavailable';button.disabled=true;
      return;
    }
    api.locate(asset);
  });
  $('clear-selection').onclick=clear;
  $('copy-point').onclick=async()=>{
    try{await navigator.clipboard.writeText(coords(selected));toast('Coordinates copied');}
    catch(_){toast('Clipboard unavailable. Select the coordinates to copy.');}
  };
  $('resolve-location').onclick=async function(){
    const p=selected;
    if(!p || p.asset)return;
    const key=coords(p);
    if(!labels.has(key) && Date.now()<lookupAfter){toast('Wait a moment before another lookup.');return;}
    this.disabled=true;
    this.textContent='Looking up location…';
    try{
      if(!labels.has(key)){
        lookupAfter=Date.now()+1200;
        const params=new URLSearchParams({format:'jsonv2',lat:digits(p.lat),lon:digits(p.lon),addressdetails:1,zoom:18});
        const res=await fetch('https://nominatim.openstreetmap.org/reverse?'+params,{signal:AbortSignal.timeout(8500),credentials:'omit'});
        if(!res.ok)throw Error();
        const data=await res.json();
        if(!data.display_name)throw Error();
        labels.set(key,data);
      }
      if(p!==selected)return;
      const data=labels.get(key);
      p.address=data.display_name.slice(0,500);
      p.country=data.address?.country || '';
      select(p);
      const credit=document.createElement('a');
      credit.href='https://www.openstreetmap.org/copyright';
      credit.textContent=' © OpenStreetMap contributors';
      credit.target='_blank';credit.rel='noopener';
      $('where').appendChild(credit);
    }catch(_){
      if(selected===p){
        this.disabled=false;this.textContent='Retry OpenStreetMap lookup';
        $('where').textContent='No address available. You can save this point or type a label.';
      }
    }
  };
  $('point-signals').onclick=()=>{
    if(!selected)return;
    navigate('signals');
    if($('tm-lat')){
      const index=selected.asset?ASSETS.findIndex(a=>a.id===selected.asset.id):-1;
      if(index>=0){
        $('tm-asset').value=String(index);
        $('tm-asset').dispatchEvent(new Event('change'));
      }else{
        $('tm-lat').value=digits(selected.lat);
        $('tm-lon').value=digits(selected.lon);
      }
      $('tm-check').focus();
    }
  };
  $('point-desk').onclick=()=>{
    if(selected && window.MeteoriumDesk?.addPoint(selected))clear();
  };
  $('point-zoom').onclick=()=>{if(selected)STATE.globe?.flyToAsset(selected,15000);};
  $('pin-add').onclick=()=>selected?.asset?panel('sim'):api.add(selected);
  pin.onclick=()=>api.add(selected);
  $('globe-add-btn').onclick=()=>api.add(selected?.asset?null:selected);
  api.add=function(p){
    if(!savedDraft)resetModal();
    savedDraft=false;
    if(p){
      $('f-lat').value=digits(p.lat);$('f-lon').value=digits(p.lon);
      $('f-address').value=p.address||'';$('f-country').value=p.country||'';
      $('f-cc').value=p.cc||'';
      if(!$('f-name').value)$('f-name').value=(p.address?.split(',')[0]||p.city||'Site '+coords(p)).slice(0,120);
    }
    $('shell').inert=true;
    modal.classList.remove('hidden');
    $('f-name').focus();$('f-name').select();
  };
  api.resume=()=>{$('shell').inert=false;(!pin.hidden?pin:$('globe-add-btn')).focus();};
  api.saved=a=>{
    $('shell').inert=false;chooseAsset(a);
    toast(window.METEORIUM_DEMO?'Site added to this demo':'Asset saved');
  };
  $('pick-instead').onclick=()=>{
    if($('modal-submit').disabled)return;
    savedDraft=true;modal.classList.add('hidden');$('shell').inert=false;
    navigate('globe');clear();toast('Choose a point, then press +');
  };
  $('asset-form').oninvalid=()=>{$('asset-details').open=true;};
  $('asset-form').addEventListener('invalid',e=>{if($('asset-details').contains(e.target))$('asset-details').open=true;},true);

  // Reference locations are available locally, independent of asset access.
  // They are never inserted into an account or sent to a provider by search.
  const cities=[
    ['Mumbai',19.076,72.8777],['New Delhi',28.6139,77.209],['Lucknow',26.8467,80.9462],
    ['Bengaluru',12.9716,77.5946],['Chennai',13.0827,80.2707],['Kolkata',22.5726,88.3639],
    ['Hyderabad',17.385,78.4867],['Ahmedabad',23.0225,72.5714],['Pune',18.5204,73.8567],
    ['Kanpur',26.4499,80.3319],['Jaipur',26.9124,75.7873],['Varanasi',25.3176,82.9739]
  ].map(([city,lat,lon])=>({city,lat,lon,country:'India',cc:'IND',description:'India · Verify the exact site before saving.'}));
  function parsePair(q){
    const pair=q.match(/^([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*,\s*([+-]?(?:\d+(?:\.\d+)?|\.\d+))$/);
    return pair && Math.abs(+pair[1])<=90 && Math.abs(+pair[2])<=180 ?
      {lat:+pair[1],lon:+pair[2]}:null;
  }
  function focusPoint(p){
    select(p);
    if(STATE.globe?.setMode)STATE.globe.flyToAsset(p,0);
  }
  api.inspect=p=>{
    navigate('globe');select(p);STATE.globe?.flyToAsset(p,500000);
  };
  function row(out,item,isAsset){
    const button=document.createElement('button');
    button.className='location-row';
    const name=document.createElement('strong'),detail=document.createElement('small');
    name.textContent=isAsset?item.name:item.city||'Go to coordinates';
    detail.textContent=isAsset?[item.type,item.city||item.country].filter(Boolean).join(' · ')||item.id:coords(item);
    if(isAsset)button.dataset.site=String(item.id);
    if(!Number.isFinite(item.lat)||!Number.isFinite(item.lon)){
      detail.textContent='Coordinates unavailable';button.disabled=true;
    }
    button.append(name,detail);
    button.onclick=()=>{
      search.value='';closeSearch();
      if(isAsset)api.locate(item);
      else api.inspect({...item});
    };
    out.appendChild(button);
  }
  function listSites(){
    const out=$('site-list');
    out.replaceChildren();
    $('list-title').textContent=window.METEORIUM_DEMO?'Sample portfolio':'Saved assets';
    $('tb-assets').textContent=STATE.assetsLoaded?ASSETS.length+(ASSETS.length===1?' asset':' assets'):'Unavailable';
    if(!STATE.assetsLoaded){
      out.textContent='Asset list unavailable. ';
      const retry=document.createElement('button');
      retry.className='inline-help';retry.textContent='Retry';
      retry.onclick=()=>{retry.disabled=true;loadAssets(()=>{updateBadges();renderQuickList();});};
      out.appendChild(retry);
    }else if(!ASSETS.length){
      out.textContent='No sites saved. Choose a city below or select a map point, then use Add asset.';
    }else for(const a of ASSETS.slice(0,8))row(out,a,true);
    const examples=$('place-list');
    examples.replaceChildren();
    if(!ASSETS.length){
      const heading=document.createElement('h2');
      heading.textContent='Explore a city';examples.append(heading);
      for(const place of cities.slice(0,3))row(examples,place,false);
    }
    if(selected?.asset){
      const fresh=ASSETS.find(a=>a.id===selected.asset.id);
      if(fresh && Number.isFinite(fresh.lat) && Number.isFinite(fresh.lon))chooseAsset(fresh);
      else clear();
    }
    markSelection();
  }
  function results(){
    const out=$('search-results');
    out.replaceChildren();
    out.hidden=false;
    search.setAttribute('aria-expanded','true');
    const q=search.value.trim().toLowerCase();
    const pair=parsePair(q);
    if(pair)row(out,pair,false);
    for(const a of ASSETS.filter(a=>[a.name,a.id,a.type,a.city,a.country,a.address].join(' ').toLowerCase().includes(q)).slice(0,8))row(out,a,true);
    for(const p of cities.filter(p=>p.city.toLowerCase().includes(q)).slice(0,q?8:3))row(out,p,false);
    if(!out.childElementCount)out.textContent=q.includes(',')?
      'Use latitude (−90 to 90), then longitude (−180 to 180). Example 19.076, 72.878.':
      'No saved site or listed city matches. Paste coordinates or select a point on the map.';
  }
  search.onfocus=search.oninput=search.onclick=results;
  search.onkeydown=e=>{
    if(e.key==='Enter')$('search-results').querySelector('button:enabled')?.click();
    if(e.key==='ArrowDown'){e.preventDefault();$('search-results').querySelector('button:enabled')?.focus();}
  };
  $('map-search').addEventListener('focusout',e=>{if(!$('map-search').contains(e.relatedTarget))closeSearch();});
  document.addEventListener('meteorium-assets',()=>{
    listSites();if(!$('search-results').hidden)results();
  });
  document.addEventListener('meteorium-appearance',()=>STATE.globe?.draw?.());
  $('site-list').textContent='Loading saved sites…';
  document.addEventListener('pointerdown',e=>{
    if(!menu.contains(e.target) && !$('menu-toggle').contains(e.target))tools(false);
    if(!$('map-search').contains(e.target))closeSearch();
  });
  $('focus-map').onclick=function(){
    panel(null);tools(false);
    const on=document.body.classList.toggle('focus-map');
    this.setAttribute('aria-pressed',String(on));this.title=on?'Exit focus mode':'Focus mode';
  };
  document.addEventListener('keydown',e=>{
    if(document.querySelector('dialog[open]') || e.ctrlKey || e.altKey || e.metaKey)return;
    if(e.key==='Escape'){
      if(!modal.classList.contains('hidden'))closeAsset();
      else if(!menu.hidden)tools(false);
      else if(!$('search-results').hidden){closeSearch();search.blur();}
      else if(!drawer.hidden)panel(null);
      else if(selected)clear();
      else if(document.body.classList.contains('focus-map'))$('focus-map').click();
      return;
    }
    if(!modal.classList.contains('hidden') || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName))return;
    if(e.key==='/'){e.preventDefault();navigate('globe');search.focus();}
    if(e.key.toLowerCase()==='f' && STATE.view==='globe')$('focus-map').click();
    if(e.key==='?')window.MeteoriumGuide?.open();
  });

  function ready(g,style){
    STATE.globe=g;
    g.replaceAssets(ASSETS);
    g.onRender=positionPin;
    document.querySelectorAll('[data-map]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.map===style)));
    document.dispatchEvent(new Event('meteorium-map-ready'));
    positionPin();
  }
  function mountLocal(round=true){
    STATE.globe?.destroy();
    map.replaceChildren();
    const g=new window.MeteoriumSiteMap(map,a=>{
      chooseAsset(a);g.flyToAsset(a,0);
    },focusPoint);
    g.round=round && !!window.MeteoriumEarth;
    g.init();
    ready(g,g.round?'globe':'flat');
  }
  api.localMap=()=>switchStyle('globe');
  api.start=()=>mountLocal();
  function cesium(){
    if(window.Cesium)return Promise.resolve();
    if(!library)library=new Promise((resolve,reject)=>{
      if(!document.getElementById('cesium-theme')){
        const theme=document.createElement('link');
        theme.id='cesium-theme';
        theme.rel='stylesheet';
        theme.href='https://cesium.com/downloads/cesiumjs/releases/1.114/Build/Cesium/Widgets/widgets.css';
        document.head.appendChild(theme);
      }
      const script=document.createElement('script');
      script.src='https://cesium.com/downloads/cesiumjs/releases/1.114/Build/Cesium/Cesium.js';
      script.onload=()=>window.Cesium?resolve():reject();
      script.onerror=reject;
      document.head.appendChild(script);
    });
    return library;
  }
  async function switchStyle(style){
    const request=++pendingStyle;
    if(style!=='satellite'){
      if(STATE.globe?.setMode){
        STATE.globe.setMode(style==='globe');
        ready(STATE.globe,style);
      }else mountLocal(style==='globe');
      if(selected)STATE.globe.flyToAsset(selected,0);
      return;
    }
    if(STATE.globe?.viewer)return;
    toast('Loading satellite imagery…');
    try{
      await cesium();
      if(request!==pendingStyle)return;
      STATE.globe?.destroy();STATE.globe=null;
      map.classList.remove('site-map');map.replaceChildren();
      const g=new MeteoGlobe(map,[],{onSelect:chooseAsset,onLocationSelect:select});
      STATE.globe=g;g.init();
      g.scene.postRender.addEventListener(positionPin);
      ready(g,style);
      if(selected)g.flyToAsset(selected,45000);
      $('map-toast').hidden=true;
    }catch(_){
      if(request!==pendingStyle)return;
      library=null;
      if(!STATE.globe?.setMode)mountLocal();
      toast('Satellite unavailable. Local map active.');
    }
  }
  document.querySelectorAll('[data-map]').forEach(b=>b.onclick=()=>switchStyle(b.dataset.map));
  $('zoom-in').onclick=()=>STATE.globe?.zoom(1/1.5);
  $('zoom-out').onclick=()=>STATE.globe?.zoom(1.5);
  $('globe-reset').onclick=()=>{clear();STATE.globe?.flyToGlobal();};
})();
