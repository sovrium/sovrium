/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for the values a row rule compares
 *
 * Source: docs/user-stories/as-developer/tables/permissions/row-rule-compared-values.md
 * User Story: US-TABLES-PERMISSIONS-ROW-RULE-COMPARED-VALUES
 *
 * A rule means one thing at every door, on both databases: the value it names,
 * the one on the account and the one of the record are read by the type of the
 * field. What a rule filters and refuses is `row-level-permissions.spec.ts`.
 *
 * Its servers are spawned: a worker that boots in process keeps one engine.
 */

type Fixtures = Pick<
  ServerFixtures,
  'startServerWithSchema' | 'createAuthenticatedAdmin' | 'createAuthenticatedMember' | 'signIn'
> & { readonly request: APIRequestContext }

type Dialect = 'sqlite' | 'postgres'

const INES = { email: 'ines@workshop.example', password: 'Workshop-Ines-2026!' }
const THEO = { email: 'theo@workshop.example', password: 'Workshop-Theo-2026!' }
const NORA = { email: 'nora@workshop.example', password: 'Workshop-Nora-2026!' }
const SAM = { email: 'sam@workshop.example', password: 'Workshop-Sam-2026!' }

type Listed = { readonly records: ReadonlyArray<{ readonly id: string | number }> }

/** The ids of a list as the caller reads it. */
const listedIds = async (request: APIRequestContext, table: string): Promise<string[]> => {
  const response = await request.get(`/api/tables/${table}/records`)
  expect(response.status()).toBe(200)
  return ((await response.json()) as Listed).records.map((record) => String(record.id))
}

/** File `rows` through the records API; returns their ids in order. */
const fileRows = async (
  request: APIRequestContext,
  table: string,
  rows: ReadonlyArray<Record<string, unknown>>
): Promise<string[]> => {
  const ids: string[] = []
  for (const fields of rows) {
    const created = await request.post(`/api/tables/${table}/records`, { data: { fields } })
    expect(created.status(), await created.text()).toBe(201)
    ids.push(String(((await created.json()) as { id: string | number }).id))
  }
  return ids
}

/**
 * One rule, one answer on the list and on one record, for a value the engine
 * works out and for a time (`APP-TABLES-ROW-LEVEL-049`, `-050`).
 *
 * A workshop shows its members the jobs worth exactly 37.50, the jobs of the
 * customers who joined on one day, the group visits, and the slots of one time of day.
 */
const workshopRule = <const Field>(
  id: number,
  name: string,
  fields: readonly Field[],
  when: {
    readonly field: string
    readonly operator: 'eq' | 'neq'
    readonly value: string | number | boolean
  }
) => ({
  id,
  name,
  fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }, ...fields],
  permissions: {
    read: 'authenticated' as const,
    create: ['admin'],
    update: ['admin', 'member'],
  },
  rowLevelPermissions: { read: { when } },
})

const OPENS_AT = { id: 2, name: 'opens_at', type: 'time' as const }

const workshopApp = {
  name: 'workshop',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'customers',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'joined_on', type: 'date' as const },
      ],
      permissions: { read: 'authenticated' as const, create: ['admin'] },
    },
    workshopRule(
      2,
      'priced_jobs',
      [
        { id: 2, name: 'quantity', type: 'integer' as const },
        { id: 4, name: 'unit_price', type: 'decimal' as const },
        {
          id: 3,
          name: 'total',
          type: 'formula' as const,
          formula: 'quantity * unit_price',
          resultType: 'number' as const,
        },
      ],
      { field: 'total', operator: 'eq', value: 37.5 }
    ),
    workshopRule(
      3,
      'anniversary_jobs',
      [
        {
          id: 2,
          name: 'customer',
          type: 'relationship' as const,
          relatedTable: 'customers',
          relationType: 'many-to-one' as const,
        },
        {
          id: 3,
          name: 'customer_since',
          type: 'lookup' as const,
          relationshipField: 'customer',
          relatedField: 'joined_on',
        },
      ],
      { field: 'customer_since', operator: 'eq', value: '2026-03-02' }
    ),
    workshopRule(
      4,
      'group_visits',
      [
        { id: 2, name: 'seats', type: 'integer' as const },
        {
          id: 3,
          name: 'is_large',
          type: 'formula' as const,
          formula: 'seats >= 50',
          resultType: 'boolean' as const,
        },
      ],
      { field: 'is_large', operator: 'eq', value: true }
    ),
    workshopRule(5, 'evening_slots', [OPENS_AT], {
      field: 'opens_at',
      operator: 'eq',
      value: '17:30',
    }),
    workshopRule(6, 'later_slots', [OPENS_AT], {
      field: 'opens_at',
      operator: 'neq',
      value: '08:00',
    }),
  ],
}

