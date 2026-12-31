/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the operator console's **Audit log** page — who read or
 * changed what on this instance, when, and through which door.
 *
 * Source story: docs/user-stories/as-business-admin/admin/console/dashboard/audit-log.md
 * Source: src/admin/config/pages/dashboard-audit-log.page.json
 * Endpoint (specified elsewhere): `GET /api/admin/audit-log`, owned by
 *   `specs/admin/audit-log/filters.spec.ts` + US-ADMIN-AUDIT-LOG-FILTERS.
 *
 * ## SCOPE — the page, never the endpoint
 *
 * That the read narrows by `transport` and `resourceType`, rejects nothing and
 * 404s an anonymous caller is the endpoint's subject and is asserted next door.
 * This file asserts what the console's CONFIG decides: that the page is one
 * click from the sidebar, which columns it draws and how it labels the raw
 * values, that its two filters are sent to the SERVER as those parameters
 * (rather than narrowing the rows already on screen), and which sentence it
 * says when nothing matches.
 *
 * ## THE SEED
 *
 * Every console read writes an audit entry of its own, so the grid is never
 * empty and never fixed. The entries asserted on are therefore SEEDED rows,
 * written straight into `system.audit_log` with their own actors, an hour apart, on
 * a day long past — told apart from the console's own reads by their actor,
 * and ordered against each other only.
 */

import { readFile } from 'node:fs/promises'
import auditLogPage from '@/admin/config/pages/dashboard-audit-log.page.json'
import { ACTION_CATALOG } from '@/domain/models/api/admin/audit-log/action-catalog'
import { revealSidebarRow } from '@/specs/admin/console/_helpers'
import { test, expect } from '@/specs/fixtures'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Locator, Page, Request } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Audit Admin' }

/** An instance whose console has something to audit. */
const auditApp = {
  name: 'admin-dashboard-audit-log-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [{ name: 'invoices', fields: [{ name: 'reference', type: 'single-line-text' }] }],
} as const

/** Three past entries, one per door and kind, an hour apart — oldest first. */
const SEEDED = [
  {
    id: 'audit-seed-1',
    at: '2026-09-01T09:00:00.000Z',
    action: 'config.version.queried',
    actor: 'camille.roux@atelier-nord.example',
    role: 'operator',
    resource: 'config',
    result: 'success',
    transport: 'api',
  },
  {
    id: 'audit-seed-2',
    at: '2026-09-01T10:00:00.000Z',
    action: 'table.record.button.invoked',
    actor: 'yanis.benali@atelier-nord.example',
    role: 'admin',
    resource: 'table.record',
    result: 'failure',
    transport: 'mcp',
  },
  {
    id: 'audit-seed-3',
    at: '2026-09-01T11:00:00.000Z',
    action: 'table.list.queried',
    actor: 'lea.fontaine@atelier-nord.example',
    role: 'admin',
    resource: 'table',
    result: 'success',
    transport: 'mcp',
  },
] as const

async function seedAuditEntries(executeQuery: ExecuteQueryFn): Promise<void> {
  for (const entry of SEEDED) {
    await executeQuery(
      `INSERT INTO system.audit_log (id, created_at, action, actor_type, actor_role, actor_email, resource_type, resource_id, severity, result, transport)
       VALUES ('${entry.id}', '${entry.at}', '${entry.action}', 'user', '${entry.role}', '${entry.actor}', '${entry.resource}', 'invoices', 'info', '${entry.result}', '${entry.transport}')`
    )
  }
}

/** A resource id long enough for the grid to shorten it. */
const LONG_RESOURCE_ID = 'a3f9c21e7b4d4f61a3f9c21e7b4d4f61'

/** The `valueLabels` of the column bound to `action`, wherever the page config holds it. */
const actionColumnLabels = (node: unknown): Readonly<Record<string, string>> => {
  if (typeof node !== 'object' || node === null) return {}
  const record = node as Readonly<Record<string, unknown>>
  if (record['field'] === 'action' && typeof record['valueLabels'] === 'object') {
    return record['valueLabels'] as Readonly<Record<string, string>>
  }
  return Object.values(record).reduce<Readonly<Record<string, string>>>(
    (found, child) => (Object.keys(found).length > 0 ? found : actionColumnLabels(child)),
    {}
  )
}

const auditGrid = (page: Page) => page.getByRole('table', { name: 'Audit log' })

/** The grid row of one seeded entry, found by its actor. */
const seededRow = (page: Page, actor: string) =>
  auditGrid(page).getByRole('row').filter({ hasText: actor })

/** The same row on the French console, whose grid is named in French. */
const frenchSeededRow = (page: Page, actor: string) =>
  page.getByRole('table', { name: 'Journal d’audit' }).getByRole('row').filter({ hasText: actor })

/**
 * Turn on Show reads. The log opens without reads (`-013`), and two of the
 * three seeded entries — and the whole long trail — are reads, so a criterion
 * about the whole trail asks for them first, as an operator would.
 */
async function showReads(page: Page): Promise<void> {
  const withReads = auditReadWith(page, 'reads', 'true')
  await page.getByRole('switch', { name: 'Show reads' }).click()
  await withReads
}

/** The seeded actors, in the order the grid draws them. */
const seededActorOrder = async (page: Page): Promise<readonly string[]> => {
  const actors = new Set<string>(SEEDED.map((entry) => entry.actor))
  const texts = await auditGrid(page).locator('tbody tr').allInnerTexts()
  return texts.flatMap((text) => [...actors].filter((actor) => text.includes(actor)))
}

/** The next read of the audit log carrying `param=value`. */
const auditReadWith = (page: Page, param: string, value: string): Promise<Request> =>
  page.waitForRequest((request) => {
    const url = new URL(request.url())
    return url.pathname === '/api/admin/audit-log' && url.searchParams.get(param) === value
  })

/** The failed record change's emitter metadata, the drawer's Details (`-006`). */
async function attachRefusalDetails(executeQuery: ExecuteQueryFn): Promise<void> {
  await executeQuery(
    `UPDATE system.audit_log SET metadata = '{"field":"amount_due","reason":"locked by an approved invoice"}' WHERE id = '${SEEDED[1].id}'`
  )
}

/** The next answer of the one-entry read for `id`. */
const entryReadOf = (page: Page, id: string) =>
  page.waitForResponse(
    (response) => new URL(response.url()).pathname === `/api/admin/audit-log/${id}`
  )

/** The drawer one entry opens in. */
const auditEventSheet = (page: Page) => page.getByRole('dialog', { name: 'Audit event' })

/** The value a drawer prints under `term`, one of its own top-level terms. */
const sheetFact = (sheet: Locator, term: string): Locator =>
  sheet
    .getByRole('term')
    .filter({ hasText: new RegExp(`^${term}$`) })
    .locator('xpath=following-sibling::*[1]')

/**
 * `-006`: the drawer holds the failed record change whole — its action, when,
 * how it ended, through which door, who did it, on what, and the emitter's
 * details — and says where it stands in the list.
 */
