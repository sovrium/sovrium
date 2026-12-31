/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { request as playwrightRequest } from '@playwright/test'
import { test, expect } from '@/specs/fixtures'
import { countRunsByName } from '@/specs/fixtures/automations'
import { eachDialect } from '@/specs/fixtures/dialect-parameterize'
import { asApiKey, buildMcpRequestBody, buildMcpRequestHeaders } from '@/specs/fixtures/mcp'
import { makeSolidPng } from '@/specs/fixtures/raster'
import {
  endMembershipInDatabase,
  fileRecord,
  listed,
  membershipPath,
  readJson,
} from './_organizations'
import type { AppEncoded } from '@/domain/models/app'
import type { TenantScene } from '@/specs/fixtures/organizations'
import type { AuthResult, ExecuteQueryFn, SignUpData } from '@/specs/fixtures/types'
import type { APIRequestContext, APIResponse, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Scoped API Keys
 *
 * Source story: docs/user-stories/as-developer/authentication/scoped-api-keys.md
 * Wire contract: src/domain/models/api/auth/api-keys/api-keys.ts (`apiKeyScopeSchema`)
 * Decision: a scope is chosen per key when it is minted, only narrows the
 * owner's live role, and is never edited (no app-schema key).
 *
 * -013 to -029 are the three limits (DEC-2028): named records, named
 * automations and one organisation. -017, -022, -024, -026, -028 and -029 need
 * customer organisations, so they boot the two-organisation scene
 * (`startTenantApp`) instead of the field notes.
 *
 * Isolation discipline, as in `api-keys.spec.ts`: every request made WITH A KEY
 * goes through a fresh `playwrightRequest.newContext()` with an empty cookie
 * jar, so a 200 there is the key's and nothing else's. Each refusal is paired
 * with a control the same request passes (the owner's full key), so no
 * absence can pass vacuously.
 *
 * The refusal ORACLE on the records API is a reader whose role cannot write:
 * the viewer below. A read-only key's refused write must answer exactly as
 * hers does, so the answer says nothing a viewer's would not.
 */

/** A step that does nothing: the criteria count runs, not what a run does. */
const NOOP = {
  name: 'noop',
  type: 'code',
  operator: 'runTypescript',
  props: { code: 'async function execute() { return { ok: true } }' },
} as const

/**
 * One app carries every road the criteria walk: records, MCP, files, the
 * automations a request can start (a trigger, a webhook and a function
 * endpoint called by GET, a page button), a members-only page, invite links
 * and access requests.
 */
const FIELD_NOTES_APP = {
  name: 'fieldnotes',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    apiKeys: true,
    inviteLinks: { roles: ['member', 'viewer'] },
    accessRequests: { roles: ['viewer', 'member'] },
  },
  tables: [
    {
      id: 1,
      name: 'notes',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'summary', type: 'long-text' },
      ],
      permissions: {
        read: ['admin', 'member', 'viewer'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin', 'member'],
      },
    },
    {
      // One link away from a note.
      id: 2,
      name: 'sightings',
      fields: [
        { id: 1, name: 'species', type: 'single-line-text' },
        {
          id: 2,
          name: 'note',
          type: 'relationship',
          relatedTable: 'notes',
          relationType: 'many-to-one',
        },
        { id: 3, name: 'photo', type: 'single-attachment', bucket: 'photos' },
      ],
      permissions: { read: ['admin', 'member'], create: ['admin', 'member'] },
    },
    {
      // Two links away.
      id: 3,
      name: 'measures',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' },
        {
          id: 2,
          name: 'sighting',
          type: 'relationship',
          relatedTable: 'sightings',
          relationType: 'many-to-one',
        },
      ],
      permissions: { read: ['admin', 'member'], create: ['admin', 'member'] },
    },
    {
      id: 4,
      name: 'grants',
      fields: [{ id: 1, name: 'funder', type: 'single-line-text' }],
      permissions: { read: ['admin'], create: ['admin'] },
    },
    {
      // One link away from a note, with no file: the server keeps such a table's figures between writes.
      id: 5,
      name: 'reminders',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' },
        {
          id: 2,
          name: 'note',
          type: 'relationship',
          relatedTable: 'notes',
          relationType: 'many-to-one',
        },
      ],
      permissions: { read: ['admin', 'member'], create: ['admin', 'member'] },
    },
  ],
  buckets: [
    {
      name: 'receipts',
      permissions: { upload: ['admin'], download: ['admin'], delete: ['admin'] },
    },
    {
      name: 'photos',
      permissions: { upload: ['admin', 'member'], download: ['admin', 'member'] },
    },
  ],
  automations: [
    {
      name: 'archive-notes',
      trigger: { type: 'cron', expression: '0 3 1 1 *', timezone: 'UTC' },
      actions: [NOOP],
    },
    {
      name: 'notes-digest',
      trigger: { type: 'webhook', method: 'GET', auth: { type: 'session' } },
      actions: [NOOP],
    },
    {
      name: 'survey-digest',
      trigger: { type: 'webhook', method: 'GET', path: 'survey/digest', auth: { type: 'session' } },
      actions: [NOOP],
    },
    {
      name: 'pin-survey',
      trigger: { type: 'manual' },
      actions: [NOOP],
    },
    {
      // Writes the summary of the note it is sent, and answers with the key that called.
      name: 'summarise-note',
      trigger: { type: 'webhook', method: 'POST', auth: { type: 'session' } },
      actions: [
        {
          name: 'write',
          type: 'record',
          operator: 'update',
          props: {
            table: 'notes',
            id: '{{trigger.data.body.note}}',
            data: { summary: '{{trigger.data.body.summary}}' },
          },
        },
        {
          name: 'answer',
          type: 'webhook',
          operator: 'response',
          props: {
            status: 200,
            body: {
              keyId: '{{trigger.key.id}}',
              keyName: '{{trigger.key.name}}',
              table: '{{trigger.key.scope.records.table}}',
              records: '{{trigger.key.scope.records.ids}}',
              automations: '{{trigger.key.scope.automations}}',
            },
          },
        },
      ],
    },
    {
      name: 'print-notes',
      trigger: { type: 'webhook', method: 'POST', auth: { type: 'session' } },
      actions: [NOOP],
    },
    {
      name: 'count-notes',
      trigger: { type: 'manual', requiredRole: 'member' },
      actions: [NOOP],
    },
    {
      name: 'close-season',
      trigger: { type: 'manual', requiredRole: 'member' },
      actions: [NOOP],
    },
  ],
  pages: [
    {
      name: 'survey-board',
      path: '/survey-board',
      access: 'authenticated',
      presence: true,
      components: [
        { type: 'text', element: 'h1', content: 'Survey team board' },
        {
          type: 'button',
          content: 'Pin this survey',
          action: { type: 'automation', name: 'pin-survey', inputData: { origin: 'board' } },
        },
      ],
    },
  ],
} as const

const BOOT_OPTIONS = { env: { MCP_ENABLED: 'true' } } as const

const CREATE_URL = '/api/auth/api-key/create'
const LIST_URL = '/api/auth/api-key/list'
const GET_URL = '/api/auth/api-key/get'
const UPDATE_URL = '/api/auth/api-key/update'
const DELETE_URL = '/api/auth/api-key/delete'
const SESSION_URL = '/api/auth/get-session'
const NOTES_URL = '/api/tables/notes/records'

const NOTES_SEED = `INSERT INTO notes (id, title) VALUES
  (101, 'Hedge survey, north field'),
  (102, 'Pond depth, March reading')`

/** Each criterion's people. Distinct per criterion, so the regression can walk them on one boot. */
const persona = (handle: string, name: string): SignUpData => ({
  name,
  email: `${handle}@fieldnotes.example`,
  password: 'MeadowLantern42!',
})

interface Fx {
  readonly page: Page
  readonly signUp: (data: SignUpData) => Promise<AuthResult>
  readonly signOut: () => Promise<void>
  readonly createAuthenticatedViewer: (data?: Partial<SignUpData>) => Promise<AuthResult>
  readonly createAuthenticatedAdmin: (data?: Partial<SignUpData>) => Promise<AuthResult>
  readonly executeQuery: ExecuteQueryFn
}

interface MintedKey {
  readonly id: string
  readonly key: string
  readonly scope?: unknown
}

/** Mint a key through the owner's browser session, the only path a key is minted on. */
const mint = async (page: Page, body: Readonly<Record<string, unknown>>): Promise<MintedKey> => {
  const response = await page.request.post(CREATE_URL, { data: body })
  expect(response.status(), await response.text()).toBe(200)
  return (await response.json()) as MintedKey
}

/** A request context with its own empty cookie jar — no session can leak in. */
const cookieless = async (page: Page): Promise<APIRequestContext> => {
  await page.goto('/')
  return playwrightRequest.newContext({ baseURL: new URL(page.url()).origin })
}

const keyed = (key: string) => ({ 'x-api-key': key })

/** One JSON-RPC call to `/mcp` with a key, from a cookie-free context. */
const mcp = async (
  bare: APIRequestContext,
  key: string,
  call: { readonly id: number; readonly method: string; readonly params: Record<string, unknown> }
): Promise<APIResponse> =>
  bare.post('/mcp', {
    headers: buildMcpRequestHeaders(call.method, call.params, asApiKey(key)),
    data: buildMcpRequestBody(call.id, call.method, call.params),
  })

const offeredTools = async (bare: APIRequestContext, key: string): Promise<readonly string[]> => {
  const response = await mcp(bare, key, { id: 1, method: 'tools/list', params: {} })
  expect(response.status()).toBe(200)
  const body = (await response.json()) as { result: { tools: ReadonlyArray<{ name: string }> } }
  return body.result.tools.map((tool) => tool.name).toSorted()
}

const titles = async (executeQuery: ExecuteQueryFn): Promise<readonly string[]> =>
  (await executeQuery('SELECT title FROM notes WHERE deleted_at IS NULL ORDER BY title')).rows.map(
    (row: { title: string }) => row.title
  )

/** An answer reduced to what a caller can observe of it. */
const observed = async (response: APIResponse) => ({
  status: response.status(),
  body: await response.text(),
})

// ============================================================================
// The criteria, one helper each, shared by the @spec tests and the regression
// ============================================================================

/** -001: the scope a key was minted with is the scope every read of it shows. */
async function expectScopeShownOnMintListAndRead(fx: Fx): Promise<void> {
  await fx.signUp(persona('ines.moreau', 'Ines Moreau'))

  // WHEN: Ines mints a key that only reads and works only through MCP, and one without a scope
  const scoped = await mint(fx.page, {
    name: 'Claude Desktop',
    scope: { access: 'read', surfaces: ['mcp'] },
  })
  const plain = await mint(fx.page, { name: 'Nightly export' })

  // THEN: the create answers show each key's scope, the default written out for the plain one
  expect(scoped.scope).toEqual({ access: 'read', surfaces: ['mcp'] })
  expect(plain.scope).toEqual({ access: 'full', surfaces: ['api', 'mcp'] })

  // AND: the key list shows the same two scopes
  const listed = (await (await fx.page.request.get(LIST_URL)).json()) as {
    apiKeys: ReadonlyArray<{ id: string; scope?: unknown }>
  }
  const scopeOf = (id: string) => listed.apiKeys.find((key) => key.id === id)?.scope
  expect(scopeOf(scoped.id)).toEqual({ access: 'read', surfaces: ['mcp'] })
  expect(scopeOf(plain.id)).toEqual({ access: 'full', surfaces: ['api', 'mcp'] })

  // AND: reading the scoped key back by id shows its scope
  const read = (await (await fx.page.request.get(`${GET_URL}?id=${scoped.id}`)).json()) as {
    scope?: unknown
  }
  expect(read.scope).toEqual({ access: 'read', surfaces: ['mcp'] })
  await fx.signOut()
}

/** -002: a scope the contract does not know is refused, and no key exists for it. */
async function expectMalformedScopeRefused(fx: Fx): Promise<void> {
  await fx.signUp(persona('tomas.berg', 'Tomas Berg'))
  const countKeys = async () =>
    ((await (await fx.page.request.get(LIST_URL)).json()) as { apiKeys: readonly unknown[] })
      .apiKeys.length

  // AND (control): a well-formed scope mints a key
  await mint(fx.page, { name: 'Weekly digest', scope: { access: 'read' } })
  expect(await countKeys()).toBe(1)

  // WHEN: Tomas asks for an unknown access level, no surface at all, and an unknown surface
  const unknownAccess = await fx.page.request.post(CREATE_URL, {
    data: { name: 'Deploy bot', scope: { access: 'admin' } },
  })
  const noSurface = await fx.page.request.post(CREATE_URL, {
    data: { name: 'Deploy bot', scope: { surfaces: [] } },
  })
  const unknownSurface = await fx.page.request.post(CREATE_URL, {
    data: { name: 'Deploy bot', scope: { surfaces: ['web'] } },
  })

  // THEN: each is refused with 400
  expect(unknownAccess.status()).toBe(400)
  expect(noSurface.status()).toBe(400)
  expect(unknownSurface.status()).toBe(400)

  // AND: no key was created for any of them
  expect(await countKeys()).toBe(1)
  await fx.signOut()
}

/** -003: a read-only key reads what its owner's full key reads, byte for byte. */
async function expectReadKeyReadsLikeFullKey(fx: Fx): Promise<void> {
  await fx.signUp(persona('amara.diallo', 'Amara Diallo'))
  const full = await mint(fx.page, { name: 'Survey sync' })
  const reader = await mint(fx.page, { name: 'Survey dashboard', scope: { access: 'read' } })
  const bare = await cookieless(fx.page)

  // WHEN: both keys read the notes list and one note
  const fullList = await bare.get(NOTES_URL, { headers: keyed(full.key) })
  const readList = await bare.get(NOTES_URL, { headers: keyed(reader.key) })
  const fullOne = await bare.get(`${NOTES_URL}/101`, { headers: keyed(full.key) })
  const readOne = await bare.get(`${NOTES_URL}/101`, { headers: keyed(reader.key) })

  // THEN (control): the full key reads both
  expect(fullList.status()).toBe(200)
  expect(fullOne.status()).toBe(200)
  expect(await fullList.text()).toContain('Pond depth, March reading')

  // AND: the read-only key's answers are the full key's answers
  expect(await observed(readList)).toEqual(await observed(fullList))
  expect(await observed(readOne)).toEqual(await observed(fullOne))
  await fx.signOut()
}

/** -004: every records write of a read-only key answers as a viewer's does, and writes nothing. */
async function expectReadKeyRecordWritesAnsweredAsAViewers(fx: Fx): Promise<void> {
  await fx.signUp(persona('lucas.ferreira', 'Lucas Ferreira'))
  const full = await mint(fx.page, { name: 'Survey sync' })
  const reader = await mint(fx.page, { name: 'Survey dashboard', scope: { access: 'read' } })
  await fx.signOut()

  type Write = (ctx: APIRequestContext, headers?: Record<string, string>) => Promise<APIResponse>
  const writes: ReadonlyArray<readonly [string, Write]> = [
    [
      'create',
      (ctx, headers) =>
        ctx.post(NOTES_URL, { headers, data: { fields: { title: 'Badger sett, east copse' } } }),
    ],
    [
      'update',
      (ctx, headers) =>
        ctx.patch(`${NOTES_URL}/101`, { headers, data: { fields: { title: 'Renamed by a key' } } }),
    ],
    ['delete', (ctx, headers) => ctx.delete(`${NOTES_URL}/102`, { headers })],
    [
      'batch create',
      (ctx, headers) =>
        ctx.post(`${NOTES_URL}/batch`, {
          headers,
          data: { records: [{ fields: { title: 'Kestrel nest, old barn' } }] },
        }),
    ],
    [
      'upsert',
      (ctx, headers) =>
        ctx.post(`${NOTES_URL}/upsert`, {
          headers,
          data: {
            records: [{ fields: { title: 'Hedge survey, north field' } }],
            fieldsToMergeOn: ['title'],
          },
        }),
    ],
  ]

  // GIVEN (oracle): a viewer, whose role reads the notes and writes none of them
  await fx.createAuthenticatedViewer(persona('nadia.kowalski', 'Nadia Kowalski'))
  // Control: she reads the notes, so her refusals below are of writing, not of reaching the table
  expect((await fx.page.request.get(NOTES_URL)).status()).toBe(200)
  const reference = new Map<string, { status: number; body: string }>()
  for (const [name, write] of writes) {
    reference.set(name, await observed(await write(fx.page.request)))
  }
  expect(await titles(fx.executeQuery)).toEqual([
    'Hedge survey, north field',
    'Pond depth, March reading',
  ])

  // WHEN: the read-only key attempts each write
  const bare = await cookieless(fx.page)
  for (const [name, write] of writes) {
    const answer = await observed(await write(bare, keyed(reader.key)))

    // THEN: it is answered exactly as the viewer's was
    expect(answer, name).toEqual(reference.get(name))
    expect(answer.status, name).toBeGreaterThanOrEqual(400)
  }

  // AND: nothing was written
  expect(await titles(fx.executeQuery)).toEqual([
    'Hedge survey, north field',
    'Pond depth, March reading',
  ])

  // AND (control): the owner's full key writes through the same door
  const filed = await bare.post(NOTES_URL, {
    headers: keyed(full.key),
    data: { fields: { title: 'Badger sett, east copse' } },
  })
  expect(filed.status()).toBe(201)
  await fx.executeQuery(`DELETE FROM notes WHERE title = 'Badger sett, east copse'`)
  await fx.signOut()
}

