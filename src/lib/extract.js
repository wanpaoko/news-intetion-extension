// 從新聞頁面 DOM 擷取標題、作者、來源與內文。
(function (root) {
  const TAG_ATTR = "data-news-intent";
  const ARTICLE_TYPES = new Set([
    "NewsArticle", "Article", "ReportageNewsArticle", "AnalysisNewsArticle",
    "OpinionNewsArticle", "BlogPosting"
  ]);
  const AUTHOR_SELECTORS = [
    "[data-test-locator='author-name']",
    ".caas-attr-item-author",
    "[rel='author']",
    "[itemprop='author']",
    "article [class*='author']"
  ];
  const SOURCE_SELECTORS = [
    "[data-test-locator='provider']",
    "[data-test-locator='stream-source']",
    ".caas-attr-item-provider",
    ".caas-attr-provider",
    ".caas-attr-item-source",
    "article [class*='provider']"
  ];
  const BODY_SELECTORS = [
    "[itemprop='articleBody']",
    ".caas-body",
    "article",
    "main"
  ];
  const NAMES = "[\\u4e00-\\u9fff]{2,4}(?:\\s*[、,，]\\s*[\\u4e00-\\u9fff]{2,4})*";
  const SLASH = "[／/╱∕]";
  const BYLINE_RE = new RegExp(`(?:記者|撰文|編譯)\\s*${NAMES}\\s*${SLASH}|文\\s*${SLASH}\\s*${NAMES}`);
  // 網站在內文插入的固定宣傳文字，不屬於新聞內容。
  const BOILERPLATE_RE = /^(加入為 Google 偏好來源|將 Yahoo 設為首選來源)/;
  // 聚合網站在 og:title 結尾附加「| 原始媒體 | 網站名」，會干擾標題分析。
  const SITE_TITLE_SUFFIX_RE = /(\s*\|\s*[^|]+)?\s*\|\s*LINE TODAY$/;

  function clean(raw) {
    return String(raw || "").replace(/\s+/g, " ").trim();
  }

  function jsonLdNodes() {
    const nodes = [];
    for (const script of document.querySelectorAll("script[type='application/ld+json']")) {
      let data;
      try {
        data = JSON.parse(script.textContent || "");
      } catch {
        continue;
      }
      const queue = Array.isArray(data) ? [...data] : [data];
      while (queue.length) {
        const node = queue.shift();
        if (!node || typeof node !== "object") continue;
        nodes.push(node);
        if (Array.isArray(node["@graph"])) queue.push(...node["@graph"]);
      }
    }
    return nodes;
  }

  function isArticleNode(node) {
    const types = Array.isArray(node["@type"]) ? node["@type"] : [node["@type"]];
    return types.some((type) => ARTICLE_TYPES.has(type));
  }

  function nameOf(value) {
    if (!value) return "";
    if (typeof value === "string") return value;
    if (Array.isArray(value)) return value.map(nameOf).filter(Boolean).join("、");
    return value.name || "";
  }

  function meta(selector) {
    const el = document.querySelector(selector);
    return el ? clean(el.getAttribute("content")) : "";
  }

  function headline() {
    return document.querySelector("article h1") || document.querySelector("h1");
  }

  function headlineText(h1) {
    if (!h1) return "";
    const copy = h1.cloneNode(true);
    copy.querySelectorAll(`[${TAG_ATTR}]`).forEach((el) => el.remove());
    return clean(copy.textContent);
  }

  function bodyText() {
    for (const selector of BODY_SELECTORS) {
      const container = document.querySelector(selector);
      if (!container) continue;
      const paragraphs = [...container.querySelectorAll("p")]
        .map((p) => clean(p.textContent))
        .filter((text) => text.length > 0 && !BOILERPLATE_RE.test(text));
      const text = paragraphs.length ? paragraphs.join("\n") : clean(container.innerText);
      if (text.length > 80) return text.slice(0, 6000);
    }
    return "";
  }

  function unique(values) {
    return [...new Set(values.map(clean).filter(Boolean))];
  }

  function authors(articleNodes, text) {
    const found = articleNodes.map((node) => nameOf(node.author));
    const metaAuthor = meta("meta[name='author']") || meta("meta[property='article:author']");
    if (metaAuthor && !/^https?:/.test(metaAuthor)) found.push(metaAuthor);
    for (const selector of AUTHOR_SELECTORS) {
      const el = document.querySelector(selector);
      if (el) found.push(el.getAttribute("content") || el.textContent);
    }
    const byline = text.slice(0, 400).match(BYLINE_RE);
    if (byline) found.push(byline[0]);
    return unique(found)
      .filter((value) => value.length <= 60)
      .slice(0, 5);
  }

  function sources(articleNodes) {
    const found = [];
    for (const node of articleNodes) {
      found.push(nameOf(node.provider), nameOf(node.sourceOrganization));
    }
    for (const selector of SOURCE_SELECTORS) {
      const el = document.querySelector(selector);
      if (el) found.push(el.getAttribute("content") || el.textContent);
    }
    for (const node of articleNodes) found.push(nameOf(node.publisher));
    found.push(meta("meta[property='og:site_name']"), meta("meta[name='publisher']"));
    return unique(found.map((value) => clean(value).replace(/^(新聞)?來源\s*[:：]?\s*/, "")))
      .filter((value) => value.length <= 40)
      .slice(0, 3)
      .join(" / ");
  }

  function extractArticle() {
    const nodes = jsonLdNodes();
    const articleNodes = nodes.filter(isArticleNode);
    const h1 = headline();
    const text = bodyText();
    const title = (
      meta("meta[property='og:title']") ||
      clean(articleNodes.map((node) => node.headline).find(Boolean)) ||
      headlineText(h1) ||
      clean(document.title)
    ).replace(SITE_TITLE_SUFFIX_RE, "");
    const isArticle =
      articleNodes.length > 0 ||
      meta("meta[property='og:type']") === "article" ||
      Boolean(h1 && document.querySelector("article") && text.length > 200);
    return {
      isArticle,
      url: location.href,
      hostname: location.hostname,
      title,
      authors: authors(articleNodes, text),
      source: sources(articleNodes),
      text
    };
  }

  root.NewsIntentExtract = { TAG_ATTR, extractArticle, headline };
})(globalThis);
