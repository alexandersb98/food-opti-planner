"""Products in recipe totals, the ingredient API and plans, through the API.
The cases in `web/src/test-totals.json` are the editor's too."""

import json
import re
from decimal import Decimal
from pathlib import Path

import pytest
from sqlalchemy import event
from sqlalchemy.orm import Session

from server import models

from .conftest import Catalog, fixed_portion_recipe, product_match, recipe_body, schedule

SHARED = json.loads((Path(__file__).resolve().parents[2] / "web" / "src" / "test-totals.json").read_text("utf-8"))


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


def map_column(client, key: str, attribute_id: int | None) -> int:
    """Map Mathem's column to the attribute; answers the column's id."""
    [column] = [c for c in client.get("/api/data-sources/mathem").json()["columns"] if c["key"] == key]
    path = f"/api/data-sources/mathem/columns/{column['id']}"
    response = client.put(path, json={"attribute_id": attribute_id})
    assert response.status_code == 200, response.text
    return column["id"]


def number(value):
    return None if value is None else Decimal(value)


def add_product(db, ingredient_id, store_id, *, price="4", pack=("200", "g"), unit_price=(None, None), basis="g",
                nutrition=None, conversion=None, is_default=True, status="accepted"):
    """An accepted default match with a product; `nutrition` maps column ids to values."""
    match = product_match(db, ingredient_id, store_id, conversion=conversion, is_default=is_default, status=status)
    product = match.product
    product.price = Decimal(price)
    product.pack_amount, product.pack_unit = number(pack[0]), pack[1]
    product.unit_price, product.unit_price_unit = number(unit_price[0]), unit_price[1]
    product.nutrition_basis = basis
    product.values = [models.ProductValue(column_id=c, value=Decimal(v)) for c, v in (nutrition or {}).items()]
    db.commit()
    return match


def in_use(client, ingredient_id) -> dict:
    return {v["attribute_id"]: v for v in client.get(f"/api/ingredients/{ingredient_id}").json()["values_in_use"]}


def test_the_shared_cases(store_client, catalog, cost, db):
    """The server's side of the cases the editor's totals are tested on too:
    what it answers for the ingredients is what the editor is given there, and
    both end at the same totals."""
    attributes, columns, ingredients = {}, {}, {}
    for a in SHARED["attributes"]:
        made = cost if a["name"] == "Cost" else catalog.attribute(a["name"], a["unit"], a["decimals"])
        attributes[a["id"]] = made
        if a["column"]:
            columns[a["column"]] = map_column(store_client, a["column"], made)
    for row in SHARED["ingredients"]:
        values = {attributes[v["attribute_id"]]: v["value"] for v in row["values"]}
        made = catalog.ingredient(row["name"], row["unit"], row["basis"], values)
        ingredients[row["id"]] = made
        for c in row["conversions"]:
            catalog.conversion(made, c["unit"], c["factor"])
        if (p := row["product"]) is not None:
            add_product(
                db, made, str(row["id"]), price=p["price"], pack=(p["pack_amount"], p["pack_unit"]),
                unit_price=(p["unit_price"], p["unit_price_unit"]), basis=p["nutrition_basis"],
                nutrition={columns[key]: v for key, v in p["nutrition"].items()},
                conversion=p["conversion"] and (p["conversion"]["unit"], p["conversion"]["factor"]),
            )

    listed = {i["id"]: i for i in store_client.get("/api/ingredients").json()}
    for row in SHARED["ingredients"]:
        made = ingredients[row["id"]]
        expected = [{**v, "attribute_id": attributes[v["attribute_id"]]} for v in row["values_in_use"]]
        assert listed[made]["values_in_use"] == expected, row["name"]
        assert store_client.get(f"/api/ingredients/{made}").json() == listed[made]

    for case in SHARED["recipes"]:
        lines = [(ingredients[i["ingredient_id"]], i["amount"], i["unit"]) for i in case["lines"]]
        body = recipe_body(case["name"], lines, servings=case["servings"])
        answered = store_client.post("/api/recipes", json=body).json()
        expected = [
            {
                **total,
                "attribute_id": attributes[total["attribute_id"]],
                "generic_ingredient_ids": [ingredients[i] for i in total["generic_ingredient_ids"]],
                "missing_ingredient_ids": [ingredients[i] for i in total["missing_ingredient_ids"]],
            }
            for total in case["totals"]
        ]
        assert answered["totals"] == expected, case["name"]


def test_only_the_accepted_default_counts(store_client, catalog, cost, db):
    onion = catalog.ingredient("Onion", values={cost: "5"})
    add_product(db, onion, "1", status="suggested", is_default=False)
    add_product(db, onion, "2", status="accepted", is_default=False)
    add_product(db, onion, "3", status="rejected", is_default=False)
    assert in_use(store_client, onion)[cost]["origin"] == "generic"
    add_product(db, onion, "4", price="6")
    value = in_use(store_client, onion)[cost]
    assert (value["origin"], value["num"], value["den"], value["value"]) == ("product", "3", "100", "3")


