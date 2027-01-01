"""Filtering and sorting a source's foods on label numbers
(`filter` and `sort` of /api/data-sources/{key}/foods)."""

import pytest
from sqlalchemy import event, select
from sqlalchemy.orm import Session

from server import models

from .test_label_answers import add_food, add_label, answer, correct

FOODS = "/api/data-sources/testsource/foods"
YES_NO = ("No", "Yes")
LEVELS = ("low", "middle", "high")


@pytest.fixture
def client(data_client):
    """With the TEST source: Oats, Milk and Cheese."""
    return data_client


@pytest.fixture
def db(client):
    with Session(client.app.state.engine) as session:
        yield session


@pytest.fixture
def source(db):
    return db.scalar(select(models.DataSource).where(models.DataSource.key == "testsource"))


def food(db, name):
    return db.scalar(select(models.SourceFood).where(models.SourceFood.name == f"TEST {name}"))


def spice(db, **yes):
    """A yes/no label, with the probability of yes for each food named."""
    label = add_label(db, "yes_no", YES_NO, name="Spice")
    for name, p in yes.items():
        answer(db, label, food(db, name), 1 - p, p)
    db.commit()
    return label


def sweet(db, **numbers):
    """A score, with (score, confidence) for each food named."""
    label = add_label(db, "score", LEVELS, name="Sweetness")
    for name, (score, confidence) in numbers.items():
        answer(db, label, food(db, name), 0.2, 0.3, 0.5, score=score, confidence=confidence)
    db.commit()
    return label


def yes(label):
    return f"{label.id}:{label.options[1].id}"


def page(client, *filters, **params):
    response = client.get(FOODS, params={"filter": list(filters), **params})
    assert response.status_code == 200, response.text
    return response.json()


def names(client, *filters, **params):
    return [f["name"].removeprefix("TEST ") for f in page(client, *filters, **params)["foods"]]


def numbers(client, *filters, **params):
    """Each food's numbers, as (number, value, corrected)."""
    return {
        f["name"].removeprefix("TEST "): [(n["number"], n["value"], n["corrected"]) for n in f["numbers"]]
        for f in page(client, *filters, **params)["foods"]
    }


def test_shown_percent_is_what_is_compared(client, db):
    label = spice(db, Oats=0.796, Milk=0.794, Cheese=0.795)
    answered = page(client, f"{yes(label)}:80:")
    assert answered == {
        "foods": [
            {
                "id": food(db, name).id,
                "name": f"TEST {name}",
                "groups": [group],
                "numbers": [
                    {"label_id": label.id, "number": label.options[1].id, "value": 80, "corrected": False}
                ],
            }
            for name, group in (("Cheese", "TEST Dairy"), ("Oats", "TEST Grains"))
        ],
        "total": 2,
        "offset": 0,
        "limit": 20,
        "unanswered": [],
    }
    assert names(client, f"{yes(label)}::79") == ["Milk"]


def test_at_most_and_a_range(client, db):
    label = spice(db, Oats=0.395, Milk=0.604, Cheese=0.605)
    assert names(client, f"{yes(label)}::60") == ["Milk", "Oats"]
    assert names(client, f"{yes(label)}:40:60") == ["Milk", "Oats"]
    assert names(client, f"{yes(label)}:41:61") == ["Cheese", "Milk"]
    assert names(client, f"{yes(label)}:60:60") == ["Milk"]
    assert names(client, f"{yes(label)}:0:100") == ["Cheese", "Milk", "Oats"]


def test_the_shown_score_is_what_is_compared(client, db):
    # 1.25 and 0.35 as floats are at or below the half: both are shown rounded up.
    label = sweet(db, Oats=(1.25, 0.5), Milk=(1.24, 0.5), Cheese=(0.35, 0.5))
    assert numbers(client, f"{label.id}:score:1.3:") == {"Oats": [("score", 1.3, False)]}
    assert numbers(client, f"{label.id}:score::0.4") == {"Cheese": [("score", 0.4, False)]}
    assert names(client, f"{label.id}:score:0.5:1.2") == ["Milk"]
    assert names(client, f"{label.id}:score:1:2") == names(client, f"{label.id}:score:1.0:2.0") == ["Milk", "Oats"]


