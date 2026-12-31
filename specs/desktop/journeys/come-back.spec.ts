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
  CHECKPOINT,
  PANEL_TEST_IDS as ID,
  PLAN,
  PLAN_HASH,
  SCREEN_TEST_IDS as SCREEN,
  STUDIO_WINDOW,
  TURN,
  emitBuilderFrame,
} from '@/specs/helpers/builder-panel'
import type { DesktopIpcCall } from '@/specs/fixtures/desktop-shell'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for coming back the next day: Sovrium opens on the app, says what
 * a request cut short by quitting did, and keeps the person's choices
 *
 * Source: docs/user-stories/as-business-owner/desktop/journeys/come-back.md
 * US: US-DESKTOP-JOURNEYS-COME-BACK
 *
 * Each test opens the window as the native side opens it the next day: the app
 * already in "Your apps" as this window's (`apps_list`), its engine starting.
 * Which windows reopen is the native side's (cargo test, the real-bundle tier).
 */

/** The studio's folder, as the native side knows it and the window must never show. */
const STUDIO_DIR = '/Users/claire/Documents/Sovrium/Atelier Lune'

/** The window of the next day: the studio's engine starting. */
const NEXT_DAY_WINDOW = {
  responses: {
    ...STUDIO_WINDOW.responses,
    shell_snapshot: {
      state: { kind: 'starting' },
      project: {
        dir: STUDIO_DIR,
        configFile: `${STUDIO_DIR}/app.yaml`,
        name: 'Atelier Lune',
        template: null,
        aiWritesSupported: true,
        aiWrites: false,
      },
      engine: null,
    },
  },
} as const

/**
 * The next day's window on an app that was ready before it: the native side keeps the `ready`
 * frame and hands it over when the window asks. `null` is a builder that has sent none yet.
 */
const nextDayWindowAsking = (kept: typeof ATELIER_READY | null) => ({
  responses: { ...NEXT_DAY_WINDOW.responses, builder_ready: kept },
})

/**
 * Yesterday's conversation, as the builder answers `read conversation`: the person's words, the
 * AI's final words and the change card, oldest first. Two entries hold characters a Markdown or
 * HTML drawing would turn into formatting: shown as plain text, they read exactly as written.
 */
const YESTERDAY = [
  {
    at: '2026-12-18T17:02:00Z',
    kind: 'message',
    text: 'Quotes need a deposit of **30%** before we start',
  },
  {
    at: '2026-12-18T17:02:40Z',
    kind: 'answer',
    text: 'Each quote now has an <b>Acompte</b> of 30%, asked when the client signs.',
  },
  { at: '2026-12-18T17:02:41Z', kind: 'change', text: 'Quotes now have a deposit of 30%.' },
] as const

/** Yesterday's change card as the builder answers it today: the deposit, seen on the quotes page. */
const DEPOSIT_CARD = {
  at: '2026-12-18T17:02:41Z',
  kind: 'change',
  text: 'Quotes now have a deposit of 30%.',
  show: { path: '/quotes' },
} as const

/** The same change in History, where the person goes back to before it. */
const DEPOSIT_LINE = {
  id: CHECKPOINT,
  at: DEPOSIT_CARD.at,
  text: DEPOSIT_CARD.text,
  kind: 'change',
  touchedData: false,
  canGoBack: true,
} as const

/**
 * History's confirmation for going back to before yesterday's deposit when nothing was added
 * since: a `restore` card with no loss (DEC-1957 amendment A4). Its `text` is the builder's; the
 * panel draws its own sentence for a card with nothing to lose.
 */
const NOTHING_LOST = {
  v: 1,
  type: 'confirm',
  turnId: TURN,
  planId: PLAN,
  planHash: PLAN_HASH,
  kind: 'restore',
  text: 'Go back to how your app was before this change? The 2 changes made after it go too. No record is lost.',
  losses: [],
  expiresAt: '2099-12-19T10:05:00Z',
} as const

/** The same card as the builder words it for a window in French. */
const RIEN_PERDU = {
  ...NOTHING_LOST,
  text: 'Revenir à ton app telle qu’elle était avant ce changement ? Les 2 changements faits après partent aussi. Aucune fiche n’est perdue.',
} as const

