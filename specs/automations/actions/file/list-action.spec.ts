/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect, freshOnFirstBoot } from '@/specs/fixtures'
import {
  findRunSteps,
  getLatestRunByName,
  respondWithStepOutput,
  webhookAnswerWithRunOutput,
} from '@/specs/fixtures/automations'
import {
  CONTRACT_KEY,
  ROTA_KEY,
  deskStepOf,
  seedStaffFiles,
  seenOf,
  staffFileDeskApp,
  startFileDesk,
  type DeskFixtures,
} from './staff-file-desk'
import type { AppEncoded } from '@/domain/models/app'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for File List Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-FILE-LIST
 */

/**
 * APP-AUTOMATION-ACTION-FILE-LIST-005, as one callable body shared by its @spec test and the
 * regression. `expect`-prefixed so the progress analyser reads the assertions it holds.
 */
const expectByteaPrefixLiteral = async ({
  request,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedAdmin,
}: Pick<
  DeskFixtures,
  'request' | 'startServerWithSchema' | 'executeQuery' | 'createAuthenticatedAdmin'
>): Promise<void> => {
  // GIVEN: the staff office on the database storage provider, whose desk
  // lists the keys under the prefix its user types, and five exports
  await startServerWithSchema(
    staffFileDeskApp({
      type: 'file',
      operator: 'list',
      props: { prefix: '{{trigger.data.prefix}}' },
    }),
    { useStorage: false }
  )
  await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
  await executeQuery(
    `INSERT INTO system.file_storage_metadata
         (key, filename, mime_type, size, storage_provider, bucket)
       SELECT key, 'export.csv', 'text/csv', 120, 'bytea', 'exports'
       FROM unnest($1::text[]) AS key`,
    [
      [
        'exports/q1_report.csv',
        'exports/q1-report.csv',
        'exports/q10report.csv',
        'exports/100%-done.csv',
        'exports/1000-units.csv',
      ],
    ]
  )

  // WHEN: Inès, an admin, lists under a prefix ending in an underscore, then one ending in a percent sign
  const underscore = await startFileDesk(request, { prefix: 'exports/q1_' })
  const percent = await startFileDesk(request, { prefix: 'exports/100%' })

  // THEN: each lists only the key that starts with it
  expect(underscore).toMatchObject({
    status: 'completed',
    output: { files: [{ key: 'exports/q1_report.csv' }] },
  })
  expect(underscore.output?.['files']).toHaveLength(1)
  expect(percent.output?.['files']).toEqual([{ key: 'exports/100%-done.csv' }])

  // WHEN (control): she lists under a prefix with neither
  const plain = await startFileDesk(request, { prefix: 'exports/q1' })

  // THEN (control): every key starting with it is listed
  expect(plain.output?.['files']).toHaveLength(3)
}

/**
 * APP-AUTOMATION-ACTION-FILE-LIST-006, as one callable body shared by its @spec test and the
 * regression. `expect`-prefixed so the progress analyser reads the assertions it holds.
 */
const expectByteaListingPastHiddenKeys = async ({
  request,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
}: Pick<
  DeskFixtures,
  | 'request'
  | 'startServerWithSchema'
  | 'executeQuery'
  | 'createAuthenticatedAdmin'
  | 'createAuthenticatedMember'
>): Promise<void> => {
  // GIVEN: the staff office on the database storage provider, whose desk
  // lists the keys under the prefix its user types; 1000 signed contracts
  // in `contracts` and this week's rota in `exports` share one folder, the
  // contracts sorting first; Nadia is a member, who may not read the contracts
  await startServerWithSchema(
    staffFileDeskApp({
      type: 'file',
      operator: 'list',
      props: { prefix: '{{trigger.data.prefix}}' },
    }),
    { useStorage: false }
  )
  await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
  await executeQuery(
    `INSERT INTO system.file_storage_metadata
         (key, filename, mime_type, size, storage_provider, bucket)
       SELECT 'staff/contract-' || lpad(n::text, 4, '0') || '.txt', 'contract.txt',
              'text/plain', 64, 'bytea', 'contracts'
       FROM generate_series(1, 1000) AS n`
  )
  await executeQuery(
    `INSERT INTO system.file_storage_metadata
         (key, filename, mime_type, size, storage_provider, bucket)
       VALUES ('staff/rota-week-42.txt', 'rota.txt', 'text/plain', 33, 'bytea', 'exports')`
  )
  await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

  // WHEN: she lists the shared folder
  const listed = await startFileDesk(request, { prefix: 'staff/' })

  // THEN: the rota is listed, and nothing else
  expect(listed).toMatchObject({ status: 'completed' })
  expect(listed.output?.['files']).toEqual([{ key: 'staff/rota-week-42.txt' }])
}

