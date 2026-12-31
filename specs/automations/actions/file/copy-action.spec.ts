/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, freshOnFirstBoot } from '@/specs/fixtures'
import { MEETING_RECORDING, readAudioFixture } from '@/specs/fixtures/audio'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import { makeTestPng, readPngDimensions } from '@/specs/fixtures/image'
import {
  CONTRACT_KEY,
  CONTRACT_TEXT,
  type DeskAnswer,
  HANDBOOK_KEY,
  HANDBOOK_TEXT,
  MISSING_KEY,
  ROTA_KEY,
  refusalOf,
  seedOfficeShelves,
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
 * The shop's gallery, a public bucket of product covers, and one automation
 * that copies the file at `from` onto `to`, answering its step result. Two
 * covers of different shapes, so the variant a download answers names the
 * image it was derived from: `?width=10` of the landscape is 10x5, of the
 * portrait 10x20.
 */
const COVER_COPY_APP = {
  name: 'shop-gallery-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  buckets: [{ name: 'gallery', public: true }],
  automations: [
    {
      name: 'copy-cover',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'shelve',
          type: 'file',
          operator: 'copy',
          props: { sourceKey: '{{trigger.data.from}}', destinationKey: '{{trigger.data.to}}' },
        },
        respondWithStepOutput('{{steps.shelve}}'),
      ],
    },
  ],
} as AppEncoded
const LANDSCAPE_COVER = makeTestPng(40, 20)
const PORTRAIT_COVER = makeTestPng(20, 40)

/** The size of the 10-pixel-wide PNG variant the gallery serves for `key`, or the status it answers instead. */
const galleryVariant = async (
  request: APIRequestContext,
  key: string
): Promise<{ width: number; height: number } | number> => {
  const answer = await request.get(`/api/buckets/gallery/files/${key}?width=10&format=png`)
  return answer.status() === 200
    ? readPngDimensions(Buffer.from(await answer.body()))
    : answer.status()
}

/**
 * E2E Tests for File Copy Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-FILE-COPY
 */

/** What the speech mock transcribes the archived recording into. */
const ARCHIVED_TRANSCRIPT =
  'Réunion commerciale du lundi : le devis Dupont est validé, relance du cabinet Martin jeudi.'

/**
 * The recording archive (APP-AUTOMATION-ACTION-FILE-COPY-004): recordings are uploaded into the
 * declared `recordings` bucket, and an automation files each one under
 * `archive/` with `file/copy`, then transcribes the archived file with
 * `ai/transcribe` reading from that same bucket. The transcribe step only
 * finds the file when the copied object still belongs to `recordings`.
 */
const RECORDING_ARCHIVE_APP = {
  name: 'recording-archive-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  buckets: [{ name: 'recordings' }],
  automations: [
    {
      name: 'archive-recording',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'archive',
          type: 'file',
          operator: 'copy',
          props: {
            sourceKey: '{{trigger.data.key}}',
            destinationKey: 'archive/{{trigger.data.key}}',
          },
        },
        {
          name: 'transcribe',
          type: 'ai',
          operator: 'transcribe',
          props: { source: '{{archive.key}}', bucket: 'recordings' },
        },
      ],
    },
  ],
} as AppEncoded

/** Upload Monday's recording into the `recordings` bucket and return its key. */
async function uploadRecording(request: APIRequestContext): Promise<string> {
  const upload = await request.post('/api/buckets/recordings/files', {
    multipart: {
      file: {
        name: MEETING_RECORDING,
        mimeType: 'audio/wav',
        buffer: readAudioFixture(MEETING_RECORDING),
      },
    },
  })
  expect(upload.status()).toBe(201)
  const { key } = (await upload.json()) as { key: string }
  return key
}

/**
 * What a starter can tell two copies apart by, leaving out what the run's own
 * first step stored (a fresh key each run).
 */
const copyVerdict = (answer: DeskAnswer) => ({
  status: answer.status,
  error: answer.error,
  refusal: answer.output?.['error'],
  copied: answer.output?.['copied'],
  destinationKey: answer.output?.['destinationKey'],
})

/**
 * APP-AUTOMATION-ACTION-FILE-COPY-006, as one callable body shared by its @spec test and the
 * regression. `expect`-prefixed so the progress analyser reads the assertions it holds.
 */
