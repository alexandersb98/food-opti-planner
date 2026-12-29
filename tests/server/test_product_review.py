"""The Products page (/api/products/review) and its answers: none of these, no
product needed, and undoing one."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from decimal import Decimal

import pytest
from sqlalchemy import event, select
from sqlalchemy.orm import Session

from server import models

from .conftest import Catalog, logged_in_client, product_match


@pytest.fixture
def client(database_url, web_dist):
    with logged_in_client(database_url, web_dist, store_fake=True) as client:
        yield client


@pytest.fixture
def catalog(client):
    return Catalog(client)


@pytest.fixture
def db(client):
    with Session(client.app.state.engine) as session:
        yield session


def review(client):
    response = client.get("/api/products/review")
    assert response.status_code == 200, response.text
    return response.json()


def groups(client):
    """The names in each list by group, and the counts."""
    found = review(client)
    counts = found.pop("counts")
    for other in ("sold_out", "accepted"):
        found.pop(other)
    waiting = len(found["to_review"]) + len(found["to_replace"])
    assert client.get("/api/counts").json()["to_review"] == counts["to_review"] == waiting
    if not found["to_replace"]:
        found.pop("to_replace")
    return {**{name: [row["name"] for row in rows] for name, rows in found.items()}, **{f"n_{k}": n for k, n in counts.items()}}


def post(client, ingredient, action, **body):
    response = client.post(f"/api/ingredients/{ingredient}/products/{action}", json=body)
    assert response.status_code == 200, response.text
    return response.json()["products"]


def no_product(client, ingredient, needed_none):
    response = client.put(f"/api/ingredients/{ingredient}/no-product", json={"no_product_needed": needed_none})
    assert response.status_code == 200, response.text
    return response.json()


def searched(db, *ingredients):
    for ingredient in ingredients:
        db.get(models.Ingredient, ingredient).products_searched_at = models.now()
    db.commit()


def removed(db, match):
    match.product.removed_at = models.now()
    db.commit()


def matches(db, ingredient):
    db.expire_all()
    rows = db.scalars(select(models.ProductMatch).where(models.ProductMatch.ingredient_id == ingredient)).all()
    return {
        m.product.store_id: (m.status, m.is_default, m.conversion_unit and (m.conversion_unit, m.conversion_factor))
        for m in rows
    }


def test_every_ingredient_is_in_one_group(client, catalog, db):
    names = ["yellow onion", "Egg", "Saffron", "Milk", "Tap water", "Rice", "Butter", "Oil", "Salt"]
    onion, egg, saffron, milk, water, rice, butter, oil, _ = (catalog.ingredient(name) for name in names)
    searched(db, onion, egg, saffron, milk, water, rice, butter, oil)
    product_match(db, onion, "1", status="suggested", rank=1)
    product_match(db, egg, "2", status="suggested", rank=1)
    product_match(db, saffron, "3", status="rejected")
    product_match(db, milk, "4", is_default=True)
    product_match(db, milk, "5", status="suggested", rank=1)  # left over after the accept
    product_match(db, water, "6", status="suggested", rank=1)
    no_product(client, water, True)
    product_match(db, rice, "7")  # accepted, and none chosen as the default
    removed(db, product_match(db, butter, "8", is_default=True))
    product_match(db, butter, "9", status="suggested", rank=1)
    removed(db, product_match(db, oil, "10", is_default=True))
    assert groups(client) == {
        "to_review": ["Egg", "yellow onion"], "to_replace": ["Butter", "Oil"], "without_match": ["Saffron"],
        "no_product": ["Tap water"], "n_to_review": 4, "n_without_match": 1, "n_never_searched": 1, "n_done": 3,
    }  # fmt: skip


def test_nothing_to_review(client):
    assert groups(client) == {
        "to_review": [], "without_match": [], "no_product": [],
        "n_to_review": 0, "n_without_match": 0, "n_never_searched": 0, "n_done": 0,
    }  # fmt: skip


def test_defaults_that_are_removed_or_sold_out(client, catalog, db):
    names = ["Milk", "Butter", "Oil", "Rice", "Flour", "Sugar", "Tea", "Egg"]
    milk, butter, oil, rice, flour, sugar, tea, egg = (catalog.ingredient(name) for name in names)
    searched(db, oil)

    def sold_out(match):
        match.product.availability = "sold_out"
        db.commit()
        return match

    removed(db, product_match(db, milk, "1", is_default=True))
    removed(db, product_match(db, butter, "2", is_default=True))
    product_match(db, butter, "3", status="suggested", rank=1)  # a replacement: to review
    removed(db, product_match(db, oil, "4", is_default=True))  # searched for, and nothing found
    sold_out(product_match(db, rice, "5", is_default=True))
    sold_out(product_match(db, flour, "6"))  # not the default
    product_match(db, flour, "7", is_default=True)
    sold_out(product_match(db, sugar, "8", is_default=True))
    removed(db, product_match(db, tea, "9", is_default=True))
    for ingredient in (sugar, tea):
        no_product(client, ingredient, True)
    removed(db, sold_out(product_match(db, egg, "10", is_default=True)))  # sold out before it went
    found = review(client)
    assert [(row["name"], row["products_searched"]) for row in found["to_replace"]] == [
        ("Butter", False), ("Egg", False), ("Milk", False), ("Oil", True),
    ]  # fmt: skip
    assert {row["review_group"] for row in found["to_replace"]} == {"to_review"}
    assert (found["to_review"], found["without_match"]) == ([], [])
    assert [row["name"] for row in found["sold_out"]] == ["Rice"]
    assert [row["review_group"] for row in found["sold_out"]] == ["done"]
    assert found["counts"] == {"to_review": 4, "without_match": 0, "never_searched": 0, "done": 4}


def replaceable(client):
    """What is under No longer sold, and the number in the Contents."""
    return [row["name"] for row in review(client)["to_replace"]], client.get("/api/counts").json()["to_review"]


@pytest.mark.parametrize("was_searched", [True, False])
@pytest.mark.parametrize("way", ["another default", "removed", "no product needed"])
def test_a_removed_default_is_listed_until_it_is_dealt_with(client, catalog, db, was_searched, way):
    egg = catalog.ingredient("Egg")
    old = product_match(db, egg, "1", is_default=True)
    removed(db, old)
    if was_searched:
        searched(db, egg)
    assert replaceable(client) == (["Egg"], 1)
    # A replacement is no answer, and neither is turning it down, or accepting it beside the old one.
    new = product_match(db, egg, "2", status="suggested", rank=1).product_id
    assert replaceable(client) == (["Egg"], 1)
    post(client, egg, "reject", product_ids=[new])
    assert replaceable(client) == (["Egg"], 1)
    accept(client, egg, product_id=new, make_default=False)
    assert replaceable(client) == (["Egg"], 1)
    if way == "another default":
        response = client.put(f"/api/ingredients/{egg}/products/{new}", json={"make_default": True})
    elif way == "removed":
        response = client.delete(f"/api/ingredients/{egg}/products/{old.product_id}?new_default=none")
    else:
        response = client.put(f"/api/ingredients/{egg}/no-product", json={"no_product_needed": True})
    assert response.status_code == 200, response.text
    assert response.json()["review_group"] == "done"
    assert replaceable(client) == ([], 0)


def test_how_many_products_are_accepted_and_the_oldest_check(client, catalog, db):
    assert review(client)["accepted"] == {"products": 0, "never_read": 0, "oldest": None}
    onion, egg = catalog.ingredient("Onion"), catalog.ingredient("Egg")
    match = product_match(db, onion, "1", is_default=True)
    match.product.fetched_at = datetime(2026, 12, 14, 9, 30)
    db.add(models.ProductMatch(ingredient_id=egg, product_id=match.product_id, status="accepted"))  # the same product
    newer = product_match(db, egg, "2")
    newer.product.fetched_at = datetime(2026, 12, 20)
    suggested = product_match(db, egg, "3", status="suggested", rank=1)
    suggested.product.fetched_at = datetime(2026, 1, 1)
    product_match(db, egg, "4").product.fetched_at = None  # its page was never read
    db.commit()
    assert review(client)["accepted"] == {"products": 3, "never_read": 1, "oldest": "2026-12-14T09:30:00Z"}


def test_an_ingredient_has_its_products_as_its_own_answer_gives_them(client, catalog, db):
    egg = catalog.ingredient("Egg")
    catalog.conversion(egg, "dl", "60")
    product_match(db, egg, "2", status="suggested", rank=2)
    product_match(db, egg, "1", status="suggested", rank=1, conversion=("st", "58"))
    product_match(db, egg, "3", status="rejected")
    [row] = review(client)["to_review"]
    assert row["products"] == client.get(f"/api/ingredients/{egg}").json()["products"]
    assert [p["store_id"] for p in row.pop("products")] == ["1", "2"]
    assert [(c["unit"], c["factor"]) for c in row["conversions"]] == [("dl", "60")]


def test_as_many_queries_however_many_ingredients(client, catalog, db):
    seen = []
    event.listen(client.app.state.engine, "before_cursor_execute", lambda *args: seen.append(args[2]))

    def queries_with(n):
        for i in range(3):
            product_match(db, catalog.ingredient(f"Food {n} {i}"), f"{n}{i}", status="suggested", rank=1)
        no_product(client, catalog.ingredient(f"Water {n}"), True)
        seen.clear()
        review(client)
        return len(seen)

    first = queries_with(1)
    assert [queries_with(n) for n in (2, 3, 4)] == [first] * 3


def accept(client, ingredient, **body):
    response = client.post(f"/api/ingredients/{ingredient}/products", json=body)
    assert response.status_code == 200, response.text
    return response.json()


def undo_none(client, ingredient, *suggestions, unit="g"):
    return post(client, ingredient, "reopen", answer="none", suggestions=list(suggestions), ingredient_unit=unit)


def undo_accept(client, ingredient, product_id, *, was="suggested", unit="g", searched=True, **body):
    fields = {"product_id": product_id, "was": was, "ingredient_unit": unit, "searched": searched, **body}
    return post(client, ingredient, "reopen", answer="accept", **fields)


def ingredient(client, ingredient_id):
    return client.get(f"/api/ingredients/{ingredient_id}").json()


def test_an_ingredients_own_answer_says_which_group_it_is_in(client, catalog, db):
    ids = {name: catalog.ingredient(name) for name in ("to_review", "without_match", "never_searched", "done")}
    searched(db, ids["to_review"], ids["without_match"])
    product_match(db, ids["to_review"], "1", status="suggested", rank=1)
    rejected = product_match(db, ids["to_review"], "2", status="rejected").product_id
    no_product(client, ids["done"], True)
    listed = {row["name"]: row for row in client.get("/api/ingredients").json()}
    for name, id_ in ids.items():
        row = ingredient(client, id_)
        assert row == listed[name]
        assert (row["review_group"], row["products_searched"], row["no_product_needed"]) == (
            name, name in ("to_review", "without_match"), name == "done",
        )  # fmt: skip
    assert ingredient(client, ids["to_review"])["rejected_product_ids"] == [rejected]
    [row] = review(client)["to_review"]
    assert row.items() <= listed["to_review"].items()


def test_none_of_these_rejects_the_ones_that_were_shown_only(client, catalog, db):
    egg = catalog.ingredient("Egg")
    searched(db, egg)
    default = product_match(db, egg, "1", is_default=True, conversion=("st", "60")).product_id
    shown = product_match(db, egg, "2", status="suggested", rank=1, conversion=("st", "58")).product_id
    product_match(db, egg, "3", status="suggested", rank=2)  # after the page was loaded
    # One accepted meanwhile is not a suggestion any more.
    assert [p["store_id"] for p in post(client, egg, "reject", product_ids=[shown, default, 999])] == ["1", "3"]
    assert matches(db, egg) == {
        "1": ("accepted", True, ("st", Decimal(60))), "2": ("rejected", False, None), "3": ("suggested", False, None),
    }  # fmt: skip


def test_a_rejected_answer_is_undone_with_its_conversions(client, catalog, db):
    egg = catalog.ingredient("Egg")
    searched(db, egg)
    ids = [
        product_match(db, egg, "1", status="suggested", rank=1, conversion=("st", "58")).product_id,
        product_match(db, egg, "2", status="suggested", rank=2).product_id,
    ]
    product_match(db, egg, "3", status="rejected")
    before = ingredient(client, egg)["products"]
    post(client, egg, "reject", product_ids=ids)
    assert groups(client)["without_match"] == ["Egg"]
    back = [{"product_id": ids[0], "conversion": {"unit": "st", "factor": "58"}}, {"product_id": ids[1]}]
    assert undo_none(client, egg, *back) == before
    assert matches(db, egg)["3"][0] == "rejected"
    assert groups(client)["to_review"] == ["Egg"]


def test_undoing_none_of_these_leaves_a_product_accepted_since(client, catalog, db):
    onion = catalog.ingredient("Onion", unit="kg", basis="1")
    searched(db, onion)
    first = product_match(db, onion, "1", status="suggested", rank=1).product_id
    second = product_match(db, onion, "2", status="suggested", rank=2).product_id
    post(client, onion, "reject", product_ids=[first, second])
    accept(client, onion, product_id=first)
    # Its unit was g when the conversion was there.
    undo_none(
        client, onion, {"product_id": first}, {"product_id": second, "conversion": {"unit": "st", "factor": "58"}}
    )
    assert matches(db, onion) == {"1": ("accepted", True, None), "2": ("suggested", False, None)}


@pytest.mark.parametrize("make_default", [True, False])
def test_an_accept_is_undone_and_the_default_is_as_it_was(client, catalog, db, make_default):
    onion = catalog.ingredient("Onion")
    old = product_match(db, onion, "1", is_default=True).product_id
    new = product_match(db, onion, "2", status="suggested", rank=1).product_id
    accept(client, onion, product_id=new, make_default=make_default)
    undo_accept(client, onion, new, conversion={"unit": "st", "factor": "58"}, default_product_id=old)
    assert matches(db, onion) == {"1": ("accepted", True, None), "2": ("suggested", False, ("st", Decimal(58)))}


def test_undoing_an_accept_twice_or_too_late_changes_nothing(client, catalog, db):
    onion = catalog.ingredient("Onion")
    old = product_match(db, onion, "1").product_id  # was the default
    rejected = product_match(db, onion, "2", status="rejected").product_id
    product_match(db, onion, "3", is_default=True)
    before = matches(db, onion)
    undo_accept(client, onion, rejected, default_product_id=old)
    undo_accept(client, onion, 999, default_product_id=old)
    assert matches(db, onion) == before


def test_undoing_an_accept_leaves_a_default_chosen_since(client, catalog, db):
    onion = catalog.ingredient("Onion")
    old = product_match(db, onion, "1").product_id
    mine = product_match(db, onion, "2").product_id
    product_match(db, onion, "3", is_default=True)
    undo_accept(client, onion, mine, default_product_id=old)
    assert matches(db, onion) == {
        "1": ("accepted", False, None), "2": ("suggested", False, None), "3": ("accepted", True, None),
    }  # fmt: skip


def test_the_default_before_is_not_restored_when_it_is_not_accepted_any_more(client, catalog, db):
    onion = catalog.ingredient("Onion")
    old = product_match(db, onion, "1", status="rejected").product_id
    mine = product_match(db, onion, "2", is_default=True).product_id
    undo_accept(client, onion, mine, default_product_id=old)
    assert matches(db, onion) == {"1": ("rejected", False, None), "2": ("suggested", False, None)}


@pytest.mark.parametrize(("was", "left"), [("rejected", {"1": ("rejected", False, None)}), (None, {})])
def test_undoing_an_accept_of_a_hit_leaves_the_match_as_it_was(client, catalog, db, was, left):
    onion = catalog.ingredient("Onion")
    searched(db, onion)
    hit = product_match(db, onion, "1", is_default=True, conversion=("st", "58")).product_id
    undo_accept(client, onion, hit, was=was)
    assert matches(db, onion) == left


@pytest.mark.parametrize("was_searched", [True, False])
def test_undoing_an_accept_restores_whether_it_was_searched(client, catalog, db, was_searched):
    onion = catalog.ingredient("Onion")
    if was_searched:
        searched(db, onion)
    product = product_match(db, onion, "1", status="suggested", rank=1).product_id
    accept(client, onion, product_id=product)
    undo_accept(client, onion, product, searched=was_searched)
    assert ingredient(client, onion)["products_searched"] is was_searched


def test_answers_at_the_same_time_leave_the_ingredient_whole(client, catalog, db):
    egg = catalog.ingredient("Egg")
    searched(db, egg)
    ids = [
        product_match(db, egg, str(n), status="suggested", rank=n, conversion=("st", "58")).product_id for n in (1, 2, 3)
    ]
    conversion = {"unit": "st", "factor": "58"}
    calls = [
        ("/reject", {"product_ids": ids}),
        ("/reopen", {"answer": "none", "ingredient_unit": "g",
                     "suggestions": [{"product_id": id_, "conversion": conversion} for id_ in ids]}),
        ("/reopen", {"answer": "accept", "product_id": ids[0], "was": "suggested", "conversion": conversion,
                     "ingredient_unit": "g", "default_product_id": ids[1], "searched": True}),
        ("", {"product_id": ids[0], "make_default": True}),
        ("", {"product_id": ids[1], "make_default": True}),
    ]  # fmt: skip

    def repeat(call):
        path, body = call
        return [client.post(f"/api/ingredients/{egg}/products{path}", json=body).status_code for _ in range(10)]

    with ThreadPoolExecutor(len(calls)) as pool:
        assert {code for codes in pool.map(repeat, calls) for code in codes} == {200}
    stored = matches(db, egg)
    assert len(stored) == 3
    assert sum(is_default for _, is_default, _ in stored.values()) <= 1


def test_no_product_needed_is_set_and_cleared(client, catalog, db):
    water = catalog.ingredient("Tap water")
    searched(db, water)
    product_match(db, water, "1", status="suggested", rank=1, conversion=("st", "500"))
    before = no_product(client, water, True)["products"]
    assert (groups(client)["no_product"], groups(client)["n_done"]) == (["Tap water"], 1)
    assert no_product(client, water, False)["products"] == before
    assert groups(client)["to_review"] == ["Tap water"]


def test_an_unknown_ingredient(client):
    assert client.post("/api/ingredients/99/products/reject", json={"product_ids": []}).status_code == 404
    for body in ({"answer": "none", "suggestions": []}, {"answer": "accept", "product_id": 1, "was": None, "searched": True}):
        answer = client.post("/api/ingredients/99/products/reopen", json={"ingredient_unit": "g", **body})
        assert answer.status_code == 404
    assert client.put("/api/ingredients/99/no-product", json={"no_product_needed": True}).status_code == 404


def test_the_routes_need_a_session_but_not_the_store(database_url, web_dist):
    with logged_in_client(database_url, web_dist, log_in=False) as client:
        assert client.get("/api/products/review").status_code == 401
        assert client.post("/api/ingredients/1/products/reject").status_code == 401
        assert client.post("/api/ingredients/1/products/reopen", json={}).status_code == 401
        assert client.put("/api/ingredients/1/no-product", json={}).status_code == 401
    with logged_in_client(database_url, web_dist) as client:  # Mathem is off
        assert client.get("/api/products/review").status_code == 200
        assert client.put(f"/api/ingredients/{Catalog(client).ingredient()}/no-product", json={"no_product_needed": True}).status_code == 200
