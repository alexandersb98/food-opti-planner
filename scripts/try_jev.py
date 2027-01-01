"""Try Jev on 60 Swedish food names before building food labels (run by hand).

`pick` writes the foods to mark, scripts/jev_trial/foods.csv. `run` asks Jev two
questions about each, in English and in Swedish, and compares the answers with
the marks. It makes 240 real calls with the key in JEV_API_KEY. It is never run
by the tests. See scripts/jev_trial/README.md.
"""

import argparse
import csv
import gzip
import io
import json
import math
import os
import random
import sys
import time
from collections import Counter
from collections.abc import Callable, Mapping, Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict, dataclass, replace
from pathlib import Path
from statistics import mean

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from server.jev.client import (  # noqa: E402
    HttpJev,
    Jev,
    JevBadAnswer,
    JevKeyRefused,
    JevQuestionRefused,
    JevUnavailable,
    Option,
    Question,
    food_state,
)

DATA_FILE = ROOT / "server" / "data_sources" / "livsmedelsverket.json.gz"
FOODS_CSV = ROOT / "scripts" / "jev_trial" / "foods.csv"
COLUMNS = ("key", "name", "groups", "spice", "kind")
GROUP_SEPARATOR = " | "  # group names hold commas
# How many foods to take from each group, and how many from all the other groups.
FROM_GROUPS = {
    "Kryddor": 8,
    "Salt": 4,
    "Köttprodukter kötträtter": 6,
    "Potatisprodukter potatisrätter": 6,
    "Grönsaks- rotfrukts- baljväxträtter o produkter": 6,
    "Fisk o skaldjursprodukter o rätter": 6,
}
FROM_OTHER_GROUPS = 24

SPICE = ("yes", "no")  # what the user may mark
KINDS = ("base", "component", "dish", "neither")  # also the order of the kind question's options
MARKS = {"spice": SPICE, "kind": KINDS}

_NO_YES = (Option("no"), Option("yes"))
QUESTIONS = {
    ("spice", "English"): Question(
        "yes_no",
        "Is this food a spice, a herb or a spice mix used for seasoning?",
        _NO_YES,
    ),
    ("spice", "Swedish"): Question(
        "yes_no", "Är detta livsmedel en krydda, en ört eller en kryddblandning?", _NO_YES
    ),
    ("kind", "English"): Question(
        "choice",
        "What kind of food is this?",
        (
            Option("Base ingredient", "raw or barely processed, used for cooking"),
            Option(
                "Dish component",
                "prepared, and usually combined with other things to make a meal, "
                "such as boiled rice",
            ),
            Option("Complete dish", "a meal on its own"),
            Option("Neither", "none of these, such as sweets, snacks or drinks"),
        ),
    ),
    ("kind", "Swedish"): Question(
        "choice",
        "Vilken sorts livsmedel är detta?",
        (
            Option("Basråvara", "rå eller lite bearbetad, används i matlagning"),
            Option(
                "Del av en rätt",
                "tillagad, och kombineras oftast med annat till en måltid, som kokt ris",
            ),
            Option("Färdig rätt", "en måltid för sig"),
            Option("Inget av dessa", "inget av ovanstående, som godis, snacks eller dryck"),
        ),
    ),
}

ALONE = 20  # the first requests go one at a time, to time a request on its own
TOGETHER = 8
RETRY_WAIT = 1.0  # seconds, when Jev does not say
LONGEST_WAIT = 30.0
ALL_FOODS = 2606  # in Livsmedelsverket's data
PRICE = 0.042  # USD per million input tokens
SURE = 80  # percent
BANDS = (
    ("under 50", 0),
    ("50–59", 50),
    ("60–69", 60),
    ("70–79", 70),
    ("80–89", 80),
    ("90–100", 90),
)


class Stop(Exception):
    """Ends the script with its text as the only line."""


@dataclass(frozen=True)
class Row:
    key: str
    name: str
    groups: tuple[str, ...]
    spice: str = ""
    kind: str = ""


@dataclass(frozen=True)
class Asked:
    """One request: a food, a question in a language, and what came back."""

    key: str
    question: str  # "spice" or "kind"
    language: str
    alone: bool  # asked with no other request under way
    probabilities: tuple[float, ...] | None = None  # in the options' order
    seconds: float = 0.0
    tokens: int = 0
    model: str = ""
    error: str = ""  # why there is no answer
    retried: str = ""  # why it was asked a second time


@dataclass(frozen=True)
class Graded:
    name: str
    mark: str
    answer: str
    certainty: int  # percent
    probabilities: tuple[float, ...]  # Jev's, in the options' order

    @property
    def right(self) -> bool:
        return self.answer == self.mark


