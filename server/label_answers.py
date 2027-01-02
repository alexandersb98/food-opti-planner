"""The numbers in force for the foods of a label: Jev's answers, with the
user's corrections over them, and what follows from them. An answer is outdated
when the label's wording, or what Jev is told about the food, has changed since."""

import json
from collections.abc import Collection, Mapping
from dataclasses import dataclass
from datetime import datetime
from decimal import ROUND_HALF_UP, Decimal

from sqlalchemy import Select, select
from sqlalchemy.orm import InstrumentedAttribute, Session, selectinload

from . import models
from .jev.client import Option, Question, food_state
from .label_changes import UnnamedLabel

# More ids than this are not sent to the database: everything is read, and
# what was not asked for is left out here.
MANY = 500


@dataclass(frozen=True)
class Numbers:
    """The numbers in force for one food."""

    probabilities: Mapping[int, float]  # by option id; an option added since has none
    score: float | None
    confidence: float | None
    corrected: int | None  # the option the user chose
    outdated: bool  # never when corrected
    from_jev: "Numbers | None" = None  # under a correction: Jev's own, if Jev has answered


@dataclass(frozen=True)
class Counts:
    """How many of the foods asked about have what."""

    answered: int  # an up-to-date answer from Jev, corrected or not
    outdated: int  # an outdated one, corrected or not
    corrected: int


@dataclass(frozen=True)
class LabelTag:
    """A tag a food gets from a label."""

    tag_id: int
    name: str


def percent(p: float) -> int:
    """A probability as shown and compared: a whole percent, rounded half up."""
    return int((Decimal(str(p)) * 100).quantize(Decimal(1), rounding=ROUND_HALF_UP))


def one_decimal(score: float) -> Decimal:
    """A score as shown and compared: to one decimal, rounded half up."""
    return Decimal(str(score)).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP)


def states(db: Session, food_ids: Collection[int] | None = None) -> dict[int, dict[str, str]]:
    """What Jev is told about each food, by food id and in its order: every
    food of a data file that is not withdrawn, or the ones asked for, withdrawn
    or not."""
    asked_for = None if food_ids is None else set(food_ids)
    foods = select(models.SourceFood.id, models.SourceFood.name).order_by(models.SourceFood.id)
    if asked_for is None:
        foods = foods.join(models.DataSource).where(
            models.DataSource.kind == "file", models.SourceFood.withdrawn.is_(False)
        )
    else:
        foods = _among(foods, models.SourceFood.id, asked_for)
    names = {food_id: name for food_id, name in db.execute(foods) if asked_for is None or food_id in asked_for}
    groups = food_groups(db, names)
    return {food_id: food_state(name, groups.get(food_id, [])) for food_id, name in names.items()}


def food_groups(db: Session, food_ids: Collection[int]) -> dict[int, list[str]]:
    """The names of each food's groups, in name order; a food without any is
    left out. Of many foods, others than those asked for may be there too."""
    tags = models.source_food_tags.c
    groups: dict[int, list[str]] = {}
    for food_id, group in db.execute(
        _among(
            select(tags.food_id, models.Tag.name).join(models.Tag, models.Tag.id == tags.tag_id),
            tags.food_id,
            food_ids,
        )
    ):
        groups.setdefault(food_id, []).append(group)
    return {food_id: sorted(names) for food_id, names in groups.items()}


