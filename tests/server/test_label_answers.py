import json
from datetime import datetime, timedelta

import pytest
from sqlalchemy import event, insert
from sqlalchemy.orm import Session

from server import models
from server.db import make_engine, migrate
from server.jev.client import Option, Question
from server.label_answers import LabelTag, Numbers, due, numbers, percent, question_of, states, tags_for

AT = datetime(2027, 1, 1, 12)
KINDS = ("base", "component", "dish")


@pytest.fixture
def engine(database_url):
    migrate(database_url)
    engine = make_engine(database_url)
    yield engine
    engine.dispose()


@pytest.fixture
def db(engine):
    with Session(engine) as session:
        yield session


@pytest.fixture
def source(db):
    row = models.DataSource(
        key="testsource", kind="file", name="TEST Source", colour="#1976d2", version="1", imported_at=AT
    )
    db.add(row)
    db.flush()
    return row


def add_food(db, source, name="TEST Oats", groups=("TEST Grains",), *, withdrawn=False):
    food = models.SourceFood(source_id=source.id, key=name, name=name, withdrawn=withdrawn)
    db.add(food)
    db.flush()
    for group in groups:
        db.execute(insert(models.source_food_tags).values(food_id=food.id, tag_id=add_tag(db, group, source).id))
    return food


def add_tag(db, name, source=None):
    tag = db.query(models.Tag).filter_by(name=name).one_or_none()
    if tag is None:
        tag = models.Tag(name=name, derive="any", source_id=source.id if source else None)
        db.add(tag)
        db.flush()
    return tag


def add_label(db, kind="choice", options=KINDS, *, name="Kind of food", tags=(), **fields):
    """A label; `tags` are its options' tags in order, None for an option without."""
    tags = [*tags, *[None] * (len(options) - len(tags))]
    label = models.Label(
        name=name,
        kind=kind,
        question="What is it?",
        options=[models.LabelOption(position=i, name=o, tag=t) for i, (o, t) in enumerate(zip(options, tags))],
        **fields,
    )
    db.add(label)
    db.flush()
    return label


def answer(db, label, food, *probabilities, score=None, confidence=None, at=AT):
    """Jev's answer to the label and the food as they are now."""
    row = models.LabelAnswer(
        label_id=label.id,
        food_id=food.id,
        wording=label.wording,
        asked=json.dumps(states(db, [food.id])[food.id], ensure_ascii=False, sort_keys=True, separators=(",", ":")),
        probabilities={str(o.id): p for o, p in zip(label.options, probabilities)},
        score=score,
        confidence=confidence,
        model="jev-1",
        answered_at=at,
    )
    db.add(row)
    db.flush()
    return row


def correct(db, label, food, position):
    db.add(
        models.LabelCorrection(
            label_id=label.id, food_id=food.id, option_id=label.options[position].id, corrected_at=AT
        )
    )
    db.flush()


def by_position(label, found: Numbers):
    return [found.probabilities.get(o.id) for o in label.options]


@pytest.mark.parametrize(
    ("p", "shown"), [(0.795, 80), (0.7949, 79), (0.125, 13), (0.0, 0), (1.0, 100), (1e-7, 0), (0.005, 1)]
)
def test_percent_rounds_half_up(p, shown):
    assert percent(p) == shown


def test_states_are_the_name_and_groups_of_every_food_not_withdrawn(db, source):
    oats = add_food(db, source, "TEST Oats", ["TEST Grains", "TEST Breakfast"])
    plain = add_food(db, source, "TEST Plain", [])
    gone = add_food(db, source, "TEST Gone", withdrawn=True)
    told = {"food": "TEST Oats", "food_group": "TEST Breakfast, TEST Grains"}
    assert states(db) == {oats.id: told, plain.id: {"food": "TEST Plain"}}
    assert states(db, [gone.id]) == {gone.id: {"food": "TEST Gone", "food_group": "TEST Grains"}}
    assert states(db, []) == {}


def test_states_leave_out_a_store(db):
    store = models.DataSource(key="store", kind="store", name="Store", colour="#1976d2", version="", imported_at=AT)
    db.add(store)
    db.flush()
    add_food(db, store)
    assert states(db) == {}


def test_question_of(db):
    label = add_label(db, "yes_no", ("No", "Yes"))
    label.options[1].description = "used for flavour"
    assert question_of(label) == Question("yes_no", "What is it?", (Option("No"), Option("Yes", "used for flavour")))


