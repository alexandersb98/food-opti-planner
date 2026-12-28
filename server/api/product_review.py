"""The Products page: /api/products/review, and the answers to an ingredient's
suggestions other than Accept (`products.py`): none of them, no product needed,
and taking an answer back. None of these asks the store."""

from typing import Annotated

from fastapi import APIRouter, HTTPException, status
from pydantic import BaseModel, StringConstraints

from .. import models, product_review, products
from ..db import DbSession
from .conversions import ConversionFields
from .ingredients import Ingredient, get_ingredient
from .product_answers import IngredientProduct, ProductConversion, ingredient_products

router = APIRouter(tags=["products"])

NOT_FOUND = {404: {"description": "No such ingredient"}}


class ReviewIngredient(BaseModel):
    """An ingredient with what is needed to choose a product for it."""

    id: int
    name: str
    unit: str
    conversions: list[ProductConversion]  # its own
    # As the ingredient's own answer gives them.
    products: list[IngredientProduct]
    # Whether products were searched for; not if its default was removed since.
    searched: bool


class ReviewCounts(BaseModel):
    """Every ingredient is in one of these."""

    to_review: int
    without_match: int
    never_searched: int
    done: int  # those that need no product included


class ProductReview(BaseModel):
    """The lists are by name."""

    to_review: list[ReviewIngredient]
    without_match: list[ReviewIngredient]
    no_product: list[ReviewIngredient]
    counts: ReviewCounts


class NoProduct(BaseModel):
    no_product_needed: bool


class Suggestion(BaseModel):
    product_id: int
    conversion: ConversionFields | None = None


class Reopen(BaseModel):
    """The suggestions an answer was about, as they were before it."""

    suggestions: list[Suggestion]
    # The unit their conversions are for. If the ingredient has another by now
    # they are left out.
    ingredient_unit: Annotated[str, StringConstraints(max_length=models.UNIT_LENGTH)]
    # The default before the answer, which it is again if the answer replaced it.
    default_product_id: int | None = None


def _review_ingredient(ingredient: models.Ingredient) -> ReviewIngredient:
    return ReviewIngredient(
        id=ingredient.id,
        name=ingredient.name,
        unit=ingredient.unit,
        conversions=[ProductConversion(unit=c.unit, factor=c.factor) for c in ingredient.conversions],
        products=ingredient_products(ingredient),
        searched=ingredient.products_searched_at is not None,
    )


@router.get("/products/review")
def product_review_page(db: DbSession) -> ProductReview:
    """What is left to review. The done ones are only counted, apart from
    those marked No product needed, so that a mistake can be undone."""
    found = product_review.review(db)
    return ProductReview(
        to_review=[_review_ingredient(row) for row in found.to_review],
        without_match=[_review_ingredient(row) for row in found.without_match],
        no_product=[_review_ingredient(row) for row in found.no_product],
        counts=ReviewCounts(
            to_review=len(found.to_review),
            without_match=len(found.without_match),
            never_searched=found.never_searched,
            done=found.done,
        ),
    )


def _no_such_ingredient() -> HTTPException:
    return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No such ingredient")


@router.post("/ingredients/{ingredient_id}/products/reject", responses=NOT_FOUND)
def reject_products(ingredient_id: int, db: DbSession) -> Ingredient:
    """None of these: reject all its suggestions, which are then not suggested
    again. The accepted products stay."""
    try:
        products.reject_suggestions(db, ingredient_id)
    except products.NoSuchRow:
        raise _no_such_ingredient() from None
    return get_ingredient(ingredient_id, db)


@router.post("/ingredients/{ingredient_id}/products/reopen", responses=NOT_FOUND)
def reopen_products(ingredient_id: int, body: Reopen, db: DbSession) -> Ingredient:
    """Undo an Accept or a None of these: the products are suggestions again.
    One the ingredient has no match with any more is left out."""
    suggestions = {
        s.product_id: None
        if s.conversion is None
        else products.Conversion(s.conversion.unit, s.conversion.factor, typed_for=body.ingredient_unit)
        for s in body.suggestions
    }
    try:
        products.reopen(db, ingredient_id, suggestions, body.default_product_id)
    except products.NoSuchRow:
        raise _no_such_ingredient() from None
    return get_ingredient(ingredient_id, db)


@router.put("/ingredients/{ingredient_id}/no-product", responses=NOT_FOUND)
def set_no_product(ingredient_id: int, body: NoProduct, db: DbSession) -> Ingredient:
    """Mark that no product is needed, as for tap water, or clear the mark. Its
    suggestions stay, for when it is cleared."""
    try:
        products.set_no_product_needed(db, ingredient_id, body.no_product_needed)
    except products.NoSuchRow:
        raise _no_such_ingredient() from None
    return get_ingredient(ingredient_id, db)
