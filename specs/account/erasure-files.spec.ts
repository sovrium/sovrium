/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { cp, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { test, expect, eachDialect } from '@/specs/fixtures'
import { count, lit, purgeTriggerHeaders, sqlFor } from '@/specs/helpers/account-erasure'
import { refuseByteDelete } from './_local-store'
import type { DatabaseDialect } from '@/specs/fixtures/dialect-parameterize'
import type { ExecuteQueryFn, ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

/**
 * What erasure removes from the file stores: every object the erased person
 * uploaded, on every road and provider, with its catalog row and its bytes;
 * the files she attached to comments; and the deletes a store owes after it
 * refused one. The shared SQL spellings are in `specs/helpers/account-erasure.ts`.
 */

/**
 * A record an erasure deletes takes its comments with it, whoever wrote them,
 * and the files on them; the comments of a record that stays are kept.
 */
const expectCommentsGoWithErasedRecords = async (
  {
    request,
    startServerWithSchema,
    createAuthenticatedUser,
    signIn,
    executeQuery,
  }: Pick<
    ServerFixtures,
    'startServerWithSchema' | 'createAuthenticatedUser' | 'signIn' | 'executeQuery'
  > & { readonly request: APIRequestContext },
  dialect: DatabaseDialect
) => {
  const s = sqlFor(dialect)
  // GIVEN: a case desk where a case belongs to the person who filed it
  await startServerWithSchema(
    {
      name: 'erasure-record-comments',
      auth: { strategies: [{ type: 'emailAndPassword' }] },
      tables: [
        {
          id: 1,
          name: 'cases',
          fields: [
            { id: 1, name: 'title', type: 'single-line-text', required: true },
            { id: 2, name: 'filed_by', type: 'created-by' },
          ],
          permissions: {
            read: 'authenticated',
            create: 'authenticated',
            comment: 'authenticated',
          },
        },
      ],
    },
    { databaseEngine: dialect, freshDatabase: true }
  )
  const fileCase = async (title: string): Promise<string> => {
    const filed = await request.post('/api/tables/cases/records', { data: { fields: { title } } })
    expect(filed.status(), await filed.text()).toBe(201)
    return String(((await filed.json()) as { id: string | number }).id)
  }
  const commentWithFile = async (caseId: string, content: string, name: string) => {
    const posted = await request.post(`/api/tables/cases/records/${caseId}/comments`, {
      multipart: {
        content,
        files: { name, mimeType: 'application/pdf', buffer: Buffer.from(`%PDF ${name}`) },
      },
    })
    expect(posted.status(), await posted.text()).toBe(201)
    const { comment } = (await posted.json()) as {
      comment: { attachments?: readonly { url: string }[] }
    }
    const url = comment.attachments?.[0]?.url ?? ''
    expect(url, 'the comment lists no attached file').not.toBe('')
    return url
  }
  const storedComments = async () =>
    (
      await executeQuery(`SELECT content FROM ${s.sys('record_comments')} ORDER BY content`)
    ).rows.map((row) => row['content'])

  // GIVEN: Léa filed one case, Noah another, and Noah commented on both with a file
  const { user: lea } = await createAuthenticatedUser({
    email: 'lea@desk.example',
    password: 'DeletePassword123!',
    name: 'Léa Moreau',
  })
  const leasCase = await fileCase('Case 88, water damage')
  await createAuthenticatedUser({
    email: 'noah@desk.example',
    password: 'DeletePassword123!',
    name: 'Noah Perrin',
  })
  const noahsCase = await fileCase('Case 89, broken lift')
  const goneFile = await commentWithFile(leasCase, 'Quote for Léa’s flat', 'quote-88.pdf')
  const keptFile = await commentWithFile(noahsCase, 'Lift inspected', 'inspection-89.pdf')
  expect(await storedComments()).toEqual(['Lift inspected', 'Quote for Léa’s flat'])
  expect((await request.get(goneFile)).status()).toBe(200)

  // WHEN: Léa's account is erased, her case with it
  await signIn({ email: 'lea@desk.example', password: 'DeletePassword123!' })
  expect((await request.post('/api/account/delete', { data: { confirm: true } })).status()).toBe(
    202
  )
  await executeQuery(
    `UPDATE ${s.auth('user')} SET "scheduledErasureAt" = ${s.pastErasure} WHERE id = ${lit(lea.id)}`
  )
  expect(
    (await request.post('/api/account/purge-due', { headers: purgeTriggerHeaders })).status()
  ).toBe(200)
  const cases = await executeQuery('SELECT title FROM cases')
  expect(cases.rows).toEqual([{ title: 'Case 89, broken lift' }])

  // THEN: Noah's comment on her case is gone, and his comment on his own case stays
  expect(await storedComments()).toEqual(['Lift inspected'])

  // AND: the file on the first is stored no more, and the file on the second still downloads
  const files = await executeQuery(
    `SELECT filename FROM ${s.sys('file_storage_metadata')} ORDER BY filename`
  )
  expect(files.rows).toEqual([{ filename: 'inspection-89.pdf' }])
  await signIn({ email: 'noah@desk.example', password: 'DeletePassword123!' })
  expect((await request.get(goneFile)).status()).toBe(404)
  expect((await request.get(keptFile)).status()).toBe(200)
}

eachDialect('US-ACCOUNT-ERASURE-FILES the files erasure removes', (dialect: DatabaseDialect) => {
  test(
    'API-ACCOUNT-DELETE-FILES-REGRESSION: erasure removes every file the erased person stored, on every road and provider, owes the store each delete it refused, and leaves every other person’s files',
    { tag: ['@regression', '@domain:api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      executeQuery,
      signIn,
      storage,
    }) => {
      test.setTimeout(300_000)

      const s = sqlFor(dialect)
      /** How many form-submission analytics events carry `submissionId`. */
      const submissionEventsFor = async (submissionId: string): Promise<number> => {
        const rows = await executeQuery(
          `SELECT properties FROM ${s.sys('analytics_events')} WHERE event_type = 'form_submission'`
        )
        return rows.rows.filter((row) => {
          const raw = row['properties']
          const properties = (typeof raw === 'string' ? JSON.parse(raw) : raw) as {
            readonly submissionId?: string
          }
          return properties.submissionId === submissionId
        }).length
      }

      // ── Story: API-ACCOUNT-DELETE-UPLOADS-REGRESSION ──
      {
        const { stored, ids, keys, inesId, miaSubmission } =
          await test.step('API-ACCOUNT-DELETE-UPLOADS-REGRESSION: erasure removes every object the erased person uploaded, on every road and provider, and nothing another person uploaded', async () => {
            // GIVEN: the case desk, and one object per road from Mia — the
            // built-in bucket, a declared bucket, a signed URL, an inline
            // attachment — plus Inès's lease beside them
            // The full analytics profile serves API-ACCOUNT-DELETE-051 on this boot.
            const localDir = await bootCaseDesk(startServerWithSchema, dialect, {
              freshDatabase: true,
              fullAnalytics: true,
            })
            const { inesId, miaId } = await caseDeskPeople({
              createAuthenticatedAdmin,
              createAuthenticatedUser,
            })
            const systemUpload = await request.post('/api/buckets/system/files', {
              multipart: {
                file: {
                  name: 'passport-scan.pdf',
                  mimeType: 'application/pdf',
                  buffer: PASSPORT_SCAN,
                },
              },
            })
            expect(systemUpload.status()).toBe(201)
            const systemKey = ((await systemUpload.json()) as { readonly key: string }).key
            const routeKey = await fileThroughRoute(request, 'passport-scan.pdf', PASSPORT_SCAN)
            const signedKey = 'intake/mia-laurent/passport-scan.pdf'
            const signed = await request.post('/api/buckets/case-files/sign', {
              data: { path: signedKey, operation: 'upload', contentType: 'application/pdf' },
            })
            const { signedUrl } = (await signed.json()) as { readonly signedUrl: string }
            expect(
              (
                await request.put(signedUrl, {
                  data: PASSPORT_SCAN,
                  headers: { 'Content-Type': 'application/pdf' },
                })
              ).status()
            ).toBe(200)
            const created = await request.post('/api/tables/case_documents/records', {
              data: {
                title: 'Identity check',
                scan: { name: 'passport-scan.pdf', content: PASSPORT_SCAN.toString('base64') },
              },
            })
            expect(created.status()).toBe(201)
            const inlineKey = (
              (await created.json()) as { readonly scan: { readonly key: string } }
            ).scan.key
            const sent = await request.post('/api/forms/case-intake/submissions', {
              multipart: {
                title: 'Passport',
                scan: {
                  name: 'passport-scan.pdf',
                  mimeType: 'application/pdf',
                  buffer: PASSPORT_SCAN,
                },
              },
            })
            expect(sent.status()).toBe(201)
            const formKey = await intakeScanKey(executeQuery, dialect)
            // AND (control): her submission's analytics event carries its id
            const miaSubmission = String(
              (
                await executeQuery(
                  `SELECT id FROM ${s.sys('form_submissions')} WHERE submitter_user_id = ${lit(miaId)}`
                )
              ).rows[0]?.['id']
            )
            await expect.poll(() => submissionEventsFor(miaSubmission)).toBe(1)
            await signIn({ email: 'ines@case.example', password: 'DeletePassword123!' })
            const leaseKey = await fileThroughRoute(request, 'lease-flat-4b.pdf', BYSTANDER_LEASE)

            // AND (control): every object is catalogued against its uploader
            await signIn({ email: 'desk-operator@case.example', password: 'DeletePassword123!' })
            const stored = { request, executeQuery, dialect, localDir }
            const mias = (bucket: string, key: string) =>
              expectStoredBy({ ...stored, bucket, key, uploaderId: miaId, bytes: PASSPORT_SCAN })
            const ids = {
              system: await mias('system', systemKey),
              route: await mias('case-files', routeKey),
              signed: await mias('case-files', signedKey),
              inline: await mias('system', inlineKey),
              form: await mias('case-files', formKey),
            }
            await expectStoredBy({
              ...stored,
              bucket: 'case-files',
              key: leaseKey,
              uploaderId: inesId,
              bytes: BYSTANDER_LEASE,
            })

            // WHEN: Mia's account is erased
            await eraseCaseDeskMia({ request, executeQuery, signIn, dialect, miaId })
            return {
              stored,
              ids,
              inesId,
              miaSubmission,
              keys: { systemKey, routeKey, signedKey, inlineKey, formKey, leaseKey },
            }
          })

        await test.step('API-ACCOUNT-DELETE-025: a file uploaded through the API is catalogued against its uploader, and erasure removes the catalog row with its stored bytes', async () => {
          await expectErased({
            ...stored,
            bucket: 'system',
            key: keys.systemKey,
            metadataId: ids.system,
          })
        })

        await test.step('API-ACCOUNT-DELETE-041: erasure removes a file the erased person uploaded to a bucket through the upload route, its catalog row and its bytes, on every storage provider', async () => {
          await expectErased({
            ...stored,
            bucket: 'case-files',
            key: keys.routeKey,
            metadataId: ids.route,
          })
        })

        await test.step('API-ACCOUNT-DELETE-042: erasure removes a file the erased person stored through a signed upload URL she minted, its catalog row and its bytes', async () => {
          await expectErased({
            ...stored,
            bucket: 'case-files',
            key: keys.signedKey,
            metadataId: ids.signed,
          })
        })

        await test.step('API-ACCOUNT-DELETE-043: erasure removes a file the erased person attached inline to a record she wrote, with the record, its catalog row and its bytes', async () => {
          const records = await executeQuery(`SELECT count(*) AS n FROM case_documents`)
          expect(count(records.rows[0]?.['n'])).toBe(0)
          await expectErased({
            ...stored,
            bucket: 'system',
            key: keys.inlineKey,
            metadataId: ids.inline,
          })
        })

        await test.step('API-ACCOUNT-DELETE-CENSUS-REGRESSION-2: erasure removes the file a signed-in person sent through a form — API-ACCOUNT-DELETE-045: erasure removes a file the erased person sent through a form while signed in, its catalog row and its bytes', async () => {
          await expectErased({
            ...stored,
            bucket: 'case-files',
            key: keys.formKey,
            metadataId: ids.form,
          })
        })

        await test.step('API-ACCOUNT-DELETE-051: under the full analytics profile, erasure hard-deletes the form-submission event of the erased person’s submission', async () => {
          expect(await submissionEventsFor(miaSubmission)).toBe(0)
        })

        await test.step('API-ACCOUNT-DELETE-044: erasure leaves the file another person uploaded to the same bucket, still attributed to her and still readable byte for byte', async () => {
          await expectStoredBy({
            ...stored,
            bucket: 'case-files',
            key: keys.leaseKey,
            uploaderId: inesId,
            bytes: BYSTANDER_LEASE,
          })
          // The SQLite run's storage directory is this story's own scratch.
          if (stored.localDir !== undefined) {
            await rm(stored.localDir, { recursive: true, force: true })
          }
        })
      }

      // ── Story: what erasure owes the store after a refused delete ──
      // The bytes outlive their row only off the database: on PostgreSQL the
      // specs keep them in `file_storage_bytea`, so this runs on SQLite alone.
      if (dialect === 'sqlite') {
        await test.step('API-ACCOUNT-DELETE-052: a byte delete the store refused during an erasure is retried by the next erasure sweep, and nothing of the file stays at rest', async () => {
          const localDir = await bootCaseDesk(startServerWithSchema, dialect, {
            freshDatabase: true,
          })
          expect(localDir).toBeDefined()
          try {
            const { miaId } = await caseDeskPeople({
              createAuthenticatedAdmin,
              createAuthenticatedUser,
            })
            const key = await fileThroughRoute(request, 'passport-scan.pdf', PASSPORT_SCAN)
            await signIn({ email: 'desk-operator@case.example', password: 'DeletePassword123!' })
            const stored = { request, executeQuery, dialect, localDir }
            const metadataId = await expectStoredBy({
              ...stored,
              bucket: 'case-files',
              key,
              uploaderId: miaId,
              bytes: PASSPORT_SCAN,
            })
            const liftFault = await refuseByteDelete(localDir!, key)
            await eraseCaseDeskMia({ request, executeQuery, signIn, dialect, miaId })
            expect(await catalogRow(executeQuery, dialect, key)).toBeUndefined()
            await liftFault()
            expect(existsSync(join(localDir!, key))).toBe(true)
            const swept = await request.post('/api/account/purge-due', {
              headers: purgeTriggerHeaders,
            })
            expect(swept.status()).toBe(200)
            await expectErased({ ...stored, bucket: 'case-files', key, metadataId })
          } finally {
            await rm(localDir!, { recursive: true, force: true })
          }
        })

        await test.step('API-ACCOUNT-DELETE-053: a delete owed on one store stays owed while the server runs on another, and is carried out once the first store is configured again', async () => {
          const s = sqlFor(dialect)
          const owedEntries = async (key: string) =>
            (
              await executeQuery(
                `SELECT key FROM ${s.sys('owed_object_deletes')} WHERE key = ${lit(key)}`
              )
            ).rows.length
          const rebootOn = (directory: string) =>
            startServerWithSchema(caseDeskApp as never, {
              databaseEngine: 'sqlite',
              useStorage: false,
              env: { STORAGE_PROVIDER: 'local', STORAGE_LOCAL_DIRECTORY: directory },
            })
          const firstDir = await bootCaseDesk(startServerWithSchema, dialect, {
            freshDatabase: true,
          })
          expect(firstDir).toBeDefined()
          const otherDir = await mkdtemp(join(tmpdir(), 'sovrium-erasure-uploads-moved-'))
          try {
            const { miaId } = await caseDeskPeople({
              createAuthenticatedAdmin,
              createAuthenticatedUser,
            })
            const key = await fileThroughRoute(request, 'passport-scan.pdf', PASSPORT_SCAN)
            await signIn({ email: 'desk-operator@case.example', password: 'DeletePassword123!' })
            const stored = { request, executeQuery, dialect, localDir: firstDir }
            const metadataId = await expectStoredBy({
              ...stored,
              bucket: 'case-files',
              key,
              uploaderId: miaId,
              bytes: PASSPORT_SCAN,
            })
            const liftFault = await refuseByteDelete(firstDir!, key)
            await eraseCaseDeskMia({ request, executeQuery, signIn, dialect, miaId })
            await liftFault()
            expect(await owedEntries(key)).toBe(1)
            await rebootOn(otherDir)
            const sweptElsewhere = await request.post('/api/account/purge-due', {
              headers: purgeTriggerHeaders,
            })
            expect(sweptElsewhere.status()).toBe(200)
            expect(await owedEntries(key)).toBe(1)
            expect(existsSync(join(firstDir!, key))).toBe(true)
            await rebootOn(firstDir!)
            const sweptHome = await request.post('/api/account/purge-due', {
              headers: purgeTriggerHeaders,
            })
            expect(sweptHome.status()).toBe(200)
            await signIn({ email: 'desk-operator@case.example', password: 'DeletePassword123!' })
            await expectErased({ ...stored, bucket: 'case-files', key, metadataId })
            expect(await owedEntries(key)).toBe(0)
          } finally {
            await rm(firstDir!, { recursive: true, force: true })
            await rm(otherDir, { recursive: true, force: true })
          }
        })

        await test.step('API-ACCOUNT-DELETE-054: a file erased after the server moved to another upload directory is owed a delete on the directory it was written to, and is deleted once that directory is configured again', async () => {
          const s = sqlFor(dialect)
          const debtsOf = async (key: string) =>
            (
              await executeQuery(
                `SELECT store FROM ${s.sys('owed_object_deletes')} WHERE key = ${lit(key)}`
              )
            ).rows.map((row) => row['store'])
          const rebootOn = (directory: string) =>
            startServerWithSchema(caseDeskApp as never, {
              databaseEngine: 'sqlite',
              useStorage: false,
              env: { STORAGE_PROVIDER: 'local', STORAGE_LOCAL_DIRECTORY: directory },
            })
          const firstDir = await bootCaseDesk(startServerWithSchema, dialect, {
            freshDatabase: true,
          })
          expect(firstDir).toBeDefined()
          const otherDir = await mkdtemp(join(tmpdir(), 'sovrium-erasure-uploads-after-move-'))
          try {
            const { miaId } = await caseDeskPeople({
              createAuthenticatedAdmin,
              createAuthenticatedUser,
            })
            const key = await fileThroughRoute(request, 'passport-scan.pdf', PASSPORT_SCAN)
            await signIn({ email: 'desk-operator@case.example', password: 'DeletePassword123!' })
            const stored = { request, executeQuery, dialect, localDir: firstDir }
            const metadataId = await expectStoredBy({
              ...stored,
              bucket: 'case-files',
              key,
              uploaderId: miaId,
              bytes: PASSPORT_SCAN,
            })
            await rebootOn(otherDir)
            await eraseCaseDeskMia({ request, executeQuery, signIn, dialect, miaId })
            expect(await catalogRow(executeQuery, dialect, key)).toBeUndefined()
            expect(existsSync(join(firstDir!, key))).toBe(true)
            expect(await debtsOf(key)).toEqual([localStoreOf(firstDir!)])
            await rebootOn(firstDir!)
            const swept = await request.post('/api/account/purge-due', {
              headers: purgeTriggerHeaders,
            })
            expect(swept.status()).toBe(200)
            await signIn({ email: 'desk-operator@case.example', password: 'DeletePassword123!' })
            await expectErased({ ...stored, bucket: 'case-files', key, metadataId })
            expect(await debtsOf(key)).toEqual([])
          } finally {
            await rm(firstDir!, { recursive: true, force: true })
            await rm(otherDir, { recursive: true, force: true })
          }
        })

        await test.step('API-ACCOUNT-DELETE-055: a file erased after the server moved from an object store to the local disk is owed a delete on that object store, by its host and bucket and never a credential, and is deleted once the object store is configured again', async () => {
          const s = sqlFor(dialect)
          const debtsOf = async (key: string) =>
            (
              await executeQuery(
                `SELECT store FROM ${s.sys('owed_object_deletes')} WHERE key = ${lit(key)}`
              )
            ).rows.map((row) => row['store'])
          const objectStore = storage.getEnv()
          const bucketIdentity = `s3:${new URL(objectStore.STORAGE_S3_ENDPOINT).host}/${objectStore.STORAGE_S3_BUCKET}`
          await startServerWithSchema(caseDeskApp as never, {
            databaseEngine: 'sqlite',
            freshDatabase: true,
          })
          const localDir = await mkdtemp(join(tmpdir(), 'sovrium-erasure-uploads-after-provider-'))
          try {
            const { miaId } = await caseDeskPeople({
              createAuthenticatedAdmin,
              createAuthenticatedUser,
            })
            const key = await fileThroughRoute(request, 'passport-scan.pdf', PASSPORT_SCAN)
            await storage.assertFileExists(key)
            await startServerWithSchema(caseDeskApp as never, {
              databaseEngine: 'sqlite',
              useStorage: false,
              env: { STORAGE_PROVIDER: 'local', STORAGE_LOCAL_DIRECTORY: localDir },
            })
            await eraseCaseDeskMia({ request, executeQuery, signIn, dialect, miaId })
            expect(await catalogRow(executeQuery, dialect, key)).toBeUndefined()
            await storage.assertFileExists(key)
            const debts = await debtsOf(key)
            expect(debts).toEqual([bucketIdentity])
            expect(JSON.stringify(debts)).not.toContain(objectStore.STORAGE_S3_ACCESS_KEY_ID)
            expect(JSON.stringify(debts)).not.toContain(objectStore.STORAGE_S3_SECRET_ACCESS_KEY)
            await startServerWithSchema(caseDeskApp as never, { databaseEngine: 'sqlite' })
            const swept = await request.post('/api/account/purge-due', {
              headers: purgeTriggerHeaders,
            })
            expect(swept.status()).toBe(200)
            await storage.assertFileNotExists(key)
            expect(await debtsOf(key)).toEqual([])
          } finally {
            await rm(localDir, { recursive: true, force: true })
          }
        })

        await test.step('API-ACCOUNT-DELETE-056: a file erased after its upload folder was moved, with its files, to another path is deleted from the folder where it now lives, and nothing is owed elsewhere', async () => {
          const s = sqlFor(dialect)
          const debtsOf = async (key: string) =>
            (
              await executeQuery(
                `SELECT store FROM ${s.sys('owed_object_deletes')} WHERE key = ${lit(key)}`
              )
            ).rows.map((row) => row['store'])
          const firstDir = await bootCaseDesk(startServerWithSchema, dialect, {
            freshDatabase: true,
          })
          expect(firstDir).toBeDefined()
          const newDisk = await mkdtemp(join(tmpdir(), 'sovrium-erasure-new-disk-'))
          const movedDir = join(newDisk, basename(firstDir!))
          try {
            const { miaId } = await caseDeskPeople({
              createAuthenticatedAdmin,
              createAuthenticatedUser,
            })
            const key = await fileThroughRoute(request, 'passport-scan.pdf', PASSPORT_SCAN)
            await signIn({ email: 'desk-operator@case.example', password: 'DeletePassword123!' })
            const metadataId = await expectStoredBy({
              request,
              executeQuery,
              dialect,
              localDir: firstDir,
              bucket: 'case-files',
              key,
              uploaderId: miaId,
              bytes: PASSPORT_SCAN,
            })
            await rename(firstDir!, movedDir)
            await startServerWithSchema(caseDeskApp as never, {
              databaseEngine: 'sqlite',
              useStorage: false,
              env: { STORAGE_PROVIDER: 'local', STORAGE_LOCAL_DIRECTORY: movedDir },
            })
            await eraseCaseDeskMia({ request, executeQuery, signIn, dialect, miaId })
            const erased = { request, executeQuery, dialect, localDir: movedDir }
            await expectErased({ ...erased, bucket: 'case-files', key, metadataId })
            expect(existsSync(join(movedDir, key))).toBe(false)
            expect(await debtsOf(key)).toEqual([])
          } finally {
            await rm(firstDir!, { recursive: true, force: true })
            await rm(newDisk, { recursive: true, force: true })
          }
        })

        await test.step('API-ACCOUNT-DELETE-057: a file erased after its upload folder was copied to a new disk without its hidden store mark is deleted from the copy, which is recognised as the store its files were written to', async () => {
          const s = sqlFor(dialect)
          const debtsOf = async (key: string) =>
            (
              await executeQuery(
                `SELECT store FROM ${s.sys('owed_object_deletes')} WHERE key = ${lit(key)}`
              )
            ).rows.map((row) => row['store'])
          const firstDir = await bootCaseDesk(startServerWithSchema, dialect, {
            freshDatabase: true,
          })
          expect(firstDir).toBeDefined()
          const copyDir = await mkdtemp(join(tmpdir(), 'sovrium-erasure-copied-disk-'))
          try {
            const { miaId } = await caseDeskPeople({
              createAuthenticatedAdmin,
              createAuthenticatedUser,
            })
            const key = await fileThroughRoute(request, 'passport-scan.pdf', PASSPORT_SCAN)
            await signIn({ email: 'desk-operator@case.example', password: 'DeletePassword123!' })
            const metadataId = await expectStoredBy({
              request,
              executeQuery,
              dialect,
              localDir: firstDir,
              bucket: 'case-files',
              key,
              uploaderId: miaId,
              bytes: PASSPORT_SCAN,
            })
            await cp(firstDir!, copyDir, {
              recursive: true,
              filter: (source) => source === firstDir || !basename(source).startsWith('.'),
            })
            await rm(firstDir!, { recursive: true, force: true })
            expect(existsSync(join(copyDir, '.sovrium-store'))).toBe(false)
            await startServerWithSchema(caseDeskApp as never, {
              databaseEngine: 'sqlite',
              useStorage: false,
              env: { STORAGE_PROVIDER: 'local', STORAGE_LOCAL_DIRECTORY: copyDir },
            })
            await eraseCaseDeskMia({ request, executeQuery, signIn, dialect, miaId })
            const erased = { request, executeQuery, dialect, localDir: copyDir }
            await expectErased({ ...erased, bucket: 'case-files', key, metadataId })
            expect(existsSync(join(copyDir, key))).toBe(false)
            expect(await debtsOf(key)).toEqual([])
          } finally {
            await rm(firstDir!, { recursive: true, force: true })
            await rm(copyDir, { recursive: true, force: true })
          }
        })

        await test.step('API-ACCOUNT-DELETE-059: a delete owed for an upload whose answer timed out waits ten minutes before the next sweep carries it out, so the abandoned request cannot land after it; a delete owed with no wait is carried out by that same sweep', async () => {
          const s = sqlFor(dialect)
          const owedEntries = async (key: string) =>
            (
              await executeQuery(
                `SELECT key FROM ${s.sys('owed_object_deletes')} WHERE key = ${lit(key)}`
              )
            ).rows.length
          const localDir = await bootCaseDesk(startServerWithSchema, dialect, {
            freshDatabase: true,
          })
          expect(localDir).toBeDefined()
          try {
            const store = localStoreOf(localDir!)
            const now = Date.now()
            const oweAt = async (name: string, createdAt: number, notBefore?: number) => {
              const key = `${crypto.randomUUID()}/${name}`
              await mkdir(join(localDir!, key, '..'), { recursive: true })
              await writeFile(join(localDir!, key), PASSPORT_SCAN)
              await executeQuery(
                `INSERT INTO ${s.sys('owed_object_deletes')} (store, key, token, created_at, not_before)
                 VALUES (${lit(store)}, ${lit(key)}, ${lit(crypto.randomUUID())}, ${String(createdAt)}, ${notBefore === undefined ? 'NULL' : String(notBefore)})`
              )
              return key
            }
            const lateKey = await oweAt('passport-scan.pdf', now - 60_000, now + 9 * 60_000)
            const refusedKey = await oweAt('payslip-march.pdf', now - 3_600_000)
            const waitedKey = await oweAt(
              'proof-of-address.pdf',
              now - 15 * 60_000,
              now - 4 * 60_000
            )
            const swept = await request.post('/api/account/purge-due', {
              headers: purgeTriggerHeaders,
            })
            expect(swept.status()).toBe(200)
            expect(existsSync(join(localDir!, refusedKey))).toBe(false)
            expect(await owedEntries(refusedKey)).toBe(0)
            expect(existsSync(join(localDir!, waitedKey))).toBe(false)
            expect(await owedEntries(waitedKey)).toBe(0)
            expect(existsSync(join(localDir!, lateKey))).toBe(true)
            expect(await owedEntries(lateKey)).toBe(1)
          } finally {
            await rm(localDir!, { recursive: true, force: true })
          }
        })
      }

      await test.step('API-ACCOUNT-DELETE-082: erasure removes the files the erased person attached to comments, bytes included, and a colleague attached file stays', async () => {
        const s = sqlFor(dialect)
        // GIVEN: the case desk, where Noah and Léa each commented on a case with a file
        await startServerWithSchema(
          {
            name: 'erasure-comment-files',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'cases',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
                permissions: {
                  read: 'authenticated',
                  create: 'authenticated',
                  comment: 'authenticated',
                },
              },
            ],
          },
          { databaseEngine: dialect, freshDatabase: true }
        )
        const attach = async (content: string, name: string, bytes: string): Promise<string> => {
          const posted = await request.post('/api/tables/1/records/1/comments', {
            multipart: {
              content,
              files: { name, mimeType: 'application/pdf', buffer: Buffer.from(bytes) },
            },
          })
          expect(posted.status(), await posted.text()).toBe(201)
          const { comment } = (await posted.json()) as {
            comment: { attachments?: readonly { url: string }[] }
          }
          return comment.attachments?.[0]?.url ?? ''
        }
        await createAuthenticatedUser({
          email: 'noah@desk.example',
          password: 'DeletePassword123!',
          name: 'Noah Perrin',
        })
        expect(
          (
            await request.post('/api/tables/1/records', { data: { fields: { title: 'Case 88' } } })
          ).status()
        ).toBe(201)
        const noahsFile = await attach('Hearing notes', 'hearing-notes.pdf', '%PDF noah hearing')
        const { user: lea } = await createAuthenticatedUser({
          email: 'lea@desk.example',
          password: 'DeletePassword123!',
          name: 'Léa Moreau',
        })
        const leasFile = await attach('My medical certificate', 'certificate-lea.pdf', '%PDF lea')
        expect((await request.get(leasFile)).status()).toBe(200)

        // WHEN: Léa's account is erased
        expect(
          (await request.post('/api/account/delete', { data: { confirm: true } })).status()
        ).toBe(202)
        await executeQuery(
          `UPDATE ${s.auth('user')} SET "scheduledErasureAt" = ${s.pastErasure} WHERE id = ${lit(lea.id)}`
        )
        expect(
          (await request.post('/api/account/purge-due', { headers: purgeTriggerHeaders })).status()
        ).toBe(200)

        // THEN: her certificate is gone, catalogue entry included, and Noah's file stays
        await signIn({ email: 'noah@desk.example', password: 'DeletePassword123!' })
        expect((await request.get(leasFile)).status()).toBe(404)
        const kept = await executeQuery(
          `SELECT count(*) AS n FROM ${s.sys('file_storage_metadata')} WHERE filename = 'certificate-lea.pdf'`
        )
        expect(count(kept.rows[0]?.['n'])).toBe(0)
        expect((await request.get(noahsFile)).status()).toBe(200)
      })

      await test.step('API-ACCOUNT-DELETE-083: a comment a colleague left on a record deleted with the account goes with the record, its file included, and the colleague’s comment on a record that stays is kept', async () => {
        await expectCommentsGoWithErasedRecords(
          { request, startServerWithSchema, createAuthenticatedUser, signIn, executeQuery },
          dialect
        )
      })

      await test.step('API-ACCOUNT-DELETE-113: erasure leaves the records a table keeps by law, with the files she attached, takes her name off them, and deletes hers whose years are over', async () => {
        await expectRecordsKeptByLawStay(
          {
            request,
            startServerWithSchema,
            createAuthenticatedAdmin,
            createAuthenticatedUser,
            executeQuery,
            signIn,
          },
          dialect
        )
      })
    }
  )

  test(
    'API-ACCOUNT-DELETE-082: erasure removes the files the erased person attached to comments, bytes included, and a colleague attached file stays',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, signIn, executeQuery }) => {
      const s = sqlFor(dialect)
      // GIVEN: the case desk, where Noah and Léa each commented on a case with a file
      await startServerWithSchema(
        {
          name: 'erasure-comment-files',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'cases',
              fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
              permissions: {
                read: 'authenticated',
                create: 'authenticated',
                comment: 'authenticated',
              },
            },
          ],
        },
        { databaseEngine: dialect }
      )
      const attach = async (content: string, name: string, bytes: string): Promise<string> => {
        const posted = await request.post('/api/tables/1/records/1/comments', {
          multipart: {
            content,
            files: { name, mimeType: 'application/pdf', buffer: Buffer.from(bytes) },
          },
        })
        expect(posted.status(), await posted.text()).toBe(201)
        const { comment } = (await posted.json()) as {
          comment: { attachments?: readonly { url: string }[] }
        }
        const url = comment.attachments?.[0]?.url ?? ''
        expect(url, 'the comment lists no attached file').not.toBe('')
        return url
      }
      await createAuthenticatedUser({
        email: 'noah@desk.example',
        password: 'DeletePassword123!',
        name: 'Noah Perrin',
      })
      expect(
        (
          await request.post('/api/tables/1/records', { data: { fields: { title: 'Case 88' } } })
        ).status()
      ).toBe(201)
      const noahsFile = await attach('Hearing notes', 'hearing-notes.pdf', '%PDF noah hearing')
      const { user: lea } = await createAuthenticatedUser({
        email: 'lea@desk.example',
        password: 'DeletePassword123!',
        name: 'Léa Moreau',
      })
      const leasFile = await attach('My medical certificate', 'certificate-lea.pdf', '%PDF lea')

      // AND: both files download for a reader of the case (positive control)
      expect((await request.get(leasFile)).status()).toBe(200)
      expect((await request.get(noahsFile)).status()).toBe(200)

      // WHEN: Léa's account is erased
      expect(
        (await request.post('/api/account/delete', { data: { confirm: true } })).status()
      ).toBe(202)
      await executeQuery(
        `UPDATE ${s.auth('user')} SET "scheduledErasureAt" = ${s.pastErasure} WHERE id = ${lit(lea.id)}`
      )
      expect(
        (await request.post('/api/account/purge-due', { headers: purgeTriggerHeaders })).status()
      ).toBe(200)

      // THEN: her certificate no longer downloads for anyone who reads the case
      await signIn({ email: 'noah@desk.example', password: 'DeletePassword123!' })
      expect((await request.get(leasFile)).status()).toBe(404)

      // AND: no stored file still bears its name or its bytes
      const kept = await executeQuery(
        `SELECT count(*) AS n FROM ${s.sys('file_storage_metadata')} WHERE filename = 'certificate-lea.pdf'`
      )
      expect(count(kept.rows[0]?.['n'])).toBe(0)

      // AND: Noah's file stays
      expect((await request.get(noahsFile)).status()).toBe(200)
    }
  )

  test(
    'API-ACCOUNT-DELETE-083: a comment a colleague left on a record deleted with the account goes with the record, its file included, and the colleague’s comment on a record that stays is kept',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, signIn, executeQuery }) => {
      // GIVEN: a colleague's comments, with a file each, on her case and on his own
      // WHEN: her account is erased, her case with it
      await expectCommentsGoWithErasedRecords(
        { request, startServerWithSchema, createAuthenticatedUser, signIn, executeQuery },
        dialect
      )
      // THEN: the comment on her case is gone with its file, and the other is kept
    }
  )
})

