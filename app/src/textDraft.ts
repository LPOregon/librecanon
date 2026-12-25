// The change typed on the Text screen: its copy in this browser, and the write that files it (SPEC §9, §20).
import { draftKey, editChanges, newChanges } from "../core/edit/draft";
import { reasonHeading, reasonInto, typedText, typedTitle } from "../core/edit/inline";
import { readDraft } from "../core/edit/passage";
import { sha256Hex } from "../core/hash";
import { splitlines } from "../core/merge/merge";
import type { SetSnapshot, SnapProposal } from "../core/snapshot";
import { textDraft, type TextDraft } from "../core/state";
import type { WriteRequest } from "../core/client";

/** The key the full editor makes for the same passage, so either one carries on what the other holds. */
export const keyOf = (d: TextDraft): string =>
  draftKey({
    owner: d.owner,
    set: d.set,
    doc: d.doc,
    target: d.target ? `${d.target.id}-r${d.target.revision}` : "adopted",
    mode: d.mode,
    start: d.span[0],
    end: d.span[1],
    baseSha: d.baseSha,
  });

export function forget(d: TextDraft): void {
  try {
    localStorage.removeItem(keyOf(d));
  } catch {
    /* storage is a convenience */
  }
}

/** Holds something of the person's that closing the field or clicking away would lose. */
export const isDirty = (d: TextDraft): boolean => d.text !== d.initial || !!d.reason.trim() || !!d.title?.trim() || !!d.filingKey;

function keep(set: SetSnapshot, d: TextDraft, p?: SnapProposal): void {
  if (!isDirty(d)) return forget(d);
  try {
    localStorage.setItem(
      keyOf(d),
      JSON.stringify({
        text: d.text,
        span: d.span,
        ...(d.filingKey && { filingKey: d.filingKey }),
        ...(d.mode !== "agree" && {
          title: typedTitle(set, d, p),
          ...(!d.title?.trim() && { autoTitle: true }),
          body: reasonInto(set, p?.body ?? [], d.reason),
        }),
      }),
    );
  } catch {
    /* storage is a convenience */
  }
}

/** `d` with what this browser already holds for the paragraph; "full" when that is more than the card can show. */
export function restore(set: SetSnapshot, d: TextDraft, p?: SnapProposal): TextDraft | "full" {
  let saved;
  try {
    saved = readDraft(keyOf(d), splitlines(d.writtenOn).length, localStorage);
  } catch {
    return d;
  }
  if (!saved) return d;
  const heading = reasonHeading(set);
  const own = p?.body ?? [];
  const textUnder = (rows: ReadonlyArray<{ heading: string; text: string }>, h: string) => rows.find((r) => r.heading === h)?.text ?? "";
  const more =
    saved.motions ||
    saved.motionsInvalid ||
    saved.filed.length > 0 ||
    (saved.span && (saved.span[0] !== d.span[0] || saved.span[1] !== d.span[1])) ||
    saved.body?.some((s) => s.heading !== heading && s.text.trim() && s.text !== textUnder(own, s.heading));
  if (more) return "full";
  const reason = heading === null ? "" : textUnder(saved.body ?? [], heading);
  const next = {
    ...d,
    ...(saved.filingKey && { filingKey: saved.filingKey }),
    text: saved.text,
    reason: heading !== null && reason === textUnder(own, heading) ? "" : reason,
  };
  return { ...next, title: !saved.title || saved.autoTitle || saved.title === typedTitle(set, next, p) ? null : saved.title };
}

export function change(set: SetSnapshot, patch: Partial<TextDraft>, p?: SnapProposal): void {
  const now = textDraft.get();
  if (!now) return;
  const next = { ...now, ...patch };
  textDraft.set(next);
  keep(set, next, p);
}

// Another tab may have sent these words: its key is taken on, so the two cannot file them twice (SPEC §7).
if (typeof window !== "undefined")
  window.addEventListener("storage", (e) => {
    const now = textDraft.get();
    // Removed there once it was sent: the key kept here makes a press here return that filing.
    if (!now || e.key !== keyOf(now) || e.newValue === null) return;
    const filingKey = readDraft(e.key, 0, { getItem: () => e.newValue })?.filingKey;
    if (filingKey !== now.filingKey) textDraft.set({ ...now, filingKey });
  });

/** The write for a draft: a new proposal, a new revision of `p`, or `p`'s wording recorded as agreed. */
export function filing(set: SetSnapshot, d: TextDraft, how: "new" | "save" | "agree", p?: SnapProposal): WriteRequest {
  return async (post) => {
    const edited = [{ doc: d.doc, text: typedText(d) }];
    if (how === "new" || !p)
      return post("/api/propose", {
        set: set.id,
        filingKey: d.filingKey,
        title: typedTitle(set, d),
        sections: reasonInto(set, [], d.reason),
        changes: await newChanges(set, undefined, edited, () => d.adopted),
      });
    // Hashed against the text the field was opened on, so wording typed over an older text is refused rather than applied.
    const baseSha = await sha256Hex(d.adopted);
    const changes = (await editChanges(set, p, edited)).map((c) => (c.doc === d.doc ? { ...c, baseSha } : c));
    const head = { set: set.id, expectedRev: d.target?.revision };
    if (how === "agree") return post(`/api/proposal/${p.number}/agree`, { ...head, changes });
    return post(`/api/proposal/${p.number}/edit`, {
      ...head,
      title: typedTitle(set, d, p),
      sections: reasonInto(set, p.body, d.reason),
      alternatives: p.alternatives,
      ...(p.condition !== undefined && { condition: p.condition }),
      changes,
    });
  };
}
