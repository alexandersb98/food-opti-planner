"""The JSON schemas shown to the model and the validators for its answers."""

import json
import re
from decimal import Decimal, InvalidOperation
from typing import Any

from server.ai.draft import Draft, LineDraft, Pick, SectionDraft
from server.ai.errors import BadAnswerError

DRAFT_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "name": {"type": "string"},
        "servings": {"type": "integer", "minimum": 1},
        "instructions": {"type": "string"},
        "sections": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "name": {"type": "string"},
                    "lines": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "original_text": {"type": "string"},
                                "amount": {"type": ["number", "null"]},
                                "unit": {"type": "string"},
                                "food": {"type": "string"},
                                "match": {"type": ["string", "null"]},
                                "not_an_ingredient": {"type": "boolean"},
                            },
                            "required": [
                                "original_text",
                                "amount",
                                "unit",
                                "food",
                                "match",
                                "not_an_ingredient",
                            ],
                        },
                    },
                },
                "required": ["name", "lines"],
            },
        },
    },
    "required": ["name", "servings", "instructions", "sections"],
}

FACTOR_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {"factor": {"type": "number", "exclusiveMinimum": 0}},
    "required": ["factor"],
}

PHRASES_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "phrases": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {"id": {"type": "integer"}, "phrase": {"type": "string"}},
                "required": ["id", "phrase"],
            },
        }
    },
    "required": ["phrases"],
}

RANKING_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "ingredients": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "id": {"type": "integer"},
                    "products": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {"id": {"type": "string"}, "factor": {"type": ["number", "null"]}},
                            "required": ["id", "factor"],
                        },
                    },
                },
                "required": ["id", "products"],
            },
        }
    },
    "required": ["ingredients"],
}

_UNENFORCEABLE = {"minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum"}


def strict_schema(schema: dict[str, Any]) -> dict[str, Any]:
    """The schema in the form a provider's schema enforcement accepts
    (Anthropic structured outputs): every object closed with
    `additionalProperties: false`, a list of types written as `anyOf`, and the
    numeric bounds left out. The parsers below still check the bounds."""
    out: dict[str, Any] = {}
    for key, value in schema.items():
        if key in _UNENFORCEABLE:
            continue
        if key == "properties":
            out[key] = {name: strict_schema(sub) for name, sub in value.items()}
        elif key == "items":
            out[key] = strict_schema(value)
        else:
            out[key] = value
    if isinstance(out.get("type"), list):
        out["anyOf"] = [{"type": t} for t in out.pop("type")]
    if out.get("type") == "object":
        out["additionalProperties"] = False
    return out


_FENCE = re.compile(r"^```[a-zA-Z]*\s*\n?(.*?)\n?```$", re.DOTALL)


def parse_json_object(text: str) -> dict[str, Any]:
    """The JSON object in a model's text; numbers become Decimal."""
    stripped = text.strip()
    fence = _FENCE.match(stripped)
    if fence:
        stripped = fence.group(1).strip()
    candidates = [stripped]
    first, last = stripped.find("{"), stripped.rfind("}")
    if first != -1 and last > first:
        candidates.append(stripped[first : last + 1])
    for candidate in candidates:
        try:
            value = json.loads(candidate, parse_float=Decimal)
        except (ValueError, RecursionError):
            continue
        if isinstance(value, dict):
            return value
        raise BadAnswerError("$: not a JSON object")
    raise BadAnswerError("$: not JSON")


def _get(obj: dict[str, Any], key: str, path: str) -> Any:
    if key not in obj:
        raise BadAnswerError(f"{path}.{key}: missing")
    return obj[key]


def _string(value: Any, path: str) -> str:
    if not isinstance(value, str):
        raise BadAnswerError(f"{path}: must be a string")
    return value


MAX_DIGITS = 12  # a number with a larger exponent is not a sensible amount
MAX_SERVINGS = 1000


def _sane(number: Decimal, path: str) -> Decimal:
    """Refuse NaN, infinity and huge or tiny exponents before any arithmetic on them."""
    if not number.is_finite() or number.adjusted() > MAX_DIGITS:
        raise BadAnswerError(f"{path}: number out of range")
    # Tiny exponents are as unsafe as huge ones for later arithmetic, and no
    # amount that small is meaningful.
    if number != 0 and number.adjusted() < -MAX_DIGITS:
        raise BadAnswerError(f"{path}: number out of range")
    return number


def _number(value: Any, path: str) -> Decimal:
    """A JSON number, or a numeric string with . or , (not a fraction)."""
    if isinstance(value, bool):
        raise BadAnswerError(f"{path}: must be a number, not a boolean")
    if isinstance(value, Decimal):
        return _sane(value, path)
    if isinstance(value, int):
        return _sane(Decimal(value), path)
    if isinstance(value, str):
        try:
            number = Decimal(value.strip().replace(",", "."))
        except InvalidOperation:
            raise BadAnswerError(f"{path}: not a number: {value!r}") from None
        return _sane(number, path)
    raise BadAnswerError(f"{path}: must be a number")


def _object(value: Any, path: str) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise BadAnswerError(f"{path}: must be an object")
    return value


