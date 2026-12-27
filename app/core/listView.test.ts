import { describe, expect, it } from "vitest";
import { listViews, patchListView, route } from "./state";

const left = () => patchListView("a", { query: "notice", filter: "@mine", section: "d|IV", cycle: "2027", row: "3" });

describe("the Proposals list between visits", () => {
  it("keeps the search and filters when coming back from a proposal", () => {
    route.set({ kind: "set", set: "a" });
    left();
    route.set({ kind: "proposal", set: "a", id: "3" });
    route.set({ kind: "set", set: "a" });
    expect(listViews.get()["a"]).toMatchObject({ query: "notice", filter: "@mine", row: "3" });
  });
  it("starts unfiltered in the same cycle once any other screen has been shown", () => {
    route.set({ kind: "set", set: "a" });
    left();
    route.set({ kind: "proposal", set: "a", id: "3" });
    route.set({ kind: "text", set: "a" });
    route.set({ kind: "proposal", set: "a", id: "3" });
    route.set({ kind: "set", set: "a" });
    expect(listViews.get()["a"]).toEqual({ filter: "all", query: "", section: "", cycle: "2027" });
  });
  it("does not carry one set's filters past another set's list", () => {
    route.set({ kind: "set", set: "a" });
    left();
    route.set({ kind: "set", set: "b" });
    expect(listViews.get()["a"]).toEqual({ filter: "all", query: "", section: "", cycle: "2027" });
  });
});
