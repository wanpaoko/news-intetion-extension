# 新聞意圖判讀 News Intent（Chrome Extension）

自動判讀中文新聞網站文章的意圖，判讀完成時在右上角跳出主要標籤的氣球提示（3 秒後消失，點一下可提早關閉），並在標題上方常駐顯示標籤：

* **記者／來源黑名單**：比對作者署名與新聞來源，命中時新聞標題前加上紅色「黑名單」標籤，分頁標題加上【黑名單】。彈出視窗有一鍵「把記者加入黑名單」按鈕。
* **藍營／綠營／白營／中共官媒**：判定結果直接以彩色標籤（藍／綠／白／紅）加在新聞標題前，不同來源判定不一致時會同時顯示。
  * 媒體立場：依可編輯的媒體清單（預設為一般社會觀感，僅供參考）。
  * 內容框架：依文中陣營慣用語（如「塔綠班」「藍白亂政」「小草」）判斷。
* **釣魚標題**：煽動用語（驚呆、傻眼、曝光…）與標題句型（連續驚嘆號、「這一招」、刪節號…）。
* **假新聞風險**：內容農場網域、模糊消息來源（網傳、消息人士…）、催促轉傳語氣、未標示作者，並自動比對 [Cofacts 真的假的](https://cofacts.tw) 資料庫。
* **AI 判讀（選用）**：除了立場、釣魚、不實風險與意圖，也會列出新聞關鍵字 hashtag；標題有釣魚成分時，會依內文提供「更正標題」。支援 Claude（Anthropic）、OpenAI、Google Gemini，以及 OpenAI 相容 API（OpenRouter、DeepSeek、本機 Ollama 等）。在設定頁選擇服務並貼上 API Key，即可在彈出視窗按「用 AI 判讀」，或設定每篇自動判讀；本地規則判定為「釣魚標題」時，預設也會自動判讀並給出更正標題（可在設定頁關閉）。每家的 Key 分開保存，只存在本機。
  * **本機 Ollama**：先讓 Ollama 接受擴充功能連線（macOS：`launchctl setenv OLLAMA_ORIGINS "chrome-extension://*"` 後重開 Ollama；指令列：`OLLAMA_ORIGINS="chrome-extension://*" ollama serve`），再到設定頁選「OpenAI 相容 API」，網址填 `http://localhost:11434/v1`，模型填支援工具呼叫的模型（例如 `qwen3:8b`），Key 留空。
* **使用者回饋**：在彈出視窗回饋立場、是否釣魚、是否不實、建議黑名單，並看到其他使用者的彙整。

工具列圖示：紅色＝有高風險標籤、橘色＝有需注意標籤、綠色＝已判讀且無警告、灰色＝非新聞文章頁；數字為警告數量。

## 專案結構

```
src/                      # 擴充功能（載入這個資料夾）
├── manifest.json
├── lib/rules.js          # 預設規則：媒體清單、陣營用語、釣魚詞彙、可信度線索
├── lib/analyzer.js       # 純函式分析器
├── lib/extract.js        # 從 DOM 擷取標題、作者、來源、內文
├── lib/feedback-api.js   # 回饋 API 用戶端
├── content.js            # 新聞頁：分析並顯示標籤
├── service_worker.js     # 圖示狀態、Cofacts 查詢、AI 判讀（Claude／OpenAI／Gemini／相容 API）
├── popup.html / popup.js # 判讀細節、AI 判讀、回饋表單
└── options.html / options.js
server/                   # 回饋 API（Node 內建 node:sqlite，無外部套件）
├── index.js              # 進入點
├── app.js                # HTTP 路由與驗證（與資料庫無關）
└── sqlite-repository.js  # SQLite 實作
tests/
```

## 安裝擴充功能

```bash
git clone git@github.com:wanpaoko/news-intetion-extension.git
```

1. Chrome 開啟 `chrome://extensions/`，打開右上角「開發者模式」。
2. 點「載入未封裝項目」，選擇本專案的 **`src`** 資料夾。
3. 開啟任一支援網站的新聞文章（Yahoo 新聞、LINE TODAY、自由、中時、聯合、TVBS、三立、民視、ETtoday 等，完整清單見 `src/manifest.json`）。
4. 在擴充功能「設定」頁可編輯黑名單（預設為空）、媒體立場清單、AI 服務與 API Key、回饋伺服器網址。

## 回饋伺服器（選用，本機 SQLite）

設定頁的回饋伺服器網址預設為空，此時彈出視窗不顯示回饋功能。要使用回饋功能，先啟動伺服器，再到設定頁填入網址（本機為 `http://localhost:8787`）。

需要 Node.js 23.4 以上。

```bash
npm run server          # http://127.0.0.1:8787，資料存在 server/data/feedback.sqlite
PORT=9000 DB_PATH=/tmp/fb.sqlite npm run server
```

| 環境變數 | 預設值 | 說明 |
| --- | --- | --- |
| `PORT` | `8787` | 監聽埠 |
| `HOST` | `127.0.0.1` | 監聽位址（對外服務設 `0.0.0.0`） |
| `DB_PATH` | `server/data/feedback.sqlite` | SQLite 檔案路徑 |

| 方法 | 路徑 | 說明 |
| --- | --- | --- |
| GET | `/api/health` | 健康檢查 |
| POST | `/api/feedback` | 新增回饋；同一使用者對同一篇新聞重送會覆蓋 |
| GET | `/api/feedback/summary?url=` | 單篇新聞的回饋彙整 |
| GET | `/api/feedback?limit=50` | 最新回饋列表 |

之後改接正式資料庫：在 `server/` 新增與 `sqlite-repository.js` 相同介面（`saveFeedback`、`summary`、`list`、`close`）的 repository，於 `server/index.js` 替換；部署後在擴充功能設定頁把回饋伺服器網址改成正式網址（儲存時 Chrome 會詢問連線權限）。

## 隱私

完整內容見 [隱私權政策](docs/privacy.md)（官網：https://wanpaoko.github.io/news-intetion-extension/privacy.html）。

* 黑名單、設定與 AI 服務的 API Key 只存在瀏覽器本機（`chrome.storage`）。
* 開啟 Cofacts 比對（預設開啟）時，會把標題與內文前 300 字送到 Cofacts。
* 只有按「用 AI 判讀」或開啟自動判讀時，文章內容才會送到設定頁所選的 AI 服務。
* 只有設定回饋伺服器並送出回饋時，才會把新聞網址與回饋內容送到該伺服器。
* 立場與風險判讀為啟發式結果，僅供參考。

## 上架 Chrome Web Store

```bash
npm run pack            # 產生 dist/news-intent-<版本>.zip（版本取自 src/manifest.json）
```

商店頁面說明、權限用途與資料使用聲明的填寫內容見 [store/listing.md](store/listing.md)。更新版本時先調高 `src/manifest.json` 的 `version` 再打包。

## 測試

```bash
npm test
```
