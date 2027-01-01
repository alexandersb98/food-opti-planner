"""/api/labels: list, create, update and delete food labels, the questions Jev
answers for every food of a data source, and the user's corrections of its
answers (food labels spec)."""

from collections.abc import Mapping
from typing import Annotated

from fastapi import APIRouter, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import delete, select
from sqlalchemy.orm import Session, selectinload

from .. import label_answers, label_changes, models
from ..db import DbSession
from ..jev.client import Kind
from ..label_changes import LabelFields
from .catalog import References, commit_named, get_or_404, in_list
from .errors import NAME_IN_USE, FieldError, FieldErrors, invalid_fields

router = APIRouter(prefix="/labels", tags=["labels"])

NOT_FOUND = {404: {"description": "No such label"}}
NO_LABEL_OR_FOOD = {404: {"description": "No such label or food"}}


class LabelUpdate(LabelFields):
    # Answers yes to every question the request raises (a 409 with
    # `questions`); without it a request that raises any changes nothing.
    confirm: bool = False


class LabelQuestions(BaseModel):
    """The 409 body when a change would lose answers or corrections."""

    questions: list[Annotated[label_changes.ChangeQuestion, Field(discriminator="type")]]


class LabelOption(BaseModel):
    id: int
    name: str
    description: str | None
    tag_id: int | None


class Label(BaseModel):
    id: int
    name: str
    kind: Kind
    question: str
    add_tag: bool
    tag_cutoff: int
    options: list[LabelOption]
    # Of the foods that are not withdrawn: all of them, those with an
    # up-to-date answer from Jev, with an outdated one, and corrected by the
    # user (answered or not); `due` are those a run would ask about.
    food_count: int
    answered: int
    outdated: int
    corrected: int
    due: int


class CorrectionFields(BaseModel):
    option_id: int  # the right answer, one of the label's options


class Correction(BaseModel):
    food_id: int
    food_name: str
    option_id: int
    option_name: str


def _response(db: Session, label: models.Label, states: Mapping[int, Mapping[str, str]]) -> Label:
    counts = label_answers.counts(db, label, states)
    return Label(
        id=label.id,
        name=label.name,
        kind=label.kind,
        question=label.question,
        add_tag=label.add_tag,
        tag_cutoff=label.tag_cutoff,
        options=[
            LabelOption(id=o.id, name=o.name, description=o.description, tag_id=o.tag_id) for o in label.options
        ],
        food_count=len(states),
        answered=counts.answered,
        outdated=counts.outdated,
        corrected=counts.corrected,
        due=len(states) - counts.answered,
    )


def _check(db: Session, label: models.Label, body: LabelFields) -> None:
    """Answer 422 for another kind than the label's, and for options and tags
    it can't have."""
    if body.kind != label.kind:
        raise invalid_fields(
            [FieldError(loc=["body", "kind"], type="kind_fixed", msg="A saved label's type can't be changed")]
        )
    references = References(db)
    stored = [option.id for option in label.options]
    seen = set()
    for i, option in enumerate(body.options):
        if option.id is None:
            continue
        # No and Yes each have their own place.
        if option.id not in (stored[i : i + 1] if label.kind == "yes_no" else stored):
            references.error(["options", i, "id"], "unknown_option", "The label has no such option")
        elif option.id in seen:
            references.error(["options", i, "id"], "duplicate", "This option is given twice")
        seen.add(option.id)

    refs = [
        (loc, tag_id)
        for loc, tag_id in in_list("options", [o.tag_id for o in body.options], "tag_id")
        if tag_id is not None
    ]
    tags = references.rows(models.Tag, refs, "tag")
    for loc, tag_id in refs:
        if tag_id in tags and tags[tag_id].source_id is not None:
            references.error(loc, "source_tag", "A data source's tag can't be used")
    references.check()


@router.get("")
def list_labels(db: DbSession) -> list[Label]:
    labels = db.scalars(
        select(models.Label)
        .options(selectinload(models.Label.options))
        .order_by(models.Label.name, models.Label.id)
    ).all()
    states = label_answers.states(db) if labels else {}
    return [_response(db, label, states) for label in labels]


