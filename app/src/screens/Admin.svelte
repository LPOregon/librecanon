<script lang="ts">
  import { untrack } from "svelte";
  import { duplicateCycleSlugs, unknownKeys, validateStatuses } from "../core/admin";
  import { ensureFresh, refusalText, send, WriteUncertain, type Outcome } from "../core/client";
  import { ensureWorkerSession, session } from "../core/session";
  import { refreshSnapshot, snapshot } from "../core/state";
  import type { SetSnapshot } from "../core/snapshot";

  const KNOWN_CONFIG_KEYS = ["v", "id", "name", "short", "source", "cycle", "convention", "report_order", "minority_report", "documents", "statuses", "template", "committee_rules"];
  const VISIBILITY = ["private", "redacted", "public"] as const;
  const rank = (v: string) => VISIBILITY.indexOf(v as (typeof VISIBILITY)[number]);

  let { set }: { set: SetSnapshot } = $props();

  const snap = $derived($snapshot);
  const isAdmin = $derived($session?.admin === true);
  const isChair = $derived($session?.roles[set.id] === "chair");

  let busy = $state(false);
  // A result that could not be known keeps every action off until the record has been read again: a second click could write twice.
  let uncertain = $state(false);
  let error = $state<string | null>(null);
  let notice = $state<string | null>(null);
  let problems = $state<string[]>([]);
  let area = $state("");

  /**
   * Every action: the stale-tab guard, the request, the snapshot read again. A refusal says why and lists what the Worker listed; an
   * answer that cannot be known is never repeated for the person. Returns the Worker's answer when it accepted the request.
   */
  const run = async (where: string, label: string, request: () => Promise<Outcome>): Promise<Record<string, unknown> | null> => {
    area = where;
    error = null;
    notice = null;
    problems = [];
    busy = true;
    try {
      await ensureFresh();
      const out = await request();
      if (!out.ok) {
        error = refusalText(out.refusal);
        problems = out.refusal.problems ?? [];
        if (out.refusal.error === "signed-out") session.set(null);
        return null;
      }
      notice = label;
      try {
        await refreshSnapshot();
        // The form shows what the record says now: a restore or a save must not leave old values to be saved back over it.
        if (where === "settings" || where === "backup") fillSettings();
      } catch {
        notice = `${label} The page could not refresh: reload to see it.`;
      }
      return out.data;
    } catch (e) {
      if (e instanceof WriteUncertain) uncertain = true;
      error = e instanceof Error ? e.message : "That failed.";
      return null;
    } finally {
      busy = false;
    }
  };

  const checkRecord = async () => {
    busy = true;
    try {
      await refreshSnapshot();
      fillSettings();
      uncertain = false;
      error = null;
    } catch {
      error = "Couldn't read the record. Try again.";
    } finally {
      busy = false;
    }
  };

  // People (SPEC §10): a person is named by email, which the Worker fingerprints and drops. Nothing here remembers an address.
  let email = $state("");
  let name = $state("");
  let role = $state<"member" | "alternate" | "nonvoting" | "chair">("member");
  let makeAdmin = $state(false);
  const roles = $derived(isAdmin ? (["chair", "member", "alternate", "nonvoting"] as const) : (["member", "alternate", "nonvoting"] as const));
  const people = (action: string, body: Record<string, unknown>, label: string) => run("people", label, () => send("/api/members", { action, ...body }));
  const signInNote = (data: Record<string, unknown> | null): string => {
    const s = data?.["signIn"] as { failed?: string; held?: number } | undefined;
    if (s?.failed) return ` The sign-in list could not be updated (${s.failed}); run "Check sign-in list".`;
    if (s?.held) return ` ${s.held} sign-in address(es) are held until an admin confirms the tidy.`;
    return "";
  };
  const addPerson = async () => {
    const data = await people("add", { email, name: name.trim(), set: set.id, role, ...(isAdmin && makeAdmin && { admin: true }) }, "Added.");
    if (data) {
      notice = `Added.${signInNote(data)}`;
      email = name = "";
      makeAdmin = false;
    }
  };
  const removePerson = async (whole: boolean) => {
    const data = await people("remove", { email, ...(!whole && { set: set.id }) }, whole ? "Removed from every set." : "Removed from this set.");
    if (data) {
      notice = `${notice}${signInNote(data)}`;
      email = "";
    }
  };
  const changeRole = async () => {
    const data = await people("set-role", { email, set: set.id, role }, "Role changed.");
    if (data) email = "";
  };
  const setAdmin = async (admin: boolean) => {
    const data = await people("set-admin", { email, admin }, admin ? "Made an admin." : "No longer an admin.");
    if (data) email = "";
  };
  let confirmTidy = $state(false);
  const tidy = async () => {
    const data = await people("tidy", { confirm: confirmTidy }, "Sign-in list checked.");
    const s = data?.["signIn"] as { tidied?: number; held?: number } | undefined;
    if (data) notice = `Sign-in list checked: ${s?.tidied ?? 0} address(es) removed${s?.held ? `; ${s.held} held, tick the box and check again to remove them` : ""}.`;
  };

  // Instance settings (SPEC §15). Opening the visibility needs the admin's explicit word: it cannot be taken back.
  let visibility = $state<string>("private");
  let confirmOpen = $state(false);
  let easterEggs = $state(true);
  let orgName = $state("");
  let orgShort = $state("");
  let orgUrl = $state("");
  let brandTitle = $state("");
  let brandAccent = $state("");
  let brandLogo = $state("");
  let minAllowed = $state(true);
  let minSigners = $state("1");
  let minBasis = $state("");
  function fillSettings() {
    const now = snapshot.get();
    if (!now) return;
    visibility = now.visibility;
    confirmOpen = false;
    easterEggs = now.easterEggs;
    orgName = now.organization?.name ?? "";
    orgShort = now.organization?.short ?? "";
    orgUrl = now.organization?.url ?? "";
    brandTitle = now.branding?.title ?? "";
    brandAccent = now.branding?.accent ?? "";
    brandLogo = now.branding?.logo ?? "";
    minAllowed = now.minorityReport.allowed;
    minSigners = String(now.minorityReport.minSigners);
    minBasis = now.minorityReport.basis ?? "";
  }
  untrack(fillSettings);
  const opening = $derived(!!snap && rank(visibility) > rank(snap.visibility));
  const clean = <T extends Record<string, string>>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v.trim() !== "").map(([k, v]) => [k, v.trim()]));
  const saveSettings = () =>
    run("settings", "Settings saved.", () =>
      send("/api/admin/settings", {
        visibility,
        ...(opening && { confirmOpen }),
        easterEggs,
        organization: clean({ name: orgName, short: orgShort, url: orgUrl }),
        branding: clean({ title: brandTitle, accent: brandAccent, logo: brandLogo }),
        minorityReport: { allowed: minAllowed, minSigners: Number(minSigners) || 1, ...(minBasis.trim() && { basis: minBasis.trim() }) },
      }),
    );

  // A set and its documents (SPEC §15): the set's config.yml and each document it lists, as the files themselves.
  let files = $state<Record<string, string>>({});
  const readFiles = async (list: FileList | null) => {
    const next: Record<string, string> = {};
    for (const f of list ?? []) next[f.name] = await f.text();
    files = next;
  };
  const configName = $derived(Object.keys(files).find((n) => /^config\.ya?ml$/i.test(n)));
  const importSet = () => {
    if (!configName) {
      area = "import";
      error = "Choose the set's config.yml together with the document files it lists.";
      return Promise.resolve(null);
    }
    const { [configName]: config, ...docs } = files;
    return run("import", "Set imported.", () => send("/api/admin/import-set", { config, files: docs }));
  };

  let seedYaml = $state("");
  const seedSet = async () => {
    const data = await run("seed", "Seeded.", () => send("/api/admin/seed", { seed: seedYaml }));
    if (data) {
      const made = (data["proposals"] as unknown[] | undefined)?.length ?? 0;
      const skipped = (data["skipped"] as unknown[] | undefined)?.length ?? 0;
      notice = `Seeded ${made} proposal(s)${skipped ? `; ${skipped} already there` : ""}.`;
      seedYaml = "";
    }
  };

  // Backup (SPEC §7, §11): the archive holds every table whole, names and unpublished work included, and never an address or a key.
  const exportBackup = async () => {
    area = "backup";
    error = null;
    notice = null;
    busy = true;
    try {
      const res = await fetch("/api/admin/export", { cache: "no-store" });
      if (!res.ok || res.redirected || !(res.headers.get("content-type") ?? "").includes("json")) throw new Error("The backup could not be made.");
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = `librecanon-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      notice = "Backup downloaded. Keep it somewhere private and outside Cloudflare.";
    } catch (e) {
      error = e instanceof Error ? e.message : "The backup could not be made.";
    } finally {
      busy = false;
    }
  };
  let restoreFile = $state<File | null>(null);
  let restoreSure = $state(false);
  let restoreOpen = $state(false);
  const restore = async () => {
    let archive: Record<string, unknown>;
    try {
      archive = JSON.parse(await restoreFile!.text()) as Record<string, unknown>;
      if (typeof archive !== "object" || archive === null || Array.isArray(archive)) throw new Error();
    } catch {
      area = "backup";
      error = "That file is not a backup.";
      return;
    }
    // The confirmation is the admin's tick, never a key the file itself carries.
    const { confirmOpen: _fromFile, ...body } = archive;
    const data = await run("backup", "Restored.", () => send("/api/admin/restore", { ...body, ...(restoreOpen && { confirmOpen: true }) }));
    if (data) {
      restoreFile = null;
      restoreSure = false;
      restoreOpen = false;
    }
  };

  const config = $derived(set.config);
  const statusCheck = $derived(validateStatuses(config.statuses.map((s) => ({ id: s.id, applies_to: [...s.applies_to], default: s.default }))));
  const unknown = $derived(unknownKeys(config as unknown as Record<string, unknown>, KNOWN_CONFIG_KEYS));
  const dupes = $derived(duplicateCycleSlugs([config.cycle]));
</script>

{#snippet report(where: string)}
  {#if area === where && error}<p role="alert">{error}</p>{/if}
  {#if area === where && notice}<p role="status">{notice}</p>{/if}
  {#if area === where && problems.length}<ul>{#each problems as m, i (i)}<li>{m}</li>{/each}</ul>{/if}
{/snippet}

<main class="admin">
  <h1>Admin</h1>
  {#if uncertain}
    <p role="alert">The last change may or may not have been saved. <button type="button" class="btn" disabled={busy} onclick={() => void checkRecord()}>Check the record</button> before trying again.</p>
  {/if}
  {#if !$session}
    <p><button type="button" class="btn" onclick={() => void ensureWorkerSession()}>Sign in</button></p>
  {/if}

  {#if isAdmin || isChair}
    <section>
      <h2>People</h2>
      <p class="help">Name a person by email. The address is used once to find them and is never stored. Added and removed people follow on the sign-in list.</p>
      <div class="fields">
        <label class="field">Email <input class="input" type="email" autocomplete="off" value={email} oninput={(e) => (email = e.currentTarget.value)} /></label>
        <label class="field">Name (for a new person) <input class="input" value={name} oninput={(e) => (name = e.currentTarget.value)} /></label>
        <label class="field">Role in {set.config.name}
          <select class="input" value={role} onchange={(e) => (role = e.currentTarget.value as typeof role)}>
            {#each roles as r (r)}<option value={r}>{r}</option>{/each}
          </select>
        </label>
        {#if isAdmin}<label class="field"><span><input type="checkbox" checked={makeAdmin} onchange={(e) => (makeAdmin = e.currentTarget.checked)} /> Also an instance admin (when adding)</span></label>{/if}
      </div>
      <div class="actions">
        <button class="btn" disabled={busy || uncertain || !email.trim() || !name.trim()} onclick={() => void addPerson()}>Add</button>
        <button class="btn is-plain" disabled={busy || uncertain || !email.trim()} onclick={() => void changeRole()}>Change role</button>
        <button class="btn is-plain" disabled={busy || uncertain || !email.trim()} onclick={() => void removePerson(false)}>Remove from this set</button>
        {#if isAdmin}
          <button class="btn is-plain" disabled={busy || uncertain || !email.trim()} onclick={() => void removePerson(true)}>Remove entirely</button>
          <button class="btn is-plain" disabled={busy || uncertain || !email.trim()} onclick={() => void setAdmin(true)}>Make admin</button>
          <button class="btn is-plain" disabled={busy || uncertain || !email.trim()} onclick={() => void setAdmin(false)}>Remove admin</button>
        {/if}
      </div>
      {#if isAdmin}
        <div class="actions">
          <button class="btn is-plain" disabled={busy || uncertain} onclick={() => void tidy()}>Check sign-in list</button>
          <label class="field"><span><input type="checkbox" checked={confirmTidy} onchange={(e) => (confirmTidy = e.currentTarget.checked)} /> Confirm a large removal</span></label>
        </div>
      {/if}
      {@render report("people")}
    </section>
  {/if}

  {#if isAdmin}
    <section>
      <h2>Instance settings</h2>
      <div class="fields">
        <label class="field">Who can read
          <select class="input" value={visibility} onchange={(e) => (visibility = e.currentTarget.value as typeof visibility)}>
            {#each VISIBILITY as v (v)}<option value={v}>{v}</option>{/each}
          </select>
        </label>
        {#if opening}
          <label class="field"><span><input type="checkbox" checked={confirmOpen} onchange={(e) => (confirmOpen = e.currentTarget.checked)} /> I understand that opening this instance cannot be taken back: copies and caches may keep what was public.</span></label>
        {/if}
        <label class="field"><span><input type="checkbox" checked={easterEggs} onchange={(e) => (easterEggs = e.currentTarget.checked)} /> Small surprises in the interface</span></label>
        <label class="field">Organization name <input class="input" value={orgName} oninput={(e) => (orgName = e.currentTarget.value)} /></label>
        <label class="field">Short name <input class="input" value={orgShort} oninput={(e) => (orgShort = e.currentTarget.value)} /></label>
        <label class="field">Website <input class="input" value={orgUrl} oninput={(e) => (orgUrl = e.currentTarget.value)} placeholder="https://" /></label>
        <label class="field">Site title <input class="input" value={brandTitle} oninput={(e) => (brandTitle = e.currentTarget.value)} /></label>
        <label class="field">Accent colour <input class="input" value={brandAccent} oninput={(e) => (brandAccent = e.currentTarget.value)} placeholder="#fed000" /></label>
        <label class="field">Logo (a path on this site) <input class="input" value={brandLogo} oninput={(e) => (brandLogo = e.currentTarget.value)} placeholder="/logo.svg" /></label>
        <label class="field"><span><input type="checkbox" checked={minAllowed} onchange={(e) => (minAllowed = e.currentTarget.checked)} /> Minority reports allowed</span></label>
        <label class="field">Signers needed <input class="input" inputmode="numeric" size={3} value={minSigners} oninput={(e) => (minSigners = e.currentTarget.value)} /></label>
        <label class="field">Basis (where the rule comes from) <input class="input" value={minBasis} oninput={(e) => (minBasis = e.currentTarget.value)} /></label>
      </div>
      <div class="actions"><button class="btn" disabled={busy || uncertain || (opening && !confirmOpen)} onclick={() => void saveSettings()}>Save settings</button></div>
      {@render report("settings")}
    </section>

    <section>
      <h2>Import a set</h2>
      <p class="help">Choose the set's <code>config.yml</code> together with every document file it lists. A set that exists is replaced; the old text stays for rebasing.</p>
      <div class="fields">
        <label class="field">Files <input class="input" type="file" multiple accept=".md,.txt,.yml,.yaml" onchange={(e) => void readFiles(e.currentTarget.files)} /></label>
      </div>
      <div class="actions"><button class="btn" disabled={busy || uncertain || !configName} onclick={() => void importSet()}>Check and import</button></div>
      {@render report("import")}
    </section>

    <section>
      <h2>Seed proposals</h2>
      <div class="fields">
        <label class="field">Seed file (YAML)
          <textarea class="input" rows={8} value={seedYaml} oninput={(e) => (seedYaml = e.currentTarget.value)}></textarea>
        </label>
        <label class="field">…or choose a file <input class="input" type="file" accept=".yml,.yaml" onchange={(e) => void e.currentTarget.files?.[0]?.text().then((t) => (seedYaml = t))} /></label>
      </div>
      <div class="actions"><button class="btn" disabled={busy || uncertain || !seedYaml.trim()} onclick={() => void seedSet()}>Check and seed</button></div>
      {@render report("seed")}
    </section>

    <section>
      <h2>Backup</h2>
      <p class="help">The backup holds everything, including names and unpublished work, whatever the instance's visibility. It never holds an email address or a key.</p>
      <div class="actions"><button class="btn" disabled={busy || uncertain} onclick={() => void exportBackup()}>Export backup (.json)</button></div>
      <div class="fields">
        <label class="field">Restore from a backup <input class="input" type="file" accept=".json,application/json" onchange={(e) => (restoreFile = e.currentTarget.files?.[0] ?? null)} /></label>
        <label class="field"><span><input type="checkbox" checked={restoreSure} onchange={(e) => (restoreSure = e.currentTarget.checked)} /> I understand this replaces the whole instance's record with the file's.</span></label>
        <label class="field"><span><input type="checkbox" checked={restoreOpen} onchange={(e) => (restoreOpen = e.currentTarget.checked)} /> If the backup is more open than now, I confirm opening it.</span></label>
      </div>
      <div class="actions"><button class="btn is-danger" disabled={busy || uncertain || !restoreFile || !restoreSure} onclick={() => void restore()}>Restore</button></div>
      {@render report("backup")}
    </section>
  {/if}

  <section>
    <h2>Configuration check</h2>
    {#each statusCheck.errors as m, i (i)}
      <p role="alert">{m}</p>
    {/each}
    {#each statusCheck.warnings as w, i (i)}
      <p>{w}</p>
    {/each}
    {#each unknown as k (k)}
      <p>Unknown config key (warning): {k}</p>
    {/each}
    {#each dupes as d (d)}
      <p role="alert">Duplicate cycle slug: {d}</p>
    {/each}
    {#if statusCheck.errors.length === 0 && unknown.length === 0}<p>Config OK.</p>{/if}
  </section>
</main>

<style>
  .admin { max-width: 68rem; }
  section { margin-top: var(--s-7); }
  section h2 { margin-bottom: var(--s-5); }
  section .field, section > div { margin-top: var(--s-4); max-width: 40rem; }
  .actions { display: flex; flex-wrap: wrap; gap: var(--s-3); align-items: center; }
</style>
