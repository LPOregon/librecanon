import { beforeEach, describe, expect, it } from "vitest";
import { forgetAccess, getAccess, saveAccess } from "../access";
import { resetInstanceRepo, setInstanceRepo } from "../api";
import { ENGINE_VERSION, SNAPSHOT_FORMAT_V } from "../snapshot";
import { snapshot } from "../state";
import type { Snapshot } from "../snapshot";

import { rebaseProposal } from "../compute";
import { parsePrBody, prBody } from "../harness";
import {
  b64ToUtf8,
  buildFileText,
  commitMessage,
  defaultStatusId,
  patchPr,
  postComment,
  prBodyFor,
  rejectNoOp,
  slugify,
  thirdDegreeWarning,
  utf8ToB64,
  ensureFresh,
} from "./save";

beforeEach(() => {
  snapshot.set({ v: 2 } as Snapshot);
  resetInstanceRepo();
  forgetAccess("lpo");
});

it("requires reload when a legacy snapshot meets a current deployment", async () => {
  snapshot.set({ v: 1 } as Snapshot);
  const fetchImpl = (async () => new Response(JSON.stringify({ engine: ENGINE_VERSION, formats: { snapshot: 2, config: 2 } }))) as typeof fetch;
  await expect(ensureFresh(fetchImpl)).rejects.toThrow(/reload/i);
});

it("reports migration for a current engine serving legacy formats", async () => {
  const fetchImpl = (async () => new Response(JSON.stringify({ engine: ENGINE_VERSION, formats: { snapshot: 1, config: 1 } }))) as typeof fetch;
  await expect(ensureFresh(fetchImpl)).rejects.toThrow(/migrat/i);
});

const writeFetch = (bodies: string[]): typeof fetch =>
  (async (url: unknown, init?: RequestInit) => {
    if (String(url).endsWith("version.json")) {
      return { ok: true, status: 200, headers: new Headers(), json: async () => ({ engine: ENGINE_VERSION, formats: { snapshot: SNAPSHOT_FORMAT_V, config: 2 } }) } as unknown as Response;
    }
    bodies.push(JSON.parse(init?.body as string).body as string);
    return { ok: true, status: 200, headers: new Headers(), json: async () => ({}) } as unknown as Response;
  }) as typeof fetch;

describe("rejectNoOp", () => {
  it("throws when nothing changed", () => {
    expect(() => rejectNoOp(["a"], ["a"])).toThrow(/no-op/i);
  });
});
describe("utf8 base64", () => {
  it("round-trips en-dashes without throwing", () => {
    const text = "Article I – Name — “quoted”.\nSecond.\n";
    expect(() => utf8ToB64(text)).not.toThrow();
    expect(b64ToUtf8(utf8ToB64(text))).toBe(text);
  });
});

describe("prBodyFor", () => {
  it("matches the SPEC §5 shape", () => {
    const body = prBodyFor(
      { id: "4.1", set: "lpo", cycle: "2027", proposer: "Jane Doe", blanks: { X: { label: "Minimum", candidates: ["10"] } } },
      [{ heading: "Justification", text: "Why." }],
    );
    expect(body).toContain("4.1");
    expect(body).toContain("set: lpo");
    expect(body).toContain("## Justification");
    expect(body).toContain("Why.");
  });
});

describe("helpers", () => {
  it("slugifies titles", () => {
    expect(slugify("Voting members seasoning requirement!")).toBe("voting-members-seasoning-requirement");
  });

  it("writes the commit message", () => {
  expect(commitMessage("4.2", "Seasoning", "Jane")).toBe("#4.2 Seasoning — proposed by Jane via LibreCanon");
  });

  it("warns on a third-degree amendment only", () => {
    expect(thirdDegreeWarning(1)).toBe(false);
    expect(thirdDegreeWarning(2)).toBe(true);
  });

  it("picks the default status per kind", () => {
    const statuses = [
      { id: "discussing", label: "D", applies_to: ["proposal" as const], default: true },
      { id: "pending", label: "P", applies_to: ["amendment" as const], default: true },
    ];
    expect(defaultStatusId(statuses, false)).toBe("discussing");
    expect(defaultStatusId(statuses, true)).toBe("pending");
  });
});

describe("comment marker (SPEC §10)", () => {
  it("personal-token mode posts no by-marker", async () => {
    setInstanceRepo("o", "r");
    saveAccess("lpo", { mode: "personal-token", name: "Octocat", token: "t" }, false);
    const bodies: string[] = [];
    await postComment({ set: "lpo", number: 1, quote: undefined, body: "hello", fetchImpl: writeFetch(bodies) });
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).not.toContain("by:");
    expect(bodies[0]).toContain("hello");
  });
});
describe("prBodyFor unknown keys (SPEC §15)", () => {
  it("round-trips report_number/origin/minority_report/future keys", () => {
    const body = prBodyFor(
      { id: "10", set: "lpo", cycle: "2027", report_number: "10", origin: "Proposal 10, 2024 report", minority_report: { for: "4", signers: ["Jane Doe"] }, future_key: "keep" },
      [{ heading: "Justification", text: "Why." }],
    );
    const { meta } = parsePrBody(body);
    expect(meta).toMatchObject({ report_number: "10", origin: "Proposal 10, 2024 report", future_key: "keep" });
    expect(meta["minority_report"]).toMatchObject({ for: "4", signers: ["Jane Doe"] });
  });
});

