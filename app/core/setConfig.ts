// Validation of a set's config (`texts/<set>/config.yml`, stored as `sets.config_json`; SPEC.md §7, §15). v2 only.
// Pure: the Worker's import-set endpoint and the Admin screen share it. It reports every problem it finds, so one refusal
// names them all, and returns the config reduced to the keys the engine reads. A top-level key it does not know is
// dropped and reported (a typo should be noticed, not block an import).
import { CONFIG_FORMAT_V, type SetConfig } from "./snapshot";

/** A proposal id as `report_order`, `agenda_order` and a member ranking carry it. */
export const isReportId = (id: unknown): id is string => typeof id === "string" && /^[A-Za-z0-9][A-Za-z0-9.-]{0,39}$/.test(id);

/** A real calendar day written YYYY-MM-DD. */
export const isDate = (v: unknown): v is string =>
  typeof v === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) &&
  new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

const ID = /^[a-z0-9][a-z0-9-]*$/;
const KINDS = ["proposal", "amendment"] as const;
/** The roles that may record a status. `alternate` and `nonvoting` may only comment (SPEC §10), so a status reserved to them could never be recorded. */
const RECORDERS = ["member", "chair"] as const;
const FLAGS = ["default", "decided", "in_package", "carry_forward", "enables_fold"] as const;
const TOP = [
  "v",
  "id",
  "name",
  "short",
  "cycle",
  "convention",
  "source",
  "report_order",
  "agenda_order",
  "minority_report",
  "statuses",
  "template",
  "committee_rules",
  "documents",
] as const;
const MAX_STATUSES = 40;
const MAX_DOCUMENTS = 20;
const MAX_TEMPLATE = 10;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** Text-direction overrides and isolates (they can make wording read differently from what it says) and tag characters (invisible): refused in wording, never stored (SPEC §20). The England, Scotland and Wales flag emoji are made of tags: the price of refusing them. Half of a surrogate pair is refused too: UTF-8 cannot hold it, so it would be stored as another character than the one hashed (with the `u` flag a whole pair does not match). */
export const HIDDEN = /[\u202A-\u202E\u2066-\u2069\uD800-\uDFFF\u{E0000}-\u{E007F}]/u;
/** A non-empty single-line string of at most `max` characters. */
const line = (v: unknown, max = 200): v is string =>
  typeof v === "string" && v.trim() !== "" && v.length <= max && !/[\r\n\u0000]/.test(v) && !HIDDEN.test(v);

type ConfigResult = { config: SetConfig; errors: []; ignored: string[] } | { config?: undefined; errors: string[]; ignored: string[] };

