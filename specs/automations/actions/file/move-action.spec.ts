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
  NADIA_CONTRACT_KEY,
  ROTA_KEY,
  deskStepOf,
  refusalOf,
  seedOfficeShelves,
  seedSelfServiceContracts,
  seedStaffFiles,
  seenOf,
  selfServiceDeskApp,
  staffFileDeskApp,
  startFileDesk,
  startSelfService,
  type DeskFixtures,
} from './staff-file-desk'
import type { AppEncoded } from '@/domain/models/app'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * The shop's gallery, a public bucket of product covers, and one automation
 * that moves the file at `from` onto `to`, answering its step result. The
 * cover is a landscape, so `?width=10` of it is 10x5 and a variant names the
 * image it was derived from.
 */
const COVER_MOVE_APP = {
  name: 'shop-gallery-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  buckets: [{ name: 'gallery', public: true }],
  automations: [
    {
      name: 'archive-cover',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'shelve',
          type: 'file',
          operator: 'move',
          props: { sourceKey: '{{trigger.data.from}}', destinationKey: '{{trigger.data.to}}' },
        },
        respondWithStepOutput('{{steps.shelve}}'),
      ],
    },
  ],
} as AppEncoded
const LANDSCAPE_COVER = makeTestPng(40, 20)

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
 * E2E Tests for File Move Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-FILE-MOVE
 */

/** What the speech mock transcribes the archived recording into. */
const ARCHIVED_TRANSCRIPT =
  'Réunion commerciale du lundi : le devis Dupont est validé, relance du cabinet Martin jeudi.'

/**
 * The recording archive (APP-AUTOMATION-ACTION-FILE-MOVE-004): recordings are uploaded into the
 * declared `recordings` bucket, and an automation files each one under
 * `archive/` with `file/move`, then transcribes the archived file with
 * `ai/transcribe` reading from that same bucket. The transcribe step only
 * finds the file when the moved object still belongs to `recordings`.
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
          operator: 'move',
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
 * What a starter can tell two moves apart by, leaving out what the run's own
 * first step stored.
 */
const moveVerdict = (answer: DeskAnswer) => ({
  status: answer.status,
  error: answer.error,
  refusal: answer.output?.['error'],
  moved: answer.output?.['moved'],
})

/**
 * APP-AUTOMATION-ACTION-FILE-MOVE-006, as one callable body shared by its @spec test and the
 * regression. `expect`-prefixed so the progress analyser reads the assertions it holds.
 */
