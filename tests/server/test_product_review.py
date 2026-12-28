"""The Products page (/api/products/review) and its answers: none of these, no
product needed, and undoing one."""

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
    """The names in each list, and the counts."""
    found = review(client)
    counts = found.pop("counts")
    assert client.get("/api/counts").json()["to_review"] == counts["to_review"] == len(found["to_review"])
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
        "to_review": ["Butter", "Egg", "yellow onion"], "without_match": ["Oil", "Saffron"], "no_product": ["Tap water"],
        "n_to_review": 3, "n_without_match": 2, "n_never_searched": 1, "n_done": 3,
    }  # fmt: skip


def test_nothing_to_review(client):
    assert groups(client) == {
        "to_review": [], "without_match": [], "no_product": [],
        "n_to_review": 0, "n_without_match": 0, "n_never_searched": 0, "n_done": 0,
    }  # fmt: skip


def test_an_ingredient_has_its_products_as_its_own_answer_gives_them(client, catalog, db):
    egg = catalog.ingredient("Egg")
    catalog.conversion(egg, "dl", "60")
    product_match(db, egg, "2", status="suggested", rank=2)
    product_match(db, egg, "1", status="suggested", rank=1, conversion=("st", "58"))
    product_match(db, egg, "3", status="rejected")
    [row] = review(client)["to_review"]
    assert row["products"] == client.get(f"/api/ingredients/{egg}").json()["products"]
    assert [p["store_id"] for p in row.pop("products")] == ["1", "2"]
    assert row == {
        "id": egg, "name": "Egg", "unit": "g", "conversions": [{"unit": "dl", "factor": "60"}], "searched": False,
    }  # fmt: skip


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


def test_none_of_these_rejects_the_suggestions_with_their_conversions_and_keeps_the_accepted(client, catalog, db):
    egg = catalog.ingredient("Egg")
    searched(db, egg)
    product_match(db, egg, "1", is_default=True, conversion=("st", "60"))
    product_match(db, egg, "2", status="suggested", rank=1, conversion=("st", "58"))
    product_match(db, egg, "3", status="suggested", rank=2)
    assert [p["store_id"] for p in post(client, egg, "reject")] == ["1"]
    assert matches(db, egg) == {
        "1": ("accepted", True, ("st", Decimal(60))), "2": ("rejected", False, None), "3": ("rejected", False, None),
    }  # fmt: skip
    post(client, egg, "reject")  # nothing left to reject: no error


def test_a_rejected_answer_is_undone_with_its_conversions(client, catalog, db):
    egg = catalog.ingredient("Egg")
    searched(db, egg)
    ids = [
        product_match(db, egg, "1", status="suggested", rank=1, conversion=("st", "58")).product_id,
        product_match(db, egg, "2", status="suggested", rank=2).product_id,
    ]
    product_match(db, egg, "3", status="rejected")
    before = client.get(f"/api/ingredients/{egg}").json()["products"]
    post(client, egg, "reject")
    assert groups(client)["without_match"] == ["Egg"]
    suggestions = [{"product_id": ids[0], "conversion": {"unit": "st", "factor": "58"}}, {"product_id": ids[1]}]
    assert post(client, egg, "reopen", suggestions=suggestions, ingredient_unit="g") == before
    assert matches(db, egg)["3"][0] == "rejected"
    assert groups(client)["to_review"] == ["Egg"]


@pytest.mark.parametrize("make_default", [True, False])
def test_an_accept_is_undone_and_the_default_is_as_it_was(client, catalog, db, make_default):
    onion = catalog.ingredient("Onion")
    old = product_match(db, onion, "1", is_default=True).product_id
    new = product_match(db, onion, "2", status="suggested", rank=1).product_id
    before = client.get(f"/api/ingredients/{onion}").json()["products"]
    accept = client.post(f"/api/ingredients/{onion}/products", json={"product_id": new, "make_default": make_default})
    assert accept.status_code == 200, accept.text
    after = post(client, onion, "reopen", suggestions=[{"product_id": new}], ingredient_unit="g", default_product_id=old)
    assert [(p["product_id"], p["status"], p["is_default"]) for p in after] == [
        (p["product_id"], p["status"], p["is_default"]) for p in before
    ]


def test_undoing_leaves_what_someone_else_did(client, catalog, db):
    onion = catalog.ingredient("Onion", unit="kg", basis="1")
    gone = product_match(db, catalog.ingredient("Other"), "9").product_id
    rejected = product_match(db, onion, "1", status="rejected").product_id
    other = product_match(db, onion, "2", is_default=True).product_id
    third = product_match(db, onion, "3").product_id
    # Its unit was g when it was answered, and another default was chosen since.
    suggestions = [{"product_id": gone}, {"product_id": rejected, "conversion": {"unit": "st", "factor": "58"}}]
    post(client, onion, "reopen", suggestions=suggestions, ingredient_unit="g", default_product_id=third)
    assert matches(db, onion) == {
        "1": ("suggested", False, None), "2": ("accepted", True, None), "3": ("accepted", False, None),
    }  # fmt: skip
    # The default goes back to one that is no longer accepted: then there is none.
    post(client, onion, "reopen", suggestions=[{"product_id": other}], ingredient_unit="kg", default_product_id=rejected)
    assert not any(is_default for _, is_default, _ in matches(db, onion).values())


def test_no_product_needed_is_set_and_cleared(client, catalog, db):
    water = catalog.ingredient("Tap water")
    searched(db, water)
    product_match(db, water, "1", status="suggested", rank=1, conversion=("st", "500"))
    before = no_product(client, water, True)
    assert (groups(client)["no_product"], groups(client)["n_done"]) == (["Tap water"], 1)
    assert no_product(client, water, False) == before
    assert groups(client)["to_review"] == ["Tap water"]


def test_an_unknown_ingredient(client):
    assert client.post("/api/ingredients/99/products/reject").status_code == 404
    assert client.post("/api/ingredients/99/products/reopen", json={"suggestions": [], "ingredient_unit": "g"}).status_code == 404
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
