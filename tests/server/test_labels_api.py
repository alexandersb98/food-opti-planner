import pytest
from sqlalchemy import event, select
from sqlalchemy.orm import Session

from server import models
from server.label_answers import asked_text, states

KIND = {
    "name": "Kind of food",
    "kind": "choice",
    "question": "What kind of food is this?",
    "options": [{"name": "Base"}, {"name": "Component", "description": "part of a meal"}, {"name": "Dish"}],
}
SPICE = {
    "name": "Spice",
    "kind": "yes_no",
    "question": "Is this a spice?",
    "options": [{"name": "No"}, {"name": "Yes", "description": "used for flavour"}],
}
SWEET = {
    "name": "Sweetness",
    "kind": "score",
    "question": "How sweet is it?",
    "options": [{"name": "not at all"}, {"name": "somewhat"}, {"name": "very"}],
}
COUNTS = ("food_count", "answered", "outdated", "corrected", "due")


@pytest.fixture
def client(data_client):
    """With the TEST source: Oats, Milk and Cheese."""
    return data_client


@pytest.fixture
def db(client):
    with Session(client.app.state.engine) as session:
        yield session


def create(client, fields=KIND, **changes):
    response = client.post("/api/labels", json={**fields, **changes})
    assert response.status_code == 201, response.text
    return response.json()


def put(client, label, **changes):
    """Save the label as it was answered, with `changes`."""
    fields = {key: value for key, value in label.items() if key not in ("id", *COUNTS)}
    return client.put(f"/api/labels/{label['id']}", json={**fields, **changes})


def saved(client, label, **changes):
    response = put(client, label, **changes)
    assert response.status_code == 200, response.text
    return response.json()


def get(client, label):
    return client.get(f"/api/labels/{label['id']}").json()


def errors(response):
    """Each 422 error's place in the body and its type."""
    assert response.status_code == 422, response.text
    return [(error["loc"][1:], error["type"]) for error in response.json()["detail"]]


def options(count, kind="choice"):
    return {"kind": kind, "options": [{"name": f"option {i}"} for i in range(count)]}


def food_id(db, name):
    return db.scalar(select(models.SourceFood.id).where(models.SourceFood.name == f"TEST {name}"))


def answer(db, label, *foods):
    """Jev's answer for each food, to the label's wording now."""
    wording = wording_of(db, label)
    for name in foods:
        food = food_id(db, name)
        db.add(
            models.LabelAnswer(
                label_id=label["id"],
                food_id=food,
                wording=wording,
                asked=asked_text(states(db, [food])[food]),
                probabilities={str(option["id"]): 0.25 for option in label["options"]},
                model="jev-1",
                answered_at=models.now(),
            )
        )
    db.commit()


def correct(db, label, food, position):
    option = label["options"][position]["id"]
    db.add(
        models.LabelCorrection(
            label_id=label["id"], food_id=food_id(db, food), option_id=option, corrected_at=models.now()
        )
    )
    db.commit()


def wording_of(db, label):
    db.rollback()  # see what the app saved since
    return db.scalar(select(models.Label.wording).where(models.Label.id == label["id"]))


def corrections(db):
    db.rollback()
    rows = db.execute(select(models.LabelCorrection.food_id, models.LabelCorrection.option_id))
    return {(food, option) for food, option in rows}


def probabilities(db):
    db.rollback()
    return list(db.scalars(select(models.LabelAnswer.probabilities).order_by(models.LabelAnswer.food_id)))


def counts(label):
    return tuple(label[field] for field in COUNTS)


def test_the_list_starts_empty(client):
    assert client.get("/api/labels").json() == []


@pytest.mark.parametrize("fields", [KIND, SPICE, SWEET])
def test_a_created_label_is_answered_read_and_listed(client, db, fields):
    created = create(client, fields)
    assert created == {
        "id": created["id"],
        **fields,
        "add_tag": False,
        "tag_cutoff": 80,
        "options": [
            {"id": stored["id"], "description": None, "tag_id": None, **option}
            for stored, option in zip(created["options"], fields["options"])
        ],
        "food_count": 3,
        "answered": 0,
        "outdated": 0,
        "corrected": 0,
        "due": 3,
    }
    assert get(client, created) == created
    assert client.get("/api/labels").json() == [created]
    assert wording_of(db, created) == 1