/**
 * The books of a small company (`-113`): supplier bills it must keep ten years,
 * and notes nobody has to keep. Each row remembers who filed it.
 */
const booksApp = {
  name: 'company-books',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'bills',
      legalKeep: { years: 10, field: 'received_on' },
      fields: [
        { id: 1, name: 'supplier', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'received_on', type: 'date' as const },
        { id: 3, name: 'scan', type: 'single-attachment' as const },
        { id: 4, name: 'filed_by', type: 'created-by' as const },
      ],
    },
    {
      id: 2,
      name: 'notes',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'scan', type: 'single-attachment' as const },
        { id: 3, name: 'filed_by', type: 'created-by' as const },
      ],
    },
  ],
}

/** The scan of a bill the company must keep, byte for byte. */
const BILL_SCAN = Buffer.from('%PDF-1.7 bill of Pépinière Aubrac, 412.50 EUR', 'utf8')

/**
 * A case desk (`-025`, `-041` … `-044`): people file case documents into a
 * declared `case-files` bucket — through the upload route, through a signed
 * upload URL they mint themselves, or inline in a record — and an operator
 * reads them. Each road must record who uploaded the object, and erasure must
 * remove the erased person's objects with their bytes, on the database-backed
 * provider (Postgres) and on the local filesystem (SQLite), while leaving
 * everybody else's.
 */
