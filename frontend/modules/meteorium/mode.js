/* Developer fixtures are available only on an explicit loopback preview URL.
   A public URL, stored flag or failed API request never enables a test session. */
(function(){
  'use strict';
  const review=!!document.getElementById('review');
  const prod=(review?'review':'meteorium')+'.html?demo=0';
  const requested=new URLSearchParams(location.search).get('demo')==='1';
  function signedIn(){
    try{return !!localStorage.getItem('prx_token');}
    catch(_){return true;} // Unknown session state must not enable fixtures.
  }
  const localPreview=['localhost','127.0.0.1','[::1]'].includes(location.hostname);
  const test=localPreview&&requested&&!signedIn();
  Object.defineProperty(window,'METEORIUM_DEMO',{value:test});
  if(!test){
    if(requested)history.replaceState(null,'',prod);
    return;
  }
  let leaving=false;
  function check(){
    if(!leaving && signedIn()){
      leaving=true;
      document.documentElement.hidden=true;
      location.replace(prod);
    }
  }
  for(const event of ['storage','pageshow','focus'])window.addEventListener(event,check);
  document.addEventListener('visibilitychange',check);
  check();
  if(leaving)return;
  const script=document.createElement('script');
  script.src='modules/meteorium/'+(review?'review-sample.js?v=2':'demo-mode.js?v=7');
  script.async=false;
  document.head.appendChild(script);
  if(!review && document.getElementById('desk')){
    const forecasts=document.createElement('script');
    forecasts.src='modules/meteorium/review-sample.js?v=2';
    forecasts.async=false;
    document.head.appendChild(forecasts);
  }
})();
