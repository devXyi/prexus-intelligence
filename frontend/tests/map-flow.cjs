// Local-only browser exercise loaded by meteorium.test.cjs. No account or remote tiles.
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const vm=require('node:vm');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
const window={};
for(const file of ['earth','map2d']) vm.runInNewContext(read('modules/meteorium/'+file+'.js'),{window});

test('orthographic picking reverses the camera and rejects space and hidden pins',()=>{
  const Earth=window.MeteoriumEarth;
  for(const [lat,lon] of [[0,0],[27,79],[-42,179],[72,-178],[-89,22]]){
    const globe=new Earth(1040,755,lat,lon,1);
    for(const [dx,dy] of [[0,0],[-180,100],[30,-205],[220,-185]]){
      const p=globe.unproject(520+dx,377.5+dy);
      const [x,y]=globe.project(p);
      assert.ok(Math.abs(x-520-dx)<1e-5 && Math.abs(y-377.5-dy)<1e-5);
    }
    assert.equal(globe.unproject(0,0),null);
    assert.equal(globe.project({lat:-lat,lon:lon+180}),null);
  }
});

test('flat map selection handles date line and out-of-range latitude',()=>{
  const m=new window.MeteoriumSiteMap({});
  Object.assign(m,{round:false,width:600,height:540,scale:10,lon:179,lat:80});
  assert.equal(m.coordinates(320,270).lon,-179);
  assert.equal(m.coordinates(320,130),null);
  assert.equal(m.coordinates(300,170).lat,90);
});

