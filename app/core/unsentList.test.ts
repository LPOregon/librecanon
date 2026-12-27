import { describe, expect, it } from "vitest";
import type { SetSnapshot } from "./snapshot";
import { unsentList } from "./unsentList";

const me = "a".repeat(64);
const text = "# Rules\n\n## Article I\n\nOne.\n\n## Article II\n\nTwo.\n";
const set = {
  id: "s",
  config: { documents: [{ id: "d", title: "Rules" }] },
  documents: [{ id: "d", base: { sha: "abc", text } }],
  proposals: [{ id: "7", title: "Meet monthly", state: "open", revision: 2, edits: {} }],
} as unknown as SetSnapshot;
const key = (target: string, mode: string, span: string, sha = "abc") => `librecanon/draft/${me}/s/d/${target}/${mode}/${span}/${sha}`;

describe("unsentList", () => {
  it("lists a passage or a proposal once, whatever mode, revision or text it was typed on", () => {
    const keys = [key("adopted", "new", "4-5"), key("adopted", "idea", "4-5"), key("7-r1", "edit", "0-1"), key("7-r2", "edit", "0-1")];
    expect(unsentList(set, keys, me).map((d) => [d.label, d.route])).toEqual([
      ["Article I", { kind: "text", set: "s", doc: "d", line: 4 }],
      ["#7 Meet monthly", { kind: "proposal", set: "s", id: "7" }],
    ]);
  });
  it("sends wording typed on an earlier text to Text, and nothing to anyone signed out", () => {
    const [old] = unsentList(set, [key("adopted", "new", "4-5", "old")], me);
    expect(old?.route).toEqual({ kind: "text", set: "s", doc: "d" });
    expect(unsentList(set, [key("adopted", "new", "4-5")], undefined)).toEqual([]);
  });
});
