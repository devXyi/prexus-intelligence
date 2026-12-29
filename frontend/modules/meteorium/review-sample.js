/* Synthetic inputs for the signed-out test environment only. No HTTP client. */
(function(){
  'use strict';
  if(window.METEORIUM_DEMO!==true || localStorage.getItem('prx_token'))return;
  window.sampleReview={
    sites:[
      {name:'Training warehouse',lat:19.076,lon:72.878},
      {name:'Training depot',lat:26.847,lon:80.947},
      {name:'Partial coverage example',lat:28.614,lon:77.209}
    ],
    async request(q){
      const core=window.MeteoriumReview,now=Date.now(),step=21600000,base=Math.floor(now/step)*step;
      const rain=q.metric==='precipitation',gap=q.lat===28.614;
      const date=t=>new Date(t).toISOString();
      const end=Math.min(now+600000,base+step);
      const sources=await Promise.all(core.models.map(async (dataset,index)=>{
        if(gap&&index)return {dataset,status:'unavailable'};
        return {dataset,status:'usable',model_run:date(base-step),retrieved_at:date(now),expires_at:date(end),
          attribution:'Synthetic test values only.',grid:{lat:q.lat,lon:q.lon},offset_km:0,
          snapshot_sha256:await core.hash(['sample',q,dataset,now])};
      }));
      const windows=[];
      const values=rain?[[0,0],[3,1],[12,9],[1,0]]:[[25,26],[34,35],[37,35],[29,29]];
      for(let i=0;i<4;i++){
        const t=base+(i+1)*step;
        if(rain && t-step<now)continue;
        const pair=values[i].map((v,j)=>gap&&j?null:q.lat===26.847?v+3:v);
        windows.push({start:date(rain?t-step:t),end:date(t),values:pair,available:gap?1:2,status:core.classify(pair,q.threshold)});
      }
      const first=windows.find(w=>w.values.some(v=>Number.isFinite(v)&&v>=q.threshold));
      const result={version:'site-review-v1',type:'SAMPLE_SCREEN',request:q,unit:core.units[q.metric],comparison:'>=',
        issued_at:date(now),expires_at:date(end),sources,windows,first_crossing:first?.start||null,
        paired:gap?0:windows.length,coverage:gap?'partial':'complete'};
      result.report_sha256=await core.hash(result);
      return result;
    }
  };
})();
