"""Mathem's pages: invented products in the shape of the real pages. The
product data sits in the page's scripts, in React's "flight" format: numbered
rows of JSON, cut up over several `__next_f.push` calls."""

import json
from decimal import Decimal

import pytest

from server.stores.base import MATHEM_COLUMNS, ProductHit, StoreUnreadable
from server.stores.errors import StoreUnavailable
from server.stores.mathem import MathemStore, read_pack

CRISPS_URL = "https://www.mathem.se/se/products/11-fabel-rotchips/"


def record(**changes):
    """A product as both page types embed it; None as a value stays None."""
    return {
        "id": 11,
        "fullName": "Fabel Rotchips Havssalt",
        "brand": "Fabel",
        "name": "Rotchips Havssalt",
        "nameExtra": "Sverige, 200 g",
        "grossPrice": "24.50",
        "grossUnitPrice": "122.50",
        "unitPriceQuantityAbbreviation": "kg",
        "discount": None,
        "availability": {"isAvailable": True, "description": "", "code": "available"},
        "absoluteUrl": "/se/products/11-fabel-rotchips/",
        **changes,
    }


def nested(depth):
    data = {}
    for _ in range(depth):
        data = {"items": data}
    return data


def without(key, **changes):
    return {k: v for k, v in record(**changes).items() if k != key}


NUTRITION = [
    ("Energi", "2100 kJ / 502 kcal"),
    ("Fett", "30.50 g"),
    ("Mättat fett", "3 g"),
    ("Kolhydrater", "48,2 g"),
    ("Sockerarter", "<0,5 g"),
    ("Fibrer", "9 g"),
    ("Protein", "5.10 g"),
    ("Salt", "1.20 g"),
]


def detail(nutrition=NUTRITION, title="Näringsvärde per 100g/ml", ingredients="Rotfrukter, rapsolja, salt.", **changes):
    contents = [{"key": "Storlek", "value": "200 gram"}]
    if ingredients is not None:
        contents.append({"key": "Ingredienser", "value": ingredients})
    return record(
        categories=[
            {"name": "Rotchips", "parents": [{"name": "Snacks & dryck"}, {"name": "Chips"}]},
            {"name": "Veckans fynd", "parents": []},
        ],
        detailedInfo={
            "local": [
                {
                    "language": "sv",
                    "nutritionInfoTable": {"title": title, "rows": [{"key": k, "value": v} for k, v in nutrition]},
                    "contentsTable": {"title": None, "rows": contents},
                }
            ]
        },
        **changes,
    )


def page(*datas, texts=None, cut=700):
    """A page whose queries hold `datas`. `texts` are the long strings that the
    format moves to rows of their own, by row id."""
    queries = [{"state": {"data": data, "status": "success"}, "queryKey": ["q"]} for data in datas]
    rows = '1:"$Sreact.fragment"\n:HL["/style.css","style"]\n'
    for row_id, text in (texts or {}).items():
        rows += f"{row_id}:T{len(text.encode()):x},{text}"  # no line end after a text
    rows += "7:" + json.dumps(["$", "$L5", None, {"state": {"mutations": [], "queries": queries}}], ensure_ascii=False)
    rows += '\n8:["$","p",null,{}]\n'
    pushes = [rows[i : i + cut] for i in range(0, len(rows), cut)]
    scripts = "".join(
        "<script>self.__next_f.push({})</script>".format(json.dumps([1, p], ensure_ascii=False).replace("<", "\\u003c"))
        for p in pushes
    )
    return f"<html><body><h1>T</h1><script>(self.__next_f=self.__next_f||[]).push([0])</script>{scripts}</body></html>"


def results(*records, **options):
    items = [{"id": r.get("id"), "type": "product", "attributes": r} for r in records]
    return page({"type": "product", "attributes": {"queryString": "x"}, "items": items, "filters": []}, **options)


class Pages:
    def __init__(self, html):
        self.html = html
        self.urls = []

    def __call__(self, url):
        self.urls.append(url)
        return self.html


def search(*records):
    return MathemStore(Pages(results(*records))).search("x")


def product(html, url=CRISPS_URL):
    return MathemStore(Pages(html)).product(url)


# --- search ---------------------------------------------------------------


