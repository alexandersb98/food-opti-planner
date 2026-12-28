# 18: Gaps between the tickets

**What to build:** What a review of the whole feature found before its first use: places where the app looks finished but silently isn't.

- **Unmapped nutrition is said.** At first only Mathem's Price fills an attribute, so an accepted product gives its price and nothing else until the user maps the nutrients. The Products page and an ingredient's Products section say so in one line while no nutrient column is mapped, with a link to Mathem's mapping page, and the Products page no longer claims that nutrition comes from the products then. Nothing is mapped by itself: the spec leaves that to the user.
- **Which attribute the price fills is said** on the Products page, by name ("Prices fill Cost"), with the same link. Someone whose own price attribute has another name otherwise gets two costs without knowing. If Price fills nothing, it says that. The README's text about Cost gets the way out: map Price to the old attribute, then delete the new one.
- **No longer sold stays in view.** Every ingredient whose default product is removed is listed under No longer sold, whether a replacement has been searched for or not, and counts in what Contents shows, until the user has dealt with it (another default, the product removed, or another way the page already has). An ingredient that was searched without a result says so on its row. Only never searched ones are searched automatically, as now.
- **Columns added later arrive.** `ensure_mathem` adds the columns of `MATHEM_COLUMNS` that an existing source lacks, unmapped. It changes nothing else: not a mapping, and not a Cost the user deleted.
- **The store's request to be left alone is remembered** for the whole process. After an answer that ends in `StoreUnavailable("blocked")`, no request is sent until the time in `Retry-After` has passed (at most 1 hour), or 10 minutes if there is none or it can't be read; calls in the meantime fail at once with the same error.
- After suggestions are accepted, Refresh prices names the right number of products without the page being opened again.
- Remove, while Mathem is off, says that the product can't be accepted again until it is on.

Blocked by: 16

Status: ready

- [ ] Server tests: missing columns are added once, also with two starts at the same time; mappings and a deleted Cost stay
- [ ] Server tests: after 403 and 429, no request until the time has passed, for another fetcher too; a request afterwards
- [ ] Server and app tests: a removed default, searched and not searched, is listed and counted until it is dealt with
- [ ] App tests: the lines about nutrition and price, mapped and unmapped, and the two smaller texts
- [ ] Checked in the browser at 390 and 1280 px, in light and dark

## Can wait

From the same review, not part of this ticket:

- Refresh prices can be pressed again and again, and reads every product each time.
- Accepting a product doesn't say when its nutrition can't be used, as for a pepper counted in pieces; the ingredient's page does.
- Without a match shows 20 at a time in name order. With 150 ingredients, search, "used in recipes" first, or marking several would help.
- A known price of 0, such as tap water's, marks a total as generic.
- The order of prices is written in three places: `values_in_use._price`, `product_matching._unit_to_convert` and `web/src/products.ts`.

## Comments
