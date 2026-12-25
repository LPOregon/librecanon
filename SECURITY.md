# Security policy

## Reporting a vulnerability

Please report security problems privately through GitHub:
[Report a vulnerability](https://github.com/LPOregon/librecanon/security/advisories/new) (the repository's **Security** tab, then
**Report a vulnerability**). Don't open a public issue, pull request or discussion for a security problem.

Include what you found, how to reproduce it, and what an attacker could do with it. Never send real member email addresses,
access tokens or other secrets in a report.

## Supported versions

LibreCanon is pre-1.0. Fixes go into `main` and the next release; older releases are not patched. Instances with
automatic updates on (the default) install new releases on their own: 7 days after the site first sees one, 14 days if it changes the database, 48 hours if it is
marked a security fix (`SETUP.md`, Updating).

## Scope

The security and privacy contract is `SPEC.md` §20. Reports about the engine (the Worker, the updater, the browser app and the
setup tooling) are in scope. An organization's own Cloudflare account, Access policies and data belong to that organization.