test('rendered workspace supports pick, save, existing pin, navigation and drawer on desktop and phone',async t=>{
  const chrome=['/usr/bin/google-chrome','/usr/bin/google-chrome-stable'].find(p=>fs.existsSync(p));
  if(process.env.GITHUB_ACTIONS && process.platform==='linux')assert.ok(chrome,'Chrome required for CI map checks');
  if(!chrome)return t.skip('Chrome unavailable');
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'meteorium-site-'));
  const exec=require('node:util').promisify(require('node:child_process').execFile);
  // Preload a fixed set of test responses. No incoming URL reaches the filesystem.
  const files=new Map();
  const html=read('meteorium.html').split('\n')
    .filter(line=>!((line.startsWith('<link ')||line.startsWith('<script '))&&line.includes('https://')))
    .join('\n').replace('<body>','<body><script src="verify.js"></script>');
  files.set('/meteorium.html',['text/html',html]);
  files.set('/verify.js',['text/javascript','('+verify.toString()+')()']);
  for(const name of ['category.js','category.css','desk.css','desk-core.js','watch.js','watch-core.js','watch.css','desk-map.js','desk-report.js','desk.js','layers.js','review-core.js','review-sample.js','appearance.js','appearance.css','guide.js','meto-tools.js','meto-run.js','earth.js','mode.js','demo-mode.js','globe.js','map2d.js','controls.js','workspace.js','telemetry.js','land-110m.json','etopo1.jpg','workspace.css']){
    const type={'js':'text/javascript','css':'text/css','json':'application/json','jpg':'image/jpeg'}[name.split('.').at(-1)];
    files.set('/modules/meteorium/'+name,[type,fs.readFileSync(path.join(__dirname,'../modules/meteorium',name))]);
  }
  const server=require('node:http').createServer((req,res)=>{
    const entry=files.get(req.url.split('?')[0]);
    if(!entry){res.writeHead(404);return res.end();}
    res.setHeader('Content-Type',entry[0]);
    res.setHeader('X-Content-Type-Options','nosniff');
    res.end(entry[1]);
  });
  function verify(){
    const mark=s=>document.body.dataset.stage=s;
    window.addEventListener('error',e=>{document.body.dataset.error=e.message||'runtime';});
    window.addEventListener('load',()=>setTimeout(async()=>{
      const $=id=>document.getElementById(id);
      const click=id=>$(id).click();
      const wait=()=>new Promise(resolve=>setTimeout(resolve,90));
      mark('layout');
      if(document.documentElement.scrollWidth>innerWidth || !$('rpanel').hidden || document.querySelector('#rail,#sidebar'))return;
      const canvas=document.querySelector('#globe-container canvas');
      const rect=canvas.getBoundingClientRect();
      const x=rect.x+rect.width*.5,y=rect.y+rect.height*.7;
      // Synthetic events have no captured OS pointer.
      canvas.setPointerCapture=()=>{};
      const fire=(type,px)=>canvas.dispatchEvent(new PointerEvent(type,{pointerId:1,clientX:px,clientY:y}));
      mark('onboarding');
      document.querySelector('[data-guide]').click();
      if(!$('handbook').open || !$('guide-page').textContent.includes('Mumbai'))return;
      click('guide-next');
      if(!$('guide-page').textContent.includes('Find a location'))return;
      click('guide-prev');
      $('guide-page').querySelector('button').click();
      if($('handbook').open || $('selection-title').textContent!=='Mumbai' || ASSETS.length!==3)return;
      click('globe-reset');
      mark('preferences');
      document.querySelector('[data-appearance]').click();
      const root=document.documentElement;
      $('appearance').querySelector('[data-accent="sage"]').click();
      if(root.dataset.accent!=='sage')return;
      click('appearance-save');
      if(JSON.parse(localStorage.getItem('meteorium.appearance.v1')).accent!=='sage')return;
      document.querySelector('[data-appearance]').click();
      click('appearance-reset');click('appearance-save');
      if(root.dataset.theme!=='black'||root.dataset.accent!=='gold')return;
      mark('coordinate search');
      $('find-site').value='-12.25, 0';
      $('find-site').dispatchEvent(new Event('input'));
      $('search-results').querySelector('button').click();
      if(!$('copy-point').textContent.includes('-12.25, 0')||ASSETS.length!==3)return;
      click('globe-reset');
      mark('drag');
      fire('pointerdown',x);fire('pointermove',x+37);fire('pointerup',x+37);
      if(!$('selection').hidden)return;
      click('globe-reset');
      mark('select');
      fire('pointerdown',x);fire('pointerup',x);
      if($('selection').hidden || $('drop-marker').hidden)return;
      click('drop-marker');
      mark('form');
      if($('add-modal').classList.contains('hidden')||!$('f-lat').value||!$('f-lon').value||!$('f-name').value)return;
      $('f-name').value='Local test';
      $('f-address').value='My label';
      click('modal-submit');
      await wait();
      mark('saved');
      const site=ASSETS.find(a=>a.name==='Local test');
      if(!site || site.address!=='My label' || site.val!==null || !$('add-modal').classList.contains('hidden'))return;
      mark('search');
      $('find-site').value='My label';
      $('find-site').dispatchEvent(new Event('input'));
      $('search-results').querySelector('button').click();
      if($('where').textContent!=='My label' || !$('drop-marker').hidden)return;
      mark('navigation');
      document.querySelector('[data-map="flat"]').click();
      if(STATE.globe.round)return;
      click('open-chat');
      if($('rpanel').hidden || !$('ai-send').disabled || !$('mc-open').hidden || window.MetoRun)return;
      click('sim-tab');
      if($('simulator').hidden)return;
      click('close-tools');
      document.querySelector('[data-view="portfolio"]').click();
      if(!$('panel-portfolio').textContent.includes('Local test'))return;
      mark('links');
      const link=[...$('panel-portfolio').querySelectorAll('[data-locate]')].find(b=>b.dataset.locate===String(site.id));
      link.click();
      if($('selection-title').textContent!=='Local test' || $('selection').hidden)return;
      if($('nav-badge').textContent!=='3' || $('alert-lbl').textContent!=='3 alerts · 1 critical')return;
      document.querySelector('[data-view="alerts"]').click();
      $('panel-alerts').querySelector('button[data-locate]').click();
      if($('selection-title').textContent!=='Alaknanda Hydro Plant' || $('selection').hidden)return;
      mark('workspace point');
      click('point-desk');
      if($('desk').hidden||!$('desk-sites').textContent.includes('Alaknanda')||$('layer-key').hidden)return;
      mark('branch brief');
      $('desk-task').value='finance';$('desk-task').dispatchEvent(new Event('change'));
      click('desk-example');click('desk-consent');click('desk-run');
      for(let i=0;i<10&&$('desk-results').hidden;i++)await wait();
      if($('desk-results').hidden||!$('desk-totals').textContent.includes('45,00,000')||
          !$('desk-rows').textContent.includes('Models disagree')||$('desk-surface').value!=='0')return;
      if(!$('layer-key').textContent.includes('IFS')||$('desk-data').disabled)return;
      if($('desk').scrollWidth>$('desk').clientWidth+1)return;
      mark('handover');
      click('desk-follow');
      if(!$('watch').open||!$('watch-refresh').hidden||!$('watch-summary').textContent.includes('45,00,000')||
        $('watch-body').scrollWidth>$('watch-body').clientWidth+1)return;
      click('watch-close');
      mark('rainfall study');
      $('desk-task').value='research';$('desk-task').dispatchEvent(new Event('change'));
      if(!$('desk-results').hidden||$('desk-consent').checked)return;
      click('desk-example');click('desk-consent');click('desk-run');await wait();
      if(!$('desk-rows').textContent.includes('Wettest five days')||!$('desk-rows').textContent.includes('withheld'))return;
      click('desk-close');
      if(!$('desk').hidden||!$('layer-key').hidden)return;
      if(!document.body.dataset.error)mark('passed');
    },300));
  }
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(()=>server.close());
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  for(const width of [390,1440]){
    const {stdout}=await exec(chrome,['--headless','--no-first-run','--disable-background-networking','--user-data-dir='+dir+'/'+width,
      '--window-size='+width+',854','--virtual-time-budget=3600','--dump-dom','http://127.0.0.1:'+server.address().port+'/meteorium.html?demo=1'],
      {timeout:32000,maxBuffer:4*1024*1024});
    assert.ok(stdout.includes('data-stage="passed"'),width+' '+stdout.match(/<body[^>]*>/)?.[0]);
  }
});

