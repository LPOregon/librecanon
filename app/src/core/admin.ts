// Admin pure logic: the configuration check the Admin screen shows beside a set (SPEC.md §§11/15). The Worker validates every upload itself. No Svelte.

/** SPEC.md §11: lowercase, any run of other characters becomes `-`. */
export function cycleSlug(cycle: string): string {
  return cycle.toLowerCase().replace(/[^a-z0-9-]+/g, "-");
}

/** Slugs occurring for more than one cycle (each listed once). */
export function duplicateCycleSlugs(cycles: string[]): string[] {
  const seen = new Map<string, number>();
  for (const c of cycles) {
    const s = cycleSlug(c);
    seen.set(s, (seen.get(s) ?? 0) + 1);
  }
  return [...seen.entries()].filter(([, n]) => n > 1).map(([s]) => s);
}

export type StatusSpec = { id: string; applies_to: string[]; default?: boolean };

/** Status-config validation: id charset, unique ids, one default per kind. */
export function validateStatuses(statuses: StatusSpec[]): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  const seen = new Set<string>();
  for (const s of statuses) {
    if (!/^[a-z0-9-]+$/.test(s.id)) errors.push(`status id has invalid characters: ${JSON.stringify(s.id)}`);
    if (seen.has(s.id)) errors.push(`duplicate status id: ${JSON.stringify(s.id)}`);
    seen.add(s.id);
  }
  for (const kind of ["proposal", "amendment"]) {
    const defaults = statuses.filter((s) => s.applies_to.includes(kind) && s.default);
    if (defaults.length > 1) errors.push(`more than one default for ${kind}: ${defaults.map((s) => s.id).join(", ")}`);
    if (statuses.filter((s) => s.applies_to.includes(kind)).length === 0) warnings.push(`no status applies to ${kind}`);
  }
  return { errors, warnings };
}

/** Unknown config keys are warnings so typos get noticed (SPEC.md §15). */
export function unknownKeys(obj: Record<string, unknown>, known: string[]): string[] {
  return Object.keys(obj).filter((k) => !known.includes(k));
}