/**
 * APP-AUTOMATION-ACTION-FILE-LIST-007, as one callable body shared by its @spec test and the
 * regression. `expect`-prefixed so the progress analyser reads the assertions
 * it holds.
 */
const expectByteaLimitCountsReachableKeys = async ({
  request,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
  signIn,
}: Pick<
  DeskFixtures,
  | 'request'
  | 'startServerWithSchema'
  | 'executeQuery'
  | 'createAuthenticatedAdmin'
  | 'createAuthenticatedMember'
  | 'signIn'
>): Promise<void> => {
  // GIVEN: the staff office on the database storage provider, whose desk
  // lists the first two keys under the prefix its user types; 1000 signed
  // contracts in `contracts` sort before three weekly rotas in `exports`;
  // Nadia is a member, who may not read the contracts
  await startServerWithSchema(
    staffFileDeskApp({
      type: 'file',
      operator: 'list',
      props: { prefix: '{{trigger.data.prefix}}', limit: 2 },
    }),
    { useStorage: false }
  )
  await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
  await executeQuery(
    `INSERT INTO system.file_storage_metadata
         (key, filename, mime_type, size, storage_provider, bucket)
       SELECT 'staff/contract-' || lpad(n::text, 4, '0') || '.txt', 'contract.txt',
              'text/plain', 64, 'bytea', 'contracts'
       FROM generate_series(1, 1000) AS n`
  )
  await executeQuery(
    `INSERT INTO system.file_storage_metadata
         (key, filename, mime_type, size, storage_provider, bucket)
       SELECT 'staff/rota-week-' || n || '.txt', 'rota.txt', 'text/plain', 33, 'bytea', 'exports'
       FROM generate_series(41, 43) AS n`
  )
  await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

  // WHEN: she lists the shared folder, two keys at most
  const listed = await startFileDesk(request, { prefix: 'staff/' })

  // THEN: the two first rotas are listed, in order: the limit counts what she
  // may reach, and the contracts sorting first neither fill it nor shorten it
  expect(listed).toMatchObject({ status: 'completed' })
  expect(listed.output?.['files']).toEqual([
    { key: 'staff/rota-week-41.txt' },
    { key: 'staff/rota-week-42.txt' },
  ])

  // WHEN (admin control): Inès, an admin, lists the same folder
  await signIn({ email: 'ines@verdier.example', password: 'Pass123!' })
  const admin = await startFileDesk(request, { prefix: 'staff/' })

  // THEN (admin control): she reaches every key, so the first two contracts fill her limit
  expect(admin.output?.['files']).toEqual([
    { key: 'staff/contract-0001.txt' },
    { key: 'staff/contract-0002.txt' },
  ])
}

/** The three documents `file-intake` files, in key order. */
const STUDIO_KEYS = [
  'projects/2026/brief.txt',
  'projects/2026/maquettes/accueil.txt',
  'projects/2026/maquettes/v2/contact.txt',
] as const

/** One `file-intake` step: `text` filed at `path` in the `projects` bucket. */
const intakeUpload = (name: string, path: string, text: string) => ({
  name,
  type: 'file',
  operator: 'upload',
  props: {
    source: `data:text/plain;base64,${Buffer.from(text).toString('base64')}`,
    bucket: 'projects',
    path,
    contentType: 'text/plain',
  },
})

/**
 * The design studio's shared drive, for the criteria of a listing on the local
 * storage provider. `file-intake`, a webhook, files three project documents at
 * nested keys in the `projects` bucket: a brief, and two mock-ups one and two
 * folders further down. `drive-index` lists the prefix it is sent, behind a
 * webhook nobody signs in to; `drive-desk` lists the prefix its user types,
 * behind a manual trigger any member may start.
 */
