/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The ONE place where G3 translates between the two stamp vocabularies of
 * template mode: the board's `data-kit` and the renderer's `data-component-type`.
 *
 * ## Why the two vocabularies differ, and who settled it
 *
 * For every component but two, the word a board stamps and the word the
 * renderer stamps are the same, because both are the schema's type literal.
 * The two exceptions are DELIBERATE and settled by DEC-183
 * (`docs/user-stories/decisions.md`): `data-component-type` names the rendered
 * SURFACE, and the record-bound grid is stamped `data-table` while the
 * record-bound Gantt is stamped `data-timeline` — although the board, and the
 * schema, call them `table` and `timeline`. **The stamps stay; the harness
 * maps.** So this table is the harness's half of that decision, and the fix for
 * a new divergence is a row here, never a re-stamp in `src/`.
 *
 * ## The shape: board type → the live surfaces that draw it
 *
 * Plural, because one board type can be drawn by more than one live surface: a
 * `table` with authored `tableRows` still stamps `table`, one bound to records
 * stamps `data-table`, and the board draws both as `table`. A row therefore
 * names the board type ITSELF when it keeps that surface too — an omitted
 * identity would read as "this surface never stamps its own name".
 *
 * The join runs the other way — the live side is CANONICALISED into board
 * vocabulary ({@link canonicalLiveType}) — because only that direction is a
 * function: several live surfaces may map to one board type, but a live surface
 * may belong to one board type only (asserted in the test beside this file).
 * The raw live stamp is never overwritten in `structure.json`; the report only
 * pairs through this table, and names the live surface on the row it paired.
 *
 * ## What is NOT here, and why
 *
 * A live name that is not a `data-component-type` STAMP is not a vocabulary
 * difference — it is a missing stamp, and mapping it would hide the defect.
 * Examples: `record-drawer`, `sidebar-drawer` and `auth-form` are island
 * markers (`data-island`), and `docs-sidebar-nav`, `markdown-toc` and
 * `markdown` are `data-component` hooks. They read through the selector
 * config's `unstamped` block and stay unclean until the renderer stamps them.
 *
 * @see scripts/harness/console-capture/README.md — "The stamp vocabulary"
 */

/**
 * Board kit type → the live `data-component-type` values that draw it.
 *
 * Evidence per row lives in the README; both rows are DEC-183's.
 */
export const STAMP_VOCABULARY: Readonly<Record<string, readonly string[]>> = {
  table: ['table', 'data-table'],
  timeline: ['timeline', 'data-timeline'],
}

/** Live stamp → board type, the inverse the join actually runs on. */
const LIVE_TO_BOARD: ReadonlyMap<string, string> = new Map(
  Object.entries(STAMP_VOCABULARY).flatMap(([board, lives]) =>
    lives.map((live) => [live, board] as const)
  )
)

/**
 * The board type a live stamp pairs as. A stamp absent from the table passes
 * through unchanged — which is every stamp but the DEC-183 surfaces.
 */
export const canonicalLiveType = (live: string): string => LIVE_TO_BOARD.get(live) ?? live
