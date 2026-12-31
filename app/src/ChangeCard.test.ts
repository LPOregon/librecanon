/// <reference path="./vite-env.d.ts" />
import { readFileSync } from "node:fs";
import { afterEach, expect, it } from "vitest";
import { render } from "svelte/server";
import { effectiveText } from "../core/edit/draft";
import { openingSeeds } from "../core/edit/selection";
import { wordingOf } from "../core/edit/split";
import { splitlines } from "../core/merge/merge";
import { session } from "../core/session";
import type { Snapshot, Visibility } from "../core/snapshot";
import { snapshot, type TextDraft } from "../core/state";
import ChangeCard from "./ChangeCard.svelte";
import { withoutComments, withoutTags } from "../test/html";

const OWNER = "a".repeat(64);
const NONE = { save: false, agree: false, suggest: false, amend: false, reopens: false };
type Can = typeof NONE;

let page = "";
/** The card's words for wording typed on 4.2, whose text the box opened on. */
function card(
  mode: TextDraft["mode"],
  can: Partial<Can>,
  role: string,
  visibility: Visibility = "private",
  patch: Partial<TextDraft> = {},
) {
  const snap = JSON.parse(readFileSync(new URL("../public/data/snapshot.json", import.meta.url), "utf8")) as Snapshot;
  snap.visibility = visibility;
  snapshot.set(snap);
  const set = snap.sets.find((s) => s.id === "birthday-party")!;
  const p = set.proposals.find((x) => x.id === "4.2")!;
  const seed = openingSeeds(set, p, ["bylaws"])[0]!;
  const adopted = set.documents[0]!.base;
  const writtenOn = effectiveText(set, p, "bylaws");
  const initial = wordingOf(splitlines(writtenOn), seed.start, seed.end);
  session.set({ name: "Wren Ashby", admin: false, roles: { "birthday-party": role }, activityOwner: OWNER });
  const d: TextDraft = {
    owner: OWNER,
    set: set.id,
    doc: "bylaws",
    start: seed.start,
    end: seed.end,
    target: { id: p.id, revision: p.revision },
    mode,
    adopted: adopted.text,
    baseSha: adopted.sha,
    writtenOn,
    span: [seed.start, seed.end],
    initial,
    text: `${initial} And more.`,
    title: null,
    reason: "",
    ...patch,
  };
  const none = () => {};
  page = withoutComments(
    render(ChangeCard, {
      props: {
        set,
        d,
        ...(d.target && { p }),
        can: d.target ? { ...NONE, ...can } : null,
        to: "Joel Park",
        redacted: visibility === "redacted",
        reading: null,
        stale: false,
        onRead: none,
        onType: none,
        onSent: none,
        onDiscard: none,
        onSwitch: none,
        onFull: none,
      },
    }).body,
  );
  return withoutTags(page, " ").replace(/\s+/g, " ");
}

afterEach(() => {
  session.set(null);
  snapshot.set(null);
});

it("says in one line what the send does", () => {
  const lines = {
    suggest: "This goes to Joel Park as suggested wording. #4.2 changes only if they accept it.",
    amend: "This is filed as an amendment for the committee to decide.",
    save: "This changes #4.2 itself.",
  };
  const shown = {
    suggest: card("suggest", { suggest: true }, "member"),
    amend: card("amend", { amend: true }, "member"),
    save: card("edit", { save: true }, "member"),
  };
  for (const how of ["suggest", "amend", "save"] as const)
    for (const other of ["suggest", "amend", "save"] as const) expect(shown[how].includes(lines[other])).toBe(how === other);
});

it("tells someone who may not propose what a suggestion can become where anyone can read, and only there", () => {
  const line = "If someone else proposes it as an amendment, anyone can read it, with “Suggested by” and your name.";
  expect(card("suggest", { suggest: true }, "alternate", "public")).toContain(line);
  expect(card("suggest", { suggest: true }, "member", "public")).not.toContain(line);
  expect(card("suggest", { suggest: true }, "alternate", "private")).not.toContain(line);
});

it("warns beside a typed title that still says what the wording no longer does", () => {
  const typed = card("edit", { save: true }, "member", "private", {
    title: "The quorum of forty",
    writtenOn: "A quorum of forty.\n",
    span: [0, 1],
    initial: "A quorum of forty.",
    text: "A quorum of fifty.",
  });
  expect(typed).toContain("The title still says “forty”.");
  expect(card("edit", { save: true }, "member")).not.toContain("The title still says");
});

it("says how long the words are kept once there are any", () => {
  expect(card("edit", { save: true }, "member")).toContain("Kept on this device until you send or discard it.");
});

it("draws a list one item a line", () => {
  const text = "Batteries:\n• Only at the outlets.\n• Never overnight.";
  card("new", {}, "member", "private", { target: null, text });
  const added = [...page.matchAll(/<p class="change-preview">(.*?)<\/p>/gs)].map((m) =>
    [...m[1]!.matchAll(/<ins>(.*?)<\/ins>/gs)].map((x) => x[1]).join(""),
  );
  expect(added.filter(Boolean).map((x) => x.trim())).toEqual(["Batteries:", "• Only at the outlets.", "• Never overnight."]);
});
