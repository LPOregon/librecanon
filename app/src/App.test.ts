/// <reference path="./vite-env.d.ts" />
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { render } from "svelte/server";
import type { Snapshot } from "../core/snapshot";
import { remembered, route, snapshot } from "../core/state";
import App from "./App.svelte";

const data = readFileSync(new URL("../public/data/snapshot.json", import.meta.url), "utf8");

// Off the Proposals screen nothing has cleaned the remembered selection, so the badge filters it itself (crawl rule 14 cannot see this).
it("leaves a closed, a withdrawn and an unknown proposal out of the nav's Combined count", () => {
  vi.stubGlobal("localStorage", { length: 0, key: () => null, getItem: () => null, setItem: () => {}, removeItem: () => {} });
  const record = JSON.parse(data) as Snapshot;
  const set = record.sets.find((s) => s.id === "birthday-party")!;
  set.proposals.find((p) => p.id === "1")!.state = "closed";
  set.proposals.find((p) => p.id === "2")!.state = "withdrawn";
  snapshot.set(record);
  route.set({ kind: "reports", set: set.id });
  remembered.set({ [set.id]: { ids: ["1", "2", "4.2", "gone-from-this-term"], blanks: {} } });
  const html = render(App).body.replace(/<!--.*?-->/g, "");
  expect(html).toMatch(/Combined\s*<span class="count[^"]*">1<\/span>/);
});
