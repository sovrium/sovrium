/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, freshOnFirstBoot } from '@/specs/fixtures'
import { respondWithStepOutput, webhookAnswerWithRunOutput } from '@/specs/fixtures/automations'
import {
  BUNDLE_BYTES,
  BUNDLE_KEY,
  CONTRACT_KEY,
  CONTRACT_TEXT,
  type DeskFixtures,
  MISSING_KEY,
  ROTA_KEY,
  refusalOf,
  seedStaffFiles,
  seenOf,
  staffFileDeskApp,
  startFileDesk,
} from './staff-file-desk'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for File Compress Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-FILE-COMPRESS
 */

/**
 * APP-AUTOMATION-ACTION-FILE-COMPRESS-007, as one callable body shared by its @spec test and
 * the regression. `expect`-prefixed so the progress analyser reads the
 * assertions it holds.
 */
const expectArchiveDestinationOverwriteRefused = async ({
  request,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
  signIn,
  storage,
}: DeskFixtures): Promise<void> => {
  // GIVEN: the staff office, whose desk zips this week's rota into an archive
  // written at the destination its user types; Hugo's signed contract is
  // stored in `contracts`, and the control plane's deploy bundle sits in the
  // same store with no catalog row; Nadia is a member
  await startServerWithSchema(
    staffFileDeskApp({
      type: 'file',
      operator: 'compress',
      props: { keys: [ROTA_KEY], destination: '{{trigger.data.destination}}' },
    })
  )
  await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
  await seedStaffFiles(storage, executeQuery)
  await storage.uploadFile(BUNDLE_KEY, BUNDLE_BYTES, 'application/gzip')
  await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

  // WHEN: she writes the archive over Hugo's contract, then over the bundle
  const contract = await startFileDesk(request, { destination: CONTRACT_KEY })
  const bundle = await startFileDesk(request, { destination: BUNDLE_KEY })

  // THEN: both answer Resource not found, word for word alike, naming no key
  expect(refusalOf(contract)).toBe('Resource not found')
  expect(seenOf(bundle)).toEqual(seenOf(contract))
  expect(JSON.stringify([contract, bundle])).not.toContain('failed to write')

  // AND: neither file changed
  expect((await storage.getFile(CONTRACT_KEY)).content.toString()).toBe(CONTRACT_TEXT)
  expect((await storage.getFile(BUNDLE_KEY)).content.toString()).toBe(BUNDLE_BYTES)

  // WHEN (control): she writes the archive at a destination nothing holds
  const freeKey = 'exports/rota-week-42.zip'
  const fresh = await startFileDesk(request, { destination: freeKey })

  // THEN (control): the archive is written there
  expect(fresh).toMatchObject({ status: 'completed', output: { key: freeKey, fileCount: 1 } })
  await storage.assertFileExists(freeKey)

  // WHEN: she writes it there again, in a run that did not write that archive
  const again = await startFileDesk(request, { destination: freeKey })

  // THEN: the rule is the run's own writes, not who wrote the file before
  expect(seenOf(again)).toEqual(seenOf(contract))

  // WHEN (admin control): Inès, an admin, writes the archive over the bundle
  await signIn({ email: 'ines@verdier.example', password: 'Pass123!' })
  const admin = await startFileDesk(request, { destination: BUNDLE_KEY })

  // THEN (admin control): her archive is written, as a run nobody started writes it
  expect(admin).toMatchObject({ status: 'completed', output: { key: BUNDLE_KEY } })
}

/** A step that stores one receipt under its own name. */
const storeReceipt = (name: string, source: string) => ({
  name,
  type: 'file',
  operator: 'upload',
  props: { source, path: `receipts/${name}.txt`, contentType: 'text/plain' },
})