/** Open the studio's window the next day and answer the panel's `read conversation` with `entries`. */
async function openWithConversation(
  page: Page,
  shell: {
    readonly open: (target: 'shell', ipc: typeof NEXT_DAY_WINDOW) => Promise<void>
    readonly ipcCalls: () => Promise<readonly DesktopIpcCall[]>
  },
  entries: ReadonlyArray<Readonly<Record<string, unknown>>>,
  ready: Readonly<Record<string, unknown>> = ATELIER_READY
): Promise<void> {
  const { open, ipcCalls } = shell
  await open('shell', NEXT_DAY_WINDOW)
  await emitBuilderFrame(page, ready)
  const asked = async () =>
    (await ipcCalls()).find(
      (call) =>
        call.cmd === 'builder_read' &&
        (call.payload as { readonly what?: string }).what === 'conversation'
    )
  await expect.poll(async () => (await asked()) !== undefined).toBe(true)
  const read = await asked()
  await emitBuilderFrame(page, {
    v: 1,
    type: 'conversation',
    id: (read?.payload as { readonly id: string }).id,
    entries,
  })
}

/** Open History, answer its read with yesterday's deposit, and choose to go back to before it. */
async function goBackFromHistory(
  page: Page,
  shell: { readonly ipcCalls: () => Promise<readonly DesktopIpcCall[]> }
): Promise<void> {
  const reads = async () =>
    (await shell.ipcCalls()).filter(
      (call) =>
        call.cmd === 'builder_read' &&
        (call.payload as { readonly what?: string }).what === 'history'
    )
  await page.getByTestId(ID.tabHistory).click()
  await expect.poll(async () => (await reads()).length).toBeGreaterThan(0)
  const { id } = (await reads()).at(-1)?.payload as { readonly id: string }
  await emitBuilderFrame(page, { v: 1, type: 'history', id, entries: [DEPOSIT_LINE] })
  const line = page.getByTestId(ID.historyEntry)
  await expect(line).toContainText(DEPOSIT_LINE.text)
  await line.getByTestId(ID.historyGoBack).click()
}

