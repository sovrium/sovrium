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
  FIRST_LAUNCH,
  LOCAL_CHOICE,
  PANEL_TEST_IDS as ID,
  SCREEN_TEST_IDS as SCREEN,
  commandsOf,
  emitBuilderFrame,
  emitShellEvent,
} from '@/specs/helpers/builder-panel'
import { START_TEST_IDS as START, holdAnswer } from '@/specs/helpers/desktop-journeys'
import { startAppsByNeed } from '@/specs/helpers/desktop-start-apps'
import type { StartLocale } from '@/specs/helpers/desktop-start-apps'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for starting from a tool used today
 *
 * Source: docs/user-stories/as-business-owner/desktop/start-project.md
 * US: US-DESKTOP-START-PROJECT-001
 *
 * The window's front end runs in the desktop shell harness with its IPC mocked;
 * the list of tools is what the native side answers (`start_tools_list`), and
 * the list of apps comes from the shipped catalogue. The import itself is the engine's
 * (`sovrium init --from`, `sovrium import fetch`).
 */

/** A first launch whose native side knows the tools it can read and the ready-made apps. */
const LAUNCH_WITH_CATALOGUE = {
  responses: {
    ...FIRST_LAUNCH.responses,
    start_tools_list: [
      // DEC-1957 point 5: a tool offers the export file only where the import reads one, and
      // the access token with the ID of what to bring over only where it can fetch it.
      {
        id: 'google-sheets',
        name: 'Google Sheets',
        bringsOver: 'Sheets and their rows',
        exportFile: true,
        connect: true,
        sourceHint: 'You find it in the address of your spreadsheet.',
      },
      {
        id: 'typeform',
        name: 'Typeform',
        bringsOver: 'Forms and their answers',
        exportFile: true,
        connect: true,
        sourceHint: 'You find it in the address of your form.',
      },
      {
        id: 'airtable',
        name: 'Airtable',
        bringsOver: 'Tables, records and forms',
        exportFile: false,
        connect: true,
        sourceHint: 'You find it in the address of your base.',
      },
    ],
    start_ready_list: startAppsByNeed(),
  },
} as const

/** The same launch, with the local model already kept, so the door goes straight to the import. */
const TOOL_READY = {
  responses: {
    ...LAUNCH_WITH_CATALOGUE.responses,
    ai_choice_read: LOCAL_CHOICE,
    start_tool_file: { chosen: true },
    app_create: {
      id: 'cabinet-roux',
      report: {
        cameAcross: [
          { what: 'Clients', count: 148 },
          { what: 'Missions', count: 312 },
        ],
        left: [{ what: 'The Gantt view', why: 'Sovrium has no Gantt view yet' }],
      },
    },
  },
} as const

/**
 * The same, with the import still running: `app_create` is left unanswered
 * (`pending`) while the progress arrives.
 */
const TOOL_IMPORTING = {
  responses: {
    ...LAUNCH_WITH_CATALOGUE.responses,
    ai_choice_read: LOCAL_CHOICE,
    start_tool_file: { chosen: true },
  },
  pending: ['app_create'],
}

/** The same finished import, where everything came across. */
const NOTHING_LEFT_BEHIND = {
  responses: {
    ...TOOL_READY.responses,
    app_create: {
      ...TOOL_READY.responses.app_create,
      report: { cameAcross: [{ what: 'Clients', count: 148 }], left: [] },
    },
  },
}

/**
 * The app the import made is running and asks for its owner's account, and its builder is ready.
 * The window takes the app's name then: the sign that the word was heard, whatever it shows.
 */
async function importedAppIsReady(page: Page, locale: StartLocale = 'en'): Promise<void> {
  await emitShellEvent(page, 'pane:sign-in', { state: 'first-account' })
  const app = { name: 'Cabinet Roux', logo: null }
  await emitBuilderFrame(page, { ...ATELIER_READY, app, locale })
  await expect(page).toHaveTitle('Cabinet Roux')
}

/**
 * The same finished import, whose app keeps records on a page apart: `path` is the page to open,
 * `all` says whether every record brought in is on such pages, or only those the app had no place for.
 */
