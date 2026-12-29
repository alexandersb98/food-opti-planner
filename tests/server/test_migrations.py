from decimal import Decimal

import pytest
from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from alembic.script import ScriptDirectory
from sqlalchemy import create_engine, inspect, select, text
from sqlalchemy.orm import Session

from meal_planner import IngredientAmount, Recipe
from server import models, queries, translate
from server.api import results
from server.db import alembic_config, migrate
from server.models import Base
from server.values_in_use import ValueRule


def test_migrations_build_the_tables_the_models_describe(database_url):
    migrate(database_url)
    engine = create_engine(database_url)
    with engine.connect() as connection:
        differences = compare_metadata(MigrationContext.configure(connection), Base.metadata)
    engine.dispose()
    assert differences == []


def test_the_app_migrates_on_startup(client, database_url):
    engine = create_engine(database_url)
    with engine.connect() as connection:
        assert MigrationContext.configure(connection).get_current_revision() is not None
    engine.dispose()


def _recipe_before_sections(database_url):
    """The database as it was before recipe sections (revision 0013), with a
    recipe of two items inserted in reverse position order. Answers the
    library `Recipe` it must still give."""
    command.upgrade(alembic_config(database_url), "0013")
    engine = create_engine(database_url)
    with engine.begin() as c:
        c.execute(text("INSERT INTO attributes (id, name, unit, decimals) VALUES (1, 'Energy', 'kcal', 0)"))
        c.execute(text("INSERT INTO tags (id, name, derive) VALUES (1, 'vegan', 'all'), (2, 'quick', 'all')"))
        c.execute(text(
            "INSERT INTO ingredients (id, name, unit, basis) VALUES (1, 'Oats', 'g', 100), (2, 'Milk', 'ml', 100)"
        ))
        c.execute(text("INSERT INTO ingredient_values (ingredient_id, attribute_id, value) VALUES (1, 1, 389)"))
        c.execute(text("INSERT INTO ingredient_tags (ingredient_id, tag_id) VALUES (1, 1)"))
        c.execute(text(
            "INSERT INTO recipes (id, name, min_multiplier, max_multiplier, step, hard_max_multiplier,"
            " serving_cap_weight) VALUES (1, 'Porridge', 0.5, 2, NULL, NULL, 1)"
        ))
        c.execute(text(
            "INSERT INTO recipe_items (recipe_id, ingredient_id, position, amount)"
            " VALUES (1, 2, 1, 200), (1, 1, 0, 60)"
        ))
        c.execute(text("INSERT INTO recipe_extra_tags (recipe_id, tag_id) VALUES (1, 2)"))
    return engine


def test_a_recipe_from_before_gives_the_same_library_recipe(database_url):
    engine = _recipe_before_sections(database_url)
    command.upgrade(alembic_config(database_url), "head")
    with Session(engine) as db:
        [row] = db.scalars(queries.recipes()).all()
        assert (row.servings, row.instructions, row.source_url) == (1, "", "")
        [section] = row.sections
        assert section.name == ""
        assert [(i.ingredient.name, i.amount, i.original_text) for i in section.items] == [
            ("Oats", 60, ""), ("Milk", 200, ""),
        ]
        values = translate.library_values(db.scalars(select(models.Attribute)).all(), ValueRule.load(db))
        oats = translate.ingredient(row.lines[0].ingredient, values=values)
        milk = translate.ingredient(row.lines[1].ingredient, values=values)
        expected = Recipe(
            name="Porridge",
            items=(IngredientAmount(oats, 60), IngredientAmount(milk, 200)),
            extra_tags=frozenset({"quick"}),
            min_multiplier=0.5, max_multiplier=2, serving_cap_weight=1,
        )
        assert translate.recipe(row, values=values) == expected
        assert oats.attributes == {"Energy": Decimal("3.89")} and oats.tags == frozenset({"vegan"})
    engine.dispose()


