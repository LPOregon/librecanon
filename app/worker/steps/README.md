# Database steps

A database change ships as `NNNN-<name>.sql` here (SPEC §15, #140 Decision 4): four digits from `0001`, no gap. The updater applies the ones an instance lacks, each as one `DB.batch()`.

- A step holds only `CREATE TABLE`, `CREATE INDEX`, `ALTER TABLE … ADD COLUMN`, `INSERT` and `UPDATE`, so the previous release still runs on the changed database and a rollback is safe. A rename or a removal takes two releases.
- One statement per `;` at the end of a line. No `;` inside a statement, no `OR REPLACE` or `ON CONFLICT REPLACE`, no `DROP`, `RENAME` or `DELETE FROM`. `steps.test.ts`, the updater and `librecanon deploy` all refuse them. Blank lines and `--` comments (whole-line or after the code) are dropped before splitting.
- An `UPDATE` or `INSERT` must leave data the previous release still reads correctly. The check cannot see that; the author must.
- A release that carries a step waits 14 days before an instance installs it, 48 hours when it is marked security.
- Until the first public release there is no step and no `base.sql`: `schema.sql` is edited in place and an instance whose schema differs sets up again.
- At the first public release `base.sql` is frozen as a copy of `schema.sql`. From then on `schema.sql` is never edited without a step, `steps.test.ts` requires `base.sql` plus the steps to equal `schema.sql`, and a backup made by one release must restore into the next, or setting up again would lose the site's data.
- Until the first release, a commit build (the operator's sandbox) whose `schema.sql` changed has its tables rebuilt with their rows by the deploy (SPEC.md §15 Base): a dropped or renamed column loses its data, and a new NOT NULL column needs a DEFAULT. After it, a commit build applies no step itself: apply the step to its database by hand and insert its `schema_steps` row (`INSERT INTO schema_steps (id, applied_at) VALUES ('NNNN-<name>', strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))`), or `GET /api/health` answers 503 `steps`.
- A change no additive step can make is published with `RELEASE_REINSTALL=1`, which asks an admin to set the site up again.
