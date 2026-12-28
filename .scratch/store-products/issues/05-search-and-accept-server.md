# 05: Search and accept a product (server)

**What to build:** Through the API the user can search Mathem, accept products for an ingredient, choose the default, give a match its own conversion and remove a product. Works without an AI key.

Spec: decisions 3, 4 and 11; "Finding matches", the paragraph on Accept; "Screens", ingredient page.

- Build `app.state.store` once at startup: `FakeStore` with `STORE_FAKE`, `MathemStore` over `PoliteFetcher` with `MATHEM_CONTACT`, else None. Close it at shutdown. `create_app` takes a store for tests, as it does the AI transport. Create the `app.state.store_run` lock here too.
- `GET /api/products/search?q=…` answers up to 20 hits. It stores nothing.
- `POST /api/ingredients/{id}/products` accepts a product: either `product_id` (a stored suggestion) or `hit` (what the search answered, checked: lengths, https URL at the store's host), with an optional `conversion` and `make_default`.
  - The product's page is then fetched for its nutrition and current price. If that fails for any reason, the match is still accepted with the hit's price, and `fetched_at` stays empty, which makes it due for a refresh.
  - Accepting also sets the ingredient's `products_searched_at` if it is empty: a product found by hand needs no AI search.
  - The first accepted product becomes the default. A later one does only with `make_default: true`.
- `PUT /api/ingredients/{id}/products/{product_id}`: make it the default, or set or clear its conversion.
- `DELETE …?new_default=<id or none>`: when the default is removed while others are accepted, the parameter is required (422 `new_default_required`); with `none` the ingredient has no default.
- All of these answer the whole ingredient, which gains `products`: accepted and suggested matches with product fields, status, `is_default`, conversion, `fetched_at` and `removed_at`. The accepted come first, the default first among them.
- One function writes a fetched page to a product and its values, `products.apply_page(product, page)`. Ticket 12 uses it. No values are ever copied to the ingredient.
- A match's conversion follows the rules of `conversions.unit_error`, except that it may repeat a unit the ingredient has a conversion for: it wins, for this product only.

Blocked by: 02, 03, 04

Status: ready-for-agent

- [ ] API tests with an injected store for each route and each error above, including Mathem off, blocked and unreadable
- [ ] The same product accepted for two ingredients has one product row
- [ ] Accept with the page failing: accepted, priced, no nutrition, no `fetched_at`
- [ ] A hit with a URL on another host is refused
- [ ] `list_ingredients` runs a constant number of queries
- [ ] No database transaction is open while a page is being fetched
