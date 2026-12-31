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
  PANEL_TEST_IDS as ID,
  RUNNING_WINDOW,
  TURN,
  emitBuilderFrame,
  expectShownWithin,
  wheelToEnd,
} from '@/specs/helpers/builder-panel'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the Context tab: the words and rules the app has learned
 *
 * Source: docs/user-stories/as-business-owner/desktop/context-tab.md
 * US: US-DESKTOP-CONTEXT-TAB
 *
 * The window's front end runs in the desktop shell harness with its IPC mocked.
 * The tab reads what it lists from the builder (`builder_read` answered by a
 * `context` frame).
 */

/** Thirty words a design studio uses, each with what it means there: a long Context. */
const STUDIO_WORDS: ReadonlyArray<readonly [string, string]> = [
  ['Devis', 'A quote sent to a client before the work starts.'],
  ['Acompte', 'The 30% a client pays when signing a quote.'],
  ['Brief', 'What the client wants, written before the first sketch.'],
  ['Moodboard', 'The board of images that sets the tone of a project.'],
  ['Maquette', 'The first full drawing of a page, shown to the client.'],
  ['Charte', "The client's colours, fonts and logo rules."],
  ['BAT', 'The proof the client signs before anything is printed.'],
  ['Retouche', 'A change the client asks for after seeing a proof.'],
  ['Forfait', 'A fixed price for a whole project.'],
  ['Régie', 'Work billed by the day.'],
  ['Livrable', 'A file the studio hands over at the end of a stage.'],
  ['Jalon', 'A date by which a stage must be finished.'],
  ['Relance', 'A reminder sent when an invoice is late.'],
  ['Avoir', 'A credit note that cancels part of an invoice.'],
  ['Solde', 'What the client still owes once the work is delivered.'],
  ['Cession', 'The rights the client receives on the work.'],
  ['Pige', 'A one-off job done by a freelancer for the studio.'],
  ['Tirage', 'How many copies of a print are ordered.'],
  ['Gabarit', 'A template the studio reuses for a kind of document.'],
  ['Déclinaison', 'One design adapted to another size or medium.'],
  ['Kit', 'The set of files a client receives to use the brand.'],
  ['Atelier', 'A working session held with the client.'],
  ['Rendu', 'A design shown as the finished thing will look.'],
  ['Calage', 'Fine adjustment of a layout before printing.'],
  ['Papier', 'The stock chosen for a print job.'],
  ['Imprimeur', 'The printer the studio sends files to.'],
  ['Échéance', 'The date an invoice must be paid by.'],
  ['Prospect', 'A company the studio would like as a client.'],
  ['Référence', 'A past project the studio may show to others.'],
  ['Clôture', 'The end of a project, once the balance is paid.'],
]

/** Open Context and answer its read with the thirty words and one rule. */
async function openLongContext(
  page: Page,
  calls: () => Promise<ReadonlyArray<{ readonly cmd: string; readonly payload: unknown }>>
): Promise<void> {
  await page.getByTestId(ID.tabContext).click()
  await expect
    .poll(
      async () =>
        (await calls()).find(
          (call) =>
            call.cmd === 'builder_read' && (call.payload as { what?: string }).what === 'context'
        )?.payload
    )
    .toMatchObject({ what: 'context' })
  const read = (await calls()).find(
    (call) => call.cmd === 'builder_read' && (call.payload as { what?: string }).what === 'context'
  )
  await emitBuilderFrame(page, {
    v: 1,
    type: 'context',
    id: (read?.payload as { readonly id: string }).id,
    terms: STUDIO_WORDS.map(([term, meaning]) => ({ term, meaning })),
    rules: [{ text: 'A quote expires after 30 days.' }],
  })
}

