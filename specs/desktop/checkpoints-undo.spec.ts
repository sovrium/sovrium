/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect } from '@/specs/fixtures'
import { test, type DesktopShell } from '@/specs/fixtures/desktop-shell'
import { readAppText } from '@/specs/helpers/app-layout'
import {
  ATELIER_READY,
  CHANGE,
  CHECKPOINT,
  PANEL_TEST_IDS as ID,
  PLAN,
  PLAN_HASH,
  RUNNING_WINDOW,
  emitBuilderFrame,
  expectShownWithin,
  wheelToEnd,
} from '@/specs/helpers/builder-panel'
import { isType, type Frame } from '@/specs/helpers/builder-process'
import {
  changeRows,
  expectStarts,
  inWindow,
  rowsOf,
  withProject,
} from '@/specs/helpers/edit-operation-project'
import { connectPanel } from '@/specs/helpers/panel-with-builder'
import type { Locator, Page } from '@playwright/test'

/**
 * E2E Tests for the History tab: entries in business words, and going back
 *
 * Source: docs/user-stories/as-business-owner/desktop/checkpoints-undo.md
 * US: US-DESKTOP-CHECKPOINTS-UNDO
 *
 * The window's front end runs in the desktop shell harness with its IPC mocked.
 * The History tab reads its entries from the builder (`builder_read` answered by
 * a `history` frame); what a restore does to the app and its data is the
 * builder's and the engine's (`specs/cli/commands/assist.spec.ts`).
 */

const NEWER = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d'
const OLDER = 'b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e'

/** Open History and answer its read with three entries, newest first. */
async function openHistory(page: Page, readId: string): Promise<void> {
  await emitBuilderFrame(page, {
    v: 1,
    type: 'history',
    id: readId,
    entries: [
      {
        id: NEWER,
        at: '2026-12-19T09:40:00Z',
        text: 'Invoices now have a due date.',
        kind: 'change',
        touchedData: false,
        canGoBack: true,
      },
      {
        id: CHECKPOINT,
        at: '2026-12-19T09:39:00Z',
        text: 'Quotes now have a deposit of 30%.',
        kind: 'change',
        touchedData: false,
        canGoBack: true,
      },
      {
        id: OLDER,
        at: '2026-12-18T16:05:00Z',
        text: 'Clients can now be filtered by city.',
        kind: 'change',
        touchedData: false,
        canGoBack: true,
      },
    ],
  })
}

/** The id the panel's History read carries, once it was sent. */
async function historyReadId(
  calls: () => Promise<ReadonlyArray<{ cmd: string; payload: unknown }>>
): Promise<string> {
  await expect
    .poll(
      async () =>
        (await calls()).find(
          (call) =>
            call.cmd === 'builder_read' && (call.payload as { what?: string }).what === 'history'
        )?.payload
    )
    .toMatchObject({ what: 'history' })
  const read = (await calls()).find(
    (call) => call.cmd === 'builder_read' && (call.payload as { what?: string }).what === 'history'
  )
  return String((read?.payload as { readonly id?: string } | undefined)?.id)
}

/** Every History read the panel has sent so far, in order. */
async function historyReads(
  calls: () => Promise<ReadonlyArray<{ cmd: string; payload: unknown }>>
): Promise<ReadonlyArray<{ cmd: string; payload: unknown }>> {
  return (await calls()).filter(
    (call) => call.cmd === 'builder_read' && (call.payload as { what?: string }).what === 'history'
  )
}

/** The towns a studio's clients came from, one month of changes each: a long History. */
const TOWNS = [
  'Lyon',
  'Nantes',
  'Lille',
  'Rennes',
  'Bordeaux',
  'Toulouse',
  'Grenoble',
  'Dijon',
  'Angers',
  'Tours',
  'Nancy',
  'Metz',
  'Reims',
  'Rouen',
  'Caen',
  'Brest',
  'Nîmes',
  'Limoges',
  'Poitiers',
  'Annecy',
  'Pau',
  'Bayonne',
  'Valence',
  'Chambéry',
  'Colmar',
  'Amiens',
  'Orléans',
  'Besançon',
  'Perpignan',
  'Vannes',
] as const