/** -005: over MCP a read-only key is offered the read tools only, and a write tool is unknown to it. */
async function expectReadKeyOfferedOnlyReadToolsOverMcp(fx: Fx): Promise<void> {
  await fx.signUp(persona('chloe.martin', 'Chloe Martin'))
  const full = await mint(fx.page, { name: 'Claude Code' })
  const reader = await mint(fx.page, { name: 'Claude Desktop', scope: { access: 'read' } })
  const bare = await cookieless(fx.page)

  // AND (control): her full key is offered every notes tool, writes included
  const fullTools = await offeredTools(bare, full.key)
  expect(fullTools).toContain('fieldnotes_notes_create')
  expect(fullTools).toContain('fieldnotes_notes_delete')

  // WHEN: the read-only key lists the tools
  const readerTools = await offeredTools(bare, reader.key)

  // THEN: only the read and list tools of the notes are offered
  expect(readerTools.filter((name) => name.startsWith('fieldnotes_notes_'))).toEqual([
    'fieldnotes_notes_list',
    'fieldnotes_notes_read',
  ])

  // WHEN: it calls the create tool by name
  const call = await mcp(bare, reader.key, {
    id: 2,
    method: 'tools/call',
    params: { name: 'fieldnotes_notes_create', arguments: { title: 'Written over MCP' } },
  })
  const unknown = await mcp(bare, reader.key, {
    id: 3,
    method: 'tools/call',
    params: { name: 'fieldnotes_hedges_create', arguments: { title: 'Written over MCP' } },
  })

  // THEN: it is answered as a tool the server does not have
  const { error } = (await call.json()) as { error?: { code: number; message: string } }
  expect(error).toEqual({ code: -32_601, message: 'Tool not found: fieldnotes_notes_create' })
  expect(((await unknown.json()) as { error?: { code: number } }).error?.code).toBe(-32_601)

  // AND: nothing was written
  expect(await titles(fx.executeQuery)).not.toContain('Written over MCP')
  await fx.signOut()
}

