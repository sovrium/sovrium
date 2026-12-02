/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  BUTTON_H,
  CONTROL_H,
  rule,
  where,
  whereThen,
} from '@/infrastructure/css/theme/control-scale-selectors'

/**
 * The reach rules of the control-sizing block: under
 * `design.density.controls: scaled`, the controls the re-based unit cannot
 * size (a literal size, a size their look depends on, or no recipe at all)
 * are given at least `buttonH` to press, and a few icon-only controls show
 * the word they are named by. Emitted by `generateControlScaleLayer`, so
 * nothing here reaches an app that keeps its controls fixed.
 */

/** A data grid's sort buttons, whose own box is padded to a 24px target. */
const SORT_CONTROLS = ['button[data-sort-control]'] as const

/**
 * Controls drawn smaller than a finger at a size no re-based unit reaches (a
 * literal size, or one their look depends on): a folding sidebar's fold
 * control, a sidebar entry's unfold chevron, a data grid's sort buttons and
 * checkboxes, and a switch. Each keeps
 * its look and is given a hit area at least `buttonH` square, centred on it,
 * by a transparent pseudo-element: a press on it lands on the control.
 */
const HIT_TARGETS = [
  // Placed on the header bar's centre line, so its box keeps its size
  '[data-slot=sidebar-trigger][data-sidebar=trigger]',
  '[data-slot=sidebar-menu-action]',
  ...SORT_CONTROLS,
  '[data-slot=checkbox]>input[type=checkbox]',
  '[data-slot=switch]',
] as const

/**
 * The link a grid cell holds alone (an address, a web page), which clips its
 * own overflow (a long address is cut short), so no pseudo-element reaches
 * past it: its box is padded to `buttonH` high around its line, the padding
 * taken back by an equal negative margin so the row keeps its height, and it
 * stands as a block as wide as its words, so the cell centres it exactly.
 */
const PADDED_LINKS = ['[data-slot=table-cell]>a[href]:not([data-row-link])'] as const

/**
 * A breadcrumb's links, which may stand at the very top of a page where no
 * area above them can be pressed: each line drawn `buttonH` high, the word
 * centred in it, whatever display a trail gives the link (one that truncates
 * a long crumb makes it a block).
 */
const TALL_LINKS = ['[data-slot=breadcrumb-link]'] as const

/**
 * A data grid's selection column: its header and body cells, each holding one
 * checkbox, and the column a full-width grid fixes in its `<colgroup>`. The
 * cell clips its overflow, so the checkbox's hit area can only be as wide as
 * the column: it is widened to `buttonH`, the checkbox centred in it.
 */
const SELECTION_CELLS = [
  '[data-slot=table-head]:has(>div>[data-slot=checkbox])',
  '[data-slot=table-cell]:has(>[data-slot=checkbox]:only-child)',
] as const
const SELECTION_COLUMN = ['col[data-selection-column]'] as const

/**
 * The resize handle along the selection header's edge, which would cover the
 * end of its checkbox's reach: a column holding one checkbox has nothing to
 * resize, so the handle lets a press through.
 */
const SELECTION_RESIZE_HANDLE = [
  '[data-slot=table-head]:has(>div>[data-slot=checkbox])>[data-resize-handle]',
] as const

/**
 * The hit area of {@link HIT_TARGETS}: the control becomes the containing block
 * of a transparent `::before` at least `buttonH` square, centred on it. The
 * position only where none is set (`:where`), so a control placed absolutely
 * stays so.
 */
const hitAreaRules = (): readonly string[] => [
  ...rule(where(HIT_TARGETS), ['position: relative;']),
  ...rule(whereThen(HIT_TARGETS, '::before'), [
    "content: '';",
    'position: absolute;',
    'top: 50%;',
    'left: 50%;',
    `width: max(100%,${BUTTON_H});`,
    `height: max(100%,${BUTTON_H});`,
    'transform: translate(-50%,-50%);',
  ]),
]

/**
 * A data grid's body rows, at least `buttonH` tall: a cell clips what it holds,
 * so a row shorter than the targets it carries would cut their reach. A row's
 * height is a minimum in table layout, so a taller row keeps its height.
 */
const GRID_BODY_ROWS = ['[data-slot=table-body]>[data-slot=table-row]'] as const