def test_labels_are_listed_by_name(client):
    for name in ("B", "C", "A"):
        create(client, name=name)
    assert [label["name"] for label in client.get("/api/labels").json()] == ["A", "B", "C"]


def test_texts_are_trimmed_and_a_blank_description_is_none(client):
    created = create(
        client, name=" Kind ", question=" What? ", options=[{"name": " a ", "description": "  "}, {"name": "b"}]
    )
    assert (created["name"], created["question"]) == ("Kind", "What?")
    assert (created["options"][0]["name"], created["options"][0]["description"]) == ("a", None)


def test_a_level_has_no_description(client):
    created = create(client, SWEET, options=[{"name": "low", "description": "x"}, {"name": "high"}])
    assert created["options"][0]["description"] is None


@pytest.mark.parametrize(
    "fields",
    [
        {"name": "x" * 100},
        {"question": "x" * 1000},
        {"tag_cutoff": 1},
        {"tag_cutoff": 100},
        options(2),
        options(20),
        options(2, "score"),
        options(10, "score"),
        {"options": [{"name": "x" * 100, "description": "x" * 500}, {"name": "b"}]},
        {"kind": "score", "options": [{"name": "x" * 200}, {"name": "b"}]},
    ],
)
def test_the_limits_themselves_are_allowed(client, fields):
    create(client, **fields)


@pytest.mark.parametrize(
    ("fields", "expected"),
    [
        ({"name": "x" * 101}, (["name"], "string_too_long")),
        ({"name": " "}, (["name"], "string_too_short")),
        ({"name": "a\0"}, (["name"], "string_pattern_mismatch")),
        ({"question": "x" * 1001}, (["question"], "string_too_long")),
        ({"question": " "}, (["question"], "string_too_short")),
        ({"question": "a\0"}, (["question"], "string_pattern_mismatch")),
        ({"kind": "other"}, (["kind"], "literal_error")),
        ({"tag_cutoff": 0}, (["tag_cutoff"], "greater_than_equal")),
        ({"tag_cutoff": 101}, (["tag_cutoff"], "less_than_equal")),
        ({"tag_cutoff": 79.5}, (["tag_cutoff"], "int_from_float")),
        (options(1), (["options"], "too_short")),
        (options(21), (["options"], "too_long")),
        (options(11, "score"), (["options"], "too_long")),
        (options(1, "score"), (["options"], "too_short")),
        ({**SPICE, "options": [*SPICE["options"], {"name": "Maybe"}]}, (["options"], "too_long")),
        ({"options": [{"name": "a"}, {"name": "x" * 101}]}, (["options", 1, "name"], "string_too_long")),
        ({"options": [{"name": "a"}, {"name": " "}]}, (["options", 1, "name"], "string_too_short")),
        (
            {"kind": "score", "options": [{"name": "a"}, {"name": "x" * 201}]},
            (["options", 1, "name"], "string_too_long"),
        ),
        (
            {"options": [{"name": "a", "description": "x" * 501}, {"name": "b"}]},
            (["options", 0, "description"], "string_too_long"),
        ),
        ({"options": [{"name": "Dish"}, {"name": " dISH "}]}, (["options", 1, "name"], "duplicate")),
        (
            {"kind": "score", "options": [{"name": "Low"}, {"name": "low"}]},
            (["options", 1, "name"], "duplicate"),
        ),
    ],
)
def test_beyond_the_limits_is_refused_on_the_field(client, fields, expected):
    assert errors(client.post("/api/labels", json={**KIND, **fields})) == [expected]
    assert client.get("/api/labels").json() == []


def test_yes_no_is_no_then_yes(client):
    swapped = client.post("/api/labels", json={**SPICE, "options": SPICE["options"][::-1]})
    assert errors(swapped) == [(["options", i, "name"], "yes_no_options") for i in (0, 1)]