/** -006: an administrator's read-only key starts no run and stores no file. */
async function expectAdminReadKeyStartsNothingAndUploadsNothing(fx: Fx): Promise<void> {
  await fx.createAuthenticatedAdmin(persona('ruth.okafor', 'Ruth Okafor'))
  const full = await mint(fx.page, { name: 'Ops console script' })
  const reader = await mint(fx.page, { name: 'Ops dashboard', scope: { access: 'read' } })
  const bare = await cookieless(fx.page)
  const runsBefore = await countRunsByName(fx.executeQuery, 'archive-notes')
  const upload = (key: string, name: string) =>
    bare.post('/api/buckets/receipts/files', {
      headers: keyed(key),
      multipart: {
        file: { name, mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 fuel receipt') },
      },
    })

  // WHEN: the read-only key triggers the automation and uploads a receipt
  const triggered = await bare.post('/api/automations/archive-notes/trigger', {
    headers: keyed(reader.key),
    data: {},
  })
  const uploaded = await upload(reader.key, 'fuel-read-key.pdf')

  // THEN: both are refused
  expect(triggered.status()).toBeGreaterThanOrEqual(400)
  expect(triggered.status()).toBeLessThan(500)
  expect(uploaded.status()).toBeGreaterThanOrEqual(400)
  expect(uploaded.status()).toBeLessThan(500)

  // AND: the refused upload names no stored file
  expect(await uploaded.text()).not.toContain('fuel-read-key.pdf')

  // AND (control): her full key starts the run and stores the file through the same doors
  const fullTrigger = await bare.post('/api/automations/archive-notes/trigger', {
    headers: keyed(full.key),
    data: {},
  })
  expect(fullTrigger.status(), await fullTrigger.text()).toBe(200)
  const stored = await upload(full.key, 'fuel-full-key.pdf')
  expect(stored.status()).toBe(201)
  expect(((await stored.json()) as { key: string }).key).toContain('fuel-full-key.pdf')

  // AND: exactly one run started, the full key's
  expect(await countRunsByName(fx.executeQuery, 'archive-notes')).toBe(runsBefore + 1)
  await fx.signOut()
}

/** -007: a key authenticates only on its surfaces, and every key can still end itself. */
async function expectKeyAuthenticatesOnlyOnItsSurfaces(fx: Fx): Promise<void> {
  await fx.signUp(persona('omar.haddad', 'Omar Haddad'))
  const mcpOnly = await mint(fx.page, { name: 'Claude Desktop', scope: { surfaces: ['mcp'] } })
  const apiOnly = await mint(fx.page, { name: 'Nightly export', scope: { surfaces: ['api'] } })
  const bare = await cookieless(fx.page)
  const discover = (key: string, id: number) =>
    mcp(bare, key, { id, method: 'server/discover', params: {} })

  // WHEN: each key is presented on its own surface and on the other one
  // THEN: the MCP-only key reaches /mcp and is refused on the records API as an unknown key is
  expect((await discover(mcpOnly.key, 1)).status()).toBe(200)
  expect((await bare.get(NOTES_URL, { headers: keyed(mcpOnly.key) })).status()).toBe(401)
  expect((await bare.get(NOTES_URL, { headers: keyed('fieldnotes-unknown-key') })).status()).toBe(
    401
  )

  // AND: the API-only key reads the records and is refused at /mcp
  expect((await bare.get(NOTES_URL, { headers: keyed(apiOnly.key) })).status()).toBe(200)
  expect((await discover(apiOnly.key, 2)).status()).toBe(401)

  // AND: each still reads its own session and revokes itself
  for (const key of [mcpOnly, apiOnly]) {
    expect((await bare.get(SESSION_URL, { headers: keyed(key.key) })).status()).toBe(200)
    const revoked = await bare.post(DELETE_URL, {
      headers: keyed(key.key),
      data: { keyId: key.id },
    })
    expect(revoked.status()).toBe(200)
  }
  expect((await discover(mcpOnly.key, 3)).status()).toBe(401)
  expect((await bare.get(NOTES_URL, { headers: keyed(apiOnly.key) })).status()).toBe(401)
  await fx.signOut()
}

/** -008: no update widens a minted key, not even one the owner sends. */
async function expectScopeCannotBeWidened(fx: Fx): Promise<void> {
  await fx.signUp(persona('sofia.lindgren', 'Sofia Lindgren'))
  const reader = await mint(fx.page, { name: 'Survey dashboard', scope: { access: 'read' } })
  const bare = await cookieless(fx.page)
  const write = () =>
    bare.post(NOTES_URL, {
      headers: keyed(reader.key),
      data: { fields: { title: 'Written after the widening' } },
    })

  // AND (control): today the key's write is refused
  expect((await write()).status()).toBeGreaterThanOrEqual(400)

  // WHEN: Sofia's own session asks for full access, through the scope and through the metadata
  await fx.page.request.post(UPDATE_URL, {
    data: { keyId: reader.id, scope: { access: 'full' } },
  })
  await fx.page.request.post(UPDATE_URL, {
    data: { keyId: reader.id, metadata: { scope: { access: 'full' } } },
  })

  // THEN: the key still shows read-only
  const read = (await (await fx.page.request.get(`${GET_URL}?id=${reader.id}`)).json()) as {
    scope?: unknown
  }
  expect(read.scope).toEqual({ access: 'read', surfaces: ['api', 'mcp'] })

  // AND: its write is still refused, and nothing was written
  expect((await write()).status()).toBeGreaterThanOrEqual(400)
  expect(await titles(fx.executeQuery)).not.toContain('Written after the widening')
  await fx.signOut()
}

/** -009: a GET or HEAD to a webhook address or a function endpoint starts a run, so a read key is refused it. */
async function expectReadKeyStartsNoRunByGet(fx: Fx): Promise<void> {
  await fx.signUp(persona('elif.yilmaz', 'Elif Yilmaz'))
  const full = await mint(fx.page, { name: 'Digest bot' })
  const reader = await mint(fx.page, { name: 'Survey dashboard', scope: { access: 'read' } })
  const bare = await cookieless(fx.page)
  const addresses = [
    ['notes-digest', '/api/automations/notes-digest/webhook'],
    ['survey-digest', '/fn/survey/digest'],
  ] as const
  const runsBefore = new Map<string, number>()
  for (const [name] of addresses) {
    runsBefore.set(name, await countRunsByName(fx.executeQuery, name))
  }

  // WHEN: the read-only key calls the webhook and the function endpoint by GET and by HEAD
  for (const [name, address] of addresses) {
    const got = await bare.get(address, { headers: keyed(reader.key) })
    const headed = await bare.head(address, { headers: keyed(reader.key) })

    // THEN: both calls are refused, as for a caller the address does not admit
    expect(got.status(), `GET ${address}`).toBeGreaterThanOrEqual(400)
    expect(got.status(), `GET ${address}`).toBeLessThan(500)
    expect(headed.status(), `HEAD ${address}`).toBeGreaterThanOrEqual(400)
    expect(headed.status(), `HEAD ${address}`).toBeLessThan(500)

    // AND: no run started
    expect(await countRunsByName(fx.executeQuery, name), name).toBe(runsBefore.get(name))
  }

  // AND (control): her full key's GET starts exactly one run at each address
  for (const [name, address] of addresses) {
    const started = await bare.get(address, { headers: keyed(full.key) })
    expect(started.status(), await started.text()).toBe(200)
    expect(await countRunsByName(fx.executeQuery, name), name).toBe((runsBefore.get(name) ?? 0) + 1)
  }
  await fx.signOut()
}

/** A page's answer as a visitor's browser would first see it: the status and where it sends her. */
const pageAnswer = async (bare: APIRequestContext, headers?: Record<string, string>) => {
  const response = await bare.get('/survey-board', { headers, maxRedirects: 0 })
  return {
    status: response.status(),
    location: response.headers()['location'] ?? null,
    showsBoard: (await response.text()).includes('Survey team board'),
  }
}

/** -010: a key minted for MCP only is nobody on a page and on a page's button. */
async function expectMcpOnlyKeyIsAVisitorOnPages(fx: Fx): Promise<void> {
  await fx.signUp(persona('jonas.weber', 'Jonas Weber'))
  const full = await mint(fx.page, { name: 'Board kiosk' })
  const mcpOnly = await mint(fx.page, { name: 'Claude Desktop', scope: { surfaces: ['mcp'] } })
  const bare = await cookieless(fx.page)
  const press = (headers?: Record<string, string>) =>
    bare.post('/api/automations/pin-survey/form-action', {
      headers,
      data: { inputData: { origin: 'board' } },
    })
  const runsBefore = await countRunsByName(fx.executeQuery, 'pin-survey')

  // GIVEN (oracle): what a visitor with no credential is answered on the page and its button
  const visitorPage = await pageAnswer(bare)
  const visitorPress = await observed(await press())
  expect(visitorPage.showsBoard).toBe(false)
  expect(visitorPress.status).toBeGreaterThanOrEqual(400)

  // WHEN: the MCP-only key opens the members-only page and presses its button
  const keyPage = await pageAnswer(bare, keyed(mcpOnly.key))
  const keyPress = await observed(await press(keyed(mcpOnly.key)))

  // THEN: it is answered exactly as the visitor was, and no run started
  expect(keyPage).toEqual(visitorPage)
  expect(keyPress).toEqual(visitorPress)
  expect(await countRunsByName(fx.executeQuery, 'pin-survey')).toBe(runsBefore)

  // AND (control): her full key opens the board and its button starts one run
  expect((await pageAnswer(bare, keyed(full.key))).showsBoard).toBe(true)
  const pressed = await press(keyed(full.key))
  expect(pressed.status(), await pressed.text()).toBe(200)
  expect(await countRunsByName(fx.executeQuery, 'pin-survey')).toBe(runsBefore + 1)
  await fx.signOut()
}

/** A presence stream held open from the test process, read up to its first snapshot. */
const holdPresence = async (origin: string, key: string) => {
  const controller = new AbortController()
  const response = await fetch(`${origin}/api/realtime/presence?pagePath=%2Fsurvey-board`, {
    headers: keyed(key),
    signal: controller.signal,
  })
  const reader = response.body?.getReader()
  const decoder = new TextDecoder()
  const deadline = Date.now() + 5000
  let text = ''
  while (reader !== undefined && !text.includes('presence-sync') && Date.now() < deadline) {
    const { value, done } = await reader.read()
    if (done) break
    text += decoder.decode(value)
  }
  return { status: response.status, text, close: () => controller.abort() }
}

/** The presence snapshot a signed-in browser reads on the survey board, its stream then closed. */
const boardSnapshot = (page: Page): Promise<string> =>
  page.evaluate(async () => {
    const controller = new AbortController()
    const response = await fetch('/api/realtime/presence?pagePath=%2Fsurvey-board', {
      signal: controller.signal,
    })
    const reader = response.body?.getReader()
    const decoder = new TextDecoder()
    const deadline = Date.now() + 5000
    let text = ''
    while (reader !== undefined && !text.includes('presence-sync') && Date.now() < deadline) {
      const { value, done } = await reader.read()
      if (done) break
      text += decoder.decode(value)
    }
    controller.abort()
    return text
  })

/** -012: a read-only key may watch who is on a page, but never announces its owner there. */
async function expectReadKeyNeverAnnouncesItsOwner(fx: Fx): Promise<void> {
  await fx.signUp(persona('lena.vogt', 'Lena Vogt'))
  const full = await mint(fx.page, { name: 'Board kiosk' })
  const reader = await mint(fx.page, { name: 'Wall dashboard', scope: { access: 'read' } })
  await fx.page.goto('/')
  const origin = new URL(fx.page.url()).origin
  await fx.signOut()

  // GIVEN: Pablo, a colleague, is signed in and may open the survey board
  await fx.signUp(persona('pablo.ruiz', 'Pablo Ruiz'))
  await fx.page.goto('/')

  // WHEN: Lena's read-only key holds the board's presence stream open
  const watching = await holdPresence(origin, reader.key)

  // THEN: the key reads who is on the board
  expect(watching.status).toBe(200)
  expect(watching.text).toContain('presence-sync')

  // AND: Pablo is not told Lena is on the board
  expect(await boardSnapshot(fx.page)).not.toContain('Lena Vogt')
  watching.close()

  // AND (control): while her full key holds the stream, Pablo is told she is there
  const present = await holdPresence(origin, full.key)
  expect(present.status).toBe(200)
  expect(await boardSnapshot(fx.page)).toContain('Lena Vogt')
  present.close()
  await fx.signOut()
}

/** -011: a session cookie sent beside a key does not make the key's request a person's own. */
async function expectKeyBesideForgedCookieIsStillAKey(fx: Fx): Promise<void> {
  // GIVEN: Mateo, a member, asks to have a colleague invited
  await fx.signUp(persona('mateo.rossi', 'Mateo Rossi'))
  const asked = await fx.page.request.post('/api/auth/access-requests', {
    data: { kind: 'invite', email: 'wren.hall@fieldnotes.example', role: 'viewer' },
  })
  expect(asked.status(), await asked.text()).toBe(202)
  const requestId = ((await asked.json()) as { readonly id: string }).id
  await fx.signOut()

  // AND: Greta, an administrator, holds a full key
  await fx.createAuthenticatedAdmin(persona('greta.lund', 'Greta Lund'))
  const full = await mint(fx.page, { name: 'Team sync' })
  const links = async () =>
    (
      (await (await fx.page.request.get('/api/auth/invite-links')).json()) as {
        readonly items: readonly unknown[]
      }
    ).items.length
  const pending = async () =>
    (
      (await (await fx.page.request.get('/api/auth/access-requests')).json()) as {
        readonly items: ReadonlyArray<{ readonly id: string }>
      }
    ).items.map((item) => item.id)
  const linksBefore = await links()
  expect(await pending()).toContain(requestId)

  // WHEN: the key is sent with a made-up session cookie beside it
  const bare = await cookieless(fx.page)
  const forged = {
    ...keyed(full.key),
    cookie: 'better-auth.session_token=Zm9yZ2VkLXNlc3Npb24.made-up-signature',
  }
  const created = await bare.post('/api/auth/invite-links', {
    headers: forged,
    data: { role: 'member' },
  })
  const approved = await bare.post(`/api/auth/access-requests/${requestId}/approve`, {
    headers: forged,
  })

  // THEN: both are answered as no such route, as for the key alone
  expect(created.status()).toBe(404)
  expect(approved.status()).toBe(404)

  // AND: no link was made, and the request is still waiting
  expect(await links()).toBe(linksBefore)
  expect(await pending()).toContain(requestId)

  // AND (control): Greta's own session makes the link and approves the request
  const made = await fx.page.request.post('/api/auth/invite-links', { data: { role: 'member' } })
  expect(made.status(), await made.text()).toBe(201)
  const decided = await fx.page.request.post(`/api/auth/access-requests/${requestId}/approve`)
  expect(decided.status(), await decided.text()).toBe(200)
  await fx.signOut()
}

// ── Three more limits: named records, named automations, one organisation ───

const recordsOf = (table: string) => `/api/tables/${table}/records`

/** File a record as the person signed in on the page, and give its id back as a limit names it. */
const filed = async (
  page: Page,
  table: string,
  fields: Readonly<Record<string, unknown>>
): Promise<string> => {
  const response = await page.request.post(recordsOf(table), { data: { fields } })
  const text = await response.text()
  expect(response.status(), `filing in ${table}: ${text}`).toBe(201)
  return String((JSON.parse(text) as { readonly id: string | number }).id)
}

/** The scopes the key list shows its owner, by key id. */
const listedKeys = async (
  page: Page
): Promise<ReadonlyMap<string, Readonly<Record<string, unknown>>>> => {
  const response = await page.request.get(LIST_URL)
  expect(response.status(), await response.text()).toBe(200)
  const { apiKeys } = (await response.json()) as {
    readonly apiKeys: readonly {
      readonly id: string
      readonly scope: Readonly<Record<string, unknown>>
    }[]
  }
  return new Map(apiKeys.map(({ id, scope }) => [id, scope]))
}

/** The text of an answer that must have succeeded. */
const readText = async (
  bare: APIRequestContext,
  path: string,
  key: string,
  why = path
): Promise<string> => {
  const response = await bare.get(path, { headers: keyed(key) })
  const text = await response.text()
  expect(response.status(), `${why}: ${text.slice(0, 300)}`).toBe(200)
  return text
}

/** -013: the limits a key was minted with are the ones every read of it shows. */
async function expectLimitsShown(fx: Fx): Promise<void> {
  await fx.signUp(persona('maelle.roussel', 'Maëlle Roussel'))
  const hedge = await filed(fx.page, 'notes', { title: 'Hedge survey, mill lane' })
  const pond = await filed(fx.page, 'notes', { title: 'Pond depth, mill lane' })
  const limits = {
    records: { table: 'notes', ids: [hedge, pond] },
    automations: ['summarise-note'],
  }

  // WHEN: Maëlle mints a key limited to two notes and one automation, and one without a limit
  const limited = await mint(fx.page, { name: 'Build server', scope: limits })
  const plain = await mint(fx.page, { name: 'Nightly export' })

  // THEN: the create answer, the key list and the key read show both limits
  const shown = { access: 'full', surfaces: ['api', 'mcp'], ...limits }
  const read = async (id: string) =>
    ((await (await fx.page.request.get(`${GET_URL}?id=${id}`)).json()) as { scope?: unknown }).scope
  const list = await listedKeys(fx.page)
  expect(limited.scope).toEqual(shown)
  expect(list.get(limited.id)).toEqual(shown)
  expect(await read(limited.id)).toEqual(shown)

  // AND: the other key shows neither
  const everything = { access: 'full', surfaces: ['api', 'mcp'] }
  expect(plain.scope).toEqual(everything)
  expect(list.get(plain.id)).toEqual(everything)
  expect(await read(plain.id)).toEqual(everything)
  await fx.signOut()
}

/** -014: a limit that names nothing she can point at is no limit. */
async function expectUnusableLimitsRefused(fx: Fx): Promise<void> {
  await fx.createAuthenticatedAdmin(persona('hugo.lambert', 'Hugo Lambert'))
  const grant = await filed(fx.page, 'grants', { funder: 'Fonds Hérisson' })
  await fx.signOut()
  await fx.signUp(persona('ava.chevalier', 'Ava Chevalier'))
  const note = await filed(fx.page, 'notes', { title: 'Hedge survey, church path' })

  // GIVEN (control): well-formed limits mint a key
  await mint(fx.page, { name: 'Build server', scope: { records: { table: 'notes', ids: [note] } } })
  await mint(fx.page, { name: 'Digest bot', scope: { automations: ['summarise-note'] } })
  expect((await listedKeys(fx.page)).size).toBe(2)

  // WHEN: Ava asks for each limit the contract refuses
  const refused = {
    'no record': { records: { table: 'notes', ids: [] } },
    'the same record twice': { records: { table: 'notes', ids: [note, note] } },
    'no automation': { automations: [] },
    'the same automation twice': { automations: ['summarise-note', 'summarise-note'] },
    'automations beside a read-only access': { access: 'read', automations: ['summarise-note'] },
    'an automation the app lacks': { automations: ['summarise-badgers'] },
    'a table the app lacks': { records: { table: 'badgers', ids: ['1'] } },
    'a record nobody has': { records: { table: 'notes', ids: ['987654'] } },
    'a table she cannot read': { records: { table: 'grants', ids: [grant] } },
  }
  for (const [why, scope] of Object.entries(refused)) {
    const answer = await fx.page.request.post(CREATE_URL, { data: { name: 'Deploy bot', scope } })

    // THEN: each is refused with 400
    expect(answer.status(), why).toBe(400)
  }

  // AND: no key was created for any of them
  expect((await listedKeys(fx.page)).size).toBe(2)
  await fx.signOut()
}

/** -015: a key limited to one record knows no other record of its table. */
async function expectKeyKeepsToItsRecord(fx: Fx): Promise<void> {
  await fx.signUp(persona('noe.garnier', 'Noé Garnier'))
  const named = await filed(fx.page, 'notes', { title: 'Orchard census, plot 4' })
  const other = await filed(fx.page, 'notes', { title: 'Orchard census, plot 9' })
  const full = await mint(fx.page, { name: 'Survey sync' })
  const limited = await mint(fx.page, {
    name: 'Plot 4 robot',
    scope: { records: { table: 'notes', ids: [named] } },
  })
  const bare = await cookieless(fx.page)
  const at = (id: string) => `${NOTES_URL}/${id}`
  const rename = (key: string, id: string, title: string) =>
    bare.patch(at(id), { headers: keyed(key), data: { fields: { title } } })

  // GIVEN (control): Noé's full key reads both notes and changes the other one
  expect((await bare.get(at(named), { headers: keyed(full.key) })).status()).toBe(200)
  expect((await rename(full.key, other, 'Orchard census, plot 9 bis')).status()).toBe(200)

  // WHEN: the limited key lists, reads and changes the notes
  const list = JSON.parse(await readText(bare, NOTES_URL, limited.key)) as {
    readonly records: readonly { readonly id: string | number }[]
    readonly pagination: { readonly total: number }
  }

  // THEN: it lists, reads and changes the one it names
  expect(list.records.map(({ id }) => String(id))).toEqual([named])
  expect(list.pagination.total).toBe(1)
  expect(await readText(bare, at(named), limited.key)).toContain('Orchard census, plot 4')
  expect((await rename(limited.key, named, 'Orchard census, plot 4 bis')).status()).toBe(200)

  // AND: the other one answers as a missing one, read or changed
  const missing = '987654'
  const readOther = await observed(await bare.get(at(other), { headers: keyed(limited.key) }))
  expect(readOther.status).toBe(404)
  expect(readOther).toEqual(
    await observed(await bare.get(at(missing), { headers: keyed(limited.key) }))
  )
  const changedOther = await observed(await rename(limited.key, other, 'Taken over'))
  expect(changedOther.status).toBe(404)
  expect(changedOther).toEqual(await observed(await rename(limited.key, missing, 'Taken over')))
  expect(await titles(fx.executeQuery)).toEqual(
    expect.arrayContaining(['Orchard census, plot 4 bis', 'Orchard census, plot 9 bis'])
  )
  expect(await titles(fx.executeQuery)).not.toContain('Taken over')
  await fx.signOut()
}

const searchFor = (species: string) => `/api/search/records?q=${species}&tables=sightings`
const photoAt = (key: string) => `/api/buckets/photos/files/${encodeURIComponent(key)}`

/** -016: what links directly to the record is the key's too, by every road; what is two links away is not. */
async function expectKeyReachesDirectLinks(fx: Fx): Promise<void> {
  await fx.signUp(persona('lina.perrot', 'Lina Perrot'))
  /** One note, a sighting of it with its photograph, and a measure of that sighting. */
  const survey = async (place: string, species: string) => {
    const note = await filed(fx.page, 'notes', { title: `Heath walk, ${place}` })
    const upload = await fx.page.request.post('/api/buckets/photos/files', {
      multipart: {
        file: {
          name: `${species}.png`,
          mimeType: 'image/png',
          buffer: makeSolidPng(4, 4, [9, 99, 9]),
        },
      },
    })
    expect(upload.status(), await upload.text()).toBe(201)
    const photo = ((await upload.json()) as { readonly key: string }).key
    const sighting = await filed(fx.page, 'sightings', { species, note: Number(note), photo })
    const measure = await filed(fx.page, 'measures', {
      label: `${species} wingspan`,
      sighting: Number(sighting),
    })
    await filed(fx.page, 'reminders', { label: `Return to ${place}`, note: Number(note) })
    return { note, species, photo, sighting, measure }
  }
  const hers = await survey('north gate', 'Nightjar')
  const other = await survey('south gate', 'Woodlark')
  const full = await mint(fx.page, { name: 'Survey sync' })
  const limited = await mint(fx.page, {
    name: 'North gate robot',
    scope: { records: { table: 'notes', ids: [hers.note] } },
  })
  const bare = await cookieless(fx.page)
  const roads = {
    list: recordsOf('sightings'),
    export: '/api/tables/sightings/export?format=json',
  }
  const count = async (key: string, table = 'sightings', field = 'species') =>
    Number(
      (
        JSON.parse(
          await readText(bare, `/api/tables/${table}/aggregate?aggregate=${field}:count`, key)
        ) as { readonly aggregations: { readonly count: string | number } }
      ).aggregations.count
    )
  const found = async (key: string, species: string) =>
    (
      JSON.parse(await readText(bare, searchFor(species), key)) as {
        readonly groups: readonly { readonly records: readonly { readonly title: string }[] }[]
      }
    ).groups.flatMap(({ records }) => records.map(({ title }) => title))

  // GIVEN (control): her full key reaches both sightings by every road
  for (const road of [roads.list, roads.export]) {
    const text = await readText(bare, road, full.key)
    expect(text, road).toContain('Nightjar')
    expect(text, road).toContain('Woodlark')
  }
  expect(await found(full.key, 'Woodlark')).toEqual(['Woodlark'])
  expect(await count(full.key)).toBeGreaterThan(1)

  // WHEN: the key limited to the north gate takes the same roads
  // THEN: it finds the sighting of its note, and never the other
  for (const road of [roads.list, roads.export]) {
    const text = await readText(bare, road, limited.key)
    expect(text, road).toContain('Nightjar')
    expect(text, road).not.toContain('Woodlark')
  }
  expect(await found(limited.key, 'Nightjar')).toEqual(['Nightjar'])
  expect(await found(limited.key, 'Woodlark')).toEqual([])
  expect(await count(limited.key)).toBe(1)

  // AND: asked the same count in turn, with nothing written between, each key has its own figure
  const reminders = (key: string) => count(key, 'reminders', 'label')
  expect(await reminders(full.key), 'her full key').toBe(2)
  expect(await reminders(limited.key), 'the limited key, after the full one').toBe(1)
  expect(await reminders(full.key), 'her full key, after the limited one').toBe(2)

  // AND: it opens the photograph of that sighting only
  const status = async (key: string, path: string) =>
    (await bare.get(path, { headers: keyed(key) })).status()
  expect(await status(full.key, photoAt(other.photo))).toBe(200)
  expect(await status(limited.key, photoAt(hers.photo))).toBe(200)
  expect(await status(limited.key, photoAt(other.photo))).toBe(404)

  // AND: a sighting of another note, and a measure two links away, answer 404
  expect(await status(limited.key, `${recordsOf('sightings')}/${hers.sighting}`)).toBe(200)
  expect(await status(limited.key, `${recordsOf('sightings')}/${other.sighting}`)).toBe(404)
  expect(await status(full.key, `${recordsOf('measures')}/${hers.measure}`)).toBe(200)
  expect(await status(limited.key, `${recordsOf('measures')}/${hers.measure}`)).toBe(404)
  await fx.signOut()
}

const SUMMARISE_URL = '/api/automations/summarise-note/webhook'
const PRINT_URL = '/api/automations/print-notes/webhook'

/** -018: a key limited to one automation changes nothing by another road. */
async function expectKeyStartsItsAutomationOnly(fx: Fx): Promise<void> {
  await fx.signUp(persona('zoe.fontaine', 'Zoé Fontaine'))
  const note = await filed(fx.page, 'notes', { title: 'Bat roost, bell tower' })
  const full = await mint(fx.page, { name: 'Survey sync' })
  const limited = await mint(fx.page, {
    name: 'Summary bot',
    scope: { automations: ['summarise-note'] },
  })
  const bare = await cookieless(fx.page)
  const runs = (name: string) => countRunsByName(fx.executeQuery, name)
  const print = (key: string) => bare.post(PRINT_URL, { headers: keyed(key), data: {} })
  const file = (key: string) =>
    bare.post(NOTES_URL, {
      headers: keyed(key),
      data: { fields: { title: 'Filed by the summary bot' } },
    })
  const upload = (key: string) =>
    bare.post('/api/buckets/photos/files', {
      headers: keyed(key),
      multipart: {
        file: {
          name: 'bell-tower.png',
          mimeType: 'image/png',
          buffer: makeSolidPng(4, 4, [40, 40, 90]),
        },
      },
    })
  const before = { summarise: await runs('summarise-note'), print: await runs('print-notes') }

  // WHEN: the limited key starts its automation
  const started = await bare.post(SUMMARISE_URL, {
    headers: keyed(limited.key),
    data: { note, summary: 'Eleven pipistrelles at dusk' },
  })

  // THEN: the run started and did its work
  expect(started.status(), await started.text()).toBe(200)
  expect(await runs('summarise-note')).toBe(before.summarise + 1)
  expect(await readText(bare, `${NOTES_URL}/${note}`, full.key)).toContain('Eleven pipistrelles')

  // AND: another automation, a record and a file are each refused, and nothing is written
  expect((await print(limited.key)).status(), 'another automation').toBe(404)
  expect((await file(limited.key)).status(), 'a record').toBe(404)
  const uploaded = await upload(limited.key)
  expect(uploaded.status(), 'a file').toBe(404)
  expect(await uploaded.text()).not.toContain('bell-tower.png')
  expect(await runs('print-notes')).toBe(before.print)
  expect(await titles(fx.executeQuery)).not.toContain('Filed by the summary bot')

  // AND: it reads the notes its owner reads
  expect(await readText(bare, NOTES_URL, limited.key)).toBe(
    await readText(bare, NOTES_URL, full.key)
  )

  // AND (control): her full key does the three
  expect((await print(full.key)).ok()).toBe(true)
  expect(await runs('print-notes')).toBe(before.print + 1)
  expect((await upload(full.key)).status()).toBe(201)
  const written = await file(full.key)
  expect(written.status()).toBe(201)
  await fx.executeQuery(`DELETE FROM notes WHERE title = 'Filed by the summary bot'`)
  await fx.signOut()
}

/** -019: the limits of a key follow it into the run it starts. */
async function expectRunKeepsTheKeysLimits(fx: Fx): Promise<void> {
  await fx.signUp(persona('jules.renaud', 'Jules Renaud'))
  const named = await filed(fx.page, 'notes', { title: 'Owl boxes, east wood' })
  const other = await filed(fx.page, 'notes', { title: 'Owl boxes, west wood' })
  const full = await mint(fx.page, { name: 'Survey sync' })
  const limited = await mint(fx.page, {
    name: 'East wood robot',
    scope: { records: { table: 'notes', ids: [named] }, automations: ['summarise-note'] },
  })
  const bare = await cookieless(fx.page)
  const summarise = (key: string, note: string, summary: string) =>
    bare.post(SUMMARISE_URL, { headers: keyed(key), data: { note, summary } })
  const summaryOf = async (note: string) =>
    (
      JSON.parse(await readText(bare, `${NOTES_URL}/${note}`, full.key)) as {
        readonly fields: { readonly summary?: string | null }
      }
    ).fields.summary ?? null

  // GIVEN (control): the automation writes the summary of any note for his full key
  expect((await summarise(full.key, other, 'Three boxes, one nest')).status()).toBe(200)
  expect(await summaryOf(other)).toBe('Three boxes, one nest')

  // WHEN: the limited key starts it for its own note
  const own = await summarise(limited.key, named, 'Five boxes, two nests')
  const text = await own.text()

  // THEN: the run did its work, and read the key's id, name and limits
  expect(own.status(), text).toBe(200)
  expect(await summaryOf(named)).toBe('Five boxes, two nests')
  const answer = JSON.parse(text) as Readonly<Record<string, unknown>>
  expect(answer).toMatchObject({
    keyId: limited.id,
    keyName: 'East wood robot',
    table: 'notes',
  })
  expect(JSON.stringify(answer['records'])).toContain(named)
  expect(JSON.stringify(answer['automations'])).toContain('summarise-note')

  // AND: started for another note, its step finds no such note
  await summarise(limited.key, other, 'Rewritten by the robot')
  expect(await summaryOf(other)).toBe('Three boxes, one nest')
  await fx.signOut()
}

/** The refusal an MCP answer carries, without the id of the call. */
const refusalOf = (answer: string) =>
  (JSON.parse(answer) as { error?: { code: number; message: string } }).error

/** -020: MCP offers what the key may do, and nothing beside. */
async function expectLimitsHeldOverMcp(fx: Fx): Promise<void> {
  await fx.signUp(persona('iris.blanchard', 'Iris Blanchard'))
  const named = await filed(fx.page, 'notes', { title: 'Newt pond, quarry' })
  const other = await filed(fx.page, 'notes', { title: 'Newt pond, sawmill' })
  const full = await mint(fx.page, { name: 'Claude Code' })
  const limited = await mint(fx.page, {
    name: 'Claude Desktop',
    scope: { records: { table: 'notes', ids: [named] }, automations: ['count-notes'] },
  })
  const bare = await cookieless(fx.page)
  const call = async (key: string, name: string, args: Record<string, unknown>) => {
    const answer = await mcp(bare, key, {
      id: 7,
      method: 'tools/call',
      params: { name, arguments: args },
    })
    return answer.text()
  }

  // GIVEN (control): her full key is offered the writes and both automations, and reads both notes
  expect(await offeredTools(bare, full.key)).toEqual(
    expect.arrayContaining([
      'fieldnotes_automation_close-season',
      'fieldnotes_automation_count-notes',
      'fieldnotes_notes_create',
    ])
  )
  expect(await call(full.key, 'fieldnotes_notes_read', { id: Number(other) })).toContain('sawmill')

  // WHEN: the limited key lists the tools
  const tools = await offeredTools(bare, limited.key)

  // THEN: it is offered the read tools of its records, and the one automation it names
  expect(tools).toEqual(expect.arrayContaining(['fieldnotes_notes_list', 'fieldnotes_notes_read']))
  expect(tools.filter((name) => name.includes('_automation_'))).toEqual([
    'fieldnotes_automation_count-notes',
  ])
  expect(tools.filter((name) => /_(create|update|delete)$/.test(name))).toEqual([])

  // AND: it starts that one, and the other is a tool the server does not have
  const runs = await countRunsByName(fx.executeQuery, 'close-season')
  expect(await call(limited.key, 'fieldnotes_automation_count-notes', {})).not.toContain('"error"')
  expect(await call(limited.key, 'fieldnotes_automation_close-season', {})).toContain('-32601')
  expect(await countRunsByName(fx.executeQuery, 'close-season')).toBe(runs)

  // AND: the note it names is read, and another answers as a missing one
  expect(await call(limited.key, 'fieldnotes_notes_read', { id: Number(named) })).toContain(
    'quarry'
  )
  const answered = await call(limited.key, 'fieldnotes_notes_read', { id: Number(other) })
  expect(answered).not.toContain('sawmill')
  const missing = await call(limited.key, 'fieldnotes_notes_read', { id: 987_654 })
  expect(refusalOf(missing), missing).toBeDefined()
  expect(refusalOf(answered)).toEqual(refusalOf(missing))
  await fx.signOut()
}

/** -021: no update moves a limit. */
async function expectLimitsCannotBeMoved(fx: Fx): Promise<void> {
  await fx.signUp(persona('milo.caron', 'Milo Caron'))
  const named = await filed(fx.page, 'notes', { title: 'Swift nests, town hall' })
  const other = await filed(fx.page, 'notes', { title: 'Swift nests, library' })
  const limits = {
    records: { table: 'notes', ids: [named] },
    automations: ['summarise-note'],
  }
  const key = await mint(fx.page, { name: 'Town hall robot', scope: limits })
  const bare = await cookieless(fx.page)

  // WHEN: Milo's own session asks for another note, another automation and an organisation
  const wider = [
    { records: { table: 'notes', ids: [named, other] } },
    { automations: ['summarise-note', 'print-notes'] },
    { organization: crypto.randomUUID() },
    { access: 'full' },
  ]
  for (const scope of wider) {
    await fx.page.request.post(UPDATE_URL, { data: { keyId: key.id, scope } })
    await fx.page.request.post(UPDATE_URL, { data: { keyId: key.id, metadata: { scope } } })
  }

  // THEN: the key shows the limits it was minted with
  const shown = { access: 'full', surfaces: ['api', 'mcp'], ...limits }
  expect((await listedKeys(fx.page)).get(key.id)).toEqual(shown)

  // AND: they still hold
  const statusOf = async (path: string) =>
    (await bare.get(path, { headers: keyed(key.key) })).status()
  expect(await statusOf(`${NOTES_URL}/${named}`)).toBe(200)
  expect(await statusOf(`${NOTES_URL}/${other}`)).toBe(404)
  const printed = await countRunsByName(fx.executeQuery, 'print-notes')
  expect((await bare.post(PRINT_URL, { headers: keyed(key.key), data: {} })).status()).toBe(404)
  expect(await countRunsByName(fx.executeQuery, 'print-notes')).toBe(printed)
  await fx.signOut()
}

/** -023, the half of an app serving nobody but itself: there is no organisation to name. */
async function expectOrganizationRefusedWithoutOrganizations(fx: Fx): Promise<void> {
  await fx.signUp(persona('elsa.meunier', 'Elsa Meunier'))

  // GIVEN (control): Elsa mints a key that names none
  await mint(fx.page, { name: 'Nightly export' })

  // WHEN: she names an organisation
  const answer = await fx.page.request.post(CREATE_URL, {
    data: { name: 'Build server', scope: { organization: crypto.randomUUID() } },
  })

  // THEN: she gets 400, and no key was created
  expect(answer.status(), await answer.text()).toBe(400)
  expect((await listedKeys(fx.page)).size).toBe(1)
  await fx.signOut()
}

/** -025: a key whose every record is gone is no credential. */
async function expectKeyStopsWithItsRecords(fx: Fx): Promise<void> {
  await fx.createAuthenticatedAdmin(persona('claire.dumas', 'Claire Dumas'))
  const first = await filed(fx.page, 'notes', { title: 'Beaver dam, upper weir' })
  const second = await filed(fx.page, 'notes', { title: 'Beaver dam, lower weir' })
  const key = await mint(fx.page, {
    name: 'Weir robot',
    scope: { records: { table: 'notes', ids: [first, second] } },
  })
  const bare = await cookieless(fx.page)
  const statusOf = async (id: string) =>
    (await bare.get(`${NOTES_URL}/${id}`, { headers: keyed(key.key) })).status()
  const deleteForGood = async (id: string) => {
    const trashed = await fx.page.request.delete(`${NOTES_URL}/${id}`)
    expect(trashed.ok(), await trashed.text()).toBe(true)
    const deleted = await fx.page.request.delete(`${NOTES_URL}/${id}?permanent=true`)
    expect(deleted.ok(), await deleted.text()).toBe(true)
  }
  expect(await statusOf(first)).toBe(200)
  expect(await statusOf(second)).toBe(200)

  // WHEN: one of its two notes is deleted for good
  await deleteForGood(first)

  // THEN: it still serves the other
  expect(await statusOf(first)).toBe(404)
  expect(await statusOf(second)).toBe(200)

  // WHEN: the last one is deleted too
  await deleteForGood(second)

  // THEN: the key is refused, on the note and everywhere
  expect(await statusOf(second)).toBe(401)
  expect((await bare.get(NOTES_URL, { headers: keyed(key.key) })).status()).toBe(401)
  await fx.signOut()
}

/** -027: a key mints no key, whatever its limits. */
async function expectLimitedKeyMintsNoKey(fx: Fx): Promise<void> {
  await fx.signUp(persona('oscar.vidal', 'Oscar Vidal'))
  const note = await filed(fx.page, 'notes', { title: 'Otter tracks, ford' })
  const full = await mint(fx.page, { name: 'Survey sync' })
  const limited = {
    access: await mint(fx.page, { name: 'Reader', scope: { access: 'read' } }),
    records: await mint(fx.page, {
      name: 'Ford robot',
      scope: { records: { table: 'notes', ids: [note] } },
    }),
    automations: await mint(fx.page, {
      name: 'Summary bot',
      scope: { automations: ['summarise-note'] },
    }),
  }
  const bare = await cookieless(fx.page)
  const create = async (key: string) =>
    observed(await bare.post(CREATE_URL, { headers: keyed(key), data: { name: 'Second key' } }))
  const list = async (key: string) => observed(await bare.get(LIST_URL, { headers: keyed(key) }))

  // GIVEN (oracle): his full key reads the notes, and is refused both
  await readText(bare, NOTES_URL, full.key)
  const refusals = { create: await create(full.key), list: await list(full.key) }
  expect(refusals.create.status).toBeGreaterThanOrEqual(400)
  expect(refusals.create.status).toBeLessThan(500)
  expect(refusals.list.status).toBeGreaterThanOrEqual(400)
  expect(refusals.list.status).toBeLessThan(500)

  // WHEN: each limited key creates and lists keys
  // THEN: each is refused exactly as the full one
  for (const [limit, { key }] of Object.entries(limited)) {
    expect(await create(key), limit).toEqual(refusals.create)
    expect(await list(key), limit).toEqual(refusals.list)
  }

  // AND: no key was created
  expect((await listedKeys(fx.page)).size).toBe(4)
  await fx.signOut()
}

// ── A key in an app serving several organisations ───────────────────────────

const EVERYONE = {
  read: 'authenticated',
  create: 'authenticated',
  update: 'authenticated',
  delete: 'authenticated',
} as const

/** Survey offices sharing one app: their notes, contracts for the owner, one shared species list. */
const SURVEY_OFFICES_APP = {
  name: 'surveyoffices',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    allowSignUp: true,
    apiKeys: true,
    organizations: { sharedTables: ['species'] },
  },
  tables: [
    {
      id: 1,
      name: 'notes',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
      permissions: EVERYONE,
    },
    {
      id: 2,
      name: 'sightings',
      fields: [
        { id: 1, name: 'place', type: 'single-line-text' },
        {
          id: 2,
          name: 'note',
          type: 'relationship',
          relatedTable: 'notes',
          relationType: 'many-to-one',
        },
      ],
      permissions: EVERYONE,
    },
    {
      id: 3,
      name: 'expenses',
      fields: [{ id: 1, name: 'label', type: 'single-line-text' }],
      permissions: EVERYONE,
    },
    {
      id: 4,
      name: 'contracts',
      fields: [{ id: 1, name: 'client', type: 'single-line-text' }],
      permissions: { read: ['organization:owner'], create: ['organization:owner'] },
    },
    {
      id: 5,
      name: 'species',
      fields: [{ id: 1, name: 'latin_name', type: 'single-line-text' }],
      permissions: { read: 'authenticated', create: ['admin'] },
    },
  ],
  automations: [
    {
      name: 'print-notes',
      trigger: { type: 'webhook', method: 'POST', auth: { type: 'session' } },
      actions: [NOOP],
    },
  ],
} as const satisfies AppEncoded

