/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { DOM, WINDOW, byTestId, expect, reachChat, test } from '@/specs/fixtures/desktop-bundle'
import { startFakeLlmServer } from '@/specs/fixtures/fake-llm-server'
import { makeOwnerAccount } from '@/specs/helpers/desktop-owner-account'
import type { DesktopApp } from '@/specs/fixtures/desktop-bundle'
import type { FakeLlmTurn } from '@/specs/fixtures/fake-llm-server'

/**
 * The real desktop app, quit and opened again on the same computer
 *
 * Source: docs/user-stories/as-business-owner/desktop/journeys/come-back.md
 * US: US-DESKTOP-JOURNEYS-COME-BACK
 *
 * `@desktop-bundle` tier: the BUILT app, its real windows, engine and builder;
 * the AI is the fake local model. The second launch reuses the first one's
 * HOME (`launch({ home })`), which is "the next morning on the same computer".
 * The scripted build holds one single-instance lock, so the first app is quit
 * before the second starts.
 */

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

/** Wait until `count` windows are shown: a reopened window appears after the first one. */
const windowsShown = async (app: DesktopApp, count: number): Promise<void> => {
  await expect
    .poll(async () => (await app.windows()).filter((w) => w.visible).length, {
      timeout: 120_000,
    })
    .toBe(count)
}

/** Yesterday's request: the suppliers, with a page that lists them. */
const SUPPLIERS_SCRIPT: ReadonlyArray<FakeLlmTurn> = [
  {
    kind: 'tool_calls',
    calls: [
      {
        name: 'sovrium_add_entities',
        arguments: {
          entities: [
            { name: 'Suppliers', fields: [{ name: 'Company', kind: 'text', required: true }] },
          ],
        },
      },
      { name: 'sovrium_add_page', arguments: { pattern: 'list', entity: 'Suppliers' } },
    ],
  },
  { kind: 'text', content: 'You can now keep track of your suppliers.' },
]