def test_downgrade_restores_one_line_per_ingredient(database_url):
    engine = _recipe_before_sections(database_url)
    command.upgrade(alembic_config(database_url), "head")
    with engine.begin() as c:
        c.execute(text("UPDATE recipes SET servings = 2"))
        c.execute(text("INSERT INTO recipe_sections (id, recipe_id, position, name) VALUES (100, 1, 1, 'Topping')"))
        c.execute(text(
            "INSERT INTO recipe_items (section_id, position, ingredient_id, amount, original_text)"
            " VALUES (100, 0, 1, 20, '')"
        ))
    command.downgrade(alembic_config(database_url), "0013")
    with engine.connect() as c:
        rows = c.execute(text(
            "SELECT recipe_id, ingredient_id, position, amount FROM recipe_items ORDER BY position"
        )).all()
    assert [(r.recipe_id, r.ingredient_id, r.position, float(r.amount)) for r in rows] == [
        (1, 1, 0, 40.0), (1, 2, 1, 100.0),
    ]
    engine.dispose()


LINE_UNITS = "0015"  # the migration of slice R3


def _before_line_units(database_url):
    """The database as it was before line units: Porridge of 60 g Oats."""
    config = alembic_config(database_url)
    before = ScriptDirectory.from_config(config).get_revision(LINE_UNITS).down_revision
    command.upgrade(config, before)
    engine = create_engine(database_url)
    with engine.begin() as c:
        c.execute(text("INSERT INTO attributes (id, name, unit, decimals) VALUES (1, 'Energy', 'kcal', 0)"))
        c.execute(text("INSERT INTO ingredients (id, name, unit, basis) VALUES (1, 'Oats', 'g', 100)"))
        c.execute(text("INSERT INTO ingredient_values (ingredient_id, attribute_id, value) VALUES (1, 1, 389)"))
        c.execute(text(
            "INSERT INTO recipes (id, name, min_multiplier, max_multiplier, step, hard_max_multiplier,"
            " serving_cap_weight, servings, instructions, source_url)"
            " VALUES (1, 'Porridge', 0.5, 2, NULL, NULL, 1, 1, '', '')"
        ))
        c.execute(text("INSERT INTO recipe_sections (id, recipe_id, position, name) VALUES (1, 1, 0, '')"))
        c.execute(text(
            "INSERT INTO recipe_items (id, section_id, position, ingredient_id, amount, original_text)"
            " VALUES (1, 1, 0, 1, 60, '')"
        ))
    return config, before, engine


def test_lines_from_before_have_the_own_unit_and_no_conversions(database_url):
    config, _, engine = _before_line_units(database_url)
    command.upgrade(config, "head")
    with engine.connect() as c:
        assert c.execute(text("SELECT unit FROM recipe_items")).scalars().all() == [""]
        assert c.execute(text("SELECT count(*) FROM ingredient_conversions")).scalar_one() == 0
    with Session(engine) as db:
        [row] = db.scalars(queries.recipes()).all()
        oats = translate.ingredient(row.lines[0].ingredient)
        expected = Recipe(
            name="Porridge", items=(IngredientAmount(oats, 60),),
            min_multiplier=0.5, max_multiplier=2, serving_cap_weight=1,
        )
        assert translate.recipe(row) == expected
    engine.dispose()


def test_the_downgrade_is_refused_while_a_line_has_a_unit(database_url):
    config, before, engine = _before_line_units(database_url)
    command.upgrade(config, "head")
    with engine.begin() as c:
        c.execute(text("UPDATE recipe_items SET unit = 'dl'"))
        c.execute(text(
            "INSERT INTO ingredient_conversions (ingredient_id, unit, factor, source) VALUES (1, 'dl', 40, 'user')"
        ))
    with pytest.raises(RuntimeError, match="1 recipe line"):
        command.downgrade(config, before)
    with engine.connect() as c:
        assert c.execute(text("SELECT unit FROM recipe_items")).scalars().all() == ["dl"]
        assert c.execute(text("SELECT count(*) FROM ingredient_conversions")).scalar_one() == 1
    engine.dispose()


