"""Search and accept store products (/api/products, /api/ingredients/{id}/products)."""

import threading
import time
from dataclasses import replace
from decimal import Decimal

import pytest
from sqlalchemy import event, func, select, text
from sqlalchemy.orm import Session

from server import models, products
from server.api.ingredients import get_ingredient
from server.stores.base import StoreUnreadable
from server.stores.errors import ProductNotFound, StoreUnavailable
from server.stores.fake import FakeStore

from .conftest import Catalog, logged_in_client, product_match

ONION, RED_ONION, PEPPER, EGGS = "1", "2", "3", "4"


class ScriptedStore(FakeStore):
    """The fake store, with errors and changed pages on request."""

    def __init__(self):
        self.error = None  # raised by both calls
        self.changes = {}  # fields of a hit that its page gives otherwise
        self.page_changes = {}
        self.fetched = []
        self.on_fetch = lambda: None

    def search(self, phrase):
        self.on_fetch()
        if self.error:
            raise self.error
        return super().search(phrase)

    def product(self, url):
        self.fetched.append(url)
        self.on_fetch()
        if self.error:
            raise self.error
        page = super().product(url)
        return replace(page, hit=replace(page.hit, **self.changes), **self.page_changes)


@pytest.fixture
def store():
    return ScriptedStore()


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


def hit(product=ONION, /, **changes):
    """A hit of the fake store's as the search answers it, with `changes`."""
    found = FakeStore().product(f"https://store.invalid/products/{product}/").hit
    fields = {
        name: str(value) if isinstance(value, Decimal) else value
        for name, value in ((name, getattr(found, name)) for name in found.__dataclass_fields__)
    }
    return {**fields, **changes}


def typed_for(body):
    """A conversion goes with the ingredient's unit: g unless the test says."""
    if body.get("conversion") is not None:
        body.setdefault("ingredient_unit", "g")


def accept(client, ingredient, store_id=ONION, **body):
    if "product_id" not in body:
        body.setdefault("hit", hit(store_id))
    typed_for(body)
    return client.post(f"/api/ingredients/{ingredient}/products", json=body)


def accepted(client, ingredient, store_id=ONION, **body):
    """Accept, and answer the ingredient's products."""
    response = accept(client, ingredient, store_id, **body)
    assert response.status_code == 200, response.text
    assert response.json() == client.get(f"/api/ingredients/{ingredient}").json()
    return response.json()["products"]


def change(client, ingredient, product_id, **body):
    typed_for(body)
    return client.put(f"/api/ingredients/{ingredient}/products/{product_id}", json=body)


def remove(client, ingredient, product_id, **params):
    return client.delete(f"/api/ingredients/{ingredient}/products/{product_id}", params=params)


def error_of(response, code):
    assert response.status_code == code, response.text
    [error] = response.json()["detail"]
    return error["loc"], error["type"]


def values(db, store_id):
    rows = db.execute(
        select(models.SourceColumn.key, models.ProductValue.value)
        .join(models.ProductValue, models.ProductValue.column_id == models.SourceColumn.id)
        .join(models.Product, models.Product.id == models.ProductValue.product_id)
        .where(models.Product.store_id == store_id)
    )
    return {key: value for key, value in rows}


def count(db, model):
    db.expire_all()
    return db.scalar(select(func.count()).select_from(model))


ERRORS = [
    (StoreUnavailable("blocked"), "store_blocked"),
    (StoreUnavailable("unreachable"), "store_unreachable"),
    (StoreUnreadable("SECRET"), "store_unreadable"),
    (ProductNotFound("SECRET"), "store_unreadable"),
]


# --- search


def test_search_answers_hits_and_stores_nothing(client, db):
    response = client.get("/api/products/search", params={"q": " lök "})
    assert [h["name"] for h in response.json()] == ["Fabel Gul Lök", "Fabel Röd Lök"]
    assert response.json()[0] == hit(price="4", unit_price="20")
    assert client.get("/api/products/search", params={"q": "finns inte"}).json() == []
    assert count(db, models.Product) == 0


def test_search_answers_the_first_20_hits(client, store):
    found = FakeStore().search("lök")[0]
    store.search = lambda phrase: [replace(found, store_id=str(n)) for n in range(40)]
    response = client.get("/api/products/search", params={"q": "x"})
    assert [h["store_id"] for h in response.json()] == [str(n) for n in range(20)]


