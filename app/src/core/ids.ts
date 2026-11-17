// Working-letter and amendment ids, and name slugs (SPEC.md §5). Plain TypeScript, usable in the Worker and the app.
// Ids are permanent: the caller passes every id ever used in the set, withdrawn ones included, so none is reused.

export function slugify(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "proposal";
}

const LETTER_ID = /^[A-Z]+$/;

const letterValue = (s: string): number => {
  let n = 0;
  for (const c of s) n = n * 26 + (c.charCodeAt(0) - 64);
  return n;
};

const valueLetter = (n: number): string => {
  let s = "";
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
};

/** Bijective base 26, one past the highest used letter; non-letter ids (4.2, 5-alt) are ignored. */
export function nextLetter(used: string[]): string {
  let max = 0;
  for (const id of used) if (LETTER_ID.test(id)) max = Math.max(max, letterValue(id));
  return valueLetter(max + 1);
}

/** `<parentId>.a<n>`, n one past the highest directly under that parent. */
export function nextAmendment(parentId: string, used: string[]): string {
  const esc = parentId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`^${esc}\\.a(\\d+)$`);
  let max = 0;
  for (const id of used) {
    const m = id.match(re);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${parentId}.a${max + 1}`;
}
