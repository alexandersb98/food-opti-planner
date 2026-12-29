"""Store products and their matches with ingredients: search, accept, change
and remove (store products spec, "Finding matches" and "Screens"). A product's
values are never copied to an ingredient. No FastAPI.

Every change of an ingredient's matches locks the ingredient's row first, and
every change of a product locks the product's, always in that order. SQLite has
no row locks and two ingredients can add the same product at once, so a change
that a constraint refuses is made again on what the other one stored (`write`).
No function here fetches while a transaction is open."""

import logging
from collections.abc import Callable, Collection, Mapping
from dataclasses import dataclass
from decimal import Decimal
from typing import Literal

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from sqlalchemy.orm.exc import StaleDataError

from . import conversions, models, units
from .db import ROW_LOCK
from .stores.base import ProductHit, ProductPage, Store, StoreUnreadable
from .stores.errors import ProductNotFound, StoreUnavailable

logger = logging.getLogger("uvicorn.error")  # as in source_loader

MAX_HITS = 20
ATTEMPTS = 3


class NoSuchRow(Exception):
    """The ingredient, or its accepted product, is not there."""


class Refused(Exception):
    """The request breaks a rule; `loc` is where in it."""

    def __init__(self, loc: list[str | int], error_type: str, msg: str):
        super().__init__(error_type)
        self.loc = loc
        self.type = error_type
        self.msg = msg


class UnitChanged(Exception):
    """The conversion was typed for another unit than the ingredient has now."""


@dataclass(frozen=True)
class Conversion:
    """"1 `unit` = `factor` of the ingredient's own unit", for one match."""

    unit: str
    factor: Decimal
    # The ingredient's own unit when the factor was typed, if a person typed it.
    typed_for: str | None = None


class Keep:
    """In place of a conversion: leave the match's as it is."""


KEEP = Keep()


def search(store: Store, phrase: str) -> list[ProductHit]:
    return store.search(phrase)[:MAX_HITS]


# --- products ----------------------------------------------------------------


def save_hit(db: Session, store_key: str, hit: ProductHit, *, fresh: bool = False) -> models.Product:
    """The product of a hit, made if it is new. The hit fills it only as long as
    its page was never read, as a hit may be older than what the page said. A
    `fresh` hit, which the server just fetched itself, always does, and the
    store has the product: what only the page gives and `fetched_at` stay."""
    product = db.scalar(
        select(models.Product)
        .where(models.Product.store == store_key, models.Product.store_id == hit.store_id)
        .with_for_update(**ROW_LOCK)
        .execution_options(populate_existing=True)
    )
    if product is None:
        product = models.Product(store=store_key, store_id=hit.store_id)
        _apply_hit(product, hit)
        db.add(product)
        db.flush()
    elif fresh or product.fetched_at is None:
        _apply_hit(product, hit)
        if fresh:
            product.removed_at = None
    return product


def _apply_hit(product: models.Product, hit: ProductHit) -> None:
    product.name = hit.name
    product.brand = hit.brand
    product.pack_text = hit.pack_text
    product.pack_amount = hit.pack_amount
    product.pack_unit = hit.pack_unit
    product.price = hit.price
    product.unit_price = hit.unit_price
    product.unit_price_unit = hit.unit_price_unit
    product.availability = hit.availability
    product.url = hit.url


def apply_page(db: Session, product: models.Product, page: ProductPage) -> None:
    """Write a page that was just read to its product, in place of all it had:
    a nutrient the page no longer lists loses its value. The caller commits,
    and holds the product's row lock."""
    _apply_hit(product, page.hit)
    product.category = page.category
    product.ingredients_text = page.ingredients_text
    product.nutrition_basis = page.nutrition_basis
    columns = db.execute(
        select(models.SourceColumn.key, models.SourceColumn.id)
        .join(models.DataSource, models.DataSource.id == models.SourceColumn.source_id)
        .where(models.DataSource.key == product.store)
        .order_by(models.SourceColumn.id)
    ).all()
    # A stored row is changed rather than replaced, as its primary key stays.
    stored = {value.column_id: value for value in product.values}
    values = []
    for key, column_id in columns:
        if key in page.nutrition:
            row = stored.get(column_id) or models.ProductValue(column_id=column_id)
            row.value = page.nutrition[key]
            values.append(row)
    product.values = values
    product.fetched_at = models.now()
    product.removed_at = None


# --- matches -----------------------------------------------------------------


