import type { SetSnapshot, SnapProposal } from "../snapshot";
import { FILING_KEY, PROPOSAL_ID } from "../ids";
import { inputProblems } from "../merge/blank-lines";
import { splitlines } from "../merge/merge";
import { applyChanges, filedBy, wordChanges } from "./changes";
import { buildFileText, newChanges, PROPOSAL_LIMITS, wordedAt } from "./draft";
import { spliceRange } from "./split";
import type { Filed } from "./passage";

export type MotionReceipt = { id: string; number: number };
export type Motion = {
  filingKey: string;
  wording: string;
  title: string;
  sections: { heading: string; text: string }[];
  blanks: { name: string; label: string; options: string[] }[];
  competing: string;
  /** What this one depends on (SPEC §5 `condition`). */
  condition?: string;
  pendingHash?: string;
  filed?: MotionReceipt;
};

const record = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const string = (v: unknown): v is string => typeof v === "string";
export const isMotionReceipt = (v: unknown): v is MotionReceipt =>
  record(v) && string(v.id) && PROPOSAL_ID.test(v.id) && typeof v.number === "number" && Number.isSafeInteger(v.number) && v.number > 0;

export function readMotions(value: unknown): Motion[] | null {
  const valid = (row: unknown): row is Motion =>
    record(row) &&
    string(row.filingKey) &&
    FILING_KEY.test(row.filingKey) &&
    string(row.wording) &&
    string(row.title) &&
    string(row.competing) &&
    (row.condition === undefined || string(row.condition)) &&
    Array.isArray(row.sections) &&
    row.sections.every((s: unknown) => record(s) && string(s.heading) && string(s.text)) &&
    Array.isArray(row.blanks) &&
    row.blanks.every(
      (b: unknown) => record(b) && string(b.name) && string(b.label) && Array.isArray(b.options) && b.options.every(string),
    ) &&
    (row.pendingHash === undefined || (string(row.pendingHash) && /^[a-f0-9]{64}$/.test(row.pendingHash) && row.filed === undefined)) &&
    (row.filed === undefined || isMotionReceipt(row.filed));
  if (!Array.isArray(value) || value.length === 0 || !value.every(valid)) return null;
  if (new Set(value.map((row) => row.filingKey)).size !== value.length) return null;
  const firstUnfiled = value.findIndex((row) => !row.filed);
  return value.some((row, index) => row.pendingHash && index !== firstUnfiled) ? null : value;
}

const blanksIn = (row: Motion, wording: string) =>
  row.blanks.filter((blank) => wording.includes(`[[${blank.name}]]`)).map((blank) => ({ ...blank, options: [...blank.options] }));

export function splitMotion(
  current: string,
  source: Motion,
  selected: ReadonlySet<string>,
  filed: readonly Filed[],
  newKey: string,
): [Motion, Motion] | null {
  if (source.filed || source.pendingHash) return null;
  const eligible = wordChanges(current, source.wording).filter((c) => c.spacing !== "none" && !filedBy(c, filed));
  if (!eligible.some((c) => selected.has(c.key)) || !eligible.some((c) => !selected.has(c.key))) return null;
  const first = applyChanges(current, source.wording, (c) => !filedBy(c, filed) && selected.has(c.key));
  const second = applyChanges(current, source.wording, (c) => !filedBy(c, filed) && !selected.has(c.key));
  return [
    { ...source, wording: first, sections: source.sections.map((s) => ({ ...s })), blanks: blanksIn(source, first) },
    {
      filingKey: newKey,
      title: "",
      wording: second,
      sections: source.sections.map((s) => ({ ...s, text: "" })),
      blanks: blanksIn(source, second),
      competing: "",
      condition: "",
    },
  ];
}

const tidy = (value: string) => value.replace(/\s+/g, " ").trim();
export function writtenSections(sections: Motion["sections"]): Motion["sections"] {
  return sections.flatMap(({ heading, text }) => (text.trim() ? [{ heading, text: text.trim() }] : []));
}
export function motionBlanks(blanks: Motion["blanks"], texts: string[]): Record<string, { label: string; candidates: string[] }> {
  return Object.fromEntries(
    blanks
      .filter((b) => texts.some((text) => text.includes(`[[${b.name}]]`)))
      .map((b) => [b.name, { label: tidy(b.label) || b.name, candidates: b.options.map(tidy).filter(Boolean) }]),
  );
}

export async function motionBody(
  set: SetSnapshot,
  parent: SnapProposal | undefined,
  doc: string,
  base: string,
  span: [number, number],
  motion: Motion,
): Promise<Record<string, unknown>> {
  const text = buildFileText(base, spliceRange(splitlines(base), ...span, motion.wording));
  if (text === base) throw new Error("The proposed wording is unchanged.");
  if (!text.trim() || new TextEncoder().encode(text).length > PROPOSAL_LIMITS.textBytes || inputProblems(splitlines(text)).length)
    throw new Error("This proposal would leave the document empty or outside the accepted document format and size.");
  const title = motion.title.trim();
  const sections = writtenSections(motion.sections);
  if (!title || title.length > PROPOSAL_LIMITS.title) throw new Error("Enter a title of 120 characters or fewer.");
  if (sections.length > PROPOSAL_LIMITS.sections || sections.some((s) => s.text.length > PROPOSAL_LIMITS.section))
    throw new Error("Use at most 10 explanation fields of 10,000 characters each.");
  const blanks = motionBlanks(motion.blanks, [text]);
  const condition = motion.condition?.trim();
  return {
    set: set.id,
    filingKey: motion.filingKey,
    ...(parent && { parent: parent.number, parentRev: wordedAt(parent) }),
    title,
    sections,
    ...(Object.keys(blanks).length > 0 && { blanks }),
    ...(!parent && motion.competing && { alternatives: [motion.competing] }),
    ...(!parent && condition && { condition }),
    changes: await newChanges(set, parent, [{ doc, text }], () => base),
  };
}
