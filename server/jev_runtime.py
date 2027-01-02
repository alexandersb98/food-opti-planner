"""Jev as the app uses it: built once from the settings. No FastAPI."""

from collections.abc import Callable

from .jev.client import HttpJev, Jev
from .jev.fake import FakeJev
from .settings import Settings


def open_jev(settings: Settings) -> tuple[Jev | None, Callable[[], None] | None]:
    """Jev, None when it is off, and what closes it, if anything needs closing."""
    if settings.jev_fake:
        return FakeJev(), None
    if not settings.jev_api_key:
        return None, None
    jev = HttpJev(settings.jev_api_key, settings.jev_model)
    return jev, jev.close
