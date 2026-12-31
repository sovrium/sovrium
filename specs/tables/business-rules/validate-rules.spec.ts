/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'
import { holdInsertsOn } from '@/specs/helpers/held-database-writes'
import type { BusinessRule } from '@/domain/models/app/tables'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, APIResponse } from '@playwright/test'

/**
 * E2E Tests for Validate Rules (`tables[].rules[]` with `kind: validate`)
 *
 * Source: docs/user-stories/as-developer/tables/business-rules/validate-rules.md
 * User Story: US-TABLES-BUSINESS-RULES-VALIDATE-RULES
 *
 * A validation states a condition, `require`, the record must meet once the
 * write is applied — the stored row with the change on an update, the new row
 * on a create — narrowed by `if` and by `on`. Other records are read through a
 * `count` field. Every rule is judged, and a write breaking several is refused
 * once with each listed in `errors`. A caller who cannot reach the record is
 * answered `404` before any rule is judged.
 *
 * The file stays on the spawned server: its regression runs on both database
 * engines (`eachDialect`), and an in-process worker binds one engine for life.
 */

const LINES_MESSAGE = 'A validated invoice needs at least one line.'
const EUROS_MESSAGE = 'New invoices are issued in euros.'
const DRAFT_LINES_MESSAGE = 'Lines are added to a draft; this invoice is validated.'
const DISCOUNT_MESSAGE = 'A discount is 0, 5 or 10 percent.'

const validatedNeedsLines = {
  name: 'validated-needs-lines',
  kind: 'validate',
  on: ['update'],
  if: { field: 'status', operator: 'eq', value: 'validated' },
  require: { field: 'line_count', operator: 'neq', value: 0 },
  message: LINES_MESSAGE,
} as const satisfies BusinessRule

const issuedInEuros = {
  name: 'issued-in-euros',
  kind: 'validate',
  on: ['create'],
  require: { field: 'currency', operator: 'eq', value: 'EUR' },
  message: EUROS_MESSAGE,
} as const satisfies BusinessRule

const discountOnTheScale = {
  name: 'discount-on-the-scale',
  kind: 'validate',
  require: { field: 'discount', operator: 'in', value: [0, 5, 10] },
  message: DISCOUNT_MESSAGE,
} as const satisfies BusinessRule

/**
 * A line belongs to a draft (056): judged on the invoice the line hangs under
 * once written, so it refuses a new line and one moved in alike. A lock cannot
 * say it, for a lock never judges a create.
 */
const linesOfADraft = {
  name: 'lines-of-a-draft',
  kind: 'validate',
  require: { field: 'invoice.status', operator: 'eq', value: 'draft' },
  message: DRAFT_LINES_MESSAGE,
} as const satisfies BusinessRule

const everyone = {
  read: 'authenticated',
  create: 'authenticated',
  update: 'authenticated',
  delete: 'authenticated',
} as const

const invoiceFields = [
  { id: 1, name: 'number', type: 'single-line-text', required: true },
  { id: 2, name: 'customer', type: 'single-line-text' },
  { id: 3, name: 'status', type: 'single-select', options: ['draft', 'validated'] },
  {
    id: 4,
    name: 'currency',
    type: 'single-select',
    options: ['EUR', 'CHF', 'GBP'],
    default: 'EUR',
  },
  { id: 5, name: 'discount', type: 'integer', default: 0 },
  {
    id: 6,
    name: 'lines',
    type: 'relationship',
    relatedTable: 'invoice_lines',
    relationType: 'one-to-many',
    foreignKey: 'invoice',
  },
  { id: 7, name: 'line_count', type: 'count', relationshipField: 'lines' },
] as const

const invoiceLinesTable = {
  id: 2,
  name: 'invoice_lines',
  fields: [
    { id: 1, name: 'label', type: 'single-line-text', required: true },
    { id: 2, name: 'amount', type: 'decimal' },
    {
      id: 3,
      name: 'invoice',
      type: 'relationship',
      relatedTable: 'invoices',
      relationType: 'many-to-one',
      displayField: 'number',
    },
  ],
  permissions: everyone,
  rules: [linesOfADraft],
} as const

/** A design studio's invoices and lines, under the three validations and the one of the lines. */
const validatedBilling = {
  name: 'atelier-billing',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'invoices',
      fields: invoiceFields,
      permissions: everyone,
      rules: [validatedNeedsLines, issuedInEuros, discountOnTheScale],
    },
    invoiceLinesTable,
  ],
} as const

/**
 * The same invoices, each member reaching only those she created (021): the
 * row-level rule answers who may reach a record, the validations what it may hold.
 */
const ownedBilling = {
  ...validatedBilling,
  tables: [
    {
      ...validatedBilling.tables[0],
      fields: [...invoiceFields, { id: 8, name: 'created_by', type: 'created-by' }],
      rowLevelPermissions: {
        read: { when: { field: 'created_by', operator: 'eq', value: '$currentUser.id' } },
        write: { when: { field: 'created_by', operator: 'eq', value: '$currentUser.id' } },
      },
    },
    invoiceLinesTable,
  ],
} as const

/**
 * The same invoices, their line count readable by admins only (039): a member
 * still meets the validation that reads it, but the refusal may not name a
 * column she cannot read — as `_locks` never does.
 */
const hiddenCountBilling = {
  ...validatedBilling,
  tables: [
    {
      ...validatedBilling.tables[0],
      permissions: { ...everyone, fields: [{ field: 'line_count', read: ['admin'] }] },
    },
    invoiceLinesTable,
  ],
} as const

/**
 * The same invoices, their line count readable by admins and the accounting
 * group only (050): a refusal names the line count to a member of that group,
 * by one record, by batch or by upsert alike.
 */
const groupCountBilling = {
  ...validatedBilling,
  auth: { ...validatedBilling.auth, groups: [{ name: 'accounting' }] },
  tables: [
    {
      ...validatedBilling.tables[0],
      permissions: {
        ...everyone,
        fields: [{ field: 'line_count', read: ['admin', 'group:accounting'] }],
      },
    },
    invoiceLinesTable,
  ],
} as const

const CAPPED_MESSAGE = 'A validated invoice carries at most a 5 percent discount.'

/** Once validated, an invoice keeps its discount at 5 percent or less (041). */
const cappedOnceValidated = {
  name: 'discount-capped-once-validated',
  kind: 'validate',
  on: ['update'],
  if: { field: 'status', operator: 'eq', value: 'validated' },
  require: { field: 'discount', operator: 'in', value: [0, 5] },
  message: CAPPED_MESSAGE,
} as const satisfies BusinessRule

/**
 * The same invoices under the discount scale and the cap of a validated
 * invoice (041): validating a draft and raising its discount to 10 are each
 * allowed alone, and together they break the cap.
 */
const cappedBilling = {
  ...validatedBilling,
  tables: [
    {
      ...validatedBilling.tables[0],
      rules: [discountOnTheScale, cappedOnceValidated],
    },
    invoiceLinesTable,
  ],
} as const

const LIGHT_MESSAGE = 'A parcel over 20 kilos is collected, never dropped off.'

/**
 * The parcels of a workshop, their size read through a formula of the parcel
 * itself (058): the rule names the size the formula gives, never the weight.
 */
const parcelsApp = {
  name: 'workshop-parcels',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'parcels',
      fields: [
        { id: 1, name: 'number', type: 'single-line-text', required: true },
        { id: 2, name: 'status', type: 'single-select', options: ['packed', 'dropped off'] },
        { id: 3, name: 'weight', type: 'integer', required: true },
        {
          id: 4,
          name: 'size',
          type: 'formula',
          formula: "IF(weight > 20, 'heavy', 'light')",
          resultType: 'single-line-text',
        },
      ],
      rules: [
        {
          name: 'dropped-off-when-light',
          kind: 'validate',
          if: { field: 'status', operator: 'eq', value: 'dropped off' },
          require: { field: 'size', operator: 'eq', value: 'light' },
          message: LIGHT_MESSAGE,
        },
      ],
      permissions: { read: ['member'], create: ['member'], update: ['member'] },
    },
  ],
} as const

/** A parcel dropped off and weighed in one write. */
const dropOff = (request: APIRequestContext, id: number, weight: number) =>
  request.patch(`/api/tables/parcels/records/${id}`, {
    data: { fields: { status: 'dropped off', weight } },
  })

