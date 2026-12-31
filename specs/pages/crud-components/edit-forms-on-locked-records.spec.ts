/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for an edit form on a record a lock rule holds
 *
 * Source: docs/user-stories/as-developer/pages/crud-components.md
 * User Story: US-PAGES-CRUD-COMPONENTS-010
 *
 * A story of its own because the update-form story holds the 50 criteria a
 * story may carry; it continues `APP-PAGES-CRUD-112` in
 * `update-record-form.spec.ts`, whose orders desk this file boots again.
 *
 * A fulfilled order keeps its customer and amount (a lock naming fields); a
 * cancelled order is closed as a whole (a lock naming no field, which the
 * record's `_locks` reads as `fields: '*'`). The form reads `_locks`:
 *   - a whole-record lock is said ONCE, in a `[data-lock-notice]` above the
 *     fields (the record drawer's anatomy), every control is disabled, and the
 *     submit stays drawn but disabled
 *   - a field-level lock keeps its message beside the field, tied to the
 *     control by `aria-describedby`, and marks the `[data-slot="field"]` box
 *     `data-disabled="true"`, which dims the label as shadcn's Field does
 */

const ORDER_FROZEN_MESSAGE = 'A fulfilled order keeps its customer and amount.'
const ORDER_CLOSED_MESSAGE = 'A cancelled order is closed for good.'

const ordersLockedDeskApp = {
  name: 'orders-locked-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [
        { id: 1, name: 'customer', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'status',
          type: 'single-select' as const,
          options: ['open', 'packed', 'fulfilled', 'cancelled'],
        },
        { id: 3, name: 'amount', type: 'decimal' as const },
      ],
      rules: [
        {
          name: 'order-frozen-once-fulfilled',
          kind: 'lock' as const,
          when: { field: 'status', operator: 'eq' as const, value: 'fulfilled' },
          fields: ['customer', 'amount'],
          message: ORDER_FROZEN_MESSAGE,
        },
        {
          name: 'order-closed-once-cancelled',
          kind: 'lock' as const,
          when: { field: 'status', operator: 'eq' as const, value: 'cancelled' },
          message: ORDER_CLOSED_MESSAGE,
        },
      ],
    },
  ],
  pages: [
    {
      name: 'edit-order',
      path: '/orders/:id/edit',
      meta: { lang: 'en-US', title: 'Edit order', description: 'Edit one order' },
      components: [
        {
          type: 'form' as const,
          props: { id: 'edit-order-form' },
          action: { type: 'crud' as const, operation: 'update' as const, table: 'orders' },
          dataSource: { table: 'orders', mode: 'single' as const, param: 'id' },
        },
      ],
    },
  ],
} as const

/** An open order, a fulfilled one, and a cancelled one. */
const ORDER_ROWS =
  "INSERT INTO orders (id, customer, status, amount) VALUES (1, 'Brightwater Café', 'open', 180), (2, 'Harbour Books', 'fulfilled', 75), (3, 'Linden Florists', 'cancelled', 64)"

/** The `[data-slot="field"]` box that holds the control named `name`. */
const fieldBox = (page: Page, name: string) =>
  page.locator('[data-slot="field"]', { has: page.locator(`[name="${name}"]`) })

const editForm = (page: Page) => page.locator('form#edit-order-form')

/** Open an order's edit page, once its form holds the record's customer. */
const openOrder = async (page: Page, id: number, customer: string): Promise<void> => {
  await page.goto(`/orders/${String(id)}/edit`)
  await waitForIslandReady(page)
  await expect(editForm(page).locator('[name="customer"]')).toHaveValue(customer)
}

