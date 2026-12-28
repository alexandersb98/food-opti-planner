"""GET /api/plan/unpriced: the ingredients without a price in the recipes a
plan could use, when a goal is on the price."""

import pytest
from sqlalchemy import event
from sqlalchemy.orm import Session

from server import models

from .conftest import Catalog, product_match, schedule


@pytest.fixture
def catalog(store_client):
    return Catalog(store_client)


@pytest.fixture
def db(store_client):
    with Session(store_client.app.state.engine) as session:
        yield session


@pytest.fixture
def cost(store_client):
    """The Cost attribute, which Mathem's price fills from the start."""
    return next(a["id"] for a in store_client.get("/api/attributes").json() if a["name"] == "Cost")


def plan_for(client, *attribute_ids, **changes):
    """Save a setup with a goal on each attribute."""
    fields = {"min": None, "max": "50", "applies_to": "day", "must": False, "importance": 3, "zero_reference": None}
    schedule(client, goals=[{"attribute_id": a, **fields} for a in attribute_ids], **changes)


def unpriced(client):
    response = client.get("/api/plan/unpriced")
    assert response.status_code == 200, response.text
    return response.json()


def names(client) -> list[str]:
    return [i["name"] for i in unpriced(client)["ingredients"]]


def test_without_a_goal_on_the_price_there_is_no_answer(store_client, catalog, cost):
    catalog.recipe("Soup", {catalog.ingredient("Onion"): "100"})
    assert unpriced(store_client) is None
    plan_for(store_client, catalog.attribute())
    assert unpriced(store_client) is None


def test_the_unpriced_ingredients_are_named_once_each_by_name(store_client, catalog, cost):
    energy = catalog.attribute()
    onion, apple = catalog.ingredient("onion", values={energy: "40"}), catalog.ingredient("Apple")
    leek = catalog.ingredient("Leek", values={cost: "5"})
    catalog.ingredient("In no recipe")
    catalog.recipe("Soup", {onion: "100", leek: "1"})
    catalog.recipe("Pie", {onion: "50", apple: "100"})
    plan_for(store_client, energy, cost, cost)
    assert unpriced(store_client) == {
        "attribute": "Cost", "ingredients": [{"id": apple, "name": "Apple"}, {"id": onion, "name": "onion"}],
    }


def test_a_typed_cost_a_typed_0_and_a_products_price_all_count(store_client, catalog, cost, db):
    typed, water = catalog.ingredient("Typed", values={cost: "5"}), catalog.ingredient("Water", values={cost: "0"})
    bought = catalog.ingredient("Bought")
    match = product_match(db, bought, is_default=True)
    match.product.pack_amount, match.product.pack_unit = 200, "g"
    db.commit()
    catalog.recipe("Soup", {typed: "1", water: "1", bought: "1"})
    plan_for(store_client, cost)
    assert unpriced(store_client) == {"attribute": "Cost", "ingredients": []}


def test_a_product_whose_price_does_not_convert_leaves_the_ingredient_unpriced(store_client, catalog, cost, db):
    eggs = catalog.ingredient("Eggs")
    match = product_match(db, eggs, is_default=True)
    match.product.pack_amount, match.product.pack_unit = 12, "st"
    db.commit()
    catalog.recipe("Omelette", {eggs: "100"})
    plan_for(store_client, cost)
    assert names(store_client) == ["Eggs"]


def test_only_recipes_the_plan_could_use_count(store_client, catalog, cost, db):
    """The planner's rule: the filters with derived and equivalent tags, and
    no recipe with a line that doesn't convert."""
    meat, vegan, plants = catalog.tag("meat", "any"), catalog.tag("vegan"), catalog.tag("plants")
    catalog.group(vegan, plants)
    catalog.recipe("Stew", {catalog.ingredient("Beef", tag_ids=[meat]): "100"})
    catalog.recipe("Salad", {catalog.ingredient("Lettuce", tag_ids=[plants]): "100"})
    odd = catalog.recipe("Odd", {catalog.ingredient("Saffron", tag_ids=[vegan]): "1"})
    plan_for(store_client, cost)
    assert names(store_client) == ["Beef", "Lettuce", "Saffron"]
    plan_for(store_client, cost, tag_filters=[{"tag_id": meat, "mode": "never"}])
    assert names(store_client) == ["Lettuce", "Saffron"]
    line = db.query(models.RecipeItem).join(models.RecipeSection).filter(models.RecipeSection.recipe_id == odd).one()
    line.unit = "pinch"
    db.commit()
    plan_for(store_client, cost, tag_filters=[{"tag_id": vegan, "mode": "only"}])
    assert names(store_client) == ["Lettuce"]


def test_without_a_price_column_there_is_no_answer(store_client, catalog, cost):
    catalog.recipe("Soup", {catalog.ingredient("Onion"): "100"})
    plan_for(store_client, cost)
    columns = store_client.get("/api/data-sources/mathem").json()["columns"]
    [price] = [c["id"] for c in columns if c["key"] == "price"]
    store_client.put(f"/api/data-sources/mathem/columns/{price}", json={"attribute_id": None})
    assert unpriced(store_client) is None


def test_the_number_of_queries_does_not_grow(store_client, catalog, cost, db):
    plan_for(store_client, cost)
    statements = []
    event.listen(store_client.app.state.engine, "before_cursor_execute", lambda *args: statements.append(args[2]))

    def queries_with(n: int) -> int:
        bought = catalog.ingredient(f"Bought {n}")
        product_match(db, bought, str(n), is_default=True)
        extra = catalog.tag(f"tag {n}")
        catalog.recipe(f"Recipe {n}", {bought: "1", catalog.ingredient(f"Plain {n}", tag_ids=[extra]): "1"}, [extra])
        statements.clear()
        assert len(names(store_client)) == 2 * n  # no pack size: no price
        return len(statements)

    first = queries_with(1)
    assert [queries_with(n) for n in (2, 3, 4)] == [first] * 3


def test_it_needs_a_session(anonymous_client):
    assert anonymous_client.get("/api/plan/unpriced").status_code == 401