/** Thirty History entries, newest first: one per town the studio started working in. */
const LONG_HISTORY = TOWNS.map((town, index) => ({
  id: `c0ffee00-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
  at: `2026-11-${String(30 - index).padStart(2, '0')}T10:00:00Z`,
  text: `Clients in ${town} now have their own list.`,
  kind: 'change',
  touchedData: false,
  canGoBack: true,
}))

const CHECKING = 'Checking what going back would change…'
const PUTTING_BACK = 'Putting your app back as it was…'

type Shell = { readonly ipcCalls: Parameters<typeof historyReadId>[0] }

const inChat = (page: Page) => page.getByRole('log')

/** Open History from the chat, answer the read this opening sends, and give its first way back. */
async function firstWayBack(page: Page, shell: Shell): Promise<Locator> {
  const before = (await historyReads(shell.ipcCalls)).length
  await page.getByTestId(ID.tabHistory).click()
  await expect.poll(async () => (await historyReads(shell.ipcCalls)).length).toBeGreaterThan(before)
  const read = (await historyReads(shell.ipcCalls)).at(-1)?.payload as { readonly id?: string }
  await openHistory(page, String(read.id))
  return page.getByTestId(ID.historyGoBack).first()
}

/** Open History, and press "Go back to before this change" on the deposit of quotes. */
async function pressGoBack(page: Page, shell: Shell): Promise<void> {
  await emitBuilderFrame(page, ATELIER_READY)
  await page.getByTestId(ID.tabHistory).click()
  await openHistory(page, await historyReadId(shell.ipcCalls))
  await page.getByTestId(ID.historyEntry).nth(1).getByTestId(ID.historyGoBack).click()
}

/** The card of that going back, as the builder sends it. */
const goingBackCard = (
  kind: string,
  text: string,
  losses: ReadonlyArray<{ readonly what: string; readonly count: number }>
) => ({
  v: 1,
  type: 'confirm',
  planId: PLAN,
  planHash: PLAN_HASH,
  kind,
  text,
  losses,
  expiresAt: new Date(Date.now() + 10 * 60_000).toISOString().replace(/\.\d{3}Z$/, 'Z'),
})

/** How many times the panel sent `cmd`. */
const timesSent = async (shell: Shell, cmd: string): Promise<number> =>
  (await shell.ipcCalls()).filter((call) => call.cmd === cmd).length

/** Going back, from the press in History to the app put back: the window says what it does. */
async function expectGoingBackSaid(page: Page, shell: Shell): Promise<void> {
  // GIVEN: a going back asked in History, which the builder has not answered yet
  await pressGoBack(page, shell)

  // THEN: the window says what it is doing, and no other going back can start
  await expect(inChat(page).getByText(CHECKING)).toBeVisible()
  await expect(await firstWayBack(page, shell)).toBeDisabled()
  await page.getByTestId(ID.tabChat).click()

  // WHEN: the card comes
  await emitBuilderFrame(
    page,
    goingBackCard('data-loss', 'Going back deletes data: 5 phone of clients. Go back?', [
      { what: 'phone of clients', count: 5 },
    ])
  )

  // THEN: the window waits on the person
  await expect(page.getByTestId(ID.confirm)).toBeVisible()
  await expect(inChat(page).getByText(CHECKING)).toHaveCount(0)

  // WHEN: she says yes, pressing twice
  await page.getByTestId(ID.confirmYes).dblclick()

  // THEN: her yes is sent once, and the window says that the app is being put back
  await expect(inChat(page).getByText(PUTTING_BACK)).toBeVisible()
  expect(await timesSent(shell, 'builder_consent')).toBe(1)
  expect(await timesSent(shell, 'builder_restore')).toBe(1)

  // WHEN: the app is put back
  const done = 'Went back to before: Quotes now have a deposit of 30%.'
  await emitBuilderFrame(page, {
    v: 1,
    type: 'change',
    changeId: CHANGE,
    text: done,
    touchedData: true,
  })
  await emitBuilderFrame(page, ATELIER_READY)

  // THEN: the window says that it is done, and another going back can start
  await expect(page.getByTestId(ID.change)).toContainText(done)
  await expect(inChat(page).getByText(PUTTING_BACK)).toHaveCount(0)
  await expect(await firstWayBack(page, shell)).toBeEnabled()
}

/** The card of a going back names a going back, whatever it would do. */
async function expectCardNamesAGoingBack(page: Page, shell: Shell): Promise<void> {
  // GIVEN: a going back asked in History
  await pressGoBack(page, shell)

  for (const { kind, text, title, yes } of [
    {
      kind: 'data-loss',
      text: 'Going back deletes data: 5 phone of clients. Go back?',
      title: 'Before you go back',
      yes: 'Go back anyway',
    },
    {
      kind: 'restore',
      text: 'Going back puts your app back as it was before this change. What was recorded since stays: 12 clients. Go back?',
      title: 'Before you go back',
      yes: 'Go back',
    },
    {
      kind: 'open-to-anyone',
      text: 'Going back opens 12 clients to anyone, signed in or not. Allow it?',
      title: 'This opens your records to anyone',
      yes: 'Go back and open them',
    },
    {
      kind: 'send-outside',
      text: 'Going back brings back an automation that sends outside your app. Allow it?',
      title: 'This sends information outside your app',
      yes: 'Go back and let it send',
    },
  ]) {
    // WHEN: the builder asks before going back
    await emitBuilderFrame(page, goingBackCard(kind, text, [{ what: 'clients', count: 12 }]))

    // THEN: the title says the danger where there is one, and the button that it goes back
    const card = page.getByTestId(ID.confirm).last()
    await expect(card).toContainText(text)
    await expect(card).toContainText(title)
    await expect(card.getByTestId(ID.confirmYes)).toHaveText(yes)
  }
}

/** A going back that does not happen is said so, and the window is free again. */
async function expectNotGoneBackSaid(page: Page, shell: Shell): Promise<void> {
  // GIVEN: a going back asked in History
  await pressGoBack(page, shell)
  await expect(inChat(page).getByText(CHECKING)).toBeVisible()

  // WHEN: the builder refuses it
  const refusal =
    'Going back would delete 3 suppliers, and the app keeps them. Nothing was written. Delete them for good in the app first, then go back.'
  await emitBuilderFrame(page, { v: 1, type: 'error', code: 'internal', text: refusal })

  // THEN: the card says that the app did not go back, and why
  await expect(page.getByTestId(ID.error)).toContainText('Your app did not go back')
  await expect(page.getByTestId(ID.error)).toContainText(refusal)

  // AND: nothing is left under way
  await expect(inChat(page).getByText(CHECKING)).toHaveCount(0)
  await expect(await firstWayBack(page, shell)).toBeEnabled()
}

/** The clients of a studio, before any change: the app a person starts from. */
const CLIENTS_YAML = `# Atelier Lune: the clients of a two-person design studio.
name: atelier
displayName: Atelier Lune
version: 1.0.0
auth:
  allowSignUp: false
  strategies:
    - type: emailAndPassword
tables:
  - id: 1
    name: clients
    label: Client
    labelPlural: Clients
    fields:
      - { id: 1, name: company, label: Company, type: single-line-text, required: true }
    permissions:
      read: authenticated
      create: authenticated
      update: authenticated
      delete: [admin]
pages:
  - name: clients
    path: /clients
    components:
      - type: table
        dataSource: { table: clients }
        columns:
          - { field: company }
`

/** What a person does in the History of an app whose builder runs behind the panel. */
interface StudioHistory {
  readonly root: string
  /** Press the History tab, and wait for its lines. */
  readonly openTheHistory: () => Promise<unknown>
  /** Press the way back of the line at this place, and wait for the card or the refusal. */
  readonly goBackOn: (line: number) => Promise<unknown>
  /** Say yes on the open card, and wait for the app put back. */
  readonly sayYes: () => Promise<unknown>
}

/**
 * An app a request changed three times: suppliers, then the phone of clients, both
 * filled in since, then the town of clients. Its History holds the three, newest
 * first, and its builder runs behind the panel.
 */
async function withStudioHistory(
  page: Page,
  shell: DesktopShell,
  use: (history: StudioHistory) => Promise<void>
): Promise<void> {
  await withProject(CLIENTS_YAML, async (root) => {
    await inWindow(root, async ({ ask, builder }) => {
      const make = async (name: string, args: Record<string, unknown>): Promise<void> => {
        expect((await ask(name, args)).change, `${name} changed nothing`).toBeDefined()
      }
      await make('add_entities', {
        entities: [{ name: 'Suppliers', fields: [{ name: 'Name', kind: 'text' }] }],
      })
      await make('add_field', { entity: 'Clients', name: 'Phone', kind: 'phone' })
      await expectStarts(root, 'suppliers and a phone were added')
      changeRows(root, "INSERT INTO suppliers (name) VALUES ('Papeterie Morel'), ('Encres Vidal')")
      changeRows(
        root,
        "INSERT INTO clients (company, phone) VALUES ('Lefort Architectes', '+33199001101')"
      )
      await make('add_field', { entity: 'Clients', name: 'Town', kind: 'text' })
      await expectStarts(root, 'a town was added')

      const ready = builder.frames().find(isType('ready'))!
      await shell.open('shell', RUNNING_WINDOW)
      await emitBuilderFrame(page, ready)
      const panel = connectPanel(page, shell.ipcCalls, builder)
      const openTheHistory = () =>
        panel.press(
          () => page.getByTestId(ID.tabHistory).click(),
          ({ cmd, payload }) =>
            cmd === 'builder_read' && (payload as { what?: string }).what === 'history',
          isType('history')
        )
      const goBackOn = (line: number) =>
        panel.press(
          () => page.getByTestId(ID.historyEntry).nth(line).getByTestId(ID.historyGoBack).click(),
          ({ cmd }) => cmd === 'builder_restore',
          (frame: Frame) => frame.type === 'confirm' || frame.type === 'error'
        )
      const sayYes = () =>
        panel.press(
          () => page.getByTestId(ID.confirmYes).last().click(),
          ({ cmd }) => cmd === 'builder_consent',
          isType('ready')
        )
      await use({ root, openTheHistory, goBackOn, sayYes })
    })
  })
}

/** The line a going back leaves in the chat. */
const wentBackLines = (page: Page): Locator =>
  page.getByTestId(ID.change).filter({ hasText: 'Went back to before: ' })

/**
 * The builder's own words in the panel: a going back that loses nothing, one that
 * deletes, one that is refused.
 */
async function expectBuildersOwnWords(page: Page, shell: DesktopShell): Promise<void> {
  await withStudioHistory(page, shell, async ({ root, openTheHistory, goBackOn, sayYes }) => {
    const card = page.getByTestId(ID.confirm).last()
    const wentBack = wentBackLines(page)

    // WHEN: she goes back on the newest change, which holds nothing yet
    await openTheHistory()
    await expect(page.getByTestId(ID.historyEntry)).toHaveCount(3)
    await goBackOn(0)

    // THEN: the card says that no record is lost, and after her yes the chat that it is done
    await expect(card).toContainText('No record is lost.')
    await sayYes()
    await expect(wentBack).toHaveCount(1)

    // WHEN: she goes back on the phone of clients, one line lower now
    await openTheHistory()
    await expect(page.getByTestId(ID.historyEntry)).toHaveCount(4)
    await goBackOn(2)

    // THEN: the card counts the phone it deletes, and after her yes the phone is gone
    await expect(card).toContainText('Going back deletes data: 1 ')
    await sayYes()
    await expect(wentBack).toHaveCount(2)
    expect(await readAppText(root)).not.toContain('Phone')

    // WHEN: she goes back on the suppliers, which hold two records
    await openTheHistory()
    await goBackOn(4)

    // THEN: the chat says that the app did not go back, why, and what to do
    await expect(page.getByTestId(ID.error)).toContainText('Your app did not go back')
    await expect(page.getByTestId(ID.error)).toContainText('2 suppliers')
    expect(await readAppText(root)).toContain('suppliers')
  })
}

/** The card counts what goes, says what stays, and waits for the yes. */
async function expectCountedBeforeAnythingGoes(page: Page, shell: DesktopShell): Promise<void> {
  await withStudioHistory(page, shell, async ({ root, openTheHistory, goBackOn }) => {
    // WHEN: she goes back to before the phone of clients, which one client has since
    await openTheHistory()
    await goBackOn(1)

    // THEN: the card counts the phone that would go, and says that the records stay
    const card = page.getByTestId(ID.confirm).last()
    await expect(card).toContainText('Going back deletes data: 1 phone of clients.')
    await expect(card).toContainText('Your records stay.')

    // AND: nothing has gone while the card waits
    expect(await readAppText(root)).toContain('Phone')
    expect(rowsOf(root, 'SELECT company, phone FROM clients')).toEqual([
      { company: 'Lefort Architectes', phone: '+33199001101' },
    ])
  })
}

/** A going back is a line of its own on top, and can itself be gone back on. */
async function expectListedOnTop(page: Page, shell: DesktopShell): Promise<void> {
  await withStudioHistory(page, shell, async ({ root, openTheHistory, goBackOn, sayYes }) => {
    const entries = page.getByTestId(ID.historyEntry)
    await openTheHistory()
    await expect(entries).toHaveCount(3)
    const before = await entries.allInnerTexts()

    // WHEN: she goes back to before the phone of clients
    await goBackOn(1)
    await sayYes()
    await openTheHistory()

    // THEN: the going back is the newest line, and every earlier line is still there
    await expect(entries).toHaveCount(4)
    await expect(entries.first()).toContainText('Went back to before: ')
    expect((await entries.allInnerTexts()).slice(1)).toEqual(before)

    // AND: going back on it brings the phone back, with its value
    await goBackOn(0)
    await sayYes()
    await expect(wentBackLines(page)).toHaveCount(2)
    expect(await readAppText(root)).toContain('Phone')
    await expectStarts(root, 'the going back was gone back on')
    expect(rowsOf(root, 'SELECT company, phone FROM clients')).toEqual([
      { company: 'Lefort Architectes', phone: '+33199001101' },
    ])
  })
}

test.describe('US-DESKTOP-CHECKPOINTS-UNDO: History', () => {
  test(
    'APP-DESKTOP-CHECKPOINTS-UNDO-003: should list each change in business words with its date and its own way back, newest first',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the studio's window
      await desktopShell.open('shell', RUNNING_WINDOW)
      await emitBuilderFrame(page, ATELIER_READY)

      // WHEN: the person opens History and the builder answers its read
      await page.getByTestId(ID.tabHistory).click()
      await openHistory(page, await historyReadId(desktopShell.ipcCalls))

      // THEN: the three entries show newest first, in the builder's words, each with a date
      const entries = page.getByTestId(ID.historyEntry)
      await expect(entries).toHaveCount(3)
      await expect(entries.nth(0)).toContainText('Invoices now have a due date.')
      await expect(entries.nth(2)).toContainText('Clients can now be filtered by city.')
      await expect(entries.nth(0).locator('time')).toHaveAttribute(
        'datetime',
        '2026-12-19T09:40:00Z'
      )
      // AND: each says where going back leads, on its own button
      await expect(entries.getByTestId(ID.historyGoBack)).toHaveText([
        'Go back to before this change',
        'Go back to before this change',
        'Go back to before this change',
      ])
    }
  )

  test(
    'APP-DESKTOP-CHECKPOINTS-UNDO-004: should ask the builder to go back to before the change the person chose',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: History open on its entries
      await desktopShell.open('shell', RUNNING_WINDOW)
      await emitBuilderFrame(page, ATELIER_READY)
      await page.getByTestId(ID.tabHistory).click()
      await openHistory(page, await historyReadId(desktopShell.ipcCalls))

      // WHEN: the person chooses "Go back to before this change" on the deposit
      await page.getByTestId(ID.historyEntry).nth(1).getByTestId(ID.historyGoBack).click()

      // THEN: the builder is asked to go back to before that change
      await expect
        .poll(
          async () =>
            (await desktopShell.ipcCalls()).find((call) => call.cmd === 'builder_restore')?.payload
        )
        .toMatchObject({ checkpointId: CHECKPOINT })
    }
  )

  test(
    'APP-DESKTOP-CHECKPOINTS-UNDO-005: should count what a going back deletes and say what stays, before anything goes',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a phone added to clients by a request, and a client recorded since with one
      // WHEN: she goes back to before that change
      // THEN: the card counts the phone and says that the records stay, and nothing has gone yet
      await expectCountedBeforeAnythingGoes(page, desktopShell)
    }
  )

  test(
    'APP-DESKTOP-CHECKPOINTS-UNDO-008: should list a going back on top of every earlier change, with its own way back',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: three changes in History
      // WHEN: she goes back to before the second, and it finishes
      // THEN: it is the newest line, the three are still there, and going back on it brings all back
      await expectListedOnTop(page, desktopShell)
    }
  )

  test(
    'APP-DESKTOP-CHECKPOINTS-UNDO-009: should scroll a History taller than the panel down to its oldest entry',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a short window, and a History of thirty entries, taller than the panel
      await page.setViewportSize({ width: 1280, height: 520 })
      await desktopShell.open('shell', RUNNING_WINDOW)
      await emitBuilderFrame(page, ATELIER_READY)
      await page.getByTestId(ID.tabHistory).click()
      const readId = await historyReadId(desktopShell.ipcCalls)
      await emitBuilderFrame(page, { v: 1, type: 'history', id: readId, entries: LONG_HISTORY })
      const entries = page.getByTestId(ID.historyEntry)
      await expect(entries).toHaveCount(30)
      const oldest = entries.last()
      await expect(oldest).toContainText('Clients in Vannes now have their own list.')
      await expect(oldest).not.toBeInViewport()

      // WHEN: the person scrolls the History with the mouse wheel
      await wheelToEnd(page, entries.first())

      // THEN: the oldest entry comes into view inside the panel, with its Go back
      await expectShownWithin(oldest, page.getByTestId(ID.panel))
      await expect(oldest.getByTestId(ID.historyGoBack)).toBeInViewport()
    }
  )

  test(
    'APP-DESKTOP-CHECKPOINTS-UNDO-010: should say what it is doing while the app goes back, send one yes for two presses, and say when it is done',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a going back asked in History
      // WHEN: the builder works out what it would change, then puts the app back
      // THEN: the window says each step, takes one yes, and says that it is done
      await desktopShell.open('shell', RUNNING_WINDOW)
      await expectGoingBackSaid(page, desktopShell)
    }
  )

  test(
    'APP-DESKTOP-CHECKPOINTS-UNDO-011: should name a going back on its card and on its button',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a going back asked in History
      // WHEN: it would delete values, leave records, open them, or send outside
      // THEN: the card and its button say so as a going back
      await desktopShell.open('shell', RUNNING_WINDOW)
      await expectCardNamesAGoingBack(page, desktopShell)
    }
  )

  test(
    'APP-DESKTOP-CHECKPOINTS-UNDO-012: should say that the app did not go back, and why, and leave nothing under way',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a going back asked in History
      // WHEN: it is refused
      // THEN: the window says so, and another one can start
      await desktopShell.open('shell', RUNNING_WINDOW)
      await expectNotGoneBackSaid(page, desktopShell)
    }
  )

  test(
    'APP-DESKTOP-CHECKPOINTS-UNDO-013: should show the words of a builder that runs, for a going back that loses nothing, one that deletes and one that is refused',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: an app changed three times, its records filled in between, and its builder running
      // WHEN: she goes back on each change from History
      // THEN: each card, each end and the refusal are the builder's own words
      await expectBuildersOwnWords(page, desktopShell)
    }
  )

  test(
    'APP-DESKTOP-CHECKPOINTS-UNDO-REGRESSION: History lists the changes and goes back to before one of them',
    { tag: ['@regression', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      await test.step('APP-DESKTOP-CHECKPOINTS-UNDO-003: the entries show newest first', async () => {
        await desktopShell.open('shell', RUNNING_WINDOW)
        await emitBuilderFrame(page, ATELIER_READY)
        await page.getByTestId(ID.tabHistory).click()
        await openHistory(page, await historyReadId(desktopShell.ipcCalls))
        const entries = page.getByTestId(ID.historyEntry)
        await expect(entries).toHaveCount(3)
        await expect(entries.first().getByTestId(ID.historyGoBack)).toHaveText(
          'Go back to before this change'
        )
      })

      await test.step('APP-DESKTOP-CHECKPOINTS-UNDO-004: Go back asks the builder to restore', async () => {
        await page.getByTestId(ID.historyEntry).nth(1).getByTestId(ID.historyGoBack).click()
        await expect
          .poll(async () => (await desktopShell.ipcCalls()).map((call) => call.cmd))
          .toContain('builder_restore')
      })

      await test.step('APP-DESKTOP-CHECKPOINTS-UNDO-005: the card counts what goes before it goes', async () => {
        await expectCountedBeforeAnythingGoes(page, desktopShell)
      })

      await test.step('APP-DESKTOP-CHECKPOINTS-UNDO-008: a going back is a line on top with its own way back', async () => {
        await expectListedOnTop(page, desktopShell)
        await desktopShell.open('shell', RUNNING_WINDOW)
        await emitBuilderFrame(page, ATELIER_READY)
      })

      await test.step('APP-DESKTOP-CHECKPOINTS-UNDO-009: a long History scrolls to its oldest entry', async () => {
        // Going back took the person to the chat: open History again, as the @spec does,
        // and answer the read that this opening sends.
        await page.setViewportSize({ width: 1280, height: 520 })
        const readsBefore = (await historyReads(desktopShell.ipcCalls)).length
        await page.getByTestId(ID.tabHistory).click()
        await expect
          .poll(async () => (await historyReads(desktopShell.ipcCalls)).length)
          .toBeGreaterThan(readsBefore)
        const readId = String(
          (
            (await historyReads(desktopShell.ipcCalls)).at(-1)?.payload as
              { readonly id?: string } | undefined
          )?.id
        )
        await emitBuilderFrame(page, { v: 1, type: 'history', id: readId, entries: LONG_HISTORY })
        const entries = page.getByTestId(ID.historyEntry)
        await expect(entries).toHaveCount(30)
        const oldest = entries.last()
        await expect(oldest).toContainText('Clients in Vannes now have their own list.')
        await expect(oldest).not.toBeInViewport()
        await wheelToEnd(page, entries.first())
        await expectShownWithin(oldest, page.getByTestId(ID.panel))
        await expect(oldest.getByTestId(ID.historyGoBack)).toBeInViewport()
      })

      await test.step('APP-DESKTOP-CHECKPOINTS-UNDO-010: a going back is said from the press to its end', async () => {
        await desktopShell.open('shell', RUNNING_WINDOW)
        await expectGoingBackSaid(page, desktopShell)
      })

      await test.step('APP-DESKTOP-CHECKPOINTS-UNDO-011: its card names a going back', async () => {
        await desktopShell.open('shell', RUNNING_WINDOW)
        await expectCardNamesAGoingBack(page, desktopShell)
      })

      await test.step('APP-DESKTOP-CHECKPOINTS-UNDO-012: a refused one says so', async () => {
        await desktopShell.open('shell', RUNNING_WINDOW)
        await expectNotGoneBackSaid(page, desktopShell)
      })

      await test.step('APP-DESKTOP-CHECKPOINTS-UNDO-013: the same with a builder that runs', async () => {
        await expectBuildersOwnWords(page, desktopShell)
      })
    }
  )
})
