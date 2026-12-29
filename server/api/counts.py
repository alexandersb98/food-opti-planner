"""GET /api/counts: how many of each catalog item there are, for the menu (C0)."""

from fastapi import APIRouter
from pydantic import BaseModel
from sqlalchemy import func, select

from .. import models, product_review
from ..db import DbSession

router = APIRouter()


class Counts(BaseModel):
    recipes: int
    ingredients: int
    attributes: int
    tags: int
    to_review: int  # ingredients with suggestions to review, or whose product is no longer sold


@router.get("/counts")
def counts(db: DbSession) -> Counts:
    def count(model: type[models.Base]) -> int:
        return db.scalar(select(func.count()).select_from(model))

    return Counts(
        recipes=count(models.Recipe),
        ingredients=count(models.Ingredient),
        attributes=count(models.Attribute),
        tags=count(models.Tag),
        to_review=product_review.count_to_review(db),
    )
