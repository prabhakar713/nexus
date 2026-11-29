import { DEFAULT_SERVER_URL, validateServerUrl } from './api-client.js';

const serverUrlEl = document.getElementById('serverUrl');
const orgIdEl = document.getElementById('orgId');
const dirEl = document.getElementById('defaultProjectDir');
const tokenEl = document.getElementById('token');
const notifEl = document.getElementById('notificationsEnabled');
const statusEl = document.getElementById('saveStatus');

async function init() {
  const cfg = await chrome.storage.local.get({
    serverUrl: DEFAULT_SERVER_URL,
    orgId: '',
    defaultProjectDir: '.',
    notificationsEnabled: true,
  });
  serverUrlEl.value = cfg.serverUrl;
  orgIdEl.value = cfg.orgId;
  dirEl.value = cfg.defaultProjectDir;
  notifEl.checked = Boolean(cfg.notificationsEnabled);
  if (chrome.storage.session) {
    const sess = await chrome.storage.session.get({ token: '' });
    tokenEl.value = sess.token || '';
  }
}

document.getElementById('saveBtn').addEventListener('click', async () => {
  try {
    const validUrl = validateServerUrl(serverUrlEl.value);
    await chrome.storage.local.set({
      serverUrl: validUrl,
      orgId: orgIdEl.value.trim(),
      defaultProjectDir: dirEl.value.trim() || '.',
      notificationsEnabled: notifEl.checked,
    });
    if (chrome.storage.session) {
      await chrome.storage.session.set({ token: tokenEl.value.trim() });
    }
    const health = await chrome.runtime.sendMessage({ type: 'CHECK_HEALTH' });
    statusEl.textContent = health?.ok
      ? `Saved and connected to NEXUS v${health.data.version || '1.0'}.`
      : `Saved settings, but server check returned: ${health?.error || 'unreachable'}`;
  } catch (err) {
    statusEl.textContent = `Error: ${err instanceof Error ? err.message : String(err)}`;
  }
});

init();
