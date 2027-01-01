import gzip
import importlib.util
import json
import sys
import threading
from pathlib import Path

import pytest

from server.jev.client import (
    JevBadAnswer,
    JevKeyRefused,
    JevQuestionRefused,
    JevUnavailable,
)
from server.jev.fake import FakeJev

ROOT = Path(__file__).parents[2]
SCRIPT = ROOT / "scripts" / "try_jev.py"

spec = importlib.util.spec_from_file_location("try_jev", SCRIPT)
tj = importlib.util.module_from_spec(spec)
sys.modules["try_jev"] = tj  # dataclasses looks the module up
spec.loader.exec_module(tj)

KEY = "sk-test-very-secret"
GROUPS = (
    "Köttprodukter kötträtter",
    "Potatisprodukter potatisrätter",
    "Grönsaks- rotfrukts- baljväxträtter o produkter",
    "Fisk o skaldjursprodukter o rätter",
)


def food_data():
    with gzip.open(tj.DATA_FILE, "rt", encoding="utf-8") as file:
        return json.load(file)


def rows(count=60, **changes):
    """Marked foods: every fifth is a spice; kinds take turns."""
    return [
        tj.Row(
            key=str(i),
            name=f"Mat {i:02}",
            groups=("Kryddor",),
            **{"spice": "yes" if i % 5 == 0 else "no", "kind": tj.KINDS[i % 4], **changes},
        )
        for i in range(count)
    ]


def marked_file(tmp_path, foods):
    path = tmp_path / "foods.csv"
    tj.write_rows(path, foods)
    return path


def run(tmp_path, jev, foods=None, *, key=KEY, sleeps=None, extra=()):
    path = marked_file(tmp_path, rows() if foods is None else foods)
    out = tmp_path / "report.md"
    ticks = iter(range(10_000))
    code = tj.main(
        ["run", "--out", str(out), *extra],
        environ={} if key is None else {"JEV_API_KEY": key},
        make_jev=lambda given: jev,
        sleep=(sleeps if sleeps is not None else []).append,
        clock=lambda: next(ticks) * 0.5,
        foods_path=path,
    )
    return code, out


class Failing(FakeJev):
    """FakeJev that raises the errors queued for a food's name, then answers."""

    def __init__(self, errors):
        super().__init__()
        self.errors = errors

    def ask(self, state, question):
        queued = self.errors.get(state["food"])
        if queued:
            self.calls.append((dict(state), question))
            raise queued.pop(0)
        return super().ask(state, question)


# pick


def test_pick_is_stable_and_has_the_spices():
    data = food_data()

    picked = tj.pick_foods(data)

    assert picked == tj.pick_foods(data)
    assert len({row.key for row in picked}) == len(picked) == 60
    spices = {food["key"] for food in data["foods"] if "Kryddor" in food["groups"]}
    assert len(spices) == 8
    assert spices <= {row.key for row in picked}
    count = lambda group: sum(group in row.groups for row in picked)  # noqa: E731
    assert count("Salt") == 4
    assert [count(group) for group in GROUPS] == [6, 6, 6, 6]
    named = {"Kryddor", "Salt", *GROUPS}
    assert sum(not named & set(row.groups) for row in picked) == 24
    assert all(row.spice == row.kind == "" for row in picked)


def test_pick_writes_a_file_excel_can_read(tmp_path):
    path = tmp_path / "foods.csv"

    assert tj.main(["pick"], foods_path=path) == 0

    assert path.read_bytes().startswith(b"\xef\xbb\xbfkey;name;groups;spice;kind\n")
    assert tj.read_rows(path) == tj.pick_foods(food_data())


def test_pick_overwrites_an_unmarked_file(tmp_path):
    path = marked_file(tmp_path, rows(2, spice="", kind=""))

    assert tj.main(["pick"], foods_path=path) == 0

    assert len(tj.read_rows(path)) == 60


@pytest.mark.parametrize("mark", [{"spice": "yes"}, {"kind": "dish"}, {"kind": "hmm"}])
def test_pick_never_overwrites_marks(tmp_path, capsys, mark):
    foods = rows(3, spice="", kind="")
    foods[2] = tj.Row("2", "Mat 02", ("Salt",), **{"spice": "", "kind": "", **mark})
    path = marked_file(tmp_path, foods)
    before = path.read_bytes()

    assert tj.main(["pick"], foods_path=path) == 1

    assert path.read_bytes() == before
    assert "marks" in capsys.readouterr().err


