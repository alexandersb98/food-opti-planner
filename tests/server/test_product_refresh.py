"""Refresh accepted store products (/api/products/refresh)."""

import threading
import time
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from decimal import Decimal

import pytest
from sqlalchemy import select, text
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from server import models, product_refresh, products, store_run
from server.stores.base import StoreUnreadable
from server.stores.errors import ProductNotFound, StoreUnavailable
from server.stores.fake import FakeStore

from .conftest import Catalog, logged_in_client, product_match
from .test_plan_results import saved_plan

ONION = FakeStore().product("https://store.invalid/products/1/")
OLD = datetime(2020, 1, 1)
GONE = ProductNotFound()
UNREADABLE = StoreUnreadable("changed")


class Shop(FakeStore):
    """A store with a page for every id, like the onion's but for `pages`: by
    store id, fields that differ or the error the page raises."""

    def __init__(self):
        self.pages = {}
        self.otherwise = {}  # for the ids that are not in `pages`
        self.fetched = []
        self.on_fetch = lambda: None

    def product(self, url):
        store_id = self.product_id(url)
        self.fetched.append(store_id)
        self.on_fetch()
        page = self.pages.get(store_id, self.otherwise)
        if isinstance(page, Exception):
            raise page
        fields = dict(page)
        nutrition = fields.pop("nutrition", ONION.nutrition)
        return replace(ONION, hit=replace(ONION.hit, **{"store_id": store_id, "url": url, **fields}), nutrition=nutrition)


@pytest.fixture
def store():
    return Shop()


@pytest.fixture
def client(database_url, web_dist, store):
    with logged_in_client(database_url, web_dist, store_fake=True, store=store) as client:
        yield client


@pytest.fixture
def catalog(client):
    return Catalog(client)


@pytest.fixture
def db(client):
    with Session(client.app.state.engine) as session:
        yield session


def accepted(db, ingredient, store_id="1", *, fetched_at=OLD, removed_at=None, is_default=False, **fields) -> int:
    """An accepted product, last read long ago; answers its id."""
    match = product_match(db, ingredient, store_id, is_default=is_default, **fields)
    match.product.fetched_at, match.product.removed_at = fetched_at, removed_at
    db.commit()
    return match.product_id


def refresh(client, **body):
    response = client.post("/api/products/refresh", json=body)
    assert response.status_code == 200, response.text
    return response.json()


def run(client, **body):
    """All calls of a run, as the browser makes them; answers their answers."""
    answers = [refresh(client, **body)]
    while answers[-1]["remaining"] and answers[-1]["stopped"] is None:
        assert len(answers) < 20, "the run does not end"
        skip = [i for answer in answers for i in answer["failed"]]
        answers.append(refresh(client, **body, cutoff=answers[0]["cutoff"], skip=skip))
    return answers


def outcome(answer):
    return {key: answer[key] for key in ("done", "removed", "failed", "remaining", "stopped", "rematch")}


def result(done=0, removed=0, failed=(), remaining=0, stopped=None, rematch=()):
    return {
        "done": done, "removed": removed, "failed": list(failed), "remaining": remaining, "stopped": stopped,
        "rematch": list(rematch),
    }  # fmt: skip


@pytest.fixture
def in_order(monkeypatch):
    """Products are read in the order of their ids, not at random."""
    monkeypatch.setattr(product_refresh.random, "sample", lambda due, count: sorted(due, key=lambda p: p.id)[:count])


def row(db, product_id):
    """Everything stored about a product."""
    db.rollback()
    db.expire_all()
    product = db.get(models.Product, product_id)
    fields = {column.key: getattr(product, column.key) for column in models.Product.__table__.columns}
    return fields | {"values": {value.column.key: value.value for value in product.values}}


def searched_at(db, ingredient):
    db.rollback()
    db.expire_all()
    return db.get(models.Ingredient, ingredient).products_searched_at


def mark_searched(db, *ingredients):
    for ingredient in ingredients:
        db.get(models.Ingredient, ingredient).products_searched_at = OLD
    db.commit()


