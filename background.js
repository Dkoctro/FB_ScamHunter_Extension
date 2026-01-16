const REQUEST_TIMEOUT_MS = 15000;

const postJson = (url, body) =>
  Promise.race([
    fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      credentials: 'omit'
    }).then((res) => (res.ok ? res.json() : { error: 'Server error.' })),
    new Promise((resolve) =>
      setTimeout(() => resolve({ error: 'Request timed out.' }), REQUEST_TIMEOUT_MS)
    )
  ]);

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || message.type !== 'analyzeAd') return;
  const { url, payload } = message;
  if (!url || !payload) {
    sendResponse({ error: 'Missing request data.' });
    return;
  }
  postJson(url, payload)
    .then((result) => sendResponse({ result }))
    .catch(() => sendResponse({ error: 'Network error.' }));
  return true;
});
