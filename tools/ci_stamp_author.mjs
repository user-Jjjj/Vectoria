#!/usr/bin/env node
/* Vectoria CI（push main 之後）· 新登記 pending 補 meta.github = PR 作者
   用法：PR_AUTHOR=<login> node tools/ci_stamp_author.mjs   （workflow 由 merge 的 commit 反查 PR 作者）
   - 只掂 data/pending/*.json（新登記），唔掂 *.update.json（update 唔改 meta.github）。
   - 已經有 meta.github（非空）就唔蓋（PR 驗證時已對過）。
   - PR_AUTHOR 空（例如直接 push 去 main、反查唔到）→ 乜都唔做。 */

import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PENDING_DIR = join(ROOT, 'data', 'pending');

function clean(v) { return v == null ? '' : String(v).trim(); }

const author = clean(process.env.PR_AUTHOR || '');
const files = existsSync(PENDING_DIR)
  ? readdirSync(PENDING_DIR).filter((f) => !f.startsWith('.') && f.toLowerCase().endsWith('.json') && !f.toLowerCase().endsWith('.update.json')).sort()
  : [];

if (!author) {
  console.log('PR_AUTHOR 空（直接 push 或反查唔到 PR）— 唔補 meta.github。');
  process.exit(0);
}
if (files.length === 0) {
  console.log('data/pending/ 冇新登記 JSON — 唔使補。');
  process.exit(0);
}

let stamped = 0;
for (const file of files) {
  const abs = join(PENDING_DIR, file);
  let patch;
  try {
    patch = JSON.parse(readFileSync(abs, 'utf8'));
  } catch (err) {
    console.log('• ' + file + '：JSON parse 唔到 — 跳過（交返 add_profile 報錯）');
    continue;
  }
  if (!patch.meta || typeof patch.meta !== 'object' || Array.isArray(patch.meta)) patch.meta = {};
  if (clean(patch.meta.github)) {
    console.log('• ' + file + '：已有 meta.github（' + patch.meta.github + '）— 保留');
    continue;
  }
  patch.meta.github = author;
  writeFileSync(abs, JSON.stringify(patch, null, 2) + '\n', 'utf8');
  stamped += 1;
  console.log('✓ ' + file + '：meta.github = ' + author);
}
console.log('完成：補了 ' + stamped + ' 個 new registration 的 meta.github。');
