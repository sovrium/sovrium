/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { WINDOW, expect } from '@/specs/fixtures/desktop-bundle'
import type { DesktopApp } from '@/specs/fixtures/desktop-bundle'

/**
 * The owner's first account, made in a real window's app pane
 * (`specs/desktop/bundle/`).
 *
 * A new app from the "from a description" door already has sign-in: the
 * engine's scaffold declares it, so the app has no owner yet and its window's
 * pane opens the engine's first-account page. Every journey that needs the app
 * itself in the pane goes through this page first, as the person does.
 */

/** The engine's first-account page, as the pane opens it. */
export const FIRST_ACCOUNT_PATH = '/auth/first-account'

/** The owner, as they type themselves in. */
export const OWNER = {
  name: 'Claire Martin',
  email: 'claire@atelier-lune.example',
  password: 'Lune-et-Fils-Devis-2026',
} as const

/** The owner fills the engine's own page and sends it, as typing and clicking do. */
export const FILL_AND_SEND = `
  const form = document.getElementById('first-account-form')
  if (!form) return false
  form.elements.name.value = ${JSON.stringify(OWNER.name)}
  form.elements.email.value = ${JSON.stringify(OWNER.email)}
  form.elements.password.value = ${JSON.stringify(OWNER.password)}
  document.getElementById('first-account-submit').click()
  return true`

/** A window's pane on the engine's first-account page, loaded, asking for a password. */
export async function paneOnFirstAccountPage(
  app: DesktopApp,
  window: string = WINDOW.main
): Promise<void> {
  await app.waitFor(
    WINDOW.paneOf(window),
    `return location.pathname === ${JSON.stringify(FIRST_ACCOUNT_PATH)}` +
      ` && document.readyState === 'complete'` +
      ` && !!document.querySelector('input[name="password"]')`,
    120_000
  )
}

/** The account a window's pane is signed in as, read from the engine, or `null`. */
export const paneSignedInAs = (
  app: DesktopApp,
  window: string = WINDOW.main
): Promise<string | null> =>
  app.eval<string | null>(
    WINDOW.paneOf(window),
    `const r = await fetch('/api/auth/get-session', { credentials: 'same-origin' });` +
      ` if (!r.ok) return null; const body = await r.json().catch(() => null);` +
      ` return body && body.user ? body.user.email : null`
  )

/**
 * The owner makes their account on the first-account page of a window's pane;
 * answers once the pane shows the app's home page, loaded and signed in as them.
 * Answers the pane's address.
 */
export async function makeOwnerAccount(
  app: DesktopApp,
  window: string = WINDOW.main
): Promise<string> {
  const pane = WINDOW.paneOf(window)
  await paneOnFirstAccountPage(app, window)
  await app.waitFor(pane, FILL_AND_SEND)
  await app.waitFor(
    pane,
    `return location.protocol === 'http:' && location.pathname === '/'` +
      ` && document.readyState === 'complete'`,
    120_000
  )
  expect(await paneSignedInAs(app, window)).toBe(OWNER.email)
  return app.eval<string>(pane, 'return location.href')
}