export function validateSetConfig(raw: unknown): ConfigResult {
  const errors: string[] = [];
  if (!isObj(raw)) return { errors: ["config is not a mapping"], ignored: [] };
  const ignored = Object.keys(raw).filter((k) => !(TOP as readonly string[]).includes(k));
  if ("engine" in raw)
    return { errors: ["config must not carry an `engine:` block: the engine is not an organization's setting"], ignored };
  const bad = (m: string) => void errors.push(m);
  /** Rejects keys outside `known` in a nested mapping. */
  const only = (where: string, o: Record<string, unknown>, known: readonly string[]) => {
    for (const k of Object.keys(o)) if (!known.includes(k)) bad(`${where}: unknown key ${JSON.stringify(k)}`);
  };

  if (raw["v"] !== CONFIG_FORMAT_V) bad(`v must be ${CONFIG_FORMAT_V}`);
  if (typeof raw["id"] !== "string" || !ID.test(raw["id"]) || raw["id"].length > 40)
    bad("id must be lower-case letters, digits and hyphens, not starting with a hyphen");
  else if (raw["id"] === "admin" || raw["id"] === "constructor") bad(`id ${raw["id"]} is a reserved word`);
  for (const k of ["name", "short", "cycle"] as const)
    if (!line(raw[k])) bad(`${k} must be a non-empty line of text (quote a cycle such as "2027")`);
  if (raw["source"] !== undefined && !line(raw["source"], 500)) bad("source must be a line of text");

  const rule = (where: string, r: unknown) => {
    if (!isObj(r)) return bad(`${where} must be a mapping`);
    only(where, r, ["articles", "label", "detail", "basis"]);
    if (!line(r["label"])) bad(`${where}.label must be a line of text`);
    for (const k of ["detail", "basis"]) if (r[k] !== undefined && !line(r[k], 1000)) bad(`${where}.${k} must be a line of text`);
    if (
      r["articles"] !== undefined &&
      !(Array.isArray(r["articles"]) && r["articles"].length <= 40 && r["articles"].every((a) => line(a, 20)))
    )
      bad(`${where}.articles must be a list of short strings`);
  };

  const statuses = Array.isArray(raw["statuses"]) ? raw["statuses"] : (bad("statuses must be a list"), []);
  if (statuses.length < 1 || statuses.length > MAX_STATUSES) bad(`statuses must hold 1 to ${MAX_STATUSES} entries`);
  const seen = new Set<string>();
  for (const [i, s] of statuses.entries()) {
    if (!isObj(s)) {
      bad(`statuses[${i}] must be a mapping`);
      continue;
    }
    const where = `status ${JSON.stringify(s["id"])}`;
    only(where, s, ["id", "label", "applies_to", "roles", ...FLAGS]);
    if (typeof s["id"] !== "string" || !ID.test(s["id"]) || s["id"].length > 40)
      bad(`statuses[${i}].id must be lower-case letters, digits and hyphens`);
    else if (seen.has(s["id"])) bad(`duplicate status id ${JSON.stringify(s["id"])}`);
    else seen.add(s["id"]);
    if (!line(s["label"], 60)) bad(`${where}: label must be a short line of text`);
    if (
      !Array.isArray(s["applies_to"]) ||
      s["applies_to"].length < 1 ||
      !s["applies_to"].every((k) => (KINDS as readonly unknown[]).includes(k))
    )
      bad(`${where}: applies_to must list proposal and/or amendment`);
    // Explicit booleans: the string "false" is true to most readers and must never be taken for either.
    for (const f of FLAGS) if (s[f] !== undefined && typeof s[f] !== "boolean") bad(`${where}: ${f} must be true or false`);
    // An item starts there, and a reopened decision goes back there with its vote open (SPEC §5): the committee has settled neither.
    if (s["default"] === true)
      for (const f of ["decided", "in_package", "enables_fold"])
        if (s[f] === true) bad(`${where}: the default status cannot be ${f}: true`);
    if (s["roles"] !== undefined) {
      if (!Array.isArray(s["roles"]) || s["roles"].length < 1) bad(`${where}: roles must be a non-empty list`);
      else
        for (const r of s["roles"])
          if (!(RECORDERS as readonly unknown[]).includes(r))
            bad(
              `${where}: role ${JSON.stringify(r)} cannot record a status (only member and chair can; alternate and nonvoting may only comment)`,
            );
    }
  }
  for (const kind of KINDS) {
    const defaults = statuses.filter(
      (s) => isObj(s) && s["default"] === true && Array.isArray(s["applies_to"]) && s["applies_to"].includes(kind),
    );
    if (defaults.length !== 1) bad(`exactly one status must be the default for ${kind} (found ${defaults.length})`);
  }

  const template =
    raw["template"] === undefined ? [] : Array.isArray(raw["template"]) ? raw["template"] : (bad("template must be a list"), []);
  if (template.length > MAX_TEMPLATE) bad(`template may hold at most ${MAX_TEMPLATE} sections`);
  const headings = new Set<string>();
  for (const [i, t] of template.entries()) {
    if (!isObj(t)) {
      bad(`template[${i}] must be a mapping`);
      continue;
    }
    only(`template[${i}]`, t, ["heading", "role", "required"]);
    if (!line(t["heading"], 80) || t["heading"].startsWith("#")) bad(`template[${i}].heading must be a line of text`);
    else if (headings.has(t["heading"])) bad(`duplicate template heading ${JSON.stringify(t["heading"])}`);
    else headings.add(t["heading"]);
    if (t["role"] !== undefined && !["rationale", "proviso", "notes"].includes(t["role"] as string))
      bad(`template[${i}].role must be rationale, proviso or notes`);
    if (t["required"] !== undefined && typeof t["required"] !== "boolean") bad(`template[${i}].required must be true or false`);
  }

  const documents = Array.isArray(raw["documents"]) ? raw["documents"] : (bad("documents must be a list"), []);
  if (documents.length < 1 || documents.length > MAX_DOCUMENTS) bad(`documents must hold 1 to ${MAX_DOCUMENTS} entries`);
  const docIds = new Set<string>();
  const files = new Set<string>();
  for (const [i, d] of documents.entries()) {
    if (!isObj(d)) {
      bad(`documents[${i}] must be a mapping`);
      continue;
    }
    const where = `document ${JSON.stringify(d["id"])}`;
    only(where, d, ["id", "file", "title", "kind", "structure", "amendment_rules", "default_rule"]);
    if (typeof d["id"] !== "string" || !ID.test(d["id"]) || d["id"].length > 40)
      bad(`documents[${i}].id must be lower-case letters, digits and hyphens`);
    else if (docIds.has(d["id"])) bad(`duplicate document id ${JSON.stringify(d["id"])}`);
    else docIds.add(d["id"]);
    // The name of an uploaded file, never a path: it only keys the upload.
    if (typeof d["file"] !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(d["file"]))
      bad(`${where}: file must be a plain file name`);
    else if (files.has(d["file"])) bad(`${where}: file ${JSON.stringify(d["file"])} is used twice`);
    else files.add(d["file"]);
    if (!line(d["title"])) bad(`${where}: title must be a line of text`);
    if (d["kind"] !== undefined && !line(d["kind"], 40)) bad(`${where}: kind must be a short line of text`);
    if (d["structure"] !== undefined) {
      const st = d["structure"];
      if (!isObj(st)) bad(`${where}: structure must be a mapping`);
      else {
        only(`${where}.structure`, st, ["level1", "level2", "numbering", "level2_marker", "item_markers"]);
        if (
          !["level1", "level2", "level2_marker"].every((k) => line(st[k], 40)) ||
          !["roman", "arabic", "decimal"].includes(st["numbering"] as string) ||
          !(Array.isArray(st["item_markers"]) && st["item_markers"].length <= 10 && st["item_markers"].every((m) => line(m, 40)))
        )
          bad(`${where}: structure needs level1, level2, numbering (roman, arabic or decimal), level2_marker and item_markers`);
      }
    }
    if (d["amendment_rules"] !== undefined) {
      if (!Array.isArray(d["amendment_rules"]) || d["amendment_rules"].length > 20) bad(`${where}: amendment_rules must be a list`);
      else d["amendment_rules"].forEach((r, j) => rule(`${where}.amendment_rules[${j}]`, r));
    }
    if (d["default_rule"] !== undefined) rule(`${where}.default_rule`, d["default_rule"]);
  }

  if (raw["convention"] !== undefined) {
    const c = raw["convention"];
    if (!isObj(c) || !line(c["name"]) || !isDate(c["date"])) bad("convention must be { name, date: YYYY-MM-DD } (quote the date)");
    else only("convention", c, ["name", "date"]);
  }
  for (const key of ["report_order", "agenda_order"] as const) {
    const ids = raw[key];
    if (ids !== undefined && !(Array.isArray(ids) && ids.length <= 500 && ids.every(isReportId)))
      bad(`${key} must be a list of proposal ids`);
    else if (key === "agenda_order" && Array.isArray(ids) && new Set(ids).size !== ids.length) bad(`${key} names a proposal twice`);
  }
  if (raw["minority_report"] !== undefined) {
    const m = raw["minority_report"];
    if (!isObj(m)) bad("minority_report must be a mapping");
    else {
      only("minority_report", m, ["allowed", "min_signers", "basis"]);
      if (m["allowed"] !== undefined && typeof m["allowed"] !== "boolean") bad("minority_report.allowed must be true or false");
      if (m["min_signers"] !== undefined && !(Number.isSafeInteger(m["min_signers"]) && (m["min_signers"] as number) >= 1))
        bad("minority_report.min_signers must be a whole number of at least 1");
      if (m["basis"] !== undefined && !line(m["basis"], 500)) bad("minority_report.basis must be a line of text");
    }
  }
  if (raw["committee_rules"] !== undefined) {
    const c = raw["committee_rules"];
    if (!isObj(c)) bad("committee_rules must be a mapping");
    else {
      only("committee_rules", c, ["recommendation", "quorum"]);
      for (const k of ["recommendation", "quorum"]) {
        if (c[k] === undefined) continue;
        rule(`committee_rules.${k}`, c[k]);
        // A committee's quorum comes from its bylaws or parent body: the rule is recorded with where it comes from (SPEC §5, §15).
        if (isObj(c[k]) && c[k]["basis"] === undefined)
          bad(`committee_rules.${k}.basis is required: cite the bylaws or the parliamentary authority the rule comes from`);
      }
    }
  }

  if (errors.length) return { errors, ignored };
  // The template is optional in the file and always there once stored, so no reader has to default it.
  return {
    config: { ...Object.fromEntries(TOP.filter((k) => raw[k] !== undefined).map((k) => [k, raw[k]])), template } as unknown as SetConfig,
    errors: [],
    ignored,
  };
}
