import { test } from "node:test";
import assert from "node:assert/strict";
import "../src/lib/rules.js";
import "../src/lib/analyzer.js";

const R = globalThis.NewsIntentRules;
const A = globalThis.NewsIntentAnalyzer;

const article = (overrides = {}) => ({
  url: "https://tw.news.yahoo.com/x.html",
  hostname: "tw.news.yahoo.com",
  title: "立法院今三讀通過總預算案",
  authors: ["記者王小明／台北報導"],
  source: "中央社 / Yahoo奇摩新聞",
  text: "立法院今天三讀通過總預算案，行政院表示將依法執行。",
  ...overrides
});

const settings = (overrides = {}) => ({ ...R.DEFAULT_SETTINGS, ...overrides });

test("黑名單比對記者署名與來源，支援全形逗號、頓號、換行", () => {
  const list = A.parseList("林偉帆，王大同、\n中天新聞網\n# 註解");
  assert.deepEqual(list, ["林偉帆", "王大同", "中天新聞網"]);
  const byByline = A.matchBlacklist(article({ authors: ["記者 林偉帆／台北報導"] }), list);
  assert.deepEqual(byByline, { hit: true, names: ["林偉帆"] });
  const bySource = A.matchBlacklist(article({ authors: [], source: "中天新聞網 / Yahoo奇摩新聞" }), list);
  assert.deepEqual(bySource.names, ["中天新聞網"]);
});

test("黑名單單字元項目不會誤判", () => {
  assert.equal(A.matchBlacklist(article(), ["王"]).hit, false);
});

test("媒體立場：網域比對子網域但不比對相似網域，名稱比對 Yahoo 來源", () => {
  const outlets = A.parseOutlets(R.DEFAULT_OUTLETS);
  assert.equal(A.outletCamp(article({ hostname: "news.ltn.com.tw", source: "" }), outlets).camp, "green");
  assert.equal(A.outletCamp(article({ hostname: "notudn.com", source: "" }), outlets), null);
  assert.equal(A.outletCamp(article({ source: "中時新聞網 / Yahoo奇摩新聞" }), outlets).camp, "blue");
  assert.equal(A.outletCamp(article(), outlets), null);
});

test("媒體清單接受中英文陣營別名並忽略無效行", () => {
  const outlets = A.parseOutlets("a.com = green\nB台 ＝ 白營\nbad line\nc.com = 黃");
  assert.deepEqual(outlets, [
    { key: "a.com", camp: "green", isDomain: true },
    { key: "B台", camp: "white", isDomain: false }
  ]);
});

test("內容框架需達門檻且明顯領先才判定陣營", () => {
  const green = A.contentCamp(article({ title: "藍白亂政 毀憲亂政", text: "國會擴權" }));
  assert.equal(green.camp, "green");
  assert.deepEqual(green.hits.green, ["藍白亂政", "毀憲亂政", "國會擴權"]);
  const mixed = A.contentCamp(article({ title: "", text: "塔綠班 藍白亂政 小草" }));
  assert.equal(mixed.camp, null);
});

test("釣魚標題：煽動標題高分，一般標題零分", () => {
  const bait = A.clickbait("網友傻眼！！他竟然這樣做…原因曝光");
  assert.ok(bait.score >= 60, `score=${bait.score}`);
  assert.equal(A.clickbait("立法院今三讀通過總預算案").score, 0);
  const muse = A.clickbait("Muse爆災情！密碼狂被改、社群帳號被盜　專家4建議「這件一定要做」");
  assert.ok(muse.score >= 60, `score=${muse.score}`);
});

test("可信度：內容農場、模糊來源、無作者累加風險", () => {
  const result = A.credibility(
    article({ hostname: "www.kknews.cc", authors: [], text: "網傳某藥可治癌，快轉傳給家人" }),
    0
  );
  assert.equal(result.score, 100);
  assert.ok(result.hits.includes("內容農場網域"));
  assert.ok(result.hits.includes("未標示記者／作者"));
});

test("buildTags 合併本地、Cofacts 與 AI 結果並決定整體狀態", () => {
  const result = A.analyze(article({ source: "自由時報" }), settings());
  const plain = A.buildTags(result);
  assert.deepEqual(plain.map((t) => t.label), ["媒體：綠營"]);
  assert.equal(A.overallStatus(plain), "ok");

  const tags = A.buildTags(result, {
    cofacts: { matches: [{ rumor: 2, notRumor: 1 }] },
    llm: { data: { camp: "neutral", clickbait: 10, misinformation_risk: 40 } }
  });
  assert.deepEqual(tags.map((t) => t.label), ["媒體：綠營", "Cofacts：有相似謠言", "AI：需查證"]);
  assert.equal(A.overallStatus(tags), "warn");

  const llmDanger = A.buildTags(result, { llm: { data: { camp: "blue", clickbait: 80, misinformation_risk: 70 } } });
  assert.deepEqual(llmDanger.map((t) => t.label), ["媒體：綠營", "AI：藍營", "AI：釣魚標題", "AI：疑似不實"]);
  assert.equal(A.overallStatus(llmDanger), "danger");
});

test("llmMissing：各服務需要的設定", () => {
  assert.match(R.llmMissing(settings(), {}), /Claude.*API Key/);
  assert.equal(R.llmMissing(settings(), { anthropic: "k" }), "");
  assert.match(R.llmMissing(settings({ llmProvider: "gemini" }), { anthropic: "k" }), /Gemini/);
  const ollama = settings({ llmProvider: "openai_compatible", llmBaseUrl: "http://localhost:11434/v1" });
  assert.equal(R.llmMissing(ollama, {}), "尚未設定模型名稱");
  assert.equal(R.llmMissing({ ...ollama, llmModel: "llama3.1" }, {}), "");
});

test("Cofacts 相似訊息若非謠言較多則不標記", () => {
  assert.equal(A.cofactsRumors({ matches: [{ rumor: 1, notRumor: 2 }] }).length, 0);
});
