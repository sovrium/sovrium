/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  test,
  expect,
  eachDialect,
  createTempConfigFile,
  cleanupTempConfigFile,
} from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import {
  expectAtRest,
  expectInFlight,
  holdRequests,
  pressAgain,
  recordToasts,
  watchPendingRelease,
} from '@/specs/fixtures/in-flight'
import type { ServerFixtures } from '@/specs/fixtures'
import type { Locator, Page, Request } from '@playwright/test'

/**
 * The page at `pathname` being read again: a `reload: true` success refreshes
 * the page in place (a fetch of the page, its main region swapped) and falls
 * back to a document load only when that fetch fails. Either way the page's
 * own address is requested again, which is what these criteria wait for.
 */
const pageReadAgain =
  (pathname: string) =>
  (request: Request): boolean =>
    request.method() === 'GET' &&
    ['document', 'fetch'].includes(request.resourceType()) &&
    new URL(request.url()).pathname === pathname

/**
 * E2E Tests for a STANDALONE page `button` dispatching a `type: 'fetch'` action
 * with its dispatch modes and its confirm gate.
 *
 * Source: docs/user-stories/as-developer/pages/interactivity/interactive-patterns.md
 *   → US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-FETCH-BUTTON
 * Schema: src/domain/models/app/pages/components/action.ts
 *   → FetchActionSchema (`mode`, `confirm`, `confirmMessage`, `filename`)
 *   src/domain/models/app/pages/components/component-types/interactive/button.ts
 *   → buttonFields (`confirm` gates the action; `action` accepts a FetchAction)
 *
 * What this proves (the generic capability, on a PLAIN app — no auth, no admin):
 *   1. mode: download — a standalone button whose fetch action is `mode: download`
 *      saves a NATIVE file named by `filename` (a browser `download` event), NOT a
 *      background fetch+toast.
 *   2. confirm gate — a standalone button with a top-level `confirm` prompt over a
 *      destructive `method: DELETE` fetch surfaces an inline `alertdialog` before
 *      dispatching: cancelling suppresses the DELETE, confirming fires exactly one.
 *
 * The shared client action runtime (`src/presentation/islands/runtime/action-executor.ts`,
 * `executeFetchAction`) serves the table per-row action path and the STANDALONE button path alike.
 */

/** The destructive-confirm prompt; becomes the inline alertdialog's accessible name. */
const CONFIRM_MESSAGE = 'Cette action est irréversible. Confirmer la suppression du projet ?'

/** Matches the record-scoped DELETE `/api/tables/projects/records/<id>` (NOT the list `/records`). */
const DELETE_PATTERN = /\/api\/tables\/projects\/records\/[^/?]+/

/** One seeded project so the export GET returns a non-empty archive and id 1 exists. */
const PROJECT_ROWS = ["INSERT INTO projects (title) VALUES ('Apollo')"]

/**
 * A single PLAIN app (no auth, no admin) with TWO standalone fetch-action buttons:
 *  - an export button whose fetch action is `mode: download` + `filename` (the
 *    download capability);
 *  - a destructive delete button with a top-level `confirm` prompt over a
 *    `method: DELETE` fetch (the confirm-gate capability). The delete asserts the
 *    REQUEST, never a server-side effect, so it needs no auth/permission setup.
 */