def test_numbers_are_jevs(db, source):
    oats, milk, other = (add_food(db, source, name) for name in ("TEST Oats", "TEST Milk", "TEST Other"))
    label = add_label(db)
    answer(db, label, oats, 0.7, 0.2, 0.1, confidence=0.6)
    answer(db, label, milk, 0.1, 0.2, 0.7, confidence=0.5)
    answer(db, add_label(db, name="Another"), other, 1, 0, 0)
    found = numbers(db, label, states(db))
    base, component, dish = (o.id for o in label.options)
    assert found.keys() == {oats.id, milk.id}
    assert found[oats.id] == Numbers({base: 0.7, component: 0.2, dish: 0.1}, None, 0.6, None, False)
    assert numbers(db, label, states(db, [milk.id])).keys() == {milk.id}


def test_correction_wins(db, source):
    oats, milk = add_food(db, source), add_food(db, source, "TEST Milk")
    label = add_label(db)
    answer(db, label, oats, 0.9, 0.05, 0.05, confidence=0.8)
    label.wording += 1
    from_jev = numbers(db, label, states(db))[oats.id]
    assert from_jev.from_jev is None
    correct(db, label, oats, 2)
    correct(db, label, milk, 0)  # never answered
    found = numbers(db, label, states(db))
    assert by_position(label, found[oats.id]) == [0.0, 0.0, 1.0]
    assert (found[oats.id].score, found[oats.id].confidence) == (None, 1.0)
    assert found[oats.id].corrected == label.options[2].id
    assert found[oats.id].outdated is False
    assert found[oats.id].from_jev == from_jev
    assert (from_jev.confidence, from_jev.outdated) == (0.8, True)
    assert by_position(label, found[milk.id]) == [1.0, 0.0, 0.0]
    assert found[milk.id].from_jev is None


def test_correction_of_a_score_is_its_level(db, source):
    oats = add_food(db, source)
    label = add_label(db, "score", ("low", "middle", "high"))
    answer(db, label, oats, 0.8, 0.1, 0.1, score=0.3, confidence=0.7)
    found = numbers(db, label, states(db))[oats.id]
    assert (found.score, found.confidence) == (0.3, 0.7)
    correct(db, label, oats, 2)
    found = numbers(db, label, states(db))[oats.id]
    assert found.score == 2.0
    assert found.confidence == 1.0
    assert by_position(label, found) == [0.0, 0.0, 1.0]


def test_correction_of_yes_no_has_no_confidence(db, source):
    oats = add_food(db, source)
    label = add_label(db, "yes_no", ("No", "Yes"))
    correct(db, label, oats, 1)
    found = numbers(db, label, states(db))[oats.id]
    assert by_position(label, found) == [0.0, 1.0]
    assert (found.score, found.confidence) == (None, None)


def test_numbers_follow_the_options_there_are_now(db, source):
    oats = add_food(db, source)
    label = add_label(db)
    answer(db, label, oats, 0.7, 0.2, 0.1)
    removed = label.options.pop()
    db.flush()  # in the same flush the new row would come before the removal
    label.options.append(models.LabelOption(position=2, name="neither"))
    db.flush()
    assert label.options[2].id > removed.id  # an id is never reused
    found = numbers(db, label, states(db))[oats.id]
    assert found.probabilities == {label.options[0].id: 0.7, label.options[1].id: 0.2}


def reword(db, label, food):
    label.wording += 1


def rename_food(db, label, food):
    food.name = "TEST Rolled oats"


def regroup(db, label, food):
    group = add_tag(db, "TEST Breakfast", food.source)
    db.execute(insert(models.source_food_tags).values(food_id=food.id, tag_id=group.id))


def rename_label(db, label, food):
    label.name = "Renamed"


def retag(db, label, food):
    label.add_tag, label.options[0].tag = True, add_tag(db, "base")


def move_cutoff(db, label, food):
    label.tag_cutoff = 50


@pytest.mark.parametrize(
    ("change", "outdated"),
    [(reword, True), (rename_food, True), (regroup, True), (rename_label, False), (retag, False), (move_cutoff, False)],
)
def test_outdated_by_wording_name_and_group(db, source, change, outdated):
    oats = add_food(db, source, "TEST Gröt")
    label = add_label(db)
    answer(db, label, oats, 0.7, 0.2, 0.1)
    assert numbers(db, label, states(db))[oats.id].outdated is False
    change(db, label, oats)
    db.flush()
    assert numbers(db, label, states(db))[oats.id].outdated is outdated
    assert due(db, label, states(db)) == ([oats.id] if outdated else [])


