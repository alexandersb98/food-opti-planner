"""/api/data-sources: the data sources, loaded from files or a store's (S1), one source's
page (S2): its columns, and its colour, the one thing to edit; and its foods
for Add from data source (C7): a search and a preview of the ingredient a food
would become."""

from datetime import UTC, datetime
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Query, status
from pydantic import AfterValidator, BaseModel, ConfigDict, StringConstraints
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import selectinload

from .. import label_answers, label_filters, models, source_values, units
from ..fields import plain
from ..db import DbSession
from ..jev.client import Kind
from .catalog import References
from .errors import FieldError, FieldErrors, invalid_fields

router = APIRouter(prefix="/data-sources", tags=["data sources"])

NOT_FOUND = {404: {"description": "No such data source"}}

# "#rrggbb", saved in lower case.
Colour = Annotated[
    str, StringConstraints(pattern=r"^#[0-9a-fA-F]{6}$"), AfterValidator(str.lower)
]


class DataSourceSummary(BaseModel):
    key: str
    # "file": a copy of a data file. "store": a food store, which has columns
    # but no foods or file, so its version is empty and `imported_at` only says
    # when it was added.
    kind: Literal["file", "store"]
    name: str
    colour: str
    version: str
    imported_at: datetime
    # The foods and columns the file still has (not withdrawn).
    food_count: int
    column_count: int
    # Of those columns, how many are mapped to an attribute.
    mapped_count: int


class SourceColumn(BaseModel):
    id: int
    key: str
    name: str
    unit: str
    withdrawn: bool
    attribute_id: int | None


class DataSource(DataSourceSummary):
    attribution: str | None
    # Active columns by name, then the withdrawn ones by name.
    columns: list[SourceColumn]


class DataSourceChanges(BaseModel):
    model_config = ConfigDict(extra="forbid")

    colour: Colour


