/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'

/**
 * E2E Tests for the formula language of a table's formula field
 *
 * Source: src/domain/models/app/tables/fields/field-types/advanced/formula-field.ts
 *
 * The grammar, the types and coercions, blanks and errors, the load-time
 * refusals, the ceilings, what a formula may read and who may read it, and the
 * engine-filled column a SQLite formula keeps when it needs a registered
 * function. The first three criteria pin the SQL forms and portable functions a formula may keep
 * using.
 */

test.use({ serverMode: 'inprocess' })

/** PostgreSQL in this worker, SQLite in a spawned server (the worker never binds SQLite). */
const ENGINE_BOOTS = [
  { databaseEngine: 'postgres' as const },
  { databaseEngine: 'sqlite' as const, mode: 'spawn' as const },
] as const

const OPEN = { read: 'all', create: 'all', update: 'all', delete: 'all' } as const

type ApiRequest = {
  readonly get: (url: string) => Promise<{ status: () => number; json: () => Promise<unknown> }>
  readonly post: (
    url: string,
    options: { data: unknown }
  ) => Promise<{ status: () => number; json: () => Promise<unknown> }>
  readonly patch: (
    url: string,
    options: { data: unknown }
  ) => Promise<{ status: () => number; json: () => Promise<unknown> }>
}

/** Create one record through the records API and return its id. */
const createRecord = async (
  request: ApiRequest,
  table: string,
  data: Readonly<Record<string, unknown>>
): Promise<number> => {
  const response = await request.post(`/api/tables/${table}/records`, { data })
  expect(response.status(), JSON.stringify(data)).toBe(201)
  const body = (await response.json()) as { readonly id: number | string }
  return Number(body.id)
}

/** The record's fields, read by id through the records API. */
const recordFields = async (
  request: ApiRequest,
  table: string,
  id: number
): Promise<Readonly<Record<string, unknown>>> => {
  const response = await request.get(`/api/tables/${table}/records/${id}`)
  expect(response.status()).toBe(200)
  const body = (await response.json()) as { readonly fields: Readonly<Record<string, unknown>> }
  return body.fields
}

/** Create each row, then read back the named formula fields of each, blanks as null. */
const computeRows = async (
  request: ApiRequest,
  table: string,
  rows: readonly Readonly<Record<string, unknown>>[],
  read: readonly string[]
): Promise<readonly Readonly<Record<string, unknown>>[]> => {
  const results: Readonly<Record<string, unknown>>[] = []
  for (const row of rows) {
    const fields = await recordFields(request, table, await createRecord(request, table, row))
    results.push(Object.fromEntries(read.map((name) => [name, fields[name] ?? null])))
  }
  return results
}

/** A number as the API answers it (decimals may arrive as text), blank as null. */
const numberOf = (value: unknown): number | null =>
  value === null || value === undefined ? null : Number(value)

/** A one-table app whose table holds `fields` and is open to every reader. */
const oneTable = (
  name: string,
  table: string,
  fields: readonly Readonly<Record<string, unknown>>[]
) =>
  ({
    name,
    tables: [{ id: 1, name: table, fields, permissions: OPEN }],
  }) as never

/** A formula field, numbered after the plain fields that precede it. */
const formula = (id: number, name: string, text: string, resultType: string) => ({
  id,
  name,
  type: 'formula' as const,
  formula: text,
  resultType,
})

/** A print-shop table with `format` and `length` fields, whose `label` formula is `text` (criterion 264). */
const printApp = (text: string) =>
  oneTable('print-desk', 'print_jobs', [
    { id: 1, name: 'format', type: 'single-line-text' },
    { id: 2, name: 'length', type: 'integer' },
    { id: 3, name: 'copies', type: 'integer' },
    formula(4, 'label', text, 'string'),
  ])

/** The sentence refusing the label formula's call to `name` (criterion 264). */
const callRefusal = (name: string) =>
  `Formula field 'label' of table 'print_jobs' calls ${name}(), which is not a formula function: a formula reads the fields of its own record and calls formula functions.`

/** An invoice table whose net and gross formulas are `net` and `gross` (criterion 265). */
const invoiceApp = (net: string, gross: string) =>
  oneTable('invoice-desk', 'invoices', [
    { id: 1, name: 'amount', type: 'decimal' },
    formula(2, 'net', net, 'decimal'),
    formula(3, 'gross', gross, 'decimal'),
  ])

/**
 * Workshops whose `availability` formula has no field rule of its own and
 * reads a count of registrations, read by `registrationsRead` (criterion 266).
 */
const workshopConfig = (registrationsRead: string) =>
  [
    'name: workshop-desk',
    'auth:',
    '  strategies:',
    '    - type: emailAndPassword',
    'tables:',
    '  - id: 1',
    '    name: workshops',
    '    fields:',
    '      - { id: 1, name: title, type: single-line-text }',
    '      - { id: 2, name: capacity, type: integer }',
    '      - { id: 3, name: registrations, type: relationship, relatedTable: registrations, relationType: one-to-many, foreignKey: workshop }',
    '      - { id: 4, name: registrations_count, type: count, relationshipField: registrations }',
    `      - { id: 5, name: availability, type: formula, resultType: string, formula: "CASE WHEN registrations_count >= capacity THEN 'full' ELSE 'places left' END" }`,
    '    permissions:',
    '      read: all',
    '  - id: 2',
    '    name: registrations',
    '    fields:',
    '      - { id: 1, name: attendee, type: single-line-text }',
    '      - { id: 2, name: workshop, type: relationship, relatedTable: workshops, relationType: many-to-one, displayField: title }',
    '    permissions:',
    `      read: ${registrationsRead}`,
    '',
  ].join('\n')

/** A product table whose `prefix` formula is `text`. */
const productApp = (text: string) =>
  oneTable('product-desk', 'products', [
    { id: 1, name: 'sku', type: 'single-line-text' },
    formula(2, 'prefix', text, 'string'),
  ])

/** A notes table whose `leak` formula is `text`. */
const noteApp = (text: string) =>
  oneTable('note-desk', 'notes', [
    { id: 1, name: 'title', type: 'single-line-text' },
    formula(2, 'leak', text, 'string'),
  ])

/** A task table with an assignee, whose `contact` formula is `text`. */
const taskApp = (text: string) =>
  oneTable('task-desk', 'tasks', [
    { id: 1, name: 'subject', type: 'single-line-text' },
    { id: 2, name: 'assignee', type: 'user' },
    formula(3, 'contact', text, 'string'),
  ])

/**
 * The payroll of criterion 233 (a salary only admins read, an annual total
 * computed from it) and team lines looking up both from another table.
 */
const payrollWithTeams = () =>
  ({
    name: 'payroll-desk',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'employees',
        fields: [
          { id: 1, name: 'full_name', type: 'single-line-text' },
          { id: 2, name: 'salary', type: 'decimal' },
          formula(3, 'annual_salary', 'salary * 12', 'decimal'),
        ],
        permissions: {
          read: 'all',
          create: ['admin'],
          export: ['member', 'admin'],
          fields: [{ field: 'salary', read: ['admin'] }],
        },
      },
      {
        id: 2,
        name: 'team_lines',
        fields: [
          { id: 1, name: 'team', type: 'single-line-text' },
          {
            id: 2,
            name: 'member',
            type: 'relationship',
            relatedTable: 'employees',
            relationType: 'many-to-one',
          },
          {
            id: 3,
            name: 'member_salary',
            type: 'lookup',
            relationshipField: 'member',
            relatedField: 'salary',
          },
          {
            id: 4,
            name: 'member_annual',
            type: 'lookup',
            relationshipField: 'member',
            relatedField: 'annual_salary',
          },
        ],
        permissions: { read: 'all', create: ['admin'] },
      },
    ],
  }) as never