def test_pick_leaves_a_file_it_cannot_read(tmp_path, capsys):
    path = tmp_path / "foods.csv"
    path.write_text("mina,anteckningar\n1,2\n", encoding="utf-8")

    assert tj.main(["pick"], foods_path=path) == 1

    assert path.read_text(encoding="utf-8") == "mina,anteckningar\n1,2\n"


def test_the_committed_file_is_separated_by_semicolons():
    header = tj.FOODS_CSV.read_bytes().split(b"\n", 1)[0]

    assert header == b"\xef\xbb\xbfkey;name;groups;spice;kind"


def test_reads_a_file_separated_by_commas(tmp_path):
    path = tmp_path / "foods.csv"
    path.write_text('key,name,groups,spice,kind\n7,"Räkor, kokta",Salt,no,dish\n', "utf-8")

    assert tj.read_rows(path) == [tj.Row("7", "Räkor, kokta", ("Salt",), "no", "dish")]


@pytest.mark.parametrize("encoding", ["utf-8-sig", "utf-8", "cp1252"])
def test_reads_what_swedish_excel_saves(tmp_path, encoding):
    path = tmp_path / "foods.csv"
    text = (
        "key;name;groups;spice;kind\r\n"
        "7;Räkor, kokta;Fisk, kokt | Salt; Yes ;DISH\r\n"
        ";;;;\r\n"
    )
    path.write_bytes(text.encode(encoding))

    assert tj.read_rows(path) == [
        tj.Row("7", "Räkor, kokta", ("Fisk, kokt", "Salt"), "yes", "dish")
    ]


# run: refusals


@pytest.mark.parametrize(
    "change", [{"spice": ""}, {"kind": ""}, {"spice": "ja"}, {"kind": "other"}]
)
def test_run_refuses_unmarked_foods(tmp_path, capsys, change):
    foods = rows()
    for i in (3, 9):
        marks = {"spice": "no", "kind": "base", **change}
        foods[i] = tj.Row(str(i), f"Mat {i:02}", ("Salt",), **marks)
    jev = FakeJev()

    code, out = run(tmp_path, jev, foods)

    error = capsys.readouterr().err
    assert code == 1
    assert "Mat 03" in error and "Mat 09" not in error
    assert "kind base, component, dish or neither." in error
    assert error.count("\n") == 1
    assert jev.calls == []
    assert not out.exists()


@pytest.mark.parametrize("key", [None, "", "  \n"])
def test_run_needs_a_key(tmp_path, capsys, key):
    code, _ = run(tmp_path, FakeJev(), key=key)

    assert code == 1
    assert "JEV_API_KEY" in capsys.readouterr().err


@pytest.mark.parametrize("error", [JevKeyRefused, JevQuestionRefused])
@pytest.mark.parametrize("food", ["Mat 00", "Mat 30"])  # asked alone, and 8 at a time
def test_a_refusal_ends_the_run(tmp_path, capsys, error, food):
    jev = Failing({food: [error("Jev answered with status 401")]})

    code, out = run(tmp_path, jev)

    message = capsys.readouterr().err
    assert code == 1
    assert "status 401" in message and message.count("\n") == 1
    assert KEY not in message
    assert not out.exists()
    if food == "Mat 00":
        assert len(jev.calls) == 1


class Refusing(FakeJev):
    """FakeJev that refuses one question text."""

    def __init__(self, text):
        super().__init__()
        self.text = text

    def ask(self, state, question):
        if question.text == self.text:
            raise JevQuestionRefused("Jev answered with status 422")
        return super().ask(state, question)


def test_a_refused_question_is_named_and_earlier_answers_are_kept(tmp_path, capsys):
    jev = Refusing("Vilken sorts livsmedel är detta?")  # the fourth request

    code, out = run(tmp_path, jev)

    message = capsys.readouterr().err
    assert code == 1 and message.count("\n") == 1
    assert "the Kind question in Swedish" in message and "status 422" in message
    raw = out.with_suffix(".json")
    assert str(raw) in message
    saved = json.loads(raw.read_text(encoding="utf-8"))
    assert [(a["question"], a["language"]) for a in saved["answers"]] == [
        ("spice", "English"),
        ("spice", "Swedish"),
        ("kind", "English"),
    ]
    assert all(a["probabilities"] for a in saved["answers"])
    assert len(saved["foods"]) == 60
    assert not out.exists()


