# Ticket 41 implementation plan — Update all

**Goal.** A chair or instance admin can update the committee package from Reports or all behind proposals from Proposals. Each proposal gets a visible outcome. The existing Worker endpoint commits each update independently. Use the Svelte client, TypeScript, D1, Vitest and Playwright already in the project.

## 1. Authorize each write

- [x] Start in `app/worker/rebase.test.ts`. Cover an instance admin updating another author’s draft with no set role, a chair in the target set, an ordinary author updating their own draft, and a member or another set’s chair updating someone else’s draft. Verify refusals leave revision history unchanged.
- [x] In `app/worker/rebase.ts`, apply the same permission rule at request entry, inside the D1 commit guard, and when rechecking a lost race. Reuse `adminOrChair` from `writeKit.ts` alongside the existing author permission. Include revocation before commit in Worker coverage. Keep lock, base, ancestry and expected revision guards on every write.

## 2. Run updates in dependency order

- [x] Add `app/src/core/updateAll.ts` and its unit test. At click time capture set ID, in-scope proposal IDs and their revisions. Reports uses `packageList(set)`. Proposals uses all live proposals in the set, independent of visible filters and selection. Include currently up-to-date descendants in the traversal because updating a parent can put them behind.
- [x] Walk parents before children, following `parentId` through the full set. Package scope never writes an out-of-package parent. If it is behind, skip the child and identify the parent. Check current membership, open state, lock and ancestor state against the latest confirmed snapshot before each write. Bypass current items. Show a reason for every behind item skipped.
- [x] Send one POST at a time to `/api/proposal/<number>/rebase` with the original set and captured `expectedRev`. Reuse the Proposal screen’s `send`, `saveWrite` and refusal text. Inside the request callback, after saveWrite preflight and immediately before POST, recheck route, set, bulk permission and item eligibility. After success use the refreshed snapshot for the next eligibility check. On a stale revision or conflict, record the refusal, skip dependent children while their ancestor is unresolved, and continue independent branches. Never retry a stale revision automatically.
- [x] On uncertain delivery or failed refresh, preserve confirmed results, distinguish a confirmed save from an unknown outcome, mark remaining work unattempted and expose the existing refresh recovery. Stop on lost authorization. Pin writes to the original set and stop scheduling on navigation away.
- [x] Unit-test child-first input, a newly behind child, a locked parent, an out-of-package behind parent, and a stale parent with an independent sibling branch. Assert request order, captured revisions, per-item reasons and absence of writes to skipped items. Treat failed preflight as unsent and stop with a recovery action. Test failed preflight, navigation during preflight (zero POSTs), interrupted refresh and retry from a newly loaded snapshot.

## 3. Expose both actions and verify

- [x] Share the control and result list in `app/src/screens/UpdateAll.svelte`. Mount it beside the Reports refusal and in the Proposals toolbar for chairs and admins only. Label the scopes “Update all in package” and “Update all behind proposals”. Disable duplicate submissions. Keep proposal links, announce completion, and keep results visible when the last successful write clears the Reports refusal.
- [x] Extend `app/e2e/reports.spec.ts` to start at the behind refusal, perform the action as chair, and verify the per-item result and restored preview when all items are current. Check the member sees the refusal links without the bulk control. Cover Proposals scope with a filtered-out eligible item in `app/e2e/proposals.spec.ts`.
- [x] Reconcile SPEC §§5 and 8 with the implemented admin permission and controls. Run `npm --prefix app test`, `npm --prefix app run build` and `npm --prefix app run e2e`. Obtain a read-only Sol review, address findings and rerun affected checks. Leave changes uncommitted.
