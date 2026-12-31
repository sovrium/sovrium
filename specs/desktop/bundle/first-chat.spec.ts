/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { DOM, WINDOW, byTestId, expect, reachChat, test } from '@/specs/fixtures/desktop-bundle'
import { startFakeLlmServer } from '@/specs/fixtures/fake-llm-server'
import { OWNER, makeOwnerAccount, paneSignedInAs } from '@/specs/helpers/desktop-owner-account'
import type { DesktopApp } from '@/specs/fixtures/desktop-bundle'
import type { FakeLlmServer, FakeLlmTurn } from '@/specs/fixtures/fake-llm-server'

/**
 * The real desktop app, from Welcome to the first change the person asked for
 *
 * Source: docs/user-stories/as-business-owner/desktop/journeys/first-app.md,
 *         docs/user-stories/as-business-owner/desktop/journeys/first-app.md (Stop, `-006`)
 * US: US-DESKTOP-JOURNEYS-FIRST-APP
 *
 * `@desktop-bundle` tier: the BUILT app, its real windows, engine and builder;
 * the AI is the fake local model, scripted to carry out the person's sentence
 * with the builder's real operations.
 *
 * A new app from a description already has sign-in and no owner yet, so the
 * pane first shows the engine's first-account page: the owner makes their
 * account there, and the pane then shows the app's home page signed in as
 * them. That signed-in page is the one that must take the change.
 *
 * "Without a reload" is read from the person's side: the person never reloads
 * anything and no window opens. The app on the right stays the same view of
 * the same window, at the same address, and takes the change by itself (the
 * engine refreshes it once the change is applied).
 */

const SENTENCE = 'People sign in, then see the suppliers list'
const PLAN = 'I will add the suppliers you buy from, with a page that lists them.'
const DONE = 'You can now keep track of your suppliers.'

/** The AI's two turns: the plan with the builder's operations, then its closing line. */
const SUPPLIERS_SCRIPT: ReadonlyArray<FakeLlmTurn> = [
  {
    kind: 'tool_calls',
    content: PLAN,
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
  { kind: 'text', content: DONE },
]

/** Mark the pane's current page, so a page the engine replaces can be told apart. */
const MARK_PANE = `window.__sovriumSpecMark = 'before'; return location.href`

/** Whether the pane still shows the page it was marked on. */
const PANE_STILL_MARKED = `return window.__sovriumSpecMark === 'before'`

/**
 * From Welcome to the chat, the owner's account made in the pane, then the
 * pane's signed-in home page marked. Answers its address.
 */
async function reachSignedInAppAndMark(app: DesktopApp): Promise<string> {
  await reachChat(app)
  await makeOwnerAccount(app)
  const pane = WINDOW.paneOf(WINDOW.main)
  const address = await app.eval<string>(pane, MARK_PANE)
  // POSITIVE CONTROL: after a round trip to the engine, still signed in, the mark holds,
  // so no late opening of the account step can be taken for the change
  expect(await paneSignedInAs(app)).toBe(OWNER.email)
  expect(await app.eval<boolean>(pane, PANE_STILL_MARKED)).toBe(true)
  return address
}

/** The person writes the sentence and sends it. */
async function sendSentence(app: DesktopApp): Promise<void> {
  await app.waitFor(WINDOW.main, DOM.type(byTestId('chat-input'), SENTENCE))
  await app.waitFor(WINDOW.main, DOM.click(byTestId('chat-send')))
}

/** The sentence reached the AI as the person wrote it, as their own message. */
function expectSentenceReachedTheAi(llm: FakeLlmServer): void {
  const said = llm
    .requests()
    .flatMap((request) => request.messages)
    .filter((message) => message['role'] === 'user')
    .map((message) => String(message['content']))
  expect(said.some((content) => content.includes(SENTENCE))).toBe(true)
}

/**
 * The chat shows the change the AI made, and no plan card: the steps say what is being done
 * (DEC-1957 point 3). The model's own words beside its calls never reach the chat.
 */
async function expectChangeAndNoPlan(app: DesktopApp): Promise<void> {
  const change = await app.waitFor<string>(WINDOW.main, DOM.text(byTestId('change-card')), 60_000)
  expect(change).toContain('Suppliers')
  expect(await app.eval<boolean>(WINDOW.main, DOM.has(byTestId('chat-plan')))).toBe(false)
  const chat = await app.eval<string>(WINDOW.main, DOM.text(byTestId('panel')))
  expect(chat).not.toContain(PLAN)
}

/** The AI adds the suppliers, then takes minutes to answer again, as a large local model can. */
const SLOW_AFTER_A_CHANGE: ReadonlyArray<FakeLlmTurn> = [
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
    ],
  },
  {
    kind: 'text',
    content: 'Your suppliers are ready, and I will also add a page for their orders.',
    pacing: { chunkDelayMs: 120_000 },
  },
]

