"""Refreshing accepted products from their pages, one batch per call (store
products spec, "Fetching from Mathem"). Each page is stored before the next is
fetched, so whatever ends a call, the pages before it are kept. No FastAPI.

The locks are taken in the order `products` gives: ingredients, then product.
No transaction is open during a fetch."""

import logging
import random
from collections.abc import Collection
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Literal

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from . import models, products
from .db import ROW_LOCK
from .stores.base import ProductPage, Store, StoreUnreadable
from .stores.errors import ProductNotFound, StoreUnavailable

logger = logging.getLogger("uvicorn.error")  # as in source_loader

BATCH = 10
MAX_AGE = timedelta(days=7)

Stopped = Literal["unreachable", "blocked", "unreadable"]


@dataclass
class Refreshed:
    cutoff: datetime
    done: int = 0  # products brought up to date, those found removed included
    failed: list[int] = field(default_factory=list)
    remaining: int = 0  # still due, without the failed and the skipped
    stopped: Stopped | None = None
    rematch: list[int] = field(default_factory=list)  # ingredients whose default is gone since this call


def refresh(
    db: Session, store: Store, *, force: bool = False, cutoff: datetime | None = None, skip: Collection[int] = ()
) -> Refreshed:
    """Read the pages of up to `BATCH` accepted products last read before the
    cutoff. A run gives the first answer's cutoff back in its later calls, so
    that it ends. `cutoff` is UTC without a zone; `skip` are the run's failed."""
    now = models.now()
    if cutoff is None:
        cutoff = now if force else now - MAX_AGE
    # After now, products would stay due once they were read.
    answer = Refreshed(cutoff=min(cutoff, now))
    left_out = set(skip)
    due = _due(db, store, answer.cutoff, left_out)
    # In random order: ten pages that never read, or one that always times out,
    # end a run, and must not be what every later run starts with.
    for product_id, store_id, url in random.sample(due, min(BATCH, len(due))):
        try:
            page = _read(store, product_id, store_id, url)
        except StoreUnavailable as exc:
            answer.stopped = exc.reason
            break
        except StoreUnreadable:
            answer.failed.append(product_id)
            continue
        if page is None:
            answer.rematch += _store_removed(db, product_id)
        else:
            _store_page(db, product_id, page)
        answer.done += 1
    if answer.failed and not answer.done and answer.stopped is None:
        answer.stopped = "unreadable"
    answer.rematch = sorted(set(answer.rematch))
    answer.remaining = len(_due(db, store, answer.cutoff, left_out.union(answer.failed)))
    return answer


def _due(db: Session, store: Store, cutoff: datetime, left_out: set[int]) -> list[tuple[int, str, str]]:
    """The ids, store ids and addresses of the products to read. Ends the transaction."""
    accepted = select(models.ProductMatch.product_id).where(models.ProductMatch.status == "accepted")
    rows = db.execute(
        select(models.Product.id, models.Product.store_id, models.Product.url).where(
            models.Product.store == store.key,
            models.Product.id.in_(accepted),
            or_(models.Product.fetched_at.is_(None), models.Product.fetched_at < cutoff),
        )
    ).all()
    db.rollback()
    return [(row.id, row.store_id, row.url) for row in rows if row.id not in left_out]


def _read(store: Store, product_id: int, store_id: str, url: str) -> ProductPage | None:
    """The product's page, or None when the store no longer has the product.
    Raises `StoreUnavailable`, or `StoreUnreadable` for any other failure."""
    try:
        page = store.product(url)
    except ProductNotFound:
        return None
    except StoreUnavailable:
        raise
    except StoreUnreadable as exc:
        logger.warning("the page of product %s was not read: %s", product_id, type(exc).__name__)
        raise
    except Exception as exc:  # a bug in the reader is about this page, and must not end every run
        logger.exception("the page of product %s was not read", product_id)
        raise StoreUnreadable("unexpected failure") from exc
    if page.hit.store_id != store_id:
        logger.warning("the page of product %s is another product's", product_id)
        raise StoreUnreadable("the page is another product's")
    return page


def _store_page(db: Session, product_id: int, page: ProductPage) -> None:
    def change() -> None:
        product = _locked_product(db, product_id)
        if product is not None:
            products.apply_page(db, product, page)

    products.write(db, change)


def _store_removed(db: Session, product_id: int) -> list[int]:
    """Mark a product the store no longer has, keeping its last known values.
    Answers the ingredients that have it as default, now due for matching. A
    product marked before only counts as checked, so that a run ends."""

    def change() -> list[int]:
        defaults = (
            select(models.ProductMatch.ingredient_id)
            .where(models.ProductMatch.product_id == product_id, models.ProductMatch.is_default)
        )  # fmt: skip
        ingredients = db.scalars(
            select(models.Ingredient)
            .where(models.Ingredient.id.in_(defaults))
            .order_by(models.Ingredient.id)
            .with_for_update(**ROW_LOCK)
            .execution_options(populate_existing=True)
        ).all()
        product = _locked_product(db, product_id)
        if product is None:
            return []
        product.fetched_at = models.now()
        if product.removed_at is not None:
            return []
        product.removed_at = product.fetched_at
        # Asked again: a default may have changed while its ingredient's lock was waited for.
        still = set(db.scalars(defaults))
        rematch = [ingredient for ingredient in ingredients if ingredient.id in still]
        for ingredient in rematch:
            ingredient.products_searched_at = None
        return [ingredient.id for ingredient in rematch]

    return products.write(db, change)


def _locked_product(db: Session, product_id: int) -> models.Product | None:
    return db.get(models.Product, product_id, with_for_update=ROW_LOCK, populate_existing=True)
