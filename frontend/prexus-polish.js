/* Prexus polish: a light visual upgrade that sits on top of your original index.html.
   Add this one line just before </head>:   <script src="prexus-polish.js"></script>
   Nothing in your markup is replaced or removed. Delete the line to undo it. */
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
footer{padding-bottom:max(44px,env(safe-area-inset-bottom))}

/* Nav controls: an outlined pill for Book a demo, the hamburger button stays as it was */
.nav-cta{padding:9px 18px;border:1px solid rgba(236,230,216,.34);border-radius:99px;background:none;box-shadow:none;font:400 14px var(--f-ui);letter-spacing:0;text-transform:none;color:var(--ice)}
.nav-cta:hover{background:rgba(236,230,216,.08);border-color:rgba(236,230,216,.65);color:var(--ice)}
/* Menu: the dropdown becomes a full-screen panel with large serif links */
.menu-dropdown{top:0;right:0;bottom:0;left:0;width:auto;z-index:399;overflow-y:auto;padding:max(96px,16vh) clamp(20px,5vw,72px) 40px;background:rgba(7,9,11,.97);border:0;border-radius:0;box-shadow:none;-webkit-backdrop-filter:none;backdrop-filter:none;transform:none;visibility:hidden;transition:opacity .35s,visibility .35s}
.menu-dropdown.visible{opacity:1;visibility:visible;transform:none;pointer-events:none}
.menu-dropdown.visible a{pointer-events:auto}
.menu-item{display:block;width:max-content;max-width:100%;padding:2px 0;border-radius:0;font:300 clamp(34px,7vw,66px)/1.14 'Fraunces',Georgia,serif;letter-spacing:-.025em;text-transform:none;color:var(--ice);transition:color .2s}
.menu-item:hover{background:none;color:#f0b592}
.menu-item .arr,.menu-divider{display:none}
.menu-item.sub{padding-left:0;font-size:clamp(22px,3.4vw,32px);color:#a09b90}
.menu-item.sub:hover{color:#f0b592}
.menu-section-label{margin:28px 0 6px;padding:0;font:400 14px var(--f-ui);letter-spacing:0;text-transform:none;color:#6e6a61}
body:has(.menu-dropdown.visible){overflow:hidden}
.nav:has(.menu-btn.open){background:transparent;-webkit-backdrop-filter:none;backdrop-filter:none;box-shadow:none;border-bottom-color:transparent}
.nav:has(.menu-btn.open)::before,.nav:has(.menu-btn.open)::after{opacity:0}
@media(max-width:600px){.nav-cta{padding:8px 14px;margin-right:6px}}`;

  var st = document.createElement('style');
  st.textContent = css;
  document.head.appendChild(st);
  var fl = document.createElement('link');
  fl.rel = 'stylesheet';
  fl.href = 'https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,300&display=swap';
  document.head.appendChild(fl);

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
    var cta = document.querySelector('.nav-cta');
    if (cta && /^book a demo$/i.test(cta.textContent.trim())) cta.textContent = 'Book a demo';
    var names = { 'sign in': 'Sign in', 'book demo': 'Book a demo', 'plans & pricing': 'Plans & pricing', 'privacy policy': 'Privacy policy' };
    document.querySelectorAll('.menu-item').forEach(function (a) {
      var t = a.firstChild, k = t && t.nodeType === 3 ? t.nodeValue.trim().toLowerCase() : '';
      if (names[k]) t.nodeValue = names[k];
    });
  });
})();