test.describe(
  'US-DESKTOP-JOURNEYS-COME-BACK: the next day, in the real app',
  { tag: '@desktop-bundle' },
  () => {
    test(
      'APP-DESKTOP-JOURNEYS-COME-BACK-004: should open the app that was open at quit, on its panel, with the app beside it',
      { tag: ['@spec', '@domain:desktop'] },
      async ({ desktopBundle }) => {
        const llm = await startFakeLlmServer({ script: [], ollama: { installed: [] } })
        try {
          // GIVEN: a first day on a clean computer, ending with one app open
          const yesterday = await desktopBundle.launch({ ollamaUrl: llm.ollamaUrl })
          await reachChat(yesterday)
          const name = await appNameIn(yesterday, WINDOW.main)

          // WHEN: the person quits Sovrium and opens it again on the same computer
          expect(await yesterday.quit()).toBe(0)
          const today = await desktopBundle.launch({
            ollamaUrl: llm.ollamaUrl,
            home: yesterday.home,
          })

          // THEN: the window opens on that app's panel, not on Welcome
          expect(await appNameIn(today, WINDOW.main)).toBe(name)
          expect(await today.eval<boolean>(WINDOW.main, DOM.has(byTestId('welcome')))).toBe(false)
          await today.waitFor(WINDOW.main, DOM.has(byTestId('chat-input')))

          // THEN: the app on the right is there again, served by its engine
          expect(await paneHealth(today, WINDOW.main)).toBe(200)
        } finally {
          await llm.close()
        }
      }
    )

    test(
      'APP-DESKTOP-JOURNEYS-COME-BACK-005: should reopen both apps, each in its window, when two were open at quit',
      { tag: ['@spec', '@domain:desktop'] },
      async ({ desktopBundle }) => {
        const llm = await startFakeLlmServer({ script: [], ollama: { installed: [] } })
        try {
          // GIVEN: two apps open side by side, each in its window
          const yesterday = await desktopBundle.launch({ ollamaUrl: llm.ollamaUrl })
          await reachChat(yesterday)
          await yesterday.waitFor(WINDOW.main, DOM.click(byTestId('panel-app-name')))
          await yesterday.waitFor(WINDOW.main, DOM.click(byTestId('apps-menu-new')))
          await reachChat(yesterday, 'app-1')
          const first = await appNameIn(yesterday, WINDOW.main)
          const second = await appNameIn(yesterday, 'app-1')
          expect(second).not.toBe(first)

          // WHEN: the person quits Sovrium and opens it again on the same computer
          expect(await yesterday.quit()).toBe(0)
          const today = await desktopBundle.launch({
            ollamaUrl: llm.ollamaUrl,
            home: yesterday.home,
          })
          await appNameIn(today, WINDOW.main)
          await windowsShown(today, 2)

          // THEN: two windows are open, one per app, each titled with its app
          const windows = await today.windows()
          const titles = windows
            .filter((w) => w.visible)
            .map((w) => w.title)
            .sort()
          expect(titles).toEqual([first, second].sort())

          // THEN: each window shows its own app on the right
          for (const window of windows.filter((w) => w.visible)) {
            expect(await appNameIn(today, window.label)).toBe(window.title)
            expect(await paneHealth(today, window.label)).toBe(200)
          }
        } finally {
          await llm.close()
        }
      }
    )

    // RED: going back to a checkpoint of an earlier session with nothing recorded since asks with
    // an empty `losses` list, which the builder channel refuses (`builder-channel.ts`,
    // `builder_channel.rs`): the shell drops the frame and nothing is drawn. DEC-1957 amendment A4
    // allows it for a `restore` card (`APP-DESKTOP-JOURNEYS-COME-BACK-012`).
    test.fixme(
      "APP-DESKTOP-JOURNEYS-COME-BACK-011: should show yesterday's change card again, open its page from Show me, and ask before going back to before it",
      { tag: ['@spec', '@domain:desktop'] },
      async ({ desktopBundle }) => {
        const llm = await startFakeLlmServer({
          script: SUPPLIERS_SCRIPT,
          ollama: { installed: [] },
        })
        try {
          // GIVEN: yesterday, the owner made their account, the suppliers were added by a
          //        request, then Sovrium was quit
          const yesterday = await desktopBundle.launch({ ollamaUrl: llm.ollamaUrl })
          await reachChat(yesterday)
          await makeOwnerAccount(yesterday)
          await yesterday.waitFor(
            WINDOW.main,
            DOM.type(byTestId('chat-input'), 'Keep a list of the suppliers I buy from')
          )
          await yesterday.waitFor(WINDOW.main, DOM.click(byTestId('chat-send')))
          const made = await yesterday.waitFor<string>(
            WINDOW.main,
            DOM.text(byTestId('change-card')),
            60_000
          )
          expect(made).toContain('Suppliers')
          expect(await yesterday.quit()).toBe(0)

          // WHEN: Sovrium opens again on the same computer
          const today = await desktopBundle.launch({
            ollamaUrl: llm.ollamaUrl,
            home: yesterday.home,
          })

          // THEN: yesterday's change card is shown again
          const replayed = await today.waitFor<string>(
            WINDOW.main,
            DOM.text(byTestId('change-card')),
            60_000
          )
          expect(replayed).toContain('Suppliers')

          // WHEN: the person chooses Show me on it
          await today.waitFor(
            WINDOW.main,
            DOM.click(`${byTestId('change-card')} ${byTestId('change-show')}`)
          )

          // THEN: the app on the right opens the suppliers page
          await today.waitFor(
            WINDOW.paneOf(WINDOW.main),
            `return location.pathname.startsWith('/suppliers') ? location.pathname : null`,
            60_000
          )

          // WHEN: the person opens History and chooses to go back to before it
          await today.waitFor(WINDOW.main, DOM.click(byTestId('tab-history')))
          await today.waitFor(
            WINDOW.main,
            DOM.click(`${byTestId('history-entry')} ${byTestId('history-go-back')}`)
          )

          // THEN: Sovrium asks first, in one sentence saying nothing will be lost, with no list
          const asked = await today.waitFor<string>(
            WINDOW.main,
            DOM.text(byTestId('confirm-card')),
            60_000
          )
          expect(asked).toContain('Nothing you added since will be lost.')
          expect(await today.eval<boolean>(WINDOW.main, DOM.has(byTestId('confirm-loss')))).toBe(
            false
          )
          // AND: nothing has gone back yet
          await today.waitFor(
            WINDOW.paneOf(WINDOW.main),
            `const r = await fetch(location.href); return r.status === 200 ? r.status : null`
          )
        } finally {
          await llm.close()
        }
      }
    )

    test(
      'APP-DESKTOP-JOURNEYS-COME-BACK-BUNDLE-REGRESSION: the person comes back to the real app',
      { tag: ['@regression', '@domain:desktop'] },
      async ({ desktopBundle }) => {
        const llm = await startFakeLlmServer({ script: [], ollama: { installed: [] } })
        try {
          await test.step('APP-DESKTOP-JOURNEYS-COME-BACK-004: the app open at quit opens again on its panel', async () => {
            const yesterday = await desktopBundle.launch({ ollamaUrl: llm.ollamaUrl })
            await reachChat(yesterday)
            const name = await appNameIn(yesterday, WINDOW.main)
            expect(await yesterday.quit()).toBe(0)
            const today = await desktopBundle.launch({
              ollamaUrl: llm.ollamaUrl,
              home: yesterday.home,
            })
            expect(await appNameIn(today, WINDOW.main)).toBe(name)
            expect(await today.eval<boolean>(WINDOW.main, DOM.has(byTestId('welcome')))).toBe(false)
            await today.waitFor(WINDOW.main, DOM.has(byTestId('chat-input')))
            expect(await paneHealth(today, WINDOW.main)).toBe(200)
            // The next step's first launch would otherwise meet this instance's single-instance lock
            expect(await today.quit()).toBe(0)
          })

          await test.step('APP-DESKTOP-JOURNEYS-COME-BACK-005: two apps open at quit reopen, each in its window', async () => {
            const yesterday = await desktopBundle.launch({ ollamaUrl: llm.ollamaUrl })
            await reachChat(yesterday)
            await yesterday.waitFor(WINDOW.main, DOM.click(byTestId('panel-app-name')))
            await yesterday.waitFor(WINDOW.main, DOM.click(byTestId('apps-menu-new')))
            await reachChat(yesterday, 'app-1')
            const first = await appNameIn(yesterday, WINDOW.main)
            const second = await appNameIn(yesterday, 'app-1')
            expect(second).not.toBe(first)
            expect(await yesterday.quit()).toBe(0)
            const today = await desktopBundle.launch({
              ollamaUrl: llm.ollamaUrl,
              home: yesterday.home,
            })
            await appNameIn(today, WINDOW.main)
            await windowsShown(today, 2)
            const visible = (await today.windows()).filter((w) => w.visible)
            expect(visible.map((w) => w.title).sort()).toEqual([first, second].sort())
            for (const window of visible) {
              expect(await appNameIn(today, window.label)).toBe(window.title)
              expect(await paneHealth(today, window.label)).toBe(200)
            }
            expect(await today.quit()).toBe(0)
          })
        } finally {
          await llm.close()
        }
      }
    )
  }
)
