// The plan for importing a seed file (SPEC.md §12): `seed/<set>-<year>.yml` in, the revisions to write out, or every problem found.
// Pure but for hashing: it reads nothing and writes nothing, so a seed that fails any check is refused before D1 is touched.
import { ended } from "../core/edit/draft";
import { deriveState, type StatusConfig } from "../core/deriveState";
import { isSafeName } from "../core/members";
import { inputProblems } from "../core/merge/blank-lines";
import { splitlines } from "../core/merge/merge";
import { sha256Hex } from "../core/hash";
import { MAX_CHAIN, MAX_TEXT, PROPOSAL_ID, parseAlternatives, parseBlanks, type Draft } from "./propose";
import { HIDDEN, LINE_BREAKS, byteLength, isObj, oneLine } from "./writeKit";
import { tooDeep } from "../core/markdown";

const MAX_PROPOSALS = 200;
const MAX_SECTION = 10_000;
/** Keys the seed files carry for the fixture generator (`worker/fixtures.gen.ts`); the import ignores them. */
const FILE_KEYS = ["set", "source_doc", "proposals", "rebases", "combos"];
// shortcut: no `comments:` or `status_history:` keys, no seed file has them; build them when an organization's import needs them.
const PROPOSAL_KEYS = [
  "id",
  "title",
  "edits",
  "parent",
  "alternatives",
  "blanks",
  "proposer",
  "report_number",
  "origin",
  "minority_report",
];

type Planned = {
  id: string;
  parent: string | null;
  status: string;
  proposer: string;
  draft: Draft;
  origin: string | null;
  report: string | null;
  minority: string | null;
}; // `minority`: the id this proposal is declared a minority report for
type SeedPlan = { plan: Planned[]; skipped: string[]; errors: string[] };
type SeedConfig = { statuses: StatusConfig[]; template: Array<{ heading: string; role?: string }>; documents: Array<{ id: string }> };

/**
 * The body sections of a seed proposal: a section's text is the proposal's key named like its heading
 * (lower-cased); the rationale also answers to `justification`. A heading that names one of the proposal's own fields (`Title`) has no key to read.
 */
function bodyOf(p: Record<string, unknown>, template: SeedConfig["template"], fail: (m: string) => void): Draft["sections"] {
  const out: Draft["sections"] = [];
  for (const t of template) {
    const keys = [t.heading.toLowerCase(), ...(t.role === "rationale" ? ["justification"] : [])];
    const key = keys.find((k) => !PROPOSAL_KEYS.includes(k) && Object.hasOwn(p, k) && p[k]);
    if (key === undefined) continue;
    const text = p[key];
    if (typeof text !== "string" || text.length > MAX_SECTION || text.includes("\u0000"))
      fail(`${key} must be text of at most ${MAX_SECTION} characters`);
    else if (HIDDEN.test(text)) fail(`${key} contains a text-direction control, a tag character or half of a surrogate pair`);
    else if (tooDeep(text)) fail(`${key} nests quotes or lists more than 32 deep`);
    else if (text.trim() !== "") out.push({ heading: t.heading, text: text.trim() });
  }
  return out;
}

/**
 * `adopted` is the set's documents now; `existing` the ids the set already holds, which are skipped (a seed is run again without harm).
 * Each edit's `find` must occur exactly once in its document: in the adopted text, or in the parent's text for an amendment.
 */
