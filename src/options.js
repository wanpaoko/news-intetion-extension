const R = globalThis.NewsIntentRules;
const SYNC_FIELDS = ["blacklist", "outlets", "cofactsEnabled", "llmAuto", "llmModel", "feedbackApiUrl"];
const $ = (id) => document.getElementById(id);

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

async function load() {
  const sync = await chrome.storage.sync.get(R.DEFAULT_SETTINGS);
  const local = await chrome.storage.local.get({ claudeApiKey: "" });
  SYNC_FIELDS.forEach((field) => writeValue(field, sync[field]));
  writeValue("claudeApiKey", local.claudeApiKey);
}

function syncValues() {
  const values = Object.fromEntries(SYNC_FIELDS.map((field) => [field, readValue(field)]));
  values.blacklist = values.blacklist.replace(/，/g, ",");
  values.llmModel = values.llmModel || R.DEFAULT_SETTINGS.llmModel;
  values.feedbackApiUrl = values.feedbackApiUrl || R.DEFAULT_SETTINGS.feedbackApiUrl;
  return values;
}

async function save() {
  const values = syncValues();
  let origin;
  try {
    origin = new URL(values.feedbackApiUrl).origin;
  } catch {
    flash("status", "回饋伺服器網址格式錯誤", false);
    return;
  }
  // 必須在點擊事件中第一個呼叫，才能跳出權限詢問；本機網址已內建權限，會直接通過。
  const granted = await chrome.permissions.request({ origins: [`${origin}/*`] });
  if (!granted) {
    flash("status", `未取得 ${origin} 的連線權限，未儲存`, false);
    return;
  }
  await chrome.storage.sync.set(values);
  await chrome.storage.local.set({ claudeApiKey: readValue("claudeApiKey") });
  flash("status", "已儲存");
}

async function testClaude() {
  await chrome.storage.local.set({ claudeApiKey: readValue("claudeApiKey") });
  await chrome.storage.sync.set({ llmModel: syncValues().llmModel });
  flash("claude-status", "測試中…");
  const response = await chrome.runtime.sendMessage({ type: "CLAUDE_TEST" });
  if (response && response.ok) flash("claude-status", `連線成功（${response.model}）`);
  else flash("claude-status", `失敗：${(response && response.error) || "無回應"}`, false);
}

$("save").addEventListener("click", save);
$("test-claude").addEventListener("click", testClaude);
$("reset-outlets").addEventListener("click", () => writeValue("outlets", R.DEFAULT_OUTLETS));
load();