const idIn = (recordPath: string): string => recordPath.split('/').at(-1) ?? ''

/** -017: beside its record, what links to it and the shared tables, every table is closed. */
async function expectOtherTablesClosed(scene: TenantScene): Promise<void> {
  const { memberA, admin } = scene.people
  const { request } = memberA
  const note = await fileRecord(request, 'notes', { title: 'Curlew count, estuary' })
  await fileRecord(request, 'sightings', { place: 'Sandbank', note: Number(idIn(note)) })
  const expense = await fileRecord(request, 'expenses', { label: 'Boat hire' })
  await fileRecord(admin.request, 'species', { latin_name: 'Numenius arquata' })
  const full = await scene.underTest.mintKey(memberA)

  // GIVEN (control): her full key reads the expenses
  expect((await full.request.get(expense)).status()).toBe(200)

  // WHEN: a key limited to the note opens each table
  const key = await scene.underTest.mintKey(memberA, {
    records: { table: 'notes', ids: [idIn(note)] },
  })

  // THEN: its own table, the one linking to it and the shared one are open
  expect(await listed(key.request, 'notes', 'title')).toEqual(['Curlew count, estuary'])
  expect(await listed(key.request, 'sightings', 'place')).toEqual(['Sandbank'])
  expect(await listed(key.request, 'species', 'latin_name')).toEqual(['Numenius arquata'])

  // AND: the expenses answer 404, the list and the record
  expect((await key.request.get('/api/tables/expenses/records')).status()).toBe(404)
  expect((await key.request.get(expense)).status()).toBe(404)
}

/** -022: a key stays in the organisation it was minted in. */
async function expectKeyStaysInItsOrganization(scene: TenantScene): Promise<void> {
  const { memberA, ownerB, both } = scene.people
  const { a, b } = scene.organizations
  const inA = await fileRecord(memberA.request, 'notes', { title: 'Heron roost, first office' })
  const inB = await fileRecord(ownerB.request, 'notes', { title: 'Heron roost, second office' })

  // GIVEN: a person of both, working in the first, who mints a key naming none
  await scene.workIn(both, a)
  const key = await scene.underTest.mintKey(both)

  // WHEN: she goes to work in the second
  await scene.workIn(both, b)

  // THEN: she reads the second one's notes, and her key still serves the first one's
  expect(await listed(both.request, 'notes', 'title')).toEqual(['Heron roost, second office'])
  expect(await listed(key.request, 'notes', 'title')).toEqual(['Heron roost, first office'])
  expect((await key.request.get(inA)).status()).toBe(200)
  expect((await key.request.get(inB)).status()).toBe(404)
}

