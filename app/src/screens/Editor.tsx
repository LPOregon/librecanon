// Highlight-to-edit editor (Task 4): popover on selection + save flows (SPEC.md §9).
import { useEffect, useMemo, useState } from "react";
import { discardOn401, getAccess } from "../core/access";
import { editsOf } from "../core/merge/difflib";
import { mergeEdits, splitlines } from "../core/merge/merge";
import { Redline } from "../redline";
import type { Proposal, SetSnap } from "../core/snapshot";
import { isShortItem, normalizeBody, splitSentences } from "../core/edit/split";
import {
  buildFileText,
  defaultStatusId,
  editOnBranch,
  EditConflict,
  patchPr,
  postComment,
  prBodyFor,
  rebaseThenUpdate,
  rejectNoOp,
  saveNew,
  slugify,
  thirdDegreeWarning,
  type PrSection,
} from "../core/edit/save";

export type EditOpen = {
  /** Quoted selection; matched to a paragraph of the doc, else appended. */
  quote: string;
  /** Comment-only mode. */
  commentOnly?: boolean;
};

/** Whole-paragraph edit rebuilt to one-sentence-per-line lines. */
export function editedDocLines(baseText: string, quote: string, paraText: string): { lines: string[]; range: [number, number] } {
  const base = splitlines(baseText);
  const qi = quote.trim() ? base.findIndex((l) => l.includes(quote.trim().split("\n")[0]!)) : -1;
  const body = normalizeBody(
    paraText.split("\n").flatMap((p) => {
      if (p.trim() === "") return [""];
      if (isShortItem(p.trim())) return [p.trim()];
      return splitSentences(p.trim());
    }),
  );
  if (qi < 0) return { lines: [...normalizeBody(base), "", ...body], range: [base.length, base.length] };
  let end = qi + 1;
  const qRest = quote.trim().split("\n").slice(1);
  for (const q of qRest) {
    if (q.trim() && end < base.length && base[end]!.includes(q.trim())) end++;
    else break;
  }
  return { lines: [...base.slice(0, qi), ...body, ...base.slice(end)], range: [qi, end] };
}

const draftKey = (set: string, doc: string, sha: string) => `bylaws-broker/draft/${set}/${doc}/${sha}`;