test.describe('US-DESKTOP-CONTEXT-TAB: Context', () => {
  test(
    'APP-DESKTOP-CONTEXT-TAB-001: should list the words and the rules the app has learned, each with its meaning',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: the studio's window
      await desktopShell.open('shell', RUNNING_WINDOW)
      await emitBuilderFrame(page, ATELIER_READY)

      // WHEN: the person opens Context and the builder answers its read
      await page.getByTestId(ID.tabContext).click()
      await expect
        .poll(
          async () =>
            (await desktopShell.ipcCalls()).find(
              (call) =>
                call.cmd === 'builder_read' &&
                (call.payload as { what?: string }).what === 'context'
            )?.payload
        )
        .toMatchObject({ what: 'context' })
      const read = (await desktopShell.ipcCalls()).find(
        (call) =>
          call.cmd === 'builder_read' && (call.payload as { what?: string }).what === 'context'
      )
      await emitBuilderFrame(page, {
        v: 1,
        type: 'context',
        id: (read?.payload as { readonly id: string }).id,
        terms: [
          {
            term: 'Devis',
            meaning: 'A quote sent to a client before the work starts.',
            learnedAt: '2026-12-18T14:30:00Z',
          },
          {
            term: 'Acompte',
            meaning: 'The 30% a client pays when signing a quote.',
            learnedAt: '2026-12-18T14:32:00Z',
          },
        ],
        rules: [{ text: 'A quote expires after 30 days.', learnedAt: '2026-12-18T14:31:00Z' }],
      })

      // THEN: both words show with their meaning, and the rule shows
      const terms = page.getByTestId(ID.contextTerm)
      await expect(terms).toHaveCount(2)
      await expect(terms.filter({ hasText: 'Devis' })).toContainText(
        'A quote sent to a client before the work starts.'
      )
      await expect(page.getByTestId(ID.contextRule)).toHaveText(/A quote expires after 30 days\./)
      // AND: nothing on the tab can be edited in place
      await expect(page.getByTestId(ID.panel).getByRole('textbox')).toHaveCount(0)
    }
  )

  test(
    'APP-DESKTOP-CONTEXT-TAB-003: should list a word kept during a request at once, even with the Context tab already open',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a request sent, then the Context tab opened while it runs, listing one word
      await desktopShell.open('shell', RUNNING_WINDOW)
      await emitBuilderFrame(page, ATELIER_READY)
      await page.getByTestId(ID.input).fill('A job is an invoice over 1,000 euros. Show me my jobs')
      await page.getByTestId(ID.send).click()
      await page.getByTestId(ID.tabContext).click()
      const contextReads = async (): Promise<readonly string[]> =>
        (await desktopShell.ipcCalls())
          .filter(
            (call) =>
              call.cmd === 'builder_read' && (call.payload as { what?: string }).what === 'context'
          )
          .map((call) => (call.payload as { readonly id: string }).id)
      await expect.poll(async () => (await contextReads()).length).toBe(1)
      await emitBuilderFrame(page, {
        v: 1,
        type: 'context',
        id: (await contextReads())[0],
        terms: [{ term: 'Devis', meaning: 'A quote sent to a client before the work starts.' }],
        rules: [],
      })
      await expect(page.getByTestId(ID.contextTerm)).toHaveCount(1)

      // WHEN: the request keeps the word "Job", its change card arriving while Context is open
      await emitBuilderFrame(page, {
        v: 1,
        type: 'change',
        turnId: TURN,
        changeId: CHANGE,
        text: 'Remembered: “Job” means an invoice over 1,000 euros.\nYou find it in the Context tab.',
        touchedData: false,
      })

      // THEN: the tab reads the app again, without the person leaving it
      await expect.poll(async () => (await contextReads()).length).toBe(2)
      await emitBuilderFrame(page, {
        v: 1,
        type: 'context',
        id: (await contextReads())[1],
        terms: [
          { term: 'Devis', meaning: 'A quote sent to a client before the work starts.' },
          { term: 'Job', meaning: 'an invoice over 1,000 euros' },
        ],
        rules: [],
      })
      // AND: the new word is listed with its meaning, beside the one already there
      const terms = page.getByTestId(ID.contextTerm)
      await expect(terms).toHaveCount(2)
      await expect(terms.filter({ hasText: 'Job' })).toContainText('an invoice over 1,000 euros')
    }
  )

  test(
    'APP-DESKTOP-CONTEXT-TAB-006: should scroll a Context taller than the panel down to its last rule',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      // GIVEN: a short window, and thirty learned words and a rule, taller than the panel
      await page.setViewportSize({ width: 1280, height: 520 })
      await desktopShell.open('shell', RUNNING_WINDOW)
      await emitBuilderFrame(page, ATELIER_READY)
      await openLongContext(page, desktopShell.ipcCalls)
      const terms = page.getByTestId(ID.contextTerm)
      await expect(terms).toHaveCount(30)
      const rule = page.getByTestId(ID.contextRule)
      await expect(rule).toHaveText(/A quote expires after 30 days\./)
      await expect(rule).not.toBeInViewport()

      // WHEN: the person scrolls Context with the mouse wheel
      await wheelToEnd(page, terms.first())

      // THEN: the last word and the rule come into view inside the panel
      await expectShownWithin(rule, page.getByTestId(ID.panel))
      await expect(terms.last()).toContainText('Clôture')
    }
  )

  test(
    'APP-DESKTOP-CONTEXT-TAB-REGRESSION: Context reads what the app has learned',
    { tag: ['@regression', '@domain:desktop'] },
    async ({ desktopShell, page }) => {
      await test.step('APP-DESKTOP-CONTEXT-TAB-001: opening Context reads the words and rules', async () => {
        await desktopShell.open('shell', RUNNING_WINDOW)
        await emitBuilderFrame(page, ATELIER_READY)
        await page.getByTestId(ID.tabContext).click()
        await expect
          .poll(
            async () =>
              (await desktopShell.ipcCalls()).find(
                (call) =>
                  call.cmd === 'builder_read' &&
                  (call.payload as { what?: string }).what === 'context'
              )?.payload
          )
          .toMatchObject({ what: 'context' })
      })

      await test.step('APP-DESKTOP-CONTEXT-TAB-006: a long Context scrolls to its last rule', async () => {
        await page.setViewportSize({ width: 1280, height: 520 })
        await openLongContext(page, desktopShell.ipcCalls)
        await expect(page.getByTestId(ID.contextTerm)).toHaveCount(30)
        await wheelToEnd(page, page.getByTestId(ID.contextTerm).first())
        await expectShownWithin(page.getByTestId(ID.contextRule), page.getByTestId(ID.panel))
      })

      await test.step('APP-DESKTOP-CONTEXT-TAB-003: a word kept while Context is open is listed at once', async () => {
        await desktopShell.open('shell', RUNNING_WINDOW)
        await emitBuilderFrame(page, ATELIER_READY)
        await page
          .getByTestId(ID.input)
          .fill('A job is an invoice over 1,000 euros. Show me my jobs')
        await page.getByTestId(ID.send).click()
        await page.getByTestId(ID.tabContext).click()
        const contextReads = async (): Promise<readonly string[]> =>
          (await desktopShell.ipcCalls())
            .filter(
              (call) =>
                call.cmd === 'builder_read' &&
                (call.payload as { what?: string }).what === 'context'
            )
            .map((call) => (call.payload as { readonly id: string }).id)
        await expect.poll(async () => (await contextReads()).length).toBe(1)
        await emitBuilderFrame(page, {
          v: 1,
          type: 'context',
          id: (await contextReads())[0],
          terms: [{ term: 'Devis', meaning: 'A quote sent to a client before the work starts.' }],
          rules: [],
        })
        await expect(page.getByTestId(ID.contextTerm)).toHaveCount(1)
        await emitBuilderFrame(page, {
          v: 1,
          type: 'change',
          turnId: TURN,
          changeId: CHANGE,
          text: 'Remembered: “Job” means an invoice over 1,000 euros.\nYou find it in the Context tab.',
          touchedData: false,
        })
        await expect.poll(async () => (await contextReads()).length).toBe(2)
        await emitBuilderFrame(page, {
          v: 1,
          type: 'context',
          id: (await contextReads())[1],
          terms: [
            { term: 'Devis', meaning: 'A quote sent to a client before the work starts.' },
            { term: 'Job', meaning: 'an invoice over 1,000 euros' },
          ],
          rules: [],
        })
        const terms = page.getByTestId(ID.contextTerm)
        await expect(terms).toHaveCount(2)
        await expect(terms.filter({ hasText: 'Job' })).toContainText('an invoice over 1,000 euros')
      })
    }
  )
})
