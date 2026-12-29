"""A store of invented products, for tests, screenshots and the e2e run.

`search` finds the products whose name has every word of the phrase. "[fake:down]"
in a phrase raises StoreUnavailable("unreachable"), "[fake:unreadable]" raises
StoreUnreadable. It has Mathem's key: it stands in for Mathem."""

import re
from decimal import Decimal

from .base import MATHEM_KEY, Availability, ProductHit, ProductPage, StoreUnreadable
from .errors import ProductNotFound, StoreUnavailable
from .mathem import read_pack

_ADDRESS = re.compile(r"https://store\.invalid/products/([1-9][0-9]*)/")
_NUTRIENTS = ("energy_kj", "energy_kcal", "fat", "saturated_fat", "carbohydrates", "sugars", "protein", "salt")


def _product(
    store_id: int,
    name: str,
    pack_text: str,
    price: str,
    unit_price: str,
    category: str,
    nutrition: str = "",
    *,
    basis: str = "g",
    availability: Availability = "available",
    ingredients: str = "",
) -> ProductPage:
    pack_amount, pack_unit = read_pack(pack_text)
    per_unit, unit = unit_price.split("/")
    values = dict(zip(_NUTRIENTS, map(Decimal, nutrition.split()), strict=True)) if nutrition else {}
    hit = ProductHit(
        store_id=str(store_id),
        name=name,
        brand="Fabel",
        pack_text=pack_text,
        pack_amount=pack_amount,
        pack_unit=pack_unit,
        price=Decimal(price),
        unit_price=Decimal(per_unit),
        unit_price_unit=unit,
        availability=availability,
        url=f"https://store.invalid/products/{store_id}/",
    )
    return ProductPage(
        hit=hit,
        category=category,
        ingredients_text=ingredients,
        nutrition_basis=("ml" if basis == "ml" else "g") if values else None,
        nutrition=values,
    )


# Nutrition: kJ, kcal, fat, saturated fat, carbohydrates, sugars, protein, salt.
PRODUCTS = (
    _product(1, "Fabel Gul Lök", "Sverige, 200 g", "4.00", "20.00/kg", "Grönt > Rotfrukter",
             "160 38 0.1 0 8 5 1.2 0"),
    _product(2, "Fabel Röd Lök", "Sverige, 500 g", "14.00", "28.00/kg", "Grönt > Rotfrukter",
             "170 40 0.1 0 8.5 6 1.1 0"),
    _product(3, "Fabel Paprika Röd", "1 st", "8.00", "40.00/kg", "Grönt > Grönsaker",
             "130 31 0.3 0 6 4.2 1 0"),
    _product(4, "Fabel Ägg Frigående", "10 st", "40.00", "4.00/st", "Mejeri > Ägg",
             "580 139 9.5 2.8 0.5 0.4 12.5 0.35"),
    _product(5, "Fabel Mjölk 3%", "1000 ml", "15.00", "15.00/l", "Mejeri > Mjölk",
             "250 60 3 2 4.8 4.8 3.4 0.1", basis="ml", ingredients="MJÖLK."),
    _product(6, "Fabel Rapsolja", "500 ml", "30.00", "60.00/l", "Skafferi > Olja",
             "3400 828 92 6.5 0 0 0 0", basis="ml", ingredients="Rapsolja."),
    _product(7, "Fabel Havregryn", "1,5 kg", "24.00", "16.00/kg", "Skafferi > Gryn",
             "1550 370 7 1.3 60 1 13 0", ingredients="HAVRE."),
    _product(8, "Fabel Krossade Tomater", "4 x 400 g", "32.00", "20.00/kg", "Skafferi > Konserver",
             "100 24 0.2 0 4 3.8 1.2 0.05", ingredients="Tomater, tomatjuice."),
    _product(9, "Fabel Kycklingfilé", "900 g", "99.00", "110.00/kg", "Kött > Kyckling",
             "450 106 1.5 0.4 0 0 23 0.15", availability="sold_out"),
    _product(10, "Fabel Basilika i Kruka", "Klass 1", "22.00", "22.00/st", "Grönt > Örter",
             "110 27 0.6 0 2.7 0.3 3.2 0"),
    _product(11, "Fabel Bakpulver", "125 g", "12.50", "100.00/kg", "Skafferi > Bakning"),
    _product(12, "Fabel Jasminris", "1 kg", "29.00", "29.00/kg", "Skafferi > Ris",
             "1480 350 0.6 0.2 78 0.2 7 0", availability="available_later", ingredients="Jasminris."),
    _product(13, "Fabel Smör Normalsaltat", "500 g", "55.00", "110.00/kg", "Mejeri > Smör",
             "3000 729 81 53 0.6 0.6 0.6 1.2", ingredients="GRÄDDE, salt."),
)  # fmt: skip


class FakeStore:
    key = MATHEM_KEY

    def is_left_alone(self) -> bool:
        return False

    def search(self, phrase: str) -> list[ProductHit]:
        if "[fake:down]" in phrase:
            raise StoreUnavailable("unreachable")
        if "[fake:unreadable]" in phrase:
            raise StoreUnreadable("asked for")
        words = phrase.lower().split()
        return [p.hit for p in PRODUCTS if words and all(word in p.hit.name.lower() for word in words)]

    def product(self, url: str) -> ProductPage:
        for product in PRODUCTS:
            if product.hit.url == url:
                return product
        raise ProductNotFound(url)

    def product_id(self, url: str) -> str | None:
        address = _ADDRESS.fullmatch(url)
        return address.group(1) if address else None
