/* Workspace controls for the Meteorium page. Loaded after the inline app. */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const buttons = Array.from(document.querySelectorAll('.drawer-trigger'));
  const compact = matchMedia('(max-width: 1060px)');
  const shade = document.createElement('button');
  shade.type = 'button';
  shade.id = 'drawer-shade';
  shade.hidden = true;
  shade.setAttribute('aria-label', 'Close panel');
  $('shell').appendChild(shade);
  let active;
  function close() {
    if (!active) return;
    $(active.getAttribute('aria-controls')).classList.remove('drawer-open');
    active.setAttribute('aria-expanded', 'false');
    active.focus();
    active = null;
    shade.hidden = true;
  }
  window.closeMeteoDrawer = close;
  shade.onclick = close;
  compact.addEventListener('change', close);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
  buttons.forEach(button => {
    button.onclick = () => {
      const toggle = active !== button;
      close();
      if (!toggle) return;
      active = button;
      const panel = $(button.getAttribute('aria-controls'));
      button.setAttribute('aria-expanded', 'true');
      shade.hidden = false;
      panel.classList.add('drawer-open');
      panel.tabIndex = -1;
      panel.focus();
    };
  });
  document.querySelectorAll('.ri,.ni').forEach(el => {
    el.tabIndex = 0;
    el.setAttribute('role', 'button');
    if (el.title) el.setAttribute('aria-label', el.title);
    el.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); el.click(); }
    });
  });

  // A demo, an unverified gateway and an unconfigured provider never issue prompts.
  const demo = window.METEORIUM_DEMO || new URLSearchParams(location.search).get('demo') === '1';
  const tabs = Array.from(document.querySelectorAll('.model-tab'));
  const send = $('ai-send'), input = $('ai-input'), status = $('model-status-text');
  const warning = document.createElement('p');
  warning.className = 'model-notice';
  warning.textContent = 'Messages go to the selected AI provider. Omit sensitive information.';
  input.parentElement.after(warning);
  input.setAttribute('aria-label', 'Message Meto AI');
  input.placeholder = 'Ask about climate risk…';
  send.disabled = input.disabled = true;
  tabs.forEach(tab => { tab.disabled = true; });
  if (demo) {
    status.textContent = 'Demo · external AI disabled';
    warning.textContent = 'Illustrative portfolio and scenarios. Sign in for connected services.';
    window.checkAPI = function () {
      STATE.apiOnline = false;
      $('api-lbl').textContent = 'ILLUSTRATIVE DEMO';
      $('api-lbl').style.color = '#F6B956';
      $('rp-mode').textContent = 'DEMO';
    };
    return;
  }
  if (!tok()) return;
  async function providers() {
    try {
      const response = await fetch(API_BASE + '/ai/providers', {headers:authH(), signal:AbortSignal.timeout(75000)});
      if (response.status === 401) return handleExpired();
      if (!response.ok) throw Error('Configuration unavailable');
      const config = await response.json();
      tabs.forEach(tab => {
        tab.disabled = config[tab.dataset.model] !== true;
        tab.title = tab.disabled ? 'Provider unavailable' : tab.textContent.trim();
      });
      const first = tabs.find(t => !t.disabled);
      if (!first) { status.textContent = 'No AI providers configured'; return; }
      first.click();
      send.disabled = input.disabled = false;
    } catch (_) {
      status.textContent = 'AI status unavailable';
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'tag cobalt';
      retry.textContent = 'Retry';
      retry.onclick = () => { retry.remove(); providers(); };
      status.after(retry);
    }
  }
  providers();
})();
