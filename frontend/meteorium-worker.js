/* Network only. Account pages, API replies and forecasts never enter a worker cache. */
'use strict';
const pages=new Set(['landing.html','meteorium.html','review.html','lab.html','company.html']
  .map(name=>new URL(name,self.registration.scope).pathname));
self.addEventListener('fetch',event=>{
  const request=event.request,url=new URL(request.url);
  if(request.method!=='GET'||request.mode!=='navigate'||url.origin!==self.location.origin||!pages.has(url.pathname))return;
  event.respondWith(fetch(request).catch(()=>new Response(
    '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<title>Meteorium</title><style>body{background:#0c1012;color:#eee;font:17px/1.6 system-ui;margin:15vh auto;max-width:32em;padding:24px}a{color:#efc37e}</style>'+
    '<h1>Meteorium</h1><p>Continuum needs a connection to verify your session and refresh forecasts. No data is being shown offline.</p>'+
    '<p>To review a signed release offline, open the Episteme workspace in the desktop application.</p>'+
    '<a href="meteorium.html?demo=0">Retry Continuum</a></html>',
    {status:503,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store',
      'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'"}})));
});
