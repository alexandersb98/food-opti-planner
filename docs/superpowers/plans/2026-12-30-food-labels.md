# Food Labels Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The user sets up custom questions (labels) that Jev answers for every food in a data source, then filters, sorts and optionally tags on Jev's probabilities.

**Architecture:** A small client (`server/jev/`) is the only code that knows TypeSafe's API. Label definitions, answers and corrections are three groups of tables; one module (`server/label_answers.py`) turns them into the numbers every other part reads. Runs are repeated short calls from the browser, like Find products and Refresh prices.

**Tech Stack:** Python 3.11+, FastAPI, SQLAlchemy 2, Alembic, `httpx`; React 19, TypeScript, Vitest, Playwright. No new dependency: TypeSafe's SDK would bring in `httpx2`, `tenacity` and `truststore` for one POST.

**Spec:** [`docs/superpowers/specs/2026-12-30-food-labels-design.md`](../specs/2026-12-30-food-labels-design.md)

## Global Constraints

- **Tasks 1–3 come first, and Task 3 is a gate:** nothing from Task 4 on starts until the user has seen the trial's report and said to go on.
- No test calls Jev or the internet. The fake Jev needs `JEV_FAKE=true`; the deploy workflow refuses it.
- To Jev go only a food's name, its food groups and the label's text. Never the user's name, email or a contact.
- The key is `JEV_API_KEY` on the server. It never appears in a log, an error text, `repr(Settings)` or an API answer.
- Vocabulary: label, answer, correction, outdated. Never "rule" (recipes' tag rule) or "attribute" (nutrients).
- Limits: label name 1–100 characters, unique; question 1–1000; option name 1–100, level text 1–200, unique within a label; option description at most 500; 2–20 options; 2–10 levels; tag cutoff a whole 1–100 %, default 80; `JEV_DAILY_LIMIT` default 20 000; trial 20 foods.
- Percentages are compared as shown: rounded half up to a whole percent (scores to one decimal), so a row that says 80 % passes "at least 80 %". Sorting uses the unrounded number.
- No database transaction is open while Jev is asked. HTTP goes on threads, database work only on the request's own thread.
- Python tests pass on SQLite and Postgres (`TEST_DATABASE_URL`). Set up with `pip install -e ".[server,dev]"` and `npm --prefix web ci`.
- After any API change: `npm --prefix web run gen:api`, and commit `web/openapi.json` and `web/src/api/schema.ts`.
- App texts go in `web/src/i18n/en.json` under `labels.*`; the app has English only.
- Web tasks follow the repo's skills `frontend-design`, `react-best-practices` and `web-design-guidelines`, and are looked at with `npm run shot` at 390 × 844 and 1280 × 800, in the paper and evening editions.
- Work on branch `claude/stoic-keller-fiadcl`. Run only against local databases. No pull request unless the user asks.

## Review Focus

1. **A label is edited or deleted in one tab while another runs it.** Answers to the old wording are stored as outdated, those naming a removed option are dropped, and a deleted label ends the run without an error page. (Task 7)
2. **79.6 % is shown as 80 % and the filter says "at least 80 %".** The food is in the list. (Task 8)
3. **Every food is hidden by a filter** (label never run, or bounds that exclude all). The list says why, with a way to remove the filter. (Tasks 8, 12)
4. **Jev answers one food oddly in every batch** (missing option, NaN). That food is skipped once and the run still ends. (Tasks 1, 7)
5. **A tag chosen on a label is deleted, or two labels give the same tag.** Adding a food still works, and the tag is offered once. (Task 9)

## File Structure

| File | Responsibility |
|---|---|
| `server/jev/client.py` | Question and answer types, errors, the HTTP call and its checks |
| `server/jev/fake.py` | Fixed answers for tests and local work |
| `server/jev_runtime.py`, `server/jev_usage.py` | Built once from settings; the daily limit |
| `scripts/try_jev.py` | The trial of build step 1 |
| `server/label_answers.py` | Stored rows → numbers in force, outdated, due, tags. No FastAPI |
| `server/label_changes.py` | What saving an edited label does to its answers and corrections |
| `server/label_run.py` | One batch; the trial on 20 foods |
| `server/label_filters.py` | Parsing, filtering and sorting |
| `server/api/labels.py`, `server/api/label_runs.py` | Routes |
| `web/src/app/stores/labelRun.ts` | The run, outside any page |
| `web/src/app/pages/labels/` | List, editor, trial, corrections |
| `web/src/app/pages/add-from-source/LabelFilters.tsx`, `FoodLabels.tsx` | Filters and sorting; a food's numbers and correcting them |

---

## Part 1: Does Jev work on Swedish food names?

### Task 1: The Jev client

**Files:**
- Create: `server/jev/__init__.py`, `server/jev/client.py`, `server/jev/fake.py`
- Test: `tests/server/test_jev_client.py`

**Interfaces — Produces** (`server/jev/client.py`):

```python
Kind = Literal["yes_no", "choice", "score"]

@dataclass(frozen=True)
class Option:
    name: str                      # a score's level text
    description: str | None = None

@dataclass(frozen=True)
class Question:
    kind: Kind
    text: str
    options: tuple[Option, ...]    # yes_no: always (no, yes); score: from the lowest level

@dataclass(frozen=True)
class Answer:
    probabilities: tuple[float, ...]  # in the options' order; yes_no: (1 - p, p)
    score: float | None               # score only
    confidence: float | None          # choice and score only
    model: str
    input_tokens: int

class JevError(Exception): ...
class JevUnavailable(JevError):       # network, timeout, 408, 429, 5xx
    retry_after: float | None
class JevKeyRefused(JevError): ...    # 401, 403
class JevQuestionRefused(JevError): ...  # any other 4xx
class JevBadAnswer(JevError): ...     # a reply that doesn't fit the question

class Jev(Protocol):
    def ask(self, state: Mapping[str, str], question: Question) -> Answer: ...

class HttpJev:
    def __init__(self, key: str, model: str = "jev-latest", client: httpx.Client | None = None): ...
    def ask(self, state, question) -> Answer: ...
    def close(self) -> None: ...

def food_state(name: str, groups: Sequence[str]) -> dict[str, str]
    # {"food": name, "food_group": "A, B"}, groups sorted; no "food_group" without groups
```

`FakeJev(answers: Mapping[str, Sequence[float]] | None = None)` implements `Jev` and records `calls: list[tuple[state, question]]`. By default the option at index `len(name) % len(options)` gets 0.9 and the others share 0.1, so results are stable. `answers` sets the probabilities by food name.

The wire format, from the SDK's generated types: `POST https://api.typesafe.ai/v1/systemone`, header `Authorization: Bearer <key>`, 10 s timeout, body `{"model", "state", "questions": {"q": …}}`. `q` is one of:

| Kind | Sent | Read from `answers.q` |
|---|---|---|
| yes_no | `{"type": "noul", "instructions": text, "criteria": {"true": …, "false": …}}`; only described outcomes, no `criteria` when neither is | `noul` |
| choice | `{"type": "choice", "instructions": text, "criteria": {name: description or null}}` | `probabilities` by name, `confidence` |
| score | `{"type": "score", "instructions": text, "criteria": [level, …]}` | `probabilities` by "0", "1", …, `score`, `confidence` |

- [ ] **Step 1: Write the failing tests** with `httpx.MockTransport`:
  - `test_yes_no_request_and_answer`: the exact body, URL and header; `noul: 0.98` gives `probabilities == (pytest.approx(0.02), 0.98)`, `confidence is None`.
  - `test_choice_keeps_the_options_order`: the reply lists the options in another order.
  - `test_score_levels_go_in_order`: `{"0": .1, "1": .1, "2": .8}`, score 1.7 → `(.1, .1, .8)`, `1.7`.
  - `test_answers_that_do_not_fit` (parametrized: an option missing, one too many, `NaN`, 1.2, wrong `type`, no `answers`, not JSON) raises `JevBadAnswer`.
  - `test_statuses` (parametrized): 401, 403 → `JevKeyRefused`; 400, 422 → `JevQuestionRefused`; 408, 429, 500, timeout, connect error → `JevUnavailable`. `Retry-After: 7` gives `retry_after == 7`; a date or nonsense gives `None`.
  - `test_the_key_is_in_no_error`: the server echoes the key in a 401 and a 500 body; it is in neither `str(error)` nor `repr(error)`.
  - `test_food_state`.
- [ ] **Step 2:** `python -m pytest tests/server/test_jev_client.py -q`. Expected: FAIL, no module `server.jev`.
- [ ] **Step 3: Implement.** Error messages are our own words and the status, never the reply's body. The module docstring says the shape was read from `typesafe-sdk` 0.7.6 and not yet tried live.
- [ ] **Step 4:** Same command. Expected: PASS.
- [ ] **Step 5:** Commit: "Jev client: typed questions, checked answers, and a fake".

### Task 2: The trial script and its foods

**Files:**
- Create: `scripts/try_jev.py`, `scripts/jev_trial/foods.csv`, `scripts/jev_trial/README.md`
- Test: `tests/scripts/test_try_jev.py`

**Interfaces:**
- Consumes: Task 1.
- Produces: `pick_foods(data: dict) -> list[Row]`, `score_answers(rows, asked) -> Report`, `as_markdown(report) -> str`, and two commands:

```
python scripts/try_jev.py pick            # writes foods.csv; refuses to overwrite one with marks
python scripts/try_jev.py run --out report.md [--price 0.042]   # key from JEV_API_KEY
```

`foods.csv` has `key,name,groups,spice,kind`. The user fills `spice` with `yes`/`no` and `kind` with `base`/`component`/`dish`/`neither`.

`pick_foods` takes 60, the same every time (`random.Random(1)`): all 8 of "Kryddor", 4 of "Salt", 6 each of "Köttprodukter kötträtter", "Potatisprodukter potatisrätter", "Grönsaks- rotfrukts- baljväxträtter o produkter" and "Fisk o skaldjursprodukter o rätter", and 24 from the other groups.

The questions, each asked in English and in Swedish, 240 requests in all:

| | English | Swedish |
|---|---|---|
| Spice | Is this food a spice, a herb or a spice mix used for seasoning? | Är detta livsmedel en krydda, en ört eller en kryddblandning? |
| Kind | What kind of food is this? | Vilken sorts livsmedel är detta? |
| base | Base ingredient: raw or barely processed, used for cooking | Basråvara: rå eller lite bearbetad, används i matlagning |
| component | Dish component: prepared, and usually combined with other things to make a meal, such as boiled rice | Del av en rätt: tillagad, och kombineras oftast med annat till en måltid, som kokt ris |
| dish | Complete dish: a meal on its own | Färdig rätt: en måltid för sig |
| neither | Neither: none of these, such as sweets, snacks or drinks | Inget av dessa: inget av ovanstående, som godis, snacks eller dryck |

- [ ] **Step 1: Write the failing tests:** `test_pick_is_stable_and_has_the_spices` (on the committed data file: 60 unique foods, the 8 spices among them, twice the same); `test_pick_never_overwrites_marks`; `test_run_refuses_unmarked_foods` (names the first unmarked one); `test_report_numbers` on hand-made answers: correct per question and language, correct per certainty band (50–59, 60–69, 70–79, 80–89, 90–100), the share at 80 % or more and how many of those are right, every wrong answer listed with its number, seconds per request alone and 8 at a time, tokens per food, and the cost of 2 606 foods at `--price`.
- [ ] **Step 2:** `python -m pytest tests/scripts/test_try_jev.py -q`. Expected: FAIL.
- [ ] **Step 3: Implement**, then run `pick` and commit the unmarked `foods.csv`. The first 20 requests go one at a time, the rest 8 at a time. The README tells the user in a few lines how to mark and run.
- [ ] **Step 4:** Same command. Expected: PASS.
- [ ] **Step 5:** Commit: "Trial of Jev on 60 Swedish food names".

### Task 3: Run the trial, and the user decides (GATE)

- [ ] **Step 1:** Ask the user to mark `foods.csv`. Offer to fill in suggestions for them to check, saying that they are guesses.
- [ ] **Step 2:** Get `api.typesafe.ai` allowed and the key saved through the environment's own secure tools. The key never goes in the chat or the repository.
- [ ] **Step 3:** Run the trial. If the environment's proxy adds the key, `JEV_API_KEY` is a dummy value. Fix the client, with a test, if the live format differs.
- [ ] **Step 4:** Add a "Trial results" section to the spec: the report's tables, the better question language, the measured speed. If 40 foods at 8 at a time take over 60 seconds, lower `BATCH` in Task 7.
- [ ] **Step 5:** Commit, show the user the result with a recommendation, and **stop until they decide**.

---

## Part 2: Labels and runs

### Task 4: Settings, runtime and daily limit

**Files:**
- Create: `server/jev_runtime.py`, `server/jev_usage.py`, `server/migrations/versions/0020_jev_calls.py`
- Modify: `server/settings.py`, `server/app.py`, `server/models.py` (`JevCallCount`, table `jev_calls`: `day` primary key, `calls`), `server/api/health.py`
- Test: `tests/server/test_jev_runtime.py`, `tests/server/test_jev_usage.py`, `tests/server/test_settings.py`, `tests/server/test_health.py`

**Interfaces — Produces:**
- `Settings.jev_api_key: str` (`repr=False`), `jev_model: str = "jev-latest"`, `jev_daily_limit: int = 20_000`, `jev_fake: bool`, from `JEV_API_KEY`, `JEV_MODEL`, `JEV_DAILY_LIMIT`, `JEV_FAKE`.
- `open_jev(settings) -> tuple[Jev | None, Callable[[], None] | None]`: the client and what closes it, like `open_store`. `create_app(..., jev: Jev | None = None)`; `app.state.jev`, None when off; `app.state.label_run = threading.Lock()`. The test helper `logged_in_client` gains `jev=None`.
- `reserve(engine, limit: int, wanted: int) -> int`: how many of `wanted` calls today still allows, counted at once; 0 when used up. Calls reserved and not made are not given back.
- `GET /api/health` gains `jev_configured: bool`.

- [ ] **Step 1: Failing tests:** off without a key; `JEV_FAKE=true` gives `FakeJev`; the key is not in `repr(settings)`; a negative or non-numeric limit stops the start and names `JEV_DAILY_LIMIT`; limit 50 with 40 used and `wanted=20` gives 10, then 0; the next UTC day starts anew; two threads never get more than the limit together; the count is apart from `ai_calls`.
- [ ] **Step 2:** `python -m pytest tests/server/test_jev_runtime.py tests/server/test_jev_usage.py tests/server/test_settings.py tests/server/test_health.py -q`. Expected: FAIL.
- [ ] **Step 3: Implement.** `reserve` follows the update-then-insert of `server/ai_usage.py`. Run `gen:api`.
- [ ] **Step 4:** `python -m pytest tests/server -q`. Expected: PASS.
- [ ] **Step 5:** Commit: "Jev settings, runtime and daily limit".

### Task 5: Tables, and the numbers in force

**Files:**
- Create: `server/label_answers.py`, `server/migrations/versions/0021_labels.py`
- Modify: `server/models.py`
- Test: `tests/server/test_label_answers.py`, `tests/server/test_delete_cascades.py`

**Tables:**

| Model, table | Columns |
|---|---|
| `Label`, `labels` | `id`, `name` unique, `kind`, `question` text, `add_tag` bool, `tag_cutoff` int default 80, `wording` int default 1 |
| `LabelOption`, `label_options` | `id`, `label_id` cascade, `position`, `name` (200), `description` text nullable, `tag_id` nullable, `ON DELETE SET NULL` |
| `LabelAnswer`, `label_answers` | (`label_id`, `food_id`) primary key, both cascade; `wording` int; `asked` text; `probabilities` JSON `{"<option id>": float}`; `score`, `confidence` float nullable; `model` (100); `answered_at` |
| `LabelCorrection`, `label_corrections` | (`label_id`, `food_id`) primary key, both cascade; `option_id` cascade; `corrected_at` |

A yes/no label has two options, "No" at position 0 and "Yes" at 1; only the descriptions and Yes's tag can be changed. `asked` is the state sent, as compact JSON with sorted keys; an answer is outdated when its `wording` or its `asked` differs from now. That needs no change to the data file's loader. Option ids must never be reused, as they are keys in the JSON: `label_options` gets `sqlite_autoincrement=True`.

**Interfaces — Produces** (`server/label_answers.py`):

```python
@dataclass(frozen=True)
class Numbers:
    probabilities: Mapping[int, float]  # by option id; an option added since has none
    score: float | None
    confidence: float | None
    corrected: int | None               # the option the user chose
    outdated: bool                      # never when corrected

def percent(p: float) -> int                     # half up
def states(db, food_ids: Collection[int] | None = None) -> dict[int, dict[str, str]]
    # every not withdrawn food of a "file" source, or the ones asked for
def numbers(db, label: Label, states) -> dict[int, Numbers]   # foods with neither answer nor correction left out
def due(db, label, states, *, before: datetime | None = None) -> list[int]
def question_of(label) -> Question
def tags_for(db, food_id: int) -> list[LabelTag]  # LabelTag(tag_id, name, label_id)
```

- [ ] **Step 1: Failing tests:**
  - `test_percent_rounds_half_up`: 0.795 → 80, 0.7949 → 79, 0.125 → 13.
  - `test_correction_wins`: Jev says 0.9 base; corrected to dish gives dish 1.0, the others 0.0, `outdated is False`. For a score, level 2 gives `score == 2.0`, `confidence == 1.0`.
  - `test_outdated_by_wording_name_and_group` (parametrized), and not by the label's name, tag or cutoff.
  - `test_due`: unanswered, outdated, and corrected but unanswered foods are due; a withdrawn food is not; with `before`, so is everything answered earlier.
  - `test_tags`: at 80 % shown and above yes, 79 % no; the likeliest option only, at cutoff 40 with 45/42/13; a correction gives its tag; an outdated answer none; `add_tag` off none; a score none; a deleted tag none; the same tag from two labels once.
  - Cascades: deleting a label removes its options, answers and corrections; deleting an option removes corrections to it.
- [ ] **Step 2:** `python -m pytest tests/server/test_label_answers.py tests/server/test_delete_cascades.py -q`. Expected: FAIL.
- [ ] **Step 3: Implement.** Use `Decimal(str(p))` for the rounding.
- [ ] **Step 4:** `python -m pytest tests/server -q`. Expected: PASS, `test_migrations.py` included.
- [ ] **Step 5:** Commit: "Label tables, and the numbers in force for a food".

### Task 6: Creating, editing and deleting labels

**Files:**
- Create: `server/label_changes.py`, `server/api/labels.py`
- Modify: `server/api/__init__.py`
- Test: `tests/server/test_labels_api.py`

**Interfaces — Produces:**

| Endpoint | Body and answer |
|---|---|
| `GET /api/labels` | `[Label]` by name |
| `POST /api/labels` | `LabelFields` → 201 `Label` |
| `GET /api/labels/{id}` | `Label` |
| `PUT /api/labels/{id}` | `LabelFields` + `confirm: bool = false` → `Label`, or 409 `{"questions": […]}` with nothing changed |
| `DELETE /api/labels/{id}` | 204; tags stay |

- `LabelFields`: `name`, `kind`, `question`, `add_tag`, `tag_cutoff`, `options: [{id?, name, description, tag_id}]`. For yes/no exactly two, No then Yes.
- `Label`: the same with ids, plus `food_count`, `answered` (up-to-date answers from Jev), `outdated`, `corrected`, `due`. Withdrawn foods count in none.
- `label_changes.apply(db, label, fields) -> None` and `label_changes.questions(db, label, fields) -> list[ChangeQuestion]`:
  - `{"type": "clears_answers", "answers", "corrections"}` when a score's levels are added, removed or reordered. Recognised by comparing the option ids in order. All answers and corrections go.
  - `{"type": "drops_corrections", "option_id", "name", "corrections"}` when an option with corrections is removed.
  - Neither is asked when there is nothing to lose.
- `wording` goes up when the question, or any option's name, description or existence changes; not on the name, tags or cutoff, and not on the order of a choice's options.
- Refusals, 422 on the field: `kind_fixed`, `unknown_option`, `duplicate`, `unknown_tag`, and `source_tag` for a tag of a data source. A name in use is the usual 409 through `commit_named`.

- [ ] **Step 1: Failing tests:** create, read and list each kind; every limit at its edge (20 and 21 options, 10 and 11 levels, blank question, cutoff 0 and 101, two options that differ only in case or outer spaces); every refusal; what raises `wording` and what doesn't; removing a choice's option deletes its numbers from the stored JSON and, once confirmed, its corrections; rewording a level's text keeps corrections, reordering levels asks and then clears; a 409 changes nothing; counts with answered, outdated, corrected and withdrawn foods; anonymous calls get 401.
- [ ] **Step 2:** `python -m pytest tests/server/test_labels_api.py -q`. Expected: FAIL.
- [ ] **Step 3: Implement.** Lock the label's row while saving (`get_or_404(..., lock=True)`). Run `gen:api`.
- [ ] **Step 4:** `python -m pytest tests/server -q`. Expected: PASS.
- [ ] **Step 5:** Commit: "Labels API".

### Task 7: Runs and Try

**Files:**
- Create: `server/label_run.py`, `server/api/label_runs.py`
- Modify: `server/api/__init__.py`
- Test: `tests/server/test_label_run.py`, `tests/server/test_label_runs_api.py`

**Interfaces — Produces:**

```
POST /api/labels/{id}/run   {again: bool = false, before: datetime|null, skip: [food id]}
  → {done, failed: [food id], remaining, stopped, before}
POST /api/labels/try        {label: LabelFields, word: str = ""}
  → {foods: [{name, groups, probabilities: [float], score, confidence}], failed: int, stopped}
stopped: null | "daily_limit" | "key_refused" | "unreachable" | "question_refused" | "bad_answers"
```

409 `already_running` while another label runs; 503 `jev_not_configured` without a key; 404 for an unknown or deleted label.

Constants in `label_run.py`: `BATCH = 40`, `AT_ONCE = 8`, `MAX_SECONDS = 60` (no request starts later), `RETRY_WAIT = 5.0`, `MAX_RETRY_WAIT = 30.0`, `TRY_FOODS = 20`.

One call to `run`:
1. Take `app.state.label_run` with `store_run.only_run`, without waiting.
2. Read the label, its question, `wording` and the due foods without `skip`; end the transaction.
3. `reserve` up to `BATCH`. None left: `daily_limit`.
4. Ask on up to `AT_ONCE` threads. `JevBadAnswer` puts the food in `failed`; when at least 5 were asked and none of the call's answers fits, stop with `bad_answers`, as then something is wrong with more than a food. `JevUnavailable` starts no more requests, waits once (`retry_after`, else 5 s; over 30 s stops at once) and retries what failed; a second time stops. Key or question refused stops at once.
5. Store all good answers in one transaction, also when stopped, with the `wording` and state that were asked. Lock the label first: if it is gone, answer 404; drop answers naming an option that is gone.
6. `remaining` is what is still due, without `failed` and `skip`. With `again`, the first call sets `before` to now and the browser sends it back.

The single retry is not counted against the daily limit, so at worst a batch counts as half of what it sent.

`try` picks from the not withdrawn foods: 20 at random, or up to 20 at random whose name contains `word`, ignoring case. It stores nothing and takes no run lock, but counts against the limit. It allows a name that is in use, as it saves nothing, and an empty name.

- [ ] **Step 1: Failing tests** (`FakeJev`, plus small `Jev`s that raise; `sleep` and the clock are parameters):
  - 100 foods end in 3 calls: 40, 40, 20; the numbers are stored; a second run does nothing.
  - A run cut after one call continues with the rest.
  - `test_label_edited_during_a_run`: the `Jev` edits the label while it answers. A changed question stores outdated answers; a removed option drops them; a deleted label gives 404 and stores nothing.
  - `test_a_food_that_never_fits`: it is in `failed`, and with `skip` the run ends with `remaining == 0`.
  - 429 once, then fine: waits as told, all stored. 429 twice: `unreachable`, the good ones kept. `retry_after=31`: no wait. Key refused; question refused. All 40 answers unfit: `bad_answers`.
  - Limit 50 with 100 foods: 40, then 10, then `daily_limit` with `remaining == 50`.
  - `again` asks every food once and ends; corrections survive it.
  - No transaction is open while asking: the `Jev` writes through another session, on SQLite too.
  - Try: stores nothing, `word="tEsT m"` finds TEST Milk, no match gives an empty list without a request.
  - 409 and 503 as above.
- [ ] **Step 2:** `python -m pytest tests/server/test_label_run.py tests/server/test_label_runs_api.py -q`. Expected: FAIL.
- [ ] **Step 3: Implement.** Run `gen:api`.
- [ ] **Step 4:** `python -m pytest tests/server -q`. Expected: PASS.
- [ ] **Step 5:** Commit: "Run a label in batches, and try it on 20 foods".

---

## Part 3: The list and the tags, on the server

### Task 8: Filtering and sorting foods

**Files:**
- Create: `server/label_filters.py`
- Modify: `server/api/data_sources.py` (`search_foods`, `FoodSummary`, `FoodPage`)
- Test: `tests/server/test_label_filters.py`

**Interfaces — Produces:** `GET /api/data-sources/{key}/foods` keeps its parameters and gains:
- `filter`, repeatable: `<label id>:<number>:<min>:<max>`. `<number>` is an option id, `score` or `confidence`. A bound may be empty, not both. Whole percents 0–100; for `score` at most one decimal. Example: `filter=3:12:80:`.
- `sort`: `<label id>:<number>:desc` or `:asc`. Absent: today's order.
- `FoodSummary.numbers: [{label_id, number, value, corrected}]`, for the filters' and sort's numbers, without doubles. `value` is the whole percent, or the score to one decimal.
- `FoodPage.unanswered: [{label_id, count}]`: foods that match the search text but lack the filter's number.

A filter or sort that can't be read, names an unknown label or option, or a number its kind doesn't have: 422 `invalid_filter` or `invalid_sort`. For yes/no only the Yes option counts.

- [ ] **Step 1: Failing tests:** `test_shown_percent_is_what_is_compared` (0.796 passes `80:`, 0.794 doesn't); at most; the range 40–60; two filters together; two on one label (score and confidence); an option that isn't the likeliest; sorted highest and lowest first with foods without the number last both ways, ties by name; the unrounded number decides the order; corrected foods as 100 and 0; outdated answers still count; a new option counts as unanswered; `unanswered` follows the search text; a filter that hides everything gives `total: 0` with the count; paging over a filtered, sorted list repeats and loses nothing; every 422; without the new parameters the answer is as before with empty `numbers` and `unanswered`.
- [ ] **Step 2:** `python -m pytest tests/server/test_label_filters.py -q`. Expected: FAIL.
- [ ] **Step 3: Implement** in Python over the whole source, as the search does now; read each named label's numbers once. Run `gen:api`.
- [ ] **Step 4:** `python -m pytest tests/server -q`. Expected: PASS, `test_source_foods_api.py` unchanged.
- [ ] **Step 5:** Commit: "Filter and sort a source's foods on label numbers".

### Task 9: A food's labels, corrections and tags

**Files:**
- Modify: `server/api/data_sources.py` (`FoodPreview`), `server/api/ingredients.py` (`create_from_source`), `server/api/labels.py`
- Test: `tests/server/test_label_corrections.py`, `tests/server/test_ingredients_from_source.py`

**Interfaces — Produces:**
- `FoodPreview.labels: [{label_id, name, kind, options: [{option_id, name, percent|null}], score, confidence, corrected_option_id, outdated, answered}]`, every label by name, unanswered ones too.
- `FoodPreview.label_tags: [{tag_id, name, label_id}]` from `tags_for`.
- `PUT /api/labels/{id}/corrections/{food_id}` `{option_id}` → 204; `DELETE` the same → 204, also when there is none. `GET /api/labels/{id}/corrections` → `[{food_id, food_name, option_id, option_name}]` by food name.
- `POST /api/ingredients/from-source` accepts tags among the food's source tags or its `label_tags` at that moment; others stay 422 `not_a_food_tag`.

- [ ] **Step 1: Failing tests:** numbers for all three kinds; correct, change, undo gives Jev's numbers back; an option of another label is 422 `unknown_option`; correcting a food that was never answered works; adding with a label tag puts it on the ingredient; a tag that stopped being offered between preview and add is refused; the label's tag deleted in between is `unknown_tag`; the same tag from two labels is offered and stored once; a later correction leaves the ingredient's tags alone.
- [ ] **Step 2:** `python -m pytest tests/server/test_label_corrections.py tests/server/test_ingredients_from_source.py -q`. Expected: FAIL.
- [ ] **Step 3: Implement.** Run `gen:api`.
- [ ] **Step 4:** `python -m pytest tests/server -q`. Expected: PASS.
- [ ] **Step 5:** Commit: "Correct a food's labels, and take their tags along".

---

## Part 4: The app

### Task 10: The Labels pages

**Files:**
- Create: `web/src/app/pages/labels/Labels.tsx`, `LabelPage.tsx`, `LabelForm.tsx`, `OptionRows.tsx`, `Corrections.tsx`, `labelDraft.ts`, `labels.css`; tests `Labels.test.tsx`, `LabelPage.test.tsx`, `labelDraft.test.ts`
- Modify: `web/src/app/routes.tsx`, `web/src/app/shell/registry.ts` (`detailRoutes`, page `settings`), `web/src/app/pages/settings/Settings.tsx` (a **Labels** part linking to the list), `web/src/i18n/en.json`

**Interfaces:**
- Consumes: Tasks 6 and 9.
- Produces: routes `/settings/labels`, `/settings/labels/new`, `/settings/labels/:id`, `/settings/labels/:id/corrections`; `labelDraft.ts` with `LabelDraft`, `emptyDraft(kind)`, `toFields(draft): LabelFields`, `draftErrors(draft)`. `LabelPage` leaves a marked place for Task 11's run and trial.

- [ ] **Step 1: Failing tests:** the list shows each label's name, kind and "2 592 of 2 606 answered", and its empty state explains labels in a sentence; the form for each kind; adding, removing and moving options with the keyboard; "Also add as a tag" shows the cutoff and a tag choice per option (Yes only for yes/no, absent for a score) with ordinary tags only and creating a new one; the kind can't be changed on a saved label; server refusals land on their fields; each 409 question is shown with its counts, No changes nothing and Yes sends `confirm`; saving a changed question with corrections says "3 corrections stay as they are" with a link to them; the corrections page changes and undoes one; delete asks and says that tags on ingredients stay; leaving with unsaved edits behaves as on the other editors.
- [ ] **Step 2:** `npm --prefix web test -- src/app/pages/labels`. Expected: FAIL.
- [ ] **Step 3: Implement** with the existing `Field`, `Segmented`, `Select`, `tagPicker`, `useConfirm`, `useLoad` and `LoadState`.
- [ ] **Step 4:** `npm --prefix web run lint && npm --prefix web run typecheck && npm --prefix web test`. Expected: PASS.
- [ ] **Step 5:** Commit: "Labels pages in Settings".

### Task 11: Run and Try in the app

**Files:**
- Create: `web/src/app/stores/labelRun.ts` + test; `web/src/app/pages/labels/RunLabel.tsx`, `TryLabel.tsx`, `Labels.run.test.tsx`; `web/src/app/hooks/useJevConfigured.ts`
- Modify: `web/src/app/pages/labels/LabelPage.tsx`, `web/src/i18n/en.json`

**Interfaces — Produces:** `labelRun: Readable<{labelId: number | null, phase: 'idle' | 'running' | 'stopping', done: number, failed: number, remaining: number | null, end: LabelRunEnd | null}>`, `startLabelRun(labelId, {again})`, `stopLabelRun()`, `resetLabelRun()` for tests. `LabelRunEnd`: `'finished' | 'stopped' | 'daily_limit' | 'key_refused' | 'unreachable' | 'question_refused' | 'bad_answers' | 'already_running' | 'label_gone' | 'signed_out' | 'lost' | 'error'`.

It is its own store on `createState`, not `productRun`'s `createRun`: that one queues behind Mathem's runs and reloads products after each answer.

- [ ] **Step 1: Failing tests:** calls repeat until `remaining` is 0, passing `skip` and `before` on; two answers in a row with nothing done or failed end as `error` instead of going on for ever; Stop ends after the call on its way; the run goes on when the page is left and shows its progress on return; another label's page says which label is running and its Run is off; each end has its text with how many foods remain; skipped foods are counted at the end; Run is off with unsaved edits, saying to save first; without a key both buttons are off with the reason; "Run all again" asks first, naming the number of foods; Try sends the form as it stands, shows every number per food, takes a word, and says so when no food matches.
- [ ] **Step 2:** `npm --prefix web test -- labelRun Labels.run`. Expected: FAIL.
- [ ] **Step 3: Implement.** Progress is announced through a `role="status"` line at most every quarter, as in `RunProgress.tsx`.
- [ ] **Step 4:** Lint, typecheck and all tests as in Task 10. Expected: PASS.
- [ ] **Step 5:** Commit: "Run and try labels from the app".

### Task 12: Filters, sorting, corrections and tags in Add from data source

**Files:**
- Create: `web/src/app/pages/add-from-source/LabelFilters.tsx`, `FoodLabels.tsx`, `labelQuery.ts`, and tests for each
- Modify: `Finder.tsx`, `useFoodSearch.ts`, `FoodToAdd.tsx`, `add-from-source.css` in the same folder; `web/src/i18n/en.json`

**Interfaces — Produces:** `labelQuery.ts`: `LabelFilter {labelId, number: number | 'score' | 'confidence', min: number | null, max: number | null}`, `LabelSort {labelId, number, desc}`, `filterParam(f): string`, `sortParam(s): string`. `useFoodSearch(sourceKey, query, filters, sort)`; its load key includes both.

- [ ] **Step 1: Failing tests:**
  - Without labels the sheet is as today, and the existing tests pass unchanged.
  - A new filter starts at "at least 80 %", a score's without a bound, and isn't sent until it has one; "at least" and "at most" together; two filters; removing one.
  - Changing a filter or the sort starts again from the first 20; Show more keeps them; an answer that arrives late for an older filter is ignored.
  - A row reads "Base ingredient 91 %", and "Base ingredient · yours" when corrected.
  - "3 not shown: no answer for Kind of food"; a filter with outdated answers says so.
  - With no food left the list names the filters and has a button that removes them.
  - Filters are gone when the sheet is opened again, and kept through Back to results.
  - The chosen food shows every label's numbers; correcting and undoing one updates its numbers and offered tags without losing the typed name or switched tags, and the list is fresh after Back.
  - Label tags stand beside the food groups', on at first, and are sent with Add when on.
- [ ] **Step 2:** `npm --prefix web test -- src/app/pages/add-from-source`. Expected: FAIL.
- [ ] **Step 3: Implement.** Percent inputs are whole numbers 0–100 and are sent 300 ms after the last key, like the search.
- [ ] **Step 4:** Lint, typecheck and all tests. Expected: PASS.
- [ ] **Step 5:** Commit: "Filter, sort, correct and tag foods by label".

### Task 13: End to end, deploy settings and docs

**Files:**
- Create: `web/e2e/labels.e2e.ts`
- Modify: `.github/workflows/ci.yml`, `docs/deploy.md`, `README.md`, `GLOSSARY.md`, the spec's status

- [ ] **Step 1:** Write the flow against the fake Jev and `testsource`: make "Kind of food" with a tag, try it, run it, open Add from data source, filter at 80 %, correct a food, add it, and see its tag on the ingredient.
- [ ] **Step 2:** `ci.yml`: `-e JEV_FAKE=true` for the e2e container. In the deploy step, `JEV_ENABLED=true` adds the secret `JEV_API_KEY=jev-api-key:latest`; `JEV_MODEL` and `JEV_DAILY_LIMIT` go the way of `AI_MODEL`; `JEV_FAKE` set stops the deploy, and it is always among the removed, like `STORE_FAKE`.
- [ ] **Step 3:** `docs/deploy.md` gets "5d. Labels with Jev (optional)", modelled on 5b: the user creates the secret and gives the app access to it. Nothing here is run against the user's cloud project by an agent.
- [ ] **Step 4:** Add the spec's four terms to `GLOSSARY.md`, a section and the settings to `README.md`, and set the spec's status to built with any differences.
- [ ] **Step 5:** Run everything: `python -m pytest`, again with `TEST_DATABASE_URL` on a local Postgres, the web checks, and the e2e suite against a local container. Expected: PASS.
- [ ] **Step 6:** Commit: "Labels: end-to-end flow, deploy settings and docs".
