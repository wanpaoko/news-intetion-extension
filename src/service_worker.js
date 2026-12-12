importScripts("lib/rules.js");

const R = globalThis.NewsIntentRules;

const ICONS = {
  green: { 16: "icons/icon16-green.png", 48: "icons/icon48-green.png", 128: "icons/icon128-green.png" },
  red: { 16: "icons/icon16-red.png", 48: "icons/icon48-red.png", 128: "icons/icon128-red.png" },
  orange: { 16: "icons/icon16-orange.png", 48: "icons/icon48-orange.png", 128: "icons/icon128-orange.png" },
  gray: { 16: "icons/icon16-gray.png", 48: "icons/icon48-gray.png", 128: "icons/icon128-gray.png" }
};
const STATUS_ICON = { danger: "red", warn: "orange", ok: "green", none: "gray" };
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

const LLM_TOOL = {
  name: "report_news_intent",
  description: "回報這篇新聞的意圖判讀結果",
  parameters: {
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
      keywords: { type: "array", items: { type: "string" }, maxItems: 10, description: "最能代表新聞核心主題的關鍵字，最多 10 個，不含 # 符號" },
      corrected_title: {
        type: "string",
        description: [
          "直接給答案的標題，60 字內。標題只要有賣關子、隱藏關鍵資訊（「4建議」「這件事」「1招」「原因曝光」「網友揭真相」等），就必須填寫，不受 clickbait 分數影響。",
          "必須把被隱藏的答案本身寫出來：清單要逐項列出具體內容，原因、身分、做法要寫出是什麼。",
          "禁止只換個說法而不給答案，例如「網友籲調整4項設定」「專家提出建議」都不合格；",
          "合格範例：「醫師曝3壞習慣最傷肝」→「醫師：熬夜、空腹喝酒、亂吃保健食品最傷肝」。",
          "答案必須出自內文，內文沒交代的不可自行補上。標題本身已直接交代事實、沒有隱藏資訊時才回傳空字串。"
        ].join("")
      }
    },
    required: [
      "camp", "camp_reason", "clickbait", "clickbait_reason",
      "misinformation_risk", "misinformation_reason", "intent", "techniques", "keywords", "corrected_title"
    ]
  }
};
const LLM_SYSTEM = [
  "你是台灣新聞媒體識讀分析員。根據使用者提供的新聞（網址、媒體、作者、標題、內文）判斷：",
  "1. 政治立場框架：依用字、消息來源選擇、對各方的描述方式判斷，而不是依報導主題或媒體名稱先入為主；",
  "2. 標題釣魚程度：標題是否誇大、隱藏關鍵資訊、與內文不符；",
  "3. 假訊息風險：是否缺乏可查證來源、依賴匿名消息、有明顯事實錯誤、斷章取義或陰謀論；",
  "4. 這篇報導的意圖；",
  "5. 最能代表新聞核心主題的關鍵字（簡潔有力，最多 10 個）；",
  "6. 標題若隱藏或吊胃口（清單項目、原因、身分、做法），寫出直接給答案的更正標題，讓讀者只看標題就知道答案，不必再讀內文；只寫內文有交代的事實。",
  "只依據文本證據，理由請用繁體中文簡潔說明，並呼叫 report_news_intent 工具回報。"
].join("\n");
// 改了 LLM_TOOL／LLM_SYSTEM 就遞增，讓舊提示詞的快取結果失效。
const LLM_PROMPT_VERSION = 2;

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

function apiError(json) {
  const error = json && json.error;
  return typeof error === "string" ? error : error && error.message;
}

async function postJson(url, headers, body) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body)
  });
  const json = await res.json().catch(() => null);
  if (res.ok) return json;
  // Ollama 預設拒絕 chrome-extension:// 來源，回 403 且沒有錯誤內容。
  if (res.status === 403 && /^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url)) {
    throw new Error("本機服務拒絕連線（HTTP 403）。Ollama 請設定 OLLAMA_ORIGINS=chrome-extension://* 後重新啟動");
  }
  throw new Error(apiError(json) || `HTTP ${res.status}`);
}

const anthropic = {
  request: (cfg, body) =>
    postJson("https://api.anthropic.com/v1/messages", {
      "x-api-key": cfg.apiKey,
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true"
    }, { model: cfg.model, ...body }),
  async judge(cfg, text) {
    const json = await this.request(cfg, {
      max_tokens: 1024,
      system: LLM_SYSTEM,
      tools: [{ name: LLM_TOOL.name, description: LLM_TOOL.description, input_schema: LLM_TOOL.parameters }],
      tool_choice: { type: "tool", name: LLM_TOOL.name },
      messages: [{ role: "user", content: text }]
    });
    const block = json.content.find((c) => c.type === "tool_use");
    return block && block.input;
  },
  async test(cfg) {
    const json = await this.request(cfg, { max_tokens: 16, messages: [{ role: "user", content: "回覆 OK" }] });
    return json.model;
  }
};

