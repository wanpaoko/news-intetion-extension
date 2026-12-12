const R = globalThis.NewsIntentRules;
const A = globalThis.NewsIntentAnalyzer;
const F = globalThis.NewsIntentFeedback;

const CAMP_COLORS = { blue: "#1f5fbf", green: "#1e8a4c", white: "#5f6b76", red: "#b71c1c" };
const LEVEL_COLORS = { danger: "#c62828", warn: "#e65100", info: "#37474f" };
const CAMP_NAMES = { ...Object.fromEntries(Object.entries(R.CAMPS).map(([k, v]) => [k, v.label])), neutral: "中立", unclear: "資訊不足" };

const $ = (id) => document.getElementById(id);
let tabId = null;
let current = null;
let feedbackEnabled = false;

function el(tag, props = {}, children = []) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function list(items) {
  return el("ul", {}, items.map((item) => el("li", { textContent: item })));
}

function line(label, value) {
  return el("div", {}, [el("strong", { textContent: `${label}：` }), value]);
}

function guessName(authors) {
  const byline = authors.find((a) => /記者|撰文|編譯|文\s*[／/∕]/.test(a)) || authors[0];
  const cleaned = String(byline || "").replace(/(責任編輯|記者|撰文|編譯|編輯|文)\s*[／/∕]?/g, "").split(/[／/╱∕]/)[0];
  const match = cleaned.match(/[\u4e00-\u9fff]{2,4}/);
  return match ? match[0] : cleaned.trim();
}

function renderTags(tags) {
  $("tags").replaceChildren(
    ...tags.map((tag) =>
      el("span", {
        className: "chip",
        textContent: tag.label,
        style: `background:${tag.camp ? CAMP_COLORS[tag.camp] : LEVEL_COLORS[tag.level]}`
      })
    )
  );
  if (!tags.length) $("tags").append(el("span", { className: "muted", textContent: "未偵測到明顯問題" }));
}

function renderDetails({ result }) {
  const { clickbait, credibility, framing, outlet } = result;
  const nodes = [
    line("媒體立場", outlet ? `${CAMP_NAMES[outlet.camp]}（規則：${outlet.key}）` : "未在媒體清單中"),
    line("標題釣魚分數", `${clickbait.score}/100`)
  ];
  if (clickbait.hits.length) nodes.push(list(clickbait.hits));
  nodes.push(line("不實風險分數", `${credibility.score}/100`));
  if (credibility.hits.length) nodes.push(list(credibility.hits));
  const framed = Object.entries(framing.hits).filter(([, terms]) => terms.length);
  nodes.push(line("內容框架用語", framed.length ? "" : "無"));
  if (framed.length) nodes.push(list(framed.map(([camp, terms]) => `${CAMP_NAMES[camp]}：${terms.join("、")}`)));
  $("details").replaceChildren(...nodes);
}

function renderCofacts({ remote }) {
  const matches = (remote.cofacts && remote.cofacts.matches) || [];
  if (!matches.length) {
    $("cofacts").replaceChildren();
    return;
  }
  $("cofacts").replaceChildren(
    line("Cofacts 相似回報", ""),
    el(
      "ul",
      {},
      matches.map((m) =>
        el("li", {}, [
          el("a", { href: m.url, target: "_blank", rel: "noopener", textContent: m.text }),
          el("span", { className: "muted", textContent: `（謠言 ${m.rumor}／非謠言 ${m.notRumor}／個人意見 ${m.opinionated}）` })
        ])
      )
    )
  );
}

function renderLlm({ remote }, missing) {
  const llm = remote.llm;
  $("llm-btn").disabled = Boolean(missing) || Boolean(llm && llm.pending);
  $("llm-hint").textContent = missing ? `${missing}，請到設定頁設定` : "";
  if (!llm) {
    $("llm").replaceChildren();
    return;
  }
  if (llm.pending) {
    $("llm").replaceChildren(el("div", { className: "muted", textContent: "判讀中…" }));
    return;
  }
  if (llm.error) {
    $("llm").replaceChildren(el("div", { className: "error", textContent: llm.error }));
    return;
  }
  const d = llm.data;
  $("llm").replaceChildren(
    line("意圖", d.intent),
    line("立場", `${CAMP_NAMES[d.camp] || d.camp}：${d.camp_reason}`),
    line("標題釣魚", `${d.clickbait}/100：${d.clickbait_reason}`),
    ...(d.corrected_title ? [line("更正標題", d.corrected_title)] : []),
    line("不實風險", `${d.misinformation_risk}/100：${d.misinformation_reason}`),
    line("手法", d.techniques.join("、") || "無"),
    line("關鍵字", (d.keywords || []).map((k) => `#${k}`).join(" ") || "無")
  );
}

async function renderCommunity(url) {
  try {
    const s = await F.summary(url);
    if (!s.total) {
      $("community").textContent = "尚無其他使用者回饋";
      return;
    }
    const camps = Object.entries(s.camp)
      .filter(([, n]) => n)
      .map(([camp, n]) => `${CAMP_NAMES[camp]} ${n}`)
      .join("、");
    $("community").textContent =
      `共 ${s.total} 筆回饋｜立場：${camps || "—"}｜釣魚 ${s.clickbait.yes}/${s.clickbait.yes + s.clickbait.no}` +
      `｜不實 ${s.misinformation.yes}/${s.misinformation.yes + s.misinformation.no}｜建議黑名單 ${s.blacklistAuthor}`;
  } catch (error) {
    $("community").textContent = `回饋伺服器未連線（${error.message}）`;
  }
}

