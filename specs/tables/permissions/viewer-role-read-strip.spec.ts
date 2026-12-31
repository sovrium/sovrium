/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { MCP_AUTH, asApiKey } from '@/specs/fixtures/mcp'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the `viewer` role's field-level read strip, driven by the
 * BUILT-IN DEFAULT rules.
 *
 * User Story: US-TABLES-PERMISSIONS-VIEWER-ROLE-READ-STRIP
 *
 * Source: src/domain/models/app/tables/field-read-filter-service.ts
 *         (`shouldExcludeForViewer`, `isFieldExcludedByDefaultRules`)
 *
 * ──────────────────────────────────────────────────────────────────────────
 * WHAT THIS FILE COVERS
 * ──────────────────────────────────────────────────────────────────────────
 * `viewer` is the most restricted built-in role, and the one carrying the
 * broadest default exclusions.
 *
 * This file is deliberately the DEFAULT-RULES counterpart to
 * `field-read-strip-response-shapes.spec.ts`, which covers the same six
 * response shapes through an EXPLICIT `permissions.fields` grant. The two
 * branches are mutually exclusive by design: `isFieldReadableByCaller`
 * consults the built-in defaults ONLY when the table declares no
 * `permissions.fields` (precedence step 4). Covering one proves nothing about
 * the other, and the defaults are the branch a config gets by saying nothing —
 * i.e. the one most apps actually run.
 *
 * The default rules for `viewer` (`shouldExcludeForViewer`) are strict:
 *   - every `email` / `phone-number` / `currency` field is excluded outright;
 *   - everything else is excluded unless it is BOTH `single-line-text` AND
 *     named `name` or `title`.
 * So on the `contacts` table below a viewer may read `name` and nothing else.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * ORACLE DESIGN
 * ──────────────────────────────────────────────────────────────────────────
 * Every absence assertion is paired with:
 *   1. an `executeQuery` probe proving the excluded values ARE on the row
 *      (asserting `rowCount` / `rows[0].<col>`, never `toBeDefined()` — that
 *      is unfalsifiable for a helper that always returns a constructed object);
 *   2. `name` asserted PRESENT in the same response, so an empty payload or a
 *      changed shape cannot let the absence pass vacuously;
 *   3. where the shape allows it, the SAME request as `member` or `admin`,
 *      which DOES see the field — proving the exclusion is role-specific and
 *      not a column the endpoint never emits.
 */

const SALARY_MARKER = '441122'
const EMAIL_MARKER = 'private-viewer-probe@example.com'
const NOTES_MARKER = 'internal-only-note-77'

/**
 * No `permissions.fields` block anywhere — that omission is the point. It is
 * what routes `isFieldReadableByCaller` into the built-in default rules
 * instead of an explicit grant.
 *
 * `viewer` is given table-level read/create/update so that the create and
 * update ECHO shapes are reachable. A value the caller may not read is never
 * hers to change, so a viewer may not write `email`, `salary` or `notes`
 * either; the three carry DEFAULTS instead, so a viewer's create of a `name`
 * alone still stores a value of each that the create echo must not hand back
 * (-002). -003 patches `name` on a row that already holds them.
 */
const contactsApp = {
  name: 'viewer-read-strip-app',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    defaultRole: 'viewer',
  },
  tables: [
    {
      id: 1,
      name: 'contacts',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        { id: 2, name: 'email', type: 'email', default: EMAIL_MARKER },
        {
          id: 3,
          name: 'salary',
          type: 'currency' as const,
          currency: 'USD',
          default: Number(SALARY_MARKER),
        },
        { id: 4, name: 'notes', type: 'long-text', default: NOTES_MARKER },
      ],
      permissions: {
        read: ['viewer', 'member', 'admin'],
        create: ['viewer', 'member', 'admin'],
        update: ['viewer', 'member', 'admin'],
      },
      views: [{ id: 'all-contacts', name: 'all-contacts' }],
    },
  ],
} as const

const seedContact = `INSERT INTO contacts (name, email, salary, notes) VALUES ('Ada Lovelace', '${EMAIL_MARKER}', ${SALARY_MARKER}, '${NOTES_MARKER}')`

/** Every value a viewer must never receive, in one place. */
const HIDDEN_MARKERS = [EMAIL_MARKER, SALARY_MARKER, NOTES_MARKER] as const

const VISIT_ADDRESS = '14 rue des Tanneurs Rêveurs, Sablé'
const VISIT_CREW = 3

/**
 * APP-TABLES-VIEWER-READ-STRIP-008 — a joinery's site visits: a day, an
 * address and a crew size. None is a single-line text named `name` or
 * `title`, so the built-in defaults leave a viewer no field of it at all,
 * while the table still lets her read its rows.
 */
const siteVisitsApp = {
  name: 'viewer-site-visits',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'site_visits',
      fields: [
        { id: 1, name: 'visit_day', type: 'date' as const },
        { id: 2, name: 'address', type: 'long-text' as const },
        { id: 3, name: 'crew_size', type: 'integer' as const },
      ],
      permissions: { read: ['viewer', 'member', 'admin'] },
    },
  ],
} as const

const seedSiteVisits = `INSERT INTO site_visits (visit_day, address, crew_size) VALUES
  ('2026-10-21', '${VISIT_ADDRESS}', ${VISIT_CREW}),
  ('2026-10-23', '${VISIT_ADDRESS}', ${VISIT_CREW})`

/** One CSV line's cells, a quoted cell unquoted (a formatted date may hold a comma). */
const csvCells = (line: string): readonly string[] =>
  [...line.matchAll(/(?:^|,)("(?:[^"]|"")*"|[^,]*)/g)].map((match) => {
    const cell = match[1] ?? ''
    return cell.startsWith('"') ? cell.slice(1, -1).replaceAll('""', '"') : cell
  })

/**
 * APP-TABLES-VIEWER-READ-STRIP-007 — the mcp-server template's viewer, who
 * asks an assistant about the knowledge base. With no `permissions.fields`
 * declared, the same default rules reach the MCP list tool: a viewer's
 * assistant sees each document's title and nothing else.
 */
const mcpNotesApp = {
  name: 'team-kb',
  auth: MCP_AUTH,
  tables: [
    {
      name: 'documents',
      fields: [
        { name: 'title', type: 'single-line-text' as const },
        { name: 'body', type: 'long-text' as const },
        { name: 'owner_email', type: 'email' as const },
      ],
      permissions: { read: 'authenticated' as const },
    },
  ],
}