def test_a_name_in_use_is_a_409(client):
    create(client)
    other = create(client, name="Other")
    for response in (client.post("/api/labels", json=KIND), put(client, other, name=KIND["name"])):
        assert response.status_code == 409
        assert response.json()["detail"][0]["loc"] == ["body", "name"]
        assert response.json()["detail"][0]["type"] == "name_in_use"
    assert get(client, other) == other


def test_the_kind_is_fixed(client):
    label = create(client)
    assert errors(put(client, label, kind="score")) == [(["kind"], "kind_fixed")]
    assert get(client, label) == label


def test_an_option_must_be_the_labels_own(client):
    label, other = create(client), create(client, name="Other")
    base, component, _ = label["options"]
    foreign = {**other["options"][0], "name": "Foreign"}
    assert errors(put(client, label, options=[base, foreign])) == [(["options", 1, "id"], "unknown_option")]
    twice = {**base, "name": "Again"}
    assert errors(put(client, label, options=[base, component, twice])) == [(["options", 2, "id"], "duplicate")]
    new = {**KIND, "name": "New", "options": [{"id": base["id"], "name": "a"}, {"name": "b"}]}
    assert errors(client.post("/api/labels", json=new)) == [(["options", 0, "id"], "unknown_option")]


def test_no_and_yes_keep_their_places(client, db):
    label = create(client, SPICE)
    no, yes = label["options"]
    swapped = [{**no, "id": yes["id"]}, {**yes, "id": no["id"]}]
    assert errors(put(client, label, options=swapped)) == [
        (["options", i, "id"], "unknown_option") for i in (0, 1)
    ]
    # Without ids they are still the same two.
    assert saved(client, label, options=SPICE["options"]) == label
    assert wording_of(db, label) == 1


def test_tags_are_ordinary_ones(client):
    dish = client.post("/api/tags", json={"name": "dish", "derive": "any"}).json()["id"]
    grains = next(tag["id"] for tag in client.get("/api/tags").json() if tag["source"])
    with_tags = [{"name": "a", "tag_id": dish}, {"name": "b", "tag_id": dish}]
    label = create(client, add_tag=True, tag_cutoff=60, options=with_tags)
    assert (label["add_tag"], label["tag_cutoff"]) == (True, 60)
    assert [option["tag_id"] for option in label["options"]] == [dish, dish]
    wrong = [{"name": "a", "tag_id": grains}, {"name": "b", "tag_id": 999}]
    for response in (client.post("/api/labels", json={**KIND, "options": wrong}), put(client, label, options=wrong)):
        assert sorted(errors(response)) == [
            (["options", 0, "tag_id"], "source_tag"),
            (["options", 1, "tag_id"], "unknown_tag"),
        ]
    assert client.delete(f"/api/tags/{dish}").status_code == 204
    assert [option["tag_id"] for option in get(client, label)["options"]] == [None, None]


def change_option(label, position, **changes):
    changed = list(label["options"])
    changed[position] = {**changed[position], **changes}
    return {"options": changed}


@pytest.mark.parametrize(
    ("change", "raises"),
    [
        (lambda label: {}, False),
        (lambda label: {"name": "Renamed"}, False),
        (lambda label: {"add_tag": True, "tag_cutoff": 50}, False),
        (lambda label: {"options": label["options"][::-1]}, False),
        (lambda label: {"question": "What is it?"}, True),
        (lambda label: change_option(label, 0, name="Basic"), True),
        (lambda label: change_option(label, 0, description="raw"), True),
        (lambda label: change_option(label, 1, description=None), True),
        (lambda label: {"options": label["options"][:2]}, True),
        (lambda label: {"options": [*label["options"], {"name": "Neither"}]}, True),
        # The same text, but another option: the numbers don't follow it.
        (lambda label: change_option(label, 0, id=None), True),
    ],
)
def test_what_makes_answers_outdated(client, db, change, raises):
    label = create(client)
    answer(db, label, "Oats")
    after = saved(client, label, **change(label))
    assert wording_of(db, label) == (2 if raises else 1)
    assert counts(after) == ((3, 0, 1, 0, 3) if raises else (3, 1, 0, 0, 2))


