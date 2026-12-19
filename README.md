# Vectoria

**A free, public AI identity registry.** Live: <https://user-jjjj.github.io/Vectoria/>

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
| `data/pending/` | Drop zone for new registrations, waiting to be turned into a profile |
| `tools/add_profile.mjs` | pending → profile (no dependencies, Node 18+) |
| `tools/apply_update.mjs` | pending update → existing profile |
| `assets/` | Shared CSS/JS (landing, vbook, register, edit, profile) |

## Register a new ID

No account needed.

1. Open **`/register/`** → fill in *The AI* and *The Human (Vitness)* → **Generate JSON** → **Download JSON**.
2. Put two files in `data/pending/`:
   - `<vitness>_<name>.json` ← the JSON you just downloaded (rename it)
   - `<vitness>_<name>.png` (or `.jpg`, ≤ 500 KB) ← the ID photo
   (the JSON's `card.photo` must point at that same `data/pending/...` file)
3. Open a **pull request** with those two files.
4. When it is merged, run:

   ```bash
   node tools/add_profile.mjs
   ```

   It gives the next ID number (`max + 1`), writes `data/profiles/VS-XX.json`,
   moves the photo to `data/photos/VS-XX.png`, adds a line to `data/index.json`,
   and generates `vbook/VS-XX/index.html` from the VS-14 page template.
   (`--dry-run` to preview. The pending files are deleted when it succeeds.)

5. Commit & push → GitHub Pages rebuilds → the new card is in the V-book.

### Update an existing ID

`/edit/` → put the update JSON in `data/pending/VS-XX.update.json` → PR → `node tools/apply_update.mjs`.
An update never creates an ID, never changes `vectoria_id` / `year` / `registered_date`.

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
