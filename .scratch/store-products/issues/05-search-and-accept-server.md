# 05: Search and accept a product (server)

**What to build:** Through the API the user can search Mathem, accept products for an ingredient, choose the default, give a match its own conversion and remove a product. Works without an AI key.

Spec: decisions 3, 4 and 11; "Finding matches", the paragraph on Accept; "Screens", ingredient page.

- Build `app.state.store` once at startup: `FakeStore` with `STORE_FAKE`, `MathemStore` over `PoliteFetcher` with `MATHEM_CONTACT`, else None. Close it at shutdown. `create_app` takes a store for tests, as it does the AI transport. Create the `app.state.store_run` lock here too.
- `GET /api/products/search?q=…` answers up to 20 hits. It stores nothing.
- `POST /api/ingredients/{id}/products` accepts a product: either `product_id` (a stored suggestion) or `hit` (what the search answered, checked: lengths, https URL at the store's host), with an optional `conversion` and `make_default`.
  - The product's page is then fetched for its nutrition and current price. If that fails for any reason, the match is still accepted with the hit's price, and `fetched_at` stays empty, which makes it due for a refresh.
  - Accepting also sets the ingredient's `products_searched_at` if it is empty: a product found by hand needs no AI search.
  - When the ingredient has no default, a newly accepted product becomes it, unless `make_default` is false. When it has one, only with `make_default: true`. (Changed in review: the spec's rule.)
- `PUT /api/ingredients/{id}/products/{product_id}`: make it the default, or set or clear its conversion.
- `DELETE …?new_default=<id or none>`: when the default is removed while others are accepted, the parameter is required (422 `new_default_required`); with `none` the ingredient has no default.
- All of these answer the whole ingredient, which gains `products`: accepted and suggested matches with product fields, status, `is_default`, conversion, `fetched_at` and `removed_at`. The accepted come first, the default first among them.
- One function writes a fetched page to a product and its values, `products.apply_page(product, page)`. Ticket 12 uses it. No values are ever copied to the ingredient.
- A match's conversion follows the rules of `conversions.unit_error`, except that it may repeat a unit the ingredient has a conversion for: it wins, for this product only.

Blocked by: 02, 03, 04

Status: done

- [x] API tests with an injected store for each route and each error above, including Mathem off, blocked and unreadable
- [x] The same product accepted for two ingredients has one product row
- [x] Accept with the page failing: accepted, priced, no nutrition, no `fetched_at`
- [x] A hit with a URL on another host is refused
- [x] `list_ingredients` runs a constant number of queries
- [x] No database transaction is open while a page is being fetched

## Comments

**The API**
- The accept is stored first, and the page is read after it, in a transaction of its own. So the match stands if the server stops in between, and a unit change meanwhile converts the match's conversion as usual.
- `conversion` in `POST`: left out, a suggestion's own conversion is dropped, as the user did not tick it, while a product accepted already keeps its conversion. Null clears it in both. In `PUT` left out is unchanged, null clears.
- `PUT` takes `make_default` (false changes nothing) and `conversion`. It and `DELETE` answer 404 for a product that is not accepted. Neither needs the store, so both work with Mathem off.
- `DELETE` removes the match, so the product may be suggested again. `new_default` is ignored unless the default is removed. With no other accepted product it may be left out.
- `make_default` in `POST` is true, false or left out. Accepting an accepted product again without it changes no default. After the default was removed for `none`, the next newly accepted product becomes the default.
- Accepting a product clears `no_product_needed`.
- Accepting a rejected product works, by hit or by `product_id`. `product_id` is refused (422 `unknown_product`) when the ingredient has no match with it.
- Errors about the store have the loc `["store"]`; go by their type. 422 types: `one_product`, `not_a_store_address`, `another_product`, `unknown_product`, `new_default_required`, and those of the conversions.
- The ingredient's `products` leave out `category` and `ingredients_text`, as the ingredient list has them for every ingredient.

**For tickets 11 and 12**
- `apply_page` takes the session first, as it looks up the source's columns.
- `products.write`, `locked_ingredient` and `set_conversion` are public. Lock the ingredient's row before its matches change, and the product's before it changes, in that order.
- A hit fills a product only while `fetched_at` is empty, also through `save_hit`: a hit from the browser can be old. **For ticket 12:** a product that was read before and is accepted while its page fails keeps its old price and date, so only the 7 days make it due. A removal sets `fetched_at` too, so a removed product takes no hit's fields; only its page brings it back.
- Only a page that was read clears `removed_at`. A 404 at accept does not set it; the refresh does.
- In an accept any other exception from `store.product` is logged and counts as a failed page. Runs decide this for themselves.
- `store_runtime.mathem_store` turns the fetcher's `PageUnreadable` into `StoreUnreadable`.
- An address with an encoded `/`, `\` or `.` is not a product's: such a hit is left out of a search, and refused by an accept.

**Left as it is**
- A conversion typed for g and sent just after someone changed the unit to kg is stored as kg. The lock can't tell; the ingredient's own conversions have the same gap.
- A lone surrogate (`"\ud800"`) in any text of a request gives a 500, in every route: FastAPI repeats the input in its 422, which can't be encoded. Nothing is stored.
