/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'
import type { BusinessRule } from '@/domain/models/app/tables'
import type { DatabaseDialect } from '@/specs/fixtures/dialect-parameterize'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for Editability Hints (the `_locks` block of a record read)
 *
 * Source: docs/user-stories/as-developer/tables/business-rules/editability-hints.md
 * User Story: US-TABLES-BUSINESS-RULES-EDITABILITY-HINTS
 *
 * Beside `fields`, a record read carries `_locks`: the fields the table's rules
 * keep THIS reader from changing (or `*`), whether the record may be deleted,
 * the values a workflow field may move to, and the message each locked field
 * would be refused with. It is absent on a table without rules and when
 * nothing is locked, honours `exemptRoles`, and never names a field the reader
 * may not read. A list judges the rules reading the record's own columns.
 *
 * The file stays on the spawned server: its regression runs on both database
 * engines (`eachDialect`), and an in-process worker binds one engine for life.
 */

const FROZEN_MESSAGE = "The invoice number can't change after validation."
const KEPT_MESSAGE = 'A validated invoice is kept for the accounts; it cannot be deleted.'
const FLOW_MESSAGE = 'An invoice moves draft → validated → paid.'

const frozenOnceValidated = {
  name: 'invoice-frozen-once-validated',
  kind: 'lock',
  when: { field: 'status', operator: 'in', value: ['validated', 'paid'] },
  fields: ['number', 'amount'],
  message: FROZEN_MESSAGE,
  exemptRoles: ['accountant'],
} as const satisfies BusinessRule

const keptOnceValidated = {
  name: 'invoice-kept-once-validated',
  kind: 'lock',
  when: { field: 'status', operator: 'in', value: ['validated', 'paid'] },
  blocks: ['delete'],
  message: KEPT_MESSAGE,
  exemptRoles: ['accountant'],
} as const satisfies BusinessRule

const statusFlow = {
  name: 'invoice-status-flow',
  kind: 'transition',
  field: 'status',
  allow: [
    { from: 'draft', to: ['validated'] },
    { from: 'validated', to: ['paid', 'draft'] },
    { from: '*', to: ['cancelled'] },
  ],
  message: FLOW_MESSAGE,
} as const satisfies BusinessRule

const everyone = {
  read: 'authenticated',
  create: 'authenticated',
  update: 'authenticated',
  delete: 'authenticated',
} as const

/**
 * A design studio's invoices under the given rules, its customers under none.
 * `amount` is readable by admins only when `amountForAdmins` (036).
 */
const hintedBilling = (
  rules: readonly BusinessRule[],
  options: { readonly amountForAdmins?: boolean } = {}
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
            options: ['draft', 'validated', 'paid', 'cancelled'],
          },
        ],
        permissions: options.amountForAdmins
          ? { ...everyone, fields: [{ field: 'amount', read: ['admin'] }] }
          : everyone,
        rules,
      },
      {
        id: 2,
        name: 'customers',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text', required: true },
          { id: 2, name: 'city', type: 'single-line-text' },
        ],
        permissions: everyone,
      },
    ],
  }) as const

const fullyHinted = hintedBilling([frozenOnceValidated, keptOnceValidated, statusFlow])

/** A draft and a validated invoice, and a customer (ids above any sequence). */
const SEED_BILLING = [
  `INSERT INTO invoices (id, number, amount, customer, status) VALUES
    (101, 'F-2026-0101', 480.00, 'Maison Vidal', 'draft'),
    (102, 'F-2026-0102', 1250.00, 'Atelier Durand', 'validated')`,
  `INSERT INTO customers (id, name, city) VALUES (301, 'Atelier Durand', 'Lyon')`,
]

interface LocksBlock {
  readonly fields: readonly string[] | '*'
  readonly delete?: true
  readonly deleteReason?: string
  readonly next?: Readonly<Record<string, readonly string[]>>
  readonly reasons?: Readonly<Record<string, string>>
}

interface ReadRecord {
  readonly id: string
  readonly fields: Readonly<Record<string, unknown>>
  readonly _locks?: LocksBlock
}

