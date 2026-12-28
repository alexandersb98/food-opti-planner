# 15: Find products: the run and its progress

**What to build:** **Find products** on the Products page searches for every ingredient that has not been searched, showing progress, and can be stopped by closing the page and continued later. A new ingredient is searched on its own.

Spec: decision 12; "Finding matches"; "Errors".

- A framework-neutral store, `stores/productRun.ts`, repeats `POST /api/products/find` until nothing remains or `stopped` is set. It collects `failed` into `skip`. Write the loop so that ticket 16 can use it for refresh: the call and its state are parameters.
- It goes on while the user moves between pages of the app. Closing the tab ends it after the current call; nothing is lost.
- Progress reads like "20 of 64 searched". Suggestions can be reviewed while it runs: the page's list grows, without moving the ingredient being reviewed.
- Each reason for stopping has its message, with how many remain: "Today's AI calls are used up", unreachable, blocked, "Mathem's site may have changed". 409 (another tab is running) is no error: say it is already running.
- `ai_failed` has a message of its own: the AI's answer could not be used, try again. When it comes with 10 or fewer remaining, trying again takes the same ingredients, and one of them can hold up the rest: the message then says to use **Search again** on them one at a time. No automatic retries, as each costs AI calls.
- Without an AI key, or with Mathem off, the button is disabled and says why.
- After an ingredient is created (form, from a data source, or during an import review), search for that one in the background. No error is shown there; it stays never searched and the next run takes it. Several created close together share one call.

Blocked by: 11, 14

Status: done

- [x] Store tests: three calls to the end; every `stopped` reason; `skip` grows and the run ends; 409; a second start while running does nothing
- [x] App tests: progress and the growing list; each message; the disabled button; one call for an ingredient created in each of the three ways, and none when AI or Mathem is off

## Comments

From ticket 14, the base for the growing list is there (`web/src/app/pages/products/reviewRows.ts`, tests beside it):

- `merged(state, review)` is a pure function that merges a fresh answer of `GET /api/products/review` into the page's rows and counts. New ingredients go last in their section. One that has a row keeps its place, is updated if it is unanswered, and is never there twice. An answer that still stands keeps its Undo. An ingredient missing from the fresh list was changed somewhere else, and its row offers **Check again**, unless it was accepted here. A row whose ingredient was never searched for (`never_searched`) stays as it is, since the server counts those without listing them.
- `ProductsPage` does this whenever `page` is loaded again, so after each call of a run it is enough to call `page.reload()`. It also applies the answers that came while the list was being read, so none is lost and the counts are right.
- `stores/reviewAnswers.ts` holds the answers on their way, outside the page. The run's own store can be read beside it in the same way.
- An ingredient in "Without a match" that gets suggestions shows them there; it moves to "To review" at the next visit.

What differs from the text above, or was added:

- **409 in the middle of a run** is tried again every 3 seconds for about a minute, as it may be one short search (Search again, or a new ingredient in another tab). Such a try costs no AI call. At the first call it is said at once: "Products are already being searched for or refreshed…".
- **Left over from the search** is a new section on the page, for what the last run couldn't get: the ingredients whose search couldn't be read, and all that remain when `ai_failed` comes with 10 or fewer. Without it there was nowhere to use Search again on them. `pages/products/runEnd.ts` says when; the names come from `GET /api/ingredients`. The rows keep their place when they are found later, so the heading fits both, and the lead, the counts, the empty text and the end of the run follow what the rows are now. While such rows are there, `GET /api/ingredients` is read with the list, as it is the only place that tells one that was deleted or accepted in another tab.
- **Every end** has the page read its list again, except a logout. After a lost connection, a server error, a 409, or Stop while waiting, the last call or another tab's may be stored later (`unsure` in the run's state): then no number is given for what remains, and the list is read once more after 30 seconds and when the page is looked at again (at most every 5 seconds, and only while something is left to search for). If nothing is left by then, the end says that every ingredient has been searched for.
- **Before a run** the page gives the time (at least a second for each ingredient, in minutes) and the AI calls. No route gives the day's limit or what is used of it, so above the usual limit of 50 it says that it may take more than one day; the 50 is a constant in `FindProducts.tsx`. A server with another `AI_DAILY_LIMIT`, or calls already used today, are not taken into account.
- "Mathem's site may have changed" is said only when nothing in the run was read, as ticket 16 asks for the refresh.
- **Stop** lets the call on its way finish, and keeps it. Nothing warns when the tab is closed, as nothing is lost; the page says beforehand what happens.
- The time left is the pace of the answered calls times `remaining`, so it is not shown before the first answer.
- A run that ends while the user is elsewhere in the app is told in a toast (`shell/useRunEnd.ts`), unless they stopped it or were logged out.
- A new ingredient waits 2 seconds for others to share its call. The server's health is asked first, so nothing is sent when AI or Mathem is off.
- `Steady` on the Products page scrolls it by as much as anything above the row in use grows or shrinks (new rows, a note of the run, an answer that failed). It follows the size of the page with a `ResizeObserver`, so it doesn't matter what changed. The row in use is the one last touched or focused if it is in sight, else the first in sight. At the very top of the page only a row in use is kept. At the foot, where the browser scrolls up by itself when the page gets shorter, only the rest is made up for. `web/e2e/products.e2e.ts` tests this in a browser, with the API's answers faked. One case can't be kept: when something above gets shorter at the very top, there is nothing to scroll. The browser's own scroll anchoring is off while the page is open.

For ticket 16:

- `createRun<ProductsRefreshed>()` gives a run of its own. `start(call)` takes the call: `(skip, last) => api.POST('/api/products/refresh', { body: { force, cutoff: last?.cutoff, skip } })`. All `answers` are kept in its state, for the sums of `removed` and the `rematch`. Its failures come as the `end`, never as an error thrown.
- Runs made with `createRun` take turns in a tab already; one that waits has the phase `waiting`.
- For `rematch`, `findProducts(ids)` is the run shown on the page, and it answers null, doing nothing, if that run is going on.
- `RunPlace` (`RunProgress.tsx`) draws any run: the progress and Stop, or how it ended and the button given as its children. What it says that is about finding comes as its `words`; the rest is `review.run.*`.
- The page reloads its list after each answer and each end of any run (`answered`), and once more after an `unsure` end; nothing needs to be added for the refresh. The look when the user comes back to the page is only for `findRun` (`ProductsPage.tsx`): add the refresh's run to it.
- Don't give `remaining` as a fact when `unsure` is true.
- What is put on the page needs nothing for `Steady`, as long as it is inside it.

Not verified: a real store or AI, Safari, and a real screen reader.