const caseDeskApp = {
  name: 'case-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  buckets: [{ name: 'case-files', permissions: { signUpload: 'authenticated' as const } }],
  tables: [
    {
      id: 1,
      name: 'case_documents',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'scan', type: 'single-attachment' as const },
        { id: 3, name: 'filed_by', type: 'created-by' as const },
      ],
    },
  ],
  // A ledger-only intake form (`-045`): its attachment reaches nobody's record,
  // so the uploader the catalog records is the only thing tying it to a person.
  forms: [
    {
      id: 1,
      name: 'case-intake',
      title: 'Send a case document',
      submitTo: { storeSubmission: true },
      fields: [
        { kind: 'standalone' as const, name: 'title', inputType: 'short-text' as const },
        { kind: 'standalone' as const, name: 'scan', inputType: 'attachment' as const },
      ],
    },
  ],
}

/** The passport scan the erased person files, byte for byte. */
const PASSPORT_SCAN = Buffer.from('%PDF-1.7 passport of Mia Laurent, no. 19FR04417', 'utf8')

/** A lease the bystander files into the same bucket. */
const BYSTANDER_LEASE = Buffer.from('%PDF-1.7 lease signed by Ines Barre, flat 4B', 'utf8')

/**
 * Boot the case desk on `dialect`. SQLite stores objects on the local
 * filesystem in a directory this test owns, so the bytes can be looked for on
 * disk; Postgres keeps them in `system.file_storage_bytea`.
 */