const buttonFetchApp = {
  name: 'standalone-button-fetch-app',
  tables: [
    {
      name: 'projects',
      fields: [{ name: 'title', type: 'single-line-text' }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: '1',
      name: 'projects',
      path: '/',
      meta: { lang: 'fr-FR', title: 'Projets', description: 'Projets' },
      components: [
        // mode: download — saves a native file named by `filename`.
        {
          type: 'button',
          content: 'Exporter les projets',
          props: { id: 'export-btn' },
          action: {
            type: 'fetch',
            mode: 'download',
            url: '/api/tables/projects/records',
            filename: 'projets.json',
          },
        },
        // confirm-gated destructive fetch — a DELETE behind the top-level `confirm`.
        {
          type: 'button',
          content: 'Supprimer le projet',
          confirm: CONFIRM_MESSAGE,
          props: { id: 'delete-btn' },
          action: {
            type: 'fetch',
            method: 'DELETE',
            url: '/api/tables/projects/records/1',
            onSuccess: { type: 'toast', variant: 'success', message: 'Projet supprimé' },
          },
        },
      ],
    },
  ],
} as const

// ── The fetch button while its request is on its way ─────────────────────────
//
// A standalone fetch button says its request is on its way, and a second press sends nothing more.
// Each spec answers the request itself, held at a gate, so the state lasts exactly as long as the
// spec looks at it.

/** An accounts page whose Ban button posts to a moderation endpoint, in English and French. */
const moderationApp = (lang: 'en-GB' | 'fr-FR') =>
  ({
    name: 'moderation-app',
    languages: {
      default: 'en',
      supported: [
        { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' },
        { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
      ],
      translations: {
        en: { 'users.banning': 'Banning the account…' },
        fr: { 'users.banning': 'Bannissement…' },
      },
    },
    pages: [
      {
        name: 'accounts',
        path: '/accounts',
        meta: { lang, title: 'Accounts', description: 'Moderate the accounts' },
        components: [
          {
            type: 'button',
            content: 'Ban the account',
            props: { id: 'ban-btn' },
            action: {
              type: 'fetch',
              url: '/api/moderation/ban',
              method: 'POST',
              body: { account: 'spam-bot-42' },
              onSuccess: { type: 'toast', variant: 'success', message: 'Account banned' },
              onError: { type: 'toast', variant: 'error', message: 'Could not ban the account' },
            },
          },
          {
            type: 'button',
            content: 'Archive the account',
            props: { id: 'archive-btn' },
            action: {
              type: 'fetch',
              url: '/api/moderation/archive',
              method: 'POST',
              pendingLabel: '$t:users.banning',
              onError: {
                type: 'toast',
                variant: 'error',
                message: 'Could not archive the account',
              },
            },
          },
          {
            type: 'button',
            content: 'Recount the reports',
            props: { id: 'recount-btn' },
            action: {
              type: 'fetch',
              url: '/api/moderation/recount',
              method: 'POST',
              onSuccess: {
                type: 'toast',
                variant: 'success',
                message: 'Reports recounted',
                reload: true,
              },
            },
          },
        ],
      },
    ],
  }) as const

// ── The cursor while a control is busy ─────────────────────────
//
// A pending control is `aria-disabled` and `aria-busy`, never natively
// `disabled` (it keeps the focus), so the base `button:not(:disabled)` rule alone would show the
// pointer hand over a button that does nothing. While it is busy the cursor says so; at rest it is
// the pointer again.

/** The cursor drawn over a control. */
const cursorOver = (control: Locator): Promise<string> =>
  control.evaluate((el) => getComputedStyle(el).cursor)

test.describe('US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-FETCH-BUTTON: standalone button fetch action (download + confirm gate)', () => {
  test(
    'APP-PAGES-INTERACTIVE-FETCH-BUTTON-001: a standalone button with action mode: download saves a native file named by filename (not a background fetch+toast)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a plain page with a standalone button whose fetch action is mode: download
      await startServerWithSchema(buttonFetchApp)
      await executeQuery(PROJECT_ROWS)
      await page.goto('/')

      // The export GET must actually fire (proving the global fetch-button handler
      // bound and ran)...
      const exportReq = page.waitForRequest(
        (req) => req.url().includes('/api/tables/projects/records') && req.method() === 'GET'
      )
      // ...but the discriminating capability is that a NATIVE browser download is
      // emitted (mode: download + filename), not a background fetch that paints a toast.
      const download = page.waitForEvent('download')

      // WHEN: the operator clicks the export button
      await page.getByRole('button', { name: 'Exporter les projets' }).click()

      // THEN: the export endpoint is consulted AND the browser saves the archive
      // under the config `filename`.
      await exportReq
      const file = await download
      expect(file.suggestedFilename()).toBe('projets.json')
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-FETCH-BUTTON-002: a standalone button confirm gate suppresses the destructive fetch on cancel and fires exactly one DELETE on confirm',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a plain page with a destructive delete button gated by a top-level `confirm`
      await startServerWithSchema(buttonFetchApp)
      await executeQuery(PROJECT_ROWS)

      // Record every record-scoped DELETE so we can assert the gate's effect on dispatch.
      const deleteRequests: string[] = []
      page.on('request', (req) => {
        if (req.method() === 'DELETE' && DELETE_PATTERN.test(req.url())) {
          deleteRequests.push(req.url())
        }
      })

      await page.goto('/')
      // Reference the TRIGGER by id so it stays distinct from the in-dialog confirm
      // affordance (which re-uses the same "Supprimer le projet" label).
      const deleteButton = page.locator('#delete-btn')

      // WHEN: the operator clicks the destructive button, an inline alertdialog gate
      // opens (its accessible name IS the `confirm` prompt) — the action has NOT
      // dispatched yet.
      await deleteButton.click()
      const confirm = page.getByRole('alertdialog', { name: CONFIRM_MESSAGE })
      await expect(confirm).toBeVisible()

      // AND: cancelling the gate dismisses it WITHOUT dispatching the DELETE
      await confirm.getByRole('button', { name: 'Annuler' }).click()
      await expect(confirm).toBeHidden()
      expect(deleteRequests).toHaveLength(0)

      // WHEN: the operator re-opens the gate and CONFIRMS (the confirm affordance
      // re-uses the button label, the action-cell analog)
      await deleteButton.click()
      const reopened = page.getByRole('alertdialog', { name: CONFIRM_MESSAGE })
      const deleteReq = page.waitForRequest(
        (req) => req.method() === 'DELETE' && DELETE_PATTERN.test(req.url())
      )
      await reopened.getByRole('button', { name: 'Supprimer le projet' }).click()

      // THEN: exactly one DELETE is dispatched to the record endpoint — the confirm
      // gate released the destructive fetch.
      const del = await deleteReq
      expect(del.url()).toContain('/api/tables/projects/records/1')
      expect(deleteRequests).toHaveLength(1)
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one optimized workflow over the standalone-button
  // fetch capabilities, dual-dialect (the export GET + delete hit the
  // dialect-sensitive record endpoints, so both engines are exercised end to end).
  // Behaviour-only (no visual baseline), mirroring the sibling oauth-action-mode
  // eachDialect regression — the surface is a trivial two-button page.
  // ==========================================================================
  eachDialect('US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-FETCH-BUTTON regression', (dialect) => {
    test(
      `APP-PAGES-INTERACTIVE-FETCH-BUTTON-REGRESSION: a standalone button downloads via mode: download, then deletes behind a confirm gate (cancel suppresses, confirm fires) on ${dialect}`,
      { tag: ['@regression', '@domain:pages'] },
      async ({ page, startServerWithSchema, executeQuery, signUp, signIn }) => {
        await startServerWithSchema(buttonFetchApp, { databaseEngine: dialect })
        await executeQuery(PROJECT_ROWS)

        const deleteRequests: string[] = []
        page.on('request', (req) => {
          if (req.method() === 'DELETE' && DELETE_PATTERN.test(req.url())) {
            deleteRequests.push(req.url())
          }
        })

        await page.goto('/')

        await test.step('APP-PAGES-INTERACTIVE-FETCH-BUTTON-001: mode: download saves a native file named by filename', async () => {
          const exportReq = page.waitForRequest(
            (req) => req.url().includes('/api/tables/projects/records') && req.method() === 'GET'
          )
          const download = page.waitForEvent('download')
          await page.getByRole('button', { name: 'Exporter les projets' }).click()
          await exportReq
          const file = await download
          expect(file.suggestedFilename()).toBe('projets.json')
        })

        await test.step('APP-PAGES-INTERACTIVE-FETCH-BUTTON-002: confirm gate suppresses on cancel, fires exactly one DELETE on confirm', async () => {
          const deleteButton = page.locator('#delete-btn')
          await deleteButton.click()
          const confirm = page.getByRole('alertdialog', { name: CONFIRM_MESSAGE })
          await expect(confirm).toBeVisible()
          await confirm.getByRole('button', { name: 'Annuler' }).click()
          await expect(confirm).toBeHidden()
          expect(deleteRequests).toHaveLength(0)

          await deleteButton.click()
          const reopened = page.getByRole('alertdialog', { name: CONFIRM_MESSAGE })
          const deleteReq = page.waitForRequest(
            (req) => req.method() === 'DELETE' && DELETE_PATTERN.test(req.url())
          )
          await reopened.getByRole('button', { name: 'Supprimer le projet' }).click()
          await deleteReq
          expect(deleteRequests).toHaveLength(1)
        })

        {
          // APP-PAGES-INTERACTIVE-FETCH-BUTTON-PENDING-REGRESSION: the in-flight state, on its own app
          await test.step('APP-PAGES-INTERACTIVE-FETCH-BUTTON-PENDING-REGRESSION: boot the English accounts page', async () => {
            await startServerWithSchema(moderationApp('en-GB'), { freshDatabase: true })
          })

          await test.step('APP-PAGES-INTERACTIVE-FETCH-BUTTON-003: one press, one request, Sending… meanwhile', async () => {
            const ban = await holdRequests(page, '**/api/moderation/ban', {
              answer: { status: 200, body: { banned: true } },
            })
            await page.goto('/accounts')
            const banButton = page.locator('#ban-btn')
            await banButton.click()
            await expectInFlight(banButton, 'Sending…')
            await pressAgain(page, banButton)
            await ban.reached(1)
            ban.release()
            await expectAtRest(banButton, 'Ban the account')
            expect(ban.count()).toBe(1)
          })

          await test.step('APP-PAGES-INTERACTIVE-FETCH-BUTTON-004: the configured word, and a refusal gives the button back focused', async () => {
            const archive = await holdRequests(page, '**/api/moderation/archive', {
              answer: { status: 409, body: { error: 'The account has open invoices' } },
            })
            const archiveButton = page.locator('#archive-btn')
            await archiveButton.click()
            await expectInFlight(archiveButton, 'Banning the account…')
            archive.release()
            await expectAtRest(archiveButton, 'Archive the account')
            await expect(archiveButton).toBeFocused()
          })

          await test.step('APP-PAGES-INTERACTIVE-FETCH-BUTTON-005: a reloading button stays in flight until the page reloads', async () => {
            const recount = await holdRequests(page, '**/api/moderation/recount', {
              answer: { status: 200, body: { reports: 12 } },
            })
            await page.goto('/accounts')
            const recountButton = page.locator('#recount-btn')
            await recountButton.click()
            await expectInFlight(recountButton, 'Sending…')
            const released = await watchPendingRelease(page, '#recount-btn')
            const reloaded = page.waitForRequest(pageReadAgain('/accounts'))
            recount.release()
            await reloaded
            expect(released()).toBe(false)
          })
        }

        await test.step('APP-PAGES-INTERACTIVE-FETCH-BUTTON-008: close on a button in no overlay succeeds without an error', async () => {
          await startServerWithSchema(invoiceDeskApp, {
            freshDatabase: true,
            databaseEngine: dialect,
          })
          await answerWith(page, RATES_ENDPOINT, 200, { eur: 1, usd: 1.09 })
          const errors: string[] = []
          page.on('pageerror', (error) => errors.push(error.message))
          await page.goto('/invoices')
          const refresh = page.getByRole('button', { name: 'Refresh the rates' })
          await refresh.click()
          await expect(page.locator('[data-toast]', { hasText: 'Rates refreshed' })).toBeVisible()
          await expect(page).toHaveURL('/invoices')
          await expect(refresh).toBeEnabled()
          expect(errors).toEqual([])
        })

        await test.step('APP-PAGES-INTERACTIVE-FETCH-BUTTON-OUTCOME-REGRESSION + APP-PAGES-INTERACTIVE-FETCH-BUTTON-007: the dialog closes after its toast, and stays open on a refusal', async () => {
          await answerWith(page, INVOICES_ENDPOINT, 201, { id: 'inv_2042' })
          await page.goto('/invoices')
          await page.locator('#open-draft-dialog').click()
          const dialog = page.getByRole('dialog', { name: 'New draft' })
          await dialog.getByRole('button', { name: 'Save the draft' }).click()
          await expect(page.locator('[data-toast]', { hasText: 'Draft saved' })).toBeVisible()
          await expect(dialog).toBeHidden()
          await answerWith(page, INVOICES_ENDPOINT, 500, { error: 'Storage is full' })
          await page.locator('#open-draft-dialog').click()
          await dialog.getByRole('button', { name: 'Save the draft' }).click()
          await expect(
            page.locator('[data-toast]', { hasText: 'The draft could not be saved' })
          ).toBeVisible()
          await expect(dialog).toBeVisible()
        })

        await test.step('APP-PAGES-INTERACTIVE-FETCH-BUTTON-006: the new invoice opens from the body, and a refusal stays', async () => {
          await answerWith(page, INVOICES_ENDPOINT, 422, { error: 'The client has no address' })
          await page.goto('/invoices')
          await page.getByRole('button', { name: 'Create the invoice' }).click()
          await expect(
            page.locator('[data-toast]', { hasText: 'The invoice could not be created' })
          ).toBeVisible()
          await expect(page).toHaveURL('/invoices')
          await answerWith(page, INVOICES_ENDPOINT, 201, { id: 'inv_2041', total: 1250 })
          await page.getByRole('button', { name: 'Create the invoice' }).click()
          await expect(page).toHaveURL('/invoices/inv_2041')
        })

        await test.step('APP-PAGES-INTERACTIVE-FETCH-BUTTON-020: the page’s segment is one segment of the request address and of the toast action’s, or nothing is sent', async () => {
          // Same boot: the invoice file offers "Send the invoice"
          const posted = await recordInvoicePosts(page)
          await page.goto('/invoices/INV%202041')
          await page.getByRole('button', { name: 'Send the invoice' }).click()
          const sent = page.locator('[data-toast]', { hasText: 'Invoice sent' })
          await sent.getByRole('button', { name: 'Undo' }).click()
          await expect
            .poll(() => posted)
            .toEqual(['/api/mock/invoices/INV%202041/send', '/api/mock/invoices/INV%202041/unsend'])
          await page.goto('/invoices/2026%2F041')
          await page.getByRole('button', { name: 'Send the invoice' }).click()
          await expect(
            page.locator('[data-toast]', { hasText: 'The invoice could not be sent' })
          ).toBeVisible()
          expect(posted).toHaveLength(2)
        })

        await test.step('APP-PAGES-INTERACTIVE-FETCH-BUTTON-CURSOR-REGRESSION + APP-PAGES-INTERACTIVE-FETCH-BUTTON-009: progress while busy, pointer at rest', async () => {
          await startServerWithSchema(moderationApp('en-GB'), { freshDatabase: true })
          const ban = await holdRequests(page, '**/api/moderation/ban', {
            answer: { status: 200, body: { banned: true } },
          })
          await page.goto('/accounts')
          const banButton = page.locator('#ban-btn')
          expect(await cursorOver(banButton)).toBe('pointer')
          await banButton.click()
          await expectInFlight(banButton, 'Sending…')
          expect(await cursorOver(banButton)).toBe('progress')
          ban.release()
          await expectAtRest(banButton, 'Ban the account')
          expect(await cursorOver(banButton)).toBe('pointer')
        })

        {
          // The picker steps share ONE pipeline boot: their writes are mocked
          // and change no row. Each step drops the routes the last one mocked.
          const pipelineBoot = (app: Parameters<typeof startServerWithSchema>[0]) =>
            startServerWithSchema(app, { freshDatabase: true, databaseEngine: dialect })

          await test.step('APP-PAGES-INTERACTIVE-FETCH-BUTTON-010: a record-bound picker is pre-filled and sends the pick in place of its field', async () => {
            await page.unrouteAll({ behavior: 'ignoreErrors' })
            await startPipeline({ executeQuery, dialect, boot: pipelineBoot })
            await expectSinglePickCommits(page)
          })

          await test.step('APP-PAGES-INTERACTIVE-FETCH-BUTTON-011: a multiple picker sends the picked list, or an empty one', async () => {
            await page.unrouteAll({ behavior: 'ignoreErrors' })
            await expectMultiplePickCommits(page)
          })

          await test.step('APP-PAGES-INTERACTIVE-FETCH-BUTTON-012: each row-template button is pre-filled from its own record', async () => {
            await page.unrouteAll({ behavior: 'ignoreErrors' })
            await expectPickerPrefilledPerRecord(page)
          })

          await test.step('APP-PAGES-INTERACTIVE-FETCH-BUTTON-013: a refused pick shows the destructive toast', async () => {
            await page.unrouteAll({ behavior: 'ignoreErrors' })
            await expectRefusedPickShowsDestructiveToast(page)
          })

          await test.step('APP-PAGES-INTERACTIVE-FETCH-BUTTON-014: a picker off a record, or with no options, is refused', async () => {
            await expectUnboundPickerRefused({ boot: pipelineBoot })
          })

          await test.step('APP-PAGES-INTERACTIVE-FETCH-BUTTON-016: a picker in front of an action that is not a fetch is refused', async () => {
            await expectNonFetchPickerRefused({ boot: pipelineBoot })
          })

          await test.step('APP-PAGES-INTERACTIVE-FETCH-BUTTON-015: a picker in a system-read row survives its region re-reading itself', async () => {
            await page.unrouteAll({ behavior: 'ignoreErrors' })
            await expectSystemRowPickerSurvivesRefetch({
              page,
              signUp,
              signIn,
              bootWithAdmin: (app) =>
                startServerWithSchema(app, {
                  freshDatabase: true,
                  databaseEngine: dialect,
                  adminBootstrap: TEAM_ADMIN,
                }),
            })
          })
        }

        await test.step('APP-PAGES-INTERACTIVE-FETCH-BUTTON-018: bindTo on a fetch action whose mode is fetch is refused at startup, naming the button', async () => {
          await page.unrouteAll({ behavior: 'ignoreErrors' })
          await expect(
            startServerWithSchema(filteredExportApp('fetch'), {
              freshDatabase: true,
              databaseEngine: dialect,
            })
          ).rejects.toThrow(/Export CSV[\s\S]*bindTo[\s\S]*download[\s\S]*navigate/)
        })

        await test.step('APP-PAGES-INTERACTIVE-FETCH-BUTTON-017: a download button with bindTo requests its url with the channel’s current params', async () => {
          await startServerWithSchema(filteredExportApp('download'), {
            freshDatabase: true,
            databaseEngine: dialect,
          })
          const asked = await answerExports(page)
          await page.goto('/')
          await page.getByLabel('Status').selectOption('paid')
          await page.getByPlaceholder('Search invoices...').fill('0042')
          const download = page.waitForEvent('download')
          await page.getByRole('button', { name: 'Export CSV' }).click()
          expect((await download).suggestedFilename()).toBe('invoices.csv')
          expect(asked[0]!.getAll('status')).toEqual(['paid'])
          expect(asked[0]!.get('q')).toBe('0042')

          await page.getByLabel('Status').selectOption('')
          await page.getByPlaceholder('Search invoices...').fill('')
          const second = page.waitForEvent('download')
          await page.getByRole('button', { name: 'Export CSV' }).click()
          await second
          expect(asked[1]!.getAll('status')).toEqual(['all'])
          expect(asked[1]!.has('q')).toBe(false)
        })

        await test.step('APP-PAGES-INTERACTIVE-FETCH-BUTTON-019: a download button reading a channel nothing publishes is a warning naming it, and a channel only it reads is heard', async () => {
          const warned = await validateOutput(exportReadingChannel('invoice-filters', true))
          expect(warned.exitCode, warned.output).toBe(0)
          expect(warned.output).toMatch(/Export CSV[\s\S]*invoice-filters/)
          expect(warned.output).toMatch(/check the spelling/)
          const readByButton = await validateOutput(exportReadingChannel('invoice-filter', false))
          expect(readByButton.exitCode, readByButton.output).toBe(0)
          expect(readByButton.output).not.toMatch(/nothing listens/)
        })
      }
    )
  })
})

test.describe('US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-FETCH-BUTTON: the fetch button while its request is on its way', () => {
  test(
    'APP-PAGES-INTERACTIVE-FETCH-BUTTON-003: a fetch button is disabled, busy, spinning and reads Sending… until answered, and a second press sends nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the accounts page, its ban request held and then answered with success
      await startServerWithSchema(moderationApp('en-GB'))
      const ban = await holdRequests(page, '**/api/moderation/ban', {
        answer: { status: 200, body: { banned: true } },
      })
      await page.goto('/accounts')
      const banButton = page.locator('#ban-btn')

      // WHEN: the moderator presses Ban, then presses again and hits Enter on it
      await banButton.click()
      await expectInFlight(banButton, 'Sending…')
      await pressAgain(page, banButton)
      await banButton.press('Enter')

      // THEN: one request left the page
      expect(ban.count()).toBe(1)

      // WHEN: the answer arrives
      ban.release()

      // THEN: the button reads its own label again and the success toast shows
      await expectAtRest(banButton, 'Ban the account')
      await expect(page.locator('[data-toast]', { hasText: 'Account banned' })).toBeVisible()
      expect(ban.count()).toBe(1)
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-FETCH-BUTTON-004: a fetch button pendingLabel reads through a $t: key, and a refused request gives the button back with focus and shows onError',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the French accounts page, whose archive request the server refuses
      await startServerWithSchema(moderationApp('fr-FR'))
      const archive = await holdRequests(page, '**/api/moderation/archive', {
        answer: { status: 409, body: { error: 'The account has open invoices' } },
      })
      await page.goto('/accounts')
      const archiveButton = page.locator('#archive-btn')
      const toasts = await recordToasts(page)

      // WHEN: the moderator presses Archive
      await archiveButton.click()

      // THEN: the configured word shows, translated, never the raw key
      await expectInFlight(archiveButton, 'Bannissement…')

      // WHEN: the refusal comes back
      archive.release()

      // THEN: the button is given back with the focus on it, and only the error toast showed
      await expectAtRest(archiveButton, 'Archive the account')
      await expect(archiveButton).toBeFocused()
      await expect(
        page.locator('[data-toast]', { hasText: 'Could not archive the account' })
      ).toBeVisible()
      expect(await toasts()).toEqual(['Could not archive the account'])
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-FETCH-BUTTON-005: a fetch button whose success reloads the page stays in flight until the page reloads',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the accounts page, whose Recount button reloads the page once
      // the reports are recounted, with that request held open
      await startServerWithSchema(moderationApp('en-GB'))
      const recount = await holdRequests(page, '**/api/moderation/recount', {
        answer: { status: 200, body: { reports: 12 } },
      })
      await page.goto('/accounts')
      const recountButton = page.locator('#recount-btn')

      // WHEN: the moderator presses Recount
      await recountButton.click()
      await expectInFlight(recountButton, 'Sending…')
      const released = await watchPendingRelease(page, '#recount-btn')
      const reloaded = page.waitForRequest(pageReadAgain('/accounts'))

      // WHEN: the request is answered
      recount.release()

      // THEN: the page is read again (in place, DEC-1667 point 10), and the
      // button never came back in between
      await reloaded
      expect(released()).toBe(false)
    }
  )
})

// ── What a fetch button does once it is answered ────────────────────────────
//
// A fetch button's success slot takes the two exits every page action shares:
// `close` (the overlay the button sits in) and `navigate` (which may read the
// body the request returned through `$response.<field>`). Both run after the
// toast, `close` first; a refused request runs neither.

const INVOICES_ENDPOINT = /\/api\/mock\/invoices(\?|$)/
const RATES_ENDPOINT = /\/api\/mock\/rates(\?|$)/

/** Answer every POST to `url` with `status` and `body`, replacing any earlier answer. */
async function answerWith(
  page: Page,
  url: RegExp,
  status: number,
  body: Record<string, unknown>
): Promise<void> {
  await page.unroute(url)
  await page.route(url, (route) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
  )
}

/** An invoice desk: a create button on the page, the same in a dialog, and a rates refresh. */
const invoiceDeskApp = {
  name: 'invoice-desk',
  pages: [
    {
      id: 'invoices',
      name: 'invoices',
      path: '/invoices',
      meta: { lang: 'en-GB', title: 'Invoices', description: 'Open invoices' },
      components: [
        {
          type: 'button',
          content: 'Create the invoice',
          action: {
            type: 'fetch',
            method: 'POST',
            url: '/api/mock/invoices',
            onSuccess: {
              type: 'toast',
              variant: 'success',
              message: 'Invoice created',
              navigate: '/invoices/$response.id',
            },
            onError: {
              type: 'toast',
              variant: 'destructive',
              message: 'The invoice could not be created',
            },
          },
        },
        {
          type: 'button',
          props: {
            id: 'open-draft-dialog',
            label: 'New draft',
            interactions: { click: { modal: 'draft-dialog' } },
          },
        },
        {
          type: 'dialog',
          props: { id: 'draft-dialog', title: 'New draft' },
          children: [
            { type: 'text', element: 'p', content: 'The draft keeps the last client.' },
            {
              type: 'button',
              content: 'Save the draft',
              action: {
                type: 'fetch',
                method: 'POST',
                url: '/api/mock/invoices',
                onSuccess: { type: 'toast', message: 'Draft saved', close: true },
                onError: {
                  type: 'toast',
                  variant: 'destructive',
                  message: 'The draft could not be saved',
                },
              },
            },
          ],
        },
        {
          type: 'button',
          content: 'Refresh the rates',
          action: {
            type: 'fetch',
            method: 'POST',
            url: '/api/mock/rates',
            onSuccess: { type: 'toast', message: 'Rates refreshed', close: true },
          },
        },
      ],
    },
    {
      id: 'invoice',
      name: 'invoice',
      path: '/invoices/:id',
      meta: { lang: 'en-GB', title: 'Invoice', description: 'One invoice' },
      components: [
        { type: 'text', element: 'h1', content: 'Invoice file' },
        {
          // -020: the address of the request, and of the toast's own action,
          // take the invoice the page is for
          type: 'button',
          content: 'Send the invoice',
          action: {
            type: 'fetch',
            method: 'POST',
            url: '/api/mock/invoices/$param.id/send',
            onSuccess: {
              type: 'toast',
              message: 'Invoice sent',
              actionLabel: 'Undo',
              actionUrl: '/api/mock/invoices/$param.id/unsend',
            },
            onError: {
              type: 'toast',
              variant: 'destructive',
              message: 'The invoice could not be sent',
            },
          },
        },
      ],
    },
  ],
}

/** Record the path of every POST under one invoice, and answer it 200. */
async function recordInvoicePosts(page: Page): Promise<string[]> {
  const posted: string[] = []
  await page.route(/\/api\/mock\/invoices\/.+/, async (route) => {
    posted.push(new URL(route.request().url()).pathname)
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' })
  })
  return posted
}

test.describe('US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-FETCH-BUTTON: once the request is answered', () => {
  test(
    'APP-PAGES-INTERACTIVE-FETCH-BUTTON-006: a fetch button whose onSuccess.navigate reads $response goes to the address built from the body, and a refused request does not navigate',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the invoice desk, whose endpoint answers with the created invoice
      await startServerWithSchema(invoiceDeskApp)
      await answerWith(page, INVOICES_ENDPOINT, 201, { id: 'inv_2041', total: 1250 })
      await page.goto('/invoices')

      // WHEN: the operator creates an invoice
      await page.getByRole('button', { name: 'Create the invoice' }).click()

      // THEN: the success is confirmed, then the browser opens the new invoice,
      // its id read from the body the request returned
      await expect(page.locator('[data-toast]', { hasText: 'Invoice created' })).toBeVisible()
      await expect(page).toHaveURL('/invoices/inv_2041')
      await expect(page.getByRole('heading', { name: 'Invoice file' })).toBeVisible()

      // GIVEN: the endpoint now refuses
      await answerWith(page, INVOICES_ENDPOINT, 422, { error: 'The client has no address' })
      await page.goto('/invoices')

      // WHEN: the operator tries again
      await page.getByRole('button', { name: 'Create the invoice' }).click()

      // THEN: the refusal is shown and the page stays
      await expect(
        page.locator('[data-toast]', { hasText: 'The invoice could not be created' })
      ).toBeVisible()
      await expect(page).toHaveURL('/invoices')
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-FETCH-BUTTON-007: a fetch button inside a dialog whose onSuccess sets close closes the dialog after its toast, and a refused request leaves it open',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the New draft dialog, open, whose endpoint saves the draft
      await startServerWithSchema(invoiceDeskApp)
      await answerWith(page, INVOICES_ENDPOINT, 201, { id: 'inv_2042' })
      await page.goto('/invoices')
      await page.locator('#open-draft-dialog').click()
      const dialog = page.getByRole('dialog', { name: 'New draft' })
      await expect(dialog).toBeVisible()

      // WHEN: the operator saves the draft from inside the dialog
      await dialog.getByRole('button', { name: 'Save the draft' }).click()

      // THEN: the save is confirmed and the dialog closes, on the same page
      await expect(page.locator('[data-toast]', { hasText: 'Draft saved' })).toBeVisible()
      await expect(dialog).toBeHidden()
      await expect(page).toHaveURL('/invoices')

      // GIVEN: the dialog open again, its endpoint now refusing
      await answerWith(page, INVOICES_ENDPOINT, 500, { error: 'Storage is full' })
      await page.locator('#open-draft-dialog').click()
      await expect(dialog).toBeVisible()

      // WHEN: the operator saves again
      await dialog.getByRole('button', { name: 'Save the draft' }).click()

      // THEN: the refusal is shown and the dialog stays open
      await expect(
        page.locator('[data-toast]', { hasText: 'The draft could not be saved' })
      ).toBeVisible()
      await expect(dialog).toBeVisible()
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-FETCH-BUTTON-008: a fetch button in no overlay that sets onSuccess.close succeeds like one that does not, with its toast, on the same page and without an error',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the invoice desk, its rates button sitting on the page itself
      await startServerWithSchema(invoiceDeskApp)
      await answerWith(page, RATES_ENDPOINT, 200, { eur: 1, usd: 1.09 })
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))
      await page.goto('/invoices')

      // WHEN: the operator refreshes the rates
      const refresh = page.getByRole('button', { name: 'Refresh the rates' })
      await refresh.click()

      // THEN: the refresh is confirmed, the page stays, the button is usable again
      await expect(page.locator('[data-toast]', { hasText: 'Rates refreshed' })).toBeVisible()
      await expect(page).toHaveURL('/invoices')
      await expect(refresh).toBeEnabled()

      // AND: closing nothing raised nothing
      expect(errors).toEqual([])
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-FETCH-BUTTON-020: a fetch button whose address takes the page’s segment requests the address its author wrote with the segment as one segment, as does the action button of its toast, and a segment that cannot be one sends nothing and shows onError',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the file of an invoice whose reference holds a space
      await startServerWithSchema(invoiceDeskApp)
      const posted = await recordInvoicePosts(page)
      await page.goto('/invoices/INV%202041')
      await expect(page.getByRole('heading', { name: 'Invoice file' })).toBeVisible()

      // WHEN: the operator sends it
      await page.getByRole('button', { name: 'Send the invoice' }).click()

      // THEN: the request went to the address the author wrote, the reference
      // in its place as one segment
      const sent = page.locator('[data-toast]', { hasText: 'Invoice sent' })
      await expect(sent).toBeVisible()
      expect(posted).toEqual(['/api/mock/invoices/INV%202041/send'])

      // WHEN: the operator takes it back from the toast
      await sent.getByRole('button', { name: 'Undo' }).click()

      // THEN: the toast's own request is addressed the same way
      await expect
        .poll(() => posted)
        .toEqual(['/api/mock/invoices/INV%202041/send', '/api/mock/invoices/INV%202041/unsend'])

      // GIVEN: the file of an invoice whose reference is written with a slash
      await page.goto('/invoices/2026%2F041')
      await expect(page.getByRole('heading', { name: 'Invoice file' })).toBeVisible()

      // WHEN: the operator sends it
      await page.getByRole('button', { name: 'Send the invoice' }).click()

      // THEN: the action fails as a refused request does, and nothing more was
      // sent — a value is one segment of the address, never two
      await expect(
        page.locator('[data-toast]', { hasText: 'The invoice could not be sent' })
      ).toBeVisible()
      expect(posted).toHaveLength(2)
    }
  )
})

