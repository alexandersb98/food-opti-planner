"""/api/plan/unpriced: which ingredients a plan would count as free, asked
before it is made."""

from fastapi import APIRouter
from pydantic import BaseModel
from sqlalchemy import select

from .. import models, queries, translate
from ..db import DbSession
from ..values_in_use import ValueRule

router = APIRouter(prefix="/plan", tags=["plan"])


class UnpricedIngredient(BaseModel):
    id: int
    name: str


class Unpriced(BaseModel):
    """The name of the attribute a store's price fills, and the ingredients
    without a value for it, by name."""

    attribute: str
    ingredients: list[UnpricedIngredient]


@router.get("/unpriced")
def unpriced(db: DbSession) -> Unpriced | None:
    """The unpriced ingredients in the recipes the plan could use, by the
    planner's rule (`translate.could_use`), or null when no goal is on the
    price."""
    plan = queries.plan(db)
    rule = ValueRule.load(db)
    price = next((goal.attribute for goal in plan.goals if rule.is_price(goal.attribute)), None)
    if price is None:
        return None
    tags = db.scalars(select(models.Tag).order_by(models.Tag.id)).all()
    recipes = translate.could_use(plan, tags, db.scalars(queries.recipes()).all())
    used = {line.ingredient for recipe in recipes for line in recipe.lines}
    missing = [row for row in used if rule.value(row, price).origin == "missing"]
    return Unpriced(
        attribute=price.name,
        ingredients=[
            UnpricedIngredient(id=row.id, name=row.name)
            for row in sorted(missing, key=lambda row: (row.name.casefold(), row.id))
        ],
    )
