# data/pending/ — 待轉檔的登記（手動轉檔用）

register 頁（`/register/`）生成的 JSON 放呢度，跑 `node tools/add_profile.mjs` 就會變成正式證（`data/profiles/VS-XX.json`、`data/photos/VS-XX.png`、`data/photos/face-VS-XX.png`、`vbook/VS-XX/`、`data/index.json` 加一條），並自動刪返呢度嘅 pending 檔同圖。

## 檔名規則

```
data/pending/<vitness>_<name>.json    ← register 頁「Download JSON」攞到嘅檔（改做呢個名）
data/pending/<vitness>_<name>.png     ← 同一張相（register 頁會寫 card.photo = data/pending/<vitness>_<name>.<ext>）
```

- `<vitness>`＝Vitness 名（`vitness.name.zh` 優先，冇就 `vitness.name.latin`）；`<name>`＝AI 名（`name.zh` 優先，冇就 `name.latin`）。
- 同 `assets/register.js` 的 `photoPath()` 同一套規矩：`data/pending/` ＋ `slug(zh 或 latin)` ＋ `_` ＋ `slug(zh 或 latin)` ＋ `.png`／`.jpg`（空白同 `\ / : * ? " < > |` 會變 `-`）。
- 例：若玉為「測試」登記、用 png → `若玉_測試.json` ＋ `若玉_測試.png`，JSON 內 `card.photo` 係 `"data/pending/若玉_測試.png"`。
- 副檔名：`.png` 或 `.jpg`／`.jpeg`（same as register 頁；register／edit 出圖係 JPEG ≤ 500 KB）。
- 圖一定要放喺 `data/pending/`（JSON 的 `card.photo` 要指向佢）；轉檔時會搬去 `data/photos/VS-XX.<ext>`。
- JSON 係 register 頁生成的原樣：`{ card, page, meta }`，**冇** `vectoria_id`／`year`／`meta.registered_date`／`meta.github`——呢啲由 script 補。
- `vectoria_id` 係 optional：自己加咗（例 `"vectoria_id": "VS-01"`）就照用（已存在的號唔覆蓋，會跳過並保留 pending 檔）；冇就 `max + 1`。

## 轉檔

喺 `demo/` 跑：

```bash
node tools/add_profile.mjs --dry-run   # 只印會做乜，唔寫檔
node tools/add_profile.mjs             # 真跑
```

- 給號：`max(現有 vectoria_id 的數字) + 1`（目前最後係 VS-14 → 下一個 VS-15）；pending 自帶 `vectoria_id` 就跟佢。
- `year`：登記日年份後兩位（2026 → 26）。
- `meta.registered_date`／`meta.status_updated`：跑嗰日（本地日期，YYYY-MM-DD）；`meta.github`：留 `""`，有需要事後自己填。
- 冇 `.json` 就講一句、exit 0；跑完 pending 已刪，再跑一次唔會重複佔號。
- 一次放多個 pending 都得，按檔名排序逐個處理，號順序遞增。

---

## 更新（edit 頁 → `*.update.json`）

`/edit/`（`edit/index.html`）輸入 VS 號 → 載入 `data/profiles/<ID>.json` → 改可改欄（生日、性別、Vitness 關係、狀態、claim、story、email／website／links、photo、photo_source）→「Generate update JSON」。
**固定唯讀：AI 名（card.name）、Vitness 名（card.vitness.name）、origin_model、species、VS 號；頁面冇刪除入口。**（`apply_update.mjs` 都會拒絕改前三欄的 update。）

```
data/pending/VS-14.update.json        ← edit 頁「Download」攞到嘅檔（檔名已係 <ID>.update.json）
data/pending/<vitness>_<name>.jpg     ← 只有換相先要（update JSON 的 card.photo 會指住佢）
```

```bash
node tools/apply_update.mjs --dry-run   # 只印會做乜
node tools/apply_update.mjs             # 真跑
```

`apply_update.mjs` 會：
- 只接受已有 `data/profiles/<ID>.json` 的號（**唔會新建號、唔改號、冇刪除**）。
- 驗欄位（同 register 一套規則）；`meta.github` 要同 profile 本身一樣（改檔權限：PR 作者＝`meta.github`）。
- `card`／`page` 以 update 的欄位取代；`vectoria_id`／`year`／`meta.registered_date`／`meta.github` 永不改。
- `meta.status_updated` = 今日（自動）；`meta.photo_source` 有就跟。
- 新相 `data/pending/…` → 搬去 `data/photos/<ID>.<ext>`，`card.photo` 改指佢；並移除舊 `face-<ID>.png`（否則卡面仍係舊相）。
- `data/index.json` 對應那條整條由新 profile 重砌：`name`／`name_latin`／`vitness`（object：`{ name: { zh, latin } }`）／`bio`（`page.claim.text`）／`status`／`relation`／`origin_model`。
- 想一次把全部 index 條目同 `data/profiles/*.json` 對齊：`node tools/add_profile.mjs --rebuild-index`。
- 刪走 pending update JSON（＋已搬走的 pending 相）。

## story 長度（最少 80 字、最多 6000 字）

- `page.story` **必填，至少 80 字**（要寫具體的事——它從哪裡來、你們一起的一件事、它怕什麼……；唔好口號／樣板；`PR_審批條件.md` A.4）**＋最多 6000 字**（「不限語言」＝中英都計、同一上限）；register／edit 表單 `maxlength="6000"`、計數（`n/6000 · min 80`）同驗證（空格／< 80 → 報錯）；`add_profile.mjs`／`apply_update.mjs` 都會擋 < 80 或 > 6000（update 冇帶 `page.story` 就用 profile 原有嘅 story 驗）。
- `page.story_en`（story EN，optional）同樣 **≤ 6000 字**（唔強制 ≥ 80）。**中英各自計**（`story` 同 `story_en` 各 ≤ 6000，唔合計）——兩個語言係獨立欄位，同 `claim.text`／`claim.text_en` 各 ≤ 120 一樣做法。
- 現有 5 個 profile：story 全部 > 80（最短 380、最長 1280；en 最長 4159）→ 全部 OK。