const studioDriveApp = (): AppEncoded => {
  const listing = {
    name: 'listing',
    type: 'file',
    operator: 'list',
    props: { prefix: '{{trigger.data.prefix}}' },
  }
  return {
    name: 'atelier-lefort-drive',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    buckets: [{ name: 'projects' }],
    automations: [
      {
        name: 'file-intake',
        trigger: { type: 'webhook', method: 'POST' },
        actions: [
          intakeUpload(
            'brief',
            STUDIO_KEYS[0],
            'Brief client — refonte du site de la boulangerie Moreau'
          ),
          intakeUpload('home', STUDIO_KEYS[1], "Maquette de la page d'accueil, version 1"),
          intakeUpload('contact', STUDIO_KEYS[2], 'Maquette de la page contact, version 2'),
        ],
      },
      {
        name: 'drive-index',
        trigger: { type: 'webhook', method: 'POST' },
        actions: [listing, respondWithStepOutput('{{steps.listing}}')],
      },
      {
        name: 'drive-desk',
        trigger: { type: 'manual', label: 'Browse the drive', requiredRole: 'member' },
        actions: [listing],
      },
    ],
  } as AppEncoded
}

/** What `drive-index`, the run nobody started, lists under `prefix`. */
const indexDrive = async (request: APIRequestContext, prefix: string): Promise<unknown> => {
  const response = await request.post('/api/automations/drive-index/webhook', {
    data: { prefix },
  })
  expect(response.status()).toBe(200)
  const body = (await response.json()) as { output?: { files?: unknown } }
  return body.output?.files
}

/** What `drive-desk`, started by hand by the signed-in person, lists under `prefix`. */
const browseDrive = async (request: APIRequestContext, prefix: string): Promise<unknown> => {
  const response = await request.post('/api/automations/drive-desk/trigger', {
    data: { prefix },
  })
  expect(response.status()).toBe(200)
  const body = (await response.json()) as { status: string; output?: { files?: unknown } }
  expect(body.status).toBe('completed')
  return body.output?.files
}

/** The keys of a listing, in key order, so a listing read in any order compares. */
const sortedKeys = (files: unknown): readonly string[] =>
  ((files ?? []) as readonly { readonly key: string }[])
    .map((file) => file.key)
    .toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0))

/** APP-AUTOMATION-ACTION-FILE-LIST-008, shared by its @spec and the regression. */
const expectLocalListingFilesOnly = async ({
  freshDirectory,
  ...fixtures
}: Pick<DeskFixtures, 'request' | 'startServerWithSchema' | 'createAuthenticatedAdmin'> & {
  readonly freshDirectory: (label: string) => Promise<string>
}): Promise<void> => {
  const { request, startServerWithSchema, createAuthenticatedAdmin } = fixtures
  // GIVEN: the studio's shared drive on the local storage provider, where
  // the intake has filed a brief and two mock-ups at nested keys, so the
  // drive holds the folders `2026`, `maquettes` and `v2` around them
  const root = await freshDirectory('studio-drive')
  await startServerWithSchema(studioDriveApp(), {
    env: { STORAGE_PROVIDER: 'local', STORAGE_LOCAL_DIRECTORY: root },
  })
  await createAuthenticatedAdmin({
    email: 'claire@atelier-lefort.example',
    password: 'Pass123!',
  })
  const intake = await request.post('/api/automations/file-intake/webhook', { data: {} })
  expect(intake.status()).toBe(200)

  // WHEN: the nightly index, a run nobody started, lists the projects folder
  const listed = await indexDrive(request, 'projects/')

  // THEN: it lists the three documents, under the keys they were filed at,
  // and no folder: the object stores list the same three keys
  expect(sortedKeys(listed)).toEqual(STUDIO_KEYS)

  // WHEN (narrower prefix): it lists the mock-ups folder alone
  const mockups = await indexDrive(request, 'projects/2026/maquettes/')

  // THEN: the two mock-ups, and not the `v2` folder that holds one of them
  expect(sortedKeys(mockups)).toEqual([STUDIO_KEYS[1], STUDIO_KEYS[2]])
}

