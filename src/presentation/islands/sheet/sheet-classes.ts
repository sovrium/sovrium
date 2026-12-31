/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Adapted from shadcn/ui input, button and dropdown-menu (https://ui.shadcn.com), registry commit 3464245c4513b7998b1d11fa9c67b71cc1534dc7.
 * Copyright (c) 2023 shadcn. MIT License: licenses/MIT-shadcn-ui.txt
 */

import { createContext } from 'react'

/**
 * The base-nova recipes the sheet island draws its controls with: the input
 * (Name box, Formula bar, a tab being renamed), the ghost icon button (Add
 * sheet), and the menu panel and row (a header's menu). The same strings as
 * `design/input-default-classes.ts`, `design/button-variant-classes.ts` and
 * `design/dropdown-menu-default-classes.ts`, kept here so the island imports
 * none of them: each is shared by a set of islands the bundler has already
 * cut into chunks, and one more importer would split those chunks again,
 * adding a request to every island that shares them.
 */

/**
 * base-nova `Input`, its controls only (no file-input parts: the island draws
 * none), and without a height or a width: each box below adds exactly one
 * height and at most one width, so no class list holds two of one property.
 */
export const SHEET_INPUT =
  'min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-base transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 md:text-sm dark:bg-input/30'

/** The Name box: an address, 96 px wide. */
export const SHEET_NAME_BOX = `${SHEET_INPUT} h-8 w-24 shrink-0 font-mono`

/**
 * The Formula bar: the rest of its line, never narrower than 160 px; on a
 * narrow screen the tool buttons after it wrap to the next line instead.
 */
export const SHEET_FORMULA_BAR = `${SHEET_INPUT} h-8 min-w-40 flex-1 font-mono`

/** The box a tab becomes while its sheet is renamed. */
export const SHEET_RENAME_BOX = `${SHEET_INPUT} h-7 w-36 shrink-0`

/** base-nova `Button`, `ghost` at `icon-sm`. */
export const SHEET_ICON_BUTTON =
  "inline-flex size-7 shrink-0 items-center justify-center rounded-[min(var(--radius-md),12px)] border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-all outline-none select-none hover:bg-muted hover:text-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 dark:hover:bg-muted/50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"

/** base-nova `DropdownMenuItem`: the accent fill marks the row with the keyboard or the pointer. */
export const SHEET_MENU_ITEM =
  'relative flex w-full cursor-default items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-sm outline-hidden select-none hover:bg-accent hover:text-accent-foreground focus:bg-accent focus:text-accent-foreground focus-visible:ring-0 data-disabled:pointer-events-none data-disabled:opacity-50'

/** base-nova's destructive menu item: Delete row, Delete column. */
export const SHEET_MENU_ITEM_DESTRUCTIVE = `${SHEET_MENU_ITEM} data-[variant=destructive]:text-destructive data-[variant=destructive]:focus:bg-destructive/10 data-[variant=destructive]:focus:text-destructive dark:data-[variant=destructive]:focus:bg-destructive/20`

/**
 * The tool buttons' and the menus' classes with the `button` and `context-menu`
 * entries, resolved by the server (`button`, `menu`); absent where the app gives
 * the type no entry.
 */
export const SheetDrawnClasses = createContext<Readonly<Record<string, string>> | undefined>(
  undefined
)