def test_answers_from_the_parallel_part_are_kept_too(tmp_path):
    jev = Failing({"Mat 30": [JevKeyRefused("Jev answered with status 401")]})

    code, out = run(tmp_path, jev)

    saved = json.loads(out.with_suffix(".json").read_text(encoding="utf-8"))
    assert code == 1
    assert len(saved["answers"]) == len(jev.calls) - 1  # all but the refused one


def test_a_refusal_before_any_answer_leaves_an_older_file_alone(tmp_path):
    (tmp_path / "report.json").write_text("older", encoding="utf-8")

    run(tmp_path, Failing({"Mat 00": [JevKeyRefused("Jev answered with status 401")]}))

    assert (tmp_path / "report.json").read_text(encoding="utf-8") == "older"


# run: asking


def test_run_asks_both_questions_in_both_languages(tmp_path):
    jev = FakeJev()

    code, _ = run(tmp_path, jev, rows(1))

    assert code == 0
    assert all(state == {"food": "Mat 00", "food_group": "Kryddor"} for state, _ in jev.calls)
    asked = {question.text: question for _, question in jev.calls}
    assert set(asked) == {
        "Is this food a spice, a herb or a spice mix used for seasoning?",
        "Är detta livsmedel en krydda, en ört eller en kryddblandning?",
        "What kind of food is this?",
        "Vilken sorts livsmedel är detta?",
    }
    spice = asked["Är detta livsmedel en krydda, en ört eller en kryddblandning?"]
    assert spice.kind == "yes_no"
    assert [option.description for option in spice.options] == [None, None]
    kind = asked["Vilken sorts livsmedel är detta?"]
    assert kind.kind == "choice"
    assert [(option.name, option.description) for option in kind.options] == [
        ("Basråvara", "rå eller lite bearbetad, används i matlagning"),
        (
            "Del av en rätt",
            "tillagad, och kombineras oftast med annat till en måltid, som kokt ris",
        ),
        ("Färdig rätt", "en måltid för sig"),
        ("Inget av dessa", "inget av ovanstående, som godis, snacks eller dryck"),
    ]
    english = asked["What kind of food is this?"]
    assert [(option.name, option.description) for option in english.options] == [
        ("Base ingredient", "raw or barely processed, used for cooking"),
        (
            "Dish component",
            "prepared, and usually combined with other things to make a meal, such as boiled rice",
        ),
        ("Complete dish", "a meal on its own"),
        ("Neither", "none of these, such as sweets, snacks or drinks"),
    ]
    assert tj.KINDS == ("base", "component", "dish", "neither")


def test_the_first_20_are_asked_alone_and_the_rest_8_at_a_time(tmp_path):
    class Watching(FakeJev):
        def __init__(self):
            super().__init__()
            self.lock = threading.Lock()
            self.together = threading.Barrier(8, timeout=5)
            self.started = self.running = self.most = 0
            self.threads = []

        def ask(self, state, question):
            with self.lock:
                number, self.started = self.started, self.started + 1
                self.running += 1
                self.most = max(self.most, self.running)
                self.threads.append(threading.current_thread() is threading.main_thread())
            if 20 <= number < 28:
                self.together.wait()  # breaks unless 8 are under way at once
            with self.lock:
                self.running -= 1
            return super().ask(state, question)

    jev = Watching()

    code, out = run(tmp_path, jev)

    assert code == 0
    assert jev.started == 240
    assert jev.threads[:20] == [True] * 20 and not any(jev.threads[20:])
    assert jev.most == 8
    saved = json.loads(out.with_suffix(".json").read_text(encoding="utf-8"))
    assert [answer["alone"] for answer in saved["answers"]].count(True) == 20


def test_failures_are_retried_once_counted_and_listed(tmp_path):
    jev = Failing(
        {
            "Mat 00": [JevUnavailable("busy", retry_after=7)],
            "Mat 01": [JevUnavailable("Jev did not answer in time")] * 2,
            "Mat 02": [JevBadAnswer("Jev's answer is not of type noul")],
        }
    )
    sleeps = []

    code, out = run(tmp_path, jev, rows(3), sleeps=sleeps)

    assert code == 0
    assert sleeps == [7, 1]
    assert len(jev.calls) == 12 + 2  # the bad answer is not asked again
    report = out.read_text(encoding="utf-8")
    assert "2 of 12 requests got no usable answer" in report
    assert "| Mat 01 | Spice | English | Jev did not answer in time |" in report
    assert "| Mat 02 | Spice | English | Jev's answer is not of type noul |" in report
    assert (
        "- 2 requests had to be asked twice: busy (1), Jev did not answer in time (1)." in report
    )
    saved = json.loads(out.with_suffix(".json").read_text(encoding="utf-8"))
    assert [a["retried"] for a in saved["answers"] if a["retried"]] == [
        "busy",
        "Jev did not answer in time",
    ]
    spice_english = next(line for line in report.splitlines() if line.startswith("| Spice | Eng"))
    assert "of 1 " in spice_english  # only Mat 00 was answered


