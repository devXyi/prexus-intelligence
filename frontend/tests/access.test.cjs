// node frontend/tests/access.test.cjs — no external traffic or live accounts.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
function portal(file, fetch) {
  const src = read(file);
  const blocks = src.split('<script>');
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
    fetch, AbortSignal, setInterval(){}, window:{},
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