# --- what a page changes


def test_a_new_price_availability_and_nutrition(client, catalog, store, db):
    product = accepted(db, catalog.ingredient())
    refresh(client)
    assert row(db, product)["values"]["protein"] == Decimal("1.2")
    db.get(models.Product, product).fetched_at = OLD
    db.commit()
    store.pages["1"] = {"price": Decimal("5.50"), "availability": "sold_out", "nutrition": {"fat": Decimal(3)}}
    before = models.now()
    answer = refresh(client)
    assert outcome(answer) == result(done=1)
    after = row(db, product)
    assert (after["price"], after["availability"], after["removed_at"]) == (Decimal("5.5"), "sold_out", None)
    assert after["values"] == {"fat": Decimal(3)}  # the page lists no other nutrient any more
    assert after["fetched_at"] >= before


def test_only_accepted_products_that_are_due_are_read(client, catalog, store, db):
    onion, now = catalog.ingredient(), models.now()
    accepted(db, onion, "1", fetched_at=None)
    accepted(db, onion, "2", fetched_at=now - timedelta(days=7, minutes=1))
    accepted(db, onion, "3", fetched_at=now - timedelta(days=6, hours=23))
    suggested = product_match(db, onion, "4", status="suggested").product_id
    product_match(db, onion, "5", status="rejected")
    accepted(db, onion, "6")
    db.scalars(select(models.Product).where(models.Product.store_id == "6")).one().store = "another"
    db.commit()
    untouched = row(db, suggested)
    assert outcome(refresh(client)) == result(done=2)
    assert sorted(store.fetched) == ["1", "2"]
    assert row(db, suggested) == untouched


def test_a_product_of_two_ingredients_is_read_once(client, catalog, store, db):
    accepted(db, catalog.ingredient("Onion"))
    accepted(db, catalog.ingredient("Yellow onion"))
    assert outcome(refresh(client)) == result(done=1)
    assert store.fetched == ["1"]


def test_nothing_due(client, store):
    before = datetime.now(UTC)
    answer = refresh(client)
    assert outcome(answer) == result()
    assert before - timedelta(days=7) <= datetime.fromisoformat(answer["cutoff"]) <= datetime.now(UTC) - timedelta(days=7)
    assert store.fetched == []


def test_a_saved_plan_and_the_defaults_stay(client, porridge, store, db):
    [oats, milk] = [i["id"] for i in sorted(client.get("/api/ingredients").json(), key=lambda i: i["id"])]
    accepted(db, oats, "1", is_default=True)
    accepted(db, oats, "2")
    accepted(db, milk, "3", is_default=True)
    plan = saved_plan(client)
    store.pages = {"1": GONE, "3": {"price": Decimal(99)}}
    assert outcome(refresh(client)) == result(done=3, removed=1, rematch=[oats])
    assert client.get(f"/api/plan-results/{plan['id']}").json() == plan
    defaults = [
        [(p["store_id"], p["is_default"]) for p in client.get(f"/api/ingredients/{i}").json()["products"]]
        for i in (oats, milk)
    ]
    assert defaults == [[("1", True), ("2", False)], [("3", True)]]


# --- removed


def test_a_removed_product_keeps_its_values_and_its_ingredients_are_searched_again(client, catalog, store, db):
    onion, yellow, other = (catalog.ingredient(name) for name in ("Onion", "Yellow onion", "Other"))
    product = accepted(db, onion, is_default=True)
    accepted(db, yellow, is_default=True)
    accepted(db, other)  # accepted, but not its default
    refresh(client)
    db.get(models.Product, product).fetched_at = OLD
    mark_searched(db, onion, yellow, other)
    known = row(db, product)
    assert len(known["values"]) == 8
    store.pages["1"] = GONE
    assert outcome(refresh(client)) == result(done=1, removed=1, rematch=[onion, yellow])
    removed = row(db, product)
    assert removed["removed_at"] == removed["fetched_at"] > OLD
    assert {**removed, "removed_at": None, "fetched_at": OLD} == known
    assert [searched_at(db, i) for i in (onion, yellow, other)] == [None, None, OLD]


