"""A store's products as the API answers them: a search's hits, and the
products of an ingredient."""

from datetime import UTC, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict

from .. import models
from ..product_review import Group
from ..fields import Number
from ..stores.base import Availability


class ProductHit(BaseModel):
    """A product as the store's search gives it. The texts are the store's,
    never HTML. Prices are in kr."""

    model_config = ConfigDict(from_attributes=True)

    store_id: str
    name: str
    brand: str  # empty when the store gives none
    pack_text: str  # as the store writes it: "Sverige, 200 g"
    # Both null when the size could not be read from the text.
    pack_amount: Number | None
    pack_unit: str | None
    price: Number  # of one pack
    unit_price: Number | None  # of one unit_price_unit
    unit_price_unit: str | None
    availability: Availability
    url: str


class ProductConversion(BaseModel):
    """"1 `unit` = `factor` of the ingredient's own unit", for one product."""

    unit: str
    factor: Number


class IngredientProduct(ProductHit):
    """A product the user accepted for an ingredient, or one suggested for it."""

    product_id: int
    status: Literal["suggested", "accepted"]
    # Whose values count for the ingredient. At most one, and accepted.
    is_default: bool
    # Used for this product's values only, before the ingredient's own.
    conversion: ProductConversion | None
    fetched_at: datetime | None  # when its page was last read, in UTC; null: never
    removed_at: datetime | None  # when the store was found not to have it any more


class ProductState(BaseModel):
    """What an ingredient's answers say of its products."""

    # The accepted products, the default first, then the suggested, the best first.
    products: list[IngredientProduct]
    # Those the user said none of these to, which are not suggested again.
    rejected_product_ids: list[int]
    # Whether products were searched for; not if its default was removed since.
    products_searched: bool
    no_product_needed: bool
    # Its place on the Products page. Done: nothing is left to answer.
    review_group: Group


def product_state(ingredient: models.Ingredient, group: Group) -> ProductState:
    return ProductState(
        products=ingredient_products(ingredient),
        rejected_product_ids=[m.product_id for m in ingredient.product_matches if m.status == "rejected"],
        products_searched=ingredient.products_searched_at is not None,
        no_product_needed=ingredient.no_product_needed,
        review_group=group,
    )


def ingredient_products(ingredient: models.Ingredient) -> list[IngredientProduct]:
    """The accepted, the default first, then the suggested, the best first.
    The rejected are left out."""
    shown = [match for match in ingredient.product_matches if match.status != "rejected"]
    return [_product(match) for match in sorted(shown, key=_place)]


def _place(match: models.ProductMatch) -> tuple[bool, bool, int, int]:
    suggested = match.status == "suggested"
    return suggested, not match.is_default, (match.rank or 0) if suggested else 0, match.id


def _product(match: models.ProductMatch) -> IngredientProduct:
    product, conversion = match.product, None
    if match.conversion_unit is not None and match.conversion_factor is not None:
        conversion = ProductConversion(unit=match.conversion_unit, factor=match.conversion_factor)
    return IngredientProduct(
        **ProductHit.model_validate(product).model_dump(),
        product_id=product.id,
        status=match.status,  # type: ignore[arg-type]
        is_default=match.is_default,
        conversion=conversion,
        fetched_at=as_utc(product.fetched_at),
        removed_at=as_utc(product.removed_at),
    )


def as_utc(time: datetime | None) -> datetime | None:
    return None if time is None else time.replace(tzinfo=UTC)
