/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { holdAdmissionTurn, offerAdmissionTurn } from './admission-turn'

/** A request context holding its variables in a map. */
const contextOf = () => {
  const values = new Map<string, unknown>()
  return {
    set: (key: string, value: unknown) => {
      values.set(key, value)
    },
    get: (key: string) => values.get(key),
  }
}

describe('the admission turn on the request context', () => {
  test('a route holds the turn its admission offered, and gives it back', () => {
    const c = contextOf()
    const turn = { held: 0, released: 0 }
    offerAdmissionTurn(c, () => {
      turn.held += 1
      return () => {
        turn.released += 1
      }
    })
    const release = holdAdmissionTurn(c)
    expect(turn).toEqual({ held: 1, released: 0 })
    release()
    expect(turn).toEqual({ held: 1, released: 1 })
  })

  test('a request admission never held (served in process, exempt) holds nothing', () => {
    expect(() => holdAdmissionTurn(contextOf())()).not.toThrow()
  })
})
