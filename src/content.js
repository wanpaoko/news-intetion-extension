// 新聞頁面：擷取 → 本地分析 → 顯示標籤 → 背景查 Cofacts／Claude。
(() => {
  const R = globalThis.NewsIntentRules;
  const A = globalThis.NewsIntentAnalyzer;
  const X = globalThis.NewsIntentExtract;
  const TITLE_PREFIX = "【黑名單】";
  const CAMP_COLORS = { blue: "#1f5fbf", green: "#1e8a4c", white: "#5f6b76", red: "#b71c1c" };
  const LEVEL_COLORS = { danger: "#c62828", warn: "#e65100", info: "#37474f" };
  const TOAST_MS = 3000;

  let settings = null;
  let lastKey = "";
  let state = null;
  let host = null;
  let timer = 0;
  let toastHost = null;
  let toastedKey = "";

  const alive = () => Boolean(chrome.runtime && chrome.runtime.id);
  const send = (message) => chrome.runtime.sendMessage(message).catch(() => null);

  async function loadSettings() {
    const [sync, local] = await Promise.all([
      chrome.storage.sync.get(R.DEFAULT_SETTINGS),
      chrome.storage.local.get({ claudeApiKey: "" })
    ]);
    settings = { ...sync, hasKey: Boolean(local.claudeApiKey) };
  }

  function snapshot() {
    return state && { article: state.article, result: state.result, remote: state.remote, tags: state.tags };
  }

  function setTitlePrefix(on) {
    const title = document.title;
    const has = title.startsWith(TITLE_PREFIX);
    if (on && !has) document.title = TITLE_PREFIX + title;
    if (!on && has) document.title = title.slice(TITLE_PREFIX.length);
  }

  function setHeadlineTag(on) {
    const h1 = X.headline();
    if (!h1) return;
    const existing = h1.querySelector(`[${X.TAG_ATTR}]`);
    if (on && !existing) {
      const span = document.createElement("span");
      span.setAttribute(X.TAG_ATTR, "blacklist");
      span.textContent = TITLE_PREFIX;
      span.style.color = LEVEL_COLORS.danger;
      h1.prepend(span);
    }
    if (!on && existing) existing.remove();
  }

  function clearRender() {
    if (host) host.remove();
    host = null;
    setTitlePrefix(false);
    setHeadlineTag(false);
  }

  function chip(tag) {
    const el = document.createElement("span");
    el.className = "chip";
    el.textContent = tag.label;
    el.style.background = tag.camp ? CAMP_COLORS[tag.camp] : LEVEL_COLORS[tag.level];
    return el;
  }

  function render() {
    const h1 = X.headline();
    if (!state || !h1) return;
    if (!host || !host.isConnected) {
      host = document.createElement("div");
      host.setAttribute(X.TAG_ATTR, "banner");
      host.attachShadow({ mode: "open" });
      h1.parentNode.insertBefore(host, h1);
    }
    const shadow = host.shadowRoot;
    shadow.replaceChildren();
    const style = document.createElement("style");
    style.textContent = `
      .box { font: 13px/1.5 -apple-system, "PingFang TC", "Noto Sans TC", sans-serif; margin: 8px 0;
             padding: 8px 10px; border-radius: 8px; background: #f7f7f5; border: 1px solid #ddd; color: #222; }
      .chip { display: inline-block; color: #fff; border-radius: 999px; padding: 1px 9px; margin: 2px 4px 2px 0; font-size: 12px; }
      .muted { color: #666; font-size: 12px; }
      .intent { margin-top: 4px; }`;
    const box = document.createElement("div");
    box.className = "box";
    const head = document.createElement("div");
    const label = document.createElement("span");
    label.className = "muted";
    label.textContent = "新聞意圖：";
    head.append(label);
    if (state.tags.length) state.tags.forEach((tag) => head.append(chip(tag)));
    else head.append(Object.assign(document.createElement("span"), { className: "muted", textContent: "未偵測到明顯問題" }));
    box.append(head);
    const llm = state.remote.llm;
    const intentText = llm && (llm.pending ? "Claude 判讀中…" : llm.error ? `Claude 判讀失敗：${llm.error}` : `Claude：${llm.data.intent}`);
    if (intentText) {
      box.append(Object.assign(document.createElement("div"), { className: "intent muted", textContent: intentText }));
    }
    shadow.append(style, box);
    setHeadlineTag(state.result.blacklist.hit);
    setTitlePrefix(state.result.blacklist.hit);
  }

  function publish() {
    state.tags = A.buildTags(state.result, state.remote);
    render();
    const status = A.overallStatus(state.tags);
    const count = state.tags.filter((tag) => tag.level !== "info").length;
    send({ type: "STATUS", status, count });
  }

  // 判讀完成時在右上角跳出主要標籤，3 秒後淡出；點一下可提早關閉。
  function showToast(tags) {
    if (toastHost) toastHost.remove();
    const hostEl = document.createElement("div");
    hostEl.setAttribute(X.TAG_ATTR, "toast");
    const shadow = hostEl.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = `
      .toast { position: fixed; top: 16px; right: 16px; z-index: 2147483647; max-width: 360px;
               font: 13px/1.5 -apple-system, "PingFang TC", "Noto Sans TC", sans-serif; color: #222;
               background: #fff; border: 1px solid #ddd; border-radius: 12px; padding: 10px 12px;
               box-shadow: 0 6px 24px rgba(0, 0, 0, 0.18); cursor: pointer;
               transition: opacity 0.3s ease, transform 0.3s ease; }
      .toast.hide { opacity: 0; transform: translateY(-8px); }
      .title { color: #666; font-size: 12px; margin-bottom: 4px; }
      .chip { display: inline-block; color: #fff; border-radius: 999px; padding: 1px 9px; margin: 2px 4px 2px 0; font-size: 12px; }`;
    const box = document.createElement("div");
    box.className = "toast";
    box.append(Object.assign(document.createElement("div"), { className: "title", textContent: "新聞意圖判讀" }));
    tags.forEach((tag) => box.append(chip(tag)));
    shadow.append(style, box);
    document.documentElement.append(hostEl);
    toastHost = hostEl;
    const dismiss = () => {
      box.classList.add("hide");
      setTimeout(() => hostEl.remove(), 300);
    };
    const hideTimer = setTimeout(dismiss, TOAST_MS);
    box.addEventListener("click", () => {
      clearTimeout(hideTimer);
      dismiss();
    });
  }

  async function runLlm() {
    if (!state) return;
    const key = lastKey;
    state.remote.llm = { pending: true };
    publish();
    const response = await send({ type: "CLAUDE_JUDGE", article: state.article });
    if (key !== lastKey) return;
    state.remote.llm = response && response.data ? { data: response.data } : { error: (response && response.error) || "無回應" };
    publish();
  }

  async function runCofacts() {
    const key = lastKey;
    const response = await send({ type: "COFACTS", title: state.article.title, text: state.article.text });
    if (key !== lastKey || !response || response.error) return;
    state.remote.cofacts = response;
    publish();
  }

  async function scan() {
    if (!alive()) {
      observer.disconnect();
      return;
    }
    if (!settings) await loadSettings();
    const article = X.extractArticle();
    if (!article.isArticle) {
      if (lastKey !== "none") {
        lastKey = "none";
        state = null;
        clearRender();
        send({ type: "STATUS", status: "none", count: 0 });
      }
      return;
    }
    const key = [article.url, article.title, article.authors.join(","), article.source].join("|");
    if (key === lastKey) {
      if (!host || !host.isConnected) render();
      return;
    }
    lastKey = key;
    state = { article, result: A.analyze(article, settings), remote: {}, tags: [] };
    publish();
    const articleKey = `${article.url}|${article.title}`;
    if (articleKey !== toastedKey && state.tags.length) {
      toastedKey = articleKey;
      showToast(state.tags);
    }
    if (settings.cofactsEnabled) runCofacts();
    if (settings.llmAuto && settings.hasKey) runLlm();
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(scan, 600);
  }

  const observer = new MutationObserver(schedule);
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "sync" && !(area === "local" && changes.claudeApiKey)) return;
    settings = null;
    lastKey = "";
    schedule();
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.type === "GET_STATE") {
      sendResponse(snapshot());
      return;
    }
    if (message.type === "RUN_LLM") {
      runLlm().then(() => sendResponse(snapshot()));
      return true;
    }
  });

  scan();
})();
