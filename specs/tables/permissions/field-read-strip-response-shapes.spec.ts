/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for field-level READ stripping on every record-bearing response
 * shape — not just the list endpoint.
 *
 * User Story: US-TABLES-PERMISSIONS-FIELD-READ-STRIP-RESPONSE-SHAPES
 *
 * Source: src/domain/models/app/tables/field-read-filter-service.ts (`filterReadableFields`,
 *         `isFieldReadableByCaller` — the ONE canonical predicate),
 *         src/application/use-cases/tables/read-record-programs.ts (`createGetRecordProgram` — the single-GET echo),
 *         src/application/use-cases/tables/write-record-programs.ts (the create and update echoes),
 *         src/application/use-cases/tables/record-lifecycle-programs.ts (the restore echo),
 *         src/application/use-cases/tables/list-helpers.ts:119,
 *         src/domain/models/app/tables/read-access-plan-service.ts:430,
 *         src/presentation/api/tables/export-handlers.ts
 *
 * ──────────────────────────────────────────────────────────────────────────
 * WHAT THIS FILE COVERS
 * ──────────────────────────────────────────────────────────────────────────
 * The single-record GET, the POST 201 echo, the PATCH 200 echo, the
 * view-records response, the CSV export header and the realtime field list, one
 * per spec, beside the LIST endpoint the other suites read. Field-level read has
 * one predicate (`field-read-filter-service.ts`), so a response shape that
 * stopped asking it fails here.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * ORACLE DESIGN — why each absence assertion can actually fail
 * ──────────────────────────────────────────────────────────────────────────
 * An absence assertion passes when the feature is entirely broken, so each
 * test below carries TWO positive controls:
 *
 *   1. A DB probe (`executeQuery`) proving the restricted value IS stored on
 *      the row. Absence in the response therefore means the server REFUSED to
 *      serve it, not that the column was empty. (`executeQuery` always returns
 *      a constructed `{ rows, rowCount }`, so the probe asserts on
 *      `rows[0].<col>` / `rowCount` — never `toBeDefined()`.)
 *   2. A readable sibling field (`name`) asserted PRESENT in the very same
 *      response body. If the response shape changed, the endpoint 404'd, or
 *      the payload came back empty, that assertion fails and the absence
 *      assertion cannot pass vacuously.
 *
 * Several tests add a third control: the SAME request as `admin`, which MUST
 * see `salary`. That proves the field is reachable through this exact code
 * path and that the member's absence is a permission decision.
 *
 * SALARY_MARKER is deliberately an odd, searchable number so a raw-text
 * `not.toContain` can be used where a response's shape is not fixed.
 *
 * -007 and -008 pin two echoes with a path of their own: a PATCH whose every
 * field the write filter drops, and the single-record restore. Each builds its
 * answer from the whole row and strips it like any other read.
 */

/** Stored salary. Odd + searchable so raw-body `not.toContain` is meaningful. */
const SALARY_MARKER = '987654'

/**
 * Table config shared by the specs below.
 *
 * `salary` uses an EXPLICIT `permissions.fields` read grant rather than the
 * built-in default rules — an explicit grant replaces the defaults entirely
 * (`field-read-filter.ts` precedence step 3), and it is the branch real configs
 * use. The built-in DEFAULT branch is covered separately, for the viewer role,
 * in `viewer-role-read-strip.spec.ts`.
 *
 * `user_id` carries an admin-only WRITE grant. It is not decoration: it is the
 * only way to reach the `handleNoAllowedFields` branch that -007 exercises.
 */
const employeesApp = {
  name: 'field-read-strip-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    defaultRole: 'viewer',
  },
  tables: [
    {
      id: 1,
      name: 'employees',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        { id: 2, name: 'salary', type: 'currency' as const, currency: 'USD' },
        { id: 3, name: 'user_id', type: 'single-line-text' },
      ],
      permissions: {
        read: ['member', 'admin'],
        create: ['member', 'admin'],
        update: ['member', 'admin'],
        delete: ['member', 'admin'],
        fields: [
          // A member may not read the salary, so it is hers to write only
          // through this explicit write grant: the echoes below must strip a
          // value she was allowed to send.
          { field: 'salary', read: ['admin'], write: ['member', 'admin'] },
          { field: 'user_id', write: ['admin'] },
        ],
      },
    },
  ],
} as const

