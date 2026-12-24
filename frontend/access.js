'use strict';
let authMode = 'login', sessionUser = null, resetToken = '', busy = false;
const modes = {
  login: ['Welcome back','Sign in to your Prexus workspace.','Sign in','New to Prexus?','Create an account'],
  register: ['Create an account','Get started with Meteorium.','Create account','Already registered?','Sign in'],
  forgot: ['Forgot password?','Enter your account email to request a reset link.','Send reset link','','Back to sign in'],
  reset: ['Set a new password','Changing your password signs you out on all devices.','Update password','','Back to sign in']
};

function navigate(id){
  for (const page of ['auth','modules']) el('page-'+page).classList.toggle('active',page===id);
}
function reveal(show){
  el('inp-pw').type = show ? 'text' : 'password';
  el('reveal').setAttribute('aria-pressed',String(show));
  el('reveal').setAttribute('aria-label',show?'Hide password':'Show password');
}
function setMode(mode){
  if (mode !== 'reset') resetToken = '';
  authMode = mode;
  const [title,lead,button,caption,action] = modes[mode];
  const login = mode === 'login', reset = mode === 'reset', register = mode === 'register';
  el('auth-title').textContent = title;
  el('auth-lead').textContent = lead;
  el('auth-btn').textContent = button;
  el('switch-caption').textContent = caption;
  el('switch').textContent = action;
  el('auth-error').className = 'auth-error';
  el('auth-notice').hidden = true;
  el('forgot').hidden = !login;
  el('pw-label').textContent = reset ? 'New password' : 'Password';
  el('pw-hint').hidden = !(register || reset);
  el('inp-pw').minLength = login ? 1 : 12;
  el('inp-pw').autocomplete = login ? 'current-password' : 'new-password';
  el('inp-pw').placeholder = login ? 'Enter your password' : 'Choose a password';
  el('inp-pw').value = el('inp-confirm').value = '';
  reveal(false);
  for(const [field,active] of Object.entries({name:register,email:!reset,pw:mode!=='forgot',confirm:reset})){
    el('field-'+field).hidden = el('inp-'+field).disabled = !active;
    el('inp-'+field).required = active;
  }
}
function message(text, error=false){
  const out = el(error?'auth-error':'auth-notice');
  out.textContent = text;
  if(error) out.className = 'auth-error show';
  else out.hidden = false;
}
function clearSession(){
  for(const name of ['prx_token','prx_user','prx_demo']) localStorage.removeItem(name);
  sessionUser = null;
  el('user-email-display').textContent = '';
}
function signOut(){
  clearSession();
  el('inp-email').value = el('inp-name').value = '';
  setMode('login');
  navigate('auth');
}
function enterModules(){
  el('user-email-display').textContent = sessionUser.email;
  navigate('modules');
}

async function handleAuth(e){
  e.preventDefault();
  if(busy) return;
  const mode = authMode, email = el('inp-email').value.trim(), password = el('inp-pw').value;
  el('auth-error').className = 'auth-error';
  el('auth-notice').hidden = true;
  if(mode==='reset' && password!==el('inp-confirm').value) return message('Passwords do not match.',true);
  if((mode==='reset'||mode==='register') && password && ([...password].length<12 || new TextEncoder().encode(password).length>72)){
    return message('Use at least 12 characters, up to 72 bytes.',true);
  }
  const route = {forgot:'auth/forgot-password',reset:'auth/reset-password'}[mode] || mode;
  const body = mode==='forgot' ? {email} : mode==='reset' ? {token:resetToken,password} : {email,password};
  if(mode==='register') body.full_name = el('inp-name').value.trim();
  busy = el('auth-btn').disabled = el('switch').disabled = el('forgot').disabled = true;
  el('auth-btn').textContent = {login:'Signing in…',register:'Creating account…',forgot:'Requesting link…',reset:'Updating…'}[mode];
  try {
    const res = await fetch(API+'/'+route, {
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
      signal:AbortSignal.timeout(75000),cache:'no-store',redirect:'error'
    });
    if(res.status===429) return message('Too many attempts. Wait a minute and try again.',true);
    if(mode==='forgot'){
      if(res.status===202) return message('If this email is registered, check your inbox and spam folder. The link expires in 15 minutes.');
      return message('Reset email is unavailable right now. Try again later.',true);
    }
    if(mode==='reset'){
      if(res.status===400){
        setMode('forgot');
        return message('This link is invalid or has expired. Request another one.',true);
      }
      if(res.status!==204) return message('Password update unavailable. Please retry.',true);
      signOut();
      return message('Password updated. Sign in with your new password.');
    }
    if(res.status===401) return message('Email or password incorrect. Check your details or reset your password.',true);
    if(res.status===409) return message('That email is registered. Sign in or reset your password.',true);
    if(!res.ok) return message('Could not continue. Check your details and try again.',true);
    const data = await res.json();
    if(!validUser(data?.user) || typeof data?.token!=='string' || !data.token.trim()) return message('No session was issued. Please try again.',true);
    el('inp-pw').value = '';
    localStorage.removeItem('prx_demo');
    localStorage.setItem('prx_user',JSON.stringify(data.user));
    localStorage.setItem('prx_token',data.token);
    sessionUser = data.user;
    enterModules();
  } catch (_) {
    message('Could not reach Prexus. Check your connection and retry.',true);
  } finally {
    busy = el('auth-btn').disabled = el('switch').disabled = el('forgot').disabled = false;
    el('auth-btn').textContent = modes[authMode][2];
  }
}

function validUser(user) {
  return !!user && typeof user.id === 'string' && !!user.id && typeof user.email === 'string' && !!user.email;
}

async function restoreSession() {
  navigate('auth');
  const token = localStorage.getItem('prx_token');
  if (!token) return;
  if (token.startsWith('sim_') || token.startsWith('eyJhbGciOiJub25lIn0.')) return signOut();
  try {
    const response = await fetch(API + '/me', {
      headers: { Authorization: 'Bearer ' + token }, cache: 'no-store', signal: AbortSignal.timeout(30000)
    });
    if (token !== localStorage.getItem('prx_token') || authMode!=='login' || busy || sessionUser) return;
    if (response.status === 401 || response.status === 403) return signOut();
    if (!response.ok) return;
    const user = await response.json();
    if (token !== localStorage.getItem('prx_token') || authMode!=='login' || busy || sessionUser || !validUser(user)) return;
    sessionUser = user;
    localStorage.setItem('prx_user', JSON.stringify(user));
    enterModules();
  } catch (_) {
    // Keep the sign-in form available during a cold start.
  }
}
function startAccess(){
  el('auth-form').onsubmit = handleAuth;
  el('switch').onclick = () => { setMode(authMode==='login'?'register':'login'); el('auth-title').focus(); };
  el('forgot').onclick = () => { setMode('forgot'); el('inp-email').focus(); };
  el('reveal').onclick = () => reveal(el('inp-pw').type==='password');
  el('sign-out').onclick = signOut;
  if(window.location.hash.startsWith('#reset=')){
    const token = window.location.hash.slice(7);
    window.history.replaceState(null,'',window.location.pathname);
    if(/^[A-Za-z0-9_-]{43}$/.test(token)){
      resetToken = token;
      setMode('reset');
    } else {
      setMode('forgot');
      message('Invalid link. Request a new one.',true);
    }
    return;
  }
  if(window.location.hash==='#forgot') return setMode('forgot');
  if(window.location.hash==='#register') return setMode('register');
  restoreSession();
}
document.addEventListener('DOMContentLoaded', startAccess);
