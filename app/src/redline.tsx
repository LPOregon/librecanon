// Redline renderer + blanks (M1 read-only). Merge treats blanks as ordinary
// text (SPEC.md §4); picks substitute at render/export time via fillBlanks.
import { diffWordsWithSpace } from "diff";
import type { Segment } from "./merge/merge";

export type BlankDef = { label: string; candidates: string[] };

export type RedlineMode = "redline" | "clean" | "changes-only";

export type RedlineProps = {
  base: string[];
  segments: Segment[];
  mode: RedlineMode;
  blanks: Record<string, BlankDef>;
  picks: Record<string, string>;
  onPick: (name: string, candidate: string) => void;
  onDrop?: (id: string) => void;
  titles: Record<string, string>;
};

const BLANK_SRC = "\\[\\[([^\\[\\]]+)\\]\\]";

/** Substitute picked blank values; unpicked `[[name]]` markers pass through. */
export function fillBlanks(lines: string[], picks: Record<string, string>): string[] {
  const re = new RegExp(BLANK_SRC, "g");
  return lines.map((line) => line.replace(re, (m, name: string) => (name in picks ? picks[name]! : m)));
}

type Changed = Exclude<Segment, { kind: "base" }>;

export type Hunk = { segments: Changed[]; baseStart: number; baseEnd: number };

/** Group runs of consecutive changed (edit/conflict) segments into hunks. */
export function groupHunks(_base: string[], segments: Segment[]): Hunk[] {
  const hunks: Hunk[] = [];
  for (const s of segments) {
    if (s.kind === "base") continue;
    const last = hunks[hunks.length - 1];
    if (last && s.base[0] <= last.baseEnd) {
      last.segments.push(s);
      last.baseEnd = Math.max(last.baseEnd, s.base[1]);
    } else {
      hunks.push({ segments: [s], baseStart: s.base[0], baseEnd: s.base[1] });
    }
  }
  return hunks;
}

const DEL_FG = "#9a3b00";
const DEL_BG = "#fdf0e6";
const INS_FG = "#0b4fb3";
const INS_BG = "#e8f0fd";

/** Split a line on `[[name]]` markers for chip rendering. */
function lineParts(line: string): Array<{ text: string } | { blank: string }> {
  const parts: Array<{ text: string } | { blank: string }> = [];
  const re = new RegExp(BLANK_SRC, "g");
  let last = 0;
  for (const m of line.matchAll(re)) {
    if (m.index! > last) parts.push({ text: line.slice(last, m.index) });
    parts.push({ blank: m[1]! });
    last = m.index! + m[0].length;
  }
  if (last < line.length) parts.push({ text: line.slice(last) });
  if (!parts.length) parts.push({ text: line });
  return parts;
}

function BlankChip({
  name,
  blanks,
  picks,
  onPick,
}: {
  name: string;
  blanks: Record<string, BlankDef>;
  picks: Record<string, string>;
  onPick: (name: string, candidate: string) => void;
}) {
  const def = blanks[name];
  const label = def?.label ?? name;
  const value = picks[name] ?? "";
  const options = [...(def?.candidates ?? [])];
  if (value && !options.includes(value)) options.unshift(value);
  return (
    <select
      aria-label={label}
      title={label}
      value={value}
      onChange={(e) => onPick(name, e.target.value)}
      style={{ maxWidth: "12em" }}
    >
      <option value="" disabled>
        {`[[${label}]]`}
      </option>
      {options.map((c) => (
        <option key={c} value={c}>
          {c}
        </option>
      ))}
    </select>
  );
}

