# C1 compatible upgrade path

> **Historical proposal:** Working SPEC §§5/15 now reconcile legacy reads with v2-only builds and writes. Implementation is in progress; bootstrap and B/P probes are complete. Use `2026-11-15-session-recovery.md` for current scope, PAT retirement and rollout gates.

**Status:** Proposed; replaces the incompatible legacy refusal in the C1 draft. This is not implementation or rollout evidence.

**Goal:** Preserve readable legacy data while requiring explicit decision meaning before a new-format engine permits writes.

**Architecture:** Preserve v1 snapshots as a read-only legacy representation; classify statuses directly in the controlled configs and migrate them to v2 in a reviewed diff. New builders emit v2 only. Backend writes independently verify the current set config's format; browser state is not an authorization boundary. Member PAT mode is temporary code slated for deletion, not a supported migration target.

**Spec:** SPEC §§5, 7, 10, 13, 15, 20; `2026-11-14-broker-c1-decided-migration.md`; `handoff.md`.

## Conflict to resolve before implementation

SPEC §5 currently says an engine and configuration from either side of the migration refuse each other. SPEC §15 requires a newer reader to accept older formats and upgrade them. The old draft also rejects a v1 snapshot, contrary to §15. There is no safe automatic classification: roles, package and fold flags do not establish decision meaning. Treat legacy meaning as unknown, not false. The following path requires reconciling §5 with §15: a v2 reader can read v1, but must not silently convert unknown decision meaning into ordinary status or allow writes against it.

## Proposed contract

- A v1 snapshot loads and retains its version and original content. Its decision meaning is unknown, including for statuses whose old flags resemble decisions. Display status labels and recorded information without claiming decision or lock semantics. Block writes based on that snapshot and explain that migration is required; never ask the member to resubmit a potentially successful write.
- Classify every legacy status explicitly in a reviewed config diff, preserving all other keys, including unknown keys. The controlled sets require no generic migration tool or classification-file format. In v2 configs `decided` remains optional, with absent meaning false as specified.
- New builds require all configured sets to be v2 and produce a v2 snapshot and 2/2 manifest. Fail a legacy or mixed build with a specific migration message naming the unmigrated sets, leaving the previous deployment available. Clarify how this build restriction relates to §15's general legacy-config reading requirement before implementation.
- Refuse future or malformed versions; the existing v1 bridge refuses v2 configs before an older engine can deploy them. Both snapshot builders and `version.json` agree on the deployed snapshot and config versions. Before every write, compare deployed versions and engine to the running app and the loaded snapshot; a v1 snapshot paired with a 2/2 manifest remains ineligible. Distinguish legacy migration required from the reload banner and preserve drafts. Use the same guard for PAT while that code remains reachable; add no PAT-specific upgrade feature. The Worker independently validates current configuration for direct API calls. No inference from reservation, package, carry or fold flags.
- Migrate the repository's two sets and fixtures together, preserving their text and existing reservations. Use the status mapping in the C1 draft as a proposed fixture mapping, not as a general migration rule. Verify that each mapping is authorized before committing it as data.

## Implementation and verification sequence

1. Reconcile SPEC §§5 and 15 and update the C1 draft to this contract. Review the migration representation, mixed-version behavior and fixture classifications before implementation.
2. Add failing tests for v1 snapshots, v1/v2 and mixed configs, malformed/future versions (including malformed snapshot versions), unknown legacy meaning, reviewed classifications, preservation of unknown config keys and refusal of writes from legacy or stale data. Cover both Python and TypeScript readers, Worker writes, local and API builders, and browser write guards.
3. Implement read compatibility and independent write refusal. Migrate both set configs and status types; update chip classification only for v2 semantics. Verify older snapshots remain readable and no action treats unknown as a decision or a safe unlocked state.
4. Run Python config/merge suites, app unit tests, typecheck, build, Worker dry runs and affected browser tests. Independently review for unclassified statuses, role inference, stale-write bypasses and mixed-version output. Record actual evidence before any sandbox deployment.
5. Proceed with verified caller identity and role projection, then member UI wiring only when corresponding broker endpoints, exact-wording locks, trusted last-editor checks, coordinated writes and targeted read-back are implemented and verified. PAT retirement requires complete member workflows and sandbox evidence; a role projection alone does not meet that gate. UI slice 10a remains outside this session.

The operator stages, commits and pushes engine changes. The existing UI guide requires a reviewed plan for an unapproved UI slice and visual verification after implementation.

Independent Sol review (2026-11-15): confirmed the §5/§15 conflict and the read-only legacy approach. After clarification that there are no users and PAT member mode will be deleted, Sol recommended direct config migration, no generic migration machinery, v2-only new builds and a shared temporary write guard. Assumes no independent instances needing bespoke migration. Review was read-only and did not verify implementation.

Independent implementation review: before rollout, close existing gaps in release-specific engine identifiers and focus-triggered freshness checks, and enforce the guard on every reachable PAT mutation entry point. Quiesce old PAT clients before migrating sandbox configs and keep them quiesced until the v2 deployment succeeds: an already-running v1 client checks the old deployment manifest, not the repository's new config. An old snapshot paired with a current v2 manifest requires reload; a current engine paired with a legacy 1/1 manifest requires migration.
