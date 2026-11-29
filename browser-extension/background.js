import { DEFAULT_SERVER_URL, NexusExtensionApiClient } from './api-client.js';

const CONTEXT_MENU_ID = 'nexus-ask-selection';

export async function loadExtensionConfig() {
  const localCfg = await chrome.storage.local.get({
    serverUrl: DEFAULT_SERVER_URL,
    orgId: '',
    notificationsEnabled: true,
    defaultProjectDir: '.',
  });
  let token = '';
  if (chrome.storage.session) {
    const sess = await chrome.storage.session.get({ token: '' });
    token = sess.token || '';
  }
  return { ...localCfg, token };
}

export async function createConfiguredClient() {
  const cfg = await loadExtensionConfig();
  return new NexusExtensionApiClient({
    serverUrl: cfg.serverUrl,
    token: cfg.token,
    orgId: cfg.orgId,
  });
}

const ALLOWED_ACTIONS = new Set([
  'CHECK_HEALTH',
  'GET_COVERAGE',
  'GET_PORTFOLIO_SUMMARY',
  'ASK_COPILOT',
  'CLEAR_CACHE',
]);

export async function handleRuntimeMessage(msg) {
  if (!msg || typeof msg !== 'object' || !ALLOWED_ACTIONS.has(msg.type)) {
    return { ok: false, error: 'Unsupported or invalid extension message.' };
  }
  try {
    const client = await createConfiguredClient();
    if (msg.type === 'CHECK_HEALTH') {
      return { ok: true, data: await client.checkHealth() };
    }
    if (msg.type === 'GET_COVERAGE') {
      return { ok: true, data: await client.getCoverage(msg.payload || {}) };
    }
    if (msg.type === 'GET_PORTFOLIO_SUMMARY') {
      return { ok: true, data: await client.getPortfolioSummary() };
    }
    if (msg.type === 'ASK_COPILOT') {
      const cfg = await loadExtensionConfig();
      const dir = typeof msg.dir === 'string' && msg.dir ? msg.dir : cfg.defaultProjectDir;
      return { ok: true, data: await client.askCopilot(dir, String(msg.question || '')) };
    }
    if (msg.type === 'CLEAR_CACHE') {
      client.clearCache();
      return { ok: true };
    }
    return { ok: false, error: 'Unhandled action.' };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onInstalled) {
  chrome.runtime.onInstalled.addListener(() => {
    chrome.contextMenus?.create({
      id: CONTEXT_MENU_ID,
      title: 'NEXUS: Lookup selected Node.js API / package',
      contexts: ['selection'],
    });
  });

  chrome.contextMenus?.onClicked.addListener(async (info) => {
    if (info.menuItemId !== CONTEXT_MENU_ID || !info.selectionText) return;
    const cfg = await loadExtensionConfig();
    const res = await handleRuntimeMessage({
      type: 'ASK_COPILOT',
      dir: cfg.defaultProjectDir,
      question: `How does Node.js 24 migration affect: ${info.selectionText.slice(0, 200)}`,
    });
    if (cfg.notificationsEnabled && chrome.notifications) {
      chrome.notifications.create({
        type: 'basic',
        iconUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        title: res.ok ? 'NEXUS Copilot Result' : 'NEXUS Lookup Failed',
        message: res.ok ? String(res.data?.answer || 'Check popup for details.').slice(0, 180) : String(res.error),
      });
    }
  });

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id) {
      sendResponse({ ok: false, error: 'Rejected untrusted sender.' });
      return false;
    }
    handleRuntimeMessage(msg).then(sendResponse);
    return true;
  });
}
