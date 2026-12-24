'use strict';
(function(){
  const token = localStorage.getItem('prx_token');
  if(!token) return window.location.replace('landing.html');
  const input = el('personal-key'), save = el('save-key'), remove = el('remove-key');
  const error = el('key-error'), notice = el('key-notice');
  function status(connected,storage=true){
    el('key-settings').hidden = false;
    el('key-form').hidden = !storage;
    el('key-status').textContent = !storage ? 'Key storage unavailable.' :
      connected ? 'Connected. Enter a new key to replace it.' : 'Connect a key to add Claude to the model menu.';
    save.textContent = connected ? 'Replace key' : 'Connect Claude';
    remove.hidden = !connected && storage;
  }
  async function request(path,method='GET',body){
    if(localStorage.getItem('prx_token')!==token) throw Error('Account changed. Reload and try again.');
    const res = await fetch(API+path, {
      method,body,cache:'no-store',redirect:'error',signal:AbortSignal.timeout(75000),
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+token}
    });
    if(res.status===401){
      if(localStorage.getItem('prx_token')===token) localStorage.removeItem('prx_token');
      window.location.replace('landing.html');
      throw Error('Session expired.');
    }
    if(res.status===422 || res.status===400) throw Error('Check the key and its access to Claude Haiku 4.5.');
    if(res.status===429) throw Error('Too many attempts. Please wait a minute.');
    if(!res.ok) throw Error('Unable to complete this request. Please retry.');
    return res;
  }
  function failed(err){
    error.className = 'auth-error show';
    error.textContent = err instanceof TypeError || err.name==='TimeoutError' ?
      'Service unavailable. Reload to confirm your connection status.' : err.message;
  }
  async function update(deleting){
    if(save.disabled) return;
    save.disabled = remove.disabled = true;
    error.className = 'auth-error';
    notice.hidden = true;
    const body = deleting ? undefined : JSON.stringify({key:input.value.trim()});
    input.value = '';
    try{
      const res = await request('/me/claude-key',deleting?'DELETE':'PUT',body);
      if(res.status!==204) throw Error('Unexpected response. Reload to check your settings.');
      status(!deleting);
      notice.hidden = false;
      notice.textContent = deleting ? 'Key removed from Prexus. To revoke it everywhere, use Anthropic settings.' :
        'Key saved. Choose Claude in the Meto AI menu to use it.';
    }catch(err){failed(err);}
    finally{save.disabled = remove.disabled = false;}
  }
  el('key-form').onsubmit = e=>{e.preventDefault();update(false);};
  remove.onclick = ()=>{if(window.confirm('Remove your saved key from Prexus?')) update(true);};
  window.addEventListener('pagehide',()=>{input.value='';});
  (async()=>{
    const me = await (await request('/me')).json();
    el('account-email').textContent = me.email;
    const cfg = await (await request('/ai/providers')).json();
    status(cfg.claude===true && cfg.claude_storage===true, cfg.claude_storage===true);
  })().catch(failed);
})();
