/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { APIResponse, Page, PlaywrightWorkerArgs } from '@playwright/test'

/**
 * E2E specs for the `Server-Timing` header of a page answer
 *
 * User Story: US-INFRASTRUCTURE-OBSERVABILITY-SERVER-TIMING
 * Source: docs/user-stories/as-developer/infrastructure/observability.md
 *
 * Every criterion that asserts an ABSENCE (a visitor's answer, a member's
 * missing detail, the data API, `off`) pairs it with a positive control in the
 * same test, so none of them passes on a server that sends nothing.
 *
 * The file runs in process. Each boot that sets `SOVRIUM_SERVER_TIMING` is
 * spawned on that one call, because the variable is read once at start.
 *
 * A visitor asks through a request context of its own, with no cookie: the
 * `request` fixture is `page.request`, so it carries the signed-in caller's
 * session and would answer as that caller, not as a visitor.
 *
 * Signed-in callers read through `page.request` with NO extra header: a
 * custom header on that context drops its session cookie, so the content-only
 * answer is asked with the `?_partial=1` query form, never `X-Sovrium-Partial`.
 */

test.use({ serverMode: 'inprocess' })

const ledgerApp = {
  name: 'atelier-ledger',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      name: 'invoices',
      fields: [
        { name: 'client', type: 'single-line-text' },
        { name: 'amount', type: 'decimal' },
      ],
      permissions: { read: 'all', create: 'authenticated' },
    },
  ],
  pages: [
    {
      id: 'invoice',
      name: 'invoice',
      path: '/invoices/:id',
      meta: { lang: 'en-US', title: 'Invoice', description: 'One invoice' },
      dataSource: { table: 'invoices', mode: 'single', param: 'id' },
      components: [{ type: 'text', element: 'h1', content: '$record.client' }],
    },
    {
      id: 'invoice-summary',
      name: 'invoice-summary',
      path: '/invoices/:id/summary',
      meta: {
        lang: 'en-US',
        title: 'Summary',
        description: 'One invoice, read through its endpoint',
      },
      dataSource: {
        system: { endpoint: '/api/tables/invoices/records/:id', param: 'id', recordKey: 'fields' },
      },
      components: [{ type: 'text', element: 'h1', content: '$record.client' }],
    },
  ],
} as const

/** The ledger, issuing API keys, so a key can read it. */
const ledgerWithKeysApp = {
  ...ledgerApp,
  auth: { ...ledgerApp.auth, apiKeys: true },
} as const

const AMELIE = {
  name: 'Amélie Rousseau',
  email: 'amelie.rousseau@atelier-ledger.example',
  password: 'Ledger-Quartz-41!',
} as const

const YANIS = {
  name: 'Yanis Haddad',
  email: 'yanis.haddad@atelier-ledger.example',
  password: 'Ledger-Basalt-73!',
} as const

/** The endpoint the summary page reads its record through, as configured. */
const SUMMARY_ENDPOINT = '/api/tables/invoices/records/:id'

/** One entry of a `Server-Timing` header. */
interface TimingEntry {
  readonly name: string
  readonly dur: number | undefined
  readonly desc: string | undefined
}