def asked_text(state: Mapping[str, str]) -> str:
    """A food's state as `LabelAnswer.asked` holds it."""
    return json.dumps(state, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def numbers(db: Session, label: models.Label, states: Mapping[int, Mapping[str, str]]) -> dict[int, Numbers]:
    """The numbers in force for the foods of `states`; those with neither an
    answer nor a correction are left out."""
    levels = {option.id: level for level, option in enumerate(label.options)}
    answer, correction = models.LabelAnswer, models.LabelCorrection
    found = {}
    for row in db.execute(
        _among(
            select(
                answer.food_id, answer.wording, answer.asked, answer.probabilities, answer.score, answer.confidence
            ).where(answer.label_id == label.id),
            answer.food_id,
            states,
        )
    ):
        if row.food_id in states:
            by_option = {int(option_id): p for option_id, p in row.probabilities.items()}
            found[row.food_id] = Numbers(
                probabilities={option_id: p for option_id, p in by_option.items() if option_id in levels},
                score=row.score,
                confidence=row.confidence,
                corrected=None,
                outdated=_outdated(label, row.wording, row.asked, states[row.food_id]),
            )
    for food_id, chosen in db.execute(
        _among(
            select(correction.food_id, correction.option_id).where(correction.label_id == label.id),
            correction.food_id,
            states,
        )
    ):
        # An option added since `label` was read is not known here.
        if food_id in states and chosen in levels:
            found[food_id] = Numbers(
                probabilities={option_id: float(option_id == chosen) for option_id in levels},
                score=float(levels[chosen]) if label.kind == "score" else None,
                confidence=None if label.kind == "yes_no" else 1.0,
                corrected=chosen,
                outdated=False,
                from_jev=found.get(food_id),
            )
    return found


def answered(
    db: Session, label: models.Label, states: Mapping[int, Mapping[str, str]]
) -> dict[int, tuple[bool, datetime]]:
    """Whether Jev's answer is outdated, and when it was given, for the foods of
    `states` that have one, corrected or not."""
    answer = models.LabelAnswer
    rows = db.execute(
        _among(
            select(answer.food_id, answer.wording, answer.asked, answer.answered_at).where(
                answer.label_id == label.id
            ),
            answer.food_id,
            states,
        )
    )
    return {
        row.food_id: (_outdated(label, row.wording, row.asked, states[row.food_id]), row.answered_at)
        for row in rows
        if row.food_id in states
    }


def due(
    db: Session, label: models.Label, states: Mapping[int, Mapping[str, str]], *, before: datetime | None = None
) -> list[int]:
    """The foods of `states` to ask Jev about, in their order: those with no
    answer or an outdated one, corrected or not. With `before` (UTC, without a
    zone) also those answered earlier than that."""
    done = {
        food_id
        for food_id, (outdated, answered_at) in answered(db, label, states).items()
        if not outdated and (before is None or answered_at >= before)
    }
    return [food_id for food_id in states if food_id not in done]


def counts(db: Session, label: models.Label, states: Mapping[int, Mapping[str, str]]) -> Counts:
    """How many of the foods of `states` are answered and corrected."""
    answers = answered(db, label, states)
    outdated = sum(is_outdated for is_outdated, _ in answers.values())
    correction = models.LabelCorrection
    corrected = db.scalars(
        _among(select(correction.food_id).where(correction.label_id == label.id), correction.food_id, states)
    )
    return Counts(
        answered=len(answers) - outdated,
        outdated=outdated,
        corrected=sum(food_id in states for food_id in corrected),
    )


def question_of(label: models.Label | UnnamedLabel) -> Question:
    """The label, stored or as a form has it, as the question Jev gets."""
    return Question(
        kind=label.kind,
        text=label.question,
        options=tuple(Option(option.name, option.description) for option in label.options),
    )


def tags_for(db: Session, food_id: int) -> list[LabelTag]:
    """The tags the food gets from its labels now, by the labels' names, each
    tag once."""
    told = states(db, [food_id])
    labels = db.scalars(
        select(models.Label)
        .where(models.Label.add_tag, models.Label.kind != "score")
        .order_by(models.Label.name, models.Label.id)
        .options(selectinload(models.Label.options).selectinload(models.LabelOption.tag))
    ).all()
    given: dict[int, LabelTag] = {}
    for label in labels:
        found = numbers(db, label, told).get(food_id)
        option = None if found is None or found.outdated else _tagging_option(label, found)
        if option is not None and option.tag is not None:
            given.setdefault(option.tag.id, LabelTag(option.tag.id, option.tag.name))
    return list(given.values())


def _tagging_option(label: models.Label, found: Numbers) -> models.LabelOption | None:
    """The option whose tag the numbers give: Yes, or the likeliest one (the
    first of equals), when it is at the cutoff or above as shown."""
    if label.kind == "yes_no":
        option = label.options[1]
    else:
        option = max(label.options, key=lambda o: found.probabilities.get(o.id, 0.0))
    return option if percent(found.probabilities.get(option.id, 0.0)) >= label.tag_cutoff else None


def _outdated(label: models.Label, wording: int, asked: str, state: Mapping[str, str]) -> bool:
    return wording != label.wording or asked != asked_text(state)


def _among(query: Select, column: InstrumentedAttribute, ids: Collection[int]) -> Select:
    """`query` for the rows of `ids` only, or for all when they are many: the
    caller leaves out the others."""
    return query.where(column.in_(ids)) if len(ids) <= MANY else query
