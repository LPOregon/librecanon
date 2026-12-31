import { expect, it } from "vitest";
import type { Nodes } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { asComment, drawable, isExternalHref, isSafeHref, tooDeep, tooCostly, typedBullets, withoutRawHtml } from "./markdown";

it("rejects normalized network paths and unsafe schemes", () => {
  for (const href of ["//evil.example", String.raw`/\evil.example`, String.raw`\\evil.example`, "  /\t/evil.example "]) {
    expect(isExternalHref(href)).toBe(true);
    expect(isSafeHref(href)).toBe(false);
  }
  expect(isExternalHref(" https://example.com ")).toBe(true);
  for (const href of ["https://example.com", "../path", "#anchor"]) expect(isSafeHref(href)).toBe(true);
  expect(isSafeHref(" java\tscript:alert(1) ")).toBe(false);
});

it("escapes each < so downloaded Markdown carries no raw HTML, and changes nothing else", () => {
  expect(withoutRawHtml("a <img src=x onerror=1> b <b>c</b>")).toBe("a \\<img src=x onerror=1> b \\<b>c\\</b>");
  expect(withoutRawHtml("## Sec. 1\n- one & two > three")).toBe("## Sec. 1\n- one & two > three");
});

it("keeps in a download only the links the site itself would draw, and no image", () => {
  expect(withoutRawHtml("[a](javascript:alert(1))")).toBe("[a]\\(javascript:alert(1))");
  expect(withoutRawHtml("![a](https://example.org/a.png)")).toBe("!\\[a](https://example.org/a.png)");
  expect(withoutRawHtml("[a]\n\n[a]: javascript:x")).toBe("[a]\n\n[a\\]: javascript:x");
  for (const same of [
    "[a](https://example.org) and [b](/x)",
    "[a](https://example.org/?q=1&r=2)",
    "[a]\n\n[a]: https://example.org",
    "[[days]]: the number of days",
    "Note [1]: see below",
  ])
    expect(withoutRawHtml(same), same).toBe(same);
});

it("draws a downloaded text with no image and no link the site would refuse, however it was written", () => {
  for (const text of [
    "[a](javascript:x)",
    "[a](\n> javascript:x)",
    "> [a](\n> javascript:x)",
    "[a](&#106;avascript:x)",
    "[a](java\\script:x)",
    "[a](<javascript:x>)",
    "[a]( //example.org/x)",
    "<div>\n[a](javascript:x)\n</div>",
    "![[a](javascript:x)](https://example.org/a.png)",
    "\\![a](https://example.org/a.png)",
    "\\\\![a](https://example.org/a.png)",
    "![a][b]\n\n[b]: https://example.org/a.png",
    "[a][b]\n\n> [b]:\n> javascript:x",
    "[a\\]][b]\n\n[b]: javascript:x",
    "[a]\n\n[a\\\\]: javascript:x",
    "[a\\]: javascript:x](javascript:y)",
    "[a](x](javascript:y)",
    "[a](/cdn-cgi/access/logout)",
  ]) {
    const left: Nodes[] = [fromMarkdown(withoutRawHtml(text))];
    for (let n = left.pop(); n; n = left.pop()) {
      expect(["image", "imageReference", "html"], text).not.toContain(n.type);
      if (n.type === "link" || n.type === "definition") expect(isSafeHref(n.url), `${text} → ${n.url}`).toBe(true);
      if ("children" in n) left.push(...n.children);
    }
  }
});

it("prepares a very long download in one pass", () => {
  const started = performance.now();
  for (const text of ["\\", "](", "![", "]:", "[a](x", "> ", "](\n"]) withoutRawHtml(text.repeat(100_000));
  expect(performance.now() - started).toBeLessThan(4_000);
});

it("makes no link to the paths Access keeps on the site's own host", () => {
  for (const href of [
    "/cdn-cgi/access/logout",
    "cdn-cgi/access/logout",
    "../cdn-cgi/x",
    "/%63dn-cgi/access/logout",
    "/%63dn-cgi/access/logout/%zz",
    "/./CDN-CGI",
    "https://example.org/cdn-cgi/access/logout",
  ])
    expect(isSafeHref(href), href).toBe(false);
  for (const href of [
    "/docs/cdn-cgi-notes",
    "/cdn-cgi-notes",
    "https://example.org/a",
    "#/birthday-party",
    "https://example.org/?q=/cdn-cgi/",
  ])
    expect(isSafeHref(href), href).toBe(true);
});