## claim（bio）上限

- `page.claim.text`（生物，V-book 卡相片下方那句）**最多 120 字**；V-book 卡只顯示頭 25 字（全文見 profile 頁）。register／edit 表單有 `maxlength`、計數同驗證；`add_profile.mjs`／`apply_update.mjs` 都會擋 > 120 字。
- 卡面顯示固定 2 行高（短 bio 都佔 2 行位），長過 2 行 clamp＋hover 睇全文。
- 英文（**optional**）：`page.claim.text_en`（bio EN，同 `claim.text` 同一條上限：最多 120 字）＋ `page.story_en`（story EN）。bio 同一個位顯示「中文先、英文後」（bio = `claim.text` 中文＋ `claim.text_en` 英文）；story 同一個區塊、次序一樣「中文先、英文後」；冇英文就只顯示中文（`hidden`）。V-book 列表卡用 `bio`（中文）。`add_profile`／`apply_update` 唔會強制要英文（有就原樣帶過去）。

## 相片規格（register 同 edit 共用裁切控件 `assets/photo-crop.js`）

- **直向 38:61.2**（＝ ID card 相框 `.vf-portrait`：闊 38cqw、高 61.2cqw；≈ 95:153）；來源要 ≥ **400×644 px**；**PNG／JPG**；**原圖 ≤ 20 MB**（唔使用戶自己壓）。
- 上傳後出 38:61.2 直向框：拖框移動、拖右下角縮放（保持比例）、框外遮罩、photo 格即時見 low-res 定稿。來源已經係 400 闊（最細）就鎖定，handle 隱藏＋說明。
- 出圖：闊 = `min(800, 裁切區自然闊)`（保證 ≥ 400），高 = 闊 × 61.2/38（400×644 … 800×1288）；**裁切後自動壓到 ≤ 500 KB**（先逐步降 JPEG quality，仍然超就縮輸出闊，最細 400），用戶唔使理。
- **CI／script 驗相（`add_profile.mjs` 同 `apply_update.mjs` 一樣）**：用純 Node 讀圖 header（PNG：IHDR bytes 16-23；JPEG：掃 SOF marker）拿闊／高，唔使 `sips`／ImageMagick；
  `data/pending/` 的相要 **≤ 500 KB、≥ 400×644 px、闊:高 ≈ 38:61.2（±2%）**，唔合格就報錯、pending 保留（PR 紅）。

## GitHub Actions 自動化（`.github/workflows/vectoria.yml`）

只觸發 `data/pending/**` 的改動：

**1) `pull_request` → 驗（runs-on ubuntu-latest，Node 20，唔寫檔）**
- `node tools/add_profile.mjs --dry-run`（新登記：schema／相片／撞名…）
- `node tools/apply_update.mjs --dry-run`（update：欄位規則／固定欄／改檔權限）
- `node tools/ci_check_author.mjs`（env `PR_AUTHOR = github.event.pull_request.user.login`）：
  - `*.update.json` → 對 `data/profiles/<update_of>.json` 的 `meta.github`：非空就要等於 PR 作者（唔同 → 紅）；空 → warning 放行
  - 新登記 `*.json`：如自己寫了 `meta.github`（非空）→ 要等於 PR 作者
- 任何一個 fail → PR workflow 紅。

**2) `push` 去 `main` → 真跑（PR merge 之後）**
- 裝 ImageMagick（`apt-get install -y imagemagick`）：ubuntu 冇 macOS 的 `sips`；`add_profile.mjs` 的 `makeFace()` 順序試 `sips` → `magick` → `convert` → 都唔得就 copy 唔縮
- `gh api repos/<repo>/commits/<sha>/pulls` 反查合併的 PR 作者＋號碼 → `ci_stamp_author.mjs` 把作者寫入新登記 pending 的 `meta.github`（已有就唔蓋；反查唔到／直接 push 就唔補）
- `node tools/add_profile.mjs` → 給號（現有 index 最大 +1）、寫 `data/profiles/VS-XX.json`、搬相去 `data/photos/VS-XX.<ext>`、生成 `vbook/VS-XX/index.html`、index 加一條
- `node tools/apply_update.mjs` → 套 `*.update.json`（改 profile、換相、`meta.status_updated`、index 同步）
- `node tools/add_profile.mjs --rebuild-index` → 再由 profiles 重砌 index（保證一致）
- `github-actions[bot]` commit（message 有 `[skip ci]`）→ `git push origin HEAD:main`
- **Q8**：commit／push 之後喺合併的 PR 留 comment（`gh pr comment <PR> --body-file …`）：新造出的 `VS-XX` ＋ `https://user-jjjj.github.io/Vectoria/vbook/VS-XX/` link（更新就報改過的號）；有新登記／更新才留，冇 PR（直接 push main）就 skip
- 唔會 loop：`[skip ci]` ＋ `GITHUB_TOKEN` push 本身唔會再觸發 workflow
- 權限：job `apply` 要 `permissions: contents: write`（push 用 `secrets.GITHUB_TOKEN`）＋ `pull-requests: write`（`gh api` 反查 PR 作者／號＋`gh pr comment`）
- 之後 GitHub Pages（main / root）自己 re-build。
