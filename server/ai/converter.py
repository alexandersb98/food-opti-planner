"""RecipeConverter, FactorSuggester and ProductMatcher for any ChatProvider."""

from collections.abc import Sequence
from decimal import Decimal

from server.ai.chat import ChatProvider
from server.ai.draft import CatalogEntry, Draft, IngredientToFind, Offer, Pick
from server.ai.errors import NoRecipeFound
from server.ai.prompts import (
    CONVERT_SYSTEM,
    FACTOR_SYSTEM,
    PHRASES_SYSTEM,
    RANKING_SYSTEM,
    convert_user,
    factor_user,
    phrases_user,
    ranking_user,
)
from server.ai.schema import (
    DRAFT_SCHEMA,
    FACTOR_SCHEMA,
    PHRASES_SCHEMA,
    RANKING_SCHEMA,
    parse_draft,
    parse_factor,
    parse_phrases,
    parse_ranking,
)


# Room for the model's thinking as well as the answer: models that think count
# it against the same limit, and an answer cut off is useless.
CONVERT_MAX_TOKENS = 16000
FACTOR_MAX_TOKENS = 2000
PHRASES_MAX_TOKENS = 4000  # of 10 ingredients
RANKING_MAX_TOKENS = 8000  # of 10 ingredients with 20 products each


class ProviderRecipeConverter:
    def __init__(self, chat: ChatProvider):
        self.chat = chat

    def convert(self, text: str, catalog: Sequence[CatalogEntry]) -> Draft:
        completion = self.chat.complete(
            CONVERT_SYSTEM,
            convert_user(text, catalog),
            max_tokens=CONVERT_MAX_TOKENS,
            schema=DRAFT_SCHEMA,
        )
        draft = parse_draft(completion.text)
        if not draft.lines:
            raise NoRecipeFound("no recipe in the text")
        return draft


class ProviderFactorSuggester:
    def __init__(self, chat: ChatProvider):
        self.chat = chat

    def suggest(self, ingredient: CatalogEntry, unit: str, food: str) -> Decimal:
        completion = self.chat.complete(
            FACTOR_SYSTEM,
            factor_user(ingredient, unit, food),
            max_tokens=FACTOR_MAX_TOKENS,
            schema=FACTOR_SCHEMA,
        )
        return parse_factor(completion.text)


class ProviderProductMatcher:
    def __init__(self, chat: ChatProvider):
        self.chat = chat

    def phrases(self, ingredients: Sequence[IngredientToFind]) -> dict[int, str]:
        completion = self.chat.complete(
            PHRASES_SYSTEM, phrases_user(ingredients), max_tokens=PHRASES_MAX_TOKENS, schema=PHRASES_SCHEMA
        )
        return parse_phrases(completion.text)

    def rank(self, offers: Sequence[Offer]) -> dict[int, tuple[Pick, ...]]:
        completion = self.chat.complete(
            RANKING_SYSTEM, ranking_user(offers), max_tokens=RANKING_MAX_TOKENS, schema=RANKING_SCHEMA
        )
        return parse_ranking(completion.text)
