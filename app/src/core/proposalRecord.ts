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

export function slugify(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "proposal";
}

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

const LETTER_ID = /^[A-Z]+$/;

const letterValue = (s: string): number => {
  let n = 0;
  for (const c of s) n = n * 26 + (c.charCodeAt(0) - 64);
  return n;
};

const valueLetter = (n: number): string => {
  let s = "";
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
};

/** Bijective base 26, one past the highest used letter; non-letter ids (4.2, 5-alt) are ignored. */
export function nextLetter(used: string[]): string {
  let max = 0;
  for (const id of used) if (LETTER_ID.test(id)) max = Math.max(max, letterValue(id));
  return valueLetter(max + 1);
}

/** `<parentId>.a<n>`, n one past the highest directly under that parent. */
export function nextAmendment(parentId: string, used: string[]): string {
  const esc = parentId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`^${esc}\\.a(\\d+)$`);
  let max = 0;
  for (const id of used) {
    const m = id.match(re);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${parentId}.a${max + 1}`;
}

/** UTF-8 bytes as base64 (btoa throws on non-Latin1; bylaws text has en-dashes). */
export function utf8ToB64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