const readRecord = async (request: APIRequestContext, table: string, id: number) => {
  const response = await request.get(`/api/tables/${table}/records/${id}`)
  expect(response.status(), await response.text()).toBe(200)
  return (await response.json()) as ReadRecord
}

const listedRecord = async (request: APIRequestContext, table: string, id: number) => {
  const response = await request.get(`/api/tables/${table}/records`)
  expect(response.status(), await response.text()).toBe(200)
  const { records } = (await response.json()) as { readonly records: readonly ReadRecord[] }
  const record = records.find((candidate) => String(candidate.id) === String(id))
  expect(record, `record ${id} is listed`).toBeDefined()
  return record as ReadRecord
}

/** The block with its lists sorted, so the order the engine lists them in does not matter. */
const sortedLocks = (locks: LocksBlock | undefined) =>
  locks === undefined
    ? undefined
    : {
        ...locks,
        fields: locks.fields === '*' ? '*' : [...locks.fields].sort(),
        ...(locks.next === undefined
          ? {}
          : {
              next: Object.fromEntries(
                Object.entries(locks.next).map(([field, values]) => [field, [...values].sort()])
              ),
            }),
      }

/** The `_locks` a member reads on the validated invoice of {@link fullyHinted}. */
const expectFullyLocked = (locks: LocksBlock | undefined) => {
  expect(sortedLocks(locks)).toEqual({
    fields: ['amount', 'number'],
    delete: true,
    deleteReason: KEPT_MESSAGE,
    next: { status: ['cancelled', 'draft', 'paid'] },
    reasons: { number: FROZEN_MESSAGE, amount: FROZEN_MESSAGE },
  })
}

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

