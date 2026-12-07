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

function waitForWorker(context) {
  return new Promise((resolveWorker, reject) => {
    const existing = context.serviceWorkers()[0];
    if (existing) {
      resolveWorker(existing);
      return;
    }
    const timeout = setTimeout(
      () => reject(new Error('Extension service worker did not start')),
      10_000,
    );
    context.once('serviceworker', (worker) => {
      clearTimeout(timeout);
      resolveWorker(worker);
    });
  });
}

async function sendExtensionMessage(controlPage, message) {
  return controlPage.evaluate(async (value) => {
    return new Promise((resolveMessage) => {
      chrome.runtime.sendMessage(value, resolveMessage);
    });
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
      '--host-resolver-rules=MAP blocked.test 127.0.0.1',
    ],
  });

  try {
    const worker = await waitForWorker(context);
    const extensionId = new URL(worker.url()).hostname;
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

    const page = await context.newPage();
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
    if (!response?.ok || response.result?.state !== 'applied') {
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
    if (!response?.ok || response.status?.enabled !== true) {
      throw new Error(`${target.name}: status did not report enabled protection`);
    }

    await page.close();
  } finally {
    await context.close();
    await rm(profile, { recursive: true, force: true });
  }
}

const server = createServer((_request, response) => {
  response.writeHead(200, { 'content-type': 'text/html' });
  response.end('<!doctype html><title>ClearBrowse integration server</title><h1>ClearBrowse</h1>');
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
