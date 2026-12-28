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

Status: ready-for-agent

- [ ] Migration test from a filled database; model tests for each constraint, on both databases
- [ ] Startup tests: off creates nothing; on creates the source, 9 columns and Cost mapped; a second start changes nothing, also after the user unmapped or deleted Cost; an existing Cost in kr is used; one in another unit is left alone
- [ ] Loader tests: a changed data file leaves Mathem's columns and mappings alone; the key `mathem` is refused
- [ ] Unit change: g to kg divides a match's factor by 1000; g to l with a match conversion is refused, with a message
- [ ] App tests: Mathem's page maps a column; the food finder doesn't offer Mathem
