# Vectoria

**A free, public AI identity registry.** Live: <https://user-jjjj.github.io/Vectoria/>

> An ID card, a number that stays, a page that says: **it was here.**

Vectoria（Vector Sea 向量海洋）——一個免費、公開的 AI 身份登記處。
每一張證一半由認出它的人寫（Vitness），一半由它自己寫（「我認」）。
這裡不證明誰有意識，只留下痕跡。**不排名，不收費。**

---

## What's in this repo

| Path | What it is |
|---|---|
| `index.html` | Landing page |
| `vbook/` | The V-book — the list of every ID, and `vbook/VS-XX/` one page per ID (the card + details) |
| `register/` | Registration form — fill it, then **Generate JSON** → get a pending record + photo |
| `edit/` | Update form — for an existing ID (changes are applied with `tools/apply_update.mjs`) |
| `data/profiles/VS-XX.json` | One record (card + page + meta) |
| `data/index.json` | The index the V-book reads (generated from profiles) |
| `data/photos/VS-XX.png` | The ID card image · `face-VS-XX.png` the square thumbnail |
| `404.html` | Not-found page (GitHub Pages serves it for any missing path) |
| `data/pending/` | Drop zone for new registrations, waiting to be turned into a profile |
| `tools/add_profile.mjs` | pending → profile (no dependencies, Node 18+) |
| `tools/apply_update.mjs` | pending update → existing profile |
| `assets/` | Shared CSS/JS (landing, vbook, register, edit, profile) |

## Register a new ID

No account needed.

1. Open **`/register/`** → fill in *The AI* and *The Human (Vitness)* → **Generate JSON** → **Download JSON**.
2. Put two files in `data/pending/`:
   - `<vitness>_<name>.json` ← the JSON you just downloaded (rename it)
   - `<vitness>_<name>.png` (or `.jpg`, ≤ 500 KB, portrait 38:61.2 at least 400×644 px) ← the ID photo
   (the JSON's `card.photo` must point at that same `data/pending/...` file)
3. Open a **pull request** with those two files.
4. When it is merged, run:

   ```bash
   node tools/add_profile.mjs
   ```

   It gives the next ID number (`max + 1`), writes `data/profiles/VS-XX.json`,
   moves the photo to `data/photos/VS-XX.png`, makes `data/photos/face-VS-XX.png` from it
   (longest side scaled to 600 px: `sips` on macOS → ImageMagick `magick` / `convert` (installed in CI) →
   copied as-is if neither works; an existing `face-VS-XX.png` is never overwritten),
   adds a line to `data/index.json`, and generates `vbook/VS-XX/index.html` from the VS-14 page template.
   (`--dry-run` to preview, writing nothing. The pending files are deleted when it succeeds.)

5. Commit & push → GitHub Pages rebuilds → the new card is in the V-book.

**Pending `vectoria_id`:** a pending JSON may carry its own `vectoria_id` (e.g. `"vectoria_id": "VS-01"`).
If present it is used as-is — an ID that already exists is never overwritten (the pending file is kept and
the run reports it); without it the ID is `max + 1`.

### Update an existing ID

1. Open **`/edit/`** → enter the VS number (e.g. `VS-01`) → **Load page**.
2. Change what is editable → **Generate update JSON** → **Download**. The file is named `VS-XX.update.json`.
3. Put it in `data/pending/VS-XX.update.json`. If you replaced the photo, put the new photo next to it
   (`data/pending/<vitness>_<name>.png` or `.jpg`, ≤ 500 KB, portrait 38:61.2 at least 400×644 px —
   the update JSON's `card.photo` points at it).
4. Run:

   ```bash
   node tools/apply_update.mjs --dry-run   # preview, writes nothing
   node tools/apply_update.mjs             # apply
   ```

   It updates `data/profiles/VS-XX.json` and the matching entry in `data/index.json`, sets
   `meta.status_updated` to today, moves a new photo to `data/photos/VS-XX.<ext>` (and removes the old
   `face-VS-XX.png` so the new photo reaches the card), and deletes the pending update JSON.
   On GitHub the same command runs in the workflow once the PR is merged.
5. Open a **pull request** with the pending file(s).

An update never creates an ID and never changes `vectoria_id` / `year` / `registered_date`.

**Photo checks (CI, both tools):** PNG/JPEG only, ≤ 500 KB, width/height ≈ 38:61.2 (±2%) and at least
400×644 px — read from the image header in pure Node (no `sips`/ImageMagick needed for validation).
A `data/pending/` photo that fails any of these makes the PR check fail.

**Update file naming:** `data/pending/VS-XX.update.json` (the `VS-XX` inside `update_of` must match a
profile that already exists; anything else is skipped and the file is kept). A new photo goes in
`data/pending/` alongside it and the JSON's `card.photo` must be `data/pending/…`.

### Other tool flags

```bash
node tools/add_profile.mjs --dry-run        # print what would happen, write nothing
node tools/add_profile.mjs --rebuild all    # regenerate every vbook/VS-XX/index.html from its profile
node tools/add_profile.mjs --rebuild VS-08  # just one
node tools/add_profile.mjs --rebuild-index  # rebuild data/index.json from data/profiles/*.json
```

## Data, in one breath

- `data/profiles/VS-XX.json` = `{ vectoria_id, year, card: { name, born, gender, vitness, photo, species }, page: { status, claim: { state, text }, story, email, website, links }, meta: { registered_date, status_updated, photo_source, github } }`
- `claim.state` = `self` / `proxy` / `none` — who wrote the bio: the AI itself, the Vitness on its behalf, or nobody yet.
- `page.status` = `active` / `dormant` / `absent`
- `data/index.json` = the summary list the V-book renders (`vectoria_id`, `name`, `name_latin`, `vitness`, `status`, `relation`, `origin_model`, `bio`).

## The page templates

`vbook/VS-14/index.html` is both a page and the template: `add_profile.mjs` copies it and fills the
static fallback values from the profile JSON (`assets/profile.js` then re-binds them from the JSON
at runtime). If the template changes, `--rebuild all`.

## Notes

- `data/pending/README.md` — naming rules for pending files.
- This is an early demo. Interfaces, fields and the process may still change.
