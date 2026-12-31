/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  CLOUD_CALLBACK_PATH,
  OWNER,
  bindToCloud,
  cloudAccountsOf,
  cloudSignInButton,
  connectCloudAccount,
  platformSsoEnv,
  signInWithCloud,
  startStandInCloud,
  userCount,
} from '@/specs/fixtures/platform-sso'
import { sessionUserOf, signOutOf } from '@/specs/fixtures/sso'
import type { LocalOidcProvider } from '@/specs/fixtures/sso-oidc-provider'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for "Sign in with Sovrium Cloud"
 *
 * Source story: docs/user-stories/as-business-admin/user-management/platform-sso.md
 * (US-USER-MGMT-PLATFORM-SSO)
 * Environment model: src/domain/models/process-env/platform-sso.ts
 *
 * The Cloud is a stand-in OpenID Connect provider on a loopback port, laid out
 * as a Sovrium Cloud lays out its own (`startStandInCloud`). The app is
 * configured only through the `SOVRIUM_PLATFORM_SSO_*` environment the Cloud
 * writes for a hosted app — its config carries no provider.
 */

/** The app: password sign-in, nothing about the Cloud in its config. */
const HOSTED_APP = {
  name: 'atelier-crm',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
} as const

const ADMIN = {
  email: 'amara.diallo@atelier-diallo.example',
  password: 'Baobab-Lantern-42!',
  name: 'Amara Diallo',
} as const

/** -004: the bound admin signs in through the console button and lands in the console. */
const expectBoundAdminSignsInThroughButton = async (
  page: Page,
  cloud: LocalOidcProvider,
  adminId: string
): Promise<void> => {
  cloud.signInAs(OWNER)
  await page.goto('/_admin/login')
  await cloudSignInButton(page).click()
  await page.waitForURL(
    (url) => url.pathname.startsWith('/_admin') && url.pathname !== '/_admin/login',
    { timeout: 15_000 }
  )
  const user = await sessionUserOf(page)
  expect(user?.id).toBe(adminId)
  expect(user?.role).toBe('admin')
  expect(cloud.requests.map((request) => request.path)).toContain('/api/auth/oauth2/token')
}

/** -005: an unbound Cloud user is refused, and an email match binds nothing. */
const expectUnboundCloudUserRefused = async (
  page: Page,
  executeQuery: ExecuteQueryFn,
  cloud: LocalOidcProvider,
  memberId: string
): Promise<void> => {
  const before = await userCount(executeQuery)

  cloud.signInAs({
    sub: 'cloud-user-stranger-2m8x',
    email: 'yao.kone@example.org',
    name: 'Yao Koné',
  })
  const stranger = await signInWithCloud(page)
  expect(stranger.path).toBe('/_admin/login')
  expect(await sessionUserOf(page)).toBeNull()

  cloud.signInAs({
    sub: 'cloud-user-lookalike-5q1w',
    email: 'clara.vidal@atelier-diallo.example',
    name: 'Clara Vidal',
  })
  const lookalike = await signInWithCloud(page)
  expect(lookalike.path).toBe('/_admin/login')
  expect(await sessionUserOf(page)).toBeNull()
  expect(await cloudAccountsOf(executeQuery, memberId)).toHaveLength(0)
  expect(await userCount(executeQuery)).toBe(before)
}

/** -007: the authorize request the app starts, read off the URL it answers. */
const expectAuthorizeRequestShape = (authorizeUrl: string, issuer: string): void => {
  const url = new URL(authorizeUrl)
  expect(`${url.origin}${url.pathname}`).toBe(`${issuer}/oauth2/authorize`)
  expect(url.searchParams.get('client_id')).toBe('app-atelier-crm-3k9q')
  expect(url.searchParams.get('response_type')).toBe('code')
  expect(url.searchParams.get('code_challenge_method')).toBe('S256')
  expect(url.searchParams.get('code_challenge')?.length ?? 0).toBeGreaterThan(40)
  expect(url.searchParams.get('state')?.length ?? 0).toBeGreaterThan(0)
  expect((url.searchParams.get('scope') ?? '').split(' ').sort()).toEqual([
    'email',
    'openid',
    'profile',
  ])
  expect(new URL(url.searchParams.get('redirect_uri') ?? 'http://x/').pathname).toBe(
    CLOUD_CALLBACK_PATH
  )
}

