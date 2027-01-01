"""Database tables. Every model is imported here so migrations see it."""

from datetime import UTC, date, datetime
from decimal import Decimal

from sqlalchemy import (
    JSON,
    CheckConstraint,
    Column,
    Float,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Numeric,
    String,
    Table,
    Text,
    UniqueConstraint,
    false,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .db import Base

NAME_LENGTH = 100
SOURCE_URL_LENGTH = 2000  # a recipe's source link
INSTRUCTIONS_LENGTH = 20000  # a recipe's instructions (the column is unbounded text)
ORIGINAL_TEXT_LENGTH = 500  # a recipe line as typed or imported
CONVERSION_SOURCE_LENGTH = 4  # a conversion's source: "ai" or "user"
# A goal's generated name: an attribute's name, ", daily average" and " (NNN)",
# as names typed for other goals can move its number past the goals'.
GOAL_NAME_LENGTH = 130
UNIT_LENGTH = 20
# A preference's key ("unit.mass") and value (a unit, later also a data
# source key such as the last one used).
PREFERENCE_KEY_LENGTH = 50
PREFERENCE_VALUE_LENGTH = 100
SOURCE_KEY_LENGTH = 50  # a data source's key ("livsmedelsverket")
SOURCE_VERSION_LENGTH = 50
SOURCE_KIND_LENGTH = 5  # "file" or "store"
COLOUR_LENGTH = 7  # "#rrggbb"
# A source's column and food keys are the file's own codes; their names are
# the file's, longer than an ingredient's (D4 shortens when it copies).
SOURCE_ITEM_KEY_LENGTH = 100
SOURCE_ITEM_NAME_LENGTH = 200
MEAL_NAME_LENGTH = 40
DERIVE_LENGTH = 3  # "all" or "any"
APPLIES_TO_LENGTH = 13  # "daily_average"
STATUS_LENGTH = 12  # "optimal", "time_ran_out", "stopped"
FILTER_MODE_LENGTH = 5  # "only" or "never"
STORE_ID_LENGTH = 50  # a product's id at its store
AVAILABILITY_LENGTH = 15  # "available", "available_later" or "sold_out"
NUTRITION_BASIS_LENGTH = 2  # "g" or "ml"
MATCH_STATUS_LENGTH = 9  # "suggested", "accepted" or "rejected"
# Numbers typed on forms (ingredient values, value bases, ...), stored
# exactly as typed. 15 digits stay exact even in SQLite, which holds them as
# floating point.
VALUE_DIGITS = 15
VALUE_DECIMALS = 6
EXACT_NUMBER = Numeric(VALUE_DIGITS, VALUE_DECIMALS)
# What one ingredient adds to a meal: an amount times a value, so it can have
# more digits than either, also where the meal's total fits (a negative value
# can cancel it).
CONTRIBUTION = Numeric(30, VALUE_DECIMALS)
ORIGIN_LENGTH = 7  # "generic" or "missing"
LABEL_KIND_LENGTH = 6  # "yes_no", "choice" or "score"
OPTION_NAME_LENGTH = 200  # a label's option, or a score's level text
JEV_MODEL_LENGTH = 100


def now() -> datetime:
    """The time stored: UTC, without a zone, as columns hold it everywhere."""
    return datetime.now(UTC).replace(tzinfo=None)


class Attribute(Base):
    """A tracked quantity (C5). `unit` is GUI-only; `decimals` is the library's precision."""

    __tablename__ = "attributes"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(NAME_LENGTH), unique=True)
    unit: Mapped[str] = mapped_column(String(UNIT_LENGTH))
    decimals: Mapped[int]


class DataSource(Base):
    """Where columns that can feed attributes come from (S1, S2). `kind` "file"
    is a read-only reference copy of an ingredient data file, loaded at startup
    from `server/data_sources/`; the file's `version` decides whether a load
    replaces the copy. "store" is a food store (`store_source`): it has columns
    but no file, so no foods, an empty `version`, and `imported_at` only says
    when the row was made. `colour` is "#rrggbb", the only thing the user edits.
    `attribution` is the text the source asks to be shown."""

    __tablename__ = "data_sources"

    id: Mapped[int] = mapped_column(primary_key=True)
    key: Mapped[str] = mapped_column(String(SOURCE_KEY_LENGTH), unique=True)
    kind: Mapped[str] = mapped_column(String(SOURCE_KIND_LENGTH), default="file", server_default="file")
    name: Mapped[str] = mapped_column(String(NAME_LENGTH))
    colour: Mapped[str] = mapped_column(String(COLOUR_LENGTH))
    version: Mapped[str] = mapped_column(String(SOURCE_VERSION_LENGTH))
    attribution: Mapped[str | None] = mapped_column(Text)
    imported_at: Mapped[datetime]


class TagGroup(Base):
    """A set of equivalent tags (decision 13 of the data source spec); it has
    no name and no rule of its own. Its members are the tags whose `group_id`
    is its id."""

    __tablename__ = "tag_groups"

    id: Mapped[int] = mapped_column(primary_key=True)


