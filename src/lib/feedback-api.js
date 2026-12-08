// 回饋 API 用戶端：目前連本機 SQLite 伺服器，之後在設定頁改成正式伺服器網址即可。
(function (root) {
  const R = root.NewsIntentRules;

  async function baseUrl() {
    const { feedbackApiUrl } = await chrome.storage.sync.get({ feedbackApiUrl: R.DEFAULT_SETTINGS.feedbackApiUrl });
    return feedbackApiUrl.replace(/\/+$/, "");
  }

  async function clientId() {
    const { clientId: existing } = await chrome.storage.local.get("clientId");
    if (existing) return existing;
    const created = crypto.randomUUID();
    await chrome.storage.local.set({ clientId: created });
    return created;
  }

  async function request(path, init) {
    const res = await fetch(`${await baseUrl()}${path}`, init);
    const json = await res.json().catch(() => null);
    if (!res.ok) throw new Error((json && json.error) || `HTTP ${res.status}`);
    return json;
  }

  async function submit(payload) {
    return request("/api/feedback", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...payload, clientId: await clientId() })
    });
  }

  function summary(url) {
    return request(`/api/feedback/summary?url=${encodeURIComponent(url)}`);
  }

  root.NewsIntentFeedback = { submit, summary };
})(globalThis);
