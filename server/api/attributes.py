"""/api/attributes: list, create, update and delete attributes (C5)."""

from typing import Annotated

from fastapi import APIRouter, status
from pydantic import BaseModel, Field, StringConstraints
from sqlalchemy import select

from meal_planner.domain import MAX_PRECISION, MIN_PRECISION

from .. import models, unit_change
from ..db import DbSession
from ..fields import Name
from ..values_in_use import ValueRule
from .catalog import commit_named, count_by, get_or_404
from .errors import NAME_IN_USE
from .unit_changes import UNIT_CHANGE_REFUSED, UnitChange, answer, refuse

router = APIRouter(prefix="/attributes", tags=["attributes"])

NOT_FOUND = {404: {"description": "No such attribute"}}


class AttributeFields(BaseModel):
    name: Name
    unit: Annotated[str, StringConstraints(strip_whitespace=True, max_length=models.UNIT_LENGTH)]
    decimals: Annotated[int, Field(ge=MIN_PRECISION, le=MAX_PRECISION)]


class AttributeUnitChange(BaseModel):
    unit: Annotated[str, StringConstraints(strip_whitespace=True, max_length=models.UNIT_LENGTH)]
    # What the form is about to save too; the stored decimals if left out.
    decimals: Annotated[int, Field(ge=MIN_PRECISION, le=MAX_PRECISION)] | None = None


class Attribute(AttributeFields):
    id: int
    # What deleting the attribute removes, for the warning.
    ingredient_count: int
    goal_count: int
    # The source columns mapped to it (withdrawn ones too).
    mapping_count: int
    # A store's price fills it: an ingredient without a value for it is unpriced.
    is_price: bool


def _counts(db: DbSession) -> dict[str, dict[int, int]]:
    """What deleting each attribute removes, by response field and attribute id."""
    return {
        "ingredient_count": count_by(db, models.IngredientValue.attribute_id, models.IngredientValue.value.is_not(None)),
        "goal_count": count_by(db, models.Goal.attribute_id),
        "mapping_count": count_by(db, models.SourceColumn.attribute_id),
    }


def _response(attribute: models.Attribute, counts: dict[str, dict[int, int]], rule: ValueRule) -> Attribute:
    return Attribute(
        id=attribute.id,
        name=attribute.name,
        unit=attribute.unit,
        decimals=attribute.decimals,
        is_price=rule.is_price(attribute),
        **{field: by_id.get(attribute.id, 0) for field, by_id in counts.items()},
    )


def _keep_mappings(
    db: DbSession, attribute: models.Attribute, new_unit: str, change: unit_change.Change
) -> None:
    """Refuse (after any refusal the conversion itself has) a unit that would
    stop a mapped source column converting."""
    if new_unit != attribute.unit:
        change.refusal = change.refusal or unit_change.mapped_column_refusal(db, attribute, new_unit)


@router.get("")
def list_attributes(db: DbSession) -> list[Attribute]:
    attributes = db.scalars(select(models.Attribute).order_by(models.Attribute.id))
    counts, rule = _counts(db), ValueRule.load(db)
    return [_response(attribute, counts, rule) for attribute in attributes]


@router.post("", status_code=status.HTTP_201_CREATED, responses=NAME_IN_USE)
def create_attribute(body: AttributeFields, db: DbSession) -> Attribute:
    attribute = models.Attribute(**body.model_dump())
    db.add(attribute)
    commit_named(db, attribute, "An attribute")
    return _response(attribute, _counts(db), ValueRule.load(db))


@router.post("/{attribute_id}/unit-change", responses=NOT_FOUND)
def preview_unit_change(attribute_id: int, body: AttributeUnitChange, db: DbSession) -> UnitChange:
    """What changing the unit does to the numbers stored in it. Writes nothing."""
    attribute = get_or_404(db, models.Attribute, attribute_id, "attribute")
    decimals = attribute.decimals if body.decimals is None else body.decimals
    converters = unit_change.attribute_converters(attribute, decimals)
    change = unit_change.plan(db, attribute.unit, body.unit, converters)
    _keep_mappings(db, attribute, body.unit, change)
    return answer(change)


@router.put("/{attribute_id}", responses={**NOT_FOUND, **NAME_IN_USE, **UNIT_CHANGE_REFUSED})
def update_attribute(attribute_id: int, body: AttributeFields, db: DbSession) -> Attribute:
    attribute = get_or_404(db, models.Attribute, attribute_id, "attribute")
    # A unit in the same category converts the numbers stored in it, with the
    # refusals of the preview; planned before anything is changed.
    converters = unit_change.attribute_converters(attribute, body.decimals)
    change = unit_change.plan(db, attribute.unit, body.unit, converters)
    _keep_mappings(db, attribute, body.unit, change)
    refuse(change)
    for field, value in body.model_dump().items():
        setattr(attribute, field, value)
    change.apply()
    commit_named(db, attribute, "An attribute")
    return _response(attribute, _counts(db), ValueRule.load(db))


@router.delete("/{attribute_id}", status_code=status.HTTP_204_NO_CONTENT, responses=NOT_FOUND)
def delete_attribute(attribute_id: int, db: DbSession) -> None:
    db.delete(get_or_404(db, models.Attribute, attribute_id, "attribute"))
    db.commit()
