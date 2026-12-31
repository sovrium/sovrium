/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { SCIM_ENV, SCIM_TOKEN, originOf, scimClient } from '@/specs/fixtures/scim'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for SCIM endpoint access
 *
 * Source story: docs/user-stories/as-developer/authentication/scim.md (US-AUTH-SCIM-001)
 * Schema: src/domain/models/app/auth/scim.ts (`auth.scim`)
 * Wire contracts: src/domain/models/api/auth/scim.ts
 *
 * -001 and -002 are anti-enumeration specs, so each pairs its 404 with the
 * response of a path that certainly does not exist: the refusal must be
 * indistinguishable from absence, not merely "some 4xx". -003 is the positive
 * control that the right token opens the door — without it the two 404 specs
 * would pass against an app with no SCIM at all.
 */

const scimApp = {
  name: 'acme-back-office',
  env: [{ key: 'SCIM_TOKEN' }],
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    scim: { token: '$env.SCIM_TOKEN' },
  },
} as const

const appWithoutScim = {
  name: 'acme-back-office',
  env: [{ key: 'SCIM_TOKEN' }],
  auth: { strategies: [{ type: 'emailAndPassword' }] },
} as const

/** Status and body of an API path no router declares, for comparison. */
const absentPathShape = async (page: Page): Promise<{ status: number; body: string }> => {
  const response = await page.request.get('/api/no-such-endpoint-7c1d')
  return { status: response.status(), body: await response.text() }
}

/** -001: a wrong token and no token both look like absence. */
const expectBadTokensLookAbsent = async (page: Page): Promise<void> => {
  const origin = await originOf(page)
  const absent = await absentPathShape(page)
  expect(absent.status).toBe(404)

  for (const token of ['scim-spec-token-WRONG', null]) {
    const client = await scimClient(origin, token)
    try {
      const response = await client.get('/Users')
      expect(response.status()).toBe(404)
      expect(await response.text()).toBe(absent.body)
      expect(response.headers()['www-authenticate']).toBeUndefined()
    } finally {
      await client.dispose()
    }
  }
}

/** -003: the right token reads the service provider configuration. */
const expectTokenReadsServiceProviderConfig = async (page: Page): Promise<void> => {
  const client = await scimClient(await originOf(page), SCIM_TOKEN)
  try {
    const response = await client.get('/ServiceProviderConfig')
    expect(response.status()).toBe(200)
    const config = (await response.json()) as {
      readonly patch: { readonly supported: boolean }
      readonly authenticationSchemes: readonly { readonly type: string }[]
    }
    expect(config.patch.supported).toBe(true)
    expect(config.authenticationSchemes.map((scheme) => scheme.type)).toContain('oauthbearertoken')
  } finally {
    await client.dispose()
  }
}

/** -004: past 60 requests in the window, 429 with Retry-After — wrong tokens counted. */
const expectFloodThrottled = async (page: Page): Promise<void> => {
  const origin = await originOf(page)
  const guesser = await scimClient(origin, 'scim-spec-token-GUESS')
  const holder = await scimClient(origin, SCIM_TOKEN)
  try {
    const guesses = await Promise.all(Array.from({ length: 40 }, () => guesser.get('/Users')))
    expect(guesses.every((response) => response.status() === 404)).toBe(true)
    const reads = await Promise.all(Array.from({ length: 20 }, () => holder.get('/Users')))
    expect(reads.every((response) => response.status() === 200)).toBe(true)

    const overLimit = await holder.get('/Users')
    expect(overLimit.status()).toBe(429)
    expect(Number(overLimit.headers()['retry-after'])).toBeGreaterThan(0)
  } finally {
    await guesser.dispose()
    await holder.dispose()
  }
}