@pytest.mark.parametrize("phrase", ["", "  ", "x" * 101])
def test_a_search_phrase_has_a_length(client, phrase):
    assert client.get("/api/products/search", params={"q": phrase}).status_code == 422


@pytest.mark.parametrize("error, error_type", ERRORS)
def test_a_search_that_fails_says_why(client, store, error, error_type):
    store.error = error
    response = client.get("/api/products/search", params={"q": "lök"})
    assert error_of(response, 502) == (["store"], error_type)
    assert "SECRET" not in response.text


def test_with_mathem_off_products_stay_and_nothing_is_found(database_url, web_dist):
    with logged_in_client(database_url, web_dist) as client:
        assert client.app.state.store is None
        oats = Catalog(client).ingredient()
        assert error_of(client.get("/api/products/search", params={"q": "x"}), 503)[1] == "store_not_configured"
        assert error_of(accept(client, oats), 503)[1] == "store_not_configured"
        with Session(client.app.state.engine) as db:
            product = product_match(db, oats).product_id
        assert len(client.get(f"/api/ingredients/{oats}").json()["products"]) == 1
        assert change(client, oats, product, make_default=True).json()["products"][0]["is_default"]
        assert remove(client, oats, product).json()["products"] == []


def test_a_session_is_needed(database_url, web_dist):
    with logged_in_client(database_url, web_dist, log_in=False, store_fake=True) as client:
        assert client.get("/api/products/search", params={"q": "x"}).status_code == 401
        assert accept(client, 1).status_code == 401
        assert change(client, 1, 1, make_default=True).status_code == 401
        assert remove(client, 1, 1).status_code == 401


def test_one_lock_for_runs(client):
    lock = client.app.state.store_run
    assert lock.acquire(blocking=False)
    # Searching and accepting do not wait for a run.
    assert client.get("/api/products/search", params={"q": "lök"}).status_code == 200
    accepted(client, Catalog(client).ingredient())
    lock.release()


# --- accept


def test_accepting_a_hit_reads_its_page(client, catalog, store, db):
    store.changes = {"price": Decimal("5.50"), "availability": "sold_out"}
    onion = catalog.ingredient("Onion")
    [product] = accepted(client, onion)
    fetched_at = product.pop("fetched_at")
    assert fetched_at.endswith("Z")
    assert product == {
        **hit(price="5.5", unit_price="20", availability="sold_out"),
        "product_id": product["product_id"], "status": "accepted", "is_default": True, "conversion": None,
        "removed_at": None,
    }  # fmt: skip
    row = db.scalars(select(models.Product)).one()
    assert (row.store, row.category, row.nutrition_basis) == ("mathem", "Grönt > Rotfrukter", "g")
    assert values(db, ONION)["protein"] == Decimal("1.2")
    assert len(values(db, ONION)) == 8  # not the price
    assert client.get(f"/api/ingredients/{onion}").json()["values"] == []
    assert db.get(models.Ingredient, onion).products_searched_at is not None


@pytest.mark.parametrize("error", [error for error, _ in ERRORS])
def test_an_accept_stands_when_the_page_fails(client, catalog, store, db, error):
    store.error = error
    [product] = accepted(client, catalog.ingredient(), hit=hit(price="6.25"))
    assert (product["status"], product["is_default"], product["price"]) == ("accepted", True, "6.25")
    assert product["fetched_at"] is product["removed_at"] is None
    assert values(db, ONION) == {}


def test_an_unexpected_failure_to_read_the_page_is_logged_and_the_accept_stands(client, catalog, store, caplog):
    store.error = RuntimeError("a bug in the reader")
    [product] = accepted(client, catalog.ingredient())
    assert (product["status"], product["price"], product["fetched_at"]) == ("accepted", "4", None)
    assert "a bug in the reader" in caplog.text


def test_a_failed_page_leaves_a_product_that_was_read_as_it_is(client, catalog, store, db):
    [before] = accepted(client, catalog.ingredient("Onion"))
    known = values(db, ONION)
    store.error = StoreUnavailable("unreachable")
    old = hit(name="Old name", price="6.25", pack_amount="1", availability="sold_out")
    [after] = accepted(client, catalog.ingredient("Yellow onion"), hit=old)
    assert after == before
    db.expire_all()
    assert values(db, ONION) == known != {}


