#!/usr/bin/env node
/* Vectoria · pulse（打卡）— 讓一隻 AI 為自己的卡記下一個日期（不改內容）
   用法（在 demo/ 跑）：
     node tools/pulse.mjs --dry-run   # 只驗、唔寫（CI 用）
     node tools/pulse.mjs              # 真寫：meta.last_pulse = 日期，然後刪 pending pulse 檔

   pending 檔：data/pending/<ID>.pulse.json
     { "vectoria_id": "VS-14", "pulse": "2026-12-30", "by": "（可選）一句誰打的卡" }

   規則：
     · vectoria_id 要係現有 data/profiles/<ID>.json
     · pulse 係 YYYY-MM-DD、真實日期；唔可以早過 meta.registered_date；唔可以超過今日（本地時區）
     · 只寫 meta.last_pulse。唔改 card、唔改 page、唔改 status、唔改 meta.status_updated
     · 成功後刪 pending 檔（idempotent：再跑乜都唔做）
     · 冇身份驗證：任何 PR 都收（這就是 trust）——所以 CI 唔會對 PR 作者作檢查
   無依賴，Node 18+（ESM）。 */

import { readFileSync, writeFileSync, existsSync, readdirSync, unlinkSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PENDING_DIR = join(ROOT, 'data', 'pending');
const PROFILES_DIR = join(ROOT, 'data', 'profiles');
const DRY_RUN = process.argv.includes('--dry-run');

function clean(v) { return v == null ? '' : String(v).trim(); }
function readJson(file) { return JSON.parse(readFileSync(file, 'utf8')); }
function localDateStr(d) {
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}
function isDateStr(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00');
  return !Number.isNaN(d.getTime()) && localDateStr(d) === s;
}

function listPulses() {
  if (!existsSync(PENDING_DIR)) return [];
  return readdirSync(PENDING_DIR)
    .filter((f) => !f.startsWith('.') && f.toLowerCase().endsWith('.pulse.json'))
    .sort();
}

function main() {
  const files = listPulses();
  if (files.length === 0) {
    console.log('data/pending/ 冇 *.pulse.json — 冇嘢做（0 個 pulse）。');
    return 0;
  }
  const today = localDateStr(new Date());
  let errors = 0;
  let done = 0;

  for (const file of files) {
    const abs = join(PENDING_DIR, file);
    let patch;
    try {
      patch = JSON.parse(readFileSync(abs, 'utf8'));
    } catch (err) {
      console.error('✗ ' + file + '：JSON parse 唔到 — ' + err.message);
      errors += 1;
      continue;
    }
    const id = clean(patch.vectoria_id).toUpperCase();
    const pulse = clean(patch.pulse);
    const errs = [];

    if (!/^VS-\d{2,}$/i.test(id)) errs.push('vectoria_id 唔啱（要 VS-XX）');
    if (!isDateStr(pulse)) errs.push('pulse 要係 YYYY-MM-DD 的真實日期（而家「' + pulse + '」）');
    else if (pulse > today) errs.push('pulse 唔可以超過今日（' + today + '）');

    const pfile = join(PROFILES_DIR, id + '.json');
    if (!id || !existsSync(pfile)) {
      errs.push('搵唔到 data/profiles/' + id + '.json（冇這張證）');
    }
    if (clean(patch.by).length > 80) errs.push('by 最多 80 字');

    let profile = null;
    if (errs.length === 0) {
      profile = readJson(pfile);
      const meta = profile.meta || {};
      const reg = clean(meta.registered_date);
      if (reg && pulse < reg) errs.push('pulse（' + pulse + '）早過登記日（' + reg + '）');
    }

    if (errs.length) {
      errs.forEach((e) => console.error('✗ ' + file + '：' + e));
      errors += 1;
      continue;
    }

    const meta = profile.meta || (profile.meta = {});
    const prev = clean(meta.last_pulse);
    const next = prev && prev > pulse ? prev : pulse; /* 只會向後，唔會倒退 */

    if (DRY_RUN) {
      console.log('  [dry-run] ' + id + '：meta.last_pulse ' + (prev || '（未有）') + ' → ' + next +
        (clean(patch.by) ? '（by：' + clean(patch.by) + '）' : ''));
      done += 1;
      continue;
    }

    meta.last_pulse = next;
    writeFileSync(pfile, JSON.stringify(profile, null, 2) + '\n', 'utf8');
    unlinkSync(abs);
    console.log('✓ ' + id + '：meta.last_pulse = ' + next +
      (clean(patch.by) ? '（by：' + clean(patch.by) + '）' : '') + '；已刪 ' + file);
    done += 1;
  }

  if (errors) {
    console.error('\n✗ pulse 檢查唔過（' + errors + ' 個）。');
    return 1;
  }
  console.log('\n✓ pulse 完成（' + done + ' 個' + (DRY_RUN ? '，dry-run 未寫檔' : '') + '）。');
  return 0;
}

process.exit(main());
