/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `table` grid's whole class vocabulary, from ONE import.
 *
 * The recipes live in eight sibling modules, split by the ELEMENT they draw
 * (listed below). This module republishes them and nothing else: it declares no
 * class, computes nothing, and holds no `v(…)` site.
 *
 * ## Who imports the leaf instead
 * An island outside the grid itself, or a part shared with one (a picker, an
 * editor, a dialog), imports the leaf module that declares the name it needs:
 * this barrel brings all eight into the browser code of whatever reaches it.
 *
 * ## Why one name
 * Both sides of the SSR/island seam import the grid's vocabulary from here, so which
 * sibling holds a recipe can change without touching them. The basename also carries
 * meaning: `arbitrary-var-safelist.ts` collects recipe files by the
 * `-default-classes.ts` suffix, so every sibling keeps it, and the barrel keeps it too
 * so the family's names are uniform.
 *
 * ## Why every name is written out
 * `export * from` would be shorter and is deliberately not used: a tool that
 * compares export SETS cannot enumerate a star, so a split that replaced one
 * with nothing would pass. An explicit list is also the only place a reader can
 * see the grid's surface as one thing, which is what a caller reaching for this
 * file wants.
 *
 * ## Where the parts are
 *   - `table-shell-default-classes.ts`    frame, `<table>`, `<thead>`, `<th>`
 *   - `table-sort-default-classes.ts`     a sortable header's button and glyph
 *   - `table-body-default-classes.ts`     `<tbody>`, rows, cells, cursor, selection
 *   - `table-group-default-classes.ts`    groups, summary, empty, skeleton, add row
 *   - `table-toolbar-default-classes.ts`  toolbar buttons, search hit
 *   - `table-pager-default-classes.ts`    pager, bulk bar
 *   - `table-panel-default-classes.ts`    panel, save status, chip, row actions
 *   - `table-overlay-default-classes.ts`  everything the grid opens IN FRONT of itself
 *   - `table-class-swap.ts`               the one token swap three of them share
 *
 * The line between this family and the overlay module is a question about the
 * element and not about line counts: a toolbar PANEL is a band inside the grid's
 * own frame, a toolbar MENU floats over the rows.
 */

export {
  computeTableShellClasses,
  computeTableElementClasses,
  computeTableHeaderRowClasses,
  computeTableHeaderCellClasses,
  computeTableResizeHandleClasses,
  computeTableFillShellClasses,
  computeTableFillScrollClasses,
  computeTableStickyHeaderClasses,
  computeTableScrollFrameClasses,
  computeTableScrollEdgeClasses,
} from './table-shell-default-classes'

export {
  computeTableSortGlyphClasses,
  computeTableSortButtonClasses,
  computeTableSortRowClasses,
} from './table-sort-default-classes'

export {
  computeTableBodyClasses,
  computeTableCellClasses,
  computeTableRowClasses,
  computeTableCellCursorClasses,
  computeTableFillPreviewClasses,
  computeTableFillHandleClasses,
  computeTableFrozenCellClasses,
  computeTableTrailingPinCellClasses,
  computeTableRowNumberClasses,
  computeTableEmptyValueClasses,
  computeTableCheckboxClasses,
  computeTableCheckboxHeaderRowClasses,
  computeTableCheckboxControlClasses,
  computeTableCheckboxIndicatorClasses,
  computeTableCellEditorClasses,
} from './table-body-default-classes'

export {
  TABLE_GROUP_INDENT_PX,
  computeTableGroupRowClasses,
  computeTableGroupCellClasses,
  computeTableGroupToggleClasses,
  computeTableGroupSummaryCellClasses,
  computeTableSummaryRowClasses,
  computeTableSummaryCellClasses,
  computeTableEmptyStateClasses,
  computeTableCompactEmptyStateClasses,
  computeTableSkeletonBarClasses,
  computeTableAddRowClasses,
  computeTableAddRowTriggerClasses,
  computeTableAddRowInputClasses,
} from './table-group-default-classes'

export {
  computeTableToolbarButtonClasses,
  computeTableToolbarPrimaryButtonClasses,
  computeTableSearchHitClasses,
  TABLE_TOOLBAR_BUTTON_PART,
  TABLE_TOOLBAR_PRIMARY_BUTTON_PART,
} from './table-toolbar-default-classes'

export {
  computeTablePagerClasses,
  computeTablePagerSelectClasses,
  computeTablePagerButtonClasses,
  computeTableBulkBarClasses,
  computeTableBulkBarCountClasses,
} from './table-pager-default-classes'

export {
  computeTablePanelClasses,
  computeTablePanelCaptionClasses,
  computeTablePanelLinkClasses,
  computeTablePanelControlClasses,
  computeTablePanelRemoveClasses,
  computeTableSaveIndicatorClasses,
  computeTableChipClasses,
  computeTableChipValueClasses,
  computeTableActionButtonClasses,
  computeTableActionRowClasses,
  computeTableInlineConfirmClasses,
} from './table-panel-default-classes'

export {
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
} from './table-overlay-default-classes'
