/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for poll mode
 *
 */

/**
 * A team directory reading the accounts endpoint, its system read polling
 * every second on `pollIntervalMs` alone.
 */
const pollingDirectory: AppEncoded = {
  name: 'team-directory',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  pages: [
    {
      name: 'team',
      path: '/team',
      components: [
        {
          type: 'table',
          props: { 'data-testid': 'team-grid' },
          dataSource: {
            system: {
              endpoint: '/api/admin/users',
              rowsKey: 'users',
              idKey: 'id',
              pollIntervalMs: 1000,
            },
          },
          columns: [
            { field: 'email', label: 'Email' },
            { field: 'role', label: 'Role' },
          ],
        },
      ],
    },
  ],
}

test.describe('US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-002: poll mode', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-REALTIME-112: a component reading a system endpoint with pollIntervalMs re-reads it on that interval, so a change made elsewhere shows without a reload',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
      // GIVEN: a colleague's account, and the team directory polling the
      // accounts endpoint every second, open in the admin's browser
      await startServerWithSchema(pollingDirectory, {
        adminBootstrap: { email: 'admin@example.com', password: 'AdminPass123!', name: 'Admin' },
      })
      const { user } = await signUp({
        email: 'lea.martin@example.com',
        password: 'LeaMartin2026!',
        name: 'Léa Martin',
      })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      await page.goto('/team')
      const row = page
        .getByTestId('team-grid')
        .getByRole('row')
        .filter({ hasText: 'lea.martin@example.com' })
      await expect(row).toContainText('member')

      // WHEN: her role is changed without the page doing anything
      const changed = await page.request.post('/api/auth/admin/set-role', {
        data: { userId: user.id, role: 'viewer' },
      })
      expect(changed.ok()).toBe(true)

      // THEN: the next poll draws the new role, the page never reloaded
      const navigations: string[] = []
      page.on('framenavigated', (frame) => {
        if (frame === page.mainFrame()) navigations.push(frame.url())
      })
      await expect(row).toContainText('viewer', { timeout: 5000 })
      expect(navigations).toEqual([])
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-REALTIME-POLL-REGRESSION: full poll mode workflow',
    { tag: ['@regression', '@domain:records-api'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
      await test.step('APP-REALTIME-112: a polled system read shows a change without a reload', async () => {
        await startServerWithSchema(pollingDirectory, {
          adminBootstrap: { email: 'admin@example.com', password: 'AdminPass123!', name: 'Admin' },
        })
        const { user } = await signUp({
          email: 'lea.martin@example.com',
          password: 'LeaMartin2026!',
          name: 'Léa Martin',
        })
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        await page.goto('/team')
        const row = page
          .getByTestId('team-grid')
          .getByRole('row')
          .filter({ hasText: 'lea.martin@example.com' })
        await expect(row).toContainText('member')
        const changed = await page.request.post('/api/auth/admin/set-role', {
          data: { userId: user.id, role: 'viewer' },
        })
        expect(changed.ok()).toBe(true)
        await expect(row).toContainText('viewer', { timeout: 5000 })
      })
    }
  )
})