def test_an_unmapped_column_stops_counting_and_a_new_unit_is_converted_to(store_client, catalog, db):
    protein = catalog.attribute("Protein", "g", 1)
    column = map_column(store_client, "protein", protein)
    onion = catalog.ingredient("Onion")
    add_product(db, onion, "1", nutrition={column: "1.2"})
    assert in_use(store_client, onion)[protein]["value"] == "1.2"
    fields = {"name": "Protein", "unit": "mg", "decimals": 0}
    assert store_client.put(f"/api/attributes/{protein}", json=fields).status_code == 200
    assert in_use(store_client, onion)[protein]["value"] == "1200"
    map_column(store_client, "protein", None)
    assert protein not in in_use(store_client, onion)


def test_the_attribute_mapped_to_the_price_is_the_price(store_client, catalog, cost):
    estimate = catalog.attribute("Estimate", "kr", 2)

    def prices():
        return [a["id"] for a in store_client.get("/api/attributes").json() if a["is_price"]]

    assert prices() == [cost]
    map_column(store_client, "price", estimate)
    assert prices() == [estimate]
    map_column(store_client, "price", None)
    assert prices() == []


def test_a_line_that_does_not_convert_is_in_neither_mark(store_client, catalog, cost, db):
    onion = catalog.ingredient("Onion", values={cost: "5"})
    recipe = catalog.recipe("Soup", {onion: "100"})
    db.execute(models.RecipeItem.__table__.update().values(unit="pinch"))
    db.commit()
    answered = store_client.get(f"/api/recipes/{recipe}").json()
    assert answered["unconvertible"]
    assert answered["totals"] == [
        {"attribute_id": cost, "value": "0", "generic": "0", "generic_ingredient_ids": [], "missing_ingredient_ids": []}
    ]


@pytest.mark.parametrize("path", ["/api/ingredients", "/api/recipes", "/api/attributes"])
def test_the_lists_take_as_many_queries_however_many_products(store_client, catalog, db, path):
    statements = []
    event.listen(
        store_client.app.state.engine, "before_cursor_execute", lambda *args: statements.append(args[2])
    )
    column = map_column(store_client, "protein", catalog.attribute("Protein", "g", 1))

    def queries_with(n: int) -> list[str]:
        food = catalog.ingredient(f"Food {n}")
        add_product(db, food, str(n), nutrition={column: "1"})
        for extra in range(1, n):  # beside the default
            add_product(db, food, f"{n}{extra}", nutrition={column: "2"}, is_default=False)
        catalog.recipe(f"Recipe {n}", {food: "1"})
        statements.clear()
        assert store_client.get(path).status_code == 200
        # Without the ids, of which there are more: a failure shows the extra query.
        return sorted(re.sub(r"IN \((?:[^()]|%\(\w+\)s)*\)", "IN ()", statement) for statement in statements)

    first = queries_with(1)
    for n in (2, 3, 4):
        assert queries_with(n) == first


def test_a_solve_picks_the_recipe_whose_product_is_cheaper(store_client, catalog, cost, db):
    a, b = catalog.ingredient("A"), catalog.ingredient("B")
    products = {a: add_product(db, a, "1", price="10").product, b: add_product(db, b, "2", price="20").product}
    for name, food in (("With A", a), ("With B", b)):
        fixed_portion_recipe(catalog, name, {food: "100"}, "1")
    goal = {"attribute_id": cost, "min": None, "max": "1", "applies_to": "day", "must": False, "importance": 3}
    schedule(
        store_client, start_date="2026-10-26", days=1, meals=[{"name": "Lunch"}], skips=[], minimums=[],
        solve_time_limit=10, goals=[{**goal, "zero_reference": None}],
    )

    def plan():
        return store_client.post("/api/plan/solve", json={"solve_id": "s"}).json()["plan"]

    made = plan()
    assert (made["meals"][0][0]["recipe"], made["totals"]) == ("With A", ["5"])
    products[a].price = Decimal("30")
    db.commit()
    made = plan()
    assert (made["meals"][0][0]["recipe"], made["totals"]) == ("With B", ["10"])


def test_a_conversion_added_to_the_ingredient_makes_the_price_usable(store_client, catalog, cost, db):
    egg = catalog.ingredient("Egg")
    add_product(db, egg, "1", price="41", pack=("10", "st"), unit_price=("4.1", "st"))
    assert in_use(store_client, egg)[cost]["problem"] == {"from_unit": "st", "to_unit": "g"}
    catalog.conversion(egg, "st", "58")
    assert in_use(store_client, egg)[cost] == {
        "attribute_id": cost, "origin": "product", "num": "41", "den": "580", "value": "7.068966", "problem": None,
    }
