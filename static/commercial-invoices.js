(() => {
  "use strict";

  const pricePattern = String.raw`-?(?:(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d*)?|\.\d+)`;
  const priceNumber = new RegExp("^" + pricePattern + "$");

  function billingFields(billing, fields, status, ui) {
    const {owner, field, input, textarea, markDirty} = ui;
    const invoice = fields.invoice, editable = status === "Draft";
    const accountId = () => fields.details.account_id ?? ui.project().account_id ?? "";
    let boundAccount = accountId(), company, accounts = [], selectedRegistration, requestSequence = 0;
    const directory = window.ClassifireCommercialDirectory;
    const controls = {};
    function stageCompanyChange(addressEdited = false) {
      if (!company) return;
      const old = invoice.company_sync;
      const changeAddress = invoice.billing_address !== company.billing_address &&
        (addressEdited || (old && "original_address" in old && old.id !== owner.completedInvoiceSync));
      const fillAbn = Boolean(!company.abn_acn && invoice.abn_acn?.trim());
      if (changeAddress || fillAbn) {
        invoice.company_sync = {id:crypto.randomUUID(), account_id:company.id,
          ...(changeAddress ? {original_address:addressEdited ? company.billing_address : old.original_address} : {}),
          ...(fillAbn ? {fill_abn:true} : {})};
      } else delete invoice.company_sync;
      owner.billingPendingKey = invoice.company_sync?.id || "";
    }
    function change(key, value) {
      invoice[key] = value;
      if (key === "billing_address" || key === "abn_acn") stageCompanyChange(key === "billing_address");
    }
    for (const [key,label,type] of [
      ["billing_address","Billing address","address"],["abn_acn",fields.currency === "NZD" ? "NZBN" : "ABN","text"],["name","Accounts name","text"],
      ["email","Accounts email","email"],["phone","Accounts phone","tel"]
    ]) {
      if (key === "name" && editable) {
        const picker = directory.field(label, {
          kind:"contacts",value:invoice.name,read:()=>invoice.name,
          isCurrent:()=>ui.current() && billing.isConnected && editable,
          message:ui.message,
          account:dir=>{
            if (!accountId()) throw new Error("Choose a Company before adding a Contact.");
            return {id:dir.identity_aliases?.accounts?.[accountId()] || accountId()};
          },
          filter:(person,dir)=>Boolean(accountId()) && person.account_id === (dir.identity_aliases?.accounts?.[accountId()] || accountId()),
          onInput:value=>{
            if (invoice.accounts_contact_id) {
              delete invoice.accounts_contact_id;
              invoice.email = invoice.phone = controls.email.value = controls.phone.value = "";
            }
            invoice.name = value; markDirty();
          },
          onSelect:person=>{
            invoice.accounts_contact_id = person.id;
            for (const k of ["name","email","phone"]) controls[k].value = invoice[k] = person[k] || "";
            markDirty();
          },
        });
        controls.name = picker.input;
        billing.append(picker.element);
      } else {
        const update = value => change(key, value);
        const control = type === "address" ? textarea(invoice[key],update) : input(invoice[key],update,type);
        if (type === "address") {
          control.rows = 2;
          control.dataset.addressSearch = "";
          control.autocomplete = "billing street-address";
        }
        control.readOnly = !editable; controls[key] = control; billing.append(field(label,control));
      }
    }
    function selectRegistration(record, account) {
      const address = window.ClassifireBusinessNumbers.billingAddress(record, account);
      const number = window.ClassifireBusinessNumbers.numberFor(record, account);
      const client = account?.company || record.name, id = account?.id || '';
      const changed = id !== accountId() || directory.fold(client) !== directory.fold(fields.details.client);
      const addressInput = controls.billing_address;
      if (changed && !address && company?.billing_address === addressInput.value) addressInput.value = '';
      const billingAddress = window.ClassifireBusinessNumbers.applyAddress(addressInput, record, address);
      ui.changeRecipient({client, account_id:id, abn_acn:number,
        billing_address:billingAddress,
        ...(changed ? {contact:'',contact_id:'',email:'',phone:''} : {})});
      if (changed && !id) {
        delete invoice.accounts_contact_id;
        for (const key of ['name','phone','email']) controls[key].value = invoice[key] = '';
      }
      controls.abn_acn.value = invoice.abn_acn = number;
      addressInput.value = invoice.billing_address = billingAddress;
      selectedRegistration = {record, id, client, address:billingAddress};
      stageCompanyChange(Boolean(address));
    }
    owner.selectInvoiceRegistration=selectRegistration;
    owner.invoiceRegistrationInput=controls.abn_acn;
    if (editable && ui.registrationEditable()) window.ClassifireBusinessNumbers?.attach(controls.abn_acn, {
      companyInput:()=>owner.panels?.recipientCompanyInput,
      country:()=>fields.currency === 'NZD' ? 'NZ' : 'AU',
      onSelect(record) {
        if (!ui.current() || !ui.registrationEditable() || !billing.isConnected) return;
        const account = window.ClassifireBusinessNumbers.accountFor(record, accounts) ||
          (record.account_id ? {id:record.account_id,company:record.name,abn_acn:record.saved_number,billing_address:record.billing_address} : null);
        selectRegistration(record, account);
      }
    });
    owner.registrationForClient = () => {
      if (!selectedRegistration || accountId() || selectedRegistration.client !== fields.details.client
          || selectedRegistration.record.number.replace(/\D/g,'') !== invoice.abn_acn.replace(/\D/g,'')) return null;
      return {...selectedRegistration.record, billing_address:invoice.billing_address, postal_address:''};
    };
    owner.linkRegisteredCompany = async () => {
      const record = owner.registrationForClient();
      if (!record) return true;
      if (owner.linkingRegisteredCompany) return false;
      owner.linkingRegisteredCompany = true;
      const isCurrent = () => ui.current() && billing.isConnected && owner.registrationForClient()?.number === record.number;
      try {
        const account = await window.ClassifireContacts.createAccount({company:record.name, registration:record, isCurrent});
        if (!account || !isCurrent()) return false;
        selectRegistration({...record,number:account.abn_acn || record.number,billing_address:account.billing_address || ''}, account);
        return true;
      } finally { owner.linkingRegisteredCompany = false; }
    };
    owner.billingPendingKey = invoice.company_sync?.id !== owner.completedInvoiceSync ? invoice.company_sync?.id || "" : "";
    const loadCompany = (refresh = false) => {
      const id = boundAccount, sequence = ++requestSequence;
      company = null;
      if (!id || !editable) return;
      controls.billing_address.readOnly = controls.abn_acn.readOnly = true;
      owner.billingDirectory = directory.load(refresh).then(dir=>{
        if (!billing.isConnected || accountId() !== id || sequence !== requestSequence) return;
        accounts = dir.accounts;
        const canonical = dir.identity_aliases?.accounts?.[id] || id;
        company = dir.accounts.find(item=>item.id === canonical);
        for (const key of ["billing_address","abn_acn"]) {
          const selectedValue = selectedRegistration?.id === id && (key === 'abn_acn' || selectedRegistration.address);
          if (!selectedValue && company && (!owner.document.version || !invoice[key]) && !invoice.company_sync && company[key]) {
            controls[key].value = invoice[key] = company[key];
          }
          controls[key].readOnly = false;
        }
        if (selectedRegistration?.id === id) stageCompanyChange(Boolean(selectedRegistration.address));
      }).catch(error=>{if (billing.isConnected && accountId() === id && sequence === requestSequence) ui.message(error.message,true);});
      return owner.billingDirectory;
    };
    owner.refreshInvoiceCompany = () => loadCompany(true);
    owner.prepareInvoiceBilling = () => {
      if (company && !company.abn_acn && invoice.abn_acn?.trim() && !invoice.company_sync?.fill_abn) stageCompanyChange();
    };
    owner.refreshClaimClient = () => {
      if (boundAccount === accountId()) return;
      selectedRegistration = null;
      boundAccount = accountId();
      delete invoice.company_sync; delete invoice.accounts_contact_id; owner.billingPendingKey = "";
      for (const [key, control] of Object.entries(controls)) control.value = invoice[key] = "";
      controls.billing_address.readOnly = controls.abn_acn.readOnly = !editable;
      loadCompany();
    };
    loadCompany();
  }

  function isClosed(status) {
    return ["Paid", "Canceled", "Void"].includes(status);
  }

  function amountDue(status, total, paid) {
    return isClosed(status) ? 0n : total - paid;
  }

  function paymentPanel(section, {node, field, today, record, formatAmount}) {
    const form = node("form"), controls = node("fieldset");
    const heading = node("h2", "", "Record Payment");
    heading.id = "invoice-payment-heading";
    window.CeasefireI18n?.text(heading, "Record Payment");
    controls.setAttribute("aria-labelledby", heading.id);
    const date = node("input"), amount = node("input"), reference = node("input");
    date.type = "date"; date.required = true; date.value = today();
    amount.type = "text"; amount.inputMode = "decimal"; amount.required = true; amount.maxLength = 32;
    reference.maxLength = 300;
    const submit = node("button", "button primary", "Record Payment");
    submit.type = "submit";
    window.CeasefireI18n?.text(submit, "Record Payment");
    for (const [label, control] of [["Date paid",date],["Amount paid",amount],["Reference (optional)",reference]]) {
      const wrapper = field(label, control);
      window.CeasefireI18n?.text(wrapper.firstElementChild, label);
      window.CeasefireI18n?.attr(control, "aria-label", label);
      controls.append(wrapper);
    }
    controls.append(submit);
    form.append(controls);
    section.append(heading, form);
    let customAmount = false, pendingId = null, balanceDue = 0n;
    function paymentValue() {
      let value = "", error = "";
      if (amount.value) {
        if (priceNumber.test(amount.value) && amount.value.length <= amount.maxLength) {
          value = formatAmount(amount.value.replaceAll(",", "")).replaceAll(",", "");
        }
        if (!/^\d+\.\d{2}$/.test(value) || BigInt(value.replace(".", "")) === 0n) {
          error = "Enter a positive payment amount.";
        } else if (BigInt(value.replace(".", "")) > balanceDue) {
          error = "The payment exceeds the amount due.";
        }
      }
      amount.setCustomValidity(error && (window.CeasefireI18n?.translate(error) || error));
      return value;
    }
    amount.addEventListener("input", () => { customAmount = true; paymentValue(); });
    amount.addEventListener("blur", () => {
      const value = paymentValue();
      if (value) amount.value = formatAmount(value);
    });
    form.addEventListener("submit", event => {
      event.preventDefault();
      const value = paymentValue();
      if (controls.disabled || !form.reportValidity()) return;
      pendingId ||= crypto.randomUUID();
      void record({id:pendingId, date:date.value, amount:value, reference:reference.value.trim()});
    });
    return (balance, status, payments) => {
      if (pendingId && payments.some(payment => payment.id === pendingId)) {
        pendingId = null; customAmount = false; reference.value = ""; date.value = today();
      }
      controls.disabled = balance <= 0n || isClosed(status);
      balanceDue = balance > 0n ? balance : 0n;
      if (!customAmount) {
        const value = String(balanceDue / 100n) + "." + String(balanceDue % 100n).padStart(2, "0");
        amount.value = balanceDue > 0n ? formatAmount(value) : "";
      }
      paymentValue();
    };
  }

  function mount(section, fields, status, ui) {
    const {node, input, field, button, markDirty, money, scaledDecimal, summary} = ui;
    const invoice = fields.invoice;
    const linked = Boolean(fields.order.work_order_id);
    const hasProgress = linked && invoice.rows.some(row => row.line_id.length === 64);
    const readOnly = status !== "Draft";
    function displayPrice(value) {
      return priceNumber.test(value) ? ui.formatPrice(String(value).replaceAll(",", "")) : value;
    }
    const billing = node("div", "commercial-claim-billing");
    const heading = node("h2", "", "Invoice details");
    window.CeasefireI18n?.text(heading, "Invoice details");
    section.replaceChildren(heading, billing);
    billingFields(billing, fields, status, ui);
    for (const [key, label, type] of [["client_po_no","Client PO No.","text"],["due_date","Due date","date"]]) {
      const record = key === "client_po_no" ? fields.order : invoice;
      const change = value => { record[key] = value; };
      const control = input(record[key], change, type);
      if (key === "due_date") control.dataset.requiredPath = "invoice.due_date";
      control.readOnly = readOnly && (key !== "due_date" || Boolean(record[key]));
      billing.append(field(label, control));
    }

    const scroll = node("div", "table-scroll commercial-invoice-lines"), table = node("table");
    const headings = [["description","Product / Service"], ["quantity","Quantity"], ["price","Unit price"]];
    if (hasProgress) headings.push(["completed","Completed %"], ["previous","Previously invoiced %"], ["claim","Claim this invoice %"]);
    headings.push(["amount","Amount"]);
    if (!readOnly) headings.push(["actions","Actions"]);
    const head = table.createTHead().insertRow();
    for (const [key,label] of headings) {
      const caption = node("th","invoice-col-" + key,label);
      window.CeasefireI18n?.text(caption,label);
      head.append(caption);
    }
    const body = table.createTBody();
    ui.totalsCard.replaceChildren();
    function totalRow(label, args = []) {
      const row = node("p"), caption = node("strong","",args.length ? label.replace("{0}",args[0]) : label);
      if (label) window.CeasefireI18n?.text(caption, label, args);
      const value = node("span");
      row.append(caption,value);
      ui.totalsCard.append(row);
      return {caption,value};
    }
    const totals = [totalRow("Subtotal").value, totalRow("GST ({0}%)", [summary(fields).gstPercent]).value, totalRow("Grand total").value];
    totals[2].parentElement.classList.add("commercial-invoice-grand-total");
    const payments = invoice.payments || [];
    let paid = 0n;
    const dateFormat = new Intl.DateTimeFormat(document.documentElement.lang || "en-AU", {
      year:"numeric", month:"short", day:"numeric", timeZone:"UTC"
    });
    for (const payment of payments) {
      const {caption, value} = totalRow("");
      const date = dateFormat.format(new Date(payment.date + "T00:00:00Z"));
      const label = node("span", "", "Less: Payment (" + date + ")");
      window.CeasefireI18n?.text(label, "Less: Payment ({0})", [date]);
      const remove = window.ClassifireFormControls.iconButton("Remove payment", "remove", () => ui.removePayment(payment));
      caption.append(remove, label);
      if (payment.reference) caption.append(node("small","commercial-invoice-payment-reference",payment.reference));
      const cents = scaledDecimal(payment.amount) / 10000n;
      value.textContent = money(cents);
      paid += cents;
    }
    const adjustmentLabel = status === "Paid" ? "Less: Previously marked Paid" : status;
    const adjustment = isClosed(status) && summary(fields).total !== paid ? totalRow(adjustmentLabel).value : null;
    const balanceCell = totalRow("Amount due").value;
    balanceCell.parentElement.classList.add("commercial-invoice-balance");
    function updateTotals() {
      const {rows, subtotal, gst, total} = summary(fields);
      for (const [index, cents] of rows.entries()) {
        body.rows[index].querySelector(".commercial-invoice-amount").textContent = money(cents);
      }
      [subtotal,gst,total].forEach((value,index) => { totals[index].textContent = money(value); });
      if (adjustment) adjustment.textContent = money(total - paid);
      const balance = amountDue(status, total, paid);
      balanceCell.textContent = money(balance);
      ui.updatePayment(balance, status, payments);
    }
    function paintRows() {
      ui.clearPricingPickers();
      body.replaceChildren();
      for (const [index,row] of invoice.rows.entries()) {
        const tr = body.insertRow();
        const workLine = linked && row.line_id.length === 64;
        tr.dataset.invoiceLine = row.line_id;
        function updateRow(key, value) {
          if (!workLine && (key === "quantity" || key === "unit_price") && row[key] !== value) {
            delete row.completed_percent;
            delete row.previous_percent;
            delete row.claimed_percent;
          }
          row[key] = value;
        }
        function editor(key,label,type,maximum) {
          const isPrice = key === "unit_price";
          const control = input(isPrice ? displayPrice(row[key]) : row[key], value => {
            if (isPrice && priceNumber.test(value)) {
              const numeric = displayPrice(value).replaceAll(",", "");
              if (priceNumber.test(row[key]) && Number(row[key]) === Number(numeric)) return;
              value = numeric;
            }
            updateRow(key, value); updateTotals();
          }, type);
          control.setAttribute("aria-label",label + " " + (index + 1));
          if (window.CeasefireI18n) window.CeasefireI18n.attr(control,"aria-label","{0} {1}",[window.CeasefireI18n.term(label),index + 1]);
          control.readOnly = readOnly;
          if (type === "number") {
            control.step = "any";
            control.min = "0";
          }
          if (isPrice) {
            control.inputMode = "decimal";
            control.pattern = pricePattern;
            control.required = true;
            control.dataset.invoicePrice = "";
            if (!readOnly) {
              control.addEventListener("focus", () => {
                if (priceNumber.test(control.value)) control.value = control.value.replaceAll(",", "");
              });
              control.addEventListener("blur", () => { control.value = displayPrice(row[key]); });
            }
          }
          if (type === "text") control.size = 1;
          if (maximum !== undefined) control.max = String(maximum);
          tr.insertCell().append(control);
          return control;
        }
        const description = editor("description","Product / Service","text");
        editor("quantity","Quantity","number");
        const price = editor("unit_price","Unit price","text");
        if (!readOnly && !workLine) {
          const cleanup = window.ClassifireCommercialPricing.attach(description, {
            invoicePricing:true, currency:()=>fields.currency || "AUD",
            isCurrent:()=>ui.current() && invoice.rows.includes(row),
            onSelect(item) {
              description.value = row.description = item.description;
              price.value = ui.formatPrice(item.unit_price);
              updateRow("unit_price", price.value.replaceAll(",", ""));
              markDirty(); updateTotals();
            }
          });
          (ui.owner.pricingCleanups ||= []).push(cleanup);
        }
        if (workLine) {
          tr.insertCell().textContent = row.completed_percent || "0";
          tr.insertCell().textContent = row.previous_percent || "0";
          const available = Number(scaledDecimal(row.completed_percent) - scaledDecimal(row.previous_percent)) / 1000000;
          editor("claimed_percent","Claim this invoice %","number",Math.max(0, available));
        } else if (hasProgress) {
          tr.insertCell().colSpan = 3;
        }
        tr.insertCell().className = "commercial-invoice-amount";
        if (!readOnly) {
          const actions = tr.insertCell();
          if (!workLine) actions.append(window.ClassifireFormControls.iconButton("Remove line item", "remove", () => {
            invoice.rows.splice(index,1); markDirty(); paintRows();
          }));
        }
      }
      updateTotals();
    }
    scroll.append(table);
    section.append(scroll);
    const addLine = button("Add line item", () => {
      if (readOnly || !ui.current()) return;
      if (invoice.rows.length >= 500) {
        ui.message("An invoice supports up to 500 items.", true);
        return;
      }
      invoice.rows.push({line_id:crypto.randomUUID(),description:"",quantity:"1",unit_price:"0"});
      markDirty(); paintRows(); body.lastElementChild.querySelector("input").focus();
    });
    window.CeasefireI18n?.text(addLine, "Add line item");
    if (readOnly) {
      addLine.disabled = true;
      addLine.dataset.inactiveInvoiceControl = "";
    }
    section.append(addLine);
    paintRows();
  }

  window.ClassifireInvoices = {mount, paymentPanel, amountDue};
})();
