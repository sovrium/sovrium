/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { randomUUID } from 'node:crypto'
import { mergeTests } from '@playwright/test'
import { expect } from '@/specs/fixtures'
import { test as engineTest } from '@/specs/fixtures/computer-desktop'
import { test as shellTest } from '@/specs/fixtures/desktop-shell'
import {
  ATELIER_READY,
  RUNNING_WINDOW,
  emitBuilderFrame,
  emitShellEvent,
} from '@/specs/helpers/builder-panel'
import type { AppEncoded } from '@/domain/models/app'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the app pane's sign-in: the engine's half a spec can observe
 *
 * Source: docs/user-stories/as-business-owner/desktop/app-pane-sign-in.md
 * US: US-DESKTOP-APP-PANE-SIGN-IN
 *
 * The pane itself (its cookie store, its navigation, its downloads) is the
 * native side's (`cargo test`, packaging tier). What a spec can observe here is
 * what the pane is given: for an app nobody signs in to, the page itself as any
 * visitor gets it, and no session to set. The session frames are proved by
 * `specs/authentication/desktop-session.spec.ts`. The panel's line when the
 * native side refuses the pane its sign-in runs in the desktop shell harness,
 * its IPC and events mocked.
 */

/** The engine started by the desktop app, and the window's front end with its IPC mocked. */
const test = mergeTests(engineTest, shellTest)

/** The panel's line when the app's window is refused its sign-in. */
const REFUSED_LINE = 'pane-sign-in-refused'

/** Its Try again (DEC-1955 point 6). */
const RETRY = 'pane-sign-in-retry'

/** The chat's sentence while the pane shows the first-account page (DEC-1955 point 2). */
const ACCOUNT_WHY = 'start-account-why'

/** Payloads the native side never sends as `pane:sign-in`: each must show nothing. */
const NOT_A_SIGN_IN_STATE: ReadonlyArray<Readonly<Record<string, unknown>>> = [
  { state: 'refused', reason: 'banned' },
  { state: 'Refused' },
  { state: 'denied' },
  { status: 'refused' },
  {},
]

/** Emit `pane:sign-in` as the native side does. */
const paneSignIn = (page: Page, payload: Readonly<Record<string, unknown>>): Promise<void> =>
  emitShellEvent(page, 'pane:sign-in', payload)

/** The studio's public price list: nobody signs in to it. */
const PRICE_LIST: AppEncoded = {
  name: 'tarifs',
  displayName: 'Tarifs Atelier Lune',
  pages: [
    {
      name: 'home',
      path: '/',
      components: [{ type: 'text', element: 'h1', content: 'Our prices for 2027' }],
    },
  ],
}

