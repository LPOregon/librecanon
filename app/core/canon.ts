import { isObj } from "./documentProblems";

/** JSON with sorted keys, so the same value read back in another key order still matches. */
export const canon = (v: unknown): string | undefined =>
  JSON.stringify(v, (_k, x: unknown) => (isObj(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
