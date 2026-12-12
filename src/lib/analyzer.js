// 純函式分析器：輸入擷取到的新聞資料與設定，輸出黑名單、陣營、釣魚標題與可信度判斷。
(function (root) {
  const R = root.NewsIntentRules;

  const LEVEL_RANK = { info: 0, warn: 1, danger: 2 };
  // 標題釣魚分數達此值即標「釣魚標題」，content script 也用它決定是否自動呼叫 AI。
  const CLICKBAIT_DANGER = 60;

  function parseList(raw) {
    return String(raw || "")
      .split(/[,，、\n]/)
      .map((item) => item.trim())
      .filter((item) => item && !item.startsWith("#"));
  }

  function normalizeKey(raw) {
    return String(raw || "").replace(/[\s｜|·•・,，、／/]/g, "").toLowerCase();
  }

  function parseOutlets(raw) {
    const outlets = [];
    for (const line of String(raw || "").split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const match = trimmed.match(/^(.+?)\s*[=＝]\s*(\S+)$/);
      if (!match) continue;
      const camp = R.CAMP_ALIASES[match[2].toLowerCase()];
      if (!camp) continue;
      const key = match[1].trim();
      outlets.push({ key, camp, isDomain: /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(key) });
    }
    return outlets;
  }

  function hostMatches(hostname, domain) {
    const host = String(hostname || "").toLowerCase();
    const target = domain.toLowerCase();
    return host === target || host.endsWith(`.${target}`);
  }

  function matchBlacklist(article, list) {
    const candidates = [...(article.authors || []), article.source || ""]
      .map(normalizeKey)
      .filter(Boolean);
    const names = list.filter((name) => {
      const key = normalizeKey(name);
      return key.length >= 2 && candidates.some((candidate) => candidate.includes(key));
    });
    return { hit: names.length > 0, names };
  }

  function outletCamp(article, outlets) {
    const byDomain = outlets.find((o) => o.isDomain && hostMatches(article.hostname, o.key));
    if (byDomain) return { camp: byDomain.camp, key: byDomain.key };
    const sourceKey = normalizeKey(article.source);
    if (!sourceKey) return null;
    const byName = outlets.find((o) => !o.isDomain && sourceKey.includes(normalizeKey(o.key)));
    return byName ? { camp: byName.camp, key: byName.key } : null;
  }

  function countOccurrences(text, term) {
    if (!text) return 0;
    return Math.min(text.split(term).length - 1, 3);
  }

  function contentCamp(article) {
    const scores = {};
    const hits = {};
    for (const [camp, terms] of Object.entries(R.FRAMING_TERMS)) {
      scores[camp] = 0;
      hits[camp] = [];
      for (const term of terms) {
        const count = countOccurrences(article.title, term) * 2 + countOccurrences(article.text, term);
        if (count > 0) {
          scores[camp] += count;
          hits[camp].push(term);
        }
      }
    }
    const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
    const [top, second] = ranked;
    const camp = top[1] >= 3 && top[1] >= second[1] * 2 ? top[0] : null;
    return { camp, scores, hits };
  }

  function clickbait(title) {
    const text = String(title || "").trim();
    const hits = [];
    let score = 0;
    for (const term of R.CLICKBAIT_TERMS) {
      if (text.includes(term)) {
        score += 20;
        hits.push(`「${term}」`);
      }
    }
    for (const [pattern, weight, reason] of R.CLICKBAIT_PATTERNS) {
      if (new RegExp(pattern).test(text)) {
        score += weight;
        hits.push(reason);
      }
    }
    return { score: Math.min(score, 100), hits };
  }

  function credibility(article, clickbaitScore) {
    const hits = [];
    let score = 0;
    if (R.CONTENT_FARM_DOMAINS.some((domain) => hostMatches(article.hostname, domain))) {
      score += 60;
      hits.push("內容農場網域");
    }
    const body = `${article.title || ""}\n${article.text || ""}`;
    const vague = R.VAGUE_SOURCE_TERMS.filter((term) => body.includes(term));
    if (vague.length) {
      score += Math.min(vague.length * 10, 40);
      hits.push(`模糊消息來源：${vague.join("、")}`);
    }
    const urgent = R.URGENT_SHARE_TERMS.filter((term) => body.includes(term));
    if (urgent.length) {
      score += Math.min(urgent.length * 25, 50);
      hits.push(`催促轉傳／陰謀語氣：${urgent.join("、")}`);
    }
    if (!(article.authors || []).length) {
      score += 15;
      hits.push("未標示記者／作者");
    }
    if (clickbaitScore >= CLICKBAIT_DANGER) {
      score += 10;
      hits.push("標題高度煽動");
    }
    return { score: Math.min(score, 100), hits };
  }

  function analyze(article, settings) {
    const clickbaitResult = clickbait(article.title);
    return {
      blacklist: matchBlacklist(article, parseList(settings.blacklist)),
      outlet: outletCamp(article, parseOutlets(settings.outlets)),
      framing: contentCamp(article),
      clickbait: clickbaitResult,
      credibility: credibility(article, clickbaitResult.score)
    };
  }

  function cofactsRumors(cofacts) {
    return ((cofacts && cofacts.matches) || []).filter((m) => m.rumor > 0 && m.rumor >= m.notRumor);
  }

  function buildTags(result, remote = {}) {
    const tags = [];
    const campLabel = (camp) => R.CAMPS[camp].label;
    if (result.blacklist.hit) {
      tags.push({ level: "danger", label: `黑名單：${result.blacklist.names.join("、")}` });
    }
    if (result.outlet) {
      tags.push({ level: "info", camp: result.outlet.camp, label: `媒體：${campLabel(result.outlet.camp)}` });
    }
    if (result.framing.camp) {
      tags.push({ level: "info", camp: result.framing.camp, label: `內容框架：${campLabel(result.framing.camp)}` });
    }
    if (result.clickbait.score >= CLICKBAIT_DANGER) tags.push({ level: "danger", label: "釣魚標題" });
    else if (result.clickbait.score >= 30) tags.push({ level: "warn", label: "疑似釣魚標題" });
    if (result.credibility.score >= 50) tags.push({ level: "danger", label: "可信度低" });
    else if (result.credibility.score >= 25) tags.push({ level: "warn", label: "需查證" });
    if (cofactsRumors(remote.cofacts).length) {
      tags.push({ level: "warn", label: "Cofacts：有相似謠言" });
    }
    const llm = remote.llm && remote.llm.data;
    if (llm) {
      if (R.CAMPS[llm.camp]) {
        tags.push({ level: "info", camp: llm.camp, label: `AI：${campLabel(llm.camp)}` });
      }
      if (llm.clickbait >= 60) tags.push({ level: "danger", label: "AI：釣魚標題" });
      if (llm.misinformation_risk >= 60) tags.push({ level: "danger", label: "AI：疑似不實" });
      else if (llm.misinformation_risk >= 30) tags.push({ level: "warn", label: "AI：需查證" });
    }
    return tags;
  }

  function overallStatus(tags) {
    const max = tags.reduce((acc, tag) => Math.max(acc, LEVEL_RANK[tag.level]), 0);
    return max === 2 ? "danger" : max === 1 ? "warn" : "ok";
  }

  const api = {
    CLICKBAIT_DANGER,
    parseList,
    parseOutlets,
    matchBlacklist,
    outletCamp,
    contentCamp,
    clickbait,
    credibility,
    analyze,
    cofactsRumors,
    buildTags,
    overallStatus
  };

  root.NewsIntentAnalyzer = api;
})(globalThis);
