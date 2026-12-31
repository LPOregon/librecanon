import { beforeEach, expect, test, vi } from "vitest";
import { sha256Hex } from "../core/hash";
import type { SetSnapshot, SnapProposal } from "../core/snapshot";
import { textDraft, type TextDraft } from "../core/state";
import { change, draftTitle, filing, isDirty, keyOf, restore } from "./textDraft";

const ADOPTED = "# Article I\nThe quorum is ten.\nDues are one dollar.\n";
const WRITTEN = "# Article I\nA new line.\nThe quorum is twenty.\nDues are one dollar.\n";
const KEY = "0b0f6f3e-7c1d-4a55-9d2e-3f1c2b4a5d6e";
const set = {
  id: "s",
  documents: [{ id: "d", base: { sha: "adopted-sha", text: ADOPTED }, structure: { level1: "article", level2: "section" } }],
  config: { template: [{ heading: "Why", required: true }], documents: [{ id: "d" }] },
  proposals: [],
} as unknown as SetSnapshot;
const parent = {
  id: "7",
  number: 7,
  revision: 3,
  title: "Raise the quorum",
  body: [{ heading: "Why", text: "The parent's own reason." }],
  edits: { d: [[1, 2, ["A new line.", "The quorum is twenty."]]] },
} as unknown as SnapProposal;
const draft = (patch: Partial<TextDraft>): TextDraft => ({
  owner: "a".repeat(64),
  set: "s",
  doc: "d",
  start: 1,
  end: 2,
  target: { id: "7", revision: 3 },
  mode: "suggest",
  filingKey: KEY,
  adopted: ADOPTED,
  baseSha: "adopted-sha",
  writtenOn: WRITTEN,
  span: [2, 3],
  initial: "The quorum is twenty.",
  text: "The quorum is thirty.",
  title: null,
  reason: "",
  ...patch,
});
const TYPED = WRITTEN.replace("twenty", "thirty");
const sent = async (d: TextDraft, how: Parameters<typeof filing>[2], p?: SnapProposal) => {
  const post = vi.fn();
  await filing(set, d, how, p)(post, "owner");
  expect(post).toHaveBeenCalledTimes(1);
  return post.mock.calls[0] as [string, Record<string, unknown>];
};

const kept = new Map<string, string>();
beforeEach(() => {
  kept.clear();
  textDraft.set(null);
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  });
});

test("a suggestion sends the paragraph as lines of the proposal's wording, under the draft's own id", async () => {
  expect(await sent(draft({}), "suggest", parent)).toEqual([
    "/api/wording-suggestions",
    {
      set: "s",
      suggestionId: KEY,
      sourceRev: 3,
      target: { number: 7 },
      range: { docId: "d", sha: await sha256Hex(WRITTEN), start: 2, end: 3 },
      replacement: "The quorum is thirty.",
    },
  ]);
});

test("an amendment names its parent and the revision typed on, with its own title and reason", async () => {
  const [path, body] = await sent(draft({ mode: "amend", reason: "Thirty is enough." }), "amend", parent);
  expect(path).toBe("/api/propose");
  expect(body).toEqual({
    set: "s",
    filingKey: KEY,
    parent: 7,
    parentRev: 3,
    title: expect.stringMatching(/“twenty” to “thirty”/) as string,
    sections: [{ heading: "Why", text: "Thirty is enough." }],
    changes: [{ doc: "d", baseSha: await sha256Hex(WRITTEN), text: TYPED }],
  });
});

test("the revision sent is the one the field was opened on, not the newest", async () => {
  const newer = { ...parent, revision: 4 };
  expect((await sent(draft({}), "suggest", newer))[1]["sourceRev"]).toBe(3);
  expect((await sent(draft({ mode: "amend" }), "amend", newer))[1]["parentRev"]).toBe(3);
});

test("an author's save names the revision its competing versions are of, while that reads as it did, else the one it was opened on", async () => {
  const save = async (p: Partial<SnapProposal>) => (await sent(draft({ mode: "edit" }), "save", { ...parent, ...p }))[1];
  const related = { revision: 4, alternatives: ["9"] };
  expect(await save({ ...related, wordingFrom: 3 })).toMatchObject({ expectedRev: 4, alternatives: ["9"] });
  expect(await save(related)).toMatchObject({ expectedRev: 3 });
});

