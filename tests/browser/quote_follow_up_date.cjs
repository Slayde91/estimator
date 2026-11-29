'use strict';

// Preserve existing Project reminders and exercise optional dates in the actual Quote editor.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const { createInterface } = require('node:readline');
const { chromium, expect: playwrightExpect } = require('@playwright/test');
const { createNewProject, openProjectSection } = require('./project_actions.cjs');

const expect = playwrightExpect.configure({ timeout: 20000 });
const root = path.resolve(__dirname, '../..');
const output = path.join(root, '.runtime/browser-qa', 'quote-follow-up-date-' + Date.now());
fs.mkdirSync(output, { recursive: true });
const server = spawn(process.env.CEASEFIRE_PYTHON || 'python', [path.join(__dirname, 'fixtures.py'), '--directory', output], {
  cwd: root, windowsHide: true
});
let logs = '', browser, page, info;
server.stderr.on('data', chunk => { logs += chunk; });

const button = (pane, name) => pane.getByRole('button', { name, exact: true });
const field = (pane, label) => pane.getByLabel(label, { exact: true });
async function test() {
  const lines=createInterface({input:server.stdout});
  const [line]=await once(lines,'line',{signal:AbortSignal.timeout(90000)});
  info=JSON.parse(line);assert.notEqual(info.port,8765);
  browser=await chromium.launch({headless:true});
  // A non-slash locale exercises the editable DD/MM/YYYY proxy as well as its native picker.
  page=await browser.newPage({locale:'de-DE',viewport:{width:1440,height:980}});
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.goto('http://127.0.0.1:'+info.port);
  const ready=()=>page.waitForFunction(()=>window.CeasefireDesktop?.status()?.ready && !window.CeasefireProject.hasPendingOperation());
  await ready();
  const directory=await (await page.request.get(new URL('/api/contacts/directory',page.url()).href)).json();
  const company='Follow-up Fixture Company';
  const account=await page.request.post(new URL('/api/contacts/accounts',page.url()).href,{data:{version:directory.version,fields:{company}}});
  assert.equal(account.status(),200,await account.text());
  await createNewProject(page,{client:company});
  const historical=JSON.parse(fs.readFileSync(info.project,'utf8'));
  historical.project_follow_up={next_action:'Legacy project reminder',follow_up_date:''};
  const projectFile=path.join(path.dirname(info.project),'legacy-follow-up.cf.json');
  fs.writeFileSync(projectFile,JSON.stringify(historical));
  await openProjectSection(page,'quotes');
  await page.locator('#link-project-folder').click();await ready();
  await page.locator('#refresh-quotes').click();
  const listing=await (await page.request.get(new URL('/api/projects',page.url()).href)).json();
  const legacyFile=listing.files.find(file=>path.resolve(file.path)===projectFile);
  assert.ok(legacyFile,'Historical project is listed');
  await page.locator('.project-kanban-card[data-project-id="'+legacyFile.id+'"] .project-title-button').click();
  await expect(page.locator('#project-details-pane')).toHaveAttribute('aria-busy','false');
  const projectReminder=page.locator('#project-pane-follow-ups');
  const legacyNote=field(projectReminder,'Next action'),legacyDate=field(projectReminder,'Follow-up due');
  await expect(legacyNote).toHaveValue('Legacy project reminder');
  await expect(legacyDate).not.toHaveAttribute('required','');
  await legacyNote.fill('Edited legacy reminder');
  await expect(legacyDate).toHaveAttribute('required','');
  await page.locator('#project-details-toolbar-save').click();
  assert.deepEqual(JSON.parse(fs.readFileSync(projectFile,'utf8')).project_follow_up,historical.project_follow_up);
  await legacyNote.fill('Legacy project reminder');
  await button(projectReminder,'Add follow-up').click();
  const second=projectReminder.locator('.follow-up-action-row').last();
  await field(second,'Next action').fill('Project site visit');
  await field(second,'Follow-up due').fill('2030-02-15');
  const saved=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/projects/details/save');
  await page.locator('#project-details-toolbar-save').click();
  const savedProject=await (await saved).json();
  assert.equal(savedProject.project_follow_up.actions[0]?.next_action,'Legacy project reminder');
  assert.equal(savedProject.project_follow_up.actions[1]?.next_action,'Project site visit');
  await expect(page.locator('#project-details-status')).toContainText('Project details saved.');
  await page.locator('#project-details-create-quote').click();
  const pane=page.locator('#commercial-quote-root');
  const form=pane.locator('.commercial-follow-ups'),rows=form.locator('.follow-up-action-row');
  const save=button(pane.locator('.commercial-editor-actions').first(),'Save');
  const message=pane.locator('.commercial-message'), note=field(rows.first(),'Next action'), due=field(rows.first(),'Follow-up date');
  await expect(note).toHaveValue('');await expect(due).not.toHaveAttribute('required','');
  let release;
  const gate=new Promise(resolve=>{release=resolve;});
  await page.route('**/api/commercial/save',async route=>{await gate;await route.continue();},{times:1});
  const posting=page.waitForRequest(request=>new URL(request.url()).pathname==='/api/commercial/save');
  await save.click();await posting;
  try{
    await expect(save).toBeDisabled();
    assert.equal(await form.evaluate(host=>host.inert),true);
    await expect(due).not.toHaveAttribute('required','');
  }finally{release();}
  await expect(message).toContainText('Document saved.');await expect(save).toBeEnabled();
  assert.equal(await form.evaluate(host=>host.inert),false);
  const readProject=()=>JSON.parse(fs.readFileSync(projectFile,'utf8'));
  const reminders=project=>project.commercial_documents.documents.find(row=>row.kind==='quote').follow_up?.actions ?? [];
  const initialProject=readProject();
  assert.deepEqual(reminders(initialProject),[]);
  assert.deepEqual(initialProject.project_follow_up.actions.map(row=>[row.next_action,row.follow_up_date]),[
    ['Legacy project reminder',''],['Project site visit','2030-02-15']
  ]);
  await button(form,'Add follow-up').click();
  await note.fill('Confirm the appointment');
  await save.click();await expect(message).toContainText('Enter a valid follow-up date.');
  assert.deepEqual(reminders(readProject()),[]);
  await due.fill('2030-02-20');await due.fill('');
  await note.fill('   ');
  await expect(due).not.toHaveAttribute('required','');
  assert.equal(await due.evaluate(control=>control.checkValidity()),true,'An empty date becomes valid when its action is cleared');
  await due.fill('31/02/2030');
  await save.click();await expect(message).toContainText('Enter a valid follow-up date.');
  await expect(save).toBeEnabled();
  assert.equal(await due.evaluate(control=>control.checkValidity()),false);
  await due.fill('');
  assert.deepEqual(await form.locator(':invalid').evaluateAll(fields=>fields.map(field=>[field.getAttribute('aria-label'),field.validationMessage])),[]);
  await save.click();await expect(message).toContainText('Document saved.');
  assert.deepEqual(reminders(readProject()),[]);
  assert.deepEqual(readProject().project_follow_up,initialProject.project_follow_up);
  console.log('PASS Create Quote saves untouched and cleared actions alongside an existing Project reminder.');
  await note.fill('Confirm access');await due.fill('19/03/2030');
  const saveAndWait=async()=>{
    const committed=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/commercial/save');
    await save.click();assert.equal((await committed).status(),200);await expect(message).toContainText('Document saved.');await expect(save).toBeEnabled();
  };
  await saveAndWait();
  const persisted=reminders(readProject())[0];assert.equal(persisted.follow_up_date,'2030-03-19');
  await due.fill('');await note.fill('');
  await save.click();await expect(message).toContainText('This field is required.');await expect(save).toBeEnabled();
  await expect(due).not.toHaveAttribute('required','');
  assert.deepEqual(reminders(readProject()),[persisted]);
  await note.fill(persisted.next_action);await due.fill('19/03/2030');
  await field(rows.first(),'Follow-up status').selectOption('Completed');
  await saveAndWait();
  await expect(due).not.toBeEditable();
  assert.equal(reminders(readProject())[0].status,'Completed');
  assert.deepEqual(readProject().project_follow_up,initialProject.project_follow_up);
  assert.deepEqual(errors,[]);
}
test().catch(async error=>{console.error(error.stack);if(logs)console.error(logs);if(page)await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});process.exitCode=1;})
  .finally(async()=>{await browser?.close();server.kill();});
