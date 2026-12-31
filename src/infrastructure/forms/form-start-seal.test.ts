/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readFormStart, sealFormStart } from './form-start-seal'

const NOW = Date.parse('2026-11-10T10:00:00Z')
const binding = { formName: 'entry-quiz', account: '', now: NOW }

describe('form start seal', () => {
  test('reads back the start it signed', () => {
    expect(readFormStart(sealFormStart('entry-quiz', NOW, ''), binding)).toBe(NOW)
  })

  test('refuses a start of another form, another account or a signed-out request', () => {
    const forLina = sealFormStart('entry-quiz', NOW, 'user-lina')
    expect(readFormStart(sealFormStart('exit-quiz', NOW, ''), binding)).toBeUndefined()
    expect(readFormStart(forLina, binding)).toBeUndefined()
    expect(readFormStart(forLina, { ...binding, account: 'user-theo' })).toBeUndefined()
    expect(readFormStart(forLina, { ...binding, account: 'user-lina' })).toBe(NOW)
  })

  test('refuses a start moved later, a changed MAC, and a malformed or missing header', () => {
    const seal = sealFormStart('entry-quiz', NOW, '')
    const [, mac] = seal.split('.')
    expect(
      readFormStart(`${NOW + 60_000}.${mac}`, { ...binding, now: NOW + 120_000 })
    ).toBeUndefined()
    expect(
      readFormStart(`${seal.slice(0, -1)}${seal.endsWith('A') ? 'B' : 'A'}`, binding)
    ).toBeUndefined()
    expect(readFormStart('not-a-seal', binding)).toBeUndefined()
    expect(readFormStart(undefined, binding)).toBeUndefined()
  })

  test('refuses a start dated after the server clock', () => {
    const future = sealFormStart('entry-quiz', NOW + 60_000, '')
    expect(readFormStart(future, binding)).toBeUndefined()
  })
})