def accept(
    db: Session,
    store: Store,
    ingredient_id: int,
    choice: int | ProductHit,
    *,
    conversion: Conversion | None | Keep = KEEP,
    make_default: bool | None = None,
) -> None:
    """Accept a product for an ingredient: the id of one it has a match with
    already, or a hit. Then read the product's page. The match is stored
    before that, so it stands, with the price known, whatever the page gives.

    A newly accepted product becomes the default when the ingredient has none,
    unless `make_default` is False. With True it does in any case, also one
    that was accepted already. A product accepted already keeps its conversion with
    `KEEP`; a suggestion's was not agreed to, so there it goes."""
    if isinstance(choice, ProductHit):
        _check_address(store, choice)

    def change() -> tuple[int, str]:
        ingredient = locked_ingredient(db, ingredient_id)
        match = _match_to_accept(db, store, ingredient, choice)
        has_default = any(m.is_default for m in ingredient.product_matches)
        becomes_default = make_default or (make_default is None and match.status != "accepted" and not has_default)
        if match.status != "accepted" or not isinstance(conversion, Keep):
            set_conversion(ingredient, match, None if isinstance(conversion, Keep) else conversion)
        match.status = "accepted"
        if becomes_default:
            _set_default(db, ingredient, match)
        if ingredient.products_searched_at is None:
            ingredient.products_searched_at = models.now()
        ingredient.no_product_needed = False
        db.flush()  # gives a new match its product's id
        return match.product_id, match.product.url

    product_id, url = write(db, change)
    _read_page(db, store, product_id, url)


def change_match(
    db: Session, ingredient_id: int, product_id: int, *, conversion: Conversion | None | Keep, make_default: bool
) -> None:
    """Make an accepted product the default, or set or clear its conversion."""

    def change() -> None:
        ingredient = locked_ingredient(db, ingredient_id)
        match = _accepted(ingredient, product_id)
        if not isinstance(conversion, Keep):
            set_conversion(ingredient, match, conversion)
        if make_default:
            _set_default(db, ingredient, match)

    write(db, change)


def remove_match(
    db: Session, ingredient_id: int, product_id: int, new_default: int | Literal["none"] | None
) -> None:
    """Take an accepted product off an ingredient. The product stays, and may
    be suggested again. `new_default` counts only when the default goes: the
    product that takes over, or "none"; it must be given if there is a choice."""

    def change() -> None:
        ingredient = locked_ingredient(db, ingredient_id)
        match = _accepted(ingredient, product_id)
        heir = None
        if match.is_default:
            others = {m.product_id: m for m in ingredient.product_matches if m.status == "accepted" and m is not match}
            if new_default is None and others:
                raise Refused(
                    ["query", "new_default"], "new_default_required", "Choose which product becomes the default, or none."
                )
            if isinstance(new_default, int):
                heir = others.get(new_default)
                if heir is None:
                    raise Refused(
                        ["query", "new_default"], "unknown_product", "No such accepted product of this ingredient"
                    )
        ingredient.product_matches.remove(match)
        db.flush()  # the default is gone before another one is set
        if heir is not None:
            heir.is_default = True

    write(db, change)


def reject_suggestions(db: Session, ingredient_id: int, product_ids: Collection[int]) -> None:
    """Reject these of an ingredient's suggestions, the ones the user saw. A
    rejected match has no conversion."""

    def change() -> None:
        ingredient = locked_ingredient(db, ingredient_id)
        for match in ingredient.product_matches:
            if match.status == "suggested" and match.product_id in product_ids:
                match.status = "rejected"
                set_conversion(ingredient, match, None)

    write(db, change)


def undo_reject(db: Session, ingredient_id: int, suggestions: Mapping[int, Conversion | None]) -> None:
    """Suggest rejected products again, by product id, with the conversion each
    had. One that someone accepted since stays accepted."""

    def change() -> None:
        ingredient = locked_ingredient(db, ingredient_id)
        for match in ingredient.product_matches:
            if match.status == "rejected" and match.product_id in suggestions:
                _suggest_again(ingredient, match, suggestions[match.product_id])

    write(db, change)


def undo_accept(
    db: Session,
    ingredient_id: int,
    product_id: int,
    *,
    was: Literal["suggested", "rejected"] | None,
    conversion: Conversion | None,
    default_product_id: int | None,
    searched: bool,
) -> None:
    """Take back the accept of one product. Its match is again what it `was`
    (None: there was none), and `default_product_id`, the default before, is
    it again if this product still is the default and that one is still
    accepted. Not `searched`: only the accept made it count as searched for.
    Does nothing when the product is not accepted any more."""

    def change() -> None:
        ingredient = locked_ingredient(db, ingredient_id)
        match = next((m for m in ingredient.product_matches if m.product_id == product_id), None)
        if match is None or match.status != "accepted":
            return
        was_default, match.is_default = match.is_default, False
        if was == "suggested":
            _suggest_again(ingredient, match, conversion)
        elif was == "rejected":
            match.status = "rejected"
            set_conversion(ingredient, match, None)
        else:
            ingredient.product_matches.remove(match)
        if not searched:
            ingredient.products_searched_at = None
        db.flush()  # the default is gone before another one is set
        for other in ingredient.product_matches:
            if was_default and other.product_id == default_product_id and other.status == "accepted":
                other.is_default = True

    write(db, change)