/** A new parcel, already dropped off. */
const addDroppedOff = (request: APIRequestContext, number: string, weight: number) =>
  request.post('/api/tables/parcels/records', {
    data: { fields: { number, status: 'dropped off', weight } },
  })

/** The drafts, at no discount, whose validation and discount are raced (041). */
const RACED_DRAFTS = [301, 302, 303, 304, 305, 306, 307, 308] as const
const RACED_BILLING = [
  `INSERT INTO invoices (id, number, customer, status, currency, discount) VALUES ${RACED_DRAFTS.map(
    (id) => `(${id}, 'F-2026-${id}', 'Studio Marchand', 'draft', 'EUR', 0)`
  ).join(', ')}`,
]

/** The drafts, each with one line, validated as more lines are added (057). */
const LINED_DRAFTS = [331, 332, 333, 334, 335, 336, 337, 338] as const
const LINED_BILLING = [
  `INSERT INTO invoices (id, number, customer, status, currency, discount) VALUES ${LINED_DRAFTS.map(
    (id) => `(${id}, 'F-2026-${id}', 'Studio Marchand', 'draft', 'EUR', 0)`
  ).join(', ')}`,
  `INSERT INTO invoice_lines (id, label, amount, invoice) VALUES ${LINED_DRAFTS.map(
    (id) => `(${id}, 'Brand audit', 1250.00, ${id})`
  ).join(', ')}`,
]

/** The drafts, at no discount, validated and discounted at once through the upsert (043). */
const UPSERTED_DRAFTS = [321, 322, 323, 324, 325, 326] as const
const UPSERTED_BILLING = [
  `INSERT INTO invoices (id, number, customer, status, currency, discount) VALUES ${UPSERTED_DRAFTS.map(
    (id) => `(${id}, 'F-2026-${id}', 'Studio Marchand', 'draft', 'EUR', 0)`
  ).join(', ')}`,
]

/**
 * Three invoices in the trash (045): validated with no line, validated with a
 * line, and a draft in Swiss francs from before the studio invoiced in euros.
 */
const TRASHED_BILLING = [
  `INSERT INTO invoices (id, number, customer, status, currency, discount) VALUES
    (104, 'F-2026-0104', 'Maison Vidal', 'validated', 'EUR', 0),
    (105, 'F-2026-0105', 'Atelier Durand', 'validated', 'EUR', 5),
    (106, 'F-2026-0106', 'Horlogerie Favre', 'draft', 'CHF', 0)`,
  `INSERT INTO invoice_lines (id, label, amount, invoice) VALUES (205, 'Brand audit', 1250.00, 105)`,
  'UPDATE invoices SET deleted_at = CURRENT_TIMESTAMP WHERE id IN (104, 105, 106)',
]

/** The lines an invoice holds, by label. */
const lineLabels = async (executeQuery: ExecuteQueryFn, invoice: number) =>
  (
    (
      await executeQuery(
        `SELECT label FROM invoice_lines WHERE invoice = ${invoice} ORDER BY label`
      )
    ).rows as { readonly label: string }[]
  ).map((row) => row.label)

const addLine = (
  request: { readonly post: (url: string, options: object) => Promise<APIResponse> },
  invoice: number,
  label: string
) =>
  request.post('/api/tables/invoice_lines/records', {
    data: { fields: { label, amount: 480, invoice } },
  })

const invoiceNumbers = async (executeQuery: ExecuteQueryFn, numbers: readonly string[]) =>
  (
    (
      await executeQuery(
        `SELECT number FROM invoices WHERE number IN (${numbers.map((n) => `'${n}'`).join(', ')}) ORDER BY number`
      )
    ).rows as { readonly number: string }[]
  ).map((row) => row.number)

/** Whether an invoice sits in the trash, read straight from the table. */
const inTrash = async (executeQuery: ExecuteQueryFn, id: number) =>
  (
    (await executeQuery(`SELECT deleted_at FROM invoices WHERE id = ${id}`)).rows[0] as {
      readonly deleted_at: unknown
    }
  ).deleted_at !== null

/** Two drafts in euros, the second with a line (ids above any sequence). */
const SEED_BILLING = [
  `INSERT INTO invoices (id, number, customer, status, currency, discount) VALUES
    (101, 'F-2026-0101', 'Maison Vidal', 'draft', 'EUR', 0),
    (102, 'F-2026-0102', 'Atelier Durand', 'draft', 'EUR', 5)`,
  `INSERT INTO invoice_lines (id, label, amount, invoice) VALUES (202, 'Brand audit', 1250.00, 102)`,
]

const storedInvoice = async (executeQuery: ExecuteQueryFn, id: number) =>
  (
    await executeQuery(
      `SELECT number, customer, status, currency, discount FROM invoices WHERE id = ${id}`
    )
  ).rows[0] as Readonly<Record<string, unknown>>

const invoiceCount = async (executeQuery: ExecuteQueryFn) =>
  Number(
    ((await executeQuery('SELECT COUNT(*) AS count FROM invoices')).rows[0] as { count: unknown })
      .count
  )

/** The refusal of a validation: 400, VALIDATION_ERROR, the author's message, the rule named. */
const expectRuleRefusal = async (
  response: APIResponse,
  expected: { readonly rule: string; readonly message: string }
) => {
  expect(response.status(), await response.text()).toBe(400)
  const body = await response.json()
  expect(body.success).toBe(false)
  expect(body.code).toBe('VALIDATION_ERROR')
  expect(body.message).toBe(expected.message)
  expect(body.rule).toBe(expected.rule)
  expect(body.errors).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ rule: expected.rule, message: expected.message }),
    ])
  )
}

