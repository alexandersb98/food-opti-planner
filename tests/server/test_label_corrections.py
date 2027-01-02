"""A food's labels and label tags in its preview, and correcting its answers."""

import threading
import time

import pytest
from sqlalchemy import func, select, text, update

from server import models
from server.db import ROW_LOCK
from server.label_answers import asked_text, states

from .test_labels_api import KIND, SPICE, SWEET, client, create, db, food_id, get, put, saved, wording_of  # noqa: F401

NOT_CORRECTED = {"corrected_option_id": None, "outdated": False, "from_jev": None}


def answer(db, label, food, probabilities, score=None, confidence=None):
    """Jev's answer for the food, to the label's wording now."""
    wording, food = wording_of(db, label), food_id(db, food)
    db.add(
        models.LabelAnswer(
            label_id=label["id"],
            food_id=food,
            wording=wording,
            asked=asked_text(states(db, [food])[food]),
            probabilities={str(o["id"]): p for o, p in zip(label["options"], probabilities, strict=True)},
            score=score,
            confidence=confidence,
            model="jev-1",
            answered_at=models.now(),
        )
    )
    db.commit()


def preview(client, db, food="Oats"):
    response = client.get(f"/api/data-sources/testsource/foods/{food_id(db, food)}")
    assert response.status_code == 200, response.text
    return response.json()


def shown(client, db, food="Oats"):
    """The food's only label in its preview, its options as their percentages."""
    [label] = preview(client, db, food)["labels"]
    return {**with_percents(label), "from_jev": label["from_jev"] and with_percents(label["from_jev"])}


def with_percents(numbers):
    return {**numbers, "options": [option["percent"] for option in numbers["options"]]}


def url(db, label, food="Oats"):
    return f"/api/labels/{label['id']}/corrections/{food_id(db, food)}"


def correct(client, db, label, position, food="Oats"):
    response = client.put(url(db, label, food), json={"option_id": label["options"][position]["id"]})
    assert response.status_code == 204, response.text


def listed(client, label):
    response = client.get(f"/api/labels/{label['id']}/corrections")
    assert response.status_code == 200, response.text
    return response.json()


def new_tag(client, name):
    return client.post("/api/tags", json={"name": name, "derive": "any"}).json()["id"]


def withdraw(db, food):
    db.execute(update(models.SourceFood).where(models.SourceFood.name == f"TEST {food}").values(withdrawn=True))
    db.commit()


def wait_for_a_lock(client):
    """Until another connection waits for a row."""
    waiting = "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'"
    with client.app.state.engine.connect() as connection:
        for _ in range(100):
            if connection.scalar(text(waiting)):
                return
            connection.rollback()
            time.sleep(0.05)
    pytest.fail("nothing waited")


# --- the preview


def test_without_labels_the_preview_has_none(client, db):
    body = preview(client, db)
    assert (body["labels"], body["label_tags"]) == ([], [])


@pytest.mark.parametrize(
    ("fields", "jev", "percents", "score", "confidence"),
    [
        (SPICE, {"probabilities": (0.205, 0.795)}, [21, 80], None, None),
        (KIND, {"probabilities": (0.7949, 0.2, 0.0051), "confidence": 0.625}, [79, 20, 1], None, 63),
        (SWEET, {"probabilities": (0.1, 0.55, 0.35), "score": 1.25, "confidence": 0.5}, [10, 55, 35], 1.3, 50),
    ],
)
def test_the_preview_has_the_numbers_as_shown(client, db, fields, jev, percents, score, confidence):
    label = create(client, fields)
    answer(db, label, "Oats", **jev)
    assert preview(client, db)["labels"] == [
        {
            "label_id": label["id"],
            "name": fields["name"],
            "kind": fields["kind"],
            "options": [
                {"option_id": o["id"], "name": o["name"], "percent": p} for o, p in zip(label["options"], percents)
            ],
            "score": score,
            "confidence": confidence,
            **NOT_CORRECTED,
        }
    ]


def test_every_label_is_there_by_name_answered_or_not(client, db):
    answered = create(client, name="B")
    create(client, SWEET, name="C")
    create(client, SPICE, name="A")
    answer(db, answered, "Oats", (1, 0, 0), confidence=1)
    labels = preview(client, db)["labels"]
    assert [label["name"] for label in labels] == ["A", "B", "C"]
    assert [option["percent"] for option in labels[1]["options"]] == [100, 0, 0]
    unanswered = labels[2]
    assert [option["percent"] for option in unanswered["options"]] == [None] * 3
    assert (unanswered["score"], unanswered["confidence"], unanswered["outdated"]) == (None, None, False)


