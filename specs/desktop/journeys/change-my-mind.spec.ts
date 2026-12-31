/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect } from '@/specs/fixtures'
import { test } from '@/specs/fixtures/desktop-shell'
import {
  ATELIER_READY,
  CHANGE,
  CHECKPOINT,
  PANEL_TEST_IDS as ID,
  PLAN,
  PLAN_HASH,
  RUNNING_WINDOW,
  TURN,
  emitBuilderFrame,
} from '@/specs/helpers/builder-panel'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for changing one's mind: ask for the opposite, stop a request
 * or send it again, go back from History, say no to a card
 *
 * Source: docs/user-stories/as-business-owner/desktop/journeys/change-my-mind.md
 * US: US-DESKTOP-JOURNEYS-CHANGE-MY-MIND
 *
 * The window's front end runs in the desktop shell harness with its IPC mocked;
 * the builder is played by emitting its frames. What a going back
 * does to the app and its data is the builder's and the engine's
 * (`specs/cli/commands/assist.spec.ts`).
 */

const RESTORE_PLAN = 'd4e5f6a7-b8c9-4d0e-9f1a-2b3c4d5e6f70'

/** The stopped request, sent again from the message box. */
const AGAIN = '5b6c7d8e-9f0a-4b1c-8d2e-3f4a5b6c7d8e'

/** The studio's window, ready, Chat showing. */
async function openStudio(
  page: Page,
  open: (target: 'shell', ipc: typeof RUNNING_WINDOW) => Promise<void>
): Promise<void> {
  await open('shell', RUNNING_WINDOW)
  await emitBuilderFrame(page, ATELIER_READY)
  await expect(page.getByTestId(ID.panel)).toBeVisible()
}

/** The payload of the first call of `cmd`, once it was sent. */
async function expectSent(
  calls: () => Promise<ReadonlyArray<{ readonly cmd: string; readonly payload: unknown }>>,
  cmd: string,
  payload: Readonly<Record<string, unknown>>
): Promise<void> {
  await expect
    .poll(async () => (await calls()).find((call) => call.cmd === cmd)?.payload)
    .toMatchObject(payload)
}

/** The builder's card for going back: what changes, counted from its plan. */
const RESTORE_CARD = {
  v: 1,
  type: 'confirm',
  planId: RESTORE_PLAN,
  planHash: PLAN_HASH,
  kind: 'restore',
  text: 'Going back removes the due date from your 38 invoices.',
  losses: [{ what: 'due dates on invoices', count: 38 }],
  expiresAt: '2099-12-19T10:05:00Z',
} as const

/** Ask for the opposite of the change a stopped request kept, and play the builder's answer. */
async function askForTheOpposite(page: Page): Promise<void> {
  await page.getByTestId(ID.input).fill('Take the due date off invoices')
  await page.getByTestId(ID.send).click()
  await expect(page.getByTestId(ID.input)).toHaveValue('')
  await emitBuilderFrame(page, {
    v: 1,
    type: 'change',
    turnId: AGAIN,
    changeId: CHANGE,
    text: 'Invoices no longer have a due date.',
    show: { path: '/invoices' },
    touchedData: false,
  })
  await emitBuilderFrame(page, { v: 1, type: 'done', turnId: AGAIN })
}

