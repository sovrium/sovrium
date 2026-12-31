/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { SqliteTestManager } from '@/specs/fixtures/database'
import { TEST_INTERNAL_SCHEDULER_TOKEN } from '@/specs/fixtures/test-constants'
import { expectTokenBound, expectTokenNotBound } from '@/specs/fixtures/token-contract'
import { DB_ENGINES } from '@/specs/helpers/db-engines'
import { signingApp } from '@/specs/signatures/_signing-app'
import type { ExecuteQueryFn } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures/types'
import type { APIResponse, Locator, Page } from '@playwright/test'

/**
 * E2E specs for the `signature-pad` component and the `signature` field
 *
 * User Story: US-PAGES-FORM-CONTROLS-SIGNATURE-PAD
 * Sources: src/domain/models/app/pages/components/component-types/form-controls/signature-pad.ts,
 *          src/domain/models/app/tables/fields/field-types/media/signature-field.ts
 *
 * A quote approval page: the client reads the statement and signs. What is
 * asserted is the STORED value — image key, signer, instant, method and the
 * statement as it read — read back through the records API, because a pad that
 * draws beautifully and stores nothing is the failure this type exists to
 * prevent. Quote 100 is seeded unsigned, quote 101 already signed.
 */

const QUOTES_SEED = [
  "INSERT INTO quotes (id, client, total, client_signature) VALUES (100, 'Atelier Rousseau', '4 120 €', NULL)",
  `INSERT INTO quotes (id, client, total, client_signature) VALUES (101, 'Maison Lefort', '980 €', '{"image":"signatures/quote-101.png","signerName":"Hélène Lefort","signedAt":"2026-09-30T14:05:00.000Z","statement":"I approve the quote of 980 €.","method":"typed"}')`,
]

const quotesApp = {
  name: 'quote-approvals',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'quotes',
      fields: [
        { id: 1, name: 'client', type: 'single-line-text' as const },
        { id: 2, name: 'total', type: 'single-line-text' as const },
        { id: 3, name: 'client_signature', type: 'signature' as const },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
      },
    },
  ],
  pages: [
    {
      name: 'approve',
      path: '/quotes/:id/approve',
      meta: { lang: 'en-GB', title: 'Approve quote', description: 'Sign the quote' },
      dataSource: { table: 'quotes', mode: 'single' as const, param: 'id' },
      components: [
        {
          type: 'signature-pad',
          field: 'client_signature',
          statement: 'I approve the quote of $record.total for $record.client.',
          props: { 'aria-label': 'Client signature' },
        },
      ],
    },
  ],
} as const

/** Draw a short stroke across the signing well. */
const drawStroke = async (page: Page): Promise<void> => {
  const well = page.locator('[data-signature-well]')
  const box = await well.boundingBox()
  if (box === null) throw new Error('signing well not drawn')
  await page.mouse.move(box.x + 20, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2, box.y + 20, { steps: 8 })
  await page.mouse.move(box.x + box.width - 20, box.y + box.height - 20, { steps: 8 })
  await page.mouse.up()
}

interface StoredSignature {
  readonly image: string
  readonly signerName: string
  readonly signedAt: string
  readonly statement: string
  readonly method: 'drawn' | 'typed'
}

const readSignature = async (page: Page, id: number): Promise<StoredSignature | null> => {
  const response = await page.request.get(`/api/tables/quotes/records/${id}`)
  const body = (await response.json()) as { fields: { client_signature?: StoredSignature | null } }
  return body.fields.client_signature ?? null
}

/** Sign is the pad's one primary button. */
const PRIMARY_TOKENS = ['--color-primary', '--primary'] as const

/** The horizontal extent of a laid-out part. */
const extentOf = async (
  part: Locator
): Promise<{ readonly left: number; readonly right: number }> => {
  const box = await part.boundingBox()
  expect(box, 'the part is laid out').not.toBeNull()
  return { left: box!.x, right: box!.x + box!.width }
}

/** A signature image, as the pad would upload it: a 1x1 PNG. */
const SIGNATURE_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64'
)

/** The stored cell, parsed: JSONB on PostgreSQL, JSON text on SQLite. */
const storedCell = (value: unknown): Record<string, unknown> | null =>
  value === null || value === undefined
    ? null
    : ((typeof value === 'string' ? JSON.parse(value) : value) as Record<string, unknown>)

/**
 * The quote desk with its signature images in a bucket of their own,
 * `signatures`, beside the `contracts` bucket its other files go to. The office
 * (an admin) may purge a quote.
 */
const signedQuotesApp = {
  name: 'quote-approvals',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  buckets: [{ name: 'signatures' }, { name: 'contracts' }],
  tables: [
    {
      id: 1,
      name: 'quotes',
      fields: [
        { id: 1, name: 'client', type: 'single-line-text' as const },
        { id: 2, name: 'total', type: 'single-line-text' as const },
        { id: 3, name: 'client_signature', type: 'signature' as const, bucket: 'signatures' },
      ],
      permissions: {
        read: 'authenticated' as const,
        update: 'authenticated' as const,
        delete: ['admin'] as readonly string[],
      },
    },
  ],
  pages: quotesApp.pages,
} as const

/** Unsigned quotes 100 and 102, and quote 101 Hélène Lefort already signed. */
const SIGNED_QUOTES_SEED = [
  "INSERT INTO quotes (id, client, total, client_signature) VALUES (100, 'Atelier Rousseau', '4 120 €', NULL), (102, 'Garage Rousseau', '1 260 €', NULL)",
  `INSERT INTO quotes (id, client, total, client_signature) VALUES (101, 'Maison Lefort', '980 €', '{"image":"signatures/quote-101.png","signerName":"Hélène Lefort","signedAt":"2026-09-30T14:05:00.000Z","statement":"I approve the quote of 980 €.","method":"typed"}')`,
]

/** Upload a signature image into `bucket` as the signed-in person; returns its key. */
const uploadSignatureImage = async (page: Page, bucket: string, name: string): Promise<string> => {
  const upload = await page.request.post(`/api/buckets/${bucket}/files`, {
    multipart: { file: { name, mimeType: 'image/png', buffer: SIGNATURE_PNG } },
  })
  expect(upload.status(), await upload.text()).toBe(201)
  return ((await upload.json()) as { readonly key: string }).key
}

/** Claude Rousseau's signature of quote 100, its image at `image`. */
const rousseauSignature = (image: string) => ({
  image,
  signerName: 'Claude Rousseau',
  statement: 'I approve the quote of 4 120 € for Atelier Rousseau.',
  method: 'drawn',
})

/** Write `value` into quote `id`'s signature through the single update. */
const writeSignature = (page: Page, id: number, value: unknown) =>
  page.request.patch(`/api/tables/quotes/records/${id}`, { data: { client_signature: value } })

/** The statement the approve page shows for quote 100. */
const ROUSSEAU_STATEMENT = 'I approve the quote of 4 120 € for Atelier Rousseau.'

/** The SHA-256 of a statement, as the page hands it to its pad. */
const digestOf = (statement: string): string =>
  new Bun.CryptoHasher('sha256').update(statement).digest('hex')

/**
 * Sign quote `id` through the field's signing route, as the approve page's pad
 * does: the drawing as PNG bytes, the consent, the page and the digest of the
 * statement shown. `parts` overrides or adds multipart fields.
 */
type SigningPart = string | { name: string; mimeType: string; buffer: Buffer }

const signQuote = (
  page: Page,
  id: number,
  parts: Readonly<Record<string, SigningPart>> = {},
  statement = ROUSSEAU_STATEMENT
) =>
  page.request.post(`/api/tables/quotes/records/${id}/signatures/client_signature`, {
    multipart: {
      consent: 'true',
      method: 'drawn',
      page: 'approve',
      statementDigest: digestOf(statement),
      image: { name: 'signature.png', mimeType: 'image/png', buffer: SIGNATURE_PNG },
      ...parts,
    },
  })

/** What signing quote 100 from a page answers: its status and its body. */
const answerTo = async (page: Page, from: string, statement: string) => {
  const answer = await signQuote(page, 100, { page: from }, statement)
  return { status: answer.status(), body: await answer.json() }
}

/** The stored signature cell of quote `id`, read as the system. */
const storedSignature = async (executeQuery: ExecuteQueryFn, id: number) =>
  storedCell(
    (await executeQuery(`SELECT client_signature FROM quotes WHERE id = ${id}`)).rows[0]
      ?.client_signature
  )

/** Store, as the system, a signature naming `image` in each of quotes `ids`. */
const storeSignatureNaming = async (
  executeQuery: ExecuteQueryFn,
  ids: readonly number[],
  image: string
): Promise<void> => {
  const value = JSON.stringify({
    ...rousseauSignature(image),
    signedAt: '2026-11-02T09:00:00.000Z',
  })
  for (const id of ids) {
    await executeQuery(`UPDATE quotes SET client_signature = '${value}' WHERE id = ${id}`)
  }
}

/** The write was refused as a validation failure naming the signature field. */
const expectSignatureRefused = async (response: APIResponse): Promise<void> => {
  expect(response.status(), await response.text()).toBe(400)
  const body = (await response.json()) as { readonly code: string; readonly message: string }
  expect(body.code).toBe('VALIDATION_ERROR')
  expect(body.message).toContain('client_signature')
}

/**
 * The quote desk deciding on the table which quotes are signed, and by whom: a
 * draft or a withdrawn one by nobody, any other by the client it is written to.
 */
const quotesSignedByTheirClient = {
  ...quotesApp,
  tables: [
    {
      ...quotesApp.tables[0],
      fields: [
        ...quotesApp.tables[0].fields,
        {
          id: 4,
          name: 'status',
          type: 'single-select' as const,
          options: ['draft', 'sent', 'withdrawn'],
        },
        { id: 5, name: 'client_email', type: 'email' as const },
      ],
      rules: [
        {
          name: 'signed-once-sent',
          kind: 'lock' as const,
          when: { field: 'status', operator: 'in' as const, value: ['draft', 'withdrawn'] },
          fields: ['client_signature'],
          message: 'This quote is not open for signature.',
        },
      ],
      rowLevelPermissions: {
        write: {
          when: { field: 'client_email', operator: 'eq' as const, value: '$currentUser.email' },
        },
      },
    },
  ],
}

const CLAUDE = 'claude@rousseau.example'
const HELENE = 'helene@lefort.example'

/** 031: on the quote desk above, which quotes Claude signs, then Hélène. */
const expectSignedWhereTheTableSays = async ({
  createAuthenticatedUser,
  signOut,
  executeQuery,
  page,
}: Pick<ServerFixtures, 'createAuthenticatedUser' | 'signOut' | 'executeQuery'> & {
  readonly page: Page
}): Promise<void> => {
  // GIVEN: Claude's quotes, draft, withdrawn and sent, and one sent to Hélène
  await executeQuery(
    'INSERT INTO quotes (id, client, total, status, client_email) VALUES ' +
      `(200, 'Rousseau', '100 €', 'draft', '${CLAUDE}'), ` +
      `(201, 'Rousseau', '100 €', 'withdrawn', '${CLAUDE}'), ` +
      `(202, 'Rousseau', '100 €', 'sent', '${CLAUDE}'), ` +
      `(203, 'Rousseau', '100 €', 'sent', '${HELENE}')`
  )
  const sign = (id: number) => signQuote(page, id, {}, 'I approve the quote of 100 € for Rousseau.')

  // WHEN: Claude, who opens the page of each, signs them
  await createAuthenticatedUser({ email: CLAUDE, name: 'Claude Rousseau' })
  for (const id of [200, 201, 202, 203]) {
    expect((await page.request.get(`/quotes/${id}/approve`)).status(), `page of ${id}`).toBe(200)
  }

  // THEN: the closed ones are refused in the words of the rule, and nothing is stored
  for (const id of [200, 201]) {
    const refused = await sign(id)
    expect(refused.status(), await refused.text()).toBe(400)
    expect(await refused.text()).toContain('This quote is not open for signature.')
    expect(await storedSignature(executeQuery, id), `quote ${id}`).toBeNull()
  }

  // THEN: Hélène's is not his to sign, and his own is signed once sent
  expect((await sign(203)).status(), 'the quote of another client').toBe(404)
  expect(await storedSignature(executeQuery, 203)).toBeNull()
  const signed = await sign(202)
  expect(signed.status(), await signed.text()).toBe(201)
  expect((await storedSignature(executeQuery, 202))?.['signerName']).toBe('Claude Rousseau')

  // WHEN: Hélène signs hers
  await signOut()
  await createAuthenticatedUser({ email: HELENE, name: 'Hélène Lefort' })

  // THEN: it is stored under her name
  const hers = await sign(203)
  expect(hers.status(), await hers.text()).toBe(201)
  expect((await storedSignature(executeQuery, 203))?.['signerName']).toBe('Hélène Lefort')
}

/** A quotes app seeded from files: one table, reference and signature. */
const SEEDED_QUOTES_CONFIG = `name: seeded-quotes
tables:
  - id: 1
    name: quotes
    fields:
      - id: 1
        name: reference
        type: single-line-text
      - id: 2
        name: client_signature
        type: signature
`

/** The seed file of quote Q-018, signed in the old shape a migration carries over. */
const SEEDED_QUOTE = `records:
  - key: q018
    fields:
      reference: Q-018
      client_signature:
        image: signatures/q-018-lefort.png
        signerName: Hélène Lefort
        signedAt: '2026-09-30T14:05:00.000Z'
        statement: I approve the quote of 980 €.
        method: typed
`

/** A pad on the quote desk's signature field, asking to sign `statement`. */
const quotePad = (statement: string) => ({
  type: 'signature-pad' as const,
  field: 'client_signature',
  statement,
})

/** The rows of `quotes` whose client is the record around them. */
const QUOTES_OF_CLIENT = {
  table: 'quotes',
  filter: [{ field: 'client_id', operator: 'eq' as const, value: '$record.id' }],
}

/** The rows of `quotes` a partner brought, the partner being the record around them. */
const QUOTES_OF_PARTNER = {
  table: 'quotes',
  filter: [{ field: 'partner_id', operator: 'eq' as const, value: '$record.id' }],
}

const ONE_QUOTE = { table: 'quotes', mode: 'single' as const, param: 'id' }
const WHEN_SENT = { record: { field: 'status', eq: 'sent' } }

/**
 * The quote desk with everything a page can say about which record a pad is
 * for: a quote has a status, an owner and a client, an order carries a
 * signature field of the same name, and each page puts a pad in one place.
 */
