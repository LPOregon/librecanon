import { useMemo, useState } from "react";
import { Markdown } from "../Markdown";
import { discardOn401, getAccess } from "../core/access";
import { canFold, foldIn, postComment, setStatus, withdrawPr } from "../core/api";
import { ensureFresh } from "../core/edit/save";
import { mergedLines, mergeEdits, splitlines } from "../core/merge/merge";
import { Redline } from "../redline";
import { isWithdrawn } from "../core/select";
import { hashFor } from "../core/route";
import type { Person, SetSnap } from "../core/snapshot";
import { BehindBadge, IdChip, StatusChip } from "../ui";
import { Editor, type EditOpen } from "./Editor";

/** SPEC.md §10: unverified names are claims; verified accounts show Name (@login). */
export function displayName(by: Person): string {
  return by.verified && by.login ? `${by.name} (@${by.login})` : by.name;
}
export function Proposal({ set, id }: { set: SetSnap; id: string }) {
  const p = set.proposals.find((q) => q.id === id);
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [edit, setEdit] = useState<{ docId: string; mode: "amend" | "comment" | "edit" } | null>(null);
  const [commentBody, setCommentBody] = useState("");
  const [stId, setStId] = useState<string | null>(null);
  const [stNote, setStNote] = useState("");
  const [stDate, setStDate] = useState("");
  const [stBallot, setStBallot] = useState("");
  const [stYes, setStYes] = useState("");
  const [stNo, setStNo] = useState("");
  const [stAbs, setStAbs] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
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
  const kind = p.parentId ? "amendment" : "proposal";
  const eligible = set.config.statuses.filter((s) => s.applies_to.includes(kind));
  const withdrawn = isWithdrawn(p);
  const joined = getAccess(set.id) !== null;
  const statusId = stId ?? p.status;
  /** Every write: Join gate + stale-tab guard; 401 discards credentials. */
  const write = async (label: string, fn: (ctx: { headers: Record<string, string>; markerBy?: string; name: string }) => Promise<void>) => {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await ensureFresh();
      const access = getAccess(set.id);
      if (!access) throw new Error("Join first.");
      await fn({ headers: { authorization: `Bearer ${access.token()}` }, ...(access.mode === "passphrase" ? { markerBy: access.name() } : {}), name: access.name() });
      setNotice(label);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Save failed.";
      if (/401/.test(msg)) discardOn401(set.id, 401);
      setError(msg);
    } finally {
      setBusy(false);
    }
  };
  return (
    <main>
      <a href={hashFor({ kind: "set", set: set.id })}>Back to proposals</a>
      <h1>
        #{p.id} {p.title}
      </h1>
      <p>
        <IdChip id={p.id} /> <StatusChip label={labelById(p.status)} /> {p.state} · by {displayName(p.author)}
        {p.behind && (
          <>
            {" "}
            <BehindBadge onto={p.behind.onto} result={p.behind.result} />
          </>
        )}
      </p>
      {p.proposer && <p>Proposer: {p.proposer}</p>}
      <div>
        <button type="button" onClick={() => setEdit({ docId: docs[0]?.def.id ?? set.documents[0]!.id, mode: "comment" })}>
          Comment
        </button>
        <button type="button" onClick={() => setEdit({ docId: docs[0]?.def.id ?? set.documents[0]!.id, mode: "edit" })}>
          Edit proposal
        </button>
      </div>
      {edit &&
        (() => {
          const d = docs.find((x) => x.def.id === edit.docId) ?? {
            def: set.documents.find((x) => x.id === edit.docId)!,
            base: splitlines(set.documents.find((x) => x.id === edit.docId)!.base.text),
            result: mergeEdits(
              splitlines(set.documents.find((x) => x.id === edit.docId)!.base.text),
              [],
            ),
          };
          const merged = mergedLines(d.base, d.result) ?? d.base;
          const open: EditOpen = edit.mode === "comment" ? { quote: "", commentOnly: true } : { quote: "" };
          return (
            <Editor
              set={set}
              docId={d.def.id}
              baseText={merged.join("\n") + "\n"}
              baseSha=""
              parent={edit.mode === "amend" ? p : undefined}
              proposal={edit.mode === "edit" ? p : undefined}
              prNumber={p.number}
              open={open}
              onClose={() => setEdit(null)}
            />
          );
        })()}
      {p.body.map((s, i) => (
        <section key={i}>
          <h2>{s.heading}</h2>
          <Markdown>{s.text}</Markdown>
        </section>
      ))}
      {docs.map((d) => (
        <section key={d.def.id}>
          <h2>Redline: {titleOf(d.def.id)}</h2>
          <button type="button" onClick={() => setEdit({ docId: d.def.id, mode: "amend" })}>
            Amend #{p.id}
          </button>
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
      {withdrawn && <p>Withdrawn (closed without merge).</p>}
      <section>
        <h2>Comments</h2>
        {p.comments.length === 0 ? (
          <p>No comments</p>
        ) : (
          <ul>
            {p.comments.map((c, i) => (
              <li key={i}>
                <p>
                  {displayName(c.by)} · {c.createdAt}
                </p>
                {c.quote && (
                  <blockquote>
                    <Markdown>{c.quote}</Markdown>
                  </blockquote>
                )}
                <Markdown>{c.body}</Markdown>
              </li>
            ))}
          </ul>
        )}
        {!joined ? (
          <p>
            <a href={`#/${set.id}/join`}>Join</a> the committee to comment.
          </p>
        ) : (
          <div>
            <label>
              Comment
              <textarea value={commentBody} onChange={(e) => setCommentBody(e.target.value)} rows={3} />
            </label>
            <button
              type="button"
              disabled={busy || !commentBody.trim()}
              onClick={() =>
                write("Comment posted.", ({ headers, markerBy }) =>
                  postComment({ number: p.number, body: commentBody.trim(), headers, ...(markerBy ? { markerBy } : {}) }).then(() => setCommentBody("")),
                )
              }
            >
              Comment
            </button>
          </div>
        )}
      </section>
      <section>
        <h2>Status</h2>
        {p.statusHistory.length === 0 ? (
          <p>No recorded decisions</p>
        ) : (
          <ol>
            {p.statusHistory.map((s, i) => (
              <li key={i}>
                {labelById(s.status)}
                {s.date && ` (${s.date})`}
                {s.note && ` — ${s.note}`}
                {s.by && ` — recorded by ${displayName(s.by)}`}
                {s.tally && ` — ${s.tally.yes}/${s.tally.no}/${s.tally.abstain}`}
                {s.ballot && ` — ballot ${s.ballot}`}
                {i === p.statusHistory.length - 1 && " (current)"}
              </li>
            ))}
          </ol>
        )}
        {!joined ? (
          <p>
            <a href={`#/${set.id}/join`}>Join</a> the committee to set status.
          </p>
        ) : (
          <div>
            <label>
              Status{" "}
              <select value={statusId} onChange={(e) => setStId(e.target.value)}>
                {eligible.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>{" "}
            <label>
              Date <input value={stDate} onChange={(e) => setStDate(e.target.value)} placeholder="2026-11-08" />
            </label>{" "}
            <label>
              Note <input value={stNote} onChange={(e) => setStNote(e.target.value)} />
            </label>{" "}
            <label>
              Ballot <input value={stBallot} onChange={(e) => setStBallot(e.target.value)} />
            </label>{" "}
            <label>
              Yes <input value={stYes} onChange={(e) => setStYes(e.target.value)} inputMode="numeric" size={3} />
            </label>{" "}
            <label>
              No <input value={stNo} onChange={(e) => setStNo(e.target.value)} inputMode="numeric" size={3} />
            </label>{" "}
            <label>
              Abstain <input value={stAbs} onChange={(e) => setStAbs(e.target.value)} inputMode="numeric" size={3} />
            </label>{" "}
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                write("Status recorded.", ({ headers, name }) => {
                  const tally = stYes.trim() !== "" || stNo.trim() !== "" || stAbs.trim() !== "" ? { yes: Number(stYes) || 0, no: Number(stNo) || 0, abstain: Number(stAbs) || 0 } : undefined;
                  return setStatus({
                    number: p.number,
                    status: statusId,
                    record: {
                      ...(stDate.trim() ? { date: stDate.trim() } : {}),
                      by: name,
                      ...(stNote.trim() ? { note: stNote.trim() } : {}),
                      ...(tally ? { tally } : {}),
                      ...(stBallot.trim() ? { ballot: stBallot.trim() } : {}),
                    },
                    existingLabels: p.labels,
                    headers,
                  });
                })
              }
            >
              Set status
            </button>
          </div>
        )}
      </section>
      {p.parentId && canFold(set.config.statuses, p.status) && p.state === "open" && (
        <section>
          <h2>Fold into #{p.parentId}</h2>
          {!joined ? (
            <p>
              <a href={`#/${set.id}/join`}>Join</a> the committee to fold.
            </p>
          ) : (
            <button type="button" disabled={busy} onClick={() => write(`Folded into #${p.parentId}.`, ({ headers }) => foldIn({ number: p.number, headers }))}>
              Fold into #{p.parentId}
            </button>
          )}
        </section>
      )}
      {p.state === "open" && joined && (
        <div>
          <button type="button" disabled={busy} onClick={() => write("Withdrawn.", ({ headers }) => withdrawPr({ number: p.number, headers }))}>
            Withdraw
          </button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {notice && <p>{notice}</p>}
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
