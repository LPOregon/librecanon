# Setting up a LibreCanon instance

LibreCanon runs on **your own Cloudflare account**: one Worker, one D1 database and Cloudflare Access for sign-in. Nothing here needs GitHub. Cloudflare's free plan is enough for a committee.

This guide is shipped inside the release archive you downloaded (`librecanon-<version>.tar.gz`, with its `SHA256SUMS`). Check the sum (optionally also the build provenance a release carries, which needs the GitHub CLI signed in to any account: `gh attestation verify librecanon-<version>.tar.gz --repo <owner>/<repo>`, naming the repository you downloaded the release from), unpack it, and run everything from the unpacked folder.

## Before you start

- **A Cloudflare account used for nothing else**, with Zero Trust enabled (the Free plan is fine).
- **Two operators.** Give the account a second administrator. If the only person with access leaves, the Worker, the database and its secrets go with the account. A **solo operator** (one personal account) has no second pair of eyes and no succession: export the backup (below) at every edition, not only at a new term, and keep it outside Cloudflare.
- **Node.js** (the current LTS; for `wrangler`, which the script installs into the unpacked folder) and **[uv](https://docs.astral.sh/uv/)**.
- **A workers.dev subdomain.** On a new account, open Workers & Pages in the dashboard once and choose one; the script cannot.
- **Keep secrets out of your shell history:** wherever this guide says to export a token, key or address, `read -rs NAME; export NAME` does it without writing the value down.
- **An account API token named `librecanon-<org>-setup`** (Cloudflare dashboard › Manage account › Account API tokens › Create Token; you need to be a Super Administrator or hold API Token Provisioning) with the **Workers** product's **Admin** role (all Workers: creating the Worker needs it) and these **account** permissions: *D1: Edit*, *Access: Apps and Policies: Edit*, *Access: Organizations, Identity Providers, and Groups: Edit*. Do not use the legacy *Workers Scripts* permission. Export it as `CLOUDFLARE_API_TOKEN`, and `export CLOUDFLARE_ACCOUNT_ID=...` (shown on the account's overview page). Set an expiry and delete the token when setup is done.
- **A second, narrower account API token named `librecanon-<org>-worker`** with only the account permission *Access: Policies: Edit* (not *Apps and Policies*: this one cannot change the applications). The Worker uses it to keep the sign-in list in step with the roster. Export it as `CF_ACCESS_TOKEN` before step 2 (without it the Worker cannot change who may sign in, and roster changes are refused).
- A short lowercase name for the instance (`--org`), for example `mycommittee`.
- The first admin's email address. Steps 2 and 3 ask for it; exporting `MEMBER_EMAIL` answers both (unset it afterwards).

## The three steps

Each command is safe to repeat.

```sh
uv run setup_instance.py database --org mycommittee
uv run setup_instance.py secrets  --org mycommittee --admin-name "Pat Admin"
uv run setup_instance.py access   --org mycommittee
uv run setup_instance.py check    --org mycommittee
```

1. **database** creates the D1 database `librecanon-mycommittee`, applies the schema and writes `wrangler.mycommittee.toml`.
2. **secrets** deploys the site, sets `FINGERPRINT_KEY` and adds the first admin (the email address is turned into a fingerprint and is never stored there). The key is shown **once**:
   - store it where the organization controls it, **apart from every backup archive**;
   - the archive never contains it, and without it every member's address must be entered again;
   - the script never replaces a key that already exists. To run this step again, enter your stored copy with `read -rs FINGERPRINT_KEY; export FINGERPRINT_KEY`; the script checks it and the address against the roster and refuses if they match nobody (`--new-admin` adds a person who is not on it yet).
3. **access** creates the Cloudflare Access application with emailed one-time codes (turning One-time PIN on for the account if needed), and one sign-in policy for this instance only. Then it redeploys.

`check` lists what is set and what is missing, then the instance's address. Fix every `MISSING`, then sign in there with the admin's email.

**If the instance already has members and an Access setup made by hand:**

1. The Worker and D1 database must already be called `librecanon-<org>` (a database cannot be renamed: any other name gets a new, empty one). Name the application `librecanon-<org>` and its one reusable sign-in policy `librecanon-<org>-members`; detach any other policy from that application.
2. Export your stored `FINGERPRINT_KEY` and run the steps in the order `database`, `access`, `secrets`, `check`. (`secrets` first would leave the running site refusing everyone until `access` ran.)
3. Give `secrets` an existing admin's own address and current `--admin-name`: it writes that name to the roster.

The script takes over the existing application and policy, keeping the addresses, the session length, cookie settings and sign-in methods; an application that allowed every method is narrowed to emailed codes. If instead the script makes a new policy, it holds only the address given to `access`; sign in and use Admin › **Find people who cannot sign in** to add the others again.

### Visibility

A new instance is **private**: Access covers the whole site. *Start private — you can open up later. The reverse is not true: once proposals are public, mirrors and search caches keep them public.*

To open it, first choose `public` or `redacted` (which strips names) under Who can read in Admin, then run `access --visibility public` (or `redacted`) so the Access setup changes at the same time. Opening up needs two Access applications: one on `/api/*`, and one with a Bypass policy for exactly `/api/snapshot`, `/api/version`, `/api/editions/*` and `/api/proposal-wording`. The script makes both. Changing visibility later means changing Access too: `access --visibility private` closes the site again and removes the Bypass application. Without `--visibility`, `access` keeps what it set last.