const signingDeskApp = {
  ...signedQuotesApp,
  tables: [
    {
      ...signedQuotesApp.tables[0],
      fields: [
        ...signedQuotesApp.tables[0].fields,
        { id: 4, name: 'status', type: 'single-line-text' as const },
        { id: 5, name: 'owner', type: 'single-line-text' as const },
        { id: 6, name: 'client_id', type: 'integer' as const },
        { id: 7, name: 'slug', type: 'single-line-text' as const },
        { id: 8, name: 'legs', type: 'json' as const },
        { id: 9, name: 'margin', type: 'single-line-text' as const },
        { id: 10, name: 'partner_id', type: 'integer' as const },
        { id: 11, name: 'due', type: 'date' as const },
        { id: 12, name: 'express', type: 'checkbox' as const },
        { id: 13, name: 'extras', type: 'multi-select' as const, options: ['Frame', 'Delivery'] },
        {
          ...{ id: 14, name: 'contact', type: 'relationship' as const, relatedTable: 'clients' },
          ...{ relationType: 'many-to-one' as const, displayField: 'name' },
        },
        {
          ...{ id: 15, name: 'contact_name', type: 'lookup' as const },
          ...{ relationshipField: 'contact', relatedField: 'name' },
        },
      ],
      permissions: {
        ...signedQuotesApp.tables[0].permissions,
        fields: [{ field: 'margin', read: ['admin'], write: ['admin'] }],
      },
      views: [
        {
          id: 'sent_quotes',
          name: 'Sent quotes',
          filters: { and: [{ field: 'status', operator: 'equals', value: 'sent' }] },
          permissions: { read: 'authenticated' as const },
        },
      ],
    },
    {
      id: 2,
      name: 'clients',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'status', type: 'single-line-text' as const },
      ],
      permissions: { read: 'authenticated' as const, update: 'authenticated' as const },
    },
    {
      id: 3,
      name: 'orders',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const },
        { id: 2, name: 'client_signature', type: 'signature' as const, bucket: 'signatures' },
      ],
      permissions: { read: 'authenticated' as const, update: 'authenticated' as const },
    },
    {
      id: 4,
      name: 'partners',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
      permissions: { read: ['admin'], update: ['admin'] },
    },
  ],
  components: [
    { name: 'signing-corner', type: 'container', children: [quotePad('Signed in the template.')] },
  ],
  pages: [
    ...signedQuotesApp.pages,
    {
      name: 'office',
      path: '/office/quotes/:id',
      access: ['admin'],
      dataSource: ONE_QUOTE,
      components: [quotePad('Seen by the office.')],
    },
    // Blocks a quote is shown only once it is sent, each withheld another way.
    {
      name: 'sent-block',
      path: '/sent/block/:id',
      dataSource: ONE_QUOTE,
      components: [{ ...quotePad('I accept the quote sent to me.'), visibility: WHEN_SENT }],
    },
    {
      name: 'sent-section',
      path: '/sent/section/:id',
      dataSource: ONE_QUOTE,
      components: [
        {
          type: 'container',
          visibility: WHEN_SENT,
          children: [{ type: 'card', children: [quotePad('I accept the quote sent to me.')] }],
        },
      ],
    },
    {
      name: 'sent-dialog',
      path: '/sent/dialog/:id',
      dataSource: ONE_QUOTE,
      components: [
        {
          type: 'button',
          label: 'Sign the quote',
          visibility: WHEN_SENT,
          action: { action: 'openDialog', component: 'sign-quote' },
        },
        {
          type: 'dialog',
          title: 'Your signature',
          props: { id: 'sign-quote' },
          children: [quotePad('I accept the quote sent to me.')],
        },
      ],
    },
    // Blocks for the records a binding serves.
    {
      name: 'order',
      path: '/orders/:id',
      dataSource: { table: 'orders', mode: 'single' as const, param: 'id' },
      components: [quotePad('I accept the order.')],
    },
    {
      name: 'sent-list',
      path: '/sent/list',
      components: [
        {
          type: 'container',
          dataSource: {
            table: 'quotes',
            filter: [{ field: 'status', operator: 'eq' as const, value: 'sent' }],
          },
          children: [quotePad('I accept this sent quote.')],
        },
      ],
    },
    {
      name: 'sent-view',
      path: '/sent/view',
      components: [
        {
          type: 'list',
          dataSource: { table: 'quotes', view: 'sent_quotes' },
          children: [quotePad('I accept this sent quote.')],
        },
      ],
    },
    {
      name: 'sent-collection',
      path: '/sent/quotes/:slug',
      collection: {
        table: 'quotes',
        slugField: 'slug',
        filter: [{ field: 'status', operator: 'eq' as const, value: 'sent' }],
      },
      components: [quotePad('I accept this sent quote.')],
    },
    {
      name: 'my-quotes',
      path: '/my/quotes',
      components: [
        {
          type: 'container',
          dataSource: {
            table: 'quotes',
            filter: [{ field: 'owner', operator: 'eq' as const, value: '$currentUser.email' }],
          },
          children: [quotePad('I accept my quote.')],
        },
      ],
    },
    // Blocks inside a section of another record's page.
    {
      name: 'active-client',
      path: '/clients/active/:id',
      dataSource: { table: 'clients', mode: 'single' as const, param: 'id' },
      components: [
        {
          type: 'container',
          visibility: { record: { field: 'status', eq: 'active' } },
          children: [
            {
              type: 'container',
              dataSource: QUOTES_OF_CLIENT,
              children: [quotePad('I accept this quote of an active client.')],
            },
          ],
        },
      ],
    },
    // The other places a page draws a pad for a record.
    {
      name: 'holders',
      path: '/places/holders/:id',
      dataSource: ONE_QUOTE,
      components: [
        { type: 'card', title: 'Quote', children: [], footer: [quotePad('Signed in the footer.')] },
        {
          type: 'tabs',
          panels: [{ label: 'Quote' }, { label: 'Signature' }],
          children: [
            { type: 'container', children: [] },
            { type: 'container', children: [quotePad('Signed in the tab.')] },
          ],
        },
        { $ref: 'signing-corner' },
      ],
    },
    {
      name: 'quote-section',
      path: '/places/section/:id',
      components: [
        {
          type: 'container',
          children: [
            {
              type: 'container',
              dataSource: ONE_QUOTE,
              children: [quotePad('I approve the quote for $record.client.')],
            },
          ],
        },
      ],
    },
    {
      name: 'paged-list',
      path: '/places/paged',
      components: [
        {
          type: 'list',
          props: { id: 'quotes' },
          dataSource: {
            table: 'quotes',
            sort: [{ field: 'client', direction: 'asc' as const }],
            pagination: { pageSize: 1, style: 'numbered' as const },
          },
          children: [quotePad('Signed in the list.')],
        },
      ],
    },
    {
      name: 'address-list',
      path: '/places/clients/:client/quotes',
      components: [
        {
          type: 'container',
          dataSource: {
            table: 'quotes',
            filter: [{ field: 'client_id', operator: 'eq' as const, value: '$param.client' }],
          },
          children: [quotePad('Signed among the quotes of the address.')],
        },
      ],
    },
    {
      name: 'client-quotes',
      path: '/places/clients/:id',
      dataSource: { table: 'clients', mode: 'single' as const, param: 'id' },
      components: [
        {
          type: 'container',
          dataSource: QUOTES_OF_CLIENT,
          children: [quotePad('Signed on the page of the client.')],
        },
      ],
    },
    {
      name: 'quotes-by-client',
      path: '/places/by-client',
      components: [
        {
          type: 'container',
          dataSource: { table: 'clients' },
          children: [
            {
              type: 'container',
              dataSource: QUOTES_OF_CLIENT,
              children: [quotePad('Signed in the rows of the client.')],
            },
          ],
        },
      ],
    },
    {
      name: 'quote-of-client',
      path: '/places/one-by-client',
      components: [
        {
          type: 'container',
          dataSource: { table: 'clients' },
          children: [
            {
              type: 'container',
              dataSource: { ...QUOTES_OF_CLIENT, mode: 'single' as const },
              children: [quotePad('Signed in the row of the client.')],
            },
          ],
        },
      ],
    },
    // One block where outgoing mail is set up, the other where it is not.
    {
      name: 'mail-or-post',
      path: '/mail-or-post/:id',
      dataSource: ONE_QUOTE,
      components: [
        { ...quotePad('Send my copy by mail.'), visibility: { runtime: 'email' } },
        { ...quotePad('Send my copy by post.'), visibility: { unlessRuntime: 'email' } },
      ],
    },
    // Blocks a page draws for no record at all.
    {
      name: 'quote-legs',
      path: '/nowhere/legs/:id',
      dataSource: ONE_QUOTE,
      components: [
        {
          type: 'container',
          repeat: { record: 'legs', as: 'leg' },
          children: [quotePad('I accept this leg.')],
        },
      ],
    },
    {
      name: 'quote-drawer',
      path: '/nowhere/drawer',
      components: [
        { type: 'table', dataSource: { table: 'quotes' }, columns: [{ field: 'client' }] },
        {
          type: 'sheet',
          id: 'quote-sheet',
          dataSource: { table: 'quotes' },
          children: [quotePad('I accept from the drawer.')],
        },
      ],
    },
    { name: 'terms', path: '/nowhere/terms', components: [quotePad('I accept the terms.')] },
    // Sections made from the partners, whom the office alone reads.
    {
      name: 'by-partner',
      path: '/partners/quotes',
      components: [
        {
          type: 'container',
          dataSource: { table: 'partners' },
          children: [
            {
              type: 'container',
              dataSource: QUOTES_OF_PARTNER,
              children: [quotePad('Signed among the quotes of a partner.')],
            },
          ],
        },
        {
          type: 'container',
          dataSource: {
            table: 'quotes',
            sort: [{ field: 'client', direction: 'asc' as const }],
          },
          children: [quotePad('Signed among all the quotes.')],
        },
      ],
    },
    {
      name: 'one-partner',
      path: '/partners/:id/section',
      components: [
        {
          type: 'container',
          dataSource: { table: 'partners', mode: 'single' as const, param: 'id' },
          children: [
            {
              type: 'container',
              dataSource: QUOTES_OF_PARTNER,
              children: [quotePad('Signed in the section of a partner.')],
            },
          ],
        },
      ],
    },
    {
      name: 'no-margin',
      path: '/office/margin/:id',
      dataSource: ONE_QUOTE,
      components: [
        {
          ...quotePad('Signed where there is no margin.'),
          visibility: { record: { field: 'margin', isEmpty: true } },
        },
      ],
    },
    // Pages served for some records only: a partner to the office, a client while he is active.
    {
      name: 'partner',
      path: '/partners/:id',
      dataSource: { table: 'partners', mode: 'single' as const, param: 'id' },
      components: [
        {
          type: 'container',
          dataSource: QUOTES_OF_PARTNER,
          children: [quotePad('Signed on the page of a partner.')],
        },
      ],
    },
    {
      name: 'served-client',
      path: '/served/clients/:id',
      dataSource: {
        ...{ table: 'clients', mode: 'single' as const, param: 'id' },
        filter: [{ field: 'status', operator: 'eq' as const, value: 'active' }],
      },
      components: [
        {
          type: 'container',
          dataSource: QUOTES_OF_CLIENT,
          children: [quotePad('Signed on the page of an active client.')],
        },
      ],
    },
    // Statements printing fields of the quote.
    {
      name: 'margin-read',
      path: '/statement/margin/:id',
      dataSource: ONE_QUOTE,
      components: [quotePad('I accept the quote, margin $record.margin.')],
    },
    {
      name: 'margin-or-total',
      path: '/statement/margin-or-total/:id',
      dataSource: ONE_QUOTE,
      components: [quotePad('I accept $record.margin|$record.total.')],
    },
    {
      name: 'every-kind',
      path: '/statement/every-kind/:id',
      dataSource: ONE_QUOTE,
      components: [
        quotePad('I accept, due $record.due.'),
        quotePad('I accept, express $record.express.'),
        quotePad('I accept, with $record.extras.'),
        quotePad('I accept, seen with $record.contact_name.'),
      ],
    },
  ],
} as const

/** Quotes 100 (sent) and 102 (still a draft), each of its own client, and an order. */
const SIGNING_DESK_SEED = [
  "INSERT INTO clients (id, name, status) VALUES (100, 'Rousseau', 'active'), (102, 'Garage Rousseau', 'closed')",
  "INSERT INTO partners (id, name) VALUES (100, 'Menuiserie du Nord')",
  `INSERT INTO quotes (id, client, total, status, owner, client_id, partner_id, slug, legs, margin) VALUES
    (100, 'Atelier Rousseau', '4 120 €', 'sent', 'claude@rousseau.example', 100, 100, 'atelier', '[{"city":"Lyon"}]', '18 %'),
    (102, 'Garage Rousseau', '1 260 €', 'draft', 'paul@rousseau.example', 102, NULL, 'garage', '[{"city":"Nantes"}]', '12 %')`,
  "INSERT INTO orders (id, reference) VALUES (100, 'O-100')",
]

/** How many drawings the signatures bucket holds. */
const drawingsKept = async (executeQuery: ExecuteQueryFn, engine: string): Promise<number> =>
  (
    await executeQuery(
      `SELECT key FROM ${engine === 'postgres' ? 'system.file_storage_metadata' : 'system_file_storage_metadata'} WHERE bucket = 'signatures'`
    )
  ).rows.length

interface DrawnPad {
  readonly table?: string
  readonly recordId?: number | string
  readonly page: string
  readonly statement: string
}

/** The pads `html` carries, those an overlay holds until it opens included. */
const padsIn = (html: string): readonly DrawnPad[] =>
  [...html.matchAll(/data-island="([^"]*)"[^>]*? data-island-props="([^"]*)"/g)].flatMap(
    ([, island, escaped]) => {
      const props = JSON.parse(
        (escaped ?? '')
          .replaceAll('&quot;', '"')
          .replaceAll('&#x27;', "'")
          .replaceAll('&lt;', '<')
          .replaceAll('&gt;', '>')
          .replaceAll('&amp;', '&')
      ) as DrawnPad & { readonly childrenHtml?: string }
      return island === 'signature-pad' ? [props] : padsIn(props.childrenHtml ?? '')
    }
  )

/** The pads the page at `path` draws for the signed-in person, as its document carries them. */
const padsDrawnAt = async (page: Page, path: string): Promise<readonly DrawnPad[]> => {
  const response = await page.request.get(path)
  expect(response.status(), path).toBe(200)
  return padsIn(await response.text())
}

/** Quote `id` is not signable from `from`: the answer of a statement that changed, nothing kept. */
const expectNotOffered = async (
  { page, executeQuery }: { readonly page: Page; readonly executeQuery: ExecuteQueryFn },
  engine: string,
  signature: { readonly id: number; readonly from: string; readonly statement: string }
): Promise<void> => {
  const where = `${signature.from}, quote ${signature.id}, on ${engine}`
  const kept = await drawingsKept(executeQuery, engine)
  const refused = await signQuote(page, signature.id, { page: signature.from }, signature.statement)
  expect(refused.status(), `${where}: ${await refused.text()}`).toBe(409)
  expect(await refused.json(), where).toMatchObject({ code: 'STATEMENT_CHANGED' })
  expect(await storedSignature(executeQuery, signature.id), where).toBeNull()
  expect(await drawingsKept(executeQuery, engine), where).toBe(kept)
}

