/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'
import type { DatabaseDialect } from '@/specs/fixtures'

/**
 * E2E Tests for Upsert — merge-field permission gate
 *
 * User Story: US-RECORDS-API-UPSERT-MERGE-FIELD-PERMISSION-GATE
 * Source: docs/user-stories/as-developer/records-api/upsert-merge-field-permission-gate.md
 *
 * ── What is being pinned ─────────────────────────────────────────────────────
 *
 * `POST /records/upsert` decides WHICH permission to demand by asking the
 * database whether the merge fields already match a row
 * (`checkForExistingRecords` → `upsert-helpers.ts`). A match means the call
 * will UPDATE, so update permission is required; no match means it will only
 * CREATE.
 *
 * `fieldsToMergeOn` comes from the caller, so a merge field that cannot resolve
 * (absent from the record, or naming no column) is settled before the existence
 * query is asked: it is never read as "no match".
 *
 * ── Why the assertion is "same status as the correct field" ──────────────────
 *
 * The refusal for a caller lacking update permission is 404 per S1
 * anti-enumeration, whether the merge field is right, misspelled or missing: any
 * difference would tell her which names are real columns. Pinning "unknown must
 * equal known, and both must be
 * 404" holds the answer in the permission layer — degrading the known case to 500, or re-mapping
 * the 500 to a 400, both fail.
 */

const employeesTable = {
  id: 6,
  name: 'employees',
  fields: [
    { id: 1, name: 'email', type: 'email' as const, unique: true },
    { id: 2, name: 'name', type: 'single-line-text' as const },
  ],
  // Create WITHOUT update is the whole point: the gate exists to stop a
  // create-only caller from reaching the update branch. Every operation is
  // listed explicitly because an omitted key is not a grant — a table whose
  // `permissions` block names only `update` denies the member `create` too,
  // which would make every assertion below pass for the wrong reason.
  permissions: {
    read: ['admin', 'member'],
    create: ['admin', 'member'],
    update: ['admin'],
  },
}

// `as const` on the WHOLE object, not just the leaves: `auth.strategies` decodes
// to a NON-EMPTY TUPLE, and a plain array literal is not assignable to it.
const upsertApp = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [employeesTable],
} as const

const EXISTING_EMAIL = 'alice@example.com'
const EXISTING_NAME = 'Alice Cooper'

type Poster = {
  post: (
    url: string,
    opts: { data: unknown }
  ) => Promise<{ status: () => number; json: () => Promise<{ code?: string }> }>
}

/** Attempt an upsert of the existing row, merging on `mergeField`. */
const upsertOn = (request: Poster, mergeField: string, extraFields: Record<string, unknown> = {}) =>
  request.post('/api/tables/6/records/upsert', {
    data: {
      records: [{ fields: { email: EXISTING_EMAIL, name: 'Rewritten', ...extraFields } }],
      fieldsToMergeOn: [mergeField],
    },
  })

/**
 * A purchasing app whose clerks file supplier tax ids they may not look up:
 * `tax_id` is write-only for a member (`read: ['admin']`), so matching on it is
 * the one way a member could learn whether a tax id is already on file.
 */
const supplierApp = {
  name: 'purchasing',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 7,
      name: 'suppliers',
      fields: [
        { id: 1, name: 'company', type: 'single-line-text' },
        { id: 2, name: 'tax_id', type: 'single-line-text' },
        { id: 3, name: 'contact_email', type: 'email' },
      ],
      permissions: {
        read: 'authenticated',
        create: 'authenticated',
        update: 'authenticated',
        fields: [{ field: 'tax_id', read: ['admin'], write: 'authenticated' }],
      },
    },
  ],
} as const

const ON_FILE_TAX_ID = 'FR40123456789'

/** Seed the one supplier already on file, its tax id hidden from members. */
const seedSupplier = (executeQuery: (sql: string) => Promise<unknown>) =>
  executeQuery(
    `INSERT INTO suppliers (company, tax_id, contact_email)
       VALUES ('Brasserie Duval', '${ON_FILE_TAX_ID}', 'achats@duval.example')`
  )