test.describe('US-TABLES-FIELD-TYPES-ADVANCED-FORMULA-LANGUAGE: The formula language of a table', () => {
  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-218: the SQL forms a formula can use compute the same values on PostgreSQL',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: an order table whose formulas use the SQL forms released apps
      // carry today: CASE, CAST and ::, ||, COALESCE, IN, BETWEEN, IS NULL,
      // EXTRACT and integer division
      await startServerWithSchema(
        oneTable('order-desk', 'orders', [
          { id: 1, name: 'reference', type: 'single-line-text' },
          { id: 2, name: 'qty', type: 'integer' },
          { id: 3, name: 'status', type: 'single-line-text' },
          { id: 4, name: 'due_on', type: 'date' },
          formula(5, 'size', "CASE WHEN qty > 10 THEN 'bulk' ELSE 'unit' END", 'string'),
          formula(6, 'line', "CAST(qty AS TEXT) || ' x ' || reference", 'string'),
          formula(7, 'qty_text', 'qty::text', 'string'),
          formula(8, 'shown_status', "COALESCE(status, 'draft')", 'string'),
          formula(9, 'is_open', "status IN ('draft', 'sent')", 'boolean'),
          formula(10, 'is_small', 'qty BETWEEN 1 AND 5', 'boolean'),
          formula(11, 'no_status', 'status IS NULL', 'boolean'),
          formula(12, 'due_year', 'EXTRACT(YEAR FROM due_on)', 'integer'),
          formula(13, 'half', 'qty / 2', 'decimal'),
        ]),
        { databaseEngine: 'postgres' }
      )

      // WHEN: two orders are recorded, one of them with no status
      const computed = await computeRows(
        request,
        'orders',
        [
          { reference: 'ORD-7', qty: 12, status: 'sent', due_on: '2026-03-31' },
          { reference: 'ORD-8', qty: 3, due_on: '2027-01-01' },
        ],
        [
          'size',
          'line',
          'qty_text',
          'shown_status',
          'is_open',
          'is_small',
          'no_status',
          'due_year',
          'half',
        ]
      )

      // THEN: each form computes what it computes today
      expect(
        computed.map((row) => ({
          ...row,
          due_year: numberOf(row.due_year),
          half: numberOf(row.half),
        }))
      ).toEqual([
        {
          size: 'bulk',
          line: '12 x ORD-7',
          qty_text: '12',
          shown_status: 'sent',
          is_open: true,
          is_small: false,
          no_status: false,
          due_year: 2026,
          half: 6,
        },
        {
          size: 'unit',
          line: '3 x ORD-8',
          qty_text: '3',
          shown_status: 'draft',
          is_open: null,
          is_small: true,
          no_status: true,
          due_year: 2027,
          half: 1.5,
        },
      ])
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-219: the portable functions a formula can use compute the same values on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a shipment table whose formulas use the functions that already
      // run on both engines: IF, strpos, LPAD, days_between, add_days, YEAR,
      // GREATEST, ROUND and CONCAT
      const app = oneTable('shipping-desk', 'shipments', [
        { id: 1, name: 'code', type: 'single-line-text' },
        { id: 2, name: 'weight', type: 'decimal' },
        { id: 3, name: 'ordered_on', type: 'date' },
        { id: 4, name: 'delivered_on', type: 'date' },
        formula(5, 'heavy', "IF(weight > 20, 'heavy', 'light')", 'string'),
        formula(6, 'dash_at', "strpos(code, '-')", 'integer'),
        formula(7, 'padded', "LPAD(code, 8, '0')", 'string'),
        formula(8, 'lead_days', 'days_between(delivered_on, ordered_on)', 'integer'),
        formula(9, 'follow_up', 'add_days(delivered_on, 3)', 'date'),
        formula(10, 'year', 'YEAR(ordered_on)', 'integer'),
        formula(11, 'billed', 'ROUND(GREATEST(weight, 1) * 2.5, 1)', 'decimal'),
        formula(12, 'label', "CONCAT(code, ' / ', weight)", 'string'),
      ])

      for (const boot of ENGINE_BOOTS) {
        await startServerWithSchema(app, { ...boot, freshDatabase: true })

        // WHEN: a shipment is recorded on each engine
        const [computed] = await computeRows(
          request,
          'shipments',
          [{ code: 'FR-221', weight: 24.5, ordered_on: '2026-02-26', delivered_on: '2026-03-02' }],
          ['heavy', 'dash_at', 'padded', 'lead_days', 'follow_up', 'year', 'billed', 'label']
        )

        // THEN: every engine gives what both give today
        expect(
          {
            ...computed,
            dash_at: numberOf(computed?.dash_at),
            lead_days: numberOf(computed?.lead_days),
            year: numberOf(computed?.year),
            billed: numberOf(computed?.billed),
            follow_up: String(computed?.follow_up).slice(0, 10),
          },
          boot.databaseEngine
        ).toEqual({
          heavy: 'heavy',
          dash_at: 3,
          padded: '00FR-221',
          lead_days: 4,
          follow_up: '2026-03-05',
          year: 2026,
          billed: 61.3,
          label: 'FR-221 / 24.5',
        })
      }
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-220: a formula over a write-only field is refused at load, naming the field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: an integrations table keeping a client secret write-only, and a
      // formula that would hand a piece of it back
      const app = oneTable('integration-desk', 'integrations', [
        { id: 1, name: 'provider', type: 'single-line-text' },
        { id: 2, name: 'client_secret', type: 'single-line-text', writeOnly: true },
        formula(3, 'secret_hint', 'LEFT(client_secret, 4)', 'string'),
      ])

      // WHEN: the app boots
      // THEN: it is refused, naming the write-only field the formula reads
      const boot = startServerWithSchema(app as never)
      await expect(boot).rejects.toThrow(/client_secret/)
      await expect(boot).rejects.toThrow(/writeOnly|write-only/i)
    }
  )

  test.fixme(
    'APP-TABLES-FIELD-TYPES-FORMULA-221: spreadsheet text, field references in braces, prop() and field(), and the & operator compute on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a contact table whose formulas are written the way Airtable,
      // Jotform, Notion and Baserow write them: double-quoted text, a field
      // named by its label in braces, prop("…"), field('…') and &
      const app = oneTable('contact-book', 'contacts', [
        { id: 1, name: 'first_name', label: 'First Name', type: 'single-line-text' },
        { id: 2, name: 'last_name', label: 'Last Name', type: 'single-line-text' },
        { id: 3, name: 'city', type: 'single-line-text' },
        formula(4, 'full_name', '{First Name} & " " & {Last Name}', 'string'),
        formula(5, 'greeting', '"Hello, " & prop("First Name") & "!"', 'string'),
        formula(6, 'place', 'field(\'city\') & " (" & {city} & ")"', 'string'),
        formula(7, 'quoted', '"She said \\"bonjour\\""', 'string'),
      ])

      for (const boot of ENGINE_BOOTS) {
        await startServerWithSchema(app, { ...boot, freshDatabase: true })

        // WHEN: two contacts are recorded, the second with no city
        const computed = await computeRows(
          request,
          'contacts',
          [
            { first_name: 'Inès', last_name: 'Moreau', city: 'Lyon' },
            { first_name: 'Tom', last_name: 'Baker' },
          ],
          ['full_name', 'greeting', 'place', 'quoted']
        )

        // THEN: & reads a blank as empty text, and every form reads the same field
        expect(computed, boot.databaseEngine).toEqual([
          {
            full_name: 'Inès Moreau',
            greeting: 'Hello, Inès!',
            place: 'Lyon (Lyon)',
            quoted: 'She said "bonjour"',
          },
          {
            full_name: 'Tom Baker',
            greeting: 'Hello, Tom!',
            place: ' ()',
            quoted: 'She said "bonjour"',
          },
        ])
      }
    }
  )

  test.fixme(
    'APP-TABLES-FIELD-TYPES-FORMULA-222: operators bind as documented, power and prefix minus included, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a pricing table whose formulas lean on precedence:
      // power above multiplication, prefix minus above power, & below +,
      // and power associating to the left
      const app = oneTable('pricing-desk', 'quotes', [
        { id: 1, name: 'base', type: 'integer' },
        { id: 2, name: 'rate', type: 'integer' },
        formula(3, 'mixed', 'base + rate * 2 ^ 2', 'decimal'),
        formula(4, 'negated', '-base ^ 2', 'decimal'),
        formula(5, 'chained', '2 ^ 3 ^ 2', 'decimal'),
        formula(6, 'joined', 'base + rate & " EUR"', 'string'),
        formula(7, 'compared', 'base + 1 & "" = "4"', 'boolean'),
      ])

      for (const boot of ENGINE_BOOTS) {
        await startServerWithSchema(app, { ...boot, freshDatabase: true })

        // WHEN: a quote with base 3 and rate 5 is recorded
        const [computed] = await computeRows(
          request,
          'quotes',
          [{ base: 3, rate: 5 }],
          ['mixed', 'negated', 'chained', 'joined', 'compared']
        )

        // THEN: 3 + 5 * 4, (-3)^2, (2^3)^2, "8 EUR" and ("4" = "4")
        expect(
          {
            ...computed,
            mixed: numberOf(computed?.mixed),
            negated: numberOf(computed?.negated),
            chained: numberOf(computed?.chained),
          },
          boot.databaseEngine
        ).toEqual({ mixed: 23, negated: 9, chained: 64, joined: '8 EUR', compared: true })
      }
    }
  )

  test.fixme(
    'APP-TABLES-FIELD-TYPES-FORMULA-223: logical words and symbols, == and <>, and the conditional operator compute on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a support table triaging tickets with every spelling of the
      // logical operators the formula tools write
      const app = oneTable('support-desk', 'tickets', [
        { id: 1, name: 'priority', type: 'integer' },
        { id: 2, name: 'vip', type: 'checkbox' },
        { id: 3, name: 'channel', type: 'single-line-text' },
        formula(4, 'urgent', 'priority >= 3 && !vip == true', 'boolean'),
        formula(5, 'escalate', 'vip or priority == 4', 'boolean'),
        formula(6, 'not_mail', 'channel <> "email" and not vip', 'boolean'),
        formula(7, 'queue', 'vip ? "vip" : priority > 2 ? "fast" : "normal"', 'string'),
      ])

      for (const boot of ENGINE_BOOTS) {
        await startServerWithSchema(app, { ...boot, freshDatabase: true })

        // WHEN: three tickets are recorded
        const computed = await computeRows(
          request,
          'tickets',
          [
            { priority: 4, vip: false, channel: 'phone' },
            { priority: 1, vip: true, channel: 'email' },
            { priority: 3, vip: false, channel: 'email' },
          ],
          ['urgent', 'escalate', 'not_mail', 'queue']
        )

        // THEN: ! binds to vip before == compares, and the conditional nests to the right
        expect(computed, boot.databaseEngine).toEqual([
          { urgent: true, escalate: true, not_mail: true, queue: 'fast' },
          { urgent: false, escalate: true, not_mail: false, queue: 'vip' },
          { urgent: true, escalate: false, not_mail: false, queue: 'fast' },
        ])
      }
    }
  )

  test.fixme(
    'APP-TABLES-FIELD-TYPES-FORMULA-224: a division by zero stores blank and the write succeeds, and ISERROR and IFERROR see it, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a campaign table computing a conversion rate by plain division,
      // and the same rate guarded by IFERROR and tested by ISERROR
      const app = oneTable('campaign-desk', 'campaigns', [
        { id: 1, name: 'visits', type: 'integer' },
        { id: 2, name: 'signups', type: 'integer' },
        formula(3, 'rate', 'signups / visits', 'decimal'),
        formula(4, 'shown_rate', 'IFERROR(signups / visits, 0)', 'decimal'),
        formula(5, 'broken', 'ISERROR(signups / visits)', 'boolean'),
        formula(6, 'guarded', 'IF(visits = 0, -1, signups / visits)', 'decimal'),
      ])

      for (const boot of ENGINE_BOOTS) {
        await startServerWithSchema(app, { ...boot, freshDatabase: true })

        // WHEN: a campaign with visits and one with none are recorded
        const computed = await computeRows(
          request,
          'campaigns',
          [
            { visits: 200, signups: 30 },
            { visits: 0, signups: 0 },
          ],
          ['rate', 'shown_rate', 'broken', 'guarded']
        )

        // THEN: the write succeeds, the plain rate is blank, IFERROR gives 0,
        // ISERROR is true, and IF never evaluates the branch it does not take
        expect(
          computed.map((row) => ({
            rate: numberOf(row.rate),
            shown_rate: numberOf(row.shown_rate),
            broken: row.broken,
            guarded: numberOf(row.guarded),
          })),
          boot.databaseEngine
        ).toEqual([
          { rate: 0.15, shown_rate: 0.15, broken: false, guarded: 0.15 },
          { rate: null, shown_rate: 0, broken: true, guarded: -1 },
        ])
      }
    }
  )

  test.fixme(
    'APP-TABLES-FIELD-TYPES-FORMULA-225: text that is a number counts in arithmetic, a boolean counts as 1 or 0, and any other text stores blank, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: an expense table whose amounts arrive as typed text from a
      // form, with a reimbursable checkbox counted in arithmetic
      const app = oneTable('expense-desk', 'expenses', [
        { id: 1, name: 'amount_text', type: 'single-line-text' },
        { id: 2, name: 'reimbursable', type: 'checkbox' },
        formula(3, 'with_fee', 'amount_text + 2', 'decimal'),
        formula(4, 'owed', 'VALUE(amount_text) * reimbursable', 'decimal'),
        formula(5, 'readable', 'ISERROR(amount_text * 1)', 'boolean'),
      ])

      for (const boot of ENGINE_BOOTS) {
        await startServerWithSchema(app, { ...boot, freshDatabase: true })

        // WHEN: three expenses are recorded, the last with text that is no number
        const computed = await computeRows(
          request,
          'expenses',
          [
            { amount_text: ' 12.5 ', reimbursable: true },
            { amount_text: '40', reimbursable: false },
            { amount_text: 'about ten', reimbursable: true },
          ],
          ['with_fee', 'owed', 'readable']
        )

        // THEN: numbers read as numbers, and the wrong type is blank, never a refused write
        expect(
          computed.map((row) => ({
            with_fee: numberOf(row.with_fee),
            owed: numberOf(row.owed),
            readable: row.readable,
          })),
          boot.databaseEngine
        ).toEqual([
          { with_fee: 14.5, owed: 12.5, readable: false },
          { with_fee: 42, owed: 0, readable: false },
          { with_fee: null, owed: null, readable: true },
        ])
      }
    }
  )

  test.fixme(
    'APP-TABLES-FIELD-TYPES-FORMULA-226: operators keep a blank blank while the aggregate functions skip blanks and & reads a blank as empty text, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a timesheet whose daily hours may be left empty
      const app = oneTable('timesheet', 'weeks', [
        { id: 1, name: 'monday', type: 'decimal' },
        { id: 2, name: 'tuesday', type: 'decimal' },
        { id: 3, name: 'note', type: 'single-line-text' },
        formula(4, 'day_plus', 'monday + tuesday', 'decimal'),
        formula(5, 'day_total', 'SUM(monday, tuesday)', 'decimal'),
        formula(6, 'day_average', 'AVERAGE(monday, tuesday)', 'decimal'),
        formula(7, 'days_counted', 'COUNT(monday, tuesday)', 'integer'),
        formula(8, 'summary', 'day_total & " h " & note', 'string'),
      ])

      for (const boot of ENGINE_BOOTS) {
        await startServerWithSchema(app, { ...boot, freshDatabase: true })

        // WHEN: a week with Tuesday and the note left empty is recorded
        const [computed] = await computeRows(
          request,
          'weeks',
          [{ monday: 7.5 }],
          ['day_plus', 'day_total', 'day_average', 'days_counted', 'summary']
        )

        // THEN: + is blank, SUM and AVERAGE skip the blank, COUNT counts one number
        expect(
          {
            plus: numberOf(computed?.day_plus),
            total: numberOf(computed?.day_total),
            average: numberOf(computed?.day_average),
            counted: numberOf(computed?.days_counted),
            summary: computed?.summary,
          },
          boot.databaseEngine
        ).toEqual({ plus: null, total: 7.5, average: 7.5, counted: 1, summary: '7.5 h ' })
      }
    }
  )

  test.fixme(
    'APP-TABLES-FIELD-TYPES-FORMULA-227: a function the catalogue does not list is refused at load, naming it and the nearest catalogue spelling',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a contact table whose formula misspells UPPER
      const app = oneTable('contact-book', 'contacts', [
        { id: 1, name: 'city', type: 'single-line-text' },
        formula(2, 'label', 'UPPERCASE(city)', 'string'),
      ])

      for (const boot of ENGINE_BOOTS) {
        // WHEN: the app boots on each engine
        const refused = startServerWithSchema(app, { ...boot, freshDatabase: true })

        // THEN: the refusal is the same sentence on both, before any SQL runs
        await expect(refused, boot.databaseEngine).rejects.toThrow(
          "Formula field 'label' of table 'contacts' calls UPPERCASE(), which is not a formula function. Did you mean UPPER()?"
        )
      }
    }
  )

  test.fixme(
    'APP-TABLES-FIELD-TYPES-FORMULA-228: a call with the wrong number of arguments, or a literal of the wrong type, is refused at load with the function and what it takes',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a product table whose formulas call LEFT with nothing and
      // ROUND on a text literal

      // WHEN: each app boots
      // THEN: each is refused with the arity or the type the function takes
      await expect(startServerWithSchema(productApp('LEFT()'))).rejects.toThrow(
        "Formula field 'prefix' of table 'products' calls LEFT() with 0 arguments; LEFT() takes 1 or 2."
      )
      await expect(
        startServerWithSchema(productApp("ROUND('ten', 2)"), { freshDatabase: true })
      ).rejects.toThrow(
        "Formula field 'prefix' of table 'products' gives ROUND() a text where it takes a number."
      )
    }
  )

  test.fixme(
    'APP-TABLES-FIELD-TYPES-FORMULA-229: SQL outside the language is refused at load on both engines: a SELECT, a qualified name, a statement separator, a comment and a database function',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a notes table whose formula text reaches for SQL a formula has
      // no business running
      const attempts = [
        ['(SELECT title FROM notes LIMIT 1)', 'SELECT'],
        ['notes.title', 'notes.title'],
        ['title; DROP TABLE notes', ';'],
        ['title -- trailing', '--'],
        ["pg_read_file('/etc/hosts')", 'pg_read_file'],
      ] as const

      for (const boot of ENGINE_BOOTS) {
        for (const [text, token] of attempts) {
          // WHEN: the app boots
          const refused = startServerWithSchema(noteApp(text), { ...boot, freshDatabase: true })

          // THEN: it is refused at load, naming what a formula cannot use
          const sentence =
            token === 'pg_read_file'
              ? "Formula field 'leak' of table 'notes' calls pg_read_file(), which is not a formula function."
              : `Formula field 'leak' of table 'notes' uses ${token}, which a formula cannot use: a formula reads the fields of its own record and calls formula functions.`
          await expect(refused, `${boot.databaseEngine}: ${text}`).rejects.toThrow(sentence)
        }
      }
    }
  )

  test.fixme(
    'APP-TABLES-FIELD-TYPES-FORMULA-230: a formula over 8192 characters, nested over 64 levels or reading over 100 fields is refused at load, naming the limit',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a survey table with 101 score fields, and three formulas each
      // past one ceiling
      const scores = Array.from({ length: 101 }, (_, index) => ({
        id: index + 1,
        name: `q${index + 1}`,
        type: 'integer' as const,
      }))
      const appWith = (text: string) =>
        oneTable('survey-desk', 'answers', [...scores, formula(200, 'score', text, 'integer')])

      const tooLong = `q1 + LEN("${'survey '.repeat(1200)}")`
      const tooDeep = `${'ABS('.repeat(65)}q1${')'.repeat(65)}`
      const tooWide = `SUM(${scores.map((field) => field.name).join(', ')})`

      // WHEN: each app boots
      // THEN: each refusal names the formula, its measure and the ceiling
      await expect(startServerWithSchema(appWith(tooLong))).rejects.toThrow(
        `Formula field 'score' of table 'answers' is ${tooLong.length} characters long; a formula holds at most 8192.`
      )
      await expect(
        startServerWithSchema(appWith(tooDeep), { freshDatabase: true })
      ).rejects.toThrow(
        "Formula field 'score' of table 'answers' nests 65 levels deep; a formula nests at most 64."
      )
      await expect(
        startServerWithSchema(appWith(tooWide), { freshDatabase: true })
      ).rejects.toThrow(
        "Formula field 'score' of table 'answers' reads 101 fields; a formula reads at most 100."
      )
    }
  )

  test.fixme(
    'APP-TABLES-FIELD-TYPES-FORMULA-231: formulas that read each other in a circle are refused at load, naming the circle',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a ledger whose net reads the tax, whose tax reads the gross,
      // and whose gross reads the net back
      const app = oneTable('ledger-desk', 'ledger', [
        { id: 1, name: 'amount', type: 'decimal' },
        formula(2, 'net', 'gross - tax', 'decimal'),
        formula(3, 'tax', 'gross * 0.2', 'decimal'),
        formula(4, 'gross', 'net + amount', 'decimal'),
      ])

      // WHEN: the app boots
      // THEN: the refusal names the circle in reading order
      await expect(startServerWithSchema(app)).rejects.toThrow(
        "Formula fields of table 'ledger' read each other in a circle: net → gross → net. Remove one of these references."
      )
    }
  )

  test.fixme(
    'APP-TABLES-FIELD-TYPES-FORMULA-232: a result past its size limit stores blank, and a pattern a formula cannot run is refused at load',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a banner table repeating a motif as many times as asked
      const app = oneTable('banner-desk', 'banners', [
        { id: 1, name: 'motif', type: 'single-line-text' },
        { id: 2, name: 'times', type: 'integer' },
        formula(3, 'strip', 'REPT(motif, times)', 'string'),
        formula(4, 'too_long', 'ISERROR(REPT(motif, times))', 'boolean'),
      ])

      for (const boot of ENGINE_BOOTS) {
        await startServerWithSchema(app, { ...boot, freshDatabase: true })

        // WHEN: a modest banner and one of 40,000 characters are recorded
        const computed = await computeRows(
          request,
          'banners',
          [
            { motif: '-*', times: 3 },
            { motif: '-*', times: 20_000 },
          ],
          ['strip', 'too_long']
        )

        // THEN: the text over 32 KB is blank, and the write still succeeds
        expect(computed, boot.databaseEngine).toEqual([
          { strip: '-*-*-*', too_long: false },
          { strip: null, too_long: true },
        ])
      }

      // AND: a pattern with a back-reference is refused at load
      const backReference = oneTable('banner-desk', 'banners', [
        { id: 1, name: 'motif', type: 'single-line-text' },
        formula(2, 'doubled', "REGEX_MATCH(motif, '(a+)\\1')", 'boolean'),
      ])
      await expect(startServerWithSchema(backReference, { freshDatabase: true })).rejects.toThrow(
        "Formula field 'doubled' of table 'banners' gives REGEX_MATCH() a pattern a formula cannot run: back-references, look-around, nested quantifiers, a repeated alternation and two unbounded repeats with nothing required between them are not allowed, and a pattern holds at most 256 characters."
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-233: a formula over a field a reader may not read is left out for that reader, and filtering on it answers as on that field',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: an employee table whose salary only admins read, and an annual
      // total computed from it with no field rule of its own
      await startServerWithSchema({
        name: 'payroll-desk',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'employees',
            fields: [
              { id: 1, name: 'full_name', type: 'single-line-text' },
              { id: 2, name: 'salary', type: 'decimal' },
              formula(3, 'annual_salary', 'salary * 12', 'decimal'),
              formula(4, 'name_length', 'LENGTH(full_name)', 'integer'),
            ],
            permissions: {
              read: 'all',
              create: ['admin'],
              fields: [{ field: 'salary', read: ['admin'] }],
            },
          },
        ],
      })
      await createAuthenticatedAdmin({ email: 'hr@payroll.example' })
      await createRecord(request as ApiRequest, 'employees', {
        full_name: 'Alice Martin',
        salary: 4200,
      })
      await signOut()

      // WHEN: a member reads the employees, and filters on each hidden column
      await createAuthenticatedMember({ email: 'staff@payroll.example' })
      const listed = await request.get('/api/tables/employees/records')
      const byFormula = await request.get(
        `/api/tables/employees/records?filter=${encodeURIComponent(JSON.stringify({ and: [{ field: 'annual_salary', operator: 'greaterThan', value: 50_000 }] }))}`
      )
      const bySalary = await request.get(
        `/api/tables/employees/records?filter=${encodeURIComponent(JSON.stringify({ and: [{ field: 'salary', operator: 'greaterThan', value: 4000 }] }))}`
      )

      // THEN: the total is left out exactly as the salary is, while a formula
      // over readable fields stays
      expect(listed.status()).toBe(200)
      const [record] = ((await listed.json()) as { records: { fields: Record<string, unknown> }[] })
        .records
      expect(record?.fields).not.toHaveProperty('salary')
      expect(record?.fields).not.toHaveProperty('annual_salary')
      expect(record?.fields).toHaveProperty('name_length', 12)
      expect(byFormula.status()).toBe(bySalary.status())
      if (byFormula.status() === 200) {
        expect(await byFormula.json()).toEqual(await bySalary.json())
      }

      // AND: an admin still reads the total
      await signOut()
      await createAuthenticatedAdmin({ email: 'lead@payroll.example' })
      const adminView = (await (await request.get('/api/tables/employees/records')).json()) as {
        records: { fields: Record<string, unknown> }[]
      }
      expect(numberOf(adminView.records[0]?.fields.annual_salary)).toBe(50_400)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-234: sovrium validate names a formula whose own grant admits readers a plain field it reads leaves it out for',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: a payroll config granting its annual total to every reader,
      // computed from a salary only admins read
      const configPath = await createTempConfigFile(
        [
          'name: payroll-desk',
          'auth:',
          '  strategies:',
          '    - type: emailAndPassword',
          'tables:',
          '  - id: 1',
          '    name: employees',
          '    fields:',
          '      - { id: 1, name: full_name, type: single-line-text }',
          '      - { id: 2, name: salary, type: decimal }',
          '      - { id: 3, name: annual_salary, type: formula, resultType: decimal, formula: "salary * 12" }',
          '    permissions:',
          '      read: all',
          '      fields:',
          '        - { field: salary, read: [admin] }',
          '        - { field: annual_salary, read: all }',
          '',
        ].join('\n'),
        'yaml'
      )

      try {
        // WHEN: the config is validated
        const result = await captureCliCommand('validate', [configPath])

        // THEN: it passes, and a notice on stderr names the formula, the input and who loses it
        expect(result.exitCode).toBe(0)
        const notice = result.stderr
          .split('\n')
          .filter((line) => line.includes('annual_salary'))
          .join('\n')
        expect(notice).toContain('salary')
        expect(notice).toMatch(/visitor|member|viewer/)
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test.fixme(
    'APP-TABLES-FIELD-TYPES-FORMULA-235: sovrium validate gives each formula that can meet an error its notice, and none to a guarded one',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: a campaign config with a plain rate and a guarded one
      const configPath = await createTempConfigFile(
        [
          'name: campaign-desk',
          'tables:',
          '  - id: 1',
          '    name: campaigns',
          '    fields:',
          '      - { id: 1, name: visits, type: integer }',
          '      - { id: 2, name: signups, type: integer }',
          '      - { id: 3, name: rate, type: formula, resultType: decimal, formula: "signups / visits" }',
          '      - { id: 4, name: safe_rate, type: formula, resultType: decimal, formula: "IFERROR(signups / visits, 0)" }',
          '',
        ].join('\n'),
        'yaml'
      )

      try {
        // WHEN: the config is validated
        const result = await captureCliCommand('validate', [configPath])

        // THEN: the plain rate carries the notice, the guarded one none
        expect(result.exitCode).toBe(0)
        expect(result.stderr).toContain(
          "Formula field 'rate' of table 'campaigns' answers blank where its formula meets an error (a division by zero); IFERROR() gives another value instead."
        )
        expect(result.stderr).not.toContain("Formula field 'safe_rate'")
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test.fixme(
    "APP-TABLES-FIELD-TYPES-FORMULA-267: sovrium validate refuses a formula whose value changes from one read to the next (CURRENT_TIME, age() of one argument, a cast of 'today'), naming the field and the function",
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: a clinic rota whose formulas read the clock: the time a shift is
      // logged, a nurse's tenure, and the days until a shift starts
      const configPath = await createTempConfigFile(
        [
          'name: clinic-rota',
          'tables:',
          '  - id: 1',
          '    name: shifts',
          '    fields:',
          '      - { id: 1, name: nurse, type: single-line-text }',
          '      - { id: 2, name: starts_on, type: date }',
          '      - { id: 3, name: logged_at, type: formula, resultType: string, formula: "CURRENT_TIME" }',
          '      - { id: 4, name: tenure, type: formula, resultType: string, formula: "age(created_at)" }',
          `      - { id: 5, name: days_until, type: formula, resultType: integer, formula: "starts_on - CAST('today' AS date)" }`,
          '    permissions: { read: all }',
          '',
        ].join('\n'),
        'yaml'
      )

      try {
        // WHEN: the config is validated
        const result = await captureCliCommand('validate', [configPath])

        // THEN: it is refused before any database is touched, one finding per formula
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('3 problems')

        // AND: each finding names the field and the function that reads the clock
        const findingOf = (field: string) =>
          result.stderr
            .split('\n')
            .filter((line) => line.includes(`'${field}'`))
            .join('\n')
        expect(findingOf('logged_at')).toContain('CURRENT_TIME')
        expect(findingOf('tenure')).toContain('age(')
        expect(findingOf('days_until')).toContain("'today'")
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test.fixme(
    'APP-TABLES-FIELD-TYPES-FORMULA-236: on SQLite, a formula needing an engine function is kept in a plain column that an outside SQLite client reads and copies',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: an SQLite app whose formula extracts a postcode with a regular
      // expression, a function SQLite does not provide
      const directory = await mkdtemp(join(tmpdir(), 'sovrium-formula-file-'))
      const databaseFile = join(directory, 'app.db')
      try {
        await startServerWithSchema(
          oneTable('address-book', 'addresses', [
            { id: 1, name: 'line', type: 'single-line-text' },
            formula(2, 'postcode', "REGEX_EXTRACT(line, '[0-9]{5}')", 'string'),
          ]),
          { databaseEngine: 'sqlite', mode: 'spawn', sqlitePath: databaseFile }
        )

        // WHEN: an address is written through the engine
        const id = await createRecord(request as ApiRequest, 'addresses', {
          line: '12 rue des Parapluies Bavards, 69003 Lyon',
        })
        expect((await recordFields(request as ApiRequest, 'addresses', id)).postcode).toBe('69003')

        // AND: an outside SQLite client, which registers no function, opens the file
        const outside = new Database(databaseFile)
        try {
          // THEN: SELECT * reads the value the engine wrote
          const rows = outside.query('SELECT * FROM addresses').all() as Record<string, unknown>[]
          expect(rows.map((row) => row.postcode)).toEqual(['69003'])

          // AND: the file passes its integrity check and copies while live
          expect(outside.query('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' })
          outside.run(`VACUUM INTO '${join(directory, 'copy.db')}'`)

          // AND: a row the outside client writes has no postcode until the
          // engine writes it again
          outside.run(
            "INSERT INTO addresses (line) VALUES ('3 quai des Girafes Bleues, 75007 Paris')"
          )
          const written = outside
            .query("SELECT postcode FROM addresses WHERE line LIKE '3 quai%'")
            .get() as { postcode: unknown }
          expect(written.postcode).toBeNull()
        } finally {
          outside.close()
        }
      } finally {
        await rm(directory, { recursive: true, force: true })
      }
    }
  )

  test.fixme(
    'APP-TABLES-FIELD-TYPES-FORMULA-237: the manual says that a value another tool writes into a SQLite file stays stale until the engine writes the row again',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: the manual shipped in the binary
      // WHEN: the formula field article is read
      const article = await captureCliCommand('docs', ['fields/formula-fields'])

      // THEN: it states the rule in plain words
      expect(article.exitCode).toBe(0)
      expect(article.stdout).toContain(
        'A row that another tool writes into the SQLite file keeps the formula value the engine last wrote, or none for a new row, until the engine writes that row again.'
      )
    }
  )

  test.fixme(
    'APP-TABLES-FIELD-TYPES-FORMULA-238: TODAY() and NOW() over plain fields hold the time of the row’s save on both engines, as CURRENT_DATE does, and validate names them',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a task table stamping the day and instant a task was saved
      const app = oneTable('task-desk', 'tasks', [
        { id: 1, name: 'subject', type: 'single-line-text' },
        formula(2, 'saved_on', 'TODAY()', 'date'),
        formula(3, 'saved_at', 'NOW()', 'datetime'),
        formula(4, 'legacy_on', 'CURRENT_DATE', 'date'),
      ])

      for (const boot of ENGINE_BOOTS) {
        await startServerWithSchema(app, { ...boot, freshDatabase: true })

        // WHEN: a task is recorded
        const before = Date.now()
        const [computed] = await computeRows(
          request,
          'tasks',
          [{ subject: 'Call the bank' }],
          ['saved_on', 'saved_at', 'legacy_on']
        )
        const after = Date.now()

        // THEN: the day is today's UTC day, the instant lies within the write,
        // and TODAY() agrees with CURRENT_DATE
        const today = new Date(before).toISOString().slice(0, 10)
        expect(String(computed?.saved_on).slice(0, 10), boot.databaseEngine).toBe(today)
        expect(String(computed?.legacy_on).slice(0, 10), boot.databaseEngine).toBe(today)
        const savedAt = Date.parse(String(computed?.saved_at))
        expect(savedAt, boot.databaseEngine).toBeGreaterThanOrEqual(before - 1000)
        expect(savedAt, boot.databaseEngine).toBeLessThanOrEqual(after + 1000)
      }

      // AND: validate names both formulas as held at save
      const configPath = await createTempConfigFile(
        [
          'name: task-desk',
          'tables:',
          '  - id: 1',
          '    name: tasks',
          '    fields:',
          '      - { id: 1, name: subject, type: single-line-text }',
          '      - { id: 2, name: saved_on, type: formula, resultType: date, formula: "TODAY()" }',
          '      - { id: 3, name: saved_at, type: formula, resultType: datetime, formula: "NOW()" }',
          '',
        ].join('\n'),
        'yaml'
      )
      try {
        const result = await captureCliCommand('validate', [configPath])
        expect(result.exitCode).toBe(0)
        expect(result.stderr).toContain('saved_on')
        expect(result.stderr).toContain('saved_at')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test.fixme(
    'APP-TABLES-FIELD-TYPES-FORMULA-239: dates are computed in UTC, a time zone is only an argument, and an unknown zone is refused at load',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a booking table showing each start in Paris and in Tokyo
      const app = oneTable('booking-desk', 'bookings', [
        { id: 1, name: 'starts_at', type: 'datetime' },
        formula(2, 'utc_day', "DATETIME_FORMAT(starts_at, 'YYYY-MM-DD HH:mm')", 'string'),
        formula(
          3,
          'paris',
          "DATETIME_FORMAT(SET_TIMEZONE(starts_at, 'Europe/Paris'), 'YYYY-MM-DD HH:mm')",
          'string'
        ),
        formula(
          4,
          'tokyo',
          "DATETIME_FORMAT_TZ(starts_at, 'YYYY-MM-DD HH:mm', 'Asia/Tokyo')",
          'string'
        ),
      ])

      for (const boot of ENGINE_BOOTS) {
        await startServerWithSchema(app, { ...boot, freshDatabase: true })

        // WHEN: a booking at 23:30 UTC on the night summer time ends in Paris is recorded
        const [computed] = await computeRows(
          request,
          'bookings',
          [{ starts_at: '2026-10-24T23:30:00.000Z' }],
          ['utc_day', 'paris', 'tokyo']
        )

        // THEN: UTC unless a zone is named, each zone with its own rules that night
        expect(computed, boot.databaseEngine).toEqual({
          utc_day: '2026-10-24 23:30',
          paris: '2026-10-25 01:30',
          tokyo: '2026-10-25 08:30',
        })
      }

      // AND: a zone that is not an IANA name is refused at load
      const marsBase = oneTable('booking-desk', 'bookings', [
        { id: 1, name: 'starts_at', type: 'datetime' },
        formula(2, 'local', "SET_TIMEZONE(starts_at, 'Mars/Base')", 'datetime'),
      ])
      await expect(startServerWithSchema(marsBase, { freshDatabase: true })).rejects.toThrow(
        "Formula field 'local' of table 'bookings' asks for the time zone 'Mars/Base', which is not an IANA time zone."
      )
    }
  )

  test.fixme(
    'APP-TABLES-FIELD-TYPES-FORMULA-240: a locale is only an argument naming month and weekday names, and a locale formulas do not know is refused at load',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: an events table spelling each date in French and in German
      const app = oneTable('event-desk', 'events', [
        { id: 1, name: 'held_on', type: 'date' },
        formula(
          2,
          'french',
          "DATETIME_FORMAT(SET_LOCALE(held_on, 'fr'), 'dddd D MMMM YYYY')",
          'string'
        ),
        formula(3, 'german', "DATETIME_FORMAT(held_on, 'D. MMMM', 'de')", 'string'),
        formula(4, 'plain', "DATETIME_FORMAT(held_on, 'dddd D MMMM')", 'string'),
      ])

      for (const boot of ENGINE_BOOTS) {
        await startServerWithSchema(app, { ...boot, freshDatabase: true })

        // WHEN: an event on 2 March 2026 is recorded
        const [computed] = await computeRows(
          request,
          'events',
          [{ held_on: '2026-03-02' }],
          ['french', 'german', 'plain']
        )

        // THEN: each locale names the day and month, English when none is given
        expect(computed, boot.databaseEngine).toEqual({
          french: 'lundi 2 mars 2026',
          german: '2. März',
          plain: 'Monday 2 March',
        })
      }

      // AND: a locale the engine does not translate into is refused at load
      const klingon = oneTable('event-desk', 'events', [
        { id: 1, name: 'held_on', type: 'date' },
        formula(2, 'spelled', "DATETIME_FORMAT(held_on, 'MMMM', 'tlh')", 'string'),
      ])
      await expect(startServerWithSchema(klingon, { freshDatabase: true })).rejects.toThrow(
        "Formula field 'spelled' of table 'events' asks for the locale 'tlh', which formulas do not know; the locales are de, en, es, fr, it, nl and pt."
      )
    }
  )

  test.fixme(
    'APP-TABLES-FIELD-TYPES-FORMULA-241: LOOKUP reads a field through a relationship of the record as a list, totals and joins it, and is left out for a reader who may not read the related table',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
    }) => {
      // GIVEN: a project table summing and listing its invoices through the
      // relationship, invoices being readable by admins only
      await startServerWithSchema({
        name: 'agency-desk',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'projects',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              {
                id: 2,
                name: 'invoices',
                type: 'relationship',
                relatedTable: 'invoices',
                relationType: 'one-to-many',
                foreignKey: 'project',
              },
              formula(3, 'billed', "SUM(LOOKUP(invoices, 'amount'))", 'decimal'),
              formula(4, 'numbers', "ARRAYJOIN(LOOKUP(invoices, 'number'), ', ')", 'string'),
              formula(5, 'title_caps', 'UPPER(title)', 'string'),
            ],
            permissions: { read: 'all', create: ['admin'] },
          },
          {
            id: 2,
            name: 'invoices',
            fields: [
              { id: 1, name: 'number', type: 'single-line-text' },
              { id: 2, name: 'amount', type: 'decimal' },
              {
                id: 3,
                name: 'project',
                type: 'relationship',
                relatedTable: 'projects',
                relationType: 'many-to-one',
              },
            ],
            permissions: { read: ['admin'], create: ['admin'] },
          },
        ],
      })
      await createAuthenticatedAdmin({ email: 'owner@agency.example' })
      const project = await createRecord(request as ApiRequest, 'projects', { title: 'Rebrand' })
      await createRecord(request as ApiRequest, 'invoices', {
        number: 'F-101',
        amount: 1200,
        project,
      })
      await createRecord(request as ApiRequest, 'invoices', {
        number: 'F-102',
        amount: 800.5,
        project,
      })

      // WHEN: the admin reads the project
      const ownView = await recordFields(request as ApiRequest, 'projects', project)

      // THEN: the list is totalled and joined
      expect(numberOf(ownView.billed)).toBe(2000.5)
      expect(String(ownView.numbers).split(', ').sort()).toEqual(['F-101', 'F-102'])

      // AND: a member, who may not read invoices, is left without both
      await signOut()
      await createAuthenticatedMember({ email: 'designer@agency.example' })
      const memberView = await recordFields(request as ApiRequest, 'projects', project)
      expect(memberView).toHaveProperty('title_caps', 'REBRAND')
      expect(memberView).not.toHaveProperty('billed')
      expect(memberView).not.toHaveProperty('numbers')
    }
  )

  test.fixme(
    'APP-TABLES-FIELD-TYPES-FORMULA-242: map, filter, some, every and find read each element of a list as current, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a recipe table whose tags are a multi-select, read element by element
      const app = oneTable('recipe-box', 'recipes', [
        {
          id: 1,
          name: 'tags',
          type: 'multi-select',
          options: ['vegan', 'quick', 'spicy', 'gluten-free'],
        },
        formula(2, 'shouted', 'ARRAYJOIN(map(tags, UPPER(current)), "/")', 'string'),
        formula(3, 'short_tags', 'ARRAYJOIN(filter(tags, LEN(current) <= 5), "/")', 'string'),
        formula(4, 'any_spicy', 'some(tags, current = "spicy")', 'boolean'),
        formula(5, 'all_short', 'every(tags, LEN(current) < 12)', 'boolean'),
        formula(6, 'first_g', 'find(tags, LEFT(current, 1) = "g")', 'string'),
        formula(7, 'method_form', 'tags.filter(current != "quick").length()', 'integer'),
      ])

      for (const boot of ENGINE_BOOTS) {
        await startServerWithSchema(app, { ...boot, freshDatabase: true })

        // WHEN: a recipe tagged vegan, quick and gluten-free is recorded
        const [computed] = await computeRows(
          request,
          'recipes',
          [{ tags: ['vegan', 'quick', 'gluten-free'] }],
          ['shouted', 'short_tags', 'any_spicy', 'all_short', 'first_g', 'method_form']
        )

        // THEN: each list function reads every element in order
        expect(
          { ...computed, method_form: numberOf(computed?.method_form) },
          boot.databaseEngine
        ).toEqual({
          shouted: 'VEGAN/QUICK/GLUTEN-FREE',
          short_tags: 'vegan/quick',
          any_spicy: false,
          all_short: true,
          first_g: 'gluten-free',
          method_form: 2,
        })
      }
    }
  )

  test.fixme(
    'APP-TABLES-FIELD-TYPES-FORMULA-243: the method form x.f() and let name a value once and compute on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: an order-line table written the way Notion writes formulas
      const app = oneTable('order-lines', 'lines', [
        { id: 1, name: 'product', type: 'single-line-text' },
        { id: 2, name: 'qty', type: 'integer' },
        { id: 3, name: 'unit_price', type: 'decimal' },
        formula(4, 'code', 'product.trim().upper().left(3)', 'string'),
        formula(5, 'gross', 'let(net, qty * unit_price, (net * 1.2).round(2))', 'decimal'),
        formula(
          6,
          'band',
          'lets(net, qty * unit_price, vat, net * 0.2, net + vat > 100 ? "large" : "small")',
          'string'
        ),
      ])

      for (const boot of ENGINE_BOOTS) {
        await startServerWithSchema(app, { ...boot, freshDatabase: true })

        // WHEN: a line of 7 notebooks at 12.35 is recorded
        const [computed] = await computeRows(
          request,
          'lines',
          [{ product: '  notebook A5 ', qty: 7, unit_price: 12.35 }],
          ['code', 'gross', 'band']
        )

        // THEN: the chain reads left to right and each name is computed once
        expect({ ...computed, gross: numberOf(computed?.gross) }, boot.databaseEngine).toEqual({
          code: 'NOT',
          gross: 103.74,
          band: 'large',
        })
      }
    }
  )

  test.fixme(
    'APP-TABLES-FIELD-TYPES-FORMULA-244: RAND and RANDBETWEEN are drawn once when a row is created and kept through every update',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a raffle table drawing a ticket number for each entry
      const app = oneTable('raffle-desk', 'entries', [
        { id: 1, name: 'entrant', type: 'single-line-text' },
        formula(2, 'ticket', 'RANDBETWEEN(1000, 9999)', 'integer'),
        formula(3, 'weight', 'RAND()', 'decimal'),
      ])

      for (const boot of ENGINE_BOOTS) {
        await startServerWithSchema(app, { ...boot, freshDatabase: true })

        // WHEN: twenty entries are recorded, and one is then renamed
        const tickets: number[] = []
        const ids: number[] = []
        for (let entry = 1; entry <= 20; entry++) {
          const id = await createRecord(request as ApiRequest, 'entries', {
            entrant: `Entrant ${entry}`,
          })
          ids.push(id)
          const fields = await recordFields(request as ApiRequest, 'entries', id)
          const ticket = numberOf(fields.ticket) ?? Number.NaN
          const weight = numberOf(fields.weight) ?? Number.NaN
          expect(ticket, boot.databaseEngine).toBeGreaterThanOrEqual(1000)
          expect(ticket, boot.databaseEngine).toBeLessThanOrEqual(9999)
          expect(Number.isInteger(ticket), boot.databaseEngine).toBe(true)
          expect(weight, boot.databaseEngine).toBeGreaterThanOrEqual(0)
          expect(weight, boot.databaseEngine).toBeLessThan(1)
          tickets.push(ticket)
        }
        const firstId = ids[0] ?? 0
        const before = await recordFields(request as ApiRequest, 'entries', firstId)
        const renamed = await request.patch(`/api/tables/entries/records/${firstId}`, {
          data: { entrant: 'Entrant one, renamed' },
        })
        expect(renamed.status()).toBe(200)
        const after = await recordFields(request as ApiRequest, 'entries', firstId)

        // THEN: the draws differ between rows and never move on update
        expect(new Set(tickets).size, boot.databaseEngine).toBeGreaterThan(1)
        expect(after.ticket, boot.databaseEngine).toEqual(before.ticket)
        expect(after.weight, boot.databaseEngine).toEqual(before.weight)
      }
    }
  )

  test.fixme(
    'APP-TABLES-FIELD-TYPES-FORMULA-245: ONUPDATE and LAST_MODIFIED_TIME over named fields keep their value until one of those fields changes',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a deal table stamping when its stage last moved, and keeping
      // the amount it had when the stage last moved
      const app = oneTable('deal-desk', 'deals', [
        { id: 1, name: 'stage', type: 'single-line-text' },
        { id: 2, name: 'amount', type: 'decimal' },
        { id: 3, name: 'notes', type: 'single-line-text' },
        formula(4, 'stage_moved_at', 'LAST_MODIFIED_TIME(stage)', 'datetime'),
        formula(5, 'amount_at_move', 'ONUPDATE(amount, stage)', 'decimal'),
      ])

      for (const boot of ENGINE_BOOTS) {
        await startServerWithSchema(app, { ...boot, freshDatabase: true })
        const id = await createRecord(request as ApiRequest, 'deals', {
          stage: 'lead',
          amount: 5000,
          notes: 'first call',
        })
        const created = await recordFields(request as ApiRequest, 'deals', id)

        // WHEN: the notes and the amount change, but not the stage
        await new Promise((resolve) => setTimeout(resolve, 1100))
        await request.patch(`/api/tables/deals/records/${id}`, {
          data: { notes: 'second call', amount: 6500 },
        })
        const untouched = await recordFields(request as ApiRequest, 'deals', id)

        // THEN: both keep the values of the stage's last move
        expect(untouched.stage_moved_at, boot.databaseEngine).toEqual(created.stage_moved_at)
        expect(numberOf(untouched.amount_at_move), boot.databaseEngine).toBe(5000)

        // WHEN: the stage moves
        await request.patch(`/api/tables/deals/records/${id}`, { data: { stage: 'proposal' } })
        const moved = await recordFields(request as ApiRequest, 'deals', id)

        // THEN: the time moves forward and the amount is taken again
        expect(Date.parse(String(moved.stage_moved_at)), boot.databaseEngine).toBeGreaterThan(
          Date.parse(String(created.stage_moved_at))
        )
        expect(numberOf(moved.amount_at_move), boot.databaseEngine).toBe(6500)
      }
    }
  )

  test.fixme(
    'APP-TABLES-FIELD-TYPES-FORMULA-246: a cell reference, current outside a list function and EMAIL() are refused at load, each naming why',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a task table with an assignee, and three formulas that reach
      // for what a table formula does not read

      // WHEN: each app boots
      // THEN: each is refused with its own sentence
      await expect(startServerWithSchema(taskApp('B2 & subject'))).rejects.toThrow(
        "Formula field 'contact' of table 'tasks' reads B2, a cell reference; a table formula reads fields by name."
      )
      await expect(
        startServerWithSchema(taskApp('UPPER(current)'), { freshDatabase: true })
      ).rejects.toThrow(
        "Formula field 'contact' of table 'tasks' uses current outside a list function; current is the element a list function reads."
      )
      await expect(
        startServerWithSchema(taskApp('EMAIL(assignee)'), { freshDatabase: true })
      ).rejects.toThrow(
        "Formula field 'contact' of table 'tasks' calls EMAIL(), which a formula cannot use: a member's address is shown by the user field itself."
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-259: a formula naming a write-only field in double quotes is refused at load as the bare name is, naming the field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: an integration table whose client secret is write-only, and a
      // hint formula naming it in double quotes rather than bare
      const app = oneTable('integration-desk', 'integrations', [
        { id: 1, name: 'provider', type: 'single-line-text' },
        { id: 2, name: 'client_secret', type: 'single-line-text', writeOnly: true },
        formula(3, 'secret_hint', 'LEFT("client_secret", 4)', 'string'),
      ])

      // WHEN: the app boots
      const refused = startServerWithSchema(app, { freshDatabase: true })

      // THEN: it is refused at load naming the write-only field, as
      // LEFT(client_secret, 4) is (criterion 220)
      await expect(refused).rejects.toThrow(/client_secret/)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-260: a formula naming in double quotes a lookup of a field a reader may not read is left out for her as the bare name is',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: employees whose salary only admins read, and staffing lines
      // that look the salary up and compute a cost from it, once with the
      // lookup named bare and once in double quotes
      await startServerWithSchema({
        name: 'staffing-desk',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'employees',
            fields: [
              { id: 1, name: 'full_name', type: 'single-line-text' },
              { id: 2, name: 'salary', type: 'decimal' },
            ],
            permissions: {
              read: 'all',
              create: ['admin'],
              fields: [{ field: 'salary', read: ['admin'] }],
            },
          },
          {
            id: 2,
            name: 'staffing',
            fields: [
              { id: 1, name: 'mission', type: 'single-line-text' },
              {
                id: 2,
                name: 'employee',
                type: 'relationship',
                relatedTable: 'employees',
                relationType: 'many-to-one',
              },
              {
                id: 3,
                name: 'employee_salary',
                type: 'lookup',
                relationshipField: 'employee',
                relatedField: 'salary',
              },
              formula(4, 'cost_bare', 'employee_salary + 0', 'decimal'),
              formula(5, 'cost_quoted', '"employee_salary" + 0', 'decimal'),
            ],
            permissions: { read: 'all', create: ['admin'] },
          },
        ],
      })
      await createAuthenticatedAdmin({ email: 'hr@staffing.example' })
      const employee = await createRecord(request as ApiRequest, 'employees', {
        full_name: 'Alice Martin',
        salary: 4200,
      })
      const line = await createRecord(request as ApiRequest, 'staffing', {
        mission: 'Audit Lyon',
        employee,
      })
      await signOut()

      // WHEN: a member reads the staffing line
      await createAuthenticatedMember({ email: 'staff@staffing.example' })
      const fields = await recordFields(request as ApiRequest, 'staffing', line)

      // THEN: neither spelling of the cost is in her record, and the salary
      // appears nowhere in it
      expect(fields).toHaveProperty('mission', 'Audit Lyon')
      expect(fields).not.toHaveProperty('cost_bare')
      expect(fields).not.toHaveProperty('cost_quoted')
      expect(JSON.stringify(fields)).not.toContain('4200')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-261: a formula holding SELECT, or naming in double quotes what is not a field of its table, is refused at load on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a door-code table only admins read, and a notes table whose
      // formula reaches for it through a sub-query, or names its column in
      // double quotes
      const appWith = (text: string) =>
        ({
          name: 'facility-desk',
          tables: [
            {
              id: 1,
              name: 'door_codes',
              fields: [
                { id: 1, name: 'door', type: 'single-line-text' },
                { id: 2, name: 'pin', type: 'single-line-text' },
              ],
              permissions: { read: ['admin'] },
            },
            {
              id: 2,
              name: 'notes',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                formula(2, 'leak', text, 'string'),
              ],
              permissions: OPEN,
            },
          ],
        }) as never
      const subQuery =
        'CASE WHEN CURRENT_DATE IS NOT NULL THEN (SELECT MAX("pin") FROM "door_codes") END'

      for (const boot of ENGINE_BOOTS) {
        // WHEN: the app reaching through a sub-query boots
        // THEN: it is refused at load, naming SELECT
        await expect(
          startServerWithSchema(appWith(subQuery), { ...boot, freshDatabase: true }),
          boot.databaseEngine
        ).rejects.toThrow(
          "Formula field 'leak' of table 'notes' uses SELECT, which a formula cannot use: a formula reads the fields of its own record and calls formula functions."
        )

        // WHEN: the app naming another table's column in double quotes boots
        // THEN: it is refused at load, naming the name and how to write text
        await expect(
          startServerWithSchema(appWith('UPPER("pin")'), { ...boot, freshDatabase: true }),
          boot.databaseEngine
        ).rejects.toThrow(
          `Formula field 'leak' of table 'notes' names "pin" in double quotes, which is not a field of table 'notes'; write text between single quotes.`
        )
      }

      // AND: the one sub-query form formulas used before, the list's unique
      // values, still starts on PostgreSQL
      await startServerWithSchema(
        oneTable('pantry-desk', 'recipes', [
          { id: 1, name: 'items', type: 'single-line-text' },
          formula(
            2,
            'unique_items',
            "ARRAY_TO_STRING(ARRAY(SELECT DISTINCT unnest FROM unnest(STRING_TO_ARRAY(items, ','))), ',')",
            'string'
          ),
        ]),
        { databaseEngine: 'postgres', freshDatabase: true }
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-262: a formula left out for a reader answers as its hidden input on sort, grouping, totals, export, a field list and a lookup',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: the payroll of criterion 233, and team lines that look up both
      // an employee's salary and her annual total
      await startServerWithSchema(payrollWithTeams())
      await createAuthenticatedAdmin({ email: 'hr@payroll.example' })
      const alice = await createRecord(request as ApiRequest, 'employees', {
        full_name: 'Alice Martin',
        salary: 4200,
      })
      await createRecord(request as ApiRequest, 'employees', {
        full_name: 'Bruno Petit',
        salary: 3100,
      })
      const line = await createRecord(request as ApiRequest, 'team_lines', {
        team: 'Lyon',
        member: alice,
      })
      await signOut()

      // WHEN: a member asks every door about the total, and the same about
      // the salary it is computed from
      await createAuthenticatedMember({ email: 'staff@payroll.example' })
      const asked = async (field: string) => ({
        sorted: await request.get(`/api/tables/employees/records?sort=${field}:desc`),
        grouped: await request.get(`/api/tables/employees/records?groupBy=${field}`),
        totalled: await request.get(`/api/tables/employees/records?aggregate=${field}:sum`),
        exported: await request.get(
          `/api/tables/employees/export?filterField=${field}&filterValue=50400`
        ),
        chosen: await request.get(`/api/tables/employees/records?fields=full_name,${field}`),
      })
      const byTotal = await asked('annual_salary')
      const bySalary = await asked('salary')

      // THEN: each door answers the total exactly as it answers the salary,
      // and the export door is open to her for a field she reads (CONTROL)
      const exportControl = await request.get(
        '/api/tables/employees/export?filterField=full_name&filterValue=Alice+Martin'
      )
      expect(exportControl.status()).toBe(200)
      for (const door of ['sorted', 'grouped', 'totalled', 'exported', 'chosen'] as const) {
        expect(byTotal[door].status(), door).toBe(bySalary[door].status())
      }
      const chosen = (await byTotal.chosen.json()) as {
        records?: { fields: Record<string, unknown> }[]
      }
      for (const record of chosen.records ?? []) {
        expect(record.fields).not.toHaveProperty('annual_salary')
      }

      // AND: a lookup of the total from another table is left out as a
      // lookup of the salary is
      const teamLine = await recordFields(request as ApiRequest, 'team_lines', line)
      expect(teamLine).toHaveProperty('team', 'Lyon')
      expect(teamLine).not.toHaveProperty('member_salary')
      expect(teamLine).not.toHaveProperty('member_annual')
      expect(JSON.stringify(teamLine)).not.toContain('50400')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-263: sovrium validate names every formula left out for a role that reads its table, whatever the formula’s own rule',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: a payroll config whose annual total has no field rule of its
      // own, computed from a salary only admins read
      const configPath = await createTempConfigFile(
        [
          'name: payroll-desk',
          'auth:',
          '  strategies:',
          '    - type: emailAndPassword',
          'tables:',
          '  - id: 1',
          '    name: employees',
          '    fields:',
          '      - { id: 1, name: full_name, type: single-line-text }',
          '      - { id: 2, name: salary, type: decimal }',
          '      - { id: 3, name: annual_salary, type: formula, resultType: decimal, formula: "salary * 12" }',
          '    permissions:',
          '      read: all',
          '      fields:',
          '        - { field: salary, read: [admin] }',
          '',
        ].join('\n'),
        'yaml'
      )

      try {
        // WHEN: the config is validated
        const result = await captureCliCommand('validate', [configPath])

        // THEN: it passes, and a notice on stderr says who the total is left
        // out for and the field that leaves it out
        expect(result.exitCode).toBe(0)
        expect(result.stderr).toContain(
          "Formula field 'annual_salary' of table 'employees' is left out for"
        )
        expect(result.stderr).toContain("who may not read 'salary', which it reads.")
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-264: a formula calling a function outside the formula language is refused at load on both engines, even when a field bears that name',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a print-shop table with a `format` field (the paper size) and a
      // `length` field (the run in pages), and a label formula written three ways
      for (const boot of ENGINE_BOOTS) {
        // WHEN: the label calls a database function the formula language does
        // not list, under the name of one of the table's fields
        // THEN: the start is refused, naming the formula and the function
        await expect(
          startServerWithSchema(printApp("format('%s copies', copies)"), {
            ...boot,
            freshDatabase: true,
          }),
          `${boot.databaseEngine}: bare call`
        ).rejects.toThrow(callRefusal('format'))

        // AND: so it is when the name is written in double quotes, or in
        // capitals with a line break before its parenthesis
        await expect(
          startServerWithSchema(printApp(`"format"('%s copies', copies)`), {
            ...boot,
            freshDatabase: true,
          }),
          `${boot.databaseEngine}: quoted call`
        ).rejects.toThrow(callRefusal('format'))
        await expect(
          startServerWithSchema(printApp("FORMAT\n('%s copies', copies)"), {
            ...boot,
            freshDatabase: true,
          }),
          `${boot.databaseEngine}: call across a line break`
        ).rejects.toThrow(callRefusal('format'))

        // WHEN (CONTROL): the same table reads its `format` field bare, and
        // calls the formula function LENGTH while a field is named `length`
        await startServerWithSchema(printApp("UPPER(format) || ' / ' || LENGTH(format)"), {
          ...boot,
          freshDatabase: true,
        })
        const [computed] = await computeRows(
          request as ApiRequest,
          'print_jobs',
          [{ format: 'a4', length: 12, copies: 30 }],
          ['label']
        )

        // THEN: it starts and computes the label from the field
        expect(computed?.label, boot.databaseEngine).toBe('A4 / 2')
      }
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-265: two formulas reading each other through double-quoted names are refused at load as a circle written bare is',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: an invoice table whose net and gross formulas read each other
      const circle = /Circular dependency detected in formula fields: .*(net.*gross|gross.*net)/

      for (const boot of ENGINE_BOOTS) {
        // WHEN: the app whose two formulas read each other in double quotes starts
        // THEN: the start is refused with the circle sentence, naming both formulas
        await expect(
          startServerWithSchema(invoiceApp('"gross" / 1.2', '"net" * 1.2'), {
            ...boot,
            freshDatabase: true,
          }),
          `${boot.databaseEngine}: quoted circle`
        ).rejects.toThrow(circle)

        // AND: the same circle written bare is refused with the same sentence
        await expect(
          startServerWithSchema(invoiceApp('gross / 1.2', 'net * 1.2'), {
            ...boot,
            freshDatabase: true,
          }),
          `${boot.databaseEngine}: bare circle`
        ).rejects.toThrow(circle)

        // WHEN (CONTROL): the gross reads the net in double quotes, and the
        // net reads only the amount
        await startServerWithSchema(invoiceApp('amount', '"net" * 1.2'), {
          ...boot,
          freshDatabase: true,
        })
        const [computed] = await computeRows(
          request as ApiRequest,
          'invoices',
          [{ amount: 100 }],
          ['net', 'gross']
        )

        // THEN: it starts and computes the chain
        expect(
          { net: numberOf(computed?.net), gross: numberOf(computed?.gross) },
          boot.databaseEngine
        ).toEqual({ net: 100, gross: 120 })
      }
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-266: sovrium validate names a formula left out through a count, a rollup or a lookup it reads, as through a plain field',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: workshops whose availability formula has no field rule of its
      // own and reads a count of registrations, which only admins may read
      const narrowed = await createTempConfigFile(workshopConfig('[admin]'), 'yaml')
      const open = await createTempConfigFile(workshopConfig('all'), 'yaml')

      try {
        // WHEN: the config is validated
        const result = await captureCliCommand('validate', [narrowed])

        // THEN: it passes, and one notice on stderr says the formula is left
        // out for the visitor, naming the count that leaves it out
        expect(result.exitCode, result.stderr).toBe(0)
        const lines = result.stderr.split('\n').filter((line) => line.includes("'availability'"))
        expect(lines, result.stderr).toHaveLength(1)
        expect(lines[0]).toContain(
          "Formula field 'availability' of table 'workshops' is left out for"
        )
        expect(lines[0]).toMatch(/visitor/i)
        expect(lines[0]).toContain("who may not read 'registrations_count', which it reads.")
        expect(lines[0]).not.toMatch(/\badmin\b/)

        // WHEN (CONTROL): every reader may read the registrations it counts
        const quiet = await captureCliCommand('validate', [open])

        // THEN: it passes with no notice naming the formula
        expect(quiet.exitCode, quiet.stderr).toBe(0)
        expect(`${quiet.stdout}\n${quiet.stderr}`).not.toContain("'availability'")
      } finally {
        await cleanupTempConfigFile(narrowed)
        await cleanupTempConfigFile(open)
      }
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // The file's one regression: each criterion is folded in as a test.step when
  // its @spec turns GREEN.
  // ============================================================================

  test(
    'APP-TABLES-FIELD-TYPES-FORMULA-LANGUAGE-REGRESSION: a developer reads the same formula results on both engines, refused forms included',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-218: the SQL forms a formula can use compute the same values on PostgreSQL', async () => {
        await startServerWithSchema(
          oneTable('order-desk', 'orders', [
            { id: 1, name: 'reference', type: 'single-line-text' },
            { id: 2, name: 'qty', type: 'integer' },
            { id: 3, name: 'status', type: 'single-line-text' },
            formula(4, 'line', "CAST(qty AS TEXT) || ' x ' || reference", 'string'),
            formula(5, 'shown_status', "COALESCE(status, 'draft')", 'string'),
            formula(6, 'half', 'qty / 2', 'decimal'),
          ]),
          { databaseEngine: 'postgres' }
        )
        const [computed] = await computeRows(
          request,
          'orders',
          [{ reference: 'ORD-8', qty: 3 }],
          ['line', 'shown_status', 'half']
        )
        expect({ ...computed, half: numberOf(computed?.half) }).toEqual({
          line: '3 x ORD-8',
          shown_status: 'draft',
          half: 1.5,
        })
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-219: the portable functions a formula can use compute the same values on both engines', async () => {
        const app = oneTable('shipping-desk', 'shipments', [
          { id: 1, name: 'code', type: 'single-line-text' },
          { id: 2, name: 'ordered_on', type: 'date' },
          { id: 3, name: 'delivered_on', type: 'date' },
          formula(4, 'dash_at', "strpos(code, '-')", 'integer'),
          formula(5, 'lead_days', 'days_between(delivered_on, ordered_on)', 'integer'),
        ])
        for (const boot of ENGINE_BOOTS) {
          await startServerWithSchema(app, { ...boot, freshDatabase: true })
          const [computed] = await computeRows(
            request,
            'shipments',
            [{ code: 'FR-221', ordered_on: '2026-02-26', delivered_on: '2026-03-02' }],
            ['dash_at', 'lead_days']
          )
          expect(
            { dash_at: numberOf(computed?.dash_at), lead_days: numberOf(computed?.lead_days) },
            boot.databaseEngine
          ).toEqual({ dash_at: 3, lead_days: 4 })
        }
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-220: a formula over a write-only field is refused at load, naming the field', async () => {
        const refused = startServerWithSchema(
          oneTable('integration-desk', 'integrations', [
            { id: 1, name: 'client_secret', type: 'single-line-text', writeOnly: true },
            formula(2, 'secret_hint', 'LEFT(client_secret, 4)', 'string'),
          ]) as never,
          { freshDatabase: true }
        )
        await expect(refused).rejects.toThrow(/client_secret/)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-259: a formula naming a write-only field in double quotes is refused at load as the bare name is, naming the field', async () => {
        const refused = startServerWithSchema(
          oneTable('integration-desk', 'integrations', [
            { id: 1, name: 'client_secret', type: 'single-line-text', writeOnly: true },
            formula(2, 'secret_hint', 'LEFT("client_secret", 4)', 'string'),
          ]) as never,
          { freshDatabase: true }
        )
        await expect(refused).rejects.toThrow(/client_secret/)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-261: a formula holding SELECT, or naming in double quotes what is not a field of its table, is refused at load on both engines', async () => {
        // GIVEN: a notes formula reaching for an admin-only door-code table
        const appWith = (text: string) =>
          ({
            name: 'facility-desk',
            tables: [
              {
                id: 1,
                name: 'door_codes',
                fields: [{ id: 1, name: 'pin', type: 'single-line-text' }],
                permissions: { read: ['admin'] },
              },
              {
                id: 2,
                name: 'notes',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  formula(2, 'leak', text, 'string'),
                ],
                permissions: OPEN,
              },
            ],
          }) as never

        // WHEN/THEN: a sub-query and another table's quoted column are refused
        // at load on both engines
        for (const boot of ENGINE_BOOTS) {
          await expect(
            startServerWithSchema(appWith('(SELECT MAX("pin") FROM "door_codes")'), {
              ...boot,
              freshDatabase: true,
            }),
            boot.databaseEngine
          ).rejects.toThrow("Formula field 'leak' of table 'notes' uses SELECT")
          await expect(
            startServerWithSchema(appWith('UPPER("pin")'), { ...boot, freshDatabase: true }),
            boot.databaseEngine
          ).rejects.toThrow(`Formula field 'leak' of table 'notes' names "pin" in double quotes`)
        }

        // AND: the legacy unique-values form still starts on PostgreSQL
        await startServerWithSchema(
          oneTable('pantry-desk', 'recipes', [
            { id: 1, name: 'items', type: 'single-line-text' },
            formula(
              2,
              'unique_items',
              "ARRAY_TO_STRING(ARRAY(SELECT DISTINCT unnest FROM unnest(STRING_TO_ARRAY(items, ','))), ',')",
              'string'
            ),
          ]),
          { databaseEngine: 'postgres', freshDatabase: true }
        )
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-264: a formula calling a function outside the formula language is refused at load on both engines, even when a field bears that name', async () => {
        for (const boot of ENGINE_BOOTS) {
          // WHEN/THEN: the label calls a function the formula language does not
          // list under a field's name, bare, quoted or across a line break
          for (const text of [
            "format('%s copies', copies)",
            `"format"('%s copies', copies)`,
            "FORMAT\n('%s copies', copies)",
          ]) {
            await expect(
              startServerWithSchema(printApp(text), { ...boot, freshDatabase: true }),
              `${boot.databaseEngine}: ${text}`
            ).rejects.toThrow(callRefusal('format'))
          }

          // AND: the field read bare and LENGTH called beside a `length` field start
          await startServerWithSchema(printApp("UPPER(format) || ' / ' || LENGTH(format)"), {
            ...boot,
            freshDatabase: true,
          })
          const [computed] = await computeRows(
            request as ApiRequest,
            'print_jobs',
            [{ format: 'a4', length: 12, copies: 30 }],
            ['label']
          )
          expect(computed?.label, boot.databaseEngine).toBe('A4 / 2')
        }
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-265: two formulas reading each other through double-quoted names are refused at load as a circle written bare is', async () => {
        const circle = /Circular dependency detected in formula fields: .*(net.*gross|gross.*net)/
        for (const boot of ENGINE_BOOTS) {
          // WHEN/THEN: the circle is refused, written in double quotes or bare
          await expect(
            startServerWithSchema(invoiceApp('"gross" / 1.2', '"net" * 1.2'), {
              ...boot,
              freshDatabase: true,
            }),
            `${boot.databaseEngine}: quoted circle`
          ).rejects.toThrow(circle)
          await expect(
            startServerWithSchema(invoiceApp('gross / 1.2', 'net * 1.2'), {
              ...boot,
              freshDatabase: true,
            }),
            `${boot.databaseEngine}: bare circle`
          ).rejects.toThrow(circle)

          // AND: a chain read in double quotes starts and computes
          await startServerWithSchema(invoiceApp('amount', '"net" * 1.2'), {
            ...boot,
            freshDatabase: true,
          })
          const [computed] = await computeRows(
            request as ApiRequest,
            'invoices',
            [{ amount: 100 }],
            ['net', 'gross']
          )
          expect(
            { net: numberOf(computed?.net), gross: numberOf(computed?.gross) },
            boot.databaseEngine
          ).toEqual({ net: 100, gross: 120 })
        }
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-234: sovrium validate names a formula whose own grant admits readers a plain field it reads leaves it out for', async () => {
        // GIVEN: a payroll config granting its annual total to every reader,
        // computed from a salary only admins read
        const configPath = await createTempConfigFile(
          [
            'name: payroll-desk',
            'auth:',
            '  strategies:',
            '    - type: emailAndPassword',
            'tables:',
            '  - id: 1',
            '    name: employees',
            '    fields:',
            '      - { id: 1, name: full_name, type: single-line-text }',
            '      - { id: 2, name: salary, type: decimal }',
            '      - { id: 3, name: annual_salary, type: formula, resultType: decimal, formula: "salary * 12" }',
            '    permissions:',
            '      read: all',
            '      fields:',
            '        - { field: salary, read: [admin] }',
            '        - { field: annual_salary, read: all }',
            '',
          ].join('\n'),
          'yaml'
        )

        try {
          // WHEN: the config is validated
          const result = await captureCliCommand('validate', [configPath])

          // THEN: it passes, and a notice on stderr names the formula, the input and who loses it
          expect(result.exitCode).toBe(0)
          const notice = result.stderr
            .split('\n')
            .filter((line) => line.includes('annual_salary'))
            .join('\n')
          expect(notice).toContain('salary')
          expect(notice).toMatch(/visitor|member|viewer/)
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-263: sovrium validate names every formula left out for a role that reads its table, whatever the formula’s own rule', async () => {
        // GIVEN: the payroll whose annual total has no field rule of its own
        const configPath = await createTempConfigFile(
          [
            'name: payroll-desk',
            'auth:',
            '  strategies:',
            '    - type: emailAndPassword',
            'tables:',
            '  - id: 1',
            '    name: employees',
            '    fields:',
            '      - { id: 1, name: full_name, type: single-line-text }',
            '      - { id: 2, name: salary, type: decimal }',
            '      - { id: 3, name: annual_salary, type: formula, resultType: decimal, formula: "salary * 12" }',
            '    permissions:',
            '      read: all',
            '      fields:',
            '        - { field: salary, read: [admin] }',
            '',
          ].join('\n'),
          'yaml'
        )
        try {
          // WHEN/THEN: it validates, naming who the total is left out for and why
          const result = await captureCliCommand('validate', [configPath])
          expect(result.exitCode).toBe(0)
          expect(result.stderr).toContain(
            "Formula field 'annual_salary' of table 'employees' is left out for"
          )
          expect(result.stderr).toContain("who may not read 'salary', which it reads.")
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-266: sovrium validate names a formula left out through a count, a rollup or a lookup it reads, as through a plain field', async () => {
        // GIVEN: workshops whose availability counts registrations only admins read
        const narrowed = await createTempConfigFile(workshopConfig('[admin]'), 'yaml')
        const open = await createTempConfigFile(workshopConfig('all'), 'yaml')
        try {
          // WHEN/THEN: validate names the formula once, for the visitor, by the count
          const result = await captureCliCommand('validate', [narrowed])
          expect(result.exitCode, result.stderr).toBe(0)
          const lines = result.stderr.split('\n').filter((line) => line.includes("'availability'"))
          expect(lines, result.stderr).toHaveLength(1)
          expect(lines[0]).toContain(
            "Formula field 'availability' of table 'workshops' is left out for"
          )
          expect(lines[0]).toMatch(/visitor/i)
          expect(lines[0]).toContain("who may not read 'registrations_count', which it reads.")
          expect(lines[0]).not.toMatch(/\badmin\b/)

          // AND: with the registrations open to every reader, nothing names it
          const quiet = await captureCliCommand('validate', [open])
          expect(quiet.exitCode, quiet.stderr).toBe(0)
          expect(`${quiet.stdout}\n${quiet.stderr}`).not.toContain("'availability'")
        } finally {
          await cleanupTempConfigFile(narrowed)
          await cleanupTempConfigFile(open)
        }
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-233: a formula over a field a reader may not read is left out for that reader, and filtering on it answers as on that field', async () => {
        // GIVEN: an employee table whose salary only admins read, and an annual
        // total computed from it with no field rule of its own
        await startServerWithSchema(
          {
            name: 'payroll-desk',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'employees',
                fields: [
                  { id: 1, name: 'full_name', type: 'single-line-text' },
                  { id: 2, name: 'salary', type: 'decimal' },
                  formula(3, 'annual_salary', 'salary * 12', 'decimal'),
                  formula(4, 'name_length', 'LENGTH(full_name)', 'integer'),
                ],
                permissions: {
                  read: 'all',
                  create: ['admin'],
                  fields: [{ field: 'salary', read: ['admin'] }],
                },
              },
            ],
          },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin({ email: 'hr@payroll.example' })
        await createRecord(request as ApiRequest, 'employees', {
          full_name: 'Alice Martin',
          salary: 4200,
        })
        await signOut()

        // WHEN: a member reads the employees, and filters on each hidden column
        await createAuthenticatedMember({ email: 'staff@payroll.example' })
        const listed = await request.get('/api/tables/employees/records')
        const byFormula = await request.get(
          `/api/tables/employees/records?filter=${encodeURIComponent(JSON.stringify({ and: [{ field: 'annual_salary', operator: 'greaterThan', value: 50_000 }] }))}`
        )
        const bySalary = await request.get(
          `/api/tables/employees/records?filter=${encodeURIComponent(JSON.stringify({ and: [{ field: 'salary', operator: 'greaterThan', value: 4000 }] }))}`
        )

        // THEN: the total is left out exactly as the salary is, while a formula
        // over readable fields stays
        expect(listed.status()).toBe(200)
        const [record] = (
          (await listed.json()) as { records: { fields: Record<string, unknown> }[] }
        ).records
        expect(record?.fields).not.toHaveProperty('salary')
        expect(record?.fields).not.toHaveProperty('annual_salary')
        expect(record?.fields).toHaveProperty('name_length', 12)
        expect(byFormula.status()).toBe(bySalary.status())
        if (byFormula.status() === 200) {
          expect(await byFormula.json()).toEqual(await bySalary.json())
        }

        // AND: an admin still reads the total
        await signOut()
        await createAuthenticatedAdmin({ email: 'lead@payroll.example' })
        const adminView = (await (await request.get('/api/tables/employees/records')).json()) as {
          records: { fields: Record<string, unknown> }[]
        }
        expect(numberOf(adminView.records[0]?.fields.annual_salary)).toBe(50_400)
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-262: a formula left out for a reader answers as its hidden input on sort, grouping, totals, export, a field list and a lookup', async () => {
        // GIVEN: the payroll with team lines looking up the salary and the total
        await signOut()
        await startServerWithSchema(payrollWithTeams(), { freshDatabase: true })
        await createAuthenticatedAdmin({ email: 'hr@payroll.example' })
        const alice = await createRecord(request as ApiRequest, 'employees', {
          full_name: 'Alice Martin',
          salary: 4200,
        })
        const line = await createRecord(request as ApiRequest, 'team_lines', {
          team: 'Lyon',
          member: alice,
        })
        await signOut()

        // WHEN: a member asks each door about the total, then about the salary
        await createAuthenticatedMember({ email: 'staff@payroll.example' })
        const statuses = async (field: string) =>
          Promise.all(
            [
              `/api/tables/employees/records?sort=${field}:desc`,
              `/api/tables/employees/records?groupBy=${field}`,
              `/api/tables/employees/records?aggregate=${field}:sum`,
              `/api/tables/employees/export?filterField=${field}&filterValue=50400`,
              `/api/tables/employees/records?fields=full_name,${field}`,
            ].map(async (url) => (await request.get(url)).status())
          )

        // THEN: every door answers the total as it answers the salary, and a
        // lookup of the total is left out as a lookup of the salary is
        expect(await statuses('annual_salary')).toEqual(await statuses('salary'))
        const teamLine = await recordFields(request as ApiRequest, 'team_lines', line)
        expect(teamLine).not.toHaveProperty('member_salary')
        expect(teamLine).not.toHaveProperty('member_annual')
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-260: a formula naming in double quotes a lookup of a field a reader may not read is left out for her as the bare name is', async () => {
        // GIVEN: staffing lines computing a cost from a looked-up salary only
        // admins read, the lookup named bare and in double quotes
        await signOut()
        await startServerWithSchema(
          {
            name: 'staffing-desk',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'employees',
                fields: [
                  { id: 1, name: 'full_name', type: 'single-line-text' },
                  { id: 2, name: 'salary', type: 'decimal' },
                ],
                permissions: {
                  read: 'all',
                  create: ['admin'],
                  fields: [{ field: 'salary', read: ['admin'] }],
                },
              },
              {
                id: 2,
                name: 'staffing',
                fields: [
                  { id: 1, name: 'mission', type: 'single-line-text' },
                  {
                    id: 2,
                    name: 'employee',
                    type: 'relationship',
                    relatedTable: 'employees',
                    relationType: 'many-to-one',
                  },
                  {
                    id: 3,
                    name: 'employee_salary',
                    type: 'lookup',
                    relationshipField: 'employee',
                    relatedField: 'salary',
                  },
                  formula(4, 'cost_bare', 'employee_salary + 0', 'decimal'),
                  formula(5, 'cost_quoted', '"employee_salary" + 0', 'decimal'),
                ],
                permissions: { read: 'all', create: ['admin'] },
              },
            ],
          },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin({ email: 'hr@staffing.example' })
        const employee = await createRecord(request as ApiRequest, 'employees', {
          full_name: 'Alice Martin',
          salary: 4200,
        })
        const line = await createRecord(request as ApiRequest, 'staffing', {
          mission: 'Audit Lyon',
          employee,
        })
        await signOut()

        // WHEN: a member reads the staffing line
        await createAuthenticatedMember({ email: 'staff@staffing.example' })
        const fields = await recordFields(request as ApiRequest, 'staffing', line)

        // THEN: neither spelling of the cost is in her record
        expect(fields).toHaveProperty('mission', 'Audit Lyon')
        expect(fields).not.toHaveProperty('cost_bare')
        expect(fields).not.toHaveProperty('cost_quoted')
        expect(JSON.stringify(fields)).not.toContain('4200')
      })
    }
  )
})