test.describe('US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-FETCH-BUTTON: the cursor of a busy control', () => {
  test(
    'APP-PAGES-INTERACTIVE-FETCH-BUTTON-009: a fetch button shows the progress cursor while its request is on its way and the pointer again once answered',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the accounts page, its ban request held and then answered
      await startServerWithSchema(moderationApp('en-GB'))
      const ban = await holdRequests(page, '**/api/moderation/ban', {
        answer: { status: 200, body: { banned: true } },
      })
      await page.goto('/accounts')
      const banButton = page.locator('#ban-btn')

      // AND: at rest, the button shows the pointer — the control for the busy cursor
      expect(await cursorOver(banButton)).toBe('pointer')

      // WHEN: the moderator presses Ban and the request is on its way
      await banButton.click()
      await expectInFlight(banButton, 'Sending…')

      // THEN: the cursor over the busy button says it is working, not that it can be pressed
      expect(await cursorOver(banButton)).toBe('progress')

      // WHEN: the answer arrives
      ban.release()
      await expectAtRest(banButton, 'Ban the account')

      // THEN: the pointer is back
      expect(await cursorOver(banButton)).toBe('pointer')
    }
  )
})

// ----------------------------------------------------------------------------
// APP-PAGES-INTERACTIVE-FETCH-BUTTON-010 .. -014: a button that asks for a value first.
//
// A standalone `button` drawn on a record may carry the same `editSelect` a
// table row action takes: pressing it opens a menu named by `editSelect.label`,
// its options checked where the record's current `field` value is, and the
// pick replaces `$record.<field>` in the button's own `action`. The menu is the
// anatomy the row-actions menu already draws for a picker — radio items for one
// value (`menuitemradio`, picking commits), check items for a list
// (`menuitemcheckbox`, the `saveLabel` item commits).
//
// The writes go to a page-routed endpoint rather than the records API: what is
// under test is what the button SENDS, so the spec reads the request body, and
// a refusal is one status code away.
// ----------------------------------------------------------------------------

