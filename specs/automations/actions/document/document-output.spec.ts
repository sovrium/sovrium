/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, freshOnFirstBoot } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import { RENDERER_OFF } from '@/specs/fixtures/documents'
import { makeTestPng } from '@/specs/fixtures/image'
import { BUNDLE_BYTES, BUNDLE_KEY, type DeskFixtures } from '../file/staff-file-desk'
import type { AppEncoded } from '@/domain/models/app'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for the Document Output contract
 *
 * User Story: US-AUTOMATIONS-ACTIONS-DOCUMENT-OUTPUT
 *
 * One writer serves every `document/*` and `pdf/*` operator, so its rules are
 * specified once, through `document/generateImage` with an SVG template — the
 * one generator that needs no engine (every spec runs with the renderer OFF).
 *
 * Membership of a bucket is asserted through the bucket's own file route
 * (`GET /api/buckets/<bucket>/files/<key>`), and a record attachment through
 * the URL the records API signs for it — never only through the step result,
 * which could name a bucket the file was never written into.
 *
 * A generated file is either attached to a record or temporary (DEC-355): a
 * `bucket` without `attachTo` is refused by `validate`, and a temporary
 * output's `key` lands under `tmp/automations/`. The specs that exercise
 * `ifExists` on a temporary file therefore read the key from the step result
 * and compare it with its prefix removed.
 */

/**
 * The webhook timeout for the run that probes every numbered name up to the
 * `ifExists: suffix` limit (1,000 storage lookups). One such run can outlast the
 * default 10 s request limit on a loaded machine although it behaves correctly.
 */
const SUFFIX_LIMIT_PROBE_TIMEOUT = 60_000

/** A badge whose content changes with the attendee, so two renders differ byte for byte. */
const BADGE_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="315" viewBox="0 0 600 315">' +
  '<rect width="600" height="315" fill="#0f172a"/>' +
  '<text x="30" y="160" font-size="40" fill="#ffffff">{{attendee.name}}</text>' +
  '</svg>'

/** One automation per `[name, output]`, each rendering a badge into that output. */
const outputApp = (
  automations: readonly (readonly [string, Record<string, unknown>])[]
): AppEncoded =>
  ({
    name: 'events-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    buckets: [{ name: 'badges' }, { name: 'archive' }],
    tables: [
      {
        id: 1,
        name: 'attendees',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          { id: 2, name: 'badge', type: 'single-attachment', bucket: 'badges' },
          { id: 3, name: 'gallery', type: 'multiple-attachments', bucket: 'badges' },
        ],
      },
      {
        id: 2,
        name: 'sponsors',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          { id: 2, name: 'logo', type: 'single-attachment', bucket: 'badges' },
        ],
      },
    ],
    automations: automations.map(([name, output]) => ({
      name,
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'render',
          type: 'document',
          operator: 'generateImage',
          props: {
            template: { inline: BADGE_SVG },
            data: { attendee: '{{trigger.data}}' },
            output: { filename: 'badge.png', ...output },
          },
        },
        respondWithStepOutput('{{steps.render}}'),
      ],
    })),
  }) as AppEncoded

/**
 * Run one automation and return the webhook's status and the step result.
 * `timeout` overrides the request's own limit, which otherwise inherits the
 * config's `actionTimeout` (10 s locally).
 */
const render = async (
  request: APIRequestContext,
  automation: string,
  data: Record<string, unknown>,
  timeout?: number
): Promise<{
  readonly status: number
  readonly output: Record<string, unknown>
  readonly id: unknown
}> => {
  const response = await request.post(`/api/automations/${automation}/webhook`, {
    data,
    ...(timeout === undefined ? {} : { timeout }),
  })
  const body = await response.json()
  return { status: response.status(), output: body.output ?? {}, id: body.id }
}

/** The bytes a bucket's own file route serves for a key, or `undefined` when it answers otherwise. */
const servedBytes = async (
  request: APIRequestContext,
  bucket: string,
  key: string
): Promise<Buffer | undefined> => {
  const response = await request.get(`/api/buckets/${bucket}/files/${key}`)
  return response.status() === 200 ? Buffer.from(await response.body()) : undefined
}

/** Create an attendee and return its id. */
const createAttendee = async (request: APIRequestContext, name: string): Promise<string> => {
  const created = await request.post('/api/tables/attendees/records', { data: { name } })
  expect(created.status()).toBe(201)
  return String((await created.json()).id)
}

/** Read one attendee's fields back through the records API. */
const readAttendee = async (
  request: APIRequestContext,
  id: string
): Promise<Record<string, unknown>> => {
  const list = await request.get('/api/tables/attendees/records').then((r) => r.json())
  return list.records.find((record: { id: unknown }) => String(record.id) === id)?.fields ?? {}
}

/** The temporary prefix every output without a bucket is written under. */
const TEMP_PREFIX = 'tmp/automations/'

/** A temporary key with its prefix removed, so a spec compares what the author wrote. */
const authoredPart = (key: unknown): string => String(key).replace(/^tmp\/automations\//, '')

/** The attendee's `badge` field, as an `attachTo` target. */
const BADGE = { table: 'attendees', record: '{{trigger.data.id}}', field: 'badge' }

/** The key held by one attendee's `badge` cell, or `undefined` when it is empty. */
const badgeKeyOf = async (request: APIRequestContext, id: string): Promise<string | undefined> =>
  ((await readAttendee(request, id)).badge as { key?: string } | undefined)?.key

/** A one-step image config in YAML whose `output` is the given lines. */
const outputConfig = (outputLines: readonly string[]): string =>
  [
    'name: events-app',
    'buckets: [{ name: badges }, { name: archive }]',
    'tables:',
    '  - id: 1',
    '    name: attendees',
    '    fields:',
    '      - { id: 1, name: name, type: single-line-text }',
    '      - { id: 2, name: badge, type: single-attachment, bucket: badges }',
    'automations:',
    '  - name: badge-bucket',
    '    trigger: { type: webhook, method: POST }',
    '    actions:',
    '      - name: render',
    '        type: document',
    '        operator: generateImage',
    '        props:',
    '          template: { inline: \'<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>\' }',
    '          output:',
    '            filename: badge.png',
    ...outputLines,
  ].join('\n')

/** An attachTo config in YAML; `bucketLine` adds an explicit output bucket (or nothing). */
const attachToConfig = (bucketLine: string): string =>
  [
    'name: events-app',
    'buckets: [{ name: badges }, { name: archive }]',
    'tables:',
    '  - id: 1',
    '    name: attendees',
    '    fields:',
    '      - { id: 1, name: name, type: single-line-text }',
    '      - { id: 2, name: badge, type: single-attachment, bucket: badges }',
    'automations:',
    '  - name: attach-badge',
    '    trigger: { type: webhook, method: POST }',
    '    actions:',
    '      - name: render',
    '        type: document',
    '        operator: generateImage',
    '        props:',
    '          template: { inline: \'<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>\' }',
    '          output:',
    '            filename: badge.png',
    bucketLine,
    "            attachTo: { table: attendees, record: '{{trigger.data.id}}', field: badge }",
  ]
    .filter((line) => line !== '')
    .join('\n')

/**
 * A help desk's attendee list: a member reads her team's attendees and may
 * change only the ones she looks after, and a manual automation any member may
 * start reprints an attendee's badge into that attendee's record.
 */
const deskAttendeesApp = {
  name: 'events-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  buckets: [{ name: 'badges' }],
  tables: [
    {
      id: 1,
      name: 'attendees',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        { id: 2, name: 'badge', type: 'single-attachment', bucket: 'badges' },
        { id: 3, name: 'team', type: 'single-line-text' },
        { id: 4, name: 'owner_id', type: 'single-line-text' },
      ],
      permissions: { read: 'authenticated', update: 'authenticated' },
      rowLevelPermissions: {
        read: { when: { field: 'team', operator: 'eq', value: 'front-desk' } },
        write: { when: { field: 'owner_id', operator: 'eq', value: '$currentUser.id' } },
      },
    },
  ],
  automations: [
    {
      name: 'reprint-badge',
      trigger: { type: 'manual', label: 'Reprint badge', requiredRole: 'member' },
      actions: [
        {
          name: 'render',
          type: 'document',
          operator: 'generateImage',
          props: {
            template: { inline: BADGE_SVG },
            data: { attendee: '{{trigger.data}}' },
            output: { filename: 'badge.png', attachTo: BADGE },
          },
        },
      ],
    },
  ],
} as unknown as AppEncoded

/**
 * The front desk again, with a second bucket for the press kit and a reprint
 * that writes the badge at the key its user names before attaching it.
 */
const deskReprintAtKeyApp = {
  ...deskAttendeesApp,
  buckets: [{ name: 'badges' }, { name: 'archive' }],
  automations: [
    {
      name: 'reprint-badge',
      trigger: { type: 'manual', label: 'Reprint badge', requiredRole: 'member' },
      actions: [
        {
          name: 'render',
          type: 'document',
          operator: 'generateImage',
          props: {
            template: { inline: BADGE_SVG },
            data: { attendee: '{{trigger.data}}' },
            output: { filename: 'badge.png', key: '{{trigger.data.key}}', attachTo: BADGE },
          },
        },
      ],
    },
  ],
} as unknown as AppEncoded

