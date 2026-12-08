import { mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHandler } from "./app.js";
import { createSqliteRepository } from "./sqlite-repository.js";

const here = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT) || 8787;
const host = process.env.HOST || "127.0.0.1";
const dbPath = resolve(process.env.DB_PATH || resolve(here, "data/feedback.sqlite"));

mkdirSync(dirname(dbPath), { recursive: true });
const repo = createSqliteRepository(dbPath);
const server = createServer(createHandler(repo));

server.listen(port, host, () => {
  console.log(`News Intent feedback API: http://${host}:${port} (SQLite: ${dbPath})`);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    server.close();
    repo.close();
    process.exit(0);
  });
}