/** The list holds the shown record alone, and one record answers as the list does. */
const expectOneAnswer = async (
  request: APIRequestContext,
  table: string,
  { shown, hidden }: { readonly shown: string; readonly hidden: string }
): Promise<void> => {
  const path = `/api/tables/${table}/records`
  const rename = { data: { fields: { title: 'Renamed by Théo' } } }
  expect(await listedIds(request, table), `${table}, list`).toEqual([shown])
  expect((await request.get(`${path}/${shown}`)).status(), `${table}, shown`).toBe(200)
  expect((await request.patch(`${path}/${shown}`, rename)).status(), `${table}, change`).toBe(200)
  expect((await request.get(`${path}/${hidden}`)).status(), `${table}, hidden`).toBe(404)
  expect((await request.patch(`${path}/${hidden}`, rename)).status(), `${table}, other`).toBe(404)
}

/** -049: a formula and a lookup answer alike on the list and on one record. */
const expectWorkedOutValuesAgree = async (
  { request, startServerWithSchema, createAuthenticatedAdmin, createAuthenticatedMember }: Fixtures,
  dialect: Dialect
): Promise<void> => {
  // GIVEN: two jobs in each of three tables, one of which its rule shows
  await startServerWithSchema(workshopApp, { databaseEngine: dialect, freshDatabase: true })
  await createAuthenticatedAdmin(INES)
  const [first, second] = await fileRows(request, 'customers', [
    { title: 'Atelier Morel', joined_on: '2025-11-14' },
    { title: 'Garage Lefort', joined_on: '2026-03-02' },
  ])
  const [priced, cheaper] = await fileRows(request, 'priced_jobs', [
    { title: 'Three brackets', quantity: 3, unit_price: 12.5 },
    { title: 'One bracket', quantity: 1, unit_price: 12.5 },
  ])
  const [ofSecond, ofFirst] = await fileRows(request, 'anniversary_jobs', [
    { title: 'Brake discs', customer: second },
    { title: 'Shelf brackets', customer: first },
  ])
  const [large, small] = await fileRows(request, 'group_visits', [
    { title: 'Trade school open day', seats: 60 },
    { title: 'Family tour', seats: 4 },
  ])

  // WHEN: Théo, a member, lists each table, then opens and renames its records
  await createAuthenticatedMember(THEO)

  // THEN: a computed number, a looked-up day and a computed yes or no show
  // him the same record on the list and by its id
  await expectOneAnswer(request, 'priced_jobs', { shown: priced!, hidden: cheaper! })
  await expectOneAnswer(request, 'anniversary_jobs', { shown: ofSecond!, hidden: ofFirst! })
  await expectOneAnswer(request, 'group_visits', { shown: large!, hidden: small! })
}