/** Start the badge reprint as the signed-in person, and read the run back. */
/** The key a stored attachment cell names: a single-attachment cell stores the bare key. */
const storedKey = (cell: unknown): string | undefined => {
  const parsed = typeof cell === 'string' && cell.startsWith('{') ? JSON.parse(cell) : cell
  return typeof parsed === 'string' ? parsed : (parsed as { key?: string } | null)?.key
}

const reprint = async (
  request: APIRequestContext,
  data: Record<string, unknown>
): Promise<{
  readonly id: string
  readonly status: string
  readonly error?: string
  readonly output?: { readonly key?: string }
}> => {
  const response = await request.post('/api/automations/reprint-badge/trigger', { data })
  expect(response.status()).toBe(200)
  return (await response.json()) as {
    id: string
    status: string
    error?: string
    output?: { key?: string }
  }
}

/**
 * APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-018, as one callable body shared by its @spec test and
 * the regression. `expect`-prefixed so the progress analyser reads the assertions it holds.
 */
const expectTakenOutputKeyRefusedAlike = async ({
  request,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
  signIn,
  storage,
}: Pick<
  DeskFixtures,
  | 'request'
  | 'startServerWithSchema'
  | 'executeQuery'
  | 'createAuthenticatedAdmin'
  | 'createAuthenticatedMember'
  | 'signIn'
  | 'storage'
>): Promise<void> => {
  // GIVEN: the front desk, where Nadia looks after Ada; the press kit sits
  // in `archive`, and a badge template sits in `badges`, put there by hand
  await startServerWithSchema(deskReprintAtKeyApp, { env: RENDERER_OFF })
  await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
  const { user: nadia } = await createAuthenticatedMember({
    email: 'nadia@verdier.example',
    password: 'Pass123!',
  })
  await executeQuery(
    "INSERT INTO attendees (id, name, team, owner_id) VALUES (1, 'Ada Lindqvist', 'front-desk', $1)",
    [nadia.id]
  )
  const pressKit = makeTestPng(32, 32)
  await storage.uploadFile('archive/press-kit.png', pressKit, 'image/png', 'archive')
  await storage.uploadFile('badges/template.png', pressKit, 'image/png', 'badges')

  // WHEN: she reprints Ada's badge at the press kit's key, then at the template's
  const ada = { id: 1, name: 'Ada Lindqvist' }
  const archived = await reprint(request, { ...ada, key: 'archive/press-kit.png' })
  const template = await reprint(request, { ...ada, key: 'badges/template.png' })

  // THEN: both fail with Resource not found, word for word alike
  for (const run of [archived, template]) {
    expect({ status: run.status, error: run.error, output: run.output }).toEqual({
      status: 'failed',
      error: 'Resource not found',
      output: undefined,
    })
    const detail = JSON.stringify(
      await request.get(`/api/automations/runs/${run.id}`).then((r) => r.json())
    )
    expect(detail).not.toContain('bucket "archive"')
    expect(detail).not.toContain('did not generate')
  }

  // AND: neither file changed, and Ada's record holds no badge
  expect((await storage.getFile('archive/press-kit.png')).content.equals(pressKit)).toBe(true)
  expect((await storage.getFile('badges/template.png')).content.equals(pressKit)).toBe(true)
  const rows = await executeQuery('SELECT badge FROM attendees WHERE id = 1')
  expect(rows.rows[0]?.['badge'] ?? null).toBeNull()

  // WHEN (control): she reprints Ada's badge at a key nothing holds
  const fresh = await reprint(request, { ...ada, key: 'badges/ada-lindqvist.png' })

  // THEN (control): the badge is written and attached
  expect(fresh.status).toBe('completed')
  expect(fresh.output?.key).toBe('badges/ada-lindqvist.png')

  // WHEN (admin control): Inès, an admin, reprints Ada's badge at the press kit's key
  await signIn({ email: 'ines@verdier.example', password: 'Pass123!' })
  const admin = await reprint(request, { ...ada, key: 'archive/press-kit.png' })

  // THEN (admin control): she reads why, and nothing is written either
  expect(admin.status).toBe('failed')
  expect(admin.error).toContain('"archive/press-kit.png" already belongs to bucket "archive"')
  expect((await storage.getFile('archive/press-kit.png')).content.equals(pressKit)).toBe(true)
}

/** A reprint step writing the badge at the key its user names, under `ifExists`. */
const reprintAtKey = (ifExists?: string) => ({
  name: 'render',
  type: 'document',
  operator: 'generateImage',
  props: {
    template: { inline: BADGE_SVG },
    data: { attendee: '{{trigger.data}}' },
    output: {
      filename: 'badge.png',
      key: '{{trigger.data.key}}',
      attachTo: BADGE,
      ...(ifExists === undefined ? {} : { ifExists }),
    },
  },
})

/**
 * The front desk with three badge automations writing at the key their user
 * names: `reprint-badge` replaces a badge already there (the default
 * `overwrite`), `reuse-badge` attaches the badge already there (`skip`), and
 * `badge-batch` is a reprint behind a webhook nobody signs in to.
 */
const deskBadgeKeysApp = {
  ...deskAttendeesApp,
  automations: [
    {
      name: 'reprint-badge',
      trigger: { type: 'manual', label: 'Reprint badge', requiredRole: 'member' },
      actions: [reprintAtKey()],
    },
    {
      name: 'reuse-badge',
      trigger: { type: 'manual', label: 'Reuse badge', requiredRole: 'member' },
      actions: [reprintAtKey('skip')],
    },
    {
      name: 'badge-batch',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [reprintAtKey()],
    },
  ],
} as unknown as AppEncoded

/** Start one of the badge automations by hand, as the signed-in person. */
const startBadgeDesk = async (
  request: APIRequestContext,
  automation: 'reprint-badge' | 'reuse-badge',
  data: Record<string, unknown>
): Promise<{ readonly status: string; readonly error?: string }> => {
  const response = await request.post(`/api/automations/${automation}/trigger`, { data })
  expect(response.status()).toBe(200)
  return (await response.json()) as { status: string; error?: string }
}

/**
 * APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-019, as one callable body shared by its @spec test and
 * the regression. `expect`-prefixed so the progress analyser reads the assertions it holds.
 */
const expectEarlierRunBadgeTaken = async ({
  request,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
  signIn,
  storage,
}: Pick<
  DeskFixtures,
  | 'request'
  | 'startServerWithSchema'
  | 'executeQuery'
  | 'createAuthenticatedAdmin'
  | 'createAuthenticatedMember'
  | 'signIn'
  | 'storage'
>): Promise<void> => {
  // GIVEN: the front desk, where Nadia looks after Ada, and Hugo and Omar are
  // looked after by others; Inès, an admin, has printed Hugo's badge with
  // `reprint-badge` and Omar's with `reuse-badge`, each attached to its record
  await startServerWithSchema(deskBadgeKeysApp, { env: RENDERER_OFF })
  await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
  const { user: nadia } = await createAuthenticatedMember({
    email: 'nadia@verdier.example',
    password: 'Pass123!',
  })
  await executeQuery(
    `INSERT INTO attendees (id, name, team, owner_id) VALUES
      (1, 'Ada Lindqvist', 'front-desk', $1),
      (2, 'Hugo Benali', 'front-desk', 'ines'),
      (3, 'Omar Haddad', 'front-desk', 'ines')`,
    [nadia.id]
  )
  const hugoKey = 'badges/hugo-benali.png'
  const omarKey = 'badges/omar-haddad.png'
  await signIn({ email: 'ines@verdier.example', password: 'Pass123!' })
  const hugo = { id: 2, name: 'Hugo Benali', key: hugoKey }
  expect((await startBadgeDesk(request, 'reprint-badge', hugo)).status).toBe('completed')
  const omar = { id: 3, name: 'Omar Haddad', key: omarKey }
  expect((await startBadgeDesk(request, 'reuse-badge', omar)).status).toBe('completed')
  const hugoBadge = (await storage.getFile(hugoKey)).content
  await signIn({ email: 'nadia@verdier.example', password: 'Pass123!' })
  const ada = { id: 1, name: 'Ada Lindqvist' }

  // WHEN: Nadia reprints Ada's badge at the key of Hugo's badge, which an
  // earlier run of the same automation wrote
  const replaced = await startBadgeDesk(request, 'reprint-badge', { ...ada, key: hugoKey })

  // AND: she reuses, for Ada, the badge an earlier run printed for Omar
  const reused = await startBadgeDesk(request, 'reuse-badge', { ...ada, key: omarKey })

  // THEN: both fail with Resource not found, word for word alike
  expect({ status: replaced.status, error: replaced.error }).toEqual({
    status: 'failed',
    error: 'Resource not found',
  })
  expect({ status: reused.status, error: reused.error }).toEqual({
    status: replaced.status,
    error: replaced.error,
  })

  // AND: Hugo's badge keeps its bytes, and Ada's record holds no badge
  expect((await storage.getFile(hugoKey)).content.equals(hugoBadge)).toBe(true)
  const rows = await executeQuery('SELECT badge FROM attendees WHERE id = 1')
  expect(rows.rows[0]?.['badge'] ?? null).toBeNull()

  // WHEN (control): she prints Ada's badge at a key nothing holds
  const adaKey = 'badges/ada-lindqvist-reprint.png'
  const printed = await startBadgeDesk(request, 'reprint-badge', { ...ada, key: adaKey })

  // THEN (control): the badge is written and attached to Ada
  expect(printed.status).toBe('completed')
  const adaBadge = (await storage.getFile(adaKey)).content

  // WHEN: she prints Ada's badge again at that key, which her own earlier run wrote
  const again = await startBadgeDesk(request, 'reprint-badge', {
    ...ada,
    name: 'Ada L.',
    key: adaKey,
  })

  // THEN: that badge is taken too: Resource not found, and it keeps its bytes
  expect({ status: again.status, error: again.error }).toEqual({
    status: 'failed',
    error: 'Resource not found',
  })
  expect((await storage.getFile(adaKey)).content.equals(adaBadge)).toBe(true)

  // WHEN (system control): the webhook nobody signs in to prints Omar's
  // badge twice at one key
  const batchKey = 'badges/omar-haddad-batch.png'
  const printBatch = async (name: string) => {
    const batch = await request.post('/api/automations/badge-batch/webhook', {
      data: { id: 3, name, key: batchKey },
    })
    expect(batch.status()).toBe(200)
    return (await storage.getFile(batchKey)).content
  }
  const firstBatch = await printBatch('Omar Haddad')
  const secondBatch = await printBatch('Omar H.')

  // THEN (system control): its second run replaced what its first wrote
  expect(secondBatch.equals(firstBatch)).toBe(false)

  // WHEN (admin control): Inès reprints Hugo's badge at its key
  await signIn({ email: 'ines@verdier.example', password: 'Pass123!' })
  const admin = await startBadgeDesk(request, 'reprint-badge', {
    ...hugo,
    name: 'Hugo Benali (réimpression)',
  })

  // THEN (admin control): her run replaces it, as a run nobody started does
  expect(admin.status).toBe('completed')
  expect((await storage.getFile(hugoKey)).content.equals(hugoBadge)).toBe(false)
}