/**
 * The page the request's LAST change adds. In an app people sign in to, `add_entities` already
 * gives Suppliers its list page at `/suppliers`; the `add_page` after it adds a second list page
 * at the next free address.
 */
const LAST_CHANGE_PAGE = '/suppliers-2'

/**
 * The pane, read in ONE check: its page replaced and loaded (the mark is gone), at `address`,
 * the page the request's LAST change added answering on its origin, and signed in as the owner. Each operation of a request is its own write and the running app takes each one
 * (DEC-1957 amendment A2), so a replacement still under way throws inside this body, which
 * `waitFor` counts as "not yet": nothing here reads the pane between two of its loads.
 */
const PANE_HAS_THE_LAST_CHANGE = (address: string): string =>
  `if (document.readyState !== 'complete' || window.__sovriumSpecMark !== undefined) return null;` +
  ` if (location.href !== ${JSON.stringify(address)}) return null;` +
  ` const page = await fetch(${JSON.stringify(LAST_CHANGE_PAGE)}, { credentials: 'same-origin' });` +
  ` if (page.status !== 200) return null;` +
  ` const r = await fetch('/api/auth/get-session', { credentials: 'same-origin' });` +
  ` const body = r.ok ? await r.json() : null;` +
  ` return body && body.user ? body.user.email : null`

/**
 * The app on the right took the change by itself, in the same window. Read once the request is
 * over (its closing words in the chat, the message box free again), so the last change is
 * written: the engine replaced the page, at the same address, the last change's page answers, still
 * signed in as the owner, and the pane is still the one view of the one window.
 */
async function expectPaneTookTheChange(app: DesktopApp, address: string): Promise<void> {
  await app.waitFor(WINDOW.main, DOM.has(`${byTestId('chat-input')}:not([disabled])`), 60_000)
  const chat = await app.waitFor<string>(
    WINDOW.main,
    `const el = document.querySelector('[data-testid="panel"]');` +
      ` return el && el.innerText.includes(${JSON.stringify(DONE)}) ? el.innerText : null`,
    60_000
  )
  expect(chat).toContain(DONE)
  const pane = WINDOW.paneOf(WINDOW.main)
  expect(await app.waitFor<string>(pane, PANE_HAS_THE_LAST_CHANGE(address), 60_000)).toBe(
    OWNER.email
  )
  const windows = await app.windows()
  expect(windows.filter((w) => w.visible).map((w) => w.label)).toEqual([WINDOW.main])
  const views = windows.find((w) => w.label === WINDOW.main)?.webviews.map((v) => v.label)
  expect(views).toContain(pane)
}

