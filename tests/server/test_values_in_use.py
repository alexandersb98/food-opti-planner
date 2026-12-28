"""The value rule, on model objects without a database."""

from decimal import Decimal
from fractions import Fraction

import pytest

from server import models
from server.values_in_use import Problem, StoreColumn, ValueInUse, ValueRule

COST = models.Attribute(id=1, name="Cost", unit="kr", decimals=2)
PROTEIN = models.Attribute(id=2, name="Protein", unit="g", decimals=1)
ENERGY = models.Attribute(id=3, name="Energy", unit="kcal", decimals=0)
FIBRE = models.Attribute(id=4, name="Fibre", unit="g", decimals=1)

# Fibre is not mapped. Protein is, to another column, at another store too.
RULE = ValueRule({
    ("mathem", COST.id): StoreColumn(11, "kr", True),
    ("mathem", PROTEIN.id): StoreColumn(12, "g", False),
    ("mathem", ENERGY.id): StoreColumn(13, "kJ", False),
    ("other", PROTEIN.id): StoreColumn(22, "mg", False),
})
MISSING = ValueInUse(None, "missing")


def product(store="mathem", price="4", pack=("200", "g"), unit_price=None, basis="g", values=None, **fields):
    amount, unit = pack or (None, None)
    per, per_unit = unit_price or (None, None)
    return models.Product(
        store=store, price=Decimal(price),
        pack_amount=None if amount is None else Decimal(amount), pack_unit=unit,
        unit_price=None if per is None else Decimal(per), unit_price_unit=per_unit,
        nutrition_basis=basis,
        values=[models.ProductValue(column_id=c, value=Decimal(v)) for c, v in (values or {}).items()],
        **fields,
    )


def ingredient(unit="g", basis="100", own=None, conversions=(), default=None, match_conversion=(None, None)):
    """`own` maps attributes to typed values, None for a blank row."""
    row = models.Ingredient(
        name="Food", unit=unit, basis=Decimal(basis),
        values=[
            models.IngredientValue(attribute_id=a.id, value=None if v is None else Decimal(v))
            for a, v in (own or {}).items()
        ],
        conversions=[models.IngredientConversion(unit=u, factor=Decimal(f), source="user") for u, f in conversions],
    )
    if default is not None:
        unit, factor = match_conversion
        row.default_match = models.ProductMatch(
            status="accepted", is_default=True, product=default,
            conversion_unit=unit, conversion_factor=None if factor is None else Decimal(factor),
        )
    return row


def from_product(number) -> ValueInUse:
    return ValueInUse(Fraction(number), "product")


def test_an_attribute_takes_the_default_products_value_then_its_own_then_none():
    """Each attribute on its own: Protein is the product's, Energy (which the
    product doesn't have) and Fibre (which no column fills) are the
    ingredient's, or missing."""
    onion = ingredient(own={PROTEIN: "1", ENERGY: "40"}, default=product(values={12: "1.2"}))
    assert RULE.values(onion, [PROTEIN, ENERGY, FIBRE]) == {
        PROTEIN.id: from_product("0.012"), ENERGY.id: ValueInUse(Fraction(2, 5), "generic"), FIBRE.id: MISSING,
    }
    assert RULE.value(onion, PROTEIN) == from_product("0.012")


@pytest.mark.parametrize(
    ("own", "expected"),
    [
        ({PROTEIN: "1"}, ValueInUse(Fraction(1, 3), "generic")),
        ({PROTEIN: "0"}, ValueInUse(Fraction(0), "generic")),  # a typed 0 is a value
        ({PROTEIN: None}, MISSING),  # a blank row is not
        ({}, MISSING),
    ],
)
def test_without_a_default_product_the_ingredients_own_value_counts_exactly(own, expected):
    assert RULE.value(ingredient(basis="3", own=own), PROTEIN) == expected


def test_a_products_0_is_the_products_value():
    free = ingredient(own={PROTEIN: "5", COST: "5"}, default=product(price="0", values={12: "0"}))
    assert RULE.value(free, PROTEIN) == from_product(0)
    assert RULE.value(free, COST) == from_product(0)