test("agreed wording is dated on the chair's own day, never left to the Worker's UTC one", async () => {
  const [path, body] = await sent(draft({ mode: "agree" }), "agree", parent);
  expect(path).toBe("/api/proposal/7/agree");
  expect(body["date"]).toBe(new Date().toLocaleDateString("en-CA"));
});

test("an idea carries the wording and its place in the adopted text", async () => {
  const d = draft({
    mode: "idea",
    target: null,
    writtenOn: ADOPTED,
    span: [1, 2],
    initial: "The quorum is ten.",
    text: "The quorum is twelve.",
  });
  expect(await sent(d, "idea")).toEqual([
    "/api/passage-ideas",
    {
      set: "s",
      ideaId: KEY,
      title: draftTitle(set, d),
      anchor: { docId: "d", sha: "adopted-sha", start: 1, end: 2 },
      draft: { sections: [], changes: [{ doc: "d", baseSha: await sha256Hex(ADOPTED), text: ADOPTED.replace("ten.", "twelve.") }] },
    },
  ]);
});

test("what everyone here can read names who could read the site when it was pressed; a private suggestion does not", async () => {
  const body = async (how: Parameters<typeof filing>[2], mode: TextDraft["mode"], target?: null) => {
    const post = vi.fn();
    await filing(
      set,
      draft({ mode, ...(target === null && { target }) }),
      how,
      target === null ? undefined : parent,
      "private",
    )(post, "owner");
    return post.mock.calls[0]![1] as Record<string, unknown>;
  };
  expect(await body("new", "new", null)).toMatchObject({ expectedVisibility: "private" });
  expect(await body("amend", "amend")).toMatchObject({ expectedVisibility: "private" });
  expect(await body("save", "edit")).toMatchObject({ expectedVisibility: "private" });
  expect(await body("agree", "agree")).toMatchObject({ expectedVisibility: "private" });
  expect(await body("suggest", "suggest")).not.toHaveProperty("expectedVisibility");
  expect(await body("idea", "idea", null)).not.toHaveProperty("expectedVisibility");
});

test("wording typed on a proposal that is gone is never sent as something else", async () => {
  for (const how of ["suggest", "amend", "save", "agree"] as const) {
    const post = vi.fn();
    await expect(filing(set, draft({}), how)(post, "owner")).rejects.toThrow();
    expect(post).not.toHaveBeenCalled();
  }
});

test("a reload brings back the words and the id they were sent under", () => {
  for (const mode of ["suggest", "amend"] as const) {
    const d = draft({ mode, filingKey: undefined, text: "The quorum is twenty." });
    textDraft.set(d);
    change(set, { text: "The quorum is thirty.", filingKey: KEY, ...(mode === "amend" && { reason: "Enough." }) }, parent);
    expect(kept.has(keyOf(d))).toBe(true);
    const back = restore(set, d, parent);
    expect(back).toMatchObject({ text: "The quorum is thirty.", filingKey: KEY, title: null, reason: mode === "amend" ? "Enough." : "" });
    expect(isDirty(back as TextDraft)).toBe(true);
  }
});

test("a title typed for agreed wording in the full editor sends the card there, so the next keystroke cannot drop it", () => {
  const d = draft({ mode: "agree", filingKey: undefined, text: "The quorum is twenty." });
  const stored = { text: "The quorum is thirty.", span: d.span };
  kept.set(keyOf(d), JSON.stringify({ ...stored, title: "A larger quorum" }));
  expect(restore(set, d, parent)).toBe("full");
  kept.set(keyOf(d), JSON.stringify(stored));
  expect(restore(set, d, parent)).toMatchObject({ text: "The quorum is thirty.", title: null });
});

