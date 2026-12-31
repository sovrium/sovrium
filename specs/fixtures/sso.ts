/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect } from '@playwright/test'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Page } from '@playwright/test'

/**
 * Shared steps for the single sign-on specs (`specs/authentication/sso/`).
 *
 * The identity providers themselves are local test doubles —
 * `createLocalOidcProvider()` and `createLocalSamlIdp()` — so these helpers
 * only drive the relying-party side: start a sign-in, follow the browser
 * through the provider and back, and read who ended up signed in.
 */

/** Where a successful sign-in lands; any path works, the session is what is read. */
export const SSO_SUCCESS_PATH = '/welcome'
/** Where a refused sign-in lands, carrying `?error=…`. */
export const SSO_ERROR_PATH = '/sign-in-failed'

/** The signed-in user of the page's browser context, or `null`. */
export interface SignedInUser {
  readonly id: string
  readonly email: string
  readonly name: string
  readonly role?: string | null
}

/** Read the page context's current session through the auth API. */
export const sessionUserOf = async (page: Page): Promise<SignedInUser | null> => {
  const response = await page.request.get('/api/auth/get-session')
  expect(response.status()).toBe(200)
  const body = (await response.json()) as { readonly user?: SignedInUser } | null
  return body?.user ?? null
}

/**
 * Start an SSO sign-in the way the sign-in button does — `POST
 * /api/auth/sign-in/sso` from the page's own context, so the flow's state
 * cookie lands in the same jar — then follow the browser through the provider
 * and back. Resolves with the path the browser ended on.
 */
export const signInThroughProvider = async (
  page: Page,
  start: { readonly providerId: string } | { readonly email: string }
): Promise<{ readonly path: string; readonly error: string | null }> => {
  await page.goto('/')
  const response = await page.request.post('/api/auth/sign-in/sso', {
    data: { ...start, callbackURL: SSO_SUCCESS_PATH, errorCallbackURL: SSO_ERROR_PATH },
  })
  expect(response.status()).toBe(200)
  const { url } = (await response.json()) as { readonly url: string }
  await page.goto(url)
  await page.waitForURL(
    (current) => current.pathname === SSO_SUCCESS_PATH || current.pathname === SSO_ERROR_PATH,
    { timeout: 15_000 }
  )
  const landed = new URL(page.url())
  return { path: landed.pathname, error: landed.searchParams.get('error') }
}

/** Every account row with this email (case-insensitive), oldest first. */
export const accountsWithEmail = async (
  executeQuery: ExecuteQueryFn,
  email: string
): Promise<
  readonly { readonly id: string; readonly role: string | null; readonly name: string }[]
> => {
  const result = await executeQuery(
    'SELECT id, role, name FROM auth."user" WHERE lower(email) = lower($1) ORDER BY created_at',
    [email]
  )
  return result.rows as readonly {
    readonly id: string
    readonly role: string | null
    readonly name: string
  }[]
}

/** The provider ids linked to a user (`auth.account.provider_id`). */
export const linkedProvidersOf = async (
  executeQuery: ExecuteQueryFn,
  userId: string
): Promise<readonly string[]> => {
  const result = await executeQuery(
    'SELECT provider_id FROM auth.account WHERE user_id = $1 ORDER BY provider_id',
    [userId]
  )
  return (result.rows as readonly { readonly provider_id: string }[]).map((row) => row.provider_id)
}

/** Sign the page context out, so the next sign-in starts from nothing. */
export const signOutOf = async (page: Page): Promise<void> => {
  await page.request.post('/api/auth/sign-out', { data: {} })
  await page.context().clearCookies()
}