/** 114: one notice above the fields, nothing usable, the submit drawn and off. */
const expectClosedForm = async (page: Page): Promise<void> => {
  const form = editForm(page)
  const notice = form.locator('[data-lock-notice]')
  await expect(notice).toHaveCount(1)
  await expect(notice).toHaveText(ORDER_CLOSED_MESSAGE)
  const noticeBox = await notice.boundingBox()
  const firstFieldBox = await form.locator('[data-slot="field"]').first().boundingBox()
  expect(noticeBox?.y ?? Infinity).toBeLessThan(firstFieldBox?.y ?? -Infinity)
  await expect(form.getByText(ORDER_CLOSED_MESSAGE)).toHaveCount(1)
  for (const name of ['customer', 'amount', 'status']) {
    await expect(fieldBox(page, name)).not.toContainText(ORDER_CLOSED_MESSAGE)
  }
  await expect(form.locator('[name="customer"]')).toBeDisabled()
  await expect(form.locator('[name="amount"]')).toBeDisabled()
  await expect(page.getByRole('combobox', { name: 'Status' })).toBeDisabled()
  const submit = form.locator('button[type="submit"]')
  await expect(submit).toBeVisible()
  await expect(submit).toBeDisabled()
}

/** 115: each held control described by the rule's message, its field marked disabled. */
const expectHeldFieldsDescribed = async (page: Page): Promise<void> => {
  for (const name of ['customer', 'amount']) {
    const control = editForm(page).locator(`[name="${name}"]`)
    await expect(control).toBeDisabled()
    await expect(control).toHaveAccessibleDescription(ORDER_FROZEN_MESSAGE)
    await expect(fieldBox(page, name)).toHaveAttribute('data-disabled', 'true')
  }
  await expect(fieldBox(page, 'status')).not.toHaveAttribute('data-disabled', 'true')
  await expect(page.getByRole('combobox', { name: 'Status' })).not.toHaveAccessibleDescription(
    ORDER_FROZEN_MESSAGE
  )
}

/**
 * APP-PAGES-CRUD-127 / -128 — the same form when it lists its fields. An
 * invoice desk whose edit form names `number`, `amount` and `status` in a
 * component-level `fields:` list, on a page only a signed-in reader opens. A
 * validated invoice keeps its number and amount (a lock naming fields), and an
 * invoice's status moves draft → sent → validated (or voided once sent). The
 * listed form must read the record's `_locks` as the unlisted one does.
 */
const INVOICE_FROZEN_MESSAGE = 'Locked once validated.'

const invoicesDeskApp = {
  name: 'invoices-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'invoices',
      fields: [
        { id: 1, name: 'number', type: 'single-line-text' as const },
        { id: 2, name: 'amount', type: 'integer' as const },
        {
          id: 3,
          name: 'status',
          type: 'single-select' as const,
          options: ['draft', 'sent', 'validated', 'voided'],
        },
      ],
      rules: [
        {
          name: 'invoice-frozen-once-validated',
          kind: 'lock' as const,
          when: { field: 'status', operator: 'eq' as const, value: 'validated' },
          fields: ['number', 'amount'],
          message: INVOICE_FROZEN_MESSAGE,
        },
        {
          name: 'invoice-status-flow',
          kind: 'transition' as const,
          field: 'status',
          allow: [
            { from: 'draft', to: ['sent'] },
            { from: 'sent', to: ['validated', 'voided'] },
          ],
          message: 'An invoice is sent before it is validated or voided.',
        },
      ],
    },
  ],
  pages: [
    {
      name: 'invoice',
      path: '/invoices/:id',
      access: { require: 'authenticated' as const },
      meta: { lang: 'en-US', title: 'Invoice', description: 'Edit one invoice' },
      components: [
        {
          type: 'form' as const,
          props: { id: 'edit-invoice-form' },
          dataSource: { table: 'invoices', mode: 'single' as const, param: 'id' },
          action: {
            type: 'crud' as const,
            operation: 'update' as const,
            table: 'invoices',
            submitLabel: 'Save',
          },
          fields: [{ field: 'number' }, { field: 'amount' }, { field: 'status' }],
        },
      ],
    },
  ],
} as const

/** A draft invoice, and a validated one the lock holds. */
const INVOICE_ROWS =
  "INSERT INTO invoices (id, number, amount, status) VALUES (1, 'A-1', 10, 'draft'), (2, 'A-2', 25, 'validated')"