def _suggest_again(ingredient: models.Ingredient, match: models.ProductMatch, conversion: Conversion | None) -> None:
    """A conversion that is not allowed any more is left out."""
    match.status = "suggested"
    try:
        set_conversion(ingredient, match, conversion)
    except (Refused, UnitChanged):
        set_conversion(ingredient, match, None)


def set_no_product_needed(db: Session, ingredient_id: int, no_product_needed: bool) -> None:
    def change() -> None:
        locked_ingredient(db, ingredient_id).no_product_needed = no_product_needed

    write(db, change)


def write[T](db: Session, change: Callable[[], T]) -> T:
    """Make the change and commit. If someone else stored the same product or
    match, or another default, in the meantime, make it again on theirs. So
    `change` may run more than once: it reads all it needs itself."""
    for attempt in range(1, ATTEMPTS + 1):
        try:
            result = change()
            db.commit()
            return result
        except (IntegrityError, StaleDataError):
            db.rollback()
            if attempt == ATTEMPTS:
                raise
        except BaseException:
            db.rollback()
            raise
    raise AssertionError("unreachable: the last attempt returns or raises")


def locked_ingredient(db: Session, ingredient_id: int) -> models.Ingredient:
    """The ingredient as it is now, which nobody else can change (its unit
    included) before this transaction ends. Read its matches after this.
    Raises `NoSuchRow`."""
    ingredient = db.get(models.Ingredient, ingredient_id, with_for_update=ROW_LOCK, populate_existing=True)
    if ingredient is None:
        raise NoSuchRow("ingredient")
    return ingredient


def _accepted(ingredient: models.Ingredient, product_id: int) -> models.ProductMatch:
    for match in ingredient.product_matches:
        if match.product_id == product_id and match.status == "accepted":
            return match
    raise NoSuchRow("product")


def _check_address(store: Store, hit: ProductHit) -> None:
    """The hit comes from the browser: its address is what gets fetched, so it
    must be a product's at this store, and this product's."""
    store_id = store.product_id(hit.url)
    if store_id is None:
        raise Refused(["body", "hit", "url"], "not_a_store_address", "This is not the address of a product at the store.")
    if store_id != hit.store_id:
        raise Refused(["body", "hit", "store_id"], "another_product", "The address is another product's.")


def _match_to_accept(
    db: Session, store: Store, ingredient: models.Ingredient, choice: int | ProductHit
) -> models.ProductMatch:
    if isinstance(choice, ProductHit):
        product = save_hit(db, store.key, choice)
        for match in ingredient.product_matches:
            if match.product_id == product.id:
                return match
        match = models.ProductMatch(product=product, product_id=product.id, status="suggested", is_default=False)
        ingredient.product_matches.append(match)
        return match
    for match in ingredient.product_matches:
        if match.product_id == choice:
            return match
    raise Refused(["body", "product_id"], "unknown_product", "No such product of this ingredient")


def set_conversion(
    ingredient: models.Ingredient, match: models.ProductMatch, conversion: Conversion | None
) -> None:
    """Give the match a conversion, or None for none. Raises `Refused` for a
    unit that can't have one, and `UnitChanged`. The ingredient must be locked."""
    if conversion is None:
        match.conversion_unit = match.conversion_factor = None
        return
    if conversion.typed_for is not None and units.ratio(conversion.typed_for, ingredient.unit) != 1:
        raise UnitChanged
    # It may repeat a unit the ingredient has a conversion for: it wins, for
    # this product only.
    error = conversions.unit_error(ingredient, conversion.unit, [])
    if error is not None:
        raise Refused(["body", "conversion", "unit"], *error)
    match.conversion_unit = units.normalise(conversion.unit)
    match.conversion_factor = conversion.factor


def _set_default(db: Session, ingredient: models.Ingredient, match: models.ProductMatch) -> None:
    for other in ingredient.product_matches:
        if other is not match:
            other.is_default = False
    db.flush()  # one at a time has it, checked row by row
    match.is_default = True


def _read_page(db: Session, store: Store, product_id: int, url: str) -> None:
    """Fetch an accepted product's page and store it. A page that can't be had
    is no error: the product keeps what it has, and a refresh tries again."""
    try:
        page = store.product(url)
    except (ProductNotFound, StoreUnavailable, StoreUnreadable) as exc:
        logger.warning("the page of product %s was not read: %s", product_id, type(exc).__name__)
        return
    except Exception:  # a bug in the reader must not fail an accept that is stored
        logger.exception("the page of product %s was not read", product_id)
        return

    def change() -> None:
        product = db.get(models.Product, product_id, with_for_update=ROW_LOCK, populate_existing=True)
        if product is not None:
            apply_page(db, product, page)

    write(db, change)
