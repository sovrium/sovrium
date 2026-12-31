/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow, decodeSafe } from '@/domain/kernel/config-parsing/decode'
import { AUDIT_FACET_LIMIT, auditLogFacetsResponseSchema } from './facets'

describe('auditLogFacetsResponseSchema', () => {
  test('accepts the actors and actions a log names, with their counts', () => {
    const parsed = decodeOrThrow(auditLogFacetsResponseSchema)({
      actors: [{ id: 'user-1', label: 'camille.roux@atelier-nord.example', count: 12 }],
      actions: [{ action: 'user.role.changed', count: 3 }],
    })
    expect(parsed.actors[0]?.label).toBe('camille.roux@atelier-nord.example')
    expect(parsed.actions[0]?.action).toBe('user.role.changed')
  })

  test('accepts an empty log', () => {
    expect(decodeOrThrow(auditLogFacetsResponseSchema)({ actors: [], actions: [] })).toEqual({
      actors: [],
      actions: [],
    })
  })

  test('refuses a value no entry carries, an actor with no id, and an unbounded list', () => {
    const tooMany = Array.from({ length: AUDIT_FACET_LIMIT + 1 }, (_, index) => ({
      action: `action.${index}`,
      count: 1,
    }))
    for (const body of [
      { actors: [], actions: [{ action: 'user.role.changed', count: 0 }] },
      { actors: [{ id: '', label: 'someone', count: 1 }], actions: [] },
      { actors: [], actions: tooMany },
    ]) {
      expect(decodeSafe(auditLogFacetsResponseSchema)(body).success).toBe(false)
    }
  })
})
