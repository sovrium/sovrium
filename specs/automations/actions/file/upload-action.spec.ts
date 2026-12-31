/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect, freshOnFirstBoot } from '@/specs/fixtures'
import {
  findRunSteps,
  getLatestRunByName,
  latestRunIdOf,
  respondWithStepOutput,
  webhookAnswerWithRunOutput,
} from '@/specs/fixtures/automations'
import { createSharedLocalStore } from '@/specs/fixtures/host-actions'
import {
  BUNDLE_BYTES,
  BUNDLE_KEY,
  CONTRACT_KEY,
  CONTRACT_TEXT,
  MISSING_KEY,
  ROTA_KEY,
  deskStepOf,
  refusalOf,
  seedStaffFiles,
  seenOf,
  staffFileDeskApp,
  startFileDesk,
  type DeskFixtures,
} from './staff-file-desk'
import type { ServerFixtures } from '@/specs/fixtures'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for File Upload Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-FILE-UPLOAD
 */

/**
 * APP-AUTOMATION-ACTION-FILE-UPLOAD-005 — a download that needs credentials.
 *
 * A LinkedIn messaging API (Unipile-shaped) serves a message attachment only
 * to a request carrying its API key in `X-API-KEY`. The key lives in the
 * environment; the step names it with `$env`, and the attachment is stored.
 */
const MESSAGING_API_KEY = 'unp_live_atelierMarceau_7Q2w'
const ATTACHMENT_NAME = 'att_9QZ-devis-signe.pdf'
const ATTACHMENT_BYTES = Buffer.from(
  '%PDF-1.4\n1 0 obj << /Title (Devis 2026-118 signe) >> endobj\n%%EOF\n',
  'utf-8'
)

const authenticatedDownloadApp = () => ({
  name: 'atelier-marceau',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  env: [{ key: 'UNIPILE_API_KEY', required: true }],
  automations: [
    {
      name: 'store-linkedin-attachment',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'uploadFile',
          type: 'file' as const,
          operator: 'upload' as const,
          props: {
            source: '{{trigger.data.url}}',
            headers: { 'X-API-KEY': '$env.UNIPILE_API_KEY' },
            path: 'linkedin/attachments/{{trigger.data.filename}}',
            contentType: 'application/pdf',
          },
        },
        respondWithStepOutput('{{steps.uploadFile}}'),
      ],
    },
  ],
})

/**
 * APP-AUTOMATION-ACTION-FILE-UPLOAD-006 — every header value is a secret.
 *
 * An operator who writes the key inline, or builds a header from a template,
 * gets the same protection as one who reads it from `$env`: the value is sent,
 * and never recorded. The run carries the step's other inputs, so the absence
 * of the header values is measured against a record that does exist.
 */
const INLINE_API_KEY = 'unp_inline_atelierMarceau_5c9e'
const ACCOUNT_SUFFIX = 'atelier-marceau-77'

const inlineHeadersApp = () => ({
  name: 'atelier-marceau',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  automations: [
    {
      name: 'store-with-inline-key',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'uploadFile',
          type: 'file' as const,
          operator: 'upload' as const,
          props: {
            source: '{{trigger.data.url}}',
            headers: {
              'X-API-KEY': INLINE_API_KEY,
              'X-Account': 'acct-{{trigger.data.account}}',
            },
            path: 'linkedin/attachments/inline-key.pdf',
            contentType: 'application/pdf',
          },
        },
      ],
    },
  ],
})

/**
 * APP-AUTOMATION-ACTION-FILE-UPLOAD-007 to -009 — a file stored in a bucket.
 *
 * Atelier Marceau mirrors its LinkedIn inbox into a `messages` table whose `attachment` column is
 * bound to `message-attachments`. An automation stores the file the messaging API hands over and
 * writes its key into the message. Without `bucket` the file belongs to no bucket, and the column
 * refuses the key.
 */
const SIGNED_QUOTE_PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj << /Title (Devis 2026-118 signe - Maison Lefort) >> endobj\n%%EOF\n',
  'utf-8'
)
const SIGNED_QUOTE_DATA_URI = `data:application/pdf;base64,${SIGNED_QUOTE_PDF.toString('base64')}`

const inboxApp = (
  upload: { readonly bucket: string; readonly path?: string },
  { attach = true }: { readonly attach?: boolean } = {}
) =>
  ({
    name: 'atelier-marceau-inbox',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    buckets: [
      {
        name: 'message-attachments',
        permissions: { upload: ['admin'], download: ['admin'], delete: ['admin'] },
      },
    ],
    tables: [
      {
        id: 1,
        name: 'messages',
        fields: [
          { id: 1, name: 'sender', type: 'single-line-text', required: true },
          { id: 2, name: 'body', type: 'long-text' },
          {
            id: 3,
            name: 'attachment',
            type: 'single-attachment',
            bucket: 'message-attachments',
          },
        ],
        permissions: {
          read: ['admin'],
          create: ['admin'],
          update: ['admin'],
          delete: ['admin'],
        },
      },
    ],
    automations: [
      {
        name: 'mirror-linkedin-attachment',
        trigger: { type: 'webhook', method: 'POST' },
        actions: [
          {
            name: 'storeFile',
            type: 'file',
            operator: 'upload',
            props: {
              source: '{{trigger.data.fileData}}',
              contentType: 'application/pdf',
              ...upload,
            },
          },
          ...(attach
            ? [
                {
                  name: 'attachToMessage',
                  type: 'record',
                  operator: 'update',
                  props: {
                    table: 'messages',
                    filter: {
                      conditions: [
                        { field: 'sender', operator: 'equals', value: '{{trigger.data.sender}}' },
                      ],
                    },
                    data: { attachment: '{{steps.storeFile.key}}' },
                  },
                } as const,
              ]
            : []),
        ],
      },
    ],
  }) as const

/**
 * APP-AUTOMATION-ACTION-FILE-UPLOAD-012, as one callable body shared by its @spec test and the
 * regression. `expect`-prefixed so the progress analyser reads the assertions it holds.
 */
const expectTakenPathRefusedAlike = async ({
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
  // the shared exports bucket at the path she gives; Nadia is a member
  await startServerWithSchema(
    staffFileDeskApp({
      type: 'file',
      operator: 'upload',
      props: {
        source: '{{trigger.data.content}}',
        bucket: 'exports',
        path: '{{trigger.data.path}}',
      },
    })
  )
  await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
  await seedStaffFiles(storage, executeQuery)
  await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })
  const content = `data:text/plain;base64,${Buffer.from('Planning corrigé').toString('base64')}`

  // WHEN: she uploads at the key of Hugo's contract, which `contracts`
  // holds, then at the key of the rota, which nobody's automation wrote
  const contract = await startFileDesk(request, { content, path: CONTRACT_KEY })
  const rota = await startFileDesk(request, { content, path: ROTA_KEY })

  // THEN: both fail with Resource not found, word for word alike, and
  // name neither a bucket nor who wrote the file
  expect(refusalOf(contract)).toBe('Resource not found')
  expect(seenOf(rota)).toEqual(seenOf(contract))
  for (const run of [contract, rota]) {
    const step = JSON.stringify(await deskStepOf(request, run.id))
    expect(step).toContain('Resource not found')
    expect(step).not.toContain('bucket "contracts"')
    expect(step).not.toContain('did not generate')
  }

  // AND: neither file changed
  expect((await storage.getFile(CONTRACT_KEY)).content.toString()).toBe(CONTRACT_TEXT)
  expect((await storage.getFile(ROTA_KEY)).content.toString()).toBe(
    'Lundi: Nadia, Omar. Mardi: Inès.'
  )

  // WHEN (control): she uploads at a path nothing holds
  const fresh = await startFileDesk(request, { content, path: 'exports/planning-corrige.txt' })

  // THEN (control): the file is stored
  expect(fresh).toMatchObject({
    status: 'completed',
    output: { key: 'exports/planning-corrige.txt', bucket: 'exports' },
  })

  // WHEN (admin control): Inès, an admin, uploads at the key of Hugo's contract
  await signIn({ email: 'ines@verdier.example', password: 'Pass123!' })
  const admin = await startFileDesk(request, { content, path: CONTRACT_KEY })

  // THEN (admin control): she reads why, and nothing is written either
  expect(admin.status).toBe('failed')
  expect(refusalOf(admin)).toBe(
    `file.upload cannot write the file: "${CONTRACT_KEY}" already belongs to bucket "contracts"`
  )
  expect((await storage.getFile(CONTRACT_KEY)).content.toString()).toBe(CONTRACT_TEXT)
}

