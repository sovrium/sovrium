/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { tabsArrivalBands, tabsArrivalOverridesOf } from './island-tabs-arrival'

describe('tabsArrivalOverridesOf', () => {
  test('keeps only the breakpoints naming one of the panels', () => {
    expect(
      tabsArrivalOverridesOf(
        { md: { defaultTab: 'board' }, xl: { defaultTab: 'ghost' }, lg: { visible: true } },
        ['list', 'board']
      )
    ).toEqual({ md: 'board' })
  })

  test('is undefined when nothing names a panel', () => {
    expect(tabsArrivalOverridesOf(undefined, ['list'])).toBeUndefined()
    expect(tabsArrivalOverridesOf({ md: { visible: false } }, ['list'])).toBeUndefined()
  })
})

describe('tabsArrivalBands', () => {
  test('the base tab below md, the override from md up', () => {
    expect(tabsArrivalBands('list', { md: 'board' })).toEqual([
      { id: 'list', className: 'md:hidden' },
      { id: 'board', className: 'max-md:hidden' },
    ])
  })

  test('a breakpoint left out inherits the nearest narrower override', () => {
    expect(tabsArrivalBands('list', { sm: 'board', xl: 'list' })).toEqual([
      { id: 'list', className: 'sm:hidden' },
      { id: 'board', className: 'max-sm:hidden xl:hidden' },
      { id: 'list', className: 'max-xl:hidden' },
    ])
  })

  test('an override repeating the tab already open makes no new band', () => {
    expect(tabsArrivalBands('list', { lg: 'list' })).toEqual([{ id: 'list', className: '' }])
  })

  test('a mobile override replaces the base tab at every width it reaches', () => {
    expect(tabsArrivalBands('list', { mobile: 'board' })).toEqual([{ id: 'board', className: '' }])
  })
})
