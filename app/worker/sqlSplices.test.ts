// CodeQL models neither the Worker's request nor D1, so it cannot report SQL injection here. This is the tripwire in its place:
// every expression spliced into SQL text, and every statement prepared from something other than a literal, is counted below.
// A new one fails until someone has confirmed it cannot carry request data (values go through `.bind()`), and counts it.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

const APP = join(import.meta.dirname, "..");
const SQL =
  /\b(SELECT|INSERT|UPDATE|DELETE|CREATE|DROP|ALTER|PRAGMA|WHERE|FROM|JOIN|AND|OR|NOT|EXISTS|IN|IS|SET|VALUES|ORDER BY|LIMIT)\b|json_|\?\d/;
const OPERAND = String.raw`[A-Za-z_$][\w$.]*`;
const RUN = new RegExp(String.raw`[\w$)\]]\s*\.(prepare|exec)\(\s*`, "g");

type Literal = { start: number; end: number; text: string; splices: string[] };
const squash = (s: string) => s.replace(/\s+/g, " ").trim();

/** The string and template literals of `src`, and `src` with their text, comments and regex literals blanked (same length), so that
 *  brackets and operators left in it are code.
 *  shortcut: a tokenizer, not a parser: a `/` is taken for a regex literal by what precedes it; upgrade to a real parser if one
 *  becomes a dependency. */
