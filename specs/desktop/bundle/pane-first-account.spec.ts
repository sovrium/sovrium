/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { DOM, WINDOW, byTestId, expect, reachChat, test } from '@/specs/fixtures/desktop-bundle'
import { startFakeLlmServer } from '@/specs/fixtures/fake-llm-server'
import {
  FILL_AND_SEND,
  FIRST_ACCOUNT_PATH,
  OWNER,
  paneOnFirstAccountPage,
  paneSignedInAs,
} from '@/specs/helpers/desktop-owner-account'
import type { DesktopApp } from '@/specs/fixtures/desktop-bundle'
import type { FakeLlmTurn } from '@/specs/fixtures/fake-llm-server'

/**
 * The owner's first account, made in the real app's window
 *
 * Source: docs/user-stories/as-business-owner/desktop/app-pane-sign-in.md
 * US: US-DESKTOP-APP-PANE-SIGN-IN
 *
 * `@desktop-bundle` tier: the BUILT app, its real windows, engine and builder;
 * the AI is the fake local model, scripted to add a page for signed-in people
 * with the builder's real operations. A new app from a description already has
 * sign-in (the engine's scaffold declares it) and no owner account: the shell
 * asks the engine for a one-time first-account address on its private line
 * and opens it in the app pane,
 * where the owner makes their account; the pane then opens signed in, on the
 * page the owner asked to see from the panel while that page was up, or on the
 * app's home page when they asked for none.
 *
 * What this tier cannot see: whether the system browser was asked to open
 * anything (`-012` is read from the windows and views the app holds); the
 * address checks of `-010`, `-011` and `-014` are the shell's cargo tests.
 */

const SENTENCE = 'People sign in, then see the list of quotes'
const PLAN = 'I will add your quotes, with a page that lists them for people who sign in.'
const DONE = 'People now sign in to see your quotes.'

/** The AI's two turns: a kind of thing and a page for signed-in people. */
const SIGN_IN_SCRIPT: ReadonlyArray<FakeLlmTurn> = [
  {
    kind: 'tool_calls',
    content: PLAN,
    calls: [
      {
        name: 'sovrium_add_entities',
        arguments: {
          entities: [
            {
              name: 'Quotes',
              fields: [
                { name: 'Client', kind: 'text', required: true },
                { name: 'Amount', kind: 'number' },
              ],
            },
          ],
        },
      },
      {
        name: 'sovrium_add_page',
        arguments: { pattern: 'list', entity: 'Quotes', who: 'signed-in' },
      },
    ],
  },
  { kind: 'text', content: DONE },
]

/**
 * The page the panel's change card offers to show, read from its own sentence
 * ("Added the Quotes page, at /quotes."), with its Show me button; `null` until
 * the card is drawn. The last card with a Show me is the page's.
 */
const SHOWN_CARD = `
  const cards = [...document.querySelectorAll('[data-testid="change-card"]')]
    .filter((card) => card.querySelector('[data-testid="change-show"]'))
  const card = cards[cards.length - 1]
  if (!card) return null
  const path = card.innerText.match(/(?:^|\\s)(\\/[^\\s]*?)\\.?(?=\\s|$)/m)
  return path ? path[1] : null`

/** The person clicks that card's Show me. */
const CLICK_SHOW_ME = `
  const cards = [...document.querySelectorAll('[data-testid="change-card"]')]
    .filter((card) => card.querySelector('[data-testid="change-show"]'))
  const card = cards[cards.length - 1]
  if (!card) return false
  card.querySelector('[data-testid="change-show"]').click()
  return true`

const PANE = WINDOW.paneOf(WINDOW.main)

/**
 * A new app made from a description (it already has sign-in, and no owner yet),
 * and the AI adding a page for signed-in people to it.
 */
async function newAppWithSignIn(app: DesktopApp): Promise<void> {
  await reachChat(app)
  await app.waitFor(WINDOW.main, DOM.type(byTestId('chat-input'), SENTENCE))
  await app.waitFor(WINDOW.main, DOM.click(byTestId('chat-send')))
  await app.waitFor(WINDOW.main, DOM.has(byTestId('change-card')), 120_000)
}

/** The pane's address, whole. */
const paneAddress = (app: DesktopApp): Promise<string> =>
  app.eval<string>(PANE, 'return location.href')

/** Every file under `dir` whose text holds `needle` (logs, settings, saved window state). */
function filesHolding(dir: string, needle: string): readonly string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    const stats = statSync(path, { throwIfNoEntry: false })
    if (stats === undefined) return []
    if (stats.isDirectory()) return filesHolding(path, needle)
    if (!stats.isFile() || stats.size > 8 * 1024 * 1024) return []
    return readFileSync(path, 'latin1').includes(needle) ? [path] : []
  })
}