def test_a_product_removed_before_is_only_checked_again(client, catalog, store, db):
    onion = catalog.ingredient()
    product = accepted(db, onion, is_default=True, removed_at=OLD)
    mark_searched(db, onion)
    before = row(db, product)
    store.pages["1"] = GONE
    # Counted as checked, or a forced run would never end.
    assert [outcome(answer) for answer in run(client, force=True)] == [result(done=1)]
    after = row(db, product)
    assert after["fetched_at"] > OLD
    assert {**after, "fetched_at": OLD} == before
    assert searched_at(db, onion) == OLD


def test_a_product_that_is_back(client, catalog, store, db):
    product = accepted(db, catalog.ingredient(), removed_at=OLD)
    assert outcome(refresh(client)) == result(done=1)
    assert row(db, product)["removed_at"] is None


# --- pages that fail


@pytest.mark.parametrize("page", [UNREADABLE, RuntimeError("a bug in the reader"), {"store_id": "77"}])
def test_a_page_that_cant_be_read_changes_nothing(client, catalog, store, db, page):
    onion = catalog.ingredient()
    bad, good = accepted(db, onion, "1", is_default=True), accepted(db, onion, "2")
    refresh(client)
    db.get(models.Product, bad).fetched_at = db.get(models.Product, good).fetched_at = OLD
    mark_searched(db, onion)
    known = row(db, bad)
    store.pages["1"] = page
    assert outcome(refresh(client)) == result(done=1, failed=[bad])
    assert row(db, bad) == known
    assert row(db, good)["fetched_at"] > OLD
    assert searched_at(db, onion) == OLD


def test_when_no_page_can_be_read_the_run_stops(client, catalog, store, db):
    onion = catalog.ingredient()
    ids = {accepted(db, onion, str(n)) for n in range(1, 13)}
    store.otherwise = UNREADABLE
    [answer] = run(client)
    assert (answer["done"], answer["remaining"], answer["stopped"]) == (0, 2, "unreadable")
    assert len(answer["failed"]) == 10 and set(answer["failed"]) < ids


def test_a_page_not_found_is_an_answer_of_the_store(client, catalog, store, db):
    onion = catalog.ingredient()
    accepted(db, onion, "1")
    bad = accepted(db, onion, "2")
    store.pages = {"1": GONE, "2": UNREADABLE}
    assert outcome(refresh(client)) == result(done=1, removed=1, failed=[bad])


@pytest.mark.parametrize("reason", ["unreachable", "blocked"])
def test_a_store_that_is_down_stops_the_run_and_keeps_what_was_done(client, catalog, store, db, in_order, reason):
    onion = catalog.ingredient()
    ids = [accepted(db, onion, str(n), is_default=n == 2) for n in (1, 2, 3)]
    mark_searched(db, onion)
    before = [row(db, i) for i in ids]
    store.pages["2"] = StoreUnavailable(reason)
    assert outcome(refresh(client)) == result(done=1, remaining=2, stopped=reason)
    assert store.fetched == ["1", "2"]
    assert row(db, ids[0])["fetched_at"] > OLD
    assert [row(db, i) for i in ids[1:]] == before[1:]
    assert searched_at(db, onion) == OLD


@pytest.mark.parametrize("error", [UNREADABLE, StoreUnavailable("unreachable")])
def test_pages_that_always_fail_do_not_keep_later_runs_from_the_others(client, catalog, store, db, error):
    """Ten that fail would fill the first call of every run, and end it there."""
    onion = catalog.ingredient()
    for n in range(1, 13):
        accepted(db, onion, str(n))
    store.pages = {str(n): error for n in range(1, 11)}
    for _ in range(300):
        if run(client)[-1]["remaining"] == 0 or {"11", "12"} <= set(store.fetched):
            break
    good = db.scalars(select(models.Product).where(models.Product.store_id.in_(["11", "12"])))
    assert all(product.fetched_at > OLD for product in good)


# --- a site that says everything is gone