def test_run_writes_the_answers_and_never_the_key(tmp_path, capsys):
    code, out = run(tmp_path, FakeJev(), rows(2), extra=["--price", "10"])

    assert code == 0
    report = out.read_text(encoding="utf-8")
    saved = out.with_suffix(".json").read_text(encoding="utf-8")
    assert KEY not in report + saved + capsys.readouterr().out
    saved = json.loads(saved)
    assert [row["name"] for row in saved["foods"]] == ["Mat 00", "Mat 01"]
    assert saved["foods"][0]["spice"] == "yes"
    assert len(saved["answers"]) == 8
    assert len(saved["answers"][0]["probabilities"]) == 2
    assert saved["answers"][0]["seconds"] == 0.5
    # 100 tokens * 2606 foods * $10 per million
    assert "$2.61" in report
    assert "at $10 per million input tokens, the price you gave" in report
    assert "assumed" not in report
    assert "fake-jev" in report


# the report


def asked(key, question, language, probabilities, *, alone=False, seconds=1.0, tokens=100):
    return tj.Asked(key, question, language, alone, probabilities, seconds, tokens, "jev-1")


def hand_made():
    foods = [
        tj.Row(str(i), name, ("Kryddor",), spice, kind)
        for i, (name, spice, kind) in enumerate(
            [
                ("Kanel", "yes", "base"),
                ("Peppar", "yes", "base"),
                ("Lasagne", "no", "dish"),
                ("Bröd", "no", "neither"),
                ("Mjöl", "no", "component"),
                ("Saft", "no", "neither"),
            ]
        )
    ]
    # p(yes) per food: right 0.95, wrong 0.455, right 0.205, wrong 0.50, right 0.305
    spice = [0.95, 0.455, 0.205, 0.50, 0.305]
    answers = [
        asked(str(i), "spice", "English", (1 - p, p), alone=i < 2, seconds=2 if i < 2 else 3)
        for i, p in enumerate(spice)
    ]
    answers.append(tj.Asked("5", "spice", "English", False, error="Jev did not answer in time"))
    # base, component, dish, neither
    choices = [
        (0.795, 0.05, 0.055, 0.1),
        (0.4, 0.3, 0.2, 0.1),
        (0.1, 0.6, 0.2, 0.1),
        (0.05, 0.1, 0.7, 0.15),
        (0.1, 0.55, 0.25, 0.1),
    ]
    answers += [
        asked(str(i), "kind", "Swedish", p, seconds=3, tokens=300) for i, p in enumerate(choices)
    ]
    return foods, answers


def test_report_numbers():
    report = tj.score_answers(*hand_made(), price=2.0)

    spice, kind = report.variants
    assert (spice.question, spice.language, spice.asked) == ("spice", "English", 6)
    assert (spice.right, len(spice.graded)) == (3, 5)
    assert spice.bands == {
        "under 50": (0, 0),
        "50–59": (0, 2),  # Peppar 54.5 % and Bröd 50 %, both wrong
        "60–69": (0, 0),
        "70–79": (1, 1),  # Mjöl 69.5 % rounds half up to 70
        "80–89": (1, 1),  # Lasagne 79.5 % rounds half up to 80
        "90–100": (1, 1),
    }
    assert (len(spice.sure), spice.sure_right) == (2, 2)
    assert spice.baseline == ("no", 3)
    assert (spice.found, spice.marked_yes) == (1, 2)
    assert (spice.false_alarms, spice.marked_no) == (1, 3)
    assert [(g.name, g.mark, g.answer, g.certainty) for g in spice.wrong] == [
        ("Peppar", "yes", "no", 55),
        ("Bröd", "no", "yes", 50),
    ]

    assert (kind.right, len(kind.graded)) == (3, 5)
    assert kind.bands["under 50"] == (1, 1)
    assert kind.bands["50–59"] == (1, 1)
    assert kind.bands["80–89"] == (1, 1)
    assert (len(kind.sure), kind.sure_right) == (1, 1)
    assert kind.baseline == ("base", 2)
    assert [(g.name, g.answer, g.certainty) for g in kind.wrong] == [
        ("Lasagne", "component", 60),
        ("Bröd", "dish", 70),
    ]
    assert kind.confusion == {  # marked -> Jev's likeliest
        "base": {"base": 2, "component": 0, "dish": 0, "neither": 0},
        "component": {"base": 0, "component": 1, "dish": 0, "neither": 0},
        "dish": {"base": 0, "component": 1, "dish": 0, "neither": 0},
        "neither": {"base": 0, "component": 0, "dish": 1, "neither": 0},
    }

    assert report.seconds_alone == 2
    assert report.seconds_together == 3
    assert report.tokens == pytest.approx((5 * 100 + 5 * 300) / 10)
    assert report.cost == pytest.approx(report.tokens * 2606 * 2.0 / 1_000_000)
    assert report.failures == [("Saft", "spice", "English", "Jev did not answer in time")]