const expectCopyOntoTakenKeyRefused = async ({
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
  // GIVEN: the staff office, whose desk stores the text its user sends in
  // `contracts`, then copies that file onto the key its user types; Nadia
  // is a member, who may not read the staff table nor Hugo's contract
  await startServerWithSchema(
    staffFileDeskApp(
      {
        type: 'file',
        operator: 'copy',
        props: {
          sourceKey: '{{steps.stage.key}}',
          destinationKey: '{{trigger.data.destination}}',
        },
      },
      {
        stage: {
          type: 'file',
          operator: 'upload',
          props: { source: '{{trigger.data.content}}', bucket: 'contracts' },
        },
      }
    )
  )
  await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
  await seedStaffFiles(storage, executeQuery)
  await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })
  const content = `data:text/plain;base64,${Buffer.from('Avenant — salaire annuel brut 1 EUR').toString('base64')}`

  // WHEN: she copies what she stored onto the key of Hugo's contract, in
  // the same bucket
  const overwrite = await startFileDesk(request, { content, destination: CONTRACT_KEY })

  // AND: onto the key of the rota, which another bucket holds
  const elsewhere = await startFileDesk(request, { content, destination: ROTA_KEY })

  // THEN: both answer Resource not found, word for word alike, and
  // neither says that a key is taken or by which bucket
  expect(refusalOf(overwrite)).toBe('Resource not found')
  expect(copyVerdict(elsewhere)).toEqual(copyVerdict(overwrite))
  expect(JSON.stringify([overwrite, elsewhere])).not.toContain('failed to write')

  // AND: Hugo's contract keeps its bytes and its bucket, his record still
  // names it, and the rota is untouched
  expect((await storage.getFile(CONTRACT_KEY)).content.toString()).toBe(CONTRACT_TEXT)
  const catalog = await executeQuery(
    'SELECT bucket FROM system.file_storage_metadata WHERE key = $1',
    [CONTRACT_KEY]
  )
  expect(catalog.rows).toEqual([{ bucket: 'contracts' }])
  const staff = await executeQuery('SELECT contract FROM staff WHERE id = 1')
  expect(JSON.stringify(staff.rows[0]?.['contract'])).toContain(CONTRACT_KEY)
  expect((await storage.getFile(ROTA_KEY)).content.toString()).toBe(
    'Lundi: Nadia, Omar. Mardi: Inès.'
  )

  // WHEN (control): she copies what she stored onto a key nothing holds
  const freeKey = 'contracts/nadia-roux-avenant.txt'
  const fresh = await startFileDesk(request, { content, destination: freeKey })

  // THEN (control): the copy is written
  expect(fresh).toMatchObject({
    status: 'completed',
    output: { copied: true, destinationKey: freeKey },
  })
  await storage.assertFileExists(freeKey)

  // WHEN: she copies onto that same key again, in a new run that did not write it
  const again = await startFileDesk(request, { content, destination: freeKey })

  // THEN: the rule is the run's own writes, not who wrote the file before
  expect(copyVerdict(again)).toEqual(copyVerdict(overwrite))

  // WHEN (admin control): Inès, an admin, copies onto that key
  await signIn({ email: 'ines@verdier.example', password: 'Pass123!' })
  const admin = await startFileDesk(request, { content, destination: freeKey })

  // THEN (admin control): her copy replaces it, as a run nobody started does
  expect(admin).toMatchObject({
    status: 'completed',
    output: { copied: true, destinationKey: freeKey },
  })
}

/** The team planning's key, stored as the composed (NFC) spelling of its `é`. */
const PLANNING_KEY = 'exports/planning-\u00e9quipe.txt'

/** The same key in decomposed (NFD) spelling: `e` followed by a combining acute accent. */
const PLANNING_KEY_DECOMPOSED = 'exports/planning-e\u0301quipe.txt'

/** The team planning's text. */
const PLANNING_TEXT = 'Planning équipe — semaine 43 : Nadia matin, Omar soir'

/**
 * APP-AUTOMATION-ACTION-FILE-COPY-007, as one callable body shared by its @spec test and the
 * regression. `expect`-prefixed so the progress analyser reads the assertions
 * it holds.
 */
