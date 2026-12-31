import { describe, expect, it } from "vitest";
import type { Revision } from "./revisions";
import { titleSpan, wordingChanges, type FiledRevision } from "./wordingChange";

const front = (adopted: string) => `---\ntitle: "Bylaws"\nadopted: "${adopted}"\n---\n`;
const OLD = `${front("2024-03-16")}# Bylaws\n\n## Article IV\n\n### Sec. 3. Notice\n\nNotice is posted for ten days.\n\n### Sec. 4. Large Spending\n\nThe Board may spend ten thousand dollars.\n`;
/** What a members' meeting adopted: a section above, and another quorum. */
const NEW = OLD.replace("2024-03-16", "12 December 2026").replace(
  "### Sec. 3. Notice",
  "### Sec. 3. Meetings Online\n\nMeetings may be online.\n\n### Sec. 3a. Notice",
);
const rev = (baseSha: string, text: string): FiledRevision => ({ changes: [{ docId: "bylaws", baseSha, text }], blanks: {} });
const texts: Record<string, string> = { old: OLD, new: NEW };
const textOf = (_doc: string, sha: string) => texts[sha];
const spend = (text: string, sum: string) => text.replace("ten thousand", sum);

describe("wordingChanges", () => {
  it("shows what the proposal changed, not what an import between the two revisions did", () => {
    const [only, ...rest] = wordingChanges(rev("old", spend(OLD, "twelve thousand")), rev("new", spend(NEW, "fourteen thousand")), textOf);
    expect(rest).toEqual([]);
    expect(only).toEqual({
      docId: "bylaws",
      kind: "same",
      before: spend(NEW, "twelve thousand"),
      after: spend(NEW, "fourteen thousand"),
    });
  });

  it("says nothing changed when the same change was only placed on the newer text", () => {
    expect(wordingChanges(rev("old", spend(OLD, "twelve thousand")), rev("new", spend(NEW, "twelve thousand")), textOf)).toEqual([]);
  });

  it("shows each on its own text where the import changed the passage itself", () => {
    const moved = spend(NEW, "eleven thousand");
    const [only] = wordingChanges(rev("old", spend(OLD, "twelve thousand")), rev("m", spend(NEW, "fourteen thousand")), (_d, sha) =>
      sha === "m" ? moved : texts[sha],
    );
    expect(only).toEqual({
      docId: "bylaws",
      kind: "apart",
      parts: [
        { base: OLD, text: spend(OLD, "twelve thousand") },
        { base: moved, text: spend(NEW, "fourteen thousand") },
      ],
    });
  });

  it("reads an earlier text from the answer, and says so where neither has it", () => {
    const [was, now] = [spend(OLD, "twelve thousand"), spend(NEW, "fourteen thousand")];
    const onlyNew = (_d: string, sha: string) => (sha === "new" ? NEW : undefined);
    expect(wordingChanges(rev("old", was), rev("new", now), onlyNew)).toEqual([{ docId: "bylaws", kind: "unread" }]);
    const served: FiledRevision = { changes: [{ docId: "bylaws", baseSha: "old", text: was, base: OLD }], blanks: {} };
    expect(wordingChanges(served, rev("new", now), onlyNew)[0]!.kind).toBe("same");
  });

  it("needs no text to compare two on the same one, and takes a document only one of them changes as unchanged in the other", () => {
    const nothing = () => undefined;
    expect(wordingChanges(rev("x", "a\n"), rev("x", "b\n"), nothing)).toEqual([
      { docId: "bylaws", kind: "same", before: "a\n", after: "b\n" },
    ]);
    const none: FiledRevision = { changes: [], blanks: {} };
    expect(wordingChanges(none, rev("new", spend(NEW, "one")), textOf)).toEqual([
      { docId: "bylaws", kind: "same", before: NEW, after: spend(NEW, "one") },
    ]);
    expect(wordingChanges(rev("new", spend(NEW, "one")), none, textOf)[0]).toMatchObject({ after: NEW });
  });
});

describe("titleSpan", () => {
  const row = (r: number, reason: string, over: Partial<Revision> = {}): Revision => ({
    rev: r,
    reason,
    by: "x",
    date: "2026-12-01",
    ...over,
  });
  it("runs from the revision the title was last written in to the newest, once the wording has changed since", () => {
    expect(titleSpan([row(1, "propose"), row(2, "fold")])).toEqual([1, 2]);
    expect(titleSpan([row(1, "propose"), row(2, "edit"), row(3, "title", { was: "a" }), row(4, "relate"), row(5, "agree")])).toEqual([
      3, 5,
    ]);
    expect(titleSpan([row(1, "propose"), row(2, "edit", { was: "a" }), row(3, "fold")])).toEqual([2, 3]);
  });
  it("is empty while the wording is the one the title was written on", () => {
    expect(titleSpan([])).toBeNull();
    expect(titleSpan([row(1, "propose")])).toBeNull();
    expect(titleSpan([row(1, "propose"), row(2, "edit"), row(3, "title", { was: "a" }), row(4, "relate"), row(5, "rebase")])).toBeNull();
    expect(titleSpan([row(1, "propose"), row(2, "edit", { same: true })])).toBeNull();
  });
});