def marked(db):
    db.rollback()
    return set(db.scalars(select(models.Product.store_id).where(models.Product.removed_at.is_not(None))))


@pytest.mark.parametrize("last", [None, UNREADABLE, StoreUnavailable("blocked")])
def test_when_every_product_is_gone_the_site_has_changed(client, catalog, store, db, in_order, last):
    onion = catalog.ingredient()
    ids = [accepted(db, onion, str(n), is_default=n == 1) for n in range(1, 6 if last is None else 7)]
    mark_searched(db, onion)
    before = [row(db, i) for i in ids]
    store.otherwise = GONE
    if last is not None:
        store.pages["6"] = last
    failed = [ids[5]] if last is UNREADABLE else []
    assert outcome(refresh(client)) == result(failed=failed, remaining=len(ids) - len(failed), stopped="unreadable")
    assert [row(db, i) for i in ids] == before
    assert searched_at(db, onion) == OLD


def test_four_products_can_all_be_gone(client, catalog, store, db):
    onion = catalog.ingredient()
    for n in range(1, 5):
        accepted(db, onion, str(n), is_default=n == 1)
    store.otherwise = GONE
    assert outcome(refresh(client)) == result(done=4, removed=4, rematch=[onion])
    assert marked(db) == {"1", "2", "3", "4"}


def test_pages_that_cannot_be_read_beside_the_gone_ones_say_the_site_has_changed(client, catalog, store, db, in_order):
    onion = catalog.ingredient()
    ids = [accepted(db, onion, str(n), is_default=n == 1) for n in range(1, 11)]
    store.otherwise = UNREADABLE
    store.pages = {str(n): GONE for n in range(1, 5)}
    assert outcome(refresh(client)) == result(failed=ids[4:], remaining=4, stopped="unreadable")
    assert marked(db) == set()


@pytest.mark.parametrize("readable", ["1", "4", "10"])
def test_one_page_that_reads_shows_that_the_others_are_gone(client, catalog, store, db, in_order, readable):
    onion = catalog.ingredient()
    for n in range(1, 11):
        accepted(db, onion, str(n))
    store.otherwise, store.pages[readable] = GONE, {}
    assert outcome(refresh(client)) == result(done=10, removed=9)
    assert marked(db) == {str(n) for n in range(1, 11)} - {readable}


def test_a_product_gone_since_before_says_nothing_about_the_site(client, catalog, store, db):
    onion = catalog.ingredient()
    for n in range(1, 11):
        accepted(db, onion, str(n), removed_at=OLD if n > 4 else None)
    store.otherwise = GONE
    assert outcome(refresh(client)) == result(done=10, removed=4)


def test_a_call_that_crashes_marks_no_product_it_was_unsure_of(client, catalog, store, db, in_order, monkeypatch):
    onion = catalog.ingredient()
    ids = [accepted(db, onion, str(n)) for n in (1, 2, 3)]
    store.pages = {"1": GONE, "2": GONE}

    def crash(session, product, page):
        raise OperationalError("UPDATE", {}, Exception("the connection is lost"))

    monkeypatch.setattr(products, "apply_page", crash)
    with pytest.raises(OperationalError):
        client.post("/api/products/refresh", json={})
    monkeypatch.undo()
    assert [row(db, i)["fetched_at"] for i in ids] == [OLD] * 3
    assert marked(db) == set()


def test_a_product_read_while_its_removal_waits_is_not_marked(client, catalog, store, db, in_order):
    """The user accepts it once more, and the store has it after all."""
    onion = catalog.ingredient()
    first = accepted(db, onion, "1", is_default=True)
    accepted(db, onion, "2")
    store.pages = {"1": GONE}

    def read_again():
        if store.fetched[-1] == "2":
            store.on_fetch = lambda: None
            store.pages = {}
            assert client.post(f"/api/ingredients/{onion}/products", json={"product_id": first}).status_code == 200

    store.on_fetch = read_again
    assert outcome(refresh(client)) == result(done=2)
    assert marked(db) == set()


# --- the time a call may take


