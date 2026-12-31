/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'bun:test'
import { PARITY_RUNTIME, parseParityRuntime, unknownAccounts } from './parity-runtime'

describe('parity-runtime.json', () => {
  const runtime = parseParityRuntime(JSON.parse(readFileSync(PARITY_RUNTIME, 'utf8')))

  test('puts Hugo Renard in two teams and bans Manon Faure', () => {
    expect(runtime.groups['hugo.renard@atelier-nord.example']?.length).toBe(2)
    expect(runtime.bans).toEqual(['manon@atelier-nord.example'])
  })

  test('names only groups the host declares and accounts it seeds or creates', () => {
    const auth = readFileSync(
      'scripts/harness/console-capture/behaviour/parity/config/auth.yaml',
      'utf8'
    )
    const users = readFileSync(
      'scripts/harness/console-capture/behaviour/parity/seed/users.yaml',
      'utf8'
    )
    const scenarios = readFileSync(
      'scripts/harness/console-capture/behaviour/parity/scenarios.json',
      'utf8'
    )
    for (const group of new Set(Object.values(runtime.groups).flat()))
      expect(auth).toContain(`name: ${group}`)
    for (const email of Object.keys(runtime.groups))
      expect(users.includes(email) || scenarios.includes(email)).toBe(true)
  })

  test('refuses another shape, and names accounts the list lacks', () => {
    expect(() => parseParityRuntime({ groups: { a: 'x' } })).toThrow(/groups/)
    expect(
      unknownAccounts({ groups: { 'a@x': [] }, bans: ['b@x'] }, new Map([['a@x', '1']]))
    ).toEqual(['b@x'])
  })
})