/**
 * The front desk with two reprints writing at the key their user names:
 * `reprint-badge` replaces what is there (the default `overwrite`), and
 * `strict-badge` declares `ifExists: fail`.
 */
const deskStrictBadgeApp = {
  ...deskAttendeesApp,
  automations: [
    {
      name: 'reprint-badge',
      trigger: { type: 'manual', label: 'Reprint badge', requiredRole: 'member' },
      actions: [reprintAtKey()],
    },
    {
      name: 'strict-badge',
      trigger: { type: 'manual', label: 'Print badge once', requiredRole: 'member' },
      actions: [reprintAtKey('fail')],
    },
  ],
} as unknown as AppEncoded

/**
 * APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-020, as one callable body shared by its @spec test and
 * the regression. `expect`-prefixed so the progress analyser reads the
 * assertions it holds.
 */
const expectUncataloguedOutputKeyTaken = async ({
  request,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
  signIn,
  storage,
}: DeskFixtures): Promise<void> => {
  // GIVEN: the front desk, where Nadia looks after Ada; the control plane's
  // deploy bundle sits in the app's store with no catalog row
  await startServerWithSchema(deskStrictBadgeApp, { env: RENDERER_OFF })
  await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
  const { user: nadia } = await createAuthenticatedMember({
    email: 'nadia@verdier.example',
    password: 'Pass123!',
  })
  await executeQuery(
    "INSERT INTO attendees (id, name, team, owner_id) VALUES (1, 'Ada Lindqvist', 'front-desk', $1)",
    [nadia.id]
  )
  await storage.uploadFile(BUNDLE_KEY, BUNDLE_BYTES, 'application/gzip')
  const ada = { id: 1, name: 'Ada Lindqvist' }
  const print = async (automation: 'reprint-badge' | 'strict-badge', key: string) => {
    const response = await request.post(`/api/automations/${automation}/trigger`, {
      data: { ...ada, key },
    })
    expect(response.status()).toBe(200)
    return (await response.json()) as { status: string; error?: string }
  }

  // WHEN: she prints Ada's badge at the bundle's key, with `ifExists: fail`,
  // then with the default `overwrite`
  const strict = await print('strict-badge', BUNDLE_KEY)
  const overwrite = await print('reprint-badge', BUNDLE_KEY)

  // THEN: both fail with Resource not found, word for word alike
  expect({ status: strict.status, error: strict.error }).toEqual({
    status: 'failed',
    error: 'Resource not found',
  })
  expect({ status: overwrite.status, error: overwrite.error }).toEqual({
    status: strict.status,
    error: strict.error,
  })

  // AND: the bundle keeps its bytes, and Ada's record holds no badge
  expect((await storage.getFile(BUNDLE_KEY)).content.toString()).toBe(BUNDLE_BYTES)
  const rows = await executeQuery('SELECT badge FROM attendees WHERE id = 1')
  expect(rows.rows[0]?.['badge'] ?? null).toBeNull()

  // WHEN (control): she prints Ada's badge once at a key nothing holds
  const fresh = await print('strict-badge', 'badges/ada-lindqvist-once.png')

  // THEN (control): the badge is written and attached
  expect(fresh.status).toBe('completed')
  await storage.assertFileExists('badges/ada-lindqvist-once.png')

  // WHEN (admin control): Inès, an admin, reprints Ada's badge at the bundle's key
  await signIn({ email: 'ines@verdier.example', password: 'Pass123!' })
  const admin = await print('reprint-badge', BUNDLE_KEY)

  // THEN (admin control): her run writes it, as a run nobody started does
  expect(admin.status).toBe('completed')
  expect((await storage.getFile(BUNDLE_KEY)).content.toString()).not.toBe(BUNDLE_BYTES)
}

/**
 * APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-021, as one callable body shared by its @spec test and
 * the regression. `expect`-prefixed so the progress analyser reads the assertions it holds.
 */
const expectSuffixSkipsUncataloguedObject = async ({
  request,
  startServerWithSchema,
  createAuthenticatedAdmin,
  storage,
}: Pick<
  DeskFixtures,
  'request' | 'startServerWithSchema' | 'createAuthenticatedAdmin' | 'storage'
>): Promise<void> => {
  // GIVEN: a badge automation behind a webhook nobody signs in to, numbering
  // its temporary badge when its key is taken; Alice's badge is printed, and
  // an object restored into the store outside the app sits at the first
  // numbered name, with no catalog row
  await startServerWithSchema(
    outputApp([['badge-suffix', { key: 'visitor.png', ifExists: 'suffix' }]]),
    { env: RENDERER_OFF }
  )
  await createAuthenticatedAdmin()
  const first = await render(request, 'badge-suffix', { name: 'Alice Martin' })
  expect(authoredPart(first.output.key)).toBe('visitor.png')
  const restoredKey = `${TEMP_PREFIX}visitor-1.png`
  const restored = makeTestPng(24, 24)
  await storage.uploadFile(restoredKey, restored, 'image/png')

  // WHEN: Bruno's badge is printed under the same key
  const second = await render(request, 'badge-suffix', { name: 'Bruno Lefèvre' })

  // THEN: it takes the next name nothing holds, and the restored object keeps its bytes
  expect(second.status).toBe(200)
  expect(authoredPart(second.output.key)).toBe('visitor-2.png')
  await storage.assertFileExists(String(second.output.key))
  expect((await storage.getFile(restoredKey)).content.equals(restored)).toBe(true)
}