def test_due(db, source):
    fresh, old, renamed, corrected, unanswered = (
        add_food(db, source, f"TEST {name}") for name in ("Fresh", "Old", "Renamed", "Corrected", "Unanswered")
    )
    add_food(db, source, "TEST Gone", withdrawn=True)
    label = add_label(db)
    answer(db, label, fresh, 1, 0, 0, at=AT)
    answer(db, label, old, 1, 0, 0, at=AT - timedelta(days=1))
    answer(db, label, renamed, 1, 0, 0)
    renamed.name = "TEST New name"
    correct(db, label, renamed, 1)  # corrected does not hide that Jev's answer is outdated
    correct(db, label, corrected, 1)
    correct(db, label, fresh, 1)
    db.flush()
    waiting = [renamed.id, corrected.id, unanswered.id]
    assert due(db, label, states(db)) == waiting
    assert due(db, label, states(db), before=AT) == [old.id, *waiting]
    everything = [fresh.id, old.id, *waiting]
    assert due(db, label, states(db), before=AT + timedelta(seconds=1)) == everything


def names(db, food):
    return [tag.name for tag in tags_for(db, food.id)]


@pytest.mark.parametrize(("yes", "given"), [(0.9, ["spice"]), (0.8, ["spice"]), (0.795, ["spice"]), (0.79, [])])
def test_tags_of_yes_from_the_cutoff_as_shown(db, source, yes, given):
    food = add_food(db, source)
    label = add_label(db, "yes_no", ("No", "Yes"), tags=(None, add_tag(db, "spice")), add_tag=True)
    answer(db, label, food, 1 - yes, yes)
    assert names(db, food) == given


def test_tags_of_yes_need_only_the_cutoff(db, source):
    food = add_food(db, source)
    label = add_label(db, "yes_no", ("No", "Yes"), tags=(None, add_tag(db, "spice")), add_tag=True, tag_cutoff=40)
    answer(db, label, food, 0.55, 0.45)
    assert names(db, food) == ["spice"]


def kind_label(db, **fields):
    return add_label(db, tags=[add_tag(db, kind) for kind in KINDS], **{"add_tag": True, **fields})


@pytest.mark.parametrize(
    ("probabilities", "given"),
    [((0.45, 0.42, 0.13), ["base"]), ((0.1, 0.45, 0.45), ["component"]), ((0.35, 0.33, 0.32), [])],
)
def test_tags_of_the_likeliest_option_only(db, source, probabilities, given):
    food = add_food(db, source)
    answer(db, kind_label(db, tag_cutoff=40), food, *probabilities)
    assert names(db, food) == given


def test_tags_of_a_correction(db, source):
    food = add_food(db, source)
    label = kind_label(db)
    answer(db, label, food, 0.9, 0.05, 0.05)
    label.wording += 1
    correct(db, label, food, 2)
    dish = label.options[2].tag_id
    assert tags_for(db, food.id) == [LabelTag(tag_id=dish, name="dish")]


def test_no_tags_from_an_outdated_answer_or_with_add_tag_off(db, source):
    food = add_food(db, source)
    label = kind_label(db)
    answer(db, label, food, 0.9, 0.05, 0.05)
    assert names(db, food) == ["base"]
    label.add_tag = False
    assert names(db, food) == []
    label.add_tag, label.wording = True, label.wording + 1
    assert names(db, food) == []


def test_no_tags_from_a_score(db, source):
    food = add_food(db, source)
    label = kind_label(db, kind="score")
    answer(db, label, food, 1, 0, 0, score=0, confidence=1)
    assert names(db, food) == []


def test_no_tags_without_an_answer_or_for_an_unknown_food(db, source):
    food = add_food(db, source)
    kind_label(db)
    assert tags_for(db, food.id) == tags_for(db, food.id + 1) == []


def test_a_deleted_tag_is_not_given(db, source):
    food = add_food(db, source)
    label = kind_label(db)
    answer(db, label, food, 0.9, 0.05, 0.05)
    db.commit()
    db.delete(label.options[0].tag)
    db.commit()
    assert names(db, food) == []
    assert label.options[0].tag_id is None


def test_the_same_tag_from_two_labels_is_given_once(db, source):
    food = add_food(db, source)
    second, first = kind_label(db, name="B"), kind_label(db, name="A")
    for label in (second, first):
        answer(db, label, food, 0.9, 0.05, 0.05)
    assert [tag.name for tag in tags_for(db, food.id)] == ["base"]


def test_many_foods_take_no_more_queries_and_few_parameters(engine, db, source):
    label = add_label(db)
    add_food(db, source)
    db.commit()
    ran = []
    event.listen(engine, "before_cursor_execute", lambda _c, _cur, _sql, params, _ctx, _many: ran.append(len(params)))

    def read():
        ran.clear()
        db.expire_all()
        told = states(db)
        assert len(due(db, label, told)) == len(told)
        assert numbers(db, label, told) == {}
        assert states(db, list(told)) == told
        return list(ran)

    few = read()
    db.execute(
        insert(models.SourceFood), [{"source_id": source.id, "key": str(i), "name": f"TEST {i}"} for i in range(2600)]
    )
    many = read()
    assert len(many) == len(few)
    assert max(many) < 10