/** Split on commas that are not inside a quoted `desc`. */
const ENTRY_SEPARATOR = /,(?=(?:[^"]*"[^"]*")*[^"]*$)/
const PARAM = /^\s*([A-Za-z]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;]*))\s*$/

/** The entries of a `Server-Timing` header; none when the header is absent. */
const timingsOf = (header: string | undefined): readonly TimingEntry[] =>
  header === undefined || header.trim() === ''
    ? []
    : header.split(ENTRY_SEPARATOR).map((raw) => {
        const [name = '', ...params] = raw.split(';')
        const values = Object.fromEntries(
          params.flatMap((param) => {
            const match = param.match(PARAM)
            return match === null ? [] : [[match[1]!.toLowerCase(), match[2] ?? match[3] ?? '']]
          })
        ) as Record<string, string>
        return {
          name: name.trim(),
          dur: values['dur'] === undefined ? undefined : Number(values['dur']),
          desc: values['desc'],
        }
      })

/** The raw `Server-Timing` header of an answer, or `undefined`. */
const headerOf = (response: APIResponse): string | undefined => response.headers()['server-timing']

/** The entries of an answer's `Server-Timing` header. */
const entriesOf = (response: APIResponse): readonly TimingEntry[] => timingsOf(headerOf(response))

/** The one entry with this name, or `undefined`. */
const entryNamed = (entries: readonly TimingEntry[], name: string): TimingEntry | undefined =>
  entries.find((entry) => entry.name === name)

/** The phases every signed-in caller gets, each a non-negative duration no longer than `total`. */
const expectPhases = (entries: readonly TimingEntry[], phases: readonly string[]): void => {
  const total = entryNamed(entries, 'total')
  expect(total?.dur, 'total carries a duration').toBeGreaterThanOrEqual(0)
  for (const phase of phases) {
    const entry = entryNamed(entries, phase)
    expect(entry, `phase ${phase} is present`).toBeDefined()
    expect(Number.isFinite(entry!.dur), `phase ${phase} has a duration`).toBe(true)
    expect(entry!.dur!).toBeGreaterThanOrEqual(0)
    expect(entry!.dur!).toBeLessThanOrEqual(total!.dur!)
  }
}

/** The descriptions of an answer's entries, joined, to search for a name. */
const descriptionsOf = (entries: readonly TimingEntry[]): string =>
  entries.map((entry) => entry.desc ?? '').join(' | ')

/** Create one invoice as the signed-in caller; returns its id. */
async function seedInvoice(page: Page, client: string, amount: number): Promise<string> {
  const created = await page.request.post('/api/tables/invoices/records', {
    data: { client, amount },
  })
  expect(created.status(), await created.text()).toBe(201)
  const body = (await created.json()) as { id?: string | number }
  expect(body.id).toBeDefined()
  return String(body.id)
}

/** The page answer for one invoice, for the signed-in caller of `page`. */
const invoicePage = (page: Page, id: string, suffix = ''): Promise<APIResponse> =>
  page.request.get(`/invoices/${id}${suffix}`)

/**
 * GET `path` as a visitor: a fresh request context with no cookie, on the origin
 * a signed-in answer was served from, disposed once the body is read. `headers`
 * are what the visitor sends besides (a made-up credential, an API key).
 */
async function asVisitor(
  playwright: PlaywrightWorkerArgs['playwright'],
  signedIn: APIResponse,
  path: string,
  headers: Readonly<Record<string, string>> = {}
): Promise<{
  readonly status: number
  readonly header: string | undefined
  readonly body: string
}> {
  const visitor = await playwright.request.newContext({ baseURL: new URL(signedIn.url()).origin })
  try {
    const answer = await visitor.get(path, { headers })
    return { status: answer.status(), header: headerOf(answer), body: await answer.text() }
  } finally {
    await visitor.dispose()
  }
}

test.describe('US-INFRASTRUCTURE-OBSERVABILITY-SERVER-TIMING: Server-Timing on page answers', () => {
  test(
    'OBS-SERVER-TIMING-001: a signed-in person gets total, data and render on a full and a content-only page answer, no phase longer than total',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the ledger, with one invoice an administrator created
      await startServerWithSchema(ledgerApp)
      await createAuthenticatedAdmin(AMELIE)
      const id = await seedInvoice(page, 'Maison Durand', 1250)

      // AND: Yanis, a member, signed in
      await createAuthenticatedMember(YANIS)

      // WHEN: Yanis opens the invoice, then follows an in-app link to it (content-only answer)
      const full = await invoicePage(page, id)
      const partial = await invoicePage(page, id, '?_partial=1')

      // THEN: both answers succeed and carry total, data and render, each within total
      expect(full.status()).toBe(200)
      expect(await full.text()).toContain('Maison Durand')
      expectPhases(entriesOf(full), ['total', 'data', 'render'])
      expect(partial.status()).toBe(200)
      expectPhases(entriesOf(partial), ['total', 'data', 'render'])
    }
  )

  test(
    'OBS-SERVER-TIMING-002: a page reading its record through a read endpoint adds readmodel; a page bound only to a table has none',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the ledger, one invoice, and Yanis, a member, signed in
      await startServerWithSchema(ledgerApp)
      await createAuthenticatedAdmin(AMELIE)
      const id = await seedInvoice(page, 'Maison Durand', 1250)
      await createAuthenticatedMember(YANIS)

      // WHEN: Yanis opens the summary (read through the records endpoint) and the invoice (bound to the table)
      const summary = await invoicePage(page, id, '/summary')
      const invoice = await invoicePage(page, id)

      // THEN: the summary carries a readmodel phase within total; the invoice carries none
      expect(summary.status()).toBe(200)
      expect(await summary.text()).toContain('Maison Durand')
      expectPhases(entriesOf(summary), ['total', 'readmodel', 'render'])
      expectPhases(entriesOf(invoice), ['total', 'data', 'render'])
      expect(entryNamed(entriesOf(invoice), 'readmodel')).toBeUndefined()
    }
  )

  test(
    'OBS-SERVER-TIMING-003: an administrator also gets an entry naming each table read and each read endpoint called, as configured',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the ledger, and Amélie, an administrator, signed in with one invoice
      await startServerWithSchema(ledgerApp)
      await createAuthenticatedAdmin(AMELIE)
      const id = await seedInvoice(page, 'Maison Durand', 1250)

      // WHEN: Amélie opens the invoice and its summary
      const invoice = entriesOf(await invoicePage(page, id))
      const summary = entriesOf(await invoicePage(page, id, '/summary'))

      // THEN: the phases are there, and the detail names the table and the endpoint
      expectPhases(invoice, ['total', 'data', 'render'])
      expect(descriptionsOf(invoice)).toContain('invoices')
      expectPhases(summary, ['total', 'readmodel', 'render'])
      expect(descriptionsOf(summary)).toContain(SUMMARY_ENDPOINT)

      // AND: the endpoint is named as configured, never with the id the request filled in
      expect(descriptionsOf(summary)).not.toContain(`/api/tables/invoices/records/${id}`)
    }
  )

  test(
    'OBS-SERVER-TIMING-004: a signed-in person who is not an administrator gets no entry naming a table, an endpoint or a record',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the ledger, one invoice, and Yanis, a member, signed in
      await startServerWithSchema(ledgerApp)
      await createAuthenticatedAdmin(AMELIE)
      const id = await seedInvoice(page, 'Maison Durand', 1250)
      await createAuthenticatedMember(YANIS)

      // WHEN: Yanis opens the invoice and its summary
      const answers = [await invoicePage(page, id), await invoicePage(page, id, '/summary')]

      // THEN: each answer carries the phases (the control: the header is there) ...
      for (const answer of answers) {
        const entries = entriesOf(answer)
        expectPhases(entries, ['total', 'render'])
        // ... and only the phases: no description, and no name of the app's internals
        for (const entry of entries) {
          expect(['total', 'data', 'readmodel', 'render']).toContain(entry.name)
          expect(entry.desc).toBeUndefined()
        }
        // The record id is a short number, so it would appear inside any duration:
        // what must never appear is the id as a path segment or in a description.
        const raw = headerOf(answer) ?? ''
        expect(raw).not.toContain('invoices')
        expect(raw).not.toContain('/api/')
        expect(raw).not.toContain(`/${id}`)
        expect(raw).not.toMatch(/desc\s*=/i)
      }
    }
  )

  test(
    'OBS-SERVER-TIMING-005: a visitor who is not signed in gets no Server-Timing header on the pages where a signed-in person gets one',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({
      page,
      playwright,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the ledger, one invoice readable by anyone, and Yanis, a member, signed in
      await startServerWithSchema(ledgerApp)
      await createAuthenticatedAdmin(AMELIE)
      const id = await seedInvoice(page, 'Maison Durand', 1250)
      await createAuthenticatedMember(YANIS)

      for (const suffix of ['', '/summary']) {
        // WHEN: Yanis, then a visitor with no session, open the same page
        const toYanis = await invoicePage(page, id, suffix)
        const toVisitor = await asVisitor(playwright, toYanis, `/invoices/${id}${suffix}`)

        // THEN: Yanis's answer carries the header (the control) ...
        expectPhases(entriesOf(toYanis), ['total', 'render'])

        // ... and the visitor is served the page with no Server-Timing at all
        expect(toVisitor.status).toBe(200)
        expect(toVisitor.body).toContain('Maison Durand')
        expect(toVisitor.header).toBeUndefined()
      }
    }
  )

  test(
    'OBS-SERVER-TIMING-006: with SOVRIUM_SERVER_TIMING=detail a signed-in member gets the detail, and a visitor still gets no header',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({
      page,
      playwright,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the ledger, started with SOVRIUM_SERVER_TIMING=detail, one invoice, and Yanis, a member
      await startServerWithSchema(ledgerApp, {
        mode: 'spawn',
        env: { SOVRIUM_SERVER_TIMING: 'detail' },
      })
      await createAuthenticatedAdmin(AMELIE)
      const id = await seedInvoice(page, 'Maison Durand', 1250)
      await createAuthenticatedMember(YANIS)

      // WHEN: Yanis opens the invoice and its summary, and a visitor opens the same summary
      const invoiceAnswer = await invoicePage(page, id)
      const invoice = entriesOf(invoiceAnswer)
      const summary = entriesOf(await invoicePage(page, id, '/summary'))
      const toVisitor = await asVisitor(playwright, invoiceAnswer, `/invoices/${id}/summary`)

      // THEN: Yanis gets the phases and the entries naming the table and the endpoint
      expectPhases(invoice, ['total', 'data', 'render'])
      expect(descriptionsOf(invoice)).toContain('invoices')
      expect(descriptionsOf(summary)).toContain(SUMMARY_ENDPOINT)

      // AND: the visitor is served the page and no header
      expect(toVisitor.status).toBe(200)
      expect(toVisitor.body).toContain('Maison Durand')
      expect(toVisitor.header).toBeUndefined()
    }
  )

  test(
    'OBS-SERVER-TIMING-007: with SOVRIUM_SERVER_TIMING=off no page answer carries the header, an administrator included',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the ledger with the variable unset, and Amélie, an administrator, with one invoice
      await startServerWithSchema(ledgerApp)
      await createAuthenticatedAdmin(AMELIE)
      const before = await seedInvoice(page, 'Maison Durand', 1250)

      // THEN (control): her invoice page carries the header
      expectPhases(entriesOf(await invoicePage(page, before)), ['total', 'render'])

      // WHEN: the ledger is started again with SOVRIUM_SERVER_TIMING=off
      await startServerWithSchema(ledgerApp, {
        mode: 'spawn',
        freshDatabase: true,
        env: { SOVRIUM_SERVER_TIMING: 'off' },
      })
      await createAuthenticatedAdmin(AMELIE)
      const id = await seedInvoice(page, 'Maison Durand', 1250)

      // THEN: neither page answers her with a Server-Timing header
      const invoice = await invoicePage(page, id)
      const summary = await invoicePage(page, id, '/summary')
      expect(invoice.status()).toBe(200)
      expect(headerOf(invoice)).toBeUndefined()
      expect(summary.status()).toBe(200)
      expect(headerOf(summary)).toBeUndefined()
    }
  )

  test(
    'OBS-SERVER-TIMING-008: any other value of SOVRIUM_SERVER_TIMING stops the start, naming the variable and the accepted values',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: an operator who wrote a value the engine does not know
      // WHEN: the ledger is started with it
      const refusal = await startServerWithSchema(ledgerApp, {
        mode: 'spawn',
        freshDatabase: true,
        env: { SOVRIUM_SERVER_TIMING: 'verbose' },
      }).then(
        () => undefined,
        (error: unknown) => (error instanceof Error ? error.message : String(error))
      )

      // THEN: the start is refused with a message naming the variable and the three values
      expect(refusal).toBeDefined()
      expect(refusal).toContain('SOVRIUM_SERVER_TIMING')
      expect(refusal).toContain('phases')
      expect(refusal).toContain('detail')
      expect(refusal).toContain('off')
    }
  )

  test(
    'OBS-SERVER-TIMING-009: only page answers carry the header: a records read and the health route answer an administrator without it',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the ledger, and Amélie, an administrator, with one invoice
      await startServerWithSchema(ledgerApp)
      await createAuthenticatedAdmin(AMELIE)
      const id = await seedInvoice(page, 'Maison Durand', 1250)

      // WHEN: she opens the invoice page, reads the invoice through the records API, and asks the health route
      const pageAnswer = await invoicePage(page, id)
      const recordRead = await page.request.get(`/api/tables/invoices/records/${id}`)
      const health = await page.request.get('/api/health')

      // THEN: the page carries the header (the control); the two API answers do not
      expectPhases(entriesOf(pageAnswer), ['total', 'render'])
      expect(recordRead.status()).toBe(200)
      expect(headerOf(recordRead)).toBeUndefined()
      expect(health.status()).toBe(200)
      expect(headerOf(health)).toBeUndefined()
    }
  )

  test(
    'OBS-SERVER-TIMING-010: with SOVRIUM_API_SERVER_TIMING=on an API answer to a caller signed in by a valid session or a valid API key carries queue, db and total, and a visitor’s, or one whose session cookie or bearer resolves to nobody, carries no header',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, playwright, startServerWithSchema, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: the ledger, which issues API keys, started with the API timing
      // on, one invoice Amélie, an administrator, recorded, and a key she made
      // for her accounting export
      await startServerWithSchema(ledgerWithKeysApp, {
        mode: 'spawn',
        env: { SOVRIUM_API_SERVER_TIMING: 'on' },
      })
      await createAuthenticatedAdmin(AMELIE)
      const id = await seedInvoice(page, 'Maison Durand', 1250)
      const { key } = await createApiKey({ name: 'accounting-export' })
      const invoicePath = `/api/tables/invoices/records/${id}`

      // WHEN: Amélie reads the invoice through the records API, and her export
      // reads it with her API key
      const toAmelie = await page.request.get(invoicePath)
      const toExport = await asVisitor(playwright, toAmelie, invoicePath, { 'x-api-key': key })

      // THEN: both answers carry the wait, the database's work and the whole
      expect(toAmelie.status()).toBe(200)
      expectPhases(entriesOf(toAmelie), ['total', 'queue', 'db'])
      expect(toExport.status).toBe(200)
      expectPhases(timingsOf(toExport.header), ['total', 'queue', 'db'])

      // WHEN: a visitor with no session and no API key reads the same invoice
      const toVisitor = await asVisitor(playwright, toAmelie, invoicePath)
      // THEN: the visitor is served the invoice, and no timing of any kind
      expect(toVisitor.status).toBe(200)
      expect(toVisitor.body).toContain('Maison Durand')
      expect(toVisitor.header).toBeUndefined()

      // WHEN: one request sends a session cookie no session answers to, and
      // another a bearer no key or token answers to
      const withMadeUpCookie = await asVisitor(playwright, toAmelie, invoicePath, {
        Cookie: 'better-auth.session_token=ledger-made-up-session',
      })
      const withMadeUpBearer = await asVisitor(playwright, toAmelie, invoicePath, {
        Authorization: 'Bearer ledger-made-up-token',
      })
      // THEN: neither answer carries any timing: the credential signed nobody in
      expect(withMadeUpCookie.header).toBeUndefined()
      expect(withMadeUpBearer.header).toBeUndefined()
    }
  )

  test(
    'OBS-SERVER-TIMING-REGRESSION: page answers time their phases for signed-in callers, detail for administrators, nothing for visitors',
    { tag: ['@regression', '@domain:infrastructure'] },
    async ({
      page,
      playwright,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createApiKey,
    }) => {
      // Boot 1: the variable unset. Steps 003, 009, then (as Yanis) 001, 002, 004, 005 share it.
      await startServerWithSchema(ledgerApp)
      await createAuthenticatedAdmin(AMELIE)
      const id = await seedInvoice(page, 'Maison Durand', 1250)

      await test.step('OBS-SERVER-TIMING-003: an administrator gets the detail', async () => {
        const invoice = entriesOf(await invoicePage(page, id))
        const summary = entriesOf(await invoicePage(page, id, '/summary'))
        expectPhases(invoice, ['total', 'data', 'render'])
        expect(descriptionsOf(invoice)).toContain('invoices')
        expect(descriptionsOf(summary)).toContain(SUMMARY_ENDPOINT)
        expect(descriptionsOf(summary)).not.toContain(`/api/tables/invoices/records/${id}`)
      })

      await test.step('OBS-SERVER-TIMING-009: page answers only', async () => {
        expectPhases(entriesOf(await invoicePage(page, id)), ['total', 'render'])
        expect(
          headerOf(await page.request.get(`/api/tables/invoices/records/${id}`))
        ).toBeUndefined()
        expect(headerOf(await page.request.get('/api/health'))).toBeUndefined()
      })

      await createAuthenticatedMember(YANIS)

      await test.step('OBS-SERVER-TIMING-001: phases on a full and a content-only answer', async () => {
        expectPhases(entriesOf(await invoicePage(page, id)), ['total', 'data', 'render'])
        expectPhases(entriesOf(await invoicePage(page, id, '?_partial=1')), [
          'total',
          'data',
          'render',
        ])
      })

      await test.step('OBS-SERVER-TIMING-002: readmodel only where a read endpoint was called', async () => {
        expectPhases(entriesOf(await invoicePage(page, id, '/summary')), [
          'total',
          'readmodel',
          'render',
        ])
        expect(entryNamed(entriesOf(await invoicePage(page, id)), 'readmodel')).toBeUndefined()
      })

      await test.step('OBS-SERVER-TIMING-004: a member gets no names', async () => {
        const answer = await invoicePage(page, id, '/summary')
        expectPhases(entriesOf(answer), ['total', 'render'])
        for (const entry of entriesOf(answer)) expect(entry.desc).toBeUndefined()
        expect(headerOf(answer) ?? '').not.toContain('/api/')
        expect(headerOf(answer) ?? '').not.toContain(`/${id}`)
      })

      await test.step('OBS-SERVER-TIMING-005: a visitor gets no header', async () => {
        const toYanis = await invoicePage(page, id)
        expectPhases(entriesOf(toYanis), ['total', 'render'])
        const toVisitor = await asVisitor(playwright, toYanis, `/invoices/${id}`)
        expect(toVisitor.status).toBe(200)
        expect(toVisitor.body).toContain('Maison Durand')
        expect(toVisitor.header).toBeUndefined()
      })

      // Boot 2: SOVRIUM_SERVER_TIMING=detail (read at start, so a spawned boot)
      await startServerWithSchema(ledgerApp, {
        mode: 'spawn',
        freshDatabase: true,
        env: { SOVRIUM_SERVER_TIMING: 'detail' },
      })
      await createAuthenticatedAdmin(AMELIE)
      const detailId = await seedInvoice(page, 'Maison Durand', 1250)
      await createAuthenticatedMember(YANIS)

      await test.step('OBS-SERVER-TIMING-006: detail opens to members, never to visitors', async () => {
        const toYanis = await invoicePage(page, detailId)
        expect(descriptionsOf(entriesOf(toYanis))).toContain('invoices')
        const toVisitor = await asVisitor(playwright, toYanis, `/invoices/${detailId}`)
        expect(toVisitor.status).toBe(200)
        expect(toVisitor.header).toBeUndefined()
      })

      // Boot 3: SOVRIUM_SERVER_TIMING=off
      await startServerWithSchema(ledgerApp, {
        mode: 'spawn',
        freshDatabase: true,
        env: { SOVRIUM_SERVER_TIMING: 'off' },
      })
      await createAuthenticatedAdmin(AMELIE)
      const offId = await seedInvoice(page, 'Maison Durand', 1250)

      await test.step('OBS-SERVER-TIMING-007: off silences the header for everyone', async () => {
        const answer = await invoicePage(page, offId)
        expect(answer.status()).toBe(200)
        expect(headerOf(answer)).toBeUndefined()
      })

      // Boot 4: SOVRIUM_API_SERVER_TIMING=on (read at start, so a spawned boot)
      await test.step('OBS-SERVER-TIMING-010: an API answer to a caller signed in by a valid session or API key carries queue, db and total; a visitor’s, or one whose credential signs nobody in, carries none', async () => {
        await startServerWithSchema(ledgerWithKeysApp, {
          mode: 'spawn',
          freshDatabase: true,
          env: { SOVRIUM_API_SERVER_TIMING: 'on' },
        })
        await createAuthenticatedAdmin(AMELIE)
        const apiId = await seedInvoice(page, 'Maison Durand', 1250)
        const { key } = await createApiKey({ name: 'accounting-export' })
        const invoicePath = `/api/tables/invoices/records/${apiId}`
        const toAmelie = await page.request.get(invoicePath)
        const toExport = await asVisitor(playwright, toAmelie, invoicePath, { 'x-api-key': key })
        expect(toAmelie.status()).toBe(200)
        expectPhases(entriesOf(toAmelie), ['total', 'queue', 'db'])
        expect(toExport.status).toBe(200)
        expectPhases(timingsOf(toExport.header), ['total', 'queue', 'db'])
        const toVisitor = await asVisitor(playwright, toAmelie, invoicePath)
        expect(toVisitor.status).toBe(200)
        expect(toVisitor.body).toContain('Maison Durand')
        expect(toVisitor.header).toBeUndefined()
        const withMadeUpCookie = await asVisitor(playwright, toAmelie, invoicePath, {
          Cookie: 'better-auth.session_token=ledger-made-up-session',
        })
        const withMadeUpBearer = await asVisitor(playwright, toAmelie, invoicePath, {
          Authorization: 'Bearer ledger-made-up-token',
        })
        expect(withMadeUpCookie.header).toBeUndefined()
        expect(withMadeUpBearer.header).toBeUndefined()
      })

      // Boot 5: a value the engine does not know
      await test.step('OBS-SERVER-TIMING-008: an unknown value stops the start', async () => {
        const refusal = await startServerWithSchema(ledgerApp, {
          mode: 'spawn',
          freshDatabase: true,
          env: { SOVRIUM_SERVER_TIMING: 'verbose' },
        }).then(
          () => undefined,
          (error: unknown) => (error instanceof Error ? error.message : String(error))
        )
        expect(refusal).toContain('SOVRIUM_SERVER_TIMING')
        expect(refusal).toContain('phases')
      })
    }
  )
})