function BlankLine({
  line,
  blanks,
  picks,
  onPick,
}: {
  line: string;
  blanks: Record<string, BlankDef>;
  picks: Record<string, string>;
  onPick: (name: string, candidate: string) => void;
}) {
  return (
    <>
      {lineParts(line).map((p, i) =>
        "blank" in p ? (
          <BlankChip key={i} name={p.blank} blanks={blanks} picks={picks} onPick={onPick} />
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </>
  );
}

/** Word-diff old vs new; old block shows removals, new block shows insertions. */
function WordDiff({ oldLines, newLines }: { oldLines: string[]; newLines: string[] }) {
  const parts = diffWordsWithSpace(oldLines.join("\n"), newLines.join("\n"));
  return (
    <>
      {oldLines.length > 0 && (
        <div style={{ background: DEL_BG }}>
          {parts.map((p, i) =>
            p.added ? null : p.removed ? (
              <del key={i} style={{ color: DEL_FG, textDecoration: "line-through" }}>
                {p.value}
              </del>
            ) : (
              <span key={i}>{p.value}</span>
            ),
          )}
        </div>
      )}
      <div style={{ background: INS_BG }}>
        {parts.map((p, i) =>
          p.removed ? null : p.added ? (
            <ins key={i} style={{ color: INS_FG, textDecoration: "underline" }}>
              {p.value}
            </ins>
          ) : (
            <span key={i}>{p.value}</span>
          ),
        )}
      </div>
    </>
  );
}

function HunkBadges({ ids, titles }: { ids: string[]; titles: Record<string, string> }) {
  return (
    <>
      {ids.map((id) => (
        <sup key={id} title={titles[id] ?? id} style={{ marginRight: "0.4em" }}>
          #{id}
        </sup>
      ))}
    </>
  );
}

function ChangedSegment({
  seg,
  base,
  blanks,
  picks,
  onPick,
  onDrop,
  titles,
}: {
  seg: Changed;
  base: string[];
  blanks: Record<string, BlankDef>;
  picks: Record<string, string>;
  onPick: (name: string, candidate: string) => void;
  onDrop?: (id: string) => void;
  titles: Record<string, string>;
}) {
  if (seg.kind === "conflict") {
    return (
      <div style={{ border: "1px solid currentColor", margin: "0.5em 0" }}>
        <div>Conflict over base lines {seg.base[0] + 1}–{seg.base[1]}:</div>
        {base.slice(seg.base[0], seg.base[1]).map((l, i) => (
          <div key={`b${i}`}>{fillBlanks([l], picks)[0]}</div>
        ))}
        {seg.sides.map((side) => (
          <div key={side.id}>
            <div>
              <strong>{side.id}</strong>
              {titles[side.id] ? ` — ${titles[side.id]}` : ""}
              {onDrop && (
                <button type="button" onClick={() => onDrop(side.id)} style={{ marginLeft: "0.5em" }}>
                  Drop
                </button>
              )}
            </div>
            {side.lines.map((l, i) => (
              <div key={i}>
                <BlankLine line={fillBlanks([l], picks)[0]!} blanks={blanks} picks={picks} onPick={onPick} />
              </div>
            ))}
          </div>
        ))}
      </div>
    );
  }
  const filled = fillBlanks(seg.lines, picks);
  return (
    <div>
      <HunkBadges ids={seg.from} titles={titles} />
      <WordDiff oldLines={fillBlanks(base.slice(seg.base[0], seg.base[1]), picks)} newLines={filled} />
      {seg.lines.map((l, i) =>
        new RegExp(BLANK_SRC).test(filled[i]!) ? (
          <div key={`chip${i}`}>
            <BlankLine line={l} blanks={blanks} picks={picks} onPick={onPick} />
          </div>
        ) : null,
      )}
    </div>
  );
}

export function Redline({ base, segments, mode, blanks, picks, onPick, onDrop, titles }: RedlineProps) {
  if (mode === "clean") {
    const lines: string[] = [];
    for (const s of segments) {
      if (s.kind === "base") lines.push(...base.slice(s.base[0], s.base[1]));
      else if (s.kind === "edit") lines.push(...s.lines);
      else lines.push(...base.slice(s.base[0], s.base[1]));
    }
    return (
      <div>
        {fillBlanks(lines, picks).map((l, i) => (
          <div key={i}>{l}</div>
        ))}
      </div>
    );
  }
  const hunks = groupHunks(base, segments);
  if (mode === "changes-only") {
    return (
      <div>
        {hunks.map((h, i) => (
          <div key={i}>
            {h.segments.map((s, j) => (
              <ChangedSegment
                key={j}
                seg={s}
                base={base}
                blanks={blanks}
                picks={picks}
                onPick={onPick}
                onDrop={onDrop}
                titles={titles}
              />
            ))}
          </div>
        ))}
      </div>
    );
  }
  // redline: unchanged lines plain, hunks inline in order
  return (
    <div>
      {segments.map((s, i) => {
        if (s.kind === "base") {
          return (
            <div key={i}>
              {fillBlanks(base.slice(s.base[0], s.base[1]), picks).map((l, k) => (
                <div key={k}>{l}</div>
              ))}
            </div>
          );
        }
        return (
          <ChangedSegment
            key={i}
            seg={s}
            base={base}
            blanks={blanks}
            picks={picks}
            onPick={onPick}
            onDrop={onDrop}
            titles={titles}
          />
        );
      })}
    </div>
  );
}