/** -050: a time without its seconds is that time. */
const expectTimesAgree = async (
  { request, startServerWithSchema, createAuthenticatedAdmin, createAuthenticatedMember }: Fixtures,
  dialect: Dialect
): Promise<void> => {
  // GIVEN: a slot at 17:30 and one at 08:00, under `eq 17:30` and under `neq 08:00`
  await startServerWithSchema(workshopApp, { databaseEngine: dialect, freshDatabase: true })
  await createAuthenticatedAdmin(INES)
  const slots = [
    { title: 'Evening opening', opens_at: '17:30' },
    { title: 'Morning opening', opens_at: '08:00' },
  ]
  const [evening, morning] = await fileRows(request, 'evening_slots', slots)
  const [later, early] = await fileRows(request, 'later_slots', slots)

  // WHEN: Théo, a member, lists the slots, then opens and renames them
  await createAuthenticatedMember(THEO)

  // THEN: both rules show him the evening slot and no other
  await expectOneAnswer(request, 'evening_slots', { shown: evening!, hidden: morning! })
  await expectOneAnswer(request, 'later_slots', { shown: later!, hidden: early! })
}

/**
 * A distributor whose regions are read by the people of each region. An order
 * copies the name of its customer's region through two links
 * (`APP-TABLES-ROW-LEVEL-051`).
 */
const regionalOrdersApp = {
  name: 'regional-orders',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    attributes: [{ name: 'region', type: 'single-line-text' as const }],
  },
  tables: [
    {
      id: 1,
      name: 'regions',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' as const }],
      permissions: { read: 'authenticated' as const, create: ['admin'] },
      rowLevelPermissions: {
        read: {
          when: {
            field: 'title',
            operator: 'eq' as const,
            value: '$currentUser.attributes.region',
          },
        },
      },
    },
    {
      id: 2,
      name: 'customers',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'region',
          type: 'relationship' as const,
          relatedTable: 'regions',
          relationType: 'many-to-one' as const,
        },
        {
          id: 3,
          name: 'region_name',
          type: 'lookup' as const,
          relationshipField: 'region',
          relatedField: 'title',
        },
      ],
      permissions: { read: 'authenticated' as const, create: ['admin'] },
    },
    {
      id: 3,
      name: 'orders',
      fields: [
        { id: 1, name: 'ref', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'customer',
          type: 'relationship' as const,
          relatedTable: 'customers',
          relationType: 'many-to-one' as const,
        },
        {
          id: 3,
          name: 'region_name',
          type: 'lookup' as const,
          relationshipField: 'customer',
          relatedField: 'region_name',
        },
      ],
      permissions: { read: 'authenticated' as const, create: ['admin'] },
    },
  ],
}

const NORTHERN_ORDERS = `/api/tables/orders/records?filter=${encodeURIComponent(
  JSON.stringify({ and: [{ field: 'region_name', operator: 'equals', value: 'North' }] })
)}`

/** -051: a value copied through two links stays empty for a reader without a region. */
const expectUnmatchedRegionStaysEmpty = async (
  {
    request,
    startServerWithSchema,
    createAuthenticatedAdmin,
    createAuthenticatedMember,
    signIn,
  }: Fixtures,
  dialect: Dialect
): Promise<void> => {
  // GIVEN: Nora of the North region, Sam whose account names no region, and one
  // order of a customer of each region
  await startServerWithSchema(regionalOrdersApp, { databaseEngine: dialect, freshDatabase: true })
  const { user: nora } = await createAuthenticatedMember(NORA)
  await createAuthenticatedMember(SAM)
  await createAuthenticatedAdmin(INES)
  const attributed = await request.post('/api/auth/admin/set-user-attributes', {
    data: { userId: nora.id, attributes: { region: 'North' } },
  })
  expect(attributed.status(), await attributed.text()).toBe(200)
  const [north, south] = await fileRows(request, 'regions', [
    { title: 'North' },
    { title: 'South' },
  ])
  const [cafe, bakery] = await fileRows(request, 'customers', [
    { name: 'Café du Port', region: north },
    { name: 'Boulangerie Sud', region: south },
  ])
  const [northern] = await fileRows(request, 'orders', [
    { ref: 'ORD-1', customer: cafe },
    { ref: 'ORD-2', customer: bakery },
  ])
  const filtered = async () =>
    (await (await request.get(NORTHERN_ORDERS)).json()).records.map((record: { id: unknown }) =>
      String(record.id)
    )
  const grouped = async () =>
    (
      await request.get('/api/tables/orders/aggregate', {
        params: { metric: 'count', groupBy: 'region_name' },
      })
    ).text()

  // WHEN (control): Nora filters and groups the orders by region
  await signIn(NORA)

  // THEN: she finds the northern order, and the groups name her region alone
  expect(await filtered()).toEqual([northern])
  expect(await grouped()).toContain('North')
  expect(await grouped()).not.toContain('South')

  // WHEN: Sam does the same
  await signIn(SAM)

  // THEN (control): both orders are his to read, with no region on them
  const listed = await request.get('/api/tables/orders/records')
  expect((await listed.json()).records).toHaveLength(2)
  expect(await listed.text()).not.toContain('North')

  // AND: the filter finds no order, and the groups name no region
  expect(await filtered()).toEqual([])
  expect(await grouped()).toContain('2')
  expect(await grouped()).not.toMatch(/North|South/)
}

