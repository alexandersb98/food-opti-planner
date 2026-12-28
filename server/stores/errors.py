from typing import Literal


class ProductNotFound(Exception):
    """The store has no product at this address (404 or 410)."""


class StoreUnavailable(Exception):
    """The store can't be reached, or refuses the app."""

    def __init__(self, reason: Literal["unreachable", "blocked"]):
        super().__init__(reason)
        self.reason = reason