/** Upsert a supplier merging on its tax id. */
const upsertSupplierOnTaxId = (request: Poster, taxId: string) =>
  request.post('/api/tables/suppliers/records/upsert', {
    data: {
      records: [{ fields: { company: 'Brasserie Duval SARL', tax_id: taxId } }],
      fieldsToMergeOn: ['tax_id'],
    },
  })

/** Import a supplier, overwriting a duplicate by tax id. */
const importSupplierByTaxId = (request: Poster, taxId: string) =>
  request.post('/api/tables/suppliers/records/import', {
    data: {
      records: [{ fields: { company: 'Fromagerie Petit', tax_id: taxId } }],
      strategy: 'overwrite',
      mergeOn: 'tax_id',
    },
  })

/**
 * A support desk where each agent reads and edits only her own tickets, keyed
 * by the ticket's reference in the help-desk tool — a key two agents may share.
 */
const supportDeskApp = {
  name: 'support-desk',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 8,
      name: 'tickets',
      fields: [
        { id: 1, name: 'external_ref', type: 'single-line-text' },
        { id: 2, name: 'subject', type: 'single-line-text' },
        { id: 3, name: 'owner_id', type: 'single-line-text' },
      ],
      permissions: { read: 'authenticated', create: 'authenticated', update: 'authenticated' },
      rowLevelPermissions: {
        read: { when: { field: 'owner_id', operator: 'eq', value: '$currentUser.id' } },
        write: { when: { field: 'owner_id', operator: 'eq', value: '$currentUser.id' } },
        create: { when: { field: 'owner_id', operator: 'eq', value: '$currentUser.id' } },
      },
    },
  ],
} as const

/** The tickets as stored, in a stable order. */
const storedTickets = async (
  executeQuery: (sql: string) => Promise<{ rows?: readonly unknown[] }>
): Promise<readonly unknown[]> =>
  (
    await executeQuery(
      'SELECT external_ref, subject, owner_id FROM tickets ORDER BY external_ref, subject'
    )
  ).rows ?? []

/** The stored `name` of the seeded row, read straight from the database. */
const storedName = async (
  executeQuery: (sql: string) => Promise<{ rows?: readonly { name: string }[] }>
): Promise<string | undefined> => {
  const result = await executeQuery(`SELECT name FROM employees WHERE email = '${EXISTING_EMAIL}'`)
  return result.rows?.[0]?.name
}

