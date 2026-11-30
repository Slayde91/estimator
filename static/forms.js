/* Staff templates and records use their own versioned store, independent of the loaded project. */
(() => {
  'use strict';
  const root = document.getElementById('forms-root');
  if (!root) return;
  const roles = ['viewer', 'editor', 'admin'];
  let generation = 0, pending = false, editor = null, fields = null, dirty = false, changeCount = 0;
  let staff = [], records = [], templates = [], panel = 'templates', query = '';
  const registerSort = {templates:'recent', records:'recent'};
  const pagers = {
    templates: window.ClassifirePagination.create('forms-templates'),
    records: window.ClassifirePagination.create('forms-records')
  };
  const assignedFormsOnly = () => ['technician', 'technician_plus'].includes(window.ClassifireAccess.user?.account_type);
  const el = (tag, value, cls) => {
    const node = document.createElement(tag);
    if (value !== undefined && value !== null) node.textContent = value;
    if (cls) node.className = cls;
    return node;
  };
  function ui(tag, key, cls, args = []) {
    const node = el(tag, null, cls);
    window.CeasefireI18n.text(node, key, args);
    return node;
  }
  function button(label, run, primary = false) {
    const node = el('button', label, 'button ' + (primary ? 'primary' : 'secondary'));
    window.CeasefireI18n.text(node,label);
    node.type = 'button';
    node.addEventListener('click', () => { Promise.resolve().then(run).catch(report); });
    return node;
  }
  function report(error) {
    const area = root.querySelector('.forms-feedback');
    if (area) {
      area.classList.add('error'); area.setAttribute('role','alert');
      window.CeasefireI18n.text(area,error.message); area.hidden = false; area.focus();
    }
    else window.CeasefireDialogs?.message(error.message, true);
  }
  function downloadFile(blob, filename) {
    const file = window.CeasefireNotifications.downloadBlob(blob, filename);
    const area = root.querySelector('.forms-feedback');
    area.classList.remove('error'); area.setAttribute('role','status');
    window.CeasefireI18n.text(area,'{0}',[file.filename]);
    window.CeasefireNotifications.show(area);
  }
  async function api(route, body) {
    const response = await fetch('/api/forms/' + route, {cache:'no-store', headers:{'Content-Type':'application/json'},
      ...(body === undefined ? {} : {method:'POST',body:JSON.stringify(body)})});
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || window.CeasefireI18n.translate('The forms request could not be completed.'));
    return data;
  }
  function busy() { return pending || Boolean(editor?.isBusy() || fields?.isBusy()); }
  function changed() { return dirty || Boolean(editor?.isDirty()); }
  let openEntryId=null;
  function frame(entryId=null) {
    if(openEntryId && openEntryId!==entryId)window.ClassifireDashboardNavigation?.recordClosed('forms',openEntryId);
    openEntryId=entryId;
    editor = null; fields = null; dirty = false; ++changeCount;
    const feedback = el('p', '', 'forms-feedback message error');
    feedback.hidden = true; feedback.tabIndex = -1; feedback.setAttribute('role','alert');
    const content = el('div', null, 'forms-content');
    root.replaceChildren(feedback, content);
    return content;
  }
  async function mayDiscard() {
    if (busy()) return false;
    return !changed() || await window.CeasefireDialogs.confirm('Leave Forms?', 'Discard the unsaved changes to this form?', 'Discard changes', 'Keep editing');
  }
  async function leave() {
    if (!await mayDiscard() || busy()) return false;
    ++generation; frame(); root.replaceChildren();
    staff = []; records = []; templates = [];
    return true;
  }
  function date(value) {
    return value ? window.ClassifireDates.dateTime(value) : '—';
  }
  function heading(title, actions = [], args = []) {
    const bar = el('div', null, 'forms-heading');
    const h=el('h2');
    if(title instanceof Node) h.append(title); else window.CeasefireI18n.text(h,title,args);
    bar.append(h);
    const buttons = el('div', null, 'actions');
    buttons.append(...actions); bar.append(buttons);
    return bar;
  }
  function table(headers, rows, emptyText) {
    const scroll = el('div', null, 'table-scroll'), grid = el('table');
    const head = grid.createTHead().insertRow();
    headers.forEach(text => { const th = el('th'); if (text instanceof Node) th.append(text); else if(text)window.CeasefireI18n.text(th,text); th.scope = 'col'; head.append(th); });
    const body = grid.createTBody();
    for (const row of rows) {
      const tr = body.insertRow();
      for (const value of row) {
        const td = tr.insertCell();
        if (value instanceof Node) td.append(value); else td.textContent = value ?? '—';
      }
    }
    if (!rows.length) {const cell = body.insertRow().insertCell(); cell.colSpan = headers.length; if(emptyText)window.CeasefireI18n.text(cell,emptyText);}
    scroll.append(grid); return scroll;
  }
  function link(label, run) {const control = el('button',label,'text-button record-title-link'); control.type='button'; control.addEventListener('click',()=>Promise.resolve().then(run).catch(report)); return control;}
  function badge(value) {
    const badge = el('span', value, 'forms-badge forms-status-' + value);
    if(value) window.CeasefireI18n.text(badge,value==='requested' ? 'Requested' : value);
    return badge;
  }
  function requestedForMe(row) {
    return row.status === 'requested' && Boolean(row.assigned_to) && row.assigned_to === window.ClassifireAccess.user?.id;
  }
  function recordStatus(row) {
    const status = badge(row.status);
    if (!requestedForMe(row)) return status;
    const group = el('span',null,'forms-request-status'), marker = el('strong','!','forms-request-alert');
    marker.setAttribute('role','img');
    for (const attr of ['aria-label','title']) window.CeasefireI18n.attr(marker,attr,'Assigned to {0}.',[row.assigned_to_name]);
    group.append(status,marker);
    return group;
  }
  function uid() { return crypto.randomUUID(); }
  function blank(mode = 'timeline') {
    return {id:uid(),version:0,name:'',description:'',mode,status:'draft',roles:['admin','editor'],account_types:window.ClassifireAccess.accountTypes.map(([key])=>key),fields:[],
      settings:{orientation:'portrait',...(mode === 'workflow' ? {stages:[{id:uid(),name:window.CeasefireI18n.translate('Preparation'),roles:['admin','editor']},{id:uid(),name:window.CeasefireI18n.translate('Approval'),roles:['admin']}]} : {})}};
  }
  function modal(title, closeIcon = false, args = []) {
    const dialog = el('dialog', null, 'forms-dialog'); window.CeasefireI18n.attr(dialog,'aria-label',title,args);
    const close = closeIcon ? window.ClassifireFormControls.iconButton('Close','close',()=>dialog.close()) : button('Close',()=>dialog.close());
    dialog.append(heading(title,[close],args)); document.body.append(dialog);
    const opener = document.activeElement;
    dialog.addEventListener('close', () => {dialog.remove(); if (opener?.isConnected) opener.focus();}, {once:true});
    return dialog;
  }
  function newTemplate() {
    const dialog = modal('Create template');
    const options = el('div', null, 'forms-start-options');
    const choices = [
      ['Timeline','Fill out a form and submit it as a single record.', 'timeline'],
      ['Workflow','Collect information and approvals in stages.', 'workflow']
    ];
    for (const [name,detail,kind] of choices) {
      const choose = button(name, () => {
        dialog.close(); edit(blank(kind));
      });
      choose.classList.add('forms-start-option'); choose.replaceChildren(ui('span',name),ui('small',detail)); options.append(choose);
    }
    dialog.append(options); dialog.showModal();
  }
  function outlineDialog() {
    const dialog=modal('Add fields from an outline');
    const form=el('form',null,'forms-outline');
    const label=el('label',null,'field'), outline=el('textarea');
    outline.rows=8;outline.maxLength=12000;outline.required=true;
    window.CeasefireI18n.attr(outline,'placeholder','Site address\nInspection date\nTable: Activities | Task, Hours\nPhotos\nSignature');
    label.append(ui('span','Field outline'),outline);
    const status=el('p','','helper');status.setAttribute('role','status');
    const create=ui('button','Add fields','button primary');create.type='submit';
    const actions=el('div',null,'actions');actions.append(create);
    form.append(label,ui('p','Enter one field per line. For a table, separate the title and column names with a vertical bar.','helper'),status,actions);
    dialog.append(form);dialog.showModal();
    let result=[];
    const controller = new AbortController();
    if(window.LanguageModel) {
      const language={expectedInputs:[{type:'text',languages:['en']}],expectedOutputs:[{type:'text',languages:['en']}]};
      Promise.resolve().then(()=>window.LanguageModel.availability(language)).then(state=>{
        if(state!=='available' || !dialog.open) return;
        const suggest = button('Suggest fields with local AI',async()=>{
          const prompt=outline.value.trim();
          if(!prompt){outline.reportValidity();return;}
          suggest.disabled=true;create.disabled=true;outline.readOnly=true;
          window.CeasefireI18n.text(status,'Generating field suggestions on this device…');
          let session;
          try {
            session=await window.LanguageModel.create({...language,signal:controller.signal});
            const types=['text','textarea','number','date','date_range','datetime','table','yes_no','choice','photo','person','signature','attachment','location'];
            const response=await session.prompt('Suggest editable form fields for this request. Return each label prefixed by its field type and a colon, one string per field. For tables or choice fields put column or choice names after a vertical bar. Supported types: '+types.join(', ')+'. Request: '+prompt,
              {responseConstraint:{type:'array',items:{type:'string'},minItems:1,maxItems:100},signal:controller.signal});
            const lines=JSON.parse(response);
            if(!Array.isArray(lines)||!lines.length||lines.length>100||lines.some(x=>typeof x!=='string'||x.length>500)) throw Error(window.CeasefireI18n.translate('Could not read field suggestions.'));
            if(dialog.open){outline.value=lines.join('\n');window.CeasefireI18n.text(status,'Review and edit the suggested fields before adding them.');}
          } catch(error){if(dialog.open)status.textContent=error.message;}
          finally {session?.destroy();suggest.disabled=false;create.disabled=false;outline.readOnly=false;}
        });
        actions.prepend(suggest);
      }).catch(()=>{});
    }
    form.addEventListener('submit',event=>{
      event.preventDefault();
      const lines=outline.value.split(/\r?\n/).map(s=>s.replace(/^\s*[-*•]\s*/, '').trim()).filter(Boolean);
      if(!lines.length || lines.length>500) {outline.setCustomValidity(window.CeasefireI18n.translate('Enter between 1 and 500 fields.'));outline.reportValidity();return;}
      result=lines.map(outlineField);dialog.close();
    });
    outline.addEventListener('input',()=>outline.setCustomValidity(''));
    return new Promise(resolve=>dialog.addEventListener('close',()=>{controller.abort();resolve(result);},{once:true}));
  }
  function outlineField(line) {
    const [description,detail=''] = line.split('|',2);
    const types = [
      ['table',/\btable\b/i], ['group',/\brepeating group\b/i], ['choice',/\b(dropdown|choice)\b/i],
      ['date_range',/\bdate range\b/i],['datetime',/\bdate and time\b/i],['date',/\bdate\b/i],
      ['number',/\b(number|hours|quantity|count)\b/i],['photo',/\bphotos?\b/i],['signature',/\bsignature\b/i],
      ['attachment',/\battachments?\b/i],['person',/\b(team member|person)\b/i],['location',/\blocation\b/i],
      ['textarea',/\b(notes|comments|observations|description)\b/i],['yes_no',/\byes\s*\/\s*no\b/i]
    ];
    const explicit=description.includes(':') ? description.split(':',1)[0].trim().toLowerCase() : '';
    const allowed=['text','textarea','number','date','date_range','datetime','table','group','yes_no','choice','photo','person','signature','attachment','location'];
    const localized = {text:'Single line text', textarea:'Multi-line text', number:'Number', date:'Date',
      date_range:'Date range',datetime:'Date and time',table:'Table',group:'Repeating group',yes_no:'Yes / No / N/A',
      choice:'Dropdown list',photo:'Photos',person:'Person',signature:'Signature',attachment:'Attachment',location:'Location'};
    const translatedType = Object.entries(localized).find(([,key]) =>
      window.CeasefireI18n.translate(key).toLocaleLowerCase() === (explicit || description.trim().toLocaleLowerCase()))?.[0];
    const type = allowed.includes(explicit) ? explicit : translatedType || types.find(([,pattern])=>pattern.test(description))?.[0] || 'text';
    const label = (description.split(':').slice(1).join(':').trim() || description.trim()).slice(0,250);
    const field = {id:uid(),type,label};
    const items = detail.split(',').map(name=>name.trim().slice(0,250)).filter(Boolean);
    if (type === 'choice') field.options = items.length ? [...new Set(items)] : ['Yes','No'];
    if (type === 'group' || type === 'table')
      field[type === 'table' ? 'columns':'children'] = (items.length ? items : ['Description']).map(name=>({
        id:uid(),type:/\b(hours|quantity|count|number)\b/i.test(name)?'number':'text',label:name
      }));
    return field;
  }
  async function refresh() {
    const stamp = ++generation;
    const content = frame(); content.append(ui('p','Loading forms…','helper'));
    try {
      await window.ClassifireAccess.ready;
      const [library, register, people] = await Promise.all([api('templates'),api('entries'),api('staff')]);
      if (stamp !== generation) return false;
      templates = library.templates; records = register.entries; staff = people.staff;
      if (assignedFormsOnly()) panel = 'records';
      libraryView();return true;
    } catch(error) {if(stamp === generation) {content.replaceChildren(button('Retry',refresh)); report(error);}return false;}
  }
  function libraryView() {
    const host = frame(), box = el('section', null, 'card forms-register');
    const tabs = el('div',null,'forms-tabs workspace-section-tabs');
    const sections = assignedFormsOnly() ? [] : [['templates','Templates'],['records','Records']];
    for (const [key,text] of sections) {
      const tab = button(text, () => {
        const switched = panel !== key;
        if (query) pagers[panel].reset();
        panel = key; query = ''; libraryView();
        if (switched) window.CeasefireButtonSounds?.navigationOpened?.('cardTab');
      });
      tab.className = 'workspace-section-tab';
      tab.setAttribute('aria-pressed', String(panel === key)); tabs.append(tab);
    }
    const actions = [];
    if (window.ClassifireAccess.can('edit') && window.ClassifireAccess.user?.account_type !== 'estimator') {
      actions.push(button('Create template',newTemplate,true));
    }
    box.append(heading(panel === 'templates' ? 'Form templates' : 'Form records',actions));
    const approvals=records.filter(row=>row.can_approve && row.status !== 'requested');
    if(approvals.length) {
      const queue=el('details',null,'forms-expiries');queue.open=true;
      queue.append(ui('summary','Awaiting your approval ({0})',null,[approvals.length]));
      queue.append(table(['Form','Created by','Updated'],approvals.map(row=>[
        link(row.name,()=>openRecord(row.id)),row.created_by_name,date(row.updated_at)
      ]),''));
      box.append(queue);
    }
    const reminders = upcomingExpiries();
    if(reminders.length) {
      const due = el('details',null,'forms-expiries'); due.open=true;
      due.append(ui('summary','Expiry reminders ({0})',null,[reminders.length]));
      due.append(table(['Form','Field','Expiry date'],reminders.map(({entry,reminder})=>[
        link(entry.name,()=>openRecord(entry.id)),reminder.label,window.ClassifireDates.date(reminder.date)
      ]),''));
      box.append(due);
    }
    const label = el('label',null,'field forms-search'), search = el('input'); search.type='search'; search.value=query;
    label.append(ui('span',panel === 'templates' ? 'Search templates' : 'Search form records'),search);
    const controls = el('div',null,'forms-list-controls');
    const sortField = el('label',null,'field'), sortLabel = el('span'), sort = el('select');
    window.CeasefireI18n.text(sortLabel,'Sort by');
    for (const [key,title,suffix = ''] of [
      ['recent','Most recently saved'], ['oldest','Oldest saved first'],
      ['name-asc','Name',' A–Z'], ['name-desc','Name',' Z–A'], ['status','Status']
    ]) {
      const option = new Option('',key), text = document.createTextNode(title);
      window.CeasefireI18n.text(text,title);
      option.append(text,suffix); sort.append(option);
    }
    sort.value = registerSort[panel];
    sortField.append(sortLabel,sort); controls.append(label,sortField);
    const body = el('div',null,panel === 'records' ? 'forms-record-list' : ''); box.append(controls,body);
    if (sections.length) host.append(tabs);
    host.append(box);
    const pager = pagers[panel];
    const requests = el('details',null,'forms-requested');
    requests.open = true;
    const nameOf = row => row.template_name || row.name || 'Form';
    const compare = new Intl.Collator(document.documentElement.lang || 'en-AU',{numeric:true,sensitivity:'base'}).compare;
    const byName = (a,b) => compare(nameOf(a),nameOf(b));
    // Both registers arrive most recently saved first, including the tie order for equal timestamps.
    const sorters = {
      oldest:(a,b)=>a.updated_at.localeCompare(b.updated_at),
      'name-asc':byName, 'name-desc':(a,b)=>byName(b,a),
      status:(a,b)=>compare(a.status,b.status)
    };
    function recordTable(rows, emptyText) {
      return table(['Template','Created by','Status','Updated','Actions'],rows.map(row=>[
        link(nameOf(row),()=>openRecord(row.id)),row.created_by_name,recordStatus(row),date(row.updated_at),
        deleteAction(row, 'entry')
      ]),emptyText);
    }
    function renderList() {
      const needle = query.trim().toLocaleLowerCase();
      const matches = panel === 'records'
        ? records.filter(row => [row.name,row.template_name,row.created_by_name,row.status].join(' ').toLocaleLowerCase().includes(needle))
        : templates.filter(t => [t.name,t.description,t.status,t.mode].join(' ').toLocaleLowerCase().includes(needle));
      const compareRows = sorters[registerSort[panel]];
      if (compareRows) matches.sort(compareRows);
      const {start,end} = pager.range(matches.length);
      const list = panel === 'records' ? el('div',null,'table-scroll forms-record-tables') : document.createDocumentFragment();
      if(panel === 'records') {
        const assigned = [], remaining = [];
        for (const row of matches) {
          if (requestedForMe(row)) assigned.push(row);
          else remaining.push(row);
        }
        const requestedPage = assigned.slice(start,end);
        if (requestedPage.length) {
          const summary = el('summary'), title = el('span');
          window.CeasefireI18n.text(title,'Requested');
          summary.append(title,` (${assigned.length})`);
          requests.replaceChildren(summary,recordTable(requestedPage));
          list.append(requests);
        }
        // Both groups share one page range, with assigned requests first.
        const regularPage = remaining.slice(Math.max(0,start-assigned.length),Math.max(0,end-assigned.length));
        if (regularPage.length || !matches.length) {
          list.append(recordTable(regularPage, needle ? 'No matching form records.' : 'No form records yet.'));
        }
      } else {
        list.append(table(['Template','Type','Version','Status','Actions'],matches.slice(start,end).map(t=>{
          const actions = el('div',null,'actions forms-row-actions');
          if (t.can_fill) actions.append(button('Fill out',()=>openTemplate(t.id,'fill'),true));
          if (t.can_manage) actions.append(button('Edit',()=>openTemplate(t.id,'edit')));
          if (t.can_assign) actions.append(button('Assign',()=>assignTemplate(t)));
          actions.append(deleteAction(t, 'template'));
          return [link(t.name,()=>openTemplate(t.id,'detail')),ui('span',t.mode === 'workflow' ? 'Workflow' : 'Timeline'),t.version,badge(t.status),actions];
        }), needle ? 'No matching templates.' : 'No templates are available for your staff role.'));
      }
      body.replaceChildren(list,pager.render(matches.length,renderList));
    }
    search.addEventListener('input',() => {query = search.value; pager.reset(); renderList();});
    sort.addEventListener('change',() => {registerSort[panel] = sort.value; pager.reset(); renderList();});
    renderList();
  }
  function deleteAction(row, resource) {
    const actions = el('div', null, 'forms-delete-action');
    const template = resource === 'template', title = template ? 'Delete template' : 'Delete form';
    const question = template ? 'Are you sure you want to delete this template?' : 'Are you sure you want to delete this form?';
    const remove = window.ClassifireFormControls.iconButton(title, 'remove', async () => {
      if (pending || !await window.CeasefireDialogs.confirm(title, question, 'Yes', 'Cancel')) return;
      if (pending || !remove.isConnected) return;
      const stamp = generation;
      pending = true;
      remove.disabled = true;
      try {
        await api(resource+'/delete', {id:row.id, version:row.version});
        if (stamp === generation && remove.isConnected) await refresh();
      } catch (error) {
        if (stamp === generation && remove.isConnected) {
          await refresh();
          report(error);
        }
      } finally { pending = false; }
    });
    remove.disabled = !row.can_delete;
    actions.append(remove);
    return actions;
  }
  async function assignTemplate(template) {
    const dialog = modal('Assign');
    const label = el('label',null,'field'), caption = el('span'), select = el('select');
    window.CeasefireI18n.text(dialog.querySelector('h2'),'Assign');
    window.CeasefireI18n.text(caption,'Team member');
    const placeholder = new Option('', '');
    window.CeasefireI18n.text(placeholder,'Choose…');
    select.append(placeholder);
    label.append(caption, select);
    const feedback = el('p',null,'helper');
    feedback.setAttribute('role','status');
    const submit = button('Assign',save,true), close = dialog.querySelector('button');
    let requestId = uid(), sending = false;
    submit.disabled = true;
    select.addEventListener('change',() => { requestId = uid(); submit.disabled = !select.value; });
    dialog.addEventListener('cancel',event => { if (sending) event.preventDefault(); });
    dialog.append(el('p',template.name),label,feedback,submit);
    dialog.showModal();
    try {
      const {staff} = await api('template/assignees?'+new URLSearchParams({id:template.id,version:template.version}));
      if (!dialog.open) return;
      select.append(...staff.map(member=>new Option(member.name,member.id)));
      select.disabled = !staff.length;
      if (!staff.length) window.CeasefireI18n.text(feedback,'No eligible team members.');
      else select.focus();
    } catch(error) { feedback.textContent = error.message; }
    async function save() {
      if (sending || !select.value) return;
      sending = true;
      select.disabled = submit.disabled = close.disabled = true;
      try {
        const assigned = await api('entry/assign',{id:requestId,template_id:template.id,
          template_version:template.version,member_id:select.value});
        dialog.close();
        if (await refresh()) {
          const message = el('p',null,'helper');
          message.setAttribute('role','status');
          root.querySelector('.forms-register').prepend(message);
          window.CeasefireI18n.text(message,'Assigned to {0}.',[assigned.assigned_to_name]);
        }
      } catch(error) { feedback.textContent = error.message; }
      finally {sending = false; select.disabled = submit.disabled = close.disabled = false;}
    }
  }
  async function openTemplate(id, view) {
    const stamp = ++generation, template = await api('template?id='+encodeURIComponent(id));
    if (stamp !== generation) return;
    if (view === 'edit') return edit(template);
    if (view === 'fill') return entryView(template);
    templateDetail(template);
  }
  async function openRecord(id) {
    const stamp = ++generation, entry = await api('entry?id='+encodeURIComponent(id));
    if (stamp !== generation) return false;
    entryView(entry.template, entry);
    return true;
  }
  function upcomingExpiries() {
    const day = new Date(), today=Date.UTC(day.getFullYear(),day.getMonth(),day.getDate());
    const due=[];
    for(const entry of records) for(const reminder of entry.reminders || []) {
      const expires=Date.parse(reminder.date+'T00:00:00Z');
      if(Number.isFinite(expires) && expires<=today+reminder.days_before*86400000) due.push({entry,reminder});
    }
    return due.sort((a,b)=>a.reminder.date.localeCompare(b.reminder.date));
  }
  function describe(value,type) {
    if (value === undefined || value === null || value === '') return '—';
    if (type === 'date' || type === 'expiry_date') return window.ClassifireDates.date(value);
    if (type === 'datetime') return window.ClassifireDates.wallTime(value);
    if (typeof value !== 'object') return String(value);
    if (Array.isArray(value)) return value.map(item=>typeof item === 'object' ? item.name || item.label || 'Item' : item).join(', ');
    return value.member_name || value.description || value.answer || [value.start,value.end].filter(Boolean).join(' – ') || 'Recorded';
  }
  function templateDetail(t) {
    const host = frame(), box = el('section',null,'card forms-register');
    const iconAction = (label, kind, run) => window.ClassifireFormControls.iconButton(label, kind, () => Promise.resolve().then(run).catch(report));
    const actions = [iconAction('Back to templates','back',()=>{panel='templates';return refresh();}),button('Preview',()=>preview(t))];
    if (t.can_fill) actions.push(button('Fill out',()=>entryView(t),true));
    if (t.can_manage) {
      actions.push(button('Edit template',()=>edit(t)));
      actions.push(button('Export template',()=>{
        const {name,description,fields,settings,mode,roles,account_types} = t;
        const data=new Blob([JSON.stringify({name,description,fields,settings,mode,roles,account_types},null,2)],{type:'application/json'});
        const filename=(name.replace(/[^A-Za-z0-9_. -]/g,'_').slice(0,100)||'form')+'.json';
        downloadFile(data,filename);
      }));
      actions.push(button('Version history',()=>history(t)),
        iconAction('Duplicate','copy',()=>edit({...structuredClone(t),id:uid(),version:0,status:'draft',name:window.CeasefireI18n.translate('{0} (copy)',[t.name])})));
      if(t.status!=='archived') actions.push(iconAction('Archive','archive',async()=>{
        if(!await window.CeasefireDialogs.confirm('Archive template?', 'Stop new forms using this template and keep its saved records.', 'Archive', 'Cancel')) return;
        const {id,version,name,description,mode,roles,account_types,settings,fields} = t;
        const saved=await api('template/save',{id,version,name,description,mode,roles,account_types,settings,fields,status:'archived'});
        templateDetail(saved);
      }));
    }
    const summary=el('p',null,'helper');
    if(t.settings?.display_id)summary.append(t.settings.display_id+' · ');
    summary.append(ui('span','Version {0}',null,[t.version]),' · ',badge(t.status),' · ',ui('span',t.mode==='workflow'?'Workflow':'Timeline'));
    box.append(heading(document.createTextNode(t.name),actions),summary);
    if (t.description) box.append(el('p',t.description));
    const columns = (t.settings?.summary_fields || []).map(id=>t.fields.find(f=>f.id === id)).filter(Boolean);
    for(const cell of t.settings?.summary_cells || []) {
      const field=t.fields.find(f=>f.id===cell.field_id);
      const column=field?.columns?.find(c=>c.id===cell.column_id);
      if(column) columns.push({id:[field.id,cell.row,column.id].join(':'),type:column.type,heading:ui('span','{0} · {1} (row {2})',null,[field.label,column.label,cell.row+1])});
    }
    const subset = records.filter(row=>row.template_id===t.id);
    const sort = t.settings?.sort_field;
    if (sort) subset.sort((a,b)=>describe(a.summary_values?.[sort]).localeCompare(describe(b.summary_values?.[sort]),undefined,{numeric:true}));
    if(t.mode==='workflow' && t.settings?.stages?.length) {
      const board = el('div',null,'forms-stage-board');
      const lanes = [...t.settings.stages,{id:null,name:'Submitted'}];
      for(const lane of lanes) {
        const column=el('section',null,'forms-stage');
        const items=subset.filter(r=>r.stage_id===lane.id);
        const title=lane.id==null ? ui('h4','Submitted ({0})',null,[items.length]) : el('h4',lane.name+' ('+items.length+')');
        column.append(title);
        for(const row of items) column.append(link([row.created_by_name,date(row.updated_at)].join(' · '),()=>openRecord(row.id)));
        board.append(column);
      }
      box.append(board);
    }
    box.append(ui('h3','Form records'),table(['Created by','Status',...columns.map(f=>f.heading || document.createTextNode(f.label)),'Updated'], subset.map(row=>[
      link(row.created_by_name || 'Open record',()=>openRecord(row.id)),recordStatus(row),...columns.map(f=>describe(row.summary_values?.[f.id],f.type)),date(row.updated_at)
    ]),'No form records yet.'));
    host.append(box);
  }
  function edit(template) {
    const host = frame();
    editor = window.ClassifireFormsBuilder.mount(host,template,{
      roles,templates,staff, onPreview:preview, onOutline:outlineDialog,
      onSave:async value=>{
        const {id,version,name,description,mode,status,roles,account_types,settings,fields} = value;
        const saved = await api('template/save',{id,version,name,description,mode,status,roles,account_types,settings,fields});
        ++changeCount;
        if (status === 'published' && host.isConnected) {
          templates = [saved, ...templates.filter(template => template.id !== saved.id)];
          panel = 'templates';
          query = '';
          pagers.templates.reset();
          libraryView();
        }
        return saved;
      },
      onCancel:()=>refresh()
    });
  }
  async function history(t) {
    const stamp = generation, data = await api('template/history?id='+encodeURIComponent(t.id));
    if (stamp !== generation) return;
    const dialog = modal('Version history',true);
    dialog.append(table(['Version','Status','Changed by','Last saved',''],data.versions.map(v=>[
      v.version,badge(v.status),v.updated_by_name,date(v.updated_at),versionActions(v)
    ]),'No saved versions.'));
    function versionActions(v) {
      const actions = el('div',null,'actions');
      actions.append(button('Preview',async()=>{
        const version = await api('template?id='+encodeURIComponent(t.id)+'&version='+v.version);
        if(dialog.open) preview(version);
      }));
      if(v.version>1) actions.append(button('Compare changes',async()=>{
        const [before,after]=await Promise.all([v.version-1,v.version].map(n=>api('template?id='+encodeURIComponent(t.id)+'&version='+n)));
        if(!dialog.open)return;
        const changes=modal('Changes in version {0}',false,[v.version]), rows=[];
        const add=(label,a,b)=>{if(JSON.stringify(a)!==JSON.stringify(b)) rows.push([label,readable(a),readable(b)]);};
        function readable(value) {
          if(value==null) return '—';
          if(Array.isArray(value)) return value.map(readable).join(', ');
          if(typeof value==='object') return Object.entries(value).filter(([k])=>!['id','data','image'].includes(k)).map(([k,v])=>k+' = '+readable(v)).join(' · ');
          return String(value);
        }
        for(const key of ['name','description','status','roles','account_types','mode']) add(key,before[key],after[key]);
        for(const key of new Set([...Object.keys(before.settings),...Object.keys(after.settings)])) add(key,before.settings[key],after.settings[key]);
        const oldFields=new Map(before.fields.map(f=>[f.id,f])), newFields=new Map(after.fields.map(f=>[f.id,f]));
        for(const id of new Set([...oldFields.keys(),...newFields.keys()])) {
          const old=oldFields.get(id), now=newFields.get(id);
          add(now?.label || old.label,old,now);
        }
        if(before.fields.map(f=>f.id).join()!==after.fields.map(f=>f.id).join()) add('Field order',before.fields.map(f=>f.label),after.fields.map(f=>f.label));
        changes.append(table(['Setting or field',ui('span','Version {0}',null,[v.version-1]),ui('span','Version {0}',null,[v.version])],rows,'No content changes.'));
        changes.showModal();
      }));
      if(v.version !== t.version) actions.append(button('Restore as draft', async()=>{
        const older = await api('template?id='+encodeURIComponent(t.id)+'&version='+v.version);
        if(!dialog.open) return;
        dialog.close(); edit({...older,version:t.version,status:'draft'});
      }));
      return actions;
    }
    dialog.showModal();
  }
  function stage(t,id) {return (t.settings?.stages || []).find(s=>s.id===id);}
  function attachments(host, items) {
    if (!items?.length) return;
    const list = el('ul',null,'forms-attachments');
    for(const item of items) {
      const li = el('li'),a = el('a',item.name);
      const data = item.data || '';
      if (!/^[A-Za-z0-9+/=]+$/.test(data) && !/^data:[\w.+/-]+;base64,[A-Za-z0-9+/=]+$/.test(data)) continue;
      a.download = item.name; a.href='data:application/octet-stream;base64,'+data.slice(data.indexOf(',')+1); li.append(a); list.append(li);
    }
    if(list.children.length) host.append(ui('h3','Template attachments'),list);
  }
  function photoAppendix(host, definition, values, perPage) {
    const appendix = el('section',null,'forms-photo-appendix');
    appendix.append(ui('h3','Photo appendix'));
    function collect(fields, answers) {
      for (const field of fields) {
        if (field.hide_in_pdf) continue;
        const value = answers?.[field.id];
        if (['group','table'].includes(field.type) && Array.isArray(value)) value.forEach(row=>collect(field.children || field.columns || [],row));
        if (field.type !== 'photo' || !Array.isArray(value)) continue;
        for (const photo of value) {
          const video = ['video/mp4','video/webm'].includes(photo.type);
          if (!video && !['image/png','image/jpeg','image/webp','image/gif'].includes(photo.type)) continue;
          const figure = el('figure'), media = el(video ? 'video' : 'img');
          if(video) {media.controls=true;media.preload='metadata';media.setAttribute('aria-label',photo.name);} else media.alt=photo.name;
          media.src = 'data:'+photo.type+';base64,'+photo.data;
          const caption=el('figcaption',field.label+' · '+photo.name+(video?' ('+photo.type+')':''));
          if(['large','xl'].includes(field.photo_size)) {
            if(field.show_tags && photo.tags?.length) caption.append(el('p',photo.tags.join(', ')));
            if(field.show_description && photo.description) caption.append(el('p',photo.description));
          }
          figure.append(media,caption); appendix.append(figure);
        }
      }
    }
    collect(definition,values);
    const photos = Array.from(appendix.querySelectorAll('figure'));
    if (!photos.length) return;
    const count = [1,2,4,6,8,10].includes(perPage) ? perPage : 1;
    for(let i=0;i<photos.length;i+=count) {
      const page=el('section',null,'forms-photo-page forms-photos-'+count);
      page.append(...photos.slice(i,i+count));appendix.append(page);
    }
    host.append(appendix);
  }
  function mountForm(host,t,entry,options) {
    const paper = el('article', null, 'forms-paper forms-' + (t.settings?.orientation === 'landscape' ? 'landscape' : 'portrait'));
    window.ClassifireFormsLayout.render(paper,'header_layout',t,entry,options.printedAt);
    paper.append(t.name ? el('h2',t.name) : ui('h2','Untitled template')); if(t.settings?.display_id) paper.append(el('p',t.settings.display_id,'helper')); if(t.description) paper.append(el('p',t.description));
    if(t.settings?.header) paper.append(el('p',t.settings.header,'forms-paper-header'));
    attachments(paper,t.settings?.attachments);
    const body = el('div'); paper.append(body);
    if(t.settings?.photo_appendix && entry && options.readOnly) photoAppendix(paper,t.fields,entry.values,t.settings.photos_per_page);
    if(t.settings?.footer) paper.append(el('p',t.settings.footer,'forms-paper-footer'));
    window.ClassifireFormsLayout.render(paper,'footer_layout',t,entry,options.printedAt);
    host.append(paper);
    return window.ClassifireFormFields.mount(body,t,{values:entry?.values || {},staff,entries:records,member:window.ClassifireAccess.user,
      signerProfile:()=>api('signer'),
      calculate:async values=>{
        const tables = t.fields.filter(f=>f.type === 'table');
        const inputs = {};
        for(const field of tables) {
          // The formula parser only needs table inputs. Evidence bytes never leave the field just to update a total.
          const ids = new Set(field.columns.filter(c=>['text','textarea','number','date','datetime','time','choice','multichoice','yes_no','person','list_property','formula'].includes(c.type)).map(c=>c.id));
          inputs[field.id] = (values[field.id] || []).map(row=>Object.fromEntries(Object.entries(row).filter(([id])=>ids.has(id))));
        }
        return (await api('calculate',{fields:tables.map(({id,type,label,columns,table_mode})=>({id,type,label,columns,table_mode})),values:inputs})).values;
      },
      stageId:entry?.stage_id || t.settings?.stages?.[0]?.id,
      lockedStages:(entry?.approvals || []).map(a=>a.stage_id),...options});
  }
  function preview(t) {
    const dialog = modal('Template preview', true);
    dialog.classList.add('forms-preview');
    const host = el('div'); dialog.append(host);
    mountForm(host,t,null,{preview:true,onChange:()=>{}});
    dialog.showModal();
  }
  function entryView(t, entry = null) {
    const host = frame(entry?.id), isNew = !entry, editable = isNew ? t.can_fill : entry.can_edit;
    const recordId = entry?.id || uid();
    const stageId = entry?.stage_id || (isNew ? t.settings?.stages?.[0]?.id : null);
    const currentStage = stage(t,stageId);
    const fromDashboard=()=>entry && window.ClassifireHomeDashboards?.isReturnRecord('forms',recordId);
    const back = window.ClassifireFormControls.iconButton(fromDashboard()?'Back to dashboard':'Back to forms','back',()=>{
      if(fromDashboard())return window.ClassifireDashboardNavigation.returnToDashboard().catch(report);
      return mayDiscard().then(ok=>ok && refresh()).catch(report);
    });
    const controls = [back];
    const bar = el('section',null,'card forms-entry-toolbar');
    if (editable && entry?.status !== 'submitted') {
      controls.push(button('Save draft',()=>persist('draft')));
      if (t.mode !== 'workflow') controls.push(button('Submit form',()=>persist('submitted'),true));
    }
    if (t.mode === 'workflow' && (isNew ? editable && currentStage : entry.can_approve)) {
      controls.push(button('Approve stage',()=>persist('approve'),true));
    }
    if (entry?.can_reopen) controls.push(button('Reopen previous stage',async()=>{
      if (busy() || !await mayDiscard()) return;
      if (!await window.CeasefireDialogs.confirm('Reopen previous stage?', 'The last approval will be withdrawn and recorded in the form history.', 'Reopen stage', 'Cancel')) return;
      pending=true;
      try {const reopened=await api('entry/reopen',{id:entry.id,version:entry.version});entryView(reopened.template,reopened);}
      finally {pending=false;}
    }));
    if (entry) controls.push(button('Download PDF',()=>downloadForm(entry,theme.value),true));
    bar.append(heading(isNew ? 'New form' : 'Form record',controls));
    const themeLabel = el('label',null,'field forms-pdf-theme'), theme = el('select');
    for(const [id,name] of window.CeasefireTheme.documentThemes) {
      const option=new Option(name,id); if(id!=='ceasefire')window.CeasefireI18n.text(option,name); theme.append(option);
    }
    theme.value = entry?.pdf_theme || window.CeasefireTheme.preferredDocumentTheme() || 'ceasefire';
    theme.addEventListener('change',()=>{ if(editable) {dirty=true; ++changeCount;} });
    themeLabel.append(ui('span','PDF colour theme'),theme); bar.append(themeLabel);
    const status = el('p',null,'helper');
    window.CeasefireI18n.nodeText(status,'Template version {0}',[t.version]);
    if(entry?.status)status.append(' · ',badge(entry.status));
    if(currentStage?.name)status.append(' · '+currentStage.name);
    bar.append(status);host.append(bar);
    fields = mountForm(host,t,entry,{readOnly:!editable,onChange:()=>{dirty=true;++changeCount;}});
    workflowHistory(host,t,entry);
    async function persist(action) {
      if (busy() || (action !== 'draft' && !fields.validate())) return;
      pending = true;
      const data = {id:recordId, version:entry?.version || 0, template_id:t.id, template_version:t.version,values:fields.getValues(),pdf_theme:theme.value,status:action==='submitted' ? 'submitted' : 'draft'};
      host.inert=true; host.setAttribute('aria-busy','true');
      try {
        let saved = entry;
        if (action !== 'approve' || isNew || dirty || entry?.status === 'requested') {
          saved = await api('entry/save',data);
          entry = saved; dirty = false; ++changeCount;
        }
        if (action === 'approve') saved = await api('entry/approve',{id:saved.id,version:saved.version});
        entryView(saved.template || t,saved);
      } catch(error) {
        if(entry && entry.id === recordId && !dirty) {
          // If saving and advancing are separate operations, retry from the confirmed server version.
          entryView(t,entry);
        }
        report(error);
      } finally {host.inert=false;host.removeAttribute('aria-busy');pending=false;}
    }
  }
  function workflowHistory(host,t,entry) {
    const signedBy = approval => {
      const value=el('div');value.append(el('span',approval.member_name));
      if(/^data:image\/(png|jpeg);base64,/.test(approval.signature_image)) {
        const image=el('img',null,'form-field-image');image.src=approval.signature_image;window.CeasefireI18n.attr(image,'alt','Signature');value.append(image);
      }
      return value;
    };
    if(entry?.approvals?.length) host.append(table(['Approved stage','Approved by','Date'],entry.approvals.map(a=>[stage(t,a.stage_id)?.name || a.stage_id,signedBy(a),date(a.at)]),''));
    if(entry?.reversals?.length) host.append(table(['Reopened stage','Reopened by','Date'],entry.reversals.map(a=>[stage(t,a.stage_id)?.name || a.stage_id,a.member_name,date(a.at)]),''));
  }
  async function downloadForm(entry, theme) {
    if (busy()) return;
    pending = true;
    try {
      const query = new URLSearchParams({id:entry.id,version:String(entry.version),theme});
      const response = await fetch('/api/forms/entry/pdf?' + query, {cache:'no-store'});
      if (!response.ok) throw new Error((await response.json()).error || window.CeasefireI18n.translate('The form PDF could not be downloaded.'));
      const blob = await response.blob();
      const filename = response.headers.get('Content-Disposition')?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
      downloadFile(blob, filename ? decodeURIComponent(filename) : 'CLASSIFIRE-Form.pdf');
    } finally { pending = false; }
  }
  window.ClassifireForms = {activate:refresh,leave,hasUnsavedChanges:changed,isBusy:busy,revision:()=>changeCount,
    async openRecords(id) {
      panel = 'records'; query = '';
      libraryView();
      return id ? openRecord(id) : true;
    }
  };
})();
