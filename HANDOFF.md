# Handoff — Bylaws Broker (as of 2026-11-08)

`SPEC.md` is the source of truth for every design decision. This file holds only what the spec
does not: where the work stands, what is unverified, and what to do next. Read `SPEC.md` and
`CLAUDE.md` first.

- **Done and verified (M2 committee work, local only):** snapshot build, all seven screens
  (incl. `#/<set>/admin`: access/import/seed/config-check), TS port vs fixtures.
  Acceptance 1, 2, 7, 8 hold against the local snapshot; 3–5 also run as
  `app/src/acceptance.test.ts` through the replay harness driving the real client and
  snapshot assembly (`npm test` green, typecheck clean, both `check_seed` regens
  byte-identical). Acceptance 6 + the §10 attribution check need the sandbox.
  Python reference merge as before.
- **Not started:** Publish/minutes/reconciliation (M3/M4), and everything in M5 of `SPEC.md` §15.
- **Local only for now, by decision: no remote** (plain `git add .` + `git commit`; the assistant
  never adds or commits). Sandbox repo, `nightly` publishing, Pages deploy, seeding PRs need an
  operator remote; until then acceptance 1, 2, 7, 8 hold against the local snapshot only.

## Verify the baseline

```sh
uv run tools/test_merge.py                      # 12 checks
uv run tools/check_seed.py seed/lpo-2027.yml texts/lpo --fixtures fixtures/lpo-2027
uv run tools/check_seed.py seed/lp-national-2026-test.yml texts/lp-national --fixtures fixtures/lp-national-2026
npm --prefix app install && npm --prefix app test          # 43 tests
npm --prefix app run typecheck
```

Regenerating the fixtures should change nothing. If it does, the merge rules changed: change the
Python first, regenerate, then mirror in TypeScript (`CLAUDE.md`).

## Next step

M2 done locally (see State); next is operator remote decisions — sandbox repo, `nightly`
publishing, Pages deploy, live seeding PRs (Task 7 step 5 stays a written procedure only:
no remote exists, so no network op was attempted). Acceptance 6 + the §10 attribution check
stay sandbox-unverified until then.

## Decisions made late (all recorded in the spec)

- Anyone with the passphrase may publish an edition (§18). Fine for a committee of 4; the national
  committee would need a "chair" passphrase or the admin's token. The instance admin can change it.
- `editions.yml` commits with its own `GITHUB_TOKEN`, then dispatches the Pages workflow, so no bot
  token is stored in Actions.
- `ratify` is set by carry-forward on a first-passage item; it is not a status `default`.
- `results.yml` is authoritative for what passed; PR statuses record the committee's stage.
- Minutes PDF import is v2; v1 takes pasted text or `.md`/`.txt`.

## Open (spec §16)

- LPO instance repo name, bot account name, who holds admin.
- Proposal numbering convention going forward.
- How CI recognises a production instance, for the check that rejects `dev: true` on one.
- Real convention minutes (LPO and national) to collect before building the §19 parser.

## Unverified — check in the sandbox before relying on them

- Whether commits made through the contents API with an explicit `author` are recorded reliably
  (`SPEC.md` §10 and §15 "Attribution check"). Until then commit attributions are claims.
- `GET /users/{login}` field behaviour for users and bots.
- That a `repository_dispatch` triggered by the app's bot token deploys Pages under the `main`-only
  environment rule (`SPEC.md` §7).

## Known loose ends

- `SPEC.md` has some over-long lines left over from scripted edits (cosmetic).
- `texts/lpo/config.yml` has the `convention` date as a commented placeholder; the real date is not
  known.
- The last full pass over `SPEC.md` was not re-read end to end after the final edits; skim it once.
- `app/src/main.tsx` is a placeholder.

## How the user likes to work

Design questions go one at a time: frame the problem, give a recommendation with alternatives, and
let them answer. Test a premise before building on it (the national "Section 5" fixture premise was
wrong and was caught by running it first). Existing fixtures must not change unless the change is
understood; stop and check first.
