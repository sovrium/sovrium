/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { eachDialect, test, expect } from '@/specs/fixtures'
import { expectAccepted, expectRefused } from '@/specs/helpers/two-organizations'
import type { AppEncoded } from '@/domain/models/app'
import type { TenantScene } from '@/specs/fixtures/organizations'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Unique Constraints (Composite Unique Indexes + NULL Handling)
 *
 * Source: src/domain/models/app/tables/table-unique.ts
 *
 * Test Organization:
 * 1. @spec tests - Exhaustive acceptance criteria
 *    - CUI-001 through CUI-029 (the table's unique rules: fields, condition, name, organisations, edits)
 *    - NULL-001 through NULL-007 (NULL handling, 7 tests)
 * 2. @regression test - ONE optimized integration test (multi-server workflow)
 *
 * Validation Approach:
 * - Database assertions (executeQuery fixture)
 * - PostgreSQL composite UNIQUE indexes (multi-column key, named indexes, validation)
 * - PostgreSQL NULL behavior in UNIQUE indexes (NULL != NULL per SQL standard)
 * - Unique rules with a condition for "at most one NULL" scenarios
 * - UNIQUE + CHECK constraints for conditional NULL rules
 */

/**
 * A site's pages, a tenant's slug held by the unique `rule` when one is
 * given: drafts may share a slug the published pages may not.
 */
const sitePages = (rule?: Readonly<Record<string, unknown>>) =>
  ({
    name: 'site',
    tables: [
      {
        id: 1,
        name: 'pages',
        fields: [
          { id: 1, name: 'tenant', type: 'single-line-text', required: true },
          { id: 2, name: 'slug', type: 'single-line-text', required: true },
          { id: 3, name: 'status', type: 'single-select', options: ['draft', 'published'] },
        ],
        ...(rule === undefined ? {} : { unique: [{ fields: ['tenant', 'slug'], ...rule }] }),
        permissions: { read: 'all' },
      },
    ],
  }) as never

const OPEN_TO_MEMBERS = {
  read: 'authenticated',
  create: 'authenticated',
  update: 'authenticated',
  delete: 'authenticated',
} as const

/**
 * A web host's app serving several customers. A project's name, and its number
 * within a year, are free in each organisation; a domain name has one owner
 * only, whichever organisation she is in. `domains` changes that last table,
 * `auth` how accounts are organised.
 */
const hosting = (
  domains: Partial<NonNullable<AppEncoded['tables']>[number]> = {},
  auth: Partial<NonNullable<AppEncoded['auth']>> = {}
): AppEncoded => ({
  name: 'web-host',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    ...auth,
  },
  tables: [
    {
      id: 1,
      name: 'projects',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text', required: true, unique: true },
        { id: 2, name: 'year', type: 'integer' },
        { id: 3, name: 'number', type: 'integer' },
      ],
      unique: [{ fields: ['year', 'number'] }],
      permissions: OPEN_TO_MEMBERS,
    },
    {
      id: 2,
      name: 'domains',
      fields: [
        { id: 1, name: 'hostname', type: 'single-line-text', required: true },
        { id: 2, name: 'registrar', type: 'single-line-text' },
      ],
      unique: [{ fields: ['hostname'], across: 'all-organizations' }],
      permissions: OPEN_TO_MEMBERS,
      ...domains,
    },
  ],
})

const SEVERAL_CUSTOMERS = { organizations: {} } as const

type Caller = TenantScene['people']['memberA']

const recordsOf = (table: string) => `/api/tables/${table}/records`

/** File a record as a person; its id once created. */
const fileRecord = async ({ request, name }: Caller, table: string, fields: object) => {
  const response = await request.post(recordsOf(table), { data: { fields } })
  const text = await response.text()
  expect(response.status(), `${name}, ${table} ${JSON.stringify(fields)}: ${text}`).toBe(201)
  return String((JSON.parse(text) as { id: string | number }).id)
}

/** She may not file this record, the value being taken; what she is told. */
const expectTaken = async ({ request, name }: Caller, table: string, fields: object) => {
  const response = await request.post(recordsOf(table), { data: { fields } })
  const text = await response.text()
  expect(response.status(), `${name}, ${table} ${JSON.stringify(fields)}: ${text}`).toBe(409)
  return text
}

/** 020 */
const expectUniqueInsideEach = async ({ people }: TenantScene): Promise<void> => {
  const { memberA, ownerA, memberB } = people
  await fileRecord(memberB, 'projects', { name: 'website', year: 2026, number: 12 })
  await fileRecord(memberA, 'projects', { name: 'website', year: 2026, number: 12 })

  expect(await expectTaken(ownerA, 'projects', { name: 'website', year: 2027 })).toContain('name')
  await expectTaken(ownerA, 'projects', { name: 'newsletter', year: 2026, number: 12 })
  await fileRecord(ownerA, 'projects', { name: 'newsletter', year: 2026, number: 13 })
}

/** 021 */
const expectOneOwnerAcrossAll = async ({ people, organizations }: TenantScene): Promise<void> => {
  const { memberA, memberB } = people
  const held = { hostname: 'harbour.example', registrar: 'Feldspar Registry' }
  const taken = await fileRecord(memberB, 'domains', held)
  const hers = await fileRecord(memberA, 'domains', { hostname: 'quarry.example' })

  const request = { hostname: held.hostname, registrar: 'Quartzite Names' }
  const told = await expectTaken(memberA, 'domains', request)
  const renamed = await memberA.request.patch(`${recordsOf('domains')}/${hers}`, {
    data: { fields: { hostname: held.hostname } },
  })
  const toldAgain = await renamed.text()
  expect(renamed.status(), toldAgain).toBe(409)
  for (const answer of [told, toldAgain]) {
    expect(answer).toContain('hostname')
    expect(answer).not.toContain('Feldspar')
    expect(answer).not.toContain(organizations.b.name)
    expect(answer).not.toContain(organizations.b.id)
  }
  expect(await (await memberA.request.get(recordsOf('domains'))).text()).not.toContain('Feldspar')

  const given = await memberB.request.delete(`${recordsOf('domains')}/${taken}`)
  expect(given.status()).toBe(204)
  await fileRecord(memberA, 'domains', request)
}

/** 022 */
const expectAcrossMakesSense = async (): Promise<void> => {
  await expectAccepted(hosting({}, SEVERAL_CUSTOMERS), 'on a table of each organisation')
  await expectRefused(
    hosting(),
    ['domains', 'across all-organizations', 'declares no auth.organizations'],
    'an app serving no organisations'
  )
  await expectRefused(
    hosting(
      { permissions: { read: 'authenticated', create: ['admin'] } },
      { organizations: { sharedTables: ['domains'] } }
    ),
    ['domains', 'is shared by every organisation', 'Remove across'],
    'a table every organisation shares'
  )
}

type UniqueRules = NonNullable<NonNullable<AppEncoded['tables']>[number]['unique']>

/** A town's directory of shops, holding whichever unique rules are given. */
const shopDirectory = (unique?: UniqueRules): AppEncoded => ({
  name: 'high-street',
  tables: [
    {
      id: 1,
      name: 'shops',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        { id: 2, name: 'city', type: 'single-line-text' },
        { id: 3, name: 'web_address', type: 'single-line-text' },
        { id: 4, name: 'phone', type: 'single-line-text' },
      ],
      ...(unique === undefined ? {} : { unique }),
      permissions: { read: 'all' },
    },
  ],
})

const ONE_WEB_ADDRESS = { fields: ['web_address'], name: 'one_web_address' }

type Shop = readonly [name: string, city: string, webAddress: string, phone: string]

const shopInsert = (shop: Shop): string =>
  `INSERT INTO shops (name, city, web_address, phone) VALUES (${shop.map((value) => `'${value}'`).join(', ')})`

const HARBOUR_BAKERY: Shop = ['Harbour Bakery', 'Brest', 'harbour-bakery.example', '02 61 91 00 01']

/** File each of these shops; which of them a unique rule refused, by what each one repeats. */
const refusedAmong = async (
  executeQuery: ExecuteQueryFn,
  shops: Readonly<Record<string, Shop>>
): Promise<readonly string[]> => {
  const refused: string[] = []
  for (const [repeats, shop] of Object.entries(shops)) {
    try {
      await executeQuery(shopInsert(shop))
    } catch (error) {
      expect(String(error)).toMatch(/unique/i)
      refused.push(repeats)
    }
  }
  return refused
}

/** The names of the unique indexes the database holds on the shops, its key left out. */
const uniqueIndexesOnShops = async (
  executeQuery: ExecuteQueryFn,
  dialect: 'sqlite' | 'postgres'
): Promise<readonly string[]> =>
  (
    await executeQuery(
      dialect === 'sqlite'
        ? `SELECT name FROM pragma_index_list('shops') WHERE "unique" = 1 AND origin = 'c' ORDER BY name`
        : `SELECT indexname AS name FROM pg_indexes WHERE tablename = 'shops' AND indexdef LIKE 'CREATE UNIQUE INDEX%' AND indexname NOT LIKE '%_pkey' ORDER BY indexname`
    )
  ).rows.map((row) => String(row.name))

/** The hostname rule of the web host, under a name of its own. */
const hostnameRule = (across: boolean): Parameters<typeof hosting>[0] => ({
  unique: [
    {
      fields: ['hostname'],
      name: 'one_hostname',
      ...(across ? { across: 'all-organizations' as const } : {}),
    },
  ],
})

/** 028, on a scene started with `hostnameRule(true)` */
const expectReachFollowsTheRule = async ({ people, restart }: TenantScene): Promise<void> => {
  const { ownerA, memberA, memberB } = people
  const site = { hostname: 'lighthouse.example' }
  await fileRecord(memberB, 'domains', site)
  await expectTaken(memberA, 'domains', site)

  await restart({ app: hosting(hostnameRule(false), SEVERAL_CUSTOMERS) })
  const hers = await fileRecord(memberA, 'domains', site)
  await expectTaken(ownerA, 'domains', site)

  const given = await memberA.request.delete(`${recordsOf('domains')}/${hers}`)
  expect(given.status()).toBe(204)
  await restart({ app: hosting(hostnameRule(true), SEVERAL_CUSTOMERS) })
  await expectTaken(memberA, 'domains', site)
}

