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

Status: ready-for-agent

- [ ] Tests with the fake AI and a fake store: unknown ids dropped; rejected products not suggested again; the limit reached before the first and between the two calls; a run continued on a second call; `skip`; two runs at once
- [ ] Exactly 2 AI calls for 10 ingredients, and none when nothing is due or every search is empty after the phrases (1 call)
- [ ] Search again: exactly 1 AI call; suggestions replaced; each reason for `ranked: false` keeps the old ones and still answers the hits
- [ ] A product name holding instructions reaches the model only inside the marked block, and can't change what is stored beyond a ranking