def test_the_downgrade_drops_the_conversions_and_the_unit_column(database_url):
    config, before, engine = _before_line_units(database_url)
    command.upgrade(config, "head")
    with engine.begin() as c:
        c.execute(text(
            "INSERT INTO ingredient_conversions (ingredient_id, unit, factor, source) VALUES (1, 'dl', 40, 'user')"
        ))
    command.downgrade(config, before)
    with engine.connect() as c:
        columns = {col["name"] for col in inspect(c).get_columns("recipe_items")}
        assert "unit" not in columns
        assert "ingredient_conversions" not in inspect(c).get_table_names()
        assert c.execute(text("SELECT amount FROM recipe_items")).scalar_one() == 60
    engine.dispose()


def _before_blank_values(database_url):
    """The database as it was before a value could be blank: Oats with a value
    of 389, a typed 0 and a 0 answered to the source's 7."""
    config = alembic_config(database_url)
    command.upgrade(config, "0016")
    engine = create_engine(database_url)
    with engine.begin() as c:
        c.execute(text(
            "INSERT INTO attributes (id, name, unit, decimals)"
            " VALUES (1, 'Energy', 'kcal', 0), (2, 'Fat', 'g', 1), (3, 'Iron', 'mg', 1)"
        ))
        c.execute(text("INSERT INTO ingredients (id, name, unit, basis) VALUES (1, 'Oats', 'g', 100)"))
        c.execute(text(
            "INSERT INTO ingredient_values (ingredient_id, attribute_id, value, source_value)"
            " VALUES (1, 1, 389.123456, 389), (1, 2, 0, NULL), (1, 3, 0, 7)"
        ))
    return config, engine


def _values(engine):
    with engine.connect() as c:
        rows = c.execute(text(
            "SELECT attribute_id, value, source_value FROM ingredient_values ORDER BY attribute_id"
        )).all()
    return [(a, *(None if n is None else float(n) for n in numbers)) for a, *numbers in rows]


def test_values_from_before_blanks_are_unchanged_and_may_be_blank_after(database_url):
    config, engine = _before_blank_values(database_url)
    with engine.connect() as c:
        keys = inspect(c).get_foreign_keys("ingredient_values")
    command.upgrade(config, "0017")
    assert _values(engine) == [(1, 389.123456, 389.0), (2, 0.0, None), (3, 0.0, 7.0)]
    with engine.connect() as c:
        after = inspect(c)
        columns = {column["name"]: column["nullable"] for column in after.get_columns("ingredient_values")}
        by_column = lambda found: sorted(  # noqa: E731
            (k["constrained_columns"], k["referred_table"], k["options"]) for k in found
        )
        assert columns == {"ingredient_id": False, "attribute_id": False, "value": True, "source_value": True}
        assert by_column(after.get_foreign_keys("ingredient_values")) == by_column(keys) == [
            (["attribute_id"], "attributes", {"ondelete": "CASCADE"}),
            (["ingredient_id"], "ingredients", {"ondelete": "CASCADE"}),
        ]
        assert after.get_pk_constraint("ingredient_values")["constrained_columns"] == ["ingredient_id", "attribute_id"]
    with engine.begin() as c:
        c.execute(text("UPDATE ingredient_values SET value = NULL WHERE attribute_id = 3"))
    engine.dispose()


def test_the_downgrade_writes_a_blank_as_the_0_it_was_before(database_url):
    config, engine = _before_blank_values(database_url)
    command.upgrade(config, "0017")
    with engine.begin() as c:
        c.execute(text("UPDATE ingredient_values SET value = NULL WHERE attribute_id = 3"))
    command.downgrade(config, "0016")
    assert _values(engine) == [(1, 389.123456, 389.0), (2, 0.0, None), (3, 0.0, 7.0)]
    engine.dispose()


