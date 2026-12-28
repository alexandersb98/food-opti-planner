"""Changing a unit converts what is stored in it: the preview endpoints and
what `PUT` does (units spec, "Changing a unit")."""

from decimal import Decimal

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from server import models

from .conftest import product_match, recipe_body, schedule
from .test_plan import goal
from .test_solve import solve

D = Decimal


def attribute_body(**changes) -> dict:
    return {"name": "Iron", "unit": "mg", "decimals": 4, **changes}


def put_attribute(client, attribute_id, **changes):
    return client.put(f"/api/attributes/{attribute_id}", json=attribute_body(**changes))


def preview_attribute(client, attribute_id, unit, **body) -> dict:
    response = client.post(f"/api/attributes/{attribute_id}/unit-change", json={"unit": unit, **body})
    assert response.status_code == 200, response.text
    return response.json()


def ingredient_body(**changes) -> dict:
    return {"name": "Oats", "unit": "g", "basis": "100", "values": [], "tag_ids": [], **changes}


def preview_ingredient(client, ingredient_id, unit, **body) -> dict:
    response = client.post(f"/api/ingredients/{ingredient_id}/unit-change", json={"unit": unit, **body})
    assert response.status_code == 200, response.text
    return response.json()


def iron_world(client, catalog):
    """Iron in mg (4 decimals) valued 12 for Oats and 0.5 for Seeds; Zinc
    beside it; goals: Iron min 0.5 max 2, Iron with a zero reference, Zinc."""
    iron = catalog.attribute("Iron", "mg", 4)
    zinc = catalog.attribute("Zinc", "mg", 2)
    oats = catalog.ingredient("Oats", "g", "100", values={iron: "12", zinc: "7"})
    seeds = catalog.ingredient("Seeds", "g", "100", values={iron: "0.5"})
    schedule(client, goals=[
        goal(iron, min="0.5", max="2"),
        goal(iron, min="0", applies_to="plan_total", zero_reference="1.5"),
        goal(zinc, min="3"),
    ])
    return iron, zinc, oats, seeds


def iron_numbers(client, iron, zinc):
    ingredients = {i["name"]: {v["attribute_id"]: v["value"] for v in i["values"]}
                   for i in client.get("/api/ingredients").json()}
    goals = [(g["min"], g["max"], g["zero_reference"]) for g in client.get("/api/plan").json()["goals"]]
    return ingredients, goals


def test_the_attribute_unit_converts_values_and_goals(client, catalog):
    iron, zinc, oats, seeds = iron_world(client, catalog)
    response = put_attribute(client, iron, unit="µg", decimals=2)
    assert response.status_code == 200, response.text
    assert response.json()["unit"] == "µg" and response.json()["decimals"] == 2
    ingredients, goals = iron_numbers(client, iron, zinc)
    assert ingredients == {"Oats": {iron: "12000", zinc: "7"}, "Seeds": {iron: "500"}}
    assert goals == [("500", "2000", None), ("0", None, "1500"), ("3", None, None)]


def test_the_preview_says_what_put_does(client, catalog):
    iron, zinc, *_ = iron_world(client, catalog)
    before = iron_numbers(client, iron, zinc)
    assert preview_attribute(client, iron, "µg") == {
        "kind": "convert", "factor": "1000", "counts": {"ingredient_values": 2, "source_values": 0, "goals": 2},
        "rounded": 0, "refusal": None,
    }
    assert iron_numbers(client, iron, zinc) == before
    assert client.get("/api/attributes").json()[0]["unit"] == "mg"


@pytest.mark.parametrize(("to", "decimals"), [("g", 4), ("g", 6), ("kg", 6), ("oz", 6), ("dl", 4), ("mg", 4), ("µg", 4)])
def test_preview_and_put_agree(client, catalog, to, decimals):
    iron, zinc, *_ = iron_world(client, catalog)
    before = iron_numbers(client, iron, zinc)
    preview = preview_attribute(client, iron, to, decimals=decimals)
    response = put_attribute(client, iron, unit=to, decimals=decimals)
    if preview["refusal"]:
        assert response.status_code == 422
        [error] = response.json()["detail"]
        assert (error["loc"], error["type"], error["msg"]) == (
            ["body", "unit"], preview["refusal"]["type"], preview["refusal"]["msg"])
        assert iron_numbers(client, iron, zinc) == before
        assert client.get("/api/attributes").json()[0]["unit"] == "mg"
    else:
        assert response.status_code == 200
        if preview["kind"] != "convert":
            assert iron_numbers(client, iron, zinc) == before