const expectCopyOntoOtherSpellingRefused = async ({
  request,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
  storage,
}: Omit<DeskFixtures, 'signIn'>): Promise<void> => {
  // GIVEN: the staff office, whose desk copies this week's rota onto the key
  // its user types; the team planning is stored in `exports` under its
  // composed spelling; Nadia is a member
  await startServerWithSchema(
    staffFileDeskApp({
      type: 'file',
      operator: 'copy',
      props: { sourceKey: ROTA_KEY, destinationKey: '{{trigger.data.destination}}' },
    })
  )
  await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
  await seedStaffFiles(storage, executeQuery)
  await storage.uploadFile(PLANNING_KEY, PLANNING_TEXT, 'text/plain', 'exports')
  await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

  // WHEN: she copies the rota onto the planning's key in its decomposed spelling
  const respelled = await startFileDesk(request, { destination: PLANNING_KEY_DECOMPOSED })

  // AND: onto Hugo's contract, a key the run did not write
  const taken = await startFileDesk(request, { destination: CONTRACT_KEY })

  // THEN: the respelled key answers Resource not found, word for word as a taken key does,
  // and names neither spelling
  expect(refusalOf(respelled)).toBe('Resource not found')
  expect(copyVerdict(respelled)).toEqual(copyVerdict(taken))
  expect(JSON.stringify(respelled).normalize('NFC')).not.toContain('planning')

  // AND: the planning keeps its bytes under its own spelling
  expect((await storage.getFile(PLANNING_KEY)).content.toString()).toBe(PLANNING_TEXT)

  // WHEN (control): she copies the rota onto a key no spelling of which is stored
  const freeKey = 'exports/rota-semaine-43.txt'
  const fresh = await startFileDesk(request, { destination: freeKey })

  // THEN (control): the copy is written
  expect(fresh).toMatchObject({
    status: 'completed',
    output: { copied: true, destinationKey: freeKey },
  })
}

/** A member tool started by hand: `steps`, behind a manual trigger any member may start. */
const memberTool = (name: string, steps: readonly Readonly<Record<string, unknown>>[]) => ({
  name,
  trigger: { type: 'manual', label: name, requiredRole: 'member' },
  actions: steps,
})

/** A `file/delete` step removing what step `from` wrote. */
const deleteWrittenBy = (from: string) => ({
  name: 'tidy',
  type: 'file',
  operator: 'delete',
  props: { key: `{{steps.${from}.key}}` },
})

/**
 * APP-AUTOMATION-ACTION-FILE-COPY-008, as one callable body shared by its @spec test and the
 * regression. `expect`-prefixed so the progress analyser reads the assertions
 * it holds.
 */
