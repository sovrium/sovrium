/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { holdsControls } from '@/domain/models/app/pages/linked-box-controls-validation'
import { ISLAND_COMPONENT_TYPES } from './island-component-types'

/**
 * The control rule lives in the domain, which cannot read the island list: it
 * counts every type it does not know as a control. This holds the two together,
 * so an island never lands in the rule's visual or container lists by mistake.
 */
describe('every island is a control inside a linked card', () => {
  test.each([...ISLAND_COMPONENT_TYPES])('%s', (type) => {
    expect(holdsControls({ type: 'card', children: [{ type }] })).toBe(true)
  })
})