test.describe('US-TABLES-UNIQUE-CONSTRAINTS: Composite Unique Indexes and NULL Handling', () => {
  // ============================================================================
  // @spec tests - CUI-001 through CUI-013 (composite unique indexes)
  // ============================================================================

  test(
    'APP-TABLES-UNIQUECONSTRAINTS-CUI-001: a unique rule without a name gets the name the engine gives it: uq_, the table, its fields and its position',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: memberships whose user and organisation pair is unique, the rule unnamed
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'memberships',
            fields: [
              { id: 1, name: 'user_id', type: 'integer', required: true },
              { id: 2, name: 'org_id', type: 'integer', required: true },
            ],
            unique: [{ fields: ['user_id', 'org_id'] }],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: querying for unique indexes over the pair
      const result = await executeQuery(
        `SELECT indexname FROM pg_indexes WHERE tablename = 'memberships' AND indexdef LIKE 'CREATE UNIQUE INDEX%(user_id, org_id)%'`
      )

      // THEN: one index holds the rule, under the name the engine gave it
      expect(result.rows).toEqual([{ indexname: 'uq_memberships_user_id_org_id__0' }])
    }
  )

  test(
    'APP-TABLES-UNIQUECONSTRAINTS-CUI-002: update to duplicate combination returns constraint error',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a table with composite unique on (dept, employee_id) and two records
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'assignments',
            fields: [
              { id: 1, name: 'dept', type: 'single-line-text', required: true },
              { id: 2, name: 'employee_id', type: 'integer', required: true },
            ],
            unique: [{ fields: ['dept', 'employee_id'] }],
            permissions: { read: 'all' },
          },
        ],
      })

      await executeQuery(
        `INSERT INTO assignments (dept, employee_id) VALUES ('engineering', 1), ('marketing', 1)`
      )

      // WHEN: updating the marketing record to engineering (creating a duplicate)
      // THEN: update fails with constraint violation
      await expect(
        executeQuery(`UPDATE assignments SET dept = 'engineering' WHERE dept = 'marketing'`)
      ).rejects.toThrow(/duplicate key value violates unique constraint/)
    }
  )

  test(
    'APP-TABLES-UNIQUECONSTRAINTS-CUI-003: a unique rule over two fields rejects a duplicate combination and allows a distinct one',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: projects whose code and version pair is unique
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'projects',
            fields: [
              { id: 1, name: 'code', type: 'single-line-text' },
              { id: 2, name: 'version', type: 'single-line-text' },
            ],
            unique: [{ fields: ['code', 'version'] }],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting duplicate combination
      await executeQuery(`INSERT INTO projects (code, version) VALUES ('PRJ-001', 'v1.0')`)

      // THEN: constraint is enforced
      await expect(
        executeQuery(`INSERT INTO projects (code, version) VALUES ('PRJ-001', 'v1.0')`)
      ).rejects.toThrow(/duplicate key value violates unique constraint/)

      // Different version is allowed
      const result = await executeQuery(
        `INSERT INTO projects (code, version) VALUES ('PRJ-001', 'v2.0') RETURNING id`
      )
      expect(result.rows[0]).toHaveProperty('id')
    }
  )

  test(
    'APP-TABLES-UNIQUECONSTRAINTS-CUI-004: a named unique rule over two fields is an index listed in pg_indexes under its name',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: tags whose category and label pair is unique, the rule named idx_tag_unique
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'tags',
            fields: [
              { id: 1, name: 'category', type: 'single-line-text' },
              { id: 2, name: 'label', type: 'single-line-text' },
            ],
            unique: [{ fields: ['category', 'label'], name: 'idx_tag_unique' }],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: checking the index exists
      const result = await executeQuery(
        `SELECT indexname FROM pg_indexes WHERE tablename = 'tags' AND indexname = 'idx_tag_unique'`
      )

      // THEN: the index exists
      expect(result.rows[0]).toMatchObject({ indexname: 'idx_tag_unique' })
    }
  )

  test(
    'APP-TABLES-UNIQUECONSTRAINTS-CUI-005: should reject with unique constraint violation error when attempting to insert duplicate combination',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with composite unique constraint on (email, tenant_id)
      // WHEN: attempting to insert duplicate combination
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'users',
            fields: [
              {
                id: 1,
                name: 'email',
                type: 'email',
              },
              {
                id: 2,
                name: 'tenant_id',
                type: 'integer',
              },
            ],
            unique: [{ fields: ['email', 'tenant_id'], name: 'idx_user_email_tenant' }],
            permissions: { read: 'all' },
          },
        ],
      })

      await executeQuery(`INSERT INTO users (email, tenant_id) VALUES ('alice@example.com', 1)`)

      // THEN: PostgreSQL rejects with unique constraint violation error

      // Duplicate (email, tenant_id) combination rejected
      await expect(
        executeQuery(`INSERT INTO users (email, tenant_id) VALUES ('alice@example.com', 1)`)
      ).rejects.toThrow(/duplicate key value violates unique constraint "idx_user_email_tenant"/)

      // Same email with different tenant_id is allowed
      const result = await executeQuery(
        `INSERT INTO users (email, tenant_id) VALUES ('alice@example.com', 2) RETURNING id`
      )
      // THEN: assertion
      // Note: id=3 because SERIAL sequences increment even when INSERTs fail (PostgreSQL standard behavior)
      expect(result.rows[0]).toMatchObject({ id: 3 })
    }
  )

  test(
    'APP-TABLES-UNIQUECONSTRAINTS-CUI-006: should allow duplicates without constraint when table has empty array',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table without unique constraints (empty array)
      // WHEN: inserting duplicate values
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'products',
            fields: [
              {
                id: 1,
                name: 'sku',
                type: 'single-line-text',
              },
              {
                id: 2,
                name: 'name',
                type: 'single-line-text',
              },
            ],
            permissions: { read: 'all' },
            // No unique rule
          },
        ],
      })

      await executeQuery(`INSERT INTO products (sku, name) VALUES ('ABC123', 'Widget')`)

      // THEN: PostgreSQL allows duplicates without constraint

      // Duplicate SKU allowed when no unique constraint
      const result = await executeQuery(
        `INSERT INTO products (sku, name) VALUES ('ABC123', 'Different Widget') RETURNING id`
      )
      // THEN: assertion
      expect(result.rows[0]).toMatchObject({ id: 2 })
    }
  )

  test(
    'APP-TABLES-UNIQUECONSTRAINTS-CUI-007: should create a composite unique index for a unique rule over 2 fields',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a unique rule over 2 fields
      // WHEN: creating the rule on (last_name, first_name)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'contacts',
            fields: [
              {
                id: 1,
                name: 'first_name',
                type: 'single-line-text',
              },
              {
                id: 2,
                name: 'last_name',
                type: 'single-line-text',
              },
            ],
            unique: [{ fields: ['last_name', 'first_name'], name: 'idx_contacts_name' }],
            permissions: { read: 'all' },
          },
        ],
      })

      // THEN: PostgreSQL creates composite unique index

      // Index created successfully
      const constraint = await executeQuery(
        `SELECT indexname FROM pg_indexes WHERE tablename = 'contacts' AND indexname = 'idx_contacts_name'`
      )
      // THEN: assertion
      expect(constraint.rows[0]).toMatchObject({ indexname: 'idx_contacts_name' })

      // Constraint enforces uniqueness on both fields
      const insert = await executeQuery(
        `INSERT INTO contacts (first_name, last_name) VALUES ('John', 'Doe'), ('John', 'Smith'), ('Jane', 'Doe') RETURNING id`
      )
      // THEN: assertion
      expect(insert.rows[2]).toMatchObject({ id: 3 })
    }
  )

  test(
    'APP-TABLES-UNIQUECONSTRAINTS-CUI-008: should create multi-column unique index with 3+ fields',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: unique constraint with 3+ fields
      // WHEN: creating constraint on (country, state, city)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 4,
            name: 'locations',
            fields: [
              {
                id: 1,
                name: 'country',
                type: 'single-line-text',
              },
              {
                id: 2,
                name: 'state',
                type: 'single-line-text',
              },
              {
                id: 3,
                name: 'city',
                type: 'single-line-text',
              },
            ],
            unique: [{ fields: ['country', 'state', 'city'], name: 'idx_location' }],
            permissions: { read: 'all' },
          },
        ],
      })

      await executeQuery(
        `INSERT INTO locations (country, state, city) VALUES ('USA', 'California', 'San Francisco')`
      )

      // THEN: PostgreSQL creates multi-column unique index

      // Duplicate triple rejected
      await expect(
        executeQuery(
          `INSERT INTO locations (country, state, city) VALUES ('USA', 'California', 'San Francisco')`
        )
      ).rejects.toThrow(/duplicate key value violates unique constraint "idx_location"/)

      // Different city with same country/state allowed
      const result = await executeQuery(
        `INSERT INTO locations (country, state, city) VALUES ('USA', 'California', 'Los Angeles') RETURNING id`
      )
      // THEN: assertion
      // Note: id=3 because SERIAL sequences increment even when INSERTs fail (PostgreSQL standard behavior)
      expect(result.rows[0]).toMatchObject({ id: 3 })
    }
  )

  test(
    'APP-TABLES-UNIQUECONSTRAINTS-CUI-009: should accept index name matching pattern when creating unique index with valid name',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: index name matching pattern '^idx_[a-z][a-z0-9_]*$'
      // WHEN: creating unique index with valid name
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 5,
            name: 'items',
            fields: [
              {
                id: 1,
                name: 'code',
                type: 'single-line-text',
              },
              {
                id: 2,
                name: 'category',
                type: 'single-line-text',
              },
            ],
            unique: [{ fields: ['code', 'category'], name: 'idx_item_code_category' }],
            permissions: { read: 'all' },
          },
        ],
      })

      // THEN: PostgreSQL accepts index name

      // Index created with snake_case name
      const constraint = await executeQuery(
        `SELECT indexname FROM pg_indexes WHERE tablename = 'items' AND indexname = 'idx_item_code_category'`
      )
      // THEN: assertion
      expect(constraint.rows[0]).toMatchObject({ indexname: 'idx_item_code_category' })
    }
  )

  test(
    'APP-TABLES-UNIQUECONSTRAINTS-CUI-010: should refuse a unique rule name that is not lowercase letters, digits and underscores starting with a letter, saying what a name may hold',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: items whose code and category pair is unique, the rule named
      // Idx_Item_Code with capital letters
      // WHEN: the app starts
      // THEN: it is refused, the sentence saying what a unique index name holds
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 6,
              name: 'items',
              fields: [
                { id: 1, name: 'code', type: 'single-line-text' },
                { id: 2, name: 'category', type: 'single-line-text' },
              ],
              unique: [{ fields: ['code', 'category'], name: 'Idx_Item_Code' }],
              permissions: { read: 'all' },
            },
          ],
        })
      ).rejects.toThrow(/A unique index name is lowercase letters, digits and underscores/)
    }
  )

  test(
    'APP-TABLES-UNIQUECONSTRAINTS-CUI-011: should preserve index name exactly as created when querying metadata',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: unique index with specific name
      // WHEN: querying index metadata
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 7,
            name: 'preserved_names',
            fields: [
              {
                id: 1,
                name: 'col1',
                type: 'single-line-text',
              },
              {
                id: 2,
                name: 'col2',
                type: 'single-line-text',
              },
            ],
            unique: [{ fields: ['col1', 'col2'], name: 'idx_preserved_test' }],
            permissions: { read: 'all' },
          },
        ],
      })

      // THEN: index name is preserved exactly as created

      // Index name retrieved matches original
      const constraint = await executeQuery(
        `SELECT indexname FROM pg_indexes WHERE tablename = 'preserved_names' AND indexname = 'idx_preserved_test'`
      )
      // THEN: assertion
      expect(constraint.rows[0]).toMatchObject({ indexname: 'idx_preserved_test' })
    }
  )

  test(
    'APP-TABLES-UNIQUECONSTRAINTS-CUI-012: should refuse a unique rule naming a field the table does not have, naming the rule and the field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: users whose unique rule names a tenant_id the table does not have
      // WHEN: the app starts
      // THEN: it is refused, naming the rule by its position and the missing field
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'email', type: 'email' },
              ],
              unique: [{ fields: ['tenant_id', 'email'] }], // 'tenant_id' doesn't exist!
            },
          ],
        })
      ).rejects.toThrow(
        'Unique constraint unique[0] (fields: tenant_id, email) references non-existent field "tenant_id"'
      )
    }
  )

  test(
    'APP-TABLES-UNIQUECONSTRAINTS-CUI-013: should refuse two unique rules of one table under the same name, naming the name',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: users whose rule over the name and the email and whose rule
      // over the name and the phone both take the name uq_users_contact
      // WHEN: the app starts
      // THEN: it is refused at validation, naming the name both rules take,
      // rather than building one index and silently dropping the other rule
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'users',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'email', type: 'email' },
                { id: 3, name: 'phone', type: 'phone-number' },
              ],
              unique: [
                { fields: ['name', 'email'], name: 'uq_users_contact' },
                { fields: ['name', 'phone'], name: 'uq_users_contact' },
              ],
            },
          ],
        })
      ).rejects.toThrow(/uq_users_contact/)
    }
  )

  // ============================================================================
  // @spec tests - NULL-001 through NULL-007 (NULL handling)
  // ============================================================================

  test(
    'APP-TABLES-UNIQUECONSTRAINTS-NULL-001: should allow multiple NULL values in UNIQUE column per SQL standard',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with UNIQUE constraint on nullable column
      // WHEN: inserting multiple rows with NULL email
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'contacts',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text', required: true },
              { id: 2, name: 'email', type: 'email', unique: true, required: false },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // THEN: PostgreSQL allows all (NULL != NULL per SQL standard)

      await executeQuery(`INSERT INTO contacts (name, email) VALUES ('Alice', NULL)`)
      await executeQuery(`INSERT INTO contacts (name, email) VALUES ('Bob', NULL)`)
      await executeQuery(`INSERT INTO contacts (name, email) VALUES ('Charlie', NULL)`)

      // All three records inserted successfully
      const nullCount = await executeQuery(
        `SELECT COUNT(*) as count FROM contacts WHERE email IS NULL`
      )
      // THEN: assertion
      expect(nullCount.rows[0]).toMatchObject({ count: '3' })

      // Duplicate non-NULL email still rejected
      await executeQuery(`INSERT INTO contacts (name, email) VALUES ('Dave', 'dave@example.com')`)
      await expect(
        executeQuery(`INSERT INTO contacts (name, email) VALUES ('Eve', 'dave@example.com')`)
      ).rejects.toThrow(/duplicate key value violates unique constraint/)
    }
  )

  test(
    'APP-TABLES-UNIQUECONSTRAINTS-NULL-002: should allow multiple NULL combinations in composite UNIQUE constraint',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: composite UNIQUE constraint on (email, tenant_id)
      // WHEN: inserting rows with NULL in composite key
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'users',
            fields: [
              { id: 1, name: 'tenant_id', type: 'integer', required: false },
              { id: 2, name: 'email', type: 'email', required: false },
            ],
            unique: [{ fields: ['tenant_id', 'email'], name: 'idx_users_tenant_email' }],
            permissions: { read: 'all' },
          },
        ],
      })

      // THEN: PostgreSQL allows multiple NULL combinations

      // Both columns NULL (allowed multiple times)
      await executeQuery(`INSERT INTO users (tenant_id, email) VALUES (NULL, NULL)`)
      await executeQuery(`INSERT INTO users (tenant_id, email) VALUES (NULL, NULL)`)

      // One column NULL (allowed multiple times)
      await executeQuery(`INSERT INTO users (tenant_id, email) VALUES (1, NULL)`)
      await executeQuery(`INSERT INTO users (tenant_id, email) VALUES (1, NULL)`)

      // Verify all inserted
      const totalCount = await executeQuery(`SELECT COUNT(*) as count FROM users`)
      // THEN: assertion
      expect(totalCount.rows[0]).toMatchObject({ count: '4' })

      // Non-NULL combination still enforces uniqueness
      await executeQuery(`INSERT INTO users (tenant_id, email) VALUES (1, 'test@example.com')`)
      await expect(
        executeQuery(`INSERT INTO users (tenant_id, email) VALUES (1, 'test@example.com')`)
      ).rejects.toThrow(/duplicate key value violates unique constraint/)
    }
  )

  test(
    'APP-TABLES-UNIQUECONSTRAINTS-NULL-003: should enforce unique non-NULL values while allowing multiple NULLs',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: optional phone field with UNIQUE constraint
      // WHEN: mixing NULL and non-NULL values
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'profiles',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text', required: true },
              { id: 2, name: 'phone', type: 'phone-number', unique: true, required: false },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // THEN: PostgreSQL enforces uniqueness for non-NULL, allows multiple NULLs

      await executeQuery(`INSERT INTO profiles (name, phone) VALUES ('Alice', '+1-555-0001')`)
      await executeQuery(`INSERT INTO profiles (name, phone) VALUES ('Bob', NULL)`)
      await executeQuery(`INSERT INTO profiles (name, phone) VALUES ('Charlie', NULL)`)
      await executeQuery(`INSERT INTO profiles (name, phone) VALUES ('Dave', '+1-555-0002')`)

      // Duplicate non-NULL phone rejected
      await expect(
        executeQuery(`INSERT INTO profiles (name, phone) VALUES ('Eve', '+1-555-0001')`)
      ).rejects.toThrow(/duplicate key value violates unique constraint/)

      // Additional NULL phone allowed
      const insertNull = await executeQuery(
        `INSERT INTO profiles (name, phone) VALUES ('Eve', NULL) RETURNING id`
      )
      // THEN: assertion - verify insert succeeded (ID is non-zero)
      expect(insertNull.rows[0].id).toBeGreaterThan(0)
    }
  )

  test(
    'APP-TABLES-UNIQUECONSTRAINTS-NULL-004: should document required+unique differs from optional+unique behavior',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: two tables - one with required unique, one with optional unique
      // WHEN: attempting to insert NULL values
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'required_unique',
            fields: [{ id: 1, name: 'email', type: 'email', unique: true, required: true }],
            permissions: { read: 'all' },
          },
          {
            id: 2,
            name: 'optional_unique',
            fields: [{ id: 1, name: 'email', type: 'email', unique: true, required: false }],
            permissions: { read: 'all' },
          },
        ],
      })

      // THEN: required unique field enforces NOT NULL + UNIQUE

      // NULL values rejected in required+unique field
      await expect(
        executeQuery(`INSERT INTO required_unique (email) VALUES (NULL)`)
      ).rejects.toThrow(/violates not-null constraint/)

      await executeQuery(`INSERT INTO required_unique (email) VALUES ('test@example.com')`)
      await expect(
        executeQuery(`INSERT INTO required_unique (email) VALUES ('test@example.com')`)
      ).rejects.toThrow(/duplicate key value violates unique constraint/)

      // THEN: optional unique field allows NULL (multiple times)

      await executeQuery(`INSERT INTO optional_unique (email) VALUES (NULL)`)
      await executeQuery(`INSERT INTO optional_unique (email) VALUES (NULL)`)

      const nullCount = await executeQuery(
        `SELECT COUNT(*) as count FROM optional_unique WHERE email IS NULL`
      )
      // THEN: assertion
      expect(nullCount.rows[0]).toMatchObject({ count: '2' })
    }
  )

  test(
    'APP-TABLES-UNIQUECONSTRAINTS-NULL-005: should hold a unique rule with the condition username IS NOT NULL only among the records with a username',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: accounts whose username is unique among the accounts that have one,
      // a unique rule with the condition username IS NOT NULL
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'accounts',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text', required: true },
              { id: 2, name: 'username', type: 'single-line-text', required: false },
            ],
            unique: [
              {
                fields: ['username'],
                where: 'username IS NOT NULL', // the rule leaves out the accounts with no username
                name: 'idx_accounts_username_unique',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting multiple records with NULL usernames

      await executeQuery(`INSERT INTO accounts (name, username) VALUES ('Alice', NULL)`)
      await executeQuery(`INSERT INTO accounts (name, username) VALUES ('Bob', NULL)`)
      await executeQuery(`INSERT INTO accounts (name, username) VALUES ('Charlie', NULL)`)

      const nullCount = await executeQuery(
        `SELECT COUNT(*) as count FROM accounts WHERE username IS NULL`
      )
      // THEN: assertion
      expect(nullCount.rows[0]).toMatchObject({ count: '3' })

      // Non-NULL usernames still unique
      await executeQuery(`INSERT INTO accounts (name, username) VALUES ('Dave', 'alice')`)
      await expect(
        executeQuery(`INSERT INTO accounts (name, username) VALUES ('Eve', 'alice')`)
      ).rejects.toThrow(/duplicate key value violates unique constraint/)
    }
  )

  test(
    'APP-TABLES-UNIQUECONSTRAINTS-NULL-006: should demonstrate PostgreSQL behavior when NULL used as distinct value in global settings',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table requiring NULL-aware uniqueness (treat NULL as distinct value)
      // NOTE: PostgreSQL default allows multiple (NULL, setting_key) combinations
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'settings',
            fields: [
              { id: 1, name: 'user_id', type: 'integer', required: false },
              { id: 2, name: 'setting_key', type: 'single-line-text', required: true },
              { id: 3, name: 'value', type: 'single-line-text' },
            ],
            // Application-level enforcement may be needed for "only one global setting per key"
            unique: [{ fields: ['user_id', 'setting_key'], name: 'idx_settings_user_key' }],
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: inserting multiple global settings with NULL user_id
      await executeQuery(
        `INSERT INTO settings (user_id, setting_key, value) VALUES (NULL, 'theme', 'dark')`
      )
      // PostgreSQL allows multiple NULL user_id (each NULL is distinct)
      await executeQuery(
        `INSERT INTO settings (user_id, setting_key, value) VALUES (NULL, 'theme', 'light')`
      )

      // THEN: PostgreSQL default behavior allows multiple (NULL, setting_key) combinations
      const globalSettings = await executeQuery(
        `SELECT COUNT(*) as count FROM settings WHERE user_id IS NULL AND setting_key = 'theme'`
      )
      expect(globalSettings.rows[0]).toMatchObject({ count: '2' })

      // NOTE: Application should validate "only one global setting per key" before INSERT
      // Or a unique rule over setting_key with the condition user_id IS NULL
    }
  )

  test(
    'APP-TABLES-UNIQUECONSTRAINTS-NULL-007: should combine UNIQUE and CHECK constraints for conditional NULL rules',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table with "email required if is_active = true"
      // WHEN: inactive member without email (allowed), active member without email (rejected)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'members',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text', required: true },
              { id: 2, name: 'email', type: 'email', unique: true, required: false },
              { id: 3, name: 'is_active', type: 'checkbox', default: false },
            ],
            constraints: [
              {
                name: 'chk_active_members_have_email',
                check: '(is_active = false) OR (email IS NOT NULL)',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      // THEN: inactive member without email (allowed)
      await executeQuery(
        `INSERT INTO members (name, email, is_active) VALUES ('Alice', NULL, false)`
      )

      // THEN: active member without email (rejected by CHECK constraint)
      await expect(
        executeQuery(`INSERT INTO members (name, email, is_active) VALUES ('Bob', NULL, true)`)
      ).rejects.toThrow(/violates check constraint/)

      // THEN: active member with email (allowed)
      await executeQuery(
        `INSERT INTO members (name, email, is_active) VALUES ('Charlie', 'charlie@example.com', true)`
      )

      // Unique constraint still enforced for non-NULL emails
      await expect(
        executeQuery(
          `INSERT INTO members (name, email, is_active) VALUES ('Dave', 'charlie@example.com', true)`
        )
      ).rejects.toThrow(/duplicate key value violates unique constraint/)
    }
  )

  // ============================================================================
  // @spec tests - CUI-014 onward: the table's unique rule with a condition and a name
  // ============================================================================

  test(
    'APP-TABLES-UNIQUECONSTRAINTS-CUI-014: a unique rule with a where condition holds only among the records meeting it, on PostgreSQL',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: one slug per tenant among the published pages only
      await startServerWithSchema(sitePages({ where: "status = 'published'" }))

      // WHEN: two drafts of tenant acme share the slug pricing, and one is published
      await executeQuery(
        `INSERT INTO pages (tenant, slug, status) VALUES ('acme', 'pricing', 'draft'), ('acme', 'pricing', 'draft'), ('acme', 'pricing', 'published')`
      )

      // THEN: the three are kept
      const kept = await executeQuery(
        `SELECT count(*)::int AS count FROM pages WHERE tenant = 'acme' AND slug = 'pricing'`
      )
      expect(kept.rows).toEqual([{ count: 3 }])

      // AND: a second published page with that slug is refused
      await expect(
        executeQuery(
          `INSERT INTO pages (tenant, slug, status) VALUES ('acme', 'pricing', 'published')`
        )
      ).rejects.toThrow(/duplicate key value violates unique constraint/)
    }
  )

  test(
    'APP-TABLES-UNIQUECONSTRAINTS-CUI-015: a unique rule with a where condition holds only among the records meeting it, on SQLite',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: the same rule, the app served from SQLite
      await startServerWithSchema(sitePages({ where: "status = 'published'" }), {
        databaseEngine: 'sqlite',
        mode: 'spawn',
      })

      // WHEN: two drafts and one published page of tenant acme share the slug pricing
      await executeQuery(
        `INSERT INTO pages (tenant, slug, status) VALUES ('acme', 'pricing', 'draft'), ('acme', 'pricing', 'draft'), ('acme', 'pricing', 'published')`
      )

      // THEN: the three are kept
      const kept = await executeQuery(
        `SELECT count(*) AS count FROM pages WHERE tenant = 'acme' AND slug = 'pricing'`
      )
      expect(Number(kept.rows[0]?.count)).toBe(3)

      // AND: a second published page with that slug is refused
      await expect(
        executeQuery(
          `INSERT INTO pages (tenant, slug, status) VALUES ('acme', 'pricing', 'published')`
        )
      ).rejects.toThrow(/UNIQUE constraint failed/)
    }
  )

  test(
    'APP-TABLES-UNIQUECONSTRAINTS-CUI-016: a unique rule carrying the name of an index an earlier version made keeps that index as it is',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a site upgraded from a version where its unique slug rule was
      // declared under indexes, which left uq_pages_tenant_slug on the database
      await startServerWithSchema(sitePages())
      await executeQuery(
        `CREATE UNIQUE INDEX uq_pages_tenant_slug ON pages (tenant, slug) WHERE status = 'published'`
      )
      const before = await executeQuery(
        `SELECT oid::text AS oid FROM pg_class WHERE relname = 'uq_pages_tenant_slug'`
      )

      // WHEN: the rule moves to unique, keeping its name and its condition, and the app restarts
      await startServerWithSchema(
        sitePages({ where: "status = 'published'", name: 'uq_pages_tenant_slug' })
      )

      // THEN: the index is the very same one, not dropped and rebuilt
      const after = await executeQuery(
        `SELECT oid::text AS oid FROM pg_class WHERE relname = 'uq_pages_tenant_slug'`
      )
      expect(after.rows).toEqual(before.rows)
      // AND: it is the only unique index over the tenant and the slug
      const covering = await executeQuery(
        `SELECT indexname FROM pg_indexes WHERE tablename = 'pages' AND indexdef LIKE 'CREATE UNIQUE INDEX%(tenant, slug)%'`
      )
      expect(covering.rows).toEqual([{ indexname: 'uq_pages_tenant_slug' }])
    }
  )

  test(
    'APP-TABLES-UNIQUECONSTRAINTS-CUI-017: a unique rule whose where condition breaks the formula rules, or whose name starts with sovrium_, is refused',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a unique rule whose condition calls a function the formula
      // language does not have
      // WHEN: the app starts
      // THEN: it is refused, naming the rule's condition and the function
      await expect(
        startServerWithSchema(sitePages({ where: "md5(status) = 'x'" }))
      ).rejects.toThrow(/where condition[\s\S]*md5/)

      // GIVEN: a unique rule named like the indexes the engine derives
      // WHEN: the app starts
      // THEN: it is refused, the name kept for the engine
      await expect(
        startServerWithSchema(sitePages({ name: 'sovrium_pages_slug' }))
      ).rejects.toThrow(/sovrium_/)
    }
  )

  test(
    'APP-TABLES-UNIQUECONSTRAINTS-CUI-018: a unique rule whose name an ordinary index already holds rebuilds that index as unique',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a site whose database holds an ordinary index over the tenant
      // and the slug, named idx_pages_tenant_slug, left by an earlier version
      await startServerWithSchema(sitePages())
      await executeQuery(`CREATE INDEX idx_pages_tenant_slug ON pages (tenant, slug)`)
      await executeQuery(
        `INSERT INTO pages (tenant, slug, status) VALUES ('acme', 'pricing', 'published'), ('acme', 'about', 'published')`
      )

      // WHEN: a unique rule over the tenant and the slug takes that name, and the app restarts
      await startServerWithSchema(sitePages({ name: 'idx_pages_tenant_slug' }))

      // THEN: the index of that name is now unique
      const index = await executeQuery(
        `SELECT indexdef FROM pg_indexes WHERE tablename = 'pages' AND indexname = 'idx_pages_tenant_slug'`
      )
      expect(String(index.rows[0]?.indexdef)).toMatch(
        /^CREATE UNIQUE INDEX idx_pages_tenant_slug ON public\.pages USING btree \(tenant, slug\)/
      )
      // AND: the records already there are kept
      const kept = await executeQuery(`SELECT count(*)::int AS count FROM pages`)
      expect(kept.rows).toEqual([{ count: 2 }])
      // AND: a second live page of tenant acme with the slug pricing is refused
      await expect(
        executeQuery(`INSERT INTO pages (tenant, slug, status) VALUES ('acme', 'pricing', 'draft')`)
      ).rejects.toThrow(/duplicate key value violates unique constraint "idx_pages_tenant_slug"/)
    }
  )

  test(
    'APP-TABLES-UNIQUECONSTRAINTS-CUI-019: a unique rule named like an earlier unique index over every record keeps its name and holds among live records',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a site upgraded from a version where its unique slug rule was an
      // indexes entry without a condition, which left uq_pages_tenant_slug
      // unique over every record, trashed ones included
      await startServerWithSchema(sitePages())
      await executeQuery(`CREATE UNIQUE INDEX uq_pages_tenant_slug ON pages (tenant, slug)`)
      await executeQuery(
        `INSERT INTO pages (tenant, slug, status, deleted_at) VALUES ('acme', 'pricing', 'published', now())`
      )

      // WHEN: the rule moves to unique under the same name, and the app restarts
      await startServerWithSchema(sitePages({ name: 'uq_pages_tenant_slug' }))

      // THEN: the index keeps its name and counts only live records
      const index = await executeQuery(
        `SELECT indexdef FROM pg_indexes WHERE tablename = 'pages' AND indexname = 'uq_pages_tenant_slug'`
      )
      expect(String(index.rows[0]?.indexdef)).toMatch(
        /^CREATE UNIQUE INDEX uq_pages_tenant_slug ON public\.pages USING btree \(tenant, slug\) WHERE \(deleted_at IS NULL\)/
      )
      // AND: the slug the trashed page held may be used again by a live page
      await executeQuery(
        `INSERT INTO pages (tenant, slug, status) VALUES ('acme', 'pricing', 'published')`
      )
      // AND: a second live page with that slug is still refused
      await expect(
        executeQuery(`INSERT INTO pages (tenant, slug, status) VALUES ('acme', 'pricing', 'draft')`)
      ).rejects.toThrow(/duplicate key value violates unique constraint "uq_pages_tenant_slug"/)
    }
  )

  test(
    'APP-TABLES-UNIQUECONSTRAINTS-CUI-022: validate refuses a rule across all organisations in an app without organisations, and on a shared table',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: domain names only one customer may hold
      // WHEN: the app is validated serving organisations, serving none, then sharing the domains
      // THEN: the first is accepted, and the two others are refused naming the table
      await expectAcrossMakesSense()
    }
  )

  // ============================================================================
  // @regression test — full workflow across composite unique indexes + NULL handling
  // ============================================================================

  test(
    'APP-TABLES-UNIQUECONSTRAINTS-WORKFLOW-REGRESSION: user can complete full unique-constraints workflow',
    { tag: ['@regression', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery, startTenantApp }) => {
      test.setTimeout(240_000)

      // Reset the public schema between server restarts so prior tables,
      // constraints, and any leftover rows do not contaminate subsequent
      // configurations or trigger false-positive validation errors.
      const resetPublicSchema = async () => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `TRUNCATE system.schema_checksum`,
        ])
      }

      // ── Configuration validation: invalid schemas rejected at server start ──

      await test.step('APP-TABLES-UNIQUECONSTRAINTS-CUI-022: A unique rule across all organisations is refused where it means nothing', async () => {
        await expectAcrossMakesSense()
      })

      await test.step('APP-TABLES-UNIQUECONSTRAINTS-CUI-012: A unique rule naming a missing field is refused', async () => {
        await resetPublicSchema()
        await expect(
          startServerWithSchema({
            name: 'unique-constraints-regression-cui-012',
            tables: [
              {
                id: 1,
                name: 'users',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'email', type: 'email' },
                ],
                unique: [{ fields: ['tenant_id', 'email'] }],
              },
            ],
          })
        ).rejects.toThrow(
          'Unique constraint unique[0] (fields: tenant_id, email) references non-existent field "tenant_id"'
        )
      })

      await test.step('APP-TABLES-UNIQUECONSTRAINTS-CUI-010: A unique rule name with capital letters is refused', async () => {
        await resetPublicSchema()
        await expect(
          startServerWithSchema({
            name: 'unique-constraints-regression-cui-010',
            tables: [
              {
                id: 1,
                name: 'items',
                fields: [
                  { id: 1, name: 'code', type: 'single-line-text' },
                  { id: 2, name: 'category', type: 'single-line-text' },
                ],
                unique: [{ fields: ['code', 'category'], name: 'Idx_Item_Code' }],
              },
            ],
          })
        ).rejects.toThrow(/A unique index name is lowercase letters, digits and underscores/)
      })

      await test.step('APP-TABLES-UNIQUECONSTRAINTS-CUI-013: Two unique rules of one table under one name are refused, naming it', async () => {
        await expect(
          startServerWithSchema({
            name: 'unique-constraints-regression-cui-013',
            tables: [
              {
                id: 1,
                name: 'users',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'email', type: 'email' },
                  { id: 3, name: 'phone', type: 'phone-number' },
                ],
                unique: [
                  { fields: ['name', 'email'], name: 'uq_users_contact' },
                  { fields: ['name', 'phone'], name: 'uq_users_contact' },
                ],
              },
            ],
          })
        ).rejects.toThrow(/uq_users_contact/)
      })

      // ── Server group: unique rules (CUI-001 → CUI-011) ──
      // A single server boot covers CUI-001 → CUI-011 but CUI-010; each spec ID gets its
      // own test.step for validator coverage; CUI-010, CUI-012 and CUI-013 above boot
      // refused configs of their own.

      await resetPublicSchema()
      await startServerWithSchema({
        name: 'unique-constraints-regression-cui',
        tables: [
          {
            id: 1,
            name: 'memberships',
            fields: [
              { id: 1, name: 'user_id', type: 'integer', required: true },
              { id: 2, name: 'org_id', type: 'integer', required: true },
            ],
            unique: [{ fields: ['user_id', 'org_id'] }],
            permissions: { read: 'all' },
          },
          {
            id: 2,
            name: 'users',
            fields: [
              { id: 1, name: 'email', type: 'email' },
              { id: 2, name: 'tenant_id', type: 'integer' },
            ],
            unique: [{ fields: ['email', 'tenant_id'], name: 'idx_user_email_tenant' }],
            permissions: { read: 'all' },
          },
          {
            id: 3,
            name: 'products',
            fields: [
              { id: 1, name: 'sku', type: 'single-line-text' },
              { id: 2, name: 'name', type: 'single-line-text' },
            ],
            permissions: { read: 'all' },
          },
          {
            id: 4,
            name: 'contacts',
            fields: [
              { id: 1, name: 'first_name', type: 'single-line-text' },
              { id: 2, name: 'last_name', type: 'single-line-text' },
            ],
            unique: [{ fields: ['last_name', 'first_name'], name: 'idx_contacts_name' }],
            permissions: { read: 'all' },
          },
          {
            id: 5,
            name: 'locations',
            fields: [
              { id: 1, name: 'country', type: 'single-line-text' },
              { id: 2, name: 'state', type: 'single-line-text' },
              { id: 3, name: 'city', type: 'single-line-text' },
            ],
            unique: [{ fields: ['country', 'state', 'city'], name: 'idx_location' }],
            permissions: { read: 'all' },
          },
          {
            id: 6,
            name: 'items',
            fields: [
              { id: 1, name: 'code', type: 'single-line-text' },
              { id: 2, name: 'category', type: 'single-line-text' },
            ],
            unique: [{ fields: ['code', 'category'], name: 'idx_item_code_category' }],
            permissions: { read: 'all' },
          },
          {
            id: 8,
            name: 'preserved_names',
            fields: [
              { id: 1, name: 'col1', type: 'single-line-text' },
              { id: 2, name: 'col2', type: 'single-line-text' },
            ],
            unique: [{ fields: ['col1', 'col2'], name: 'idx_preserved_test' }],
            permissions: { read: 'all' },
          },
        ],
      })

      await test.step("APP-TABLES-UNIQUECONSTRAINTS-CUI-001: an unnamed rule gets the engine's name", async () => {
        const indexLookup = await executeQuery(
          `SELECT indexname FROM pg_indexes WHERE tablename = 'memberships' AND indexdef LIKE 'CREATE UNIQUE INDEX%(user_id, org_id)%'`
        )
        expect(indexLookup.rows).toEqual([{ indexname: 'uq_memberships_user_id_org_id__0' }])
      })

      await test.step('APP-TABLES-UNIQUECONSTRAINTS-CUI-002: update to duplicate combination rejected', async () => {
        await executeQuery(`INSERT INTO memberships (user_id, org_id) VALUES (1, 1), (1, 2)`)
        await expect(
          executeQuery(`UPDATE memberships SET org_id = 1 WHERE org_id = 2`)
        ).rejects.toThrow(/duplicate key value violates unique constraint/)
      })

      await test.step('APP-TABLES-UNIQUECONSTRAINTS-CUI-003: duplicate insert rejected', async () => {
        await expect(
          executeQuery(`INSERT INTO memberships (user_id, org_id) VALUES (1, 1)`)
        ).rejects.toThrow(/duplicate key value violates unique constraint/)
      })

      await test.step('APP-TABLES-UNIQUECONSTRAINTS-CUI-004: a named rule is listed under its name', async () => {
        const indexAfter = await executeQuery(
          `SELECT indexname FROM pg_indexes WHERE tablename = 'users' AND indexname = 'idx_user_email_tenant'`
        )
        expect(indexAfter.rows).toEqual([{ indexname: 'idx_user_email_tenant' }])
      })

      await test.step('APP-TABLES-UNIQUECONSTRAINTS-CUI-005: composite unique constraint on (email, tenant_id)', async () => {
        await executeQuery(`INSERT INTO users (email, tenant_id) VALUES ('alice@example.com', 1)`)
        await expect(
          executeQuery(`INSERT INTO users (email, tenant_id) VALUES ('alice@example.com', 1)`)
        ).rejects.toThrow(/duplicate key value violates unique constraint "idx_user_email_tenant"/)
        const distinctTenant = await executeQuery(
          `INSERT INTO users (email, tenant_id) VALUES ('alice@example.com', 2) RETURNING id`
        )
        expect(distinctTenant.rows[0]).toMatchObject({ id: 3 })
      })

      await test.step('APP-TABLES-UNIQUECONSTRAINTS-CUI-006: no constraint allows duplicates', async () => {
        await executeQuery(`INSERT INTO products (sku, name) VALUES ('ABC123', 'Widget')`)
        const dupSku = await executeQuery(
          `INSERT INTO products (sku, name) VALUES ('ABC123', 'Different Widget') RETURNING id`
        )
        expect(dupSku.rows[0]).toMatchObject({ id: 2 })
      })

      await test.step('APP-TABLES-UNIQUECONSTRAINTS-CUI-007: 2-field composite unique index', async () => {
        const contactsIdx = await executeQuery(
          `SELECT indexname FROM pg_indexes WHERE tablename = 'contacts' AND indexname = 'idx_contacts_name'`
        )
        expect(contactsIdx.rows[0]).toMatchObject({ indexname: 'idx_contacts_name' })
        const contactInsert = await executeQuery(
          `INSERT INTO contacts (first_name, last_name) VALUES ('John', 'Doe'), ('John', 'Smith'), ('Jane', 'Doe') RETURNING id`
        )
        expect(contactInsert.rows[2]).toMatchObject({ id: 3 })
      })

      await test.step('APP-TABLES-UNIQUECONSTRAINTS-CUI-008: 3-field composite unique index', async () => {
        await executeQuery(
          `INSERT INTO locations (country, state, city) VALUES ('USA', 'California', 'San Francisco')`
        )
        await expect(
          executeQuery(
            `INSERT INTO locations (country, state, city) VALUES ('USA', 'California', 'San Francisco')`
          )
        ).rejects.toThrow(/duplicate key value violates unique constraint "idx_location"/)
        const newCity = await executeQuery(
          `INSERT INTO locations (country, state, city) VALUES ('USA', 'California', 'Los Angeles') RETURNING id`
        )
        expect(newCity.rows[0]).toMatchObject({ id: 3 })
      })

      await test.step('APP-TABLES-UNIQUECONSTRAINTS-CUI-009: index name matching pattern accepted', async () => {
        const itemsIdx = await executeQuery(
          `SELECT indexname FROM pg_indexes WHERE tablename = 'items' AND indexname = 'idx_item_code_category'`
        )
        expect(itemsIdx.rows[0]).toMatchObject({ indexname: 'idx_item_code_category' })
      })

      await test.step('APP-TABLES-UNIQUECONSTRAINTS-CUI-011: index name preserved exactly', async () => {
        const preservedIdx = await executeQuery(
          `SELECT indexname FROM pg_indexes WHERE tablename = 'preserved_names' AND indexname = 'idx_preserved_test'`
        )
        expect(preservedIdx.rows[0]).toMatchObject({ indexname: 'idx_preserved_test' })
      })

      // ── Server group: NULL handling (NULL-001 → NULL-007) ──
      // Fresh server with NULL-handling tables; each spec ID gets its own test.step.

      await resetPublicSchema()
      await startServerWithSchema({
        name: 'unique-constraints-regression-null',
        tables: [
          {
            id: 1,
            name: 'contacts',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text', required: true },
              { id: 2, name: 'email', type: 'email', unique: true, required: false },
            ],
            permissions: { read: 'all' },
          },
          {
            id: 2,
            name: 'users',
            fields: [
              { id: 1, name: 'tenant_id', type: 'integer', required: false },
              { id: 2, name: 'email', type: 'email', required: false },
            ],
            unique: [{ fields: ['tenant_id', 'email'], name: 'idx_users_tenant_email' }],
            permissions: { read: 'all' },
          },
          {
            id: 3,
            name: 'profiles',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text', required: true },
              { id: 2, name: 'phone', type: 'phone-number', unique: true, required: false },
            ],
            permissions: { read: 'all' },
          },
          {
            id: 4,
            name: 'required_unique',
            fields: [{ id: 1, name: 'email', type: 'email', unique: true, required: true }],
            permissions: { read: 'all' },
          },
          {
            id: 5,
            name: 'optional_unique',
            fields: [{ id: 1, name: 'email', type: 'email', unique: true, required: false }],
            permissions: { read: 'all' },
          },
          {
            id: 6,
            name: 'accounts',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text', required: true },
              { id: 2, name: 'username', type: 'single-line-text', required: false },
            ],
            unique: [
              {
                fields: ['username'],
                where: 'username IS NOT NULL',
                name: 'idx_accounts_username_unique',
              },
            ],
            permissions: { read: 'all' },
          },
          {
            id: 7,
            name: 'settings',
            fields: [
              { id: 1, name: 'user_id', type: 'integer', required: false },
              { id: 2, name: 'setting_key', type: 'single-line-text', required: true },
              { id: 3, name: 'value', type: 'single-line-text' },
            ],
            unique: [{ fields: ['user_id', 'setting_key'], name: 'idx_settings_user_key' }],
            permissions: { read: 'all' },
          },
          {
            id: 8,
            name: 'members',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text', required: true },
              { id: 2, name: 'email', type: 'email', unique: true, required: false },
              { id: 3, name: 'is_active', type: 'checkbox', default: false },
            ],
            constraints: [
              {
                name: 'chk_active_members_have_email',
                check: '(is_active = false) OR (email IS NOT NULL)',
              },
            ],
            permissions: { read: 'all' },
          },
        ],
      })

      await test.step('APP-TABLES-UNIQUECONSTRAINTS-NULL-001: multiple NULL emails allowed; non-NULL duplicate rejected', async () => {
        await executeQuery(`INSERT INTO contacts (name, email) VALUES ('Alice', NULL)`)
        await executeQuery(`INSERT INTO contacts (name, email) VALUES ('Bob', NULL)`)
        await executeQuery(`INSERT INTO contacts (name, email) VALUES ('Charlie', NULL)`)
        const nullEmailCount = await executeQuery(
          `SELECT COUNT(*) as count FROM contacts WHERE email IS NULL`
        )
        expect(nullEmailCount.rows[0]).toMatchObject({ count: '3' })
        await executeQuery(`INSERT INTO contacts (name, email) VALUES ('Dave', 'dave@example.com')`)
        await expect(
          executeQuery(`INSERT INTO contacts (name, email) VALUES ('Eve', 'dave@example.com')`)
        ).rejects.toThrow(/duplicate key value violates unique constraint/)
      })

      await test.step('APP-TABLES-UNIQUECONSTRAINTS-NULL-002: composite UNIQUE allows multiple NULL combinations', async () => {
        await executeQuery(`INSERT INTO users (tenant_id, email) VALUES (NULL, NULL)`)
        await executeQuery(`INSERT INTO users (tenant_id, email) VALUES (NULL, NULL)`)
        await executeQuery(`INSERT INTO users (tenant_id, email) VALUES (1, NULL)`)
        await executeQuery(`INSERT INTO users (tenant_id, email) VALUES (1, NULL)`)
        const usersTotal = await executeQuery(`SELECT COUNT(*) as count FROM users`)
        expect(usersTotal.rows[0]).toMatchObject({ count: '4' })
        await executeQuery(`INSERT INTO users (tenant_id, email) VALUES (1, 'test@example.com')`)
        await expect(
          executeQuery(`INSERT INTO users (tenant_id, email) VALUES (1, 'test@example.com')`)
        ).rejects.toThrow(/duplicate key value violates unique constraint/)
      })

      await test.step('APP-TABLES-UNIQUECONSTRAINTS-NULL-003: non-NULL phones unique, multiple NULL phones allowed', async () => {
        await executeQuery(`INSERT INTO profiles (name, phone) VALUES ('Alice', '+1-555-0001')`)
        await executeQuery(`INSERT INTO profiles (name, phone) VALUES ('Bob', NULL)`)
        await executeQuery(`INSERT INTO profiles (name, phone) VALUES ('Charlie', NULL)`)
        await executeQuery(`INSERT INTO profiles (name, phone) VALUES ('Dave', '+1-555-0002')`)
        await expect(
          executeQuery(`INSERT INTO profiles (name, phone) VALUES ('Eve', '+1-555-0001')`)
        ).rejects.toThrow(/duplicate key value violates unique constraint/)
        const moreNullPhone = await executeQuery(
          `INSERT INTO profiles (name, phone) VALUES ('Eve', NULL) RETURNING id`
        )
        expect(moreNullPhone.rows[0].id).toBeGreaterThan(0)
      })

      await test.step('APP-TABLES-UNIQUECONSTRAINTS-NULL-004: required+unique rejects NULL; optional+unique allows multiple NULLs', async () => {
        await expect(
          executeQuery(`INSERT INTO required_unique (email) VALUES (NULL)`)
        ).rejects.toThrow(/violates not-null constraint/)
        await executeQuery(`INSERT INTO required_unique (email) VALUES ('test@example.com')`)
        await expect(
          executeQuery(`INSERT INTO required_unique (email) VALUES ('test@example.com')`)
        ).rejects.toThrow(/duplicate key value violates unique constraint/)
        await executeQuery(`INSERT INTO optional_unique (email) VALUES (NULL)`)
        await executeQuery(`INSERT INTO optional_unique (email) VALUES (NULL)`)
        const optionalNullCount = await executeQuery(
          `SELECT COUNT(*) as count FROM optional_unique WHERE email IS NULL`
        )
        expect(optionalNullCount.rows[0]).toMatchObject({ count: '2' })
      })

      await test.step('APP-TABLES-UNIQUECONSTRAINTS-NULL-005: a unique rule with IS NOT NULL holds only among usernames', async () => {
        await executeQuery(`INSERT INTO accounts (name, username) VALUES ('Alice', NULL)`)
        await executeQuery(`INSERT INTO accounts (name, username) VALUES ('Bob', NULL)`)
        await executeQuery(`INSERT INTO accounts (name, username) VALUES ('Charlie', NULL)`)
        const accountsNullCount = await executeQuery(
          `SELECT COUNT(*) as count FROM accounts WHERE username IS NULL`
        )
        expect(accountsNullCount.rows[0]).toMatchObject({ count: '3' })
        await executeQuery(`INSERT INTO accounts (name, username) VALUES ('Dave', 'alice')`)
        await expect(
          executeQuery(`INSERT INTO accounts (name, username) VALUES ('Eve', 'alice')`)
        ).rejects.toThrow(/duplicate key value violates unique constraint/)
      })

      await test.step('APP-TABLES-UNIQUECONSTRAINTS-NULL-006: multiple (NULL, value) combinations allowed', async () => {
        await executeQuery(
          `INSERT INTO settings (user_id, setting_key, value) VALUES (NULL, 'theme', 'dark')`
        )
        await executeQuery(
          `INSERT INTO settings (user_id, setting_key, value) VALUES (NULL, 'theme', 'light')`
        )
        const globalSettings = await executeQuery(
          `SELECT COUNT(*) as count FROM settings WHERE user_id IS NULL AND setting_key = 'theme'`
        )
        expect(globalSettings.rows[0]).toMatchObject({ count: '2' })
      })

      await test.step('APP-TABLES-UNIQUECONSTRAINTS-NULL-007: UNIQUE + CHECK constraints for conditional NULL rules', async () => {
        await executeQuery(
          `INSERT INTO members (name, email, is_active) VALUES ('Alice', NULL, false)`
        )
        await expect(
          executeQuery(`INSERT INTO members (name, email, is_active) VALUES ('Bob', NULL, true)`)
        ).rejects.toThrow(/violates check constraint/)
        await executeQuery(
          `INSERT INTO members (name, email, is_active) VALUES ('Charlie', 'charlie@example.com', true)`
        )
        await expect(
          executeQuery(
            `INSERT INTO members (name, email, is_active) VALUES ('Dave', 'charlie@example.com', true)`
          )
        ).rejects.toThrow(/duplicate key value violates unique constraint/)
      })

      // ── The unique rule with a condition and a name ──

      await test.step('APP-TABLES-UNIQUECONSTRAINTS-CUI-017: A condition breaking the formula rules, or a sovrium_ name, is refused', async () => {
        await resetPublicSchema()
        await expect(
          startServerWithSchema(sitePages({ where: "md5(status) = 'x'" }))
        ).rejects.toThrow(/where condition[\s\S]*md5/)
        await expect(
          startServerWithSchema(sitePages({ name: 'sovrium_pages_slug' }))
        ).rejects.toThrow(/sovrium_/)
      })

      await test.step('APP-TABLES-UNIQUECONSTRAINTS-CUI-016: A rule named like an earlier index keeps that index as it is', async () => {
        await resetPublicSchema()
        await startServerWithSchema(sitePages())
        await executeQuery(
          `CREATE UNIQUE INDEX uq_pages_tenant_slug ON pages (tenant, slug) WHERE status = 'published'`
        )
        const before = await executeQuery(
          `SELECT oid::text AS oid FROM pg_class WHERE relname = 'uq_pages_tenant_slug'`
        )
        await startServerWithSchema(
          sitePages({ where: "status = 'published'", name: 'uq_pages_tenant_slug' })
        )
        const after = await executeQuery(
          `SELECT oid::text AS oid FROM pg_class WHERE relname = 'uq_pages_tenant_slug'`
        )
        expect(after.rows).toEqual(before.rows)
        const covering = await executeQuery(
          `SELECT indexname FROM pg_indexes WHERE tablename = 'pages' AND indexdef LIKE 'CREATE UNIQUE INDEX%(tenant, slug)%'`
        )
        expect(covering.rows).toEqual([{ indexname: 'uq_pages_tenant_slug' }])
      })

      await test.step('APP-TABLES-UNIQUECONSTRAINTS-CUI-019: A rule named like an earlier unique index over every record holds among live records', async () => {
        await resetPublicSchema()
        await startServerWithSchema(sitePages())
        await executeQuery(`CREATE UNIQUE INDEX uq_pages_tenant_slug ON pages (tenant, slug)`)
        await executeQuery(
          `INSERT INTO pages (tenant, slug, status, deleted_at) VALUES ('acme', 'pricing', 'published', now())`
        )
        await startServerWithSchema(sitePages({ name: 'uq_pages_tenant_slug' }))
        const index = await executeQuery(
          `SELECT indexdef FROM pg_indexes WHERE tablename = 'pages' AND indexname = 'uq_pages_tenant_slug'`
        )
        expect(String(index.rows[0]?.indexdef)).toMatch(/WHERE \(deleted_at IS NULL\)/)
        await executeQuery(
          `INSERT INTO pages (tenant, slug, status) VALUES ('acme', 'pricing', 'published')`
        )
        await expect(
          executeQuery(
            `INSERT INTO pages (tenant, slug, status) VALUES ('acme', 'pricing', 'draft')`
          )
        ).rejects.toThrow(/duplicate key value violates unique constraint "uq_pages_tenant_slug"/)
      })

      await test.step('APP-TABLES-UNIQUECONSTRAINTS-CUI-018: A rule whose name an ordinary index holds rebuilds that index as unique', async () => {
        await resetPublicSchema()
        await startServerWithSchema(sitePages())
        await executeQuery(`CREATE INDEX idx_pages_tenant_slug ON pages (tenant, slug)`)
        await executeQuery(
          `INSERT INTO pages (tenant, slug, status) VALUES ('acme', 'pricing', 'published'), ('acme', 'about', 'published')`
        )
        await startServerWithSchema(sitePages({ name: 'idx_pages_tenant_slug' }))
        const index = await executeQuery(
          `SELECT indexdef FROM pg_indexes WHERE tablename = 'pages' AND indexname = 'idx_pages_tenant_slug'`
        )
        expect(String(index.rows[0]?.indexdef)).toMatch(
          /^CREATE UNIQUE INDEX idx_pages_tenant_slug ON public\.pages USING btree \(tenant, slug\)/
        )
        const kept = await executeQuery(`SELECT count(*)::int AS count FROM pages`)
        expect(kept.rows).toEqual([{ count: 2 }])
        await expect(
          executeQuery(
            `INSERT INTO pages (tenant, slug, status) VALUES ('acme', 'pricing', 'draft')`
          )
        ).rejects.toThrow(/duplicate key value violates unique constraint "idx_pages_tenant_slug"/)
      })

      await test.step('APP-TABLES-UNIQUECONSTRAINTS-CUI-014: A rule with a condition holds only among the records meeting it, on PostgreSQL', async () => {
        await resetPublicSchema()
        await startServerWithSchema(sitePages({ where: "status = 'published'" }))
        await executeQuery(
          `INSERT INTO pages (tenant, slug, status) VALUES ('acme', 'pricing', 'draft'), ('acme', 'pricing', 'draft'), ('acme', 'pricing', 'published')`
        )
        await expect(
          executeQuery(
            `INSERT INTO pages (tenant, slug, status) VALUES ('acme', 'pricing', 'published')`
          )
        ).rejects.toThrow(/duplicate key value violates unique constraint/)
      })

      await test.step('APP-TABLES-UNIQUECONSTRAINTS-CUI-015: The same rule holds on SQLite', async () => {
        await startServerWithSchema(sitePages({ where: "status = 'published'" }), {
          databaseEngine: 'sqlite',
          mode: 'spawn',
        })
        await executeQuery(
          `INSERT INTO pages (tenant, slug, status) VALUES ('acme', 'pricing', 'draft'), ('acme', 'pricing', 'draft'), ('acme', 'pricing', 'published')`
        )
        await expect(
          executeQuery(
            `INSERT INTO pages (tenant, slug, status) VALUES ('acme', 'pricing', 'published')`
          )
        ).rejects.toThrow(/UNIQUE constraint failed/)
      })

      // ── Values unique in each organisation, or over all of them ──
      const scene = await startTenantApp(hosting({}, SEVERAL_CUSTOMERS), {
        databaseEngine: 'sqlite',
        mode: 'spawn',
        freshDatabase: true,
        people: ['ownerA', 'memberA', 'memberB'],
      })

      await test.step('APP-TABLES-UNIQUECONSTRAINTS-CUI-020: A unique value is held once in each organisation', async () => {
        await expectUniqueInsideEach(scene)
      })

      await test.step('APP-TABLES-UNIQUECONSTRAINTS-CUI-021: A rule across all organisations names the field, not the record', async () => {
        await expectOneOwnerAcrossAll(scene)
      })

      await test.step('APP-TABLES-UNIQUECONSTRAINTS-CUI-028: A rule gaining or losing across holds at its new reach', async () => {
        await scene.restart({ app: hosting(hostnameRule(true), SEVERAL_CUSTOMERS) })
        await expectReachFollowsTheRule(scene)
      })
    }
  )
})

