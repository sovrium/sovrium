/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { BusinessRule } from '@/domain/models/app/tables'
import type { DatabaseDialect } from '@/specs/fixtures/dialect-parameterize'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIResponse } from '@playwright/test'

/**
 * E2E Tests for Lock Rules (`tables[].rules[]` with `kind: lock`)
 *
 * Source: docs/user-stories/as-developer/tables/business-rules/lock-rules.md
 * User Story: US-TABLES-BUSINESS-RULES-LOCK-RULES
 *
 * A lock keeps fields — or the whole record — from changing while the STORED
 * record matches `when`, and may keep it from being deleted. A refused write
 * answers `400 VALIDATION_ERROR` carrying the rule's name and the author's
 * message. Everyone is bound, an admin included, but the roles a rule lists in
 * `exemptRoles`. `when` may read the parent through one many-to-one hop.
 *
 * The file stays on the spawned server: its regression runs on both database
 * engines (`eachDialect`), and an in-process worker binds one engine for life.
 */

const FROZEN_MESSAGE = "The invoice number can't change after validation."
const KEPT_MESSAGE = 'A paid invoice is kept for the accounts; it cannot be deleted.'
const LINES_MESSAGE = 'This invoice is validated; its lines can no longer change.'
const SEALED_MESSAGE = 'A validated invoice is sealed; only its status and payment date move.'

const everyone = {
  read: 'authenticated',
  create: 'authenticated',
  update: 'authenticated',
  delete: 'authenticated',
} as const

/** The number and the amount freeze once validated; the accountant may still correct them. */
const frozenOnceValidated = {
  name: 'invoice-frozen-once-validated',
  kind: 'lock',
  when: { field: 'status', operator: 'in', value: ['validated', 'paid'] },
  fields: ['number', 'amount'],
  message: FROZEN_MESSAGE,
  exemptRoles: ['accountant'],
} as const satisfies BusinessRule

/** A paid invoice is never deleted, whoever asks. */
const keptOncePaid = {
  name: 'invoice-kept-once-paid',
  kind: 'lock',
  when: { field: 'status', operator: 'eq', value: 'paid' },
  blocks: ['delete'],
  message: KEPT_MESSAGE,
} as const satisfies BusinessRule

/** The lines of a validated invoice, read through their many-to-one `invoice`. */
const linesFrozenWithInvoice = {
  name: 'lines-frozen-with-invoice',
  kind: 'lock',
  when: { field: 'invoice.status', operator: 'in', value: ['validated', 'paid'] },
  blocks: ['update', 'delete'],
  message: LINES_MESSAGE,
} as const satisfies BusinessRule

/**
 * The due and payment dates fixed once validated, with no `message` of the
 * author's (037): the refusal reads the default copy, naming each field by its
 * label, or by its column name made readable when it has none.
 */
const datesFixedOnceValidated = {
  name: 'invoice-dates-fixed-once-validated',
  kind: 'lock',
  when: { field: 'status', operator: 'in', value: ['validated', 'paid'] },
  fields: ['due_date', 'paid_at'],
} as const satisfies BusinessRule

/** A paid invoice closed for good, every field at once, with no `message` (037). */
const closedOncePaid = {
  name: 'invoice-closed-once-paid',
  kind: 'lock',
  when: { field: 'status', operator: 'eq', value: 'paid' },
} as const satisfies BusinessRule

/** The default copy of a lock without a `message` (037). */
const DUE_DATE_DEFAULT = 'Due date can no longer be changed.'
const PAYMENT_DATE_DEFAULT = 'Payment date can no longer be changed.'
const RECORD_DEFAULT = 'This record can no longer be changed.'

/** Every writable field but the status and the payment date (003, `except`). */
const sealedOnceValidated = {
  name: 'invoice-sealed-once-validated',
  kind: 'lock',
  when: { field: 'status', operator: 'in', value: ['validated', 'paid'] },
  except: ['status', 'paid_at'],
  message: SEALED_MESSAGE,
} as const satisfies BusinessRule

/**
 * A design studio's invoicing: invoices and their lines, under the given
 * rules. `accountant` sits below the admin tier (level 30 < 80), so only its
 * place in `exemptRoles` frees it from a rule.
 */
const billingApp = (
  invoiceRules: readonly BusinessRule[],
  lineRules: readonly BusinessRule[] = [linesFrozenWithInvoice]
) =>
  ({
    name: 'atelier-billing',
    auth: {
      strategies: [{ type: 'emailAndPassword' }],
      roles: [{ name: 'accountant', description: 'Closes the books', level: 30 }],
    },
    tables: [
      {
        id: 1,
        name: 'invoices',
        fields: [
          { id: 1, name: 'number', type: 'single-line-text', required: true },
          { id: 2, name: 'amount', type: 'decimal' },
          { id: 3, name: 'customer', type: 'single-line-text' },
          {
            id: 4,
            name: 'status',
            type: 'single-select',
            options: ['draft', 'validated', 'paid'],
          },
          { id: 5, name: 'paid_at', type: 'date', label: 'Payment date' },
          { id: 6, name: 'due_date', type: 'date' },
        ],
        permissions: everyone,
        rules: invoiceRules,
      },
      {
        id: 2,
        name: 'invoice_lines',
        fields: [
          { id: 1, name: 'label', type: 'single-line-text', required: true },
          {
            id: 2,
            name: 'invoice',
            type: 'relationship',
            relatedTable: 'invoices',
            relationType: 'many-to-one',
            displayField: 'number',
          },
        ],
        permissions: everyone,
        rules: lineRules,
      },
    ],
  }) as const

/**
 * The app the criteria share: the frozen number, the kept paid invoice, the
 * frozen lines, and the two locks without a message (037) — the dates of a
 * validated invoice, and the whole of a paid one.
 */
const lockedBilling = billingApp([
  frozenOnceValidated,
  keptOncePaid,
  datesFixedOnceValidated,
  closedOncePaid,
])

/** One draft, one validated and one paid invoice, each with a line (ids above any sequence). */
const SEED_BILLING = [
  `INSERT INTO invoices (id, number, amount, customer, status, paid_at) VALUES
    (101, 'F-2026-0101', 480.00, 'Maison Vidal', 'draft', NULL),
    (102, 'F-2026-0102', 1250.00, 'Atelier Durand', 'validated', NULL),
    (103, 'F-2026-0103', 320.00, 'Boulangerie Petit', 'paid', '2026-10-02')`,
  `INSERT INTO invoice_lines (id, label, invoice) VALUES
    (201, 'Design workshop', 101),
    (202, 'Brand audit', 102),
    (203, 'Print run', 103)`,
]

const storedInvoice = async (executeQuery: ExecuteQueryFn, id: number) =>
  (
    await executeQuery(
      `SELECT number, CAST(amount AS TEXT) AS amount, customer, status, CAST(paid_at AS TEXT) AS paid_at FROM invoices WHERE id = ${id}`
    )
  ).rows[0] as {
    readonly number: string
    readonly amount: string
    readonly customer: string
    readonly status: string
    readonly paid_at: string | null
  }

const storedLineLabel = async (executeQuery: ExecuteQueryFn, id: number) =>
  (
    (await executeQuery(`SELECT label FROM invoice_lines WHERE id = ${id}`)).rows[0] as {
      readonly label: string
    }
  ).label

/** The drafts two colleagues validate at once, and the validated invoices paid and deleted at once (040). */
const RACED_DRAFTS = [301, 302, 303, 304, 305, 306] as const
const RACED_VALIDATED = [311, 312, 313, 314, 315, 316] as const
const RACED_BILLING = [
  `INSERT INTO invoices (id, number, amount, customer, status) VALUES ${[
    ...RACED_DRAFTS.map((id) => `(${id}, 'F-2026-${id}', 600.00, 'Studio Marchand', 'draft')`),
    ...RACED_VALIDATED.map(
      (id) => `(${id}, 'F-2026-${id}', 900.00, 'Librairie Garnier', 'validated')`
    ),
  ].join(', ')}`,
]

/**
 * The losing write of a raced pair (040): refused by the rule, judged on the
 * record the winner left (400), or as a write on a record that changed since
 * it was judged (409). Either way, nothing it asked for is written.
 */