def test_no_page_is_started_after_the_time_a_call_may_take(client, catalog, store, db):
    onion, now = catalog.ingredient(), [1000.0]
    for n in range(1, 11):
        accepted(db, onion, str(n))

    def slow():
        now[0] += 50

    store.on_fetch = slow
    answer = product_refresh.refresh(db, store, clock=lambda: now[0])
    assert (answer.done, answer.remaining, answer.stopped) == (5, 5, None)  # the fifth began at 200 s
    answer = product_refresh.refresh(db, store, cutoff=answer.cutoff, clock=lambda: now[0])
    assert (answer.done, answer.remaining, answer.stopped) == (5, 0, None)


def test_the_wait_for_another_run_is_taken_from_the_time_a_call_may_take(client, catalog, store, db):
    onion, now = catalog.ingredient(), [1000.0]
    for n in range(1, 11):
        accepted(db, onion, str(n))

    def slow():
        now[0] += 48

    store.on_fetch = slow
    # Without the wait the fifth would begin, at 192 s.
    answer = product_refresh.refresh(db, store, clock=lambda: now[0], waited=50)
    assert (answer.done, answer.remaining, answer.stopped) == (4, 6, None)


def test_removals_are_stored_when_the_time_is_up(client, catalog, store, db):
    onion, now = catalog.ingredient(), [0.0]
    for n in range(1, 7):
        accepted(db, onion, str(n))
    store.otherwise = GONE

    def slow():
        now[0] += 80

    store.on_fetch = slow
    answer = product_refresh.refresh(db, store, clock=lambda: now[0])
    assert (answer.done, answer.removed, answer.remaining, answer.stopped) == (3, 3, 3, None)


# --- the calls of a run


def test_23_products_take_three_calls(client, catalog, store, db):
    onion = catalog.ingredient()
    for n in range(1, 24):
        accepted(db, onion, str(n))
    assert [(a["done"], a["remaining"]) for a in run(client)] == [(10, 13), (10, 3), (3, 0)]
    assert len(store.fetched) == len(set(store.fetched)) == 23


def test_a_forced_run_reads_all_once_and_ends(client, catalog, store, db):
    onion = catalog.ingredient()
    for n in range(1, 13):
        accepted(db, onion, str(n), fetched_at=models.now())
    assert outcome(refresh(client)) == result()
    answers = run(client, force=True)
    assert [(a["done"], a["remaining"]) for a in answers] == [(10, 2), (2, 0)]
    assert answers[0]["cutoff"] == answers[1]["cutoff"]
    assert len(set(store.fetched)) == 12


def test_a_failed_product_is_not_tried_again_in_its_run(client, catalog, store, db):
    onion = catalog.ingredient()
    ids = {str(n): accepted(db, onion, str(n)) for n in range(1, 13)}
    store.pages = {"3": UNREADABLE, "7": UNREADABLE}
    answers = run(client)
    assert sum(a["done"] for a in answers) == 10
    assert sorted(i for a in answers for i in a["failed"]) == sorted([ids["3"], ids["7"]])
    assert len(store.fetched) == 12


def test_skip_is_respected(client, catalog, store, db):
    onion = catalog.ingredient()
    first = accepted(db, onion, "1")
    accepted(db, onion, "2")
    assert outcome(refresh(client, skip=[first, 10**30])) == result(done=1)
    assert store.fetched == ["2"]


def test_a_cutoff_in_the_future_is_now(client, catalog, db):
    accepted(db, catalog.ingredient())
    answer = refresh(client, cutoff="2999-01-01T00:00:00Z")
    assert datetime.fromisoformat(answer["cutoff"]) <= datetime.now(UTC)
    assert outcome(answer) == result(done=1)


def test_a_cutoff_in_another_zone(client, catalog, store, db):
    accepted(db, catalog.ingredient(), fetched_at=datetime(2026, 1, 1, 10, 30))
    assert outcome(refresh(client, cutoff="2026-01-01T12:00:00+02:00")) == result()
    assert outcome(refresh(client, cutoff="2026-01-01T13:00:00+02:00")) == result(done=1)


