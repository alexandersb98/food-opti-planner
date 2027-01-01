"""/api/labels: list, create, update and delete food labels, the questions Jev
answers for every food of a data source (food labels spec)."""

from collections.abc import Mapping
from typing import Annotated

from fastapi import APIRouter, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from .. import label_answers, label_changes, models
from ..db import DbSession
from ..jev.client import Kind
from ..label_changes import LabelFields
from .catalog import References, commit_named, get_or_404, in_list
from .errors import NAME_IN_USE, FieldError, FieldErrors, invalid_fields

router = APIRouter(prefix="/labels", tags=["labels"])

NOT_FOUND = {404: {"description": "No such label"}}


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