def test_an_option_added_since_the_answer_has_no_number(client, db):
    label = create(client)
    answer(db, label, "Oats", (0.5, 0.3, 0.2), confidence=0.5)
    saved(client, label, options=[*label["options"], {"name": "Neither"}])
    found = shown(client, db)
    assert (found["options"], found["outdated"]) == ([50, 30, 20, None], True)


# --- correcting


@pytest.mark.parametrize(
    ("fields", "jev", "position", "percents", "score", "confidence"),
    [
        (SPICE, {"probabilities": (0.205, 0.795)}, 1, [0, 100], None, None),
        (KIND, {"probabilities": (0.505, 0.3, 0.195), "confidence": 0.625}, 2, [0, 0, 100], None, 100),
        (SWEET, {"probabilities": (0.1, 0.55, 0.35), "score": 1.25, "confidence": 0.4}, 2, [0, 0, 100], 2, 100),
    ],
)
def test_correct_change_and_undo(client, db, fields, jev, position, percents, score, confidence):
    label = create(client, fields)
    answer(db, label, "Oats", **jev)
    from_jev = shown(client, db)

    correct(client, db, label, position)
    corrected = shown(client, db)
    assert (corrected["options"], corrected["score"], corrected["confidence"]) == (percents, score, confidence)
    assert corrected["corrected_option_id"] == label["options"][position]["id"]
    assert corrected["from_jev"] == {name: from_jev[name] for name in ("options", "score", "confidence")}
    assert corrected["outdated"] is False

    correct(client, db, label, 0)
    changed = shown(client, db)
    assert changed["options"][0] == 100
    assert changed["corrected_option_id"] == label["options"][0]["id"]
    assert changed["from_jev"] == corrected["from_jev"]
    assert len(listed(client, label)) == 1

    assert client.delete(url(db, label)).status_code == 204
    assert shown(client, db) == from_jev
    assert client.delete(url(db, label)).status_code == 204  # nothing left to undo


def test_a_food_never_answered_can_be_corrected(client, db):
    label = create(client)
    correct(client, db, label, 1)
    found = shown(client, db)
    assert found["options"] == [0, 100, 0]
    assert found["corrected_option_id"] == label["options"][1]["id"]
    assert (found["from_jev"], found["outdated"]) == (None, False)
    assert client.delete(url(db, label)).status_code == 204
    assert shown(client, db)["options"] == [None] * 3


def test_outdated_is_about_jevs_answer_also_under_a_correction(client, db):
    label = create(client)
    answer(db, label, "Oats", (1, 0, 0), confidence=1)
    correct(client, db, label, 1)
    saved(client, label, question="What is it?", options=[*label["options"], {"name": "Neither"}])
    found = shown(client, db)
    assert (found["options"], found["outdated"]) == ([0, 100, 0, 0], True)
    assert found["from_jev"] == {"options": [100, 0, 0, None], "score": None, "confidence": 100}


def test_a_correction_is_for_one_food_and_one_label(client, db):
    label, other = create(client), create(client, name="Other")
    correct(client, db, label, 1)
    correct(client, db, other, 2)
    correct(client, db, label, 0, "Milk")
    assert client.delete(url(db, label)).status_code == 204
    assert [label["corrected_option_id"] for label in preview(client, db)["labels"]] == [
        None,
        other["options"][2]["id"],
    ]
    assert [row["food_name"] for row in listed(client, label)] == ["TEST Milk"]


def test_another_labels_option_is_refused(client, db):
    label, other = create(client), create(client, name="Other")
    correct(client, db, label, 1)
    for option_id in (other["options"][0]["id"], 99999, 10**30):
        response = client.put(url(db, label), json={"option_id": option_id})
        assert response.status_code == 422
        [error] = response.json()["detail"]
        assert (error["loc"], error["type"]) == (["body", "option_id"], "unknown_option")
    assert [row["option_id"] for row in listed(client, label)] == [label["options"][1]["id"]]


def test_an_unknown_label_or_food_is_a_404(client, db):
    label = create(client)
    body = {"option_id": label["options"][0]["id"]}
    for path in (f"/api/labels/999/corrections/{food_id(db, 'Oats')}", f"/api/labels/{label['id']}/corrections/999"):
        assert client.put(path, json=body).status_code == 404
        assert client.delete(path).status_code == 404
    assert client.get("/api/labels/999/corrections").status_code == 404


