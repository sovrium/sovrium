/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { seesPresence } from './presence-audience-service'
import type { App } from '@/domain/models/app'

const app = {
  auth: { strategies: [], presence: { visibleTo: ['admin', 'member'] } },
} as unknown as Pick<App, 'auth'>

describe('seesPresence', () => {
  test('shows presence to a signed-in reader whose role is in visibleTo', () => {
    expect(seesPresence(app, { role: 'member', signedIn: true })).toBe(true)
  })

  test('hides it from a role outside visibleTo', () => {
    expect(seesPresence(app, { role: 'viewer', signedIn: true })).toBe(false)
  })

  test('hides it from a reader without an account, whatever her role says', () => {
    expect(seesPresence(app, { role: 'member', signedIn: false })).toBe(false)
  })

  test('hides it when the app declares no presence', () => {
    expect(seesPresence({ auth: undefined }, { role: 'admin', signedIn: true })).toBe(false)
  })
})
