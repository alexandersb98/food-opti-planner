"""Saving a label: its fields as sent, and what a change does to the label's
answers and corrections (food labels spec, "Labels"). No FastAPI here:
`server/api/labels.py` calls these with a session."""

from collections.abc import Sequence
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, Field, StringConstraints, ValidationError, model_validator
from pydantic_core import InitErrorDetails, PydanticCustomError
from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session

from . import models
from .fields import NO_NUL, Name
from .jev.client import Kind

QUESTION_LENGTH = 1000
DESCRIPTION_LENGTH = 500
MIN_OPTIONS = 2
# The most options of each kind, and the longest name of one.
MAX_OPTIONS = {"yes_no": 2, "choice": 20, "score": 10}
OPTION_LENGTH = {"yes_no": 100, "choice": 100, "score": models.OPTION_NAME_LENGTH}
YES_NO = ("No", "Yes")


class LabelOptionFields(BaseModel):
    """A possible answer; for a score a level, whose text is the name."""

    # A stored option's, to keep it and its numbers; left out for a new one.
    id: int | None = None
    name: Annotated[
        str,
        StringConstraints(strip_whitespace=True, min_length=1, max_length=models.OPTION_NAME_LENGTH, pattern=NO_NUL),
    ]
    description: Annotated[
        Annotated[str, StringConstraints(strip_whitespace=True, max_length=DESCRIPTION_LENGTH, pattern=NO_NUL)] | None,
        AfterValidator(lambda text: text or None),
    ] = None
    tag_id: int | None = None


class UnnamedLabel(BaseModel):
    """All of a label but its name."""

    kind: Kind
    question: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=QUESTION_LENGTH, pattern=NO_NUL)
    ]
    add_tag: bool = False
    tag_cutoff: Annotated[int, Field(ge=1, le=100)] = 80
    # For yes/no always No and then Yes; for a score from the lowest level.
    options: Annotated[list[LabelOptionFields], Field(min_length=MIN_OPTIONS, max_length=max(MAX_OPTIONS.values()))]

    @model_validator(mode="after")
    def _options_fit_the_kind(self) -> "UnnamedLabel":
        errors = self._option_errors()
        if errors:
            # Raised this way, each error keeps its own place in the body.
            raise ValidationError.from_exception_data(type(self).__name__, errors)
        if self.kind == "score":
            for level in self.options:
                level.description = None  # Jev is told a level's text only
        return self

    def _option_errors(self) -> list[InitErrorDetails]:
        most, longest = MAX_OPTIONS[self.kind], OPTION_LENGTH[self.kind]
        if len(self.options) > most:
            ctx = {"field_type": "List", "max_length": most, "actual_length": len(self.options)}
            return [InitErrorDetails(type="too_long", loc=("options",), input=len(self.options), ctx=ctx)]
        errors, seen = [], set()
        for i, option in enumerate(self.options):
            error = None
            if len(option.name) > longest:
                error = InitErrorDetails(type="string_too_long", input=option.name, ctx={"max_length": longest})
            elif self.kind == "yes_no" and option.name != YES_NO[i]:
                error = InitErrorDetails(
                    type=PydanticCustomError("yes_no_options", "The options must be No and then Yes"),
                    input=option.name,
                )
            elif option.name.casefold() in seen:
                error = InitErrorDetails(
                    type=PydanticCustomError("duplicate", "This name is given twice"), input=option.name
                )
            if error is not None:
                errors.append({**error, "loc": ("options", i, "name")})
            seen.add(option.name.casefold())
        return errors


class LabelFields(UnnamedLabel):
    name: Annotated[Name, StringConstraints(pattern=NO_NUL)]


class ClearsAnswers(BaseModel):
    """The score's levels are others, or in another order, so all the label's
    answers and corrections would go: this many of each."""

    type: Literal["clears_answers"] = "clears_answers"
    answers: int
    corrections: int


class DropsCorrections(BaseModel):
    """The option would be removed, and the corrections to it with it."""

    type: Literal["drops_corrections"] = "drops_corrections"
    option_id: int
    name: str
    corrections: int


ChangeQuestion = ClearsAnswers | DropsCorrections


def questions(db: Session, label: models.Label, fields: LabelFields) -> list[ChangeQuestion]:
    """What saving `fields` would lose, for the user to agree to. Reads only.
    Withdrawn foods are counted too, as theirs is lost as well."""
    kept = _kept(label, fields)
    answer, correction = models.LabelAnswer, models.LabelCorrection
    corrections = dict(
        db.execute(
            select(correction.option_id, func.count())
            .where(correction.label_id == label.id)
            .group_by(correction.option_id)
        ).all()
    )
    if _other_scale(label, kept):
        answers = db.scalar(select(func.count()).select_from(answer).where(answer.label_id == label.id))
        lost = ClearsAnswers(answers=answers, corrections=sum(corrections.values()))
        return [lost] if lost.answers or lost.corrections else []
    return [
        DropsCorrections(option_id=option.id, name=option.name, corrections=corrections[option.id])
        for option in _removed(label, kept)
        if option.id in corrections
    ]


def apply(db: Session, label: models.Label, fields: LabelFields) -> None:
    """Give the label, new or stored, these fields, and drop the answers and
    corrections that go with the change. The ids in `fields` are checked, and a
    stored label's row is locked, by the caller."""
    kept = _kept(label, fields)
    removed = _removed(label, kept)
    other_scale = _other_scale(label, kept)
    if other_scale:
        for table in (models.LabelAnswer, models.LabelCorrection):
            db.execute(delete(table).where(table.label_id == label.id))
    elif removed:
        # The corrections to an option go with its row.
        _drop_numbers(db, label, {str(option.id) for option in removed})

    if (
        other_scale
        or removed
        or label.question != fields.question
        or any(
            option is None or (option.name, option.description) != (given.name, given.description)
            for option, given in zip(kept, fields.options)
        )
    ):
        label.wording += 1

    label.name, label.question = fields.name, fields.question
    label.add_tag, label.tag_cutoff = fields.add_tag, fields.tag_cutoff
    options = [option or models.LabelOption() for option in kept]
    for position, (option, given) in enumerate(zip(options, fields.options)):
        option.position, option.name = position, given.name
        option.description, option.tag_id = given.description, given.tag_id
    label.options = options


def _kept(label: models.Label, fields: LabelFields) -> list[models.LabelOption | None]:
    """The stored option each given one is, or None for a new one. No and Yes
    are always the stored ones."""
    if label.kind == "yes_no" and label.options:
        return list(label.options)
    stored = {option.id: option for option in label.options}
    return [stored.get(given.id) for given in fields.options]


def _removed(label: models.Label, kept: Sequence[models.LabelOption | None]) -> list[models.LabelOption]:
    return [option for option in label.options if option not in kept]


def _other_scale(label: models.Label, kept: Sequence[models.LabelOption | None]) -> bool:
    """Whether a stored score's levels are added to, removed or reordered."""
    return label.kind == "score" and bool(label.options) and list(kept) != list(label.options)


def _drop_numbers(db: Session, label: models.Label, option_ids: set[str]) -> None:
    """Take the numbers of these options out of the label's answers."""
    answer = models.LabelAnswer
    rows = db.execute(select(answer.food_id, answer.probabilities).where(answer.label_id == label.id))
    changed = [
        {
            "label_id": label.id,
            "food_id": food_id,
            "probabilities": {i: p for i, p in probabilities.items() if i not in option_ids},
        }
        for food_id, probabilities in rows
        if not option_ids.isdisjoint(probabilities)
    ]
    if changed:
        db.execute(update(answer), changed)
