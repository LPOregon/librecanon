# LibreCanon

A workbench for committees that amend bylaws and party platforms. Members draft proposals, the committee discusses and decides them, and the chair publishes dated editions of the result.

## The problem

Amendments to a governing document usually travel as a shared document full of inline strikeouts. That hides which proposal changes what, whether two proposals change the same words, and what the text would say if a particular set of them passed together.

LibreCanon stores every proposal as a precise change to one base text. Any combination of proposals is computed on demand, so you can read the text as it would stand with the proposals you choose, see where they conflict, and see each one as a redline.

## What it does

- **Proposals and amendments** filed as exact edits to the adopted text, with reasons, comments, suggested wording and a revision history.
- **Combined** shows the text with the proposals you select made together, with conflicts side by side. It is a what-if view: it changes nothing for anyone else.
- **Decisions** recorded by the chair: how each item was decided (consensus, count, roll call or without objection), the order of the report, placement votes, minority reports.
- **Reports and Notice** built from the committee's recommended proposals (the Notice is the formal text of the proposed changes, as sent to delegates), with a checklist of what is left to settle before publishing. The interim report downloads as a Word document.
- **Editions**: fixed, dated Draft, Final and Supplement copies of the Report and Notice, each with a permanent link, printable and downloadable as Markdown, plain text or Word.
- **New term**: after a convention, import the officially published amended text and start the next cycle.
- **Backup and restore** of the whole record as one file, from the Admin page.

Members, chairs and admins never need a GitHub account. They sign in with an emailed code through Cloudflare Access. An instance can also be set to public, so it can be read without signing in.

## Run your own

An organization runs LibreCanon on its own Cloudflare account: one Worker (the server), one D1 database and Cloudflare Access. The Cloudflare free plan is enough for a committee, and no GitHub repository is needed. Follow [SETUP.md](SETUP.md): one command, `npx librecanon setup`, which needs only Node.js.

Organizations that want to review every change before deploying it can maintain a fork and manage their own release process.

This repository is the engine. The app holds no organization-specific values. `texts/birthday-party`, `seed/birthday-party-2027.yml` and `fixtures/birthday-party-2027` are a fictional party's public test fixtures, and `texts/lp-national` and its seed are public test fixtures too (the Libertarian Party's published national bylaws).

## Privacy and security

- Raw email addresses are never stored in the database, in backups, in git or in logs. A member is recorded only as a keyed fingerprint (HMAC-SHA-256) of their address.
- Proposal bodies and comments are never rendered as raw HTML, and the browser may connect to its own origin only (CSP `connect-src 'self'`).
- The full threat model and boundary invariants are in [`SPEC.md` §20](SPEC.md).
- To report a security problem, follow [SECURITY.md](SECURITY.md): privately, not in a public issue.

## Develop

The stack:

- **Server:** one Cloudflare Worker in TypeScript. It serves the static app and the `/api/*` endpoints, and Cloudflare D1 (SQLite) is its only database. A second, optional Worker only deploys new releases.
- **Sign-in:** Cloudflare Access, by emailed code. The Worker verifies the Access token itself on every request that needs a signed-in person; a public instance's read routes need none.
- **Browser:** Svelte 5 and TypeScript, built with Vite, with nanostores for state. Plain CSS and semantic HTML, no component library and no third-party browser requests.
- **Tests:** Vitest for the unit and Worker tests, Playwright for the end-to-end tests.
- **Tools:** Python scripts run with uv, for the bylaws importer and the release check.

Requires Node.js (CI uses 26) and uv.

```sh
npm --prefix app install
npm --prefix app run dev          # then open /design.html for the design reference
npm --prefix app test             # unit tests and the Worker tests on a local SQLite stand-in for D1
npm --prefix app run typecheck
npm --prefix app run build
npm --prefix app exec playwright install chromium   # once
npm --prefix app run e2e          # Playwright, against the built app: build first
uv run tools/test_bylaws2md.py
```

Read [`SPEC.md`](SPEC.md) before changing behaviour and [`docs/design/DESIGN.md`](docs/design/DESIGN.md) before changing a screen. The merge in `app/core/merge/merge.ts` is the only implementation of the merge, and its golden fixtures are never regenerated just to make a test pass. [`CONTRIBUTING.md`](CONTRIBUTING.md) has the rest, including the checks CI runs.

| Path                           | Holds                                                                                                                                                                                                         |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app/`                         | The Svelte 5 app (`core/` is framework-free), the Worker (`worker/`), the updater Worker (`updater/`), the `librecanon` setup CLI (`setup/`), the project website (`site/`) and the Playwright tests (`e2e/`) |
| `docs/`                        | End-user Help (`help/`), the design guide (`design/`) and the publishing notes                                                                                                                                |
| `texts/`, `seed/`, `fixtures/` | The fictional and test bylaws, their seeds and the golden merge fixtures                                                                                                                                      |
| `tools/`                       | The release check, the script for a throwaway test instance and the importer that turns `pdftotext` output of a bylaws PDF into Markdown                                                                      |
| `SPEC.md`                      | The specification: what the software does and why                                                                                                                                                             |

## License

The original author rejects the legitimacy of copyright as a property right. The code is released under a public-domain-equivalent license, so anyone may copy, modify, distribute, or commercially exploit it for any purpose, without attribution, permission, or compensation; acknowledgments are appreciated. See [Why you're wrong about intellectual property](https://c4sif.org/wrongaboutip/).

The license is the BSD Zero Clause License (0BSD). Data belongs to its organizations.
