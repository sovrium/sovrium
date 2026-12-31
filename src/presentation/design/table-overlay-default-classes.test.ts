/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  TABLE_EDITOR_PROSE_WIDTH,
  computeTableDialogBodyClasses,
  computeTableDialogPanelClasses,
  computeTableDialogPositionerClasses,
  computeTableDialogTitleClasses,
  computeTableFormDialogClasses,
  computeTableDropZoneClasses,
  computeTableEditorFooterClasses,
  computeTableEditorLabelClasses,
  computeTableEditorListClasses,
  computeTableEditorListRowClasses,
  computeTableEditorPopoverClasses,
  computeTableEditorStripClasses,
  computeTablePreviewGridCellClasses,
  computeTableToastClasses,
} from './table-default-classes'
import * as overlayHalf from './table-overlay-default-classes'

/** The utilities Tailwind resolves on the padding axis. */
const paddingUtilities = (classes: string): readonly string[] =>
  classes.split(' ').filter((c) => /^p[xytrblse]?-/.test(c))

describe('table-overlay-default-classes', () => {
  // ──────────────────────────────────────────────────────────────────────────
  // THE SPLIT ITSELF
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * Every name is imported here from `table-default-classes`, not from the
   * module that defines them — which is the assertion, not an accident of
   * convenience. The overlay half exists because the grid's vocabulary does not
   * fit under one `max-lines` cap; it is a split for LENGTH, and the only thing
   * that keeps it from becoming a split for MEANING is that no call site ever
   * has to know which half a computer lives in.
   *
   * A name that stops being re-exported breaks this file before it breaks a
   * component, and it breaks it at the import rather than at an assertion.
   */
  test('the overlay half is reachable through the grid recipe, not only its own module', () => {
    expect(computeTableEditorPopoverClasses({ layout: 'stacked' })).toBe(
      overlayHalf.computeTableEditorPopoverClasses({ layout: 'stacked' })
    )
    expect(computeTableDialogPanelClasses({ width: 'grid' })).toBe(
      overlayHalf.computeTableDialogPanelClasses({ width: 'grid' })
    )
    expect(computeTableToastClasses({ tone: 'error' })).toBe(
      overlayHalf.computeTableToastClasses({ tone: 'error' })
    )
    expect(TABLE_EDITOR_PROSE_WIDTH).toBe('w-72')
  })

  // ──────────────────────────────────────────────────────────────────────────
  // CELL EDITOR
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * The popover owns its own stacking and offset. Four call sites open one over
   * their own `<td>` at the frame's origin, and spelling `absolute … z-20` four
   * times is how one of them ends up at `z-10` and opens BEHIND the next row's
   * frozen column.
   */
  test('a cell editor positions and stacks itself', () => {
    const out = computeTableEditorPopoverClasses()
    expect(out).toContain('absolute')
    expect(out).toContain('z-20')
  })

  /**
   * `shadow-lg`, where the toolbar menus take `shadow-md`. A menu is anchored
   * beside the button that opened it and stays on the page; a cell editor covers
   * the row it edits and has to read as being in front of it.
   */
  test('a cell editor sits above the row it covers, not beside it', () => {
    const out = computeTableEditorPopoverClasses()
    expect(out).toContain('shadow-[var(--shadow-lg,')
    expect(out).not.toContain('shadow-[var(--shadow-md,')
    expect(out).toContain('bg-card')
    expect(out).toContain('border-border')
  })

  /**
   * The two interiors resolve on the SAME axis rather than one overriding the
   * other. Appending `p-0 gap-0` to the padded string would express the same
   * intent and not work: two utilities setting one property are resolved by
   * Tailwind's emission order, not by their order in a class list, so which
   * padding won would not be the recipe's decision to make.
   */
  test('padded and stacked each declare ONE padding, never two competing ones', () => {
    for (const layout of ['padded', 'stacked'] as const) {
      expect(paddingUtilities(computeTableEditorPopoverClasses({ layout }))).toHaveLength(1)
    }
    expect(computeTableEditorPopoverClasses({ layout: 'padded' })).toContain('p-2.5')
    expect(computeTableEditorPopoverClasses({ layout: 'stacked' })).toContain('p-0')
  })

  test('the default interior is the padded one', () => {
    expect(computeTableEditorPopoverClasses()).toBe(
      computeTableEditorPopoverClasses({ layout: 'padded' })
    )
  })

  /**
   * The list is LAYOUT ONLY. Carrying the border, the fill and the elevation
   * itself would make it a popover in its own right — so a picker that hangs a
   * link-count strip beneath it would produce two stacked surfaces with a seam
   * between them.
   */
  test('the candidate list is layout only; the chrome belongs to the popover once', () => {
    const out = computeTableEditorListClasses()
    expect(out).not.toContain('border')
    expect(out).not.toContain('bg-[')
    expect(out).not.toContain('shadow-')
    expect(out).toContain('overflow-auto')
  })

  /**
   * Active and hover are ONE paint reached two ways. Two literals would be two
   * paints that can drift, and a keyboard reader would land on a different
   * highlight from the one a pointer reader sees.
   */
  test('a keyboard-active row and a hovered row take the same well', () => {
    expect(computeTableEditorListRowClasses({ active: true })).toContain('bg-muted')
    expect(computeTableEditorListRowClasses()).toContain('hover:bg-muted')
  })

  /**
   * Tailwind v4 defaults an uncoloured `border-*` to `currentColor`, so a strip
   * that inherited nothing would draw its divider in whatever the text colour
   * happens to be — the error tone under a refused create, the muted foreground
   * under a load-more. Three strips, three different rules, none of them the
   * border token.
   */
  test('a stacked strip names its rule colour rather than inheriting currentColor', () => {
    expect(computeTableEditorStripClasses()).toContain('border-border')
  })

  /**
   * The footer carries no padding of its own: one of the strips it sits beside
   * is a button that already has padding from the list-row recipe, and a second
   * `px-2 py-1` here would be that one twice.
   */
  test('the editor footer right-aligns and adds no box of its own', () => {
    const out = computeTableEditorFooterClasses()
    expect(out).toContain('justify-end')
    expect(paddingUtilities(out)).toHaveLength(0)
  })

  // ──────────────────────────────────────────────────────────────────────────
  // DIALOG
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * The positioner and the panel are two elements, and the separation is what
   * makes an outside click work: the layer fills the viewport, so a click beside
   * the card lands on it rather than on the page. A panel that positioned itself
   * — which is what the platform's own dialog recipe does — would change what
   * clicking beside a grid dialog does.
   */
  test('the layer positions; the panel is positionless', () => {
    const positioner = computeTableDialogPositionerClasses()
    expect(positioner).toContain('fixed')
    expect(positioner).toContain('inset-0')
    expect(positioner).toContain('items-center')
    expect(positioner).toContain('justify-center')

    const panel = computeTableDialogPanelClasses()
    expect(panel).not.toContain('fixed')
    expect(panel).not.toContain('inset-0')
    expect(panel).not.toContain('-translate-x-1/2')
  })

  /**
   * The layer's `p-4` is what keeps a card off the edge of a short viewport. It
   * is the LAYER's padding rather than the card's margin, so a card that grows
   * to `max-h-dvh` still stops short on every side.
   */
  test('the layer holds the gutter a tall card needs', () => {
    expect(computeTableDialogPositionerClasses()).toContain('p-4')
  })

  /**
   * Two widths and no more. A `confirm` asks a question in a sentence; a `grid`
   * holds a preview of rows about to become table rows, and a reader checking a
   * mapping against the columns behind the dialog needs the columns to still be
   * columns.
   */
  test('a confirm and a preview are the only two dialog widths', () => {
    expect(computeTableDialogPanelClasses({ width: 'confirm' })).toContain('max-w-sm')
    expect(computeTableDialogPanelClasses({ width: 'grid' })).toContain('max-w-3xl')
    expect(computeTableDialogPanelClasses()).toBe(
      computeTableDialogPanelClasses({ width: 'confirm' })
    )
  })

  test('every dialog card is base-nova dialog-content: popover fill, xl radius, a ring', () => {
    for (const width of ['confirm', 'grid'] as const) {
      const out = computeTableDialogPanelClasses({ width })
      expect(out).toContain('bg-popover')
      expect(out).toContain('rounded-xl')
      expect(out).toContain('ring-foreground/10')
      expect(paddingUtilities(out)).toEqual(['p-4'])
    }
  })

  test('the create-record form is the same surface, centring itself', () => {
    const out = computeTableFormDialogClasses()
    expect(out).toContain('bg-popover')
    expect(out).toContain('-translate-x-1/2')
    expect(out).toContain('max-h-dvh')
  })

  /**
   * A grid dialog names a mechanical step — Import CSV, Save view — over a
   * surface whose densest type is `text-xs`. At `text-xl` it would read as a
   * page title rather than the caption of a box the reader opened deliberately
   * and will close in a moment.
   */
  test('a dialog title is a caption, not a page heading', () => {
    const out = computeTableDialogTitleClasses()
    expect(out).toContain('text-base')
    expect(out).not.toContain('text-xl')
    expect(out).toContain('font-medium')
  })

  test('a dialog body line is the same step and tone as every other explanation', () => {
    const out = computeTableDialogBodyClasses()
    expect(out).toContain('text-sm')
    expect(out).toContain('text-muted-foreground')
  })

  /**
   * A dashed rule at border tone disappears at this weight, which is why it
   * takes a step darker than any solid rule on the surface.
   */
  test('the drop zone dashes a rule dark enough to survive being dashed', () => {
    const out = computeTableDropZoneClasses()
    expect(out).toContain('border-dashed')
    expect(out).toContain('border-muted-foreground')
    expect(out).not.toContain('border-border')
  })

  /**
   * The preview tables show rows that are ABOUT to become grid rows, and are
   * drawn as them. Adopting the grid's own header/body split is what lets a
   * reader check a preview against the table behind the dialog.
   */
  test('a preview header takes the strong rule and a preview row the plain one', () => {
    const header = computeTablePreviewGridCellClasses({ kind: 'header' })
    const data = computeTablePreviewGridCellClasses({ kind: 'data' })
    expect(header).toContain('border-input')
    expect(data).toContain('border-border')
    expect(data).not.toContain('border-strong')
  })

  test('a preview cell rules only its bottom edge — never a full box', () => {
    for (const kind of ['header', 'data'] as const) {
      const out = computeTablePreviewGridCellClasses({ kind })
      expect(out).toContain('border-b')
      expect(out).not.toMatch(/(^| )border( |$)/)
    }
  })

  // ──────────────────────────────────────────────────────────────────────────
  // TOAST
  // ──────────────────────────────────────────────────────────────────────────

  /**
   * Two tones and no more. `error` takes the SOFT error pair rather than the
   * solid one, because a toast is read and dismissed rather than actioned. An
   * inverted slab — the foreground colour used as a fill — is the one treatment
   * the design reserves for a tooltip, and no token exists for a control on an
   * inverted ground.
   */
  test('an error toast is soft, and neither tone inverts the surface', () => {
    const error = computeTableToastClasses({ tone: 'error' })
    expect(error).toContain('bg-destructive/10')
    expect(error).toContain('text-destructive')
    expect(error).not.toMatch(/(^|\s)bg-foreground(\s|$)/)

    const neutral = computeTableToastClasses()
    expect(neutral).toContain('bg-card')
    expect(neutral).not.toMatch(/(^|\s)bg-foreground(\s|$)/)
    expect(neutral).not.toContain('white/10')
  })

  test('both tones share one box, so the two read as one kind of strip', () => {
    for (const tone of ['neutral', 'error'] as const) {
      const out = computeTableToastClasses({ tone })
      expect(out).toContain('rounded-[var(--radius-md,')
      expect(out).toContain('shadow-[var(--shadow-lg,')
      expect([...paddingUtilities(out)].sort()).toEqual(['px-3', 'py-2'])
    }
  })

  /**
   * A caption inside a cell editor labels the control beside it and must not
   * compete with the values the reader is there to choose between.
   */
  test('an editor caption is muted and one step below its control', () => {
    const out = computeTableEditorLabelClasses()
    expect(out).toContain('text-xs')
    expect(out).toContain('text-muted-foreground')
  })
})
