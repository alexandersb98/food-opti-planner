"""Mathem's pages: invented products in the shape of the real pages. The
product data sits in the page's scripts, in React's "flight" format: numbered
rows of JSON, cut up over several `__next_f.push` calls."""

import json
import time
import tracemalloc
from decimal import Decimal

import pytest

from server import models
from server.stores import mathem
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


def other(**changes):
    """A second product, whose address has its own id."""
    return record(id=12, absoluteUrl="/se/products/12-fabel-dipp/", **changes)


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
        without("availability"),
        record(availability={"isAvailable": None, "code": None}),
        record(availability={"code": "something_new"}),
        record(id=0),
        record(id=-11),
        record(id=10**15, absoluteUrl=f"/se/products/{10**15}-x/"),
        record(absoluteUrl="/se/products/12-another/"),
        record(absoluteUrl="/se/products/111-another/"),
        record(grossPrice="1234567890.00"),
        record(fullName="&#" + "9" * 5000 + ";"),
        record(fullName="x" * 5000),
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
    items = [{"type": "product", "attributes": r} for r in (bad, other())]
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


def test_unusable_characters_are_taken_out():
    [hit] = search(record(fullName="Rot\x00chips \ud800Salt", nameExtra="200\x00 g"))
    assert (hit.name, hit.pack_text) == ("Rotchips Salt", "200 g")


def test_a_discounted_product_has_its_current_price():
    discount = {"isDiscounted": True, "undiscountedGrossPrice": "30.00", "undiscountedGrossUnitPrice": "150.00"}
    [hit] = search(record(discount=discount))
    assert (hit.price, hit.unit_price) == (Decimal("24.50"), Decimal("122.50"))


def test_a_unit_price_whose_unit_the_database_cannot_hold():
    assert mathem.MAX_UNIT == models.UNIT_LENGTH
    [hit] = search(record(unitPriceQuantityAbbreviation="per förpackning om tre"))
    assert (hit.unit_price, hit.unit_price_unit, hit.pack_amount) == (None, None, Decimal(200))


def test_a_unit_price_beyond_what_the_database_holds():
    [hit] = search(record(grossUnitPrice="1234567890.00"))
    assert (hit.unit_price, hit.unit_price_unit, hit.pack_amount) == (None, None, Decimal(200))


@pytest.mark.parametrize(
    "pack, price, per, unit, expected",
    [
        ("1,5 l", "20.95", "13.97", "l", ("1.5", "l")),  # rounded to the öre
        ("41 g", "28.50", "695.12", "kg", ("41", "g")),
        ("3 dl", "9.50", "31.67", "l", ("3", "dl")),
        ("16 st", "53.50", "3.34", "st", ("16", "st")),
        ("4 st", "50.00", "70.00", "kg", ("4", "st")),  # nothing to compare
        ("320 g", "24.50", "128.95", "kg", None),  # e.g. priced by its drained weight
        ("125 g", "20.00", "40.00", "kg", None),
        ("1 st", "20.00", "5.00", "st", None),
    ],
)
def test_a_pack_size_must_agree_with_the_unit_price(pack, price, per, unit, expected):
    [hit] = search(
        record(nameExtra=pack, grossPrice=price, grossUnitPrice=per, unitPriceQuantityAbbreviation=unit)
    )
    assert (hit.pack_amount, hit.pack_unit) == ((Decimal(expected[0]), expected[1]) if expected else (None, None))
    assert (hit.pack_text, hit.unit_price, hit.unit_price_unit) == (pack, Decimal(per), unit)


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
        "fibre": Decimal(9),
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
        ("1050kJ/250kcal", {"energy_kj": Decimal(1050), "energy_kcal": Decimal(250)}),
        ("0 kJ / 0 kcal", {"energy_kj": Decimal(0), "energy_kcal": Decimal(0)}),
        ("2 kJ / 0 kcal", {"energy_kj": Decimal(2), "energy_kcal": Decimal(0)}),
        ("5 kJ / 1 kcal", {"energy_kj": Decimal(5), "energy_kcal": Decimal(1)}),
        ("800 kJ / 200 kcal", {"energy_kj": Decimal(800), "energy_kcal": Decimal(200)}),  # fibre: 8 and 2 per g
        ("250", {}),
        ("2100/502 kJ/kcal", {}),
        ("2100 / 502 kJ", {}),
        ("2100 kJ / 502 kJ", {}),
        ("2100 kJ / 2100 kJ", {}),
        ("2.100 kJ", {}),
        ("2,100 kJ", {}),
        ("2.100 kJ / 502 kcal", {}),
        ("2100 kJ / 502", {}),
        ("502 kJ / 2100 kcal", {}),
        ("2 kJ / 9 kcal", {}),
        ("210 kJ / 502 kcal", {}),
        ("1 234 567 890 kJ", {}),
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
        ({"nameExtra": "6 st", "unitPriceQuantityAbbreviation": "l"}, "ml"),
        ({"nameExtra": "1 l", "unitPriceQuantityAbbreviation": "kg"}, "ml"),
        ({"nameExtra": "1 l", "title": "Näringsvärde per 100g / ml"}, "ml"),
        ({"nameExtra": "Klass 1", "unitPriceQuantityAbbreviation": "l"}, "ml"),
        ({"nameExtra": "Klass 1"}, "g"),
        ({"nameExtra": "1,5 l", "title": "Näringsvärde per 100 g"}, "g"),
        ({"title": "Näringsvärde per 100 ml"}, "ml"),
    ],
)
def test_the_basis(changes, basis):
    assert product(page(detail(**changes))).nutrition_basis == basis


