// Scale check (SPEC §15 Larger bodies): a 60-page adopted text (~1,500 sentences) with 200 proposals, a realistic comment and decision
// history, assembled from a real local D1, then 30 proposals combined. It prints the figures the release record needs;
// vitest hides console output, so read them with `npx vitest run worker/scale.test.ts --silent=false`.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { combineSet } from "../core/compute";
import { addComment, addProposal, addSet, addStatusEvent, setDocument } from "./seedD1";
import { assembleSnapshot } from "./snapshot";
import { openTestDb, type TestDb } from "./testdb";

const ARTICLES = 30;
const PER_ARTICLE = 50; // 30 × 50 = 1,500 sentences, one per line (SPEC §4)
const PROPOSALS = 200;
const COMMENTS = 1000;
const HOT = 400; // comments on one proposal (P1): they must come back whole and in order
const EVENTS = 300;
const policy = Array.from({ length: 200 }, (_, i) => `Policy ${i + 1} requires step ${i + 1}.`).join("\n") + "\n";
const policyLines = policy.split("\n");

const base = Array.from({ length: ARTICLES }, (_, a) =>
  [
    `## Article ${a + 1}`,
    "",
    ...Array.from({ length: PER_ARTICLE }, (_, s) => `Section ${a + 1}.${s + 1} states rule number ${s + 1} of article ${a + 1}.`),
    "",
  ].join("\n"),
).join("\n");
const lines = base.split("\n");
const editable = lines.flatMap((l, i) => (l.startsWith("Section") ? [i] : []));

let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
});
afterAll(() => t.dispose());

describe("a 60-page text with 200 proposals", () => {
  it("assembles and combines 30 of them in under 2 s", async () => {
    await t.reset();
    await addSet(t.db);
    await setDocument(t.db, "birthday-party", "bylaws", base);
    await setDocument(t.db, "birthday-party", "policy", policy);
    for (let n = 1; n <= PROPOSALS; n++) {
      const at = editable[(n * 7) % editable.length]!; // one distinct line each, 7 apart: every combination is clean
      const edited = lines.slice();
      edited[at] = `${edited[at]} Amended by proposal ${n}.`;
      // Every fifth proposal also amends the second document, so combining spans both.
      const changes: Record<string, string> = { bylaws: edited.join("\n") };
      if (n % 5 === 0) changes["policy"] = policyLines.map((l, i) => (i === n % 200 ? `${l} Amended by proposal ${n}.` : l)).join("\n");
      await addProposal(t.db, { id: `P${n}`, number: n, changes });
    }
    // Two rivals rewrite the same sentence: combining them is a real conflict.
    for (const [id, number] of [
      ["X1", PROPOSALS + 1],
      ["X2", PROPOSALS + 2],
    ] as const) {
      const edited = lines.slice();
      edited[editable[3]!] = `Section 1.4 now reads differently (${id}).`;
      await addProposal(t.db, { id, number, changes: { bylaws: edited.join("\n") } });
    }
    for (let i = 0; i < COMMENTS; i++)
      await addComment(t.db, {
        proposal: i < HOT ? "P1" : `P${(i % (PROPOSALS - 1)) + 2}`,
        body: `Comment ${i}`,
        at: `2026-11-16T00:${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}Z`,
      });
    for (let i = 0; i < EVENTS; i++)
      await addStatusEvent(t.db, { proposal: `P${(i % PROPOSALS) + 1}`, status: "proposed", note: `Event ${i}` });

    const t0 = performance.now();
    const snap = await assembleSnapshot(t.db);
    const assemble = performance.now() - t0;
    const bytes = new TextEncoder().encode(JSON.stringify(snap)).length;

    const set = snap.sets[0]!;
    const ids = set.proposals.slice(0, 30).map((p) => p.id);
    const t1 = performance.now();
    const combined = combineSet(set, ids);
    const combine = performance.now() - t1;

    console.log(
      `scale: ${lines.length} lines, ${PROPOSALS} proposals, ${COMMENTS} comments (${HOT} on one), ${EVENTS} events; assemble ${assemble.toFixed(0)} ms, snapshot ${(bytes / 1024).toFixed(0)} KB, combine 30 ${combine.toFixed(0)} ms; node ${process.version}`,
    );
    expect(set.proposals).toHaveLength(PROPOSALS + 2);
    expect(combined.status).toBe("clean");
    const rivals = combineSet(set, [...ids, "X1", "X2"]);
    expect(rivals.status).toBe("conflict");
    expect(assemble + combine).toBeLessThan(2000);
    // Many comments on one proposal come back whole and in SQL order (created_at, id).
    const hot = set.proposals.find((p) => p.id === "P1")!.comments ?? [];
    expect(hot.map((c) => c.body)).toEqual(Array.from({ length: HOT }, (_, i) => `Comment ${i}`));
  }, 120_000);
});