test.describe('US-DESKTOP-JOURNEYS-CHANGE-MY-MIND: ask again, stop, go back from History, say no', () => {
  test(
    'APP-DESKTOP-JOURNEYS-CHANGE-MY-MIND-002: should offer no undo after a stopped request, make the correction the person asks for as a change of its own, and list both in History',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a request under way
      await openStudio(page, desktopShell.open)
      await page.getByTestId(ID.input).fill('Add a due date to invoices and a calendar of them')
      await page.getByTestId(ID.send).click()
      await emitBuilderFrame(page, {
        v: 1,
        type: 'plan',
        turnId: TURN,
        text: 'I will add a due date, then a calendar of due dates.',
      })

      // WHEN: the person stops it, and the builder lists what it kept
      await page.getByTestId(ID.stop).click()
      await expectSent(desktopShell.ipcCalls, 'builder_stop', { turnId: TURN })
      await emitBuilderFrame(page, {
        v: 1,
        type: 'stopped',
        turnId: TURN,
        done: ['Invoices now have a due date.'],
        notDone: ['A calendar of invoices by due date'],
      })

      // THEN: the chat says what was kept and to ask for another change, with nothing to press
      const stopped = page.getByTestId(ID.stopped)
      await expect(stopped).toContainText('Invoices now have a due date.')
      await expect(stopped).toContainText('Not what you wanted? Say what to change.')
      await expect(stopped.getByRole('button')).toHaveCount(0)

      // WHEN: the person asks for the opposite
      await askForTheOpposite(page)

      // THEN: it goes as a new request, and the correction is a change of its own
      const cards = page.getByTestId(ID.change)
      await expect(cards.last()).toContainText('Invoices no longer have a due date.')
      const sent = (await desktopShell.ipcCalls()).map((call) => call.cmd)
      expect(sent.filter((cmd) => cmd === 'builder_send')).toHaveLength(2)
      expect(sent).not.toContain('builder_restore')

      // WHEN: the person opens History afterwards
      await page.getByTestId(ID.tabHistory).click()
      await expect
        .poll(async () =>
          (await desktopShell.ipcCalls()).some(
            (call) =>
              call.cmd === 'builder_read' && (call.payload as { what?: string }).what === 'history'
          )
        )
        .toBe(true)
      const read = (await desktopShell.ipcCalls()).findLast(
        (call) =>
          call.cmd === 'builder_read' && (call.payload as { what?: string }).what === 'history'
      )
      await emitBuilderFrame(page, {
        v: 1,
        type: 'history',
        id: (read?.payload as { readonly id: string }).id,
        entries: [
          {
            id: 'e1f2a3b4-c5d6-4e7f-8a9b-0c1d2e3f4a5b',
            at: '2026-12-19T09:42:00Z',
            text: 'Invoices no longer have a due date.',
            kind: 'change',
            touchedData: false,
            canGoBack: true,
          },
          {
            id: CHANGE,
            at: '2026-12-19T09:40:00Z',
            text: 'Stopped: "Add a due date to invoices and a calendar of them"',
            kind: 'stopped',
            touchedData: false,
            canGoBack: false,
          },
          {
            id: CHECKPOINT,
            at: '2026-12-19T09:39:00Z',
            text: 'Invoices now have a due date.',
            kind: 'change',
            touchedData: false,
            canGoBack: true,
          },
        ],
      })

      // THEN: the stopped request shows once, the change it made and its correction each on
      //       a line of their own, and each of the two can be gone back on
      const entries = page.getByTestId(ID.historyEntry)
      await expect(entries.and(page.locator('[data-kind="stopped"]'))).toHaveCount(1)
      const changes = entries.and(page.locator('[data-kind="change"]'))
      await expect(changes).toHaveText([/no longer have a due date/, /now have a due date/])
      await expect(changes.getByTestId(ID.historyGoBack)).toHaveCount(2)
    }
  )

  test(
    'APP-DESKTOP-JOURNEYS-CHANGE-MY-MIND-003: should show the counted card where the person is when they go back from History',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: History open on a change
      await openStudio(page, desktopShell.open)
      await page.getByTestId(ID.tabHistory).click()
      await expect
        .poll(async () =>
          (await desktopShell.ipcCalls()).some(
            (call) =>
              call.cmd === 'builder_read' && (call.payload as { what?: string }).what === 'history'
          )
        )
        .toBe(true)
      const read = (await desktopShell.ipcCalls()).find(
        (call) =>
          call.cmd === 'builder_read' && (call.payload as { what?: string }).what === 'history'
      )
      await emitBuilderFrame(page, {
        v: 1,
        type: 'history',
        id: (read?.payload as { readonly id: string }).id,
        entries: [
          {
            id: CHECKPOINT,
            at: '2026-12-18T16:00:00Z',
            text: 'Invoices now have a due date.',
            kind: 'change',
            touchedData: false,
            canGoBack: true,
          },
        ],
      })

      // WHEN: the person chooses "Go back to before this change", and the builder answers with its card
      await page.getByTestId(ID.historyEntry).getByTestId(ID.historyGoBack).click()
      await expectSent(desktopShell.ipcCalls, 'builder_restore', { checkpointId: CHECKPOINT })
      await emitBuilderFrame(page, RESTORE_CARD)

      // THEN: the person sees the card that counts what changes, without looking for it
      const card = page.getByTestId(ID.confirm)
      await expect(card).toBeVisible()
      await expect(card.getByTestId(ID.confirmLoss)).toContainText('38')
      await expect(card.getByTestId(ID.confirmYes)).toBeInViewport()
    }
  )

  test(
    'APP-DESKTOP-JOURNEYS-CHANGE-MY-MIND-004: should make the rest of a stopped request when the person asks only for what is missing, asking nothing again',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a request stopped after its first change
      await openStudio(page, desktopShell.open)
      await page.getByTestId(ID.input).fill('Add a due date to invoices and a calendar of them')
      await page.getByTestId(ID.send).click()
      await emitBuilderFrame(page, {
        v: 1,
        type: 'progress',
        turnId: TURN,
        steps: [{ text: 'Adding a due date to invoices', state: 'doing' }],
      })
      await page.getByTestId(ID.stop).click()
      await expectSent(desktopShell.ipcCalls, 'builder_stop', { turnId: TURN })
      await emitBuilderFrame(page, {
        v: 1,
        type: 'stopped',
        turnId: TURN,
        done: ['Invoices now have a due date.'],
        notDone: [],
      })
      await expect(page.getByTestId(ID.stopped)).toContainText('Invoices now have a due date.')

      // WHEN: the person asks only for what is missing
      await page.getByTestId(ID.input).fill('Add a calendar of invoices by due date')
      await page.getByTestId(ID.send).click()
      await expect
        .poll(async () =>
          (await desktopShell.ipcCalls())
            .filter((call) => call.cmd === 'builder_send')
            .map((call) => (call.payload as { readonly text?: string }).text)
        )
        .toEqual([
          'Add a due date to invoices and a calendar of them',
          'Add a calendar of invoices by due date',
        ])

      // AND: the builder makes what was left, and reports it
      await emitBuilderFrame(page, {
        v: 1,
        type: 'progress',
        turnId: AGAIN,
        steps: [{ text: 'Adding a calendar of invoices by due date', state: 'doing' }],
      })
      await expect(page.getByTestId(ID.stop)).toBeVisible()
      await emitBuilderFrame(page, {
        v: 1,
        type: 'change',
        turnId: AGAIN,
        changeId: CHANGE,
        text: 'A calendar shows your invoices by due date.',
        show: { path: '/invoices/calendar' },
        touchedData: false,
      })
      await emitBuilderFrame(page, { v: 1, type: 'done', turnId: AGAIN })

      // THEN: the change card shows, the request went as a new one, and no question was asked
      await expect(page.getByTestId(ID.change)).toContainText('A calendar shows your invoices')
      const sent = (await desktopShell.ipcCalls()).map((call) => call.cmd)
      expect(sent).not.toContain('builder_finish')
      await expect(page.getByTestId(ID.question)).toHaveCount(0)
      await expect(page.getByTestId(ID.stop)).toHaveCount(0)
    }
  )

  test(
    'APP-DESKTOP-JOURNEYS-CHANGE-MY-MIND-005: should change nothing when the person says no to a card, and take the next request',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a request whose plan would remove the clients' phone numbers
      await openStudio(page, desktopShell.open)
      await page.getByTestId(ID.input).fill('Remove the phone number from clients')
      await page.getByTestId(ID.send).click()
      await emitBuilderFrame(page, {
        v: 1,
        type: 'confirm',
        turnId: TURN,
        planId: PLAN,
        planHash: PLAN_HASH,
        kind: 'data-loss',
        text: 'This removes the phone number of your 212 clients.',
        losses: [{ what: 'phone numbers', count: 212 }],
        expiresAt: '2099-12-19T10:05:00Z',
      })
      const card = page.getByTestId(ID.confirm)
      await expect(card).toBeVisible()

      // WHEN: the person says no
      await card.getByTestId(ID.confirmNo).click()

      // THEN: the builder is told no for that plan, and never yes
      await expectSent(desktopShell.ipcCalls, 'builder_decline', { planId: PLAN })
      expect((await desktopShell.ipcCalls()).map((call) => call.cmd)).not.toContain(
        'builder_consent'
      )
      // AND: the card no longer asks, and once the request ends the box takes the next one
      await expect(card.getByTestId(ID.confirmYes)).toHaveCount(0)
      await emitBuilderFrame(page, { v: 1, type: 'done', turnId: TURN })
      await page.getByTestId(ID.input).fill('Add a due date to invoices')
      await expect(page.getByTestId(ID.send)).toBeEnabled()
    }
  )

  test(
    'APP-DESKTOP-JOURNEYS-CHANGE-MY-MIND-REGRESSION: stop and correct, go back from History, or say no',
    { tag: ['@regression', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      await test.step('APP-DESKTOP-JOURNEYS-CHANGE-MY-MIND-002: stop, then ask for the opposite', async () => {
        await openStudio(page, desktopShell.open)
        await page.getByTestId(ID.input).fill('Add a due date to invoices and a calendar of them')
        await page.getByTestId(ID.send).click()
        await emitBuilderFrame(page, {
          v: 1,
          type: 'plan',
          turnId: TURN,
          text: 'I will add a due date, then a calendar of due dates.',
        })
        await page.getByTestId(ID.stop).click()
        await expectSent(desktopShell.ipcCalls, 'builder_stop', { turnId: TURN })
        await emitBuilderFrame(page, {
          v: 1,
          type: 'stopped',
          turnId: TURN,
          done: ['Invoices now have a due date.'],
          notDone: ['A calendar of invoices by due date'],
        })
        const stopped = page.getByTestId(ID.stopped)
        await expect(stopped).toContainText('Not what you wanted? Say what to change.')
        await expect(stopped.getByRole('button')).toHaveCount(0)
        await askForTheOpposite(page)
        await expect(page.getByTestId(ID.change).last()).toContainText(
          'Invoices no longer have a due date.'
        )
        expect((await desktopShell.ipcCalls()).map((call) => call.cmd)).not.toContain(
          'builder_restore'
        )
      })

      await test.step('APP-DESKTOP-JOURNEYS-CHANGE-MY-MIND-003: the counted card in view from History', async () => {
        await openStudio(page, desktopShell.open)
        await page.getByTestId(ID.tabHistory).click()
        await expect
          .poll(async () =>
            (await desktopShell.ipcCalls()).some(
              (call) =>
                call.cmd === 'builder_read' &&
                (call.payload as { what?: string }).what === 'history'
            )
          )
          .toBe(true)
        const read = (await desktopShell.ipcCalls()).findLast(
          (call) =>
            call.cmd === 'builder_read' && (call.payload as { what?: string }).what === 'history'
        )
        await emitBuilderFrame(page, {
          v: 1,
          type: 'history',
          id: (read?.payload as { readonly id: string }).id,
          entries: [
            {
              id: CHECKPOINT,
              at: '2026-12-18T16:00:00Z',
              text: 'Invoices now have a due date.',
              kind: 'change',
              touchedData: false,
              canGoBack: true,
            },
          ],
        })
        await page.getByTestId(ID.historyEntry).getByTestId(ID.historyGoBack).click()
        await expectSent(desktopShell.ipcCalls, 'builder_restore', { checkpointId: CHECKPOINT })
        await emitBuilderFrame(page, RESTORE_CARD)
        const card = page.getByTestId(ID.confirm)
        await expect(card.getByTestId(ID.confirmLoss)).toContainText('38')
        await expect(card.getByTestId(ID.confirmYes)).toBeInViewport()
      })

      await test.step('APP-DESKTOP-JOURNEYS-CHANGE-MY-MIND-004: asking only for what is missing makes the rest', async () => {
        await openStudio(page, desktopShell.open)
        await page.getByTestId(ID.input).fill('Add a due date to invoices and a calendar of them')
        await page.getByTestId(ID.send).click()
        await emitBuilderFrame(page, {
          v: 1,
          type: 'progress',
          turnId: TURN,
          steps: [{ text: 'Adding a due date to invoices', state: 'doing' }],
        })
        await page.getByTestId(ID.stop).click()
        await expectSent(desktopShell.ipcCalls, 'builder_stop', { turnId: TURN })
        await emitBuilderFrame(page, {
          v: 1,
          type: 'stopped',
          turnId: TURN,
          done: ['Invoices now have a due date.'],
          notDone: [],
        })
        await expect(page.getByTestId(ID.stopped)).toContainText('Invoices now have a due date.')
        await page.getByTestId(ID.input).fill('Add a calendar of invoices by due date')
        await page.getByTestId(ID.send).click()
        await expect
          .poll(async () =>
            (await desktopShell.ipcCalls())
              .filter((call) => call.cmd === 'builder_send')
              .map((call) => (call.payload as { readonly text?: string }).text)
          )
          .toEqual([
            'Add a due date to invoices and a calendar of them',
            'Add a calendar of invoices by due date',
          ])
        await emitBuilderFrame(page, {
          v: 1,
          type: 'progress',
          turnId: AGAIN,
          steps: [{ text: 'Adding a calendar of invoices by due date', state: 'doing' }],
        })
        await expect(page.getByTestId(ID.stop)).toBeVisible()
        await emitBuilderFrame(page, {
          v: 1,
          type: 'change',
          turnId: AGAIN,
          changeId: CHANGE,
          text: 'A calendar shows your invoices by due date.',
          show: { path: '/invoices/calendar' },
          touchedData: false,
        })
        await emitBuilderFrame(page, { v: 1, type: 'done', turnId: AGAIN })
        await expect(page.getByTestId(ID.change)).toContainText('A calendar shows your invoices')
        expect((await desktopShell.ipcCalls()).map((call) => call.cmd)).not.toContain(
          'builder_finish'
        )
        await expect(page.getByTestId(ID.question)).toHaveCount(0)
        await expect(page.getByTestId(ID.stop)).toHaveCount(0)
      })

      await test.step('APP-DESKTOP-JOURNEYS-CHANGE-MY-MIND-005: no changes nothing', async () => {
        await openStudio(page, desktopShell.open)
        await page.getByTestId(ID.input).fill('Remove the phone number from clients')
        await page.getByTestId(ID.send).click()
        await emitBuilderFrame(page, {
          v: 1,
          type: 'confirm',
          turnId: TURN,
          planId: PLAN,
          planHash: PLAN_HASH,
          kind: 'data-loss',
          text: 'This removes the phone number of your 212 clients.',
          losses: [{ what: 'phone numbers', count: 212 }],
          expiresAt: '2099-12-19T10:05:00Z',
        })
        await page.getByTestId(ID.confirm).getByTestId(ID.confirmNo).click()
        await expectSent(desktopShell.ipcCalls, 'builder_decline', { planId: PLAN })
        expect((await desktopShell.ipcCalls()).map((call) => call.cmd)).not.toContain(
          'builder_consent'
        )
      })
    }
  )
})