eachDialect('US-TABLES-UNIQUE-CONSTRAINTS: Unique values and organisations', (dialect) => {
  // One engine after the other in one worker: each boots a server of its own.
  test.use({ serverMode: 'spawn' })

  test(
    'APP-TABLES-UNIQUECONSTRAINTS-CUI-020: a unique value may be held once in each organisation',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: two customers of a web host, whose projects have a unique name
      // and a unique number within a year
      const scene = await startTenantApp(hosting({}, SEVERAL_CUSTOMERS), {
        databaseEngine: dialect,
        people: ['ownerA', 'memberA', 'memberB'],
      })
      // WHEN: each names a project website and numbers it 12, then a colleague does it again
      // THEN: both customers have theirs, and the colleague is told the value is taken
      await expectUniqueInsideEach(scene)
    }
  )

  test(
    'APP-TABLES-UNIQUECONSTRAINTS-CUI-021: a rule across all organisations refuses the value another organisation holds, naming the field and not the record',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: a domain name filed by one customer
      const scene = await startTenantApp(hosting({}, SEVERAL_CUSTOMERS), {
        databaseEngine: dialect,
        people: ['memberA', 'memberB'],
      })
      // WHEN: a person of the other customer files it, or renames hers to it
      // THEN: she is told the hostname is taken and nothing else, and gets it once it is given up
      await expectOneOwnerAcrossAll(scene)
    }
  )
})

