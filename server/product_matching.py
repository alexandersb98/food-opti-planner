"""Finding products for ingredients with AI (store products spec, "Finding
matches"): `find` takes one batch of ingredients that were never searched,
`suggest` searches again for one, with the user's phrase. No FastAPI.

What the store and the AI answer is untrusted. A product is only suggested if
the ingredient's own search gave it, and a factor only counts for a unit this
module asked about. No transaction is open while either of them is asked: what
is needed is read first, and checked again under the ingredient's lock when the
suggestions are stored."""

import logging
import random
import re
from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass, field
from decimal import ROUND_HALF_UP, Decimal
from time import monotonic
from typing import Literal

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from . import line_units, models, product_review, products
from .ai.draft import IngredientToFind, Offer, OfferedProduct, Pick, ProductMatcher
from .ai.errors import AIServiceError, BadAnswerError
from .ai_usage import DailyLimitReached
from .fields import plain
from .stores.base import ProductHit, Store, StoreUnreadable
from .stores.errors import ProductNotFound, StoreUnavailable

logger = logging.getLogger("uvicorn.error")  # as in source_loader

BATCH = 10  # ingredients per call
# No search starts later than this in a call. Cloud Run stops a request at 360 s,
# and after this there must be room for a last search of about 50 s, a ranking of
# up to 90 s (`HttpxTransport`) and storing what was found. The wait for another
# run is part of it (the sum is at `store_run.WAIT`).
SEARCH_SECONDS = 200.0
MAX_SUGGESTIONS = 3  # per ingredient and search
MAX_PHRASE = 100
_CONTROL = re.compile("[\x00-\x1f\x7f-\x9f\ud800-\udfff]")

AIFailure = Literal["ai_limit", "ai_failed"]
Stopped = Literal["ai_limit", "ai_failed", "unreachable", "blocked", "unreadable"]
_AI_ERRORS = (DailyLimitReached, AIServiceError, BadAnswerError)
Conversions = Sequence[tuple[str, Decimal]]  # an ingredient's own, as `line_units` takes them


@dataclass
class Found:
    """What one call of a run did."""

    done: int = 0  # ingredients searched and stored
    with_suggestions: int = 0  # how many of those got any
    failed: list[int] = field(default_factory=list)  # their search can't be read; not stored
    remaining: int = 0  # due, without those skipped and those failed
    stopped: Stopped | None = None


@dataclass(frozen=True)
class Suggested:
    """The hits of a search for one ingredient, and why they were not ranked
    (None: they were, and the suggestions are stored)."""

    hits: list[ProductHit]
    reason: AIFailure | Literal["ai_not_configured"] | None


@dataclass(frozen=True)
class _Ingredient:
    """An ingredient as it was before the store and the AI were asked."""

    id: int
    name: str
    unit: str
    conversions: tuple[tuple[str, Decimal], ...]
    excluded: frozenset[str]  # the store's ids of the products not to suggest


# --- a run --------------------------------------------------------------------


def find(
    db: Session,
    store: Store,
    matcher: ProductMatcher,
    ingredient_ids: Collection[int] | None,
    skip: Collection[int],
    waited: float = 0,
) -> Found:
    """Suggest products for up to `BATCH` ingredients that are due, among
    `ingredient_ids` if given: at most two AI calls. What stops it is in the
    answer, with what was stored before that. When the searches take too long,
    the rest of the batch is left for the next call. While the store is left
    alone nothing is asked, as the AI's calls are counted. `waited`: how many seconds
    of its time the call has used already."""
    search_until = monotonic() + SEARCH_SECONDS - waited
    wanted = None if ingredient_ids is None else set(ingredient_ids)
    skipped = set(skip)
    due = _due(db, wanted, skipped)
    if due and store.is_left_alone():
        return Found(remaining=len(due), stopped="blocked")
    # In random order: an ingredient that always ends the run, by its search or by
    # the AI's answer, must not be what every later run starts with.
    batch = _read(db, store.key, random.sample(due, min(BATCH, len(due))))
    found = _find(db, store, matcher, batch, search_until) if batch else Found()
    found.remaining = len(_due(db, wanted, skipped | set(found.failed)))
    return found


