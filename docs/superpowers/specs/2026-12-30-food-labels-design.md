# Food Labels: Custom Questions Answered by Jev

**Status:** Built (2027-01-01), by the plan in
[`2026-12-30-food-labels.md`](../plans/2026-12-30-food-labels.md), with the
differences listed under "Built differently" at the end. Approved by the user on
2026-12-30. What the user decided is under "Decided with the user"; everything marked
*(call)* was filled in while writing. The real Jev has been asked only in the trial and
its checks: a run over the whole list hasn't been tried yet.

**Path:** Architectural (new tables, a new outside service, new screens, a
change to Add from data source).

**Context:** Builds on
[`2026-11-03-ingredient-data-sources-design.md`](2026-11-03-ingredient-data-sources-design.md)
(the "data source spec"): foods from Livsmedelsverket, and the Add from data
source dialog. Runs follow the pattern of
[`2026-12-27-store-products-design.md`](2026-12-27-store-products-design.md)
(the "store products spec").

## Why

Livsmedelsverket's list has 2 606 foods: far too many to sort by hand. The user
wants to find the right one quickly, for example without wading through complete
dishes when looking for a base ingredient. The source's own 120 food groups don't
answer such questions: one group mixes meat products and meat dishes.

Jev, by TypeSafe AI, is a model that answers a typed question with probabilities
instead of text. The user writes the questions in the app, and Jev answers them
for every food.

**Success:** the user makes a new label in a few minutes, without code, and can
then list, say, the foods that are at least 80 % base ingredient, surest first.

**Failure, even if it works:** foods disappear from the list without the user
seeing why, or the certainty is hidden behind a plain yes or no.

## Terms

The app already uses "rule" for how a recipe gets a tag from its ingredients, and
"attribute" for nutrients and cost. So the feature's word is **label** *(call)*.

- **Label:** a question the user has set up, with its type and its possible answers.
- **Answer:** what Jev says about one food for one label, with all its numbers.
- **Correction:** the user's own answer for one food, which wins over Jev's.
- **Outdated:** said of an answer given before the label's question, or the
  food's name or group, changed.

These go into `GLOSSARY.md` when the feature is built.

## Goals and non-goals

Goals: labels the user can configure, answers for the whole list, filters and
sorting on Jev's numbers, corrections, and optionally tags on added ingredients.

Not in this version:

- Adding several foods at once. Foods are added one at a time, as today.
- Labels on ingredients already added, on recipes, or on Mathem's products.
- Runs that go on with the app closed.
- Changing the tags of an ingredient after it was added, when an answer changes.

## Decided with the user

1. **Labels filter the source list.** A setting on each label also adds a tag to
   the ingredient made from a food.
2. **Three types:** yes/no, pick one, and score.
3. **Jev's certainty is never hidden.** Every number is stored, shown, and can be
   filtered and sorted on, such as "at least 80 % base ingredient".
4. **A tag has its own cutoff,** separate from the filter in use.
5. **Corrections count as 100 %,** are marked as the user's, and survive new runs.
6. **A label is tried on 20 foods** before it is run on all of them.
7. **Jev sees the food's name and its food group.**
8. **Runs go in batches while the app is open.** Each batch is saved. A run that
   was interrupted can be continued.
9. **Changing a question marks its answers as outdated** until the label is run again.
10. **Foods without an answer are hidden by that label's filter,** and a line says
    how many.
11. **Jev has its own key and its own daily limit,** apart from the app's other AI.

## Approaches

**How a label gets its answers.** The server sleeps when idle and ends a request
after 6 minutes, so one long run is not possible.

- *Batches while the app is open (chosen by the user).* The app already finds
  products and refreshes prices this way. The app must stay open during a run.
- *A background job in Google Cloud.* The app could be closed, but it needs more
  cloud setup, permissions and error handling, for something done rarely.
- *Only the foods searched for.* No long run, but filtering and sorting the whole
  list on certainty can't work until every food has an answer.

