/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect } from '@/specs/fixtures'
import { test, type DesktopShell } from '@/specs/fixtures/desktop-shell'
import {
  ATELIER_READY,
  CHANGE,
  PANEL_TEST_IDS as ID,
  PLAN,
  PLAN_HASH,
  QUESTION,
  RUNNING_WINDOW,
  TURN,
  emitBuilderFrame,
  expectShownWithin,
  wheelToEnd,
  wheelToStart,
} from '@/specs/helpers/builder-panel'
import { refuseFromNowOn } from '@/specs/helpers/desktop-journeys'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for a chat turn in the desktop window's panel
 *
 * Source: docs/user-stories/as-business-owner/desktop/edit-live.md
 * US: US-DESKTOP-EDIT-LIVE
 * Contract: src/domain/models/api/config/builder-channel.ts (the frames the panel draws)
 *
 * The window's front end runs in the desktop shell harness with its IPC mocked.
 * Each spec plays the builder by emitting its frames (`builder:event`) and reads
 * what the panel shows and which `builder_*` command it sends. The builder
 * itself, and what it does with the model and the file, is proved by
 * `specs/cli/commands/assist.spec.ts`.
 */

/** Open the window with the studio ready, and the Chat tab showing. */
async function openStudioWindow(
  page: Page,
  open: (target: 'shell', ipc: typeof RUNNING_WINDOW) => Promise<void>
) {
  await open('shell', RUNNING_WINDOW)
  await emitBuilderFrame(page, ATELIER_READY)
  await expect(page.getByTestId(ID.panel)).toBeVisible()
}

/** A second request of the same window. */
const SECOND_TURN = '7a2d3c5b-6e7f-4a81-9b0c-1d2e3f4a5b6c'

/** How many requests or replies the panel sent to the builder. */
const countSends = (calls: ReadonlyArray<{ readonly cmd: string }>): number =>
  calls.filter((call) => call.cmd === 'builder_send').length

const CLIENTS = [
  'Lefort Architectes',
  'Brasserie du Port',
  'Okonjo Textiles',
  'Éditions Marin',
  'Vasseur & Fils',
] as const

/** Thirty replies of one request, a long conversation: one paid invoice each. */
const PAID_INVOICES = Array.from({ length: 30 }, (_, index) => ({
  v: 1,
  type: 'content',
  turnId: TURN,
  text: `Invoice F-2026-${String(101 + index)} for ${CLIENTS[index % CLIENTS.length] ?? ''} is now marked as paid.`,
}))

/** Play the builder's thirty replies to one request, then its end. */
async function emitLongConversation(page: Page): Promise<void> {
  await page.getByTestId(ID.input).fill('Mark every invoice of November as paid')
  await page.getByTestId(ID.send).click()
  for (const reply of PAID_INVOICES) {
    await emitBuilderFrame(page, reply)
  }
  await emitBuilderFrame(page, { v: 1, type: 'done', turnId: TURN })
}

/** What the person asks for in the specs of a request that ends early. */
const TWO_CHANGES = 'Add a due date to invoices and a calendar of them'

/** What the builder says when the AI fails after a change was made. */
const FAILED_AFTER_A_CHANGE =
  'This was done and stays in your app: Invoices now have a due date. Then the AI stopped, so something may be missing. Ask only for what is missing. If it still does not answer, choose another AI in Settings.'

/** Send a request, and play the first change the builder makes for it. */
async function sendAndChange(page: Page, turnId: string, text: string): Promise<void> {
  await page.getByTestId(ID.input).fill(text)
  await page.getByTestId(ID.send).click()
  await expect(page.getByTestId(ID.input)).toHaveValue('')
  await emitBuilderFrame(page, {
    v: 1,
    type: 'change',
    turnId,
    changeId: CHANGE,
    text: 'Invoices now have a due date.',
    show: { path: '/invoices' },
    touchedData: false,
  })
  await expect(page.getByTestId(ID.change).last()).toContainText('Invoices now have a due date.')
}

/** The request is over and the box is the person's again. */
async function expectBoxFree(page: Page): Promise<void> {
  await expect(page.getByTestId(ID.stop)).toHaveCount(0)
  await expect(page.getByTestId(ID.input)).toBeEditable()
}

/** APP-DESKTOP-EDIT-LIVE-029: a request that changed the app and ends on an error is not put back in the box. */
async function expectBoxEmptyAfterAChange(page: Page, shell: DesktopShell): Promise<void> {
  // GIVEN: a request that made its first change
  await openStudioWindow(page, shell.open)
  await sendAndChange(page, TURN, TWO_CHANGES)

  // WHEN: the AI fails, and the builder says to ask only for what is missing
  await emitBuilderFrame(page, {
    v: 1,
    type: 'error',
    turnId: TURN,
    code: 'provider-unreachable',
    text: FAILED_AFTER_A_CHANGE,
  })

  // THEN: the chat says so, and the box is free and empty: one press of Send repeats nothing
  await expect(page.getByTestId(ID.error)).toContainText('Ask only for what is missing')
  await expectBoxFree(page)
  await expect(page.getByTestId(ID.input)).toHaveValue('')
  // AND: the person can still read what they asked for
  await expect(page.getByTestId(ID.panel)).toContainText(TWO_CHANGES)

  // WHEN: another request makes a change, then the builder itself ends, which the native
  //       side says with an error of no request
  await sendAndChange(page, SECOND_TURN, 'Add the name of our accountant to invoices')
  await emitBuilderFrame(page, {
    v: 1,
    type: 'error',
    code: 'internal',
    text: 'Sovrium stopped working on your request. What was done stays in your app, but something may be missing: ask only for what is missing.',
  })

  // THEN: the box is free and empty again
  await expect(page.getByTestId(ID.error)).toHaveCount(2)
  await expectBoxFree(page)
  await expect(page.getByTestId(ID.input)).toHaveValue('')
}

/** APP-DESKTOP-EDIT-LIVE-032: an answer, tapped or typed, carries the id of the request that asked. */
async function expectAnswerInItsRequest(page: Page, shell: DesktopShell): Promise<void> {
  const lastSend = async () =>
    (await shell.ipcCalls()).filter((call) => call.cmd === 'builder_send').at(-1)?.payload

  // GIVEN: a request that made a change, then asked a question with likely answers
  await openStudioWindow(page, shell.open)
  await sendAndChange(page, TURN, TWO_CHANGES)
  await emitBuilderFrame(page, {
    v: 1,
    type: 'question',
    turnId: TURN,
    questionId: QUESTION,
    text: 'When is an invoice due?',
    choices: ['On receipt', 'Next 30 days', 'End of month'],
  })

  // WHEN: the person taps an answer
  await page.getByTestId(ID.choice).filter({ hasText: 'Next 30 days' }).click()

  // THEN: it goes to that question, in the same request
  await expect.poll(lastSend).toMatchObject({ text: 'Next 30 days', inReplyTo: QUESTION })
  expect(await lastSend()).toMatchObject({ id: TURN })

  // WHEN: the request asks again, with no likely answer, and the person types one
  await emitBuilderFrame(page, {
    v: 1,
    type: 'question',
    turnId: TURN,
    questionId: PLAN,
    text: 'What is the calendar called?',
    choices: [],
  })
  await expect(page.getByTestId(ID.question).last()).toContainText('What is the calendar')
  await page.getByTestId(ID.input).fill('Due dates')
  await page.getByTestId(ID.send).click()

  // THEN: it goes to that question, in the same request too
  await expect.poll(lastSend).toMatchObject({ text: 'Due dates', inReplyTo: PLAN })
  expect(await lastSend()).toMatchObject({ id: TURN })
}

