# 04: Bring UI copy in line with the glossary

**What to do:** Change the words the web app shows so they use `GLOSSARY.md`'s terms. Newspaper-metaphor words listed in the glossary's "UI language" table may stay. Domain words that the glossary lists under _Avoid_ change. Known changes:

- "The larder" (Ingredients page kicker, Contents description, empty state) → Ingredients. "Pantry" is reserved for the stock you have at home.
- "Method" → "Instructions".
- Solve stamp "Best plan" → "Proven best".
- Tag provenance "auto" / "added by hand" → "inherited" / "manual"; the tag's "rule" ("When all / any ingredients have it") → "inheritance".
- "Equivalent tags" → "Tag group" wording (see issue 02 for the hint).
- Recipe meal size limits "From / To / In steps / Never more than" and "Over-size penalty" read as meal size range, step and ceiling.
- "The rules that clash" → requirements.
- Plan pages: "portion(s)" for what an eater gets → meal size; "course" / "dish" on the menu per the glossary.

Status: ready-for-agent

- [ ] Sweep `web/src/i18n/en.json` against `GLOSSARY.md` and change every domain word that the glossary lists under _Avoid_
- [ ] Web tests that assert copy updated; `npm test` passes in `web/`
