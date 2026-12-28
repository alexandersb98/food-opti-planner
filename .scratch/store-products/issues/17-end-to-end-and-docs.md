# 17: End-to-end flow, sample data, settings and docs

**What to build:** The whole feature is proved in the built container, can be deployed with one setting, and is described where the user and later agents look.

Spec: "Testing", the end-to-end flow; the introduction to the Decisions (the change to the main design).

- `web/e2e/catalog.e2e.ts`: find products, accept, see a recipe's cost, compose with a cost goal. CI's container gets `STORE_FAKE=true` beside the fake AI. Nothing contacts Mathem.
- `web/scripts/sample-data.ts`: with the fake store on, a few accepted products, one waiting for review and one unpriced ingredient. The seed must accept a catalogue that holds only the Cost attribute made at startup, which it now refuses as not empty.
- Deploy job: pass `MATHEM_CONTACT` when the repository variable is set and remove it when not, as for `AI_MODEL`; refuse `STORE_FAKE`. `docs/deploy.md` and `README.md` explain the setting, and that the contact is sent to Mathem with every request.
- Amend decision #32 in the main design document to match the spec's decisions 5, 6 and 9, and set the spec's status to built. Update `future-features.md`.
- Try it once against the real site, on the owner's say-so and with their contact: one search, one product, one refresh. Note under Comments what differed from the fixtures, without copying any of the site's content.

Blocked by: 10, 13, 16

Status: ready-for-agent

- [ ] The end-to-end test passes in CI, and the older steps in it still do
- [ ] Sample data on a fresh database with and without the fake store
- [ ] The workflow lint passes; `STORE_FAKE` in a deploy fails the job
- [ ] Every row of the spec's Errors table has a test somewhere; list where under Comments