class Tag(Base):
    """A yes/no label (C6). `derive` is the library's rule for recipes, "all" or
    "any". `source_id` set means a source tag, made from a food group of that
    data source (decision 12): its rule can change, its name can't, and it
    can't be deleted."""

    __tablename__ = "tags"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(NAME_LENGTH), unique=True)
    derive: Mapped[str] = mapped_column(String(DERIVE_LENGTH))
    source_id: Mapped[int | None] = mapped_column(ForeignKey("data_sources.id"))
    source: Mapped[DataSource | None] = relationship()
    # The group of equivalent tags this tag is in, at most one (decision 13);
    # all its tags share one rule (decision 14), kept equal by
    # `server/tag_groups.py`. A group of one tag does not exist.
    group_id: Mapped[int | None] = mapped_column(ForeignKey("tag_groups.id", ondelete="SET NULL"), index=True)


ingredient_tags = Table(
    "ingredient_tags",
    Base.metadata,
    Column("ingredient_id", ForeignKey("ingredients.id", ondelete="CASCADE"), primary_key=True),
    Column("tag_id", ForeignKey("tags.id", ondelete="CASCADE"), primary_key=True),
)


class Ingredient(Base):
    """Something recipes are made of (C4). `basis` is GUI-only: values are
    typed per `basis` units ("per 100 g"); the library's value is value / basis.
    `source_food_id` set means the ingredient was made from that food of a
    data source and is still linked to it (decision 1); Unlink clears it."""

    __tablename__ = "ingredients"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(NAME_LENGTH), unique=True)
    unit: Mapped[str] = mapped_column(String(UNIT_LENGTH))
    basis: Mapped[Decimal] = mapped_column(EXACT_NUMBER)
    # Source foods are never deleted, so no cascade: deleting a linked food is refused.
    source_food_id: Mapped[int | None] = mapped_column(ForeignKey("source_foods.id"), index=True)
    source_food: Mapped["SourceFood | None"] = relationship()
    # The values typed in or copied. An attribute without a row, or with a
    # blank one (`value` NULL), is missing: unknown, not 0.
    values: Mapped[list["IngredientValue"]] = relationship(
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="IngredientValue.attribute_id",
    )
    tags: Mapped[list[Tag]] = relationship(secondary=ingredient_tags, order_by=Tag.id)
    # What one of another unit makes of this ingredient's own unit ("1 dl =
    # 40 g"), in the order they were added.
    conversions: Mapped[list["IngredientConversion"]] = relationship(
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="IngredientConversion.id",
    )
    # The store products suggested, accepted or rejected for it.
    product_matches: Mapped[list["ProductMatch"]] = relationship(
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="ProductMatch.id",
    )
    # The one whose product's values count, if any (`values_in_use`). For
    # reading only: it is chosen by the match's own `is_default`, which only an
    # accepted match can have.
    default_match: Mapped["ProductMatch | None"] = relationship(
        primaryjoin="and_(Ingredient.id == ProductMatch.ingredient_id, ProductMatch.is_default)",
        viewonly=True,
    )
    # When products were last searched for; NULL: never.
    products_searched_at: Mapped[datetime | None]
    # The user's mark for what is never bought, such as tap water.
    no_product_needed: Mapped[bool] = mapped_column(default=False, server_default=false())