The address defaults to `librecanon-<org>.<your-subdomain>.workers.dev`. The edge cache may do nothing on `workers.dev`; for a public instance use a custom domain: add the domain to the Worker in the dashboard, then run `access --hostname <domain>`, which also turns the `workers.dev` address off.

### Passkeys (optional)

Zero Trust › Integrations › Identity providers › Add › Passkeys (auto-prompt off), then enable it on the Access application beside One-time PIN (rerunning `access` keeps it). A lost passkey is recovered with the emailed code; a stolen device is dealt with by removing the passkey in Zero Trust › Users.

### Machine review (optional)

For an OpenAI-compatible reviewer, in the release folder (so `npx` uses the wrangler installed there): `npx wrangler secret put REVIEW_BASE_URL --config wrangler.mycommittee.toml` (the provider's OpenAI-compatible `https://` base, the part before `/chat/completions`), and the same for `REVIEW_API_KEY`; an admin then turns it on in Admin. Use `secret put` so a deploy keeps them.

## After the script: in the app

Everything else is in Admin:

1. Import the bylaws document(s) and the set configuration. On the Workers Free plan, keep each document to about 600 lines (one sentence per line) and split a longer rulebook into several documents.
2. Set the cycle and convention date, and the minority-report minimum (the page shows where your bylaws mention it; confirm the number).
3. Assign the chair; the chair adds the members and shares the site link.
4. **Try the sign-in list once with the Zero Trust policy page open:** add a test member in Admin, watch the address appear on the `librecanon-<org>-members` policy; remove them and watch it go. The script cannot do this for you.

## Backups and keeping the record

- **Export:** Admin › Backup downloads the whole instance as one `.json.gz` file (gzipped JSON). **Restore** loads one, or a plain `.json` backup, into an empty or existing instance. A large record takes a few minutes, and any change to it meanwhile cancels the run, so pick a quiet time and keep the page open.
- Keep exports **encrypted, outside Cloudflare**, and restore-test one now and then (restore into a throwaway instance).
- **Restoring into a new instance** (disaster recovery, or a restore test): an archive loads only under the `FINGERPRINT_KEY` it was made with. Run the three steps, but enter your stored copy with `read -rs FINGERPRINT_KEY; export FINGERPRINT_KEY` and run `secrets` with `--restore-key <archive>.json.gz`; give it the address of someone who is an admin **in the archive** (the step checks the key and address against it). Then sign in, restore, and use Admin › **Find people who cannot sign in**: the archive holds no addresses, so only the one given to `access` is on the new sign-in list. A restore test is a second copy of the real record: keep it private and delete it afterwards.
- After each convention: Admin › New term, and download the cycle archive before clearing roles.
- Keep `FINGERPRINT_KEY` in a different place from the archives, with a second person who knows where.
- **If you ever change rows by hand** in the D1 console or with `wrangler d1 execute` (say, to remove a comment), run `UPDATE instance_settings SET data_version = data_version + 1` **after** the change. Stored and cached copies of the record follow that number, so without it people keep seeing the old content. Never lower the number.

## Handover page (fill this in and keep it with the organization)

No secrets and no email addresses in it.

| Item | Where / who |
|---|---|
| Cloudflare account owner and second operator | |
| Instance address and visibility | |
| Engine release (the version `/api/version` reports), environment, date installed and date last verified | |
| Where `FINGERPRINT_KEY` is kept, and who can read it | |
| API tokens: purpose, expiry, who holds them | |
| Latest backup, where, who holds it, date last restore-tested | |
| Operator MFA enabled on the Cloudflare account | |
| Whether the rate limit (`WRITE_LIMIT`) is bound | |

## Verify before relying on it

Record the outcome and anything unresolved on the handover page, never a credential, address or archive.

- [ ] Every address that reaches the Worker (`workers.dev`, any custom domain) is covered by Access as the visibility requires; preview URLs stay off.
- [ ] `check` shows no `MISSING`; `WRITE_LIMIT` is bound. If you remove it, there is no per-person write limit: write down that you accept that.
- [ ] The release's files hold no committee data (they are the public engine only; your records are in D1).
- [ ] Every operator of the Cloudflare account has multi-factor sign-in.
- [ ] Each API token is limited to the permissions above and has an expiry.
- [ ] A named person holds `FINGERPRINT_KEY`, and a named person holds a backup that has been restore-tested.

## Updating

Download a newer release, unpack it beside the old one, copy `instance.<org>.json` into it, and run `uv run setup_instance.py deploy --org mycommittee`. The database and secrets are untouched.

## Rotating and leaving

- **Setup token (`librecanon-<org>-setup`):** create a new one whenever you need to run the script again; delete it afterwards.
- **The Worker's token (`librecanon-<org>-worker`, `CF_ACCESS_TOKEN`):** create the new one, run `npx wrangler secret put CF_ACCESS_TOKEN --config wrangler.<org>.toml` in the release folder (with `CLOUDFLARE_API_TOKEN` set), then delete the old one.
- **Access list:** managed in the app; Zero Trust › Access › Policies shows `librecanon-<org>-members`.
- **Deleting the instance** is possible and the app cannot prevent it. You lose the amendment history and the permanent edition links. Build the cycle archive and a backup first, and keep them.