const expectHandStartedRunOwnsItsCopies = async ({
  request,
  startServerWithSchema,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
  storage,
}: Omit<DeskFixtures, 'signIn' | 'executeQuery'>): Promise<void> => {
  // GIVEN: the staff office with its `archive` bucket, which every member may
  // download from and only an admin may delete from; last year's handbook is
  // stored there. Its desk deletes the key its user types. Three member tools
  // make a copy of the handbook in `archive` and tidy it in the same run: one
  // copies it and deletes the copy, one copies it, moves the copy and deletes
  // what it moved, one uploads from its key into `archive` and deletes that.
  // Nadia is a member.
  const office = staffFileDeskApp(
    { type: 'file', operator: 'delete', props: { key: '{{trigger.data.key}}' } },
    { archive: true }
  )
  const copyHandbook = (destinationKey: string) => ({
    name: 'copyHandbook',
    type: 'file',
    operator: 'copy',
    props: { sourceKey: HANDBOOK_KEY, destinationKey },
  })
  await startServerWithSchema({
    ...office,
    automations: [
      ...(office.automations ?? []),
      memberTool('annotate-handbook', [
        copyHandbook('archive/livret-2025-annote.txt'),
        deleteWrittenBy('copyHandbook'),
      ]),
      memberTool('file-handbook-copy', [
        copyHandbook('archive/livret-2025-brouillon.txt'),
        {
          name: 'fileCopy',
          type: 'file',
          operator: 'move',
          props: {
            sourceKey: '{{steps.copyHandbook.key}}',
            destinationKey: 'archive/livret-2025-classe.txt',
          },
        },
        deleteWrittenBy('fileCopy'),
      ]),
      memberTool('relay-handbook', [
        {
          name: 'relayHandbook',
          type: 'file',
          operator: 'upload',
          props: { source: HANDBOOK_KEY, bucket: 'archive', contentType: 'text/plain' },
        },
        deleteWrittenBy('relayHandbook'),
      ]),
    ],
  } as AppEncoded)
  await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
  await seedOfficeShelves(storage)
  await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })
  const start = async (automation: string): Promise<DeskAnswer> => {
    const response = await request.post(`/api/automations/${automation}/trigger`, { data: {} })
    expect(response.status()).toBe(200)
    return (await response.json()) as DeskAnswer
  }

  // WHEN (control): she deletes the handbook itself from her desk
  const handbook = await startFileDesk(request, { key: HANDBOOK_KEY })

  // THEN (control): it is refused — she may not delete a file in `archive`
  expect(refusalOf(handbook)).toBe('Resource not found')

  // WHEN: she copies the handbook and deletes the copy in the same run
  const annotated = await start('annotate-handbook')

  // THEN: the run deletes the copy it wrote
  expect(annotated).toMatchObject({ status: 'completed', output: { deleted: true } })
  await storage.assertFileNotExists('archive/livret-2025-annote.txt')

  // WHEN: she copies it, moves the copy, then deletes what she moved
  const filed = await start('file-handbook-copy')

  // THEN: the run moves its copy and deletes the moved file
  expect(filed).toMatchObject({ status: 'completed', output: { deleted: true } })
  await storage.assertFileNotExists('archive/livret-2025-brouillon.txt')
  await storage.assertFileNotExists('archive/livret-2025-classe.txt')

  // WHEN: she uploads from the handbook's key into `archive`, then deletes that
  const relayed = await start('relay-handbook')

  // THEN: the run deletes the file its upload wrote
  expect(relayed).toMatchObject({ status: 'completed', output: { deleted: true } })
  await storage.assertFileNotExists(String(relayed.output?.['key']))

  // AND: the handbook itself is untouched
  expect((await storage.getFile(HANDBOOK_KEY)).content.toString()).toBe(HANDBOOK_TEXT)
}

