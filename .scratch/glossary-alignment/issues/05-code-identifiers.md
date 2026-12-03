# 05: Rename code identifiers to glossary terms, gradually

**What to do:** Code and API names use older words (for example `Plan` for the plan setup vs `PlanResult` for a plan, `servings`, `portion` and the solver's `serving multiplier` / `serving cap`, `derive` / `extra_tags`, `instructions` is already right, `skip`, `SourceFood` is already right, `catalog`). Rename towards `GLOSSARY.md` when an area is touched for other work, not in one sweep, so the churn stays small. The solver library may keep its own optimisation words (constraint, weight, violation): the glossary's "Solver terms" table maps them.

Status: ready-for-agent

- [ ] When changing a module, rename its domain identifiers to the glossary's terms (with a migration for stored names, and the OpenAPI export regenerated)
- [ ] Note each renamed area under `## Comments`
