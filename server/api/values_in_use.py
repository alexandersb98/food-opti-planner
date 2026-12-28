"""The ingredient API's `values_in_use`: what counts for each attribute, and
where it comes from (the value rule, `server/values_in_use.py`)."""

from fractions import Fraction

from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import models, values_in_use
from ..fields import plain
from ..freeze import rounded


class ValueProblem(BaseModel):
    """Why the default product's value can't be used: nothing converts
    `from_unit` to `to_unit`. An empty `from_unit`: the product has a price,
    but no unit it is for could be read."""

    from_unit: str
    to_unit: str


class ValueInUse(BaseModel):
    attribute_id: int
    origin: values_in_use.Origin
    # The exact value per one of the ingredient's own unit, as a fraction of
    # whole numbers; null when missing.
    num: str | None
    den: str | None
    # The same per the ingredient's basis, to at most 6 decimals, to show;
    # null when missing.
    value: str | None
    problem: ValueProblem | None


class ValuesInUse:
    """The attributes and the value rule, read once per request."""

    def __init__(self, db: Session):
        self._attributes = db.scalars(select(models.Attribute).order_by(models.Attribute.id)).all()
        self._rule = values_in_use.ValueRule.load(db)

    def answer(self, ingredient: models.Ingredient) -> list[ValueInUse]:
        """In attribute order. An attribute that is missing without a problem
        is left out: the list of all ingredients would be mostly those."""
        found = self._rule.values(ingredient, self._attributes)
        return [
            _answer(attribute_id, value, ingredient)
            for attribute_id, value in found.items()
            if value.origin != "missing" or value.problem is not None
        ]


def _answer(attribute_id: int, value: values_in_use.ValueInUse, ingredient: models.Ingredient) -> ValueInUse:
    exact, problem = value.per_unit, value.problem
    return ValueInUse(
        attribute_id=attribute_id,
        origin=value.origin,
        num=None if exact is None else str(exact.numerator),
        den=None if exact is None else str(exact.denominator),
        value=None if exact is None else plain(rounded(exact * Fraction(ingredient.basis), models.VALUE_DECIMALS)),
        problem=None if problem is None else ValueProblem(from_unit=problem.from_unit, to_unit=problem.to_unit),
    )
