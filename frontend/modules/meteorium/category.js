/* This preference chooses a starting workflow. Permissions are always server-side. */
(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  if(window.METEORIUM_DEMO===true)return;
  const token=localStorage.getItem('prx_token');
  if(!token)return;
  const roles={
    research:['Climate research','Study daily rainfall, five-day totals and dry spells.'],
    finance:['NBFC or financial institution','Review branches and reconcile exposure in rupees.'],
    government:['Government or public agency','Prepare a shift brief and check official warnings.'],
    other:['Other work','Compare sites or screen your own map layers.']
  };
  let category='',saving=false,loading=false;
  const dialog=document.createElement('dialog');
  dialog.id='work-profile';
  dialog.setAttribute('aria-labelledby','work-title');
  dialog.innerHTML=[
    '<form id="work-form"><div class="work-kicker">PREXUS INTELLIGENCE &nbsp; / &nbsp; METEORIUM</div>',
    '<h1 id="work-title">Welcome to Meteorium</h1>',
    '<p id="work-welcome">Prexus is offering free access during production testing. Try real workflows with public, non-sensitive data and <a href="mailto:dev@prexus.in?subject=Meteorium%20feedback">share your feedback</a>. Early customers will receive a discount when we introduce paid plans or contracts.</p>',
    '<fieldset><legend>What kind of work do you do?</legend><div id="work-options"></div></fieldset>',
    '<p class="work-help">We’ll save this in your profile. You can change it later. All categories use the same permission checks.</p>',
    '<p id="work-status" role="status"></p>',
    '<div class="work-footer"><button type="button" id="work-exit">Sign out</button><button type="submit" id="work-save" disabled>Save and continue →</button></div></form>'
  ].join('');
  document.body.append(dialog);
  const warning=document.createElement('div');
  warning.id='work-profile-warning';warning.hidden=true;warning.setAttribute('role','status');
  const warningText=document.createElement('span'),retry=document.createElement('button');
  retry.type='button';retry.textContent='Retry';retry.onclick=()=>void load();
  warning.append(warningText,retry);document.body.append(warning);
  const status=msg=>{$('work-status').textContent=msg;};
  const valid=key=>Object.hasOwn(roles,key);
  const current=()=>token===localStorage.getItem('prx_token');
  const leave=()=>{
    if(current())for(const k of ['prx_token','prx_user','prx_demo'])localStorage.removeItem(k);
    location.replace('landing.html');
  };
  dialog.oncancel=e=>{if(!category||saving)e.preventDefault();};
  $('work-exit').onclick=()=>category?dialog.close():leave();
  function open(){
    $('work-exit').textContent=category?'Cancel':'Sign out';
    $('work-title').textContent=category?'Your work category':'Welcome to Meteorium';
    $('work-welcome').hidden=!!category;
    $('work-options').replaceChildren();
    for(const [key,[title,description]] of Object.entries(roles)){
      const label=document.createElement('label'),input=document.createElement('input');
      input.type='radio';input.name='category';input.value=key;input.required=true;
      input.checked=key===category;
      const copy=document.createElement('span'),heading=document.createElement('b');
      heading.textContent=title;copy.append(heading,description);
      label.append(input,copy);$('work-options').append(label);
    }
    $('work-save').disabled=!category;
    $('work-save').textContent=category?'Save category':'Save and continue →';
    $('work-form').onchange=()=>{$('work-save').disabled=false;};
    status('');
    if(!dialog.open)dialog.showModal();
  }
  function apply(user,first){
    category=user.work_category;
    warning.hidden=true;
    localStorage.setItem('prx_user',JSON.stringify(user));
    if($('work-current')){
      $('work-current').textContent=roles[category][0];
      $('work-change').disabled=false;
      $('work-change').onclick=open;
    }
    window.MeteoriumCategory=category;
    dialog.close();
    document.dispatchEvent(new CustomEvent('meteorium-category',{detail:{category,first}}));
  }
  async function profile(key){
    if(!current())throw Error();
    const res=await fetch('https://prexus-intelligence.onrender.com/me',{
      method:key?'PUT':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:key?JSON.stringify({work_category:key}):undefined,cache:'no-store',redirect:'error',
      credentials:'omit',signal:AbortSignal.timeout(75000)
    });
    if(res.status===401){leave();throw Error();}
    if(!res.ok)throw Error();
    const data=await res.json();
    if(!current())throw Error();
    return data;
  }
  async function load(){
    if(loading||!current())return;
    loading=true;retry.disabled=true;
    try{
      const user=await profile();
      if(!user?.id || typeof user.work_category!=='string')throw Error();
      warning.hidden=true;
      if(valid(user.work_category))apply(user,false);
      else if(user.work_category==='')open();
      else throw Error();
    }catch(_){
      if(!current())return;
      // An unavailable or incompatible profile is not an unconfigured account.
      // Keep the production workspace accessible without repeating onboarding.
      warningText.textContent='Work category could not be verified. ';
      warning.hidden=false;
      if($('work-current'))$('work-current').textContent='Profile unavailable. Retry to check your saved category.';
    }finally{loading=false;retry.disabled=false;}
  }
  $('work-form').onsubmit=async e=>{
    e.preventDefault();
    if(saving||!current())return;
    const key=new FormData(e.target).get('category');
    saving=true;$('work-save').disabled=true;
    try{
      if(!valid(key)){status('Choose a work category.');return;}
      status('Saving your category…');
      dialog.querySelector('fieldset').disabled=true;
      await profile(key);
      const user=await profile();
      if(!user?.id||user.work_category!==key)throw Error();
      apply(user,!category);
    }catch(_){status('Save could not be confirmed. Retry before continuing.');}
    finally{
      saving=false;dialog.querySelector('fieldset').disabled=false;
      $('work-save').disabled=!!$('work-options').children.length&&!dialog.querySelector('input:checked');
    }
  };
  // Only a successful, authenticated profile read can trigger onboarding.
  // Never display the welcome dialog while waiting for the gateway.
  void load();
})();
