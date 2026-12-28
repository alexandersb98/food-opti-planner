"""Mathem's data source: made by the first start with the store on, and the
user's from then on."""

import logging
from threading import Barrier, Thread

import pytest
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from server import models, store_source
from server.db import make_engine, migrate
from server.stores.base import MATHEM_COLUMNS

from .conftest import logged_in_client


@pytest.fixture
def start(database_url, web_dist):
    """Start the app on the test's database, by default with the fake store."""
    return lambda **settings: logged_in_client(database_url, web_dist, **({"store_fake": True} | settings))


@pytest.fixture
def engine(database_url):
    migrate(database_url)
    engine = make_engine(database_url)
    yield engine
    engine.dispose()


def sources(client):
    return client.get("/api/data-sources").json()


def mathem(client):
    return client.get("/api/data-sources/mathem").json()


def attributes(client):
    return [(a["name"], a["unit"], a["decimals"], a["mapping_count"]) for a in client.get("/api/attributes").json()]


def price(client):
    return next(c for c in mathem(client)["columns"] if c["key"] == "price")


def test_with_the_store_off_nothing_is_made(start):
    with start(store_fake=False) as client:
        assert sources(client) == []
        assert attributes(client) == []


@pytest.mark.parametrize("setting", [{"store_fake": True}, {"store_fake": False, "mathem_contact": "someone@example.com"}])
def test_the_first_start_with_the_store_on_makes_the_source_and_cost(start, setting):
    with start(**setting) as client:
        [source] = sources(client)
        assert (source["key"], source["kind"], source["name"]) == ("mathem", "store", "Mathem")
        assert (source["food_count"], source["column_count"], source["mapped_count"]) == (0, len(MATHEM_COLUMNS), 1)
        columns = {(c["key"], c["name"], c["unit"], c["withdrawn"]) for c in mathem(client)["columns"]}
        assert columns == {(c.key, c.name, c.unit, False) for c in MATHEM_COLUMNS}
        assert attributes(client) == [("Cost", "kr", 2, 1)]
        [cost] = client.get("/api/attributes").json()
        assert [c["key"] for c in mathem(client)["columns"] if c["attribute_id"] is not None] == ["price"]
        assert price(client)["attribute_id"] == cost["id"]


def test_a_second_start_changes_nothing(start):
    with start() as client:
        client.patch("/api/data-sources/mathem", json={"colour": "#123456"})
        before = mathem(client), client.get("/api/attributes").json()
    with start() as client:
        assert (mathem(client), client.get("/api/attributes").json()) == before
    with start(store_fake=False) as client:  # turned off, it stays as it is
        assert (mathem(client), client.get("/api/attributes").json()) == before


def test_an_unmapped_price_stays_unmapped(start):
    with start() as client:
        url = f"/api/data-sources/mathem/columns/{price(client)['id']}"
        assert client.put(url, json={"attribute_id": None}).status_code == 200
    with start() as client:
        assert price(client)["attribute_id"] is None
        assert attributes(client) == [("Cost", "kr", 2, 0)]


def test_a_deleted_cost_stays_deleted(start):
    with start() as client:
        [cost] = client.get("/api/attributes").json()
        assert client.delete(f"/api/attributes/{cost['id']}").status_code == 204
        assert price(client)["attribute_id"] is None
    with start() as client:
        assert attributes(client) == []
        assert (mathem(client)["column_count"], price(client)["attribute_id"]) == (len(MATHEM_COLUMNS), None)


@pytest.mark.parametrize(
    ("existing", "after"),
    [
        # In kr, in any spelling, it is used as it is.
        ([("Cost", "kr", 0)], [("Cost", "kr", 0, 1)]),
        ([("Cost", "Kr.", 1)], [("Cost", "Kr.", 1, 1)]),
        # The API trims a name, and otherwise tells names apart exactly.
        ([("  Cost ", "kr", 0)], [("Cost", "kr", 0, 1)]),
        ([("cost", "kr", 0)], [("cost", "kr", 0, 0), ("Cost", "kr", 2, 1)]),
        # In another unit it is left alone.
        ([("Cost", "SEK", 0)], [("Cost", "SEK", 0, 0), ("Cost (Mathem)", "kr", 2, 1)]),
        ([("Cost", "", 0)], [("Cost", "", 0, 0), ("Cost (Mathem)", "kr", 2, 1)]),
        # So is the second name, unless it is in kr.
        (
            [("Cost", "SEK", 0), ("Cost (Mathem)", "kr", 1)],
            [("Cost", "SEK", 0, 0), ("Cost (Mathem)", "kr", 1, 1)],
        ),
        (
            [("Cost", "SEK", 0), ("Cost (Mathem)", "EUR", 2)],
            [("Cost", "SEK", 0, 0), ("Cost (Mathem)", "EUR", 2, 0), ("Cost (Mathem 2)", "kr", 2, 1)],
        ),
    ],
)
def test_an_existing_cost_in_kr_is_used_and_one_in_another_unit_left_alone(start, existing, after):
    with start(store_fake=False) as client:
        for name, unit, decimals in existing:
            body = {"name": name, "unit": unit, "decimals": decimals}
            assert client.post("/api/attributes", json=body).status_code == 201
    with start() as client:
        assert attributes(client) == after


def test_the_source_gets_another_colour_than_the_files(store_client):
    rows = {s["key"]: s for s in sources(store_client)}
    assert {key: s["kind"] for key, s in rows.items()} == {"testsource": "file", "mathem": "store"}
    assert rows["testsource"]["colour"] != rows["mathem"]["colour"]