it("reads pasted typographic bullets as list items, and leaves a bullet inside a line alone", () => {
  expect(typedBullets("I see:\n• Venue: $1,500\n  ◦ Printing\n- Insurance\na • b")).toBe(
    "I see:\n- Venue: $1,500\n  - Printing\n- Insurance\na • b",
  );
});

const links = (text: string) => {
  const found: { url: string; words: string }[] = [];
  const walk = (n: Nodes) => {
    if (n.type === "link") found.push({ url: n.url, words: plain(n) });
    if ("children" in n) n.children.forEach(walk);
  };
  walk(drawable(fromMarkdown(text)));
  return found;
};
const plain = (n: Nodes): string => ("children" in n ? n.children.map(plain).join("") : "value" in n ? n.value : "");
const one = (url: string) => [{ url, words: url }];

it("links a bare https address, without the punctuation or bracket that follows it", () => {
  expect(links("see https://example.org/a.")).toEqual(one("https://example.org/a"));
  expect(links("(see https://example.org/a), then?!")).toEqual(one("https://example.org/a"));
  expect(links("**https://example.org/?q=1&r=2#s**;")).toEqual(one("https://example.org/?q=1&r=2#s"));
  expect(links("https://a.example and\nhttps://b.example")).toEqual([...one("https://a.example"), ...one("https://b.example")]);
  expect(links("[https://a.example]")).toEqual(one("https://a.example"));
  expect(links("\"https://a.example/x\" 'https://b.example' <https://c.example>")).toEqual([
    ...one("https://a.example/x"),
    ...one("https://b.example"),
    ...one("https://c.example"),
  ]);
  expect(links("see https://example.org/a_(b).")).toEqual(one("https://example.org/a_(b)"));
  expect(links("(https://example.org/a_(b))")).toEqual(one("https://example.org/a_(b)"));
  expect(links("https://example.org—which is, https://b.example…")).toEqual([...one("https://example.org"), ...one("https://b.example")]);
  expect(links("https://example.org/O'Brien and 'https://b.example',")).toEqual([
    ...one("https://example.org/O'Brien"),
    ...one("https://b.example"),
  ]);
  expect(links("**https://a.example**, *https://b.example*")).toEqual([...one("https://a.example"), ...one("https://b.example")]);
});

it("makes no link of an address Markdown took apart: it would lead somewhere else", () => {
  for (const text of [
    "https://example.org/_draft_/x",
    "https://example.org/__init__/x",
    "https://example.org/a*b*c",
    "https://exa**mple**.org/x",
    "*https://exa*mple.org/x",
    "https://example.org/`a`",
  ])
    expect(links(text), text).toEqual([]);
});

it("makes no link whose real address the reader cannot see", () => {
  for (const text of [
    "https://good.example@evil.example",
    "https://good.example&#64;evil.example/x",
    "https://a.example/&#x202E;gpj.exe",
    "https://exa\u200bmple.org/a",
    "https://example.org/a\u2060b",
    "http://a.example/?u=https://b.example",
    "http://good.example#https://evil.example",
    "https://[",
    "https://[::1]",
  ])
    expect(links(text), text).toEqual([]);
});

it("makes no link of another scheme, a lookalike, an empty address or anything in code", () => {
  for (const text of [
    "http://example.org",
    "www.example.org",
    "a@example.org",
    "javascript:alert(1)",
    "data:text/html,https",
    "//evil.example",
    "https://",
    "https://.",
    "xhttps://example.org",
    "javascript:https://example.org",
    "`https://example.org`",
    "```\nhttps://example.org\n```",
    "    https://example.org",
    "<div>https://example.org</div>",
  ])
    expect(links(text), text).toEqual([]);
});

it("leaves a written link and an image as they are, and reads a very long line quickly", () => {
  expect(links("[x](https://a.example)")).toEqual([{ url: "https://a.example", words: "x" }]);
  expect(links("[https://shown.example](https://real.example)")).toEqual([{ url: "https://real.example", words: "https://shown.example" }]);
  expect(links("[see https://shown.example](javascript:alert(1))")).toEqual([
    { url: "javascript:alert(1)", words: "see https://shown.example" },
  ]);
  expect(links("![https://a.example](x.png)")).toEqual([]);
  const long = `https://a.example/${".".repeat(100_000)}x`;
  const started = performance.now();
  expect(links(long)).toEqual(one(long));
  links("https://a.example/" + ")".repeat(100_000));
  links("https:/".repeat(20_000));
  expect(performance.now() - started).toBeLessThan(2_000);
});

