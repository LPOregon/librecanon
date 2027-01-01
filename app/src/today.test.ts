// One "today" (SPEC §5 Dates, #219): a page reads its day from core/format.ts, where the instance's zone applies. A day read from the
// browser's own calendar would let two chairs in different zones write different dates for the same moment.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

const APP = join(import.meta.dirname, "..");
const DAY_FROM_CALENDAR =
  /toLocaleDateString\(|Intl\.DateTimeFormat|\.getDate\(\)|\.getMonth\(\)|\.getFullYear\(\)|toISOString\(\)\.slice\(0, 10\)/;
// format.ts is the one reader of a clock into a day. zip.ts writes file times. setConfig.ts only asks whether a date is a real one.
const ALLOWED = new Set(["core/format.ts", "core/zip.ts", "core/setConfig.ts"]);

test("no page reads its day from the browser's calendar outside core/format.ts", () => {
  const files = ["src", "core"]
    .flatMap((dir) => readdirSync(join(APP, dir), { recursive: true, encoding: "utf8" }).map((f) => `${dir}/${f}`))
    .filter((f) => /\.(svelte|[cm]?[jt]s)$/.test(f) && !f.endsWith(".test.ts") && !ALLOWED.has(f));
  expect(files.length).toBeGreaterThan(50);
  expect(files.filter((f) => DAY_FROM_CALENDAR.test(readFileSync(join(APP, f), "utf8")))).toEqual([]);
});
