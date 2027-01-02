"""GET /api/health: is the database reachable? Used after deploy."""

from fastapi import APIRouter, Request, Response, status
from pydantic import BaseModel
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from ..jev.fake import FakeJev

router = APIRouter()


class Health(BaseModel):
    database: bool
    ai_configured: bool  # whether recipe import can run; nothing more is said
    store_configured: bool  # whether the store can be searched
    jev_configured: bool  # whether labels can be run
    jev_fake: bool  # whether Jev's answers are invented: the end-to-end test runs labels only then


@router.get("/health")
def health(request: Request, response: Response) -> Health:
    state = request.app.state
    configured = {
        "ai_configured": state.ai.configured,
        "store_configured": state.store is not None,
        "jev_configured": state.jev is not None,
        "jev_fake": isinstance(state.jev, FakeJev),
    }
    try:
        with state.engine.connect() as connection:
            connection.execute(text("SELECT 1"))
    except SQLAlchemyError:
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
        return Health(database=False, **configured)
    return Health(database=True, **configured)