def test_another_tag_outdates_nothing(client, db):
    tag = client.post("/api/tags", json={"name": "dish", "derive": "any"}).json()["id"]
    label = create(client)
    after = saved(client, label, **change_option(label, 2, tag_id=tag))
    assert after["options"][2]["tag_id"] == tag
    assert wording_of(db, label) == 1


def test_options_are_answered_in_the_order_sent(client):
    label = create(client)
    after = saved(client, label, options=label["options"][::-1])
    assert after["options"] == label["options"][::-1]
    assert get(client, label) == after


def test_removing_an_option_deletes_its_numbers_and_once_confirmed_its_corrections(client, db):
    label, other = create(client), create(client, name="Other")
    for each in (label, other):
        answer(db, each, "Oats", "Milk")
    correct(db, label, "Oats", 2)
    correct(db, label, "Milk", 0)
    correct(db, other, "Oats", 2)
    base, component, dish = label["options"]
    before = (probabilities(db), corrections(db))
    change = {"name": "Renamed", "options": [base, component]}

    asked = put(client, label, **change)
    assert asked.status_code == 409
    assert asked.json() == {
        "questions": [{"type": "drops_corrections", "option_id": dish["id"], "name": "Dish", "corrections": 1}]
    }
    unchanged = get(client, label)
    assert (unchanged["name"], unchanged["options"]) == (label["name"], label["options"])
    assert (probabilities(db), corrections(db)) == before
    assert wording_of(db, label) == 1

    after = saved(client, label, **change, confirm=True)
    assert after["options"] == [base, component]
    assert corrections(db) == {
        (food_id(db, "Milk"), base["id"]),
        (food_id(db, "Oats"), other["options"][2]["id"]),
    }
    left = {str(base["id"]): 0.25, str(component["id"]): 0.25}
    untouched = {str(option["id"]): 0.25 for option in other["options"]}
    assert sorted(probabilities(db), key=len) == [left, left, untouched, untouched]


def test_removing_an_option_without_corrections_asks_nothing(client, db):
    label = create(client)
    answer(db, label, "Oats")
    correct(db, label, "Oats", 0)
    saved(client, label, options=label["options"][:2])
    assert len(corrections(db)) == 1


def test_two_options_can_swap_names(client, db):
    label = create(client)
    answer(db, label, "Oats")
    base, component, dish = label["options"]
    swapped = [{**base, "name": "Component"}, {**component, "name": "Base"}, dish]
    assert saved(client, label, options=swapped)["options"] == swapped
    assert get(client, label)["options"] == swapped
    assert wording_of(db, label) == 2
    assert probabilities(db) == [{str(option["id"]): 0.25 for option in label["options"]}]


def test_an_option_added_again_under_its_name_is_a_new_one(client, db):
    label = create(client)
    answer(db, label, "Oats")
    base, component, dish = label["options"]
    after = saved(client, label, options=[base, component, {"name": "Dish"}])
    again = after["options"][2]
    assert again["name"] == "Dish"
    assert again["id"] not in [option["id"] for option in label["options"]]
    assert probabilities(db) == [{str(base["id"]): 0.25, str(component["id"]): 0.25}]


def test_a_name_in_use_undoes_a_confirmed_removal(client, db):
    label, other = create(client), create(client, name="Other")
    answer(db, label, "Oats", "Milk")
    correct(db, label, "Oats", 2)
    before = (get(client, label), probabilities(db), corrections(db))
    response = put(client, label, name=other["name"], options=label["options"][:2], confirm=True)
    assert response.status_code == 409
    assert response.json()["detail"][0]["type"] == "name_in_use"
    assert (get(client, label), probabilities(db), corrections(db)) == before
    assert wording_of(db, label) == 1


