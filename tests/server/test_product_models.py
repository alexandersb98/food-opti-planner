"""The constraints of the product tables, on the database the tests run on."""

from decimal import Decimal

import pytest
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from server import models

from .conftest import product_match


@pytest.fixture
def db(client):
    with Session(client.app.state.engine) as session:  # foreign keys on, as in the app
        yield session


def refused(db, constraint_or_column):
    """The pending change is refused, by the constraint of that name (or on
    SQLite, which names only the columns of a unique one, by that column)."""
    with pytest.raises(IntegrityError) as error:
        db.commit()
    assert any(name in str(error.value.orig) for name in constraint_or_column), error.value.orig
    db.rollback()


def refused_match(db, names, *args, **fields):
    with pytest.raises(IntegrityError) as error:
        product_match(db, *args, **fields)
    assert any(name in str(error.value.orig) for name in names), error.value.orig
    db.rollback()


def count(db, model):
    return db.scalar(select(func.count()).select_from(model))


def test_a_store_has_a_product_id_once(db):
    def product(store):
        return models.Product(
            store=store, store_id="1", name="TEST", price=Decimal(1), availability="available", url="https://store.invalid/"
        )

    db.add_all([product("mathem"), product("other")])
    db.commit()
    db.add(product("mathem"))
    refused(db, ["uq_products_store_store_id", "products.store_id"])


def test_an_ingredient_matches_a_product_once_and_a_product_many_ingredients(catalog, db):
    oats, milk = catalog.ingredient("Oats"), catalog.ingredient("Milk")
    product_match(db, oats)
    product_match(db, milk)
    assert count(db, models.Product) == 1
    names = ["uq_product_matches_ingredient_id_product_id", "product_matches.product_id"]
    refused_match(db, names, oats, status="rejected")


def test_an_ingredient_has_at_most_one_default(catalog, db):
    oats, milk = catalog.ingredient("Oats"), catalog.ingredient("Milk")
    first = product_match(db, oats, "1", is_default=True)
    product_match(db, oats, "2")
    second = product_match(db, oats, "3")
    product_match(db, milk, "1", is_default=True)
    refused_match(db, ["product_matches_one_default", "product_matches.ingredient_id"], oats, "4", is_default=True)
    # Another one takes over once the first has let go.
    first.is_default = False
    db.flush()
    second.is_default = True
    db.commit()


@pytest.mark.parametrize("status", ["suggested", "rejected"])
def test_only_an_accepted_match_can_be_the_default(catalog, db, status):
    oats = catalog.ingredient()
    refused_match(db, ["ck_product_matches_default_is_accepted"], oats, status=status, is_default=True)
    match = product_match(db, oats, is_default=True)
    match.status = status
    refused(db, ["ck_product_matches_default_is_accepted"])


@pytest.mark.parametrize("conversion", [("st", None), (None, "58")])
def test_a_matchs_conversion_has_both_a_unit_and_a_factor(catalog, db, conversion):
    refused_match(db, ["ck_product_matches_whole_conversion"], catalog.ingredient(), conversion=conversion)


def test_a_rejected_match_has_no_conversion(catalog, db):
    match = product_match(db, catalog.ingredient(), status="suggested", conversion=("st", "58"))
    match.status = "rejected"
    refused(db, ["ck_product_matches_rejected_no_conversion"])
    match.status, match.conversion_unit, match.conversion_factor = "rejected", None, None
    db.commit()


def test_a_matched_product_can_not_be_deleted(catalog, db):
    product = product_match(db, catalog.ingredient()).product
    db.delete(product)
    refused(db, ["product_matches", "FOREIGN KEY"])


def test_a_product_has_a_columns_value_once_and_they_go_with_it(store_client):
    with Session(store_client.app.state.engine) as db:
        fat = db.scalars(select(models.SourceColumn).where(models.SourceColumn.key == "fat")).one()
        product = models.Product(
            store="mathem", store_id="1", name="TEST", price=Decimal(1), availability="available",
            url="https://store.invalid/", values=[models.ProductValue(column_id=fat.id, value=Decimal("0.1"))],
        )
        db.add(product)
        db.commit()
        product_id, column_id = product.id, fat.id
        db.expunge_all()
        db.add(models.ProductValue(product_id=product_id, column_id=column_id, value=Decimal(2)))
        refused(db, ["product_values"])
        db.delete(db.get(models.Product, product_id))
        db.commit()
        assert count(db, models.ProductValue) == 0


def test_deleting_an_ingredient_removes_its_matches_and_keeps_the_products(client, catalog, db):
    oats, milk = catalog.ingredient("Oats"), catalog.ingredient("Milk")
    product_match(db, oats, "1", is_default=True)
    product_match(db, oats, "2", status="rejected")
    product_match(db, milk, "1")
    assert client.delete(f"/api/ingredients/{oats}").status_code == 204
    db.expire_all()
    assert db.scalars(select(models.ProductMatch.ingredient_id)).all() == [milk]
    assert count(db, models.Product) == 2


def test_a_new_ingredient_is_not_searched_for_and_may_need_a_product(catalog, db):
    row = db.get(models.Ingredient, catalog.ingredient())
    assert (row.products_searched_at, row.no_product_needed, row.product_matches) == (None, False, [])
