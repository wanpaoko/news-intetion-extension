// 預設規則資料。content script、service worker、popup、options 與 Node 測試共用。
(function (root) {
  const CAMPS = {
    blue: { label: "藍營", short: "藍" },
    green: { label: "綠營", short: "綠" },
    white: { label: "白營", short: "白" },
    red: { label: "中共官媒", short: "紅" }
  };

  const CAMP_ALIASES = {
    藍: "blue", 藍營: "blue", blue: "blue", kmt: "blue",
    綠: "green", 綠營: "green", green: "green", dpp: "green",
    白: "white", 白營: "white", white: "white", tpp: "white",
    紅: "red", 中共: "red", 中共官媒: "red", red: "red", prc: "red"
  };

  // 媒體立場：依一般社會觀感預設，僅供參考，可在設定頁修改。
  // 格式：「網域或媒體名稱 = 藍/綠/白/紅」，網域比對主機名稱結尾，名稱比對新聞來源（如 Yahoo 的合作媒體）。
  const DEFAULT_OUTLETS = [
    "# 藍營",
    "chinatimes.com = 藍",
    "中時 = 藍",
    "中國時報 = 藍",
    "ctee.com.tw = 藍",
    "工商時報 = 藍",
    "ctinews.com = 藍",
    "ctitv.com.tw = 藍",
    "中天 = 藍",
    "旺報 = 藍",
    "ctwant.com = 藍",
    "CTWANT = 藍",
    "udn.com = 藍",
    "聯合新聞網 = 藍",
    "聯合報 = 藍",
    "聯合晚報 = 藍",
    "經濟日報 = 藍",
    "tvbs.com.tw = 藍",
    "TVBS = 藍",
    "# 綠營",
    "ltn.com.tw = 綠",
    "自由時報 = 綠",
    "自由財經 = 綠",
    "taipeitimes.com = 綠",
    "Taipei Times = 綠",
    "setn.com = 綠",
    "三立 = 綠",
    "ftvnews.com.tw = 綠",
    "民視 = 綠",
    "newtalk.tw = 綠",
    "新頭殼 = 綠",
    "peoplenews.tw = 綠",
    "# 白營（預設無，可自行新增）",
    "# 中共官媒",
    "people.com.cn = 紅",
    "人民網 = 紅",
    "xinhuanet.com = 紅",
    "news.cn = 紅",
    "新華社 = 紅",
    "huanqiu.com = 紅",
    "環球時報 = 紅",
    "chinadaily.com.cn = 紅",
    "cctv.com = 紅",
    "央視 = 紅",
    "taiwan.cn = 紅",
    "中國台灣網 = 紅",
    "chinanews.com.cn = 紅",
    "中國新聞網 = 紅",
    "中新社 = 紅",
    "huaxia.com = 紅",
    "華夏經緯網 = 紅",
    "guancha.cn = 紅",
    "觀察者網 = 紅",
    "cgtn.com = 紅",
    "CGTN = 紅",
    "gwytb.gov.cn = 紅",
    "國台辦 = 紅",
    "takungpao.com = 紅",
    "大公報 = 紅",
    "wenweipo.com = 紅",
    "文匯報 = 紅"
  ].join("\n");

  // 內容框架用語：出現越多，越偏向該陣營的敘事框架。
  const FRAMING_TERMS = {
    blue: [
      "塔綠班", "綠色恐怖", "抗中保台", "芒果乾", "1450", "綠營側翼", "綠媒",
      "清德宗", "綠能弊案", "罷免鬧劇", "綠營濫權", "一黨獨大", "民進黨團霸凌",
      "綠營操弄", "綠蟑螂", "仇中", "去中國化", "台獨黨綱"
    ],
    green: [
      "藍白亂政", "藍白濫權", "藍白毀憲", "毀憲亂政", "國會擴權", "擴權法案",
      "舔共", "中共同路人", "賣台", "紅統", "投共", "親中政黨", "認知作戰",
      "境外勢力", "大罷免", "罷免藍委", "國共合作", "藍白合體"
    ],
    white: [
      "小草", "政治追殺", "司法追殺", "押人取供", "柯文哲無罪", "京華城冤案",
      "司法迫害", "藍綠惡鬥", "兩黨惡鬥", "第三勢力", "理性務實", "超越藍綠"
    ]
  };

  const CLICKBAIT_TERMS = [
    "驚呆", "驚爆", "震驚", "竟然", "竟是", "居然", "傻眼", "超扯", "嚇壞", "嚇傻",
    "崩潰", "淚崩", "暴怒", "怒轟", "狠酸", "酸爆", "炸鍋", "網炸", "網暴動", "曝光",
    "原因曝", "真相曝", "內幕", "不可思議", "下場", "慘了", "秒懂", "必看", "千萬別",
    "看完", "揭密", "打臉", "神回", "一句話", "這一招", "瘋傳", "超狂", "驚呼", "驚人",
    "嚇死", "笑翻", "網笑", "網酸", "網嘆", "網讚", "網暴怒"
  ];

  // [正規表達式, 權重, 說明]
  const CLICKBAIT_PATTERNS = [
    ["[！!]{2,}", 20, "連續驚嘆號"],
    ["[？?]$", 15, "以問句結尾"],
    ["(\\.\\.\\.|…|⋯)", 15, "刪節號吊胃口"],
    ["\\d+\\s*(大|個)?(原因|關鍵|秘訣|方法|理由|徵兆|建議|招|步驟|重點|撇步|技巧)", 20, "數字清單式標題"],
    ["(這|1|一)(招|句話|原因|關鍵|動作|件事|個人|種人)", 25, "「這／1」指代未說明的關鍵"],
    ["這(件|招|點|個)(事)?.{0,2}(一定要|必須|千萬|最重要)", 25, "「這件一定要做」型懸念"],
    ["(爆|狂)(災情|紅|量|增|漲|跌|被)", 20, "誇大動詞「爆／狂」"],
    ["(曝|揭)\\d*大?(原因|真相|關鍵|內幕|身分|身份)", 25, "「曝／揭」型懸念"],
    ["網[友民]?[：:]", 15, "以網友反應代替事實"]
  ];

  const VAGUE_SOURCE_TERMS = [
    "網傳", "據傳", "傳出", "有消息指出", "消息人士", "知情人士", "據了解", "據悉",
    "爆料", "網路瘋傳", "有網友", "匿名", "不願具名", "外界質疑", "外傳", "盛傳"
  ];

  const URGENT_SHARE_TERMS = [
    "快轉傳", "請轉發", "趕快告訴", "趕快分享", "震驚全台", "緊急通知", "千萬不要",
    "不轉不是", "轉給", "告訴家人", "政府不敢說", "醫生不會告訴你", "媒體不敢報"
  ];

  const CONTENT_FARM_DOMAINS = [
    "kknews.cc", "read01.com", "ppfocus.com", "bomb01.com", "nooho.net",
    "twgreatdaily.com", "teepr.com", "buzzhand.com", "life.tw", "gigacircle.com",
    "ifuun.com"
  ];

  const LLM_PROVIDERS = {
    anthropic: { label: "Claude（Anthropic）", defaultModel: "claude-haiku-5-5", keyPlaceholder: "sk-ant-..." },
    openai: { label: "OpenAI", defaultModel: "gpt-6-luna", keyPlaceholder: "sk-..." },
    gemini: { label: "Google Gemini", defaultModel: "gemini-4-hydrogen", keyPlaceholder: "AIza..." },
    openai_compatible: {
      label: "OpenAI 相容 API（OpenRouter、DeepSeek、Ollama 等）",
      defaultModel: "",
      keyPlaceholder: "API Key（本機 Ollama 可留空）"
    }
  };

  const DEFAULT_SETTINGS = {
    blacklist: "",
    outlets: DEFAULT_OUTLETS,
    cofactsEnabled: true,
    llmAuto: false,
    // 本地規則判定為「釣魚標題」時，即使沒開自動判讀也自動呼叫 AI 產生更正標題。
    llmOnClickbait: true,
    llmProvider: "anthropic",
    llmModel: "",
    llmBaseUrl: "",
    feedbackApiUrl: ""
  };

  // 回傳 AI 判讀還缺什麼設定；設定完整時回傳空字串。llmModel 留空代表用服務的預設模型。
  function llmMissing(settings, apiKeys) {
    if (settings.llmProvider === "openai_compatible") {
      if (!settings.llmBaseUrl) return "尚未設定 API 網址";
      if (!settings.llmModel) return "尚未設定模型名稱";
      return "";
    }
    const key = apiKeys[settings.llmProvider];
    if (!key) return `尚未設定 ${LLM_PROVIDERS[settings.llmProvider].label} API Key`;
    // claude setup-token 產生的是 Claude 訂閱的 OAuth token，只能給 Claude Code 用，API 會回 invalid。
    if (settings.llmProvider === "anthropic" && key.startsWith("sk-ant-oat")) {
      return "這是 claude setup-token 產生的訂閱 token，不能當 API Key，請到 console.anthropic.com 建立 API Key（sk-ant-api03-…）";
    }
    return "";
  }

  const api = {
    CAMPS,
    CAMP_ALIASES,
    DEFAULT_OUTLETS,
    FRAMING_TERMS,
    CLICKBAIT_TERMS,
    CLICKBAIT_PATTERNS,
    VAGUE_SOURCE_TERMS,
    URGENT_SHARE_TERMS,
    CONTENT_FARM_DOMAINS,
    LLM_PROVIDERS,
    DEFAULT_SETTINGS,
    llmMissing
  };

  root.NewsIntentRules = api;
})(globalThis);
