<script lang="ts">
  // Instance settings (SPEC §15). Opening the visibility needs the admin's explicit word: it cannot be taken back.
  import { untrack, type Snippet } from "svelte";
  import { OPENING, VISIBILITY, visibilityRank } from "../../core/admin";
  import { settingsFieldErrors } from "../../core/fieldProblems";
  import { knownZone } from "../../core/format";
  import { snapshot } from "../../core/state";
  import ChoicePicker from "../ChoicePicker.svelte";
  import type { AdminContext } from "./adminContext";

  let {
    ctx,
    why,
    report,
  }: {
    ctx: AdminContext;
    why: Snippet<[string]>;
    report: Snippet<[string]>;
  } = $props();

  const VISIBILITY_WORDS = {
    private: { label: "Private", says: "Only people on the committee's list can read anything." },
    redacted: {
      label: "Redacted",
      says: "Anyone can read. Names are hidden in proposals, reports and editions from every reader, signed-in committee members included. What only the committee reads (comments on the adopted text, suggested wording) keeps its names. Names written inside proposal text, comments and documents remain.",
    },
    public: { label: "Public", says: "Anyone can read everything, names included." },
  } as const;
  // Names some browsers take but list only under the city's older one.
  const RENAMED = ["America/Nuuk", "Asia/Ho_Chi_Minh", "Asia/Kathmandu", "Asia/Kolkata", "Asia/Yangon", "Europe/Kyiv"].filter(knownZone);
  // An older browser has no list: the form still opens, with these.
  const ZONES = ["UTC", ...new Set([...(Intl.supportedValuesOf?.("timeZone") ?? []), ...RENAMED].sort())];

  // Instance settings (SPEC §15). Opening the visibility needs the admin's explicit word: it cannot be taken back.
  let visibility = $state<string>("private");
  let confirmOpen = $state(false);
  let easterEggs = $state(true);
  let orgName = $state("");
  let orgShort = $state("");
  let orgUrl = $state("");
  let orgZone = $state("");
  let brandTitle = $state("");
  let brandAccent = $state("");
  let brandLogo = $state("");
  let minAllowed = $state(true);
  let minSigners = $state("1");
  let minBasis = $state("");
  // What the form was filled from, sent with a save: one over settings that changed since is refused (SPEC §15).
  let shown: Record<string, unknown> = {};
  const typed = () =>
    JSON.stringify([
      visibility,
      confirmOpen,
      easterEggs,
      orgName,
      orgShort,
      orgUrl,
      orgZone,
      brandTitle,
      brandAccent,
      brandLogo,
      minAllowed,
      minSigners,
      minBasis,
    ]);
  let filled = "";
  function fillSettings() {
    const now = snapshot.get();
    if (!now) return;
    shown = {
      visibility: now.visibility,
      easterEggs: now.easterEggs,
      organization: now.organization ?? {},
      branding: now.branding ?? {},
      minorityReport: now.minorityReport,
    };
    visibility = now.visibility;
    confirmOpen = false;
    easterEggs = now.easterEggs;
    orgName = now.organization?.name ?? "";
    orgShort = now.organization?.short ?? "";
    orgUrl = now.organization?.url ?? "";
    orgZone = now.organization?.timeZone ?? "";
    brandTitle = now.branding?.title ?? "";
    brandAccent = now.branding?.accent ?? "";
    brandLogo = now.branding?.logo ?? "";
    minAllowed = now.minorityReport.allowed;
    minSigners = String(now.minorityReport.minSigners);
    minBasis = now.minorityReport.basis ?? "";
    filled = typed();
  }
  // The record moved (another admin's save, a restore): a form nobody has typed in shows what it says now. Typing is never replaced.
  $effect(() => {
    void $snapshot;
    untrack(() => {
      if (typed() === filled) fillSettings();
    });
  });
  // The stored zone is offered even if this browser's list lacks it, so a save cannot drop it.
  const zones = $derived(
    [...new Set([...ZONES, $snapshot?.organization?.timeZone ?? "", orgZone])].filter(Boolean).map((z) => ({ value: z, label: z })),
  );
  /** A picker fires no `change` of its own: this one takes a refusal's mark off, as typing in the other fields does. */
  function chooseZone(value: string) {
    orgZone = value;
    document.getElementById("org-zone")?.dispatchEvent(new Event("change", { bubbles: true }));
  }
  const opening = $derived(!!$snapshot && visibilityRank(visibility) > visibilityRank($snapshot.visibility));
  const clean = <T extends Record<string, string>>(o: T) =>
    Object.fromEntries(
      Object.entries(o)
        .filter(([, v]) => v.trim() !== "")
        .map(([k, v]) => [k, v.trim()]),
    );
  const saveSettings = () =>
    ctx.run(
      "settings",
      "Settings saved.",
      (post) =>
        post("/api/admin/settings", {
          shown,
          visibility,
          ...(opening && { confirmOpen }),
          easterEggs,
          organization: clean({ name: orgName, short: orgShort, url: orgUrl, timeZone: orgZone }),
          branding: clean({ title: brandTitle, accent: brandAccent, logo: brandLogo }),
          minorityReport: { allowed: minAllowed, minSigners: Number(minSigners) || 1, ...(minBasis.trim() && { basis: minBasis.trim() }) },
        }),
      settingsFieldErrors,
    );

  export { fillSettings as fill };
  fillSettings();