@pytest.mark.parametrize("cutoff", ["2026-01-01T12:00:00", "0001-01-01T00:00:00+05:00", "soon"])
def test_a_cutoff_that_is_no_time_is_refused(client, cutoff):
    assert client.post("/api/products/refresh", json={"cutoff": cutoff}).status_code == 422


# --- what happens at the same time


def test_no_transaction_is_open_while_a_page_is_fetched(client, catalog, store, db):
    onion, open_connections = catalog.ingredient(), []
    for n in (1, 2, 3):
        accepted(db, onion, str(n))
    db.close()
    store.pages["2"] = GONE
    store.on_fetch = lambda: open_connections.append(client.app.state.engine.pool.checkedout())
    refresh(client)
    assert open_connections == [0, 0, 0]


def test_the_product_is_removed_from_its_ingredient_meanwhile(client, catalog, store, db):
    onion = catalog.ingredient()
    product = accepted(db, onion, is_default=True)
    mark_searched(db, onion)
    store.pages["1"] = GONE
    store.on_fetch = lambda: client.delete(f"/api/ingredients/{onion}/products/{product}")
    assert outcome(refresh(client)) == result(done=1, removed=1)
    assert searched_at(db, onion) == OLD


def test_the_ingredient_is_deleted_meanwhile(client, catalog, store, db):
    onion = catalog.ingredient()
    accepted(db, onion, is_default=True)
    store.pages["1"] = GONE
    store.on_fetch = lambda: client.delete(f"/api/ingredients/{onion}")
    assert outcome(refresh(client)) == result(done=1, removed=1)


def test_a_product_deleted_meanwhile_is_ignored(client, catalog, store, db):
    onion = catalog.ingredient()
    for n in ("1", "2"):
        accepted(db, onion, n)
    store.pages["2"] = GONE

    def delete():
        db.execute(text("DELETE FROM product_matches"))
        db.execute(text("DELETE FROM products"))
        db.commit()

    store.on_fetch = delete
    answer = refresh(client)
    assert (answer["remaining"], answer["stopped"], answer["rematch"]) == (0, None, [])


def test_a_product_accepted_meanwhile_is_part_of_the_run(client, catalog, store, db):
    onion, yellow = catalog.ingredient("Onion"), catalog.ingredient("Yellow onion")
    accepted(db, onion, is_default=True)
    store.pages["1"] = GONE

    def accept():
        store.on_fetch = lambda: None
        accepted(db, yellow, is_default=True)
        mark_searched(db, yellow)

    store.on_fetch = accept
    assert outcome(refresh(client)) == result(done=1, removed=1, rematch=[onion, yellow])
    assert searched_at(db, yellow) is None


def test_removing_the_default_and_a_refresh_lock_in_the_same_order(client, catalog, store, db, database_url):
    """The refresh waits for the ingredient before it locks the product, so
    whoever has the ingredient can still lock the product. And it asks again
    who has the default, as that changed while it waited."""
    if not database_url.startswith("postgresql"):
        pytest.skip("needs Postgres: SQLite has no row locks")
    onion = catalog.ingredient()
    product = accepted(db, onion, is_default=True)
    mark_searched(db, onion)
    store.pages["1"] = GONE
    answers = []
    ingredient = products.locked_ingredient(db, onion)
    ingredient.product_matches[0].is_default = False
    db.flush()
    thread = threading.Thread(target=lambda: answers.append(refresh(client)))
    thread.start()
    waiting = "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'"
    try:
        with client.app.state.engine.connect() as connection:
            for _ in range(100):
                if connection.scalar(text(waiting)):
                    break
                connection.rollback()
                time.sleep(0.05)
            else:
                pytest.fail("the refresh did not wait")
        assert db.get(models.Product, product, with_for_update={"nowait": True}) is not None
        db.commit()
    finally:
        db.rollback()
        thread.join()
    assert outcome(answers[0]) == result(done=1, removed=1)
    assert searched_at(db, onion) == OLD


