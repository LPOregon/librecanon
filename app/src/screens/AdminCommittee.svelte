<script lang="ts">
  import { tick, untrack, type Snippet } from "svelte";
  import { committeeFieldErrors } from "../../core/fieldProblems";
  import { refusalText } from "../../core/client";
  import { session } from "../../core/session";
  import { refreshSnapshot, snapshot, writeRecovery } from "../../core/state";
  import { recorders, type SetSnapshot } from "../../core/snapshot";
  import type { AdminContext } from "./adminContext";

  let {
    ctx,
    set,
    why,
    report,
  }: {
    ctx: AdminContext;
    set: SetSnapshot;
    why: Snippet<[string]>;
    report: Snippet<[string]>;
  } = $props();

  // Committee settings (SPEC §15): cycle, convention and the two guidance rules. `committeeRead` is exactly what the form was filled
  // from, and travels as `expected`, so a save over a changed config is refused (409) and not merged.
  type RuleForm = { label: string; detail: string; basis: string };
  const RULES = [
    { key: "quorum", title: "Committee quorum" },
    { key: "recommendation", title: "Recommendation" },
  ] as const;
  type RuleKey = (typeof RULES)[number]["key"];
  const blankRule = (): RuleForm => ({ label: "", detail: "", basis: "" });
  let committeeRead: Record<string, unknown> = {};
  let cycle = $state("");
  let convName = $state("");
  let convDate = $state("");
  let ruleForm = $state<Record<RuleKey, RuleForm>>({ quorum: blankRule(), recommendation: blankRule() });
  // A chair may change the date of a meeting that is set, and nothing else (the Worker holds them to it).
  let hasConvention = $state(false);
  const mayDate = $derived(!ctx.isAdmin && hasConvention && $session?.roles[set.id] === "chair");
  const typed = () => JSON.stringify([cycle, convName, convDate, ruleForm]);
  let filled = "";
  function fillCommittee(c: SetSnapshot["config"]) {
    const conv = c.convention as { name?: string; date?: string } | undefined;
    const rules = (c.committee_rules ?? {}) as Partial<Record<RuleKey, Partial<RuleForm>>>;
    committeeRead = {
      cycle: c.cycle,
      ...(c.convention !== undefined && { convention: c.convention }),
      ...(c.committee_rules !== undefined && { committee_rules: c.committee_rules }),
    };
    cycle = c.cycle;
    hasConvention = !!conv?.name;
    convName = conv?.name ?? "";
    convDate = conv?.date ?? "";
    for (const { key } of RULES)
      ruleForm[key] = { label: rules[key]?.label ?? "", detail: rules[key]?.detail ?? "", basis: rules[key]?.basis ?? "" };
    filled = typed();
  }
  /** A rule left wholly blank is absent. A blank basis is left out, not sent empty, so the Worker's refusal says a basis is required. */
  const ruleOf = (key: RuleKey) => {
    const f = ruleForm[key];
    if (!f.label.trim() && !f.detail.trim() && !f.basis.trim()) return undefined;
    const articles = ((committeeRead["committee_rules"] as Record<string, { articles?: unknown }> | undefined)?.[key] ?? {}).articles;
    return {
      ...(articles !== undefined && { articles }),
      ...(f.label.trim() && { label: f.label.trim() }),
      ...(f.detail.trim() && { detail: f.detail.trim() }),
      ...(f.basis.trim() && { basis: f.basis.trim() }),
    };
  };
  // A refused save (someone else changed the config) keeps the typing; the way back is to read the current settings, never to retry over them.
  let committeeConflict = $state(false);
  const loadCurrentCommittee = async () => {
    ctx.busy = true;
    try {
      await refreshSnapshot();
      if ($writeRecovery === null) {
        ctx.fieldErr = {};
        fillCommitteeForm();
        committeeConflict = false;
        ctx.error = null;
      } else ctx.error = "The record could not be read yet. Try again.";
    } catch {
      ctx.error = "Couldn't read the record. Try again.";
    } finally {
      ctx.busy = false;
    }
  };
  const saveCommittee = async () => {
    const rules = Object.fromEntries(
      RULES.flatMap(({ key }) => {
        const r = ruleOf(key);
        return r ? [[key, r]] : [];
      }),
    );
    const blankConv = !convName.trim() && !convDate.trim();
    const data = await ctx.run(
      "committee",
      "Committee settings saved.",
      (post) =>
        post("/api/admin/committee-settings", {
          set: ctx.setId,
          expected: committeeRead,
          cycle: cycle.trim(),
          convention: blankConv ? null : { name: convName.trim(), date: convDate.trim() },
          committee_rules: Object.keys(rules).length ? rules : null,
        }),
      (list) => committeeFieldErrors(list, { convName, convDate }),
    );
    committeeConflict = !data && ctx.error === refusalText({ status: 409, error: "conflict" });
  };
  const saveDate = async () => {
    if (!convDate) {
      // Not sent: the admin form's words, less "clear the name", which a chair cannot do.
      ctx.area = "committee";
      ctx.error = ctx.notice = null;
      ctx.problems = [];
      ctx.fieldErr = { "committee-conv-date": "Choose the meeting's date." };
      await tick();
      document.getElementById(ctx.fa("committee-conv-date").id)?.focus();
      return;
    }
    const data = await ctx.run(
      "committee",
      "Committee settings saved.",
      (post) =>
        post("/api/admin/committee-settings", {
          set: ctx.setId,
          expected: committeeRead,
          convention: { ...(committeeRead["convention"] as object), date: convDate },
        }),
      // The shared words offer to clear the name, which a chair cannot do.
      (list): Record<string, string> =>
        "committee-conv-date" in committeeFieldErrors(list, { convName, convDate })
          ? { "committee-conv-date": "Choose a valid date." }
          : {},
    );
    committeeConflict = !data && ctx.error === refusalText({ status: 409, error: "conflict" });
  };
  const MEANINGS: Array<[keyof SetSnapshot["config"]["statuses"][number], string]> = [
    ["default", "the starting status"],
    ["in_package", "goes in the recommended proposals"],
    ["decided", "records a decision"],
    ["enables_fold", "lets an amendment be folded into its parent"],
    ["carry_forward", "is offered for carrying into the next term"],
  ];
  const fillCommitteeForm = () => {
    const now = snapshot.get();
    if (now && set) fillCommittee(now.sets.find((x) => x.id === ctx.setId)?.config ?? set.config);
  };

  export { fillCommitteeForm as fill };
  fillCommitteeForm();
  // The record moved (the year was closed, another admin's save): a form nobody has typed in shows what it says now. Typing is never replaced.
  $effect(() => {
    void $snapshot;
    untrack(() => {
      if (typed() === filled) fillCommitteeForm();
    });
  });