const expectMoveOntoTakenKeyRefused = async ({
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
  // `contracts` at the key its user names, then moves the file at one key
  // onto another; Nadia is a member, who may not read Hugo's contract
  await startServerWithSchema(
    staffFileDeskApp(
      {
        type: 'file',
        operator: 'move',
        props: {
          sourceKey: '{{trigger.data.source}}',
          destinationKey: '{{trigger.data.destination}}',
        },
      },
      {
        stage: {
          type: 'file',
          operator: 'upload',
          props: {
            source: '{{trigger.data.content}}',
            bucket: 'contracts',
            path: '{{trigger.data.draft}}',
          },
        },
      }
    )
  )
  await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
  await seedStaffFiles(storage, executeQuery)
  await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })
  const content = `data:text/plain;base64,${Buffer.from('Avenant — salaire annuel brut 1 EUR').toString('base64')}`

  // WHEN: she moves the draft she stored onto the key of Hugo's contract
  const overwrite = await startFileDesk(request, {
    content,
    draft: 'contracts/draft-1.txt',
    source: 'contracts/draft-1.txt',
    destination: CONTRACT_KEY,
  })

  // AND: she moves the rota onto its own key
  const ontoItself = await startFileDesk(request, {
    content,
    draft: 'contracts/draft-2.txt',
    source: ROTA_KEY,
    destination: ROTA_KEY,
  })

  // THEN: both answer Resource not found, word for word alike
  expect(refusalOf(overwrite)).toBe('Resource not found')
  expect(moveVerdict(ontoItself)).toEqual(moveVerdict(overwrite))

  // AND: Hugo's contract keeps its bytes and his record still names it,
  // the draft was not removed, and the rota is still there
  expect((await storage.getFile(CONTRACT_KEY)).content.toString()).toBe(CONTRACT_TEXT)
  const staff = await executeQuery('SELECT contract FROM staff WHERE id = 1')
  expect(JSON.stringify(staff.rows[0]?.['contract'])).toContain(CONTRACT_KEY)
  await storage.assertFileExists('contracts/draft-1.txt')
  expect((await storage.getFile(ROTA_KEY)).content.toString()).toBe(
    'Lundi: Nadia, Omar. Mardi: Inès.'
  )

  // WHEN (control): she moves a draft she stored onto a key nothing holds
  const freeKey = 'contracts/nadia-roux-avenant.txt'
  const fresh = await startFileDesk(request, {
    content,
    draft: 'contracts/draft-3.txt',
    source: 'contracts/draft-3.txt',
    destination: freeKey,
  })

  // THEN (control): the draft moved
  expect(fresh).toMatchObject({ status: 'completed', output: { moved: true } })
  await storage.assertFileExists(freeKey)
  await storage.assertFileNotExists('contracts/draft-3.txt')

  // WHEN (admin control): Inès, an admin, moves a draft onto that key,
  // which her run did not write
  await signIn({ email: 'ines@verdier.example', password: 'Pass123!' })
  const admin = await startFileDesk(request, {
    content,
    draft: 'contracts/draft-4.txt',
    source: 'contracts/draft-4.txt',
    destination: freeKey,
  })

  // THEN (admin control): her move replaces it, as a run nobody started does
  expect(admin).toMatchObject({ status: 'completed', output: { moved: true } })
  await storage.assertFileNotExists('contracts/draft-4.txt')
}

/** The fixtures a hand-started move criterion runs on. */
type MoveFixtures = Pick<
  DeskFixtures,
  | 'request'
  | 'startServerWithSchema'
  | 'executeQuery'
  | 'createAuthenticatedAdmin'
  | 'createAuthenticatedMember'
  | 'signIn'
  | 'storage'
>

/** What tells two moves apart once a read step ran first: status, failure and refusal. */
const moveRefusal = (answer: DeskAnswer) => ({
  status: answer.status,
  error: answer.error,
  refusal: answer.output?.['error'],
})

/**
 * APP-AUTOMATION-ACTION-FILE-MOVE-007, as one callable body shared by its @spec test and the
 * regression. `expect`-prefixed so the progress analyser reads the assertions it holds.
 */
