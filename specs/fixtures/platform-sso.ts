/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect } from '@playwright/test'
import { createLocalOidcProvider, type LocalOidcProvider } from '@/specs/fixtures/sso-oidc-provider'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Page } from '@playwright/test'

/**
 * Shared steps for the "Sign in with Sovrium Cloud" specs
 * (`specs/user-management/platform-sso.spec.ts`, and the platform seed in
 * `specs/bootstrap-no-config.spec.ts`).
 *
 * The Cloud is `createLocalOidcProvider({ layout: 'sovrium-cloud' })`: a real
 * OpenID Connect provider on a loopback port, laid out as a Sovrium Cloud lays
 * out its own — issuer `<origin>/api/auth`, endpoints `<issuer>/oauth2/*` and
 * keys at `<issuer>/jwks`. The app under test is configured the only way a
 * hosted app is: through the `SOVRIUM_PLATFORM_SSO_*` environment.
 */

/** The provider id the platform sign-in registers, reserved for it. */
export const CLOUD_PROVIDER_ID = 'sovrium-cloud'

/** The callback a Cloud registration names for an app (its `redirectUri`). */
export const CLOUD_CALLBACK_PATH = `/api/auth/callback/${CLOUD_PROVIDER_ID}`

/** The client this app is registered as at the stand-in Cloud. */
const APP_CLIENT = {
  clientId: 'app-atelier-crm-3k9q',
  clientSecret: 'cloud-client-secret-9d1f7a2c5e',
} as const

/** The Cloud user who deployed the app: its owner. */
export const OWNER = {
  sub: 'cloud-user-amara-7f3k2',
  email: 'amara.diallo@atelier-diallo.example',
  name: 'Amara Diallo',
} as const

/** Start the stand-in Cloud. Close it in a `finally`: it holds a port. */
export const startStandInCloud = (): Promise<LocalOidcProvider> =>
  createLocalOidcProvider({ ...APP_CLIENT, layout: 'sovrium-cloud' })

/** The environment Sovrium Cloud writes for an app it hosts. */
export const platformSsoEnv = (
  cloud: Pick<LocalOidcProvider, 'issuer' | 'clientId' | 'clientSecret'>,
  options: { readonly adminSubject?: string } = {}
): Record<string, string> => ({
  SOVRIUM_PLATFORM_SSO_ISSUER: cloud.issuer,
  SOVRIUM_PLATFORM_SSO_CLIENT_ID: cloud.clientId,
  SOVRIUM_PLATFORM_SSO_CLIENT_SECRET: cloud.clientSecret,
  ...(options.adminSubject === undefined
    ? {}
    : { SOVRIUM_PLATFORM_SSO_ADMIN_SUBJECT: options.adminSubject }),
})

/** The button the console sign-in page offers when the platform sign-in is on. */
export const cloudSignInButton = (page: Page) =>
  page.getByRole('button', { name: /sovrium cloud/i })

/** Where a flow through the Cloud came back to on the app. */
export interface CloudReturn {
  /** The status the app answered when the flow was started. */
  readonly started: number
  /** The app path the browser ended on; `null` when the flow could not start. */
  readonly path: string | null
  readonly error: string | null
}

/**
 * Follow the browser from the app to the Cloud and back, and resolve where it
 * landed. The Cloud auto-consents as whoever `signInAs(...)` named.
 */
const followThroughCloud = async (page: Page, url: string): Promise<CloudReturn> => {
  const appOrigin = new URL(page.url()).origin
  await page.goto(url)
  await page.waitForURL(
    (current) => current.origin === appOrigin && !current.pathname.startsWith('/api/auth/'),
    { timeout: 15_000 }
  )
  const landed = new URL(page.url())
  return { started: 200, path: landed.pathname, error: landed.searchParams.get('error') }
}

/**
 * Sign in through the Cloud the way the console button does — `POST
 * /api/auth/sign-in/social` from the page's own context, so the state cookie
 * lands in the same jar — then follow the browser there and back.
 */
export const signInWithCloud = async (page: Page): Promise<CloudReturn> => {
  await page.goto('/_admin/login')
  const response = await page.request.post('/api/auth/sign-in/social', {
    data: {
      provider: CLOUD_PROVIDER_ID,
      callbackURL: '/_admin',
      errorCallbackURL: '/_admin/login',
    },
  })
  expect(response.status(), await response.text()).toBe(200)
  const { url } = (await response.json()) as { readonly url: string }
  return followThroughCloud(page, url)
}

/**
 * Start binding the signed-in account to a Cloud user — `POST
 * /api/auth/link-social`, what the profile page's connect row does — and
 * follow the browser through the Cloud when the app lets the flow start.
 */
export const connectCloudAccount = async (page: Page): Promise<CloudReturn> => {
  await page.goto('/_admin/profile')
  const response = await page.request.post('/api/auth/link-social', {
    data: {
      provider: CLOUD_PROVIDER_ID,
      callbackURL: '/_admin/profile',
      errorCallbackURL: '/_admin/profile',
    },
  })
  if (response.status() !== 200) return { started: response.status(), path: null, error: null }
  const { url } = (await response.json()) as { readonly url?: string }
  if (url === undefined) return { started: response.status(), path: null, error: null }
  return followThroughCloud(page, url)
}

/** One account row binding a user to the Cloud. */
export interface CloudAccountRow {
  readonly user_id: string
  readonly account_id: string
  readonly access_token: string | null
  readonly refresh_token: string | null
  readonly id_token: string | null
  readonly password: string | null
}

/** Every account row binding a user to the Cloud, optionally for one user. */
export const cloudAccountsOf = async (
  executeQuery: ExecuteQueryFn,
  userId?: string
): Promise<readonly CloudAccountRow[]> => {
  const result =
    userId === undefined
      ? await executeQuery(
          'SELECT user_id, account_id, access_token, refresh_token, id_token, password FROM auth.account WHERE provider_id = $1 ORDER BY created_at',
          [CLOUD_PROVIDER_ID]
        )
      : await executeQuery(
          'SELECT user_id, account_id, access_token, refresh_token, id_token, password FROM auth.account WHERE provider_id = $1 AND user_id = $2 ORDER BY created_at',
          [CLOUD_PROVIDER_ID, userId]
        )
  return result.rows as readonly CloudAccountRow[]
}

/**
 * Bind a user to a Cloud user directly in the database — the state an earlier
 * sign-in or connection leaves — so a spec can start from it.
 */
export const bindToCloud = async (
  executeQuery: ExecuteQueryFn,
  userId: string,
  sub: string
): Promise<void> => {
  await executeQuery(
    'INSERT INTO auth.account (id, account_id, provider_id, user_id, created_at, updated_at) VALUES ($1, $2, $3, $4, now(), now())',
    [`spec-cloud-${sub}`, sub, CLOUD_PROVIDER_ID, userId]
  )
}

/** How many users the app holds. */
export const userCount = async (executeQuery: ExecuteQueryFn): Promise<number> => {
  const result = await executeQuery('SELECT count(*)::int AS c FROM auth."user"')
  return Number((result.rows[0] as { readonly c: number | string } | undefined)?.c ?? 0)
}