const expectRacedRefusal = async (
  response: APIResponse,
  expected: { readonly rule: string; readonly message: string }
) => {
  const status = response.status()
  expect([400, 409], await response.text()).toContain(status)
  const body = await response.json()
  expect(body.success).toBe(false)
  if (status === 409) {
    expect(body.code).toBe('CONFLICT')
    return
  }
  expect(body.code).toBe('VALIDATION_ERROR')
  expect(body.rule).toBe(expected.rule)
  expect(body.message).toBe(expected.message)
}

/** The drafts two colleagues validate at once through the upsert, each with a new invoice beside (042). */
const UPSERTED_DRAFTS = [321, 322, 323, 324, 325, 326] as const
const UPSERTED_BILLING = [
  `INSERT INTO invoices (id, number, amount, customer, status) VALUES ${UPSERTED_DRAFTS.map(
    (id) => `(${id}, 'F-2026-${id}', 600.00, 'Studio Marchand', 'draft')`
  ).join(', ')}`,
]

/**
 * The losing upsert of a raced pair (042): its matched row refused by the
 * lock, judged on the record the winner left — the refusal names it at its
 * position — or refused as a write on a record that changed since it was
 * judged (409). Either way, none of its rows is written.
 */
const expectRacedUpsertRefusal = async (
  response: APIResponse,
  expected: { readonly rule: string; readonly message: string; readonly recordId: string }
) => {
  const status = response.status()
  expect([400, 409], await response.text()).toContain(status)
  const body = await response.json()
  if (status === 409) {
    expect(body.code).toBe('CONFLICT')
    return
  }
  expect(body.code).toBe('VALIDATION_ERROR')
  expect(body.message).toBe(expected.message)
  expect(body.errors).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        index: 0,
        recordId: expected.recordId,
        rule: expected.rule,
        message: expected.message,
      }),
    ])
  )
}

const invoiceNumbers = async (executeQuery: ExecuteQueryFn, numbers: readonly string[]) =>
  (
    (
      await executeQuery(
        `SELECT number FROM invoices WHERE number IN (${numbers.map((n) => `'${n}'`).join(', ')}) ORDER BY number`
      )
    ).rows as { readonly number: string }[]
  ).map((row) => row.number)

/**
 * A draft and a paid invoice, neither with a line, that went to the trash
 * before the studio declared its locks (046, 047): a link from a line would
 * refuse deleting them for good on its own.
 */
const TRASHED_UNLINED_INVOICES = [
  `INSERT INTO invoices (id, number, amount, customer, status, paid_at) VALUES
    (104, 'F-2026-0104', 210.00, 'Café Lumière', 'draft', NULL),
    (105, 'F-2026-0105', 640.00, 'Fromagerie Roux', 'paid', '2026-09-18')`,
  'UPDATE invoices SET deleted_at = CURRENT_TIMESTAMP WHERE id IN (104, 105)',
]

/** Whether a record sits in the trash, read straight from the table. */
const inTrash = async (executeQuery: ExecuteQueryFn, table: string, id: number) =>
  (
    (await executeQuery(`SELECT deleted_at FROM ${table} WHERE id = ${id}`)).rows[0] as {
      readonly deleted_at: unknown
    }
  ).deleted_at !== null

/** Give a signed-up user a role of the app's own, dialect-aware like the fixtures. */
const assignRole = async (
  executeQuery: ExecuteQueryFn,
  dialect: DatabaseDialect,
  userId: string,
  role: string
) => {
  const [table, placeholder] = dialect === 'sqlite' ? ['auth_user', '?'] : ['auth.user', '$1']
  await executeQuery(`UPDATE ${table} SET role = '${role}' WHERE id = ${placeholder}`, [userId])
}

/** The refusal of a rule: 400, VALIDATION_ERROR, the author's message, the rule named. */
const expectRuleRefusal = async (
  response: APIResponse,
  expected: { readonly rule: string; readonly message: string; readonly field?: string }
) => {
  expect(response.status(), await response.text()).toBe(400)
  const body = await response.json()
  expect(body.success).toBe(false)
  expect(body.code).toBe('VALIDATION_ERROR')
  expect(body.message).toBe(expected.message)
  expect(body.rule).toBe(expected.rule)
  if (expected.field !== undefined) expect(body.field).toBe(expected.field)
  expect(body.errors).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        rule: expected.rule,
        message: expected.message,
        ...(expected.field === undefined ? {} : { field: expected.field }),
      }),
    ])
  )
}

