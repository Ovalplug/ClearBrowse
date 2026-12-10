import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const scriptDirectory = fileURLToPath(new URL('.', import.meta.url));
const extensionDirectory = resolve(scriptDirectory, '..');
const chromiumExtension = resolve(extensionDirectory, 'dist', 'chromium');

const browserTargets = [{ name: 'Bundled Chromium' }];

async function findExtensionId(context) {
  const page = await context.newPage();
  try {
    await page.goto('chrome://extensions/');
    const extension = page.locator('extensions-item').filter({ hasText: 'ClearBrowse' }).first();
    await extension.waitFor({ state: 'attached', timeout: 10_000 });
    const extensionId = await extension.getAttribute('id');
    if (extensionId === null) {
      throw new Error('ClearBrowse extension card did not expose its ID');
    }
    return extensionId;
  } finally {
    await page.close();
  }
}

async function sendExtensionMessage(controlPage, message) {
  return controlPage.evaluate(async (value) => {
    return new Promise((resolveMessage) => {
      chrome.runtime.sendMessage(value, resolveMessage);
    });
  }, message);
}

async function sendActivePageMessage(controlPage, message) {
  return controlPage.evaluate(async (value) => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id === undefined) throw new Error('Integration page was not found');
    return chrome.tabs.sendMessage(tab.id, value);
  }, message);
}