def test_a_product_that_was_never_read_takes_the_newest_hit(client, catalog, store):
    store.error = StoreUnavailable("unreachable")
    accepted(client, catalog.ingredient("Onion"))
    [product] = accepted(client, catalog.ingredient("Yellow onion"), hit=hit(price="6.25"))
    assert (product["price"], product["fetched_at"]) == ("6.25", None)


def test_accepting_a_suggestion(client, catalog, store, db):
    onion = catalog.ingredient()
    match = product_match(db, onion, ONION, status="suggested", rank=1, conversion=("st", "90"))
    [product] = accepted(client, onion, product_id=match.product_id, conversion={"unit": "clove", "factor": "80"})
    assert (product["status"], product["is_default"]) == ("accepted", True)
    assert product["conversion"] == {"unit": "clove", "factor": "80"}
    assert (product["name"], product["fetched_at"] is None) == ("Fabel Gul Lök", False)
    assert store.fetched == ["https://store.invalid/products/1/"]


@pytest.mark.parametrize("body", [{}, {"conversion": None}])
def test_a_suggested_conversion_that_is_not_sent_is_dropped(client, catalog, db, body):
    onion = catalog.ingredient()
    match = product_match(db, onion, status="suggested", conversion=("st", "90"))
    [product] = accepted(client, onion, product_id=match.product_id, **body)
    assert product["conversion"] is None


def test_a_first_product_need_not_become_the_default(client, catalog):
    onion = catalog.ingredient()
    [product] = accepted(client, onion, make_default=False)
    assert (product["status"], product["is_default"]) == ("accepted", False)
    # Accepting it again changes no default, unless asked to.
    assert not accepted(client, onion)[0]["is_default"]
    assert not accepted(client, onion, make_default=None)[0]["is_default"]
    assert accepted(client, onion, make_default=True)[0]["is_default"]
    assert accepted(client, onion, make_default=False)[0]["is_default"]


def test_accepting_a_product_means_that_one_is_needed(client, catalog, db):
    onion = catalog.ingredient()
    db.get(models.Ingredient, onion).no_product_needed = True
    db.commit()
    accepted(client, onion)
    db.expire_all()
    assert db.get(models.Ingredient, onion).no_product_needed is False


def test_only_the_first_accepted_becomes_the_default_unasked(client, catalog):
    onion = catalog.ingredient()
    accepted(client, onion, ONION)
    assert [(p["store_id"], p["is_default"]) for p in accepted(client, onion, RED_ONION)] == [("1", True), ("2", False)]
    products = accepted(client, onion, PEPPER, make_default=True)
    assert [(p["store_id"], p["is_default"]) for p in products] == [("3", True), ("1", False), ("2", False)]


def test_a_product_can_be_accepted_again(client, catalog):
    onion = catalog.ingredient()
    accepted(client, onion, ONION, conversion={"unit": "clove", "factor": "90"})
    accepted(client, onion, RED_ONION)
    [first, _] = accepted(client, onion, ONION)
    assert (first["is_default"], first["conversion"]) == (True, {"unit": "clove", "factor": "90"})
    [first, second] = accepted(client, onion, RED_ONION, make_default=True)
    assert (first["store_id"], first["is_default"], second["is_default"]) == ("2", True, False)
    [_, second] = accepted(client, onion, ONION, conversion=None)
    assert second["conversion"] is None


@pytest.mark.parametrize("by_hit", [True, False])
def test_a_rejected_product_can_be_accepted_after_all(client, catalog, db, by_hit):
    onion = catalog.ingredient()
    match = product_match(db, onion, ONION, status="rejected", rank=2)
    assert client.get(f"/api/ingredients/{onion}").json()["products"] == []
    [product] = accepted(client, onion, **({} if by_hit else {"product_id": match.product_id}))
    assert (product["status"], product["is_default"], product["product_id"]) == ("accepted", True, match.product_id)
    assert count(db, models.ProductMatch) == 1


def test_a_product_for_two_ingredients_is_one_row(client, catalog, db):
    accepted(client, catalog.ingredient("Onion"))
    accepted(client, catalog.ingredient("Yellow onion"))
    assert (count(db, models.Product), count(db, models.ProductMatch)) == (1, 2)