/**
 * A planning office in Paris: an instant sent to a `date` field is kept as its
 * day in the instance's zone, and a create or a change rule judges that day
 * (`APP-TABLES-ROW-LEVEL-052`).
 */
const plannedDay = (id: number, name: string, operator: 'eq' | 'neq') => ({
  id,
  name,
  fields: [
    { id: 1, name: 'site', type: 'single-line-text' as const },
    { id: 2, name: 'visit_day', type: 'date' as const },
  ],
  permissions: {
    read: 'authenticated' as const,
    create: 'authenticated' as const,
    update: 'authenticated' as const,
  },
  rowLevelPermissions: {
    create: { when: { field: 'visit_day', operator, value: '2026-03-02' } },
    write: { when: { field: 'visit_day', operator, value: '2026-03-02' } },
  },
})

const parisPlanningApp = {
  name: 'paris-planning',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [plannedDay(1, 'opening_visits', 'eq'), plannedDay(2, 'other_visits', 'neq')],
}

/** 1 March, half past eleven at night in UTC: half past midnight on 2 March in Paris. */
const PAST_MIDNIGHT_IN_PARIS = '2026-03-01T23:30:00.000Z'

/** -052: a create and a change are judged on the day the record keeps. */
const expectKeptDayJudged = async (
  { request, startServerWithSchema, createAuthenticatedMember }: Fixtures,
  dialect: Dialect
): Promise<void> => {
  // GIVEN: an instance in Paris, one table for the visits of 2 March and one for the others
  await startServerWithSchema(parisPlanningApp, {
    databaseEngine: dialect,
    freshDatabase: true,
    env: { SOVRIUM_TIMEZONE: 'Europe/Paris' },
  })
  await createAuthenticatedMember(THEO)
  const file = (table: string, visitDay: string) =>
    request.post(`/api/tables/${table}/records`, {
      data: { fields: { site: 'Quai de Bercy', visit_day: visitDay } },
    })

  // AND (control): each table takes a day of its own, and refuses the other
  const opening = await file('opening_visits', '2026-03-02')
  const other = await file('other_visits', '2026-02-27')
  expect(opening.status(), await opening.text()).toBe(201)
  expect(other.status(), await other.text()).toBe(201)
  expect((await file('opening_visits', '2026-02-27')).status()).toBe(404)
  expect((await file('other_visits', '2026-03-02')).status()).toBe(404)

  // WHEN: Théo files an instant that is 2 March in Paris
  const kept = await file('opening_visits', PAST_MIDNIGHT_IN_PARIS)
  const refused = await file('other_visits', PAST_MIDNIGHT_IN_PARIS)

  // THEN: the table of 2 March keeps it on that day, and the other refuses it
  expect(kept.status(), await kept.text()).toBe(201)
  expect((await kept.json()).fields.visit_day).toBe('2026-03-02')
  expect(refused.status()).toBe(404)

  // AND: a change to that instant is judged the same
  const change = { data: { fields: { visit_day: PAST_MIDNIGHT_IN_PARIS } } }
  const openingPath = `/api/tables/opening_visits/records/${(await opening.json()).id}`
  const otherPath = `/api/tables/other_visits/records/${(await other.json()).id}`
  expect((await request.patch(openingPath, change)).status()).toBe(200)
  expect((await request.patch(otherPath, change)).status()).toBe(404)
  const unchanged = await (await request.get(otherPath)).json()
  expect(unchanged.fields.visit_day).toBe('2026-02-27')
}

