# 01: A blank value is missing, not 0

**What to build:** On an ingredient, a value the user typed as 0 is a value, and one left blank is unknown. Nothing in totals or plans changes yet (a missing value still adds 0), but the difference is kept, so later tickets can show it.

Spec: "The value rule in detail", the bullet on typed 0 and blank.

- Today a blank has no row in `ingredient_values`, which already is "missing"; no stored data changes. The gap is **Keep mine**: on a blank it writes an explicit 0 (`source_values.apply_answer`, and `answeredValues` in `UpdatedValues.tsx`) to remember that the source's number was answered.
- Migration `0017`: `ingredient_values.value` may be NULL. A row with a NULL value and a `source_value` means "blank, and the source's number was answered".
- Everything that reads `.value` copes with NULL: `translate.ingredient`, the recipe totals, `unit_change.attribute_converters`, `source_values`, the ingredient API and the attribute's ingredient count (a blank does not count).
- The API leaves blank values out of `values`, as now. A save that leaves an attribute out keeps its row, with NULL, if it has a `source_value`; otherwise the row goes. Unlink removes rows left with neither.
- The form's hint "Leave a value empty if it is 0." and its comments change to say that empty means unknown and 0 means none.

Blocked by: none

Status: done

- [x] Migration test: existing rows, zeros included, are unchanged
- [x] API tests: Keep mine on a blank answers without that value and with `updated_values` empty; saving the form afterwards keeps it so; a later change in the source asks again; unlink leaves no empty rows
- [x] API tests: a typed 0 is answered as "0", a blank is left out; an attribute's unit change succeeds with blank rows
- [x] Recipe totals and a solve with a blank value give the same numbers as before
- [x] App tests: the new hint; Keep mine on a blank leaves the field empty

## Comments

- `IngredientValue.value` is `Decimal | None`. A blank row (NULL) exists only next to a `source_value`; every reader must skip it. An attribute is missing when it has no row or a blank one.
- Clearing a value that was copied from the source now also leaves a blank row, so the source's unchanged number is not offered again after the save. Before, it was.
- Kept as it was: a source number of 0 is not offered for a blank (`source_values.updates_for` compares a missing value with 0). So a blank whose source says 0 stays missing until the user types 0. Not decided in the spec.
- Zeros that Keep mine wrote before this ticket can't be told from typed ones, so they stay 0. The downgrade writes blanks back as 0.
- `count_by` in `server/api/catalog.py` takes optional conditions; the attribute's `ingredient_count` uses one to skip blanks.
- For ticket 17: two older specs still say the old rule, "gets an explicit 0" in `2026-11-03-ingredient-data-sources-design.md` and "An empty value counts as 0" in `2026-10-21-gui-wireframes-design.md`.