def test_a_food_passes_all_filters(client, db):
    label = spice(db, Oats=0.9, Milk=0.9, Cheese=0.1)
    other = sweet(db, Oats=(2, 0.9), Milk=(1, 0.9), Cheese=(2, 0.9))
    assert numbers(client, f"{yes(label)}:80:", f"{other.id}:score:1.5:") == {
        "Oats": [(label.options[1].id, 90, False), ("score", 2, False)]
    }


def test_two_filters_on_one_label(client, db):
    label = sweet(db, Oats=(2, 0.9), Milk=(2, 0.3), Cheese=(0, 0.9))
    filters = (f"{label.id}:score:1:", f"{label.id}:confidence:50:")
    assert numbers(client, *filters) == {"Oats": [("score", 2, False), ("confidence", 90, False)]}
    # On one number, which is given once.
    assert numbers(client, f"{label.id}:score:1:", f"{label.id}:score::2", sort=f"{label.id}:score:desc") == {
        "Milk": [("score", 2, False)],
        "Oats": [("score", 2, False)],
    }


def test_an_option_that_is_not_the_likeliest(client, db):
    label = add_label(db)
    answer(db, label, food(db, "Oats"), 0.6, 0.4, 0, confidence=0.6)
    answer(db, label, food(db, "Milk"), 0.7, 0.1, 0.2, confidence=0.6)
    db.commit()
    assert names(client, f"{label.id}:{label.options[1].id}:30:") == ["Oats"]


def test_sorted_with_the_foods_without_the_number_last(client, db, source):
    for name in ("Egg", "apple", "Bread"):
        add_food(db, source, f"TEST {name}")
    label = spice(db, Oats=0.2, Milk=0.9, Egg=0.5, apple=0.5)
    assert names(client, sort=f"{yes(label)}:desc") == ["Milk", "apple", "Egg", "Oats", "Bread", "Cheese"]
    assert names(client, sort=f"{yes(label)}:asc") == ["Oats", "apple", "Egg", "Milk", "Bread", "Cheese"]
    answered = page(client, sort=f"{yes(label)}:desc")
    assert answered["foods"][-1]["numbers"] == []
    assert (answered["total"], answered["unanswered"]) == (6, [])  # a sort hides nothing


def test_the_unrounded_number_decides_the_order(client, db):
    label = spice(db, Cheese=0.801, Milk=0.803, Oats=0.802)
    shown = numbers(client, sort=f"{yes(label)}:desc")
    assert [value for ((_, value, _),) in shown.values()] == [80, 80, 80]
    assert names(client, sort=f"{yes(label)}:desc") == ["Milk", "Oats", "Cheese"]
    assert names(client, sort=f"{yes(label)}:asc") == ["Cheese", "Oats", "Milk"]


def test_ties_go_by_name_also_in_a_search(client, db, source):
    add_food(db, source, "Milk")
    add_food(db, source, "Almond milk")
    label = spice(db)
    assert names(client, search="milk") == ["Milk", "Almond milk", "Milk"]
    assert [f["name"] for f in page(client, search="milk", sort=f"{yes(label)}:desc")["foods"]] == [
        "Almond milk", "Milk", "TEST Milk",
    ]
    # Filtered only, the order stays that of the search.
    for row in db.scalars(select(models.SourceFood)).all():
        answer(db, label, row, 0, 1)
    db.commit()
    assert [f["name"] for f in page(client, f"{yes(label)}:80:", search="milk")["foods"]] == [
        "Milk", "Almond milk", "TEST Milk",
    ]


def test_corrected_foods_count_as_100_and_0(client, db):
    label = spice(db, Oats=0.4, Milk=0.6, Cheese=0.99)
    correct(db, label, food(db, "Oats"), 1)
    correct(db, label, food(db, "Milk"), 0)
    other = add_label(db, "score", LEVELS, name="Sweetness")
    correct(db, other, food(db, "Oats"), 1)  # without an answer from Jev
    db.commit()
    option = label.options[1].id
    assert numbers(client, sort=f"{yes(label)}:desc") == {
        "Oats": [(option, 100, True)], "Cheese": [(option, 99, False)], "Milk": [(option, 0, True)],
    }
    assert names(client, f"{yes(label)}:100:") == ["Oats"]
    assert names(client, f"{yes(label)}::0") == ["Milk"]
    assert numbers(client, f"{other.id}:score:1:1", f"{other.id}:confidence:100:") == {
        "Oats": [("score", 1, True), ("confidence", 100, True)]
    }


