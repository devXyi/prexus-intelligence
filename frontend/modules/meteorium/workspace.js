/* Workspace controls for the Meteorium page. Loaded after the inline app. */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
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
      warning.textContent = 'Sign in to use AI with a connected provider.';
    };
    return;
  }
  if (!tok()) return;
  let config={};
  function selectProvider() {
    const model = picker.value;
    send.disabled = input.disabled = !model;
    if (!model) return;
    chooseModel(model);
    $('fallback-opt').hidden = model !== 'openai' || config.router===false;
    if(model==='agent'){
      const source={local:'Local',free:'OpenRouter Free',router:'OpenRouter',fireworks:'Fireworks',openai:'OpenAI'}[config.agent.provider];
      status.textContent=source;
      warning.textContent=(config.agent.provider==='free'?'OpenRouter chooses a free model per request.':'Your agent uses '+config.agent.model+' via '+source+'.')+' Instructions and chat messages are sent. No company data is attached automatically.';
      return;
    }
    if(model==='free'){
      status.textContent='Auto';
      warning.textContent='OpenRouter chooses a free model for each message. The provider can vary. Use public information only.';
      return;
    }
    if(model==='openai' && config.router===false){
      status.textContent=config.local_only?'Local':'Configured endpoint';
      warning.textContent='Messages go to the operator-configured model.';
      return;
    }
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
      config=cfg;
      if(cfg.local_only)$('personal-menu').hidden=true;
      // Require the new personal-storage capability too, including during rolling deploys.
      manage.hidden = cfg.claude_storage !== true;
      picker.replaceChildren();
      if(cfg.free_router===true && cfg.local_only!==true){
        picker.add(new Option('OpenRouter Free · automatic','free'));
      }
      if(cfg.openai===true){
        if(cfg.openai_label){
          MODEL_CFG.openai.name=MODEL_CFG.openai.label=cfg.openai_label;
        }
        picker.add(new Option(cfg.openai_label||'GPT-OSS 120B','openai'));
      }
      if (cfg.gemini === true) {
        picker.add(new Option('Gemini Hydrogen','gemini'));
        picker.add(new Option('Gemini Helium','helium'));
      }
      if (cfg.claude_storage === true && cfg.claude === true) {
        if (!picker.length) picker.add(new Option('Select a model',''));
        picker.add(new Option('Claude Haiku 4.5','claude'));
      }
      if(cfg.agent?.version && cfg.agent.label){
        const a=cfg.agent;
        MODEL_CFG.agent={
          name:a.label,label:a.label,color:'#71e6cf',endpoint:'/api/v1/agent/chat',
          buildPayload:messages=>({version:a.version,messages}),parseResponse:data=>data.reply
        };
        CHAT.agent=[];
        if(!picker.length)picker.add(new Option('Select a model',''));
        picker.add(new Option(a.label+' · My agent','agent'));
        if(location.hash==='#agent')picker.value='agent';
      }
      if (location.hash==='#agent') {
        const openChat=()=>$('chat-tab').click();
        if(document.readyState==='complete')openChat();
        else window.addEventListener('load',openChat,{once:true});
        if(picker.value!=='agent'){
          picker.add(new Option('Select a model',''),0);
          picker.value='';
          warning.textContent='Your saved agent is unavailable. Check its settings or explicitly choose another model.';
        }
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
