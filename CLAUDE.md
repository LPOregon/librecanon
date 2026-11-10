# Bylaws Broker

Bylaws amendment workbench: proposals are git branches + PRs; a static React app on GitHub
Pages combines selected proposals and shows redlines. **Read SPEC.md before changing anything.**

This repo is the **engine** (SPEC.md §15): many organizations run it from their own instance
repos. Keep the app free of LPO-specific values; LPO data here (`texts/lpo`, `seed/`) is the
first test instance and moves to LPO's own repo (`LPOregon/lpo-bylaws`) at 1.0. `texts/lp-national`
and its seed are a test fixture only (SPEC.md §17). License: CC0-1.0.

## Ground truth

- `tools/check_seed.py` is the reference merge. The TypeScript merge must match
  `fixtures/lpo-2027/combos.json` exactly. If you change merge rules, change the Python
  first, regenerate fixtures, and update SPEC.md §6.
- `texts/<set>/<file>.md` (the `documents:` in `config.yml`) is the adopted text. Never hand-edit it; it changes by import
  (`tools/bylaws2md.py` + word-count verification) or by merging an adopted package.
- One sentence per line in all bylaws text (SPEC.md §4).

## Commands

```sh
# tools carry PEP 723 metadata: `uv run` supplies pyyaml
uv run tools/check_seed.py seed/lpo-2027.yml texts/lpo --fixtures fixtures/lpo-2027
uv run tools/check_seed.py seed/lp-national-2026-test.yml texts/lp-national --fixtures fixtures/lp-national-2026
uv run tools/test_merge.py
# app
npm --prefix app install
npm --prefix app run dev
npm --prefix app test
npm --prefix app run typecheck
```

## Constraints

- No backend, no database. Viewers read `data/snapshot.json`; only members who joined (passphrase) or the admin call the API.
- `access/<set>.json` holds an encrypted token; never log or render the decrypted token.
- Never render raw HTML from PR bodies or comments.
- The Pages workflow uses `pull_request_target`; it must never check out PR code.
- Pure logic goes in `app/src/core/`; core modules never import React (screens may import core, never the reverse). Applies to new code; existing pure modules stay where they are until a task moves them.
- Framework-neutral core. Core stays plain TypeScript: merge, rebase, diff, the sentence
  splitter, parsers, the snapshot builder, the GitHub client and passphrase handling live in
  `app/src/core/` and never import React. App state lives outside React (a framework-neutral
  store such as nanostores, not Redux or React-context-heavy patterns), so selection,
  joined-member and rate-limit state survive a framework move unchanged.
- No React-only component libraries (MUI, Chakra and the like). Plain CSS and semantic HTML.
- Markdown rendering behind one component: a single wrapper owns the no-raw-HTML rule, so only
  it changes if the framework changes.
- Playwright end-to-end tests (the docs-video scripts, SPEC §18) are the migration safety net:
  they test through the browser and pass regardless of framework.
