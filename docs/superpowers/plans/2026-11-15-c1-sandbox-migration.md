# C1 sandbox migration preparation

**Status:** Prepared, not applied. Target: private `LPOregon/librecanon-sandbox` only. Sandbox baseline `2b071692e7ae52e948aa3a8174269433bb93acd9`; engine pin `5e1b89ea2bab3a32e1cd041905288ef8b8e0820d`. The latest observed successful deployment was run `43748665944`. The in-progress and queued lists were empty on 2026-11-15 at preparation; recheck before mutation.

**Patch:** `2026-11-15-c1-sandbox-migration.patch`. It applies cleanly to the observed baseline. It changes only both set configs, the engine pin to `4025f2aff54d46873bacc40ea4061684ac31cafb`, and deployment concurrency to `queue: max`. The config diff matches the reviewed engine configs exactly; all unrelated values and roles remain. Recheck main SHA, each target file and engine commit before applying; regenerate if they drift.

The engine's own `.github/workflows/deploy.yml` has a separate local `queue: max` change. The operator stages, commits and pushes it. It is not part of the sandbox patch and does not alter the planned `4025f2a` sandbox pin: the sandbox uses its own workflow.

**Checkout test:** A local instance Git repository with a different HEAD and a nested engine checkout at `4025f2a` reproduced the sandbox's checkout shape. Both Vite-built client and API-builder artifacts contained the engine SHA and not the instance SHA. Build and typecheck passed. This is local layout evidence, not a deployed artifact check.

**Concurrency:** GitHub Actions `queue: max` retains up to 100 pending runs, rather than replacing the pending run. It must not be combined with `cancel-in-progress: true`; run ordering by dispatch time is not guaranteed. Existing runs created under the old workflow may still cancel each other, so begin only after the current deployment queue is drained and writers are paused. See [GitHub Actions concurrency](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#concurrency).

## Execution and recovery

1. Close every writing client and stop independent sandbox writes and workflow-triggering activity. Keep the no-write window through successful verification or verified rollback. Obtain confirmation that this has happened; permission to pause is not proof that clients have stopped.
2. Recheck sandbox main and remote engine SHA; confirm no active or queued sandbox workflow runs. If any target differs, stop and refresh the patch. Capture the baseline workflow/config blobs and deployment identifiers without publishing private records.
3. Apply the patch atomically as one reviewed sandbox commit/PR. Never deploy the v2 configs with an unguarded old engine. The existing compatibility bridge refuses v2 rather than silently accepting it, but old PAT clients can bypass the Worker; quiescence covers that gap.
4. Observe the actual run and artifact provenance. A build failure leaves the last successful deployment in place; keep the no-write window. A queued older event may run with its own workflow version: wait until all runs settle and verify the final deployment, not merely a single successful run.
5. Through a real, authorized Access session, read `/data/version.json` and `/data/snapshot.json` without recording private bodies. Require engine `4025f2aff54d46873bacc40ea4061684ac31cafb`, snapshot/config formats 2/2, snapshot v2, both sets and `private, no-store`. Check anonymous data paths remain non-200. Verify decided-status refusal with an authorized chair without creating records; prove legacy-config refusal using the local test fixture, never by temporarily downgrading shared config.
6. On failure, stop writes and inspect the exact state. If target files are unchanged since migration, apply this patch in reverse to restore both v1 configs and the bridge pin in one commit; verify the restored deployment and 1/1 manifest before reopening writes. If files drifted or writes occurred, preserve evidence and make a reviewed recovery diff instead of blindly reverting. Restoring the workflow's previous cancellation behavior is not necessary for data recovery; retain `queue: max` if doing so does not conflict with the verified baseline.
7. Record sandbox commit, run IDs, sanitized checks, recovery if any and the time the write window ends. Reopen writes only after a fresh tab reads the verified deployment. Live member workflows, targeted read-back and App last-editor enforcement remain separate work.

**Outstanding:** Migration applied and verified 2026-11-15 (see Execution record below); no-write window ended, writes reopened. The operator explicitly approved v1 reads and config migration before 1.0; this is a deliberate sandbox test, not the unattended release process.

## Execution record (2026-11-15)

- PR #29 (`deploy/engine-4025f2a-c1` → `main`), merged as `bfd8b92`. Scope matched the patch exactly (3 files, +13/−13). Branch deleted after verification.
- Pre-merge PR-open run `43756556095` failed closed: old engine refused the v2 config (`texts/lpo/config.yml v2 is newer than this engine reads (v1): upgrade the engine`); nothing deployed.
- Post-merge push run `43756566912` and PR-close run `43756567078` both succeeded; queue drained with no active/queued runs.
- Live verification through a real, authorized Access session (operator): `/data/version.json` engine `4025f2aff54d46873bacc40ea4061684ac31cafb`, formats 2/2, `private, no-store`; `/data/snapshot.json` v2 with both sets; anonymous GETs of both paths 302 to the Access login with no-store (confirmed independently and by operator); chair `without_objection` probe on #15 → 400 `{error:'bad-request'}` with #15 unchanged (0 comments, labels intact).
- No-write window ended after verification; writes reopened.
