/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * G3, the STRUCTURAL oracle: what differs between a console page and its board,
 * section by section, read off both DOMs rather than off their pixels.
 *
 * Entry points. `<audit-dir>` is wherever this run collects its output — the
 * toolkit has no opinion on that and writes only where `--out` points. The
 * route list and the board map are the toolkit's OWN files and are the
 * defaults, so `--routes` below is shown for explicitness, not necessity:
 *
 *   bun run scripts/harness/console-capture/structure-report.ts --help
 *
 *   # collect both sides and write the report
 *   bun run scripts/harness/console-capture/structure-report.ts \
 *     --base http://localhost:5105 --sign-in \
 *     --routes scripts/harness/console-capture/design-system-routes.json \
 *     --boards <boards-dir> \
 *     --map scripts/harness/console-capture/board-map.json --require-board-fonts \
 *     --out <audit-dir>/structure.json --diff
 *
 *   # re-diff a collected report without opening a browser
 *   bun run scripts/harness/console-capture/structure-report.ts \
 *     --from <audit-dir>/structure.json --diff
 *
 * ## Why this exists beside a pixel score
 *
 * The pixel comparer answers *whether* two pages differ. It cannot answer
 * *what* differs, and on this corpus it frequently cannot even see that they
 * do: the score is computed over the two captures' COMMON INTERSECTION, so a
 * page that is 4,324 px short has that height cropped away before a single
 * pixel is compared and still reads 98.28 %. That is not a tuning problem — a
 * score over an intersection is structurally blind to what is missing below it.
 *
 * Sections are not. A page is a sequence of `<h2>`-headed regions, each with a
 * height and a number of drawings in it, and those three facts are readable on
 * both sides from the DOM. Joining them turns "98.28 %" into "the Empty section
 * is 312 px taller and carries one drawing too few", which is a finding a
 * reviewer can act on and a canvas round can close.
 *
 * A page's verdict is `structural: 0` — every matched section agreeing on
 * height, on drawing count and on position, with no section on one side that is
 * missing from the other.
 *
 * ## The two selector pairs, and the 2x trap in the second
 *
 * See {@link SECTION_SELECTOR} and {@link DRAWING_SELECTOR}. A drawing must be
 * counted EXACTLY once, and the console page authors two different kinds of
 * drawing with overlapping markers, so both a too-narrow and a too-wide
 * selector are wrong in ways the report cannot tell you about:
 *
 * - too wide DOUBLES — `[data-design-option]` and `[data-design-specimen]` each
 *   wrap a drawing that `[data-design-preview-card]` already frames;
 * - too narrow reports ZERO — `[data-design-preview-card]` alone never matches a
 *   States cell, which is authored by a different builder entirely.
 *
 * The wide pair publishes a catalogue with twice the drawings it has; the narrow
 * one reports `drawings 0/N` on every States section of the console, for pages
 * that do draw their state cells.
 *
 * ## Both sides are opened the way `capture-console.ts` opens them
 *
 * Deliberately, and it is what makes `totalHeight` here comparable to
 * `cssHeight` in a `capture.json` rather than merely similar: the same style
 * unlock, the same request-settle, the same board HTTP server, the same font
 * guard, the same measurement expression — all imported from that file rather
 * than reimplemented. A structural report measured through a different pipeline
 * would disagree with the captures for reasons that are not design, which is
 * the whole class of defect this oracle exists to remove.
 *
 * Two consequences worth stating, because both look like bugs:
 *
 * - The boards are SERVED over http, not opened as `file://`. `serveBoards`
 *   exists because a board's font and script references are relative, and a
 *   `file://` origin resolves them differently — which changes rendered
 *   heights, which is the one thing this report measures.
 * - `--require-board-fonts` matters MORE here than it does for a capture. A
 *   system-font fallback changes line-breaking, and line-breaking changes
 *   section heights, so a board that quietly lost its webfont reports a
 *   structural delta on every text-heavy section at once.
 *
 * @see scripts/harness/console-capture/capture-console.ts
 * @see scripts/harness/console-capture/compare-captures.ts
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { chromium, type Browser, type BrowserContext, type Page } from '@playwright/test'
import {
  printJournal,
  printJournalError,
  printJournalWarning,
} from '@/infrastructure/logging/cli-output'
import { parseClock } from '../../lib/dev-clock'
import { listDirSync } from '../../lib/drift/walk'
import { measureDocument, signIn, UNLOCK_CSS } from './browser-context'
import { missingBoardFonts, serveBoards } from './capture-console'
import { parseRoutesDocument, targetsFromBoardMap, type CaptureTarget } from './capture-targets'
import { trackRequests, waitForSettled } from './page-settle'
import { canonicalLiveType } from './stamp-vocabulary'
import { collectTemplate, type DrawnOnlySummary } from './structure-template'
import {
  DEFAULT_DATASET,
  formatUnrenderedStampsLine,
  formatUnstampedHooksLine,
  parseSelectorConfig,
  type SelectorConfig,
} from './template-mode'
import { diffTextRuns, formatTextBlock, type TextDiff, type TextRun } from './text-metrics'

// ---------------------------------------------------------------------------
// The selectors — the boundary rule, per side
// ---------------------------------------------------------------------------

/**
 * What counts as a SECTION, per side.
 *
 * **Console.** `section[data-design-section]`, and the attribute is what makes it
 * decidable. Every anchored region emits it beside its `id` — the pages' JSON sidecars
 * (`src/admin/config/pages/design-system/*.page.json`) — and renders a heading first.
 * Selecting bare `section` instead would also catch whatever the shell wraps the page in.
 *
 * **Board.** Bare `section`. The generator that drew the boards emits
 * `<section id="v-N|states|c-N|sizes|used-on|related">` inside `.colmain` and
 * uses the element nowhere else, which is checkable rather than asserted: on
 * every board, the `<section>` count equals the `<h2>` count exactly.
 *
 * A section with no `<h2>` is reported as a FAILURE rather than skipped. On
 * both sides every section has one, so a section without one means the
 * boundary rule has changed — and a rule that silently drops what it no longer
 * recognises would report a shrinking page as a clean one.
 */
export const SECTION_SELECTOR = {
  console: 'section[data-design-section]',
  board: 'section',
} as const