const bootCaseDesk = async (
  startServerWithSchema: ServerFixtures['startServerWithSchema'],
  dialect: DatabaseDialect,
  options: { readonly freshDatabase?: boolean; readonly fullAnalytics?: true } = {}
): Promise<string | undefined> => {
  const { fullAnalytics, ...boot } = options
  const localDir =
    dialect === 'sqlite' ? await mkdtemp(join(tmpdir(), 'sovrium-erasure-uploads-')) : undefined
  // The suite's default object store (MinIO) is switched off on both engines:
  // Postgres then keeps the bytes in its own `file_storage_bytea` table, and
  // SQLite writes them under `localDir`.
  const app = fullAnalytics
    ? { ...caseDeskApp, analytics: { profile: 'full' as const } }
    : caseDeskApp
  await startServerWithSchema(app as never, {
    ...boot,
    databaseEngine: dialect,
    useStorage: false,
    ...(localDir === undefined
      ? {}
      : { env: { STORAGE_PROVIDER: 'local', STORAGE_LOCAL_DIRECTORY: localDir } }),
  })
  return localDir
}

/**
 * The identity a local upload folder's deletes are owed under: the mark the
 * folder keeps in its `.sovrium-store` file once a server has prepared it
 * (its first line), otherwise its resolved path, as the folder was named
 * before stores carried a mark.
 */
const localStoreOf = (directory: string): string => {
  const markFile = join(directory, '.sovrium-store')
  return existsSync(markFile)
    ? `local:${(readFileSync(markFile, 'utf8').split('\n')[0] ?? '').trim()}`
    : `local:${realpathSync(directory)}`
}

/** The operator, then the erased person (Mia), then a bystander (Inès). */
const caseDeskPeople = async (input: {
  readonly createAuthenticatedAdmin: ServerFixtures['createAuthenticatedAdmin']
  readonly createAuthenticatedUser: ServerFixtures['createAuthenticatedUser']
}) => {
  await input.createAuthenticatedAdmin({
    email: 'desk-operator@case.example',
    password: 'DeletePassword123!',
    name: 'Desk Operator',
  })
  const ines = await input.createAuthenticatedUser({
    email: 'ines@case.example',
    password: 'DeletePassword123!',
    name: 'Inès Barre',
  })
  const mia = await input.createAuthenticatedUser({
    email: 'mia@case.example',
    password: 'DeletePassword123!',
    name: 'Mia Laurent',
  })
  return { inesId: ines.user.id, miaId: mia.user.id }
}

/** Upload `bytes` through `POST /api/buckets/case-files/files`, returning the key. */
const fileThroughRoute = async (request: APIRequestContext, name: string, bytes: Buffer) => {
  const upload = await request.post('/api/buckets/case-files/files', {
    multipart: { file: { name, mimeType: 'application/pdf', buffer: bytes } },
  })
  expect(upload.status()).toBe(201)
  return ((await upload.json()) as { readonly key: string }).key
}

/**
 * The storage key of the scan the latest intake-form submission carries, read
 * off the ledger: `data` holds `scan` as `{ url, name, size, mimeType }`, and
 * the key is the last segment of `url`. `data` is jsonb on Postgres and text on
 * SQLite.
 */
const intakeScanKey = async (executeQuery: ExecuteQueryFn, dialect: DatabaseDialect) => {
  const s = sqlFor(dialect)
  const rows = await executeQuery(
    `SELECT data FROM ${s.sys('form_submissions')} WHERE form_name = ${lit('case-intake')}`
  )
  expect(rows.rows).toHaveLength(1)
  const raw = rows.rows[0]?.['data']
  const data = (typeof raw === 'string' ? JSON.parse(raw) : raw) as {
    readonly scan?: { readonly url: string }
  }
  const url = data.scan?.url
  expect(url, 'the ledger carries the uploaded scan').toBeDefined()
  return decodeURIComponent(url!.split('/').at(-1)!)
}

/** The catalog row for `key`: its id and the uploader it records, or undefined. */
const catalogRow = async (executeQuery: ExecuteQueryFn, dialect: DatabaseDialect, key: string) => {
  const s = sqlFor(dialect)
  const rows = await executeQuery(
    `SELECT id, uploaded_by_id FROM ${s.sys('file_storage_metadata')} WHERE key = ${lit(key)}`
  )
  return rows.rows[0] as { readonly id: string; readonly uploaded_by_id: string | null } | undefined
}

/**
 * Whether the object's BYTES are still at rest: the bytea payload on Postgres,
 * the file on disk on SQLite. Asked separately from the catalog row because a
 * purge that dropped the row and left the bytes would make the object
 * unreachable over HTTP while the personal data stays on the server.
 */
const bytesAtRest = async (input: {
  readonly executeQuery: ExecuteQueryFn
  readonly dialect: DatabaseDialect
  readonly localDir: string | undefined
  readonly key: string
  readonly metadataId: string
}): Promise<boolean> => {
  if (input.localDir !== undefined) return existsSync(join(input.localDir, input.key))
  const s = sqlFor(input.dialect)
  const rows = await input.executeQuery(
    `SELECT count(*) AS n FROM ${s.sys('file_storage_bytea')} WHERE metadata_id = ${lit(input.metadataId)}`
  )
  return count(rows.rows[0]?.['n']) > 0
}

/**
 * Before erasure: the object is catalogued against the person who uploaded it,
 * its bytes are at rest, and the operator can read it. Returns the catalog id
 * the bytes are looked up by afterwards. Without this control every "gone"
 * assertion below would pass against an object that was never stored.
 */
