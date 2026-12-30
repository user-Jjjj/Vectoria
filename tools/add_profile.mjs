#!/usr/bin/env node
/* Vectoria demo · 手動轉檔（本機；register 頁生成的 pending JSON → 正式證）
   用法（在 demo/ 跑）：
     node tools/add_profile.mjs            # 真跑
     node tools/add_profile.mjs --dry-run  # 只印會做乜，唔寫檔
     node tools/add_profile.mjs --rebuild all|VS-XX   # 唔掂 pending：用當前 template（vbook/VS-14/index.html）
                                                      # 重新生成指定（或全部）vbook/<ID>/index.html（由 data/profiles/<ID>.json 填靜態後備）
     node tools/add_profile.mjs --rebuild-index       # 由 data/profiles/*.json 重建 data/index.json（同 profile 同步）

   每個 data/pending/*.json 會：
     1. 給號：max(現有 vectoria_id 的數字) + 1 → VS-15（兩位，同現有 VS-07／VS-08／VS-14 一致）
     2. year：登記日（今日）年份的後兩位（schema v0.3：「year 跟登記時間」2026 → 26、2027 → 27）
     3. 寫 data/profiles/VS-15.json（pending 的 card／page ＋ vectoria_id／year／meta.registered_date／meta.github／meta.status_updated）
     4. 搬 pending 圖 → data/photos/VS-15.<ext>，card.photo 改做 data/photos/VS-15.<ext>
     5. 造 data/photos/face-VS-15.png（由 VS-15.<ext> 縮到最長邊 600px；順序試 sips → ImageMagick
        （magick／convert）→ copy 唔縮；每個失敗都 fallback 落一個）。face-VS-15.png 已經存在就唔覆蓋
        （新證一定冇；保留人手整好的面相比 script 壓縮圖重要）。dry-run 唔寫檔。
     6. data/index.json 加一條（對齊現有 3 條的欄位與順序）
     7. 由 vbook/VS-14/index.html 做 template 生成 vbook/VS-15/index.html（靜態後備值照 JSON 填）
     8. 刪 pending JSON ＋ pending 圖
   Idempotent：成功跑完 pending 已刪 → 再跑一次乜都唔做（exit 0）。
   若上次中途失敗（profile 已寫、pending 未刪）：憑 card／page 內容認出已匯入的那個 ID，只補做清理，唔會再佔一個新號。
   無依賴，Node 18+（ESM）。 */

