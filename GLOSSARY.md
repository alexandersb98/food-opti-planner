# Meal Planner

A planner that picks recipes, and how much of each, for the meals of a stretch of days so that goals on what you eat (nutrients, cost and the like) are met as well as possible.

## Planning

**Plan setup**:
Everything a plan is made from apart from the catalogue: the eaters, the schedule, the goals, the recipe filters and the time allowed. There is one plan setup at a time.
_Avoid_: plan, brief

**Plan**:
One result of planning: the dishes to cook over the plan period and each eater's meals from them, with the totals and misses that follow.
_Avoid_: plan result, menu

**Saved plan**:
A plan that has been kept. At most one plan is unsaved at a time.
_Avoid_: archived plan, plan result

**Eater**:
A person a plan feeds, with their own goals and skipped meals. A plan has one or more eaters.
_Avoid_: user, person, diner, household member

**Household**:
All of a plan's eaters together. Household goals are measured on everyone's totals combined.
_Avoid_: family, everyone

**Planner**:
The part of the app that makes plans: it picks the dishes and each eater's meal sizes so that the goals are met as well as possible.
_Avoid_: solver, optimiser

**Make a plan**:
Run the planner on the plan setup and the catalogue.
_Avoid_: solve, compose, optimise

**Outcome**:
How a run of the planner ended. With a plan: proven best (no better plan exists), time ran out or stopped early (the best found so far). Without one: a clash, no usable recipes, too large, no plan in time, or stopped before any plan.
_Avoid_: status, result, optimal, feasible

**Plan period**:
The consecutive days a plan covers, from one to 31.
_Avoid_: horizon, whole plan, week

**Schedule**:
The plan period's days and its mealtimes, with the meals that are skipped and each day's minimum.

**Mealtime**:
A named position in every day, such as Breakfast or Dinner. Its name is only a label.
_Avoid_: slot, meal, column

**Meal**:
What one eater eats at a mealtime on a day: a dish and a meal size. Two eaters eating Tuesday's dinner together have two meals from one dish.
_Avoid_: slot, cell, place setting, course, plate

**Dish**:
One cooking of a recipe, which one or more eaters' meals at the same mealtime on the same day are served from.
_Avoid_: recipe, course

**Sharing**:
A mealtime's setting for how many dishes its eaters eat from: Together (one dish, a must), Prefer together (each extra dish counts against the plan, with an importance), or Separate (no preference).
_Avoid_: shared meal, communal

**Skipped meal**:
An eater having no meal at a mealtime on a day, for example because they eat out. When every eater skips, nothing is cooked.
_Avoid_: skipped slot, absent slot, out

**Day minimum**:
The fewest of an eater's meals on a day that must get a recipe. It is a requirement.
_Avoid_: at least, min meals per day

**Meal size**:
How much of its dish a meal is, counted in the recipe's portions (for example 1.5 portions), within the recipe's meal size limits, tuned by the planner to the eater's goals.
_Avoid_: portion, portion size, serving, serving multiplier, multiplier

**Meal size range**:
The meal sizes the planner aims to keep a recipe's meals within, set per recipe (by default 0.5 to 2 portions).
_Avoid_: multiplier bounds, from/to

**Meal size step**:
The step a recipe's meal sizes move in, such as half portions, or any amount.
_Avoid_: multiplier step

**Meal size ceiling**:
The meal size a recipe's meals may never go above.
_Avoid_: hard max, never more than

**Over-size penalty**:
How much it costs, against the goals, for a meal to go above the top of its recipe's meal size range.
_Avoid_: serving cap

**Recipe filter**:
A tag set to Only (keep only recipes with it) or Never (drop recipes with it), for the household or for one eater. A dish must pass the filters of every eater who eats from it.
_Avoid_: rule tag, pantry rule

**Time allowed**:
How long the planner may search for a better plan before it returns the best one found.
_Avoid_: solve time limit, max solving time

**Today's plan**:
The saved plan most recently chosen for use that covers today's date.

## Goals

**Goal**:
A lower and/or upper bound on the total of one attribute, for one eater or for the household: the solver's constraint, as the user states it.
_Avoid_: constraint, target

**Must**:
A goal that has to hold; if it cannot, there is no plan (a hard constraint).
_Avoid_: hard

**Prefer**:
A goal that is weighed against the other Prefer goals; missing it costs, but does not stop a plan (a soft constraint).
_Avoid_: soft

**Importance**:
How much a Prefer goal counts against the others, from 1 to 5, possibly different below and above its bounds (the solver's weight).
_Avoid_: weight, priority

**Applies to**:
What a goal's bounds are measured on: each day, the plan total, or the daily average over the plan period (the solver's scope and aggregate).
_Avoid_: scope, aggregate

**Day guard-rail**:
For a daily-average goal, a Prefer bound that also keeps each single day in range.
_Avoid_: guardrail, day guardrail

**Zero reference**:
The amount a goal's misses are measured as a percentage of, needed when a Prefer bound is zero or below (the solver's normalization reference).
_Avoid_: normalization reference

**Miss**:
How far a plan falls short of or goes over a Prefer goal's bound (the solver's violation).
_Avoid_: violation, deviation

**Requirement**:
Anything a plan must satisfy: a Must goal, a day minimum, Together sharing, or a recipe's meal size limits.
_Avoid_: rule, hard constraint

