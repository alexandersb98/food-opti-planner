# 02: Explain tag groups with a real equivalence

**What to do:** README and the Tags page hint ("Filtering on one of them includes recipes whose ingredients have any of them") describe a tag group loosely. A tag group is tags that mean the same thing and count as one tag (see `GLOSSARY.md`, **Tag group**). Reword both with an example of a true equivalence, such as an own tag *pork* grouped with the data source's food-group tag for pork, and make clear the group's one inheritance (all / any ingredients) applies to the group as a whole.

Status: ready-for-agent

- [ ] README "Catalogue" bullet reworded
- [ ] `tags.group.equivalentHint` in `web/src/i18n/en.json` reworded
- [ ] Web tests that assert the old copy updated; `npm test` passes in `web/`