/** -023, the half of an app serving several: only one of hers can be named. */
async function expectForeignOrganizationRefused(scene: TenantScene): Promise<void> {
  const { memberA } = scene.people
  const { a, b } = scene.organizations
  const naming = (organization: string) =>
    memberA.request.post(CREATE_URL, { data: { name: 'Build server', scope: { organization } } })

  // GIVEN (control): she mints a key in her own
  await scene.underTest.mintKey(memberA, { organization: a.id })
  const hers = () => scene.rows('auth.api_key', { reference_id: memberA.userId })
  expect(await hers()).toHaveLength(1)

  // WHEN: she names one she does not belong to, and one that does not exist
  const foreign = await observed(await naming(b.id))
  const unknown = await observed(await naming(crypto.randomUUID()))

  // THEN: both answer 404 alike, and no key was created
  expect(unknown.status).toBe(404)
  expect(foreign).toEqual(unknown)
  expect(await hers()).toHaveLength(1)
}

/** -028: the organisation a key names narrows staff too. */
async function expectStaffKeyKeepsToItsOrganization(
  scene: TenantScene,
  executeQuery: ExecuteQueryFn
): Promise<void> {
  const { ownerA, ownerB, admin, adminOwner } = scene.people
  const { b } = scene.organizations
  const inA = await fileRecord(ownerA.request, 'notes', { title: 'Plover nests, first office' })
  const inB = await fileRecord(ownerB.request, 'notes', { title: 'Plover nests, second office' })

  // GIVEN: an administrator of no organisation reads both offices, and has none to give a key
  expect((await admin.request.get(inA)).status()).toBe(200)
  expect((await admin.request.get(inB)).status()).toBe(200)
  const nowhere = await admin.request.post(CREATE_URL, { data: { name: 'Every office' } })
  expect(nowhere.status(), await nowhere.text()).toBe(404)

  // WHEN: an administrator who belongs to the second office limits a key to it
  const key = await scene.underTest.mintKey(adminOwner, { organization: b.id })

  // THEN: it reads the notes of that office, and one of the other answers as missing
  expect((await key.request.get(inB)).status()).toBe(200)
  expect((await key.request.get(inA)).status()).toBe(404)
  expect(await listed(key.request, 'notes', 'title')).not.toContain('Plover nests, first office')

  // WHEN: she no longer belongs to it, and so belongs to none, by a road that ended no key
  await scene.workIn(adminOwner, undefined)
  await endMembershipInDatabase(executeQuery, scene.dialect, adminOwner)

  // THEN: she reads both offices as staff, and the key does not follow her there: it has ended
  expect((await adminOwner.request.get(inA)).status()).toBe(200)
  expect((await key.request.get(inB)).status()).toBe(401)
  expect((await key.request.get(inA)).status()).toBe(401)
}

/** -029: and it does so on what the operator's console reads. */
async function expectStaffKeyKeepsToItInTheConsole(scene: TenantScene): Promise<void> {
  const { ownerA, ownerB, adminOwner } = scene.people
  const { b } = scene.organizations
  const inA = await fileRecord(ownerA.request, 'notes', { title: 'Dunlin flock, first office' })
  const inB = await fileRecord(ownerB.request, 'notes', { title: 'Dunlin flock, second office' })
  const fromConsole = {
    headers: { referer: new URL('/_admin/records/notes', scene.server.url).href },
  }

  // GIVEN (control): in the console, her own session reads both offices
  expect((await adminOwner.request.get(inA, fromConsole)).status()).toBe(200)
  expect((await adminOwner.request.get(inB, fromConsole)).status()).toBe(200)

  // WHEN: her key limited to the second office asks as the console does
  const key = await scene.underTest.mintKey(adminOwner, { organization: b.id })

  // THEN: it still reads that office alone
  expect((await key.request.get(inB, fromConsole)).status()).toBe(200)
  expect((await key.request.get(inA, fromConsole)).status()).toBe(404)
}

/** The survey offices, where a visit report each sends starts an automation. */
const REPORTING_OFFICES_APP: AppEncoded = {
  ...SURVEY_OFFICES_APP,
  forms: [
    {
      id: 1,
      name: 'visit-report',
      title: 'Report a visit',
      access: { require: ['admin', 'member'] },
      submitTo: { table: 'notes' },
      fields: [{ kind: 'table-field', column: 'title', required: true }],
    },
  ],
  automations: [
    ...SURVEY_OFFICES_APP.automations,
    { name: 'thank-visitor', trigger: { type: 'form', form: 'visit-report' }, actions: [NOOP] },
  ],
}

const runPath = (id: string | undefined) => `/api/admin/automations/runs/${id}`

/** -030: and it does so on the runs the console lists, reads and counts. */
async function expectStaffKeyKeepsToItsRuns(scene: TenantScene): Promise<void> {
  const { ownerA, ownerB, adminOwner } = scene.people
  const { b } = scene.organizations
  const printing = async ({ request }: { readonly request: APIRequestContext }) => {
    const started = await request.post(PRINT_URL, { data: {} })
    expect(started.ok(), await started.text()).toBe(true)
  }
  const report = async ({ request }: { readonly request: APIRequestContext }, title: string) => {
    const sent = await request.post('/api/forms/visit-report/submissions', { data: { title } })
    expect(sent.status(), await sent.text()).toBeLessThan(300)
  }
  const jsonOf = async <T>(request: APIRequestContext, path: string): Promise<T> => {
    const { status, body } = await observed(await request.get(path))
    expect(status, `${path}: ${body}`).toBe(200)
    return JSON.parse(body) as T
  }
  interface RunItem {
    readonly id: string
    readonly automationName: string
  }
  interface RunList {
    readonly items: readonly RunItem[]
    readonly total: number
  }
  const runsOf = (request: APIRequestContext, automation: string) =>
    jsonOf<RunList>(
      request,
      `/api/admin/automations/runs?limit=100&automationName=${automation}&routine=true`
    )
  const countOf = async (request: APIRequestContext): Promise<number> => {
    const { totals } = await jsonOf<{
      readonly totals: { readonly runs_24h: number; readonly routine_runs_24h: number }
    }>(request, '/api/admin/automations/overview?period=24h')
    return totals.runs_24h + totals.routine_runs_24h
  }

  // GIVEN: two print runs and a report in the first office, one of each in the second
  await printing(ownerA)
  await printing(ownerA)
  await printing(ownerB)
  await report(ownerA, 'Dunes visit, first office')
  await report(ownerB, 'Dunes visit, second office')

  // GIVEN (control): her own session reads the runs of both offices
  await expect.poll(() => countOf(adminOwner.request), { timeout: 20_000 }).toBe(5)
  const everyPrint = await runsOf(adminOwner.request, 'print-notes')
  expect(everyPrint.total).toBe(3)
  const thanks = await runsOf(adminOwner.request, 'thank-visitor')
  expect(thanks.items).toHaveLength(2)

  // WHEN: her key limited to the second office reads them
  const key = await scene.underTest.mintKey(adminOwner, { organization: b.id })

  // THEN: the list and the counts are of that office alone
  const itsPrints = await runsOf(key.request, 'print-notes')
  expect(itsPrints.items).toHaveLength(1)
  expect(itsPrints.total).toBe(1)
  expect(await countOf(key.request)).toBe(2)

  // AND: a run of it opens, and one of the other answers as missing
  const [itsPrint] = itsPrints.items
  const others = everyPrint.items.find(({ id }) => id !== itsPrint?.id)
  expect((await key.request.get(runPath(itsPrint?.id))).status()).toBe(200)
  expect((await adminOwner.request.get(runPath(others?.id))).status()).toBe(200)
  expect((await key.request.get(runPath(others?.id))).status()).toBe(404)

  // AND: so do the runs a report started
  const submissions = '/api/admin/forms/visit-report/submissions'
  interface Submission {
    readonly id: string
    readonly _admin: { readonly runs?: readonly { readonly automation: string }[] }
  }
  const all = await jsonOf<{ readonly items: readonly Submission[] }>(
    adminOwner.request,
    `${submissions}?limit=100`
  )
  const its = await jsonOf<{ readonly items: readonly Submission[] }>(
    key.request,
    `${submissions}?limit=100`
  )
  expect(all.items).toHaveLength(2)
  expect(its.items).toHaveLength(1)
  const read = await jsonOf<Submission>(key.request, `${submissions}/${its.items[0]?.id}`)
  expect(read._admin.runs?.map(({ automation }) => automation)).toEqual(['thank-visitor'])
  const foreign = all.items.find(({ id }) => id !== its.items[0]?.id)
  expect((await adminOwner.request.get(`${submissions}/${foreign?.id}`)).status()).toBe(200)
  expect((await key.request.get(`${submissions}/${foreign?.id}`)).status()).toBe(404)
}

/** The one automation of the offices stops on an internal error each time it runs. */
const PRINTING_BREAKS = { SOVRIUM_FAULT_INJECTION: 'action:print-notes' } as const

const retry = (request: APIRequestContext, run: string) =>
  request.post(`${runPath(run)}/retry`, { data: {} })

const reportOf = (request: APIRequestContext, run: string) =>
  request.get(`/api/admin/reports/runs/${run}`)

/** -031: and it starts no run of another again, nor learns how one stopped. */
async function expectStaffKeyRetriesItsRunsAlone(scene: TenantScene): Promise<void> {
  const { ownerA, ownerB, adminOwner } = scene.people
  const { a, b } = scene.organizations
  const runsIn = async (organization: { readonly id: string }) =>
    (await scene.rows('system.automation_runs', { organization_id: organization.id })).map((run) =>
      String(run['id'])
    )
  const stoppedRunOf = async (
    { request }: { readonly request: APIRequestContext },
    organization: { readonly id: string }
  ): Promise<string> => {
    await request.post(PRINT_URL, { data: {} })
    await expect.poll(() => runsIn(organization), { timeout: 20_000 }).toHaveLength(1)
    return String((await runsIn(organization))[0])
  }

  // GIVEN: a printing that stopped in each office, whose report her session opens
  const inA = await stoppedRunOf(ownerA, a)
  const inB = await stoppedRunOf(ownerB, b)
  await expect
    .poll(async () => (await reportOf(adminOwner.request, inA)).status(), { timeout: 20_000 })
    .toBe(200)

  // WHEN: her key limited to the second office asks about the one of the first, then retries it
  const key = await scene.underTest.mintKey(adminOwner, { organization: b.id })
  const report = await reportOf(key.request, inA)
  const retried = await retry(key.request, inA)

  // THEN: both answer as for a run that does not exist, and nothing starts in the first office
  expect.soft(report.status(), 'its report').toBe(404)
  expect.soft(retried.status(), `its retry: ${await retried.text()}`).toBe(404)
  expect(await runsIn(a), 'the runs of the first office').toEqual([inA])

  // AND: the run of its own office opens its report and starts again, there
  expect((await reportOf(key.request, inB)).status()).toBe(200)
  const again = await retry(key.request, inB)
  expect(again.status(), await again.text()).toBe(202)
  await expect.poll(() => runsIn(b), { timeout: 20_000 }).toHaveLength(2)

  // AND: her own session starts either again
  const hers = await retry(adminOwner.request, inA)
  expect(hers.status(), await hers.text()).toBe(202)
}

/** The page of the console showing one note, its address taken from the note's own. */
const openInConsole = async (request: APIRequestContext, note: string) =>
  observed(
    await request.get(`/_admin/records/notes/${idIn(note)}`, { headers: { accept: 'text/html' } })
  )

/** -032: and a page of the console it opens is drawn from that one. */
async function expectStaffKeyOpensItsConsolePage(scene: TenantScene): Promise<void> {
  const { ownerA, ownerB, adminOwner } = scene.people
  const { b } = scene.organizations
  const inA = await fileRecord(ownerA.request, 'notes', { title: 'Knot roost, first office' })
  const inB = await fileRecord(ownerB.request, 'notes', { title: 'Knot roost, second office' })

  // GIVEN (control): her own session opens the page of either note
  for (const [note, title] of [
    [inA, 'Knot roost, first office'],
    [inB, 'Knot roost, second office'],
  ] as const) {
    const { status, body } = await openInConsole(adminOwner.request, note)
    expect(status, title).toBe(200)
    expect(body.includes(title), title).toBe(true)
  }

  // WHEN: her key limited to the second office opens both
  const key = await scene.underTest.mintKey(adminOwner, { organization: b.id })
  const other = await openInConsole(key.request, inA)
  const its = await openInConsole(key.request, inB)

  // THEN: the page of that office's note opens, and the other answers as a note nobody has
  expect.soft(other.status, 'the note of the first office').toBe(404)
  expect.soft(other.body.includes('Knot roost, first office'), 'its title').toBe(false)
  expect(its.status, 'the note of the second office').toBe(200)
  expect(its.body.includes('Knot roost, second office')).toBe(true)
}

/** -033: and it changes nothing that serves every office. */
async function expectStaffKeyChangesNothingShared(scene: TenantScene): Promise<void> {
  const { adminOwner } = scene.people
  const { b } = scene.organizations
  const changes = {
    'pausing an automation': (request: APIRequestContext) =>
      request.post('/api/admin/automations/print-notes/pause', { data: {} }),
    'adding a short link': (request: APIRequestContext) =>
      request.post('/api/admin/links', {
        data: { slug: 'tide-tables', destination: 'https://tides.example/estuary' },
      }),
    'writing again to an address': (request: APIRequestContext) =>
      request.delete('/api/admin/email/suppressions', {
        data: { address: 'warden@reserve.example' },
      }),
  }
  const key = await scene.underTest.mintKey(adminOwner, { organization: b.id })

  // WHEN: her key limited to the second office asks for each
  // THEN: each answers as a missing one
  for (const [change, ask] of Object.entries(changes)) {
    const refused = await ask(key.request)
    expect.soft(refused.status(), `${change}: ${await refused.text()}`).toBe(404)
  }

  // AND: nothing had changed, since her own session makes each change now
  for (const [change, ask] of Object.entries(changes)) {
    const made = await ask(adminOwner.request)
    expect(made.ok(), `${change}, by her: ${made.status()} ${await made.text()}`).toBe(true)
  }
}

/** Where staff are handed what the app holds on a person. */
const copyOf = ({ userId }: { readonly userId: string }) => `/api/admin/users/${userId}/export`

/** -034: and it takes no copy of a person's data out of the app. */
async function expectStaffKeyExportsNobody(scene: TenantScene): Promise<void> {
  const { ownerA, ownerB, adminOwner } = scene.people
  const { b } = scene.organizations

  // GIVEN (control): her own session is handed the data of a person of either office
  for (const person of [ownerA, ownerB]) {
    const { status, body } = await observed(await adminOwner.request.get(copyOf(person)))
    expect(status, `${person.name}, signed in`).toBe(200)
    expect(body, `${person.name}, signed in`).toContain(person.email)
  }

  // WHEN: her key limited to the second office asks for the same
  // THEN: it is told of nobody, the people of that office included
  const key = await scene.underTest.mintKey(adminOwner, { organization: b.id })
  for (const person of [ownerA, ownerB]) {
    const { status, body } = await observed(await key.request.get(copyOf(person)))
    expect(status, `${person.name}, by the key`).toBe(404)
    expect(body.includes(person.email), `${person.name}, by the key`).toBe(false)
  }
}

/** The offices, sharing the account of a tide service, and counting the visits to their pages. */
const CONNECTED_OFFICES_APP: AppEncoded = {
  ...SURVEY_OFFICES_APP,
  analytics: true,
  connections: [
    {
      name: 'tide-service',
      type: 'oauth2',
      props: {
        clientId: 'survey-offices',
        clientSecret: 'survey-offices-secret',
        authorizationUrl: 'https://tides.example/oauth/authorize',
        tokenUrl: 'https://tides.example/oauth/token',
        scopes: ['tides.read'],
        redirectUri: 'https://surveys.example/api/connections/tide-service/callback',
        scope: 'app',
      },
    },
  ],
}

