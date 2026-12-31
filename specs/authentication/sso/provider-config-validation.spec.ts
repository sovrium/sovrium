/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import { SSO_SUCCESS_PATH, sessionUserOf, signInThroughProvider } from '@/specs/fixtures/sso'
import { createLocalOidcProvider, type LocalOidcProvider } from '@/specs/fixtures/sso-oidc-provider'
import type { ServerFixtures } from '@/specs/fixtures/types'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for SSO provider validation
 *
 * Source story: docs/user-stories/as-developer/authentication/sso.md (US-AUTH-SSO-005)
 * Schema: src/domain/models/app/auth/sso/ (`auth.sso[]`), plus the app-wide
 *   `$env` reference rule (src/domain/models/app/env-reference-validation.ts)
 *
 * These refusals are the schema's own. Each test pairs the refused config with the corrected one,
 * so a validator that refuses everything cannot pass.
 */

const validateConfig = async (
  config: object
): Promise<{ readonly exitCode: number | null; readonly output: string }> => {
  const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const { exitCode, stdout, stderr } = await captureCliCommand('validate', [configPath])
    return { exitCode, output: `${stdout}\n${stderr}` }
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

const OKTA_OIDC = {
  issuer: 'https://acme.okta.com',
  clientId: '0oa1b2c3d4',
  clientSecret: '$env.OKTA_CLIENT_SECRET',
} as const

/** An app with one Okta provider; `provider` overrides parts of it, `env` the declarations. */
const appWith = (
  provider: Readonly<Record<string, unknown>>,
  env: readonly { readonly key: string }[] = [{ key: 'OKTA_CLIENT_SECRET' }]
) => ({
  name: 'acme-back-office',
  env,
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    sso: [{ id: 'okta', type: 'oidc', label: 'Sign in with Okta', oidc: OKTA_OIDC, ...provider }],
  },
})

/** -001: a literal secret is refused, the $env form accepted. */
const expectLiteralSecretRefused = async (): Promise<void> => {
  const literal = await validateConfig(
    appWith({ oidc: { ...OKTA_OIDC, clientSecret: 'kq8-Literal-Okta-Secret' } })
  )
  expect(literal.exitCode).not.toBe(0)
  expect(literal.output).toContain('$env. reference')
  expect(literal.output).not.toContain('kq8-Literal-Okta-Secret')

  const fixed = await validateConfig(appWith({}))
  expect(fixed.exitCode).toBe(0)
}

/** -002: an undeclared variable is refused and named. */
const expectUndeclaredVariableRefused = async (): Promise<void> => {
  const undeclared = await validateConfig(appWith({}, [{ key: 'SOME_OTHER_VAR' }]))
  expect(undeclared.exitCode).not.toBe(0)
  expect(undeclared.output).toContain('OKTA_CLIENT_SECRET')
  expect(undeclared.output).toContain('app.env')
}

/** -003: an admin fallback is refused, a viewer fallback accepted. */
const expectAdminFallbackRefused = async (): Promise<void> => {
  const adminDefault = await validateConfig(
    appWith({ roleMapping: { claim: 'groups', map: { staff: 'member' }, default: 'admin' } })
  )
  expect(adminDefault.exitCode).not.toBe(0)
  expect(adminDefault.output).toContain('admin role')

  const viewerDefault = await validateConfig(
    appWith({ roleMapping: { claim: 'groups', map: { staff: 'member' }, default: 'viewer' } })
  )
  expect(viewerDefault.exitCode).toBe(0)
}

/** An SSO-only app: no strategy, one OIDC provider. */
const ssoOnlyApp = (provider: LocalOidcProvider) =>
  ({
    name: 'acme-back-office',
    env: [{ key: 'OKTA_CLIENT_SECRET' }],
    auth: {
      strategies: [],
      sso: [
        {
          id: 'okta',
          type: 'oidc',
          label: 'Sign in with Okta',
          domains: ['acme.example'],
          oidc: {
            issuer: provider.issuer,
            clientId: provider.clientId,
            clientSecret: '$env.OKTA_CLIENT_SECRET',
          },
        },
      ],
    },
  }) as const

