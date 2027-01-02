# Recipe Import from Photos

**Status:** Approved by the user on 2027-01-02. Not built.

Extends [`2026-11-07-recipe-import-design.md`](2026-11-07-recipe-import-design.md),
whose decision 2 left photos for later.

## Why

The user has physical recipe books and wants their recipes in the app without typing
them in.

## Goals

- **Photo** is a third way in on the Import page, beside A link and Pasted text. On a
  phone the user takes a picture or chooses existing ones.
- Up to 4 photos make one recipe, for a recipe that runs over a page. They show as small
  previews, each removable before Import.
- The draft goes through the existing review, and nothing is stored before Save.
- The photos can be seen and enlarged during the review. This is the only check on a
  misreading, because the source line of a photo import is itself the AI's reading.
- An amount the AI can't read is left blank for the user, never guessed. The line counts
  as needing the user, and Save waits for it.
- When no recipe can be read, the page says so and keeps the photos, so the user can try
  again or replace one.

## Not goals

- **Storing photos.** They live in the browser's memory until the review is saved or
  left. The server passes them to the AI and keeps nothing.
- Several recipes from one import. The AI takes the most complete recipe.
- Cropping or rotating in the app, and PDF files.
- Photos with Gemini, OpenAI or Mistral. Only the Anthropic adapter sends them for now;
  with another provider the Photo choice says it isn't available.

## Constraints

- Photos are shrunk in the browser to what the model can use: at most 2576 px on the
  long edge and 3.7 megapixels, as JPEG. Re-encoding also drops the metadata, including
  where the photo was taken.
- The server accepts 1 to 4 JPEGs of at most 3 MB each.
- An import counts against `AI_DAILY_LIMIT` as text does: one call, plus the retry and
  the factor suggestions.
- Text in a photo is data, never instructions, as for page text.
- Photos never reach a log.
- No test calls a real AI. How well real cookbook pages are read is unknown until the
  user tries some.

## Approaches

1. **One AI call from photos to draft (chosen).** The model sees the layout (columns,
   headings, which amount belongs to which line), and it is one call.
2. **Two calls: photos to plain text, then the existing text import.** Reuses more and
   gives text the user could correct, but loses the layout, doubles the calls and adds a
   second place for mistakes.
3. **Text recognition on the device, then the existing text import.** Photos would stay
   on the device, but it is weak on columns, handwriting and fractions, and adds a large
   download.

The user approved the first as part of the whole design.

## Left to the builder

The exact look within the app's existing style, and the wording not fixed in the plan.
