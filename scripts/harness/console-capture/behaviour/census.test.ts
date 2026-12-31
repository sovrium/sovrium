/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { baseKeyOf, censusFrom, normaliseName, type RawInteractable } from './census'

const raw = (over: Partial<RawInteractable>): RawInteractable => ({
  role: 'button',
  name: 'Invite',
  tag: 'button',
  chrome: false,
  selector: 'button',
  ...over,
})

describe('keys', () => {
  test('names are normalised: case, whitespace, digits', () => {
    expect(normaliseName('  3   Failed  Runs ')).toBe('# failed runs')
    expect(baseKeyOf(raw({ name: '4 runs' }))).toBe(baseKeyOf(raw({ name: '12 runs' })))
  })

  test('the first stable hook joins the key, in priority order', () => {
    expect(baseKeyOf(raw({ testId: 'welcome-tile-users', href: '/x' }))).toBe(
      'button:invite@testid=welcome-tile-users'
    )
    expect(baseKeyOf(raw({ actionType: 'fetch', id: 'gdpr-export-btn' }))).toBe(
      'button:invite@fetch#gdpr-export-btn'
    )
    expect(baseKeyOf(raw({ role: 'link', href: '/_admin/users?tab=2' }))).toBe(
      'link:invite@href=/_admin/users'
    )
    expect(baseKeyOf(raw({ inputName: 'email' }))).toBe('button:invite@name=email')
  })

  test('the same key twice on a page is numbered, stably', () => {
    const census = censusFrom([raw({}), raw({}), raw({})])
    expect(census.items.map((i) => i.key)).toEqual([
      'button:invite',
      'button:invite~2',
      'button:invite~3',
    ])
  })
})

describe('censusFrom', () => {
  test('row repeats collapse to the first row with a count', () => {
    const census = censusFrom([
      raw({ name: 'Open', row: 0 }),
      raw({ name: 'Open', row: 1 }),
      raw({ name: 'Open', row: 2 }),
      raw({ name: 'Export' }),
    ])
    expect(census.items.map((i) => [i.key, i.repeatCount])).toEqual([
      ['button:open', 3],
      ['button:export', undefined],
    ])
  })

  test('chrome is factored out of the page', () => {
    const census = censusFrom([
      raw({ name: 'Users', role: 'link', chrome: true }),
      raw({ name: 'Invite' }),
    ])
    expect(census.chrome.map((i) => i.key)).toEqual(['link:users'])
    expect(census.items.map((i) => i.key)).toEqual(['button:invite'])
  })
})