def test_outdated_answers_still_count(client, db):
    label = spice(db, Oats=0.9, Milk=0.1)
    label.wording += 1
    db.commit()
    assert names(client, f"{yes(label)}:80:") == ["Oats"]
    assert names(client, sort=f"{yes(label)}:desc") == ["Oats", "Milk", "Cheese"]


def test_a_new_option_counts_as_unanswered(client, db):
    label = add_label(db)
    for name in ("Oats", "Milk", "Cheese"):
        answer(db, label, food(db, name), 0.9, 0.1, 0, confidence=0.9)
    label.options.append(models.LabelOption(position=3, name="new"))
    db.commit()
    new, old = (f"{label.id}:{label.options[i].id}:0:" for i in (3, 0))
    for filters in ((new,), (old, new)):  # the label is named once
        answered = page(client, *filters)
        assert (answered["total"], answered["unanswered"]) == (0, [{"label_id": label.id, "count": 3}])


def test_unanswered_follows_the_search_text_alone(client, db):
    label = spice(db, Oats=0.9, Cheese=0.1)
    other = sweet(db, Milk=(2, 0.9))
    both = (f"{other.id}:score:0:", f"{yes(label)}:80:")
    # A food without one number is counted whatever the other filter says.
    assert page(client, *both)["unanswered"] == [
        {"label_id": other.id, "count": 2}, {"label_id": label.id, "count": 1},
    ]
    assert page(client, *both, search="oats")["unanswered"] == [{"label_id": other.id, "count": 1}]
    assert page(client, *both, search="nothing")["unanswered"] == []


def test_a_withdrawn_food_is_not_unanswered(client, db):
    label = spice(db, Oats=0.9, Cheese=0.1)
    food(db, "Milk").withdrawn = True
    db.commit()
    assert page(client, f"{yes(label)}:80:")["unanswered"] == []


def test_a_filter_that_hides_everything(client, db):
    label = spice(db, Oats=0.5)
    answered = page(client, f"{yes(label)}:80:")
    assert (answered["foods"], answered["total"]) == ([], 0)
    assert answered["unanswered"] == [{"label_id": label.id, "count": 2}]


@pytest.mark.parametrize("direction", ["asc", "desc"])
def test_paging_repeats_and_loses_nothing(client, db, source, direction):
    label = add_label(db, "yes_no", YES_NO)
    told = []
    for i in range(50):
        row = add_food(db, source, f"TEST Food {i:02}")
        p = (i * 7 % 10) / 10  # many ties
        answer(db, label, row, 1 - p, p)
        told.append((p, row.name))
    db.commit()
    pages = [
        page(client, f"{yes(label)}:20:", sort=f"{yes(label)}:{direction}", offset=offset) for offset in (0, 20, 40)
    ]
    sign = -1 if direction == "desc" else 1
    expected = sorted((sign * p, name) for p, name in told if p >= 0.2)
    assert [f["name"] for one in pages for f in one["foods"]] == [name for _, name in expected]
    assert {one["total"] for one in pages} == {40}
    assert {one["unanswered"][0]["count"] for one in pages} == {3}


def test_more_foods_than_are_sent_to_the_database(client, db, source):
    db.add_all(models.SourceFood(source=source, key=f"n{i}", name=f"Many {i:03}") for i in range(600))
    label = spice(db, Oats=0.9)
    answered = page(client, f"{yes(label)}:80:")
    assert (answered["total"], answered["unanswered"]) == (1, [{"label_id": label.id, "count": 602}])


def test_a_label_is_read_once(client, db):
    label = sweet(db, Oats=(2, 0.9))
    reads = []

    def count(connection, cursor, statement, *rest):
        reads.append("FROM label_answers" in statement)

    engine = client.app.state.engine
    event.listen(engine, "before_cursor_execute", count)
    try:
        page(client, f"{label.id}:score:1:", f"{label.id}:confidence:1:", sort=f"{label.id}:score:asc")
    finally:
        event.remove(engine, "before_cursor_execute", count)
    assert sum(reads) == 1


