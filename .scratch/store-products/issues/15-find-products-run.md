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

Status: ready-for-agent

- [ ] Store tests: three calls to the end; every `stopped` reason; `skip` grows and the run ends; 409; a second start while running does nothing
- [ ] App tests: progress and the growing list; each message; the disabled button; one call for an ingredient created in each of the three ways, and none when AI or Mathem is off