# --- one run at a time


def test_a_second_run_is_refused_at_once(client, catalog, store, db):
    accepted(db, catalog.ingredient())
    seen = []
    store.on_fetch = lambda: seen.append(client.post("/api/products/refresh", json={}))
    start = time.monotonic()
    assert outcome(refresh(client)) == result(done=1)
    assert time.monotonic() - start < 5  # unlike Find products, it doesn't wait
    [second] = seen
    assert second.status_code == 409
    assert [(e["loc"], e["type"]) for e in second.json()["detail"]] == [(["store"], "already_running")]
    assert store.fetched == ["1"]
    refresh(client)  # the first has let go


def test_the_run_of_the_button_waits_for_a_short_one_without_a_connection(client, catalog, store, db, monkeypatch):
    accepted(db, catalog.ingredient())
    lock, waits, answers, waiting = threading.Lock(), [], [], threading.Event()
    app, really_refresh = client.app, product_refresh.refresh

    class Watched:
        def acquire(self, blocking=True, timeout=-1):
            if timeout > 0:
                answers.append((timeout, app.state.engine.pool.checkedout()))
                waiting.set()
            return lock.acquire(blocking, timeout)

        def release(self):
            lock.release()

    def spy(*args, waited, **kwargs):
        waits.append(waited)
        return really_refresh(*args, waited=waited, **kwargs)

    monkeypatch.setattr(app.state, "store_run", Watched())
    monkeypatch.setattr(product_refresh, "refresh", spy)
    db.rollback()
    lock.acquire()
    thread = threading.Thread(target=lambda: answers.append(refresh(client, force=True)["done"]))
    thread.start()
    try:
        assert waiting.wait(timeout=10)
        assert client.post("/api/products/refresh", json={}).status_code == 409  # the quiet one doesn't wait
    finally:
        lock.release()
        thread.join()
    assert answers == [(store_run.WAIT, 0), 1]
    assert 0 < waits[0] < 10


def test_a_run_that_crashes_lets_go_and_keeps_what_it_did(client, catalog, store, db, monkeypatch):
    onion = catalog.ingredient()
    ids = [accepted(db, onion, str(n)) for n in (1, 2)]
    apply_page, calls = products.apply_page, []

    def crash_on_the_second(session, product, page):
        calls.append(product.id)
        if len(calls) == 2:
            raise OperationalError("UPDATE", {}, Exception("the connection is lost"))
        apply_page(session, product, page)

    monkeypatch.setattr(products, "apply_page", crash_on_the_second)
    with pytest.raises(OperationalError):
        client.post("/api/products/refresh", json={})
    monkeypatch.undo()
    assert not client.app.state.store_run.locked()
    assert sorted(row(db, i)["fetched_at"] > OLD for i in ids) == [False, True]
    assert outcome(refresh(client)) == result(done=1)


def test_a_lost_database_connection_lets_go(client, catalog, store, db, database_url, monkeypatch):
    if not database_url.startswith("postgresql"):
        pytest.skip("needs Postgres: SQLite has no connection to lose")
    accepted(db, catalog.ingredient())
    apply_page = products.apply_page

    def cut(session, product, page):
        with client.app.state.engine.connect() as connection:
            pid = session.scalar(text("SELECT pg_backend_pid()"))
            connection.execute(text("SELECT pg_terminate_backend(:pid)"), {"pid": pid})
        apply_page(session, product, page)

    monkeypatch.setattr(products, "apply_page", cut)
    with pytest.raises(OperationalError):
        client.post("/api/products/refresh", json={})
    monkeypatch.undo()
    assert outcome(refresh(client)) == result(done=1)


def test_mathem_off_and_no_session(database_url, web_dist):
    with logged_in_client(database_url, web_dist, log_in=False) as client:
        assert client.post("/api/products/refresh", json={}).status_code == 401
    with logged_in_client(database_url, web_dist) as client:
        response = client.post("/api/products/refresh", json={})
        assert response.status_code == 503
        assert response.json()["detail"][0]["type"] == "store_not_configured"
