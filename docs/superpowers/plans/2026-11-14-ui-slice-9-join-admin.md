# UI Slice 9: Join and Admin Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans inline. Steps use checkbox syntax for tracking.

**Goal:** Restyle existing Join and Admin, and gate available actions using identity evidence the app already has.

**Architecture:** Keep existing personal-token validation and writes. A validated personal-token writer may use all offered actions (SPEC §10: no roles in this mode); the separate Admin token stays memory-only and its API calls determine actual access. Worker `/api/whoami` returns a verified email only, not membership, roles or admin status; do not use it to infer rights. Never infer rights from the Join acknowledgement. Worker role gating, member table, and sign-in return flow remain blocked on broker support. Direct Admin access retains its existing separate-token path in either mode. This is a partial slice 9, not completed Worker role gating.

**Tech Stack:** Svelte 5, TypeScript, CSS, Vitest, Playwright.

**Spec:** `SPEC.md` §§8–10, `docs/design/DESIGN.md` §§2, 6–8, 12; `HANDOFF.md` UI overhaul and pending broker work.

## Global Constraints

- No dependencies, runtime third-party assets, raw HTML, staging or commits. One gold button per screen; tokens and shared classes; accessible labels, errors, focus and touch targets.
- Existing controls and write paths remain available to eligible users; no unimplemented membership management, sign-in list, identity endpoint, decision, lock, or authorship capability is invented.
- Core exceptions are limited to access-change notification and retaining a same-tab pending selection for return from Join; token validation, API and authorization logic remain unchanged. Worker enforcement remains server-side; UI gating is not security enforcement.
- Execute one slice inline; build and compare opened app/reference screenshots at 390×844, 820×1180 and 1440×900 in both themes; run unit tests, build and full e2e.

## Review Focus

- Invalid token or unchecked acknowledgement never signs in; failed attempt retains form and reports error (Task 1).
- Leaving or any existing 401 credential discard immediately updates joined controls; direct Admin remains reachable with its separate token (Task 2).
- Pending selected text and its document survive successful same-tab sign-in; failed sign-in retains it for retry; cancel, set change, and reload do not replay it (Task 3).
- Worker acknowledgement alone never creates a member, chair, or admin UI claim (Task 2).
- Admin import/seed validation and token handling survive restyling; errors and long text remain readable on narrow screens (Task 4).

### Task 1: Join presentation and existing authentication

**Files:** Modify `app/src/screens/Join.svelte`; test `app/e2e/join.spec.ts`.

**Interfaces:** Preserve `{ set: string; mode: string; onDone: () => void }`, `joinWithToken`, `forgetAccess`, acknowledgement, name, token and remember behavior. Worker Continue remains acknowledgement only and must not imply verified membership.

- [ ] Add browser assertions for invalid push permission, missing acknowledgement/name and failed retry; verify successful remembered and memory-only sign-in and Leave. Run `npm --prefix app run e2e -- e2e/join.spec.ts` against a fresh build and confirm new visual/behavior assertions fail.
- [ ] Render centered 28rem column with wordmark, one `h1`, serif permanent-record notice and existing fields/checkboxes; use shared `.field`, `.check`, `.btn` and token spacing, labelled errors, busy state and keyboard access. Preserve stored-name and Leave behavior. No shell navigation.
- [ ] Rebuild and rerun Join tests; expect pass.

### Task 2: Gate available access without inventing roles

**Files:** Modify `app/src/core/access.ts`, `app/src/core/state.ts`, `app/src/App.svelte`, `app/src/screens/Join.svelte`, `app/src/screens/Proposal.svelte`, `app/src/screens/Editor.svelte`; test `app/src/core/access.test.ts`, `app/e2e/shell.spec.ts`, `app/e2e/proposal.spec.ts`, `app/e2e/editor.spec.ts`.

**Interfaces:** Export `accessChanged` as a nanostores numeric atom from `core/access.ts`; `saveAccess` and `forgetAccess` increment it after storage changes, including every existing `discardOn401` path in `core/edit/save.ts`. `App`, Proposal and Editor derive access with `$accessChanged` and `loadAccess`/`getAccess`; remove the superseded `joined` atom and manual increments. This is a notification only, not a new access or authorization check. Avoid resetting open editor drafts on invalidation.