def test_the_ingredient_unit_converts_basis_and_recipe_amounts(client, catalog):
    iron = catalog.attribute("Iron", "mg", 4)
    oats = catalog.ingredient("Oats", "g", "100", values={iron: "12"})
    catalog.recipe("Porridge", {oats: "60"})
    catalog.recipe("Muesli", {oats: "150"})
    totals = [r["totals"] for r in client.get("/api/recipes").json()]
    assert preview_ingredient(client, oats, "kg") == {
        "kind": "convert", "factor": "0.001", "counts": {"basis": 1, "recipe_amounts": 2, "conversions": 0, "match_conversions": 0},
        "rounded": 0, "refusal": None,
    }
    body = ingredient_body(unit="kg", values=[{"attribute_id": iron, "value": "12"}])
    assert client.put(f"/api/ingredients/{oats}", json=body).status_code == 200
    stored = client.get(f"/api/ingredients/{oats}").json()
    assert (stored["unit"], stored["basis"], stored["values"]) == ("kg", "0.1", [{"attribute_id": iron, "value": "12"}])
    recipes = client.get("/api/recipes").json()
    assert [[i["amount"] for i in r["sections"][0]["items"]] for r in recipes] == [["0.06"], ["0.15"]]
    assert [r["totals"] for r in recipes] == totals


def test_a_basis_edited_in_the_same_save_converts_too(client, catalog):
    oats = catalog.ingredient("Oats", "g", "100")
    assert preview_ingredient(client, oats, "kg", basis="50")["counts"] == {"basis": 1, "recipe_amounts": 0, "conversions": 0, "match_conversions": 0}
    assert client.put(f"/api/ingredients/{oats}", json=ingredient_body(unit="kg", basis="50")).status_code == 200
    assert client.get(f"/api/ingredients/{oats}").json()["basis"] == "0.05"


def test_saved_results_keep_their_numbers_and_the_plan_setup_converts(client, catalog):
    iron, zinc, *_ = iron_world(client, catalog)
    schedule(client, days=1, meals=[{"name": "Lunch"}], skips=[], minimums=[])
    catalog.recipe("Porridge", {catalog.ingredient("Flakes", "g", "100", values={iron: "1"}): "100"})
    plan_id = solve(client)["plan"]["id"]
    assert client.post(f"/api/plan-results/{plan_id}/save").status_code == 200
    saved = client.get(f"/api/plan-results/{plan_id}").json()
    assert put_attribute(client, iron, unit="µg", decimals=4).status_code == 200
    assert client.get(f"/api/plan-results/{plan_id}").json() == saved
    goals = client.get("/api/plan").json()["goals"]
    assert [(g["attribute_id"], g["min"]) for g in goals] == [(iron, "500"), (iron, "0"), (zinc, "3")]


@pytest.mark.parametrize(
    ("to", "kind"),
    [("dl", "no_convert"), ("IU", "no_convert"), ("mg.", "same"), ("MG", "no_convert"), ("kcal", "no_convert")],
)
def test_another_category_or_free_text_converts_nothing(client, catalog, to, kind):
    iron, zinc, *_ = iron_world(client, catalog)
    before = iron_numbers(client, iron, zinc)
    assert preview_attribute(client, iron, to) == {
        "kind": kind, "factor": None, "counts": {"ingredient_values": 2, "source_values": 0, "goals": 2},
        "rounded": 0, "refusal": None,
    }
    assert put_attribute(client, iron, unit=to).status_code == 200
    assert client.get("/api/attributes").json()[0]["unit"] == to
    assert iron_numbers(client, iron, zinc) == before


@pytest.mark.parametrize(("start", "to", "kind"), [("IU", "mg", "no_convert"), ("IU", "IE", "no_convert"), ("st", "pcs", "same"), ("g", "gram", "same")])
def test_from_free_text_and_spellings(client, catalog, start, to, kind):
    iron, zinc, *_ = iron_world(client, catalog)
    assert put_attribute(client, iron, unit=start).status_code == 200
    before = iron_numbers(client, iron, zinc)
    assert preview_attribute(client, iron, to)["kind"] == kind
    assert put_attribute(client, iron, unit=to).status_code == 200
    assert iron_numbers(client, iron, zinc) == before