const DEAL_STAGE_ENDPOINT = /\/api\/mock\/deal-stage$/
const DEAL_LABELS_ENDPOINT = /\/api\/mock\/deal-labels$/

const changeStageButton = {
  type: 'button',
  label: 'Changer l’étape',
  editSelect: {
    field: 'stage',
    label: 'Étape',
    options: [
      { value: 'lead', label: 'Prospect' },
      { value: 'qualified', label: 'Qualifié' },
      { value: 'won', label: 'Gagné' },
    ],
  },
  action: {
    type: 'fetch',
    url: '/api/mock/deal-stage',
    method: 'POST',
    body: { id: '$record.id', name: '$record.name', stage: '$record.stage' },
    onSuccess: { type: 'toast', message: 'Étape mise à jour' },
    onError: { type: 'toast', variant: 'destructive', message: 'Étape refusée' },
  },
} as const

const changeLabelsButton = {
  type: 'button',
  label: 'Modifier les étiquettes',
  editSelect: {
    field: 'labels',
    label: 'Étiquettes',
    multiple: true,
    saveLabel: 'Enregistrer',
    options: [
      { value: 'priority', label: 'Prioritaire' },
      { value: 'renewal', label: 'Renouvellement' },
      { value: 'partner', label: 'Partenaire' },
    ],
  },
  action: {
    type: 'fetch',
    url: '/api/mock/deal-labels',
    method: 'PUT',
    body: { id: '$record.id', labels: '$record.labels' },
    onSuccess: { type: 'toast', message: 'Étiquettes mises à jour' },
  },
} as const