const expectStoredBy = async (input: {
  readonly request: APIRequestContext
  readonly executeQuery: ExecuteQueryFn
  readonly dialect: DatabaseDialect
  readonly localDir: string | undefined
  readonly bucket: string
  readonly key: string
  readonly uploaderId: string
  readonly bytes: Buffer
}): Promise<string> => {
  const row = await catalogRow(input.executeQuery, input.dialect, input.key)
  expect(row, `catalog row for ${input.key}`).toBeDefined()
  expect(row?.uploaded_by_id).toBe(input.uploaderId)
  expect(await bytesAtRest({ ...input, metadataId: row!.id })).toBe(true)
  const read = await input.request.get(`/api/buckets/${input.bucket}/files/${input.key}`)
  expect(read.status()).toBe(200)
  expect(Buffer.from(await read.body())).toEqual(input.bytes)
  return row!.id
}

/** After erasure: no catalog row, no bytes at rest, and the route answers 404. */
const expectErased = async (input: {
  readonly request: APIRequestContext
  readonly executeQuery: ExecuteQueryFn
  readonly dialect: DatabaseDialect
  readonly localDir: string | undefined
  readonly bucket: string
  readonly key: string
  readonly metadataId: string
}) => {
  expect(await catalogRow(input.executeQuery, input.dialect, input.key)).toBeUndefined()
  expect(await bytesAtRest(input)).toBe(false)
  const read = await input.request.get(`/api/buckets/${input.bucket}/files/${input.key}`)
  expect(read.status()).toBe(404)
}

/**
 * Mia schedules her erasure, the grace window is collapsed and the sweep runs;
 * the operator signs back in to look at what is left.
 */
const eraseCaseDeskMia = async (input: {
  readonly request: APIRequestContext
  readonly executeQuery: ExecuteQueryFn
  readonly signIn: ServerFixtures['signIn']
  readonly dialect: DatabaseDialect
  readonly miaId: string
}) => {
  const s = sqlFor(input.dialect)
  await input.signIn({ email: 'mia@case.example', password: 'DeletePassword123!' })
  const scheduled = await input.request.post('/api/account/delete', {
    headers: { 'Content-Type': 'application/json' },
    data: { confirm: true },
  })
  expect(scheduled.status()).toBe(202)
  await input.executeQuery(
    `UPDATE ${s.auth('user')} SET "scheduledErasureAt" = ${s.pastErasure} WHERE id = ${lit(input.miaId)}`
  )
  const purged = await input.request.post('/api/account/purge-due', {
    headers: purgeTriggerHeaders,
  })
  expect(purged.status()).toBe(200)
  const left = await input.executeQuery(
    `SELECT id FROM ${s.auth('user')} WHERE id = ${lit(input.miaId)}`
  )
  expect(left.rows).toHaveLength(0)
  await input.signIn({ email: 'desk-operator@case.example', password: 'DeletePassword123!' })
}

/**
 * Records a table keeps by law, in an app serving one company (`-113`,
 * DEC-2144): until its date, a record stays with its file when the account that
 * filed it is erased, without her name.
 */
const expectRecordsKeptByLawStay = async (
  {
    request,
    startServerWithSchema,
    createAuthenticatedAdmin,
    createAuthenticatedUser,
    executeQuery,
    signIn,
  }: Pick<
    ServerFixtures,
    | 'startServerWithSchema'
    | 'createAuthenticatedAdmin'
    | 'createAuthenticatedUser'
    | 'signIn'
    | 'executeQuery'
  > & { readonly request: APIRequestContext },
  dialect: DatabaseDialect
) => {
  const s = sqlFor(dialect)
  // GIVEN: a company's books, whose bills are kept ten years
  const localDir =
    dialect === 'sqlite' ? await mkdtemp(join(tmpdir(), 'sovrium-kept-bills-')) : undefined
  try {
    await startServerWithSchema(booksApp as never, {
      databaseEngine: dialect,
      freshDatabase: true,
      useStorage: false,
      ...(localDir === undefined
        ? {}
        : { env: { STORAGE_PROVIDER: 'local', STORAGE_LOCAL_DIRECTORY: localDir } }),
    })
    const { miaId } = await caseDeskPeople({
      createAuthenticatedAdmin,
      createAuthenticatedUser,
    })

    // AND: Mia filed this month's bill, one whose ten years are over, and a note
    const file = async (table: string, fields: Record<string, unknown>, bytes: Buffer) => {
      const created = await request.post(`/api/tables/${table}/records`, {
        data: { ...fields, scan: { name: 'scan.pdf', content: bytes.toString('base64') } },
      })
      expect(created.status(), await created.text()).toBe(201)
      return ((await created.json()) as { readonly scan: { readonly key: string } }).scan.key
    }
    const today = new Date().toISOString().slice(0, 10)
    const kept = await file(
      'bills',
      { supplier: 'Pépinière Aubrac', received_on: today },
      BILL_SCAN
    )
    const over = await file(
      'bills',
      { supplier: 'Terreaux du Lot', received_on: '2009-04-02' },
      Buffer.from('%PDF-1.7 bill of Terreaux du Lot', 'utf8')
    )
    const note = await file('notes', { title: 'Holiday dates' }, PASSPORT_SCAN)

    // AND (control): the three scans are hers
    for (const key of [kept, over, note]) {
      expect((await catalogRow(executeQuery, dialect, key))?.uploaded_by_id).toBe(miaId)
    }

    // WHEN: Mia's account is erased
    await eraseCaseDeskMia({ request, executeQuery, signIn, dialect, miaId })

    // THEN: the bill the company must keep is still there, without her name
    const bills = await executeQuery('SELECT supplier, filed_by FROM bills')
    expect(bills.rows).toEqual([{ supplier: 'Pépinière Aubrac', filed_by: null }])

    // AND: its scan is still read, byte for byte, and names nobody
    const read = await request.get(`/api/buckets/system/files/${kept}`)
    expect(read.status()).toBe(200)
    expect(Buffer.from(await read.body())).toEqual(BILL_SCAN)
    expect((await catalogRow(executeQuery, dialect, kept))?.uploaded_by_id).toBeNull()

    // AND: the bill whose years are over and the note are gone, with their scans
    const notes = await executeQuery('SELECT count(*) AS n FROM notes')
    expect(count(notes.rows[0]?.['n'])).toBe(0)
    const scans = await executeQuery(`SELECT key FROM ${s.sys('file_storage_metadata')}`)
    expect(scans.rows.map((row) => row['key'])).toEqual([kept])
  } finally {
    if (localDir !== undefined) await rm(localDir, { recursive: true, force: true })
  }
}