export async function planSeed(
  raw: unknown,
  config: SeedConfig,
  adopted: Map<string, string>,
  existing: ReadonlySet<string>,
): Promise<SeedPlan> {
  const errors: string[] = [];
  const plan: Planned[] = [];
  const skipped: string[] = [];
  if (!isObj(raw) || !Array.isArray(raw["proposals"]) || raw["proposals"].length < 1 || raw["proposals"].length > MAX_PROPOSALS)
    return { plan, skipped, errors: [`the seed needs a \`proposals:\` list of 1 to ${MAX_PROPOSALS} entries`] };
  for (const k of Object.keys(raw)) if (!FILE_KEYS.includes(k)) errors.push(`unknown key ${JSON.stringify(k)} in the seed file`);

  const docIds = config.documents.map((d) => d.id);
  const bodyKeys = config.template.flatMap((t) => [t.heading.toLowerCase(), ...(t.role === "rationale" ? ["justification"] : [])]);
  const entries = raw["proposals"] as unknown[];
  const ids = entries.map((p) => (isObj(p) ? p["id"] : undefined));
  const seen = new Set<string>();
  const texts = new Map<string, Map<string, string>>(); // proposal id → each document's text once its edits (and its ancestors') are applied
  const depth = new Map<string, number>();

  for (const [i, p] of entries.entries()) {
    const id = ids[i];
    const where = typeof id === "string" ? `#${id}` : `proposals[${i}]`;
    const fail = (m: string) => void errors.push(`${where}: ${m}`);
    if (!isObj(p)) {
      fail("must be a mapping");
      continue;
    }
    if (typeof id !== "string" || !PROPOSAL_ID.test(id)) {
      fail("id must be a quoted string of letters, digits, dots and hyphens");
      continue;
    }
    if (seen.has(id)) {
      fail("id is used twice");
      continue;
    }
    seen.add(id);
    for (const k of Object.keys(p)) if (!PROPOSAL_KEYS.includes(k) && !bodyKeys.includes(k)) fail(`unknown key ${JSON.stringify(k)}`);
    if (existing.has(id)) {
      skipped.push(id);
      continue;
    }
    if (oneLine(p["title"], 120) === undefined) fail("title must be a line of text of at most 120 characters");

    const parent = p["parent"] === undefined ? null : p["parent"];
    if (parent !== null && (typeof parent !== "string" || !texts.has(parent))) {
      fail(
        `parent must be the id of a proposal earlier in this seed${typeof parent === "string" && existing.has(parent) ? " (it already exists, so it was skipped)" : ""}`,
      );
      continue;
    }
    const level = parent === null ? 0 : (depth.get(parent as string) ?? 0) + 1;
    if (level >= MAX_CHAIN) fail(`more than ${MAX_CHAIN} ancestors`);
    depth.set(id, level);

    // The text each document starts from: the parent's (its own, if the parent changed it), or the adopted text.
    const base = new Map(parent === null ? adopted : texts.get(parent as string));
    const work = new Map(base);
    const touched = new Set<string>();
    if (!Array.isArray(p["edits"]) || p["edits"].length < 1) fail("edits must be a non-empty list");
    else {
      for (const [j, e] of p["edits"].entries()) {
        if (
          !isObj(e) ||
          Object.keys(e).some((k) => !["doc", "find", "replace"].includes(k)) ||
          typeof e["find"] !== "string" ||
          e["find"] === "" ||
          typeof e["replace"] !== "string"
        ) {
          fail(`edits[${j}] must be { doc?, find, replace }`);
          continue;
        }
        const doc = e["doc"] || (docIds.length === 1 ? docIds[0] : undefined); // `||`, not `??`: an empty `doc:` means the default
        const current = typeof doc === "string" ? work.get(doc) : undefined;
        if (typeof doc !== "string" || current === undefined) {
          fail(`edits[${j}] needs \`doc:\` to be one of ${docIds.join(", ")}`);
          continue;
        }
        const n = current.split(e["find"]).length - 1;
        if (n !== 1) fail(`edits[${j}]: find occurs ${n} times, not once: ${JSON.stringify(e["find"].slice(0, 80))}`);
        else {
          work.set(
            doc,
            current.replace(e["find"], () => e["replace"] as string),
          );
          touched.add(doc);
        }
      }
    }

    const changes: Draft["changes"] = [];
    let size = 0;
    for (const doc of docIds) {
      const text = ended(work.get(doc) ?? "");
      work.set(doc, text);
      if (!touched.has(doc) || text === base.get(doc)) continue;
      const problems = [
        ...(LINE_BREAKS.test(text) || text.includes("\u0000") ? ["contains a line break other than a newline, or NUL"] : []),
        ...(HIDDEN.test(text) ? ["contains a text-direction control, a tag character or half of a surrogate pair"] : []),
        ...(tooDeep(text) ? ["nests quotes or lists more than 32 deep"] : []),
        ...inputProblems(splitlines(text)),
      ];
      for (const m of problems) fail(`${doc}: ${m}`);
      size += byteLength(text);
      changes.push({ docId: doc, baseSha: await sha256Hex(base.get(doc) ?? ""), text });
    }
    if (size > MAX_TEXT) fail(`the changed documents exceed ${MAX_TEXT} bytes`);
    if (!changes.length && Array.isArray(p["edits"]) && !errors.some((m) => m.startsWith(`${where}:`))) fail("its edits change nothing");
    texts.set(id, work);

    const blanks = p["blanks"] === undefined ? {} : parseBlanks(p["blanks"]);
    if (!blanks) fail("blanks must be { name: { label, candidates } }");
    const alternatives = p["alternatives"] === undefined ? [] : parseAlternatives(p["alternatives"]);
    if (!alternatives) fail("alternatives must be a list of at most 20 proposal ids");
    const proposer = p["proposer"] ?? "Seed import";
    if (!isSafeName(proposer)) fail("proposer must be a plain name");
    for (const k of ["report_number", "origin"] as const)
      if (p[k] !== undefined && oneLine(typeof p[k] === "number" ? String(p[k]) : p[k], 1000) === undefined)
        fail(`${k} must be a line of text`);
    const minority = p["minority_report"];
    // A declaration only (SPEC §5, §17): every signature is made in the app by the signer, so a seed names none.
    if (
      minority !== undefined &&
      !(
        isObj(minority) &&
        Object.keys(minority).length === 1 &&
        typeof minority["for"] === "string" &&
        PROPOSAL_ID.test(minority["for"]) &&
        minority["for"] !== id
      )
    )
      fail("minority_report must be { for: <another proposal's id> }");

    plan.push({
      id,
      parent: parent as string | null,
      status: deriveState([], config.statuses, parent === null ? "proposal" : "amendment").status,
      proposer: proposer as string,
      draft: {
        title: p["title"] as string,
        sections: bodyOf(p, config.template, fail),
        blanks: blanks ?? {},
        alternatives: alternatives ?? [],
        changes,
      },
      origin: p["origin"] === undefined ? null : String(p["origin"]),
      report: p["report_number"] === undefined ? null : String(p["report_number"]),
      minority: minority === undefined ? null : (minority as { for: string }).for,
    });
  }

  // Alternatives are mutual, as the seed format requires: a one-sided pair would read differently on each proposal.
  const alternativesOf = new Map(plan.map((p) => [p.id, p.draft.alternatives]));
  for (const p of plan) {
    for (const alt of p.draft.alternatives) {
      if (alt === p.id || !alternativesOf.get(alt)?.includes(p.id))
        errors.push(`#${p.id}: alternative ${alt} does not name #${p.id} back (or is not in this seed)`);
    }
  }
  const parentOf = new Map(plan.map((p) => [p.id, p.parent]));
  const above = (id: string): string[] => {
    const parent = parentOf.get(id);
    return parent ? [parent, ...above(parent)] : [];
  };
  for (const p of plan)
    for (const alt of p.draft.alternatives)
      if (above(p.id).includes(alt)) errors.push(`#${p.id}: alternative ${alt} is a proposal it amends`);
  // A declaration answers a top-level proposal of this seed (SPEC §5): the set's existing ids say nothing about their parents.
  // A minority report never answers, and is never answered by, another minority report.
  const topLevel = new Set(plan.filter((p) => p.parent === null).map((p) => p.id));
  const reports = new Set(plan.filter((p) => p.minority !== null).map((p) => p.id));
  for (const p of plan) {
    if (p.minority === null) continue;
    if (p.parent !== null) errors.push(`#${p.id}: minority_report cannot be an amendment`);
    if (!topLevel.has(p.minority))
      errors.push(`#${p.id}: minority_report names #${p.minority}, which is not a top-level proposal of this set`);
    else if (reports.has(p.minority)) errors.push(`#${p.id}: minority_report names #${p.minority}, which is itself a minority report`);
  }
  return { plan, skipped, errors };
}
