// ── State ──────────────────────────────────────────────────────────────────
let currentFilter = 'all';
let searchQuery = '';
let prData = null;
let collapsed = {
  open: false,
  assigned: false,
  review: false,
};

// ── DOM refs ───────────────────────────────────────────────────────────────
const settingsPanel = document.getElementById('settingsPanel');
const mainView      = document.getElementById('mainView');
const content       = document.getElementById('content');
const settingsBtn   = document.getElementById('settingsBtn');
const refreshBtn    = document.getElementById('refreshBtn');
const refreshIcon   = document.getElementById('refreshIcon');
const saveBtn       = document.getElementById('saveBtn');
const lastUpdated   = document.getElementById('lastUpdated');
const settingsError = document.getElementById('settingsError');
const searchInput   = document.getElementById('searchInput');

// ── Init ───────────────────────────────────────────────────────────────────
async function init() {
  const { githubToken, githubUsername, prData: stored } = await chrome.storage.local.get([
    'githubToken',
    'githubUsername',
    'prData',
  ]);

  if (!githubToken || !githubUsername) {
    showSettings();
    return;
  }

  mainView.classList.remove('hidden');
  mainView.style.display = 'flex';

  // Show cached data instantly while a fresh fetch runs in background
  if (stored) {
    prData = stored;
    render();
    updateLastUpdated(stored.lastUpdated);
  }

  // Always refresh when popup is opened
  await refresh();
}

// ── Settings ───────────────────────────────────────────────────────────────
function showSettings() {
  chrome.storage.local.get(['githubUsername', 'githubToken'], ({ githubUsername, githubToken }) => {
    if (githubUsername) document.getElementById('usernameInput').value = githubUsername;
    if (githubToken) document.getElementById('tokenInput').value = githubToken;
  });
  settingsPanel.classList.remove('hidden');
  mainView.classList.add('hidden');
  mainView.style.display = 'none';
}

function hideSettings() {
  settingsPanel.classList.add('hidden');
  mainView.classList.remove('hidden');
  mainView.style.display = 'flex';
}

settingsBtn.addEventListener('click', () => {
  const showing = !settingsPanel.classList.contains('hidden');
  if (showing) {
    hideSettings();
  } else {
    showSettings();
  }
});

saveBtn.addEventListener('click', async () => {
  const username = document.getElementById('usernameInput').value.trim();
  const token    = document.getElementById('tokenInput').value.trim();
  settingsError.classList.add('hidden');

  if (!username || !token) {
    showError('Both fields are required.');
    return;
  }

  saveBtn.textContent = 'Verifying…';
  saveBtn.disabled = true;

  try {
    const res = await fetch('https://api.github.com/user', {
      headers: { Authorization: `token ${token}` },
    });
    if (!res.ok) throw new Error('Invalid token');
    const user = await res.json();
    if (user.login.toLowerCase() !== username.toLowerCase()) {
      throw new Error(`Token belongs to "${user.login}", not "${username}"`);
    }
    await chrome.storage.local.set({ githubToken: token, githubUsername: username });
    saveBtn.textContent = '✓ Connected!';
    setTimeout(async () => {
      hideSettings();
      await refresh();
      saveBtn.textContent = 'Save & Connect';
      saveBtn.disabled = false;
    }, 800);
  } catch (err) {
    showError(err.message || 'Connection failed. Check your credentials.');
    saveBtn.textContent = 'Save & Connect';
    saveBtn.disabled = false;
  }
});

function showError(msg) {
  settingsError.textContent = msg;
  settingsError.classList.remove('hidden');
}

// ── Refresh ────────────────────────────────────────────────────────────────
async function refresh() {
  setRefreshing(true);
  content.innerHTML = `
    <div class="loading">
      <div class="spinner"></div>
      <span style="font-size:12px;color:var(--muted)">Fetching pull requests…</span>
    </div>`;

  try {
    await chrome.runtime.sendMessage({ type: 'REFRESH' });
    const { prData: fresh } = await chrome.storage.local.get('prData');
    if (fresh) {
      prData = fresh;
      render();
      updateLastUpdated(fresh.lastUpdated);
    }
  } catch (e) {
    content.innerHTML = `<div class="empty-state"><span>Failed to fetch PRs.<br/>Check your connection.</span></div>`;
  }

  setRefreshing(false);
}

refreshBtn.addEventListener('click', refresh);

function setRefreshing(on) {
  refreshIcon.classList.toggle('spin-anim', on);
}