**Clash**:
A smallest set of requirements that cannot all hold at once, shown instead of a plan (the solver's conflict report).
_Avoid_: conflict, infeasibility

## Catalogue

**Catalogue**:
Your ingredients, attributes, tags and recipes: what plans are made from.
_Avoid_: catalog, library, database

**Attribute**:
A number tracked for every ingredient and summed over recipes and plans, such as protein, energy or cost. Goals are set on attributes.
_Avoid_: nutrient (only one kind of attribute), measure

**Ingredient**:
Something recipes are made of, measured in its ingredient unit and holding a value for each attribute.
_Avoid_: food, item

**Ingredient unit**:
The one unit an ingredient is measured in, which every line of it converts to.
_Avoid_: own unit, base unit, standard unit

**Pantry**:
The ingredients you have at home, as opposed to every ingredient you know of.
_Avoid_: larder, stock, inventory

**Value basis**:
The amount of an ingredient that its attribute values are given for, such as 100 g.
_Avoid_: basis amount, reference amount

**Ingredient value**:
An ingredient's number for one attribute, per value basis. A missing value counts as zero.

**Tag**:
A yes/no label on ingredients, which recipes inherit from their ingredients, or which is put on a recipe by hand.
_Avoid_: label, category

**Inheritance**:
A tag's setting for when a recipe inherits it: when all its ingredients have the tag (vegan), or when any ingredient has it (contains nuts).
_Avoid_: rule, derive rule

**Inherited tag**:
A tag a recipe has because of its ingredients, under the tag's inheritance.
_Avoid_: derived tag, auto tag

**Manual tag**:
A tag put on a recipe by hand, on top of its inherited tags.
_Avoid_: added tag, extra tag

**Tag group**:
Tags that mean the same thing and count as one tag, for inheritance and for recipe filters, under one shared inheritance.
_Avoid_: equivalent tags, synonyms

## Recipes

**Recipe**:
How to make a dish: amounts of ingredients that together serve a number of portions, and instructions.
_Avoid_: dish

**Section**:
An ordered part of a recipe's lines, with an optional heading such as "For the sauce".

**Line**:
One amount of one ingredient in a recipe, in a unit that converts to the ingredient's. The same ingredient may appear on several lines.
_Avoid_: item, ingredient amount

**Instructions**:
A recipe's cooking steps, as text.
_Avoid_: method

**Usable recipe**:
A recipe the planner may pick: it passes the recipe filters and all its lines convert.
_Avoid_: eligible recipe, recipe in play

**Portion**:
One person's share of a recipe, as cookbooks count it.

**Serves**:
How many portions the recipe's amounts make, as in "serves 4".
_Avoid_: servings, yield

**Left-out line**:
A line of an imported recipe that is set aside during review and not saved.
_Avoid_: skipped line

## Units

**Known units**:
The units the app can convert between, each with an exact factor to its category's base unit. Any other text can still be used as a unit, but converts to nothing.
_Avoid_: unit catalogue, unit catalog

**Unit category**:
A family of units that convert to each other: mass, volume or energy.
_Avoid_: dimension, unit group

**Preferred unit**:
The unit of each category that new ingredients and attributes start in.

**Conversion**:
A per-ingredient equivalence between another unit and the ingredient unit, such as "1 dl = 40 g".
_Avoid_: unit factor, density

## Data sources

**Data source**:
A read-only reference table of numbers per food, such as Livsmedelsverket's, that ingredients can be linked to and copy values from. Always written in full.
_Avoid_: source

**Source food**:
One food in a data source's table, such as a raw ingredient, a dish or a drink, with its numbers per 100 g. An ingredient can be linked to one.
_Avoid_: food (alone), source ingredient, ingredient source, entry

**Linked ingredient**:
An ingredient that keeps a link to the source food it was added from, so it can take updated source values.

**Source value**:
A data source's number for one of a linked ingredient's attributes, as it was when last copied.

**Column**:
One kind of number a data source gives, such as "Protein"; it can be mapped to an attribute.

**Mapping**:
The link from a data source's column to an attribute, which says where that attribute's source values come from.

**Source tag**:
A tag that comes from one of a data source's food groups. It cannot be renamed or deleted.

## Solver terms

The solver library (`meal_planner/`) uses general optimisation words. Each maps to one term above.

| Solver | Glossary term |
|---|---|
| constraint | Goal |
| hard / soft | Must / Prefer |
| weight, weight_below / weight_above | Importance |
| scope (day / horizon), aggregate (total / average_per_day) | Applies to |
| horizon | Plan period |
| slot (generated / absent) | A mealtime on a day (planned / skipped) |
| min_meals_per_day | Day minimum |
| serving multiplier | Meal size |
| min / max multiplier | Meal size range |
| multiplier step | Meal size step |
| hard max multiplier | Meal size ceiling |
| serving cap | Over-size penalty |
| solve, plan() | Make a plan |
| solve status (optimal / feasible / infeasible / timeout no solution) | Outcome |
| derive (all / any) | Inheritance |
| extra_tags | Manual tags |
| guardrail | Day guard-rail |
| require_tags / exclude_tags | Recipe filter (Only / Never) |
| eligible recipes | Usable recipe |
| normalization reference | Zero reference |
| violation | Miss |
| conflict report | Clash |

## UI language

The web app, The Weekly Table, is laid out like a printed weekly. Its words are presentation only; each maps to a term above.

| UI | Glossary term |
|---|---|
| This week's brief | Plan setup |
| Compose the week, Make plan | Make a plan |
| "From" / "To", "In steps", "Never more than" | Meal size range, Meal size step, Meal size ceiling |
| The Menu | Plan |
| The archive, Filed | Saved plans, saved |
| Colophon ("How the week turned out") | The plan's goals met and misses, with its totals |
| Editor's note | Clash |
| stamp ("Best plan") | Outcome (proven best) |
| The recipe index | Recipes |
| spread | One recipe's page |
| rule tag | Recipe filter |
| place setting, "a place is set" | Meal |
| "out", "Skipped, eating out" | Skipped meal |
| course, dish (on The Menu) | Dish, or a meal from it |
| "auto" / "added by hand" (tags) | Inherited tag / Manual tag |