describe("patchPr unknown keys (SPEC §15)", () => {
  it("novel key in the live body survives a title/body patch", async () => {
    setInstanceRepo("o", "r");
    saveAccess("lpo", { mode: "personal-token", name: "Jane", token: "t" }, false);
    const live = prBody(
      { id: "10", set: "lpo", cycle: "2027", future_key: "keep" },
      [{ heading: "Justification", text: "Old." }],
    );
    const patched: string[] = [];
    const fetchImpl = (async (url: unknown, init?: RequestInit) => {
      if (String(url).endsWith("version.json")) {
        return { ok: true, status: 200, headers: new Headers(), json: async () => ({ engine: ENGINE_VERSION, formats: { snapshot: SNAPSHOT_FORMAT_V, config: 2 } }) } as unknown as Response;
      }
      if (!init?.body) {
        return { ok: true, status: 200, headers: new Headers(), json: async () => ({ body: live }) } as unknown as Response;
      }
      patched.push(JSON.parse(init.body as string).body as string);
      return { ok: true, status: 200, headers: new Headers(), json: async () => ({}) } as unknown as Response;
    }) as typeof fetch;
    const next = prBodyFor({ id: "10", set: "lpo", cycle: "2027", proposer: "Jane" }, [{ heading: "Justification", text: "New." }]);
    await patchPr({ set: "lpo", number: 1, title: "#10 Thing", body: next, fetchImpl });
    expect(patched).toHaveLength(1);
    expect(patched[0]).toContain("future_key: keep");
    expect(patched[0]).toContain("New.");
  });
});
describe("buildFileText newline rule", () => {
  it("equals rebaseProposal text on a behind case", () => {
    // Base gains a new leading line on main; the proposal edits the old second line.
    const oldText = "First.\nSecond.\n";
    const newBaseText = "Zero.\nFirst.\nSecond.\n";
    const proposalText = "First.\nSecond amended.\n";
    const rebased = rebaseProposal(oldText, newBaseText, proposalText);
    expect(rebased.result).toBe("rebased");
    const editedLines = ["Zero.", "First.", "Second amended."];
    expect(buildFileText(newBaseText, editedLines)).toBe(rebased.text);
  });

  it("keeps the no-trailing-newline form", () => {
    expect(buildFileText("a", ["a", "b"])).toBe("a\nb");
  });
});

describe("editor 401 handling (Proposal screen parity)", () => {
  const versioned = (status: number): typeof fetch =>
    (async (url: unknown) => {
      if (String(url).endsWith("version.json")) {
        return new Response(JSON.stringify({ engine: ENGINE_VERSION, formats: { snapshot: SNAPSHOT_FORMAT_V, config: 2 } }), { status: 200 });
      }
      return new Response("{}", { status });
    }) as typeof fetch;

  it("a 401 in the editor save flow discards credentials", async () => {
    setInstanceRepo("o", "r");
    saveAccess("lpo", { mode: "personal-token", name: "Jane", token: "t" }, false);
    await expect(patchPr({ set: "lpo", number: 1, title: "#1 Thing", fetchImpl: versioned(401) })).rejects.toThrow(/401/);
    expect(getAccess("lpo")).toBeNull();
  });
});

describe("stale format writes", () => {
  it.each([{ snapshot: 1, config: 2 }, { snapshot: 1 }])("preserves draft and refuses writes for %j", async (formats) => {
    setInstanceRepo("o", "r");
    saveAccess("lpo", { mode: "personal-token", name: "Jane", token: "t" }, false);
    const calls: string[] = [];
    const fetchImpl = (async (url: unknown, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${String(url)}`);
      return new Response(JSON.stringify({ engine: ENGINE_VERSION, formats }), { status: 200 });
    }) as typeof fetch;
    const draft = { set: "lpo", number: 1, title: "Draft title", body: "Draft body", fetchImpl };
    await expect(patchPr(draft)).rejects.toThrow(/reload/i);
    expect(calls).toEqual(["GET ./data/version.json"]);
    expect(draft).toMatchObject({ title: "Draft title", body: "Draft body" });
  });
});

describe("patchPr App-authored tamper guard (SPEC §10)", () => {
  it("patchPr refuses to rewrite an App-authored PR body when another account edited it on GitHub", async () => {
    setInstanceRepo("o", "r");
    saveAccess("lpo", { mode: "personal-token", name: "Jane", token: "t" }, false);
    snapshot.set({
      v: 2,
      generatedAt: "2026-11-15T00:00:00Z",
      repo: { owner: "o", name: "r" },
      access: "personal-token",
      sets: [{ id: "lpo", config: { id: "lpo", name: "LPO", short: "LPO", cycle: "2027", bots: ["the-bot"], statuses: [], template: [], documents: [] }, documents: [], proposals: [], skipped: [], editions: [] }],
    } as Snapshot);
    const f: typeof fetch = (async (url: unknown, init?: RequestInit) => {
      const u = String(url);
      if (u.endsWith("version.json")) return new Response(JSON.stringify({ engine: ENGINE_VERSION, formats: { snapshot: 2, config: 2 } }));
      if (u.endsWith("/pulls/7") && (!init?.method || init.method === "GET")) {
        return new Response(JSON.stringify({ node_id: "PR_7", user: { login: "the-bot" }, body: prBodyFor({ id: "7", set: "lpo", cycle: "2027" }, [{ heading: "Justification", text: "Old" }]) }));
      }
      if (u === "https://api.github.com/graphql") {
        return new Response(JSON.stringify({ data: { nodes: [{ id: "PR_7", editor: { login: "mallory" } }] } }));
      }
      throw new Error(`unexpected ${u}`);
    }) as typeof fetch;
    await expect(
      patchPr({ set: "lpo", number: 7, body: prBodyFor({ id: "7", set: "lpo", cycle: "2027" }, [{ heading: "Justification", text: "New" }]), fetchImpl: f }),
    ).rejects.toThrow(/edited.*on GitHub.*admin/i);
  });
});
