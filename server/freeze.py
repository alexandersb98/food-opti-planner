"""A library plan to result rows: the frozen copy a saved plan keeps.

Pure, with no database or HTTP, like `translate`. The rows copy names,
units and amounts rather than refer to the catalog, so later edits or
deletes there never change a plan.
"""

from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from decimal import ROUND_HALF_UP, Decimal
from fractions import Fraction

from meal_planner import Plan, PlanRequest, SolveStatus
from meal_planner.bounds import guardrail_name
from meal_planner.scaling import to_decimal

from . import models
from .values_in_use import ValueInUse

STATUS = {SolveStatus.OPTIMAL: "optimal", SolveStatus.FEASIBLE: "time_ran_out"}
# A FEASIBLE plan from a cancelled solve. An OPTIMAL one stays "optimal".
STOPPED = "stopped"
# Scaled ingredient amounts are stored to the catalog's decimals.
AMOUNT_DECIMALS = models.VALUE_DECIMALS
PERCENT_DECIMALS = 1


def rounded(value: Decimal | Fraction, decimals: int) -> Decimal:
    """Half away from zero, as the library rounds (and the recipe totals)."""
    if isinstance(value, Fraction):
        magnitude = abs(value)
        units = (2 * magnitude.numerator * 10**decimals + magnitude.denominator) // (2 * magnitude.denominator)
        return Decimal(-units if value < 0 else units).scaleb(-decimals)
    return value.quantize(Decimal(1).scaleb(-decimals), rounding=ROUND_HALF_UP)


def average(total: Decimal, days: int, decimals: int) -> Decimal:
    """The daily average: the plan's rounded total over its days, rounded
    the same way. Divided exactly, so a tie rounds the right way."""
    return rounded(Fraction(total) / days, decimals)


@dataclass(frozen=True)
class FrozenGoal:
    """A goal as the plan's setup had it. `key` names its constraint
    (`translate.constraint_key`); `name` is the name it reads by."""

    key: str
    name: str
    applies_to: str
    must: bool
    min: Decimal | None
    max: Decimal | None


@dataclass(frozen=True)
class FrozenIngredient:
    """What an ingredient was at the solve: the name of its default product,
    None without one, and its value in use of each attribute, by name."""

    product: str | None
    values: Mapping[str, ValueInUse]


def freeze(
    request: PlanRequest,
    plan: Plan,
    start_date: date,
    meal_names: Sequence[str],
    units: Mapping[str, str],
    goals: Sequence[FrozenGoal],
    ingredients: Mapping[str, FrozenIngredient],
    prices: Collection[str],
    stopped: bool = False,
) -> models.PlanResult:
    """The unsaved result rows for `plan`, solved from `request`. `meal_names`
    are the meals of a day in schedule order, one per slot; `units` gives
    each attribute's unit by name; `goals` are the plan's goals in order,
    each with its constraint's key; `ingredients` says what each ingredient
    of the request's recipes was, by name; `prices` are the names of the
    attributes a store's price fills; `stopped` says the solve was cancelled,
    which makes a plan that may not be the best one `stopped`. `created_at`
    is left to the caller.

    A slot is planned when it was served; an absent slot and one the planner
    left out both come out as not planned, without items or totals. Each
    total is the library's, rounded to its attribute's decimals; each
    ingredient amount is the recipe's × the portion, rounded to 6 decimals.
    Each value that is not from a product is marked on its item, with what it
    adds to the meal: the amount before rounding × the exact value.

    A violation named by a goal's key is a miss of it, and one named as its
    day guard-rail a miss on its day; serving caps are not goals and are left
    out. A daily average's miss over the plan is stored per day, so its
    bound, actual and amount are divided by the days.
    """
    attributes = [
        models.PlanResultAttribute(
            position=i, name=a.name, unit=units[a.name], decimals=a.precision, is_price=a.name in prices
        )
        for i, a in enumerate(request.attributes)
    ]
    recipes = {recipe.name: recipe for recipe in request.recipes}
    result = models.PlanResult(
        saved=False,
        start_date=start_date,
        days=len(request.days),
        status=STOPPED if stopped and plan.solve_status is SolveStatus.FEASIBLE else STATUS[plan.solve_status],
        attributes=attributes,
        meals=[],
        totals=[],
        goals=[],
    )

    def add_totals(values: Mapping[str, Decimal], meal: models.PlanResultMeal | None = None,
                   day: int | None = None) -> None:
        result.totals += [
            models.PlanResultTotal(attribute=a, meal=meal, day=day, value=rounded(values[a.name], a.decimals))
            for a in attributes
        ]

    for slot in sorted(plan.slots, key=lambda s: (s.day, s.slot)):
        meal = models.PlanResultMeal(
            day=slot.day, position=slot.slot, name=meal_names[slot.slot], planned=False, items=[]
        )
        if slot.recipe is not None:
            meal.planned, meal.recipe, meal.portion = True, slot.recipe, slot.multiplier
            for i, item in enumerate(recipes[slot.recipe].items):
                amount = to_decimal(item.quantity) * slot.multiplier
                was = ingredients[item.ingredient.name]
                meal.items.append(
                    models.PlanResultMealItem(
                        position=i,
                        ingredient=item.ingredient.name,
                        unit=item.ingredient.unit,
                        amount=rounded(amount, AMOUNT_DECIMALS),
                        product=was.product,
                        marks=_marks(Fraction(amount), was.values, attributes),
                    )
                )
            add_totals(slot.totals, meal=meal)
        result.meals.append(meal)
    for day, values in enumerate(plan.day_totals):
        add_totals(values, day=day)
    add_totals(plan.horizon_totals)
    result.goals = _goals(request, plan, goals, attributes)
    return result