def test_digits_lost_from_ingredient_numbers_are_rounded_and_counted(client, catalog):
    oats = catalog.ingredient("Oats", "g", "100")
    catalog.recipe("Porridge", {oats: "1.234567"})
    assert preview_ingredient(client, oats, "kg")["rounded"] == 1
    assert client.put(f"/api/ingredients/{oats}", json=ingredient_body(unit="kg")).status_code == 200
    assert client.get("/api/recipes").json()[0]["sections"][0]["items"][0]["amount"] == "0.001235"
    iron = catalog.attribute("Iron", "mg", 0)
    other = catalog.ingredient("Seeds", "g", "100", values={iron: "0.000123"})
    assert preview_attribute(client, iron, "g")["rounded"] == 1
    assert put_attribute(client, iron, unit="g", decimals=0).status_code == 200
    assert client.get(f"/api/ingredients/{other}").json()["values"][0]["value"] == "0"
    assert preview_attribute(client, iron, "mg")["rounded"] == 0


def test_a_goal_bound_needing_more_decimals_is_refused_until_they_are_raised(client, catalog):
    iron, zinc, *_ = iron_world(client, catalog)
    preview = preview_attribute(client, iron, "g", decimals=3)
    assert preview["refusal"] == {
        "type": "conversion_needs_decimals", "msg": preview["refusal"]["msg"], "kind": "goal",
        "name": "Iron per day", "field": "min", "number": "0.5", "converted": "0.0005", "decimals_needed": 4,
        "source": None, "unit": None, "conversions": None, "lines": None, "match_conversions": None, "product": None,
    }
    response = put_attribute(client, iron, unit="g", decimals=3)
    assert response.status_code == 422
    assert response.json()["detail"][0]["type"] == "conversion_needs_decimals"
    assert response.json()["detail"][0]["loc"] == ["body", "unit"]
    assert client.get("/api/attributes").json()[0]["unit"] == "mg"
    assert preview_attribute(client, iron, "g", decimals=4)["refusal"] is None
    assert put_attribute(client, iron, unit="g", decimals=4).status_code == 200


def test_the_preview_uses_the_stored_decimals_when_none_are_sent(client, catalog):
    iron = catalog.attribute("Iron", "mg", 3)
    schedule(client, goals=[goal(iron, min="0.5")])
    assert preview_attribute(client, iron, "g")["refusal"]["decimals_needed"] == 4


def test_a_zero_reference_is_refused_like_a_bound(client, catalog):
    iron = catalog.attribute("Iron", "mg", 3)
    schedule(client, goals=[goal(iron, min="0", zero_reference="0.5")])
    refusal = preview_attribute(client, iron, "g")["refusal"]
    assert (refusal["kind"], refusal["field"]) == ("goal", "zero_reference")
    assert put_attribute(client, iron, unit="g", decimals=3).status_code == 422


def test_a_value_reaching_a_billion_is_refused(client, catalog):
    iron = catalog.attribute("Iron", "mg", 4)
    catalog.ingredient("Oats", "g", "100", values={iron: "999999999"})
    refusal = preview_attribute(client, iron, "µg")["refusal"]
    assert (refusal["type"], refusal["kind"], refusal["name"]) == ("conversion_too_large", "ingredient_value", "Oats")
    response = put_attribute(client, iron, unit="µg")
    assert response.status_code == 422 and response.json()["detail"][0]["type"] == "conversion_too_large"


def test_a_recipe_amount_that_would_round_to_zero_is_refused(client, catalog):
    oats = catalog.ingredient("Oats", "g", "100")
    catalog.recipe("Porridge", {oats: "0.0004"})
    refusal = preview_ingredient(client, oats, "kg")["refusal"]
    assert (refusal["type"], refusal["kind"], refusal["name"]) == (
        "conversion_rounds_to_zero", "recipe_amount", "Porridge")
    response = client.put(f"/api/ingredients/{oats}", json=ingredient_body(unit="kg"))
    assert response.status_code == 422 and response.json()["detail"][0]["type"] == "conversion_rounds_to_zero"
    assert client.get(f"/api/ingredients/{oats}").json()["unit"] == "g"


