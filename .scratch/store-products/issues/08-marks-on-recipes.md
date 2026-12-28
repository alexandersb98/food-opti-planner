# 08: Marks on recipes, and the value in use on the ingredient page

**What to build:** A recipe's totals show what is not from a real product: "Protein 92 g · 15 g generic", "38 kr + 2 unpriced". Tapping the mark lists the ingredients behind it. The ingredient's page shows the value in use beside its own.

Spec: decision 8; "Screens".

- One shared component, `ui/totalMark/TotalMark.tsx` with a specimen, takes a total, its generic part, and the generic and missing ingredients (name, and a link when there is one). Ticket 13 uses it for plans, where there are no links.
- The words are in one place: "generic" for a generic part; "unpriced" when the attribute is the price one, else "missing". A total in which everything is missing shows the count alone ("2 unpriced"), never "0 kr".
- A generic part that rounds to 0 shows no amount, but its ingredients are still listed.
- Used by the recipe's view and by its editor, whose marks follow the typing. Where the page falls back to the server's totals, it uses the server's marks.
- The ingredient page's values: beside each field, the value in use and its origin when it comes from the product; where the product's value can't be used, why, and the conversion that would fix it.

Blocked by: 06

Status: ready-for-agent

- [ ] App tests: each form of the mark; the list opens by keyboard and names the ingredients; the editor's marks change with a line
- [ ] App tests: the ingredient page with a product's value, a generic one, a missing one and one that doesn't convert
- [ ] A recipe without marks looks as it does today; screenshots of a recipe with many marks at 390 px
