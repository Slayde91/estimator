const assert = require('node:assert/strict');
const {expect} = require('@playwright/test');

async function observeQuoteSound(page) {
  await page.addInitScript(() => {
    localStorage.setItem('ceasefire.audio.enabled','true');
    window.quoteSound = {attempts:0, playing:0};
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function (...args) {
      if (new URL(this.src, location.href).pathname === '/sounds/money.mp3') {
        window.quoteSound.attempts++;
        this.addEventListener('playing', event => { if (event.isTrusted) window.quoteSound.playing++; }, {once:true});
      }
      return play.apply(this,args);
    };
  });
}

async function checkQuoteSound(page, expected) {
  await expect.poll(() => page.evaluate(() => window.quoteSound)).toEqual({attempts:expected,playing:expected});
}

async function signQuoteBoardStep(page) {
  await page.evaluate(() => {
    const key = 'ceasefire.takeoff-signature.v1.' + window.ClassifireAccess.user.id;
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({version:1,ratio:2,strokes:[[[0,.3],[.5,1],[1,0]]]}));
  });
  const signing = page.getByRole('dialog',{name:'Sign and move',exact:true});
  await signing.getByLabel('Name',{exact:true}).fill('Fixture quote signer');
  await signing.getByLabel('Date',{exact:true}).fill('2026-11-11');
  await signing.getByRole('button',{name:'Sign and move',exact:true}).click();
}

async function exerciseQuoteSound(page, quote, {initialStatus, saveEndpoint, title}) {
  const save = quote.locator('.commercial-editor-actions').getByRole('button',{name:'Save',exact:true});
  const card = quote.locator('.commercial-card').first();
  const savedResponse = () => page.waitForResponse(reply => new URL(reply.url()).pathname === saveEndpoint);
  async function saveUnchanged() {
    const [result] = await Promise.all([savedResponse(), save.click()]);
    assert.equal(result.status(), 200);
    await expect(save).toBeEnabled();
    await expect(quote.locator('.commercial-message')).toContainText('Document saved.');
  }
  async function moveTo(value, {drag=false, rejected=false} = {}) {
    const stages = ['Draft','Review','Presented','Accepted','Lost'];
    const from = await card.locator('..').getAttribute('data-status');
    const lane = quote.locator(`.commercial-column[data-status="${value}"]`);
    if (drag) await card.dragTo(lane);
    else { await card.locator('summary').click(); await card.getByLabel('Move to').selectOption(value); }
    let confirmation, submit;
    if (value === 'Lost') {
      confirmation = page.getByRole('dialog',{name:'Mark Quote as Lost'});
      submit = () => confirmation.getByRole('button',{name:'Mark as Lost',exact:true}).click();
    } else if (value !== 'Accepted' && stages.indexOf(from) > stages.indexOf(value)) {
      confirmation = page.getByRole('dialog',{name:'Clear signatures'});
      submit = () => confirmation.getByRole('button',{name:'Clear and move',exact:true}).click();
    } else {
      confirmation = page.getByRole('dialog',{name:'Sign and move',exact:true});
      submit = () => signQuoteBoardStep(page);
    }
    await expect(confirmation).toBeVisible();
    const [result] = await Promise.all([savedResponse(), submit()]);
    assert.equal(result.status(),rejected ? 503 : 200,await result.text());
    if (rejected) await expect(quote.locator('.commercial-message')).toContainText('Test write failure');
    await expect(card.locator('..')).toHaveAttribute('data-status',rejected ? from : value);
    await page.waitForFunction(() => !window.CeasefireCommercial.hasPendingOperation());
  }
  const board = async () => {
    await quote.locator('.commercial-editor-actions').getByRole('button',{name:'Back to Quotes',exact:true}).click();
    if (title) await quote.getByLabel('Search documents',{exact:true}).fill(title);
  };
  await expect(quote.getByLabel('Status',{exact:true})).toHaveCount(0);
  await checkQuoteSound(page,0);
  const reject = route => route.fulfill({status:503,json:{error:'Test write failure'}});
  await page.route('**'+saveEndpoint,reject,{times:1});
  await save.click(); await expect(quote.locator('.commercial-message')).toContainText('Test write failure');
  await checkQuoteSound(page,0);
  await saveUnchanged(); await board();
  await expect(card.locator('..')).toHaveAttribute('data-status',initialStatus);
  // A historical stage may predate signed approvals. Walk the real signing
  // sequence so the acceptance fixture has both named staff signatures.
  if(initialStatus!=='Draft') await moveTo('Draft');
  await moveTo('Review');
  await moveTo('Presented');
  await moveTo('Accepted'); await checkQuoteSound(page,1);
  await card.locator('.project-title-button').click(); await expect(save).toBeEnabled(); await checkQuoteSound(page,1);
  await saveUnchanged(); await checkQuoteSound(page,1); await board();
  await moveTo('Presented'); await checkQuoteSound(page,1);
  await page.route('**'+saveEndpoint,reject,{times:1});
  await moveTo('Accepted',{rejected:true}); await checkQuoteSound(page,1);
  await moveTo('Accepted',{drag:true}); await checkQuoteSound(page,2);
  await page.evaluate(() => window.CeasefireAudioSettings.setEnabled(false));
  await moveTo('Presented'); await moveTo('Accepted'); await checkQuoteSound(page,2);
  await page.evaluate(() => window.CeasefireAudioSettings.setEnabled(true));
  await checkQuoteSound(page,2); await moveTo('Presented'); await moveTo('Accepted'); await checkQuoteSound(page,3);
  if(initialStatus!=='Accepted') await moveTo(initialStatus);
  await expect(card.locator('..')).toHaveAttribute('data-status',initialStatus);
  await card.locator('.project-title-button').click(); await expect(save).toBeEnabled();
}

module.exports = {observeQuoteSound, checkQuoteSound, exerciseQuoteSound, signQuoteBoardStep};