// OpenAI 與 OpenAI 相容 API（OpenRouter、DeepSeek、Ollama 等）共用 Chat Completions 格式。
const openai = {
  request: (cfg, body) =>
    postJson(`${cfg.baseUrl}/chat/completions`, cfg.apiKey ? { authorization: `Bearer ${cfg.apiKey}` } : {}, {
      model: cfg.model,
      ...body
    }),
  async judge(cfg, text) {
    const json = await this.request(cfg, {
      messages: [{ role: "system", content: LLM_SYSTEM }, { role: "user", content: text }],
      tools: [{ type: "function", function: LLM_TOOL }],
      tool_choice: { type: "function", function: { name: LLM_TOOL.name } }
    });
    const message = json.choices && json.choices[0] && json.choices[0].message;
    const call = message && message.tool_calls && message.tool_calls[0];
    return call && JSON.parse(call.function.arguments);
  },
  async test(cfg) {
    const json = await this.request(cfg, { messages: [{ role: "user", content: "回覆 OK" }] });
    return json.model;
  }
};

const gemini = {
  request: (cfg, body) =>
    postJson(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.model)}:generateContent`,
      { "x-goog-api-key": cfg.apiKey },
      body
    ),
  async judge(cfg, text) {
    const json = await this.request(cfg, {
      systemInstruction: { parts: [{ text: LLM_SYSTEM }] },
      contents: [{ role: "user", parts: [{ text }] }],
      tools: [{ functionDeclarations: [LLM_TOOL] }],
      toolConfig: { functionCallingConfig: { mode: "ANY", allowedFunctionNames: [LLM_TOOL.name] } }
    });
    const candidate = json.candidates && json.candidates[0];
    const part = candidate && candidate.content && candidate.content.parts.find((p) => p.functionCall);
    return part && part.functionCall.args;
  },
  async test(cfg) {
    const json = await this.request(cfg, { contents: [{ role: "user", parts: [{ text: "回覆 OK" }] }] });
    return json.modelVersion || cfg.model;
  }
};

const PROVIDERS = { anthropic, openai, gemini, openai_compatible: openai };
const OPENAI_BASE_URL = "https://api.openai.com/v1";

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

async function llmConfig() {
  const [sync, { llmApiKeys }] = await Promise.all([
    chrome.storage.sync.get(R.DEFAULT_SETTINGS),
    chrome.storage.local.get({ llmApiKeys: {} })
  ]);
  const missing = R.llmMissing(sync, llmApiKeys);
  if (missing) throw new Error(missing);
  const provider = sync.llmProvider;
  return {
    provider,
    apiKey: llmApiKeys[provider] || "",
    model: sync.llmModel || R.LLM_PROVIDERS[provider].defaultModel,
    baseUrl: provider === "openai" ? OPENAI_BASE_URL : sync.llmBaseUrl
  };
}

async function llmJudge({ article }) {
  const cfg = await llmConfig();
  const key = `llm:v${LLM_PROMPT_VERSION}:${cfg.provider}:${cfg.baseUrl}:${cfg.model}:${article.url}:${article.title}`;
  return cached(key, async () => {
    const data = await PROVIDERS[cfg.provider].judge(cfg, describeArticle(article));
    if (!data) throw new Error("AI 未回傳結構化結果");
    return { data };
  });
}

async function llmTest() {
  const cfg = await llmConfig();
  return { ok: true, model: await PROVIDERS[cfg.provider].test(cfg) };
}

// 舊版只支援 Claude：Key 存在 claudeApiKey，儲存設定時也會把當時的預設模型 claude-haiku-4-5 寫進 llmModel。
// 升級時把 Key 搬到 llmApiKeys.anthropic，並清掉舊預設模型，改用目前的預設值。
chrome.runtime.onInstalled.addListener(async () => {
  const { llmModel } = await chrome.storage.sync.get({ llmModel: "" });
  if (llmModel === "claude-haiku-4-5") await chrome.storage.sync.set({ llmModel: "" });
  const { claudeApiKey, llmApiKeys } = await chrome.storage.local.get({ claudeApiKey: "", llmApiKeys: {} });
  if (!claudeApiKey) return;
  await chrome.storage.local.set({ llmApiKeys: { anthropic: claudeApiKey, ...llmApiKeys } });
  await chrome.storage.local.remove("claudeApiKey");
});

const HANDLERS = {
  STATUS: setStatus,
  COFACTS: cofactsLookup,
  LLM_JUDGE: llmJudge,
  LLM_TEST: llmTest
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