/**
 * What counts as a DRAWING, per side. ONE match per drawing, and there are TWO
 * traps here, pulling in opposite directions.
 *
 * ## Console — the page authors drawings in two shapes, not one
 *
 * | shape | authored by | markup |
 * | --- | --- | --- |
 * | option / variant / size | `previewCard()` (`sections.ts`) | `<div data-design-preview-card>` wrapping `<article data-design-specimen>` |
 * | States cell | `statesSection()` (`type-page.ts`) | `<article data-design-specimen data-design-state>`, no card |
 *
 * **Trap 1 — too wide DOUBLES.** `[data-design-option]` wraps a preview card
 * from outside (`drawingBlock` emits the label, then calls `previewCard`), and
 * `[data-design-specimen]` sits inside one. Either unioned with
 * `[data-design-preview-card]` returns every option drawing TWICE.
 *
 * **Trap 2 — too narrow reports ZERO.** `[data-design-preview-card]` alone
 * misses a States cell, which carries no card at all, so every States section
 * would read `drawings 0/N`: a measurement artefact, not a finding.
 *
 * So the second term is the INTERSECTION `[data-design-specimen][data-design-state]`,
 * which is exactly the States cell and nothing else:
 *
 * - a preview card's inner `<article>` has `data-design-specimen` and no
 *   `data-design-state`, so it cannot match — no double count;
 * - Foundations' state-vocabulary chips (`stateChip`, `foundations.ts`) carry
 *   `data-design-state` and no `data-design-specimen`, so they stay uncounted.
 *   That is deliberate: the Foundations BOARD draws zero `[data-cell]`, so
 *   counting the chips would manufacture a divergence rather than find one.
 *   A bare `[data-design-state]` union would do exactly that.
 *
 * Attribute selectors match names exactly, so neither `data-design-state-source`
 * nor `data-design-state-vocabulary` nor `data-design-specimen-state` is caught
 * by this — worth knowing before adding a sibling attribute.
 *
 * ## Board — `[data-cell]`, and it was right for both kinds all along
 *
 * The generator puts it on every drawing frame it makes, and only one per
 * frame: `preview()` (`<div class="region" data-cell>`, the ordinary card,
 * which the States strip also goes through) and the round-28 refused-state
 * cell, a dashed label drawn where the console declines to render a specimen.
 * Audited against the round-34 seed: `input`'s States strip holds 5 cells for
 * its 5 states, `comments`' holds 3 refused cells (`data-cell` with no
 * `region`), and no board authors a console-side marker at all. So the board
 * side needed no change — the blindness was one-sided.
 */
export const DRAWING_SELECTOR = {
  console: '[data-design-preview-card], [data-design-specimen][data-design-state]',
  board: '[data-cell]',
} as const

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Which of the two things a page can be. */
export type Side = 'console' | 'board'

/** One `<h2>`-headed region, as both sides express it. */
export interface StructureSection {
  /** The element's own `id`, for pointing at it. Null when it has none. */
  readonly id: string | null
  /** The `<h2>` text, whitespace-collapsed. The key the two sides join on. */
  readonly title: string
  /** Document-space top edge, CSS px. */
  readonly top: number
  readonly height: number
  /** Drawings inside it, counted with ONE selector — see {@link DRAWING_SELECTOR}. */
  readonly drawings: number
  /**
   * Template mode, live side only: `false` on a component the renderer drew
   * without its type stamp (read through `unstamped` in the selector config).
   * Absent everywhere else — every console section and every board component is
   * stamped by construction.
   */
  readonly stamped?: boolean
  /**
   * Template mode: the geometry was read off the element this one's
   * `aria-controls` names, because this one has no box (an open drawer's
   * `display: none` host) — see `resolveControlledGeometry`, `template-mode.ts`.
   */
  readonly via?: 'aria-controls'
  /**
   * Template mode: every run of text inside the component, document order —
   * what G3-text compares (`text-metrics.ts`). Absent in console mode.
   */
  readonly texts?: readonly TextRun[]
}

/**
 * The height a page spends OUTSIDE its `<h2>`-headed sections.
 *
 * ## Why a page can match on every section and still be 658 px apart
 *
 * The report measures sections, and a page is not only sections: there is the
 * heading strip and the deck above the first `<h2>`, the gaps the layout puts
 * between consecutive sections, and whatever sits below the last one — a rail
 * tail spacer, a footer, page padding. None of it is inside a section, so none
 * of it belonged to any row, and `brand` and `popover` sat at dh +658 and +644
 * while matching on EVERY section, with nothing in the report to explain it.
 *
 * `unmatched` is `totalHeight − Σ(section heights)`, split three ways so the
 * answer is actionable rather than merely present: a delta concentrated in
 * `beforeFirst` is the heading strip, one spread across `between` is section
 * spacing, and one in `afterLast` is the tail.
 *
 * The three parts sum to `unmatched` exactly when sections are disjoint and in
 * document order, which is what a page is. {@link chromeOf} does NOT clamp a
 * negative gap: two sections that overlap are a real anomaly, and a max(0, …)
 * would hide it while silently breaking the identity.
 */
export interface ChromeBreakdown {
  /** `totalHeight − Σ(section heights)`. */
  readonly unmatched: number
  /** Document top to the first section's top. */
  readonly beforeFirst: number
  /** The gap after each section but the last, in document order. */
  readonly between: readonly number[]
  /** The last section's bottom to the document's bottom. */
  readonly afterLast: number
  /** `unmatched − (beforeFirst + Σbetween + afterLast)`. Non-zero ⇒ overlap. */
  readonly residual: number
}

/** Split a side's non-section height into its three places. */
export const chromeOf = (
  sections: readonly StructureSection[],
  totalHeight: number
): ChromeBreakdown => {
  const unmatched = totalHeight - sections.reduce((sum, s) => sum + s.height, 0)
  if (sections.length === 0)
    return { unmatched, beforeFirst: totalHeight, between: [], afterLast: 0, residual: 0 }
  const first = sections[0] as StructureSection
  const last = sections[sections.length - 1] as StructureSection
  const between = sections
    .slice(0, -1)
    .map((s, i) => (sections[i + 1] as StructureSection).top - (s.top + s.height))
  const beforeFirst = first.top
  const afterLast = totalHeight - (last.top + last.height)
  return {
    unmatched,
    beforeFirst,
    between,
    afterLast,
    residual: unmatched - (beforeFirst + between.reduce((a, b) => a + b, 0) + afterLast),
  }
}

/** One page, one side. */
export interface SideStructure {
  readonly slug: string
  readonly side: Side
  readonly sections: readonly StructureSection[]
  /** The same measurement `capture.json` records as `cssHeight`. */
  readonly totalHeight: number
  /**
   * Where this side's non-section height sits. Optional so a `structure.json`
   * collected before this field existed still re-diffs — {@link diffSides}
   * recomputes it from `sections` and `totalHeight`, which every file has.
   */
  readonly chrome?: ChromeBreakdown
  /** Template `--drawn-only`, live side: what the filter left out. */
  readonly drawnOnly?: DrawnOnlySummary
  /** Template mode, live side: the unstamped HOOKS left out (DEC-211 point 4). */
  readonly unstampedHooks?: Readonly<Record<string, number>>
  /** Template mode, both sides: the stamps skipped for having no rendered box. */
  readonly unrenderedStamps?: Readonly<Record<string, number>>
}

