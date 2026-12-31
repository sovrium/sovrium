/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect } from '@/specs/fixtures'
import { test } from '@/specs/fixtures/computer-desktop'
import type { AppEncoded } from '@/domain/models/app'

/**
 * E2E Tests for several apps open at once: the engine's half
 *
 * Source: docs/user-stories/as-business-owner/desktop/several-windows.md
 * US: US-DESKTOP-SEVERAL-WINDOWS
 *
 * Windows, the Dock and the Window menu are the native side's (`cargo test`,
 * packaging tier). What an E2E spec can observe is the engine's half: each open
 * app runs its own engine, started by the desktop app, and a record added in
 * one never reaches another. Both apps below hold the SAME `customers` table,
 * so a record routed to the wrong app would succeed there instead of failing.
 */

const shop = (name: string, displayName: string): AppEncoded => ({
  name,
  displayName,
  tables: [
    {
      id: 1,
      name: 'customers',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text', required: true },
        { id: 2, name: 'email', type: 'email' },
      ],
      permissions: { read: 'all', create: 'all' },
    },
  ],
})

const records = async (url: string): Promise<string> => {
  const response = await fetch(`${url}/api/tables/customers/records`, { headers: { Origin: url } })
  expect(response.status).toBe(200)
  return JSON.stringify(await response.json())
}

test.describe('US-DESKTOP-SEVERAL-WINDOWS: several apps open at once', () => {
  test(
    "APP-DESKTOP-SEVERAL-WINDOWS-003: should keep a record added in one app out of every other app's records",
    { tag: ['@spec', '@domain:desktop'] },
    async ({ startDesktopEngine }) => {
      // GIVEN: the bakery and the garage, each open in the desktop app
      const bakery = await startDesktopEngine(shop('bakery', 'Boulangerie Martin'))
      const garage = await startDesktopEngine(shop('garage', 'Garage Dupont'))

      // WHEN: a customer is added in the bakery
      const added = await fetch(`${bakery.url}/api/tables/customers/records`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: bakery.url },
        body: JSON.stringify({
          fields: { name: 'Hélène Lefort', email: 'helene@lefort-archi.example' },
        }),
      })
      expect(added.status).toBe(201)

      // THEN: the bakery holds it (the positive control) and the garage does not
      expect(await records(bakery.url)).toContain('Hélène Lefort')
      expect(await records(garage.url)).not.toContain('Hélène Lefort')
    }
  )

  test(
    'APP-DESKTOP-SEVERAL-WINDOWS-REGRESSION: two open apps keep their records apart',
    { tag: ['@regression', '@domain:desktop'] },
    async ({ startDesktopEngine }) => {
      await test.step('APP-DESKTOP-SEVERAL-WINDOWS-003: a record stays in its own app', async () => {
        const bakery = await startDesktopEngine(shop('bakery', 'Boulangerie Martin'))
        const garage = await startDesktopEngine(shop('garage', 'Garage Dupont'))
        const added = await fetch(`${bakery.url}/api/tables/customers/records`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: bakery.url },
          body: JSON.stringify({ fields: { name: 'Paul Vasseur' } }),
        })
        expect(added.status).toBe(201)
        expect(await records(garage.url)).not.toContain('Paul Vasseur')
      })
    }
  )
})
