"""The shapes the AI layer takes and hands over, and its interfaces."""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from decimal import Decimal
from typing import Protocol


@dataclass(frozen=True)
class CatalogEntry:
    """An ingredient of the user's catalogue, as the prompt shows it."""

    name: str
    unit: str
    conversion_units: tuple[str, ...] = ()


@dataclass(frozen=True)
class LineDraft:
    original_text: str
    amount: Decimal | None
    unit: str
    food: str
    match: str | None
    not_an_ingredient: bool


@dataclass(frozen=True)
class SectionDraft:
    name: str
    lines: tuple[LineDraft, ...]


@dataclass(frozen=True)
class Draft:
    name: str
    servings: int
    instructions: str
    sections: tuple[SectionDraft, ...]

    @property
    def lines(self) -> tuple[LineDraft, ...]:
        """All lines of all sections, in order."""
        return tuple(line for section in self.sections for line in section.lines)


class RecipeConverter(Protocol):
    def convert(self, text: str, catalog: Sequence[CatalogEntry]) -> Draft:
        """Turn recipe text into a draft.

        Raises AIServiceError (provider unreachable or erroring),
        BadAnswerError (the answer breaks the schema) and NoRecipeFound
        (the text holds no recipe)."""
        ...


class FactorSuggester(Protocol):
    def suggest(self, ingredient: CatalogEntry, unit: str, food: str) -> Decimal:
        """How many of the ingredient's own unit one `unit` of `food` makes.

        Raises AIServiceError and BadAnswerError."""
        ...


@dataclass(frozen=True)
class IngredientToFind:
    """An ingredient of the user's that a store product is wanted for."""

    id: int
    name: str
    unit: str


@dataclass(frozen=True)
class OfferedProduct:
    """A store's product as the prompt shows it. The texts are the store's."""

    id: str  # the store's
    name: str
    brand: str
    pack: str
    price: str
    unit_price: str
    availability: str
    convert_from: str | None  # a unit that doesn't become the ingredient's own; None: no factor is wanted


@dataclass(frozen=True)
class Offer:
    """What the store has for an ingredient."""

    ingredient: IngredientToFind
    products: tuple[OfferedProduct, ...]


@dataclass(frozen=True)
class Pick:
    """A product the model chose. The id is as answered, so it may be unknown."""

    id: str
    factor: Decimal | None  # how many of the ingredient's unit one `convert_from` makes


class ProductMatcher(Protocol):
    """Both raise AIServiceError and BadAnswerError. An ingredient may be
    missing from an answer, and an unknown one may be in it."""

    def phrases(self, ingredients: Sequence[IngredientToFind]) -> Mapping[int, str]:
        """What to search a Swedish store for, by ingredient id."""
        ...

    def rank(self, offers: Sequence[Offer]) -> Mapping[int, tuple[Pick, ...]]:
        """The products that suit each ingredient, the best first, by
        ingredient id."""
        ...