/** One section as the two sides disagree, or agree, about it. */
export interface DiffRow {
  readonly section: string
  readonly consoleHeight: number | null
  readonly boardHeight: number | null
  /** Console minus board. Null when only one side has the section. */
  readonly delta: number | null
  readonly consoleDrawings: number | null
  readonly boardDrawings: number | null
  /** Console index minus board index: 0 when it sits in the same place. */
  readonly order: number | null
  /**
   * The side whose node carries no type stamp, if either. Such a row is never
   * clean, and it reads `unstamped` rather than as a component missing from
   * that side: the component is there, the renderer did not name it.
   */
  readonly unstamped?: Side
  /**
   * Template mode: the live stamp, when it differs from the board type the row
   * is named by — a DEC-183 surface paired through `stamp-vocabulary.ts`.
   */
  readonly liveType?: string
  /** Template mode: the side(s) whose height was read through `aria-controls`. */
  readonly via?: readonly Side[]
}

/** One page's verdict. */
export interface PageDiff {
  readonly slug: string
  /**
   * Rows that are not clean. `0` is the pass, and it is about SECTIONS ONLY —
   * chrome is reported beside it and deliberately does not enter it, so G3
   * keeps the meaning it had before chrome was measured.
   */
  readonly structural: number
  /** Console minus board, of the height outside the sections. */
  readonly chromeDelta: number | null
  readonly chrome: {
    readonly console: ChromeBreakdown | null
    readonly board: ChromeBreakdown | null
  }
  readonly consoleTotalHeight: number | null
  readonly boardTotalHeight: number | null
  readonly totalHeightDelta: number | null
  readonly rows: readonly DiffRow[]
  /** Template `--drawn-only`: the live side's unfiltered count and what was excluded. */
  readonly drawnOnly?: DrawnOnlySummary
  /** Template mode: the live side's unstamped hooks left out, per value. */
  readonly unstampedHooks?: Readonly<Record<string, number>>
  /**
   * Template mode: per side, the stamps skipped for having no rendered box
   * (`renderedNodesOf`); `null` for a side that was not read or predates it.
   */
  readonly unrenderedStamps?: {
    readonly console: Readonly<Record<string, number>> | null
    readonly board: Readonly<Record<string, number>> | null
  }
  /**
   * G3-text (template mode): the board text runs of the PAIRED kits whose type
   * differs live — size, weight, colour, line height, transform, box height —
   * and the board runs the page does not show. `[]` is the pass. Counted apart
   * from `structural`, which it never enters.
   */
  readonly textDiffs?: readonly TextDiff[]
  /** G3-text: how many board runs were compared, over every paired kit. */
  readonly textRuns?: number
}

interface Options {
  readonly base: string
  readonly routes: string
  readonly boards: string | undefined
  readonly map: string
  readonly out: string
  readonly from: string | undefined
  readonly scheme: 'light' | 'dark'
  readonly signIn: boolean
  readonly envFile: string
  readonly email: string | undefined
  readonly password: string | undefined
  readonly only: readonly string[]
  readonly diff: boolean
  readonly requireBoardFonts: boolean
  readonly viewport: number
  readonly timeout: number
  /** `--selectors`: a template selector config. Present = template mode. */
  readonly selectors: string | undefined
  /** `--clock`, normalised to UTC ISO. Template mode only. */
  readonly clock?: string
  /** `--dataset`: which pairs get a live reading. Template mode only. */
  readonly dataset: string
  /** Whether `--map` was written — template mode refuses the console default. */
  readonly mapExplicit: boolean
  /** `--drawn-only`: template G3 over the types the board draws. */
  readonly drawnOnly: boolean
}

const DEFAULT_BASE = 'http://localhost:5005'
const DEFAULT_ROUTES = 'scripts/harness/console-capture/design-system-routes.json'
const DEFAULT_MAP = 'scripts/harness/console-capture/board-map.json'
const DEFAULT_ENV = 'src/admin/.env.example'
const DEFAULT_OUT = 'structure.json'
const DEFAULT_VIEWPORT = 1440

/** The journal tag, fixed and lowercase — a slug would break T39's line form. */
const TAG = 'structure'

// ---------------------------------------------------------------------------
// The join (unit-tested in structure-report.test.ts)
// ---------------------------------------------------------------------------

/**
 * Which BUILDER authored a section — the discriminator a title cannot carry.
 *
 * ## Why a title alone is not enough, measured
 *
 * A type page can carry two sections with the SAME title and entirely different
 * meanings. `file-upload` and `form` each have two called `States`: the type's
 * state-vocabulary strip, and an option showcase for a config key that happens
 * to be named `states`. They are different things, they hold different
 * drawings, and the two sides order them differently — the board draws its
 * strip BEFORE the option showcases, the console AFTER.
 *
 * Joining on title plus occurrence-in-document-order therefore paired them
 * CROSSWISE: `file-upload` reported console 2 against board 5 and console 5
 * against board 2, four fabricated count-mismatch rows across the two pages,
 * on pages whose counts actually agree (2↔2, 5↔5). Re-ordering the occurrence
 * index does not fix that — the index IS the thing that is wrong, because the
 * two sides genuinely disagree about the order and are both right.
 *
 * ## The ids carry the kind, on both sides
 *
 * | kind | console id | board id |
 * | --- | --- | --- |
 * | variant | `design-system-variant-<label>` | `v-<n>` |
 * | option | `design-system-option-<type>-<id>` | `c-<n>` |
 * | type | `design-system-type-<slug>` | `states`, `sizes`, `used-on`, `related` |
 *
 * So `States (option)` joins `States (option)` and `States (type)` joins
 * `States (type)`, whatever order either side puts them in, and the ordering
 * difference is reported where it belongs — as a non-zero `order`, which is a
 * real finding rather than a fabricated one.
 *
 * `type` is for captures that hold a UI-kit type page.
 *
 * Anything else is `other`, which every non-type page is: Foundations, Brand,
 * Voice, Components and the four component pages have unique titles, so `other`
 * on both sides reproduces the title-only join exactly and changes nothing
 * there.
 */
export type SectionKind = 'variant' | 'option' | 'type' | 'other'

/** Read the kind off a section id, per side. */
export const sectionKindOf = (side: Side, id: string | null): SectionKind => {
  if (id === null) return 'other'
  if (side === 'console') {
    if (id.startsWith('design-system-variant-')) return 'variant'
    if (id.startsWith('design-system-option-')) return 'option'
    if (id.startsWith('design-system-type-')) return 'type'
    return 'other'
  }
  if (/^v-\d+$/.test(id)) return 'variant'
  if (/^c-\d+$/.test(id)) return 'option'
  return ['states', 'sizes', 'used-on', 'related'].includes(id) ? 'type' : 'other'
}