## What Jev gives

From the published Python SDK (0.7.6), whose types are generated from TypeSafe's
API description:

- One endpoint, `POST https://api.typesafe.ai/v1/systemone`, takes the content to
  judge (`state`) and any number of named `questions`.
- **Yes/no** (`noul`): instructions, and optional descriptions of yes and of no.
  Answers one number, the probability of yes.
- **Pick one** (`choice`): named options with optional descriptions. Answers the
  likeliest option, a probability for every option (summing to about 1) and a
  confidence.
- **Score** (`score`): an ordered list of level descriptions, from 0. Answers the
  probability-weighted average level, a probability for every level and a confidence.
- The answer names the model that gave it, and the input tokens used.

**Unverified,** as TypeSafe's documentation could not be reached:

- *Quality on short Swedish names.* Third-party pages say English works best, and
  none mentions Swedish.
- *How well the numbers are calibrated here:* whether "80 %" is right 8 times in 10.
- *Speed and rate limits.*
- *Price.* Listed by third parties as $0.042 per million input tokens. At an
  assumed 150–300 tokens a food, a run over the whole list costs about 2–3 US cents.
  (Measured since: more, see below.)

The first build step settles these with a real key before any screen is built: see
"Trial results".

### Trial results

Run on 2027-01-01 with jev-1.14.0 on 60 foods whose right answers the user had
confirmed (suggested by Claude, accepted unchanged). Full report:
[`scripts/jev_trial/report.md`](../../../scripts/jev_trial/report.md).

| Question | Language | Right | At least 80 % certain | Right among those |
|---|---|---|---|---|
| Spice | English | 60 of 60 | 56 | 56 |
| Spice | Swedish | 60 of 60 | 56 | 56 |
| Kind, four options | English | 47 of 60 | 39 | 32 |
| Kind, four options | Swedish | 45 of 60 | 37 | 33 |

- **Short Swedish names are no obstacle,** and neither question language is clearly
  better: 2 foods of 60 is within chance.
- **Filtering on "at least 80 % base ingredient"** showed 15 of the 17 base
  ingredients with the English question and all 17 with the Swedish one, each with one
  wrong food (Våffelmix).
- **Dish component and complete dish get mixed up, one way only.** 9 (English) and 10
  (Swedish) of the 24 components were called dishes, some at 98 % (Köttfärslimpa), and
  no dish was called a component. Counted as one kind, "prepared food", 58 and 57 of
  60 foods are right. The line between the two depends on the label's wording.
- **Certainty is a fair guide, not a guarantee.** At 80 % or more, 82 % and 89 % of the kinds
  were right, but the component mistakes include very certain ones.
- **Speed:** 0.11 s a request, also with 8 at a time, and no rate limit met in 240
  requests. `BATCH` in the plan stays at 40.
- **Cost:** 315–437 tokens a food, so 3–5 US cents for a label on the whole list, at
  the third-party price.
- **The client's request format works live,** for all three types.

## Labels

**Labels** is a card on the Settings page *(call)*, with a page for the list and one
for each label:

```
Name        Kind of food
Question    What kind of food is this?
Answer      Pick one

Options     Base ingredient   raw or barely processed, used for cooking
            Dish component    prepared, and usually combined with other things to make a meal, such as boiled rice
            Complete dish     a meal on its own
            Neither           none of these, such as sweets, snacks or drinks

[x] Also add as a tag, at [80] % or more
            Base ingredient → tag: (none)
            Dish component  → tag: (none)
            Complete dish   → tag: Complete dish
            Neither         → tag: (none)

2 592 of 2 606 answered · 3 corrected by you
14 foods not answered yet            [Run on 14 foods]
[Try on 20 foods]                    [Delete label]
```

The details below are all *(call)*:

- A label applies to every data source with foods; today that is Livsmedelsverket.
- **Limits:** a unique name of at most 100 characters; a question is required;
  2–20 options with unique names; 2–10 levels for a score. Descriptions are
  optional, except for levels, which consist of one.
