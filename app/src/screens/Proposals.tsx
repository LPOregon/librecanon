import { useMemo, useState } from "react";
import { articlesTouched, procedureFor, type Touched } from "../core/compute";
import { splitlines } from "../core/merge/merge";
import { isWithdrawn, visibleProposals } from "../core/select";
import { hashFor, parseHash } from "../core/route";
import type { Proposal, SetSnap } from "../core/snapshot";
import { IdChip, ProcBadge, StatusChip } from "../ui";

type TouchedDoc = { docId: string; touched: Touched[] };

function touchedOf(set: SetSnap, linesByDoc: Map<string, string[]>, p: Proposal): TouchedDoc[] {
  const out: TouchedDoc[] = [];
  for (const doc of set.documents) {
    const edits = p.edits[doc.id] ?? [];
    const touched = articlesTouched(linesByDoc.get(doc.id) ?? [], edits);
    if (touched.length > 0) out.push({ docId: doc.id, touched });
  }
  return out;
}

/** Selection survives in the `sel` URL param (same format Task 6 reads). */
function selFromUrl(setId: string): string[] {
  const h = window.location.hash;
  const qi = h.indexOf("?");
  if (qi < 0) return [];
  const route = parseHash(`#/${setId}/combine${h.slice(qi)}`);
  return route.kind === "combine" ? route.sel.ids : [];
}

function Row({
  set,
  p,
  docs,
  checked,
  onToggle,
  statusLabel,
}: {
  set: SetSnap;
  p: Proposal;
  docs: TouchedDoc[];
  checked: boolean;
  onToggle: (id: string) => void;
  statusLabel: (id: string) => string;
}) {
  const first = docs[0];
  const proc = first ? procedureFor(set, first.docId, first.touched) : { label: "" };
  return (
    <li>
      <label>
        <input type="checkbox" checked={checked} disabled={isWithdrawn(p)} onChange={() => onToggle(p.id)} /> <IdChip id={p.id} />{" "}
        <a href={`#/${set.id}/p/${p.id}`}>{p.title}</a>
      </label>{" "}
      <StatusChip label={isWithdrawn(p) ? "Withdrawn" : statusLabel(p.status)} />
      {p.proposer ? <span> by {p.proposer}</span> : null}
      {p.parentId ? (
        <span>
          {" "}
          amends <a href={`#/${set.id}/p/${p.parentId}`}>#{p.parentId}</a>
        </span>
      ) : null}
      {p.alternatives.map((a) => (
        <span key={a}>
          {" "}
          alt <a href={`#/${set.id}/p/${a}`}>#{a}</a>
        </span>
      ))}{" "}
      <ProcBadge label={proc.label} detail={proc.detail} />
      {Object.keys(p.blanks).map((b) => (
        <span key={b}> [[{b}]]</span>
      ))}
      <span>
        {" "}
        —{" "}
        {docs
          .flatMap((d) => d.touched.map((t) => (t.section ? `${t.article} ${t.section}` : t.article)))
          .join("; ") || "no changes"}
      </span>
    </li>
  );
}

export function Proposals({ set }: { set: SetSnap }) {
  const linesByDoc = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const doc of set.documents) {
      m.set(doc.id, splitlines(doc.base.text));
    }
    return m;
  }, [set]);
  const [filter, setFilter] = useState("all");
  const [ids, setIds] = useState<string[]>(() => selFromUrl(set.id));

  const labelById = useMemo(() => {
    const m = new Map(set.config.statuses.map((s) => [s.id, s.label]));
    return (id: string) => m.get(id) ?? id;
  }, [set]);
  const packageStatuses = useMemo(
    () => new Set(set.config.statuses.filter((s) => s.in_package).map((s) => s.id)),
    [set],
  );
  const proposalStatuses = useMemo(
    () => set.config.statuses.filter((s) => s.applies_to.includes("proposal")),
    [set],
  );

  const toggle = (id: string) => {
    if (set.proposals.some((p) => p.id === id && isWithdrawn(p))) return;
    const next = new Set(ids);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    const ordered = set.proposals.map((p) => p.id).filter((pid) => next.has(pid));
    setIds(ordered);
    const query = ordered.length > 0 ? `?sel=${ordered.join(",")}` : "";
    window.history.replaceState(null, "", `#/${set.id}${query}`);
  };

  const visible = visibleProposals(set.proposals, filter);
  const docsById = useMemo(() => {
    const m = new Map<string, TouchedDoc[]>();
    for (const p of visible) m.set(p.id, touchedOf(set, linesByDoc, p));
    return m;
  }, [set, linesByDoc, visible]);

  // Group top-level proposals by first touched article; amendments nest via parentId.
  const groups = useMemo(() => {
    const order: string[] = [];
    const members = new Map<string, Proposal[]>();
    for (const p of visible) {
      if (p.parentId) continue;
      const docs = docsById.get(p.id) ?? [];
      const key = docs[0]?.touched[0]?.article || "—";
      if (!members.has(key)) {
        members.set(key, []);
        order.push(key);
      }
      members.get(key)!.push(p);
    }
    return order.map((key) => ({ key, proposals: members.get(key)! }));
  }, [visible, docsById]);
  const childrenOf = useMemo(() => {
    const m = new Map<string, Proposal[]>();
    for (const p of visible) {
      if (!p.parentId) continue;
      const list = m.get(p.parentId) ?? [];
      list.push(p);
      m.set(p.parentId, list);
    }
    return m;
  }, [visible]);

  const checked = useMemo(() => new Set(ids), [ids]);
  const combineHref = hashFor({ kind: "combine", set: set.id, sel: { ids, blanks: {} } });

  return (
    <main>
      <h1>{set.config.name}</h1>
      <div>
        <label>
          Status{" "}
          <select value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="all">All</option>
            {proposalStatuses.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
            <option value="withdrawn">Withdrawn</option>
          </select>
        </label>{" "}
        <button
          type="button"
          onClick={() => {
            const ordered = set.proposals.filter((p) => packageStatuses.has(p.status) && !isWithdrawn(p)).map((p) => p.id);
            setIds(ordered);
            window.history.replaceState(null, "", `#/${set.id}?sel=${ordered.join(",")}`);
          }}
        >
          Select package
        </button>{" "}
        <a href={combineHref}>Combine ({ids.length})</a>
      </div>
      {groups.map((g) => (
        <section key={g.key}>
          <h2>Article {g.key}</h2>
          <ul>
            {g.proposals.map((p) => (
              <Row
                key={p.id}
                set={set}
                p={p}
                docs={docsById.get(p.id) ?? []}
                checked={checked.has(p.id)}
                onToggle={toggle}
                statusLabel={labelById}
              />
            ))}
            {g.proposals.flatMap((p) =>
              (childrenOf.get(p.id) ?? []).map((c) => (
                <ul key={c.id}>
                  <Row
                    set={set}
                    p={c}
                    docs={docsById.get(c.id) ?? []}
                    checked={checked.has(c.id)}
                    onToggle={toggle}
                    statusLabel={labelById}
                  />
                </ul>
              )),
            )}
          </ul>
        </section>
      ))}
    </main>
  );
}