test.describe('US-AUTH-SCIM-001: SCIM Token and Endpoint Access', () => {
  test(
    'API-AUTH-SCIM-ACCESS-001: a wrong or missing bearer token answers 404 the same as a path that does not exist',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: SCIM enabled with a token from the environment
      await startServerWithSchema(scimApp, { env: SCIM_ENV })

      // WHEN: a caller lists users with a wrong token, then with none
      // THEN: both get the very 404 an unknown path gets, with no authentication challenge
      await expectBadTokensLookAbsent(page)
    }
  )

  test(
    'API-AUTH-SCIM-ACCESS-002: without SCIM configured the endpoints answer 404 even to the token',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app that does not declare auth.scim, though the variable is set
      await startServerWithSchema(appWithoutScim, { env: SCIM_ENV })

      // WHEN: a caller presents the token to the SCIM endpoints and to the plugin's own path
      const client = await scimClient(await originOf(page), SCIM_TOKEN)
      try {
        const users = await client.get('/Users')
        const config = await client.get('/ServiceProviderConfig')
        const pluginPath = await page.request.get('/api/auth/scim/v2/Users', {
          headers: { authorization: `Bearer ${SCIM_TOKEN}` },
        })

        // THEN: nothing answers
        expect(users.status()).toBe(404)
        expect(config.status()).toBe(404)
        expect(pluginPath.status()).toBe(404)
      } finally {
        await client.dispose()
      }
    }
  )

  test(
    'API-AUTH-SCIM-ACCESS-003: the right token reads the service provider configuration which advertises PATCH and bearer authentication',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: SCIM enabled
      await startServerWithSchema(scimApp, { env: SCIM_ENV })

      // WHEN: the identity provider reads the service provider configuration with the token
      // THEN: it is served, with PATCH supported and bearer-token authentication advertised
      await expectTokenReadsServiceProviderConfig(page)
    }
  )

  test(
    'API-AUTH-SCIM-ACCESS-004: requests beyond the per-address limit answer 429 with Retry-After and wrong tokens count',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: SCIM enabled, with a 60-second window
      await startServerWithSchema(scimApp, { env: SCIM_ENV, rateLimitWindowSeconds: 60 })

      // WHEN: 40 guesses with a wrong token and 20 reads with the right one exhaust the 60 allowed
      // THEN: the 61st request is throttled with a Retry-After, token or not
      await expectFloodThrottled(page)
    }
  )

  test(
    'API-AUTH-SCIM-ACCESS-005: a SCIM token shorter than 32 characters refuses to boot with a plain message naming the variable, and a 32-character one boots',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the operator set SCIM_TOKEN to a 22-character value, guessable by brute force
      const shortToken = 'acme-scim-2026-okta-01'
      expect(shortToken).toHaveLength(22)

      // WHEN: the app boots with it
      // THEN: boot is refused, and the message names the variable and the 32-character floor
      await expect(
        startServerWithSchema(scimApp, { env: { SCIM_TOKEN: shortToken }, mode: 'spawn' })
      ).rejects.toThrow(/SCIM_TOKEN[\s\S]*at least 32 characters/i)

      // THEN (control): a token of exactly 32 characters boots and opens SCIM
      const longToken = 'acme-scim-2026-okta-7Qm4xW9pLt2v'
      expect(longToken).toHaveLength(32)
      await startServerWithSchema(scimApp, { env: { SCIM_TOKEN: longToken }, mode: 'spawn' })
      const client = await scimClient(await originOf(page), longToken)
      try {
        expect((await client.get('/ServiceProviderConfig')).status()).toBe(200)
      } finally {
        await client.dispose()
      }
    }
  )

  test(
    'API-AUTH-SCIM-ACCESS-REGRESSION: only the configured token opens SCIM while the rest see 404 and a flood is throttled',
    { tag: ['@regression', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // Spawned boots first: an in-process boot after them would carry their env
      await test.step('API-AUTH-SCIM-ACCESS-005: a token shorter than 32 characters refuses to boot', async () => {
        await expect(
          startServerWithSchema(scimApp, {
            env: { SCIM_TOKEN: 'acme-scim-2026-okta-01' },
            mode: 'spawn',
          })
        ).rejects.toThrow(/SCIM_TOKEN[\s\S]*at least 32 characters/i)
        const longToken = 'acme-scim-2026-okta-7Qm4xW9pLt2v'
        await startServerWithSchema(scimApp, { env: { SCIM_TOKEN: longToken }, mode: 'spawn' })
        const client = await scimClient(await originOf(page), longToken)
        try {
          expect((await client.get('/ServiceProviderConfig')).status()).toBe(200)
        } finally {
          await client.dispose()
        }
      })

      await startServerWithSchema(scimApp, { env: SCIM_ENV, rateLimitWindowSeconds: 60 })

      await test.step('API-AUTH-SCIM-ACCESS-003: the token reads the configuration', async () => {
        await expectTokenReadsServiceProviderConfig(page)
      })

      await test.step('API-AUTH-SCIM-ACCESS-001: bad tokens look like absence', async () => {
        await expectBadTokensLookAbsent(page)
      })

      await test.step('API-AUTH-SCIM-ACCESS-004: a flood is throttled', async () => {
        // Re-boot: the flood needs a fresh in-memory rate-limit window
        await startServerWithSchema(scimApp, { env: SCIM_ENV, rateLimitWindowSeconds: 60 })
        await expectFloodThrottled(page)
      })

      await test.step('API-AUTH-SCIM-ACCESS-002: without SCIM nothing answers', async () => {
        await startServerWithSchema(appWithoutScim, { env: SCIM_ENV })
        const client = await scimClient(await originOf(page), SCIM_TOKEN)
        try {
          expect((await client.get('/Users')).status()).toBe(404)
        } finally {
          await client.dispose()
        }
      })
    }
  )
})