@dataclass(frozen=True)
class Variant:
    """How one question in one language went."""

    question: str
    language: str
    asked: int
    graded: tuple[Graded, ...]  # the foods that got an answer
    tokens: float | None  # per food

    @property
    def title(self) -> str:
        return f"{self.question.title()}, {self.language}"

    @property
    def right(self) -> int:
        return sum(g.right for g in self.graded)

    @property
    def wrong(self) -> list[Graded]:
        return [g for g in self.graded if not g.right]

    @property
    def sure(self) -> list[Graded]:
        return [g for g in self.graded if g.certainty >= SURE]

    @property
    def sure_right(self) -> int:
        return sum(g.right for g in self.sure)

    @property
    def bands(self) -> dict[str, tuple[int, int]]:
        """Band name -> (right, answered)."""
        bands = {name: (0, 0) for name, _ in BANDS}
        for g in self.graded:
            name = [name for name, lowest in BANDS if g.certainty >= lowest][-1]
            right, total = bands[name]
            bands[name] = (right + g.right, total + 1)
        return bands

    @property
    def baseline(self) -> tuple[str, int]:
        """The commonest mark, and how many foods always answering it gets right."""
        counts = Counter(g.mark for g in self.graded).most_common(1)
        return counts[0] if counts else ("", 0)

    @property
    def confusion(self) -> dict[str, dict[str, int]]:
        """Mark -> Jev's answer -> how many foods."""
        counts = Counter((g.mark, g.answer) for g in self.graded)
        marks = MARKS[self.question]
        return {mark: {answer: counts[mark, answer] for answer in marks} for mark in marks}

    # The last four are for the spice question.

    @property
    def marked_yes(self) -> int:
        return sum(g.mark == "yes" for g in self.graded)

    @property
    def found(self) -> int:
        return sum(g.mark == "yes" and g.answer == "yes" for g in self.graded)

    @property
    def marked_no(self) -> int:
        return sum(g.mark == "no" for g in self.graded)

    @property
    def false_alarms(self) -> int:
        return sum(g.mark == "no" and g.answer == "yes" for g in self.graded)


@dataclass(frozen=True)
class Report:
    foods: int
    requests: int
    variants: tuple[Variant, ...]
    failures: list[tuple[str, str, str, str]]  # food, question, language, why
    seconds_alone: float | None
    seconds_together: float | None
    tokens: float | None  # per food for one label
    untold: int  # answers without a token count
    retries: dict[str, int]  # why a request was asked twice -> how many
    price: float
    price_given: bool  # False: PRICE, which nobody has confirmed
    models: tuple[str, ...]

    @property
    def cost(self) -> float | None:
        """One label on every food, in USD."""
        return None if self.tokens is None else cost_of(self.tokens, self.price)


def cost_of(tokens: float, price: float) -> float:
    return tokens * ALL_FOODS * price / 1_000_000


# The foods


def pick_foods(data: dict) -> list[Row]:
    """The 60 foods to mark, the same every time."""
    pick = random.Random(1)
    picked: dict[str, dict] = {}
    for group, count in FROM_GROUPS.items():
        in_group = [f for f in data["foods"] if group in f["groups"] and f["key"] not in picked]
        picked.update((food["key"], food) for food in pick.sample(in_group, count))
    others = [f for f in data["foods"] if not FROM_GROUPS.keys() & set(f["groups"])]
    picked.update((food["key"], food) for food in pick.sample(others, FROM_OTHER_GROUPS))
    return [Row(f["key"], f["name"], tuple(f["groups"])) for f in picked.values()]


def read_rows(path: Path) -> list[Row]:
    """The CSV as written here or as saved again by Excel, Swedish or not."""
    raw = path.read_bytes()
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = raw.decode("cp1252", errors="replace")
    header = text.split("\n", 1)[0]
    reader = csv.DictReader(io.StringIO(text), delimiter=";" if ";" in header else ",")
    if not set(COLUMNS) <= set(reader.fieldnames or ()):
        raise Stop(f"{path} does not have the columns {', '.join(COLUMNS)}")
    rows = []
    for line in reader:
        values = {column: (line[column] or "").strip() for column in COLUMNS}
        if any(values.values()):
            groups = values["groups"]
            rows.append(
                Row(
                    key=values["key"],
                    name=values["name"],
                    groups=tuple(groups.split(GROUP_SEPARATOR)) if groups else (),
                    spice=values["spice"].lower(),
                    kind=values["kind"].lower(),
                )
            )
    return rows