/** Stores two receipts, works out which files to send, then archives that list (`-008`). */
const sendReceipts = {
  name: 'send-receipts',
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    storeReceipt('march', '{{trigger.data.march}}'),
    storeReceipt('april', '{{trigger.data.april}}'),
    {
      name: 'pick',
      type: 'code',
      operator: 'runTypescript',
      props: {
        inputData: { march: '{{steps.march.key}}', april: '{{steps.april.key}}' },
        code: `async function execute(context) {
          return { keys: [context.inputData.march, context.inputData.april] }
        }`,
      },
    },
    {
      name: 'bundle',
      type: 'file',
      operator: 'compress',
      props: { files: '{{pick.result.keys}}', destination: 'archives/receipts.zip' },
    },
    respondWithStepOutput('{{steps.bundle}}'),
  ],
}

/** The body of APP-AUTOMATION-ACTION-FILE-COMPRESS-008, walked by its @spec and the regression. */
const expectListedReceiptsArchived = async ({
  request,
  storage,
}: Pick<DeskFixtures, 'request' | 'storage'>): Promise<void> => {
  // WHEN: the automation runs
  const response = await request.post('/api/automations/send-receipts/webhook', {
    data: {
      march: 'data:text/plain;base64,TWFyY2ggcmVjZWlwdA==',
      april: 'data:text/plain;base64,QXByaWwgcmVjZWlwdA==',
    },
  })
  expect(response.status()).toBe(200)

  // THEN: the archive holds both receipts, under their own names
  const body = (await response.json()) as { readonly output?: Record<string, unknown> }
  expect(body.output).toMatchObject({ key: 'archives/receipts.zip', fileCount: 2 })
  const archive = await storage.getFile('archives/receipts.zip')
  const names = archive.content.toString('latin1')
  expect(names).toContain('march.txt')
  expect(names).toContain('april.txt')
}

/** Stores the receipts of two months and a scan, all named alike, then archives them (`-009`). */
const sendMonths = {
  name: 'send-months',
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    ...[
      { name: 'march', path: '2026/march/receipt.txt' },
      { name: 'april', path: '2026/april/receipt.txt' },
      { name: 'scan', path: '2026/scans/Receipt.TXT' },
    ].map(({ name, path }) => ({
      name,
      type: 'file' as const,
      operator: 'upload' as const,
      props: { source: `{{trigger.data.${name}}}`, path, contentType: 'text/plain' },
    })),
    {
      name: 'bundle',
      type: 'file' as const,
      operator: 'compress' as const,
      props: {
        keys: ['{{steps.march.key}}', '{{steps.april.key}}', '{{steps.scan.key}}'],
        destination: 'archives/months.zip',
      },
    },
    respondWithStepOutput('{{steps.bundle}}'),
  ],
}

/** The files a stored (uncompressed) archive holds: each name with its text, read off its headers. */
const filesInArchive = (zip: Buffer): readonly (readonly [string, string])[] => {
  const files: (readonly [string, string])[] = []
  let at = 0
  while (zip.readUInt32LE(at) === 0x04_03_4b_50) {
    const size = zip.readUInt32LE(at + 18)
    const nameEnd = at + 30 + zip.readUInt16LE(at + 26)
    const start = nameEnd + zip.readUInt16LE(at + 28)
    files.push([
      zip.subarray(at + 30, nameEnd).toString('utf8'),
      zip.subarray(start, start + size).toString('utf8'),
    ])
    at = start + size
  }
  return files
}

/** A text file as an upload step takes it. */
const text = (value: string): string =>
  `data:text/plain;base64,${Buffer.from(value).toString('base64')}`

