"""Filtering and sorting a source's foods on the numbers of labels (food labels
spec, "Add from data source"). No FastAPI.

A filter is written `<label id>:<number>:<min>:<max>` and a sort
`<label id>:<number>:asc` or `:desc`. The number is an option's id, "score" or
"confidence". It is compared as it is shown, and sorted unrounded."""

import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from decimal import Decimal
from typing import Literal

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from . import label_answers, models
from .label_answers import Numbers

Number = int | Literal["score", "confidence"]

# ASCII digits only, and never so many that int() refuses them.
_WHOLE = re.compile(r"[0-9]{1,18}")
_ONE_DECIMAL = re.compile(r"[0-9]{1,18}(\.[0-9])?")


@dataclass(frozen=True)
class Measure:
    """One of a label's numbers."""

    label_id: int
    number: Number

    def of(self, found: Numbers | None) -> float | None:
        """The food's number, unrounded; None when it has none."""
        if found is None:
            return None
        if self.number == "score":
            return found.score
        if self.number == "confidence":
            return found.confidence
        return found.probabilities.get(self.number)

    def shown(self, value: float) -> Decimal:
        """As shown and compared: whole percents, or a score to one decimal."""
        return label_answers.one_decimal(value) if self.number == "score" else Decimal(label_answers.percent(value))


@dataclass(frozen=True)
class Filter:
    measure: Measure
    least: Decimal | None
    most: Decimal | None

    def passes(self, found: Numbers | None) -> bool:
        value = self.measure.of(found)
        if value is None:
            return False
        shown = self.measure.shown(value)
        return (self.least is None or shown >= self.least) and (self.most is None or shown <= self.most)


@dataclass(frozen=True)
class Sort:
    measure: Measure
    highest_first: bool


@dataclass(frozen=True)
class FoodNumber:
    """A number of one food, as shown."""

    label_id: int
    number: Number
    value: Decimal
    corrected: bool


@dataclass(frozen=True)
class Food:
    id: int
    name: str


@dataclass(frozen=True)
class Selection:
    foods: list[Food]
    # By label, in the filters' order: the foods without a number that a filter
    # asks for. A label without any is left out.
    unanswered: dict[int, int]
    measures: list[Measure]  # the filters' and the sort's, each once
    found: Mapping[int, Mapping[int, Numbers]]  # by label id, then food id

    def numbers(self, food_id: int) -> list[FoodNumber]:
        """The food's numbers that were filtered or sorted on."""
        numbers = []
        for measure in self.measures:
            found = self.found[measure.label_id].get(food_id)
            value = measure.of(found)
            if found is not None and value is not None:
                numbers.append(
                    FoodNumber(measure.label_id, measure.number, measure.shown(value), found.corrected is not None)
                )
        return numbers


def labels(db: Session) -> dict[int, models.Label]:
    """Every label with its options, by id. There are few, and so no id from a
    request reaches the database, which refuses too large ones."""
    rows = db.scalars(select(models.Label).options(selectinload(models.Label.options)))
    return {label.id: label for label in rows}


def parse_filter(text: str, labels: Mapping[int, models.Label]) -> Filter:
    """Raises ValueError, with what is wrong, for a filter that can't be used."""
    parts = text.split(":")
    if len(parts) != 4:
        raise ValueError("A filter is written <label id>:<number>:<min>:<max>.")
    label_id, number, *bounds = parts
    label, measure = _measure(label_id, number, labels)
    least, most = (_bound(bound, label, measure) for bound in bounds)
    if least is None and most is None:
        raise ValueError("A filter needs a min or a max.")
    if least is not None and most is not None and least > most:
        raise ValueError("The filter's min is above its max.")
    return Filter(measure, least, most)


def parse_sort(text: str, labels: Mapping[int, models.Label]) -> Sort:
    """Raises ValueError, with what is wrong, for a sort that can't be used."""
    parts = text.split(":")
    if len(parts) != 3 or parts[2] not in ("asc", "desc"):
        raise ValueError("A sort is written <label id>:<number>:asc or :desc.")
    _, measure = _measure(parts[0], parts[1], labels)
    return Sort(measure, highest_first=parts[2] == "desc")


def select_foods(
    db: Session,
    foods: Sequence[Food],
    labels: Mapping[int, models.Label],
    filters: Sequence[Filter],
    sort: Sort | None,
) -> Selection:
    """Those of `foods` that pass every filter. Without a sort they keep their
    order; with one, foods without its number come last and equals go by name."""
    measures = list(dict.fromkeys([f.measure for f in filters] + ([sort.measure] if sort else [])))
    named = dict.fromkeys(measure.label_id for measure in measures)
    states = label_answers.states(db, [food.id for food in foods]) if named else {}
    found = {label_id: label_answers.numbers(db, labels[label_id], states) for label_id in named}

    asked: dict[int, list[Measure]] = {}
    for one in filters:
        asked.setdefault(one.measure.label_id, []).append(one.measure)
    unanswered = {
        label_id: sum(any(m.of(found[label_id].get(food.id)) is None for m in asked_of) for food in foods)
        for label_id, asked_of in asked.items()
    }

    passing = [food for food in foods if all(f.passes(found[f.measure.label_id].get(food.id)) for f in filters)]
    if sort is not None:
        passing = _sorted(passing, sort, found[sort.measure.label_id])
    return Selection(
        foods=passing,
        unanswered={label_id: count for label_id, count in unanswered.items() if count},
        measures=measures,
        found=found,
    )


def _sorted(foods: Sequence[Food], sort: Sort, found: Mapping[int, Numbers]) -> list[Food]:
    def key(food: Food) -> tuple[bool, float, str, int]:
        value = sort.measure.of(found.get(food.id))
        order = 0.0 if value is None else -value if sort.highest_first else value
        return (value is None, order, food.name.casefold(), food.id)

    return sorted(foods, key=key)


def _measure(
    label_id: str, number: str, labels: Mapping[int, models.Label]
) -> tuple[models.Label, Measure]:
    label = labels.get(int(label_id)) if _WHOLE.fullmatch(label_id) else None
    if label is None:
        raise ValueError("No such label.")
    wanted = int(number) if _WHOLE.fullmatch(number) else number
    for known in _numbers_of(label):
        if known == wanted:
            return label, Measure(label.id, known)
    raise ValueError("The label has no such number.")


def _numbers_of(label: models.Label) -> list[Number]:
    """What a label of its kind is filtered and sorted on."""
    if label.kind == "score":
        return ["score", "confidence"]
    options = label.options[1:] if label.kind == "yes_no" else label.options  # of yes/no only Yes
    return [option.id for option in options]


def _bound(text: str, label: models.Label, measure: Measure) -> Decimal | None:
    """A bound as typed; None when it is empty."""
    if not text:
        return None
    is_score = measure.number == "score"
    top = len(label.options) - 1 if is_score else 100
    if not (_ONE_DECIMAL if is_score else _WHOLE).fullmatch(text) or Decimal(text) > top:
        kind = "a number with at most one decimal" if is_score else "a whole percent"
        raise ValueError(f"A bound of this filter is {kind}, from 0 to {top}.")
    return Decimal(text)
