import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { expect, test, type Page } from '@playwright/test';

const require = createRequire(path.resolve(__dirname, '../../api/package.json'));
const yazl = require('yazl');
const FIXTURE = path.resolve(__dirname, '../../../fixtures/sample-repo');

function fixtureZip(): Promise<Buffer> {
  return new Promise((resolve) => {
    const zip = new yazl.ZipFile();
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const abs = path.join(dir, e.name);
        if (e.isDirectory()) walk(abs);
        else zip.addFile(abs, `freight-main/${path.relative(FIXTURE, abs).split(path.sep).join('/')}`);
      }
    };
    walk(FIXTURE);
    zip.end();
    const chunks: Buffer[] = [];
    zip.outputStream.on('data', (c: Buffer) => chunks.push(c)).on('end', () => resolve(Buffer.concat(chunks)));
  });
}

/** Without SMTP the API saves each email under apps/api/data/emails; read the latest sign-up code from there. */
async function emailedCode(to: string): Promise<string> {
  const file = path.resolve(__dirname, '../../api/data/emails', `latest-${to.replace(/[^a-z0-9]+/gi, '_')}.json`);
  for (let i = 0; i < 40; i++) {
    if (fs.existsSync(file)) {
      const code = (JSON.parse(fs.readFileSync(file, 'utf8')) as { text: string }).text.match(/\b(\d{6})\b/)?.[1];
      if (code) return code;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`no sign-up code was emailed to ${to}`);
}

const email = `e2e-${Date.now()}@example.com`;
const password = 'E2eStrongPassw0rd';

test.describe.serial('CodeMind end-to-end workflow', () => {
  let page: Page;

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
  });

  test('protected routes redirect to login', async () => {
    await page.goto('/dashboard');
    await expect(page).toHaveURL(/\/login\?next=%2Fdashboard/);
  });

  test('registers a new account', async () => {
    await page.goto('/register');
    await page.getByLabel('Full name').fill('E2E Tester');
    await page.getByLabel('Work email').fill(email);
    await page.getByLabel('Password', { exact: true }).fill('weak');
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByText('At least 10 characters')).toBeVisible();
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Create account' }).click();
    // No account exists yet: the emailed 6-digit code must be entered first.
    await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
    await page.getByLabel('Digit 1 of 6').fill(await emailedCode(email));
    await expect(page).toHaveURL(/\/repositories/);
    await expect(page.getByRole('heading', { name: 'Repositories', exact: true })).toBeVisible();
  });

  test('GitHub import reports missing configuration honestly', async () => {
    await page.getByRole('button', { name: 'Import from GitHub' }).click();
    await expect(page.getByText('GitHub OAuth is not configured')).toBeVisible();
    await page.keyboard.press('Escape');
  });

  test('uploads a repository and waits for indexing to complete', async () => {
    await page.getByRole('button', { name: 'Upload ZIP' }).click();
    await page.locator('input[type=file]').setInputFiles({ name: 'freight.zip', mimeType: 'application/zip', buffer: await fixtureZip() });
    await page.getByRole('button', { name: 'Upload & index' }).click();
    await expect(page).toHaveURL(/\/repositories\/[a-f0-9]{24}/);
    await expect(page.getByText('Indexing pipeline')).toBeVisible();
    await expect(page.getByText('completed', { exact: true }).first()).toBeVisible({ timeout: 120_000 });
    await expect(page.getByText('Index complete')).toBeVisible();
  });

  test('opens the indexed file viewer', async () => {
    await page.getByRole('tab', { name: 'Files' }).click();
    await page.getByRole('button', { name: /server\/src\/models\/Load\.js/ }).click();
    await expect(page.locator('.monaco-editor')).toBeVisible({ timeout: 60_000 });
  });

  test('asks the AI assistant and sees source references', async () => {
    await page.goto('/assistant');
    const input = page.getByRole('textbox').last();
    await input.fill('How does user authentication work?');
    await input.press('Enter');
    await expect(page.getByText('server/src/middleware/auth.js').first()).toBeVisible({ timeout: 60_000 });
  });

  test('runs a security scan and opens a finding', async () => {
    await page.goto('/security');
    await page.getByLabel('AI review').uncheck();
    await page.getByRole('button', { name: /Run scan/ }).click();
    await expect(page.getByText('User input passed directly as a MongoDB query').first()).toBeVisible({ timeout: 90_000 });
    await page.getByText('User input passed directly as a MongoDB query').first().click();
    await expect(page.getByRole('dialog')).toContainText('loadController.js');
  });

  test('generates, approves, applies and exports a patch', async () => {
    await page.getByRole('button', { name: 'Generate fix' }).click();
    await expect(page).toHaveURL(/\/patches\/[a-f0-9]{24}/, { timeout: 60_000 });
    await expect(page.getByText('const { status, origin } = req.body;').first()).toBeVisible();
    await page.getByRole('button', { name: 'Approve' }).click();
    await page.getByRole('button', { name: 'Apply to isolated workspace' }).click();
    await expect(page.getByText('applied', { exact: true }).first()).toBeVisible();
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export .patch' }).click();
    expect((await download).suggestedFilename()).toMatch(/\.patch$/);
  });

  test('generates tests for a service', async () => {
    await page.goto('/tests');
    await expect(page.getByRole('heading', { name: 'Test Generator', exact: true })).toBeVisible();
    await page.getByText('server/src/services/loadService.js').first().click();
    await page.getByRole('button', { name: /Generate tests/ }).click();
    await expect(page.getByText('rejects non-positive weight').first()).toBeVisible({ timeout: 60_000 });
  });

  test('branch comparison explains GitHub requirement for uploads', async () => {
    await page.goto('/branches');
    await expect(page.getByText(/GitHub/).first()).toBeVisible();
  });

  test('dashboard shows real metrics and logs out', async () => {
    await page.goto('/dashboard');
    await expect(page.getByText('Indexed files')).toBeVisible();
    await page.getByRole('button', { name: 'Account menu' }).click();
    await page.getByRole('menuitem', { name: 'Log out' }).click();
    await expect(page).toHaveURL(/\/login/);
  });
});