def test_a_ratio_without_a_decimal_refuses_goals_and_rounds_values(client, catalog):
    iron = catalog.attribute("Iron", "tsk", 6)
    catalog.ingredient("Oats", "g", "100", values={iron: "2"})
    preview = preview_attribute(client, iron, "US cup")
    assert (preview["kind"], preview["rounded"], preview["refusal"]) == ("convert", 1, None)
    assert put_attribute(client, iron, unit="US cup", decimals=6).status_code == 200
    zinc = catalog.attribute("Zinc", "tsk", 6)
    schedule(client, goals=[goal(zinc, min="1")])
    refusal = preview_attribute(client, zinc, "US cup")["refusal"]
    assert (refusal["type"], refusal["decimals_needed"]) == ("conversion_needs_decimals", None)
    assert put_attribute(client, zinc, name="Zinc", unit="US cup", decimals=6).status_code == 422


def test_the_ingredient_preview_refuses_an_energy_unit_and_put_keeps_its_422(client, catalog):
    oats = catalog.ingredient("Oats", "g", "100")
    refusal = preview_ingredient(client, oats, "kcal")["refusal"]
    assert refusal["type"] == "unit_not_for_ingredient"
    response = client.put(f"/api/ingredients/{oats}", json=ingredient_body(unit="kcal"))
    assert response.status_code == 422
    assert response.json()["detail"][0]["type"] == "unit_not_for_ingredient"


def test_a_name_clash_leaves_every_number_as_it_was(client, catalog):
    iron, zinc, *_ = iron_world(client, catalog)
    before = iron_numbers(client, iron, zinc)
    assert put_attribute(client, iron, name="Zinc", unit="µg").status_code == 409
    assert iron_numbers(client, iron, zinc) == before
    assert client.get("/api/attributes").json()[0]["unit"] == "mg"
    oats = catalog.ingredient("Porridge oats", "g", "100")
    catalog.recipe("Porridge", {oats: "60"})
    assert client.put(f"/api/ingredients/{oats}", json=ingredient_body(name="Oats", unit="kg")).status_code == 409
    assert client.get(f"/api/ingredients/{oats}").json()["basis"] == "100"
    assert client.get("/api/recipes").json()[0]["sections"][0]["items"][0]["amount"] == "60"


def test_the_previews_404_and_write_nothing(client, catalog):
    assert client.post("/api/attributes/99/unit-change", json={"unit": "g"}).status_code == 404
    assert client.post("/api/ingredients/99/unit-change", json={"unit": "g"}).status_code == 404
    client.get("/api/attributes")
    assert client.get("/api/plan").status_code == 200


def test_the_preview_of_a_first_plan_does_not_create_it(client, catalog):
    iron = catalog.attribute("Iron", "mg", 4)
    assert preview_attribute(client, iron, "g")["counts"] == {"ingredient_values": 0, "source_values": 0, "goals": 0}


def test_the_previews_need_a_session(anonymous_client):
    for path in ("/api/attributes/1/unit-change", "/api/ingredients/1/unit-change"):
        assert anonymous_client.post(path, json={"unit": "g"}).status_code == 401


# --- a unit change must keep mapped source columns converting ----------------


@pytest.fixture
def mapped(data_client):
    """Attribute Protein in g with an ingredient value, mapped from the TEST
    Protein column (g) of the TEST source."""
    from .conftest import Catalog

    catalog = Catalog(data_client)
    protein = catalog.attribute("Protein", "g", 3)
    oats = catalog.ingredient("Oats", "g", "100", values={protein: "13.5"})
    columns = data_client.get("/api/data-sources/testsource").json()["columns"]
    column = {c["key"]: c["id"] for c in columns}["PROT"]
    response = data_client.put(
        f"/api/data-sources/testsource/columns/{column}", json={"attribute_id": protein}
    )
    assert response.status_code == 200
    return data_client, protein, oats, column


def protein_body(unit, **changes):
    return attribute_body(name="Protein", unit=unit, decimals=3, **changes)


@pytest.mark.parametrize("unit", ["kg", "mg", "µg", "gram"])
def test_a_unit_change_within_the_category_keeps_the_mapping(mapped, unit):
    client, protein, _, _ = mapped
    assert preview_attribute(client, protein, unit)["refusal"] is None
    response = client.put(f"/api/attributes/{protein}", json=protein_body(unit))
    assert response.status_code == 200, response.text


