import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHandler } from "../server/app.js";
import { createSqliteRepository } from "../server/sqlite-repository.js";

const ARTICLE = "https://tw.news.yahoo.com/a.html";
let server;
let repo;
let base;

before(async () => {
  repo = createSqliteRepository(":memory:");
  server = createServer(createHandler(repo));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.close();
  repo.close();
});

const post = (body) =>
  fetch(`${base}/api/feedback`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });

const summary = async (url) =>
  (await fetch(`${base}/api/feedback/summary?url=${encodeURIComponent(url)}`)).json();

test("回饋寫入 SQLite，同一使用者重送會覆蓋，追蹤參數不影響彙整", async () => {
  const first = await post({
    clientId: "u1",
    url: `${ARTICLE}?utm_source=fb#top`,
    title: "標題",
    authors: ["記者林偉帆／台北報導"],
    predicted: { tags: ["釣魚標題"] },
    verdict: { camp: "blue", clickbait: true, misinformation: null, blacklistAuthor: true }
  });
  assert.equal(first.status, 201);
  const { id } = await first.json();

  const again = await post({ clientId: "u1", url: ARTICLE, verdict: { camp: "green", clickbait: false } });
  assert.equal((await again.json()).id, id);
  await post({ clientId: "u2", url: ARTICLE, verdict: { misinformation: true }, comment: "標題與內文不符" });

  assert.deepEqual(await summary(ARTICLE), {
    total: 2,
    camp: { blue: 0, green: 1, white: 0, red: 0, neutral: 0 },
    clickbait: { yes: 0, no: 1 },
    misinformation: { yes: 1, no: 0 },
    blacklistAuthor: 0
  });

  const rows = await (await fetch(`${base}/api/feedback?limit=10`)).json();
  assert.equal(rows.length, 2);
  assert.equal(rows.find((r) => r.clientId === "u2").comment, "標題與內文不符");
});

test("不合法或空的回饋回傳 400", async () => {
  const cases = [
    { clientId: "u3", url: ARTICLE, verdict: {} },
    { clientId: "u3", url: ARTICLE, verdict: { camp: "purple" } },
    { clientId: "u3", url: "javascript:alert(1)", verdict: { clickbait: true } },
    { url: ARTICLE, verdict: { clickbait: true } },
    { clientId: "u3", url: ARTICLE, verdict: { clickbait: "yes" } }
  ];
  for (const body of cases) {
    const res = await post(body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.ok((await res.json()).error);
  }
});

test("沒有回饋的新聞彙整為 0", async () => {
  assert.equal((await summary("https://udn.com/news/none")).total, 0);
});
