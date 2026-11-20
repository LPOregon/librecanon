# Ticket 22: live roster by member id

Issue #22; contract in `SPEC.md` §7, §10 "Roster by member id", §20. Pre-release: edit in place, no migrations.

## Plan

1. **Schema and backup.** `members` gains `id INTEGER PRIMARY KEY AUTOINCREMENT`; `fingerprint` stays `UNIQUE NOT NULL` with its checks. `backup.ts` carries `id` (column, duplicate check, round trip).
2. **Roster read.** `GET /api/members?set=<id>` in `read.ts`: verified sign-in, then chair of that set or admin, else refused whatever the visibility. Returns `{ people: [{ id, name, admin, role }] }` (admin also sees people with `role: null`). `private, no-store`, not in the snapshot, not counted by `WRITE_LIMIT`.
3. **Id-addressed actions.** `members.ts`: `set-role`, `set-admin`, `remove` take `id` or `email` (exactly one); new `rename {id, name}`. The id resolves to the fingerprint inside the handler; every existing authority rule, guard and refusal applies unchanged. A removal by id deletes the rows and relies on the tidy step (same "more than half" hold; confirming is the admin's `tidy {confirm}`). Rename: admin anyone; a chair only a non-admin, non-chair whose every role is in a set the chair chairs; leaves earlier records alone.
4. **Client and Admin People table.** `client.ts` roster read; `Admin.svelte` People: table (name, human role, one-line permission), inline Change role and Rename, Remove in a `Sheet` that says what removal does, email only under Add person, Check sign-in list kept, Confirm a large removal shown to an admin only when `held > 0`.
5. **Tests.** Red-first Worker tests (auth scope) for the read gating, id actions under every authority rule, rename rules, id never reused, tidy-hold small cases, backup round trip; update schema tests; `e2e:backend` (chair renames, re-roles, removes without an email; a member cannot reach the roster; whole-instance removal is the plain 503).
6. **Docs.** `SPEC.md` §7, §10, §20 from "to build" to built; `DESIGN.md` / `design.html` only if a shared class is added.

## Verify

`npm --prefix app test`, `typecheck`, `build`, then `e2e` and `e2e:backend` (build first, no stale `vite preview` / `workerd`).
