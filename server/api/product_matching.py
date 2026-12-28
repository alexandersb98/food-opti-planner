"""/api/products/find and /api/ingredients/{id}/products/suggest: let AI
suggest store products for ingredients (`server.product_matching`). The user
reviews every suggestion; none counts before it is accepted."""

from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Request, status
from pydantic import BaseModel, StringConstraints

from .. import product_matching, products, store_run
from ..ai.draft import ProductMatcher
from ..db import DbSession
from ..fields import NO_NUL
from ..stores.base import StoreUnreadable
from ..stores.errors import ProductNotFound, StoreUnavailable
from .errors import FieldError, FieldErrors
from .ingredients import Ingredient, get_ingredient
from .product_answers import ProductHit
from .products import NOT_CONFIGURED, NOT_FOUND, STORE_FAILED, ActiveStore, _store_failed

router = APIRouter(tags=["products"])

RUNNING = {409: {"model": FieldErrors, "description": "Another run is asking the store"}}
OFF = {503: {"model": FieldErrors, "description": "No AI key is set, or Mathem is off"}}


class FindProducts(BaseModel):
    ingredient_ids: list[int] | None = None  # null: every ingredient that is due
    skip: list[int] = []  # the ids that failed earlier in this run


class FoundProducts(BaseModel):
    done: int  # ingredients searched in this call
    with_suggestions: int  # how many of those got any
    failed: list[int]  # ingredients whose search can't be read: skip them in the next call
    remaining: int  # still due, without the skipped and the failed
    # Why the run must end, or null: go on while any remain.
    stopped: product_matching.Stopped | None


class SuggestProducts(BaseModel):
    phrase: Annotated[
        str,
        StringConstraints(
            strip_whitespace=True, min_length=1, max_length=product_matching.MAX_PHRASE, pattern=NO_NUL
        ),
    ]


class SuggestedProducts(BaseModel):
    ingredient: Ingredient
    hits: list[ProductHit]  # all of them, as the store orders them
    # Whether the AI ranked them; its picks are then the ingredient's suggestions.
    ranked: bool
    # Why not, in which case the ingredient's suggestions are as they were.
    reason: Literal["ai_not_configured", "ai_limit", "ai_failed"] | None


def _already_running() -> HTTPException:
    error = FieldError(loc=["store"], type="already_running", msg="Products are being searched for or refreshed already.")
    return HTTPException(status_code=status.HTTP_409_CONFLICT, detail=[error.model_dump()])


def _matcher(request: Request) -> ProductMatcher | None:
    """None without an AI key. Every call it makes counts against the daily limit."""
    ai = request.app.state.ai
    return ai.matcher(ai.limited(request.app.state.engine)) if ai.configured else None


@router.post("/products/find", responses={**RUNNING, **OFF})
def find_products(body: FindProducts, request: Request, store: ActiveStore, db: DbSession) -> FoundProducts:
    """Search for the first 10 ingredients that were never searched, and store
    up to 3 suggestions for each. Repeat it until none remain."""
    matcher = _matcher(request)
    if matcher is None:
        error = FieldError(loc=["ai"], type="ai_not_configured", msg="Needs an AI key.")
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=[error.model_dump()])
    try:
        with store_run.only_run(request.app.state.store_run, wait=store_run.WAIT) as waited:
            found = product_matching.find(db, store, matcher, body.ingredient_ids, body.skip, waited=waited)
    except store_run.AlreadyRunning:
        raise _already_running() from None
    return FoundProducts.model_validate(found, from_attributes=True)


@router.post(
    "/ingredients/{ingredient_id}/products/suggest",
    responses={**NOT_FOUND, **RUNNING, **STORE_FAILED, **NOT_CONFIGURED},
)
def suggest_products(
    ingredient_id: int, body: SuggestProducts, request: Request, store: ActiveStore, db: DbSession
) -> SuggestedProducts:
    """Search again for one ingredient, with the user's phrase. The AI's picks
    replace its suggestions; without AI the hits come unranked."""
    try:
        with store_run.only_run(request.app.state.store_run, wait=store_run.WAIT):
            suggested = product_matching.suggest(db, store, _matcher(request), ingredient_id, body.phrase)
    except store_run.AlreadyRunning:
        raise _already_running() from None
    except products.NoSuchRow:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No such ingredient") from None
    except (ProductNotFound, StoreUnavailable, StoreUnreadable) as exc:
        raise _store_failed(exc) from None
    return SuggestedProducts(
        ingredient=get_ingredient(ingredient_id, db),
        hits=[ProductHit.model_validate(hit) for hit in suggested.hits],
        ranked=suggested.reason is None,
        reason=suggested.reason,
    )
