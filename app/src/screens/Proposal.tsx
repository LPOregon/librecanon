import { useMemo, useState } from "react";
import ReactMarkdown from "react-markdown";
import { mergeEdits, splitlines } from "../merge/merge";
import { Redline } from "../redline";
import { hashFor } from "../select";
import type { SetSnap } from "../snapshot";
import { IdChip, StatusChip } from "../ui";

export function Proposal({ set, id }: { set: SetSnap; id: string }) {
  const p = set.proposals.find((q) => q.id === id);
  const [picks, setPicks] = useState<Record<string, string>>({});
  const labelById = useMemo(() => {
    const m = new Map(set.config.statuses.map((s) => [s.id, s.label]));
    return (sid: string) => m.get(sid) ?? sid;
  }, [set]);
  const titleOf = (docId: string): string =>
    set.config.documents.find((d) => d.id === docId)?.title ?? docId;
  const docs = useMemo(() => {
    if (!p) return [];
    return set.documents
      .filter((d) => (p.edits[d.id] ?? []).length > 0)
      .map((d) => {
        const base = splitlines(d.base.text);
        const result = mergeEdits(base, [[p.id, [...(p.edits[d.id] ?? [])]]]);
        return { def: d, base, result };
      });
  }, [set, p]);
  if (!p) {
    return (
      <main>
        <h1>{set.config.name}</h1>
        <p>Unknown proposal.</p>
        <a href={hashFor({ kind: "set", set: set.id })}>Back to proposals</a>
      </main>
    );
  }
  const children = set.proposals.filter((q) => q.parentId === p.id);
  const unpicked = Object.entries(p.blanks).filter(([name]) => !(name in picks));
  return (
    <main>
      <a href={hashFor({ kind: "set", set: set.id })}>Back to proposals</a>
      <h1>
        #{p.id} {p.title}
      </h1>
      <p>
        <IdChip id={p.id} /> <StatusChip label={labelById(p.status)} /> {p.state} · by {p.author.name}
        {p.author.verified ? " (verified)" : ""}
      </p>
      {p.proposer && <p>Proposer: {p.proposer}</p>}
      {p.body.map((s, i) => (
        <section key={i}>
          <h2>{s.heading}</h2>
          <ReactMarkdown
            components={{
              a: ({ href, children }) => (
                <a href={href} target="_blank" rel="noopener noreferrer">
                  {children}
                </a>
              ),
            }}
          >
            {s.text}
          </ReactMarkdown>
        </section>
      ))}
      {docs.map((d) => (
        <section key={d.def.id}>
          <h2>Redline: {titleOf(d.def.id)}</h2>
          <Redline
            base={d.base}
            segments={d.result.segments}
            mode="redline"
            blanks={p.blanks}
            picks={picks}
            onPick={(name, cand) => setPicks((prev) => ({ ...prev, [name]: cand }))}
            titles={{ [p.id]: p.title }}
          />
        </section>
      ))}
      {unpicked.length > 0 && (
        <section>
          <h2>Blanks</h2>
          <ul>
            {unpicked.map(([name, def]) => (
              <li key={name}>
                [[{def.label}]]: {def.candidates.join(", ")}
              </li>
            ))}
          </ul>
        </section>
      )}
      {p.alternatives.length > 0 && (
        <section>
          <h2>Alternatives</h2>
          <ul>
            {p.alternatives.map((a) => (
              <li key={a}>
                <a href={hashFor({ kind: "proposal", set: set.id, id: a })}>
                  <IdChip id={a} />
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section>
        <h2>Amendments</h2>
        {children.length === 0 ? (
          <p>No amendments</p>
        ) : (
          <ul>
            {children.map((c) => (
              <li key={c.id}>
                <a href={hashFor({ kind: "proposal", set: set.id, id: c.id })}>
                  #{c.id} {c.title}
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
