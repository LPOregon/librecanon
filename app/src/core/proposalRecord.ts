// Working-letter and amendment ids, and the PR body (SPEC.md §5). Worker-safe:
// imports only js-yaml, so app/worker can use it. slugify/commitMessage moved here
// from core/edit/save.ts; save.ts re-exports them so its callers do not change.
import { dump, load } from "js-yaml";

export type PrMeta = {
  id: string;
  set: string;
  cycle: string;
  proposer?: string;
  proposer_id?: string;
  parent?: string;
  parentId?: string;
  alternatives?: string[];
  blanks?: Record<string, { label: string; candidates: string[] }>;
  [key: string]: unknown;
};

export type PrSection = { heading: string; text: string };

export { nextAmendment, nextLetter, slugify } from "./ids";

export function commitMessage(id: string, title: string, by: string): string {
  return `#${id} ${title} — proposed by ${by} via LibreCanon`;
}

/** SPEC.md §5 PR body: `<!-- proposal` yaml marker + one `##` section per heading. */
export function buildProposalBody(meta: PrMeta, sections: PrSection[]): string {
  const { id, set, cycle, proposer, proposer_id, parent, parentId, alternatives, blanks, ...extra } = meta;
  const data: Record<string, unknown> = {
    v: 1,
    id,
    set,
    cycle,
    ...(proposer ? { proposer } : {}),
    ...(proposer_id ? { proposer_id } : {}),
    ...((parent ?? parentId) ? { parent: parent ?? parentId } : {}),
    ...(alternatives?.length ? { alternatives } : {}),
    ...(blanks && Object.keys(blanks).length ? { blanks } : {}),
    ...extra,
  };
  const head = `<!-- proposal\n${dump(data, { lineWidth: -1 }).trimEnd()}\n-->`;
  const body = sections.map((s) => `## ${s.heading}\n${s.text}`).join("\n\n");
  return `${head}\n\n${body}\n`;
}

/** The proposal marker's id and cycle, or nulls when the body has no readable marker. */
export function parseProposalMarker(body: string | null): { id: string | null; cycle: string | null } {
  const none = { id: null, cycle: null };
  if (!body) return none;
  try {
    const m = body.match(/<!-- proposal\n([\s\S]*?)\n-->/);
    if (!m) return none;
    const meta = load(m[1]!) as Record<string, unknown>;
    return {
      id: typeof meta["id"] === "string" ? (meta["id"] as string) : null,
      cycle: typeof meta["cycle"] === "string" ? (meta["cycle"] as string) : null,
    };
  } catch {
    return none;
  }
}

/** UTF-8 bytes as base64 (btoa throws on non-Latin1; bylaws text has en-dashes). */
export function utf8ToB64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