test('local flights wrap across the date line, settle exactly, and respect reduced motion',()=>{
  let callback,motion=true;
  const scope={window:{matchMedia:()=>({matches:!motion})},performance:{now:()=>0},
    requestAnimationFrame:fn=>{callback=fn;return 1;},cancelAnimationFrame:()=>{callback=null;},
    clearTimeout(){},setTimeout(){},document:{}};
  vm.runInNewContext(read('modules/meteorium/map2d.js'),scope);
  const m=new scope.window.MeteoriumSiteMap({});
  const frames=[];
  Object.assign(m,{canvas:{},lon:179,lat:0,round:true,draw:()=>frames.push([m.lon,m.lat,m.zoomLevel])});
  m.flyToAsset({lon:-179,lat:20});
  assert.equal(m.lon,179);
  callback(400);
  assert.ok(Math.abs(m.lon)>179.9 && m.lat===10 && m.zoomLevel>1);
  callback(800);
  assert.deepEqual(frames.at(-1),[-179,20,4]);
  m.zoom(1/1.5);m.zoom(1/1.5);
  callback(260);
  assert.equal(m.zoomLevel,9);
  motion=false;
  m.flyToGlobal();
  assert.deepEqual(frames.at(-1),[79,22,1]);
  m.setMode(false);
  m.flyToAsset({lon:0,lat:0});
  assert.deepEqual([m.lon,m.lat,m.span],[0,0,6]);
  m.flyToAsset({lon:0,lat:91});
  assert.equal(m.lat,0);
});

test('asset labels are clickable but never override a nearer pin',()=>{
  const m=new window.MeteoriumSiteMap({});
  const hit={asset:{id:'a'}};
  m.labels=[{left:2,right:122,top:1,bottom:24,hit}];
  assert.equal(m.nearest(12,14),hit);
  m.hits=[{x:14,y:9,asset:{id:'b'}}];
  assert.equal(m.nearest(12,14).asset.id,'b');
  assert.equal(m.nearest(190,14),undefined);
});

test('relief remains cached on overlay changes and refreshes with the camera or texture',()=>{
  let paints=0;
  const layer={createImageData:(w,h)=>({data:new Uint8ClampedArray(4*w*h)}),putImageData(){paints++;}};
  const ctx={earthBuffer:{getContext:()=>layer},save(){},restore(){},beginPath(){},arc(){},clip(){},drawImage(){},stroke(){}};
  const draw=(lon,texture,fast=false)=>new window.MeteoriumEarth(40,32,0,lon).paint(ctx,null,fast,texture);
  draw(0);draw(0);
  assert.equal(paints,1);
  draw(5);draw(5);
  assert.equal(paints,2);
  const texture=new Uint8Array(4096*2048);
  draw(5,texture);draw(5,texture);
  assert.equal(paints,3);
  draw(5,texture,true);draw(5,texture);
  assert.equal(paints,5);
});