def write_rows(path: Path, rows: Sequence[Row]) -> None:
    # The BOM makes Excel read å, ä and ö.
    with path.open("w", encoding="utf-8-sig", newline="") as file:
        # Swedish Excel puts a comma-separated file in one column.
        writer = csv.writer(file, delimiter=";", lineterminator="\n")
        writer.writerow(COLUMNS)
        for row in rows:
            groups = GROUP_SEPARATOR.join(row.groups)
            writer.writerow((row.key, row.name, groups, row.spice, row.kind))


def pick(path: Path) -> None:
    if path.exists() and any(row.spice or row.kind for row in read_rows(path)):
        raise Stop(f"{path} already has marks, so it is left as it is")
    with gzip.open(DATA_FILE, "rt", encoding="utf-8") as file:
        rows = pick_foods(json.load(file))
    path.parent.mkdir(parents=True, exist_ok=True)
    write_rows(path, rows)
    print(f"Wrote {len(rows)} foods to {path}")


def marked_rows(path: Path) -> list[Row]:
    if not path.exists():
        raise Stop(f"{path} is missing: run `pick` first")
    rows = read_rows(path)
    if not rows:
        raise Stop(f"{path} has no foods")
    kinds = f"{', '.join(KINDS[:-1])} or {KINDS[-1]}"
    for row in rows:
        if row.spice not in SPICE or row.kind not in KINDS:
            raise Stop(
                f"Not marked: {row.name} (key {row.key}). spice must be yes or no, "
                f"and kind {kinds}. Nothing was asked."
            )
    return rows


# Asking


def ask_all(
    jev: Jev,
    rows: Sequence[Row],
    *,
    sleep: Callable[[float], None],
    clock: Callable[[], float],
    received: list[Asked],
) -> list[Asked]:
    """Every question about every food. A refused key or question raises; other
    failures are kept in the result. `received` gets each result as it comes, so
    that it outlasts a refusal."""

    def ask(request: tuple[Row, str, str], alone: bool) -> Asked:
        asked = attempt_twice(request, alone)
        received.append(asked)  # appending is thread-safe
        return asked

    def attempt_twice(request: tuple[Row, str, str], alone: bool) -> Asked:
        row, question, language = request
        asked = Asked(row.key, question, language, alone)
        for attempt in (1, 2):
            started = clock()
            try:
                answer = jev.ask(food_state(row.name, row.groups), QUESTIONS[question, language])
            except JevQuestionRefused as exc:
                raise Stop(
                    f"Jev refused the {question.title()} question in {language}, "
                    f"so the run stopped: {exc}"
                ) from None
            except JevBadAnswer as exc:
                return replace(asked, error=str(exc))
            except JevUnavailable as exc:
                if attempt == 2:
                    return replace(asked, error=str(exc))
                asked = replace(asked, retried=str(exc))
                wait = RETRY_WAIT if exc.retry_after is None else exc.retry_after
                sleep(min(wait, LONGEST_WAIT))
            else:
                return replace(
                    asked,
                    probabilities=answer.probabilities,
                    seconds=clock() - started,
                    tokens=answer.input_tokens,
                    model=answer.model,
                )

    requests = [(row, *variant) for row in rows for variant in QUESTIONS]
    answers = [ask(request, True) for request in requests[:ALONE]]
    with ThreadPoolExecutor(TOGETHER) as pool:
        answers += pool.map(lambda request: ask(request, False), requests[ALONE:])
    return answers


# The report


def percent(probability: float) -> int:
    """A whole percent, half up. The inner round drops float noise (54.4999...)."""
    return math.floor(round(probability * 100, 6) + 0.5)


def grade(row: Row, asked: Asked) -> Graded:
    if asked.question == "spice":
        yes = asked.probabilities[1]
        answer, certainty = ("yes" if yes >= 0.5 else "no"), max(yes, 1 - yes)
    else:
        certainty = max(asked.probabilities)
        answer = KINDS[asked.probabilities.index(certainty)]
    mark = getattr(row, asked.question)
    return Graded(row.name, mark, answer, percent(certainty), asked.probabilities)


