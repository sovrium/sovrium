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
 * E2E Tests for token response fields — Salesforce's `instance_url`
 *
 * Source: docs/user-stories/as-developer/automations/connections/token-response-fields.md
 * User Story: US-AUTOMATIONS-CONNECTIONS-TOKEN-RESPONSE-FIELDS
 * Decision: DEC-158
 *
 * The mock token endpoint is seeded to return an `instance_url` pointing at a
 * path of the mock API that nothing else names. A request landing THERE can
 * only have been addressed through the stored field: the config itself names
 * the token endpoint and nothing else.
 */

interface RunStep {
  readonly name: string
  readonly status: string
  readonly error?: string
}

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

/** Boot option seeding an expired token for the `salesforce` connection. */
const SALESFORCE_EXPIRED_TOKEN = {
  connectionTokenSeed: { salesforce: { expired: true } },
} as const

/** A Salesforce-style connection whose API root comes with the token. */
function salesforceApp(options: {
  readonly tokenUrl: string
  readonly authorizationUrl: string
  readonly baseUrl?: string
  readonly tokenFields?: readonly string[]
}): AppEncoded {
  return {
    name: 'atelier-marceau',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    connections: [
      {
        name: 'salesforce',
        type: 'oauth2',
        baseUrl: options.baseUrl ?? '$token.instance_url',
        props: {
          clientId: 'atelier-sf-client',
          clientSecret: 'atelier-sf-secret',
          authorizationUrl: options.authorizationUrl,
          tokenUrl: options.tokenUrl,
          scopes: ['api', 'refresh_token'],
          redirectUri: 'https://atelier-marceau.example/api/connections/salesforce/callback',
          scope: 'user',
          tokenFields: [...(options.tokenFields ?? ['instance_url'])],
        },
        operations: [
          {
            name: 'create-lead',
            method: 'POST',
            path: '/services/data/v60.0/sobjects/Lead',
            params: {
              LastName: { in: 'body', type: 'string', required: true },
              Company: { in: 'body', type: 'string', required: true },
            },
          },
        ],
      },
    ],
    automations: [
      {
        name: 'push-lead',
        trigger: { type: 'manual' },
        actions: [
          {
            name: 'createLead',
            type: 'connection',
            operator: 'call',
            props: {
              connection: 'salesforce',
              operation: 'create-lead',
              params: { LastName: 'Marceau', Company: 'Atelier Marceau SARL' },
            },
          },
        ],
      },
    ],
  }
}

test.describe('US-AUTOMATIONS-CONNECTIONS-TOKEN-RESPONSE-FIELDS: Call the API Root the Provider Returns With the Token', () => {
  // ─── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-CONNECTION-TOKEN-RESPONSE-FIELDS-001: sends an operation call to the API root the provider returned with the token',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: A token endpoint that answers with the org's own API root —
      // a path of the mock API that appears nowhere in the config
      const orgRoot = mockServer.getApiUrl('eu42-atelier-marceau')
      await mockServer.seedTokenResponseFields({ instance_url: orgRoot })
      await startServerWithSchema(
        salesforceApp({
          tokenUrl: mockServer.getTokenUrl(),
          authorizationUrl: mockServer.getAuthorizationUrl(),
        }),
        SALESFORCE_EXPIRED_TOKEN
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs; the seeded token has expired, so a refresh
      // fetches a new token — and with it the org's root
      const steps = await runAutomation(request, 'push-lead')

      // THEN: The step succeeded
      const createLead = steps.find((step) => step.name === 'createLead')
      expect(createLead?.status, createLead?.error).toBe('completed')

      // THEN: The lead was created under the org's root, never at a literal
      // `$token.instance_url`
      const calls = await mockServer.getApiRequests()
      expect(calls).toHaveLength(1)
      expect(calls[0]!.path).toMatch(
        /\/api\/eu42-atelier-marceau\/services\/data\/v60\.0\/sobjects\/Lead$/
      )
      expect(calls[0]!.body).toEqual({ LastName: 'Marceau', Company: 'Atelier Marceau SARL' })
    }
  )

  test(
    'APP-AUTOMATION-CONNECTION-TOKEN-RESPONSE-FIELDS-002: refuses to start an app whose baseUrl reads a token field the connection does not keep',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, mockServer }) => {
      // GIVEN: A connection whose baseUrl reads `instance_url` but keeps only `id`
      const misconfigured = salesforceApp({
        tokenUrl: mockServer.getTokenUrl(),
        authorizationUrl: mockServer.getAuthorizationUrl(),
        tokenFields: ['id'],
      })

      // WHEN / THEN: The app is refused before it starts, naming the field
      await expect(startServerWithSchema(misconfigured, SALESFORCE_EXPIRED_TOKEN)).rejects.toThrow(
        /baseUrl reads \$token\.instance_url/
      )

      // Positive control: the same connection keeping the field starts
      await startServerWithSchema(
        salesforceApp({
          tokenUrl: mockServer.getTokenUrl(),
          authorizationUrl: mockServer.getAuthorizationUrl(),
        }),
        SALESFORCE_EXPIRED_TOKEN
      )
    }
  )

  // ─── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-CONNECTION-TOKEN-RESPONSE-FIELDS-REGRESSION: a Salesforce-style connection reaches its org API through the root returned with its token',
    { tag: ['@regression', '@domain:automations'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, mockServer }) => {
      await test.step('APP-AUTOMATION-CONNECTION-TOKEN-RESPONSE-FIELDS-002: Refuse an unkept field', async () => {
        await expect(
          startServerWithSchema(
            salesforceApp({
              tokenUrl: mockServer.getTokenUrl(),
              authorizationUrl: mockServer.getAuthorizationUrl(),
              tokenFields: ['id'],
            }),
            SALESFORCE_EXPIRED_TOKEN
          )
        ).rejects.toThrow(/\$token\.instance_url/)
      })

      await test.step('APP-AUTOMATION-CONNECTION-TOKEN-RESPONSE-FIELDS-001: Call the returned root', async () => {
        await mockServer.seedTokenResponseFields({
          instance_url: mockServer.getApiUrl('eu42-atelier-marceau'),
        })
        await startServerWithSchema(
          salesforceApp({
            tokenUrl: mockServer.getTokenUrl(),
            authorizationUrl: mockServer.getAuthorizationUrl(),
          }),
          SALESFORCE_EXPIRED_TOKEN
        )
        await createAuthenticatedAdmin()
        const steps = await runAutomation(request, 'push-lead')
        const createLead = steps.find((step) => step.name === 'createLead')
        expect(createLead?.status, createLead?.error).toBe('completed')
        const calls = await mockServer.getApiRequests()
        expect(calls[0]!.path).toContain('/api/eu42-atelier-marceau/services/data/v60.0/')
      })
    }
  )
})
