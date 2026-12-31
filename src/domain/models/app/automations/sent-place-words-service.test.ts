/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { agentPlace, personPlace, stepPlace } from './sent-place-words-service'

describe('the places of a send with no address of their own', () => {
  test('are named in English and in French', () => {
    expect(agentPlace('helper')).toEqual({
      name: 'the AI agent helper',
      french: 'l’agent IA helper',
      mayBeAccount: false,
    })
    expect(agentPlace('')).toMatchObject({ name: 'the AI agent', french: 'l’agent IA' })
    expect(personPlace('Followed by')).toEqual({
      name: 'the person in Followed by',
      french: 'la personne indiquée dans Followed by',
      mayBeAccount: false,
    })
    expect(stepPlace('code').french).toBe('là où envoie son étape code')
  })
})