def _due(db: Session, wanted: set[int] | None, skipped: set[int]) -> list[int]:
    ids = db.scalars(
        select(models.Ingredient.id)
        .where(product_review.DUE)
        .order_by(models.Ingredient.id)
    ).all()
    db.commit()
    return [i for i in ids if i not in skipped and (wanted is None or i in wanted)]


def _read(db: Session, store_key: str, ids: Sequence[int]) -> list[_Ingredient]:
    """The ingredients as they are now, in the order of `ids`."""
    if not ids:
        return []
    rows = db.scalars(
        select(models.Ingredient)
        .where(models.Ingredient.id.in_(ids))
        .options(
            selectinload(models.Ingredient.conversions),
            selectinload(models.Ingredient.product_matches).selectinload(models.ProductMatch.product),
        )
    ).all()
    batch = {row.id: _plain(row, store_key, ("suggested", "accepted", "rejected")) for row in rows}
    db.commit()
    return [batch[i] for i in ids if i in batch]  # one may have been deleted just now


def _plain(row: models.Ingredient, store_key: str, excluded: Collection[str]) -> _Ingredient:
    return _Ingredient(
        id=row.id,
        name=row.name,
        unit=row.unit,
        conversions=tuple(_conversions(row)),
        excluded=frozenset(
            m.product.store_id for m in row.product_matches if m.status in excluded and m.product.store == store_key
        ),
    )


def _conversions(row: models.Ingredient) -> list[tuple[str, Decimal]]:
    return [(c.unit, c.factor) for c in row.conversions]


def _find(
    db: Session, store: Store, matcher: ProductMatcher, batch: Sequence[_Ingredient], search_until: float
) -> Found:
    try:
        phrases = matcher.phrases([_to_find(ingredient) for ingredient in batch])
    except _AI_ERRORS as exc:
        return Found(stopped=_ai_failure(exc))
    found = Found()
    searched: list[tuple[_Ingredient, list[ProductHit]]] = []
    out_of_time = False
    for i, ingredient in enumerate(batch):
        # The first search always runs, so that every call gets somewhere.
        out_of_time = i > 0 and monotonic() >= search_until
        if out_of_time:
            break
        try:
            hits = products.search(store, _phrase(phrases.get(ingredient.id, ""), ingredient.name))
        except StoreUnavailable as exc:
            found.stopped = exc.reason
            break
        except (StoreUnreadable, ProductNotFound) as exc:
            logger.warning("the search for ingredient %s was not read: %s", ingredient.id, type(exc).__name__)
            found.failed.append(ingredient.id)
        except Exception:  # a bug in the reader must not end every run at this ingredient
            logger.exception("the search for ingredient %s was not read", ingredient.id)
            found.failed.append(ingredient.id)
        else:
            searched.append((ingredient, hits))
    if not searched:
        if found.stopped is None and not out_of_time:
            found.stopped = "unreadable"
        return found
    try:
        ranking = _rank(matcher, searched)
    except _AI_ERRORS as exc:
        # Nothing is stored, so this is what the user must know, also if the
        # store failed too.
        found.stopped = _ai_failure(exc)
        return found
    for ingredient, hits in searched:
        suggested = _store_found(db, store.key, ingredient, hits, ranking.get(ingredient.id, ()))
        if suggested is not None:
            found.done += 1
            found.with_suggestions += suggested > 0
    return found


def _store_found(
    db: Session, store_key: str, asked: _Ingredient, hits: Sequence[ProductHit], picks: Sequence[Pick]
) -> int | None:
    """How many were suggested, or None for an ingredient that is deleted, or
    is not due any more: the user found a product meanwhile, or needs none."""

    def change() -> int | None:
        row = products.locked_ingredient(db, asked.id)
        if not product_review.is_due(db, row.id):
            return None
        row.products_searched_at = models.now()
        return _store(db, store_key, row, asked, hits, picks, replace=False)

    try:
        return products.write(db, change)
    except products.NoSuchRow:
        return None


