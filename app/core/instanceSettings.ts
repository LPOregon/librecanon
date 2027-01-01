// The instance's free-text settings (SPEC.md §15, Instance configuration): one validator for each, shared by the settings endpoint,
// restore, and the snapshot, so a value that reaches a reader has passed the same rule whichever way it got into D1. Pure: no Svelte.
// Each returns the value with its fields in a fixed order, or undefined when any field is malformed. An unknown key is malformed.

import { knownZone } from "./format";

/** A line of plain text: trimmed, no control, invisible or bidi character (\p{C}), no line or paragraph separator, no `<` or `>`. */
const plain = (v: unknown, max: number): v is string =>
  typeof v === "string" && v === v.trim() && v.length >= 1 && v.length <= max && !/[\p{C}\u2028\u2029<>]/u.test(v);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const LOGO = /^\/(?!\/)[A-Za-z0-9._~/-]{1,200}$/; // a path on this origin: the CSP allows images from here only (SPEC §10)
const ACCENT = /^#[0-9a-fA-F]{6}$/; // reaches a stylesheet, so nothing but a colour

/** An absolute http(s) URL in its normalized form (what the browser would navigate to), printable ASCII (an IDN is given as punycode), without credentials. */
function url(v: unknown): string | undefined {
  if (typeof v !== "string" || v.length > 300 || !/^[\x21-\x7e]+$/.test(v) || v.includes("\\")) return undefined;
  try {
    const u = new URL(v);
    return (u.protocol === "https:" || u.protocol === "http:") && v.startsWith(`${u.protocol}//`) && !u.username && !u.password
      ? u.href
      : undefined;
  } catch {
    return undefined;
  }
}

/** Reads `v` field by field with `rules` (each returns the checked value or undefined); a field not present is left out. */
function read(v: unknown, rules: Record<string, (x: unknown) => unknown>): Record<string, unknown> | undefined {
  if (!isObj(v) || Object.keys(v).some((k) => !Object.hasOwn(rules, k))) return undefined;
  const out: Record<string, unknown> = {};
  for (const [k, rule] of Object.entries(rules)) {
    if (v[k] === undefined) continue;
    const ok = rule(v[k]);
    if (ok === undefined) return undefined;
    out[k] = ok;
  }
  return out;
}

/** A named time zone this runtime knows (SPEC §15). An offset such as `+05:00` is refused: it does not follow the clocks. */
export const timeZone = (v: unknown): string | undefined =>
  typeof v === "string" && v.length <= 64 && /^[A-Za-z][A-Za-z0-9_+/-]*$/.test(v) && knownZone(v) ? v : undefined;

export type Organization = { name?: string; short?: string; url?: string; timeZone?: string };
export type Branding = { title?: string; accent?: string; logo?: string };
export type MinorityRule = { allowed: boolean; minSigners: number; basis?: string };

const when = <T>(ok: boolean, v: T): T | undefined => (ok ? v : undefined);
export const organization = (v: unknown) =>
  read(v, { name: (x) => when(plain(x, 100), x), short: (x) => when(plain(x, 20), x), url, timeZone }) as Organization | undefined;
export const branding = (v: unknown) =>
  read(v, {
    title: (x) => when(plain(x, 100), x),
    accent: (x) => when(typeof x === "string" && ACCENT.test(x), x),
    logo: (x) => when(typeof x === "string" && LOGO.test(x) && !x.includes("..") && !x.startsWith("/api/"), x),
  }) as Branding | undefined;
export const minorityRule = (v: unknown): MinorityRule | undefined => {
  const m = read(v, {
    allowed: (x) => when(typeof x === "boolean", x),
    minSigners: (x) => when(Number.isSafeInteger(x) && (x as number) >= 1 && (x as number) <= 100, x),
    basis: (x) => when(plain(x, 200), x),
  });
  return m && typeof m["allowed"] === "boolean" && typeof m["minSigners"] === "number" ? (m as MinorityRule) : undefined;
};
/** Which field of an object is wrong (`kind.field`), found by checking each alone; just `kind` when the object itself is. */
export function wrongField(kind: "organization" | "branding" | "minorityReport", v: unknown): string {
  if (!isObj(v)) return kind;
  const check = { organization, branding, minorityReport: minorityRule }[kind] as (x: unknown) => unknown;
  for (const k of Object.keys(v))
    if (check({ ...(kind === "minorityReport" ? { allowed: true, minSigners: 1 } : {}), [k]: v[k] }) === undefined) return `${kind}.${k}`;
  return kind;
}