/** -004: no strategy plus one provider validates and signs in; neither is still refused. */
const expectSsoOnlyAppAccepted = async (
  page: Page,
  startServerWithSchema: ServerFixtures['startServerWithSchema']
): Promise<void> => {
  const neither = await validateConfig({ name: 'acme-back-office', auth: { strategies: [] } })
  expect(neither.exitCode).not.toBe(0)
  expect(neither.output).toContain('auth.sso')

  const provider = await createLocalOidcProvider()
  try {
    const ssoOnly = ssoOnlyApp(provider)
    expect((await validateConfig(ssoOnly)).exitCode).toBe(0)

    await startServerWithSchema(ssoOnly, { env: { OKTA_CLIENT_SECRET: provider.clientSecret } })
    provider.signInAs({
      sub: 'okta|00u1lina',
      email: 'lina.perret@acme.example',
      name: 'Lina Perret',
    })
    expect((await signInThroughProvider(page, { providerId: 'okta' })).path).toBe(SSO_SUCCESS_PATH)
    expect(await sessionUserOf(page)).toMatchObject({ email: 'lina.perret@acme.example' })
  } finally {
    await provider.close()
  }
}

test.describe('US-AUTH-SSO-005: Provider Config Validation', () => {
  test(
    'APP-AUTH-SSO-CONFIG-001: validation refuses a literal client secret and says it must be an environment reference',
    { tag: ['@spec', '@domain:auth'] },
    async () => {
      // GIVEN: a provider whose clientSecret is written in clear in the config
      // WHEN: the developer runs sovrium validate
      // THEN: it fails, asks for an $env. reference, never echoes the secret, and passes once fixed
      await expectLiteralSecretRefused()
    }
  )

  test(
    'APP-AUTH-SSO-CONFIG-002: validation refuses an environment reference the app does not declare and names the variable',
    { tag: ['@spec', '@domain:auth'] },
    async () => {
      // GIVEN: clientSecret references $env.OKTA_CLIENT_SECRET, but app.env does not declare it
      // WHEN: the developer runs sovrium validate
      // THEN: it fails and names the variable to declare in app.env
      await expectUndeclaredVariableRefused()
    }
  )

  test(
    'APP-AUTH-SSO-CONFIG-003: validation refuses a role-mapping default that is an admin role',
    { tag: ['@spec', '@domain:auth'] },
    async () => {
      // GIVEN: a role mapping whose fallback is admin
      // WHEN: the developer runs sovrium validate
      // THEN: it fails on the admin fallback, and accepts the same mapping falling back to viewer
      await expectAdminFallbackRefused()
    }
  )

  test(
    'APP-AUTH-SSO-CONFIG-004: an app with no strategy and one identity provider validates and signs in through it while an app with neither is refused',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an auth block with an empty strategies list and one OIDC provider
      // WHEN: the developer validates it, then a user signs in through the provider
      // THEN: it validates and signs her in, while an auth block with neither a strategy nor a provider is refused
      await expectSsoOnlyAppAccepted(page, startServerWithSchema)
    }
  )

  test(
    'APP-AUTH-SSO-CONFIG-REGRESSION: a developer fixes each refused provider until the config validates',
    { tag: ['@regression', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      await test.step('APP-AUTH-SSO-CONFIG-001: a literal secret is refused', async () => {
        await expectLiteralSecretRefused()
      })

      await test.step('APP-AUTH-SSO-CONFIG-002: an undeclared variable is refused', async () => {
        await expectUndeclaredVariableRefused()
      })

      await test.step('APP-AUTH-SSO-CONFIG-003: an admin fallback is refused', async () => {
        await expectAdminFallbackRefused()
      })

      await test.step('APP-AUTH-SSO-CONFIG-004: an SSO-only app validates and signs in', async () => {
        await expectSsoOnlyAppAccepted(page, startServerWithSchema)
      })
    }
  )
})
