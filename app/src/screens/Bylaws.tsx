import { useMemo, useState } from "react";
import { mergeEdits, splitlines, statusOf } from "../core/merge/merge";
import { hashFor } from "../core/route";
import type { SetSnap } from "../core/snapshot";
import { Editor, EditPopover, type EditOpen } from "./Editor";
import { IdChip, StatusChip } from "../ui";

const slug = (heading: string): string =>
  heading
    .replace(/^###?\s*/, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

export function Bylaws({ set, doc }: { set: SetSnap; doc?: string }) {
  const [edit, setEdit] = useState<EditOpen | null>(null);
  const linesByDoc = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const d of set.documents) m.set(d.id, splitlines(d.base.text));
    return m;
  }, [set]);
  const statuses = useMemo(() => {
    const m = new Map<string, string>();
    for (const d of set.documents) {
      const edits = set.proposals
        .filter((p) => (p.edits[d.id] ?? []).length > 0)
        .map((p) => [p.id, [...(p.edits[d.id] ?? [])]] as [string, [number, number, string[]][]]);
      m.set(d.id, statusOf(mergeEdits(linesByDoc.get(d.id)!, edits)));
    }
    return m;
  }, [set, linesByDoc]);
  // Invert articlesTouched: nearest ## / ### heading above each edit's i1
  // (same scan as compute.articlesTouched), grouping proposal ids under slugs.
  const touched = useMemo(() => {
    const m = new Map<string, Map<string, string[]>>();
    for (const d of set.documents) {
      const base = linesByDoc.get(d.id)!;
      const bySlug = new Map<string, string[]>();
      for (const p of set.proposals) {
        for (const [i1] of p.edits[d.id] ?? []) {
          let head = -1;
          for (let n = i1 - 1; n >= 0; n--) {
            if (base[n]!.startsWith("## ") || base[n]!.startsWith("### ")) {
              head = n;
              break;
            }
          }
          if (head < 0) continue;
          const key = slug(base[head]!);
          const list = bySlug.get(key) ?? [];
          if (!list.includes(p.id)) list.push(p.id);
          bySlug.set(key, list);
        }
      }
      m.set(d.id, bySlug);
    }
    return m;
  }, [set, linesByDoc]);
  const cur = set.documents.find((d) => d.id === doc) ?? set.documents[0]!;
  const base = linesByDoc.get(cur.id)!;
  // Display-only: skip a leading YAML front-matter block (---...---). Base text,
  // indices, and merge coordinates are untouched; only rendering starts after it.
  const fmEnd = base[0] === "---" ? base.indexOf("---", 1) : -1;
  const bodyFrom = fmEnd < 0 ? 0 : fmEnd + 1;
  const titleOf = (id: string): string => {
    const docDef = set.config.documents.find((d) => d.id === id);
    return docDef ? docDef.title : id;
  };
  return (
    <main>
      <EditPopover onPropose={(quote) => setEdit({ quote })} onComment={(quote) => setEdit({ quote, commentOnly: true })} />
      {edit && (
        <Editor
          set={set}
          docId={cur.id}
          baseText={cur.base.text}
          baseSha={cur.base.sha}
          open={edit}
          onClose={() => setEdit(null)}
        />
      )}
      <h1>{set.config.name}</h1>
      <ul>
        {set.documents.map((d) => (
          <li key={d.id}>
            {titleOf(d.id)} <StatusChip label={statuses.get(d.id)!} />
          </li>
        ))}
      </ul>
      {set.documents.length > 1 && (
        <label>
          Document{" "}
          <select
            value={cur.id}
            onChange={(e) => {
              window.location.hash = hashFor({ kind: "text", set: set.id, doc: e.target.value });
            }}
          >
            {set.documents.map((d) => (
              <option key={d.id} value={d.id}>
                {titleOf(d.id)}
              </option>
            ))}
          </select>
        </label>
      )}
      <h2>
        {titleOf(cur.id)} <StatusChip label={statuses.get(cur.id)!} />
      </h2>
      {base.map((line, i) =>
        i < bodyFrom ? null :
        line.startsWith("### ") ? (
          <div key={i}>
            <h3 id={slug(line)}>{line.slice(4)}</h3>
            <TouchedBy ids={touched.get(cur.id)!.get(slug(line)) ?? []} set={set} />
          </div>
        ) : line.startsWith("## ") ? (
          <div key={i}>
            <h2 id={slug(line)}>{line.slice(3)}</h2>
            <TouchedBy ids={touched.get(cur.id)!.get(slug(line)) ?? []} set={set} />
          </div>
        ) : (
          <div key={i}>{line}</div>
        ),
      )}
    </main>
  );
}

function TouchedBy({ ids, set }: { ids: string[]; set: SetSnap }) {
  if (ids.length === 0) return null;
  return (
    <p>
      touched by{" "}
      {ids.map((id, i) => (
        <span key={id}>
          {i > 0 && ", "}
          <a href={hashFor({ kind: "proposal", set: set.id, id })}>
            <IdChip id={id} />
          </a>
        </span>
      ))}
    </p>
  );
}