/** -035: nor does it join or cut the account of an outside service every office works with. */
async function expectStaffKeyKeepsSharedAccount(scene: TenantScene): Promise<void> {
  const { adminOwner } = scene.people
  const { b } = scene.organizations
  const key = await scene.underTest.mintKey(adminOwner, { organization: b.id })
  const joining = '/api/connections/tide-service/authorize'
  const cutting = '/api/connections/tide-service/disconnect'

  // GIVEN (control): her own session is sent to the service to join it
  const sent = await adminOwner.request.get(joining, { maxRedirects: 0 })
  expect(sent.status(), 'joining, signed in').toBe(302)

  // WHEN: her key limited to the second office asks to join it, then to cut it
  // THEN: each answers as a service the app does not have
  expect.soft((await key.request.get(joining, { maxRedirects: 0 })).status(), 'joining').toBe(404)
  expect.soft((await key.request.delete(cutting)).status(), 'cutting').toBe(404)

  // AND: her own session cuts it
  expect((await adminOwner.request.delete(cutting)).status(), 'cutting, signed in').toBe(200)
}

/** -036: nor is it told how the pages every office shares are visited. */
async function expectStaffKeyReadsNoVisits(scene: TenantScene): Promise<void> {
  const { adminOwner } = scene.people
  const { b } = scene.organizations
  const key = await scene.underTest.mintKey(adminOwner, { organization: b.id })
  const period = 'from=2026-12-01T00:00:00.000Z&to=2026-12-08T00:00:00.000Z'
  const figures = ['overview', 'pages', 'referrers', 'devices', 'campaigns', 'targets', 'events']
  for (const figure of figures) {
    const path = `/api/analytics/${figure}?${period}`
    expect((await adminOwner.request.get(path)).status(), `${figure}, signed in`).toBe(200)
    expect.soft((await key.request.get(path)).status(), `${figure}, by the key`).toBe(404)
  }
}

/** -024: a key ends with the membership it works under. */
async function expectKeyEndsWithMembership(scene: TenantScene): Promise<void> {
  const { ownerA, memberA, both } = scene.people
  const { a, b } = scene.organizations
  const keys = {
    left: await scene.underTest.mintKey(both, { organization: a.id }),
    kept: await scene.underTest.mintKey(both, { organization: b.id }),
    removed: await scene.underTest.mintKey(memberA, { organization: a.id }),
  }
  const statusOf = async (key: keyof typeof keys) =>
    (await keys[key].request.get('/api/tables/notes/records')).status()
  for (const key of ['left', 'kept', 'removed'] as const) expect(await statusOf(key), key).toBe(200)

  // WHEN: one leaves the organisation, and the owner removes the other
  const leaving = await both.request.post(`/api/organizations/${a.id}/leave`)
  expect(leaving.ok(), `leaving: ${leaving.status()} ${await leaving.text()}`).toBe(true)
  const removal = await ownerA.request.delete(await membershipPath(ownerA, a, memberA))
  expect(removal.ok(), await removal.text()).toBe(true)

  // THEN: both keys are refused with 401
  expect(await statusOf('left')).toBe(401)
  expect(await statusOf('removed')).toBe(401)

  // AND: her key in the other organisation still works
  expect(await statusOf('kept')).toBe(200)
}

/** -026: a limit takes away, so any member sets one, and none gives. */
async function expectMemberMintsForHerself(scene: TenantScene): Promise<void> {
  const { ownerA, memberA } = scene.people
  const limits = { automations: ['print-notes'] }
  await fileRecord(memberA.request, 'notes', { title: 'Seal haul-out, north beach' })

  // WHEN: a member mints a key limited to one automation
  const key = await scene.underTest.mintKey(memberA, limits)

  // THEN: it starts it, and reads what she reads
  const started = await key.request.post('/api/automations/print-notes/webhook', { data: {} })
  expect(started.ok(), await started.text()).toBe(true)
  expect(await listed(key.request, 'notes', 'title')).toEqual(['Seal haul-out, north beach'])

  // AND: what is the owner's stays closed to it
  expect((await key.request.get('/api/tables/contracts/records')).status()).toBe(404)

  // AND (control): the owner's key with the same limit opens it
  await fileRecord(ownerA.request, 'contracts', { client: 'Harbour board' })
  const owners = await scene.underTest.mintKey(ownerA, limits)
  expect(await listed(owners.request, 'contracts', 'client')).toEqual(['Harbour board'])
}

// ── A name the routes do not know ─────────────────────────────────────────

/** A refusal of the key routes: 400, its code, and the name it could not read. */
const expectNameRefused = async (response: APIResponse, name: string, why: string) => {
  const text = await response.text()
  expect(response.status(), `${why}: ${text}`).toBe(400)
  const { code, message } = JSON.parse(text) as {
    readonly code?: string
    readonly message?: string
  }
  expect(code, why).toBe('INVALID_API_KEY_SCOPE')
  expect(message, why).toContain(name)
}

/** The keys a person holds, by id, with the name, the scope and the end her list shows. */
const heldKeys = async (request: APIRequestContext) => {
  const { apiKeys } = await readJson<{
    readonly apiKeys: readonly {
      readonly id: string
      readonly name: string
      readonly scope: unknown
      readonly expiresAt: string | null
    }[]
  }>(request, LIST_URL)
  return new Map(apiKeys.map(({ id, name, scope, expiresAt }) => [id, { name, scope, expiresAt }]))
}

/** Ends every key she holds, for a step that counts them from none. */
const endHerKeys = async (request: APIRequestContext): Promise<void> => {
  for (const keyId of (await heldKeys(request)).keys()) {
    expect((await request.post(DELETE_URL, { data: { keyId } })).status()).toBe(200)
  }
}

/** -037: a scope is read whole or refused, down to the records it names. */
async function expectUnknownScopeNameRefused(scene: TenantScene): Promise<void> {
  const { memberA } = scene.people
  const { id: organization } = scene.organizations.a
  const note = idIn(
    await fileRecord(memberA.request, 'notes', { title: 'Hedge survey, quay road' })
  )
  const records = { table: 'notes', ids: [note] }
  const create = (scope: unknown) =>
    memberA.request.post(CREATE_URL, { data: { name: 'Build server', scope } })

  // WHEN: she asks for a scope holding a name it does not have
  const refused = {
    'a misspelt access': ['acces', { acces: 'read' }],
    'a misspelt list of surfaces': ['surface', { surface: ['mcp'] }],
    'a misspelt list of automations': ['automation', { automation: ['print-notes'] }],
    'a misspelt organisation': ['organisation', { organisation: organization }],
    'a limit no key has': ['tables', { tables: ['notes'] }],
    'an unknown name beside a known one': ['tables', { access: 'read', tables: ['notes'] }],
    'an unknown name inside the records': ['view', { records: { ...records, view: 'open' } }],
  } as const
  for (const [why, [name, scope]] of Object.entries(refused)) {
    // THEN: she is told which name, with 400
    await expectNameRefused(await create(scope), name, why)
  }

  // AND: no key was created for any of them
  expect((await heldKeys(memberA.request)).size).toBe(0)

  // WHEN: she asks for the names a scope has, then for an empty scope
  const limited = await create({ access: 'read', surfaces: ['api'], organization, records })
  const empty = await create({})

  // THEN: the first key has those limits, and the second none
  expect(limited.status(), await limited.text()).toBe(200)
  expect(((await limited.json()) as MintedKey).scope).toEqual({
    access: 'read',
    surfaces: ['api'],
    organization,
    records,
  })
  expect(empty.status(), await empty.text()).toBe(200)
  expect(((await empty.json()) as MintedKey).scope).toEqual({
    access: 'full',
    surfaces: ['api', 'mcp'],
    organization,
  })
}

/** -038: a limit written beside `scope`, and not in it, makes no key. */
async function expectUnknownCreateNameRefused(scene: TenantScene): Promise<void> {
  const { memberA } = scene.people
  const { a, b } = scene.organizations
  const create = (body: Readonly<Record<string, unknown>>) =>
    memberA.request.post(CREATE_URL, { data: { name: 'Build server', ...body } })

  // WHEN: she writes a limit where the route reads none
  const refused = {
    'a misspelt scope': ['scopes', { scopes: { access: 'read' } }],
    'an access outside the scope': ['access', { access: 'read' }],
    'records outside the scope': ['records', { records: { table: 'notes', ids: ['1'] } }],
    'an organisation outside the scope': ['organization', { organization: a.id }],
    'the id of an organisation outside the scope': ['organizationId', { organizationId: b.id }],
    'a misspelt lifetime': ['expires_in', { expires_in: 86_400 }],
    'an unknown name beside a scope': ['readOnly', { scope: { access: 'read' }, readOnly: true }],
  } as const
  for (const [why, [name, body]] of Object.entries(refused)) {
    // THEN: she is told which name, with 400
    await expectNameRefused(await create(body), name, why)
  }

  // AND: no key was created for any of them
  expect((await heldKeys(memberA.request)).size).toBe(0)

  // WHEN: she names what the route reads
  const minted = await create({ scope: { access: 'read' }, expiresIn: 86_400, prefix: 'build_' })

  // THEN: the key has the lifetime, the prefix and the scope she asked for
  expect(minted.status(), await minted.text()).toBe(200)
  const key = (await minted.json()) as MintedKey & { readonly expiresAt: string }
  expect(key.key).toMatch(/^build_/)
  expect(key.scope).toMatchObject({ access: 'read' })
  expect(new Date(key.expiresAt).getTime()).toBeLessThan(Date.now() + 2 * 86_400_000)
}

/** -039: an update is taken whole or refused, and never touches what a key may do. */
async function expectUnknownUpdateNameRefused(scene: TenantScene): Promise<void> {
  const { memberA } = scene.people
  const minted = await memberA.request.post(CREATE_URL, {
    data: { name: 'Build server', scope: { access: 'read' } },
  })
  expect(minted.status(), await minted.text()).toBe(200)
  const { id } = (await minted.json()) as MintedKey
  const update = (body: Readonly<Record<string, unknown>>) =>
    memberA.request.post(UPDATE_URL, { data: { keyId: id, ...body } })
  const before = (await heldKeys(memberA.request)).get(id)

  // WHEN: she sends a new name with a limit, or with a name the route does not know
  const refused = {
    'a scope': ['scope', { name: 'Deploy bot', scope: { access: 'full' } }],
    'a scope alone': ['scope', { scope: { surfaces: ['mcp'] } }],
    'an access outside a scope': ['access', { name: 'Deploy bot', access: 'read' }],
    'a misspelt lifetime': ['expires_in', { name: 'Deploy bot', expires_in: 86_400 }],
  } as const
  for (const [why, [name, body]] of Object.entries(refused)) {
    // THEN: she is told which name, with 400
    await expectNameRefused(await update(body), name, why)
  }

  // AND: the key is as it was, its name included
  expect((await heldKeys(memberA.request)).get(id)).toEqual(before)

  // WHEN: she sends the new name alone
  const renamed = await update({ name: 'Deploy bot' })

  // THEN: the key takes it, and keeps its scope
  expect(renamed.status(), await renamed.text()).toBe(200)
  expect((await heldKeys(memberA.request)).get(id)).toEqual({ ...before, name: 'Deploy bot' })
}