/**
 * A small sales pipeline: one page per deal, and a board listing every deal
 * with the stage button in its row template. Both bindings read the `deals`
 * table, so every button below sits under a record.
 */
const pipelineApp = (dealComponents: readonly unknown[], boardRow: readonly unknown[] = []) =>
  ({
    name: 'sales-pipeline',
    tables: [
      {
        name: 'deals',
        permissions: { read: 'all' },
        fields: [
          { name: 'name', type: 'single-line-text' },
          {
            name: 'stage',
            type: 'single-select',
            options: ['lead', 'qualified', 'won'],
          },
          {
            name: 'labels',
            type: 'multi-select',
            options: ['priority', 'renewal', 'partner'],
          },
        ],
      },
    ],
    pages: [
      {
        name: 'deal',
        path: '/deals/:id',
        meta: { lang: 'fr-FR', title: 'Affaire', description: 'Une affaire du pipeline' },
        components: [
          {
            type: 'container',
            dataSource: { table: 'deals', mode: 'single', param: 'id' },
            children: [{ type: 'text', element: 'h1', content: '$record.name' }, ...dealComponents],
          },
        ],
      },
      {
        name: 'board',
        path: '/deals',
        meta: { lang: 'fr-FR', title: 'Pipeline', description: 'Toutes les affaires' },
        components: [
          { type: 'text', element: 'h1', content: 'Pipeline' },
          {
            type: 'list',
            dataSource: { table: 'deals' },
            children: [
              {
                type: 'container',
                element: 'article',
                children: [{ type: 'text', element: 'h2', content: '$record.name' }, ...boardRow],
              },
            ],
          },
        ],
      },
    ],
  }) as const

type Dialect = 'postgres' | 'sqlite'

/**
 * Atelier Nord is qualified and tagged priority + renewal; Maison Roux is a
 * lead with no tag. A multi-select is a text array on PostgreSQL and a JSON
 * array on SQLite, so the tags are written in the engine's own literal.
 */
const pipelineDealRows = (dialect: Dialect): string[] => {
  const tags = (values: readonly string[]) =>
    dialect === 'sqlite'
      ? `'${JSON.stringify(values)}'`
      : values.length === 0
        ? 'ARRAY[]::text[]'
        : `ARRAY[${values.map((value) => `'${value}'`).join(', ')}]`
  return [
    `INSERT INTO deals (id, name, stage, labels) VALUES (7, 'Atelier Nord', 'qualified', ${tags(['priority', 'renewal'])})`,
    `INSERT INTO deals (id, name, stage, labels) VALUES (8, 'Maison Roux', 'lead', ${tags([])})`,
  ]
}

/** The deal page carries both pickers; the board carries the stage picker on each card. */
const PIPELINE_APP = pipelineApp([changeStageButton, changeLabelsButton], [changeStageButton])

/**
 * What a picker scenario needs: the page, a boot (the @spec boots plainly, the
 * regression on a fresh database of its dialect), the query runner, and the
 * dialect the seed is written for.
 */
interface PickerScenario {
  readonly boot: (app: Parameters<ServerFixtures['startServerWithSchema']>[0]) => Promise<unknown>
  readonly executeQuery: ServerFixtures['executeQuery']
  readonly dialect: Dialect
}

/**
 * Route one mocked write and keep every body it receives. `status` lets a spec
 * make the endpoint refuse.
 */
async function recordWrites(
  page: Page,
  endpoint: RegExp,
  status = 200
): Promise<Record<string, unknown>[]> {
  const bodies: Record<string, unknown>[] = []
  await page.route(endpoint, async (route) => {
    bodies.push(route.request().postDataJSON() as Record<string, unknown>)
    await route.fulfill({
      status,
      contentType: 'application/json',
      body: JSON.stringify(status < 400 ? { ok: true } : { error: 'Stage locked' }),
    })
  })
  return bodies
}