eachDialect('US-RECORDS-API-UPSERT-MERGE-FIELD-PERMISSION-GATE', (dialect: DatabaseDialect) => {
  test(
    'API-TABLES-RECORDS-UPSERT-MERGE-001: a merge field absent from the record is refused like a known one',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a member who may create but not update, and one existing row
      await startServerWithSchema(upsertApp, { databaseEngine: dialect })
      await createAuthenticatedMember()
      await executeQuery(
        `INSERT INTO employees (email, name) VALUES ('${EXISTING_EMAIL}', '${EXISTING_NAME}')`
      )

      // WHEN: the merge field is spelled correctly — the control, establishing
      // what the refusal looks like when the gate actually runs
      const known = await upsertOn(request, 'email')
      expect(known.status()).toBe(404)
      expect((await known.json()).code).toBe('NOT_FOUND')

      // WHEN: the same call names a merge field the record does not carry
      const unknown = await upsertOn(request, 'emial')

      // THEN: the two are indistinguishable. A different answer for the typo would tell the caller
      // which field names are real.
      expect(unknown.status()).toBe(known.status())
      expect(unknown.status()).toBe(404)

      // AND: the row the caller tried to rewrite is untouched
      expect(await storedName(executeQuery)).toBe(EXISTING_NAME)
    }
  )

  test(
    'API-TABLES-RECORDS-UPSERT-MERGE-002: a merge field present in the record but naming no column is refused like a known one',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the same member and the same existing row
      await startServerWithSchema(upsertApp, { databaseEngine: dialect })
      await createAuthenticatedMember()
      await executeQuery(
        `INSERT INTO employees (email, name) VALUES ('${EXISTING_EMAIL}', '${EXISTING_NAME}')`
      )

      const known = await upsertOn(request, 'email')
      expect(known.status()).toBe(404)

      // WHEN: the misspelled merge field IS carried by the record, so it
      // survives the WHERE-clause builder and reaches SQL as an identifier.
      // The two engines treat an unknown column name differently, so both are asked.
      const unknown = await upsertOn(request, 'emial', { emial: EXISTING_EMAIL })

      // THEN: same refusal as the correct spelling, on both engines
      expect(unknown.status()).toBe(known.status())
      expect(unknown.status()).toBe(404)
      expect(await storedName(executeQuery)).toBe(EXISTING_NAME)
    }
  )

  test(
    'API-TABLES-RECORDS-UPSERT-MERGE-003: the member can still create a genuinely new row',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the same member and the same existing row
      await startServerWithSchema(upsertApp, { databaseEngine: dialect })
      await createAuthenticatedMember()
      await executeQuery(
        `INSERT INTO employees (email, name) VALUES ('${EXISTING_EMAIL}', '${EXISTING_NAME}')`
      )

      // WHEN: the member upserts a row that matches nothing
      const response = await request.post('/api/tables/6/records/upsert', {
        data: {
          records: [{ fields: { email: 'bob@example.com', name: 'Bob' } }],
          fieldsToMergeOn: ['email'],
        },
      })

      // THEN: it is created. This is the non-vacuity control for -001 and -002:
      // without it, both would pass on a member holding no permissions at all. It also pins the
      // boundary: an unknown merge field must fail closed, a known one must keep working.
      expect(response.status()).toBe(200)
      const body = (await response.json()) as { created?: number }
      expect(body.created).toBe(1)
    }
  )

  test(
    'API-TABLES-RECORDS-UPSERT-MERGE-004: an upsert merging on a field the caller cannot read is refused with the same 404 whether or not a row matches, and writes nothing',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a clerk who may file supplier tax ids but not read them, and one supplier on file
      await startServerWithSchema(supplierApp, { databaseEngine: dialect })
      await createAuthenticatedMember({ email: 'clerk@purchasing.example' })
      await seedSupplier(executeQuery)

      // THEN (control): she cannot read the tax id on file
      const listed = await request.get('/api/tables/suppliers/records')
      expect(listed.status()).toBe(200)
      const [onFile] = ((await listed.json()) as { records: { fields: Record<string, unknown> }[] })
        .records
      expect(onFile?.fields.company).toBe('Brasserie Duval')
      expect(onFile?.fields).not.toHaveProperty('tax_id')

      // WHEN: she upserts merging on the tax id — once with the one on file, once with one nobody has
      const upsertOnTaxId = (fields: Record<string, unknown>) =>
        request.post('/api/tables/suppliers/records/upsert', {
          data: { records: [{ fields }], fieldsToMergeOn: ['tax_id'] },
        })
      const matching = await upsertOnTaxId({
        company: 'Brasserie Duval SARL',
        tax_id: ON_FILE_TAX_ID,
      })
      const unmatched = await upsertOnTaxId({
        company: 'Fromagerie Petit',
        tax_id: 'FR99000000001',
      })

      // THEN: both are refused alike, as a filter on a field she cannot read is
      expect(matching.status()).toBe(404)
      expect(unmatched.status()).toBe(404)
      const refusal = (await matching.json()) as { code?: string }
      expect(refusal.code).toBe('NOT_FOUND')
      expect(await unmatched.json()).toEqual(refusal)

      // AND: nothing was written
      const { rows } = await executeQuery('SELECT company, tax_id FROM suppliers ORDER BY company')
      expect(rows).toEqual([{ company: 'Brasserie Duval', tax_id: ON_FILE_TAX_ID }])

      // WHEN (control): she merges on a field she may read
      const byEmail = await request.post('/api/tables/suppliers/records/upsert', {
        data: {
          records: [
            { fields: { company: 'Brasserie Duval SARL', contact_email: 'achats@duval.example' } },
          ],
          fieldsToMergeOn: ['contact_email'],
        },
      })

      // THEN: it goes through as an update of the supplier on file
      expect(byEmail.status()).toBe(200)
      expect(((await byEmail.json()) as { updated?: number }).updated).toBe(1)
    }
  )

  test(
    'API-TABLES-RECORDS-UPSERT-MERGE-005: an upsert whose merge key matches only rows the caller cannot read answers as if nothing matched, and leaves those rows untouched',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: two agents who each see only their own tickets, and Alice's ticket ZD-4471
      await startServerWithSchema(supportDeskApp, { databaseEngine: dialect })
      const alice = await createAuthenticatedMember({ email: 'alice@support-desk.example' })
      const bob = await createAuthenticatedMember({ email: 'bob@support-desk.example' })
      await executeQuery(
        `INSERT INTO tickets (external_ref, subject, owner_id)
           VALUES ('ZD-4471', 'Payroll export fails', '${alice.user.id}')`
      )
      const upsertTicket = (fields: Record<string, unknown>) =>
        request.post('/api/tables/tickets/records/upsert', {
          data: { records: [{ fields }], fieldsToMergeOn: ['external_ref'], returnRecords: true },
        })

      // WHEN (control): Bob upserts a ticket under a reference no ticket has
      const fresh = await upsertTicket({
        external_ref: 'ZD-5530',
        subject: 'VPN drops every hour',
        owner_id: bob.user.id,
      })

      // THEN: it is created
      expect(fresh.status()).toBe(200)
      const freshBody = (await fresh.json()) as { created?: number; updated?: number }
      expect(freshBody.created).toBe(1)
      expect(freshBody.updated).toBe(0)

      // WHEN: Bob upserts a ticket under the reference only Alice's ticket holds
      const hidden = await upsertTicket({
        external_ref: 'ZD-4471',
        subject: 'Printer jam on floor 2',
        owner_id: bob.user.id,
      })

      // THEN: it answers exactly as the unmatched one did — a new ticket of his
      expect(hidden.status()).toBe(200)
      const hiddenText = await hidden.text()
      expect(hiddenText).not.toContain('Payroll export fails')
      const hiddenBody = JSON.parse(hiddenText) as { created?: number; updated?: number }
      expect(hiddenBody.created).toBe(1)
      expect(hiddenBody.updated).toBe(0)

      // AND: Alice's ticket is untouched, and Bob's sits beside it
      expect(await storedTickets(executeQuery)).toEqual([
        { external_ref: 'ZD-4471', subject: 'Payroll export fails', owner_id: alice.user.id },
        { external_ref: 'ZD-4471', subject: 'Printer jam on floor 2', owner_id: bob.user.id },
        { external_ref: 'ZD-5530', subject: 'VPN drops every hour', owner_id: bob.user.id },
      ])
    }
  )

  test(
    'API-TABLES-RECORDS-UPSERT-MERGE-006: an overwrite import matching on a field the caller cannot read is refused with the same 404 whether or not a row matches, and writes nothing',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the clerk who may file tax ids but not read them, and one supplier on file
      await startServerWithSchema(supplierApp, { databaseEngine: dialect })
      await createAuthenticatedMember({ email: 'clerk@purchasing.example' })
      await seedSupplier(executeQuery)

      // WHEN: she imports a supplier file overwriting duplicates by tax id —
      // once with the tax id on file, once with one nobody has
      const importByTaxId = (fields: Record<string, unknown>) =>
        request.post('/api/tables/suppliers/records/import', {
          data: { records: [{ fields }], strategy: 'overwrite', mergeOn: 'tax_id' },
        })
      const matching = await importByTaxId({
        company: 'Brasserie Duval SARL',
        tax_id: ON_FILE_TAX_ID,
      })
      const unmatched = await importByTaxId({
        company: 'Fromagerie Petit',
        tax_id: 'FR99000000001',
      })

      // THEN: both are refused alike
      expect(matching.status()).toBe(404)
      expect(unmatched.status()).toBe(404)
      const refusal = (await matching.json()) as { code?: string }
      expect(refusal.code).toBe('NOT_FOUND')
      expect(await unmatched.json()).toEqual(refusal)

      // AND: nothing was written
      const { rows } = await executeQuery('SELECT company, tax_id FROM suppliers ORDER BY company')
      expect(rows).toEqual([{ company: 'Brasserie Duval', tax_id: ON_FILE_TAX_ID }])

      // WHEN (control): she overwrites by a field she may read
      const byEmail = await request.post('/api/tables/suppliers/records/import', {
        data: {
          records: [
            { fields: { company: 'Brasserie Duval SARL', contact_email: 'achats@duval.example' } },
          ],
          strategy: 'overwrite',
          mergeOn: 'contact_email',
        },
      })

      // THEN: the supplier on file is updated
      expect(byEmail.status()).toBe(200)
      expect(await byEmail.json()).toEqual({ created: 0, updated: 1, skipped: 0 })
    }
  )

  test(
    'API-TABLES-RECORDS-UPSERT-MERGE-007: an overwrite import whose rows match only records the caller cannot read creates them as new rows, and leaves those records untouched',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: two agents who each see only their own tickets, and Alice's ticket ZD-4471
      await startServerWithSchema(supportDeskApp, { databaseEngine: dialect })
      const alice = await createAuthenticatedMember({ email: 'alice@support-desk.example' })
      const bob = await createAuthenticatedMember({ email: 'bob@support-desk.example' })
      await executeQuery(
        `INSERT INTO tickets (external_ref, subject, owner_id)
           VALUES ('ZD-4471', 'Payroll export fails', '${alice.user.id}')`
      )

      // WHEN: Bob imports his help-desk export overwriting duplicates by reference —
      // one reference only Alice's ticket holds, one no ticket has
      const imported = await request.post('/api/tables/tickets/records/import', {
        data: {
          records: [
            {
              fields: {
                external_ref: 'ZD-4471',
                subject: 'Printer jam on floor 2',
                owner_id: bob.user.id,
              },
            },
            {
              fields: {
                external_ref: 'ZD-5530',
                subject: 'VPN drops every hour',
                owner_id: bob.user.id,
              },
            },
          ],
          strategy: 'overwrite',
          mergeOn: 'external_ref',
        },
      })

      // THEN: both rows are created, as if nothing matched
      expect(imported.status()).toBe(200)
      expect(await imported.json()).toEqual({ created: 2, updated: 0, skipped: 0 })

      // AND: Alice's ticket is untouched, and Bob's sit beside it
      expect(await storedTickets(executeQuery)).toEqual([
        { external_ref: 'ZD-4471', subject: 'Payroll export fails', owner_id: alice.user.id },
        { external_ref: 'ZD-4471', subject: 'Printer jam on floor 2', owner_id: bob.user.id },
        { external_ref: 'ZD-5530', subject: 'VPN drops every hour', owner_id: bob.user.id },
      ])
    }
  )
})