test.describe('US-AUTH-SCOPED-API-KEYS: a user mints a key narrower than her role', () => {
  test(
    'API-AUTH-SCOPED-API-KEYS-001: a key minted to only read through MCP shows that scope when minted, listed and read, and a key minted without one shows full access everywhere',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      signUp,
      signOut,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      executeQuery,
      startServerWithSchema,
    }) => {
      // GIVEN: the field-notes app with API keys on
      await startServerWithSchema(FIELD_NOTES_APP, BOOT_OPTIONS)
      // WHEN: the criterion's person mints her keys and uses them (in the helper)
      // THEN: the helper asserts the criterion, each refusal beside its control
      await expectScopeShownOnMintListAndRead({
        page,
        signUp,
        signOut,
        createAuthenticatedViewer,
        createAuthenticatedAdmin,
        executeQuery,
      })
    }
  )

  test(
    'API-AUTH-SCOPED-API-KEYS-002: a scope naming an unknown access level, no surface or an unknown surface is refused with 400 and creates no key',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      signUp,
      signOut,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      executeQuery,
      startServerWithSchema,
    }) => {
      // GIVEN: the field-notes app with API keys on
      await startServerWithSchema(FIELD_NOTES_APP, BOOT_OPTIONS)
      // WHEN: the criterion's person mints her keys and uses them (in the helper)
      // THEN: the helper asserts the criterion, each refusal beside its control
      await expectMalformedScopeRefused({
        page,
        signUp,
        signOut,
        createAuthenticatedViewer,
        createAuthenticatedAdmin,
        executeQuery,
      })
    }
  )

  test(
    'API-AUTH-SCOPED-API-KEYS-003: a read-only key reads the list and a single record exactly as its owner’s full key does',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      signUp,
      signOut,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      executeQuery,
      startServerWithSchema,
    }) => {
      // GIVEN: the field-notes app holding two notes
      await startServerWithSchema(FIELD_NOTES_APP, BOOT_OPTIONS)
      await executeQuery(NOTES_SEED)
      // WHEN: the criterion's person mints her keys and uses them (in the helper)
      // THEN: the helper asserts the criterion, each refusal beside its control
      await expectReadKeyReadsLikeFullKey({
        page,
        signUp,
        signOut,
        createAuthenticatedViewer,
        createAuthenticatedAdmin,
        executeQuery,
      })
    }
  )

  test(
    'API-AUTH-SCOPED-API-KEYS-004: a read-only key’s create, update, delete, batch create and upsert are each answered as a viewer’s, and nothing is written',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      signUp,
      signOut,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      executeQuery,
      startServerWithSchema,
    }) => {
      // GIVEN: the field-notes app holding two notes
      await startServerWithSchema(FIELD_NOTES_APP, BOOT_OPTIONS)
      await executeQuery(NOTES_SEED)
      // WHEN: the criterion's person mints her keys and uses them (in the helper)
      // THEN: the helper asserts the criterion, each refusal beside its control
      await expectReadKeyRecordWritesAnsweredAsAViewers({
        page,
        signUp,
        signOut,
        createAuthenticatedViewer,
        createAuthenticatedAdmin,
        executeQuery,
      })
    }
  )

  test(
    'API-AUTH-SCOPED-API-KEYS-005: over MCP a read-only key is offered only the read and list tools of a table that allows writes, and a write tool called by name is unknown to it',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      signUp,
      signOut,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      executeQuery,
      startServerWithSchema,
    }) => {
      // GIVEN: the field-notes app, with no AI-specific key, whose notes members write
      await startServerWithSchema(FIELD_NOTES_APP, BOOT_OPTIONS)
      await executeQuery(NOTES_SEED)
      // WHEN: the criterion's person mints her keys and uses them (in the helper)
      // THEN: the helper asserts the criterion, each refusal beside its control
      await expectReadKeyOfferedOnlyReadToolsOverMcp({
        page,
        signUp,
        signOut,
        createAuthenticatedViewer,
        createAuthenticatedAdmin,
        executeQuery,
      })
    }
  )

  test(
    'API-AUTH-SCOPED-API-KEYS-006: an administrator’s read-only key is refused the automation trigger and the upload, and no run starts',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      signUp,
      signOut,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      executeQuery,
      startServerWithSchema,
    }) => {
      // GIVEN: the field-notes app with its receipts bucket and its archive automation
      await startServerWithSchema(FIELD_NOTES_APP, BOOT_OPTIONS)
      // WHEN: the criterion's person mints her keys and uses them (in the helper)
      // THEN: the helper asserts the criterion, each refusal beside its control
      await expectAdminReadKeyStartsNothingAndUploadsNothing({
        page,
        signUp,
        signOut,
        createAuthenticatedViewer,
        createAuthenticatedAdmin,
        executeQuery,
      })
    }
  )

  test(
    'API-AUTH-SCOPED-API-KEYS-007: an MCP-only key is refused with 401 on the records API, an API-only key with 401 at MCP, and each still reads its own session and revokes itself',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      signUp,
      signOut,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      executeQuery,
      startServerWithSchema,
    }) => {
      // GIVEN: the field-notes app with the MCP server on
      await startServerWithSchema(FIELD_NOTES_APP, BOOT_OPTIONS)
      // WHEN: the criterion's person mints her keys and uses them (in the helper)
      // THEN: the helper asserts the criterion, each refusal beside its control
      await expectKeyAuthenticatesOnlyOnItsSurfaces({
        page,
        signUp,
        signOut,
        createAuthenticatedViewer,
        createAuthenticatedAdmin,
        executeQuery,
      })
    }
  )

  test(
    'API-AUTH-SCOPED-API-KEYS-008: an update asking for full access, from the owner’s own session, leaves a read-only key read-only and its writes refused',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      signUp,
      signOut,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      executeQuery,
      startServerWithSchema,
    }) => {
      // GIVEN: the field-notes app with API keys on
      await startServerWithSchema(FIELD_NOTES_APP, BOOT_OPTIONS)
      // WHEN: the criterion's person mints her keys and uses them (in the helper)
      // THEN: the helper asserts the criterion, each refusal beside its control
      await expectScopeCannotBeWidened({
        page,
        signUp,
        signOut,
        createAuthenticatedViewer,
        createAuthenticatedAdmin,
        executeQuery,
      })
    }
  )

  test(
    'API-AUTH-SCOPED-API-KEYS-009: a read-only key’s GET and HEAD to an automation webhook and to a function endpoint are refused and start no run, while its owner’s full key starts one',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      signUp,
      signOut,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      executeQuery,
      startServerWithSchema,
    }) => {
      // GIVEN: the field-notes app with a webhook and a function endpoint that answer GET
      await startServerWithSchema(FIELD_NOTES_APP, BOOT_OPTIONS)
      // WHEN: the criterion's person mints her keys and uses them (in the helper)
      // THEN: the helper asserts the criterion, each refusal beside its control
      await expectReadKeyStartsNoRunByGet({
        page,
        signUp,
        signOut,
        createAuthenticatedViewer,
        createAuthenticatedAdmin,
        executeQuery,
      })
    }
  )

  test(
    'API-AUTH-SCOPED-API-KEYS-010: a key minted for MCP only is answered as a visitor on a members-only page and on that page’s automation button, and starts no run',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      signUp,
      signOut,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      executeQuery,
      startServerWithSchema,
    }) => {
      // GIVEN: the field-notes app with its members-only survey board and its button
      await startServerWithSchema(FIELD_NOTES_APP, BOOT_OPTIONS)
      // WHEN: the criterion's person mints her keys and uses them (in the helper)
      // THEN: the helper asserts the criterion, each refusal beside its control
      await expectMcpOnlyKeyIsAVisitorOnPages({
        page,
        signUp,
        signOut,
        createAuthenticatedViewer,
        createAuthenticatedAdmin,
        executeQuery,
      })
    }
  )

  test(
    'API-AUTH-SCOPED-API-KEYS-011: an administrator’s key sent with a made-up session cookie is answered 404 when it makes an invite link or approves an access request, and nothing changes',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      signUp,
      signOut,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      executeQuery,
      startServerWithSchema,
    }) => {
      // GIVEN: the field-notes app with invite links and access requests on
      await startServerWithSchema(FIELD_NOTES_APP, BOOT_OPTIONS)
      // WHEN: the criterion's people ask, mint and use the key (in the helper)
      // THEN: the helper asserts the criterion, each refusal beside its control
      await expectKeyBesideForgedCookieIsStillAKey({
        page,
        signUp,
        signOut,
        createAuthenticatedViewer,
        createAuthenticatedAdmin,
        executeQuery,
      })
    }
  )

  test(
    'API-AUTH-SCOPED-API-KEYS-012: a read-only key may read who is on a page with presence, but its owner is never shown there as present because of it, while her full key shows her',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      signUp,
      signOut,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      executeQuery,
      startServerWithSchema,
    }) => {
      // GIVEN: the field-notes app, its members-only survey board showing who is on it
      await startServerWithSchema(FIELD_NOTES_APP, BOOT_OPTIONS)
      // WHEN: the criterion's people hold the board's presence open (in the helper)
      // THEN: the helper asserts the criterion, the refusal beside its control
      await expectReadKeyNeverAnnouncesItsOwner({
        page,
        signUp,
        signOut,
        createAuthenticatedViewer,
        createAuthenticatedAdmin,
        executeQuery,
      })
    }
  )

  test(
    'API-AUTH-SCOPED-API-KEYS-013: a key minted for two records and one automation shows both limits when minted, listed and read, and a key without them shows neither',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      signUp,
      signOut,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      executeQuery,
      startServerWithSchema,
    }) => {
      // GIVEN: the field-notes app with API keys on
      await startServerWithSchema(FIELD_NOTES_APP, BOOT_OPTIONS)
      // WHEN: a member mints a limited key and a plain one
      // THEN: each read of a key shows the limits it was minted with
      await expectLimitsShown({
        page,
        signUp,
        signOut,
        createAuthenticatedViewer,
        createAuthenticatedAdmin,
        executeQuery,
      })
    }
  )

  test(
    'API-AUTH-SCOPED-API-KEYS-014: a limit naming no record, a table or a record she cannot read, an automation the app lacks, a name twice, or automations on a read-only key is refused with 400 and creates no key',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      signUp,
      signOut,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      executeQuery,
      startServerWithSchema,
    }) => {
      // GIVEN: a table only administrators read, and a member with one note
      await startServerWithSchema(FIELD_NOTES_APP, BOOT_OPTIONS)
      // WHEN: she asks for each limit the contract refuses
      // THEN: each answers 400, and only her two well-formed keys exist
      await expectUnusableLimitsRefused({
        page,
        signUp,
        signOut,
        createAuthenticatedViewer,
        createAuthenticatedAdmin,
        executeQuery,
      })
    }
  )

  test(
    'API-AUTH-SCOPED-API-KEYS-015: a key limited to one record lists, reads and changes that record alone, and another record of the table answers as a missing one',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      signUp,
      signOut,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      executeQuery,
      startServerWithSchema,
    }) => {
      // GIVEN: a member with two notes and a key limited to the first
      await startServerWithSchema(FIELD_NOTES_APP, BOOT_OPTIONS)
      // WHEN: the key lists, reads and changes both
      // THEN: only the first is there for it, while her full key reaches both
      await expectKeyKeepsToItsRecord({
        page,
        signUp,
        signOut,
        createAuthenticatedViewer,
        createAuthenticatedAdmin,
        executeQuery,
      })
    }
  )

  test(
    'API-AUTH-SCOPED-API-KEYS-016: a key limited to one record reaches the records linking directly to it in lists, counts, searches, exports and files, and not a record two links away',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      signUp,
      signOut,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      executeQuery,
      startServerWithSchema,
    }) => {
      // GIVEN: two notes, each with a sighting, its photograph and a measure of it
      await startServerWithSchema(FIELD_NOTES_APP, BOOT_OPTIONS)
      // WHEN: a key limited to the first note takes each road
      // THEN: it finds the first sighting everywhere, never the second, and no measure
      await expectKeyReachesDirectLinks({
        page,
        signUp,
        signOut,
        createAuthenticatedViewer,
        createAuthenticatedAdmin,
        executeQuery,
      })
    }
  )

  test(
    'API-AUTH-SCOPED-API-KEYS-017: a key limited to one record gets 404 on every table that neither is its own nor links to it, and reads a shared table her role opens',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp }) => {
      // GIVEN: an app serving several organisations, with one shared table
      const scene = await startTenantApp(SURVEY_OFFICES_APP, {
        people: ['memberA', 'admin'],
      })
      // WHEN: a key limited to one note opens each table
      // THEN: the unrelated one answers 404, the shared one is read
      await expectOtherTablesClosed(scene)
    }
  )

  test(
    'API-AUTH-SCOPED-API-KEYS-018: a key limited to one automation starts it, is refused another automation, a record and a file, and still reads what its owner reads',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      signUp,
      signOut,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      executeQuery,
      startServerWithSchema,
    }) => {
      // GIVEN: an app with several automations and a member with a note
      await startServerWithSchema(FIELD_NOTES_APP, BOOT_OPTIONS)
      // WHEN: a key limited to one of them starts it, then tries the rest
      // THEN: the run did its work, the rest answers 404 and writes nothing
      await expectKeyStartsItsAutomationOnly({
        page,
        signUp,
        signOut,
        createAuthenticatedViewer,
        createAuthenticatedAdmin,
        executeQuery,
      })
    }
  )

  test(
    'API-AUTH-SCOPED-API-KEYS-019: a run started by a limited key reads the id, name and limits of the key, and its record steps reach only what the key may',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      signUp,
      signOut,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      executeQuery,
      startServerWithSchema,
    }) => {
      // GIVEN: an automation writing the summary of the note it is sent
      await startServerWithSchema(FIELD_NOTES_APP, BOOT_OPTIONS)
      // WHEN: a key limited to one note starts it for that note, then for another
      // THEN: the first run knows the key and writes, the second writes nothing
      await expectRunKeepsTheKeysLimits({
        page,
        signUp,
        signOut,
        createAuthenticatedViewer,
        createAuthenticatedAdmin,
        executeQuery,
      })
    }
  )

  test(
    'API-AUTH-SCOPED-API-KEYS-020: over MCP a limited key is offered the read tools and the one automation it names, and another record answers as a missing one',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      signUp,
      signOut,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      executeQuery,
      startServerWithSchema,
    }) => {
      // GIVEN: two automations started by hand and two notes
      await startServerWithSchema(FIELD_NOTES_APP, BOOT_OPTIONS)
      // WHEN: a key limited to one of each lists the tools and calls them
      // THEN: only its own are there for it
      await expectLimitsHeldOverMcp({
        page,
        signUp,
        signOut,
        createAuthenticatedViewer,
        createAuthenticatedAdmin,
        executeQuery,
      })
    }
  )

  test(
    'API-AUTH-SCOPED-API-KEYS-021: an update asking for another record, another automation or an organisation leaves the limits of a key as they were, and they still hold',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      signUp,
      signOut,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      executeQuery,
      startServerWithSchema,
    }) => {
      // GIVEN: a member whose key is limited to one note and one automation
      await startServerWithSchema(FIELD_NOTES_APP, BOOT_OPTIONS)
      // WHEN: her own session asks for more, through the scope and through the metadata
      // THEN: the key shows its first limits, and both still hold
      await expectLimitsCannotBeMoved({
        page,
        signUp,
        signOut,
        createAuthenticatedViewer,
        createAuthenticatedAdmin,
        executeQuery,
      })
    }
  )

  test(
    'API-AUTH-SCOPED-API-KEYS-022: a key minted in one organisation serves its records after its owner goes to work in another, and never the records of that other',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp }) => {
      // GIVEN: two organisations with a note each, and a person of both
      const scene = await startTenantApp(SURVEY_OFFICES_APP, {
        people: ['memberA', 'ownerB', 'both'],
      })
      // WHEN: she mints a key in the first, then works in the second
      // THEN: the key reads the note of the first only
      await expectKeyStaysInItsOrganization(scene)
    }
  )

  test(
    'API-AUTH-SCOPED-API-KEYS-023: naming an organisation she does not belong to answers 404 as an unknown one, naming any in an app without organisations answers 400, and no key is created',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      signUp,
      signOut,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      executeQuery,
      startServerWithSchema,
      startTenantApp,
    }) => {
      // GIVEN: an app serving nobody but itself
      await startServerWithSchema(FIELD_NOTES_APP, BOOT_OPTIONS)
      // WHEN: a member names an organisation for her key
      // THEN: she gets 400 and no key
      await expectOrganizationRefusedWithoutOrganizations({
        page,
        signUp,
        signOut,
        createAuthenticatedViewer,
        createAuthenticatedAdmin,
        executeQuery,
      })

      // AND: in an app serving several, one that is not hers answers 404 as an unknown one
      const scene = await startTenantApp(SURVEY_OFFICES_APP, {
        freshDatabase: true,
        people: ['memberA'],
      })
      await expectForeignOrganizationRefused(scene)
    }
  )

  test(
    'API-AUTH-SCOPED-API-KEYS-024: a key stops with 401 when its holder leaves the organisation or is removed from it, and her key in another still works',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp }) => {
      // GIVEN: a person of two organisations with a key in each, and a member with one
      const scene = await startTenantApp(SURVEY_OFFICES_APP, {
        people: ['ownerA', 'memberA', 'both'],
      })
      // WHEN: the first leaves one of them, and the owner removes the second
      // THEN: both keys of that organisation answer 401, the third still works
      await expectKeyEndsWithMembership(scene)
    }
  )

  test(
    'API-AUTH-SCOPED-API-KEYS-025: a key whose every named record is deleted for good stops with 401, and serves the remaining one until then',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      signUp,
      signOut,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      executeQuery,
      startServerWithSchema,
    }) => {
      // GIVEN: an administrator with a key limited to two notes
      await startServerWithSchema(FIELD_NOTES_APP, BOOT_OPTIONS)
      // WHEN: she deletes one for good, then the other
      // THEN: the key serves the second note, then is refused
      await expectKeyStopsWithItsRecords({
        page,
        signUp,
        signOut,
        createAuthenticatedViewer,
        createAuthenticatedAdmin,
        executeQuery,
      })
    }
  )

  test(
    'API-AUTH-SCOPED-API-KEYS-026: a member who is not the owner mints a limited key for herself, and it opens nothing reserved to the owner',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp }) => {
      // GIVEN: a table reserved to organization:owner, an owner and a member
      const scene = await startTenantApp(SURVEY_OFFICES_APP, {
        people: ['ownerA', 'memberA'],
      })
      // WHEN: each mints a key limited to one automation
      // THEN: both start it, and only the key of the owner reads that table
      await expectMemberMintsForHerself(scene)
    }
  )

  test(
    'API-AUTH-SCOPED-API-KEYS-027: a key with any limit is refused when it creates or lists keys, exactly as a full one is',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      signUp,
      signOut,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      executeQuery,
      startServerWithSchema,
    }) => {
      // GIVEN: a member with a full key and three limited ones
      await startServerWithSchema(FIELD_NOTES_APP, BOOT_OPTIONS)
      // WHEN: each creates and lists keys
      // THEN: each answer is that of the full key, and no key was created
      await expectLimitedKeyMintsNoKey({
        page,
        signUp,
        signOut,
        createAuthenticatedViewer,
        createAuthenticatedAdmin,
        executeQuery,
      })
    }
  )

  test(
    'API-AUTH-SCOPED-API-KEYS-028: an administrator’s key limited to an organisation reads that one alone, and never becomes a key to all of them once she belongs to none',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp, executeQuery }) => {
      // GIVEN: a note in each office, an administrator of the second and one of none
      const scene = await startTenantApp(SURVEY_OFFICES_APP, {
        people: ['ownerA', 'ownerB', 'admin', 'adminOwner'],
      })
      // WHEN: a key naming the second office reads, before and after she belongs to it
      // THEN: that office alone, then 401
      await expectStaffKeyKeepsToItsOrganization(scene, executeQuery)
    }
  )

  test(
    'API-AUTH-SCOPED-API-KEYS-029: an administrator’s key limited to an organisation reads that one alone on what the console reads too',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp }) => {
      // GIVEN: a note in each office, and an administrator who owns the second
      const scene = await startTenantApp(SURVEY_OFFICES_APP, {
        people: ['ownerA', 'ownerB', 'adminOwner'],
      })
      // WHEN: her session, then her key naming the second, ask as a page of the console does
      // THEN: her session reads both, and the key the second alone
      await expectStaffKeyKeepsToItInTheConsole(scene)
    }
  )

  test(
    'API-AUTH-SCOPED-API-KEYS-030: an administrator’s key limited to an organisation reads the runs of that one alone in the console',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp }) => {
      // GIVEN: runs and form reports in each office, and an administrator who owns the second
      const scene = await startTenantApp(REPORTING_OFFICES_APP, {
        people: ['ownerA', 'ownerB', 'adminOwner'],
      })
      // WHEN: her session, then her key naming the second, read the runs in the console
      // THEN: her session reads both, and the key the list, the run, the counts and the report of the second
      await expectStaffKeyKeepsToItsRuns(scene)
    }
  )

  eachDialect('A key naming one organisation, in the console', (dialect) => {
    test(
      'API-AUTH-SCOPED-API-KEYS-031: an administrator’s key limited to an organisation retries a run of that one alone, and opens the report of no other',
      { tag: ['@spec', '@domain:auth'] },
      async ({ startTenantApp }) => {
        // GIVEN: a run that stopped on an internal error in each office
        const scene = await startTenantApp(SURVEY_OFFICES_APP, {
          databaseEngine: dialect,
          mode: 'spawn',
          people: ['ownerA', 'ownerB', 'adminOwner'],
          env: PRINTING_BREAKS,
        })
        // WHEN: her key naming the second asks for the report and the retry of the first one's
        // THEN: 404 to both and nothing starts, while those of the second answer
        await expectStaffKeyRetriesItsRunsAlone(scene)
      }
    )

    test(
      'API-AUTH-SCOPED-API-KEYS-032: the page of a record in the console, opened with an administrator’s key limited to an organisation, answers 404 for a record of another',
      { tag: ['@spec', '@domain:auth'] },
      async ({ startTenantApp }) => {
        // GIVEN: a note in each office
        const scene = await startTenantApp(SURVEY_OFFICES_APP, {
          databaseEngine: dialect,
          mode: 'spawn',
          people: ['ownerA', 'ownerB', 'adminOwner'],
        })
        // WHEN: her session, then her key naming the second, open the page of each
        // THEN: her session opens both, and the key the second alone
        await expectStaffKeyOpensItsConsolePage(scene)
      }
    )

    test(
      'API-AUTH-SCOPED-API-KEYS-033: an administrator’s key limited to an organisation changes nothing that serves the whole app',
      { tag: ['@spec', '@domain:auth'] },
      async ({ startTenantApp }) => {
        // GIVEN: an administrator who owns the second office
        const scene = await startTenantApp(SURVEY_OFFICES_APP, {
          databaseEngine: dialect,
          mode: 'spawn',
          people: ['adminOwner'],
        })
        // WHEN: her key naming it pauses an automation, adds a short link and lifts a suppressed address
        // THEN: each answers 404, and her own session then makes each change
        await expectStaffKeyChangesNothingShared(scene)
      }
    )

    test(
      'API-AUTH-SCOPED-API-KEYS-034: an administrator’s key limited to an organisation is handed the data of nobody',
      { tag: ['@spec', '@domain:auth'] },
      async ({ startTenantApp }) => {
        // GIVEN: an owner in each office, and an administrator who owns the second
        const scene = await startTenantApp(SURVEY_OFFICES_APP, {
          databaseEngine: dialect,
          mode: 'spawn',
          people: ['ownerA', 'ownerB', 'adminOwner'],
        })
        // WHEN: her session, then her key naming the second, asks for a copy of what the app holds on each owner
        // THEN: her session is handed both, and the key 404
        await expectStaffKeyExportsNobody(scene)
      }
    )

    test(
      'API-AUTH-SCOPED-API-KEYS-035: an administrator’s key limited to an organisation neither joins nor cuts the account of a service the whole app shares',
      { tag: ['@spec', '@domain:auth'] },
      async ({ startTenantApp }) => {
        // GIVEN: a tide service every office reads through one account
        const scene = await startTenantApp(CONNECTED_OFFICES_APP, {
          databaseEngine: dialect,
          mode: 'spawn',
          people: ['adminOwner'],
        })
        // WHEN: her key naming the second office joins it, then cuts it
        // THEN: each answers 404, and her own session does both
        await expectStaffKeyKeepsSharedAccount(scene)
      }
    )

    test(
      'API-AUTH-SCOPED-API-KEYS-036: an administrator’s key limited to an organisation is told nothing of the visits to the app',
      { tag: ['@spec', '@domain:auth'] },
      async ({ startTenantApp }) => {
        // GIVEN: an app counting the visits to its pages
        const scene = await startTenantApp(CONNECTED_OFFICES_APP, {
          databaseEngine: dialect,
          mode: 'spawn',
          people: ['adminOwner'],
        })
        // WHEN: her session, then her key naming the second office, asks for each figure
        // THEN: her session is answered, and the key 404
        await expectStaffKeyReadsNoVisits(scene)
      }
    )
  })

  // ==========================================================================
  // The file's one regression: one boot, every criterion as a step, each with
  // its own people so the steps never share a key.
  // ==========================================================================

  test(
    'API-AUTH-SCOPED-API-KEYS-REGRESSION: a user mints scoped keys, reads with them, is refused every write and every other surface, and cannot widen them',
    { tag: '@regression' },
    async ({
      page,
      signUp,
      signOut,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      executeQuery,
      startServerWithSchema,
      startTenantApp,
    }) => {
      const fx: Fx = {
        page,
        signUp,
        signOut,
        createAuthenticatedViewer,
        createAuthenticatedAdmin,
        executeQuery,
      }
      // One second: each step signs up its own people, more in a row than the default window allows
      await startServerWithSchema(FIELD_NOTES_APP, { ...BOOT_OPTIONS, rateLimitWindowSeconds: 1 })
      await executeQuery(NOTES_SEED)

      await test.step('API-AUTH-SCOPED-API-KEYS-001: a key minted to only read through MCP shows that scope when minted, listed and read', async () => {
        await expectScopeShownOnMintListAndRead(fx)
      })

      await test.step('API-AUTH-SCOPED-API-KEYS-002: a malformed scope is refused with 400 and creates no key', async () => {
        await expectMalformedScopeRefused(fx)
      })

      await test.step('API-AUTH-SCOPED-API-KEYS-003: a read-only key reads exactly as its owner’s full key does', async () => {
        await expectReadKeyReadsLikeFullKey(fx)
      })

      await test.step('API-AUTH-SCOPED-API-KEYS-004: a read-only key’s records writes are answered as a viewer’s, and nothing is written', async () => {
        await expectReadKeyRecordWritesAnsweredAsAViewers(fx)
      })

      await test.step('API-AUTH-SCOPED-API-KEYS-005: over MCP a read-only key is offered only the read and list tools', async () => {
        await expectReadKeyOfferedOnlyReadToolsOverMcp(fx)
      })

      await test.step('API-AUTH-SCOPED-API-KEYS-006: an administrator’s read-only key starts no run and uploads no file', async () => {
        await expectAdminReadKeyStartsNothingAndUploadsNothing(fx)
      })

      await test.step('API-AUTH-SCOPED-API-KEYS-007: a key authenticates only on its surfaces, and each still ends itself', async () => {
        await expectKeyAuthenticatesOnlyOnItsSurfaces(fx)
      })

      await test.step('API-AUTH-SCOPED-API-KEYS-008: the owner cannot widen a minted key', async () => {
        await expectScopeCannotBeWidened(fx)
      })

      await test.step('API-AUTH-SCOPED-API-KEYS-009: a read-only key’s GET to a webhook or a function endpoint starts no run', async () => {
        await expectReadKeyStartsNoRunByGet(fx)
      })

      await test.step('API-AUTH-SCOPED-API-KEYS-010: an MCP-only key is a visitor on a members-only page and its button', async () => {
        await expectMcpOnlyKeyIsAVisitorOnPages(fx)
      })

      await test.step('API-AUTH-SCOPED-API-KEYS-011: a key beside a made-up session cookie is still a key', async () => {
        await expectKeyBesideForgedCookieIsStillAKey(fx)
      })

      await test.step('API-AUTH-SCOPED-API-KEYS-012: a read-only key watches presence without being shown', async () => {
        await expectReadKeyNeverAnnouncesItsOwner(fx)
      })

      await test.step('API-AUTH-SCOPED-API-KEYS-013: a key shows the records and automations it is limited to', async () => {
        await expectLimitsShown(fx)
      })

      await test.step('API-AUTH-SCOPED-API-KEYS-014: a limit that cannot hold is refused with 400 and creates no key', async () => {
        await expectUnusableLimitsRefused(fx)
      })

      await test.step('API-AUTH-SCOPED-API-KEYS-015: a key limited to one record keeps to it', async () => {
        await expectKeyKeepsToItsRecord(fx)
      })

      await test.step('API-AUTH-SCOPED-API-KEYS-016: it reaches the records linking directly to its own, and no further', async () => {
        await expectKeyReachesDirectLinks(fx)
      })

      await test.step('API-AUTH-SCOPED-API-KEYS-018: a key limited to one automation starts that one and changes nothing else', async () => {
        await expectKeyStartsItsAutomationOnly(fx)
      })

      await test.step('API-AUTH-SCOPED-API-KEYS-019: the limits of a key follow it into the run it starts', async () => {
        await expectRunKeepsTheKeysLimits(fx)
      })

      await test.step('API-AUTH-SCOPED-API-KEYS-020: over MCP a limited key is offered its own tools, and another record answers as a missing one', async () => {
        await expectLimitsHeldOverMcp(fx)
      })

      await test.step('API-AUTH-SCOPED-API-KEYS-021: no update moves a limit', async () => {
        await expectLimitsCannotBeMoved(fx)
      })

      await test.step('API-AUTH-SCOPED-API-KEYS-023: an app without organisations has none to name', async () => {
        await expectOrganizationRefusedWithoutOrganizations(fx)
      })

      await test.step('API-AUTH-SCOPED-API-KEYS-025: a key stops with the last record it names', async () => {
        await expectKeyStopsWithItsRecords(fx)
      })

      await test.step('API-AUTH-SCOPED-API-KEYS-027: a limited key creates and lists no key', async () => {
        await expectLimitedKeyMintsNoKey(fx)
      })

      // ── The organisation a key works in: an app serving several
      const scene = await startTenantApp(SURVEY_OFFICES_APP, {
        databaseEngine: 'postgres',
        freshDatabase: true,
        people: ['ownerA', 'memberA', 'ownerB', 'both', 'admin', 'adminOwner'],
      })

      await test.step('API-AUTH-SCOPED-API-KEYS-022: a key keeps to the organisation it was minted in', async () => {
        await expectKeyStaysInItsOrganization(scene)
      })

      await test.step('API-AUTH-SCOPED-API-KEYS-023: an organisation that is not hers answers 404 as an unknown one', async () => {
        await expectForeignOrganizationRefused(scene)
      })

      await test.step('API-AUTH-SCOPED-API-KEYS-017: every table that is neither its own nor linked to it is closed, and a shared one is read', async () => {
        await expectOtherTablesClosed(scene)
      })

      await test.step('API-AUTH-SCOPED-API-KEYS-024: a key ends with the membership it was minted in', async () => {
        await expectKeyEndsWithMembership(scene)
      })

      await test.step('API-AUTH-SCOPED-API-KEYS-029: and it does so on what the console reads too', async () => {
        await expectStaffKeyKeepsToItInTheConsole(scene)
      })

      // Last on this scene: it ends the administrator's membership.
      await test.step('API-AUTH-SCOPED-API-KEYS-028: an administrator’s key keeps to the organisation it names', async () => {
        await expectStaffKeyKeepsToItsOrganization(scene, executeQuery)
      })

      // Rebooted: -026 reads whole lists, which the steps above have added to
      const untouched = await startTenantApp(SURVEY_OFFICES_APP, {
        databaseEngine: 'postgres',
        freshDatabase: true,
        people: ['ownerA', 'memberA'],
      })

      await test.step('API-AUTH-SCOPED-API-KEYS-026: a member mints a limited key for herself, and it opens nothing of the owner’s', async () => {
        await expectMemberMintsForHerself(untouched)
      })

      await test.step('API-AUTH-SCOPED-API-KEYS-037: a scope holding a name it does not have creates no key', async () => {
        await endHerKeys(untouched.people.memberA.request)
        await expectUnknownScopeNameRefused(untouched)
      })

      await test.step('API-AUTH-SCOPED-API-KEYS-038: nor does a name the route does not know beside the scope', async () => {
        await endHerKeys(untouched.people.memberA.request)
        await expectUnknownCreateNameRefused(untouched)
      })

      await test.step('API-AUTH-SCOPED-API-KEYS-039: an update holding one changes nothing', async () => {
        await expectUnknownUpdateNameRefused(untouched)
      })

      await test.step('API-AUTH-SCOPED-API-KEYS-030: an administrator’s key reads the runs of its organisation alone in the console', async () => {
        // Another app: the visit report of each office starts an automation
        const reporting = await startTenantApp(REPORTING_OFFICES_APP, {
          databaseEngine: 'postgres',
          freshDatabase: true,
          people: ['ownerA', 'ownerB', 'adminOwner'],
        })
        await expectStaffKeyKeepsToItsRuns(reporting)
      })

      // Rebooted: the first run of an automation stops on an internal error there
      const offices = await test.step('Setup: the offices, where printing breaks', () =>
        startTenantApp(CONNECTED_OFFICES_APP, {
          databaseEngine: 'postgres',
          mode: 'spawn',
          freshDatabase: true,
          people: ['ownerA', 'ownerB', 'adminOwner'],
          env: PRINTING_BREAKS,
        }))

      await test.step('API-AUTH-SCOPED-API-KEYS-031: it retries a run of its organisation alone', async () => {
        await expectStaffKeyRetriesItsRunsAlone(offices)
      })

      await test.step('API-AUTH-SCOPED-API-KEYS-032: the page of a record in the console', async () => {
        await expectStaffKeyOpensItsConsolePage(offices)
      })

      await test.step('API-AUTH-SCOPED-API-KEYS-034: it is handed the data of nobody', async () => {
        await expectStaffKeyExportsNobody(offices)
      })

      await test.step('API-AUTH-SCOPED-API-KEYS-035: it neither joins nor cuts a shared account', async () => {
        await expectStaffKeyKeepsSharedAccount(offices)
      })

      await test.step('API-AUTH-SCOPED-API-KEYS-036: it is told nothing of the visits', async () => {
        await expectStaffKeyReadsNoVisits(offices)
      })

      // Last on this app: it pauses an automation.
      await test.step('API-AUTH-SCOPED-API-KEYS-033: it changes nothing that serves the whole app', async () => {
        await expectStaffKeyChangesNothingShared(offices)
      })
    }
  )
})