const expectReadKeyMovesNothing = async ({
  request,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
  signIn,
  storage,
}: MoveFixtures): Promise<void> => {
  // GIVEN: the staff office opened to its members, whose desks read a staff
  // record and then move a file onto the key its user names: the key the read
  // handed the run (`my-contract`) or the key its user types (`file-desk`).
  // Nadia owns her own record and may read it, but only an admin changes a
  // staff record. Last year's handbook sits in `archive`, which every member
  // may download and only an admin may delete; the rota sits in `exports`,
  // which any member may delete from.
  await startServerWithSchema(
    selfServiceDeskApp({
      archive: true,
      desk: (key) => ({
        type: 'file',
        operator: 'move',
        props: { sourceKey: key, destinationKey: '{{trigger.data.destination}}' },
      }),
    })
  )
  await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
  const hugo = await createAuthenticatedMember({ email: 'hugo@verdier.example' })
  const nadia = await createAuthenticatedMember({
    email: 'nadia@verdier.example',
    password: 'Pass123!',
  })
  await seedSelfServiceContracts(storage, executeQuery, {
    hugo: hugo.user.id,
    nadia: nadia.user.id,
  })
  await seedOfficeShelves(storage)

  // WHEN: Nadia, by hand, reads her own record and moves its contract, by the
  // key the read handed her run, into the exports folder
  const own = await startSelfService(request, 'my-contract', {
    staff: '2',
    destination: 'exports/nadia-roux-contract.txt',
  })

  // AND: she moves the handbook, which she may download but not delete
  const handbook = await startSelfService(request, 'file-desk', {
    staff: '2',
    key: HANDBOOK_KEY,
    destination: 'exports/staff-handbook-2025.txt',
  })

  // THEN: both moves answer Resource not found, word for word alike
  expect(refusalOf(own)).toBe('Resource not found')
  expect(moveRefusal(handbook)).toEqual(moveRefusal(own))

  // AND: neither file was removed or copied, and her record still names her contract
  await storage.assertFileExists(NADIA_CONTRACT_KEY)
  expect((await storage.getFile(HANDBOOK_KEY)).content.toString()).toBe(HANDBOOK_TEXT)
  await storage.assertFileNotExists('exports/nadia-roux-contract.txt')
  await storage.assertFileNotExists('exports/staff-handbook-2025.txt')
  const rows = await executeQuery('SELECT contract FROM staff WHERE id = 2')
  expect(JSON.stringify(rows.rows[0]?.['contract'])).toContain(NADIA_CONTRACT_KEY)

  // WHEN (control): she moves the rota, in a bucket that lets any member delete
  const rota = await startSelfService(request, 'file-desk', {
    staff: '2',
    key: ROTA_KEY,
    destination: 'exports/rota-week-42-archived.txt',
  })

  // THEN (control): the rota moved
  expect(rota).toMatchObject({ status: 'completed', output: { moved: true } })
  await storage.assertFileNotExists(ROTA_KEY)
  await storage.assertFileExists('exports/rota-week-42-archived.txt')

  // WHEN (system control): the nightly webhook, which nobody starts, moves the handbook
  const nightly = await request.post('/api/automations/file-desk-nightly/webhook', {
    data: { staff: '2', key: HANDBOOK_KEY, destination: 'exports/staff-handbook-2025.txt' },
  })

  // THEN (system control): the run nobody started moves it
  expect(nightly.status()).toBe(200)
  await storage.assertFileNotExists(HANDBOOK_KEY)
  await storage.assertFileExists('exports/staff-handbook-2025.txt')

  // WHEN (admin control): Inès, an admin, reads Nadia's record and moves its contract
  await signIn({ email: 'ines@verdier.example', password: 'Pass123!' })
  const admin = await startSelfService(request, 'my-contract', {
    staff: '2',
    destination: 'exports/nadia-roux-contract.txt',
  })

  // THEN (admin control): it moved, as a run nobody started moves it
  expect(admin).toMatchObject({ status: 'completed', output: { moved: true } })
  await storage.assertFileNotExists(NADIA_CONTRACT_KEY)
  await storage.assertFileExists('exports/nadia-roux-contract.txt')
}

/** The refusal a move onto its own source key answers, in every run. */
const SAME_KEY_REFUSAL = 'file.move destinationKey must differ from sourceKey'

/**
 * APP-AUTOMATION-ACTION-FILE-MOVE-008, as one callable body shared by its @spec test and the
 * regression. `expect`-prefixed so the progress analyser reads the assertions it holds.
 */
const expectMoveOntoItselfRefused = async ({
  request,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedAdmin,
  storage,
}: Pick<
  MoveFixtures,
  'request' | 'startServerWithSchema' | 'executeQuery' | 'createAuthenticatedAdmin' | 'storage'
>): Promise<void> => {
  // GIVEN: the staff office, whose desk moves the file at one key onto
  // another, behind a webhook nobody signs in to and behind a manual trigger;
  // Inès is an admin
  await startServerWithSchema(
    staffFileDeskApp({
      type: 'file',
      operator: 'move',
      props: {
        sourceKey: '{{trigger.data.source}}',
        destinationKey: '{{trigger.data.destination}}',
      },
    })
  )
  await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
  await seedStaffFiles(storage, executeQuery)
  const rotaText = 'Lundi: Nadia, Omar. Mardi: Inès.'

  // WHEN: the nightly webhook, which nobody starts, moves the rota onto its own key
  const nightly = await request.post('/api/automations/file-desk-nightly/webhook', {
    data: { source: ROTA_KEY, destination: ROTA_KEY },
  })
  const { id } = (await nightly.json()) as { id: string }

  // THEN: the move is refused with a plain error, and nothing is moved
  const step = await deskStepOf(request, id)
  expect(step?.['output']).toEqual({ error: SAME_KEY_REFUSAL })

  // AND: the rota is still stored, with its bytes
  expect((await storage.getFile(ROTA_KEY)).content.toString()).toBe(rotaText)

  // WHEN: Inès, by hand, moves Hugo's contract onto its own key
  const admin = await startFileDesk(request, { source: CONTRACT_KEY, destination: CONTRACT_KEY })

  // THEN: she reads the same refusal, and the contract is still stored with its bytes
  expect(admin).toMatchObject({ status: 'completed', output: { error: SAME_KEY_REFUSAL } })
  expect((await storage.getFile(CONTRACT_KEY)).content.toString()).toBe(CONTRACT_TEXT)

  // WHEN (control): she moves the rota onto a key nothing holds
  const archived = await startFileDesk(request, {
    source: ROTA_KEY,
    destination: 'exports/rota-week-42-archived.txt',
  })

  // THEN (control): the rota moved
  expect(archived).toMatchObject({ status: 'completed', output: { moved: true } })
  expect((await storage.getFile('exports/rota-week-42-archived.txt')).content.toString()).toBe(
    rotaText
  )
}