/** The fixtures a hand-started upload criterion runs on. */
type UploadFixtures = Pick<
  DeskFixtures,
  | 'request'
  | 'startServerWithSchema'
  | 'executeQuery'
  | 'createAuthenticatedAdmin'
  | 'createAuthenticatedMember'
  | 'signIn'
  | 'storage'
>

/** `text` as the data URI a desk sends as its upload's source. */
const textSource = (text: string): string =>
  `data:text/plain;base64,${Buffer.from(text).toString('base64')}`

/** What tells two refused uploads apart: the status and the refusal. */
const uploadVerdict = (answer: { readonly status: string; readonly error?: string }) => ({
  status: answer.status,
  refusal: refusalOf(answer as Parameters<typeof refusalOf>[0]),
})

/**
 * APP-AUTOMATION-ACTION-FILE-UPLOAD-013, as one callable body shared by its @spec test and the
 * regression. `expect`-prefixed so the progress analyser reads the assertions it holds.
 */
const expectEarlierRunUploadTaken = async ({
  request,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
  signIn,
  storage,
}: UploadFixtures): Promise<void> => {
  // GIVEN: the staff office, whose desk stores the text its user sends in the
  // shared exports bucket at the path she gives, twice in one run: a draft
  // first, then the final text over it. Inès is an admin, Nadia a member.
  const uploadAtPath = {
    type: 'file',
    operator: 'upload',
    props: {
      source: '{{trigger.data.content}}',
      bucket: 'exports',
      path: '{{trigger.data.path}}',
    },
  }
  await startServerWithSchema(staffFileDeskApp(uploadAtPath, { stage: uploadAtPath }))
  await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
  await seedStaffFiles(storage, executeQuery)
  const leave = 'exports/conges-equipe-octobre.txt'
  const notes = 'exports/nadia-roux-notes.txt'

  // AND: Inès, by hand, stores the team's leave schedule through the desk
  const schedule = await startFileDesk(request, {
    content: textSource('Congés octobre : Omar du 20 au 24.'),
    path: leave,
  })
  expect(schedule.status).toBe('completed')
  await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

  // WHEN: Nadia, by hand, stores her own text at the path of that schedule,
  // which an earlier run of the same desk wrote
  const over = await startFileDesk(request, {
    content: textSource('Congés octobre : Nadia du 1er au 31.'),
    path: leave,
  })

  // THEN: the run fails with Resource not found, and the schedule keeps its bytes
  expect(uploadVerdict(over)).toEqual({ status: 'failed', refusal: 'Resource not found' })
  expect((await storage.getFile(leave)).content.toString()).toBe(
    'Congés octobre : Omar du 20 au 24.'
  )

  // WHEN (control): she stores her notes at a path nothing holds, the draft then the final text in one run
  const first = await startFileDesk(request, { content: textSource('Notes v1'), path: notes })

  // THEN (control): her run replaces the draft it wrote itself
  expect(first).toMatchObject({ status: 'completed', output: { key: notes, bucket: 'exports' } })
  expect((await storage.getFile(notes)).content.toString()).toBe('Notes v1')

  // WHEN: she runs the desk again on the same path, which her own earlier run wrote
  const again = await startFileDesk(request, { content: textSource('Notes v2'), path: notes })

  // THEN: that file is taken too: Resource not found, and her notes keep their bytes
  expect(uploadVerdict(again)).toEqual(uploadVerdict(over))
  expect((await storage.getFile(notes)).content.toString()).toBe('Notes v1')

  // WHEN (system control): the nightly webhook, which nobody starts, stores a report twice at one path
  const report = 'exports/rapport-de-nuit.txt'
  for (const text of ['Rapport 1', 'Rapport 2']) {
    const nightly = await request.post('/api/automations/file-desk-nightly/webhook', {
      data: { content: textSource(text), path: report },
    })
    expect(nightly.status()).toBe(200)
  }

  // THEN (system control): its second run replaces what its first wrote
  expect((await storage.getFile(report)).content.toString()).toBe('Rapport 2')

  // WHEN (admin control): Inès, by hand, stores a new schedule at its path
  await signIn({ email: 'ines@verdier.example', password: 'Pass123!' })
  const admin = await startFileDesk(request, {
    content: textSource('Congés octobre : Omar du 27 au 31.'),
    path: leave,
  })

  // THEN (admin control): her run replaces it, as a run nobody started does
  expect(admin.status).toBe('completed')
  expect((await storage.getFile(leave)).content.toString()).toBe(
    'Congés octobre : Omar du 27 au 31.'
  )
}

/**
 * APP-AUTOMATION-ACTION-FILE-UPLOAD-014, as one callable body shared by its @spec test and the
 * regression. `expect`-prefixed so the progress analyser reads the assertions it holds.
 */
const expectUnbucketedPathTaken = async ({
  request,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
  signIn,
  storage,
}: UploadFixtures): Promise<void> => {
  // GIVEN: the staff office, whose desk stores the text its user sends at the
  // path she gives, in no bucket; the control plane wrote a deploy bundle into
  // the shared store, which no catalog row records; Nadia is a member
  await startServerWithSchema(
    staffFileDeskApp({
      type: 'file',
      operator: 'upload',
      props: { source: '{{trigger.data.content}}', path: '{{trigger.data.path}}' },
    })
  )
  await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
  await seedStaffFiles(storage, executeQuery)
  await storage.uploadFile(BUNDLE_KEY, BUNDLE_BYTES, 'application/gzip')
  await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })
  const content = textSource('Brouillon de Nadia')

  // WHEN: she stores her text at the bundle's key, then at Hugo's contract's key
  const bundle = await startFileDesk(request, { content, path: BUNDLE_KEY })
  const contract = await startFileDesk(request, { content, path: CONTRACT_KEY })

  // THEN: both fail with Resource not found, word for word alike
  expect(uploadVerdict(bundle)).toEqual({ status: 'failed', refusal: 'Resource not found' })
  expect(seenOf(contract)).toEqual(seenOf(bundle))

  // AND: neither file changed
  expect((await storage.getFile(BUNDLE_KEY)).content.toString()).toBe(BUNDLE_BYTES)
  expect((await storage.getFile(CONTRACT_KEY)).content.toString()).toBe(CONTRACT_TEXT)

  // WHEN (control): she stores her text at a path nothing holds
  const fresh = await startFileDesk(request, { content, path: 'drafts/nadia-roux-brouillon.txt' })

  // THEN (control): it is stored there
  expect(fresh).toMatchObject({
    status: 'completed',
    output: { key: 'drafts/nadia-roux-brouillon.txt' },
  })
  expect((await storage.getFile('drafts/nadia-roux-brouillon.txt')).content.toString()).toBe(
    'Brouillon de Nadia'
  )

  // WHEN (admin control): Inès, an admin, stores a new bundle at that key
  await signIn({ email: 'ines@verdier.example', password: 'Pass123!' })
  const admin = await startFileDesk(request, {
    content: textSource('bundle crm r8'),
    path: BUNDLE_KEY,
  })

  // THEN (admin control): her run replaces it, as a run nobody started does
  expect(admin.status).toBe('completed')
  expect((await storage.getFile(BUNDLE_KEY)).content.toString()).toBe('bundle crm r8')
}