async function expectAuditEventSheet(page: Page): Promise<void> {
  const sheet = auditEventSheet(page)
  await expect(sheet).toBeVisible()
  await expect(sheet.getByRole('heading', { name: 'Audit event' })).toBeVisible()
  await expect(sheet.getByText(/^\d+ of \d+$/)).toBeVisible()
  await expect(sheetFact(sheet, 'Action')).toHaveText(SEEDED[1].action)
  await expect(sheetFact(sheet, 'Time')).toContainText('Sep 1, 2026')
  await expect(sheetFact(sheet, 'Result')).toHaveText(/^(failure|Failed)$/)
  await expect(sheetFact(sheet, 'Transport')).toHaveText(/^(mcp|MCP)$/)
  await expect(sheetFact(sheet, 'Actor')).toContainText(SEEDED[1].actor)
  await expect(sheetFact(sheet, 'Actor')).toContainText(SEEDED[1].role)
  await expect(sheetFact(sheet, 'Resource')).toContainText(SEEDED[1].resource)
  await expect(sheetFact(sheet, 'Resource')).toContainText('invoices')
  const details = sheetFact(sheet, 'Details')
  await expect(details).toContainText('amount_due')
  await expect(details).toContainText('locked by an approved invoice')
  const navigation = sheet.getByRole('navigation', { name: 'Record navigation' })
  await expect(navigation.getByRole('button', { name: 'Previous', exact: true })).toBeEnabled()
  await expect(navigation.getByRole('button', { name: 'Next', exact: true })).toBeEnabled()
}

/** The reader of the `n`th entry of the long trail, 1 the oldest. */
const longTrailActor = (n: number): string =>
  `reader-${String(n).padStart(3, '0')}@atelier-nord.example`

/** 250 past table reads, a minute apart from 1 August 2026 00:01 UTC, each by its own reader. */
async function seedLongTrail(executeQuery: ExecuteQueryFn): Promise<void> {
  await executeQuery(
    `INSERT INTO system.audit_log (id, created_at, action, actor_type, actor_role, actor_email, resource_type, resource_id, severity, result, transport)
     SELECT 'audit-trail-' || lpad(g::text, 3, '0'),
            timestamptz '2026-08-01T00:00:00Z' + g * interval '1 minute',
            'table.list.queried', 'user', 'admin',
            'reader-' || lpad(g::text, 3, '0') || '@atelier-nord.example',
            'table', 'invoices', 'info', 'success', 'api'
     FROM generate_series(1, 250) AS g`
  )
}

/**
 * `-008` / `-009`: two people's past entries on 1–3 September, by their real
 * account ids, so the Actor filter can offer them. Camille changed three
 * invoices and read the config once; Yanis changed one invoice in the middle
 * of her day.
 */
const CAMILLE = {
  email: 'camille.roux@atelier-nord.example',
  password: 'CamillePass123!',
  name: 'Camille Roux',
}
const YANIS = {
  email: 'yanis.benali@atelier-nord.example',
  password: 'YanisPass123!',
  name: 'Yanis Benali',
}

const PAST = [
  {
    id: 'past-1',
    at: '2026-09-01T09:00:00.000Z',
    who: 'camille',
    action: 'table.record.button.invoked',
    resource: 'invoices-17',
  },
  {
    id: 'past-2',
    at: '2026-09-02T10:00:00.000Z',
    who: 'camille',
    action: 'table.record.button.invoked',
    resource: 'invoices-18',
  },
  {
    id: 'past-3',
    at: '2026-09-02T11:00:00.000Z',
    who: 'camille',
    action: 'config.version.queried',
    resource: 'config',
  },
  {
    id: 'past-4',
    at: '2026-09-02T12:00:00.000Z',
    who: 'yanis',
    action: 'table.record.button.invoked',
    resource: 'invoices-19',
  },
  {
    id: 'past-5',
    at: '2026-09-03T09:00:00.000Z',
    who: 'camille',
    action: 'table.record.button.invoked',
    resource: 'invoices-20',
  },
] as const

/** Signs the two people up, seeds their past entries, and signs the admin back in. */
async function bootWithPeople(fixtures: {
  readonly startServerWithSchema: (app: typeof auditApp, options: object) => Promise<unknown>
  readonly signIn: (input: { email: string; password: string }) => Promise<unknown>
  readonly signUp: (input: {
    email: string
    password: string
    name: string
  }) => Promise<{ readonly user: { readonly id: string } }>
  readonly executeQuery: ExecuteQueryFn
}): Promise<{ readonly camille: string; readonly yanis: string }> {
  await fixtures.startServerWithSchema(auditApp, { adminBootstrap: ADMIN })
  const ids = {
    camille: (await fixtures.signUp(CAMILLE)).user.id,
    yanis: (await fixtures.signUp(YANIS)).user.id,
  }
  for (const entry of PAST) {
    const person = entry.who === 'camille' ? CAMILLE : YANIS
    await fixtures.executeQuery(
      `INSERT INTO system.audit_log (id, created_at, action, actor_id, actor_type, actor_role, actor_email, resource_type, resource_id, severity, result, transport)
       VALUES ($1, $2, $3, $4, 'user', 'admin', $5, $6, $7, 'info', 'success', 'api')`,
      [
        entry.id,
        entry.at,
        entry.action,
        ids[entry.who],
        person.email,
        entry.action.startsWith('config') ? 'config' : 'table.record',
        entry.resource,
      ]
    )
  }
  await fixtures.signIn({ email: ADMIN.email, password: ADMIN.password })
  return ids
}

/** The grid row of one past entry, by its id. */
const pastRow = (page: Page, id: string) => auditGrid(page).locator(`tbody tr[data-row-id="${id}"]`)

/** The past entries the grid draws, in its order. */
const pastRowsDrawn = async (page: Page): Promise<string[]> =>
  (
    await auditGrid(page)
      .locator('tbody tr[data-row-id]')
      .evaluateAll((trs) => trs.map((tr) => tr.getAttribute('data-row-id') ?? ''))
  ).filter((id) => id.startsWith('past-'))

/** The audit-log reads the page sent, recorded from now on. */
function recordAuditReads(page: Page): URL[] {
  const reads: URL[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (url.pathname === '/api/admin/audit-log') reads.push(url)
  })
  return reads
}

/**
 * `-008`: the operator narrows to Camille's record changes of 2 September
 * with the Actor, Action and Period controls, and finds one by its resource
 * with the search box. The page's clock is pinned on 3 September, so the
 * Yesterday preset is the 2nd.
 */
async function expectNarrowedToOneDay(
  page: Page,
  ids: { readonly camille: string }
): Promise<void> {
  await page.goto('/_admin/audit-log')
  await expect(pastRow(page, 'past-1')).toBeVisible()
  const reads = recordAuditReads(page)
  await page
    .getByRole('combobox', { name: 'Actor', exact: true })
    .selectOption({ label: CAMILLE.email })
  await page
    .getByRole('combobox', { name: 'Action', exact: true })
    .selectOption({ label: 'Pressed a record button' })
  await page.locator('#audit-log-period-filter [data-date-range-trigger]').click()
  await page.locator('[data-date-range-preset="yesterday"]').click()
  await expect
    .poll(() =>
      reads.some(
        (url) =>
          url.searchParams.get('actorId') === ids.camille &&
          url.searchParams.get('action') === 'table.record.button.invoked' &&
          url.searchParams.get('from') === '2026-09-02' &&
          url.searchParams.get('to') === '2026-09-02'
      )
    )
    .toBe(true)
  await expect.poll(() => pastRowsDrawn(page)).toEqual(['past-2'])
}

