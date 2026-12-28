"""Mathem's search and product pages, read into products.

Both page types embed the same record of a product in their scripts, in React's
"flight" format: `self.__next_f.push([1, "<text>"])` calls whose texts, joined,
are rows of `<id>:<JSON>`. The record has everything the page shows, so the
visible HTML is not read. Everything here is untrusted: what doesn't fit is
skipped, or the page is `StoreUnreadable`."""

import html
import json
import re
from collections.abc import Callable, Iterator
from decimal import Decimal
from html.parser import HTMLParser
from typing import Any, Literal
from urllib.parse import urlencode

from server import units

from .base import Availability, ProductHit, ProductPage, StoreUnreadable

BASE_URL = "https://www.mathem.se"

_PUSH = "self.__next_f.push("
_ROW = re.compile(rb"([0-9a-f]*):(?:T([0-9a-f]+),)?")
_TEXT_REFERENCE = re.compile(r"\$[0-9a-f]+")
_TAG = re.compile(r"</?[a-zA-Z][^<>]*>")
_PRICE = re.compile(r"[0-9]{1,9}(?:\.[0-9]{1,6})?")
_PATH = re.compile(r"/se/products/[0-9]+[A-Za-z0-9_%-]*/")
_PATH_ID = re.compile(r"/products/([0-9]+)")

# "1.000 g" could be 1 g or 1 kg, so a point takes one or two decimals.
_AMOUNT = r"[0-9]{1,9}(?:,[0-9]{1,6}|\.[0-9]{1,2})?"
_PACK = re.compile(rf"(?:ca\.?\s*)?(?:([0-9]{{1,4}})\s*[x×]\s*)?({_AMOUNT})\s*([^\W\d].*)", re.IGNORECASE)
_NUTRIENT = re.compile(r"[<≤]?\s*([0-9]{1,3}(?:\s[0-9]{3})+|[0-9]{1,9})([.,][0-9]{1,6})?\s*(kj|kcal|g)", re.IGNORECASE)
_BASIS = re.compile(r"per 100\s*(g/ml|g|ml)\b", re.IGNORECASE)
_NUTRIENTS = {
    "fett": "fat",
    "mättat fett": "saturated_fat",
    "kolhydrater": "carbohydrates",
    "sockerarter": "sugars",
    "protein": "protein",
    "salt": "salt",
}


class MathemStore:
    key = "mathem"

    def __init__(self, get: Callable[[str], str]):
        self._get = get  # an address in, the page's HTML out

    def search(self, phrase: str) -> list[ProductHit]:
        page = self._get(f"{BASE_URL}/se/search/products/?{urlencode({'q': phrase})}")
        for data in _page_data(page):
            if isinstance(data.get("items"), list) and "filters" in data:
                break
        else:
            raise StoreUnreadable("no search result in the page")
        items = [item for item in _dicts(data["items"]) if item.get("type") == "product"]
        hits = [hit for item in items if (hit := _hit(_dict(item.get("attributes")))) is not None]
        if items and not hits:
            raise StoreUnreadable("none of the hits can be read")
        return hits

    def product(self, url: str) -> ProductPage:
        for data in _page_data(self._get(url)):
            if "detailedInfo" in data:
                break
        else:
            raise StoreUnreadable("no product in the page")
        hit = _hit(data)
        if hit is None:
            raise StoreUnreadable("the product lacks an id, a name, a price or an address")
        asked = _PATH_ID.search(url)
        if asked and asked.group(1) != hit.store_id:
            raise StoreUnreadable("the page is another product's")

        local = _dicts(_dict(data["detailedInfo"]).get("local"))
        info = next((entry for entry in local if entry.get("language") == "sv"), local[0] if local else {})
        contents = _rows(info.get("contentsTable"))
        basis, nutrition = _nutrition(_dict(info.get("nutritionInfoTable")), hit)
        return ProductPage(
            hit=hit,
            category=_category(data.get("categories")),
            ingredients_text=contents.get("ingredienser", ""),
            nutrition_basis=basis,
            nutrition=nutrition,
        )


