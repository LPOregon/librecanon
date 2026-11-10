import { useEffect, useMemo, useState } from "react";
import { useStore } from "@nanostores/react";
import { selection } from "../core/state";
import { articlesTouched, combineSet, procedureFor, wordDelta } from "../core/compute";
import { mergedLines, splitlines, type Edit } from "../core/merge/merge";
import { Redline, type RedlineMode } from "../redline";
import { fillBlanks, groupHunks } from "../core/redline";
import { closeSelection, dropWithdrawn, isWithdrawn, type Selection } from "../core/select";
import { hashFor } from "../core/route";
import type { Proposal, SetSnap } from "../core/snapshot";
import { BehindBadge, IdChip, ProcBadge } from "../ui";
import { Editor, EditPopover, type EditOpen } from "./Editor";

const quoteDoc = (set: SetSnap, quote: string) => {
  const first = quote.trim().split("\n")[0] ?? "";
  return set.documents.find((d) => first !== "" && d.base.text.includes(first));
};

const behindOf = (p: Proposal | undefined) => p?.behind;
const docTitle = (set: SetSnap, docId: string): string =>
  set.config.documents.find((d) => d.id === docId)?.title ?? docId;

const PRINT_CSS = `@media print {
  .no-print, .easter-egg { display: none !important; }
  body, main, div, span, p, li, sup, del, ins { color: #000 !important; background: #fff !important; }
}`;

function Porcupine() {
  return (
    <svg
      className="easter-egg"
      width="20"
      height="20"
      viewBox="0 0 20 20"
      role="img"
      aria-label="Net reduction in rules. The porcupine approves."
    >
      <title>Net reduction in rules. The porcupine approves.</title>
      <ellipse cx="10" cy="12" rx="7" ry="5" fill="none" stroke="currentColor" strokeWidth="1.4" />
      {[
        [4, 9, 6, 4],
        [7, 8, 8, 3],
        [10, 8, 11, 3],
        [13, 8, 14, 4],
        [16, 9, 17, 5],
      ].map(([x1, y1, x2, y2], i) => (
        <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke="currentColor" strokeWidth="1.2" />
      ))}
      <circle cx="15.5" cy="11" r="0.9" fill="currentColor" />
    </svg>
  );
}

/** URL-sync notice: a link naming withdrawn proposals names them; a clean link clears the notice. */
export function withdrawnNoteFor(dropped: string[]): string[] {
  return [...dropped];
}

