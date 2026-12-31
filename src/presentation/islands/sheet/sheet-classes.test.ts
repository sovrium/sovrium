/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { computePartButtonClasses } from '@/presentation/design/button-variant-classes'
import {
  computeDropdownMenuContentClasses,
  MENU_ITEM_FRAME,
} from '@/presentation/design/dropdown-menu-default-classes'
import { computeInputRecipeClasses } from '@/presentation/design/input-default-classes'
import { SHEET_MENU } from '@/presentation/design/spreadsheet-default-classes'
import {
  SHEET_FORMULA_BAR,
  SHEET_ICON_BUTTON,
  SHEET_INPUT,
  SHEET_MENU_ITEM,
  SHEET_MENU_ITEM_DESTRUCTIVE,
  SHEET_NAME_BOX,
  SHEET_RENAME_BOX,
} from './sheet-classes'

/**
 * The island copies base-nova's strings rather than importing the shared
 * recipes (see `sheet-classes.ts`). Each copy is held to the recipe it copies:
 * its tokens are the recipe's, less the ones written below (parts the island
 * never draws) and plus the ones written below (where the island places its
 * own panel). A change of the recipe reddens this test instead of drifting
 * from the copy.
 */

const tokens = (classes: string): readonly string[] => classes.split(/\s+/).filter(Boolean).sort()

const heldTo = (
  recipe: string,
  {
    without = [],
    plus = [],
  }: { readonly without?: readonly string[]; readonly plus?: readonly string[] }
): readonly string[] =>
  [...tokens(recipe).filter((token) => !without.includes(token)), ...plus].sort()

const heights = (classes: string) => tokens(classes).filter((token) => token.startsWith('h-'))
const widths = (classes: string) => tokens(classes).filter((token) => token.startsWith('w-'))
const added = (classes: string) =>
  tokens(classes).filter((token) => !tokens(SHEET_INPUT).includes(token))

describe('the boxes the island draws', () => {
  test('each holds exactly one height and at most one width', () => {
    for (const box of [SHEET_NAME_BOX, SHEET_FORMULA_BAR, SHEET_RENAME_BOX]) {
      expect(heights(box)).toHaveLength(1)
      expect(widths(box).length).toBeLessThanOrEqual(1)
    }
  })

  test('the Name box is 96 px, the Formula bar the rest of its line and at least 160 px, the rename box 144 px', () => {
    expect(added(SHEET_NAME_BOX)).toEqual(['font-mono', 'h-8', 'shrink-0', 'w-24'])
    expect(added(SHEET_FORMULA_BAR)).toEqual(['flex-1', 'font-mono', 'h-8', 'min-w-40'])
    expect(widths(SHEET_FORMULA_BAR)).toEqual([])
    expect(added(SHEET_RENAME_BOX)).toEqual(['h-7', 'shrink-0', 'w-36'])
  })
})

describe('the sheet island’s copies of the base-nova recipes', () => {
  test('the input is the input recipe, without the file-input and invalid parts it never draws', () => {
    const without = [
      'file:inline-flex',
      'file:h-6',
      'file:border-0',
      'file:bg-transparent',
      'file:text-sm',
      'file:font-medium',
      'file:text-foreground',
      'aria-invalid:border-destructive',
      'aria-invalid:ring-3',
      'aria-invalid:ring-destructive/20',
      'dark:disabled:bg-input/80',
      'dark:aria-invalid:border-destructive/50',
      'dark:aria-invalid:ring-destructive/40',
      'w-full',
      'h-8',
    ]
    expect(tokens(SHEET_INPUT)).toEqual(heldTo(computeInputRecipeClasses(), { without }))
  })

  test('the Add sheet button is the ghost icon-sm button, without the group and invalid parts', () => {
    const without = [
      'group/button',
      'rounded-lg',
      'active:not-aria-[haspopup]:translate-y-px',
      'aria-invalid:border-destructive',
      'aria-invalid:ring-3',
      'aria-invalid:ring-destructive/20',
      'dark:aria-invalid:border-destructive/50',
      'dark:aria-invalid:ring-destructive/40',
      'aria-expanded:bg-muted',
      'aria-expanded:text-foreground',
      'in-data-[slot=button-group]:rounded-lg',
    ]
    const recipe = computePartButtonClasses({ variant: 'ghost', size: 'icon-sm' })
    expect(tokens(SHEET_ICON_BUTTON)).toEqual(heldTo(recipe, { without }))
  })

  test('the menu panel is the dropdown panel, placed by the island at a fixed point without motion', () => {
    const without = [
      'max-h-(--available-height)',
      'origin-(--transform-origin)',
      'overflow-x-hidden',
      'overflow-y-auto',
      'duration-100',
      'data-[side=bottom]:slide-in-from-top-2',
      'data-[side=inline-end]:slide-in-from-left-2',
      'data-[side=inline-start]:slide-in-from-right-2',
      'data-[side=left]:slide-in-from-right-2',
      'data-[side=right]:slide-in-from-left-2',
      'data-[side=top]:slide-in-from-bottom-2',
      'data-open:animate-in',
      'data-open:fade-in-0',
      'data-open:zoom-in-95',
      'data-closed:animate-out',
      'data-closed:overflow-hidden',
      'data-closed:fade-out-0',
      'data-closed:zoom-out-95',
      'motion-reduce:animate-none!',
      'min-w-32',
    ]
    const plus = ['fixed', 'min-w-48', 'overflow-hidden']
    expect(tokens(SHEET_MENU)).toEqual(
      heldTo(computeDropdownMenuContentClasses(), { without, plus })
    )
  })

  test('the menu row is the menu item frame with its accent fill, as a full-width button', () => {
    const without = [
      'focus-visible:ring-offset-0',
      'data-inset:pl-7',
      '[&_svg]:pointer-events-none',
      '[&_svg]:shrink-0',
      "[&_svg:not([class*='size-'])]:size-4",
    ]
    const plus = [
      'w-full',
      'text-left',
      'hover:bg-accent',
      'hover:text-accent-foreground',
      'focus:bg-accent',
      'focus:text-accent-foreground',
    ]
    expect(tokens(SHEET_MENU_ITEM)).toEqual(heldTo(MENU_ITEM_FRAME, { without, plus }))
  })

  test('the destructive menu row is the menu row with base-nova’s four destructive tokens', () => {
    expect(tokens(SHEET_MENU_ITEM_DESTRUCTIVE)).toEqual(
      [
        ...tokens(SHEET_MENU_ITEM),
        'data-[variant=destructive]:text-destructive',
        'data-[variant=destructive]:focus:bg-destructive/10',
        'data-[variant=destructive]:focus:text-destructive',
        'dark:data-[variant=destructive]:focus:bg-destructive/20',
      ].sort()
    )
  })
})
