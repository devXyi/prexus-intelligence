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
  const picker = $('model-picker'), manage = $('manage-key');
  const send = $('ai-send'), input = $('ai-input'), status = $('model-status-text');
  const warning = $('chat-disclosure');
  send.disabled = input.disabled = picker.disabled = true;
  if (demo) {
    status.textContent = 'Sample workspace';
    window.checkAPI = function () {
      STATE.apiOnline = false;
      $('api-lbl').textContent = 'ILLUSTRATIVE DEMO';
      $('api-lbl').style.color = '#F6B956';
      $('rp-mode').textContent = 'DEMO';
    };
    return;
  }
  if (!tok()) return;
  function selectProvider() {
    const model = picker.value;
    send.disabled = input.disabled = !model;
    if (!model) return;
    chooseModel(model);
    status.textContent = model === 'openai' ? 'OpenRouter' : model === 'claude' ? 'Personal' : 'Google';
    warning.textContent = model === 'claude' ?
      'Claude uses your key. Anthropic charges apply.' : 'Keep private details out of chat.';
  }
  picker.onchange = selectProvider;
  async function providers() {
    try {
      const response = await fetch(API_BASE + '/ai/providers', {headers:authH(), cache:'no-store', signal:AbortSignal.timeout(75000)});
      if (response.status === 401) return handleExpired();
      if (!response.ok) throw Error('Configuration unavailable');
      const cfg = await response.json();
      // Require the new personal-storage capability too, including during rolling deploys.
      manage.hidden = cfg.claude_storage !== true;
      picker.replaceChildren();
      if (cfg.openai === true) picker.add(new Option('GPT-OSS 120B','openai'));
      if (cfg.gemini === true) {
        picker.add(new Option('Gemini Hydrogen','gemini'));
        picker.add(new Option('Gemini Helium','helium'));
      }
      if (cfg.claude_storage === true && cfg.claude === true) {
        if (!picker.length) picker.add(new Option('Select a model',''));
        picker.add(new Option('Claude Haiku 4.5','claude'));
      }
      if (!picker.length) { status.textContent = 'No models connected'; return; }
      picker.disabled = picker.hidden = false;
      status.textContent = '';
      selectProvider();
    } catch (_) {
      status.textContent = 'Models unavailable';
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