test.describe('US-DESKTOP-APP-PANE-SIGN-IN: the app pane opens signed in', () => {
  test(
    'APP-DESKTOP-APP-PANE-SIGN-IN-002: should give the pane the page as any visitor gets it, and no session, for an app nobody signs in to',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ startDesktopEngine, page }) => {
      // GIVEN: the price list, open in the desktop app
      const desktop = await startDesktopEngine(PRICE_LIST)

      // WHEN: the desktop asks for a session, then the pane loads the app
      const id = randomUUID()
      desktop.sendRaw(JSON.stringify({ v: 1, k: desktop.key, type: 'session_request', id }))
      await page.goto(desktop.url)

      // THEN: the page shows as for any visitor, with no sign-in screen
      await expect(page.getByRole('heading', { name: 'Our prices for 2027' })).toBeVisible()
      expect(new URL(page.url()).pathname).toBe('/')
      // AND: the engine answered that nobody signs in here, so nothing was set
      await expect
        .poll(
          () => desktop.violations().some((violation) => violation.detail.includes('"no-sign-in"')),
          {
            timeout: 15_000,
          }
        )
        .toBe(true)
    }
  )

  test(
    'APP-DESKTOP-APP-PANE-SIGN-IN-016: should show one plain line in the chat while the app is refused its sign-in, take it away once cleared, and show nothing for any other signal',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the studio's window open, its builder ready
      await desktopShell.open('shell', RUNNING_WINDOW)
      await emitBuilderFrame(page, ATELIER_READY)
      await expect(page.getByTestId(REFUSED_LINE)).toHaveCount(0)

      // WHEN: the native side sends signals of any other shape
      for (const payload of NOT_A_SIGN_IN_STATE) await paneSignIn(page, payload)

      // THEN: the panel shows nothing for them
      await expect(page.getByTestId(REFUSED_LINE)).toHaveCount(0)

      // WHEN: the native side says the app's window is refused its sign-in
      await paneSignIn(page, { state: 'refused' })

      // THEN: the chat shows the one plain line, and nothing technical
      await expect(page.getByTestId(REFUSED_LINE)).toHaveText('Sign in to open your app here.')
      // AND: a signal of another shape does not take it away
      await paneSignIn(page, { state: 'clear', reason: 'signed-in' })
      await expect(page.getByTestId(REFUSED_LINE)).toHaveText('Sign in to open your app here.')

      // WHEN: the native side says the sign-in is clear
      await paneSignIn(page, { state: 'clear' })

      // THEN: the line goes
      await expect(page.getByTestId(REFUSED_LINE)).toHaveCount(0)

      // GIVEN: the same window, the app in French
      await desktopShell.open('shell', RUNNING_WINDOW)
      await emitBuilderFrame(page, { ...ATELIER_READY, locale: 'fr' })
      await expect(page.locator('html')).toHaveAttribute('lang', 'fr')

      // WHEN: the app's window is refused its sign-in
      await paneSignIn(page, { state: 'refused' })

      // THEN: the line is in French
      await expect(page.getByTestId(REFUSED_LINE)).toHaveText(
        'Connecte-toi pour ouvrir ton app ici.'
      )
    }
  )

  test(
    'APP-DESKTOP-APP-PANE-SIGN-IN-019: should offer Try again on the refused line, ask the app again once, and keep the line until the sign-in is clear',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the studio's window, its app refused its sign-in
      await desktopShell.open('shell', RUNNING_WINDOW)
      await emitBuilderFrame(page, ATELIER_READY)
      await paneSignIn(page, { state: 'refused' })
      await expect(page.getByTestId(REFUSED_LINE)).toHaveText(/Sign in to open your app here\./)

      // WHEN: the person chooses Try again
      await page.getByTestId(REFUSED_LINE).getByTestId(RETRY).click()

      // THEN: Sovrium asks the app again, once, with nothing else
      await expect
        .poll(async () =>
          (await desktopShell.ipcCalls()).filter((call) => call.cmd === 'app_pane_sign_in_retry')
        )
        .toHaveLength(1)
      const retry = (await desktopShell.ipcCalls()).find(
        (call) => call.cmd === 'app_pane_sign_in_retry'
      )
      expect(retry?.payload).toEqual({})
      // AND: the line stays until the native side says the sign-in is clear
      await expect(page.getByTestId(REFUSED_LINE)).toBeVisible()
      await paneSignIn(page, { state: 'clear' })
      await expect(page.getByTestId(REFUSED_LINE)).toHaveCount(0)
    }
  )

  test(
    "APP-DESKTOP-APP-PANE-SIGN-IN-020: should say in one sentence why the account is made in the app while the first-account page shows, in the person's language",
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a new app's window, its builder ready
      await desktopShell.open('shell', RUNNING_WINDOW)
      await emitBuilderFrame(page, ATELIER_READY)
      await expect(page.getByTestId(ACCOUNT_WHY)).toHaveCount(0)

      // WHEN: the pane shows the first-account page
      await paneSignIn(page, { state: 'first-account' })

      // THEN: the chat says why, in one plain sentence
      const why = page.getByTestId(ACCOUNT_WHY)
      await expect(why).toBeVisible()
      const english = (await why.innerText()).trim()
      expect(english.split(/(?<=[.!?])\s+/).filter((part) => part !== '')).toHaveLength(1)
      expect(english).not.toMatch(/first-account|session|token|auth/i)
      // AND: it is not the refused line
      await expect(page.getByTestId(REFUSED_LINE)).toHaveCount(0)

      // WHEN: the account is made and the sign-in is clear
      await paneSignIn(page, { state: 'clear' })

      // THEN: the sentence goes
      await expect(page.getByTestId(ACCOUNT_WHY)).toHaveCount(0)

      // GIVEN: the same window, in French
      await desktopShell.open('shell', RUNNING_WINDOW)
      await emitBuilderFrame(page, { ...ATELIER_READY, locale: 'fr' })
      await expect(page.locator('html')).toHaveAttribute('lang', 'fr')

      // WHEN: the pane shows the first-account page
      await paneSignIn(page, { state: 'first-account' })

      // THEN: the sentence is the French one, not the English
      await expect(page.getByTestId(ACCOUNT_WHY)).toBeVisible()
      expect((await page.getByTestId(ACCOUNT_WHY).innerText()).trim()).not.toBe(english)
    }
  )

  test(
    'APP-DESKTOP-APP-PANE-SIGN-IN-REGRESSION: an app nobody signs in to opens as for a visitor, and a refused sign-in shows its line',
    { tag: ['@regression', '@domain:desktop'] },
    async ({ startDesktopEngine, desktopShell, page }) => {
      await test.step('APP-DESKTOP-APP-PANE-SIGN-IN-002: the page, and no session', async () => {
        const desktop = await startDesktopEngine(PRICE_LIST)
        desktop.sendRaw(
          JSON.stringify({ v: 1, k: desktop.key, type: 'session_request', id: randomUUID() })
        )
        await page.goto(desktop.url)
        await expect(page.getByRole('heading', { name: 'Our prices for 2027' })).toBeVisible()
        await expect
          .poll(() =>
            desktop.violations().some((violation) => violation.detail.includes('"no-sign-in"'))
          )
          .toBe(true)
      })

      await test.step('APP-DESKTOP-APP-PANE-SIGN-IN-016: the refusal line, shown, cleared, and nothing for another shape', async () => {
        await desktopShell.open('shell', RUNNING_WINDOW)
        await emitBuilderFrame(page, ATELIER_READY)
        for (const payload of NOT_A_SIGN_IN_STATE) await paneSignIn(page, payload)
        await expect(page.getByTestId(REFUSED_LINE)).toHaveCount(0)
        await paneSignIn(page, { state: 'refused' })
        await expect(page.getByTestId(REFUSED_LINE)).toHaveText('Sign in to open your app here.')
        await paneSignIn(page, { state: 'clear', reason: 'signed-in' })
        await expect(page.getByTestId(REFUSED_LINE)).toHaveText('Sign in to open your app here.')
        await paneSignIn(page, { state: 'clear' })
        await expect(page.getByTestId(REFUSED_LINE)).toHaveCount(0)
        await desktopShell.open('shell', RUNNING_WINDOW)
        await emitBuilderFrame(page, { ...ATELIER_READY, locale: 'fr' })
        await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
        await paneSignIn(page, { state: 'refused' })
        await expect(page.getByTestId(REFUSED_LINE)).toHaveText(
          'Connecte-toi pour ouvrir ton app ici.'
        )
      })

      await test.step('APP-DESKTOP-APP-PANE-SIGN-IN-019: Try again asks the app once, the line kept until clear', async () => {
        await desktopShell.open('shell', RUNNING_WINDOW)
        await emitBuilderFrame(page, ATELIER_READY)
        await paneSignIn(page, { state: 'refused' })
        await page.getByTestId(REFUSED_LINE).getByTestId(RETRY).click()
        await expect
          .poll(async () =>
            (await desktopShell.ipcCalls()).filter((call) => call.cmd === 'app_pane_sign_in_retry')
          )
          .toHaveLength(1)
        await expect(page.getByTestId(REFUSED_LINE)).toBeVisible()
        await paneSignIn(page, { state: 'clear' })
        await expect(page.getByTestId(REFUSED_LINE)).toHaveCount(0)
      })

      await test.step('APP-DESKTOP-APP-PANE-SIGN-IN-020: one sentence on why the account is made in the app', async () => {
        await paneSignIn(page, { state: 'first-account' })
        await expect(page.getByTestId(ACCOUNT_WHY)).toBeVisible()
        await expect(page.getByTestId(REFUSED_LINE)).toHaveCount(0)
        await paneSignIn(page, { state: 'clear' })
        await expect(page.getByTestId(ACCOUNT_WHY)).toHaveCount(0)
      })
    }
  )
})