/**
 * Boot the pipeline and seed its two deals. The pickers' writes go to mocked
 * endpoints and change no row, so one boot serves every scenario below.
 */
const startPipeline = async ({ boot, executeQuery, dialect }: PickerScenario) => {
  await boot(PIPELINE_APP)
  await executeQuery(pipelineDealRows(dialect))
}

/** APP-PAGES-INTERACTIVE-FETCH-BUTTON-010, shared by the @spec and the regression. */
const expectSinglePickCommits = async (page: Page) => {
  // GIVEN: the page of Atelier Nord, a qualified deal (the pipeline is booted and seeded)
  const writes = await recordWrites(page, DEAL_STAGE_ENDPOINT)
  await page.goto('/deals/7')
  await expect(page.getByRole('heading', { name: 'Atelier Nord' })).toBeVisible()

  // WHEN: the seller presses Changer l’étape
  const button = page.getByRole('button', { name: 'Changer l’étape' })
  await button.click()

  // THEN: nothing is sent yet; a menu named Étape offers the three stages by
  // their labels, with the deal's own stage checked
  const stages = page.getByRole('menu', { name: 'Étape' })
  await expect(stages).toBeVisible()
  await expect(stages.getByRole('menuitemradio')).toHaveText(['Prospect', 'Qualifié', 'Gagné'])
  await expect(stages.getByRole('menuitemradio', { name: 'Qualifié' })).toHaveAttribute(
    'aria-checked',
    'true'
  )
  await expect(stages.getByRole('menuitemradio', { name: 'Gagné' })).toHaveAttribute(
    'aria-checked',
    'false'
  )
  expect(writes).toEqual([])

  // WHEN: she picks Gagné
  await stages.getByRole('menuitemradio', { name: 'Gagné' }).click()

  // THEN: the button's action is sent once, the pick in place of the stage and
  // every other record value unchanged
  await expect.poll(() => writes.length).toBe(1)
  expect({ ...writes[0], id: String(writes[0]?.['id']) }).toEqual({
    id: '7',
    name: 'Atelier Nord',
    stage: 'won',
  })

  // AND: the menu closes and the success toast shows
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(page.locator('[data-toast]', { hasText: 'Étape mise à jour' })).toBeVisible()
}

/** APP-PAGES-INTERACTIVE-FETCH-BUTTON-011, shared by the @spec and the regression. */
const expectMultiplePickCommits = async (page: Page) => {
  // GIVEN: Atelier Nord, tagged Prioritaire and Renouvellement (the pipeline is booted and seeded)
  const writes = await recordWrites(page, DEAL_LABELS_ENDPOINT)
  await page.goto('/deals/7')

  // WHEN: the seller presses Modifier les étiquettes
  await page.getByRole('button', { name: 'Modifier les étiquettes' }).click()

  // THEN: a menu named Étiquettes offers check items, the deal's two tags checked
  const labels = page.getByRole('menu', { name: 'Étiquettes' })
  await expect(labels.getByRole('menuitemcheckbox', { checked: true })).toHaveText([
    'Prioritaire',
    'Renouvellement',
  ])
  await expect(labels.getByRole('menuitemcheckbox', { name: 'Partenaire' })).toHaveAttribute(
    'aria-checked',
    'false'
  )

  // WHEN: she unchecks Prioritaire and checks Partenaire — nothing is sent until she saves
  await labels.getByRole('menuitemcheckbox', { name: 'Prioritaire' }).click()
  await labels.getByRole('menuitemcheckbox', { name: 'Partenaire' }).click()
  expect(writes).toEqual([])
  await labels.getByRole('menuitem', { name: 'Enregistrer', exact: true }).click()

  // THEN: the whole picked list is sent, in the order the options list them
  await expect.poll(() => writes.length).toBe(1)
  expect(writes[0]?.['labels']).toEqual(['renewal', 'partner'])
  await expect(page.locator('[data-toast]', { hasText: 'Étiquettes mises à jour' })).toBeVisible()

  // WHEN: on Maison Roux, which holds no tag, she saves with nothing checked
  await page.goto('/deals/8')
  await page.getByRole('button', { name: 'Modifier les étiquettes' }).click()
  const empty = page.getByRole('menu', { name: 'Étiquettes' })
  await expect(empty.getByRole('menuitemcheckbox', { checked: true })).toHaveCount(0)
  await empty.getByRole('menuitem', { name: 'Enregistrer', exact: true }).click()

  // THEN: an empty list is sent — "no tag" is an answer, not a cancelled edit
  await expect.poll(() => writes.length).toBe(2)
  expect(writes[1]?.['labels']).toEqual([])
}

/** APP-PAGES-INTERACTIVE-FETCH-BUTTON-012, shared by the @spec and the regression. */
const expectPickerPrefilledPerRecord = async (page: Page) => {
  // GIVEN: the board, each deal's card carrying its own stage button
  const writes = await recordWrites(page, DEAL_STAGE_ENDPOINT)
  await page.goto('/deals')
  const card = (name: string) =>
    page.locator('article').filter({ has: page.getByRole('heading', { name, exact: true }) })
  const nord = card('Atelier Nord')
  const roux = card('Maison Roux')

  // WHEN: the seller opens Maison Roux's picker
  await roux.getByRole('button', { name: 'Changer l’étape' }).click()

  // THEN: it is pre-filled from Maison Roux, not from the first card
  const stages = page.getByRole('menu', { name: 'Étape' })
  await expect(stages.getByRole('menuitemradio', { name: 'Prospect' })).toHaveAttribute(
    'aria-checked',
    'true'
  )
  await expect(stages.getByRole('menuitemradio', { name: 'Qualifié' })).toHaveAttribute(
    'aria-checked',
    'false'
  )

  // WHEN: she picks Qualifié
  await stages.getByRole('menuitemradio', { name: 'Qualifié' }).click()

  // THEN: the write names Maison Roux
  await expect.poll(() => writes.length).toBe(1)
  expect(String(writes[0]?.['id'])).toBe('8')
  expect(writes[0]?.['stage']).toBe('qualified')

  // AND (control): Atelier Nord's picker is pre-filled from its own record
  await nord.getByRole('button', { name: 'Changer l’étape' }).click()
  await expect(
    page.getByRole('menu', { name: 'Étape' }).getByRole('menuitemradio', { name: 'Qualifié' })
  ).toHaveAttribute('aria-checked', 'true')
  await expect(
    page.getByRole('menu', { name: 'Étape' }).getByRole('menuitemradio', { name: 'Prospect' })
  ).toHaveAttribute('aria-checked', 'false')
}

/** APP-PAGES-INTERACTIVE-FETCH-BUTTON-013, shared by the @spec and the regression. */
const expectRefusedPickShowsDestructiveToast = async (page: Page) => {
  // GIVEN: Atelier Nord's page, the stage endpoint refusing every write
  const writes = await recordWrites(page, DEAL_STAGE_ENDPOINT, 409)
  await page.goto('/deals/7')

  // WHEN: the seller picks Gagné
  const button = page.getByRole('button', { name: 'Changer l’étape' })
  await button.click()
  await page
    .getByRole('menu', { name: 'Étape' })
    .getByRole('menuitemradio', { name: 'Gagné' })
    .click()

  // THEN: the request was sent and refused, and the destructive onError toast says so
  await expect.poll(() => writes.length).toBe(1)
  await expect(
    page.locator('[data-toast][data-variant="destructive"]', { hasText: 'Étape refusée' })
  ).toBeVisible()

  // AND: the success toast never shows
  await expect(page.locator('[data-toast]', { hasText: 'Étape mise à jour' })).toHaveCount(0)

  // AND: the button is usable again, its picker still pre-filled from the stored stage
  await expect(button).toBeEnabled()
  await button.click()
  await expect(
    page.getByRole('menu', { name: 'Étape' }).getByRole('menuitemradio', { name: 'Qualifié' })
  ).toHaveAttribute('aria-checked', 'true')
}

/** APP-PAGES-INTERACTIVE-FETCH-BUTTON-014, shared by the @spec and the regression. */
const expectUnboundPickerRefused = async ({ boot }: Pick<PickerScenario, 'boot'>) => {
  // GIVEN: a toolbar button carrying a picker, outside any record binding. Its
  // action names no `$record` token, so the only thing wrong with it is the
  // picker: a `$record` reference off a record is refused by a rule of its own,
  // which would satisfy a looser assertion without the picker being judged.
  // WHEN: the app starts
  // THEN: it refuses, naming editSelect and the missing record binding
  await expect(
    boot({
      name: 'sales-pipeline-toolbar',
      tables: [{ name: 'deals', fields: [{ name: 'stage', type: 'single-line-text' }] }],
      pages: [
        {
          name: 'home',
          path: '/',
          components: [
            { type: 'text', element: 'h1', content: 'Pipeline' },
            {
              ...changeStageButton,
              action: {
                type: 'fetch',
                url: '/api/mock/deal-stage',
                method: 'POST',
                body: { source: 'toolbar' },
              },
            },
          ],
        },
      ],
    })
  ).rejects.toThrow(/editSelect[\s\S]*record-binding ancestor/)

  // GIVEN: a record-bound button whose picker declares neither options nor optionsSource
  // WHEN: the app starts
  // THEN: it refuses, naming the two keys of which one is required
  await expect(
    boot(
      pipelineApp([
        {
          ...changeStageButton,
          editSelect: { field: 'stage', label: 'Étape' },
        },
      ])
    )
  ).rejects.toThrow(/editSelect[\s\S]*options[\s\S]*optionsSource/)

  // AND (control): the same button under the deal's record binding starts
  await boot(PIPELINE_APP)
}