function updateLastUpdated(ts) {
  if (!ts) return;
  const d = new Date(ts);
  lastUpdated.textContent = `Updated ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  lastUpdated.classList.remove('hidden');
}

// ── Filter tabs ────────────────────────────────────────────────────────────
document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    tab.classList.add('active');
    currentFilter = tab.dataset.filter;
    render();
  });
});

// ── Search ─────────────────────────────────────────────────────────────────
searchInput.addEventListener('input', () => {
  searchQuery = searchInput.value.toLowerCase();
  render();
});

// ── Helpers ────────────────────────────────────────────────────────────────
function getRepo(url) {
  // url like https://github.com/owner/repo/pull/123
  const m = url.match(/github\.com\/([^/]+\/[^/]+)\/pull/);
  return m ? m[1] : url;
}

function timeAgo(dateStr) {
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins  = Math.floor(diff / 60000);
  const hours = Math.floor(mins / 60);
  const days  = Math.floor(hours / 24);
  if (days > 0)  return `${days}d ago`;
  if (hours > 0) return `${hours}h ago`;
  if (mins > 0)  return `${mins}m ago`;
  return 'just now';
}

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

function filterPRs(items) {
  if (!items) return [];
  const cutoff = Date.now() - THIRTY_DAYS_MS;
  return items.filter(pr => {
    // Drop PRs older than 30 days
    if (new Date(pr.created_at).getTime() < cutoff) return false;
    if (!searchQuery) return true;
    return (
      pr.title.toLowerCase().includes(searchQuery) ||
      getRepo(pr.html_url).toLowerCase().includes(searchQuery) ||
      String(pr.number).includes(searchQuery)
    );
  });
}

function dedupe(arr) {
  const seen = new Set();
  return arr.filter(pr => {
    if (seen.has(pr.id)) return false;
    seen.add(pr.id);
    return true;
  });
}

// ── Render ─────────────────────────────────────────────────────────────────
function render() {
  if (!prData) return;

  const sections = {
    open:     { label: 'My Pull Requests', items: prData.open,            color: '#22c55e', dotClass: 'dot-open' },
    assigned: { label: 'Assigned to Me',   items: prData.assigned,        color: '#38bdf8', dotClass: 'dot-open' },
    review:   { label: 'Review Requested', items: prData.reviewRequested, color: '#f97316', dotClass: 'dot-review' },
  };

  // Which sections to show
  const toShow = currentFilter === 'all'
    ? ['open', 'assigned', 'review']
    : [currentFilter === 'review' ? 'review' : currentFilter];

  let totalVisible = 0;
  let html = '';

  for (const key of toShow) {
    const sec    = sections[key];
    const items  = filterPRs(sec.items);
    totalVisible += items.length;
    const isOpen = !collapsed[key];
    const hasItems = items.length > 0;

    html += `
      <div class="section" data-section="${key}">
        <div class="section-header" data-toggle="${key}">
          <span class="section-chevron ${isOpen ? 'open' : ''}">
            <svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <path d="M4 2l4 4-4 4"/>
            </svg>
          </span>
          <span class="folder-icon" style="color:${sec.color}">
            ${isOpen ? folderOpenSVG() : folderSVG()}
          </span>
          <span class="section-label">${sec.label}</span>
          <span class="section-count ${hasItems ? 'has-items' : ''}">${items.length}</span>
        </div>
        <div class="section-items ${isOpen ? 'open' : ''}">
          ${items.length === 0
            ? `<div style="padding:6px 14px 6px 32px; font-size:11px; color:var(--muted);">No pull requests here</div>`
            : items.map(pr => renderPR(pr, sec.dotClass)).join('')
          }
        </div>
      </div>`;
  }

  if (totalVisible === 0 && searchQuery) {
    html = `<div class="empty-state">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
        <circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/>
      </svg>
      <span>No results for "<strong>${searchQuery}</strong>"</span>
    </div>`;
  }

  content.innerHTML = html;

  // Attach toggle listeners
  content.querySelectorAll('[data-toggle]').forEach(el => {
    el.addEventListener('click', () => {
      const k = el.dataset.toggle;
      collapsed[k] = !collapsed[k];
      render();
    });
  });
}

function renderPR(pr, dotClass) {
  const repo    = getRepo(pr.html_url);
  const age     = timeAgo(pr.created_at);
  const isDraft = pr.draft;

  let labelHtml = '';
  if (isDraft) {
    labelHtml = `<span class="pr-label label-draft">Draft</span>`;
  }

  return `
    <a class="pr-item" href="${pr.html_url}" target="_blank" title="${escHtml(pr.title)}">
      <span class="pr-status-dot ${isDraft ? 'dot-draft' : dotClass}"></span>
      <span class="pr-content">
        <span class="pr-title">${escHtml(pr.title)}</span>
        <span class="pr-meta">
          <span class="pr-repo">${escHtml(repo)}</span>
          <span class="pr-dot-sep"></span>
          <span class="pr-number">#${pr.number}</span>
          <span class="pr-dot-sep"></span>
          <span class="pr-age">${age}</span>
          ${labelHtml}
        </span>
      </span>
    </a>`;
}

function escHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function folderSVG() {
  return `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
    <path d="M2 4a1 1 0 0 1 1-1h3.5l1.5 2H13a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V4z"/>
  </svg>`;
}

function folderOpenSVG() {
  return `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
    <path d="M2 4a1 1 0 0 1 1-1h3.5l1.5 2H13a1 1 0 0 1 1 1v1H2V4z"/>
    <path d="M2 8h12l-1.5 5H3.5L2 8z"/>
  </svg>`;
}

// ── Boot ───────────────────────────────────────────────────────────────────
init();
