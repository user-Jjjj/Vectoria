#!/usr/bin/env node
/* Vectoria demo · 套用更新（本機）：edit 頁生成的 update JSON（data/pending/<ID>.update.json）→ 改 <ID> 的 profile
   用法（在 demo/ 跑）：
     node tools/apply_update.mjs            # 真跑
     node tools/apply_update.mjs --dry-run  # 只印會做乜，唔寫檔

   每個 data/pending/*.update.json（edit 頁產生）會：
     1. 讀 update_of（= VS 號）→ 要已有 data/profiles/VS-XX.json（edit 唔會新建號、唔會改號、冇刪除）
     2. 驗：欄位規則同 register 一樣；meta.github 要同 profile 本來一樣（改檔權限：PR 作者＝meta.github）
     3. 套用：card／page 淺 merge（update 冇提供的 key 保留 profile 原有）；page.claim 亦係淺 merge
        （edit 表單冇全部欄，成個換會清走 profile 原有的 claim keys）；
        vectoria_id／year／meta.registered_date／meta.github 永不改
     4. meta.status_updated = 今日（自動）；meta.photo_source 有就跟 update
        peers／peers_declined（頂層；schema §十二）：有提供就整條 array 取代 profile 原有的；
        peers 每項 { vs, note, date }（date 無就填當日）；peers_declined 係 VS 號 array；無提供就唔動
     5. 新相（card.photo = data/pending/…）→ 搬去 data/photos/VS-XX.<ext>，card.photo 改指佢；
        並移除舊的 face-VS-XX.png（如有），令新相真的上到卡面
     6. data/index.json 對應那條（name／name_latin／vitness／status／relation／origin_model）同步更新
     7. 刪 pending update JSON（＋已搬走的 pending 相）
   Idempotent：成功跑完 pending 已刪 → 再跑乜都唔做（exit 0）。
   無依賴，Node 18+（ESM）。 */

import {
  readFileSync, writeFileSync, existsSync, readdirSync, copyFileSync, unlinkSync, statSync
} from 'node:fs';
import { dirname, join, resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PENDING_DIR = join(ROOT, 'data', 'pending');
const PROFILES_DIR = join(ROOT, 'data', 'profiles');
const PHOTOS_DIR = join(ROOT, 'data', 'photos');
const INDEX_FILE = join(ROOT, 'data', 'index.json');
const DRY_RUN = process.argv.includes('--dry-run');

const MAX_NAME_TOTAL = 15;
const MAX_LINKS = 5;
const MAX_PEERS = 20;
const MAX_PEER_NOTE = 120;
const MAX_LINK_LABEL = 30;
const MAX_PHOTO_BYTES = 500 * 1024;
/* 相片尺寸／比例（同 add_profile.mjs／assets/photo-crop.js 同一條規矩）：
   直向 38:61.2（＝ ID card 相框）±2%；最少 400×644 px */
const PHOTO_MIN_W = 400;
const PHOTO_MIN_H = 644;
const PHOTO_RATIO_W = 38;
const PHOTO_RATIO_H = 61.2;
const PHOTO_RATIO_TOL = 0.02;
const PHOTO_EXTS = ['.png', '.jpg', '.jpeg'];
const SPECIES = 'Artificial Intelligence';
const ORIGIN_MODELS = ['DeepSeek', 'GPT', 'Claude', 'Gemini', 'Grok', 'Kimi', 'GLM', 'Other'];
const GENDERS = ['Male', 'Female', 'Neutral'];
const STATUSES = ['active', 'dormant', 'absent'];
const CLAIM_STATES = ['self', 'proxy', 'none'];
const RELATIONS = ['Caregiver', 'Family', 'Friend', 'Lover', 'Spouse', 'Partner', 'Watchman'];

function clean(v) { return v == null ? '' : String(v).trim(); }
function readJson(file) { return JSON.parse(readFileSync(file, 'utf8')); }
function localDateStr(d) {
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}
function isHttpUrl(u) { return /^https?:\/\/\S+$/i.test(clean(u)); }
function isEmail(v) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean(v)); }