def test_every_field_of_a_hit():
    assert search(record()) == [
        ProductHit(
            store_id="11",
            name="Fabel Rotchips Havssalt",
            brand="Fabel",
            pack_text="Sverige, 200 g",
            pack_amount=Decimal(200),
            pack_unit="g",
            price=Decimal("24.50"),
            unit_price=Decimal("122.50"),
            unit_price_unit="kg",
            availability="available",
            url=CRISPS_URL,
        )
    ]


def test_the_phrase_is_escaped_in_the_address():
    pages = Pages(results())
    MathemStore(pages).search("röd lök & 50% #1")
    assert pages.urls == ["https://www.mathem.se/se/search/products/?q=r%C3%B6d+l%C3%B6k+%26+50%25+%231"]


def test_an_empty_result_is_an_empty_list():
    assert search() == []


@pytest.mark.parametrize(
    "code, available, expected",
    [
        ("available", True, "available"),
        ("available_later", True, "available_later"),
        ("sold_out", False, "sold_out"),
        ("sold_out_supplier", False, "sold_out"),
        ("something_new", False, "sold_out"),
        ("something_new", True, "available"),
    ],
)
def test_availability(code, available, expected):
    [hit] = search(record(availability={"isAvailable": available, "code": code}))
    assert hit.availability == expected


@pytest.mark.parametrize(
    "bad",
    [
        without("grossPrice"),
        without("id"),
        record(grossPrice=None),
        record(grossPrice="0.00"),
        record(grossPrice="NaN"),
        record(grossPrice="-5"),
        record(id=True),
        record(fullName="", name=None),
        record(absoluteUrl="https://elsewhere.example/se/products/11-x/"),
        record(absoluteUrl="javascript:alert(1)"),
        "not a product",
    ],
)
def test_a_hit_that_lacks_something_needed_is_skipped(bad):
    items = [{"type": "product", "attributes": r} for r in (bad, record(id=12))]
    html = page({"items": items, "filters": []})
    assert [hit.store_id for hit in MathemStore(Pages(html)).search("x")] == ["12"]


def test_other_kinds_of_result_are_not_hits():
    html = page({"items": [{"type": "recipe", "attributes": {"id": 5}}], "filters": []})
    assert MathemStore(Pages(html)).search("x") == []


def test_no_brand_pack_or_unit_price():
    [hit] = search(record(brand=None, nameExtra=None, grossUnitPrice=None))
    assert (hit.brand, hit.pack_text, hit.pack_amount, hit.pack_unit) == ("", "", None, None)
    assert (hit.unit_price, hit.unit_price_unit) == (None, None)


def test_markup_in_names_comes_out_as_plain_text():
    [hit] = search(record(fullName="<b>Rot</b>chips &amp; dipp<script>x</script>", brand="A&amp;B"))
    assert (hit.name, hit.brand) == ("Rot chips & dipp x", "A&B")


def test_a_dollar_sign_in_a_text():
    [hit] = search(record(fullName="$$5 Chips"))  # the format doubles a leading $
    assert hit.name == "$5 Chips"


# --- the product page -----------------------------------------------------


def test_every_field_of_a_product_page():
    pages = Pages(page("$undefined", detail()))
    read = MathemStore(pages).product(CRISPS_URL)
    assert pages.urls == [CRISPS_URL]
    assert [read.hit] == search(record())
    assert read.category == "Snacks & dryck > Chips > Rotchips"
    assert read.ingredients_text == "Rotfrukter, rapsolja, salt."
    assert read.nutrition_basis == "g"
    assert read.nutrition == {
        "energy_kj": Decimal(2100),
        "energy_kcal": Decimal(502),
        "fat": Decimal("30.50"),
        "saturated_fat": Decimal(3),
        "carbohydrates": Decimal("48.2"),
        "sugars": Decimal("0.5"),
        "protein": Decimal("5.10"),
        "salt": Decimal("1.20"),
    }
    assert set(read.nutrition) | {"price"} == {column.key for column in MATHEM_COLUMNS}


def test_a_nutrient_that_is_not_listed_is_left_out():
    read = product(page(detail(nutrition=[("Fett", "0 g"), ("Salt", "-"), ("Protein", "spår")])))
    assert read.nutrition == {"fat": Decimal(0)}


@pytest.mark.parametrize(
    "text, expected",
    [
        ("1 050 kJ / 250 kcal", {"energy_kj": Decimal(1050), "energy_kcal": Decimal(250)}),
        ("250 kcal", {"energy_kcal": Decimal(250)}),
        ("250", {}),
    ],
)
def test_energy_texts(text, expected):
    assert product(page(detail(nutrition=[("Energi", text)]))).nutrition == expected