@pytest.mark.parametrize("unit", ["kcal", "portion", "ml"])
def test_a_unit_change_that_breaks_a_mapping_is_refused(mapped, unit):
    client, protein, oats, column = mapped
    refusal = preview_attribute(client, protein, unit)["refusal"]
    assert refusal == {
        "type": "unit_mismatch", "msg": refusal["msg"], "kind": "source_column", "name": "TEST Protein",
        "source": "TEST Source", "unit": "g", "field": None, "number": None, "converted": None,
        "decimals_needed": None, "conversions": None, "lines": None, "match_conversions": None, "product": None,
    }
    assert "Unmap the column" in refusal["msg"]

    response = client.put(f"/api/attributes/{protein}", json=protein_body(unit))
    assert response.status_code == 422
    [error] = response.json()["detail"]
    assert (error["loc"], error["type"]) == (["body", "unit"], "unit_mismatch")
    stored = client.get("/api/attributes").json()[0]
    assert (stored["name"], stored["unit"], stored["mapping_count"]) == ("Protein", "g", 1)
    assert client.get(f"/api/ingredients/{oats}").json()["values"][0]["value"] == "13.5"


def test_the_same_change_is_allowed_once_the_column_is_unmapped(mapped):
    client, protein, _, column = mapped
    client.put(f"/api/data-sources/testsource/columns/{column}", json={"attribute_id": None})
    assert preview_attribute(client, protein, "kcal")["kind"] == "no_convert"
    assert preview_attribute(client, protein, "kcal")["refusal"] is None
    assert client.put(f"/api/attributes/{protein}", json=protein_body("kcal")).status_code == 200


def test_a_conversion_refusal_is_unchanged_by_a_mapping(mapped):
    # The two refusals can't both apply (a mapping breaks only where nothing
    # converts), so a conversion refusal inside the category is U3's own.
    client, protein, _, _ = mapped
    from .test_plan import goal

    schedule(client, goals=[goal(protein, min="0.5")])
    refusal = preview_attribute(client, protein, "kg", decimals=3)["refusal"]
    assert refusal["type"] == "conversion_needs_decimals"
    assert refusal["kind"] == "goal"


def test_a_spelling_change_is_not_refused(mapped):
    client, protein, _, _ = mapped
    preview = preview_attribute(client, protein, "gram")
    assert (preview["kind"], preview["refusal"]) == ("same", None)


# --- source values copied into ingredients -------------------------------------


@pytest.fixture
def linked(data_client):
    """Protein in mg (a g column maps to it), two ingredients from TEST Oats and
    TEST Milk with source values, and an ordinary one with a value."""
    from .conftest import Catalog

    catalog = Catalog(data_client)
    protein = catalog.attribute("Protein", "mg", 3)
    columns = {c["key"]: c["id"] for c in data_client.get("/api/data-sources/testsource").json()["columns"]}
    assert data_client.put(
        f"/api/data-sources/testsource/columns/{columns['PROT']}", json={"attribute_id": protein}
    ).status_code == 200
    foods = {f["name"]: f["id"] for f in data_client.get("/api/data-sources/testsource/foods").json()["foods"]}
    for name, food in (("Source oats", "TEST Oats"), ("Source milk", "TEST Milk")):
        response = data_client.post("/api/ingredients/from-source", json={"food_id": foods[food], "name": name, "tag_ids": []})
        assert response.status_code == 201, response.text
    catalog.ingredient("Plain", values={protein: "5"})

    def stored():
        with Session(data_client.app.state.engine) as db:
            rows = db.execute(
                select(models.Ingredient.name, models.IngredientValue.value, models.IngredientValue.source_value)
                .join(models.IngredientValue)
                .order_by(models.Ingredient.name)
            )
            return {name: (value, source) for name, value, source in rows}

    return data_client, protein, stored


def test_the_preview_counts_source_values(linked):
    client, protein, _ = linked
    preview = preview_attribute(client, protein, "µg", decimals=3)
    assert preview["counts"] == {"ingredient_values": 3, "source_values": 2, "goals": 0}