# --- the data in the page's scripts ---------------------------------------


class _Scripts(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.bodies: list[str] = []
        self._buffer: list[str] | None = None

    def handle_starttag(self, tag, attrs):
        if tag == "script":
            self._buffer = []

    def handle_endtag(self, tag):
        if tag == "script" and self._buffer is not None:
            self.bodies.append("".join(self._buffer))
            self._buffer = None

    def handle_data(self, data):
        if self._buffer is not None:
            self._buffer.append(data)


def _json(text: str | bytes) -> Any:
    try:
        return json.loads(text)
    except (ValueError, RecursionError):
        return None


def _flight_rows(page: str) -> tuple[list[bytes], dict[str, str]]:
    """The JSON rows, and the long texts that have a row of their own, by id."""
    scripts = _Scripts()
    scripts.feed(page)
    scripts.close()
    pieces = []
    for body in scripts.bodies:
        body = body.strip().removesuffix(";")
        if body.startswith(_PUSH) and body.endswith(")"):
            pushed = _json(body[len(_PUSH) : -1])
            if isinstance(pushed, list) and len(pushed) == 2 and pushed[0] == 1 and isinstance(pushed[1], str):
                pieces.append(pushed[1])
    stream = "".join(pieces).encode("utf-8", "surrogatepass")  # a text's length is in bytes

    rows: list[bytes] = []
    texts: dict[str, str] = {}
    position = 0
    while match := _ROW.match(stream, position):
        row_id, length = match.groups()
        if length is not None:
            position = match.end() + int(length, 16)
            texts[row_id.decode()] = stream[match.end() : position].decode("utf-8", "replace")
        else:
            end = stream.find(b"\n", match.end())
            end = len(stream) if end < 0 else end
            rows.append(stream[match.end() : end])
            position = end + 1
    return rows, texts


def _resolve(node: Any, texts: dict[str, str]) -> Any:
    """The format's own strings: "$1f" is the text in row 1f, "$$5" is "$5",
    and any other "$..." stands for something that is not data."""
    if isinstance(node, dict):
        return {key: _resolve(value, texts) for key, value in node.items()}
    if isinstance(node, list):
        return [_resolve(value, texts) for value in node]
    if isinstance(node, str) and node.startswith("$"):
        if node.startswith("$$"):
            return node[1:]
        return texts.get(node[1:]) if _TEXT_REFERENCE.fullmatch(node) else None
    return node


def _page_data(page: str) -> Iterator[dict]:
    """What each of the page's queries got: `queries[].state.data`."""
    rows, texts = _flight_rows(page)
    for row in rows:
        if b'"queries"' not in row:
            continue
        nodes = [_json(row)]
        while nodes:
            node = nodes.pop()
            if isinstance(node, list):
                nodes.extend(node)
            elif isinstance(node, dict):
                for query in _dicts(node.get("queries")):
                    data = _dict(query.get("state")).get("data")
                    if isinstance(data, dict):
                        try:
                            resolved = _resolve(data, texts)
                        except RecursionError:
                            continue
                        yield resolved
                nodes.extend(value for key, value in node.items() if key != "queries")


# --- one product ----------------------------------------------------------


def _dict(value: object) -> dict:
    return value if isinstance(value, dict) else {}


def _dicts(value: object) -> list[dict]:
    return [item for item in value if isinstance(item, dict)] if isinstance(value, list) else []


def _text(value: object) -> str:
    """Plain text on one line; "" for anything that is not a text."""
    return " ".join(_TAG.sub(" ", html.unescape(value)).split()) if isinstance(value, str) else ""


def _price(value: object) -> Decimal | None:
    """A price above 0: a 0 is a missing price, not a free product."""
    if not isinstance(value, str) or not _PRICE.fullmatch(value):
        return None
    return Decimal(value) or None


def _availability(value: object) -> Availability:
    state = _dict(value)
    code = state.get("code")
    if code == "available_later":
        return "available_later"
    if code != "available" and (state.get("isAvailable") is False or str(code).startswith("sold_out")):
        return "sold_out"
    return "available"


def _hit(record: dict) -> ProductHit | None:
    """The product, or None if it lacks an id, a name, a price or an address."""
    store_id, path = record.get("id"), record.get("absoluteUrl")
    name = _text(record.get("fullName")) or _text(record.get("name"))
    price = _price(record.get("grossPrice"))
    if type(store_id) is not int or not name or price is None:
        return None
    if not isinstance(path, str) or not _PATH.fullmatch(path):
        return None
    pack_text = _text(record.get("nameExtra"))
    pack_amount, pack_unit = read_pack(pack_text)
    unit_price = _price(record.get("grossUnitPrice"))
    unit_price_unit = units.normalise(_text(record.get("unitPriceQuantityAbbreviation"))) or None
    if unit_price is None or unit_price_unit is None:
        unit_price = unit_price_unit = None
    return ProductHit(
        store_id=str(store_id),
        name=name,
        brand=_text(record.get("brand")),
        pack_text=pack_text,
        pack_amount=pack_amount,
        pack_unit=pack_unit,
        price=price,
        unit_price=unit_price,
        unit_price_unit=unit_price_unit,
        availability=_availability(record.get("availability")),
        url=BASE_URL + path,
    )


def read_pack(text: str) -> tuple[Decimal, str] | tuple[None, None]:
    """The size in a text such as "Sverige, 200 g": the one part between commas
    that is an amount and a unit. None when no part is, or more than one.
    "ca 200 g" is 200 g, and "4 x 125 g" is 500 g."""
    found = []
    for part in re.split(r",\s+", text.strip()):
        match = _PACK.fullmatch(part.strip())
        unit = units.parse(match.group(3)) if match else None
        if match is None or unit is None or unit.category == "energy":
            continue
        amount = int(match.group(1) or 1) * Decimal(match.group(2).replace(",", "."))
        if amount:
            found.append((amount, unit.symbol))
    return found[0] if len(found) == 1 else (None, None)


def _category(categories: object) -> str:
    """The first category (the others are campaigns), after its parents."""
    first = next(iter(_dicts(categories)), {})
    names = [_text(entry.get("name")) for entry in (*_dicts(first.get("parents")), first)]
    return " > ".join(name for name in names if name)


def _rows(table: object) -> dict[str, str]:
    """A table's texts by their heading, in lower case."""
    return {_text(row.get("key")).lower(): _text(row.get("value")) for row in _dicts(_dict(table).get("rows"))}


def _nutrient(text: str) -> tuple[Decimal, str] | None:
    """An amount and its unit in lower case. "<0,5 g" is 0.5."""
    match = _NUTRIENT.fullmatch(text.strip())
    if match is None:
        return None
    whole, decimals, unit = match.groups()
    return Decimal("".join(whole.split()) + (decimals or "").replace(",", ".")), unit.lower()


def _nutrition(table: dict, hit: ProductHit) -> tuple[Literal["g", "ml"] | None, dict[str, Decimal]]:
    per = _BASIS.search(_text(table.get("title")))
    if per is None:
        return None, {}  # not per 100, so not comparable
    values: dict[str, Decimal] = {}
    for heading, text in _rows(table).items():
        if heading == "energi":
            for part in text.split("/"):
                read = _nutrient(part)
                if read and read[1] != "g":
                    values[f"energy_{read[1]}"] = read[0]
        elif heading in _NUTRIENTS:
            read = _nutrient(text)
            if read and read[1] == "g":
                values[_NUTRIENTS[heading]] = read[0]
    if not values:
        return None, {}
    basis = per.group(1).lower()
    if basis == "g/ml":  # the page doesn't say which
        unit = units.parse(hit.pack_unit or hit.unit_price_unit or "")
        basis = "ml" if unit is not None and unit.category == "volume" else "g"
    return ("ml" if basis == "ml" else "g"), values