def score_answers(
    rows: Sequence[Row], asked: Sequence[Asked], price: float | None = None
) -> Report:
    foods = {row.key: row for row in rows}
    answered = [a for a in asked if a.probabilities is not None]
    variants = []
    for question, language in QUESTIONS:
        mine = [a for a in asked if (a.question, a.language) == (question, language)]
        if mine:
            got = [a for a in mine if a.probabilities is not None]
            graded = tuple(grade(foods[a.key], a) for a in got)
            tokens = _mean([a.tokens for a in got if a.tokens])
            variants.append(Variant(question, language, len(mine), graded, tokens))
    return Report(
        foods=len(rows),
        requests=len(asked),
        variants=tuple(variants),
        failures=[
            (foods[a.key].name, a.question, a.language, a.error)
            for a in asked
            if a.probabilities is None
        ],
        seconds_alone=_mean([a.seconds for a in answered if a.alone]),
        seconds_together=_mean([a.seconds for a in answered if not a.alone]),
        tokens=_mean([a.tokens for a in answered if a.tokens]),
        untold=sum(not a.tokens for a in answered),
        retries=dict(Counter(a.retried for a in asked if a.retried)),
        price=PRICE if price is None else price,
        price_given=price is not None,
        models=tuple(sorted({a.model for a in answered})),
    )


def _mean(values: Sequence[float]) -> float | None:
    return mean(values) if values else None


def as_markdown(report: Report) -> str:
    lines = ["# Trial of Jev on Swedish food names", "", *_summary(report)]

    lines += ["", "## Right answers by how certain Jev was", ""]
    lines += _table(
        ["Certainty", *(v.title for v in report.variants)],
        [
            [f"{name}%", *("{} of {}".format(*v.bands[name]) for v in report.variants)]
            for name, _ in BANDS
        ],
    )

    kinds = [v for v in report.variants if v.question == "kind"]
    if kinds:
        lines += ["", "## Which kinds get mixed up", ""]
        lines.append(
            "Each row is your mark, each column the kind Jev found likeliest. "
            "Foods without an answer are not counted."
        )
    for v in kinds:
        lines += ["", f"### {v.title}", ""]
        lines += _table(
            ["Your mark", *KINDS],
            [[mark, *answers.values()] for mark, answers in v.confusion.items()],
        )

    lines += ["", "## Wrong answers"]
    for v in report.variants:
        lines += ["", f"### {v.title}", ""]
        if v.wrong:
            lines += _wrong_answers(v)
        else:
            lines.append("None." if v.graded else "Nothing was answered.")

    lines += ["", "## Tokens and cost by question", ""]
    lines += _table(
        ["Question", "Tokens per food", f"Cost for {ALL_FOODS} foods"],
        [
            [
                v.title,
                "unknown" if v.tokens is None else f"{v.tokens:.0f}",
                "unknown" if v.tokens is None else _dollars(cost_of(v.tokens, report.price)),
            ]
            for v in report.variants
        ],
    )

    if report.failures:
        lines += ["", "## Requests without a usable answer", ""]
        lines += _table(
            ["Food", "Question", "Language", "Why"],
            [[food, q.title(), language, why] for food, q, language, why in report.failures],
        )
    return "\n".join(lines) + "\n"


def _wrong_answers(variant: Variant) -> list[str]:
    """For kind, how likely Jev found each of the four; for spice, its certainty."""
    every = variant.question == "kind"
    return _table(
        ["Food", "Your mark", "Jev's answer", *(KINDS if every else ["Certainty"])],
        [
            [g.name, g.mark, g.answer]
            + ([f"{percent(p)}%" for p in g.probabilities] if every else [f"{g.certainty}%"])
            for g in variant.wrong
        ],
    )


def _summary(report: Report) -> list[str]:
    failed = len(report.failures)
    lines = ["## In short", ""]
    lines.append(f"- {report.foods} foods, {report.requests} requests to Jev.")
    if failed:
        lines.append(
            f"- {failed} of {report.requests} requests got no usable answer. They are listed "
            "at the end and left out of all numbers."
        )
    else:
        lines.append("- Every request got an answer.")
    lines += [""]
    lines += _table(
        [
            "Question",
            "Language",
            "Right",
            "Right if always guessing your commonest mark",
            f"At least {SURE}% certain",
            "Right among those",
        ],
        [
            [
                v.question.title(),
                v.language,
                _share(v.right, len(v.graded)),
                _share(v.baseline[1], len(v.graded)),
                _share(len(v.sure), len(v.graded)),
                _share(v.sure_right, len(v.sure)),
            ]
            for v in report.variants
        ],
    )
    lines += [""]
    lines += [
        f"- {v.title}: found {v.found} of {v.marked_yes} marked spices and called "
        f"{v.false_alarms} of {v.marked_no} other foods a spice."
        for v in report.variants
        if v.question == "spice"
    ]
    lines.append(
        f"- Time per request: {_time(report.seconds_alone)} alone, "
        f"{_time(report.seconds_together)} when {TOGETHER} are asked at a time."
    )
    if report.retries:
        reasons = ", ".join(f"{why} ({count})" for why, count in report.retries.items())
        lines.append(
            f"- {sum(report.retries.values())} requests had to be asked twice: {reasons}."
        )
    else:
        lines.append("- No request had to be asked twice.")
    source = (
        "the price you gave"
        if report.price_given
        else "an assumed price, listed by third parties; change it with --price"
    )
    basis = f"at ${report.price:g} per million input tokens, {source}"
    if report.tokens is None:
        lines.append(f"- Cost of one label on all {ALL_FOODS} foods: unknown ({basis}).")
    else:
        lines.append(
            f"- Cost of one label on all {ALL_FOODS} foods: about {_dollars(report.cost)} "
            f"({report.tokens:.0f} tokens per food, {basis})."
        )
    if report.untold:
        lines.append(f"- Jev gave no token count for {report.untold} answers.")
    if report.models:
        lines.append(f"- Model that answered: {', '.join(report.models)}.")
    lines += [
        "",
        "Certainty is how likely Jev itself says its answer is. The certainty can be "
        f"trusted as a filter if, among the answers Jev calls at least {SURE}% certain, at "
        "least about 8 in 10 are right. With 60 foods this is only a rough indication.",
    ]
    return lines