/** Quote `id` is signed from `from` with `statement`; the quote is then left unsigned again. */
const expectSignedFrom = async (
  { page, executeQuery }: { readonly page: Page; readonly executeQuery: ExecuteQueryFn },
  engine: string,
  signature: { readonly id: number; readonly from: string; readonly statement: string }
): Promise<void> => {
  const where = `${signature.from}, quote ${signature.id}, on ${engine}`
  const signed = await signQuote(page, signature.id, { page: signature.from }, signature.statement)
  expect(signed.status(), `${where}: ${await signed.text()}`).toBe(201)
  expect((await storedSignature(executeQuery, signature.id))?.['statement'], where).toBe(
    signature.statement
  )
  await executeQuery(`UPDATE quotes SET client_signature = NULL WHERE id = ${signature.id}`)
}

/** The office, who reads what Claude may not. */
const OFFICE = 'office@rousseau.example'

/** Claude's password and the office's, where they sign in a second time. */
const CLAUDE_PASSWORD = 'Rousseau-2026-quotes'

/** Every place the desk's pages draw a pad for a quote, with the quotes drawn there for Claude. */
const PLACES: readonly (readonly [path: string, quotes: readonly number[]])[] = [
  ['/sent/block/100', [100]],
  ['/sent/section/100', [100]],
  ['/sent/dialog/100', [100]],
  ['/sent/list', [100]],
  ['/sent/view', [100]],
  ['/sent/quotes/atelier', [100]],
  ['/my/quotes', [100]],
  ['/clients/active/100', [100]],
  ['/places/holders/100', [100, 100, 100]],
  ['/places/section/100', [100]],
  ['/places/paged', [100]],
  ['/places/paged?quotes.page=2', [102]],
  ['/places/clients/102/quotes', [102]],
  ['/places/clients/102', [102]],
  ['/places/by-client', [100, 102]],
  ['/places/one-by-client', [100, 102]],
]