async function render(snapshot) {
  current = snapshot;
  if (!snapshot) {
    $("empty").hidden = false;
    $("main").hidden = true;
    return;
  }
  const [sync, { llmApiKeys }] = await Promise.all([
    chrome.storage.sync.get(R.DEFAULT_SETTINGS),
    chrome.storage.local.get({ llmApiKeys: {} })
  ]);
  const { article } = snapshot;
  $("empty").hidden = true;
  $("main").hidden = false;
  $("article-title").textContent = article.title;
  $("article-meta").textContent = [article.source, article.authors.join("、")].filter(Boolean).join("｜") || "未擷取到來源與作者";
  $("factcheck-link").href =
    "https://www.google.com/search?q=" +
    encodeURIComponent(`${article.title} site:tfc-taiwan.org.tw OR site:mygopen.com OR site:cofacts.tw`);
  renderTags(snapshot.tags);
  renderDetails(snapshot);
  renderCofacts(snapshot);
  renderLlm(snapshot, R.llmMissing(sync, llmApiKeys));
  feedbackEnabled = Boolean(sync.feedbackApiUrl);
  $("feedback").hidden = !feedbackEnabled;
  const name = guessName(article.authors);
  const nameInput = $("feedback-form").elements.blacklistName;
  if (!nameInput.value) nameInput.value = name;
  await renderQuickBlacklist(name);
}

async function blacklistNames() {
  const { blacklist } = await chrome.storage.sync.get({ blacklist: R.DEFAULT_SETTINGS.blacklist });
  return A.parseList(blacklist);
}

async function renderQuickBlacklist(name) {
  const button = $("quick-blacklist-btn");
  $("quick-blacklist").hidden = !name;
  if (!name) return;
  const listed = (await blacklistNames()).includes(name);
  button.dataset.name = name;
  button.disabled = listed;
  button.textContent = listed ? `「${name}」已在黑名單` : `把「${name}」加入黑名單`;
}

async function quickBlacklist() {
  const name = $("quick-blacklist-btn").dataset.name;
  const status = $("quick-blacklist-status");
  try {
    await addToBlacklist(name);
    status.className = "ok";
    status.textContent = "已加入，頁面標題會更新";
    await renderQuickBlacklist(name);
  } catch (error) {
    status.className = "error";
    status.textContent = `加入失敗：${error.message}`;
  }
}

const toFlag = (value) => (value === "yes" ? true : value === "no" ? false : null);

async function addToBlacklist(name) {
  const names = await blacklistNames();
  if (names.includes(name)) return;
  await chrome.storage.sync.set({ blacklist: [...names, name].join(", ") });
}

async function submitFeedback(event) {
  event.preventDefault();
  if (!current) return;
  const form = event.target;
  const status = $("feedback-status");
  const blacklistName = form.elements.blacklistName.value.trim();
  const blacklistAuthor = form.elements.blacklistAuthor.checked && Boolean(blacklistName);
  const { article, result, tags, remote } = current;
  const button = form.querySelector("button[type='submit']");
  button.disabled = true;
  status.className = "muted";
  status.textContent = "送出中…";
  try {
    if (blacklistAuthor) {
      await addToBlacklist(blacklistName);
      renderQuickBlacklist($("quick-blacklist-btn").dataset.name);
    }
    await F.submit({
      url: article.url,
      title: article.title,
      source: article.source,
      authors: article.authors,
      predicted: {
        tags: tags.map((tag) => tag.label),
        outletCamp: result.outlet && result.outlet.camp,
        framingCamp: result.framing.camp,
        clickbait: result.clickbait.score,
        credibilityRisk: result.credibility.score,
        llm: (remote.llm && remote.llm.data) || null
      },
      verdict: {
        camp: form.elements.camp.value || null,
        clickbait: toFlag(form.elements.clickbait.value),
        misinformation: toFlag(form.elements.misinformation.value),
        blacklistAuthor
      },
      comment: form.elements.comment.value.trim()
    });
    status.className = "ok";
    status.textContent = blacklistAuthor ? `已送出，並將「${blacklistName}」加入黑名單` : "已送出，謝謝！";
    renderCommunity(article.url);
  } catch (error) {
    status.className = "error";
    status.textContent = `送出失敗：${error.message}`;
  } finally {
    button.disabled = false;
  }
}

async function init() {
  $("options-btn").addEventListener("click", () => chrome.runtime.openOptionsPage());
  $("quick-blacklist-btn").addEventListener("click", quickBlacklist);
  $("feedback-form").addEventListener("submit", submitFeedback);
  $("llm-btn").addEventListener("click", async () => {
    renderLlm({ remote: { llm: { pending: true } } }, "");
    render(await chrome.tabs.sendMessage(tabId, { type: "RUN_LLM" }).catch(() => current));
  });

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  tabId = tab && tab.id;
  const snapshot = tabId ? await chrome.tabs.sendMessage(tabId, { type: "GET_STATE" }).catch(() => null) : null;
  await render(snapshot);
  if (snapshot && feedbackEnabled) renderCommunity(snapshot.article.url);
}

init();
