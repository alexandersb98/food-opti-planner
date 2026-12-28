"""Which value of an ingredient counts (store products spec, "The value rule in
detail"): for each attribute on its own, the default product's, else the
ingredient's own (generic), else none (missing). The one place that decides;
recipe totals, the planner and the ingredient API all ask it. Values are exact
fractions per one of the ingredient's own unit. No FastAPI."""

from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from decimal import Decimal
from fractions import Fraction
from typing import Literal

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import line_units, models, units
from .stores.base import PRICE_KEY

Origin = Literal["product", "generic", "missing"]

# A product's nutrition is per this many of its `nutrition_basis`.
NUTRITION_PER = 100

# How many times a product's price per piece may be its price by weight or
# volume, or the other way round, before the store's piece is taken for another
# than the ingredient's. Pieces of one food differ in weight, and an estimated
# "1 st = 150 g" is rough, but a bag is many times one onion.
SAME_PIECE = 2


@dataclass(frozen=True)
class Problem:
    """The default product has a value, but nothing converts it: `from_unit` is
    the product's unit (for a price the pack's, or the unit price's when the
    pack's size is unknown, or "" when there is neither), `to_unit` the one it
    doesn't convert to, the ingredient's own."""

    from_unit: str
    to_unit: str


@dataclass(frozen=True)
class ValueInUse:
    per_unit: Fraction | None  # per one of the ingredient's own unit; None: missing
    origin: Origin
    problem: Problem | None = None


@dataclass(frozen=True)
class StoreColumn:
    """The column of a store that fills an attribute."""

    id: int
    unit: str
    is_price: bool


class ValueRule:
    """`columns` are the stores' mapped columns, by store key and attribute id.
    Without any, every value is the ingredient's own. Once loaded the rule
    reads only the rows it is given: load ingredients with
    `queries.with_product`, or each asks the database for its product."""

    def __init__(self, columns: Mapping[tuple[str, int], StoreColumn] | None = None):
        self._columns = dict(columns or {})
        self._prices = {attribute_id for (_, attribute_id), column in self._columns.items() if column.is_price}

    @classmethod
    def load(cls, db: Session) -> "ValueRule":
        rows = db.execute(
            select(
                models.DataSource.key, models.SourceColumn.attribute_id,
                models.SourceColumn.id, models.SourceColumn.key, models.SourceColumn.unit,
            )
            .join(models.DataSource, models.DataSource.id == models.SourceColumn.source_id)
            .where(
                models.DataSource.kind == "store",
                models.SourceColumn.attribute_id.is_not(None),
                models.SourceColumn.withdrawn.is_(False),
            )
        )
        return cls(
            {
                (store, attribute_id): StoreColumn(column_id, unit, key == PRICE_KEY)
                for store, attribute_id, column_id, key, unit in rows
            }
        )

    def is_price(self, attribute: models.Attribute) -> bool:
        """Whether a store's price fills the attribute."""
        return attribute.id in self._prices

    def value(self, ingredient: models.Ingredient, attribute: models.Attribute) -> ValueInUse:
        return self.values(ingredient, [attribute])[attribute.id]

    def values(
        self, ingredient: models.Ingredient, attributes: Iterable[models.Attribute]
    ) -> dict[int, ValueInUse]:
        """The value in use of each attribute, by its id."""
        own = {v.attribute_id: v.value for v in ingredient.values}
        match = ingredient.default_match
        nutrition = {} if match is None else {v.column_id: v.value for v in match.product.values}
        found = {}
        for attribute in attributes:
            column = None if match is None else self._columns.get((match.product.store, attribute.id))
            answer = None
            if match is not None and column is not None:
                answer = _product_value(ingredient, attribute, match, column, nutrition)
            if isinstance(answer, Fraction):
                found[attribute.id] = ValueInUse(answer, "product")
                continue
            typed = own.get(attribute.id)
            if typed is None:  # no row, or a blank one
                found[attribute.id] = ValueInUse(None, "missing", answer)
            else:
                found[attribute.id] = ValueInUse(Fraction(typed) / Fraction(ingredient.basis), "generic", answer)
        return found