def test_an_earlier_search_keeps_its_date(client, catalog, db):
    onion = catalog.ingredient()
    row = db.get(models.Ingredient, onion)
    row.products_searched_at = date = models.now().replace(year=2020)
    db.commit()
    accepted(client, onion)
    db.expire_all()
    assert row.products_searched_at == date


def test_no_transaction_is_open_while_the_store_is_asked(client, catalog, store):
    onion, open_connections = catalog.ingredient(), []
    store.on_fetch = lambda: open_connections.append(client.app.state.engine.pool.checkedout())
    accepted(client, onion)
    client.get("/api/products/search", params={"q": "lök"})
    assert open_connections == [0, 0]


def test_an_ingredient_deleted_while_the_page_is_read(client, catalog, store, db):
    onion = catalog.ingredient()

    def delete():
        db.delete(db.get(models.Ingredient, onion))
        db.commit()

    store.on_fetch = delete
    assert accept(client, onion).status_code == 404
    assert count(db, models.ProductMatch) == 0


@pytest.mark.parametrize("same_ingredient", [True, False])
def test_two_accepts_at_once(client, catalog, db, monkeypatch, same_ingredient):
    first = catalog.ingredient("Onion")
    second = first if same_ingredient else catalog.ingredient("Yellow onion")
    # Both have found no product before either adds it, except where the
    # ingredient's lock makes the second wait.
    barrier, apply_hit = threading.Barrier(2), products._apply_hit

    def together(*args):
        try:
            barrier.wait(timeout=1)
        except threading.BrokenBarrierError:
            pass
        apply_hit(*args)

    monkeypatch.setattr(products, "_apply_hit", together)
    codes = []
    threads = [
        threading.Thread(target=lambda i=i: codes.append(accept(client, i, make_default=True).status_code))
        for i in (first, second)
    ]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert codes == [200, 200]
    assert count(db, models.Product) == 1
    assert count(db, models.ProductMatch) == (1 if same_ingredient else 2)
    assert len(values(db, ONION)) == 8


def test_many_different_products_at_once_leave_one_default(client, catalog, db):
    onion, codes = catalog.ingredient(), []
    threads = [
        threading.Thread(target=lambda i=i: codes.append(accept(client, onion, str(i), make_default=True).status_code))
        for i in (1, 2, 3, 4)
    ]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert codes == [200] * 4
    assert [p["is_default"] for p in client.get(f"/api/ingredients/{onion}").json()["products"]] == [True, False, False, False]


# --- what is refused


@pytest.mark.parametrize("url", [
    "https://evil.example/products/1/",
    "https://www.mathem.se/se/products/1-x/",
    "http://store.invalid/products/1/",
    "https://store.invalid@evil.example/products/1/",
    "https://store.invalid/other/",
])  # fmt: skip
def test_a_hit_on_another_host_is_refused(client, catalog, store, db, url):
    assert error_of(accept(client, catalog.ingredient(), hit=hit(url=url)), 422) == (
        ["body", "hit", "url"], "not_a_store_address",
    )  # fmt: skip
    assert (store.fetched, count(db, models.Product)) == ([], 0)


def test_a_hit_has_the_id_of_its_address(client, catalog, store):
    response = accept(client, catalog.ingredient(), hit=hit(store_id=RED_ONION))
    assert error_of(response, 422) == (["body", "hit", "store_id"], "another_product")
    assert store.fetched == []


@pytest.mark.parametrize("changes", [
    {"name": ""}, {"name": "  "}, {"name": "x" * 1001}, {"name": "a\x00b"}, {"brand": "x" * 1001}, {"brand": None},
    {"pack_text": "x" * 1001}, {"pack_text": "\x00"}, {"pack_amount": "0"}, {"pack_amount": "-1"},
    {"pack_amount": None}, {"pack_unit": None}, {"pack_unit": "x" * 21}, {"pack_unit": " "}, {"pack_unit": "\x00"},
    {"price": "0"}, {"price": "-1"}, {"price": "1000000000"}, {"price": "0.0000001"}, {"price": "NaN"}, {"price": None},
    {"unit_price": "0"}, {"unit_price": "1e12"}, {"unit_price": None}, {"unit_price_unit": None},
    {"unit_price_unit": "x" * 21}, {"unit_price_unit": "\x00"}, {"availability": "maybe"},
    {"store_id": ""}, {"store_id": "1" * 51}, {"url": "https://store.invalid/" + "x" * 2000},
])  # fmt: skip
def test_every_field_of_a_hit_is_checked(client, catalog, store, changes):
    response = accept(client, catalog.ingredient(), hit=hit(**changes))
    assert response.status_code == 422, response.text
    assert store.fetched == []