async function runTarget(target, serverPort) {
  const profile = await mkdtemp(join(tmpdir(), `clearbrowse-${target.name.toLowerCase()}-`));
  const context = await chromium.launchPersistentContext(profile, {
    headless: false,
    ignoreDefaultArgs: ['--disable-extensions'],
    args: [
      '--disable-extensions-except=' + chromiumExtension,
      '--load-extension=' + chromiumExtension,
      '--host-resolver-rules=MAP blocked.test 127.0.0.1, MAP outbound.test 127.0.0.1',
    ],
  });

  try {
    const extensionId = await findExtensionId(context);
    const controlPage = await context.newPage();
    await controlPage.goto(`chrome-extension://${extensionId}/popup.html`);

    let response = await sendExtensionMessage(controlPage, {
      type: 'set-rules',
      ruleText: '||blocked.test^',
    });
    if (
      !response?.ok ||
      (response.result?.state !== 'applied' && response.result?.state !== 'no-rules')
    ) {
      throw new Error(`${target.name}: failed to apply block rule: ${JSON.stringify(response)}`);
    }

    let page = await context.newPage();
    let blocked = false;
    try {
      await page.goto(`http://blocked.test:${serverPort}/`, {
        waitUntil: 'domcontentloaded',
        timeout: 10_000,
      });
      blocked = (await page.title()) !== 'ClearBrowse integration server';
    } catch {
      blocked = true;
    }
    if (!blocked) throw new Error(`${target.name}: blocked navigation was not blocked`);
    await page.close();
    page = await context.newPage();

    response = await sendExtensionMessage(controlPage, {
      type: 'set-rules',
      ruleText: '@@||blocked.test^$document',
    });
    if (
      !response?.ok ||
      (response.result?.state !== 'applied' && response.result?.state !== 'no-rules')
    ) {
      throw new Error(
        `${target.name}: failed to apply exception rule: ${JSON.stringify(response)}`,
      );
    }
    await page.goto(`http://blocked.test:${serverPort}/`, {
      waitUntil: 'domcontentloaded',
      timeout: 10_000,
    });
    if ((await page.title()) !== 'ClearBrowse integration server') {
      throw new Error(`${target.name}: top-level exception did not allow navigation`);
    }

    response = await sendExtensionMessage(controlPage, {
      type: 'set-rules',
      ruleText: '*$document,domain=blocked.test,third-party',
    });
    if (!response?.ok || response.result?.state !== 'applied') {
      throw new Error(`${target.name}: failed to apply outbound navigation rule`);
    }
    await page.goto(`http://blocked.test:${serverPort}/`);
    await page.locator('#same-site').click();
    await page.waitForLoadState('domcontentloaded');
    if ((await page.title()) !== 'ClearBrowse integration server') {
      throw new Error(`${target.name}: outbound navigation rule blocked same-site navigation`);
    }
    await page.goto(`http://blocked.test:${serverPort}/`);
    let outboundBlocked = false;
    try {
      await page.locator('#third-party').click({ timeout: 10_000 });
      await page.waitForLoadState('domcontentloaded');
      outboundBlocked = (await page.title()) !== 'ClearBrowse integration server';
    } catch {
      outboundBlocked = true;
    }
    if (!outboundBlocked) {
      throw new Error(`${target.name}: outbound navigation rule allowed third-party navigation`);
    }
    await page.close();
    page = await context.newPage();

    const beforeMalformed = await sendExtensionMessage(controlPage, { type: 'rules' });
    response = await sendExtensionMessage(controlPage, {
      type: 'set-rules',
      ruleText: 'javascript:alert(1)',
    });
    if (response?.errorCode !== 'RULE_LIST_INVALID') {
      throw new Error(`${target.name}: malformed rule did not return RULE_LIST_INVALID`);
    }
    const afterMalformed = await sendExtensionMessage(controlPage, { type: 'rules' });
    if (beforeMalformed?.ruleText !== afterMalformed?.ruleText) {
      throw new Error(`${target.name}: malformed update replaced last-known-good rules`);
    }

    response = await sendExtensionMessage(controlPage, {
      type: 'set-rules',
      ruleText: '||blocked.test^',
    });
    if (
      !response?.ok ||
      (response.result?.state !== 'applied' && response.result?.state !== 'no-rules')
    ) {
      throw new Error(`${target.name}: failed to restore block rule before disable`);
    }

    response = await sendExtensionMessage(controlPage, { type: 'set-enabled', enabled: false });
    if (!response?.ok || response.result?.state !== 'disabled') {
      throw new Error(`${target.name}: emergency disable failed`);
    }
    response = await sendExtensionMessage(controlPage, { type: 'set-enabled', enabled: true });
    if (!response?.ok || response.result?.state !== 'enabled') {
      throw new Error(`${target.name}: re-enable failed`);
    }

    response = await sendExtensionMessage(controlPage, { type: 'status' });
    if (!response?.ok || response.status?.enabled !== true || response.status?.state !== 'active') {
      throw new Error(
        `${target.name}: status did not report active protection: ${JSON.stringify(response)}`,
      );
    }

    response = await sendExtensionMessage(controlPage, {
      type: 'set-rules',
      ruleText: '@@||blocked.test^$document',
    });
    if (
      !response?.ok ||
      (response.result?.state !== 'applied' && response.result?.state !== 'no-rules')
    ) {
      throw new Error(`${target.name}: failed to allow popup integration fixture navigation`);
    }
    await page.goto(`http://blocked.test:${serverPort}/popup`, {
      waitUntil: 'domcontentloaded',
    });
    await page.bringToFront();
    await controlPage.reload({ waitUntil: 'domcontentloaded' });
    if (
      (await controlPage.locator('#site-domain, #cosmetic-domain, #domain-rule-domain').count()) !==
      3
    ) {
      throw new Error(`${target.name}: current-site input controls are incomplete`);
    }
    const accordionState = await controlPage
      .locator('details.accordion')
      .evaluateAll((accordions) => accordions.map((accordion) => accordion.open));
    if (accordionState[0] !== true || accordionState.slice(1).some(Boolean)) {
      throw new Error(`${target.name}: popup accordion initial state is invalid`);
    }

    let pageResponse = await sendActivePageMessage(controlPage, {
      type: 'list-popup-candidates',
    });
    if (!pageResponse?.ok || pageResponse.candidates?.length !== 1) {
      throw new Error(
        `${target.name}: failed to detect a manual popup candidate: ${JSON.stringify(pageResponse)}`,
      );
    }
    pageResponse = await sendActivePageMessage(controlPage, {
      type: 'clear-popup',
      candidateId: pageResponse.candidates[0].id,
    });
    if (!pageResponse?.ok || pageResponse.status !== 'REMOVED' || !pageResponse.recipe) {
      throw new Error(`${target.name}: popup cleanup failed: ${JSON.stringify(pageResponse)}`);
    }
    const cleanupRecipe = pageResponse.recipe;
    const removedState = await page.evaluate(() => ({
      dialog: document.querySelector('#consent-dialog') !== null,
      position: getComputedStyle(document.body).position,
      overflow: getComputedStyle(document.body).overflow,
    }));
    if (
      removedState.dialog ||
      removedState.position === 'fixed' ||
      removedState.overflow === 'hidden'
    ) {
      throw new Error(`${target.name}: popup or scroll lock remained after cleanup`);
    }

    pageResponse = await sendActivePageMessage(controlPage, { type: 'restore-popup' });
    if (
      !pageResponse?.ok ||
      pageResponse.status !== 'RESTORED' ||
      !(await page.locator('#consent-dialog').isVisible())
    ) {
      throw new Error(`${target.name}: popup cleanup was not reversible`);
    }

    response = await sendExtensionMessage(controlPage, {
      type: 'set-popup-cleanup-recipe',
      recipe: cleanupRecipe,
      enabled: true,
    });
    if (!response?.ok || response.result?.state !== 'applied') {
      throw new Error(`${target.name}: popup site recipe was not saved`);
    }
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(250);
    if (await page.locator('#consent-dialog').count()) {
      throw new Error(`${target.name}: saved popup recipe did not remove the popup on reload`);
    }
    if (
      (await page.evaluate(() => getComputedStyle(document.body).position)) === 'fixed' ||
      (await page.evaluate(() => getComputedStyle(document.body).overflow)) === 'hidden'
    ) {
      throw new Error(`${target.name}: saved popup recipe did not release the scroll lock`);
    }

    await page.bringToFront();
    response = await sendExtensionMessage(controlPage, {
      type: 'set-auto-close',
      enabled: true,
    });
    if (!response?.ok || response.status?.autoCloseBlockedTabs !== true) {
      throw new Error(`${target.name}: blocked-tab auto-close could not be enabled`);
    }
    await controlPage.locator('#current-domain').evaluate((element) => {
      element.textContent = 'blocked.test';
    });
    await controlPage.locator('#block-current-site').evaluate((button) => button.click());
    await controlPage.waitForTimeout(500);
    const quickBlockResult =
      (await controlPage.locator('#block-current-site-result').textContent()) ?? '';
    if (!quickBlockResult.includes('is now blocked')) {
      throw new Error(`${target.name}: current-site block failed: ${quickBlockResult}`);
    }
    const savedRules = await sendExtensionMessage(controlPage, { type: 'rules' });
    if (
      savedRules?.ruleText?.split(/\r?\n/u).includes('@@||blocked.test^$document') ||
      !savedRules?.ruleText?.split(/\r?\n/u).includes('||blocked.test^')
    ) {
      throw new Error(`${target.name}: current-site block did not replace the domain exception`);
    }
    await page.waitForEvent('close').catch(() => undefined);
    if (!page.isClosed()) {
      throw new Error(`${target.name}: blocked current tab was not auto-closed`);
    }
    const blockedAgain = await context.newPage();
    try {
      await blockedAgain.goto(`http://blocked.test:${serverPort}/`, {
        waitUntil: 'domcontentloaded',
        timeout: 10_000,
      });
      if ((await blockedAgain.title()) === 'ClearBrowse integration server') {
        throw new Error(`${target.name}: current-site block did not prevent future navigation`);
      }
    } catch (error) {
      if (error instanceof Error && error.message.includes('current-site block')) throw error;
    } finally {
      await blockedAgain.close();
    }
  } finally {
    await context.close();
    await rm(profile, { recursive: true, force: true });
  }
}