/**
 * APP-PAGES-INTERACTIVE-FETCH-BUTTON-016. The picker is drawn only in front of a `fetch` action: on
 * a button whose action is a `navigate` or a `crud` update it would be left out, the button
 * pressing straight through with nothing picked, so the config is refused. Each bad button below
 * sits under the deal's record binding with a valid picker, so the only thing wrong with it is the
 * action the picker would feed.
 */
const expectNonFetchPickerRefused = async ({ boot }: Pick<PickerScenario, 'boot'>) => {
  const refusalOf = async (action: Readonly<Record<string, unknown>>): Promise<string> => {
    const refusal = await boot(pipelineApp([{ ...changeStageButton, action }])).then(
      () => undefined,
      (error: unknown) => (error instanceof Error ? error.message : String(error))
    )
    expect(
      refusal,
      `an editSelect in front of a ${String(action['type'])} action must be refused`
    ).toBeDefined()
    return refusal!
  }

  // GIVEN: the deal page's stage button, its picker in front of a navigate action
  // WHEN: the app starts
  const navigateRefusal = await refusalOf({
    type: 'navigate',
    path: '/deals/$record.id?stage=$record.stage',
  })
  // THEN: it refuses, naming the button by its label, editSelect, and the fetch-only rule
  expect(navigateRefusal).toContain('Changer l’étape')
  expect(navigateRefusal).toMatch(/editSelect[\s\S]*\bfetch\b/)

  // GIVEN: the same button, its picker in front of a crud update of the deal
  // WHEN: the app starts
  const crudRefusal = await refusalOf({
    type: 'crud',
    operation: 'update',
    table: 'deals',
    data: { stage: '$record.stage' },
  })
  // THEN: it is refused the same way
  expect(crudRefusal).toContain('Changer l’étape')
  expect(crudRefusal).toMatch(/editSelect[\s\S]*\bfetch\b/)

  // AND (control): the same button in front of its fetch action starts
  await boot(PIPELINE_APP)
}

const TEAM_ADMIN = { email: 'nadia@atelier.example', password: 'AdminPass123!', name: 'Nadia' }
const TEAM_MEMBER = { email: 'leo@atelier.example', password: 'MemberPass123!', name: 'Léo' }
const SET_ROLE_ENDPOINT = /\/api\/mock\/set-role$/

/**
 * A team page whose cards are rows of a `dataSource.system` read — the account
 * directory, whose rows are flat (`id`, `email`, `role`) — each card carrying
 * a role picker. The region re-reads itself after a pick (the write redraws it), so the
 * markup the picker lives in is replaced under it.
 */