const invoiceForm = (page: Page) => page.locator('form#edit-invoice-form')

/** Open an invoice's page, once its form holds the invoice's number. */
const openInvoice = async (page: Page, id: number, number: string): Promise<void> => {
  await page.goto(`/invoices/${String(id)}`)
  await waitForIslandReady(page)
  await expect(invoiceForm(page).locator('[name="number"]')).toHaveValue(number)
}

/** 127: on the validated invoice the held controls are off and say why; status is free. */
const expectListedHeldFields = async (page: Page): Promise<void> => {
  for (const name of ['number', 'amount']) {
    const control = invoiceForm(page).locator(`[name="${name}"]`)
    await expect(control).toBeDisabled()
    await expect(control).toHaveAccessibleDescription(INVOICE_FROZEN_MESSAGE)
    await expect(fieldBox(page, name)).toHaveAttribute('data-disabled', 'true')
  }
  const status = invoiceForm(page).getByRole('combobox', { name: 'Status' })
  await expect(status).toBeEnabled()
  await expect(status).not.toHaveAccessibleDescription(INVOICE_FROZEN_MESSAGE)
}

/** 128: on the sent invoice the status choice offers what it holds and its two moves. */
const expectListedStatusMoves = async (page: Page): Promise<void> => {
  const status = invoiceForm(page).getByRole('combobox', { name: 'Status' })
  await status.click()
  const listbox = page.getByRole('listbox')
  for (const offered of ['sent', 'validated', 'voided']) {
    await expect(listbox.getByRole('option', { name: offered, exact: true })).toBeVisible()
  }
  await expect(listbox.getByRole('option', { name: 'draft', exact: true })).toHaveCount(0)
  await page.keyboard.press('Escape')
}

