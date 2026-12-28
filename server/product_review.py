"""Which ingredients still need a product (store products spec, "Screens"): the
one rule behind the Products page, the number in the Contents and the group in
an ingredient's own answer. No FastAPI.

Every ingredient is in one group. It is done when it is marked No product
needed, when its default product is still sold, or when it has accepted
products and the user chose none of them as the default. The suggestions left
over after an accept don't count then. One whose default the store no longer
has is not done: replacements are reviewed like any suggestion (decision 11)."""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Literal

from sqlalchemy import ColumnElement, and_, case, func, not_, or_, select
from sqlalchemy.orm import Session, selectinload

from . import models
from .models import Ingredient, ProductMatch


def _has(*conditions: ColumnElement[bool]) -> ColumnElement[bool]:
    return Ingredient.product_matches.any(and_(*conditions))


_settled = or_(
    _has(ProductMatch.is_default, ProductMatch.product.has(models.Product.removed_at.is_(None))),
    and_(not_(_has(ProductMatch.is_default)), _has(ProductMatch.status == "accepted")),
)
_open = and_(Ingredient.no_product_needed.is_(False), not_(_settled))
_suggested = _has(ProductMatch.status == "suggested")
_searched = Ingredient.products_searched_at.is_not(None)

TO_REVIEW = and_(_open, _suggested)
WITHOUT_MATCH = and_(_open, not_(_suggested), _searched)
NEVER_SEARCHED = and_(_open, not_(_suggested), not_(_searched))
NO_PRODUCT = Ingredient.no_product_needed
TO_REPLACE = and_(NEVER_SEARCHED, _has(ProductMatch.is_default))  # its default is then one the store removed
SOLD_OUT = and_(
    not_(NO_PRODUCT),
    _has(
        ProductMatch.is_default,
        ProductMatch.product.has(and_(models.Product.removed_at.is_(None), models.Product.availability == "sold_out")),
    ),
)

Group = Literal["to_review", "without_match", "never_searched", "done"]
_group = case(
    (TO_REVIEW, "to_review"), (WITHOUT_MATCH, "without_match"), (NEVER_SEARCHED, "never_searched"), else_="done"
)


def groups(db: Session, ingredient_id: int | None = None) -> Mapping[int, Group]:
    """The group of each ingredient, or of one."""
    query = select(Ingredient.id, _group)
    if ingredient_id is not None:
        query = query.where(Ingredient.id == ingredient_id)
    return {id_: group for id_, group in db.execute(query)}


@dataclass(frozen=True)
class Review:
    to_review: Sequence[Ingredient]
    without_match: Sequence[Ingredient]
    no_product: Sequence[Ingredient]  # marked No product needed; among the done
    # Among those never searched for: the store has removed the default, and
    # replacements have not been looked for yet.
    to_replace: Sequence[Ingredient]
    sold_out: Sequence[Ingredient]  # the default is sold out, and stays in use; among the done
    never_searched: int
    done: int
    accepted_products: int  # different ones, those removed included
    never_read: int  # those of them whose page was never read
    oldest_check: datetime | None  # when the one read longest ago was read


def count_to_review(db: Session) -> int:
    return db.scalar(select(func.count()).select_from(Ingredient).where(TO_REVIEW)) or 0


def review(db: Session) -> Review:
    """The lists by name, in a few queries, and the counts."""
    rows = db.execute(
        select(Ingredient, _group)
        .where(or_(NO_PRODUCT, TO_REVIEW, WITHOUT_MATCH, TO_REPLACE, SOLD_OUT))
        .options(
            selectinload(Ingredient.conversions),
            selectinload(Ingredient.product_matches).selectinload(ProductMatch.product),
        )
        .execution_options(populate_existing=True)
    ).all()
    lists: dict[str, list[Ingredient]] = {"to_review": [], "without_match": [], "no_product": [], "to_replace": [], "sold_out": []}
    others = {"never_searched": "to_replace", "done": "sold_out"}
    for ingredient, group in sorted(rows, key=lambda row: (row[0].name.casefold(), row[0].id)):
        lists["no_product" if ingredient.no_product_needed else others.get(group, group)].append(ingredient)
    total, never = db.execute(select(func.count(), func.count(case((NEVER_SEARCHED, 1)))).select_from(Ingredient)).one()
    accepted = select(ProductMatch.product_id).where(ProductMatch.status == "accepted")
    products, never_read, oldest = db.execute(
        select(
            func.count(), func.count(case((models.Product.fetched_at.is_(None), 1))), func.min(models.Product.fetched_at)
        ).where(models.Product.id.in_(accepted))
    ).one()
    return Review(
        **lists,
        never_searched=never,
        done=total - never - len(lists["to_review"]) - len(lists["without_match"]),
        accepted_products=products,
        never_read=never_read,
        oldest_check=oldest,
    )
