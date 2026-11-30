<script lang="ts">
  // Admin › New term (SPEC §11, §19, #15): close a convention cycle one confirmed step at a time. Slice 1: the restore-point
  // backup, then each document's officially published text imported (with the word-count check) or marked unchanged.
  // Admin renders this inside {#key set.id}, so nothing typed or done here carries over to another set.
  import type { Snippet } from "svelte";
  import { bodyStats, compareWarning, composeDocument, importDocument, type ImportedDocument } from "../core/admin";
  import { send, type Outcome } from "../core/client";
  import { refreshSnapshot } from "../core/state";
  import type { SetSnapshot } from "../core/snapshot";

  let { set, busy, blocked, run, exportBackup, report }: {
    set: SetSnapshot;
    busy: boolean;
    blocked: boolean;
    run: (where: string, label: string, request: () => Promise<Outcome>) => Promise<Record<string, unknown> | null>;
    exportBackup: () => Promise<boolean>;
    report: Snippet<[string]>;
  } = $props();

  const AREA = "new-term";
  const MAX_ADOPTED = 500; // the Worker refuses a longer front-matter value
  // Per session only: a reload starts again from the backup, so no step is ever taken on a record nobody has copied.
  let backedUp = $state(false);
  let pasted = $state<Record<string, string>>({});
  let adopted = $state<Record<string, string>>({});
  // The exact text the admin confirmed despite the comparison warning: any other text (a new paste, a refreshed stored text) asks again.
  let confirmed = $state<Record<string, string>>({});
  let done = $state<Record<string, "imported" | "same" | "unchanged">>({});
  // A document whose stored text changed under a refused import: the page now compares with the current one.
  let moved = $state<Record<string, boolean>>({});

  type Doc = SetSnapshot["documents"][number];
  type Prepared = { built: ImportedDocument; text: string; warning: string | null };
  const titleOf = (id: string) => set.config.documents.find((d) => d.id === id)?.title ?? id;
  const conv = $derived(set.config["convention"] as { name: string; date: string } | undefined);
  const adoptedOf = (id: string) => adopted[id] ?? (conv ? `${conv.date} (${conv.name})` : "");
  const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
  // Keyed by what each result depends on, so typing in one document does not rebuild the others.
  const cache = new Map<string, { key: string; value: Prepared }>();
  /** What each pasted document becomes: the import's report, the text to store, and how it compares with the stored one. */
  const prepared = $derived(Object.fromEntries(set.documents.filter((d) => (pasted[d.id] ?? "").trim()).map((d): [string, Prepared] => {
    const key = `${d.base.sha}|${adoptedOf(d.id)}|${pasted[d.id]}`;
    const hit = cache.get(d.id);
    if (hit?.key === key) return [d.id, hit.value];
    const built = importDocument(pasted[d.id]!, d.base.text);
    const text = composeDocument(built, d.base.text, adoptedOf(d.id));
    const value = { built, text, warning: compareWarning(d.base.text, text) };
    cache.set(d.id, { key, value });
    return [d.id, value];
  })));
  const ready = (id: string): boolean => {
    const p = prepared[id];
    return !!p && p.built.errors.length === 0 && (!p.warning || confirmed[id] === p.text);
  };
  const allDone = $derived(set.documents.length > 0 && set.documents.every((d) => done[d.id]));
  const lines = (list: Array<{ line: number; text: string }>) => list.map((d) => `${d.text} (line ${d.line})`).join(", ");

  const backup = async () => {
    if (await exportBackup()) backedUp = true;
  };
  const readFile = async (id: string, input: HTMLInputElement) => {
    const f = input.files?.[0];
    if (f) pasted = { ...pasted, [id]: await f.text() };
    input.value = ""; // choosing the same file again (after editing the paste) reads it again
  };
  const importOne = async (doc: Doc) => {
    const p = prepared[doc.id];
    if (!p || !ready(doc.id)) return;
    const sentSha = doc.base.sha;
    moved = { ...moved, [doc.id]: false };
    const data = await run(AREA, `${titleOf(doc.id)}: import finished.`, () => send("/api/admin/import-document", { set: set.id, doc: doc.id, expectedSha: sentSha, text: p.text }));
    if (data) {
      done = { ...done, [doc.id]: data["changed"] === false ? "same" : "imported" };
      return;
    }
    // Refused (most likely another import landed): read the record again so the comparison and the next try use the stored text as it is now.
    if (!blocked) {
      await refreshSnapshot().catch(() => undefined);
      moved = { ...moved, [doc.id]: set.documents.find((d) => d.id === doc.id)?.base.sha !== sentSha };
    }
  };
</script>