test.describe('US-AUTOMATIONS-ACTIONS-DOCUMENT-OUTPUT: Document Output', () => {
  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-001: With neither bucket nor attachTo the file is temporary in no bucket and no route serves it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An output naming only a filename
      await startServerWithSchema(outputApp([['badge-temp', {}]]), { env: RENDERER_OFF })
      await createAuthenticatedAdmin()

      // WHEN: A badge is rendered
      const { status, output } = await render(request, 'badge-temp', { name: 'Alice Martin' })

      // THEN: It is stored under the temporary prefix and attributed to no bucket
      expect(status).toBe(200)
      const key = String(output.key)
      expect(key.startsWith('tmp/automations/')).toBe(true)
      expect(output.bucket).toBeUndefined()
      await storage.assertFileExists(key)

      // AND: No bucket route serves it — not the built-in `system` bucket,
      // which is public on an app without auth, and not a declared one
      expect(await servedBytes(request, 'system', key)).toBeUndefined()
      expect(await servedBytes(request, 'badges', key)).toBeUndefined()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-002: An output bucket without attachTo is refused by validate which names the step and says to attach the file or drop the bucket',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: An output that names the `badges` bucket and no record — a file
      // nobody could export or erase for — next to the same output attached to
      // an attendee, and the same output with no bucket at all
      const bucketOnly = await createTempConfigFile(
        outputConfig(['            bucket: badges']),
        'yaml'
      )
      const attached = await createTempConfigFile(
        outputConfig([
          '            bucket: badges',
          "            attachTo: { table: attendees, record: '{{trigger.data.id}}', field: badge }",
        ]),
        'yaml'
      )
      const temporary = await createTempConfigFile(outputConfig([]), 'yaml')

      try {
        // WHEN: The three configs are validated
        const refused = await captureCliCommand('validate', [bucketOnly])
        const withRecord = await captureCliCommand('validate', [attached])
        const withoutBucket = await captureCliCommand('validate', [temporary])

        // THEN: The bucket-only output is refused, naming the step and the
        // two ways out of it
        expect(refused.exitCode).not.toBe(0)
        const message = `${refused.stdout}\n${refused.stderr}`
        expect(message).toContain('render')
        expect(message).toContain('badges')
        expect(message).toContain('attachTo')

        // AND: The attached output and the temporary one both validate (the controls)
        expect(withRecord.exitCode).toBe(0)
        expect(withoutBucket.exitCode).toBe(0)
      } finally {
        await cleanupTempConfigFile(bucketOnly)
        await cleanupTempConfigFile(attached)
        await cleanupTempConfigFile(temporary)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-003: output key with attachTo writes the file at exactly that key in the field bucket',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An attendee, and an output attaching the badge at a templated key
      await startServerWithSchema(
        outputApp([
          ['badge-keyed', { attachTo: BADGE, key: 'badges/2026/{{trigger.data.slug}}.png' }],
        ]),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const id = await createAttendee(request, 'Alice Martin')

      // WHEN: A badge is rendered for Alice
      const { status, output } = await render(request, 'badge-keyed', {
        id,
        name: 'Alice Martin',
        slug: 'alice-martin',
      })

      // THEN: The file sits at exactly the resolved key, in the field's bucket,
      // and the record holds that key
      expect(status).toBe(200)
      expect(output.key).toBe('badges/2026/alice-martin.png')
      expect(output.bucket).toBe('badges')
      expect(await servedBytes(request, 'badges', 'badges/2026/alice-martin.png')).toBeDefined()
      expect(await badgeKeyOf(request, id)).toBe('badges/2026/alice-martin.png')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-004: A second run writing the same key replaces the file by default and ifExists fail fails the step and keeps the first file',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: Two automations writing a fixed temporary key: one with the
      // default policy, one with `ifExists: fail`
      await startServerWithSchema(
        outputApp([
          ['badge-overwrite', { key: 'front-desk.png' }],
          ['badge-strict', { key: 'strict.png', ifExists: 'fail' }],
        ]),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()

      // WHEN: Each runs twice, for two different attendees
      const first = await render(request, 'badge-overwrite', { name: 'Alice Martin' })
      const aliceBytes = (await storage.getFile(String(first.output.key))).content
      const second = await render(request, 'badge-overwrite', { name: 'Bruno Lefèvre' })
      const firstStrict = await render(request, 'badge-strict', { name: 'Alice Martin' })
      const strictKey = String(firstStrict.output.key)
      const strictBytes = (await storage.getFile(strictKey)).content
      const secondStrict = await render(request, 'badge-strict', { name: 'Bruno Lefèvre' })

      // THEN: The default replaced the first badge with the second, at the same key
      expect(second.status).toBe(200)
      expect(second.output.key).toBe(first.output.key)
      expect(authoredPart(second.output.key)).toBe('front-desk.png')
      expect((await storage.getFile(String(second.output.key))).content).not.toEqual(aliceBytes)

      // AND: `fail` refused the second write and kept the first file intact
      expect(firstStrict.status).toBe(200)
      expect(secondStrict.status).toBe(500)
      const run = await request
        .get(`/api/automations/runs/${secondStrict.id}`)
        .then((r) => r.json())
      expect(String(run.error)).toContain('strict.png')
      expect((await storage.getFile(strictKey)).content).toEqual(strictBytes)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-005: ifExists suffix keeps both files under numbered names and ifExists skip keeps the first file and returns it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: One automation suffixing, one skipping, on a fixed temporary key each
      await startServerWithSchema(
        outputApp([
          ['badge-suffix', { key: 'visitor.png', ifExists: 'suffix' }],
          ['badge-skip', { key: 'keynote.png', ifExists: 'skip' }],
        ]),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()

      // WHEN: Each runs, the suffixing one three times
      const suffixed = []
      for (const name of ['Alice Martin', 'Bruno Lefèvre', 'Chloé Garnier']) {
        suffixed.push(await render(request, 'badge-suffix', { name }))
      }
      const firstSkip = await render(request, 'badge-skip', { name: 'Alice Martin' })
      const keynoteKey = String(firstSkip.output.key)
      const keynoteBytes = (await storage.getFile(keynoteKey)).content
      const secondSkip = await render(request, 'badge-skip', { name: 'Bruno Lefèvre' })

      // THEN: `suffix` kept every file, numbering the later ones
      expect(suffixed.map((run) => authoredPart(run.output.key))).toEqual([
        'visitor.png',
        'visitor-1.png',
        'visitor-2.png',
      ])
      for (const run of suffixed) {
        await storage.assertFileExists(String(run.output.key))
      }

      // AND: `skip` succeeded without writing, and returned the existing file
      expect(firstSkip.status).toBe(200)
      expect(secondSkip.status).toBe(200)
      expect(secondSkip.output.key).toBe(keynoteKey)
      expect(secondSkip.output.size).toBe(keynoteBytes.length)
      expect((await storage.getFile(keynoteKey)).content).toEqual(keynoteBytes)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-006: attachTo puts the file in a record attachment field in the bucket that field is bound to',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An attendee, and an automation attaching the badge to the
      // attendee's `badge` field — bound to the `badges` bucket
      await startServerWithSchema(
        outputApp([
          [
            'attach-badge',
            { attachTo: { table: 'attendees', record: '{{trigger.data.id}}', field: 'badge' } },
          ],
        ]),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const id = await createAttendee(request, 'Alice Martin')

      // WHEN: The badge is rendered for that attendee
      const { status, output } = await render(request, 'attach-badge', { id, name: 'Alice Martin' })

      // THEN: The file went to the field's bucket…
      expect(status).toBe(200)
      expect(output.bucket).toBe('badges')

      // AND: …the record holds it, signed under that bucket
      const badge = (await readAttendee(request, id)).badge as { key?: string; signedUrl?: string }
      expect(badge?.key).toBe(output.key)
      expect(badge?.signedUrl).toContain('/api/buckets/badges/')
      expect(await servedBytes(request, 'badges', String(output.key))).toBeDefined()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-007: On a multiple-attachments field append adds the file while replace swaps them and the replaced file is deleted',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An attendee's gallery, one automation appending to it and one
      // replacing it
      const gallery = { table: 'attendees', record: '{{trigger.data.id}}', field: 'gallery' }
      await startServerWithSchema(
        outputApp([
          ['gallery-append', { attachTo: gallery }],
          ['gallery-replace', { attachTo: { ...gallery, mode: 'replace' } }],
        ]),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const id = await createAttendee(request, 'Alice Martin')
      const galleryKeys = async (): Promise<readonly string[]> =>
        (((await readAttendee(request, id)).gallery ?? []) as { key: string }[]).map((f) => f.key)

      // WHEN: Two badges are appended
      const first = await render(request, 'gallery-append', { id, name: 'Alice Martin' })
      const second = await render(request, 'gallery-append', { id, name: 'Alice M.' })

      // THEN: The gallery holds both, in order
      expect(await galleryKeys()).toEqual([first.output.key, second.output.key])

      // WHEN: A third badge replaces the gallery
      const third = await render(request, 'gallery-replace', { id, name: 'Dr Alice Martin' })

      // THEN: Only the new badge remains, and the replaced files are deleted
      expect(await galleryKeys()).toEqual([third.output.key])
      await storage.assertFileNotExists(String(first.output.key))
      await storage.assertFileNotExists(String(second.output.key))
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-008: attachTo together with a bucket other than the field bucket is refused by validate which names both buckets',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: An output attaching to `badge` (bound to `badges`) while naming
      // `archive`, and the same output without the conflicting bucket
      const conflicting = await createTempConfigFile(
        attachToConfig('            bucket: archive'),
        'yaml'
      )
      const consistent = await createTempConfigFile(attachToConfig(''), 'yaml')

      try {
        // WHEN: Both are validated
        const refused = await captureCliCommand('validate', [conflicting])
        const accepted = await captureCliCommand('validate', [consistent])

        // THEN: The conflict is refused, naming both buckets
        expect(refused.exitCode).not.toBe(0)
        const message = `${refused.stdout}\n${refused.stderr}`
        expect(message).toContain('archive')
        expect(message).toContain('badges')

        // AND: Without the conflicting bucket the config validates (the control)
        expect(accepted.exitCode).toBe(0)
      } finally {
        await cleanupTempConfigFile(conflicting)
        await cleanupTempConfigFile(consistent)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-009: A generated file attached to a record is deleted when the record is purged',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An attendee with a generated badge attached
      await startServerWithSchema(
        outputApp([
          [
            'attach-badge',
            { attachTo: { table: 'attendees', record: '{{trigger.data.id}}', field: 'badge' } },
          ],
        ]),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const id = await createAttendee(request, 'Alice Martin')
      const { output } = await render(request, 'attach-badge', { id, name: 'Alice Martin' })
      await storage.assertFileExists(String(output.key))

      // WHEN: The attendee is purged (the hard delete erasure runs on)
      const purge = await request.delete(`/api/tables/attendees/records/${id}?purge=true`)
      expect(purge.ok()).toBe(true)

      // THEN: The generated badge is gone with the record — it is erased like
      // a file a person uploaded, not left behind with no owner
      await storage.assertFileNotExists(String(output.key))
      expect(await servedBytes(request, 'badges', String(output.key))).toBeUndefined()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-010: A generated file never overwrites a file a person uploaded and the upload is unchanged',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A photo a person uploaded into `badges`, and an automation
      // attaching badges at a key taken from the request
      await startServerWithSchema(
        outputApp([['badge-at-key', { attachTo: BADGE, key: '{{trigger.data.key}}' }]]),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const id = await createAttendee(request, 'Alice Martin')
      const photo = makeTestPng(32, 32)
      const upload = await request.post('/api/buckets/badges/files', {
        multipart: { file: { name: 'portrait.png', mimeType: 'image/png', buffer: photo } },
      })
      expect(upload.status()).toBe(201)
      const { key } = await upload.json()

      // WHEN: The automation is pointed at the person's file (default policy: overwrite)
      const attempt = await render(request, 'badge-at-key', { id, key, name: 'Alice Martin' })

      // THEN: The step fails naming the key, and the upload is byte-for-byte intact
      expect(attempt.status).toBe(500)
      const run = await request.get(`/api/automations/runs/${attempt.id}`).then((r) => r.json())
      expect(String(run.error)).toContain(key)
      expect((await storage.getFile(key)).content).toEqual(photo)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-011: A temporary output key is written under tmp/automations and nothing is written at the bare key',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An output with a key and no bucket — a temporary file whose
      // author chose its name
      await startServerWithSchema(outputApp([['badge-export', { key: 'exports/latest.png' }]]), {
        env: RENDERER_OFF,
      })
      await createAuthenticatedAdmin()

      // WHEN: A badge is rendered
      const { status, output } = await render(request, 'badge-export', { name: 'Alice Martin' })

      // THEN: The file sits under the temporary prefix, the author's key kept
      // beneath it, where the sweep and erasure look (the positive control)
      expect(status).toBe(200)
      expect(output.key).toBe(`${TEMP_PREFIX}exports/latest.png`)
      expect(output.bucket).toBeUndefined()
      await storage.assertFileExists(`${TEMP_PREFIX}exports/latest.png`)

      // AND: Nothing was written at the bare key, outside every lifecycle
      await storage.assertFileNotExists('exports/latest.png')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-012: ifExists overwrite never replaces a file another automation generated and the step fails naming the key',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: Two automations — the front desk's and the reception's — that
      // attach a badge at the same fixed key, both with the default policy
      const shared = { attachTo: BADGE, key: 'badges/front-desk.png' }
      await startServerWithSchema(
        outputApp([
          ['desk-badge', shared],
          ['reception-badge', shared],
        ]),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const alice = await createAttendee(request, 'Alice Martin')
      const bruno = await createAttendee(request, 'Bruno Lefèvre')

      // WHEN: The front desk renders Alice's badge twice, then the reception
      // renders Bruno's at the same key
      await render(request, 'desk-badge', { id: alice, name: 'Alice Martin' })
      const firstBytes = (await storage.getFile('badges/front-desk.png')).content
      const again = await render(request, 'desk-badge', { id: alice, name: 'Dr Alice Martin' })
      const deskBytes = (await storage.getFile('badges/front-desk.png')).content
      const other = await render(request, 'reception-badge', { id: bruno, name: 'Bruno Lefèvre' })

      // THEN: The front desk replaced its own file (the positive control)
      expect(again.status).toBe(200)
      expect(deskBytes).not.toEqual(firstBytes)

      // AND: The reception was refused, naming the key, and wrote nothing
      expect(other.status).toBe(500)
      const run = await request.get(`/api/automations/runs/${other.id}`).then((r) => r.json())
      expect(String(run.error)).toContain('badges/front-desk.png')
      expect((await storage.getFile('badges/front-desk.png')).content).toEqual(deskBytes)
      expect(await badgeKeyOf(request, bruno)).toBeUndefined()
      expect(await badgeKeyOf(request, alice)).toBe('badges/front-desk.png')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-013: replace keeps a replaced file another record still names in another table or a multiple-attachments list and deletes one nobody names',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An automation that replaces an attendee's badge on every run
      await startServerWithSchema(outputApp([['attach-badge', { attachTo: BADGE }]]), {
        env: RENDERER_OFF,
      })
      await createAuthenticatedAdmin()
      const alice = await createAttendee(request, 'Alice Martin')
      const bruno = await createAttendee(request, 'Bruno Lefèvre')
      const run = async (name: string): Promise<string> =>
        String((await render(request, 'attach-badge', { id: alice, name })).output.key)

      // WHEN: Alice's first badge is reused as a sponsor's logo — another
      // table — and a second badge replaces it on Alice's record
      const first = await run('Alice Martin')
      const sponsor = await request.post('/api/tables/sponsors/records', {
        data: { fields: { name: 'Atelier Dupont', logo: first } },
      })
      expect(sponsor.status()).toBe(201)
      const second = await run('Alice M.')

      // THEN: The first badge is kept, and the sponsor's logo is still served
      await storage.assertFileExists(first)
      expect(await servedBytes(request, 'badges', first)).toBeDefined()

      // WHEN: The second badge is added to Bruno's gallery — a list cell of
      // the same table — and a third badge replaces it on Alice's record
      const gallery = await request.patch(`/api/tables/attendees/records/${bruno}`, {
        data: {
          fields: {
            gallery: [{ url: `/api/buckets/badges/files/${second}`, filename: 'badge.png' }],
          },
        },
      })
      expect(gallery.status()).toBe(200)
      const third = await run('Dr Alice Martin')

      // THEN: The second badge is kept too
      await storage.assertFileExists(second)

      // WHEN: A fourth badge replaces the third, which nobody else names
      const fourth = await run('Pr Alice Martin')

      // THEN: The third badge is deleted (the positive control) and Alice holds the fourth
      await storage.assertFileNotExists(third)
      expect(await badgeKeyOf(request, alice)).toBe(fourth)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-014: ifExists skip with attachTo keeps the file already at the key, and a run acting for nobody may not attach a file an earlier run generated',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A standard visitor badge attached at one fixed key, skipped when
      // it exists, and a reprinted badge written again at its own fixed key.
      // Both run on a webhook, so they act for nobody.
      await startServerWithSchema(
        outputApp([
          [
            'standard-badge',
            { attachTo: BADGE, key: 'badges/standard-visitor.png', ifExists: 'skip' },
          ],
          [
            'reprinted-badge',
            { attachTo: BADGE, key: 'badges/reprinted-visitor.png', ifExists: 'overwrite' },
          ],
        ]),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const alice = await createAttendee(request, 'Alice Martin')
      const bruno = await createAttendee(request, 'Bruno Lefèvre')

      // WHEN: The standard badge is rendered for Alice, then for Bruno
      const first = await render(request, 'standard-badge', { id: alice, name: 'Visitor' })
      const standardBytes = (await storage.getFile('badges/standard-visitor.png')).content
      const skipped = await render(request, 'standard-badge', { id: bruno, name: 'Someone else' })

      // THEN: Alice's run wrote and attached the badge (the positive control:
      // a file the run itself wrote is attached)
      expect(first.status).toBe(200)
      expect(await badgeKeyOf(request, alice)).toBe('badges/standard-visitor.png')

      // AND: Bruno's run kept the existing file, did not attach it — Alice's
      // run wrote it, not his — and failed with the attachment refusal
      expect(skipped.status).toBe(500)
      const run = await request.get(`/api/automations/runs/${skipped.id}`).then((r) => r.json())
      expect(String(run.error)).toContain(
        "Attachment must reference a file uploaded to this field's bucket that you can access"
      )
      expect((await storage.getFile('badges/standard-visitor.png')).content).toEqual(standardBytes)
      expect(await badgeKeyOf(request, bruno)).toBeUndefined()
      expect(await badgeKeyOf(request, alice)).toBe('badges/standard-visitor.png')

      // AND (control): a badge written again at a fixed key is this run's own
      // file, so the reprint is attached to Bruno after Alice
      await render(request, 'reprinted-badge', { id: alice, name: 'Alice Martin' })
      const reprinted = await render(request, 'reprinted-badge', { id: bruno, name: 'Bruno' })
      expect(reprinted.status).toBe(200)
      expect(await badgeKeyOf(request, bruno)).toBe('badges/reprinted-visitor.png')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-015: ifExists suffix fails the step naming the limit once every numbered name up to 1000 is taken and nothing is written or attached',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      test.setTimeout(120_000)
      // GIVEN: A suffixing badge output whose key and every numbered name up
      // to `visitor-1000.png` are already generated files in `badges`
      await startServerWithSchema(
        outputApp([
          ['numbered-badge', { attachTo: BADGE, key: 'badges/visitor.png', ifExists: 'suffix' }],
        ]),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const keys = [
        'badges/visitor.png',
        ...Array.from({ length: 1000 }, (_, i) => `badges/visitor-${i + 1}.png`),
      ]
      for (let start = 0; start < keys.length; start += 50) {
        await Promise.all(
          keys
            .slice(start, start + 50)
            .map((key) => storage.uploadFile(key, `badge ${key}`, 'image/png', 'badges'))
        )
      }
      const alice = await createAttendee(request, 'Alice Martin')

      // WHEN: One more badge is rendered
      const attempt = await render(
        request,
        'numbered-badge',
        { id: alice, name: 'Alice Martin' },
        SUFFIX_LIMIT_PROBE_TIMEOUT
      )

      // THEN: The step fails naming the limit…
      expect(attempt.status).toBe(500)
      const run = await request.get(`/api/automations/runs/${attempt.id}`).then((r) => r.json())
      expect(String(run.error)).toContain('1000')

      // AND: …the last numbered file is untouched, nothing was attached, and
      // the run wrote no name past the limit
      expect((await storage.getFile('badges/visitor-1000.png')).content.toString()).toBe(
        'badge badges/visitor-1000.png'
      )
      expect(await badgeKeyOf(request, alice)).toBeUndefined()
      await storage.assertFileNotExists('badges/visitor-1001.png')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-016: Purging a record keeps a generated file another record still names in another table or a multiple-attachments list and deletes one nobody names',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: Attendees whose badges are generated onto their records
      await startServerWithSchema(outputApp([['attach-badge', { attachTo: BADGE }]]), {
        env: RENDERER_OFF,
      })
      await createAuthenticatedAdmin()
      const badgeFor = async (name: string): Promise<{ id: string; key: string }> => {
        const id = await createAttendee(request, name)
        const key = String((await render(request, 'attach-badge', { id, name })).output.key)
        await storage.assertFileExists(key)
        return { id, key }
      }
      const alice = await badgeFor('Alice Martin')
      const carla = await badgeFor('Carla Rossi')
      const david = await badgeFor('David Nguyen')
      const bruno = await createAttendee(request, 'Bruno Lefèvre')

      // WHEN: Alice's badge is reused as a sponsor's logo — another table — and
      // Alice is purged
      const sponsor = await request.post('/api/tables/sponsors/records', {
        data: { fields: { name: 'Atelier Dupont', logo: alice.key } },
      })
      expect(sponsor.status()).toBe(201)
      const purgeAlice = await request.delete(
        `/api/tables/attendees/records/${alice.id}?purge=true`
      )
      expect(purgeAlice.ok()).toBe(true)

      // THEN: Alice's badge is kept, and the sponsor's logo is still served
      await storage.assertFileExists(alice.key)
      expect(await servedBytes(request, 'badges', alice.key)).toBeDefined()

      // WHEN: Carla's badge is added to Bruno's gallery — a list cell — and
      // Carla is purged
      const gallery = await request.patch(`/api/tables/attendees/records/${bruno}`, {
        data: {
          fields: {
            gallery: [{ url: `/api/buckets/badges/files/${carla.key}`, filename: 'badge.png' }],
          },
        },
      })
      expect(gallery.status()).toBe(200)
      const purgeCarla = await request.delete(
        `/api/tables/attendees/records/${carla.id}?purge=true`
      )
      expect(purgeCarla.ok()).toBe(true)

      // THEN: Carla's badge is kept too
      await storage.assertFileExists(carla.key)

      // WHEN: David, whose badge nobody else names, is purged
      const purgeDavid = await request.delete(
        `/api/tables/attendees/records/${david.id}?purge=true`
      )
      expect(purgeDavid.ok()).toBe(true)

      // THEN: David's badge is deleted with him (the positive control)
      await storage.assertFileNotExists(david.key)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-017: A run someone started by hand attaches a generated file only to a record she may change, and a record she may not read, may not change, or that does not exist fails the step alike and writes or deletes nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      storage,
    }) => {
      // GIVEN: Inès, an admin; Nadia, a member of the front desk; Ada, whom
      // Nadia looks after; Bruno, at the front desk but looked after by Omar;
      // and Chloé, on the board, whom no front-desk member reads
      await startServerWithSchema(deskAttendeesApp, { env: RENDERER_OFF })
      await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
      const { user: nadia } = await createAuthenticatedMember({
        email: 'nadia@verdier.example',
        password: 'Pass123!',
      })
      await executeQuery(
        `INSERT INTO attendees (id, name, team, owner_id) VALUES
          (1, 'Ada Lindqvist', 'front-desk', $1),
          (2, 'Bruno Lefèvre', 'front-desk', 'omar'),
          (3, 'Chloé Martin', 'board', 'omar')`,
        [nadia.id]
      )

      // AND: Inès has printed Bruno's and Chloé's badges
      await signIn({ email: 'ines@verdier.example', password: 'Pass123!' })
      const brunoBadge = (await reprint(request, { id: 2, name: 'Bruno Lefèvre' })).output?.key
      const chloeBadge = (await reprint(request, { id: 3, name: 'Chloé Martin' })).output?.key
      expect(brunoBadge).toBeDefined()
      expect(chloeBadge).toBeDefined()
      const storedBefore = (await storage.listFiles()).length

      // WHEN: Nadia reprints the badge of Bruno, whom she reads but may not
      // change, of Chloé, whom she may not read, and of an attendee who does not exist
      await signIn({ email: 'nadia@verdier.example', password: 'Pass123!' })
      const refused = [
        await reprint(request, { id: 2, name: 'Bruno Lefèvre' }),
        await reprint(request, { id: 3, name: 'Chloé Martin' }),
        await reprint(request, { id: 999, name: 'Nobody' }),
      ]

      // THEN: the three runs fail with Resource not found, word for word alike,
      // and hand her no file
      for (const run of refused) {
        expect({ status: run.status, error: run.error, output: run.output }).toEqual({
          status: 'failed',
          error: 'Resource not found',
          output: undefined,
        })
      }

      // AND: the run's detail, read by her, says no more
      for (const run of refused) {
        const detail = await request.get(`/api/automations/runs/${run.id}`).then((r) => r.json())
        expect(JSON.stringify(detail)).not.toContain('does not exist')
        expect(JSON.stringify(detail)).not.toContain('could not be read')
      }

      // AND: Bruno and Chloé keep the badges Inès printed, and no file was
      // written or deleted
      const badgeKeys = await executeQuery('SELECT id, badge FROM attendees ORDER BY id')
      const keyOf = (id: number) =>
        storedKey(badgeKeys.rows.find((row) => Number(row['id']) === id)?.['badge'])
      expect(keyOf(2)).toBe(brunoBadge)
      expect(keyOf(3)).toBe(chloeBadge)
      await storage.assertFileExists(String(brunoBadge))
      await storage.assertFileExists(String(chloeBadge))
      expect(await storage.listFiles()).toHaveLength(storedBefore)

      // WHEN (control): she reprints the badge of Ada, whom she looks after
      const own = await reprint(request, { id: 1, name: 'Ada Lindqvist' })

      // THEN (control): the run completes and Ada's record holds the new badge
      expect(own.status).toBe('completed')
      expect(own.output?.key).toBeDefined()
      expect(keyOf(1)).toBeUndefined()
      const after = await executeQuery('SELECT badge FROM attendees WHERE id = 1')
      expect(storedKey(after.rows[0]?.['badge'])).toBe(own.output?.key)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-018: A run someone started by hand whose output key a file already holds fails with Resource not found whoever holds it, and an admin starter reads why',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      storage,
    }) => {
      // GIVEN: a member's hand-started reprint writes the badge at the key she names
      // WHEN: she reprints at the press kit's key in `archive` and at a template's key in `badges`
      // THEN: both fail with Resource not found, neither file changes, and an admin reads why
      await expectTakenOutputKeyRefusedAlike({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
        storage,
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-019: A run someone started by hand writes over or reuses a generated file only when that very run wrote it: a file an earlier run of the same automation wrote, its starter own included, is taken under overwrite and skip alike and fails with Resource not found, while an admin starter and a run nobody started replace it',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      storage,
    }) => {
      // GIVEN: badges an admin's earlier runs printed at a key, and a member who may change only her own attendee
      // WHEN: she reprints and reuses at those keys, then twice at a key of her own
      // THEN: every earlier run's badge is taken and nothing is written or attached, while a run
      // nobody started and an admin starter replace it
      await expectEarlierRunBadgeTaken({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
        storage,
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-022: A generated image that replaces another, by attach replace or at the same key, is never served from a variant of the image it replaced',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: one automation that prints an attendee's badge into her record,
      // replacing the one there, and one that prints it at a fixed key
      await startServerWithSchema(
        outputApp([
          ['attach-badge', { attachTo: BADGE }],
          ['badge-at-key', { key: 'front-desk.png', attachTo: BADGE }],
        ]),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const alice = await createAttendee(request, 'Alice Martin')
      const bruno = await createAttendee(request, 'Bruno Lefèvre')
      const thumbnail = async (key: string): Promise<Buffer | number> => {
        const answer = await request.get(`/api/buckets/badges/files/${key}?width=300&format=png`)
        return answer.status() === 200 ? Buffer.from(await answer.body()) : answer.status()
      }

      // WHEN: Alice's badge is printed and its thumbnail served, then a second
      // badge replaces it on her record
      const first = String(
        (await render(request, 'attach-badge', { id: alice, name: 'Alice Martin' })).output.key
      )
      expect(await thumbnail(first)).toBeInstanceOf(Buffer)
      const second = String(
        (await render(request, 'attach-badge', { id: alice, name: 'Alice M.' })).output.key
      )

      // THEN (control): the first badge is deleted from the store
      expect(second).not.toBe(first)
      await storage.assertFileNotExists(first)

      // THEN: its thumbnail is gone with it
      expect(await thumbnail(first)).toBe(404)

      // WHEN: Bruno's badge is printed at the front-desk key and its thumbnail
      // served, then a reprint writes a new badge over the same key
      const atKey = await render(request, 'badge-at-key', { id: bruno, name: 'Bruno Lefèvre' })
      const key = String(atKey.output.key)
      const before = await thumbnail(key)
      expect(before).toBeInstanceOf(Buffer)
      const storedBefore = (await storage.getFile(key)).content
      const reprint = await render(request, 'badge-at-key', { id: bruno, name: 'Dr Bruno Lefèvre' })

      // THEN (control): the reprint wrote new bytes at the same key
      expect(reprint.status).toBe(200)
      expect(String(reprint.output.key)).toBe(key)
      expect((await storage.getFile(key)).content.equals(storedBefore)).toBe(false)

      // THEN: the thumbnail is derived from the reprint, not the first print
      const after = await thumbnail(key)
      expect(after).toBeInstanceOf(Buffer)
      expect((after as Buffer).equals(before as Buffer)).toBe(false)
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ==========================================================================

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-020: A run someone started by hand writes no output over a stored object the catalog does not record, whatever ifExists says, and answers Resource not found',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      storage,
    }) => {
      // GIVEN: a member's hand-started reprint writes Ada's badge at the key she names; a deploy bundle has no catalog row
      // WHEN: she prints at the bundle's key with ifExists fail, then with overwrite
      // THEN: both answer Resource not found, the bundle is unchanged, and an admin's run writes it
      await expectUncataloguedOutputKeyTaken({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
        storage,
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-021: ifExists suffix skips a numbered name the store already holds, even an object the catalog does not record, and writes at the next free one',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: a suffixing badge automation, its first badge printed, and an uncatalogued object at the first numbered name
      // WHEN: the next badge is printed under the same key
      // THEN: it lands on the second numbered name, and the object keeps its bytes
      await expectSuffixSkipsUncataloguedObject({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        storage,
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-REGRESSION: A developer routes generated badges to records and to temporary storage and none overwrites a person upload or a file another record still names',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      executeQuery,
      storage,
      signIn,
    }) => {
      test.setTimeout(210_000)
      const gallery = { table: 'attendees', record: '{{trigger.data.id}}', field: 'gallery' }
      await startServerWithSchema(
        outputApp([
          ['badge-temp', {}],
          ['badge-export', { key: 'exports/latest.png' }],
          ['badge-keyed', { attachTo: BADGE, key: 'badges/2026/{{trigger.data.slug}}.png' }],
          ['badge-overwrite', { key: 'front-desk.png' }],
          ['badge-strict', { key: 'strict.png', ifExists: 'fail' }],
          ['badge-suffix', { key: 'visitor.png', ifExists: 'suffix' }],
          ['badge-skip', { key: 'keynote.png', ifExists: 'skip' }],
          ['badge-at-key', { attachTo: BADGE, key: '{{trigger.data.key}}' }],
          ['desk-badge', { attachTo: BADGE, key: 'badges/front-desk.png' }],
          ['reception-badge', { attachTo: BADGE, key: 'badges/front-desk.png' }],
          ['numbered-badge', { attachTo: BADGE, key: 'badges/numbered.png', ifExists: 'suffix' }],
          ['attach-badge', { attachTo: BADGE }],
          ['gallery-append', { attachTo: gallery }],
          ['gallery-replace', { attachTo: { ...gallery, mode: 'replace' } }],
          [
            'standard-badge',
            { attachTo: BADGE, key: 'badges/standard-visitor.png', ifExists: 'skip' },
          ],
          [
            'reprinted-badge',
            { attachTo: BADGE, key: 'badges/reprinted-visitor.png', ifExists: 'overwrite' },
          ],
        ]),
        { env: RENDERER_OFF }
      )
      await createAuthenticatedAdmin()
      const id = await createAttendee(request, 'Alice Martin')
      const bruno = await createAttendee(request, 'Bruno Lefèvre')
      const chloe = await createAttendee(request, 'Chloé Garnier')

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-001: With neither bucket nor attachTo the file is temporary in no bucket and no route serves it', async () => {
        const { output } = await render(request, 'badge-temp', { name: 'Alice Martin' })
        expect(String(output.key).startsWith(TEMP_PREFIX)).toBe(true)
        expect(output.bucket).toBeUndefined()
        expect(await servedBytes(request, 'system', String(output.key))).toBeUndefined()
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-002: An output bucket without attachTo is refused by validate which names the step and says to attach the file or drop the bucket', async () => {
        const bucketOnly = await createTempConfigFile(
          outputConfig(['            bucket: badges']),
          'yaml'
        )
        try {
          const refused = await captureCliCommand('validate', [bucketOnly])
          expect(refused.exitCode).not.toBe(0)
          expect(`${refused.stdout}\n${refused.stderr}`).toContain('attachTo')
        } finally {
          await cleanupTempConfigFile(bucketOnly)
        }
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-011: A temporary output key is written under tmp/automations and nothing is written at the bare key', async () => {
        const { output } = await render(request, 'badge-export', { name: 'Alice Martin' })
        expect(output.key).toBe(`${TEMP_PREFIX}exports/latest.png`)
        await storage.assertFileNotExists('exports/latest.png')
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-003: output key with attachTo writes the file at exactly that key in the field bucket', async () => {
        const { output } = await render(request, 'badge-keyed', {
          id,
          name: 'Alice',
          slug: 'alice-martin',
        })
        expect(output.key).toBe('badges/2026/alice-martin.png')
        expect(output.bucket).toBe('badges')
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-004: A second run writing the same key replaces the file by default and ifExists fail fails the step and keeps the first file', async () => {
        const first = await render(request, 'badge-overwrite', { name: 'Alice Martin' })
        const before = (await storage.getFile(String(first.output.key))).content
        await render(request, 'badge-overwrite', { name: 'Bruno Lefèvre' })
        expect((await storage.getFile(String(first.output.key))).content).not.toEqual(before)
        const strictKey = String(
          (await render(request, 'badge-strict', { name: 'Alice Martin' })).output.key
        )
        const strict = (await storage.getFile(strictKey)).content
        expect((await render(request, 'badge-strict', { name: 'Bruno Lefèvre' })).status).toBe(500)
        expect((await storage.getFile(strictKey)).content).toEqual(strict)
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-005: ifExists suffix keeps both files under numbered names and ifExists skip keeps the first file and returns it', async () => {
        await render(request, 'badge-suffix', { name: 'Alice Martin' })
        const numbered = await render(request, 'badge-suffix', { name: 'Bruno Lefèvre' })
        expect(authoredPart(numbered.output.key)).toBe('visitor-1.png')
        const keynoteKey = String(
          (await render(request, 'badge-skip', { name: 'Alice Martin' })).output.key
        )
        const kept = (await storage.getFile(keynoteKey)).content
        const skipped = await render(request, 'badge-skip', { name: 'Bruno Lefèvre' })
        expect(skipped.output.key).toBe(keynoteKey)
        expect((await storage.getFile(keynoteKey)).content).toEqual(kept)
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-012: ifExists overwrite never replaces a file another automation generated and the step fails naming the key', async () => {
        await render(request, 'desk-badge', { id, name: 'Alice Martin' })
        const deskBytes = (await storage.getFile('badges/front-desk.png')).content
        const other = await render(request, 'reception-badge', { id: bruno, name: 'Bruno' })
        expect(other.status).toBe(500)
        expect((await storage.getFile('badges/front-desk.png')).content).toEqual(deskBytes)
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-015: ifExists suffix fails the step naming the limit once every numbered name up to 1000 is taken and nothing is written or attached', async () => {
        const keys = [
          'badges/numbered.png',
          ...Array.from({ length: 1000 }, (_, i) => `badges/numbered-${i + 1}.png`),
        ]
        for (let start = 0; start < keys.length; start += 50) {
          await Promise.all(
            keys
              .slice(start, start + 50)
              .map((key) => storage.uploadFile(key, `badge ${key}`, 'image/png', 'badges'))
          )
        }
        const attempt = await render(
          request,
          'numbered-badge',
          { id: chloe, name: 'Chloé' },
          SUFFIX_LIMIT_PROBE_TIMEOUT
        )
        expect(attempt.status).toBe(500)
        await storage.assertFileNotExists('badges/numbered-1001.png')
      })

      const attached =
        await test.step('APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-006: attachTo puts the file in a record attachment field in the bucket that field is bound to', async () => {
          const { output } = await render(request, 'attach-badge', { id, name: 'Alice Martin' })
          expect(output.bucket).toBe('badges')
          const field = (await readAttendee(request, id)).badge as { signedUrl?: string }
          expect(field?.signedUrl).toContain('/api/buckets/badges/')
          return String(output.key)
        })

      const kept =
        await test.step('APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-013: replace keeps a replaced file another record still names in another table or a multiple-attachments list and deletes one nobody names', async () => {
          await request.post('/api/tables/sponsors/records', {
            data: { fields: { name: 'Atelier Dupont', logo: attached } },
          })
          const next = await render(request, 'attach-badge', { id, name: 'Alice M.' })
          await storage.assertFileExists(attached)
          await render(request, 'attach-badge', { id, name: 'Dr Alice Martin' })
          await storage.assertFileNotExists(String(next.output.key))
          return String((await badgeKeyOf(request, id)) ?? '')
        })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-007: On a multiple-attachments field append adds the file while replace swaps them and the replaced file is deleted', async () => {
        const first = await render(request, 'gallery-append', { id, name: 'Alice Martin' })
        await render(request, 'gallery-append', { id, name: 'Alice M.' })
        const third = await render(request, 'gallery-replace', { id, name: 'Dr Alice Martin' })
        const keys = (((await readAttendee(request, id)).gallery ?? []) as { key: string }[]).map(
          (f) => f.key
        )
        expect(keys).toEqual([third.output.key])
        await storage.assertFileNotExists(String(first.output.key))
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-008: attachTo together with a bucket other than the field bucket is refused by validate which names both buckets', async () => {
        const conflicting = await createTempConfigFile(
          attachToConfig('            bucket: archive'),
          'yaml'
        )
        try {
          const refused = await captureCliCommand('validate', [conflicting])
          expect(refused.exitCode).not.toBe(0)
          expect(`${refused.stdout}\n${refused.stderr}`).toContain('archive')
        } finally {
          await cleanupTempConfigFile(conflicting)
        }
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-010: A generated file never overwrites a file a person uploaded and the upload is unchanged', async () => {
        const photo = makeTestPng(32, 32)
        const upload = await request.post('/api/buckets/badges/files', {
          multipart: { file: { name: 'portrait.png', mimeType: 'image/png', buffer: photo } },
        })
        const { key } = await upload.json()
        expect((await render(request, 'badge-at-key', { id, key, name: 'Alice' })).status).toBe(500)
        expect((await storage.getFile(key)).content).toEqual(photo)
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-REGRESSION-2 + APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-014: ifExists skip keeps the file and a run acting for nobody does not attach a file an earlier run generated', async () => {
        await render(request, 'standard-badge', { id: bruno, name: 'Visitor' })
        const kept = (await storage.getFile('badges/standard-visitor.png')).content
        const skipped = await render(request, 'standard-badge', { id: chloe, name: 'Visitor' })
        expect(skipped.status).toBe(500)
        expect((await storage.getFile('badges/standard-visitor.png')).content).toEqual(kept)
        expect(await badgeKeyOf(request, chloe)).toBeUndefined()
        await render(request, 'reprinted-badge', { id: bruno, name: 'Bruno' })
        expect(
          (await render(request, 'reprinted-badge', { id: chloe, name: 'Chloé' })).status
        ).toBe(200)
        expect(await badgeKeyOf(request, chloe)).toBe('badges/reprinted-visitor.png')
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-016: Purging a record keeps a generated file another record still names in another table or a multiple-attachments list and deletes one nobody names', async () => {
        const brunoBadge = await render(request, 'attach-badge', { id: bruno, name: 'Bruno' })
        await request.post('/api/tables/sponsors/records', {
          data: { fields: { name: 'Maison Lefèvre', logo: String(brunoBadge.output.key) } },
        })
        await request.delete(`/api/tables/attendees/records/${bruno}?purge=true`)
        await storage.assertFileExists(String(brunoBadge.output.key))

        const chloeBadge = String(
          (await render(request, 'attach-badge', { id: chloe, name: 'Chloé' })).output.key
        )
        await request.patch(`/api/tables/attendees/records/${id}`, {
          data: {
            fields: {
              gallery: [{ url: `/api/buckets/badges/files/${chloeBadge}`, filename: 'badge.png' }],
            },
          },
        })
        await request.delete(`/api/tables/attendees/records/${chloe}?purge=true`)
        await storage.assertFileExists(chloeBadge)
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-009: A generated file attached to a record is deleted when the record is purged', async () => {
        await request.delete(`/api/tables/attendees/records/${id}?purge=true`)
        await storage.assertFileNotExists(kept)
      })

      // APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-REGRESSION-3, on a database of its own
      {
        // GIVEN: the front desk, with Ada looked after by Nadia and Bruno by Omar
        await startServerWithSchema(deskAttendeesApp, { env: RENDERER_OFF, freshDatabase: true })
        const { user: nadia } = await createAuthenticatedMember({
          email: 'nadia@verdier.example',
          password: 'Pass123!',
        })
        await executeQuery(
          `INSERT INTO attendees (id, name, team, owner_id) VALUES
            (1, 'Ada Lindqvist', 'front-desk', $1),
            (2, 'Bruno Lefèvre', 'front-desk', 'omar')`,
          [nadia.id]
        )

        await test.step('APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-REGRESSION-3: A member reprints badges by hand, and only into the records she may change — APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-017: a record she may not change is refused, hers is attached', async () => {
          const refused = await reprint(request, { id: 2, name: 'Bruno Lefèvre' })
          expect({ status: refused.status, error: refused.error }).toEqual({
            status: 'failed',
            error: 'Resource not found',
          })
          const own = await reprint(request, { id: 1, name: 'Ada Lindqvist' })
          expect(own.status).toBe('completed')
          const rows = await executeQuery('SELECT id, badge FROM attendees ORDER BY id')
          expect(rows.rows[1]?.['badge'] ?? null).toBeNull()
          expect(JSON.stringify(rows.rows[0]?.['badge'])).toContain(String(own.output?.key))
        })
      }

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-REGRESSION-4: a member reprints a badge by hand at a key and a taken key tells her nothing about the file there — APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-018: A run someone started by hand whose output key a file already holds fails with Resource not found whoever holds it, and an admin starter reads why', async () => {
        await expectTakenOutputKeyRefusedAlike({
          request,
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          executeQuery,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
          signIn,
          storage,
        })
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-REGRESSION-5: a member reprints a badge by hand and never over a badge an earlier run printed — APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-019: A run someone started by hand writes over or reuses a generated file only when that very run wrote it: a file an earlier run of the same automation wrote, its starter own included, is taken under overwrite and skip alike and fails with Resource not found, while an admin starter and a run nobody started replace it', async () => {
        await expectEarlierRunBadgeTaken({
          request,
          startServerWithSchema: (app, options) =>
            startServerWithSchema(app, { ...options, freshDatabase: true }),
          executeQuery,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
          signIn,
          storage,
        })
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-020: A run someone started by hand writes no output over a stored object the catalog does not record, whatever ifExists says, and answers Resource not found', async () => {
        await expectUncataloguedOutputKeyTaken({
          request,
          startServerWithSchema: (app, options) =>
            startServerWithSchema(app, { ...options, freshDatabase: true }),
          executeQuery,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
          signIn,
          storage,
        })
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-REGRESSION-6 + APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-021: ifExists suffix skips a numbered name the store already holds, even an object the catalog does not record, and writes at the next free one', async () => {
        await expectSuffixSkipsUncataloguedObject({
          request,
          startServerWithSchema: (app, options) =>
            startServerWithSchema(app, { ...options, freshDatabase: true }),
          createAuthenticatedAdmin,
          storage,
        })
      })

      await test.step('APP-AUTOMATION-ACTION-DOCUMENT-OUTPUT-022: A generated image that replaces another, by attach replace or at the same key, is never served from a variant of the image it replaced', async () => {
        // A badge printed into an attendee's record, replacing the one there, and one printed at a fixed key
        await startServerWithSchema(
          outputApp([
            ['attach-badge', { attachTo: BADGE }],
            ['badge-at-key', { key: 'front-desk.png', attachTo: BADGE }],
          ]),
          { env: RENDERER_OFF, freshDatabase: true }
        )
        await createAuthenticatedAdmin()
        const alice = await createAttendee(request, 'Alice Martin')
        const bruno = await createAttendee(request, 'Bruno Lefèvre')
        const thumbnail = async (key: string): Promise<Buffer | number> => {
          const answer = await request.get(`/api/buckets/badges/files/${key}?width=300&format=png`)
          return answer.status() === 200 ? Buffer.from(await answer.body()) : answer.status()
        }

        const first = String(
          (await render(request, 'attach-badge', { id: alice, name: 'Alice Martin' })).output.key
        )
        expect(await thumbnail(first)).toBeInstanceOf(Buffer)
        const second = String(
          (await render(request, 'attach-badge', { id: alice, name: 'Alice M.' })).output.key
        )
        expect(second).not.toBe(first)
        await storage.assertFileNotExists(first)
        expect(await thumbnail(first)).toBe(404)

        const atKey = await render(request, 'badge-at-key', { id: bruno, name: 'Bruno Lefèvre' })
        const key = String(atKey.output.key)
        const before = await thumbnail(key)
        expect(before).toBeInstanceOf(Buffer)
        const storedBefore = (await storage.getFile(key)).content
        const reprint = await render(request, 'badge-at-key', {
          id: bruno,
          name: 'Dr Bruno Lefèvre',
        })
        expect(reprint.status).toBe(200)
        expect(String(reprint.output.key)).toBe(key)
        expect((await storage.getFile(key)).content.equals(storedBefore)).toBe(false)
        const after = await thumbnail(key)
        expect(after).toBeInstanceOf(Buffer)
        expect((after as Buffer).equals(before as Buffer)).toBe(false)
      })
    }
  )
})