def test_the_longest_hit_fits(client, catalog, store):
    store.error = ProductNotFound()
    longest = hit(
        name="å" * 1000, brand="å" * 1000, pack_text="å" * 1000, pack_amount="999999999.999999", pack_unit="å" * 20,
        price="999999999.999999", unit_price="0.000001", unit_price_unit="å" * 20, availability="available_later",
    )  # fmt: skip
    [product] = accepted(client, catalog.ingredient(), hit=longest)
    assert {key: product[key] for key in longest} == longest


def test_every_hit_of_the_store_can_be_accepted(client, catalog):
    onion = catalog.ingredient()
    for found in client.get("/api/products/search", params={"q": "fabel"}).json():
        accepted(client, onion, hit=found)
    assert len(client.get(f"/api/ingredients/{onion}").json()["products"]) == 13


def test_exactly_one_product_is_given(client, catalog):
    onion = catalog.ingredient()
    for body in ({"hit": None}, {"hit": hit(), "product_id": 1}):
        assert error_of(accept(client, onion, **body), 422) == (["body"], "one_product")


def test_a_product_without_a_match_is_unknown(client, catalog, db):
    product = product_match(db, catalog.ingredient("Onion")).product_id
    for product_id in (product, 10**30):
        response = accept(client, catalog.ingredient(f"Other {product_id}"), product_id=product_id)
        assert error_of(response, 422) == (["body", "product_id"], "unknown_product")


def test_an_unknown_ingredient(client, db):
    assert accept(client, 99).status_code == 404
    assert change(client, 99, 1).status_code == remove(client, 99, 1).status_code == 404
    assert count(db, models.Product) == 0


@pytest.mark.parametrize("unit, error_type", [("kcal", "unit_not_for_ingredient"), ("gram", "unit_is_own_unit")])
def test_a_conversion_follows_the_rules_of_the_ingredients(client, catalog, db, unit, error_type):
    onion = catalog.ingredient()
    conversion = {"unit": unit, "factor": "2"}
    expected = (["body", "conversion", "unit"], error_type)
    assert error_of(accept(client, onion, conversion=conversion), 422) == expected
    assert count(db, models.Product) == 0
    [product] = accepted(client, onion)
    assert error_of(change(client, onion, product["product_id"], conversion=conversion), 422) == expected
    for bad_unit, factor in (("st", "0"), ("st", "-1"), ("st", "1000000000"), ("a\x00b", "1")):
        bad = {"unit": bad_unit, "factor": factor}
        assert change(client, onion, product["product_id"], conversion=bad).status_code == 422


# --- change


def test_a_conversion_may_repeat_the_ingredients(client, catalog):
    egg = catalog.ingredient("Egg")
    catalog.conversion(egg, "pinch", "58")
    [product] = accepted(client, egg, EGGS)
    answer = change(client, egg, product["product_id"], conversion={"unit": " Pinch ", "factor": "60"}).json()
    assert answer["products"][0]["conversion"] == {"unit": "Pinch", "factor": "60"}
    assert [(c["unit"], c["factor"]) for c in answer["conversions"]] == [("pinch", "58")]
    # A change that doesn't name the conversion keeps it; null clears it.
    kept = change(client, egg, product["product_id"], make_default=True).json()["products"][0]
    assert kept["conversion"] == {"unit": "Pinch", "factor": "60"}
    assert change(client, egg, product["product_id"], conversion=None).json()["products"][0]["conversion"] is None


def test_the_default_moves_both_ways(client, catalog):
    onion = catalog.ingredient()
    accepted(client, onion, ONION)
    first, second = (p["product_id"] for p in accepted(client, onion, RED_ONION))
    for product_id in (second, first):  # whichever row the database checks first
        products = change(client, onion, product_id, make_default=True).json()["products"]
        assert [(p["product_id"] == product_id, p["is_default"]) for p in products] == [(True, True), (False, False)]
    assert change(client, onion, first).json()["products"] == products