test.describe('US-AUTOMATIONS-ACTIONS-FILE-MOVE: Move Action', () => {
  test(
    'APP-AUTOMATION-ACTION-FILE-MOVE-001: Move relocates to destination and deletes source',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An automation that uploads a file then moves it
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'move-file',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileData}}',
                  path: 'inbox/pending.txt',
                  contentType: 'text/plain',
                },
              },
              {
                name: 'moveFile',
                type: 'file',
                operator: 'move',
                props: {
                  sourceKey: '{{steps.upload.key}}',
                  destinationKey: 'archive/processed.txt',
                },
              },
              respondWithStepOutput('{{steps.moveFile}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Triggering the move automation
      const response = await request.post('/api/automations/move-file/webhook', {
        data: {
          fileData: 'data:text/plain;base64,bW92ZSBtZQ==',
        },
      })

      // THEN: Destination has the file; source no longer exists.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.destinationKey).toBe('archive/processed.txt')
      expect(body.output?.moved).toBe(true)

      await storage.assertFileExists('archive/processed.txt')
      await storage.assertFileNotExists('inbox/pending.txt')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-MOVE-002: Move result contains new key',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An automation that moves a file and uses the new key
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'move-result',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileData}}',
                  path: 'staging/file.txt',
                  contentType: 'text/plain',
                },
              },
              {
                name: 'moveFile',
                type: 'file',
                operator: 'move',
                props: {
                  sourceKey: '{{steps.upload.key}}',
                  destinationKey: 'production/file.txt',
                },
              },
              {
                name: 'verifyMoved',
                type: 'file',
                operator: 'getMetadata',
                props: {
                  key: '{{steps.moveFile.destinationKey}}',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Triggering the move automation
      const response = await request.post('/api/automations/move-result/webhook', {
        data: {
          fileData: 'data:text/plain;base64,cmVzdWx0',
        },
      })

      // THEN: The move result key resolves to a real file in storage.
      // The verifyMoved action runs last, so its getMetadata output is `body.output`;
      // moveFile's `destinationKey`/`key` are asserted via the runs detail API (DEC-021).
      expect(response.status()).toBe(200)
      const body = await response.json()
      const detail = await request.get(`/api/automations/runs/${body.id}`).then((r) => r.json())
      const moveStep = detail.steps.find((s: { name: string }) => s.name === 'moveFile')
      expect(moveStep?.output?.destinationKey).toBe('production/file.txt')
      expect(moveStep?.output?.key).toBeDefined()

      await storage.assertFileExists('production/file.txt')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-MOVE-003: Source key no longer exists after move',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An automation that moves a file then checks the old location
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'move-verify-gone',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileData}}',
                  path: 'old-location/file.txt',
                  contentType: 'text/plain',
                },
              },
              {
                name: 'moveFile',
                type: 'file',
                operator: 'move',
                props: {
                  sourceKey: '{{steps.upload.key}}',
                  destinationKey: 'new-location/file.txt',
                },
              },
              {
                name: 'checkOldLocation',
                type: 'file',
                operator: 'getMetadata',
                props: {
                  key: '{{steps.upload.key}}',
                },
                continueOnError: true,
              },
              respondWithStepOutput('{{steps.checkOldLocation}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Triggering the move automation
      const response = await request.post('/api/automations/move-verify-gone/webhook', {
        data: {
          fileData: 'data:text/plain;base64,Z29uZQ==',
        },
      })

      // THEN: Source path is gone, new path holds the file.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.error).toBeDefined()

      await storage.assertFileNotExists('old-location/file.txt')
      await storage.assertFileExists('new-location/file.txt')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-MOVE-004: a move of a file held in a bucket stays in that bucket, so a later step reading the bucket finds the moved file',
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

      // THEN: the moved file reads through the bucket it came from
      const archived = await request.get(`/api/buckets/recordings/files/archive/${key}`)
      expect(archived.status()).toBe(200)

      // AND: the transcribe step reading `recordings` finds it and returns the
      // transcript — "recording not found" is what an unattributed move gives
      const detail = await request.get(`/api/automations/runs/${body.id}`).then((r) => r.json())
      const transcribe = detail.steps.find((s: { name: string }) => s.name === 'transcribe')
      expect(transcribe?.status).toBe('completed')
      expect(transcribe?.output?.text).toBe(ARCHIVED_TRANSCRIPT)
      expect(await ai.getTranscriptionRequests()).toHaveLength(1)

      // AND: the source is gone, since a move takes it away
      expect((await request.get(`/api/buckets/recordings/files/${key}`)).status()).toBe(404)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-MOVE-005: A run someone started by hand moves no file a table field stores, by key, and a key nothing holds answers alike',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      storage,
    }) => {
      // GIVEN: the staff office, whose desk files the document at the key its
      // user types into the archive folder; Nadia is a member, who may not read
      // the staff table
      await startServerWithSchema(
        staffFileDeskApp({
          type: 'file',
          operator: 'move',
          props: { sourceKey: '{{trigger.data.key}}', destinationKey: 'exports/archived.txt' },
        })
      )
      await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
      await seedStaffFiles(storage, executeQuery)
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

      // WHEN: she moves the file at Hugo's contract key, then at a key nothing holds
      const refused = await startFileDesk(request, { key: CONTRACT_KEY })
      const missing = await startFileDesk(request, { key: MISSING_KEY })

      // THEN: both answer Resource not found, word for word alike
      expect(refusalOf(refused)).toBe('Resource not found')
      expect(seenOf(missing)).toEqual(seenOf(refused))

      // AND: Hugo's contract was neither removed nor copied
      await storage.assertFileExists(CONTRACT_KEY)
      await storage.assertFileNotExists('exports/archived.txt')

      // WHEN (control): she archives this week's rota, in a bucket no field stores into
      const rota = await startFileDesk(request, { key: ROTA_KEY })

      // THEN (control): the rota moved
      expect(rota).toMatchObject({
        status: 'completed',
        output: { moved: true, sourceKey: ROTA_KEY },
      })
      await storage.assertFileNotExists(ROTA_KEY)
      await storage.assertFileExists('exports/archived.txt')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-MOVE-006: A run someone started by hand moves onto no key that already holds a file it did not write, its own source key included, answers Resource not found, and neither file is changed or removed',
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
      // GIVEN: a member's hand-started desk stores a draft in `contracts`, then moves the file at one key onto another
      // WHEN: she moves a draft onto Hugo's contract and the rota onto its own key
      // THEN: both answer Resource not found, no file is changed or removed, and a free key and an admin's move still work
      await expectMoveOntoTakenKeyRefused({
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
    'APP-AUTOMATION-ACTION-FILE-MOVE-007: A run someone started by hand moves a file only when it wrote that file or its starter may delete it through the files API: a key it read from a record and a file in a bucket she may download but not delete answer alike with Resource not found, and nothing is copied or removed',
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
      // GIVEN: a member who may read her own staff record but not change it, and a bucket she may download from but not delete from
      // WHEN: her hand-started runs move her contract by the key a read handed them, and the handbook
      // THEN: both answer Resource not found and nothing moves, while a bucket that lets her
      // delete, a run nobody started and an admin starter move them
      await expectReadKeyMovesNothing({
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
    'APP-AUTOMATION-ACTION-FILE-MOVE-008: A move whose destination key is its source key is refused in every run, with a plain error naming the two props, and the file stays where it was',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin, storage }) => {
      // GIVEN: a desk that moves a file onto the key its user names, behind a webhook and a manual trigger
      // WHEN: a run nobody started, then an admin by hand, move a file onto its own key
      // THEN: both read the plain refusal and the file keeps its bytes, while a move onto a free key still moves
      await expectMoveOntoItselfRefused({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        storage,
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-MOVE-009: After a move no size of the image is served at the key it left, while its new key serves them',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: the gallery's landscape cover, with a thumbnail of it already served once
      await startServerWithSchema(COVER_MOVE_APP)
      await storage.uploadFile('cover.png', LANDSCAPE_COVER, 'image/png', 'gallery')
      await createAuthenticatedAdmin()
      expect(await galleryVariant(request, 'cover.png')).toEqual({ width: 10, height: 5 })

      // WHEN: the automation moves the cover to the archive
      const moved = await request.post('/api/automations/archive-cover/webhook', {
        data: { from: 'cover.png', to: 'archive/cover.png' },
      })

      // THEN (control): the move ran and nothing is stored at the old key any more
      expect(moved.status()).toBe(200)
      expect((await moved.json()).output).toMatchObject({ moved: true })
      await storage.assertFileNotExists('cover.png')

      // THEN: the old key answers 404 for the thumbnail too
      expect(await galleryVariant(request, 'cover.png')).toBe(404)

      // AND: the archived cover is served in that size, from the same landscape
      expect(await galleryVariant(request, 'archive/cover.png')).toEqual({ width: 10, height: 5 })
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-FILE-MOVE-REGRESSION: user can complete full move workflow',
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
            name: 'move-regression',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileData}}',
                  path: 'inbox/regression.txt',
                  contentType: 'text/plain',
                },
              },
              {
                name: 'moveFile',
                type: 'file',
                operator: 'move',
                props: {
                  sourceKey: '{{steps.upload.key}}',
                  destinationKey: 'archive/regression.txt',
                },
              },
              {
                name: 'verifyDest',
                type: 'file',
                operator: 'getMetadata',
                props: {
                  key: '{{steps.moveFile.destinationKey}}',
                },
              },
              {
                name: 'verifySourceGone',
                type: 'file',
                operator: 'getMetadata',
                props: {
                  key: '{{steps.upload.key}}',
                },
                continueOnError: true,
              },
              respondWithStepOutput({
                moved: '{{steps.moveFile.moved}}',
                key: '{{steps.moveFile.key}}',
                error: '{{steps.verifySourceGone.error}}',
              }),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-FILE-MOVE-001: move relocates file to destination', async () => {
        const response = await request.post('/api/automations/move-regression/webhook', {
          data: {
            fileData: 'data:text/plain;base64,bW92ZQ==',
          },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.moved).toBe(true)

        await storage.assertFileExists('archive/regression.txt')
        await storage.assertFileNotExists('inbox/regression.txt')
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-MOVE-002: result contains new key', async () => {
        const response = await request.post('/api/automations/move-regression/webhook', {
          data: {
            fileData: 'data:text/plain;base64,bW92ZQ==',
          },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.key).toBeDefined()
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-MOVE-003: source no longer exists', async () => {
        const response = await request.post('/api/automations/move-regression/webhook', {
          data: {
            fileData: 'data:text/plain;base64,bW92ZQ==',
          },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.error).toBeDefined()
      })

      // ── Story 2: APP-AUTOMATION-ACTION-FILE-MOVE-REGRESSION-2
      {
        const { key } =
          await test.step('APP-AUTOMATION-ACTION-FILE-MOVE-REGRESSION-2: an archived recording is transcribed from its bucket', async () => {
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

        await test.step('APP-AUTOMATION-ACTION-FILE-MOVE-004: the moved file stays in its bucket and is transcribed from it', async () => {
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

      await test.step('APP-AUTOMATION-ACTION-FILE-MOVE-005: A run someone started by hand moves no file a table field stores, by key, and a key nothing holds answers alike', async () => {
        // GIVEN: the staff office, whose desk files the document at the key its
        // user types into the archive folder; Nadia is a member, who may not read
        // the staff table
        await startServerWithSchema(
          staffFileDeskApp({
            type: 'file',
            operator: 'move',
            props: { sourceKey: '{{trigger.data.key}}', destinationKey: 'exports/archived.txt' },
          }),
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
        await seedStaffFiles(storage, executeQuery)
        await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

        // WHEN: she moves the file at Hugo's contract key, then at a key nothing holds
        const refused = await startFileDesk(request, { key: CONTRACT_KEY })
        const missing = await startFileDesk(request, { key: MISSING_KEY })

        // THEN: both answer Resource not found, word for word alike
        expect(refusalOf(refused)).toBe('Resource not found')
        expect(seenOf(missing)).toEqual(seenOf(refused))

        // AND: Hugo's contract was neither removed nor copied
        await storage.assertFileExists(CONTRACT_KEY)
        await storage.assertFileNotExists('exports/archived.txt')

        // WHEN (control): she archives this week's rota, in a bucket no field stores into
        const rota = await startFileDesk(request, { key: ROTA_KEY })

        // THEN (control): the rota moved
        expect(rota).toMatchObject({
          status: 'completed',
          output: { moved: true, sourceKey: ROTA_KEY },
        })
        await storage.assertFileNotExists(ROTA_KEY)
        await storage.assertFileExists('exports/archived.txt')
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-MOVE-REGRESSION-3: a member moves files by hand and never onto a file her run did not write — APP-AUTOMATION-ACTION-FILE-MOVE-006: A run someone started by hand moves onto no key that already holds a file it did not write, its own source key included, answers Resource not found, and neither file is changed or removed', async () => {
        await expectMoveOntoTakenKeyRefused({
          request,
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          executeQuery,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
          signIn,
          storage,
        })
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-MOVE-REGRESSION-4: a member moves by hand only what she may delete, and no run moves a file onto itself — APP-AUTOMATION-ACTION-FILE-MOVE-007: A run someone started by hand moves a file only when it wrote that file or its starter may delete it through the files API: a key it read from a record and a file in a bucket she may download but not delete answer alike with Resource not found, and nothing is copied or removed', async () => {
        await expectReadKeyMovesNothing({
          request,
          startServerWithSchema: (app) => startServerWithSchema(app, { freshDatabase: true }),
          executeQuery,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
          signIn,
          storage,
        })
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-MOVE-008: A move whose destination key is its source key is refused in every run, with a plain error naming the two props, and the file stays where it was', async () => {
        await expectMoveOntoItselfRefused({
          request,
          startServerWithSchema: (app) => startServerWithSchema(app, { freshDatabase: true }),
          executeQuery,
          createAuthenticatedAdmin,
          storage,
        })
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-MOVE-009: After a move no size of the image is served at the key it left, while its new key serves them', async () => {
        // The shop's gallery, with a thumbnail of its landscape cover served once
        await startServerWithSchema(COVER_MOVE_APP, { freshDatabase: true })
        await storage.uploadFile('cover.png', LANDSCAPE_COVER, 'image/png', 'gallery')
        await createAuthenticatedAdmin()
        expect(await galleryVariant(request, 'cover.png')).toEqual({ width: 10, height: 5 })

        const moved = await request.post('/api/automations/archive-cover/webhook', {
          data: { from: 'cover.png', to: 'archive/cover.png' },
        })

        expect(moved.status()).toBe(200)
        expect((await moved.json()).output).toMatchObject({ moved: true })
        await storage.assertFileNotExists('cover.png')
        expect(await galleryVariant(request, 'cover.png')).toBe(404)
        expect(await galleryVariant(request, 'archive/cover.png')).toEqual({ width: 10, height: 5 })
      })
    }
  )
})