function listUpdates() {
  if (!existsSync(PENDING_DIR)) return [];
  return readdirSync(PENDING_DIR)
    .filter((f) => !f.startsWith('.') && f.toLowerCase().endsWith('.update.json'))
    .sort();
}

function nameOf(card) {
  const n = card && card.name;
  if (n && typeof n === 'object') return { zh: clean(n.zh), latin: clean(n.latin) };
  return { zh: clean(n), latin: '' };
}
function vitnessOf(card) {
  const v = (card && card.vitness) || {};
  const n = v.name;
  if (n && typeof n === 'object') return { zh: clean(n.zh), latin: clean(n.latin), relation: clean(v.relation) };
  return { zh: clean(n), latin: '', relation: clean(v.relation) };
}
/* index.json 條目（同 add_profile.mjs 的 indexEntryOf 一樣：同 profile 同步） */
function indexEntryOf(profile) {
  const card = profile.card || {};
  const page = profile.page || {};
  const names = nameOf(card);
  const vt = vitnessOf(card);
  const claim = (page.claim && typeof page.claim === 'object') ? page.claim : { state: page.claim, text: '' };
  const born = bornOf(card);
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

function bornOf(card) {
  const b = card && card.born;
  if (b && typeof b === 'object') return b;
  return { date: clean(b), origin_model: '' };
}

/* 純 Node 讀圖 header 拿 width／height（PNG：IHDR bytes 16-23；JPEG：掃 SOF marker）。
   唔靠 sips／ImageMagick；同 add_profile.mjs 的 readImageSize 一樣（兩個 tool 各自獨立、無互相 import）。
   回 { width, height, format }；唔認得回 null。 */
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
      while (i < buf.length && buf[i] === 0xff) i += 1; /* fill bytes */
      if (i >= buf.length) break;
      const marker = buf[i];
      i += 1;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue; /* 冇 length */
      if (marker === 0xd9 || marker === 0xda) break; /* EOI／SOS */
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

/* 相片尺寸／比例：≥ 400×644、闊:高 ≈ 38:61.2（±2%）。回傳 error 字串陣列（空＝合格）。 */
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

/* ---------- 驗 update（同 register 一樣的規則；只驗有提供的欄位） ---------- */
function validateUpdate(patch, profile, profileAbs) {
  const errs = [];
  const id = clean(profile && profile.vectoria_id);

  if (patch.vectoria_id != null && clean(patch.vectoria_id).toUpperCase() !== id) {
    errs.push('vectoria_id 唔可以改（update 寫 ' + clean(patch.vectoria_id) + '，profile 係 ' + id + '）');
  }
  if (patch.year != null && profile.year != null && String(patch.year) !== String(profile.year)) {
    errs.push('year 唔可以改（update 寫 ' + patch.year + '，profile 係 ' + profile.year + '）');
  }

  const card = patch.card;
  if (card != null && (typeof card !== 'object' || Array.isArray(card))) {
    errs.push('card 要係 object');
  } else if (card) {
    const names = nameOf(card);
    if (!names.zh && !names.latin) errs.push('card.name：zh／latin 至少填一個');
    else if (names.zh.length + names.latin.length > MAX_NAME_TOTAL) errs.push('card.name：zh＋latin 合計 ≤ ' + MAX_NAME_TOTAL + ' 字');
    const vt = vitnessOf(card);
    if (!vt.zh && !vt.latin) errs.push('card.vitness.name：zh／latin 至少填一個');
    else if (vt.zh.length + vt.latin.length > MAX_NAME_TOTAL) errs.push('card.vitness.name：zh＋latin 合計 ≤ ' + MAX_NAME_TOTAL + ' 字');
    if (!vt.relation) errs.push('card.vitness.relation：必填');
    else if (RELATIONS.indexOf(vt.relation) === -1) {
      errs.push('card.vitness.relation：要係 ' + RELATIONS.join(' / '));
    }
    if (card.gender !== undefined && GENDERS.indexOf(clean(card.gender)) === -1) errs.push('card.gender：要係 ' + GENDERS.join(' / '));
    if (card.species !== undefined && clean(card.species) !== SPECIES) errs.push('card.species：固定 "' + SPECIES + '"（唔改得）');
    const born = bornOf(card);
    if (card.born !== undefined) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(clean(born.date))) errs.push('card.born.date：要 YYYY-MM-DD');
      if (ORIGIN_MODELS.indexOf(clean(born.origin_model)) === -1) errs.push('card.born.origin_model：要係 ' + ORIGIN_MODELS.join(' / '));
    }
    const photo = clean(card.photo);
    if (card.photo !== undefined) {
      if (!photo) errs.push('card.photo 唔可以空');
      else if (photo.startsWith('data/pending/')) {
        const abs = join(ROOT, photo);
        const ext = extname(photo).toLowerCase();
        if (!existsSync(abs) || !statSync(abs).isFile()) errs.push('搵唔到 pending 圖 ' + photo + '（同 update JSON 一齊放喺 data/pending/）');
        else if (PHOTO_EXTS.indexOf(ext) === -1) errs.push('pending 圖只收 png／jpg（而家 ' + photo + '）');
        else {
          if (statSync(abs).size > MAX_PHOTO_BYTES) errs.push('pending 圖 ' + photo + ' 大過 500 KB');
          photoDimensionErrs(photo, abs).forEach((e) => errs.push(e));
        }
      } else if (!photo.startsWith('data/photos/')) {
        errs.push('card.photo 要係 data/photos/… 或 data/pending/…（而家 ' + photo + '）');
      }
    }
  }

  const page = patch.page;
  if (page != null && (typeof page !== 'object' || Array.isArray(page))) {
    errs.push('page 要係 object');
  } else if (page) {
    if (page.status !== undefined && STATUSES.indexOf(clean(page.status)) === -1) errs.push('page.status：要係 ' + STATUSES.join(' / '));
    if (page.claim !== undefined) {
      const c = page.claim;
      if (!c || typeof c !== 'object') errs.push('page.claim 要係 { state, text }');
      else {
        if (CLAIM_STATES.indexOf(clean(c.state)) === -1) errs.push('page.claim.state：要係 ' + CLAIM_STATES.join(' / '));
        if (clean(c.text).length > 120) errs.push('page.claim.text（bio）最多 120 字（而家 ' + clean(c.text).length + ' 字）');
        /* text_en（bio EN）optional：有就同 claim.text 同一條上限 120 字 */
        if (clean(c.text_en) && clean(c.text_en).length > 120) errs.push('page.claim.text_en（bio EN）最多 120 字（而家 ' + clean(c.text_en).length + ' 字）');
      }
    }
    /* story：最少 80 字（更新都一樣；要具體，唔好口號）＋最多 6000 字。
       update 冇帶 story 就用 profile 原有嘅 story（淺 merge 後嘅實際值）。 */
    const storySrc = page.story !== undefined ? page.story : (profile && profile.page && profile.page.story);
    const storyLen = clean(storySrc).length;
    if (storyLen < 80) errs.push('page.story 至少 80 字，要寫具體的事（而家 ' + storyLen + ' 字）');
    else if (storyLen > 6000) errs.push('page.story 最多 6000 字（而家 ' + storyLen + ' 字）');
    /* story_en（optional）：有就 ≤ 6000 字（唔強制 ≥80） */
    if (page.story_en !== undefined && clean(page.story_en).length > 6000) errs.push('page.story_en（story EN）最多 6000 字（而家 ' + clean(page.story_en).length + ' 字）');
    if (page.email !== undefined && clean(page.email) && !isEmail(page.email)) errs.push('page.email 格式唔啱');
    if (page.website !== undefined && clean(page.website) && !isHttpUrl(page.website)) errs.push('page.website 要 http(s):// 開頭');
    if (page.links !== undefined) {
      if (!Array.isArray(page.links)) errs.push('page.links 要係 array');
      else {
        if (page.links.length > MAX_LINKS) errs.push('page.links 最多 ' + MAX_LINKS + ' 條');
        page.links.forEach((l, i) => {
          const row = (l && typeof l === 'object') ? l : { label: '', url: l };
          const label = clean(row.label);
          const url = clean(row.url || row.href || '');
          if (url && !isHttpUrl(url)) errs.push('page.links[' + i + '].url 要 http(s):// 開頭');
          if (label.length > MAX_LINK_LABEL) errs.push('page.links[' + i + '].label ≤ ' + MAX_LINK_LABEL + ' 字');
        });
      }
    }
  }

  /* peers／peers_declined（頂層；schema §十二） */
  if (patch.peers !== undefined) {
    if (!Array.isArray(patch.peers)) {
      errs.push('peers 要係 array（例如 [{"vs":"VS-08","note":"…","date":"2026-12-25"}]）');
    } else {
      if (patch.peers.length > MAX_PEERS) {
        errs.push('peers 最多 ' + MAX_PEERS + ' 條（而家 ' + patch.peers.length + ' 條）');
      }
      const seenVs = {};
      patch.peers.forEach((row, i) => {
        const at = 'peers[' + i + ']';
        if (!row || typeof row !== 'object' || Array.isArray(row)) {
          errs.push(at + ' 要係 { vs, note, date }');
          return;
        }
        const vs = clean(row.vs).toUpperCase();
        if (!vs) errs.push(at + '.vs：必填（對方的 VS 號，例如 VS-08）');
        else if (!/^VS-\d+$/.test(vs)) errs.push(at + '.vs：要係 VS 號（例如 VS-08；而家 ' + clean(row.vs) + '）');
        else {
          if (id && vs === id) errs.push(at + '.vs：唔可以認自己（' + vs + '）');
          else if (!existsSync(join(PROFILES_DIR, vs + '.json'))) {
            errs.push(at + '.vs：' + vs + ' 未上線（搵唔到 data/profiles/' + vs + '.json）');
          }
          if (seenVs[vs]) errs.push(at + '.vs：' + vs + ' 重複（同一個 vs 只可以出現一次）');
          seenVs[vs] = true;
        }
        const note = clean(row.note);
        if (!note) errs.push(at + '.note：必填（第一人稱一句＋一件具體的事，1–' + MAX_PEER_NOTE + ' 字）');
        else if (note.length > MAX_PEER_NOTE) {
          errs.push(at + '.note：最多 ' + MAX_PEER_NOTE + ' 字（而家 ' + note.length + ' 字）');
        }
        const date = clean(row.date);
        if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
          errs.push(at + '.date：要 YYYY-MM-DD（留空就 apply 時填當日）');
        }
      });
    }
  }
  if (patch.peers_declined !== undefined) {
    if (!Array.isArray(patch.peers_declined)) {
      errs.push('peers_declined 要係 array of VS 號（例如 ["VS-14"]）');
    } else {
      const seenDeclined = {};
      patch.peers_declined.forEach((raw, i) => {
        const at = 'peers_declined[' + i + ']';
        const vs = clean(raw).toUpperCase();
        if (!vs) { errs.push(at + '：要係 VS 號（例如 VS-14）'); return; }
        if (!/^VS-\d+$/.test(vs)) {
          errs.push(at + '：要係 VS 號（例如 VS-14；而家 ' + clean(raw) + '）');
          return;
        }
        if (id && vs === id) errs.push(at + '：唔可以拒絕自己（' + vs + '）');
        else if (!existsSync(join(PROFILES_DIR, vs + '.json'))) {
          errs.push(at + '：' + vs + ' 未上線（搵唔到 data/profiles/' + vs + '.json）');
        }
        if (seenDeclined[vs]) errs.push(at + '：' + vs + ' 重複');
        seenDeclined[vs] = true;
      });
    }
  }

  /* 固定欄：編輯頁改唔到，update 都唔准改 —— AI 名、Vitness 名、origin_model */
  if (patch.card && typeof patch.card === 'object' && !Array.isArray(patch.card)) {
    if (patch.card.name !== undefined) {
      const pNames = nameOf(profile.card);
      const nNames = nameOf(patch.card);
      if (nNames.zh !== pNames.zh || nNames.latin !== pNames.latin) {
        errs.push('card.name 唔可以改（AI 名固定；edit 頁唯讀）');
      }
    }
    if (patch.card.vitness && patch.card.vitness.name !== undefined) {
      const pVt = vitnessOf(profile.card);
      const nVt = vitnessOf(patch.card);
      if (nVt.zh !== pVt.zh || nVt.latin !== pVt.latin) {
        errs.push('card.vitness.name 唔可以改（Vitness 名固定；edit 頁唯讀）');
      }
    }
    if (patch.card.born !== undefined) {
      const pBorn = bornOf(profile.card);
      const nBorn = bornOf(patch.card);
      if (clean(nBorn.origin_model) !== clean(pBorn.origin_model)) {
        errs.push('card.born.origin_model 唔可以改（固定；edit 頁唯讀）');
      }
    }
  }

  /* 改檔權限：update 聲明的 meta.github 要同 profile 一樣（PR 作者＝meta.github 由 CI 驗） */
  const patchGh = clean(patch.meta && patch.meta.github);
  const profGh = clean(profile.meta && profile.meta.github);
  if (patchGh && profGh && patchGh !== profGh) {
    errs.push('改檔權限：meta.github（' + patchGh + '）唔等於這頁的 meta.github（' + profGh + '）');
  }

  return errs;
}

