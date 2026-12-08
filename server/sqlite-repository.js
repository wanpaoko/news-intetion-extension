// 回饋資料的 SQLite 實作。之後換成正式 DB server 時，只要提供同樣介面的 repository：
//   saveFeedback(record) -> { id }
//   summary(url) -> { total, camp, clickbait, misinformation, blacklistAuthor }
//   list({ limit }) -> record[]
//   close()
import { DatabaseSync } from "node:sqlite";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id TEXT NOT NULL,
  url TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',
  authors TEXT NOT NULL DEFAULT '[]',
  predicted TEXT NOT NULL DEFAULT '{}',
  camp TEXT,
  clickbait INTEGER,
  misinformation INTEGER,
  blacklist_author INTEGER NOT NULL DEFAULT 0,
  comment TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (client_id, url)
);
CREATE INDEX IF NOT EXISTS idx_feedback_url ON feedback (url);
`;

const toFlag = (value) => (value === null ? null : value ? 1 : 0);
const fromFlag = (value) => (value === null ? null : value === 1);

export function createSqliteRepository(path) {
  const db = new DatabaseSync(path);
  db.exec(SCHEMA);

  // 同一使用者對同一篇新聞重送時覆蓋舊回饋，避免灌票。
  const upsert = db.prepare(`
    INSERT INTO feedback (client_id, url, title, source, authors, predicted, camp, clickbait,
                          misinformation, blacklist_author, comment)
    VALUES (:clientId, :url, :title, :source, :authors, :predicted, :camp, :clickbait,
            :misinformation, :blacklistAuthor, :comment)
    ON CONFLICT (client_id, url) DO UPDATE SET
      title = excluded.title, source = excluded.source, authors = excluded.authors,
      predicted = excluded.predicted, camp = excluded.camp, clickbait = excluded.clickbait,
      misinformation = excluded.misinformation, blacklist_author = excluded.blacklist_author,
      comment = excluded.comment, updated_at = datetime('now')
    RETURNING id`);

  const summaryStmt = db.prepare(`
    SELECT COUNT(*) AS total,
      COALESCE(SUM(camp = 'blue'), 0) AS blue,
      COALESCE(SUM(camp = 'green'), 0) AS green,
      COALESCE(SUM(camp = 'white'), 0) AS white,
      COALESCE(SUM(camp = 'red'), 0) AS red,
      COALESCE(SUM(camp = 'neutral'), 0) AS neutral,
      COALESCE(SUM(clickbait = 1), 0) AS clickbaitYes,
      COALESCE(SUM(clickbait = 0), 0) AS clickbaitNo,
      COALESCE(SUM(misinformation = 1), 0) AS misinformationYes,
      COALESCE(SUM(misinformation = 0), 0) AS misinformationNo,
      COALESCE(SUM(blacklist_author), 0) AS blacklistAuthor
    FROM feedback WHERE url = ?`);

  const listStmt = db.prepare("SELECT * FROM feedback ORDER BY updated_at DESC, id DESC LIMIT ?");

  return {
    saveFeedback(record) {
      const row = upsert.get({
        clientId: record.clientId,
        url: record.url,
        title: record.title,
        source: record.source,
        authors: JSON.stringify(record.authors),
        predicted: JSON.stringify(record.predicted),
        camp: record.camp,
        clickbait: toFlag(record.clickbait),
        misinformation: toFlag(record.misinformation),
        blacklistAuthor: toFlag(record.blacklistAuthor),
        comment: record.comment
      });
      return { id: Number(row.id) };
    },

    summary(url) {
      const r = summaryStmt.get(url);
      return {
        total: r.total,
        camp: { blue: r.blue, green: r.green, white: r.white, red: r.red, neutral: r.neutral },
        clickbait: { yes: r.clickbaitYes, no: r.clickbaitNo },
        misinformation: { yes: r.misinformationYes, no: r.misinformationNo },
        blacklistAuthor: r.blacklistAuthor
      };
    },

    list({ limit }) {
      return listStmt.all(limit).map((row) => ({
        id: row.id,
        clientId: row.client_id,
        url: row.url,
        title: row.title,
        source: row.source,
        authors: JSON.parse(row.authors),
        predicted: JSON.parse(row.predicted),
        camp: row.camp,
        clickbait: fromFlag(row.clickbait),
        misinformation: fromFlag(row.misinformation),
        blacklistAuthor: row.blacklist_author === 1,
        comment: row.comment,
        createdAt: row.created_at,
        updatedAt: row.updated_at
      }));
    },

    close() {
      db.close();
    }
  };
}