def test_put_converts_values_and_source_values_together(linked):
    client, protein, stored = linked
    assert stored() == {"Plain": (D("5"), None), "Source milk": (D("3400"), D("3400")), "Source oats": (D("13500"), D("13500"))}
    response = put_attribute(client, protein, name="Protein", unit="µg", decimals=3)
    assert response.status_code == 200, response.text
    assert stored() == {
        "Plain": (D("5000"), None), "Source milk": (D("3400000"), D("3400000")),
        "Source oats": (D("13500000"), D("13500000")),
    }


def test_a_refused_put_changes_neither_values_nor_source_values(linked):
    client, protein, stored = linked
    with Session(client.app.state.engine) as db:
        # Not storable after the change: 999999999 mg is 999999999000 µg.
        row = db.query(models.IngredientValue).filter(models.IngredientValue.source_value == D("13500")).one()
        row.source_value = D("999999999")
        db.commit()
    before = stored()
    refused = put_attribute(client, protein, name="Protein", unit="µg", decimals=3)
    assert refused.status_code == 422
    [error] = refused.json()["detail"]
    assert (error["loc"], error["type"]) == (["body", "unit"], "conversion_too_large")
    assert stored() == before
    refusal = preview_attribute(client, protein, "µg", decimals=3)["refusal"]
    assert (refusal["kind"], refusal["name"], refusal["field"]) == ("source_value", "Source oats", "source_value")


def test_the_mapping_still_refuses_a_category_change_first_and_allows_mg_to_ug(linked):
    client, protein, _ = linked
    assert preview_attribute(client, protein, "ml")["refusal"]["type"] == "unit_mismatch"
    assert preview_attribute(client, protein, "µg")["refusal"] is None


# Line units and conversions (slice R3).

def unit_world(client, catalog):
    """Oats (g, basis 100, 389 kcal) with conversions dl = 40 and pinch = 0.3,
    in Porridge: 60 own, 1 dl and 2 oz."""
    energy = catalog.attribute()
    oats = catalog.ingredient("Oats", "g", "100", values={energy: "389"})
    catalog.conversion(oats, "dl", "40")
    catalog.conversion(oats, "pinch", "0.3")
    body = recipe_body("Porridge", [(oats, "60"), (oats, "1", "dl"), (oats, "2", "oz")])
    assert client.post("/api/recipes", json=body).status_code == 201
    return energy, oats


def oats_body(energy, **changes):
    return ingredient_body(values=[{"attribute_id": energy, "value": "389"}], **changes)


def stored_state(client, oats):
    ingredient = client.get(f"/api/ingredients/{oats}").json()
    recipe = client.get("/api/recipes").json()[0]
    lines = [(i["amount"], i["unit"]) for i in recipe["sections"][0]["items"]]
    return (
        ingredient["unit"], ingredient["basis"], [(c["unit"], c["factor"]) for c in ingredient["conversions"]],
        lines, recipe["totals"],
    )


def test_g_to_kg_converts_in_one_save_and_the_totals_stay(client, catalog):
    energy, oats = unit_world(client, catalog)
    before = stored_state(client, oats)
    preview = preview_ingredient(client, oats, "kg")
    assert preview["counts"] == {"basis": 1, "recipe_amounts": 1, "conversions": 2, "match_conversions": 0}
    assert preview["refusal"] is None
    assert client.put(f"/api/ingredients/{oats}", json=oats_body(energy, unit="kg")).status_code == 200
    after = stored_state(client, oats)
    assert after[:4] == (
        "kg", "0.1", [("dl", "0.04"), ("pinch", "0.0003")], [("0.06", ""), ("1", "dl"), ("2", "oz")]
    )
    assert after[4] == before[4]  # the totals are what they were


def test_the_planned_amount_is_the_same_quantity_after_the_change(client, catalog):
    energy, oats = unit_world(client, catalog)
    schedule(client, start_date="2026-10-26", days=1, meals=[{"name": "Lunch"}], skips=[], minimums=[], solve_time_limit=10)
    first = solve(client)["plan"]["meals"][0][0]["items"]
    assert first[0]["unit"] == "g"
    grams = Decimal(first[0]["amount"])
    assert client.put(f"/api/ingredients/{oats}", json=oats_body(energy, unit="kg")).status_code == 200
    second = solve(client)["plan"]["meals"][0][0]["items"]
    assert second[0]["unit"] == "kg"
    assert abs(Decimal(second[0]["amount"]) * 1000 - grams) < D("0.001")


