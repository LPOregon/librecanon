# Broker format compatibility bootstrap evidence

Implemented by Terra on 2026-11-15 against `438ae29`; operator committed and pushed implementation at `78bcca5`. No external writes or deployment. Independent review found and prompted correction of malformed-YAML source disclosure; scoped re-review confirmed I1 resolved and work ready within scope, with minor M1 deferred.

## Result

TS reader, Worker lookup/creation and Python seed/snapshot boundaries reject unsupported set config versions before document or reference processing. Missing config `v` remains v1. Diagnostics omit config source, including malformed YAML and Python exception chains. Any unsupported set fails the whole snapshot/lookup.

Both generators emit engine `0.0.0-local` and snapshot1/config1. Browser writes require exact engine and both format matches; a missing config version requires reload and preserves draft arguments. Snapshot reading retains its existing at-or-below predicate. Config/snapshot formats remain v1; no status, role or identity migration.

## Verification

All commands exited 0 after the disclosure fix:

- `uv run --with pyyaml python tools/test_config.py`: 3 tests.
- `uv run tools/test_merge.py`: 12 tests.
- `npm --prefix app test`: 388 tests across 26 files.
- `npm --prefix app run typecheck` and `npm --prefix app run build`: passed.
- From `app/`, `npx wrangler deploy --dry-run --outdir /private/tmp/librecanon-broker-format-bootstrap`: bundle 173.34 KiB, gzip 37.70 KiB; no deployment.
- `git diff --check`: passed.

Tests observed failing before implementation, including guard-removal checks. Disclosure regressions observed raw parser errors before correction and verify safe messages, Python traceback suppression and no downstream reads/mutations. Generated local snapshot retains both seeded sets and v1; generated manifest has snapshot1/config1. API generator inspected, typechecked and bundled; not executed against live GitHub. Browser e2e not rerun for this core-only slice. Existing Svelte warnings and Python unclosed-file ResourceWarnings remain.

Detailed logs: `/private/tmp/broker-fix-final-{config,merge,test,typecheck,build,wrangler}.log`. Implementation report: `/private/tmp/broker-bootstrap-implementation-report.md`. Independent review: `/private/tmp/broker-bootstrap-review.md`. Plan ledger retained under `.superpowers/sdd/2026-11-14-broker-format-compatibility-bootstrap/`.

## Rulings and limits

- Existing checkout and unstaged diff retained per operator policy; no per-task commit history. `save.ts` received a required type-only manifest cast update beyond the original file list; no behavior extension there.
- Minor M1 deferred: current v1/v2 read predicate test cannot catch replacing `<=` with equality. Predicate unchanged; add positive older-version coverage with a future version bump. Current highest supported format is v1, so no legitimate older positive version exists.
- Live sandbox B/P behavior, membership/role probes and deployment remain unverified; a local bundle is insufficient rollout evidence.
- Full config schemas/status semantics, general snapshot/null-manifest validation, C1 decisions/locks, browser role projection and atomic output replacement on I/O failure remain outside this bounded bridge. Existing behavior is preserved; this slice makes no new assurance about those paths.

## Next

Implementation committed and pushed at `78bcca5`. Next authorize sandbox engine pin/deployment and B/P/bridge probes from the implementation plan. Keep sandbox configs at v1. Revise C1 with an explicit compatible upgrade path before migration implementation; current C1 draft remains unapproved.
