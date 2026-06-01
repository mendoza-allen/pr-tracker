// Background service worker
// Periodically refreshes PR data and sends notifications for new PRs

chrome.alarms.create('refresh-prs', { periodInMinutes: 60 });

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === 'refresh-prs') {
    await refreshPRs();
  }
});

async function refreshPRs() {
  const { githubToken, githubUsername } = await chrome.storage.local.get([
    'githubToken',
    'githubUsername',
  ]);
  if (!githubToken || !githubUsername) return;

  try {
    const headers = {
      Authorization: `token ${githubToken}`,
      Accept: 'application/vnd.github.v3+json',
    };

    const [openRes, assignedRes, reviewRes] = await Promise.all([
      fetch(
        `https://api.github.com/search/issues?q=is:pr+is:open+author:${githubUsername}&per_page=20`,
        { headers }
      ),
      fetch(
        `https://api.github.com/search/issues?q=is:pr+is:open+assignee:${githubUsername}&per_page=20`,
        { headers }
      ),
      fetch(
        `https://api.github.com/search/issues?q=is:pr+is:open+review-requested:${githubUsername}&per_page=20`,
        { headers }
      ),
    ]);

    const [openData, assignedData, reviewData] = await Promise.all([
      openRes.json(),
      assignedRes.json(),
      reviewRes.json(),
    ]);

    const prevData = await chrome.storage.local.get('prData');
    const prevCount = prevData?.prData?.totalCount || 0;
    const newCount =
      (openData.total_count || 0) +
      (assignedData.total_count || 0) +
      (reviewData.total_count || 0);

    const prData = {
      open: openData.items || [],
      assigned: assignedData.items || [],
      reviewRequested: reviewData.items || [],
      totalCount: newCount,
      lastUpdated: Date.now(),
    };

    await chrome.storage.local.set({ prData });

    // Notify if new PRs appeared
    if (newCount > prevCount) {
      const diff = newCount - prevCount;
      chrome.notifications.create({
        type: 'basic',
        iconUrl: 'icons/icon48.png',
        title: 'PR Inbox',
        message: `${diff} new pull request${diff > 1 ? 's' : ''} need your attention.`,
      });
    }

    // Update badge
    const reviewCount = reviewData.items?.length || 0;
    if (reviewCount > 0) {
      chrome.action.setBadgeText({ text: String(reviewCount) });
      chrome.action.setBadgeBackgroundColor({ color: '#f97316' });
    } else {
      chrome.action.setBadgeText({ text: '' });
    }
  } catch (err) {
    console.error('PR refresh failed:', err);
  }
}

// Also refresh on install/startup
chrome.runtime.onInstalled.addListener(refreshPRs);
chrome.runtime.onStartup.addListener(refreshPRs);

// Listen for manual refresh requests from popup
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === 'REFRESH') {
    refreshPRs().then(() => sendResponse({ ok: true }));
    return true; // keep channel open for async
  }
});
