# LibreCanon design guide

The authority for LibreCanon's appearance. SPEC defines content, behavior and security; this
file defines how those requirements are drawn. SPEC wins on content or behavior; this file
wins on appearance. GitHub Issues track active work, not additional requirements.

**Read this whole file before touching any `.svelte` or `.css` file.** Then open
`app/design.html` (`npm --prefix app run dev`, then `/design.html`): it is the working
reference. Copy its markup and class names. Do not invent a look this guide does not describe;
if a screen needs something missing, add it to `ui.css` and `design.html` first, in the same
style, and say so in your report.

Files:

| File | Holds |
|---|---|
| `app/src/tokens.css` | Every colour, size, space, radius, shadow, duration. Base element styles. |
| `app/src/ui.css` | Shared building blocks (`.btn`, `.chip`, `.field`, `.seg`, `.row`, `.doc`, the shell). |
| `app/design.html` | Every building block and the three main layouts, rendered. Dev only, never shipped. |
| Svelte scoped `<style>` | Layout particular to one screen. Never colours or sizes that are not tokens. |

## 1. The idea

**The document is the hero. The interface is its margin.**

LibreCanon is where a committee reads, argues over and votes on the exact words of its rules.
So it should feel like a beautifully typeset legal text that happens to be alive, not like a
dashboard with text in it. Three decisions carry the whole design:

1. **Two voices.** Rule text (bylaws, platform, redlines, quoted text) is set in a serif at a
   comfortable reading size and measure. Everything the software says (navigation, labels,
   buttons, status) is set in a sans, smaller and quieter. A reader always knows which words
   are the rules and which are the tool.
2. **Gold is a highlighter, not a paint.** The Libertarian Party's gold appears where a
   person has marked something: a selected proposal, the one primary action of the active layer, the
   current place in the navigation. It never decorates. A screen with nothing selected is
   nearly black and white.
3. **Marginalia.** What a change is and who proposed it sits in the margin beside the text,
   the way a scholar annotates a page, not in boxes that interrupt it.

