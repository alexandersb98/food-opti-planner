"""Mathem's search and product pages, read into products.

Both page types embed the same record of a product in their scripts, in React's
"flight" format: `self.__next_f.push([1, "<text>"])` calls whose texts, joined,
are rows of `<id>:<JSON>`. The record has everything the page shows, so the
visible HTML is not read. Everything here is untrusted: what doesn't fit is
skipped, or the page is `StoreUnreadable`. A missing number is better than a
wrong one, so a text that can be read in two ways gives none."""

import html
import json
import re
from collections.abc import Callable, Iterator
from decimal import Decimal
from html.parser import HTMLParser
from typing import Any, Literal
from urllib.parse import urlencode

from server import units

from .base import MATHEM_KEY, Availability, ProductHit, ProductPage, StoreUnreadable

BASE_URL = "https://www.mathem.se"

_PUSH = "self.__next_f.push("
_ROW = re.compile(rb"([0-9a-f]*):(?:T([0-9a-f]{1,8}),)?")
_TEXT_REFERENCE = re.compile(r"\$[0-9a-f]+")
_TAG = re.compile(r"</?[a-zA-Z][^<>]*>")
_UNUSABLE = re.compile("[\x00\ud800-\udfff]")  # the database refuses them
# An id is written in one way only, and stays below MAX_ID. The name after it
# may have encoded letters (å), but no encoded "/", "\" or ".", which could
# lead to another page.
_PATH = re.compile(r"/se/products/([1-9][0-9]{0,11})(?:-(?:[A-Za-z0-9_-]|%(?!2[fFeE]|5[cC]))*)?/")
_PATH_ID = re.compile(r"/products/([0-9]+)")

MAX_ITEMS = 200  # of any list; a search page has about 40 hits
MAX_TEXT = 1000  # a longer one is not what it should be
MAX_INGREDIENTS = 20_000  # a longer one is cut
MAX_ID = 10**12
MAX_NUMBER = 10**9  # what models.EXACT_NUMBER holds
MAX_UNIT = 20  # models.UNIT_LENGTH, which Postgres enforces

_PRICE = re.compile(r"[0-9]{1,9}(?:\.[0-9]{1,6})?")
# "1.000 g" and "1,000 g" could be 1 g or 1 kg; "0,125 kg" is clear.
_AMOUNT = r"0[.,][0-9]{3}|[0-9]{1,9}(?:[.,][0-9]{1,2})?"
_PACK = re.compile(rf"(?:ca\.?\s*)?(?:([0-9]{{1,4}})\s*[x×]\s*)?({_AMOUNT})\s*([^\W\d].*)", re.IGNORECASE)
# What may stand beside a size. Any other number may belong to the size, or
# count the packs: "1, 5 l", "12 x, 33 cl", "3-pack, 500 g", "2 påsar, 500 g".
_BESIDE_PACK = re.compile(
    r"max [0-9]+(?: st)? per \w+|klass ?[0-9]+"
    # "3%", "3% fett", "Fetthalt 3 %"
    r"|(?!.*pack\b)(?:[^\W\d]+ )*[0-9]+(?:[.,][0-9]+)? ?%(?: [^\W\d]+)*"
    r"|(?!.*(?:pack\b|\b[x×]$))[^0-9]*",
    re.IGNORECASE,
)
_NUTRIENT = re.compile(r"[<≤]?\s*([0-9]{1,3}(?:\s[0-9]{3})+|[0-9]{1,9})(?:[.,]([0-9]{1,6}))?\s*(kj|kcal|g)", re.IGNORECASE)
_BASIS = re.compile(r"näringsvärde per 100 ?(g ?/ ?ml|g|ml)", re.IGNORECASE)
_NUTRIENTS = {
    "fett": "fat",
    "mättat fett": "saturated_fat",
    "kolhydrater": "carbohydrates",
    "sockerarter": "sugars",
    "fibrer": "fibre",
    "protein": "protein",
    "salt": "salt",
}


