# Meal planner

Plans meals from recipes and ingredients so that they meet the user's goals. The
terms here are those of store products and food labels; the older ones are defined in
the main design document (`docs/superpowers/specs/2026-09-15-meal-optimizer-design.md`).

## Store products

**Ingredient**:
What recipes are made of, such as "Yellow onion", without a brand or a pack.
_Avoid_: Food (except for a data source's rows)

**Product**:
Something a store sells, with a pack, a price and usually nutrition, such as "Lök Gul styck, 200 g".
_Avoid_: Article, item

**Match**:
The link between an ingredient and a product: suggested, accepted or rejected.

**Suggestion**:
A match that AI proposes and the user hasn't answered. It counts for nothing until it is accepted.

**Default product**:
The one of an ingredient's accepted products whose values count.
_Avoid_: Preferred product, main product

**Own value**:
A value typed on the ingredient or copied to it from a data source, as opposed to a product's.

**Value in use**:
What totals and plans count with, for one ingredient and attribute: the default product's value, else the own value, else nothing.

**Generic**:
Said of a value in use that is the ingredient's own, and of the part of a total made of such values.
_Avoid_: Estimated, fallback

**Missing**:
Said of an attribute that an ingredient has no value in use for. A typed 0 is a value; a blank is missing.

**Unpriced**:
Missing, for the attribute that the store's price fills (Cost).

**Unit price**:
A product's price per kg, l or st as the store states it, beside the price of the pack.
_Avoid_: Comparison price

**Conversion**:
How much of an ingredient's unit one of another unit makes, such as "1 st = 58 g". It belongs to the ingredient, or to one match and then counts for that product only.

**No longer sold**:
Said of a product whose page the store has taken away. Its last known values stay in use. A **sold-out** product still has its page.
_Avoid_: Discontinued, deleted

## Food labels

**Label**:
A question the user has set up about the foods of the data sources, with its type (yes/no, pick one or score) and its possible answers.
_Avoid_: Rule (how a recipe gets a tag from its ingredients), attribute (nutrients and cost)

**Answer**:
What Jev says about one food for one label, with all its numbers.

**Correction**:
The user's own answer for one food, which wins over Jev's.

**Outdated**:
Said of an answer given before the label's question, or the food's name or group, changed. It still filters and sorts, but gives no tag.