/** The rows of {@link GRID_BODY_ROWS}. */
const gridRowRules = (): readonly string[] => [
  ...rule(where(GRID_BODY_ROWS), [`height: ${BUTTON_H};`]),
]

/** The padding that brings one line of a link to `buttonH`, never negative. */
const LINK_PAD = `max(0px,calc((${BUTTON_H} - 1lh)/2))`

/** The hit area of {@link PADDED_LINKS} and {@link TALL_LINKS}. */
const linkReachRules = (): readonly string[] => [
  // `[href]` outside the `:where`, so the block display outweighs the link's
  // own `inline-block` class, which this block is emitted after
  ...rule(whereThen(PADDED_LINKS, '[href]'), [
    'display: block;',
    'width: fit-content;',
    `padding-block: ${LINK_PAD};`,
    `margin-block: calc(-1*${LINK_PAD});`,
  ]),
  ...rule(where(TALL_LINKS), [`line-height: ${BUTTON_H};`]),
]

/**
 * The selection column of {@link SELECTION_CELLS}: `buttonH` wide, its
 * checkbox (four ordinary units, half of `controlH`) centred. `[data-slot]`
 * outside the `:where` outweighs the cell's own width and padding classes,
 * which this block is emitted after; the full-width grid's column carries its
 * width inline, which only `!important` outweighs.
 */
const selectionColumnRules = (): readonly string[] => [
  ...rule(whereThen(SELECTION_CELLS, '[data-slot]'), [
    `width: ${BUTTON_H};`,
    `padding-inline: max(0px,calc((${BUTTON_H} - ${CONTROL_H}/2)/2));`,
  ]),
  ...rule(where(SELECTION_COLUMN), [`width: ${BUTTON_H} !important;`]),
  ...rule(where(SELECTION_RESIZE_HANDLE), ['pointer-events: none;']),
]

/**
 * A record sheet's own controls, drawn with no button recipe: Previous and
 * Next, Copy link and More actions, the items of its More actions menu, its
 * tabs, its footer's buttons, and the answers of the question a delete asks.
 * Each grows to at least `buttonH` high, its word centred.
 */
const SHEET_CONTROLS = [
  '[data-slot=sheet-header] nav>button',
  '[data-slot=sheet-record-actions]>button',
  '[data-slot=sheet-content] [role=menu]>[role=menuitem]',
  '[data-slot=sheet-content] [role=tablist]>[role=tab]',
  '[data-slot=sheet-footer] button',
  '[data-slot=sheet-content] [role=alertdialog]>[data-slot=button]',
] as const

/** The word an icon-only control shows beside its icon under scaled controls. */
const SCALED_WORDS = ['[data-scaled-word]'] as const

/** A control holding such a word: its box follows the word instead of its icon's square. */
const WORDED_CONTROLS = [':has(>[data-scaled-word])'] as const

/** A record sheet whose close button shows its word: the header keeps clear of it. */
const WORDED_SHEET_HEADERS = [
  '[data-slot=sheet-content]:has([data-slot=sheet-close]>[data-scaled-word]) [data-slot=sheet-header]',
] as const

/**
 * The record sheet's controls and the worded icon controls. A suffix outside
 * each `:where` outweighs the `hidden`, `size-*` and `pr-*` classes it
 * answers, which this block is emitted after.
 */
const sheetAndWordRules = (): readonly string[] => [
  ...rule(where(SHEET_CONTROLS), [`min-height: ${BUTTON_H};`]),
  ...rule(whereThen(SCALED_WORDS, '[data-scaled-word]'), ['display: inline;']),
  ...rule(whereThen(WORDED_CONTROLS, ':has(>[data-scaled-word])'), [
    'width: auto;',
    `min-width: ${BUTTON_H};`,
    `min-height: ${BUTTON_H};`,
    `padding-inline: calc(${BUTTON_H}/4);`,
    `gap: calc(${BUTTON_H}/8);`,
  ]),
  ...rule(whereThen(WORDED_SHEET_HEADERS, '[data-slot]'), [
    `padding-right: calc(${BUTTON_H}*2 + 0.5rem);`,
  ]),
]

/** Every reach rule, in the order the block emits them. */
export const controlReachRules = (): readonly string[] => [
  ...hitAreaRules(),
  ...gridRowRules(),
  ...linkReachRules(),
  ...selectionColumnRules(),
  ...sheetAndWordRules(),
]