/**
 * The key a section joins on: its KIND, its title, and how many sections of
 * that same kind and title came before it on its own side.
 *
 * The kind is what stops two different `States` pairing crosswise — see
 * {@link sectionKindOf}. The occurrence suffix still keeps the join
 * deterministic if a page ever grows two sections with one title AND one kind:
 * without it both sides' second `Empty` would join against the first and the
 * report would be quietly wrong rather than loudly confused.
 *
 * Case is NOT normalised. A section titled `States` on one side and `states` on
 * the other is a real difference between two pages that are meant to be
 * identical, and normalising it away is how a finding stops being reported.
 */
export const sectionKey = (kind: SectionKind, title: string, occurrence: number): string =>
  `${kind}|${title}#${String(occurrence)}`

/** Key every section of one side, in document order. */
export const keySections = (
  side: Side,
  sections: readonly StructureSection[]
): readonly (readonly [string, StructureSection, number])[] => {
  const seen = new Map<string, number>()
  return sections.map((section, index) => {
    const kind = sectionKindOf(side, section.id)
    const bucket = `${kind}|${section.title}`
    const occurrence = seen.get(bucket) ?? 0
    seen.set(bucket, occurrence + 1)
    return [sectionKey(kind, section.title, occurrence), section, index] as const
  })
}

/**
 * The label a row carries: the title, qualified by kind when the page has more
 * than one section of that title.
 *
 * `States (type)` and `States (option)` rather than `States` twice, so a
 * REVIEW-3 row names which section it is about. The qualifier is the KIND and
 * not an occurrence number because the number disagrees between the two sides —
 * a join on it would pair them crosswise — while the
 * kind is the same on both.
 */
export const rowLabel = (
  title: string,
  kind: SectionKind,
  repeatedTitles: ReadonlySet<string>
): string => (repeatedTitles.has(title) ? `${title} (${kind})` : title)

/** Titles that appear more than once on either side, and so need qualifying. */
export const repeatedTitlesOf = (
  ...sides: readonly (readonly StructureSection[])[]
): ReadonlySet<string> => {
  const repeated = new Set<string>()
  for (const sections of sides) {
    const seen = new Set<string>()
    for (const { title } of sections) {
      if (seen.has(title)) repeated.add(title)
      seen.add(title)
    }
  }
  return repeated
}

/**
 * Whether a row is clean: same height, same drawing count, same position, and
 * present on both sides.
 *
 * All four, and the position is not decoration. Two sections that agree on
 * height and drawings but sit in a different order are a real difference —
 * `chart` puts its States strip last where every other type puts it first, and
 * the rail under `On this page` is built from the same array, so a page whose
 * order drifts has a table of contents that drifts with it.
 */
export const isCleanRow = (row: DiffRow): boolean =>
  row.unstamped === undefined &&
  row.delta === 0 &&
  row.consoleDrawings === row.boardDrawings &&
  row.order === 0

/** Which side of a pair, if either, carries an unstamped node. */
const unstampedSideOf = (
  consoleSection: StructureSection | undefined,
  boardSection: StructureSection | undefined
): { readonly unstamped?: Side } =>
  consoleSection?.stamped === false
    ? { unstamped: 'console' }
    : boardSection?.stamped === false
      ? { unstamped: 'board' }
      : {}

/** Which side(s) of a row read their geometry through `aria-controls`. */
export const viaOf = (
  consoleSection: StructureSection | undefined,
  boardSection: StructureSection | undefined
): { readonly via?: readonly Side[] } => {
  const sides = (['console', 'board'] as const).filter(
    (side) => (side === 'console' ? consoleSection : boardSection)?.via === 'aria-controls'
  )
  return sides.length === 0 ? {} : { via: sides }
}

/**
 * Join the two sides of one page into rows, console order first.
 *
 * A section only one side has still gets a row — with nulls on the absent side
 * — because that is the most valuable row in the report: a section the console
 * renders and the board does not is a canvas finding, and the reverse is a
 * console-config or platform finding. Dropping the unmatched half is how an
 * oracle comes to report `structural: 0` on two pages that share one section.
 */
export const diffSides = (
  consoleSide: SideStructure | undefined,
  boardSide: SideStructure | undefined,
  slug: string,
  vocabulary: (live: string) => string = (live) => live
): PageDiff => {
  // Template mode names every row in BOARD vocabulary: a live stamp is
  // canonicalised before the join, and the raw stamp rides on the row.
  const rawConsole = consoleSide?.sections ?? []
  const consoleSections = rawConsole.map((s) => ({ ...s, title: vocabulary(s.title) }))
  const boardSections = boardSide?.sections ?? []
  const repeated = repeatedTitlesOf(consoleSections, boardSections)
  const consoleKeyed = keySections('console', consoleSections)
  const boardKeyed = keySections('board', boardSections)
  const boardByKey = new Map(boardKeyed.map(([key, section, index]) => [key, { section, index }]))
  const matched = new Set<string>()

  const textDiffs: TextDiff[] = []
  let textRuns = 0
  const rows: DiffRow[] = consoleKeyed.map(([key, section, index]) => {
    const board = boardByKey.get(key)
    if (board !== undefined) matched.add(key)
    if (board?.section.texts !== undefined && section.texts !== undefined) {
      textRuns += board.section.texts.length
      textDiffs.push(
        ...diffTextRuns(
          rowLabel(section.title, sectionKindOf('console', section.id), repeated),
          rankOfKey(key),
          board.section.texts,
          section.texts
        )
      )
    }
    return {
      section: rowLabel(section.title, sectionKindOf('console', section.id), repeated),
      consoleHeight: section.height,
      boardHeight: board?.section.height ?? null,
      delta: board === undefined ? null : section.height - board.section.height,
      consoleDrawings: section.drawings,
      boardDrawings: board?.section.drawings ?? null,
      order: board === undefined ? null : index - board.index,
      ...unstampedSideOf(section, board?.section),
      ...liveTypeOf(rawConsole[index], section),
      ...viaOf(section, board?.section),
    }
  })
  for (const [key, section] of boardByKey)
    if (!matched.has(key))
      rows.push({
        section: rowLabel(
          section.section.title,
          sectionKindOf('board', section.section.id),
          repeated
        ),
        consoleHeight: null,
        boardHeight: section.section.height,
        delta: null,
        consoleDrawings: null,
        boardDrawings: section.section.drawings,
        order: null,
        ...unstampedSideOf(undefined, section.section),
        ...viaOf(undefined, section.section),
      })

  const consoleTotal = consoleSide?.totalHeight ?? null
  const boardTotal = boardSide?.totalHeight ?? null
  // Recomputed rather than read off the side, so a `structure.json` collected
  // before the field existed still re-diffs under `--from`.
  const consoleChrome =
    consoleSide === undefined ? null : chromeOf(consoleSide.sections, consoleSide.totalHeight)
  const boardChrome =
    boardSide === undefined ? null : chromeOf(boardSide.sections, boardSide.totalHeight)
  return {
    slug,
    structural: rows.filter((row) => !isCleanRow(row)).length,
    chromeDelta:
      consoleChrome === null || boardChrome === null
        ? null
        : consoleChrome.unmatched - boardChrome.unmatched,
    chrome: { console: consoleChrome, board: boardChrome },
    consoleTotalHeight: consoleTotal,
    boardTotalHeight: boardTotal,
    totalHeightDelta:
      consoleTotal === null || boardTotal === null ? null : consoleTotal - boardTotal,
    rows,
    ...([...consoleSections, ...boardSections].some((s) => s.texts !== undefined)
      ? { textDiffs, textRuns }
      : {}),
    ...(consoleSide?.drawnOnly === undefined ? {} : { drawnOnly: consoleSide.drawnOnly }),
    ...(consoleSide?.unstampedHooks === undefined
      ? {}
      : { unstampedHooks: consoleSide.unstampedHooks }),
    ...(consoleSide?.unrenderedStamps === undefined && boardSide?.unrenderedStamps === undefined
      ? {}
      : {
          unrenderedStamps: {
            console: consoleSide?.unrenderedStamps ?? null,
            board: boardSide?.unrenderedStamps ?? null,
          },
        }),
  }
}

