/* Personal shortcuts save query settings. The dashboard supplies and opens the live list. */
'use strict';
window.createDashboardListTools = function ({el, tr, icon, button, field, api, openList}) {

  function savedMenu(dashboardId) {
    const menu=el('details','dash-menu dash-saved-menu');
    const toggle=el('summary','button secondary');
    toggle.append(icon('bookmark'),el('span','',tr('Saved lists')));
    const panel=el('div','dash-menu-panel');
    const feedback=el('p','helper');
    feedback.setAttribute('role','status');
    menu.append(toggle,panel);
    let request=0;
    async function fill() {
      const current=++request;
      feedback.textContent=tr('Loading…');
      panel.replaceChildren(feedback);
      try {
        const {lists}=await api('/saved-lists?id='+encodeURIComponent(dashboardId));
        if(!menu.isConnected||current!==request||!menu.open)return;
        feedback.textContent=lists.length?'':tr('No saved lists.');
        for(const saved of lists){
          const row=el('div','dash-saved-row');
          const open=el('button','dash-record-link',saved.title);
          open.type='button';
          open.addEventListener('click',async()=>{
            if(open.disabled)return;
            open.disabled=true;
            try { await openList(dashboardId,saved); }
            catch(error){feedback.textContent=error.message;}
            finally {open.disabled=false;}
          });
          const remove=button('Remove',async()=>{
            if(remove.disabled)return;
            remove.disabled=true;
            try {
              await api('/saved-lists',{operation:'remove',dashboardId,id:saved.id});
              if(!menu.isConnected)return;
              await fill();
              if(menu.open)(panel.querySelector('button')||toggle).focus();
            }catch(error){feedback.textContent=error.message;remove.disabled=false;}
          },{glyph:'close',only:true});
          remove.setAttribute('aria-label',tr('Remove {0}',[saved.title]));
          remove.title=remove.getAttribute('aria-label');
          row.append(open,remove);panel.append(row);
        }
      }catch(error){if(menu.isConnected&&current===request)feedback.textContent=error.message;}
    }
    menu.addEventListener('toggle',()=>{if(menu.open)void fill();});
    menu.addEventListener('focusout',event=>{
      if(event.relatedTarget&&!menu.contains(event.relatedTarget))menu.open=false;
    });
    menu.addEventListener('keydown',event=>{
      if(event.key==='Escape'){event.preventDefault();menu.open=false;toggle.focus();}
    });
    return menu;
  }

  function addSaveAction({dialog,head,suggestTitle,getTarget}) {
    const form=el('form','dash-save-list');
    form.id='dash-save-list-form';
    form.hidden=true;
    const name=el('input');
    name.required=true;name.maxLength=120;
    const save=el('button','button primary',tr('Save'));
    save.type='submit';
    const feedback=el('p','dash-search-status');
    feedback.setAttribute('role','status');
    let attempt=null;
    const toggle=button('Save list',()=>{
      if(form.hidden){
        attempt=null;
        name.value=suggestTitle().slice(0,120);
        form.hidden=false;feedback.textContent='';
        toggle.setAttribute('aria-expanded','true');name.focus();name.select();
      }else closeForm();
    },{glyph:'bookmark'});
    toggle.setAttribute('aria-expanded','false');
    toggle.setAttribute('aria-controls',form.id);
    function closeForm(){
      form.hidden=true;toggle.setAttribute('aria-expanded','false');toggle.focus();
    }
    const cancel=button('Cancel',closeForm);
    form.append(field('List name',name),save,cancel);
    form.addEventListener('submit',async event=>{
      event.preventDefault();
      if(save.disabled||!name.value.trim()){name.focus();return;}
      save.disabled=true;cancel.disabled=true;toggle.disabled=true;
      try {
        const payload={operation:'save',title:name.value.trim(),...getTarget()};
        const key=JSON.stringify(payload);
        // Keep the same ID if the user retries after a lost response.
        if(attempt?.key!==key){
          const id=crypto.randomUUID?.() || 'list-'+Date.now()+'-'+Math.random().toString(36).slice(2);
          attempt={key,id};
        }
        await api('/saved-lists',{...payload,id:attempt.id});
        if(dialog.open){toggle.disabled=false;closeForm();feedback.textContent=tr('List saved.');}
      }catch(error){if(dialog.open)feedback.textContent=error.message;}
      finally {save.disabled=false;cancel.disabled=false;toggle.disabled=false;}
    });
    const actions=el('div','dash-actions');
    actions.append(toggle,head.lastElementChild);
    head.append(actions);
    head.after(form,feedback);
  }
  return {savedMenu,addSaveAction};
};
