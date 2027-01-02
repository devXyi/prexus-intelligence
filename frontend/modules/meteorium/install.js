/* Nothing is installed without a user action. Developer fixtures have no installer. */
(() => {
  'use strict';
  if(window.METEORIUM_DEMO||!window.isSecureContext)return;
  const actions=[...document.querySelectorAll('[data-meteorium-install]')];
  if('serviceWorker' in navigator){
    navigator.serviceWorker.register('meteorium-worker.js',{scope:'./'}).catch(()=>{});
  }
  if(!actions.length||matchMedia('(display-mode: standalone)').matches)return;
  let available=null;
  const hide=()=>{for(const b of actions)b.hidden=true;};
  window.addEventListener('beforeinstallprompt',event=>{
    event.preventDefault();
    available=event;
    for(const b of actions)b.hidden=false;
  });
  window.addEventListener('appinstalled',()=>{available=null;hide();});
  for(const b of actions)b.addEventListener('click',async()=>{
    if(!available)return;
    const prompt=available;
    available=null;hide();
    try{await prompt.prompt();await prompt.userChoice;}catch(_){/* Browser controls the next prompt. */}
  });
})();