@pytest.mark.parametrize("status", ["suggested", "rejected"])
def test_only_an_accepted_product_can_be_changed_or_removed(client, catalog, db, status):
    onion = catalog.ingredient()
    product = product_match(db, onion, status=status).product_id
    assert change(client, onion, product, make_default=True).status_code == 404
    assert remove(client, onion, product).status_code == 404
    assert count(db, models.ProductMatch) == 1


def test_a_conversion_typed_for_another_unit_is_refused(client, catalog, db):
    """"1 clove = 80" typed for g is not stored for kg."""
    onion = catalog.ingredient("Onion", unit="kg")
    conversion = {"unit": "clove", "factor": "80"}
    refused = (["body", "ingredient_unit"], "unit_changed")
    assert error_of(accept(client, onion, conversion=conversion, ingredient_unit="g"), 409) == refused
    assert (count(db, models.Product), count(db, models.ProductMatch)) == (0, 0)

    [first] = accepted(client, onion)
    [_, second] = accepted(client, onion, RED_ONION)
    before = client.get(f"/api/ingredients/{onion}").json()
    body = {"conversion": conversion, "ingredient_unit": "g", "make_default": True}
    assert error_of(change(client, onion, second["product_id"], **body), 409) == refused
    assert client.get(f"/api/ingredients/{onion}").json() == before

    # The same unit in another spelling is no change, and clearing needs none.
    ok = {"unit": "clove", "factor": "0.08"}
    answer = change(client, onion, first["product_id"], conversion=ok, ingredient_unit=" KG ").json()
    assert answer["products"][0]["conversion"] == ok
    assert change(client, onion, first["product_id"], conversion=None).status_code == 200


def test_a_conversion_says_which_unit_it_was_typed_for(client, catalog):
    onion = catalog.ingredient("Onion")
    [product] = accepted(client, onion)
    body = {"conversion": {"unit": "clove", "factor": "80"}, "ingredient_unit": None}
    assert accept(client, onion, **body).status_code == 422
    assert change(client, onion, product["product_id"], **body).status_code == 422


def test_a_unit_change_waits_for_a_conversion_being_stored(client, catalog, db, database_url):
    """Else it would leave out the conversion, which would be 1000 times wrong."""
    if not database_url.startswith("postgresql"):
        pytest.skip("needs Postgres: SQLite has no row locks")
    egg = catalog.ingredient("Egg")
    match = product_match(db, egg, EGGS)
    saved = {k: v for k, v in client.get(f"/api/ingredients/{egg}").json().items() if k in ("name", "basis", "values", "tag_ids")}
    codes = []
    change_unit = threading.Thread(
        target=lambda: codes.append(client.put(f"/api/ingredients/{egg}", json={**saved, "unit": "kg"}).status_code)
    )
    ingredient = products.locked_ingredient(db, egg)
    products.set_conversion(ingredient, match, products.Conversion("clove", Decimal(58)))
    db.flush()
    change_unit.start()
    waiting = "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'"
    with client.app.state.engine.connect() as connection:
        for _ in range(100):
            if connection.scalar(text(waiting)):
                break
            connection.rollback()
            time.sleep(0.05)
        else:
            pytest.fail("the unit change did not wait")
    db.commit()
    change_unit.join()
    assert codes == [200]
    answer = client.get(f"/api/ingredients/{egg}").json()
    assert (answer["unit"], answer["products"][0]["conversion"]["factor"]) == ("kg", "0.058")


# --- remove


@pytest.fixture
def two(client, catalog):
    """An onion with two accepted products, the first of them the default."""
    onion = catalog.ingredient()
    accepted(client, onion, ONION)
    return onion, *(p["product_id"] for p in accepted(client, onion, RED_ONION))


def test_removing_the_only_product(client, catalog, db):
    onion = catalog.ingredient()
    [product] = accepted(client, onion)
    assert remove(client, onion, product["product_id"]).json()["products"] == []
    assert (count(db, models.Product), count(db, models.ProductMatch)) == (1, 0)


def test_removing_another_than_the_default_asks_nothing(client, two):
    onion, default, other = two
    [left] = remove(client, onion, other).json()["products"]
    assert (left["product_id"], left["is_default"]) == (default, True)