/**
 * Whether the pane holds a session cookie for `origin`, asked in both forms an
 * address takes (bare origin, and with its trailing slash, the form the native
 * side uses).
 */
async function paneHasSessionCookie(app: DesktopApp, origin: string): Promise<boolean> {
  const cookies = [...(await app.cookies(PANE, origin)), ...(await app.cookies(PANE, `${origin}/`))]
  return cookies.some((cookie) => cookie.name.endsWith('session_token'))
}

/** The pane shows the app's own page for the owner's first account, and nobody is signed in. */
async function expectFirstAccountAsked(app: DesktopApp): Promise<void> {
  await paneOnFirstAccountPage(app)
  expect(await paneSignedInAs(app)).toBeNull()
  expect(await paneHasSessionCookie(app, new URL(await paneAddress(app)).origin)).toBe(false)
}

/**
 * While the first-account page is up, the person clicks Show me on the panel's
 * change card for the page; the pane stays on the first-account page. Answers
 * the page asked for.
 */
async function askToSeeThePage(app: DesktopApp): Promise<string> {
  const asked = await app.waitFor<string>(WINDOW.main, SHOWN_CARD, 60_000)
  expect(asked).not.toBe('/')
  await app.waitFor(WINDOW.main, CLICK_SHOW_ME)
  await paneOnFirstAccountPage(app)
  return asked
}

/** The page opened in the app pane only: one visible window, its panel left where it was. */
async function expectOpenedInThePaneOnly(app: DesktopApp): Promise<void> {
  const pane = new URL(await paneAddress(app))
  expect(pane.pathname).toBe(FIRST_ACCOUNT_PATH)
  const panel = new URL(await app.eval<string>(WINDOW.main, 'return location.href'))
  expect(panel.origin).not.toBe(pane.origin)
  expect(panel.pathname).not.toContain('first-account')
  expect(await app.eval<boolean>(WINDOW.main, DOM.has(byTestId('chat-input')))).toBe(true)
  const windows = await app.windows()
  expect(windows.filter((w) => w.visible).map((w) => w.label)).toEqual([WINDOW.main])
  const views = windows.flatMap((w) => w.webviews)
  expect(views.filter((view) => view.url.includes('first-account')).map((v) => v.label)).toEqual([
    PANE,
  ])
}

/** The address in the pane carries no token, now or through the page's history. */
async function expectNoTokenInTheAddress(app: DesktopApp): Promise<void> {
  const address = await paneAddress(app)
  expect(new URL(address).hash).toBe('')
  expect(address).not.toContain('token')
  expect(await app.eval<string>(PANE, 'return document.referrer')).not.toContain('token')
}

/** No log line and no file the app keeps holds a first-account address. */
function expectNoAddressKept(app: DesktopApp): void {
  expect(app.output()).not.toContain('#token=')
  expect(filesHolding(app.home, '#token=')).toEqual([])
}

/**
 * The owner's account is made: the pane opens `path` signed in as them, never on
 * the app's sign-in page, with a session cookie. On the Quotes page, the page
 * shows the quotes.
 */
async function expectSignedInAsTheOwner(app: DesktopApp, path: string): Promise<void> {
  await app.waitFor(
    PANE,
    `return location.protocol === 'http:' && document.readyState === 'complete'` +
      ` && location.pathname !== ${JSON.stringify(FIRST_ACCOUNT_PATH)}`,
    120_000
  )
  const shown = new URL(await paneAddress(app))
  expect(shown.pathname).not.toBe('/login')
  expect(shown.pathname).toBe(path)
  expect(await paneSignedInAs(app)).toBe(OWNER.email)
  expect(await paneHasSessionCookie(app, shown.origin)).toBe(true)
  if (path === '/') return
  const body = await app.waitFor<string>(
    PANE,
    `const text = document.body ? document.body.innerText : ''; return text.includes('Quotes') ? text : null`,
    60_000
  )
  expect(body).toContain('Quotes')
}

