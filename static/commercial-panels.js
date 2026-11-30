(() => {
  "use strict";
  const el = (tag, text) => {
    const item = document.createElement(tag);
    if (text !== undefined) item.textContent = text;
    return item;
  };
  function uiNode(tag, label) {
    const element = el(tag, label);
    window.CeasefireI18n?.text(element, label);
    return element;
  }
  function action(text, run, style = "text-button") {
    const button = el("button", text);
    button.type = "button"; button.className = style;
    button.addEventListener("click", run);
    return button;
  }
  function panel(label, count) {
    const section = el("details"); section.className = "card commercial-side-panel";
    section.append(panelSummary(label,count));
    return section;
  }
  function panelSummary(label,count) {
    const summary=el('summary'),name=el('span',label);
    window.CeasefireI18n?.text(name,label);summary.append(name);
    if(count!==undefined)summary.append(document.createTextNode(` (${count})`));
    return summary;
  }
  function fieldList(container, values) {
    const list = el("dl"); list.className = "commercial-card-info";
    for (const [name, value] of values) {
      const label = el("dt",name);
      window.CeasefireI18n?.text(label,name);
      list.append(label, el("dd",value || "—"));
    }
    container.append(list);
  }
  function plain(html) {
    const template = el("template"); template.innerHTML = html;
    return template.content.textContent.trim();
  }
  function noteDialog({existing, label, richEditor, save, remove, onClose}) {
    const dialog=el("dialog"), form=el("form"), title=el("input"), status=el("span");
    const text=(item,key)=>{item.textContent=key;window.CeasefireI18n?.text(item,key);return item;};
    const attr=(item,key,value)=>{item.setAttribute(key,value);window.CeasefireI18n?.attr(item,key,value);};
    dialog.className="commercial-note-dialog";attr(dialog,"aria-label",label);
    title.value=existing?.title || "";title.maxLength=300;attr(title,"aria-label","Note title");
    const titleLabel=el("label");titleLabel.className="field";titleLabel.append(text(el("span"),"Title"),title);
    const original={title:title.value,body:existing?.body || ""};
    let body=original.body,busy=false;
    const dirty=()=>title.value!==original.title || body!==original.body;
    const changed=()=>text(status,"Unsaved changes");
    const editor=richEditor("Compose text",body,value=>{body=value;},changed);
    title.addEventListener("input",changed);status.setAttribute("role","status");
    const actions=el("div");actions.className="actions";
    const close=()=>{if(!busy && dialog.open)dialog.close();};
    async function finish(deleting){
      if(busy)return;
      if(!deleting && !dirty()){close();return;}
      if(!deleting && !title.value.trim()){text(status,"Enter a title for the note.");title.focus();return;}
      if(deleting && !await window.CeasefireDialogs.confirm("Delete this note?",original.title,"Delete","Cancel"))return;
      if(!dialog.open || busy)return;
      busy=true;form.inert=true;dialog.setAttribute("aria-busy","true");
      try{
        const saved=deleting ? await remove() : await save({title:title.value.trim(),body},body!==original.body);
        if(saved!==false && dialog.open)dialog.close();
      }catch(error){status.textContent=error.message;}
      finally{busy=false;form.inert=false;dialog.removeAttribute("aria-busy");}
    }
    const control=(name,run,style)=>text(action(name,run,style),name);
    const del=control("Delete",()=>existing ? void finish(true) : close(),"button secondary");
    const done=control("Done",()=>void finish(false),"button primary"), cancel=control("Cancel",close,"button secondary");
    actions.append(del,cancel,status,done);
    form.addEventListener("submit",event=>{event.preventDefault();void finish(false);});
    form.append(text(el("h2"),existing ? "Edit note" : "New note"),titleLabel,editor,actions);
    dialog.append(form);document.body.append(dialog);
    dialog.addEventListener("cancel",event=>{event.preventDefault();close();});
    dialog.addEventListener("close",()=>{dialog.remove();onClose?.();},{once:true});
    dialog.showModal();title.focus();
    return {dialog,dirty,fingerprint:()=>JSON.stringify([title.value,body])};
  }
  function openNote(existing,options,repaint) {
    const label={quote:"Quote note",work_order:"Work Order note",purchase_order:"Purchase Order note",invoice:"Invoice note"}[options.kind];
    const id=existing?.id || crypto.randomUUID();
    return noteDialog({existing,label,richEditor:options.richEditor,
      async save(values){
        const response=await fetch("/api/scheduler/bootstrap",{cache:"no-store"}).catch(()=>null);
        const profile=response?.ok ? await response.json().catch(()=>null) : null;
        const note={...values,id,author:profile?.user?.name || "Local user",updated_at:new Date().toISOString()};
        await options.writeNotes([note,...(options.fields.notes || []).filter(item=>item.id!==id)]);repaint();
      },
      async remove(){await options.writeNotes((options.fields.notes || []).filter(item=>item.id!==id));repaint();}
    });
  }
  // Shared, editable directory searches use the same +/clear pattern as Projects.
  // Values are copied into this document only; the directory and Project stay unchanged.
  const fold = value => String(value || "").trim().replace(/\s+/g," ").toLocaleLowerCase();
  let directoryRequest;
  function loadDirectory(refresh=false) {
    if(refresh)directoryRequest=null;
    if(directoryRequest)return directoryRequest;
    const pending=fetch("/api/contacts/directory",{cache:"no-store"}).then(async response=>{
      const data=await response.json();if(!response.ok)throw Error(data.error || "Contacts could not be loaded.");return data;
    }).finally(()=>{if(directoryRequest===pending)directoryRequest=null;});
    directoryRequest=pending;return pending;
  }
  function directorySearch(label, options) {
    const wrap=el("div"), caption=el("label",label), search=el("div"), input=el("input"), popup=el("div"), add=el("button");
    const id="commercial-directory-"+crypto.randomUUID();
    wrap.className="field project-account-field commercial-directory-field";search.className="project-account-search";
    caption.htmlFor=id;window.CeasefireI18n?.text(caption,label);input.id=id;input.type="search";input.value=options.value || "";
    input.setAttribute("role","combobox");input.setAttribute("aria-autocomplete","list");input.setAttribute("aria-controls",id+"-options");input.setAttribute("aria-expanded","false");input.autocomplete="off";
    const placeholder=options.kind==='accounts' ? 'Search Companies' : 'Search contacts';
    window.CeasefireI18n?.attr(input,'placeholder',placeholder);input.placeholder ||= placeholder;
    input.setAttribute('aria-label',label);window.CeasefireI18n?.attr(input,'aria-label',label);
    popup.id=id+"-options";popup.className="project-account-options commercial-directory-options";popup.setAttribute('role','listbox');popup.hidden=true;
    add.type='button';add.className='project-account-add';
    const title=options.kind==='accounts'?'New Company':'New Contact';add.title=title;add.setAttribute('aria-label',title);
    window.CeasefireI18n?.attr(add,'title',title);window.CeasefireI18n?.attr(add,'aria-label',title);
    const symbol=el('span','+');symbol.className='button-symbol add-symbol';symbol.setAttribute('aria-hidden','true');add.append(symbol);
    search.append(input);if(options.allowCreate!==false)search.append(add);wrap.append(caption,search,popup);
    let records={accounts:[],contacts:[]}, matches=[],active=-1,requested=false,sequence=0,creating=false;
    let registeredCompany=null, searchingName=false;
    const current=()=>wrap.isConnected && options.isCurrent() && !input.disabled;
    function close(){requested=false;active=-1;popup.hidden=true;input.setAttribute('aria-expanded','false');input.removeAttribute('aria-activedescendant');}
    function choose(item){if(!current())return;registeredCompany=null;close();options.onSelect(item,records);input.value=options.read();}
    function render(){
      if(!requested || searchingName || !current() || document.activeElement!==input)return;
      const query=fold(input.value);
      matches=(records[options.kind] || []).filter(item=> (!options.filter || options.filter(item,records)) && fold(options.kind==='accounts'?item.company:item.name).includes(query)).slice(0,30);active=-1;
      popup.replaceChildren(...matches.map((item,index)=>{
        let label=options.kind==='accounts'?item.company:item.name;
        if(options.kind==='contacts' && matches.some(other=>other.id!==item.id && fold(other.name)===fold(item.name))){
          label=[item.name,item.company,item.email,item.phone].filter(Boolean).join(' · ');
        }
        const option=el('button',label);option.type='button';option.tabIndex=-1;option.id=id+'-'+index;
        option.setAttribute('role','option');option.setAttribute('aria-selected','false');option.setAttribute('aria-posinset',String(index+1));option.setAttribute('aria-setsize',String(matches.length));option.dataset.directoryId=item.id;
        option.addEventListener('mousedown',event=>event.preventDefault());option.addEventListener('click',()=>choose(item));return option;
      }));
      if(!matches.length){const empty=el('p');const source=options.kind==='accounts'?'No matching Companies.':'No matching Contacts.';window.CeasefireI18n?.text(empty,source);empty.textContent ||= source;popup.append(empty);}
      popup.hidden=false;input.setAttribute('aria-expanded','true');input.removeAttribute('aria-activedescendant');
    }
    async function request(){
      requested=true;const ticket=++sequence;
      try{const result=await loadDirectory();if(ticket!==sequence || !current())return;records=result;options.onDirectory?.(result);render();}
      catch(error){if(ticket===sequence && current())options.message(error.message,true);}
    }
    input.addEventListener('focus',()=>{searchingName=false;void request();});
    input.addEventListener('input',()=>{
      if(!current())return;
      registeredCompany=null;
      searchingName=Boolean(options.kind==='accounts' && window.ClassifireBusinessNumbers?.attachName && input.value.trim().length>=2);
      options.onInput(input.value);
      if(searchingName)close();else{requested=true;render();}
    });
    input.addEventListener('blur',close);
    input.addEventListener('keydown',event=>{
      if(event.isComposing)return;
      if(event.key==='Escape' && !popup.hidden){event.preventDefault();event.stopPropagation();close();}
      else if(['ArrowDown','ArrowUp'].includes(event.key) && !popup.hidden && matches.length){
        event.preventDefault();active=Math.max(0,Math.min(matches.length-1,active+(event.key==='ArrowDown'?1:-1)));
        [...popup.children].forEach((node,index)=>node.setAttribute('aria-selected',String(index===active)));
        input.setAttribute('aria-activedescendant',popup.children[active].id);popup.children[active].scrollIntoView({block:'nearest'});
      }else if(event.key==='Enter' && !popup.hidden && active>=0){event.preventDefault();choose(matches[active]);}
    });
    function registrationForClient() {
      if (options.registrationForClient) return options.registrationForClient();
      return registeredCompany && input.value === registeredCompany.name ? registeredCompany : null;
    }
    async function createRecord() {
      if(creating || !current())return false;creating=true;add.disabled=true;close();
      try {
        if (options.kind==='accounts' && await window.ClassifireBusinessNumbers?.waitForSelection?.(wrap.closest('.commercial-work-layout') || wrap) === false) return false;
        if (!current()) return false;
        const value=input.value;
        const account=await options.account?.(records);
        const isCurrent=()=>current() && input.value===value;
        if(!isCurrent())return false;
        const registration=registrationForClient();
        const saved=options.kind==='accounts' ? await window.ClassifireContacts.createAccount({company:value,isCurrent,...(registration?{registration}:{})}) : await window.ClassifireContacts.createContact({name:value,isCurrent,...(account?{account_id:account.id}:{})});
        if(!isCurrent() || !saved)return false;
        const latest=await loadDirectory(true);
        if(!isCurrent())return false;
        records=latest;options.onDirectory?.(latest);choose(saved);
        return true;
      } catch(error){if(current())options.message(error.message,true);return false;}
      finally{creating=false;if(wrap.isConnected)add.disabled=false;}
    }
    add.addEventListener('click',()=>void createRecord());
    if (options.kind==='accounts') {
      const lookup=window.ClassifireBusinessNumbers;
      const match=record=>lookup.accountFor(record,records.accounts) || (record.account_id && {
        id:record.account_id,company:record.name,abn_acn:record.saved_number || record.number,billing_address:record.billing_address});
      const allowed=record=>{const account=match(record);return !account || !options.filter || options.filter(account,records);};
      lookup?.attachName?.(input, {popupParent:wrap,popupClass:'commercial-directory-options',isCurrent:current,
        registrationInput:options.registrationInput, country:options.country, savedAccounts:()=>records.accounts,
        acceptResult:allowed, onSelect(record) {
          if (!current() || !allowed(record)) return;
          close();
          const account=match(record);
          if (account || !options.requireSavedSelection) {
            const business={id:account?.id || '',company:account?.company || record.name,
              abn_acn:lookup.numberFor(record,account),billing_address:lookup.billingAddress(record,account)};
            if (options.onRegistration) options.onRegistration(record,account);
            else options.onSelect({...account,...business},records,record);
          }
          registeredCompany=account ? null : record;
          input.value=account || !options.requireSavedSelection ? options.read() : record.name;
          if (options.requireSavedSelection && !account) queueMicrotask(()=>void createRecord());
        }});
    }
    return {element:wrap,input,registrationForClient,linkRegisteredCompany:createRecord,
      refresh(){if(document.activeElement!==input)input.value=options.read();if(!current())close();},close};
  }
  function linkedContacts(kind, fields, project, participants, directory) {
    const rows=[], seen=new Map(), contacts=new Map((directory.contacts || []).map(contact=>[contact.id,contact]));
    const aliases=directory.identity_aliases?.contacts || {}, details=fields.details || {}, order=fields.order || {};
    function add(id, role, snapshot={}, primary=false) {
      if(!id && !snapshot.name)return;
      const canonical=aliases[id] || id, prior=id && seen.get(canonical);
      if(prior){if(!prior.roles.includes(role))prior.roles.push(role);return;}
      const contact=id ? contacts.get(canonical) : null;
      const row={id:canonical || '',contact:contact || null,
        name:(primary && snapshot.name) || contact?.name || snapshot.name || 'Contact unavailable',
        phone:(primary ? snapshot.phone : undefined) ?? contact?.phone ?? snapshot.phone ?? '',
        email:(primary ? snapshot.email : undefined) ?? contact?.email ?? snapshot.email ?? '',
        title:contact?.title || '',roles:[role],primary};
      rows.push(row);if(id)seen.set(canonical,row);
    }
    if(kind==='purchase_order') {
      add(order.supplier_contact_id,'Supplier contact',{name:order.supplier_contact,email:order.supplier_email},true);
      return rows;
    }
    const samePerson=details.contact_id && project.contact_id===details.contact_id;
    add(details.contact_id,samePerson ? 'Primary contact' : 'Client contact',
      {name:details.contact,phone:details.phone,email:details.email},true);
    if(!samePerson && (project.contact_id || project.contact_name!==details.contact))
      add(project.contact_id,'Project contact',{name:project.contact_name,phone:project.contact_phone,email:project.contact_email});
    const billing = kind === 'invoice' ? fields.invoice : fields.billing;
    add(fields.billing?.contact_id,'Billing contact',{name:billing?.name,phone:billing?.phone,email:billing?.email});
    for(const participant of participants?.participants || [])if(participant.kind==='contacts')
      add(participant.id,participants.roles?.[participant.role] || participant.role,{name:participant.label});
    for(const party of participants?.linked_parties || [])if(party.kind==='contacts')
      add(party.id,party.role,{name:party.label});
    return rows;
  }
  function linkedCompanies(kind, fields, project, participants, directory) {
    const rows=[],seen=new Map(),aliases=directory.identity_aliases?.accounts || {},accounts=new Map((directory.accounts || []).map(row=>[row.id,row]));
    function add(id,role,label='',primary=false) {
      if(!id && !label)return;
      const canonical=aliases[id] || id,prior=id && seen.get(canonical);
      if(prior){if(!prior.roles.includes(role))prior.roles.push(role);return;}
      const account=accounts.get(canonical),row={id:canonical || '',account:account || null,name:(primary && label) || account?.company || label || 'Company unavailable',roles:[role],primary};
      rows.push(row);if(id)seen.set(canonical,row);
    }
    const details=fields.details || {},order=fields.order || {};
    if(kind==='purchase_order') {
      add(order.supplier_account_id,'Supplier',order.supplier,true);
      return rows;
    }
    add(details.account_id,'Client',details.client,true);
    const sameCompany=project.account_id ? project.account_id===details.account_id : project.client===details.client;
    if(!sameCompany)add(project.account_id,'Main Client',project.client);
    add(fields.billing?.account_id,'Billing company');
    for(const party of participants?.participants || [])if(party.kind==='accounts')add(party.id,participants.roles?.[party.role] || party.role,party.label);
    for(const party of participants?.linked_parties || [])if(party.kind==='accounts')add(party.id,party.role,party.label);
    for(const row of linkedContacts(kind,fields,project,participants,directory))if(row.contact?.account_id)add(row.contact.account_id,'Contact company',row.contact.company);
    return rows;
  }
  function recipientSearches(fields, projectDetails, change, options) {
    let directory = {};
    const searchOptions = {
      isCurrent:options.isCurrent, message:options.message, allowCreate:options.allowCreate,
      onDirectory(data) { directory = data; options.onDirectory?.(data); }
    };
    function accountFor(id, name, data = directory) {
      const matches = (data.accounts || []).filter(row => id ? row.id === id : fold(row.company) === fold(name));
      return matches.length === 1 ? matches[0] : null;
    }
    const documentAccount = (records) => accountFor(fields.details.account_id, fields.details.client, options.readDirectory?.() || records || directory);
    function companyValues(account, value = '') {
      const project = projectDetails();
      const same = account?.id && (!project.account_id || account.id === project.account_id) && fold(account.company) === fold(project.client);
      return {client:account?.company || value, account_id:account?.id || '',
        billing_address:same ? project.billing_address || '' : account?.billing_address || '',
        abn_acn:same ? project.abn_acn || '' : account?.abn_acn || ''};
    }
    function changeCompany(value, account = null, fromSearch = false) {
      const changed = account?.id ? account.id !== fields.details.account_id : value !== fields.details.client;
      if (changed || account) {
        const recipient=companyValues(account,value);
        if (fromSearch) {
          recipient.abn_acn ||= account?.abn_acn || '';
          recipient.billing_address ||= account?.billing_address || '';
        }
        change({...recipient, ...(changed ? {contact:'', contact_id:'', phone:'', email:''} : {})});
      }
    }
    const company = directorySearch(options.companyLabel || 'Company', {...searchOptions, kind:'accounts', value:fields.details.client,
      registrationForClient:options.registrationForClient, onRegistration:options.onRegistration,
      registrationInput:options.registrationInput, requireSavedSelection:options.requireSavedSelection,
      country:()=>fields.currency==='NZD'?'NZ':'AU',
      read:() => fields.details.client, onInput:changeCompany,
      onSelect:(account,records,selection) => changeCompany(account.company,account,Boolean(selection))});
    const name = directorySearch(options.contactLabel || 'Name', {...searchOptions, kind:'contacts', value:fields.details.contact,
      read:() => fields.details.contact,
      account(records) {
        if (fields.details.account_id) return {id:fields.details.account_id};
        const name = fields.details.client;
        return documentAccount(records) || (name && loadDirectory().then(data => accountFor('', name, data)));
      },
      filter(contact) {
        const account = documentAccount();
        return !fields.details.client || !!account && (contact.account_id === account.id || contact.account_id === undefined && fold(contact.company) === fold(account.company));
      },
      onInput(value) { if (value !== fields.details.contact) change({contact:value, contact_id:'', phone:'', email:''}); },
      onSelect(contact, data) {
        const account = accountFor(contact.account_id, contact.company, data);
        change({...companyValues(account, contact.company || ''), contact:contact.name, contact_id:contact.id, phone:contact.phone || '', email:contact.email || ''});
      }
    });
    return [company, name];
  }
  window.ClassifireCommercialDirectory={field:directorySearch,load:loadDirectory,fold,linkedContacts,linkedCompanies,recipientSearches};
  function attach(form, options) {
    const owner = form.parentElement, wrapper = el("div"), left = el("aside"), right = el("aside");
    const panelActor=window.ClassifireAccess?.user?.id || null;
    const panelCurrent=()=>wrapper.isConnected && panelActor===(window.ClassifireAccess?.user?.id || null) && (options.isCurrent?.() ?? true);
    const isPurchaseOrder=options.kind==='purchase_order';
    wrapper.className = "commercial-work-layout"+(isPurchaseOrder?' commercial-purchase-layout':''); left.className = right.className = "commercial-sidebar";
    owner.insertBefore(wrapper,form); wrapper.append(left,form,right);
    const linkedProjects=panel("Linked Projects");
    linkedProjects.classList.add("commercial-linked-projects");
    function showLinkedProjects(data, message="") {
      const sourceIdentity=JSON.stringify(options.participantSource?.());
      const rows=[],seen=new Set();
      for(const bid of [...(data?.linked_bids || []),...(data?.other_site_bids || [])]) {
        const identity=JSON.stringify([bid.source || "",bid.owner || "",bid.project_no || "",bid.site_address || ""]);
        if(seen.has(identity))continue;seen.add(identity);rows.push(bid);
      }
      linkedProjects.replaceChildren(panelSummary("Linked Projects",data ? rows.length : undefined));
      for(const bid of rows) {
        const label=window.ClassifireDocumentBoard.linkedRecordLabel(bid.project_no,bid);
        if(bid.availability==="available" && bid.source) {
          linkedProjects.append(action(label,async event=>{
            if(!panelCurrent() || sourceIdentity!==JSON.stringify(options.participantSource?.()))return;
            await window.CeasefireCommercial?.openLinkedProject(bid,event.currentTarget);
          }, "text-button project-title-button"));
        } else {
          const item=el("p",label);item.className="helper";
          if(bid.availability==="unavailable"){const note=uiNode("span","Saved project unavailable");window.CeasefireI18n?.text(note,"Saved project unavailable");item.append(" · ",note);}
          else if(bid.availability==="unverified"){const note=uiNode("span","Availability not yet verified");window.CeasefireI18n?.text(note,"Availability not yet verified");item.append(" · ",note);}
          linkedProjects.append(item);
        }
      }
      const copy=message || (data?.error_count || data?.scan_pending ? "Some linked projects could not be checked." : data && !rows.length ? "No linked projects." : "");
      if(copy){const note=el("p",copy);note.className="helper";window.CeasefireI18n?.text(note,copy);linkedProjects.append(note);}
    }
    let controls=[],refreshDetails=()=>{},refreshDirectory=async()=>{},reloadParties;
    const history=window.ClassifireCrmActivity.historyPanel(options.readActivity,panelCurrent,
      isPurchaseOrder ? 'purchase-order-activity-heading' : options.kind+'-activity-heading',
      {write:options.writeActivity, canWrite:()=>options.isSaved() && options.canEdit()});
    {
    const accountPanel = panel("Linked Companies"), contactPanel = panel("Linked Contacts");
    left.append(accountPanel,contactPanel,linkedProjects);
    let directory = {},participants=null,participantsKey='',participantTicket=0;
    const contactList=el('div'),companyList=el('div'),linkedNotice=el('p');contactList.className='commercial-linked-contacts';companyList.className='commercial-linked-companies';
    linkedNotice.className='helper';linkedNotice.setAttribute('role','status');
    const current=panelCurrent;
    // A Project save can rehydrate canonical IDs after the document was saved.
    // Always read the captured editor owner; never infer its contact by name.
    const projectDetails=()=>options.readProjectDetails?.() || options.projectDetails || {};
    async function refreshParticipants(force=false) {
      if(!current())return;
      const identity=options.participantSource?.(),key=JSON.stringify(identity);
      if(!force && key===participantsKey)return;
      if(key!==participantsKey){participants=null;showContact();}
      participantsKey=key;const ticket=++participantTicket;linkedNotice.textContent='';
      if(!identity){showLinkedProjects(null,"Save the Project to view linked projects.");showContact();return;}
      showLinkedProjects(null,"Loading…");
      try {
        const response=await fetch('/api/crm/project-participants?project='+encodeURIComponent(identity.selector),{cache:'no-store'}),data=await response.json();
        if(!response.ok)throw Error(data.error || 'Linked contacts could not be loaded.');
        if(!current() || ticket!==participantTicket || key!==JSON.stringify(options.participantSource?.()))return;
        if(identity.revision && data.project_revision!==identity.revision)throw Error('The project changed. Reopen its details before changing participants.');
        participants=data;showContact();showLinkedProjects(data);
      }catch(error){if(current() && ticket===participantTicket){linkedNotice.textContent=error.message;showContact();showLinkedProjects(null,error.message);}}
    }
    refreshDirectory=async function(value) {
      const latest=value || await loadDirectory(true);if(!current())return;directory=latest;showContact();
    };
    reloadParties=()=>Promise.all([refreshDirectory(),refreshParticipants(true)]);
    async function editContact(id) {
      if(!current())return;
      try {
        await window.ClassifireContacts.editContact(id,{isCurrent:current});
        if(current())await refreshDirectory();
      }catch(error){if(current())options.message(error.message,true);}
    }
    async function editAccount(id) {
      if(!current())return;
      try {
        await window.ClassifireContacts.editAccount(id,{isCurrent:current});
        if(current())await refreshDirectory();
      }catch(error){if(current())options.message(error.message,true);}
    }
    function showLinkedCompanies() {
      companyList.replaceChildren();
      const rows=linkedCompanies(options.kind,options.fields,projectDetails(),participants,directory);
      window.ClassifireDocumentBoard.setCountedLabel(accountPanel.querySelector('summary'), 'Linked Companies', rows.length);
      for(const row of rows) {
        const card=el('article');card.className='commercial-linked-company';if(row.id)card.dataset.accountId=row.id;
        card.append(row.account ? action(row.name,()=>void editAccount(row.id),'text-button project-title-button') : el('strong',row.name));
        const roles=el('p');roles.className='helper';
        row.roles.forEach((role,index)=>{if(index)roles.append(' · ');const label=el('span',role);window.CeasefireI18n?.text(label,role);roles.append(label);});card.append(roles);
        const docCompany=!isPurchaseOrder && row.primary ? options.fields.details : null;
        fieldList(card,[["Billing address",docCompany?.billing_address ?? row.account?.billing_address],
          [options.fields.currency === "NZD" ? "NZBN" : "ABN/ACN",docCompany?.abn_acn ?? row.account?.abn_acn]]);
        if(row.id && !row.account){const unavailable=uiNode('p','The selected directory record is unavailable.');unavailable.className='helper';window.CeasefireI18n?.text(unavailable,unavailable.textContent);card.append(unavailable);}
        companyList.append(card);
      }
    }
    function showLinkedContacts() {
      contactList.replaceChildren();
      const rows=linkedContacts(options.kind,options.fields,projectDetails(),participants,directory);
      window.ClassifireDocumentBoard.setCountedLabel(contactPanel.querySelector('summary'), 'Linked Contacts', rows.length);
      for(const row of rows) {
        const card=el('article');card.className='commercial-linked-contact';if(row.id)card.dataset.contactId=row.id;
        const name=row.contact ? action(row.name,()=>void editContact(row.id),'text-button project-title-button') : el('strong',row.name);
        card.append(name);
        const roles=el('p');roles.className='helper';
        row.roles.forEach((role,index)=>{if(index)roles.append(' · ');const label=el('span',role);window.CeasefireI18n?.text(label,role);roles.append(label);});card.append(roles);
        fieldList(card,[["Title",row.title],["Phone",row.phone],["Email",row.email]]);
        if(row.id && !row.contact){const unavailable=uiNode('p','The selected directory record is unavailable.');unavailable.className='helper';window.CeasefireI18n?.text(unavailable,unavailable.textContent);card.append(unavailable);}
        contactList.append(card);
      }
      if(!isPurchaseOrder && !rows.length){const empty=uiNode('p','No linked contacts.');empty.className='helper';window.CeasefireI18n?.text(empty,'No linked contacts.');contactList.append(empty);}
    }
    const [company, name] = isPurchaseOrder ? [] : recipientSearches(options.fields, projectDetails,
      values => { options.changeDetails(values); showContact(); }, {
        isCurrent:()=>options.canEdit() && !options.recipientLocked?.(), message:options.message, readDirectory:() => directory,
        registrationForClient:options.registrationForClient,
        onRegistration:options.onRegistration, registrationInput:options.registrationInput,
        onDirectory(data) { directory=data; showContact(); }
      });
    if(!isPurchaseOrder){accountPanel.append(company.element);contactPanel.append(name.element);controls=[company,name];}
    accountPanel.append(companyList);
    contactPanel.append(contactList,linkedNotice);
    contactPanel.addEventListener('toggle',()=>{if(contactPanel.open)void refreshParticipants(true);});
    linkedProjects.addEventListener('toggle',()=>{if(linkedProjects.open)void refreshParticipants(true);});
    function showContact() {
      showLinkedCompanies();showLinkedContacts();
      controls.forEach(control=>{
        control.element.hidden=Boolean(options.recipientLocked?.());
        control.refresh();
      });
    }
    showContact();
    loadDirectory().then(data=>{if(!current())return;directory=data;showContact();}).catch(error=>{if(current())linkedNotice.textContent=error.message;});
    void refreshParticipants();
    form.querySelector(".commercial-details")?.addEventListener("input",showContact);
    if(isPurchaseOrder)form.querySelector('[data-order-field="supplier_email"]')?.addEventListener("input",showContact);
    refreshDetails=()=>{showContact();void refreshParticipants();};
    }
    const notes = panel("Notes",0), files = panel("Files",0), revisions = panel("Revisions");
    right.append(notes, files, history.element, revisions);
    const revisionHeading = revisions.querySelector("summary"), revisionList = el("ul"), revisionStatus = el("p");
    revisionList.className = "commercial-revision-links";
    revisionStatus.className = "helper"; revisionStatus.setAttribute("role","status");
    revisions.classList.add("commercial-revisions"); revisions.append(revisionList, revisionStatus);
    let revisionRequest = 0;
    function revisionMessage(text) {
      revisionStatus.hidden = !text;
      if (text) {revisionStatus.textContent = text; window.CeasefireI18n?.text(revisionStatus,text);}
    }
    async function refreshRevisions() {
      const ticket = ++revisionRequest;
      if (!panelCurrent()) return;
      const current = () => ticket === revisionRequest && panelCurrent();
      revisionList.replaceChildren(); revisionMessage("Loading…");
      try {
        const links = await options.readRevisions();
        if (!current()) return;
        window.ClassifireDocumentBoard.setCountedLabel(revisionHeading, "Revisions", links.length);
        revisionMessage(links.length ? "" : "No revisions have been generated for this document.");
        if (!revisions.open) return;
        for (const {filename,url} of links) {
          const row = el("li"), link = el("a", filename);
          link.href = url; link.target = "_blank"; link.rel = "noopener noreferrer";
          link.translate = false; link.title = filename;
          row.append(link); revisionList.append(row);
        }
      } catch (error) {
        if (current()) {
          window.ClassifireDocumentBoard.setCountedLabel(revisionHeading, "Revisions", "—");
          revisionMessage(error.message);
        }
      }
    }
    revisions.addEventListener("toggle",()=>{if (revisions.open) void refreshRevisions();});
    void refreshRevisions();
    const costs = options.kind === 'work_order' ? window.ClassifireWorkOrderCosts.attach(right, {
      estimate: () => options.fields.order.estimated_cost, currency: () => options.fields.currency || "AUD",
      purchases: options.purchaseOrderCost, labour: options.readLabour, current: panelCurrent
    }) : null;
    if (costs) {
      form.querySelector('[data-order-cost]')?.addEventListener('input', costs.paint);
      form.querySelector('[data-order-link]')?.addEventListener('change', costs.paint);
    }
    let showAllNotes=false;
    function repaintNotes() {
      const all=[...(options.fields.notes || [])].sort((a,b)=>b.updated_at.localeCompare(a.updated_at));
      notes.replaceChildren(panelSummary('Notes',all.length), window.ClassifireFormControls.iconButton("New note","add",()=>openNote(null,options,repaintNotes)));
      for(const note of showAllNotes ? all : all.slice(0,3)) {
        const card=el("article"); card.className="commercial-note-card";
        card.append(action(note.title,()=>openNote(note,options,repaintNotes),"text-button record-title-link"),el("small",window.ClassifireDates.dateTime(note.updated_at)+" · "+note.author),el("p",plain(note.body).slice(0,180)));
        notes.append(card);
      }
      if(all.length>3) notes.append(action(showAllNotes?"Show less":"View all notes",()=>{showAllNotes=!showAllNotes;repaintNotes();}));
    }
    const upload=el("input"); upload.type="file"; upload.multiple=true; upload.hidden=true; upload.setAttribute("aria-label","Attach files"); window.CeasefireI18n?.attr(upload, "aria-label", "Attach files");
    const inlineFiles=form.querySelector('.commercial-work-cost-files');
    const inlineList=inlineFiles && el("div");
    function attachmentRow(file) {
      const row=el("div"); row.className="commercial-attached-file";
      const remove=action("",()=>{options.removeFile(file);repaintFiles();},"button secondary icon-only library-delete-button trash-button");
      remove.setAttribute("aria-label","Remove "+file.name); remove.title="Remove "+file.name;
      for(const attr of ["aria-label","title"])window.CeasefireI18n?.attr(remove,attr,"Remove {0}",[file.name]);
      const icon=el("span");icon.className="trash-artwork";icon.setAttribute("aria-hidden","true");remove.append(icon);
      row.append(action(file.name,()=>options.download(file).catch(e=>options.message(e.message,true))),el("small",`${(file.size/1024).toLocaleString("en-AU",{maximumFractionDigits:1})} KB`), remove);
      return row;
    }
    function repaintFiles() {
      const attached = options.visibleFiles ? options.visibleFiles() : options.fields.files || [];
      files.replaceChildren(panelSummary('Files',attached.length), window.ClassifireFormControls.iconButton("Add files","add",()=>upload.click()),
        ...attached.map(attachmentRow));
      if(inlineList) {
        inlineList.replaceChildren(...attached.map(attachmentRow));
        inlineList.hidden=!attached.length;
      }
    }
    upload.addEventListener("change",async()=>{
      try {
        await options.upload([...upload.files]);
        if (!inlineList) files.open=true;
      } catch(e) {
        options.message(e.message,true);
      } finally {
        upload.value="";
        repaintFiles();
      }
    });
    form.append(upload);
    if(inlineFiles) {
      const field=el("label"), caption=uiNode("span","Attachments");
      field.className="field";
      window.CeasefireI18n?.text(caption,"Attachments");
      field.append(caption,window.ClassifireFormControls.iconButton("Add files","add",()=>upload.click()));
      inlineFiles.append(field,inlineList);
      if(options.fields.order.attachments) {
        const legacy=el("small","Existing file references: "+options.fields.order.attachments);
        legacy.className="commercial-legacy-file-references"; inlineFiles.append(legacy);
      }
    }
    repaintNotes(); repaintFiles();
    if(!inlineList && options.fields.files?.length) files.open=true;
    const relatedPanels = [["quote","Linked Quotes"],["work_order","Linked Work Orders"],["purchase_order","Linked Purchase Orders"],["invoice","Linked Invoices"]]
      .map(([kind,name]) => ({kind,name,block:panel(name,0)}));
    function showRelated() {
      const related=options.readRelated().filter(d=>d.id!==options.id);
      const order=options.fields.order, project=options.linkedProjectId();
      const workOrders=related.filter(d=>d.kind==='work_order' && (d.id===order.work_order_id ||
        (options.kind==='quote' && d.fields.order.quote_id===options.id)));
      const quoteIds=new Set([order.quote_id,...workOrders.map(d=>d.fields.order.quote_id)].filter(Boolean));
      const workIds=new Set(workOrders.map(d=>d.id));
      for(const {kind,name,block} of relatedPanels) {
        const rows=related.filter(doc=>{
          if(doc.kind!==kind)return false;
          const link=doc.fields.order;
          // Active workspace documents inherit their owner's project ID; saved-file cards also carry it.
          if(kind===options.kind)return Boolean((project && (!doc.project_id || doc.project_id===project)) ||
            (order.work_order_id && link.work_order_id===order.work_order_id) || quoteIds.has(link.quote_id));
          if(kind==='quote')return quoteIds.has(doc.id);
          if(kind==='work_order')return workIds.has(doc.id);
          return workIds.has(link.work_order_id) || link.work_order_id===options.id || (options.kind==='quote' && link.quote_id===options.id);
        });
        block.replaceChildren(panelSummary(name,rows.length));
        for(const doc of rows) block.append(action(window.ClassifireDocumentBoard.linkedDocumentLabel(doc,options.projectDetails),()=>options.openRelated(doc),"text-button project-title-button"));
      }
    }
    relatedPanels.forEach(({block})=>left.append(block));showRelated();
    form.querySelector("[data-order-link]")?.addEventListener("change",showRelated);
    return {get recipientCompanyInput(){return controls[0]?.input;}, get recipientSearch(){return controls[0];},
      refreshCosts:costs?.refresh, repaintFiles,refreshDirectory,refreshHistory:history.refresh,refreshRevisions,updateActivity:history.update,activityDirty:history.dirty,
      refreshRecords(){showRelated();repaintFiles();return Promise.all([reloadParties(),history.refresh(),refreshRevisions(),costs?.refresh()]);},
      closeSearches(){controls.forEach(control=>control.close());},refreshProjectDetails(value){options.projectDetails=value;refreshDetails();}};
  }
  window.ClassifireWorkOrderPanels = {attach,noteDialog,plain};
})();
