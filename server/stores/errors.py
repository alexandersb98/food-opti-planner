"""Why a store's page could not be fetched."""

from typing import Literal


class ProductNotFound(Exception):
    """The page answered 404 or 410."""


class StoreUnavailable(Exception):
    """The store can't be reached now, or refuses the app. This is about the
    store, not about one page: a run should stop."""

    def __init__(self, reason: Literal["unreachable", "blocked"]):
        super().__init__(reason)
        self.reason: Literal["unreachable", "blocked"] = reason
