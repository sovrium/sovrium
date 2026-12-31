/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for a Basic connection with an empty username
 *
 * Source: docs/user-stories/as-developer/automations/connections/basic-empty-username.md
 * User Story: US-AUTOMATIONS-CONNECTIONS-BASIC-EMPTY-USERNAME
 * Decision: DEC-158
 *
 * The header is decoded from what the mock API received rather than compared
 * with a precomputed base64 string, so the assertion reads as the credentials
 * themselves: nothing before the colon, the key after it.
 */

const LEMLIST_KEY = 'lemlist-atelier-marceau-3f9c'

interface RunStep {
  readonly name: string
  readonly status: string
  readonly error?: string
}

/** Trigger a manual automation and return its steps. */
async function runAutomation(
  request: APIRequestContext,
  automation: string
): Promise<readonly RunStep[]> {
  const trigger = await request.post(`/api/automations/${automation}/trigger`)
  expect(trigger.status()).toBe(200)
  const { id } = (await trigger.json()) as { readonly id: string }
  const detail = await request.get(`/api/automations/runs/${id}`)
  return ((await detail.json()) as { readonly steps: readonly RunStep[] }).steps
}

/** Decode `Authorization: Basic <b64>` back into `user:password`. */
const basicCredentials = (header: string | undefined): string =>
  Buffer.from((header ?? '').replace(/^Basic /, ''), 'base64').toString('utf8')

/** A campaign sync through a Basic connection holding the given credentials. */
const lemlistApp = (apiUrl: string, password: string): AppEncoded => ({
  name: 'atelier-marceau',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  connections: [
    {
      name: 'lemlist',
      type: 'basic',
      props: { username: '', password },
      baseUrl: new URL(apiUrl).origin,
    },
  ],
  automations: [
    {
      name: 'sync-campaigns',
      trigger: { type: 'manual' },
      actions: [
        {
          name: 'listCampaigns',
          type: 'http',
          operator: 'get',
          props: { url: apiUrl, connection: 'lemlist' },
        },
      ],
    },
  ],
})

test.describe('US-AUTOMATIONS-CONNECTIONS-BASIC-EMPTY-USERNAME: Authenticate With a Key Sent as the Basic Password', () => {
  // ─── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-CONNECTION-BASIC-EMPTY-USERNAME-001: should send Basic credentials of the form colon password when the username is empty, and succeed',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: A Lemlist connection with an empty username and the API key as
      // the password
      await startServerWithSchema(lemlistApp(mockServer.getApiUrl('api/campaigns'), LEMLIST_KEY))
      await createAuthenticatedAdmin()

      // WHEN: The automation calls the API through the connection
      const steps = await runAutomation(request, 'sync-campaigns')

      // THEN: The step succeeded, and the API received nothing before the colon
      // and the key after it
      const step = steps.find((candidate) => candidate.name === 'listCampaigns')
      expect(step?.status, step?.error).toBe('completed')
      const [call] = await mockServer.getApiRequests()
      expect(basicCredentials(call?.headers['authorization'])).toBe(`:${LEMLIST_KEY}`)
    }
  )

  // Accepting an empty username must not loosen into sending a bare `:`.
  test(
    'APP-AUTOMATION-CONNECTION-BASIC-EMPTY-USERNAME-002: should fail the step naming the connection when username and password are both empty, making no request',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: The same connection with no key at all
      await startServerWithSchema(lemlistApp(mockServer.getApiUrl('api/campaigns'), ''))
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const steps = await runAutomation(request, 'sync-campaigns')

      // THEN: The step failed naming the connection, and the API was never
      // called with empty credentials
      const step = steps.find((candidate) => candidate.name === 'listCampaigns')
      expect(step?.status).toBe('failed')
      expect(step?.error).toContain('lemlist')
      expect(await mockServer.getApiRequests()).toHaveLength(0)
    }
  )

  // ─── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-CONNECTION-BASIC-EMPTY-USERNAME-REGRESSION: an automation can call an API that takes its key as the Basic password',
    { tag: ['@regression', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      await test.step('APP-AUTOMATION-CONNECTION-BASIC-EMPTY-USERNAME-002: Refuse empty credentials', async () => {
        await startServerWithSchema(lemlistApp(mockServer.getApiUrl('api/campaigns'), ''))
        await createAuthenticatedAdmin()
        const steps = await runAutomation(request, 'sync-campaigns')
        expect(steps.find((step) => step.name === 'listCampaigns')?.status).toBe('failed')
        expect(await mockServer.getApiRequests()).toHaveLength(0)
      })

      await test.step('APP-AUTOMATION-CONNECTION-BASIC-EMPTY-USERNAME-001: Send the key as the password', async () => {
        await startServerWithSchema(lemlistApp(mockServer.getApiUrl('api/campaigns'), LEMLIST_KEY))
        await createAuthenticatedAdmin()
        const steps = await runAutomation(request, 'sync-campaigns')
        expect(steps.find((step) => step.name === 'listCampaigns')?.status).toBe('completed')
        const [call] = await mockServer.getApiRequests()
        expect(basicCredentials(call?.headers['authorization'])).toBe(`:${LEMLIST_KEY}`)
      })
    }
  )
})