def test_a_column_the_product_has_but_no_attribute_is_mapped_to_is_not_used():
    row = ingredient(own={PROTEIN: "1"}, default=product(values={12: "1.2"}))
    assert ValueRule().value(row, PROTEIN) == ValueInUse(Fraction(1, 100), "generic")


def test_the_columns_are_the_products_own_stores():
    row = ingredient(default=product(store="other", values={12: "99", 22: "500"}))
    assert RULE.value(row, PROTEIN) == from_product("0.005")  # 500 mg per 100 g
    assert RULE.value(row, COST) == MISSING  # the other store's price is not mapped


def test_a_sold_out_or_removed_product_still_counts():
    gone = product(availability="sold_out", removed_at=models.now(), values={12: "1.2"})
    assert RULE.value(ingredient(default=gone), PROTEIN) == from_product("0.012")


def test_a_value_is_converted_to_the_attributes_unit():
    # 418.4 kJ is 100 kcal.
    assert RULE.value(ingredient(default=product(values={13: "418.4"})), ENERGY) == from_product(1)


NUTRITION = {
    "the same unit": ("g", "g", [], None, "0.1"),
    "a catalogue step": ("kg", "g", [], None, "100"),
    "volume to volume": ("dl", "ml", [], None, "10"),
    "volume to mass by the ingredient's conversion": ("g", "ml", [("dl", "50")], None, "0.2"),
    "mass to pieces by the match's conversion": ("st", "g", [], ("g", "0.02"), "5"),
    "the match's conversion wins": ("g", "ml", [("dl", "50")], ("dl", "100"), "0.1"),
    "also over one of the ingredient's for the very unit": ("g", "ml", [("ml", "0.5")], ("l", "1000"), "0.1"),
    "one of the ingredient's helps where the match's doesn't": ("g", "ml", [("dl", "50")], ("st", "60"), "0.2"),
}


@pytest.mark.parametrize(("unit", "basis", "own", "match", "expected"), NUTRITION.values(), ids=NUTRITION)
def test_nutrition_is_converted_to_the_ingredients_unit(unit, basis, own, match, expected):
    """10 g of protein per 100 of the basis."""
    row = ingredient(
        unit, conversions=own, default=product(basis=basis, values={12: "10"}), match_conversion=match or (None, None)
    )
    assert RULE.value(row, PROTEIN) == from_product(expected)


# The ingredient's unit, the pack, the unit price, the ingredient's conversions
# and the match's, and the cost of one unit when a pack costs 12 kr.
PRICES = {
    "the pack, in the same unit": ("g", ("600", "g"), ("99", "kg"), [], None, "0.02"),
    "the pack, by a catalogue step": ("dl", ("1.5", "l"), None, [], None, "0.8"),
    "the pack, in pieces": ("st", ("10", "st"), None, [], None, "1.2"),
    "the pack, by the match's conversion": ("g", ("10", "st"), ("1.2", "st"), [], ("st", "60"), "0.02"),
    "the pack, by the ingredient's conversion": ("g", ("10", "st"), None, [("st", "60")], None, "0.02"),
    "the match's conversion wins": ("g", ("10", "st"), None, [("st", "1")], ("st", "60"), "0.02"),
    "the unit price, as the pack doesn't convert": ("g", ("1", "st"), ("40", "kg"), [], None, "0.04"),
    "the unit price, as the pack's size is unknown": ("g", None, ("40", "kg"), [], None, "0.04"),
    "the unit price, as the pack is of nothing": ("g", ("0", "g"), ("40", "kg"), [], None, "0.04"),
    # The ingredient's own "1 st" may be another piece than the product's (one
    # onion, not a bag), so a price that needs no such guess comes first.
    "the unit price before the pack by the ingredient's conversion": (
        "g", ("1", "st"), ("40", "kg"), [("st", "150")], None, "0.04",
    ),
    "the pack by the match's conversion before the unit price": (
        "g", ("1", "st"), ("99", "kg"), [("st", "1")], ("st", "150"), "0.08",
    ),
    "the unit price by the match's conversion before the pack": (
        "g", ("1", "st"), ("40", "l"), [("st", "150")], ("l", "1000"), "0.04",
    ),
    "the pack before the unit price, both by the ingredient's conversions": (
        "g", ("1", "st"), ("40", "l"), [("l", "1000"), ("st", "150")], None, "0.08",
    ),
    "the unit price by the ingredient's conversion, as the last way": (
        "g", ("1", "st"), ("40", "l"), [("l", "1000")], None, "0.04",
    ),
    "the pack directly for an ingredient in pieces": ("st", ("6", "st"), ("40", "kg"), [("kg", "10")], None, "2"),
    "a price that is a third": ("g", ("900", "g"), None, [], None, Fraction(1, 75)),
}


