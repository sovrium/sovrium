/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateAllPageAccessGroups } from './page-access-validation'

describe('validateAllPageAccessGroups', () => {
  test('returns true when no pages are configured', () => {
    expect(validateAllPageAccessGroups({})).toBe(true)
  })

  test('returns true when pages have no access arrays', () => {
    const result = validateAllPageAccessGroups({
      pages: [{ name: 'Home' }, { name: 'About', access: 'all' }],
    })
    expect(result).toBe(true)
  })

  test('returns true when access uses the string form (all / authenticated)', () => {
    const result = validateAllPageAccessGroups({
      pages: [
        { name: 'Home', access: 'all' },
        { name: 'Dash', access: 'authenticated' },
      ],
    })
    expect(result).toBe(true)
  })

  test('returns true when access references only role names (no groups)', () => {
    const result = validateAllPageAccessGroups({
      pages: [{ name: 'Admin', access: ['admin', 'member'] }],
    })
    expect(result).toBe(true)
  })

  test('returns true when every group reference is declared in auth.groups', () => {
    const result = validateAllPageAccessGroups({
      auth: { groups: [{ name: 'marketing' }, { name: 'executives' }] },
      pages: [
        { name: 'Marketing', access: ['admin', 'group:marketing'] },
        { name: 'Exec', access: ['group:executives'] },
      ],
    })
    expect(result).toBe(true)
  })

  test('returns an error when access references an undefined group', () => {
    const result = validateAllPageAccessGroups({
      auth: { groups: [{ name: 'marketing' }] },
      pages: [{ name: 'Secret', access: ['group:nonexistent'] }],
    })
    expect(result).toBe(
      "Page 'Secret' access references undefined group 'group:nonexistent'. " +
        'Declare it in auth.groups.'
    )
  })

  test('returns an error when no groups are declared at all', () => {
    const result = validateAllPageAccessGroups({
      auth: { groups: [] },
      pages: [{ name: 'X', access: ['group:ghost'] }],
    })
    expect(result).toBe(
      "Page 'X' access references undefined group 'group:ghost'. Declare it in auth.groups."
    )
  })

  test('returns an error when auth is entirely absent but a group is referenced', () => {
    const result = validateAllPageAccessGroups({
      pages: [{ name: 'X', access: ['group:ghost'] }],
    })
    expect(result).toBe(
      "Page 'X' access references undefined group 'group:ghost'. Declare it in auth.groups."
    )
  })

  test('reports the first offending page when multiple are invalid', () => {
    const result = validateAllPageAccessGroups({
      auth: { groups: [{ name: 'marketing' }] },
      pages: [
        { name: 'First', access: ['group:bad-one'] },
        { name: 'Second', access: ['group:bad-two'] },
      ],
    })
    expect(result).toBe(
      "Page 'First' access references undefined group 'group:bad-one'. Declare it in auth.groups."
    )
  })

  test('ignores non-string entries in the access array', () => {
    const result = validateAllPageAccessGroups({
      auth: { groups: [{ name: 'marketing' }] },
      pages: [{ name: 'Mixed', access: ['group:marketing', 42, null] }],
    })
    expect(result).toBe(true)
  })
})
