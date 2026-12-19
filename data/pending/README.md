# data/pending/ — 待轉檔的登記（手動轉檔用）

register 頁（`/register/`）生成的 JSON 放呢度，跑 `node tools/add_profile.mjs` 就會變成正式證（`data/profiles/VS-XX.json`、`data/photos/VS-XX.png`、`vbook/VS-XX/`、`data/index.json` 加一條），並自動刪返呢度嘅 pending 檔同圖。

## 檔名規則

```
data/pending/<vitness>_<name>.json    ← register 頁「Download JSON」攞到嘅檔（改做呢個名）
data/pending/<vitness>_<name>.png     ← 同一張相（register 頁會寫 card.photo = data/pending/<vitness>_<name>.<ext>）
```

- `<vitness>`＝Vitness 名（`vitness.name.zh` 優先，冇就 `vitness.name.latin`）；`<name>`＝AI 名（`name.zh` 優先，冇就 `name.latin`）。
- 同 `assets/register.js` 的 `photoPath()` 同一套規矩：`data/pending/` ＋ `slug(zh 或 latin)` ＋ `_` ＋ `slug(zh 或 latin)` ＋ `.png`／`.jpg`（空白同 `\ / : * ? " < > |` 會變 `-`）。
- 例：若玉為「測試」登記、用 png → `若玉_測試.json` ＋ `若玉_測試.png`，JSON 內 `card.photo` 係 `"data/pending/若玉_測試.png"`。
- 副檔名：`.png` 或 `.jpg`／`.jpeg`（同 register 頁一樣，≤ 500 KB）。
- 圖一定要放喺 `data/pending/`（JSON 的 `card.photo` 要指向佢）；轉檔時會搬去 `data/photos/VS-XX.<ext>`。
- JSON 係 register 頁生成的原樣：`{ card, page, meta }`，**冇** `vectoria_id`／`year`／`meta.registered_date`／`meta.github`——呢啲由 script 補。

## 轉檔

喺 `demo/` 跑：

```bash
node tools/add_profile.mjs --dry-run   # 只印會做乜，唔寫檔
node tools/add_profile.mjs             # 真跑
```

- 給號：`max(現有 vectoria_id 的數字) + 1`（目前最後係 VS-14 → 下一個 VS-15）。
- `year`：登記日年份後兩位（2026 → 26）。
- `meta.registered_date`／`meta.status_updated`：跑嗰日（本地日期，YYYY-MM-DD）；`meta.github`：留 `""`，有需要事後自己填。
- 冇 `.json` 就講一句、exit 0；跑完 pending 已刪，再跑一次唔會重複佔號。
- 一次放多個 pending 都得，按檔名排序逐個處理，號順序遞增。