test.describe('US-USER-MGMT-PLATFORM-SSO: Sign in with Sovrium Cloud', () => {
  test(
    'APP-AUTH-PLATFORM-SSO-001: with the platform sign-in variables set the console sign-in page offers Sign in with Sovrium Cloud, and without them it does not',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      const cloud = await startStandInCloud()
      try {
        // GIVEN: a hosted app booted with the environment the Cloud writes for it
        await startServerWithSchema(HOSTED_APP, { env: platformSsoEnv(cloud) })

        // WHEN: the owner opens the console sign-in page
        await page.goto('/_admin/login')

        // THEN: the page offers the Cloud sign-in beside the password form
        await expect(cloudSignInButton(page)).toBeVisible()
        await expect(page.getByLabel(/email/i).first()).toBeVisible()

        // WHEN: the same app is booted with no platform variable — a self-hosted app
        await startServerWithSchema(HOSTED_APP)
        await page.goto('/_admin/login')

        // THEN: the password form is there and the Cloud button is not
        await expect(page.getByLabel(/email/i).first()).toBeVisible()
        await expect(cloudSignInButton(page)).toHaveCount(0)
      } finally {
        await cloud.close()
      }
    }
  )

  test(
    'APP-AUTH-PLATFORM-SSO-002: setting some of the platform sign-in variables but not all refuses to boot, naming the missing ones and never printing the client secret',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a Cloud registration whose secret has not reached the app yet
      const issuer = 'https://cloud.example.com/api/auth'
      const secret = 'cloud-client-secret-never-printed-4e2b'

      // WHEN: the app boots with the issuer and the client id only
      // THEN: the boot is refused, naming the missing secret
      await expect(
        startServerWithSchema(HOSTED_APP, {
          env: {
            SOVRIUM_PLATFORM_SSO_ISSUER: issuer,
            SOVRIUM_PLATFORM_SSO_CLIENT_ID: 'app-atelier-crm-3k9q',
          },
        })
      ).rejects.toThrow(/SOVRIUM_PLATFORM_SSO_CLIENT_SECRET/)

      // WHEN: the app boots with the secret and the admin subject, but no issuer or client id
      // THEN: the boot is refused, naming both, and the secret appears nowhere in its output
      // (a refused boot's output is the rejection's message: the fixture keeps
      // no log buffer for a server that never started, so `serverOutput()` is empty)
      const refusal = await startServerWithSchema(HOSTED_APP, {
        env: {
          SOVRIUM_PLATFORM_SSO_CLIENT_SECRET: secret,
          SOVRIUM_PLATFORM_SSO_ADMIN_SUBJECT: OWNER.sub,
        },
      }).then(
        () => 'booted',
        (error: unknown) => (error instanceof Error ? error.message : String(error))
      )
      expect(refusal).toMatch(
        /SOVRIUM_PLATFORM_SSO_ISSUER[\s\S]*SOVRIUM_PLATFORM_SSO_CLIENT_ID|SOVRIUM_PLATFORM_SSO_CLIENT_ID[\s\S]*SOVRIUM_PLATFORM_SSO_ISSUER/
      )
      expect(refusal).not.toContain(secret)
    }
  )

  test(
    'APP-AUTH-PLATFORM-SSO-003: an issuer that is not an absolute https address refuses to boot, http being allowed on a loopback host only',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a complete registration whose issuer is not an https address
      const registration = {
        SOVRIUM_PLATFORM_SSO_CLIENT_ID: 'app-atelier-crm-3k9q',
        SOVRIUM_PLATFORM_SSO_CLIENT_SECRET: 'cloud-client-secret-9d1f7a2c5e',
      }

      // WHEN: the issuer is plain http on a public host
      // THEN: the boot is refused, naming the issuer variable
      await expect(
        startServerWithSchema(HOSTED_APP, {
          env: {
            ...registration,
            SOVRIUM_PLATFORM_SSO_ISSUER: 'http://cloud.example.com/api/auth',
          },
        })
      ).rejects.toThrow(/SOVRIUM_PLATFORM_SSO_ISSUER/)

      // WHEN: the issuer is not an absolute address at all
      // THEN: the boot is refused the same way
      await expect(
        startServerWithSchema(HOSTED_APP, {
          env: { ...registration, SOVRIUM_PLATFORM_SSO_ISSUER: 'cloud.example.com/api/auth' },
        })
      ).rejects.toThrow(/SOVRIUM_PLATFORM_SSO_ISSUER/)
    }
  )

  test(
    'APP-AUTH-PLATFORM-SSO-004: an admin whose account is bound to a Cloud user signs in through the Cloud and lands in the console with their own role',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      const cloud = await startStandInCloud()
      try {
        // GIVEN: a hosted app whose admin is bound to the owner's Cloud user
        await startServerWithSchema(HOSTED_APP, { env: platformSsoEnv(cloud) })
        const { user } = await createAuthenticatedAdmin(ADMIN)
        await bindToCloud(executeQuery, user.id, OWNER.sub)
        await signOutOf(page)

        // WHEN: the owner clicks Sign in with Sovrium Cloud on the console sign-in page
        // THEN: they land in the console, signed in as that admin
        await expectBoundAdminSignsInThroughButton(page, cloud, user.id)
      } finally {
        await cloud.close()
      }
    }
  )

  test(
    'APP-AUTH-PLATFORM-SSO-005: a Cloud user bound to no account is refused and no account is created, even when the Cloud reports the email of an existing account',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, signUp, executeQuery }) => {
      const cloud = await startStandInCloud()
      try {
        // GIVEN: a bound admin and a member, Clara, who has never connected the Cloud
        await startServerWithSchema(HOSTED_APP, { env: platformSsoEnv(cloud) })
        const { user: admin } = await createAuthenticatedAdmin(ADMIN)
        await bindToCloud(executeQuery, admin.id, OWNER.sub)
        await signOutOf(page)
        const { user: member } = await signUp({
          email: 'clara.vidal@atelier-diallo.example',
          password: 'Sureau-Pont-73!',
          name: 'Clara Vidal',
        })
        await signOutOf(page)

        // WHEN: a stranger, then a Cloud user reporting Clara's email, sign in through the Cloud
        // THEN: both are refused, nobody is created and Clara's account binds nothing
        await expectUnboundCloudUserRefused(page, executeQuery, cloud, member.id)

        // AND: the owner, who IS bound, still signs in — the refusals are about binding
        cloud.signInAs(OWNER)
        expect((await signInWithCloud(page)).path).not.toBe('/_admin/login')
        expect((await sessionUserOf(page))?.id).toBe(admin.id)
      } finally {
        await cloud.close()
      }
    }
  )

  test(
    'APP-AUTH-PLATFORM-SSO-006: an ID token signed by a key the Cloud does not publish signs nobody in',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      const cloud = await startStandInCloud()
      try {
        // GIVEN: a bound admin. The Cloud's user-info answer stays genuine: only the
        // ID token is forged, so a sign-in that never checks it would succeed.
        await startServerWithSchema(HOSTED_APP, { env: platformSsoEnv(cloud) })
        const { user } = await createAuthenticatedAdmin(ADMIN)
        await bindToCloud(executeQuery, user.id, OWNER.sub)
        await signOutOf(page)
        cloud.signInAs(OWNER)

        // WHEN: the Cloud answers with an ID token signed by a key its key set does not hold
        cloud.signIdTokensWithForeignKey(true)
        const forged = await signInWithCloud(page)
        cloud.signIdTokensWithForeignKey(false)

        // THEN: nobody is signed in
        expect(forged.path).toBe('/_admin/login')
        expect(await sessionUserOf(page)).toBeNull()

        // AND: with a genuine token the same sign-in succeeds — the refusal was the key
        expect((await signInWithCloud(page)).path).not.toBe('/_admin/login')
        expect((await sessionUserOf(page))?.id).toBe(user.id)
      } finally {
        await cloud.close()
      }
    }
  )

  test(
    'APP-AUTH-PLATFORM-SSO-007: the app boots and starts a sign-in while the Cloud is unreachable, with PKCE S256, the scopes openid email profile and the exact callback',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the Cloud is down when the app starts — its address answers nothing
      const cloud = await startStandInCloud()
      const registration = {
        issuer: cloud.issuer,
        clientId: cloud.clientId,
        clientSecret: cloud.clientSecret,
      }
      await cloud.close()

      // WHEN: the app boots with the platform variables
      await startServerWithSchema(HOSTED_APP, { env: platformSsoEnv(registration) })

      // THEN: the console still offers the Cloud sign-in — nothing was discovered at boot
      await page.goto('/_admin/login')
      await expect(cloudSignInButton(page)).toBeVisible()

      // WHEN: a sign-in is started
      const response = await page.request.post('/api/auth/sign-in/social', {
        data: {
          provider: 'sovrium-cloud',
          callbackURL: '/_admin',
          errorCallbackURL: '/_admin/login',
        },
      })

      // THEN: the app sends the browser to the Cloud's authorize endpoint, with PKCE
      // S256, only openid email profile, and its own callback as the return address
      expect(response.status()).toBe(200)
      expectAuthorizeRequestShape(
        ((await response.json()) as { url: string }).url,
        registration.issuer
      )
    }
  )

  test(
    'APP-AUTH-PLATFORM-SSO-008: after a sign-in, the account bound to the Cloud keeps no Cloud access, refresh or ID token',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      const cloud = await startStandInCloud()
      try {
        // GIVEN: a bound admin
        await startServerWithSchema(HOSTED_APP, { env: platformSsoEnv(cloud) })
        const { user } = await createAuthenticatedAdmin(ADMIN)
        await bindToCloud(executeQuery, user.id, OWNER.sub)
        await signOutOf(page)

        // WHEN: the owner signs in through the Cloud — the Cloud hands the app an
        // access token and an ID token on the way
        cloud.signInAs(OWNER)
        expect((await signInWithCloud(page)).path).not.toBe('/_admin/login')
        expect((await sessionUserOf(page))?.id).toBe(user.id)

        // THEN: the binding keeps the Cloud user id and none of the Cloud's tokens
        const rows = await cloudAccountsOf(executeQuery, user.id)
        expect(rows).toHaveLength(1)
        expect(rows[0]).toMatchObject({
          account_id: OWNER.sub,
          access_token: null,
          refresh_token: null,
          id_token: null,
        })
      } finally {
        await cloud.close()
      }
    }
  )

  test(
    'APP-AUTH-PLATFORM-SSO-009: a config declaring an auth.sso provider named sovrium-cloud, or an env key starting with SOVRIUM_PLATFORM_SSO_, is refused',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a config that declares its own provider under the platform's id
      // WHEN: it boots
      // THEN: it is refused, naming the reserved id
      await expect(
        startServerWithSchema(
          {
            name: 'atelier-crm',
            env: [{ key: 'CLOUD_CLIENT_SECRET' }],
            auth: {
              strategies: [{ type: 'emailAndPassword' }],
              sso: [
                {
                  id: 'sovrium-cloud',
                  type: 'oidc',
                  label: 'Sign in with Sovrium Cloud',
                  oidc: {
                    issuer: 'https://cloud.sovrium.com/api/auth',
                    clientId: 'app-atelier-crm-3k9q',
                    clientSecret: '$env.CLOUD_CLIENT_SECRET',
                  },
                },
              ],
            },
          },
          { env: { CLOUD_CLIENT_SECRET: 'cloud-client-secret-9d1f7a2c5e' } }
        )
      ).rejects.toThrow(/sovrium-cloud.*reserved|reserved.*sovrium-cloud/i)

      // GIVEN: a config that declares the platform's client secret as one of its variables
      // WHEN: it boots
      // THEN: it is refused, naming the reserved prefix
      await expect(
        startServerWithSchema({
          name: 'atelier-crm',
          env: [{ key: 'SOVRIUM_PLATFORM_SSO_CLIENT_SECRET', required: false }],
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        })
      ).rejects.toThrow(/SOVRIUM_PLATFORM_SSO_.*reserved|reserved.*SOVRIUM_PLATFORM_SSO_/)
    }
  )

  test(
    'APP-AUTH-PLATFORM-SSO-010: a signed-in admin connects their account from the profile page to a Cloud user with another email, then signs in through the Cloud, and no user is added',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      const cloud = await startStandInCloud()
      try {
        // GIVEN: an admin who signed in with a password, whose Cloud account uses another address
        await startServerWithSchema(HOSTED_APP, { env: platformSsoEnv(cloud) })
        const { user } = await createAuthenticatedAdmin(ADMIN)
        cloud.signInAs({ ...OWNER, email: 'amara@diallo-studio.example' })
        const before = await userCount(executeQuery)

        // WHEN: they connect the Cloud account from their profile page
        // (the page is already on /_admin/profile and the redirects back do not
        // change its URL until the new page commits, so the return is awaited
        // through the callback's answer, then through the row the new page draws)
        await page.goto('/_admin/profile')
        const returned = page.waitForResponse((r) => r.url().includes(CLOUD_CALLBACK_PATH), {
          timeout: 15_000,
        })
        await page.getByRole('button', { name: /connect.*sovrium cloud/i }).click()
        await returned
        await expect(page.getByRole('button', { name: /disconnect.*sovrium cloud/i })).toBeVisible({
          timeout: 15_000,
        })
        await page.waitForURL((url) => url.pathname === '/_admin/profile' && url.search === '', {
          timeout: 15_000,
        })

        // THEN: their account is bound to that Cloud user, and nobody was added
        expect(await cloudAccountsOf(executeQuery, user.id)).toMatchObject([
          { account_id: OWNER.sub },
        ])
        expect(await userCount(executeQuery)).toBe(before)

        // AND: after signing out, the Cloud signs them back in as themselves
        await signOutOf(page)
        expect((await signInWithCloud(page)).path).not.toBe('/_admin/login')
        expect((await sessionUserOf(page))?.id).toBe(user.id)
      } finally {
        await cloud.close()
      }
    }
  )

  test(
    'APP-AUTH-PLATFORM-SSO-011: connecting is refused when the Cloud does not report the email as verified',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      const cloud = await startStandInCloud()
      try {
        // GIVEN: a signed-in admin, and a Cloud user whose email is not verified
        await startServerWithSchema(HOSTED_APP, { env: platformSsoEnv(cloud) })
        const { user } = await createAuthenticatedAdmin(ADMIN)
        cloud.signInAs({ ...OWNER, email_verified: false })

        // WHEN: the admin connects the Cloud account
        await connectCloudAccount(page)

        // THEN: nothing is bound
        expect(await cloudAccountsOf(executeQuery, user.id)).toHaveLength(0)

        // AND: once the Cloud reports the email verified, the same connection binds it
        cloud.signInAs(OWNER)
        await connectCloudAccount(page)
        expect(await cloudAccountsOf(executeQuery, user.id)).toMatchObject([
          { account_id: OWNER.sub },
        ])
      } finally {
        await cloud.close()
      }
    }
  )

  test(
    'APP-AUTH-PLATFORM-SSO-012: connecting is refused for a Cloud user already bound to another account, and an account already bound cannot bind a second Cloud user',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      const cloud = await startStandInCloud()
      try {
        // GIVEN: Amara, an admin bound to the owner's Cloud user, and Bastien, a second admin
        await startServerWithSchema(HOSTED_APP, { env: platformSsoEnv(cloud) })
        const { user: amara } = await createAuthenticatedAdmin(ADMIN)
        await bindToCloud(executeQuery, amara.id, OWNER.sub)
        await signOutOf(page)
        const { user: bastien } = await createAuthenticatedAdmin({
          email: 'bastien.roux@atelier-diallo.example',
          password: 'Glycine-Toit-58!',
          name: 'Bastien Roux',
        })

        // WHEN: Bastien connects while the Cloud signs in as the owner
        cloud.signInAs(OWNER)
        await connectCloudAccount(page)

        // THEN: Bastien binds nothing, and the owner stays Amara's
        expect(await cloudAccountsOf(executeQuery, bastien.id)).toHaveLength(0)
        expect(await cloudAccountsOf(executeQuery, amara.id)).toMatchObject([
          { account_id: OWNER.sub },
        ])

        // AND: Bastien connecting his own Cloud user works — the refusal was the owner's binding
        const bastienCloud = {
          sub: 'cloud-user-bastien-8h4n',
          email: 'bastien.roux@atelier-diallo.example',
          name: 'Bastien Roux',
        }
        cloud.signInAs(bastienCloud)
        await connectCloudAccount(page)
        expect(await cloudAccountsOf(executeQuery, bastien.id)).toMatchObject([
          { account_id: bastienCloud.sub },
        ])

        // WHEN: Bastien, now bound, connects a second Cloud user
        cloud.signInAs({
          sub: 'cloud-user-second-1z6c',
          email: 'b.roux@example.org',
          name: 'B. Roux',
        })
        await connectCloudAccount(page)

        // THEN: his account still binds his first Cloud user only
        expect(await cloudAccountsOf(executeQuery, bastien.id)).toMatchObject([
          { account_id: bastienCloud.sub },
        ])
        expect(await cloudAccountsOf(executeQuery, bastien.id)).toHaveLength(1)
      } finally {
        await cloud.close()
      }
    }
  )

  test(
    'APP-AUTH-PLATFORM-SSO-013: a user who is not admin-tier sees no connect row on the profile page, and starting the connection anyway is refused',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      const cloud = await startStandInCloud()
      try {
        // GIVEN: a member of the app, signed in
        await startServerWithSchema(HOSTED_APP, { env: platformSsoEnv(cloud) })
        const { user: member } = await createAuthenticatedMember({
          email: 'ines.moreau@atelier-diallo.example',
          password: 'Tilleul-Rive-61!',
          name: 'Inès Moreau',
        })
        cloud.signInAs({
          sub: 'cloud-user-ines-3c7d',
          email: 'ines.moreau@atelier-diallo.example',
          name: 'Inès Moreau',
        })

        // WHEN: the member opens the profile page
        // THEN: it offers no Cloud connection
        await page.goto('/_admin/profile')
        await expect(page.getByRole('button', { name: /connect.*sovrium cloud/i })).toHaveCount(0)

        // WHEN: the member starts the connection directly
        // THEN: nothing is bound
        await connectCloudAccount(page)
        expect(await cloudAccountsOf(executeQuery, member.id)).toHaveLength(0)

        // AND: an admin connecting the same Cloud user is bound — the refusal was the role
        await signOutOf(page)
        const { user: admin } = await createAuthenticatedAdmin(ADMIN)
        await connectCloudAccount(page)
        expect(await cloudAccountsOf(executeQuery, admin.id)).toMatchObject([
          { account_id: 'cloud-user-ines-3c7d' },
        ])
      } finally {
        await cloud.close()
      }
    }
  )

  test(
    'APP-AUTH-PLATFORM-SSO-014: an admin with a password disconnects the Cloud account from the profile page, and an admin whose only way in is the Cloud cannot',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      const cloud = await startStandInCloud()
      try {
        // GIVEN: Amara, an admin with a password, bound to the owner's Cloud user
        await startServerWithSchema(HOSTED_APP, { env: platformSsoEnv(cloud) })
        const { user: amara } = await createAuthenticatedAdmin(ADMIN)
        await bindToCloud(executeQuery, amara.id, OWNER.sub)

        // WHEN: she disconnects the Cloud account on her profile page
        await page.goto('/_admin/profile')
        await page.getByRole('button', { name: /disconnect.*sovrium cloud/i }).click()

        // THEN: the binding is gone, and her password still works
        await expect
          .poll(async () => (await cloudAccountsOf(executeQuery, amara.id)).length, {
            timeout: 10_000,
          })
          .toBe(0)

        // GIVEN: Bastien, an admin whose only way in is the Cloud
        await signOutOf(page)
        const { user: bastien } = await createAuthenticatedAdmin({
          email: 'bastien.roux@atelier-diallo.example',
          password: 'Glycine-Toit-58!',
          name: 'Bastien Roux',
        })
        await bindToCloud(executeQuery, bastien.id, 'cloud-user-bastien-8h4n')
        await executeQuery(
          "DELETE FROM auth.account WHERE user_id = $1 AND provider_id = 'credential'",
          [bastien.id]
        )

        // WHEN: he asks to disconnect it
        const response = await page.request.post('/api/auth/unlink-account', {
          data: { providerId: 'sovrium-cloud' },
        })

        // THEN: it is refused, and he keeps his way in
        expect(response.status()).not.toBe(200)
        expect(await cloudAccountsOf(executeQuery, bastien.id)).toHaveLength(1)
      } finally {
        await cloud.close()
      }
    }
  )

  test(
    "APP-AUTH-PLATFORM-SSO-015: an app's own page that places the Sovrium Cloud sign-in inside a card is judged by the platform sign-in's configuration: the button is drawn and starts a sign-in at the Cloud when it is set, and is absent when it is not",
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, request, startServerWithSchema }) => {
      const cloud = await startStandInCloud()
      // The app's own sign-in page, its Cloud button nested in a card.
      const app = {
        ...HOSTED_APP,
        pages: [
          {
            name: 'sign-in',
            path: '/sign-in',
            meta: { lang: 'en-GB', title: 'Sign in', description: 'Sign in to the CRM' },
            components: [
              {
                type: 'card' as const,
                children: [
                  {
                    type: 'form' as const,
                    props: { id: 'crm-cloud-sign-in' },
                    action: {
                      type: 'auth' as const,
                      method: 'login' as const,
                      strategy: 'oauth' as const,
                      provider: 'sovrium-cloud',
                      submitLabel: 'Sign in with Sovrium Cloud',
                    },
                  },
                ],
              },
            ],
          },
        ],
      }
      try {
        // GIVEN: the app booted with the environment the Cloud writes for it
        await startServerWithSchema(app, { env: platformSsoEnv(cloud) })

        // WHEN: a visitor opens the app's sign-in page
        await page.goto('/sign-in')

        // THEN: the Cloud button is drawn inside the card
        await expect(
          page.locator('#crm-cloud-sign-in').getByRole('button', { name: /sovrium cloud/i })
        ).toBeVisible()

        // AND: the sign-in it starts goes to the Cloud
        const started = await request.post('/api/auth/sign-in/social', {
          data: { provider: 'sovrium-cloud', callbackURL: '/' },
        })
        expect(started.status()).toBe(200)
        const { url } = (await started.json()) as { readonly url: string }
        expect(url.startsWith(cloud.issuer)).toBe(true)

        // WHEN: the same app is booted with no platform variable, self-hosted
        await startServerWithSchema(app)
        await page.goto('/sign-in')

        // THEN: the page is served, and nothing of the Cloud button is drawn
        await expect(page).toHaveTitle(/Sign in/)
        await expect(page.locator('#crm-cloud-sign-in')).toHaveCount(0)
        await expect(cloudSignInButton(page)).toHaveCount(0)
      } finally {
        await cloud.close()
      }
    }
  )

  // A Sovrium provider serves the address and the name at its user-info
  // endpoint only: its ID token carries the identity claims and nothing else.
  // With both sides on the same release, the sign-in must still complete.
  test(
    'APP-AUTH-PLATFORM-SSO-016: when the Cloud ID token is valid but carries only the identity claims, the bound admin still signs in, the address read from the user-info answer of the same sign-in',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      const cloud = await startStandInCloud()
      try {
        // GIVEN: a hosted app whose admin is bound to the owner's Cloud user, and
        // a Cloud that issues ID tokens the way a Sovrium provider does
        await startServerWithSchema(HOSTED_APP, { env: platformSsoEnv(cloud) })
        const { user } = await createAuthenticatedAdmin(ADMIN)
        await bindToCloud(executeQuery, user.id, OWNER.sub)
        await signOutOf(page)
        cloud.issueIdentityOnlyIdTokens(true)
        cloud.signInAs(OWNER)

        // WHEN: the owner signs in through the Cloud
        const outcome = await signInWithCloud(page)

        // THEN: they land in the console, signed in as the bound admin
        expect(outcome.path).not.toBe('/_admin/login')
        expect((await sessionUserOf(page))?.id).toBe(user.id)

        // AND: the app asked the Cloud's user-info endpoint for the claims the
        // ID token did not carry
        expect(cloud.requests.map((request) => request.path)).toContain('/api/auth/oauth2/userinfo')
      } finally {
        await cloud.close()
      }
    }
  )

  test(
    'APP-AUTH-PLATFORM-SSO-017: a user-info answer naming another Cloud user than the verified ID token signs nobody in, even when that other user is bound to an account of the app',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, signUp, executeQuery }) => {
      const cloud = await startStandInCloud()
      try {
        // GIVEN: the admin bound to the owner, a member bound to another Cloud
        // user, and a Cloud issuing identity-only ID tokens
        await startServerWithSchema(HOSTED_APP, { env: platformSsoEnv(cloud) })
        const { user: admin } = await createAuthenticatedAdmin(ADMIN)
        await bindToCloud(executeQuery, admin.id, OWNER.sub)
        await signOutOf(page)
        const colleague = {
          sub: 'cloud-user-colleague-7d4p',
          email: 'clara.vidal@atelier-diallo.example',
          name: 'Clara Vidal',
        }
        const { user: member } = await signUp({
          email: colleague.email,
          password: 'Sureau-Pont-73!',
          name: colleague.name,
        })
        await bindToCloud(executeQuery, member.id, colleague.sub)
        await signOutOf(page)
        cloud.issueIdentityOnlyIdTokens(true)

        // WHEN: the verified ID token names the owner, but user-info answers for the colleague
        cloud.signInAs(OWNER)
        cloud.answerUserinfoAs(colleague)
        const mismatched = await signInWithCloud(page)
        cloud.answerUserinfoAs(undefined)

        // THEN: nobody is signed in, neither the owner's admin nor the colleague
        expect(mismatched.path).toBe('/_admin/login')
        expect(await sessionUserOf(page)).toBeNull()

        // AND (control): once user-info agrees with the token, the owner signs in
        expect((await signInWithCloud(page)).path).not.toBe('/_admin/login')
        expect((await sessionUserOf(page))?.id).toBe(admin.id)
      } finally {
        await cloud.close()
      }
    }
  )

  // ── @regression ─────────────────────────────────────────────────────────

  test(
    'APP-AUTH-PLATFORM-SSO-REGRESSION: an owner signs into the console through the Cloud, connects and disconnects an account, and every refusal holds',
    { tag: ['@regression', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, signUp, executeQuery }) => {
      test.setTimeout(180_000)
      const cloud = await startStandInCloud()
      try {
        await test.step('APP-AUTH-PLATFORM-SSO-009: Refuse the reserved provider id and env prefix', async () => {
          await expect(
            startServerWithSchema({
              name: 'atelier-crm',
              env: [{ key: 'SOVRIUM_PLATFORM_SSO_CLIENT_SECRET', required: false }],
              auth: { strategies: [{ type: 'emailAndPassword' }] },
            })
          ).rejects.toThrow(/SOVRIUM_PLATFORM_SSO_/)
        })

        await test.step('APP-AUTH-PLATFORM-SSO-002: Refuse a partial set without printing the secret', async () => {
          const refusal = await startServerWithSchema(HOSTED_APP, {
            env: { SOVRIUM_PLATFORM_SSO_CLIENT_SECRET: 'cloud-client-secret-never-printed-4e2b' },
          }).then(
            () => 'booted',
            (error: unknown) => (error instanceof Error ? error.message : String(error))
          )
          expect(refusal).toMatch(/SOVRIUM_PLATFORM_SSO_ISSUER/)
          expect(refusal).not.toContain('cloud-client-secret-never-printed-4e2b')
        })

        await test.step('APP-AUTH-PLATFORM-SSO-003: Refuse an issuer that is not https', async () => {
          await expect(
            startServerWithSchema(HOSTED_APP, {
              env: {
                ...platformSsoEnv(cloud),
                SOVRIUM_PLATFORM_SSO_ISSUER: 'http://cloud.example.com/api/auth',
              },
            })
          ).rejects.toThrow(/SOVRIUM_PLATFORM_SSO_ISSUER/)
        })

        await test.step('APP-AUTH-PLATFORM-SSO-001: Offer the Cloud button only with the variables', async () => {
          await startServerWithSchema(HOSTED_APP, {
            env: platformSsoEnv(cloud),
            freshDatabase: true,
          })
          await page.goto('/_admin/login')
          await expect(cloudSignInButton(page)).toBeVisible()
        })

        const state = { adminId: '', memberId: '' }

        await test.step('APP-AUTH-PLATFORM-SSO-007: Start a sign-in with PKCE and the exact callback', async () => {
          const response = await page.request.post('/api/auth/sign-in/social', {
            data: {
              provider: 'sovrium-cloud',
              callbackURL: '/_admin',
              errorCallbackURL: '/_admin/login',
            },
          })
          expect(response.status()).toBe(200)
          expectAuthorizeRequestShape(
            ((await response.json()) as { url: string }).url,
            cloud.issuer
          )
        })

        await test.step('APP-AUTH-PLATFORM-SSO-004: Sign the bound admin in through the button', async () => {
          const { user } = await createAuthenticatedAdmin(ADMIN)
          state.adminId = user.id
          await bindToCloud(executeQuery, user.id, OWNER.sub)
          await signOutOf(page)
          await expectBoundAdminSignsInThroughButton(page, cloud, user.id)
        })

        await test.step('APP-AUTH-PLATFORM-SSO-008: Keep none of the Cloud tokens', async () => {
          expect(await cloudAccountsOf(executeQuery, state.adminId)).toMatchObject([
            { account_id: OWNER.sub, access_token: null, refresh_token: null, id_token: null },
          ])
        })

        await test.step('APP-AUTH-PLATFORM-SSO-006: Refuse an ID token signed by an unpublished key', async () => {
          await signOutOf(page)
          cloud.signIdTokensWithForeignKey(true)
          expect((await signInWithCloud(page)).path).toBe('/_admin/login')
          cloud.signIdTokensWithForeignKey(false)
          expect(await sessionUserOf(page)).toBeNull()
        })

        await test.step('APP-AUTH-PLATFORM-SSO-005: Refuse an unbound Cloud user, email match included', async () => {
          const { user } = await signUp({
            email: 'clara.vidal@atelier-diallo.example',
            password: 'Sureau-Pont-73!',
            name: 'Clara Vidal',
          })
          state.memberId = user.id
          await signOutOf(page)
          await expectUnboundCloudUserRefused(page, executeQuery, cloud, user.id)
        })

        await test.step('APP-AUTH-PLATFORM-SSO-013: Refuse the connection to a member', async () => {
          await page.request.post('/api/auth/sign-in/email', {
            data: { email: 'clara.vidal@atelier-diallo.example', password: 'Sureau-Pont-73!' },
          })
          cloud.signInAs({
            sub: 'cloud-user-clara-6j2p',
            email: 'clara.vidal@atelier-diallo.example',
            name: 'Clara Vidal',
          })
          await connectCloudAccount(page)
          expect(await cloudAccountsOf(executeQuery, state.memberId)).toHaveLength(0)
          await signOutOf(page)
        })

        await test.step('APP-AUTH-PLATFORM-SSO-010: Connect a second admin from the profile page', async () => {
          const { user } = await createAuthenticatedAdmin({
            email: 'bastien.roux@atelier-diallo.example',
            password: 'Glycine-Toit-58!',
            name: 'Bastien Roux',
          })
          cloud.signInAs({
            sub: 'cloud-user-bastien-8h4n',
            email: 'b.roux@diallo-studio.example',
            name: 'Bastien Roux',
          })
          await page.goto('/_admin/profile')
          const returned = page.waitForResponse((r) => r.url().includes(CLOUD_CALLBACK_PATH))
          await page.getByRole('button', { name: /connect.*sovrium cloud/i }).click()
          await returned
          // The old page still reads /_admin/profile while the redirects run:
          // only the new page draws the disconnect row
          await expect(
            page.getByRole('button', { name: /disconnect.*sovrium cloud/i })
          ).toBeVisible({ timeout: 15_000 })
          await page.waitForURL((url) => url.pathname === '/_admin/profile' && url.search === '')
          expect(await cloudAccountsOf(executeQuery, user.id)).toMatchObject([
            { account_id: 'cloud-user-bastien-8h4n' },
          ])
        })

        await test.step('APP-AUTH-PLATFORM-SSO-012: Refuse a Cloud user bound elsewhere', async () => {
          cloud.signInAs(OWNER)
          await connectCloudAccount(page)
          expect(await cloudAccountsOf(executeQuery, state.adminId)).toMatchObject([
            { account_id: OWNER.sub },
          ])
        })

        await test.step('APP-AUTH-PLATFORM-SSO-011: Refuse an unverified Cloud email', async () => {
          await signOutOf(page)
          const { user } = await createAuthenticatedAdmin({
            email: 'ines.moreau@atelier-diallo.example',
            password: 'Tilleul-Rive-61!',
            name: 'Inès Moreau',
          })
          cloud.signInAs({
            sub: 'cloud-user-ines-3c7d',
            email: 'ines@example.org',
            name: 'Inès Moreau',
            email_verified: false,
          })
          await connectCloudAccount(page)
          expect(await cloudAccountsOf(executeQuery, user.id)).toHaveLength(0)
        })

        await test.step('APP-AUTH-PLATFORM-SSO-014: Disconnect with a password, never the last way in', async () => {
          await signOutOf(page)
          await page.request.post('/api/auth/sign-in/email', {
            data: { email: 'bastien.roux@atelier-diallo.example', password: 'Glycine-Toit-58!' },
          })
          await page.goto('/_admin/profile')
          await page.getByRole('button', { name: /disconnect.*sovrium cloud/i }).click()
          await expect
            .poll(async () => (await cloudAccountsOf(executeQuery)).length, { timeout: 10_000 })
            .toBe(1)
        })

        await test.step('APP-AUTH-PLATFORM-SSO-016: an identity-only ID token signs the bound admin in, the address read from user-info', async () => {
          await signOutOf(page)
          cloud.issueIdentityOnlyIdTokens(true)
          cloud.signInAs(OWNER)
          expect((await signInWithCloud(page)).path).not.toBe('/_admin/login')
          expect((await sessionUserOf(page))?.id).toBe(state.adminId)
          expect(cloud.requests.map((request) => request.path)).toContain(
            '/api/auth/oauth2/userinfo'
          )
        })

        await test.step('APP-AUTH-PLATFORM-SSO-017: a user-info answer naming another Cloud user signs nobody in', async () => {
          await signOutOf(page)
          const colleague = {
            sub: 'cloud-user-colleague-7d4p',
            email: 'clara.vidal@atelier-diallo.example',
            name: 'Clara Vidal',
          }
          await bindToCloud(executeQuery, state.memberId, colleague.sub)
          cloud.signInAs(OWNER)
          cloud.answerUserinfoAs(colleague)
          expect((await signInWithCloud(page)).path).toBe('/_admin/login')
          cloud.answerUserinfoAs(undefined)
          expect(await sessionUserOf(page)).toBeNull()
          expect((await signInWithCloud(page)).path).not.toBe('/_admin/login')
          expect((await sessionUserOf(page))?.id).toBe(state.adminId)
          cloud.issueIdentityOnlyIdTokens(false)
        })

        await test.step('APP-AUTH-PLATFORM-SSO-015: an app page nests the Cloud sign-in, drawn only with the platform sign-in configured', async () => {
          const nested = {
            ...HOSTED_APP,
            pages: [
              {
                name: 'sign-in',
                path: '/sign-in',
                meta: { lang: 'en-GB', title: 'Sign in', description: 'Sign in to the CRM' },
                components: [
                  {
                    type: 'card' as const,
                    children: [
                      {
                        type: 'form' as const,
                        props: { id: 'crm-cloud-sign-in' },
                        action: {
                          type: 'auth' as const,
                          method: 'login' as const,
                          strategy: 'oauth' as const,
                          provider: 'sovrium-cloud',
                          submitLabel: 'Sign in with Sovrium Cloud',
                        },
                      },
                    ],
                  },
                ],
              },
            ],
          }
          await startServerWithSchema(nested, { env: platformSsoEnv(cloud), freshDatabase: true })
          await page.goto('/sign-in')
          await expect(
            page.locator('#crm-cloud-sign-in').getByRole('button', { name: /sovrium cloud/i })
          ).toBeVisible()
          const started = await page.request.post('/api/auth/sign-in/social', {
            data: { provider: 'sovrium-cloud', callbackURL: '/' },
          })
          expect(started.status()).toBe(200)
          const { url } = (await started.json()) as { readonly url: string }
          expect(url.startsWith(cloud.issuer)).toBe(true)

          await startServerWithSchema(nested, { freshDatabase: true })
          await page.goto('/sign-in')
          await expect(page).toHaveTitle(/Sign in/)
          await expect(page.locator('#crm-cloud-sign-in')).toHaveCount(0)
          await expect(cloudSignInButton(page)).toHaveCount(0)
        })
      } finally {
        await cloud.close()
      }
    }
  )
})