def test_removing_the_default_asks_who_takes_over(client, two):
    onion, default, other = two
    assert error_of(remove(client, onion, default), 422) == (["query", "new_default"], "new_default_required")
    for wrong in (default, 99):
        response = remove(client, onion, default, new_default=wrong)
        assert error_of(response, 422) == (["query", "new_default"], "unknown_product")
    [left] = remove(client, onion, default, new_default=other).json()["products"]
    assert (left["product_id"], left["is_default"]) == (other, True)


def test_removing_the_default_for_none(client, two):
    onion, default, other = two
    [left] = remove(client, onion, default, new_default="none").json()["products"]
    assert (left["product_id"], left["is_default"]) == (other, False)
    # Accepting it again leaves it so, while a new product becomes the default.
    assert not accepted(client, onion, RED_ONION)[0]["is_default"]
    assert [(p["store_id"], p["is_default"]) for p in accepted(client, onion, PEPPER)] == [("3", True), ("2", False)]


def test_a_suggestion_is_no_heir(client, catalog, db):
    onion = catalog.ingredient()
    [product] = accepted(client, onion)
    suggested = product_match(db, onion, RED_ONION, status="suggested").product_id
    assert remove(client, onion, product["product_id"], new_default=suggested).status_code == 422
    assert remove(client, onion, product["product_id"]).status_code == 200


# --- the ingredient's answer, and a page's


def test_accepted_come_first_then_suggestions_by_rank(client, catalog, db):
    onion = catalog.ingredient()
    product_match(db, onion, "11", status="suggested", rank=2)
    product_match(db, onion, "12", status="suggested", rank=1)
    product_match(db, onion, "13", status="rejected")
    product_match(db, onion, "14")
    product_match(db, onion, "15", is_default=True)
    [answer] = client.get("/api/ingredients").json()
    assert [p["store_id"] for p in answer["products"]] == ["15", "14", "12", "11"]


def test_the_list_does_not_query_more_for_more_products(client, catalog, db):
    def statements():
        seen, engine = [], client.app.state.engine
        listener = lambda *args: seen.append(1)  # noqa: E731
        event.listen(engine, "before_cursor_execute", listener)
        try:
            assert client.get("/api/ingredients").status_code == 200
        finally:
            event.remove(engine, "before_cursor_execute", listener)
        return len(seen)

    product_match(db, catalog.ingredient("One"), "1")
    few = statements()
    for n in range(2, 6):
        ingredient = catalog.ingredient(f"More {n}")
        product_match(db, ingredient, str(n))
        product_match(db, ingredient, str(n + 10), status="suggested")
    assert statements() == few


def test_a_page_replaces_all_it_had(client, catalog, store, db):
    onion = catalog.ingredient()
    accepted(client, onion)
    product = db.scalars(select(models.Product)).one()
    product.removed_at = models.now()
    db.commit()
    store.changes = {"pack_text": "Klass 1", "pack_amount": None, "pack_unit": None}
    store.page_changes = {"nutrition": {"protein": Decimal("2"), "unknown": Decimal("1")}, "nutrition_basis": "ml"}
    accepted(client, onion)
    db.expire_all()
    assert values(db, ONION) == {"protein": Decimal("2")}
    assert (product.pack_text, product.pack_amount, product.nutrition_basis) == ("Klass 1", None, "ml")
    assert product.removed_at is None


# --- the values in use (the value rule itself: test_values_in_use.py)


def cost_in_use(answer):
    """The Cost that counts in an ingredient's answer: its origin, and the kr per g."""
    [cost] = [v for v in answer["values_in_use"] if v["num"] is not None]
    return cost["origin"], Decimal(cost["num"]) / Decimal(cost["den"])


ONION_COST, RED_ONION_COST = ("product", Decimal("0.02")), ("product", Decimal("0.028"))