def _table(header: Sequence[str], rows: Sequence[Sequence[str]]) -> list[str]:
    def line(cells: Sequence[str]) -> str:
        return "| " + " | ".join(str(cell).replace("|", "\\|") for cell in cells) + " |"

    return [line(header), "|" + "---|" * len(header), *(line(row) for row in rows)]


def _share(part: int, whole: int) -> str:
    text = f"{part} of {whole}"
    return f"{text} ({percent(part / whole)}%)" if whole else text


def _time(seconds: float | None) -> str:
    return "unknown" if seconds is None else f"{seconds:.2f} s"


def _dollars(amount: float) -> str:
    return f"${amount:.2f}" if amount >= 0.1 else f"${amount:.4f}"


# The commands


def save(path: Path, rows: Sequence[Row], asked: Sequence[Asked]) -> None:
    """The marks and the raw answers, as JSON."""
    saved = {"foods": [asdict(row) for row in rows], "answers": [asdict(a) for a in asked]}
    path.write_text(json.dumps(saved, ensure_ascii=False, indent=1), encoding="utf-8")


def run(
    out: Path,
    price: float | None,
    *,
    foods_path: Path,
    environ: Mapping[str, str],
    make_jev: Callable[[str], Jev],
    sleep: Callable[[float], None],
    clock: Callable[[], float],
) -> None:
    rows = marked_rows(foods_path)
    key = environ.get("JEV_API_KEY", "").strip()
    if not key:
        raise Stop("Set JEV_API_KEY to your Jev key")
    raw = out.with_suffix(".json")
    if raw == out:
        raise Stop("--out is the report, so it cannot end in .json")
    out.parent.mkdir(parents=True, exist_ok=True)  # before paying for answers
    print(f"Asking Jev {len(rows) * len(QUESTIONS)} questions...", flush=True)
    received: list[Asked] = []
    try:
        asked = ask_all(make_jev(key), rows, sleep=sleep, clock=clock, received=received)
    except (JevKeyRefused, Stop) as exc:
        message = str(exc)
        if isinstance(exc, JevKeyRefused):
            message = f"Jev refused the key, so the run stopped: {exc}"
        if received:  # never replace an older file with nothing
            save(raw, rows, received)
            message += f". What had come back is in {raw}"
        raise Stop(message) from None
    save(raw, rows, asked)
    out.write_text(as_markdown(score_answers(rows, asked, price)), encoding="utf-8")
    print(f"Wrote the report to {out} and the raw answers to {raw}")


def main(
    argv: Sequence[str] | None = None,
    *,
    foods_path: Path = FOODS_CSV,
    environ: Mapping[str, str] = os.environ,
    make_jev: Callable[[str], Jev] = HttpJev,
    sleep: Callable[[float], None] = time.sleep,
    clock: Callable[[], float] = time.monotonic,
) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("pick", help="write the foods to mark")
    asking = commands.add_parser("run", help="ask Jev and write the report")
    asking.add_argument("--out", type=Path, required=True, help="the report, such as report.md")
    asking.add_argument(
        "--price",
        type=float,
        help=f"USD per million input tokens (assumed to be {PRICE} if left out)",
    )
    args = parser.parse_args(argv)
    try:
        if args.command == "pick":
            pick(foods_path)
        else:
            run(
                args.out,
                args.price,
                foods_path=foods_path,
                environ=environ,
                make_jev=make_jev,
                sleep=sleep,
                clock=clock,
            )
    except Stop as exc:
        print(exc, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