/** The body of APP-AUTOMATION-ACTION-FILE-COMPRESS-009, walked by its @spec and the regression. */
const expectFilesNamedAlikeKeptApart = async ({
  request,
  storage,
}: Pick<DeskFixtures, 'request' | 'storage'>): Promise<void> => {
  // WHEN: the automation runs
  const response = await request.post('/api/automations/send-months/webhook', {
    data: {
      march: text('March: 42.00'),
      april: text('April: 18.50'),
      scan: text('Scan of the May receipt'),
    },
  })
  expect(response.status()).toBe(200)
  const body = (await response.json()) as { readonly output?: Record<string, unknown> }
  expect(body.output).toMatchObject({ key: 'archives/months.zip', fileCount: 3 })

  // THEN: the archive holds the three files under three names, the first as it
  // was; a name written in other letters counts as the same one, as it does on
  // a computer that opens the archive
  const archive = await storage.getFile('archives/months.zip')
  expect(filesInArchive(archive.content)).toEqual([
    ['receipt.txt', 'March: 42.00'],
    ['receipt (2).txt', 'April: 18.50'],
    ['Receipt (3).TXT', 'Scan of the May receipt'],
  ])
}

test.describe('US-AUTOMATIONS-ACTIONS-FILE-COMPRESS: Compress Action', () => {
  test(
    'APP-AUTOMATION-ACTION-FILE-COMPRESS-001: Creates ZIP from array of storage keys',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An automation that uploads files then compresses them into a ZIP
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'compress-files',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'uploadA',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileA}}',
                  path: 'docs/readme.txt',
                  contentType: 'text/plain',
                },
              },
              {
                name: 'uploadB',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileB}}',
                  path: 'docs/license.txt',
                  contentType: 'text/plain',
                },
              },
              {
                name: 'compress',
                type: 'file',
                operator: 'compress',
                props: {
                  keys: ['{{steps.uploadA.key}}', '{{steps.uploadB.key}}'],
                  destination: 'archives/docs.zip',
                },
              },
              respondWithStepOutput('{{steps.compress}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Compressing multiple files into a ZIP
      const response = await request.post('/api/automations/compress-files/webhook', {
        data: {
          fileA: 'data:text/plain;base64,UkVBRE1F',
          fileB: 'data:text/plain;base64,TElDRU5TRQ==',
        },
      })

      // THEN: ZIP archive actually exists in storage with non-zero size and zip magic.
      expect(response.status()).toBe(200)
      const body = await response.json()
      const zipKey = body.output?.key
      expect(zipKey).toBeDefined()
      expect(body.output?.contentType).toBe('application/zip')

      await storage.assertFileExists(zipKey)
      const zip = await storage.getFile(zipKey)
      expect(zip.content.length).toBeGreaterThan(0)
      // ZIP magic number: 0x50 0x4B (PK)
      expect(zip.content[0]).toBe(0x50)
      expect(zip.content[1]).toBe(0x4b)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-COMPRESS-002: With destination stores ZIP at specified key',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An automation that compresses files to a specific destination
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'compress-dest',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileData}}',
                  path: 'data/export.csv',
                  contentType: 'text/csv',
                },
              },
              {
                name: 'compress',
                type: 'file',
                operator: 'compress',
                props: {
                  keys: ['{{steps.upload.key}}'],
                  destination: 'exports/monthly-report.zip',
                },
              },
              respondWithStepOutput('{{steps.compress}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Compressing with a specified destination
      const response = await request.post('/api/automations/compress-dest/webhook', {
        data: {
          fileData: 'data:text/csv;base64,bmFtZSxhZ2UK',
        },
      })

      // THEN: ZIP is at the exact specified key in storage.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.key).toBe('exports/monthly-report.zip')

      await storage.assertFileExists('exports/monthly-report.zip')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-COMPRESS-003: Without destination uses temp storage',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An automation that compresses without a destination
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'compress-temp',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileData}}',
                  path: 'data/temp-file.txt',
                  contentType: 'text/plain',
                },
              },
              {
                name: 'compress',
                type: 'file',
                operator: 'compress',
                props: {
                  keys: ['{{steps.upload.key}}'],
                },
              },
              respondWithStepOutput('{{steps.compress}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Compressing without specifying a destination
      const response = await request.post('/api/automations/compress-temp/webhook', {
        data: {
          fileData: 'data:text/plain;base64,dGVtcA==',
        },
      })

      // THEN: Auto-generated temp key resolves to a real ZIP file.
      expect(response.status()).toBe(200)
      const body = await response.json()
      const tempKey = body.output?.key
      expect(tempKey).toBeDefined()
      expect(body.output?.temporary).toBe(true)

      await storage.assertFileExists(tempKey)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-COMPRESS-004: Result includes fileCount',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An automation that compresses multiple files
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'compress-count',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'uploadA',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileA}}',
                  path: 'count/a.txt',
                  contentType: 'text/plain',
                },
              },
              {
                name: 'uploadB',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileB}}',
                  path: 'count/b.txt',
                  contentType: 'text/plain',
                },
              },
              {
                name: 'uploadC',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileC}}',
                  path: 'count/c.txt',
                  contentType: 'text/plain',
                },
              },
              {
                name: 'compress',
                type: 'file',
                operator: 'compress',
                props: {
                  keys: ['{{steps.uploadA.key}}', '{{steps.uploadB.key}}', '{{steps.uploadC.key}}'],
                  destination: 'archives/three-files.zip',
                },
              },
              respondWithStepOutput('{{steps.compress}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Compressing 3 files
      const response = await request.post('/api/automations/compress-count/webhook', {
        data: {
          fileA: 'data:text/plain;base64,YQ==',
          fileB: 'data:text/plain;base64,Yg==',
          fileC: 'data:text/plain;base64,Yw==',
        },
      })

      // THEN: 3 inputs were compressed; ZIP exists at the destination.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.fileCount).toBe(3)

      await storage.assertFileExists('archives/three-files.zip')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-COMPRESS-005: Nonexistent source key fails gracefully',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An automation that tries to compress a nonexistent file
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'compress-missing',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'compress',
                type: 'file',
                operator: 'compress',
                props: {
                  keys: ['nonexistent/file.txt'],
                  destination: 'archives/will-fail.zip',
                },
              },
              respondWithStepOutput('{{steps.compress}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Trying to compress a nonexistent file
      const response = await request.post('/api/automations/compress-missing/webhook', { data: {} })

      // THEN: Error reported AND no phantom ZIP was created at the destination.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.error).toBeDefined()

      await storage.assertFileNotExists('archives/will-fail.zip')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-COMPRESS-006: A run someone started by hand puts no file a table field stores into an archive, by key, and a key nothing holds answers alike',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      storage,
    }) => {
      // GIVEN: the staff office, whose desk zips the rota with one more file its
      // user names; Nadia is a member, who may not read the staff table
      await startServerWithSchema(
        staffFileDeskApp({
          type: 'file',
          operator: 'compress',
          props: { keys: [ROTA_KEY, '{{trigger.data.key}}'], destination: 'exports/week-42.zip' },
        })
      )
      await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
      await seedStaffFiles(storage, executeQuery)
      await storage.uploadFile('exports/holidays.txt', 'Inès: 2026-10-20', 'text/plain', 'exports')
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

      // WHEN: she zips the rota with Hugo's contract, then with a key nothing holds
      const refused = await startFileDesk(request, { key: CONTRACT_KEY })
      const missing = await startFileDesk(request, { key: MISSING_KEY })

      // THEN: both answer Resource not found, word for word alike, and no archive is written
      expect(refusalOf(refused)).toBe('Resource not found')
      expect(seenOf(missing)).toEqual(seenOf(refused))
      await storage.assertFileNotExists('exports/week-42.zip')

      // WHEN (control): she zips the rota with the holiday list, in the same exports bucket
      const week = await startFileDesk(request, { key: 'exports/holidays.txt' })

      // THEN (control): the archive holds both
      expect(week).toMatchObject({ status: 'completed', output: { fileCount: 2 } })
      await storage.assertFileExists('exports/week-42.zip')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-COMPRESS-007: A run someone started by hand writes its archive over no file it did not write, catalogued in a bucket or held by none, and answers Resource not found',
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
      // GIVEN: a member's hand-started desk zips the rota at the destination she types
      // WHEN: she targets Hugo's contract, the deploy bundle, a free key, then that key again
      // THEN: every taken key answers Resource not found and keeps its bytes, and an admin's archive is written
      await expectArchiveDestinationOverwriteRefused({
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

  // The list a step found (`-008`): `files` takes a template resolving to a
  // list, which must reach the step as a list, never joined into one text.
  test(
    'APP-AUTOMATION-ACTION-FILE-COMPRESS-008: `files` takes the list of files an earlier step found, up to 1000 files and 100 MiB in total, and archives each of them',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: an automation that stores two receipts, works out which files to
      // send, then archives that list
      await startServerWithSchema({
        name: 'receipts-desk',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [sendReceipts],
      })
      await createAuthenticatedAdmin()

      // WHEN: the automation runs
      // THEN: the archive holds both receipts, under their own names
      await expectListedReceiptsArchived({ request, storage })
    }
  )

  // An archive has no folders, so two files named alike would take one name in it, and the person
  // who opens it would keep only one of them.
  test(
    'APP-AUTOMATION-ACTION-FILE-COMPRESS-009: files that share a name are all kept in the archive, each under a name of its own',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: an automation that archives the receipt of March, the receipt of
      // April and a scan, three files named receipt.txt in three folders
      await startServerWithSchema({
        name: 'receipts-by-month',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [sendMonths],
      })
      await createAuthenticatedAdmin()

      // WHEN: the automation runs
      // THEN: the archive holds the three files under three names
      await expectFilesNamedAlikeKeptApart({ request, storage })
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-FILE-COMPRESS-REGRESSION: user can complete full compress workflow',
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
            name: 'compress-regression',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'uploadA',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileA}}',
                  path: 'regression/a.txt',
                  contentType: 'text/plain',
                },
              },
              {
                name: 'uploadB',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileB}}',
                  path: 'regression/b.txt',
                  contentType: 'text/plain',
                },
              },
              {
                name: 'compressToDest',
                type: 'file',
                operator: 'compress',
                props: {
                  keys: ['{{steps.uploadA.key}}', '{{steps.uploadB.key}}'],
                  destination: 'regression/archive.zip',
                },
              },
              {
                name: 'compressTemp',
                type: 'file',
                operator: 'compress',
                props: {
                  keys: ['{{steps.uploadA.key}}'],
                },
              },
            ],
          },
          // A second automation in the SAME boot config. Action props are indeed fixed at
          // boot, but nothing stops declaring a second automation whose props differ --
          // which is what makes this branch reachable with no re-boot.
          {
            name: 'compress-missing-regression',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'compress',
                type: 'file',
                operator: 'compress',
                props: {
                  keys: ['regression/nonexistent-source.txt'],
                  destination: 'regression/will-fail.zip',
                },
              },
              respondWithStepOutput('{{steps.compress}}'),
            ],
          },
          sendReceipts,
          sendMonths,
        ],
      })
      await createAuthenticatedAdmin()

      // The regression automation chains uploadA → uploadB → compressToDest → compressTemp,
      // so `body.output` is `compressTemp`'s output. Steps 001/002/004 target
      // `compressToDest` properties — those are read via the runs detail endpoint
      // (DEC-021). Step 003 asserts `temporary: true` which is `compressTemp`'s
      // output, so it can stay on `body.output`.

      await test.step('APP-AUTOMATION-ACTION-FILE-COMPRESS-001: creates ZIP from multiple keys', async () => {
        const response = await request.post('/api/automations/compress-regression/webhook', {
          data: {
            fileA: 'data:text/plain;base64,YQ==',
            fileB: 'data:text/plain;base64,Yg==',
          },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        const detail = await request.get(`/api/automations/runs/${body.id}`).then((r) => r.json())
        const compressStep = detail.steps.find((s: { name: string }) => s.name === 'compressToDest')
        expect(compressStep?.output?.contentType).toBe('application/zip')

        await storage.assertFileExists('regression/archive.zip')
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-COMPRESS-002: stores at specified destination', async () => {
        const response = await request.post('/api/automations/compress-regression/webhook', {
          data: {
            fileA: 'data:text/plain;base64,YQ==',
            fileB: 'data:text/plain;base64,Yg==',
          },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        const detail = await request.get(`/api/automations/runs/${body.id}`).then((r) => r.json())
        const compressStep = detail.steps.find((s: { name: string }) => s.name === 'compressToDest')
        expect(compressStep?.output?.key).toBe('regression/archive.zip')
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-COMPRESS-003: without destination uses temp storage', async () => {
        const response = await request.post('/api/automations/compress-regression/webhook', {
          data: {
            fileA: 'data:text/plain;base64,YQ==',
            fileB: 'data:text/plain;base64,Yg==',
          },
        })
        expect([200, 202]).toContain(response.status())
        const body = await webhookAnswerWithRunOutput(request, response)
        expect(body.output?.temporary).toBe(true)
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-COMPRESS-004: result includes fileCount', async () => {
        const response = await request.post('/api/automations/compress-regression/webhook', {
          data: {
            fileA: 'data:text/plain;base64,YQ==',
            fileB: 'data:text/plain;base64,Yg==',
          },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        const detail = await request.get(`/api/automations/runs/${body.id}`).then((r) => r.json())
        const compressStep = detail.steps.find((s: { name: string }) => s.name === 'compressToDest')
        expect(compressStep?.output?.fileCount).toBe(2)
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-COMPRESS-005: nonexistent source key fails gracefully', async () => {
        const response = await request.post(
          '/api/automations/compress-missing-regression/webhook',
          {
            data: {},
          }
        )
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.error).toBeDefined()

        // No phantom ZIP: a compress that half-succeeded would still report an error.
        await storage.assertFileNotExists('regression/will-fail.zip')
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-COMPRESS-008: `files` takes the list of files an earlier step found, and archives each of them', async () => {
        await expectListedReceiptsArchived({ request, storage })
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-COMPRESS-009: files that share a name are all kept in the archive, each under a name of its own', async () => {
        await expectFilesNamedAlikeKeptApart({ request, storage })
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-COMPRESS-006: A run someone started by hand puts no file a table field stores into an archive, by key, and a key nothing holds answers alike', async () => {
        // GIVEN: the staff office, whose desk zips the rota with one more file its
        // user names; Nadia is a member, who may not read the staff table
        await startServerWithSchema(
          staffFileDeskApp({
            type: 'file',
            operator: 'compress',
            props: { keys: [ROTA_KEY, '{{trigger.data.key}}'], destination: 'exports/week-42.zip' },
          }),
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
        await seedStaffFiles(storage, executeQuery)
        await storage.uploadFile(
          'exports/holidays.txt',
          'Inès: 2026-10-20',
          'text/plain',
          'exports'
        )
        await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

        // WHEN: she zips the rota with Hugo's contract, then with a key nothing holds
        const refused = await startFileDesk(request, { key: CONTRACT_KEY })
        const missing = await startFileDesk(request, { key: MISSING_KEY })

        // THEN: both answer Resource not found, word for word alike, and no archive is written
        expect(refusalOf(refused)).toBe('Resource not found')
        expect(seenOf(missing)).toEqual(seenOf(refused))
        await storage.assertFileNotExists('exports/week-42.zip')

        // WHEN (control): she zips the rota with the holiday list, in the same exports bucket
        const week = await startFileDesk(request, { key: 'exports/holidays.txt' })

        // THEN (control): the archive holds both
        expect(week).toMatchObject({ status: 'completed', output: { fileCount: 2 } })
        await storage.assertFileExists('exports/week-42.zip')
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-COMPRESS-007: A run someone started by hand writes its archive over no file it did not write, catalogued in a bucket or held by none, and answers Resource not found', async () => {
        await expectArchiveDestinationOverwriteRefused({
          request,
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          executeQuery,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
          signIn,
          storage,
        })
      })
    }
  )
})
