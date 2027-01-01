// The change typed on the Text screen: its copy in this browser, and the write that files it (SPEC §9, §20).
import { today } from "../core/format";
import { draftKey, editChanges, newChanges, stillWorded } from "../core/edit/draft";
import { autoTitle } from "../core/autoTitle";
import { reasonHeading, reasonInto, titled, typedText, typedTitle } from "../core/edit/inline";
import { groundOf, readDraft, standsOn } from "../core/edit/passage";
import { sha256Hex } from "../core/hash";
import { splitlines } from "../core/merge/merge";
import type { SetSnapshot, SnapProposal, Visibility } from "../core/snapshot";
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

/** The proposal whose own title and reasons the draft carries on: none for wording that is filed beside it. */
const revised = (d: TextDraft, p?: SnapProposal) => (d.mode === "edit" || d.mode === "agree" ? p : undefined);

/** The title a draft is filed under. An amendment changes its parent's wording, so its title says what it changes there. */
export const draftTitle = (set: SetSnapshot, d: TextDraft, p?: SnapProposal): string =>
  d.mode === "amend" ? d.title?.trim() || autoTitle(titled(set, d.doc, d.writtenOn, typedText(d))) : typedTitle(set, d, revised(d, p));

/** Holds something of the person's that closing the field or clicking away would lose. */
export const isDirty = (d: TextDraft): boolean =>
  d.text !== (d.suggested ?? d.initial) || !!d.reason.trim() || !!d.title?.trim() || !!d.filingKey;

function keep(set: SetSnapshot, d: TextDraft, p?: SnapProposal): void {
  if (!isDirty(d)) return forget(d);
  try {
    // What the full editor marked the passage with: without it a reload there would open these words as something else.
    const was = readDraft(keyOf(d), splitlines(d.writtenOn).length, localStorage);
    // The record's line that one was typed over (the full editor's): without it a change by the chair would go unsaid there.
    const { dependsWas } = (JSON.parse(localStorage.getItem(keyOf(d)) ?? "null") ?? {}) as { dependsWas?: unknown };
    localStorage.setItem(
      keyOf(d),
      JSON.stringify({
        ground: groundOf(splitlines(d.writtenOn), { start: d.span[0], end: d.span[1] }),
        ...(was && { with: was.with, strike: was.strike, rename: was.rename, over: was.over }),
        // A line the record reads is nobody's typing: kept here, it would be put back once the chair had changed it.
        ...(was?.condition !== undefined &&
          was.condition.trim() !== (revised(d, p)?.condition ?? "").trim() && {
            condition: was.condition,
            ...(typeof dependsWas === "string" && { dependsWas }),
          }),
        text: d.text,
        span: d.span,
        ...(d.filingKey && { filingKey: d.filingKey }),
        ...(d.mode !== "agree" && {
          title: draftTitle(set, d, p),
          ...(!d.title?.trim() && { autoTitle: true }),
          body: reasonInto(set, revised(d, p)?.body ?? [], d.reason),
        }),
      }),
    );
  } catch {
    /* storage is a convenience */
  }
}

/** Another passage of this set's drafts was typed in the same change (`SavedDraft.with`). */
const grouped = (key: string, group: string): boolean =>
  Object.keys(localStorage).some(
    (k) => k !== key && k.startsWith(key.split("/").slice(0, 4).join("/") + "/") && readDraft(k, 0, localStorage)?.with === group,
  );

