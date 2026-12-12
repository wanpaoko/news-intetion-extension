# Repository Guidelines

## Project Overview
新聞意圖判讀 (News Intent) is a Manifest V3 Chrome extension for Traditional Chinese news sites. On article pages it shows:
- an author blacklist match
- the outlet's political camp (藍/綠/白/紅)
- the camp suggested by framing language
- a clickbait score
- credibility / misinformation risk
- Cofacts rumor matches
- an optional LLM judgment, including an AI 更正標題 (de-clickbaited title)

`server/` is an optional, self-hosted Node feedback API. All judgments are heuristic, so user-facing text always says the results are only for reference (僅供參考).

## Architecture & Data Flow
- **No build step, no dependencies.** `src/` is the unpacked extension, loaded as-is.
- **Shared libraries are classic-script IIFEs.** Each one sets a global and is aliased as follows:

  | File | Global | Alias |
  |---|---|---|
  | `src/lib/rules.js` | `NewsIntentRules` | `R` |
  | `src/lib/analyzer.js` | `NewsIntentAnalyzer` | `A` |
  | `src/lib/extract.js` | `NewsIntentExtract` | `X` |
  | `src/lib/feedback-api.js` | `NewsIntentFeedback` | `F` |

  Never convert them to ES modules or add `import`/`export`: the same files load via `importScripts`, via `<script>` tags, and via Node tests. `rules.js` must load first, because the others read `root.NewsIntentRules` at load time.
- **Script contexts:**
  - Content script (manifest `content_scripts.js`): `rules → analyzer → extract → content.js`
  - Service worker: `importScripts("lib/rules.js")` only
  - Popup: `rules → analyzer → feedback-api → popup.js`
  - Options: `rules → options.js`
- **Page flow in `src/content.js`:**
  1. A `MutationObserver` triggers a debounced (600 ms) `scan()`.
  2. `X.extractArticle()` returns `{isArticle,url,hostname,title,authors[],source,text}`.
  3. `A.analyze(article, settings)`, then `A.buildTags(result, remote)` produces `[{level:'info'|'warn'|'danger', camp?, label}]`.
  4. `render()` runs and `STATUS` is sent to the service worker, which sets the icon colour (gray/green/orange/red) and the badge count.
  5. Async `runCofacts()` / `runLlm()` fill `state.remote.{cofacts,llm}` as `{pending}|{data}|{error}` and call `publish()` again.
  6. Stale replies are dropped when the `key !== lastKey`.
- **When the LLM runs automatically:** when `llmAuto` is on, or when `llmOnClickbait` is on and `clickbait.score >= A.CLICKBAIT_DANGER` (60). Never when `R.llmMissing(...)` returns a message.
- **Messages:**
  - Handled by the service worker (`HANDLERS`): `STATUS`, `COFACTS`, `LLM_JUDGE`, `LLM_TEST`.
  - Handled by the content script, sent from the popup via `chrome.tabs.sendMessage`: `GET_STATE`, `RUN_LLM`.
  - The service worker always replies with either the value or `{error: message}`, never a rejection. Callers check `response.error`.
- **LLM providers** live in `src/service_worker.js` as `PROVIDERS = {anthropic, openai, gemini, openai_compatible: openai}`. Each has `request` / `judge` / `test`. All of them share one forced tool schema, `LLM_TOOL` (`report_news_intent`), with the system prompt `LLM_SYSTEM`.
- **Storage:**
  - `sync`: settings. Always read as `chrome.storage.sync.get(R.DEFAULT_SETTINGS)`.
  - `local`: `llmApiKeys` (one per provider; never stored in sync) and `clientId`.
  - `session`: the `cached()` memo, keyed `cofacts:<title>` and `llm:v<LLM_PROMPT_VERSION>:...`.
- **DOM injection:**
  - Every injected node carries `data-news-intent` (`X.TAG_ATTR`), with value `banner`, `headline`, `corrected` or `toast`.
  - The banner and the toast use shadow DOM. Headline pills and the corrected title use inline styles.
  - `headlineText()` strips tagged nodes before reading the `<h1>`.

## Key Directories
- `src/`: the extension. `src/lib/` holds the shared logic; `src/icons/` holds `icon{16,48,128}[-gray|-green|-orange|-red].png`.
- `server/`: feedback API using plain `node:http` and `node:sqlite`, no framework.
- `tests/`: `node:test` suites.
- `docs/`: the GitHub Pages Jekyll site, including the privacy policy `docs/privacy.md` and the store screenshots.
- `store/listing.md`: every Chrome Web Store dashboard field.
- `dist/`: packed zips (gitignored).

## Development Commands
```sh
npm test                                   # node --test (tests/*.test.js)
node --test tests/analyzer.test.js         # single file
node --test --test-name-pattern="黑名單" tests/analyzer.test.js
npm run server                             # PORT=8787 HOST=127.0.0.1 DB_PATH=server/data/feedback.sqlite
npm run pack                               # zips src/ → dist/news-intent-<manifest version>.zip (needs `zip`)
node --check src/content.js                # quick syntax check for untested scripts
```
There is no linter or formatter config. Load the extension from `src/` via chrome://extensions → 載入未封裝項目, and press reload after every change.