# --- search again -------------------------------------------------------------


def suggest(
    db: Session, store: Store, matcher: ProductMatcher | None, ingredient_id: int, phrase: str
) -> Suggested:
    """Search for one ingredient with the user's phrase and put what the AI
    picks in place of its suggestions: at most one AI call. Without a matcher,
    or when the AI fails, the hits are answered and the suggestions stay. Raises
    `NoSuchRow`, and what the store's search raises."""
    row = db.get(models.Ingredient, ingredient_id)
    if row is None:
        raise products.NoSuchRow("ingredient")
    ingredient = _plain(row, store.key, ("accepted", "rejected"))
    db.commit()
    hits = products.search(store, phrase)
    picks: Sequence[Pick] | None = None
    reason: AIFailure | Literal["ai_not_configured"] | None = None
    if matcher is None:
        reason = "ai_not_configured"
    else:
        try:
            picks = _rank(matcher, [(ingredient, hits)]).get(ingredient.id, ())
        except _AI_ERRORS as exc:
            reason = _ai_failure(exc)

    def change() -> None:
        row = products.locked_ingredient(db, ingredient_id)
        if picks is None:
            _save_hits(db, store.key, row, hits, ())
        else:
            row.products_searched_at = models.now()
            _store(db, store.key, row, ingredient, hits, picks, replace=True)

    products.write(db, change)
    return Suggested(hits, reason)


# --- the store's hits and the AI's answers --------------------------------------


def _phrase(answered: str, name: str) -> str:
    """What to search for: the AI's phrase, or the ingredient's name if it
    gave none that can be used."""
    for text in (answered, name):
        text = " ".join(_CONTROL.sub(" ", text).split())[:MAX_PHRASE].strip()
        if text:
            return text
    return name


def _candidates(ingredient: _Ingredient, hits: Sequence[ProductHit]) -> list[ProductHit]:
    """The hits that may be suggested, each product once."""
    candidates: dict[str, ProductHit] = {}
    for hit in hits:
        if hit.store_id not in ingredient.excluded:
            candidates.setdefault(hit.store_id, hit)
    return list(candidates.values())


def _rank(
    matcher: ProductMatcher, searched: Sequence[tuple[_Ingredient, list[ProductHit]]]
) -> Mapping[int, tuple[Pick, ...]]:
    """The AI's ranking; it is not asked when there is nothing to rank."""
    offers = [
        Offer(_to_find(ingredient), tuple(_offered(hit, ingredient) for hit in candidates))
        for ingredient, hits in searched
        if (candidates := _candidates(ingredient, hits))
    ]
    return matcher.rank(offers) if offers else {}


def _to_find(ingredient: _Ingredient) -> IngredientToFind:
    return IngredientToFind(ingredient.id, ingredient.name, ingredient.unit)


def _offered(hit: ProductHit, ingredient: _Ingredient) -> OfferedProduct:
    return OfferedProduct(
        id=hit.store_id,
        name=hit.name,
        brand=hit.brand,
        pack=hit.pack_text,
        price=f"{plain(hit.price)} kr",
        unit_price="" if hit.unit_price is None else f"{plain(hit.unit_price)} kr/{hit.unit_price_unit}",
        availability=hit.availability,
        convert_from=_unit_to_convert(hit, ingredient.unit, ingredient.conversions),
    )


def _unit_to_convert(hit: ProductHit, own_unit: str, conversions: Conversions) -> str | None:
    """The unit that needs a conversion before the product's price can be used:
    the pack's, else the unit price's. None when either becomes the
    ingredient's own unit already, or there is none."""
    # As the value rule decides it for a default product (`values_in_use._price`),
    # here for a hit that is no product yet.
    sold_in = [unit for unit in (hit.pack_unit, hit.unit_price_unit) if unit is not None]
    if not sold_in or any(line_units.route(unit, own_unit, conversions) is not None for unit in sold_in):
        return None
    return sold_in[0]


