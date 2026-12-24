// node frontend/tests/access.test.cjs — no external traffic or live accounts.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
function portal(file, fetch) {
  const src = read(file);
  const blocks = file==='landing.html' ? ['',read('account.js')+'\n'+read('access.js')] : src.split('<script>');
  assert.equal(blocks.length, 2);
  const elements = new Map(), memory = new Map();
  function el(id) {
    if (!elements.has(id)) {
      const classes = new Set();
      elements.set(id, {value:'', style:{}, setAttribute(k,v){this[k]=v;}, textContent:'', classList:{
        add: name=>classes.add(name), remove: name=>classes.delete(name),
        contains: name=>classes.has(name), toggle:(name,on)=>on ? classes.add(name) : classes.delete(name)
      }});
    }
    return elements.get(id);
  }
  const ctx = {
    fetch, AbortSignal, TextEncoder, setInterval(){}, window:{},
    localStorage:{getItem:k=>memory.get(k)||null, setItem:(k,v)=>memory.set(k,v), removeItem:k=>memory.delete(k)},
    document:{getElementById:el, querySelector:el, querySelectorAll:()=>[], addEventListener(){}}
  };
  vm.runInNewContext(blocks[1].split('</script>')[0], ctx);
  return {ctx, el, memory};
}
const event = {preventDefault(){}};
const response = (status, body) => ({status,ok:status>=200 && status<300,json:async()=>body});
const user = {id:'sample', email:'pilot@example.test'};

test('login never issues simulated sessions during startup, outage or malformed success', async()=>{
  for (const fetch of [async()=>{throw new Error('offline')},async()=>response(200,{user}),async()=>response(401,{})]) {
    const {ctx,memory,el} = portal('landing.html', fetch);
    await ctx.handleAuth(event);
    assert.equal(memory.size,0);
    assert.equal(el('page-modules').classList.contains('active'),false);
    assert.equal(el('auth-error').className,'auth-error show');
  }
});

test('valid login or registration exits demo and provides a Meteorium entry point',async()=>{
  for (const mode of ['login','register']) {
    const calls=[];
    const {ctx,memory,el}=portal('landing.html', async(url,options)=>{
      calls.push([url,options.method]);return response(200,{token:'issued',user});
    });
    memory.set('prx_demo','1');
    ctx.setMode(mode);
    await ctx.handleAuth(event);
    assert.equal(memory.has('prx_demo'),false);
    assert.equal(memory.get('prx_token'),'issued');
    assert.deepEqual(calls,[['https://prexus-intelligence.onrender.com/'+mode,'POST']]);
    assert.equal(el('page-modules').classList.contains('active'),true);
    ctx.signOut();
    assert.equal(memory.size,0);
  }
  assert.ok(read('landing.html').includes('href="meteorium.html?demo=0"'));
  assert.ok(!read('modules/meteorium/demo-mode.js').includes("setItem('prx_token'"));
});

test('old simulated and expired sessions do not re-open the hub',async()=>{
  for(const token of ['sim_1','expired']) {
    let calls=0;
    const {ctx,memory,el}=portal('landing.html',async()=>{calls++;return response(401,{})});
    memory.set('prx_token',token);
    memory.set('prx_user',JSON.stringify(user));
    await ctx.restoreSession();
    assert.equal(calls,token==='expired'?1:0);
    assert.equal(memory.size,0);
    assert.equal(el('page-auth').classList.contains('active'),true);
  }
});

test('restore identity from gateway instead of trusting browser profile',async()=>{
  const {ctx,memory,el}=portal('landing.html',async(url,opt)=>{
    assert.ok(url.endsWith('/me'));
    assert.equal(opt.headers.Authorization,'Bearer real-session');
    return response(200,user);
  });
  memory.set('prx_token','real-session');
  await ctx.restoreSession();
  assert.equal(el('user-email-display').textContent,user.email);
});

test('a demo request displays only a confirmed server reference and retains fields on failure',async()=>{
  for(const result of [response(503,{}),response(200,{}),response(200,{status:'submitted',ref:'confirmed'})]) {
    const calls=[];
    const {ctx,memory,el}=portal('demo.html',async(url,opt)=>{
      calls.push([url,JSON.parse(opt.body)]);return result;
    });
    for(const name of ['name','title','org','type','country','context'])el('d-'+name).value=name;
    el('d-email').value=user.email;
    el('slot').textContent='Mon 10:00 IST';
    ctx.selectSlot(el('slot'));
    await ctx.submitDemo();
    assert.equal(calls.length,1);
    assert.ok(calls[0][0].endsWith('/apply'));
    assert.equal(calls[0][1].use_case,'Preferred time Mon 10:00 IST\ncontext');
    assert.equal(calls[0][1].country,'country');
    assert.equal(memory.size,0);
    const saved = !!(await result.json()).ref;
    assert.equal(el('demo-success').classList.contains('show'),saved);
    assert.equal(el('demo-ref').textContent,saved?'confirmed':'');
    if (!saved) {
      assert.equal(el('demo-btn').disabled,false);
      assert.equal(el('d-email').value,user.email);
    }
  }
});