test("typing on in the card keeps what the full editor marked the passage with", () => {
  const d = draft({ mode: "edit", filingKey: undefined, text: "The quorum is twenty." });
  const mark = { with: "k", rename: true, strike: true };
  kept.set(keyOf(d), JSON.stringify({ text: "The quorum is thirty.", span: d.span, ground: "The quorum is twenty.", ...mark }));
  textDraft.set(d);
  change(set, { text: "The quorum is forty." }, parent);
  expect(JSON.parse(kept.get(keyOf(d))!)).toMatchObject({ text: "The quorum is forty.", ground: "The quorum is twenty.", ...mark });
});

test("words typed on an amendment do not open on other lines once its parent has gained two above them", () => {
  const d = draft({ mode: "edit", filingKey: undefined, text: "The quorum is twenty." });
  textDraft.set(d);
  change(set, { text: "The quorum is thirty." }, parent);
  expect(restore(set, d, parent)).toMatchObject({ text: "The quorum is thirty." });
  // The amendment keeps its revision, so the key is the same.
  const writtenOn = WRITTEN.replace("A new line.\n", "One more.\nAnd one.\nA new line.\n");
  const moved = { ...d, writtenOn, initial: "And one.", text: "And one." };
  expect(keyOf(moved)).toBe(keyOf(d));
  expect(restore(set, moved, parent)).toBe("full");
});

test("the card keeps a draft's Depends on line, and leaves a draft whose line differs to the full editor", () => {
  const d = draft({ mode: "edit" });
  textDraft.set(d);
  kept.set(keyOf(d), JSON.stringify({ text: d.text, span: d.span, ground: "x", condition: "If funded" }));
  change(set, { reason: "Because." }, parent);
  expect(JSON.parse(kept.get(keyOf(d))!)).toMatchObject({ condition: "If funded" });
  expect(restore(set, d, parent)).toBe("full");
  // Spaces the Worker stored are not a difference.
  expect(restore(set, d, { ...parent, condition: "If funded " })).not.toBe("full");
});

test("the card does not keep a Depends on line that only repeats the record", () => {
  const d = draft({ mode: "edit" });
  textDraft.set(d);
  kept.set(keyOf(d), JSON.stringify({ text: d.text, span: d.span, ground: "x", condition: "If funded" }));
  change(set, { reason: "Because." }, { ...parent, condition: "If funded" });
  expect(JSON.parse(kept.get(keyOf(d))!)).not.toHaveProperty("condition");
});

test("the card keeps the record's line a stored one was typed over", () => {
  const d = draft({ mode: "edit" });
  textDraft.set(d);
  const stored = { text: d.text, span: d.span, ground: "x", condition: "Mine", dependsWas: "Old line" };
  kept.set(keyOf(d), JSON.stringify(stored));
  change(set, { reason: "Because." }, { ...parent, condition: "The chair's line" });
  expect(JSON.parse(kept.get(keyOf(d))!)).toMatchObject({ condition: "Mine", dependsWas: "Old line" });
});

test("one passage of a change typed on several opens with the others in the full editor, never alone in the card", () => {
  const d = draft({ mode: "new", target: null, filingKey: undefined });
  const alone = { [keyOf(d)]: JSON.stringify({ text: "Typed.", span: d.span, with: "g" }) };
  const other = (over: Partial<TextDraft>, group: string) => ({
    [keyOf({ ...d, span: [5, 6], ...over })]: JSON.stringify({ text: "x", with: group }),
  });
  const holding = (stored: Record<string, string>) =>
    vi.stubGlobal("localStorage", Object.assign(Object.create({ getItem: (k: string) => stored[k] ?? null }), stored));
  holding({ ...alone, ...other({}, "g") });
  expect(restore(set, d)).toBe("full");
  // Stored by the card before the change grew, it names no group: the others are kept under it.
  holding({ [keyOf(d)]: JSON.stringify({ text: "Typed.", span: d.span }), ...other({}, keyOf(d)) });
  expect(restore(set, d)).toBe("full");
  // The rest of the change can be in another document of the set.
  holding({ ...alone, ...other({ doc: "e" }, "g") });
  expect(restore(set, d)).toBe("full");
  for (const rest of [{}, other({}, "h"), other({ owner: "b".repeat(64) }, "g")]) {
    holding({ ...alone, ...rest });
    expect(restore(set, d)).toMatchObject({ text: "Typed." });
  }
});
