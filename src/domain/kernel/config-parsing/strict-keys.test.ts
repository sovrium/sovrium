/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, it } from 'bun:test'
import { strictKeysAnnotation } from './strict-keys'

describe('strictKeysAnnotation', () => {
  it('carries the strict-keys marker and the identifier, in the hand-written order', () => {
    expect(Object.entries(strictKeysAnnotation('Thing'))).toEqual([
      ['strictKeys', true],
      ['title', 'sovrium:strict-keys'],
      ['identifier', 'Thing'],
    ])
  })

  it('omits the identifier key entirely when none is given', () => {
    expect(Object.keys(strictKeysAnnotation())).toEqual(['strictKeys', 'title'])
  })
})
