// The one splitter of a SQL file into statements, shared by the release build (scripts/release.mjs) and the steps test (worker/steps.test.ts),
// so the test judges the statements the release ships (SPEC §15, #140 Decision 4). A statement ends at a `;` ending a line; blank lines and
// `--` comments, whole-line or after the code, are dropped.
// shortcut: reads a quote only within one line, so a string literal spanning lines, or a `;` ending a line inside one, splits wrongly; steps hold
// neither, and `additive` refuses what it does not recognise.
function withoutComment(line: string): string {
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === "'") quoted = !quoted;
    else if (!quoted && line[i] === "-" && line[i + 1] === "-") return line.slice(0, i);
  }
  return line;
}

export function statements(sql: string): string[] {
  const result: string[] = [];
  let cur: string[] = [];
  for (const raw of sql.split("\n")) {
    const line = withoutComment(raw).trimEnd();
    if (line.trim() === "") continue;
    cur.push(line);
    if (line.endsWith(";")) {
      result.push(cur.join("\n").slice(0, -1));
      cur = [];
    }
  }
  if (cur.length) result.push(cur.join("\n"));
  return result;
}
