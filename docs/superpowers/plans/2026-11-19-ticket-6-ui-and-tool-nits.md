# Ticket 6 UI and Python Tool Nits Plan

**Goal** Fix the surviving UI and Python tool defects from [Ticket 6](https://github.com/LPOregon/librecanon/issues/6) and the [repository review](../../reviews/2026-11-15-repository-review.md) §3.4, §4.8, §5.

Run app commands from `app/`. The issue's line numbers are stale (#17 and #18 landed since), so locate by symbol.

### Already done, so verify and drop

- [ ] Item 6 (`/401/` substring): `grep -rn "/401/" app/src` finds nothing, and `core/client.ts:36,42` already matches `response.status === 401`. Confirm Proposal.svelte has no message-text 401 check, then record this on the issue as met by #18.
- [ ] Item 8, 429 branch: `App.svelte` has no "Slowing down for a minute" copy, only offline and generic failure. Test those two plus Retry. Decided (Opus review): no 429 branch. The engine never sends one for the snapshot (the D1 pivot removed the GitHub rate-limit screen), so the item is obsolete. Fix the two doc lines that still describe it: `SPEC.md` ("offline and rate-limit states") and `docs/design/DESIGN.md` ("Offline and rate-limit states use the same block").

### Task 1: Python tools

- [ ] `tools/bylaws2md.py`: build the front matter with `json.dumps(value)` for title, source and adopted (a JSON string is valid YAML). Drop the redundant `and line.strip()` on the PAGENUM line. Add a test that round-trips a title containing `: ` and `"` through `yaml.safe_load`.
- [ ] `tools/test_config.py`: add the PEP 723 header with `dependencies = ["pyyaml"]`.
- [ ] `tools/build_snapshot_local.py`: replace `yaml.safe_load(open(...))` with a `with open(...)` block.
- [ ] Verify: `uv run tools/test_config.py` (7/7, no warnings), `uv run -W error tools/build_snapshot_local.py` where it runs standalone, and `uv run tools/test_merge.py`.

### Task 2: Relative comment time

- [ ] `core/format.ts`: add `fmtRelative(iso, now = Date.now())` (minutes, hours, days, falling back to `fmtDate` from 7 days on, per DESIGN §10; a few minutes of clock skew counts as "just now") and `fmtDateTime(iso)` for the `title`. Unit tests in `format.test.ts` with a fixed `now`, plus invalid input passthrough.
- [ ] `Proposal.svelte:396`: `<time datetime={c.createdAt} title={fmtDateTime(c.createdAt)}>{fmtRelative(c.createdAt)}</time>`.

### Task 3: Status sheet reset

- [ ] `Proposal.svelte`: `openStatus()` clears `stId`, `stNote`, `stDate`, `stBallot`, `stYes`, `stNo` and `stAbs` every time the sheet opens, so every close path (cancel, success, backdrop, Escape) is covered. Reset on open, not on close, because the submit closes the sheet before its write reads the fields. A refused or uncertain write keeps the draft for the next open (`keepStatusDraft`). `openRelease()` clears `relNote` the same way.
- [ ] `proposal.spec.ts`: type into the sheet, Cancel, reopen and expect defaults. Repeat after a successful submit.

### Task 4: Comment and E2E gaps

- [ ] `state.ts:1`: the header already says `$atom`, so the React comment is gone. Confirm and note that on the issue.
- [ ] `components.spec.ts`: offline and generic snapshot failure with Retry. The version-notice banner for both strings ("requires migration" and "newer version"), driven by intercepting `version.json` and firing a window `focus`. `librecanon/return` restore through `sessionStorage` after load.
- [ ] `proposal.spec.ts`: hold the POST of "Mark under consideration" open, force-enable the button and click again, and assert one POST plus the "Wait for the last change" message.

### Final verification

- [ ] `npm test`, `npm run typecheck`, `npm run build`, then `npm run e2e -- e2e/proposal.spec.ts e2e/components.spec.ts`. Kill stale `vite preview` first.
- [ ] Opus read-only review of the diff per the ticket workflow, fix every finding, nits included.
