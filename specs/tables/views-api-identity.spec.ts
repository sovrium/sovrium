/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for View API Identity — reading one view by the id it was declared with
 *
 * Source: src/domain/models/api/tables/tables.ts
 * US: US-TABLES-VIEWS-API-IDENTITY (docs/user-stories/as-developer/tables/views-api-identity.md)
 *
 * A sub-story of US-TABLES-VIEWS-API-ACCESS, whose criteria table is full: the
 * view permission ladder and the rest of the view API stay in
 * specs/tables/views/view-api-access.spec.ts.
 */

test.use({ serverMode: 'inprocess' })

/**
 * A release tracker with one view keyed by the number 2 and one keyed by a
 * word, both filtering on the same title, so the id's type is the only
 * difference between them.
 */
const releaseTrackerApp = {
  name: 'release-tracker',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'releases',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
      permissions: { read: 'authenticated' as const },
      views: [
        {
          id: 2,
          name: 'Shipped',
          filters: { and: [{ field: 'title', operator: 'equals' as const, value: 'Shipped' }] },
        },
        {
          id: 'shipped_text',
          name: 'Shipped (text id)',
          filters: { and: [{ field: 'title', operator: 'equals' as const, value: 'Shipped' }] },
        },
      ],
    },
  ],
}

const RELEASE_ROWS = "INSERT INTO releases (title) VALUES ('Shipped'), ('Planned')"

/**
 * API-TABLES-VIEWS-GET-014's criterion, shared by the @spec and the regression:
 * the numeric view reads on its own by its number, with its id still a number.
 */
const expectNumericViewReadsByItsNumber = async (request: APIRequestContext): Promise<void> => {
  // POSITIVE CONTROL: the list gives the numeric view with its number, and the
  // text-keyed twin with the same filter reads fine on its own
  const list = await request.get('/api/tables/1/views')
  expect(list.status()).toBe(200)
  expect(JSON.stringify(await list.json())).toContain('"id":2')
  expect((await request.get('/api/tables/1/views/shipped_text')).status()).toBe(200)

  // WHEN: the view keyed by the number 2 is read by that number
  const response = await request.get('/api/tables/1/views/2')

  // THEN: 200 with the view as declared, its id still the number 2
  expect(response.status()).toBe(200)
  const view = await response.json()
  expect(view.id).toBe(2)
  expect(view.name).toBe('Shipped')
}

test.describe('US-TABLES-VIEWS-API-IDENTITY: Read a view by the id it was declared with', () => {
  test(
    'API-TABLES-VIEWS-GET-014: a view declared with a numeric id is read on its own by that number',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the release tracker, two releases, and a signed-in admin
      await startServerWithSchema(releaseTrackerApp)
      await executeQuery(RELEASE_ROWS)
      await createAuthenticatedAdmin({ email: 'ines.admin@release.example' })

      // WHEN: she reads the numeric view by its number
      // THEN: it answers 200 with the id as declared
      await expectNumericViewReadsByItsNumber(request)
    }
  )

  test(
    'API-TABLES-VIEWS-API-IDENTITY-REGRESSION: a developer reads a numeric view and a text view on their own',
    { tag: ['@regression', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      await test.step('Setup: the release tracker, two releases, a signed-in admin', async () => {
        await startServerWithSchema(releaseTrackerApp)
        await executeQuery(RELEASE_ROWS)
        await createAuthenticatedAdmin({ email: 'ines.admin@release.example' })
      })

      await test.step('API-TABLES-VIEWS-GET-014: the numeric view reads on its own by its number', async () => {
        await expectNumericViewReadsByItsNumber(request)
      })
    }
  )
})
