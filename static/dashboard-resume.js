/* The database follows desktop launches onto their new loopback port. A local
   outbox covers refreshes while the latest search or page change is in flight. */
(() => {
  'use strict';
  const scopes=new Map();
  function current() {
    const user=window.ClassifireAccess?.user;
    if(!user?.id)return null;
    const key='classifire.dashboard-resume.v1.'+JSON.stringify([user.id,user.role,user.account_type]);
    if(!scopes.has(key))scopes.set(key,{key,member:user.id,access:user.role+':'+(user.account_type||''),latest:null});
    return scopes.get(key);
  }
  function pendingFromDisk(scope) {
    try {
      const value=JSON.parse(localStorage.getItem(scope.key));
      if(Number.isSafeInteger(value?.stamp)&&value.stamp>0&&typeof value.view?.active==='boolean')return value;
    }catch{/* Storage is optional. */}
    return null;
  }
  function newest(...records) {
    return records.reduce((prior,next)=>next&&(!prior||next.stamp>prior.stamp)?next:prior,null);
  }
  function headers(scope) {
    return {'Content-Type':'application/json','X-CRM-Member':scope.member,'X-Dashboard-Access':scope.access};
  }
  function acknowledge(scope,stamp) {
    if(scope.pending?.stamp<=stamp)scope.pending=null;
    if(pendingFromDisk(scope)?.stamp<=stamp){
      try{localStorage.removeItem(scope.key);}catch{/* Keep the retryable local copy. */}
    }
  }
  async function send(scope,entry) {
    try {
      const response=await fetch('/api/dashboards/resume',{method:'POST',headers:headers(scope),
        body:JSON.stringify(entry),keepalive:true,cache:'no-store'});
      if(!response.ok)return false;
      acknowledge(scope,entry.stamp);
      return true;
    }catch{return false;}
  }
  function flush() {
    const scope=current();
    if(!scope)return Promise.resolve(true);
    clearTimeout(scope.timer);
    const entry=scope.pending;
    if(!entry)return Promise.resolve(true);
    if(scope.sending?.stamp===entry.stamp)return scope.sending.result;
    const result=send(scope,entry);
    scope.sending={stamp:entry.stamp,result};
    return result.finally(()=>{if(scope.sending?.stamp===entry.stamp)scope.sending=null;});
  }
  function remember(view) {
    const scope=current();
    if(!scope)return;
    if(scope.latest && JSON.stringify(scope.latest.view)===JSON.stringify(view))return;
    const prior=newest(scope.latest,pendingFromDisk(scope));
    const stamp=Math.max(Math.floor((performance.timeOrigin+performance.now())*1000),(prior?.stamp||0)+1);
    scope.pending=scope.latest={stamp,view};
    try{localStorage.setItem(scope.key,JSON.stringify(scope.pending));}catch{/* SQLite still saves the view. */}
    clearTimeout(scope.timer);
    scope.timer=setTimeout(flush,220);
  }
  async function read() {
    const scope=current();
    if(!scope)return null;
    if(scope.reading)return scope.reading;
    scope.reading=(async()=>{
      let server=null;
      try {
        const response=await fetch('/api/dashboards/resume',{cache:'no-store',headers:headers(scope)});
        if(response.ok)server=(await response.json()).resume;
        else if([401,403,409].includes(response.status))return null;
      }catch{/* An unsent local change can still restore this browser's view. */}
      if(scope!==current())return null;
      const outbox=newest(scope.pending,pendingFromDisk(scope));
      scope.latest=newest(scope.latest,server,outbox);
      if(outbox && server && server.stamp>=outbox.stamp)acknowledge(scope,server.stamp);
      else if(outbox&&outbox.stamp===scope.latest.stamp){scope.pending=outbox;void flush();}
      return scope.latest?.view||null;
    })();
    try{return await scope.reading;}finally{scope.reading=null;}
  }
  window.addEventListener('pagehide',flush);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)void flush();});
  window.ClassifireDashboardResume={read,remember,flush};
})();
