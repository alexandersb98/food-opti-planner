"""Running a label and trying it (/api/labels/{id}/run and /api/labels/try)."""

from datetime import UTC, datetime, timedelta, timezone

import pytest
from sqlalchemy.orm import Session

from server import label_run, models
from server.jev.fake import FakeJev

from .conftest import logged_in_client
from .test_labels_api import KIND, SWEET, counts, create, errors, get, probabilities


@pytest.fixture
def jev():
    return FakeJev()


@pytest.fixture
def client(database_url, web_dist, data_sources_dir, jev):
    """With the TEST source: Oats, Milk and Cheese."""
    with logged_in_client(database_url, web_dist, data_sources_dir=data_sources_dir, jev=jev) as client:
        yield client


@pytest.fixture
def db(client):
    with Session(client.app.state.engine) as session:
        yield session


def run(client, label, **body):
    response = client.post(f"/api/labels/{label['id']}/run", json=body)
    assert response.status_code == 200, response.text
    return response.json()


def try_(client, label=KIND, **body):
    response = client.post("/api/labels/try", json={"label": label, **body})
    assert response.status_code == 200, response.text
    return response.json()


def test_a_run(client, jev):
    label = create(client)
    nothing = {"failed": [], "remaining": 0, "stopped": None, "before": None}
    assert run(client, label) == {"done": 3, **nothing}
    assert counts(get(client, label)) == (3, 3, 0, 0, 0)
    assert run(client, label) == {"done": 0, **nothing}
    assert len(jev.calls) == 3
    assert {"food": "TEST Oats", "food_group": "TEST Grains"} in [state for state, _ in jev.calls]


def test_again_with_before_sent_back(client, jev):
    label = create(client)
    run(client, label)
    first = run(client, label, again=True)
    assert (first["done"], first["remaining"]) == (3, 0)
    before = datetime.fromisoformat(first["before"])
    assert before.utcoffset() == timedelta(0)
    assert run(client, label, again=True, before=first["before"])["done"] == 0
    # The same moment in another zone.
    there = before.astimezone(timezone(timedelta(hours=5))).isoformat()
    answer = run(client, label, again=True, before=there)
    assert answer["done"] == 0
    assert datetime.fromisoformat(answer["before"]) == before
    assert run(client, label, again=True, before=datetime.now(UTC).isoformat())["done"] == 3


@pytest.mark.parametrize(
    ("before", "error"),
    [("2027-01-01T12:00:00", "timezone_aware"), ("0001-01-01T00:00:00+05:00", "value_error")],
)
def test_before_needs_a_zone_and_a_time_in_range(client, before, error):
    label = create(client)
    assert errors(client.post(f"/api/labels/{label['id']}/run", json={"before": before})) == [(["before"], error)]


def test_skip(client, jev, db):
    label = create(client)
    skip = [db.query(models.SourceFood.id).filter_by(name="TEST Milk").scalar()]
    db.rollback()
    answer = run(client, label, skip=skip)
    assert (answer["done"], answer["remaining"]) == (2, 0)
    assert "TEST Milk" not in [state["food"] for state, _ in jev.calls]


def test_one_run_at_a_time_and_try_beside_it(client):
    label = create(client)
    with client.app.state.label_run:
        response = client.post(f"/api/labels/{label['id']}/run", json={})
        assert response.status_code == 409
        assert response.json()["detail"][0]["type"] == "already_running"
        assert len(try_(client)["foods"]) == 3
    assert run(client, label)["done"] == 3


def test_without_a_key(data_client):
    label = create(data_client)
    for response in (
        data_client.post(f"/api/labels/{label['id']}/run", json={}),
        data_client.post("/api/labels/try", json={"label": KIND}),
    ):
        assert response.status_code == 503
        assert response.json()["detail"][0]["type"] == "jev_not_configured"


def test_an_unknown_label_is_a_404_and_lets_go(client):
    assert client.post("/api/labels/1/run", json={}).status_code == 404
    assert run(client, create(client))["done"] == 3


def test_an_unexpected_error_lets_go(client, monkeypatch):
    label = create(client)

    def broken(*args):
        raise RuntimeError("a bug")

    with monkeypatch.context() as patch:
        patch.setattr(label_run, "_store", broken)
        with pytest.raises(RuntimeError, match="a bug"):
            client.post(f"/api/labels/{label['id']}/run", json={})
    assert run(client, label)["done"] == 3


def test_the_daily_limit_is_the_settings(database_url, web_dist, data_sources_dir):
    with logged_in_client(
        database_url, web_dist, data_sources_dir=data_sources_dir, jev=FakeJev(), jev_daily_limit=2
    ) as client:
        label = create(client)
        assert run(client, label)["done"] == 2
        assert run(client, label)["stopped"] == "daily_limit"
        assert try_(client)["stopped"] == "daily_limit"


def test_try(client, db, jev):
    answer = try_(client, SWEET, word="tEsT m")
    expected = FakeJev().ask({"food": "TEST Milk"}, jev.calls[0][1])
    assert answer == {
        "foods": [
            {
                "name": "TEST Milk",
                "groups": ["TEST Dairy"],
                "probabilities": list(expected.probabilities),
                "score": expected.score,
                "confidence": expected.confidence,
            }
        ],
        "failed": 0,
        "stopped": None,
    }
    assert probabilities(db) == []
    assert client.get("/api/labels").json() == []


def test_try_and_run_ask_the_same_question(client, jev):
    label = create(client)
    run(client, label)
    asked = jev.calls[0][1]
    jev.calls.clear()
    try_(client)
    assert {question for _, question in jev.calls} == {asked}


@pytest.mark.parametrize("name", [{}, {"name": ""}, {"name": KIND["name"]}])
def test_try_takes_any_name(client, name):
    create(client)
    fields = {key: value for key, value in KIND.items() if key != "name"}
    assert len(try_(client, {**fields, **name})["foods"]) == 3


def test_try_refuses_what_saving_would(client, jev):
    response = client.post("/api/labels/try", json={"label": {**KIND, "question": " "}})
    assert errors(response) == [(["label", "question"], "string_too_short")]
    assert jev.calls == []


def test_runs_need_a_session(anonymous_client):
    assert anonymous_client.post("/api/labels/1/run", json={}).status_code == 401
    assert anonymous_client.post("/api/labels/try", json={"label": KIND}).status_code == 401
