# Handoff — bylaws-broker, end of day

Everything below is committed on `main` (tip: `797c927`). Branch
`svelte-migration` is fully merged and can be deleted. Tree clean, all suites
green at close: `tsc` 0, 167 unit, 16 e2e, fixtures byte-identical,
bundle 81.9 KB gz (target 100 KB).

## What shipped this session
- React 19 → Svelte 5 port (steps 1–7 + cleanup), nanostores state, Playwright net.
- SPEC §20 threat model; §2 Slow-devices softened to a 100 KB target; §8 balance rule.
- Cloudflare direction: Pages + Access instead of GitHub Pages (private by
  default); Worker cron dispatches `workflow_dispatch`/`repository_dispatch`
  into Actions (scheduled Actions are flaky; heavy work stays on Actions).
- `visibility: public | private` in broker.yml (+ `redacted` reserved, then
  built: `--redact-authors` builder flag + test, names → "Committee member").
- Admin › Visibility: manage the Access app (member emails) from the UI with a
  memory-only Cloudflare token (`core/cloudflare.ts`, mocked e2e).
- Design tokens (oklch, measured AA), per-screen styles, dark + 360px e2e.
- 404: Nolan photo tribute (CC BY-SA, credited).

## Waiting on the human / outside world (nothing local can advance these)
1. Phone + projector review (Proposals, Combine), dark-mode glance.
2. Cloudflare: create Pages project + Access app, add `CLOUDFLARE_API_TOKEN`,
   `CLOUDFLARE_ACCOUNT_ID`, worker `GH_TOKEN`; point worker `TARGETS` at the
   real org/repo. First Actions run is the end-to-end proof.
3. The Access API shapes are doc-verified + mocked only — re-check field names
   against the live API on first real use (`core/cloudflare.ts` says so too).

## Next work (all local-testable when asked for)
- M3 editions, M4 reconciliation, `SETUP.md`, 1.0 instance split.
- Worker-broker identity (the only path to dropping the passphrase).
- Second design pass on Combine/Proposal/Admin if the showcase bar rises.

## Traps for the next session (learned the hard way)
- Svelte `{@const x = $store}` does NOT subscribe; use `$derived($store)` or
  templates go stale with zero errors. (Broke Combine routing once.)
- `npm run typecheck | tail` masks failures — always check the real exit code
  (`set -o pipefail`). A masked failure once shipped a broken main.ts import.
- vite preview holds its port; kill the service before Playwright runs.
- `pull_request_target` workflows must pin `ref: main` — never check out PR code.
- CSP allowlist lives in three places: `app/index.html`, SPEC §10, SPEC §20.
- Test commands: `npm test` (snapshot + vitest), `npx playwright test`.