test.describe('US-PAGES-FORM-CONTROLS-SIGNATURE-PAD: Signature pad', () => {
  test(
    'APP-PAGES-SIGNATURE-001: should store a drawn signature with its image, signer, instant and the statement as it read',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, page }) => {
      // GIVEN: an unsigned quote and its client signed in
      await startServerWithSchema(quotesApp)
      for (const statement of QUOTES_SEED) await executeQuery(statement)
      await createAuthenticatedUser({ email: 'claude@rousseau.example', name: 'Claude Rousseau' })
      await page.goto('/quotes/100/approve')

      // THEN: the statement is read above the well, resolved for this quote
      await expect(
        page.getByText('I approve the quote of 4 120 € for Atelier Rousseau.')
      ).toBeVisible()

      // WHEN: the client draws in the well and confirms
      await drawStroke(page)
      await page.getByRole('button', { name: 'Sign' }).click()

      // THEN: the record holds a drawn signature naming the signer and the statement
      await expect.poll(async () => (await readSignature(page, 100))?.method).toBe('drawn')
      const stored = await readSignature(page, 100)
      expect(stored?.signerName).toBe('Claude Rousseau')
      expect(stored?.statement).toBe('I approve the quote of 4 120 € for Atelier Rousseau.')
      expect(stored?.image).toMatch(/\.png$/)
      expect(Number.isNaN(Date.parse(stored?.signedAt ?? ''))).toBe(false)
    }
  )

  test(
    'APP-PAGES-SIGNATURE-002: should accept a typed full name as the signature for a reader who cannot draw',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, page }) => {
      // GIVEN: the unsigned quote
      await startServerWithSchema(quotesApp)
      for (const statement of QUOTES_SEED) await executeQuery(statement)
      await createAuthenticatedUser({ email: 'claude@rousseau.example', name: 'Claude Rousseau' })
      await page.goto('/quotes/100/approve')

      // WHEN: the client chooses to type, writes their name and signs
      await page.getByRole('button', { name: 'Type your name instead' }).click()
      await page.getByLabel('Full name').fill('Claude Rousseau')
      await page.getByRole('button', { name: 'Sign' }).click()

      // THEN: a typed signature is stored
      await expect.poll(async () => (await readSignature(page, 100))?.method).toBe('typed')
    }
  )

  test(
    'APP-PAGES-SIGNATURE-003: should show a signed field as its reading and draw no well',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, page }) => {
      // GIVEN: the quote Hélène Lefort already signed
      await startServerWithSchema(quotesApp)
      for (const statement of QUOTES_SEED) await executeQuery(statement)
      await createAuthenticatedUser({ email: 'office@lefort.example', name: 'Office' })

      // WHEN: its approval page is opened
      await page.goto('/quotes/101/approve')

      // THEN: the reading names the signer and the date, and no well is offered
      await expect(page.getByText(/Signed by Hélène Lefort on/)).toBeVisible()
      await expect(page.locator('[data-signature-well]')).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Sign' })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-SIGNATURE-004: should refuse an update that would change a signature already stored',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, page }) => {
      // GIVEN: the signed quote and a reader allowed to update quotes
      await startServerWithSchema(quotesApp)
      for (const statement of QUOTES_SEED) await executeQuery(statement)
      await createAuthenticatedUser({ email: 'office@lefort.example', name: 'Office' })

      // WHEN: an update tries to replace the signature
      const response = await page.request.patch('/api/tables/quotes/records/101', {
        data: {
          client_signature: {
            image: 'signatures/forged.png',
            signerName: 'Someone else',
            signedAt: '2026-10-06T09:00:00.000Z',
            statement: 'I approve the quote of 980 €.',
            method: 'typed',
          },
        },
      })

      // THEN: it is refused naming the field, and the stored signature is unchanged
      expect(response.status()).toBe(400)
      expect(await response.text()).toContain('client_signature')
      expect((await readSignature(page, 101))?.signerName).toBe('Hélène Lefort')
    }
  )

  test(
    'APP-PAGES-SIGNATURE-005: should erase the signer’s name and image from her signatures when her account is erased, and keep what she agreed to',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      page,
    }) => {
      // GIVEN: Claude signs quote 100 from its approve page's pad
      await startServerWithSchema(quotesApp)
      for (const statement of QUOTES_SEED) await executeQuery(statement)
      await createAuthenticatedAdmin({ email: 'office@rousseau.example', name: 'Office' })
      const claude = await createAuthenticatedUser({
        email: 'claude@rousseau.example',
        name: 'Claude Rousseau',
      })
      const signed = await signQuote(page, 100)
      expect(signed.status(), await signed.text()).toBe(201)
      const { image: key, signedAt } = (await readSignature(page, 100))!

      // WHEN: her account is erased
      const scheduled = await page.request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { confirm: true },
      })
      expect(scheduled.status()).toBe(202)
      await executeQuery(
        `UPDATE auth.user SET "scheduledErasureAt" = now() - INTERVAL '1 day' WHERE id = '${claude.user.id}'`
      )
      const purged = await page.request.post('/api/account/purge-due', {
        headers: { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN },
      })
      expect(purged.status()).toBe(200)

      // THEN: the signature no longer names her nor points at her image, and keeps what she agreed to
      const rows = await executeQuery(
        'SELECT id, client_signature FROM quotes WHERE id IN (100, 101) ORDER BY id'
      )
      const [hers, other] = (rows.rows as { client_signature: unknown }[]).map((row) =>
        storedCell(row.client_signature)
      )
      expect(hers).toEqual({
        version: 2,
        evidenceId: expect.any(String),
        image: null,
        signerName: '[erased]',
        signedAt,
        statement: 'I approve the quote of 4 120 € for Atelier Rousseau.',
        method: 'drawn',
        identity: { kind: 'account' },
      })

      // AND: her image object is gone
      const catalog = await executeQuery(
        `SELECT COUNT(*)::int AS count FROM system.file_storage_metadata WHERE key = '${key}'`
      )
      expect(catalog.count).toBe(0)

      // AND (control): a signature somebody else gave is untouched
      expect(other?.['signerName']).toBe('Hélène Lefort')
    }
  )

  test(
    'APP-PAGES-SIGNATURE-006: should name the pad, its statement, its well and its actions as parts, draw the actions together at the end with Sign the one primary, and draw a signed field as one outlined item',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, page }) => {
      // GIVEN: the unsigned Rousseau quote and the Lefort quote already signed
      await startServerWithSchema(quotesApp)
      for (const statement of QUOTES_SEED) await executeQuery(statement)
      await createAuthenticatedUser({ email: 'claude@rousseau.example', name: 'Claude Rousseau' })

      // WHEN: the client opens the unsigned quote
      await page.goto('/quotes/100/approve')

      // THEN: the pad keeps its group and names its statement and its well as parts
      const pad = page.locator('[data-slot="signature-pad"]')
      await expect(pad).toHaveAttribute('role', 'group')
      await expect(pad.locator('[data-slot="signature-pad-statement"]')).toHaveText(
        'I approve the quote of 4 120 € for Atelier Rousseau.'
      )
      const well = page.locator('[data-signature-well]')
      await expect(well).toHaveAttribute('data-slot', 'signature-pad-well')
      await expect(well).toHaveAccessibleName('Signing well: draw your signature')

      // AND: its three actions are buttons, in order, packed together at the end of their row
      const actions = pad.locator('[data-slot="signature-pad-actions"]')
      const clear = actions.getByRole('button', { name: 'Clear' })
      const typeInstead = actions.getByRole('button', { name: 'Type your name instead' })
      const sign = actions.getByRole('button', { name: 'Sign' })
      for (const action of [clear, typeInstead, sign]) {
        await expect(action).toHaveAttribute('data-slot', 'button')
      }
      const [row, first, second, third] = await Promise.all([
        extentOf(actions),
        extentOf(clear),
        extentOf(typeInstead),
        extentOf(sign),
      ])
      expect(second.left - first.right).toBeGreaterThanOrEqual(0)
      expect(second.left - first.right).toBeLessThanOrEqual(12)
      expect(third.left - second.right).toBeGreaterThanOrEqual(0)
      expect(third.left - second.right).toBeLessThanOrEqual(12)
      expect(Math.abs(row.right - third.right)).toBeLessThanOrEqual(1)

      // AND: Sign is the one primary button, disabled until there is a stroke
      await expectTokenBound(sign, 'background-color', PRIMARY_TOKENS)
      await expectTokenNotBound(clear, 'background-color', PRIMARY_TOKENS)
      await expectTokenNotBound(typeInstead, 'background-color', PRIMARY_TOKENS)
      await expect(sign).toBeDisabled()
      await drawStroke(page)
      await expect(sign).toBeEnabled()

      // WHEN: the office opens the quote Hélène Lefort already signed
      await page.goto('/quotes/101/approve')

      // THEN: the signed field is one outlined item: a check glyph, who signed and when, and the statement
      const signed = page.locator('[data-slot="signature-pad-signed"]')
      await expect(signed).toHaveAttribute('role', 'status')
      await expect(signed).toHaveAttribute('data-variant', 'outline')
      await expect(signed.locator('[data-slot="item-media"] svg[aria-hidden="true"]')).toHaveCount(
        1
      )
      await expect(signed.locator('[data-slot="item-title"]')).toHaveText(
        /^Signed by Hélène Lefort on /
      )
      await expect(signed.locator('[data-slot="item-description"]')).toHaveText(
        'I approve the quote of 980 €.'
      )
    }
  )

  test(
    'APP-PAGES-SIGNATURE-007: should keep a signature image only where the server stored it, in the field’s bucket, and refuse any image a client names with one answer',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      page,
    }) => {
      // GIVEN: the office has uploaded an image into the signatures bucket
      await startServerWithSchema(signedQuotesApp)
      for (const statement of SIGNED_QUOTES_SEED) await executeQuery(statement)
      await createAuthenticatedAdmin({ email: 'office@rousseau.example', name: 'Office' })
      const officeImage = await uploadSignatureImage(page, 'signatures', 'office-stamp.png')

      // AND: Claude has uploaded one image into the contracts bucket and one into the signatures bucket
      await createAuthenticatedUser({ email: 'claude@rousseau.example', name: 'Claude Rousseau' })
      const contractsImage = await uploadSignatureImage(page, 'contracts', 'signature.png')
      const ownImage = await uploadSignatureImage(page, 'signatures', 'signature.png')

      // WHEN: Claude signs quote 100 with an image nobody uploaded, the office's
      // image, and her own image from the contracts bucket
      const refusals = [
        await writeSignature(page, 100, rousseauSignature('signatures/quote-100.png')),
        await writeSignature(page, 100, rousseauSignature(officeImage)),
        await writeSignature(page, 100, rousseauSignature(contractsImage)),
      ]

      // THEN: each is refused naming the field, with one and the same answer
      for (const refused of refusals) await expectSignatureRefused(refused)
      const answers = await Promise.all(refusals.map((refused) => refused.text()))
      expect(new Set(answers).size).toBe(1)

      // AND: the quote is still unsigned
      expect(await storedSignature(executeQuery, 100)).toBeNull()

      // AND: naming her own upload in the field's bucket is refused the same way
      await expectSignatureRefused(await writeSignature(page, 100, rousseauSignature(ownImage)))
      expect(await storedSignature(executeQuery, 100)).toBeNull()

      // WHEN: she signs through the field's signing route, sending the drawing itself
      const signed = await signQuote(page, 100)

      // THEN: the image the server stored is kept in the field's own bucket
      expect(signed.status(), await signed.text()).toBe(201)
      const stored = String((await storedSignature(executeQuery, 100))?.['image'])
      expect(stored).not.toBe(ownImage)
      expect((await page.request.get(`/api/buckets/signatures/files/${stored}`)).status()).toBe(200)
    }
  )

  test(
    'APP-PAGES-SIGNATURE-008: should refuse a configuration whose signature field names a bucket the app does not declare, naming the table, the field and the bucket',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a quote desk declaring only a contracts bucket, its signature field bound to signatures
      const undeclared = {
        name: 'quote-approvals',
        buckets: [{ name: 'contracts' }],
        tables: [
          {
            id: 1,
            name: 'quotes',
            fields: [
              { id: 1, name: 'client', type: 'single-line-text' as const },
              { id: 2, name: 'client_signature', type: 'signature' as const, bucket: 'signatures' },
            ],
          },
        ],
      } as const

      // WHEN: it is booted
      // THEN: the boot is refused with the message an attachment field bound to an undeclared bucket gets
      await expect(startServerWithSchema(undeclared)).rejects.toThrow(
        "Table 'quotes' field 'client_signature' references undefined bucket 'signatures'. Valid buckets: contracts"
      )
    }
  )

  test(
    'APP-PAGES-SIGNATURE-009: should stamp a signature with the server’s time of the write, whatever instant the request carries',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, page }) => {
      // GIVEN: Claude, signed in, on the unsigned quote 100
      await startServerWithSchema(signedQuotesApp)
      for (const statement of SIGNED_QUOTES_SEED) await executeQuery(statement)
      await createAuthenticatedUser({ email: 'claude@rousseau.example', name: 'Claude Rousseau' })

      // WHEN: she signs quote 100 with a request dated the 5th of January
      const sentAt = Date.now()
      const signed = await signQuote(page, 100, { signedAt: '2026-01-05T08:00:00.000Z' })
      const answeredAt = Date.now()
      expect(signed.status(), await signed.text()).toBe(201)

      // THEN: the stored instant is the moment the write was made, not the date she sent
      const stored = await readSignature(page, 100)
      expect(stored?.signedAt).not.toBe('2026-01-05T08:00:00.000Z')
      const signedAt = Date.parse(stored?.signedAt ?? '')
      expect(signedAt).toBeGreaterThanOrEqual(sentAt - 2000)
      expect(signedAt).toBeLessThanOrEqual(answeredAt + 2000)
    }
  )

  test(
    'APP-PAGES-SIGNATURE-010: should refuse a signature that lacks its image, its signer, its statement or its method, or carries one of the wrong kind, and store nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, page }) => {
      // GIVEN: Claude has uploaded her signature image
      await startServerWithSchema(signedQuotesApp)
      for (const statement of SIGNED_QUOTES_SEED) await executeQuery(statement)
      await createAuthenticatedUser({ email: 'claude@rousseau.example', name: 'Claude Rousseau' })
      const image = await uploadSignatureImage(page, 'signatures', 'signature.png')
      const { signerName, statement, method } = rousseauSignature(image)

      // WHEN: quote 100 is signed with a bare name, and with values missing a part or carrying a wrong kind
      const malformed: readonly unknown[] = [
        'Claude Rousseau',
        { signerName, statement, method },
        { image, statement, method },
        { image, signerName, method },
        { image, signerName, statement },
        { image, signerName: 42, statement, method },
        { image, signerName, statement, method: 'stamped' },
      ]
      for (const value of malformed) {
        // THEN: each is refused naming the field
        await expectSignatureRefused(await writeSignature(page, 100, value))

        // AND: the quote is still unsigned
        expect(await storedSignature(executeQuery, 100)).toBeNull()
      }

      // WHEN: the signing route is sent no consent, or a drawing without an image or one that is not a PNG
      const withoutConsent = await signQuote(page, 100, { consent: 'false' })
      const withoutImage = await page.request.post(
        '/api/tables/quotes/records/100/signatures/client_signature',
        {
          multipart: {
            consent: 'true',
            method: 'drawn',
            page: 'approve',
            statementDigest: digestOf(ROUSSEAU_STATEMENT),
          },
        }
      )
      const notPng = await signQuote(page, 100, {
        image: { name: 'signature.png', mimeType: 'image/png', buffer: Buffer.from('not a png') },
      })

      // THEN: each is refused with its code, and the quote is still unsigned
      expect(withoutConsent.status()).toBe(400)
      expect((await withoutConsent.json()).code).toBe('CONSENT_REQUIRED')
      for (const refused of [withoutImage, notPng]) {
        expect(refused.status()).toBe(400)
        expect((await refused.json()).code).toBe('IMAGE_INVALID')
      }
      expect(await storedSignature(executeQuery, 100)).toBeNull()

      // WHEN (control): she signs with her consent and the drawing, leaving the rest to the server
      const signed = await signQuote(page, 100)

      // THEN: the signature is stored, its parts authored by the server
      expect(signed.status(), await signed.text()).toBe(201)
      expect(await storedSignature(executeQuery, 100)).toMatchObject({
        version: 2,
        signerName,
        statement,
        method,
      })
    }
  )

  test(
    'APP-PAGES-SIGNATURE-011: should store exactly one signature when several first signatures of the same field arrive at once, and refuse the others as a change to a stored signature',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, page }) => {
      // GIVEN: Claude has the quote open in four tabs
      await startServerWithSchema(signedQuotesApp)
      for (const statement of SIGNED_QUOTES_SEED) await executeQuery(statement)
      await createAuthenticatedUser({ email: 'claude@rousseau.example', name: 'Claude Rousseau' })

      // WHEN: the four tabs sign the unsigned quote 100 at the same moment
      const writes = await Promise.all([1, 2, 3, 4].map(() => signQuote(page, 100)))

      // THEN: exactly one signature is stored
      const statuses = writes.map((write) => write.status())
      expect(statuses.filter((status) => status === 201)).toHaveLength(1)

      // AND: every other one is refused as a change to a stored signature
      for (const write of writes.filter((candidate) => candidate.status() !== 201)) {
        expect(write.status(), await write.text()).toBe(400)
        expect(((await write.json()) as { readonly message: string }).message).toBe(
          'client_signature is already signed and cannot be changed'
        )
      }

      // AND: the stored signature is the one the accepted request was answered with
      const winner = (await writes[statuses.indexOf(201)]!.json()) as { readonly image: string }
      expect((await storedSignature(executeQuery, 100))?.['image']).toBe(winner.image)
    }
  )

  test(
    'APP-PAGES-SIGNATURE-012: should remove a purged record’s signature image from the field’s bucket, and keep an image another record’s signature still names',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      page,
    }) => {
      // GIVEN: quotes 100 and 102 hold signatures naming the one image Claude uploaded into the signatures bucket
      await startServerWithSchema(signedQuotesApp)
      for (const statement of SIGNED_QUOTES_SEED) await executeQuery(statement)
      await createAuthenticatedUser({ email: 'claude@rousseau.example', name: 'Claude Rousseau' })
      const image = await uploadSignatureImage(page, 'signatures', 'signature.png')
      await storeSignatureNaming(executeQuery, [100, 102], image)

      // AND: the office, an admin, is signed in
      await createAuthenticatedAdmin({ email: 'office@rousseau.example', name: 'Office' })
      const imageStatus = async () =>
        (await page.request.get(`/api/buckets/signatures/files/${image}`)).status()
      expect(await imageStatus()).toBe(200)

      // WHEN: the office purges quote 100
      const first = await page.request.delete('/api/tables/quotes/records/100?purge=true')
      expect(first.status(), await first.text()).toBe(200)

      // THEN: the image stays, because quote 102's signature still names it
      expect(await imageStatus()).toBe(200)
      expect((await storedSignature(executeQuery, 102))?.['image']).toBe(image)

      // WHEN: the office purges quote 102 too
      const second = await page.request.delete('/api/tables/quotes/records/102?purge=true')
      expect(second.status(), await second.text()).toBe(200)

      // THEN: no record names the image any more, and it is removed from the signatures bucket
      expect(await imageStatus()).toBe(404)
    }
  )

  test(
    'APP-PAGES-SIGNATURE-013: signing from a pad posts the drawing to the field signing route and stores a server-authored version 2 value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, page }) => {
      // GIVEN: an unsigned quote and its client signed in, watching what the pad posts
      await startServerWithSchema(quotesApp)
      for (const statement of QUOTES_SEED) await executeQuery(statement)
      const { user } = await createAuthenticatedUser({
        email: 'claude@rousseau.example',
        name: 'Claude Rousseau',
      })
      const posted = page.waitForRequest((r) =>
        r.url().endsWith('/api/tables/quotes/records/100/signatures/client_signature')
      )
      await page.goto('/quotes/100/approve')

      // WHEN: the client draws and confirms
      await drawStroke(page)
      await page.getByRole('button', { name: 'Sign' }).click()

      // THEN: the pad posted to the field's signing route, naming the page it was shown on
      expect((await posted).postData()).toContain('approve')

      // THEN: the stored value is version 2, authored by the server, identified by her account
      await expect.poll(async () => (await readSignature(page, 100))?.method).toBe('drawn')
      const stored = (await readSignature(page, 100)) as unknown as Record<string, unknown>
      expect(stored).toMatchObject({
        version: 2,
        statement: 'I approve the quote of 4 120 € for Atelier Rousseau.',
        identity: { kind: 'account', userId: user.id },
      })
    }
  )

  test(
    'APP-PAGES-SIGNATURE-014: a signature whose statement digest matches no pad of the page is refused 409 and nothing is stored',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, page }) => {
      // GIVEN: an unsigned quote and its client signed in
      await startServerWithSchema(quotesApp)
      for (const statement of QUOTES_SEED) await executeQuery(statement)
      await createAuthenticatedUser({ email: 'claude@rousseau.example', name: 'Claude Rousseau' })

      // WHEN: a signature is posted claiming a statement the page never showed (a lower total)
      const digest = new Bun.CryptoHasher('sha256')
        .update('I approve the quote of 1 € for Atelier Rousseau.')
        .digest('hex')
      const answer = await page.request.post(
        '/api/tables/quotes/records/100/signatures/client_signature',
        {
          multipart: {
            consent: 'true',
            method: 'typed',
            typedName: 'Claude Rousseau',
            page: 'approve',
            statementDigest: digest,
          },
        }
      )

      // THEN: it is refused as a changed statement, and the quote stays unsigned
      expect(answer.status()).toBe(409)
      expect((await answer.json()).code).toBe('STATEMENT_CHANGED')
      expect(await readSignature(page, 100)).toBeNull()
    }
  )

  test(
    'APP-PAGES-SIGNATURE-015: the signing route answers 404 to a caller who may not write the field',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, page }) => {
      // GIVEN: a quotes app whose signature field only the admin role may write
      await startServerWithSchema({
        ...quotesApp,
        tables: [
          {
            ...quotesApp.tables[0],
            permissions: {
              ...quotesApp.tables[0].permissions,
              fields: [{ field: 'client_signature', write: ['admin'] }],
            },
          },
        ],
      })
      for (const statement of QUOTES_SEED) await executeQuery(statement)
      await createAuthenticatedUser({ email: 'intern@rousseau.example', name: 'Intern' })
      const digest = new Bun.CryptoHasher('sha256')
        .update('I approve the quote of 4 120 € for Atelier Rousseau.')
        .digest('hex')

      // WHEN: a member signs it through the route
      const answer = await page.request.post(
        '/api/tables/quotes/records/100/signatures/client_signature',
        {
          multipart: {
            consent: 'true',
            method: 'typed',
            typedName: 'Intern',
            page: 'approve',
            statementDigest: digest,
          },
        }
      )

      // THEN: 404, exactly as a record that does not exist, and nothing stored
      const missing = await page.request.post(
        '/api/tables/quotes/records/999/signatures/client_signature',
        {
          multipart: {
            consent: 'true',
            method: 'typed',
            typedName: 'Intern',
            page: 'approve',
            statementDigest: digest,
          },
        }
      )
      expect(answer.status()).toBe(404)
      expect(await answer.text()).toBe(await missing.text())
      expect(
        (await executeQuery('SELECT client_signature FROM quotes WHERE id = 100')).rows[0]
          ?.client_signature ?? null
      ).toBeNull()
    }
  )

  test(
    'APP-PAGES-SIGNATURE-016: the records API refuses any client value for a signature field, even an empty one',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, page }) => {
      // GIVEN: the unsigned Rousseau quote, its client signed in with write access
      await startServerWithSchema(quotesApp)
      for (const statement of QUOTES_SEED) await executeQuery(statement)
      await createAuthenticatedUser({ email: 'claude@rousseau.example', name: 'Claude Rousseau' })
      const value = {
        image: 'signatures/quote-100.png',
        signerName: 'Claude Rousseau',
        signedAt: '2026-11-02T09:00:00.000Z',
        statement: 'I approve the quote of 4 120 € for Atelier Rousseau.',
        method: 'typed',
      }

      // WHEN: a PATCH, a batch update and a create each carry a signature value
      const patched = await page.request.patch('/api/tables/quotes/records/100', {
        data: { fields: { client_signature: value } },
      })
      const batched = await page.request.patch('/api/tables/quotes/records/batch', {
        data: { records: [{ id: 100, fields: { client_signature: value } }] },
      })
      const created = await page.request.post('/api/tables/quotes/records', {
        data: { fields: { client: 'Atelier Neuf', total: '10 €', client_signature: value } },
      })

      // THEN: each is refused 400 naming the field, and the quote stays unsigned
      for (const answer of [patched, batched, created]) {
        expect(answer.status()).toBe(400)
        expect(await answer.text()).toContain('client_signature')
      }
      expect(await readSignature(page, 100)).toBeNull()
    }
  )

  test(
    'APP-PAGES-SIGNATURE-017: a client write to a signing flow output field is refused, whatever the caller role',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, page }) => {
      // GIVEN: the HR contracts app, whose flow writes signed_pdf, proof_pdf and signing_status
      await startServerWithSchema(signingApp())
      await createAuthenticatedAdmin()
      const created = await page.request.post('/api/tables/contracts/records', {
        data: { fields: { title: 'Senior engineer' } },
      })
      const id = (await created.json()).id as number

      // WHEN: an admin writes the status a completed request would write
      const forged = await page.request.patch(`/api/tables/contracts/records/${id}`, {
        data: { fields: { signing_status: 'completed' } },
      })

      // THEN: it is refused naming the field
      expect(forged.status()).toBe(400)
      expect(await forged.text()).toContain('signing_status')
    }
  )

  test(
    'APP-PAGES-SIGNATURE-018: a signature stored before version 2 reads back as client-asserted and is never rewritten',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, page }) => {
      // GIVEN: Hélène Lefort's signature, stored before version 2
      await startServerWithSchema(quotesApp)
      for (const statement of QUOTES_SEED) await executeQuery(statement)
      await createAuthenticatedUser({ email: 'office@lefort.example', name: 'Office' })
      const before = (await executeQuery('SELECT client_signature FROM quotes WHERE id = 101'))
        .rows[0]?.client_signature

      // WHEN: the quote is read
      const read = (await readSignature(page, 101)) as unknown as Record<string, unknown>

      // THEN: the value is labelled client-asserted
      expect(read.provenance).toBe('client-asserted')
      expect(read.version).toBeUndefined()

      // THEN: the stored cell is byte for byte what it was
      const after = (await executeQuery('SELECT client_signature FROM quotes WHERE id = 101'))
        .rows[0]?.client_signature
      expect(JSON.stringify(after)).toBe(JSON.stringify(before))
    }
  )

  test(
    'APP-PAGES-SIGNATURE-019: a signature written by sovrium seed is stored with identity imported and no evidence id',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: a quotes app and a seed file signing quote Q-018
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-signature-seed-'))
      const dbPath = join(dir, 'database.db')
      await writeFile(join(dir, 'app.yaml'), SEEDED_QUOTES_CONFIG, 'utf-8')
      await mkdir(join(dir, 'seed'), { recursive: true })
      await writeFile(join(dir, 'seed', 'quotes.yaml'), SEEDED_QUOTE, 'utf-8')
      try {
        // WHEN: the seed runs
        const seeded = await captureCliCommand('seed', [join(dir, 'app.yaml')], {
          env: {
            DATABASE_URL: `file:${dbPath}`,
            SOVRIUM_DATA_DIR: dir,
            AUTH_SECRET: 'spec-auth-secret-at-least-16-chars',
          },
        })
        expect(seeded.exitCode).toBe(0)

        // THEN: the stored value is version 2, imported, with no evidence id
        const db = new SqliteTestManager(dbPath)
        const cell = (
          await db.executeQuery("SELECT client_signature FROM quotes WHERE reference = 'Q-018'")
        ).rows[0]?.client_signature
        const value = storedCell(cell)
        expect(value).toMatchObject({ version: 2, identity: { kind: 'imported' } })
        expect(value?.evidenceId).toBeUndefined()
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'APP-PAGES-SIGNATURE-020: an instant the client sends with a signature is ignored: the stored signedAt and the evidence are the server clock',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, page }) => {
      // GIVEN: Claude signed in, quote 100 unsigned
      await startServerWithSchema(signedQuotesApp)
      for (const statement of SIGNED_QUOTES_SEED) await executeQuery(statement)
      await createAuthenticatedUser({ email: 'claude@rousseau.example', name: 'Claude Rousseau' })

      // WHEN: she signs through the field's route, the request naming its own instants
      const before = Date.now()
      const signed = await signQuote(page, 100, {
        signedAt: '2001-01-01T09:00:00.000Z',
        at: '2001-01-01T09:00:00.000Z',
        timestamp: '978339600000',
      })
      const after = Date.now()

      // THEN: the signature is stored with the instant the server read, not one the request named
      expect(signed.status(), await signed.text()).toBe(201)
      const signedAt = Date.parse(String((await storedSignature(executeQuery, 100))?.['signedAt']))
      expect(signedAt).toBeGreaterThanOrEqual(before - 1000)
      expect(signedAt).toBeLessThanOrEqual(after + 1000)

      // THEN: no evidence event of the capture is dated by the request (its `at`, in the hashed bytes)
      const instants = (
        await executeQuery('SELECT canonical_bytes FROM system.signature_evidence')
      ).rows.map((row) =>
        Date.parse(
          (
            JSON.parse(Buffer.from(row.canonical_bytes as Uint8Array).toString('utf8')) as {
              at: string
            }
          ).at
        )
      )
      expect(instants.length).toBeGreaterThan(0)
      for (const instant of instants) expect(instant).toBeGreaterThanOrEqual(before - 1000)
    }
  )

  test(
    'APP-PAGES-SIGNATURE-021: a keyboard reader signs through Type your name instead: the drawing well stays out of the tab order and tells them so, and every tab stop of the pad is a visible control',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, page }) => {
      // GIVEN: Claude signed in on the unsigned Rousseau quote
      await startServerWithSchema(quotesApp)
      for (const statement of QUOTES_SEED) await executeQuery(statement)
      await createAuthenticatedUser({ email: 'claude@rousseau.example', name: 'Claude Rousseau' })
      await page.goto('/quotes/100/approve')
      const pad = page.locator('[data-slot="signature-pad"]')
      const well = page.locator('[data-signature-well]')
      const typeInstead = pad.getByRole('button', { name: 'Type your name instead' })
      await expect(well).toBeVisible()
      await expect(typeInstead).toBeVisible()

      // WHEN: she moves through the page with Tab only
      await page.locator('body').focus()
      const stops: {
        readonly inPad: boolean
        readonly isWell: boolean
        readonly name: string
        readonly width: number
        readonly height: number
      }[] = []
      // One lap of the tab order: stop once the focus comes back to a stop already met
      for (let press = 0; press < 20; press++) {
        await page.keyboard.press('Tab')
        const stop = await page.evaluate(() => {
          const active = document.activeElement as HTMLElement | null
          if (active === null || active === document.body) return 'outside'
          if (active.dataset['tabLap'] === 'met') return 'lap'
          active.dataset['tabLap'] = 'met'
          const box = active.getBoundingClientRect()
          return {
            inPad: active.closest('[data-slot="signature-pad"]') !== null,
            isWell: active.matches('[data-signature-well]'),
            name: (active.getAttribute('aria-label') ?? active.textContent ?? '').trim(),
            width: box.width,
            height: box.height,
          }
        })
        if (stop === 'lap') break
        if (stop !== 'outside') stops.push(stop)
      }

      // THEN: the typed alternative is reached exactly once, and the well never takes the focus
      const padStops = stops.filter((stop) => stop.inPad)
      expect(padStops.filter((stop) => stop.name === 'Type your name instead')).toHaveLength(1)
      expect(padStops.filter((stop) => stop.isWell)).toHaveLength(0)

      // THEN: every stop inside the pad is a control a reader can see
      for (const stop of padStops) {
        expect(stop.width, `${stop.name} is too small to see`).toBeGreaterThan(2)
        expect(stop.height, `${stop.name} is too small to see`).toBeGreaterThan(2)
      }

      // THEN: the well keeps its name and tells a keyboard reader to type instead
      await expect(well).toHaveAccessibleName('Signing well: draw your signature')
      await expect(well).toHaveAccessibleDescription(/Type your name instead/)

      // WHEN: she presses Enter on the typed alternative
      await typeInstead.focus()
      await page.keyboard.press('Enter')

      // THEN: the typed signature opens, ready for her name from the keyboard
      await expect(page.getByLabel('Full name')).toBeVisible()
    }
  )

  test(
    'APP-PAGES-SIGNATURE-022: the drawing well is described by the visible Type your name instead button itself, so every screen reader reads the keyboard path from the control a reader can press',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, page }) => {
      // GIVEN: Claude signed in on the unsigned Rousseau quote
      await startServerWithSchema(quotesApp)
      for (const statement of QUOTES_SEED) await executeQuery(statement)
      await createAuthenticatedUser({ email: 'claude@rousseau.example', name: 'Claude Rousseau' })
      await page.goto('/quotes/100/approve')
      const pad = page.locator('[data-slot="signature-pad"]')
      const well = page.locator('[data-signature-well]')
      const typeInstead = pad.getByRole('button', { name: 'Type your name instead' })

      // THEN: the well and its typed alternative are both drawn (the control)
      await expect(well).toBeVisible()
      await expect(typeInstead).toBeVisible()

      // WHEN: a screen reader looks up what describes the well
      const describedBy = (await well.getAttribute('aria-describedby')) ?? ''
      const describers = page.locator(
        describedBy
          .split(/\s+/)
          .filter((id) => id !== '')
          .map((id) => `[id="${id}"]`)
          .join(', ') || '[data-none]'
      )

      // THEN: it is the visible Type your name instead button, and only that
      await expect(describers).toHaveCount(1)
      await expect(describers).toBeVisible()
      await expect(describers).toHaveAccessibleName('Type your name instead')
      await expect(describers).toHaveRole('button')
    }
  )

  test(
    'APP-PAGES-SIGNATURE-023: a signature that is not stored leaves no drawing behind, a second one or one that lost to another',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, page }) => {
      for (const engine of DB_ENGINES) {
        // GIVEN: Claude, with quotes 100 and 102 to sign
        await startServerWithSchema(signedQuotesApp, {
          databaseEngine: engine,
          freshDatabase: true,
          mode: 'spawn',
        })
        for (const statement of SIGNED_QUOTES_SEED) await executeQuery(statement)
        await createAuthenticatedUser({ email: 'claude@rousseau.example', name: 'Claude Rousseau' })

        // WHEN: quote 100 is signed twice, and quote 102 four times at once
        const twice = [await signQuote(page, 100), await signQuote(page, 100)]
        const atOnce = await Promise.all(
          [1, 2, 3, 4].map(() =>
            signQuote(page, 102, {}, 'I approve the quote of 1 260 € for Garage Rousseau.')
          )
        )

        // THEN: one signature of each quote is stored, and the others are refused
        expect(
          {
            twice: twice.map((write) => write.status()),
            atOnce: atOnce.map((write) => write.status()).toSorted((a, b) => a - b),
          },
          engine
        ).toEqual({ twice: [201, 400], atOnce: [201, 400, 400, 400] })

        // THEN: the bucket holds the two drawings the quotes name, and no other
        const files =
          engine === 'postgres' ? 'system.file_storage_metadata' : 'system_file_storage_metadata'
        const stored = await executeQuery(
          `SELECT key FROM ${files} WHERE bucket = 'signatures' ORDER BY key`
        )
        const named = [
          (await storedSignature(executeQuery, 100))?.['image'],
          (await storedSignature(executeQuery, 102))?.['image'],
        ]
        expect(
          stored.rows.map(({ key }) => key),
          engine
        ).toEqual(named.toSorted())
      }
    }
  )

  test(
    'APP-PAGES-SIGNATURE-024: a signature naming a page its signer may not open is answered as one naming a page the app does not declare, and nothing is stored, while who may open that page signs from it',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signOut,
      page,
    }) => {
      const statement = 'Seen by the office.'
      const app = {
        ...signedQuotesApp,
        pages: [
          ...signedQuotesApp.pages,
          {
            name: 'office',
            path: '/office/quotes/:id',
            access: ['admin'],
            dataSource: { table: 'quotes', mode: 'single' as const, param: 'id' },
            components: [{ type: 'signature-pad', field: 'client_signature', statement }],
          },
        ],
      }
      for (const engine of DB_ENGINES) {
        // GIVEN: a second page with a pad of its own, for the office alone, which Claude cannot open
        await startServerWithSchema(app, {
          databaseEngine: engine,
          freshDatabase: true,
          mode: 'spawn',
        })
        for (const seeded of SIGNED_QUOTES_SEED) await executeQuery(seeded)
        await createAuthenticatedUser({ email: 'claude@rousseau.example', name: 'Claude Rousseau' })
        expect((await page.request.get('/office/quotes/100')).status(), engine).toBe(404)

        // WHEN: he signs quote 100 naming it, with its statement and with another, then naming a
        // page nobody declared
        const answers: Record<string, unknown> = {}
        for (const [name, from, read] of [
          ['its statement', 'office', statement],
          ['another statement', 'office', 'Seen by nobody.'],
          ['no such page', 'nowhere', statement],
        ] as const) {
          const answer = await signQuote(page, 100, { page: from }, read)
          answers[name] = { status: answer.status(), body: await answer.json() }
        }

        // THEN: the three answers are one, and the quote stays unsigned
        expect(answers['no such page'], engine).toMatchObject({ status: 404 })
        expect(answers, engine).toEqual({
          'its statement': answers['no such page'],
          'another statement': answers['no such page'],
          'no such page': answers['no such page'],
        })
        expect(await storedSignature(executeQuery, 100), engine).toBeNull()

        // WHEN (control): the office signs from its own page
        await signOut()
        await createAuthenticatedAdmin({ email: 'office@rousseau.example' })
        const signed = await signQuote(page, 100, { page: 'office' }, statement)

        // THEN (control): its signature is stored, with that statement
        expect(signed.status(), await signed.text()).toBe(201)
        expect((await storedSignature(executeQuery, 100))?.['statement'], engine).toBe(statement)
      }
    }
  )

  test(
    'APP-PAGES-SIGNATURE-025: a pad shown for some records only is signed on those records: on another, and on one that changed after she opened the page, the answer is that of a statement that changed, and nothing is stored',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, page }) => {
      for (const engine of DB_ENGINES) {
        // GIVEN: quote 100 is sent and quote 102 a draft, and three pages show their pad on a sent quote only: the
        // pad itself, the section around it, or the button that opens its dialog
        await startServerWithSchema(signingDeskApp, {
          databaseEngine: engine,
          freshDatabase: true,
          mode: 'spawn',
        })
        for (const seeded of SIGNING_DESK_SEED) await executeQuery(seeded)
        await createAuthenticatedUser({ email: 'claude@rousseau.example', name: 'Claude Rousseau' })
        const desk = { page, executeQuery }

        const statement = 'I accept the quote sent to me.'
        for (const [from, shown] of [
          ['sent-block', statement],
          ['sent-section', statement],
          ['sent-dialog', 'Sign the quote'],
        ] as const) {
          const read = async (id: number) =>
            (await page.request.get(`/${from.replace('-', '/')}/${id}`)).text()
          expect(await read(102), `${from} on ${engine}`).not.toContain(shown)

          // WHEN: she signs the draft from it
          // THEN: it is not offered there, and nothing is kept
          await expectNotOffered(desk, engine, { id: 102, from, statement })

          // WHEN (control): she signs the sent quote from it
          // THEN (control): it is signed, with that statement
          await expectSignedFrom(desk, engine, { id: 100, from, statement })

          // GIVEN: she opened the page of the sent quote, and the quote is withdrawn since
          expect(await read(100), `${from} on ${engine}`).toContain(shown)
          await executeQuery("UPDATE quotes SET status = 'withdrawn' WHERE id = 100")

          // WHEN: she signs what she had read
          // THEN: it is not offered
          await expectNotOffered(desk, engine, { id: 100, from, statement })
          await executeQuery("UPDATE quotes SET status = 'sent' WHERE id = 100")
        }
      }
    }
  )

  test(
    'APP-PAGES-SIGNATURE-026: a pad is signed on the records its page binds it to: on a record of another table with a field of the same name, or one its filter, its view or its collection leaves out, the answer is that of a statement that changed, and nothing is stored',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, page }) => {
      for (const engine of DB_ENGINES) {
        // GIVEN: a page for orders, whose signature field has the name of the quotes' one, and four pages
        // that list quotes of their own: the sent ones, or those of the person reading
        await startServerWithSchema(signingDeskApp, {
          databaseEngine: engine,
          freshDatabase: true,
          mode: 'spawn',
        })
        for (const seeded of SIGNING_DESK_SEED) await executeQuery(seeded)
        await createAuthenticatedUser({ email: 'claude@rousseau.example', name: 'Claude Rousseau' })
        const desk = { page, executeQuery }

        // WHEN: she signs quote 100 from the page of order 100
        // THEN: that page has no pad for a quote, and nothing is kept
        const order = { from: 'order', statement: 'I accept the order.' }
        await expectNotOffered(desk, engine, { id: 100, ...order })

        // WHEN (control): she signs order 100 from it
        const signed = await page.request.post(
          '/api/tables/orders/records/100/signatures/client_signature',
          {
            multipart: {
              consent: 'true',
              method: 'typed',
              typedName: 'Claude Rousseau',
              page: 'order',
              statementDigest: digestOf(order.statement),
            },
          }
        )

        // THEN (control): the order is signed
        expect(signed.status(), `${engine}: ${await signed.text()}`).toBe(201)

        for (const [from, statement, leaves] of [
          ['sent-list', 'I accept this sent quote.', "status = 'withdrawn'"],
          ['sent-view', 'I accept this sent quote.', "status = 'withdrawn'"],
          ['sent-collection', 'I accept this sent quote.', "status = 'withdrawn'"],
          ['my-quotes', 'I accept my quote.', "owner = 'paul@rousseau.example'"],
        ] as const) {
          // WHEN: she signs quote 102, which this page leaves out
          // THEN: it is not offered there, and nothing is kept
          await expectNotOffered(desk, engine, { id: 102, from, statement })

          // WHEN (control): she signs quote 100, which it serves
          // THEN (control): it is signed
          await expectSignedFrom(desk, engine, { id: 100, from, statement })

          // WHEN: quote 100 leaves the page before she signs
          // THEN: it is not offered
          await executeQuery(`UPDATE quotes SET ${leaves} WHERE id = 100`)
          await expectNotOffered(desk, engine, { id: 100, from, statement })
          await executeQuery(
            "UPDATE quotes SET status = 'sent', owner = 'claude@rousseau.example' WHERE id = 100"
          )
        }
      }
    }
  )

  test(
    'APP-PAGES-SIGNATURE-027: a pad signs the record it is drawn for wherever a page draws one: under the record of the page or of a section, in each row of a list, its later pages and the rows of another record, in a card, a tab, a dialog or a placed template',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, page }) => {
      for (const engine of DB_ENGINES) {
        // GIVEN: a page for each place a pad may stand
        await startServerWithSchema(signingDeskApp, {
          databaseEngine: engine,
          freshDatabase: true,
          mode: 'spawn',
        })
        for (const seeded of SIGNING_DESK_SEED) await executeQuery(seeded)
        await createAuthenticatedUser({ email: 'claude@rousseau.example', name: 'Claude Rousseau' })
        const desk = { page, executeQuery }

        for (const [path, quotes] of PLACES) {
          // WHEN: she opens it
          const pads = await padsDrawnAt(page, path)

          // THEN: a pad is drawn for each quote she reads there
          expect(
            pads.map((pad) => [pad.table, Number(pad.recordId)]),
            `${path} on ${engine}`
          ).toEqual(quotes.map((id) => ['quotes', id]))

          // WHEN: she signs each as it was drawn
          // THEN: the quote is signed, with the statement she read
          for (const pad of pads) {
            await expectSignedFrom(desk, engine, {
              id: Number(pad.recordId),
              from: pad.page,
              statement: pad.statement,
            })
          }
        }
      }
    }
  )

  test(
    'APP-PAGES-SIGNATURE-028: a pad a page draws for no record signs none: in a copy of a repeated block, in the drawer of a table, or on a page bound to nothing, the answer is that of a statement that changed, and nothing is stored',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, page }) => {
      for (const engine of DB_ENGINES) {
        // GIVEN: three pages whose pad belongs to no record
        await startServerWithSchema(signingDeskApp, {
          databaseEngine: engine,
          freshDatabase: true,
          mode: 'spawn',
        })
        for (const seeded of SIGNING_DESK_SEED) await executeQuery(seeded)
        await createAuthenticatedUser({ email: 'claude@rousseau.example', name: 'Claude Rousseau' })
        const desk = { page, executeQuery }

        for (const [from, path, statement] of [
          ['quote-legs', '/nowhere/legs/100', 'I accept this leg.'],
          ['quote-drawer', '/nowhere/drawer', 'I accept from the drawer.'],
          ['terms', '/nowhere/terms', 'I accept the terms.'],
        ] as const) {
          // WHEN: she opens the page
          const pads = await padsDrawnAt(page, path)

          // THEN: it carries the pad, which names no record
          expect(
            pads.map((pad) => [pad.statement, pad.recordId]),
            `${from} on ${engine}`
          ).toEqual([[statement, undefined]])

          // WHEN: she signs quote 100 from it
          // THEN: it is not offered there, and nothing is kept
          await expectNotOffered(desk, engine, { id: 100, from, statement })
        }

        // WHEN (control): she signs the same quote from the page that draws a pad for it
        // THEN (control): it is signed
        await expectSignedFrom(desk, engine, {
          id: 100,
          from: 'sent-block',
          statement: 'I accept the quote sent to me.',
        })
      }
    }
  )

  test(
    'APP-PAGES-SIGNATURE-029: a pad in the rows of another record is signed while the section around it is shown for that other record: once it is not, the answer is that of a statement that changed, and nothing is stored',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, page }) => {
      for (const engine of DB_ENGINES) {
        // GIVEN: the page of a client lists his quotes in a section shown for an active client only: client 100
        // is active, client 102 is closed
        await startServerWithSchema(signingDeskApp, {
          databaseEngine: engine,
          freshDatabase: true,
          mode: 'spawn',
        })
        for (const seeded of SIGNING_DESK_SEED) await executeQuery(seeded)
        await createAuthenticatedUser({ email: 'claude@rousseau.example', name: 'Claude Rousseau' })
        const desk = { page, executeQuery }

        const pad = { from: 'active-client', statement: 'I accept this quote of an active client.' }
        expect(await padsDrawnAt(page, '/clients/active/102'), engine).toEqual([])

        // WHEN: she signs the quote of the closed client from it
        // THEN: it is not offered there, and nothing is kept
        await expectNotOffered(desk, engine, { id: 102, ...pad })

        // WHEN (control): she signs the quote of the active client
        // THEN (control): it is signed
        await expectSignedFrom(desk, engine, { id: 100, ...pad })

        // WHEN: that client is closed before she signs
        // THEN: his quote is not offered there
        await executeQuery("UPDATE clients SET status = 'closed' WHERE id = 100")
        await expectNotOffered(desk, engine, { id: 100, ...pad })
      }
    }
  )

  test(
    'APP-PAGES-SIGNATURE-030: a pad shown only where the server can do something is signed only there: the pad drawn beside it for the other case answers as a statement that changed, and nothing is stored',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, page }) => {
      for (const engine of DB_ENGINES) {
        // GIVEN: a page with one pad where outgoing mail is set up, and another where it is not
        await startServerWithSchema(signingDeskApp, {
          databaseEngine: engine,
          freshDatabase: true,
          mode: 'spawn',
        })
        for (const seeded of SIGNING_DESK_SEED) await executeQuery(seeded)
        await createAuthenticatedUser({ email: 'claude@rousseau.example', name: 'Claude Rousseau' })

        // WHEN: she opens it
        const pads = await padsDrawnAt(page, '/mail-or-post/100')

        // THEN: exactly one of the two is drawn
        const both = ['Send my copy by mail.', 'Send my copy by post.']
        const drawn = pads.map((pad) => pad.statement)
        expect(drawn, engine).toHaveLength(1)
        const [withheld] = both.filter((statement) => !drawn.includes(statement))

        // WHEN: she signs the one the page does not draw
        // THEN: it is not offered there, and nothing is kept
        const quote = { id: 100, from: 'mail-or-post' }
        await expectNotOffered({ page, executeQuery }, engine, { ...quote, statement: withheld! })

        // WHEN (control): she signs the one it draws
        // THEN (control): it is signed
        await expectSignedFrom({ page, executeQuery }, engine, { ...quote, statement: drawn[0]! })
      }
    }
  )

  test(
    'APP-PAGES-SIGNATURE-031: a lock and a row rule of the table decide which records are signed from a pad, and by whom',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, createAuthenticatedUser, signOut, executeQuery, page }) => {
      for (const engine of DB_ENGINES) {
        // GIVEN: a table locking the signature of drafts and withdrawn quotes, each quote written by its client alone
        await startServerWithSchema(quotesSignedByTheirClient, {
          databaseEngine: engine,
          freshDatabase: true,
          mode: 'spawn',
        })
        // WHEN: two clients sign from the page of each quote
        // THEN: each signs the one sent to them, and no other
        await expectSignedWhereTheTableSays({
          createAuthenticatedUser,
          signOut,
          executeQuery,
          page,
        })
      }
    }
  )

  test(
    'APP-PAGES-SIGNATURE-032: a pad in a section made from records its signer may not read, or shown under a condition on a field she may not read, is offered to who reads them: to any other, the answer is that of a statement that changed, and nothing is stored, while the other pads of the page sign',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signOut,
      page,
    }) => {
      for (const engine of DB_ENGINES) {
        // GIVEN: two pages that list the quotes a partner brought, in a section made from the partners,
        // whom the office alone reads; the first lists every quote below. A third page shows its pad on
        // a quote with no margin, a field the office alone reads
        await startServerWithSchema(signingDeskApp, {
          databaseEngine: engine,
          freshDatabase: true,
          mode: 'spawn',
        })
        for (const seeded of SIGNING_DESK_SEED) await executeQuery(seeded)
        await executeQuery('UPDATE quotes SET margin = NULL WHERE id = 100')
        await createAuthenticatedUser({ email: CLAUDE, name: 'Claude Rousseau' })
        const desk = { page, executeQuery }
        const among = { from: 'by-partner', statement: 'Signed among the quotes of a partner.' }
        const below = { from: 'by-partner', statement: 'Signed among all the quotes.' }
        const section = { from: 'one-partner', statement: 'Signed in the section of a partner.' }
        const unpriced = { from: 'no-margin', statement: 'Signed where there is no margin.' }

        // WHEN: Claude opens them
        const drawn = async (path: string) =>
          (await padsDrawnAt(page, path)).map((pad) => [pad.statement, Number(pad.recordId)])

        // THEN: they draw him the pads of the list below, and no other
        expect(await drawn('/partners/quotes'), engine).toEqual([
          [below.statement, 100],
          [below.statement, 102],
        ])
        expect(await drawn('/partners/100/section'), engine).toEqual([])
        expect(await drawn('/office/margin/100'), engine).toEqual([])

        // WHEN: he signs quote 100 from the list below
        // THEN: it is signed
        await expectSignedFrom(desk, engine, { id: 100, ...below })

        // WHEN: he signs it with the statement of a pad he is not shown
        // THEN: it is not offered to him, and nothing is kept
        await expectNotOffered(desk, engine, { id: 100, ...among })
        await expectNotOffered(desk, engine, { id: 100, ...section })
        await expectNotOffered(desk, engine, { id: 100, ...unpriced })

        // WHEN (control): the office, who reads the partners and the margin, signs it from each
        await signOut()
        await createAuthenticatedAdmin({ email: 'office@rousseau.example' })

        // THEN (control): it is signed
        expect(await drawn('/partners/100/section'), engine).toEqual([[section.statement, 100]])
        await expectSignedFrom(desk, engine, { id: 100, ...among })
        await expectSignedFrom(desk, engine, { id: 100, ...section })
        await expectSignedFrom(desk, engine, { id: 100, ...unpriced })
      }
    }
  )

  test(
    'APP-PAGES-SIGNATURE-033: a pad on the page of a record is offered while that page is served to its signer for that record: once it answers not found, the answer is that of a statement that changed, and nothing is stored',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signOut,
      page,
    }) => {
      for (const engine of DB_ENGINES) {
        // GIVEN: pages that list the quotes of one record: a client, a client while he is active, and a
        // partner, whom the office alone reads
        await startServerWithSchema(signingDeskApp, {
          databaseEngine: engine,
          freshDatabase: true,
          mode: 'spawn',
        })
        for (const seeded of SIGNING_DESK_SEED) await executeQuery(seeded)
        await createAuthenticatedUser({ email: CLAUDE, name: 'Claude Rousseau' })
        const desk = { page, executeQuery }
        const statusOf = async (path: string) => (await page.request.get(path)).status()
        const served = {
          from: 'served-client',
          statement: 'Signed on the page of an active client.',
        }
        const client = { from: 'client-quotes', statement: 'Signed on the page of the client.' }
        const partner = { from: 'partner', statement: 'Signed on the page of a partner.' }

        // WHEN: Claude signs quote 102 from the page of its client, who is closed
        // THEN: that page is not served, and the quote is not offered there
        expect(await statusOf('/served/clients/102'), engine).toBe(404)
        await expectNotOffered(desk, engine, { id: 102, ...served })

        // WHEN: he signs quote 100 from the page of its partner
        // THEN: that page is not served to him, and the quote is not offered there
        expect(await statusOf('/partners/100'), engine).toBe(404)
        await expectNotOffered(desk, engine, { id: 100, ...partner })

        // WHEN (control): he signs each quote from the page of a client that is served
        // THEN (control): it is signed
        expect(await statusOf('/served/clients/100'), engine).toBe(200)
        await expectSignedFrom(desk, engine, { id: 100, ...served })
        await expectSignedFrom(desk, engine, { id: 102, ...client })

        // WHEN: the client of quote 102 is deleted before he signs
        const at = new Date().toISOString()
        await executeQuery(`UPDATE clients SET deleted_at = '${at}' WHERE id = 102`)

        // THEN: the page of that client is not served, and the quote is not offered there
        expect(await statusOf('/places/clients/102'), engine).toBe(404)
        await expectNotOffered(desk, engine, { id: 102, ...client })

        // WHEN (control): the office signs quote 100 from the page of its partner
        await signOut()
        await createAuthenticatedAdmin({ email: 'office@rousseau.example' })

        // THEN (control): it is signed
        await expectSignedFrom(desk, engine, { id: 100, ...partner })
      }
    }
  )

  test(
    'APP-PAGES-SIGNATURE-034: a statement printing a field its signer may not read is signed as the page shows it to her, and stored as she read it',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signOut,
      page,
    }) => {
      for (const engine of DB_ENGINES) {
        // GIVEN: two pages whose statement prints the margin of quote 100, which the office alone reads; the
        // second prints the total where there is no margin to print
        await startServerWithSchema(signingDeskApp, {
          databaseEngine: engine,
          freshDatabase: true,
          mode: 'spawn',
        })
        for (const seeded of SIGNING_DESK_SEED) await executeQuery(seeded)
        await createAuthenticatedUser({ email: CLAUDE, name: 'Claude Rousseau' })

        const expectSignedAsShown = async (path: string, statement: string) => {
          const [pad, ...others] = await padsDrawnAt(page, path)
          expect([pad?.statement, others], `${path} on ${engine}`).toEqual([statement, []])
          await expectSignedFrom({ page, executeQuery }, engine, {
            ...{ id: 100, from: pad!.page, statement },
          })
        }

        // WHEN: Claude reads each statement, its margin left blank, and signs it
        // THEN: it is signed, and stored as he read it
        await expectSignedAsShown('/statement/margin/100', 'I accept the quote, margin .')
        await expectSignedAsShown('/statement/margin-or-total/100', 'I accept 4 120 €.')

        // WHEN (control): the office reads and signs them
        await signOut()
        await createAuthenticatedAdmin({ email: 'office@rousseau.example' })

        // THEN (control): its statements print the margin, and are stored so
        await expectSignedAsShown('/statement/margin/100', 'I accept the quote, margin 18 %.')
        await expectSignedAsShown('/statement/margin-or-total/100', 'I accept 18 %.')
      }
    }
  )

  test(
    'APP-PAGES-SIGNATURE-035: a statement other than the one shown to its signer has one answer, whatever a field she may not read holds, and nothing is stored',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, page }) => {
      for (const engine of DB_ENGINES) {
        // GIVEN: a page whose statement prints the margin of a quote, 18 % on quote 100, which the office alone reads
        await startServerWithSchema(signingDeskApp, {
          databaseEngine: engine,
          freshDatabase: true,
          mode: 'spawn',
        })
        for (const seeded of SIGNING_DESK_SEED) await executeQuery(seeded)
        await createAuthenticatedUser({ email: CLAUDE, name: 'Claude Rousseau' })

        for (const [from, statementWith] of [
          ['margin-read', (margin: string) => `I accept the quote, margin ${margin}.`],
          ['margin-or-total', (margin: string) => `I accept ${margin}.`],
        ] as const) {
          // WHEN: Claude signs the statement with a margin he was not shown, that of the quote or another
          const another = await answerTo(page, from, statementWith('25 %'))
          const its = await answerTo(page, from, statementWith('18 %'))

          // THEN: the answer is that of a statement that changed, the same for both
          expect(another, `${from} on ${engine}`).toMatchObject({
            ...{ status: 409, body: { code: 'STATEMENT_CHANGED' } },
          })
          expect(its, `${from} on ${engine}`).toEqual(another)

          // THEN: no signature and no drawing is kept
          expect(await storedSignature(executeQuery, 100), `${from} on ${engine}`).toBeNull()
          expect(await drawingsKept(executeQuery, engine), `${from} on ${engine}`).toBe(0)
        }
      }
    }
  )

  test(
    'APP-PAGES-SIGNATURE-036: a statement is signed as its page prints it, whatever the kind of field it prints: a date, a yes or no, a list, a value read on a linked record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, createAuthenticatedUser, page }) => {
      for (const engine of DB_ENGINES) {
        // GIVEN: a page with four pads, each printing another kind of field of quote 100
        await startServerWithSchema(signingDeskApp, {
          databaseEngine: engine,
          freshDatabase: true,
          mode: 'spawn',
        })
        for (const seeded of SIGNING_DESK_SEED) await executeQuery(seeded)
        await createAuthenticatedUser({ email: CLAUDE, name: 'Claude Rousseau' })
        const filled = await page.request.patch('/api/tables/quotes/records/100', {
          data: {
            ...{ due: '2027-01-31', express: true, extras: ['Frame', 'Delivery'], contact: 100 },
          },
        })
        expect(filled.status(), await filled.text()).toBe(200)

        // WHEN: Claude opens it
        const pads = await padsDrawnAt(page, '/statement/every-kind/100')

        // THEN: each statement prints the value
        expect(
          pads.map((pad) => pad.statement),
          engine
        ).toEqual([
          'I accept, due 2027-01-31.',
          'I accept, express true.',
          'I accept, with Frame, Delivery.',
          'I accept, seen with Rousseau.',
        ])

        // WHEN: he signs each as it was drawn
        // THEN: the quote is signed, with the statement he read
        for (const { statement } of pads) {
          await expectSignedFrom({ page, executeQuery }, engine, {
            ...{ id: 100, from: 'every-kind', statement },
          })
        }
      }
    }
  )

  test(
    'APP-PAGES-SIGNATURE-REGRESSION: a client signs a quote once, and the signature stands',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
      signOut,
      page,
    }) => {
      await startServerWithSchema(quotesApp)
      for (const statement of QUOTES_SEED) await executeQuery(statement)
      const claude = await createAuthenticatedUser({
        email: 'claude@rousseau.example',
        name: 'Claude Rousseau',
      })

      await test.step('APP-PAGES-SIGNATURE-014: a statement the page never showed is refused 409', async () => {
        const answer = await signQuote(
          page,
          100,
          {},
          'I approve the quote of 1 € for Atelier Rousseau.'
        )
        expect(answer.status()).toBe(409)
        expect((await answer.json()).code).toBe('STATEMENT_CHANGED')
        expect(await readSignature(page, 100)).toBeNull()
      })

      await test.step('APP-PAGES-SIGNATURE-016: the records API refuses a client value for the field', async () => {
        const value = rousseauSignature('signatures/quote-100.png')
        const patched = await page.request.patch('/api/tables/quotes/records/100', {
          data: { fields: { client_signature: value } },
        })
        const created = await page.request.post('/api/tables/quotes/records', {
          data: { fields: { client: 'Atelier Neuf', total: '10 €', client_signature: value } },
        })
        for (const answer of [patched, created]) {
          expect(answer.status()).toBe(400)
          expect(await answer.text()).toContain('client_signature')
        }
        expect(await readSignature(page, 100)).toBeNull()
      })

      await test.step('APP-PAGES-SIGNATURE-018: a signature stored before version 2 reads as client-asserted', async () => {
        const read = (await readSignature(page, 101)) as unknown as Record<string, unknown>
        expect(read.provenance).toBe('client-asserted')
        expect(read.version).toBeUndefined()
      })

      await test.step('APP-PAGES-SIGNATURE-021: the keyboard path is Type your name instead, and the well says so', async () => {
        await page.goto('/quotes/100/approve')
        const pad = page.locator('[data-slot="signature-pad"]')
        const well = page.locator('[data-signature-well]')
        const typeInstead = pad.getByRole('button', { name: 'Type your name instead' })
        await expect(well).toBeVisible()
        await page.locator('body').focus()
        const padStops: { readonly isWell: boolean; readonly name: string }[] = []
        for (let press = 0; press < 20; press++) {
          await page.keyboard.press('Tab')
          const stop = await page.evaluate(() => {
            const active = document.activeElement as HTMLElement | null
            if (active === null || active === document.body) return 'outside'
            if (active.dataset['tabLap'] === 'met') return 'lap'
            active.dataset['tabLap'] = 'met'
            if (active.closest('[data-slot="signature-pad"]') === null) return 'outside'
            return {
              isWell: active.matches('[data-signature-well]'),
              name: (active.getAttribute('aria-label') ?? active.textContent ?? '').trim(),
            }
          })
          if (stop === 'lap') break
          if (stop !== 'outside') padStops.push(stop)
        }
        expect(padStops.filter((stop) => stop.name === 'Type your name instead')).toHaveLength(1)
        expect(padStops.filter((stop) => stop.isWell)).toHaveLength(0)
        await expect(well).toHaveAccessibleName('Signing well: draw your signature')
        await expect(well).toHaveAccessibleDescription(/Type your name instead/)
        await typeInstead.focus()
        await page.keyboard.press('Enter')
        await expect(page.getByLabel('Full name')).toBeVisible()
      })

      await test.step('APP-PAGES-SIGNATURE-022: the well is described by the visible Type your name instead button', async () => {
        await page.goto('/quotes/100/approve')
        const well = page.locator('[data-signature-well]')
        await expect(well).toBeVisible()
        const describedBy = (await well.getAttribute('aria-describedby')) ?? ''
        const describers = page.locator(
          describedBy
            .split(/\s+/)
            .filter((id) => id !== '')
            .map((id) => `[id="${id}"]`)
            .join(', ') || '[data-none]'
        )
        await expect(describers).toHaveCount(1)
        await expect(describers).toBeVisible()
        await expect(describers).toHaveAccessibleName('Type your name instead')
        await expect(describers).toHaveRole('button')
      })

      await test.step('APP-PAGES-SIGNATURE-001: a drawn signature is stored with its statement', async () => {
        await page.goto('/quotes/100/approve')
        await drawStroke(page)
        await page.getByRole('button', { name: 'Sign' }).click()
        await expect.poll(async () => (await readSignature(page, 100))?.method).toBe('drawn')
      })

      await test.step('APP-PAGES-SIGNATURE-013: the pad stored a server-authored version 2 value', async () => {
        expect(await readSignature(page, 100)).toMatchObject({
          version: 2,
          statement: ROUSSEAU_STATEMENT,
          identity: { kind: 'account', userId: claude.user.id },
        })
      })

      await test.step('APP-PAGES-SIGNATURE-003: the signed page shows the reading', async () => {
        await page.reload()
        await expect(page.getByText(/Signed by Claude Rousseau on/)).toBeVisible()
        await expect(page.locator('[data-signature-well]')).toHaveCount(0)
      })

      await test.step('APP-PAGES-SIGNATURE-006: the signed reading is one outlined item', async () => {
        const signed = page.locator('[data-slot="signature-pad-signed"]')
        await expect(signed).toHaveAttribute('data-variant', 'outline')
        await expect(signed.locator('[data-slot="item-title"]')).toHaveText(
          /^Signed by Claude Rousseau on /
        )
        await expect(signed.locator('[data-slot="item-description"]')).toHaveText(
          ROUSSEAU_STATEMENT
        )
      })

      await test.step('APP-PAGES-SIGNATURE-004: a second signature is refused', async () => {
        const response = await page.request.patch('/api/tables/quotes/records/100', {
          data: { client_signature: null },
        })
        expect(response.status()).toBe(400)
      })

      await test.step('APP-PAGES-SIGNATURE-002: the typed path signs another quote', async () => {
        await executeQuery('UPDATE quotes SET client_signature = NULL WHERE id = 101')
        await page.goto('/quotes/101/approve')
        await page.getByRole('button', { name: 'Type your name instead' }).click()
        await page.getByLabel('Full name').fill('Claude Rousseau')
        await page.getByRole('button', { name: 'Sign' }).click()
        await expect.poll(async () => (await readSignature(page, 101))?.method).toBe('typed')
      })

      await test.step('APP-PAGES-SIGNATURE-005: erasing the signer strips her name from the signature she drew', async () => {
        const scheduled = await page.request.post('/api/account/delete', {
          headers: { 'Content-Type': 'application/json' },
          data: { confirm: true },
        })
        expect(scheduled.status()).toBe(202)
        await executeQuery(
          `UPDATE auth.user SET "scheduledErasureAt" = now() - INTERVAL '1 day' WHERE email = 'claude@rousseau.example'`
        )
        const purged = await page.request.post('/api/account/purge-due', {
          headers: { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN },
        })
        expect(purged.status()).toBe(200)
        const rows = await executeQuery('SELECT client_signature FROM quotes WHERE id = 100')
        expect(storedCell(rows.rows[0]?.client_signature)?.['signerName']).toBe('[erased]')
      })

      await test.step('APP-PAGES-SIGNATURE-015: the signing route answers 404 to a caller who may not write the field', async () => {
        await startServerWithSchema(
          {
            ...quotesApp,
            tables: [
              {
                ...quotesApp.tables[0],
                permissions: {
                  ...quotesApp.tables[0].permissions,
                  fields: [{ field: 'client_signature', write: ['admin'] }],
                },
              },
            ],
          },
          { freshDatabase: true }
        )
        for (const statement of QUOTES_SEED) await executeQuery(statement)
        await createAuthenticatedUser({ email: 'intern@rousseau.example', name: 'Intern' })
        const refused = await signQuote(page, 100)
        const missing = await signQuote(page, 999)
        expect(refused.status()).toBe(404)
        expect(await refused.text()).toBe(await missing.text())
        expect(await storedSignature(executeQuery, 100)).toBeNull()
      })

      await test.step('APP-PAGES-SIGNATURE-017: a client write to a signing flow output field is refused', async () => {
        await startServerWithSchema(signingApp(), { freshDatabase: true })
        await createAuthenticatedAdmin()
        const created = await page.request.post('/api/tables/contracts/records', {
          data: { fields: { title: 'Senior engineer' } },
        })
        const id = (await created.json()).id as number
        const forged = await page.request.patch(`/api/tables/contracts/records/${id}`, {
          data: { fields: { signing_status: 'completed' } },
        })
        expect(forged.status()).toBe(400)
        expect(await forged.text()).toContain('signing_status')
      })

      await test.step('APP-PAGES-SIGNATURE-008: a signature field naming an undeclared bucket is refused at boot', async () => {
        const undeclared = {
          name: 'quote-approvals',
          buckets: [{ name: 'contracts' }],
          tables: [
            {
              id: 1,
              name: 'quotes',
              fields: [
                { id: 1, name: 'client', type: 'single-line-text' as const },
                {
                  id: 2,
                  name: 'client_signature',
                  type: 'signature' as const,
                  bucket: 'signatures',
                },
              ],
            },
          ],
        } as const
        await expect(startServerWithSchema(undeclared, { freshDatabase: true })).rejects.toThrow(
          "Table 'quotes' field 'client_signature' references undefined bucket 'signatures'. Valid buckets: contracts"
        )
      })

      // The quote desk with its signature images in a bucket of their own.
      const bootedAt = Date.now()
      await startServerWithSchema(signedQuotesApp, { freshDatabase: true })
      for (const statement of SIGNED_QUOTES_SEED) await executeQuery(statement)
      await createAuthenticatedAdmin({ email: 'office@rousseau.example', name: 'Office' })
      const officeImage = await uploadSignatureImage(page, 'signatures', 'office-stamp.png')
      await createAuthenticatedUser({ email: 'claude@rousseau.example', name: 'Claude Rousseau' })
      const ownImage = await uploadSignatureImage(page, 'signatures', 'signature.png')

      await test.step('APP-PAGES-SIGNATURE-007: an image a client names is refused with one answer', async () => {
        const contractsImage = await uploadSignatureImage(page, 'contracts', 'signature.png')
        const refusals = [
          await writeSignature(page, 100, rousseauSignature('signatures/quote-100.png')),
          await writeSignature(page, 100, rousseauSignature(officeImage)),
          await writeSignature(page, 100, rousseauSignature(contractsImage)),
          await writeSignature(page, 100, rousseauSignature(ownImage)),
        ]
        for (const refused of refusals) await expectSignatureRefused(refused)
        const answers = await Promise.all(refusals.map((refused) => refused.text()))
        expect(new Set(answers).size).toBe(1)
        expect(await storedSignature(executeQuery, 100)).toBeNull()
      })

      await test.step('APP-PAGES-SIGNATURE-010: an incomplete signature is refused and nothing is stored', async () => {
        const { signerName, statement } = rousseauSignature(ownImage)
        for (const value of [
          'Claude Rousseau',
          { signerName, statement, method: 'drawn' },
          { image: ownImage, signerName, statement, method: 'stamped' },
        ]) {
          await expectSignatureRefused(await writeSignature(page, 100, value))
          expect(await storedSignature(executeQuery, 100)).toBeNull()
        }
        const withoutConsent = await signQuote(page, 100, { consent: 'false' })
        expect((await withoutConsent.json()).code).toBe('CONSENT_REQUIRED')
        expect(await storedSignature(executeQuery, 100)).toBeNull()
      })

      await test.step('APP-PAGES-SIGNATURE-011: of first signatures arriving at once, exactly one is stored', async () => {
        const writes = await Promise.all([1, 2, 3].map(() => signQuote(page, 100)))
        const statuses = writes.map((write) => write.status())
        expect(statuses.filter((status) => status === 201)).toHaveLength(1)
        for (const write of writes.filter((candidate) => candidate.status() !== 201)) {
          expect(((await write.json()) as { readonly message: string }).message).toBe(
            'client_signature is already signed and cannot be changed'
          )
        }
        const winner = (await writes[statuses.indexOf(201)]!.json()) as { readonly image: string }
        expect((await storedSignature(executeQuery, 100))?.['image']).toBe(winner.image)
      })

      await test.step('APP-PAGES-SIGNATURE-009: the stored instant is the server’s, not the one the request carries', async () => {
        const sentAt = Date.now()
        const signed = await signQuote(
          page,
          102,
          {
            signedAt: '2026-01-05T08:00:00.000Z',
            at: '2001-01-01T09:00:00.000Z',
            timestamp: '978339600000',
          },
          'I approve the quote of 1 260 € for Garage Rousseau.'
        )
        expect(signed.status(), await signed.text()).toBe(201)
        const signedAt = Date.parse(
          String((await storedSignature(executeQuery, 102))?.['signedAt'])
        )
        expect(signedAt).toBeGreaterThanOrEqual(sentAt - 2000)
        expect(signedAt).toBeLessThanOrEqual(Date.now() + 2000)
      })

      await test.step('APP-PAGES-SIGNATURE-020: no evidence event is dated by the request', async () => {
        const instants = (
          await executeQuery('SELECT canonical_bytes FROM system.signature_evidence')
        ).rows.map((row) =>
          Date.parse(
            (
              JSON.parse(Buffer.from(row.canonical_bytes as Uint8Array).toString('utf8')) as {
                at: string
              }
            ).at
          )
        )
        expect(instants.length).toBeGreaterThan(0)
        for (const instant of instants) expect(instant).toBeGreaterThanOrEqual(bootedAt - 1000)
      })

      await test.step('APP-PAGES-SIGNATURE-012: a purge keeps an image another signature names, and removes the last one', async () => {
        await executeQuery('UPDATE quotes SET client_signature = NULL WHERE id IN (100, 102)')
        await storeSignatureNaming(executeQuery, [100, 102], ownImage)
        await createAuthenticatedAdmin({ email: 'director@rousseau.example', name: 'Director' })
        const imageStatus = async () =>
          (await page.request.get(`/api/buckets/signatures/files/${ownImage}`)).status()
        const first = await page.request.delete('/api/tables/quotes/records/100?purge=true')
        expect(first.status(), await first.text()).toBe(200)
        expect(await imageStatus()).toBe(200)
        const second = await page.request.delete('/api/tables/quotes/records/102?purge=true')
        expect(second.status(), await second.text()).toBe(200)
        expect(await imageStatus()).toBe(404)
      })

      // The signing desk, one page of it for the office alone: one boot per database.
      const officeStatement = 'Seen by the office.'
      const readsAs = async (email: string) => {
        await signOut()
        await signIn({ email, password: CLAUDE_PASSWORD })
      }
      const statusOf = async (path: string) => (await page.request.get(path)).status()
      for (const engine of DB_ENGINES) {
        await test.step(`APP-PAGES-SIGNATURE-024: a page she may not open is one the app does not declare, on ${engine}`, async () => {
          await startServerWithSchema(signingDeskApp, {
            databaseEngine: engine,
            freshDatabase: true,
            mode: 'spawn',
          })
          for (const statement of SIGNING_DESK_SEED) await executeQuery(statement)
          await createAuthenticatedUser({
            email: 'claude@rousseau.example',
            name: 'Claude',
            password: CLAUDE_PASSWORD,
          })
          const answers = [
            await signQuote(page, 100, { page: 'nowhere' }, officeStatement),
            await signQuote(page, 100, { page: 'office' }, officeStatement),
            await signQuote(page, 100, { page: 'office' }, 'Seen by nobody.'),
          ]
          expect(answers.map((answer) => answer.status())).toEqual([404, 404, 404])
          const bodies = await Promise.all(answers.map((answer) => answer.text()))
          expect(new Set(bodies).size).toBe(1)
          expect(await storedSignature(executeQuery, 100)).toBeNull()

          await signOut()
          await createAuthenticatedAdmin({ email: OFFICE, password: CLAUDE_PASSWORD })
          const signed = await signQuote(page, 100, { page: 'office' }, officeStatement)
          expect(signed.status(), await signed.text()).toBe(201)
          expect((await storedSignature(executeQuery, 100))?.['statement']).toBe(officeStatement)
        })

        await test.step(`APP-PAGES-SIGNATURE-023: a signature that is not stored leaves no drawing behind, on ${engine}`, async () => {
          expect((await signQuote(page, 100)).status()).toBe(400)
          const atOnce = await Promise.all(
            [1, 2, 3, 4].map(() =>
              signQuote(page, 102, {}, 'I approve the quote of 1 260 € for Garage Rousseau.')
            )
          )
          expect(atOnce.map((write) => write.status()).toSorted((a, b) => a - b)).toEqual([
            201, 400, 400, 400,
          ])
          const files =
            engine === 'postgres' ? 'system.file_storage_metadata' : 'system_file_storage_metadata'
          const stored = await executeQuery(
            `SELECT key FROM ${files} WHERE bucket = 'signatures' ORDER BY key`
          )
          const named = [
            (await storedSignature(executeQuery, 100))?.['image'],
            (await storedSignature(executeQuery, 102))?.['image'],
          ]
          expect(stored.rows.map(({ key }) => key)).toEqual(named.toSorted())
        })

        await test.step(`APP-PAGES-SIGNATURE-027: a pad signs the record it is drawn for, wherever it stands, on ${engine}`, async () => {
          await signOut()
          await signIn({ email: 'claude@rousseau.example', password: CLAUDE_PASSWORD })
          await executeQuery('UPDATE quotes SET client_signature = NULL')
          for (const [path, quotes] of PLACES) {
            const pads = await padsDrawnAt(page, path)
            expect(pads.map((pad) => [pad.table, Number(pad.recordId)])).toEqual(
              quotes.map((id) => ['quotes', id])
            )
            for (const pad of pads) {
              await expectSignedFrom({ page, executeQuery }, engine, {
                id: Number(pad.recordId),
                from: pad.page,
                statement: pad.statement,
              })
            }
          }
        })

        // The same desk, Claude signed in: what each page offers him, and the office.
        const desk = { page, executeQuery }
        const drawnAt = async (path: string) =>
          (await padsDrawnAt(page, path)).map((pad) => [pad.statement, Number(pad.recordId)])

        await test.step(`APP-PAGES-SIGNATURE-025: a pad shown for some records only is signed on those, on ${engine}`, async () => {
          for (const from of ['sent-block', 'sent-section', 'sent-dialog']) {
            const pad = { from, statement: 'I accept the quote sent to me.' }
            await expectNotOffered(desk, engine, { id: 102, ...pad })
            await expectSignedFrom(desk, engine, { id: 100, ...pad })
            await executeQuery("UPDATE quotes SET status = 'withdrawn' WHERE id = 100")
            await expectNotOffered(desk, engine, { id: 100, ...pad })
            await executeQuery("UPDATE quotes SET status = 'sent' WHERE id = 100")
          }
        })

        await test.step(`APP-PAGES-SIGNATURE-026: a pad is signed on the records its page binds it to, on ${engine}`, async () => {
          const order = { from: 'order', statement: 'I accept the order.' }
          await expectNotOffered(desk, engine, { id: 100, ...order })
          const signed = await page.request.post(
            '/api/tables/orders/records/100/signatures/client_signature',
            {
              multipart: {
                ...{ consent: 'true', method: 'typed', typedName: 'Claude Rousseau' },
                ...{ page: order.from, statementDigest: digestOf(order.statement) },
              },
            }
          )
          expect(signed.status(), await signed.text()).toBe(201)
          for (const [from, statement, leaves] of [
            ['sent-list', 'I accept this sent quote.', "status = 'withdrawn'"],
            ['sent-view', 'I accept this sent quote.', "status = 'withdrawn'"],
            ['sent-collection', 'I accept this sent quote.', "status = 'withdrawn'"],
            ['my-quotes', 'I accept my quote.', "owner = 'paul@rousseau.example'"],
          ] as const) {
            await expectNotOffered(desk, engine, { id: 102, from, statement })
            await expectSignedFrom(desk, engine, { id: 100, from, statement })
            await executeQuery(`UPDATE quotes SET ${leaves} WHERE id = 100`)
            await expectNotOffered(desk, engine, { id: 100, from, statement })
            await executeQuery(
              `UPDATE quotes SET status = 'sent', owner = '${CLAUDE}' WHERE id = 100`
            )
          }
        })

        await test.step(`APP-PAGES-SIGNATURE-028: a pad drawn for no record signs none, on ${engine}`, async () => {
          for (const [from, path, statement] of [
            ['quote-legs', '/nowhere/legs/100', 'I accept this leg.'],
            ['quote-drawer', '/nowhere/drawer', 'I accept from the drawer.'],
            ['terms', '/nowhere/terms', 'I accept the terms.'],
          ] as const) {
            const pads = await padsDrawnAt(page, path)
            expect(pads.map((pad) => [pad.statement, pad.recordId])).toEqual([
              [statement, undefined],
            ])
            await expectNotOffered(desk, engine, { id: 100, from, statement })
          }
        })

        await test.step(`APP-PAGES-SIGNATURE-029: a pad in the rows of another record follows the section around it, on ${engine}`, async () => {
          const pad = {
            from: 'active-client',
            statement: 'I accept this quote of an active client.',
          }
          expect(await padsDrawnAt(page, '/clients/active/102')).toEqual([])
          await expectNotOffered(desk, engine, { id: 102, ...pad })
          await expectSignedFrom(desk, engine, { id: 100, ...pad })
          await executeQuery("UPDATE clients SET status = 'closed' WHERE id = 100")
          await expectNotOffered(desk, engine, { id: 100, ...pad })
          await executeQuery("UPDATE clients SET status = 'active' WHERE id = 100")
        })

        await test.step(`APP-PAGES-SIGNATURE-030: a pad shown only where the server can do something is signed only there, on ${engine}`, async () => {
          const both = ['Send my copy by mail.', 'Send my copy by post.']
          const drawn = (await padsDrawnAt(page, '/mail-or-post/100')).map((pad) => pad.statement)
          expect(drawn).toHaveLength(1)
          const [withheld] = both.filter((statement) => !drawn.includes(statement))
          const quote = { id: 100, from: 'mail-or-post' }
          await expectNotOffered(desk, engine, { ...quote, statement: withheld! })
          await expectSignedFrom(desk, engine, { ...quote, statement: drawn[0]! })
        })

        await test.step(`APP-PAGES-SIGNATURE-035: a statement other than the one shown has one answer, on ${engine}`, async () => {
          const kept = await drawingsKept(executeQuery, engine)
          for (const [from, before] of [
            ['margin-read', 'I accept the quote, margin '],
            ['margin-or-total', 'I accept '],
          ] as const) {
            const another = await answerTo(page, from, `${before}25 %.`)
            expect(another).toMatchObject({ status: 409, body: { code: 'STATEMENT_CHANGED' } })
            expect(await answerTo(page, from, `${before}18 %.`)).toEqual(another)
          }
          expect(await storedSignature(executeQuery, 100)).toBeNull()
          expect(await drawingsKept(executeQuery, engine)).toBe(kept)
        })

        await test.step(`APP-PAGES-SIGNATURE-036: a statement is signed as its page prints it, whatever the kind of field, on ${engine}`, async () => {
          const filled = await page.request.patch('/api/tables/quotes/records/100', {
            data: {
              ...{ due: '2027-01-31', express: true, extras: ['Frame', 'Delivery'], contact: 100 },
            },
          })
          expect(filled.status(), await filled.text()).toBe(200)
          const pads = await padsDrawnAt(page, '/statement/every-kind/100')
          expect(pads.map((pad) => pad.statement)).toEqual([
            'I accept, due 2027-01-31.',
            'I accept, express true.',
            'I accept, with Frame, Delivery.',
            'I accept, seen with Rousseau.',
          ])
          for (const { statement } of pads) {
            await expectSignedFrom(desk, engine, { id: 100, from: 'every-kind', statement })
          }
        })

        await test.step(`APP-PAGES-SIGNATURE-034: a statement printing a field its signer may not read is stored as she read it, on ${engine}`, async () => {
          for (const [reader, margin, total] of [
            [CLAUDE, 'I accept the quote, margin .', 'I accept 4 120 €.'],
            [OFFICE, 'I accept the quote, margin 18 %.', 'I accept 18 %.'],
          ] as const) {
            await readsAs(reader)
            for (const [from, path, statement] of [
              ['margin-read', '/statement/margin/100', margin],
              ['margin-or-total', '/statement/margin-or-total/100', total],
            ] as const) {
              expect(await drawnAt(path)).toEqual([[statement, 100]])
              await expectSignedFrom(desk, engine, { id: 100, from, statement })
            }
          }
        })

        await test.step(`APP-PAGES-SIGNATURE-032: a pad made from what she may not read is offered to who reads it, on ${engine}`, async () => {
          const below = { from: 'by-partner', statement: 'Signed among all the quotes.' }
          const withheld = [
            { from: 'by-partner', statement: 'Signed among the quotes of a partner.' },
            { from: 'one-partner', statement: 'Signed in the section of a partner.' },
            { from: 'no-margin', statement: 'Signed where there is no margin.' },
          ]
          await executeQuery('UPDATE quotes SET margin = NULL WHERE id = 100')
          for (const pad of withheld) await expectSignedFrom(desk, engine, { id: 100, ...pad })
          await readsAs(CLAUDE)
          expect(await drawnAt('/partners/quotes')).toEqual([
            [below.statement, 100],
            [below.statement, 102],
          ])
          expect(await drawnAt('/partners/100/section')).toEqual([])
          expect(await drawnAt('/office/margin/100')).toEqual([])
          await expectSignedFrom(desk, engine, { id: 100, ...below })
          for (const pad of withheld) await expectNotOffered(desk, engine, { id: 100, ...pad })
        })

        await test.step(`APP-PAGES-SIGNATURE-033: a pad on the page of a record is offered while that page is served, on ${engine}`, async () => {
          const served = {
            from: 'served-client',
            statement: 'Signed on the page of an active client.',
          }
          const client = { from: 'client-quotes', statement: 'Signed on the page of the client.' }
          const partner = { from: 'partner', statement: 'Signed on the page of a partner.' }
          expect(await statusOf('/served/clients/102')).toBe(404)
          await expectNotOffered(desk, engine, { id: 102, ...served })
          expect(await statusOf('/partners/100')).toBe(404)
          await expectNotOffered(desk, engine, { id: 100, ...partner })
          await expectSignedFrom(desk, engine, { id: 100, ...served })
          await expectSignedFrom(desk, engine, { id: 102, ...client })
          const at = new Date().toISOString()
          await executeQuery(`UPDATE clients SET deleted_at = '${at}' WHERE id = 102`)
          expect(await statusOf('/places/clients/102')).toBe(404)
          await expectNotOffered(desk, engine, { id: 102, ...client })
          await readsAs(OFFICE)
          await expectSignedFrom(desk, engine, { id: 100, ...partner })
        })

        await test.step(`APP-PAGES-SIGNATURE-031: the table decides which records are signed, and by whom, on ${engine}`, async () => {
          await startServerWithSchema(quotesSignedByTheirClient, {
            databaseEngine: engine,
            freshDatabase: true,
            mode: 'spawn',
          })
          await expectSignedWhereTheTableSays({
            createAuthenticatedUser,
            signOut,
            executeQuery,
            page,
          })
        })
      }

      await test.step('APP-PAGES-SIGNATURE-019:a signature written by sovrium seed is stored as imported', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-signature-seed-'))
        const dbPath = join(dir, 'database.db')
        await writeFile(join(dir, 'app.yaml'), SEEDED_QUOTES_CONFIG, 'utf-8')
        await mkdir(join(dir, 'seed'), { recursive: true })
        await writeFile(join(dir, 'seed', 'quotes.yaml'), SEEDED_QUOTE, 'utf-8')
        try {
          const seeded = await captureCliCommand('seed', [join(dir, 'app.yaml')], {
            env: {
              DATABASE_URL: `file:${dbPath}`,
              SOVRIUM_DATA_DIR: dir,
              AUTH_SECRET: 'spec-auth-secret-at-least-16-chars',
            },
          })
          expect(seeded.exitCode).toBe(0)
          const db = new SqliteTestManager(dbPath)
          const value = storedCell(
            (await db.executeQuery("SELECT client_signature FROM quotes WHERE reference = 'Q-018'"))
              .rows[0]?.client_signature
          )
          expect(value).toMatchObject({ version: 2, identity: { kind: 'imported' } })
          expect(value?.evidenceId).toBeUndefined()
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })
    }
  )
})