def test_report_reads_from_the_top():
    markdown = tj.as_markdown(tj.score_answers(*hand_made()))

    headings = [line for line in markdown.splitlines() if line.startswith("## ")]
    assert headings[0] == "## In short"
    assert "| Spice | English | 3 of 5 (60%) | 3 of 5 (60%) | 2 of 5 (40%) | 2 of 2 (100%) |" in (
        markdown
    )
    assert "found 1 of 2 marked spices and called 1 of 3 other foods a spice" in markdown
    assert "| Peppar | yes | no | 55% |" in markdown
    assert "| 50–59% | 0 of 2 |" in markdown
    assert "1 of 11 requests got no usable answer" in markdown
    assert (
        "at $0.042 per million input tokens, an assumed price, listed by third parties; "
        "change it with --price" in markdown
    )
    assert "you gave" not in markdown
    assert "- No request had to be asked twice." in markdown
    assert (
        "The certainty can be trusted as a filter if, among the answers Jev calls at least "
        "80% certain, at least about 8 in 10 are right. With 60 foods this is only a rough "
        "indication." in markdown
    )


@pytest.mark.parametrize("extra", [[], ["--price", "0.042"]])
def test_report_says_where_the_price_comes_from(tmp_path, extra):
    _, out = run(tmp_path, FakeJev(), rows(1), extra=extra)

    report = out.read_text(encoding="utf-8")
    assert ("an assumed price" in report) == (not extra)
    assert ("the price you gave" in report) == bool(extra)


def test_report_shows_which_kinds_are_mixed_up():
    foods, answers = hand_made()
    # Kanel, marked base, is taken for neither in English only
    answers.append(asked("0", "kind", "English", (0.1, 0.1, 0.1, 0.7)))

    markdown = tj.as_markdown(tj.score_answers(foods, answers))

    above = "Each row is your mark, each column the kind Jev found likeliest. "
    assert above + "Foods without an answer are not counted." in markdown
    header = ["| Your mark | base | component | dish | neither |", "|---|---|---|---|---|"]
    english = markdown.split("### Kind, English\n", 1)[1]
    assert english.strip().splitlines()[:6] == [
        *header,
        "| base | 0 | 0 | 0 | 1 |",
        "| component | 0 | 0 | 0 | 0 |",
        "| dish | 0 | 0 | 0 | 0 |",
        "| neither | 0 | 0 | 0 | 0 |",
    ]
    table = markdown.split("### Kind, Swedish\n", 1)[1]
    assert table.strip().splitlines()[:6] == [
        *header,
        "| base | 2 | 0 | 0 | 0 |",
        "| component | 0 | 1 | 0 | 0 |",
        "| dish | 0 | 1 | 0 | 0 |",
        "| neither | 0 | 0 | 1 | 0 |",
    ]
    # every wrong kind answer with all four probabilities
    assert "| Food | Your mark | Jev's answer | base | component | dish | neither |" in markdown
    assert "| Lasagne | dish | component | 10% | 60% | 20% | 10% |" in markdown
    assert "| Bröd | neither | dish | 5% | 10% | 70% | 15% |" in markdown
    assert "### Spice, Swedish" not in markdown  # the table of kinds is for kinds
    assert "| Food | Your mark | Jev's answer | Certainty |" in markdown  # spice, as before


def test_report_with_nothing_answered_or_counted():
    foods = rows(1)
    failed = [tj.Asked("0", "spice", "English", True, error="network error")]
    markdown = tj.as_markdown(tj.score_answers(foods, failed))
    assert "0 of 0" in markdown
    assert "unknown" in markdown

    untold = [asked("0", "spice", "English", (0.1, 0.9), tokens=0)]
    assert "unknown" in tj.as_markdown(tj.score_answers(foods, untold))