/** The hosted app's visible client id, and its two write-only values. */
const CLIENT_ID = 'client-7f3a-cloud-sign-in'
const CLIENT_SECRET = 'cs_live_EXAMPLE_original'
const SIGNING_KEY = 'sigkey-EXAMPLE-stored'

/** The hosted app with both write-only values stored. */
const insertHostedAppWithSigningKey = `INSERT INTO apps (id, slug, sso_client_id, sso_client_secret, signing_key) VALUES (1, 'atelier-mercier', '${CLIENT_ID}', '${CLIENT_SECRET}', '${SIGNING_KEY}')`

/**
 * The hosted apps shown through views (APP-TABLES-WRITE-ONLY-050). The table is
 * the operators' alone. A public view lists each app's address; a member's view
 * hands her the client id and the client secret's flag, to follow a rotation.
 * No view lists the signing key.
 */
const appsShownByViews = {
  name: 'cloud',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'apps',
      fields: [
        { id: 1, name: 'slug', type: 'single-line-text' as const },
        { id: 2, name: 'sso_client_id', type: 'single-line-text' as const },
        { id: 3, name: 'sso_client_secret', type: 'single-line-text' as const, writeOnly: true },
        { id: 4, name: 'signing_key', type: 'long-text' as const, writeOnly: true },
      ],
      permissions: { read: ['admin'], create: ['admin'], update: ['admin'], delete: ['admin'] },
      views: [
        {
          id: 'directory',
          name: 'Directory',
          fields: ['slug', 'sso_client_id'],
          permissions: { public: true },
        },
        {
          id: 'rotation',
          name: 'Rotation',
          fields: ['slug', 'sso_client_id', 'sso_client_secret'],
          permissions: { read: ['member', 'admin'] },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'directory',
      path: '/directory',
      components: [{ type: 'table' as const, dataSource: { table: 'apps', view: 'directory' } }],
    },
  ],
}

/** The one app a view answers this reader, and the flags beside it. */
const appThroughView = async (request: Page['request'], view: string) => {
  const response = await request.get(`/api/tables/apps/views/${view}/records`)
  expect(response.status(), view).toBe(200)
  const text = await response.text()
  expect(text).not.toContain(CLIENT_SECRET)
  expect(text).not.toContain(SIGNING_KEY)
  const { records } = JSON.parse(text)
  expect(records).toHaveLength(1)
  expect(records[0].fields.sso_client_id).toBe(CLIENT_ID)
  return records[0] as { readonly _writeOnly?: Readonly<Record<string, boolean>> }
}

/** APP-TABLES-WRITE-ONLY-050, shared by the @spec and the regression: the app is up. */
const expectFlagsOfListedFields = async (page: Page, accounts: FlagAccounts) => {
  // WHEN: a visitor reads the public directory
  // THEN: she is given the app, and no flag, since the view lists no write-only field
  await page.context().clearCookies()
  expect(await appThroughView(page.request, 'directory')).not.toHaveProperty('_writeOnly')
  // AND: the page drawn from it shows her the app and names neither secret
  const served = await page.request.get('/directory')
  expect(served.status()).toBe(200)
  await page.goto('/directory')
  await expect(page.getByRole('row').filter({ hasText: CLIENT_ID })).toBeVisible()
  for (const html of [await served.text(), await page.content()]) {
    expect(html).not.toContain('sso_client_secret')
    expect(html).not.toContain('signing_key')
  }

  // WHEN: a member reads the rotation view, which lists the client secret
  // THEN: she is given that field's flag alone
  await accounts.createAuthenticatedMember({ email: 'noor-views@cloud.example' })
  expect((await appThroughView(page.request, 'rotation'))._writeOnly).toEqual({
    sso_client_secret: true,
  })

  // WHEN: an operator, who reads the table, reads the same views
  // THEN: she is given every flag
  await page.context().clearCookies()
  await accounts.createAuthenticatedAdmin({ email: 'camille-views@cloud.example' })
  for (const view of ['directory', 'rotation']) {
    expect((await appThroughView(page.request, view))._writeOnly, view).toEqual({
      sso_client_secret: true,
      signing_key: true,
    })
  }
}