test.describe('US-DESKTOP-JOURNEYS-COME-BACK: the next day', () => {
  test(
    'APP-DESKTOP-JOURNEYS-COME-BACK-001: should open straight on the app, even one that was ready before the window, never on Welcome or the AI choice, and show no folder',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      const asked = async () => (await desktopShell.ipcCalls()).map((call) => call.cmd)
      // GIVEN: Sovrium opened the next day on the studio, its engine starting
      await desktopShell.open('shell', NEXT_DAY_WINDOW)

      // WHEN: the window shows, before and after the app is ready
      await expect
        .poll(async () => (await desktopShell.ipcCalls()).some((call) => call.cmd === 'apps_list'))
        .toBe(true)

      // THEN: neither Welcome nor the AI choice shows, and no folder path is written
      await expect(page.getByTestId(SCREEN.welcome)).toHaveCount(0)
      await expect(page.getByTestId(SCREEN.aiChoice)).toHaveCount(0)
      await expect(page.locator('body')).not.toContainText(STUDIO_DIR)

      // WHEN: the studio's builder is ready
      await emitBuilderFrame(page, ATELIER_READY)

      // THEN: the panel shows the studio, Chat open, the message box ready
      await expect(page.getByTestId(ID.panel)).toBeVisible()
      await expect(page.getByTestId(ID.appName)).toContainText('Atelier Lune')
      await expect(page.getByTestId(ID.input)).toBeEditable()
      await expect(page.getByTestId(SCREEN.welcome)).toHaveCount(0)

      // GIVEN: an app that was ready before its window listened, so no event reaches the window
      // WHEN: the window opens
      await desktopShell.open('shell', nextDayWindowAsking(ATELIER_READY))

      // THEN: it shows the studio's panel all the same, the message box ready
      await expect(page.getByTestId(ID.appName)).toContainText('Atelier Lune')
      await expect(page.getByTestId(ID.input)).toBeEditable()
      await expect(page.locator('#shell')).toBeHidden()
      await expect(page.getByTestId(SCREEN.welcome)).toHaveCount(0)

      // GIVEN: the same window, its app not ready yet (the control)
      await desktopShell.open('shell', nextDayWindowAsking(null))

      // WHEN: it asks whether the app was ready before it, is told no, and has finished opening
      //       (a pending import is the last thing it asks about)
      await expect.poll(asked).toEqual(expect.arrayContaining(['builder_ready', 'bundle_pending']))

      // THEN: it does not claim the app is there, and shows it once it is ready
      await expect(page.locator('#shell')).toBeVisible()
      await expect(page.getByTestId(ID.panel)).toHaveCount(0)
      await emitBuilderFrame(page, ATELIER_READY)
      await expect(page.getByTestId(ID.appName)).toContainText('Atelier Lune')
    }
  )

  test(
    'APP-DESKTOP-JOURNEYS-COME-BACK-002: should say what a request running at quit did, name nothing as not done, offer neither to go back nor to finish it, the box free',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: Sovrium quit yesterday while a request was running
      await desktopShell.open('shell', NEXT_DAY_WINDOW)
      await emitBuilderFrame(page, ATELIER_READY)

      // WHEN: the builder starts and reports that request as stopped
      await emitBuilderFrame(page, {
        v: 1,
        type: 'stopped',
        turnId: TURN,
        done: ['Invoices now have a due date.'],
        notDone: ['A calendar of invoices by due date'],
      })

      // THEN: the chat says it stopped and what was kept, and names nothing as not done
      const stopped = page.getByTestId(ID.stopped)
      await expect(stopped).toContainText('Stopped. Invoices now have a due date.')
      await expect(stopped).not.toContainText('A calendar of invoices by due date')
      // AND: it does not say the request is in the box, which this window never held
      await expect(stopped).not.toContainText('message box')
      // AND: offers neither to go back nor to finish it, and the box is free
      await expect(stopped.getByRole('button')).toHaveCount(0)
      await expect(page.getByTestId(ID.stop)).toHaveCount(0)
      await expect(page.getByTestId(ID.input)).toBeEditable()
    }
  )

  test.describe('on a French computer', () => {
    test.use({ locale: 'fr-FR' })

    test(
      'APP-DESKTOP-JOURNEYS-COME-BACK-003: should keep the language the person chose in Settings the next day',
      { tag: ['@spec', '@domain:desktop'] },
      async ({ desktopShell, page }) => {
        // GIVEN: on a French computer, the person chose English in Settings yesterday
        await desktopShell.open('shell', {
          responses: { ...NEXT_DAY_WINDOW.responses, settings_write: null },
        })
        await emitBuilderFrame(page, { ...ATELIER_READY, locale: 'fr' })
        await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
        await page.getByTestId(SCREEN.openSettings).click()
        await page.getByTestId('settings-language').selectOption('en')
        await expect(page.locator('html')).toHaveAttribute('lang', 'en')
        const written = (await desktopShell.ipcCalls())
          .filter((call) => call.cmd === 'settings_write')
          .reduce<Record<string, unknown>>(
            (kept, call) => ({ ...kept, ...((call.payload as { patch?: object }).patch ?? {}) }),
            {}
          )

        // WHEN: Sovrium opens again today, its settings as they were written
        await desktopShell.open('shell', {
          responses: {
            ...NEXT_DAY_WINDOW.responses,
            settings_read: { ...NEXT_DAY_WINDOW.responses.settings_read, ...written },
          },
        })
        await emitBuilderFrame(page, { ...ATELIER_READY, locale: 'fr' })

        // THEN: the window is in English, as the person chose
        await expect(page.getByTestId(ID.panel)).toBeVisible()
        await expect(page.locator('html')).toHaveAttribute('lang', 'en')
      }
    )
  })

  test(
    "APP-DESKTOP-JOURNEYS-COME-BACK-007: should show yesterday's conversation again as plain text when the window opens, and nothing for an app with none",
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: yesterday the person asked the studio's AI for a deposit on quotes; their words
      //        and the AI's answer hold characters that read as markup
      await desktopShell.open('shell', NEXT_DAY_WINDOW)

      // WHEN: the studio's window opens today and its builder is ready
      await emitBuilderFrame(page, ATELIER_READY)

      // THEN: the panel asks the builder for the app's previous conversation
      await expect
        .poll(async () =>
          (await desktopShell.ipcCalls())
            .filter((call) => call.cmd === 'builder_read')
            .map((call) => (call.payload as { readonly what?: string }).what)
        )
        .toContain('conversation')
      const read = (await desktopShell.ipcCalls()).find(
        (call) =>
          call.cmd === 'builder_read' &&
          (call.payload as { readonly what?: string }).what === 'conversation'
      )
      await emitBuilderFrame(page, {
        v: 1,
        type: 'conversation',
        id: (read?.payload as { readonly id: string }).id,
        entries: YESTERDAY,
      })

      // THEN: the chat shows the person's words, the AI's answer and the change, oldest first
      const log = page.getByRole('log')
      for (const entry of YESTERDAY) await expect(log).toContainText(entry.text)
      const shown = await log.innerText()
      const order = YESTERDAY.map((entry) => shown.indexOf(entry.text))
      expect(order).toEqual([...order].sort((a, b) => a - b))
      await expect(page.getByTestId(ID.change)).toContainText(YESTERDAY[2].text)
      // AND: as plain text: the markup in the entries shows as typed, and none of it is drawn
      await expect(log.locator('b, strong, em, i')).toHaveCount(0)

      // GIVEN: an app with no conversation yet, its window opened again
      await desktopShell.open('shell', NEXT_DAY_WINDOW)
      await emitBuilderFrame(page, ATELIER_READY)
      await expect
        .poll(async () =>
          (await desktopShell.ipcCalls()).some(
            (call) =>
              call.cmd === 'builder_read' &&
              (call.payload as { readonly what?: string }).what === 'conversation'
          )
        )
        .toBe(true)
      const empty = (await desktopShell.ipcCalls()).find(
        (call) =>
          call.cmd === 'builder_read' &&
          (call.payload as { readonly what?: string }).what === 'conversation'
      )
      const before = await page.getByRole('log').innerText()

      // WHEN: the builder answers an empty conversation
      await emitBuilderFrame(page, {
        v: 1,
        type: 'conversation',
        id: (empty?.payload as { readonly id: string }).id,
        entries: [],
      })

      // THEN: the chat draws nothing more than it showed before the answer
      await expect(page.getByRole('log')).toHaveText(before, { useInnerText: true })
      await expect(page.getByTestId(ID.change)).toHaveCount(0)
      await expect(page.getByTestId(ID.input)).toBeEditable()
    }
  )

  test(
    "APP-DESKTOP-JOURNEYS-COME-BACK-008: should open the page where yesterday's change is seen when the person chooses Show me on its card",
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: yesterday the studio's quotes got a deposit, seen on the quotes page
      await openWithConversation(page, desktopShell, [...YESTERDAY.slice(0, 2), DEPOSIT_CARD])
      const card = page.getByTestId(ID.change)
      await expect(card).toContainText(DEPOSIT_CARD.text)

      // WHEN: the person chooses Show me on yesterday's card
      await card.getByTestId(ID.changeShow).click()

      // THEN: the app on the right is asked to open the quotes page
      await expect
        .poll(
          async () =>
            (await desktopShell.ipcCalls()).find((call) => call.cmd === 'app_pane_show')?.payload
        )
        .toMatchObject({ path: '/quotes' })
    }
  )

  test(
    "APP-DESKTOP-JOURNEYS-COME-BACK-009: should go back to before yesterday's change through History's confirmation, and change nothing before the yes",
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: yesterday's deposit, whose card offers Show me and no way back
      await openWithConversation(page, desktopShell, [DEPOSIT_CARD])
      await expect(page.getByTestId(ID.change).getByRole('button')).toHaveCount(1)

      // WHEN: the person opens History and chooses to go back to before it
      await goBackFromHistory(page, desktopShell)

      // THEN: the builder is asked to go back to before that change
      await expect
        .poll(
          async () =>
            (await desktopShell.ipcCalls()).find((call) => call.cmd === 'builder_restore')?.payload
        )
        .toMatchObject({ checkpointId: CHECKPOINT })

      // WHEN: the builder answers with History's confirmation, counting what would change
      await emitBuilderFrame(page, {
        v: 1,
        type: 'confirm',
        turnId: TURN,
        planId: PLAN,
        planHash: PLAN_HASH,
        kind: 'restore',
        text: 'Going back removes the deposit from your 14 quotes.',
        losses: [{ what: 'quotes losing their deposit', count: 14 }],
        expiresAt: '2099-12-19T10:05:00Z',
      })

      // THEN: the card counts the 14 quotes, and nothing is confirmed before the person's yes
      const confirm = page.getByTestId(ID.confirm)
      await expect(confirm.getByTestId(ID.confirmLoss)).toContainText('14')
      expect((await desktopShell.ipcCalls()).map((call) => call.cmd)).not.toContain(
        'builder_consent'
      )
    }
  )

  test(
    'APP-DESKTOP-JOURNEYS-COME-BACK-012: should ask in one sentence, with Go back and Keep it as it is, before going back to before a change when nothing would be lost',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: yesterday's deposit, nothing added since
      await openWithConversation(page, desktopShell, [DEPOSIT_CARD])

      // WHEN: the person goes back to before it from History, and the builder asks with nothing to lose
      await goBackFromHistory(page, desktopShell)
      await expect
        .poll(
          async () =>
            (await desktopShell.ipcCalls()).find((call) => call.cmd === 'builder_restore')?.payload
        )
        .toMatchObject({ checkpointId: CHECKPOINT })
      await emitBuilderFrame(page, NOTHING_LOST)

      // THEN: one sentence says nothing they added will be lost, with no list of what is at stake
      const confirm = page.getByTestId(ID.confirm)
      await expect(confirm).toContainText(NOTHING_LOST.text)
      await expect(confirm.getByTestId(ID.confirmLoss)).toHaveCount(0)
      await expect(confirm).not.toContainText('What is at stake')
      // AND: its two buttons read Go back and Keep it as it is
      await expect(confirm.getByTestId(ID.confirmYes)).toHaveText('Go back')
      await expect(confirm.getByTestId(ID.confirmNo)).toHaveText('Keep it as it is')
      // AND: nothing is confirmed before the yes
      expect((await desktopShell.ipcCalls()).map((call) => call.cmd)).not.toContain(
        'builder_consent'
      )

      // WHEN: the person says Go back
      await confirm.getByTestId(ID.confirmYes).click()

      // THEN: the builder receives that yes for that plan only
      await expect
        .poll(
          async () =>
            (await desktopShell.ipcCalls()).find((call) => call.cmd === 'builder_consent')?.payload
        )
        .toMatchObject({ planId: PLAN, planHash: PLAN_HASH })

      // WHEN: the same card is asked in a window in French
      await openWithConversation(page, desktopShell, [DEPOSIT_CARD], {
        ...ATELIER_READY,
        locale: 'fr',
      })
      await goBackFromHistory(page, desktopShell)
      await emitBuilderFrame(page, RIEN_PERDU)

      // THEN: it reads in French, with Revenir and Garder tel quel
      const carte = page.getByTestId(ID.confirm)
      await expect(carte).toContainText(RIEN_PERDU.text)
      await expect(carte.getByTestId(ID.confirmYes)).toHaveText('Revenir')
      await expect(carte.getByTestId(ID.confirmNo)).toHaveText('Garder tel quel')
    }
  )

  test(
    'APP-DESKTOP-JOURNEYS-COME-BACK-REGRESSION: the next day, the app opens, the request cut short is listed and the language kept',
    { tag: ['@regression', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      await test.step('APP-DESKTOP-JOURNEYS-COME-BACK-001: straight on the app, even one ready before the window, no folder shown', async () => {
        await desktopShell.open('shell', NEXT_DAY_WINDOW)
        await expect
          .poll(async () =>
            (await desktopShell.ipcCalls()).some((call) => call.cmd === 'apps_list')
          )
          .toBe(true)
        await expect(page.getByTestId(SCREEN.welcome)).toHaveCount(0)
        await expect(page.getByTestId(SCREEN.aiChoice)).toHaveCount(0)
        await expect(page.locator('body')).not.toContainText(STUDIO_DIR)
        await emitBuilderFrame(page, ATELIER_READY)
        await expect(page.getByTestId(ID.panel)).toBeVisible()
        await expect(page.getByTestId(ID.appName)).toContainText('Atelier Lune')
        await expect(page.getByTestId(ID.input)).toBeEditable()
        await expect(page.getByTestId(SCREEN.welcome)).toHaveCount(0)
        await desktopShell.open('shell', nextDayWindowAsking(ATELIER_READY))
        await expect(page.getByTestId(ID.appName)).toContainText('Atelier Lune')
        await expect(page.getByTestId(ID.input)).toBeEditable()
        await expect(page.locator('#shell')).toBeHidden()
        await desktopShell.open('shell', nextDayWindowAsking(null))
        await expect
          .poll(async () => (await desktopShell.ipcCalls()).map((call) => call.cmd))
          .toEqual(expect.arrayContaining(['builder_ready', 'bundle_pending']))
        await expect(page.locator('#shell')).toBeVisible()
        await expect(page.getByTestId(ID.panel)).toHaveCount(0)
      })

      await test.step("APP-DESKTOP-JOURNEYS-COME-BACK-007: yesterday's conversation, as plain text", async () => {
        await desktopShell.open('shell', NEXT_DAY_WINDOW)
        await emitBuilderFrame(page, ATELIER_READY)
        const conversationRead = async () =>
          (await desktopShell.ipcCalls())
            .filter(
              (call) =>
                call.cmd === 'builder_read' &&
                (call.payload as { readonly what?: string }).what === 'conversation'
            )
            .at(-1)
        await expect.poll(async () => (await conversationRead()) !== undefined).toBe(true)
        await emitBuilderFrame(page, {
          v: 1,
          type: 'conversation',
          id: ((await conversationRead())?.payload as { readonly id: string }).id,
          entries: YESTERDAY,
        })
        const log = page.getByRole('log')
        for (const entry of YESTERDAY) await expect(log).toContainText(entry.text)
        const shown = await log.innerText()
        const order = YESTERDAY.map((entry) => shown.indexOf(entry.text))
        expect(order).toEqual([...order].sort((a, b) => a - b))
        await expect(page.getByTestId(ID.change)).toContainText(YESTERDAY[2].text)
        await expect(log.locator('b, strong, em, i')).toHaveCount(0)
        await desktopShell.open('shell', NEXT_DAY_WINDOW)
        await emitBuilderFrame(page, ATELIER_READY)
        await expect.poll(async () => (await conversationRead()) !== undefined).toBe(true)
        const before = await page.getByRole('log').innerText()
        await emitBuilderFrame(page, {
          v: 1,
          type: 'conversation',
          id: ((await conversationRead())?.payload as { readonly id: string }).id,
          entries: [],
        })
        await expect(page.getByRole('log')).toHaveText(before, { useInnerText: true })
        await expect(page.getByTestId(ID.change)).toHaveCount(0)
        await expect(page.getByTestId(ID.input)).toBeEditable()
      })

      await test.step('APP-DESKTOP-JOURNEYS-COME-BACK-002: the request cut short at quit is listed, nothing named as not done', async () => {
        await desktopShell.open('shell', NEXT_DAY_WINDOW)
        await emitBuilderFrame(page, ATELIER_READY)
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
        await expect(stopped).not.toContainText('message box')
        await expect(stopped.getByRole('button')).toHaveCount(0)
        await expect(page.getByTestId(ID.stop)).toHaveCount(0)
        await expect(page.getByTestId(ID.input)).toBeEditable()
      })

      await test.step('APP-DESKTOP-JOURNEYS-COME-BACK-003: the language chosen in Settings, kept', async () => {
        await desktopShell.open('shell', {
          responses: { ...NEXT_DAY_WINDOW.responses, settings_write: null },
        })
        await emitBuilderFrame(page, { ...ATELIER_READY, locale: 'fr' })
        await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
        await page.getByTestId(SCREEN.openSettings).click()
        await page.getByTestId('settings-language').selectOption('en')
        const written = (await desktopShell.ipcCalls())
          .filter((call) => call.cmd === 'settings_write')
          .reduce<Record<string, unknown>>(
            (kept, call) => ({ ...kept, ...((call.payload as { patch?: object }).patch ?? {}) }),
            {}
          )
        await desktopShell.open('shell', {
          responses: {
            ...NEXT_DAY_WINDOW.responses,
            settings_read: { ...NEXT_DAY_WINDOW.responses.settings_read, ...written },
          },
        })
        await emitBuilderFrame(page, { ...ATELIER_READY, locale: 'fr' })
        await expect(page.getByTestId(ID.panel)).toBeVisible()
        await expect(page.locator('html')).toHaveAttribute('lang', 'en')
      })

      await test.step('APP-DESKTOP-JOURNEYS-COME-BACK-008: Show me on yesterday’s card opens its page', async () => {
        await openWithConversation(page, desktopShell, [DEPOSIT_CARD])
        const card = page.getByTestId(ID.change)
        await expect(card).toContainText(DEPOSIT_CARD.text)
        await card.getByTestId(ID.changeShow).click()
        await expect
          .poll(
            async () =>
              (await desktopShell.ipcCalls()).find((call) => call.cmd === 'app_pane_show')?.payload
          )
          .toMatchObject({ path: '/quotes' })
      })

      await test.step('APP-DESKTOP-JOURNEYS-COME-BACK-009: going back to before it asks History’s confirmation', async () => {
        await openWithConversation(page, desktopShell, [DEPOSIT_CARD])
        await goBackFromHistory(page, desktopShell)
        await expect
          .poll(
            async () =>
              (await desktopShell.ipcCalls()).find((call) => call.cmd === 'builder_restore')
                ?.payload
          )
          .toMatchObject({ checkpointId: CHECKPOINT })
        const commands = (await desktopShell.ipcCalls()).map((call) => call.cmd)
        expect(commands).not.toContain('builder_consent')
      })

      await test.step('APP-DESKTOP-JOURNEYS-COME-BACK-012: going back with nothing to lose asks in one sentence', async () => {
        await openWithConversation(page, desktopShell, [DEPOSIT_CARD])
        await goBackFromHistory(page, desktopShell)
        await expect
          .poll(
            async () =>
              (await desktopShell.ipcCalls()).find((call) => call.cmd === 'builder_restore')
                ?.payload
          )
          .toMatchObject({ checkpointId: CHECKPOINT })
        await emitBuilderFrame(page, NOTHING_LOST)
        const confirm = page.getByTestId(ID.confirm)
        await expect(confirm).toContainText(NOTHING_LOST.text)
        await expect(confirm.getByTestId(ID.confirmLoss)).toHaveCount(0)
        await expect(confirm).not.toContainText('What is at stake')
        await expect(confirm.getByTestId(ID.confirmYes)).toHaveText('Go back')
        await expect(confirm.getByTestId(ID.confirmNo)).toHaveText('Keep it as it is')
        expect((await desktopShell.ipcCalls()).map((call) => call.cmd)).not.toContain(
          'builder_consent'
        )
        await confirm.getByTestId(ID.confirmYes).click()
        await expect
          .poll(
            async () =>
              (await desktopShell.ipcCalls()).find((call) => call.cmd === 'builder_consent')
                ?.payload
          )
          .toMatchObject({ planId: PLAN, planHash: PLAN_HASH })
        await openWithConversation(page, desktopShell, [DEPOSIT_CARD], {
          ...ATELIER_READY,
          locale: 'fr',
        })
        await goBackFromHistory(page, desktopShell)
        await emitBuilderFrame(page, RIEN_PERDU)
        const carte = page.getByTestId(ID.confirm)
        await expect(carte).toContainText(RIEN_PERDU.text)
        await expect(carte.getByTestId(ID.confirmYes)).toHaveText('Revenir')
        await expect(carte.getByTestId(ID.confirmNo)).toHaveText('Garder tel quel')
      })
    }
  )
})
