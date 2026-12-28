# 16: Refresh on open, Refresh prices, and removed products

**What to build:** Opening the app refreshes prices that are over 7 days old, quietly. **Refresh prices** does all of them now. A product that Mathem no longer sells keeps its values with a warning, and replacements turn up in the review.

Spec: decisions 10 and 11; "Fetching from Mathem", Refresh; "Errors".

- On open, once per visit and after the session is known, start a refresh run with the run store from ticket 15 and `force: false`. It never delays the page and shows no message, whatever happens. The shared ingredients list is invalidated if anything changed.
- **Refresh prices** on the Products page, with `force: true`: progress, a closing line ("42 updated, 1 no longer sold"), and the same messages for stopping as ticket 15. "No longer sold" is the sum of the answers' `removed`, "updated" the sum of `done` without them.
- **The message for `unreadable` is worded from the whole run, not the last call.** "Mathem's site may have changed" only when nothing in the run was updated (`done` is 0 in every answer). Otherwise the closing line, with how many pages could not be read and how many remain.
- A refresh and a matching run never overlap: the later one waits for the earlier one in the same tab.
- When a refresh answers `rematch`, start a matching run for those ingredients, if AI is on. If not, they wait as never searched.
- The Products page lists ingredients whose default is removed or sold out, with the warning. Accepting a replacement for a removed default asks whether to switch, with yes preselected.

Blocked by: 12, 15

Status: ready-for-agent

- [ ] App tests: the run on open happens once, sends `force: false`, and is silent on every failure and on 409; none when Mathem is off or on the login page
- [ ] App tests: Refresh prices with progress and its closing line; each reason for stopping; `rematch` starts matching with exactly those ids
- [ ] App tests: the warnings, and replacing a removed default