eachDialect(
  'US-ACCOUNT-ERASURE-FILES what erasure removes from storage',
  (dialect: DatabaseDialect) => {
    const localDirs: string[] = []

    test.afterAll(async () => {
      await Promise.all(localDirs.map((dir) => rm(dir, { recursive: true, force: true })))
    })

    test(
      'API-ACCOUNT-DELETE-025: a file uploaded through the API is catalogued against its uploader, and erasure removes the catalog row with its stored bytes',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        executeQuery,
        signIn,
      }) => {
        // GIVEN: the case desk, and Mia uploading a scan through the built-in
        // `system` bucket — the road every attachment takes when its field
        // names no bucket. The upload goes through the real route, so the census predicate is
        // tested against what the platform actually writes.
        const localDir = await bootCaseDesk(startServerWithSchema, dialect)
        if (localDir !== undefined) localDirs.push(localDir)
        const { miaId } = await caseDeskPeople({
          createAuthenticatedAdmin,
          createAuthenticatedUser,
        })
        const upload = await request.post('/api/buckets/system/files', {
          multipart: {
            file: { name: 'passport-scan.pdf', mimeType: 'application/pdf', buffer: PASSPORT_SCAN },
          },
        })
        expect(upload.status()).toBe(201)
        const { key } = (await upload.json()) as { readonly key: string }

        // AND (control): the catalog row names Mia as its uploader and the
        // bytes are at rest
        const metadataId = await expectStoredBy({
          request,
          executeQuery,
          dialect,
          localDir,
          bucket: 'system',
          key,
          uploaderId: miaId,
          bytes: PASSPORT_SCAN,
        })

        // WHEN: Mia's account is erased
        await eraseCaseDeskMia({ request, executeQuery, signIn, dialect, miaId })

        // THEN: the catalog row, its bytes and the object behind the route are gone
        await expectErased({
          request,
          executeQuery,
          dialect,
          localDir,
          bucket: 'system',
          key,
          metadataId,
        })
      }
    )

    test(
      'API-ACCOUNT-DELETE-041: erasure removes a file the erased person uploaded to a bucket through the upload route, its catalog row and its bytes, on every storage provider',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        executeQuery,
        signIn,
      }) => {
        // GIVEN: the case desk, and Mia filing her passport scan into the
        // declared `case-files` bucket through the upload route
        const localDir = await bootCaseDesk(startServerWithSchema, dialect)
        if (localDir !== undefined) localDirs.push(localDir)
        const { miaId } = await caseDeskPeople({
          createAuthenticatedAdmin,
          createAuthenticatedUser,
        })
        const key = await fileThroughRoute(request, 'passport-scan.pdf', PASSPORT_SCAN)

        // AND (control): the object is hers, at rest, and readable by the operator
        await signIn({ email: 'desk-operator@case.example', password: 'DeletePassword123!' })
        const metadataId = await expectStoredBy({
          request,
          executeQuery,
          dialect,
          localDir,
          bucket: 'case-files',
          key,
          uploaderId: miaId,
          bytes: PASSPORT_SCAN,
        })

        // WHEN: Mia's account is erased
        await eraseCaseDeskMia({ request, executeQuery, signIn, dialect, miaId })

        // THEN: nothing of the scan remains — no catalog row, no bytes on
        // disk or in the database, and the operator's read answers 404
        await expectErased({
          request,
          executeQuery,
          dialect,
          localDir,
          bucket: 'case-files',
          key,
          metadataId,
        })
      }
    )

    test(
      'API-ACCOUNT-DELETE-042: erasure removes a file the erased person stored through a signed upload URL she minted, its catalog row and its bytes',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        executeQuery,
        signIn,
      }) => {
        // GIVEN: the case desk, whose `case-files` bucket lets any signed-in
        // person mint an upload URL, and Mia minting one for her scan
        const localDir = await bootCaseDesk(startServerWithSchema, dialect)
        if (localDir !== undefined) localDirs.push(localDir)
        const { miaId } = await caseDeskPeople({
          createAuthenticatedAdmin,
          createAuthenticatedUser,
        })
        const key = 'intake/mia-laurent/passport-scan.pdf'
        const signed = await request.post('/api/buckets/case-files/sign', {
          data: { path: key, operation: 'upload', contentType: 'application/pdf' },
        })
        expect(signed.status()).toBe(200)
        const { signedUrl } = (await signed.json()) as { readonly signedUrl: string }

        // AND: the bytes travel on the signed URL alone — the PUT carries no
        // session, so the object can only be hers if the URL says so
        const put = await request.put(signedUrl, {
          data: PASSPORT_SCAN,
          headers: { 'Content-Type': 'application/pdf' },
        })
        expect(put.status()).toBe(200)

        // AND (control): the object is attributed to the person who signed
        await signIn({ email: 'desk-operator@case.example', password: 'DeletePassword123!' })
        const metadataId = await expectStoredBy({
          request,
          executeQuery,
          dialect,
          localDir,
          bucket: 'case-files',
          key,
          uploaderId: miaId,
          bytes: PASSPORT_SCAN,
        })

        // WHEN: Mia's account is erased
        await eraseCaseDeskMia({ request, executeQuery, signIn, dialect, miaId })

        // THEN: the scan is gone from the catalog, from storage and from the route
        await expectErased({
          request,
          executeQuery,
          dialect,
          localDir,
          bucket: 'case-files',
          key,
          metadataId,
        })
      }
    )

    test(
      'API-ACCOUNT-DELETE-043: erasure removes a file the erased person attached inline to a record she wrote, with the record, its catalog row and its bytes',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        executeQuery,
        signIn,
      }) => {
        // GIVEN: the case desk, and Mia filing a case document whose scan she
        // attaches inline, as base64 content in the record write
        const localDir = await bootCaseDesk(startServerWithSchema, dialect)
        if (localDir !== undefined) localDirs.push(localDir)
        const { miaId } = await caseDeskPeople({
          createAuthenticatedAdmin,
          createAuthenticatedUser,
        })
        const created = await request.post('/api/tables/case_documents/records', {
          data: {
            title: 'Identity check',
            scan: { name: 'passport-scan.pdf', content: PASSPORT_SCAN.toString('base64') },
          },
        })
        expect(created.status()).toBe(201)
        const key = ((await created.json()) as { readonly scan: { readonly key: string } }).scan.key
        expect(typeof key).toBe('string')

        // AND (control): the stored scan is hers
        await signIn({ email: 'desk-operator@case.example', password: 'DeletePassword123!' })
        const metadataId = await expectStoredBy({
          request,
          executeQuery,
          dialect,
          localDir,
          bucket: 'system',
          key,
          uploaderId: miaId,
          bytes: PASSPORT_SCAN,
        })

        // WHEN: Mia's account is erased
        await eraseCaseDeskMia({ request, executeQuery, signIn, dialect, miaId })

        // THEN: her record is gone, as her authored content always was…
        const records = await executeQuery(`SELECT count(*) AS n FROM case_documents`)
        expect(count(records.rows[0]?.['n'])).toBe(0)

        // …AND the scan it carried is gone with it, bytes included
        await expectErased({
          request,
          executeQuery,
          dialect,
          localDir,
          bucket: 'system',
          key,
          metadataId,
        })
      }
    )

    // Records a table keeps by law, in an app serving one company (`-113`, DEC-2144).
    test(
      'API-ACCOUNT-DELETE-113: erasure leaves the records a table keeps by law, with the files she attached, takes her name off them, and deletes hers whose years are over',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        executeQuery,
        signIn,
      }) => {
        // GIVEN: a company whose bills are kept ten years, and Mia, who filed this month's bill,
        // one whose ten years are over and a note, each with a scan
        // WHEN: her account is erased
        // THEN: the bill of this month stays with its scan and without her name, and the other two are gone
        await expectRecordsKeptByLawStay(
          {
            request,
            startServerWithSchema,
            createAuthenticatedAdmin,
            createAuthenticatedUser,
            executeQuery,
            signIn,
          },
          dialect
        )
      }
    )

    test(
      'API-ACCOUNT-DELETE-044: erasure leaves the file another person uploaded to the same bucket, still attributed to her and still readable byte for byte',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        executeQuery,
        signIn,
      }) => {
        // GIVEN: the case desk, with Inès's lease and Mia's scan side by side
        // in the `case-files` bucket
        const localDir = await bootCaseDesk(startServerWithSchema, dialect)
        if (localDir !== undefined) localDirs.push(localDir)
        const { inesId, miaId } = await caseDeskPeople({
          createAuthenticatedAdmin,
          createAuthenticatedUser,
        })
        const scanKey = await fileThroughRoute(request, 'passport-scan.pdf', PASSPORT_SCAN)
        await signIn({ email: 'ines@case.example', password: 'DeletePassword123!' })
        const leaseKey = await fileThroughRoute(request, 'lease-flat-4b.pdf', BYSTANDER_LEASE)

        // AND (control): each object is catalogued against its own uploader
        await signIn({ email: 'desk-operator@case.example', password: 'DeletePassword123!' })
        const scanId = await expectStoredBy({
          request,
          executeQuery,
          dialect,
          localDir,
          bucket: 'case-files',
          key: scanKey,
          uploaderId: miaId,
          bytes: PASSPORT_SCAN,
        })
        await expectStoredBy({
          request,
          executeQuery,
          dialect,
          localDir,
          bucket: 'case-files',
          key: leaseKey,
          uploaderId: inesId,
          bytes: BYSTANDER_LEASE,
        })

        // WHEN: Mia's account is erased
        await eraseCaseDeskMia({ request, executeQuery, signIn, dialect, miaId })

        // THEN: erasure did reach storage — Mia's scan is gone…
        await expectErased({
          request,
          executeQuery,
          dialect,
          localDir,
          bucket: 'case-files',
          key: scanKey,
          metadataId: scanId,
        })

        // …AND it stopped there: Inès's lease is still hers, at rest, and
        // served byte for byte
        await expectStoredBy({
          request,
          executeQuery,
          dialect,
          localDir,
          bucket: 'case-files',
          key: leaseKey,
          uploaderId: inesId,
          bytes: BYSTANDER_LEASE,
        })
      }
    )

    test(
      'API-ACCOUNT-DELETE-045: erasure removes a file the erased person sent through a form while signed in, its catalog row and its bytes',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        executeQuery,
        signIn,
      }) => {
        // GIVEN: the case desk, and Mia sending her passport scan through the
        // intake form while signed in — a form that files no record, so no
        // record she wrote can carry the file away with it
        const localDir = await bootCaseDesk(startServerWithSchema, dialect)
        if (localDir !== undefined) localDirs.push(localDir)
        const { miaId } = await caseDeskPeople({
          createAuthenticatedAdmin,
          createAuthenticatedUser,
        })
        const sent = await request.post('/api/forms/case-intake/submissions', {
          multipart: {
            title: 'Passport',
            scan: { name: 'passport-scan.pdf', mimeType: 'application/pdf', buffer: PASSPORT_SCAN },
          },
        })
        expect(sent.status()).toBe(201)
        const key = await intakeScanKey(executeQuery, dialect)

        // AND (control): the object is hers, at rest, and readable by the operator
        await signIn({ email: 'desk-operator@case.example', password: 'DeletePassword123!' })
        const metadataId = await expectStoredBy({
          request,
          executeQuery,
          dialect,
          localDir,
          bucket: 'case-files',
          key,
          uploaderId: miaId,
          bytes: PASSPORT_SCAN,
        })

        // WHEN: Mia's account is erased
        await eraseCaseDeskMia({ request, executeQuery, signIn, dialect, miaId })

        // THEN: nothing of the scan remains — no catalog row, no bytes, and
        // the operator's read answers 404
        await expectErased({
          request,
          executeQuery,
          dialect,
          localDir,
          bucket: 'case-files',
          key,
          metadataId,
        })
      }
    )

    test(
      'API-ACCOUNT-DELETE-051: under the full analytics profile, erasure hard-deletes the form-submission events of the erased person’s submissions, and another person’s event stays',
      { tag: ['@spec', '@domain:api'] },
      async ({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedUser,
        executeQuery,
        signIn,
      }) => {
        const s = sqlFor(dialect)
        interface SubmissionEvent {
          readonly submissionId: string | undefined
          readonly visitorHash: string
        }
        /** Every form-submission event, with the submission id it carries. */
        const submissionEvents = async (): Promise<readonly SubmissionEvent[]> => {
          const rows = await executeQuery(
            `SELECT visitor_hash, properties FROM ${s.sys('analytics_events')} WHERE event_type = 'form_submission'`
          )
          return rows.rows.map((row) => {
            const raw = row['properties']
            const properties = (typeof raw === 'string' ? JSON.parse(raw) : raw) as {
              readonly submissionId?: string
            }
            return {
              submissionId: properties.submissionId,
              visitorHash: String(row['visitor_hash']),
            }
          })
        }
        /** The ledger id of the one submission `userId` sent. */
        const submissionOf = async (userId: string): Promise<string> => {
          const rows = await executeQuery(
            `SELECT id FROM ${s.sys('form_submissions')} WHERE submitter_user_id = ${lit(userId)}`
          )
          expect(rows.rows).toHaveLength(1)
          return String(rows.rows[0]?.['id'])
        }

        // GIVEN: the case desk on the full analytics profile, which stores the
        // submission id and a server-computed identifier on each event
        await startServerWithSchema(
          {
            ...caseDeskApp,
            name: 'case-desk-analytics',
            analytics: { profile: 'full' as const },
            forms: [
              {
                id: 1,
                name: 'callback-request',
                title: 'Ask for a call back',
                submitTo: { storeSubmission: true },
                fields: [
                  { kind: 'standalone' as const, name: 'phone', inputType: 'short-text' as const },
                ],
              },
            ],
          } as never,
          { databaseEngine: dialect, useStorage: false }
        )
        const { inesId, miaId } = await caseDeskPeople({
          createAuthenticatedAdmin,
          createAuthenticatedUser,
        })

        // AND: Mia, then Inès, each send the form while signed in
        const fromMia = await request.post('/api/forms/callback-request/submissions', {
          data: { phone: '+33 6 39 98 56 78' },
        })
        expect(fromMia.status()).toBe(201)
        await signIn({ email: 'ines@case.example', password: 'DeletePassword123!' })
        const fromInes = await request.post('/api/forms/callback-request/submissions', {
          data: { phone: '+33 6 39 98 54 32' },
        })
        expect(fromInes.status()).toBe(201)
        const miaSubmission = await submissionOf(miaId)
        const inesSubmission = await submissionOf(inesId)

        // AND (control): each submission has its event, carrying its id and an
        // identifier — without it the absences below could pass on a profile
        // that never stored either
        await expect
          .poll(async () => (await submissionEvents()).map((event) => event.submissionId).sort())
          .toEqual([miaSubmission, inesSubmission].sort())
        for (const event of await submissionEvents()) {
          expect(event.visitorHash).toMatch(/^[0-9a-f]{64}$/)
        }

        // WHEN: Mia's account is erased
        await eraseCaseDeskMia({ request, executeQuery, signIn, dialect, miaId })

        // THEN: no event carries her submission any more: the row is gone,
        // with the identifier it held, rather than kept with the id blanked
        const left = await submissionEvents()
        expect(left.map((event) => event.submissionId)).not.toContain(miaSubmission)
        expect(left).toHaveLength(1)

        // AND: Inès's event is untouched
        expect(left[0]?.submissionId).toBe(inesSubmission)
      }
    )
  }
)