eachDialect('API-TABLES-RECORDS-UPSERT-MERGE-REGRESSION', (dialect: DatabaseDialect) => {
  test(
    'API-TABLES-RECORDS-UPSERT-MERGE-REGRESSION: an unresolvable merge field never bypasses the update gate',
    { tag: ['@regression', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      await test.step('Setup: a create-only member and one existing row', async () => {
        await startServerWithSchema(upsertApp, { databaseEngine: dialect })
        await createAuthenticatedMember()
        await executeQuery(
          `INSERT INTO employees (email, name) VALUES ('${EXISTING_EMAIL}', '${EXISTING_NAME}')`
        )
      })

      await test.step('API-TABLES-RECORDS-UPSERT-MERGE-001: a merge field absent from the record is refused like a known one', async () => {
        const known = await upsertOn(request, 'email')
        expect(known.status()).toBe(404)
        const unknown = await upsertOn(request, 'emial')
        expect(unknown.status()).toBe(known.status())
        expect(unknown.status()).toBe(404)
        expect(await storedName(executeQuery)).toBe(EXISTING_NAME)
      })

      await test.step('API-TABLES-RECORDS-UPSERT-MERGE-002: a merge field present in the record but naming no column is refused like a known one', async () => {
        const unknown = await upsertOn(request, 'emial', { emial: EXISTING_EMAIL })
        expect(unknown.status()).toBe(404)
        expect(await storedName(executeQuery)).toBe(EXISTING_NAME)
      })

      await test.step('API-TABLES-RECORDS-UPSERT-MERGE-003: the member can still create a genuinely new row', async () => {
        const response = await request.post('/api/tables/6/records/upsert', {
          data: {
            records: [{ fields: { email: 'bob@example.com', name: 'Bob' } }],
            fieldsToMergeOn: ['email'],
          },
        })
        expect(response.status()).toBe(200)
        const body = (await response.json()) as { created?: number }
        expect(body.created).toBe(1)
      })

      await test.step('API-TABLES-RECORDS-UPSERT-MERGE-004 + API-TABLES-RECORDS-UPSERT-MERGE-006: merging on a field the caller cannot read is refused alike, matched or not', async () => {
        await startServerWithSchema(supplierApp, { databaseEngine: dialect, freshDatabase: true })
        await createAuthenticatedMember({ email: 'clerk@purchasing.example' })
        await seedSupplier(executeQuery)
        const answers = [
          await upsertSupplierOnTaxId(request, ON_FILE_TAX_ID),
          await upsertSupplierOnTaxId(request, 'FR99000000001'),
          await importSupplierByTaxId(request, ON_FILE_TAX_ID),
          await importSupplierByTaxId(request, 'FR99000000001'),
        ]
        const bodies = await Promise.all(answers.map((answer) => answer.json()))
        expect(answers.map((answer) => answer.status())).toEqual([404, 404, 404, 404])
        expect(new Set(bodies.map((body) => JSON.stringify(body))).size).toBe(1)
        const { rows } = await executeQuery(
          'SELECT company, tax_id FROM suppliers ORDER BY company'
        )
        expect(rows).toEqual([{ company: 'Brasserie Duval', tax_id: ON_FILE_TAX_ID }])
      })

      await test.step('API-TABLES-RECORDS-UPSERT-MERGE-005 + API-TABLES-RECORDS-UPSERT-MERGE-007: a key matching only hidden rows is a create, and the hidden row is untouched', async () => {
        await startServerWithSchema(supportDeskApp, {
          databaseEngine: dialect,
          freshDatabase: true,
        })
        const alice = await createAuthenticatedMember({ email: 'alice@support-desk.example' })
        const bob = await createAuthenticatedMember({ email: 'bob@support-desk.example' })
        await executeQuery(
          `INSERT INTO tickets (external_ref, subject, owner_id)
             VALUES ('ZD-4471', 'Payroll export fails', '${alice.user.id}')`
        )
        const upserted = await request.post('/api/tables/tickets/records/upsert', {
          data: {
            records: [
              {
                fields: {
                  external_ref: 'ZD-4471',
                  subject: 'Printer jam on floor 2',
                  owner_id: bob.user.id,
                },
              },
            ],
            fieldsToMergeOn: ['external_ref'],
          },
        })
        expect(upserted.status()).toBe(200)
        expect(await upserted.json()).toMatchObject({ created: 1, updated: 0 })
        const imported = await request.post('/api/tables/tickets/records/import', {
          data: {
            records: [
              {
                fields: {
                  external_ref: 'ZD-4471',
                  subject: 'Badge reader offline',
                  owner_id: bob.user.id,
                },
              },
            ],
            strategy: 'overwrite',
            mergeOn: 'external_ref',
          },
        })
        expect(imported.status()).toBe(200)
        // Bob's own ZD-4471 is now on file, so the import updates his ticket — never Alice's
        expect(await imported.json()).toEqual({ created: 0, updated: 1, skipped: 0 })
        expect(await storedTickets(executeQuery)).toEqual([
          { external_ref: 'ZD-4471', subject: 'Badge reader offline', owner_id: bob.user.id },
          { external_ref: 'ZD-4471', subject: 'Payroll export fails', owner_id: alice.user.id },
        ])
      })
    }
  )
})