/** APP-DESKTOP-EDIT-LIVE-033: an answer that could not be handed over is said so, and can be given again. */
async function expectUnsentAnswerGivenAgain(page: Page, shell: DesktopShell): Promise<void> {
  const NOT_SENT = 'Your answer was not sent. Try again.'
  const lastSend = async () =>
    (await shell.ipcCalls()).filter((call) => call.cmd === 'builder_send').at(-1)?.payload

  // GIVEN: a request that made a change, then asked a question with likely answers
  await openStudioWindow(page, shell.open)
  await sendAndChange(page, TURN, TWO_CHANGES)
  await emitBuilderFrame(page, {
    v: 1,
    type: 'question',
    turnId: TURN,
    questionId: QUESTION,
    text: 'When is an invoice due?',
    choices: ['On receipt', 'Next 30 days', 'End of month'],
  })
  const choice = page.getByTestId(ID.choice).filter({ hasText: 'Next 30 days' })

  // WHEN: the person taps an answer, and it cannot be handed over
  await refuseFromNowOn(page, 'builder_send', 'the assistant did not take the message')
  await choice.click()

  // THEN: the chat says so, and the choice can be tapped again
  await expect(page.getByTestId(ID.panel)).toContainText(NOT_SENT)
  await expect(choice).toBeEnabled()
  // AND: the box does not take the whole request back
  await expect(page.getByTestId(ID.input)).toHaveValue('')

  // WHEN: the person taps it again, and this time it is taken
  await refuseFromNowOn(page, 'builder_send', undefined)
  const sends = countSends(await shell.ipcCalls())
  await choice.click()

  // THEN: it goes to that question, in the same request
  await expect.poll(async () => countSends(await shell.ipcCalls())).toBe(sends + 1)
  expect(await lastSend()).toMatchObject({
    text: 'Next 30 days',
    inReplyTo: QUESTION,
    id: TURN,
  })

  // WHEN: the request asks again with no likely answer, and the typed one cannot be handed over
  await emitBuilderFrame(page, {
    v: 1,
    type: 'question',
    turnId: TURN,
    questionId: PLAN,
    text: 'What is the calendar called?',
    choices: [],
  })
  await refuseFromNowOn(page, 'builder_send', 'the assistant did not take the message')
  await page.getByTestId(ID.input).fill('Due dates')
  await page.getByTestId(ID.send).click()

  // THEN: the box holds the answer, never the whole request
  await expect(page.getByTestId(ID.input)).toHaveValue('Due dates')
  await expect(page.getByTestId(ID.panel)).toContainText(NOT_SENT)

  // WHEN: the person sends it again, and this time it is taken
  await refuseFromNowOn(page, 'builder_send', undefined)
  await page.getByTestId(ID.send).click()

  // THEN: it goes to that question, in the same request, and the box is empty
  await expect(page.getByTestId(ID.input)).toHaveValue('')
  expect(await lastSend()).toMatchObject({ text: 'Due dates', inReplyTo: PLAN, id: TURN })
}

/** APP-DESKTOP-EDIT-LIVE-034: a Stop that kept something gives nothing back, and asks for what is missing. */
async function expectKeptStopGivesNothingBack(page: Page, shell: DesktopShell): Promise<void> {
  const windows = [
    {
      locale: 'en',
      done: 'Invoices now have a due date.',
      asks: /ask only for/i,
      saysBoxOrResend: /message box|send it again/i,
    },
    {
      locale: 'fr',
      done: 'Les factures ont maintenant une date d’échéance.',
      asks: /demande seulement/i,
      saysBoxOrResend: /zone de message|renvoyer/i,
    },
  ] as const
  for (const { locale, done, asks, saysBoxOrResend } of windows) {
    // GIVEN: a request that kept one change, in an English window, then in a French one
    await shell.open('shell', RUNNING_WINDOW)
    await emitBuilderFrame(page, { ...ATELIER_READY, locale })
    await expect(page.getByTestId(ID.panel)).toBeVisible()
    await sendAndChange(page, TURN, TWO_CHANGES)

    // WHEN: the person stops it
    await page.getByTestId(ID.stop).click()
    await emitBuilderFrame(page, {
      v: 1,
      type: 'stopped',
      turnId: TURN,
      done: [done],
      notDone: [],
    })
    const stopped = page.getByTestId(ID.stopped)
    await expect(stopped).toContainText(done)

    // THEN: the box stays empty, so one press of Send repeats nothing
    await expect(page.getByTestId(ID.input)).toHaveValue('')
    await expect(page.getByTestId(ID.stop)).toHaveCount(0)
    await expect(page.getByTestId(ID.input)).toBeEnabled()
    // AND: the message asks only for what is missing, never to send the request again
    await expect(stopped).toContainText(asks)
    await expect(stopped).not.toContainText(saysBoxOrResend)
    // AND: it offers no way back: a change is corrected by asking
    await expect(stopped.getByRole('button')).toHaveCount(0)
  }
}