test.describe('US-TABLES-BUSINESS-RULES-EDITABILITY-HINTS: Know Before Writing What a Rule Will Refuse', () => {
  test(
    'APP-TABLES-RULES-033: a locked record read through the records API carries _locks naming the locked fields, the delete lock, the next values and the reasons',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a validated invoice under a field lock, a delete lock and a
      // status flow, and a member
      await startServerWithSchema(fullyHinted)
      await executeQuery(SEED_BILLING)
      await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })

      // WHEN: she reads the validated invoice
      const record = await readRecord(request, 'invoices', 102)

      // THEN: `_locks` names what she cannot change, that it cannot be deleted,
      // where its status may go, and why
      expectFullyLocked(record._locks)

      // AND: the list answers the same block for it, every rule reading its own columns
      expectFullyLocked((await listedRecord(request, 'invoices', 102))._locks)
    }
  )

  test(
    'APP-TABLES-RULES-034: a record of a table without rules, or that no rule locks, carries no _locks',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: invoices under the field lock only, customers under no rule, and a member
      await startServerWithSchema(hintedBilling([frozenOnceValidated]))
      await executeQuery(SEED_BILLING)
      await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })

      // AND (control): the validated invoice the lock holds carries its block
      expect(sortedLocks((await readRecord(request, 'invoices', 102))._locks)).toEqual({
        fields: ['amount', 'number'],
        reasons: { number: FROZEN_MESSAGE, amount: FROZEN_MESSAGE },
      })

      // WHEN: she reads the draft invoice and the customer, one by one and listed
      const draft = await readRecord(request, 'invoices', 101)
      const listedDraft = await listedRecord(request, 'invoices', 101)
      const customer = await readRecord(request, 'customers', 301)
      const listedCustomer = await listedRecord(request, 'customers', 301)

      // THEN: none of them carries a `_locks` key
      for (const record of [draft, listedDraft, customer, listedCustomer]) {
        expect(record).not.toHaveProperty('_locks')
      }
    }
  )

  test(
    'APP-TABLES-RULES-035: a reader whose role a rule exempts reads no lock from that rule',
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
      // GIVEN: the locks exempting `accountant` (the flow binds everyone)
      await startServerWithSchema(fullyHinted)
      await executeQuery(SEED_BILLING)

      // AND (control): a member reads every lock on the validated invoice
      await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })
      expectFullyLocked((await readRecord(request, 'invoices', 102))._locks)

      // WHEN: an accountant reads it
      await signOut()
      const { user } = await createAuthenticatedUser({
        email: 'julien.morel@example.com',
        password: 'Ledger2026!',
      })
      await assignRole(executeQuery, 'postgres', user.id, 'accountant')
      await signIn({ email: 'julien.morel@example.com', password: 'Ledger2026!' })
      const record = await readRecord(request, 'invoices', 102)

      // THEN: the exempting locks name nothing for her; only the flow she is
      // bound by still limits the status
      expect(sortedLocks(record._locks)).toEqual({
        fields: [],
        next: { status: ['cancelled', 'draft', 'paid'] },
      })
    }
  )

  test(
    'APP-TABLES-RULES-036: a locked field the reader may not read is named neither in fields nor in reasons',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: the field lock on number and amount, amount readable by admins only
      await startServerWithSchema(hintedBilling([frozenOnceValidated], { amountForAdmins: true }))
      await executeQuery(SEED_BILLING)

      // AND (control): an admin reads both locked fields
      await createAuthenticatedAdmin({ email: 'claire.fontaine@example.com' })
      expect(sortedLocks((await readRecord(request, 'invoices', 102))._locks)).toMatchObject({
        fields: ['amount', 'number'],
      })

      // WHEN: a member reads the validated invoice, alone and listed
      await signOut()
      await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })
      const record = await readRecord(request, 'invoices', 102)
      const listed = await listedRecord(request, 'invoices', 102)

      // THEN: the amount she cannot read is named nowhere, the number still is
      for (const read of [record, listed]) {
        expect(read.fields).not.toHaveProperty('amount')
        expect(read._locks).toEqual({
          fields: ['number'],
          reasons: { number: FROZEN_MESSAGE },
        })
      }
    }
  )

  // One regression on both engines.
  eachDialect('APP-TABLES-RULES-HINTS-REGRESSION', (dialect) => {
    test(
      'APP-TABLES-RULES-HINTS-REGRESSION: each reader reads what the rules keep her from changing, and no more',
      { tag: ['@regression', '@domain:tables'] },
      async ({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedUser,
        createAuthenticatedMember,
        signIn,
        signOut,
      }) => {
        test.setTimeout(180_000)

        // Boot 1: the fully hinted invoicing app serves 033–035
        await startServerWithSchema(fullyHinted, { databaseEngine: dialect })
        await executeQuery(SEED_BILLING)
        await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })

        await test.step('APP-TABLES-RULES-033: a locked record carries the full _locks block', async () => {
          expectFullyLocked((await readRecord(request, 'invoices', 102))._locks)
          expectFullyLocked((await listedRecord(request, 'invoices', 102))._locks)
        })

        await test.step('APP-TABLES-RULES-034: a table without rules carries no _locks', async () => {
          expect(await readRecord(request, 'customers', 301)).not.toHaveProperty('_locks')
          expect(await listedRecord(request, 'customers', 301)).not.toHaveProperty('_locks')
        })

        await test.step('APP-TABLES-RULES-035: an exempt accountant reads no lock from the rules exempting her', async () => {
          await signOut()
          const { user } = await createAuthenticatedUser({
            email: 'julien.morel@example.com',
            password: 'Ledger2026!',
          })
          await assignRole(executeQuery, dialect, user.id, 'accountant')
          await signIn({ email: 'julien.morel@example.com', password: 'Ledger2026!' })
          expect(sortedLocks((await readRecord(request, 'invoices', 102))._locks)).toEqual({
            fields: [],
            next: { status: ['cancelled', 'draft', 'paid'] },
          })
        })

        // Boot 2: the amount becomes admin-only, on a fresh database
        await test.step('APP-TABLES-RULES-036: a locked field the reader cannot read is named nowhere', async () => {
          await startServerWithSchema(
            hintedBilling([frozenOnceValidated], { amountForAdmins: true }),
            { freshDatabase: true, databaseEngine: dialect }
          )
          await executeQuery(SEED_BILLING)
          await createAuthenticatedMember({ email: 'margaux.leroy@example.com' })
          expect((await readRecord(request, 'invoices', 102))._locks).toEqual({
            fields: ['number'],
            reasons: { number: FROZEN_MESSAGE },
          })
          const draft = await readRecord(request, 'invoices', 101)
          expect(draft).not.toHaveProperty('_locks')
        })
      }
    )
  })
})