function scan(src: string): { code: string; plain: string; literals: Literal[] } {
  const out = [...src];
  const kept = [...src]; // only comments blanked: what an operand reads as
  const literals: Literal[] = [];
  const blank = (from: number, to: number) => {
    for (let k = from; k < to; k++) if (out[k] !== "\n") out[k] = " ";
  };
  const before = (i: number) => out.slice(Math.max(0, i - 40), i).join("");
  const read = (i: number, inSplice: boolean): number => {
    let depth = 0;
    while (i < src.length) {
      const c = src[i]!;
      if (c === "/" && (src[i + 1] === "/" || src[i + 1] === "*")) {
        const close = src[i + 1] === "/" ? src.indexOf("\n", i) : src.indexOf("*/", i) + 2;
        const end = close < (src[i + 1] === "/" ? 0 : 2) ? src.length : close;
        blank(i, end);
        for (let k = i; k < end; k++) kept[k] = " ";
        i = end;
      } else if (c === "/" && /(^|[(,=:[!&|?{};+\-*%<>~^]|\b(return|typeof|case|of|in))\s*$/.test(before(i))) {
        let j = i + 1;
        for (let set = false; j < src.length && src[j] !== "\n" && (set || src[j] !== "/"); j++) {
          if (src[j] === "\\") j++;
          else if (src[j] === "[") set = true;
          else if (src[j] === "]") set = false;
        }
        blank(i, j + 1);
        i = j + 1;
      } else if (c === '"' || c === "'") {
        const start = i;
        for (i++; i < src.length && src[i] !== c && src[i] !== "\n"; i++) if (src[i] === "\\") i++;
        i++;
        blank(start + 1, i - 1);
        literals.push({ start, end: i, text: src.slice(start + 1, i - 1), splices: [] });
      } else if (c === "`") i = template(i);
      else if (c === "{") (depth++, i++);
      else if (c === "}") {
        if (inSplice && depth === 0) return i + 1;
        (depth--, i++);
      } else i++;
    }
    return i;
  };
  const template = (start: number): number => {
    const entry: Literal = { start, end: 0, text: "", splices: [] };
    literals.push(entry);
    let i = start + 1;
    while (i < src.length && src[i] !== "`") {
      if (src[i] === "\\") ((entry.text += src.slice(i, i + 2)), blank(i, i + 2), (i += 2));
      else if (src[i] === "$" && src[i + 1] === "{") {
        blank(i, i + 1); // the `{` stays: the splice is code inside brackets
        const end = read(i + 2, true);
        entry.splices.push(squash(src.slice(i + 2, end - 1)));
        entry.text += "${}";
        i = end;
      } else ((entry.text += src[i]), blank(i, i + 1), i++);
    }
    return (entry.end = i + 1);
  };
  read(0, false);
  return { code: out.join(""), plain: kept.join(""), literals };
}

/** What is spliced into SQL in `src`, with how often: `x` inside a template, `+ x` joined to SQL text, `+= x` appended to a name that
 *  holds SQL, and `prepare(x)` / `exec(x)` run from a name. Text is SQL when the literals of its whole `+` chain hold a SQL word, when
 *  the chain is the argument of `prepare` or `exec`, or when it is appended to a name already assigned SQL. */
function splices(src: string): Record<string, number> {
  const { code, plain, literals } = scan(src);
  const found: string[] = [];
  const stop = (k: number) => ";,=:".includes(code[k]!) || (code[k] === "?" && code[k + 1] !== ".");
  const startsAt = new Map(literals.map((x) => [x.start, x]));
  const endsAt = new Map(literals.map((x) => [x.end, x]));
  const chains = new Map<number, { l: number; r: number; target?: string; append: boolean }>();
  for (const lit of literals) {
    let j = lit.start - 1;
    for (let depth = 0; j >= 0; j--) {
      const other = endsAt.get(j + 1);
      if (other) j = other.start;
      else if (depth === 0 && code[j] === "}")
        break; // the end of a block, not an operand
      else if (")]}".includes(code[j]!)) depth++;
      else if ("([{".includes(code[j]!)) {
        if (depth === 0) break;
        depth--;
      } else if (depth === 0 && stop(j)) break;
    }
    let r = lit.end;
    for (let depth = 0; r < code.length; r++) {
      const other = startsAt.get(r);
      if (other) r = other.end - 1;
      else if (depth === 0 && code[r] === "{")
        break; // a body after a type, not an operand
      else if ("([{".includes(code[r]!)) depth++;
      else if (")]}".includes(code[r]!)) {
        if (depth === 0) break;
        depth--;
      } else if (depth === 0 && stop(r)) break;
    }
    const assigned = code[j] === "=" && !"=>".includes(code[j + 1]!) && !"=!<>".includes(code[j - 1] ?? " ");
    const target = assigned ? new RegExp(`(${OPERAND})\\s*\\+?$`).exec(code.slice(Math.max(0, j - 120), j))?.[1] : undefined;
    const l = code[j + 1] === ">" ? j + 2 : j + 1;
    chains.set(l, { l, r, target, append: assigned && code[j - 1] === "+" });
  }
  const within = (c: { l: number; r: number }) => literals.filter((x) => x.start >= c.l && x.end <= c.r);
  const isSql = (c: { l: number; r: number }) =>
    SQL.test(
      within(c)
        .map((x) => x.text)
        .join(" "),
    ) || /\.(prepare|exec)\(\s*$/.test(code.slice(Math.max(0, c.l - 40), c.l));
  const names = new Set([...chains.values()].filter((c) => c.target && isSql(c)).map((c) => c.target!));
  const marked = new Set<Literal>();
  for (const c of chains.values()) {
    if (!isSql(c) && !(c.append && names.has(c.target!))) continue;
    for (const x of within(c)) marked.add(x);
    const operands: Array<[number, number]> = [];
    let from = c.l;
    for (let k = c.l, depth = 0; k <= c.r; k++) {
      const other = k < c.r ? startsAt.get(k) : undefined;
      if (other) k = other.end - 1;
      else if (k < c.r && "([{".includes(code[k]!)) depth++;
      else if (k < c.r && ")]}".includes(code[k]!)) depth--;
      else if (k === c.r || (depth === 0 && code[k] === "+")) (operands.push([from, k]), (from = k + 1));
    }
    if (operands.length < 2 && !c.append) continue;
    for (const [a, b] of operands) {
      const text = squash(plain.slice(a, b)).replace(/^(return|await)\s+/, "");
      const lead = a + (/^\s*(return\s+|await\s+)?/.exec(code.slice(a, b))?.[0].length ?? 0);
      const bare = startsAt.get(lead); // a literal standing alone is SQL text, not a splice
      if (text && !(bare && code.slice(bare.end, b).trim() === "")) found.push(`+ ${text}`);
    }
  }
  for (const x of marked) found.push(...x.splices);
  for (const m of code.matchAll(new RegExp(`(${OPERAND})\\s*\\+=\\s*(${OPERAND})`, "g"))) if (names.has(m[1]!)) found.push(`+= ${m[2]}`);
  for (const m of code.matchAll(RUN)) {
    const name = new RegExp(`^${OPERAND}`).exec(code.slice(m.index + m[0].length))?.[0];
    if (name) found.push(`${m[1]}(${name})`);
  }
  const counts: Record<string, number> = {};
  for (const f of found.sort()) counts[f] = (counts[f] ?? 0) + 1;
  return counts;
}

const sources = ["worker", "updater", "setup"].flatMap((dir) =>
  readdirSync(join(APP, dir), { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
    .map((f) => `${dir}/${f.replaceAll("\\", "/")}`),
);

test("the tokenizer sees splices, joins, appends and non-literal statements, and skips strings, comments and regex literals", () => {
  const src = [
    "const a = db.prepare(`SELECT ${COLS} FROM t WHERE id IN (${ids.map(() => `?`).join(',')})`);",
    'const b = "SELECT ${not} FROM a string"; // `SELECT ${nor} FROM a comment`',
    "const c = `no keyword ${here}`; const re = /[`'\"]/.test(c);",
    "db.prepare(QUERY); db.prepare('SELECT 1'); db.exec(schema); /x/.exec(c);",
    'db.prepare("DELETE FROM " + table(name) + " WHERE " + where);',
    'db.prepare("CREATE TABLE t (" + cols.join(", ") + ", UNIQUE (" + pk.join(", ") + ")) STRICT");',
    'const d = "x = ? " + (after === null ? "" : "AND id > ? ") + "ORDER BY id" + rows[0] + f(g(x));',
    'let q = "SELECT 1"; q += " = " + tail; q += more; other += less;',
    "db.prepare(`${whole}`);",
  ].join("\n");
  expect(splices(src)).toEqual({
    '+ (after === null ? "" : "AND id > ? ")': 1,
    '+ cols.join(", ")': 1,
    "+ f(g(x))": 1,
    '+ pk.join(", ")': 1,
    "+ rows[0]": 1,
    "+ table(name)": 1,
    "+ tail": 1,
    "+ where": 1,
    "+= more": 1,
    COLS: 1,
    "exec(schema)": 1,
    "ids.map(() => `?`).join(',')": 1,
    "prepare(QUERY)": 1,
    whole: 1,
  });
});

test("nothing is spliced into SQL beyond the reviewed list", () => {
  const found = Object.fromEntries(
    sources
      .sort()
      .map((f) => [f, splices(readFileSync(join(APP, f), "utf8"))] as const)
      .filter(([, list]) => Object.keys(list).length),
  );
  expect(found).toEqual(REVIEWED);
});

// Reviewed 2026-12-12. Each entry is an expression in that file and how often it is spliced.
// All are module constants, fragments written in the file, names from `TABLES` or schema.sql, numbers, or lists of `?` placeholders
// (`exec(url.pathname)` is a regular expression's `exec`, and `testdb.ts`, `testkit.ts` and `setup/fake.ts` serve tests; `sample.gen.ts` runs
// the lines of fixtures/lived-in.sql when the hosted sample is built).
// `setup/database.ts` also splices the installer's time zone into a new database: `timeZone()` lets through only letters, digits and _ + - /.
const REVIEWED: Record<string, Record<string, number>> = {
  "setup/database.ts": {
    "JSON.stringify({ timeZone: set })": 1,
    base: 2,
    "exec(schema)": 1,
    id: 1,
    list: 2,
    marks: 1,
    names: 2,
    "nowIso()": 3,
    'pkg.schema.trimEnd().replace(/;?$/, ";")': 1,
    t: 10,
    "tables.map((t) => `'${t}'`).join(\", \")": 1,
    zoned: 1,
  },
  "setup/fake.ts": {
    "exec(sql)": 1,
    "prepare(sql)": 1,
  },
  "updater/run.ts": {
    "prepare(sql)": 1,
  },
  "worker/admin.ts": {
    "prepare(Object.keys)": 1,
    table: 1,
  },
  "worker/agree.ts": {
    CONSIDERING_BELOW: 1,
    NOT_DECLARED: 1,
    "adoptedChild(folding)": 1,
    "i + 3": 1,
    'ids.map((_, i) => `?${i + 3}`).join(", ")': 1,
    "prepare(CONSIDERING_BELOW)": 1,
    "prepare(adoptedChild)": 1,
  },
  "worker/assign.ts": {
    NOT_DECLARED: 1,
    PROPOSER_VOTES: 2,
  },
  // The log's column list, its page size and its two fixed `before` clauses.
  "worker/auditLog.ts": { COLUMNS: 1, "PAGE_ROWS + 1": 1, older: 1 },
  "worker/backup.ts": {
    "+ (key.length + 8)": 1,
    "+ column": 1,
    "+ key": 3,
    ORGANIZATION: 1,
    "TABLES[k]!.sql": 1,
  },
  "worker/backupKit.ts": {
    table: 1,
  },
  "worker/backupPages.ts": {
    "+ (BACKUP_PAGE_ITEMS + 1)": 1,
    '+ (after === null ? "" : "WHERE rowid > CAST(? AS INTEGER) ")': 1,
    "+ ADMIN": 5,
    "+ EXPORT_JOB": 8,
    '+ Object.keys(SETTINGS).join(", ")': 2,
    '+ Object.keys(cols).join(", ")': 1,
    "+ TABLES[table]!.sql": 1,
    "+ pageSizeExpression(cols)": 1,
    "+ range": 1,
    "+ sql": 2,
  },
  "worker/backupStage.ts": {
    '+ (only[table] ?? "")': 1,
    '+ (ordering[table] ? " ORDER BY " + ordering[table] : "")': 1,
    '+ (table === "reportRationales" ? " WHERE accepted_at IS NOT NULL" : "")': 1,
    '+ (unique ? "UNIQUE " : "")': 1,
    "+ BLOCKS": 2,
    "+ STAGE": 18,
    "+ cols": 1,
    "+ columns": 2,
    '+ columns.join(", ")': 1,
    '+ keys.join(", ")': 1,
    '+ keys.map(() => "?").join(", ")': 1,
    "+ name": 1,
    "+ ordering[table]": 1,
    '+ pk.join(", ")': 1,
    "+ sql": 1,
    '+ stageTable("memberRoles")': 1,
    '+ stageTable("members")': 1,
    '+ stageTable("sets")': 1,
    "+ stageTable(table)": 8,
    "+ who": 3,
  },
  "worker/backupValidation.ts": {
    '+ (after === null ? "" : "WHERE rowid > CAST(? AS INTEGER) ")': 1,
    "+ (count + 1)": 1,
    "+ (index - 1)": 1,
    '+ (previous.after === null ? "" : "AND id > ? ")': 1,
    "+ REVISION_INDEX": 5,
    "+ alias": 1,
    "+ anchor": 1,
    "+ pageSizeExpression(cols)": 1,
    '+ parents("(SELECT parent_id FROM " + table("proposals") + " WHERE set_id = ? AND id = ?)")': 1,
    '+ parents("?")': 1,
    "+ payload": 1,
    "+ prefix": 2,
    "+ projection": 1,
    "+ range": 1,
    "+ relationships": 1,
    '+ table("baseTexts")': 1,
    '+ table("comments")': 1,
    '+ table("passageIdeas")': 1,
    '+ table("proposalRevisions")': 1,
    '+ table("proposals")': 8,
    '+ table("statusEvents")': 1,
    "+ table(name)": 7,
    '+ terms.join(" ")': 1,
    "+ where": 1,
    "prepare(parents)": 2,
  },
  "worker/chairTitle.ts": { NOT_DECLARED: 1 },
  "worker/fold.ts": {
    NOT_DECLARED: 1,
    REVISION: 2,
  },
  "worker/goesWith.ts": {
    ROWS: 1,
    "prepare(ROWS)": 1,
  },
  "worker/groupResult.ts": {
    CONSIDERING_BELOW: 1,
    DECLARED: 1,
    "prepare(CONSIDERING_BELOW)": 1,
  },
  "worker/lifecycle.ts": {
    ABOVE: 1,
    BELOW: 4,
    CLOSED_ABOVE: 1,
    CONSIDERING_BELOW: 1,
    HOLD_STANDS: 1,
    NOT_DECLARED: 1,
    REPLACES: 1,
    "prepare(CLOSED_ABOVE)": 1,
    "prepare(CONSIDERING_BELOW)": 1,
    "prepare(HOLD_STANDS)": 1,
    "prepare(REPLACES)": 1,
    "tied[0]": 1,
  },
  "worker/members.ts": {
    column: 5,
    grant: 1,
    pending: 2,
    person: 2,
    scope: 2,
    table: 3,
    uncleared: 2,
    'whole ? "" : " AND set_id = ?"': 2,
  },
  "worker/outcome.ts": { LATEST: 2 },
  "worker/passageIdeas.ts": {
    "prepare(CONSIDERING_BELOW)": 1,
    MAX_OPEN_IDEAS: 1,
    PROPOSER_VOTES: 3,
    SUGGESTIONS: 1,
    TARGET_ROWS: 2,
    WRITER_NAME: 2,
    access: 8,
    asked: 3,
    filter: 2,
    key: 2,
    permitted: 3,
    "prepare(context)": 1,
    scope: 7,
  },
  "worker/propose.ts": {
    CONSIDERING_BELOW: 1,
    "prepare(CONSIDERING_BELOW)": 1,
    NOT_DECLARED: 2,
    'ids.map(() => "?").join(",")': 1,
    'withText ? ", text" : ""': 1,
    tied: 1,
  },
  "worker/rankings.ts": { access: 2 },
  "worker/rationale.ts": {
    'BESIDE.map(() => "?").join(", ")': 1,
    COLUMNS: 2,
    access: 5,
    scope: 3,
  },
  "worker/rebase.ts": {
    'MAY.propose.map(() => "?").join(", ")': 1,
    NOT_DECLARED: 1,
  },
  "worker/review.ts": {
    'MAY.propose.map(() => "?").join(", ")': 1,
    'auto ? " AND mode = \'auto\'" : ""': 1,
    'auto ? " AND p.lock_state = \'draft\'" : ""': 1,
    'ids.map(() => "?").join(", ")': 1,
    "prepare(PROPOSAL_ROW)": 1,
    'shas.map(() => "?").join(", ")': 1,
  },
  "worker/reviewSettings.ts": {
    column: 1,
    "prepare(SELECT)": 2,
    'sets.join(", ")': 1,
  },
  "worker/sample.gen.ts": {
    "prepare(line)": 1,
  },
  "worker/settings.ts": {
    COLUMNS: 2,
    REVIEWING: 1,
    "prepare(REVIEWING)": 1,
    column: 2,
    'sets.join(", ")': 1,
  },
  "worker/snapshot.ts": {
    RESTATED_AT: 1,
    REVISED_AT: 1,
    REWORDED_AT: 1,
    SERVED: 2,
    WORDING_FROM: 1,
    WORDING_REV: 3,
    "prepare(q)": 1,
  },
  "worker/status.ts": {
    CONSIDERING_BELOW: 1,
    declared: 1,
    "prepare(CONSIDERING_BELOW)": 1,
    "prepare(declared)": 1,
  },
  "worker/stored.ts": {
    '", ?".repeat(chunk.length)': 1,
    '", ?, json(?)".repeat(chunk.length)': 1,
    CLAIMED: 3,
    NOW_AT: 2,
    REVISED_AT: 1,
    SERVED: 2,
    WORDING_REV: 1,
    empty: 1,
    expression: 1,
    'ids.map(() => "?").join(", ")': 2,
    'lacking.map(() => "?").join(", ")': 1,
    "prepare(CURRENT)": 2,
    'read === undefined ? "" : " AND revision = ?"': 1,
    'when ? ` AND ${when[0]}` : ""': 1,
    "when[0]": 1,
  },
  "worker/storedBody.ts": {
    same: 1,
  },
  // fixture()'s row-by-row copy under workerd: names and CREATE text come from the test database's own sqlite_master; rows are bound.
  "worker/testdb.ts": {
    c: 1,
    'columns.map(() => "?").join(", ")': 1,
    'columns.map((c) => `"${c}"`).join(", ")': 1,
    "exec(readFileSync)": 1,
    name: 2,
    "prepare(o.sql)": 1,
    "prepare(s)": 1,
    "prepare(insert)": 1,
    "prepare(select)": 1,
    "prepare(sql)": 1,
    "r.name": 1,
    "t.name": 2,
  },
  "worker/testkit.ts": {
    "prepare(sql)": 3,
  },
  "worker/wordingSuggestions.ts": {
    CONSIDERING_BELOW: 1,
    "prepare(CONSIDERING_BELOW)": 1,
    NOT_DECLARED: 2,
    PROPOSER_VOTES: 1,
  },
  "worker/write.ts": {
    "exec(url.pathname)": 1,
    same: 2,
  },
  "worker/writeKit.ts": {
    condition: 1,
    "prepare(sql)": 1,
    'roles.map(() => "?").join(", ")': 2,
    sql: 1,
  },
};