const keptApart = (path: string, all: boolean) => ({
  responses: {
    ...TOOL_READY.responses,
    app_create: { ...TOOL_READY.responses.app_create, next: { records: { path, all } } },
  },
})

/** The import made and its report read, the app opened, its owner's account not made yet. */
async function openImportedApp(page: Page, locale: StartLocale = 'en'): Promise<void> {
  await chooseSheetsExport(page)
  await page.getByTestId(START.toolStart).click()
  await expect(page.getByTestId(START.report)).toContainText('148')
  await importedAppIsReady(page, locale)
  await page.getByTestId(START.openApp).click()
  await expect(page.getByTestId(START.accountWhy)).toBeVisible()
}

/** Welcome, the tool door, Google Sheets, its downloaded file chosen. */
async function chooseSheetsExport(page: Page): Promise<void> {
  await page.getByTestId(SCREEN.welcome).locator('[data-door="tool"]').click()
  await page.getByTestId(START.tool).filter({ hasText: 'Google Sheets' }).click()
  await page.getByTestId(START.toolExportFile).click()
}

test.describe('US-DESKTOP-START-PROJECT-001: Start from a tool I use today', () => {
  test(
    'APP-DESKTOP-START-PROJECT-003: should list the tools Sovrium can read by name, each saying what comes across',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: Welcome on a first launch
      await desktopShell.open('shell', LAUNCH_WITH_CATALOGUE)
      await expect(page.getByTestId(SCREEN.welcome)).toBeVisible()

      // WHEN: the person chooses to start from a tool they use today
      await page.getByTestId(SCREEN.welcome).locator('[data-door="tool"]').click()

      // THEN: the tools are listed by name, each saying plainly what comes across
      const tools = page.getByTestId(START.toolList).getByTestId(START.tool)
      await expect(tools).toHaveCount(3)
      await expect(tools.filter({ hasText: 'Google Sheets' })).toContainText(
        'Sheets and their rows'
      )
      await expect(tools.filter({ hasText: 'Airtable' })).toContainText('Tables, records and forms')
      await expect(tools.filter({ hasText: 'Typeform' })).toContainText('Forms and their answers')
    }
  )

  test(
    'APP-DESKTOP-START-PROJECT-004: should offer the export file first, and ask for the access token and the ID of what to bring over only to connect instead',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the list of tools
      await desktopShell.open('shell', LAUNCH_WITH_CATALOGUE)
      await page.getByTestId(SCREEN.welcome).locator('[data-door="tool"]').click()

      // WHEN: the person picks Google Sheets, whose downloaded file Sovrium reads
      await page.getByTestId(START.tool).filter({ hasText: 'Google Sheets' }).click()

      // THEN: the file is offered first, and nothing is asked to connect
      await expect(page.getByTestId(START.toolExportFile)).toBeVisible()
      await expect(page.getByTestId(START.toolToken)).toHaveCount(0)
      await expect(page.getByTestId(START.toolSourceId)).toHaveCount(0)

      // WHEN: the person chooses to connect instead
      await page.getByTestId(START.toolConnect).click()

      // THEN: only then are the access token and the ID of what to bring over asked, saying where
      //       that ID is found
      await expect(page.getByTestId(START.toolToken)).toBeVisible()
      await expect(page.getByTestId(START.toolSourceId)).toBeVisible()
      await expect(page.getByText('The ID of what to bring over')).toBeVisible()
      await expect(page.getByText('You find it in the address of your spreadsheet.')).toBeVisible()
      expect(commandsOf(await desktopShell.ipcCalls())).not.toContain('app_create')
    }
  )

  test(
    'APP-DESKTOP-START-PROJECT-018: should ask a tool read only by connecting for its access token and the ID of what to bring over at once, with no export file',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the list of tools
      await desktopShell.open('shell', LAUNCH_WITH_CATALOGUE)
      await page.getByTestId(SCREEN.welcome).locator('[data-door="tool"]').click()
      // POSITIVE CONTROL: the tools are listed, Airtable among them
      await expect(page.getByTestId(START.toolList).getByTestId(START.tool)).toHaveCount(3)

      // WHEN: the person picks Airtable, which Sovrium reads only by connecting
      await page.getByTestId(START.tool).filter({ hasText: 'Airtable' }).click()

      // THEN: no export file is offered, and the token and the ID are asked at once
      await expect(page.getByTestId(START.toolToken)).toBeVisible()
      await expect(page.getByTestId(START.toolSourceId)).toBeVisible()
      await expect(page.getByTestId(START.toolExportFile)).toHaveCount(0)
      // AND: it says where that ID is found, for a base
      await expect(page.getByText('The ID of what to bring over')).toBeVisible()
      await expect(page.getByText('You find it in the address of your base.')).toBeVisible()
      expect(commandsOf(await desktopShell.ipcCalls())).not.toContain('app_create')
    }
  )

  test(
    'APP-DESKTOP-START-PROJECT-008: should show the import in plain words as it runs, and cancel it without leaving a half-made app',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: Google Sheets' downloaded file chosen, the import started
      await desktopShell.open('shell', TOOL_IMPORTING)
      await chooseSheetsExport(page)
      await page.getByTestId(START.toolStart).click()

      // WHEN: Sovrium is bringing the records over
      await emitShellEvent(page, 'start:progress', {
        phase: 'bringing',
        tables: 2,
        records: 148,
        forms: 1,
      })

      // THEN: the progress says so in plain words, with the counts known so far
      const progress = page.getByTestId(START.progress)
      await expect(progress).toContainText('148')
      await expect(progress).not.toContainText(/bringing|phase|json/i)

      // WHEN: the person cancels
      await page.getByTestId(START.cancel).click()

      // THEN: the import is stopped, and Welcome shows again with no app made
      await expect
        .poll(async () => commandsOf(await desktopShell.ipcCalls()))
        .toContain('start_cancel')
      await expect(page.getByTestId(SCREEN.welcome)).toBeVisible()
    }
  )

  test(
    'APP-DESKTOP-START-PROJECT-009: should report in plain words what came across and what did not, and why',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: Google Sheets' downloaded file chosen
      await desktopShell.open('shell', TOOL_READY)
      await chooseSheetsExport(page)

      // WHEN: the person starts the import and it finishes
      await page.getByTestId(START.toolStart).click()

      // THEN: the app is made from that file, through the tool door
      await expect
        .poll(
          async () =>
            (await desktopShell.ipcCalls()).find((call) => call.cmd === 'app_create')?.payload
        )
        .toEqual({ door: 'tool', tool: 'google-sheets', source: 'file' })
      // AND: the report says what came across, with counts, and what did not, with why
      const report = page.getByTestId(START.report)
      await expect(report.getByTestId(START.reportCame)).toContainText(['Clients', 'Missions'])
      await expect(report.getByTestId(START.reportCame).first()).toContainText('148')
      await expect(report.getByTestId(START.reportLeft)).toContainText(
        'Sovrium has no Gantt view yet'
      )
    }
  )

  test(
    'APP-DESKTOP-START-PROJECT-010: should send an access token once with the ID of what to bring over, empty the field, and keep no copy of it',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      const token = 'patEXAMPLE.cabinet-roux-not-a-real-token'
      const baseId = 'appQ3cR0ux7Kd2vLm'
      // GIVEN: Airtable, read by connecting, its access token and its base's ID given
      await desktopShell.open('shell', TOOL_READY)
      await page.getByTestId(SCREEN.welcome).locator('[data-door="tool"]').click()
      await page.getByTestId(START.tool).filter({ hasText: 'Airtable' }).click()
      await page.getByTestId(START.toolToken).fill(token)
      await page.getByTestId(START.toolSourceId).fill(baseId)

      // WHEN: the person starts the import
      await page.getByTestId(START.toolStart).click()

      // THEN: the token goes to Sovrium once, inside the import
      await expect
        .poll(async () =>
          (await desktopShell.ipcCalls()).filter((call) =>
            JSON.stringify(call.payload).includes(token)
          )
        )
        .toHaveLength(1)
      const calls = await desktopShell.ipcCalls()
      expect(calls.find((call) => call.cmd === 'app_create')?.payload).toEqual({
        door: 'tool',
        tool: 'airtable',
        source: 'token',
        token,
        sourceId: baseId,
      })
      // AND: the field holds it no more, and no builder message or storage carries it
      await expect(page.getByTestId(START.toolToken)).toHaveCount(0)
      expect(
        calls.filter(
          (call) => call.cmd.startsWith('builder_') && JSON.stringify(call.payload).includes(token)
        )
      ).toEqual([])
      const kept = await page.evaluate(
        () => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage })
      )
      expect(kept).not.toContain(token)
    }
  )

  test(
    'APP-DESKTOP-START-PROJECT-033: should keep the report of a finished import in the window once the new app is ready, until the person opens the app',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      const report = page.getByTestId(START.report)
      const panel = page.getByTestId(ID.panel)

      // GIVEN: a finished import, its report on screen
      await desktopShell.open('shell', TOOL_READY)
      await chooseSheetsExport(page)
      await page.getByTestId(START.toolStart).click()
      await expect(report).toContainText('148')

      // WHEN: the new app is ready
      await importedAppIsReady(page)

      // THEN: the report is still there to be read, whole, and the conversation has not taken its place
      await expect(report).toContainText('148')
      await expect(report.getByTestId(START.reportLeft)).toContainText(
        'Sovrium has no Gantt view yet'
      )
      await expect(panel).toHaveCount(0)

      // WHEN: the person opens their app
      await page.getByTestId(START.openApp).click()

      // THEN: the conversation shows, saying why the account is asked, and the report is gone
      await expect(panel).toBeVisible()
      await expect(page.getByTestId(START.accountWhy)).toBeVisible()
      await expect(report).toHaveCount(0)

      // GIVEN: an import that left nothing behind
      await desktopShell.open('shell', NOTHING_LEFT_BEHIND)
      await chooseSheetsExport(page)
      await page.getByTestId(START.toolStart).click()
      await expect(report).toContainText('148')
      await expect(report.getByTestId(START.reportLeft)).toHaveCount(0)

      // WHEN: the new app is ready
      await importedAppIsReady(page)

      // THEN: the report stays all the same, until the person opens their app
      await expect(report).toContainText('148')
      await expect(panel).toHaveCount(0)
      await page.getByTestId(START.openApp).click()
      await expect(panel).toBeVisible()
      await expect(report).toHaveCount(0)
    }
  )

  test(
    'APP-DESKTOP-START-PROJECT-034: should show the report whichever comes first, the new app ready or the end of the import, and open the app on one press',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      const report = page.getByTestId(START.report)
      const panel = page.getByTestId(ID.panel)

      // GIVEN: an import that has not ended yet
      await desktopShell.open('shell', TOOL_READY)
      const importEnds = await holdAnswer(page, 'app_create')
      await chooseSheetsExport(page)
      await page.getByTestId(START.toolStart).click()
      await expect(page.getByTestId(START.progress)).toBeVisible()

      // WHEN: the new app is ready before the import says what came across
      await importedAppIsReady(page)

      // THEN: the window still shows the import, not the conversation
      await expect(page.getByTestId(START.progress)).toBeVisible()
      await expect(panel).toHaveCount(0)

      // WHEN: the import ends
      await importEnds(TOOL_READY.responses.app_create)

      // THEN: its report shows, and one press opens the app
      await expect(report).toContainText('148')
      await expect(panel).toHaveCount(0)
      await page.getByTestId(START.openApp).click()
      await expect(panel).toBeVisible()
      await expect(report).toHaveCount(0)

      // GIVEN: a report on screen while the new app is not ready yet
      await desktopShell.open('shell', TOOL_READY)
      await chooseSheetsExport(page)
      await page.getByTestId(START.toolStart).click()
      await expect(report).toContainText('148')

      // WHEN: the person opens their app, and it is ready only after
      await page.getByTestId(START.openApp).click()
      await expect(page.getByTestId(SCREEN.welcome)).toHaveCount(0)
      await importedAppIsReady(page)

      // THEN: the conversation shows with no second press
      await expect(panel).toBeVisible()
      await expect(report).toHaveCount(0)
    }
  )

  test(
    "APP-DESKTOP-START-PROJECT-035: should say where the records brought in are and open their page in one press, once the owner's account is made",
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      const next = page.getByTestId(START.next)
      const signedIn = (): Promise<void> => emitShellEvent(page, 'pane:sign-in', { state: 'clear' })

      // GIVEN: an app made from Google Sheets, where every record has a page apart from the app's own
      await desktopShell.open('shell', keptApart('/clients', true))
      await openImportedApp(page)
      // AND: only the reason for the account shows while it is asked
      await expect(next).toHaveCount(0)

      // WHEN: the owner's account is made
      await signedIn()

      // THEN: the chat says where the records are, never that the app is empty, and offers no import
      await expect(next).toBeVisible()
      await expect(next).toContainText(/record/i)
      await expect(next).not.toContainText(/no records|bring in/i)
      await expect(next).not.toContainText(/template|table|\/clients/i)
      await expect(next.getByTestId(START.nextBring)).toHaveCount(0)
      const all = (await next.innerText()).trim()

      // WHEN: the person asks to see them
      await next.getByTestId(START.nextRecords).click()

      // THEN: the app on the right opens their page, once, and the line is gone
      await expect
        .poll(async () =>
          (await desktopShell.ipcCalls())
            .filter((call) => call.cmd === 'app_pane_show')
            .map((call) => call.payload)
        )
        .toEqual([{ path: '/clients' }])
      await expect(next).toHaveCount(0)

      // GIVEN: an import whose app had a place of its own for a part of the records
      await desktopShell.open('shell', keptApart('/old-notes', false))
      await openImportedApp(page)

      // WHEN: the owner's account is made
      await signedIn()

      // THEN: the chat speaks of a part of them only
      await expect(next.getByTestId(START.nextRecords)).toBeVisible()
      await expect(next).toContainText(/\b(some|part)\b/i)
      expect(all).not.toMatch(/\b(some|part)\b/i)

      // WHEN: the person closes the line
      await next.getByTestId(START.nextClose).click()

      // THEN: it is gone, and nothing was opened
      await expect(next).toHaveCount(0)
      expect(commandsOf(await desktopShell.ipcCalls())).not.toContain('app_pane_show')

      // GIVEN: the first import again, in an app made in French
      await desktopShell.open('shell', keptApart('/clients', true))
      await openImportedApp(page, 'fr')

      // WHEN: the owner's account is made
      await signedIn()

      // THEN: the line is in French, and says tu
      await expect(next).toContainText(/fiches/i)
      await expect(next).not.toContainText(/\b(vous|votre|vos)\b/i)
    }
  )

  // The family's main regression is `APP-DESKTOP-START-PROJECT-REGRESSION`, in
  // `start-a-second-app.spec.ts`.
  test(
    'APP-DESKTOP-START-PROJECT-TOOL-REGRESSION: start from a tool I use today',
    { tag: ['@regression', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      await test.step('APP-DESKTOP-START-PROJECT-003: the tools listed by name', async () => {
        await desktopShell.open('shell', LAUNCH_WITH_CATALOGUE)
        await page.getByTestId(SCREEN.welcome).locator('[data-door="tool"]').click()
        await expect(page.getByTestId(START.toolList).getByTestId(START.tool)).toHaveCount(3)
      })

      await test.step('APP-DESKTOP-START-PROJECT-004: export file first, token and ID to connect', async () => {
        await page.getByTestId(START.tool).filter({ hasText: 'Google Sheets' }).click()
        await expect(page.getByTestId(START.toolExportFile)).toBeVisible()
        await expect(page.getByTestId(START.toolSourceId)).toHaveCount(0)
        await page.getByTestId(START.toolConnect).click()
        await expect(page.getByTestId(START.toolToken)).toBeVisible()
        await expect(page.getByTestId(START.toolSourceId)).toBeVisible()
        await expect(
          page.getByText('You find it in the address of your spreadsheet.')
        ).toBeVisible()
      })

      await test.step('APP-DESKTOP-START-PROJECT-018: a tool read only by connecting asks both at once', async () => {
        await desktopShell.open('shell', LAUNCH_WITH_CATALOGUE)
        await page.getByTestId(SCREEN.welcome).locator('[data-door="tool"]').click()
        await page.getByTestId(START.tool).filter({ hasText: 'Airtable' }).click()
        await expect(page.getByTestId(START.toolToken)).toBeVisible()
        await expect(page.getByTestId(START.toolSourceId)).toBeVisible()
        await expect(page.getByTestId(START.toolExportFile)).toHaveCount(0)
        await expect(page.getByText('You find it in the address of your base.')).toBeVisible()
      })

      await test.step('APP-DESKTOP-START-PROJECT-008: the import in plain words, then cancelled', async () => {
        await desktopShell.open('shell', TOOL_IMPORTING)
        await chooseSheetsExport(page)
        await page.getByTestId(START.toolStart).click()
        await emitShellEvent(page, 'start:progress', {
          phase: 'bringing',
          tables: 2,
          records: 148,
          forms: 1,
        })
        await expect(page.getByTestId(START.progress)).toContainText('148')
        await expect(page.getByTestId(START.progress)).not.toContainText(/bringing|phase|json/i)
        await page.getByTestId(START.cancel).click()
        await expect
          .poll(async () => commandsOf(await desktopShell.ipcCalls()))
          .toContain('start_cancel')
        await expect(page.getByTestId(SCREEN.welcome)).toBeVisible()
      })

      await test.step('APP-DESKTOP-START-PROJECT-009: what came across, and what did not, with why', async () => {
        await desktopShell.open('shell', TOOL_READY)
        await chooseSheetsExport(page)
        await page.getByTestId(START.toolStart).click()
        await expect
          .poll(
            async () =>
              (await desktopShell.ipcCalls()).find((call) => call.cmd === 'app_create')?.payload
          )
          .toEqual({ door: 'tool', tool: 'google-sheets', source: 'file' })
        const report = page.getByTestId(START.report)
        await expect(report.getByTestId(START.reportCame)).toContainText(['Clients', 'Missions'])
        await expect(report.getByTestId(START.reportLeft)).toContainText(
          'Sovrium has no Gantt view yet'
        )
      })

      await test.step('APP-DESKTOP-START-PROJECT-010: the token sent once with the ID, kept nowhere', async () => {
        const token = 'patEXAMPLE.cabinet-roux-not-a-real-token'
        await desktopShell.open('shell', TOOL_READY)
        await page.getByTestId(SCREEN.welcome).locator('[data-door="tool"]').click()
        await page.getByTestId(START.tool).filter({ hasText: 'Airtable' }).click()
        await page.getByTestId(START.toolToken).fill(token)
        await page.getByTestId(START.toolSourceId).fill('appQ3cR0ux7Kd2vLm')
        await page.getByTestId(START.toolStart).click()
        await expect
          .poll(
            async () =>
              (await desktopShell.ipcCalls()).find((call) => call.cmd === 'app_create')?.payload
          )
          .toEqual({
            door: 'tool',
            tool: 'airtable',
            source: 'token',
            token,
            sourceId: 'appQ3cR0ux7Kd2vLm',
          })
        await expect(page.getByTestId(START.toolToken)).toHaveCount(0)
        const kept = await page.evaluate(
          () => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage })
        )
        expect(kept).not.toContain(token)
      })

      const report = page.getByTestId(START.report)
      const panel = page.getByTestId(ID.panel)

      await test.step('APP-DESKTOP-START-PROJECT-033: the report kept once the app is ready, until the person opens it', async () => {
        await desktopShell.open('shell', TOOL_READY)
        await chooseSheetsExport(page)
        await page.getByTestId(START.toolStart).click()
        await expect(report).toContainText('148')
        await importedAppIsReady(page)
        await expect(report).toContainText('148')
        await expect(report.getByTestId(START.reportLeft)).toContainText(
          'Sovrium has no Gantt view yet'
        )
        await expect(panel).toHaveCount(0)
        await page.getByTestId(START.openApp).click()
        await expect(panel).toBeVisible()
        await expect(page.getByTestId(START.accountWhy)).toBeVisible()
        await expect(report).toHaveCount(0)

        await desktopShell.open('shell', NOTHING_LEFT_BEHIND)
        await chooseSheetsExport(page)
        await page.getByTestId(START.toolStart).click()
        await expect(report).toContainText('148')
        await expect(report.getByTestId(START.reportLeft)).toHaveCount(0)
        await importedAppIsReady(page)
        await expect(report).toContainText('148')
        await expect(panel).toHaveCount(0)
        await page.getByTestId(START.openApp).click()
        await expect(panel).toBeVisible()
        await expect(report).toHaveCount(0)
      })

      await test.step('APP-DESKTOP-START-PROJECT-034: the report whichever comes first, and the app on one press', async () => {
        await desktopShell.open('shell', TOOL_READY)
        const importEnds = await holdAnswer(page, 'app_create')
        await chooseSheetsExport(page)
        await page.getByTestId(START.toolStart).click()
        await expect(page.getByTestId(START.progress)).toBeVisible()
        await importedAppIsReady(page)
        await expect(page.getByTestId(START.progress)).toBeVisible()
        await expect(panel).toHaveCount(0)
        await importEnds(TOOL_READY.responses.app_create)
        await expect(report).toContainText('148')
        await expect(panel).toHaveCount(0)
        await page.getByTestId(START.openApp).click()
        await expect(panel).toBeVisible()
        await expect(report).toHaveCount(0)

        await desktopShell.open('shell', TOOL_READY)
        await chooseSheetsExport(page)
        await page.getByTestId(START.toolStart).click()
        await expect(report).toContainText('148')
        await page.getByTestId(START.openApp).click()
        await expect(page.getByTestId(SCREEN.welcome)).toHaveCount(0)
        await importedAppIsReady(page)
        await expect(panel).toBeVisible()
        await expect(report).toHaveCount(0)
      })

      await test.step('APP-DESKTOP-START-PROJECT-035: where the records brought in are, and their page in one press', async () => {
        const next = page.getByTestId(START.next)

        await desktopShell.open('shell', keptApart('/clients', true))
        await openImportedApp(page)
        await expect(next).toHaveCount(0)
        await emitShellEvent(page, 'pane:sign-in', { state: 'clear' })
        await expect(next).toContainText(/record/i)
        await expect(next).not.toContainText(/no records|bring in/i)
        await expect(next.getByTestId(START.nextBring)).toHaveCount(0)
        const all = (await next.innerText()).trim()
        await next.getByTestId(START.nextRecords).click()
        await expect
          .poll(async () =>
            (await desktopShell.ipcCalls())
              .filter((call) => call.cmd === 'app_pane_show')
              .map((call) => call.payload)
          )
          .toEqual([{ path: '/clients' }])
        await expect(next).toHaveCount(0)

        await desktopShell.open('shell', keptApart('/old-notes', false))
        await openImportedApp(page)
        await emitShellEvent(page, 'pane:sign-in', { state: 'clear' })
        await expect(next.getByTestId(START.nextRecords)).toBeVisible()
        await expect(next).toContainText(/\b(some|part)\b/i)
        expect(all).not.toMatch(/\b(some|part)\b/i)
        await next.getByTestId(START.nextClose).click()
        await expect(next).toHaveCount(0)
        expect(commandsOf(await desktopShell.ipcCalls())).not.toContain('app_pane_show')

        await desktopShell.open('shell', keptApart('/clients', true))
        await openImportedApp(page, 'fr')
        await emitShellEvent(page, 'pane:sign-in', { state: 'clear' })
        await expect(next).toContainText(/fiches/i)
        await expect(next).not.toContainText(/\b(vous|votre|vos)\b/i)
      })
    }
  )
})