test.describe('US-TABLES-PERMISSIONS-VIEWER-ROLE-READ-STRIP: Viewer-role default read strip', () => {
  test(
    'APP-TABLES-VIEWER-READ-STRIP-001: a single-record GET returns only the viewer-readable field',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedViewer,
      createAuthenticatedMember,
      signOut,
    }) => {
      // GIVEN: a contact row carrying an email, a salary and free-text notes.
      await startServerWithSchema(contactsApp)
      await executeQuery(seedContact)

      // CONTROL 1: all three restricted values really are stored, so their
      // absence downstream is refusal and not an empty row.
      const stored = await executeQuery(
        `SELECT email, salary, notes FROM contacts WHERE name = 'Ada Lovelace'`
      )
      expect(stored.rowCount).toBe(1)
      expect(stored.rows[0].email).toBe(EMAIL_MARKER)
      expect(Number(stored.rows[0].salary)).toBe(Number(SALARY_MARKER))
      expect(stored.rows[0].notes).toBe(NOTES_MARKER)

      // WHEN: a viewer reads the record.
      await createAuthenticatedViewer({ email: 'viewer-get@example.com' })
      const viewerResponse = await request.get('/api/tables/contacts/records/1')

      // THEN: `name` survives (it is single-line-text AND named `name`)...
      expect(viewerResponse.status()).toBe(200)
      const viewerBody = await viewerResponse.json()
      // CONTROL 2: a real, populated record.
      expect(viewerBody.fields.name).toBe('Ada Lovelace')

      // ...and every other field is stripped, from both the `fields` envelope
      // and the root-level flat aliases this endpoint also emits.
      for (const field of ['email', 'salary', 'notes'] as const) {
        expect(viewerBody.fields).not.toHaveProperty(field)
        expect(viewerBody).not.toHaveProperty(field)
      }
      const viewerText = await viewerResponse.text()
      for (const marker of HIDDEN_MARKERS) expect(viewerText).not.toContain(marker)

      // CONTROL 3: a MEMBER on the same path sees `email` and `notes` — the
      // member default rule excludes only `salary`. This proves the endpoint
      // can serve these columns and that the viewer's exclusions are
      // role-specific, not a blanket "this endpoint returns name only".
      await signOut()
      await createAuthenticatedMember({ email: 'member-get@example.com' })
      const memberResponse = await request.get('/api/tables/contacts/records/1')
      expect(memberResponse.status()).toBe(200)
      const memberBody = await memberResponse.json()
      expect(memberBody.fields.email).toBe(EMAIL_MARKER)
      expect(memberBody.fields.notes).toBe(NOTES_MARKER)
      expect(memberBody.fields).not.toHaveProperty('salary')
    }
  )

  test(
    'APP-TABLES-VIEWER-READ-STRIP-002: the POST 201 create echo hides the fields the viewer may not read, which the create stored',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedViewer }) => {
      // GIVEN: a viewer who may create contacts.
      await startServerWithSchema(contactsApp)
      await createAuthenticatedViewer({ email: 'viewer-post@example.com' })

      // AND (control): a value she may not read is not hers to write — a
      // create naming one is refused and stores nothing.
      const blind = await request.post('/api/tables/contacts/records', {
        data: { fields: { name: 'Blind Write', email: 'blind@example.com' } },
      })
      expect(blind.status()).toBe(404)
      expect(
        (await executeQuery(`SELECT id FROM contacts WHERE name = 'Blind Write'`)).rowCount
      ).toBe(0)

      // WHEN: the viewer creates a contact with the one field she may write.
      // The create stores the email, salary and notes defaults beside it.
      const response = await request.post('/api/tables/contacts/records', {
        data: { fields: { name: 'Grace Hopper' } },
      })

      // THEN: the create succeeds and echoes only the readable field.
      expect(response.status()).toBe(201)
      const body = await response.json()
      // CONTROL 2: a real, populated echo.
      expect(body.fields.name).toBe('Grace Hopper')
      for (const field of ['email', 'salary', 'notes'] as const) {
        expect(body.fields).not.toHaveProperty(field)
      }
      const text = await response.text()
      for (const marker of HIDDEN_MARKERS) expect(text).not.toContain(marker)

      // CONTROL 1: the hidden values ARE on the row. Without this the spec
      // would also pass if the create had stored none of them.
      const stored = await executeQuery(
        `SELECT email, salary, notes FROM contacts WHERE name = 'Grace Hopper'`
      )
      expect(stored.rowCount).toBe(1)
      expect(stored.rows[0].email).toBe(EMAIL_MARKER)
      expect(Number(stored.rows[0].salary)).toBe(Number(SALARY_MARKER))
      expect(stored.rows[0].notes).toBe(NOTES_MARKER)
    }
  )

  test(
    'APP-TABLES-VIEWER-READ-STRIP-003: the PATCH 200 update echo hides fields the viewer may not read',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedViewer }) => {
      // GIVEN: an existing contact with restricted values on it.
      await startServerWithSchema(contactsApp)
      await executeQuery(seedContact)
      const stored = await executeQuery(
        `SELECT email, salary FROM contacts WHERE name = 'Ada Lovelace'`
      )
      expect(stored.rowCount).toBe(1)
      expect(stored.rows[0].email).toBe(EMAIL_MARKER)

      // WHEN: a viewer patches ONLY the readable field. The echo is rebuilt
      // from the whole row, so an unfiltered implementation hands back email,
      // salary and notes the caller never mentioned.
      await createAuthenticatedViewer({ email: 'viewer-patch@example.com' })
      const response = await request.patch('/api/tables/contacts/records/1', {
        data: { fields: { name: 'Ada King' } },
      })

      // THEN: the update applies and the echo shows only `name`.
      expect(response.status()).toBe(200)
      const body = await response.json()
      // CONTROL 2: the echo reflects the write, so it is a real record.
      expect(body.fields.name).toBe('Ada King')
      for (const field of ['email', 'salary', 'notes'] as const) {
        expect(body.fields).not.toHaveProperty(field)
      }
      const text = await response.text()
      for (const marker of HIDDEN_MARKERS) expect(text).not.toContain(marker)

      // CONTROL 1: the row is intact — the echo omitted the values, the
      // update did not erase them.
      const after = await executeQuery(`SELECT email, salary FROM contacts WHERE name = 'Ada King'`)
      expect(after.rowCount).toBe(1)
      expect(after.rows[0].email).toBe(EMAIL_MARKER)
      expect(Number(after.rows[0].salary)).toBe(Number(SALARY_MARKER))
    }
  )

  test(
    'APP-TABLES-VIEWER-READ-STRIP-004: a view-records response strips every non-viewer-readable field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedViewer }) => {
      // GIVEN: the contacts table exposed through a declared view.
      await startServerWithSchema(contactsApp)
      await executeQuery(seedContact)
      const stored = await executeQuery(`SELECT notes FROM contacts WHERE name = 'Ada Lovelace'`)
      expect(stored.rowCount).toBe(1)
      expect(stored.rows[0].notes).toBe(NOTES_MARKER)

      // WHEN: a viewer reads the view.
      await createAuthenticatedViewer({ email: 'viewer-view@example.com' })
      const response = await request.get('/api/tables/contacts/views/all-contacts/records')

      // THEN: the row is returned with `name` only. The view path reaches the
      // filter through `getViewRecordsProgram`, a different program from the
      // list endpoint, so this is not implied by list coverage.
      expect(response.status()).toBe(200)
      const body = await response.json()
      // CONTROL 2: the view produced a row.
      expect(body.records).toHaveLength(1)
      expect(body.records[0].fields.name).toBe('Ada Lovelace')
      for (const field of ['email', 'salary', 'notes'] as const) {
        expect(body.records[0].fields).not.toHaveProperty(field)
      }
      const text = await response.text()
      for (const marker of HIDDEN_MARKERS) expect(text).not.toContain(marker)
    }
  )

  test(
    'APP-TABLES-VIEWER-READ-STRIP-005: a CSV export for a viewer contains only the readable column',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedViewer }) => {
      // GIVEN: a seeded contact.
      await startServerWithSchema(contactsApp)
      await executeQuery(seedContact)
      const stored = await executeQuery(
        `SELECT email, salary, notes FROM contacts WHERE name = 'Ada Lovelace'`
      )
      expect(stored.rowCount).toBe(1)
      expect(stored.rows[0].email).toBe(EMAIL_MARKER)

      // WHEN: the viewer exports the table.
      await createAuthenticatedViewer({ email: 'viewer-csv@example.com' })
      const response = await request.get('/api/tables/contacts/export')

      // THEN: the export carries the readable column and the row...
      expect(response.status()).toBe(200)
      const csv = await response.text()
      const [header = '', ...rows] = csv.trim().split('\n')
      // CONTROL 2: a real export with a real data row.
      expect(header).toContain('name')
      expect(rows.length).toBeGreaterThanOrEqual(1)
      expect(csv).toContain('Ada Lovelace')

      // ...and neither the restricted COLUMN NAMES nor their VALUES.
      for (const column of ['email', 'salary', 'notes'] as const) {
        expect(header).not.toContain(column)
      }
      for (const marker of HIDDEN_MARKERS) expect(csv).not.toContain(marker)

      // AND: naming the columns explicitly cannot re-add them.
      const forced = await request.get('/api/tables/contacts/export?fields=name,email,salary,notes')
      expect(forced.status()).toBe(200)
      const forcedCsv = await forced.text()
      expect(forcedCsv).toContain('Ada Lovelace')
      for (const marker of HIDDEN_MARKERS) expect(forcedCsv).not.toContain(marker)
    }
  )

  test(
    'APP-TABLES-VIEWER-READ-STRIP-006: the realtime field whitelist for a viewer excludes every restricted column',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedViewer,
      createAuthenticatedMember,
      signOut,
    }) => {
      // GIVEN: a subscribable contacts table.
      await startServerWithSchema(contactsApp)
      await executeQuery(seedContact)
      const stored = await executeQuery(`SELECT email FROM contacts WHERE name = 'Ada Lovelace'`)
      expect(stored.rowCount).toBe(1)
      expect(stored.rows[0].email).toBe(EMAIL_MARKER)

      // WHEN: a viewer subscribes.
      //
      // `X-Subscription-Fields` carries the EFFECTIVE whitelist that
      // `applyFieldSelection` later applies to every broadcast `record` and
      // `oldRecord`. It is the deterministic form of the same contract —
      // racing a live broadcast would test the same predicate more flakily.
      await createAuthenticatedViewer({ email: 'viewer-sse@example.com' })
      const viewerResponse = await request.get('/api/tables/contacts/subscribe/sse')
      expect(viewerResponse.status()).toBe(200)
      const viewerFields = viewerResponse.headers()['x-subscription-fields'] ?? ''

      // THEN: `name` is whitelisted and nothing else the viewer may not read.
      // CONTROL 2: a non-empty whitelist naming a real column.
      expect(viewerFields).toContain('name')
      for (const column of ['email', 'salary', 'notes'] as const) {
        expect(viewerFields).not.toContain(column)
      }

      // AND: an explicit request cannot widen it.
      const forced = await request.get(
        '/api/tables/contacts/subscribe/sse?fields=name,email,salary,notes'
      )
      expect(forced.status()).toBe(200)
      const forcedFields = forced.headers()['x-subscription-fields'] ?? ''
      for (const column of ['email', 'salary', 'notes'] as const) {
        expect(forcedFields).not.toContain(column)
      }

      // CONTROL 3: a MEMBER asking for the same columns DOES get `email` and
      // `notes` in the whitelist — the header can carry them, so the viewer's
      // omission is a permission decision.
      await signOut()
      await createAuthenticatedMember({ email: 'member-sse@example.com' })
      const memberResponse = await request.get(
        '/api/tables/contacts/subscribe/sse?fields=name,email,salary,notes'
      )
      expect(memberResponse.status()).toBe(200)
      const memberFields = memberResponse.headers()['x-subscription-fields'] ?? ''
      expect(memberFields).toContain('email')
      expect(memberFields).toContain('notes')
      expect(memberFields).not.toContain('salary')
    }
  )

  test(
    'APP-TABLES-VIEWER-READ-STRIP-008: on a table whose every field the defaults hide from a viewer, the CSV export answers what the list answers — a header of the system columns and one line per record — and the JSON export names each record',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedViewer }) => {
      // GIVEN: two site visits, on a table none of whose fields is a
      // single-line text named `name` or `title`
      await startServerWithSchema(siteVisitsApp)
      await executeQuery(seedSiteVisits)
      const stored = await executeQuery(`SELECT id FROM site_visits ORDER BY id`)
      expect(stored.rowCount).toBe(2)
      const ids = stored.rows.map((row) => String(row.id))

      // WHEN: the viewer lists the visits and exports them in both formats
      await createAuthenticatedViewer({ email: 'viewer-visits@example.com' })
      const list = await request.get('/api/tables/site_visits/records')
      const csvResponse = await request.get('/api/tables/site_visits/export')
      const jsonResponse = await request.get('/api/tables/site_visits/export?format=json')

      // CONTROL: the list gives the viewer both visits, each with its id and
      // its two dates and no field
      expect(list.status()).toBe(200)
      const listed = (
        (await list.json()) as {
          readonly records: readonly {
            readonly id: string | number
            readonly fields: Readonly<Record<string, unknown>>
            readonly createdAt: string
            readonly updatedAt: string
          }[]
        }
      ).records
      expect(listed.map((record) => String(record.id)).toSorted()).toEqual(ids.toSorted())
      for (const record of listed) {
        expect(record.fields).toEqual({})
        expect(Number.isNaN(Date.parse(record.createdAt))).toBe(false)
      }

      // THEN: the CSV opens with a header naming the system columns, and holds
      // one non-empty line per visit carrying its id and its two dates
      expect(csvResponse.status()).toBe(200)
      const csv = await csvResponse.text()
      const [header = '', ...lines] = csv.trimEnd().split('\n')
      expect(header).toBe('id,createdAt,updatedAt')
      expect(lines).toHaveLength(2)
      for (const line of lines) {
        const [id = '', createdAt = '', updatedAt = ''] = csvCells(line)
        expect(ids).toContain(id)
        expect(Number.isNaN(Date.parse(createdAt))).toBe(false)
        expect(Number.isNaN(Date.parse(updatedAt))).toBe(false)
      }

      // AND: no hidden field is written, by value or by name, in either format
      // (the crew size is checked by its name: a bare digit can sit in a timestamp)
      const json = await jsonResponse.text()
      for (const hidden of [VISIT_ADDRESS, 'address', 'crew_size', 'visit_day']) {
        expect(csv).not.toContain(hidden)
        expect(json).not.toContain(hidden)
      }

      // AND: the JSON export names each visit by its id rather than handing
      // back an empty object per record
      expect(jsonResponse.status()).toBe(200)
      const rows = JSON.parse(json) as readonly Readonly<Record<string, unknown>>[]
      expect(rows.map((row) => String(row['id'])).toSorted()).toEqual(ids.toSorted())
    }
  )

  test(
    'APP-TABLES-VIEWER-READ-STRIP-REGRESSION: a viewer receives only the viewer-readable field through every response shape',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedViewer,
      createAuthenticatedMember,
      signOut,
      mcpClient,
      createApiKey,
      createAuthenticatedAdmin,
    }) => {
      test.setTimeout(180_000)

      await startServerWithSchema(contactsApp)
      await createAuthenticatedViewer({ email: 'viewer-regression@example.com' })

      let createdId = 0

      await test.step('APP-TABLES-VIEWER-READ-STRIP-002: create echo hides the stored fields the viewer may not read', async () => {
        const response = await request.post('/api/tables/contacts/records', {
          data: { fields: { name: 'Regression Contact' } },
        })
        expect(response.status()).toBe(201)
        const body = await response.json()
        expect(body.fields.name).toBe('Regression Contact')
        for (const field of ['email', 'salary', 'notes'] as const) {
          expect(body.fields).not.toHaveProperty(field)
        }
        createdId = Number(body.id)
        expect(createdId).toBeGreaterThan(0)

        const stored = await executeQuery(
          `SELECT email FROM contacts WHERE name = 'Regression Contact'`
        )
        expect(stored.rowCount).toBe(1)
        expect(stored.rows[0].email).toBe(EMAIL_MARKER)
      })

      await test.step('APP-TABLES-VIEWER-READ-STRIP-001: single-record GET returns name only', async () => {
        const response = await request.get(`/api/tables/contacts/records/${createdId}`)
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.fields.name).toBe('Regression Contact')
        for (const field of ['email', 'salary', 'notes'] as const) {
          expect(body.fields).not.toHaveProperty(field)
          expect(body).not.toHaveProperty(field)
        }
        const text = await response.text()
        for (const marker of HIDDEN_MARKERS) expect(text).not.toContain(marker)
      })

      await test.step('APP-TABLES-VIEWER-READ-STRIP-003: update echo returns name only', async () => {
        const response = await request.patch(`/api/tables/contacts/records/${createdId}`, {
          data: { fields: { name: 'Regression Contact II' } },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.fields.name).toBe('Regression Contact II')
        const text = await response.text()
        for (const marker of HIDDEN_MARKERS) expect(text).not.toContain(marker)
      })

      await test.step('APP-TABLES-VIEWER-READ-STRIP-004: view records return name only', async () => {
        const response = await request.get('/api/tables/contacts/views/all-contacts/records')
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.records.length).toBeGreaterThanOrEqual(1)
        expect(body.records[0].fields.name).toBe('Regression Contact II')
        const text = await response.text()
        for (const marker of HIDDEN_MARKERS) expect(text).not.toContain(marker)
      })

      await test.step('APP-TABLES-VIEWER-READ-STRIP-005: CSV export carries the name column only', async () => {
        const response = await request.get('/api/tables/contacts/export')
        expect(response.status()).toBe(200)
        const csv = await response.text()
        const [header = ''] = csv.trim().split('\n')
        expect(header).toContain('name')
        expect(csv).toContain('Regression Contact II')
        for (const column of ['email', 'salary', 'notes'] as const) {
          expect(header).not.toContain(column)
        }
        for (const marker of HIDDEN_MARKERS) expect(csv).not.toContain(marker)
      })

      await test.step('APP-TABLES-VIEWER-READ-STRIP-006: realtime whitelist carries name only', async () => {
        const response = await request.get('/api/tables/contacts/subscribe/sse')
        expect(response.status()).toBe(200)
        const fields = response.headers()['x-subscription-fields'] ?? ''
        expect(fields).toContain('name')
        for (const column of ['email', 'salary', 'notes'] as const) {
          expect(fields).not.toContain(column)
        }
      })

      await test.step('role control: a member sees email and notes on the same record', async () => {
        await signOut()
        await createAuthenticatedMember({ email: 'member-regression@example.com' })
        const response = await request.get(`/api/tables/contacts/records/${createdId}`)
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.fields.email).toBe(EMAIL_MARKER)
        expect(body.fields.notes).toBe(NOTES_MARKER)
        expect(body.fields).not.toHaveProperty('salary')
      })

      // ── Story: APP-TABLES-VIEWER-READ-STRIP-REGRESSION-2 ──
      {
        await test.step('APP-TABLES-VIEWER-READ-STRIP-REGRESSION-2: a viewer assistant reads titles only over MCP — APP-TABLES-VIEWER-READ-STRIP-007: a viewer assistant lists titles only over MCP', async () => {
          await startServerWithSchema(mcpNotesApp, {
            freshDatabase: true,
            env: { MCP_ENABLED: 'true' },
          })
          await executeQuery(
            "INSERT INTO documents (title, body, owner_email) VALUES ('Rotate the database credentials', 'Issue the new credential first.', 'marco@teamkb.example')"
          )
          await createAuthenticatedViewer({ email: 'viewer-mcp-regression@example.com' })
          const key = await createApiKey({ name: 'mcp key' })
          await mcpClient.connect('http', asApiKey(key.key))
          const result = await mcpClient.callTool('team-kb_documents_list', { limit: 10 })
          const records = JSON.parse(result.content.map((c) => c.text ?? '').join('')) as {
            fields: Record<string, unknown>
          }[]
          expect(records[0]?.fields['title']).toBe('Rotate the database credentials')
          expect(records[0]?.fields).not.toHaveProperty('body')
        })
      }

      await test.step('APP-TABLES-VIEWER-READ-STRIP-008: on a table whose every field is hidden from a viewer, the CSV export carries the system columns and the JSON export names each record', async () => {
        await startServerWithSchema(siteVisitsApp, { freshDatabase: true })
        await executeQuery(seedSiteVisits)
        const stored = await executeQuery(`SELECT id FROM site_visits ORDER BY id`)
        const ids = stored.rows.map((row) => String(row.id))
        expect(ids).toHaveLength(2)
        await createAuthenticatedViewer({ email: 'viewer-visits-regression@example.com' })
        const csv = await (await request.get('/api/tables/site_visits/export')).text()
        const [header = '', ...lines] = csv.trimEnd().split('\n')
        expect(header).toBe('id,createdAt,updatedAt')
        expect(lines.map((line) => csvCells(line)[0] ?? '').toSorted()).toEqual(ids.toSorted())
        const json = await (await request.get('/api/tables/site_visits/export?format=json')).text()
        for (const hidden of [VISIT_ADDRESS, 'address', 'crew_size', 'visit_day']) {
          expect(csv).not.toContain(hidden)
          expect(json).not.toContain(hidden)
        }
        const rows = JSON.parse(json) as readonly Readonly<Record<string, unknown>>[]
        expect(rows.map((row) => String(row['id'])).toSorted()).toEqual(ids.toSorted())
      })

      // ── A link to many records shown to a viewer, narrowed (-009 … -013) ──
      // One boot of the purchasing desk serves -009 … -012: its orders open to
      // the MCP list tool, and a server-drawn page for one order.
      const narrowedDeskApp = {
        ...procurementApp,
        auth: { ...MCP_AUTH, defaultRole: 'viewer' },
        tables: procurementApp.tables,
        pages: [
          {
            name: 'order',
            path: '/orders/:id',
            meta: { lang: 'en-GB', title: 'Order', description: 'One purchase order' },
            dataSource: { table: 'orders', mode: 'single' as const, param: 'id' },
            components: [
              {
                type: 'description-list' as const,
                props: { 'aria-label': 'Order details' },
                items: [
                  { term: 'Order', field: 'title' },
                  { term: 'Suppliers', field: 'suppliers' },
                ],
              },
            ],
          },
        ],
      }
      await startServerWithSchema(narrowedDeskApp, {
        freshDatabase: true,
        env: { MCP_ENABLED: 'true' },
      })
      await createAuthenticatedAdmin({ email: 'camille.admin-regression@atelier-nord.example' })
      const desk = await seedProcurement(request)

      await test.step('APP-TABLES-VIEWER-READ-STRIP-009: with narrowToReadable, a viewer lists the opted-in link narrowed to the suppliers she may read, and the other link stays out', async () => {
        const asAdmin = await listedOrder(request)
        expect(linkedIds(asAdmin.fields, 'suppliers')).toEqual(
          [...desk.northern, desk.southern].toSorted()
        )
        await signOut()
        await createAuthenticatedMember({ email: 'hugo.member-regression@atelier-nord.example' })
        expect(linkedIds((await listedOrder(request)).fields, 'suppliers')).toEqual(desk.northern)
        await signOut()
        await createAuthenticatedViewer({ email: 'lucas.viewer-regression@atelier-nord.example' })
        const asViewer = await listedOrder(request)
        expect(asViewer.fields['title']).toBe('Spring restock')
        expect(linkedIds(asViewer.fields, 'suppliers')).toEqual(desk.northern)
        expect(JSON.stringify(asViewer)).not.toContain(`"${desk.southern}"`)
        expect(JSON.stringify(asViewer)).not.toContain(SOUTHERN_SUPPLIER)
        expect(Object.keys(asViewer.fields)).not.toContain('backup_suppliers')
      })

      await test.step('APP-TABLES-VIEWER-READ-STRIP-010: the viewer reads the same narrowed link by id and in both exports, and the link into the warehouses stays out', async () => {
        const one = await request.get(`/api/tables/orders/records/${desk.order}`)
        expect(one.status()).toBe(200)
        const record = (await one.json()) as OrderRead
        expect(linkedIds(record.fields, 'suppliers')).toEqual(desk.northern)
        expect(Object.keys(record.fields)).not.toContain('warehouses')
        expect(JSON.stringify(record)).not.toContain('Quai de Seine depot')
        const json = await request.get('/api/tables/orders/export?format=json')
        expect(json.status()).toBe(200)
        const [exported] = (await json.json()) as readonly Readonly<Record<string, unknown>>[]
        expect(linkedIds(exported ?? {}, 'suppliers')).toEqual(desk.northern)
        expect(Object.keys(exported ?? {})).not.toContain('warehouses')
        const csv = await (await request.get('/api/tables/orders/export')).text()
        const [header = '', line = ''] = csv.trimEnd().split('\n')
        const columns = csvCells(header)
        expect(columns).toContain('suppliers')
        expect(columns).not.toContain('warehouses')
        expect(columns).not.toContain('backup_suppliers')
        const cell = csvCells(line)[columns.indexOf('suppliers')] ?? ''
        expect(cell).not.toBe('')
        expect(cell.split(/[^0-9A-Za-z-]+/)).not.toContain(desk.southern)
        expect(csv).not.toContain(SOUTHERN_SUPPLIER)
      })

      await test.step('APP-TABLES-VIEWER-READ-STRIP-011: the viewer assistant lists the same narrowed link through the MCP tools', async () => {
        const key = await createApiKey({ name: 'purchasing assistant' })
        await mcpClient.connect('http', asApiKey(key.key))
        const result = await mcpClient.callTool('atelier-procurement_orders_list', { limit: 10 })
        const records = JSON.parse(result.content.map((c) => c.text ?? '').join('')) as {
          fields: Record<string, unknown>
        }[]
        expect(records).toHaveLength(1)
        const fields = records[0]?.fields ?? {}
        expect(linkedIds(fields, 'suppliers')).toEqual(desk.northern)
        expect(fields).not.toHaveProperty('backup_suppliers')
        expect(fields).not.toHaveProperty('warehouses')
        expect(JSON.stringify(fields)).not.toContain(SOUTHERN_SUPPLIER)
      })

      await test.step('APP-TABLES-VIEWER-READ-STRIP-012: the record page drawn on the server names, for the viewer, the northern suppliers and never the southern one', async () => {
        const page = await request.get(`/orders/${desk.order}`)
        expect(page.status()).toBe(200)
        const html = await page.text()
        expect(html).toContain('Spring restock')
        for (const name of NORTHERN_SUPPLIERS) expect(html).toContain(name)
        expect(html).not.toContain(SOUTHERN_SUPPLIER)
      })

      await test.step('APP-TABLES-VIEWER-READ-STRIP-013: narrowToReadable on a link to one record is refused, naming the table and the field', async () => {
        const toOne = {
          ...procurementApp,
          tables: procurementApp.tables.map((table) =>
            table.name === 'orders'
              ? {
                  ...table,
                  fields: [
                    { id: 1, name: 'title', type: 'single-line-text' as const },
                    {
                      id: 2,
                      name: 'main_supplier',
                      type: 'relationship' as const,
                      relatedTable: 'suppliers',
                      relationType: 'many-to-one',
                      narrowToReadable: true,
                    },
                  ],
                }
              : table
          ),
        }
        await expect(startServerWithSchema(toOne)).rejects.toThrow(/narrowToReadable/)
        await expect(startServerWithSchema(toOne)).rejects.toThrow(/orders\.main_supplier/)
      })
    }
  )

  test(
    'APP-TABLES-VIEWER-READ-STRIP-007: through the MCP list tool, a viewer receives only the title of each record when the table declares no field rules',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      createApiKey,
    }) => {
      // GIVEN: a knowledge base with no field rules, and one document
      await startServerWithSchema(mcpNotesApp, { env: { MCP_ENABLED: 'true' } })
      await executeQuery(
        "INSERT INTO documents (title, body, owner_email) VALUES ('Rotate the database credentials', 'Issue the new credential first.', 'marco@teamkb.example')"
      )

      /** The fields each listed record carries, for a key created by the signed-in user. */
      const listedFields = async (): Promise<Record<string, unknown>> => {
        const key = await createApiKey({ name: 'mcp key' })
        await mcpClient.connect('http', asApiKey(key.key))
        const result = await mcpClient.callTool('team-kb_documents_list', { limit: 10 })
        const text = result.content.map((c) => c.text ?? '').join('')
        const records = JSON.parse(text) as { fields: Record<string, unknown> }[]
        return records[0]?.fields ?? {}
      }

      // WHEN: a member's assistant lists the documents (positive control)
      await createAuthenticatedMember({ email: 'marco.bianchi@teamkb.example' })
      const asMember = await listedFields()

      // THEN: the member sees the body
      expect(asMember['body']).toBe('Issue the new credential first.')

      // WHEN: a viewer's assistant lists them
      await createAuthenticatedViewer({ email: 'elin.sundberg@teamkb.example' })
      const asViewer = await listedFields()

      // THEN: it sees the title, and neither the body nor the email
      expect(asViewer['title']).toBe('Rotate the database credentials')
      expect(asViewer).not.toHaveProperty('body')
      expect(asViewer).not.toHaveProperty('owner_email')
    }
  )
})

