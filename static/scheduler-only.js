(() => {
  'use strict';
  window.CeasefireDialogs ??= {
    confirm: (title, detail) => Promise.resolve(window.confirm(detail ? title+'\n'+detail : title)),
    message: text => window.alert(text),
  };
  const signOut=document.getElementById('staff-portal-sign-out');
  function hasUnsavedChanges() {
    return window.ClassifireForms.hasUnsavedChanges() || window.ClassifireHomeDashboards.isDirty()
      || window.CeasefireScheduler.hasUnsavedChanges();
  }
  signOut.addEventListener('click',()=>window.CeasefireScheduler.openSignOut(signOut,hasUnsavedChanges).catch(error=>window.alert(error.message)));
  window.addEventListener('beforeunload',event=>{
    if (window.ClassifireAccess.signedOut) return;
    if (hasUnsavedChanges() || window.ClassifireForms.isBusy() || window.ClassifireHomeDashboards.isBusy() || window.CeasefireScheduler.hasPendingOperation()) {
      event.preventDefault(); event.returnValue='';
    }
  });
  window.CeasefireScheduler.init({root:document.getElementById('scheduler-root')});
  const navigation=document.getElementById('technician-navigation');
  const buttons=[...navigation.querySelectorAll('[data-technician-view]')];
  let current='scheduler',bootDashboardPending=true;
  async function selectView(button){
    bootDashboardPending=false;
    const target=button.dataset.technicianView;
    if(target===current)return true;
    if(target==='dashboards' && window.ClassifireDashboardNavigation.shouldReturn())return window.ClassifireDashboardNavigation.returnToDashboard();
    if(current==='forms' && !await window.ClassifireForms.leave())return;
    if(current==='technical')window.CeasefireLibraries.leave();
    if(current==='scheduler' && !await window.CeasefireScheduler.leave())return;
    if(current==='dashboards')window.ClassifireHomeDashboards.deactivate();
    window.ClassifireDashboardNavigation.viewChanged();
    current=target;
    for(const control of buttons){
      const active=control===button;
      control.setAttribute('aria-pressed',String(active));
      document.getElementById('view-'+control.dataset.technicianView).hidden=!active;
    }
    if(target==='forms')return window.ClassifireForms.activate();
    if(target==='dashboards')await window.ClassifireHomeDashboards.open();
    if(target==='technical')await window.CeasefireLibraries.open('technical');
    if(target==='scheduler')await window.CeasefireScheduler.activate();
    return true;
  }
  for(const button of buttons)button.addEventListener('click',()=>selectView(button));
  async function openDashboardSource(source,row){
    if(source==='time_entries'){
      if(!await selectView(buttons.find(control=>control.dataset.technicianView==='scheduler')))return false;
      return window.CeasefireScheduler.openTimeEntry(row?.link);
    }
    if(source!=='forms' || !await selectView(buttons.find(control=>control.dataset.technicianView==='forms')))return false;
    return window.ClassifireForms.openRecords(row?.link?.id);
  }
  window.ClassifireDashboardNavigation=window.createDashboardRecordNavigation(openDashboardSource,
    ()=>selectView(buttons.find(control=>control.dataset.technicianView==='dashboards')));
  async function restoreDashboard(){
    const {user}=await window.ClassifireAccess.ready;
    navigation.hidden=!['technician','technician_plus'].includes(user?.account_type);
    if(navigation.hidden || !bootDashboardPending || location.search || location.hash)return;
    if(await window.ClassifireHomeDashboards.shouldResume() && bootDashboardPending){
      await selectView(buttons.find(control=>control.dataset.technicianView==='dashboards'));
    }
  }
  void Promise.all([window.CeasefireScheduler.activate(),restoreDashboard()]).finally(()=>window.ClassifireBoot?.ready());
})();