/** The occurrence a {@link sectionKey} carries: the kit's rank among its name. */
export const rankOfKey = (key: string): number => Number(key.slice(key.lastIndexOf('#') + 1))

/** The raw live stamp, when the vocabulary renamed it. */
const liveTypeOf = (
  raw: StructureSection | undefined,
  mapped: StructureSection
): { readonly liveType?: string } =>
  raw === undefined || raw.title === mapped.title ? {} : { liveType: raw.title }

/**
 * Every page's verdict, from a flat list of per-side records. `vocabulary`
 * canonicalises the live side's names — template mode passes
 * `canonicalLiveType`; the console's section titles are never mapped.
 */
export const diffAll = (
  sides: readonly SideStructure[],
  vocabulary?: (live: string) => string
): readonly PageDiff[] => {
  const slugs = [...new Set(sides.map((s) => s.slug))].sort()
  return slugs.map((slug) =>
    diffSides(
      sides.find((s) => s.slug === slug && s.side === 'console'),
      sides.find((s) => s.slug === slug && s.side === 'board'),
      slug,
      vocabulary
    )
  )
}

/**
 * The drawn-only line: how many live components the comparison ranked, of how
 * many the unfiltered report would have, and what it left out — so a reader of
 * a `structural 0` sees the scope that verdict was reached over.
 */
export const formatDrawnOnlyLine = (page: PageDiff, compared: number): string | undefined => {
  if (page.drawnOnly === undefined) return undefined
  const excluded = Object.entries(page.drawnOnly.excluded)
    .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
    .map(([type, n]) => `${type} ${String(n)}`)
  return (
    `${'drawn-only'.padEnd(32)} live ${String(compared)} of ${String(page.drawnOnly.unfiltered)} ` +
    `component(s) compared; excluded ${excluded.length === 0 ? 'none' : excluded.join(', ')}`
  )
}

/** A number right-aligned in its column, or an em dash where there is none. */
const cell = (value: number | null, width: number): string =>
  (value === null ? '—' : String(value)).padStart(width)

/**
 * The chrome line: where a page's non-section height sits, per side.
 *
 * Printed for any page whose two sides disagree about it — INCLUDING a page
 * that is `structural: 0`, which is the whole reason it exists. `brand` and
 * `popover` match on every section and are still 658 px and 644 px apart, and
 * before this line there was nothing in the report that could say why.
 */
export const formatChromeLine = (page: PageDiff): string => {
  const side = (c: ChromeBreakdown | null): string =>
    c === null
      ? '—'
      : `${String(c.unmatched)} (before ${String(c.beforeFirst)}, between ` +
        `${String(c.between.reduce((a, b) => a + b, 0))}, after ${String(c.afterLast)})`
  const delta =
    page.chromeDelta === null
      ? '—'
      : `${page.chromeDelta > 0 ? '+' : ''}${String(page.chromeDelta)}`
  return `${'chrome'.padEnd(32)} console ${side(page.chrome.console)} vs board ${side(page.chrome.board)} -> ${delta}`
}

/** One readable row of the stderr table. */
export const formatDiffRow = (row: DiffRow): string =>
  `${row.section.slice(0, 32).padEnd(32)} ` +
  `console ${cell(row.consoleHeight, 6)}  board ${cell(row.boardHeight, 6)}  ` +
  `d ${cell(row.delta, 6)}  drawings ${cell(row.consoleDrawings, 3)}/${cell(row.boardDrawings, 3)}  ` +
  `order ${cell(row.order, 3)}` +
  (row.unstamped === undefined ? '' : `  unstamped (${row.unstamped})`) +
  (row.liveType === undefined ? '' : `  live ${row.liveType}`) +
  (row.via === undefined ? '' : `  via aria-controls (${row.via.join(', ')})`)

// ---------------------------------------------------------------------------
// Browser
// ---------------------------------------------------------------------------

/**
 * Read one prepared page's sections.
 *
 * `totalHeight` uses the SAME expression `capture-console.ts` measures
 * `cssHeight` with, so the two numbers are comparable rather than merely
 * similar. A section nested inside another is excluded and counted separately:
 * its drawings belong to its parent and counting both would double them, which
 * is the same defect as the `[data-design-option]` trap one level up.
 */
const readStructure = async (
  page: Page,
  side: Side
): Promise<{
  readonly sections: readonly StructureSection[]
  readonly untitled: number
  readonly nested: number
}> =>
  page.evaluate(
    ({ sectionSelector, drawingSelector }) => {
      const { scrollY } = window
      const all = [...document.querySelectorAll(sectionSelector)]
      const top = all.filter((el) => el.parentElement?.closest(sectionSelector) == null)
      const sections = []
      let untitled = 0
      for (const el of top) {
        const heading = el.querySelector('h2')
        const title = (heading?.textContent ?? '').replace(/\s+/g, ' ').trim()
        if (title === '') {
          untitled += 1
          continue
        }
        const rect = el.getBoundingClientRect()
        sections.push({
          id: el.id === '' ? null : el.id,
          title,
          top: Math.round(rect.top + scrollY),
          height: Math.round(rect.height),
          drawings: el.querySelectorAll(drawingSelector).length,
        })
      }
      return {
        sections,

        untitled,
        nested: all.length - top.length,
      }
    },
    { sectionSelector: SECTION_SELECTOR[side], drawingSelector: DRAWING_SELECTOR[side] }
  )

