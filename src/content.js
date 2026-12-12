// 新聞頁面：擷取 → 本地分析 → 顯示標籤 → 背景查 Cofacts／AI。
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
      chrome.storage.local.get({ llmApiKeys: {} })
    ]);
    settings = { ...sync, llmMissing: R.llmMissing(sync, local.llmApiKeys) };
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

  // 直接在新聞標題前加上彩色標籤：黑名單＋各來源判定的陣營（藍／綠／白／紅，去重）。
  function setHeadlineTags(badges) {
    const h1 = X.headline();
    if (!h1) return;
    const signature = badges.map((b) => b.text).join(",");
    const existing = h1.querySelector(`[${X.TAG_ATTR}]`);
    if (existing && existing.dataset.signature === signature) return;
    if (existing) existing.remove();
    if (!badges.length) return;
    const wrap = document.createElement("span");
    wrap.setAttribute(X.TAG_ATTR, "headline");
    wrap.dataset.signature = signature;
    for (const badge of badges) {
      const pill = document.createElement("span");
      pill.textContent = badge.text;
      Object.assign(pill.style, {
        display: "inline-block",
        background: badge.color,
        color: "#fff",
        borderRadius: "0.4em",
        padding: "0.05em 0.4em",
        marginRight: "0.3em",
        fontSize: "0.7em",
        lineHeight: "1.4",
        verticalAlign: "middle"
      });
      wrap.append(pill);
    }
    h1.prepend(wrap);
  }

  function headlineBadges() {
    const badges = [];
    if (state.result.blacklist.hit) badges.push({ text: "黑名單", color: LEVEL_COLORS.danger });
    const camps = [...new Set(state.tags.filter((tag) => tag.camp).map((tag) => tag.camp))];
    for (const camp of camps) badges.push({ text: R.CAMPS[camp].short, color: CAMP_COLORS[camp] });
    return badges;
  }

  function correctedText() {
    const llm = state && state.remote.llm;
    return (llm && llm.data && llm.data.corrected_title) || "";
  }

  // AI 給出更正標題時，把原標題劃上刪除線，並在標題下方加上更正標題。
  // 標籤是 inline-block，不會被刪除線波及；更正標題放在 h1 外，才不會一起被劃掉。
  function setCorrectedTitle(h1, text) {
    const existing = document.querySelector(`[${X.TAG_ATTR}="corrected"]`);
    if (!text) {
      if (existing) existing.remove();
      if (h1 && h1.dataset.newsIntentStruck) {
        h1.style.textDecoration = "";
        delete h1.dataset.newsIntentStruck;
      }
      return;
    }
    h1.style.textDecoration = "line-through";
    h1.dataset.newsIntentStruck = "1";
    if (existing && existing.isConnected && existing.previousElementSibling === h1 && existing.dataset.text === text) return;
    if (existing) existing.remove();
    const el = document.createElement("div");
    el.setAttribute(X.TAG_ATTR, "corrected");
    el.dataset.text = text;
    Object.assign(el.style, { font: "inherit", fontSize: "1.25em", fontWeight: "700", lineHeight: "1.4", margin: "0.3em 0 0.6em" });
    const label = document.createElement("span");
    label.textContent = "AI 更正標題";
    Object.assign(label.style, {
      display: "inline-block",
      background: LEVEL_COLORS.warn,
      color: "#fff",
      borderRadius: "0.4em",
      padding: "0.05em 0.4em",
      marginRight: "0.4em",
      fontSize: "0.6em",
      verticalAlign: "middle"
    });
    el.append(label, text);
    h1.after(el);
  }

  function clearRender() {
    if (host) host.remove();
    host = null;
    setTitlePrefix(false);
    setHeadlineTags([]);
    setCorrectedTitle(X.headline(), "");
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
    const intentText = llm && (llm.pending ? "AI 判讀中…" : llm.error ? `AI 判讀失敗：${llm.error}` : `AI：${llm.data.intent}`);
    if (intentText) {
      box.append(Object.assign(document.createElement("div"), { className: "intent muted", textContent: intentText }));
    }
    shadow.append(style, box);
    setHeadlineTags(headlineBadges());
    setCorrectedTitle(h1, correctedText());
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
    const response = await send({ type: "LLM_JUDGE", article: state.article });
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
      const lostCorrected = correctedText() && !document.querySelector(`[${X.TAG_ATTR}="corrected"]`);
      if (!host || !host.isConnected || lostCorrected) render();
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
    const baited = settings.llmOnClickbait && state.result.clickbait.score >= A.CLICKBAIT_DANGER;
    if ((settings.llmAuto || baited) && !settings.llmMissing) runLlm();
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(scan, 600);
  }

  const observer = new MutationObserver(schedule);
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "sync" && !(area === "local" && changes.llmApiKeys)) return;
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
