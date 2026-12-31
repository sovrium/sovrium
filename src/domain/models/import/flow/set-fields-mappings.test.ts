/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { MAKE_SET, MAKE_SET_MANY, N8N_SET } from './set-fields-mappings'
import { lookupStep } from './step-mappings'

describe('the set steps the registry reads as named fields', () => {
  test('n8n Edit Fields (Set) and Make Set variable(s) rows read them', () => {
    expect(lookupStep('n8n', 'n8n-nodes-base.set')?.fields).toBe(N8N_SET)
    expect(lookupStep('make', 'util:SetVariable2')?.fields).toBe(MAKE_SET)
    expect(lookupStep('make', 'util:SetVariables')?.fields).toBe(MAKE_SET_MANY)
  })

  test('only n8n reads a dotted name as a path, or keeps the rest of its input', () => {
    expect(N8N_SET).toMatchObject({ dotted: 'dotNotation', keepsInput: 'includeOtherFields' })
    expect(MAKE_SET.dotted).toBeUndefined()
    expect(MAKE_SET_MANY.keepsInput).toBeUndefined()
  })
})