def test_without_the_parameters_it_is_as_before(client, db):
    spice(db, Oats=0.9)
    answered = client.get(FOODS).json()
    assert [f["name"] for f in answered["foods"]] == ["TEST Cheese", "TEST Milk", "TEST Oats"]
    assert all(f["numbers"] == [] for f in answered["foods"])
    assert (answered["total"], answered["unanswered"]) == (3, [])


@pytest.fixture
def ids(db):
    """What the texts below name: y/n/c/s the labels, and their options."""
    yes_no, sort_of, score = spice(db), add_label(db), sweet(db)
    return {
        "y": yes_no.id, "no": yes_no.options[0].id, "yes": yes_no.options[1].id,
        "c": sort_of.id, "base": sort_of.options[0].id,
        "s": score.id, "low": score.options[0].id,
        "big": 2**31, "huge": 10**30, "long": "9" * 5000,
    }


def refused(client, **params):
    response = client.get(FOODS, params=params)
    assert response.status_code == 422, response.text
    return [(error["loc"], error["type"]) for error in response.json()["detail"]]


# Names a number that isn't there, in a filter or a sort.
NO_SUCH_NUMBER = [
    "999:{yes}", "0:{yes}", "{big}:{yes}", "{huge}:{yes}", "{long}:{yes}",
    "{y}:999", "{y}:{big}", "{y}:{huge}", "{y}:{long}", "{y}:{base}",
    "{y}:{no}", "{y}:score", "{y}:confidence", "{c}:score", "{c}:confidence", "{s}:{low}",
    "", ":", "x:{yes}", "{y}:", ":{yes}", "-1:{yes}", "{y}:-1", "{y}: {yes}", "+{y}:{yes}", "1_0:{yes}",
    "{y}:Score", "\u0661:{yes}", "{y}:\x00", "1.0:{yes}",
]


@pytest.mark.parametrize("text", NO_SUCH_NUMBER)
def test_an_unknown_number_is_refused(client, ids, text):
    text = text.format(**ids)
    assert refused(client, filter=f"{text}:0:") == [(["query", "filter", 0], "invalid_filter")]
    assert refused(client, sort=f"{text}:asc") == [(["query", "sort"], "invalid_sort")]


@pytest.mark.parametrize(
    "text",
    [
        "", "{y}", "{y}:{yes}", "{y}:{yes}:80", "{y}:{yes}:80:90:", "{y}:{yes}::",
        "{y}:{yes}:101:", "{y}:{yes}::101", "{y}:{yes}:-1:", "{y}:{yes}:80.0:", "{y}:{yes}:80.5:", "{y}:{yes}:x:",
        "{y}:{yes}:nan:", "{y}:{yes}:1e1:", "{y}:{yes}: 80:", "{y}:{yes}:80:\n", "{y}:{yes}:\u0668\u0660:",
        "{y}:{yes}:{huge}:", "{y}:{yes}:{long}:", "{y}:{yes}:81:80", "{c}:{base}:101:",
        "{s}:score:2.1:", "{s}:score::3", "{s}:score:-1:", "{s}:score:1.25:", "{s}:score:.5:", "{s}:score:1.:",
        "{s}:score:1,5:", "{s}:score:1.1:1.0", "{s}:score:{long}:", "{s}:score:Infinity:",
        "{s}:confidence:0.5:", "{s}:confidence:101:",
    ],
)
def test_a_filter_that_cannot_be_read_is_refused(client, ids, text):
    assert refused(client, filter=text.format(**ids)) == [(["query", "filter", 0], "invalid_filter")]


@pytest.mark.parametrize("text", ["", "{y}:{yes}", "{y}:{yes}:", "{y}:{yes}:up", "{y}:{yes}:DESC", "{y}:{yes}:desc:"])
def test_a_sort_that_cannot_be_read_is_refused(client, ids, text):
    assert refused(client, sort=text.format(**ids)) == [(["query", "sort"], "invalid_sort")]


def test_every_bad_one_is_named(client, ids):
    good = f"{ids['y']}:{ids['yes']}:80:"
    assert refused(client, filter=["x", good, "y"], sort="z") == [
        (["query", "filter", 0], "invalid_filter"),
        (["query", "filter", 2], "invalid_filter"),
        (["query", "sort"], "invalid_sort"),
    ]


def test_an_unknown_source_is_still_404(client):
    assert client.get("/api/data-sources/nope/foods", params={"filter": "x"}).status_code == 404