test('recovery requests only transmit email and never issue a session', async()=>{
  for (const status of [503,202]) {
    const calls=[];
    const {ctx,el,memory}=portal('landing.html',async(url,opts)=>{
      calls.push([url,JSON.parse(opts.body)]);return response(status,{});
    });
    ctx.setMode('forgot');
    el('inp-email').value=user.email;
    el('inp-pw').value='must-never-be-submitted';
    await ctx.handleAuth(event);
    assert.deepEqual(calls,[['https://prexus-intelligence.onrender.com/auth/forgot-password',{email:user.email}]]);
    assert.equal(memory.size,0);
    if(status===503) assert.match(el('auth-error').textContent,/unavailable/);
    else assert.match(el('auth-notice').textContent,/15 minutes/);
  }
});

test('consume the fragment before session restoration and require matching passwords', async()=>{
  const token='x'.repeat(43), password='correct horse example';
  const calls=[];
  const {ctx,memory,el}=portal('landing.html',async(url,opts)=>{
    calls.push([url,JSON.parse(opts.body)]);return response(204,{});
  });
  let cleaned;
  ctx.window.location={hash:'#reset='+token,pathname:'/frontend/landing.html'};
  ctx.window.history={replaceState(a,b,path){cleaned=path;}};
  memory.set('prx_token','prior');
  ctx.startAccess();
  assert.equal(cleaned,'/frontend/landing.html');
  assert.equal(el('inp-email').disabled,true);
  el('inp-pw').value=password;
  await ctx.handleAuth(event);
  assert.equal(calls.length,0);
  el('inp-confirm').value=password;
  await ctx.handleAuth(event);
  assert.deepEqual(calls,[['https://prexus-intelligence.onrender.com/auth/reset-password',{password,token}]]);
  assert.equal(memory.size,0);
  assert.equal(el('inp-pw').value,'');
  assert.equal(el('auth-btn').textContent,'Sign in');
});

test('account pages load local scripts only and reject browser form submission',()=>{
  for(const file of ['landing.html','claude.html']){
    const src=read(file);
    assert.match(src,/form-action 'none'/);
    assert.match(src,/script-src 'self';/);
    assert.doesNotMatch(src,/API ONLINE|Authorized Access Only|<script src="https?:/i);
    for(const [,path] of src.matchAll(/<script src="([^"?]+)/g))new vm.Script(read(path));
  }
  assert.doesNotMatch(read('personal-key.js'),/setItem\(/);
});

// On runners with Chrome, enforce the real CSP and test both breakpoints.
// Only these local files are served. No form submission or network login.
test('browser opens recovery links, switches modes and fits mobile and desktop',async t=>{
  const chrome = ['/usr/bin/google-chrome','/usr/bin/google-chrome-stable'].find(p=>fs.existsSync(p));
  if(!chrome) return t.skip('Chrome unavailable');
  const http=require('node:http'), os=require('node:os');
  const run=require('node:util').promisify(require('node:child_process').execFile);
  const files={'landing.html':'text/html','account.css':'text/css','account.js':'text/javascript','access.js':'text/javascript','logo.png':'image/png'};
  const server=http.createServer((req,res)=>{
    const file=req.url.split('?')[0].slice(1);
    if(file==='verify.js'){
      res.writeHead(200,{'Content-Type':'text/javascript'});
      return res.end(`document.addEventListener("DOMContentLoaded",()=>{
        const visible=id=>document.getElementById(id).getBoundingClientRect().width>0;
        const fits=()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth;
        const button=id=>document.getElementById(id).click();
        if(location.hash || !visible('inp-confirm') || visible('inp-email') || !fits()) return;
        button('switch');
        if(!visible('forgot') || !visible('inp-email') || !fits()) return;
        button('switch');
        if(!visible('inp-name') || visible('forgot') || !fits()) return;
        button('switch');
        button('forgot');
        if(visible('inp-pw') || !visible('inp-email') || !fits()) return;
        const wide=matchMedia('(min-width:861px)').matches;
        if(wide && !document.querySelector('#terrain path')) return;
        document.body.dataset.checked=wide?'desktop':'mobile';
      });`);
    }
    if(!Object.hasOwn(files,file)){res.writeHead(404);return res.end();}
    res.writeHead(200,{'Content-Type':files[file]});
    if(file==='landing.html')return res.end(read(file).replace('</body>','<script src="verify.js"></script></body>'));
    res.end(fs.readFileSync(path.join(__dirname,'..',file)));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'prexus-account-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const url='http://127.0.0.1:'+server.address().port+'/landing.html#reset='+'a'.repeat(43);
  for(const [width,mode] of [[390,'mobile'],[1440,'desktop']]){
    const {stdout}=await run(chrome,['--headless','--disable-background-networking','--no-first-run',
      '--user-data-dir='+dir+'/'+mode,'--window-size='+width+',860','--dump-dom',url],{timeout:25000,maxBuffer:4*1024*1024});
    assert.ok(stdout.includes('data-checked="'+mode+'"'),mode+' browser recovery flow failed');
  }
});