def test_two_starts_at_the_same_time_make_it_once(engine, monkeypatch, caplog):
    both_looked, exists, looks = Barrier(2, timeout=10), store_source._exists, []

    def look(db):
        found = exists(db)
        looks.append(found)
        if len(looks) <= 2:
            both_looked.wait()  # neither has written anything yet
        return found

    monkeypatch.setattr(store_source, "_exists", look)
    starts = [Thread(target=store_source.ensure_mathem, args=(engine,)) for _ in range(2)]
    with caplog.at_level(logging.WARNING, logger="uvicorn.error"):
        for thread in starts:
            thread.start()
        for thread in starts:
            thread.join(30)
    assert looks == [False, False, True]  # the later one looked again
    assert caplog.records == []
    with Session(engine) as db:
        assert [s.key for s in db.scalars(select(models.DataSource))] == ["mathem"]
        assert len(db.scalars(select(models.SourceColumn)).all()) == len(MATHEM_COLUMNS)
        assert [a.name for a in db.scalars(select(models.Attribute))] == ["Cost"]


def forget(engine, *keys):
    """Take columns out, as if the source was made before the app had them."""
    with Session(engine) as db:
        db.execute(delete(models.SourceColumn).where(models.SourceColumn.key.in_(keys)))
        db.commit()


def test_columns_added_later_arrive_unmapped_and_change_nothing_else(start):
    with start() as client:
        [cost] = client.get("/api/attributes").json()
        client.patch("/api/data-sources/mathem", json={"colour": "#123456"})
        energy = client.post("/api/attributes", json={"name": "Energy", "unit": "kcal", "decimals": 0}).json()["id"]
        column = next(c for c in mathem(client)["columns"] if c["key"] == "energy_kcal")
        client.put(f"/api/data-sources/mathem/columns/{column['id']}", json={"attribute_id": energy})
        client.delete(f"/api/attributes/{cost['id']}")
        forget(client.app.state.engine, "salt", "protein")
        before = mathem(client)
        kept = {c["key"]: c for c in before.pop("columns")}
    with start() as client:
        after = mathem(client)
        columns = {c["key"]: c for c in after.pop("columns")}
        assert attributes(client) == [("Energy", "kcal", 0, 1)]
        assert after == before | {"column_count": len(MATHEM_COLUMNS)}
        assert {key: c for key, c in columns.items() if key in kept} == kept
        added = {key: (c["name"], c["unit"], c["attribute_id"]) for key, c in columns.items() if key not in kept}
        assert added == {c.key: (c.name, c.unit, None) for c in MATHEM_COLUMNS if c.key in ("salt", "protein")}
        again = mathem(client)
    with start() as client:
        assert mathem(client) == again


def test_two_starts_at_the_same_time_add_a_column_once(engine, monkeypatch, caplog):
    store_source.ensure_mathem(engine)
    forget(engine, "salt", "protein")
    both_looked, missing, looks = Barrier(2, timeout=10), store_source._missing, []

    def look(db):
        found = missing(db)
        looks.append(len(found))
        if len(looks) <= 2:
            both_looked.wait()  # neither has written anything yet
        return found

    monkeypatch.setattr(store_source, "_missing", look)
    starts = [Thread(target=store_source.ensure_mathem, args=(engine,)) for _ in range(2)]
    with caplog.at_level(logging.WARNING, logger="uvicorn.error"):
        for thread in starts:
            thread.start()
        for thread in starts:
            thread.join(30)
    assert looks == [2, 2, 0]  # the later one looked again
    assert caplog.records == []
    with Session(engine) as db:
        assert sorted(db.scalars(select(models.SourceColumn.key))) == sorted(c.key for c in MATHEM_COLUMNS)


@pytest.mark.parametrize("error", [IntegrityError("", {}, Exception()), RuntimeError("no luck")])
def test_a_failure_is_logged_leaves_nothing_and_the_next_start_tries_again(start, monkeypatch, caplog, error):
    def fail(db, unit):
        raise error

    with monkeypatch.context() as patch:
        patch.setattr(store_source, "_cost_attribute", fail)
        with caplog.at_level(logging.ERROR, logger="uvicorn.error"), start() as client:
            assert sources(client) == [] and attributes(client) == []
    assert any("could not make the data source Mathem" in r.getMessage() for r in caplog.records)
    with start() as client:
        assert [s["key"] for s in sources(client)] == ["mathem"]


def test_a_column_maps_like_a_files(store_client):
    protein = store_client.post("/api/attributes", json={"name": "Protein", "unit": "g", "decimals": 1}).json()["id"]
    energy = store_client.post("/api/attributes", json={"name": "Energy", "unit": "kcal", "decimals": 0}).json()["id"]
    ids = {c["key"]: c["id"] for c in mathem(store_client)["columns"]}

    def put(key, attribute_id):
        return store_client.put(f"/api/data-sources/mathem/columns/{ids[key]}", json={"attribute_id": attribute_id})

    assert put("protein", protein).json()["attribute_id"] == protein
    assert put("energy_kj", energy).status_code == 200  # kJ converts to kcal
    assert put("energy_kcal", energy).json()["detail"][0]["type"] == "attribute_taken"
    assert put("fat", energy).json()["detail"][0]["type"] == "unit_mismatch"
    assert mathem(store_client)["mapped_count"] == 3


def test_a_store_has_no_foods_to_find(store_client):
    assert store_client.get("/api/data-sources/mathem/foods").json()["total"] == 0
