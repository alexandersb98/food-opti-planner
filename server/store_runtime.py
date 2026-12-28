"""The store as the app uses it: built once from the settings. No FastAPI."""

from collections.abc import Callable

from .page_fetch import PageUnreadable
from .settings import Settings
from .stores.base import Store, StoreUnreadable
from .stores.fake import FakeStore
from .stores.mathem import MathemStore
from .stores.polite import PoliteFetcher


def open_store(settings: Settings) -> tuple[Store | None, Callable[[], None] | None]:
    """The store, None when it is off, and what closes it, if anything needs
    closing. Raises ValueError for a contact that can't be sent."""
    if settings.store_fake:
        return FakeStore(), None
    if not settings.mathem_contact:
        return None, None
    try:
        fetcher = PoliteFetcher(settings.mathem_contact)
    except ValueError:
        # Without the contact itself, which is personal.
        raise ValueError(
            "MATHEM_CONTACT must be plain text without accents or line breaks, such as an email address; "
            "leave it empty to turn Mathem off"
        ) from None
    return mathem_store(fetcher), fetcher.close


def mathem_store(fetcher: PoliteFetcher) -> MathemStore:
    """Mathem over a polite fetcher. A page the fetcher refuses is unreadable
    like any other, so that callers know only the errors `Store` names."""

    def get(url: str) -> str:
        try:
            return fetcher.get(url).html
        except PageUnreadable as exc:
            raise StoreUnreadable(f"the page could not be fetched: {exc}") from None

    return MathemStore(get, fetcher.is_left_alone)