- The **type is fixed** once the label is saved. For another type, make a new label.
- **What makes answers outdated:** a change to the question, to an option or its
  description, or to a level. The label's name, its tags and its cutoff don't.
- Outdated answers still filter and sort, with a notice on the list and on the
  label, but they give no tag. A new option has no number until the label is run,
  so filtering on it treats every food as unanswered. A removed option's
  numbers are deleted, and corrections to it with them. For a score, adding,
  removing or reordering levels deletes all the label's answers and corrections,
  after a confirmation, as the scale is another one.
- **Corrections are never outdated.** They stay in force when the question is
  reworded or the food is renamed, and only go with their option or scale, as above.
  A reworded question can make one wrong ("a spice?" becomes "a spice or a herb?"),
  so saving such a change says how many corrections there are, and "3 corrected by
  you" opens the list of them, where each can be changed or undone.
- **Deleting** a label asks first, and removes its answers and corrections. Tags
  already on ingredients stay.

**Try on 20 foods** works on the form as it stands, saved or not, shows every number
and stores nothing. The foods are 20 at random, or up to 20 whose name contains a word the
user types. The word matters: a random 20 will rarely contain a single spice.

## Runs *(call, on top of decision 8)*

- **Due** for a label are the source's foods, not withdrawn, with no answer or an
  outdated one. **Run** takes only those. **Run all again** asks every food anew,
  for when Jev has a newer model. A corrected food is asked too, so
  that undoing the correction has an answer to go back to.
- One request to Jev holds one food and the question of the label being run.
  Several requests go at once. A batch is sized so that a call to the server stays far
  below its 6 minutes, using what the first build step measures.
- Each answer stores all its numbers, the model that gave it, and which version of
  the question it answers. If the label is changed during a run, answers to the old
  wording count as outdated.
- One label run goes at a time. It may go on beside a Mathem run, as they share nothing.
- The run continues while the user is on other pages, and shows its progress.
- **Daily limit:** counted in requests to Jev, trials included; 20 000 by default,
  which at the size measured costs about $0.30.
- Jev gets only what is in the public food list and the text of the label. Nothing
  about the user is sent.

## Add from data source

```
Search [ paj                ]
Kind of food   [Base ingredient]  at least [80] %   ×
[+ Filter on a label]
Sort by        [Base ingredient, highest first]

12 foods · 3 not shown: no answer for Kind of food

Pajdeg kylvara        Base ingredient 91 %
Pajskal fryst         Base ingredient 84 %
```

- **Filters** can be combined; a food must pass them all. Each is a number with
  "at least" or "at most"; both together give a range, such as 40–60 % to find
  the doubtful ones.

  | Type | Number to filter and sort on |
  |---|---|
  | Yes/no | the probability of yes |
  | Pick one | the probability of the option the user picks, whether or not it is the likeliest |
  | Score | the score; and, as a second number, the confidence |

- **Sorting:** as today (best match on the name), or on any of these numbers, highest
  or lowest first. Foods without the number come last. The server filters and
  sorts, so it covers the whole list and not only the 20 foods shown.
- A row shows the numbers of the labels being filtered or sorted on. Corrected
  answers read "Base ingredient · yours".
- A new filter starts at "at least 80 %" *(call)*. A score filter starts without a
  bound. Filters last until the dialog is closed *(call)*.
- **The chosen food** gets a **Labels** section with every label's numbers, for pick
  one and score with each option's or level's probability. There the user can
  correct an answer, or undo the correction to get Jev's back.
- A correction is 100 % for the answer chosen and 0 % for the others. For a score
  the user picks a level, which becomes the score with 100 % confidence.
- Without labels, the dialog looks as it does today.