def _before_products(database_url):
    """The database as it was before store products: Oats with a value linked
    to a food of a data source, whose one column feeds Protein."""
    config = alembic_config(database_url)
    command.upgrade(config, "0017")
    engine = create_engine(database_url)
    with engine.begin() as c:
        c.execute(text("INSERT INTO attributes (id, name, unit, decimals) VALUES (1, 'Protein', 'g', 1)"))
        c.execute(text(
            "INSERT INTO data_sources (id, key, name, colour, version, imported_at)"
            " VALUES (1, 'testsource', 'TEST Source', '#1976d2', '1', '2026-01-01 12:00:00')"
        ))
        c.execute(text(
            "INSERT INTO source_columns (id, source_id, key, name, unit, attribute_id)"
            " VALUES (1, 1, 'PROT', 'TEST Protein', 'g', 1)"
        ))
        c.execute(text("INSERT INTO source_foods (id, source_id, key, name) VALUES (1, 1, '1', 'TEST Oats')"))
        c.execute(text(
            "INSERT INTO ingredients (id, name, unit, basis, source_food_id) VALUES (1, 'Oats', 'g', 100, 1)"
        ))
        c.execute(text(
            "INSERT INTO ingredient_values (ingredient_id, attribute_id, value, source_value) VALUES (1, 1, 13.5, 13.5)"
        ))
    return config, engine


def _rows(engine, query):
    with engine.connect() as c:
        return [tuple(row) for row in c.execute(text(query))]


def test_sources_from_before_are_files_and_ingredients_are_not_searched(database_url):
    config, engine = _before_products(database_url)
    command.upgrade(config, "0018")
    assert _rows(engine, "SELECT key, kind, version FROM data_sources") == [("testsource", "file", "1")]
    assert _rows(engine, "SELECT id, attribute_id FROM source_columns") == [(1, 1)]
    assert _rows(engine, "SELECT name, source_food_id, products_searched_at FROM ingredients") == [("Oats", 1, None)]
    assert _rows(engine, "SELECT id FROM ingredients WHERE NOT no_product_needed") == [(1,)]
    assert [float(v) for v, in _rows(engine, "SELECT value FROM ingredient_values")] == [13.5]
    assert _rows(engine, "SELECT id FROM products") == _rows(engine, "SELECT id FROM product_matches") == []
    engine.dispose()


def test_the_downgrade_drops_products_and_stores_and_keeps_the_rest(database_url):
    config, engine = _before_products(database_url)
    command.upgrade(config, "0018")
    with engine.begin() as c:
        c.execute(text("INSERT INTO attributes (id, name, unit, decimals) VALUES (2, 'Cost', 'kr', 2)"))
        c.execute(text(
            "INSERT INTO data_sources (id, key, kind, name, colour, version, imported_at)"
            " VALUES (2, 'mathem', 'store', 'Mathem', '#2e7d32', '', '2026-01-01 12:00:00')"
        ))
        c.execute(text(
            "INSERT INTO source_columns (id, source_id, key, name, unit, attribute_id)"
            " VALUES (2, 2, 'price', 'Price', 'kr', 2), (3, 2, 'fat', 'Fat', 'g', NULL)"
        ))
        c.execute(text(
            "INSERT INTO products (id, store, store_id, name, brand, pack_text, price, availability, url, category,"
            " ingredients_text) VALUES (1, 'mathem', '11', 'TEST Oats', '', '', 24, 'available', 'https://x', '', '')"
        ))
        c.execute(text("INSERT INTO product_values (product_id, column_id, value) VALUES (1, 3, 7)"))
        c.execute(text("INSERT INTO product_matches (ingredient_id, product_id, status) VALUES (1, 1, 'accepted')"))
    command.downgrade(config, "0017")
    with engine.connect() as c:
        after = inspect(c)
        assert not {"products", "product_values", "product_matches"} & set(after.get_table_names())
        assert "kind" not in {column["name"] for column in after.get_columns("data_sources")}
        columns = {column["name"] for column in after.get_columns("ingredients")}
        assert not {"products_searched_at", "no_product_needed"} & columns
    assert _rows(engine, "SELECT key FROM data_sources") == [("testsource",)]
    assert _rows(engine, "SELECT id FROM source_columns") == [(1,)]
    assert _rows(engine, "SELECT name FROM attributes ORDER BY id") == [("Protein",), ("Cost",)]
    assert _rows(engine, "SELECT name, source_food_id FROM ingredients") == [("Oats", 1)]
    command.upgrade(config, "0018")
    assert _rows(engine, "SELECT key, kind FROM data_sources") == [("testsource", "file")]
    engine.dispose()