@pytest.mark.parametrize(
    "rows, expected",
    [
        ([("Fett", "3 g"), ("Fett", "4 g")], {}),
        ([("Fett", "3 g"), ("Fett", "spår")], {}),
        ([("Fett", "3 g"), ("fett", "3.0 g")], {"fat": Decimal(3)}),
        ([("Fett", "1234567890 g")], {}),
        ([("Energi", "2100 kJ"), ("Energi", "502 kcal")], {"energy_kj": Decimal(2100), "energy_kcal": Decimal(502)}),
        ([("Energi", "2100 kJ"), ("Energi", "900 kJ")], {}),
        ([("Energi", "2100 kJ"), ("Energi", "okänt")], {}),
    ],
)
def test_rows_that_repeat_a_nutrient(rows, expected):
    assert product(page(detail(nutrition=rows))).nutrition == expected


@pytest.mark.parametrize(
    "title",
    [
        "Näringsvärde per portion",
        "Näringsvärde per 100 g eller ml",
        "Näringsvärde per 100g/100ml",
        "Näringsvärde per 100 g tillagad produkt",
        "Näringsvärde tillagad produkt per 100 g",
        "Näringsvärde per 1100 g",
        "",
        None,
    ],
)
def test_nutrition_per_something_else_is_not_used(title):
    read = product(page(detail(title=title)))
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
        ("Klass 1, 500 g", "500", "g"),
        ("3%, 1 l", "1", "l"),
        ("1,5 %, 1 l", "1", "l"),
        ("3% fett, 1 l", "1", "l"),
        ("Fetthalt 3 %, 1 l", "1", "l"),
        ("150 g, Fett 17%", "150", "g"),
        ("Förpackad i Sverige, 500 g", "500", "g"),
        ("0,125 kg", "0.125", "kg"),
    ],
)
def test_pack_sizes(text, amount, unit):
    assert read_pack(text) == (Decimal(amount), unit)


@pytest.mark.parametrize(
    "text",
    ["", "Klass 1", "g", "200", "4 st, 500 g", "4 st 500 g", "200-300 g", "3-pack", "2 påsar", "0 g", "250 kcal",
     "1.000 g", "MJ", "10 per kund", "1, 5 l", "2 x 2, 5 l", "12 x, 33 cl", "tolv x, 33 cl", "3-pack, 500 g", "4-pack, 125 g",
     "500 g, 3-pack", "Flerpack, 500 g", "2 påsar, 500 g", "1,000 g", "9999 x 999999999 g",
     "3-pack 3% fett, 500 g", "Flerpack 3%, 500 g", "2 påsar 3%, 500 g"],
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
        "&#" + "9" * 5000 + ";",
        '<script>self.__next_f.push([1,"1:T' + "f" * 20 + ',x"])</script>',
    ],
)
def test_changed_markup_is_unreadable(html):
    with pytest.raises(StoreUnreadable):
        MathemStore(Pages(html)).search("x")
    with pytest.raises(StoreUnreadable):
        product(html)


