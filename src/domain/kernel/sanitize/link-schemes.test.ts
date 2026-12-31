/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { DEFAULT_LINK_SCHEMES as BASE, linkSchemesWith } from './link-schemes'

describe('linkSchemesWith', () => {
  test('adds a named scheme after the base ones, read lower case', () => {
    expect(linkSchemesWith(['Sovrium', ' zoommtg '])).toEqual([...BASE, 'sovrium', 'zoommtg'])
  })

  test('never adds javascript, data or vbscript', () => {
    expect(linkSchemesWith(['javascript', 'DATA', ' vbscript', 'sovrium'])).toEqual([
      ...BASE,
      'sovrium',
    ])
  })

  test('ignores a name that is not a URI scheme, and a repeat', () => {
    expect(linkSchemesWith(['zoom mtg', 'zoommtg:', '', '1abc', 'https'])).toBeUndefined()
  })

  test('is undefined when nothing is added', () => {
    expect(linkSchemesWith(undefined)).toBeUndefined()
    expect(linkSchemesWith([])).toBeUndefined()
    expect(linkSchemesWith(['javascript'])).toBeUndefined()
  })
})