type FlagAccounts = {
  readonly createAuthenticatedMember: (user: { email: string }) => Promise<unknown>
  readonly createAuthenticatedAdmin: (user: { email: string }) => Promise<unknown>
}

test.describe('US-TABLES-PERMISSIONS-FIELD-READ-STRIP-RESPONSE-SHAPES: Field read-strip on every response shape', () => {
  test(
    'APP-TABLES-FIELD-READ-STRIP-001: a single-record GET strips a read-restricted field from both the fields envelope and the flat alias',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: one employee row whose `salary` is admin-read-only.
      await startServerWithSchema(employeesApp)
      await executeQuery(
        `INSERT INTO employees (name, salary, user_id) VALUES ('Ada Lovelace', ${SALARY_MARKER}, 'u-1')`
      )

      // CONTROL 1: the restricted value really is on the row, so a later
      // absence cannot mean "the column was empty".
      const stored = await executeQuery(`SELECT salary FROM employees WHERE name = 'Ada Lovelace'`)
      expect(stored.rowCount).toBe(1)
      expect(Number(stored.rows[0].salary)).toBe(Number(SALARY_MARKER))

      // WHEN: a member fetches that single record.
      await createAuthenticatedMember({ email: 'member-get@example.com' })
      const memberResponse = await request.get('/api/tables/employees/records/1')

      // THEN: the record comes back, readable sibling intact...
      expect(memberResponse.status()).toBe(200)
      const memberBody = await memberResponse.json()
      // CONTROL 2: the response is a real, populated record.
      expect(memberBody.fields.name).toBe('Ada Lovelace')

      // ...and `salary` is absent from BOTH shapes this endpoint emits.
      // `getRecordResponseSchema` is `.passthrough()`, so the root-level flat
      // aliases survive validation — asserting only on `.fields` would miss a
      // leak through `body.salary`.
      expect(memberBody.fields).not.toHaveProperty('salary')
      expect(memberBody).not.toHaveProperty('salary')
      expect(await memberResponse.text()).not.toContain(SALARY_MARKER)

      // CONTROL 3: an admin hitting the SAME path DOES receive it — proving
      // this code path can serve the field at all.
      await signOut()
      await createAuthenticatedAdmin({ email: 'admin-get@example.com' })
      const adminResponse = await request.get('/api/tables/employees/records/1')
      expect(adminResponse.status()).toBe(200)
      const adminBody = await adminResponse.json()
      expect(Number(adminBody.fields.salary)).toBe(Number(SALARY_MARKER))
    }
  )

  test(
    'APP-TABLES-FIELD-READ-STRIP-002: the POST 201 create echo strips a read-restricted field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a member who may create employees but may not read `salary`.
      await startServerWithSchema(employeesApp)
      await createAuthenticatedMember({ email: 'member-post@example.com' })

      // WHEN: the member creates a record, supplying a salary they may write
      // but may not read back.
      const response = await request.post('/api/tables/employees/records', {
        data: { fields: { name: 'Grace Hopper', salary: Number(SALARY_MARKER) } },
      })

      // THEN: creation succeeds and the echo carries the readable field...
      expect(response.status()).toBe(201)
      const body = await response.json()
      // CONTROL 2: a real, populated echo — not an empty envelope.
      expect(body.fields.name).toBe('Grace Hopper')

      // ...but never the restricted one, in either shape.
      expect(body.fields).not.toHaveProperty('salary')
      expect(body).not.toHaveProperty('salary')
      expect(await response.text()).not.toContain(SALARY_MARKER)

      // CONTROL 1: the write DID land — so the echo's omission is a read
      // decision, not a dropped write. Without this probe the test would also
      // pass if `salary` were silently discarded on create.
      const stored = await executeQuery(`SELECT salary FROM employees WHERE name = 'Grace Hopper'`)
      expect(stored.rowCount).toBe(1)
      expect(Number(stored.rows[0].salary)).toBe(Number(SALARY_MARKER))
    }
  )

  test(
    'APP-TABLES-FIELD-READ-STRIP-003: the PATCH 200 update echo strips a read-restricted field — writing name must not return salary',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: an existing row carrying a restricted salary.
      await startServerWithSchema(employeesApp)
      await executeQuery(
        `INSERT INTO employees (name, salary, user_id) VALUES ('Katherine Johnson', ${SALARY_MARKER}, 'u-2')`
      )
      const stored = await executeQuery(
        `SELECT salary FROM employees WHERE name = 'Katherine Johnson'`
      )
      expect(stored.rowCount).toBe(1)
      expect(Number(stored.rows[0].salary)).toBe(Number(SALARY_MARKER))

      // WHEN: a member updates ONLY the readable field. The echo is rebuilt
      // from the whole row, so it has to be filtered: `salary`, which the caller
      // never asked for and may not read, stays out of it.
      await createAuthenticatedMember({ email: 'member-patch@example.com' })
      const response = await request.patch('/api/tables/employees/records/1', {
        data: { fields: { name: 'Katherine G. Johnson' } },
      })

      // THEN: the update applies and the echo shows the new value...
      expect(response.status()).toBe(200)
      const body = await response.json()
      // CONTROL 2: the echo is a real record reflecting the write. Note the
      // PATCH path returns a BARE object (`c.json(updateResult, 200)`), not
      // the `{ record }` envelope `updateRecordResponseSchema` describes.
      expect(body.fields.name).toBe('Katherine G. Johnson')

      // ...with the restricted field absent from both shapes.
      expect(body.fields).not.toHaveProperty('salary')
      expect(body).not.toHaveProperty('salary')
      expect(await response.text()).not.toContain(SALARY_MARKER)

      // CONTROL 1: the row still holds the salary — the echo omitted it, the
      // update did not erase it.
      const after = await executeQuery(
        `SELECT salary FROM employees WHERE name = 'Katherine G. Johnson'`
      )
      expect(after.rowCount).toBe(1)
      expect(Number(after.rows[0].salary)).toBe(Number(SALARY_MARKER))
    }
  )

  test(
    'APP-TABLES-FIELD-READ-STRIP-004: a view-records response strips a read-restricted field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the employees table exposed through a declared view.
      await startServerWithSchema({
        ...employeesApp,
        tables: [
          {
            ...employeesApp.tables[0],
            views: [{ id: 'all-employees', name: 'all-employees' }],
          },
        ],
      })
      await executeQuery(
        `INSERT INTO employees (name, salary, user_id) VALUES ('Mary Jackson', ${SALARY_MARKER}, 'u-3')`
      )
      const stored = await executeQuery(`SELECT salary FROM employees WHERE name = 'Mary Jackson'`)
      expect(stored.rowCount).toBe(1)
      expect(Number(stored.rows[0].salary)).toBe(Number(SALARY_MARKER))

      // WHEN: a member reads the view's records.
      await createAuthenticatedMember({ email: 'member-view@example.com' })
      const response = await request.get('/api/tables/employees/views/all-employees/records')

      // THEN: the view returns the row with its readable field...
      expect(response.status()).toBe(200)
      const body = await response.json()
      // CONTROL 2: the view actually produced a row.
      expect(body.records).toHaveLength(1)
      expect(body.records[0].fields.name).toBe('Mary Jackson')

      // ...and the restricted field is stripped on this path too. The view
      // path reaches the filter through a DIFFERENT program
      // (`getViewRecordsProgram` → `processRecords`) than the list endpoint,
      // so covering the list endpoint alone never proved this.
      expect(body.records[0].fields).not.toHaveProperty('salary')
      expect(await response.text()).not.toContain(SALARY_MARKER)
    }
  )

  test(
    'APP-TABLES-FIELD-READ-STRIP-005: a CSV export omits the read-restricted column from the header and the rows',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a row with a restricted salary.
      await startServerWithSchema(employeesApp)
      await executeQuery(
        `INSERT INTO employees (name, salary, user_id) VALUES ('Dorothy Vaughan', ${SALARY_MARKER}, 'u-4')`
      )
      const stored = await executeQuery(
        `SELECT salary FROM employees WHERE name = 'Dorothy Vaughan'`
      )
      expect(stored.rowCount).toBe(1)
      expect(Number(stored.rows[0].salary)).toBe(Number(SALARY_MARKER))

      // WHEN: a member exports the table as CSV.
      await createAuthenticatedMember({ email: 'member-csv@example.com' })
      const response = await request.get('/api/tables/employees/export')
      expect(response.status()).toBe(200)
      const csv = await response.text()
      const [header = '', ...rows] = csv.trim().split('\n')

      // THEN: the export contains the readable column and the row...
      // CONTROL 2: a real export with a real data row, so the absence below
      // is not "the export was empty".
      expect(header).toContain('name')
      expect(rows.length).toBeGreaterThanOrEqual(1)
      expect(csv).toContain('Dorothy Vaughan')

      // ...and neither the restricted COLUMN NAME nor its VALUE appears.
      // Columns are derived from the already-filtered first record, so this
      // holds transitively — pinning it here means a future refactor that
      // derives columns from `table.fields` instead fails loudly.
      expect(header).not.toContain('salary')
      expect(csv).not.toContain(SALARY_MARKER)

      // AND: an explicit `?fields=` cannot re-add the stripped column.
      // `visibleFields` only ever narrows.
      const forced = await request.get('/api/tables/employees/export?fields=name,salary')
      expect(forced.status()).toBe(200)
      const forcedCsv = await forced.text()
      expect(forcedCsv).toContain('Dorothy Vaughan')
      expect(forcedCsv).not.toContain(SALARY_MARKER)
    }
  )

  test(
    'APP-TABLES-FIELD-READ-STRIP-006: the realtime subscription field whitelist excludes a read-restricted field',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      // GIVEN: a subscribable employees table with a stored restricted salary.
      await startServerWithSchema(employeesApp)
      await executeQuery(
        `INSERT INTO employees (name, salary, user_id) VALUES ('Annie Easley', ${SALARY_MARKER}, 'u-5')`
      )
      const stored = await executeQuery(`SELECT salary FROM employees WHERE name = 'Annie Easley'`)
      expect(stored.rowCount).toBe(1)
      expect(Number(stored.rows[0].salary)).toBe(Number(SALARY_MARKER))

      // WHEN: a member subscribes.
      //
      // The oracle is the `X-Subscription-Fields` response header, which
      // carries the EFFECTIVE column whitelist computed by
      // `resolveColumnWhitelist` → `isFieldReadableByCaller`. It is the same
      // whitelist `applyFieldSelection` later applies to every broadcast
      // `record` / `oldRecord`, and unlike racing a live broadcast it is
      // deterministic.
      await createAuthenticatedMember({ email: 'member-sse@example.com' })
      const memberResponse = await request.get('/api/tables/employees/subscribe/sse')
      expect(memberResponse.status()).toBe(200)
      const memberFields = memberResponse.headers()['x-subscription-fields'] ?? ''

      // THEN: the readable field is in the whitelist...
      // CONTROL 2: a non-empty whitelist naming a real column, so the
      // exclusion below is not "the header was blank".
      expect(memberFields).toContain('name')
      // ...and the restricted one is not.
      expect(memberFields).not.toContain('salary')

      // AND: an explicit `?fields=` request cannot widen it — the client
      // selection only ever narrows the server-computed whitelist.
      const forced = await request.get('/api/tables/employees/subscribe/sse?fields=name,salary')
      expect(forced.status()).toBe(200)
      expect(forced.headers()['x-subscription-fields'] ?? '').not.toContain('salary')

      // CONTROL 3: an admin asking for the SAME `?fields=name,salary` DOES get
      // `salary` in the whitelist — proving the header can carry it and the
      // member's exclusion is a permission decision, not a header that never
      // lists that column.
      //
      // The admin control must go through `?fields=` rather than the bare
      // subscribe: `effectiveFields` is `narrowRequestedColumns(plan, ...)`,
      // which returns `undefined` — meaning "no narrowing, all columns" — when
      // nothing is excluded and nothing was requested, and the header is then
      // omitted entirely (subscribe-handlers.ts:461). Comparing a bare admin
      // subscribe against a bare member one would therefore compare a present
      // header with an absent one and prove nothing.
      await signOut()
      await createAuthenticatedAdmin({ email: 'admin-sse@example.com' })
      const adminResponse = await request.get(
        '/api/tables/employees/subscribe/sse?fields=name,salary'
      )
      expect(adminResponse.status()).toBe(200)
      expect(adminResponse.headers()['x-subscription-fields'] ?? '').toContain('salary')
    }
  )

  test(
    'APP-TABLES-FIELD-READ-STRIP-007: a PATCH whose body reduces to only system-protected fields must not echo the raw unfiltered record',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: an existing row with a restricted salary.
      //
      // `handleNoAllowedFields` (record-update-handler.ts) is reached when every
      // field of the PATCH body was dropped by the WRITE-permission filter, here
      // a body that holds only `user_id`. It answers the record unchanged, in a
      // `{ record }` envelope that no other PATCH branch uses, stripped of what
      // the caller may not read.
      await startServerWithSchema(employeesApp)
      await executeQuery(
        `INSERT INTO employees (name, salary, user_id) VALUES ('Melba Roy', ${SALARY_MARKER}, 'u-6')`
      )
      const stored = await executeQuery(`SELECT salary FROM employees WHERE name = 'Melba Roy'`)
      expect(stored.rowCount).toBe(1)
      expect(Number(stored.rows[0].salary)).toBe(Number(SALARY_MARKER))

      await createAuthenticatedMember({ email: 'member-noallowed@example.com' })

      // CONTROL 2: establish the baseline on the ordinary read path — the
      // member CAN see this row and CANNOT see its salary. Without this, a
      // later absence could just mean the member has no access at all.
      const baseline = await request.get('/api/tables/employees/records/1')
      expect(baseline.status()).toBe(200)
      const baselineBody = await baseline.json()
      expect(baselineBody.fields.name).toBe('Melba Roy')
      expect(baselineBody.fields).not.toHaveProperty('salary')

      // WHEN: the member PATCHes ONLY the admin-write-only `user_id`.
      const response = await request.patch('/api/tables/employees/records/1', {
        data: { fields: { user_id: 'u-hijack' } },
      })

      // THEN: whatever the status, the restricted value must not come back.
      //
      // The status is asserted loosely on purpose. 200-unchanged and 404 are
      // both correct answers (S1 anti-enumeration,
      // matching the sibling branch); pinning either one would make this spec
      // fail on a legitimate change. The stripped value is the contract; the status is not.
      expect([200, 404]).toContain(response.status())
      expect(await response.text()).not.toContain(SALARY_MARKER)

      // CONTROL 1: the row was untouched, so the absence above is a filtering
      // decision and not a side effect of the PATCH having wiped the column.
      const after = await executeQuery(`SELECT salary FROM employees WHERE name = 'Melba Roy'`)
      expect(after.rowCount).toBe(1)
      expect(Number(after.rows[0].salary)).toBe(Number(SALARY_MARKER))
    }
  )

  test(
    'APP-TABLES-FIELD-READ-STRIP-008: the single-record restore echo strips a read-restricted field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a soft-deleted row with a restricted salary.
      //
      // Restoring is gated by the delete permission, so a role that may delete
      // and restore but may not read `salary` gets the echo without it. The
      // batch sibling (`POST .../records/batch/restore`) returns a count only.
      await startServerWithSchema(employeesApp)
      await executeQuery(
        `INSERT INTO employees (name, salary, user_id) VALUES ('Evelyn Boyd', ${SALARY_MARKER}, 'u-7')`
      )
      const stored = await executeQuery(`SELECT salary FROM employees WHERE name = 'Evelyn Boyd'`)
      expect(stored.rowCount).toBe(1)
      expect(Number(stored.rows[0].salary)).toBe(Number(SALARY_MARKER))

      await createAuthenticatedMember({ email: 'member-restore@example.com' })

      const deleted = await request.delete('/api/tables/employees/records/1')
      expect([200, 204]).toContain(deleted.status())

      // WHEN: the member restores it.
      const response = await request.post('/api/tables/employees/records/1/restore')

      // THEN: the restore succeeds and its echo carries the readable field...
      expect(response.status()).toBe(200)
      const body = await response.json()
      // CONTROL 2: the echo really does carry the record. This is what makes
      // the absence below meaningful — the endpoint DOES return record fields,
      // it simply must not return this one.
      expect(body.record.fields.name).toBe('Evelyn Boyd')

      // ...and not the restricted one.
      expect(body.record.fields).not.toHaveProperty('salary')
      expect(await response.text()).not.toContain(SALARY_MARKER)

      // CONTROL 1: the row is genuinely back and still holds the salary.
      const after = await executeQuery(
        `SELECT salary, deleted_at FROM employees WHERE name = 'Evelyn Boyd'`
      )
      expect(after.rowCount).toBe(1)
      expect(Number(after.rows[0].salary)).toBe(Number(SALARY_MARKER))
      expect(after.rows[0].deleted_at).toBeNull()
    }
  )

  test(
    'APP-TABLES-WRITE-ONLY-050: a view gives a reader it alone lets in the presence flag of the write-only fields it lists, and of those alone, while someone who reads the table is given every flag',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      for (const databaseEngine of ['sqlite', 'postgres'] as const) {
        // GIVEN: a hosted app with both secrets stored, shown through two views
        await startServerWithSchema(appsShownByViews, {
          databaseEngine,
          freshDatabase: true,
          // An in-process worker keeps the first database it boots.
          mode: 'spawn',
        })
        await executeQuery(insertHostedAppWithSigningKey)

        // WHEN: a visitor, a member, then an operator reads them
        // THEN: each is given the flags of the fields the view serves her
        await expectFlagsOfListedFields(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
        })
      }
    }
  )

  test(
    'APP-TABLES-FIELD-READ-STRIP-REGRESSION: a read-restricted field never reaches a member through any record-bearing response shape',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      page,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      signOut,
    }) => {
      test.setTimeout(180_000)

      await startServerWithSchema({
        ...employeesApp,
        tables: [
          {
            ...employeesApp.tables[0],
            views: [{ id: 'all-employees', name: 'all-employees' }],
          },
        ],
      })

      await createAuthenticatedMember({ email: 'member-regression@example.com' })

      let createdId = 0

      await test.step('APP-TABLES-FIELD-READ-STRIP-002: POST 201 echo strips salary', async () => {
        const response = await request.post('/api/tables/employees/records', {
          data: { fields: { name: 'Regression Subject', salary: Number(SALARY_MARKER) } },
        })
        expect(response.status()).toBe(201)
        const body = await response.json()
        expect(body.fields.name).toBe('Regression Subject')
        expect(body.fields).not.toHaveProperty('salary')
        expect(await response.text()).not.toContain(SALARY_MARKER)
        createdId = Number(body.id)
        expect(createdId).toBeGreaterThan(0)

        // The write landed — every later omission is a read decision.
        const stored = await executeQuery(
          `SELECT salary FROM employees WHERE name = 'Regression Subject'`
        )
        expect(stored.rowCount).toBe(1)
        expect(Number(stored.rows[0].salary)).toBe(Number(SALARY_MARKER))
      })

      await test.step('APP-TABLES-FIELD-READ-STRIP-001: single-record GET strips salary', async () => {
        const response = await request.get(`/api/tables/employees/records/${createdId}`)
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.fields.name).toBe('Regression Subject')
        expect(body.fields).not.toHaveProperty('salary')
        expect(body).not.toHaveProperty('salary')
        expect(await response.text()).not.toContain(SALARY_MARKER)
      })

      await test.step('APP-TABLES-FIELD-READ-STRIP-003: PATCH 200 echo strips salary', async () => {
        const response = await request.patch(`/api/tables/employees/records/${createdId}`, {
          data: { fields: { name: 'Regression Subject II' } },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.fields.name).toBe('Regression Subject II')
        expect(body.fields).not.toHaveProperty('salary')
        expect(await response.text()).not.toContain(SALARY_MARKER)
      })

      await test.step('APP-TABLES-FIELD-READ-STRIP-004: view-records response strips salary', async () => {
        const response = await request.get('/api/tables/employees/views/all-employees/records')
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.records.length).toBeGreaterThanOrEqual(1)
        expect(body.records[0].fields.name).toBe('Regression Subject II')
        expect(body.records[0].fields).not.toHaveProperty('salary')
        expect(await response.text()).not.toContain(SALARY_MARKER)
      })

      await test.step('APP-TABLES-FIELD-READ-STRIP-005: CSV export omits the salary column and value', async () => {
        const response = await request.get('/api/tables/employees/export')
        expect(response.status()).toBe(200)
        const csv = await response.text()
        const [header = ''] = csv.trim().split('\n')
        expect(header).toContain('name')
        expect(csv).toContain('Regression Subject II')
        expect(header).not.toContain('salary')
        expect(csv).not.toContain(SALARY_MARKER)
      })

      await test.step('APP-TABLES-FIELD-READ-STRIP-006: realtime whitelist excludes salary', async () => {
        const response = await request.get('/api/tables/employees/subscribe/sse')
        expect(response.status()).toBe(200)
        const fields = response.headers()['x-subscription-fields'] ?? ''
        expect(fields).toContain('name')
        expect(fields).not.toContain('salary')
      })

      await test.step('admin control: the same shapes DO carry salary for an admin', async () => {
        await signOut()
        await createAuthenticatedAdmin({ email: 'admin-regression@example.com' })
        const response = await request.get(`/api/tables/employees/records/${createdId}`)
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(Number(body.fields.salary)).toBe(Number(SALARY_MARKER))
      })

      // ── Story: APP-TABLES-FIELD-READ-STRIP-REGRESSION-2 ──
      {
        await test.step('APP-TABLES-FIELD-READ-STRIP-REGRESSION-2: the two echoes with a path of their own (system-protected PATCH, single-record restore) strip a read-restricted field', async () => {
          await startServerWithSchema(employeesApp, { freshDatabase: true })
          await executeQuery(
            `INSERT INTO employees (name, salary, user_id) VALUES ('Leak Probe', ${SALARY_MARKER}, 'u-9')`
          )
          const stored = await executeQuery(
            `SELECT salary FROM employees WHERE name = 'Leak Probe'`
          )
          expect(stored.rowCount).toBe(1)
          expect(Number(stored.rows[0].salary)).toBe(Number(SALARY_MARKER))

          await createAuthenticatedMember({ email: 'member-regression2@example.com' })
        })

        await test.step('APP-TABLES-FIELD-READ-STRIP-007: system-protected-only PATCH does not echo the raw record', async () => {
          const response = await request.patch('/api/tables/employees/records/1', {
            data: { fields: { user_id: 'u-hijack' } },
          })
          expect([200, 404]).toContain(response.status())
          expect(await response.text()).not.toContain(SALARY_MARKER)
        })

        await test.step('APP-TABLES-FIELD-READ-STRIP-008: restore echo strips salary', async () => {
          const deleted = await request.delete('/api/tables/employees/records/1')
          expect([200, 204]).toContain(deleted.status())
          const response = await request.post('/api/tables/employees/records/1/restore')
          expect(response.status()).toBe(200)
          const body = await response.json()
          expect(body.record.fields.name).toBe('Leak Probe')
          expect(body.record.fields).not.toHaveProperty('salary')
          expect(await response.text()).not.toContain(SALARY_MARKER)
        })
      }

      await test.step('APP-TABLES-WRITE-ONLY-050: a view gives a reader it alone lets in the flags of the write-only fields it lists', async () => {
        await startServerWithSchema(appsShownByViews, { freshDatabase: true })
        await executeQuery(insertHostedAppWithSigningKey)
        await expectFlagsOfListedFields(page, {
          createAuthenticatedMember,
          createAuthenticatedAdmin,
        })
      })
    }
  )
})
