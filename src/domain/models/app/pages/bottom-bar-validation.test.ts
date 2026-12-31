/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { bottomBarViolations } from './bottom-bar-validation'

const item = (label: string) => ({ label, href: `/${label.toLowerCase()}`, icon: 'house' })
const bar = (navItems: readonly unknown[], layout = 'bottom-bar') => ({
  type: 'navigation-menu',
  layout,
  navItems,
})

describe('bottomBarViolations', () => {
  test('accepts five items with no sub-menu', () => {
    expect(bottomBarViolations([bar(['A', 'B', 'C', 'D', 'E'].map(item))], 'page "x"')).toEqual([])
  })

  test('refuses a sixth item', () => {
    const [message] = bottomBarViolations(
      [bar(['A', 'B', 'C', 'D', 'E', 'F'].map(item))],
      'page "x"'
    )
    expect(message).toMatch(/bottom-bar.*at most five/)
  })

  test('refuses an item holding a sub-menu, naming it', () => {
    const [message] = bottomBarViolations(
      [bar([item('Home'), { label: 'Inbox', children: [item('Archived')] }])],
      'page "x"'
    )
    expect(message).toMatch(/bottom-bar.*"Inbox".*sub-menu/)
  })

  test('leaves a header menu alone', () => {
    expect(
      bottomBarViolations([bar(['A', 'B', 'C', 'D', 'E', 'F'].map(item), 'header')], 'page "x"')
    ).toEqual([])
  })
})