eachDialect('US-TABLES-UNIQUE-CONSTRAINTS: A unique rule edited between two starts', (dialect) => {
  test.use({ serverMode: 'spawn' })

  test.fixme(
    'APP-TABLES-UNIQUECONSTRAINTS-CUI-023: a unique rule removed from the config stops holding at the next start',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: shops with one web address each and one name per city, the second
      // rule unnamed, and a unique index the operator made by hand on the phone
      const open = { databaseEngine: dialect }
      await startServerWithSchema(
        shopDirectory([ONE_WEB_ADDRESS, { fields: ['city', 'name'] }]),
        open
      )
      await executeQuery('CREATE UNIQUE INDEX by_hand_phone ON shops (phone)')
      await executeQuery(shopInsert(HARBOUR_BAKERY))
      const repeats: Readonly<Record<string, Shop>> = {
        'web address': ['Quay Books', 'Brest', 'harbour-bakery.example', '02 61 91 00 02'],
        'name in the city': ['Harbour Bakery', 'Brest', 'second-oven.example', '02 61 91 00 03'],
        phone: ['Tide Cafe', 'Brest', 'tide-cafe.example', '02 61 91 00 01'],
      }
      expect(await refusedAmong(executeQuery, repeats)).toEqual(Object.keys(repeats))

      // WHEN: both rules leave the config and the app restarts on the same data
      await startServerWithSchema(shopDirectory(), open)

      // THEN: what they refused is accepted, and the operator's own index still holds
      expect(await refusedAmong(executeQuery, repeats)).toEqual(['phone'])
      expect(await uniqueIndexesOnShops(executeQuery, dialect)).toEqual(['by_hand_phone'])
    }
  )

  test.fixme(
    'APP-TABLES-UNIQUECONSTRAINTS-CUI-024: a rule across all organisations removed from the config stops holding at the next start',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: a hostname one customer of a web host holds, and no other may take
      const scene = await startTenantApp(hosting(hostnameRule(true), SEVERAL_CUSTOMERS), {
        databaseEngine: dialect,
        people: ['memberA', 'memberB'],
      })
      const site = { hostname: 'harbour.example' }
      await fileRecord(scene.people.memberB, 'domains', site)
      await expectTaken(scene.people.memberA, 'domains', site)

      // WHEN: the rule leaves the config and the app restarts on the same data
      await scene.restart({ app: hosting({ unique: [] }, SEVERAL_CUSTOMERS) })

      // THEN: the other customer files it, and so does a colleague of the first
      await fileRecord(scene.people.memberA, 'domains', site)
      await fileRecord(scene.people.memberB, 'domains', site)
    }
  )

  test.fixme(
    'APP-TABLES-UNIQUECONSTRAINTS-CUI-025: a unique rule given another name holds once, under the new one',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: shops with a named rule and an unnamed one
      const open = { databaseEngine: dialect }
      await startServerWithSchema(
        shopDirectory([ONE_WEB_ADDRESS, { fields: ['city', 'name'] }]),
        open
      )
      await executeQuery(shopInsert(HARBOUR_BAKERY))

      // WHEN: the first is renamed, the second named, and the app restarts
      await startServerWithSchema(
        shopDirectory([
          { fields: ['web_address'], name: 'one_shop_per_address' },
          { fields: ['city', 'name'], name: 'one_name_per_city' },
        ]),
        open
      )

      // THEN: the database holds each rule once, under its new name, and both still hold
      expect(await uniqueIndexesOnShops(executeQuery, dialect)).toEqual([
        'one_name_per_city',
        'one_shop_per_address',
      ])
      expect(
        await refusedAmong(executeQuery, {
          'web address': ['Quay Books', 'Brest', 'harbour-bakery.example', '02 61 91 00 02'],
          'name in the city': ['Harbour Bakery', 'Brest', 'second-oven.example', '02 61 91 00 03'],
        })
      ).toEqual(['web address', 'name in the city'])
    }
  )

  test.fixme(
    'APP-TABLES-UNIQUECONSTRAINTS-CUI-026: a unique rule whose fields change under the same name holds over the new fields alone',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: one shop per name, and one phone number per city
      const open = { databaseEngine: dialect }
      await startServerWithSchema(
        shopDirectory([
          { fields: ['name'], name: 'one_shop_name' },
          { fields: ['phone', 'city'], name: 'one_phone' },
        ]),
        open
      )
      await executeQuery(shopInsert(HARBOUR_BAKERY))

      // WHEN: a name is now taken in its city alone, and a phone number with its web address
      await startServerWithSchema(
        shopDirectory([
          { fields: ['name', 'city'], name: 'one_shop_name' },
          { fields: ['phone', 'web_address'], name: 'one_phone' },
        ]),
        open
      )

      // THEN: only what repeats the new fields is refused
      expect(
        await refusedAmong(executeQuery, {
          'name in another city': ['Harbour Bakery', 'Nantes', 'nantes.example', '02 61 91 40 01'],
          'phone in the city': ['Quay Books', 'Brest', 'quay-books.example', '02 61 91 00 01'],
          'name in the city': ['Harbour Bakery', 'Brest', 'second-oven.example', '02 61 91 00 03'],
          'phone and web address': [
            'Tide Cafe',
            'Lorient',
            'harbour-bakery.example',
            '02 61 91 00 01',
          ],
        })
      ).toEqual(['name in the city', 'phone and web address'])
    }
  )

  test.fixme(
    'APP-TABLES-UNIQUECONSTRAINTS-CUI-027: a unique rule whose condition changes under the same name holds under the new condition alone',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a slug published once per tenant, while its drafts may repeat it
      const open = { databaseEngine: dialect }
      const name = 'one_slug_per_tenant'
      await startServerWithSchema(sitePages({ where: "status = 'published'", name }), open)
      const file = (slug: string, status: string) =>
        executeQuery(
          `INSERT INTO pages (tenant, slug, status) VALUES ('acme', '${slug}', '${status}')`
        )
      await file('pricing', 'published')
      await file('about', 'draft')

      // WHEN: the condition now names the drafts, and the app restarts
      await startServerWithSchema(sitePages({ where: "status = 'draft'", name }), open)

      // THEN: a published slug may repeat, and a draft one may not
      await file('pricing', 'published')
      await expect(file('about', 'draft')).rejects.toThrow(/unique/i)
    }
  )

  test(
    'APP-TABLES-UNIQUECONSTRAINTS-CUI-028: a unique rule gaining or losing across holds at its new reach from the next start',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startTenantApp }) => {
      // GIVEN: a web host whose hostnames each have one owner over all its customers
      const scene = await startTenantApp(hosting(hostnameRule(true), SEVERAL_CUSTOMERS), {
        databaseEngine: dialect,
        people: ['ownerA', 'memberA', 'memberB'],
      })
      // WHEN: the rule stops saying across, then says it again
      // THEN: another customer may hold the hostname too in between, and no longer after
      await expectReachFollowsTheRule(scene)
    }
  )

  test.fixme(
    'APP-TABLES-UNIQUECONSTRAINTS-CUI-029: the index an earlier version left of a removed rule goes at the next start, the config unchanged',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: shops whose web address rule left the config under an earlier
      // version of the engine, which kept its index in the database
      const open = { databaseEngine: dialect }
      await startServerWithSchema(shopDirectory([ONE_WEB_ADDRESS]), open)
      await startServerWithSchema(shopDirectory(), open)
      await executeQuery(
        'CREATE UNIQUE INDEX IF NOT EXISTS one_web_address ON shops (web_address) WHERE deleted_at IS NULL'
      )
      await executeQuery('CREATE UNIQUE INDEX by_hand_phone ON shops (phone)')
      await executeQuery(shopInsert(HARBOUR_BAKERY))

      // WHEN: the app restarts with the same config
      await startServerWithSchema(shopDirectory(), open)

      // THEN: the address may repeat, and the index no rule ever named still holds
      expect(
        await refusedAmong(executeQuery, {
          'web address': ['Quay Books', 'Brest', 'harbour-bakery.example', '02 61 91 00 02'],
          phone: ['Tide Cafe', 'Brest', 'tide-cafe.example', '02 61 91 00 01'],
        })
      ).toEqual(['phone'])
    }
  )
})