/** APP-AUTOMATION-ACTION-FILE-LIST-009, shared by its @spec and the regression. */
const expectLocalHandListingFilesOnly = async ({
  freshDirectory,
  ...fixtures
}: Pick<
  DeskFixtures,
  'request' | 'startServerWithSchema' | 'createAuthenticatedAdmin' | 'createAuthenticatedMember'
> & {
  readonly freshDirectory: (label: string) => Promise<string>
}): Promise<void> => {
  const { request, startServerWithSchema, createAuthenticatedAdmin, createAuthenticatedMember } =
    fixtures
  // GIVEN: the studio's shared drive on the local storage provider, the
  // brief and the two mock-ups filed at nested keys; Malik is a member,
  // whom the `projects` bucket lets read every document in it
  const root = await freshDirectory('studio-drive')
  await startServerWithSchema(studioDriveApp(), {
    env: { STORAGE_PROVIDER: 'local', STORAGE_LOCAL_DIRECTORY: root },
  })
  await createAuthenticatedAdmin({
    email: 'claire@atelier-lefort.example',
    password: 'Pass123!',
  })
  const intake = await request.post('/api/automations/file-intake/webhook', { data: {} })
  expect(intake.status()).toBe(200)
  await createAuthenticatedMember({
    email: 'malik@atelier-lefort.example',
    password: 'Pass123!',
  })

  // WHEN: Malik browses the projects folder by hand
  const listed = await browseDrive(request, 'projects/')

  // THEN: he reads the three documents, in key order, under the keys they
  // were filed at, and no folder among them
  expect(listed).toEqual(STUDIO_KEYS.map((key) => ({ key })))
}

/** APP-AUTOMATION-ACTION-FILE-LIST-010, shared by its @spec and the regression. */
const expectLocalListingFollowsNoLink = async ({
  freshDirectory,
  ...fixtures
}: Pick<
  DeskFixtures,
  'request' | 'startServerWithSchema' | 'createAuthenticatedAdmin' | 'createAuthenticatedMember'
> & {
  readonly freshDirectory: (label: string) => Promise<string>
}): Promise<void> => {
  const { request, startServerWithSchema, createAuthenticatedAdmin, createAuthenticatedMember } =
    fixtures
  // GIVEN: the studio's shared drive on the local storage provider, the
  // brief and the two mock-ups filed at nested keys. Outside the storage
  // directory, a folder holds the studio's bank statement; inside it,
  // someone with shell access has linked `projects/partage` to that folder
  // and `projects/2026/raccourci-releve.txt` to the statement itself
  const root = await freshDirectory('studio-drive')
  const outside = await freshDirectory('studio-private')
  const statement = join(outside, 'releve-bancaire-2026-09.txt')
  await writeFile(statement, 'Relevé de compte septembre 2026 — solde 18 412,07 EUR')
  await startServerWithSchema(studioDriveApp(), {
    env: { STORAGE_PROVIDER: 'local', STORAGE_LOCAL_DIRECTORY: root },
  })
  await createAuthenticatedAdmin({
    email: 'claire@atelier-lefort.example',
    password: 'Pass123!',
  })
  const intake = await request.post('/api/automations/file-intake/webhook', { data: {} })
  expect(intake.status()).toBe(200)
  await mkdir(join(root, 'projects', '2026'), { recursive: true })
  await symlink(outside, join(root, 'projects', 'partage'))
  await symlink(statement, join(root, 'projects', '2026', 'raccourci-releve.txt'))

  // WHEN: the nightly index, a run nobody started, lists the projects folder
  const indexed = await indexDrive(request, 'projects/')

  // THEN: it lists the three documents and nothing reached through a link
  expect(sortedKeys(indexed)).toEqual(STUDIO_KEYS)

  // WHEN: Malik, a member, browses the same folder by hand
  await createAuthenticatedMember({
    email: 'malik@atelier-lefort.example',
    password: 'Pass123!',
  })
  const browsed = await browseDrive(request, 'projects/')

  // THEN: he reads the same three documents, in key order, and neither link
  expect(browsed).toEqual(STUDIO_KEYS.map((key) => ({ key })))
  expect(JSON.stringify(browsed)).not.toContain('releve')
  expect(JSON.stringify(browsed)).not.toContain('partage')
}

