<script lang="ts">
  import { articlesTouched, combineSet, procedureFor, wordDelta } from "../core/compute";
  import { mergedLines, splitlines, type Edit } from "../core/merge/merge";
  import Redline from "../Redline.svelte";
  import { type RedlineMode } from "../core/redline";
  import { fillBlanks, groupHunks } from "../core/redline";
  import { closeSelection, dropWithdrawn, isWithdrawn, type Selection, withdrawnNoteFor } from "../core/select";
  import { selection } from "../core/state";
  import { hashFor } from "../core/route";
  import type { SetSnap } from "../core/snapshot";
  import BehindBadge from "../BehindBadge.svelte";
  import IdChip from "../IdChip.svelte";
  import ProcBadge from "../ProcBadge.svelte";
  import Editor, { type EditOpen } from "./Editor.svelte";
  import EditPopover from "./EditPopover.svelte";

  const quoteDoc = (set: SetSnap, quote: string) => {
    const first = quote.trim().split("\n")[0] ?? "";
    return set.documents.find((d) => first !== "" && d.base.text.includes(first));
  };

  const behindOf = (p: { behind?: { onto: string; result: "rebased" | "conflict" | "empty" } } | undefined) => p?.behind;
  const docTitle = (set: SetSnap, docId: string): string =>
    set.config.documents.find((d) => d.id === docId)?.title ?? docId;

  const PRINT_CSS = `@media print {
  .no-print, .easter-egg { display: none !important; }
  body, main, div, span, p, li, sup, del, ins { color: #000 !important; background: #fff !important; }
}`;

  let { set, sel }: { set: SetSnap; sel: Selection } = $props();
  const cur = $derived($selection);
  let mode = $state<RedlineMode>("redline");
  let notice = $state(false);
  let toast = $state(false);
  let withdrawnNote = $state<string[]>([]);
  let edit = $state<EditOpen | null>(null);

  // Back/forward navigation re-parses the URL (source of truth); pick it up.
  // Withdrawn PRs cannot be selected (SPEC.md §5): a shared link naming one
  // drops it with a "#x was withdrawn" notice.
  $effect(() => {
    const bySel = new Map(set.proposals.map((p) => [p.id, p]));
    const { ids: kept, dropped } = dropWithdrawn(bySel, sel.ids);
    withdrawnNote = withdrawnNoteFor(dropped);
    if (dropped.length > 0) {
      const cleaned = { ...sel, ids: kept };
      selection.set(cleaned);
      window.history.replaceState(null, "", hashFor({ kind: "combine", set: set.id, sel: cleaned }));
    } else {
      const c = selection.get();
      if (JSON.stringify(c) !== JSON.stringify(sel)) selection.set(sel);
    }
  });

  const write = (next: Selection) => {
    selection.set(next);
    window.history.replaceState(null, "", hashFor({ kind: "combine", set: set.id, sel: next }));
  };

  const byId = $derived(new Map(set.proposals.map((p) => [p.id, p])));
  const titles = $derived(Object.fromEntries(set.proposals.map((p) => [p.id, p.title])));
  const statusLabel = $derived(new Map(set.config.statuses.map((s) => [s.id, s.label])));

  // Withdrawn PRs never merge and never surface conflicts: excluded before closeSelection.
  const effIds = $derived(closeSelection(byId, dropWithdrawn(byId, cur.ids).ids));
  // Conflict-behind proposals are excluded from Combine (SPEC.md §5); their stored edits are empty.
  const conflictedIds = $derived(effIds.filter((id) => behindOf(byId.get(id))?.result === "conflict"));
  const mergeIds = $derived(effIds.filter((id) => behindOf(byId.get(id))?.result !== "conflict"));

  const combined = $derived(combineSet(set, mergeIds, cur.order));

  const blanks = $derived.by(() => {
    const out: Record<string, { label: string; candidates: string[] }> = {};
    for (const id of mergeIds) Object.assign(out, byId.get(id)?.blanks ?? {});
    return out;
  });
  const picks = $derived.by(() => {
    const out: Record<string, string> = {};
    for (const id of mergeIds) Object.assign(out, cur.blanks[id] ?? {});
    return out;
  });

  const pick = (name: string, candidate: string) => {
    const owner = mergeIds.find((id) => byId.get(id)?.blanks[name]) ?? mergeIds[0];
    if (!owner) return;
    write({ ...cur, blanks: { ...cur.blanks, [owner]: { ...cur.blanks[owner], [name]: candidate } } });
  };
  const toggle = (id: string) => {
    const target = byId.get(id);
    if (target && isWithdrawn(target)) return;
    const next = cur.ids.includes(id) ? cur.ids.filter((x) => x !== id) : [...cur.ids, id];
    const ordered = set.proposals.map((p) => p.id).filter((pid) => next.includes(pid));
    write({ ...cur, ids: ordered });
  };
  const drop = (id: string) => write({ ...cur, ids: cur.ids.filter((x) => x !== id) });

  // Per-doc derived data.
  const docs = $derived(
    set.documents.map((d) => {
      const base = splitlines(d.base.text);
      const r = combined.perDoc[d.id]!;
      const merged = mergedLines(base, r);
      const edits: Edit[] = mergeIds.flatMap((id) => (byId.get(id)?.edits[d.id] ?? []) as unknown as Edit[]);
      const touched = articlesTouched(base, edits);
      return { def: d, base, result: r, merged, touched, proc: procedureFor(set, d.id, touched) };
    }),
  );
  const ruleIndex = (label: string) => {
    const all = set.config.documents.flatMap((d) => (d.amendment_rules ?? []).map((r) => r.label));
    const i = all.indexOf(label);
    return i < 0 ? Number.MAX_SAFE_INTEGER : i;
  };
  const worst = $derived(docs.map((d) => d.proc).sort((a, b) => ruleIndex(a.label) - ruleIndex(b.label))[0]);
  const baseAll = $derived(docs.map((d) => d.def.base.text).join("\n"));
  const mergedAll = $derived(
    docs.every((d) => d.merged) ? docs.map((d) => fillBlanks(d.merged!, picks).join("\n")).join("\n") : null,
  );
  const delta = $derived(mergedAll === null ? null : wordDelta(baseAll, mergedAll));

  // Present-mode hunk anchors: hunk-{docId}-{i}.
  const hunkIds = $derived.by(() => {
    const out: string[] = [];
    for (const d of docs) {
      const hunks = groupHunks(d.base, d.result.segments);
      hunks.forEach((_, i) => out.push(`hunk-${d.def.id}-${i}`));
      if (hunks.length === 0) out.push(`doc-${d.def.id}`);
    }
    return out;
  });

  const present = $derived(!!cur.present);

  $effect(() => {
    if (!present) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "n" && e.key !== "p") return;
      const cur2 = hunkIds.findIndex((id) => {
        const el = document.getElementById(id);
        if (!el) return false;
        const r = el.getBoundingClientRect();
        return r.top >= -2 && r.top < window.innerHeight / 2;
      });
      const next = e.key === "n" ? (cur2 < 0 ? 0 : cur2 + 1) : cur2 - 1;
      const el = document.getElementById(hunkIds[Math.min(Math.max(next, 0), hunkIds.length - 1)]!);
      el?.scrollIntoView({ block: "start" });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // TANSTAAFL easter egg: disabled in Present.
  $effect(() => {
    if (present) return;
    let buf = "";
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (!/^[a-zA-Z]$/.test(e.key)) return;
      buf = (buf + e.key.toLowerCase()).slice(-8);
      if (buf.endsWith("tanstaafl")) {
        buf = "";
        toast = true;
        clearTimeout(timer);
        timer = setTimeout(() => (toast = false), 6000);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      clearTimeout(timer);
    };
  });

  const cleanText = () =>
    docs
      .map((d) => {
        const head = `# ${docTitle(set, d.def.id)}`;
        const body = d.merged ? fillBlanks(d.merged, picks).join("\n") : "(conflict — resolve first)";
        return `${head}\n\n${body}`;
      })
      .join("\n\n");
  const markdown = () =>
    `# Combined text — ${set.config.name}\n\nSelection: ${effIds.map((id) => `#${id}`).join(", ")}\n\n${cleanText()}\n`;
  const downloadMd = () => {
    const url = URL.createObjectURL(new Blob([markdown()], { type: "text/markdown" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "combine.md";
    a.click();
    URL.revokeObjectURL(url);
  };
  const copyText = async () => {
    await navigator.clipboard.writeText(cleanText());
  };
  const copyLink = async () => {
    await navigator.clipboard.writeText(window.location.href);
  };

  // Notice print view: committed text only (SPEC.md §8). A behind package member blocks it.
  const pkgStatuses = $derived(new Set(set.config.statuses.filter((s) => s.in_package).map((s) => s.id)));
  const pkg = $derived(set.proposals.filter((p) => pkgStatuses.has(p.status) && !isWithdrawn(p)));
  const behind = $derived(pkg.filter((p) => behindOf(p)));
  const singleOf = (id: string) => combineSet(set, [id]);
</script>

{#snippet porcupine()}
  <svg
    class="easter-egg"
    width="20"
    height="20"
    viewBox="0 0 20 20"
    role="img"
    aria-label="Net reduction in rules. The porcupine approves."
  >
    <title>Net reduction in rules. The porcupine approves.</title>
    <ellipse cx="10" cy="12" rx="7" ry="5" fill="none" stroke="currentColor" stroke-width="1.4" />
    {#each [[4, 9, 6, 4], [7, 8, 8, 3], [10, 8, 11, 3], [13, 8, 14, 4], [16, 9, 17, 5]] as line, i (i)}
      <line x1={line[0]} y1={line[1]} x2={line[2]} y2={line[3]} stroke="currentColor" stroke-width="1.2" />
    {/each}
    <circle cx="15.5" cy="11" r="0.9" fill="currentColor" />
  </svg>
{/snippet}

<main style={present ? "font-size: 1.4em; line-height: 1.6" : undefined}>
  <style>{PRINT_CSS}</style>
  <EditPopover onPropose={(quote) => (edit = { quote })} onComment={(quote) => (edit = { quote, commentOnly: true })} />
  {#if edit}
    {@const first = quoteDoc(set, edit.quote) ?? set.documents[0]!}
    <Editor
      {set}
      docId={first.id}
      baseText={first.base.text}
      baseSha={first.base.sha}
      open={edit}
      onClose={() => (edit = null)}
    />
  {/if}
  {#if !present}
    <aside class="no-print">
      <h2>Selection</h2>
      <ul>
        {#each set.proposals as p (p.id)}
          <li>
            <label>
              <input type="checkbox" checked={cur.ids.includes(p.id)} disabled={isWithdrawn(p)} onchange={() => toggle(p.id)} />
              <IdChip id={p.id} /> {p.title}
              <small>{isWithdrawn(p) ? "Withdrawn" : (statusLabel.get(p.status) ?? p.status)}</small>
              {#if behindOf(p)}<BehindBadge onto={behindOf(p)!.onto} result={behindOf(p)!.result} />{/if}
            </label>
          </li>
        {/each}
      </ul>
      <p>
        Effective: {effIds.length ? effIds.map((id) => `#${id}`).join(", ") : "(empty)"}
      </p>
    </aside>
  {/if}
  <div class="no-print">
    {#if !present}
      <label>
        View
        <select value={mode} oninput={(e) => (mode = e.currentTarget.value as RedlineMode)}>
          <option value="redline">Redline</option>
          <option value="clean">Clean</option>
          <option value="changes-only">Changes only</option>
        </select>
      </label>
    {/if}
    <button type="button" onclick={() => write({ ...cur, present: present ? undefined : true })}>
      {present ? "Exit present" : "Present"}
    </button>
    {#if !present}
      <button type="button" onclick={copyLink}>Share link</button>
      <button type="button" onclick={downloadMd}>Markdown</button>
      <button type="button" onclick={copyText}>Copy text</button>
      <button type="button" onclick={() => window.print()}>Print</button>
      <button type="button" onclick={() => (notice = !notice)}>{notice ? "Hide notice" : "Notice"}</button>
    {/if}
  </div>
  {#if worst?.label}
    <p>
      Procedure: <ProcBadge label={worst.label} detail={worst.detail} />
    </p>
  {/if}
  {#if delta !== null}
    <p>
      <span>
        {delta >= 0 ? `+${delta}` : `${delta}`} words vs base
      </span>
      {#if !present && delta < 0}{@render porcupine()}{/if}
    </p>
  {/if}
  {#if withdrawnNote.length > 0}
    <p>
      <small>{withdrawnNote.map((id) => `#${id} was withdrawn`).join("; ")}.</small>
    </p>
  {/if}
  {#if conflictedIds.length > 0}
    <p>
      <small>
        Excluded from this combination (conflicts with newer base; update first):
        {conflictedIds.map((id) => `#${id}`).join(", ")}.
      </small>
    </p>
  {/if}
  {#each combined.warnings.filter((w) => w.startsWith("Declared alternatives")) as w, i (i)}
    <p>
      <small>{w}</small>
    </p>
  {/each}
  {#each combined.orderSwaps as s, i (i)}
    <p>
      <small>
        Soft conflict in {s.doc}: #{s.a} auto-ordered before #{s.b}.
        <button type="button" class="no-print" onclick={() => write({ ...cur, order: [s.a, s.b] })}>Swap order</button>
      </small>
    </p>
  {/each}
  {#if effIds.length === 0}<p>Select proposals to combine.</p>{/if}
  {#each docs as d (d.def.id)}
    <section id={`doc-${d.def.id}`}>
      <h2>{docTitle(set, d.def.id)}</h2>
      {#if d.proc.label}
        <p>
          <ProcBadge label={d.proc.label} detail={d.proc.detail} />
        </p>
      {/if}
      {#if present}
        {@const hunks = groupHunks(d.base, d.result.segments)}
        {#if hunks.length === 0}
          <p>(no changes)</p>
        {:else}
          <Redline
            base={d.base}
            segments={d.result.segments}
            mode="changes-only"
            blanks={blanks}
            picks={picks}
            onPick={pick}
            onDrop={drop}
            titles={titles}
            linkFor={(id) => hashFor({ kind: "proposal", set: set.id, id })}
            idPrefix={`hunk-${d.def.id}`}
          />
        {/if}
      {:else}
        <Redline
          base={d.base}
          segments={d.result.segments}
          mode={mode}
          blanks={blanks}
          picks={picks}
          onPick={pick}
          onDrop={drop}
          titles={titles}
          linkFor={(id) => hashFor({ kind: "proposal", set: set.id, id })}
        />
      {/if}
    </section>
  {/each}
  {#if notice}
    {#if behind.length > 0}
      <section>
        <h2>Notice — behind package members</h2>
        <p>
          {behind.length} package {behind.length === 1 ? "proposal is" : "proposals are"} behind and must be updated first: {behind.map((p) => `#${p.id}`).join(", ")}.
        </p>
        <button type="button" onclick={() => write({ ...cur, ids: pkg.map((p) => p.id) })}>Update all</button>
      </section>
    {:else}
      <section>
        <h2>Notice of proposed amendments</h2>
        <p>
          Scope of notice: exactly the adopted package below ({pkg.map((p) => `#${p.id}`).join(", ")}); text is the committed snapshot text as-is.
        </p>
        {#each pkg as p (p.id)}
          {@const single = singleOf(p.id)}
          {@const procs = Object.entries(p.edits).flatMap(([docId, tuples]) => {
            const doc = set.documents.find((x) => x.id === docId);
            if (!doc) return [];
            const touched = articlesTouched(splitlines(doc.base.text), tuples as unknown as Edit[]);
            return [procedureFor(set, docId, touched)];
          })}
          {@const top = procs.sort((a, b) => ruleIndex(a.label) - ruleIndex(b.label))[0]}
          <article>
            <h3>
              #{p.id} — {p.title}
            </h3>
            {#if top?.label}<ProcBadge label={top.label} detail={top.detail} />{/if}
            {#if p.alternatives.length > 0}
              <p>
                Alternatives:
                {#each p.alternatives as alt, i (alt)}
                  <span>
                    {#if i > 0}, {/if}
                    <a href={`#/${set.id}/p/${alt}`}>#{alt}</a>
                  </span>
                {/each}
              </p>
            {/if}
            {#each Object.entries(p.edits) as [docId, tuples] (docId)}
              {@const doc = set.documents.find((x) => x.id === docId)}
              {#if doc}
                {@const r = single.perDoc[docId]}
                {@const b = splitlines(doc.base.text)}
                <div>
                  <h4>{docId}</h4>
                  {#each (tuples as unknown as Edit[]) as t, i (i)}
                    <div>
                      <p>Current:</p>
                      {#each (splitlines(doc.base.text).slice(t[0], t[1]).join("\n") || "(insertion point)").split("\n") as l, k (k)}
                        <p>{l}</p>
                      {/each}
                      <p>Proposed:</p>
                      {#each (t[2].join("\n") || "(deletion)").split("\n") as l, k (k)}
                        <p>{l}</p>
                      {/each}
                    </div>
                  {/each}
                  {#if r}
                    <Redline
                      base={b}
                      segments={r.segments}
                      mode="redline"
                      blanks={p.blanks}
                      picks={cur.blanks[p.id] ?? {}}
                      onPick={(name, cand) =>
                        write({
                          ...cur,
                          blanks: { ...cur.blanks, [p.id]: { ...cur.blanks[p.id], [name]: cand } },
                        })}
                      titles={titles}
                      linkFor={(id) => hashFor({ kind: "proposal", set: set.id, id })}
                    />
                  {/if}
                </div>
              {/if}
            {/each}
            {#if Object.keys(p.blanks).length > 0}
              <div>
                <h4>Blanks</h4>
                <ul>
                  {#each Object.entries(p.blanks) as [bname, b] (bname)}
                    <li>
                      {bname} ({b.label}): every candidate: {b.candidates.join(" / ") || "(none)"}
                      {cur.blanks[p.id]?.[bname] ? ` — picked: ${cur.blanks[p.id]![bname]}` : ""}
                    </li>
                  {/each}
                </ul>
              </div>
            {/if}
          </article>
        {/each}
      </section>
    {/if}
  {/if}
  {#if !present && toast}
    <div class="no-print easter-egg" role="status" aria-live="polite">
      There ain&apos;t no such thing as a free lunch. (This software is, though: public domain.)
    </div>
  {/if}
</main>

<style>
  aside ul {
    list-style: none;
    padding: 0;
  }
  aside li {
    margin-bottom: var(--space-1);
  }
  section[id^="doc-"] {
    margin-top: var(--space-3);
  }
</style>
