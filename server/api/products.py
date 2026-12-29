"""/api/products and /api/ingredients/{id}/products: search the store, accept
a product for an ingredient, choose the default, give a match its own
conversion and remove a product. Errors about the store have fixed messages:
what it answered never appears in one."""

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field, StringConstraints, model_validator

from .. import models, products
from ..db import DbSession
from ..fields import NO_NUL, Number
from ..stores import base
from ..stores.errors import ProductNotFound, StoreUnavailable
from .conversions import ConversionFields
from .errors import FieldError, FieldErrors, invalid_fields
from .ingredients import Ingredient, get_ingredient
from .product_answers import ProductHit

router = APIRouter(tags=["products"])

MAX_PHRASE = 100
MAX_TEXT = 1000  # of a hit's texts, as long as a store's reader gives them

NOT_FOUND = {404: {"description": "No such ingredient, or no such accepted product of it"}}
NOT_CONFIGURED = {503: {"model": FieldErrors, "description": "Mathem is off: the server has no contact to give it"}}
STORE_FAILED = {502: {"model": FieldErrors, "description": "The store can't be reached, refuses the app, or can't be read"}}
ACCEPT_UNPROCESSABLE = {
    422: {
        "model": FieldErrors,
        "description": "Neither or both of the product and the hit, a product without a match, "
        "a hit that is not the store's, or a unit that can't have a conversion",
    }
}
UNIT_CHANGED = {409: {"model": FieldErrors, "description": "The conversion was typed for another unit of the ingredient"}}
CHANGE_UNPROCESSABLE = {422: {"model": FieldErrors, "description": "A unit that can't have a conversion"}}
REMOVE_UNPROCESSABLE = {
    422: {"model": FieldErrors, "description": "The new default is missing, or is not another accepted product"}
}

HitText = Annotated[str, StringConstraints(max_length=MAX_TEXT, pattern=NO_NUL)]
HitUnit = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=models.UNIT_LENGTH, pattern=NO_NUL),
]
HitNumber = Annotated[Number, Field(gt=0)]


class ProductHitFields(BaseModel):
    """A hit as the search answered it, sent back to accept it."""

    store_id: Annotated[str, StringConstraints(min_length=1, max_length=models.STORE_ID_LENGTH)]
    name: Annotated[HitText, StringConstraints(strip_whitespace=True, min_length=1)]
    brand: HitText
    pack_text: HitText
    pack_amount: HitNumber | None
    pack_unit: HitUnit | None
    price: HitNumber
    unit_price: HitNumber | None
    unit_price_unit: HitUnit | None
    availability: base.Availability
    url: Annotated[str, StringConstraints(max_length=models.SOURCE_URL_LENGTH)]

    @model_validator(mode="after")
    def _whole_amounts(self) -> "ProductHitFields":
        if (self.pack_amount is None) != (self.pack_unit is None):
            raise ValueError("A pack size needs both an amount and a unit")
        if (self.unit_price is None) != (self.unit_price_unit is None):
            raise ValueError("A unit price needs both a price and a unit")
        return self


class WithConversion(BaseModel):
    """A conversion says how many of the ingredient's own unit one of another
    makes, so it comes with the own unit it was typed for. If the ingredient's
    is another one by now, nothing is stored (409)."""

    conversion: ConversionFields | None = None
    ingredient_unit: Annotated[str, StringConstraints(max_length=models.UNIT_LENGTH)] | None = None

    @model_validator(mode="after")
    def _typed_for_a_unit(self) -> "WithConversion":
        if self.conversion is not None and self.ingredient_unit is None:
            raise ValueError("A conversion needs the ingredient_unit it was typed for")
        return self


class AcceptProduct(WithConversion):
    """Exactly one of `product_id` (a product the ingredient has a match with,
    such as a suggestion) and `hit`."""

    product_id: int | None = None
    hit: ProductHitFields | None = None
    # Left out, a suggestion's own conversion is dropped, as nobody agreed to
    # it, while a product accepted already keeps its conversion. Null: none.
    conversion: ConversionFields | None = None
    # Left out or null, a newly accepted product becomes the default if the
    # ingredient has none. False: it never does. True: it does, in place of
    # the one there is.
    make_default: bool | None = None


class ProductChange(WithConversion):
    # Left out: unchanged. Null: none.
    conversion: ConversionFields | None = None
    # False changes nothing.
    make_default: bool = False


def _fail(code: int, error_type: str, msg: str) -> HTTPException:
    return HTTPException(status_code=code, detail=[FieldError(loc=["store"], type=error_type, msg=msg).model_dump()])


def _store(request: Request) -> base.Store:
    store = request.app.state.store
    if store is None:
        raise _fail(
            status.HTTP_503_SERVICE_UNAVAILABLE, "store_not_configured", "Mathem is off: MATHEM_CONTACT is not set."
        )
    return store


