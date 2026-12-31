<script lang="ts">
  import { tick } from "svelte";
  import { hashFor } from "../../core/route";
  import { wordChanges } from "../../core/edit/changes";
  import { splitMotion, type Motion } from "../../core/edit/motions";
  import { linesOfWording, wordingOf } from "../../core/edit/split";
  import { pastedWording } from "../../core/edit/paste";
  import { visible } from "../stripHidden";
  import DependsField from "./DependsField.svelte";
  import EditorReview from "./EditorReview.svelte";

  let {
    rows,
    current,
    fieldName,
    target,
    setId,
    disabled,
    stale = false,
    asksDepends,
    issue,
    onChange,
  }: {
    rows: Motion[];
    current: string;
    fieldName: (heading: string) => string;
    target: string;
    setId: string;
    disabled: boolean;
    stale?: boolean;
    /** Proposals of their own, not amendments, so each may say what it depends on. */
    asksDepends: boolean;
    issue?: { key: string; message: string; href?: string } | null;
    onChange: (rows: Motion[]) => void;
  } = $props();

  const uid = $props.id();
  let excluded = $state<Record<string, string[]>>({});
  const patch = (motion: Motion, changes: Partial<Motion>) =>
    onChange(rows.map((row) => (row.filingKey === motion.filingKey ? { ...row, ...changes } : row)));
  const focus = async (key: string) => {
    await tick();
    document.getElementById(uid + "-" + key)?.focus();
  };
  const remove = (row: Motion) => {
    if (!window.confirm("Remove this draft and discard its wording and reasons?")) return;
    const index = rows.indexOf(row);
    const next = rows[index + 1] ?? rows[index - 1];
    onChange(rows.filter((r) => r !== row));
    if (next) void focus(next.filingKey);
  };
  const split = (row: Motion, wording: string, selected: string[]) => {
    const pair = splitMotion(current, { ...row, wording }, new Set(selected), [], crypto.randomUUID());
    if (!pair) return;
    delete excluded[row.filingKey];
    onChange(rows.flatMap((r) => (r === row ? pair : [r])));
    void focus(pair[1].filingKey);
  };
</script>

<div class="motions">
  {#each rows as row, i (row.filingKey)}
    {@const locked = disabled || !!row.filed || !!row.pendingHash}
    {@const lines = linesOfWording(row.wording)}
    {@const wording = wordingOf(lines, 0, lines.length)}
    {@const changes = wordChanges(current, wording)
      .filter((c) => c.spacing !== "none")
      .map((c) => ({ ...c, included: !excluded[row.filingKey]?.includes(c.key) }))}
    {@const selection = changes.filter((c) => c.included).map((c) => c.key)}
    <fieldset>
      <legend>Draft {i + 1}</legend>
      {#if row.filed}
        <p role="status">
          Filed as #{row.filed.id}. <a href={hashFor({ kind: "proposal", set: setId, id: row.filed.id })}>Go to #{row.filed.id}</a>
        </p>
      {:else if row.pendingHash}
        <p class="meta">This draft is locked until its filing is confirmed or refused.</p>
      {/if}
      {#if issue?.key === row.filingKey}
        <p class="notice" role="alert" tabindex="-1" data-motion-issue>
          {issue.message}
          {#if issue.href}<a href={issue.href}>Open filing</a>{/if}
        </p>
      {/if}
      <label class="field">
        Title
        <input
          id={uid + "-" + row.filingKey}
          value={row.title}
          maxlength="120"
          readonly={locked}
          oninput={(e) => patch(row, { title: visible(e.currentTarget) })}
        />
      </label>
      <label class="field">
        Wording
        <textarea
          value={row.wording}
          rows="4"
          readonly={locked}
          oninput={(e) => {
            delete excluded[row.filingKey];
            patch(row, { wording: visible(e.currentTarget) });
          }}
          onpaste={(e) => {
            // A clipboard with no text in it leaves the selection as it is.
            if (locked || !e.clipboardData?.getData("text/plain")) return;
            const pasted = pastedWording(e.clipboardData.getData("text/plain"));
            e.preventDefault();
            const field = e.currentTarget;
            field.setRangeText(pasted, field.selectionStart, field.selectionEnd, "end");
            delete excluded[row.filingKey];
            patch(row, { wording: field.value });
          }}></textarea>
      </label>
      {#if stale}<p class="meta">{target}</p>{:else}<EditorReview
          {target}
          passages={[{ key: 0, label: "Exact changes", changes }]}
          canChoose={!locked}
          showChanges
          choiceLabel="Keep in first draft if split"
          onToggle={(_, key, included) => {
            const keys = excluded[row.filingKey] ?? [];
            excluded[row.filingKey] = included ? keys.filter((k) => k !== key) : [...keys, key];
          }}
        />{/if}
      {#if selection.length > 0 && selection.length < changes.length && !locked}
        <button type="button" class="btn" onclick={() => split(row, wording, selection)}>Split this draft</button>
      {/if}
      <section class="result" aria-label="Resulting wording"><p>{wording || "Passage removed."}</p></section>
      {#each row.sections as section, j (j)}
        <label class="field">
          {fieldName(section.heading)}
          <textarea
            value={section.text}
            rows="2"
            readonly={locked}
            oninput={(e) => patch(row, { sections: row.sections.map((s, k) => (k === j ? { ...s, text: visible(e.currentTarget) } : s)) })}
          ></textarea>
        </label>
      {/each}
      {#each row.blanks as blank, j (j)}
        {#if row.wording.includes("[[" + blank.name + "]]")}
          <label class="field">
            Blank label
            <input
              value={blank.label}
              readonly={locked}
              oninput={(e) =>
                patch(row, {
                  blanks: row.blanks.map((b, k) => (k === j ? { ...b, label: e.currentTarget.value } : b)),
                })}
            />
          </label>
          <label class="field">
            Options, one per line
            <textarea
              value={blank.options.join("\n")}
              rows="2"
              readonly={locked}
              oninput={(e) =>
                patch(row, {
                  blanks: row.blanks.map((b, k) => (k === j ? { ...b, options: e.currentTarget.value.split("\n") } : b)),
                })}></textarea>
          </label>
        {/if}
      {/each}
      {#if asksDepends}
        <DependsField value={row.condition ?? ""} readonly={locked} onInput={(condition) => patch(row, { condition })} />
      {/if}
      {#if row.competing}<p class="meta">Competing version of #{row.competing}.</p>{/if}
      {#if !locked && rows.length > 1}
        <button type="button" class="btn is-plain" onclick={() => remove(row)}>Remove draft</button>
      {/if}
    </fieldset>
  {/each}
</div>

<style>
  .motions {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 17rem), 1fr));
    gap: var(--s-4);
    align-items: start;
  }
  fieldset {
    display: grid;
    gap: var(--s-3);
    min-inline-size: 0;
    margin: 0;
    padding: var(--s-3);
    border: 1px solid var(--line);
    border-radius: var(--r-2);
    overflow-wrap: anywhere;
  }
  .result {
    font-family: var(--serif);
    font-size: var(--t-read);
    white-space: pre-wrap;
  }
</style>
