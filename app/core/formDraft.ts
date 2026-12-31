// The words typed in "Change title", "Change the Depends on line" or "Add outcome" and not saved yet (SPEC §20): one form at a time, in this tab's session storage, so a
// refusal, a lost answer, a reload and a sign-in keep them. They belong to the account that typed them and are never read by another.
// A save, Cancel, sign-out (core/session.ts) and closing the tab clear them.
export const FORM_DRAFT = "librecanon:form-draft";

export type FormKey = { owner: string | undefined; set: string; number: number; form: "title" | "condition" | "outcome" };
type Kept = FormKey & { words: string };

const read = (): Partial<Kept> | null => {
  try {
    const kept: unknown = JSON.parse(sessionStorage.getItem(FORM_DRAFT) ?? "null");
    return kept && typeof kept === "object" ? kept : null;
  } catch {
    return null;
  }
};

export function dropFormWords(): void {
  try {
    sessionStorage.removeItem(FORM_DRAFT);
  } catch {
    /* storage is a convenience: the open form still holds the words */
  }
}

/** Without a known account nothing is kept. */
export function keepFormWords(key: FormKey, words: string): void {
  if (!key.owner) return;
  try {
    sessionStorage.setItem(FORM_DRAFT, JSON.stringify({ ...key, words } satisfies Kept));
  } catch {
    /* as above */
  }
}

/** What this account typed in this form of this proposal. Another account's words are removed, not read. */
export function formWords(key: FormKey): string | undefined {
  const kept = read();
  if (!kept || !key.owner) return undefined;
  if (kept.owner !== key.owner) {
    dropFormWords();
    return undefined;
  }
  return kept.set === key.set && kept.number === key.number && kept.form === key.form && typeof kept.words === "string"
    ? kept.words
    : undefined;
}
