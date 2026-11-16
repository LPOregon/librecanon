# Repository review handoff — 2026-11-15

> **Update (completed 2026-11-15):** Phases 3–6, offline test/build verification, and the remaining non-PAT whole-repo correctness/architecture sweep are now **complete**. Read the finished synthesis at [`docs/reviews/2026-11-15-repository-review.md`](2026-11-15-repository-review.md) and the durable schema-validated security-audit bundle at `~/security-audit-skill/bylaws/run-1`. Main `HANDOFF.md` and all tracked product files remain unchanged (`ecd21c2679f300f9f78cae0c0d67a9932a8635f4`). Historical handoff state preserved below for provenance.

## Scope and baseline

- Review baseline: `ecd21c2679f300f9f78cae0c0d67a9932a8635f4`.
- Authorities: `SPEC.md` governs behavior/security; `docs/design/DESIGN.md` presentation; `HANDOFF.md` built/verified/planned status. Preserve explicit future requirements and accepted-risk conditions.
- Priorities: correctness, data integrity, security, test gaps. Accessibility deprioritized.
- **Member PAT mode is being deleted soon.** HANDOFF already says this; user reaffirmed it twice. PAT-only Editor defects belong retirement notes, not primary remediation. Admin's separate memory-token path remains in scope.
- Review only; no product fixes, staging, commits, pushes, deployments, provider calls or dependency installs authorized/performed in this run.
- Worktree was clean initially. Repository additions are review plan and this separate handoff; all audit artifacts are external.

Plan: `docs/superpowers/plans/2026-11-15-repository-review.md`.

## External run directory

`/private/var/folders/hn/t3k7mm4n4sg7qlhtvj950rch0000gn/T/librecanon-review-20261115-ecd21c2/run-1`

Read `review-progress.md`, `run-metadata.json`, `architecture.md`, `requirements-evidence.md`, then `coverage-ledger.json`. Temporary-directory artifacts must remain available when handing this to another agent; this document preserves the main findings and next steps if they disappear.

## Completed work

Four reconnaissance reviewers mapped product, authority, input/output surfaces, and execution limits. Seven focused hunters inspected Worker operations, reader/rendering, deployment/tools, browser/storage/exports, resource work, Python build resolution and App setup. Separate source reviewers challenged Editor leads and shared/Admin correctness leads. Two post-wave critics and a distinct final critic assessed coverage.

Ledger: **19 units: 13 covered, 3 candidate, 3 blocked**. Four security candidates attach to three candidate units. Source checks include owned paths/invariants; both seeded and updated ledgers passed the skill validator. Final critic returned `missing_units=[]`, `reassign_ids=[]`, `stop=true`. That closes this source-coverage sweep, not the review or runtime assurance.

No compatible prior security ledger/findings existed. Older `threat-model/2026-11-11-deep-web*` reports are partial design analyses, not current assurance. Durable decisions are in SPEC §20/HANDOFF.

**No target tests, builds, browser runs, fixtures or live checks ran.** The security-audit skill requires complete OS-enforced network/environment/filesystem/resource isolation; strict memory/disk/process limits and isolated networking were not established on this macOS host. Only trusted external orchestration/JSON validators and read-only source commands ran. Tests inspected are assertions, not fresh passes. Existing build output has unverified freshness.

## Next required work

Independent security candidate validation has **not begun**. Final security-record verification has **not begun**. `findings.json` is intentionally empty until independent decisions exist; it does not mean no issues were found. Current security candidates remain only in `security-candidates.json` and the ledger. Interim reports explicitly disclose incompleteness.

1. Read the security-audit skill and relevant validation/reporting instructions. Resume from Phase 3; no new hunting wave is currently required by the final coverage critic.
2. Independently challenge each of the four candidates with a fresh verifier. Prepared `prompt-verify-1.md` through `prompt-verify-4.md` include candidate, linked checks, architecture, promotion constraints and exact schema. Their assigned scratch roots already exist. Do not reuse a hunter as its own verifier.
3. Keep verdicts `needs_validation` unless execution establishes the full result under required isolation; reject source-refuted or impact-free claims. No severity for unvalidated candidates. No live probes or real credentials.
4. Parent consolidates valid decision objects, adds independently owned source checks to linked units, writes schema-valid `findings.json`, then validates findings and ledger. Every candidate needs a disposition; preserve rejected records.
5. Standard profile requires a separate fresh final-record verifier for every retained confirmed/needs-validation record. Material replacements need another independent check. Phase 3 and Phase 5 are distinct in this profile.
6. Produce final broad review plus security reports and exact coverage/limits; retain general source correctness separately from security verdicts, known backlog, documentation contradictions and deployment unknowns. Recheck product source unchanged and update plan/progress/metadata. Do not claim runtime readiness.

No explicit agent/token budget was set. Sixteen agents were invoked in this run; all have returned or were interrupted after their structured result was saved. There is no remaining live subagent work to collect.

## Four unvalidated security candidates

Prepared verifier ordering is lexicographic by fingerprint:

1. `app/worker/index.ts:private-data-raw-path-assets-handoff`: literal `/data/` guard versus provider asset decoding/routing for encoded aliases. Missing fact: actual pinned Cloudflare normalization/routing. Source: `app/worker/index.ts:70-91`, generated/private Wrangler routing and private-data tests. Do not call this a demonstrated private-data leak.
2. `tools/create_github_app.py:unauthenticated-setup-state-credential-binding`: root page exposes callback state to whoever reaches the loopback listener; matching state plus a conversion code reaches Worker secret installation. Missing facts: GitHub binding of a code from another manifest/principal, distinct local-user reachability, and separate browser-origin/local-network conditions. Wrong App credentials alone grant no repo authority without installation. Same-user malware is not privilege gain. Do not reduce this to a missing-Host-header finding.
3. `worker/proposeNew/hyphenated-imported-id-truncation`: existing `5-alt.a1-zzz` becomes `5` through `.split('-')[0]`; another amendment to preserved parent `5-alt` can reuse `5-alt.a1` with an earlier-sorting slug. Source: `app/worker/proposals.ts:394-434`, `core/proposalRecord.ts:94`; SPEC explicitly preserves `5-alt`. Needs a bounded fixture, not a live write.
4. `worker/proposeNew/slug-dependent-id-claim`: concurrent Zzz then Aaa creators can both pass lexicographic branch ownership checks for one working ID. Distinct slugged Git refs do not atomically reserve the ID. Source: `app/worker/proposals.ts:394-465`; ID-based page lookup is `Proposal.svelte:27`. Existing tests cover already-visible competing refs, not this interleaving. Needs a deterministic mocked schedule.

These are **candidates**, not final findings. Verifiers must reread strongest controls and test assumptions; preserve fingerprints across verdict changes.

## Shared/Admin correctness observations

Independent source challenge is saved at `agents/verify_correctness/scratch/result.json`. No runtime reproduction was performed. The following five leads survived that challenge:

- **Mutable adopted bases:** `core/read.ts:214-230` reads config/documents at mutable `main`, while `computeChainEdits:388` compares it later. Two document reads can span commits; main advancing to include a proposal before compare can yield no edits relative to an older stored base. Not every concurrent update corrupts output. Pin one main commit per full/targeted read and test both schedules; include added request in Worker budgeting.
- **Comment display loses text:** `core/harness.ts:178-187` keeps only first quoted line and strips every body blockquote line, though Worker builds multiline quotes. GitHub originals remain intact. Parse the whole leading generated quote block only; round-trip multiline/blank-line quote plus body blockquote through shared and targeted reads.
- **Blank choices collide:** `Combine.svelte:92-106` flattens proposal-scoped definitions/picks by bare name; `:155/:293` substitute globally. Two valid proposals can both define `X`; no global uniqueness invariant exists. Preserve proposal/name identity through provenance, rendering and export. Test disjoint proposals with different X labels/candidates/URL values, including different documents.
- **Conflicted clean exports remain enabled:** `Combine.svelte:446-447/:642-645` exposes download/copy with conflicts; `:293` replaces the entire conflicted document with a placeholder. SPEC §6 requires clean exports disabled. Guard actions and handlers; test disabled state, no download/clipboard mutation and recovery after removing conflict.
- **Retained Admin seed fails/strands branch:** `Admin.svelte:148-155` updates an inherited existing document without blob SHA. Retry skips the created branch at `:128-133`. Ref/PR responses are also unchecked and PR success is recorded unconditionally (`:149/:157-171`), but that false-success path is usually masked by the earlier missing-SHA failure. Reject mixed-document input for the specified one-document Admin subset; preserve input/partial state and test actual seed success plus refused ref/PR and retry.

Worker ID allocation roots above are also important correctness leads, but await their required independent security/source challenge. Do not invest in retiring PAT Editor fixes unless migration reuses their unsafe code. `correctness-candidates.json` retains PAT notes and additional lower-priority leads.

## Rejected/qualified leads and scope cautions

- **Reader 404 skip claim was not confirmed as an implementation bug.** SPEC §7:804-805 explicitly fails other HTTP statuses; §15:1845-1847 isolates invalid/newer proposal blocks; existing test expects compare 404 failure. SPEC §20's broader “unreadable proposal skipped” wording needs clarification before behavior changes.
- Withdrawal filtering before ancestry closure can reinsert a withdrawn parent. Source supports this, but descendant wording/policy needs a decision; lower priority, not an unconditional family-withdrawal fix.
- Full/targeted ancestry classification differs; preserve this as parity/test follow-up unless independently established as a concrete defect. Notice print using interactive picks is similarly a policy/test note, not a proved decision mutation.
- Prototype assignment exists in URL parsing, but no meaningful additional security gadget was established. Do not report prototype mutation alone as a vulnerability.
- Resource units: full buffering precedes actual-size check; UTF-16 length differs from bytes. JWT/current membership precede body consumption. JWKS work is bounded per request (at most two fetches), but lacks refresh coalescing. No shared-availability impact demonstrated; units blocked on actual provider/runtime limits.
- Python unit: unversioned inline PyYAML and unbound uv version are reproducibility hardening. No attacker package control established. Actual resolver/artifact identity and non-vendored action defaults remain blocked.
- C2/C3 decisions/locks, coordinated writes, remaining Worker endpoints, member sync, editions/new term/help/setup milestones remain explicit planned scope. Existing historical green counts, sandbox probes and accepted risks are not fresh verification.
- Engine workflow intentionally builds local seeded snapshot; real sandbox workflow is outside target. Do not report this known engine/demo distinction as a new deployment leak.
- Main HANDOFF has stale “Slice4 uncommitted” and “no screen calls reader” statements. Do not edit it as part of this review handoff without a separate requested cleanup.

## Artifact handling

Agent-authored source-review results live under `agents/<id>/scratch/`; no target execution artifacts were created/promoted. Shared files belong to parent. Do not rerun `prepare-review.py` or `prepare-wave2.py`: they seed/overwrite ledger state. Do not rerun consolidation scripts after adding verifier evidence. `prepare-verifiers.py` only prepares prompts, but rerunning may overwrite them; read existing prompts first.

Use existing `review-progress.md` as phase log. `REPORT.md`, `FINDINGS-DETAIL.md` and `NEEDS-VALIDATION.md` are interim incomplete-run disclosures, not completed audit verdicts. Final checks must validate JSON records/ledger, source references and unchanged product baseline. Current user asked to stop, so this turn performs no additional delegation or audit investigation.