/** `d` with what this browser already holds for the paragraph; "full" when that is more than the card can show. */
export function restore(set: SetSnapshot, d: TextDraft, p?: SnapProposal): TextDraft | "full" {
  let saved;
  try {
    saved = readDraft(keyOf(d), splitlines(d.writtenOn).length, localStorage);
  } catch {
    return d;
  }
  if (!saved) return d;
  // Typed on other words: the full editor shows them to be copied. A suggestion has no full editor.
  if (d.mode !== "suggest" && d.mode !== "idea" && !standsOn(saved, splitlines(d.writtenOn), { start: d.span[0], end: d.span[1] }))
    return "full";
  const heading = reasonHeading(set);
  const own = revised(d, p)?.body ?? [];
  const textUnder = (rows: ReadonlyArray<{ heading: string; text: string }>, h: string) => rows.find((r) => r.heading === h)?.text ?? "";
  const more =
    saved.motions ||
    saved.motionsInvalid ||
    saved.filed.length > 0 ||
    // One of several passages of one change: they are filed together, so none is opened alone.
    // One kept here alone names no group: the others are then kept under it.
    grouped(keyOf(d), saved.with ?? keyOf(d)) ||
    // The card has no title box for agreed wording: one typed in the full editor is opened there.
    (d.mode === "agree" && !!saved.title) ||
    // Nor for what the proposal depends on.
    (saved.condition !== undefined && saved.condition.trim() !== (revised(d, p)?.condition ?? "").trim()) ||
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
  return { ...next, title: !saved.title || saved.autoTitle || saved.title === draftTitle(set, next, p) ? null : saved.title };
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

export type How = "new" | "save" | "agree" | "suggest" | "amend" | "idea";

/**
 * The write for a draft: a new proposal, a new revision of `p`, `p`'s wording recorded as agreed, a private suggestion to `p`'s
 * author, an amendment to `p`, or an idea for the chair. `filingKey` is the suggestion's or the idea's own id. `seen` is who could read
 * the site when the button was pressed: what is filed for everyone is refused when that has changed (SPEC §9).
 */
export function filing(set: SetSnapshot, d: TextDraft, how: How, p?: SnapProposal, seen?: Visibility): WriteRequest {
  return async (post) => {
    const edited = [{ doc: d.doc, text: typedText(d) }];
    if (how === "new")
      return post("/api/propose", {
        set: set.id,
        expectedVisibility: seen,
        filingKey: d.filingKey,
        title: draftTitle(set, d),
        sections: reasonInto(set, [], d.reason),
        changes: await newChanges(set, undefined, edited, () => d.adopted),
      });
    if (how === "idea")
      return post("/api/passage-ideas", {
        set: set.id,
        ideaId: d.filingKey,
        title: draftTitle(set, d),
        anchor: { docId: d.doc, sha: d.baseSha, start: d.start, end: d.end },
        draft: { sections: reasonInto(set, [], d.reason), changes: await newChanges(set, undefined, edited, () => d.adopted) },
      });
    // Never filed as something else, in public, because its proposal is gone.
    if (!p || !d.target) throw new Error("The proposal this was typed on is gone.");
    if (how === "suggest")
      return post("/api/wording-suggestions", {
        set: set.id,
        suggestionId: d.filingKey,
        sourceRev: d.target.revision,
        target: { number: p.number },
        range: { docId: d.doc, sha: await sha256Hex(d.writtenOn), start: d.span[0], end: d.span[1] },
        replacement: d.text,
      });
    if (how === "amend")
      return post("/api/propose", {
        set: set.id,
        expectedVisibility: seen,
        filingKey: d.filingKey,
        parent: p.number,
        parentRev: d.target.revision,
        title: draftTitle(set, d, p),
        sections: reasonInto(set, [], d.reason),
        changes: await newChanges(set, p, edited, () => d.writtenOn),
      });
    // Hashed against the text the field was opened on, so wording typed over an older text is refused rather than applied.
    const baseSha = await sha256Hex(d.adopted);
    const changes = (await editChanges(set, p, edited)).map((c) => (c.doc === d.doc ? { ...c, baseSha } : c));
    const head = { set: set.id, expectedVisibility: seen, expectedRev: d.target.revision };
    if (how === "agree") return post(`/api/proposal/${p.number}/agree`, { ...head, changes, date: today() });
    // The save writes back the competing versions this browser holds, so it names the revision they are of, while that reads the same.
    return post(`/api/proposal/${p.number}/edit`, {
      ...head,
      ...(stillWorded(p, d.target.revision) && { expectedRev: p.revision }),
      title: draftTitle(set, d, p),
      sections: reasonInto(set, p.body, d.reason),
      alternatives: p.alternatives,
      ...(p.condition !== undefined && { condition: p.condition }),
      changes,
    });
  };
}