// ─── A link to many records, shown to a viewer narrowed (-009 … -013) ───────
//
// The built-in viewer default keeps every link field out of a viewer's record
// (-001 … -008 above). `narrowToReadable: true` on a link to many records lifts
// that one exclusion: the link is shown, listing only the linked records she
// may read in the related table, exactly as the records API narrows it for any
// reader shown it (API-TABLES-RECORDS-GET-039).

/** A purchasing desk: orders linked to the suppliers they buy from. */
const procurementApp = {
  name: 'atelier-procurement',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    defaultRole: 'viewer',
  },
  tables: [
    {
      id: 1,
      name: 'suppliers',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'region', type: 'single-line-text' as const },
      ],
      permissions: { read: ['viewer', 'member', 'admin'], create: ['admin'] },
      // Every reader below the admin reads the northern suppliers only.
      rowLevelPermissions: {
        read: { when: { field: 'region', operator: 'eq' as const, value: 'north' } },
      },
    },
    {
      id: 2,
      name: 'warehouses',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
      // A table a viewer may not read at all.
      permissions: { read: ['member', 'admin'], create: ['admin'] },
    },
    {
      id: 3,
      name: 'orders',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'suppliers',
          type: 'relationship' as const,
          relatedTable: 'suppliers',
          relationType: 'many-to-many',
          displayField: 'name',
          narrowToReadable: true,
        },
        {
          id: 3,
          name: 'backup_suppliers',
          type: 'relationship' as const,
          relatedTable: 'suppliers',
          relationType: 'many-to-many',
          displayField: 'name',
        },
        {
          id: 4,
          name: 'warehouses',
          type: 'relationship' as const,
          relatedTable: 'warehouses',
          relationType: 'many-to-many',
          narrowToReadable: true,
        },
      ],
      permissions: { read: ['viewer', 'member', 'admin'], create: ['admin'] },
    },
  ],
}