test.describe('US-AUTOMATIONS-ACTIONS-FILE-COPY: Copy Action', () => {
  test(
    'APP-AUTOMATION-ACTION-FILE-COPY-001: Copy creates duplicate at destination key',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An automation that uploads a file then copies it
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'copy-file',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileData}}',
                  path: 'originals/source.txt',
                  contentType: 'text/plain',
                },
              },
              {
                name: 'copyFile',
                type: 'file',
                operator: 'copy',
                props: {
                  sourceKey: '{{steps.upload.key}}',
                  destinationKey: 'backups/source-copy.txt',
                },
              },
              respondWithStepOutput('{{steps.copyFile}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Triggering the automation
      const response = await request.post('/api/automations/copy-file/webhook', {
        data: {
          fileData: 'data:text/plain;base64,SGVsbG8gV29ybGQ=',
        },
      })

      // THEN: A duplicate exists at the destination key with same bytes as source.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.destinationKey).toBe('backups/source-copy.txt')
      expect(body.output?.copied).toBe(true)

      await storage.assertFileExists('originals/source.txt')
      await storage.assertFileExists('backups/source-copy.txt')
      const src = await storage.getFile('originals/source.txt')
      const dst = await storage.getFile('backups/source-copy.txt')
      expect(dst.content.equals(src.content)).toBe(true)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-COPY-002: Copy preserves original at source key',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An automation that copies and then verifies the source still exists
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'copy-preserve',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileData}}',
                  path: 'originals/preserved.txt',
                  contentType: 'text/plain',
                },
              },
              {
                name: 'copyFile',
                type: 'file',
                operator: 'copy',
                props: {
                  sourceKey: '{{steps.upload.key}}',
                  destinationKey: 'backups/preserved-copy.txt',
                },
              },
              {
                name: 'verifySource',
                type: 'file',
                operator: 'getMetadata',
                props: {
                  key: '{{steps.upload.key}}',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Triggering the copy automation
      const response = await request.post('/api/automations/copy-preserve/webhook', {
        data: {
          fileData: 'data:text/plain;base64,cHJlc2VydmVk',
        },
      })

      // THEN: Source still exists alongside the copy (copy != move).
      // verifySource (getMetadata) is the last action, so `body.output` is its output;
      // the copyFile result is read via the runs detail endpoint (DEC-021).
      expect(response.status()).toBe(200)
      const body = await response.json()
      const detail = await request.get(`/api/automations/runs/${body.id}`).then((r) => r.json())
      const copyStep = detail.steps.find((s: { name: string }) => s.name === 'copyFile')
      expect(copyStep?.output?.key).toBeDefined()
      expect(copyStep?.output?.error).toBeUndefined()

      await storage.assertFileExists('originals/preserved.txt')
      await storage.assertFileExists('backups/preserved-copy.txt')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-COPY-003: Copy to existing key overwrites destination',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An automation that uploads two files then copies one over the other
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'copy-overwrite',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'uploadOriginal',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.originalData}}',
                  path: 'files/original.txt',
                  contentType: 'text/plain',
                },
              },
              {
                name: 'uploadExisting',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.existingData}}',
                  path: 'files/target.txt',
                  contentType: 'text/plain',
                },
              },
              {
                name: 'copyOverwrite',
                type: 'file',
                operator: 'copy',
                props: {
                  sourceKey: '{{steps.uploadOriginal.key}}',
                  destinationKey: 'files/target.txt',
                },
              },
              respondWithStepOutput('{{steps.copyOverwrite}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Copying to an existing destination key
      const response = await request.post('/api/automations/copy-overwrite/webhook', {
        data: {
          originalData: 'data:text/plain;base64,bmV3IGNvbnRlbnQ=',
          existingData: 'data:text/plain;base64,b2xkIGNvbnRlbnQ=',
        },
      })

      // THEN: Destination now contains the SOURCE content ('new content'), not the old.
      // Why: a no-op copy that left target.txt unchanged would still pass the body check.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.copied).toBe(true)
      expect(body.output?.destinationKey).toBe('files/target.txt')

      const target = await storage.getFile('files/target.txt')
      expect(target.content.toString()).toBe('new content')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-COPY-004: a copy of a file held in a bucket stays in that bucket, so a later step reading the bucket finds the copy',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: the recording archive with a configured speech endpoint, and
      // Monday's recording uploaded into the `recordings` bucket
      await ai.seedTranscription(ARCHIVED_TRANSCRIPT)
      await startServerWithSchema(RECORDING_ARCHIVE_APP, { env: ai.getSpeechEnv() })
      await createAuthenticatedAdmin()
      const key = await uploadRecording(request)

      // WHEN: the recording is archived
      const response = await request.post('/api/automations/archive-recording/webhook', {
        data: { key },
      })
      // A failed step answers 500, and its error is on the run, not in the answer,
      // so the run's error is read first
      const body = await response.json()
      const run = await request.get(`/api/automations/runs/${body.id}`).then((r) => r.json())
      expect(run.error).toBeNull()
      expect(response.status()).toBe(200)

      // THEN: the copied file reads through the bucket it came from
      const archived = await request.get(`/api/buckets/recordings/files/archive/${key}`)
      expect(archived.status()).toBe(200)

      // AND: the transcribe step reading `recordings` finds it and returns the
      // transcript — "recording not found" is what an unattributed copy gives
      const detail = await request.get(`/api/automations/runs/${body.id}`).then((r) => r.json())
      const transcribe = detail.steps.find((s: { name: string }) => s.name === 'transcribe')
      expect(transcribe?.status).toBe('completed')
      expect(transcribe?.output?.text).toBe(ARCHIVED_TRANSCRIPT)
      expect(await ai.getTranscriptionRequests()).toHaveLength(1)

      // AND: the source is still there, since a copy leaves it in place
      expect((await request.get(`/api/buckets/recordings/files/${key}`)).status()).toBe(200)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-COPY-005: A run someone started by hand copies no file a table field stores, by key, and a key nothing holds answers alike',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      storage,
    }) => {
      // GIVEN: the staff office, whose desk copies the file at the key its
      // user types into the shared exports folder; Nadia is a member, who may
      // not read the staff table and so not Hugo's contract
      await startServerWithSchema(
        staffFileDeskApp({
          type: 'file',
          operator: 'copy',
          props: { sourceKey: '{{trigger.data.key}}', destinationKey: 'exports/desk-copy.txt' },
        })
      )
      await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
      await seedStaffFiles(storage, executeQuery)
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

      // WHEN: she copies the file at Hugo's contract key, then at a key nothing holds
      const refused = await startFileDesk(request, { key: CONTRACT_KEY })
      const missing = await startFileDesk(request, { key: MISSING_KEY })

      // THEN: both answer Resource not found, word for word alike
      expect(refusalOf(refused)).toBe('Resource not found')
      expect(seenOf(missing)).toEqual(seenOf(refused))
      expect(JSON.stringify(refused)).not.toContain('size')

      // AND: no copy was written, and Hugo's contract is where it was
      await storage.assertFileNotExists('exports/desk-copy.txt')
      await storage.assertFileExists(CONTRACT_KEY)

      // WHEN (control): she copies this week's rota, in a bucket no field stores into
      const rota = await startFileDesk(request, { key: ROTA_KEY })

      // THEN (control): the copy is written
      expect(rota).toMatchObject({
        status: 'completed',
        output: { copied: true, sourceKey: ROTA_KEY },
      })
      await storage.assertFileExists('exports/desk-copy.txt')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-COPY-006: A run someone started by hand copies onto no key that already holds a file it did not write, answers Resource not found whichever bucket holds that key, and the file there is unchanged',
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
      // GIVEN: a member's hand-started desk stores a file in `contracts`, then copies it onto the key she types
      // WHEN: she copies onto Hugo's contract, onto the rota, onto a key nothing holds, then onto that copy again
      // THEN: a taken key answers Resource not found whatever holds it, nothing there changes, and an admin's copy still replaces
      await expectCopyOntoTakenKeyRefused({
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
    'APP-AUTOMATION-ACTION-FILE-COPY-007: A run someone started by hand copies onto no other spelling of a stored key, and answers Resource not found naming neither key',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      storage,
    }) => {
      // GIVEN: a member's hand-started desk copies the rota onto the key she types; the planning is stored under its NFC spelling
      // WHEN: she copies onto the planning's NFD spelling, and onto a taken key
      // THEN: both answer Resource not found alike, no key is named, and the planning is unchanged
      await expectCopyOntoOtherSpellingRefused({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        storage,
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-COPY-008: A run someone started by hand owns the copy it makes of a stored file it may read, by copy or by an upload from its key, and may move or delete that copy later in the same run where its starter may not delete the original',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      storage,
    }) => {
      // GIVEN: member tools that copy last year's handbook in a bucket she may not delete from, then tidy the copy
      // WHEN: she runs them by hand
      // THEN: each run moves or deletes its own copy, while the handbook itself stays hers to read only
      await expectHandStartedRunOwnsItsCopies({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        storage,
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-COPY-009: A copy over an existing image is served in every size from the copied image, never from a variant of the image it replaced',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: the gallery's landscape cover, a portrait waiting under
      // `incoming/`, and a thumbnail of the cover already served once
      await startServerWithSchema(COVER_COPY_APP)
      await storage.uploadFile('cover.png', LANDSCAPE_COVER, 'image/png', 'gallery')
      await storage.uploadFile('incoming/portrait.png', PORTRAIT_COVER, 'image/png', 'gallery')
      await createAuthenticatedAdmin()
      expect(await galleryVariant(request, 'cover.png')).toEqual({ width: 10, height: 5 })

      // WHEN: the automation copies the portrait over the cover
      const copied = await request.post('/api/automations/copy-cover/webhook', {
        data: { from: 'incoming/portrait.png', to: 'cover.png' },
      })

      // THEN (control): the copy ran and the cover's stored bytes are the portrait's
      expect(copied.status()).toBe(200)
      expect((await copied.json()).output).toMatchObject({
        copied: true,
        destinationKey: 'cover.png',
      })
      expect((await storage.getFile('cover.png')).content.equals(PORTRAIT_COVER)).toBe(true)

      // THEN: the cover's thumbnail is derived from the portrait
      expect(await galleryVariant(request, 'cover.png')).toEqual({ width: 10, height: 20 })
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-FILE-COPY-REGRESSION: user can complete full copy workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      storage,
      ai,
      executeQuery,
      createAuthenticatedMember,
      signIn,
    }) => {
      test.setTimeout(120_000)

      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'copy-regression',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileData}}',
                  path: 'regression/source.txt',
                  contentType: 'text/plain',
                },
              },
              {
                name: 'copyFile',
                type: 'file',
                operator: 'copy',
                props: {
                  sourceKey: '{{steps.upload.key}}',
                  destinationKey: 'regression/copy.txt',
                },
              },
              {
                name: 'verifySource',
                type: 'file',
                operator: 'getMetadata',
                props: {
                  key: '{{steps.upload.key}}',
                },
              },
              respondWithStepOutput({
                copied: '{{steps.copyFile.copied}}',
                error: '{{steps.copyFile.error}}',
              }),
            ],
          },
          // A second automation in the SAME boot config. Action props are indeed fixed at
          // boot, but nothing stops declaring a second automation whose props differ --
          // which is what makes the overwrite branch (AC-003) reachable with no re-boot.
          {
            name: 'copy-overwrite-regression',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'uploadOriginal',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.originalData}}',
                  path: 'regression/overwrite-original.txt',
                  contentType: 'text/plain',
                },
              },
              {
                name: 'uploadExisting',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.existingData}}',
                  path: 'regression/overwrite-target.txt',
                  contentType: 'text/plain',
                },
              },
              {
                name: 'copyOverwrite',
                type: 'file',
                operator: 'copy',
                props: {
                  sourceKey: '{{steps.uploadOriginal.key}}',
                  destinationKey: 'regression/overwrite-target.txt',
                },
              },
              respondWithStepOutput('{{steps.copyOverwrite}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-FILE-COPY-001: copy creates duplicate at destination', async () => {
        const response = await request.post('/api/automations/copy-regression/webhook', {
          data: {
            fileData: 'data:text/plain;base64,Y29weQ==',
          },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.copied).toBe(true)

        await storage.assertFileExists('regression/copy.txt')
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-COPY-002: copy preserves original at source', async () => {
        const response = await request.post('/api/automations/copy-regression/webhook', {
          data: {
            fileData: 'data:text/plain;base64,Y29weQ==',
          },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.error).toBeUndefined()

        await storage.assertFileExists('regression/source.txt')
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-COPY-003: copy to existing key overwrites destination', async () => {
        // The second automation uploads stale bytes to the target key, then copies fresh
        // bytes over it in the same run -- so the overwrite-vs-stale contrast is observable.
        const response = await request.post('/api/automations/copy-overwrite-regression/webhook', {
          data: {
            originalData: 'data:text/plain;base64,bmV3IGNvbnRlbnQ=',
            existingData: 'data:text/plain;base64,b2xkIGNvbnRlbnQ=',
          },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.copied).toBe(true)
        expect(body.output?.destinationKey).toBe('regression/overwrite-target.txt')

        const target = await storage.getFile('regression/overwrite-target.txt')
        expect(target.content.toString()).toBe('new content')
      })

      // ── Story 2: APP-AUTOMATION-ACTION-FILE-COPY-REGRESSION-2
      {
        const { key } =
          await test.step('APP-AUTOMATION-ACTION-FILE-COPY-REGRESSION-2: an archived recording is transcribed from its bucket', async () => {
            await ai.reset()

            await ai.seedTranscription(ARCHIVED_TRANSCRIPT)
            await startServerWithSchema(RECORDING_ARCHIVE_APP, {
              freshDatabase: true,
              env: ai.getSpeechEnv(),
            })
            await createAuthenticatedAdmin()
            const key = await uploadRecording(request)
            return { key }
          })

        await test.step('APP-AUTOMATION-ACTION-FILE-COPY-004: the copied file stays in its bucket and is transcribed from it', async () => {
          const response = await request.post('/api/automations/archive-recording/webhook', {
            data: { key },
          })
          // A failed step answers 500, and its error is on the run, not in the answer,
          // so the run's error is read first
          const body = await response.json()
          const run = await request.get(`/api/automations/runs/${body.id}`).then((r) => r.json())
          expect(run.error).toBeNull()
          expect(response.status()).toBe(200)
          const archived = await request.get(`/api/buckets/recordings/files/archive/${key}`)
          expect(archived.status()).toBe(200)
          const detail = await request.get(`/api/automations/runs/${body.id}`).then((r) => r.json())
          const transcribe = detail.steps.find((s: { name: string }) => s.name === 'transcribe')
          expect(transcribe?.output?.text).toBe(ARCHIVED_TRANSCRIPT)
        })
      }

      await test.step('APP-AUTOMATION-ACTION-FILE-COPY-005: A run someone started by hand copies no file a table field stores, by key, and a key nothing holds answers alike', async () => {
        // GIVEN: the staff office, whose desk copies the file at the key its
        // user types into the shared exports folder; Nadia is a member, who may
        // not read the staff table and so not Hugo's contract
        await startServerWithSchema(
          staffFileDeskApp({
            type: 'file',
            operator: 'copy',
            props: { sourceKey: '{{trigger.data.key}}', destinationKey: 'exports/desk-copy.txt' },
          }),
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
        await seedStaffFiles(storage, executeQuery)
        await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

        // WHEN: she copies the file at Hugo's contract key, then at a key nothing holds
        const refused = await startFileDesk(request, { key: CONTRACT_KEY })
        const missing = await startFileDesk(request, { key: MISSING_KEY })

        // THEN: both answer Resource not found, word for word alike
        expect(refusalOf(refused)).toBe('Resource not found')
        expect(seenOf(missing)).toEqual(seenOf(refused))
        expect(JSON.stringify(refused)).not.toContain('size')

        // AND: no copy was written, and Hugo's contract is where it was
        await storage.assertFileNotExists('exports/desk-copy.txt')
        await storage.assertFileExists(CONTRACT_KEY)

        // WHEN (control): she copies this week's rota, in a bucket no field stores into
        const rota = await startFileDesk(request, { key: ROTA_KEY })

        // THEN (control): the copy is written
        expect(rota).toMatchObject({
          status: 'completed',
          output: { copied: true, sourceKey: ROTA_KEY },
        })
        await storage.assertFileExists('exports/desk-copy.txt')
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-COPY-REGRESSION-3: a member copies files by hand and never onto a file her run did not write — APP-AUTOMATION-ACTION-FILE-COPY-006: A run someone started by hand copies onto no key that already holds a file it did not write, answers Resource not found whichever bucket holds that key, and the file there is unchanged', async () => {
        await expectCopyOntoTakenKeyRefused({
          request,
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          executeQuery,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
          signIn,
          storage,
        })
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-COPY-007: A run someone started by hand copies onto no other spelling of a stored key, and answers Resource not found naming neither key', async () => {
        await expectCopyOntoOtherSpellingRefused({
          request,
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          executeQuery,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
          storage,
        })
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-COPY-008: A run someone started by hand owns the copy it makes of a stored file it may read, by copy or by an upload from its key, and may move or delete that copy later in the same run where its starter may not delete the original', async () => {
        await expectHandStartedRunOwnsItsCopies({
          request,
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          createAuthenticatedAdmin,
          createAuthenticatedMember,
          storage,
        })
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-COPY-009: A copy over an existing image is served in every size from the copied image, never from a variant of the image it replaced', async () => {
        // The shop's gallery, a landscape cover with a thumbnail served once, and a portrait waiting
        await startServerWithSchema(COVER_COPY_APP, { freshDatabase: true })
        await storage.uploadFile('cover.png', LANDSCAPE_COVER, 'image/png', 'gallery')
        await storage.uploadFile('incoming/portrait.png', PORTRAIT_COVER, 'image/png', 'gallery')
        await createAuthenticatedAdmin()
        expect(await galleryVariant(request, 'cover.png')).toEqual({ width: 10, height: 5 })

        const copied = await request.post('/api/automations/copy-cover/webhook', {
          data: { from: 'incoming/portrait.png', to: 'cover.png' },
        })

        expect(copied.status()).toBe(200)
        expect((await copied.json()).output).toMatchObject({
          copied: true,
          destinationKey: 'cover.png',
        })
        expect((await storage.getFile('cover.png')).content.equals(PORTRAIT_COVER)).toBe(true)
        expect(await galleryVariant(request, 'cover.png')).toEqual({ width: 10, height: 20 })
      })
    }
  )
})