test.describe(
  "US-DESKTOP-APP-PANE-SIGN-IN: the owner's first account, in the real app",
  { tag: '@desktop-bundle' },
  () => {
    test(
      "APP-DESKTOP-APP-PANE-SIGN-IN-003: should open the app's own first-account page for its owner, with no account made for them",
      { tag: ['@spec', '@domain:desktop'] },
      async ({ desktopBundle }) => {
        const llm = await startFakeLlmServer({ script: SIGN_IN_SCRIPT, ollama: { installed: [] } })
        try {
          // GIVEN: a new app, made from a description: it has sign-in, and no owner account yet
          const app = await desktopBundle.launch({ ollamaUrl: llm.ollamaUrl })

          // WHEN: its window opens the app, and the AI adds a page for signed-in people
          await newAppWithSignIn(app)

          // THEN: the window shows the app's own page for the owner's first account,
          //       and no account was made for them: nobody is signed in
          await expectFirstAccountAsked(app)
        } finally {
          await llm.close()
        }
      }
    )

    test(
      "APP-DESKTOP-APP-PANE-SIGN-IN-012: should open the first-account address in the app's pane only, never in the chat panel",
      { tag: ['@spec', '@domain:desktop'] },
      async ({ desktopBundle }) => {
        const llm = await startFakeLlmServer({ script: SIGN_IN_SCRIPT, ollama: { installed: [] } })
        try {
          // GIVEN: a new app with sign-in and no owner account yet
          const app = await desktopBundle.launch({ ollamaUrl: llm.ollamaUrl })
          await newAppWithSignIn(app)

          // WHEN: the shell opens the first-account address it was handed
          await paneOnFirstAccountPage(app)

          // THEN: it opened in the app pane only: the panel still shows the chat, on its own
          //       address, and no other window or view holds the page
          await expectOpenedInThePaneOnly(app)
        } finally {
          await llm.close()
        }
      }
    )

    test(
      'APP-DESKTOP-APP-PANE-SIGN-IN-013: should leave a first-account address opened in no log, no history and no restored window when Sovrium is opened again',
      { tag: ['@spec', '@domain:desktop'] },
      async ({ desktopBundle }) => {
        const llm = await startFakeLlmServer({ script: SIGN_IN_SCRIPT, ollama: { installed: [] } })
        try {
          // GIVEN: the first-account page open in the pane of a new app
          const yesterday = await desktopBundle.launch({ ollamaUrl: llm.ollamaUrl })
          await newAppWithSignIn(yesterday)
          await paneOnFirstAccountPage(yesterday)

          // THEN: once loaded, the pane's address carries no token
          await expectNoTokenInTheAddress(yesterday)

          // WHEN: Sovrium is quit before the account is made, and opened again
          expect(await yesterday.quit()).toBe(0)
          expectNoAddressKept(yesterday)
          const today = await desktopBundle.launch({
            ollamaUrl: llm.ollamaUrl,
            home: yesterday.home,
          })

          // THEN: POSITIVE CONTROL: the app still has no owner, so its page is asked again
          await paneOnFirstAccountPage(today)
          // AND: the window restored no address with a token, and none was logged or kept
          await expectNoTokenInTheAddress(today)
          expect(await today.quit()).toBe(0)
          expectNoAddressKept(today)
        } finally {
          await llm.close()
        }
      }
    )

    test(
      'APP-DESKTOP-APP-PANE-SIGN-IN-015: should open the page the owner asked to see while the first-account page was up, signed in as them, once their account is made',
      { tag: ['@spec', '@domain:desktop'] },
      async ({ desktopBundle }) => {
        const llm = await startFakeLlmServer({ script: SIGN_IN_SCRIPT, ollama: { installed: [] } })
        try {
          // GIVEN: a new app (from a description) with sign-in and no owner yet, a page for
          //        signed-in people the AI added, and the pane on the app's first-account page
          const app = await desktopBundle.launch({ ollamaUrl: llm.ollamaUrl })
          await newAppWithSignIn(app)
          await expectFirstAccountAsked(app)

          // WHEN: the owner clicks Show me on the panel's card for the Quotes page, which
          //       leaves the first-account page up, then makes their account on it
          const asked = await askToSeeThePage(app)
          await app.waitFor(PANE, FILL_AND_SEND)

          // THEN: the pane opens the Quotes page signed in as them, never on the app's
          //       sign-in page, with a session cookie in the pane
          await expectSignedInAsTheOwner(app, asked)
        } finally {
          await llm.close()
        }
      }
    )

    test(
      "APP-DESKTOP-APP-PANE-SIGN-IN-017: should open the app's home page signed in as the owner, once their account is made, when they asked to see no page",
      { tag: ['@spec', '@domain:desktop'] },
      async ({ desktopBundle }) => {
        const llm = await startFakeLlmServer({ script: SIGN_IN_SCRIPT, ollama: { installed: [] } })
        try {
          // GIVEN: a new app with sign-in and no owner yet, the pane on the app's
          //        first-account page, and no Show me clicked in the panel
          const app = await desktopBundle.launch({ ollamaUrl: llm.ollamaUrl })
          await newAppWithSignIn(app)
          await expectFirstAccountAsked(app)

          // WHEN: the owner makes their account on that page
          await app.waitFor(PANE, FILL_AND_SEND)

          // THEN: the pane opens the app's home page signed in as them, never on its
          //       sign-in page, with a session cookie in the pane
          await expectSignedInAsTheOwner(app, '/')
        } finally {
          await llm.close()
        }
      }
    )

    // Kept fixme by ruling (DEC-1957 point 8): holding the engine's first-account page unanswered
    // needs a test-only engine mechanism, which the engine does not carry. The time limit is proved
    // by the shell's unit tests (`app_pane.rs`), the refused line and Try again by
    // APP-DESKTOP-APP-PANE-SIGN-IN-019. This test runs once a seam outside the engine exists.
    test.fixme(
      'APP-DESKTOP-APP-PANE-SIGN-IN-018: should stop waiting on a first-account page that never answers, and show the refused line',
      { tag: ['@spec', '@domain:desktop'] },
      async ({ desktopBundle }) => {
        const llm = await startFakeLlmServer({ script: SIGN_IN_SCRIPT, ollama: { installed: [] } })
        try {
          // GIVEN: a new app whose engine never answers the first-account page
          const launch = { ollamaUrl: llm.ollamaUrl, firstAccountStalls: true }
          const app = await desktopBundle.launch(launch)

          // WHEN: its window opens the app and the AI adds a page for signed-in people
          await newAppWithSignIn(app)

          // THEN: within the time limit, the chat shows the refused line, and the window is usable
          await app.waitFor(WINDOW.main, DOM.has(byTestId('pane-sign-in-refused')), 120_000)
          await app.waitFor(WINDOW.main, DOM.has(`${byTestId('chat-input')}:not([disabled])`))
          // AND: nobody is signed in
          expect(await paneSignedInAs(app)).toBeNull()
        } finally {
          await llm.close()
        }
      }
    )

    test(
      'APP-DESKTOP-APP-PANE-SIGN-IN-BUNDLE-REGRESSION: a new app with sign-in, its owner account made in the window',
      { tag: ['@regression', '@domain:desktop'] },
      async ({ desktopBundle }) => {
        const llm = await startFakeLlmServer({ script: SIGN_IN_SCRIPT, ollama: { installed: [] } })
        const freshLlm = await startFakeLlmServer({
          script: SIGN_IN_SCRIPT,
          ollama: { installed: [] },
        })
        try {
          const yesterday = await desktopBundle.launch({ ollamaUrl: llm.ollamaUrl })

          await test.step('APP-DESKTOP-APP-PANE-SIGN-IN-003: the first-account page, nobody signed in', async () => {
            await newAppWithSignIn(yesterday)
            await expectFirstAccountAsked(yesterday)
          })

          await test.step('APP-DESKTOP-APP-PANE-SIGN-IN-012: opened in the app pane only', async () => {
            await expectOpenedInThePaneOnly(yesterday)
          })

          // Re-launch: Sovrium opened again on the same computer is what -013 tests
          const today =
            await test.step('APP-DESKTOP-APP-PANE-SIGN-IN-013: no token kept, none restored', async () => {
              await expectNoTokenInTheAddress(yesterday)
              expect(await yesterday.quit()).toBe(0)
              expectNoAddressKept(yesterday)
              const relaunched = await desktopBundle.launch({
                ollamaUrl: llm.ollamaUrl,
                home: yesterday.home,
              })
              await paneOnFirstAccountPage(relaunched)
              await expectNoTokenInTheAddress(relaunched)
              return relaunched
            })

          // The chat of yesterday is not drawn again today, so no page was asked for
          await test.step('APP-DESKTOP-APP-PANE-SIGN-IN-017: no page asked, the app opens on its home page signed in', async () => {
            await today.waitFor(PANE, FILL_AND_SEND)
            await expectSignedInAsTheOwner(today, '/')
            expect(await today.quit()).toBe(0)
            expectNoAddressKept(today)
          })

          // Re-boot on a clean computer: -015 needs the first-account page up while the
          // panel still shows the change card, which a relaunch does not keep
          await test.step('APP-DESKTOP-APP-PANE-SIGN-IN-015: Show me asked, the account made, the Quotes page opens signed in', async () => {
            const fresh = await desktopBundle.launch({ ollamaUrl: freshLlm.ollamaUrl })
            await newAppWithSignIn(fresh)
            await expectFirstAccountAsked(fresh)
            const asked = await askToSeeThePage(fresh)
            await fresh.waitFor(PANE, FILL_AND_SEND)
            await expectSignedInAsTheOwner(fresh, asked)
            expect(await fresh.quit()).toBe(0)
            expectNoAddressKept(fresh)
          })
        } finally {
          await llm.close()
          await freshLlm.close()
        }
      }
    )
  }
)