/** The northern suppliers a viewer may read, and the southern one she may not. */
const NORTHERN_SUPPLIERS = ['Acme Timber', 'Borealis Steel'] as const
const SOUTHERN_SUPPLIER = 'Cobalt Paints'

/** A record of `orders` as the records API answers it. */
type OrderRead = {
  readonly id: string | number
  readonly fields: Readonly<Record<string, unknown>>
  readonly _display?: unknown
}

/** The ids a link lists, as strings, sorted; `undefined` when the record does not carry it. */
const linkedIds = (fields: Readonly<Record<string, unknown>>, name: string) => {
  const value = fields[name]
  return Array.isArray(value) ? value.map(String).toSorted() : undefined
}

/**
 * As the admin: three suppliers (two northern, one southern), one warehouse,
 * and one order linking all three suppliers in both links and the warehouse.
 */
const seedProcurement = async (
  request: APIRequestContext
): Promise<{
  readonly northern: readonly string[]
  readonly southern: string
  readonly warehouse: string
  readonly order: string
}> => {
  const created = async (table: string, fields: Record<string, unknown>): Promise<string> => {
    const response = await request.post(`/api/tables/${table}/records`, { data: { fields } })
    expect(response.status(), await response.text()).toBe(201)
    return String(((await response.json()) as { readonly id: string | number }).id)
  }
  const northern = [
    await created('suppliers', { name: NORTHERN_SUPPLIERS[0], region: 'north' }),
    await created('suppliers', { name: NORTHERN_SUPPLIERS[1], region: 'north' }),
  ]
  const southern = await created('suppliers', { name: SOUTHERN_SUPPLIER, region: 'south' })
  const warehouse = await created('warehouses', { name: 'Quai de Seine depot' })
  const order = await created('orders', {
    title: 'Spring restock',
    suppliers: [...northern, southern],
    backup_suppliers: [...northern, southern],
    warehouses: [warehouse],
  })
  return { northern: northern.toSorted(), southern, warehouse, order }
}