eachDialect('US-AUTH-SCOPED-API-KEYS: a name the key routes do not know', (dialect) => {
  test(
    'API-AUTH-SCOPED-API-KEYS-037: a scope holding a name it does not have, down to the records it names, is refused with 400 and creates no key, and an empty scope makes a full one',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp }) => {
      // GIVEN: a member of an organisation, with a note she reads
      const scene = await startTenantApp(SURVEY_OFFICES_APP, {
        databaseEngine: dialect,
        mode: 'spawn',
        people: ['ownerA', 'memberA'],
      })
      // WHEN: she asks for scopes with an unknown name, alone and beside known ones (in the helper)
      // THEN: 400 naming it and no key, while the names a scope has make the key they describe
      await expectUnknownScopeNameRefused(scene)
    }
  )

  test(
    'API-AUTH-SCOPED-API-KEYS-038: a creation holding a name the route does not know beside the scope, or an organisation outside it, is refused with 400 and creates no key',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp }) => {
      // GIVEN: a member of one organisation in an app serving two
      const scene = await startTenantApp(SURVEY_OFFICES_APP, {
        databaseEngine: dialect,
        mode: 'spawn',
        people: ['ownerA', 'memberA'],
      })
      // WHEN: she writes a limit beside the scope, or misspells the scope itself (in the helper)
      // THEN: 400 naming it and no key, while the lifetime and the prefix are taken as before
      await expectUnknownCreateNameRefused(scene)
    }
  )

  test(
    'API-AUTH-SCOPED-API-KEYS-039: an update naming a limit, or any name the route does not know, is refused with 400 and changes nothing, the new name sent with it included',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startTenantApp }) => {
      // GIVEN: a member holding a read-only key
      const scene = await startTenantApp(SURVEY_OFFICES_APP, {
        databaseEngine: dialect,
        mode: 'spawn',
        people: ['ownerA', 'memberA'],
      })
      // WHEN: she renames it and names a limit in the same update (in the helper)
      // THEN: 400 naming it and the key as it was, while the new name alone is taken
      await expectUnknownUpdateNameRefused(scene)
    }
  )
})