<p class="help">At the end of a convention cycle: take a backup, then bring in the text the organization published. Each step opens when the one before it is done.</p>
<ol class="steps">
  <li>
    <h4>Download a backup</h4>
    <p class="help">A restore point taken before anything changes. Keep it outside Cloudflare.</p>
    {#if backedUp}<p>Done: backup downloaded.</p>{/if}
    <div class="actions"><button class="btn" disabled={busy} onclick={() => void backup()}>{backedUp ? "Download another backup" : "Download a backup"}</button></div>
  </li>
  <li>
    <h4>Import the published text</h4>
    <p class="help">Paste each document as the organization published it, or choose its file. Never type the convention's changes in by hand: only the published text says what was adopted. Text copied from a PDF is put back together: page numbers and cover lines are taken out, broken lines are joined, and articles and sections become headings. Check the result before importing.</p>
    {#if backedUp}
      {#each set.documents as doc (doc.id)}
        {@const p = prepared[doc.id]}
        {@const title = titleOf(doc.id)}
        {@const was = bodyStats(doc.base.text)}
        <section aria-labelledby={`nt-${doc.id}`}>
          <h5 id={`nt-${doc.id}`}>{title}</h5>
          <p role="status">{#if moved[doc.id] && !done[doc.id]}The stored text changed since this page was loaded (another import). The comparison below now uses it: check it before importing again.{/if}</p>
          {#if done[doc.id]}
            <p>Done: {done[doc.id] === "imported" ? "the published text is imported." : done[doc.id] === "same" ? "the published text is the one already stored; nothing changed." : "marked unchanged."}</p>
          {:else}
            <div class="fields">
              <label class="field">Published text
                <textarea class="input" rows={8} aria-label={`Published text, ${title}`} aria-invalid={p?.built.errors.length ? true : undefined} aria-describedby={p?.built.errors.length ? `nt-${doc.id}-error` : undefined} value={pasted[doc.id] ?? ""} oninput={(e) => (pasted = { ...pasted, [doc.id]: e.currentTarget.value })}></textarea>
                {#if p?.built.errors.length}<span class="error" aria-hidden="true" id={`nt-${doc.id}-error`}>{p.built.errors.join("; ")}</span>{/if}
              </label>
              <label class="field">…or choose a file <input class="input" type="file" accept=".md,.txt" aria-label={`…or choose a file, ${title}`} onchange={(e) => void readFile(doc.id, e.currentTarget)} /></label>
              <label class="field">Adopted (when and by whom) <input class="input" maxlength={MAX_ADOPTED} aria-label={`Adopted (when and by whom), ${title}`} value={adoptedOf(doc.id)} oninput={(e) => (adopted = { ...adopted, [doc.id]: e.currentTarget.value })} /></label>
            </div>
            {#if p}
              {@const now = bodyStats(p.text)}
              <p>Pasted {plural(p.built.sourceWords, "word")}, built {p.built.builtWords}. Stored now: {plural(was.words, "word")}, {plural(was.headings, "heading")}, {plural(was.paragraphs, "paragraph")}; this text: {plural(now.words, "word")}, {plural(now.headings, "heading")}, {plural(now.paragraphs, "paragraph")}.</p>
              {#if p.built.dropped.length}<p>Taken out: {lines(p.built.dropped)}.</p>{/if}
              {#if p.built.hyphenated.length}<p>Joined across a line end (check each is one word): {lines(p.built.hyphenated)}.</p>{/if}
              {#if p.built.repeated.length}<p>These lines repeat; take out any page header or footer: {p.built.repeated.join(" · ")}.</p>{/if}
              {#if p.built.wrapped.length}<p>These Markdown lines look broken mid-sentence; join them in the paste if so: {lines(p.built.wrapped)}.</p>{/if}
              <label class="field">Text to import, one sentence per line <textarea class="input" rows={12} readonly aria-label={`Text to import, one sentence per line, ${title}`} value={p.text}></textarea></label>
              {#if p.warning}
                <p class="warn">{p.warning}</p>
                <label class="field"><span><input type="checkbox" checked={confirmed[doc.id] === p.text} onchange={(e) => (confirmed = { ...confirmed, [doc.id]: e.currentTarget.checked ? p.text : "" })} /> I checked the difference; import this text.</span></label>
              {/if}
            {/if}
            <div class="actions">
              <button class="btn" aria-label={`Import ${title}`} disabled={busy || blocked || !ready(doc.id)} onclick={() => void importOne(doc)}>Import</button>
              <button class="btn is-plain" aria-label={`Nothing changed, ${title}`} disabled={busy || blocked} onclick={() => (done = { ...done, [doc.id]: "unchanged" })}>Nothing changed</button>
            </div>
          {/if}
        </section>
      {/each}
      {#if allDone}<p>Done: every document is imported or unchanged.</p>{/if}
    {/if}
  </li>
</ol>
{@render report(AREA)}

<style>
  /* Admin's section rules do not reach into this component: the same spacing and action row, from tokens only. */
  .steps { padding-left: var(--s-5); }
  .steps > li + li { margin-top: var(--s-6); }
  h4 { margin-top: var(--s-6); }
  section { margin-top: var(--s-5); }
  .field, .fields, p { max-width: var(--measure); }
  .field { margin-top: var(--s-4); }
  .actions { display: flex; flex-wrap: wrap; gap: var(--s-3); align-items: center; margin-top: var(--s-4); }
  .warn { color: var(--danger); }
</style>