@pytest.mark.parametrize(
    ("unit", "pack", "unit_price", "own", "match", "expected"), PRICES.values(), ids=PRICES
)
def test_the_packs_price_is_used_if_it_converts_else_the_unit_price(unit, pack, unit_price, own, match, expected):
    row = ingredient(
        unit, conversions=own, own={COST: "7"}, match_conversion=match or (None, None),
        default=product(price="12", pack=pack, unit_price=unit_price),
    )
    assert RULE.value(row, COST) == from_product(expected)


@pytest.mark.parametrize(
    ("pack", "unit_price", "from_unit"),
    [
        (("10", "st"), ("4.1", "st"), "st"),
        (("1", "st"), ("40", "l"), "st"),
        (None, ("40", "l"), "l"),
        (None, None, ""),  # nothing says what the price is for
        # A pack of unknown size has no price per its unit to convert.
        ((None, "st"), ("40", "l"), "l"),
        (("0", "st"), ("40", "l"), "l"),
        ((None, "st"), None, ""),
        (("0", "st"), None, ""),
    ],
)
def test_a_price_that_does_not_convert_falls_through_and_says_why(pack, unit_price, from_unit):
    egg, problem = product(pack=pack, unit_price=unit_price, values={12: "12.3"}), Problem(from_unit, "g")
    assert RULE.value(ingredient(default=egg), COST) == ValueInUse(None, "missing", problem)
    assert RULE.value(ingredient(own={COST: "5"}, default=egg), COST) == ValueInUse(Fraction(1, 20), "generic", problem)
    assert RULE.value(ingredient(default=egg), PROTEIN) == from_product("0.123")


def test_nutrition_that_does_not_convert_falls_through_and_says_why():
    milk = product(basis="ml", values={12: "3.4"})
    assert RULE.value(ingredient(default=milk), PROTEIN) == ValueInUse(None, "missing", Problem("ml", "g"))
    # Nothing to convert is no problem.
    assert RULE.value(ingredient(default=milk), ENERGY) == MISSING


def test_the_specs_examples():
    onion = ingredient(default=product(price="3.95"))
    assert 150 * RULE.value(onion, COST).per_unit == Fraction("2.9625")
    pepper = ingredient(default=product(pack=("1", "st"), unit_price=("40", "kg")))
    assert 200 * RULE.value(pepper, COST).per_unit == 8


def test_one_onion_does_not_cost_as_much_as_a_whole_bag():
    bag = product(price="20", pack=("1", "st"), unit_price=("20", "kg"))
    assert 200 * RULE.value(ingredient(conversions=[("st", "60")], default=bag), COST).per_unit == 4
    pepper = product(price="9.90", pack=("1", "st"), unit_price=("40", "kg"))
    assert 200 * RULE.value(ingredient(conversions=[("st", "150")], default=pepper), COST).per_unit == 8


