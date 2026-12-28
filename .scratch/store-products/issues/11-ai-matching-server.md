# 11: AI matching, one batch per call (server)

**What to build:** One call takes up to 10 ingredients that were never searched, lets AI write a Swedish search phrase for each, searches Mathem, lets AI rank the hits, and stores up to 3 suggestions per ingredient. The browser repeats the call until none remain (ticket 15).

Spec: decision 12; "Finding matches", all of it.

- `POST /api/products/find`, body `ingredient_ids` (null: all that are due) and `skip`; answer as in the README's Shared interfaces, plus `with_suggestions`. `stopped` is null, `ai_limit`, `ai_failed`, `unreachable`, `blocked` or `unreadable`. 503 without AI or without Mathem; 409 while another run holds the lock.
- Due: no `products_searched_at`, and not marked No product needed. Accepting by hand sets that date (ticket 05), and a removed default clears it (ticket 12), so nothing else needs checking.
- Two AI calls per batch, through `ai.limited`, with schemas and prompts beside the existing ones in `server/ai/`. A bad answer is not retried: the batch stops with `ai_failed`, and nothing of it is marked as searched.
- Phrases: an ingredient the answer leaves out is searched by its own name.
- Hits: the first 20, without products that already have a match with this ingredient, whatever its status. No hits at all: the ingredient is marked searched, without suggestions.
- Ranking: up to 3 or none per ingredient, plain and in a normal household size first. Drop ids that were not among that ingredient's hits. A suggested conversion is kept only if the units don't meet without it (for the price, the pack's unit or the unit price's is enough), it passes the conversion rules, and it is above 0.
- **Search again:** `POST /api/ingredients/{id}/products/suggest`, body `phrase` (the user's). One search and one ranking call, by the same rules. It replaces the ingredient's earlier suggestions, sets its date, and answers the ingredient, all the hits, and `ranked`. With no AI key, the limit reached or a failed AI call, `ranked` is false with the reason, the hits are still answered, and the stored suggestions stay. Earlier rejected products are among the hits but never suggested. Same 503 (Mathem off) and 409 as above.
- If Mathem fails in the middle, rank and store what was found, then answer with `stopped`. Each ingredient's suggestions and its date are saved together. If only one search can't be read, it goes in `failed` and the batch goes on; if none could, `stopped` is `unreadable`.
- No transaction is open during AI calls or fetches. An ingredient deleted meanwhile is ignored.
- The fake AI answers both prompts from the prompt alone, so that tests and the end-to-end run work with `FakeStore`.
- Hits the server has just fetched itself are newer than a product's last page read. `save_hit` skips products with a `fetched_at`, as a browser's hit may be old: give it a way to say that the hit is fresh, which updates price, availability and names and clears `removed_at`, but leaves nutrition and `fetched_at`.
- `locked_ingredient` doesn't refresh matches the session already loaded: read them after the lock.

Blocked by: 05

Status: done

- [x] Tests with the fake AI and a fake store: unknown ids dropped; rejected products not suggested again; the limit reached before the first and between the two calls; a run continued on a second call; `skip`; two runs at once
- [x] Exactly 2 AI calls for 10 ingredients, and none when nothing is due or every search is empty after the phrases (1 call)
- [x] Search again: exactly 1 AI call; suggestions replaced; each reason for `ranked: false` keeps the old ones and still answers the hits
- [x] A product name holding instructions reaches the model only inside the marked block, and can't change what is stored beyond a ranking

## Comments

**For tickets 14 and 15**
- `remaining` leaves out both `skip` and this answer's `failed`, so a loop that adds `failed` to `skip` ends when it is 0.
- `done` counts the ingredients stored in this call. One that was deleted, accepted by hand or marked No product needed meanwhile is in neither `done` nor `failed`.
- `stopped: unreadable` means that none of the call's searches could be read. So a call for one ingredient, or a last batch of one, gives it for a single bad page. The ids are in `failed` too.
- A batch is taken at random among the due ones, so progress must go by the counts, not by the ingredients' order. An ingredient that always ends the run then can't stop the others for ever. **One gap:** if the AI's answer is always broken by one ingredient, the last batch (10 or fewer due) always holds it, so those left with it are never searched by a run for all. Naming them one at a time in `ingredient_ids`, or Search again, gets past it.
- A search that finds a product the ingredient has accepted saves the new price and clears `removed_at`, also when Search again can't rank.
- A call starts no search after 200 s (`SEARCH_SECONDS`), as Cloud Run stops a request at 360 s and a last search and the ranking must fit. It ranks and stores what it has; the rest is in `remaining`, with `stopped` null.
- Any unexpected error from the store in one search is logged and puts the ingredient in `failed`, like a page that can't be read.
- When the AI fails after the searches, nothing of the batch is stored, and `stopped` names the AI's failure even if the store failed as well.
- `find` keeps the suggestions an ingredient has already and puts the new ones after them, so it can have more than 3 (after a removed default, ticket 12). `suggest` replaces them.
- `suggest` with `ranked: true` can leave no suggestions: the AI found none right, or every hit was accepted or rejected before, or there was no hit. The last two make no AI call. With `ranked: false` the ingredient's search date isn't set either, so the next run still takes it.
- The error locs are `["ai"]` for `ai_not_configured` and `["store"]` for the rest. Go by the type.

**Conversions**
- The server names the unit in the prompt (`convert_from`: the pack's, else the unit price's), and the AI only answers a factor. So no unit comes from the AI.
- "Units meet" is about the price only, as a hit doesn't say what the nutrition is per. An ingredient counted in st with a product sold by st gets no suggestion, though its nutrition per 100 g needs one.
- `product_matching._unit_to_convert` decides it with `line_units.route`, by the same condition and the same unit as the `Problem` of ticket 06's `values_in_use._price`. That one takes a stored default match, so it can't be asked about a hit. If it is split to take the prices and units alone, it could replace this function.
- A factor is dropped if the ingredient's unit changed while the AI was asked.

**The lock** (`only_run` in `server/store_run.py`, the same file as ticket 12's) is the in-memory `app.state.store_run` of ticket 05. It needs no database, so a lost connection or a crash can't leave it held. It covers one process, which is what Cloud Run runs (`--max-instances=1`). While a deploy replaces the instance two runs could overlap: that can cost extra AI calls, but the ingredient's row lock and a second look at whether it is due keep the data right.

**The fake AI** knows the Swedish words for the fake store's products by English names ("Onion", "Eggs", "Milk"; `_SWEDISH` in `fake.py`); any other name is searched as it is. It picks the first three hits, with the factor 50. An ingredient name with "[fake:ai-down]" or "[fake:ai-broken]" makes the AI fail; "[fake:down]" and "[fake:unreadable]" make the store fail.

**Not verified:** the prompts have only met the fake AI, and no real store. How good the phrases and rankings are is for ticket 17's try against the real site.