def test_a_refused_put_changes_nothing(client, catalog):
    energy, oats = unit_world(client, catalog)
    before = stored_state(client, oats)
    response = client.put(f"/api/ingredients/{oats}", json=oats_body(energy, unit="dl"))
    assert response.status_code == 422
    [error] = response.json()["detail"]
    assert (error["loc"], error["type"]) == (["body", "unit"], "unit_has_dependents")
    assert stored_state(client, oats) == before


def test_a_conversion_for_the_new_unit_refuses_the_put_and_the_preview(client, catalog):
    energy, oats = unit_world(client, catalog)
    catalog.conversion(oats, "kg", "1000")
    preview = preview_ingredient(client, oats, "kg")
    assert preview["refusal"]["type"] == "conversion_for_new_unit"
    assert preview["refusal"]["unit"] == "kg" and preview["refusal"]["name"] == "Oats"
    before = stored_state(client, oats)
    response = client.put(f"/api/ingredients/{oats}", json=oats_body(energy, unit="kg"))
    assert response.status_code == 422
    assert response.json()["detail"][0]["type"] == "conversion_for_new_unit"
    assert stored_state(client, oats) == before


@pytest.mark.parametrize(
    ("unit", "ok"), [("kg", True), ("gram", True), ("mg", True), ("dl", False), ("st", False), ("portion", False), ("kcal", False)]
)
def test_preview_and_put_agree_for_an_ingredient_with_lines_and_conversions(client, catalog, unit, ok):
    energy, oats = unit_world(client, catalog)
    preview = preview_ingredient(client, oats, unit)
    response = client.put(f"/api/ingredients/{oats}", json=oats_body(energy, unit=unit))
    assert (preview["refusal"] is None) == ok
    assert (response.status_code == 200) == ok
    if not ok:
        error = response.json()["detail"][0]
        assert (error["type"], error["msg"]) == (preview["refusal"]["type"], preview["refusal"]["msg"])


def test_the_energy_refusal_still_comes_first_in_the_preview(client, catalog):
    energy, oats = unit_world(client, catalog)
    assert preview_ingredient(client, oats, "kcal")["refusal"]["type"] == "unit_not_for_ingredient"
    response = client.put(f"/api/ingredients/{oats}", json=oats_body(energy, unit="kcal"))
    assert response.json()["detail"][0]["type"] == "unit_not_for_ingredient"


def test_own_unit_lines_alone_let_a_change_of_category_through(client, catalog):
    oats = catalog.ingredient("Oats", "g", "100")
    catalog.recipe("Porridge", {oats: "60"})
    assert client.put(f"/api/ingredients/{oats}", json=ingredient_body(unit="ml")).status_code == 200
    assert client.get("/api/recipes").json()[0]["sections"][0]["items"][0]["amount"] == "60"


def test_a_products_conversion_follows_the_unit_through_the_api(client, catalog):
    eggs = catalog.ingredient("Eggs", "g", "100")
    with Session(client.app.state.engine) as db:
        match_id = product_match(db, eggs, conversion=("st", "58")).id
    body = ingredient_body(name="Eggs")

    refused = preview_ingredient(client, eggs, "l")["refusal"]
    assert (refused["type"], refused["match_conversions"]) == ("unit_has_dependents", 1)
    response = client.put(f"/api/ingredients/{eggs}", json={**body, "unit": "l"})
    assert response.status_code == 422
    assert response.json()["detail"][0]["msg"] == refused["msg"]

    assert preview_ingredient(client, eggs, "kg")["counts"]["match_conversions"] == 1
    assert client.put(f"/api/ingredients/{eggs}", json={**body, "unit": "kg"}).status_code == 200
    with Session(client.app.state.engine) as db:
        assert db.get(models.ProductMatch, match_id).conversion_factor == D("0.058")


def test_mathems_price_column_guards_the_cost_attributes_unit(store_client):
    [cost] = store_client.get("/api/attributes").json()
    refusal = preview_attribute(store_client, cost["id"], "g")["refusal"]
    assert (refusal["type"], refusal["name"], refusal["source"]) == ("unit_mismatch", "Price", "Mathem")
    body = {"name": "Cost", "unit": "g", "decimals": 2}
    assert store_client.put(f"/api/attributes/{cost['id']}", json=body).status_code == 422
    assert store_client.put(f"/api/attributes/{cost['id']}", json={**body, "unit": "KR"}).status_code == 200