def _line(raw: Any, path: str) -> LineDraft:
    obj = _object(raw, path)
    not_an_ingredient = _get(obj, "not_an_ingredient", path)
    if not isinstance(not_an_ingredient, bool):
        raise BadAnswerError(f"{path}.not_an_ingredient: must be a boolean")
    raw_amount = _get(obj, "amount", path)
    amount: Decimal | None
    if raw_amount is None:
        if not not_an_ingredient:
            raise BadAnswerError(f"{path}.amount: null is only allowed on a not_an_ingredient line")
        amount = None
    else:
        amount = _number(raw_amount, f"{path}.amount")
        if amount <= 0:
            raise BadAnswerError(f"{path}.amount: must be greater than 0")
    raw_match = _get(obj, "match", path)
    if raw_match is not None and not isinstance(raw_match, str):
        raise BadAnswerError(f"{path}.match: must be a string or null")
    return LineDraft(
        original_text=_string(_get(obj, "original_text", path), f"{path}.original_text"),
        amount=amount,
        unit=_string(_get(obj, "unit", path), f"{path}.unit"),
        food=_string(_get(obj, "food", path), f"{path}.food"),
        match=raw_match,
        not_an_ingredient=not_an_ingredient,
    )


def parse_draft(text: str) -> Draft:
    """Validate a model's answer text and build the Draft, or BadAnswerError."""
    root = parse_json_object(text)
    raw_servings = _get(root, "servings", "$")
    if isinstance(raw_servings, bool) or not isinstance(raw_servings, (int, Decimal)):
        raise BadAnswerError("$.servings: must be an integer")
    number = _sane(Decimal(raw_servings), "$.servings")
    if number != number.to_integral_value():
        raise BadAnswerError("$.servings: must be an integer")
    servings = int(number)
    if not 1 <= servings <= MAX_SERVINGS:
        raise BadAnswerError(f"$.servings: must be between 1 and {MAX_SERVINGS}")
    raw_sections = _get(root, "sections", "$")
    if not isinstance(raw_sections, list):
        raise BadAnswerError("$.sections: must be an array")
    sections = []
    for i, raw_section in enumerate(raw_sections):
        spath = f"$.sections[{i}]"
        section = _object(raw_section, spath)
        raw_lines = _get(section, "lines", spath)
        if not isinstance(raw_lines, list):
            raise BadAnswerError(f"{spath}.lines: must be an array")
        lines = tuple(_line(raw, f"{spath}.lines[{j}]") for j, raw in enumerate(raw_lines))
        sections.append(
            SectionDraft(name=_string(_get(section, "name", spath), f"{spath}.name"), lines=lines)
        )
    return Draft(
        name=_string(_get(root, "name", "$"), "$.name"),
        servings=servings,
        instructions=_string(_get(root, "instructions", "$"), "$.instructions"),
        sections=tuple(sections),
    )


def parse_factor(text: str) -> Decimal:
    """Validate a factor answer `{"factor": number}`, or BadAnswerError."""
    root = parse_json_object(text)
    factor = _number(_get(root, "factor", "$"), "$.factor")
    if factor <= 0:
        raise BadAnswerError("$.factor: must be greater than 0")
    return factor


def _list(value: Any, path: str) -> list[Any]:
    if not isinstance(value, list):
        raise BadAnswerError(f"{path}: must be an array")
    return value


def _id(value: Any, path: str) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise BadAnswerError(f"{path}: must be an integer")
    return value


def parse_phrases(text: str) -> dict[int, str]:
    """Validate a search phrases answer, or BadAnswerError. The first phrase
    of an id counts."""
    phrases: dict[int, str] = {}
    for i, raw in enumerate(_list(_get(parse_json_object(text), "phrases", "$"), "$.phrases")):
        path = f"$.phrases[{i}]"
        entry = _object(raw, path)
        phrase = _string(_get(entry, "phrase", path), f"{path}.phrase")
        phrases.setdefault(_id(_get(entry, "id", path), f"{path}.id"), phrase)
    return phrases


def parse_ranking(text: str) -> dict[int, tuple[Pick, ...]]:
    """Validate a ranking answer, or BadAnswerError. The first entry of an
    ingredient counts. A factor that is no usable number is none: the pick is
    good without it."""
    ranking: dict[int, tuple[Pick, ...]] = {}
    for i, raw in enumerate(_list(_get(parse_json_object(text), "ingredients", "$"), "$.ingredients")):
        path = f"$.ingredients[{i}]"
        entry = _object(raw, path)
        picks = []
        for j, raw_product in enumerate(_list(_get(entry, "products", path), f"{path}.products")):
            product_path = f"{path}.products[{j}]"
            product = _object(raw_product, product_path)
            product_id = _get(product, "id", product_path)
            if not isinstance(product_id, str):
                product_id = str(_id(product_id, f"{product_path}.id"))
            picks.append(Pick(product_id, _factor_or_none(product.get("factor"))))
        ranking.setdefault(_id(_get(entry, "id", path), f"{path}.id"), tuple(picks))
    return ranking


def _factor_or_none(value: Any) -> Decimal | None:
    try:
        factor = _number(value, "factor")
    except BadAnswerError:
        return None
    return factor if factor > 0 else None
