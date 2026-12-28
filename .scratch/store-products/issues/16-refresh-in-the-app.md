# 16: Refresh on open, Refresh prices, and removed products

**What to build:** Opening the app refreshes prices that are over 7 days old, quietly. **Refresh prices** does all of them now. A product that Mathem no longer sells keeps its values with a warning, and replacements turn up in the review.

Spec: decisions 10 and 11; "Fetching from Mathem", Refresh; "Errors".

- On open, once per visit and after the session is known, start a refresh run with the run store from ticket 15 and `force: false`. It never delays the page and shows no message, whatever happens. The shared ingredients list is invalidated if anything changed.
- **Refresh prices** on the Products page, with `force: true`: progress, a closing line ("43 products checked. 1 is no longer sold."), and the same messages for stopping as ticket 15. "No longer sold" is the sum of the answers' `removed`, "checked" the sum of `done`, those included: the server doesn't say whether a price changed.
- **The message for `unreadable` is worded from the whole run, not the last call.** "Mathem's site may have changed" only when nothing in the run was updated (`done` is 0 in every answer). Otherwise the closing line, with how many pages could not be read and how many remain.
- A refresh and a matching run never overlap: the later one waits for the earlier one in the same tab. For the run on open that is only its current call; the rest of it goes on after the other.
- When a refresh answers `rematch`, start a matching run for those ingredients, if AI is on. If not, they wait as never searched.
- The Products page lists ingredients whose default is removed or sold out, with the warning. Accepting a replacement for a removed default asks whether to switch, with yes preselected.

Blocked by: 12, 15

Status: done

- [x] App tests: the run on open happens once, sends `force: false`, and is silent on every failure and on 409; none when Mathem is off or on the login page
- [x] App tests: Refresh prices with progress and its closing line; each reason for stopping; `rematch` starts matching with exactly those ids
- [x] App tests: the warnings, and replacing a removed default
- [x] Server tests: Find products and Search again wait for a short run, without a database connection; the refresh doesn't

## Comments

What differs from the text above, or was added:

- **The run on open** (`stores/productRefresh.ts`, `opened`) starts 2 seconds after the shell opens, so that the page's own calls go first. It is a run of its own, shown nowhere. A 401 in it sends nobody to the login page (`quietApi` in `api/client.ts`), as an ingredient being edited would be lost; the next call the user makes does that.
- **After trouble at the store** (unreachable, blocked, unreadable, a server error, or any page that couldn't be read) no tab starts it again by itself for an hour, also after a page load (`planner.refreshTrouble.v1` in local storage). Otherwise every page load would send up to 10 requests to a store that just refused. A 409 doesn't count. Before each call it also stores that it started one (`planner.refreshStarted.v1`), and takes that back at an end it sees. So a page that is loaded again and again, or closed before the answer, starts it once in 10 minutes. A lost connection counts as that too, as it can't be told from a page being closed.
- "Once per visit" is once per page load. A phone that wakes with the page still there starts nothing.
- **Refresh prices during the run on open** ends that one after its current call and takes over, without the products it has read: the cutoff is then that run's start. What it read, and found to be no longer sold, is in the progress and the closing line, so that they end at the number the page promised. After a stop with products remaining, Refresh prices goes on with those if it is pressed within the hour; later, or after a finished run, it reads all of them.
- **`rematch`** is collected until a run ends. After Refresh prices it starts `findProducts(ids)`, which the page shows; after the run on open `findNew`, which says nothing, and for at most 20 of them (four AI calls): the others wait as never searched. Nothing is searched for after Stop, or when the store stopped the run: the AI would be asked first, for nothing. A last page that couldn't be read stops nothing (`isDone`). If Find products already waits its turn, it takes them along.
- **`GET /api/products/review`** has three more fields: `to_replace` (never searched, and the default is no longer sold), `sold_out` (the default is sold out; among the done) and `accepted` (`products`, `never_read`, `oldest`: how many accepted products there are, how many of those had their page never read, and when the one read longest ago was read).
- The page has a section **No longer sold** for `to_replace`, whose rows keep their place when a replacement is suggested, and a short list **Sold out**, without those that have a row on the page. In every section an ingredient whose default is no longer sold carries the warning on its row. Once a replacement has taken over, the row no longer says that the old values are in use, and keeps its height.
- **Accepting a replacement** has the same two buttons as before. For a removed default "Make this the default" has the focus, or, when a number is asked for, is what Enter does.
- **Find products pressed during the run on open** waits for the call under way, at most some 10 to 20 seconds. The run on open then goes on where it was, with its cutoff and what it skips. If the store stopped Find products, it doesn't, and the store is left alone for the hour.
- **In another tab, and for Search again,** the server itself waits for the call under way: up to 20 seconds (`WAIT` in `server/store_run.py`), also for Refresh prices (`force: true`), while the run on open gives up at once. The wait is part of the time a call may take, so that the slowest one ends some 20 seconds before Cloud Run stops it (the sum is at `WAIT`). Three can wait at a time, as each takes one of the server's 40 threads, and without a database connection. After that, and for a fourth, the answer is 409 as before. Search again says "Waiting for another search or refresh…" when the run is in its own tab. Of a run in another tab it knows nothing and says "Searching Mathem…".
- A call whose page is closed while it waits still runs when its turn comes. Its result is stored, so nothing is lost, and the page shows it when it is opened again.
- The closing line points to No longer sold, to To review or to both, by where the page has the ingredients of the products it found to be gone.
- A run that meets a 409 in the middle gives up after a minute by the clock, not after 20 tries, as a try can now take 20 seconds.

Not verified: a real store or AI, Safari, and a real screen reader.