/** Open one page the way `capture-console.ts` opens it, and read its structure. */
const collectOne = async (input: {
  readonly context: BrowserContext
  readonly url: string
  readonly side: Side
  readonly slug: string
  readonly options: Options
}): Promise<SideStructure> => {
  const { context, url, side, slug, options } = input
  const page = await context.newPage()
  try {
    const tracker = trackRequests(page)
    try {
      await page.goto(url, { waitUntil: 'load', timeout: options.timeout })
      await waitForSettled(tracker, `${slug} (${side})`)
    } finally {
      tracker.dispose()
    }
    await page.emulateMedia({ colorScheme: options.scheme })
    await page.addStyleTag({ content: UNLOCK_CSS })
    const isDark = await page.evaluate(() => document.documentElement.classList.contains('dark'))
    if (options.scheme === 'dark' && !isDark)
      await page.evaluate(() => document.documentElement.classList.add('dark'))
    if (options.scheme === 'light' && isDark)
      await page.evaluate(() => document.documentElement.classList.remove('dark'))
    await page.evaluate(() => document.fonts.ready)
    if (side === 'board' && options.requireBoardFonts) {
      const missing = await missingBoardFonts(page)
      if (missing.length > 0)
        throw new Error(
          `${missing.join(' and ')} did not load — a system fallback changes line-breaking, ` +
            'which changes every section height on the page, so this reading would report a ' +
            'structural delta everywhere for a reason that is not design'
        )
    }
    await page.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    )
    const read = await readStructure(page, side)
    // The SAME measure `capture-console.ts` records as `cssHeight`, imported
    // rather than repeated: a structural total that floored at the viewport
    // where the capture did not would disagree with the manifest beside it.
    const metrics = await measureDocument(page)
    if (read.untitled > 0)
      throw new Error(
        `${String(read.untitled)} section(s) carry no <h2> — the boundary rule has changed. ` +
          'Every section on both sides has a heading today, so this is a real change to how ' +
          'the page is built, and dropping the sections silently would report a shrinking ' +
          'page as a clean one.'
      )
    if (read.nested > 0)
      printJournalWarning(
        TAG,
        `${slug} (${side}): ${String(read.nested)} nested section(s) excluded — their ` +
          'drawings are counted in the parent'
      )
    return {
      slug,
      side,
      sections: read.sections,
      totalHeight: Math.round(metrics.height),
      chrome: chromeOf(read.sections, Math.round(metrics.height)),
    }
  } finally {
    await page.close()
  }
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

const HELP = `structure-report — the G3 structural oracle: sections, heights and drawings, both sides

  bun run scripts/harness/console-capture/structure-report.ts [options]

  --base <url>          console preview base URL (default ${DEFAULT_BASE})
  --routes <path>       console route list (default ${DEFAULT_ROUTES})
  --boards <dir>        directory of *.dc.html boards (the board side)
  --map <path>          board -> slug map (default ${DEFAULT_MAP})
  --out <path>          where structure.json goes (default ${DEFAULT_OUT})
  --from <path>         read a collected structure.json and diff it WITHOUT
                        opening a browser. Implies no collection at all.
  --scheme light|dark   default light
  --sign-in             POST the AUTH_ADMIN_* credentials before reading
  --env <path>          credentials file (default ${DEFAULT_ENV})
  --email <addr>        override the admin email
  --password <pw>       override the admin password
  --only <slug>         report just this slug; repeatable
  --diff                join the two sides, print the table, and exit non-zero
                        when any page's verdict is not \`structural: 0\`
  --require-board-fonts fail a board that did not load its variable faces. A
                        system fallback changes line-breaking, and line-breaking
                        changes every section height at once.
  --viewport <px>       viewport width (default ${String(DEFAULT_VIEWPORT)})
  --timeout <ms>        per-page navigation timeout (default 60000)

  template mode (a PAIR map; see README.md):
  --selectors <path>    what a component is and what names it, per side — e.g.
                        scripts/harness/console-capture/template-selectors.json.
                        Components pair by (name, rank) and compare height and
                        nested-component count. Needs --boards and --map
  --clock <iso>         fix Date.now on both sides (offset or Z required); browser
                        only — boot the preview with \`app:template <slug> --clock\`
  --dataset <name>      pairs whose \`dataset\` is this get a live reading
                        (default ${DEFAULT_DATASET}); the others are read board-side only
  --drawn-only          compare only the types each pair's board draws: live
                        nodes of any other type are descended through (and
                        dropped when nothing drawn is inside). The unfiltered
                        live count and the excluded types are printed and kept
                        in structure.json. Collection-time: with --from it only
                        re-diffs a report that was collected with it

  Template mode always pairs through stamp-vocabulary.ts (DEC-183): a live
  data-table is a board table, a live data-timeline a board timeline.
`

const flagValue = (argv: readonly string[], name: string): string | undefined => {
  const equals = argv.find((a) => a.startsWith(`${name}=`))
  if (equals !== undefined) return equals.slice(name.length + 1)
  const i = argv.indexOf(name)
  return i >= 0 ? argv[i + 1] : undefined
}

const allValues = (argv: readonly string[], name: string): readonly string[] =>
  argv.flatMap((a, i) => {
    if (a.startsWith(`${name}=`)) return [a.slice(name.length + 1)]
    return a === name && argv[i + 1] !== undefined && !argv[i + 1]?.startsWith('--')
      ? [argv[i + 1] as string]
      : []
  })

