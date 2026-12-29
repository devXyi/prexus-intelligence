/* Apply whitelisted display preferences before the first paint on every workspace page. */
(function () {
  'use strict';
  const key='meteorium.appearance.v1';
  const choices={
    theme:{black:'Black',graphite:'Graphite',umber:'Warm grey'},
    accent:{gold:'Sand',white:'White',sage:'Sage',lilac:'Lilac',sky:'Sky',peach:'Peach'},
    font:{system:'System sans',humanist:'Trebuchet',classic:'Georgia',mono:'Monospace'},
    size:{regular:'Standard',large:'Large',largest:'Extra large'}
  };
  const root=document.documentElement;
  const fields=Object.keys(choices);
  function valid(raw) {
    return Object.fromEntries(fields.map(k=>[k,Object.hasOwn(choices[k],raw?.[k])?
      raw[k]:Object.keys(choices[k])[0]]));
  }
  function stored(){
    try{return valid(JSON.parse(localStorage.getItem(key)));}
    catch(_){return valid();}
  }
  function apply(values){
    for(const k of fields)root.dataset[k]=values[k];
    document.dispatchEvent(new Event('meteorium-appearance'));
  }
  let saved=stored();
  apply(saved);
  document.addEventListener('DOMContentLoaded',()=>{
    const dialog=document.createElement('dialog');
    dialog.id='appearance';
    dialog.setAttribute('aria-labelledby','appearance-title');
    dialog.innerHTML='<div class="guide-bar"><h2 id="appearance-title">Appearance settings</h2>'+
      '<button class="close" aria-label="Close settings">×</button></div>'+
      '<div class="appearance-fields"><p>Preview changes across Meteorium. Save them on this browser.</p>'+
      '<label>Theme<select name="theme"></select></label>'+
      '<fieldset><legend>Accent color</legend><div class="swatches"></div></fieldset>'+
      '<label>Font<select name="font"></select></label>'+
      '<label>Text size<select name="size"></select></label>'+
      '<p role="status"></p></div><div class="guide-footer">'+
      '<button class="inline-help" id="appearance-reset">Reset defaults</button>'+
      '<button class="tool" id="appearance-cancel">Cancel</button>'+
      '<button class="tool primary" id="appearance-save">Save</button></div>';
    document.body.append(dialog);
    const find=s=>dialog.querySelector(s);
    const selects=dialog.querySelectorAll('select');
    let draft;
    function preview(values){
      draft=values;
      for(const select of selects)select.value=draft[select.name];
      for(const b of dialog.querySelectorAll('[data-accent]')){
        b.setAttribute('aria-pressed',String(b.dataset.accent===draft.accent));
      }
      apply(draft);
    }
    for(const [id,title] of Object.entries(choices.accent)){
      const button=document.createElement('button');
      button.textContent=title;button.dataset.accent=id;
      button.onclick=()=>preview({...draft,accent:id});
      find('.swatches').appendChild(button);
    }
    for(const select of selects){
      for(const [id,title] of Object.entries(choices[select.name]))select.add(new Option(title,id));
      select.onchange=()=>preview({...draft,[select.name]:select.value});
    }
    find('#appearance-reset').onclick=()=>preview(valid());
    find('#appearance-cancel').onclick=find('.close').onclick=()=>dialog.close();
    dialog.onclose=()=>apply(saved);
    find('#appearance-save').onclick=()=>{
      try {localStorage.setItem(key,JSON.stringify(draft));}
      catch(_){
        saved=draft;
        find('[role=status]').textContent='Browser storage is unavailable. Your changes apply to this page only.';
        return;
      }
      saved=draft;dialog.close();
    };
    document.addEventListener('click',e=>{
      if(!e.target.closest('[data-appearance]'))return;
      find('[role=status]').textContent='';
      preview(saved);
      dialog.showModal();
    });
    window.addEventListener('storage',e=>{
      if(e.key===key || e.key===null){saved=stored();if(!dialog.open)apply(saved);}
    });
  });
})();
