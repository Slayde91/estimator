const assert = require('node:assert/strict');
const path = require('node:path');
const {expect} = require('@playwright/test');

async function checkFollowUpBoard(browser, base, output) {
  const page = await browser.newPage({timezoneId:'Asia/Tokyo',reducedMotion:'reduce',viewport:{width:1400,height:900}});
  const get = async route => (await page.request.get(base+route)).json();
  const post = async (route, data) => {
    const response = await page.request.post(base+route,{data});
    assert.ok(response.ok(),await response.text());
    return response.json();
  };
  try {
    const organization = await get('/api/scheduler/organization');
    await post('/api/projects/link-folder',{});
    await post('/api/scheduler/organization',{version:organization.version,timezone:'America/New_York'});
    const directory = '/api/contacts/directory?board=1';
    for(const [name,status,date] of [
      ['Past','New','2027-03-13'],['Today','Qualified','2027-03-14'],['Tomorrow','Qualified','2027-03-15'],
      ['Later','New','2027-03-16'],['Unscheduled','New',''],['Disqualified','Disqualified','2027-03-14'],['Converted','Qualified','2027-03-13']
    ]){
      const fields={name:'Reminder '+name,company:'Reminder company '+name,status,follow_up_date:date};
      if(name==='Converted')Object.assign(fields,{phone:'0400000002',email:'reminder@example.test',site_address:'Fixture site'});
      const lead=await post('/api/contacts/leads',{version:(await get(directory)).version,fields});
      if(name==='Converted')await post('/api/contacts/leads/convert',{version:lead.version,id:lead.id});
    }
    const original=await get(directory);
    // Install before boot so the board's midnight timer and its date reads use
    // the same clock, including the initial asynchronous organisation lookup.
    await page.clock.install({time:new Date('2027-03-15T03:58:00Z')});
    await page.goto(base);
    await page.waitForFunction(()=>window.CeasefireDesktop?.status()?.ready &&
      window.CeasefireScheduler.organizationToday()==='2027-03-14');
    await page.locator('button[data-view="contacts"]').click();
    const root=page.locator('#contacts-root'),card=name=>root.locator('.contacts-board article').filter({hasText:'Reminder '+name});
    const due=name=>card(name).getByRole('button',{name:'Follow-up due',exact:true});
    await expect(card('Tomorrow')).toBeVisible();
    const view = root.locator('.record-view-picker');
    await expect(root.getByLabel('Sort by').locator('option')).toHaveText(['Follow-up date','Name A–Z','Name Z–A','Company','Owner','Follow up due']);
    assert.ok(await view.evaluate(el => el.nextElementSibling.matches('.lead-columns-menu')));
    await view.locator('summary').click(); await view.getByRole('button',{name:'Table',exact:true}).click();
    await expect(view.locator('summary')).toBeFocused();
    const rows = root.locator('.record-list-table tbody tr');
    await expect(rows.filter({hasText:'Reminder Tomorrow'})).toHaveCount(1);
    await expect(rows.filter({hasText:'Reminder Converted'}).locator('.contacts-conversion .text-button')).toBeVisible();
    await root.getByRole('searchbox').fill('Reminder Past');
    await expect(rows).toHaveCount(1);
    await expect(rows.getByRole('button',{name:'Convert lead Reminder Past',exact:true})).toBeVisible();
    await rows.locator('.contacts-lead-menu summary').click();
    await expect(rows.getByRole('button',{name:'Edit',exact:true})).toBeVisible();
    await rows.getByRole('button',{name:'Add follow-up',exact:true}).click();
    const menuDialog=page.getByRole('dialog',{name:'Follow-up actions'});
    const followUpDate = menuDialog.getByLabel('Follow-up date',{exact:true});
    await expect(menuDialog.locator('input[type=date]')).toHaveValue('2027-03-13');
    await expect(followUpDate).toHaveValue(await followUpDate.evaluate(el=>el.type==='date') ? '2027-03-13' : '13/03/2027');
    await menuDialog.getByRole('button',{name:'Cancel',exact:true}).click();
    // The native close event removes the dialog and restores keyboard focus.
    // Clear the filter only after that handler finishes.
    await expect(page.locator('dialog.follow-up-dialog')).toHaveCount(0);
    await root.getByRole('searchbox').fill('');
    await expect(rows.filter({hasText:'Reminder Today'})).toHaveCount(1);
    await view.locator('summary').click(); await view.getByRole('button',{name:'Kanban',exact:true}).click();
    await page.clock.pauseAt(new Date('2027-03-15T03:59:58Z'));
    for(const name of ['Past','Today','Disqualified']){
      await expect(due(name)).toBeVisible();
      await expect(due(name)).toHaveText('!');
      await expect(due(name)).toHaveCSS('font-weight','800');
      await expect(due(name)).toHaveCSS('color','rgb(217, 54, 71)');
      const marker=await due(name).boundingBox(), menu=await card(name).locator('.contacts-lead-menu summary').boundingBox();
      assert.ok(menu.x>=marker.x+marker.width && menu.x-marker.x-marker.width<=6);
      assert.ok(Math.abs(marker.y+marker.height/2-menu.y-menu.height/2)<=1);
    }
    for(const name of ['Unscheduled','Tomorrow','Later','Converted'])await expect(due(name)).toHaveCount(0);
    const menu=card('Tomorrow').getByText('▾',{exact:true});
    await menu.click();await expect(card('Tomorrow').getByRole('button',{name:'Edit',exact:true})).toBeVisible();
    await page.clock.fastForward(2000);
    await expect(due('Tomorrow')).toBeVisible();
    await expect(card('Tomorrow').getByRole('button',{name:'Edit',exact:true})).toBeVisible();
    await expect(due('Later')).toHaveCount(0);await expect(due('Unscheduled')).toHaveCount(0);
    await menu.click();
    await root.getByRole('searchbox').fill('Reminder');
    await page.screenshot({path:path.join(output,'lead-follow-up.png')});
    await page.evaluate(()=>window.CeasefireI18n.setLanguage('fr',false));
    await expect(root.locator('.lead-sort-field option[value=name]')).toHaveText('Nom A–Z');
    await expect(card('Tomorrow').getByRole('button',{name:'Suivi à effectuer',exact:true})).toBeVisible();
    await page.evaluate(()=>window.CeasefireI18n.setLanguage('en',false));
    for(const width of [1915,913,390]){
      await page.setViewportSize({width,height:884});
      const sizes=[];
      for(const [tab,name] of [['Contacts','New Contact'],['Companies','New Company'],['Leads','New Lead']]){
        await root.locator('.contacts-tabs').getByRole('button',{name:tab,exact:true}).click();
        const box=await root.getByRole('button',{name,exact:true}).boundingBox();
        sizes.push([box.width,box.height]);
      }
      assert.deepEqual(sizes,[sizes[0],sizes[0],sizes[0]]);
      assert.equal(sizes[0][0],sizes[0][1]);
    }
    assert.deepEqual(await get(directory),original);
    const dialog=page.getByRole('dialog',{name:'Follow-up actions'});
    await due('Past').focus();await due('Past').press('Enter');
    const first=dialog.locator('.follow-up-action-row').first();
    await expect(first.getByLabel('Next action')).toBeFocused();
    await first.getByLabel('Next action').fill('A discarded change');
    await page.keyboard.press('Escape');await expect(due('Past')).toBeFocused();
    await due('Past').click();await expect(first.getByLabel('Next action')).toHaveValue('');
    await first.getByLabel('Next action').fill('First line of the follow-up\nSecond line\nThird line');
    for (const width of [1915,390]) {
      await page.setViewportSize({width,height:884});
      const [note,date,status]=await Promise.all(['Next action','Follow-up date','Follow-up status'].map(label=>first.getByLabel(label,{exact:true}).boundingBox()));
      assert.ok(note.height>date.height && date.height===status.height);
      assert.ok(note.x+note.width<=date.x && date.x+date.width<=status.x);
      assert.ok(Math.abs(note.y-date.y)<1 && Math.abs(date.y-status.y)<1);
      assert.ok(status.x+status.width<=width);
    }
    await first.getByLabel('Next action').fill('Completed call');
    await first.getByLabel('Follow-up status').selectOption('Completed');
    await expect(dialog.locator('.follow-up-action-row')).toHaveCount(1);
    await expect(first.getByRole('button',{name:'Remove',exact:true})).toBeVisible();
    await dialog.getByRole('button',{name:'Add follow-up'}).click();
    const second=dialog.locator('.follow-up-action-row').nth(1);
    for (const width of [1400,390]) {
      await page.setViewportSize({width,height:884});
      for (const label of ['Next action','Follow-up date','Follow-up status']) {
        const completed=await first.getByLabel(label,{exact:true}).boundingBox();
        const pending=await second.getByLabel(label,{exact:true}).boundingBox();
        assert.ok(Math.abs(completed.x-pending.x)<1 && Math.abs(completed.width-pending.width)<1,
          label+' is aligned for completed and pending rows at '+width+' px');
      }
    }
    await second.getByLabel('Next action').fill('Second due task');
    await dialog.getByRole('button',{name:'Save',exact:true}).click();await expect(dialog).toBeVisible();
    assert.equal(await second.locator('input[type=date]').evaluate(el=>el.validity.valueMissing),true);
    await second.getByLabel('Follow-up date',{exact:true}).fill('2027-03-14');
    await dialog.getByRole('button',{name:'Save',exact:true}).click();await expect(dialog).toHaveCount(0);
    await expect(due('Past')).toBeFocused();await due('Past').press('Space');
    await expect(dialog.locator('.follow-up-action-row')).toHaveCount(2);
    await expect(second.getByLabel('Next action')).toHaveValue('Second due task');
    await second.getByLabel('Follow-up date',{exact:true}).fill('2027-03-12');
    await first.getByRole('button',{name:'Remove',exact:true}).click();
    await page.screenshot({path:path.join(output,'lead-follow-up-dialog-mobile.png')});
    await dialog.getByRole('button',{name:'Save',exact:true}).click();await expect(dialog).toHaveCount(0);
    const lead=(await get(directory)).leads.find(row=>row.name==='Reminder Past');
    assert.deepEqual(lead.follow_up_actions.map(row=>[row.next_action,row.status]),[['Completed call','Completed'],['Second due task','']]);
    assert.equal(lead.follow_up_date,'2027-03-12');
    assert.equal(lead.follow_up_actions[0].removed,true);
  } finally {await page.close();}
}
module.exports={checkFollowUpBoard};