const server = createServer((request, response) => {
  response.writeHead(200, { 'content-type': 'text/html' });
  if (request.url === '/popup') {
    response.end(`<!doctype html>
      <title>ClearBrowse popup integration</title>
      <style>
        html.sp-message-open, body { overflow: hidden; }
        body { position: fixed; width: 100%; }
        #consent-dialog {
          position: fixed;
          inset: 0;
          z-index: 1000;
          background: white;
        }
      </style>
      <h1>ClearBrowse recipe</h1>
      <div id="consent-dialog" role="dialog" aria-modal="true">
        <p>Reject and pay</p>
      </div>
      <script>document.documentElement.classList.add('sp-message-open');</script>`);
    return;
  }
  response.end(`<!doctype html>
    <title>ClearBrowse integration server</title>
    <h1>ClearBrowse</h1>
    <a id="same-site" href="/same-site">Same site</a>
    <a id="third-party" href="http://${request.headers.host?.replace('blocked.test', 'outbound.test')}/">
      Third-party site
    </a>`);
});

await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
const address = server.address();
if (!address || (typeof address === 'object' && typeof address.port !== 'number')) {
  throw new Error('Integration server did not expose a TCP port');
}

try {
  for (const target of browserTargets) {
    await runTarget(target, address.port);
    console.log(`PASS ${target.name}`);
  }
  console.log('Chrome/Edge/Firefox: not automated (use the documented manual matrix)');
} finally {
  await new Promise((resolveClose, reject) => {
    server.close((error) => (error ? reject(error) : resolveClose()));
  });
}