- [ ] Add unit assertions that save, forget, and 401 discard increment `accessChanged`, while non-401 discard does not. Add browser regressions: Leave from person menu and Join updates shell; mocked 401 in Proposal and Editor hides joined actions or disables saving immediately while preserving draft; 401 from the core edit/save path also updates shell. Confirm current failures specifically concern notification and reactive UI. Run `npm --prefix app test -- --run` and, after a fresh build, `npm --prefix app run e2e -- e2e/shell.spec.ts e2e/proposal.spec.ts e2e/editor.spec.ts`.
- [ ] Implement notification and reactive reads. Show Admin navigation and personal-token writer actions only when `snap.access === "personal-token"` and the current set has stored access; never treat leftover personal-token storage as Worker identity. Do not label that session verified as admin. Keep direct `#/<set>/admin` reachable without joining in either mode, with its separate memory-only token and existing API checks; navigation visibility is not authorization. Worker mode does not acquire member, chair or admin claims from acknowledgement or `/api/whoami`. Preserve the existing personal-token writer actions and do not claim author identification.
- [ ] Rebuild and rerun those tests; expect pass. Add regressions asserting a direct Admin visit remains reachable without Join and its token field stays available in both modes, and that leftover personal-token credentials cannot grant Worker-mode actions; this existing behavior must stay passing throughout.

### Task 3: Selection entry and return after personal-token sign-in

**Files:** Modify `app/src/App.svelte`, `app/src/screens/Bylaws.svelte`, `app/src/screens/Combine.svelte`, `app/src/screens/EditPopover.svelte`; test `app/e2e/editor.spec.ts`. If required, narrowly modify `app/src/core/route.ts` and `app/src/core/state.ts` only for in-memory navigation state; do not persist selected text or credentials.

**Interfaces:** Carry `{ set, sourceHash, docId, quote }` in app memory from a proposal-selection entry to Join and back; reopen the existing Editor with the same quote and document after validated personal-token sign-in. `sourceHash` is an internally captured same-origin app hash, never a user-supplied redirect.

- [ ] Add browser tests for anonymous selection in Text and Combined, “Sign in to propose”, failed sign-in retaining pending selection for retry, successful return preserving document and quote, and cancel/set change/reload clearing pending data. Verify joined selection opens the existing proposal editor directly. Run `npm --prefix app run e2e -- e2e/editor.spec.ts` after a fresh build; confirm only new return-flow assertions fail before implementation.
- [ ] Adapt selection popover proposal label and callback to access state; route personal-token signed-out proposal selection through Join and back to the captured hash, retaining the pending editor input in memory only. Clear pending state on cancel, navigation away, set mismatch and reload. Do not offer Worker return flow without verified membership. Text and Combined have no proposal number, so remove their unusable Comment selection action; proposal-page comments remain available and unchanged. Do not invent quoted-comment support or send users through sign-in to a dead end.
- [ ] Rebuild and rerun targeted tests; expect pass. Test that neither selection popover offers Comment and that proposal-page commenting remains available. Discoverable New proposal and its chooser remain separately pending per HANDOFF; do not introduce an incomplete chooser.

### Task 4: Admin presentation and final verification

**Files:** Modify `app/src/screens/Admin.svelte`; test `app/e2e/admin.spec.ts` if needed. Update `HANDOFF.md` with operator acceptance of contextual preview and precise slice evidence/remaining Worker prerequisite.

**Interfaces:** Preserve memory-only admin token, document selector, paste/file import, seed YAML, configuration checks, errors, reports, and existing `importDocText()`/`seed()` paths; no members table until its API exists.

- [ ] Add browser tests for token required, import validation including PDF refusal, seed validation, and retained form input after errors; verify existing document selection and file upload are labelled. Run targeted test; preserve existing passing behavior and confirm any new accessibility assertions fail before implementation.
- [ ] Restyle as one `h1`, `h2` sections separated by `--s-7`, shared fields and quiet buttons, readable notices and responsive layout; retain every existing control and its behavior. Use no fake member data. Show existing status results without reporting writes as completed before their API result.
- [ ] Run `npm --prefix app test`, `npm --prefix app run build`, `npm --prefix app run e2e`; record counts, build gzip sizes and any warnings. Run browser screenshots of Join and Admin plus changed selection surfaces at all six required viewport/theme combinations, paired with six `design.html` reference images; open every image, fix differences or report deliberate ones. Check keyboard, 360px overflow and reduced motion. Record paths and limitations in HANDOFF; request independent final review and resolve findings. Stop for operator review.