def _chosen(hits: Sequence[ProductHit], picks: Sequence[Pick]) -> list[tuple[ProductHit, Decimal | None]]:
    """The picked hits, with the factor answered for each. An id that is not
    among the hits is dropped, as is a second pick of a product."""
    offered = {hit.store_id: hit for hit in hits}
    chosen = []
    for pick in picks:
        hit = offered.pop(pick.id, None)
        if hit is not None:
            chosen.append((hit, pick.factor))
    return chosen[:MAX_SUGGESTIONS]


def _save_hits(
    db: Session, store_key: str, row: models.Ingredient, hits: Sequence[ProductHit], chosen: Collection[str]
) -> dict[str, models.Product]:
    """Save the hits of the chosen products, and of those a locked ingredient has
    accepted, as they are newer than what is stored. In the order of the store's
    ids, so that two transactions never wait for each other's products."""
    db.expire(row, ["product_matches"])  # as they are now that it is locked
    wanted = set(chosen) | {
        m.product.store_id for m in row.product_matches if m.status == "accepted" and m.product.store == store_key
    }
    fresh: dict[str, ProductHit] = {}
    for hit in hits:
        if hit.store_id in wanted:
            fresh.setdefault(hit.store_id, hit)
    return {store_id: products.save_hit(db, store_key, fresh[store_id], fresh=True) for store_id in sorted(fresh)}


def _store(
    db: Session,
    store_key: str,
    row: models.Ingredient,
    asked: _Ingredient,
    hits: Sequence[ProductHit],
    picks: Sequence[Pick],
    *,
    replace: bool,
) -> int:
    """Suggest the picked products for a locked ingredient, and answer how many
    were. With `replace` its other suggestions go; else the new ones come after
    them. A product the user accepted or rejected meanwhile stays as it is."""
    chosen = _chosen(_candidates(asked, hits), picks)
    saved = _save_hits(db, store_key, row, hits, [hit.store_id for hit, _ in chosen])
    db.expire(row, ["conversions"])
    conversions = _conversions(row)
    matches = {match.product_id: match for match in row.product_matches}
    suggestions = [match for match in matches.values() if match.status == "suggested"]
    rank = 0 if replace else max((match.rank or 0 for match in suggestions), default=0)
    stored: set[int] = set()
    for hit, factor in chosen:
        product = saved[hit.store_id]
        match = matches.get(product.id)
        if match is None:
            match = models.ProductMatch(product=product, product_id=product.id, status="suggested", is_default=False)
            row.product_matches.append(match)
        elif match.status != "suggested" or not replace:
            continue
        rank += 1
        match.rank = rank
        # The factor was for the unit the ingredient had when the AI was asked.
        unit = _unit_to_convert(hit, row.unit, conversions) if row.unit == asked.unit else None
        _convert(row, match, unit, factor)
        stored.add(product.id)
    if replace:
        for match in suggestions:
            if match.product_id not in stored:
                row.product_matches.remove(match)
    return len(stored)


def _convert(row: models.Ingredient, match: models.ProductMatch, unit: str | None, factor: Decimal | None) -> None:
    """Store the suggested conversion if one is needed and it is allowed."""
    products.set_conversion(row, match, None)
    factor = _rounded(factor)
    if unit is None or factor is None:
        return
    try:
        products.set_conversion(row, match, products.Conversion(unit, factor))
    except products.Refused:
        pass


def _rounded(factor: Decimal | None) -> Decimal | None:
    """As the database holds it, or None when that is 0 or has too many digits."""
    if factor is None:
        return None
    value = factor.quantize(Decimal(1).scaleb(-models.VALUE_DECIMALS), rounding=ROUND_HALF_UP)
    return value if 0 < value < Decimal(10) ** (models.VALUE_DIGITS - models.VALUE_DECIMALS) else None


def _ai_failure(exc: Exception) -> AIFailure:
    if isinstance(exc, DailyLimitReached):
        logger.info("matching products: the daily limit of AI calls is reached")
        return "ai_limit"
    logger.warning("matching products failed: %s: %s", type(exc).__name__, exc)
    return "ai_failed"
