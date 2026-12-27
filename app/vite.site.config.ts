import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { load } from "js-yaml";
import { defineConfig } from "vite";
import { merge, mergedLines, splitlines, statusOf, type MergeResult } from "./core/merge/merge";
import { headingContext, sentenceDiff, separated } from "./core/redline";
import { validateSetConfig } from "./core/setConfig";

const site = new URL("./site/", import.meta.url);
const pageUrl = "https://lporegon.github.io/librecanon/";
const ids = ["4.4", "4.2", "4.3"];
const combined = 3;

type Proposal = { id: string; title: string; edits: { find: string; replace: string }[] };

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const selected = (mask: number, index: number) => Boolean(mask & (1 << index));

function redline(before: string[], after: string[]) {
  return separated(sentenceDiff(before, after))
    .map(({ change, tokens }) => {
      const text = tokens.map((token) => escape("text" in token ? token.text : `[[${token.blank}]]`)).join("");
      return change === "same" ? text : `<${change}>${text}</${change}>`;
    })
    .join("");
}

const property =
  "We respect the right of those who own or rent private property to decide whether and on what terms firearms may be carried there.";

function renderPlank() {
  const text = "We support the repeal of all laws restricting the peaceful possession and use of firearms.";
  const sides: [string, string[]][] = [
    ["Bob", [text.replace("repeal", "immediate repeal")]],
    ["Alice", [text.replace("peaceful possession and use", "nonviolent ownership, possession, and carrying") + " " + property]],
    ["Val", [text.replace("all", "federal").replace("peaceful", "lawful")]],
  ];
  return Array.from({ length: 1 << sides.length }, (_, mask) => {
    const chosen = sides.filter((_, index) => selected(mask, index));
    const lines = mergedLines([text], merge([text], chosen));
    const names = chosen.map(([name]) => name).join(" + ");
    const result = lines
      ? `<p class="demo-summary">${names ? `As amended by ${names}` : "Current plank"}</p><p class="passage">${escape(lines.join(" "))}</p>`
      : `<p class="demo-summary">Alice’s and Val’s edits conflict</p>
         <p>Both replace “peaceful.” Alice proposes “nonviolent” and Val proposes “lawful.” Switch off either proposal to read the other version.</p>`;
    return `<div class="demo-state" data-state="${mask}"${mask === combined ? "" : " hidden"}>${result}</div>`;
  }).join("");
}

function renderDemo() {
  const seed = load(read("seed/birthday-party-2027.yml")) as { proposals: Proposal[] };
  const { config, errors } = validateSetConfig(load(read("texts/birthday-party/config.yml")));
  if (!config) throw new Error(errors.join("\n"));

  const doc = config.documents.find(({ id }) => id === "bylaws");
  if (!doc) throw new Error("Marketing demo needs the fixture document");
  const source = read(`texts/birthday-party/${doc.file}`);
  const base = splitlines(source);
  const proposals = ids.map((id) => {
    const proposal = seed.proposals.find((p) => p.id === id);
    if (!proposal) throw new Error(`Missing marketing demo proposal #${id}`);
    return proposal;
  });
  const sides = proposals.map(({ id, edits }): [string, string[]] => {
    let text = source;
    for (const { find, replace } of edits) {
      const start = text.indexOf(find);
      if (!find || start < 0 || text.indexOf(find, start + 1) >= 0) {
        throw new Error(`Marketing demo proposal #${id} must match its source exactly once`);
      }
      text = text.slice(0, start) + replace + text.slice(start + find.length);
    }
    return [id, splitlines(text)];
  });
  const states = Array.from({ length: 1 << sides.length }, (_, mask) =>
    merge(
      base,
      sides.filter((_, index) => selected(mask, index)),
    ),
  );
  if (statusOf(states[combined]!) !== "clean" || statusOf(states[6]!) !== "conflict") {
    throw new Error("Marketing demo requires A+B to combine cleanly and B+C to conflict");
  }

  // Show the same excerpt in every state. The source heading supplies its own structure label.
  const changes = states.flatMap(({ segments }) => segments.filter(({ kind }) => kind !== "base"));
  const start = Math.min(...changes.map(({ base }) => base[0]));
  const end = Math.max(...changes.map(({ base }) => base[1]));
  const headings = headingContext(base, start);
  const heading = headings.at(-1);
  if (!heading || headings.join("\n") !== headingContext(base, end).join("\n")) {
    throw new Error("Marketing demo proposals must share a passage");
  }

  function renderState(result: MergeResult, mask: number) {
    const passage = result.segments
      .map((segment) => {
        const [from, to] = segment.base;
        if (segment.kind === "base") {
          return base
            .slice(Math.max(from, start), Math.min(to, end))
            .map((line) => `<p>${escape(line)}</p>`)
            .join("");
        }
        const before = base.slice(from, to);
        if (segment.kind === "edit") return `<p>${redline(before, segment.lines)}</p>`;
        return `<div class="conflict"><p class="heading">These proposals change the same words in one sentence</p>
        ${segment.sides
          .map(
            ({ id, lines }) => `<div class="version"><strong>Proposal #${escape(id)}</strong>
          <p class="text">${redline(before, lines)}</p></div>`,
          )
          .join("")}</div>`;
      })
      .join("");
    const hint =
      mask === 7
        ? `#${ids[0]} is listed because it changes the same sentence.`
        : mask & 2 && !(mask & 4)
          ? `Add #${ids[2]} to see two proposals conflict.`
          : "";
    const summary =
      statusOf(result) === "conflict"
        ? `Drop proposal #${ids[1]} or #${ids[2]} to combine the rest.`
        : mask === 0
          ? "Current text"
          : mask === combined
            ? `Proposals #${ids[0]} and #${ids[1]} combine cleanly`
            : "Proposed changes";
    return `<div class="demo-state" data-state="${mask}"${mask === combined ? "" : " hidden"}>
      <p class="demo-summary">${summary}</p>${hint ? `<p class="demo-hint">${escape(hint)}</p>` : ""}<div class="passage doc">${passage}</div></div>`;
  }

  const toggles = proposals
    .map(
      ({ id, title }, i) =>
        `<button class="btn" type="button" data-toggle="${1 << i}" aria-pressed="${selected(combined, i)}" aria-controls="demo-results"><span class="id">#${escape(id)}</span> ${escape(title)}</button>`,
    )
    .join("");
  return {
    "<!-- document -->": escape(doc.title),
    "<!-- heading -->": escape(heading.replace(/^#{2,3} /, "")),
    "<!-- toggles -->": toggles,
    "<!-- states -->": states.map(renderState).join(""),
    "<!-- property -->": escape(property),
    "<!-- plank -->": renderPlank(),
    "%SITE_URL%": pageUrl,
    "%SITE_PATH%": new URL(pageUrl).pathname,
  };
}

export default defineConfig({
  root: fileURLToPath(site),
  base: "./",
  publicDir: false,
  build: {
    outDir: "../dist-site",
    emptyOutDir: true,
    rollupOptions: { input: ["index.html", "404.html"].map((name) => fileURLToPath(new URL(name, site))) },
  },
  server: { fs: { allow: [fileURLToPath(new URL(".", import.meta.url))] } },
  plugins: [
    {
      name: "librecanon-marketing",
      transformIndexHtml(html) {
        return Object.entries(renderDemo()).reduce((result, [key, value]) => result.replaceAll(key, () => value), html);
      },
      generateBundle() {
        this.emitFile({ type: "asset", fileName: "og.png", source: readFileSync(new URL("og.png", site)) });
      },
    },
  ],
});
