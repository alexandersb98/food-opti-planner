"""/api/products/refresh: read the pages of accepted products again, one batch
per call. The browser repeats the call until nothing remains."""

from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, HTTPException, Request, status
from pydantic import AfterValidator, AwareDatetime, BaseModel

from .. import product_refresh, store_run
from ..db import DbSession
from .errors import FieldError, FieldErrors
from .products import NOT_CONFIGURED, ActiveStore

router = APIRouter(prefix="/products", tags=["products"])

BUSY = {409: {"model": FieldErrors, "description": "Another run is searching for products or refreshing them"}}


def _to_utc(time: datetime) -> datetime:
    try:
        return time.astimezone(UTC)
    except OverflowError:
        raise ValueError("The time is out of range") from None


class RefreshProducts(BaseModel):
    # Read all products again, not only those last read over 7 days ago. The user
    # asked for that, so the call waits for a short run at the store. One that
    # nobody asked for gives up at once.
    force: bool = False
    # From the run's first answer, sent back in its later calls: only products
    # last read before it are due. Null in the first call; else `force` has no other effect.
    cutoff: Annotated[AwareDatetime, AfterValidator(_to_utc)] | None = None
    # The products that failed earlier in this run.
    skip: list[int] = []


class ProductsRefreshed(BaseModel):
    """What one call did. The run is over when nothing remains, or when
    `stopped` says why it must end; what was done is kept."""

    done: int  # products brought up to date, those the store no longer has included
    # Of those, the products the store was just found not to have any more.
    removed: int
    failed: list[int]  # products whose page couldn't be read; nothing of them changed
    remaining: int  # products still due, without those that failed or were skipped
    # The store can't be reached, refuses the app, or gave no page that could be
    # read. "unreadable" is also when it no longer has any of 5 products or more:
    # its site has changed, so none is marked as removed.
    stopped: product_refresh.Stopped | None
    cutoff: datetime
    # Ingredients whose default product the store was just found not to have any
    # more. They count as never searched.
    rematch: list[int]


@router.post("/refresh", responses={**BUSY, **NOT_CONFIGURED})
def refresh_products(body: RefreshProducts, request: Request, store: ActiveStore, db: DbSession) -> ProductsRefreshed:
    """Read the pages of up to 10 accepted products that are due, for today's
    price, availability and nutrition. Saved plans keep their numbers."""
    cutoff = None if body.cutoff is None else body.cutoff.replace(tzinfo=None)
    try:
        with store_run.only_run(request.app.state.store_run, wait=store_run.WAIT if body.force else 0) as waited:
            answer = product_refresh.refresh(
                db, store, force=body.force, cutoff=cutoff, skip=body.skip, waited=waited
            )
    except store_run.AlreadyRunning:
        error = FieldError(loc=["store"], type="already_running", msg="Another run is going on already.")
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=[error.model_dump()]) from None
    return ProductsRefreshed(
        done=answer.done,
        removed=answer.removed,
        failed=answer.failed,
        remaining=answer.remaining,
        stopped=answer.stopped,
        cutoff=answer.cutoff.replace(tzinfo=UTC),
        rematch=answer.rematch,
    )
