importScripts("lib/rules.js");

const R = globalThis.NewsIntentRules;

const ICONS = {
  green: { 16: "icons/icon16-green.png", 48: "icons/icon48-green.png", 128: "icons/icon128-green.png" },
  red: { 16: "icons/icon16-red.png", 48: "icons/icon48-red.png", 128: "icons/icon128-red.png" },
  gray: { 16: "icons/icon16-gray.png", 48: "icons/icon48-gray.png", 128: "icons/icon128-gray.png" }
};
const STATUS_ICON = { danger: "red", warn: "green", ok: "green", none: "gray" };
const BADGE_COLOR = { danger: "#c62828", warn: "#e65100" };

const COFACTS_URL = "https://api.cofacts.tw/graphql";
const COFACTS_QUERY = `query($like: String) {
  ListArticles(
    filter: { moreLikeThis: { like: $like, minimumShouldMatch: "60%" } }
    orderBy: [{ _score: DESC }]
    first: 3
  ) {
    edges { score node { id text articleReplies(status: NORMAL) { reply { type } } } }
  }
}`;

const CLAUDE_URL = "https://api.anthropic.com/v1/messages";
const CLAUDE_TOOL = {
  name: "report_news_intent",
  description: "回報這篇新聞的意圖判讀結果",
  input_schema: {
    type: "object",
    properties: {
      camp: {
        type: "string",
        enum: ["blue", "green", "white", "red", "neutral", "unclear"],
        description: "blue=國民黨立場, green=民進黨立場, white=民眾黨立場, red=中共官方立場, neutral=無明顯立場, unclear=資訊不足"
      },
      camp_reason: { type: "string" },
      clickbait: { type: "integer", minimum: 0, maximum: 100, description: "標題釣魚程度" },
      clickbait_reason: { type: "string" },
      misinformation_risk: { type: "integer", minimum: 0, maximum: 100, description: "假訊息／不實風險" },
      misinformation_reason: { type: "string" },
      intent: { type: "string", description: "一句話：這篇報導想讓讀者相信或感受什麼" },
      techniques: { type: "array", items: { type: "string" }, description: "使用的操作手法，例如情緒煽動、匿名消息、斷章取義、標題與內文不符" },
      keywords: { type: "array", items: { type: "string" }, maxItems: 10, description: "最能代表新聞核心主題的關鍵字，最多 10 個，不含 # 符號" }
    },
    required: [
      "camp", "camp_reason", "clickbait", "clickbait_reason",
      "misinformation_risk", "misinformation_reason", "intent", "techniques", "keywords"
    ]
  }
};
const CLAUDE_SYSTEM = [
  "你是台灣新聞媒體識讀分析員。根據使用者提供的新聞（網址、媒體、作者、標題、內文）判斷：",
  "1. 政治立場框架：依用字、消息來源選擇、對各方的描述方式判斷，而不是依報導主題或媒體名稱先入為主；",
  "2. 標題釣魚程度：標題是否誇大、隱藏關鍵資訊、與內文不符；",
  "3. 假訊息風險：是否缺乏可查證來源、依賴匿名消息、有明顯事實錯誤、斷章取義或陰謀論；",
  "4. 這篇報導的意圖；",
  "5. 最能代表新聞核心主題的關鍵字（簡潔有力，最多 10 個）。",
  "只依據文本證據，理由請用繁體中文簡潔說明，並呼叫 report_news_intent 工具回報。"
].join("\n");

async function cached(key, compute) {
  const hit = await chrome.storage.session.get(key);
  if (hit[key]) return hit[key];
  const value = await compute();
  await chrome.storage.session.set({ [key]: value });
  return value;
}

function setStatus({ status, count }, sender) {
  const tabId = sender.tab && sender.tab.id;
  if (!tabId) return;
  chrome.action.setIcon({ tabId, path: ICONS[STATUS_ICON[status] || "gray"] });
  chrome.action.setBadgeText({ tabId, text: count > 0 ? String(count) : "" });
  if (BADGE_COLOR[status]) chrome.action.setBadgeBackgroundColor({ tabId, color: BADGE_COLOR[status] });
}

async function cofactsLookup({ title, text }) {
  const like = `${title}\n${String(text || "").slice(0, 300)}`;
  return cached(`cofacts:${title}`, async () => {
    const res = await fetch(COFACTS_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query: COFACTS_QUERY, variables: { like } })
    });
    if (!res.ok) throw new Error(`Cofacts HTTP ${res.status}`);
    const json = await res.json();
    if (json.errors) throw new Error(json.errors[0].message);
    const matches = json.data.ListArticles.edges.map(({ score, node }) => {
      const types = node.articleReplies.map((ar) => ar.reply && ar.reply.type);
      return {
        id: node.id,
        url: `https://cofacts.tw/article/${node.id}`,
        text: node.text.slice(0, 120),
        score,
        rumor: types.filter((t) => t === "RUMOR").length,
        notRumor: types.filter((t) => t === "NOT_RUMOR").length,
        opinionated: types.filter((t) => t === "OPINIONATED").length
      };
    });
    return { matches };
  });
}

async function callClaude(apiKey, body) {
  const res = await fetch(CLAUDE_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true"
    },
    body: JSON.stringify(body)
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error((json && json.error && json.error.message) || `Claude HTTP ${res.status}`);
  return json;
}

function describeArticle(article) {
  return [
    `網址：${article.url}`,
    `媒體／來源：${article.source || "未知"}`,
    `作者：${article.authors.join("、") || "未標示"}`,
    `標題：${article.title}`,
    "內文：",
    article.text || "（未擷取到內文）"
  ].join("\n");
}

async function claudeConfig() {
  const [{ claudeApiKey }, { llmModel }] = await Promise.all([
    chrome.storage.local.get({ claudeApiKey: "" }),
    chrome.storage.sync.get({ llmModel: R.DEFAULT_SETTINGS.llmModel })
  ]);
  if (!claudeApiKey) throw new Error("尚未設定 Claude API Key");
  return { apiKey: claudeApiKey, model: llmModel };
}

async function claudeJudge({ article }) {
  const { apiKey, model } = await claudeConfig();
  return cached(`claude:${model}:${article.url}:${article.title}`, async () => {
    const json = await callClaude(apiKey, {
      model,
      max_tokens: 1024,
      system: CLAUDE_SYSTEM,
      tools: [CLAUDE_TOOL],
      tool_choice: { type: "tool", name: CLAUDE_TOOL.name },
      messages: [{ role: "user", content: describeArticle(article) }]
    });
    const block = json.content.find((c) => c.type === "tool_use");
    if (!block) throw new Error("Claude 未回傳結構化結果");
    return { data: block.input };
  });
}

async function claudeTest() {
  const { apiKey, model } = await claudeConfig();
  const json = await callClaude(apiKey, {
    model,
    max_tokens: 16,
    messages: [{ role: "user", content: "回覆 OK" }]
  });
  return { ok: true, model: json.model };
}

const HANDLERS = {
  STATUS: setStatus,
  COFACTS: cofactsLookup,
  CLAUDE_JUDGE: claudeJudge,
  CLAUDE_TEST: claudeTest
};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const handler = HANDLERS[message && message.type];
  if (!handler) return;
  Promise.resolve()
    .then(() => handler(message, sender))
    .then(
      (value) => sendResponse(value),
      (error) => sendResponse({ error: String((error && error.message) || error) })
    );
  return true;
});
