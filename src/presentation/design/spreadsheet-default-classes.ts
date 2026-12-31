/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Adapted from shadcn/ui button and dropdown-menu (https://ui.shadcn.com), registry commit 3464245c4513b7998b1d11fa9c67b71cc1534dc7.
 * Copyright (c) 2023 shadcn. MIT License: licenses/MIT-shadcn-ui.txt
 */

/**
 * The spreadsheet's tool-button and menu recipes, read by the sheet island and by
 * the server that resolves the app's `button` and `context-menu` entries over them.
 */

/** base-nova `DropdownMenuContent`, placed by the island at a fixed point. */
export const SHEET_MENU =
  'fixed z-50 min-w-48 overflow-hidden rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-none'

/** base-nova `Button`, `ghost` at `sm`, drawn 32 px tall to match the Formula bar: Find, Format, Data. */
export const SHEET_TOOL_BUTTON =
  'inline-flex h-8 shrink-0 items-center justify-center rounded-[min(var(--radius-md),12px)] border border-transparent px-2.5 text-[0.8rem] font-medium whitespace-nowrap outline-none select-none hover:bg-muted hover:text-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-expanded:bg-muted aria-expanded:text-foreground dark:hover:bg-muted/50'