test.describe('US-TABLES-PERMISSIONS-ROW-RULE-COMPARED-VALUES: A row rule reads a value as its field keeps it', () => {
  eachDialect('the values a row rule compares', (dialect) => {
    test(
      'APP-TABLES-ROW-LEVEL-049: a rule on a formula or on a lookup shows the same records on the list and one by one, whether the value is a number, a day or a yes or no',
      { tag: ['@spec', '@domain:tables'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      }) => {
        // GIVEN: three tables whose rule rests on a computed number, a looked-up day and a computed yes or no
        // WHEN: a member lists each, then opens and renames its records
        // THEN: the list and one record show the same record (in the helper)
        await expectWorkedOutValuesAgree(
          {
            request,
            startServerWithSchema,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
            signIn,
          },
          dialect
        )
      }
    )

    test(
      'APP-TABLES-ROW-LEVEL-050: a rule on a time written without its seconds means that time, under `eq` and under `neq`, on the list and one by one',
      { tag: ['@spec', '@domain:tables'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      }) => {
        // GIVEN: a slot at 17:30 and one at 08:00, under `eq 17:30` and under `neq 08:00`
        // WHEN: a member lists the slots, then opens and renames them
        // THEN: both rules show the evening slot and no other (in the helper)
        await expectTimesAgree(
          {
            request,
            startServerWithSchema,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
            signIn,
          },
          dialect
        )
      }
    )

    test(
      'APP-TABLES-ROW-LEVEL-051: a value copied through two links filters and groups for a reader the rule of its row admits, and is empty, in a filter and in a group too, for a reader whose account carries no value for that rule',
      { tag: ['@spec', '@domain:tables'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      }) => {
        // GIVEN: orders that copy their region through two links, and a reader whose account names no region
        // WHEN: she filters and groups the orders by region
        // THEN: the filter finds none and the groups name none (in the helper)
        await expectUnmatchedRegionStaysEmpty(
          {
            request,
            startServerWithSchema,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
            signIn,
          },
          dialect
        )
      }
    )

    test(
      'APP-TABLES-ROW-LEVEL-052: a create rule and a change rule on a date judge the day the record keeps, in the zone of the instance',
      { tag: ['@spec', '@domain:tables'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      }) => {
        // GIVEN: an instance in Paris, and rules on the day of a visit
        // WHEN: a member files and changes a visit with an instant past midnight in Paris
        // THEN: the rule judges the day the record keeps (in the helper)
        await expectKeptDayJudged(
          {
            request,
            startServerWithSchema,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
            signIn,
          },
          dialect
        )
      }
    )
  })

  test(
    'APP-TABLES-ROW-VALUES-REGRESSION: a member is answered by a rule the same on the list and one by one, whatever the type of its value',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      const fixtures = {
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      }

      await test.step('APP-TABLES-ROW-LEVEL-049: a formula and a lookup answer alike on the list and on one record', async () => {
        await expectWorkedOutValuesAgree(fixtures, 'sqlite')
      })

      await test.step('APP-TABLES-ROW-LEVEL-050: a time without its seconds is that time', async () => {
        await expectTimesAgree(fixtures, 'sqlite')
      })

      await test.step('APP-TABLES-ROW-LEVEL-051: a value copied through two links stays empty for a reader without a region', async () => {
        await expectUnmatchedRegionStaysEmpty(fixtures, 'sqlite')
      })

      await test.step('APP-TABLES-ROW-LEVEL-052: a create and a change are judged on the day the record keeps', async () => {
        await expectKeptDayJudged(fixtures, 'sqlite')
      })
    }
  )
})
