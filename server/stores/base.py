"""What a store gives the app: hits for a search, and one product's page. Pure
(no database, no FastAPI, no network)."""

from dataclasses import dataclass
from decimal import Decimal
from typing import Literal, Protocol

Availability = Literal["available", "available_later", "sold_out"]


class StoreUnreadable(Exception):
    """The page came, but is not in the shape we know: the site has probably
    changed."""


@dataclass(frozen=True)
class StoreColumn:
    """One of the values a store's products have, as a data source column."""

    key: str
    name: str
    unit: str


# The key of Mathem's row in the data sources, and of its products.
MATHEM_KEY = "mathem"
# The column of a store that is the product's price, which is on the product
# itself; the others are its nutrition.
PRICE_KEY = "price"

# Nutrition is per 100 g or 100 ml (`ProductPage.nutrition_basis`).
MATHEM_COLUMNS = (
    StoreColumn(PRICE_KEY, "Price", "kr"),
    StoreColumn("energy_kj", "Energy", "kJ"),
    StoreColumn("energy_kcal", "Energy", "kcal"),
    StoreColumn("fat", "Fat", "g"),
    StoreColumn("saturated_fat", "Saturated fat", "g"),
    StoreColumn("carbohydrates", "Carbohydrates", "g"),
    StoreColumn("sugars", "Sugars", "g"),
    StoreColumn("fibre", "Fibre", "g"),
    StoreColumn("protein", "Protein", "g"),
    StoreColumn("salt", "Salt", "g"),
)


@dataclass(frozen=True)
class ProductHit:
    store_id: str
    name: str
    brand: str  # "" when the store gives none
    pack_text: str  # as the store writes it: "Sverige, 200 g"
    pack_amount: Decimal | None  # None, like the unit, when the text is unclear
    pack_unit: str | None
    price: Decimal  # of one pack, in kr
    unit_price: Decimal | None  # per one `unit_price_unit`
    unit_price_unit: str | None
    availability: Availability
    url: str


@dataclass(frozen=True)
class ProductPage:
    hit: ProductHit
    category: str  # from the widest to the narrowest: "Snacks > Chips"
    ingredients_text: str
    nutrition_basis: Literal["g", "ml"] | None  # the values are per 100 of it
    nutrition: dict[str, Decimal]  # by column key; a nutrient not listed is absent


class Store(Protocol):
    """`search` and `product` raise `ProductNotFound` or `StoreUnavailable`
    (`errors`), or `StoreUnreadable`, and nothing else on purpose."""

    key: str

    def search(self, phrase: str) -> list[ProductHit]: ...

    def product(self, url: str) -> ProductPage: ...

    def product_id(self, url: str) -> str | None:
        """The id in the address of a product's page at this store, or None for
        any other address. Fetches nothing."""
        ...

    def is_left_alone(self) -> bool:
        """Whether the store refused us so lately that a call now would only
        raise `StoreUnavailable("blocked")`. Fetches nothing."""
        ...
