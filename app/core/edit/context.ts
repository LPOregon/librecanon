import { bodyStart } from "../redline";

export type PreviewScope = "section" | "article" | "document";
export type PreviewContext = {
  section: Array<[number, number]>;
  article: Array<[number, number]>;
  document: Array<[number, number]>;
  initial: PreviewScope;
  focusLine: number;
  uncertain: boolean;
};

/** What to show around a change at source lines `range`: its section, its article, or the document when the headings cannot place it. */
export function editorPreviewContext(base: string[], range: readonly [number, number]): PreviewContext {
  const start = bodyStart(base);
  const document: Array<[number, number]> = [[start, base.length]];
  const focusLine = Math.max(start, Math.min(range[0], base.length));
  const articles = base.flatMap((line, i) => (i >= start && line.startsWith("## ") ? [i] : []));
  const sections = base.flatMap((line, i) => (i >= start && line.startsWith("### ") ? [i] : []));
  const uncertain =
    !articles.length ||
    !sections.length ||
    !articles.some((i) => i <= range[0]) ||
    !sections.some((i) => i <= range[0] && i > (articles.filter((a) => a <= range[0]).at(-1) ?? -1));
  if (uncertain) return { section: document, article: document, document, initial: "document", focusLine, uncertain };
  const touched = (a: number, b: number) => (range[0] === range[1] ? a <= range[0] && range[0] <= b : a < range[1] && b > range[0]);
  const merge = (ranges: Array<[number, number]>): Array<[number, number]> => {
    const out: Array<[number, number]> = [];
    for (const [a, b] of ranges.sort((x, y) => x[0] - y[0])) {
      const last = out.at(-1);
      if (last && a <= last[1]) last[1] = Math.max(last[1], b);
      else out.push([a, b]);
    }
    return out;
  };
  const article: Array<[number, number]> = [];
  const section: Array<[number, number]> = [];
  articles.forEach((a, i) => {
    const end = articles[i + 1] ?? base.length;
    if (!touched(a, end)) return;
    article.push([a, end]);
    const children = sections.filter((s) => s > a && s < end);
    section.push([a, a + 1]);
    children.forEach((s, j) => {
      const sectionEnd = children[j + 1] ?? end;
      if (touched(s, sectionEnd)) section.push([s, sectionEnd]);
    });
    if (range[0] <= a || !children.length) section.push([a, end]);
  });
  section.push([range[0], range[1]]);
  return { section: merge(section), article: merge(article), document, initial: "section", focusLine, uncertain };
}