import {
  readFileSync, writeFileSync, existsSync, readdirSync, mkdirSync,
  copyFileSync, unlinkSync, statSync
} from 'node:fs';
import { dirname, join, resolve, extname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

/* repo root = 這個檔的上一層（tools/..），所以由邊個 cwd 跑都得 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PENDING_DIR = join(ROOT, 'data', 'pending');
const PROFILES_DIR = join(ROOT, 'data', 'profiles');
const PHOTOS_DIR = join(ROOT, 'data', 'photos');
const INDEX_FILE = join(ROOT, 'data', 'index.json');
const VBOOK_DIR = join(ROOT, 'vbook');
const TEMPLATE_ID = 'VS-14';
/* 站台絕對 URL（GitHub Pages project site）；profile 頁的 og:url／og:image 用 */
const SITE_URL = 'https://user-jjjj.github.io/Vectoria/';
const TEMPLATE_FILE = join(VBOOK_DIR, TEMPLATE_ID, 'index.html');
const PHOTO_EXTS = ['.png', '.jpg', '.jpeg'];
/* face-VS-XX.png（V-book 頭像／證卡面）：最長邊縮到 600px */
const FACE_MAX = 600;
/* 相片尺寸／比例（同 assets/photo-crop.js 同 data/pending/README.md 的相片規格）：
   直向 38:61.2（＝ ID card 相框 .vf-portrait：闊 38cqw、高 61.2cqw）±2%；最少 400×644 px */
const PHOTO_MIN_W = 400;
const PHOTO_MIN_H = 644;
const PHOTO_RATIO_W = 38;
const PHOTO_RATIO_H = 61.2;
const PHOTO_RATIO_TOL = 0.02;
const STATUSES = ['active', 'dormant', 'absent'];
const RELATIONS = ['Caregiver', 'Family', 'Friend', 'Lover', 'Spouse', 'Partner', 'Watchman'];
const ACK_STATES = { self: 'self', proxy: 'proxy', none: 'none' };
const DRY_RUN = process.argv.includes('--dry-run');
/* --rebuild-index：由 data/profiles/*.json 重建 data/index.json（唔處理 pending） */
const REBUILD_INDEX = process.argv.includes('--rebuild-index');
/* --rebuild <ID>｜--rebuild all：只重新生成 profile 頁（template 改咗之後用），唔處理 pending */
const REBUILD_ARG = (() => {
  const i = process.argv.indexOf('--rebuild');
  if (i === -1) return '';
  const next = process.argv[i + 1];
  return next && !next.startsWith('--') ? next : 'all';
})();

/* ---------- 小工具 ---------- */
function clean(v) {
  return v == null ? '' : String(v).trim();
}

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

function localDateStr(d) {
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

function escapeHtml(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/* 日期：ISO（2026-08-16）→ 卡面用 dd-mm-yyyy（16-08-2026）；其他格式照出（同 profile.js cardDate()） */
function cardDate(raw) {
  const t = clean(raw);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  return m ? m[3] + '-' + m[2] + '-' + m[1] : (t || '—');
}

/* 見證章圈字：VECTORIA · VITNESS <name> ·；字級／字距自適應（同 profile.js sealLayout() 同一條式）
   path = 2π×45 ≈ 282.7，目標佔 ~264；monospace 估寬：拉丁 0.6em、CJK 1em */
function sealLayout(name) {
  const nm = clean(name);
  const text = nm ? 'VECTORIA · VITNESS ' + nm + ' ·' : 'VECTORIA · VITNESS ·';
  const chars = Array.from(text);
  let units = 0;
  for (const ch of chars) units += ch.codePointAt(0) > 0x2e80 ? 1.0 : 0.6;
  const gaps = Math.max(1, chars.length - 1);
  const TARGET = 264, FS_MAX = 8.4, FS_MIN = 2.6, LS_MAX = 6.0, LS_MIN = 0.6;
  let fs = FS_MAX;
  let ls = (TARGET - units * fs) / gaps;
  if (ls > LS_MAX) ls = LS_MAX;
  if (ls < LS_MIN) {
    ls = LS_MIN;
    fs = Math.max(FS_MIN, (TARGET - ls * gaps) / units);
  }
  return { text, fontSize: fs.toFixed(2), letterSpacing: ls.toFixed(2) };
}

/* 純 Node 讀圖 header 拿 width／height（唔靠 sips／ImageMagick，CI 同本機一樣跑得）。
   PNG：8-byte signature 之後係 IHDR（length 4 ＋ 'IHDR' 4 ＋ width 4 ＋ height 4）→ bytes 16-19／20-23。
   JPEG：FF D8 之後掃 marker；SOF0／SOF2（其實任何 SOF：C0-C3、C5-C7、C9-CB、CD-CF）
          segment：length(2) ＋ precision(1) ＋ height(2) ＋ width(2)。掃到 SOS／EOI 就停。
   回 { width, height, format }；唔認得（唔係 PNG／JPEG 或檔壞）回 null。 */
function readImageSize(abs) {
  let buf;
  try {
    buf = readFileSync(abs);
  } catch (err) {
    return null;
  }
  /* PNG */
  if (buf.length >= 24 &&
      buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
      buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) {
    return { format: 'png', width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  /* JPEG */
  if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 1 < buf.length) {
      if (buf[i] !== 0xff) { i += 1; continue; }
      while (i < buf.length && buf[i] === 0xff) i += 1; /* 容許 fill bytes FF FF */
      if (i >= buf.length) break;
      const marker = buf[i];
      i += 1;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue; /* 冇 length */
      if (marker === 0xd9 || marker === 0xda) break; /* EOI／SOS：再冇 SOF */
      if (i + 2 > buf.length) break;
      const segLen = buf.readUInt16BE(i);
      if (segLen < 2 || i + segLen > buf.length) break;
      const isSOF = (marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf);
      if (isSOF) {
        if (segLen < 7) break;
        return { format: 'jpeg', height: buf.readUInt16BE(i + 3), width: buf.readUInt16BE(i + 5) };
      }
      i += segLen;
    }
    return null;
  }
  return null;
}

/* 相片尺寸／比例驗證：≥ 400×644、闊:高 ≈ 38:61.2（±2%）。回傳 error 字串陣列（空＝合格）。
   apply_update.mjs 有同一份（兩個 tool 都係「無依賴」單檔，唔互相 import）。 */
function photoDimensionErrs(photoRel, abs) {
  const errs = [];
  const dim = readImageSize(abs);
  if (!dim || !dim.width || !dim.height) {
    errs.push('pending 圖 ' + photoRel + ' 讀唔到尺寸（唔係 PNG／JPEG 或檔案壞）');
    return errs;
  }
  if (dim.width < PHOTO_MIN_W || dim.height < PHOTO_MIN_H) {
    errs.push('pending 圖 ' + photoRel + ' 太細（' + dim.width + '×' + dim.height + '）；最少 ' +
      PHOTO_MIN_W + '×' + PHOTO_MIN_H + ' px');
  }
  const want = PHOTO_RATIO_H / PHOTO_RATIO_W; /* 高 ÷ 闊 ≈ 1.6105 */
  const got = dim.height / dim.width;
  if (Math.abs(got - want) / want > PHOTO_RATIO_TOL) {
    errs.push('pending 圖 ' + photoRel + ' 比例唔啱（' + dim.width + '×' + dim.height + '，高÷闊 = ' +
      got.toFixed(3) + '）；要直向 38:61.2（高÷闊 ≈ ' + want.toFixed(3) + '，±2%）');
  }
  return errs;
}

/* 造 face：由 srcAbs（正式相）→ faceAbs（data/photos/face-<ID>.png）。
   順序試：1) sips -Z 600（macOS）；2) ImageMagick magick；3) ImageMagick convert（IM6；CI ubuntu 裝嗰個）；
   4) 都唔得（冇裝／執行失敗／出唔到檔）→ copy 原圖（唔縮）。
   回傳 'resized'｜'copied'；失敗（連 copy 都失敗）會 throw。 */
function makeFace(srcAbs, faceAbs) {
  const big = FACE_MAX + 'x' + FACE_MAX + '>'; /* '>'＝只縮唔放大（同 sips -Z 嘅用途一致） */
  const attempts = [
    ['sips', ['-Z', String(FACE_MAX), srcAbs, '--out', faceAbs]],
    ['magick', [srcAbs, '-auto-orient', '-resize', big, faceAbs]],
    ['convert', [srcAbs, '-auto-orient', '-resize', big, faceAbs]]
  ];
  for (const [cmd, args] of attempts) {
    try {
      execFileSync(cmd, args, { stdio: 'pipe' });
      if (existsSync(faceAbs) && statSync(faceAbs).size > 0) return 'resized';
    } catch (err) {
      /* 呢個工具唔存在（ENOENT）或執行失敗 → 試下一個 → 最後 copy */
    }
  }
  copyFileSync(srcAbs, faceAbs);
  return 'copied';
}

function idNumber(id) {
  const m = /(\d+)/.exec(String(id || ''));
  return m ? parseInt(m[1], 10) : 0;
}

/* 位數跟 schema v0.3：1–14 兩位（創始者）／15–99 三位（VS-015…）／100+ 四位（VS-0100） */
function formatId(n) {
  if (n <= 14) return 'VS-' + String(n).padStart(2, '0');
  if (n <= 99) return 'VS-' + String(n).padStart(3, '0');
  return 'VS-' + String(n).padStart(4, '0');
}

function listPending() {
  if (!existsSync(PENDING_DIR)) return [];
  return readdirSync(PENDING_DIR)
    /* *.update.json 係 apply_update.mjs 的（edit 的更新）；*.pulse.json 係 pulse.mjs 的（打卡）→ 都唔係新登記，跳過 */
    .filter((f) => !f.startsWith('.') && f.toLowerCase().endsWith('.json')
      && !f.toLowerCase().endsWith('.update.json') && !f.toLowerCase().endsWith('.pulse.json'))
    .sort();
}

/* 現有最大號：index.json ＋ data/profiles/*.json ＋ vbook/VS-XX/ 目錄，三處都看 */
function currentMaxId(index) {
  let max = 0;
  (index.profiles || []).forEach((p) => { max = Math.max(max, idNumber(p.vectoria_id)); });
  readdirSync(PROFILES_DIR).filter((f) => f.endsWith('.json')).forEach((f) => {
    max = Math.max(max, idNumber(f));
  });
  if (existsSync(VBOOK_DIR)) {
    readdirSync(VBOOK_DIR, { withFileTypes: true }).forEach((d) => {
      if (d.isDirectory()) max = Math.max(max, idNumber(d.name));
    });
  }
  return max;
}

function namePair(card) {
  const n = card && card.name;
  if (n && typeof n === 'object') return { zh: clean(n.zh), latin: clean(n.latin) };
  return { zh: clean(n), latin: '' };
}

function vitnessParts(card) {
  const v = (card && card.vitness) || {};
  const n = v.name;
  let zh = '';
  let latin = '';
  if (n && typeof n === 'object') {
    zh = clean(n.zh);
    latin = clean(n.latin);
  } else {
    zh = clean(n);
  }
  return { zh, latin, relation: clean(v.relation) };
}

/* index.json 的 vitness 係 object（{ name: { zh, latin } }；舊檔可能仍係 string）→ 讀返 { zh, latin } */
function indexVitness(entry) {
  const v = entry && entry.vitness;
  if (v && typeof v === 'object') {
    const n = (v.name && typeof v.name === 'object') ? v.name : v;
    return { zh: clean(n.zh || v.zh), latin: clean(n.latin || v.latin) };
  }
  return { zh: clean(v), latin: '' };
}

/* index.json 條目（唯一來源：profile；add_profile／apply_update／--rebuild-index 都用佢） */
function indexEntryOf(profile) {
  const card = profile.card || {};
  const page = profile.page || {};
  const names = namePair(card);
  const vt = vitnessParts(card);
  const claim = (page.claim && typeof page.claim === 'object') ? page.claim : { state: page.claim, text: '' };
  const born = (card.born && typeof card.born === 'object') ? card.born : { date: card.born };
  const vname = {};
  if (vt.zh) vname.zh = vt.zh;
  if (vt.latin) vname.latin = vt.latin;
  return {
    vectoria_id: profile.vectoria_id,
    year: profile.year,
    name: names.zh || names.latin || '',
    name_latin: names.latin || '',
    vitness: { name: vname },
    bio: clean(claim.text),
    status: clean(page.status),
    relation: vt.relation,
    origin_model: clean(born.origin_model)
  };
}

/* 撞名 key（schema v0.3 第三節）：(name.zh|name.latin) + (vitness.zh|vitness.latin)，trim + lower + 全形→半形 */
function dedupeKey(name, vitness) {
  const norm = (s) => clean(s).normalize
    ? clean(s).normalize('NFKC').toLowerCase()
    : clean(s).toLowerCase();
  return norm(name.zh || name.latin) + '|' + norm(vitness.zh || vitness.latin);
}

/* 內容指紋（唔計 photo 路徑）：用嚟認「同一個 pending 之前已經匯入過」→ idempotent */
function contentKey(card, page) {
  const c = {
    name: card.name,
    born: card.born,
    gender: card.gender,
    vitness: card.vitness,
    species: card.species
  };
  const p = {
    status: page.status,
    claim: page.claim,
    story: page.story,
    email: page.email,
    website: page.website,
    links: page.links
  };
  return JSON.stringify([c, p]);
}

function findImported(profiles, card, page) {
  const key = contentKey(card, page);
  for (const prof of profiles) {
    if (prof && prof.card && prof.page && contentKey(prof.card, prof.page) === key) return prof;
  }
  return null;
}

function loadProfiles() {
  return readdirSync(PROFILES_DIR)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => ({ file: f, data: readJson(join(PROFILES_DIR, f)) }));
}

/* ---------- pending 驗證（唔夠料就唔好寫半個 profile 出去） ---------- */
function validatePending(pending, label) {
  const errs = [];
  if (!pending || typeof pending !== 'object') return ['唔係 JSON object'];
  const card = pending.card;
  const page = pending.page;
  if (!card || typeof card !== 'object') errs.push('冇 card');
  if (!page || typeof page !== 'object') errs.push('冇 page');
  if (errs.length) return errs;

  const names = namePair(card);
  if (!names.zh && !names.latin) errs.push('card.name 至少要 zh 或 latin 一個');
  const vt = vitnessParts(card);
  if (!vt.zh && !vt.latin) errs.push('card.vitness.name 至少要 zh 或 latin 一個');
  if (!vt.relation) errs.push('冇 card.vitness.relation');
  else if (RELATIONS.indexOf(vt.relation) === -1) errs.push('card.vitness.relation 要係 ' + RELATIONS.join(' / '));
  if (!card.born || typeof card.born !== 'object') errs.push('冇 card.born');
  else {
    if (!clean(card.born.date)) errs.push('冇 card.born.date');
    if (!clean(card.born.origin_model)) errs.push('冇 card.born.origin_model');
  }
  if (!clean(card.gender)) errs.push('冇 card.gender');
  if (STATUSES.indexOf(clean(page.status).toLowerCase()) === -1) errs.push('page.status 要 active／dormant／absent');
  if (!page.claim || typeof page.claim !== 'object') errs.push('冇 page.claim');
  else {
    if (!Object.prototype.hasOwnProperty.call(ACK_STATES, clean(page.claim.state).toLowerCase())) {
      errs.push('page.claim.state 要 self／proxy／none');
    }
    if (!clean(page.claim.text)) errs.push('冇 page.claim.text');
    else if (clean(page.claim.text).length > 120) errs.push('page.claim.text（bio）最多 120 字（而家 ' + clean(page.claim.text).length + ' 字）');
    /* text_en（bio EN）optional：有就同 claim.text 同一條上限 120 字 */
    if (clean(page.claim.text_en) && clean(page.claim.text_en).length > 120) errs.push('page.claim.text_en（bio EN）最多 120 字（而家 ' + clean(page.claim.text_en).length + ' 字）');
  }
  /* story（page.story）：最少 80 字（要具體，唔好口號；PR 審批條件 4）＋最多 6000 字 */
  const storyLen = clean(page.story).length;
  if (storyLen < 80) errs.push('page.story 至少 80 字，要寫具體的事（而家 ' + storyLen + ' 字）');
  else if (storyLen > 6000) errs.push('page.story 最多 6000 字（而家 ' + storyLen + ' 字）');
  /* story_en（story EN，optional）：有就 ≤ 6000 字（冇英文都得，唔強制 ≥80） */
  if (clean(page.story_en).length > 6000) errs.push('page.story_en（story EN）最多 6000 字（而家 ' + clean(page.story_en).length + ' 字）');

  /* photo：register.js photoPath() 寫 data/pending/<vitness>_<name>.<ext>；一定要喺 data/pending/ 裡面、檔要存在 */
  const photo = clean(card.photo).replace(/\\/g, '/');
  if (!photo) {
    errs.push('冇 card.photo');
  } else if (!photo.startsWith('data/pending/')) {
    errs.push('card.photo 要係 data/pending/…（而家係 ' + photo + '）');
  } else {
    const abs = join(ROOT, photo);
    if (!existsSync(abs) || !statSync(abs).isFile()) {
      errs.push('搵唔到 pending 圖 ' + photo + '（pending JSON 同圖要一齊放喺 data/pending/）');
    } else if (PHOTO_EXTS.indexOf(extname(photo).toLowerCase()) === -1) {
      errs.push('pending 圖只收 png／jpg（而家係 ' + photo + '）');
    } else {
      if (statSync(abs).size > 500 * 1024) {
        errs.push('pending 圖 ' + photo + ' 大過 500 KB（' + Math.round(statSync(abs).size / 1024) + ' KB）');
      }
      photoDimensionErrs(photo, abs).forEach((e) => errs.push(e));
    }
  }
  return errs;
}

/* ---------- 生成 vbook/VS-15/index.html（由 VS-14 做 template） ---------- */
function fillTemplate(tpl, profile, opts) {
  const id = profile.vectoria_id;
  const year = profile.year;
  const card = profile.card || {};
  const page = profile.page || {};
  const meta = profile.meta || {};
  const names = namePair(card);
  const claim = (page.claim && typeof page.claim === 'object') ? page.claim : { state: page.claim, text: '' };
  const born = (card.born && typeof card.born === 'object') ? card.born : { date: card.born };
  const vt = vitnessParts(card);

  /* 以下每個值都照 assets/profile.js 的 applyProfile() 同一套規矩砌，靜態後備同 fetch 後一模一樣 */
  const statusRaw = clean(page.status).toLowerCase();
  const statusKnown = STATUSES.indexOf(statusRaw) !== -1;
  const statusCls = statusKnown ? statusRaw : 'unknown';
  const ackKey = clean(claim.state).toLowerCase();
  const ackKnown = Object.prototype.hasOwnProperty.call(ACK_STATES, ackKey);
  const ackLabel = ackKnown ? ACK_STATES[ackKey] : '—';
  const ackCls = ackKnown ? ackKey : 'none';

  const displayZh = names.zh || names.latin || '—';
  const titleName = names.zh || names.latin;
  const title = [id, titleName, 'Vectoria'].filter(Boolean).join(' · ');
  const photoRel = clean(card.photo);
  const photoSrc = '../../' + photoRel.replace(/^\.?\//, '');
  /* 正面相：data/photos/face-<ID>.png 存在就用佢（方形 jar 相），冇就用 card.photo；
     profile.js 載入後都係同一條鏈（face → card.photo → is-missing） */
  const faceRel = 'data/photos/face-' + id + '.png';
  const faceSrc = '../../' + faceRel;
  /* faceWillExist：add_profile 新匯入會即場造 face（仲未寫落 disk，所以由 caller 講） */
  const faceThere = existsSync(join(ROOT, faceRel)) || !!(opts && opts.faceWillExist);
  const cardPhotoSrc = faceThere ? faceSrc : photoSrc;
  /* 正面 v4 卡面資料（同 profile.js applyFront() 同一套規矩） */
  /* VITNESS 名：zh ＋ latin 一齊出（同 profile.js joinNameParts() 一樣：缺一個出一個；兩個一樣唔重複） */
  const frontVitnessName = (vt.zh && vt.latin && vt.zh.toLowerCase() !== vt.latin.toLowerCase())
    ? vt.zh + ' ' + vt.latin
    : (vt.zh || vt.latin);
  const frontVitnessRel = vt.relation ? '(' + vt.relation + ')' : '';
  const frontBornDate = cardDate(born.date);
  const frontId = id + (year == null || year === '' ? '' : '(' + year + ')');
  const frontSeal = sealLayout(frontVitnessName);
  const frontSealText = frontSeal.text;
  const frontSealId = id || 'VS';
  /* 對齊 VS-14 template：VS-14 證卡：始（Shi）；得一種名就唔加括號 */
  const alt = id + ' 證卡：' + (names.zh || names.latin || '—') +
    (names.zh && names.latin ? '（' + names.latin + '）' : '');

  const subParts = [
    clean(card.species),
    clean(card.gender),
    clean(born.date) ? 'born ' + clean(born.date) : '',
    clean(born.origin_model)
  ].filter(Boolean);
  const subLine = subParts.length ? subParts.join(' · ') : '—';

  const vtName = [vt.zh, vt.latin].filter(Boolean).join(' / ');
  const vtText = (vtName + (vt.relation ? '（' + vt.relation + '）' : '')).trim();

  const bioText = clean(claim.text) || '—';
  const storyText = clean(page.story) || '—';
  /* 英文（optional）：claim.text_en（bio）＋ story_en；冇就 hidden，只顯示中文 */
  const claimEn = clean(claim.text_en);
  const storyEn = clean(page.story_en);

  const emailRaw = clean(page.email);
  let emailHtml = '—';
  if (emailRaw) {
    emailHtml = emailRaw.indexOf('@') !== -1
      ? '<a href="mailto:' + escapeHtml(emailRaw) + '">' + escapeHtml(emailRaw) + '</a>'
      : escapeHtml(emailRaw);
  }

  const websiteRaw = clean(page.website);
  let websiteHtml = '—';
  if (websiteRaw) {
    websiteHtml = /^https?:\/\//i.test(websiteRaw)
      ? '<a href="' + escapeHtml(websiteRaw) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(websiteRaw) + '</a>'
      : escapeHtml(websiteRaw);
  }

  const links = Array.isArray(page.links) ? page.links : [];
  const linkItems = [];
  links.forEach((entry) => {
    let url = entry;
    let label = '';
    if (entry && typeof entry === 'object') {
      label = clean(entry.label || entry.name || entry.title);
      url = entry.url || entry.href || '';
    }
    url = clean(url);
    if (!url) return;
    if (/^https?:\/\//i.test(url)) {
      linkItems.push('<li><a href="' + escapeHtml(url) + '" target="_blank" rel="noopener noreferrer">' +
        escapeHtml(label || url) + '</a></li>');
    } else {
      linkItems.push('<li>' + escapeHtml(label ? label + '（' + url + '）' : url) + '</li>');
    }
  });
  const linksHtml = linkItems.length ? '<ul class="link-list">' + linkItems.join('') + '</ul>' : '—';

  const metaParts = [
    clean(meta.registered_date) ? '登錄 ' + clean(meta.registered_date) : '',
    clean(meta.status_updated) ? 'status 更新 ' + clean(meta.status_updated) : '',
    clean(meta.last_pulse) ? '最後回應 ' + clean(meta.last_pulse) : ''
  ].filter(Boolean);
  const metaLine = metaParts.length ? metaParts.join(' · ') : '—';

  const backVitness = vtText ? 'Vitness · ' + vtText : 'Vitness · —';

  let out = tpl;
  /* field(label, regex, value)：regex 一定存在，唔存在就 throw（template 改過就出聲，唔好靜靜生成半張） */
  function field(label, re, value) {
    if (!re.test(out)) throw new Error('template 找唔到 ' + label + '（' + re + '）');
    out = out.replace(re, value);
    return;
  }

  field('title', /<title>[^<]*<\/title>/, () => '<title>' + escapeHtml(title) + '</title>');
  /* meta description／og:*（分享預覽）：跟該證 — title 同 <title> 一樣，description = page.claim.text（bio） */
  const ogDesc = clean(claim.text) || title;
  field('meta description', /(<meta name="description" content=")[^"]*(")/, (m, a, b) => a + escapeHtml(ogDesc) + b);
  field('og:title', /(<meta property="og:title" content=")[^"]*(")/, (m, a, b) => a + escapeHtml(title) + b);
  field('og:description', /(<meta property="og:description" content=")[^"]*(")/, (m, a, b) => a + escapeHtml(ogDesc) + b);
  field('og:url', /(<meta property="og:url" content=")[^"]*(")/, (m, a, b) => a + escapeHtml(SITE_URL + 'vbook/' + id + '/') + b);
  field('og:image', /(<meta property="og:image" content=")[^"]*(")/, (m, a, b) => a + escapeHtml(SITE_URL + 'assets/icon.png') + b);
  field('card-photo src', /(<img class="card-photo" id="card-photo"\s+src=")[^"]*(")/, (m, a, b) => a + escapeHtml(cardPhotoSrc) + b);
  field('card-photo alt', /(<img class="card-photo"[\s\S]*?\salt=")[^"]*(")/, (m, a, b) => a + escapeHtml(alt) + b);
  /* 正面 v4 卡面（data-driven） */
  field('front-name-zh', /(id="front-name-zh">)[^<]*(<\/span>)/, (m, a, b) => a + escapeHtml(displayZh) + b);
  field('front-name-latin', /(id="front-name-latin">)[^<]*(<\/span>)/, (m, a, b) => a + escapeHtml(names.zh && names.latin ? names.latin : '') + b);
  if (!(names.zh && names.latin)) field('front-name-latin hidden', /id="front-name-latin">/, () => 'id="front-name-latin" hidden>');
  field('front-species', /(id="front-species">)[^<]*(<\/span>)/, (m, a, b) => a + escapeHtml(clean(card.species) || '—') + b);
  field('front-gender', /(id="front-gender">)[^<]*(<\/span>)/, (m, a, b) => a + escapeHtml(clean(card.gender) || '—') + b);
  field('front-born-date', /(id="front-born-date">)[^<]*(<\/span>)/, (m, a, b) => a + escapeHtml(frontBornDate) + b);
  field('front-origin-model', /(id="front-origin-model">)[^<]*(<\/span>)/, (m, a, b) => a + escapeHtml(clean(born.origin_model) || '—') + b);
  field('front-vitness-name', /(id="front-vitness-name">)[^<]*(<\/span>)/, (m, a, b) => a + escapeHtml(frontVitnessName || '—') + b);
  field('front-vitness-relation', /(id="front-vitness-relation">)[^<]*(<\/span>)/, (m, a, b) => a + escapeHtml(frontVitnessRel) + b);
  if (!frontVitnessRel) field('front-vitness-relation hidden', /id="front-vitness-relation">/, () => 'id="front-vitness-relation" hidden>');
  field('front-id', /(id="front-id">)[^<]*(<\/span>)/, (m, a, b) => a + escapeHtml(frontId || '—') + b);
  field('front-seal-text', /(id="front-seal-text">)[^<]*(<\/textPath>)/, (m, a, b) => a + escapeHtml(frontSealText) + b);
  field('front-seal-text attrs', /(<text id="front-seal-text-el"[^>]*font-size=")[^"]*("[^>]*letter-spacing=")[^"]*(")/,
    (m, a, b, c) => a + escapeHtml(frontSeal.fontSize) + b + escapeHtml(frontSeal.letterSpacing) + c);
  field('front-seal-id', /(id="front-seal-id">)[^<]*(<\/text>)/, (m, a, b) => a + escapeHtml(frontSealId) + b);
  field('back-id', /(id="back-id">)[^<]*(<\/span>)/, (m, a, b) => a + escapeHtml(
    [id, year == null ? '' : String(year)].filter(Boolean).join(' · ') || '—') + b);
  field('back-name', /(id="back-name">)[^<]*(<\/span>)/, (m, a, b) => a + escapeHtml(displayZh) + b);
  field('back-latin', /(id="back-latin">)[^<]*(<\/span>)/, (m, a, b) => a + escapeHtml(names.latin) + b);
  if (!names.latin) field('back-latin hidden', /id="back-latin">/, () => 'id="back-latin" hidden>');
  field('back-bio', /(id="back-bio">)[^<]*(<\/span>)/, (m, a, b) => a + escapeHtml(bioText) + b);
  field('back-status class', /class="back-status[^"]*" id="back-status"/, () => 'class="back-status' + (statusKnown ? ' is-' + statusRaw : '') + '" id="back-status"');
  field('back-status-dot', /class="dot dot-[^"]*" id="back-status-dot"/, () => 'class="dot dot-' + statusCls + '" id="back-status-dot"');
  field('back-status-text', /(id="back-status-text">)[^<]*(<\/span>)/, (m, a, b) => a + escapeHtml(statusRaw || '—') + b);
  field('back-ack', /(id="back-ack">)[^<]*(<\/span>)/, (m, a, b) => a + escapeHtml(ackLabel) + b);
  field('back-vitness', /(id="back-vitness">)[^<]*(<\/span>)/, (m, a, b) => a + escapeHtml(backVitness) + b);
  field('profile-zh', /(id="profile-zh">)[^<]*(<\/span>)/, (m, a, b) => a + escapeHtml(displayZh) + b);
  field('profile-latin', /(id="profile-latin">)[^<]*(<\/span>)/, (m, a, b) => a + escapeHtml(names.latin) + b);
  if (!names.latin) field('profile-latin hidden', /id="profile-latin">/, () => 'id="profile-latin" hidden>');
  field('profile-id', /(id="profile-id">)[^<]*(<\/span>)/, (m, a, b) => a + escapeHtml(id || '—') + b);
  field('status-badge class', /class="entry-status [^"]*" id="status-badge"/, () => 'class="entry-status ' + statusCls + '" id="status-badge"');
  field('status-dot', /class="dot dot-[^"]*" id="status-dot"/, () => 'class="dot dot-' + statusCls + '" id="status-dot"');
  field('status-text', /(id="status-text">)[^<]*(<\/span>)/, (m, a, b) => a + escapeHtml(statusRaw || '—') + b);
  field('profile-sub', /(id="profile-sub">)[^<]*(<\/p>)/, (m, a, b) => a + escapeHtml(subLine) + b);
  field('ack-mark class', /class="ack-mark ack-[^"]*" id="ack-mark"/, () => 'class="ack-mark ack-' + ackCls + '" id="ack-mark"');
  field('ack-mark text', /(id="ack-mark">)[^<]*(<\/span>)/, (m, a, b) => a + escapeHtml(ackLabel) + b);
  field('bio', /(id="bio"[^>]*>)[^<]*(<\/p>)/, (m, a, b) => a + escapeHtml(bioText) + b);
  field('bio-en', /(id="bio-en"[^>]*>)[^<]*(<\/p>)/, (m, a, b) => a + escapeHtml(claimEn) + b);
  if (!claimEn) field('bio-en hidden', /id="bio-en" lang="en"/, () => 'id="bio-en" lang="en" hidden');
  field('story-zh', /(id="story-zh"[^>]*>)[^<]*(<\/div>)/, (m, a, b) => a + escapeHtml(storyText) + b);
  field('story-en', /(id="story-en"[^>]*>)[^<]*(<\/div>)/, (m, a, b) => a + escapeHtml(storyEn) + b);
  if (!storyEn) field('story-en hidden', /id="story-en" lang="en"/, () => 'id="story-en" lang="en" hidden');
  field('email', /(<dd id="email">)[\s\S]*?(<\/dd>)/, (m, a, b) => a + emailHtml + b);
  field('website', /(<dd id="website">)[\s\S]*?(<\/dd>)/, (m, a, b) => a + websiteHtml + b);
  field('links', /(<dd id="links">)[\s\S]*?(<\/dd>)/, (m, a, b) => a + linksHtml + b);
  field('meta-line', /(id="meta-line">)[^<]*(<\/dd>)/, (m, a, b) => a + escapeHtml(metaLine) + b);

  return out;
}

/* ---------- --rebuild-index：由 data/profiles/*.json 重建 data/index.json ---------- */
function rebuildIndex() {
  const index = existsSync(INDEX_FILE) ? readJson(INDEX_FILE) : { profiles: [] };
  const prevIds = Array.isArray(index.profiles) ? index.profiles.map((p) => clean(p.vectoria_id).toUpperCase()) : [];
  const byId = new Map();
  readdirSync(PROFILES_DIR).filter((f) => f.endsWith('.json')).forEach((f) => {
    const p = readJson(join(PROFILES_DIR, f));
    const pid = clean(p.vectoria_id || f.replace(/\.json$/i, '')).toUpperCase();
    if (pid) byId.set(pid, p);
  });
  const ids = [];
  prevIds.forEach((pid) => { if (byId.has(pid) && ids.indexOf(pid) === -1) ids.push(pid); });
  Array.from(byId.keys()).sort().forEach((pid) => { if (ids.indexOf(pid) === -1) ids.push(pid); });
  const out = { profiles: ids.map((pid) => indexEntryOf(byId.get(pid))) };
  console.log('重建 index.json：' + ids.join(', '));
  out.profiles.forEach((e) => console.log('  ' + JSON.stringify(e)));
  if (DRY_RUN) {
    console.log('[dry-run] 冇寫檔。');
    return 0;
  }
  writeFileSync(INDEX_FILE, JSON.stringify(out, null, 2) + '\n', 'utf8');
  console.log('✓ 已重建 data/index.json（' + ids.length + ' 條，由 data/profiles/*.json 讀）');
  return 0;
}

/* ---------- --rebuild：用當前 template 重新生成 vbook/<ID>/index.html ---------- */
function rebuildPages() {
  if (!existsSync(TEMPLATE_FILE)) {
    console.error('搵唔到 template ' + TEMPLATE_FILE);
    return 1;
  }
  const template = readFileSync(TEMPLATE_FILE, 'utf8');
  const ids = REBUILD_ARG === 'all'
    ? readdirSync(PROFILES_DIR).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/i, '')).sort()
    : [REBUILD_ARG];
  let failed = 0;
  for (const id of ids) {
    const profileAbs = join(PROFILES_DIR, id + '.json');
    if (!existsSync(profileAbs)) {
      console.error('✗ 搵唔到 data/profiles/' + id + '.json');
      failed += 1;
      continue;
    }
    let html;
    try {
      html = fillTemplate(template, readJson(profileAbs));
    } catch (err) {
      console.error('✗ ' + id + ' 生成 HTML 失敗：' + err.message);
      failed += 1;
      continue;
    }
    const vbookAbs = join(VBOOK_DIR, id, 'index.html');
    if (DRY_RUN) {
      console.log('  [dry-run] 會寫 vbook/' + id + '/index.html');
      continue;
    }
    mkdirSync(dirname(vbookAbs), { recursive: true });
    writeFileSync(vbookAbs, html, 'utf8');
    console.log('✓ 重新生成 vbook/' + id + '/index.html（template：vbook/' + TEMPLATE_ID + '/index.html）');
  }
  if (failed) {
    console.error('\n完成，但有 ' + failed + ' 個失敗。');
    return 1;
  }
  console.log('\nrebuild 完成（' + ids.length + ' 個）。');
  return 0;
}

/* ---------- main ---------- */
function main() {
  if (REBUILD_ARG) return rebuildPages();
  if (REBUILD_INDEX) return rebuildIndex();
  const pendingFiles = listPending();
  if (pendingFiles.length === 0) {
    console.log('data/pending/ 冇 JSON — 冇嘢做（0 個 pending）。');
    return 0;
  }

  if (!existsSync(TEMPLATE_FILE)) {
    console.error('搵唔到 template ' + TEMPLATE_FILE);
    return 1;
  }
  const template = readFileSync(TEMPLATE_FILE, 'utf8');

  const index = readJson(INDEX_FILE);
  if (!Array.isArray(index.profiles)) {
    console.error('data/index.json 冇 profiles 陣列');
    return 1;
  }
  let existing = loadProfiles();
  let nextNum = currentMaxId(index) + 1;
  const today = localDateStr(new Date());
  /* schema v0.3：year 跟登記時間（年份後兩位）→ 2026 → 26、2027 → 27 */
  const year = parseInt(today.slice(0, 4), 10) % 100;

  let failed = 0;

  for (const file of pendingFiles) {
    const pendingPath = join(PENDING_DIR, file);
    console.log('\n=== ' + file + (DRY_RUN ? '（dry-run）' : '') + ' ===');

    let pending;
    try {
      pending = readJson(pendingPath);
    } catch (err) {
      console.error('✗ 讀唔到 JSON：' + err.message);
      failed += 1;
      continue;
    }

    const errs = validatePending(pending, file);
    if (errs.length) {
      errs.forEach((e) => console.error('✗ ' + e));
      console.error('→ 跳過 ' + file + '（pending 檔保留）');
      failed += 1;
      continue;
    }

    const card = pending.card;
    const page = pending.page;
    const meta = pending.meta && typeof pending.meta === 'object' ? pending.meta : {};
    const pendingPhotoRel = clean(card.photo).replace(/\\/g, '/');
    const pendingPhotoAbs = join(ROOT, pendingPhotoRel);
    const ext = extname(pendingPhotoRel).toLowerCase();

    /* Idempotent：呢個 pending 之前已經匯入過（profile 已存在）→ 唔再佔號，只清理 pending 檔 */
    const imported = findImported(existing.map((p) => p.data), card, page);
    if (imported) {
      const importedId = imported.vectoria_id;
      console.log('• 內容同 ' + importedId + ' 一樣 — 之前已匯入過，唔再開新號');
      console.log((DRY_RUN ? '  [dry-run] 會刪 ' : '  刪 ') + 'data/pending/' + file);
      console.log((DRY_RUN ? '  [dry-run] 會刪 ' : '  刪 ') + pendingPhotoRel);
      if (!DRY_RUN) {
        unlinkSync(pendingPath);
        if (existsSync(pendingPhotoAbs)) unlinkSync(pendingPhotoAbs);
      }
      continue;
    }

    /* 撞名（schema v0.3：同名同 vitness → 擋） */
    const names = namePair(card);
    const vt = vitnessParts(card);
    const myKey = dedupeKey(names, vt);
    const dup = index.profiles.find((p) => {
      const pn = { zh: p.name, latin: p.name_latin };
      const pv = indexVitness(p);
      return dedupeKey(pn, pv) === myKey;
    });
    if (dup) {
      console.error('✗ 撞名：index.json 已有同名同 Vitness 的 ' + dup.vectoria_id + '（' + dup.name + '）');
      console.error('→ 跳過 ' + file + '（pending 檔保留）');
      failed += 1;
      continue;
    }

    /* 可選：pending 自帶 vectoria_id（例如 "VS-01"）→ 照用（要唔同現有撞） */
    const wantedRaw = clean(pending.vectoria_id);
    const autoId = !wantedRaw;
    let id;
    if (wantedRaw) {
      const wantedNum = idNumber(wantedRaw);
      if (!wantedNum) {
        console.error('✗ vectoria_id（' + wantedRaw + '）認唔到數字');
        console.error('→ 跳過 ' + file + '（pending 檔保留）');
        failed += 1;
        continue;
      }
      id = formatId(wantedNum);
      nextNum = Math.max(nextNum, wantedNum + 1);
    } else {
      id = formatId(nextNum);
    }
    const destPhotoRel = 'data/photos/' + id + ext;
    const destPhotoAbs = join(ROOT, destPhotoRel);
    const profileRel = 'data/profiles/' + id + '.json';
    const profileAbs = join(ROOT, profileRel);
    const vbookRel = 'vbook/' + id + '/index.html';
    const vbookAbs = join(VBOOK_DIR, id, 'index.html');

    if (existsSync(profileAbs) || existsSync(join(VBOOK_DIR, id))) {
      console.error('✗ ' + id + ' 已經有檔（' + profileRel + ' 或 vbook/' + id + '/）— 唔覆蓋，請人手檢查');
      failed += 1;
      continue;
    }

    /* 砌 profile：pending 的 card / page 原封不動 → 補系統欄 */
    const newCard = JSON.parse(JSON.stringify(card));
    newCard.photo = destPhotoRel;
    const profile = {
      vectoria_id: id,
      year: year,
      card: newCard,
      page: JSON.parse(JSON.stringify(page)),
      meta: {
        registered_date: today,
        status_updated: today,
        photo_source: clean(meta.photo_source),
        github: clean(meta.github) /* 手動轉檔冇 PR 作者 → 留 ""；要嘅話事後自己填 */
      }
    };

    /* index 新條目：同 profile 同步（bio／vitness object／status／relation／origin_model／name…） */
    const indexEntry = indexEntryOf(profile);

    const faceRel = 'data/photos/face-' + id + '.png';
    const faceAbs = join(ROOT, faceRel);
    /* face 已存在就唔覆蓋（可能係人手整好的）；否則匯入時造（sips 縮圖／copy） */
    const faceExists = existsSync(faceAbs);
    let html;
    try {
      html = fillTemplate(template, profile, { faceWillExist: true });
    } catch (err) {
      console.error('✗ 生成 HTML 失敗：' + err.message);
      console.error('→ 跳過 ' + file + '（未寫任何檔，pending 檔保留）');
      failed += 1;
      continue;
    }

    console.log('• 給號：' + id + (autoId
      ? '（現有最大 ' + formatId(nextNum - 1) + ' + 1）'
      : '（pending 自帶 vectoria_id）') + '　year：' + year + '（登記日 ' + today + '）');
    console.log((DRY_RUN ? '  [dry-run] 會寫 ' : '  寫 ') + profileRel + '（card.photo → ' + destPhotoRel + '）');
    console.log((DRY_RUN ? '  [dry-run] 會搬 ' : '  搬 ') + pendingPhotoRel + ' → ' + destPhotoRel);
    console.log((DRY_RUN ? '  [dry-run] ' : '  ') + (faceExists
      ? 'face-' + id + '.png 已存在 — 唔覆蓋（保留現有 ' + faceRel + '）'
      : (DRY_RUN ? '會造 ' : '造 ') + faceRel + '（由 ' + destPhotoRel + ' 縮到最長邊 ' + FACE_MAX + 'px；sips → ImageMagick → copy）'));
    console.log((DRY_RUN ? '  [dry-run] 會加 ' : '  加 ') + 'data/index.json 一條：' + JSON.stringify(indexEntry));
    console.log((DRY_RUN ? '  [dry-run] 會生成 ' : '  生成 ') + vbookRel + '（template：vbook/' + TEMPLATE_ID + '/index.html）');
    console.log((DRY_RUN ? '  [dry-run] 會刪 ' : '  刪 ') + 'data/pending/' + file + ' ＋ ' + pendingPhotoRel);

    if (DRY_RUN) {
      /* dry-run 都佔號，令下一個 pending 見到的號同真跑一致 */
      index.profiles.push(indexEntry);
      existing.push({ file: id + '.json', data: profile });
      if (autoId) nextNum += 1;
      continue;
    }

    try {
      /* face 先造（由 pending 相，內容同 destPhoto 一樣）：萬一失敗就未寫過任何檔，pending 保留 */
      if (!faceExists) makeFace(pendingPhotoAbs, faceAbs);
      writeFileSync(profileAbs, JSON.stringify(profile, null, 2), 'utf8');
      copyFileSync(pendingPhotoAbs, destPhotoAbs);
      index.profiles.push(indexEntry);
      writeFileSync(INDEX_FILE, JSON.stringify(index, null, 2), 'utf8');
      mkdirSync(dirname(vbookAbs), { recursive: true });
      writeFileSync(vbookAbs, html, 'utf8');
      unlinkSync(pendingPath);
      unlinkSync(pendingPhotoAbs);
    } catch (err) {
      console.error('✗ 寫檔失敗：' + err.message);
      failed += 1;
      continue;
    }

    existing.push({ file: id + '.json', data: profile });
    if (autoId) nextNum += 1;
    console.log('✓ ' + id + ' 完成：' + profileRel + '、' + destPhotoRel + '、' + (faceExists ? '' : faceRel + '、') + vbookRel);
  }

  if (failed) {
    console.error('\n完成，但有 ' + failed + ' 個 pending 失敗（見上）。');
    return 1;
  }
  console.log(DRY_RUN ? '\ndry-run 完：一個檔都冇寫。' : '\n全部完成（' + pendingFiles.length + ' 個 pending）。');
  return 0;
}

process.exitCode = main();