/** A member tool that uploads with `upload`, then deletes what that upload wrote. */
const handover = (name: string, upload: Record<string, unknown>) => ({
  name,
  trigger: { type: 'manual', label: name, requiredRole: 'member' },
  actions: [
    { name: 'handover', type: 'file', operator: 'upload', props: upload },
    { name: 'tidy', type: 'file', operator: 'delete', props: { key: '{{handover.key}}' } },
  ],
})

/**
 * APP-AUTOMATION-ACTION-FILE-UPLOAD-015, as one callable body shared by its @spec test and the
 * regression. `expect`-prefixed so the progress analyser reads the assertions it holds.
 */
const expectStoredKeyUploadIsRunOwn = async ({
  request,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
  storage,
}: Omit<DeskFixtures, 'signIn'>): Promise<void> => {
  // GIVEN: the staff office with two member tools that hand this week's rota
  // over and tidy up in the same run: one uploads it by its stored key to a
  // handover path in no bucket, the other to a temporary key, and each then
  // deletes what its upload wrote; a third does the same with a note sent as
  // a data URI; Nadia is a member
  const office = staffFileDeskApp({
    type: 'file',
    operator: 'delete',
    props: { key: '{{trigger.data.key}}' },
  })
  await startServerWithSchema({
    ...office,
    automations: [
      ...(office.automations ?? []),
      handover('handover-at-path', { source: ROTA_KEY, path: 'handover/rota-week-42.txt' }),
      handover('handover-temporary', { source: ROTA_KEY }),
      handover('handover-note', { source: textSource('Clés du local : casier 4') }),
    ],
  } as Parameters<typeof startServerWithSchema>[0])
  await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
  await seedStaffFiles(storage, executeQuery)
  await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })
  const start = async (automation: string) => {
    const response = await request.post(`/api/automations/${automation}/trigger`, { data: {} })
    expect(response.status()).toBe(200)
    return (await response.json()) as {
      readonly status: string
      readonly error?: string
      readonly output?: Record<string, unknown>
    }
  }

  // WHEN (control): she hands over a note sent with the run, then tidies it
  const note = await start('handover-note')

  // THEN (control): the run deletes the file its upload wrote
  expect(note).toMatchObject({ status: 'completed', output: { deleted: true } })

  // WHEN: she hands the rota over at a path in no bucket, then tidies it
  const atPath = await start('handover-at-path')

  // THEN: the run deletes the copy its upload wrote, as it deletes the note
  expect(atPath).toMatchObject({
    status: 'completed',
    output: { deleted: true, key: 'handover/rota-week-42.txt' },
  })
  await storage.assertFileNotExists('handover/rota-week-42.txt')

  // WHEN: she hands the rota over at a temporary key, then tidies it
  const temporary = await start('handover-temporary')

  // THEN: the run deletes that copy too, and the rota itself stays
  expect(temporary).toMatchObject({ status: 'completed', output: { deleted: true } })
  await storage.assertFileNotExists(String(temporary.output?.['key']))
  await storage.assertFileExists(ROTA_KEY)
}

