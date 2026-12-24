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
  if(!chrome)return t.skip('Chrome unavailable');
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'meteorium-site-'));
  const exec=require('node:util').promisify(require('node:child_process').execFile);
  const server=require('node:http').createServer((req,res)=>{
    const file=req.url.split('?')[0].slice(1);
    if(file==='verify.js'){
      res.setHeader('Content-Type','text/javascript');
      return res.end('('+verify.toString()+')()');
    }
    if(!/^(meteorium\.html|modules\/meteorium\/[\w-]+\.(js|json|css))$/.test(file)){
      res.writeHead(404);return res.end();
    }
    res.setHeader('Content-Type',{'js':'text/javascript','css':'text/css','json':'application/json','html':'text/html'}[file.split('.').at(-1)]);
    const src=read(file);
    res.end(file==='meteorium.html'?src.replace(/<link[^>]+https:[^>]+>|<script[^>]+https:[^>]+><\/script>/g,'').replace('<body>','<body><script src="verify.js"></script>'):src);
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
      if($('rpanel').hidden || !$('ai-send').disabled)return;
      click('sim-tab');
      if($('simulator').hidden)return;
      click('close-tools');
      document.querySelector('[data-view="portfolio"]').click();
      if(!$('panel-portfolio').textContent.includes('Local test'))return;
      document.querySelector('[data-view="globe"]').click();
      if(!document.body.dataset.error)mark('passed');
    },300));
  }
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(()=>server.close());
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  for(const width of [390,1440]){
    const {stdout}=await exec(chrome,['--headless','--no-first-run','--disable-background-networking','--user-data-dir='+dir+'/'+width,
      '--window-size='+width+',854','--virtual-time-budget=1700','--dump-dom','http://127.0.0.1:'+server.address().port+'/meteorium.html?demo=1'],
      {timeout:32000,maxBuffer:4*1024*1024});
    assert.ok(stdout.includes('data-stage="passed"'),width+' '+stdout.match(/<body[^>]*>/)?.[0]);
  }
});
