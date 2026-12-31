/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, freshOnFirstBoot } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import {
  CONTRACT_KEY,
  CONTRACT_TEXT,
  MISSING_KEY,
  ROTA_KEY,
  refusalOf,
  seedStaffFiles,
  seenOf,
  staffFileDeskApp,
  startFileDesk,
  type DeskFixtures,
} from './staff-file-desk'
import type { APIRequestContext } from '@playwright/test'

// Stays on the spawned server: an environment variable it sets per boot (office, storage, pause or provider) does not reach the in-process server's module state.

/** What a `file.signUrl` step answers: a URL, or the reason it handed out none. */
interface SignUrlOutput {
  readonly url: string
  readonly operation?: string
  readonly error?: string
}

/**
 * An automation that hands out an upload URL for the key and content type its
 * webhook is given — the shape of "send this supplier a link to drop a file".
 */
const signUploadApp = {
  name: 'signed-upload-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  automations: [
    {
      name: 'sign-upload',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'signUrl',
          type: 'file' as const,
          operator: 'signUrl' as const,
          props: {
            key: '{{trigger.data.key}}',
            operation: 'upload' as const,
            expiresIn: 900,
            contentType: '{{trigger.data.contentType}}',
          },
        },
        respondWithStepOutput('{{steps.signUrl}}'),
      ],
    },
  ],
}

/**
 * The path and query a minted URL points at, whether it is absolute (built from
 * `BASE_URL`) or root-relative, so the spec can send it to the server under test.
 */
const sameOriginTarget = (url: string): { pathname: string; pathAndQuery: string } => {
  const parsed = new URL(url, 'http://sovrium.invalid')
  return { pathname: parsed.pathname, pathAndQuery: `${parsed.pathname}${parsed.search}` }
}

/**
 * A webhook that stores the file it is sent and answers a download link for it
 * lasting `expiresIn` seconds: the shape of "email this client a link to their
 * copy".
 */
const shareAutomation = (name: string, expiresIn: number) => ({
  name,
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    {
      name: 'storeContract',
      type: 'file' as const,
      operator: 'upload' as const,
      props: {
        source: '{{trigger.data.fileData}}',
        path: '{{trigger.data.path}}',
        contentType: 'text/plain',
      },
    },
    {
      name: 'signUrl',
      type: 'file' as const,
      operator: 'signUrl' as const,
      props: { key: '{{steps.storeContract.key}}', operation: 'download' as const, expiresIn },
    },
    respondWithStepOutput('{{steps.signUrl}}'),
  ],
})

/**
 * A contracts desk sharing links of an hour and of a minute. `store-contract`
 * stores a file and answers nothing, so a spec can hold a neighbouring file a
 * tampered link must not reach.
 */
const signDownloadApp = {
  name: 'contracts-desk',
  automations: [
    shareAutomation('share-contract', 3600),
    shareAutomation('share-contract-briefly', 60),
    {
      name: 'store-contract',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'storeContract',
          type: 'file' as const,
          operator: 'upload' as const,
          props: {
            source: '{{trigger.data.fileData}}',
            path: '{{trigger.data.path}}',
            contentType: 'text/plain',
          },
        },
      ],
    },
  ],
}

/** A text file as the data URI the upload step takes. */
const textDataUri = (text: string): string =>
  `data:text/plain;base64,${Buffer.from(text).toString('base64')}`

/** What a download `file.signUrl` step answers. */
interface SignedDownload {
  readonly url: string
  readonly operation?: string
  readonly expiresAt?: string
  readonly error?: string
}

/** Store `text` at `path` and answer a download link for it. */
const shareContract = async (
  request: APIRequestContext,
  path: string,
  text: string,
  automation: 'share-contract' | 'share-contract-briefly' = 'share-contract'
): Promise<SignedDownload> => {
  const response = await request.post(`/api/automations/${automation}/webhook`, {
    data: { fileData: textDataUri(text), path },
  })
  expect(response.status()).toBe(200)
  return ((await response.json()) as { output: SignedDownload }).output
}

/**
 * E2E Tests for File Sign URL Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-FILE-SIGNURL
 */

/**
 * APP-AUTOMATION-ACTION-FILE-SIGNURL-014, as one callable body shared by its @spec test and the
 * regression. `expect`-prefixed so the progress analyser reads the assertions it holds.
 */
