/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { PROSE_PARTS } from '@/domain/models/app/design/component-parts'
import { PART_TAGS } from './prose-part-classes'

describe('PART_TAGS', () => {
  test('matches exactly the prose parts the registry accepts, in its order', () => {
    expect(Object.keys(PART_TAGS)).toEqual([...PROSE_PARTS])
  })
})