test.describe('US-AUTOMATIONS-ACTIONS-FILE-LIST: List Action', () => {
  const storageDirectories: string[] = []

  /** A fresh directory, removed after the test: a local storage root, or a folder outside it. */
  const freshDirectory = async (label: string): Promise<string> => {
    const directory = await mkdtemp(join(tmpdir(), `sovrium-${label}-`))
    storageDirectories.push(directory)
    return directory
  }

  test.afterEach(async () => {
    await Promise.all(
      storageDirectories.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))
    )
  })

  test(
    'APP-AUTOMATION-ACTION-FILE-LIST-001: List by prefix returns matching file metadata array',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage: _storage }) => {
      // GIVEN: An automation that uploads files then lists by prefix
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'list-files',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'uploadA',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileData}}',
                  path: 'reports/2025/jan.csv',
                  contentType: 'text/csv',
                },
              },
              {
                name: 'uploadB',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileData}}',
                  path: 'reports/2025/feb.csv',
                  contentType: 'text/csv',
                },
              },
              {
                name: 'listFiles',
                type: 'file',
                operator: 'list',
                props: {
                  prefix: 'reports/2025/',
                },
              },
              respondWithStepOutput('{{steps.listFiles}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Listing files by prefix
      const response = await request.post('/api/automations/list-files/webhook', {
        data: {
          fileData: 'data:text/csv;base64,bmFtZSxhZ2UK',
        },
      })

      // THEN: The result contains matching file metadata
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.files).toBeInstanceOf(Array)
      expect(body.output?.files.length).toBeGreaterThanOrEqual(2)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-LIST-002: List with limit restricts result count',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage: _storage }) => {
      // GIVEN: An automation that lists files with a limit
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'list-limited',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'uploadA',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileData}}',
                  path: 'data/file1.txt',
                  contentType: 'text/plain',
                },
              },
              {
                name: 'uploadB',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileData}}',
                  path: 'data/file2.txt',
                  contentType: 'text/plain',
                },
              },
              {
                name: 'uploadC',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileData}}',
                  path: 'data/file3.txt',
                  contentType: 'text/plain',
                },
              },
              {
                name: 'listLimited',
                type: 'file',
                operator: 'list',
                props: {
                  prefix: 'data/',
                  limit: 2,
                },
              },
              respondWithStepOutput('{{steps.listLimited}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Listing with a limit of 2
      const response = await request.post('/api/automations/list-limited/webhook', {
        data: {
          fileData: 'data:text/plain;base64,dGVzdA==',
        },
      })

      // THEN: Only 2 files are returned
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.files.length).toBe(2)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-LIST-003: List empty prefix returns empty array',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage: _storage }) => {
      // GIVEN: An automation that lists files with a prefix that matches nothing
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'list-empty',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'listFiles',
                type: 'file',
                operator: 'list',
                props: {
                  prefix: 'nonexistent-prefix/',
                },
              },
              respondWithStepOutput('{{steps.listFiles}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Listing with a prefix that matches no files
      const response = await request.post('/api/automations/list-empty/webhook', { data: {} })

      // THEN: An empty array is returned
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.files).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-LIST-004: A run someone started by hand lists no key a table field stores unless the run wrote it, so a prefix holding only such files reads like one holding nothing, and its limit counts only what it lists',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      storage,
    }) => {
      // GIVEN: the staff office, whose desk lists the keys under the prefix its
      // user types, and a note desk any member may start that files her note in
      // the contracts bucket, then lists that bucket's first key. Hugo's signed
      // contract is attached to his record; Nadia is a member, who may not read
      // the staff table
      const office = staffFileDeskApp({
        type: 'file',
        operator: 'list',
        props: { prefix: '{{trigger.data.prefix}}' },
      })
      await startServerWithSchema({
        ...office,
        automations: [
          ...(office.automations ?? []),
          {
            name: 'note-desk',
            trigger: { type: 'manual', label: 'File a note', requiredRole: 'member' },
            actions: [
              {
                name: 'note',
                type: 'file',
                operator: 'upload',
                props: {
                  source: 'data:text/plain;base64,UmFwcGVsZXIgbGEgdmlzaXRlIG3DqWRpY2FsZQ==',
                  bucket: 'contracts',
                  path: '{{trigger.data.path}}',
                  contentType: 'text/plain',
                },
              },
              {
                name: 'desk',
                type: 'file',
                operator: 'list',
                props: { prefix: 'contracts/', limit: 1 },
              },
            ],
          },
        ],
      } as AppEncoded)
      await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
      await seedStaffFiles(storage, executeQuery)
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

      // WHEN: she lists the contracts folder, then a folder nothing was ever stored in
      const contracts = await startFileDesk(request, { prefix: 'contracts/' })
      const empty = await startFileDesk(request, { prefix: 'archives/' })

      // THEN: both list nothing, word for word alike
      expect(contracts).toMatchObject({ status: 'completed', output: { files: [] } })
      expect(seenOf(contracts)).toEqual(seenOf(empty))

      // AND: the run detail she reads names no contract either
      const step = await deskStepOf(request, contracts.id)
      expect(JSON.stringify(step)).not.toContain('hugo-benali')

      // WHEN: she files two notes, one run after the other, each run listing the
      // contracts bucket's first key
      const file = async (path: string) => {
        const response = await request.post('/api/automations/note-desk/trigger', {
          data: { path },
        })
        expect(response.status()).toBe(200)
        return (await response.json()) as { status: string; output?: Record<string, unknown> }
      }
      const first = await file('contracts/nadia-note-1.txt')
      const second = await file('contracts/nadia-note-2.txt')

      // THEN: each run lists the note it wrote, and only that note: neither
      // Hugo's contract, which sorts before it, nor the note an earlier run wrote
      expect(first).toMatchObject({
        status: 'completed',
        output: { files: [{ key: 'contracts/nadia-note-1.txt' }] },
      })
      expect(second).toMatchObject({
        status: 'completed',
        output: { files: [{ key: 'contracts/nadia-note-2.txt' }] },
      })

      // WHEN (control): she lists the exports folder, which no field stores into
      const exportsFolder = await startFileDesk(request, { prefix: 'exports/' })

      // THEN (control): this week's rota is listed
      expect(exportsFolder).toMatchObject({
        status: 'completed',
        output: { files: [{ key: ROTA_KEY }] },
      })

      // WHEN (control): the nightly webhook, which nobody starts, lists the contracts folder
      const nightly = await request.post('/api/automations/file-desk-nightly/webhook', {
        data: { prefix: 'contracts/' },
      })
      expect(nightly.status()).toBe(200)

      // THEN (control): the run nobody started lists as the system, Hugo's contract included
      const run = await getLatestRunByName(executeQuery, 'file-desk-nightly')
      const [listed] = await findRunSteps(executeQuery, run.id)
      expect(JSON.stringify(listed?.output)).toContain(CONTRACT_KEY)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-LIST-005: On the database storage provider a prefix is literal, so a key is listed only when it starts with the prefix, underscores and percent signs included',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the staff office on the database storage provider, with exports whose keys hold `_` and `%`
      // WHEN: an admin lists under a prefix ending in `_`, then in `%`
      // THEN: each lists only the keys starting with that prefix
      await expectByteaPrefixLiteral({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-LIST-006: On the database storage provider a run someone started by hand lists every key it may reach under a prefix, however many keys it may not reach sort before them',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the staff office on the database storage provider, 1000 contracts sorting before the rota
      // WHEN: a member lists the shared folder by hand
      // THEN: the rota is listed, and nothing else
      await expectByteaListingPastHiddenKeys({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-LIST-007: On the database storage provider a run someone started by hand fills its limit with the first keys it may reach, in order, however many keys it may not reach sort before them',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: the staff office on the database storage provider, 1000 contracts sorting before three rotas, a limit of two
      // WHEN: a member lists the shared folder by hand, then an admin does
      // THEN: the member reads the first two rotas, and the admin the first two contracts
      await expectByteaLimitCountsReachableKeys({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-LIST-008: On the local storage provider a listing returns the files under a prefix and never a folder, each key exactly as it was stored',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a shared drive on the local storage provider, a brief and two mock-ups filed at nested keys
      // WHEN: a run nobody started lists the projects folder, then the mock-ups folder alone
      // THEN: it returns the files under each prefix, at the keys they were filed at, and no folder
      await expectLocalListingFilesOnly({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        freshDirectory,
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-LIST-009: On the local storage provider a run someone started by hand lists the files under a prefix in key order and never a folder',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the same shared drive, and a member whom the bucket lets read every document in it
      // WHEN: the member lists the projects folder by hand
      // THEN: he reads the three documents in key order, and no folder among them
      await expectLocalHandListingFilesOnly({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        freshDirectory,
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-LIST-010: On the local storage provider a listing follows no symbolic link, so a file outside the storage directory is never listed, whoever runs it',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the same shared drive, with symbolic links inside it to a folder and a file outside the storage directory
      // WHEN: a run nobody started lists the projects folder, then a member does by hand
      // THEN: both read the three documents and nothing reached through a link
      await expectLocalListingFollowsNoLink({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        freshDirectory,
      })
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-FILE-LIST-REGRESSION: user can complete full list workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      storage,
      executeQuery,
      createAuthenticatedMember,
      signIn,
    }) => {
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'list-regression',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'uploadA',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileData}}',
                  path: 'list-test/a.txt',
                  contentType: 'text/plain',
                },
              },
              {
                name: 'uploadB',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileData}}',
                  path: 'list-test/b.txt',
                  contentType: 'text/plain',
                },
              },
              {
                name: 'listAll',
                type: 'file',
                operator: 'list',
                props: {
                  prefix: 'list-test/',
                },
              },
              {
                name: 'listLimited',
                type: 'file',
                operator: 'list',
                props: {
                  prefix: 'list-test/',
                  limit: 1,
                },
              },
              {
                name: 'listEmpty',
                type: 'file',
                operator: 'list',
                props: {
                  prefix: 'no-match/',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // Regression chain: uploadA → uploadB → listAll → listLimited → listEmpty.
      // `body.output` is `listEmpty`'s output (the last action). Steps targeting
      // listAll / listLimited use the runs detail endpoint (DEC-021); step 003
      // happens to match the last action so it can stay on body.output.

      await test.step('APP-AUTOMATION-ACTION-FILE-LIST-001: list by prefix returns matches', async () => {
        const response = await request.post('/api/automations/list-regression/webhook', {
          data: {
            fileData: 'data:text/plain;base64,dGVzdA==',
          },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        const detail = await request.get(`/api/automations/runs/${body.id}`).then((r) => r.json())
        const listAllStep = detail.steps.find((s: { name: string }) => s.name === 'listAll')
        expect(listAllStep?.output?.files.length).toBeGreaterThanOrEqual(2)
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-LIST-002: list with limit restricts count', async () => {
        const response = await request.post('/api/automations/list-regression/webhook', {
          data: {
            fileData: 'data:text/plain;base64,dGVzdA==',
          },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        const detail = await request.get(`/api/automations/runs/${body.id}`).then((r) => r.json())
        const listLimitedStep = detail.steps.find((s: { name: string }) => s.name === 'listLimited')
        expect(listLimitedStep?.output?.files.length).toBe(1)
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-LIST-003: list empty prefix returns empty array', async () => {
        const response = await request.post('/api/automations/list-regression/webhook', {
          data: {
            fileData: 'data:text/plain;base64,dGVzdA==',
          },
        })
        expect([200, 202]).toContain(response.status())
        const body = await webhookAnswerWithRunOutput(request, response)
        expect(body.output?.files).toEqual([])
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-LIST-REGRESSION-2 + APP-AUTOMATION-ACTION-FILE-LIST-004: A run someone started by hand lists no key a table field stores unless the run wrote it, so a prefix holding only such files reads like one holding nothing, and its limit counts only what it lists', async () => {
        // GIVEN: the staff office, whose desk lists the keys under the prefix its
        // user types, and a note desk any member may start that files her note in
        // the contracts bucket, then lists that bucket's first key. Hugo's signed
        // contract is attached to his record; Nadia is a member, who may not read
        // the staff table
        const office = staffFileDeskApp({
          type: 'file',
          operator: 'list',
          props: { prefix: '{{trigger.data.prefix}}' },
        })
        await startServerWithSchema(
          {
            ...office,
            automations: [
              ...(office.automations ?? []),
              {
                name: 'note-desk',
                trigger: { type: 'manual', label: 'File a note', requiredRole: 'member' },
                actions: [
                  {
                    name: 'note',
                    type: 'file',
                    operator: 'upload',
                    props: {
                      source: 'data:text/plain;base64,UmFwcGVsZXIgbGEgdmlzaXRlIG3DqWRpY2FsZQ==',
                      bucket: 'contracts',
                      path: '{{trigger.data.path}}',
                      contentType: 'text/plain',
                    },
                  },
                  {
                    name: 'desk',
                    type: 'file',
                    operator: 'list',
                    props: { prefix: 'contracts/', limit: 1 },
                  },
                ],
              },
            ],
          } as AppEncoded,
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
        await seedStaffFiles(storage, executeQuery)
        await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

        // WHEN: she lists the contracts folder, then a folder nothing was ever stored in
        const contracts = await startFileDesk(request, { prefix: 'contracts/' })
        const empty = await startFileDesk(request, { prefix: 'archives/' })

        // THEN: both list nothing, word for word alike
        expect(contracts).toMatchObject({ status: 'completed', output: { files: [] } })
        expect(seenOf(contracts)).toEqual(seenOf(empty))

        // AND: the run detail she reads names no contract either
        const step = await deskStepOf(request, contracts.id)
        expect(JSON.stringify(step)).not.toContain('hugo-benali')

        // WHEN: she files two notes, one run after the other, each run listing the
        // contracts bucket's first key
        const file = async (path: string) => {
          const response = await request.post('/api/automations/note-desk/trigger', {
            data: { path },
          })
          expect(response.status()).toBe(200)
          return (await response.json()) as { status: string; output?: Record<string, unknown> }
        }
        const first = await file('contracts/nadia-note-1.txt')
        const second = await file('contracts/nadia-note-2.txt')

        // THEN: each run lists the note it wrote, and only that note: neither
        // Hugo's contract, which sorts before it, nor the note an earlier run wrote
        expect(first).toMatchObject({
          status: 'completed',
          output: { files: [{ key: 'contracts/nadia-note-1.txt' }] },
        })
        expect(second).toMatchObject({
          status: 'completed',
          output: { files: [{ key: 'contracts/nadia-note-2.txt' }] },
        })

        // WHEN (control): she lists the exports folder, which no field stores into
        const exportsFolder = await startFileDesk(request, { prefix: 'exports/' })

        // THEN (control): this week's rota is listed
        expect(exportsFolder).toMatchObject({
          status: 'completed',
          output: { files: [{ key: ROTA_KEY }] },
        })

        // WHEN (control): the nightly webhook, which nobody starts, lists the contracts folder
        const nightly = await request.post('/api/automations/file-desk-nightly/webhook', {
          data: { prefix: 'contracts/' },
        })
        expect(nightly.status()).toBe(200)

        // THEN (control): the run nobody started lists as the system, Hugo's contract included
        const run = await getLatestRunByName(executeQuery, 'file-desk-nightly')
        const [listed] = await findRunSteps(executeQuery, run.id)
        expect(JSON.stringify(listed?.output)).toContain(CONTRACT_KEY)
      })

      // The database provider is what these steps read: the boots above set the
      // object-store variables in this worker, and an in-process boot keeps
      // whatever its own options do not name, so each of them boots spawned.
      const byteaBoot: typeof startServerWithSchema = (schema, options) =>
        startServerWithSchema(schema, { ...options, mode: 'spawn' })

      await test.step('APP-AUTOMATION-ACTION-FILE-LIST-REGRESSION-3: on the database storage provider a listing reads its prefix literally and is not cut short by keys its starter may not reach — APP-AUTOMATION-ACTION-FILE-LIST-005: On the database storage provider a prefix is literal, so a key is listed only when it starts with the prefix, underscores and percent signs included', async () => {
        await expectByteaPrefixLiteral({
          request,
          startServerWithSchema: freshOnFirstBoot(byteaBoot),
          executeQuery,
          createAuthenticatedAdmin,
        })
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-LIST-006: On the database storage provider a run someone started by hand lists every key it may reach under a prefix, however many keys it may not reach sort before them', async () => {
        await expectByteaListingPastHiddenKeys({
          request,
          startServerWithSchema: freshOnFirstBoot(byteaBoot),
          executeQuery,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
        })
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-LIST-007: On the database storage provider a run someone started by hand fills its limit with the first keys it may reach, in order, however many keys it may not reach sort before them', async () => {
        await expectByteaLimitCountsReachableKeys({
          request,
          startServerWithSchema: freshOnFirstBoot(byteaBoot),
          executeQuery,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
          signIn,
        })
      })

      // The local storage provider: each step names its own storage directory.
      await test.step('APP-AUTOMATION-ACTION-FILE-LIST-008: On the local storage provider a listing returns the files under a prefix and never a folder, each key exactly as it was stored', async () => {
        await expectLocalListingFilesOnly({
          request,
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          createAuthenticatedAdmin,
          freshDirectory,
        })
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-LIST-009: On the local storage provider a run someone started by hand lists the files under a prefix in key order and never a folder', async () => {
        await expectLocalHandListingFilesOnly({
          request,
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          createAuthenticatedAdmin,
          createAuthenticatedMember,
          freshDirectory,
        })
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-LIST-010: On the local storage provider a listing follows no symbolic link, so a file outside the storage directory is never listed, whoever runs it', async () => {
        await expectLocalListingFollowsNoLink({
          request,
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          createAuthenticatedAdmin,
          createAuthenticatedMember,
          freshDirectory,
        })
      })
    }
  )
})