test.describe('US-PAGES-CRUD-COMPONENTS-010: Edit Forms on Locked Records', () => {
  test(
    'APP-PAGES-CRUD-114: an edit form on a record a lock rule closes as a whole says so once above its fields, and draws every control and its submit as disabled',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: an open order, and a cancelled one a lock naming no field closes
      // as a whole; an admin edits them — rules bind admins too
      await startServerWithSchema(ordersLockedDeskApp)
      await createAuthenticatedAdmin()
      await executeQuery(ORDER_ROWS)

      // GIVEN (control): the open order's form is free, with no lock notice
      await openOrder(page, 1, 'Brightwater Café')
      await expect(editForm(page).locator('[name="customer"]')).toBeEnabled()
      await expect(editForm(page).locator('button[type="submit"]')).toBeEnabled()
      await expect(editForm(page).locator('[data-lock-notice]')).toHaveCount(0)

      // WHEN: the admin opens the cancelled order's edit page
      await openOrder(page, 3, 'Linden Florists')

      // THEN: one lock notice above the fields reads the rule's message, which
      // no field repeats, every control is disabled, and the submit stays in
      // view, disabled
      await expectClosedForm(page)
    }
  )

  test(
    'APP-PAGES-CRUD-115: an edit form ties each control a lock rule holds to the message saying why, and marks its field disabled',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: a fulfilled order, whose customer and amount the lock holds
      await startServerWithSchema(ordersLockedDeskApp)
      await createAuthenticatedAdmin()
      await executeQuery(ORDER_ROWS)

      // WHEN: the admin opens its edit page
      await openOrder(page, 2, 'Harbour Books')

      // THEN: each held control is described by the rule's message, so a screen
      // reader says why it cannot be changed, and the field holding it is
      // marked disabled, which dims its label; the free status carries neither
      await expectHeldFieldsDescribed(page)
    }
  )

  test(
    'APP-PAGES-CRUD-127: an edit form that lists its fields draws each listed field a lock rule holds as disabled, tied to the rule message, before any save',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: an invoice form listing number, amount and status, on a page for
      // signed-in readers; a draft invoice and a validated one whose number and
      // amount a lock holds; the reader is an admin — rules bind admins too
      await startServerWithSchema(invoicesDeskApp)
      await createAuthenticatedAdmin()
      await executeQuery(INVOICE_ROWS)

      // GIVEN (control): the draft invoice's listed fields are free, with no lock message
      await openInvoice(page, 1, 'A-1')
      for (const name of ['number', 'amount']) {
        await expect(invoiceForm(page).locator(`[name="${name}"]`)).toBeEnabled()
      }
      await expect(invoiceForm(page)).not.toContainText(INVOICE_FROZEN_MESSAGE)

      // GIVEN (control): the records API tells this admin the same verdict
      const read = await page.request.get('/api/tables/invoices/records/2')
      expect(read.status()).toBe(200)
      const body = (await read.json()) as { _locks?: { fields?: unknown } }
      expect(body._locks?.fields).toEqual(expect.arrayContaining(['number', 'amount']))

      // WHEN: the admin opens the validated invoice
      await openInvoice(page, 2, 'A-2')

      // THEN: number and amount are drawn disabled before any save, each
      // described by the rule's message; status, which no lock holds, stays free
      await expectListedHeldFields(page)

      // AND: the server still judges the save: a forced write is refused with the message
      const forced = await page.request.patch('/api/tables/invoices/records/2', {
        data: { fields: { amount: 99 } },
      })
      expect(forced.status()).toBe(400)
      expect(await forced.text()).toContain(INVOICE_FROZEN_MESSAGE)
      const { rows } = await executeQuery('SELECT amount FROM invoices WHERE id = 2')
      expect(Number(rows[0]?.amount)).toBe(25)
    }
  )

  test(
    'APP-PAGES-CRUD-128: an edit form that lists its fields offers, for a field a transition rule moves, only the value it holds and the moves the record may make',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the listed invoice form, and a sent invoice whose status may move
      // only to validated or voided
      await startServerWithSchema(invoicesDeskApp)
      await createAuthenticatedAdmin()
      await executeQuery(INVOICE_ROWS)
      await executeQuery("UPDATE invoices SET status = 'sent' WHERE id = 1")

      // WHEN: the admin opens the sent invoice and its status choice
      await openInvoice(page, 1, 'A-1')

      // THEN: the choice offers sent, validated and voided, and never draft,
      // a move the rule would refuse
      await expectListedStatusMoves(page)
    }
  )

  test(
    'APP-PAGES-CRUD-LOCKED-RECORD-REGRESSION: an admin opens a cancelled order that can no longer change and a fulfilled one whose customer and amount are held, and is told why on each',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // The orders desk serves 114 and 115
      await startServerWithSchema(ordersLockedDeskApp)
      await createAuthenticatedAdmin()
      await executeQuery(ORDER_ROWS)

      await test.step('APP-PAGES-CRUD-114: the cancelled order says so once, with nothing usable and its submit off', async () => {
        await openOrder(page, 3, 'Linden Florists')
        await expectClosedForm(page)
      })

      await test.step('APP-PAGES-CRUD-115: the fulfilled order ties each held control to its reason and dims its field', async () => {
        await openOrder(page, 2, 'Harbour Books')
        await expectHeldFieldsDescribed(page)
      })

      // Reboot: the invoice desk, whose edit form lists its fields
      await startServerWithSchema(invoicesDeskApp, { freshDatabase: true })
      await createAuthenticatedAdmin()
      await executeQuery(INVOICE_ROWS)

      await test.step("APP-PAGES-CRUD-127: the listed form draws the validated invoice's held fields disabled, saying why", async () => {
        await openInvoice(page, 2, 'A-2')
        await expectListedHeldFields(page)
      })

      await test.step('APP-PAGES-CRUD-128: the listed form offers the sent invoice only its held status and its moves', async () => {
        await executeQuery("UPDATE invoices SET status = 'sent' WHERE id = 1")
        await openInvoice(page, 1, 'A-1')
        await expectListedStatusMoves(page)
      })
    }
  )
})
