# Today page and planning steps: design

Status: draft, awaiting approval.

## Why

The front page ("This week's brief") carries too much: a summary, the
schedule, the goals, the recipe filters and the time allowed, plus today's
meals and an unsaved-plan notice when they apply. The owner wants less on each
page, starting with this one, and the four settings on their own subpages in a
wizard flow.

The owner plans about once a week and eats every day (our assumption), so the
front page answers "what am I eating today?" and planning moves elsewhere.

## Goals

- The front page has one job: today's meals.
- Each planning setting has a page of its own.
- A week where little changes is still quick to plan.

## Non-goals

- Changing the solver, the server API or the stored setup.
- Redesigning the editors (schedule, day, goal and filter sheets) or The Menu.
- Decluttering the other pages. That comes later, page by page.

It fails if planning takes noticeably more taps than today, or if Today grows
back into a dashboard.

## Approaches

Decided by the owner in conversation.

**Front page.** A: Today (**chosen**), useful every day but needs a state for
when no plan covers today. B: the week at a glance, a better overview but
busier and overlapping The Menu. C: a planning desk with the summary and
Compose, simplest but only useful when planning.

**Planning flow.** 1: guided steps you can skip through (**chosen**), led in
order but any step is one tap away and Compose is on every page; costs a row
of step names. 2: a strict wizard, calmest per page but slow for one change.
3: review first, fastest when nothing changes but a menu, not a wizard.

## Today (`/`)

```
Wednesday 23 December
Today

Breakfast   Oat porridge
Lunch       Lentil soup × 2
Dinner      Skipped

See the whole week →
[ Plan a new week ]
```

- The date is the kicker, "Today" the title. No standfirst.
- Meals come from the plan used for today and link as they do now: a meal
  opens that plan at today with the meal open, a skipped one opens it at today.
- "See the whole week" opens that plan at today.
- "Plan a new week" goes to the first planning step.
- **No plan covers today:** one sentence ("Nothing is planned for today.") and
  "Plan a new week" in place of the meals and the week link. If a saved plan
  starts later, a line gives the earliest one's start date and links to it, so
  a plan just saved for next week does not look lost.
- **An unsaved plan exists:** one line with its dates and "Open The Menu".
  How the solve ended is left to The Menu.
- **A solve is running** (the owner left the steps with browser Back): the same
  place holds one line saying the week is being composed, linking to
  `/plan/review`. When it ends, the page asks for the plan results again.
- Loading and failure use the shared load state, with Try again. It loads only
  today's plan and the plan results, not the setup, tags or attributes.

## Planning steps

| Path | Step name | Page title | Content |
|---|---|---|---|
| `/plan/schedule` | Schedule | When are you eating? | today's section 1 |
| `/plan/goals` | Goals | What should the week achieve? | today's section 2 |
| `/plan/filters` | Filters | Which recipes may be used? | today's section 3 |
| `/plan/time` | Time | How long may the planner think? | today's section 4 |
| `/plan/review` | Review | Ready to compose? | week, summary, time |

```
Schedule · Goals · Filters · Time · Review
   ●

When are you eating?
[ the week grid ]

Back                      [ Next: Goals ]
              Compose now
```

- **Step names** are links in a labelled navigation, the current one marked
  with `aria-current="step"`. There are no "done" ticks: every setting always
  has a value. All five fit at 390 px without scrolling.
- **Next** is the primary button and names the next step. **Back** is absent
  on the first step.
- **Compose now** is a text button on steps 1 to 4. On Review it is replaced by
  the primary "Compose the week" with its note on how many meals it fills.
- **Review** shows the week line and today's standfirst, plus the time allowed
  as a sentence. It has no edit links; the step names do that.
- The section content and its sheets are kept, without the section number and
  second heading; "Change" and "Add goal" stay. Changes save at once.
- Changing step moves focus to the page title and scrolls to the top. The
  page slides in the direction moved, which needs the page-turning code to know
  the steps' order. Each step is a browser history entry; browser Back restores
  the scroll position as elsewhere.
- The setup, attributes, tags and usable-recipe count load once for the flow,
  not once per step.
- An out-of-range time still being typed is dropped on leaving the step, as if
  Escape were pressed; the saved value stays.

### Composing

- Compose works from every step as it does on the brief: it waits for saves,
  shows the composing view, then opens The Menu, or the Editor's note on a
  clash. Moving between steps counts as staying.
- Other failures show as the existing dismissible note, on whichever step
  is open. Today does not show them.
- The Editor's note's "Try again" returns to `/plan/review` and composes
  there. Its "Change the schedule" goes to `/plan/schedule` with no sheet
  opened, since the grid holds the days and "at least" rules that clash.
- On The Menu, saving a new plan leads to Today, as it leads to `/` now.
  Discarding one leads to `/plan/review` instead, to adjust and compose again.

## Contents and links

- Contents: 1 Today, 2 Plan the week (`/plan/schedule`), 3 The Menu, then the
  rest as now. All five steps belong to Plan the week, for the folio, running
  head and current mark.
- On the steps, swiping and the "Previous page" / "Next page" links at the
  foot are off: they would leave the flow and compete with Back and Next. The
  folio stays. Elsewhere they work as now.
- `/plan` redirects to `/plan/schedule`, and the old `/plan/recipes` to
  `/plan/filters`. `?sheet=` is removed with the links that used it.
- Links and copy that name the brief are updated: wordmark label, "no such
  page", and The Menu's blank card, which links to `/plan/schedule`. "This
  week's brief" disappears as a page name.

## Start date

The setup's start date never moves by itself: it stays at whatever was last
set. With "Plan a new week" and "Compose now" it becomes easy to compose a week
that has passed.

**Proposed, for the owner to confirm:** when the planning steps open and the
saved start date is before today, it moves to the next date with the same
weekday, today included. A Monday plan opened on a Wednesday starts next Monday.

- Skipped meals and "at least" rules belong to day positions, so keeping the
  weekday keeps a skipped Friday dinner on Friday. Moving to today would not.
- It also keeps a new seven-day plan from overlapping the one being eaten,
  which would replace today's meals on save.
- It applies however the steps are entered, once the setup has loaded, and is
  saved like any other change. Moving between steps does not run it again, so
  a past date picked on purpose stays until the steps are next opened.
- If the save fails, the old date stays and a save-failed line shows above the
  step's content. Compose is not blocked.

## Testing

- App tests: Today with a plan, without one, with an unsaved plan and on load
  failure; each step's content; Next, Back and step links; focus; Compose from
  a middle step and from Review; failure note; Editor's note links; redirects;
  Contents order; swipes off on steps; the start date rule.
- Existing section and sheet tests move to their step's route, keeping what
  they check. The end-to-end flow is updated to the new pages.
- Screenshots at 390 × 844 and 1280 × 800 in both editions, looked at.
- The README's planning description is updated.

## Left to the builder

File layout, component names, message keys, bundle splitting, exact spacing
and the look of the step row, within the app's existing editorial style.
