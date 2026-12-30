import { describe, expect, it } from "vitest";
import { inPlace } from "./suggestionPlace";

const TEXT = "# Rules\n\nAllow 30 days.\nKeep quorum.\n\n## Notice\n\nSend it in 30 days or 40 days.\nBy post.\n";
const line = (text: string, words: string) => text.split("\n").findIndex((l) => l.includes(words));
const lines = (text: string, words: string, count = 1) => ({ start: line(text, words), end: line(text, words) + count });
const phrase = (text: string, words: string, inside = words) => {
  const start = line(text, inside);
  const startColumn = text.split("\n")[start]!.indexOf(words);
  return { start, end: start + 1, startColumn, endColumn: startColumn + words.length };
};

describe("inPlace", () => {
  it("on the text it was written on: the passage itself or part of it, and no other", () => {
    const made = lines(TEXT, "Allow 30", 2);
    const at = (chosen: Parameters<typeof inPlace>[3], from = made) => inPlace(TEXT, TEXT, from, chosen);
    expect(at(made)).toBe(true);
    expect(at(lines(TEXT, "Keep quorum"))).toBe(true);
    expect(at(phrase(TEXT, "30 days", "Allow"))).toBe(true);
    expect(at(lines(TEXT, "Send it"))).toBe(false);
    expect(at({ start: made.start, end: made.end + 2 })).toBe(false);
    const part = phrase(TEXT, "30 days", "Send it");
    expect(at(part, part)).toBe(true);
    expect(at(phrase(TEXT, "40 days"), part)).toBe(false);
    expect(at(phrase(TEXT, "30 days", "Allow"), part)).toBe(false);
    expect(at(lines(TEXT, "Send it"), part)).toBe(false);
  });

  it("follows the passage when lines are added or removed above it", () => {
    const now = TEXT.replace("# Rules\n", "# Rules\n\nNew first.\nNew second.\n").replace("Keep quorum.\n", "");
    const made = phrase(TEXT, "30 days", "Send it");
    expect(inPlace(TEXT, now, made, phrase(now, "30 days", "Send it"))).toBe(true);
    expect(inPlace(TEXT, now, made, phrase(now, "40 days"))).toBe(false);
    expect(inPlace(TEXT, now, made, phrase(now, "30 days", "Allow"))).toBe(false);
  });

  it("takes the lines as they were rewritten, split, joined or added to in the same paragraph", () => {
    const made = lines(TEXT, "Allow 30", 2);
    for (const [now, count] of [
      [TEXT.replace("Allow 30 days.", "Allow 45 days."), 2],
      [TEXT.replace("Allow 30 days.", "Allow 45 days.\nCount from the notice."), 3],
      [TEXT.replace("Allow 30 days.\nKeep quorum.", "Allow 30 days and keep quorum."), 1],
      [TEXT.replace("Keep quorum.", "Keep quorum.\nCount alternates."), 3],
    ] as const)
      expect(inPlace(TEXT, now, made, lines(now, "Allow", count)), now).toBe(true);
    const before = TEXT.replace("Allow 30", "First.\nAllow 30");
    expect(inPlace(TEXT, before, made, lines(before, "First.", 3))).toBe(true);
    const section = TEXT.replace("Keep quorum.\n", "Keep quorum.\nMore.\n\nAnother paragraph.\n");
    expect(inPlace(TEXT, section, made, lines(section, "Allow", 5))).toBe(false);
    expect(inPlace(TEXT, section, made, lines(section, "Another paragraph"))).toBe(false);
  });

  it("finds a passage moved whole, and only once it has left its place", () => {
    const now = "# Rules\n\nKeep quorum.\n\n## Notice\n\nSend it in 30 days or 40 days.\nBy post.\n\n## Time\n\nAllow 30 days.\n";
    expect(inPlace(TEXT, now, lines(TEXT, "Allow 30"), lines(now, "Allow 30"))).toBe(true);
    expect(inPlace(TEXT, now, phrase(TEXT, "30 days", "Allow"), phrase(now, "30 days", "Allow"))).toBe(true);
    expect(inPlace(TEXT, now, phrase(TEXT, "30 days", "Allow"), phrase(now, "30 days", "Send it"))).toBe(false);
    const twice = `${TEXT}\nAllow 30 days.\n`;
    const second = { start: twice.trimEnd().split("\n").length - 1, end: twice.trimEnd().split("\n").length };
    expect(inPlace(TEXT, twice, lines(TEXT, "Allow 30"), second)).toBe(false);
  });

  it("does not count the space or the line end a selection took with it", () => {
    const made = phrase(TEXT, "30 days", "Send it");
    const chosen = phrase(TEXT, "30 days ", "Send it");
    expect(inPlace(TEXT, TEXT, made, chosen)).toBe(true);
    expect(inPlace(TEXT, TEXT, made, { ...chosen, startColumn: chosen.startColumn - 1 })).toBe(true);
    const at = line(TEXT, "Allow 30");
    const own = { start: at, end: at + 1 };
    expect(inPlace(TEXT, TEXT, own, { start: at, end: at + 2, startColumn: 0, endColumn: 0 })).toBe(true);
    expect(inPlace(TEXT, TEXT, own, { start: at, end: at + 2, startColumn: 0, endColumn: 4 })).toBe(false);
  });

  it("has no place where the passage was taken out", () => {
    const now = TEXT.replace("Allow 30 days.\nKeep quorum.\n\n", "");
    const made = lines(TEXT, "Allow 30", 2);
    for (let start = 0; start < 5; start++) expect(inPlace(TEXT, now, made, { start, end: start + 1 }), String(start)).toBe(false);
  });
});
