(function () {
  'use strict';

  /* 1. Styles. Appended after the page's own, so they win the cascade. */
  var css = `
:root{color-scheme:dark;--muted:#85807a}
::selection{background:rgba(240,181,146,.35);color:#fff}
a:focus-visible,button:focus-visible{outline:2px solid var(--ice);outline-offset:4px}

/* Secondary text that dipped below readable contrast */
.hero-stat-source{color:rgba(232,217,200,.4)}
.hero-tagline,.cta-note,.compliance-bar{color:rgba(232,217,200,.42)}
.hero-eyebrow,.section-eyebrow{color:rgba(232,217,200,.58)}
.nav-links a{color:rgba(232,217,200,.58)}
.menu-item.sub{color:rgba(232,217,200,.52)}
.menu-section-label{color:rgba(232,217,200,.4)}
.layer-desc{color:rgba(232,217,200,.55)}
.layer-pill{color:rgba(232,217,200,.5)}
.need-body,.cap-body,.module-desc{color:rgba(232,217,200,.62)}
.brief-doc{color:rgba(232,217,200,.64)}

/* An editorial voice for the short intro lines */
.hero-body,.section-lead,.cta-body{font-family:var(--f-serif);font-style:italic;font-weight:300;font-size:18px;color:rgba(232,217,200,.68);text-wrap:pretty}
.hero-body{max-width:520px}
.section-h2,.cta-h2,.need-title{text-wrap:balance}

/* Dusk light: a warm horizon under the hero, echoed behind the closing call to action */
.hero::after{content:'';position:absolute;inset:0;z-index:1;pointer-events:none;background:radial-gradient(80% 34% at 50% 100%,rgba(240,181,146,.17),rgba(143,163,190,.07) 55%,transparent 80%)}
.cta-section{background:radial-gradient(70% 80% at 50% 120%,rgba(240,181,146,.2),rgba(143,163,190,.08) 46%,transparent 74%),var(--void)}
.divider{background:linear-gradient(90deg,transparent,rgba(232,217,200,.16) 30%,rgba(240,181,146,.26) 50%,rgba(232,217,200,.16) 70%,transparent)}
.pipeline-section,.modules-section{background:radial-gradient(ellipse 60% 50% at 50% 0%,rgba(240,181,146,.045),transparent 60%),var(--deep)}
#scroll-progress{background:linear-gradient(90deg,transparent,rgba(232,217,200,.5) 25%,rgba(240,181,146,.8) 65%,transparent)}

/* Small hover and device refinements */
.module-art{transition:filter .4s}
a.module-card:hover .module-art{filter:saturate(1.2) brightness(1.1)}
footer{padding-bottom:max(44px,env(safe-area-inset-bottom))}`;

  var st = document.createElement('style');
  st.textContent = css;
  document.head.appendChild(st);

  /* 2. Globe: swap the flat grey halo for a dusk limb, warm at the edge and cooling outward. */
  function patch() {
    if (typeof IntelGlobe !== 'function' || typeof THREE === 'undefined' || IntelGlobe.dusk) return;
    IntelGlobe.dusk = true;
    IntelGlobe.prototype._buildAtmosphere = function () {
      var R = 1.22, T = THREE;
      var mat = new T.ShaderMaterial({
        transparent: true, depthWrite: false, side: T.BackSide,
        uniforms: {
          a: { value: new T.Color(0xf0b592) },
          b: { value: new T.Color(0x8fa3be) },
          m: { value: Math.sqrt(1 - 1 / (R * R)) },
          k: { value: 0.55 }
        },
        vertexShader: 'varying vec3 n;void main(){n=normalize(normalMatrix*normal);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
        fragmentShader: 'uniform vec3 a,b;uniform float m,k;varying vec3 n;void main(){float t=clamp(-n.z/m,0.0,1.0);gl_FragColor=vec4(mix(b,a,t),pow(t,2.4)*k);}'
      });
      this.scene.add(new T.Mesh(new T.SphereGeometry(R, 64, 40), mat));
      this.atmoMat = null;
    };
  }
  patch();
  document.addEventListener('DOMContentLoaded', function () {
    document.head.appendChild(st); /* move to the end of <head> wherever the script tag was placed */
    patch();
  });
})();