test.describe('US-ACCOUNT-ERASURE-FILES what erasure owes the store after a refused delete', () => {
  // The bytes outlive their catalog row only where they are not in the
  // database: on Postgres the specs keep them in `file_storage_bytea`, which
  // goes with the row, so there is nothing a refused delete could leave. This
  // criterion runs on the local filesystem, booted on SQLite.
  const localDirs: string[] = []

  test.afterAll(async () => {
    await Promise.all(localDirs.map((dir) => rm(dir, { recursive: true, force: true })))
  })

  test(
    'API-ACCOUNT-DELETE-052: a file whose bytes the store refused to delete during an erasure is deleted by the next erasure sweep once the store accepts, and nothing of it stays at rest',
    { tag: ['@spec', '@domain:api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      executeQuery,
      signIn,
    }) => {
      // GIVEN: the case desk on the local filesystem, and Mia filing her
      // passport scan into the `case-files` bucket through the upload route
      const localDir = await bootCaseDesk(startServerWithSchema, 'sqlite')
      expect(localDir, 'SQLite stores the bytes on the local filesystem').toBeDefined()
      localDirs.push(localDir!)
      const { miaId } = await caseDeskPeople({ createAuthenticatedAdmin, createAuthenticatedUser })
      const key = await fileThroughRoute(request, 'passport-scan.pdf', PASSPORT_SCAN)

      // AND (control): the object is hers, at rest, and readable by the operator
      await signIn({ email: 'desk-operator@case.example', password: 'DeletePassword123!' })
      const metadataId = await expectStoredBy({
        request,
        executeQuery,
        dialect: 'sqlite',
        localDir,
        bucket: 'case-files',
        key,
        uploaderId: miaId,
        bytes: PASSPORT_SCAN,
      })

      // AND: the store refuses to delete the scan's bytes
      const liftFault = await refuseByteDelete(localDir!, key)

      // WHEN: Mia's account is erased while the store refuses
      await eraseCaseDeskMia({ request, executeQuery, signIn, dialect: 'sqlite', miaId })

      // THEN (control): the erasure itself committed — her catalog row is
      // gone — and the refused delete really did leave the bytes behind
      // once the store is healthy again, so the absence below is the work
      // of the retry and not of the first attempt
      expect(await catalogRow(executeQuery, 'sqlite', key)).toBeUndefined()
      expect(existsSync(join(localDir!, key, 'blocks-the-delete'))).toBe(true)
      await liftFault()
      expect(existsSync(join(localDir!, key))).toBe(true)

      // WHEN: the next erasure sweep runs, with no account due
      const swept = await request.post('/api/account/purge-due', {
        headers: purgeTriggerHeaders,
      })
      expect(swept.status()).toBe(200)

      // THEN: the owed delete was retried: no catalog row, no bytes on
      // disk, and the operator's read answers 404
      await expectErased({
        request,
        executeQuery,
        dialect: 'sqlite',
        localDir,
        bucket: 'case-files',
        key,
        metadataId,
      })
    }
  )

  test(
    'API-ACCOUNT-DELETE-053: a delete owed on one store stays owed while the server runs on another, and is carried out once the first store is configured again',
    { tag: ['@spec', '@domain:api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      executeQuery,
      signIn,
    }) => {
      const s = sqlFor('sqlite')
      const owedEntries = async (key: string) =>
        (
          await executeQuery(
            `SELECT key FROM ${s.sys('owed_object_deletes')} WHERE key = ${lit(key)}`
          )
        ).rows.length
      /** The same app on the same database, its files under `directory`. */
      const rebootOn = (directory: string) =>
        startServerWithSchema(caseDeskApp as never, {
          databaseEngine: 'sqlite',
          useStorage: false,
          env: { STORAGE_PROVIDER: 'local', STORAGE_LOCAL_DIRECTORY: directory },
        })

      // GIVEN: the case desk on its first upload directory, and Mia filing her
      // passport scan into the `case-files` bucket
      const firstDir = await bootCaseDesk(startServerWithSchema, 'sqlite')
      expect(firstDir, 'SQLite stores the bytes on the local filesystem').toBeDefined()
      localDirs.push(firstDir!)
      const { miaId } = await caseDeskPeople({ createAuthenticatedAdmin, createAuthenticatedUser })
      const key = await fileThroughRoute(request, 'passport-scan.pdf', PASSPORT_SCAN)
      await signIn({ email: 'desk-operator@case.example', password: 'DeletePassword123!' })
      const metadataId = await expectStoredBy({
        request,
        executeQuery,
        dialect: 'sqlite',
        localDir: firstDir,
        bucket: 'case-files',
        key,
        uploaderId: miaId,
        bytes: PASSPORT_SCAN,
      })

      // AND: Mia is erased while the first directory refuses the delete, so
      // the scan's bytes are owed a delete there
      const liftFault = await refuseByteDelete(firstDir!, key)
      await eraseCaseDeskMia({ request, executeQuery, signIn, dialect: 'sqlite', miaId })
      await liftFault()
      expect(await catalogRow(executeQuery, 'sqlite', key)).toBeUndefined()
      expect(existsSync(join(firstDir!, key))).toBe(true)
      expect(await owedEntries(key)).toBe(1)

      // WHEN: the operator moves the server to another upload directory, on
      // the same database, and an erasure sweep runs there
      const otherDir = await mkdtemp(join(tmpdir(), 'sovrium-erasure-uploads-moved-'))
      localDirs.push(otherDir)
      await rebootOn(otherDir)
      const sweptElsewhere = await request.post('/api/account/purge-due', {
        headers: purgeTriggerHeaders,
      })
      expect(sweptElsewhere.status()).toBe(200)

      // THEN: the other store found nothing at the key, and that did not
      // settle the debt: it is still owed, and the bytes are still on the
      // first directory
      expect(await owedEntries(key)).toBe(1)
      expect(existsSync(join(firstDir!, key))).toBe(true)

      // WHEN: the first directory is configured again and a sweep runs
      await rebootOn(firstDir!)
      const sweptHome = await request.post('/api/account/purge-due', {
        headers: purgeTriggerHeaders,
      })
      expect(sweptHome.status()).toBe(200)

      // THEN: the debt is carried out on the store it was owed on: no
      // catalog row, no bytes on disk, no entry left, and the read answers 404
      await signIn({ email: 'desk-operator@case.example', password: 'DeletePassword123!' })
      await expectErased({
        request,
        executeQuery,
        dialect: 'sqlite',
        localDir: firstDir,
        bucket: 'case-files',
        key,
        metadataId,
      })
      expect(await owedEntries(key)).toBe(0)
    }
  )

  test(
    'API-ACCOUNT-DELETE-054: a file erased after the server moved to another upload directory is owed a delete on the directory it was written to, and is deleted once that directory is configured again',
    { tag: ['@spec', '@domain:api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      executeQuery,
      signIn,
    }) => {
      const s = sqlFor('sqlite')
      const debtsOf = async (key: string) =>
        (
          await executeQuery(
            `SELECT store FROM ${s.sys('owed_object_deletes')} WHERE key = ${lit(key)}`
          )
        ).rows.map((row) => row['store'])
      const rebootOn = (directory: string) =>
        startServerWithSchema(caseDeskApp as never, {
          databaseEngine: 'sqlite',
          useStorage: false,
          env: { STORAGE_PROVIDER: 'local', STORAGE_LOCAL_DIRECTORY: directory },
        })

      // GIVEN: the case desk on its first upload directory, and Mia filing her
      // passport scan into the `case-files` bucket
      const firstDir = await bootCaseDesk(startServerWithSchema, 'sqlite')
      expect(firstDir, 'SQLite stores the bytes on the local filesystem').toBeDefined()
      localDirs.push(firstDir!)
      const { miaId } = await caseDeskPeople({ createAuthenticatedAdmin, createAuthenticatedUser })
      const key = await fileThroughRoute(request, 'passport-scan.pdf', PASSPORT_SCAN)
      await signIn({ email: 'desk-operator@case.example', password: 'DeletePassword123!' })
      const metadataId = await expectStoredBy({
        request,
        executeQuery,
        dialect: 'sqlite',
        localDir: firstDir,
        bucket: 'case-files',
        key,
        uploaderId: miaId,
        bytes: PASSPORT_SCAN,
      })

      // AND: the operator moves the server to another upload directory, on
      // the same database, without moving the files
      const otherDir = await mkdtemp(join(tmpdir(), 'sovrium-erasure-uploads-after-move-'))
      localDirs.push(otherDir)
      await rebootOn(otherDir)

      // WHEN: Mia's account is erased on the moved server
      await eraseCaseDeskMia({ request, executeQuery, signIn, dialect: 'sqlite', miaId })

      // THEN: her catalog row is gone, her scan's bytes are still on the first
      // directory, and their delete is owed on that directory, by name
      expect(await catalogRow(executeQuery, 'sqlite', key)).toBeUndefined()
      expect(existsSync(join(firstDir!, key))).toBe(true)
      expect(await debtsOf(key)).toEqual([localStoreOf(firstDir!)])

      // WHEN: the first directory is configured again and a sweep runs
      await rebootOn(firstDir!)
      const swept = await request.post('/api/account/purge-due', {
        headers: purgeTriggerHeaders,
      })
      expect(swept.status()).toBe(200)

      // THEN: nothing of the scan stays at rest, and nothing is owed any more
      await signIn({ email: 'desk-operator@case.example', password: 'DeletePassword123!' })
      await expectErased({
        request,
        executeQuery,
        dialect: 'sqlite',
        localDir: firstDir,
        bucket: 'case-files',
        key,
        metadataId,
      })
      expect(await debtsOf(key)).toEqual([])
    }
  )

  test(
    'API-ACCOUNT-DELETE-055: a file erased after the server moved from an object store to the local disk is owed a delete on that object store, by its host and bucket and never a credential, and is deleted once the object store is configured again',
    { tag: ['@spec', '@domain:api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      executeQuery,
      signIn,
      storage,
    }) => {
      const s = sqlFor('sqlite')
      const debtsOf = async (key: string) =>
        (
          await executeQuery(
            `SELECT store FROM ${s.sys('owed_object_deletes')} WHERE key = ${lit(key)}`
          )
        ).rows.map((row) => row['store'])
      const objectStore = storage.getEnv()
      const bucketIdentity = `s3:${new URL(objectStore.STORAGE_S3_ENDPOINT).host}/${objectStore.STORAGE_S3_BUCKET}`

      // GIVEN: the case desk on SQLite with its files in the suite's object
      // store, and Mia filing her passport scan there
      await startServerWithSchema(caseDeskApp as never, { databaseEngine: 'sqlite' })
      const { miaId } = await caseDeskPeople({ createAuthenticatedAdmin, createAuthenticatedUser })
      const key = await fileThroughRoute(request, 'passport-scan.pdf', PASSPORT_SCAN)
      await storage.assertFileExists(key)

      // AND: the operator switches the server to the local disk, on the same
      // database, without moving the files
      const localDir = await mkdtemp(join(tmpdir(), 'sovrium-erasure-uploads-after-provider-'))
      localDirs.push(localDir)
      await startServerWithSchema(caseDeskApp as never, {
        databaseEngine: 'sqlite',
        useStorage: false,
        env: { STORAGE_PROVIDER: 'local', STORAGE_LOCAL_DIRECTORY: localDir },
      })

      // WHEN: Mia's account is erased on the local-disk server
      await eraseCaseDeskMia({ request, executeQuery, signIn, dialect: 'sqlite', miaId })

      // THEN: her catalog row is gone, her scan is still in the bucket, and its
      // delete is owed on that bucket by its host and name, which carry no
      // access key and no secret
      expect(await catalogRow(executeQuery, 'sqlite', key)).toBeUndefined()
      await storage.assertFileExists(key)
      const debts = await debtsOf(key)
      expect(debts).toEqual([bucketIdentity])
      expect(JSON.stringify(debts)).not.toContain(objectStore.STORAGE_S3_ACCESS_KEY_ID)
      expect(JSON.stringify(debts)).not.toContain(objectStore.STORAGE_S3_SECRET_ACCESS_KEY)

      // WHEN: the object store is configured again and a sweep runs
      await startServerWithSchema(caseDeskApp as never, { databaseEngine: 'sqlite' })
      const swept = await request.post('/api/account/purge-due', {
        headers: purgeTriggerHeaders,
      })
      expect(swept.status()).toBe(200)

      // THEN: the scan is gone from the bucket and nothing is owed any more
      await storage.assertFileNotExists(key)
      expect(await debtsOf(key)).toEqual([])
    }
  )

  test(
    'API-ACCOUNT-DELETE-056: a file erased after its upload folder was moved, with its files, to another path is deleted from the folder where it now lives, and nothing is owed elsewhere',
    { tag: ['@spec', '@domain:api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      executeQuery,
      signIn,
    }) => {
      const s = sqlFor('sqlite')
      const debtsOf = async (key: string) =>
        (
          await executeQuery(
            `SELECT store FROM ${s.sys('owed_object_deletes')} WHERE key = ${lit(key)}`
          )
        ).rows.map((row) => row['store'])

      // GIVEN: the case desk on its upload folder, and Mia filing her passport
      // scan into the `case-files` bucket
      const firstDir = await bootCaseDesk(startServerWithSchema, 'sqlite')
      expect(firstDir, 'SQLite stores the bytes on the local filesystem').toBeDefined()
      const { miaId } = await caseDeskPeople({ createAuthenticatedAdmin, createAuthenticatedUser })
      const key = await fileThroughRoute(request, 'passport-scan.pdf', PASSPORT_SCAN)
      await signIn({ email: 'desk-operator@case.example', password: 'DeletePassword123!' })
      const metadataId = await expectStoredBy({
        request,
        executeQuery,
        dialect: 'sqlite',
        localDir: firstDir,
        bucket: 'case-files',
        key,
        uploaderId: miaId,
        bytes: PASSPORT_SCAN,
      })

      // AND: the operator moves the folder, files included, to a new disk
      // (`mv`), and restarts the server on the new path, same database
      const movedDir = join(
        await mkdtemp(join(tmpdir(), 'sovrium-erasure-new-disk-')),
        basename(firstDir!)
      )
      localDirs.push(firstDir!, movedDir)
      await rename(firstDir!, movedDir)
      expect(existsSync(join(movedDir, key))).toBe(true)
      await startServerWithSchema(caseDeskApp as never, {
        databaseEngine: 'sqlite',
        useStorage: false,
        env: { STORAGE_PROVIDER: 'local', STORAGE_LOCAL_DIRECTORY: movedDir },
      })

      // WHEN: Mia's account is erased on the restarted server
      await eraseCaseDeskMia({ request, executeQuery, signIn, dialect: 'sqlite', miaId })

      // THEN: the scan is gone from the folder where it lives now, with its
      // catalog row, the read answers 404, and no delete is owed anywhere
      // (in particular not on the path the folder had before the move)
      await expectErased({
        request,
        executeQuery,
        dialect: 'sqlite',
        localDir: movedDir,
        bucket: 'case-files',
        key,
        metadataId,
      })
      expect(existsSync(join(movedDir, key))).toBe(false)
      expect(await debtsOf(key)).toEqual([])
    }
  )

  test(
    'API-ACCOUNT-DELETE-057: a file erased after its upload folder was copied to a new disk without its hidden store mark is deleted from the copy, which is recognised as the store its files were written to',
    { tag: ['@spec', '@domain:api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      executeQuery,
      signIn,
    }) => {
      const s = sqlFor('sqlite')
      const debtsOf = async (key: string) =>
        (
          await executeQuery(
            `SELECT store FROM ${s.sys('owed_object_deletes')} WHERE key = ${lit(key)}`
          )
        ).rows.map((row) => row['store'])

      // GIVEN: the case desk on its upload folder, and Mia filing her passport
      // scan into the `case-files` bucket
      const firstDir = await bootCaseDesk(startServerWithSchema, 'sqlite')
      expect(firstDir, 'SQLite stores the bytes on the local filesystem').toBeDefined()
      localDirs.push(firstDir!)
      const { miaId } = await caseDeskPeople({ createAuthenticatedAdmin, createAuthenticatedUser })
      const key = await fileThroughRoute(request, 'passport-scan.pdf', PASSPORT_SCAN)
      await signIn({ email: 'desk-operator@case.example', password: 'DeletePassword123!' })
      const metadataId = await expectStoredBy({
        request,
        executeQuery,
        dialect: 'sqlite',
        localDir: firstDir,
        bucket: 'case-files',
        key,
        uploaderId: miaId,
        bytes: PASSPORT_SCAN,
      })

      // AND: the operator copies the visible files to a new disk, the way
      // `cp -r uploads/* new-disk/` does, leaving every hidden file behind,
      // removes the old folder, and restarts the server on the copy
      const copyDir = await mkdtemp(join(tmpdir(), 'sovrium-erasure-copied-disk-'))
      localDirs.push(copyDir)
      await cp(firstDir!, copyDir, {
        recursive: true,
        filter: (source) => source === firstDir || !basename(source).startsWith('.'),
      })
      await rm(firstDir!, { recursive: true, force: true })
      expect(existsSync(join(copyDir, key))).toBe(true)
      expect(existsSync(join(copyDir, '.sovrium-store'))).toBe(false)
      await startServerWithSchema(caseDeskApp as never, {
        databaseEngine: 'sqlite',
        useStorage: false,
        env: { STORAGE_PROVIDER: 'local', STORAGE_LOCAL_DIRECTORY: copyDir },
      })

      // WHEN: Mia's account is erased on the restarted server
      await eraseCaseDeskMia({ request, executeQuery, signIn, dialect: 'sqlite', miaId })

      // THEN: the copy is the store the scan was written to: the scan is gone
      // from it with its catalog row, the read answers 404, and no delete is
      // owed on the store the old folder was
      await expectErased({
        request,
        executeQuery,
        dialect: 'sqlite',
        localDir: copyDir,
        bucket: 'case-files',
        key,
        metadataId,
      })
      expect(existsSync(join(copyDir, key))).toBe(false)
      expect(await debtsOf(key)).toEqual([])
    }
  )

  test(
    'API-ACCOUNT-DELETE-059: a delete owed for an upload whose answer timed out waits ten minutes before the next sweep carries it out, so the abandoned request cannot land after it; a delete owed with no wait is carried out by that same sweep',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      const s = sqlFor('sqlite')
      const owedEntries = async (key: string) =>
        (
          await executeQuery(
            `SELECT key FROM ${s.sys('owed_object_deletes')} WHERE key = ${lit(key)}`
          )
        ).rows.length

      // GIVEN: the case desk on its local upload directory
      const localDir = await bootCaseDesk(startServerWithSchema, 'sqlite')
      expect(localDir, 'SQLite stores the bytes on the local filesystem').toBeDefined()
      localDirs.push(localDir!)
      const store = localStoreOf(localDir!)

      // AND: the bytes of Mia's passport scan, which reached the store after
      // its upload had already failed on the deadline: no row describes them,
      // and the upload owed their key a delete that may run only ten minutes
      // after the deadline, which expired a minute ago
      const lateKey = `${crypto.randomUUID()}/passport-scan.pdf`
      await mkdir(join(localDir!, lateKey, '..'), { recursive: true })
      await writeFile(join(localDir!, lateKey), PASSPORT_SCAN)
      const now = Date.now()
      await executeQuery(
        `INSERT INTO ${s.sys('owed_object_deletes')} (store, key, token, created_at, not_before)
         VALUES (${lit(store)}, ${lit(lateKey)}, ${lit(crypto.randomUUID())}, ${String(now - 60_000)}, ${String(now + 9 * 60_000)})`
      )

      // AND (control): the bytes of Inès's old payslip, whose delete the store
      // refused an hour ago, owed with no wait and described by no row either
      const refusedKey = `${crypto.randomUUID()}/payslip-march.pdf`
      await mkdir(join(localDir!, refusedKey, '..'), { recursive: true })
      await writeFile(join(localDir!, refusedKey), PASSPORT_SCAN)
      await executeQuery(
        `INSERT INTO ${s.sys('owed_object_deletes')} (store, key, token, created_at)
         VALUES (${lit(store)}, ${lit(refusedKey)}, ${lit(crypto.randomUUID())}, ${String(now - 3_600_000)})`
      )

      // AND: the bytes of an older upload that also timed out, whose ten
      // minutes are over, described by no row
      const waitedKey = `${crypto.randomUUID()}/proof-of-address.pdf`
      await mkdir(join(localDir!, waitedKey, '..'), { recursive: true })
      await writeFile(join(localDir!, waitedKey), PASSPORT_SCAN)
      await executeQuery(
        `INSERT INTO ${s.sys('owed_object_deletes')} (store, key, token, created_at, not_before)
         VALUES (${lit(store)}, ${lit(waitedKey)}, ${lit(crypto.randomUUID())}, ${String(now - 15 * 60_000)}, ${String(now - 4 * 60_000)})`
      )

      // WHEN: the next erasure sweep runs, with no account due
      const swept = await request.post('/api/account/purge-due', {
        headers: purgeTriggerHeaders,
      })
      expect(swept.status()).toBe(200)

      // THEN (control): the delete owed with no wait was carried out by this
      // sweep, so the sweep did retry this store's owed deletes
      expect(existsSync(join(localDir!, refusedKey))).toBe(false)
      expect(await owedEntries(refusedKey)).toBe(0)

      // AND: the timed-out upload whose wait is over was deleted like any
      // owed delete, since no row describes its key
      expect(existsSync(join(localDir!, waitedKey))).toBe(false)
      expect(await owedEntries(waitedKey)).toBe(0)

      // AND: the delete owed for the timed-out upload was not attempted: its
      // bytes are still on disk and it is still owed, for a later sweep
      expect(existsSync(join(localDir!, lateKey))).toBe(true)
      expect(await owedEntries(lateKey)).toBe(1)
    }
  )
})
