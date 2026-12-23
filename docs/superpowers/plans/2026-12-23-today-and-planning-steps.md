# Today page and planning steps: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The front page shows only today's meals; schedule, goals, filters and time each get a page in a guided flow that ends in a review.

**Architecture:** Frontend only. Task 1 puts a new Today page at `/` and moves the whole brief to `/plan`, so the app works throughout. Task 2 splits the brief into child routes under one layout route, which loads the data once and owns the step row, Back/Next and composing. Tasks 3 and 4 add page turning between steps and the start-date rule. Task 5 brings the end-to-end test, the README and the screenshots up to date.

**Tech Stack:** React 19, React Router 7, TypeScript, Vitest with Testing Library, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-23-today-and-planning-steps-design.md`

## Global Constraints

- No server, API or stored-setup change. No new dependency.
- All copy is in `web/src/i18n/en.json`, with typographic apostrophes (’). A test fails on a missing key. Remove keys that lose their last use.
- The directory `web/src/app/pages/brief/`, the `brief.*` message namespace and the `brief-` CSS prefix stay as code names for the setup. "Brief" must not appear in text the owner reads, including existing strings such as the composing line "Reading the brief…" (now "Reading the plan…").
- Keep existing test assertions when moving tests; change only the route, the setup and what the spec changes.
- Work in `web/`. Each task ends with `npm run lint`, `npm run typecheck` and `npm test` passing (run them at the same time).
- Commit messages describe numbered items in words (CLAUDE.md) and end with the session's attribution lines.

## Review Focus

- Compose pressed straight after the steps open on a passed start date: the solve waits for the moved date to be saved (Task 4).
- The steps open while a solve runs (Try again, or coming back): the start date is not moved under the solve (Task 4).
- A start date passed across a month, year or clock change: the weekday still holds (Task 4).
- A solve ends while the owner is on Today: the new plan's line appears without a reload (Task 1).
- An unknown step such as `/plan/nowhere`: the "No such page" page, not an empty flow (Task 2).

---

### Task 1: Today at `/`, the brief at `/plan`

**Files:**
- Create: `web/src/app/pages/today/Today.tsx`, `today.css`, `Today.test.tsx`
- Move into `pages/today/`: `brief/TodayMeals.tsx`, `brief/NewPlanLine.tsx`, with their CSS (`.brief-today-*`, `.brief-newplan*`, renamed `today-*`)
- Modify: `routes.tsx`, `shell/registry.ts`, `pages/brief/Brief.tsx`, `pages/menu/Menu.tsx` (blank card), `MenuColophon.tsx` (discard), `EditorsNote.tsx`, `en.json`
- Test: also `registry.test.ts`, `Shell.test.tsx`, `PageTurn.test.tsx`, the `brief/*.test.tsx` files, `Menu.test.tsx`, `MenuColophon.test.tsx`, `EditorsNote.test.tsx`

**Interfaces:**
- Produces: `Today()` page. `PageId` loses `'brief'` and gains `'today'` (path `/`) and `'plan'` (path `/plan`), first and second in `order`; every other page's folio goes up by one. `longDate(date: string, locale: string): string` moves to `src/dates.ts`.

- [ ] **Step 1: Write the failing tests** in `Today.test.tsx`, with the fake server of `Brief.test.tsx` cut to session, plan results and today:
  - `today’s meals…`: move the existing brief test. Now `h1` is "Today", the kicker "Tuesday 22 September", the three meal links unchanged, "See the whole week" has `href="/plans/3?day=1"`, "Plan a new week" has `href="/plan"`.
  - `it loads neither the setup nor the lists`: `calls` holds no `GET /api/plan`, `GET /api/attributes` or `GET /api/tags`.
  - `without a plan for today`: "Nothing is planned for today." and "Plan a new week" show; "See the whole week" does not.
  - `a saved plan that starts later`: Date pinned to 2026-09-22, saved plans starting 2026-09-14, 2026-10-05 (id 8) and 2026-09-28 (id 7): "Your next plan starts Monday 28 September." with a link "Open it" to `/plans/7`. With a plan for today, the line is absent.
  - `an unsaved plan`: "New plan, not saved: Mon 21 – Sun 27 Sep." and "Open The Menu" to `/plans/new`; no text on how the solve ended.
  - `a running solve`: start one from `/plan`, go to `/`: "The week is being composed." with a link "See how it goes" to `/plan`, and no unsaved line. Let the solve answer with a plan and `GET /api/plan-results` now answer an unsaved plan: the router stays on `/`, and "Open The Menu" appears.
  - `a load failure`: "Could not load today’s meals." in an alert; Try again loads the page.
- [ ] **Step 2: Run** `npx vitest run src/app/pages/today`. Expected: FAIL, no such module.
- [ ] **Step 3: Implement `Today`.** `useLoad` with `loadAll` of `/api/plan-results` and `/api/plan-results/today?date=`. Reload when `solve.getSnapshot().running` goes from true to false. The status slot under the title shows one line: running solve, else unsaved plan. "Plan a new week" is a primary link styled by `buttonClass`; "See the whole week" a text link.
- [ ] **Step 4: Move the brief** to route `plan`; drop its new-plan line, today's meals and their two calls. Replace the `/plan/schedule` and `/plan/recipes` redirects' targets with `/plan?sheet=schedule` and `/plan?sheet=filters`. Send the blank card, discard, the Editor's note's retry and its "Change the schedule" to `/plan` (the last with `?sheet=schedule`). Saving still goes to `/`.
- [ ] **Step 5: Update copy.** `shell.pages.today`: "Today", "What to eat today", run "Today". `shell.pages.plan`: "Plan the week", "Schedule, goals, recipe filters and time", run "Plan the week". `wordmarkLabel`: "The Weekly Table, go to Today". `notFound.home`: "Go to Today". `menu.blank`: "Nothing is on the menu yet. Plan the week to fill it." `menu.compose`: "Plan the week". The brief's title: "Plan the {week}" with "week" in italics; its load error: "Could not load the plan."
- [ ] **Step 6: Update the moved and shell tests**: brief tests mount `/plan`; Contents lists nine pages, "Today" page 1 and "Plan the week" page 2; swiping left from Today opens Plan the week. Discard expects `/plan`, save expects `/`.
- [ ] **Step 7: Run** lint, typecheck and `npm test`. Expected: PASS.
- [ ] **Step 8: Commit** "Front page: show only today's meals, and move the brief to its own page".

### Task 2: The five planning steps

**Files:**
- Create: `web/src/app/shell/planSteps.ts`, `pages/brief/PlanSteps.tsx`, `pages/brief/stepPages.tsx`, `pages/brief/ReviewStep.tsx`, `pages/brief/plan-steps.css`, `pages/brief/PlanSteps.test.tsx`
- Delete: `pages/brief/Brief.tsx`, `Brief.test.tsx` (its remaining tests move to `PlanSteps.test.tsx`)
- Modify: `routes.tsx`, `registry.ts`, `BriefSection.tsx`, `ScheduleSection.tsx`, `FiltersSection.tsx`, `Compose.tsx`, `brief.css`, `EditorsNote.tsx`, `Menu.tsx`, `MenuColophon.tsx`, `Today.tsx`, `en.json`, and their tests

**Interfaces:**
- Consumes: page id `'plan'` from Task 1.
- Produces, in `shell/planSteps.ts`:

```ts
export type PlanStepKey = 'schedule' | 'goals' | 'filters' | 'time' | 'review'
export interface PlanStep { key: PlanStepKey; path: string; name: string; title: string } // name and title are message keys
export const planSteps: readonly PlanStep[]              // in order, paths /plan/<key>
export function planStepIndex(pathname: string): number  // -1 when not a step
```

- Produces, in `PlanSteps.tsx`: the layout route `PlanSteps()` and `interface PlanStepContext { plan: Plan; attributes: Attribute[]; tags: Tag[]; recipes: RecipeCountReader }`, given to the steps through `Outlet`'s context. The title is an `h1` with `id="plan-step-title"` and `tabIndex={-1}`.

- [ ] **Step 1: Write the failing tests** in `PlanSteps.test.tsx`:
  - `each step has its name, title and content` (`test.each`):

| Path | Name | `h1` | Region |
|---|---|---|---|
| `/plan/schedule` | Schedule | When are you eating? | The schedule |
| `/plan/goals` | Goals | What should the week achieve? | The goals |
| `/plan/filters` | Filters | Which recipes may be used? | Recipe filters |
| `/plan/time` | Time | How long may the planner think? | Time allowed |
| `/plan/review` | Review | Ready to compose? | none |

    Navigation "Planning steps" has the five links in order; only the current one has `aria-current="step"`; only that step's region is present; there is no `h2`.
  - `Back and Next`: links "Next: Goals", "Next: Filters", "Next: Time", "Next: Review" lead on; the first step has no "Back", Review has no "Next". `router.navigate(-1)` returns to the step before.
  - `the data loads once`: walking all five steps makes one `GET /api/plan`, one `GET /api/attributes`, one `GET /api/tags` and one recipe-count call.
  - `Compose now`: a button on steps 1 to 4, starting the solve and opening `/plans/new`; Review has "Compose the week" with its note instead. Both are disabled while loading and while solving.
  - `moving to another step while a solve runs still opens The Menu`: use `router.navigate`.
  - `a failed solve shows its note on whichever step is open`, and stays after moving to the next step until dismissed.
  - `Review sums up the setup`: the existing standfirst tests, on `/plan/review`, with the week line and "Up to 30 seconds to think it over."
  - `an out-of-range time is dropped on leaving`: type 999 on Time, press "Next: Review", go back: the field reads 30 and no PUT was sent.
  - `/plan leads to /plan/schedule, /plan/recipes to /plan/filters`; `/plan/nowhere` shows "No such page".
  - The time and compose tests of `Brief.test.tsx`, on `/plan/time`. A compose test that needs the time stepper uses "Compose now".
- [ ] **Step 2: Run** `npx vitest run src/app/pages/brief/PlanSteps.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Add `planSteps.ts`** and use it in the registry: page `plan` has path `/plan/schedule`; the other four step paths, `/plan` and `/plan/recipes` are its detail routes.
- [ ] **Step 4: Build the layout and routes.** Route `plan` has `PlanSteps` as component and children: index redirect, one child per step, and none for unknown steps, so `*` catches them. The step pages read `useOutletContext<PlanStepContext>()` and render the existing section. Order on the page: step row, title, failure note, content, then Back / Next and Compose now. The step row and title show while loading; Next and Back too.
- [ ] **Step 5: Slim the sections.** `BriefSection` drops its number and visible heading, keeping the region name through a `<span hidden id={headingId(id)}>`, which `TimeSection`'s stepper still uses as its label; the action sits at the right above the content. Remove the "In this brief" list, `jumpTo` and both `?sheet=` effects.
- [ ] **Step 6: Point the links.** Discard and Try again go to `/plan/review`; "Change the schedule" and the blank card to `/plan/schedule`; Today's "See how it goes" to `/plan/review`.
- [ ] **Step 7: Move the section, sheet and composing tests** to their step's route (composing to `/plan/review`). Replace the two `?sheet=` tests with nothing; the redirect test covers the old addresses. The Editor's note test expects `/plan/schedule` with an empty query.
- [ ] **Step 8: Run** lint, typecheck and `npm test`. Expected: PASS.
- [ ] **Step 9: Commit** "Planning: one page each for schedule, goals, filters, time and review".

### Task 3: Turning between steps

**Files:**
- Modify: `web/src/app/shell/turning.ts`, `shell/PageTurn.tsx`, `shell/Shell.tsx`, `pages/brief/PlanSteps.tsx`
- Test: `shell/PageTurn.test.tsx`, `pages/brief/PlanSteps.test.tsx`

**Interfaces:**
- Consumes: `planStepIndex(pathname)`.
- Produces: `PageFoot({ page, turns }: { page: RegistryPage; turns: boolean })`; without `turns` it shows only the folio.

- [ ] **Step 1: Write the failing tests:**
  - `a swipe on a planning step does nothing`: left and right on `/plan/goals` stay there.
  - `a planning step has a folio but no page-turn links`: no "Previous page" or "Next page"; folio 2.
  - `steps slide in the direction moved`: `#page` has `data-enter="next"` going Goals to Time and `"previous"` going Time to Goals by link.
  - `changing step moves focus to the title and starts at the top`: after "Next: Goals", `document.activeElement` is the `h1`, and `window.scrollTo` was last called with `(0, 0)` when the page had been scrolled. Opening the flow from Contents leaves focus on the main region as before.
- [ ] **Step 2: Run** both files. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.** `place()` gives a step `folio + index / 10`. `Shell` passes no page to the swipe hook and `turns={false}` on a step. `PlanSteps` focuses the title with `preventScroll` when the path changes, not on first mount.
- [ ] **Step 4: Run** lint, typecheck and `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** "Planning steps: slide in order, no swiping out of the flow".

### Task 4: A passed start date moves forward

**Files:**
- Modify: `web/src/dates.ts`, `pages/brief/PlanSteps.tsx`
- Test: `web/src/dates.test.ts`, `pages/brief/PlanSteps.test.tsx`; pin the date in the other tests that open a step

**Interfaces:**
- Produces: `comingStart(start: string, today: string): string`, both "YYYY-MM-DD": `start` when it is today or later, else the first date from `today` on with `start`'s weekday. Work in UTC like the rest of the file.

- [ ] **Step 1: Write the failing unit test:**

```ts
test.each([
  ['2026-12-21', '2026-12-23', '2026-12-28'], // Monday, opened on Wednesday
  ['2026-12-16', '2026-12-23', '2026-12-23'], // the same weekday: today
  ['2026-12-23', '2026-12-23', '2026-12-23'],
  ['2027-01-04', '2026-12-23', '2027-01-04'], // still to come
  ['2026-12-25', '2026-12-30', '2027-01-01'], // across the year
  ['2026-03-23', '2026-03-30', '2026-03-30'], // across a clock change
  ['2025-01-06', '2026-12-23', '2026-12-28'], // long ago
])('comingStart(%s, %s) is %s', (start, today, expected) => {
  expect(comingStart(start, today)).toBe(expected)
})
```

- [ ] **Step 2: Write the failing app tests**, Date pinned to Wednesday 2026-09-23 (`toFake: ['Date']`), setup starting 2026-09-21 with a skip and a minimum:
  - `a passed start date moves…`: opening any step sends one PUT with `start_date: '2026-09-28'` and the rest of the setup unchanged; the schedule sentence says "Monday 28 September". Walking the steps sends no second PUT.
  - `a start date of today or later is left alone`: no PUT.
  - `a past date set on purpose stays while moving between steps`.
  - `a failed save`: PUT answers 500: the old date shows, an alert says the `common.saveFailed` text, and "Compose now" is enabled.
  - `Compose now waits for the moved date`: hold the PUT, press it; the solve is sent only after the PUT answers.
  - `nothing moves while a solve runs`: with a solve running, open `/plan/review`: no PUT.
- [ ] **Step 3: Run** both files. Expected: the new tests FAIL.
- [ ] **Step 4: Implement** `comingStart`, and apply it in the layout's setup load, right after `planSetup.load()` succeeds and unless a solve is running: `planSetup.change(...)`, optimistic, not waited for. A failed save sets a flag in the layout, shown above the step's content.
- [ ] **Step 5: Pin the date** to 2026-09-21 in tests that open a step with the default setup, so they send no unexpected PUT. Restore real timers after each.
- [ ] **Step 6: Run** lint, typecheck and `npm test`. Expected: PASS.
- [ ] **Step 7: Commit** "Planning: move a passed start date to the next same weekday".

### Task 5: End-to-end test, README and a look at the result

**Files:**
- Modify: `web/e2e/catalog.e2e.ts`, `README.md`, stale comments naming the brief as the start page

- [ ] **Step 1: Update the end-to-end flow.** Log in lands on "Today". Add `openStep(page, name)`, which opens "Plan the week" from Contents and presses the step's name. Schedule, goals and filters are changed on their steps; the week is composed from Review; saving returns to "Today", which now shows the plan's meals and "See the whole week". Reopen the goals and filters steps where the flow returned to the brief.
- [ ] **Step 2: Run it** as the README describes, against a fresh database. Expected: 1 passed. If something it needs is not reachable from this machine, say so in the handover rather than skipping it silently.
- [ ] **Step 3: Update the README's** "Planning" paragraph: Today, the five steps, Compose now, the start-date rule.
- [ ] **Step 4: Take screenshots** with `npm run shot` at both sizes and editions: Today with a plan, Today without one, and all five steps. Look at each. All five step names fit at 390 px without scrolling or wrapping, nothing overlaps, and Next is the most prominent control on steps 1 to 4. Fix what is off.
- [ ] **Step 5: Run** lint, typecheck, `npm test` and `npx vite build`. Expected: PASS.
- [ ] **Step 6: Commit** "Docs and end-to-end test: Today and the planning steps".
