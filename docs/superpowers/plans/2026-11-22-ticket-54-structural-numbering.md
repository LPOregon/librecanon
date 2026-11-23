# Issue 54 implementation plan — structural numbering

**Goal** — Insert a section before adopted §4 and Proposal B still edits the same provision, now §5. Deselect the insertion and B still edits §4. Its ID, link and recorded decision survive both transitions.

**Design** — Apply selected edits against their existing base coordinates first. Derive heading identities and projected labels from merge provenance across the whole document before slicing any passage. Render comparison, clean wording and formal changes from that one projection. Keep the projection transient and scoped to the exact document revision, effective selection and insertion order.

**Scope** — TypeScript, Svelte, Python reference fixtures, Vitest and Playwright. Follow SPEC.md §§5, 8, 9, 17 and 18, [issue 54 and its identity acceptance comment](https://github.com/LPOregon/librecanon/issues/54), and the [citation-review contract in issue 51](https://github.com/LPOregon/librecanon/issues/51). Execute task by task using superpowers:executing-plans. Leave commits to the operator.

## 1. Pin down identity and numbering in fixtures

**Files** — Create `fixtures/structural-numbering.json`. Consume it in `tools/test_merge.py` and `app/src/core/structuralNumbering.test.ts`. Use the same expected values in both languages. Add the Python test to the script’s direct runner.

Start the fixture with these literal adopted lines and edits (zero-based, half-open). An unnumbered new heading takes its number from this section series.

```json
{
  "base": ["## Article IV – Membership", "### Sec. 3. Scope", "See Sec. 4.", "### Sec. 4. Eligibility", "Residents qualify.", "### Sec. 5. Dues", "Dues are annual."],
  "edits": {
    "A": [[3, 3, ["### Registration", "Register annually."]]],
    "B": [[4, 5, ["All residents qualify."]]],
    "D": [[1, 3, []]]
  }
}
```

Expected rows for the provision beginning at adopted line 3:

| Selection | Result heading line | Result heading | Body |
|---|---:|---|---|
| A+B | 5 | ### Sec. 5. Eligibility | All residents qualify. |
| B | 3 | ### Sec. 4. Eligibility | All residents qualify. |
| A | 5 | ### Sec. 5. Eligibility | Residents qualify. |
| D+B | 1 | ### Sec. 3. Eligibility | All residents qualify. |

Use an additional referring passage outside D’s deleted range for the deletion-warning test. In the repeated-title case, give both survivors the same title and different bodies; assert their respective adopted lines. Never key fixture expectations by title.


- [ ] Add a shared structural fixture alongside the merge fixtures. Adopted §3, §4 and §5 have distinctive bodies. A inserts before §4, B edits a sentence inside adopted §4, and another passage cites adopted §4. Record expected merged bodies, adopted-to-resulting heading map, insertion owner, consequential changes and review diagnostics for A+B, B alone and A alone.
- [ ] Repeat with deletion before §4, deletion of B’s own target, two insertions at one boundary in both allowed orders, and repeated heading titles. Cover Roman articles with Arabic sections restarting under each parent, decimal platform planks and a shifted parent with nested labels. Include a numbered excerpt starting at Article 15, a legacy proposal already renumbering its successors, and a contradictory explicit label.
- [ ] Run the new fixture assertions against the current implementation and confirm the missing projection causes the failure. Keep existing merge/rebase fixtures as independent parity checks.

## 2. Project one selected document

**Production contract** — Create `app/src/core/structuralNumbering.ts`. In `app/src/core/snapshot.ts`, reconcile `DocDef.structure?: string` with the object accepted by `validateSetConfig` in `setConfig.ts`. Accept absent and historical string values on read; consume an object only after checking its fields.

```ts
type Provision = {
  adoptedLine: number | null; resultLine: number | null;
  adoptedLabel: string | null; resultLabel: string | null;
  owners: string[];
};
type Projection = {
  provisions: Provision[];
  cleanLines: string[] | null;
  diagnostics: { line: number; owners: string[]; message: string }[];
};
function projectNumbering(base: string[], structure: DocDef["structure"], merged: MergeResult): Projection;
```

`owners` credits authors of inserted/replaced headings and structural edits responsible for consequential shifts. Store document ID in the enclosing per-document result. For deletions retain the adopted line with a null result line. An unchanged heading in a base segment retains its exact adopted line even when earlier inserts shift it. For a newly inserted heading, assign the resulting ordinal in the resolved sibling order. An explicit matching ordinal passes; a contradictory ordinal blocks clean output. Distinguish an explicit conflicting insertion from a survivor whose unchanged adopted ordinal now needs shifting.

First test in `structuralNumbering.test.ts` (load `base` and typed edits from Task 1):

```ts
it("keeps B on adopted line 3 when A moves it to section 5", () => {
  const r = projectNumbering(base, undefined, mergeEdits(base, [["A", edits.A], ["B", edits.B]]));
  expect(r.provisions.find(p => p.adoptedLine === 3)).toMatchObject({
    resultLine: 5, adoptedLabel: "Sec. 4.", resultLabel: "Sec. 5."
  });
  expect(r.cleanLines?.slice(5, 7)).toEqual(["### Sec. 5. Eligibility", "All residents qualify."]);
  expect(r.diagnostics).toEqual([]);
});
```

Run `cd app && npx vitest run src/core/structuralNumbering.test.ts` before implementation (missing projector), then after (all fixture rows pass). In `tools/check_seed.py` implement `project_numbering(base, structure, segments)` against Python merge output; run `uv run tools/test_merge.py` and compare both implementations with the shared expected rows. Existing merge parity tests must pass without updating their goldens.


- [ ] Add a pure helper in app/src/core/structuralNumbering.ts taking adopted lines, document structure and the ordered merge result. Return provisions with adopted and resulting ranges/labels, heading changes with contributing proposal IDs, and located diagnostics. Use adopted document and heading line as the identity within this revision. Identify inserted provisions by source proposal and source occurrence. Preserve existing effective-selection and stacked-proposal rules in compute.ts and select.ts.
- [ ] Reuse outline.ts heading boundaries and the structure fields validated in setConfig.ts. Read numbering tokens only from structural headings, preserving title text, punctuation and front matter. Use the configured convention or an unambiguous observed sibling sequence for older documents. Anchor each affected sibling run to its original start, propagate changed parent prefixes for decimal paths, and leave unaffected scopes byte-identical.
- [ ] Carry origin through unchanged and edited merge segments. For an authored replacement spanning several headings, match surviving headings only where correspondence is unique. Reconcile authored numbering that already agrees with the projection once. For ambiguous correspondence, unsupported affected structure, or incompatible authored numbering, retain literal wording for review and identify the responsible heading/proposal. Never resolve identity by looking up the new number. Treat a deleted target as deleted.
- [ ] Verify all fixture cases in Python via tools/test_merge.py and TypeScript via Vitest, including matching projected labels and diagnostics. Keep raw merge segments, soft ordering, blank ownership and rebase results intact. Assert computing or toggling a projection leaves input snapshots and proposal edits identical.

## 3. Connect Combined and the working passage

**Interfaces** — Extend `CombineResult` in `app/src/core/compute.ts` with `numbering: Record<string, Projection>`. Populate it from the same `perDoc` results used by `combineSet`. In `core/edit/workbench.ts` pass that document’s projection to `passageView` alongside its full `merged` input. Use adopted lines for editing and lookup; use projected tokens only for display. In `Combine.svelte` apply heading substitutions to the lines after existing blank resolution, at the projected line indices. Both the clean view and `cleanText()` must read those same resolved lines.

In `app/src/core/compute.test.ts` add `it("recomputes numbering from selected proposals")`. With the shared case installed in the test set:

```ts
const heading = (ids: string[]) => combineSet(set, ids).numbering.bylaws!.cleanLines?.find(l => l.endsWith("Eligibility"));
expect(heading(["A", "B"])).toBe("### Sec. 5. Eligibility");
expect(heading(["B"])).toBe("### Sec. 4. Eligibility");
```

Run `cd app && npx vitest run src/core/compute.test.ts src/core/edit/workbench.test.ts`. First verify failure on the newly asserted projection. After wiring both callers, verify both suites pass, including a passage containing only B’s sentence with A inserted outside its range.


- [ ] In compute.ts and screens/Combine.svelte, derive projection after selection and order resolution. Render adopted → resulting labels in comparison and resulting headings in clean text and downloads. Preserve conflict details and existing export controls. A blocking structural diagnostic must also prevent authoritative clean output for the affected result.
- [ ] In core/edit/workbench.ts and screens/Editor.svelte, project the whole selected document before clipping to the working range. An insertion outside that range can change its label. Keep saved edits and passage anchors in their existing coordinates. Show B’s linked working ID and adopted/projected location together in both toggle states.
- [ ] Give #51 the original-target map, including deletions, with document IDs so callers can check referring passages elsewhere in the set. Integrate its review result into the selection and output paths. Verify the warning appears when old §4 now names the inserted provision and clears on deselection. Preserve citation text until a conforming edit is explicitly reviewed. Run the joint acceptance fixture with #51 before declaring first-release acceptance.

## 4. Use each publication’s own inputs

**Interfaces** — Keep `proposalEntry(set, p)` standalone. Obtain its projection from `combineSet(set, [p.id])`. Extend its passage data with the consequential changes for this proposal. In `core/notice.ts` add `renumberingStatement(provisions: readonly Provision[]): string` for one affected sibling run; supply its parent location in the passage. Empty string when there are no shifted survivors. Print once per run. Use distinct illustrated-selection data from `combineSet(set, selectedIds, order)` for the report’s selected-location annotation and composite. Pass selection explicitly when opening that illustration; direct access to Reports continues to show standalone entries.

In `app/src/core/report.test.ts` and `notice.test.ts` assert the fixture’s standalone formal text and identity. Filter the provisions to the surviving sections of Article IV for this assertion:

```ts
expect(renumberingStatement(shifted)).toBe("Renumber Sections 4 and 5 as Sections 5 and 6, respectively.");
expect(renumberingStatement([])).toBe("");
```

Run `cd app && npx vitest run src/core/report.test.ts src/core/notice.test.ts src/core/interim.test.ts`. Establish red on the new statement first. Green requires both printed Notice and interim report content to reflect their own input.


- [ ] In core/report.ts, core/notice.ts and screens/Reports.svelte, project each standalone entry against adopted text. A’s notice explicitly states the affected scope and consequential renumbering. B’s standalone wording and formal target remain §4. Feed the same entry data to core/interim.ts and print rendering.
- [ ] Where the corresponding report describes the illustrated selection A+B, show “Proposal B · adopted §4 → projected §5” with the selection identified. Show §4 when A is off. Keep standalone statements separately labeled. Reordering the report changes only its labeled agenda/report position. Preserve the existing proposal URL.
- [ ] Connect the optional Composite to the illustrated selection, including publisher choices and insertion order. The current Reports screen exposes Report and Notice only. If the Composite surface is still pending, implement the projection consumer and printable illustrated-selection path needed for this fixture, keeping broader edition publication outside this ticket. Retain conflict, stale-package, field-validation and audience safeguards. Frozen editions read their captured wording and choices without recomputing against a newer base.

## 5. Verify the release scenario

**Browser regression** — Install the fixture with the existing `patch` helper in `app/e2e/helpers.ts`. Test name in each affected suite: `structural numbering follows adopted section 4`. In the illustrated report, exercise these assertions before and after switching off A:

```ts
const b = page.getByRole("link", { name: "Proposal B", exact: true });
const href = await b.getAttribute("href");
await expect(page.getByText("adopted §4 → projected §5", { exact: true })).toBeVisible();
// Toggle A off through the selection control, reopen the corresponding report.
await expect(page.getByText("adopted §4 → projected §4", { exact: true })).toBeVisible();
await expect(b).toHaveAttribute("href", href!);
await page.emulateMedia({ media: "print" });
await expect(page.getByText("All residents qualify.", { exact: true }).first()).toBeVisible();
```

Run `npm --prefix app run e2e -- -g 'structural numbering follows adopted section 4'` for red/green, then the complete checks below. For #51, assert the warning links specifically to the original Eligibility provision even while the literal “Sec. 4.” resolves to Registration. With A off the referring sentence stays byte-identical and its warning disappears.


- [ ] Extend app/e2e/passage.spec.ts, combine.spec.ts and reports.spec.ts. Toggle A with B selected and assert the heading, B’s edited sentence, linked working ID, adopted and projected locations, and downstream warning. Open B’s original link after toggling and after report reorder. Inspect print-media wording for standalone B, A’s formal change and the illustrated selection in both states.
- [ ] Repeat deletion and competing insertion order through the UI. Verify ambiguous structures and hard conflicts offer review details and suppress clean output. Check printed and downloaded text against the same projected lines. Verify unchanged adopted text and historical records across reload.
- [ ] Run uv run tools/test_merge.py, npm --prefix app test, npm --prefix app run build and npm --prefix app run e2e. After checks pass, obtain the requested read-only implementation review one model tier above the coding model, fix findings and rerun affected checks.