# The app's store, for a route that needs it; answers 503 when it is off.
ActiveStore = Annotated[base.Store, Depends(_store)]


def _store_failed(exc: ProductNotFound | StoreUnavailable | base.StoreUnreadable) -> HTTPException:
    if isinstance(exc, StoreUnavailable) and exc.reason == "blocked":
        return _fail(status.HTTP_502_BAD_GATEWAY, "store_blocked", "Mathem refuses the app for now. Try again later.")
    if isinstance(exc, StoreUnavailable):
        return _fail(status.HTTP_502_BAD_GATEWAY, "store_unreachable", "Mathem can't be reached. Try again later.")
    return _fail(
        status.HTTP_502_BAD_GATEWAY, "store_unreadable", "Mathem's page couldn't be read. The site may have changed."
    )


def _answered(exc: products.NoSuchRow | products.Refused | products.UnitChanged) -> HTTPException:
    if isinstance(exc, products.UnitChanged):
        error = FieldError(
            loc=["body", "ingredient_unit"], type="unit_changed",
            msg="The ingredient is measured in another unit now, so the conversion was not stored.",
        )
        return HTTPException(status_code=status.HTTP_409_CONFLICT, detail=[error.model_dump()])
    if isinstance(exc, products.NoSuchRow):
        return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"No such {exc}")
    return invalid_fields([FieldError(loc=exc.loc, type=exc.type, msg=exc.msg)])


def _conversion(body: AcceptProduct | ProductChange) -> products.Conversion | None | products.Keep:
    if "conversion" not in body.model_fields_set:
        return products.KEEP
    fields = body.conversion
    return None if fields is None else products.Conversion(fields.unit, fields.factor, body.ingredient_unit)


@router.get("/products/search", responses={**NOT_CONFIGURED, **STORE_FAILED})
def search_products(
    q: Annotated[str, Query(), StringConstraints(strip_whitespace=True, min_length=1, max_length=MAX_PHRASE)],
    store: ActiveStore,
) -> list[ProductHit]:
    """The store's first hits for a phrase, at most 20. Stores nothing."""
    try:
        hits = products.search(store, q)
    except (ProductNotFound, StoreUnavailable, base.StoreUnreadable) as exc:
        raise _store_failed(exc) from None
    return [ProductHit.model_validate(hit) for hit in hits]


@router.post(
    "/ingredients/{ingredient_id}/products",
    responses={**NOT_FOUND, **UNIT_CHANGED, **ACCEPT_UNPROCESSABLE, **NOT_CONFIGURED},
)
def accept_product(ingredient_id: int, body: AcceptProduct, store: ActiveStore, db: DbSession) -> Ingredient:
    """Accept a product, then read its page for the nutrition and the price of
    today. A page that can't be read is no error: `fetched_at` stays as it was,
    and a product whose page was read before keeps all it had."""
    if body.hit is not None and body.product_id is None:
        choice: int | base.ProductHit = base.ProductHit(**body.hit.model_dump())
    elif body.product_id is not None and body.hit is None:
        choice = body.product_id
    else:
        raise invalid_fields([FieldError(loc=["body"], type="one_product", msg="Give either product_id or hit")])
    try:
        products.accept(
            db, store, ingredient_id, choice, conversion=_conversion(body), make_default=body.make_default
        )
    except (products.NoSuchRow, products.Refused, products.UnitChanged) as exc:
        raise _answered(exc) from None
    return get_ingredient(ingredient_id, db)


@router.put(
    "/ingredients/{ingredient_id}/products/{product_id}",
    responses={**NOT_FOUND, **UNIT_CHANGED, **CHANGE_UNPROCESSABLE},
)
def change_product(ingredient_id: int, product_id: int, body: ProductChange, db: DbSession) -> Ingredient:
    """Make an accepted product the default, or set or clear its conversion."""
    try:
        products.change_match(
            db, ingredient_id, product_id, conversion=_conversion(body), make_default=body.make_default
        )
    except (products.NoSuchRow, products.Refused, products.UnitChanged) as exc:
        raise _answered(exc) from None
    return get_ingredient(ingredient_id, db)


@router.delete("/ingredients/{ingredient_id}/products/{product_id}", responses={**NOT_FOUND, **REMOVE_UNPROCESSABLE})
def remove_product(
    ingredient_id: int, product_id: int, db: DbSession, new_default: int | Literal["none"] | None = None
) -> Ingredient:
    """Remove an accepted product. When it is the default and others are
    accepted, `new_default` says which one takes over, or "none"."""
    try:
        products.remove_match(db, ingredient_id, product_id, new_default)
    except (products.NoSuchRow, products.Refused) as exc:
        raise _answered(exc) from None
    return get_ingredient(ingredient_id, db)
