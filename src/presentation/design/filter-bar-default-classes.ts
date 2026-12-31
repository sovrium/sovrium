/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Adapted from shadcn/ui data-table, separator and button (https://ui.shadcn.com), registry commit 3464245c4513b7998b1d11fa9c67b71cc1534dc7.
 * Copyright (c) 2023 shadcn. MIT License: licenses/MIT-shadcn-ui.txt
 */

/**
 * The `filter-bar` on shadcn/ui's anatomy: the toolbar of the data-table
 * example (`DataTableToolbar` / `DataTableFacetedFilter`).
 *
 *   - each applied condition is a faceted filter (`filter-bar-condition`): a
 *     dashed outline `sm` shell holding the field's label, a vertical
 *     `separator`, a `secondary` badge with the operator and value, and a
 *     ghost icon button that lifts it;
 *   - the add control is an outline `sm` button with a plus glyph, opening
 *     the condition builder on the popover surface (the popover's own recipe
 *     is `islands/overlays/popover-default-classes.ts`).
 *
 * The badge, button and input strings are the shared recipes
 * (`badge-default-classes.ts`, `button-variant-classes.ts`,
 * `input-default-classes.ts`); only the parts
 * shadcn/ui has no part for are written here.
 */

import { computeBadgeClasses } from './badge-default-classes'
import { computePartButtonClasses } from './button-variant-classes'
import { computeInputDefaultClasses } from './input-default-classes'

/** The bar's row: conditions, then the add control; wrapping, never scrolling. */
export const FILTER_BAR_ROW_CLASSES = 'flex flex-wrap items-center gap-2'

/**
 * One applied condition: the faceted filter's trigger shape — an outline `sm`
 * button's height, radius and type, on a dashed edge — drawn as a group
 * rather than a button, because it holds the remove button.
 */
export const FILTER_BAR_CONDITION_CLASSES =
  'inline-flex h-7 items-center gap-1 rounded-[min(var(--radius-md),12px)] border border-dashed border-border bg-background pr-0.5 pl-2.5 text-[0.8rem] font-medium text-foreground'

/** The vertical separator between the label and the value: shadcn/ui's `Separator`. */
export const FILTER_BAR_SEPARATOR_CLASSES = 'mx-0.5 h-4 w-px shrink-0 bg-border'

/** The operator and value, as the faceted filter's `secondary` badge. */
export const FILTER_BAR_VALUE_CLASSES = computeBadgeClasses({ variant: 'secondary' })

/** The ghost icon button that lifts a condition. */
export const FILTER_BAR_REMOVE_CLASSES = computePartButtonClasses({
  variant: 'ghost',
  size: 'icon-xs',
})

/**
 * The add control: an outline button at the default 32px height, the height
 * shadcn's data-table toolbar draws its filter buttons at, with its plus glyph.
 */
export const FILTER_BAR_ADD_CLASSES = computePartButtonClasses({ variant: 'outline' })

/**
 * A bar opening with the choice of an organisation dissolves into its toolbar on
 * a phone: the choice then takes a line, and the controls after it share the next.
 */
export const FILTER_BAR_ORGANIZATION_BAR_CLASSES = 'max-sm:contents'

/** The anchor the builder's popover hangs from. */
export const FILTER_BAR_ANCHOR_CLASSES = 'relative inline-flex'

/** Where the popover sits: under the add control, at its start edge. */
export const FILTER_BAR_POPOVER_PLACEMENT_CLASSES = 'absolute top-full left-0 mt-1 mb-1'

/** The rows panel on the popover surface: as wide as a row needs, never wider than the screen. */
export const FILTER_BAR_ROWS_PANEL_WIDTH_CLASSES = 'w-[min(36rem,calc(100vw-1rem))]'

/** The rows, one under the other, then the panel's footer. */
export const FILTER_BAR_ROWS_CLASSES = 'flex flex-col gap-2'

/** One condition's row: its words and controls, wrapping on a narrow screen. */
export const FILTER_BAR_ROW_GROUP_CLASSES = 'flex flex-wrap items-center gap-1.5'

/** A row's lead: the « and / or » of the set from the second row, kept as a blank on the first. */
export const FILTER_BAR_ROW_LEAD_CLASSES =
  'shrink-0 grow-0 basis-14 text-[0.8rem] text-muted-foreground'

/** The « and / or » choice on the second row, in the lead's width. */
export const FILTER_BAR_COMBINE_CLASSES = `${computeInputDefaultClasses()} shrink-0 grow-0 basis-14 px-1.5`

/** A row's select or value box, on shadcn/ui's `Input`, sharing the row's width. */
export const FILTER_BAR_VALUE_CONTROL_CLASSES = `${computeInputDefaultClasses()} grow basis-28`

/** « Add a condition », under the last row: an outline `sm` button. */
export const FILTER_BAR_ADD_ROW_CLASSES = computePartButtonClasses({
  variant: 'outline',
  size: 'sm',
})

/** « Reset filters », in the panel's footer: a ghost `sm` button. */
export const FILTER_BAR_RESET_CLASSES = computePartButtonClasses({ variant: 'ghost', size: 'sm' })

/** The panel's footer: Add a condition at the start, Reset filters at the end. */
export const FILTER_BAR_ROWS_FOOTER_CLASSES = 'flex flex-wrap items-center justify-between gap-2'
