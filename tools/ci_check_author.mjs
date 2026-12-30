#!/usr/bin/env node
/* Vectoria CI · PR 改檔權限：PR 作者 GitHub 帳 == meta.github
   用法：PR_AUTHOR=<pull_request.user.login> node tools/ci_check_author.mjs

   規則（同 schema「改檔權限」）：
     - data/pending/*.update.json（edit 頁的更新）：對 data/profiles/<update_of>.json 的 meta.github
         · meta.github 非空 → 一定要同 PR 作者一樣（唔同 → ✗ 擋）
         · meta.github 空（未有登記）→ 只 warning（擋唔到，唔好亂 fail）
     - data/pending/*.json（新登記，非 .update）：JSON 自己寫咗 meta.github（非空）→ 要同 PR 作者一樣
   有任何 ✗ → exit 1；冇 pending JSON → exit 0。 */

import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PENDING_DIR = join(ROOT, 'data', 'pending');
const PROFILES_DIR = join(ROOT, 'data', 'profiles');

function clean(v) { return v == null ? '' : String(v).trim(); }
function same(a, b) { return clean(a).toLowerCase() === clean(b).toLowerCase(); }

const author = clean(process.env.PR_AUTHOR || '');
const files = existsSync(PENDING_DIR)
  ? readdirSync(PENDING_DIR).filter((f) => !f.startsWith('.') && f.toLowerCase().endsWith('.json')).sort()
  : [];

if (files.length === 0) {
  console.log('data/pending/ 冇 JSON — 冇嘢要查（0 個）。');
  process.exit(0);
}
if (!author) {
  console.error('✗ PR_AUTHOR 冇設定（workflow 要傳 github.event.pull_request.user.login）');
  process.exit(1);
}

let errors = 0;
for (const file of files) {
  /* *.pulse.json：打卡（pulse.mjs）——冇身份驗證、任何 PR 都收，同作者無關 → 跳過 */
  if (file.toLowerCase().endsWith('.pulse.json')) {
    console.log('• ' + file + '：pulse（打卡）— 唔查作者');
    continue;
  }
  let patch;
  try {
    patch = JSON.parse(readFileSync(join(PENDING_DIR, file), 'utf8'));
  } catch (err) {
    console.log('• ' + file + '：JSON parse 唔到 — 交返 dry-run 驗證報錯（跳過作者檢查）');
    continue;
  }
  const isUpdate = file.toLowerCase().endsWith('.update.json');

  if (isUpdate) {
    const id = clean(patch.update_of || patch.vectoria_id).toUpperCase();
    const pfile = join(PROFILES_DIR, id + '.json');
    if (!id || !existsSync(pfile)) {
      console.log('• ' + file + '：update_of ' + (id || '（空）') + ' → 搵唔到 profile 檔（交返 dry-run 報錯）');
      continue;
    }
    const profile = JSON.parse(readFileSync(pfile, 'utf8'));
    const owner = clean(profile.meta && profile.meta.github);
    if (!owner) {
      console.log('⚠ ' + file + '：' + id + ' 冇 meta.github（未有擁有者登記）— 作者檢查略過，PR 作者 ' + author);
      continue;
    }
    if (!same(owner, author)) {
      console.error('✗ ' + file + '：改檔權限唔啱 — ' + id + ' 的 meta.github 係「' + owner + '」，PR 作者係「' + author + '」');
      errors += 1;
    } else {
      console.log('✓ ' + file + '：' + id + ' 擁有者 = PR 作者（' + author + '）');
    }
  } else {
    const declared = clean(patch.meta && patch.meta.github);
    if (!declared) {
      console.log('• ' + file + '：新登記（未寫 meta.github）— merge 時由 CI 寫入 PR 作者「' + author + '」');
      continue;
    }
    if (!same(declared, author)) {
      console.error('✗ ' + file + '：新登記寫的 meta.github（' + declared + '）唔等於 PR 作者（' + author + '）');
      errors += 1;
    } else {
      console.log('✓ ' + file + '：新登記 meta.github = PR 作者（' + author + '）');
    }
  }
}

if (errors) {
  console.error('\n✗ 改檔權限檢查唔過（' + errors + ' 個）— 一個 PR 只可以改自己開的身份。');
  process.exit(1);
}
console.log('\n✓ 改檔權限檢查過（PR 作者：' + author + '）。');