</script>

<section class="admin-section">
  <h3 id="admin-settings" tabindex="-1">Instance settings</h3>
  <div class="fields" oninput={ctx.unmark} onchange={ctx.unmark}>
    <fieldset class="field">
      <legend>Who can read</legend>
      {#each VISIBILITY as v (v)}
        <div class="choice">
          <input
            id={`vis-${v}`}
            type="radio"
            name="visibility"
            value={v}
            checked={visibility === v}
            aria-describedby={`vis-${v}-says`}
            onchange={() => (visibility = v)}
          />
          <span>
            <label for={`vis-${v}`}><strong>{VISIBILITY_WORDS[v].label}</strong></label>
            <span class="help" id={`vis-${v}-says`}>{VISIBILITY_WORDS[v].says}</span>
          </span>
        </div>
      {/each}
    </fieldset>
    {#if visibility === "private" && $snapshot && $snapshot.visibility !== "private"}
      <p class="help">Once private, everyone on the committee's list can again read the words of comments their authors withdrew.</p>
    {/if}
    {#if opening}
      <!-- The label's text stays on one line: the e2e spec finds it by a regex over the label's text, which a wrapped line breaks. -->
      <!-- prettier-ignore -->
      <label class="field"><span><input type="checkbox" checked={confirmOpen} onchange={(e) => (confirmOpen = e.currentTarget.checked)} /> {OPENING[$snapshot?.visibility === "private" ? "private" : "redacted"]}</span></label>
    {/if}
    <label class="field">
      <span>
        <input type="checkbox" checked={easterEggs} onchange={(e) => (easterEggs = e.currentTarget.checked)} /> Small surprises in the interface
      </span>
    </label>
    <label class="field">
      Organization name <input
        class="input"
        {...ctx.fa("org-name")}
        value={orgName}
        oninput={(e) => (orgName = e.currentTarget.value)}
      />{@render why("org-name")}
    </label>
    <label class="field">
      Short name <input
        class="input"
        {...ctx.fa("org-short")}
        value={orgShort}
        oninput={(e) => (orgShort = e.currentTarget.value)}
      />{@render why("org-short")}
    </label>
    <label class="field">
      Website <input
        class="input"
        {...ctx.fa("org-url")}
        value={orgUrl}
        oninput={(e) => (orgUrl = e.currentTarget.value)}
        placeholder="https://"
      />{@render why("org-url")}
    </label>
    <ChoicePicker
      label="Time zone"
      searchLabel="Find a time zone"
      attrs={ctx.fa("org-zone")}
      value={orgZone}
      options={[{ value: "", label: "Each reader's own", pinned: true }, ...zones]}
      onChoose={chooseZone}
    >
      {@render why("org-zone")}
    </ChoicePicker>
    <label class="field">
      Site title <input
        class="input"
        {...ctx.fa("brand-title")}
        value={brandTitle}
        oninput={(e) => (brandTitle = e.currentTarget.value)}
      />{@render why("brand-title")}
    </label>
    <label class="field">
      Accent colour <input
        class="input"
        {...ctx.fa("brand-accent")}
        value={brandAccent}
        oninput={(e) => (brandAccent = e.currentTarget.value)}
        placeholder="#fed000"
      />{@render why("brand-accent")}
    </label>
    <label class="field">
      Logo (a path on this site) <input
        class="input"
        {...ctx.fa("brand-logo")}
        value={brandLogo}
        oninput={(e) => (brandLogo = e.currentTarget.value)}
        placeholder="/logo.svg"
      />{@render why("brand-logo")}
    </label>
    <label class="field">
      <span>
        <input type="checkbox" checked={minAllowed} onchange={(e) => (minAllowed = e.currentTarget.checked)} /> Minority reports allowed
      </span>
    </label>
    <label class="field">
      Signers needed <input
        class="input"
        {...ctx.fa("min-signers")}
        inputmode="numeric"
        size={3}
        value={minSigners}
        oninput={(e) => (minSigners = e.currentTarget.value)}
      />{@render why("min-signers")}
    </label>
    <label class="field">
      Basis (where the rule comes from) <input
        class="input"
        {...ctx.fa("min-basis")}
        value={minBasis}
        oninput={(e) => (minBasis = e.currentTarget.value)}
      />{@render why("min-basis")}
    </label>
  </div>
  <div class="actions">
    <button class="btn" disabled={ctx.busy || ctx.blocked || (opening && !confirmOpen)} onclick={() => void saveSettings()}>
      Save settings
    </button>
  </div>
  {@render report("settings")}
</section>
