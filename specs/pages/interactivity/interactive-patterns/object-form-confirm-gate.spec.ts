/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expectTokenBound, expectTokenNotBound } from '@/specs/fixtures/token-contract'
import type { AppEncoded } from '@/domain/models/app'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the CONFIRM-GATE OBJECT vocabulary — a type-to-confirm question written as config.
 *
 * Source: docs/user-stories/as-developer/pages/interactivity/interactive-patterns.md
 *   → US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-CONFIRM-OBJECT
 * Schema: src/domain/models/app/pages/components/confirm-gate.ts → ConfirmGateSchema
 *   src/domain/models/app/pages/components/component-types/interactive/button.ts
 *   → buttonFields (`confirm` accepts the ConfirmGate union)
 *
 * What this proves (the generic capability, on a PLAIN auth'd app — no admin):
 * a component `confirm` can be an OBJECT as well as a string, adding the richer vocabulary an
 * account erasure needs:
 *   1. a `title` SEPARATE from the body `message`, with `role: dialog` — the surface
 *      announces as a `dialog` whose accessible NAME is the title, distinct from the
 *      body text;
 *   2. a type-to-confirm `input` whose `matchValue` is the `$session.email` token —
 *      the confirm affordance stays DISABLED until the user retypes their OWN email
 *      (resolved client-side from the session);
 *   3. `confirmLabel` / `cancelLabel` overrides — the confirm button reads "Effacer"
 *      (NOT the trigger label) and cancel reads the configured label.
 */

/** The signed-in user whose OWN email gates the type-to-confirm input ($session.email). */
const USER = { email: 'owner@example.com', password: 'OwnerPass123!', name: 'Account Owner' }

/** The strings of an account erasure. */
const CONFIRM_TITLE = "Confirmer l'effacement"
const CONFIRM_BODY = "L'effacement est définitif et irréversible."
const INPUT_LABEL = 'Saisissez votre adresse e-mail'
const CONFIRM_LABEL = 'Effacer'
const CANCEL_LABEL = 'Annuler'

/**
 * A PLAIN auth'd app with ONE standalone button whose `confirm` is the OBJECT form:
 * a separate title + dialog role + a type-to-confirm input gated on `$session.email`
 * + confirm/cancel label overrides, over a benign `type: fetch` POST. The action
 * asserts the gated REQUEST, never a server effect.
 */
const confirmObjectApp = {
  name: 'confirm-object-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [{ name: 'notes', fields: [{ name: 'text', type: 'single-line-text' }] }],
  pages: [
    {
      id: '1',
      name: 'account',
      path: '/',
      meta: { lang: 'fr-FR', title: 'Mon compte', description: 'Mon compte' },
      components: [
        {
          type: 'button',
          content: "Demander l'effacement",
          props: { id: 'erase-btn' },
          confirm: {
            title: CONFIRM_TITLE,
            message: CONFIRM_BODY,
            role: 'dialog',
            input: { label: INPUT_LABEL, matchValue: '$session.email' },
            confirmLabel: CONFIRM_LABEL,
            cancelLabel: CANCEL_LABEL,
          },
          action: {
            type: 'fetch',
            method: 'POST',
            url: '/api/tables/notes/records',
            body: { text: 'erased' },
          },
        },
      ],
    },
  ],
} as const

test.describe('US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-CONFIRM-OBJECT: object-form confirm gate (separate title, dialog role, type-to-confirm, label overrides)', () => {
  test(
    'APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-001: an object-form confirm opens a role="dialog" whose name is the separate title, with the body message distinct from it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a signed-in user on a page whose button carries an OBJECT confirm
      await startServerWithSchema(confirmObjectApp)
      await createAuthenticatedUser(USER)
      await page.goto('/')

      // WHEN: the user clicks the gated button
      await page.locator('#erase-btn').click()

      // THEN: a role="dialog" opens whose accessible NAME is the configured TITLE
      // (not the body message) and whose body shows the message — the two differ.
      const confirm = page.getByRole('dialog', { name: CONFIRM_TITLE })
      await expect(confirm).toBeVisible()
      await expect(confirm.getByText('définitif et irréversible')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-002: the type-to-confirm input keeps the confirm affordance disabled until the caller retypes their OWN email ($session.email)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a signed-in user, on the page with the type-to-confirm erase button
      await startServerWithSchema(confirmObjectApp)
      await createAuthenticatedUser(USER)
      await page.goto('/')
      await page.locator('#erase-btn').click()
      const confirm = page.getByRole('dialog', { name: CONFIRM_TITLE })
      await expect(confirm).toBeVisible()

      // The action must NOT have fired yet — the gate holds it.
      const postReq = page.waitForRequest(
        (req) => req.url().includes('/api/tables/notes/records') && req.method() === 'POST'
      )

      // THEN: the confirm affordance is DISABLED until the input matches $session.email
      const confirmButton = confirm.getByRole('button', { name: CONFIRM_LABEL })
      const input = confirm.getByRole('textbox', { name: INPUT_LABEL })
      await expect(confirmButton).toBeDisabled()

      // WHEN: a WRONG value is typed, the confirm stays disabled
      await input.fill('someone-else@example.com')
      await expect(confirmButton).toBeDisabled()

      // WHEN: the caller's OWN email (resolved from the session via $session.email) is
      // typed, the confirm enables and dispatching it fires the gated POST exactly once.
      await input.fill(USER.email)
      await expect(confirmButton).toBeEnabled()
      await confirmButton.click()
      const req = await postReq
      expect(req.method()).toBe('POST')
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-003: confirmLabel overrides the confirm-button text (distinct from the trigger label) and cancelLabel overrides cancel',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a signed-in user on the page; the trigger reads "Demander l'effacement"
      await startServerWithSchema(confirmObjectApp)
      await createAuthenticatedUser(USER)
      await page.goto('/')

      // WHEN: the user opens the object-form confirm gate
      await page.locator('#erase-btn').click()
      const confirm = page.getByRole('dialog', { name: CONFIRM_TITLE })
      await expect(confirm).toBeVisible()

      // THEN: the confirm affordance reads the configured confirmLabel ("Effacer"),
      // NOT the trigger label; cancel reads the configured cancelLabel.
      await expect(confirm.getByRole('button', { name: CONFIRM_LABEL })).toBeVisible()
      await expect(confirm.getByRole('button', { name: CANCEL_LABEL })).toBeVisible()
      await expect(confirm.getByRole('button', { name: "Demander l'effacement" })).toHaveCount(0)
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one optimized workflow over the object-form confirm
  // vocabulary (separate title + dialog role + type-to-confirm on $session.email +
  // label overrides). Behaviour-only (the gate is a client-side overlay) — mirrors
  // the standalone-button-fetch regression style.
  // ==========================================================================
  test(
    'APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-REGRESSION: an object-form confirm opens a titled dialog, gates the confirm on $session.email, overrides the confirm/cancel labels, then dispatches',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      executeQuery,
    }) => {
      await startServerWithSchema(confirmObjectApp)
      await createAuthenticatedUser(USER)
      await page.goto('/')

      await test.step('APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-001: object confirm opens a role=dialog named by the separate title, body message distinct', async () => {
        await page.locator('#erase-btn').click()
        const confirm = page.getByRole('dialog', { name: CONFIRM_TITLE })
        await expect(confirm).toBeVisible()
        await expect(confirm.getByText('définitif et irréversible')).toBeVisible()
      })

      await test.step('APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-003: confirmLabel/cancelLabel override the affordances', async () => {
        const confirm = page.getByRole('dialog', { name: CONFIRM_TITLE })
        await expect(confirm.getByRole('button', { name: CONFIRM_LABEL })).toBeVisible()
        await expect(confirm.getByRole('button', { name: CANCEL_LABEL })).toBeVisible()
      })

      await test.step('APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-002: the type-to-confirm input gates the confirm on $session.email, then dispatches', async () => {
        const confirm = page.getByRole('dialog', { name: CONFIRM_TITLE })
        const confirmButton = confirm.getByRole('button', { name: CONFIRM_LABEL })
        const input = confirm.getByRole('textbox', { name: INPUT_LABEL })
        await expect(confirmButton).toBeDisabled()
        const postReq = page.waitForRequest(
          (req) => req.url().includes('/api/tables/notes/records') && req.method() === 'POST'
        )
        await input.fill(USER.email)
        await expect(confirmButton).toBeEnabled()
        await confirmButton.click()
        await postReq
      })

      {
        await test.step('APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-REGRESSION-2: an operator retires a template by typing a phrase that quotes a record token as written — APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-004: the phrase asks for the escaped token as written, the title filled', async () => {
          await startServerWithSchema(templateLibraryApp, { freshDatabase: true })
          await executeQuery(["INSERT INTO email_templates (title) VALUES ('Welcome email')"])
          await page.goto('/templates')
          const grid = page.getByRole('grid', { name: 'Email templates' })
          await grid
            .getByRole('row', { name: /Welcome email/ })
            .getByRole('button', { name: 'Retire' })
            .click()
          const gate = page.getByRole('alertdialog', { name: 'Retire this template?' })
          const confirm = gate.getByRole('button', { name: 'Retire' })
          await gate
            .getByRole('textbox', { name: RETIRE_PHRASE_LABEL })
            .fill('retire Welcome email, filed under $record.title')
          await expect(confirm).toBeEnabled()
          await confirm.click()
          await expect(grid.getByRole('gridcell', { name: 'Welcome email' })).toHaveCount(0)
        })
      }

      {
        await test.step('APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-REGRESSION-3: a buyer deletes a supplier from its record page after typing its slug', async () => {
          await startServerWithSchema(supplierRecordPageApp, { freshDatabase: true })
          await executeQuery([
            `INSERT INTO suppliers (name, slug, iban) VALUES ('Moulin Bertrand', 'moulin-bertrand', '${SUPPLIER_IBAN}')`,
          ])
          await createAuthenticatedAdmin({ email: 'ines@buying.example' })
          await page.goto('/suppliers/moulin-bertrand')
          await page.locator('#delete-supplier').click()
          await expect(
            page.getByRole('alertdialog', { name: 'Delete Moulin Bertrand?' })
          ).toContainText(`(IBAN ${SUPPLIER_IBAN})`)
        })

        await test.step('APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-006: a field the reader may not read fills with nothing and never reaches her page', async () => {
          await createAuthenticatedMember({ email: 'lea@buying.example' })
          await page.goto('/suppliers/moulin-bertrand')
          await page.locator('#delete-supplier').click()
          const gate = page.getByRole('alertdialog', { name: 'Delete Moulin Bertrand?' })
          await expect(gate).toContainText('This removes Moulin Bertrand (IBAN ) for good.')
          const html = await (await page.request.get('/suppliers/moulin-bertrand')).text()
          expect(html).not.toContain(SUPPLIER_IBAN)
        })

        await test.step('APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-005: title, message and phrase are filled, the escaped token printed as written', async () => {
          const gate = page.getByRole('alertdialog', { name: 'Delete Moulin Bertrand?' })
          await expect(gate).toContainText('Pages that print $record.name will print nothing.')
          const confirm = gate.getByRole('button', { name: 'Delete' })
          await gate.getByRole('textbox', { name: SLUG_LABEL }).fill('moulin-bertrand')
          await expect(confirm).toBeEnabled()
          const sent = page.waitForRequest(
            (req) =>
              req.method() === 'POST' && req.url().includes('/api/tables/supplier_audit/records')
          )
          await confirm.click()
          await sent
        })
      }

      {
        await test.step('APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-REGRESSION-4 + APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-007: a buyer removes a supplier whose reference reads like a session token, by typing that reference as written', async () => {
          await startServerWithSchema(supplierReferenceApp, { freshDatabase: true })
          await executeQuery([SEED_TAMPERED_SUPPLIER])
          await createAuthenticatedMember({ email: 'lea@buying.example' })
          await page.goto('/suppliers/atelier-fauve')
          await page.locator('#remove-supplier').click()
          const gate = page.getByRole('alertdialog', { name: 'Remove Atelier Fauve?' })
          await expect(gate).toContainText('Type its reference, $session.email, to remove it.')
          const confirm = gate.getByRole('button', { name: 'Remove' })
          const input = gate.getByRole('textbox', { name: REFERENCE_LABEL })
          await input.fill('lea@buying.example')
          await expect(confirm).toBeDisabled()
          await input.fill('$session.email')
          await expect(confirm).toBeEnabled()
          const sent = page.waitForRequest(
            (req) =>
              req.method() === 'POST' && req.url().includes('/api/tables/supplier_audit/records')
          )
          await confirm.click()
          await sent
        })

        await test.step('APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-008: a row action confirm prints and asks for row values that read like session tokens as written', async () => {
          await startServerWithSchema(supplierGridApp, { freshDatabase: true })
          await executeQuery([SEED_TOKEN_SUPPLIER])
          await createAuthenticatedMember({ email: 'lea@buying.example' })
          await page.goto('/suppliers')
          const grid = page.getByRole('grid', { name: 'Suppliers' })
          await grid
            .getByRole('row', { name: /\$session\.user\.email/ })
            .getByRole('button', { name: 'Remove' })
            .click()
          const gate = page.getByRole('alertdialog', { name: 'Remove $session.email?' })
          await expect(gate).toContainText('Type its reference, $session.user.email, to remove it.')
          const confirm = gate.getByRole('button', { name: 'Remove' })
          const input = gate.getByRole('textbox', { name: ROW_REFERENCE_LABEL })
          await input.fill('.email')
          await expect(confirm).toBeDisabled()
          await input.fill('$session.user.email')
          await expect(confirm).toBeEnabled()
        })
      }

      {
        await test.step('APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-009: a type-to-confirm gate opens modal, labels its field visibly, and Escape dismisses it without firing', async () => {
          await startServerWithSchema(modalConfirmApp, { freshDatabase: true })
          await createAuthenticatedUser(USER)
          await page.goto('/')
          await page.locator('#erase-account').click()
          const gate = page.getByRole('alertdialog', { name: ERASE_TITLE })
          await expect(gate).toHaveAttribute('aria-modal', 'true')
          await expect(gate.getByText(ERASE_INPUT_LABEL, { exact: true })).toBeVisible()
          await page.keyboard.press('Escape')
          await expect(gate).toBeHidden()
        })
      }

      await test.step('APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-010: a confirm is red only for a destructive action', async () => {
        await startServerWithSchema(confirmWeightApp, { freshDatabase: true })
        await page.goto('/')
        await page.locator('#resend-receipt').click()
        const resend = page.getByRole('alertdialog', { name: 'Resend receipt?' })
        const resendConfirm = resend.getByRole('button', { name: 'Resend receipt', exact: true })
        await expectTokenBound(resendConfirm, 'background-color', PRIMARY_ROLE)
        await expectTokenNotBound(resendConfirm, 'color', DESTRUCTIVE_ROLE)
        await resend.getByRole('button', { name: 'Keep it' }).click()
        await page.locator('#remove-note').click()
        const remove = page.getByRole('alertdialog', { name: 'Remove note?' })
        await expectTokenBound(
          remove.getByRole('button', { name: 'Remove note', exact: true }),
          'color',
          DESTRUCTIVE_ROLE
        )
        await remove.getByRole('button', { name: 'Keep it' }).click()
        await page.locator('#erase-history').click()
        const erase = page.getByRole('alertdialog', { name: 'Erase history?' })
        await expectTokenBound(
          erase.getByRole('button', { name: 'Erase history', exact: true }),
          'color',
          DESTRUCTIVE_ROLE
        )
      })

      await test.step('APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-011: an irreversible confirm fills its verb in solid destructive, a reversible one keeps the tint', async () => {
        await startServerWithSchema(irreversibleConfirmApp, { freshDatabase: true })
        await page.goto('/')
        await page.locator('#ban-member').click()
        const ban = page.getByRole('alertdialog', { name: 'Ban member?' })
        const banVerb = ban.getByRole('button', { name: 'Ban member', exact: true })
        await expectTokenBound(banVerb, 'color', DESTRUCTIVE_ROLE)
        expect(
          isTranslucent(await banVerb.evaluate((el) => getComputedStyle(el).backgroundColor))
        ).toBe(true)
        await ban.getByRole('button', { name: 'Keep it' }).click()
        await page.locator('#delete-member').click()
        const remove = page.getByRole('alertdialog', { name: 'Delete member?' })
        const removeVerb = remove.getByRole('button', { name: 'Delete member', exact: true })
        await expectTokenBound(removeVerb, 'background-color', DESTRUCTIVE_ROLE)
        expect(
          isTranslucent(await removeVerb.evaluate((el) => getComputedStyle(el).backgroundColor))
        ).toBe(false)
      })

      await test.step('APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-012: a type-to-confirm gate sets its message on the left edge of its title, across the full width of the dialog', async () => {
        await startServerWithSchema(wrappedMessageApp, { freshDatabase: true })
        await page.goto('/')
        await page.locator('#erase-account').click()
        const gate = page.getByRole('alertdialog', { name: ERASE_TITLE })
        const message = gate.getByText(ERASURE_MESSAGE, { exact: true })
        await expect(message).toBeVisible()
        const lines = await lineEdges(message)
        expect(lines.length, 'the message fits on one line').toBeGreaterThan(1)
        const [titleLine] = await lineEdges(gate.getByText(ERASE_TITLE, { exact: true }))
        for (const line of lines) {
          expect(Math.abs(line.left - (titleLine?.left ?? Number.NaN))).toBeLessThanOrEqual(1)
        }
        const columnWidth = await message.evaluate(
          (element) => (element.parentElement ?? element).getBoundingClientRect().width
        )
        const longest = Math.max(...lines.map((line) => line.right - line.left))
        expect(longest / columnWidth).toBeGreaterThan(0.85)
      })

      await test.step('APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-013: a button that starts an automation asks its confirm first, and only a yes starts it', async () => {
        await startServerWithSchema(monthEndApp, { freshDatabase: true })
        await page.goto('/')
        await page.getByRole('button', { name: 'Close September', exact: true }).click()
        const closing = page.getByRole('alertdialog', { name: 'Close September?' })
        await closing.getByRole('button', { name: 'Not yet' }).click()
        await expect(closing).toBeHidden()
        await page.getByRole('button', { name: 'Purge drafts', exact: true }).click()
        const purging = page.getByRole('alertdialog', { name: 'Purge the drafts?' })
        await expect(purging.getByRole('button', { name: 'Purge', exact: true })).toBeDisabled()
        await page.keyboard.press('Escape')
        await expect(purging).toBeHidden()
        expect(await journalLines(page)).toEqual([])
        await page.getByRole('button', { name: 'Send reminders', exact: true }).click()
        await page
          .getByRole('alertdialog', { name: 'Email every client who has not paid?' })
          .getByRole('button', { name: 'Send reminders', exact: true })
          .click()
        await expect.poll(() => journalLines(page)).toEqual(['Reminders sent'])
      })

      await test.step('APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-015: a button that opens another page asks its confirm first, and only a yes opens it', async () => {
        await startServerWithSchema(leavingApp, { freshDatabase: true })
        await createAuthenticatedUser(USER)
        await page.goto('/quote')
        await page.getByRole('button', { name: 'Leave the draft', exact: true }).click()
        const asked = page.getByRole('alertdialog', { name: 'Leave this draft?' })
        await asked.getByRole('button', { name: 'Keep writing' }).click()
        await expect(asked).toBeHidden()
        await expect(page).toHaveURL(/\/quote$/)
        await page.getByRole('button', { name: 'Leave the draft', exact: true }).click()
        await asked.getByRole('button', { name: 'Leave', exact: true }).click()
        await expect(page).toHaveURL(/\/quotes$/)
      })

      await test.step('APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-014: a button that signs the reader out asks its confirm first, and only a yes signs her out', async () => {
        await page.goto('/quote')
        await page.getByRole('button', { name: 'Sign out', exact: true }).click()
        const asked = page.getByRole('alertdialog', { name: 'Sign out now?' })
        await asked.getByRole('button', { name: 'Stay signed in' }).click()
        await expect(asked).toBeHidden()
        expect(await isSignedIn(page)).toBe(true)
        await page.getByRole('button', { name: 'Sign out', exact: true }).click()
        await asked.getByRole('button', { name: 'Yes, sign out' }).click()
        await expect.poll(() => isSignedIn(page)).toBe(false)
      })
    }
  )
})

/**
 * APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-004 — an escaped record token in a
 * type-to-confirm phrase is asked for as written (DEC-241).
 *
 * A backslash directly before a record token prints the token itself, without
 * the backslash, wherever a record fills the text. The object gate fills its `input.matchValue`
 * from the row by the same rule, so `\$record.title` asks for `$record.title`, not for the row's
 * title.
 *
 * The template library below files each email template under the token an
 * author writes to print its title; retiring one asks the operator to type the
 * template's title AND that token, as written.
 */
const RETIRE_PHRASE_LABEL = 'Type the phrase to confirm'

const templateLibraryApp = {
  name: 'confirm-object-escaped-token-app',
  tables: [
    {
      name: 'email_templates',
      fields: [{ name: 'title', type: 'single-line-text' }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      name: 'templates',
      path: '/templates',
      meta: { lang: 'en-US', title: 'Email templates', description: 'Templates in use' },
      components: [
        {
          type: 'table',
          props: { id: 'templates-grid', 'aria-label': 'Email templates' },
          dataSource: { table: 'email_templates' },
          columns: [
            { field: 'title', label: 'Title' },
            {
              type: 'actions',
              label: 'Actions',
              actions: [
                {
                  label: 'Retire',
                  variant: 'destructive',
                  confirm: {
                    title: 'Retire this template?',
                    message: 'Pages that print it will print nothing in its place.',
                    role: 'alertdialog',
                    input: {
                      label: RETIRE_PHRASE_LABEL,
                      matchValue: 'retire $record.title, filed under \\$record.title',
                    },
                    confirmLabel: 'Retire',
                    cancelLabel: 'Keep',
                  },
                  action: { type: 'crud', operation: 'delete', table: 'email_templates' },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const

test.describe('US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-CONFIRM-OBJECT: an escaped token in a type-to-confirm phrase', () => {
  test(
    'APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-004: a type-to-confirm phrase asks for an escaped record token as written, while an unescaped token beside it is filled from the row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a template library whose Retire gate asks for the template's
      // title and, escaped, the token it is filed under
      await startServerWithSchema(templateLibraryApp)
      await executeQuery(["INSERT INTO email_templates (title) VALUES ('Welcome email')"])
      await page.goto('/templates')
      const grid = page.getByRole('grid', { name: 'Email templates' })

      // WHEN: the operator opens the gate on the Welcome email row
      await grid
        .getByRole('row', { name: /Welcome email/ })
        .getByRole('button', { name: 'Retire' })
        .click()
      const gate = page.getByRole('alertdialog', { name: 'Retire this template?' })
      await expect(gate).toBeVisible()
      const input = gate.getByRole('textbox', { name: RETIRE_PHRASE_LABEL })
      const confirm = gate.getByRole('button', { name: 'Retire' })
      await expect(confirm).toBeDisabled()

      // AND: types the phrase with the title filled and the escaped token as written
      await input.fill('retire Welcome email, filed under $record.title')

      // THEN: the confirm enables. A phrase read without the escape would be a backslash followed
      // by the title, and it would stay disabled.
      await expect(confirm).toBeEnabled()

      // AND: the phrase with a backslash and the title in the token's place is
      // not the one asked for
      await input.fill('retire Welcome email, filed under \\Welcome email')
      await expect(confirm).toBeDisabled()

      // AND: answering with the phrase as written retires the template
      await input.fill('retire Welcome email, filed under $record.title')
      await confirm.click()
      await expect(grid.getByRole('gridcell', { name: 'Welcome email' })).toHaveCount(0)
    }
  )
})

/**
 * APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-005 / -006 — a standalone button on a
 * record page names the record in its confirm.
 *
 * A row action and the record drawer fill `$record.*` in a confirm's `title`,
 * `message` and `input.matchValue` from the row the gate was armed for. A standalone `button` on a
 * record page follows the same rule. The page knows its record when it is drawn, so the button's
 * confirm is filled from it there, under the rules every other record text follows: an escaped
 * token prints as written, and a field the reader may not read fills with nothing — exactly what a
 * row action prints for a column its reader is not sent — and its value never reaches the page.
 */
const SLUG_LABEL = 'Type the supplier slug to confirm'

/** The IBAN only an admin reads: it must never reach a member's page. */
const SUPPLIER_IBAN = 'FR7630006000011234567890189'

const supplierRecordPageApp = {
  name: 'supplier-record-page-confirm-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'suppliers',
      fields: [
        { name: 'name', type: 'single-line-text' as const },
        { name: 'slug', type: 'single-line-text' as const },
        { name: 'iban', type: 'single-line-text' as const },
      ],
      permissions: {
        read: ['admin', 'member'],
        fields: [{ field: 'iban', read: ['admin'] }],
      },
    },
    {
      name: 'supplier_audit',
      fields: [{ name: 'note', type: 'single-line-text' as const }],
    },
  ],
  pages: [
    {
      name: 'supplier',
      path: '/suppliers/:slug',
      meta: { lang: 'en-US', title: '$record.name', description: 'A supplier we buy from' },
      collection: { table: 'suppliers', slugField: 'slug' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: '$record.name' },
        {
          type: 'button' as const,
          content: 'Delete supplier',
          props: { id: 'delete-supplier' },
          confirm: {
            title: 'Delete $record.name?',
            message:
              'This removes $record.name (IBAN $record.iban) for good. Pages that print \\$record.name will print nothing.',
            role: 'alertdialog' as const,
            input: { label: SLUG_LABEL, matchValue: '$record.slug' },
            confirmLabel: 'Delete',
            cancelLabel: 'Keep',
          },
          action: {
            type: 'fetch' as const,
            method: 'POST' as const,
            url: '/api/tables/supplier_audit/records',
            body: { note: 'supplier deletion confirmed' },
          },
        },
      ],
    },
  ],
}

test.describe('US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-CONFIRM-OBJECT: a record page button names its record in its confirm', () => {
  test(
    'APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-005: a button on a record page fills $record.* in its confirm title, message and type-to-confirm phrase, and prints an escaped token as written',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a member on the record page of the supplier Moulin Bertrand,
      // whose Delete button asks a question about the supplier
      await startServerWithSchema(supplierRecordPageApp)
      await executeQuery([
        `INSERT INTO suppliers (name, slug, iban) VALUES ('Moulin Bertrand', 'moulin-bertrand', '${SUPPLIER_IBAN}')`,
      ])
      await createAuthenticatedMember({ email: 'lea@buying.example' })
      await page.goto('/suppliers/moulin-bertrand')
      await expect(page.getByRole('heading', { name: 'Moulin Bertrand', level: 1 })).toBeVisible()

      // WHEN: she presses Delete supplier
      await page.locator('#delete-supplier').click()

      // THEN: the question names the supplier in its title and its message —
      // not the tokens as written
      const gate = page.getByRole('alertdialog', { name: 'Delete Moulin Bertrand?' })
      await expect(gate).toBeVisible()
      await expect(gate).toContainText('This removes Moulin Bertrand')

      // AND: the escaped token prints as written, without its backslash
      await expect(gate).toContainText('Pages that print $record.name will print nothing.')
      await expect(gate).not.toContainText('\\$record')

      // AND: the phrase it asks for is the supplier's slug: anything else keeps
      // Delete disabled, the slug enables it, and answering sends the action
      const confirm = gate.getByRole('button', { name: 'Delete' })
      const input = gate.getByRole('textbox', { name: SLUG_LABEL })
      await expect(confirm).toBeDisabled()
      await input.fill('$record.slug')
      await expect(confirm).toBeDisabled()
      await input.fill('moulin-bertrand')
      await expect(confirm).toBeEnabled()
      const sent = page.waitForRequest(
        (req) => req.method() === 'POST' && req.url().includes('/api/tables/supplier_audit/records')
      )
      await confirm.click()
      await sent
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-006: a record page button confirm fills a field its reader may not read with nothing, and the value never reaches her page',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a supplier whose IBAN only an admin may read
      await startServerWithSchema(supplierRecordPageApp)
      await executeQuery([
        `INSERT INTO suppliers (name, slug, iban) VALUES ('Moulin Bertrand', 'moulin-bertrand', '${SUPPLIER_IBAN}')`,
      ])

      // AND (control): an admin's question prints the IBAN, so the member's
      // answer below is about her reach and not about a token that never fills
      await createAuthenticatedAdmin({ email: 'ines@buying.example' })
      await page.goto('/suppliers/moulin-bertrand')
      await page.locator('#delete-supplier').click()
      await expect(
        page.getByRole('alertdialog', { name: 'Delete Moulin Bertrand?' })
      ).toContainText(`This removes Moulin Bertrand (IBAN ${SUPPLIER_IBAN}) for good.`)

      // WHEN: a member, who may not read the IBAN, opens the same question
      await createAuthenticatedMember({ email: 'lea@buying.example' })
      await page.goto('/suppliers/moulin-bertrand')
      await page.locator('#delete-supplier').click()

      // THEN: the IBAN fills with nothing — as a row action prints a column its
      // reader is not sent — and the token is not printed either
      const gate = page.getByRole('alertdialog', { name: 'Delete Moulin Bertrand?' })
      await expect(gate).toContainText('This removes Moulin Bertrand (IBAN ) for good.')
      await expect(gate).not.toContainText('$record.iban')
      await expect(gate).not.toContainText(SUPPLIER_IBAN)

      // AND: the IBAN is nowhere in the page she was served
      const html = await (await page.request.get('/suppliers/moulin-bertrand')).text()
      expect(html).toContain('Moulin Bertrand')
      expect(html).not.toContain(SUPPLIER_IBAN)
    }
  )
})

/**
 * APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-007 — a record value is never read as a
 * token (DEC-412).
 *
 * The page fills `$record.*` in a confirm when it is drawn, and the browser
 * then resolves `$session.*` in the type-to-confirm phrase. A value the page
 * filled is text: a supplier whose reference is the TEXT `$session.email` — a
 * value any writer can type into a supplier portal — is asked for as stored, and
 * the message prints it as stored.
 *
 * DISCRIMINATION: a gate that resolves the reference ENABLES Remove on the
 * reader's own address; a gate that never enables fails on the stored reference.
 */
const REFERENCE_LABEL = 'Supplier reference'

const supplierReferenceApp = {
  name: 'supplier-reference-confirm-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'suppliers',
      fields: [
        { name: 'name', type: 'single-line-text' as const },
        { name: 'slug', type: 'single-line-text' as const },
        { name: 'reference', type: 'single-line-text' as const },
      ],
      permissions: { read: ['admin', 'member'] },
    },
    {
      name: 'supplier_audit',
      fields: [{ name: 'note', type: 'single-line-text' as const }],
    },
  ],
  pages: [
    {
      name: 'supplier',
      path: '/suppliers/:slug',
      meta: { lang: 'en-US', title: '$record.name', description: 'A supplier we buy from' },
      collection: { table: 'suppliers', slugField: 'slug' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: '$record.name' },
        {
          type: 'button' as const,
          content: 'Remove supplier',
          props: { id: 'remove-supplier' },
          confirm: {
            title: 'Remove $record.name?',
            message: 'Type its reference, $record.reference, to remove it.',
            role: 'alertdialog' as const,
            input: { label: REFERENCE_LABEL, matchValue: '$record.reference' },
            confirmLabel: 'Remove',
            cancelLabel: 'Keep',
          },
          action: {
            type: 'fetch' as const,
            method: 'POST' as const,
            url: '/api/tables/supplier_audit/records',
            body: { note: 'supplier removal confirmed' },
          },
        },
      ],
    },
  ],
}

/** A supplier whose portal-typed reference is the text of a session token. */
const SEED_TAMPERED_SUPPLIER =
  "INSERT INTO suppliers (name, slug, reference) VALUES ('Atelier Fauve', 'atelier-fauve', '$session.email')"

test.describe('US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-CONFIRM-OBJECT: a record value is never read as a token', () => {
  test(
    'APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-007: a record value holding the text of a session token is asked for and printed as written, never resolved for the reader',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a supplier whose reference, typed into the supplier portal, is
      // the text `$session.email`
      await startServerWithSchema(supplierReferenceApp)
      await executeQuery([SEED_TAMPERED_SUPPLIER])

      // AND: a buyer signed in as lea@buying.example on its record page
      await createAuthenticatedMember({ email: 'lea@buying.example' })
      await page.goto('/suppliers/atelier-fauve')
      await expect(page.getByRole('heading', { name: 'Atelier Fauve', level: 1 })).toBeVisible()

      // WHEN: she presses Remove supplier
      await page.locator('#remove-supplier').click()
      const gate = page.getByRole('alertdialog', { name: 'Remove Atelier Fauve?' })
      await expect(gate).toBeVisible()

      // THEN: the supplier's reference prints as stored, not as her address
      await expect(gate).toContainText('Type its reference, $session.email, to remove it.')

      // AND: her own address does not answer the question
      const confirm = gate.getByRole('button', { name: 'Remove' })
      const input = gate.getByRole('textbox', { name: REFERENCE_LABEL })
      await input.fill('lea@buying.example')
      await expect(confirm).toBeDisabled()

      // AND: the reference, typed as stored, does
      await input.fill('$session.email')
      await expect(confirm).toBeEnabled()
    }
  )
})

/**
 * APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-008 — the same rule on a row action.
 *
 * `-007` pins a record page, where the server fills the confirm before the
 * browser sees it. A row action is filled in the BROWSER, from the row the gate
 * was armed for, and the browser also holds the reader's session — so the order
 * in which the two token families are resolved is the whole guarantee. A
 * supplier portal lets suppliers type their own display name and reference; one
 * typed the text of session tokens into both. The buyer's grid must show them,
 * and ask for them, as written.
 *
 * DISCRIMINATION: a gate that resolved the row's text against the session would
 * title itself with her address and accept `.email` (what `$session.user.email`
 * reads as, `user` being no session field); a gate that never enables fails on
 * the stored reference. Only the rule passes.
 */
const ROW_REFERENCE_LABEL = 'Type the supplier reference'

const supplierGridApp = {
  name: 'supplier-grid-confirm-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'suppliers',
      fields: [
        { name: 'name', type: 'single-line-text' as const },
        { name: 'reference', type: 'single-line-text' as const },
      ],
      permissions: { read: 'authenticated' as const, delete: 'authenticated' as const },
    },
  ],
  pages: [
    {
      name: 'suppliers',
      path: '/suppliers',
      meta: { lang: 'en-US', title: 'Suppliers', description: 'Suppliers we buy from' },
      components: [
        {
          type: 'table' as const,
          props: { id: 'suppliers-grid', 'aria-label': 'Suppliers' },
          dataSource: { table: 'suppliers' },
          columns: [
            { field: 'name', label: 'Name' },
            { field: 'reference', label: 'Reference' },
            {
              type: 'actions' as const,
              label: 'Actions',
              actions: [
                {
                  label: 'Remove',
                  variant: 'destructive' as const,
                  confirm: {
                    title: 'Remove $record.name?',
                    message: 'Type its reference, $record.reference, to remove it.',
                    role: 'alertdialog' as const,
                    input: { label: ROW_REFERENCE_LABEL, matchValue: '$record.reference' },
                    confirmLabel: 'Remove',
                    cancelLabel: 'Keep',
                  },
                  action: {
                    type: 'crud' as const,
                    operation: 'delete' as const,
                    table: 'suppliers',
                  },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
}

/** A supplier whose self-typed name and reference are the text of session tokens. */
const SEED_TOKEN_SUPPLIER =
  "INSERT INTO suppliers (name, reference) VALUES ('$session.email', '$session.user.email')"

test.describe('US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-CONFIRM-OBJECT: a row value is never read as a token', () => {
  test(
    'APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-008: a row action confirm prints and asks for row values holding the text of session tokens as written, never resolved for the reader',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a supplier whose name and reference, typed in the supplier
      // portal, are the text of session tokens
      await startServerWithSchema(supplierGridApp)
      await executeQuery([SEED_TOKEN_SUPPLIER])

      // AND: a buyer signed in as lea@buying.example on the suppliers grid
      await createAuthenticatedMember({ email: 'lea@buying.example' })
      await page.goto('/suppliers')
      const grid = page.getByRole('grid', { name: 'Suppliers' })
      const row = grid.getByRole('row', { name: /\$session\.user\.email/ })
      await expect(row).toBeVisible()

      // WHEN: she presses Remove on that row
      await row.getByRole('button', { name: 'Remove' }).click()

      // THEN: the gate is titled with the name as stored, not her address
      const gate = page.getByRole('alertdialog', { name: 'Remove $session.email?' })
      await expect(gate).toBeVisible()
      await expect(gate).not.toContainText('lea@buying.example')

      // AND: its message prints the reference as stored
      await expect(gate).toContainText('Type its reference, $session.user.email, to remove it.')

      // AND: neither what her session makes of the reference, nor her address,
      // answers the question
      const confirm = gate.getByRole('button', { name: 'Remove' })
      const input = gate.getByRole('textbox', { name: ROW_REFERENCE_LABEL })
      await input.fill('.email')
      await expect(confirm).toBeDisabled()
      await input.fill('lea@buying.example')
      await expect(confirm).toBeDisabled()

      // AND: the reference, typed as stored, does — and removes the supplier
      await input.fill('$session.user.email')
      await expect(confirm).toBeEnabled()
      await confirm.click()
      await expect(grid.getByRole('row', { name: /\$session\.user\.email/ })).toHaveCount(0)
    }
  )
})

/**
 * APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-009 — a type-to-confirm gate is MODAL.
 *
 * A confirm that asks the reader to type something is the gate for the most
 * serious gestures a page offers — erasing an account, retiring a record by
 * name. Rendered inline (a `role="alertdialog"` with `aria-modal="false"` after the button), the
 * rest of the page would stay live around it and focus would stay on the trigger. shadcn's
 * AlertDialog is the shape: modal, focus moved inside, Escape and Cancel dismiss it without firing,
 * and the field carries a visible label.
 *
 * This holds for the gate that carries an `input`. A plain confirm keeps the inline gate, and the
 * control below holds that.
 */
const ERASE_TITLE = 'Erase this account?'
const ERASE_INPUT_LABEL = 'Type your email address to confirm'

const modalConfirmApp = {
  name: 'modal-confirm-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [{ name: 'notes', fields: [{ name: 'text', type: 'single-line-text' as const }] }],
  pages: [
    {
      id: '1',
      name: 'account',
      path: '/',
      components: [
        {
          type: 'button' as const,
          content: 'Erase my account',
          props: { id: 'erase-account' },
          confirm: {
            title: ERASE_TITLE,
            message: 'Erasure is permanent and cannot be undone.',
            role: 'alertdialog' as const,
            input: { label: ERASE_INPUT_LABEL, matchValue: '$session.email' },
            confirmLabel: 'Erase',
            cancelLabel: 'Keep my account',
          },
          action: {
            type: 'fetch' as const,
            method: 'POST' as const,
            url: '/api/tables/notes/records',
            body: { text: 'erased' },
          },
        },
        {
          type: 'button' as const,
          content: 'Archive note',
          props: { id: 'archive-note' },
          confirm: 'Archive this note?',
          action: {
            type: 'fetch' as const,
            method: 'POST' as const,
            url: '/api/tables/notes/records',
            body: { text: 'archived' },
          },
        },
      ],
    },
  ],
}

test.describe('US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-CONFIRM-OBJECT: a type-to-confirm gate is modal', () => {
  test(
    'APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-009: a button confirm carrying an input opens a modal alert dialog with focus inside, a visibly labelled field, and Escape and Cancel that dismiss it without firing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a signed-in reader on a page with a type-to-confirm erase button
      // and, beside it, a plain confirm
      await startServerWithSchema(modalConfirmApp)
      await createAuthenticatedUser(USER)
      await page.goto('/')
      const posts: string[] = []
      page.on('request', (req) => {
        if (req.method() === 'POST' && req.url().includes('/api/tables/notes/records')) {
          posts.push(req.postData() ?? '')
        }
      })

      // WHEN: she presses the erase button
      await page.locator('#erase-account').click()

      // THEN: the gate is a MODAL alert dialog named by its title
      const gate = page.getByRole('alertdialog', { name: ERASE_TITLE })
      await expect(gate).toBeVisible()
      await expect(gate).toHaveAttribute('aria-modal', 'true')

      // AND: focus moved inside it, off the trigger
      await expect
        .poll(() => gate.evaluate((dialog) => dialog.contains(document.activeElement)))
        .toBe(true)

      // AND: its field carries a VISIBLE label. `getByLabel` alone is satisfied
      // by an `aria-label` a sighted reader never sees, so the label's text is
      // also read as visible text inside the dialog.
      const field = gate.getByLabel(ERASE_INPUT_LABEL)
      await expect(field).toHaveRole('textbox')
      await expect(gate.getByText(ERASE_INPUT_LABEL, { exact: true })).toBeVisible()

      // AND: confirm stays disabled until her own email is typed
      const confirm = gate.getByRole('button', { name: 'Erase', exact: true })
      await expect(confirm).toBeDisabled()
      await field.fill(USER.email)
      await expect(confirm).toBeEnabled()

      // WHEN: she presses Escape instead
      await page.keyboard.press('Escape')

      // THEN: the gate closes and nothing fired
      await expect(gate).toBeHidden()
      expect(posts, 'Escape fired the gated action').toEqual([])

      // WHEN: she opens it again and presses Cancel
      await page.locator('#erase-account').click()
      await expect(gate).toBeVisible()
      await gate.getByRole('button', { name: 'Keep my account' }).click()

      // THEN: it closes, and still nothing fired
      await expect(gate).toBeHidden()
      expect(posts, 'Cancel fired the gated action').toEqual([])

      // AND (control): a confirm WITHOUT an input keeps the inline gate — not modal — so the rule
      // is scoped to type-to-confirm gates
      await page.locator('#archive-note').click()
      const plain = page.getByRole('alertdialog', { name: 'Archive this note?' })
      await expect(plain).toBeVisible()
      await expect(plain).not.toHaveAttribute('aria-modal', 'true')
    }
  )
})

/** The destructive and primary colour roles, theme variable first (`specs/fixtures/token-contract.ts`). */
const DESTRUCTIVE_ROLE = ['--color-destructive', '--destructive'] as const
const PRIMARY_ROLE = ['--color-primary', '--primary'] as const

/**
 * A button confirm whose title, confirm and cancel labels are spelled out, over
 * a fetch to a route nothing answers — the gate is only ever cancelled here.
 */
const gatedButton = (
  id: string,
  label: string,
  method: 'POST' | 'DELETE',
  variant?: 'destructive'
) => ({
  type: 'button' as const,
  content: label,
  ...(variant === undefined ? {} : { variant }),
  props: { id },
  confirm: {
    title: `${label}?`,
    message: 'You can change your mind until you confirm.',
    role: 'alertdialog' as const,
    confirmLabel: label,
    cancelLabel: 'Keep it',
  },
  action: { type: 'fetch' as const, method, url: `/api/mock/${id}`, body: { id: 'n-1' } },
})

/** Three gated buttons, one of each weight: reversible, deleting, and declared destructive. */
const confirmWeightApp = {
  name: 'confirm-weight-app',
  pages: [
    {
      id: '1',
      name: 'notes',
      path: '/',
      meta: { lang: 'en-US', title: 'Notes', description: 'Notes' },
      components: [
        gatedButton('resend-receipt', 'Resend receipt', 'POST'),
        gatedButton('remove-note', 'Remove note', 'DELETE'),
        gatedButton('erase-history', 'Erase history', 'POST', 'destructive'),
      ],
    },
  ],
}

test.describe('US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-CONFIRM-OBJECT: a confirm button carries the weight of its action', () => {
  test(
    'APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-010: a button confirm uses the destructive button only for a destructive action — a destructive button, or one whose request is a DELETE — and the default button otherwise',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page with three gated buttons — Resend receipt, a reversible
      // POST; Remove note, a DELETE; Erase history, a destructive button
      await startServerWithSchema(confirmWeightApp)
      await page.goto('/')

      // WHEN: the reader presses Resend receipt
      await page.locator('#resend-receipt').click()
      const resend = page.getByRole('alertdialog', { name: 'Resend receipt?' })
      await expect(resend).toBeVisible()

      // THEN: its confirm button is the default one — the primary fill — and
      // not painted in the destructive colour
      const resendConfirm = resend.getByRole('button', { name: 'Resend receipt', exact: true })
      await expectTokenBound(resendConfirm, 'background-color', PRIMARY_ROLE)
      await expectTokenNotBound(resendConfirm, 'color', DESTRUCTIVE_ROLE)
      await resend.getByRole('button', { name: 'Keep it' }).click()
      await expect(resend).toBeHidden()

      // WHEN: the reader presses Remove note, which deletes without naming a variant
      await page.locator('#remove-note').click()
      const remove = page.getByRole('alertdialog', { name: 'Remove note?' })
      await expect(remove).toBeVisible()

      // THEN: its confirm button is destructive
      await expectTokenBound(
        remove.getByRole('button', { name: 'Remove note', exact: true }),
        'color',
        DESTRUCTIVE_ROLE
      )
      await remove.getByRole('button', { name: 'Keep it' }).click()
      await expect(remove).toBeHidden()

      // WHEN: the reader presses Erase history, a destructive button
      await page.locator('#erase-history').click()
      const erase = page.getByRole('alertdialog', { name: 'Erase history?' })
      await expect(erase).toBeVisible()

      // THEN: its confirm button stays destructive
      const eraseConfirm = erase.getByRole('button', { name: 'Erase history', exact: true })
      await expectTokenBound(eraseConfirm, 'color', DESTRUCTIVE_ROLE)
      await expectTokenNotBound(eraseConfirm, 'background-color', PRIMARY_ROLE)
    }
  )
})

/**
 * The two weights of a destructive confirm: a verb that can be taken back keeps
 * the tint, an irreversible one is the only solid red the engine draws.
 */
const irreversibleConfirmApp = {
  name: 'confirm-irreversible-app',
  pages: [
    {
      id: '1',
      name: 'account',
      path: '/',
      meta: { lang: 'en-US', title: 'Account', description: 'Account' },
      components: [
        gatedButton('ban-member', 'Ban member', 'POST', 'destructive'),
        {
          ...gatedButton('delete-member', 'Delete member', 'DELETE'),
          confirm: {
            ...gatedButton('delete-member', 'Delete member', 'DELETE').confirm,
            irreversible: true,
          },
        },
      ],
    },
  ],
} as unknown as AppEncoded

/** Whether a computed background is a translucent tint rather than a solid fill. */
const isTranslucent = (color: string): boolean => /\/\s*0?\.\d|rgba\(.*,\s*0?\.\d+\)/.test(color)

test.describe('US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-CONFIRM-OBJECT: the weight of an irreversible confirm', () => {
  test(
    'APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-011: a confirm declared irreversible fills its verb in solid destructive, and a reversible one keeps the tint',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Ban member, which can be lifted, and Delete member, declared irreversible
      await startServerWithSchema(irreversibleConfirmApp)
      await page.goto('/')

      // WHEN: the operator opens the reversible confirm
      await page.locator('#ban-member').click()
      const ban = page.getByRole('alertdialog', { name: 'Ban member?' })
      await expect(ban).toBeVisible()

      // THEN: its verb is red text on a tint
      const banVerb = ban.getByRole('button', { name: 'Ban member', exact: true })
      await expectTokenBound(banVerb, 'color', DESTRUCTIVE_ROLE)
      expect(
        isTranslucent(await banVerb.evaluate((el) => getComputedStyle(el).backgroundColor))
      ).toBe(true)
      await ban.getByRole('button', { name: 'Keep it' }).click()
      await expect(ban).toBeHidden()

      // WHEN: the operator opens the irreversible confirm
      await page.locator('#delete-member').click()
      const remove = page.getByRole('alertdialog', { name: 'Delete member?' })
      await expect(remove).toBeVisible()

      // THEN: its verb is a solid destructive fill
      const removeVerb = remove.getByRole('button', { name: 'Delete member', exact: true })
      await expectTokenBound(removeVerb, 'background-color', DESTRUCTIVE_ROLE)
      expect(
        isTranslucent(await removeVerb.evaluate((el) => getComputedStyle(el).backgroundColor))
      ).toBe(false)
    }
  )
})

/**
 * A type-to-confirm erasure whose message runs over several lines, beside a
 * plain confirm carrying the same message: the alignment of a wrapped message is
 * the only thing that tells a start-aligned description from a centred one.
 */
const ERASURE_MESSAGE =
  'Your account, your sessions and every record you created are erased for good. Nothing can bring them back once the erasure has run.'

const wrappedMessageApp = {
  name: 'confirm-wrapped-message-app',
  pages: [
    {
      id: '1',
      name: 'account',
      path: '/',
      meta: { lang: 'en-US', title: 'Account', description: 'Account' },
      components: [
        {
          type: 'button' as const,
          variant: 'destructive' as const,
          content: 'Erase my account',
          props: { id: 'erase-account' },
          confirm: {
            title: ERASE_TITLE,
            message: ERASURE_MESSAGE,
            role: 'alertdialog' as const,
            input: { label: ERASE_INPUT_LABEL, matchValue: 'owner@example.com' },
            confirmLabel: 'Erase',
            cancelLabel: 'Keep my account',
          },
          action: { type: 'fetch' as const, method: 'POST' as const, url: '/api/mock/erase' },
        },
        {
          type: 'button' as const,
          variant: 'destructive' as const,
          content: 'Close my account',
          props: { id: 'close-account' },
          confirm: {
            title: 'Close this account?',
            message: ERASURE_MESSAGE,
            role: 'alertdialog' as const,
            confirmLabel: 'Close',
            cancelLabel: 'Keep my account',
          },
          action: { type: 'fetch' as const, method: 'POST' as const, url: '/api/mock/close' },
        },
      ],
    },
  ],
} as unknown as AppEncoded

/**
 * Where each rendered line of an element's text starts and ends, read off its
 * text range: the lines a reader sees, not the box the element is laid out in.
 */
const lineEdges = (locator: Locator): Promise<{ left: number; right: number }[]> =>
  locator.evaluate((element) => {
    const range = document.createRange()
    range.selectNodeContents(element)
    const lines = new Map<number, { left: number; right: number }>()
    for (const rect of Array.from(range.getClientRects())) {
      if (rect.width === 0) continue
      const top = Math.round(rect.top)
      const line = lines.get(top)
      lines.set(
        top,
        line === undefined
          ? { left: rect.left, right: rect.right }
          : { left: Math.min(line.left, rect.left), right: Math.max(line.right, rect.right) }
      )
    }
    return [...lines.values()]
  })

test.describe('US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-CONFIRM-OBJECT: a type-to-confirm gate reads from one edge', () => {
  test(
    'APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-012: a type-to-confirm gate sets its message on the left edge of its title and lets it run the full width of the dialog, as a plain confirm does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an account page whose erase button asks for the owner's address,
      // with a message long enough to wrap, and a plain confirm with the same message
      await startServerWithSchema(wrappedMessageApp)
      await page.goto('/')

      // WHEN: the owner opens the type-to-confirm gate
      await page.locator('#erase-account').click()
      const gate = page.getByRole('alertdialog', { name: ERASE_TITLE })
      await expect(gate).toBeVisible()
      const title = gate.getByText(ERASE_TITLE, { exact: true })
      const message = gate.getByText(ERASURE_MESSAGE, { exact: true })
      await expect(message).toBeVisible()

      // THEN: the message wraps onto more than one line (the precondition of the
      // reading below)
      const lines = await lineEdges(message)
      expect(lines.length, 'the message fits on one line').toBeGreaterThan(1)

      // AND: every line of the message starts on the title's left edge, rather
      // than being centred under it
      const [titleLine] = await lineEdges(title)
      for (const line of lines) {
        expect(Math.abs(line.left - (titleLine?.left ?? Number.NaN))).toBeLessThanOrEqual(1)
      }
      expect(await message.evaluate((element) => getComputedStyle(element).textAlign)).toMatch(
        /^(left|start)$/
      )

      // AND: its longest line reaches across the column the title sits in,
      // rather than being held to a narrower, balanced measure
      const columnWidth = await message.evaluate(
        (element) => (element.parentElement ?? element).getBoundingClientRect().width
      )
      const longest = Math.max(...lines.map((line) => line.right - line.left))
      expect(longest / columnWidth, 'the message is held to a narrower measure').toBeGreaterThan(
        0.85
      )
      await gate.getByRole('button', { name: 'Keep my account' }).click()
      await expect(gate).toBeHidden()

      // WHEN (control): the owner opens the plain confirm instead
      await page.locator('#close-account').click()
      const plain = page.getByRole('alertdialog', { name: 'Close this account?' })
      await expect(plain).toBeVisible()

      // THEN: its message starts on its title's left edge too, as it always has
      const [plainTitle] = await lineEdges(plain.getByText('Close this account?', { exact: true }))
      for (const line of await lineEdges(plain.getByText(ERASURE_MESSAGE, { exact: true }))) {
        expect(Math.abs(line.left - (plainTitle?.left ?? Number.NaN))).toBeLessThanOrEqual(1)
      }
    }
  )
})

/**
 * A bookkeeping page whose buttons each start an automation behind a `confirm`:
 * the object form, the string form, and the object form with a phrase to type.
 * Each automation writes its own line in the journal, so what ran is read there.
 */
const journalAutomation = (name: string, line: string) => ({
  name,
  trigger: { type: 'manual' as const },
  actions: [
    {
      name: 'writeLine',
      type: 'record' as const,
      operator: 'create' as const,
      props: { table: 'journal', data: { line } },
    },
  ],
})

const monthEndApp = {
  name: 'month-end-app',
  tables: [
    {
      name: 'journal',
      fields: [{ name: 'line', type: 'single-line-text' as const }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  automations: [
    journalAutomation('close-month', 'September closed'),
    journalAutomation('send-reminders', 'Reminders sent'),
    journalAutomation('purge-drafts', 'Drafts purged'),
  ],
  pages: [
    {
      id: '1',
      name: 'month-end',
      path: '/',
      meta: { lang: 'en-US', title: 'Month end', description: 'Close the books' },
      components: [
        {
          type: 'button' as const,
          content: 'Close September',
          confirm: {
            title: 'Close September?',
            message: 'Nobody can change its invoices afterwards.',
            confirmLabel: 'Close the month',
            cancelLabel: 'Not yet',
            irreversible: true,
          },
          action: { type: 'automation' as const, name: 'close-month', await: true },
        },
        {
          type: 'button' as const,
          content: 'Send reminders',
          confirm: 'Email every client who has not paid?',
          action: { type: 'automation' as const, name: 'send-reminders' },
        },
        {
          type: 'button' as const,
          content: 'Purge drafts',
          confirm: {
            title: 'Purge the drafts?',
            message: 'Every draft invoice is erased.',
            input: { label: 'Type the month', matchValue: 'September' },
            confirmLabel: 'Purge',
          },
          action: { type: 'automation' as const, name: 'purge-drafts' },
        },
      ],
    },
  ],
} as unknown as AppEncoded

/** The lines the automations wrote in the journal, in the order they were written. */
const journalLines = async (page: Page): Promise<readonly string[]> => {
  const response = await page.request.get('/api/tables/journal/records?sort=id')
  expect(response.ok()).toBe(true)
  const body = (await response.json()) as {
    readonly records: ReadonlyArray<{ readonly fields: { readonly line: string } }>
  }
  return body.records.map((record) => record.fields.line)
}

/** Whether the browser still holds a signed-in session. */
const isSignedIn = async (page: Page): Promise<boolean> => {
  const text = (await (await page.request.get('/api/auth/get-session')).text()).trim()
  return !['', 'null', '{}'].includes(text)
}

/** A page whose Sign out and Leave the draft buttons each ask before they act. */
const leavingApp = {
  name: 'confirm-leaving-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  pages: [
    {
      id: '1',
      name: 'quote',
      path: '/quote',
      meta: { lang: 'en-US', title: 'Quote', description: 'A quote being written' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Quote for Harbor Logistics' },
        {
          type: 'button' as const,
          content: 'Sign out',
          confirm: {
            title: 'Sign out now?',
            message: 'You will need your password to come back.',
            confirmLabel: 'Yes, sign out',
            cancelLabel: 'Stay signed in',
          },
          action: { type: 'auth' as const, method: 'logout' as const },
        },
        {
          type: 'button' as const,
          content: 'Leave the draft',
          confirm: {
            title: 'Leave this draft?',
            message: 'What you typed is not saved.',
            confirmLabel: 'Leave',
            cancelLabel: 'Keep writing',
          },
          action: { type: 'navigate' as const, path: '/quotes' },
        },
      ],
    },
    {
      id: '2',
      name: 'quotes',
      path: '/quotes',
      meta: { lang: 'en-US', title: 'Quotes', description: 'Every quote' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'All quotes' }],
    },
  ],
} as unknown as AppEncoded

// A button's `confirm` is drawn into the page whatever its action, and is asked whatever its
// action: an automation, a sign-out and a page change wait for the answer as a `fetch` does.
test.describe('US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-CONFIRM-OBJECT: a confirm asks whatever the action is', () => {
  test(
    'APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-013: a button that starts an automation asks its confirm first, as an object, as a string or with a phrase to type: dismissing it starts nothing, and confirming it starts the automation once',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a month-end page whose three buttons each start an automation
      // behind a confirm, and every request that starts one is counted
      await startServerWithSchema(monthEndApp)
      await page.goto('/')
      const started: string[] = []
      page.on('request', (request) => {
        if (request.method() === 'POST' && request.url().includes('/api/automations/')) {
          started.push(request.url())
        }
      })

      // WHEN: the bookkeeper presses Close September
      await page.getByRole('button', { name: 'Close September', exact: true }).click()

      // THEN: she is asked first, and answering Not yet starts nothing
      const closing = page.getByRole('alertdialog', { name: 'Close September?' })
      await expect(closing).toBeVisible()
      await expect(closing).toContainText('Nobody can change its invoices afterwards.')
      await closing.getByRole('button', { name: 'Not yet' }).click()
      await expect(closing).toBeHidden()

      // WHEN: she presses Send reminders, whose confirm is a plain sentence
      await page.getByRole('button', { name: 'Send reminders', exact: true }).click()

      // THEN: she is asked that sentence, and Cancel starts nothing
      const reminding = page.getByRole('alertdialog', {
        name: 'Email every client who has not paid?',
      })
      await expect(reminding).toBeVisible()
      await reminding.getByRole('button', { name: 'Cancel' }).click()
      await expect(reminding).toBeHidden()

      // WHEN: she presses Purge drafts, whose confirm asks for a phrase
      await page.getByRole('button', { name: 'Purge drafts', exact: true }).click()

      // THEN: it waits for the phrase, and closing it with Escape starts nothing
      const purging = page.getByRole('alertdialog', { name: 'Purge the drafts?' })
      await expect(purging).toBeVisible()
      await expect(purging.getByRole('button', { name: 'Purge', exact: true })).toBeDisabled()
      await page.keyboard.press('Escape')
      await expect(purging).toBeHidden()
      expect(started, 'a dismissed confirm started an automation').toEqual([])
      expect(await journalLines(page)).toEqual([])

      // WHEN: she presses Close September again and confirms
      await page.getByRole('button', { name: 'Close September', exact: true }).click()
      await closing.getByRole('button', { name: 'Close the month' }).click()

      // THEN: the month is closed, once
      await expect.poll(() => journalLines(page)).toEqual(['September closed'])

      // WHEN: she presses Send reminders again and confirms
      await page.getByRole('button', { name: 'Send reminders', exact: true }).click()
      await reminding.getByRole('button', { name: 'Send reminders', exact: true }).click()

      // THEN: the reminders are sent, once, and nothing else ever ran
      await expect.poll(() => journalLines(page)).toEqual(['September closed', 'Reminders sent'])
      expect(started).toHaveLength(2)
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-014: a button that signs the reader out asks its confirm first: cancelling keeps her signed in where she is, and confirming signs her out',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: a signed-in reader on a page whose Sign out button asks first
      await startServerWithSchema(leavingApp)
      await createAuthenticatedUser(USER)
      await page.goto('/quote')
      expect(await isSignedIn(page)).toBe(true)

      // WHEN: she presses Sign out
      await page.getByRole('button', { name: 'Sign out', exact: true }).click()

      // THEN: she is asked first
      const asked = page.getByRole('alertdialog', { name: 'Sign out now?' })
      await expect(asked).toBeVisible()

      // AND: staying keeps her session and her page
      await asked.getByRole('button', { name: 'Stay signed in' }).click()
      await expect(asked).toBeHidden()
      expect(await isSignedIn(page)).toBe(true)
      await expect(page).toHaveURL(/\/quote$/)

      // WHEN: she presses Sign out again and confirms
      await page.getByRole('button', { name: 'Sign out', exact: true }).click()
      await asked.getByRole('button', { name: 'Yes, sign out' }).click()

      // THEN: her session is over
      await expect.poll(() => isSignedIn(page)).toBe(false)
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-CONFIRM-OBJECT-015: a button that opens another page asks its confirm first: cancelling keeps the reader on the page, and confirming opens the other page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a reader writing a quote, on a page whose Leave the draft button asks first
      await startServerWithSchema(leavingApp)
      await page.goto('/quote')

      // WHEN: she presses Leave the draft
      await page.getByRole('button', { name: 'Leave the draft', exact: true }).click()

      // THEN: she is asked first, and keeping on writing leaves her on the quote
      const asked = page.getByRole('alertdialog', { name: 'Leave this draft?' })
      await expect(asked).toBeVisible()
      await asked.getByRole('button', { name: 'Keep writing' }).click()
      await expect(asked).toBeHidden()
      await expect(page).toHaveURL(/\/quote$/)
      await expect(page.getByRole('heading', { name: 'Quote for Harbor Logistics' })).toBeVisible()

      // WHEN: she presses it again and confirms
      await page.getByRole('button', { name: 'Leave the draft', exact: true }).click()
      await asked.getByRole('button', { name: 'Leave', exact: true }).click()

      // THEN: the list of quotes opens
      await expect(page).toHaveURL(/\/quotes$/)
      await expect(page.getByRole('heading', { name: 'All quotes' })).toBeVisible()
    }
  )
})