@router.post("", status_code=status.HTTP_201_CREATED, responses=NAME_IN_USE)
def create_label(body: LabelFields, db: DbSession) -> Label:
    label = models.Label(kind=body.kind, wording=0)
    _check(db, label, body)
    label_changes.apply(db, label, body)
    db.add(label)
    commit_named(db, label, "A label")
    return _response(db, label, label_answers.states(db))


@router.get("/{label_id}", responses=NOT_FOUND)
def get_label(label_id: int, db: DbSession) -> Label:
    return _response(db, get_or_404(db, models.Label, label_id, "label"), label_answers.states(db))


@router.put(
    "/{label_id}",
    response_model=Label,
    responses={
        **NOT_FOUND,
        409: {
            "model": FieldErrors | LabelQuestions,
            "description": "The name is already in use (`detail`), or the change needs answers (`questions`)",
        },
    },
)
def update_label(label_id: int, body: LabelUpdate, db: DbSession) -> Label | JSONResponse:
    # Locked, so that a run stores its answers before this change or after it.
    label = get_or_404(db, models.Label, label_id, "label", lock=True)
    _check(db, label, body)
    if not body.confirm:
        questions = label_changes.questions(db, label, body)
        if questions:
            return JSONResponse(
                status_code=status.HTTP_409_CONFLICT, content=LabelQuestions(questions=questions).model_dump()
            )
    label_changes.apply(db, label, body)
    commit_named(db, label, "A label")
    return _response(db, label, label_answers.states(db))


@router.delete("/{label_id}", status_code=status.HTTP_204_NO_CONTENT, responses=NOT_FOUND)
def delete_label(label_id: int, db: DbSession) -> None:
    db.delete(get_or_404(db, models.Label, label_id, "label"))
    db.commit()


@router.get("/{label_id}/corrections", responses=NOT_FOUND)
def list_corrections(label_id: int, db: DbSession) -> list[Correction]:
    """The label's corrections by food name, those of withdrawn foods too, as
    an edit counts them."""
    get_or_404(db, models.Label, label_id, "label")
    correction, food, option = models.LabelCorrection, models.SourceFood, models.LabelOption
    rows = db.execute(
        select(food.id, food.name, option.id, option.name)
        .select_from(correction)
        .join(food, food.id == correction.food_id)
        .join(option, option.id == correction.option_id)
        .where(correction.label_id == label_id)
        .order_by(food.name, food.id)
    )
    return [
        Correction(food_id=food_id, food_name=food_name, option_id=option_id, option_name=option_name)
        for food_id, food_name, option_id, option_name in rows
    ]


@router.put(
    "/{label_id}/corrections/{food_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    responses={**NO_LABEL_OR_FOOD, 422: {"model": FieldErrors, "description": "The label has no such option"}},
)
def correct_food(label_id: int, food_id: int, body: CorrectionFields, db: DbSession) -> None:
    """Store the user's own answer for the food, over an earlier one."""
    label = _label_to_correct(db, label_id, food_id)
    if body.option_id not in [option.id for option in label.options]:
        raise invalid_fields(
            [FieldError(loc=["body", "option_id"], type="unknown_option", msg="The label has no such option")]
        )
    # Deleted first, which also makes a second request wait on SQLite, where
    # the lock does nothing.
    _delete_correction(db, label_id, food_id)
    db.add(
        models.LabelCorrection(
            label_id=label_id, food_id=food_id, option_id=body.option_id, corrected_at=models.now()
        )
    )
    db.commit()


@router.delete(
    "/{label_id}/corrections/{food_id}", status_code=status.HTTP_204_NO_CONTENT, responses=NO_LABEL_OR_FOOD
)
def undo_correction(label_id: int, food_id: int, db: DbSession) -> None:
    """Give Jev's answer, if any, back. Without a correction nothing happens."""
    _label_to_correct(db, label_id, food_id)
    _delete_correction(db, label_id, food_id)
    db.commit()


def _label_to_correct(db: Session, label_id: int, food_id: int) -> models.Label:
    """The label, or a 404 if it or the food is unknown. Locked, so that no
    correction changes between an edit's question about them and its save."""
    label = get_or_404(db, models.Label, label_id, "label", lock=True)
    get_or_404(db, models.SourceFood, food_id, "food")
    return label


def _delete_correction(db: Session, label_id: int, food_id: int) -> None:
    correction = models.LabelCorrection
    db.execute(delete(correction).where(correction.label_id == label_id, correction.food_id == food_id))