export const parseArgs = (argv: readonly string[]): Options => {
  const scheme = flagValue(argv, '--scheme') ?? 'light'
  if (scheme !== 'light' && scheme !== 'dark')
    throw new Error(`--scheme must be light or dark, got \`${scheme}\``)
  const num = (name: string, fallback: number): number => {
    const raw = flagValue(argv, name)
    if (raw === undefined) return fallback
    const n = Number(raw)
    if (!Number.isFinite(n) || n <= 0) throw new Error(`${name} must be a positive number`)
    return n
  }
  // Same rule as `capture-console.ts`: a filter that cannot be parsed FAILS,
  // because the two outcomes of "narrow this to one page" are one page or an
  // error — and "every page" is neither.
  const only = allValues(argv, '--only')
  if (only.length === 0 && argv.some((a) => a === '--only' || a.startsWith('--only=')))
    throw new Error('--only was given but no value could be read from it')
  const clock = flagValue(argv, '--clock')
  return {
    base: flagValue(argv, '--base') ?? DEFAULT_BASE,
    routes: flagValue(argv, '--routes') ?? DEFAULT_ROUTES,
    boards: flagValue(argv, '--boards'),
    map: flagValue(argv, '--map') ?? DEFAULT_MAP,
    out: flagValue(argv, '--out') ?? DEFAULT_OUT,
    from: flagValue(argv, '--from'),
    scheme,
    signIn: argv.includes('--sign-in'),
    envFile: flagValue(argv, '--env') ?? DEFAULT_ENV,
    email: flagValue(argv, '--email'),
    password: flagValue(argv, '--password'),
    only,
    diff: argv.includes('--diff'),
    requireBoardFonts: argv.includes('--require-board-fonts'),
    viewport: num('--viewport', DEFAULT_VIEWPORT),
    timeout: num('--timeout', 60_000),
    selectors: flagValue(argv, '--selectors'),
    ...(clock === undefined ? {} : { clock: parseClock(clock).toISOString() }),
    dataset: flagValue(argv, '--dataset') ?? DEFAULT_DATASET,
    mapExplicit: argv.some((a) => a === '--map' || a.startsWith('--map=')),
    drawnOnly: argv.includes('--drawn-only'),
  }
}

/** Read the collected sides back out of a `structure.json`. */
export const readSides = (raw: unknown): readonly SideStructure[] => {
  const sides = (raw as { sides?: unknown } | null | undefined)?.sides
  if (!Array.isArray(sides))
    throw new TypeError('--from needs a structure.json with a `sides` array')
  return sides as readonly SideStructure[]
}

/**
 * Whether a collected `structure.json` is a TEMPLATE report — its `selectors`
 * block is a template selector config (it has `name`), where a console report
 * records `{ section, drawing }`. Decides whether `--from` maps the vocabulary.
 */
export const isTemplateReport = (raw: unknown): boolean => {
  const selectors = (raw as { selectors?: unknown } | null | undefined)?.selectors
  return typeof selectors === 'object' && selectors !== null && 'name' in selectors
}

/** Whether a collected `structure.json` was collected with `--drawn-only`. */
const isDrawnOnlyReport = (raw: unknown): boolean =>
  (raw as { drawnOnly?: unknown } | null | undefined)?.drawnOnly === true

/**
 * Refuse a `--drawn-only` that cannot be honoured, rather than print a report
 * that looks filtered and is not.
 *
 * The filter needs each live node's CHILDREN — a text descended through may
 * hold a drawn button — and `structure.json` records the ranked rows only. So a
 * report collected without the flag cannot be filtered after the fact: the
 * answer is a re-collection, and saying so beats a flat approximation that
 * would drop the button with its parent.
 */
export const assertDrawnOnlyUsable = (
  options: Pick<Options, 'drawnOnly' | 'from' | 'selectors'>,
  fromReport: unknown
): void => {
  if (!options.drawnOnly) return
  if (options.from === undefined) {
    if (options.selectors === undefined)
      throw new Error('--drawn-only is template mode only: pass --selectors and a pair --map')
    return
  }
  if (!isTemplateReport(fromReport))
    throw new Error('--drawn-only: this structure.json is a console report, not a template one')
  if (!isDrawnOnlyReport(fromReport))
    throw new Error(
      '--drawn-only: this structure.json was collected without it, and the live tree the ' +
        'filter needs is not recorded in it. Re-collect with --drawn-only.'
    )
}

/**
 * Resolve the console targets and the board targets, joined by slug.
 *
 * `--only` is applied per side but VALIDATED once, against the union — and that
 * split is the whole subtlety here. `selectTargets` throws when a slug matches
 * nothing, which is right for a capture (one corpus, one list) and wrong for
 * this report: a slug legitimately exists on one side and not the other, which
 * is the single most interesting thing this oracle reports. Narrowing with
 * `selectTargets` per side would reject `--only <slug>` for any page whose
 * board has not been drawn yet — exactly the pages a reviewer looks at first.
 *
 * The property `selectTargets` exists for is kept: a slug that matches NEITHER
 * side is a typo, and it fails naming the value rather than leaving a shorter
 * run that still looks successful.
 */
const resolveTargets = (
  options: Options
): { readonly console: readonly CaptureTarget[]; readonly board: readonly CaptureTarget[] } => {
  const consoleAll = parseRoutesDocument(
    JSON.parse(readFileSync(options.routes, 'utf8')) as unknown
  )
  const boardAll =
    options.boards === undefined
      ? []
      : ((present) =>
          targetsFromBoardMap(JSON.parse(readFileSync(options.map, 'utf8')) as unknown).filter(
            (t) => present.has(t.path.slice(1))
          ))(new Set(listDirSync({ root: resolve(options.boards) }).map((abs) => basename(abs))))
  const unmatched = options.only.filter(
    (slug) => ![...consoleAll, ...boardAll].some((t) => t.slug === slug)
  )
  if (unmatched.length > 0)
    throw new Error(
      `--only named ${String(unmatched.length)} slug(s) that neither side has: ` +
        `${unmatched.join(', ')}. ${String(consoleAll.length)} route(s) and ` +
        `${String(boardAll.length)} board(s) were resolved; check the spelling against ` +
        'routes.json and board-map.json'
    )
  const narrow = (all: readonly CaptureTarget[]): readonly CaptureTarget[] =>
    options.only.length === 0 ? all : all.filter((t) => options.only.includes(t.slug))
  return { console: narrow(consoleAll), board: narrow(boardAll) }
}

const collect = async (options: Options): Promise<readonly SideStructure[]> => {
  const targets = resolveTargets(options)
  const boardServer = options.boards === undefined ? undefined : serveBoards(options.boards)
  const browser: Browser = await chromium.launch()
  const sides: SideStructure[] = []
  const failures: string[] = []
  try {
    const context = await browser.newContext({
      viewport: { width: options.viewport, height: 900 },
      colorScheme: options.scheme,
    })
    await context.addInitScript(
      `try { window.localStorage.setItem('theme', '${options.scheme}') } catch {}`
    )
    await context.route('**/__sovrium_dev/**', (route) => {
      void route.abort().catch(() => undefined)
    })
    try {
      if (options.signIn) {
        await signIn(context, options)
        printJournal(TAG, `Signed in to ${options.base}`)
      }
      for (const [side, list] of [
        ['console', targets.console],
        ['board', targets.board],
      ] as const) {
        for (const target of list) {
          const path =
            options.scheme === 'dark' && target.darkPath !== undefined
              ? target.darkPath
              : target.path
          const origin = side === 'board' ? (boardServer?.origin ?? options.base) : options.base
          try {
            const read = await collectOne({
              context,
              url: `${origin}${path}`,
              side,
              slug: target.slug,
              options,
            })
            sides.push(read)
            printJournal(
              TAG,
              `${target.slug} (${side}): ${String(read.sections.length)} section(s), ` +
                `${String(read.sections.reduce((n, s) => n + s.drawings, 0))} drawing(s), ` +
                `${String(read.totalHeight)}px`
            )
          } catch (error) {
            failures.push(
              `${target.slug} (${side}): ${error instanceof Error ? error.message : String(error)}`
            )
          }
        }
      }
    } finally {
      await context.close()
    }
  } finally {
    await browser.close()
    boardServer?.stop()
  }
  for (const failure of failures) printJournalError(TAG, failure)
  if (failures.length > 0)
    throw new Error(`${String(failures.length)} page(s) could not be read; see above`)
  return sides
}

