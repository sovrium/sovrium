/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect } from '@playwright/test'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { Page } from '@playwright/test'

/**
 * Shared steps for the passkey specs (`specs/authentication/passkeys/`).
 *
 * UI contract: the `registerPasskey` action draws a button named
 * `Add a passkey` and, once the device has saved it, a status reading
 * `Passkey added`; the login form with `strategy: passkey` draws a button named
 * `Sign in with a passkey`. The virtual authenticator
 * (`addVirtualAuthenticator`) answers the browser's WebAuthn prompts.
 */

export const PASSKEY_SIGNED_IN_PATH = '/welcome'

/**
 * Boot passkey apps on `localhost`. WebAuthn refuses an IP address as the
 * relying-party id — Chromium answers `SecurityError: This is an invalid
 * domain` — so the harness's default `127.0.0.1` bind can never register or
 * use a passkey. A spec that names its own `SOVRIUM_BIND_HOST` keeps it, and the
 * client address follows (`clientHostForServerEnv`).
 */
export const PASSKEY_SERVER_ENV = { SOVRIUM_BIND_HOST: 'localhost' } as const

/** The account page (register) and the login page (sign in) every passkey app carries. */
export const passkeyPages = [
  {
    name: 'account',
    path: '/account',
    meta: { lang: 'en-US', title: 'Your account', description: 'Manage how you sign in' },
    components: [
      { type: 'text', element: 'h1', content: 'Your account' },
      {
        type: 'form',
        props: { id: 'add-passkey' },
        action: { type: 'auth', method: 'registerPasskey' },
      },
    ],
  },
  {
    name: 'login',
    path: '/login',
    meta: { lang: 'en-US', title: 'Sign in', description: 'Sign in to the back office' },
    components: [
      { type: 'text', element: 'h1', content: 'Sign in' },
      {
        type: 'form',
        props: { id: 'passkey-sign-in' },
        action: {
          type: 'auth',
          method: 'login',
          strategy: 'passkey',
          onSuccess: { navigate: PASSKEY_SIGNED_IN_PATH },
        },
      },
    ],
  },
] as const

/** Register a passkey for the signed-in user from the account page. */
export const registerPasskeyFromAccountPage = async (page: Page): Promise<void> => {
  await page.goto('/account')
  await waitForIslandReady(page, '[data-island="auth-form"]')
  await page.getByRole('button', { name: 'Add a passkey' }).click()
  // Filtered: a page may hold other live regions (a list's loading state is one)
  await expect(page.getByRole('status').filter({ hasText: 'Passkey added' })).toBeVisible()
}

/** Sign in from the login page's passkey button and wait for the landing. */
export const signInWithPasskey = async (page: Page): Promise<void> => {
  await page.goto('/login')
  await waitForIslandReady(page, '[data-island="auth-form"]')
  await page.getByRole('button', { name: 'Sign in with a passkey' }).click()
  await page.waitForURL((url) => url.pathname === PASSKEY_SIGNED_IN_PATH, { timeout: 15_000 })
}

/** The passkeys the signed-in user holds, as the auth API lists them. */
export const listedPasskeys = async (page: Page): Promise<readonly { readonly id: string }[]> => {
  const response = await page.request.get('/api/auth/passkey/list-user-passkeys')
  expect(response.status()).toBe(200)
  return (await response.json()) as readonly { readonly id: string }[]
}

/** The email of the page context's session, or `null`. */
export const sessionEmailOf = async (page: Page): Promise<string | null> => {
  const response = await page.request.get('/api/auth/get-session')
  const body = (await response.json()) as { readonly user?: { readonly email: string } } | null
  return body?.user?.email ?? null
}