test.describe('US-AUTOMATIONS-ACTIONS-FILE-UPLOAD: Upload Action', () => {
  test(
    'APP-AUTOMATION-ACTION-FILE-UPLOAD-001: Upload from base64 data with auto-detected contentType',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An automation with a file upload action using base64 source
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'upload-base64',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'uploadFile',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileData}}',
                  path: 'uploads/{{trigger.data.filename}}',
                },
              },
              respondWithStepOutput('{{steps.uploadFile}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Triggering the automation with base64-encoded file data
      const response = await request.post('/api/automations/upload-base64/webhook', {
        data: {
          fileData: 'data:application/pdf;base64,JVBERi0xLjQK',
          filename: 'document.pdf',
        },
      })

      // THEN: The file is uploaded and contentType is auto-detected.
      // Readback proves the server actually wrote bytes to the per-test bucket;
      // without it, a no-op handler returning a fabricated body would pass.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.path).toBe('uploads/document.pdf')
      expect(body.output?.contentType).toBe('application/pdf')

      await storage.assertFileExists('uploads/document.pdf')
      const file = await storage.getFile('uploads/document.pdf')
      expect(file.mimeType).toBe('application/pdf')
      expect(file.content.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-UPLOAD-002: Upload from URL source to storage path',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage, mockServer }) => {
      // GIVEN: An automation with a file upload action using URL source
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'upload-url',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'uploadFile',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.url}}',
                  path: 'imports/{{trigger.data.filename}}',
                  contentType: 'image/png',
                },
              },
              respondWithStepOutput('{{steps.uploadFile}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Triggering the automation with a URL source
      const response = await request.post('/api/automations/upload-url/webhook', {
        data: {
          url: mockServer.getFileUrl('image.png'),
          filename: 'avatar.png',
        },
      })

      // THEN: File from URL is fetched and persisted at the given path.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.path).toBe('imports/avatar.png')

      await storage.assertFileExists('imports/avatar.png')
      const file = await storage.getFile('imports/avatar.png')
      expect(file.mimeType).toBe('image/png')
      expect(file.content.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-UPLOAD-003: Upload from previous step result key',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An automation where upload uses a previous step's output
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'upload-from-step',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'generateReport',
                type: 'file',
                operator: 'generateCsv',
                props: {
                  data: '{{trigger.data.rows}}',
                  columns: [{ field: 'name', header: 'Name' }],
                  filename: 'report.csv',
                },
              },
              {
                name: 'uploadReport',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{steps.generateReport.key}}',
                  path: 'reports/{{trigger.data.reportName}}.csv',
                  contentType: 'text/csv',
                },
              },
              respondWithStepOutput('{{steps.uploadReport}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Triggering the automation with data for the pipeline
      const response = await request.post('/api/automations/upload-from-step/webhook', {
        data: {
          rows: [{ name: 'Alice' }, { name: 'Bob' }],
          reportName: 'users-2025',
        },
      })

      // THEN: Generated CSV ends up at the specified path with text/csv mime.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.path).toBe('reports/users-2025.csv')

      await storage.assertFileExists('reports/users-2025.csv')
      const file = await storage.getFile('reports/users-2025.csv')
      expect(file.mimeType).toBe('text/csv')
      expect(file.content.toString()).toContain('Alice')
      expect(file.content.toString()).toContain('Bob')
    }
  )

  // This test asserts placement under the temp prefix and nothing about reclamation. Sweeping is
  // specified separately in `temp-storage-cleanup.spec.ts`.
  test(
    'APP-AUTOMATION-ACTION-FILE-UPLOAD-004: Upload to temp storage when no path specified',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An automation with upload action without a path
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'upload-temp',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'uploadFile',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileData}}',
                  contentType: 'text/plain',
                },
              },
              respondWithStepOutput('{{steps.uploadFile}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Triggering the automation without specifying a path
      const response = await request.post('/api/automations/upload-temp/webhook', {
        data: {
          fileData: 'data:text/plain;base64,SGVsbG8gV29ybGQ=',
        },
      })

      // THEN: File lands at an auto-generated temp key, marked temporary.
      expect(response.status()).toBe(200)
      const body = await response.json()
      const key = body.output?.key
      expect(key).toBeDefined()
      expect(body.output?.temporary).toBe(true)

      // The auto-generated key from the response is what we read back from storage.
      await storage.assertFileExists(key)
      const file = await storage.getFile(key)
      expect(file.content.toString()).toBe('Hello World')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-FILE-UPLOAD-REGRESSION: user can complete full upload workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      storage,
      mockServer,
      executeQuery,
      createAuthenticatedMember,
      signIn,
    }) => {
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'upload-regression',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'uploadBase64',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileData}}',
                  path: 'uploads/{{trigger.data.filename}}',
                },
              },
              {
                name: 'uploadTemp',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileData}}',
                  contentType: 'text/plain',
                },
              },
            ],
          },
          // `source` is a plain template, so what it RESOLVES to (a data URL, an http
          // URL, an earlier step's key) is chosen per-request -- but contentType/path
          // are boot-fixed, so each variant below gets its own automation. One boot.
          {
            name: 'upload-url-regression',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'uploadFile',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.url}}',
                  path: 'regression/imports/{{trigger.data.filename}}',
                  contentType: 'image/png',
                },
              },
              respondWithStepOutput('{{steps.uploadFile}}'),
            ],
          },
          {
            name: 'upload-from-step-regression',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'generateReport',
                type: 'file',
                operator: 'generateCsv',
                props: {
                  data: '{{trigger.data.rows}}',
                  columns: [{ field: 'name', header: 'Name' }],
                  filename: 'report.csv',
                },
              },
              {
                name: 'uploadReport',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{steps.generateReport.key}}',
                  path: 'regression/reports/{{trigger.data.reportName}}.csv',
                  contentType: 'text/csv',
                },
              },
              respondWithStepOutput('{{steps.uploadReport}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // Regression chain: uploadBase64 → uploadTemp. `body.output` is the
      // shallow-merge of both steps' outputs (later step wins). Step 001
      // targets `uploadBase64`'s output via the runs detail endpoint
      // (DEC-021); step 004 happens to match `uploadTemp` (the last step).

      await test.step('APP-AUTOMATION-ACTION-FILE-UPLOAD-001: upload from base64 with auto-detected contentType', async () => {
        const response = await request.post('/api/automations/upload-regression/webhook', {
          data: {
            fileData: 'data:application/pdf;base64,JVBERi0xLjQK',
            filename: 'doc.pdf',
          },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        const detail = await request.get(`/api/automations/runs/${body.id}`).then((r) => r.json())
        const uploadStep = detail.steps.find((s: { name: string }) => s.name === 'uploadBase64')
        expect(uploadStep?.output?.contentType).toBe('application/pdf')

        await storage.assertFileExists('uploads/doc.pdf')
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-UPLOAD-004: upload to temp storage without path', async () => {
        const response = await request.post('/api/automations/upload-regression/webhook', {
          data: {
            fileData: 'data:text/plain;base64,SGVsbG8=',
            filename: 'ignored.txt',
          },
        })
        expect([200, 202]).toContain(response.status())
        const body = await webhookAnswerWithRunOutput(request, response)
        expect(body.output?.temporary).toBe(true)

        const tempKey = body.output?.key
        expect(tempKey).toBeDefined()
        await storage.assertFileExists(tempKey)
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-UPLOAD-002: upload from a URL source', async () => {
        const response = await request.post('/api/automations/upload-url-regression/webhook', {
          data: {
            url: mockServer.getFileUrl('image.png'),
            filename: 'avatar.png',
          },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.path).toBe('regression/imports/avatar.png')

        // Bytes must actually have been fetched -- a 0-length object would mean the
        // action recorded a path without ever reading the remote file.
        const file = await storage.getFile('regression/imports/avatar.png')
        expect(file.mimeType).toBe('image/png')
        expect(file.content.length).toBeGreaterThan(0)
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-UPLOAD-003: upload from a previous step result key', async () => {
        const response = await request.post(
          '/api/automations/upload-from-step-regression/webhook',
          {
            data: {
              rows: [{ name: 'Alice' }, { name: 'Bob' }],
              reportName: 'users-2025',
            },
          }
        )
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.path).toBe('regression/reports/users-2025.csv')

        const file = await storage.getFile('regression/reports/users-2025.csv')
        expect(file.mimeType).toBe('text/csv')
        // The generated rows must be present, not just an empty file at the path.
        expect(file.content.toString()).toContain('Alice')
        expect(file.content.toString()).toContain('Bob')
      })

      // ── Story 2: APP-AUTOMATION-ACTION-FILE-UPLOAD-REGRESSION-2
      {
        await test.step('APP-AUTOMATION-ACTION-FILE-UPLOAD-REGRESSION-2: user can store an attachment from a service that needs credentials', async () => {
          await mockServer.seedFile(ATTACHMENT_NAME, ATTACHMENT_BYTES, 'application/pdf')
          await startServerWithSchema(authenticatedDownloadApp(), {
            env: { UNIPILE_API_KEY: MESSAGING_API_KEY },
            freshDatabase: true,
          })
          await createAuthenticatedAdmin()
        })

        await test.step('APP-AUTOMATION-ACTION-FILE-UPLOAD-005: Upload from a URL with credential headers', async () => {
          const response = await request.post(
            '/api/automations/store-linkedin-attachment/webhook',
            {
              data: { url: mockServer.getFileUrl(ATTACHMENT_NAME), filename: 'devis-2026-118.pdf' },
            }
          )
          expect(response.status()).toBe(200)
          const download = await mockServer.waitForApiRequest((r) =>
            r.path.endsWith(`/file/${ATTACHMENT_NAME}`)
          )
          expect(download.headers['x-api-key']).toBe(MESSAGING_API_KEY)
          const file = await storage.getFile('linkedin/attachments/devis-2026-118.pdf')
          expect(file.content.equals(ATTACHMENT_BYTES)).toBe(true)
        })
      }

      // ── Story 3: APP-AUTOMATION-ACTION-FILE-UPLOAD-REGRESSION-3
      {
        await test.step('APP-AUTOMATION-ACTION-FILE-UPLOAD-REGRESSION-3: user can store a download whose credentials never reach the run record', async () => {
          await startServerWithSchema(inlineHeadersApp(), { freshDatabase: true })
          await createAuthenticatedAdmin()
        })

        await test.step('APP-AUTOMATION-ACTION-FILE-UPLOAD-006: Redact inline and templated header values', async () => {
          const response = await request.post('/api/automations/store-with-inline-key/webhook', {
            data: { url: mockServer.getFileUrl(ATTACHMENT_NAME), account: ACCOUNT_SUFFIX },
          })
          const runId = ((await response.json()) as { readonly id: string }).id
          const download = await mockServer.waitForApiRequest(
            (r) =>
              r.path.endsWith(`/file/${ATTACHMENT_NAME}`) &&
              r.headers['x-api-key'] === INLINE_API_KEY
          )
          expect(download.headers['x-account']).toBe(`acct-${ACCOUNT_SUFFIX}`)
          const admin = await (await request.get(`/api/admin/automations/runs/${runId}`)).text()
          expect(admin).toContain('linkedin/attachments/inline-key.pdf')
          expect(admin).not.toContain(INLINE_API_KEY)
          expect(admin).not.toContain(`acct-${ACCOUNT_SUFFIX}`)
        })
      }

      // ── Story 4: APP-AUTOMATION-ACTION-FILE-UPLOAD-REGRESSION-4
      {
        await test.step('APP-AUTOMATION-ACTION-FILE-UPLOAD-REGRESSION-4 + APP-AUTOMATION-ACTION-FILE-UPLOAD-008: Refuse an undeclared bucket at start', async () => {
          await expect(
            startServerWithSchema(inboxApp({ bucket: 'message-attachment' }))
          ).rejects.toThrow(/message-attachment\b/)
        })

        await test.step('APP-AUTOMATION-ACTION-FILE-UPLOAD-007: Store into the column bucket so the record link serves the file', async () => {
          await startServerWithSchema(
            inboxApp({ bucket: 'message-attachments', path: 'linkedin/{{trigger.data.filename}}' }),
            { freshDatabase: true }
          )
          await createAuthenticatedAdmin({ email: 'claire.marceau@atelier-marceau.example' })
          await executeQuery(
            "INSERT INTO messages (sender, body) VALUES ('Maison Lefort', 'Voici le devis signé.')"
          )
          const delivered = await request.post(
            '/api/automations/mirror-linkedin-attachment/webhook',
            {
              data: {
                sender: 'Maison Lefort',
                fileData: SIGNED_QUOTE_DATA_URI,
                filename: 'devis-2026-118-signe.pdf',
              },
            }
          )
          expect((await delivered.json()).status).toBe('completed')
          const direct = await request.get(
            '/api/buckets/message-attachments/files/linkedin/devis-2026-118-signe.pdf'
          )
          expect(direct.status()).toBe(200)
          expect(Buffer.from(await direct.body()).equals(SIGNED_QUOTE_PDF)).toBe(true)
        })

        await test.step("APP-AUTOMATION-ACTION-FILE-UPLOAD-009: Keep a person's upload the step would overwrite", async () => {
          const original = Buffer.from('CONTRAT-CADRE-ATELIER-MARCEAU-2026-ORIGINAL', 'utf-8')
          const uploaded = await request.post('/api/buckets/message-attachments/files', {
            multipart: {
              file: { name: 'contrat-cadre.pdf', mimeType: 'application/pdf', buffer: original },
              path: 'linkedin/contrat-cadre.pdf',
            },
          })
          expect(uploaded.status()).toBe(201)
          await request.post('/api/automations/mirror-linkedin-attachment/webhook', {
            data: {
              sender: 'Maison Lefort',
              fileData: SIGNED_QUOTE_DATA_URI,
              filename: 'contrat-cadre.pdf',
            },
          })
          const kept = await request.get(
            '/api/buckets/message-attachments/files/linkedin/contrat-cadre.pdf'
          )
          expect(kept.status()).toBe(200)
          expect(Buffer.from(await kept.body()).equals(original)).toBe(true)
        })

        await test.step('APP-AUTOMATION-ACTION-FILE-UPLOAD-010: Store into a named bucket with no record step, for a caller the bucket does not admit', async () => {
          await startServerWithSchema(
            inboxApp(
              { bucket: 'message-attachments', path: 'linkedin/devis-2026-119-signe.pdf' },
              { attach: false }
            ),
            { freshDatabase: true }
          )
          const delivered = await request.post(
            '/api/automations/mirror-linkedin-attachment/webhook',
            { data: { sender: 'Maison Lefort', fileData: SIGNED_QUOTE_DATA_URI } }
          )
          expect((await delivered.json()).status).toBe('completed')
          await createAuthenticatedAdmin({ email: 'claire.marceau@atelier-marceau.example' })
          const signed = await request.post('/api/buckets/message-attachments/sign', {
            data: { path: 'linkedin/devis-2026-119-signe.pdf' },
          })
          const { signedUrl } = (await signed.json()) as { readonly signedUrl: string }
          const download = await request.get(signedUrl)
          expect(download.status()).toBe(200)
          expect(Buffer.from(await download.body()).equals(SIGNED_QUOTE_PDF)).toBe(true)
        })
      }

      await test.step('APP-AUTOMATION-ACTION-FILE-UPLOAD-REGRESSION-5 + APP-AUTOMATION-ACTION-FILE-UPLOAD-011: A run someone started by hand uploads no file a table field stores, named by key as its source, and a key nothing holds answers alike, as a copy does', async () => {
        // GIVEN: the staff office, whose desk stores a copy of the file at the key
        // its user types into the shared exports bucket, at the path she gives;
        // Nadia is a member, who may not read the staff table and so not Hugo's contract
        await startServerWithSchema(
          staffFileDeskApp({
            type: 'file',
            operator: 'upload',
            props: {
              source: '{{trigger.data.key}}',
              bucket: 'exports',
              path: '{{trigger.data.path}}',
            },
          }),
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
        await seedStaffFiles(storage, executeQuery)
        await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

        // WHEN: she stores Hugo's contract by its key, then a key nothing holds
        const refused = await startFileDesk(request, {
          key: CONTRACT_KEY,
          path: 'exports/contrat-copie.txt',
        })
        const missing = await startFileDesk(request, {
          key: MISSING_KEY,
          path: 'exports/contrat-copie.txt',
        })

        // THEN: both answer Resource not found, word for word alike, as a copy does
        expect(refusalOf(refused)).toBe('Resource not found')
        expect(seenOf(missing)).toEqual(seenOf(refused))
        expect(JSON.stringify(refused)).not.toContain('size')

        // AND: the run detail she reads says the same of both, and nothing more
        for (const run of [refused, missing]) {
          const step = await deskStepOf(request, run.id)
          expect(JSON.stringify(step)).toContain('Resource not found')
          expect(JSON.stringify(step)).not.toContain('contrat-copie')
        }

        // AND: nothing was stored, and Hugo's contract is where it was
        await storage.assertFileNotExists('exports/contrat-copie.txt')
        await storage.assertFileExists(CONTRACT_KEY)

        // WHEN (control): she stores a copy of this week's rota, in a bucket no field stores into
        const rota = await startFileDesk(request, { key: ROTA_KEY, path: 'exports/rota-copie.txt' })

        // THEN (control): the copy is stored
        expect(rota).toMatchObject({
          status: 'completed',
          output: { key: 'exports/rota-copie.txt', bucket: 'exports' },
        })
        await storage.assertFileExists('exports/rota-copie.txt')

        // WHEN (control): the nightly webhook, which nobody starts, stores a copy of the contract
        const nightly = await request.post('/api/automations/file-desk-nightly/webhook', {
          data: { key: CONTRACT_KEY, path: 'exports/contrat-archive.txt' },
        })
        expect(nightly.status()).toBe(200)

        // THEN (control): the run nobody started reads it as the system
        const run = await getLatestRunByName(executeQuery, 'file-desk-nightly')
        const [step] = await findRunSteps(executeQuery, run.id)
        expect(step?.status).not.toBe('failed')
        expect(
          (await storage.getFile('exports/contrat-archive.txt')).content.toString('utf-8')
        ).toBe(CONTRACT_TEXT)
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-UPLOAD-REGRESSION-6: a member uploads by hand and a taken path tells her nothing about the file there — APP-AUTOMATION-ACTION-FILE-UPLOAD-012: A run someone started by hand that uploads at a path a file already holds fails with Resource not found whoever holds it, and an admin starter reads why', async () => {
        await expectTakenPathRefusedAlike({
          request,
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          executeQuery,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
          signIn,
          storage,
        })
      })

      const freshBoot: typeof startServerWithSchema = (app, options) =>
        startServerWithSchema(app, { ...options, freshDatabase: true })
      const deskFixtures = {
        request,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
        storage,
        startServerWithSchema: freshBoot,
      }

      await test.step('APP-AUTOMATION-ACTION-FILE-UPLOAD-REGRESSION-7: a member uploads by hand over no file her run did not write — APP-AUTOMATION-ACTION-FILE-UPLOAD-013: A run someone started by hand writes over a stored file only when that very run wrote it: a file an earlier run of the same automation wrote, its starter own included, is taken and fails with Resource not found, while an admin starter and a run nobody started replace it', async () => {
        await expectEarlierRunUploadTaken(deskFixtures)
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-UPLOAD-014: A run someone started by hand that uploads at a path with no bucket writes over no stored file it did not write, a file no bucket holds included, and fails with Resource not found; an admin starter replaces it', async () => {
        await expectUnbucketedPathTaken(deskFixtures)
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-UPLOAD-REGRESSION-8 + APP-AUTOMATION-ACTION-FILE-UPLOAD-015: A run someone started by hand that uploads a stored file by its key into no bucket, at a path or a temporary key, owns the copy it wrote and may delete it later in the same run', async () => {
        await expectStoredKeyUploadIsRunOwn(deskFixtures)
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-UPLOAD-016: an upload from an uncatalogued stored key past 100 MiB answers an error naming the limit and writes nothing', async () => {
        await expectOversizedStoredSourceRefused({
          request,
          startServerWithSchema,
          createAuthenticatedAdmin,
        })
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-UPLOAD-017: a calendar file uploaded into a calendar-only bucket is stored as text/calendar, typed by contentType, by its data URI or by the invite a step built', async () => {
        await expectCalendarFilesTyped({
          request,
          startServerWithSchema,
          createAuthenticatedAdmin,
          executeQuery,
        })
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-UPLOAD-005: Upload from a URL that needs credentials, sending the declared headers with $env secrets',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage, mockServer }) => {
      // GIVEN: A messaging API serving a signed quote, and an automation that
      // downloads it with the API key read from the environment
      await mockServer.seedFile(ATTACHMENT_NAME, ATTACHMENT_BYTES, 'application/pdf')
      await startServerWithSchema(authenticatedDownloadApp(), {
        env: { UNIPILE_API_KEY: MESSAGING_API_KEY },
      })
      await createAuthenticatedAdmin()

      // WHEN: A new message event names the attachment to store
      const response = await request.post('/api/automations/store-linkedin-attachment/webhook', {
        data: { url: mockServer.getFileUrl(ATTACHMENT_NAME), filename: 'devis-2026-118.pdf' },
      })

      // THEN: The download carried the API key in the declared header
      expect(response.status()).toBe(200)
      const download = await mockServer.waitForApiRequest((r) =>
        r.path.endsWith(`/file/${ATTACHMENT_NAME}`)
      )
      expect(download.headers['x-api-key']).toBe(MESSAGING_API_KEY)

      // THEN: The attachment's exact bytes were stored at the given path
      await storage.assertFileExists('linkedin/attachments/devis-2026-118.pdf')
      const file = await storage.getFile('linkedin/attachments/devis-2026-118.pdf')
      expect(file.mimeType).toBe('application/pdf')
      expect(file.content.equals(ATTACHMENT_BYTES)).toBe(true)

      // THEN: The secret appears nowhere in what the step reports
      const body = await response.json()
      expect(body.output?.path).toBe('linkedin/attachments/devis-2026-118.pdf')
      expect(JSON.stringify(body)).not.toContain(MESSAGING_API_KEY)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-UPLOAD-006: Redact every header value — inline or templated — from the run detail and the admin run detail',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: A download whose API key is written inline and whose account
      // header is built from the trigger
      await mockServer.seedFile(ATTACHMENT_NAME, ATTACHMENT_BYTES, 'application/pdf')
      await startServerWithSchema(inlineHeadersApp())
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const response = await request.post('/api/automations/store-with-inline-key/webhook', {
        data: { url: mockServer.getFileUrl(ATTACHMENT_NAME), account: ACCOUNT_SUFFIX },
      })
      expect(response.status()).toBe(200)
      const runId = ((await response.json()) as { readonly id: string }).id

      // THEN: Both values were sent with the download
      const download = await mockServer.waitForApiRequest((r) =>
        r.path.endsWith(`/file/${ATTACHMENT_NAME}`)
      )
      expect(download.headers['x-api-key']).toBe(INLINE_API_KEY)
      expect(download.headers['x-account']).toBe(`acct-${ACCOUNT_SUFFIX}`)

      // THEN: The run detail names neither value
      const published = await request.get(`/api/automations/runs/${runId}`)
      expect(published.status()).toBe(200)
      const publishedRaw = await published.text()
      expect(publishedRaw).toContain('uploadFile')
      expect(publishedRaw).not.toContain(INLINE_API_KEY)
      expect(publishedRaw).not.toContain(`acct-${ACCOUNT_SUFFIX}`)

      // THEN: The admin run detail records the step's resolved input — its
      // path is there — with both header values redacted
      const admin = await request.get(`/api/admin/automations/runs/${runId}`)
      expect(admin.status()).toBe(200)
      const adminRaw = await admin.text()
      expect(adminRaw).toContain('linkedin/attachments/inline-key.pdf')
      expect(adminRaw).toContain('X-API-KEY')
      expect(adminRaw).not.toContain(INLINE_API_KEY)
      expect(adminRaw).not.toContain(`acct-${ACCOUNT_SUFFIX}`)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-UPLOAD-007: Upload into a named bucket, so a record step can attach the file to a column bound to that bucket and its link serves it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a message from Maison Lefort with no file yet, and the mirror
      // automation storing the delivered file in `message-attachments`.
      await startServerWithSchema(inboxApp({ bucket: 'message-attachments' }))
      await createAuthenticatedAdmin({ email: 'claire.marceau@atelier-marceau.example' })
      await executeQuery(
        "INSERT INTO messages (sender, body) VALUES ('Maison Lefort', 'Voici le devis signé.')"
      )

      // WHEN: the messaging API delivers the signed quote.
      const delivered = await request.post('/api/automations/mirror-linkedin-attachment/webhook', {
        data: { sender: 'Maison Lefort', fileData: SIGNED_QUOTE_DATA_URI },
      })
      expect(delivered.status()).toBe(200)
      expect((await delivered.json()).status).toBe('completed')

      // THEN: the message carries the file, and the signed link its read hands
      // back serves the exact bytes — the link is signed for the column's
      // bucket, so it works only if the file was stored there.
      const list = await request.get('/api/tables/messages/records')
      expect(list.status()).toBe(200)
      const message = ((await list.json()).records as readonly Record<string, unknown>[]).find(
        (record) =>
          (record['fields'] as Record<string, unknown> | undefined)?.['sender'] === 'Maison Lefort'
      )
      const attachment = (message?.['fields'] as Record<string, unknown>)['attachment'] as {
        readonly key: string
        readonly signedUrl: string
      }
      expect(attachment.signedUrl).toContain('/api/buckets/message-attachments/')
      const download = await request.get(attachment.signedUrl)
      expect(download.status()).toBe(200)
      expect(Buffer.from(await download.body()).equals(SIGNED_QUOTE_PDF)).toBe(true)

      // AND: the bucket's own files route serves it too, under the same key.
      const direct = await request.get(`/api/buckets/message-attachments/files/${attachment.key}`)
      expect(direct.status()).toBe(200)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-UPLOAD-008: Refuse to start an app whose upload step names a bucket the app does not declare',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the mirror automation pointed at `message-attachment` — one
      // letter short of the declared `message-attachments`.
      // WHEN: the app starts
      // THEN: it is refused, naming the unknown bucket, rather than storing
      // every delivered file where no column and no route can reach it.
      await expect(
        startServerWithSchema(inboxApp({ bucket: 'message-attachment' }))
      ).rejects.toThrow(/message-attachment\b/)

      // CONTROL: the declared name starts.
      await startServerWithSchema(inboxApp({ bucket: 'message-attachments' }))
    }
  )

  test(
    "APP-AUTOMATION-ACTION-FILE-UPLOAD-009: Refuse to overwrite a person's upload when the step names a bucket and a path, keeping the file there",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the mirror automation writing to a FIXED path in
      // `message-attachments`, and Claire's own upload already stored at a key
      // the step will compute.
      await startServerWithSchema(
        inboxApp({ bucket: 'message-attachments', path: 'linkedin/{{trigger.data.filename}}' })
      )
      await createAuthenticatedAdmin({ email: 'claire.marceau@atelier-marceau.example' })
      const original = Buffer.from('CONTRAT-CADRE-ATELIER-MARCEAU-2026-ORIGINAL', 'utf-8')
      const uploaded = await request.post('/api/buckets/message-attachments/files', {
        multipart: {
          file: { name: 'contrat-cadre.pdf', mimeType: 'application/pdf', buffer: original },
          path: 'linkedin/contrat-cadre.pdf',
        },
      })
      expect(uploaded.status()).toBe(201)
      const claireKey = (await uploaded.json()).key as string

      // WHEN: a delivery arrives whose file name lands on that key.
      const delivered = await request.post('/api/automations/mirror-linkedin-attachment/webhook', {
        data: {
          sender: 'Maison Lefort',
          fileData: SIGNED_QUOTE_DATA_URI,
          filename: claireKey.replace(/^linkedin\//, ''),
        },
      })
      // A webhook whose run fails answers 500, as every webhook-triggered run does.
      expect(delivered.status()).toBe(500)

      // THEN: the run stopped at the upload step — and Claire's file is still
      // the one stored there, byte for byte.
      const runId = await latestRunIdOf(request, 'mirror-linkedin-attachment')
      const detail = await request.get(`/api/automations/runs/${runId}`)
      expect(detail.status()).toBe(200)
      const run = (await detail.json()) as {
        readonly status: string
        readonly steps: readonly { readonly name: string; readonly status: string }[]
      }
      expect(run.status).toBe('failed')
      expect(run.steps.find((step) => step.name === 'storeFile')?.status).toBe('failed')
      const kept = await request.get(`/api/buckets/message-attachments/files/${claireKey}`)
      expect(kept.status()).toBe(200)
      expect(Buffer.from(await kept.body()).equals(original)).toBe(true)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-UPLOAD-010: Store into a named bucket with no record step, whatever the bucket upload roles say about the caller who triggered the run',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: an automation that only stores the delivered file in
      // `message-attachments` — no step attaches it to a record — and a bucket
      // only admins may upload to.
      await startServerWithSchema(
        inboxApp(
          { bucket: 'message-attachments', path: 'linkedin/devis-2026-118-signe.pdf' },
          { attach: false }
        )
      )

      // CONTROL: the messaging API, which calls without a session, may not
      // upload to the bucket itself — so the store below is the automation
      // writing, not a caller the bucket admits.
      const directUpload = await request.post('/api/buckets/message-attachments/files', {
        multipart: {
          file: {
            name: 'devis-2026-118-signe.pdf',
            mimeType: 'application/pdf',
            buffer: SIGNED_QUOTE_PDF,
          },
        },
      })
      expect(directUpload.status()).not.toBe(201)

      // WHEN: the messaging API delivers the signed quote to the webhook.
      const delivered = await request.post('/api/automations/mirror-linkedin-attachment/webhook', {
        data: { sender: 'Maison Lefort', fileData: SIGNED_QUOTE_DATA_URI },
      })

      // THEN: the run completes — a bucket without a record is allowed, and the
      // bucket's upload roles do not apply to the step.
      expect(delivered.status()).toBe(200)
      expect((await delivered.json()).status).toBe('completed')

      // AND: the file is catalogued in `message-attachments`: a download link
      // the bucket signs for that key serves the exact bytes.
      await createAuthenticatedAdmin({ email: 'claire.marceau@atelier-marceau.example' })
      const signed = await request.post('/api/buckets/message-attachments/sign', {
        data: { path: 'linkedin/devis-2026-118-signe.pdf' },
      })
      expect(signed.status()).toBe(200)
      const { signedUrl } = (await signed.json()) as { readonly signedUrl: string }
      const download = await request.get(signedUrl)
      expect(download.status()).toBe(200)
      expect(Buffer.from(await download.body()).equals(SIGNED_QUOTE_PDF)).toBe(true)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-UPLOAD-011: A run someone started by hand uploads no file a table field stores, named by key as its source, and a key nothing holds answers alike, as a copy does',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      storage,
    }) => {
      // GIVEN: the staff office, whose desk stores a copy of the file at the key
      // its user types into the shared exports bucket, at the path she gives;
      // Nadia is a member, who may not read the staff table and so not Hugo's contract
      await startServerWithSchema(
        staffFileDeskApp({
          type: 'file',
          operator: 'upload',
          props: {
            source: '{{trigger.data.key}}',
            bucket: 'exports',
            path: '{{trigger.data.path}}',
          },
        })
      )
      await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
      await seedStaffFiles(storage, executeQuery)
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

      // WHEN: she stores Hugo's contract by its key, then a key nothing holds
      const refused = await startFileDesk(request, {
        key: CONTRACT_KEY,
        path: 'exports/contrat-copie.txt',
      })
      const missing = await startFileDesk(request, {
        key: MISSING_KEY,
        path: 'exports/contrat-copie.txt',
      })

      // THEN: both answer Resource not found, word for word alike, as a copy does
      expect(refusalOf(refused)).toBe('Resource not found')
      expect(seenOf(missing)).toEqual(seenOf(refused))
      expect(JSON.stringify(refused)).not.toContain('size')

      // AND: the run detail she reads says the same of both, and nothing more
      for (const run of [refused, missing]) {
        const step = await deskStepOf(request, run.id)
        expect(JSON.stringify(step)).toContain('Resource not found')
        expect(JSON.stringify(step)).not.toContain('contrat-copie')
      }

      // AND: nothing was stored, and Hugo's contract is where it was
      await storage.assertFileNotExists('exports/contrat-copie.txt')
      await storage.assertFileExists(CONTRACT_KEY)

      // WHEN (control): she stores a copy of this week's rota, in a bucket no field stores into
      const rota = await startFileDesk(request, { key: ROTA_KEY, path: 'exports/rota-copie.txt' })

      // THEN (control): the copy is stored
      expect(rota).toMatchObject({
        status: 'completed',
        output: { key: 'exports/rota-copie.txt', bucket: 'exports' },
      })
      await storage.assertFileExists('exports/rota-copie.txt')

      // WHEN (control): the nightly webhook, which nobody starts, stores a copy of the contract
      const nightly = await request.post('/api/automations/file-desk-nightly/webhook', {
        data: { key: CONTRACT_KEY, path: 'exports/contrat-archive.txt' },
      })
      expect(nightly.status()).toBe(200)

      // THEN (control): the run nobody started reads it as the system
      const run = await getLatestRunByName(executeQuery, 'file-desk-nightly')
      const [step] = await findRunSteps(executeQuery, run.id)
      expect(step?.status).not.toBe('failed')
      expect((await storage.getFile('exports/contrat-archive.txt')).content.toString('utf-8')).toBe(
        CONTRACT_TEXT
      )
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-UPLOAD-012: A run someone started by hand that uploads at a path a file already holds fails with Resource not found whoever holds it, and an admin starter reads why',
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
      // GIVEN: a member's hand-started desk uploads into `exports` at the path she types
      // WHEN: she uploads at the key of Hugo's contract and at the key of the rota
      // THEN: both fail with Resource not found, neither file changes, and an admin reads why
      await expectTakenPathRefusedAlike({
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
    'APP-AUTOMATION-ACTION-FILE-UPLOAD-013: A run someone started by hand writes over a stored file only when that very run wrote it: a file an earlier run of the same automation wrote, its starter own included, is taken and fails with Resource not found, while an admin starter and a run nobody started replace it',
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
      // GIVEN: a desk that uploads twice in one run at the path its user gives, and a schedule an admin's earlier run of it wrote
      // WHEN: a member uploads at that path, then twice at a fresh path of her own
      // THEN: the earlier runs' files are taken and keep their bytes, while her run's own draft, a run nobody started and an admin starter are replaced
      await expectEarlierRunUploadTaken({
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
    'APP-AUTOMATION-ACTION-FILE-UPLOAD-014: A run someone started by hand that uploads at a path with no bucket writes over no stored file it did not write, a file no bucket holds included, and fails with Resource not found; an admin starter replaces it',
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
      // GIVEN: a desk that uploads at the path its user gives, in no bucket, and a deploy bundle no catalog row records
      // WHEN: a member uploads at the bundle's key and at a contract's key
      // THEN: both fail alike with Resource not found and keep their bytes, while a free path and an admin starter are written
      await expectUnbucketedPathTaken({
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
    'APP-AUTOMATION-ACTION-FILE-UPLOAD-015: A run someone started by hand that uploads a stored file by its key into no bucket, at a path or a temporary key, owns the copy it wrote and may delete it later in the same run',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      storage,
    }) => {
      // GIVEN: member tools that upload the rota by its key into no bucket, then delete what the upload wrote
      // WHEN: she runs them, at a path and at a temporary key
      // THEN: each run deletes its own copy, as it deletes a note it uploaded from a data URI
      await expectStoredKeyUploadIsRunOwn({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        storage,
      })
    }
  )
})

// ============================================================================
// A stored source past the read ceiling (APP-AUTOMATION-ACTION-FILE-UPLOAD-016)
// ============================================================================

/** A site-survey intake that files a stored scan under the project it names. */
const surveyIntakeApp = {
  name: 'atelier-nord-survey-intake',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  automations: [
    {
      name: 'file-survey-scan',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'fileScan',
          type: 'file' as const,
          operator: 'upload' as const,
          props: {
            source: '{{trigger.data.scanKey}}',
            path: 'projects/{{trigger.data.project}}/survey.tif',
          },
        },
        respondWithStepOutput('{{steps.fileScan}}'),
      ],
    },
  ],
}

/** APP-AUTOMATION-ACTION-FILE-UPLOAD-016, shared by the @spec and the regression. */
const expectOversizedStoredSourceRefused = async ({
  request,
  startServerWithSchema,
  createAuthenticatedAdmin,
}: Pick<ServerFixtures, 'startServerWithSchema' | 'createAuthenticatedAdmin'> & {
  readonly request: APIRequestContext
}) => {
  // GIVEN: a local store holding a scanner's 100 MiB + 1 byte survey, written
  // there by another process — so this app holds no catalogue row for it. The
  // file is sparse: it reports its size to the store and occupies no disk.
  const store = await createSharedLocalStore()
  try {
    await startServerWithSchema(surveyIntakeApp, {
      freshDatabase: true,
      mode: 'spawn',
      useStorage: false,
      env: store.env,
    })
    await createAuthenticatedAdmin()
    const scanKey = 'scanner/2026-10-14/lefort-kitchen.tif'
    await store.putSparse(scanKey, 100 * 1024 * 1024 + 1)

    // WHEN: the intake files the scan under the Lefort project
    const response = await request.post('/api/automations/file-survey-scan/webhook', {
      data: { scanKey, project: 'lefort' },
    })

    // THEN: the step answers an error naming the scan and the 100 MiB limit,
    // and no path it was filed at
    expect(response.status()).toBe(200)
    const { output } = (await response.json()) as {
      readonly output: Readonly<Record<string, unknown>>
    }
    expect(output['error']).toBe(`file '${scanKey}' is larger than 100 MiB`)
    expect(output['path']).toBeUndefined()

    // AND: nothing was written where the scan was to be filed
    const directory = store.env['STORAGE_LOCAL_DIRECTORY'] ?? ''
    expect(existsSync(join(directory, 'projects/lefort/survey.tif'))).toBe(false)
  } finally {
    await store.cleanup()
  }
}

test.describe('US-AUTOMATIONS-ACTIONS-FILE-UPLOAD: a stored source past the read limit', () => {
  test(
    'APP-AUTOMATION-ACTION-FILE-UPLOAD-016: an upload from a stored key this app never catalogued, holding more than 100 MiB, answers the step with an error naming the file and the limit, and writes nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a 100 MiB + 1 byte scan in the store, with no catalogue row
      // WHEN: the intake uploads it to the project folder
      // THEN: the step fails naming the limit, and no file is written
      await expectOversizedStoredSourceRefused({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
      })
    }
  )
})

/** The agenda desk: a bucket that holds calendar files only, and three ways to file one. */
const agendaDeskApp = () => {
  const manual = { type: 'manual' as const, label: 'File the agenda', requiredRole: 'admin' }
  const store = (
    name: string,
    props: Record<string, unknown>,
    before: readonly unknown[] = []
  ) => ({
    name,
    trigger: manual,
    actions: [
      ...before,
      { name: 'depot', type: 'file', operator: 'upload', props: { bucket: 'agenda', ...props } },
    ],
  })
  return {
    name: 'agenda-desk',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    buckets: [
      {
        name: 'agenda',
        allowedMimeTypes: ['text/calendar'],
        permissions: { upload: ['admin'], download: ['admin'] },
      },
    ],
    automations: [
      store('typed-by-prop', {
        source: '{{trigger.data.source}}',
        path: 'board/2026-12-04.ics',
        contentType: 'text/calendar',
      }),
      store('typed-by-data-uri', {
        source: '{{trigger.data.source}}',
        path: 'board/2026-12-11.ics',
      }),
      store(
        'typed-by-invite',
        { source: '{{steps.invite.file.key}}', path: 'board/workshop.ics' },
        [
          {
            name: 'invite',
            type: 'calendar',
            operator: 'exportIcs',
            props: {
              title: 'Board meeting',
              start: '2026-12-18T09:00:00Z',
              end: '2026-12-18T11:00:00Z',
              timezone: 'Europe/Paris',
              uid: 'board-1218@agenda-desk.example',
            },
          },
        ]
      ),
    ],
  }
}

/**
 * The agenda desk files a calendar file three ways, each typed as a calendar
 * file: by `contentType`, by its data URI, and by the invite a step built.
 */
const expectCalendarFilesTyped = async ({
  request,
  startServerWithSchema,
  createAuthenticatedAdmin,
  executeQuery,
}: Pick<ServerFixtures, 'startServerWithSchema' | 'createAuthenticatedAdmin' | 'executeQuery'> & {
  readonly request: APIRequestContext
}): Promise<void> => {
  // GIVEN: the agenda desk, whose bucket takes calendar files only
  await startServerWithSchema(agendaDeskApp(), { freshDatabase: true })
  await createAuthenticatedAdmin()
  const calendar = Buffer.from('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n')
  const source = `data:text/calendar;base64,${calendar.toString('base64')}`
  const start = async (automation: string, data: Record<string, unknown> = {}) => {
    const response = await request.post(`/api/automations/${automation}/trigger`, { data })
    expect(response.status()).toBe(200)
    const body = (await response.json()) as { status: string; error?: string }
    return { status: body.status, error: body.error }
  }

  // WHEN: a calendar file is filed with an explicit contentType
  // THEN: it is stored
  expect(await start('typed-by-prop', { source })).toEqual({
    status: 'completed',
    error: undefined,
  })

  // WHEN: a calendar file is filed with the type only its data URI carries
  // THEN: it is stored
  expect(await start('typed-by-data-uri', { source })).toEqual({
    status: 'completed',
    error: undefined,
  })

  // WHEN: the invite a previous step built is filed by its key
  // THEN: it is stored
  expect(await start('typed-by-invite')).toEqual({ status: 'completed', error: undefined })

  // AND: the bucket holds the three files, each catalogued as a calendar file
  const stored = await executeQuery(
    `SELECT key, mime_type FROM system.file_storage_metadata WHERE bucket = 'agenda' ORDER BY key`
  )
  const types = (stored.rows as { key: string; mime_type: string }[]).map((row) => row.mime_type)
  expect(types).toHaveLength(3)
  for (const type of types) expect(type).toMatch(/^text\/calendar/)
}

test.describe('US-AUTOMATIONS-ACTIONS-FILE-UPLOAD: a calendar file keeps its type', () => {
  test(
    'APP-AUTOMATION-ACTION-FILE-UPLOAD-017: a calendar file uploaded into a bucket that takes calendar files only is stored as text/calendar, typed by contentType, by its data URI or by the invite a previous step built',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: the agenda desk, whose bucket takes calendar files only
      // WHEN: a calendar file is filed by contentType, by its data URI, and as a built invite
      // THEN: each is stored, typed as a calendar file
      await expectCalendarFilesTyped({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        executeQuery,
      })
    }
  )
})