export function Editor({
  set, docId, baseText, baseSha, parent, proposal, prNumber, open, onClose, onSaved,
}: {
  set: SetSnap;
  docId: string;
  baseText: string;
  baseSha: string;
  parent?: Proposal;
  proposal?: Proposal;
  prNumber?: number;
  open: EditOpen;
  onClose: () => void;
  onSaved?: (branch: string) => void;
}) {
  const doc = set.config.documents.find((d) => d.id === docId)!;
  const joined = getAccess(set.id) !== null;
  const [para, setPara] = useState(() => {
    try {
      return localStorage.getItem(draftKey(set.id, docId, baseSha)) ?? open.quote;
    } catch {
      return open.quote;
    }
  });
  const [title, setTitle] = useState(proposal?.title ?? "");
  const [id, setId] = useState("");
  const [sections, setSections] = useState<PrSection[]>(() =>
    set.config.template.map((t) => ({ heading: t.heading, text: "" })),
  );
  const [blanks, setBlanks] = useState<Array<{ name: string; label: string; candidates: string }>>([]);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(draftKey(set.id, docId, baseSha), para);
    } catch {
      /* ignore */
    }
  }, [para, set, docId, baseSha]);

  const built = useMemo(() => editedDocLines(baseText, open.quote, para), [baseText, open.quote, para]);
  const preview = useMemo(() => {
    try {
      rejectNoOp(splitlines(baseText), built.lines);
    } catch {
      return null;
    }
    return mergeEdits(splitlines(baseText), [["draft", editsOf(splitlines(baseText), built.lines)]]);
  }, [baseText, built]);

  const missingRequired = set.config.template.filter(
    (t) => t.required && !sections.find((s) => s.heading === t.heading)?.text.trim(),
  );

  const save = async (mode: "new" | "edit" | "comment" | "patch") => {
    setError(null);
    setBusy(true);
    try {
      const access = getAccess(set.id);
      if (!access) throw new Error("Join first.");
      if (mode === "comment") {
        if (prNumber === undefined) throw new Error("Nothing to comment on here — open a proposal to comment.");
        if (!comment.trim()) throw new Error("Write the comment first.");
        await postComment({ set: set.id, number: prNumber, ...(access.mode === "passphrase" ? { by: access.name() } : {}), quote: open.quote || undefined, body: comment.trim() });
      } else if (mode === "patch") {
        await patchPr({
          set: set.id,
          number: prNumber!,
          ...(title.trim() ? { title: `#${proposal!.id} ${title.trim()}` } : {}),
          body: prBodyFor(
            {
              id: proposal!.id, set: set.id, cycle: proposal!.cycle, proposer: proposal!.proposer,
              ...(proposal!.reportNumber ? { report_number: proposal!.reportNumber } : {}),
              ...(proposal!.origin ? { origin: proposal!.origin } : {}),
              ...(proposal!.minorityReport ? { minority_report: proposal!.minorityReport } : {}),
            },
            sections,
          ),
        });
      } else {
        const text = buildFileText(baseText, built.lines);
        rejectNoOp(splitlines(baseText), built.lines);
        const behindTarget = mode === "edit" ? proposal?.behind : parent?.behind;
        const behindId = mode === "edit" ? proposal?.id : parent?.id;
        if (behindTarget?.result === "conflict") {
          throw new Error(`#${behindId} conflicts with ${behindTarget.onto === "main" ? "current main" : `#${behindTarget.onto}`}: update it first, then ${mode === "edit" ? "edit" : "amend"}.`);
        }
        if (mode === "edit") {
          const branch = proposal!.headRef;
          const doEdit = (sha: string | undefined, t: string) =>
            editOnBranch({ set: set.id, branch, path: doc.file, text: t, sha, message: `#${proposal!.id} ${proposal!.title} — edited by ${access.name()} via Bylaws Broker` });
          try {
            await doEdit(baseSha || undefined, text);
          } catch (e) {
            const err = e instanceof Error ? e : new Error("Save failed.");
            if (err instanceof EditConflict) setFresh(err.fresh);
            throw err;
          }
        } else {
          const newId = id.trim() || (parent ? `${parent.id}.a1` : slugify(title.trim()) || "1");
          const isAmend = !!parent;
          const metaBlanks: Record<string, { label: string; candidates: string[] }> = {};
          for (const b of blanks) {
            if (b.name.trim()) metaBlanks[b.name.trim()] = { label: b.label.trim() || b.name.trim(), candidates: b.candidates.split(",").map((c) => c.trim()).filter(Boolean) };
          }
          const behind = parent?.behind;
          let baseRef = parent ? parent.headRef : "main";
          if (behind && behind.result === "rebased") {
            // Behind-first: write the §5 merge commit (branch tip onto the
            // current base), never edit onto the old branch. oldText ==
            // newBaseText round-trips the branch tip through the merge commit.
            const snap = set.documents.find((d) => d.id === docId)!;
            await rebaseThenUpdate({
              branch: parent!.headRef,
              oldText: snap.base.text,
              newBaseText: snap.base.text,
              proposalText: baseText,
              baseRef: behind.onto,
              branchHead: parent!.headSha,
              message: `Update ${parent!.headRef} onto ${behind.onto}`,
              path: doc.file,
              set: set.id,
            });
            baseRef = parent!.headRef;
          }
          const n = await saveNew({
            set: set.id,
            prefix: `${set.id}/`,
            id: newId,
            title: title.trim() || open.quote.split("\n")[0]!.slice(0, 80),
            baseRef,
            files: [{ path: doc.file, text }],
            meta: {
              id: newId,
              set: set.id,
              cycle: set.config.cycle,
              ...(access.mode === "passphrase" ? { proposer: access.name() } : {}),
              ...(parent ? { parentId: parent.id } : {}),
              ...(Object.keys(metaBlanks).length ? { blanks: metaBlanks } : {}),
            },
            sections: sections.filter((s) => s.text.trim()),
            statusId: defaultStatusId(set.config.statuses, isAmend),
          });
          try {
            localStorage.removeItem(draftKey(set.id, docId, baseSha));
          } catch {
            /* ignore */
          }
          onSaved?.(`${set.id}/p/${newId}-${slugify(title.trim())}`);
          void n;
        }
      }
      onClose();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Save failed.";
      if (/401/.test(msg)) discardOn401(set.id, 401);
      setError(msg);
    } finally {
      setBusy(false);
    }
  };

  const warnThird = parent && thirdDegreeWarning(parent.depth);
  const saveLabel = proposal ? `Save edit` : parent ? `Amend #${parent.id}` : "Propose a change";

  return (
    <section aria-label="Proposal editor">
      <h2>{proposal ? `Edit #${proposal.id}` : parent ? `Amend #${parent.id}` : "Propose a change"}</h2>
      {warnThird && (
        <p role="alert">
          This would be a third-degree amendment; fold the amendment it builds on first, or amend the proposal directly.
        </p>
      )}
      {!joined && (
        <p>
          <a href={`#/${set.id}/join`}>Join</a> the committee to save.
        </p>
      )}
      {fresh !== null && (
        <section aria-label="Upstream change">
          <p>Changed upstream. Latest text reloaded below; your draft is kept above.</p>
          <pre>{fresh}</pre>
        </section>
      )}
      {open.commentOnly ? null : (
        <>
          {!proposal && (
            <label>
              Title <input value={title} onChange={(e) => setTitle(e.target.value)} />
            </label>
          )}
          {!proposal && (
            <label>
              Id <input value={id} onChange={(e) => setId(e.target.value)} placeholder={parent ? `${parent.id}.a1` : "4.2"} />
            </label>
          )}
          <label>
            Paragraph
            <textarea value={para} onChange={(e) => setPara(e.target.value)} rows={8} />
          </label>
          <div>
            <button
              type="button"
              onClick={() => setPara((p) => `${p.replace(/\s+$/, "")}\n\n### Sec. . \n\nNew text.`)}
            >
              Add a new section after this one
            </button>
            <button
              type="button"
              onClick={() => {
                const ta = document.querySelector("section[aria-label='Proposal editor'] textarea");
                const sel = ta instanceof HTMLTextAreaElement ? ta.value.slice(ta.selectionStart, ta.selectionEnd) : "";
                const name = (sel || "X").replace(/[\W]+/g, "").slice(0, 12) || "X";
                if (ta instanceof HTMLTextAreaElement && sel) {
                  const v = ta.value;
                  setPara(`${v.slice(0, ta.selectionStart)}[[${name}]]${v.slice(ta.selectionEnd)}`);
                }
                setBlanks((b) => (b.some((x) => x.name === name) ? b : [...b, { name, label: "", candidates: "" }]));
              }}
            >
              Insert blank
            </button>
          </div>
          {blanks.map((b, i) => (
            <label key={i}>
              Blank [[{b.name}]] label/candidates (comma-separated)
              <input value={b.label} onChange={(e) => setBlanks((all) => all.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} placeholder="Label" />
              <input value={b.candidates} onChange={(e) => setBlanks((all) => all.map((x, j) => (j === i ? { ...x, candidates: e.target.value } : x)))} placeholder="10, 25" />
            </label>
          ))}
          {preview && <Redline base={splitlines(baseText)} segments={preview.segments} mode="redline" blanks={{}} picks={{}} onPick={() => {}} titles={{}} />}
          {!proposal && sections.map((s, i) => (
            <label key={s.heading}>
              {s.heading}
              <textarea value={s.text} onChange={(e) => setSections((all) => all.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} rows={3} />
            </label>
          ))}
          {missingRequired.length > 0 && <p>Missing required: {missingRequired.map((t) => t.heading).join(", ")}</p>}
        </>
      )}
      {prNumber !== undefined && (
        <label>
          Comment
          <textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={3} />
        </label>
      )}
      {error && <p role="alert">{error}</p>}
      <div>
        {open.commentOnly || prNumber === undefined ? null : (
          <button type="button" disabled={busy || !joined} onClick={() => save("comment")}>
            Comment
          </button>
        )}
        {proposal && (
          <>
            <button type="button" disabled={busy || !joined} onClick={() => save("edit")}>
              {saveLabel}
            </button>
            <button type="button" disabled={busy || !joined} onClick={() => save("patch")}>
              Save title/body
            </button>
          </>
        )}
        {!proposal && !open.commentOnly && (
          <button type="button" disabled={busy || !joined} onClick={() => save("new")}>
            {saveLabel}
          </button>
        )}
        {open.commentOnly && prNumber !== undefined && (
          <button type="button" disabled={busy || !joined} onClick={() => save("comment")}>
            Comment
          </button>
        )}
        {open.commentOnly && prNumber === undefined && (
          <p>Nothing to comment on here — open a proposal to comment.</p>
        )}
        <button type="button" onClick={onClose}>
          Cancel
        </button>
      </div>
    </section>
  );
}

/** Popover on text selection (outside inputs): propose / comment. */
export function EditPopover({ onPropose, onComment }: { onPropose: (quote: string) => void; onComment: (quote: string) => void }) {
  const [quote, setQuote] = useState<string | null>(null);
  const [pos, setPos] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  useEffect(() => {
    const onUp = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, section[aria-label='Proposal editor']")) return;
      const sel = window.getSelection()?.toString() ?? "";
      if (sel.trim().length < 3) {
        setQuote(null);
        return;
      }
      setPos({ x: e.clientX, y: e.clientY });
      setQuote(sel);
    };
    document.addEventListener("mouseup", onUp);
    return () => document.removeEventListener("mouseup", onUp);
  }, []);
  if (quote === null) return null;
  return (
    <div style={{ position: "fixed", left: pos.x, top: pos.y + 12, zIndex: 50 }}>
      <button type="button" onClick={() => { onPropose(quote); setQuote(null); }}>
        Propose a change
      </button>
      <button type="button" onClick={() => { onComment(quote); setQuote(null); }}>
        Comment
      </button>
    </div>
  );
}