test.describe('US-DESKTOP-EDIT-LIVE: a chat turn', () => {
  test(
    "APP-DESKTOP-EDIT-LIVE-001: should send the person's request as written and show Sovrium working on it, with no change before one is made",
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the studio's window, ready
      await openStudioWindow(page, desktopShell.open)

      // WHEN: the person asks for a due date on invoices
      await page.getByTestId(ID.input).fill('Add a due date to invoices')
      await page.getByTestId(ID.send).click()

      // THEN: the request went to the builder as written
      await expect
        .poll(
          async () =>
            (await desktopShell.ipcCalls()).find((call) => call.cmd === 'builder_send')?.payload
        )
        .toMatchObject({ text: 'Add a due date to invoices' })
      // AND: the chat shows Sovrium working on it, with Stop offered, and no plan card
      await expect(page.getByTestId(ID.stop)).toBeVisible()
      await expect(page.getByTestId(ID.plan)).toHaveCount(0)
      // AND: no change is shown before one is made
      await expect(page.getByTestId(ID.change)).toHaveCount(0)
    }
  )

  test(
    "APP-DESKTOP-EDIT-LIVE-002: should offer a question's likely answers as choices that reply at once",
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a question with three likely answers
      await openStudioWindow(page, desktopShell.open)
      await emitBuilderFrame(page, {
        v: 1,
        type: 'question',
        turnId: TURN,
        questionId: QUESTION,
        text: 'When is an invoice due?',
        choices: ['On receipt', 'Next 30 days', 'End of month'],
      })
      await expect(page.getByTestId(ID.question)).toContainText('When is an invoice due?')
      await expect(page.getByTestId(ID.choice)).toHaveCount(3)

      // WHEN: the person chooses "Next 30 days"
      await page.getByTestId(ID.choice).filter({ hasText: 'Next 30 days' }).click()

      // THEN: it is sent as the reply to that question, and the box stays open for own words
      await expect
        .poll(
          async () =>
            (await desktopShell.ipcCalls()).find((call) => call.cmd === 'builder_send')?.payload
        )
        .toMatchObject({ text: 'Next 30 days', inReplyTo: QUESTION })
      await expect(page.getByTestId(ID.input)).toBeEditable()
    }
  )

  test(
    'APP-DESKTOP-EDIT-LIVE-003: should show a confirmation card counting what is at stake, and change nothing before the yes',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the studio's window
      await openStudioWindow(page, desktopShell.open)

      // WHEN: the builder asks consent to show the clients to anyone
      await emitBuilderFrame(page, {
        v: 1,
        type: 'confirm',
        turnId: TURN,
        planId: PLAN,
        planHash: PLAN_HASH,
        kind: 'open-to-anyone',
        text: 'Anyone with the link will see your 212 clients.',
        losses: [{ what: 'clients shown to anyone', count: 212 }],
        expiresAt: '2099-12-19T10:05:00Z',
      })

      // THEN: the card says it and counts 212 clients
      const card = page.getByTestId(ID.confirm)
      await expect(card).toContainText('Anyone with the link will see your 212 clients.')
      await expect(card.getByTestId(ID.confirmLoss)).toContainText('212')
      // AND: nothing was sent to the builder before the person answers
      const commands = (await desktopShell.ipcCalls()).map((call) => call.cmd)
      expect(commands).not.toContain('builder_consent')
      expect(commands).not.toContain('builder_decline')
    }
  )

  test(
    'APP-DESKTOP-EDIT-LIVE-004: should show each step done, the step in progress, and what remains',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a request of three steps under way
      await openStudioWindow(page, desktopShell.open)

      // WHEN: the builder reports its progress
      await emitBuilderFrame(page, {
        v: 1,
        type: 'progress',
        turnId: TURN,
        steps: [
          { text: 'Added a due date to invoices', state: 'done' },
          { text: 'Showing it on the invoice list', state: 'doing' },
          { text: 'Adding a calendar of due dates', state: 'todo' },
        ],
      })

      // THEN: the three steps show, in order, each with its state
      const steps = page.getByTestId(ID.step)
      await expect(steps).toHaveCount(3)
      await expect(steps.nth(0)).toHaveAttribute('data-state', 'done')
      await expect(steps.nth(1)).toHaveAttribute('data-state', 'doing')
      await expect(steps.nth(2)).toHaveAttribute('data-state', 'todo')
      await expect(steps.nth(1)).toHaveText('Showing it on the invoice list')
    }
  )

  test(
    'APP-DESKTOP-EDIT-LIVE-005: should stop on request, then say what was kept and name nothing as not done',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a request under way
      await openStudioWindow(page, desktopShell.open)
      await page.getByTestId(ID.input).fill('Add a due date to invoices and a calendar of them')
      await page.getByTestId(ID.send).click()
      await emitBuilderFrame(page, {
        v: 1,
        type: 'plan',
        turnId: TURN,
        text: 'I will add a due date, then a calendar.',
      })

      // WHEN: the person chooses Stop and the builder confirms the stop
      await page.getByTestId(ID.stop).click()
      await expect
        .poll(
          async () =>
            (await desktopShell.ipcCalls()).find((call) => call.cmd === 'builder_stop')?.payload
        )
        .toMatchObject({ turnId: TURN })
      await emitBuilderFrame(page, {
        v: 1,
        type: 'stopped',
        turnId: TURN,
        done: ['Invoices now have a due date.'],
        notDone: ['A calendar of invoices by due date'],
      })

      // THEN: the chat says it stopped and what was kept
      const stopped = page.getByTestId(ID.stopped)
      await expect(stopped).toContainText('Stopped. Invoices now have a due date.')
      // AND: names nothing as not done, even what the builder still sends as not done
      await expect(stopped).not.toContainText('A calendar of invoices by due date')
      await expect(stopped).not.toContainText('Not done')
    }
  )

  test(
    'APP-DESKTOP-EDIT-LIVE-007: should say after a stop what was done, or that nothing was changed and that the request is back in the message box, offering neither to go back nor to finish',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a request under way that kept one change
      await openStudioWindow(page, desktopShell.open)
      await page.getByTestId(ID.input).fill('Add a due date to invoices and a calendar of them')
      await page.getByTestId(ID.send).click()
      await expect(page.getByTestId(ID.input)).toHaveValue('')
      await emitBuilderFrame(page, {
        v: 1,
        type: 'progress',
        turnId: TURN,
        steps: [{ text: 'Adding a due date to invoices', state: 'doing' }],
      })

      // WHEN: the request stops after its first change
      await page.getByTestId(ID.stop).click()
      await emitBuilderFrame(page, {
        v: 1,
        type: 'stopped',
        turnId: TURN,
        done: ['Invoices now have a due date.'],
        notDone: [],
      })

      // THEN: one message says what was done, and nothing was sent again
      const stopped = page.getByTestId(ID.stopped)
      await expect(stopped).toContainText('Stopped. Invoices now have a due date.')
      expect(countSends(await desktopShell.ipcCalls())).toBe(1)
      // AND: it says to ask for another change, and offers neither to go back nor to finish it
      await expect(stopped).toContainText('Not what you wanted? Say what to change.')
      await expect(stopped.getByRole('button')).toHaveCount(0)

      // WHEN: a later request stops before it changed anything
      await page.getByTestId(ID.input).fill('Add a calendar of invoices by due date')
      await page.getByTestId(ID.send).click()
      await expect(page.getByTestId(ID.input)).toHaveValue('')
      await emitBuilderFrame(page, {
        v: 1,
        type: 'progress',
        turnId: SECOND_TURN,
        steps: [{ text: 'Adding a due date to invoices', state: 'doing' }],
      })
      await page.getByTestId(ID.stop).click()
      await emitBuilderFrame(page, {
        v: 1,
        type: 'stopped',
        turnId: SECOND_TURN,
        done: [],
        notDone: [],
      })

      // THEN: it says that nothing was changed, and offers nothing
      const last = page.getByTestId(ID.stopped).last()
      await expect(last).toContainText(
        'Stopped. Nothing was changed. Your request is back in the message box if you want to send it again.'
      )
      // AND: the request is back in the box, ready to send
      await expect(page.getByTestId(ID.input)).toHaveValue('Add a calendar of invoices by due date')
      await expect(page.getByTestId(ID.send)).toBeEnabled()
      await expect(last.getByRole('button')).toHaveCount(0)
    }
  )

  test(
    'APP-DESKTOP-EDIT-LIVE-009: should send a stopped request that changed nothing again as a new request from the message box, never as a finish',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a request stopped before it changed anything
      await openStudioWindow(page, desktopShell.open)
      await page.getByTestId(ID.input).fill('Add a due date to invoices and a calendar of them')
      await page.getByTestId(ID.send).click()
      await emitBuilderFrame(page, {
        v: 1,
        type: 'progress',
        turnId: TURN,
        steps: [{ text: 'Adding a due date to invoices', state: 'doing' }],
      })
      await page.getByTestId(ID.stop).click()
      await emitBuilderFrame(page, {
        v: 1,
        type: 'stopped',
        turnId: TURN,
        done: [],
        notDone: [],
      })
      // POSITIVE CONTROL: the request is back in the box
      await expect(page.getByTestId(ID.input)).toHaveValue(
        'Add a due date to invoices and a calendar of them'
      )

      // WHEN: the person sends it again
      await page.getByTestId(ID.send).click()

      // THEN: it goes to the builder as a new request with the same words, and no finish is asked
      await expect
        .poll(async () =>
          (await desktopShell.ipcCalls())
            .filter((call) => call.cmd === 'builder_send')
            .map((call) => (call.payload as { readonly text?: string }).text)
        )
        .toEqual([
          'Add a due date to invoices and a calendar of them',
          'Add a due date to invoices and a calendar of them',
        ])
      expect((await desktopShell.ipcCalls()).some((call) => call.cmd === 'builder_finish')).toBe(
        false
      )
      // AND: Sovrium works on it, Stop offered again
      await expect(page.getByTestId(ID.stop)).toBeVisible()
    }
  )

  test(
    'APP-DESKTOP-EDIT-LIVE-012: should show a change card that says what changed, with Show me and nothing else to press',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the studio's window
      await openStudioWindow(page, desktopShell.open)

      // WHEN: the builder reports a change seen on the invoices page
      await emitBuilderFrame(page, {
        v: 1,
        type: 'change',
        turnId: TURN,
        changeId: CHANGE,
        text: 'Invoices now have a due date.',
        show: { path: '/invoices' },
        touchedData: false,
      })
      const card = page.getByTestId(ID.change)
      await expect(card).toContainText('Invoices now have a due date.')
      await expect(card.getByTestId(ID.changeShow)).toBeVisible()

      // THEN: Show me is all there is to press: a change is corrected by asking
      await expect(card.getByRole('button')).toHaveCount(1)
    }
  )

  test(
    'APP-DESKTOP-EDIT-LIVE-013: should open the page where the change shows when the person chooses Show me',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a change card for a change seen on the invoices page
      await openStudioWindow(page, desktopShell.open)
      await emitBuilderFrame(page, {
        v: 1,
        type: 'change',
        turnId: TURN,
        changeId: CHANGE,
        text: 'Invoices now have a due date.',
        show: { path: '/invoices' },
        touchedData: false,
      })

      // WHEN: the person chooses "Show me"
      await page.getByTestId(ID.change).getByTestId(ID.changeShow).click()

      // THEN: the app on the right is asked to open that page
      await expect
        .poll(
          async () =>
            (await desktopShell.ipcCalls()).find((call) => call.cmd === 'app_pane_show')?.payload
        )
        .toEqual({ path: '/invoices' })
    }
  )

  test(
    "APP-DESKTOP-EDIT-LIVE-018: should pass the builder the person's yes for that plan, and never hold a token itself",
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a confirmation card for showing the clients to anyone
      await openStudioWindow(page, desktopShell.open)
      await emitBuilderFrame(page, {
        v: 1,
        type: 'confirm',
        turnId: TURN,
        planId: PLAN,
        planHash: PLAN_HASH,
        kind: 'open-to-anyone',
        text: 'Anyone with the link will see your 212 clients.',
        losses: [{ what: 'clients shown to anyone', count: 212 }],
        expiresAt: '2099-12-19T10:05:00Z',
      })

      // WHEN: the person confirms
      await page.getByTestId(ID.confirm).getByTestId(ID.confirmYes).click()

      // THEN: the native side is told which plan was agreed to, and no token crosses from the page
      await expect
        .poll(
          async () =>
            (await desktopShell.ipcCalls()).find((call) => call.cmd === 'builder_consent')?.payload
        )
        .toMatchObject({ planId: PLAN, planHash: PLAN_HASH })
      const consent = (await desktopShell.ipcCalls()).find((call) => call.cmd === 'builder_consent')
      expect(JSON.stringify(consent?.payload)).not.toMatch(/token/i)
    }
  )

  test(
    'APP-DESKTOP-EDIT-LIVE-019: should show a reply as plain text, never as markup',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the studio's window
      await openStudioWindow(page, desktopShell.open)

      // WHEN: the builder relays words that look like markup
      await emitBuilderFrame(page, {
        v: 1,
        type: 'content',
        turnId: TURN,
        text: 'Invoices now have a <b>due date</b>.',
      })

      // THEN: the words show as typed, and no element was made from them
      const reply = page.getByText('Invoices now have a <b>due date</b>.')
      await expect(reply).toBeVisible()
      await expect(page.getByTestId(ID.panel).locator('b')).toHaveCount(0)
    }
  )

  test(
    'APP-DESKTOP-EDIT-LIVE-020: should say in one sentence that the chosen AI is not answering',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a request sent
      await openStudioWindow(page, desktopShell.open)
      await page.getByTestId(ID.input).fill('Add a due date to invoices')
      await page.getByTestId(ID.send).click()

      // WHEN: the builder reports the local AI unreachable
      await emitBuilderFrame(page, {
        v: 1,
        type: 'error',
        turnId: TURN,
        code: 'provider-unreachable',
        text: 'The AI on this computer is not answering. Check that Ollama is running, then try again.',
      })

      // THEN: the chat says so, and the person's request is still in the box to send again
      await expect(page.getByTestId(ID.error)).toContainText('Check that Ollama is running')
      await expect(page.getByTestId(ID.input)).toHaveValue('Add a due date to invoices')
    }
  )

  test(
    'APP-DESKTOP-EDIT-LIVE-021: should say an unknown number when the records cannot be counted, and still ask',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the studio's window
      await openStudioWindow(page, desktopShell.open)

      // WHEN: the builder holds a change whose loss it cannot count
      await emitBuilderFrame(page, {
        v: 1,
        type: 'confirm',
        turnId: TURN,
        planId: PLAN,
        planHash: PLAN_HASH,
        kind: 'data-loss',
        text: 'Removing the kind of thing "Old quotes" deletes its records.',
        losses: [{ what: 'old quotes', count: null }],
        expiresAt: '2099-12-19T10:05:00Z',
      })

      // THEN: the card says an unknown number, never zero
      const loss = page.getByTestId(ID.confirm).getByTestId(ID.confirmLoss)
      await expect(loss).toContainText(/an unknown number/i)
      await expect(loss).not.toContainText(/\b0\b/)
      // AND: it still asks, and nothing was agreed to
      await expect(page.getByTestId(ID.confirmYes)).toBeVisible()
      await expect(page.getByTestId(ID.confirmNo)).toBeVisible()
      expect((await desktopShell.ipcCalls()).some((call) => call.cmd === 'builder_consent')).toBe(
        false
      )
    }
  )

  test(
    'APP-DESKTOP-EDIT-LIVE-022: should scroll a conversation taller than the panel both ways while the message box stays in place',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a short window, and a request answered by thirty replies
      await page.setViewportSize({ width: 1280, height: 520 })
      await openStudioWindow(page, desktopShell.open)
      await emitLongConversation(page)
      const panel = page.getByTestId(ID.panel)
      const first = page.getByText(
        'Invoice F-2026-101 for Lefort Architectes is now marked as paid.'
      )
      const last = page.getByText('Invoice F-2026-130 for Vasseur & Fils is now marked as paid.')
      await expect(last).toBeVisible()
      const box = page.getByTestId(ID.input)
      const boxBefore = await box.boundingBox()

      // WHEN: the person scrolls back up the conversation with the mouse wheel
      await wheelToStart(page, last)

      // THEN: the first reply shows inside the panel, and the message box has not moved
      await expectShownWithin(first, panel)
      await expect(last).not.toBeInViewport()
      await expectShownWithin(box, panel)
      expect(Math.round((await box.boundingBox())?.y ?? -1)).toBe(Math.round(boxBefore?.y ?? -2))

      // WHEN: the person scrolls back down
      await wheelToEnd(page, first)

      // THEN: the last reply shows again, above the message box
      await expectShownWithin(last, panel)
      await expectShownWithin(box, panel)
    }
  )

  test(
    'APP-DESKTOP-EDIT-LIVE-023: should show, once a new request is sent, only the steps of that request',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a first request over, its three steps shown
      await openStudioWindow(page, desktopShell.open)
      await page.getByTestId(ID.input).fill('Add a due date to invoices')
      await page.getByTestId(ID.send).click()
      await emitBuilderFrame(page, {
        v: 1,
        type: 'progress',
        turnId: TURN,
        steps: [
          { text: 'Added a due date to invoices', state: 'done' },
          { text: 'Showing it on the invoice list', state: 'done' },
        ],
      })
      await emitBuilderFrame(page, { v: 1, type: 'done', turnId: TURN })
      // POSITIVE CONTROL: the first request's steps were drawn
      await expect(
        page.getByTestId(ID.step).filter({ hasText: 'Added a due date to invoices' })
      ).toHaveCount(1)

      // AND: every step drawn from now on is recorded, however briefly it shows
      await page.evaluate((stepId) => {
        const seen: string[] = []
        ;(window as unknown as { __stepsSeen: string[] }).__stepsSeen = seen
        new MutationObserver(() => {
          for (const step of document.querySelectorAll(`[data-testid="${stepId}"]`)) {
            if (step.getAttribute('data-state') !== 'done') seen.push(step.textContent ?? '')
          }
        }).observe(document.body, {
          subtree: true,
          childList: true,
          attributes: true,
          characterData: true,
        })
      }, ID.step)

      // WHEN: the person sends a second request, then its first step comes back
      await page.getByTestId(ID.input).fill('Add a calendar of invoices by due date')
      await page.getByTestId(ID.send).click()
      await emitBuilderFrame(page, {
        v: 1,
        type: 'progress',
        turnId: SECOND_TURN,
        steps: [{ text: 'Adding a calendar of invoices', state: 'doing' }],
      })
      await expect(page.locator(`[data-testid="${ID.step}"][data-state="doing"]`)).toHaveText(
        'Adding a calendar of invoices'
      )

      // THEN: no step of the first request was ever drawn as in progress, even for a moment
      const seen = await page.evaluate(
        () => (window as unknown as { __stepsSeen: readonly string[] }).__stepsSeen
      )
      expect(seen).toContain('Adding a calendar of invoices')
      expect(
        seen.filter((text) => text.includes('invoice list') || text.startsWith('Added a due date'))
      ).toEqual([])
    }
  )

  test(
    'APP-DESKTOP-EDIT-LIVE-024: should give the message box back, the request still in it, when the builder ends during a request',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a request under way, Stop showing
      await openStudioWindow(page, desktopShell.open)
      await page.getByTestId(ID.input).fill('Add a due date to invoices')
      await page.getByTestId(ID.send).click()
      await emitBuilderFrame(page, {
        v: 1,
        type: 'plan',
        turnId: TURN,
        text: 'I will add a due date to each invoice.',
      })
      await expect(page.getByTestId(ID.stop)).toBeVisible()

      // WHEN: the builder ends, and the native side says so with an error of no request
      await emitBuilderFrame(page, {
        v: 1,
        type: 'error',
        code: 'internal',
        text: 'Sovrium stopped working on your request. Send it again.',
      })

      // THEN: the chat says so in one sentence, and the box is usable with the request in it
      await expect(page.getByTestId(ID.error)).toContainText('Send it again')
      await expect(page.getByTestId(ID.stop)).toHaveCount(0)
      await expect(page.getByTestId(ID.input)).toBeEditable()
      await expect(page.getByTestId(ID.input)).toHaveValue('Add a due date to invoices')
      await expect(page.getByTestId(ID.send)).toBeEnabled()
    }
  )

  test(
    'APP-DESKTOP-EDIT-LIVE-025: should let the person answer a question with no choices in their own words, sent as the reply to it',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a request under way that asks one question with no likely answers
      await openStudioWindow(page, desktopShell.open)
      await page.getByTestId(ID.input).fill('Add the name of our accountant to invoices')
      await page.getByTestId(ID.send).click()
      await emitBuilderFrame(page, {
        v: 1,
        type: 'question',
        turnId: TURN,
        questionId: QUESTION,
        text: 'What is your accountant called?',
        choices: [],
      })
      await expect(page.getByTestId(ID.question)).toContainText('What is your accountant called?')

      // WHEN: the person writes the answer and sends it
      await page.getByTestId(ID.input).fill('Cabinet Morel')
      await expect(page.getByTestId(ID.send)).toBeEnabled()
      await page.getByTestId(ID.send).click()

      // THEN: it is sent as the reply to that question
      await expect
        .poll(async () =>
          (await desktopShell.ipcCalls())
            .filter((call) => call.cmd === 'builder_send')
            .map((call) => call.payload)
            .at(-1)
        )
        .toMatchObject({ text: 'Cabinet Morel', inReplyTo: QUESTION })
    }
  )

  test(
    'APP-DESKTOP-EDIT-LIVE-026: should leave no step spinning once its request has stopped, failed or ended',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a request whose second step is in progress
      await openStudioWindow(page, desktopShell.open)
      await page.getByTestId(ID.input).fill('Add a due date to invoices and a calendar of them')
      await page.getByTestId(ID.send).click()
      await emitBuilderFrame(page, {
        v: 1,
        type: 'progress',
        turnId: TURN,
        steps: [
          { text: 'Added a due date to invoices', state: 'done' },
          { text: 'Adding a calendar of invoices', state: 'doing' },
        ],
      })
      // POSITIVE CONTROL: the step in progress spins
      await expect(page.locator(`[data-testid="${ID.step}"][data-state="doing"]`)).toHaveCount(1)

      // WHEN: the request ends in an error
      await emitBuilderFrame(page, {
        v: 1,
        type: 'error',
        turnId: TURN,
        code: 'provider-unreachable',
        text: 'The AI on this computer is not answering. Check that Ollama is running, then try again.',
      })

      // THEN: no step is still in progress, and the first one stays done
      await expect(page.locator(`[data-testid="${ID.step}"][data-state="doing"]`)).toHaveCount(0)
      await expect(
        page.getByTestId(ID.step).filter({ hasText: 'Added a due date to invoices' })
      ).toHaveAttribute('data-state', 'done')
    }
  )

  test(
    'APP-DESKTOP-EDIT-LIVE-027: should ask on a send-outside card before an automation emails records to an outside address, and pass the yes for that plan',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the studio's window, and a request for a Monday email of the invoices to the accountant
      await openStudioWindow(page, desktopShell.open)
      await page.getByTestId(ID.input).fill('Email my accountant every invoice each Monday')
      await page.getByTestId(ID.send).click()

      // WHEN: the builder asks first, the engine having held the automation
      await emitBuilderFrame(page, {
        v: 1,
        type: 'confirm',
        turnId: TURN,
        planId: PLAN,
        planHash: PLAN_HASH,
        kind: 'send-outside',
        text: 'This automation would email details of your records to an address outside your app, each time it runs. It starts only once you say yes.',
        losses: [{ what: 'Invoices sent to compta@cabinet-morel.example', count: 2 }],
        expiresAt: '2099-12-19T10:05:00Z',
      })

      // THEN: the card says what it is about, and that it starts only after a yes
      const card = page.getByTestId(ID.confirm)
      await expect(card).toContainText('This sends information outside your app')
      await expect(card).toContainText('It starts only once you say yes.')
      // AND: it counts the two invoices, with the address they would go to
      const loss = card.getByTestId(ID.confirmLoss)
      await expect(loss).toContainText('2')
      await expect(loss).toContainText('compta@cabinet-morel.example')
      // AND: its two answers are the person's words, and nothing was answered for them
      await expect(card.getByTestId(ID.confirmYes)).toHaveText('Let it send')
      await expect(card.getByTestId(ID.confirmNo)).toHaveText('Not now')
      const before = (await desktopShell.ipcCalls()).map((call) => call.cmd)
      expect(before).toContain('builder_send')
      expect(before).not.toContain('builder_consent')
      expect(before).not.toContain('builder_decline')

      // WHEN: the person lets it send
      await card.getByTestId(ID.confirmYes).click()

      // THEN: the native side is told the yes for that plan, and no other
      await expect
        .poll(
          async () =>
            (await desktopShell.ipcCalls()).find((call) => call.cmd === 'builder_consent')?.payload
        )
        .toMatchObject({ planId: PLAN, planHash: PLAN_HASH })
    }
  )

  test(
    'APP-DESKTOP-EDIT-LIVE-028: should tell Sovrium no on "Pas maintenant" and say the automation was not added',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the studio's window in French, and the send-outside card in front of the person
      await desktopShell.open('shell', RUNNING_WINDOW)
      await emitBuilderFrame(page, { ...ATELIER_READY, locale: 'fr' })
      await expect(page.getByTestId(ID.panel)).toBeVisible()
      await emitBuilderFrame(page, {
        v: 1,
        type: 'confirm',
        turnId: TURN,
        planId: PLAN,
        planHash: PLAN_HASH,
        kind: 'send-outside',
        text: 'Cette automatisation enverrait par e-mail des informations de tes fiches à une adresse hors de ton app, à chaque fois qu’elle tourne. Elle ne démarre qu’une fois que tu as dit oui.',
        losses: [{ what: 'Invoices sent to compta@cabinet-morel.example', count: 2 }],
        expiresAt: '2099-12-19T10:05:00Z',
      })
      const card = page.getByTestId(ID.confirm)
      await expect(card).toContainText('Ceci envoie des informations hors de ton app')
      await expect(card.getByTestId(ID.confirmYes)).toHaveText('Autoriser l’envoi')

      // WHEN: the person chooses "Pas maintenant"
      await card.getByTestId(ID.confirmNo).filter({ hasText: 'Pas maintenant' }).click()

      // THEN: Sovrium is told no for that plan, and never yes
      await expect
        .poll(
          async () =>
            (await desktopShell.ipcCalls()).find((call) => call.cmd === 'builder_decline')?.payload
        )
        .toMatchObject({ planId: PLAN })
      expect((await desktopShell.ipcCalls()).map((call) => call.cmd)).not.toContain(
        'builder_consent'
      )
      // AND: the card settles on one line: the automation was not added and nothing is sent
      await expect(card.getByRole('status')).toHaveText(
        'Elle n’a pas été ajoutée, donc rien n’est envoyé. Redemande-la dans le chat quand tu veux.'
      )
      await expect(card.getByRole('button')).toHaveCount(0)
    }
  )

  test(
    'APP-DESKTOP-EDIT-LIVE-029: should leave the message box empty when a request that had already changed the app ends on an error, whatever ended it',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a request that made its first change
      // WHEN: it ends on an error of its AI, then another on an error naming no request
      // THEN: the chat says what is missing can be asked for, and the box is free and empty each time
      await expectBoxEmptyAfterAChange(page, desktopShell)
    }
  )

  test(
    'APP-DESKTOP-EDIT-LIVE-030: should give a failed request back in the message box when that request changed nothing, even after an earlier one that did',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a request that changed the app and ended well
      await openStudioWindow(page, desktopShell.open)
      await sendAndChange(page, TURN, 'Add a due date to invoices')
      await emitBuilderFrame(page, { v: 1, type: 'done', turnId: TURN })
      await expectBoxFree(page)

      // WHEN: the next request fails before it changed anything
      await page.getByTestId(ID.input).fill('Add a calendar of invoices')
      await page.getByTestId(ID.send).click()
      await expect(page.getByTestId(ID.input)).toHaveValue('')
      await emitBuilderFrame(page, {
        v: 1,
        type: 'error',
        turnId: SECOND_TURN,
        code: 'internal',
        text: 'The AI could not answer this time. Send your message again. If it still does not answer, choose another AI in Settings.',
      })

      // THEN: the chat says to send the message again, and it is in the box, ready to send
      await expect(page.getByTestId(ID.error)).toContainText('Send your message again')
      await expectBoxFree(page)
      await expect(page.getByTestId(ID.input)).toHaveValue('Add a calendar of invoices')
      await expect(page.getByTestId(ID.send)).toBeEnabled()
    }
  )

  test(
    'APP-DESKTOP-EDIT-LIVE-032: should send the answer to a question as part of the request that asked it, whether tapped or typed',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a request that made a change, then asked a question
      // WHEN: the person taps an answer, then types one to the next question
      // THEN: each goes to its question, in the same request
      await expectAnswerInItsRequest(page, desktopShell)
    }
  )

  test(
    'APP-DESKTOP-EDIT-LIVE-033: should say an answer that could not be handed over was not sent, and let the person give it again, tapped or typed, in the same request',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a request that made a change, then asked a question
      // WHEN: the answer the person taps, then the one they type, cannot be handed over
      // THEN: the chat says so, the answer can be given again, and it goes in the same request
      await expectUnsentAnswerGivenAgain(page, desktopShell)
    }
  )

  test(
    'APP-DESKTOP-EDIT-LIVE-034: should leave the message box empty after a stop that kept a change, and ask only for what is missing, in the language of the window',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a request that kept one change, in an English window, then in a French one
      // WHEN: the person stops it
      // THEN: the box stays empty, and the message says what was done and to ask only for what is missing
      await expectKeptStopGivesNothingBack(page, desktopShell)
    }
  )

  test(
    'APP-DESKTOP-EDIT-LIVE-REGRESSION: a chat turn from request to change card',
    { tag: ['@regression', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      await test.step('APP-DESKTOP-EDIT-LIVE-001: the request is sent and Sovrium works on it', async () => {
        await openStudioWindow(page, desktopShell.open)
        await page.getByTestId(ID.input).fill('Add a due date to invoices')
        await page.getByTestId(ID.send).click()
        await expect(page.getByTestId(ID.stop)).toBeVisible()
        await expect(page.getByTestId(ID.change)).toHaveCount(0)
      })

      await test.step('APP-DESKTOP-EDIT-LIVE-004: the steps show done, in progress and to do', async () => {
        await emitBuilderFrame(page, {
          v: 1,
          type: 'progress',
          turnId: TURN,
          steps: [
            { text: 'Added a due date to invoices', state: 'done' },
            { text: 'Showing it on the invoice list', state: 'doing' },
            { text: 'Adding a calendar of due dates', state: 'todo' },
          ],
        })
        const steps = page.getByTestId(ID.step)
        await expect(steps).toHaveCount(3)
        await expect(steps.nth(0)).toHaveAttribute('data-state', 'done')
        await expect(steps.nth(1)).toHaveAttribute('data-state', 'doing')
        await expect(steps.nth(2)).toHaveAttribute('data-state', 'todo')
      })

      await test.step('APP-DESKTOP-EDIT-LIVE-019: a reply shows as plain text', async () => {
        await emitBuilderFrame(page, {
          v: 1,
          type: 'content',
          turnId: TURN,
          text: 'Invoices now have a <b>due date</b>.',
        })
        await expect(page.getByText('Invoices now have a <b>due date</b>.')).toBeVisible()
        await expect(page.getByTestId(ID.panel).locator('b')).toHaveCount(0)
      })

      await test.step("APP-DESKTOP-EDIT-LIVE-002: a question's choice replies at once", async () => {
        await emitBuilderFrame(page, {
          v: 1,
          type: 'question',
          turnId: TURN,
          questionId: QUESTION,
          text: 'When is an invoice due?',
          choices: ['On receipt', 'Next 30 days', 'End of month'],
        })
        await expect(page.getByTestId(ID.choice)).toHaveCount(3)
        await page.getByTestId(ID.choice).filter({ hasText: 'Next 30 days' }).click()
        await expect
          .poll(
            async () =>
              (await desktopShell.ipcCalls()).find(
                (call) =>
                  call.cmd === 'builder_send' &&
                  (call.payload as { readonly inReplyTo?: string }).inReplyTo !== undefined
              )?.payload
          )
          .toMatchObject({ text: 'Next 30 days', inReplyTo: QUESTION })
        await expect(page.getByTestId(ID.input)).toBeEditable()
      })

      await test.step('APP-DESKTOP-EDIT-LIVE-003: the confirmation card counts what is at stake', async () => {
        await emitBuilderFrame(page, {
          v: 1,
          type: 'confirm',
          turnId: TURN,
          planId: PLAN,
          planHash: PLAN_HASH,
          kind: 'open-to-anyone',
          text: 'Anyone with the link will see your 212 clients.',
          losses: [{ what: 'clients shown to anyone', count: 212 }],
          expiresAt: '2099-12-19T10:05:00Z',
        })
        const card = page.getByTestId(ID.confirm)
        await expect(card).toContainText('Anyone with the link will see your 212 clients.')
        await expect(card.getByTestId(ID.confirmLoss)).toContainText('212')
        const commands = (await desktopShell.ipcCalls()).map((call) => call.cmd)
        expect(commands).not.toContain('builder_consent')
        expect(commands).not.toContain('builder_decline')
      })

      await test.step('APP-DESKTOP-EDIT-LIVE-018: the yes names the plan, and no token crosses', async () => {
        await page.getByTestId(ID.confirm).getByTestId(ID.confirmYes).click()
        await expect
          .poll(
            async () =>
              (await desktopShell.ipcCalls()).find((call) => call.cmd === 'builder_consent')
                ?.payload
          )
          .toMatchObject({ planId: PLAN, planHash: PLAN_HASH })
        const consent = (await desktopShell.ipcCalls()).find(
          (call) => call.cmd === 'builder_consent'
        )
        expect(JSON.stringify(consent?.payload)).not.toMatch(/token/i)
      })

      await test.step('APP-DESKTOP-EDIT-LIVE-012: the change card offers Show me alone', async () => {
        await emitBuilderFrame(page, {
          v: 1,
          type: 'change',
          turnId: TURN,
          changeId: CHANGE,
          text: 'Invoices now have a due date.',
          show: { path: '/invoices' },
          touchedData: false,
        })
        await expect(page.getByTestId(ID.change).getByTestId(ID.changeShow)).toBeVisible()
        await expect(page.getByTestId(ID.change).getByRole('button')).toHaveCount(1)
      })

      await test.step('APP-DESKTOP-EDIT-LIVE-020: an AI that is not answering says so, and the request is kept', async () => {
        await emitBuilderFrame(page, { v: 1, type: 'done', turnId: TURN })
        await page.getByTestId(ID.input).fill('Add a due date to invoices')
        await page.getByTestId(ID.send).click()
        await emitBuilderFrame(page, {
          v: 1,
          type: 'error',
          turnId: TURN,
          code: 'provider-unreachable',
          text: 'The AI on this computer is not answering. Check that Ollama is running, then try again.',
        })
        await expect(page.getByTestId(ID.error)).toContainText('Check that Ollama is running')
        await expect(page.getByTestId(ID.input)).toHaveValue('Add a due date to invoices')
      })

      await test.step('APP-DESKTOP-EDIT-LIVE-013: Show me opens the page where the change shows', async () => {
        await emitBuilderFrame(page, {
          v: 1,
          type: 'change',
          turnId: TURN,
          changeId: CHANGE,
          text: 'Invoices now have a due date.',
          show: { path: '/invoices' },
          touchedData: false,
        })
        await page.getByTestId(ID.change).last().getByTestId(ID.changeShow).click()
        await expect
          .poll(
            async () =>
              (await desktopShell.ipcCalls()).find((call) => call.cmd === 'app_pane_show')?.payload
          )
          .toEqual({ path: '/invoices' })
      })

      await test.step('APP-DESKTOP-EDIT-LIVE-021: an uncounted loss says an unknown number, and still asks', async () => {
        await openStudioWindow(page, desktopShell.open)
        await emitBuilderFrame(page, {
          v: 1,
          type: 'confirm',
          turnId: TURN,
          planId: PLAN,
          planHash: PLAN_HASH,
          kind: 'data-loss',
          text: 'Removing the kind of thing "Old quotes" deletes its records.',
          losses: [{ what: 'old quotes', count: null }],
          expiresAt: '2099-12-19T10:05:00Z',
        })
        const loss = page.getByTestId(ID.confirm).getByTestId(ID.confirmLoss)
        await expect(loss).toContainText(/an unknown number/i)
        await expect(page.getByTestId(ID.confirmYes)).toBeVisible()
        expect((await desktopShell.ipcCalls()).some((call) => call.cmd === 'builder_consent')).toBe(
          false
        )
      })

      await test.step('APP-DESKTOP-EDIT-LIVE-022: a long conversation scrolls back up, the message box in place', async () => {
        await page.setViewportSize({ width: 1280, height: 520 })
        // The request that asked about the loss ends, so the next one can be sent
        await emitBuilderFrame(page, { v: 1, type: 'done', turnId: TURN })
        await emitLongConversation(page)
        const panel = page.getByTestId(ID.panel)
        const last = page.getByText('Invoice F-2026-130 for Vasseur & Fils is now marked as paid.')
        await expect(last).toBeVisible()
        await wheelToStart(page, last)
        // Earlier turns sit above this one, so the start is theirs: the last reply left the view
        await expect(last).not.toBeInViewport()
        await expectShownWithin(page.getByTestId(ID.input), panel)
      })

      await test.step('APP-DESKTOP-EDIT-LIVE-023: a new request shows only its own steps', async () => {
        await page.setViewportSize({ width: 1280, height: 800 })
        await openStudioWindow(page, desktopShell.open)
        await page.getByTestId(ID.input).fill('Add a due date to invoices')
        await page.getByTestId(ID.send).click()
        await emitBuilderFrame(page, {
          v: 1,
          type: 'progress',
          turnId: TURN,
          steps: [{ text: 'Showing it on the invoice list', state: 'done' }],
        })
        await emitBuilderFrame(page, { v: 1, type: 'done', turnId: TURN })
        await page.getByTestId(ID.input).fill('Add a calendar of invoices by due date')
        await page.getByTestId(ID.send).click()
        await emitBuilderFrame(page, {
          v: 1,
          type: 'progress',
          turnId: SECOND_TURN,
          steps: [{ text: 'Adding a calendar of invoices', state: 'doing' }],
        })
        await expect(page.locator(`[data-testid="${ID.step}"][data-state="doing"]`)).toHaveText(
          'Adding a calendar of invoices'
        )
      })

      await test.step('APP-DESKTOP-EDIT-LIVE-024: a builder that ends gives the box back', async () => {
        await openStudioWindow(page, desktopShell.open)
        await page.getByTestId(ID.input).fill('Add a due date to invoices')
        await page.getByTestId(ID.send).click()
        await emitBuilderFrame(page, {
          v: 1,
          type: 'error',
          code: 'internal',
          text: 'Sovrium stopped working on your request. Send it again.',
        })
        await expect(page.getByTestId(ID.stop)).toHaveCount(0)
        await expect(page.getByTestId(ID.input)).toHaveValue('Add a due date to invoices')
      })

      await test.step('APP-DESKTOP-EDIT-LIVE-025: a question with no choices is answered from the box', async () => {
        await openStudioWindow(page, desktopShell.open)
        await page.getByTestId(ID.input).fill('Add the name of our accountant to invoices')
        await page.getByTestId(ID.send).click()
        await emitBuilderFrame(page, {
          v: 1,
          type: 'question',
          turnId: TURN,
          questionId: QUESTION,
          text: 'What is your accountant called?',
          choices: [],
        })
        await page.getByTestId(ID.input).fill('Cabinet Morel')
        await page.getByTestId(ID.send).click()
        await expect
          .poll(async () =>
            (await desktopShell.ipcCalls())
              .filter((call) => call.cmd === 'builder_send')
              .map((call) => call.payload)
              .at(-1)
          )
          .toMatchObject({ text: 'Cabinet Morel', inReplyTo: QUESTION })
      })

      await test.step('APP-DESKTOP-EDIT-LIVE-026: no step spins once its request ended', async () => {
        await openStudioWindow(page, desktopShell.open)
        await page.getByTestId(ID.input).fill('Add a due date to invoices and a calendar of them')
        await page.getByTestId(ID.send).click()
        await emitBuilderFrame(page, {
          v: 1,
          type: 'progress',
          turnId: TURN,
          steps: [
            { text: 'Added a due date to invoices', state: 'done' },
            { text: 'Adding a calendar of invoices', state: 'doing' },
          ],
        })
        await emitBuilderFrame(page, {
          v: 1,
          type: 'error',
          turnId: TURN,
          code: 'provider-unreachable',
          text: 'The AI on this computer is not answering. Check that Ollama is running, then try again.',
        })
        await expect(page.locator(`[data-testid="${ID.step}"][data-state="doing"]`)).toHaveCount(0)
      })

      await test.step('APP-DESKTOP-EDIT-LIVE-005: a stop says what was kept and names nothing as not done', async () => {
        await openStudioWindow(page, desktopShell.open)
        await page.getByTestId(ID.input).fill('Add a due date to invoices and a calendar of them')
        await page.getByTestId(ID.send).click()
        await emitBuilderFrame(page, {
          v: 1,
          type: 'plan',
          turnId: TURN,
          text: 'I will add a due date, then a calendar.',
        })
        await page.getByTestId(ID.stop).click()
        await expect
          .poll(
            async () =>
              (await desktopShell.ipcCalls()).find((call) => call.cmd === 'builder_stop')?.payload
          )
          .toMatchObject({ turnId: TURN })
        await emitBuilderFrame(page, {
          v: 1,
          type: 'stopped',
          turnId: TURN,
          done: ['Invoices now have a due date.'],
          notDone: ['A calendar of invoices by due date'],
        })
        const stopped = page.getByTestId(ID.stopped)
        await expect(stopped).toContainText('Stopped. Invoices now have a due date.')
        await expect(stopped).not.toContainText('A calendar of invoices by due date')
        await expect(stopped).not.toContainText('Not done')
      })

      await test.step('APP-DESKTOP-EDIT-LIVE-007: one message says what was done, or that nothing was and that the request is back in the box', async () => {
        await openStudioWindow(page, desktopShell.open)
        await page.getByTestId(ID.input).fill('Add a due date to invoices and a calendar of them')
        await page.getByTestId(ID.send).click()
        await expect(page.getByTestId(ID.input)).toHaveValue('')
        await emitBuilderFrame(page, {
          v: 1,
          type: 'progress',
          turnId: TURN,
          steps: [{ text: 'Adding a due date to invoices', state: 'doing' }],
        })
        await page.getByTestId(ID.stop).click()
        await emitBuilderFrame(page, {
          v: 1,
          type: 'stopped',
          turnId: TURN,
          done: ['Invoices now have a due date.'],
          notDone: [],
        })
        const stopped = page.getByTestId(ID.stopped)
        await expect(stopped).toContainText('Stopped. Invoices now have a due date.')
        expect(countSends(await desktopShell.ipcCalls())).toBe(1)
        await expect(stopped).toContainText('Not what you wanted? Say what to change.')
        await expect(stopped.getByRole('button')).toHaveCount(0)

        await page.getByTestId(ID.input).fill('Add a calendar of invoices by due date')
        await page.getByTestId(ID.send).click()
        await expect(page.getByTestId(ID.input)).toHaveValue('')
        await emitBuilderFrame(page, {
          v: 1,
          type: 'progress',
          turnId: SECOND_TURN,
          steps: [{ text: 'Adding a due date to invoices', state: 'doing' }],
        })
        await page.getByTestId(ID.stop).click()
        await emitBuilderFrame(page, {
          v: 1,
          type: 'stopped',
          turnId: SECOND_TURN,
          done: [],
          notDone: [],
        })
        const last = page.getByTestId(ID.stopped).last()
        await expect(last).toContainText(
          'Stopped. Nothing was changed. Your request is back in the message box if you want to send it again.'
        )
        await expect(page.getByTestId(ID.input)).toHaveValue(
          'Add a calendar of invoices by due date'
        )
        await expect(page.getByTestId(ID.send)).toBeEnabled()
        await expect(last.getByRole('button')).toHaveCount(0)
      })

      await test.step('APP-DESKTOP-EDIT-LIVE-009: a stopped request that changed nothing is sent again as a new request, never as a finish', async () => {
        await openStudioWindow(page, desktopShell.open)
        await page.getByTestId(ID.input).fill('Add a due date to invoices and a calendar of them')
        await page.getByTestId(ID.send).click()
        await emitBuilderFrame(page, {
          v: 1,
          type: 'progress',
          turnId: TURN,
          steps: [{ text: 'Adding a due date to invoices', state: 'doing' }],
        })
        await page.getByTestId(ID.stop).click()
        await emitBuilderFrame(page, {
          v: 1,
          type: 'stopped',
          turnId: TURN,
          done: [],
          notDone: [],
        })
        await expect(page.getByTestId(ID.input)).toHaveValue(
          'Add a due date to invoices and a calendar of them'
        )
        await page.getByTestId(ID.send).click()
        await expect
          .poll(async () =>
            (await desktopShell.ipcCalls())
              .filter((call) => call.cmd === 'builder_send')
              .map((call) => (call.payload as { readonly text?: string }).text)
          )
          .toEqual([
            'Add a due date to invoices and a calendar of them',
            'Add a due date to invoices and a calendar of them',
          ])
        expect((await desktopShell.ipcCalls()).some((call) => call.cmd === 'builder_finish')).toBe(
          false
        )
        await expect(page.getByTestId(ID.stop)).toBeVisible()
      })

      await test.step('APP-DESKTOP-EDIT-LIVE-027: a send outside the app is asked on its own card, and the yes names the plan', async () => {
        await openStudioWindow(page, desktopShell.open)
        await page.getByTestId(ID.input).fill('Email my accountant every invoice each Monday')
        await page.getByTestId(ID.send).click()
        await emitBuilderFrame(page, {
          v: 1,
          type: 'confirm',
          turnId: TURN,
          planId: PLAN,
          planHash: PLAN_HASH,
          kind: 'send-outside',
          text: 'This automation would email details of your records to an address outside your app, each time it runs. It starts only once you say yes.',
          losses: [{ what: 'Invoices sent to compta@cabinet-morel.example', count: 2 }],
          expiresAt: '2099-12-19T10:05:00Z',
        })
        const card = page.getByTestId(ID.confirm)
        await expect(card).toContainText('This sends information outside your app')
        await expect(card).toContainText('It starts only once you say yes.')
        const loss = card.getByTestId(ID.confirmLoss)
        await expect(loss).toContainText('2')
        await expect(loss).toContainText('compta@cabinet-morel.example')
        await expect(card.getByTestId(ID.confirmYes)).toHaveText('Let it send')
        await expect(card.getByTestId(ID.confirmNo)).toHaveText('Not now')
        const before = (await desktopShell.ipcCalls()).map((call) => call.cmd)
        expect(before).toContain('builder_send')
        expect(before).not.toContain('builder_consent')
        expect(before).not.toContain('builder_decline')
        await card.getByTestId(ID.confirmYes).click()
        await expect
          .poll(
            async () =>
              (await desktopShell.ipcCalls()).find((call) => call.cmd === 'builder_consent')
                ?.payload
          )
          .toMatchObject({ planId: PLAN, planHash: PLAN_HASH })
      })

      await test.step('APP-DESKTOP-EDIT-LIVE-028: "Pas maintenant" tells Sovrium no and says the automation was not added', async () => {
        await desktopShell.open('shell', RUNNING_WINDOW)
        await emitBuilderFrame(page, { ...ATELIER_READY, locale: 'fr' })
        await expect(page.getByTestId(ID.panel)).toBeVisible()
        await emitBuilderFrame(page, {
          v: 1,
          type: 'confirm',
          turnId: TURN,
          planId: PLAN,
          planHash: PLAN_HASH,
          kind: 'send-outside',
          text: 'Cette automatisation enverrait par e-mail des informations de tes fiches à une adresse hors de ton app, à chaque fois qu’elle tourne. Elle ne démarre qu’une fois que tu as dit oui.',
          losses: [{ what: 'Invoices sent to compta@cabinet-morel.example', count: 2 }],
          expiresAt: '2099-12-19T10:05:00Z',
        })
        const card = page.getByTestId(ID.confirm)
        await expect(card).toContainText('Ceci envoie des informations hors de ton app')
        await expect(card.getByTestId(ID.confirmYes)).toHaveText('Autoriser l’envoi')
        await card.getByTestId(ID.confirmNo).filter({ hasText: 'Pas maintenant' }).click()
        await expect
          .poll(
            async () =>
              (await desktopShell.ipcCalls()).find((call) => call.cmd === 'builder_decline')
                ?.payload
          )
          .toMatchObject({ planId: PLAN })
        expect((await desktopShell.ipcCalls()).map((call) => call.cmd)).not.toContain(
          'builder_consent'
        )
        await expect(card.getByRole('status')).toHaveText(
          'Elle n’a pas été ajoutée, donc rien n’est envoyé. Redemande-la dans le chat quand tu veux.'
        )
        await expect(card.getByRole('button')).toHaveCount(0)
      })

      await test.step('APP-DESKTOP-EDIT-LIVE-030: a failed request that changed nothing is back in the box, after an earlier one that did', async () => {
        await openStudioWindow(page, desktopShell.open)
        await sendAndChange(page, TURN, 'Add a due date to invoices')
        await emitBuilderFrame(page, { v: 1, type: 'done', turnId: TURN })
        await expectBoxFree(page)
        await page.getByTestId(ID.input).fill('Add a calendar of invoices')
        await page.getByTestId(ID.send).click()
        await emitBuilderFrame(page, {
          v: 1,
          type: 'error',
          turnId: SECOND_TURN,
          code: 'internal',
          text: 'The AI could not answer this time. Send your message again. If it still does not answer, choose another AI in Settings.',
        })
        await expect(page.getByTestId(ID.error)).toContainText('Send your message again')
        await expect(page.getByTestId(ID.input)).toHaveValue('Add a calendar of invoices')
      })

      await test.step('APP-DESKTOP-EDIT-LIVE-029: a request that changed the app and ends on an error leaves the box empty, whatever ended it', async () => {
        await expectBoxEmptyAfterAChange(page, desktopShell)
      })

      await test.step('APP-DESKTOP-EDIT-LIVE-032: an answer, tapped or typed, is sent in the request that asked', async () => {
        await expectAnswerInItsRequest(page, desktopShell)
      })

      await test.step('APP-DESKTOP-EDIT-LIVE-033: an answer that was not sent says so, and is given again in the same request', async () => {
        await expectUnsentAnswerGivenAgain(page, desktopShell)
      })

      await test.step('APP-DESKTOP-EDIT-LIVE-034: a Stop that kept a change leaves the box empty and asks only for what is missing, in English and French', async () => {
        await expectKeptStopGivesNothingBack(page, desktopShell)
      })
    }
  )
})