class MathemStore:
    key = MATHEM_KEY

    def __init__(self, get: Callable[[str], str], is_left_alone: Callable[[], bool] = lambda: False):
        self._get = get  # an address in, the page's HTML out
        self.is_left_alone = is_left_alone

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
            raise StoreUnreadable("the product lacks something every product has")
        asked = _PATH_ID.search(url)
        if asked and asked.group(1) != hit.store_id:
            raise StoreUnreadable("the page is another product's")

        local = _dicts(_dict(data["detailedInfo"]).get("local"))
        info = next((entry for entry in local if entry.get("language") == "sv"), local[0] if local else {})
        contents = _dicts(_dict(info.get("contentsTable")).get("rows"))
        ingredients = next((row.get("value") for row in contents if _heading(row) == "ingredienser"), None)
        basis, nutrition = _nutrition(_dict(info.get("nutritionInfoTable")), hit)
        return ProductPage(
            hit=hit,
            category=_category(data.get("categories")),
            ingredients_text=_long_text(ingredients),
            nutrition_basis=basis,
            nutrition=nutrition,
        )

    def product_id(self, url: str) -> str | None:
        address = _PATH.fullmatch(url.removeprefix(BASE_URL)) if url.startswith(BASE_URL) else None
        return address.group(1) if address else None


# --- the data in the page's scripts ---------------------------------------


class _Scripts(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=False)  # a script has none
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
    try:
        scripts.feed(page)
        scripts.close()
    except Exception as error:  # whatever a broken page makes the parser raise
        raise StoreUnreadable("the page is not HTML") from error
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
    """The first of a list's objects."""
    return [item for item in value[:MAX_ITEMS] if isinstance(item, dict)] if isinstance(value, list) else []


def _clean(text: str) -> str:
    """Plain text on one line."""
    try:
        text = html.unescape(text)
    except ValueError:  # a character number of thousands of digits
        return ""
    return " ".join(_TAG.sub(" ", _UNUSABLE.sub("", text)).split())


def _text(value: object) -> str:
    """ "" for what is not a text, or is far too long for one: cutting it
    could change a number."""
    return _clean(value) if isinstance(value, str) and len(value) <= MAX_TEXT else ""


def _long_text(value: object) -> str:
    return _clean(value[:MAX_INGREDIENTS]) if isinstance(value, str) else ""


def _heading(row: dict) -> str:
    return _text(row.get("key")).lower()


def _price(value: object) -> Decimal | None:
    """A price above 0: a 0 is a missing price, not a free product."""
    if not isinstance(value, str) or not _PRICE.fullmatch(value):
        return None
    return Decimal(value) or None


def _availability(value: object) -> Availability | None:
    state = _dict(value)
    code, is_available = state.get("code"), state.get("isAvailable")
    if code == "available" or code == "available_later":
        return code
    if isinstance(code, str) and code.startswith("sold_out"):
        return "sold_out"
    if isinstance(is_available, bool):  # a code we don't know
        return "available" if is_available else "sold_out"
    return None


def _hit(record: dict) -> ProductHit | None:
    """The product, or None if it lacks an id, a name, a price, its
    availability or its own address."""
    store_id, path = record.get("id"), record.get("absoluteUrl")
    name = _text(record.get("fullName") or record.get("name"))
    price = _price(record.get("grossPrice"))
    availability = _availability(record.get("availability"))
    if type(store_id) is not int or not 0 < store_id < MAX_ID:
        return None
    if not name or price is None or availability is None:
        return None
    address = _PATH.fullmatch(path) if isinstance(path, str) and len(path) <= MAX_TEXT else None
    if address is None or address.group(1) != str(store_id):
        return None
    pack_text = _text(record.get("nameExtra"))
    pack_amount, pack_unit = read_pack(pack_text)
    unit_price = _price(record.get("grossUnitPrice"))
    unit_price_unit = units.normalise(_text(record.get("unitPriceQuantityAbbreviation"))) or None
    if unit_price is None or unit_price_unit is None or len(unit_price_unit) > MAX_UNIT:
        unit_price = unit_price_unit = None
    elif pack_amount and pack_unit and not _agrees(price, pack_amount, pack_unit, unit_price, unit_price_unit):
        pack_amount = pack_unit = None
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
        availability=availability,
        url=BASE_URL + address.group(),
    )