class IngredientConversion(Base):
    """"1 `unit` = `factor` of the ingredient's own unit": a catalogue unit
    (any category but energy) or free text such as "pinch". One per unit and
    ingredient (the API also treats two spellings of a unit as one). `source`
    is "ai" for a suggestion the user has not checked, else "user"."""

    __tablename__ = "ingredient_conversions"
    __table_args__ = (UniqueConstraint("ingredient_id", "unit"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    ingredient_id: Mapped[int] = mapped_column(ForeignKey("ingredients.id", ondelete="CASCADE"))
    unit: Mapped[str] = mapped_column(String(UNIT_LENGTH))
    factor: Mapped[Decimal] = mapped_column(EXACT_NUMBER)
    source: Mapped[str] = mapped_column(String(CONVERSION_SOURCE_LENGTH))


class IngredientValue(Base):
    """An ingredient's value for one attribute, per the ingredient's basis.
    `value` NULL means blank: the ingredient has no value, but the source's
    number was answered (`source_value` is then set). 0 is a value."""

    __tablename__ = "ingredient_values"

    ingredient_id: Mapped[int] = mapped_column(
        ForeignKey("ingredients.id", ondelete="CASCADE"), primary_key=True
    )
    attribute_id: Mapped[int] = mapped_column(
        ForeignKey("attributes.id", ondelete="CASCADE"), primary_key=True
    )
    value: Mapped[Decimal | None] = mapped_column(EXACT_NUMBER)
    # The source's value when last copied or answered, converted to the
    # attribute's unit (decision 1); NULL for an unlinked ingredient or a
    # value the source never gave.
    source_value: Mapped[Decimal | None] = mapped_column(EXACT_NUMBER)
    attribute: Mapped[Attribute] = relationship()


recipe_extra_tags = Table(
    "recipe_extra_tags",
    Base.metadata,
    Column("recipe_id", ForeignKey("recipes.id", ondelete="CASCADE"), primary_key=True),
    Column("tag_id", ForeignKey("tags.id", ondelete="CASCADE"), primary_key=True),
)


class Recipe(Base):
    """A dish (C2): amounts for the whole recipe, which serves `servings`
    portions, in sections (headings, one of them unnamed in a simple recipe),
    with `instructions` and a `source_url` (both empty when not given). The
    planner eats it at a multiple of one portion (the amounts divided by
    `servings`): from `min_multiplier` to `max_multiplier`, above which
    `serving_cap_weight` penalizes, up to `hard_max_multiplier` (NULL: 3 times
    `max_multiplier`, the library's default). `step` NULL means any amount,
    otherwise whole steps."""

    __tablename__ = "recipes"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(NAME_LENGTH), unique=True)
    servings: Mapped[int]
    instructions: Mapped[str] = mapped_column(Text)
    source_url: Mapped[str] = mapped_column(String(SOURCE_URL_LENGTH))
    min_multiplier: Mapped[Decimal] = mapped_column(EXACT_NUMBER)
    max_multiplier: Mapped[Decimal] = mapped_column(EXACT_NUMBER)
    step: Mapped[Decimal | None] = mapped_column(EXACT_NUMBER)
    hard_max_multiplier: Mapped[Decimal | None] = mapped_column(EXACT_NUMBER)
    serving_cap_weight: Mapped[Decimal] = mapped_column(EXACT_NUMBER)
    sections: Mapped[list["RecipeSection"]] = relationship(
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="RecipeSection.position",
    )
    # Tags added by hand; the others come from the ingredients.
    extra_tags: Mapped[list[Tag]] = relationship(secondary=recipe_extra_tags, order_by=Tag.id)

    @property
    def lines(self) -> list["RecipeItem"]:
        """Every line of the recipe in display order: sections in order, each
        one's lines in order. The one way to read all of a recipe's lines."""
        return [item for section in self.sections for item in section.items]


class RecipeSection(Base):
    """A part of a recipe under a heading; `name` is empty for an unnamed one."""

    __tablename__ = "recipe_sections"

    id: Mapped[int] = mapped_column(primary_key=True)
    recipe_id: Mapped[int] = mapped_column(ForeignKey("recipes.id", ondelete="CASCADE"))
    # The order the sections are shown in, from 0.
    position: Mapped[int]
    name: Mapped[str] = mapped_column(String(NAME_LENGTH))
    items: Mapped[list["RecipeItem"]] = relationship(
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="RecipeItem.position",
    )


class RecipeItem(Base):
    """A line of a recipe: an amount of an ingredient in the recipe, for the
    whole recipe, in `unit`. The same ingredient may be on several lines. `original_text` is the line as it was imported, empty for
    a typed one. An ingredient can't be deleted while a recipe uses it."""

    __tablename__ = "recipe_items"

    id: Mapped[int] = mapped_column(primary_key=True)
    section_id: Mapped[int] = mapped_column(ForeignKey("recipe_sections.id", ondelete="CASCADE"))
    # The order of the lines in the section, from 0.
    position: Mapped[int]
    ingredient_id: Mapped[int] = mapped_column(ForeignKey("ingredients.id", ondelete="RESTRICT"))
    amount: Mapped[Decimal] = mapped_column(EXACT_NUMBER)
    # Empty is the ingredient's own unit; otherwise any unit that converts to
    # it (see `line_units`).
    unit: Mapped[str] = mapped_column(String(UNIT_LENGTH))
    original_text: Mapped[str] = mapped_column(String(ORIGINAL_TEXT_LENGTH))
    ingredient: Mapped[Ingredient] = relationship()


class Plan(Base):
    """The plan setup (A1, A2), one row. Its days are numbered from 0, from
    `start_date`; every cell of the days × meals grid is planned unless
    skipped, and every day serves all its planned meals unless it has a
    minimum. `solve_time_limit` is in whole seconds."""

    __tablename__ = "plan"

    id: Mapped[int] = mapped_column(primary_key=True)
    start_date: Mapped[date]
    days: Mapped[int]
    solve_time_limit: Mapped[int]
    meals: Mapped[list["PlanMeal"]] = relationship(
        cascade="all, delete-orphan", passive_deletes=True, order_by="PlanMeal.position"
    )
    # Only the days with a minimum; the others are "at least: all".
    minimums: Mapped[list["PlanDayMinimum"]] = relationship(
        cascade="all, delete-orphan", passive_deletes=True, order_by="PlanDayMinimum.day"
    )
    goals: Mapped[list["Goal"]] = relationship(
        cascade="all, delete-orphan", passive_deletes=True, order_by="Goal.position"
    )
    # Only the tags set to Only or Never; the others are Any.
    tag_filters: Mapped[list["PlanTagFilter"]] = relationship(
        cascade="all, delete-orphan", passive_deletes=True, order_by="PlanTagFilter.tag_id"
    )


class PlanMeal(Base):
    """A meal of each day ("Breakfast"). Its skipped cells refer to it by id,
    so they stay with it when it is renamed or moved, and go with it when it
    is removed. Names are unique within the plan; the API checks that, as a
    unique constraint would trip over two meals swapping names."""

    __tablename__ = "plan_meals"

    id: Mapped[int] = mapped_column(primary_key=True)
    plan_id: Mapped[int] = mapped_column(ForeignKey("plan.id", ondelete="CASCADE"))
    # The order of the meals in a day, from 0.
    position: Mapped[int]
    name: Mapped[str] = mapped_column(String(MEAL_NAME_LENGTH))
    skips: Mapped[list["PlanSkip"]] = relationship(
        cascade="all, delete-orphan", passive_deletes=True, order_by="PlanSkip.day"
    )


class PlanSkip(Base):
    """A skipped cell: no meal is planned for this meal on this day."""

    __tablename__ = "plan_skips"

    meal_id: Mapped[int] = mapped_column(
        ForeignKey("plan_meals.id", ondelete="CASCADE"), primary_key=True
    )
    day: Mapped[int] = mapped_column(primary_key=True)


class PlanDayMinimum(Base):
    """The fewest meals a day may serve, from 0 to its planned meals."""

    __tablename__ = "plan_day_minimums"

    plan_id: Mapped[int] = mapped_column(ForeignKey("plan.id", ondelete="CASCADE"), primary_key=True)
    day: Mapped[int] = mapped_column(primary_key=True)
    at_least: Mapped[int]


class Goal(Base):
    """A bound on an attribute that the plan aims for (the library's
    constraint). `name` is the name the user typed (the API's
    `custom_name`), NULL for the generated one. `min` and `max` are NULL for
    no bound. `applies_to` is "day", "plan_total" or "daily_average".
    `importance` (1-5) is kept for a Must goal too, so switching back
    restores it. `zero_reference` is the zero-bound field, NULL when not
    needed. `importance_below`/`importance_above` are set only for a Prefer
    goal with both bounds, NULL for the goal's importance. `day_guard_rail`
    is only turned off for a daily average, and `guard_rail_importance` is
    set only while it is on, NULL to follow the goal's
    (`translate.constraint`)."""

    __tablename__ = "goals"

    id: Mapped[int] = mapped_column(primary_key=True)
    plan_id: Mapped[int] = mapped_column(ForeignKey("plan.id", ondelete="CASCADE"))
    attribute_id: Mapped[int] = mapped_column(ForeignKey("attributes.id", ondelete="CASCADE"))
    # The goals' order, from 0.
    position: Mapped[int]
    name: Mapped[str | None] = mapped_column(String(GOAL_NAME_LENGTH))
    min: Mapped[Decimal | None] = mapped_column(EXACT_NUMBER)
    max: Mapped[Decimal | None] = mapped_column(EXACT_NUMBER)
    applies_to: Mapped[str] = mapped_column(String(APPLIES_TO_LENGTH))
    must: Mapped[bool]
    importance: Mapped[int] = mapped_column(default=3)
    zero_reference: Mapped[Decimal | None] = mapped_column(EXACT_NUMBER)
    importance_below: Mapped[int | None]
    importance_above: Mapped[int | None]
    day_guard_rail: Mapped[bool] = mapped_column(default=True)
    guard_rail_importance: Mapped[int | None]
    attribute: Mapped[Attribute] = relationship()


class PlanTagFilter(Base):
    """A recipe filter on a tag: `mode` "only" keeps just the recipes with
    the tag, "never" the recipes without it."""

    __tablename__ = "plan_tag_filters"

    plan_id: Mapped[int] = mapped_column(ForeignKey("plan.id", ondelete="CASCADE"), primary_key=True)
    tag_id: Mapped[int] = mapped_column(ForeignKey("tags.id", ondelete="CASCADE"), primary_key=True)
    mode: Mapped[str] = mapped_column(String(FILTER_MODE_LENGTH))
    tag: Mapped[Tag] = relationship()


class PlanResult(Base):
    """A plan the planner made (R1): the unsaved one, or a saved one. A
    frozen copy of what was planned, so nothing in it refers to the catalog
    and later edits or deletes there never change it. At most one is
    unsaved. Times are UTC. `chosen_at` is set on save and by Use for today;
    the saved plan with the latest one that covers a date is that date's."""

    __tablename__ = "plan_results"
    __table_args__ = (
        Index(
            "plan_results_one_unsaved",
            "saved",
            unique=True,
            sqlite_where=text("NOT saved"),
            postgresql_where=text("NOT saved"),
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    saved: Mapped[bool]
    created_at: Mapped[datetime]
    saved_at: Mapped[datetime | None]
    chosen_at: Mapped[datetime | None]
    start_date: Mapped[date]
    days: Mapped[int]
    status: Mapped[str] = mapped_column(String(STATUS_LENGTH))
    attributes: Mapped[list["PlanResultAttribute"]] = relationship(
        cascade="all, delete-orphan", passive_deletes=True, order_by="PlanResultAttribute.position"
    )
    meals: Mapped[list["PlanResultMeal"]] = relationship(
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="[PlanResultMeal.day, PlanResultMeal.position]",
    )
    # Every meal's, day's and the whole plan's totals.
    totals: Mapped[list["PlanResultTotal"]] = relationship(
        cascade="all, delete-orphan", passive_deletes=True, order_by="PlanResultTotal.id"
    )
    goals: Mapped[list["PlanResultGoal"]] = relationship(
        cascade="all, delete-orphan", passive_deletes=True, order_by="PlanResultGoal.position"
    )


class PlanResultAttribute(Base):
    """An attribute as it was when the plan was made."""

    __tablename__ = "plan_result_attributes"

    id: Mapped[int] = mapped_column(primary_key=True)
    plan_result_id: Mapped[int] = mapped_column(ForeignKey("plan_results.id", ondelete="CASCADE"))
    # The attributes' order, from 0.
    position: Mapped[int]
    name: Mapped[str] = mapped_column(String(NAME_LENGTH))
    unit: Mapped[str] = mapped_column(String(UNIT_LENGTH))
    decimals: Mapped[int]
    # Whether a store's price filled it. False in plans from before products.
    is_price: Mapped[bool] = mapped_column(default=False, server_default=false())


class PlanResultMeal(Base):
    """One cell of the plan's days × meals grid. Not planned (no recipe or
    portion) when skipped in the schedule or left out by the planner."""

    __tablename__ = "plan_result_meals"

    id: Mapped[int] = mapped_column(primary_key=True)
    plan_result_id: Mapped[int] = mapped_column(ForeignKey("plan_results.id", ondelete="CASCADE"))
    # Days from 0; the meal's place in the day from 0.
    day: Mapped[int]
    position: Mapped[int]
    name: Mapped[str] = mapped_column(String(MEAL_NAME_LENGTH))
    planned: Mapped[bool]
    recipe: Mapped[str | None] = mapped_column(String(NAME_LENGTH))
    portion: Mapped[Decimal | None] = mapped_column(EXACT_NUMBER)
    items: Mapped[list["PlanResultMealItem"]] = relationship(
        cascade="all, delete-orphan", passive_deletes=True, order_by="PlanResultMealItem.position"
    )


class PlanResultMealItem(Base):
    """An ingredient of a planned meal, scaled to its portion, in the
    ingredient's unit. `product` is the name of its default product then, NULL
    without one; plans from before products have neither products nor marks."""

    __tablename__ = "plan_result_meal_items"

    meal_id: Mapped[int] = mapped_column(
        ForeignKey("plan_result_meals.id", ondelete="CASCADE"), primary_key=True
    )
    # The recipe's order, from 0.
    position: Mapped[int] = mapped_column(primary_key=True)
    ingredient: Mapped[str] = mapped_column(String(NAME_LENGTH))
    unit: Mapped[str] = mapped_column(String(UNIT_LENGTH))
    amount: Mapped[Decimal] = mapped_column(EXACT_NUMBER)
    product: Mapped[str | None] = mapped_column(Text)
    marks: Mapped[list["PlanResultMark"]] = relationship(
        cascade="all, delete-orphan", passive_deletes=True, order_by="PlanResultMark.attribute_id"
    )


class PlanResultMark(Base):
    """An item's value that did not come from a product: "generic" (the
    ingredient's own), with what it added to the meal, or "missing", with
    NULL. A value from a product has no row."""

    __tablename__ = "plan_result_marks"
    __table_args__ = (
        ForeignKeyConstraint(
            ["meal_id", "position"],
            ["plan_result_meal_items.meal_id", "plan_result_meal_items.position"],
            ondelete="CASCADE",
        ),
    )

    meal_id: Mapped[int] = mapped_column(primary_key=True)
    # The item's.
    position: Mapped[int] = mapped_column(primary_key=True)
    # Indexed, as deleting a plan deletes by it.
    attribute_id: Mapped[int] = mapped_column(
        ForeignKey("plan_result_attributes.id", ondelete="CASCADE"), primary_key=True, index=True
    )
    origin: Mapped[str] = mapped_column(String(ORIGIN_LENGTH))
    contribution: Mapped[Decimal | None] = mapped_column(CONTRIBUTION)
    attribute: Mapped[PlanResultAttribute] = relationship()


class PlanResultTotal(Base):
    """An attribute's total, as the library returned it, rounded to the
    attribute's decimals: a meal's (with `meal`), a day's (with `day`) or
    the whole plan's (neither)."""

    __tablename__ = "plan_result_totals"

    id: Mapped[int] = mapped_column(primary_key=True)
    plan_result_id: Mapped[int] = mapped_column(ForeignKey("plan_results.id", ondelete="CASCADE"))
    attribute_id: Mapped[int] = mapped_column(ForeignKey("plan_result_attributes.id", ondelete="CASCADE"))
    meal_id: Mapped[int | None] = mapped_column(ForeignKey("plan_result_meals.id", ondelete="CASCADE"))
    day: Mapped[int | None]
    value: Mapped[Decimal] = mapped_column(EXACT_NUMBER)
    attribute: Mapped[PlanResultAttribute] = relationship()
    meal: Mapped[PlanResultMeal | None] = relationship()


class PlanResultGoal(Base):
    """A goal as it was when the plan was made, on the result's copy of its
    attribute. `name` is the one the plan's constraint had."""

    __tablename__ = "plan_result_goals"

    id: Mapped[int] = mapped_column(primary_key=True)
    plan_result_id: Mapped[int] = mapped_column(ForeignKey("plan_results.id", ondelete="CASCADE"))
    attribute_id: Mapped[int] = mapped_column(ForeignKey("plan_result_attributes.id", ondelete="CASCADE"))
    # The goals' order, from 0.
    position: Mapped[int]
    name: Mapped[str] = mapped_column(String(GOAL_NAME_LENGTH))
    applies_to: Mapped[str] = mapped_column(String(APPLIES_TO_LENGTH))
    must: Mapped[bool]
    min: Mapped[Decimal | None] = mapped_column(EXACT_NUMBER)
    max: Mapped[Decimal | None] = mapped_column(EXACT_NUMBER)
    attribute: Mapped[PlanResultAttribute] = relationship()
    misses: Mapped[list["PlanResultMiss"]] = relationship(
        cascade="all, delete-orphan", passive_deletes=True, order_by="PlanResultMiss.id"
    )


class PlanResultMiss(Base):
    """Where the plan missed a goal's bound: on a day (`day` from 0) or over
    the whole plan (NULL). `side` is "below" or "above". The numbers are
    rounded to the attribute's decimals, `percent` to 1 decimal; a daily
    average's are per day."""

    __tablename__ = "plan_result_misses"

    id: Mapped[int] = mapped_column(primary_key=True)
    goal_id: Mapped[int] = mapped_column(ForeignKey("plan_result_goals.id", ondelete="CASCADE"))
    day: Mapped[int | None]
    side: Mapped[str] = mapped_column(String(5))
    bound: Mapped[Decimal] = mapped_column(EXACT_NUMBER)
    actual: Mapped[Decimal] = mapped_column(EXACT_NUMBER)
    amount: Mapped[Decimal] = mapped_column(EXACT_NUMBER)
    percent: Mapped[Decimal] = mapped_column(EXACT_NUMBER)


class SourceColumn(Base):
    """A column of a data source (a nutrient), by the file's own key. One the
    file no longer has is `withdrawn`, never deleted."""

    __tablename__ = "source_columns"
    __table_args__ = (
        UniqueConstraint("source_id", "key", name="uq_source_columns_source_id_key"),
        # NULLs (unmapped columns) never clash, on SQLite and Postgres alike.
        UniqueConstraint("source_id", "attribute_id", name="uq_source_columns_source_id_attribute_id"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    source_id: Mapped[int] = mapped_column(ForeignKey("data_sources.id", ondelete="CASCADE"))
    key: Mapped[str] = mapped_column(String(SOURCE_ITEM_KEY_LENGTH))
    name: Mapped[str] = mapped_column(String(SOURCE_ITEM_NAME_LENGTH))
    unit: Mapped[str] = mapped_column(String(UNIT_LENGTH))
    withdrawn: Mapped[bool] = mapped_column(default=False, server_default=false())
    # set: the attribute this column feeds (data source spec, decision 5)
    attribute_id: Mapped[int | None] = mapped_column(ForeignKey("attributes.id", ondelete="SET NULL"))


class SourceFood(Base):
    """A food of a data source, by the file's own key. One the file no longer
    has is `withdrawn`, never deleted, and keeps its values and tags."""

    __tablename__ = "source_foods"
    __table_args__ = (UniqueConstraint("source_id", "key", name="uq_source_foods_source_id_key"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    source_id: Mapped[int] = mapped_column(ForeignKey("data_sources.id", ondelete="CASCADE"))
    key: Mapped[str] = mapped_column(String(SOURCE_ITEM_KEY_LENGTH))
    name: Mapped[str] = mapped_column(String(SOURCE_ITEM_NAME_LENGTH))
    withdrawn: Mapped[bool] = mapped_column(default=False, server_default=false())
    source: Mapped[DataSource] = relationship()


class SourceFoodValue(Base):
    """A food's value for one column, per 100 g or as the file gives it. A
    column the food has no value for has no row: missing is not 0."""

    __tablename__ = "source_food_values"

    food_id: Mapped[int] = mapped_column(
        ForeignKey("source_foods.id", ondelete="CASCADE"), primary_key=True
    )
    column_id: Mapped[int] = mapped_column(
        ForeignKey("source_columns.id", ondelete="CASCADE"), primary_key=True
    )
    value: Mapped[Decimal] = mapped_column(EXACT_NUMBER)


source_food_tags = Table(
    "source_food_tags",
    Base.metadata,
    Column("food_id", ForeignKey("source_foods.id", ondelete="CASCADE"), primary_key=True),
    Column("tag_id", ForeignKey("tags.id", ondelete="CASCADE"), primary_key=True),
)


class Product(Base):
    """A product of a store, by the store's own id. Never deleted: one the
    store no longer has gets `removed_at` and keeps its last known values. The
    texts are the store's, and untrusted. `pack_amount` and `pack_unit` are
    NULL when the pack's size could not be read from `pack_text`. `price` is of
    one pack, `unit_price` of one `unit_price_unit`, both in kr."""

    __tablename__ = "products"
    __table_args__ = (UniqueConstraint("store", "store_id", name="uq_products_store_store_id"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    store: Mapped[str] = mapped_column(String(SOURCE_KEY_LENGTH))  # its data source's key
    store_id: Mapped[str] = mapped_column(String(STORE_ID_LENGTH))
    name: Mapped[str] = mapped_column(Text)
    brand: Mapped[str] = mapped_column(Text, default="")
    pack_text: Mapped[str] = mapped_column(Text, default="")
    pack_amount: Mapped[Decimal | None] = mapped_column(EXACT_NUMBER)
    pack_unit: Mapped[str | None] = mapped_column(String(UNIT_LENGTH))
    price: Mapped[Decimal] = mapped_column(EXACT_NUMBER)
    unit_price: Mapped[Decimal | None] = mapped_column(EXACT_NUMBER)
    unit_price_unit: Mapped[str | None] = mapped_column(String(UNIT_LENGTH))
    availability: Mapped[str] = mapped_column(String(AVAILABILITY_LENGTH))
    url: Mapped[str] = mapped_column(String(SOURCE_URL_LENGTH))
    # Only the product's own page has these; empty until it has been read.
    category: Mapped[str] = mapped_column(Text, default="")
    ingredients_text: Mapped[str] = mapped_column(Text, default="")
    # The nutrition is per 100 of this; NULL when the page gives none.
    nutrition_basis: Mapped[str | None] = mapped_column(String(NUTRITION_BASIS_LENGTH))
    # When its page was last read; NULL: never.
    fetched_at: Mapped[datetime | None]
    removed_at: Mapped[datetime | None]
    values: Mapped[list["ProductValue"]] = relationship(
        cascade="all, delete-orphan", passive_deletes=True, order_by="ProductValue.column_id"
    )


class ProductValue(Base):
    """A product's value for one column of its store's data source, per 100 of
    the product's `nutrition_basis`, in the column's unit. A nutrient the page
    does not list has no row: missing is not 0. The price is not here but on
    the product."""

    __tablename__ = "product_values"

    product_id: Mapped[int] = mapped_column(ForeignKey("products.id", ondelete="CASCADE"), primary_key=True)
    column_id: Mapped[int] = mapped_column(ForeignKey("source_columns.id", ondelete="CASCADE"), primary_key=True)
    value: Mapped[Decimal] = mapped_column(EXACT_NUMBER)
    column: Mapped[SourceColumn] = relationship()


class ProductMatch(Base):
    """A product for an ingredient: "suggested", "accepted" or "rejected" (kept,
    so that it is not suggested again). At most one accepted match of an
    ingredient is the default, whose values count. The match's own conversion,
    "1 `conversion_unit` = `conversion_factor` of the ingredient's own unit",
    is for this product's values only; both are NULL without one, and a
    rejected match has none."""

    __tablename__ = "product_matches"
    __table_args__ = (
        UniqueConstraint("ingredient_id", "product_id", name="uq_product_matches_ingredient_id_product_id"),
        Index(
            "product_matches_one_default",
            "ingredient_id",
            unique=True,
            sqlite_where=text("is_default"),
            postgresql_where=text("is_default"),
        ),
        CheckConstraint("NOT is_default OR status = 'accepted'", name="ck_product_matches_default_is_accepted"),
        CheckConstraint(
            "(conversion_unit IS NULL) = (conversion_factor IS NULL)", name="ck_product_matches_whole_conversion"
        ),
        CheckConstraint(
            "status <> 'rejected' OR conversion_unit IS NULL", name="ck_product_matches_rejected_no_conversion"
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    ingredient_id: Mapped[int] = mapped_column(ForeignKey("ingredients.id", ondelete="CASCADE"))
    # Products are never deleted, so no cascade: deleting a matched one is refused.
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"), index=True)
    status: Mapped[str] = mapped_column(String(MATCH_STATUS_LENGTH))
    # The place among an ingredient's suggestions, the best first; NULL for a
    # product found by hand.
    rank: Mapped[int | None]
    is_default: Mapped[bool] = mapped_column(default=False, server_default=false())
    conversion_unit: Mapped[str | None] = mapped_column(String(UNIT_LENGTH))
    conversion_factor: Mapped[Decimal | None] = mapped_column(EXACT_NUMBER)
    product: Mapped[Product] = relationship()


class Preference(Base):
    """One row per preference that was ever set; unset ones have defaults."""

    __tablename__ = "preferences"

    key: Mapped[str] = mapped_column(String(PREFERENCE_KEY_LENGTH), primary_key=True)
    value: Mapped[str] = mapped_column(String(PREFERENCE_VALUE_LENGTH))


class AICallCount(Base):
    """Model calls made on one UTC day, for the daily limit (slice R4)."""

    __tablename__ = "ai_calls"

    day: Mapped[date] = mapped_column(primary_key=True)
    calls: Mapped[int]


class JevCallCount(Base):
    """Requests to Jev made on one UTC day, for their own daily limit."""

    __tablename__ = "jev_calls"

    day: Mapped[date] = mapped_column(primary_key=True)
    calls: Mapped[int]


class Label(Base):
    """A question Jev answers for every food of a data source (food labels
    spec). `kind` is "yes_no", "choice" or "score". With `add_tag` a food gets
    an option's tag at `tag_cutoff` percent or more. `wording` goes up when the
    question or an option changes, which makes the answers given before outdated."""

    __tablename__ = "labels"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(NAME_LENGTH), unique=True)
    kind: Mapped[str] = mapped_column(String(LABEL_KIND_LENGTH))
    question: Mapped[str] = mapped_column(Text)
    add_tag: Mapped[bool] = mapped_column(default=False)
    tag_cutoff: Mapped[int] = mapped_column(default=80)
    wording: Mapped[int] = mapped_column(default=1)
    options: Mapped[list["LabelOption"]] = relationship(
        cascade="all, delete-orphan", passive_deletes=True, order_by="LabelOption.position"
    )


class LabelOption(Base):
    """A possible answer to a label's question: for yes/no always "No" at
    position 0 and "Yes" at 1; for a score its levels, from the lowest."""

    __tablename__ = "label_options"
    # The ids are keys in `LabelAnswer.probabilities`, so one is never reused.
    __table_args__ = {"sqlite_autoincrement": True}

    id: Mapped[int] = mapped_column(primary_key=True)
    label_id: Mapped[int] = mapped_column(ForeignKey("labels.id", ondelete="CASCADE"))
    position: Mapped[int]
    name: Mapped[str] = mapped_column(String(OPTION_NAME_LENGTH))
    description: Mapped[str | None] = mapped_column(Text)
    tag_id: Mapped[int | None] = mapped_column(ForeignKey("tags.id", ondelete="SET NULL"))
    tag: Mapped[Tag | None] = relationship()


class LabelAnswer(Base):
    """What Jev said about one food for one label. `wording` is the label's at
    the time and `asked` what Jev was told about the food, as
    `label_answers.asked_text` writes it: the answer is outdated when either
    differs from now. `probabilities` is by option id, as text."""

    __tablename__ = "label_answers"

    label_id: Mapped[int] = mapped_column(ForeignKey("labels.id", ondelete="CASCADE"), primary_key=True)
    food_id: Mapped[int] = mapped_column(ForeignKey("source_foods.id", ondelete="CASCADE"), primary_key=True)
    wording: Mapped[int]
    asked: Mapped[str] = mapped_column(Text)
    probabilities: Mapped[dict[str, float]] = mapped_column(JSON)
    score: Mapped[float | None] = mapped_column(Float)  # score only
    confidence: Mapped[float | None] = mapped_column(Float)  # choice and score only
    model: Mapped[str] = mapped_column(String(JEV_MODEL_LENGTH))
    answered_at: Mapped[datetime]


class LabelCorrection(Base):
    """The user's own answer for one food, which wins over Jev's."""

    __tablename__ = "label_corrections"

    label_id: Mapped[int] = mapped_column(ForeignKey("labels.id", ondelete="CASCADE"), primary_key=True)
    food_id: Mapped[int] = mapped_column(ForeignKey("source_foods.id", ondelete="CASCADE"), primary_key=True)
    option_id: Mapped[int] = mapped_column(ForeignKey("label_options.id", ondelete="CASCADE"))
    corrected_at: Mapped[datetime]


__all__ = [
    "AICallCount",
    "Attribute",
    "Base",
    "DataSource",
    "Goal",
    "Ingredient",
    "IngredientConversion",
    "IngredientValue",
    "JevCallCount",
    "Label",
    "LabelAnswer",
    "LabelCorrection",
    "LabelOption",
    "Plan",
    "PlanDayMinimum",
    "PlanMeal",
    "PlanResult",
    "PlanResultAttribute",
    "PlanResultGoal",
    "PlanResultMark",
    "PlanResultMeal",
    "PlanResultMealItem",
    "PlanResultMiss",
    "PlanResultTotal",
    "PlanSkip",
    "PlanTagFilter",
    "Preference",
    "Product",
    "ProductMatch",
    "ProductValue",
    "Recipe",
    "RecipeItem",
    "RecipeSection",
    "SourceColumn",
    "SourceFood",
    "SourceFoodValue",
    "Tag",
    "ingredient_tags",
    "recipe_extra_tags",
    "source_food_tags",
]
