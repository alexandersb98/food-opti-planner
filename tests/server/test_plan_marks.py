"""What a plan keeps of store products: each item's product, and which of its
values were generic or missing. Nothing changes them afterwards."""

from decimal import Decimal

import pytest
from sqlalchemy import event, func, select
from sqlalchemy.orm import Session

import meal_planner
from server import models
from server.api import solve as solve_api

from .conftest import Catalog, fixed_portion_recipe, product_match, schedule
from .test_plan_results import saved_plan
from .test_recipe_totals import add_product, map_column
from .test_solve import solve


@pytest.fixture
def client(store_client):
    return store_client


@pytest.fixture
def catalog(client):
    return Catalog(client)


@pytest.fixture
def db(client):
    with Session(client.app.state.engine) as session:
        yield session


def attribute_ids(client) -> dict[str, int]:
    return {a["name"]: a["id"] for a in client.get("/api/attributes").json()}


@pytest.fixture
def soup(client, catalog, db):
    """Cost, filled by the price, and Protein, by its column. Soup at 1.5
    portions: 100 g onion with a product that has no protein, 30 g salt with a
    typed cost of 0.10 kr per 7 g and no protein, and 2 dl water with nothing.
    Answers the ingredients' ids by name."""
    cost, protein = attribute_ids(client)["Cost"], catalog.attribute("Protein", "g", 1)
    map_column(client, "protein", protein)
    onion = catalog.ingredient("Onion", values={protein: "1.2"})
    salt = catalog.ingredient("Salt", basis="7", values={cost: "0.10"})
    water = catalog.ingredient("Water", "dl", "1")
    add_product(db, onion, "1", price="4", pack=("200", "g"))
    fixed_portion_recipe(catalog, "Soup", {onion: "100", salt: "30", water: "2"}, "1.5")
    schedule(
        client, start_date="2026-10-26", days=1, meals=[{"name": "Lunch"}], skips=[], minimums=[], solve_time_limit=10
    )
    return {"Onion": onion, "Salt": salt, "Water": water}


def mark(attribute, origin, contribution=None) -> dict:
    return {"attribute": attribute, "origin": origin, "contribution": contribution}


SOUP_ITEMS = [
    {
        "ingredient": "Onion", "unit": "g", "amount": "150", "product": "TEST Product 1",
        "marks": [mark(1, "generic", "1.8")],
    },
    {
        "ingredient": "Salt", "unit": "g", "amount": "45", "product": None,
        # 45 x 0.10 / 7 = 0.642857142...
        "marks": [mark(0, "generic", "0.642857"), mark(1, "missing")],
    },
    {
        "ingredient": "Water", "unit": "dl", "amount": "3", "product": None,
        "marks": [mark(0, "missing"), mark(1, "missing")],
    },
]


def test_a_plan_names_products_and_marks_generic_and_missing_values(client, soup):
    plan = solve(client)["plan"]
    assert [(a["name"], a["is_price"]) for a in plan["attributes"]] == [("Cost", True), ("Protein", False)]
    [[meal]] = plan["meals"]
    assert meal["items"] == SOUP_ITEMS
    assert client.get(f"/api/plan-results/{plan['id']}").json() == plan


def test_a_saved_plan_is_the_same_whatever_happens_to_products(client, catalog, soup, db):
    plan_id = saved_plan(client)["id"]

    def answer() -> bytes:
        response = client.get(f"/api/plan-results/{plan_id}")
        assert response.status_code == 200, response.text
        return response.content

    before = answer()
    product = db.scalars(select(models.Product)).one()
    product.price, product.name = Decimal("99"), "TEST Renamed"
    db.commit()
    assert answer() == before

    # Another default.
    db.scalars(select(models.ProductMatch)).one().is_default = False
    db.flush()
    product_match(db, soup["Onion"], "2", is_default=True)
    assert answer() == before

    # A value typed where one was missing, and a renamed attribute with another unit.
    water = client.get(f"/api/ingredients/{soup['Water']}").json()
    ids = attribute_ids(client)
    fields = {key: water[key] for key in ("name", "unit", "basis", "tag_ids")}
    values = [{"attribute_id": ids["Cost"], "value": "1"}]
    assert client.put(f"/api/ingredients/{soup['Water']}", json={**fields, "values": values}).status_code == 200
    renamed = {"name": "Price", "unit": "kr", "decimals": 0}
    assert client.put(f"/api/attributes/{ids['Cost']}", json=renamed).status_code == 200
    assert answer() == before

    map_column(client, "price", None)
    map_column(client, "protein", None)
    assert answer() == before

    [recipe] = client.get("/api/recipes").json()
    assert client.delete(f"/api/recipes/{recipe['id']}").status_code == 204
    for ingredient_id in soup.values():
        assert client.delete(f"/api/ingredients/{ingredient_id}").status_code == 204
    for attribute_id in ids.values():
        assert client.delete(f"/api/attributes/{attribute_id}").status_code == 204
    assert answer() == before