def test_rewording_a_level_keeps_answers_and_corrections(client, db):
    label = create(client, SWEET)
    answer(db, label, "Oats")
    correct(db, label, "Oats", 2)
    after = saved(client, label, **change_option(label, 2, name="extremely"))
    assert counts(after) == (3, 0, 1, 1, 3)
    assert corrections(db) == {(food_id(db, "Oats"), label["options"][2]["id"])}


@pytest.mark.parametrize(
    "change",
    [
        lambda levels: levels[::-1],
        lambda levels: levels[:2],
        lambda levels: [*levels, {"name": "extremely"}],
    ],
)
def test_another_scale_asks_and_then_clears(client, db, change):
    label, other = create(client, SWEET), create(client)
    answer(db, label, "Oats", "Milk")
    answer(db, other, "Oats")
    correct(db, label, "Cheese", 2)
    levels = change(label["options"])
    asked = put(client, label, options=levels)
    assert asked.status_code == 409
    assert asked.json() == {"questions": [{"type": "clears_answers", "answers": 2, "corrections": 1}]}
    assert counts(get(client, label)) == (3, 2, 0, 1, 1)
    assert get(client, label)["options"] == label["options"]

    after = saved(client, label, options=levels, confirm=True)
    assert [option["name"] for option in after["options"]] == [level["name"] for level in levels]
    assert counts(after) == (3, 0, 0, 0, 3)
    assert corrections(db) == set()
    assert counts(get(client, other)) == (3, 1, 0, 0, 2)
    # An answer on its way, to the old scale, must come out as outdated.
    assert wording_of(db, label) == 2


def test_another_scale_with_nothing_to_lose_asks_nothing(client):
    label = create(client, SWEET)
    saved(client, label, options=label["options"][::-1])


def test_counts(client, db):
    label = create(client)
    answer(db, label, "Oats", "Milk")
    correct(db, label, "Milk", 0)
    correct(db, label, "Cheese", 0)
    assert counts(get(client, label)) == (3, 2, 0, 2, 1)
    db.get(models.SourceFood, food_id(db, "Oats")).name = "TEST Rolled oats"
    db.commit()
    assert counts(get(client, label)) == (3, 1, 1, 2, 2)
    db.get(models.SourceFood, food_id(db, "Milk")).withdrawn = True
    db.commit()
    assert counts(get(client, label)) == (2, 0, 1, 1, 2)
    assert client.get("/api/labels").json() == [get(client, label)]


def test_the_list_reads_the_foods_once(client):
    ran = []
    event.listen(
        client.app.state.engine, "before_cursor_execute", lambda _c, _cur, sql, *_rest: ran.append(sql)
    )

    def food_reads():
        ran.clear()
        assert client.get("/api/labels").status_code == 200
        return sum("FROM source_foods" in sql or "FROM source_food_tags" in sql for sql in ran)

    create(client)
    one = food_reads()
    create(client, name="Second")
    create(client, name="Third")
    assert one > 0
    assert food_reads() == one


def test_deleting_a_label_keeps_its_tags(client, db):
    tag = client.post("/api/tags", json={"name": "dish", "derive": "any"}).json()["id"]
    label = create(client, options=[{"name": "a", "tag_id": tag}, {"name": "b"}])
    answer(db, label, "Oats")
    correct(db, label, "Oats", 0)
    assert client.delete(f"/api/labels/{label['id']}").status_code == 204
    assert client.get("/api/labels").json() == []
    assert (probabilities(db), corrections(db)) == ([], set())
    assert tag in [row["id"] for row in client.get("/api/tags").json()]


def test_an_unknown_label_is_a_404(client):
    assert client.get("/api/labels/1").status_code == 404
    assert client.put("/api/labels/1", json=KIND).status_code == 404
    assert client.delete("/api/labels/1").status_code == 404


def test_labels_need_a_session(anonymous_client):
    assert anonymous_client.get("/api/labels").status_code == 401
    assert anonymous_client.post("/api/labels", json=KIND).status_code == 401
    assert anonymous_client.get("/api/labels/1").status_code == 401
    assert anonymous_client.put("/api/labels/1", json=KIND).status_code == 401
    assert anonymous_client.delete("/api/labels/1").status_code == 401