def _before_plan_marks(database_url):
    """The database as it was before plans kept products: a saved plan of one
    day with one meal of one ingredient."""
    config = alembic_config(database_url)
    command.upgrade(config, "0018")
    engine = create_engine(database_url)
    with engine.begin() as c:
        c.execute(text(
            "INSERT INTO plan_results (id, saved, created_at, saved_at, chosen_at, start_date, days, status) VALUES"
            " (1, true, '2026-01-01 12:00:00', '2026-01-01 12:00:00', '2026-01-01 12:00:00', '2026-01-02', 1, 'optimal')"
        ))
        c.execute(text(
            "INSERT INTO plan_result_attributes (id, plan_result_id, position, name, unit, decimals)"
            " VALUES (1, 1, 0, 'Energy', 'kcal', 0)"
        ))
        c.execute(text(
            "INSERT INTO plan_result_meals (id, plan_result_id, day, position, name, planned, recipe, portion)"
            " VALUES (1, 1, 0, 0, 'Lunch', true, 'Porridge', 1.5)"
        ))
        c.execute(text(
            "INSERT INTO plan_result_meal_items (meal_id, position, ingredient, unit, amount)"
            " VALUES (1, 0, 'Oats', 'g', 90)"
        ))
        c.execute(text(
            "INSERT INTO plan_result_totals (id, plan_result_id, attribute_id, meal_id, day, value)"
            " VALUES (1, 1, 1, 1, NULL, 350), (2, 1, 1, NULL, 0, 350), (3, 1, 1, NULL, NULL, 350)"
        ))
    return config, engine


def test_a_plan_from_before_products_reads_as_it_did_without_marks(database_url):
    _, engine = _before_plan_marks(database_url)
    migrate(database_url)
    with Session(engine) as db:
        plan = results.read(db, 1).model_dump(mode="json")
    engine.dispose()
    assert plan == {
        "id": 1, "saved": True, "status": "optimal", "start_date": "2026-01-02", "days": 1,
        "created_at": "2026-01-01T12:00:00Z", "saved_at": "2026-01-01T12:00:00Z",
        "attributes": [{"name": "Energy", "unit": "kcal", "decimals": 0, "is_price": False}],
        "totals": ["350"], "averages": ["350"], "day_totals": [["350"]],
        "meals": [[{
            "name": "Lunch", "planned": True, "recipe": "Porridge", "portion": "1.5", "totals": ["350"],
            "items": [{"ingredient": "Oats", "unit": "g", "amount": "90", "product": None, "marks": []}],
        }]],
        "goals": [], "misses": [],
    }


def test_the_downgrade_drops_the_marks_and_keeps_the_plan(database_url):
    config, engine = _before_plan_marks(database_url)
    command.upgrade(config, "0019")
    with engine.begin() as c:
        c.execute(text("UPDATE plan_result_attributes SET is_price = true"))
        c.execute(text("UPDATE plan_result_meal_items SET product = 'TEST Oats'"))
        c.execute(text(
            "INSERT INTO plan_result_marks (meal_id, position, attribute_id, origin, contribution)"
            " VALUES (1, 0, 1, 'generic', 350.1)"
        ))
    command.downgrade(config, "0018")
    with engine.connect() as c:
        assert "plan_result_marks" not in inspect(c).get_table_names()
    items = "SELECT ingredient, unit FROM plan_result_meal_items"
    assert _rows(engine, items) == [("Oats", "g")]
    assert _rows(engine, "SELECT name FROM plan_result_attributes") == [("Energy",)]
    assert len(_rows(engine, "SELECT id FROM plan_result_totals")) == 3
    command.upgrade(config, "0019")
    assert _rows(engine, "SELECT product FROM plan_result_meal_items") == [(None,)]
    engine.dispose()