async function bootWithEntries(fixtures: {
  readonly startServerWithSchema: (app: typeof auditApp, options: object) => Promise<unknown>
  readonly signIn: (input: { email: string; password: string }) => Promise<unknown>
  readonly executeQuery: ExecuteQueryFn
}): Promise<void> {
  await fixtures.startServerWithSchema(auditApp, { adminBootstrap: ADMIN })
  await fixtures.signIn({ email: ADMIN.email, password: ADMIN.password })
  await seedAuditEntries(fixtures.executeQuery)
}

test.describe('US-ADMIN-CONSOLE-DASHBOARD-AUDIT-LOG: read who did what on this instance', () => {
  test(
    'ADMIN-DASHBOARD-AUDIT-LOG-001: the Audit log row of the Instance group opens a read-only list of every entry, newest first, its raw values read as words',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: an instance holding three past entries — a config read over the
      // API, a failed record change and a table read over MCP
      await bootWithEntries({ startServerWithSchema, signIn, executeQuery })

      // WHEN: the operator follows the Audit log row from the console's home,
      // opening the Instance group first: on the home page it is shut
      await page.goto('/_admin')
      await revealSidebarRow(page, 'data-nav-audit-log')
      const row = page.getByTestId('data-nav-audit-log')
      await expect(row).toHaveText('Audit log')
      await row.click()

      // THEN: the page is the audit log, named once, its row current
      await expect(page).toHaveURL('/_admin/audit-log')
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Audit log')
      await expect(row).toHaveAttribute('aria-current', 'page')

      // AND: six columns say when, who, what, on which kind of thing, how it
      // ended and through which door
      const grid = auditGrid(page)
      for (const column of ['Time', 'Actor', 'Action', 'Resource', 'Result', 'Transport']) {
        await expect(grid.getByRole('columnheader', { name: column, exact: true })).toHaveCount(1)
      }

      // AND: with reads shown, the entries read newest first
      await expect(seededRow(page, SEEDED[1].actor)).toBeVisible()
      await showReads(page)
      await expect(seededRow(page, SEEDED[0].actor)).toBeVisible()
      expect(await seededActorOrder(page)).toEqual([
        SEEDED[2].actor,
        SEEDED[1].actor,
        SEEDED[0].actor,
      ])

      // AND: each raw value reads as the word an operator uses — the actor by
      // their email, the resource kind, the result and the door by their labels
      const failed = seededRow(page, SEEDED[1].actor)
      await expect(failed.getByRole('cell', { name: 'table.record.button.invoked' })).toHaveCount(1)
      await expect(failed.getByRole('cell', { name: 'Record', exact: true })).toHaveCount(1)
      await expect(failed.getByRole('cell', { name: 'Failed', exact: true })).toHaveCount(1)
      await expect(failed.getByRole('cell', { name: 'MCP', exact: true })).toHaveCount(1)
      const read = seededRow(page, SEEDED[0].actor)
      await expect(read.getByRole('cell', { name: 'Config', exact: true })).toHaveCount(1)
      await expect(read.getByRole('cell', { name: 'Success', exact: true })).toHaveCount(1)
      await expect(read.getByRole('cell', { name: 'API', exact: true })).toHaveCount(1)

      // AND: nothing on the page writes — there is no control to add, change
      // or delete an entry
      for (const name of [/new/i, /delete/i, /edit/i]) {
        await expect(page.getByRole('main').getByRole('button', { name })).toHaveCount(0)
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-AUDIT-LOG-002: choosing a transport asks the SERVER for that door alone, so the list holds only its entries',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: the three past entries — two through MCP, one through the API —
      // beside the console's own reads, all through the API
      await bootWithEntries({ startServerWithSchema, signIn, executeQuery })
      await page.goto('/_admin/audit-log')
      await showReads(page)
      await expect(seededRow(page, SEEDED[0].actor)).toBeVisible()

      // WHEN: the operator chooses MCP
      const read = auditReadWith(page, 'transport', 'mcp')
      await page.getByRole('combobox', { name: 'Transport' }).selectOption({ label: 'MCP' })

      // THEN: the read sent to the server names the door …
      await read

      // … and the list holds the two MCP entries and nothing through the API
      await expect(seededRow(page, SEEDED[0].actor)).toHaveCount(0)
      await expect(seededRow(page, SEEDED[1].actor)).toBeVisible()
      await expect(seededRow(page, SEEDED[2].actor)).toBeVisible()
      await expect(auditGrid(page).getByRole('cell', { name: 'API', exact: true })).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-AUDIT-LOG-003: choosing a resource asks the server for that kind alone, and with a transport chosen too the list holds what both allow',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: the three past entries — a config read, a record change and a
      // table read
      await bootWithEntries({ startServerWithSchema, signIn, executeQuery })
      await page.goto('/_admin/audit-log')
      await showReads(page)
      await expect(seededRow(page, SEEDED[0].actor)).toBeVisible()

      // WHEN: the operator chooses Table
      const tableRead = auditReadWith(page, 'resourceType', 'table')
      await page.getByRole('combobox', { name: 'Resource' }).selectOption({ label: 'Table' })
      await tableRead

      // THEN: only the table read is listed — not the record change, whose kind
      // shares the word, and not the config read
      await expect(seededRow(page, SEEDED[2].actor)).toBeVisible()
      await expect(seededRow(page, SEEDED[1].actor)).toHaveCount(0)
      await expect(seededRow(page, SEEDED[0].actor)).toHaveCount(0)

      // WHEN: the operator also chooses the API door
      const both = page.waitForRequest((request) => {
        const url = new URL(request.url())
        return (
          url.pathname === '/api/admin/audit-log' &&
          url.searchParams.get('resourceType') === 'table' &&
          url.searchParams.get('transport') === 'api'
        )
      })
      await page.getByRole('combobox', { name: 'Transport' }).selectOption({ label: 'API' })

      // THEN: both filters travel in one read, and the MCP table read is gone
      await both
      await expect(seededRow(page, SEEDED[2].actor)).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-AUDIT-LOG-004: when the filters match nothing, the list says so and how to see more',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: no entry was ever written by a version restore
      await bootWithEntries({ startServerWithSchema, signIn, executeQuery })
      await page.goto('/_admin/audit-log')
      await showReads(page)
      await expect(seededRow(page, SEEDED[0].actor)).toBeVisible()

      // WHEN: the operator chooses the Restore door
      await page.getByRole('combobox', { name: 'Transport' }).selectOption({ label: 'Restore' })

      // THEN: the list says nothing matches, and that clearing a filter helps
      await expect(
        page.getByText('No audit events match these filters. Clear a filter to see more.')
      ).toBeVisible()
      await expect(auditGrid(page).locator('tbody tr[data-row-id]')).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-AUDIT-LOG-005: an audit log holding no entry says that every read and change will land there',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an instance whose audit read answers an empty trail — the
      // console's own reads write entries, so a live instance is never empty;
      // the read is answered empty to reach the state
      await startServerWithSchema(auditApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.route('**/api/admin/audit-log**', (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ items: [], nextCursor: null }),
        })
      )

      // WHEN: the operator opens the audit log
      await page.goto('/_admin/audit-log')

      // THEN: the page says the trail is empty and what will fill it
      await expect(
        page.getByText('No audit events yet. Every admin read and change lands here as it happens.')
      ).toBeVisible()
    }
  )

  /**
   * The drawer reads `GET /api/admin/audit-log/:id`, not the grid row, so the
   * Details — the emitter's `metadata`, which the grid never draws — arrive
   * with it. Result and Transport are matched as either the raw value or the
   * grid's label.
   */
  test(
    'ADMIN-DASHBOARD-AUDIT-LOG-006: clicking an entry opens it whole in an Audit event drawer, read from the entry read, with Previous and Next through the list',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: the three past entries, the failed record change carrying the
      // field it touched and why it was refused
      await bootWithEntries({ startServerWithSchema, signIn, executeQuery })
      await attachRefusalDetails(executeQuery)
      await page.goto('/_admin/audit-log')
      await showReads(page)
      // The failed record change is a write, on screen before and after Show
      // reads; the config read only once the reads answer has redrawn the grid.
      // The drawer counts the list it was opened from, so the click waits for
      // the full list rather than landing on the writes-only one.
      await expect(seededRow(page, SEEDED[0].actor)).toBeVisible()

      // WHEN: the operator clicks the failed record change
      const entryRead = entryReadOf(page, SEEDED[1].id)
      await seededRow(page, SEEDED[1].actor).getByRole('cell', { name: SEEDED[1].action }).click()

      // THEN: the entry is read on its own …
      expect((await entryRead).status()).toBe(200)

      // … and the drawer, titled Audit event, holds it whole
      await expectAuditEventSheet(page)

      // WHEN: the operator steps to the next entry down the list
      const sheet = auditEventSheet(page)
      const olderRead = entryReadOf(page, SEEDED[0].id)
      await sheet.getByRole('button', { name: 'Next', exact: true }).click()

      // THEN: the drawer holds the older config read, by its own read
      expect((await olderRead).status()).toBe(200)
      await expect(sheetFact(sheet, 'Action')).toHaveText(SEEDED[0].action)
      await expect(sheetFact(sheet, 'Actor')).toContainText(SEEDED[0].actor)

      // WHEN: the operator steps back twice
      await sheet.getByRole('button', { name: 'Previous', exact: true }).click()
      await expect(sheetFact(sheet, 'Actor')).toContainText(SEEDED[1].actor)
      await sheet.getByRole('button', { name: 'Previous', exact: true }).click()

      // THEN: the drawer holds the newer table read, above the record change
      await expect(sheetFact(sheet, 'Action')).toHaveText(SEEDED[2].action)
      await expect(sheetFact(sheet, 'Actor')).toContainText(SEEDED[2].actor)

      // AND: nothing in the drawer writes — no Save, Edit or Delete
      for (const name of [/save/i, /edit/i, /delete/i]) {
        await expect(sheet.getByRole('button', { name })).toHaveCount(0)
      }
    }
  )

  /**
   * The grid reads 200 entries a request (`limit: 200`), and the audit read
   * is cursor-paged: an older entry sits behind `nextCursor`. 250 past
   * entries, one actor each, put fifty of them — and the console's own reads,
   * which are newer still and land on the first page — beyond the first read.
   */
  test(
    'ADMIN-DASHBOARD-AUDIT-LOG-007: a trail longer than one read ends its first page with Load more, which appends the next page under the rows already read, and leaves once the trail has no further page',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: an instance holding 250 past entries, a minute apart on the
      // first of August, each by its own reader — more than one read of 200
      await startServerWithSchema(auditApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedLongTrail(executeQuery)
      const reads: URL[] = []
      page.on('request', (request) => {
        const url = new URL(request.url())
        if (url.pathname === '/api/admin/audit-log') reads.push(url)
      })

      // WHEN: the operator opens the audit log, reads shown
      await page.goto('/_admin/audit-log')
      await showReads(page)

      // THEN: the grid draws one page of 200 entries, the newest first, and
      // the oldest seeded entry is not among them
      const rows = auditGrid(page).locator('tbody tr[data-row-id]')
      await expect(rows).toHaveCount(200)
      await expect(seededRow(page, longTrailActor(250))).toHaveCount(1)
      await expect(seededRow(page, longTrailActor(1))).toHaveCount(0)

      // AND: the page ends with Load more
      const loadMore = page.getByRole('button', { name: 'Load more', exact: true })
      await expect(loadMore).toBeVisible()
      const firstPage = await rows.evaluateAll((trs) =>
        trs.map((tr) => tr.getAttribute('data-row-id'))
      )

      // WHEN: the operator presses it
      await loadMore.click()

      // THEN: the next read resumes from the cursor the first one handed back
      await expect
        .poll(() => reads.some((url) => url.searchParams.get('cursor') !== null))
        .toBe(true)

      // AND: the older entries join the list under the ones already read,
      // which stay where they were, in their order
      await expect(seededRow(page, longTrailActor(1))).toHaveCount(1)
      const both = await rows.evaluateAll((trs) => trs.map((tr) => tr.getAttribute('data-row-id')))
      expect(both.length).toBeGreaterThan(200)
      expect(both.slice(0, 200)).toEqual(firstPage)

      // AND: every one of the 250 seeded entries is now drawn, once
      for (const n of [1, 2, 50, 51, 125, 249, 250]) {
        await expect(seededRow(page, longTrailActor(n))).toHaveCount(1)
      }

      // AND: the trail has no further page, so Load more is gone
      await expect(loadMore).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-AUDIT-LOG-008: choosing an actor, an action and a period asks the server for exactly those, so the list holds what that person did that day, and the search box finds an entry by its resource',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: Camille's and Yanis's past entries over 1–3 September, and a
      // console whose day is 3 September
      const ids = await bootWithPeople({ startServerWithSchema, signIn, signUp, executeQuery })
      await page.clock.setFixedTime(new Date('2026-09-03T15:00:00.000Z'))

      // WHEN: the operator chooses Camille, the record change and Yesterday
      // THEN: the read sent to the server carries all three, and the list holds
      // her one record change of 2 September — not her config read that day,
      // not Yanis's change that day, not hers the day before or after
      await expectNarrowedToOneDay(page, ids)

      // WHEN: the operator searches for an invoice instead
      await page.goto('/_admin/audit-log')
      const reads = recordAuditReads(page)
      await page.getByRole('searchbox', { name: 'Search the audit log' }).fill('invoices-19')

      // THEN: the term travels to the server, and only Yanis's change of that
      // invoice remains
      await expect
        .poll(() => reads.some((url) => url.searchParams.get('q') === 'invoices-19'))
        .toBe(true)
      await expect.poll(() => pastRowsDrawn(page)).toEqual(['past-4'])
    }
  )

  test(
    'ADMIN-DASHBOARD-AUDIT-LOG-009: with the list narrowed to one actor, selecting every row and exporting downloads a CSV holding exactly the entries on screen',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: Camille's and Yanis's past entries
      await bootWithPeople({ startServerWithSchema, signIn, signUp, executeQuery })
      await page.goto('/_admin/audit-log')
      await expect(pastRow(page, 'past-4')).toBeVisible()

      // WHEN: the operator narrows the list to Camille
      await page
        .getByRole('combobox', { name: 'Actor', exact: true })
        .selectOption({ label: CAMILLE.email })
      await expect(pastRow(page, 'past-4')).toHaveCount(0)
      const drawn = auditGrid(page).locator('tbody tr[data-row-id]')
      await expect(pastRow(page, 'past-1')).toBeVisible()
      const onScreen = await drawn.count()

      // AND: selects every row and exports the selection
      await auditGrid(page).getByRole('checkbox', { name: 'Select all rows' }).check()
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('button', { name: 'Export selected', exact: true }).click(),
      ])

      // THEN: the CSV holds one line per entry on screen, every one Camille's,
      // and none of Yanis's
      const csv = await readFile((await download.path())!, 'utf-8')
      const lines = csv.split(/\r?\n/).filter((line) => line.trim().length > 0)
      expect(lines.length - 1).toBe(onScreen)
      for (const line of lines.slice(1)) expect(line).toContain(CAMILLE.email)
      expect(csv).not.toContain(YANIS.email)
      for (const resource of ['invoices-17', 'invoices-18', 'invoices-20']) {
        expect(csv).toContain(resource)
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-AUDIT-LOG-010: the Action column names each action in the operator’s words, with its code as a caption under the label',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: an instance holding a record button press
      await bootWithEntries({ startServerWithSchema, signIn, executeQuery })

      // WHEN: an operator opens the audit log
      await page.goto('/_admin/audit-log')
      const update = seededRow(page, 'yanis.benali@atelier-nord.example').locator(
        '[data-field="action"]'
      )

      // THEN: the row says what happened in words
      await expect(update).toContainText('Pressed a record button')

      // AND: the code stays on the row, as the second line
      await expect(update.getByTestId('cell-caption')).toHaveText('table.record.button.invoked')
    }
  )

  test(
    'ADMIN-DASHBOARD-AUDIT-LOG-011: every action the catalogue can write has a label on the Action column, so no row falls back to its raw code',
    { tag: ['@spec', '@domain:admin'] },
    async () => {
      // GIVEN: the catalogue of every action the instance can write
      const actions = Object.keys(ACTION_CATALOG)
      expect(actions.length).toBeGreaterThan(0)

      // WHEN: the console's Action column is read from its page config
      const labels = actionColumnLabels(auditLogPage)

      // THEN: no action is left to print as a code
      expect(actions.filter((action) => labels[action] === undefined)).toEqual([])
    }
  )

  test.fixme(
    'ADMIN-DASHBOARD-AUDIT-LOG-012: a long resource id reads as its first eight and last four characters beside the resource type, the full id in its title and behind a copy button that opens no row',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, context, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: an entry on a resource with a 32-character id
      await bootWithEntries({ startServerWithSchema, signIn, executeQuery })
      await executeQuery(`UPDATE system.audit_log SET resource_id = '${LONG_RESOURCE_ID}'
        WHERE id = 'audit-seed-2'`)
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])

      // WHEN: an operator opens the audit log
      await page.goto('/_admin/audit-log')
      const row = seededRow(page, 'yanis.benali@atelier-nord.example')
      const shortId = row.getByText('a3f9c21e…4f61', { exact: true })

      // THEN: the row reads the resource type in the operator's word and the
      // short id beside it, in its own Resource ID cell
      await expect(row.getByRole('cell', { name: 'Record', exact: true })).toBeVisible()
      await expect(shortId).toBeVisible()
      await expect(shortId).toHaveAttribute('title', LONG_RESOURCE_ID)
      await expect(row).not.toContainText(LONG_RESOURCE_ID)

      // WHEN: the operator copies it
      await row.getByRole('button', { name: 'Copy resource ID' }).click()

      // THEN: the clipboard holds the whole id, and the row did not open
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(LONG_RESOURCE_ID)
      await expect(auditEventSheet(page)).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-AUDIT-LOG-013: the log opens without reads, a Show reads switch brings them back, and one line counts the rows shown',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: an instance holding two past reads and one past write
      await bootWithEntries({ startServerWithSchema, signIn, executeQuery })

      // WHEN: an operator opens the audit log fresh
      await page.goto('/_admin/audit-log')
      const rows = auditGrid(page).locator('tbody tr:has([data-field="action"])')
      const toggle = page.getByRole('switch', { name: 'Show reads' })

      // THEN: the switch is off, the write is listed and neither read is, the
      // operator's own visit to this page included
      await expect(toggle).toHaveAttribute('aria-checked', 'false')
      await expect(seededRow(page, 'yanis.benali@atelier-nord.example')).toBeVisible()
      await expect(seededRow(page, 'camille.roux@atelier-nord.example')).toHaveCount(0)
      await expect(seededRow(page, 'lea.fontaine@atelier-nord.example')).toHaveCount(0)
      await expect(auditGrid(page)).not.toContainText('.queried')

      // AND: one line counts the rows shown
      const main = page.getByRole('main')
      const counted = async () => new RegExp(`^${await rows.count()} events?$`)
      await expect(main.getByText(await counted())).toBeVisible()

      // AND: a list that fits one page draws no View menu and no page steps:
      // the bar under the grid holds the count line alone
      await expect(page.getByRole('button', { name: 'View', exact: true })).toHaveCount(0)
      const bar = page.locator('[data-slot="data-table-pagination"]')
      await expect(bar.getByRole('button')).toHaveCount(0)
      await expect(bar.getByRole('combobox')).toHaveCount(0)

      // WHEN: the operator turns Show reads on
      const withReads = auditReadWith(page, 'reads', 'true')
      await toggle.click()
      await withReads

      // THEN: the switch is on, the reads come back, and the count follows the rows
      await expect(toggle).toHaveAttribute('aria-checked', 'true')
      await expect(seededRow(page, 'camille.roux@atelier-nord.example')).toBeVisible()
      await expect(seededRow(page, 'lea.fontaine@atelier-nord.example')).toBeVisible()
      await expect(main.getByText(await counted())).toBeVisible()

      // WHEN: the operator turns it off again
      const withoutReads = auditReadWith(page, 'reads', 'false')
      await toggle.click()
      await withoutReads

      // THEN: the reads leave the list again
      await expect(seededRow(page, 'camille.roux@atelier-nord.example')).toHaveCount(0)
      await expect(seededRow(page, 'yanis.benali@atelier-nord.example')).toBeVisible()
      await expect(main.getByText(await counted())).toBeVisible()
    }
  )

  // `-014`: Export selected writes the rows the grid has loaded, two hundred per read,
  // so a narrowed trail longer than that needs the other export: the Export CSV button
  // carries the toolbar's filters to the read's own CSV.
  test(
    'ADMIN-DASHBOARD-AUDIT-LOG-014: narrowed to one actor and one action, Export CSV downloads every entry those filters select and no other, including entries the grid has not loaded yet',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: Camille's and Yanis's past entries, and 230 more record changes
      // by Camille on 4 September, so her changes outrun one read of the grid
      const ids = await bootWithPeople({ startServerWithSchema, signIn, signUp, executeQuery })
      await executeQuery(
        `INSERT INTO system.audit_log (id, created_at, action, actor_id, actor_type, actor_role, actor_email, resource_type, resource_id, severity, result, transport)
         SELECT 'bulk-' || lpad(g::text, 3, '0'),
                timestamptz '2026-09-04T08:00:00Z' + g * interval '1 minute',
                'table.record.button.invoked', $1, 'user', 'admin', $2,
                'table.record', 'invoices-bulk-' || lpad(g::text, 3, '0'), 'info', 'success', 'api'
         FROM generate_series(1, 230) AS g`,
        [ids.camille, CAMILLE.email]
      )
      await page.goto('/_admin/audit-log')
      // The newest of the 4th heads the grid; the three days before sit past
      // its first read of 200
      await expect(pastRow(page, 'bulk-230')).toBeVisible()
      const reads = recordAuditReads(page)

      // WHEN: the operator narrows the list to Camille's record changes
      await page
        .getByRole('combobox', { name: 'Actor', exact: true })
        .selectOption({ label: CAMILLE.email })
      await page
        .getByRole('combobox', { name: 'Action', exact: true })
        .selectOption({ label: 'Pressed a record button' })
      await expect
        .poll(() =>
          reads.some(
            (url) =>
              url.searchParams.get('actorId') === ids.camille &&
              url.searchParams.get('action') === 'table.record.button.invoked'
          )
        )
        .toBe(true)

      // AND (control): the grid holds one read of them, with more to load
      await expect(auditGrid(page).locator('tbody tr[data-row-id]')).toHaveCount(200)
      await expect(page.getByRole('button', { name: 'Load more', exact: true })).toBeVisible()

      // AND: exports with Export CSV, nothing selected
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('button', { name: 'Export CSV', exact: true }).click(),
      ])

      // THEN: the file holds all 233 of her record changes — the 230 of the
      // 4th and her three earlier ones — and none of Yanis's or her config read
      const csv = await readFile((await download.path())!, 'utf-8')
      const lines = csv.split(/\r?\n/).filter((line) => line.trim().length > 0)
      expect(lines.length - 1).toBe(233)
      for (const line of lines.slice(1)) expect(line).toContain(CAMILLE.email)
      expect(csv).not.toContain(YANIS.email)
      expect(csv).not.toContain('config.version.queried')
      for (const resource of [
        'invoices-17',
        'invoices-18',
        'invoices-20',
        'invoices-bulk-001',
        'invoices-bulk-230',
      ]) {
        expect(csv).toContain(resource)
      }
    }
  )

  /**
   * An entry's Details are the emitter's `metadata`: keys an operator never
   * chose, read by someone who should not have to know them (DEC-1425). Each
   * key the console knows reads under its label in the console's language; a
   * key it does not know still reads as words; a list reads as a list.
   */
  test(
    'ADMIN-DASHBOARD-AUDIT-LOG-015: the Details of an entry read each value under a label in the console language and a list as a list, never as a raw key or JSON text',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: the refused record change, whose details name the field, the
      // reason, the fields the change touched, and a key no console label covers
      await bootWithEntries({ startServerWithSchema, signIn, executeQuery })
      await executeQuery(
        `UPDATE system.audit_log SET metadata = '{"field":"amount_due","reason":"locked by an approved invoice","fields":["amount_due","status"],"retry_after":"2026-09-02"}' WHERE id = '${SEEDED[1].id}'`
      )

      // WHEN: the operator opens it in English
      await page.goto('/_admin/audit-log')
      await seededRow(page, SEEDED[1].actor).getByRole('cell', { name: SEEDED[1].action }).click()
      const details = sheetFact(auditEventSheet(page), 'Details')

      // THEN: each value reads under a label and the unknown key as words, in
      // the order the entry stores them (the metadata column orders its keys)
      await expect
        .poll(() => details.getByRole('term').allInnerTexts())
        .toEqual(['Field', 'Fields', 'Reason', 'Retry after'])
      await expect(sheetFact(details, 'Reason')).toHaveText('locked by an approved invoice')

      // AND: the list reads as an English list, never as JSON text
      await expect(sheetFact(details, 'Fields')).toHaveText('amount_due and status')
      await expect(details).not.toContainText('["amount_due"')

      // WHEN: the operator reads the same entry in French
      await page
        .context()
        .addCookies([{ name: 'sovrium_language', value: 'fr', url: new URL(page.url()).origin }])
      await page.goto('/_admin/audit-log')
      await frenchSeededRow(page, SEEDED[1].actor)
        .getByRole('cell', { name: SEEDED[1].action })
        .click()
      const frenchDetails = page
        .getByRole('dialog')
        .getByRole('term')
        .filter({ hasText: /^Détails$/ })
        .locator('xpath=following-sibling::*[1]')

      // THEN: the known keys read in French, the list as a French list
      await expect
        .poll(() => frenchDetails.getByRole('term').allInnerTexts())
        .toEqual(['Champ', 'Champs', 'Motif', 'Retry after'])
      await expect(sheetFact(frenchDetails, 'Champs')).toHaveText('amount_due et status')
    }
  )

  test(
    'ADMIN-DASHBOARD-AUDIT-LOG-016: the Action filter names each action as the Action column does, and choosing one still asks the server for its code',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: an instance holding a record button press, a config read and a table
      // read, whose codes the facets endpoint answers as they are stored
      await bootWithEntries({ startServerWithSchema, signIn, executeQuery })
      const labels = actionColumnLabels(auditLogPage)
      expect(labels['table.record.button.invoked']).toBeDefined()

      // WHEN: an operator opens the audit log and reads the Action filter
      await page.goto('/_admin/audit-log')
      const filter = page.locator('select#audit-log-action-filter')
      await expect(filter).toBeVisible()

      // THEN: the record button press is offered under the words the column prints for
      // it, and still carries its code as the option's value
      const update = filter.getByRole('option', { name: 'Pressed a record button', exact: true })
      await expect(update).toHaveCount(1)
      await expect(update).toHaveAttribute('value', 'table.record.button.invoked')

      // AND: no seeded code the column names is offered as a raw code; a code
      // the column has no words for shows as itself on both (DEC-1506 point 1)
      for (const entry of SEEDED.filter((seeded) => labels[seeded.action] !== undefined)) {
        await expect(filter.getByRole('option', { name: entry.action, exact: true })).toHaveCount(0)
      }

      // WHEN: the operator chooses it
      const narrowed = auditReadWith(page, 'action', 'table.record.button.invoked')
      await filter.selectOption({ label: 'Pressed a record button' })

      // THEN: the read sent to the server names the code, not the words
      await narrowed
    }
  )

  test(
    'ADMIN-DASHBOARD-AUDIT-LOG-017: at 1280 px the Action column is at least its declared 220 px wide, and its labels are not clipped',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: an instance holding the seeded entries, read on a laptop screen
      await page.setViewportSize({ width: 1280, height: 800 })
      await bootWithEntries({ startServerWithSchema, signIn, executeQuery })

      // WHEN: an operator opens the audit log with its reads shown, so every
      // seeded action is on screen
      await page.goto('/_admin/audit-log')
      await showReads(page)
      await expect(seededRow(page, 'camille.roux@atelier-nord.example')).toBeVisible()

      // THEN: the Action column is never narrower than the 220 px the page
      // declares as its minimum
      const header = auditGrid(page).getByRole('columnheader', { name: 'Action' })
      const headerBox = await header.boundingBox()
      expect(headerBox?.width ?? 0).toBeGreaterThanOrEqual(220)

      // AND: no seeded action's label is cut: its text fits the cell it sits in
      for (const entry of SEEDED) {
        const cell = seededRow(page, entry.actor).locator('[data-field="action"]')
        await expect(cell).toBeVisible()
        const clipped = await cell.evaluate((element) =>
          [element, ...Array.from(element.querySelectorAll('*'))].some(
            (node) => node.scrollWidth > node.clientWidth + 1
          )
        )
        expect(clipped, entry.action).toBe(false)
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-AUDIT-LOG-REGRESSION: an operator opens the audit log from the sidebar, reads it newest first, opens an entry whole, narrows it by door and by kind, and an empty trail says so',
    { tag: ['@regression', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      await test.step('Setup: boot the instance and seed three past entries', async () => {
        await bootWithEntries({ startServerWithSchema, signIn, executeQuery })
        await attachRefusalDetails(executeQuery)
      })

      await test.step('ADMIN-DASHBOARD-AUDIT-LOG-013: the log opens without reads, Show reads brings them back, and the count line follows the rows', async () => {
        await page.goto('/_admin/audit-log')
        const rows = auditGrid(page).locator('tbody tr:has([data-field="action"])')
        const toggle = page.getByRole('switch', { name: 'Show reads' })
        const counted = async () => new RegExp(`^${await rows.count()} events?$`)
        await expect(toggle).toHaveAttribute('aria-checked', 'false')
        await expect(seededRow(page, SEEDED[1].actor)).toBeVisible()
        await expect(seededRow(page, SEEDED[0].actor)).toHaveCount(0)
        await expect(page.getByRole('main').getByText(await counted())).toBeVisible()
        await showReads(page)
        await expect(seededRow(page, SEEDED[0].actor)).toBeVisible()
        await expect(page.getByRole('main').getByText(await counted())).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-AUDIT-LOG-001: the Instance group’s row opens the list, newest first, its values read as words', async () => {
        await page.goto('/_admin')
        await revealSidebarRow(page, 'data-nav-audit-log')
        await page.getByTestId('data-nav-audit-log').click()
        await expect(page).toHaveURL('/_admin/audit-log')
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Audit log')
        await showReads(page)
        await expect(seededRow(page, SEEDED[0].actor)).toBeVisible()
        expect(await seededActorOrder(page)).toEqual([
          SEEDED[2].actor,
          SEEDED[1].actor,
          SEEDED[0].actor,
        ])
        const failed = seededRow(page, SEEDED[1].actor)
        await expect(failed.getByRole('cell', { name: 'Record', exact: true })).toHaveCount(1)
        await expect(failed.getByRole('cell', { name: 'Failed', exact: true })).toHaveCount(1)
        await expect(failed.getByRole('cell', { name: 'MCP', exact: true })).toHaveCount(1)
      })

      await test.step('ADMIN-DASHBOARD-AUDIT-LOG-010: the Action column names each action in words, its code as a caption under the label', async () => {
        const update = seededRow(page, 'yanis.benali@atelier-nord.example').locator(
          '[data-field="action"]'
        )
        await expect(update).toContainText('Pressed a record button')
        await expect(update.getByTestId('cell-caption')).toHaveText('table.record.button.invoked')
      })

      await test.step('ADMIN-DASHBOARD-AUDIT-LOG-006: an entry opens whole in the Audit event drawer, and Next steps down the list', async () => {
        const entryRead = entryReadOf(page, SEEDED[1].id)
        await seededRow(page, SEEDED[1].actor).getByRole('cell', { name: SEEDED[1].action }).click()
        expect((await entryRead).status()).toBe(200)
        await expectAuditEventSheet(page)
        const sheet = auditEventSheet(page)
        await sheet.getByRole('button', { name: 'Next', exact: true }).click()
        await expect(sheetFact(sheet, 'Actor')).toContainText(SEEDED[0].actor)
        await page.keyboard.press('Escape')
        await expect(sheet).toHaveCount(0)
      })

      // The long trail is older than every seeded entry, so the steps after
      // this one read the same three entries on the first page.
      await test.step('ADMIN-DASHBOARD-AUDIT-LOG-007: a trail longer than one read ends with Load more, which appends the older page under the rows already read and then leaves', async () => {
        await seedLongTrail(executeQuery)
        await page.goto('/_admin/audit-log')
        await showReads(page)
        const rows = auditGrid(page).locator('tbody tr[data-row-id]')
        await expect(rows).toHaveCount(200)
        await expect(seededRow(page, longTrailActor(1))).toHaveCount(0)
        const firstPage = await rows.evaluateAll((trs) =>
          trs.map((tr) => tr.getAttribute('data-row-id'))
        )
        const loadMore = page.getByRole('button', { name: 'Load more', exact: true })
        await loadMore.click()
        await expect(seededRow(page, longTrailActor(1))).toHaveCount(1)
        const both = await rows.evaluateAll((trs) =>
          trs.map((tr) => tr.getAttribute('data-row-id'))
        )
        expect(both.slice(0, 200)).toEqual(firstPage)
        await expect(loadMore).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-AUDIT-LOG-002: a transport is sent to the server and narrows the list to its door', async () => {
        const read = auditReadWith(page, 'transport', 'mcp')
        await page.getByRole('combobox', { name: 'Transport' }).selectOption({ label: 'MCP' })
        await read
        await expect(seededRow(page, SEEDED[0].actor)).toHaveCount(0)
        await expect(seededRow(page, SEEDED[1].actor)).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-AUDIT-LOG-003: a resource joins the transport in the same read', async () => {
        const read = page.waitForRequest((request) => {
          const url = new URL(request.url())
          return (
            url.pathname === '/api/admin/audit-log' &&
            url.searchParams.get('resourceType') === 'table' &&
            url.searchParams.get('transport') === 'mcp'
          )
        })
        await page.getByRole('combobox', { name: 'Resource' }).selectOption({ label: 'Table' })
        await read
        await expect(seededRow(page, SEEDED[2].actor)).toBeVisible()
        await expect(seededRow(page, SEEDED[1].actor)).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-AUDIT-LOG-004: filters that match nothing say so and how to see more', async () => {
        await page.getByRole('combobox', { name: 'Transport' }).selectOption({ label: 'Restore' })
        await expect(
          page.getByText('No audit events match these filters. Clear a filter to see more.')
        ).toBeVisible()
        await expect(auditGrid(page).locator('tbody tr[data-row-id]')).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-AUDIT-LOG-005: an empty trail says every read and change lands here', async () => {
        await page.route('**/api/admin/audit-log**', (route) =>
          route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ items: [], nextCursor: null }),
          })
        )
        await page.goto('/_admin/audit-log')
        await expect(
          page.getByText(
            'No audit events yet. Every admin read and change lands here as it happens.'
          )
        ).toBeVisible()
        await page.unroute('**/api/admin/audit-log**')
      })

      await test.step('ADMIN-DASHBOARD-AUDIT-LOG-015: the Details of an entry read each value under a label in the console language and a list as a list', async () => {
        await executeQuery(
          `UPDATE system.audit_log SET metadata = '{"field":"amount_due","reason":"locked by an approved invoice","fields":["amount_due","status"],"retry_after":"2026-09-02"}' WHERE id = '${SEEDED[1].id}'`
        )
        await page.goto('/_admin/audit-log')
        await seededRow(page, SEEDED[1].actor).getByRole('cell', { name: SEEDED[1].action }).click()
        const details = sheetFact(auditEventSheet(page), 'Details')
        await expect
          .poll(() => details.getByRole('term').allInnerTexts())
          .toEqual(['Field', 'Fields', 'Reason', 'Retry after'])
        await expect(sheetFact(details, 'Fields')).toHaveText('amount_due and status')
        await expect(details).not.toContainText('["amount_due"')

        const origin = new URL(page.url()).origin
        await page.context().addCookies([{ name: 'sovrium_language', value: 'fr', url: origin }])
        await page.goto('/_admin/audit-log')
        await frenchSeededRow(page, SEEDED[1].actor)
          .getByRole('cell', { name: SEEDED[1].action })
          .click()
        const frenchDetails = page
          .getByRole('dialog')
          .getByRole('term')
          .filter({ hasText: /^Détails$/ })
          .locator('xpath=following-sibling::*[1]')
        await expect
          .poll(() => frenchDetails.getByRole('term').allInnerTexts())
          .toEqual(['Champ', 'Champs', 'Motif', 'Retry after'])
        await expect(sheetFact(frenchDetails, 'Champs')).toHaveText('amount_due et status')
        await page.context().clearCookies({ name: 'sovrium_language' })
      })

      await test.step('ADMIN-DASHBOARD-AUDIT-LOG-016: the Action filter names each action as the Action column does, and choosing one still asks the server for its code', async () => {
        await page.goto('/_admin/audit-log')
        const filter = page.locator('select#audit-log-action-filter')
        await expect(filter).toBeVisible()
        const update = filter.getByRole('option', { name: 'Pressed a record button', exact: true })
        await expect(update).toHaveAttribute('value', 'table.record.button.invoked')
        const labels = actionColumnLabels(auditLogPage)
        for (const entry of SEEDED.filter((seeded) => labels[seeded.action] !== undefined)) {
          await expect(filter.getByRole('option', { name: entry.action, exact: true })).toHaveCount(
            0
          )
        }
        const narrowed = auditReadWith(page, 'action', 'table.record.button.invoked')
        await filter.selectOption({ label: 'Pressed a record button' })
        await narrowed
      })

      await test.step('ADMIN-DASHBOARD-AUDIT-LOG-017: at 1280 px the Action column keeps its declared 220 px floor, its labels unclipped', async () => {
        await page.setViewportSize({ width: 1280, height: 800 })
        await page.goto('/_admin/audit-log')
        await showReads(page)
        await expect(seededRow(page, 'camille.roux@atelier-nord.example')).toBeVisible()
        const header = auditGrid(page).getByRole('columnheader', { name: 'Action' })
        expect((await header.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(220)
        for (const entry of SEEDED) {
          const cell = seededRow(page, entry.actor).locator('[data-field="action"]')
          const clipped = await cell.evaluate((element) =>
            [element, ...Array.from(element.querySelectorAll('*'))].some(
              (node) => node.scrollWidth > node.clientWidth + 1
            )
          )
          expect(clipped, entry.action).toBe(false)
        }
      })

      // Its own boot: the Actor filter offers accounts, which the seed above
      // writes by email alone.
      await test.step('ADMIN-DASHBOARD-AUDIT-LOG-008: actor, action and Yesterday narrow the list on the server to one entry', async () => {
        const ids = await bootWithPeople({ startServerWithSchema, signIn, signUp, executeQuery })
        await page.clock.setFixedTime(new Date('2026-09-03T15:00:00.000Z'))
        await expectNarrowedToOneDay(page, ids)
      })

      await test.step('ADMIN-DASHBOARD-AUDIT-LOG-009: exporting every selected row downloads exactly the narrowed entries', async () => {
        const drawn = auditGrid(page).locator('tbody tr[data-row-id]')
        const onScreen = await drawn.count()
        await auditGrid(page).getByRole('checkbox', { name: 'Select all rows' }).check()
        const [download] = await Promise.all([
          page.waitForEvent('download'),
          page.getByRole('button', { name: 'Export selected', exact: true }).click(),
        ])
        const csv = await readFile((await download.path())!, 'utf-8')
        const lines = csv.split(/\r?\n/).filter((line) => line.trim().length > 0)
        expect(lines.length - 1).toBe(onScreen)
        expect(csv).toContain('invoices-18')
        expect(csv).not.toContain('invoices-17')
      })

      await test.step('ADMIN-DASHBOARD-AUDIT-LOG-014: Export CSV downloads every entry the toolbar filters select and no other', async () => {
        const onScreen = await auditGrid(page).locator('tbody tr[data-row-id]').count()
        const [download] = await Promise.all([
          page.waitForEvent('download'),
          page.getByRole('button', { name: 'Export CSV', exact: true }).click(),
        ])
        const csv = await readFile((await download.path())!, 'utf-8')
        const lines = csv.split(/\r?\n/).filter((line) => line.trim().length > 0)
        expect(lines.length - 1).toBe(onScreen)
        for (const line of lines.slice(1)) expect(line).toContain(CAMILLE.email)
        expect(csv).toContain('invoices-18')
        expect(csv).not.toContain('invoices-17')
        expect(csv).not.toContain(YANIS.email)
      })

      await test.step('ADMIN-DASHBOARD-AUDIT-LOG-011: every action the catalogue can write has a label on the Action column, so no row falls back to its raw code', async () => {
        const actions = Object.keys(ACTION_CATALOG)
        expect(actions.length).toBeGreaterThan(0)
        const labels = actionColumnLabels(auditLogPage)
        expect(actions.filter((action) => labels[action] === undefined)).toEqual([])
      })
    }
  )
})