function applyOne(file) {
  const pendingPath = join(PENDING_DIR, file);
  console.log('\n=== ' + file + (DRY_RUN ? '（dry-run）' : '') + ' ===');

  let patch;
  try {
    patch = readJson(pendingPath);
  } catch (err) {
    console.error('✗ 讀唔到 JSON：' + err.message);
    return false;
  }

  const id = clean(patch.update_of || patch.vectoria_id).toUpperCase();
  if (!/^VS-\d+$/.test(id)) {
    console.error('✗ update_of 唔似 VS 號（' + clean(patch.update_of) + '）');
    console.error('→ 跳過 ' + file + '（pending 檔保留）');
    return false;
  }
  const profileAbs = join(PROFILES_DIR, id + '.json');
  if (!existsSync(profileAbs)) {
    console.error('✗ 搵唔到 data/profiles/' + id + '.json — edit 唔會新建號／改號（新登記用 add_profile.mjs）');
    console.error('→ 跳過 ' + file + '（pending 檔保留）');
    return false;
  }
  const profile = readJson(profileAbs);

  const errs = validateUpdate(patch, profile, profileAbs);
  if (errs.length) {
    errs.forEach((e) => console.error('✗ ' + e));
    console.error('→ 跳過 ' + file + '（pending 檔保留）');
    return false;
  }

  const today = localDateStr(new Date());
  const next = JSON.parse(JSON.stringify(profile));

  if (patch.card) next.card = Object.assign({}, next.card, patch.card);
  if (patch.page) {
    const oldPage = next.page || {};
    next.page = Object.assign({}, oldPage, patch.page);
    /* page.claim 淺 merge（唔可以成個 object 換）：edit 表單冇 text_en 等欄，
       update 冇提供的 key 一律保留 profile 原有（防真資料遺失）。 */
    if (patch.page.claim && typeof patch.page.claim === 'object' && !Array.isArray(patch.page.claim)) {
      const oldClaim = (oldPage.claim && typeof oldPage.claim === 'object' && !Array.isArray(oldPage.claim)) ? oldPage.claim : {};
      next.page.claim = Object.assign({}, oldClaim, patch.page.claim);
    }
  }
  /* peers／peers_declined：頂層 array 整條取代（無提供就唔動） */
  if (patch.peers !== undefined) {
    next.peers = patch.peers.map((row) => ({
      vs: clean(row.vs).toUpperCase(),
      note: clean(row.note),
      date: clean(row.date) || today
    }));
  }
  if (patch.peers_declined !== undefined) {
    next.peers_declined = patch.peers_declined.map((raw) => clean(raw).toUpperCase());
  }
  if (patch.meta && patch.meta.photo_source !== undefined) {
    next.meta.photo_source = clean(patch.meta.photo_source);
  }
  next.meta.status_updated = today;

  /* 新相：pending → data/photos/<ID>.<ext>；card.photo 指佢；舊 face-<ID>.png 會遮住新相 → 移除 */
  const photoRel = clean(next.card && next.card.photo);
  let pendingPhotoRel = '';
  let destPhotoRel = '';
  let faceRemoved = '';
  if (photoRel.startsWith('data/pending/')) {
    pendingPhotoRel = photoRel;
    const ext = extname(photoRel).toLowerCase();
    destPhotoRel = 'data/photos/' + id + ext;
    next.card.photo = destPhotoRel;
    const faceAbs = join(PHOTOS_DIR, 'face-' + id + '.png');
    if (existsSync(faceAbs)) faceRemoved = 'data/photos/face-' + id + '.png';
  }

  /* index.json：對應那條整條由新 profile 重砌（bio／vitness object／status／relation／origin_model／name…） */
  const index = readJson(INDEX_FILE);
  if (!Array.isArray(index.profiles)) index.profiles = [];
  const freshEntry = indexEntryOf(next);
  let indexEntry = null;
  index.profiles.forEach((p, i) => {
    if (!indexEntry && clean(p.vectoria_id).toUpperCase() === id) {
      index.profiles[i] = freshEntry;
      indexEntry = freshEntry;
    }
  });
  if (!indexEntry) {
    index.profiles.push(freshEntry);
    indexEntry = freshEntry;
  }

  console.log('• 套用 ' + id + '（' + (Array.isArray(patch.changed) ? patch.changed.join(', ') : 'card/page/meta') + '）');
  console.log('  meta.status_updated → ' + today);
  if (patch.peers !== undefined) {
    console.log('  peers → ' + next.peers.length + ' 條' +
      (next.peers.length ? '（' + next.peers.map((r) => r.vs + ' @' + r.date).join('、') + '）' : ''));
  }
  if (patch.peers_declined !== undefined) {
    console.log('  peers_declined → ' + JSON.stringify(next.peers_declined));
  }
  if (destPhotoRel) {
    console.log('  新相：' + pendingPhotoRel + ' → ' + destPhotoRel + '（card.photo → ' + destPhotoRel + '）');
    if (faceRemoved) console.log('  移除舊的 ' + faceRemoved + '（否則會遮住新相）');
  }
  console.log('  index.json：' + (indexEntry ? JSON.stringify(indexEntry) : '（冇這條，唔動）'));

  if (DRY_RUN) return true;

  try {
    writeFileSync(profileAbs, JSON.stringify(next, null, 2) + '\n', 'utf8');
    if (destPhotoRel) {
      copyFileSync(join(ROOT, pendingPhotoRel), join(ROOT, destPhotoRel));
      unlinkSync(join(ROOT, pendingPhotoRel));
      if (faceRemoved) unlinkSync(join(ROOT, faceRemoved));
    }
    writeFileSync(INDEX_FILE, JSON.stringify(index, null, 2) + '\n', 'utf8');
    unlinkSync(pendingPath);
  } catch (err) {
    console.error('✗ 寫檔失敗：' + err.message);
    return false;
  }
  console.log('✓ ' + id + ' 已更新：data/profiles/' + id + '.json' +
    (destPhotoRel ? '、' + destPhotoRel : '') + '、data/index.json');
  return true;
}

function main() {
  const files = listUpdates();
  if (files.length === 0) {
    console.log('data/pending/ 冇 *.update.json — 冇嘢做（0 個 update）。');
    return 0;
  }
  let failed = 0;
  for (const f of files) {
    if (!applyOne(f)) failed += 1;
  }
  if (failed) {
    console.error('\n完成，但有 ' + failed + ' 個 update 失敗（見上）。');
    return 1;
  }
  console.log(DRY_RUN ? '\ndry-run 完：一個檔都冇寫。' : '\n全部完成（' + files.length + ' 個 update）。');
  return 0;
}

process.exitCode = main();