class ColumnMapping(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # The attribute this column feeds; null: none.
    attribute_id: int | None


def _counts(db: DbSession, model: type[models.SourceFood | models.SourceColumn]) -> dict[int, int]:
    """How many rows of `model` each source has that are not withdrawn."""
    rows = db.execute(
        select(model.source_id, func.count())
        .where(model.withdrawn.is_(False))
        .group_by(model.source_id)
    )
    return dict(rows.all())


def _mapped_counts(db: DbSession) -> dict[int, int]:
    """How many columns each source has that are not withdrawn and are mapped."""
    rows = db.execute(
        select(models.SourceColumn.source_id, func.count())
        .where(models.SourceColumn.withdrawn.is_(False), models.SourceColumn.attribute_id.is_not(None))
        .group_by(models.SourceColumn.source_id)
    )
    return dict(rows.all())


def _summary(
    source: models.DataSource,
    foods: dict[int, int],
    columns: dict[int, int],
    mapped: dict[int, int],
) -> DataSourceSummary:
    return DataSourceSummary(
        key=source.key,
        kind=source.kind,  # type: ignore[arg-type]
        name=source.name,
        colour=source.colour,
        version=source.version,
        imported_at=source.imported_at.replace(tzinfo=UTC),  # stored as UTC
        food_count=foods.get(source.id, 0),
        column_count=columns.get(source.id, 0),
        mapped_count=mapped.get(source.id, 0),
    )


def _detail(db: DbSession, source: models.DataSource) -> DataSource:
    columns = db.scalars(
        select(models.SourceColumn)
        .where(models.SourceColumn.source_id == source.id)
        .order_by(models.SourceColumn.withdrawn, models.SourceColumn.name, models.SourceColumn.id)
    ).all()
    summary = _summary(
        source,
        _counts(db, models.SourceFood),
        _counts(db, models.SourceColumn),
        _mapped_counts(db),
    )
    return DataSource(
        **summary.model_dump(),
        attribution=source.attribution,
        columns=[_column(c) for c in columns],
    )


def _column(column: models.SourceColumn) -> SourceColumn:
    return SourceColumn(
        id=column.id,
        key=column.key,
        name=column.name,
        unit=column.unit,
        withdrawn=column.withdrawn,
        attribute_id=column.attribute_id,
    )


def _get(db: DbSession, key: str) -> models.DataSource:
    source = db.scalar(select(models.DataSource).where(models.DataSource.key == key))
    if source is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No such data source")
    return source


@router.get("")
def list_data_sources(db: DbSession) -> list[DataSourceSummary]:
    sources = db.scalars(select(models.DataSource).order_by(models.DataSource.name, models.DataSource.id))
    foods, columns = _counts(db, models.SourceFood), _counts(db, models.SourceColumn)
    mapped = _mapped_counts(db)
    return [_summary(source, foods, columns, mapped) for source in sources]


@router.get("/{key}", responses=NOT_FOUND)
def get_data_source(key: str, db: DbSession) -> DataSource:
    return _detail(db, _get(db, key))


@router.patch("/{key}", responses=NOT_FOUND)
def update_data_source(key: str, body: DataSourceChanges, db: DbSession) -> DataSource:
    source = _get(db, key)
    source.colour = body.colour
    db.commit()
    return _detail(db, source)


def _mapping_error(error_type: str, msg: str) -> HTTPException:
    return invalid_fields([FieldError(loc=["body", "attribute_id"], type=error_type, msg=msg)])


def _taken(db: DbSession, column: models.SourceColumn, attribute: models.Attribute) -> HTTPException | None:
    """The refusal if another column of the same source (withdrawn or not)
    already feeds the attribute."""
    holder = db.scalar(
        select(models.SourceColumn).where(
            models.SourceColumn.source_id == column.source_id,
            models.SourceColumn.attribute_id == attribute.id,
            models.SourceColumn.id != column.id,
        )
    )
    if holder is None:
        return None
    return _mapping_error(
        "attribute_taken", f"{attribute.name} is already mapped from {holder.name}."
    )


@router.put(
    "/{key}/columns/{column_id}",
    responses={
        404: {"description": "No such data source or column"},
        422: {"model": FieldErrors, "description": "Unknown, taken or non-converting attribute"},
    },
)
def map_column(key: str, column_id: int, body: ColumnMapping, db: DbSession) -> SourceColumn:
    """Map a column to an attribute (or, with null, to none). The attribute's
    unit must convert with the column's, and one column of a source feeds an
    attribute at most (data source spec, decisions 5 to 7)."""
    source = _get(db, key)
    column = db.scalar(
        select(models.SourceColumn).where(
            models.SourceColumn.id == column_id, models.SourceColumn.source_id == source.id
        )
    )
    if column is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No such column")
    if body.attribute_id is None:
        column.attribute_id = None
        db.commit()
        return _column(column)

    references = References(db)
    found = references.rows(models.Attribute, [(["attribute_id"], body.attribute_id)], "attribute")
    references.check()
    attribute = found[body.attribute_id]
    if column.attribute_id == attribute.id:
        return _column(column)
    if units.factor(column.unit, attribute.unit) is None:
        shown = column.unit or "no unit"
        raise _mapping_error(
            "unit_mismatch",
            f"{column.name} is in {shown}, and {attribute.name} in {attribute.unit}: "
            "they don't convert.",
        )
    taken = _taken(db, column, attribute)
    if taken is not None:
        raise taken
    column.attribute_id = attribute.id
    try:
        db.commit()
    except IntegrityError:
        # Another request mapped the attribute from a second column first.
        db.rollback()
        column = db.get(models.SourceColumn, column_id)
        attribute = db.get(models.Attribute, body.attribute_id)
        if column is None or attribute is None:
            raise
        taken = _taken(db, column, attribute)
        if taken is None:
            raise
        raise taken from None
    return _column(column)


FOODS_PER_PAGE = 20


class FoodNumber(BaseModel):
    """One of a label's numbers for a food, as the filters compare it."""

    label_id: int
    number: label_filters.Number  # an option's id, "score" or "confidence"
    value: float  # a whole percent, or the score to one decimal
    corrected: bool  # the user's own answer, not Jev's


class FoodSummary(BaseModel):
    id: int
    name: str
    # The names of the food's source tags (its food groups), in name order.
    groups: list[str]
    # The numbers filtered or sorted on, each once; one the food lacks is left out.
    numbers: list[FoodNumber]


class Unanswered(BaseModel):
    label_id: int
    count: int


class FoodPage(BaseModel):
    foods: list[FoodSummary]
    # How many foods match the search and the filters, not how many are in this page.
    total: int
    offset: int
    limit: int
    # For each label filtered on, how many foods match the search but have no
    # number for its filter, and so are not listed. A label with none is left out.
    unanswered: list[Unanswered]


class PreviewSource(BaseModel):
    key: str
    name: str
    colour: str


class PreviewValue(BaseModel):
    attribute_id: int
    attribute_name: str
    attribute_unit: str
    column_name: str
    value: str


class PreviewGroup(BaseModel):
    tag_id: int
    name: str


class PreviewLabelOption(BaseModel):
    option_id: int
    name: str
    percent: int | None  # null: no answer, or the option was added since


class PreviewNumbers(BaseModel):
    """A label's numbers for the food, as shown: each option's whole percent, and
    the score to one decimal."""

    options: list[PreviewLabelOption]
    score: float | None
    confidence: int | None


class PreviewLabel(BaseModel):
    """A label's numbers in force for the food, as shown: whole percents, and
    the score to one decimal."""

    label_id: int
    name: str
    kind: Kind
    options: list[PreviewLabelOption]
    score: float | None  # score only
    confidence: int | None  # a whole percent; choice and score only
    corrected_option_id: int | None  # the user's own answer, if any
    # Under a correction: Jev's own numbers; null when Jev has not answered, or
    # when nothing is corrected, as the numbers above are then Jev's.
    from_jev: PreviewNumbers | None
    # Whether the label or the food has changed since Jev's own answer, also
    # under a correction.
    outdated: bool


class PreviewLabelTag(BaseModel):
    tag_id: int
    name: str


class ExistingIngredient(BaseModel):
    id: int
    name: str


class FoodPreview(BaseModel):
    """The ingredient a food would become: what Add from data source copies."""

    id: int
    name: str
    withdrawn: bool
    source: PreviewSource
    # The food's name trimmed and cut to an ingredient name's length.
    suggested_name: str
    unit: str
    basis: str
    values: list[PreviewValue]
    # Attributes whose value is too large to store, so it is not copied.
    skipped: list[str]
    groups: list[PreviewGroup]
    # Every label by name, unanswered ones too.
    labels: list[PreviewLabel]
    # The tags the labels give the food now, each once.
    label_tags: list[PreviewLabelTag]
    # Ingredients already linked to this food, by name.
    existing: list[ExistingIngredient]


def _groups(db: DbSession, food_ids: list[int]) -> dict[int, list[models.Tag]]:
    """The source tags of each food, by name, in one query."""
    rows = db.execute(
        select(models.source_food_tags.c.food_id, models.Tag)
        .join(models.Tag, models.Tag.id == models.source_food_tags.c.tag_id)
        .where(models.source_food_tags.c.food_id.in_(food_ids))
        .order_by(models.Tag.name, models.Tag.id)
    )
    groups: dict[int, list[models.Tag]] = {}
    for food_id, tag in rows:
        groups.setdefault(food_id, []).append(tag)
    return groups


def _search_rank(name: str, text: str) -> tuple[bool, str]:
    folded = name.casefold()
    return (not folded.startswith(text), folded)


def _label_parameters(
    filters: list[str], sort: str | None, labels: dict[int, models.Label]
) -> tuple[list[label_filters.Filter], label_filters.Sort | None]:
    """The filters and the sort as asked for, or one 422 naming every bad one."""
    errors: list[FieldError] = []
    read, order = [], None
    for i, text in enumerate(filters):
        try:
            read.append(label_filters.parse_filter(text, labels))
        except ValueError as exc:
            errors.append(FieldError(loc=["query", "filter", i], type="invalid_filter", msg=str(exc)))
    if sort is not None:
        try:
            order = label_filters.parse_sort(sort, labels)
        except ValueError as exc:
            errors.append(FieldError(loc=["query", "sort"], type="invalid_sort", msg=str(exc)))
    if errors:
        raise invalid_fields(errors)
    return read, order


@router.get(
    "/{key}/foods",
    responses={**NOT_FOUND, 422: {"model": FieldErrors, "description": "A filter or sort that can't be used"}},
)
def search_foods(
    key: str,
    db: DbSession,
    search: str = "",
    offset: Annotated[int, Query(ge=0)] = 0,
    filters: Annotated[
        list[str],
        Query(
            alias="filter",
            description="`<label id>:<number>:<min>:<max>`, where the number is an option's id, `score` or "
            "`confidence`, and one bound may be empty. Bounds are whole percents, or a score with at most one "
            "decimal. A food must pass every filter.",
        ),
    ] = [],
    sort: Annotated[
        str | None, Query(description="`<label id>:<number>:desc` or `:asc`. Foods without the number come last.")
    ] = None,
) -> FoodPage:
    """The source's foods (not withdrawn) whose name contains `search`, ignoring
    case, 20 at a time: names starting with it first, then by name, unless
    `sort` says otherwise. Matched in Python on the case-folded name, as
    SQLite's lower() knows only ASCII."""
    source = _get(db, key)
    labels = label_filters.labels(db) if filters or sort is not None else {}
    asked, order = _label_parameters(filters, sort, labels)
    rows = db.execute(
        select(models.SourceFood.id, models.SourceFood.name).where(
            models.SourceFood.source_id == source.id, models.SourceFood.withdrawn.is_(False)
        )
    ).all()
    text = search.strip().casefold()
    matches = sorted(
        (label_filters.Food(row.id, row.name) for row in rows if text in row.name.casefold()),
        key=lambda food: (*_search_rank(food.name, text), food.id),
    )
    selected = label_filters.select_foods(db, matches, labels, asked, order)
    page = selected.foods[offset : offset + FOODS_PER_PAGE]
    groups = _groups(db, [food.id for food in page])
    return FoodPage(
        foods=[
            FoodSummary(
                id=food.id,
                name=food.name,
                groups=[tag.name for tag in groups.get(food.id, [])],
                numbers=[FoodNumber.model_validate(n, from_attributes=True) for n in selected.numbers(food.id)],
            )
            for food in page
        ],
        total=len(selected.foods),
        offset=offset,
        limit=FOODS_PER_PAGE,
        unanswered=[Unanswered(label_id=label_id, count=count) for label_id, count in selected.unanswered.items()],
    )


def _labels(db: DbSession, food_id: int) -> list[PreviewLabel]:
    """Every label with its numbers for the food."""
    labels = db.scalars(
        select(models.Label)
        .options(selectinload(models.Label.options))
        .order_by(models.Label.name, models.Label.id)
    ).all()
    states = label_answers.states(db, [food_id]) if labels else {}
    return [_label(label, label_answers.numbers(db, label, states).get(food_id)) for label in labels]


def _label(label: models.Label, found: label_answers.Numbers | None) -> PreviewLabel:
    from_jev = None if found is None else found.from_jev
    jevs = from_jev or found  # Jev's own, unless only the user has answered
    return PreviewLabel(
        label_id=label.id,
        name=label.name,
        kind=label.kind,  # type: ignore[arg-type]
        **_shown(label, found).model_dump(),
        corrected_option_id=None if found is None else found.corrected,
        from_jev=None if from_jev is None else _shown(label, from_jev),
        outdated=jevs is not None and jevs.outdated,
    )


def _shown(label: models.Label, found: label_answers.Numbers | None) -> PreviewNumbers:
    """The numbers of every option the label has now, rounded."""
    probabilities = {} if found is None else found.probabilities
    score = None if found is None else found.score
    confidence = None if found is None else found.confidence
    return PreviewNumbers(
        options=[
            PreviewLabelOption(
                option_id=option.id,
                name=option.name,
                percent=label_answers.percent(probabilities[option.id]) if option.id in probabilities else None,
            )
            for option in label.options
        ],
        score=None if score is None else float(label_answers.one_decimal(score)),
        confidence=None if confidence is None else label_answers.percent(confidence),
    )


def food_preview(db: DbSession, source: models.DataSource, food: models.SourceFood) -> FoodPreview:
    unit, basis = source_values.food_basis(db)
    copied = source_values.copied_values(db, food)
    existing = db.execute(
        select(models.Ingredient.id, models.Ingredient.name)
        .where(models.Ingredient.source_food_id == food.id)
        .order_by(models.Ingredient.name, models.Ingredient.id)
    )
    return FoodPreview(
        id=food.id,
        name=food.name,
        withdrawn=food.withdrawn,
        source=PreviewSource(key=source.key, name=source.name, colour=source.colour),
        suggested_name=food.name.strip()[: models.NAME_LENGTH].strip(),
        unit=unit,
        basis=plain(basis),
        values=[
            PreviewValue(
                attribute_id=c.attribute.id,
                attribute_name=c.attribute.name,
                attribute_unit=c.attribute.unit,
                column_name=c.column.name,
                value=plain(c.value),
            )
            for c in copied.values
        ],
        skipped=copied.skipped,
        groups=[PreviewGroup(tag_id=t.id, name=t.name) for t in _groups(db, [food.id]).get(food.id, [])],
        labels=_labels(db, food.id),
        label_tags=[
            PreviewLabelTag.model_validate(tag, from_attributes=True) for tag in label_answers.tags_for(db, food.id)
        ],
        existing=[ExistingIngredient(id=i, name=n) for i, n in existing],
    )


@router.get("/{key}/foods/{food_id}", responses={404: {"description": "No such data source or food"}})
def get_food(key: str, food_id: int, db: DbSession) -> FoodPreview:
    source = _get(db, key)
    food = db.scalar(
        select(models.SourceFood).where(models.SourceFood.id == food_id, models.SourceFood.source_id == source.id)
    )
    if food is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No such food")
    return food_preview(db, source, food)
