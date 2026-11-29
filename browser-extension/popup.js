import { DEFAULT_SERVER_URL } from './api-client.js';

const statusBadge = document.getElementById('statusBadge');
const metaOut = document.getElementById('metaOut');
const covOut = document.getElementById('covOut');
const copilotOut = document.getElementById('copilotOut');

async function refreshHealth() {
  const cfg = await chrome.storage.local.get({ serverUrl: DEFAULT_SERVER_URL, orgId: '' });
  const res = await chrome.runtime.sendMessage({ type: 'CHECK_HEALTH' });
  if (res?.ok) {
    statusBadge.textContent = `Online v${res.data.version || '1.0'}`;
    statusBadge.className = 'badge ok';
    metaOut.textContent = `Server: ${cfg.serverUrl}\nOrg: ${cfg.orgId || '(none set)'}`;
  } else {
    statusBadge.textContent = 'Offline';
    statusBadge.className = 'badge err';
    metaOut.textContent = `Server: ${cfg.serverUrl}\nError: ${res?.error || 'Unreachable (run nexus serve)'}`;
  }
}

document.getElementById('openDashboardBtn').addEventListener('click', async () => {
  const cfg = await chrome.storage.local.get({ serverUrl: DEFAULT_SERVER_URL });
  chrome.tabs?.create({ url: cfg.serverUrl });
});

document.getElementById('openOptionsBtn').addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

document.getElementById('checkCovBtn').addEventListener('click', async () => {
  const from = Number(document.getElementById('fromMajor').value);
  const to = Number(document.getElementById('toMajor').value);
  covOut.textContent = 'Loading...';
  const res = await chrome.runtime.sendMessage({ type: 'GET_COVERAGE', payload: { from, to } });
  if (!res?.ok) {
    covOut.textContent = `Error: ${res?.error}`;
    return;
  }
  const d = res.data;
  covOut.textContent = `Supported: ${d.versionTransition?.supported ? 'YES' : 'NO'}\nAutomated recipes: ${d.automatedRecipes?.length ?? 0}\nManual/partial eco: ${d.manualOrPartialEcosystem?.length ?? 0}`;
});

document.getElementById('askBtn').addEventListener('click', async () => {
  const q = document.getElementById('copilotQ').value.trim();
  if (!q) return;
  copilotOut.textContent = 'Thinking...';
  const res = await chrome.runtime.sendMessage({ type: 'ASK_COPILOT', question: q });
  copilotOut.textContent = res?.ok ? String(res.data?.answer || '') : `Error: ${res?.error}`;
});

refreshHealth();
