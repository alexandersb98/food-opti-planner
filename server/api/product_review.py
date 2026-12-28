"""The Products page: /api/products/review, and the answers to an ingredient's
suggestions other than Accept (`products.py`): none of them, no product needed,
and taking an answer back. None of these asks the store."""

from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, status
from pydantic import BaseModel, Field, StringConstraints

from .. import models, product_review, products
from ..db import DbSession
from .conversions import ConversionFields
from .ingredients import Ingredient, get_ingredient
from .product_answers import ProductConversion, ProductState, as_utc, product_state

router = APIRouter(tags=["products"])

NOT_FOUND = {404: {"description": "No such ingredient"}}


class ReviewIngredient(ProductState):
    """What an ingredient's own answer says that choosing a product takes."""

    id: int
    name: str
    unit: str
    conversions: list[ProductConversion]  # its own


class ReviewCounts(BaseModel):
    """Every ingredient is in one of these."""

    to_review: int  # those to replace included
    without_match: int
    never_searched: int
    done: int  # those that need no product included


class AcceptedProducts(BaseModel):
    products: int  # different ones, those the store no longer has included
    never_read: int  # those of them whose page was never read
    oldest: datetime | None  # when the one read longest ago was read, in UTC; null: none was


class ProductReview(BaseModel):
    """The lists are by name."""

    to_review: list[ReviewIngredient]  # those with suggestions, apart from `to_replace`
    without_match: list[ReviewIngredient]
    no_product: list[ReviewIngredient]
    # The store no longer has the default, with suggestions for another or
    # without, searched for or not. Their group is `to_review`.
    to_replace: list[ReviewIngredient]
    sold_out: list[ReviewIngredient]  # the default is sold out, and stays in use; among the done
    accepted: AcceptedProducts
    counts: ReviewCounts


class NoProduct(BaseModel):
    no_product_needed: bool


class RejectProducts(BaseModel):
    product_ids: list[int]  # the suggestions the user saw


class Suggestion(BaseModel):
    product_id: int
    conversion: ConversionFields | None = None


class UndoneAnswer(BaseModel):
    # The unit the conversions are for. If the ingredient has another by now
    # they are left out.
    ingredient_unit: Annotated[str, StringConstraints(max_length=models.UNIT_LENGTH)]

    def typed(self, conversion: ConversionFields | None) -> products.Conversion | None:
        if conversion is None:
            return None
        return products.Conversion(conversion.unit, conversion.factor, typed_for=self.ingredient_unit)


class UndoNone(UndoneAnswer):
    """Undo a None of these: the suggestions it rejected, as they were."""

    answer: Literal["none"]
    suggestions: list[Suggestion]


class UndoAccept(UndoneAnswer):
    """Undo an Accept: one product, as it was before."""

    answer: Literal["accept"]
    product_id: int
    # Null: the ingredient had no match with it, as for a hit of a search.
    was: Literal["suggested", "rejected"] | None
    conversion: ConversionFields | None = None  # of the suggestion
    # The default before, which it is again if the accept replaced it.
    default_product_id: int | None = None
    searched: bool  # the ingredient's `products_searched` before


Reopen = Annotated[UndoNone | UndoAccept, Field(discriminator="answer")]


def _review_ingredient(ingredient: models.Ingredient, group: product_review.Group) -> ReviewIngredient:
    return ReviewIngredient(
        id=ingredient.id,
        name=ingredient.name,
        unit=ingredient.unit,
        conversions=[ProductConversion(unit=c.unit, factor=c.factor) for c in ingredient.conversions],
        **dict(product_state(ingredient, group)),
    )


@router.get("/products/review")
def product_review_page(db: DbSession) -> ProductReview:
    """What is left to review. The done ones are only counted, apart from
    those marked No product needed, so that a mistake can be undone, and
    those whose product is sold out."""
    found = product_review.review(db)
    return ProductReview(
        to_review=[_review_ingredient(row, "to_review") for row in found.to_review],
        without_match=[_review_ingredient(row, "without_match") for row in found.without_match],
        no_product=[_review_ingredient(row, "done") for row in found.no_product],
        to_replace=[_review_ingredient(row, "to_review") for row in found.to_replace],
        sold_out=[_review_ingredient(row, "done") for row in found.sold_out],
        accepted=AcceptedProducts(
            products=found.accepted_products, never_read=found.never_read, oldest=as_utc(found.oldest_check)
        ),
        counts=ReviewCounts(
            to_review=len(found.to_review) + len(found.to_replace),
            without_match=len(found.without_match),
            never_searched=found.never_searched,
            done=found.done,
        ),
    )


def _no_such_ingredient() -> HTTPException:
    return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No such ingredient")


@router.post("/ingredients/{ingredient_id}/products/reject", responses=NOT_FOUND)
def reject_products(ingredient_id: int, body: RejectProducts, db: DbSession) -> Ingredient:
    """None of these: reject the suggestions the user saw, which are then not
    suggested again. Others, stored since, and the accepted products stay."""
    try:
        products.reject_suggestions(db, ingredient_id, set(body.product_ids))
    except products.NoSuchRow:
        raise _no_such_ingredient() from None
    return get_ingredient(ingredient_id, db)


@router.post("/ingredients/{ingredient_id}/products/reopen", responses=NOT_FOUND)
def reopen_products(ingredient_id: int, body: Reopen, db: DbSession) -> Ingredient:
    """Undo an Accept or a None of these. What was answered or chosen since,
    in another tab, stays; so undoing twice does nothing more."""
    try:
        if isinstance(body, UndoNone):
            suggestions = {s.product_id: body.typed(s.conversion) for s in body.suggestions}
            products.undo_reject(db, ingredient_id, suggestions)
        else:
            products.undo_accept(
                db, ingredient_id, body.product_id, was=body.was, conversion=body.typed(body.conversion),
                default_product_id=body.default_product_id, searched=body.searched,
            )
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