const teamApp = {
  name: 'atelier-team',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  pages: [
    {
      name: 'team',
      path: '/team',
      meta: { lang: 'en-GB', title: 'Team', description: 'Who works here' },
      components: [
        { type: 'text', element: 'h1', content: 'Team' },
        {
          type: 'container',
          props: { id: 'team-cards' },
          dataSource: { system: { endpoint: '/api/admin/users', rowsKey: 'users', idKey: 'id' } },
          children: [
            {
              type: 'container',
              element: 'article',
              children: [
                { type: 'text', element: 'h2', content: '$record.email' },
                {
                  type: 'button',
                  label: 'Change role',
                  editSelect: {
                    field: 'role',
                    label: 'Role',
                    options: [
                      { value: 'member', label: 'Member' },
                      { value: 'admin', label: 'Admin' },
                    ],
                  },
                  action: {
                    type: 'fetch',
                    url: '/api/mock/set-role',
                    method: 'POST',
                    body: { userId: '$record.id', role: '$record.role' },
                    onSuccess: { type: 'toast', message: 'Role updated' },
                  },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const

interface TeamScenario {
  readonly page: Page
  /** Boots the app with `TEAM_ADMIN` bootstrapped as its administrator. */
  readonly bootWithAdmin: PickerScenario['boot']
  readonly signUp: ServerFixtures['signUp']
  readonly signIn: ServerFixtures['signIn']
}

/** APP-PAGES-INTERACTIVE-FETCH-BUTTON-015, shared by the @spec and the regression. */
const expectSystemRowPickerSurvivesRefetch = async ({
  page,
  bootWithAdmin,
  signUp,
  signIn,
}: TeamScenario) => {
  // GIVEN: an administrator on the team page, Léo's card reading the member role
  await bootWithAdmin(teamApp)
  const { user: leo } = await signUp(TEAM_MEMBER)
  await signIn({ email: TEAM_ADMIN.email, password: TEAM_ADMIN.password })
  const writes = await recordWrites(page, SET_ROLE_ENDPOINT)
  await page.goto('/team')
  const leoCard = page
    .locator('article')
    .filter({ has: page.getByRole('heading', { name: TEAM_MEMBER.email, exact: true }) })

  // WHEN: Nadia opens the picker on Léo's card
  await leoCard.getByRole('button', { name: 'Change role' }).click()

  // THEN: it is pre-filled from the row the system read returned
  const roles = page.getByRole('menu', { name: 'Role' })
  await expect(roles.getByRole('menuitemradio', { name: 'Member' })).toHaveAttribute(
    'aria-checked',
    'true'
  )

  // WHEN: she picks Admin
  await roles.getByRole('menuitemradio', { name: 'Admin' }).click()

  // THEN: the write names Léo's id and the picked role
  await expect.poll(() => writes.length).toBe(1)
  expect(writes[0]).toEqual({ userId: leo.id, role: 'admin' })
  await expect(page.locator('[data-toast]', { hasText: 'Role updated' })).toBeVisible()

  // AND: once the region has re-read itself, the button in the new markup
  // still opens its picker — a swapped region keeps its behaviour, not only its
  // markup — pre-filled from the re-read row (the mocked write changed nothing)
  await leoCard.getByRole('button', { name: 'Change role' }).click()
  await expect(
    page.getByRole('menu', { name: 'Role' }).getByRole('menuitemradio', { name: 'Member' })
  ).toHaveAttribute('aria-checked', 'true')
}

test.describe('US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-FETCH-BUTTON: a button that asks for a value first', () => {
  test(
    'APP-PAGES-INTERACTIVE-FETCH-BUTTON-010: a record-bound button with editSelect opens a menu of the options with the record value checked, and picking one sends its action with the pick in place of that field',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a qualified deal's page
      // WHEN: the seller presses Changer l’étape and picks Gagné
      // THEN: the menu was pre-filled on Qualifié, and the action is sent with stage won
      await startPipeline({
        executeQuery,
        boot: (app) => startServerWithSchema(app),
        dialect: 'postgres',
      })
      await expectSinglePickCommits(page)
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-FETCH-BUTTON-011: with multiple, the menu holds check items preset to every value of the record list, and the save item sends the picked list in option order, an empty pick sending an empty list',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a deal tagged Prioritaire and Renouvellement
      // WHEN: the seller swaps Prioritaire for Partenaire and saves, then saves an untagged deal empty
      // THEN: the picked list, then an empty list, is sent
      await startPipeline({
        executeQuery,
        boot: (app) => startServerWithSchema(app),
        dialect: 'postgres',
      })
      await expectMultiplePickCommits(page)
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-FETCH-BUTTON-012: in a list row template each button is pre-filled from its own record and its pick is sent for that record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a board of two deals at different stages
      // WHEN: the seller opens the second card's picker and picks a stage
      // THEN: it was pre-filled from that deal, and the write names that deal
      await startPipeline({
        executeQuery,
        boot: (app) => startServerWithSchema(app),
        dialect: 'postgres',
      })
      await expectPickerPrefilledPerRecord(page)
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-FETCH-BUTTON-013: a pick whose request is refused shows the onError toast in the destructive style, never the onSuccess one, and gives the button back',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a deal page whose stage endpoint answers 409
      // WHEN: the seller picks a stage
      // THEN: the destructive toast shows, the success one does not, and the button works again
      await startPipeline({
        executeQuery,
        boot: (app) => startServerWithSchema(app),
        dialect: 'postgres',
      })
      await expectRefusedPickShowsDestructiveToast(page)
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-FETCH-BUTTON-014: a button editSelect with no record-binding ancestor, and one declaring neither options nor optionsSource, are refused at startup',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a picker on a toolbar button, then a record-bound picker with no options
      // WHEN: each app starts
      // THEN: each is refused, naming what is missing
      await expectUnboundPickerRefused({ boot: (app) => startServerWithSchema(app) })
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-FETCH-BUTTON-015: a button in a row template of a system read is pre-filled from its row and sends the pick for that row, and still opens its picker once the region has re-read itself',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
      // GIVEN: a team page whose cards are rows of the account directory read
      // WHEN: the administrator picks a role on a member's card, then opens the picker again
      // THEN: the picker was pre-filled from the row, the write names that account, and it still works after the re-read
      await expectSystemRowPickerSurvivesRefetch({
        page,
        bootWithAdmin: (app) => startServerWithSchema(app, { adminBootstrap: TEAM_ADMIN }),
        signUp,
        signIn,
      })
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-FETCH-BUTTON-016: a button editSelect in front of an action that is not a fetch is refused at startup, naming the button and the fetch-only rule',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a record-bound picker in front of a navigate action, then a crud update
      // WHEN: each app starts
      // THEN: each is refused, naming the button, editSelect and fetch
      await expectNonFetchPickerRefused({ boot: (app) => startServerWithSchema(app) })
    }
  )
})

// ── An export that carries the filters ───────────────────────────────────────
//
// A download button's `url` is fixed when the page is drawn, so on its own an Export CSV beside a
// filtered grid exports every row. `bindTo` lets the action read the channel the filters publish
// on, as a subscriber does (-017), and a page check refuses it beside `mode: fetch` (-018).

/** Where the export goes: answered by the spec itself, so only the request is under test. */
const EXPORT_PATH = '/api/mock/invoices/export'

/**
 * An invoices page: a status select and a search box publishing on one
 * channel, a grid subscribing to it, and an Export CSV download reading it.
 * The export's own `url` already carries `status=all`, which the select
 * replaces once a status is picked.
 */
const filteredExportApp = (mode: 'download' | 'fetch') =>
  ({
    name: 'filtered-export-app',
    tables: [
      {
        name: 'invoices',
        fields: [
          { name: 'reference', type: 'single-line-text' },
          { name: 'status', type: 'single-line-text' },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    pages: [
      {
        id: '1',
        name: 'invoices',
        path: '/',
        meta: { lang: 'en-US', title: 'Invoices', description: 'Invoices' },
        components: [
          {
            type: 'native-select',
            props: { id: 'status-filter', label: 'Status' },
            emptyOption: { label: 'All statuses' },
            options: [
              { label: 'Draft', value: 'draft' },
              { label: 'Paid', value: 'paid' },
            ],
            publishes: { bindTo: 'invoice-filter', param: 'status' },
          },
          {
            type: 'search-input',
            placeholder: 'Search invoices...',
            publishes: { bindTo: 'invoice-filter', param: 'q' },
          },
          {
            type: 'button',
            content: 'Export CSV',
            action: {
              type: 'fetch',
              mode,
              url: `${EXPORT_PATH}?format=csv&status=all`,
              filename: 'invoices.csv',
              bindTo: 'invoice-filter',
            },
          },
          {
            type: 'table',
            dataSource: { table: 'invoices', bindTo: 'invoice-filter', sharedFilter: {} },
            columns: [{ field: 'reference', label: 'Reference' }],
          },
        ],
      },
    ],
  }) as const

/**
 * The invoices page with its export reading `channel`, and with or without the
 * grid that listens on the filter channel.
 */
const exportReadingChannel = (channel: string, withGrid: boolean) => {
  const app = filteredExportApp('download')
  const [invoices] = app.pages
  const components = invoices.components.flatMap((component): readonly object[] => {
    if (component.type === 'button') {
      return [{ ...component, action: { ...component.action, bindTo: channel } }]
    }
    return component.type === 'table' && !withGrid ? [] : [component]
  })
  return { ...app, pages: [{ ...invoices, components }] }
}

/** Write `config` to a temp file and answer what `sovrium validate` printed, and its exit code. */
const validateOutput = async (
  config: object
): Promise<{ readonly exitCode: number | null; readonly output: string }> => {
  const path = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const { exitCode, stdout, stderr } = await captureCliCommand('validate', [path])
    return { exitCode, output: `${stdout}\n${stderr}` }
  } finally {
    await cleanupTempConfigFile(path)
  }
}

/** Answers every export request with a one-line CSV, and records the query each one carried. */
async function answerExports(page: Page): Promise<URLSearchParams[]> {
  const asked: URLSearchParams[] = []
  await page.route(`**${EXPORT_PATH}**`, async (route) => {
    asked.push(new URL(route.request().url()).searchParams)
    await route.fulfill({ status: 200, contentType: 'text/csv', body: 'reference\nINV-0042\n' })
  })
  return asked
}

test.describe('US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-FETCH-BUTTON: an export that carries the filters', () => {
  test(
    'APP-PAGES-INTERACTIVE-FETCH-BUTTON-017: a mode download button with bindTo requests its url with the channel’s current params, a channel param replacing the one in the url and a cleared control sending nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the invoices page, its export reading the filter channel
      await startServerWithSchema(filteredExportApp('download'))
      const asked = await answerExports(page)
      await page.goto('/')

      // WHEN: the reader picks Paid, searches for 0042 and exports
      await page.getByLabel('Status').selectOption('paid')
      await page.getByPlaceholder('Search invoices...').fill('0042')
      const download = page.waitForEvent('download')
      await page.getByRole('button', { name: 'Export CSV' }).click()

      // THEN: the file is saved, and its request carried the url's own format,
      // the picked status in place of the url's status=all, and the search
      expect((await download).suggestedFilename()).toBe('invoices.csv')
      expect(asked).toHaveLength(1)
      expect(asked[0]!.get('format')).toBe('csv')
      expect(asked[0]!.getAll('status')).toEqual(['paid'])
      expect(asked[0]!.get('q')).toBe('0042')

      // WHEN: the reader clears both controls and exports again
      await page.getByLabel('Status').selectOption('')
      await page.getByPlaceholder('Search invoices...').fill('')
      const second = page.waitForEvent('download')
      await page.getByRole('button', { name: 'Export CSV' }).click()
      await second

      // THEN: the request is the url as written: no search, the url's own status
      expect(asked).toHaveLength(2)
      expect(asked[1]!.getAll('status')).toEqual(['all'])
      expect(asked[1]!.has('q')).toBe(false)
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-FETCH-BUTTON-018: bindTo on a fetch action whose mode is fetch is refused at startup, naming the button, bindTo and the two modes that take it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the same export button, its mode a background fetch
      // WHEN: the app starts
      // THEN: it is refused, naming the button by its label, bindTo and the two modes
      await expect(startServerWithSchema(filteredExportApp('fetch'))).rejects.toThrow(
        /Export CSV[\s\S]*bindTo[\s\S]*download[\s\S]*navigate/
      )

      // AND (control): the same button as a download starts
      await startServerWithSchema(filteredExportApp('download'))
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-FETCH-BUTTON-019: a download button whose bindTo names a channel nothing on the page publishes is a load warning naming the button and the channel, and a channel only such a button reads is not reported as unheard',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: the invoices page, its export misspelling the channel its
      // controls publish on (invoice-filters for invoice-filter)
      const misspelt = exportReadingChannel('invoice-filters', true)

      // WHEN: the app is validated
      const warned = await validateOutput(misspelt)

      // THEN: it is accepted, with a warning naming the button and the channel
      // it reads, the same kind of warning a grid listening on an empty channel gets
      expect(warned.exitCode, warned.output).toBe(0)
      expect(warned.output).toMatch(
        /Export CSV[\s\S]*invoice-filters|invoice-filters[\s\S]*Export CSV/
      )
      expect(warned.output).toMatch(/check the spelling/)

      // AND (control): the correctly spelt page warns about nothing on its button
      const wired = await validateOutput(filteredExportApp('download'))
      expect(wired.exitCode, wired.output).toBe(0)
      expect(wired.output).not.toContain('invoice-filters')
      expect(wired.output).not.toContain('Export CSV')

      // GIVEN (control): the misspelt export and no grid, so nothing at all
      // reads the channel the controls publish on
      const unheard = await validateOutput(exportReadingChannel('invoice-filters', false))

      // THEN: the controls' channel is reported as unheard
      expect(unheard.output).toMatch(/"invoice-filter" and nothing listens to it/)

      // GIVEN: the export spelt right and no grid, so the button is the only reader
      const readByButton = await validateOutput(exportReadingChannel('invoice-filter', false))

      // THEN: the channel has a reader, so nothing is reported about it
      expect(readByButton.exitCode, readByButton.output).toBe(0)
      expect(readByButton.output).not.toMatch(/nothing listens/)
    }
  )
})
