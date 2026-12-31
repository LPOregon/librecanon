import { describe, expect, it } from "vitest";
import { listViews, openListAtTop, patchListView, route } from "./state";

const left = () => patchListView("a", { query: "notice", filter: "@mine", section: "d|IV", cycle: "2027", row: "3" });

describe("the Proposals list between visits", () => {
  it("keeps the search and filters when coming back from a proposal", () => {
    route.set({ kind: "set", set: "a" });
    left();
    route.set({ kind: "proposal", set: "a", id: "3" });
    route.set({ kind: "set", set: "a" });
    expect(listViews.get()["a"]).toMatchObject({ query: "notice", filter: "@mine", row: "3" });
  });
  it("starts unfiltered in the current cycle once any other screen has been shown", () => {
    route.set({ kind: "set", set: "a" });
    left();
    route.set({ kind: "proposal", set: "a", id: "3" });
    route.set({ kind: "text", set: "a" });
    route.set({ kind: "proposal", set: "a", id: "3" });
    route.set({ kind: "set", set: "a" });
    expect(listViews.get()["a"]).toBeUndefined();
  });
  it("does not carry one set's filters past another set's list", () => {
    route.set({ kind: "set", set: "a" });
    left();
    route.set({ kind: "set", set: "b" });
    expect(listViews.get()["a"]).toBeUndefined();
  });
  it("opens from the top bar in the current cycle and at no row, with the search and filters kept", () => {
    route.set({ kind: "set", set: "a" });
    left();
    route.set({ kind: "proposal", set: "a", id: "3" });
    openListAtTop("a");
    route.set({ kind: "set", set: "a" });
    expect(listViews.get()["a"]).toEqual({ filter: "@mine", query: "notice", section: "d|IV" });
  });
  it("leaves the list as it is when the tab is pressed on it", () => {
    route.set({ kind: "set", set: "a" });
    left();
    openListAtTop("a");
    expect(listViews.get()["a"]).toMatchObject({ cycle: "2027", row: "3" });
  });
});
