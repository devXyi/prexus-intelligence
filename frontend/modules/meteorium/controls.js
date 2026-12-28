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
  $('guide-close').onclick=()=>$('guide').close();
  $('help-toggle').onclick=()=>{tools(false);$('guide').showModal();};
  $('demo-flag').hidden=!window.METEORIUM_DEMO;
  $('personal-menu').hidden=window.METEORIUM_DEMO;
  $('logout').hidden=window.METEORIUM_DEMO;
  $('logout').onclick=()=>{localStorage.removeItem('prx_demo');handleExpired();};
  document.querySelectorAll('.suggestions button').forEach(b=>b.onclick=()=>{
    if($('ai-input').disabled)return;
    $('ai-input').value=b.textContent;$('ai-input').focus();
  });
  if(window.METEORIUM_DEMO){
    $('modal-submit').textContent='Add to demo';
    $('save-note').textContent='Demo only. This site disappears on reload.';
    document.querySelector('.suggestions').hidden=true;
    $('simulator').classList.add('example');
    window.addEventListener('load',()=>{
      const horizon=$('mxd');
      if(horizon)$('simulator').appendChild(horizon);
    });
  }

  function positionPin(){
    const g=STATE.globe;
    if(!selected || selected.asset || !g){pin.hidden=true;return;}
    const xy=g.point(selected);
    const visible=xy && xy[0]>=0 && xy[0]<=map.clientWidth && xy[1]>=0 && xy[1]<=map.clientHeight;
    pin.hidden=!visible;
    if(visible){
      pin.style.left=xy[0]+'px';pin.style.top=xy[1]+'px';
      card.classList.toggle('opposite',(map.clientWidth<=840 || xy[0]<map.clientWidth/2) && xy[1]>map.clientHeight/2);
    }
  }
  function clear(){
    selected=null;pin.hidden=card.hidden=true;$('map-hint').hidden=false;
    card.classList.remove('opposite');
  }
  function select(p){
    if(!p || !Number.isFinite(p.lat)|| !Number.isFinite(p.lon) || Math.abs(p.lat)>90 || Math.abs(p.lon)>180)return;
    closeSearch();
    selected=p;
    $('selection-title').textContent=p.asset?.name || 'Selected location';
    $('where').textContent=p.address || p.description || '';
    $('copy-point').textContent=coords(p)+'°  ·  Copy';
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
      description:[a.type,a.country,Number.isFinite(a.cr)?'Recorded score '+pct(a.cr):'Unassessed'].filter(Boolean).join(' · ')});
  }
  api.locate=function(asset){
    if(!asset || !Number.isFinite(asset.lat) || !Number.isFinite(asset.lon)){
      toast('Asset location unavailable');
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
      $('tm-lat').value=digits(selected.lat);
      $('tm-lon').value=digits(selected.lon);
      $('tm-check').focus();
    }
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
      if(!$('f-name').value)$('f-name').value=(p.address?.split(',')[0]||'Site '+coords(p)).slice(0,120);
    }
    $('shell').inert=true;
    modal.classList.remove('hidden');
    $('f-name').focus();$('f-name').select();
  };
  api.resume=()=>{$('shell').inert=false;(!pin.hidden?pin:$('globe-add-btn')).focus();};
  api.saved=a=>{
    $('shell').inert=false;clear();
    toast(window.METEORIUM_DEMO?'Site added to this demo':'Asset saved');
  };
  $('pick-instead').onclick=()=>{
    if($('modal-submit').disabled)return;
    savedDraft=true;modal.classList.add('hidden');$('shell').inert=false;
    navigate('globe');clear();toast('Choose a point, then press +');
  };
  $('asset-form').oninvalid=()=>{$('asset-details').open=true;};
  $('asset-form').addEventListener('invalid',e=>{if($('asset-details').contains(e.target))$('asset-details').open=true;},true);

  function results(){
    const out=$('search-results');
    out.replaceChildren();
    out.hidden=false;
    search.setAttribute('aria-expanded','true');
    const q=search.value.trim().toLowerCase();
    const rows=ASSETS.filter(a=>[a.name,a.id,a.type,a.country,a.address].join(' ').toLowerCase().includes(q));
    for(const a of rows.slice(0,9)){
      const b=document.createElement('button');
      b.textContent=a.name;
      const subtitle=document.createElement('small');
      subtitle.textContent=a.address||[a.type,a.country].filter(Boolean).join(' · ')||a.id;
      b.appendChild(subtitle);
      b.onclick=()=>{search.value='';closeSearch();chooseAsset(a);STATE.globe?.flyToAsset(a);};
      out.appendChild(b);
    }
    if(!rows.length)out.textContent=!STATE.assetsLoaded?'Asset list unavailable':q?'No matching assets':'Select a point to create your first asset';
  }
  search.onfocus=search.oninput=search.onclick=results;
  search.onkeydown=e=>{
    if(e.key==='Enter')$('search-results').querySelector('button')?.click();
    if(e.key==='ArrowDown'){e.preventDefault();$('search-results').querySelector('button')?.focus();}
  };
  document.addEventListener('meteorium-assets',()=>{if(!document.getElementById('search-results').hidden)results();});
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
    if($('guide').open || e.ctrlKey || e.altKey || e.metaKey)return;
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
    if(e.key==='?')$('guide').showModal();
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
    const g=new window.MeteoriumSiteMap(map,chooseAsset,select);
    g.round=round && !!window.MeteoriumEarth;
    g.init();
    ready(g,g.round?'globe':'flat');
  }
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
      if(selected)STATE.globe.flyToAsset(selected);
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