def test_a_search_where_no_hit_can_be_read_is_unreadable():
    with pytest.raises(StoreUnreadable):
        search(without("grossPrice"), without("grossPrice"))


def test_a_product_without_a_price_is_unreadable():
    with pytest.raises(StoreUnreadable):
        product(page(detail(grossPrice=None)))


@pytest.mark.parametrize("changes", [{"fullName": "&#" + "9" * 5000}, {"availability": None}])
def test_a_product_that_is_a_bad_hit_is_unreadable(changes):
    with pytest.raises(StoreUnreadable):
        product(page(detail(**changes)))


def test_bad_references_beside_the_data_do_no_harm():
    html = "<p>&#" + "9" * 5000 + ";</p>" + results(record())
    assert len(MathemStore(Pages(html)).search("x")) == 1


def test_many_uses_of_one_long_text_cost_little():
    long = "&lt;b&gt;x " * 60_000
    many = [other(brand="$1f", nameExtra="$1f")] * 1000
    html = results(*many, texts={"1f": long}, cut=100_000)
    rows = [("$1f", "$1f")] * 5000
    detailed = page(detail(nutrition=rows, ingredients="$1f"), texts={"1f": long}, cut=100_000)
    tracemalloc.start()
    started = time.process_time()
    hits = MathemStore(Pages(html)).search("x")
    read = product(detailed)
    spent, peak = time.process_time() - started, tracemalloc.get_traced_memory()[1]
    tracemalloc.stop()
    assert len(hits) <= 200 and len(read.ingredients_text) <= 20_000
    assert spent < 5 and peak < 100_000_000


def test_the_page_of_another_product_is_unreadable():
    with pytest.raises(StoreUnreadable):
        product(page(detail(id=99, absoluteUrl="/se/products/99-x/")))


def test_what_the_fetcher_raises_passes_through():
    def get(url):
        raise StoreUnavailable("blocked")

    with pytest.raises(StoreUnavailable):
        MathemStore(get).search("x")


@pytest.mark.parametrize("url, store_id", [
    (CRISPS_URL, "11"),
    ("https://www.mathem.se/se/products/11/", "11"),
    ("http://www.mathem.se/se/products/11-x/", None),
    ("https://mathem.se/se/products/11-x/", None),
    ("https://www.mathem.se.evil.example/se/products/11-x/", None),
    ("https://www.mathem.se@evil.example/se/products/11-x/", None),
    ("https://www.mathem.se:444/se/products/11-x/", None),
    ("/se/products/11-x/", None),
    ("https://www.mathem.se/se/products/011-x/", None),
    ("https://www.mathem.se/se/products/" + "1" * 13 + "/", None),
    ("https://www.mathem.se/se/products/11-x/?a=1", None),
    ("https://www.mathem.se/se/products/11-x/\n", None),
    ("https://www.mathem.se/se/search/products/?q=11", None),
    ("https://www.mathem.se/se/products/11-r%C3%B6d-l%c3%b6k-%C3%85-%C3%A4/", "11"),
    ("https://www.mathem.se/se/products/11-x%2f..%2Fy/", None),
    ("https://www.mathem.se/se/products/11-x%2Fy/", None),
    ("https://www.mathem.se/se/products/11-x%5cy/", None),
    ("https://www.mathem.se/se/products/11-x%5Cy/", None),
    ("https://www.mathem.se/se/products/11-%2e%2E/", None),
])  # fmt: skip
def test_the_id_in_a_products_address(url, store_id):
    assert MathemStore(lambda url: pytest.fail("fetched")).product_id(url) == store_id
