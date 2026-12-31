/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { FLOW_APP_TRIGGER_ROWS } from './app-catalogue-trigger-rows'

describe('FLOW_APP_TRIGGER_ROWS', () => {
  test('every row is reached through a trigger of its source', () => {
    for (const row of FLOW_APP_TRIGGER_ROWS)
      expect(
        row.actions.some((action) => action.kind === 'trigger'),
        row.slug
      ).toBe(true)
  })

  test('a trigger registered by API names the operation that registers it', () => {
    for (const row of FLOW_APP_TRIGGER_ROWS)
      for (const action of row.actions.filter((one) => one.kind === 'trigger'))
        if (action.calls !== undefined)
          expect(row.operations.map((one) => one.name)).toContain(action.calls)
  })
})