export function Combine({ set, sel }: { set: SetSnap; sel: Selection }) {
  const cur = useStore(selection);
  const [mode, setMode] = useState<RedlineMode>("redline");
  const [notice, setNotice] = useState(false);
  const [toast, setToast] = useState(false);
  const [withdrawnNote, setWithdrawnNote] = useState<string[]>([]);
  const [edit, setEdit] = useState<EditOpen | null>(null);

  // Back/forward navigation re-parses the URL (source of truth); pick it up.
  // Withdrawn PRs cannot be selected (SPEC.md §5): a shared link naming one
  // drops it with a "#x was withdrawn" notice.
  useEffect(() => {
    const bySel = new Map(set.proposals.map((p) => [p.id, p]));
    const { ids: kept, dropped } = dropWithdrawn(bySel, sel.ids);
    setWithdrawnNote(withdrawnNoteFor(dropped));
    if (dropped.length > 0) {
      const cleaned = { ...sel, ids: kept };
      selection.set(cleaned);
      window.history.replaceState(null, "", hashFor({ kind: "combine", set: set.id, sel: cleaned }));
    } else {
      const c = selection.get();
      if (JSON.stringify(c) !== JSON.stringify(sel)) selection.set(sel);
    }
  }, [sel, set]);

  const write = (next: Selection) => {
    selection.set(next);
    window.history.replaceState(null, "", hashFor({ kind: "combine", set: set.id, sel: next }));
  };

  const byId = useMemo(() => new Map(set.proposals.map((p) => [p.id, p])), [set]);
  const titles = useMemo(() => Object.fromEntries(set.proposals.map((p) => [p.id, p.title])), [set]);
  const statusLabel = useMemo(
    () => new Map(set.config.statuses.map((s) => [s.id, s.label])),
    [set],
  );
  const present = !!cur.present;

  // Withdrawn PRs never merge and never surface conflicts: excluded before closeSelection.
  const effIds = useMemo(() => closeSelection(byId, dropWithdrawn(byId, cur.ids).ids), [byId, cur.ids]);
  // Conflict-behind proposals are excluded from Combine (SPEC.md §5); their stored edits are empty.
  const conflictedIds = useMemo(
    () => effIds.filter((id) => behindOf(byId.get(id))?.result === "conflict"),
    [byId, effIds],
  );
  const mergeIds = useMemo(
    () => effIds.filter((id) => behindOf(byId.get(id))?.result !== "conflict"),
    [byId, effIds],
  );
  const combined = useMemo(
    () => combineSet(set, mergeIds, cur.order),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [set, JSON.stringify(mergeIds), cur.order && cur.order.join(">")],
  );

  const blanks = useMemo(() => {
    const out: Record<string, { label: string; candidates: string[] }> = {};
    for (const id of mergeIds) Object.assign(out, byId.get(id)?.blanks ?? {});
    return out;
  }, [byId, mergeIds]);
  const picks = useMemo(() => {
    const out: Record<string, string> = {};
    for (const id of mergeIds) Object.assign(out, cur.blanks[id] ?? {});
    return out;
  }, [cur.blanks, mergeIds]);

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
  const docs = useMemo(
    () =>
      set.documents.map((d) => {
        const base = splitlines(d.base.text);
        const r = combined.perDoc[d.id]!;
        const merged = mergedLines(base, r);
        const edits: Edit[] = mergeIds.flatMap(
          (id) => (byId.get(id)?.edits[d.id] ?? []) as unknown as Edit[],
        );
        const touched = articlesTouched(base, edits);
        return { def: d, base, result: r, merged, touched, proc: procedureFor(set, d.id, touched) };
      }),
    [set, byId, combined, mergeIds],
  );
  const ruleIndex = (label: string) => {
    const all = set.config.documents.flatMap((d) => (d.amendment_rules ?? []).map((r) => r.label));
    const i = all.indexOf(label);
    return i < 0 ? Number.MAX_SAFE_INTEGER : i;
  };
  const worst = docs.map((d) => d.proc).sort((a, b) => ruleIndex(a.label) - ruleIndex(b.label))[0];
  const baseAll = docs.map((d) => d.def.base.text).join("\n");
  const mergedAll = docs.every((d) => d.merged)
    ? docs.map((d) => fillBlanks(d.merged!, picks).join("\n")).join("\n")
    : null;
  const delta = mergedAll === null ? null : wordDelta(baseAll, mergedAll);

  // Present-mode hunk anchors: hunk-{docId}-{i}.
  const hunkIds = useMemo(() => {
    const out: string[] = [];
    for (const d of docs) {
      const hunks = groupHunks(d.base, d.result.segments);
      hunks.forEach((_, i) => out.push(`hunk-${d.def.id}-${i}`));
      if (hunks.length === 0) out.push(`doc-${d.def.id}`);
    }
    return out;
  }, [docs]);

  useEffect(() => {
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
  }, [present, hunkIds]);

  // TANSTAAFL easter egg: disabled in Present.
  useEffect(() => {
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
        setToast(true);
        clearTimeout(timer);
        timer = setTimeout(() => setToast(false), 6000);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      clearTimeout(timer);
    };
  }, [present]);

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
  const pkgStatuses = new Set(set.config.statuses.filter((s) => s.in_package).map((s) => s.id));
  const pkg = set.proposals.filter((p) => pkgStatuses.has(p.status) && !isWithdrawn(p));
  const behind = pkg.filter((p) => behindOf(p));
  const singleOf = (id: string) => combineSet(set, [id]);

  return (
    <main style={present ? { fontSize: "1.4em", lineHeight: 1.6 } : undefined}>
      <style>{PRINT_CSS}</style>
      <EditPopover onPropose={(quote) => setEdit({ quote })} onComment={(quote) => setEdit({ quote, commentOnly: true })} />
      {edit &&
        (() => {
          const first = quoteDoc(set, edit.quote) ?? set.documents[0]!;
          return (
            <Editor
              set={set}
              docId={first.id}
              baseText={first.base.text}
              baseSha={first.base.sha}
              open={edit}
              onClose={() => setEdit(null)}
            />
          );
        })()}
      {!present && (
        <aside className="no-print">
          <h2>Selection</h2>
          <ul>
            {set.proposals.map((p) => (
              <li key={p.id}>
                <label>
                  <input type="checkbox" checked={cur.ids.includes(p.id)} disabled={isWithdrawn(p)} onChange={() => toggle(p.id)} />{" "}
                  <IdChip id={p.id} /> {p.title}{" "}
                  <small>{isWithdrawn(p) ? "Withdrawn" : (statusLabel.get(p.status) ?? p.status)}</small>{" "}
                  {behindOf(p) && <BehindBadge onto={p.behind!.onto} result={p.behind!.result} />}
                </label>
              </li>
            ))}
          </ul>
          <p>
            Effective: {effIds.length ? effIds.map((id) => `#${id}`).join(", ") : "(empty)"}
          </p>
        </aside>
      )}
      <div className="no-print">
        {!present && (
          <>
            <label>
              View{" "}
              <select value={mode} onChange={(e) => setMode(e.target.value as RedlineMode)}>
                <option value="redline">Redline</option>
                <option value="clean">Clean</option>
                <option value="changes-only">Changes only</option>
              </select>
            </label>{" "}
          </>
        )}
        <button type="button" onClick={() => write({ ...cur, present: present ? undefined : true })}>
          {present ? "Exit present" : "Present"}
        </button>
        {!present && (
          <>
            {" "}
            <button type="button" onClick={copyLink}>
              Share link
            </button>{" "}
            <button type="button" onClick={downloadMd}>
              Markdown
            </button>{" "}
            <button type="button" onClick={copyText}>
              Copy text
            </button>{" "}
            <button type="button" onClick={() => window.print()}>
              Print
            </button>{" "}
            <button type="button" onClick={() => setNotice((v) => !v)}>
              {notice ? "Hide notice" : "Notice"}
            </button>
          </>
        )}
      </div>
      {worst?.label ? (
        <p>
          Procedure: <ProcBadge label={worst.label} detail={worst.detail} />
        </p>
      ) : null}
      {delta !== null && (
        <p>
          <span>
            {delta >= 0 ? `+${delta}` : `${delta}`} words vs base
          </span>{" "}
          {!present && delta < 0 && <Porcupine />}
        </p>
      )}
      {withdrawnNote.length > 0 && (
        <p>
          <small>{withdrawnNote.map((id) => `#${id} was withdrawn`).join("; ")}.</small>
        </p>
      )}
      {conflictedIds.length > 0 && (
        <p>
          <small>
            Excluded from this combination (conflicts with newer base; update first):{" "}
            {conflictedIds.map((id) => `#${id}`).join(", ")}.
          </small>
        </p>
      )}
      {combined.warnings
        .filter((w) => w.startsWith("Declared alternatives"))
        .map((w, i) => (
          <p key={i}>
            <small>{w}</small>
          </p>
        ))}
      {combined.orderSwaps.map((s, i) => (
        <p key={i}>
          <small>
            Soft conflict in {s.doc}: #{s.a} auto-ordered before #{s.b}.{" "}
            <button
              type="button"
              className="no-print"
              onClick={() => write({ ...cur, order: [s.a, s.b] })}
            >
              Swap order
            </button>
          </small>
        </p>
      ))}
      {effIds.length === 0 && <p>Select proposals to combine.</p>}
      {docs.map((d) => (
        <section key={d.def.id} id={`doc-${d.def.id}`}>
          <h2>{docTitle(set, d.def.id)}</h2>
          {d.proc.label && (
            <p>
              <ProcBadge label={d.proc.label} detail={d.proc.detail} />
            </p>
          )}
          {present ? (
            (() => {
              const hunks = groupHunks(d.base, d.result.segments);
              if (hunks.length === 0) return <p>(no changes)</p>;
              return hunks.map((h, i) => (
                <div key={i} id={`hunk-${d.def.id}-${i}`}>
                  <Redline
                    base={d.base}
                    segments={h.segments}
                    mode="changes-only"
                    blanks={blanks}
                    picks={picks}
                    onPick={pick}
                    onDrop={drop}
                    titles={titles}
                  />
                </div>
              ));
            })()
          ) : (
            <Redline
              base={d.base}
              segments={d.result.segments}
              mode={mode}
              blanks={blanks}
              picks={picks}
              onPick={pick}
              onDrop={drop}
              titles={titles}
            />
          )}
        </section>
      ))}
      {notice &&
        (behind.length > 0 ? (
          <section>
            <h2>Notice</h2>
            <p>
              {behind.length} package {behind.length === 1 ? "proposal is" : "proposals are"} behind
              and must be updated first: {behind.map((p) => `#${p.id}`).join(", ")}.
            </p>
            <button
              type="button"
              onClick={() => write({ ...cur, ids: pkg.map((p) => p.id) })}
            >
              Update all
            </button>
          </section>
        ) : (
          <section>
            <h2>Notice of proposed amendments</h2>
            <p>
              Scope of notice: exactly the adopted package below ({pkg.map((p) => `#${p.id}`).join(", ")});
              text is the committed snapshot text as-is.
            </p>
            {pkg.map((p) => {
              const single = singleOf(p.id);
              return (
                <article key={p.id}>
                  <h3>
                    #{p.id} — {p.title}
                  </h3>
                  {(() => {
                    const procs = Object.entries(p.edits).flatMap(([docId, tuples]) => {
                      const doc = set.documents.find((x) => x.id === docId);
                      if (!doc) return [];
                      const touched = articlesTouched(
                        splitlines(doc.base.text),
                        tuples as unknown as Edit[],
                      );
                      return [procedureFor(set, docId, touched)];
                    });
                    const top = procs.sort((a, b) => ruleIndex(a.label) - ruleIndex(b.label))[0];
                    return top?.label ? <ProcBadge label={top.label} detail={top.detail} /> : null;
                  })()}
                  {p.alternatives.length > 0 && (
                    <p>
                      Alternatives:{" "}
                      {p.alternatives.map((alt, i) => (
                        <span key={alt}>
                          {i > 0 && ", "}
                          <a href={`#/${set.id}/p/${alt}`}>#{alt}</a>
                        </span>
                      ))}
                    </p>
                  )}
                  {Object.entries(p.edits).map(([docId, tuples]) => {
                    const doc = set.documents.find((x) => x.id === docId);
                    if (!doc) return null;
                    const base = splitlines(doc.base.text);
                    return (
                      <div key={docId}>
                        <h4>{docId}</h4>
                        {(tuples as unknown as Edit[]).map((t, i) => (
                          <div key={i}>
                            <p>Current:</p>
                            {(base.slice(t[0], t[1]).join("\n") || "(insertion point)").split("\n").map((l, k) => (
                              <p key={k}>{l}</p>
                            ))}
                            <p>Proposed:</p>
                            {(t[2].join("\n") || "(deletion)").split("\n").map((l, k) => (
                              <p key={k}>{l}</p>
                            ))}
                          </div>
                        ))}
                        {(() => {
                          const r = single.perDoc[docId];
                          const b = splitlines(doc.base.text);
                          return r ? (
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
                                })
                              }
                              titles={titles}
                            />
                          ) : null;
                        })()}
                      </div>
                    );
                  })}
                  {Object.keys(p.blanks).length > 0 && (
                    <div>
                      <h4>Blanks</h4>
                      <ul>
                        {Object.entries(p.blanks).map(([name, b]) => (
                          <li key={name}>
                            {name} ({b.label}): every candidate: {b.candidates.join(" / ") || "(none)"}
                            {cur.blanks[p.id]?.[name] ? ` — picked: ${cur.blanks[p.id]![name]}` : ""}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </article>
              );
            })}
          </section>
        ))}
      {!present && toast && (
        <div className="no-print easter-egg" role="status" aria-live="polite">
          There ain&apos;t no such thing as a free lunch — but there are free bylaws.
        </div>
      )}
    </main>
  );
}
