/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { yieldOutlineToAuthor } from './outline-yield'

describe('yieldOutlineToAuthor', () => {
  test('an author outline drops every removal, whatever its variant', () => {
    expect(
      yieldOutlineToAuthor(
        'inline-flex outline-none focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-none focus-visible:underline'
      )
    ).toBe(
      'inline-flex focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:underline'
    )
  })

  test('a line style draws an outline too', () => {
    expect(yieldOutlineToAuthor('outline-none p-2 outline-dashed')).toBe('p-2 outline-dashed')
  })

  test('an offset, a colour or a zero width draws none, so the removal stays', () => {
    for (const author of ['outline-offset-2', 'outline-foreground', 'outline-0']) {
      expect(yieldOutlineToAuthor(`outline-none ${author}`)).toBe(`outline-none ${author}`)
    }
  })
})