test.describe(
  'US-DESKTOP-JOURNEYS-FIRST-APP: the first change, in the real app',
  { tag: '@desktop-bundle' },
  () => {
    test(
      'APP-DESKTOP-JOURNEYS-FIRST-APP-005: should show the change in the app on the right, without a reload, inside the same window',
      { tag: ['@spec', '@domain:desktop'] },
      async ({ desktopBundle }) => {
        const llm = await startFakeLlmServer({
          script: SUPPLIERS_SCRIPT,
          ollama: { installed: [] },
        })
        try {
          // GIVEN: the real app on a clean computer, taken from Welcome to the chat with a test AI,
          //        and the owner's account made in the pane, which shows the app signed in
          const app = await desktopBundle.launch({ ollamaUrl: llm.ollamaUrl })
          const address = await reachSignedInAppAndMark(app)

          // WHEN: the person writes their first sentence and the AI carries it out
          await sendSentence(app)

          // THEN: the chat shows the plan and the change, and the sentence reached the AI as written
          await expectChangeAndNoPlan(app)
          expectSentenceReachedTheAi(llm)

          // THEN: once the request is over, the app on the right took its last change by itself,
          //       in the same window
          await expectPaneTookTheChange(app, address)
        } finally {
          await llm.close()
        }
      }
    )

    test(
      'APP-DESKTOP-JOURNEYS-FIRST-APP-006: should stop at once while the AI is slow to answer, list the change kept and give the message box back',
      { tag: ['@spec', '@domain:desktop'] },
      async ({ desktopBundle }) => {
        const llm = await startFakeLlmServer({
          script: SLOW_AFTER_A_CHANGE,
          ollama: { installed: [] },
        })
        try {
          // GIVEN: the real app taken to the chat, a request that added the suppliers, and an AI
          //        still answering after it
          const app = await desktopBundle.launch({ ollamaUrl: llm.ollamaUrl })
          await reachChat(app)
          await sendSentence(app)
          const change = await app.waitFor<string>(
            WINDOW.main,
            DOM.text(byTestId('change-card')),
            60_000
          )
          expect(change).toContain('Suppliers')
          await expect.poll(() => llm.requests().length, { timeout: 30_000 }).toBe(2)

          // WHEN: the person chooses Stop
          await app.waitFor(WINDOW.main, DOM.click(byTestId('chat-stop')))

          // THEN: the chat says at once that it stopped, listing the suppliers it kept
          const stopped = await app.waitFor<string>(
            WINDOW.main,
            DOM.text(byTestId('stopped-card')),
            10_000
          )
          expect(stopped).toContain('Suppliers')
          // AND: the message box is usable again, Stop gone, and no step left spinning
          await app.waitFor(
            WINDOW.main,
            DOM.has(`${byTestId('chat-input')}:not([disabled])`),
            10_000
          )
          expect(await app.eval<boolean>(WINDOW.main, DOM.has(byTestId('chat-stop')))).toBe(false)
          expect(
            await app.eval<boolean>(
              WINDOW.main,
              DOM.has('[data-testid="progress-step"][data-state="doing"]')
            )
          ).toBe(false)
          // AND: the AI's answer in progress was cancelled, and none of it reached the chat
          await expect.poll(() => llm.requests()[1]?.clientAborted, { timeout: 10_000 }).toBe(true)
          const chat = await app.eval<string>(WINDOW.main, DOM.text(byTestId('panel')))
          expect(chat).not.toContain('a page for their orders')
        } finally {
          await llm.close()
        }
      }
    )

    test(
      'APP-DESKTOP-JOURNEYS-FIRST-APP-BUNDLE-REGRESSION: the first sentence changes the app in the real window',
      { tag: ['@regression', '@domain:desktop'] },
      async ({ desktopBundle }) => {
        const llm = await startFakeLlmServer({
          script: SUPPLIERS_SCRIPT,
          ollama: { installed: [] },
        })
        try {
          await test.step('APP-DESKTOP-JOURNEYS-FIRST-APP-005: Welcome to the first change, shown in the same window', async () => {
            const app = await desktopBundle.launch({ ollamaUrl: llm.ollamaUrl })
            const address = await reachSignedInAppAndMark(app)
            await sendSentence(app)
            await expectChangeAndNoPlan(app)
            expectSentenceReachedTheAi(llm)
            await expectPaneTookTheChange(app, address)
            await app.quit()
          })
        } finally {
          await llm.close()
        }

        const slow = await startFakeLlmServer({
          script: SLOW_AFTER_A_CHANGE,
          ollama: { installed: [] },
        })
        try {
          await test.step('APP-DESKTOP-JOURNEYS-FIRST-APP-006: Stop takes effect at once while the AI is slow', async () => {
            const app = await desktopBundle.launch({ ollamaUrl: slow.ollamaUrl })
            await reachChat(app)
            await sendSentence(app)
            const change = await app.waitFor<string>(
              WINDOW.main,
              DOM.text(byTestId('change-card')),
              60_000
            )
            expect(change).toContain('Suppliers')
            await expect.poll(() => slow.requests().length, { timeout: 30_000 }).toBe(2)
            await app.waitFor(WINDOW.main, DOM.click(byTestId('chat-stop')))
            const stopped = await app.waitFor<string>(
              WINDOW.main,
              DOM.text(byTestId('stopped-card')),
              10_000
            )
            expect(stopped).toContain('Suppliers')
            await app.waitFor(
              WINDOW.main,
              DOM.has(`${byTestId('chat-input')}:not([disabled])`),
              10_000
            )
            expect(await app.eval<boolean>(WINDOW.main, DOM.has(byTestId('chat-stop')))).toBe(false)
            await expect
              .poll(() => slow.requests()[1]?.clientAborted, { timeout: 10_000 })
              .toBe(true)
            const chat = await app.eval<string>(WINDOW.main, DOM.text(byTestId('panel')))
            expect(chat).not.toContain('a page for their orders')
          })
        } finally {
          await slow.close()
        }
      }
    )
  }
)