def test_the_corrections_are_listed_by_food_name(client, db):
    label = create(client)
    assert listed(client, label) == []
    for food, position in (("Oats", 0), ("Cheese", 2), ("Milk", 1)):
        correct(client, db, label, position, food)
    assert listed(client, label) == [
        {
            "food_id": food_id(db, food),
            "food_name": f"TEST {food}",
            "option_id": label["options"][position]["id"],
            "option_name": label["options"][position]["name"],
        }
        for food, position in (("Cheese", 2), ("Milk", 1), ("Oats", 0))
    ]


def test_a_withdrawn_food_is_corrected_and_listed_like_any_other(client, db):
    """Its preview is answered too, and an edit of the label counts it."""
    label = create(client)
    withdraw(db, "Oats")
    correct(client, db, label, 2)
    assert shown(client, db)["options"] == [0, 0, 100]
    assert [row["food_name"] for row in listed(client, label)] == ["TEST Oats"]
    [question] = put(client, label, options=label["options"][:2]).json()["questions"]
    assert question["corrections"] == 1


def test_removing_the_corrected_option_gives_jevs_numbers_back(client, db):
    label = create(client)
    answer(db, label, "Oats", (0.5, 0.3, 0.2), confidence=0.4)
    correct(client, db, label, 2)
    fewer = label["options"][:2]
    assert put(client, label, options=fewer).status_code == 409
    assert shown(client, db)["options"] == [0, 0, 100]
    saved(client, label, options=fewer, confirm=True)
    found = shown(client, db)
    assert (found["options"], found["confidence"]) == ([50, 30], 40)
    assert (found["corrected_option_id"], found["from_jev"], found["outdated"]) == (None, None, True)
    assert listed(client, label) == []


def test_the_same_correction_many_times_at_once_is_stored_once(client, db):
    label = create(client)
    path, body = url(db, label), {"option_id": label["options"][1]["id"]}
    db.rollback()
    start, codes = threading.Barrier(6), []

    def send():
        start.wait()
        codes.append(client.put(path, json=body).status_code)

    threads = [threading.Thread(target=send) for _ in range(6)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert codes == [204] * 6
    assert db.scalar(select(func.count()).select_from(models.LabelCorrection)) == 1


@pytest.mark.parametrize("method", ["PUT", "DELETE"])
def test_a_correction_waits_for_an_edit_of_its_label(client, db, database_url, method):
    """Else the edit could drop a correction it never asked about."""
    if not database_url.startswith("postgresql"):
        pytest.skip("needs Postgres: SQLite has no row locks")
    label = create(client)
    path, dish = url(db, label), label["options"][2]["id"]
    json = {"option_id": dish} if method == "PUT" else None
    db.rollback()
    codes = []
    request = threading.Thread(target=lambda: codes.append(client.request(method, path, json=json).status_code))
    # An edit that removes the option, up to its save.
    stored = db.get(models.Label, label["id"], with_for_update=ROW_LOCK)
    stored.options = stored.options[:2]
    db.flush()
    request.start()
    wait_for_a_lock(client)
    db.commit()
    request.join()
    assert codes == [422 if method == "PUT" else 204]
    assert listed(client, label) == []


# --- tags


def test_the_labels_tags_are_in_the_preview(client, db):
    dish, spice = new_tag(client, "dish"), new_tag(client, "spice")
    kind = create(client, add_tag=True, options=[*KIND["options"][:2], {"name": "Dish", "tag_id": dish}])
    spicy = create(client, SPICE, add_tag=True, options=[{"name": "No"}, {"name": "Yes", "tag_id": spice}])
    answer(db, kind, "Oats", (0.1, 0.105, 0.795), confidence=0.7)
    answer(db, spicy, "Oats", (0.3, 0.7))
    given = {"tag_id": dish, "name": "dish"}
    assert preview(client, db)["label_tags"] == [given]
    correct(client, db, spicy, 1)
    assert preview(client, db)["label_tags"] == [given, {"tag_id": spice, "name": "spice"}]
    correct(client, db, kind, 0)
    assert [tag["name"] for tag in preview(client, db)["label_tags"]] == ["spice"]


def test_corrections_need_a_session(anonymous_client):
    assert anonymous_client.get("/api/labels/1/corrections").status_code == 401
    assert anonymous_client.put("/api/labels/1/corrections/1", json={"option_id": 1}).status_code == 401
    assert anonymous_client.delete("/api/labels/1/corrections/1").status_code == 401