## Code Conventions & Common Patterns
- Comments and all user-facing strings are in Traditional Chinese with full-width punctuation (`，：（）「」／`). Code identifiers are English camelCase; constants are `UPPER_SNAKE`.
- `rules.js` and `analyzer.js` must stay pure: no `chrome.*`, no DOM. They run in Node tests.
- Thresholds are named constants shared across files, e.g. `A.CLICKBAIT_DANGER`. Don't duplicate magic numbers.
- Clickbait rules live in `R.CLICKBAIT_TERMS` (+20 each) and `R.CLICKBAIT_PATTERNS` (`[regexSource, weight, reason]`). Score ≥30 is labelled 疑似釣魚 (warn); ≥60 is labelled 釣魚標題 (danger).
- **Adding a news site:**
  - Add an `https://*.domain/*` pattern to `src/manifest.json` `content_scripts.matches`.
  - Optionally add a `domain = 藍/綠/白/紅` line to `DEFAULT_OUTLETS`.
  - For content farms, also add the domain to `CONTENT_FARM_DOMAINS`.
  - If needed, add selectors or a title-suffix regex in `extract.js` (see `SITE_TITLE_SUFFIX_RE` for LINE TODAY).
  - Update the site lists in the docs (see below).
- **Adding a setting:** update `R.DEFAULT_SETTINGS`, `SYNC_FIELDS` in `src/options.js`, and add an input in `src/options.html` whose `id` equals the key.
- **Adding an LLM provider:** update `R.LLM_PROVIDERS` (label, defaultModel, keyPlaceholder), `PROVIDERS` in the service worker, and manifest `host_permissions`.
- **After editing `LLM_TOOL` or `LLM_SYSTEM`:** bump `LLM_PROMPT_VERSION` so stale session caches are invalidated.
- **Optional host permissions** (custom LLM base URL, feedback URL): `chrome.permissions.request` must be the first `await` in the click handler, or Chrome will not show the prompt (`src/options.js` `requestOrigins`).
- **Server code** throws `HttpError(status, msg)`, which is serialized as `{error}`. `app.js` depends only on the repository interface (`saveFeedback`, `summary`, `list`, `close`). Feedback upserts on `(client_id, url)`.
- **Default author blacklist stays empty.** Do not ship named journalists as defaults; the risks are defamation and store policy.

## Important Files
- `src/manifest.json`: permissions, content-script matches, and `version`, which is the release version that `pack` reads.
- `src/lib/rules.js`: default outlets, term lists, clickbait patterns, content farms, LLM provider metadata, `DEFAULT_SETTINGS`, `llmMissing`. It also rejects Claude `sk-ant-oat` subscription tokens.
- `src/lib/analyzer.js`: `analyze`, `buildTags`, `overallStatus`.
- `src/lib/extract.js`: JSON-LD, meta and selector-based extraction.
- `src/content.js`: scan, render and auto-LLM logic.
- `src/service_worker.js`: icon status, Cofacts, LLM calls, the migration in `onInstalled`.
- `server/index.js`, `server/app.js`, `server/sqlite-repository.js`.

## Runtime/Tooling Preferences
- Node ≥23.4, required by `node:sqlite` `DatabaseSync`. The package is ESM (`"type": "module"`) and uses npm scripts only. Do not add dependencies or a bundler.
- Ollama and other local models work through `openai_compatible` with `http://localhost:11434/v1`. Ollama needs `OLLAMA_ORIGINS=chrome-extension://*`; otherwise it returns 403, and `postJson` explains the cause in its error.
- **Release:**
  1. Bump `version` in `src/manifest.json`. `package.json` is currently kept equal to it.
  2. `npm run pack`.
  3. Upload the zip, using `store/listing.md`.
- **Docs to keep in sync when features, sites, icons or data flows change:**
  - `README.md`
  - `docs/index.html` (`.sites`, the feature cards)
  - `store/listing.md`
  - `docs/privacy.md` (bump 最後更新)
  - `docs/assets/icon128.png`
- The repo name is spelled `news-intetion-extension` in URLs. Do not fix the spelling.
- `SPEC.md` is the outdated original request, not a spec.

## Testing & QA
- The framework is `node:test` with `node:assert/strict`. Tests are flat `test()` calls with Traditional Chinese titles, no mocks, and table cases written as loops. Diagnostic messages go in `assert.ok(cond, \`score=${x}\`)`.
- `tests/analyzer.test.js` loads the browser libs by side-effect import (`import "../src/lib/rules.js"`, then `globalThis.NewsIntentRules`), with `rules.js` imported first.
- `tests/server.test.js` runs `createHandler(createSqliteRepository(":memory:"))` on port 0 and calls it with `fetch`. State is shared across the tests in the file, so use distinct `clientId`s and URLs.
- **Not covered by tests:** `extract.js`, `feedback-api.js`, `content.js`, `service_worker.js`, the popup and options pages, `server/index.js`.
  - For these, use `node --check` plus manual testing in Chrome.
  - For DOM changes, a throwaway HTML page that stubs `window.chrome` and loads the lib scripts works.
- Add a regression case in `tests/analyzer.test.js` for every new clickbait or credibility rule. The existing case requires a plain title (`立法院今三讀通過總預算案`) to score 0.
- No coverage threshold is enforced.
