// 回饋 API：與資料庫實作無關，只依賴 repository 介面。
const CAMPS = new Set(["blue", "green", "white", "red", "neutral"]);
const MAX_BODY = 64 * 1024;
const TRACKING_PARAM = /^(utm_|fbclid$|gclid$)/;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function normalizeUrl(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new HttpError(400, "url 格式錯誤");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new HttpError(400, "url 必須是 http(s)");
  url.hash = "";
  for (const key of [...url.searchParams.keys()]) {
    if (TRACKING_PARAM.test(key)) url.searchParams.delete(key);
  }
  return url.toString();
}

function text(value, field, max, required = false) {
  if (value === undefined || value === null || value === "") {
    if (required) throw new HttpError(400, `缺少 ${field}`);
    return "";
  }
  if (typeof value !== "string" || value.length > max) throw new HttpError(400, `${field} 格式錯誤`);
  return value.trim();
}

function flag(value, field) {
  if (value === undefined || value === null) return null;
  if (typeof value !== "boolean") throw new HttpError(400, `${field} 必須是 true/false/null`);
  return value;
}

export function parseFeedback(body) {
  if (!body || typeof body !== "object") throw new HttpError(400, "body 必須是 JSON 物件");
  const verdict = body.verdict || {};
  const camp = verdict.camp ?? null;
  if (camp !== null && !CAMPS.has(camp)) throw new HttpError(400, "verdict.camp 不合法");
  const authors = body.authors ?? [];
  if (!Array.isArray(authors) || authors.length > 10 || authors.some((a) => typeof a !== "string" || a.length > 100)) {
    throw new HttpError(400, "authors 格式錯誤");
  }
  const predicted = body.predicted ?? {};
  if (typeof predicted !== "object" || JSON.stringify(predicted).length > 10000) {
    throw new HttpError(400, "predicted 格式錯誤");
  }
  const record = {
    clientId: text(body.clientId, "clientId", 64, true),
    url: normalizeUrl(text(body.url, "url", 2048, true)),
    title: text(body.title, "title", 300),
    source: text(body.source, "source", 200),
    authors,
    predicted,
    camp,
    clickbait: flag(verdict.clickbait, "verdict.clickbait"),
    misinformation: flag(verdict.misinformation, "verdict.misinformation"),
    blacklistAuthor: flag(verdict.blacklistAuthor, "verdict.blacklistAuthor") === true,
    comment: text(body.comment, "comment", 1000)
  };
  const empty =
    record.camp === null && record.clickbait === null && record.misinformation === null &&
    !record.blacklistAuthor && !record.comment;
  if (empty) throw new HttpError(400, "回饋內容是空的");
  return record;
}

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new HttpError(413, "body 太大");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "body 不是合法 JSON");
  }
}

function send(res, status, payload) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "content-type"
  });
  res.end(payload === undefined ? "" : JSON.stringify(payload));
}

export function createHandler(repo) {
  return async (req, res) => {
    try {
      const url = new URL(req.url, "http://localhost");
      const route = `${req.method} ${url.pathname}`;
      if (req.method === "OPTIONS") return send(res, 204);
      if (route === "GET /api/health") return send(res, 200, { ok: true });
      if (route === "POST /api/feedback") {
        const record = parseFeedback(await readJson(req));
        return send(res, 201, repo.saveFeedback(record));
      }
      if (route === "GET /api/feedback/summary") {
        return send(res, 200, repo.summary(normalizeUrl(url.searchParams.get("url") || "")));
      }
      if (route === "GET /api/feedback") {
        const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 50, 1), 500);
        return send(res, 200, repo.list({ limit }));
      }
      return send(res, 404, { error: "not found" });
    } catch (error) {
      if (error instanceof HttpError) return send(res, error.status, { error: error.message });
      console.error(error);
      return send(res, 500, { error: "internal error" });
    }
  };
}