it("draws what is nested past any real depth as plain text", () => {
  const depth = (n: Nodes): number => ("children" in n ? 1 + Math.max(0, ...n.children.map(depth)) : 1);
  const tree = drawable(fromMarkdown(">".repeat(5_000) + " still here"));
  expect(depth(tree)).toBeLessThan(110);
  expect(plain(tree)).toBe("still here");
});

it("counts nesting from markers and indentation, which adds up across lines", () => {
  const stair = Array.from({ length: 4 }, (_, i) => `${" ".repeat(64 * i)}${"- ".repeat(32)}x`);
  for (const deep of [
    `${"- ".repeat(33)}x`,
    `${">".repeat(33)} x`,
    `${"1. ".repeat(33)}x`,
    `• ${"- ".repeat(32)}x`,
    stair.join("\n"),
    stair.join("\r"),
    `x\r${"- ".repeat(33)}x`,
  ])
    expect(tooDeep(deep), deep.slice(0, 40)).toBe(true);
  for (const fine of [`${"- ".repeat(32)}x`, stair[0]!, "- ".repeat(100), "* ".repeat(100), `${" ".repeat(10)}x`])
    expect(tooDeep(fine), fine.slice(0, 40)).toBe(false);
});

it("does not count indentation on a line that opens nothing", () => {
  for (const fine of [`${" ".repeat(80)}May 1`, `${"\t".repeat(20)}Secretary`]) expect(tooDeep(fine)).toBe(false);
});

it("counts the lines and container markers of a text", () => {
  for (const many of [">\n\n".repeat(700), "a\n-\n".repeat(1001), "- - - - a\n".repeat(401)])
    expect(tooCostly(many), JSON.stringify(many.slice(0, 12))).toBe(true);
  for (const few of ["a\n".repeat(1999), "- - - - a\n".repeat(399)]) expect(tooCostly(few), JSON.stringify(few.slice(0, 12))).toBe(false);
  expect(tooCostly("[a][".repeat(1001))).toBe(true);
});

it("counts opening angle brackets in one paragraph with the other marks", () => {
  for (const many of ["x <!-- a ".repeat(1001), "x <? a\n".repeat(1001), "x <!A *a ".repeat(501)])
    expect(tooCostly(many), JSON.stringify(many.slice(0, 20))).toBe(true);
  for (const few of ["x <!-- a ".repeat(1000), "x < y\n\n".repeat(900)])
    expect(tooCostly(few), JSON.stringify(few.slice(0, 20))).toBe(false);
});

it("counts emphasis marks in one paragraph, rule lines aside", () => {
  const half = "*a ".repeat(501);
  for (const many of ["*a ".repeat(1001), "_a ".repeat(1001), `${half}\n${half}`, `${half}\r\n${half}`, `${half}\r${half}`])
    expect(tooCostly(many), JSON.stringify(many.slice(1500, 1510))).toBe(true);
  for (const few of [
    "*a ".repeat(1000),
    `${half}\n\n${half}`,
    `${half}\r\n \r\n${half}`,
    `${half}\r\r${half}`,
    "* ".repeat(2000),
    `a\n${"*".repeat(1001)}`,
  ])
    expect(tooCostly(few), JSON.stringify(few.slice(0, 20))).toBe(false);
});

it("keeps a comment's single line breaks, and links the ids it names outside links and code", () => {
  const drawn = (text: string) =>
    asComment(drawable(fromMarkdown(text)), new Set(["H", "P.a1"]), (id) => `#/s/p/${id}`).children[0] as Nodes;
  const flat = (node: Nodes): string =>
    node.type === "break"
      ? "|"
      : node.type === "link"
        ? `[${node.children.map(flat).join("")}](${node.url})`
        : "children" in node
          ? node.children.map(flat).join("")
          : "value" in node
            ? node.value
            : "";
  expect(flat(drawn("Needs #H.\nSee #P.a1, not #Z.\n*and\n#H*"))).toBe(
    "Needs [#H](#/s/p/H).|See [#P.a1](#/s/p/P.a1), not #Z.|and|[#H](#/s/p/H)",
  );
  expect(flat(drawn("`#H` [see #H](/x) https://example.org/#H"))).toBe("#H [see #H](/x) [https://example.org/#H](https://example.org/#H)");
});
