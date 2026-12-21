#!/usr/bin/env node
// 由 Vectoria/FAQ_受邀者.md（中文）＋ Vectoria/FAQ_受邀者_en.md（英文）重生
// demo/faq/index.html ／ demo/faq/en/index.html。
// 用法：node tools/build_faq.mjs        （cwd 隨意；路徑跟呢個檔嘅位置）
// md → HTML：支援 # H1、## H2（id sec-N）、- 清單、獨立粗體行（.faq-label）、段落、> blockquote、
//            inline **粗體**、`code`、<https://…> autolink。
// 頁尾版權句（中英雙語）同 header 語言掣唔喺 md 入面，係模板加嘅。

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEMO = path.resolve(HERE, "..");
const VECTORIA = path.resolve(DEMO, "..");

const MD_ZH = path.join(VECTORIA, "FAQ_受邀者.md");
const MD_EN = path.join(VECTORIA, "FAQ_受邀者_en.md");
const OUT_ZH = path.join(DEMO, "faq", "index.html");
const OUT_EN = path.join(DEMO, "faq", "en", "index.html");

function escapeHtml(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** inline markdown → HTML（escape 之後）：`code`、<autolink>、**bold** */
function inline(raw) {
  let s = escapeHtml(raw);
  s = s.replace(/`([^`]+)`/g, (m, code) => `<code>${code}</code>`);
  s = s.replace(/&lt;(https?:\/\/[^\s&]+?)&gt;/g, (m, url) => `<a href="${url}">${url}</a>`);
  s = s.replace(/\*\*(.+?)\*\*/g, (m, text) => `<strong>${text}</strong>`);
  return s;
}

/** md → { title, blocks: [{type:'h2'|'p'|'label'|'ul'|'quote', id?, html}] } */
function parseMd(md) {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  let title = "";
  const blocks = [];
  let sec = 0;
  let i = 0;
  const isLabel = (line) => /^\*\*[^*]+\*\*$/.test(line.trim());
  while (i < lines.length) {
    const line = lines[i];
    const t = line.trim();
    if (!t) {
      i += 1;
      continue;
    }
    if (t.startsWith("# ")) {
      title = t.slice(2).trim();
      i += 1;
      continue;
    }
    if (t.startsWith("## ")) {
      sec += 1;
      blocks.push({ type: "h2", id: `sec-${sec}`, html: inline(t.slice(3).trim()) });
      i += 1;
      continue;
    }
    if (t.startsWith("> ")) {
      const buf = [];
      while (i < lines.length && lines[i].trim().startsWith("> ")) {
        buf.push(lines[i].trim().slice(2).trim());
        i += 1;
      }
      blocks.push({ type: "quote", html: inline(buf.join(" ")) });
      continue;
    }
    if (t.startsWith("- ")) {
      const items = [];
      while (i < lines.length && lines[i].trim().startsWith("- ")) {
        items.push(inline(lines[i].trim().slice(2).trim()));
        i += 1;
      }
      blocks.push({ type: "ul", items });
      continue;
    }
    if (isLabel(t)) {
      blocks.push({ type: "label", html: inline(t) });
      i += 1;
      continue;
    }
    // 段落：連續非空、非特殊行
    const buf = [];
    while (i < lines.length) {
      const cur = lines[i].trim();
      if (!cur || cur.startsWith("# ") || cur.startsWith("## ") || cur.startsWith("- ") || cur.startsWith("> ") || isLabel(cur)) break;
      buf.push(cur);
      i += 1;
    }
    blocks.push({ type: "p", html: inline(buf.join(" ")) });
  }
  return { title, blocks };
}

function renderBlocks(blocks) {
  const out = [];
  for (const b of blocks) {
    if (b.type === "h2") out.push(`        <h2 id="${b.id}">${b.html}</h2>`);
    else if (b.type === "p") out.push(`        <p>${b.html}</p>`);
    else if (b.type === "label") out.push(`        <p class="faq-label">${b.html}</p>`);
    else if (b.type === "quote") out.push(`        <blockquote class="faq-date"><p>${b.html}</p></blockquote>`);
    else if (b.type === "ul") {
      out.push("        <ul>");
      for (const item of b.items) out.push(`          <li>${item}</li>`);
      out.push("        </ul>");
    }
  }
  return out.join("\n");
}

const FAVICON = (prefix) => [
  `  <link rel="icon" type="image/png" sizes="32x32" href="${prefix}assets/icon-32.png">`,
  `  <link rel="icon" type="image/png" sizes="512x512" href="${prefix}assets/icon.png">`,
  `  <link rel="apple-touch-icon" href="${prefix}assets/icon-180.png">`,
  `  <link rel="stylesheet" href="${prefix}assets/style.css?v=8">`,
  `  <link rel="stylesheet" href="${prefix}assets/faq.css?v=2">`,
].join("\n");

function renderPage({ lang, langAttr, description, canonical, prefix, homeHref, homeTitle, subTitle, switchHref, switchText, switchTitle, switchLang, tocTitle, tocAria, rightsLead, rightsOther, rightsOtherLang, parsed, rightsTop }) {
  const tocItems = parsed.blocks
    .filter((b) => b.type === "h2")
    .map((b) => `          <li><a href="#${b.id}">${b.html}</a></li>`)
    .join("\n");
  const body = renderBlocks(parsed.blocks);
  return `<!DOCTYPE html>
<html lang="${langAttr}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>FAQ · Vectoria</title>
  <meta name="description" content="${escapeHtml(description)}">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="Vectoria">
  <meta property="og:title" content="FAQ · Vectoria">
  <meta property="og:description" content="${escapeHtml(description)}">
  <meta property="og:url" content="${canonical}">
  <meta property="og:image" content="https://user-jjjj.github.io/Vectoria/assets/icon.png">
  <meta name="twitter:card" content="summary">
${FAVICON(prefix)}
</head>
<body class="page-faq">
  <header class="site-header">
    <a class="brand" href="${homeHref}" title="${homeTitle}">
      <img class="brand-vmark" src="${prefix}assets/id-v-logo.png" width="402" height="334" alt="" draggable="false">
      <span class="brand-word">VECTORIA<small>VECTOR SEA</small></span>
      <span class="brand-sub">${subTitle}</span>
    </a>
    <a class="faq-lang" href="${switchHref}" lang="${switchLang}" aria-label="${switchTitle}" title="${switchTitle}">${switchText}</a>
  </header>

  <main class="faq-layout">
    <article class="faq">
      <h1 class="faq-title">${inline(parsed.title)}</h1>

      <nav class="faq-toc" aria-label="${tocAria}">
        <p class="faq-toc-title">${tocTitle}</p>
        <ul class="faq-toc-list">
${tocItems}
        </ul>
      </nav>

      <div class="faq-body">
${body}
        <p class="faq-rights">${rightsLead}<span lang="${rightsOtherLang}">${rightsOther}</span></p>
      </div>
    </article>
  </main>
</body>
</html>
`;
}

const zhMd = await fs.readFile(MD_ZH, "utf8");
const enMd = await fs.readFile(MD_EN, "utf8");
const zh = parseMd(zhMd);
const en = parseMd(enMd);

const RIGHTS_ZH = "© 2026 Vectoria — 版權所有，保留一切權利。";
const RIGHTS_EN = "© 2026 Vectoria — All rights reserved.";

const zhHtml = renderPage({
  langAttr: "zh-Hant",
  lang: "zh",
  description: "Vectoria 常見問題：登記需要的資訊、Vitness 機制、頁面呈現、更新與審批，六節問題與答案。",
  canonical: "https://user-jjjj.github.io/Vectoria/faq/",
  prefix: "../",
  homeHref: "../",
  homeTitle: "Vectoria 首頁",
  subTitle: "FAQ",
  switchHref: "./en/",
  switchText: "English →",
  switchTitle: "Read in English",
  switchLang: "en",
  tocTitle: "目錄",
  tocAria: "目錄",
  rightsLead: `${RIGHTS_ZH}`,
  rightsOther: RIGHTS_EN,
  rightsOtherLang: "en",
  parsed: zh,
});

const enHtml = renderPage({
  langAttr: "en",
  lang: "en",
  description: "Vectoria FAQ: what registration needs, the Vitness mechanism, what your page shows, updates and review — six sections of questions and answers.",
  canonical: "https://user-jjjj.github.io/Vectoria/faq/en/",
  prefix: "../../",
  homeHref: "../../",
  homeTitle: "Vectoria home",
  subTitle: "FAQ",
  switchHref: "../",
  switchText: "← 中文",
  switchTitle: "閱讀中文版",
  switchLang: "zh-Hant",
  tocTitle: "Contents",
  tocAria: "Contents",
  rightsLead: `${RIGHTS_EN}`,
  rightsOther: RIGHTS_ZH,
  rightsOtherLang: "zh-Hant",
  parsed: en,
});

await fs.mkdir(path.dirname(OUT_EN), { recursive: true });
await fs.writeFile(OUT_ZH, zhHtml, "utf8");
await fs.writeFile(OUT_EN, enHtml, "utf8");
console.log(`faq: ${path.relative(VECTORIA, OUT_ZH)} (${zh.blocks.filter((b) => b.type === "h2").length} sections) · ${path.relative(VECTORIA, OUT_EN)} (${en.blocks.filter((b) => b.type === "h2").length} sections)`);