def _marks(
    amount: Fraction, values: Mapping[str, ValueInUse], attributes: Sequence[models.PlanResultAttribute]
) -> list[models.PlanResultMark]:
    return [
        models.PlanResultMark(
            attribute=attribute,
            origin=value.origin,
            contribution=None if value.per_unit is None else rounded(amount * value.per_unit, AMOUNT_DECIMALS),
        )
        for attribute in attributes
        if (value := values[attribute.name]).origin != "product"
    ]


def _goals(
    request: PlanRequest, plan: Plan, goals: Sequence[FrozenGoal], attributes: Sequence[models.PlanResultAttribute]
) -> list[models.PlanResultGoal]:
    constraints = {c.name: c for c in request.constraints}
    attribute_of = {a.name: a for a in attributes}
    # `goals` and the request's constraints come from the same rows, so every
    # goal's key is a constraint's.
    rows = [
        models.PlanResultGoal(
            position=i,
            name=goal.name,
            attribute=attribute_of[constraints[goal.key].attribute],
            applies_to=goal.applies_to,
            must=goal.must,
            min=goal.min,
            max=goal.max,
            misses=[],
        )
        for i, goal in enumerate(goals)
    ]
    # A day guard-rail's miss is the goal's, on its day. No key is another's
    # guard-rail name, so no goal gets another's misses.
    by_name = {}
    for goal, row in zip(goals, rows, strict=True):
        constraint = constraints[goal.key]
        by_name[goal.key] = row
        if constraint.has_guardrail():
            by_name[guardrail_name(constraint)] = row
    days = len(request.days)
    for violation in plan.violations:
        row = by_name.get(violation.constraint)
        if row is None:
            continue
        decimals = row.attribute.decimals
        # The library's horizon numbers of an average are totals over the days.
        divisor = days if row.applies_to == "daily_average" and violation.day is None else 1
        amount = rounded(Fraction(violation.amount) / divisor, decimals)
        # The library's totals carry more decimals than the attribute; a miss
        # too small to show at its precision is not one.
        if amount == 0:
            continue
        row.misses.append(
            models.PlanResultMiss(
                day=violation.day,
                side=violation.side,
                bound=rounded(Fraction(violation.bound) / divisor, decimals),
                actual=rounded(Fraction(violation.actual) / divisor, decimals),
                amount=amount,
                percent=rounded(violation.percent, PERCENT_DECIMALS),
            )
        )
    return rows