/** The one order as the signed-in caller lists it. */
const listedOrder = async (request: APIRequestContext): Promise<OrderRead> => {
  const response = await request.get('/api/tables/orders/records')
  expect(response.status()).toBe(200)
  const { records } = (await response.json()) as { readonly records: readonly OrderRead[] }
  expect(records).toHaveLength(1)
  return records[0]!
}

test.describe('US-TABLES-PERMISSIONS-VIEWER-ROLE-READ-STRIP: a link to many records a viewer may be shown', () => {
  test(
    'APP-TABLES-VIEWER-READ-STRIP-009: with narrowToReadable, a viewer listing records sees each link to many records with only the linked records she may read, and a link without it stays out of her record',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signOut,
    }) => {
      // GIVEN: an order buying from two northern suppliers and a southern one,
      // linked twice: once through `suppliers` (opted in), once through
      // `backup_suppliers` (not opted in)
      await startServerWithSchema(procurementApp)
      await createAuthenticatedAdmin({ email: 'camille.admin@atelier-nord.example' })
      const { northern, southern } = await seedProcurement(request)

      // CONTROL: the admin, whom no row rule narrows, lists all three in both links
      const asAdmin = await listedOrder(request)
      expect(linkedIds(asAdmin.fields, 'suppliers')).toEqual([...northern, southern].toSorted())
      expect(linkedIds(asAdmin.fields, 'backup_suppliers')).toEqual(
        [...northern, southern].toSorted()
      )

      // CONTROL: a member, whom the defaults already show the links, lists the
      // northern suppliers only: the narrowing the records API applies to her
      await signOut()
      await createAuthenticatedMember({ email: 'hugo.member@atelier-nord.example' })
      const asMember = await listedOrder(request)
      expect(linkedIds(asMember.fields, 'suppliers')).toEqual(northern)

      // WHEN: a viewer lists the orders
      await signOut()
      await createAuthenticatedViewer({ email: 'lucas.viewer@atelier-nord.example' })
      const asViewer = await listedOrder(request)

      // THEN: she reads the order's title, and its opted-in link lists exactly
      // the suppliers the member's lists: the northern two
      expect(asViewer.fields['title']).toBe('Spring restock')
      expect(linkedIds(asViewer.fields, 'suppliers')).toEqual(northern)

      // AND: the southern supplier is named nowhere in her record, by id or by label
      const text = JSON.stringify(asViewer)
      expect(text).not.toContain(`"${southern}"`)
      expect(text).not.toContain(SOUTHERN_SUPPLIER)

      // AND: the link without the opt-in stays out of her record, as the
      // built-in viewer default keeps it
      expect(Object.keys(asViewer.fields)).not.toContain('backup_suppliers')
    }
  )

  test(
    'APP-TABLES-VIEWER-READ-STRIP-010: with narrowToReadable, a viewer reading the record by its id and exporting the table receives the same narrowed link, and a link into a table she may not read stays out',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      signOut,
    }) => {
      // GIVEN: the purchasing desk and its one order, the admin having checked
      // that the order links the warehouse
      await startServerWithSchema(procurementApp)
      await createAuthenticatedAdmin({ email: 'camille.admin@atelier-nord.example' })
      const { northern, southern, warehouse, order } = await seedProcurement(request)
      const asAdmin = await request.get(`/api/tables/orders/records/${order}`)
      expect(asAdmin.status()).toBe(200)
      expect(linkedIds(((await asAdmin.json()) as OrderRead).fields, 'warehouses')).toEqual([
        warehouse,
      ])

      // WHEN: a viewer reads the order by its id
      await signOut()
      await createAuthenticatedViewer({ email: 'lucas.viewer@atelier-nord.example' })
      const one = await request.get(`/api/tables/orders/records/${order}`)

      // THEN: the opted-in link lists the northern suppliers, as her list does
      expect(one.status()).toBe(200)
      const record = (await one.json()) as OrderRead
      expect(record.fields['title']).toBe('Spring restock')
      expect(linkedIds(record.fields, 'suppliers')).toEqual(northern)
      expect(JSON.stringify(record)).not.toContain(SOUTHERN_SUPPLIER)

      // AND: the link into the warehouses, a table she may not read, stays out
      // of her record although it is opted in, label included
      expect(Object.keys(record.fields)).not.toContain('warehouses')
      expect(JSON.stringify(record)).not.toContain('Quai de Seine depot')

      // WHEN: she exports the orders, as CSV and as JSON
      const csvResponse = await request.get('/api/tables/orders/export')
      const jsonResponse = await request.get('/api/tables/orders/export?format=json')

      // THEN: the JSON export carries the same narrowed link and no warehouse
      expect(jsonResponse.status()).toBe(200)
      const [exported] = (await jsonResponse.json()) as readonly Readonly<Record<string, unknown>>[]
      expect(exported?.['title']).toBe('Spring restock')
      expect(linkedIds(exported ?? {}, 'suppliers')).toEqual(northern)
      expect(Object.keys(exported ?? {})).not.toContain('warehouses')

      // AND: the CSV export has a suppliers column whose cell holds the two
      // northern suppliers and never the southern one, and no warehouses column
      expect(csvResponse.status()).toBe(200)
      const csv = await csvResponse.text()
      const [header = '', line = ''] = csv.trimEnd().split('\n')
      const columns = csvCells(header)
      expect(columns).toContain('suppliers')
      expect(columns).not.toContain('warehouses')
      expect(columns).not.toContain('backup_suppliers')
      const cell = csvCells(line)[columns.indexOf('suppliers')] ?? ''
      expect(cell).not.toBe('')
      expect(cell.split(/[^0-9A-Za-z-]+/)).not.toContain(southern)
      expect(csv).not.toContain(SOUTHERN_SUPPLIER)
    }
  )

  test(
    'APP-TABLES-VIEWER-READ-STRIP-011: with narrowToReadable, a viewer assistant listing records through the MCP tools receives the same narrowed link',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      mcpClient,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      createApiKey,
      signOut,
    }) => {
      // GIVEN: the purchasing desk with API keys and MCP on
      await startServerWithSchema(
        {
          ...procurementApp,
          auth: { ...MCP_AUTH, defaultRole: 'viewer' },
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin({ email: 'camille.admin@atelier-nord.example' })
      const { northern, southern } = await seedProcurement(request)

      /** The order as an assistant holding a key of the signed-in caller lists it. */
      const listedByAssistant = async (): Promise<Record<string, unknown>> => {
        const key = await createApiKey({ name: 'purchasing assistant' })
        await mcpClient.connect('http', asApiKey(key.key))
        const result = await mcpClient.callTool('atelier-procurement_orders_list', { limit: 10 })
        const text = result.content.map((c) => c.text ?? '').join('')
        const records = JSON.parse(text) as { fields: Record<string, unknown> }[]
        expect(records).toHaveLength(1)
        return records[0]?.fields ?? {}
      }

      // CONTROL: the admin's assistant lists all three suppliers
      expect(linkedIds(await listedByAssistant(), 'suppliers')).toEqual(
        [...northern, southern].toSorted()
      )

      // WHEN: a viewer's assistant lists the orders
      await signOut()
      await createAuthenticatedViewer({ email: 'lucas.viewer@atelier-nord.example' })
      const asViewer = await listedByAssistant()

      // THEN: it reads the title and the northern suppliers, as the records API
      // lists them to her, and neither the other link nor the warehouses
      expect(asViewer['title']).toBe('Spring restock')
      expect(linkedIds(asViewer, 'suppliers')).toEqual(northern)
      expect(asViewer).not.toHaveProperty('backup_suppliers')
      expect(asViewer).not.toHaveProperty('warehouses')
      expect(JSON.stringify(asViewer)).not.toContain(SOUTHERN_SUPPLIER)
    }
  )

  test(
    'APP-TABLES-VIEWER-READ-STRIP-012: with narrowToReadable, a record page drawn on the server names, for a viewer, the linked records the records API lists her and no other',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      signOut,
    }) => {
      // GIVEN: the purchasing desk with a page for one order, listing the
      // suppliers it buys from
      await startServerWithSchema({
        ...procurementApp,
        pages: [
          {
            name: 'order',
            path: '/orders/:id',
            meta: { lang: 'en-GB', title: 'Order', description: 'One purchase order' },
            dataSource: { table: 'orders', mode: 'single' as const, param: 'id' },
            components: [
              {
                type: 'description-list' as const,
                props: { 'aria-label': 'Order details' },
                items: [
                  { term: 'Order', field: 'title' },
                  { term: 'Suppliers', field: 'suppliers' },
                ],
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin({ email: 'camille.admin@atelier-nord.example' })
      const { order } = await seedProcurement(request)

      // CONTROL: the admin's page names all three suppliers
      const asAdmin = await request.get(`/orders/${order}`)
      expect(asAdmin.status()).toBe(200)
      const adminHtml = await asAdmin.text()
      for (const name of [...NORTHERN_SUPPLIERS, SOUTHERN_SUPPLIER])
        expect(adminHtml).toContain(name)

      // WHEN: a viewer opens the order's page
      await signOut()
      await createAuthenticatedViewer({ email: 'lucas.viewer@atelier-nord.example' })
      const asViewer = await request.get(`/orders/${order}`)

      // THEN: it draws the order with the two northern suppliers, and never
      // names the southern one, as the records API lists them to her
      expect(asViewer.status()).toBe(200)
      const html = await asViewer.text()
      expect(html).toContain('Spring restock')
      for (const name of NORTHERN_SUPPLIERS) expect(html).toContain(name)
      expect(html).not.toContain(SOUTHERN_SUPPLIER)
    }
  )

  test(
    'APP-TABLES-VIEWER-READ-STRIP-013: sovrium refuses narrowToReadable on a link to one record, naming the table and the field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: an order whose supplier is a link to one record, opted in
      const toOne = {
        ...procurementApp,
        tables: procurementApp.tables.map((table) =>
          table.name === 'orders'
            ? {
                ...table,
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' as const },
                  {
                    id: 2,
                    name: 'main_supplier',
                    type: 'relationship' as const,
                    relatedTable: 'suppliers',
                    relationType: 'many-to-one',
                    narrowToReadable: true,
                  },
                ],
              }
            : table
        ),
      }

      // WHEN: the app boots
      // THEN: it is refused, the message naming the option, the table and the field
      await expect(startServerWithSchema(toOne)).rejects.toThrow(/narrowToReadable/)
      await expect(startServerWithSchema(toOne)).rejects.toThrow(/orders\.main_supplier/)

      // AND (control): the same field as a link to many records boots
      await startServerWithSchema({
        ...toOne,
        tables: toOne.tables.map((table) =>
          table.name === 'orders'
            ? {
                ...table,
                fields: table.fields.map((field) =>
                  field.name === 'main_supplier'
                    ? { ...field, relationType: 'many-to-many' }
                    : field
                ),
              }
            : table
        ),
      })
    }
  )
})
