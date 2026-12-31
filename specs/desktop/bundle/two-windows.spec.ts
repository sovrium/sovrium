/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { DOM, WINDOW, byTestId, expect, reachChat, test } from '@/specs/fixtures/desktop-bundle'
import { startFakeLlmServer } from '@/specs/fixtures/fake-llm-server'
import { makeOwnerAccount, paneOnFirstAccountPage } from '@/specs/helpers/desktop-owner-account'
import type { DesktopApp } from '@/specs/fixtures/desktop-bundle'

/**
 * Two apps in two real windows of the desktop app, then one closed
 *
 * Source: docs/user-stories/as-business-owner/desktop/journeys/two-apps.md
 * US: US-DESKTOP-JOURNEYS-TWO-APPS
 *
 * `@desktop-bundle` tier: the BUILT app, its real windows, engine and builder;
 * the AI is the fake local model. "New app…" opens the second window, labelled
 * `app-1`; it reuses the AI already chosen in the first.
 *
 * Each window's panel names the app that window shows, also once the other
 * window's app exists: a panel listens only to the events sent to its own
 * window or to every window, never to another window's.
 *
 * A new app from a description already has sign-in and no owner yet, so each
 * window's pane first shows the engine's first-account page for its own app.
 * The owner makes their account in the first window, whose pane then serves
 * the app's home page signed in; the second app is left without an owner.
 *
 * Not observable here: "Sovrium shows one icon". The scripted test build is
 * kept out of the Dock on purpose (it must never take the person's screen), so
 * the Dock icon cannot be read; the story's Implementation References say so.
 */

const SECOND = 'app-1'

/** The name shown on the app's menu in a window's panel. */
const appNameIn = (app: DesktopApp, window: string): Promise<string> =>
  app.waitFor<string>(
    window,
    `const el = document.querySelector('[data-testid="panel-app-name"]');` +
      ` return el && el.innerText.trim() ? el.innerText.trim() : null`
  )

/** Whether a window's app pane answers the engine's health route. */
const paneHealth = (app: DesktopApp, window: string): Promise<number> =>
  app.waitFor<number>(
    WINDOW.paneOf(window),
    `const r = await fetch('/api/health'); return r.status === 200 ? r.status : null`
  )

/**
 * The first app open, its owner's account made in its pane, then a second made
 * from its "New app…" menu, in its own window, its pane on its own
 * first-account page.
 */
async function openTwoApps(app: DesktopApp): Promise<{ first: string; second: string }> {
  await reachChat(app)
  await makeOwnerAccount(app)
  // Each name is read from its own window's panel, once that window shows its app.
  const first = await appNameIn(app, WINDOW.main)
  await app.waitFor(WINDOW.main, DOM.click(byTestId('panel-app-name')))
  await app.waitFor(WINDOW.main, DOM.click(byTestId('apps-menu-new')))
  await reachChat(app, SECOND)
  await paneOnFirstAccountPage(app, SECOND)
  return { first, second: await appNameIn(app, SECOND) }
}

/** Each window is titled with the app it shows, and the two apps differ. */
async function expectTitledWindows(
  app: DesktopApp,
  names: { first: string; second: string }
): Promise<void> {
  expect(names.second).not.toBe(names.first)
  const windows = await app.windows()
  const byLabel = new Map(windows.map((w) => [w.label, w]))
  expect(byLabel.get(WINDOW.main)?.visible).toBe(true)
  expect(byLabel.get(WINDOW.main)?.title).toBe(names.first)
  expect(byLabel.get(SECOND)?.visible).toBe(true)
  expect(byLabel.get(SECOND)?.title).toBe(names.second)
}

/** Each window's panel names the app that window shows. */
async function expectEachPanelNamesItsApp(
  app: DesktopApp,
  names: { first: string; second: string }
): Promise<void> {
  expect(await appNameIn(app, WINDOW.main)).toBe(names.first)
  expect(await appNameIn(app, SECOND)).toBe(names.second)
}

/** The first window's menu lists both apps. */
async function expectMenuListsBoth(
  app: DesktopApp,
  names: { first: string; second: string }
): Promise<void> {
  await app.waitFor(WINDOW.main, DOM.click(byTestId('panel-app-name')))
  const listed = await app.waitFor<string[]>(
    WINDOW.main,
    `const rows = [...document.querySelectorAll('[data-testid="apps-menu-app"]')];` +
      ` return rows.length >= 2 ? rows.map((r) => r.innerText) : null`
  )
  expect(listed).toHaveLength(2)
  expect(listed.some((row) => row.includes(names.first))).toBe(true)
  expect(listed.some((row) => row.includes(names.second))).toBe(true)
}

/** Closing the second window leaves the first open on its app, served on its home page. */
async function expectCloseLeavesFirst(app: DesktopApp, first: string): Promise<void> {
  await app.close(SECOND)
  const windows = await app.windows()
  expect(windows.map((w) => w.label)).not.toContain(SECOND)
  const main = windows.find((w) => w.label === WINDOW.main)
  expect(main?.visible).toBe(true)
  expect(main?.title).toBe(first)
  expect(await paneHealth(app, WINDOW.main)).toBe(200)
  expect(await app.eval<string>(WINDOW.paneOf(WINDOW.main), 'return location.pathname')).toBe('/')
  const served = await app.eval<string>(WINDOW.paneOf(WINDOW.main), 'return document.title')
  expect(served.startsWith(first)).toBe(true)
}

test.describe('US-DESKTOP-JOURNEYS-TWO-APPS: two real windows', { tag: '@desktop-bundle' }, () => {
  test(
    'APP-DESKTOP-JOURNEYS-TWO-APPS-004: should title each window with its app and keep the other open when one is closed',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopBundle }) => {
      const llm = await startFakeLlmServer({ script: [], ollama: { installed: [] } })
      try {
        // GIVEN: the real app with a first app whose owner made their account in its pane,
        //        and a second made from "New app…"
        const app = await desktopBundle.launch({ ollamaUrl: llm.ollamaUrl })
        const names = await openTwoApps(app)

        // WHEN: the person looks at the windows
        // THEN: each is titled with its app, each panel names its app, and the menu lists both
        await expectTitledWindows(app, names)
        await expectEachPanelNamesItsApp(app, names)
        await expectMenuListsBoth(app, names)

        // WHEN: the person closes the second app's window
        // THEN: the first window stays open on its app, and its app still answers
        await expectCloseLeavesFirst(app, names.first)
      } finally {
        await llm.close()
      }
    }
  )

  test(
    'APP-DESKTOP-JOURNEYS-TWO-APPS-BUNDLE-REGRESSION: two apps in two real windows, then one closed',
    { tag: ['@regression', '@domain:desktop'] },
    async ({ desktopBundle }) => {
      const llm = await startFakeLlmServer({ script: [], ollama: { installed: [] } })
      try {
        const app = await desktopBundle.launch({ ollamaUrl: llm.ollamaUrl })

        await test.step('APP-DESKTOP-JOURNEYS-TWO-APPS-004: titled windows, close one, the other stays', async () => {
          const names = await openTwoApps(app)
          await expectTitledWindows(app, names)
          await expectEachPanelNamesItsApp(app, names)
          await expectMenuListsBoth(app, names)
          await expectCloseLeavesFirst(app, names.first)
        })
      } finally {
        await llm.close()
      }
    }
  )
})