</script>

<section class="admin-section">
  <h3 id="admin-committee" tabindex="-1">Committee settings</h3>
  <p class="help">
    {#if ctx.isAdmin}These are the committee's own facts. Quorum and recommendation guidance records the rule and where it comes from; it
      does not set the rule.{:else if mayDate}You can change the date of the adopting meeting. Only an admin can change the rest.{:else}Only
      an admin can change these; ask one if they need to change.{/if}
  </p>
  <div class="fields" oninput={ctx.unmark} onchange={ctx.unmark}>
    <label class="field">
      Cycle <input
        class="input"
        {...ctx.fa("committee-cycle")}
        value={cycle}
        readonly={!ctx.isAdmin}
        oninput={(e) => (cycle = e.currentTarget.value)}
      />{@render why("committee-cycle")}
    </label>
    <p class="help">
      The meeting's name and date go together. Once set, each undecided proposal shows them as its next step, until the date passes.
    </p>
    <label class="field">
      Adopting meeting: name <input
        class="input"
        {...ctx.fa("committee-conv-name")}
        value={convName}
        readonly={!ctx.isAdmin}
        oninput={(e) => (convName = e.currentTarget.value)}
      />{@render why("committee-conv-name")}
    </label>
    <label class="field">
      Adopting meeting: date <input
        class="input"
        {...ctx.fa("committee-conv-date")}
        type="date"
        value={convDate}
        readonly={!ctx.isAdmin && !mayDate}
        oninput={(e) => (convDate = e.currentTarget.value)}
      />{@render why("committee-conv-date")}
    </label>
    {#each RULES as { key, title } (key)}
      <fieldset class="rule">
        <legend>{title}</legend>
        <label class="field">
          Rule <input
            class="input"
            {...ctx.fa(`rule-${key}-label`)}
            value={ruleForm[key].label}
            readonly={!ctx.isAdmin}
            oninput={(e) => (ruleForm[key].label = e.currentTarget.value)}
          />{@render why(`rule-${key}-label`)}
        </label>
        <label class="field">
          Detail <input
            class="input"
            {...ctx.fa(`rule-${key}-detail`)}
            value={ruleForm[key].detail}
            readonly={!ctx.isAdmin}
            oninput={(e) => (ruleForm[key].detail = e.currentTarget.value)}
          />{@render why(`rule-${key}-detail`)}
        </label>
        <label class="field">
          Basis (the bylaws or authority it comes from) <input
            class="input"
            {...ctx.fa(`rule-${key}-basis`)}
            value={ruleForm[key].basis}
            readonly={!ctx.isAdmin}
            oninput={(e) => (ruleForm[key].basis = e.currentTarget.value)}
          />{@render why(`rule-${key}-basis`)}
        </label>
      </fieldset>
    {/each}
  </div>
  {#if ctx.isAdmin || mayDate}<div class="actions">
      <button class="btn" disabled={ctx.busy || ctx.blocked} onclick={() => void (mayDate ? saveDate() : saveCommittee())}>
        {mayDate ? "Save the date" : "Save committee settings"}
      </button>
    </div>{/if}
  {@render report("committee")}
  {#if committeeConflict}<p>
      <button type="button" class="btn is-plain" disabled={ctx.busy} onclick={() => void loadCurrentCommittee()}>
        Load the current settings
      </button> <span class="help">Your typing is kept until you do.</span>
    </p>{/if}
  <h4>Statuses</h4>
  <p class="help">
    Changing a status during a cycle affects proposals that already have it, so statuses change only by importing the set's <code>
      config.yml
    </code>.
  </p>
  <ul class="statuses">
    {#each set?.config.statuses ?? [] as st (st.id)}
      <li>
        <strong>{st.label}</strong>
        <span class="help">
          for {st.applies_to.join(" and ")}{#each MEANINGS.filter(([k]) => st[k]) as [, m] (m)}; {m}{/each}; recorded by {recorders(
            st,
          ).includes("member")
            ? "a member or the chair"
            : "the chair"}
        </span>
      </li>
    {/each}
  </ul>
</section>

<style>
  /* Admin.svelte's shared section rules (`.admin :global(:where(.admin-section) fieldset)`) reset margin and padding: this one names its own root too, so it outranks them. */
  .admin-section fieldset.rule {
    display: grid;
    gap: var(--s-3);
    margin-top: var(--s-4);
  }
  .admin-section fieldset.rule legend {
    font-weight: 500;
  }
  .statuses {
    padding-left: var(--s-5);
  }
</style>