test.describe('US-TABLES-BUSINESS-RULES-VALIDATE-RULES: Refuse a Write After Which the Record Would Be Invalid', () => {
  test(
    'APP-TABLES-RULES-015: an update after which the record breaks require is refused with 400, the rule name and its message, and the record keeps its values',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a draft invoice with no line, and a member
      await startServerWithSchema(validatedBilling)
      await executeQuery(SEED_BILLING)
      await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })

      // WHEN: she validates it, correcting its customer in the same write
      const response = await request.patch('/api/tables/invoices/records/101', {
        data: { fields: { status: 'validated', customer: 'Maison Vidal SARL' } },
      })

      // THEN: the write is refused with the rule's message
      await expectRuleRefusal(response, { rule: 'validated-needs-lines', message: LINES_MESSAGE })

      // AND: none of it was applied
      expect(await storedInvoice(executeQuery, 101)).toMatchObject({
        status: 'draft',
        customer: 'Maison Vidal',
      })
    }
  )

  test(
    'APP-TABLES-RULES-016: a create breaking require is refused with 400, and nothing is written',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the studio's invoices, and a member
      await startServerWithSchema(validatedBilling)
      await executeQuery(SEED_BILLING)
      await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })

      // WHEN: she issues a new invoice in Swiss francs
      const response = await request.post('/api/tables/invoices/records', {
        data: { fields: { number: 'F-2026-0103', customer: 'Uhrwerk Basel', currency: 'CHF' } },
      })

      // THEN: the create is refused with the rule's message, and no invoice was added
      await expectRuleRefusal(response, { rule: 'issued-in-euros', message: EUROS_MESSAGE })
      expect(await invoiceCount(executeQuery)).toBe(2)
    }
  )

  test(
    'APP-TABLES-RULES-017: a record that does not match if after the write is saved whatever require says',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a draft invoice with no line, and a member
      await startServerWithSchema(validatedBilling)
      await executeQuery(SEED_BILLING)
      await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })

      // AND (control): validating it is refused, for it has no line
      const validated = await request.patch('/api/tables/invoices/records/101', {
        data: { fields: { status: 'validated' } },
      })
      expect(validated.status()).toBe(400)

      // WHEN: she corrects its customer and leaves it a draft
      const response = await request.patch('/api/tables/invoices/records/101', {
        data: { fields: { customer: 'Maison Vidal SARL' } },
      })

      // THEN: a draft is outside the rule's `if`, so the line count does not matter
      expect(response.status(), await response.text()).toBe(200)
      expect(await storedInvoice(executeQuery, 101)).toMatchObject({
        status: 'draft',
        customer: 'Maison Vidal SARL',
      })
    }
  )

  test(
    'APP-TABLES-RULES-018: a rule judging only update lets a create through, and one judging only create lets an update through',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: an update-only rule (lines once validated) and a create-only one (euros)
      await startServerWithSchema(validatedBilling)
      await executeQuery(SEED_BILLING)
      await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })

      // AND (control): each rule refuses the write it judges
      const update = await request.patch('/api/tables/invoices/records/101', {
        data: { fields: { status: 'validated' } },
      })
      await expectRuleRefusal(update, { rule: 'validated-needs-lines', message: LINES_MESSAGE })
      const create = await request.post('/api/tables/invoices/records', {
        data: { fields: { number: 'F-2026-0103', currency: 'GBP' } },
      })
      await expectRuleRefusal(create, { rule: 'issued-in-euros', message: EUROS_MESSAGE })

      // WHEN: she imports an invoice already validated, still without lines
      const imported = await request.post('/api/tables/invoices/records', {
        data: { fields: { number: 'F-2025-0480', customer: 'Maison Vidal', status: 'validated' } },
      })

      // THEN: the update-only rule lets the create through
      expect(imported.status(), await imported.text()).toBe(201)

      // WHEN: she rebills the second draft in pounds
      const rebilled = await request.patch('/api/tables/invoices/records/102', {
        data: { fields: { currency: 'GBP' } },
      })

      // THEN: the create-only rule lets the update through
      expect(rebilled.status(), await rebilled.text()).toBe(200)
      expect((await storedInvoice(executeQuery, 102)).currency).toBe('GBP')
    }
  )

  test(
    'APP-TABLES-RULES-019: a requirement on a count field reads the related records, so the invoice is validated once it has a line',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a draft without lines, and a member
      await startServerWithSchema(validatedBilling)
      await executeQuery(SEED_BILLING)
      await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })

      // WHEN: she validates it while it has no line
      const early = await request.patch('/api/tables/invoices/records/101', {
        data: { fields: { status: 'validated' } },
      })

      // THEN: it is refused, the count of its lines being zero
      await expectRuleRefusal(early, { rule: 'validated-needs-lines', message: LINES_MESSAGE })

      // WHEN: she adds a line to it, then validates it again
      const line = await request.post('/api/tables/invoice_lines/records', {
        data: { fields: { label: 'Design workshop', amount: 480, invoice: 101 } },
      })
      expect(line.status(), await line.text()).toBe(201)
      const validated = await request.patch('/api/tables/invoices/records/101', {
        data: { fields: { status: 'validated' } },
      })

      // THEN: the invoice is validated
      expect(validated.status(), await validated.text()).toBe(200)
      expect((await storedInvoice(executeQuery, 101)).status).toBe('validated')
    }
  )

  test(
    'APP-TABLES-RULES-020: a write breaking two rules is refused once, with both rules listed in errors',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a draft without lines, and a member
      await startServerWithSchema(validatedBilling)
      await executeQuery(SEED_BILLING)
      await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })

      // WHEN: she validates it with a discount off the scale
      const response = await request.patch('/api/tables/invoices/records/101', {
        data: { fields: { status: 'validated', discount: 25 } },
      })

      // THEN: one 400 lists both broken rules, the first one heading the envelope
      expect(response.status(), await response.text()).toBe(400)
      const body = await response.json()
      expect(body.code).toBe('VALIDATION_ERROR')
      expect(body.errors).toHaveLength(2)
      expect(body.errors).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ rule: 'validated-needs-lines', message: LINES_MESSAGE }),
          expect.objectContaining({ rule: 'discount-on-the-scale', message: DISCOUNT_MESSAGE }),
        ])
      )
      expect(body.rule).toBe(body.errors[0].rule)
      expect(body.message).toBe(body.errors[0].message)

      // AND: nothing was written
      expect(await storedInvoice(executeQuery, 101)).toMatchObject({ status: 'draft', discount: 0 })
    }
  )

  test(
    'APP-TABLES-RULES-021: a caller whose row-level rule keeps the record from her is answered 404, not the rule 400',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      signOut,
    }) => {
      // GIVEN: two members, each with a draft invoice of her own and no line
      await startServerWithSchema(ownedBilling)
      const { user: margaux } = await createAuthenticatedMember({
        email: 'margaux.leroy@example.com',
      })
      await signOut()
      const { user: ines } = await createAuthenticatedMember({ email: 'ines.garnier@example.com' })
      await executeQuery(
        `INSERT INTO invoices (id, number, customer, status, currency, discount, created_by) VALUES
          (101, 'F-2026-0101', 'Maison Vidal', 'draft', 'EUR', 0, '${margaux.id}'),
          (111, 'F-2026-0111', 'Fromagerie Roux', 'draft', 'EUR', 0, '${ines.id}')`
      )

      // AND (control): validating her own lineless draft is refused by the rule
      const own = await request.patch('/api/tables/invoices/records/111', {
        data: { fields: { status: 'validated' } },
      })
      await expectRuleRefusal(own, { rule: 'validated-needs-lines', message: LINES_MESSAGE })

      // WHEN: Inès makes the same write on Margaux's draft, and on an invoice that does not exist
      const hidden = await request.patch('/api/tables/invoices/records/101', {
        data: { fields: { status: 'validated' } },
      })
      const missing = await request.patch('/api/tables/invoices/records/99999', {
        data: { fields: { status: 'validated' } },
      })

      // THEN: Margaux's draft answers exactly like a missing record, never the rule's 400
      expect(hidden.status()).toBe(404)
      expect(missing.status()).toBe(404)
      expect(await hidden.json()).toEqual(await missing.json())
      expect((await storedInvoice(executeQuery, 101)).status).toBe('draft')
    }
  )

  // One regression on both engines.
  test(
    'APP-TABLES-RULES-039: a validation refusal names no field its writer may not read, while a reader of that field is told which one',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: a draft invoice with no line, whose line count only admins may read
      await startServerWithSchema(hiddenCountBilling)
      await executeQuery(SEED_BILLING)

      // AND (control): an admin, who reads the line count, is told it is the field at fault
      await createAuthenticatedAdmin({ email: 'claire.fontaine@example.com' })
      const byAdmin = await request.patch('/api/tables/invoices/records/101', {
        data: { fields: { status: 'validated' } },
      })
      await expectRuleRefusal(byAdmin, { rule: 'validated-needs-lines', message: LINES_MESSAGE })
      const adminBody = await byAdmin.json()
      expect(adminBody.field).toBe('line_count')

      // WHEN: a member, who may not read the line count, validates the same invoice
      await signOut()
      await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })
      const byMember = await request.patch('/api/tables/invoices/records/101', {
        data: { fields: { status: 'validated' } },
      })

      // THEN: she is refused with the rule's name and its message
      await expectRuleRefusal(byMember, { rule: 'validated-needs-lines', message: LINES_MESSAGE })

      // AND: neither the refusal nor any of its errors names the hidden column
      const memberBody = await byMember.json()
      expect(memberBody).not.toHaveProperty('field')
      for (const error of memberBody.errors as ReadonlyArray<Record<string, unknown>>) {
        expect(error).not.toHaveProperty('field')
      }
      expect(JSON.stringify(memberBody)).not.toContain('line_count')

      // AND: the invoice is still a draft
      expect((await storedInvoice(executeQuery, 101)).status).toBe('draft')
    }
  )

  // Concurrent writes (041): judged against the record as it is written, on both engines.
  eachDialect('APP-TABLES-RULES-041', (dialect) => {
    test(
      'APP-TABLES-RULES-041: of two writes reaching the same record at once, the second is judged on the record the first left, so two changes each valid alone cannot together leave the record invalid',
      { tag: ['@spec', '@domain:tables'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
        // GIVEN: drafts at no discount, a cap of 5 percent once validated, and a member
        await startServerWithSchema(cappedBilling, { databaseEngine: dialect })
        await executeQuery(RACED_BILLING)
        await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })

        // AND (control): one after the other, the second change is refused
        const validatedFirst = await request.patch('/api/tables/invoices/records/308', {
          data: { fields: { status: 'validated' } },
        })
        expect(validatedFirst.status(), await validatedFirst.text()).toBe(200)
        await expectRuleRefusal(
          await request.patch('/api/tables/invoices/records/308', {
            data: { fields: { discount: 10 } },
          }),
          { rule: 'discount-capped-once-validated', message: CAPPED_MESSAGE }
        )

        // WHEN: for each other draft, its validation and a 10 percent discount
        // are sent at once — every request in flight together
        const raced = RACED_DRAFTS.filter((id) => id !== 308)
        const pairs = await Promise.all(
          raced.map((id) =>
            Promise.all([
              request.patch(`/api/tables/invoices/records/${id}`, {
                data: { fields: { status: 'validated' } },
              }),
              request.patch(`/api/tables/invoices/records/${id}`, {
                data: { fields: { discount: 10 } },
              }),
            ])
          )
        )

        // THEN: of each pair exactly one is saved; the other is refused — by
        // the cap, judged on the record the first left (400), or as a write on
        // a record that changed meanwhile (409)
        for (const [index, id] of raced.entries()) {
          const [validation, discount] = pairs[index]!
          const statuses = [validation.status(), discount.status()]
          expect(
            statuses.filter((status) => status === 200),
            `invoice ${id}: ${statuses}`
          ).toHaveLength(1)
          const loser = validation.status() === 200 ? discount : validation
          const loserStatus = loser.status()
          expect([400, 409], await loser.text()).toContain(loserStatus)
          const body = await loser.json()
          if (loserStatus === 400) {
            expect(body.rule).toBe('discount-capped-once-validated')
            expect(body.message).toBe(CAPPED_MESSAGE)
          } else {
            expect(body.code).toBe('CONFLICT')
          }

          // AND: the stored invoice meets the cap: validated at no discount, or
          // a draft at 10 percent — never validated at 10
          const stored = await storedInvoice(executeQuery, id)
          expect({ status: stored.status, discount: Number(stored.discount) }).toEqual(
            validation.status() === 200
              ? { status: 'validated', discount: 0 }
              : { status: 'draft', discount: 10 }
          )
        }
      }
    )
  })

  // Concurrent upserts (043): an upsert's updates judged like any update, on both engines.
  eachDialect('APP-TABLES-RULES-043', (dialect) => {
    test(
      'APP-TABLES-RULES-043: of two upserts matching the same record at once, the second is judged on the record the first left, and a refused upsert writes none of its rows',
      { tag: ['@spec', '@domain:tables'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
        // GIVEN: drafts at no discount, a cap of 5 percent once validated, and a member
        await startServerWithSchema(cappedBilling, { databaseEngine: dialect })
        await executeQuery(UPSERTED_BILLING)
        await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })

        // WHEN: for each draft, two upserts matched on the invoice number are
        // sent at once — one validates it, the other grants a 10 percent
        // discount, and each creates a credit note beside it
        const upsert = (id: number, side: 'A' | 'B', fields: Readonly<Record<string, unknown>>) =>
          request.post('/api/tables/invoices/records/upsert', {
            data: {
              records: [
                { fields: { number: `F-2026-${id}`, ...fields } },
                { fields: { number: `AV-2026-${id}-${side}`, customer: 'Studio Marchand' } },
              ],
              matchFields: ['number'],
            },
          })
        const pairs = await Promise.all(
          UPSERTED_DRAFTS.map((id) =>
            Promise.all([
              upsert(id, 'A', { status: 'validated' }),
              upsert(id, 'B', { discount: 10 }),
            ])
          )
        )

        // THEN: of each pair exactly one is saved; the other is refused — by
        // the cap, judged on the record the first left (400, naming its first
        // row), or as a write on a record that changed meanwhile (409)
        for (const [index, id] of UPSERTED_DRAFTS.entries()) {
          const [validation, discount] = pairs[index]!
          const statuses = [validation.status(), discount.status()]
          expect(
            statuses.filter((status) => status === 200),
            `invoice ${id}: ${statuses}`
          ).toHaveLength(1)
          const validationWon = validation.status() === 200
          const loser = validationWon ? discount : validation
          const loserStatus = loser.status()
          expect([400, 409], await loser.text()).toContain(loserStatus)
          const body = await loser.json()
          if (loserStatus === 400) {
            expect(body.code).toBe('VALIDATION_ERROR')
            expect(body.message).toBe(CAPPED_MESSAGE)
            expect(body.errors).toEqual(
              expect.arrayContaining([
                expect.objectContaining({
                  index: 0,
                  recordId: String(id),
                  rule: 'discount-capped-once-validated',
                  message: CAPPED_MESSAGE,
                }),
              ])
            )
          } else {
            expect(body.code).toBe('CONFLICT')
          }

          // AND: the stored invoice meets the cap: validated at no discount, or
          // a draft at 10 percent — never validated at 10
          const stored = await storedInvoice(executeQuery, id)
          expect({ status: stored.status, discount: Number(stored.discount) }).toEqual(
            validationWon ? { status: 'validated', discount: 0 } : { status: 'draft', discount: 10 }
          )

          // AND: only the winner's credit note exists — the refused upsert
          // wrote none of its rows, the new one included
          expect(
            await invoiceNumbers(executeQuery, [`AV-2026-${id}-A`, `AV-2026-${id}-B`])
          ).toEqual([`AV-2026-${id}-${validationWon ? 'A' : 'B'}`])
        }
      }
    )
  })

  test(
    'APP-TABLES-RULES-045: restoring a record from the trash is judged as an update that changes no field: a record breaking a validation stays in the trash, and a create-only validation does not hold a restore back',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the validated invoicing app; in the trash, a validated invoice
      // with no line, a validated invoice with one, and a draft in Swiss
      // francs; and a member
      await startServerWithSchema(validatedBilling)
      await executeQuery(SEED_BILLING)
      await executeQuery(TRASHED_BILLING)
      await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })

      // WHEN: she restores the validated invoice that has no line
      const empty = await request.post('/api/tables/invoices/records/104/restore', {})

      // THEN: the restore is refused by the validation the restored invoice
      // would break, and the invoice stays in the trash
      await expectRuleRefusal(empty, { rule: 'validated-needs-lines', message: LINES_MESSAGE })
      expect(await inTrash(executeQuery, 104)).toBe(true)

      // WHEN: she restores it together with the validated invoice that has a line
      const batch = await request.post('/api/tables/invoices/records/batch/restore', {
        data: { ids: [105, 104] },
      })

      // THEN: the whole restore is refused, naming the invoice with no line,
      // and neither leaves the trash
      expect(batch.status(), await batch.text()).toBe(400)
      const body = await batch.json()
      expect(body.code).toBe('VALIDATION_ERROR')
      expect(body.errors).toEqual([
        expect.objectContaining({
          index: 1,
          recordId: '104',
          rule: 'validated-needs-lines',
          message: LINES_MESSAGE,
        }),
      ])
      expect(await inTrash(executeQuery, 105)).toBe(true)

      // AND: the invoice with a line, alone, is restored
      const lined = await request.post('/api/tables/invoices/records/105/restore', {})
      expect(lined.status(), await lined.text()).toBe(200)
      expect(await inTrash(executeQuery, 105)).toBe(false)

      // AND: the draft in Swiss francs is restored — the euro rule judges
      // creates only, and a restore creates nothing
      const francs = await request.post('/api/tables/invoices/records/106/restore', {})
      expect(francs.status(), await francs.text()).toBe(200)
      expect(await storedInvoice(executeQuery, 106)).toMatchObject({ currency: 'CHF' })
    }
  )

  test(
    'APP-TABLES-RULES-049: an upsert whose later row changes a record an earlier row of the same upsert matched or created is judged on the record those rows leave, so two rows valid alone cannot together leave the record invalid',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the capped invoicing app, two drafts in euros, and a member
      await startServerWithSchema(cappedBilling)
      await executeQuery(SEED_BILLING)
      await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })
      const upsert = (records: readonly Record<string, unknown>[]) =>
        request.post('/api/tables/invoices/records/upsert', {
          data: { records: records.map((fields) => ({ fields })), matchFields: ['number'] },
        })

      // WHEN: one upsert, matched on the number, validates the first draft in
      // its first row and grants it a 10 percent discount in its second
      const sameDraft = await upsert([
        { number: 'F-2026-0101', status: 'validated' },
        { number: 'F-2026-0101', discount: 10 },
      ])

      // THEN: the second row is judged on the validated invoice the first
      // leaves, and refused by the cap, naming it at its position
      expect(sameDraft.status(), await sameDraft.text()).toBe(400)
      const body = await sameDraft.json()
      expect(body.code).toBe('VALIDATION_ERROR')
      expect(body.message).toBe(CAPPED_MESSAGE)
      expect(body.errors).toEqual([
        expect.objectContaining({
          index: 1,
          recordId: '101',
          rule: 'discount-capped-once-validated',
          message: CAPPED_MESSAGE,
        }),
      ])

      // AND: neither row was written — the draft is still a draft at no discount
      const stored = await storedInvoice(executeQuery, 101)
      expect({ status: stored.status, discount: Number(stored.discount) }).toEqual({
        status: 'draft',
        discount: 0,
      })

      // WHEN: another upsert creates a validated invoice in its first row and
      // grants that new invoice a 10 percent discount in its second
      const created = await upsert([
        { number: 'F-2026-0110', customer: 'Galerie Moreau', status: 'validated' },
        { number: 'F-2026-0110', discount: 10 },
      ])

      // THEN: the second row is judged as the update it is, on the validated
      // invoice the first creates, and refused by the cap
      expect(created.status(), await created.text()).toBe(400)
      expect((await created.json()).errors).toEqual([
        expect.objectContaining({
          index: 1,
          rule: 'discount-capped-once-validated',
          message: CAPPED_MESSAGE,
        }),
      ])

      // AND: the new invoice was not created
      expect(await invoiceNumbers(executeQuery, ['F-2026-0110'])).toEqual([])

      // AND (control): the same validation beside a 5 percent discount, which
      // the cap allows, is saved — the refusals above were the cap's
      const allowed = await upsert([
        { number: 'F-2026-0101', status: 'validated' },
        { number: 'F-2026-0101', discount: 5 },
      ])
      expect(allowed.status(), await allowed.text()).toBe(200)
      const saved = await storedInvoice(executeQuery, 101)
      expect({ status: saved.status, discount: Number(saved.discount) }).toEqual({
        status: 'validated',
        discount: 5,
      })
    }
  )

  test(
    'APP-TABLES-RULES-050: a writer who reads a field through her group is told which field a batch update or an upsert broke, as a single update tells her',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: a draft invoice with no line, whose line count only admins and
      // the accounting group may read, and Hugo, a member of that group
      await startServerWithSchema(groupCountBilling)
      await executeQuery(SEED_BILLING)
      await createAuthenticatedAdmin({
        email: 'claire.fontaine@example.com',
        password: 'Admin123!',
      })
      const { user } = await createAuthenticatedUser({
        email: 'hugo.bernard@example.com',
        password: 'Compta-2026!',
        name: 'Hugo Bernard',
      })
      await signIn({ email: 'claire.fontaine@example.com', password: 'Admin123!' })
      const teams = (await (await request.get('/api/auth/organization/list-teams')).json()) as {
        readonly teams: readonly { readonly id: string; readonly name: string }[]
      }
      const accounting = teams.teams.find((team) => team.name === 'accounting')
      const added = await request.post('/api/auth/organization/add-team-member', {
        data: { teamId: accounting?.id, userId: user.id },
      })
      expect(added.ok(), await added.text()).toBe(true)
      await signIn({ email: 'hugo.bernard@example.com', password: 'Compta-2026!' })

      // AND (control): a single update validating the invoice tells him the
      // line count is the field at fault
      const single = await request.patch('/api/tables/invoices/records/101', {
        data: { fields: { status: 'validated' } },
      })
      await expectRuleRefusal(single, { rule: 'validated-needs-lines', message: LINES_MESSAGE })
      expect((await single.json()).field).toBe('line_count')

      // WHEN: he validates the same invoice by batch
      const batch = await request.patch('/api/tables/invoices/records/batch', {
        data: { records: [{ id: 101, fields: { status: 'validated' } }] },
      })

      // THEN: the batch is refused, and its refusal names the line count, as
      // the single update did
      expect(batch.status(), await batch.text()).toBe(400)
      expect((await batch.json()).errors).toEqual([
        expect.objectContaining({
          index: 0,
          recordId: '101',
          rule: 'validated-needs-lines',
          field: 'line_count',
        }),
      ])

      // WHEN: he validates it by upsert, matched on its number
      const upserted = await request.post('/api/tables/invoices/records/upsert', {
        data: {
          records: [{ fields: { number: 'F-2026-0101', status: 'validated' } }],
          matchFields: ['number'],
        },
      })

      // THEN: the upsert is refused, naming the line count too
      expect(upserted.status(), await upserted.text()).toBe(400)
      expect((await upserted.json()).errors).toEqual([
        expect.objectContaining({
          index: 0,
          recordId: '101',
          rule: 'validated-needs-lines',
          field: 'line_count',
        }),
      ])

      // AND: the invoice is still a draft
      expect((await storedInvoice(executeQuery, 101)).status).toBe('draft')
    }
  )

  test(
    'APP-TABLES-RULES-051: an upsert row that matches no record is judged by the create rules, as a single create is, and a refused upsert writes none of its rows',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the invoicing app issuing new invoices in euros, two drafts, and a member
      await startServerWithSchema(validatedBilling)
      await executeQuery(SEED_BILLING)
      await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })
      const upsert = (records: readonly Record<string, unknown>[]) =>
        request.post('/api/tables/invoices/records/upsert', {
          data: { records: records.map((fields) => ({ fields })), matchFields: ['number'] },
        })

      // WHEN: one upsert, matched on the number, renames the first draft's
      // customer in its first row and, in its second, issues a new invoice
      // in Swiss francs
      const refused = await upsert([
        { number: 'F-2026-0101', customer: 'Maison Vidal SARL' },
        { number: 'F-2026-0111', customer: 'Horlogerie Favre', currency: 'CHF' },
      ])

      // THEN: the second row, matching no invoice, is judged as the create it
      // is, and refused by the euros rule, named at its position with no record
      expect(refused.status(), await refused.text()).toBe(400)
      const body = await refused.json()
      expect(body.code).toBe('VALIDATION_ERROR')
      expect(body.message).toBe(EUROS_MESSAGE)
      expect(body.errors).toEqual([
        expect.objectContaining({ index: 1, rule: 'issued-in-euros', message: EUROS_MESSAGE }),
      ])
      expect(body.errors[0]).not.toHaveProperty('recordId')

      // AND: neither row was written — the draft keeps its customer, and the
      // new invoice does not exist
      expect((await storedInvoice(executeQuery, 101)).customer).toBe('Maison Vidal')
      expect(await invoiceNumbers(executeQuery, ['F-2026-0111'])).toEqual([])

      // AND (control): the same upsert issuing the new invoice in euros is
      // saved — the refusal above was the create rule's
      const allowed = await upsert([
        { number: 'F-2026-0101', customer: 'Maison Vidal SARL' },
        { number: 'F-2026-0111', customer: 'Horlogerie Favre', currency: 'EUR' },
      ])
      expect(allowed.status(), await allowed.text()).toBe(200)
      expect((await storedInvoice(executeQuery, 101)).customer).toBe('Maison Vidal SARL')
      expect(await invoiceNumbers(executeQuery, ['F-2026-0111'])).toEqual(['F-2026-0111'])
    }
  )

  test(
    'APP-TABLES-RULES-056: a new line under a validated invoice, or a line moved to it from a draft, is refused with 400 and the rule message, and the invoice keeps the lines it had',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a draft without lines, an invoice validated with its one line,
      // and a member
      await startServerWithSchema(validatedBilling)
      await executeQuery(SEED_BILLING)
      await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })
      const validated = await request.patch('/api/tables/invoices/records/102', {
        data: { fields: { status: 'validated' } },
      })
      expect(validated.status(), await validated.text()).toBe(200)

      // AND (control): the draft takes a line
      const onDraft = await addLine(request, 101, 'Design workshop')
      expect(onDraft.status(), await onDraft.text()).toBe(201)

      // WHEN: she adds a line to the validated invoice
      const added = await addLine(request, 102, 'Late extra')
      // THEN: it is refused in the author's words
      await expectRuleRefusal(added, { rule: 'lines-of-a-draft', message: DRAFT_LINES_MESSAGE })

      // WHEN: she moves the draft's line to the validated invoice
      const moved = await request.patch(
        `/api/tables/invoice_lines/records/${String((await onDraft.json()).id)}`,
        { data: { fields: { invoice: 102 } } }
      )
      // THEN: it is refused the same way
      await expectRuleRefusal(moved, { rule: 'lines-of-a-draft', message: DRAFT_LINES_MESSAGE })

      // AND: each invoice keeps the lines it had
      expect(await lineLabels(executeQuery, 102)).toEqual(['Brand audit'])
      expect(await lineLabels(executeQuery, 101)).toEqual(['Design workshop'])
    }
  )

  test(
    'APP-TABLES-RULES-057: a line written while its invoice is being validated never lands under the validated invoice: a rule reading the parent record is judged on the parent as it stands when the write lands',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a draft with one line, and a database slow to add lines
      await startServerWithSchema(validatedBilling)
      await executeQuery(SEED_BILLING)
      await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })
      await holdInsertsOn(executeQuery, 'invoice_lines', 3)

      // WHEN: a second line is on its way in as the invoice is validated
      const late = addLine(request, 102, 'Late extra')
      await expect
        .poll(async () => {
          const held = await executeQuery(
            "SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event = 'PgSleep' AND datname = current_database()"
          )
          return Number((held.rows[0] as { readonly n: number }).n)
        })
        .toBeGreaterThan(0)
      const validated = await request.patch('/api/tables/invoices/records/102', {
        data: { fields: { status: 'validated' } },
      })
      expect(validated.status(), await validated.text()).toBe(200)
      const linesWhenValidated = await lineLabels(executeQuery, 102)
      expect(linesWhenValidated).toContain('Brand audit')
      await late

      // THEN: the validated invoice holds the lines it was validated with,
      // whether the late one came first or was refused
      expect(await lineLabels(executeQuery, 102)).toEqual(linesWhenValidated)
    }
  )

  eachDialect('APP-TABLES-RULES-058', (dialect) => {
    test(
      'APP-TABLES-RULES-058: a rule reading a formula of the record is judged on what the formula gives after the write, on a create as on an update',
      { tag: ['@spec', '@domain:tables'] },
      async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
        // GIVEN: a parcel of 5 kilos and one of 30, a rule that lets only a
        // light one be dropped off, and a member
        await startServerWithSchema(parcelsApp, { databaseEngine: dialect })
        await executeQuery([
          `INSERT INTO parcels (id, number, status, weight) VALUES
            (101, 'P-0101', 'packed', 5),
            (102, 'P-0102', 'packed', 30)`,
        ])
        await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })

        // WHEN: she drops off the first and corrects it to 30 kilos in one write
        const heavy = await request.patch('/api/tables/parcels/records/101', {
          data: { fields: { status: 'dropped off', weight: 30 } },
        })
        // THEN: it is refused, and the parcel stays packed at 5 kilos
        const refusal = { rule: 'dropped-off-when-light', message: LIGHT_MESSAGE }
        await expectRuleRefusal(heavy, refusal)
        const { rows } = await executeQuery('SELECT status, weight FROM parcels WHERE id = 101')
        expect(rows).toEqual([{ status: 'packed', weight: 5 }])

        // WHEN: she drops off the second and corrects it to 5 kilos in one write
        const light = await request.patch('/api/tables/parcels/records/102', {
          data: { fields: { status: 'dropped off', weight: 5 } },
        })
        // THEN: it is dropped off
        expect(light.status(), await light.text()).toBe(200)

        // WHEN: she adds a parcel already dropped off, of 5 kilos, then one of 30
        const add = (number: string, weight: number) =>
          request.post('/api/tables/parcels/records', {
            data: { fields: { number, status: 'dropped off', weight } },
          })
        const added = await add('P-0103', 5)
        const refused = await add('P-0104', 30)
        // THEN: the first is there, and the second is refused
        expect(added.status(), await added.text()).toBe(201)
        await expectRuleRefusal(refused, refusal)
        const { rows: kept } = await executeQuery(
          "SELECT number FROM parcels WHERE number IN ('P-0103', 'P-0104')"
        )
        expect(kept).toEqual([{ number: 'P-0103' }])
      }
    )
  })

  eachDialect('APP-TABLES-RULES-VALIDATE-REGRESSION', (dialect) => {
    test(
      'APP-TABLES-RULES-VALIDATE-REGRESSION: a studio validates its invoices only once they hold lines, in euros, on its discount scale',
      { tag: ['@regression', '@domain:tables'] },
      async ({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedMember,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        signIn,
        signOut,
      }) => {
        test.setTimeout(180_000)

        // Boot 1: the validated invoicing app, its line count read by admins only, serves 015–020, 056, 045, 039 and 051
        await startServerWithSchema(hiddenCountBilling, { databaseEngine: dialect })
        await executeQuery(SEED_BILLING)
        await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })

        await test.step('APP-TABLES-RULES-015: an update breaking require is refused and applies nothing', async () => {
          const response = await request.patch('/api/tables/invoices/records/101', {
            data: { fields: { status: 'validated', customer: 'Maison Vidal SARL' } },
          })
          await expectRuleRefusal(response, {
            rule: 'validated-needs-lines',
            message: LINES_MESSAGE,
          })
          expect((await storedInvoice(executeQuery, 101)).customer).toBe('Maison Vidal')
        })

        await test.step('APP-TABLES-RULES-020: a write breaking two rules lists both', async () => {
          const response = await request.patch('/api/tables/invoices/records/101', {
            data: { fields: { status: 'validated', discount: 25 } },
          })
          expect(response.status()).toBe(400)
          const body = await response.json()
          expect(body.errors.map((error: { rule: string }) => error.rule).sort()).toEqual([
            'discount-on-the-scale',
            'validated-needs-lines',
          ])
        })

        await test.step('APP-TABLES-RULES-017: a write outside if is saved', async () => {
          const response = await request.patch('/api/tables/invoices/records/101', {
            data: { fields: { customer: 'Maison Vidal SARL' } },
          })
          expect(response.status(), await response.text()).toBe(200)
        })

        await test.step('APP-TABLES-RULES-016: a create breaking require writes nothing', async () => {
          const response = await request.post('/api/tables/invoices/records', {
            data: { fields: { number: 'F-2026-0103', currency: 'CHF' } },
          })
          await expectRuleRefusal(response, { rule: 'issued-in-euros', message: EUROS_MESSAGE })
          expect(await invoiceCount(executeQuery)).toBe(2)
        })

        await test.step('APP-TABLES-RULES-018: update-only and create-only rules let the other write through', async () => {
          const imported = await request.post('/api/tables/invoices/records', {
            data: { fields: { number: 'F-2025-0480', status: 'validated' } },
          })
          expect(imported.status(), await imported.text()).toBe(201)
          const rebilled = await request.patch('/api/tables/invoices/records/102', {
            data: { fields: { currency: 'GBP' } },
          })
          expect(rebilled.status(), await rebilled.text()).toBe(200)
        })

        await test.step('APP-TABLES-RULES-019: a line counted through the count field lets the invoice validate', async () => {
          const line = await request.post('/api/tables/invoice_lines/records', {
            data: { fields: { label: 'Design workshop', amount: 480, invoice: 101 } },
          })
          expect(line.status(), await line.text()).toBe(201)
          const validated = await request.patch('/api/tables/invoices/records/101', {
            data: { fields: { status: 'validated' } },
          })
          expect(validated.status(), await validated.text()).toBe(200)
        })

        await test.step('APP-TABLES-RULES-056: a validated invoice takes no line, new or moved in', async () => {
          const expected = { rule: 'lines-of-a-draft', message: DRAFT_LINES_MESSAGE }
          await expectRuleRefusal(await addLine(request, 101, 'Late extra'), expected)
          const moved = await request.patch('/api/tables/invoice_lines/records/202', {
            data: { fields: { invoice: 101 } },
          })
          await expectRuleRefusal(moved, expected)
          expect(await lineLabels(executeQuery, 101)).toEqual(['Design workshop'])
        })

        await test.step('APP-TABLES-RULES-045: a restore is judged as an update that changes no field', async () => {
          await executeQuery([
            `INSERT INTO invoices (id, number, customer, status, currency, discount) VALUES
              (114, 'F-2026-0114', 'Maison Vidal', 'validated', 'EUR', 0),
              (115, 'F-2026-0115', 'Atelier Durand', 'validated', 'EUR', 5),
              (116, 'F-2026-0116', 'Horlogerie Favre', 'draft', 'CHF', 0)`,
            `INSERT INTO invoice_lines (id, label, amount, invoice) VALUES (215, 'Brand audit', 1250.00, 115)`,
            'UPDATE invoices SET deleted_at = CURRENT_TIMESTAMP WHERE id IN (114, 115, 116)',
          ])
          await expectRuleRefusal(
            await request.post('/api/tables/invoices/records/114/restore', {}),
            { rule: 'validated-needs-lines', message: LINES_MESSAGE }
          )
          expect(await inTrash(executeQuery, 114)).toBe(true)
          const batch = await request.post('/api/tables/invoices/records/batch/restore', {
            data: { ids: [115, 114] },
          })
          expect(batch.status(), await batch.text()).toBe(400)
          expect((await batch.json()).errors).toEqual([
            expect.objectContaining({
              index: 1,
              recordId: '114',
              rule: 'validated-needs-lines',
              message: LINES_MESSAGE,
            }),
          ])
          expect(await inTrash(executeQuery, 115)).toBe(true)
          const lined = await request.post('/api/tables/invoices/records/115/restore', {})
          expect(lined.status(), await lined.text()).toBe(200)
          const francs = await request.post('/api/tables/invoices/records/116/restore', {})
          expect(francs.status(), await francs.text()).toBe(200)
          expect(await storedInvoice(executeQuery, 116)).toMatchObject({ currency: 'CHF' })
        })

        await test.step('APP-TABLES-RULES-039: a refusal names no field its writer may not read; an admin is told which', async () => {
          await executeQuery(
            `INSERT INTO invoices (id, number, customer, status, currency, discount) VALUES
              (104, 'F-2026-0104', 'Café Lumière', 'draft', 'EUR', 0)`
          )
          const byMember = await request.patch('/api/tables/invoices/records/104', {
            data: { fields: { status: 'validated' } },
          })
          await expectRuleRefusal(byMember, {
            rule: 'validated-needs-lines',
            message: LINES_MESSAGE,
          })
          const memberBody = await byMember.json()
          expect(memberBody).not.toHaveProperty('field')
          expect(JSON.stringify(memberBody)).not.toContain('line_count')
          await signOut()
          await createAuthenticatedAdmin({ email: 'claire.fontaine@example.com' })
          const byAdmin = await request.patch('/api/tables/invoices/records/104', {
            data: { fields: { status: 'validated' } },
          })
          await expectRuleRefusal(byAdmin, {
            rule: 'validated-needs-lines',
            message: LINES_MESSAGE,
          })
          expect((await byAdmin.json()).field).toBe('line_count')
          expect((await storedInvoice(executeQuery, 104)).status).toBe('draft')
        })

        // After 039's explicit ids, so the invoice this step creates takes no id a step above inserts
        await test.step('APP-TABLES-RULES-051: an upsert row matching no record is judged by the create rules', async () => {
          const refused = await request.post('/api/tables/invoices/records/upsert', {
            data: {
              records: [
                { fields: { number: 'F-2026-0101', customer: 'Maison Vidal & Fils' } },
                {
                  fields: { number: 'F-2026-0121', customer: 'Horlogerie Favre', currency: 'CHF' },
                },
              ],
              matchFields: ['number'],
            },
          })
          expect(refused.status(), await refused.text()).toBe(400)
          const errors = (await refused.json()).errors
          expect(errors).toEqual([
            expect.objectContaining({ index: 1, rule: 'issued-in-euros', message: EUROS_MESSAGE }),
          ])
          expect(errors[0]).not.toHaveProperty('recordId')
          expect((await storedInvoice(executeQuery, 101)).customer).toBe('Maison Vidal SARL')
          expect(await invoiceNumbers(executeQuery, ['F-2026-0121'])).toEqual([])
          const allowed = await request.post('/api/tables/invoices/records/upsert', {
            data: {
              records: [
                { fields: { number: 'F-2026-0101', customer: 'Maison Vidal & Fils' } },
                {
                  fields: { number: 'F-2026-0121', customer: 'Horlogerie Favre', currency: 'EUR' },
                },
              ],
              matchFields: ['number'],
            },
          })
          expect(allowed.status(), await allowed.text()).toBe(200)
          expect(await invoiceNumbers(executeQuery, ['F-2026-0121'])).toEqual(['F-2026-0121'])
        })

        // Boot 2: the same invoices, each member reaching only her own
        await test.step('APP-TABLES-RULES-021: an unreachable record answers 404 before any rule', async () => {
          await startServerWithSchema(ownedBilling, {
            freshDatabase: true,
            databaseEngine: dialect,
          })
          const { user: margaux } = await createAuthenticatedMember({
            email: 'margaux.leroy@example.com',
          })
          await signOut()
          const { user: ines } = await createAuthenticatedMember({
            email: 'ines.garnier@example.com',
          })
          await executeQuery(
            `INSERT INTO invoices (id, number, customer, status, currency, discount, created_by) VALUES
              (101, 'F-2026-0101', 'Maison Vidal', 'draft', 'EUR', 0, '${margaux.id}'),
              (111, 'F-2026-0111', 'Fromagerie Roux', 'draft', 'EUR', 0, '${ines.id}')`
          )
          const own = await request.patch('/api/tables/invoices/records/111', {
            data: { fields: { status: 'validated' } },
          })
          expect(own.status()).toBe(400)
          const hidden = await request.patch('/api/tables/invoices/records/101', {
            data: { fields: { status: 'validated' } },
          })
          expect(hidden.status()).toBe(404)
        })

        // Boot 3: the capped invoicing app, its drafts raced (041), validated as lines are added (057) and upserted at once (043), and an upsert's rows judged in turn (049)
        await test.step('APP-TABLES-RULES-041: two writes racing on one record: the second is judged on what the first left', async () => {
          await startServerWithSchema(cappedBilling, {
            freshDatabase: true,
            databaseEngine: dialect,
          })
          await executeQuery(RACED_BILLING)
          await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })

          // AND (control): one after the other, the second change is refused
          const validatedFirst = await request.patch('/api/tables/invoices/records/308', {
            data: { fields: { status: 'validated' } },
          })
          expect(validatedFirst.status(), await validatedFirst.text()).toBe(200)
          await expectRuleRefusal(
            await request.patch('/api/tables/invoices/records/308', {
              data: { fields: { discount: 10 } },
            }),
            { rule: 'discount-capped-once-validated', message: CAPPED_MESSAGE }
          )

          // WHEN: for each other draft, its validation and a 10 percent discount
          // are sent at once — every request in flight together
          const raced = RACED_DRAFTS.filter((id) => id !== 308)
          const pairs = await Promise.all(
            raced.map((id) =>
              Promise.all([
                request.patch(`/api/tables/invoices/records/${id}`, {
                  data: { fields: { status: 'validated' } },
                }),
                request.patch(`/api/tables/invoices/records/${id}`, {
                  data: { fields: { discount: 10 } },
                }),
              ])
            )
          )

          // THEN: of each pair exactly one is saved; the other is refused — by
          // the cap, judged on the record the first left (400), or as a write on
          // a record that changed meanwhile (409)
          for (const [index, id] of raced.entries()) {
            const [validation, discount] = pairs[index]!
            const statuses = [validation.status(), discount.status()]
            expect(
              statuses.filter((status) => status === 200),
              `invoice ${id}: ${statuses}`
            ).toHaveLength(1)
            const loser = validation.status() === 200 ? discount : validation
            const loserStatus = loser.status()
            expect([400, 409], await loser.text()).toContain(loserStatus)
            const body = await loser.json()
            if (loserStatus === 400) {
              expect(body.rule).toBe('discount-capped-once-validated')
              expect(body.message).toBe(CAPPED_MESSAGE)
            } else {
              expect(body.code).toBe('CONFLICT')
            }

            // AND: the stored invoice meets the cap: validated at no discount, or
            // a draft at 10 percent — never validated at 10
            const stored = await storedInvoice(executeQuery, id)
            expect({ status: stored.status, discount: Number(stored.discount) }).toEqual(
              validation.status() === 200
                ? { status: 'validated', discount: 0 }
                : { status: 'draft', discount: 10 }
            )
          }
        })

        await test.step('APP-TABLES-RULES-057: lines racing their invoice’s validation: the invoice keeps the lines it was validated with', async () => {
          await executeQuery(LINED_BILLING)

          // WHEN: for each draft, its validation is sent among six late lines,
          // every request in flight together
          const raced = await Promise.all(
            LINED_DRAFTS.map(async (id) => {
              const line = (n: number) => addLine(request, id, `Late extra ${n}`)
              const before = [line(1), line(2), line(3)]
              const validation = request.patch(`/api/tables/invoices/records/${id}`, {
                data: { fields: { status: 'validated' } },
              })
              const after = [line(4), line(5), line(6)]
              return {
                id,
                validated: await validation,
                late: await Promise.all([...before, ...after]),
              }
            })
          )

          // THEN: each invoice holds the lines its validation answered with: a
          // late one came first and is counted, or it was refused by its rule
          for (const { id, validated, late } of raced) {
            expect(validated.status(), await validated.text()).toBe(200)
            const counted = Number((await validated.json()).fields.line_count)
            for (const refused of late.filter((response) => response.status() !== 201)) {
              await expectRuleRefusal(refused, {
                rule: 'lines-of-a-draft',
                message: DRAFT_LINES_MESSAGE,
              })
            }
            const held = await lineLabels(executeQuery, id)
            expect(held).toHaveLength(1 + late.filter((line) => line.status() === 201).length)
            expect(counted, `invoice ${id} holds ${held.join(', ')}`).toBe(held.length)
          }
        })

        // The raced upserts: each matches a draft by its number and creates a credit note beside it
        const upsert = (id: number, side: 'A' | 'B', fields: Readonly<Record<string, unknown>>) =>
          request.post('/api/tables/invoices/records/upsert', {
            data: {
              records: [
                { fields: { number: `F-2026-${id}`, ...fields } },
                { fields: { number: `AV-2026-${id}-${side}`, customer: 'Studio Marchand' } },
              ],
              matchFields: ['number'],
            },
          })

        await test.step('APP-TABLES-RULES-043: two upserts racing on one record: the second is judged on what the first left', async () => {
          await executeQuery(UPSERTED_BILLING)
          const pairs = await Promise.all(
            UPSERTED_DRAFTS.map((id) =>
              Promise.all([
                upsert(id, 'A', { status: 'validated' }),
                upsert(id, 'B', { discount: 10 }),
              ])
            )
          )
          for (const [index, id] of UPSERTED_DRAFTS.entries()) {
            const [validation, discount] = pairs[index]!
            const statuses = [validation.status(), discount.status()]
            expect(
              statuses.filter((status) => status === 200),
              `invoice ${id}: ${statuses}`
            ).toHaveLength(1)
            const validationWon = validation.status() === 200
            const loser = validationWon ? discount : validation
            const loserStatus = loser.status()
            expect([400, 409], await loser.text()).toContain(loserStatus)
            const body = await loser.json()
            if (loserStatus === 400) {
              expect(body.errors).toEqual(
                expect.arrayContaining([
                  expect.objectContaining({
                    index: 0,
                    recordId: String(id),
                    rule: 'discount-capped-once-validated',
                    message: CAPPED_MESSAGE,
                  }),
                ])
              )
            } else {
              expect(body.code).toBe('CONFLICT')
            }
            const stored = await storedInvoice(executeQuery, id)
            expect({ status: stored.status, discount: Number(stored.discount) }).toEqual(
              validationWon
                ? { status: 'validated', discount: 0 }
                : { status: 'draft', discount: 10 }
            )
            expect(
              await invoiceNumbers(executeQuery, [`AV-2026-${id}-A`, `AV-2026-${id}-B`])
            ).toEqual([`AV-2026-${id}-${validationWon ? 'A' : 'B'}`])
          }
        })

        const upsertRows = (records: readonly Record<string, unknown>[]) =>
          request.post('/api/tables/invoices/records/upsert', {
            data: { records: records.map((fields) => ({ fields })), matchFields: ['number'] },
          })

        await test.step('APP-TABLES-RULES-049: an upsert row is judged on what the rows before it left', async () => {
          await executeQuery(
            `INSERT INTO invoices (id, number, customer, status, currency, discount) VALUES
              (9401, 'F-2026-9401', 'Maison Vidal', 'draft', 'EUR', 0)`
          )
          const sameDraft = await upsertRows([
            { number: 'F-2026-9401', status: 'validated' },
            { number: 'F-2026-9401', discount: 10 },
          ])
          expect(sameDraft.status(), await sameDraft.text()).toBe(400)
          expect((await sameDraft.json()).errors).toEqual([
            expect.objectContaining({
              index: 1,
              recordId: '9401',
              rule: 'discount-capped-once-validated',
              message: CAPPED_MESSAGE,
            }),
          ])
          expect((await storedInvoice(executeQuery, 9401)).status).toBe('draft')
          const created = await upsertRows([
            { number: 'F-2026-9410', customer: 'Galerie Moreau', status: 'validated' },
            { number: 'F-2026-9410', discount: 10 },
          ])
          expect(created.status(), await created.text()).toBe(400)
          expect(await invoiceNumbers(executeQuery, ['F-2026-9410'])).toEqual([])
          const allowed = await upsertRows([
            { number: 'F-2026-9401', status: 'validated' },
            { number: 'F-2026-9401', discount: 5 },
          ])
          expect(allowed.status(), await allowed.text()).toBe(200)
        })

        // Boot 4: the line count readable by admins and the accounting group
        await test.step('APP-TABLES-RULES-050: a field read through a group is named by a batch and an upsert refusal', async () => {
          await startServerWithSchema(groupCountBilling, {
            freshDatabase: true,
            databaseEngine: dialect,
          })
          await executeQuery(SEED_BILLING)
          await createAuthenticatedAdmin({
            email: 'claire.fontaine@example.com',
            password: 'Admin123!',
          })
          const { user } = await createAuthenticatedUser({
            email: 'hugo.bernard@example.com',
            password: 'Compta-2026!',
            name: 'Hugo Bernard',
          })
          await signIn({ email: 'claire.fontaine@example.com', password: 'Admin123!' })
          const teams = (await (await request.get('/api/auth/organization/list-teams')).json()) as {
            readonly teams: readonly { readonly id: string; readonly name: string }[]
          }
          const accounting = teams.teams.find((team) => team.name === 'accounting')
          const added = await request.post('/api/auth/organization/add-team-member', {
            data: { teamId: accounting?.id, userId: user.id },
          })
          expect(added.ok(), await added.text()).toBe(true)
          await signIn({ email: 'hugo.bernard@example.com', password: 'Compta-2026!' })
          const batch = await request.patch('/api/tables/invoices/records/batch', {
            data: { records: [{ id: 101, fields: { status: 'validated' } }] },
          })
          expect(batch.status(), await batch.text()).toBe(400)
          expect((await batch.json()).errors).toEqual([
            expect.objectContaining({ recordId: '101', field: 'line_count' }),
          ])
          const upserted = await upsertRows([{ number: 'F-2026-0101', status: 'validated' }])
          expect(upserted.status(), await upserted.text()).toBe(400)
          expect((await upserted.json()).errors).toEqual([
            expect.objectContaining({ recordId: '101', field: 'line_count' }),
          ])
        })

        // Boot 5: the parcels, dropped off only when their size reads light
        await test.step('APP-TABLES-RULES-058: a rule reads a formula as the write leaves it', async () => {
          await startServerWithSchema(parcelsApp, {
            freshDatabase: true,
            databaseEngine: dialect,
          })
          await executeQuery(
            `INSERT INTO parcels (id, number, status, weight) VALUES
              (101, 'P-0101', 'packed', 5),
              (102, 'P-0102', 'packed', 30)`
          )
          await createAuthenticatedMember({ email: 'lea.martin@example.com' })
          const refusal = { rule: 'dropped-off-when-light', message: LIGHT_MESSAGE }
          await expectRuleRefusal(await dropOff(request, 101, 30), refusal)
          const light = await dropOff(request, 102, 5)
          expect(light.status(), await light.text()).toBe(200)
          const added = await addDroppedOff(request, 'P-0103', 5)
          expect(added.status(), await added.text()).toBe(201)
          await expectRuleRefusal(await addDroppedOff(request, 'P-0104', 30), refusal)
          const { rows } = await executeQuery('SELECT number, status FROM parcels ORDER BY number')
          expect(rows).toEqual([
            { number: 'P-0101', status: 'packed' },
            { number: 'P-0102', status: 'dropped off' },
            { number: 'P-0103', status: 'dropped off' },
          ])
        })
      }
    )
  })
})
