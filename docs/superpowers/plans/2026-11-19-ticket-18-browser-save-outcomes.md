# Browser Save Outcomes Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans or superpowers:subagent-driven-development. Steps use checkboxes for tracking.

**Goal:** Give Proposal, Admin, comments, and Editor one browser write contract with read-only recovery.

**Architecture:** Add orchestration in `app/src/core/client.ts` around the existing version check, POST classification, and snapshot refresh. Screens handle the result and own draft lifecycle, focus, sign-out, and feedback.

**Tech stack:** TypeScript, Svelte, nanostores, Vitest, Playwright.

**Spec:** [SPEC.md §7 and §15](../../../SPEC.md) · [Ticket #18](https://github.com/LPOregon/librecanon/issues/18)

## Constraints

A failed preflight sends no POST. Preserve endpoint payloads, status and problem details, and existing sign-out handling. Each save attempt sends at most one POST. Record checks perform a snapshot read only and never infer success by matching draft text. Keep #17's accepted snapshot semantics. Preserve Editor's draft storage rules and comments' proposal-keyed in-memory state.

## Task 1 — Centralize the write contract and migrate Proposal actions and Admin

Modify `app/src/core/client.ts`, `app/src/core/client.test.ts`, `app/src/screens/Proposal.svelte`, `app/src/screens/Admin.svelte`, `app/e2e/proposal.spec.ts`, and `app/e2e/admin.spec.ts`.

- [ ] Add `saveWrite(request: () => Promise<Outcome>, onConfirmed?: (data: Record<string, unknown>) => void): Promise<SaveOutcome>`. First add client tests mocking the version loader and snapshot refresh. Assert call order and counts for incompatible, unavailable, and rejected version reads (zero POSTs and zero refreshes), refusal (one POST and zero refreshes with original refusal details), uncertain submission (one POST and zero refreshes), and confirmed save (one POST and one refresh whether refresh succeeds or fails). Assert confirmation callback runs exactly once before refresh for both confirmed outcomes and never otherwise. Keep existing `send` response-classification tests.
- [ ] Give `SaveOutcome` five discriminated cases using `kind`. Use `preflight-failed` with `message: string`, `refused` with `refusal: Refusal`, `uncertain`, and `saved` or `saved-refresh-failed` each with `data: Record<string, unknown>`. Reuse `ensureFresh`, `send` via the lazy request, and `refreshSnapshot`. Catch `WriteUncertain` only in the request phase. Let other preparation errors reach the screen's existing error handler. Classify only the snapshot read as a refresh failure.
- [ ] Migrate Proposal's `act` and Admin's `run` to `saveWrite`. Preserve refusal wording, Admin problem lists, sign-out behavior, Proposal's boolean contract, and Admin's confirmed response data and notices. Capture separate screen recovery states for an uncertain submission and a confirmed save with a failed refresh. Offer **Check the record** and **Retry refresh** respectively, and keep the relevant write controls disabled while the recovery is pending. Failed recovery leaves the action available. Successful recovery clears the block through the existing snapshot read and, for Admin, refills settings. Keep confirmed success feedback even when the first refresh fails.
- [ ] Add a Proposal action test for an uncertain write and an Admin settings test for a confirmed save followed by a failed read. Count POSTs through recovery and assert they stay at one. Make a recovery read fail before succeeding and assert the action remains available and Admin settings reflect the recovered snapshot.
- [ ] From `app/`, run `npx vitest run src/core/client.test.ts` and `npm run e2e -- e2e/proposal.spec.ts e2e/admin.spec.ts`. Require zero failures.

## Task 2 — Migrate comments and Editor

Modify `app/src/screens/Proposal.svelte`, `app/src/screens/Editor.svelte`, `app/src/core/state.ts`, `app/e2e/proposal.spec.ts`, and `app/e2e/editor.spec.ts`. Reuse Task 1's `saveWrite` and outcome cases.

- [ ] Use the confirmation callback to clear the posted comment and reset the Editor draft before refresh can change the active snapshot or draft key. In Editor, set the existing `accepted` guard before removing only the submitted draft key. Keep Editor's validation, change building, and original base and proposal revision checks in the lazy request, before `send`. A preparation error keeps the draft and uses existing feedback. Preserve comment focus and the existing sign-out handling in both screens.
- [ ] Store comment recovery mode beside its proposal-keyed draft so navigating away and back preserves the pending action. For an uncertain comment, retain the draft and release the send block only after a successful **Check the record**. For a confirmed comment whose refresh fails, leave the field cleared, report that the comment was saved, and offer **Retry refresh**. Recovery performs only the read and preserves any new text entered after confirmation.
- [ ] In Editor, an uncertain write leaves the draft and dialog open and offers **Check the record**. A confirmed write with a failed refresh leaves the dialog open, reports that the change was saved, and offers **Retry refresh** with Save disabled. Capture the existing close and new-proposal navigation behavior from the confirmed response before refreshing, and run it after a successful initial or recovery read. Keep the existing focus behavior.
- [ ] Extend the comment and Editor Playwright specs with uncertain and confirmed-refresh-failed cases. Assert retained drafts and zero additional POSTs for uncertainty, cleared submitted drafts after confirmation, accessible recovery actions, and Editor close or new-proposal navigation after a successful recovery read. In one comment case navigate away and back before checking the record. Retain existing refusal, sign-out, and successful-save tests.
- [ ] From `app/`, run `npm test`, `npm run build`, and `npm run e2e -- e2e/proposal.spec.ts e2e/admin.spec.ts e2e/editor.spec.ts`. Require zero failures. Check all four callers use the shared preflight and outcome logic and every recovery handler only reads the record.