def _agrees(price: Decimal, amount: Decimal, unit: str, unit_price: Decimal, per: str) -> bool:
    """Whether the pack's price and size give the unit price, where the units
    convert. Allows 0.01 kr and 1 %, as both the price and the size are rounded.
    They differ when, say, the size is with the brine and the unit price without."""
    factor = units.factor(unit, per)
    if factor is None:
        return True
    size = amount * factor
    return abs(price - unit_price * size) <= size * (Decimal("0.01") + unit_price / 100)


def read_pack(text: str) -> tuple[Decimal, str] | tuple[None, None]:
    """The size in a text such as "Sverige, 200 g": the one part between commas
    that is an amount and a unit, where the other parts can't change it. "ca
    200 g" is 200 g, and "4 x 125 g" is 500 g."""
    found = []
    for part in re.split(r",\s+", " ".join(text.split())):
        match = _PACK.fullmatch(part)
        unit = units.parse(match.group(3)) if match else None
        if match is not None and unit is not None and unit.category != "energy":
            amount = int(match.group(1) or 1) * Decimal(match.group(2).replace(",", "."))
            found.append((amount, unit.symbol))
        elif not _BESIDE_PACK.fullmatch(part):
            return None, None
    if len(found) != 1 or not 0 < found[0][0] < MAX_NUMBER:
        return None, None
    return found[0]


def _category(categories: object) -> str:
    """The first category (the others are campaigns), after its parents."""
    first = next(iter(_dicts(categories)), {})
    names = [_text(entry.get("name")) for entry in (*_dicts(first.get("parents")), first)]
    return " > ".join(name for name in names if name)


def _nutrient(text: str) -> tuple[Decimal, str] | None:
    """An amount and its unit in lower case. "<0,5 g" is 0.5."""
    match = _NUTRIENT.fullmatch(text.strip())
    if match is None:
        return None
    whole, decimals, unit = match.groups()
    value, unit = Decimal("".join(whole.split()) + "." + (decimals or "0")), unit.lower()
    if value >= MAX_NUMBER or (unit != "g" and len(decimals or "") > 2):
        return None  # "2.100 kJ" is 2100, or 2.1
    return value, unit


def _energy(texts: list[str]) -> dict[str, Decimal]:
    """From "195 kJ / 47 kcal". Nothing unless every part can be read, each
    unit comes once, and the two agree."""
    values: dict[str, Decimal] = {}
    for part in (part for text in texts for part in text.split("/")):
        read = _nutrient(part)
        if read is None or read[1] == "g" or read[1] in values:
            return {}
        values[read[1]] = read[0]
    if len(values) == 2:
        expected = values["kcal"] * Decimal("4.184")
        # Labels count kJ and kcal apart, from factors whose ratio is 4.0 to
        # 4.25, and round both to whole numbers.
        if abs(values["kj"] - expected) > 3 + expected * Decimal("0.07"):
            return {}
    return {f"energy_{unit}": value for unit, value in values.items()}


def _nutrition(table: dict, hit: ProductHit) -> tuple[Literal["g", "ml"] | None, dict[str, Decimal]]:
    per = _BASIS.fullmatch(_text(table.get("title")))
    if per is None:
        return None, {}  # not per 100 as sold, so not comparable
    texts: dict[str, list[str]] = {}
    for row in _dicts(table.get("rows")):
        texts.setdefault(_heading(row), []).append(_text(row.get("value")))
    values = _energy(texts.get("energi", []))
    for heading, key in _NUTRIENTS.items():
        reads = {_nutrient(text) for text in texts.get(heading, [])}
        read = reads.pop() if len(reads) == 1 else None  # rows that differ say nothing
        if read is not None and read[1] == "g":
            values[key] = read[0]
    if not values:
        return None, {}
    basis = per.group(1).lower()
    if basis not in ("g", "ml"):  # "g/ml": the page doesn't say which
        sold_by = (units.parse(unit or "") for unit in (hit.pack_unit, hit.unit_price_unit))
        basis = "ml" if any(unit is not None and unit.category == "volume" for unit in sold_by) else "g"
    return ("ml" if basis == "ml" else "g"), values
