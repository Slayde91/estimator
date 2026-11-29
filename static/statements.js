(() => {
  "use strict";
  let view;
  const partialNotice = "Some project records are unavailable. Statements cover available invoices.";

  function node(tag, className, label) {
    const item = document.createElement(tag);
    if (className) item.className = className;
    if (label) text(item, label);
    return item;
  }
  function text(item, label, args = []) {
    if (window.CeasefireI18n) window.CeasefireI18n.text(item, label, args);
    else item.textContent = label.replace(/\{(\d+)\}/g, (_, index) => args[index]);
  }
  function field(label, control) {
    const item = node("label", "field");
    item.append(node("span", "", label), control);
    return item;
  }
  function button(label, className, action) {
    const control = node("button", "button " + className, label);
    control.type = "button";
    control.addEventListener("click", action);
    return control;
  }
  function close() {
    if (!view) return;
    view.request?.abort();
    clearTimeout(view.timer);
    view.panel.replaceChildren();
    view = null;
  }
  function open() {
    close();
    const panel = document.getElementById("statements-panel");
    const screen = {panel, companies:[], selected:new Set(), pager:window.ClassifirePagination.create("statements")};
    view = screen;
    const revisions = document.getElementById("statements-revisions-list");
    revisions.replaceChildren();
    let historyRequest = 0;
    async function refreshHistory() {
      const request = ++historyRequest;
      try {
        const response = await fetch("/api/documentation/statements/revisions");
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Project documents could not be loaded.");
        if (view === screen && request === historyRequest)
          window.CeasefireDocumentation.renderRevisionList(revisions,data.items,"No documents");
      } catch (error) {
        if (view === screen && request === historyRequest) revisions.replaceChildren(node("li","message error",error.message));
      }
    }
    const card = node("section","card statements-card"), form = node("form","statements-filters");
    const type = node("select"), start = node("input"), end = node("input");
    for (const [key, label] of [["activity","Activity"],["outstanding","Outstanding"]]) {
      const option = node("option","",label);
      option.value = key;
      type.append(option);
    }
    start.type = end.type = "date";
    start.required = end.required = true;
    const today = window.CeasefireScheduler.organizationToday();
    start.value = today.slice(0,8) + "01";
    const [year,month] = today.split("-").map(Number);
    const endDates = {activity:new Date(Date.UTC(year,month,0)).toISOString().slice(0,10),outstanding:today};
    end.value = endDates.activity;
    const startField = field("Start date",start);
    const update = node("button","button primary","Update");
    update.type = "submit";
    form.append(field("Statement type",type),startField,field("End date",end),update);
    const tools = node("div","statements-tools"), filter = node("input");
    filter.type = "search";
    const count = node("span","helper"), print = button("Print","primary",printSelection);
    tools.append(field("Filter by company, email or address",filter),count,print);
    const notice = node("p","helper"), result = node("p","message");
    notice.setAttribute("role","status"); result.setAttribute("role","status");
    notice.hidden = result.hidden = true;
    const scroll = node("div","statements-table-scroll"), table = node("table","statements-table");
    const header = table.createTHead().insertRow(), toggle = node("input"), wrap = node("th");
    toggle.type = "checkbox";
    toggle.setAttribute("aria-label","Select all companies");
    window.CeasefireI18n?.attr(toggle,"aria-label","Select all companies");
    wrap.scope = "col"; wrap.append(toggle); header.append(wrap);
    for(const label of ["Company","Email","Address","Outstanding Balance","Overdue"]) {
      const th = node("th","",label); th.scope="col"; header.append(th);
    }
    const body = table.createTBody(), footer = node("div");
    scroll.append(table); card.append(form,tools,notice,result,scroll,footer); panel.append(card);

    function filters() {
      // Outstanding uses only the cutoff. Keep its request valid even when the
      // user chooses a cutoff before the currently displayed activity period.
      return {statement_type:type.value, start_date:type.value==="outstanding" ? end.value : start.value, end_date:end.value};
    }
    function sameFilters(a,b) {
      return a && b && a.statement_type===b.statement_type && a.start_date===b.start_date && a.end_date===b.end_date;
    }
    function matching() {
      const needle = filter.value.trim().toLocaleLowerCase();
      return screen.companies.filter(row=>[row.company,row.email,row.address].some(value=>String(value || "").toLocaleLowerCase().includes(needle)));
    }
    function controls() {
      const rows = matching(), selectedHere = rows.filter(row=>screen.selected.has(row.id)).length;
      toggle.checked = rows.length > 0 && rows.length === selectedHere;
      toggle.indeterminate = selectedHere > 0 && selectedHere < rows.length;
      toggle.disabled = !rows.length;
      text(count,"{0} selected",[screen.selected.size]);
      print.disabled = (window.ClassifireAccess && !window.ClassifireAccess.can("edit")) || !screen.selected.size || screen.busy || screen.printing || screen.pending || !sameFilters(screen.applied,filters());
    }
    function render() {
      const rows = matching(), {start,end} = screen.pager.range(rows.length);
      body.replaceChildren();
      if (!rows.length && !screen.busy && !screen.pending) {
        const td = body.insertRow().insertCell();
        td.colSpan = header.cells.length; text(td,"No matching companies.");
      }
      for (const row of rows.slice(start,end)) {
        const tr = body.insertRow(), checked = node("input");
        checked.type = "checkbox"; checked.checked = screen.selected.has(row.id); checked.setAttribute("aria-label",row.company);
        checked.addEventListener("change",()=>{
          if (checked.checked) screen.selected.add(row.id); else screen.selected.delete(row.id);
          controls();
        });
        tr.insertCell().append(checked);
        const company = tr.insertCell();
        company.textContent = row.company;
        const rowNotice=(row.notice || "").replace(partialNotice,"").trim();
        if (rowNotice) {
          const note=node("small","statements-row-notice");
          note.textContent=rowNotice;
          company.append(note);
        }
        for (const value of [row.email,row.address,window.ClassifireCurrency.format(row.balance,screen.currency),window.ClassifireCurrency.format(row.overdue,screen.currency)]) tr.insertCell().textContent=value || "—";
      }
      footer.replaceChildren(screen.pager.render(rows.length,render));
      controls();
    }
    function message(target, label, error = false) {
      target.replaceChildren(); target.hidden = !label;
      if (label) text(target,label);
      target.classList.toggle("error",error);
    }
    async function query(criteria, polling=false) {
      screen.request?.abort();
      clearTimeout(screen.timer);
      const request = screen.request = new AbortController();
      screen.busy=true;
      if (!polling) {
        screen.pending=false;
        screen.selected.clear(); screen.companies=[]; screen.pager.reset();
        message(result,"");
      }
      message(notice,"Checking project records…"); render();
      try {
        const response = await fetch("/api/documentation/statements/query",{method:"POST", headers:{"Content-Type":"application/json"},
          body:JSON.stringify(criteria), signal:request.signal});
        const payload = await response.json();
        if (view!==screen || request.signal.aborted) return;
        if (!response.ok) throw new Error(payload.error || "Project documents could not be loaded.");
        screen.currency=payload.currency;
        screen.applied=criteria; screen.companies=payload.companies; screen.pending=payload.scan_pending;
        if (payload.history_updated) void refreshHistory();
        if (screen.pending) screen.timer=setTimeout(()=>void query(criteria,true),850);
        else {
          const ids = new Set(screen.companies.map(row=>row.id));
          for (const id of screen.selected) if (!ids.has(id)) screen.selected.delete(id);
        }
        message(notice,screen.pending ? "Checking project records…" : payload.partial ? partialNotice : "");
      } catch(error) {
        if (view!==screen || request.signal.aborted) return;
        screen.applied=null; screen.pending=false; message(notice,error.message,true);
      } finally {
        if (view===screen && !request.signal.aborted) { screen.busy=false; render(); }
      }
    }
    async function printSelection() {
      if (print.disabled) return;
      screen.printing=true; controls(); message(result,"");
      try {
        const options={...screen.applied,currency:screen.currency,company_ids:[...screen.selected].sort()};
        const key=JSON.stringify(options);
        if (screen.attempt?.key !== key) screen.attempt={key,id:crypto.randomUUID()};
        const saved=await window.CeasefireDownloads.save("/api/documentation/statements.pdf",
          {...options,request_id:screen.attempt.id}, {button:print});
        screen.attempt=null;
        if (view!==screen || !saved?.saved) return;
        message(result,"Statements PDF saved.");
        if (saved?.download_url) {
          const link=node("a","","Open PDF");
          link.href=saved.download_url; link.target="_blank"; link.rel="noopener";
          result.append(" ",link);
        }
        await refreshHistory();
      } catch(error) { if (view===screen) message(result,error.message,true); }
      finally { if (view===screen) { screen.printing=false; controls(); } }
    }
    toggle.addEventListener("change",()=>{
      for (const row of matching()) { if (toggle.checked) screen.selected.add(row.id); else screen.selected.delete(row.id); }
      render();
    });
    filter.addEventListener("input",()=>{screen.pager.reset(); render();});
    form.addEventListener("input",()=>{
      startField.hidden=type.value==="outstanding"; start.disabled=startField.hidden;
      end.min=type.value==="activity" ? start.value : "";
      controls();
    });
    type.addEventListener("input",()=>{ end.value=endDates[type.value]; });
    end.addEventListener("input",()=>{ endDates[type.value]=end.value; });
    form.addEventListener("submit",event=>{event.preventDefault(); void query(filters());});
    end.min=start.value;
    return Promise.all([query(filters()),refreshHistory()]);
  }
  window.addEventListener("classifire:currency-changed", () => { if (view) void open(); });
  window.ClassifireStatements=Object.freeze({open,close});
})();
