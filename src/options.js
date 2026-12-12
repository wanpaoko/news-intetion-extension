const R = globalThis.NewsIntentRules;
const SYNC_FIELDS = ["blacklist", "outlets", "cofactsEnabled", "llmAuto", "llmOnClickbait", "llmProvider", "llmModel", "llmBaseUrl", "feedbackApiUrl"];
const $ = (id) => document.getElementById(id);
let apiKeys = {};
let provider = "";

function readValue(id) {
  const input = $(id);
  return input.type === "checkbox" ? input.checked : input.value.trim();
}

function writeValue(id, value) {
  const input = $(id);
  if (input.type === "checkbox") input.checked = value;
  else input.value = value;
}

function flash(id, text, ok = true) {
  const node = $(id);
  node.className = ok ? "ok" : "error";
  node.textContent = text;
}

// 切換服務時：先收下目前輸入的 Key，再換成新服務的 Key 與提示文字。
function showProvider(next) {
  if (provider) apiKeys[provider] = readValue("llmApiKey");
  provider = next;
  const info = R.LLM_PROVIDERS[next];
  $("llmBaseUrl-row").hidden = next !== "openai_compatible";
  $("llmApiKey").placeholder = info.keyPlaceholder;
  $("llmModel").placeholder = info.defaultModel ? `模型（留空使用 ${info.defaultModel}）` : "模型名稱（必填）";
  writeValue("llmApiKey", apiKeys[next] || "");
}

function currentKeys() {
  return { ...apiKeys, [provider]: readValue("llmApiKey") };
}

async function load() {
  $("llmProvider").replaceChildren(
    ...Object.entries(R.LLM_PROVIDERS).map(([value, info]) => new Option(info.label, value))
  );
  const sync = await chrome.storage.sync.get(R.DEFAULT_SETTINGS);
  ({ llmApiKeys: apiKeys } = await chrome.storage.local.get({ llmApiKeys: {} }));
  SYNC_FIELDS.forEach((field) => writeValue(field, sync[field]));
  showProvider(sync.llmProvider);
}

function syncValues() {
  const values = Object.fromEntries(SYNC_FIELDS.map((field) => [field, readValue(field)]));
  values.blacklist = values.blacklist.replace(/，/g, ",");
  values.llmBaseUrl = values.llmBaseUrl.replace(/\/+$/, "");
  values.feedbackApiUrl = values.feedbackApiUrl.replace(/\/+$/, "");
  return values;
}

// 回饋伺服器與自訂 API 網址需要連線權限；本機與內建服務已有權限，會直接通過。
function originsFor(values, { feedback }) {
  const urls = feedback && values.feedbackApiUrl ? [values.feedbackApiUrl] : [];
  if (values.llmProvider === "openai_compatible" && values.llmBaseUrl) urls.push(values.llmBaseUrl);
  return urls.map((url) => `${new URL(url).origin}/*`);
}

async function requestOrigins(values, options, statusId) {
  let origins;
  try {
    origins = originsFor(values, options);
  } catch {
    flash(statusId, "網址格式錯誤", false);
    return false;
  }
  if (!origins.length) return true;
  // 必須在點擊事件中第一個 await，才能跳出權限詢問。
  const granted = await chrome.permissions.request({ origins });
  if (!granted) flash(statusId, `未取得 ${origins.join("、")} 的連線權限，未儲存`, false);
  return granted;
}

async function save() {
  const values = syncValues();
  if (!(await requestOrigins(values, { feedback: true }, "status"))) return;
  await chrome.storage.sync.set(values);
  await chrome.storage.local.set({ llmApiKeys: currentKeys() });
  flash("status", "已儲存");
}

async function testLlm() {
  const values = syncValues();
  if (!(await requestOrigins(values, { feedback: false }, "llm-status"))) return;
  const { llmProvider, llmModel, llmBaseUrl } = values;
  await chrome.storage.sync.set({ llmProvider, llmModel, llmBaseUrl });
  await chrome.storage.local.set({ llmApiKeys: currentKeys() });
  flash("llm-status", "測試中…");
  const response = await chrome.runtime.sendMessage({ type: "LLM_TEST" });
  if (response && response.ok) flash("llm-status", `連線成功（${response.model}）`);
  else flash("llm-status", `失敗：${(response && response.error) || "無回應"}`, false);
}

$("save").addEventListener("click", save);
$("test-llm").addEventListener("click", testLlm);
$("llmProvider").addEventListener("change", (event) => {
  showProvider(event.target.value);
  writeValue("llmModel", "");
});
$("reset-outlets").addEventListener("click", () => writeValue("outlets", R.DEFAULT_OUTLETS));
load();
