/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from 'bun:test'
import { computePartButtonClasses } from './button-variant-classes'
import { PERSON_MENU } from './organization-people-list'

/**
 * The one button drawn on every line: what the recipe says of a label, of a
 * field in error and of the glyph it would size stays out, and nothing else
 * does. A class the recipe gains fails here until it is placed.
 */
test('the menu of a person is the quiet button, less what a glyph alone never shows', () => {
  const recipe = computePartButtonClasses({ variant: 'ghost' }).split(' ')
  const menu = PERSON_MENU.split(' ')
  expect(menu.filter((name) => !recipe.includes(name))).toEqual([
    'size-8',
    'pointer-coarse:size-11',
  ])
  expect(recipe.filter((name) => !menu.includes(name))).toEqual([
    'group/button',
    'text-sm',
    'font-medium',
    'whitespace-nowrap',
    'select-none',
    'active:not-aria-[haspopup]:translate-y-px',
    'aria-invalid:border-destructive',
    'aria-invalid:ring-3',
    'aria-invalid:ring-destructive/20',
    'dark:aria-invalid:border-destructive/50',
    'dark:aria-invalid:ring-destructive/40',
    '[&_svg]:pointer-events-none',
    '[&_svg]:shrink-0',
    "[&_svg:not([class*='size-'])]:size-4",
    'h-8',
    'gap-1.5',
    'px-2.5',
    'has-data-[icon=inline-end]:pr-2',
    'has-data-[icon=inline-start]:pl-2',
  ])
})
