"""What the unit-change preview answers and how a refused change is reported,
shared by the attribute and ingredient routes."""

from typing import Literal

from pydantic import BaseModel

from .. import unit_change
from .errors import FieldError, FieldErrors, invalid_fields


class UnitChangeRefusal(BaseModel):
    type: Literal[
        "conversion_needs_decimals", "conversion_too_large",
        "conversion_rounds_to_zero", "unit_not_for_ingredient", "unit_not_for_source", "unit_mismatch",
        "unit_has_dependents", "conversion_for_new_unit",
    ]
    msg: str
    # The number that can't be converted: "goal", "ingredient_value",
    # "source_value", "basis", "recipe_amount", "conversion" or "match_conversion" (named by its
    # product); its owner's name and its field. Or the
    # "source_column" that would stop converting; its name.
    kind: str | None = None
    name: str | None = None
    field: str | None = None
    number: str | None = None  # as stored, in the old unit
    converted: str | None = None  # what the conversion would give
    decimals_needed: int | None = None  # null: no number of decimals fits
    # For a "source_column" (unit_mismatch): its data source's name, and the
    # column's own unit.
    source: str | None = None
    unit: str | None = None
    # For unit_has_dependents (name: the ingredient): its conversions and its
    # recipe lines in other units. For conversion_for_new_unit: `unit` is the
    # conversion's.
    conversions: int | None = None
    lines: int | None = None
    # Also for unit_has_dependents: its products' own conversions. And for
    # conversion_for_new_unit: the product whose conversion it is, null for one
    # of the ingredient's.
    match_conversions: int | None = None
    product: str | None = None


class UnitChange(BaseModel):
    # same: the same unit in another spelling; convert: the numbers change;
    # no_convert: another category or free text, only the unit changes.
    kind: Literal["same", "convert", "no_convert"]
    factor: str | None  # "1000"; null unless kind is "convert"
    counts: dict[str, int]  # the numbers stored in the old unit, by kind of number
    rounded: int  # how many converted numbers lose digits
    refusal: UnitChangeRefusal | None


UNIT_CHANGE_REFUSED = {
    422: {"model": FieldErrors, "description": "The conversion would lose precision or a number's range"}
}


def answer(change: unit_change.Change) -> UnitChange:
    refusal = change.refusal
    return UnitChange(
        kind=change.kind,
        factor=change.factor,
        counts=change.counts,
        rounded=change.rounded,
        refusal=None if refusal is None else UnitChangeRefusal(**vars(refusal)),
    )


def refuse(change: unit_change.Change) -> None:
    """Answer 422 on the unit field if the change is refused."""
    if change.refusal is not None:
        error = FieldError(loc=["body", "unit"], type=change.refusal.type, msg=change.refusal.msg)
        raise invalid_fields([error])