The hero is also the front door (decided 2026-12-05; #119). A newcomer arrives on the text, as
they would in a shared document: every open proposal is already drawn in it, and a sentence is
changed by clicking it and typing. A list, a form or a new word must never stand between a first-time reader and the
text.

Tests for any screen: squint at it. You should see one column of text, at most one primary gold
button on the active layer, and quiet grey around them. Boxes inside boxes are wrong.

## 2. Hard rules

These stay, whatever else relaxes:

- Plain CSS and semantic HTML. No CSS framework, no component library, no icon font, no
  animation library, no CSS-in-JS.
- Core (`app/core/`) never imports Svelte or CSS. UI slices normally touch screens and
  components only. A core change requires an explicitly reviewed exception naming its scope in
  the approved slice plan; that exception does not authorize unrelated core work.
- Never render raw HTML from proposal bodies or comments; Markdown goes through `Markdown.svelte` only.
- No third-party scripts, fonts, CDNs or other UI assets at runtime: fonts are self-hosted and
  the CSP in `app/index.html` (`connect-src 'self'`) does not change.
- Colour is never the only signal. Insertions are underlined, deletions struck through,
  conflicts carry a word and an icon, status is always text.
- Text contrast at least 4.5:1 (3:1 for text 24 px and larger and for control outlines), in both themes.
- Every control is reachable and operable by keyboard, with a visible focus ring. Use real
  `<button>`, `<a href>`, `<input>` with `<label>`, `<dialog>`. Never a clickable `<div>`.
- Touch targets at least 44 px in either direction on touch layouts, app-bar chrome (wordmark, set name, avatar) included; a link reaches it by stretching to the bar's height, not by a clipped pseudo-element. Only links inside running text are exempt.
- `prefers-reduced-motion: reduce` removes all movement (opacity changes may stay).
- No horizontal scroll of the page at 360 px wide.

Relaxed on 2026-11-12 (SPEC §2 and §8 are edited to match):

- **Webfonts are allowed**: two self-hosted variable families, Latin subset, `font-display: swap`.
- **Motion is part of the design**, within section 9.
- The JS target is about 150 KB gzipped, a target and not a veto (SPEC §2; this design adds almost no JS). Fonts and CSS are not
  counted against it; the font budget is 200 KB of woff2 in total.

## 3. Brand and colour

LP brand values (lpaction.org branding page): Libertarian Gold `#fed000`, Libertarian Gray
`#56565a`, Libertarian Black RGB 35/31/32 = `#231f20`. These three are used exactly. The Torch
Eagle logo is **not** used: it belongs to the LNC and its use is restricted, and the engine is
run by more than one organization. The wordmark is type only (section 6).

The brand values live in one marked block at the top of `tokens.css` (`--brand-*`). Nothing
else in the app names a brand colour. An instance that wants another colour changes that block.

### Roles

Use roles, never raw colours. All are defined for light and dark with `light-dark()`.

| Token | Use |
|---|---|
| `--paper` | Page ground. |
| `--surface` | Raised or grouped areas: rails, bars, cards, inputs' ground in dark. |
| `--sunken` | Wells: code, skeleton blocks, the track of a segmented control. |
| `--ink` | Primary text. |
| `--ink-2` | Secondary text: metadata, labels, captions. LP Gray in light. |
| `--ink-3` | Tertiary: placeholders, disabled, line numbers. Never for anything a person must read. |
| `--line` | Hairlines between rows and regions. |
| `--line-strong` | Control outlines (inputs, quiet buttons). |
| `--gold` | The highlighter: primary button ground, selected marker, current-nav marker. |
| `--on-gold` | Text and icons on `--gold`. Always LP Black, in both themes. |
| `--gold-wash` | Ground of a selected row or a highlighted passage. |
| `--link` | Link text. Ink in light (with a gold underline), gold in dark. |
| `--focus` | Focus ring. |
| `--ins-bg` `--ins-fg` | Inserted text. Blue family, always underlined. |
| `--del-bg` `--del-fg` | Deleted text. Red family, always struck through. |
| `--warn` `--warn-bg` | Behind/stale notices. |
| `.notice.is-info` | A plain fact about the page, not a warning (the hosted sample's read-only line, #122): `--surface`, `--ink-2`, `--line` border. |
| `--danger` `--danger-bg` | Destructive actions and errors. |

Rules:

- **Gold never carries text on a light ground** (it measures about 1.5:1 on white). On light,
  gold is a fill with `--on-gold` text on it, an underline, or a 3–4 px marker bar. On dark,
  gold may be text.
- **One primary (gold) button per active layer** (the page, or an open modal `<dialog>` whose backdrop dims the page), at most. Everything else is a quiet button or a link.
- No gradients, no glows, no coloured shadows, no translucent "glass". One shadow token, for
  things that float over the page (popover, sheet, toast).
- Conflicts use the brand itself as hazard tape: a 4 px edge of diagonal gold/black stripes
  (`.conflict` in `ui.css`). Nothing else may use stripes.

### Status chips

Statuses are defined per instance in `config.yml`, so the app cannot colour them by name.
Colour comes from what the status *does*:

| Kind (SPEC §5) | Condition | Chip |
|---|---|---|
| Undecided | `decided` absent or false, regardless of `roles` | `.chip` (outline, `--ink-2` text) |
| Decided, in the report | `decided: true`, plus effective package placement for a proposal (SPEC §5, #63) or `enables_fold` for an amendment | `.chip.is-gold` (gold fill, black text) |
| Decided, not in the report | `decided: true` and the proposal is outside the package or the amendment lacks `enables_fold` | `.chip.is-decided` (outline, `--ink` text and `--ink` outline) |
| Withdrawn | closed without merge | `.chip.is-off` (greyed, `--ink-3`; not struck, which read as the withdrawal being cancelled) |

A recommendation's placement (SPEC §5) is words inside the same chip, after the vote: “Recommended 9 yes, 3 no, 1 abstain · if time
permits” stays `.chip.is-gold` (it is in the report); “Recommended 9 yes, 3 no, 1 abstain · removed from report” is `.chip.is-decided`.
A corrected count adds “ · count corrected” inside the `.vote` span, so the two show or hide together; the chip's `title`
always holds the full text.

Gold on a chip means exactly one thing: this is in the committee's report. A proposal the
committee does not recommend is settled, not condemned, so its chip is quiet; there is no
loud "rejected" look and no red status.

**A decided chip carries its vote** (proposal page, reports): the label, then the outcome in words inside the same chip, never a bare triple (a
person misread “1–2–0” aloud): “Recommended 9 yes, 3 no, 1 abstain”, “Recommended · without
objection”, “Recommended as amended 11 yes, 2 no, 0 abstain”. The date goes in the meta line or timeline, not the chip. Below 40rem the line under a proposal’s title keeps the vote, wrapping inside the chip; other chips show the label alone. A Proposals row is the exception: its chip is the status alone (with “as amended”, “if time permits” or “removed from report”) and the vote and manner are in its `title`. “Without objection”, “by consensus” and “as amended” are built (SPEC.md §5): the chip adds ` · by consensus` the way it adds ` · without objection`. A proposal turned down and recorded as amended reads its status’s name, then “, with its amendments” (“Cut, with its amendments”, not “Cut as amended”); which statuses read so comes from their configuration (SPEC.md §5).
A decision's manner is one button each in the chair's step (§8, Proposal); a placement vote's is a `.seg`, none preselected. The proposal page's **Wording** `.timeline` lists considerations, agreed wording and releases; **Try out a wording** (the chair's button on an undecided item reads **Record as agreed wording**) is the editor sheet in `agree` mode (titled “Record agreed wording · #N” for the chair on an undecided item, “Try out a wording · #N” otherwise), with a Committee agreement fieldset and one gold **Record as agreed wording** for the chair.

No other chip colours. Procedure badges and "behind" badges are `.chip.is-warn` only when they
need attention (exceptional procedure, behind its base); otherwise plain.

## 4. Type

| Family | Token | For |
|---|---|---|
| Source Serif 4 (variable, roman + italic) | `--serif` | Rule text, redlines, quotations, proposal titles, page titles. |
| Schibsted Grotesk (variable) | `--sans` | All interface text. |
| the sans, 600 | `.id` | Proposal ids, counts, section numbers. No monospace face, and not tabular: “#1.a1” drew with gaps. |
| `ui-monospace` | `--mono` | Only literal code or tokens in Admin. |

Install with `@fontsource-variable/source-serif-4` and `@fontsource-variable/schibsted-grotesk`
(dev dependencies; Vite copies the woff2 into the build, same origin). `app/src/fonts.css` declares the faces itself
from the packages' Latin weight-axis woff2 files (normal and italic for the serif, normal for the sans); the packages'
own `wght.css` files are not imported, since they pull in every script.
Fallback metrics in `tokens.css` (`size-adjust` faces named `"Serif Fallback"` and `"Sans Fallback"`,
tuned per weight) match the webfonts so the swap does not shift the layout.

Scale (all fluid, defined in `tokens.css`; never write a font-size that is not one of these):

| Token | Size | Use |
|---|---|---|
| `--t-micro` | 12 px | Uppercase labels (`.label`), chip text. Sans 600, tracking 0.06em. |
| `--t-small` | 14 px | Metadata, captions, table cells, buttons. |
| `--t-body` | 16 px | Interface body, form fields. |
| `--t-read` | 18–19 px | Rule text. Serif 400, line-height 1.65, measure `--measure` (68ch). |
| `--t-title` | 22–26 px | Proposal title, section heading. Serif 600. |
| `--t-display` | 32–48 px | One per screen: the page title. Serif 600, tracking −0.02em, line-height 1.05. |

Rules:

- One `--t-display` per screen. Headings below it step down; never two sizes that differ by
  less than a step.
- Weights: serif 400 and 600 (italic 400 for emphasis and for "Libre" in the wordmark); sans
  400, 500, 600. No 700+, no light.
- Sentence case everywhere. Uppercase only in `.label`.
- Rule text is left-aligned, ragged right, never justified, never wider than `--measure`.
  `text-wrap: pretty` on paragraphs, `text-wrap: balance` on headings.
- Use real typographic characters in interface copy: “ ” ’ – − × …. Ids print as `#4.2`.
- Numbers that line up in a column use `tabular-nums`.
- Keep section numbers in their source heading text. Do not infer an organization's numbering
  pattern to draw hanging numbers (decided 2026-11-14; Text and Combined headings stay inline).

## 5. Space, shape, depth

- Space scale `--s-1` … `--s-8` = 4, 8, 12, 16, 24, 32, 48, 64 px. Use only these. Inside a
  component use 4–16; between components 16–32; between regions 32–64.
- Vertical rhythm of a screen: page title, `--s-6`, content. Sections separated by `--s-7`.
- **Separate with space and hairlines, not boxes.** A list is rows divided by `--line`. A
  panel is a `--surface` ground with no border, or a border with no ground, never both. No
  card inside a card.
- Radius: `--r-1` 3 px (chips, inputs, buttons), `--r-2` 8 px (sheets, popovers, panels),
  `--r-pill` only for the segmented control's thumb and count badges. Nothing else is round.
- Lines are 1 px. The only thicker lines: the 2 px rule under the app bar's current item, the
  3 px gold selection marker, the 4 px conflict edge.
- Shadow: `--shadow` only on floating layers. The page itself is flat.
- Icons: inline SVG, 20 px box, 1.5 px stroke, `currentColor`, round caps, no fill. One
  snippet file per icon set is not needed; define each icon once as a Svelte snippet in
  `app/src/Icon.svelte` and reuse. Never emoji, never an icon without
  either visible text or an `aria-label`.

## 6. The shell

One shell wraps every screen (`App.svelte`).

```
desktop / tablet (≥ 48rem)
┌──────────────────────────────────────────────────────────────────────────┐
│ LibreCanon Birthday Party ▾ │ Text  Proposals  Combined  Reports │  MS ▾ │  56px, --paper, hairline below
├──────────────────────────────────────────────────────────────────────────┤
│                                                                          │
│   screen (max 90rem, gutters --s-5 … --s-7)                              │
│                                                                          │

phone (< 48rem)
┌───────────────────────────┐
│ LibreCanon Birthday Party │  48px top bar: wordmark + set name (a button if several sets)
├───────────────────────────┤
│  screen                   │
├───────────────────────────┤
│ Text Proposals Combined ⋯ │  fixed bottom nav, 56px + safe-area inset, icons over labels
└───────────────────────────┘
```

- **Wordmark**: “*Libre*Canon” in the serif: “Libre” italic 400, “Canon” roman 600, no space,
  `--ink`, preceded by a 20 px gold square holding a black “§”. It links to `#/`. This is the
  only logo. The same mark is the favicon (SVG).
- **Set switcher** (`.set-name` when multiple sets exist): the only way back to the chooser, so it
  is drawn as the link it is: `--ink-2`, underlined in `--line-strong` (never gold: only
  `aria-current="page"` carries a gold rule in the header), with the set’s name and “all committees” as its
  accessible name and tooltip, so a name cut short can still be read.
- **Nav items** (the document first: it is where a set opens, #119): Text, Proposals, Combined (Text is labelled by the document `kind` when the set has
  one document), Reports (always present, including before the first edition; SPEC §8), Admin (only when the person's role allows). Sans 500,
  `--ink-2`; the current item is `--ink` with a 2 px gold rule beneath (desktop) or a short gold bar
  above the icon (phone), inside the tabs' own edge: along the edge it read as an underline of the text above. Use `aria-current="page"`.
  On a phone the set's name takes two lines before it is cut.
- On Proposals and Combined, rows, tray and navigation badge reflect the selection in the
  current route. Hide the badge for an empty selection. Shared links, reload and Back/Forward
  restore the encoded state, including Combined order, blank choices and presentation mode.
  Off these screens, carry a remembered selection only within its own ruleset (SPEC §8, #7).
- **Help**: a quiet `.btn.is-plain.is-icon.help-btn` “?” named and titled “Help”, last in the bar on every screen, opens the current
  screen’s page (`docs/help/`) in a wide `.sheet` titled “Help”, rendered by the one Markdown component. Combined and
  Reports add the publishing guide below. At the top, “Help for:” and the page's name, then a toolbar of
  `.btn.is-plain`: the other pages and “First steps”, which swaps the content for `docs/help/first-steps.md` and becomes “Back to
  this screen’s help”; closing the sheet starts over at the screen’s page. On a phone that toolbar is one row that scrolls sideways. The body ends at a `--line` rule, `--s-4` above the sheet's edge. The editor has its own “?” beside Close, since its sheet covers the bar. The bar’s “?” sits `--s-2` from the control
  before it, at every width (the bar’s gap is one `--bar-gap`), from 48 to 64rem that gap is `--s-3`, so the set name keeps room beside the nav, and below 30rem, or from 48 to 56rem,
  the wordmark shows the § mark alone (its text stays as the link’s name), so a signed-out phone bar fits.
- **Person menu and theme** (right): initials in a 32 px outline circle when signed in, with the role’s name beside them from 64rem (“· Alternate”, `.meta`), opening a
  popover with the name (and “Admin” when the admin flag is set), the role in the active set in plain words, Theme (`System` / `Light` / `Dark`, stored in `localStorage["librecanon/theme"]`
  and applied via `document.documentElement.dataset.theme`) and Sign out (which clears this browser's unsaved wording; SPEC §8). On a screen with no set, the Theme menu holds the name, the admin flag and Sign out; when signed out, a quiet
  theme control sits beside “Sign in to take part” (“Sign in” under 64rem).
- **Document title**: `document.title` updates with the route and set (`“#4.1 Require a minimum turnout… · The Birthday Party — LibreCanon”`,
  `“Bylaws · The Birthday Party — LibreCanon”`), keeping hash routing unchanged.
- The bar is sticky at the top on desktop. On phones the top bar scrolls away and the bottom
  nav stays. It wraps rather than widening the page when text is large; `--bar-h`, which sticky
  headings and jumps clear, follows its real height (`--bar-min-h` is the one-line height).
- A “Skip to content” link is the first focusable element; Proposals adds “Skip to search”. A focused one stands in the top bar, not over the page's heading.
  Home scrolls to the top and takes the keyboard's place with it (not from a field, a sheet, a menu or a box that scrolls by itself).
- A control that removes or disables itself hands focus on: clearing filters to the search box, a posted comment to its field, an order arrow to the moved item, Clear to the first row it unticked, an opened gap to its text, Present to the head of the text, a question to its own words. The crawl presses the buttons of the main screens to hold this (`SPEC.md` §13). A click on Clear moves it to no row.
- **Loading**: the shell paints at once from static markup; the screen area shows a skeleton
  shaped like the screen that is coming (`.skeleton` lines and rows), never the word
  “Loading…” alone and never a spinner. No layout shift when data arrives.
- **Failure**: an `.empty` block in the screen area: a serif sentence saying what happened in
  plain words, one line of what to do, a quiet Retry button. The offline state uses
  the same block. Never a bare paragraph, never a blank screen.
- **Freshness:** a write is followed by reading the snapshot again, which the Worker answers
  read-after-write, so there is no "awaiting update" state. A save that was accepted but whose
  re-read failed says “Saved, but the page could not refresh. Reload to see it.”, never another
  submission. A write with unknown outcome says what could not be confirmed and where (with a link there from another proposal), turns every action off with that as their reason,
  and offers “Check the record”; only after the record has been read again are actions offered
  once more. A refused save keeps the draft and explains the refusal. A failed version check
  keeps the draft and sends nothing. Initial load and refresh keep the newest displayed
  revision if responses arrive out of order. Recovery reads the record without resubmitting
  the change (SPEC §7, #17, #18). Keep refresh local to this reader; no polling.
- **Set picker** (`#/` with several sets): the display title “Choose a document set”, then
  one large row per set: name in `--t-title`, a line of counts (documents, open proposals).

## 7. Building blocks

Each exists in `ui.css` and is shown with all its states in `design.html`. Use the class; do
not restyle it locally.

**Button `.btn`**: 36 px tall on pointer devices, 44 px on touch (`@media (pointer: coarse)`),
sans 500 `--t-small`, radius `--r-1`. One exception: under a mouse, a plain button inside a note card (`.margin-card`, icon
buttons apart) is only as tall as its line of words with `--s-1` above and below (“More” of the reason, “Back”, “Reopen”).
- `.btn` (quiet, the default): transparent ground, `--line-strong` outline, `--ink` text; hover
  ground `--surface`.
- `.btn.is-primary`: `--gold` ground, `--on-gold` text, no outline; hover darkens the gold 6%.
- `.btn.is-plain`: no outline until hover; for toolbars and icon buttons.
- `.btn.is-danger`: `--danger` text and outline; ground `--danger-bg` on hover. Destructive
  actions always confirm in a `<dialog>`.
- `.btn.is-wrap`: a button whose long label must wrap onto lines at large text instead of widening the page
  (Reports downloads). Short labels keep `white-space: nowrap`.
- Disabled: 45% opacity, `not-allowed`, and say why in adjacent text or `title`.
- Busy: label stays, a 14 px ring replaces the icon; the button keeps its width.
- Verbs on buttons: “Combine 3 proposals”, “Post comment”, “Open the vote”. Never “OK”, “Submit”.

**Explanatory text**, one presentation per kind (section 10 says which lines may stand at all):
- A warning before a write (a side effect, a count that turns the result round, wording filed meanwhile) is a `.notice`, with `role="alert"` when it appears in answer to a press. The question a press opens to confirm, and a confirmation sheet’s sentences on what the action itself does, are plain paragraphs above the buttons.
- A standing hint is a bare `.help`, and every one is listed in `app/src/hints.json` with its kind (`hints.test.ts` fails on one that is not).
- A line that reports where things stand (an error under a field, “required”, a result, a count, why a control is off, an empty list) is `.help.is-state` in a sheet, form or field and `.meta` on a screen, note or card. It has no entry in the list.
- `.help` looks the same wherever it is: sans `--t-small` in `--ink-2`.
- Everything else that explains a control is its `title`, drawn as the tooltip below, and a sentence on the screen’s “?” page.

**Tooltip `.tip`**: one for the whole app, drawn by `src/tooltip.ts` from any element’s `title`; a component only writes `title`. `--ink` ground, `--paper` text, sans `--t-small`, radius `--r-1`, `--shadow`, at most 36ch wide, under the control (above when there is no room) and kept inside the window. It shows at once on keyboard focus and on a field a finger has tapped, and after 400 ms under the pointer. Under the pointer it goes when the pointer leaves; on focus it stays until focus leaves. A press, Escape, Enter or Space hides it, and so does typing in a field; a Tab to a control with a tooltip shows that one, also while the pointer rests on another; a scroll moves it with its control. A `title` that only repeats the element’s own words (a chip, a row’s title) shows only when those words are cut short. It is never the only place a thing is said: the “?” page says it too, since a button on a phone shows none. One or two sentences; no link or control inside.

**Chip `.chip`**: `--t-micro`, sans 600, 22 px tall, radius `--r-1`, variants in section 3.
Chips do not wrap internally and never exceed one line; long status labels truncate with an
ellipsis and a `title`.

**Id `.id`**: sans 600, `--ink`, with `#`. In lists it sits in a fixed 3.5rem column so
titles align, and links to the proposal (no resting gold underline in rows; `--ink` underline on hover).

**Field `.field`**: label above (sans 500 `--t-small`), control 40 px (44 touch), `--paper`
ground (`--surface` in dark), `--line-strong` outline, radius `--r-1`; focus = `--focus` ring;
a state line (`.help.is-state`: what the field needs, “required”) below in `--ink-2`; error text below in `--danger` with the outline `--danger`, and
`aria-describedby`/`aria-invalid` set. `<select>` uses `appearance: base-select` where
supported and the native control otherwise; never a hand-built listbox. Its list is drawn like a `.menu`, its chevron is the `down` icon, and a long option wraps. A box for a few lines of prose (a comment, a reply, “Why?”: two or three rows) grows with what is typed, up to 40% of the window, then scrolls.
A file field has no outline of its own: its button is drawn as a `.btn` with the file's name beside it. Native tick boxes and radios take `--ink` (`accent-color`).

**Segmented control `.seg`**: for 2–4 mutually exclusive views (Redline / Clean / Changes
only; against #M / against the adopted text). Radio inputs in a `--sunken` track, the checked one a `--paper`
thumb with `--shadow`; in dark the thumb is `--ink` with `--paper` words, so the chosen side stands at least 3:1 from the other (New term’s close list inverts the chosen half in light too: a column of them has to show which are set). Replaces every `<select>` that has four or fewer options and changes a view.

**Checkbox `.check`**: a native `<input type="checkbox">` restyled with `appearance: none`:
20 px box, `--line-strong` outline; checked = `--gold` fill with a black tick. The label is
the whole row where a row is selectable. A tick with its label in a list of choices is `label.tick-row`: box and words side by side, the box at the first line, `--control-h` tall.

**Row `.row`** (proposal row, the most repeated object; make it perfect):

In the proposals list, a row whose status is the configured default (every new proposal's or amendment's) shows no status chip:
no chip means it is in the starting status. Withdrawn and “Vote open” always show.

```
≥ 40rem container
│▌☑  #4.2  Raise the quorum for special conventions            Recommended   ⚑  3 │
│          Art. V §2 · J. Rivera · amends #4 · exceptional procedure               │

< 40rem container
│▌☑  #4.2  Raise the quorum for special
│          conventions
│          Recommended · Art. V §2 · J. Rivera
```

- Grid: check (44 px hit area) | id (3.5rem) | title + meta | status | indicators.
  Both `#id` and the title link to the proposal on full rows; in the compact proposal rail row
  (Combined), `#id` is the link and the title is plain text with a `title` tooltip. Side lists
  show the whole title, wrapped, never cut.
- Title: serif 600 `--t-body`→`18px`, `--ink`, a link; wraps to at most two lines; a list narrower than 40rem shows the whole title.
- Meta line: sans `--t-small` `--ink-2`, items joined by “ · ”. Location first (Art./§ or
  plank), then proposer, then relations (“amends #4”, “alternative to #7”), then procedure
  only when not ordinary.
- Selected: `--gold-wash` ground and a 3 px gold bar on the left edge. Hover: `--surface`.
- Amendments nest one level, indented by the id column's width with a hairline elbow; deeper
  levels do not indent further.
- Indicators (right, icon + count or word): comments, blanks, “Earlier text” or “No longer fits”, “conflicts with your
  selection” (the conflict icon in `--danger`, with text at ≥ 40rem).
- Newly changed wording (SPEC §9) takes the “Wording changed” link's place under the title: “Wording changed today” or
  “… yesterday”, a link where the reader had read the wording before it changed, else plain words with the same icon and the time in the tooltip. Never both.
- Withdrawn rows: title struck through, `--ink-3`, checkbox disabled.
- Group header (article / plank): `.label` text, sticky under the app bar, `--paper` ground,
  hairline below, with the group's count at the right. On a phone the header of a group with one row does not pin: it hid the row.

**Tray `.tray`**: the selection summary, fixed to the bottom of the Proposals screen (above the
phone nav) once anything is selected (its room is held while nothing is, so ticking moves nothing and it lands below the last row): “3 selected · #2 #4.2 #9” + Clear (plain) + “Read in
context” when 1 proposal is selected or “Combine N proposals” for 2+ (primary). It slides up
when the first item is selected. This is the screen's one gold button.

**Document `.doc`**: the rule text container. Serif `--t-read`, `--measure`, headings in serif
600; article headings get `--s-7` above and a hairline. Section numbers remain inline (section 4).
Source keeps one sentence per line, and consecutive non-blank, non-heading, non-list-item source
lines flow together as one `<p>` paragraph in every reading view (`Text`, `Redline`, `Clean`),
carrying `data-line` spans for selection (SPEC §4, §9). A copy-link control for a section is deferred
(§8); the route `#/<set>/text/<doc>?line=N` already opens one.
One text width: headings, the “unchanged sections” bar and the warnings above a document end where
its lines do (`--text-width`, the measure resolved in the document's serif; `.doc-notes` wraps warnings outside `.doc`).

**Redline** (inside `.doc`):
- **One inline text, not two blocks** (decided 2026-11-12). A changed passage is drawn once,
  as a single flowing paragraph with `del` and `ins` in place, the way committee reports mark
  text. Never draw old and new versions as two stacked blocks. Where struck and added text meet,
  the struck text comes first. A sentence with too little left standing is redrawn inside that same paragraph:
  one struck run, then one added run, between the words it keeps at either end (SPEC §6).
- **Whose words** (SPEC §6): where two or more proposals mark one paragraph, `.by` follows each changed place
  with the proposal's number, sans `--t-micro` in `--ink-2`, outside the `del`/`ins` ground. A sentence redrawn
  from several lists each one's change below, in the versions stack (`.versions`, `.is-closed` until opened;
  print shows it).
- `ins`: `--ins-fg` on `--ins-bg`, underline 1.5 px, offset 3 px. `del`: `--del-fg` on
  `--del-bg`, line-through. Both get 1 px horizontal padding and radius 2 px; they never
  change line-height.
- A changed passage (hunk) has a 2 px `--line-strong` bar in the left gutter for its full
  height, so a reader scrolling fast sees where changes are. Omit the `.hunk` bar when the hunk
  holds only a `.conflict` block, whose 4 px hazard edge already marks the gutter.
- **Attribution in the margin**: at ≥ 52rem container the `.doc` grid gains a 15rem right
  column; each hunk's note sits there, top-aligned with it: id (link), short title, any
  composition review note, and for a blank the candidate picker. Below 52rem the note is a single line above the hunk, and below 48rem it follows the wording (in the markup too, so Tab meets it there; print keeps it above). Clean draws no notes, so Combined says “Combined from…” above the text there. (52rem is what the document container measures on a 1280 px screen with the 18rem rail present, with a little to spare.)
- Unchanged text between hunks in “Changes only” collapses to a centred hairline with
  “· 14 unchanged sections ·” (in the document’s own words: planks, articles) as a button that expands it. Outside a proposal’s own views, the text before the first change and after the last collapses the same way.
- **Blank** (`[[X]]`): a dotted-underline slot in the text showing the chosen value in sans
  600, or the blank's label in `--ink-3` if none is chosen ("to be chosen" when it has no label); the picker lives in the margin note,
  using plain human text for its unpicked option (`Choose…` or the unbracketed label, full label
  in `title`/`aria-label`), never raw `[[…]]` syntax.
- **Conflict `.conflict`**: `--surface` ground, the hazard edge on the left, a heading naming the proposals and
  the reason (“#4.2 and #4.3 change the same words”) with the conflict icon, the competing versions stacked each
  under its `#id` as an inline `<del>`/`<ins>` redline against the shared base passage, and a
  quiet button per version (“Show only #7”). Redline, Clean and the Text screen's shown changes all use it.

**Panel / rail `.rail`**: a `--surface` column (18rem) with its own scroll, used for the
Combine selection and the Text table of contents. On phones a rail becomes a `.sheet`.

**Sheet `.sheet`** and **dialog**: a native `<dialog>` (`showModal()`). Desktop: centred, max
40rem, radius `--r-2`, `--shadow`, backdrop `--ink` at 40%. Phone: anchored to the bottom,
full width, max 85dvh, top corners rounded, a 36 px grab bar (decorative; `dialog.sheet::before`, no markup). The editor is a
full-height sheet on phones and a 56rem dialog on desktop. Always: a visible title, a close
button, Esc closes, focus returns to the opener. A sheet opened to be read (Help) starts with focus on its body, named by the title, so the keys scroll it at once.

**Popover**: native `popover` attribute, `--paper`, hairline, `--r-2`, `--shadow`. Used for
the person menu, Export menu and the highlight-to-edit bubble. A menu is never narrower than its button. Anchor positioning is
progressive enhancement. It sits under its button on desktop (position it in JS from the button's rect, 10 lines, no library), and on a phone too
when the button is in the top bar or in the page (`beside`: the account and Theme menus, Combined's Export and “⋯”, a heading's “…” menu, which there
starts with the heading's name, and a note's “…” menu). On a phone only a menu opened from the foot centres at the bottom, and one opened from a bottom bar
stands on that bar, pinned or not. An open menu follows its button when the page is scrolled.
**Keys in a menu** (`menuKeys.ts`; the “More” disclosures too): opened from the keyboard, its first row has the focus; arrows, Home and End
move among the rows (a switch in a menu takes Left and Right) and the page stays put; Escape closes and gives the button the focus back; Tab
walks the rows as ever, and the menu closes when the focus leaves it. A sheet drawn inside a menu keeps its own keys. In a sheet, the scrolling keys move the body from the header and the footer as well.
The highlight-to-edit bubble sits below the selection with a mouse and above it on touch (the other
side when there is no room), so it never covers the continuation of the sentence being read.
The bubble is the one exception to the phone bottom-centre rule: at every width it is anchored to the
selection (above it first on touch, below it first with a mouse). Check it on a real phone against the
browser's own copy bar; if they collide, restore bottom-centre on phones.
Phone here is < 48rem, the same breakpoint as the sheet. (A chip’s vote hides at 40rem, §3:
that one is about room, not the phone layout, and is deliberately different.)

**Toast `.toast`**: it never covers the top bar, which holds the name and the header controls. From 64rem it stands at the foot, at the start, at most 20rem wide, above the meeting bar and above the selection tray where those are up: at the top it lay over the back link, the page’s title and the view switch. On a proposal page it stands at the foot at the end, within the 18rem side column: at the start it lay over the wording, the Why and “Discussion”. A toast raised more than a second before the meeting’s item changes goes with the change, so “#H recorded as …” is not left over the next item. No pointer events, `--ink` ground, `--paper` text, `--r-2`, short enough to read in 6 s, which is how long it stays, `role="status"`. Copy confirmations say what was copied (“Link copied.”). Every toast is a sentence and ends with a full stop. Below 64rem it stands at the foot, above the bottom navigation and the meeting bar where those are there, and above the floating Contents button and change arrows; on a page that keeps an action bar or a comment box at its foot (the proposal page, the text with a comment box open) it is at the top, centred under the top bar, so that it never covers either. Raised inside a sheet or the editor it takes `.is-top`, centred under the top bar at every width, because the bottom edge there is the footer: “Filed as #4.”.

A `.notice` that holds a button centres the words and the button on each other.

**Empty `.empty`**: a serif sentence in `--t-title` `--ink-2`, one sans line, optionally one
button. Left-aligned at the top of the content area, not centred on the screen, no illustration.

**Comment**: author as supplied by the snapshot in sans 600, relative time in `--ink-3` (with the full
date in `title`), then the body in the sans at `--t-body`, measure 60ch; a quoted passage is
serif italic with a 2 px `--line-strong` left rule. Separate comments with space. In the text, the words somebody commented on carry a 2 px dotted underline in `--ink-3` (a wavy one read as a spelling mistake).

## 8. Screens

Each screen has one job and at most one primary action per active layer. Layouts are in `design.html` for Proposals,
Combined and Proposal; build the others from the same parts.
The adopted-text view carries a quiet context label using `.label`: “Adopted text”. Keep navigation names.
Combined adds a brief persistent `.meta` explanation that selections and blank choices explore
wording, not votes or adopted changes; a clean text combination is not a ruling on compatibility
or admissibility. Show this in all its reading views without adding a warning panel.


**Proposals `#/<set>`** — job: decide what to look at. Display title is the organization's
name; under it one line of counts (“15 proposals · 6 recommended · 2 conflicts · 3 not recommended”; the first counts what the filters list, and the last, under “All” only, is a link to “Decided” for what “All” leaves out). A toolbar:
once the set has an earlier cycle, a “Cycle” `<select>` first (the current one, marked “(current)”, then earlier ones, newest first;
counts, filters and rows follow it, and an earlier cycle's closed rows say “closed with the cycle” in their meta line), then the
status filter as chips you toggle (“All 15”, “Awaiting decision”, then the reader's views “Mine”, “Next call”, “Decided” and “Updated” while each counts at least one, and “Withdrawn” once there is one; no chip per configured status, #148; the chips wrap, and below 48rem they are one `.scroll-x` row that opens with the current one in view; people with a role in the set also get “Not yet taken up”, the proposals with suggested wording nobody has taken up, shown only while it counts at least one), a search
field filtering title, id, proposer and wording as you type (it selects its text on focus, so typing replaces it; an id typed in full finds that proposal and its amendments; an empty narrowed search offers a plain “Search all proposals” button; the “Showing N of M” line names what it counts), the section/plank filter (a compact searchable
picker; below 48rem its value wraps rather than being cut off), then the actions as one group of plain buttons (`.btn.is-plain`, all alike) that wraps whole and never interleaves with the filters; the search takes the free width, so when the group fits beside it the group ends at the right edge (“Print” holds the room of “Print N selected”, so a tick rewraps nothing, and its word stops short of the edge by that room):
“Select recommended” (the chair's or an admin's, as “Set report order”; disabled with a reason when `0` open proposals are in the package), “Committee ranking”, “Set report order”, “Print”, and
“New proposal” (kept compact on `< 48rem` so rows stay visible above `.tray`) for people allowed to propose.
The chair's “Start meeting” is not a filter: from 48rem it stands at the far end of the filters' line, apart from the last chip.
While a proposal is on an earlier text, the chair's and an admin's “Update all N proposals on an earlier text” (outlined, with one `.meta` sentence of explanation beside it, below it when narrow) is the toolbar's last row, never among the actions; Reports shows its “Update all recommended proposals” the same way. Signed-out viewers instead see “Sign in to
propose”; signed-in people without proposing rights see neither. This entry remains available
when there are no proposals. It opens the document/section chooser, including “Add a new
section/plank”, then the same Editor sheet; highlight-to-edit stays a shortcut.
Above the rows, when the record has an event, one quiet `no-print` line “Latest recorded · #id title · what happened, date” links to the item the committee last acted on (derived from the record). Under “Decided” each date group has one plain copy button, “Copy for the minutes” for a person with a role (“Copy short list” for others, and while the list is narrowed), and a toast says it was copied: a line added above the list moved the rows. Beside decided days, one with only a hold-over or the like has its heading, at 0.
A row names the one it conflicts with (“conflicts with #4.2”, a link) or counts several; where every row under an article heading shares a passage, one `.meta` line under the heading says it (“All change the same section.”) and the rows drop their own.
Then the grouped rows. Then the tray. Empty filter result: `.empty` with “Clear filters”, and the offer to search everything under it, with the other buttons.
The tray's action (“Read in context” / “Combine N proposals”) remains the screen's only gold primary button; New proposal does not compete with it.

**Combined `#/<set>/combine`** — job: read the rules as they would be. The signature screen.

```
≥ 78rem viewport (document container ≥ 52rem)
┌ rail 18rem ───────┬ document ─────────────────────────────┬ margin 15rem ┐
│ ▸ CONTENTS        │ [Redline|Clean|Changes]    Share Export│              │
│ VOTE NEEDED ▸ […] │ Jump to conflict in Article V          │              │
│ SELECTION      3  │                                        │              │
│ ☑ #2  Title…      │                                        │              │
│ ☑ #4.2 Title…     │                                        │              │
│ ☐ #7  Title… ⚠    │ Article V                              │              │
│ …                 │ §2  Text text ~~old~~ __new__ text…    │ #4.2 Raise…  │
│                   │                                        │ J. Rivera    │
│                   │ ▚ These proposals change the same text │              │
│                   │                                        │              │
└───────────────────┴────────────────────────────────────────┴──────────────┘
```

- The rail starts with the Text screen's Contents list, grouped by document in a multi-document set. It starts closed, one line, so the
  proposals' checkboxes are on screen when Combined opens: switching them is what the screen is for (decided 2026-12-26). A jump lands on the
  heading or on the change that edits or deletes it. If the current view omits the target, switch to Redline.
  Below Contents, show every proposal as a compact row (check, id, the whole title wrapped, status as a dot-less
  word in `--ink-2`), grouped “Selected” first then “Not selected”; a filter field at the top
  when there are more than 12, narrowing both groups. Above the list, the procedure summary as one line that opens; pinned at the bottom, what is combining and any warnings. The foot is shown whole:
  when it is too tall for the rail, the list keeps 35rem (about 20rem of rows) and the rail scrolls as one. A “Depends on” or “Goes with” line is one line in the rail, the whole of it in its `title`; in the phone's sheet it wraps. What a selected proposal names that is not selected is one `.notice` beside the competing-versions warning, a sentence for each (“#4’s Depends on line names #7 (still to decide), which is not selected.”, “#4 goes with #9 (recommended), which is not selected.”) and one **Add it** or **Add them**, absent when none can be selected; the state word is then “Combined”, not “Combined cleanly”. A rail or its list fades at the foot while there is more below.
  Convention vote guidance is labelled “Vote needed to adopt”, never an unqualified “Required vote”. Its one line is the heading and the `label` as a chip; where the changed documents' rules differ, one chip for each rule, strictest first, its `title` “<document>: <detail, else label>”. Opened, it names the articles, then gives the configured rule `detail` as text; where the rules differ, each document is listed with its places and its rule.
  Its detail states the denominator and governing-rule basis, including action-dependent alternatives.
- Opened with one proposal (“Read in context”; not when opened presenting) the view is Redline, scrolled to the first change; otherwise it opens on “Changes only”, with each passage under its article and section headings (every “Changes only” view prints them, once for consecutive passages under the same ones; scrolling to a change keeps them on screen). The “Vote needed to adopt” guidance, opened, first names the articles it answers for (“For the changes to Art. VII”; under an exceptional rule, only the articles that call for it).
- A segmented control directly in a `.toolbar` wraps its options onto a second line when large text leaves no
  room (#118); one in a `.scroll-x` strip scrolls instead.
- Above the document, one sticky toolbar: the view segmented control on the left; on the
  right Share (copies the URL, toast), Export (popover menu: Markdown, Copy as plain text,
  Print; when conflicts disable the merged-text items, one `.meta` line above them states why and all three are disabled; the Notice lives in Reports), Present. Under it one summary line: the word-count chip (omitted while any
  conflict remains: there is no merged text to count). With hard conflicts, replace the
  combined-state chip and count with one button, e.g. “Jump to conflict in Article XI” or
  “3 conflicts · Jump to first in Article XI”. Use the document title when no heading applies.
  Activation scrolls to and focuses the first conflict, clear of the sticky toolbar.
  With no conflicts, retain the combined-state chip.
- Adjacent insertions at the same base line use plain words and the document `title` (“In Bylaws,
  #2 is placed before #9”), show “Swap order” only when selection order governs the tie, and
  toggle back on a second click.
- Document container < 52rem (viewport 48–78rem): the margin folds into the document (notes above hunks; below 48rem, after them). < 48rem: the rail becomes
  a sheet (Contents, then the selection) opened by a “Selection · 3” button fixed at the bottom left above the nav, main content
  pads below to clear floating `.sel-btn` and `.jumper` controls above `--nav-h`, and the
  warnings repeat above the document because the rail is closed in the sheet; the
  toolbar keeps the segmented control and collapses the actions into one “⋯” popover.
- A change-jumper at the bottom right (`↑ 3 / 12 ↓`, also `p`/`n` keys, named in the buttons' `title` tooltips: “Previous change (p)” / “Next change (n)”) in all layouts. With no margin column (48rem to 80rem) it stands upright in the right gutter, off the text.
- The `.empty` state reads “Nothing selected yet” and offers “Load recommended proposals” using the Proposals “Select recommended” rule. When no eligible open proposal is in a package status, disable the action and show the reason in a `.meta` line.
- Present mode has no top bar and draws the text, headings and conflicts 1.4 times as large, 1.25 times the measure wide, on screen only.

**Proposal `#/<set>/p/<id>`** — job: understand and act on one proposal.
- Header: quiet `.meta` back link (“← Proposals”, no resting gold underline), the id large in
  the sans beside the title in `--t-display`, the status chip, then a meta line (proposer · location · procedure · relations).
  In the line under the title a dot stands between two facts and never at the end or the start of a line: each is drawn in the gap before
  its fact, and the one before a line's first fact is clipped away (`.head .facts`).
- Directly below the header on phone and desktop, place “Proposed wording” and “Redline”
  in an adjacent view switch. Default to proposed wording, with each affected passage in
  serif under its governing heading. Label a wholly deleted passage as removed. A sentence struck while the rest
  stays is a `.meta` line under the passage, “Strikes: “…””.
  Keep unresolved blanks visible in both views.
- Two columns at ≥ 64rem: main (wording or redline, justification/problems/notes, blanks,
  amendments, alternatives, comments) and a 18rem aside that
  stays in view (and scrolls by itself where it is taller than the window) holding two zones (`.zone`) and the status history as a small timeline. **Stage
  and decision** opens with the stage in plain words (`.stage`: draft, vote open, or the
  decision with its count) and holds only the next lifecycle step the person may record. **Take
  part and read** holds Read in context (or Add to combination), Comment and Amend in view (Edit in Amend's place for the author of an undecided proposal; Suggest wording in Amend's place for a person who may only suggest; the chair's Competing versions when there is something to tick; and Add my name when it is the gold button), and one plain **More**
  button (a `.menu` popover) for the rest; a lone extra action is a button of its own. The step's choices keep their
  own width and start at the left edge, in the note too, so that a result arriving while one is pressed puts neither “Fold in” nor
  “Reopen”, which stand at the far end, under the pointer. Below 64rem the aside's buttons become a sticky bottom bar with the primary action,
  Read in context and a “⋯” for the rest (on a phone a strip on the tabs, edge to edge); the stage line stays in the page, directly above the bar at the foot.
- A header's meta line adds “Revised <date>” once the wording has changed; “Origin:” is its
  own `.meta` line under it. A decision chip adds “· by consensus”, “· without objection” and
  “as amended”; counts show, names never (the roll call lives in the history, under “Roll call”).
- Primary action depends on role and state: a member's is “Comment”. While the chair can take a decision in “Stage and
  decision” (the vote can be opened, or is open), the chair's “Comment” is a quiet `.btn`, in the aside and in the bar below 64rem:
  gold says “this is the thing to do here”, and for the chair that is the decision, which has no expected outcome (below). For
  everyone, `.is-primary` moves to “Post comment” while the comment field has text, and “Add my name” takes it for a member who
  has not signed. Only one button on the active layer is gold (an open modal `<dialog>` such as Set status styles its own submit
  action `.is-primary`). Actions a role cannot take are absent, not disabled.
- Below 64rem, at every height, the action bar is hidden while a field on the page has the focus, the comment box included (it must be the
  bar that directly follows `.proposal`), and stops being sticky while there are words in the comment box or the box is where the bar would
  stand (`.action-bar.typing`), so “Post comment” is never under it; then it goes back to the bottom of the viewport (#148). On a phone the “Withdrawn.” toast
  is at the top of the screen, so it never covers the bar's “Read in context”.
- A non-voting member or an alternate sees one `.meta` line under the proposal's head: “You can comment, but your role does not include voting.”
  A proposal page has no vote button for anyone, so the line says why a member who looks for one finds none.
- Amendments and alternatives are rows (the same `.row`, as `.no-check`: no check column) with
  their decision chips. A section with nothing in it is absent.
- The redline retains its “against #M / against the adopted text” comparison where applicable and shows
  the changed passages only (“Changes only”), preceded by each hunk's
  article/section heading context, omitting self-attribution (`#id` + title of this proposal)
  from its own margin note, and omitting a separate `Blanks` list when every blank already
  renders beside its hunk.
- A destructive action (Withdraw) asks first, in a dialog. A finished write says so in a toast; a
  failed one shows a `.notice` under the header.
- Justification, problems and notes are the proposer's argument, not rule text: sans,
  `--t-body`, measure 60ch. Only the text being changed is serif.
- **The decision is the committee's, and the chair's step records it** (SPEC §5, decided 2026-12-24; #182). One component, `NoteChair.svelte`, in the
  proposal's note, in each amendment's row there and at the top of the stage zone: a `role="group"` named “Decision” between two `--line` hairlines,
  opened for the chair by a `.meta` “Chair”. It shows one thing at a time:
  - Vote not open: “Open the vote”, “Hold over” and “Record the result”, both `.btn`, (never below a standing decision), and one `.meta` line on what opening does.
  - Vote open: one button per outcome in the set's own words, then “Hold over” and plain “Close the vote” on their own line. An outcome replaces them with its
    form: “Decided on” and “Decided at or by”, the outcome in bold with “How did the committee decide?”, “Without objection” and “By consensus”, then “or counted:”
    with Yes, No and Abstain in a `.trio` and “Record count”, and plain “Back”.
  - Decided: plain “Correct the record” when there is a count; then, beside it and all at the far end of the row, “Fold in” where it applies and plain “Reopen”; Reopen and Correct are told apart by their tooltips.
    A corrected count that turns the result round shows a `.notice` that takes focus, and the button reads “Correct the count anyway”; only a press of it sends (the placement sheet does the same).
  - “Decided on” starts as today and “Decided at or by” empty; on the day a result was recorded in this visit, plain “Same as the last one: <manner>, <name>” fills the name and moves to the manner. “Close the vote” straight after a Reopen starts its reason with the reopening’s, to edit.
  - Waiting on an amendment: one sentence that links to its row, and no button.
  **No gold in the step:** several notes are open at once, and no outcome is the expected one. A button that records or moves the question forward is `.btn`; one that only opens
  a remedy's form, and “Back”, is `.btn is-plain`. Problems are `.error` under their field; a refusal is one `.notice` under the step and keeps what was typed. When the pressed button
  goes away, focus goes to the step. “Set status” (statuses that decide nothing) keeps its dialog. In a meeting the current item's step is in the bar instead (Text, below). The latest
  decision is shown at the top of the aside as a block: the chip with its vote, then
  “Recorded by M. Chen, chair · 9 Nov 2026”, and “Show the roll call” when there is one.
  Each substantive decision also offers “View decided wording”, resolving its preserved revision
  and blank data, not the current revision. A decision with no bound revision (history imported or restored without it, SPEC §5) says “Exact wording not recorded”.
  As built (#10 slice 2): the button sits on each history entry that has a binding; the stage card has only “View wording being voted on”
  (while the vote is open and the page can tell that wording is still the one before the committee: not after a fold). It opens a wide
  sheet titled “Wording decided <date>” with the bound redline against the base it was written on and the
  bound blanks listed unfilled (never the reader's picks); “Exact wording unavailable” when the snapshot could
  not resolve it. A reconsideration entry is not a decision and carries neither the button nor the note.
  **Placement votes and corrected counts (#63).** For the chair, on a recommendation in the package, “Record a placement vote”
  (under **More**) opens a sheet: Question as put, a `.seg` for where the item goes if it carried (Main report / If time permits /
  Removed from the report), a `.seg` Result (Carried / Did not carry, no default), the date, note and ballot fields, and the
  manner `.seg` (By consensus / Count / Roll call / Without objection), count and roll call, then the date (fields in the order a recorder speaks: what, how it was decided, the count, when). The
  date is checked before it is sent (`min` 2000-01-01, `max` today): a date outside that names its field with a `.error` under it, and the Worker's
  `bad-date` refusal says the same if a device clock disagrees. The footer carries one `.meta` line, tied to the button with `aria-describedby`,
  naming the first thing that keeps “Record placement vote” off. One standing line (a `consequence` hint) says yes is for the motion as put and the result is stated,
  never worked out from the count. A **Placement** `.timeline` before Wording lists each vote. Each history entry with a count
  lists its corrections (“Count corrected to 8 yes, 3 no, 1 abstain · reason · source · by · when”) under the original count,
  and for the chair a quiet “Correct the count” on a placement vote opens a sheet with Count / Roll call, Reason and Source (both required) and the
  date. Each sheet has one gold button; a stale write keeps the draft and says someone recorded a change first.
  **Wording timeline and Try out a wording (#45).** Below History, a `.timeline` named by its visible “Wording” label lists each
  consideration, agreed wording (“Wording agreed · revision N → M”, with by, date and note as `.meta`) and release;
  each consideration and agreement has “View wording” (a release has none) and an agreement also “View earlier wording”, with the revision in its accessible name. “Try out a wording”
  opens the editor sheet in `agree` mode: the item's own wording to type over, the selected changes for comparison only, no
  explanation, and, for the chair on an undecided item, the title and a “Committee agreement” fieldset (note, date) with one gold “Record agreed
  wording”. Anyone else, and anyone on a decided item, gets “Done” and nothing to record.
  Under the step the stage zone shows the set's configured recommendation rule in one `.help.is-state` line while the vote is open or once it is decided, and nothing when none is
  configured. New term lists both committee rules and, where one is not configured, RONR’s default, labelled “Robert’s Rules default, if your bylaws adopt it”
  (SPEC §5). Quorum varies by organization and body: no fixed fraction or inferred quorum indicator. The recorder enters the outcome; a count never selects it.
  On an amendment's page the proposal's step can stand under the amendment's own (SPEC §5), headed “#7 as amended”, “#7, unchanged” or “#7, reworded”,
  #7 a link, in the `.stage` line's voice (sans 600, `--t-body`), not a serif heading.
- **Draft, vote open, decided** (SPEC §5; decided 2026-11-14, reworded 2026-12-24, #182). On an unlocked draft the
  author sees Edit and Withdraw. While the vote is open they are absent and the stage line says “Vote open: the author cannot edit it; the chair can
  record agreed wording, or a member can propose an amendment.” Amend remains available. “Close the vote” asks why, and the history keeps the wording
  that was being voted on. Once decided, Edit and Withdraw stay absent and the way back is “Reopen”, which asks why.
  Where opening a vote or reopening also reopens a decision above, a `.meta` line says so before the button: “Taking this up reopens #1, which is decided.”
  The Reopen form adds, per reopened decision, “Reopening #1 drops its placement vote (…), …. Record what still applies again after the new decision.”
  A withdrawn proposal shows “Restore” to its author and the chair; restoration does not bypass a
  remaining lock. A revised proposal shows “Revised 9 Nov” in its meta line, linking to the history.
- **Aside in two zones** (SPEC §8, decided 2026-11-19; #10). First “Stage and decision”: the current
  stage in plain words and the chair's step, nothing else. Then “Take
  part and read”: Read in context (or Add to combination), Amend, Comment (the chair's Competing versions, and Add my name when it is the gold button), then
  **More**, or the one extra action as its own button. More holds everything
  rarer (Set status, placement vote, agreed wording, Edit, Withdraw or Restore); a withdrawal is
  in `--danger` inside the menu.
- **Origin line.** A carried-over proposal shows its `origin` (“Proposal 10, 2024 report”)
  as the first item of its meta line, on its page and in its row. When the old proposal is in the record the page links it
  instead: “Carried forward from #X (2027): Failed. 3 comments on #X (2027)” A closed proposal's chip is its outcome, plain, with “Committee: Recommended · …” as a line beside it.
- **Condition line** `.depends`. A proposal with a `condition` shows it directly under the title, in
  serif, upright, in `--ink`, the label in 600 (“Depends on: Only if #16 does not pass”), on its page, in its
  row's meta line (on a line of its own), in Combined's selected list and margin note, and on a passage idea's page.
- **Goes with line.** What a proposal goes with is drawn as the condition line is (`.depends`), straight after it: the label “Goes with” in
  600 with no colon, then the numbers, each linked and followed by where it stands (“Goes with #4 (recommended) and #7 (still to decide)”).
  It is on the proposal, in its row, in Combined's selected list and margin note, and in the Report and Notice. Under the list's **Goes with**
  filter each group has its numbers as its heading, and a row whose companions are all listed there drops the line. The proposal's “⋯”
  (or **More**) holds **Goes with**, never as the bar's one button; its sheet names everyone who will end up together before Save.
- **Minority report** (when the set allows them). On the minority proposal: a `.label`
  “Minority report on #4” above the title; in the aside a Signers block listing names, then
  “Needs 2 more signers” in `--warn` while short of the minimum, and an “Add my name” button for a
  member who has not signed (primary for that member until they sign). On the committee's
  proposal: a line under the meta, “A minority report has been filed: #12”. In lists the
  row's meta line begins “Minority report on #4”. One on a proposal's own decision is labelled “Minority report: the signers ask
  that this proposal be adopted.” (in lists “Minority report asking for adoption”), and no pointer line is shown. No special colour. The declare sheet starts with who wrote the proposal
  (“Alex Writer wrote #2.”), unless names are hidden. **Write a minority report** is a sheet: the decision answered, a radio group
  “What do the signers ask for?” (Keep the text as it is, Other wording, Adopt #X), then the title and the set's headings; File the report is primary, and the other two answers lead on with Continue.
- **Assign to…** (chair, when no one on the committee is the author). A sheet with the proposal in its title and one list of the set's members and chair.
  It says “Reading the committee’s list…” until the list is there.
- **Committee ranking.** Show named ranks, median, mean and Would leave out in a table stacked below 40rem. My ranking shares the order list with a Would leave out divider. Sort by committee ranking fills the report order draft; the line saying why it is off sits a small space below it.
- **Report order.** On Proposals, the chair's toolbar has “Set report order”: the package
  becomes a numbered list with a drag handle icon and move up/down buttons per row (both; the
  buttons are the keyboard path; the whole row drags), with Save (primary) and Cancel. Others see the package in
  that order with its number in the id column's place when sorted by “Report order”.

**Text `#/<set>/text[/<doc>]`** — job: read the rules, see what would change them, and change a
sentence (decided 2026-12-24; #180). A rail with the table of contents (every article's sections
rendered inside native `<details>` / `<summary>`, auto-opening the scrolled article while letting any
other article's sections open in place for a 1-click jump; the current heading marked with the gold
bar as you scroll (the section being typed in while its field has the keyboard), by scroll position against the same landing line a jump uses, not
`IntersectionObserver`; “· N open” beside an article with open proposals, “· N decided” or “· N held over” where none is open; the rail and the phone's sheet begin with the document's name: a segmented control with short names for 2 to 4 documents, a select for 5 or more), the `.doc` with every open
proposal redlined in place, and a note in the margin beside each changed passage (15rem, and up to 20rem where the text's measure
leaves room: it does at 1440 px and not at 1280 px). A note is a
hairline `--line` card on `--surface` with `--r-2`. Folded, its head is author, `#id` in mono and the
title, and in the wide margin it draws no border or ground until hovered, like a note on Combined (below the margin
breakpoint it stays boxed, to stand apart from the rule text around it); open, it holds, in order, the reason, what it competes with and the other facts, its comments and the comment field, then one row of
actions under a `--line` hairline, then the chair's step. The row is “Comment” and “Change the wording” (“Suggest wording” for someone who can only suggest), both `.btn`, which grow to fill
their line (one line each in a 15rem note), and at its end (alone on its line only while a comment is being written and nothing else is offered) a plain “…” icon button (“More for #id”) whose `.menu` holds “Show only this”
(“Show all” while it is the only one shown), “Hide in the text” (“Show in the text”), “Open proposal” and “Withdraw proposal” in `--danger` (“Withdraw on
its page” where something goes with it). A reader with neither button has no “…”: the same items are plain buttons in the row. A step
that ends the card, or stands over the amendments' hairline, draws no line under itself. Plain buttons start on the text’s own edge. A long reason is cut at six lines, with “More” to read it, so the buttons stay in view and an open note leaves no long gap in the text. Only an open note takes height; beside a tall stack of notes the paragraph stays in view (sticky, wide screens at least 40rem high, never in print; one taller than the window pins with its last lines in view).
Its head carries a chip once there is something to say: “Vote open”, “Held over” or the decision. Open, the same is said in `.meta` lines to everyone, and the chair's step
follows (#182). Each amendment is a row in its proposal's note, never a card: `#id`, chip, its words as a redline, its lines and its own step. A proposal decided against, or removed from the
report, is not drawn in the text but keeps its note, which says “Not shown in the text: the committee decided against it.” and has no “Show only this” or “Hide”.
Below the margin breakpoint notes sit under their paragraph. “Back to where you were” stands at the foot of the contents panel; below 48rem, where there is none, on a
  `--surface` strip pinned under the bar. Competing proposals show each version, under the paragraph and never inside it,
stacked under “N proposed versions · #A #B” (naming them: the notes beside it can include additions that are not versions) with `.conflict`. The text comes first. Under the title: one `.meta` status line
(#115); one toolbar line with the view switch, “With proposed changes” | “Adopted text only”, a plain “Report” link, “Start meeting”
for the chair and a plain “More” menu (it opens over the page and moves nothing; between 48 and 64rem a chair’s “Report” is in it, below 56rem everyone’s “Report” is, and from 48 to 56rem “Start meeting” is first in it too, which keeps the line to one row; several documents get one switch, a segmented control for 2–4 and a picker for 5 or more: at the head of the contents panel, or below 48rem above the title with short names); and one `.meta` line with the count of changes shown and the click-or-select hint. “Waiting for you” and “Since your
last visit” (plain links, #181) follow as `.above`, two lists sharing one `.meta` label column, one item to a row at `--t-small`: a
mention has a plain “Done” after its link; above five rows four show (“Yours” folds the same way, except that a row with Restore stays) and a plain “N more” button (`aria-expanded`, then “Show
fewer”) opens the rest in the same list; “Mark all as seen” is the last row. On a phone the label sits above its rows and “Done”,
“Mark all as seen” and “N more” sit at the right, clear of the floating “Contents” button. While any of the three lists shows, a plain “Contents” follows the view switch in the toolbar (on a phone it shares a row with “More”), and the floating button is hidden while that one is on screen and wherever it would lie over the lists. “Yours” (the reader's own proposals,
“no reason yet”, Restore) follows as a list of underlined links on one edge, 44 px tall on touch. Each of the three shows only when it has something to say; no panel. So
with nothing waiting there is no “Waiting for you” row. The one time it reads “Nothing is waiting for you.” (“…in this document”
with several) is the visit in which the person cleared its last line with “Done” or “Mark all as seen” (“Done.” until everything
it is made from has been read), and the group keeps the focus. A heading's “Copy link” and “Comment on this section” are behind one
plain “…” at the end of its line, at every width.

**The meeting** (SPEC §5; #183). “Start meeting” is a `.btn` beside “Report”, for the chair. `MeetingBar.svelte` is a `--paper` sheet with `--line-strong`, `--r-2` and `--shadow`, sticky above
the bottom edge (and the phone nav), so that at the end of the page it stands below the last paragraph. In reading order: the last result or hold-over (“Last recorded: #7, held over.”) with plain “Undo”; the counter “19 left · 2 decided” as a plain `.meta` button and “List of items” as `.btn`;
either opens the agenda below, scrolled to the current item, and the second reads “Close the list” while it is open (Escape closes it too). While it is open the list alone scrolls, under the counter and that button, and the rest of the bar is hidden (typed words are kept); statuses stand in one column, and a `.check` stands before each item that can be taken together with others; from two ticked, “Record for 3 items:” and the results stand under the list, in view while it scrolls, and the form they open takes the list’s place; the item in one sentence, what it amends before its title; “Also on this passage” with the others there, each a jump, as a `.meta` line where there are any; its step; then plain “Previous” (named “Previous item”), “Next: #7” as `.btn`, naming the item it goes to and absent when none is left, plain “End meeting”. One line from 1280 px, the item’s title giving way first (cut with an ellipsis, whole in its tooltip), wrapping below that; an open form takes lines of its own. From 48rem a count's three names stand beside their boxes on one line. Newly
  changed wording (“Wording changed today, 19:42.”) and the suggestions not answered share a line of their own.
It is at most 50dvh high and scrolls inside. The open list is at most 40dvh from 48rem. Its one gold button is “Next: #7”, once the current item is settled or there is none: until then the results are the step and nothing in the bar is gold. On the current item the change card's gold button is “Record as agreed wording”, and it comes first: the 3 px gold rule beside the current paragraph is the meeting's one mark in the text. The phone's “Contents” button and, on a phone, a page's toast stand above it,
and what is focused or typed in the text scrolls clear of it. After each move focus goes to the item's sentence, and after “Dismiss” to “Start meeting”. The list “For the minutes” stands under the title between two `--line` hairlines:
a plain list, “Copy for the minutes” as `.btn`, plain “Resume meeting”, “Dismiss” and “Open the report”. Neither prints. “Start meeting” over a list not yet copied asks first, on one `.toolbar` line above the list: “Start the meeting” as `.btn`, plain “Go back”.

A `:hover` ground is drawn only under `@media (hover: hover)`, so a tapped button does not stay shaded. “Back to where you were” goes when a meeting starts or ends, and its sticky strip covers the yellow item rule.

Everyone else in the committee reads one line in the top bar, its last row, on every screen of the set while a meeting is on (`MeetingNow.svelte`, SPEC §5): “Before the committee now:” (“Just decided:”, “Held over until 4 Feb 2027:”) and the item as a link, its result after it, or the numbers of several decided in one, each a link, at most two lines, then “Decided: 9 (4 today)” on the title's row. On a phone the count shares the row of
  “Before the committee now:”, and the title has the full width under it, two lines held so that the row does not
  change height. On a phone it is the one row of the bar that stays. It does not print.

**Typing on the text.** The paragraph becomes a plain serif field where it stands, with one `.meta`
line above it saying whose wording is being typed on. Under it, in the text column at every width, the card
“Your change”: old and new wording redlined (drawn only once they differ, and only the sentences that
changed, one paragraph to a run), what it competes with, the title with “Change” (and “N of 120 characters” from 100), one
optional “Why?” line, the gold “Propose” (or “Save”; the chair's “Record as agreed wording”, gold
when it is the only one), plain “Discard” and “Open in the full editor”, and one line saying who
will see it. Every paragraph has a “Change this paragraph” button, visually hidden until focused or,
after a tap, shown as “Change” with “Comment”; targets are at least 44 px on touch. Selecting words
opens the menu instead and starts no typing. Opening the field scrolls, if needed, so field and card
both show when they fit; typing never scrolls, and nothing is pinned or floating. On a phone the meeting bar is not pinned while the card is open, and below 50rem tall the field is at most 30dvh and scrolls inside, so the send button can be reached. Escape closes an open
margin note unless it holds typed text or an open menu.

On someone else's proposal the card's gold button names where the words go: “Suggest to” and the author (or
“the chair”), or “Propose as an amendment” once the committee is considering it. An alternate's or non-voting
member's change to adopted text has “Suggest”. A send never changes kind under the cursor: when the proposal's
state changes, the main button goes and a notice above the toolbar offers the other send as a plain button.
Suggestions are answered in the proposal's note: a redline of the words, then “Accept” and plain “Decline” for
its author (the chair, where no author is there to answer; one's own has “Withdraw” in place of “Decline”), “Ask the committee to decide”, “Withdraw” or “Leave it” for the suggester (SPEC §9; #181).

Selecting text offers “Change this” and “Comment” to everyone who may comment, and “Comment on #x” when the selection overlaps an open
proposal's changes (a choice when several do). Quoted comments belong to a specific proposal, so on
text no open proposal touches “Comment” opens a box under the paragraph, and the posted comment is a folding card there (#181). Every
selection popover and the Proposal action list lead with two actions; everything else sits under one
plain “More” menu (`popover`), never a third button; the chair's step stays outside it. Role
changes what shows first (SPEC §9; #119). There is no find-in-text field (decided 2026-11-14): the
whole document is on the page, so the browser's own Find works. Consecutive source sentences flow as
normal `<p>` paragraphs with `data-line` spans so a selection or click resolves exact source-line
ranges across sentence and paragraph boundaries (SPEC §4, §9; slice 10c). On `< 48rem`, main content
pads below to clear the floating `Contents` `.sel-btn` above `--nav-h`, and while that button shows it stands on a `--paper` strip with a hairline, so it never lies over words. Hanging section numbers are
not drawn (each organization numbers differently). A shareable link to one section is wanted: the
route form `#/<set>/text/<doc>?line=N` exists, and a copy-link control is a later small slice.

**Editor** (sheet/dialog) — job: change words safely. The line naming the document (and, for a new section, what it goes after) stays pinned at the top while the form scrolls; a new section’s heading field is set like its wording field and is as wide. A new proposal filed with its required reasons empty gets one `.notice` above the buttons (“No reasons given…”) with “Add reasons” (focuses the field) and “File anyway”; Propose is disabled while it shows, and typing in the required field withdraws it.
The quoted passage in serif on `--surface`; the edit area is a serif textarea at reading size
(people are writing rule text); the selected changes and the change review; title and
justification (sans fields); then a live redline preview of the motion (in a pane that scrolls on its own), so neither field sits out of sight below it. On a phone (below 48rem) the Title box stands right under the wording. Editing a proposal that is behind or no longer fits, the preview moves up under the wording, is drawn against the adopted text, and is headed by one line saying everything marked would change that text; footer: Cancel (plain) and “Propose” (primary),
with the permanent-record line in `--ink-2` above them. Validation errors appear at the field
and are summarized at the top with links. They appear on Save, not on first open; required fields
are marked quietly from the start. A new section is entered as a heading field and a wording field,
and “Make a blank” opens an inline card asking what is being chosen and for the options as separate
entries: no file syntax is typed (SPEC §9, decided 2026-11-19; #9).
“Add another change” reuses the document/section chooser for another passage or document in the
same set. Keep one title and explanation; review all changed passages grouped under document
headings before saving. Each document has one shared draft, including when a passage is revisited.
Save produces one coherent text revision; a stale save keeps the entire draft and shows what changed.
**Replace throughout**, seldom needed, is the plain button at the end of that row, and opens a card of the same kind, one of the two at a time: **Find** and
**Replace with** one-line fields, an **Ignore capitals** tick, **Find** and **Cancel**, a count, then `.tick-row`s under
their headings (the hit struck and what replaces it inserted, as in a redline; in `<mark>` where it cannot be ticked or nothing replaces it, a row that cannot be ticked saying why) in a pane that scrolls on its own, and
**Replace N places** under it. With **Replace with** empty the rows are plain buttons that open their passage. After
replacing the card closes and a `p.help.is-state` line says what was done, with a plain **Undo** that takes focus.

**In place (Text)** (SPEC §9, decided 2026-11-29; #25). Over several paragraphs, from “Change
this” or from “Open in the full editor”, Text
opens the same editor in the document column where the selected paragraphs sat, not in a sheet: a
`--surface` panel with a `--line-strong` hairline and `--r-2` radius, its title as a `.label` with a
Close icon button, then the wording field, the preview directly under it, the selected changes, and
the rest in the sheet's order, with the footer at the end of the panel rather than pinned. The
quoted current wording is not repeated: the preview's struck text shows it. Escape and Cancel
restore the paragraphs and focus the first one. While it is open the selection menu, the document
switch, New proposal and the floating Contents button are hidden. Pasting into a rule-text field
takes plain text only and says so under the field when it changed something.
Keep current/editable wording, preview, title and every required template field visible initially.
Optional explanation sections and blank controls use labelled native `<details>` / `<summary>`,
not a separate wizard. Open existing optional content and controls for blanks used by the draft;
validation opens sections with errors. Collapsing a section never discards its content.
Every configured section remains available; working ids stay automatic, with no Id field.
Cancel, Close and Escape on typed wording ask “Discard what you typed?” (Discard wording / Keep editing) before closing.
**Working passage** (#43; SPEC §9). Below the passages (the field to type in comes first: 2026-12-25, two people on a phone never reached it) a **Proposed changes to this passage** fieldset lists the proposals that change
it as compact rows (checkbox, `#id`, title, status; “The wording you are writing on” for the target and “Included with #x” for its ancestors; “No longer fits the adopted text. It has to be fitted to it first.” on a disabled row), with **Select all** and **Clear** (Clear unticks and keeps blank picks and order); with none it says “No
other proposal changes this passage.”. When a ticked proposal contributes, the passage gains a **Selected changes** `details`
holding Redline with Combined's conflict block, whose heading says what is left (“Choose a version or reword it”, “Reconciled here:
…”, “Reconciled in your wording”) and a **Wording for this passage** radio group (one radio per side, plus “Keep the current wording”
unless a side is already the current wording). A conflict summary lists each conflict with a **Go to** button and one polite status
line (“N conflicts to reconcile”, “All conflicts reconciled.”). When the selection changes under typed wording, a quiet notice offers
**Use the selected changes’ wording** (asks “Replace what you typed with the selected changes’ wording?” with **Replace my wording** / **Keep editing**, as Cancel does, before dropping typed wording) and **Keep my wording**. All of it uses the existing row, check, chip and field styles, wraps at
360 px and reaches 44 px targets.
Above the preview, **In this proposal** names the target in one plain sentence and, when there are two or more word-level changes (or one
is already filed), lists them with **Include in this proposal** checkboxes and “Filed as #N” on those already filed; the preview is
headed “Preview of this proposal”. While suggested wording is written nothing is filed, so the two headings read **In this wording** and “Preview of this wording”. An Edit shows the target sentence only: it replaces the whole revision, so no change is left out. After a filing that left changes out, a status line reads “Filed as #N.” with **Go to #N**.
**Cited elsewhere** `.cited` (#201): under it, and under the wording on a proposal page, a native `<details>` whose summary is “Cited in 3 other places”
(“Art. IV §7: cited in 1 other place” with several passages open). Rows are the place and the citing sentence; the page links the place, the editor
adds a plain **Add another change** instead. Over 20 rows, a plain **Show all N**. No explanation inside, no colour or count elsewhere, not printed; nothing at all when nothing cites the passage. On Text the same `.cited` is in an open note, folded, and under a heading when its “…” menu asks for it, open, with a plain **Close**.

**Admin `#/<set>/admin`** — chair and instance-admin controls in one calm column, in two parts by role (SPEC §8, decided
2026-11-19; #22, #24): **Committee** (the people, committee settings, configuration check) and
**Instance** (the rest), each shown only to those whose role allows it, with sections
separated by `--s-7` and `--t-title` headings. A `.rail` beside the column lists the sections this person has, grouped by part; below
48rem it is a sheet opened by a “Sections” `.sel-btn`. A section's result is written under it and scrolled into view: a refusal as a
`.notice`, a success also in a toast (except People, whose line under the table is enough). In-place “Sign in” checks `/api/whoami` (`SPEC.md`
§10). Sections cover:
- **Header of the instance page `#/admin`:** the mark, a link back to the last set opened (“Document sets” when none), Theme, Help and the account menu, so the page is never a dead end (#148).
- **Set up from a PDF `#/admin/setup`** (`SPEC.md` §15): the instance page's header; the file field alone until a PDF is read, then **Start over**, the set's fields in one row that wraps, a `.seg` (Headings / All text), and each document under a hairline with its fields and its lines: a `<select>` in a 9rem column, the words in the serif beside it, indented by level, struck when left out. Then **To check**, **Left out**, and one gold **Create** with the reason it is off beside it. On a phone each select stands over its words.
- **Configuration check:** a missing committee quorum rule reads “Note:” (New term shows the Robert's Rules default, and nothing is wrong); a missing recommendation rule stays “Warning:”. “Find people who cannot sign in” and “Check sign-in list” show a refusal (for example, the Cloudflare Access connection not being set up) in their own section, beside the buttons pressed.
- **Members & sign-in list check:** rows with name, a plain-worded role label and what it permits (never the
  bare `chair` / `member` / `alternate` / `nonvoting` tokens; instance admin named separately), with the role on the row and
  the rarer actions (rename, change address, admin, remove behind a confirmation) under a “More” disclosure named for the person (an email is typed only to add a person), synchronized with the Cloudflare Access sign-in list;
  at < 40rem the table becomes stacked rows.
  A row whose address is not on the sign-in list says "Cannot sign in" in `--danger` text beside the name, with **Add address again** as the row's repair.
- **Committee settings:** cycle, the adopting meeting name and date, and the quorum and recommendation rules (rule, detail, and the basis it comes from), in a
  fieldset per rule; an admin edits and saves; a chair sees the same fields read-only, except the date of the adopting meeting where one is set, which they edit and save with **Save the date**; the statuses follow as a
  read-only list with each one's meaning in words.
- **Visibility:** three radios under “Who can read”, each with a line saying what it does; `redacted` states what is hidden and what remains.
- **Adopted document & config import:** upload or update the set's `config.yml` and canonical
  `texts/*.md` documents (`SPEC.md` §4, §15). The config alone is accepted when the documents are unchanged (#24).
- **Seed YAML import:** atomic batch import of a seed file (`SPEC.md` §12) with inline validation
  errors before anything is written.
- **Delete a set** (instance page only, #157): a chosen set, a backup reminder in `.help`, and a `.btn.is-danger` “Delete…” that opens a Sheet
  naming the set and its proposal count and asking for its id to be typed; the confirming `.btn.is-danger` stays off until it matches.
  A refusal, or a step that answers one (people cleared first), is written under the section in plain words.
- **New term** (`SPEC.md` §11, §19): a numbered `<ol>`, each step opening after the preceding step's “Done: …” line.
  1. Download a restore-point backup.
  2. Import or mark each published document unchanged.
  3. Set the next cycle and convention, then close the open proposals. The list groups them under Recommended, If time permits,
     Removed from the report, Held or undecided, and Amendments. Rows show number, title, standing decision and position against the
     new text, a Carry | Close `Seg` when eligible, an outcome input with a `datalist`, and optional Passed first status.
     **Close the cycle…** uses `.btn.is-danger` and a Sheet naming the counts.
  4. Download the cycle ZIP before clearing roles. Its help says to keep it private and outside Cloudflare.
  5. Clear roles with a danger button and Sheet. Held sign-in removals use the People confirmation and check controls.
  6. List the current rules and their bases as read-only text, link to Committee settings, and link to People to add the chair.
- **Backup export & restore (`.json`):** 1-click download of a complete versioned `.json` instance
  backup and validated atomic restore (`SPEC.md` §7, §11). The chosen file's date and counts show before the tick. People who would gain rights are named in a Sheet
  whose danger button says “Restore and give these rights”. Cancel stands beside the running button.
- **Admin log** (`SPEC.md` §10): the last section, admins only, closed in a `<details>` until opened. A table of when, who, what, to whom, set and detail,
  newest first, stacked into labelled lines below 40rem, with roles, settings and documents in words. **Show earlier** adds older rows and moves focus to the
  first of them; if the row it reads back from has been dropped by age, the newest rows replace the list and focus goes to the first.
Destructive actions use `.btn.is-danger` and always confirm in a `<dialog>`.
Chairs and admins see one `.meta` line with the software version (the first 12 characters, in `--mono`) and its date,
to quote when asking for help.

**Reports** (`#/<set>/reports`, SPEC §8 item 6, built in #26; editions and compare are #13). Always in the navigation.
An `h1` “<set>: Reports”, then the quiet line “Live draft from the current record — not a published edition.” (it prints too); once an edition is published this year the line links to the latest edition (the link does not print).
**Where things stand** comes next, for everyone, on screen only (#182): plain sentences, no heading, box or colour.
Print drops it and every other working line, and the print-only `h1` names what is printed (“<set>: Committee Report”) in place of that view’s `h2`.
The first counts what is in the report by status, what is still to decide, amendments counted apart (and how many with the vote open) and what is held over until when.
The second says what stops publication, the third what leaves the text unsettled; each number links to its note in the text (one on an earlier text, to its page).
With nothing recommended, the `.empty` block stands here instead: “No proposal is recommended yet.”, that the report fills
in as the chair records decisions and which statuses recommend, and “Go to proposals”. The publish and download buttons follow it. With an illustrative selection shown, the one line
“Nothing is in the report yet. It fills in as the chair records decisions.” stays instead.
Both are followed by “Last published: <title>” when there is an edition, with its year in brackets when it is an earlier year’s.
Below “Published editions” (this year’s), an `h2` “Previous years” has one lead line, then an `h3` and a list per year.
An edition of an earlier year opens with a `.notice.is-info` under its heading that says it is not what was adopted; it prints.
A toolbar holds a `Seg` “Document” (Report | Notice) and Print. The Report lists each package proposal with its status chip and vote,
then the change as a redline; minority reports follow the entries under an `h2` “Minority reports”, then “Not recommended” and “Held over”. When the package holds items carried to be ratified (passed first, SPEC §5) as well as new ones,
both views list it in two parts, each an `h2` before its first item: the passed-first items under their status label (“To ratify”), then
“New proposals”; with only one kind, no part heading. A passed-first proposal's page says “Passed first in <cycle>: up for ratification as
it stands, so its wording cannot change.” as a `.meta` line under its origin, and offers **Re-file as a new first-passage proposal** in
place of Edit, Amend and Try out a wording. The Notice lists each with its procedure chip, **the amendment stated
formally first** (RONR 57:14), then current and proposed text, the redline with unfilled blanks as their labels, and every option.
In print each change appears once: the statement and the redline, with no current and proposed text and no rows counting unchanged sections.
Headings carry no margin of their own, so “Before you publish”, its subheadings and the view tabs are given space above and below.
With nothing in the package an `.empty` block says why and offers Go to proposals; with a behind package member a
section “On an earlier text” links each one (no button: Update is on the proposal’s page). Identify each frozen edition by
designation and date. Readers can open the Report and Notice, compare editions, and open
the optional Composite. Label the Composite as an illustration and show its choices.
When omitted, show the recorded reason in place of its download. The Notice shows committed
wording, unresolved blanks and candidate lists regardless of the reader’s what-if choices.

Under the live draft, Reports has one `.toolbar` row, wrapping whole on a narrow screen: “Publish edition…” (where the person
may), “Download interim report (.docx)”, “Download full record (.zip)”
(the report as Markdown, everything the current reader can read as one JSON file, and a manifest), each download explained in its
tooltip, which says whether it holds the comments: the Word report leaves them out, the
full record keeps them. A plain “Pending proposals” link ends the row while no Final is published. Label that report “Interim and unofficial”. Show attribution
as supplied by the authorized record. On a redacted instance, free prose can still name
people. Keep the full instance backup in Admin.

**Not found** — the David Nolan tribute, as his chart (decided 2026-11-12). An `.empty` block:
the lead “You’re
off the chart.”; a small original drawing of the Nolan Chart as inline SVG (about 160 px: a
diamond in 1.5 px `--ink` strokes, divided into its four quarters by two hairlines that join
the midpoints of opposite edges (an ×, parallel to the edges; not a + through the corners), no labels, and one `--gold`
dot sitting clearly outside the diamond; `role="img"` with the name “The Nolan Chart, with a
point outside it”); then in `.meta`: “The Nolan Chart, after David Nolan (1943–2010), who
founded the Libertarian Party in 1971.”; then the link “Back to the start”. It is an easter
egg (SPEC §8): with `easter_eggs: false` the page is the lead “Page not found” and the link
only. Routes with no set (this page, the set picker) show the wordmark-only bar.

**Print** — one stylesheet (`@media print` in `ui.css`): shell, rails, toolbars, toasts, open sheets and chips'
grounds hidden (a named page goes on the root, not on `main`: a change of page name breaks the page); serif 11pt, black on white; `ins` underlined and `del` struck with no
ground; margin notes move inline; page-break rules keep a heading with its text.

**Suggestion `#/<set>/idea/<id>`** — job: read one suggestion or comment and answer it. The wording leads: "Suggested wording",
the changed paragraph as a redline, then the date and who wrote it, then "Replies" with a box as wide as the text. Where the text
changed under it, the earlier paragraph with the suggestion stands above today's paragraph. File is offered only to who may.

**What changed `#/<set>/changes/<doc>`** — job: see what the last import changed and what it met. One entry per changed passage
under its own headings, drawn by the document's redline; below it plain links to the proposals, suggestions and comments on that
passage, each with a few words. No controls, no counts at the top.

## 9. Motion

Motion explains a change of state; it never entertains. All durations and curves are tokens.

| Token | Value | Use |
|---|---|---|
| `--d-1` | 120 ms | Hover, press, chip toggle, checkbox tick. |
| `--d-2` | 200 ms | Selected row wash sweeping in from the left, popover, toast, tray. |
| `--d-3` | 320 ms | Sheet/dialog, route transition, expand/collapse. |
| `--ease` | `cubic-bezier(.2, 0, 0, 1)` | Everything entering or moving. |

- **Route changes** use same-document view transitions: wrap the route store update in
  `document.startViewTransition` when it exists (one helper beside the `hashchange` listener
  in `core/state.ts`, with a plain synchronous callback: core never imports Svelte, and Svelte
  updates the page before the browser captures the new state). The default cross-fade at `--d-2`; the proposal title and id
  share a `view-transition-name` between a row and its page so they travel. The app bar has
  its own name so it never fades.
- Dialogs, popovers and the tray enter with `@starting-style` (opacity and 8 px of travel).
- Expand/collapse uses `interpolate-size: allow-keywords` where supported, instant otherwise.
- Pressing a button scales it to 0.98. Nothing else scales. Nothing bounces, spins (except the
  busy ring), pulses or parallaxes. Skeletons do not shimmer; they fade in after 150 ms so
  fast loads never flash them.
- Under `prefers-reduced-motion: reduce`: no transforms, no view transitions, durations 0
  except opacity.

## 10. Writing

- Plain words for committee members, not Git or internal config words: “proposal”, “amendment”,
  “on an earlier text — update it”, never “PR”, “branch”, “rebase”, “merge conflict”,
  “soft conflict” or a raw document `id` (say “these change the same text”, or name the
  document's `title`).
- Say what happened and what to do next: “Couldn’t reach the server. Your comment is still
  here; try again.”
- Sentence case, no exclamation marks, no “please”, no “successfully”.
- Counts are exact and agree in number (“1 proposal”, “3 proposals”).
- **Standing hints are kept to a short list.** Plain explanatory text on a screen reads as clutter, so a line stands only when it is one of three kinds: it warns what the action cannot undo, freezes or removes (`consequence`); it says who will read what is typed or downloaded (`readers`); it parts the one pair of actions people have confused, Suggest wording and Amend in the menu on selected words (`choice`); or it is the one line on the text that says how a change is begun, by a click on a paragraph or a selection (`gesture`). Each is a bare `.help` listed in `app/src/hints.json`; adding one needs the operator’s yes.
  What a thing is, how to use a control, an example value, how two controls differ: the control’s `title` (the tooltip) and the “?” page, never a line. An example value may be a `placeholder`.
  A line that reports where things stand is not a hint (`.help.is-state`, `.meta`): an error, a result, a count, why a control is off, what a just-made choice did. It appears with the state and goes with it; a state line that is always there is a hint.
  Nothing is said twice on one screen.
- Dates: “12 Nov 2026”; relative (“3 days ago”) only for the last week.
- No line starts with “·”: a dot between facts holds the words on both sides (`DOT`, `unbroken` in `core/format.ts`), and a date, “Art. III” and “§4”
  stay whole. A list whose dots are drawn by CSS keeps each dot at the end of the item before it. After a chip, which a line can break after, a phone drops the dot.

## 11. Never

A reviewer rejects any of these on sight:

- A colour, size, space, radius or duration written as a literal instead of a token.
- A second gold button on the same active layer (page or open modal `<dialog>`); gold text on a light ground; gold used as decoration.
- Boxes in boxes; a border and a fill on the same container; drop shadows on things in the page.
- Gradients, glass blur, glows, coloured left-border “callout” cards, emoji as icons,
  centred hero text, rounded-everything, a purple anything.
- A native `<select>` for a 2–4 way view switch; default-styled buttons; a bare “Loading…”.
- Rule text in the sans, or interface labels in the serif (titles are the one shared case).
- Rule text wider than `--measure`, or justified.
- A clickable `div`/`span`; an icon button without a name; focus outlines removed.
- Layout that shifts when data arrives or a font loads.
- A new dependency other than the two font packages.
- Styling by element selectors that leak (`main p { … }`) from a component.

## 12. How to work (for the builder)

The slices below were built in this order, one at a time with a stop after each for review (all have landed; a new screen follows the same method). GitHub Issues track active
slices and remaining work.

0. Foundations: fonts, `tokens.css`/`ui.css` wired in `main.ts`, fallback metrics tuned.
1. Shell: app bar, phone nav, skeletons, failure states, set picker, Not found, view transitions.
2. Shared components: `Icon.svelte`, chips (`StatusChip`, `IdChip`, `ProcBadge`,
   `BehindBadge`), segmented control, checkbox, toast, dialog/sheet and popover helpers.
3. Proposals. 4. `Redline.svelte`. 5. Combined. 6. Proposal. 7. Text.
8. Editor and the highlight popover. 9. Admin and sign-in.
10a–10c. UI/UX remediation slices (tracked in GitHub Issues).
10. Print, final pass over every screen against section 12.

For every slice:

1. Read this file, the slice issue/brief, and the screen's part of SPEC §8. For a new or unapproved
   slice, propose a short plan and wait for approval. An explicit instruction to execute an
   already-approved plan is that approval; do not ask for it again. Honor its prerequisite gates.
2. Change markup and styles, plus only the core exceptions explicitly reviewed in that slice's
   approved plan. Keep existing behavior except for explicitly approved changes; dropping an
   existing control without such a decision is a bug. Do not build future core/Worker features
   merely because this guide describes their eventual appearance; GitHub Issues list pending work.
3. Keep e2e tests passing. Prefer role and label selectors; where a test relied on old
   structure, update the test to find the same thing by role, and list each such change.
4. **Look at your work.** After building, run the built app and take Playwright screenshots
   of each screen you touched at 390×844, 820×1180 and 1440×900, in light and dark: six app
   images per screen. Save them to the scratchpad and open every one. Also take six matching
   `design.html` reference images (served by `npm --prefix app run dev` at `/design.html`):
   twelve images total, compared as six pairs. List every difference in the report: fix it, or say
   why it is deliberate. Comparing against memory of the reference is not comparing. Then
   check each shot against the list below. Fix what you see before reporting. A slice reported
   without screenshots having been looked at is not done.
5. Run `npm --prefix app test`, `npm --prefix app run build`, `npm --prefix app run e2e`.
   Report: files changed, tests changed and why, gzipped JS and CSS sizes from the build,
   screenshots' paths, anything you were unsure of. Never `git add` or `git commit`.

Review checklist (builder first, then the reviewer):

- [ ] Squint test: one text column, at most one primary gold button on the active layer, quiet elsewhere.
- [ ] Every value is a token; no literals in scoped styles except layout fractions and `ch`/`rem` grid tracks.
- [ ] Rule text is serif at `--t-read` within `--measure`; interface text is sans.
- [ ] One `--t-display`; heading levels are in order (`h1` once, no skipped levels).
- [ ] Aligned: ids in one column, titles on one left edge, counts in a column tabular.
- [ ] 390 px: no horizontal scroll, nothing truncated without a way to read it, targets ≥ 44 px (including the wordmark, set-name link and avatar), bottom nav clear of content.
- [ ] Dark theme looked at, not assumed: contrast holds, gold is not garish, washes are visible.
- [ ] Keyboard: tab order follows reading order, focus ring always visible, Esc closes overlays, focus returns.
- [ ] Loading, empty, error and long-content states exist and were looked at (a 140-character title, 0 proposals, 60 proposals).
- [ ] Reduced motion honoured; no layout shift on load.
- [ ] No new standing hint: explanation is in a `title` and on the “?” page; `npm test` passes `hints.test.ts` without a new entry in `hints.json`.
- [ ] Check the screen against every prohibition in §11.