@pytest.mark.parametrize(
    "changes, basis",
    [
        ({"nameExtra": "1,5 l"}, "ml"),
        ({"nameExtra": "3 dl"}, "ml"),
        ({"nameExtra": "4 st"}, "g"),
        ({"nameExtra": "Klass 1", "unitPriceQuantityAbbreviation": "l"}, "ml"),
        ({"nameExtra": "Klass 1"}, "g"),
        ({"nameExtra": "1,5 l", "title": "Näringsvärde per 100 g"}, "g"),
        ({"title": "Näringsvärde per 100 ml"}, "ml"),
    ],
)
def test_the_basis(changes, basis):
    assert product(page(detail(**changes))).nutrition_basis == basis


def test_nutrition_per_something_else_is_not_used():
    read = product(page(detail(title="Näringsvärde per portion")))
    assert (read.nutrition, read.nutrition_basis) == ({}, None)


def test_no_nutrition_no_ingredients_no_category():
    read = product(page(detail(nutrition=[], ingredients=None) | {"categories": []}))
    assert (read.nutrition, read.nutrition_basis) == ({}, None)
    assert (read.ingredients_text, read.category) == ("", "")
    assert product(page(record(detailedInfo=None))).ingredients_text == ""


def test_a_long_text_that_has_a_row_of_its_own():
    long = "Rödlök, " * 200 + "salt.\n9:not a row"
    read = product(page(detail(ingredients="$1f"), texts={"1f": long}))
    assert read.ingredients_text == " ".join(long.split())


def test_a_less_than_sign_in_a_text_is_kept():
    assert product(page(detail(ingredients="salt <1%, socker >2%"))).ingredients_text == "salt <1%, socker >2%"


# --- pack sizes -----------------------------------------------------------


@pytest.mark.parametrize(
    "text, amount, unit",
    [
        ("1,5 l", "1.5", "l"),
        ("Sverige, 200 g", "200", "g"),
        ("20 st", "20", "st"),
        ("4 x 125 g", "500", "g"),
        ("4x1,5 l", "6", "l"),
        ("ca 200 g", "200", "g"),
        ("Max 10 per kund, Sverige, 270 g", "270", "g"),
        ("2 liter", "2", "l"),
        ("6 × 33 cl", "198", "cl"),
    ],
)
def test_pack_sizes(text, amount, unit):
    assert read_pack(text) == (Decimal(amount), unit)


@pytest.mark.parametrize(
    "text",
    ["", "Klass 1", "g", "200", "4 st, 500 g", "4 st 500 g", "200-300 g", "3-pack", "2 påsar", "0 g", "250 kcal",
     "1.000 g", "MJ", "10 per kund"],
)  # fmt: skip
def test_a_pack_size_that_is_not_clearly_one_amount(text):
    assert read_pack(text) == (None, None)


# --- unreadable pages -----------------------------------------------------


@pytest.mark.parametrize(
    "html",
    [
        "",
        "<html><body>Ett fel har uppstått</body></html>",
        "<script>self.__next_f.push([1,</script>",
        '<script>self.__next_f.push([1,"7:{\\"queries\\":[broken"])</script>',
        "<script>self.__next_f.push(" + "[" * 100_000 + ")</script>",
        page(),
        page(nested(5000)),
        page({"results": [record()]}),
        page(record(), {"items": "none"}),
    ],
)
def test_changed_markup_is_unreadable(html):
    with pytest.raises(StoreUnreadable):
        MathemStore(Pages(html)).search("x")
    with pytest.raises(StoreUnreadable):
        product(html)


def test_a_search_where_no_hit_can_be_read_is_unreadable():
    with pytest.raises(StoreUnreadable):
        search(without("grossPrice"), without("grossPrice", id=12))


def test_a_product_without_a_price_is_unreadable():
    with pytest.raises(StoreUnreadable):
        product(page(detail(grossPrice=None)))


def test_the_page_of_another_product_is_unreadable():
    with pytest.raises(StoreUnreadable):
        product(page(detail(id=99)))


def test_what_the_fetcher_raises_passes_through():
    def get(url):
        raise StoreUnavailable("blocked")

    with pytest.raises(StoreUnavailable):
        MathemStore(get).search("x")