def test_what_is_frozen_is_what_was_solved(client, soup, db, monkeypatch):
    """The catalog changes while the solve runs."""

    def changed_meanwhile(request, stop):
        product = db.scalars(select(models.Product)).one()
        product.price, product.name = Decimal("99"), "TEST Renamed"
        db.commit()
        map_column(client, "price", None)
        ids = attribute_ids(client)
        assert client.delete(f"/api/attributes/{ids['Protein']}").status_code == 204
        [recipe] = client.get("/api/recipes").json()
        assert client.delete(f"/api/recipes/{recipe['id']}").status_code == 204
        assert client.delete(f"/api/ingredients/{soup['Salt']}").status_code == 204
        return meal_planner.plan(request, stop)

    monkeypatch.setattr(solve_api, "solve_plan", changed_meanwhile)
    plan = solve(client)["plan"]
    assert [(a["name"], a["is_price"]) for a in plan["attributes"]] == [("Cost", True), ("Protein", False)]
    assert plan["meals"][0][0]["items"] == SOUP_ITEMS
    # A portion is 100 g x 4 kr / 200 g + 30 g x 0.10 kr / 7 g = 2.43 kr to the
    # planner, so 1.5 are 3.645 kr. The marks are exact, so they don't add up to
    # the planner's total to the last decimal.
    assert plan["totals"][0] == "3.65"


def test_an_ingredient_on_two_lines_is_one_item_with_one_mark(client, catalog):
    cost = attribute_ids(client)["Cost"]
    butter = catalog.ingredient("Butter", values={cost: "10"})
    fixed_portion_recipe(catalog, "Sauce", [(butter, "10"), (butter, "0.02", "kg")], "1")
    schedule(client, days=1, meals=[{"name": "Lunch"}], skips=[], minimums=[], solve_time_limit=10)
    [item] = solve(client)["plan"]["meals"][0][0]["items"]
    assert (item["amount"], item["marks"]) == ("30", [mark(0, "generic", "3")])


def test_contributions_too_small_or_very_large_are_stored(client, catalog):
    """Large ones that cancel out leave a total that fits its column."""
    cost = attribute_ids(client)["Cost"]
    amounts = {
        catalog.ingredient("Speck", values={cost: "0.000001"}): "1",
        catalog.ingredient("Much", basis="1", values={cost: "900000"}): "900000",
        catalog.ingredient("Less", basis="1", values={cost: "-900000"}): "900000",
    }
    fixed_portion_recipe(catalog, "Odd", amounts, "1")
    schedule(client, days=1, meals=[{"name": "Lunch"}], skips=[], minimums=[], solve_time_limit=10)
    plan = solve(client)["plan"]
    [[meal]] = plan["meals"]
    assert [item["marks"] for item in meal["items"]] == [
        [mark(0, "generic", "0")],
        [mark(0, "generic", "810000000000")],
        [mark(0, "generic", "-810000000000")],
    ]
    assert plan["totals"] == ["0"]


def count(db, model) -> int:
    return db.scalar(select(func.count()).select_from(model))


def test_deleting_or_replacing_a_plan_removes_its_marks(client, soup, db):
    kept = saved_plan(client)
    assert count(db, models.PlanResultMark) == 5
    for _ in range(2):
        unsaved = solve(client)["plan"]
        db.rollback()
        assert count(db, models.PlanResultMark) == 10
    assert client.delete(f"/api/plan-results/{unsaved['id']}").status_code == 204
    db.rollback()
    assert count(db, models.PlanResultMark) == 5
    assert client.get(f"/api/plan-results/{kept['id']}").json() == kept
    assert client.delete(f"/api/plan-results/{kept['id']}").status_code == 204
    db.rollback()
    assert count(db, models.PlanResultMark) == count(db, models.PlanResultMealItem) == 0


def test_the_marks_are_inserted_in_bulk(client, soup):
    statements = []
    event.listen(client.app.state.engine, "before_cursor_execute", lambda *args: statements.append(args[2]))
    schedule(client, days=7)
    statements.clear()
    assert solve(client)["plan"]["days"] == 7
    assert sum(statement.startswith("INSERT INTO plan_result_marks") for statement in statements) == 1