/** `sovrium validate` refuses the app, naming why. */
const expectValidateRefusal = async (app: object, reason: RegExp) => {
  const configPath = await createTempConfigFile(JSON.stringify(app), 'json')
  try {
    const { exitCode, stdout, stderr } = await captureCliCommand('validate', [configPath])
    expect(exitCode).not.toBe(0)
    expect(`${stdout}\n${stderr}`).toMatch(reason)
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

const expectValidateAccepts = async (app: object) => {
  const configPath = await createTempConfigFile(JSON.stringify(app), 'json')
  try {
    const { exitCode, stdout, stderr } = await captureCliCommand('validate', [configPath])
    expect(exitCode, `${stdout}\n${stderr}`).toBe(0)
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/** The same app with the frozen lock's `fields`/`when` replaced, for the 009 refusals. */
const withFrozenLock = (lock: Readonly<Record<string, unknown>>) => {
  const app = billingApp([{ ...frozenOnceValidated, ...lock } as BusinessRule])
  return {
    ...app,
    tables: app.tables.map((table) =>
      table.name === 'invoices'
        ? {
            ...table,
            fields: [...table.fields, { id: 7, name: 'sequence', type: 'autonumber' }],
          }
        : table
    ),
  }
}

test.describe('US-TABLES-BUSINESS-RULES-LOCK-RULES: Lock a Record’s Fields on Its State', () => {
  test(
    'APP-TABLES-RULES-001: a write changing a locked field of a record that matches the lock is refused with 400, the rule name and its message, and the record keeps its value',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a validated invoice whose number the lock freezes, and a member
      await startServerWithSchema(lockedBilling)
      await executeQuery(SEED_BILLING)
      await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })

      // WHEN: she renumbers the validated invoice
      const response = await request.patch('/api/tables/invoices/records/102', {
        data: { fields: { number: 'F-2026-0999' } },
      })

      // THEN: the write is refused with the rule's name and the author's message
      await expectRuleRefusal(response, {
        rule: 'invoice-frozen-once-validated',
        field: 'number',
        message: FROZEN_MESSAGE,
      })

      // AND: the invoice keeps its number
      expect((await storedInvoice(executeQuery, 102)).number).toBe('F-2026-0102')
    }
  )

  test(
    'APP-TABLES-RULES-002: a write sending a locked field its current value, beside a change to a free field, is saved',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the validated invoice, and a member editing it through a form
      // that re-posts every field
      await startServerWithSchema(lockedBilling)
      await executeQuery(SEED_BILLING)
      await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })

      // AND (control): a change to the locked number alone is refused
      const renumbered = await request.patch('/api/tables/invoices/records/102', {
        data: { fields: { number: 'F-2026-0999' } },
      })
      expect(renumbered.status()).toBe(400)

      // WHEN: she corrects the customer's name, re-sending the number and amount as stored
      const response = await request.patch('/api/tables/invoices/records/102', {
        data: {
          fields: { number: 'F-2026-0102', amount: 1250, customer: 'Atelier Durand & Fils' },
        },
      })

      // THEN: the write is saved, and the locked fields are unchanged
      expect(response.status(), await response.text()).toBe(200)
      expect(await storedInvoice(executeQuery, 102)).toMatchObject({
        number: 'F-2026-0102',
        customer: 'Atelier Durand & Fils',
      })
    }
  )

  test(
    'APP-TABLES-RULES-003: a lock naming fields leaves the other fields free, and a lock naming except locks every writable field but those',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a lock naming `fields: [number, amount]` on the validated invoice
      await startServerWithSchema(lockedBilling)
      await executeQuery(SEED_BILLING)
      await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })

      // WHEN: a member changes the amount, then the customer
      const amount = await request.patch('/api/tables/invoices/records/102', {
        data: { fields: { amount: 1400 } },
      })
      const customer = await request.patch('/api/tables/invoices/records/102', {
        data: { fields: { customer: 'Atelier Durand SARL' } },
      })

      // THEN: the listed amount is refused, the unlisted customer is saved
      await expectRuleRefusal(amount, {
        rule: 'invoice-frozen-once-validated',
        field: 'amount',
        message: FROZEN_MESSAGE,
      })
      expect(customer.status(), await customer.text()).toBe(200)

      // GIVEN: the same invoices under a lock that names `except: [status, paid_at]`
      await startServerWithSchema(billingApp([sealedOnceValidated], []), { freshDatabase: true })
      await executeQuery(SEED_BILLING)
      await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })

      // WHEN: she changes the customer, then records the payment
      const sealed = await request.patch('/api/tables/invoices/records/102', {
        data: { fields: { customer: 'Atelier Durand SARL' } },
      })
      const payment = await request.patch('/api/tables/invoices/records/102', {
        data: { fields: { status: 'paid', paid_at: '2026-10-27' } },
      })

      // THEN: the customer is locked like every field `except` leaves out,
      // while the status and the payment date move
      await expectRuleRefusal(sealed, {
        rule: 'invoice-sealed-once-validated',
        field: 'customer',
        message: SEALED_MESSAGE,
      })
      expect(payment.status(), await payment.text()).toBe(200)
      expect(await storedInvoice(executeQuery, 102)).toMatchObject({
        customer: 'Atelier Durand',
        status: 'paid',
        paid_at: '2026-10-27',
      })
    }
  )

  test(
    'APP-TABLES-RULES-004: a lock blocking delete refuses deleting a locked record with 400, and the record stays',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a paid invoice under a lock blocking `delete`
      await startServerWithSchema(lockedBilling)
      await executeQuery(SEED_BILLING)
      await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })

      // WHEN: a member deletes it
      const response = await request.delete('/api/tables/invoices/records/103')

      // THEN: the delete is refused with the rule's message
      await expectRuleRefusal(response, { rule: 'invoice-kept-once-paid', message: KEPT_MESSAGE })

      // AND: the invoice is still there to read
      const read = await request.get('/api/tables/invoices/records/103')
      expect(read.status(), await read.text()).toBe(200)
      expect((await read.json()).fields.number).toBe('F-2026-0103')
    }
  )

  test(
    'APP-TABLES-RULES-005: a record that does not match the lock is changed freely, and creating a record that would match it is accepted',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the frozen-number lock, a draft invoice, and a member
      await startServerWithSchema(lockedBilling)
      await executeQuery(SEED_BILLING)
      await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })

      // AND (control): the validated invoice's number is refused
      const locked = await request.patch('/api/tables/invoices/records/102', {
        data: { fields: { number: 'F-2026-0998' } },
      })
      expect(locked.status()).toBe(400)

      // WHEN: she renumbers the draft
      const draft = await request.patch('/api/tables/invoices/records/101', {
        data: { fields: { number: 'F-2026-0110', amount: 520 } },
      })

      // THEN: the draft is saved
      expect(draft.status(), await draft.text()).toBe(200)
      expect((await storedInvoice(executeQuery, 101)).number).toBe('F-2026-0110')

      // WHEN: she creates an invoice that starts validated
      const created = await request.post('/api/tables/invoices/records', {
        data: {
          fields: {
            number: 'F-2026-0104',
            amount: 90,
            customer: 'Café Lumière',
            status: 'validated',
          },
        },
      })

      // THEN: a create has no stored state to lock, so it is accepted
      expect(created.status(), await created.text()).toBe(201)
    }
  )

  test(
    'APP-TABLES-RULES-006: an admin is refused like a member',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the validated invoice, and an admin
      await startServerWithSchema(lockedBilling)
      await executeQuery(SEED_BILLING)
      await createAuthenticatedAdmin({ email: 'claire.fontaine@example.com' })

      // WHEN: the admin changes the locked amount, then deletes the paid invoice
      const amount = await request.patch('/api/tables/invoices/records/102', {
        data: { fields: { amount: 999 } },
      })
      const deleted = await request.delete('/api/tables/invoices/records/103')

      // THEN: both are refused like any caller's, and nothing changed
      await expectRuleRefusal(amount, {
        rule: 'invoice-frozen-once-validated',
        field: 'amount',
        message: FROZEN_MESSAGE,
      })
      await expectRuleRefusal(deleted, { rule: 'invoice-kept-once-paid', message: KEPT_MESSAGE })
      expect((await storedInvoice(executeQuery, 102)).amount).toMatch(/^1250(\.0+)?$/)
    }
  )

  test(
    'APP-TABLES-RULES-007: a caller whose role the rule lists in exemptRoles changes the locked field',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedMember,
      signIn,
      signOut,
    }) => {
      // GIVEN: the frozen-number lock exempting `accountant`, and an accountant
      await startServerWithSchema(lockedBilling)
      await executeQuery(SEED_BILLING)
      const { user } = await createAuthenticatedUser({
        email: 'julien.morel@example.com',
        password: 'Ledger2026!',
      })
      await assignRole(executeQuery, 'postgres', user.id, 'accountant')
      await signIn({ email: 'julien.morel@example.com', password: 'Ledger2026!' })

      // WHEN: the accountant corrects the validated invoice's number
      const corrected = await request.patch('/api/tables/invoices/records/102', {
        data: { fields: { number: 'F-2026-0102-A' } },
      })

      // THEN: the correction is saved
      expect(corrected.status(), await corrected.text()).toBe(200)
      expect((await storedInvoice(executeQuery, 102)).number).toBe('F-2026-0102-A')

      // WHEN: a member makes the same kind of change
      await signOut()
      await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })
      const refused = await request.patch('/api/tables/invoices/records/102', {
        data: { fields: { number: 'F-2026-0102-B' } },
      })

      // THEN: the member, whom the rule does not exempt, is refused
      await expectRuleRefusal(refused, {
        rule: 'invoice-frozen-once-validated',
        field: 'number',
        message: FROZEN_MESSAGE,
      })
    }
  )

  test(
    'APP-TABLES-RULES-008: a lock reading a field of the parent record through a many-to-one relationship locks the child records while the parent matches',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: lines frozen while their invoice is validated or paid
      await startServerWithSchema(lockedBilling)
      await executeQuery(SEED_BILLING)
      await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })

      // WHEN: a member relabels and deletes a line of the validated invoice
      const relabel = await request.patch('/api/tables/invoice_lines/records/202', {
        data: { fields: { label: 'Brand audit and naming' } },
      })
      const remove = await request.delete('/api/tables/invoice_lines/records/202')

      // THEN: both are refused, and the line keeps its label
      await expectRuleRefusal(relabel, {
        rule: 'lines-frozen-with-invoice',
        field: 'label',
        message: LINES_MESSAGE,
      })
      await expectRuleRefusal(remove, { rule: 'lines-frozen-with-invoice', message: LINES_MESSAGE })
      expect(await storedLineLabel(executeQuery, 202)).toBe('Brand audit')

      // WHEN: she relabels a line of the draft invoice
      const free = await request.patch('/api/tables/invoice_lines/records/201', {
        data: { fields: { label: 'Design workshop (two days)' } },
      })

      // THEN: the draft's line is saved
      expect(free.status(), await free.text()).toBe(200)
      expect(await storedLineLabel(executeQuery, 201)).toBe('Design workshop (two days)')
    }
  )

  test(
    'APP-TABLES-RULES-009: the config is refused when a lock names a field the table does not declare, a computed field, both fields and except, or a $currentUser value',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN (control): the invoicing app as declared validates
      await expectValidateAccepts(withFrozenLock({}))

      // WHEN/THEN: a lock naming a field the table does not declare is refused
      await expectValidateRefusal(
        withFrozenLock({ fields: ['number', 'discount'] }),
        /rule "invoice-frozen-once-validated": "discount" is not a field of this table/
      )

      // WHEN/THEN: a lock naming a computed field is refused
      await expectValidateRefusal(
        withFrozenLock({ fields: ['sequence'] }),
        /rule "invoice-frozen-once-validated": "sequence" is an? autonumber field, computed rather than written/
      )

      // WHEN/THEN: a lock naming both `fields` and `except` is refused
      await expectValidateRefusal(
        withFrozenLock({ except: ['status'] }),
        /rule "invoice-frozen-once-validated" declares both fields and except/
      )

      // WHEN/THEN: a lock whose condition names the caller is refused
      await expectValidateRefusal(
        withFrozenLock({ when: { field: 'customer', operator: 'eq', value: '$currentUser.id' } }),
        /rule "invoice-frozen-once-validated" names \$currentUser/
      )
    }
  )

  test(
    'APP-TABLES-RULES-052: a lock whose condition names $currentUser in a list entry or in a spelling the engine does not resolve is refused as one naming a known reference is, by sovrium validate and when the server starts',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN (control): the invoicing app as declared validates
      await expectValidateAccepts(withFrozenLock({}))

      // WHEN/THEN: a lock whose list names the caller in one entry is refused
      await expectValidateRefusal(
        withFrozenLock({
          when: { field: 'customer', operator: 'in', value: ['$currentUser.id', 'ACME-SARL'] },
        }),
        /rule "invoice-frozen-once-validated" names \$currentUser/
      )

      // WHEN/THEN: a lock naming an unknown property of the caller is refused
      await expectValidateRefusal(
        withFrozenLock({
          when: { field: 'customer', operator: 'neq', value: '$currentUser.name' },
        }),
        /rule "invoice-frozen-once-validated" names \$currentUser/
      )

      // WHEN/THEN: a lock naming the caller in another letter case is refused
      const otherCase = withFrozenLock({
        when: { field: 'customer', operator: 'eq', value: '$CurrentUser.id' },
      })
      await expectValidateRefusal(
        otherCase,
        /rule "invoice-frozen-once-validated" names \$currentUser/
      )

      // WHEN: the server is started with that lock
      // THEN: it does not start, with the same reason: a business rule is
      // judged when the config loads, as a lock naming a known reference is
      await expect(startServerWithSchema(otherCase as never)).rejects.toThrow(
        /rule "invoice-frozen-once-validated" names \$currentUser/
      )
    }
  )

  test(
    'APP-TABLES-RULES-037: a lock without a message is refused, and read in _locks, with the default copy naming the field by its label, or the whole record when the lock names no field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a validated invoice whose due and payment dates a lock without
      // a message fixes, a paid invoice a lock without a message closes for
      // good, and a member
      await startServerWithSchema(lockedBilling)
      await executeQuery(SEED_BILLING)
      await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })

      // AND (control): a lock with a message of the author's still reads that message
      await expectRuleRefusal(
        await request.patch('/api/tables/invoices/records/102', {
          data: { fields: { number: 'F-2026-0999' } },
        }),
        { rule: 'invoice-frozen-once-validated', field: 'number', message: FROZEN_MESSAGE }
      )

      // WHEN: she sets the validated invoice's due date, a field with no label
      const dueDate = await request.patch('/api/tables/invoices/records/102', {
        data: { fields: { due_date: '2026-11-30' } },
      })

      // THEN: the refusal names the field by its column name made readable
      await expectRuleRefusal(dueDate, {
        rule: 'invoice-dates-fixed-once-validated',
        field: 'due_date',
        message: DUE_DATE_DEFAULT,
      })

      // WHEN: she sets its payment date, a field labelled "Payment date"
      const paidAt = await request.patch('/api/tables/invoices/records/102', {
        data: { fields: { paid_at: '2026-10-30' } },
      })

      // THEN: the refusal names the field by its label
      await expectRuleRefusal(paidAt, {
        rule: 'invoice-dates-fixed-once-validated',
        field: 'paid_at',
        message: PAYMENT_DATE_DEFAULT,
      })

      // WHEN: she corrects the customer of the paid invoice, which a lock
      // naming no field closes as a whole
      const closed = await request.patch('/api/tables/invoices/records/103', {
        data: { fields: { customer: 'Boulangerie Petit & Fils' } },
      })

      // THEN: the refusal speaks of the record, naming no field
      await expectRuleRefusal(closed, { rule: 'invoice-closed-once-paid', message: RECORD_DEFAULT })

      // AND: the reads carry the same copy as the reasons of their locks
      const validated = await request.get('/api/tables/invoices/records/102')
      expect(validated.status(), await validated.text()).toBe(200)
      expect((await validated.json())._locks?.reasons).toEqual({
        number: FROZEN_MESSAGE,
        amount: FROZEN_MESSAGE,
        due_date: DUE_DATE_DEFAULT,
        paid_at: PAYMENT_DATE_DEFAULT,
      })
      const paid = await request.get('/api/tables/invoices/records/103')
      expect(paid.status(), await paid.text()).toBe(200)
      expect((await paid.json())._locks).toMatchObject({
        fields: '*',
        reasons: { '*': RECORD_DEFAULT },
      })

      // AND: nothing changed
      expect(await storedInvoice(executeQuery, 103)).toMatchObject({
        customer: 'Boulangerie Petit',
        paid_at: '2026-10-02',
      })
    }
  )

  // Concurrent writes (040): judged against the record as it is written, on both engines.
  eachDialect('APP-TABLES-RULES-040', (dialect) => {
    test(
      'APP-TABLES-RULES-040: of two writes reaching the same record at once, the second is judged on the record the first left, so a lock cannot be slipped past by racing it',
      { tag: ['@spec', '@domain:tables'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
        // GIVEN: the locked invoicing app, six drafts two colleagues are about
        // to validate, six validated invoices about to be paid, and a member
        await startServerWithSchema(lockedBilling, { databaseEngine: dialect })
        await executeQuery(RACED_BILLING)
        await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })

        // WHEN: for each draft, two validations under different numbers are
        // sent at once; for each validated invoice, its payment and its
        // deletion are sent at once — every request in flight together
        const validations = RACED_DRAFTS.map((id) =>
          Promise.all([
            request.patch(`/api/tables/invoices/records/${id}`, {
              data: { fields: { status: 'validated', number: `F-2026-${id}-A` } },
            }),
            request.patch(`/api/tables/invoices/records/${id}`, {
              data: { fields: { status: 'validated', number: `F-2026-${id}-B` } },
            }),
          ])
        )
        const settlements = RACED_VALIDATED.map((id) =>
          Promise.all([
            request.patch(`/api/tables/invoices/records/${id}`, {
              data: { fields: { status: 'paid' } },
            }),
            request.delete(`/api/tables/invoices/records/${id}`),
          ])
        )
        const [validated, settled] = await Promise.all([
          Promise.all(validations),
          Promise.all(settlements),
        ])

        // THEN: of each pair of validations exactly one is saved; the other,
        // judged on the validated invoice, is refused — by the lock (400) or as
        // a write on a record that changed meanwhile (409) — and the stored
        // number is the winner's
        for (const [index, id] of RACED_DRAFTS.entries()) {
          const [first, second] = validated[index]!
          const statuses = [first.status(), second.status()]
          expect(
            statuses.filter((status) => status === 200),
            `invoice ${id}: ${statuses}`
          ).toHaveLength(1)
          const loser = first.status() === 200 ? second : first
          await expectRacedRefusal(loser, {
            rule: 'invoice-frozen-once-validated',
            message: FROZEN_MESSAGE,
          })
          const winner = first.status() === 200 ? 'A' : 'B'
          expect(await storedInvoice(executeQuery, id)).toMatchObject({
            status: 'validated',
            number: `F-2026-${id}-${winner}`,
          })
        }

        // AND: of each payment and deletion exactly one happens: a paid
        // invoice is never deleted, and a deleted one is never paid
        for (const [index, id] of RACED_VALIDATED.entries()) {
          const [payment, deletion] = settled[index]!
          const statuses = [payment.status(), deletion.status()]
          expect(
            statuses.filter((status) => status < 300),
            `invoice ${id}: ${statuses}`
          ).toHaveLength(1)
          const read = await request.get(`/api/tables/invoices/records/${id}`)
          if (payment.status() === 200) {
            await expectRacedRefusal(deletion, {
              rule: 'invoice-kept-once-paid',
              message: KEPT_MESSAGE,
            })
            expect(read.status(), await read.text()).toBe(200)
            expect((await read.json()).fields.status).toBe('paid')
          } else {
            expect([404, 409], `invoice ${id}: payment ${payment.status()}`).toContain(
              payment.status()
            )
            expect(read.status(), await read.text()).toBe(404)
          }
        }
      }
    )
  })

  // Concurrent upserts (042): an upsert's updates judged like any update, on both engines.
  eachDialect('APP-TABLES-RULES-042', (dialect) => {
    test(
      'APP-TABLES-RULES-042: of two upserts matching the same record at once, the second is judged on the record the first left, and a refused upsert writes none of its rows',
      { tag: ['@spec', '@domain:tables'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
        // GIVEN: the locked invoicing app, six drafts two colleagues are about
        // to validate from their accounting exports, and a member
        await startServerWithSchema(lockedBilling, { databaseEngine: dialect })
        await executeQuery(UPSERTED_BILLING)
        await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })

        // WHEN: for each draft, two upserts matched on the invoice number are
        // sent at once — each validates the draft at its own amount, and
        // creates a credit note beside it — every request in flight together
        const upsert = (id: number, side: 'A' | 'B', amount: number) =>
          request.post('/api/tables/invoices/records/upsert', {
            data: {
              records: [
                { fields: { number: `F-2026-${id}`, status: 'validated', amount } },
                {
                  fields: {
                    number: `AV-2026-${id}-${side}`,
                    customer: 'Studio Marchand',
                    status: 'draft',
                  },
                },
              ],
              matchFields: ['number'],
            },
          })
        const pairs = await Promise.all(
          UPSERTED_DRAFTS.map((id) => Promise.all([upsert(id, 'A', 700), upsert(id, 'B', 800)]))
        )

        // THEN: of each pair exactly one is saved; the other, judged on the
        // validated invoice, is refused — by the lock (400, naming its first
        // row) or as a write on a record that changed meanwhile (409)
        for (const [index, id] of UPSERTED_DRAFTS.entries()) {
          const [first, second] = pairs[index]!
          const statuses = [first.status(), second.status()]
          expect(
            statuses.filter((status) => status === 200),
            `invoice ${id}: ${statuses}`
          ).toHaveLength(1)
          const winner = first.status() === 200 ? 'A' : 'B'
          await expectRacedUpsertRefusal(winner === 'A' ? second : first, {
            rule: 'invoice-frozen-once-validated',
            message: FROZEN_MESSAGE,
            recordId: String(id),
          })

          // AND: the invoice holds the winner's amount
          const stored = await storedInvoice(executeQuery, id)
          expect({ status: stored.status, amount: Number(stored.amount) }).toEqual({
            status: 'validated',
            amount: winner === 'A' ? 700 : 800,
          })

          // AND: only the winner's credit note exists — the refused upsert
          // wrote none of its rows, the new one included
          expect(
            await invoiceNumbers(executeQuery, [`AV-2026-${id}-A`, `AV-2026-${id}-B`])
          ).toEqual([`AV-2026-${id}-${winner}`])
        }
      }
    )
  })

  test(
    'APP-TABLES-RULES-044: a lock that refuses deleting a record refuses restoring it from the trash while the record matches, one record or many, and a record it does not match is restored',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the locked invoicing app; a paid invoice and a draft that went
      // to the trash before the studio declared its locks; and a member
      await startServerWithSchema(lockedBilling)
      await executeQuery([
        ...SEED_BILLING,
        `INSERT INTO invoices (id, number, amount, customer, status) VALUES
          (104, 'F-2026-0104', 210.00, 'Café Lumière', 'draft')`,
        'UPDATE invoices SET deleted_at = CURRENT_TIMESTAMP WHERE id IN (103, 104)',
      ])
      await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })

      // AND (control): a line of the draft invoice, deleted, is restored
      const deleted = await request.delete('/api/tables/invoice_lines/records/201')
      expect(deleted.ok(), await deleted.text()).toBe(true)
      const restoredLine = await request.post('/api/tables/invoice_lines/records/201/restore', {})
      expect(restoredLine.status(), await restoredLine.text()).toBe(200)

      // WHEN: she deletes the line again, validates the invoice, and restores the line
      const deletedAgain = await request.delete('/api/tables/invoice_lines/records/201')
      expect(deletedAgain.ok(), await deletedAgain.text()).toBe(true)
      const validated = await request.patch('/api/tables/invoices/records/101', {
        data: { fields: { status: 'validated' } },
      })
      expect(validated.status(), await validated.text()).toBe(200)
      const lineRestore = await request.post('/api/tables/invoice_lines/records/201/restore', {})

      // THEN: the lock of the validated invoice's lines refuses the restore, as it would the delete
      await expectRuleRefusal(lineRestore, {
        rule: 'lines-frozen-with-invoice',
        message: LINES_MESSAGE,
      })
      expect(await inTrash(executeQuery, 'invoice_lines', 201)).toBe(true)

      // WHEN: she restores the paid invoice
      const paidRestore = await request.post('/api/tables/invoices/records/103/restore', {})

      // THEN: the lock keeping a paid invoice refuses it, and the invoice stays in the trash
      await expectRuleRefusal(paidRestore, {
        rule: 'invoice-kept-once-paid',
        message: KEPT_MESSAGE,
      })
      expect(await inTrash(executeQuery, 'invoices', 103)).toBe(true)

      // WHEN: she restores the draft and the paid invoice together
      const batch = await request.post('/api/tables/invoices/records/batch/restore', {
        data: { ids: [104, 103] },
      })

      // THEN: the whole restore is refused, naming the paid invoice at its
      // position, and neither invoice leaves the trash
      expect(batch.status(), await batch.text()).toBe(400)
      const body = await batch.json()
      expect(body.code).toBe('VALIDATION_ERROR')
      expect(body.message).toBe(KEPT_MESSAGE)
      expect(body.errors).toEqual([
        expect.objectContaining({
          index: 1,
          recordId: '103',
          rule: 'invoice-kept-once-paid',
          message: KEPT_MESSAGE,
        }),
      ])
      expect(await inTrash(executeQuery, 'invoices', 104)).toBe(true)
      expect(await inTrash(executeQuery, 'invoices', 103)).toBe(true)

      // AND: the draft alone, which no lock holds, is restored
      const draft = await request.post('/api/tables/invoices/records/batch/restore', {
        data: { ids: [104] },
      })
      expect(draft.status(), await draft.text()).toBe(200)
      expect(await inTrash(executeQuery, 'invoices', 104)).toBe(false)
    }
  )

  test(
    'APP-TABLES-RULES-046: a lock that refuses deleting a record refuses deleting it for good from the trash while it matches, permanently or by purge, and a trashed record it does not match is deleted for good',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the locked invoicing app; a paid invoice and a draft, neither
      // with a line, that went to the trash before the studio declared its
      // locks; and the studio's admin, the only role that deletes for good
      await startServerWithSchema(lockedBilling)
      await executeQuery([...SEED_BILLING, ...TRASHED_UNLINED_INVOICES])
      await createAuthenticatedAdmin({ email: 'claire.fontaine@example.com' })

      // WHEN: she deletes the trashed paid invoice for good
      const permanent = await request.delete('/api/tables/invoices/records/105?permanent=true')

      // THEN: the lock keeping a paid invoice refuses it, as it refuses the
      // delete and the restore, and the invoice stays in the trash
      await expectRuleRefusal(permanent, {
        rule: 'invoice-kept-once-paid',
        message: KEPT_MESSAGE,
      })
      expect(await inTrash(executeQuery, 'invoices', 105)).toBe(true)

      // WHEN: she purges it instead
      const purged = await request.delete('/api/tables/invoices/records/105?purge=true')

      // THEN: the purge is refused alike, and the invoice stays in the trash
      await expectRuleRefusal(purged, {
        rule: 'invoice-kept-once-paid',
        message: KEPT_MESSAGE,
      })
      expect(await inTrash(executeQuery, 'invoices', 105)).toBe(true)

      // AND (control): the trashed draft, which no lock holds, is deleted for good
      const draft = await request.delete('/api/tables/invoices/records/104?permanent=true')
      expect(draft.status(), await draft.text()).toBe(200)
      expect((await executeQuery('SELECT id FROM invoices WHERE id = 104')).rows).toEqual([])
    }
  )

  test(
    'APP-TABLES-RULES-047: a batch deleting records for good refuses, whole, a trashed record a lock keeps from deletion, and deletes a trashed record it does not match',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the locked invoicing app, the trashed draft and paid invoice, and the admin
      await startServerWithSchema(lockedBilling)
      await executeQuery([...SEED_BILLING, ...TRASHED_UNLINED_INVOICES])
      await createAuthenticatedAdmin({ email: 'claire.fontaine@example.com' })

      // WHEN: she deletes the draft and the paid invoice for good in one batch
      const batch = await request.post('/api/tables/invoices/records/batch/delete', {
        data: { ids: [104, 105], permanent: true },
      })

      // THEN: the whole batch is refused, naming the paid invoice at its
      // position, and both invoices stay in the trash
      expect(batch.status(), await batch.text()).toBe(400)
      const body = await batch.json()
      expect(body.code).toBe('VALIDATION_ERROR')
      expect(body.message).toBe(KEPT_MESSAGE)
      expect(body.errors).toEqual([
        expect.objectContaining({
          index: 1,
          recordId: '105',
          rule: 'invoice-kept-once-paid',
          message: KEPT_MESSAGE,
        }),
      ])
      expect(await inTrash(executeQuery, 'invoices', 104)).toBe(true)
      expect(await inTrash(executeQuery, 'invoices', 105)).toBe(true)

      // AND (control): the draft alone is deleted for good by the same batch route
      const draft = await request.post('/api/tables/invoices/records/batch/delete', {
        data: { ids: [104], permanent: true },
      })
      expect(draft.status(), await draft.text()).toBe(200)
      expect((await executeQuery('SELECT id FROM invoices WHERE id = 104')).rows).toEqual([])
      expect(await inTrash(executeQuery, 'invoices', 105)).toBe(true)
    }
  )

  test(
    'APP-TABLES-RULES-048: an upsert whose later row changes a record an earlier row of the same upsert matched or created is judged on the record those rows leave, and a refused upsert writes none of its rows',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the locked invoicing app, its draft invoice, and a member
      await startServerWithSchema(lockedBilling)
      await executeQuery(SEED_BILLING)
      await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })
      const upsert = (records: readonly Record<string, unknown>[]) =>
        request.post('/api/tables/invoices/records/upsert', {
          data: { records: records.map((fields) => ({ fields })), matchFields: ['number'] },
        })

      // WHEN: one upsert, matched on the number, validates the draft in its
      // first row and changes its amount in its second
      const sameDraft = await upsert([
        { number: 'F-2026-0101', status: 'validated' },
        { number: 'F-2026-0101', amount: 520 },
      ])

      // THEN: the second row is judged on the validated invoice the first
      // leaves, and refused by the frozen lock, naming it at its position
      expect(sameDraft.status(), await sameDraft.text()).toBe(400)
      const body = await sameDraft.json()
      expect(body.code).toBe('VALIDATION_ERROR')
      expect(body.message).toBe(FROZEN_MESSAGE)
      expect(body.errors).toEqual([
        expect.objectContaining({
          index: 1,
          recordId: '101',
          rule: 'invoice-frozen-once-validated',
          message: FROZEN_MESSAGE,
        }),
      ])

      // AND: neither row was written — the draft is still a draft at its amount
      expect(await storedInvoice(executeQuery, 101)).toMatchObject({
        status: 'draft',
        amount: expect.stringMatching(/^480(\.0+)?$/),
      })

      // WHEN: another upsert creates a validated invoice in its first row and
      // changes that new invoice's amount in its second
      const created = await upsert([
        { number: 'F-2026-0110', customer: 'Galerie Moreau', amount: 900, status: 'validated' },
        { number: 'F-2026-0110', amount: 950 },
      ])

      // THEN: the second row is judged on the validated invoice the first
      // creates, and refused by the frozen lock
      expect(created.status(), await created.text()).toBe(400)
      const createdBody = await created.json()
      expect(createdBody.code).toBe('VALIDATION_ERROR')
      expect(createdBody.errors).toEqual([
        expect.objectContaining({
          index: 1,
          rule: 'invoice-frozen-once-validated',
          message: FROZEN_MESSAGE,
        }),
      ])

      // AND: the new invoice was not created
      expect(await invoiceNumbers(executeQuery, ['F-2026-0110'])).toEqual([])

      // AND (control): rows of one upsert touching the locked fields before
      // the record is validated are saved
      const ordered = await upsert([
        { number: 'F-2026-0101', amount: 520 },
        { number: 'F-2026-0101', status: 'validated' },
      ])
      expect(ordered.status(), await ordered.text()).toBe(200)
      expect(await storedInvoice(executeQuery, 101)).toMatchObject({
        status: 'validated',
        amount: expect.stringMatching(/^520(\.0+)?$/),
      })
    }
  )

  // One regression on both engines.
  eachDialect('APP-TABLES-RULES-LOCK-REGRESSION', (dialect) => {
    test(
      'APP-TABLES-RULES-LOCK-REGRESSION: a studio locks its validated invoices, their lines and its paid invoices',
      { tag: ['@regression', '@domain:tables'] },
      async ({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedUser,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        signIn,
        signOut,
      }) => {
        test.setTimeout(180_000)

        // Boot 1: the locked invoicing app serves 001, 002, 004–008, 037, 040, 042, 044, 046–048
        await startServerWithSchema(lockedBilling, { databaseEngine: dialect })
        await executeQuery(SEED_BILLING)
        await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })

        await test.step('APP-TABLES-RULES-001: a changed locked field is refused with the rule and its message', async () => {
          const response = await request.patch('/api/tables/invoices/records/102', {
            data: { fields: { number: 'F-2026-0999' } },
          })
          await expectRuleRefusal(response, {
            rule: 'invoice-frozen-once-validated',
            field: 'number',
            message: FROZEN_MESSAGE,
          })
          expect((await storedInvoice(executeQuery, 102)).number).toBe('F-2026-0102')
        })

        await test.step('APP-TABLES-RULES-002: a locked field re-sent unchanged beside a free change is saved', async () => {
          const response = await request.patch('/api/tables/invoices/records/102', {
            data: {
              fields: { number: 'F-2026-0102', amount: 1250, customer: 'Atelier Durand & Fils' },
            },
          })
          expect(response.status(), await response.text()).toBe(200)
          expect((await storedInvoice(executeQuery, 102)).customer).toBe('Atelier Durand & Fils')
        })

        await test.step('APP-TABLES-RULES-004: a lock blocking delete keeps the paid invoice', async () => {
          const response = await request.delete('/api/tables/invoices/records/103')
          await expectRuleRefusal(response, {
            rule: 'invoice-kept-once-paid',
            message: KEPT_MESSAGE,
          })
          expect((await request.get('/api/tables/invoices/records/103')).status()).toBe(200)
        })

        await test.step('APP-TABLES-RULES-005: an unlocked draft changes freely and a validated create is accepted', async () => {
          const draft = await request.patch('/api/tables/invoices/records/101', {
            data: { fields: { number: 'F-2026-0110' } },
          })
          expect(draft.status(), await draft.text()).toBe(200)
          const created = await request.post('/api/tables/invoices/records', {
            data: {
              fields: { number: 'F-2026-0104', customer: 'Café Lumière', status: 'validated' },
            },
          })
          expect(created.status(), await created.text()).toBe(201)
        })

        await test.step('APP-TABLES-RULES-008: the lines of a validated invoice are locked through the relationship', async () => {
          const relabel = await request.patch('/api/tables/invoice_lines/records/202', {
            data: { fields: { label: 'Brand audit and naming' } },
          })
          await expectRuleRefusal(relabel, {
            rule: 'lines-frozen-with-invoice',
            field: 'label',
            message: LINES_MESSAGE,
          })
          const free = await request.patch('/api/tables/invoice_lines/records/201', {
            data: { fields: { label: 'Design workshop (two days)' } },
          })
          expect(free.status(), await free.text()).toBe(200)
        })

        await test.step('APP-TABLES-RULES-037: a lock without a message reads the default copy, by label, readable name or record', async () => {
          await expectRuleRefusal(
            await request.patch('/api/tables/invoices/records/102', {
              data: { fields: { due_date: '2026-11-30' } },
            }),
            {
              rule: 'invoice-dates-fixed-once-validated',
              field: 'due_date',
              message: DUE_DATE_DEFAULT,
            }
          )
          await expectRuleRefusal(
            await request.patch('/api/tables/invoices/records/102', {
              data: { fields: { paid_at: '2026-10-30' } },
            }),
            {
              rule: 'invoice-dates-fixed-once-validated',
              field: 'paid_at',
              message: PAYMENT_DATE_DEFAULT,
            }
          )
          await expectRuleRefusal(
            await request.patch('/api/tables/invoices/records/103', {
              data: { fields: { customer: 'Boulangerie Petit & Fils' } },
            }),
            { rule: 'invoice-closed-once-paid', message: RECORD_DEFAULT }
          )
          const validated = await request.get('/api/tables/invoices/records/102')
          expect(validated.status(), await validated.text()).toBe(200)
          expect((await validated.json())._locks?.reasons).toEqual({
            number: FROZEN_MESSAGE,
            amount: FROZEN_MESSAGE,
            due_date: DUE_DATE_DEFAULT,
            paid_at: PAYMENT_DATE_DEFAULT,
          })
          const paid = await request.get('/api/tables/invoices/records/103')
          expect((await paid.json())._locks).toMatchObject({
            fields: '*',
            reasons: { '*': RECORD_DEFAULT },
          })
          expect((await storedInvoice(executeQuery, 103)).customer).toBe('Boulangerie Petit')
        })

        await test.step('APP-TABLES-RULES-040: two writes racing on one record: the second is judged on what the first left', async () => {
          await executeQuery(RACED_BILLING)

          // WHEN: for each draft, two validations under different numbers are
          // sent at once; for each validated invoice, its payment and its
          // deletion are sent at once — every request in flight together
          const validations = RACED_DRAFTS.map((id) =>
            Promise.all([
              request.patch(`/api/tables/invoices/records/${id}`, {
                data: { fields: { status: 'validated', number: `F-2026-${id}-A` } },
              }),
              request.patch(`/api/tables/invoices/records/${id}`, {
                data: { fields: { status: 'validated', number: `F-2026-${id}-B` } },
              }),
            ])
          )
          const settlements = RACED_VALIDATED.map((id) =>
            Promise.all([
              request.patch(`/api/tables/invoices/records/${id}`, {
                data: { fields: { status: 'paid' } },
              }),
              request.delete(`/api/tables/invoices/records/${id}`),
            ])
          )
          const [validated, settled] = await Promise.all([
            Promise.all(validations),
            Promise.all(settlements),
          ])

          // THEN: of each pair of validations exactly one is saved; the other,
          // judged on the validated invoice, is refused — by the lock (400) or as
          // a write on a record that changed meanwhile (409) — and the stored
          // number is the winner's
          for (const [index, id] of RACED_DRAFTS.entries()) {
            const [first, second] = validated[index]!
            const statuses = [first.status(), second.status()]
            expect(
              statuses.filter((status) => status === 200),
              `invoice ${id}: ${statuses}`
            ).toHaveLength(1)
            const loser = first.status() === 200 ? second : first
            await expectRacedRefusal(loser, {
              rule: 'invoice-frozen-once-validated',
              message: FROZEN_MESSAGE,
            })
            const winner = first.status() === 200 ? 'A' : 'B'
            expect(await storedInvoice(executeQuery, id)).toMatchObject({
              status: 'validated',
              number: `F-2026-${id}-${winner}`,
            })
          }

          // AND: of each payment and deletion exactly one happens: a paid
          // invoice is never deleted, and a deleted one is never paid
          for (const [index, id] of RACED_VALIDATED.entries()) {
            const [payment, deletion] = settled[index]!
            const statuses = [payment.status(), deletion.status()]
            expect(
              statuses.filter((status) => status < 300),
              `invoice ${id}: ${statuses}`
            ).toHaveLength(1)
            const read = await request.get(`/api/tables/invoices/records/${id}`)
            if (payment.status() === 200) {
              await expectRacedRefusal(deletion, {
                rule: 'invoice-kept-once-paid',
                message: KEPT_MESSAGE,
              })
              expect(read.status(), await read.text()).toBe(200)
              expect((await read.json()).fields.status).toBe('paid')
            } else {
              expect([404, 409], `invoice ${id}: payment ${payment.status()}`).toContain(
                payment.status()
              )
              expect(read.status(), await read.text()).toBe(404)
            }
          }
        })

        // The raced upserts: each matches a draft by its number and creates a credit note beside it
        const upsert = (id: number, side: 'A' | 'B', amount: number) =>
          request.post('/api/tables/invoices/records/upsert', {
            data: {
              records: [
                { fields: { number: `F-2026-${id}`, status: 'validated', amount } },
                {
                  fields: {
                    number: `AV-2026-${id}-${side}`,
                    customer: 'Studio Marchand',
                    status: 'draft',
                  },
                },
              ],
              matchFields: ['number'],
            },
          })

        await test.step('APP-TABLES-RULES-042: two upserts racing on one record: the second is judged on what the first left', async () => {
          await executeQuery(UPSERTED_BILLING)
          const pairs = await Promise.all(
            UPSERTED_DRAFTS.map((id) => Promise.all([upsert(id, 'A', 700), upsert(id, 'B', 800)]))
          )
          for (const [index, id] of UPSERTED_DRAFTS.entries()) {
            const [first, second] = pairs[index]!
            const statuses = [first.status(), second.status()]
            expect(
              statuses.filter((status) => status === 200),
              `invoice ${id}: ${statuses}`
            ).toHaveLength(1)
            const winner = first.status() === 200 ? 'A' : 'B'
            await expectRacedUpsertRefusal(winner === 'A' ? second : first, {
              rule: 'invoice-frozen-once-validated',
              message: FROZEN_MESSAGE,
              recordId: String(id),
            })
            const stored = await storedInvoice(executeQuery, id)
            expect({ status: stored.status, amount: Number(stored.amount) }).toEqual({
              status: 'validated',
              amount: winner === 'A' ? 700 : 800,
            })
            expect(
              await invoiceNumbers(executeQuery, [`AV-2026-${id}-A`, `AV-2026-${id}-B`])
            ).toEqual([`AV-2026-${id}-${winner}`])
          }
        })

        await test.step('APP-TABLES-RULES-044: a lock blocking delete refuses a restore while the record matches, one or many', async () => {
          await executeQuery([
            `INSERT INTO invoices (id, number, amount, customer, status) VALUES
              (901, 'F-2026-0901', 210.00, 'Café Lumière', 'draft')`,
            'UPDATE invoices SET deleted_at = CURRENT_TIMESTAMP WHERE id IN (103, 901)',
          ])
          const deleted = await request.delete('/api/tables/invoice_lines/records/201')
          expect(deleted.ok(), await deleted.text()).toBe(true)
          const restoredLine = await request.post(
            '/api/tables/invoice_lines/records/201/restore',
            {}
          )
          expect(restoredLine.status(), await restoredLine.text()).toBe(200)
          const deletedAgain = await request.delete('/api/tables/invoice_lines/records/201')
          expect(deletedAgain.ok(), await deletedAgain.text()).toBe(true)
          const validated = await request.patch('/api/tables/invoices/records/101', {
            data: { fields: { status: 'validated' } },
          })
          expect(validated.status(), await validated.text()).toBe(200)
          await expectRuleRefusal(
            await request.post('/api/tables/invoice_lines/records/201/restore', {}),
            { rule: 'lines-frozen-with-invoice', message: LINES_MESSAGE }
          )
          expect(await inTrash(executeQuery, 'invoice_lines', 201)).toBe(true)
          await expectRuleRefusal(
            await request.post('/api/tables/invoices/records/103/restore', {}),
            { rule: 'invoice-kept-once-paid', message: KEPT_MESSAGE }
          )
          const batch = await request.post('/api/tables/invoices/records/batch/restore', {
            data: { ids: [901, 103] },
          })
          expect(batch.status(), await batch.text()).toBe(400)
          expect((await batch.json()).errors).toEqual([
            expect.objectContaining({
              index: 1,
              recordId: '103',
              rule: 'invoice-kept-once-paid',
              message: KEPT_MESSAGE,
            }),
          ])
          expect(await inTrash(executeQuery, 'invoices', 901)).toBe(true)
          expect(await inTrash(executeQuery, 'invoices', 103)).toBe(true)
          const draft = await request.post('/api/tables/invoices/records/batch/restore', {
            data: { ids: [901] },
          })
          expect(draft.status(), await draft.text()).toBe(200)
          expect(await inTrash(executeQuery, 'invoices', 901)).toBe(false)
        })

        const upsertRows = (records: readonly Record<string, unknown>[]) =>
          request.post('/api/tables/invoices/records/upsert', {
            data: { records: records.map((fields) => ({ fields })), matchFields: ['number'] },
          })

        await test.step('APP-TABLES-RULES-048: an upsert row is judged on what the rows before it left', async () => {
          await executeQuery(
            `INSERT INTO invoices (id, number, amount, customer, status) VALUES
              (9111, 'F-2026-0911', 480.00, 'Maison Vidal', 'draft')`
          )
          const sameDraft = await upsertRows([
            { number: 'F-2026-0911', status: 'validated' },
            { number: 'F-2026-0911', amount: 520 },
          ])
          expect(sameDraft.status(), await sameDraft.text()).toBe(400)
          expect((await sameDraft.json()).errors).toEqual([
            expect.objectContaining({
              index: 1,
              recordId: '9111',
              rule: 'invoice-frozen-once-validated',
              message: FROZEN_MESSAGE,
            }),
          ])
          expect(await storedInvoice(executeQuery, 9111)).toMatchObject({
            status: 'draft',
            amount: expect.stringMatching(/^480(\.0+)?$/),
          })
          const created = await upsertRows([
            { number: 'F-2026-0912', customer: 'Galerie Moreau', amount: 900, status: 'validated' },
            { number: 'F-2026-0912', amount: 950 },
          ])
          expect(created.status(), await created.text()).toBe(400)
          expect(await invoiceNumbers(executeQuery, ['F-2026-0912'])).toEqual([])
          const ordered = await upsertRows([
            { number: 'F-2026-0911', amount: 520 },
            { number: 'F-2026-0911', status: 'validated' },
          ])
          expect(ordered.status(), await ordered.text()).toBe(200)
        })

        await test.step('APP-TABLES-RULES-006: an admin is refused like a member', async () => {
          await signOut()
          await createAuthenticatedAdmin({ email: 'claire.fontaine@example.com' })
          const response = await request.patch('/api/tables/invoices/records/102', {
            data: { fields: { amount: 999 } },
          })
          await expectRuleRefusal(response, {
            rule: 'invoice-frozen-once-validated',
            field: 'amount',
            message: FROZEN_MESSAGE,
          })
        })

        await test.step('APP-TABLES-RULES-046: a lock blocking delete keeps a trashed record from a delete for good', async () => {
          await executeQuery([
            `INSERT INTO invoices (id, number, amount, customer, status, paid_at) VALUES
              (9104, 'F-2026-9104', 210.00, 'Café Lumière', 'draft', NULL),
              (9105, 'F-2026-9105', 640.00, 'Fromagerie Roux', 'paid', '2026-09-18')`,
            'UPDATE invoices SET deleted_at = CURRENT_TIMESTAMP WHERE id IN (9104, 9105)',
          ])
          for (const mode of ['permanent', 'purge']) {
            await expectRuleRefusal(
              await request.delete(`/api/tables/invoices/records/9105?${mode}=true`),
              { rule: 'invoice-kept-once-paid', message: KEPT_MESSAGE }
            )
            expect(await inTrash(executeQuery, 'invoices', 9105)).toBe(true)
          }
        })

        await test.step('APP-TABLES-RULES-047: a batch delete for good is refused whole over a locked trashed record', async () => {
          const batch = await request.post('/api/tables/invoices/records/batch/delete', {
            data: { ids: [9104, 9105], permanent: true },
          })
          expect(batch.status(), await batch.text()).toBe(400)
          expect((await batch.json()).errors).toEqual([
            expect.objectContaining({
              index: 1,
              recordId: '9105',
              rule: 'invoice-kept-once-paid',
              message: KEPT_MESSAGE,
            }),
          ])
          expect(await inTrash(executeQuery, 'invoices', 9104)).toBe(true)
          const draft = await request.post('/api/tables/invoices/records/batch/delete', {
            data: { ids: [9104], permanent: true },
          })
          expect(draft.status(), await draft.text()).toBe(200)
          expect((await executeQuery('SELECT id FROM invoices WHERE id = 9104')).rows).toEqual([])
          expect(await inTrash(executeQuery, 'invoices', 9105)).toBe(true)
        })

        await test.step('APP-TABLES-RULES-007: an exempt accountant corrects the locked number', async () => {
          await signOut()
          const { user } = await createAuthenticatedUser({
            email: 'julien.morel@example.com',
            password: 'Ledger2026!',
          })
          await assignRole(executeQuery, dialect, user.id, 'accountant')
          await signIn({ email: 'julien.morel@example.com', password: 'Ledger2026!' })
          const response = await request.patch('/api/tables/invoices/records/102', {
            data: { fields: { number: 'F-2026-0102-A' } },
          })
          expect(response.status(), await response.text()).toBe(200)
        })

        // Boot 2: the `except` lock is another rule set on a fresh database
        await test.step('APP-TABLES-RULES-003: fields leaves the others free; except locks all but those', async () => {
          await startServerWithSchema(billingApp([sealedOnceValidated], []), {
            freshDatabase: true,
            databaseEngine: dialect,
          })
          await executeQuery(SEED_BILLING)
          await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })
          const sealed = await request.patch('/api/tables/invoices/records/102', {
            data: { fields: { customer: 'Atelier Durand SARL' } },
          })
          await expectRuleRefusal(sealed, {
            rule: 'invoice-sealed-once-validated',
            field: 'customer',
            message: SEALED_MESSAGE,
          })
          const payment = await request.patch('/api/tables/invoices/records/102', {
            data: { fields: { status: 'paid', paid_at: '2026-10-27' } },
          })
          expect(payment.status(), await payment.text()).toBe(200)
        })

        await test.step('APP-TABLES-RULES-009: sovrium validate refuses an unknown, a computed, a doubly-scoped and a caller-naming lock', async () => {
          await expectValidateRefusal(
            withFrozenLock({ fields: ['discount'] }),
            /"discount" is not a field of this table/
          )
          await expectValidateRefusal(
            withFrozenLock({ fields: ['sequence'] }),
            /"sequence" is an? autonumber field, computed rather than written/
          )
          await expectValidateRefusal(
            withFrozenLock({ except: ['status'] }),
            /declares both fields and except/
          )
          await expectValidateRefusal(
            withFrozenLock({
              when: { field: 'customer', operator: 'eq', value: '$currentUser.id' },
            }),
            /names \$currentUser/
          )
        })

        await test.step('APP-TABLES-RULES-052: a caller named in a list entry or in an unknown spelling is refused too', async () => {
          await expectValidateRefusal(
            withFrozenLock({
              when: { field: 'customer', operator: 'in', value: ['$currentUser.id', 'ACME-SARL'] },
            }),
            /rule "invoice-frozen-once-validated" names \$currentUser/
          )
          await expectValidateRefusal(
            withFrozenLock({
              when: { field: 'customer', operator: 'eq', value: '$CurrentUser.id' },
            }),
            /rule "invoice-frozen-once-validated" names \$currentUser/
          )
        })
      }
    )
  })
})