const expectTakenUploadLinkRefused = async ({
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
  // GIVEN: the staff office, whose desk signs an upload link for the key its
  // user types; Nadia is a member, who may not read the staff table
  await startServerWithSchema(
    staffFileDeskApp({
      type: 'file',
      operator: 'signUrl',
      props: { key: '{{trigger.data.key}}', operation: 'upload', contentType: 'text/plain' },
    })
  )
  await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
  await seedStaffFiles(storage, executeQuery)
  await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

  // WHEN: she asks for an upload link to the key of Hugo's contract
  const refused = await startFileDesk(request, { key: CONTRACT_KEY })

  // THEN: the step answers Resource not found, and nothing else
  expect(seenOf(refused)).toEqual({
    status: 'completed',
    error: undefined,
    output: { error: 'Resource not found' },
  })

  // AND: Hugo's contract is unchanged
  expect((await storage.getFile(CONTRACT_KEY)).content.toString()).toBe(CONTRACT_TEXT)

  // WHEN (control): she asks for an upload link to a key nothing holds
  const fresh = await startFileDesk(request, { key: 'exports/rota-week-43.txt' })

  // THEN (control): she gets one
  expect(fresh.status).toBe('completed')
  expect(fresh.output?.['url']).toBeDefined()

  // WHEN (admin control): Inès, an admin, asks for an upload link to the same key
  await signIn({ email: 'ines@verdier.example', password: 'Pass123!' })
  const admin = await startFileDesk(request, { key: CONTRACT_KEY })

  // THEN (admin control): she reads why, and gets no link either
  expect(admin.output).toEqual({ error: `a file is already stored at ${CONTRACT_KEY}` })
}

test.describe('US-AUTOMATIONS-ACTIONS-FILE-SIGNURL: Sign URL Action', () => {
  test(
    'APP-AUTOMATION-ACTION-FILE-SIGNURL-001: Generates time-limited download URL',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage: _storage }) => {
      // GIVEN: An automation that uploads a file and generates a signed URL
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'sign-download',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileData}}',
                  path: 'shared/document.pdf',
                  contentType: 'application/pdf',
                },
              },
              {
                name: 'signUrl',
                type: 'file',
                operator: 'signUrl',
                props: {
                  key: '{{steps.upload.key}}',
                  operation: 'download',
                  expiresIn: 3600,
                },
              },
              respondWithStepOutput('{{steps.signUrl}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Generating a signed download URL
      const response = await request.post('/api/automations/sign-download/webhook', {
        data: {
          fileData: 'data:application/pdf;base64,JVBERi0xLjQK',
        },
      })

      // THEN: A time-limited URL is returned
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.url).toBeDefined()
      expect(body.output?.expiresAt).toBeDefined()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-SIGNURL-002: Respects custom expiresIn',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage: _storage }) => {
      // GIVEN: An automation with a short expiration time
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'sign-short-expiry',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileData}}',
                  path: 'temp/short-lived.txt',
                  contentType: 'text/plain',
                },
              },
              {
                name: 'signUrl',
                type: 'file',
                operator: 'signUrl',
                props: {
                  key: '{{steps.upload.key}}',
                  operation: 'download',
                  expiresIn: 300,
                },
              },
              respondWithStepOutput('{{steps.signUrl}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Generating a URL with 5-minute expiry
      const response = await request.post('/api/automations/sign-short-expiry/webhook', {
        data: {
          fileData: 'data:text/plain;base64,c2hvcnQ=',
        },
      })

      // THEN: The URL has an expiration matching the requested duration
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.url).toBeDefined()
      const expiresAt = new Date(body.output?.expiresAt)
      const now = new Date()
      const diffSeconds = (expiresAt.getTime() - now.getTime()) / 1000
      expect(diffSeconds).toBeLessThanOrEqual(300)
      expect(diffSeconds).toBeGreaterThan(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-SIGNURL-003: Upload operation generates upload-capable URL',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage: _storage }) => {
      // GIVEN: An automation that generates a signed upload URL
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'sign-upload',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'signUrl',
                type: 'file',
                operator: 'signUrl',
                props: {
                  key: 'uploads/{{trigger.data.filename}}',
                  operation: 'upload',
                  expiresIn: 1800,
                  contentType: '{{trigger.data.contentType}}',
                },
              },
              respondWithStepOutput('{{steps.signUrl}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Generating a signed upload URL
      const response = await request.post('/api/automations/sign-upload/webhook', {
        data: {
          filename: 'user-upload.png',
          contentType: 'image/png',
        },
      })

      // THEN: An upload-capable signed URL is returned
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.url).toBeDefined()
      expect(body.output?.operation).toBe('upload')
    }
  )

  // ── A signed upload URL is Sovrium's own, so every upload rule applies ────
  //
  // The step mints Sovrium's own signed upload
  // URL into the built-in private `system` bucket, so the `PUT` goes through
  // the same handler a signed upload from `POST /api/buckets/system/sign`
  // does. The URL is compared by path, so an absolute address built from
  // `BASE_URL` and a root-relative one both pass.

  test(
    'APP-AUTOMATION-ACTION-FILE-SIGNURL-004: An upload URL writes a catalogued object into the system bucket, attributed to nobody',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      storage: _storage,
    }) => {
      // GIVEN: an automation that hands out an upload URL for a key it is given
      await startServerWithSchema(signUploadApp)
      await createAuthenticatedAdmin()

      // WHEN: the URL is minted for a fresh key and a supplier PUTs a file to it
      const minted = await request.post('/api/automations/sign-upload/webhook', {
        data: { key: 'inbox/supplier-invoice-0412.txt', contentType: 'text/plain' },
      })
      expect(minted.status()).toBe(200)
      const output = ((await minted.json()) as { output: SignUrlOutput }).output
      expect(output.operation).toBe('upload')
      const target = sameOriginTarget(output.url)
      expect(target.pathname).toBe('/api/buckets/system/signed')

      const invoice = Buffer.from('Invoice 0412 — 3 days of consulting, 2,400 EUR')
      const put = await request.put(target.pathAndQuery, {
        data: invoice,
        headers: { 'Content-Type': 'text/plain' },
      })
      expect(put.status()).toBe(200)

      // THEN: the object is catalogued in the system bucket, with its size and type,
      // and names no uploader — an automation is nobody erasure could reach
      const row = await executeQuery(
        `SELECT bucket, size, mime_type, uploaded_by_id FROM system.file_storage_metadata WHERE key = 'inbox/supplier-invoice-0412.txt'`
      )
      expect(row.rowCount).toBe(1)
      expect(row.bucket).toBe('system')
      expect(row.size).toBe(invoice.length)
      expect(row.mime_type).toBe('text/plain')
      expect(row.uploaded_by_id).toBeNull()

      // AND: the bucket serves exactly the bytes the supplier sent
      const read = await request.get('/api/buckets/system/files/inbox/supplier-invoice-0412.txt')
      expect(read.status()).toBe(200)
      expect(Buffer.from(await read.body()).equals(invoice)).toBe(true)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-SIGNURL-005: Minting an upload URL for a key that already holds an object is refused',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage: _storage }) => {
      // GIVEN: a contract stored in the system bucket through the upload route
      await startServerWithSchema(signUploadApp)
      await createAuthenticatedAdmin()
      const original = Buffer.from('Master services agreement — signed 2026-09-30')
      const uploaded = await request.post('/api/buckets/system/files', {
        multipart: { file: { name: 'msa.txt', mimeType: 'text/plain', buffer: original } },
      })
      expect(uploaded.status()).toBe(201)
      const { key } = (await uploaded.json()) as { key: string }

      // WHEN: the automation is asked for an upload URL on that same key
      const minted = await request.post('/api/automations/sign-upload/webhook', {
        data: { key, contentType: 'text/plain' },
      })

      // THEN: the step hands out no URL and says why
      expect(minted.status()).toBe(200)
      const output = ((await minted.json()) as { output: SignUrlOutput }).output
      expect(output.url).toBeUndefined()
      expect(output.error).toMatch(/already stored/i)

      // AND: the stored contract is untouched
      const read = await request.get(`/api/buckets/system/files/${key}`)
      expect(read.status()).toBe(200)
      expect(Buffer.from(await read.body()).equals(original)).toBe(true)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-SIGNURL-006: A second upload through a URL whose key has since been written is refused and keeps the first file',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage: _storage }) => {
      // GIVEN: two upload URLs minted for the same fresh key, before either is used
      await startServerWithSchema(signUploadApp)
      await createAuthenticatedAdmin()
      const mint = async (): Promise<SignUrlOutput> => {
        const minted = await request.post('/api/automations/sign-upload/webhook', {
          data: { key: 'inbox/timesheet-week-40.txt', contentType: 'text/plain' },
        })
        expect(minted.status()).toBe(200)
        return ((await minted.json()) as { output: SignUrlOutput }).output
      }
      const firstUrl = sameOriginTarget((await mint()).url)
      const secondUrl = sameOriginTarget((await mint()).url)
      expect(firstUrl.pathname).toBe('/api/buckets/system/signed')

      // WHEN: the first URL is used, then the second one
      const first = Buffer.from('Week 40 — 38 hours, approved by the client')
      const firstPut = await request.put(firstUrl.pathAndQuery, {
        data: first,
        headers: { 'Content-Type': 'text/plain' },
      })
      expect(firstPut.status()).toBe(200)
      const secondPut = await request.put(secondUrl.pathAndQuery, {
        data: Buffer.from('Week 40 — 60 hours'),
        headers: { 'Content-Type': 'text/plain' },
      })

      // THEN: the second upload is refused as a conflict
      expect(secondPut.status()).toBe(409)

      // AND: the stored file is still the first one
      const read = await request.get('/api/buckets/system/files/inbox/timesheet-week-40.txt')
      expect(read.status()).toBe(200)
      expect(Buffer.from(await read.body()).equals(first)).toBe(true)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-SIGNURL-007: An upload through the URL obeys the bound content type and the file size limit',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      storage: _storage,
    }) => {
      // GIVEN: a deployment capping stored files at 1 KiB, and an upload URL bound to text/plain
      await startServerWithSchema(signUploadApp, { env: { STORAGE_MAX_FILE_SIZE: '1024' } })
      await createAuthenticatedAdmin()
      const minted = await request.post('/api/automations/sign-upload/webhook', {
        data: { key: 'inbox/delivery-note.txt', contentType: 'text/plain' },
      })
      expect(minted.status()).toBe(200)
      const target = sameOriginTarget(
        ((await minted.json()) as { output: SignUrlOutput }).output.url
      )
      expect(target.pathname).toBe('/api/buckets/system/signed')

      // WHEN: a file larger than the cap is sent
      const tooLarge = await request.put(target.pathAndQuery, {
        data: Buffer.alloc(2048, 'a'),
        headers: { 'Content-Type': 'text/plain' },
      })

      // THEN: it is refused as too large
      expect(tooLarge.status()).toBe(413)

      // WHEN: a file of another type than the one the URL was minted for is sent
      const wrongType = await request.put(target.pathAndQuery, {
        data: Buffer.from('%PDF-1.4 delivery note'),
        headers: { 'Content-Type': 'application/pdf' },
      })

      // THEN: it is refused as a bad request
      expect(wrongType.status()).toBe(400)

      // AND: nothing was stored under the key
      const rows = await executeQuery(
        `SELECT key FROM system.file_storage_metadata WHERE key = 'inbox/delivery-note.txt'`
      )
      expect(rows.rowCount).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-SIGNURL-008: An upload URL works on the database storage provider too',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: an app storing files in its own database (no object store configured)
      await startServerWithSchema(signUploadApp, { useStorage: false })
      await createAuthenticatedAdmin()

      // WHEN: an upload URL is minted and a file is sent through it
      const minted = await request.post('/api/automations/sign-upload/webhook', {
        data: { key: 'inbox/signed-quote.txt', contentType: 'text/plain' },
      })
      expect(minted.status()).toBe(200)
      const output = ((await minted.json()) as { output: SignUrlOutput }).output
      expect(output.error).toBeUndefined()
      const quote = Buffer.from('Quote 2026-118 accepted — signed by the client')
      const put = await request.put(sameOriginTarget(output.url).pathAndQuery, {
        data: quote,
        headers: { 'Content-Type': 'text/plain' },
      })
      expect(put.status()).toBe(200)

      // THEN: the file is catalogued in the system bucket on the database provider
      const row = await executeQuery(
        `SELECT bucket, storage_provider FROM system.file_storage_metadata WHERE key = 'inbox/signed-quote.txt'`
      )
      expect(row.bucket).toBe('system')
      expect(row.storage_provider).toBe('bytea')

      // AND: the bucket serves it back byte for byte
      const read = await request.get('/api/buckets/system/files/inbox/signed-quote.txt')
      expect(read.status()).toBe(200)
      expect(Buffer.from(await read.body()).equals(quote)).toBe(true)
    }
  )

  // ── A download link on every storage provider (APP-AUTOMATION-ACTION-FILE-SIGNURL-009..012)
  //
  // A download link is the app's own signed link, checked by the app when it is followed, so it
  // works on every provider and is refused once tampered with or expired.

  test(
    'APP-AUTOMATION-ACTION-FILE-SIGNURL-009: A download URL works on the local storage provider, and the link serves the stored file',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: the contracts desk storing its files on the local disk
      await startServerWithSchema(signDownloadApp, {
        env: {
          STORAGE_PROVIDER: 'local',
          STORAGE_LOCAL_DIRECTORY: test.info().outputPath('local-store'),
        },
      })

      // WHEN: a contract is stored and a download link is minted for it
      const contract = 'NDA - Atelier Brunel and Sovrium - signed 2026-10-02'
      const signed = await shareContract(request, 'contracts/nda-atelier-brunel.txt', contract)

      // THEN: the step answers a link rather than an error
      expect(signed.error).toBeUndefined()
      expect(signed.operation).toBe('download')

      // AND: following the link, with no session, serves the file byte for byte
      const download = await request.get(sameOriginTarget(signed.url).pathAndQuery)
      expect(download.status()).toBe(200)
      expect(Buffer.from(await download.body()).toString()).toBe(contract)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-SIGNURL-010: A download URL works on the database storage provider, and the link serves the stored file',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: the contracts desk storing its files in its own database
      await startServerWithSchema(signDownloadApp, { useStorage: false })

      // WHEN: a contract is stored and a download link is minted for it
      const contract = 'Service agreement 2026-118 - Maison Verdier - countersigned'
      const signed = await shareContract(request, 'contracts/maison-verdier.txt', contract)

      // THEN: the step answers a link rather than an error
      expect(signed.error).toBeUndefined()
      expect(signed.operation).toBe('download')

      // AND: following the link, with no session, serves the file byte for byte
      const download = await request.get(sameOriginTarget(signed.url).pathAndQuery)
      expect(download.status()).toBe(200)
      expect(Buffer.from(await download.body()).toString()).toBe(contract)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-SIGNURL-011: A download URL whose path, expiry or token is altered is refused and serves nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: the contracts desk on database storage holding two files: the
      // contract a client was sent a link to, and the payroll file beside it
      await startServerWithSchema(signDownloadApp, { useStorage: false })
      const payroll = 'Payroll October 2026 - confidential'
      const stored = await request.post('/api/automations/store-contract/webhook', {
        data: { fileData: textDataUri(payroll), path: 'contracts/payroll-2026-10.txt' },
      })
      expect(stored.status()).toBe(200)
      const contract = 'NDA - Atelier Brunel and Sovrium - signed 2026-10-02'
      const signed = await shareContract(request, 'contracts/nda-atelier-brunel.txt', contract)
      expect(signed.error).toBeUndefined()

      // WHEN (control): the link is followed as minted
      const link = new URL(signed.url, 'http://sovrium.invalid')
      const untouched = await request.get(`${link.pathname}${link.search}`)

      // THEN: it serves the contract
      expect(untouched.status()).toBe(200)
      expect(Buffer.from(await untouched.body()).toString()).toBe(contract)

      /** The link with one query parameter replaced. */
      const altered = (key: string, value: string): string => {
        const copy = new URL(link.toString())
        copy.searchParams.set(key, value)
        return `${copy.pathname}${copy.search}`
      }
      const token = link.searchParams.get('token') ?? ''
      const flipped = `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`
      const expires = Number(link.searchParams.get('expires'))

      for (const tampered of [
        altered('path', 'contracts/payroll-2026-10.txt'),
        altered('expires', String(expires + 7 * 24 * 3600 * 1000)),
        altered('token', flipped),
      ]) {
        // WHEN: the altered link is followed
        const response = await request.get(tampered)

        // THEN: it is refused, and neither file is served through it
        expect(response.status(), tampered).toBe(403)
        const text = Buffer.from(await response.body()).toString()
        expect(text).not.toContain(payroll)
        expect(text).not.toContain(contract)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-SIGNURL-012: A download URL is refused once its lifetime has passed',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema }) => {
      // The shortest lifetime a link is held to is 60 seconds, and the app
      // checks the deadline only after the signature, so the one way to reach
      // the refusal is to wait it out.
      test.setTimeout(150_000)

      // GIVEN: the contracts desk on database storage, and a link minted with
      // the shortest lifetime
      await startServerWithSchema(signDownloadApp, { useStorage: false })
      const contract = 'Quote 2026-131 - Studio Lamarre - valid one minute'
      const signed = await shareContract(
        request,
        'contracts/studio-lamarre.txt',
        contract,
        'share-contract-briefly'
      )
      expect(signed.error).toBeUndefined()

      // AND: the deadline it carries is the one it answered, a minute out
      const stamped = Number(
        new URL(signed.url, 'http://sovrium.invalid').searchParams.get('expires')
      )
      expect(new Date(signed.expiresAt ?? '').getTime()).toBe(stamped)
      expect(stamped - Date.now()).toBeGreaterThan(30_000)
      expect(stamped - Date.now()).toBeLessThanOrEqual(60_000)

      // WHEN (control): the link is followed while it is live
      const live = await request.get(sameOriginTarget(signed.url).pathAndQuery)

      // THEN: it serves the file
      expect(live.status()).toBe(200)

      // WHEN: the same link is followed after its deadline
      await new Promise((resolve) => setTimeout(resolve, Math.max(0, stamped - Date.now()) + 2000))
      const expired = await request.get(sameOriginTarget(signed.url).pathAndQuery)

      // THEN: it is refused as expired, and the file is not served
      expect(expired.status()).toBe(403)
      const text = Buffer.from(await expired.body()).toString()
      expect(text).toContain('expired')
      expect(text).not.toContain(contract)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-SIGNURL-013: A run someone started by hand signs no download link to a file a table field stores, by key, and a key nothing holds answers alike',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      storage,
    }) => {
      // GIVEN: the staff office, whose desk signs a download link for the key its
      // user types; Nadia is a member, who may not read the staff table
      await startServerWithSchema(
        staffFileDeskApp({
          type: 'file',
          operator: 'signUrl',
          props: { key: '{{trigger.data.key}}', expiresIn: 600 },
        })
      )
      await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
      await seedStaffFiles(storage, executeQuery)
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

      // WHEN: she asks for a link to Hugo's contract, then to a key nothing holds
      const refused = await startFileDesk(request, { key: CONTRACT_KEY })
      const missing = await startFileDesk(request, { key: MISSING_KEY })

      // THEN: both answer Resource not found, word for word alike, and hand her no link
      expect(refusalOf(refused)).toBe('Resource not found')
      expect(seenOf(missing)).toEqual(seenOf(refused))
      expect(refused.output?.['url']).toBeUndefined()

      // WHEN (control): she asks for a link to this week's rota, in a bucket no field stores into
      const rota = await startFileDesk(request, { key: ROTA_KEY })

      // THEN (control): the link serves the rota
      expect(rota.status).toBe('completed')
      const served = await request.get(String(rota.output?.['url']))
      expect(served.status()).toBe(200)
      expect(await served.text()).toContain('Lundi')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-SIGNURL-014: A run someone started by hand that asks for an upload link to a key a file already holds answers Resource not found and no link, and an admin starter reads why',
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
      // GIVEN: a member's hand-started desk signs an upload link for the key she types
      // WHEN: she asks for a link to the key of Hugo's contract
      // THEN: the step answers Resource not found and no link, and an admin reads why
      await expectTakenUploadLinkRefused({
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

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-FILE-SIGNURL-REGRESSION: user can complete full signUrl workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      storage,
      createAuthenticatedMember,
      signIn,
    }) => {
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'signurl-regression',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileData}}',
                  path: 'signurl-test/file.txt',
                  contentType: 'text/plain',
                },
              },
              {
                name: 'signDownload',
                type: 'file',
                operator: 'signUrl',
                props: {
                  key: '{{steps.upload.key}}',
                  operation: 'download',
                  expiresIn: 3600,
                },
              },
              {
                name: 'signUpload',
                type: 'file',
                operator: 'signUrl',
                props: {
                  key: 'signurl-test/new-upload.txt',
                  operation: 'upload',
                  expiresIn: 300,
                  contentType: 'text/plain',
                },
              },
              respondWithStepOutput('{{steps.signUpload}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // ── Story 1: download and upload links from one automation
      await test.step('APP-AUTOMATION-ACTION-FILE-SIGNURL-001: generates download URL', async () => {
        const response = await request.post('/api/automations/signurl-regression/webhook', {
          data: {
            fileData: 'data:text/plain;base64,c2lnbg==',
          },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.url).toBeDefined()
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-SIGNURL-002: respects custom expiresIn', async () => {
        const response = await request.post('/api/automations/signurl-regression/webhook', {
          data: {
            fileData: 'data:text/plain;base64,c2lnbg==',
          },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.expiresAt).toBeDefined()
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-SIGNURL-003: upload operation returns upload URL', async () => {
        const response = await request.post('/api/automations/signurl-regression/webhook', {
          data: {
            fileData: 'data:text/plain;base64,c2lnbg==',
          },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.operation).toBe('upload')
      })

      // ── Story 2: automation upload links take the catalogued signed-upload road
      {
        const mint = async (key: string): Promise<SignUrlOutput> => {
          const minted = await request.post('/api/automations/sign-upload/webhook', {
            data: { key, contentType: 'text/plain' },
          })
          expect(minted.status()).toBe(200)
          return ((await minted.json()) as { output: SignUrlOutput }).output
        }
        const put = (url: string, body: Buffer, type = 'text/plain') =>
          request.put(sameOriginTarget(url).pathAndQuery, {
            data: body,
            headers: { 'Content-Type': type },
          })

        await test.step('APP-AUTOMATION-ACTION-FILE-SIGNURL-REGRESSION-2: a supplier drops files through automation upload links and every upload rule holds', async () => {
          await startServerWithSchema(signUploadApp, {
            env: { STORAGE_MAX_FILE_SIZE: '1024' },
            freshDatabase: true,
          })
          await createAuthenticatedAdmin()
        })

        await test.step('APP-AUTOMATION-ACTION-FILE-SIGNURL-004: an upload URL writes a catalogued object into the system bucket', async () => {
          const output = await mint('inbox/supplier-invoice-0412.txt')
          expect(sameOriginTarget(output.url).pathname).toBe('/api/buckets/system/signed')
          const invoice = Buffer.from('Invoice 0412 — 3 days of consulting, 2,400 EUR')
          expect((await put(output.url, invoice)).status()).toBe(200)
          const row = await executeQuery(
            `SELECT bucket, size, uploaded_by_id FROM system.file_storage_metadata WHERE key = 'inbox/supplier-invoice-0412.txt'`
          )
          expect(row.bucket).toBe('system')
          expect(row.size).toBe(invoice.length)
          expect(row.uploaded_by_id).toBeNull()
        })

        await test.step('APP-AUTOMATION-ACTION-FILE-SIGNURL-005: minting for a key that holds an object is refused', async () => {
          const output = await mint('inbox/supplier-invoice-0412.txt')
          expect(output.url).toBeUndefined()
          expect(output.error).toMatch(/already stored/i)
        })

        await test.step('APP-AUTOMATION-ACTION-FILE-SIGNURL-006: a second upload to a written key is refused', async () => {
          const firstUrl = (await mint('inbox/timesheet-week-40.txt')).url
          const secondUrl = (await mint('inbox/timesheet-week-40.txt')).url
          const first = Buffer.from('Week 40 — 38 hours, approved by the client')
          expect((await put(firstUrl, first)).status()).toBe(200)
          expect((await put(secondUrl, Buffer.from('Week 40 — 60 hours'))).status()).toBe(409)
          const read = await request.get('/api/buckets/system/files/inbox/timesheet-week-40.txt')
          expect(Buffer.from(await read.body()).equals(first)).toBe(true)
        })

        await test.step('APP-AUTOMATION-ACTION-FILE-SIGNURL-007: the bound type and the size limit hold', async () => {
          const url = (await mint('inbox/delivery-note.txt')).url
          expect((await put(url, Buffer.alloc(2048, 'a'))).status()).toBe(413)
          expect(
            (await put(url, Buffer.from('%PDF-1.4 delivery note'), 'application/pdf')).status()
          ).toBe(400)
        })

        await test.step('APP-AUTOMATION-ACTION-FILE-SIGNURL-008: the database provider issues a working upload URL', async () => {
          await startServerWithSchema(signUploadApp, { useStorage: false, freshDatabase: true })
          await createAuthenticatedAdmin()
          const output = await mint('inbox/signed-quote.txt')
          expect(output.error).toBeUndefined()
          expect((await put(output.url, Buffer.from('Quote 2026-118 accepted'))).status()).toBe(200)
          const row = await executeQuery(
            `SELECT storage_provider FROM system.file_storage_metadata WHERE key = 'inbox/signed-quote.txt'`
          )
          expect(row.storage_provider).toBe('bytea')
        })
      }

      // ── Story 3: download links are the app's own, on every storage provider
      await test.step('APP-AUTOMATION-ACTION-FILE-SIGNURL-010: the database provider issues a working download URL', async () => {
        await startServerWithSchema(signDownloadApp, { useStorage: false, freshDatabase: true })
        const contract = 'Service agreement 2026-118 - Maison Verdier - countersigned'
        const signed = await shareContract(request, 'contracts/maison-verdier.txt', contract)
        expect(signed.error).toBeUndefined()
        expect(signed.operation).toBe('download')
        const download = await request.get(sameOriginTarget(signed.url).pathAndQuery)
        expect(download.status()).toBe(200)
        expect(Buffer.from(await download.body()).toString()).toBe(contract)
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-SIGNURL-011: an altered download URL is refused', async () => {
        const payroll = 'Payroll October 2026 - confidential'
        await request.post('/api/automations/store-contract/webhook', {
          data: { fileData: textDataUri(payroll), path: 'contracts/payroll-2026-10.txt' },
        })
        const signed = await shareContract(request, 'contracts/nda-atelier-brunel.txt', 'NDA')
        const link = new URL(signed.url, 'http://sovrium.invalid')
        const altered = (key: string, value: string): string => {
          const copy = new URL(link.toString())
          copy.searchParams.set(key, value)
          return `${copy.pathname}${copy.search}`
        }
        const expires = Number(link.searchParams.get('expires'))
        for (const tampered of [
          altered('path', 'contracts/payroll-2026-10.txt'),
          altered('expires', String(expires + 7 * 24 * 3600 * 1000)),
        ]) {
          const response = await request.get(tampered)
          // 403 OK: the signed link is the credential and carries no session; a tampered one is refused as -011 pins
          expect(response.status(), tampered).toBe(403)
          expect(Buffer.from(await response.body()).toString()).not.toContain(payroll)
        }
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-SIGNURL-012: a download URL carries the deadline it answered', async () => {
        const signed = await shareContract(
          request,
          'contracts/studio-lamarre.txt',
          'Quote 2026-131',
          'share-contract-briefly'
        )
        const stamped = Number(
          new URL(signed.url, 'http://sovrium.invalid').searchParams.get('expires')
        )
        expect(new Date(signed.expiresAt ?? '').getTime()).toBe(stamped)
        expect(stamped - Date.now()).toBeLessThanOrEqual(60_000)
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-SIGNURL-009: the local provider issues a working download URL', async () => {
        await startServerWithSchema(signDownloadApp, {
          env: {
            STORAGE_PROVIDER: 'local',
            STORAGE_LOCAL_DIRECTORY: test.info().outputPath('local-store'),
          },
          freshDatabase: true,
        })
        const contract = 'NDA - Atelier Brunel and Sovrium - signed 2026-10-02'
        const signed = await shareContract(request, 'contracts/nda-atelier-brunel.txt', contract)
        expect(signed.error).toBeUndefined()
        const download = await request.get(sameOriginTarget(signed.url).pathAndQuery)
        expect(download.status()).toBe(200)
        expect(Buffer.from(await download.body()).toString()).toBe(contract)
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-SIGNURL-013: A run someone started by hand signs no download link to a file a table field stores, by key, and a key nothing holds answers alike', async () => {
        // GIVEN: the staff office, whose desk signs a download link for the key its
        // user types; Nadia is a member, who may not read the staff table
        await startServerWithSchema(
          staffFileDeskApp({
            type: 'file',
            operator: 'signUrl',
            props: { key: '{{trigger.data.key}}', expiresIn: 600 },
          }),
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
        await seedStaffFiles(storage, executeQuery)
        await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

        // WHEN: she asks for a link to Hugo's contract, then to a key nothing holds
        const refused = await startFileDesk(request, { key: CONTRACT_KEY })
        const missing = await startFileDesk(request, { key: MISSING_KEY })

        // THEN: both answer Resource not found, word for word alike, and hand her no link
        expect(refusalOf(refused)).toBe('Resource not found')
        expect(seenOf(missing)).toEqual(seenOf(refused))
        expect(refused.output?.['url']).toBeUndefined()

        // WHEN (control): she asks for a link to this week's rota, in a bucket no field stores into
        const rota = await startFileDesk(request, { key: ROTA_KEY })

        // THEN (control): the link serves the rota
        expect(rota.status).toBe('completed')
        const served = await request.get(String(rota.output?.['url']))
        expect(served.status()).toBe(200)
        expect(await served.text()).toContain('Lundi')
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-SIGNURL-REGRESSION-3: a member asks for upload links by hand and a taken key tells her nothing about the file there — APP-AUTOMATION-ACTION-FILE-SIGNURL-014: A run someone started by hand that asks for an upload link to a key a file already holds answers Resource not found and no link, and an admin starter reads why', async () => {
        await expectTakenUploadLinkRefused({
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
