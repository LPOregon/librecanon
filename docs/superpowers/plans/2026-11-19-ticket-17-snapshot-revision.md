# Snapshot Revision Ordering Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans to implement this plan. Steps use checkbox syntax for tracking.

**Goal:** Keep the displayed snapshot revision monotonic across overlapping reads.

**Architecture:** Route startup through the existing refresh function so both paths share a synchronous compare and publish step. Return the accepted snapshot to every refresh caller and read the latest accepted snapshot when startup navigation runs.

**Tech stack:** TypeScript, nanostores, Vitest.

**Spec:** [SPEC.md §7 and browser security contract](../../../SPEC.md) · [Ticket #17](https://github.com/LPOregon/librecanon/issues/17)

## Constraints

Compare `Snapshot.revision`, the instance's `data_version`, within the current page instance. Accept equal or higher revisions. Preserve loader rejection behavior, the once-only startup guard, and hash routing. Ticket #17 ships independently of the save-client refactor in #18.

## Task 1 — Use one acceptance path for snapshot reads

Modify `app/src/core/state.ts` and add `app/src/core/state.test.ts`. Keep `init(): Promise<void>` and `refreshSnapshot(loader?: () => Promise<Snapshot>): Promise<Snapshot>`.

- [ ] Write Vitest cases using controlled deferred promises. Use the injected loader for direct refresh tests. Mock `loadSnapshot` and stub `window` with a fresh location and listener spy for startup cases. Reset modules before importing state for each startup case so its guard starts fresh. Restore stubbed globals after each test.
  - **11 then 12.** Start two reads and resolve 11 first. Assert the first promise returns the exact revision-11 fixture and the atom holds it. Resolve 12 and assert the same for revision 12.
  - **12 then 11.** Start two reads and resolve 12 first. Assert that both promises return the exact revision-12 fixture and the atom still holds it after 11 resolves. Subscribe to the atom to verify 11 was never published.
  - **Equal revision.** Resolve two distinct revision-12 fixtures in sequence. Assert the second refresh returns and publishes the second fixture.
  - **Late startup response.** Start `init()` at `#/` with a pending revision-11 fixture whose only set is `old`. Finish a refresh to revision 12 whose only set is `current`, then resolve startup. Assert revision 12 remains accepted and the hash becomes `#/current`.
  - **Startup navigation race.** Resolve startup revision 11 and refresh revision 12 in the same turn. Assert navigation uses revision 12 even if it publishes after startup's refresh resolves.
  - **Existing route.** Start with a non-picker hash and one accepted set. Assert startup preserves the explicit hash.
  - **Read failures.** Assert a rejected refresh propagates the same error and retains the accepted snapshot. Assert a rejected startup read propagates its error and leaves the atom empty and the hash at `#/`.
- [ ] From `app/`, run `npx vitest run src/core/state.test.ts`. Expect the 12-then-11 and late-startup cases to fail against the current code, with the ordering, equality, explicit-route, and failure controls passing.
- [ ] In `refreshSnapshot`, await the loader and read `snapshot.get()`. If an accepted snapshot exists and the incoming revision is lower, return the accepted object immediately. Otherwise publish the incoming snapshot and return it. Keep the comparison and publication synchronous.
- [ ] In `init`, replace the direct load and publication with `refreshSnapshot().then(...)`. Derive the single-set redirect from the latest accepted snapshot at navigation time. Retain the picker guard and existing error propagation.
- [ ] From `app/`, rerun `npx vitest run src/core/state.test.ts`, then run `npm test` and `npm run build`. Require zero failures. Confirm `refreshSnapshot` is the sole production writer to the snapshot atom and the patch can ship on its own.