**Tags.** With "Also add as a tag" on, the user picks for yes, and for each option, an
ordinary tag, existing or new *(call: ordinary tags need no new kind, and keep
their own rule for when a recipe gets them)*. A food gets the tag when the number is at
or above the label's cutoff; for pick one the option must also be the likeliest. The tag
appears beside the food groups' tags when the food is added, switched on, and can be
switched off. A corrected answer gives its tag. Scores give no tags. The server
checks the tags sent against what the food's labels give at that moment.

## Errors

| What happens | What the user sees |
|---|---|
| No key for Jev on the server | Labels can be edited, and answers already stored work. Try and Run are off, with the reason |
| Jev refuses the key | The run stops and says that the key was refused |
| Jev can't be reached, or asks the app to slow down | One wait and retry; then the run stops with how many foods remain. Finished foods are kept |
| Jev refuses the question itself | The run or trial stops and says that the label's wording was refused |
| An answer that doesn't fit the question | That food is skipped and stays unanswered; the run ends normally and says how many |
| Daily limit reached | "Today's Jev calls are used up", and how many foods remain |
| The app is closed during a run | The next visit shows how many foods remain, with Run |

## Testing

- No test calls Jev. A fake gives fixed answers and, like the app's fake AI,
  can't be switched on in production by accident.
- Filters and sorting for each type: bounds, ranges, several labels at once, missing
  numbers, corrections, paging.
- What makes answers outdated, and what doesn't; corrections through runs, edits and undo.
- Runs: interrupted and continued, label edited during a run, the limit reached,
  a data file update with new, renamed and withdrawn foods.
- Tags at, above and below the cutoff; a tag deleted later (the option then has none).
- One end-to-end flow: make a label, try it, run it, filter at 80 %, correct a
  food, add it with its tag.

## Build order

1. **Trial with real Jev.** A small script asks two labels ("Is this a spice?" and
   "Kind of food") about roughly 60 foods, and the user marks the right answers. It
   measures correctness, how far the numbers can be trusted, speed and cost, and
   compares questions written in English and in Swedish. **The user then decides
   whether to go on.** It needs a TypeSafe key from the user, and
   `api.typesafe.ai` allowed in the network settings of the session that runs it.
2. **Labels and runs:** the tables, the labels' pages, Try and Run.
3. **The list:** filters, sorting, numbers and corrections.
4. **Tags** on added ingredients.

## Left to the builder

Table and module names, API shapes, batch size and number of simultaneous requests,
exact wording (English and Swedish), layout within the app's existing style, and
whether to use TypeSafe's SDK or the app's own HTTP code. New server settings are
documented in `docs/deploy.md`.

## Built differently

Where the app differs from the text above, or settles what it left open:

- **Confidence** can be filtered and sorted on for score labels only, as the table under
  "Add from data source" says. For pick one it is shown, but not offered as a number.
- **A call gives up after 100 seconds.** A run is a row of calls of at most 40 foods each,
  and none waits longer than that for Jev. Foods without an answer by then stay due.
- **A corrected label shows "Base ingredient · yours"** without the 100 % and 0 %, which
  still count in filters and sorting. Under it, marked "Jev's answer", are Jev's own
  numbers, and whether they are outdated, or that Jev has no answer.
- **Tags are picked with one select for each option,** with "New tag…" in it, and not
  with the tag picker used elsewhere, which is for several tags at once.
- **"+ Filter on a label"** adds a filter on the first label not yet filtered on. The label and
  the number are then changed in one select. On a phone the button reads "+ Filter".
- **Foods that Jev never answers fittingly** can end a run with a message instead of
  normally: when 5 or more foods are asked in a call and no answer fits, the run stops and
  says so, as the label's wording may be the cause.
- **An edit during a run** can cost a batch: if an option is removed, or a score's levels
  change, the answers on their way are dropped and those foods asked again.
- **Nothing tells of a run's end on other pages.** The label's page, and the list of labels,
  show it.
- **A trial's answers go** when a new label is saved for the first time, as its own page
  opens then.
- **The app's texts are in English only,** as the rest of the app is.
