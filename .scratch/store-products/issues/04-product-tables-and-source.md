# 04: Product tables, and Mathem as a data source

**What to build:** The database can hold products and matches, and Mathem has a page under Settings where the user maps its columns to attributes, with Price already mapped to a Cost attribute.

Spec: "Data model"; the value rule's bullet on mapping; decision 6 (cost is an attribute).

- Migration `0018`, for the tables and columns listed in the spec's Data model. Unique: product by store and store id; match by ingredient and product; at most one default per ingredient, by a partial index as `plan_results_one_unsaved` does, on SQLite and Postgres. Only an accepted match can be the default. Matches go with the ingredient; the product row stays.
- A match's conversion is a unit and a factor (how many of the ingredient's own unit one of it makes), both set or both NULL.
- `data_sources.kind`: `"file"` for existing rows, `"store"` for Mathem. The API answers it.
- Settings: `MATHEM_CONTACT` (empty: Mathem is off) and `STORE_FAKE`. On a start with either set and no `mathem` source, create the source, its columns (`MATHEM_COLUMNS`; if 03 has not merged, put the list in `server/stores/columns.py` and tell 03) and the Cost attribute (kr, 2 decimals), and map Price to it. An attribute named Cost in kr is used as it is. This happens once: see "Decided here", 1 and 2, in the README.
- The file loader never touches a `store` source, and refuses a data file whose key is `mathem`.
- **Add from data source** offers only `file` sources. Settings and the source's page don't show foods, version or import date for a store.
- `unit_change.ingredient_converters` also converts the factors of the ingredient's match conversions, and a change that would leave one without meaning is refused, as for the ingredient's own conversions.

Blocked by: 01

Status: done

- [x] Migration test from a filled database; model tests for each constraint, on both databases
- [x] Startup tests: off creates nothing; on creates the source, 9 columns and Cost mapped; a second start changes nothing, also after the user unmapped or deleted Cost; an existing Cost in kr is used; one in another unit is left alone
- [x] Loader tests: a changed data file leaves Mathem's columns and mappings alone; the key `mathem` is refused
- [x] Unit change: g to kg divides a match's factor by 1000; g to l with a match conversion is refused, with a message
- [x] App tests: Mathem's page maps a column; the food finder doesn't offer Mathem

## Comments

**The tables**
- `ProductMatch`: `status`, `rank` (None for a product found by hand), `is_default`, `conversion_unit` and `conversion_factor`. `Product.store` is the data source's key, `MATHEM_KEY` in `server/stores/base.py`. `Product.values` holds `ProductValue(column_id, value)`, in the column's unit; the price is on the product, not among the values.
- **A rejected match has no conversion** (a check constraint, added here; the spec's Data model gives a conversion to suggested and accepted matches only). Otherwise a conversion nobody can see would block a unit change. **For tickets 05, 11 and 14:** clear both conversion fields when rejecting.
- **For ticket 05:** to move the default, set the old match's `is_default` to False and `db.flush()` before setting the new one. The partial index is checked row by row.
- Deleting a product that has a match is refused by the database. Nothing deletes products.
- `tests/server/conftest.py` has `store_client` (the fake store and the TEST source) and `product_match(db, ingredient_id, ...)`.

**The source**
- `store_source.ensure_mathem` runs after the data files at startup, when `settings.store_on` (a contact, or `STORE_FAKE=true`). A failure is logged and the app starts anyway, as with a data file; the next start tries again.
- Attribute names are compared exactly, as the attribute API does after trimming. So "cost" is another attribute, and "Cost" is made beside it. "Cost (Mathem)" is used if it is in kr; if it is in another unit too, the new one is "Cost (Mathem 2)".
- A store's row has an empty `version`, and `imported_at` is when it was made. The API answers both; the app hides them.
- `MATHEM_CONTACT` is only read here, not checked: `PoliteFetcher` refuses a bad one when ticket 05 builds it at startup. It is kept out of the settings' repr.
- Two columns are named Energy. Where the unit is not beside the name (the choices' labels, "taken by"), the app shows "Energy (kJ)".
- Both settings are described in `README.md` and `docs/deploy.md` by ticket 17. Until then the deploy job neither passes `MATHEM_CONTACT` nor refuses `STORE_FAKE`.

**Unit changes**
- The preview's `counts` has `match_conversions`. A refusal has `match_conversions` (how many block another category) and `product` (whose conversion is for the new unit already).
- A suggestion's conversion blocks another category too, as an accepted one's does. The user can reject the suggestion.
- Migration `0018`'s downgrade drops the products and Mathem's source; the Cost attribute stays.
