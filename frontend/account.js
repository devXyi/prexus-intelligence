'use strict';
const API = 'https://prexus-intelligence.onrender.com';
const el = id => document.getElementById(id);
// Decorative elevation lines. No map tiles, telemetry or external scripts.
function drawTerrain(){
  const layers = ['#488e8d','#297879','#166168','#104956','#0b3546','#082938','#071e31'];
  const svg = 'http://www.w3.org/2000/svg';
  layers.forEach((fill,j)=>{
    for(let k=0;k<26;k++){
      const line = document.createElementNS(svg,'path');
      let d = '';
      for(let x=-4;x<=764;x+=4){
        const t = x/119 + j*2.1 + k*.014;
        const y = 383 + j*48 + k*4.8 + 46*Math.sin(t) + 22*Math.cos(t*2.3) +
          12*Math.sin(t*4.4 + j) + 5*Math.cos(t*10) + 2*Math.sin(t*22);
        d += (x===-4?'M':'L') + x + ' ' + y.toFixed(1);
      }
      line.setAttribute('d',d + (k?'':' L764 960H-4Z'));
      line.setAttribute('fill',k?'none':fill);
      line.setAttribute('stroke','#99eee0');
      line.setAttribute('stroke-width',k?'.65':'1.3');
      line.setAttribute('stroke-opacity',k ? String(.44-k*.012) : '.8');
      el('terrain').appendChild(line);
    }
  });
}
document.addEventListener('DOMContentLoaded', () => {
  if (window.matchMedia && window.matchMedia('(min-width:861px)').matches) drawTerrain();
});