let unreadSides = 0 // a template run's unreadable sides: the report keeps the rest, exit 1

/**
 * Template mode: collect both sides of every pair and add each side's chrome.
 * Refuses the console's defaults: a template needs a PAIR map (`--map`) and its
 * boards' scratch copy (`--boards`), never `board-map.json`.
 */
const collectTemplateSides = async (
  options: Options,
  selectors: SelectorConfig
): Promise<readonly SideStructure[]> => {
  if (options.boards === undefined || !options.mapExplicit)
    throw new Error('--selectors (template mode) needs --boards <scratch dir> and --map <pair map>')
  const { sides, failures } = await collectTemplate(
    { ...options, boards: options.boards },
    selectors
  )
  for (const failure of failures) printJournalError(TAG, failure)
  if (failures.length > 0 && sides.length === 0)
    throw new Error(`${String(failures.length)} side(s) could not be read; see above`)
  unreadSides = failures.length
  for (const side of sides)
    printJournal(
      TAG,
      `${side.slug} (${side.side}): ${String(side.sections.length)} component(s)` +
        (side.drawnOnly === undefined
          ? ''
          : ` drawn-only of ${String(side.drawnOnly.unfiltered)} live`) +
        `, ${String(side.sections.reduce((n, s) => n + s.drawings, 0))} nested, ` +
        `${String(Object.values(side.unrenderedStamps).reduce((n, c) => n + c, 0))} unrendered, ` +
        `${side.behindModal === undefined ? '' : `${String(side.behindModal)} behind a modal, `}${String(side.totalHeight)}px`
    )
  return sides.map((side) => ({ ...side, chrome: chromeOf(side.sections, side.totalHeight) }))
}

/** Print the per-page table, and return the number of pages that are not clean. */
const reportDiff = (diffs: readonly PageDiff[]): number => {
  let dirty = 0
  for (const page of diffs) {
    // The chrome and drawn-only lines ride with the page whatever its verdict:
    // on a G3-clean page far apart in pixels, they are the only line saying why.
    const drawnOnly = formatDrawnOnlyLine(
      page,
      page.rows.filter((row) => row.consoleHeight !== null).length
    )
    const trailer = [
      ...(page.chromeDelta === null || page.chromeDelta === 0 ? [] : [formatChromeLine(page)]),
      ...(drawnOnly === undefined ? [] : [drawnOnly]),
      ...(page.unstampedHooks === undefined ? [] : [formatUnstampedHooksLine(page.unstampedHooks)]),
      ...(page.unrenderedStamps === undefined
        ? []
        : [formatUnrenderedStampsLine(page.unrenderedStamps)]),
      ...(page.textDiffs === undefined
        ? []
        : [formatTextBlock(page.textDiffs, page.textRuns ?? 0)]),
    ]
    if (page.structural === 0) {
      const head = `${page.slug}: structural 0`
      // Journal, not warning: G3 passed; the delta explains G2, not G3.
      printJournal(TAG, trailer.length === 0 ? head : [head, ...trailer].join('\n'))
      continue
    }
    dirty += 1
    printJournalWarning(
      TAG,
      [
        `${page.slug}: structural ${String(page.structural)} of ${String(page.rows.length)} ` +
          `section(s); total height ${page.totalHeightDelta === null ? '—' : String(page.totalHeightDelta)}px`,
        ...page.rows.filter((row) => !isCleanRow(row)).map(formatDiffRow),
        ...trailer,
      ].join('\n')
    )
  }
  return dirty
}

const main = async (argv: readonly string[]): Promise<number> => {
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(HELP)
    return 0
  }
  const options = parseArgs(argv)
  const template =
    options.selectors === undefined
      ? undefined
      : parseSelectorConfig(JSON.parse(readFileSync(options.selectors, 'utf8')) as unknown)
  const fromReport =
    options.from === undefined
      ? undefined
      : (JSON.parse(readFileSync(options.from, 'utf8')) as unknown)
  assertDrawnOnlyUsable(options, fromReport)
  const sides =
    fromReport !== undefined
      ? readSides(fromReport).filter(
          (s) => options.only.length === 0 || options.only.includes(s.slug)
        )
      : template !== undefined
        ? await collectTemplateSides(options, template)
        : await collect(options)
  // DEC-183: template G3 pairs through the stamp vocabulary; the console never does.
  const templateRun =
    fromReport === undefined ? template !== undefined : isTemplateReport(fromReport)
  const diffs = options.diff
    ? diffAll(sides, templateRun ? canonicalLiveType : undefined)
    : undefined

  if (options.from === undefined) {
    const report = {
      generatedAt: new Date().toISOString(),
      base: options.base,
      boards: options.boards ?? null,
      scheme: options.scheme,
      selectors: template ?? { section: SECTION_SELECTOR, drawing: DRAWING_SELECTOR },
      ...(options.drawnOnly ? { drawnOnly: true } : {}),
      sides,
      diff: diffs ?? null,
    }
    const dir = join(options.out, '..')
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    writeFileSync(options.out, `${JSON.stringify(report, null, 2)}\n`)
    console.log(`→ ${options.out}`)
  }

  if (unreadSides > 0) printJournalError(TAG, `${String(unreadSides)} side(s) could not be read`)
  if (diffs === undefined) return unreadSides > 0 ? 1 : 0
  const dirty = reportDiff(diffs)
  printJournal(
    TAG,
    `${String(diffs.length - dirty)} of ${String(diffs.length)} page(s) are structural 0`
  )
  const textPages = diffs.filter((page) => page.textDiffs !== undefined)
  // G3-text never decides the exit code: it is reported beside G3, not in it.
  if (textPages.length > 0)
    printJournal(
      TAG,
      `${String(textPages.filter((page) => page.textDiffs?.length === 0).length)} of ` +
        `${String(textPages.length)} page(s) are G3-text 0`
    )
  return dirty > 0 || unreadSides > 0 ? 1 : 0
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2)).catch((error: unknown) => {
    printJournalError(TAG, error instanceof Error ? error.message : String(error))
    return 1
  })
}
