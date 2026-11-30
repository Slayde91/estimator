const { expect } = require('@playwright/test');

async function expectPdfNotice(notice, receipt) {
  const link = notice.getByRole('link');
  await expect(link).toBeVisible({ timeout: 30000 });
  await expect(link).toHaveText(receipt ? receipt.filename : /^[^/\\]+\.pdf$/i);
  await expect(link).toHaveAttribute('href', receipt ? receipt.download_url : /^\/api\/download-files\/[A-Za-z0-9_-]{32}$/);
  await expect(notice).toHaveText(await link.textContent());
}

module.exports = { expectPdfNotice };
