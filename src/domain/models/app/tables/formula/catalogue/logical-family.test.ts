/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { LOGICAL_FAMILY } from './logical-family'

describe('the logical family answers its golden cases', () => {
  for (const entry of LOGICAL_FAMILY) {
    test(entry.name, () => {
      for (const each of entry.golden) {
        expect(entry.implement(each.args), JSON.stringify(each.args)).toEqual(each.expected)
      }
    })
  }
})