def _product_value(
    ingredient: models.Ingredient,
    attribute: models.Attribute,
    match: models.ProductMatch,
    column: StoreColumn,
    nutrition: Mapping[int, Decimal],
) -> Fraction | Problem | None:
    """The product's value for the attribute per one of the ingredient's own
    unit, why it can't be used, or None when the product has none."""
    to_attribute = units.ratio(column.unit, attribute.unit)
    if to_attribute is None:
        # A mapping always converts, so only a changed unit catalogue does this.
        return Problem(column.unit, attribute.unit)
    if column.is_price:
        found = _price(ingredient, match)
    else:
        found = _nutrition(ingredient, match, nutrition.get(column.id))
    return found * to_attribute if isinstance(found, Fraction) else found


def _nutrition(
    ingredient: models.Ingredient, match: models.ProductMatch, value: Decimal | None
) -> Fraction | Problem | None:
    basis = match.product.nutrition_basis
    if value is None or basis is None:
        return None
    route = _route(ingredient, match, basis)
    return Problem(basis, ingredient.unit) if route is None else Fraction(value) / (NUTRITION_PER * route.factor)


def _price(ingredient: models.Ingredient, match: models.ProductMatch) -> Fraction | Problem:
    """Any price that converts is used, the pack's before the unit price. But
    first both without the ingredient's own conversions: its "1 st = 60 g" is
    one onion, and the store's "1 st" may be a whole bag. For the same reason
    a price per piece gives way to one by weight or volume that is far from it."""
    product = match.product
    prices = []  # each per one of a unit; a pack of unknown size has none
    if product.pack_amount and product.pack_unit:
        prices.append((Fraction(product.price) / Fraction(product.pack_amount), product.pack_unit))
    if product.unit_price is not None and product.unit_price_unit:
        prices.append((Fraction(product.unit_price), product.unit_price_unit))
    for own_conversions in (False, True):
        for price, unit in prices:
            route = _route(ingredient, match, unit, own_conversions)
            if route is None:
                continue
            chosen = price / route.factor
            by_match = route.via is not None and route.via == match.conversion_unit
            if _is_counted(unit) and not by_match:
                measured = _measured(ingredient, match, prices)
                if measured is not None and max(chosen, measured) > SAME_PIECE * min(chosen, measured):
                    return measured
            return chosen
    return Problem(prices[0][1] if prices else "", ingredient.unit)


def _measured(
    ingredient: models.Ingredient, match: models.ProductMatch, prices: list[tuple[Fraction, str]]
) -> Fraction | None:
    """The first of the prices that is by weight or volume and converts. A unit
    price per litre may be of the food as prepared (stock from cubes), so it
    counts only for a product that is itself measured in ml."""
    product = match.product
    for price, unit in prices:
        parsed = units.parse(unit)
        if parsed is not None and parsed.category in ("mass", "volume"):
            if parsed.category == "volume" and unit != product.pack_unit and product.nutrition_basis != "ml":
                continue
            route = _route(ingredient, match, unit)
            if route is not None:
                return price / route.factor
    return None


def _is_counted(unit: str) -> bool:
    """Whether it is a catalogue unit for pieces, such as "st"."""
    parsed = units.parse(unit)
    return parsed is not None and parsed.category is None


def _route(
    ingredient: models.Ingredient, match: models.ProductMatch, unit: str, own_conversions: bool = True
) -> line_units.Route | None:
    """How one of the product's `unit` becomes the ingredient's own unit, or
    None: by the unit catalogue, the match's conversion and, with
    `own_conversions`, the ingredient's. The match's comes before those, and
    replaces those it converts with: a product with "1 l = 900 g" must not use
    the ingredient's "1 ml = 1 g" for its nutrition per 100 ml."""
    conversions = [(c.unit, c.factor) for c in ingredient.conversions] if own_conversions else []
    if match.conversion_unit is not None and match.conversion_factor is not None:
        matched = match.conversion_unit
        others = [c for c in conversions if units.ratio(c[0], matched) is None]
        conversions = [(matched, match.conversion_factor), *others]
    return line_units.route(unit, ingredient.unit, conversions)