# The ingredient's unit, the pack's price, the pack, the unit price, the
# ingredient's conversions and the match's, and the cost of one unit.
PIECES = {
    "a bag, weighed": ("st", "20", ("1", "st"), ("20", "kg"), [("kg", "16")], None, "1.25"),
    "a bag, by the pack's weight": ("st", "25", ("500", "g"), ("25", "st"), [("kg", "100")], None, "0.5"),
    "a pepper is a piece": ("st", "9.90", ("1", "st"), ("40", "kg"), [("g", "1/150")], None, "9.9"),
    "eggs, with no price by weight": ("st", "35", ("10", "st"), ("3.5", "st"), [("g", "1/58")], None, "3.5"),
    "a weight that doesn't convert": ("st", "20", ("1", "st"), ("20", "kg"), [], None, "20"),
    "exactly twice the weight price": ("st", "20", ("1", "st"), ("20", "kg"), [("kg", "2")], None, "20"),
    "a little more than twice": ("st", "20.01", ("1", "st"), ("20", "kg"), [("kg", "2")], None, "10"),
    "exactly half the weight price": ("st", "5", ("1", "st"), ("20", "kg"), [("kg", "2")], None, "5"),
    "a little less than half": ("st", "4.99", ("1", "st"), ("20", "kg"), [("kg", "2")], None, "10"),
    "the weight by the match's conversion": ("st", "20", ("1", "st"), ("20", "kg"), [], ("kg", "16"), "1.25"),
    "the match says what a piece is": ("g", "20", ("1", "st"), ("20", "l"), [("l", "1000")], ("st", "60"), "1/3"),
    "a free text is not a counted unit": (
        "g", "20", ("1", "bag"), ("20", "l"), [("bag", "60"), ("l", "1000")], None, "1/3",
    ),
    "a piece for nothing": ("st", "0", ("1", "st"), ("20", "kg"), [("kg", "16")], None, "1.25"),
    "both for nothing": ("st", "0", ("1", "st"), ("0", "kg"), [("kg", "16")], None, "0"),
}


@pytest.mark.parametrize(
    ("unit", "price", "pack", "unit_price", "own", "match", "expected"), PIECES.values(), ids=PIECES
)
def test_a_price_per_piece_gives_way_to_a_very_different_one_by_weight(
    unit, price, pack, unit_price, own, match, expected
):
    # A conversion is stored in 6 decimals: "1 st = 150 g" is "1 g = 0.006667 st".
    own = [(u, str(round(Decimal(Fraction(f).numerator) / Fraction(f).denominator, 6))) for u, f in own]
    row = ingredient(
        unit, conversions=own, match_conversion=match or (None, None),
        default=product(price=price, pack=pack, unit_price=unit_price),
    )
    assert RULE.value(row, COST) == from_product(expected)


@pytest.mark.parametrize(("basis", "expected"), [("g", "25/12"), (None, "25/12"), ("ml", "0.5")])
def test_a_price_per_litre_replaces_a_piece_only_for_a_product_measured_in_ml(basis, expected):
    """12 stock cubes for 25 kr, 4 kr per litre of stock made with them."""
    cubes = product(price="25", pack=("12", "st"), unit_price=("4", "l"), basis=basis)
    row = ingredient("st", conversions=[("l", "8")], default=cubes)
    assert RULE.value(row, COST) == from_product(expected)


@pytest.mark.parametrize(("basis", "expected"), [("g", "1/3"), ("ml", "0.02")])
def test_the_same_for_an_ingredient_in_g(basis, expected):
    bottle = product(price="20", pack=("1", "st"), unit_price=("20", "l"), basis=basis)
    row = ingredient(conversions=[("st", "60"), ("l", "1000")], default=bottle)
    assert RULE.value(row, COST) == from_product(expected)


def test_a_pack_in_litres_replaces_a_piece_whatever_the_nutrition_is_per():
    oil = product(price="50", pack=("1", "l"), unit_price=("50", "st"), basis="g")
    row = ingredient("st", conversions=[("l", "100")], default=oil)
    assert RULE.value(row, COST) == from_product("0.5")


def test_the_attribute_a_stores_price_fills_is_a_price():
    assert [RULE.is_price(a) for a in (COST, PROTEIN, FIBRE)] == [True, False, False]
    assert not ValueRule().is_price(COST)