def test_every_product_route_answers_the_values_in_use_after_it(client, catalog):
    [cost] = [a["id"] for a in client.get("/api/attributes").json() if a["name"] == "Cost"]
    onion = catalog.ingredient(values={cost: "5"})

    def used(response):
        assert response.status_code == 200, response.text
        assert response.json() == client.get(f"/api/ingredients/{onion}").json()
        assert [response.json()] == client.get("/api/ingredients").json()
        return cost_in_use(response.json())

    assert used(accept(client, onion, ONION)) == ONION_COST
    assert used(accept(client, onion, RED_ONION)) == ONION_COST  # not the default
    first, second = (p["product_id"] for p in client.get(f"/api/ingredients/{onion}").json()["products"])
    assert used(change(client, onion, second, make_default=True)) == RED_ONION_COST
    assert used(accept(client, onion, ONION, make_default=True)) == ONION_COST
    assert used(remove(client, onion, first, new_default=second)) == RED_ONION_COST
    assert used(remove(client, onion, second)) == ("generic", Decimal("0.05"))


def test_a_conversion_of_the_match_counts_in_the_answer(client, catalog):
    egg = catalog.ingredient("Egg")
    answer = accept(client, egg, EGGS).json()
    [problem] = [v["problem"] for v in answer["values_in_use"] if v["problem"]]
    assert problem == {"from_unit": "st", "to_unit": "g"}
    product = answer["products"][0]["product_id"]
    answer = change(client, egg, product, conversion={"unit": "st", "factor": "50"}).json()
    assert cost_in_use(answer) == ("product", Decimal("0.08"))


def in_one_session(db, store, ingredient, *writes):
    """The ingredient's answer before any of the writes and after each, all in
    one session, so with everything of it loaded before each write."""
    answers = [get_ingredient(ingredient, db)]
    for write in writes:
        write()
        answers.append(get_ingredient(ingredient, db))
    return [a.model_dump(mode="json") for a in answers]


def test_a_default_loaded_before_an_accept_is_not_kept(client, catalog, store, db):
    onion = catalog.ingredient()
    pages = [FakeStore().product(f"https://store.invalid/products/{n}/").hit for n in (ONION, RED_ONION)]
    before, first, second = in_one_session(
        db, store, onion,
        lambda: products.accept(db, store, onion, pages[0]),
        lambda: products.accept(db, store, onion, pages[1], make_default=True),
    )
    assert before["values_in_use"] == []
    assert (cost_in_use(first), cost_in_use(second)) == (ONION_COST, RED_ONION_COST)


def test_a_default_loaded_before_a_switch_or_a_removal_is_not_kept(client, two, store, db):
    onion, default, other = two
    before, switched, removed, gone = in_one_session(
        db, store, onion,
        lambda: products.change_match(db, onion, other, conversion=products.KEEP, make_default=True),
        lambda: products.remove_match(db, onion, other, default),
        lambda: products.remove_match(db, onion, default, None),
    )
    assert [cost_in_use(a) for a in (before, switched, removed)] == [ONION_COST, RED_ONION_COST, ONION_COST]
    assert gone["values_in_use"] == []


def test_a_default_that_another_session_switched_is_not_kept(client, two, db):
    onion, _, other = two
    assert cost_in_use(get_ingredient(onion, db).model_dump(mode="json")) == ONION_COST
    db.commit()
    assert change(client, onion, other, make_default=True).status_code == 200
    assert cost_in_use(get_ingredient(onion, db).model_dump(mode="json")) == RED_ONION_COST


def test_a_products_route_does_not_query_more_for_more_products(client, catalog, db):
    onion = catalog.ingredient()
    default = accepted(client, onion)[0]["product_id"]
    other = accepted(client, onion, RED_ONION)[1]["product_id"]

    def statements():
        """Of reading the ingredient, changing a match, accepting and removing."""
        counts, engine, path = [], client.app.state.engine, f"/api/ingredients/{onion}"
        for request in (
            lambda: client.get(path),
            lambda: change(client, onion, default, conversion=None),
            lambda: accept(client, onion, RED_ONION),
            lambda: remove(client, onion, other),
        ):
            seen = []
            listener = lambda *args: seen.append(args[2])  # noqa: B023, E731
            event.listen(engine, "before_cursor_execute", listener)
            try:
                assert request().status_code == 200
            finally:
                event.remove(engine, "before_cursor_execute", listener)
            counts.append(len(seen))
        accepted(client, onion, RED_ONION)
        return counts

    few = statements()
    for n in range(5, 10):
        product_match(db, onion, str(n), status="accepted" if n % 2 else "suggested")
    assert statements() == few
