# Setting up a LibreCanon instance

LibreCanon runs on **your own Cloudflare account**: one Worker, one D1 database and Cloudflare Access for sign-in. Nothing here needs GitHub. Cloudflare's free plan is enough for a committee.

One command, `npx librecanon@<version> setup`, makes everything from your terminal. The package is the engine only (no committee data); `npx` fetches it from the npm registry, and the Worker's own code then comes from the engine's published release.

**Name the version.** The command runs on your computer holding a token that can make any other token in your account, so run a version you chose: copy the package name from this page (a mistyped name fetches somebody else's package) and take the version from the engine's [releases page](https://github.com/LPOregon/librecanon/releases), without the `v` (release `v0.12.0` is `librecanon@0.12.0`). Before you run it, open that version's page on npmjs.com and look at **Provenance**: it should name the `LPOregon/librecanon` repository, `release.yml` and the same commit as the release's tag; if it is missing or names anything else, do not run it. A published version cannot be changed afterwards; without a version, `npx` runs whatever was published last.

## Before you start

- **A Cloudflare account used for nothing else**, with Zero Trust enabled (the Free plan is fine).
- **Two operators.** Give the account a second administrator. If the only person with access leaves, the Worker, the database and its secrets go with the account. A **solo operator** (one personal account) has no second pair of eyes and no succession: export the backup (below) at every edition, not only at a new term, and keep it outside Cloudflare.
- **Node.js**, the current LTS (the command has no other dependency).
- **A workers.dev subdomain.** On a new account, open Workers & Pages in the dashboard once and choose one; the command cannot.
- **Keep secrets out of your shell history:** wherever this guide says to export a token, key or address, `read -rs NAME; export NAME` does it without writing the value down.
- **One account API token, `librecanon-<org>-setup`** (Cloudflare dashboard › Manage account › Account API tokens › Create Token; you need to be a Super Administrator or hold API Token Provisioning), with an **expiry of a day or two**. Give it these permission groups and nothing else: *Workers Admin*, *D1 Write*, *Workers KV Storage Write*, *Access: Apps Write*, *Access: Organizations Identity Providers and Groups Write*, *Access: Policies Write* and *Account API Tokens Write*. *Workers Admin* covers every Worker in the account: Cloudflare documents no per-Worker scope, and creating the Worker needs it. Do not use the legacy *Workers Scripts* permission. Export it as `CLOUDFLARE_API_TOKEN` (`read -rs CLOUDFLARE_API_TOKEN; export CLOUDFLARE_API_TOKEN`), and `export CLOUDFLARE_ACCOUNT_ID=...` (shown on the account's overview page) if the token sees more than one account. **This token can create other tokens in the account, so treat it as full control of the account: delete it as soon as setup has finished.**
- The command **makes two more tokens itself** and you never see them: `librecanon-<org>-worker` (*Access: Policies Write* only, which the Worker uses to keep the sign-in list in step with the roster) and `librecanon-<org>-updater` (*Workers Admin* only, no expiry, which the updater Worker uses to deploy; an expiring token would silently stop the updates). Each is stored only as a Worker secret. The updater token can change any Worker in the account, which is why the account is used for nothing else.
- A short name for the instance (`--org`), for example `mycommittee`: 2 to 31 lowercase letters, digits or hyphens, not ending in `-updater`.
- The first admin's email address. The command asks for it (the input is not shown); exporting `MEMBER_EMAIL` answers it (unset it afterwards).

## The steps

```sh
npx librecanon@0.12.0 setup --org mycommittee --admin-name "Pat Admin"   # the version you chose
```

It then asks for the first admin's email address (the input is not shown): the address is never given on the command line.

It is safe to repeat: every part checks what is already there and changes nothing that is in place. It prints one line per part, in this order:

1. **database**: creates the D1 database `librecanon-mycommittee` and applies the schema. A new site takes this computer's time zone, printed as `time zone: America/Los_Angeles (change it in Admin)`.
2. **access**: creates the Cloudflare Access application with emailed one-time codes (turning One-time PIN on for the account if needed) and one sign-in policy for this instance only, and prints the instance's address.
3. **site**: creates the Worker `librecanon-mycommittee` with its bindings and variables, holding a placeholder until the first release is installed.
4. **key**: sets `FINGERPRINT_KEY` and adds the first admin (the email address is turned into a fingerprint and is never stored there). The key is shown **once**, on a line starting `Your FINGERPRINT_KEY`:
   - store it where the organization controls it, **apart from every backup archive**;
   - the archive never contains it, and without it every member's address must be entered again;
   - the command never replaces a key that already exists. To run it again with `--admin-name` (to add the admin), enter your stored copy with `read -rs FINGERPRINT_KEY; export FINGERPRINT_KEY`; the command checks it and the address against the roster and refuses if they match nobody (`--new-admin` adds a person who is not on it yet).
5. **worker token** and **updater**: mints the worker token, then creates the updater Worker `librecanon-mycommittee-updater` (with no public address) and its Workers KV namespace, and mints the updater token.
6. **first deploy**: the updater installs the current release on the placeholder at once, without the waiting period later releases get (see Updating). This takes up to 25 minutes: the command checks every 20 seconds and prints what happened. If it gives up waiting, run `setup` again to keep watching. Afterwards the updater runs once a day.

It ends with the same report as `check`. `check` lists what is set and what is missing, then the instance's address. Fix every `MISSING`, then sign in there with the admin's email. It also warns while the setup token is still active, which it should not be.

**If the instance already has members and an Access setup made by hand:**

1. The Worker and D1 database must already be called `librecanon-<org>` (a database cannot be renamed: any other name gets a new, empty one). Name the application `librecanon-<org>` and its one reusable sign-in policy `librecanon-<org>-members`; detach any other policy from that application.
2. Export your stored `FINGERPRINT_KEY` and run `setup` once.
3. Give it an existing admin's own address and current `--admin-name`: it writes that name to the roster.

The command takes over the existing application and policy, keeping the addresses, the session length, cookie settings and sign-in methods; an application that allowed every method is narrowed to emailed codes. If instead it makes a new policy, it holds only the address you entered; sign in and use Admin › **Find people who cannot sign in** to add the others again. Where something is ambiguous (another application uses the policy, the application has other policies, a hostname would be dropped) it stops before changing anything and says what to fix.

### Visibility

A new instance is **private**: Access covers the whole site. *Start private — you can open up later. The reverse is not true: once proposals are public, mirrors and search caches keep them public.*

To open it, first choose `public` or `redacted` (which strips names) under Who can read in Admin, then run `npx librecanon@<version> access --org <org> --visibility public` (or `redacted`) so the Access setup changes at the same time. Opening up needs two Access applications: one on `/api/*`, and one with a Bypass policy for exactly `/api/snapshot`, `/api/version`, `/api/editions/*`, `/api/proposal-wording` and `/api/document-changes`. The command makes both. Changing visibility later means changing Access too: `access --visibility private` closes the site again and removes the Bypass application. Without `--visibility`, `access` keeps what it set last.

The address defaults to `librecanon-<org>.<your-subdomain>.workers.dev`. The edge cache may do nothing on `workers.dev`; for a public instance use a custom domain: add the domain to the Worker in the dashboard, then run `npx librecanon@<version> access --org <org> --hostname <domain>`, which also turns the `workers.dev` address off. The command does not remember a custom domain: pass `--hostname <domain>` again on every later `setup` or `access` run. Without it the command stops before changing anything and names the address it would have dropped.

### Passkeys (optional)

Zero Trust › Integrations › Identity providers › Add › Passkeys (auto-prompt off), then enable it on the Access application beside One-time PIN (rerunning `access` keeps it). A lost passkey is recovered with the emailed code; a stolen device is dealt with by removing the passkey in Zero Trust › Users.

### Admin log retention (optional)

The admin log is kept for 180 days. For another period, in the dashboard (Workers & Pages › `librecanon-<org>` › Settings › Variables and Secrets) add the secret `AUDIT_LOG_DAYS`, a whole number of days from 30 to 3650; anything else reads as 180. As a secret, a deploy keeps it. Entries past the period are deleted once a day; after that, read them in a backup file made while they were held. A value the site cannot use is noted in the Worker's logs. A new site, as when restoring into one, starts at 180 days, so add the secret again before you restore.

### Machine review (optional)

For an OpenAI-compatible reviewer, in the dashboard (Workers & Pages › `librecanon-<org>` › Settings › Variables and Secrets) add the secret `REVIEW_BASE_URL` (the provider's OpenAI-compatible `https://` base, the part before `/chat/completions`) and the secret `REVIEW_API_KEY`; an admin then turns it on in Admin. Add them as secrets, not plain text, so a deploy keeps them.

### A site anyone can read (optional)

Cloudflare's DDoS protection runs in front of every Worker with nothing to set. If your site has its own domain, you can also add one rate limiting rule on the Free plan (the domain › Security › Security rules), for example for paths that start with `/api/`. The default `workers.dev` address has no such rule.

## After the command: in the app

Everything else is in Admin.
Help (the ? on any screen) has a First steps page.

1. Add your bylaws: **Set up from a PDF** reads them from a PDF and shows you what it found before anything is stored. With a scanned PDF, or for settings it does not ask about, use **Import a set** instead: it takes the documents as text and a set configuration (`config.yml`), offers a starter file to fill in, and is explained on Help's Admin page under “Importing a set”. On the Workers Free plan, keep each document to about 600 lines (one sentence per line) and split a longer rulebook into several documents.
2. Set the cycle and convention date, and the minority-report minimum (the page shows where your bylaws mention it; confirm the number).
3. Assign the chair; the chair adds the members and shares the site link.
4. **Try the sign-in list once with the Zero Trust policy page open:** add a test member in Admin, watch the address appear on the `librecanon-<org>-members` policy; remove them and watch it go. The command cannot do this for you.

## Backups and keeping the record

- **Export:** Admin › Backup downloads the whole instance as one `.json.gz` file (gzipped JSON). **Restore** loads one, or a plain `.json` backup, into an empty or existing instance. A large record takes a few minutes, and any change to it meanwhile cancels the run, so pick a quiet time and keep the page open.
- Keep exports **encrypted, outside Cloudflare**, and restore-test one now and then (restore into a throwaway instance).
- **Restoring into a new instance** (disaster recovery, or a restore test): an archive loads only under the `FINGERPRINT_KEY` it was made with. Enter your stored copy with `read -rs FINGERPRINT_KEY; export FINGERPRINT_KEY` and run `setup` with `--restore-key <archive>.json.gz`; give it the address of someone who is an admin **in the archive** (it checks the key and address against it before changing anything). Then sign in, restore, and use Admin › **Find people who cannot sign in**: the archive holds no addresses, so only the address you entered is on the new sign-in list. A restore test is a second copy of the real record: keep it private and delete it afterwards.
- After each convention: Admin › New term, and download the cycle archive before clearing roles.
- Keep `FINGERPRINT_KEY` in a different place from the archives, with a second person who knows where.
- **If you ever change rows by hand** in the D1 console or with `wrangler d1 execute` (say, to remove a comment), run `UPDATE instance_settings SET data_version = data_version + 1` **after** the change. Stored and cached copies of the record follow that number, so without it people keep seeing the old content. Never lower the number.

## Handover page (fill this in and keep it with the organization)

No secrets and no email addresses in it.

| Item | Where / who |
|---|---|
| Cloudflare account owner and second operator | |
| Instance admins (by name or office), and who takes the admin flag when they leave | |
| Instance address and visibility | |
| Engine release (the version `/api/version` reports), environment, date installed and date last verified | |
| Where `FINGERPRINT_KEY` is kept, and who can read it | |
| API tokens: purpose, expiry, who holds them (the setup token is deleted after setup; the updater token has no expiry) | |
| Updates: automatic (the updater Worker exists) | |
| Latest backup, where, who holds it, date last restore-tested | |
| Operator MFA enabled on the Cloudflare account | |
| Whether the rate limit (`WRITE_LIMIT`) is bound | |

## Verify before relying on it

Record the outcome and anything unresolved on the handover page, never a credential, address or archive.

- [ ] Every address that reaches the Worker (`workers.dev`, any custom domain) is covered by Access as the visibility requires; preview URLs stay off.
- [ ] `check` shows no `MISSING`; `WRITE_LIMIT` is bound. If you remove it, there is no per-person write limit: write down that you accept that.
- [ ] The setup token has been deleted.
- [ ] Every operator of the Cloudflare account has multi-factor sign-in.
- [ ] Each API token is limited to the permissions above, and the setup token has a short expiry and is deleted; the two minted tokens hold only the permissions above (the updater token has no expiry).
- [ ] A named person holds `FINGERPRINT_KEY`, and a named person holds a backup that has been restore-tested.

## Updating

**The site updates itself.** Once a day the updater Worker looks at the engine's published release list. It takes a release only after it has waited: 7 days from the day this site first saw it, or 48 hours if it is marked a security fix. That wait is the time in which a bad release can be withdrawn; a withdrawn release is never taken. A release is also not taken while its own list keeps changing: each change starts the wait again. The one exception is the first release on a new site (the placeholder), which is installed at once.

Before and after a deploy the updater asks the site's health check (`/api/health`). If the new version does not answer, it puts the previous version back and shows chairs and admins a notice in Admin. It then leaves that release alone for 7 days (48 hours for a security fix) and tries it again; if the site was already down before the release, it tries on three daily runs before it pauses. A release that changes the database brings its changes with it as small additive steps, each applied all or nothing before the deploy; an old version keeps working on the changed database, so going back is safe. Members who have the app open are asked to reload before they save.

`npx librecanon@<version> check --org <org>` shows when the updater last ran and whether the site was healthy then. The Admin notices: *rolled back* means a release was installed and removed again because the site did not answer, and the site is running the earlier version; *failing* means the updater has been unable to update for three days, and `check` shows why; the *set up again* notice has its own section below.

There is no update by hand: the updater is the one way code reaches the site. Deleting the updater Worker (see Rotating and leaving) stops all updates.

**What the updater cannot do** (known limits):

- A release can add a plain variable to the site, but cannot change or remove one the site already has, and cannot add a secret or a resource (database, KV namespace and the like). A release that needs one of those is marked as needing a fresh setup, or comes with a note to run `npx librecanon@<version> setup --org <org>` again.
- It cannot update a site deployed from a commit (not a release), and it never goes back to an older release.
- The updater reads releases from GitHub's release downloads, which need a public repository. The package records its own release address. A host that redirects a download more than twice is not supported; the updater does not count the hops, so a third one is not refused but can leave a run without the calls it needs to finish (it is finished by the next run).
- If a new updater release itself cannot run, nothing detects it: `check` warns when the updater's last run is more than two days old, and then you run `setup` again.
- Each instance uses two Cron Triggers (the site's sweep and the updater). Workers Free allows 5 per account, so a dedicated account holds two instances at most (checked against Cloudflare's limits page, 2026-12-09).

### If the site says it must be set up again

Admin shows chairs and admins this notice when a release cannot be applied to the site's database by steps (or the site's database does not start from what the steps assume). Nothing has been deployed and nothing is lost. The notice stays until the site is set up again, or until that is no longer needed. The version it names is the last one that served its waiting period, so setup may install a newer one. Do this:

You need your stored `FINGERPRINT_KEY`, and a new setup token (see Before you start). **Deleting the database cannot be undone, and setup cannot go back to an older release**, so the backup is first restored into a second instance (steps 2 to 4). On the Workers Free plan that needs two free Cron Triggers of the account's five: an account that already holds two instances has no room for it.

**If the site runs v0.11.0, check these first.** v0.11.0 accepted four things that later releases refuse in a backup:

- a set whose starting status also counts as decided, recommended, or adopted, or lets amendments be folded in: import a corrected `config.yml` on v0.11.0, then make the backup;
- a set with the id `constructor`: it has to be imported under another id, so its proposals do not come along;
- a seed file whose reasons hold an invisible character that changes the direction of text;
- a seed file in which one proposal names more than 20 competing versions.

If either kind of seed file was ever used, or you would lose proposals with the second, [report it](https://github.com/LPOregon/librecanon/issues) before you delete anything: the site goes on running as it is. Do not attach the backup, which is private.

Run setup below with the address of an admin that has no capital letter outside A to Z (such as É): v0.11.0 recorded those differently, so they match nobody in the backup. If every admin's address has one, add another admin on the v0.11.0 site before you download the backup.

1. Ask everybody to stop editing. Admin › Backup: download a backup, check that the file opens, and keep it outside Cloudflare. **Anything saved on the site after this is lost.** Keep a raw copy too, for whoever may have to repair something later; it cannot be restored in Admin, and is as private as the backup, so keep it encrypted in the same way. Wrangler is Cloudflare's own command: take a version number from its [npm page](https://www.npmjs.com/package/wrangler), one whose **Provenance** names `cloudflare/workers-sdk`, and name it, because this runs with the setup token. With that token and the account ID exported:

   ```sh
   npx wrangler@<version> d1 export librecanon-<org> --remote --output=librecanon-<org>.sql
   ```

   Members' own rankings and the machine-review settings are only in the raw copy: write down the ones you want to keep.
2. **Rehearse.** Set up a second instance under another name, for example `<org>-trial` (at most 31 characters), without `--hostname` or `--visibility`, so that it stays private. **The name must be unused:** first look in the dashboard that the account has no Worker and no D1 database called `librecanon-<org>-trial`, and choose another name if it has. Setup checks that the key and your address match an admin in the backup before it creates anything.

   ```sh
   read -rs FINGERPRINT_KEY; export FINGERPRINT_KEY
   npx librecanon@<version> setup --org <org>-trial --admin-name "<name>" --restore-key <backup>
   ```

   The first run must print `database: created`. If it prints `database: in place`, that name belongs to another instance: stop it (Ctrl-C), restore nothing there, and do not remove it in step 4. Only when you run the same command again, to go on waiting for the first deploy, is `in place` right.
3. Sign in at the address it prints and restore the backup there (Admin › Backup). Admin lists everyone who would become an admin or a chair, since the new database holds only you: check the list and confirm. If the record was open to readers, confirm that too; this instance's sign-in still keeps others out. Look through the proposals, decisions, and published editions. **If the restore is refused, stop here:** it changed nothing, your site still runs, and the message names the record it stopped at. [Report it](https://github.com/LPOregon/librecanon/issues), without the backup.
4. Remove the second instance in the dashboard, each thing by its exact name: the Workers `librecanon-<org>-trial-updater` and then `librecanon-<org>-trial`; the Workers KV namespace `librecanon-<org>-trial-updater`; the D1 database `librecanon-<org>-trial`; in Zero Trust › Access, the application `librecanon-<org>-trial` and then the policy `librecanon-<org>-trial-members`; and, under Account API tokens, `librecanon-<org>-trial-worker` and `librecanon-<org>-trial-updater`. Leave One-time PIN on: your site uses it.
5. Delete the site's own database: Cloudflare dashboard › Storage & Databases › D1 › `librecanon-<org>`. Setup reuses a database it finds, and this one still has the old layout, so without this step the same notice comes back. The site answers with an error from now until the restore in step 7.
6. Set the site up again with the same `--org`, key, and backup, and with `--hostname <domain>` if it has its own domain: `npx librecanon@<version> setup --org <org> --admin-name "<name>" --restore-key <backup>`. It makes a new, empty database, points the existing Worker and updater at it and puts the Worker back to its placeholder, so the updater deploys the latest release at its next run (within five minutes) without the usual wait; setup waits for that deploy like a first setup.
7. Sign in and restore the same backup, as in step 3. Delete the setup token. Once you have checked the site and made a new backup of it, delete the raw `.sql` copy; if you keep it, keep it encrypted and outside Cloudflare, like a backup.
8. Use Admin › **Find people who cannot sign in**. Somebody whose address has a capital letter outside A to Z (such as É) is among those who cannot sign in after v0.11.0: use **Change address** beside their name and enter it again. If the restore form said that people have an email address as their name, rename them in People.

A backup made by v0.11.0 or later restores into the next release, except as listed above; this path relies on it.

### Time Travel (an operator's tool)

D1 keeps 7 days of point-in-time history on the Workers Free plan (`wrangler d1 time-travel`). A restore discards every write made since the chosen moment, comments and votes included, so the updater never uses it. Use it by hand only for a bad data change you have just made, and take a backup first.

## Rotating and leaving

After the updater has rolled a release back (Admin says so), `wrangler secret put` on the site is refused with "the latest version of your Worker isn't currently deployed", because the removed release is still the newest version uploaded. The Cloudflare API refuses the same secret calls `npx librecanon@<version> setup` makes, so if setup needs to put one then (a lost key or token), or to change a binding (a new database or Access setting), it stops and says to run it again once the updater has deployed a release. For the machine-review and admin log secrets, wait until then too. **Do not follow the suggestions in Cloudflare's error message** (deploy the latest version first, or use `wrangler versions secret put`): the latest version is the release the updater removed, and both build on it. Its dashboard suggestion is untested and may do the same.

- **Setup token (`librecanon-<org>-setup`):** create a new one whenever you need to run the command again; delete it afterwards.
- **The worker token (`librecanon-<org>-worker`) and the updater token (`librecanon-<org>-updater`):** to re-mint one, delete it in the dashboard (Manage account › Account API tokens) and run `setup` again with a new setup token: it notices the token is gone, mints a new one and stores it as the Worker secret.
- **Opting out of automatic updates, or leaving:** delete the Worker `librecanon-<org>-updater` and the Workers KV namespace of the same name in the dashboard, and delete the updater token. `check` then warns that updates have stopped. Clear the notice Admin may still show with `DELETE FROM update_status` (D1 console on `librecanon-<org>`). The site keeps running its current version. Running `setup` again later (to re-mint the worker token, say) makes the updater again and turns updates back on: delete it once more afterwards.
- **Access list:** managed in the app; Zero Trust › Access › Policies shows `librecanon-<org>-members`.
- **Deleting the instance** is possible and the app cannot prevent it. You lose the amendment history and the permanent edition links. Build the cycle archive and a backup first, and keep them.
