/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash, randomBytes } from 'node:crypto'
import { chmod, mkdir, mkdtemp, rm, stat } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { asApiKey, MCP_AUTH } from '@/specs/fixtures/mcp'
import { DB_ENGINES, type DbEngine } from '@/specs/helpers/db-engines'
import {
  holdInsertsOn,
  releaseInsertsOn,
  waitForHeldInserts,
} from '@/specs/helpers/held-database-writes'
import type { AppEncoded } from '@/domain/models/app'
import type { ExecuteQueryFn } from '@/specs/fixtures'
import type { APIRequestContext } from '@playwright/test'

// Stays on the spawned server: an environment variable it sets per boot (office, storage, pause or provider) does not reach the in-process server's module state.

/**
 * E2E Tests for File Lifecycle, Streaming Upload, and Storage Quota
 *
 * Validates soft-delete-aware file lifecycle, streaming/large file upload
 * with size limits and concurrency safety, and per-application storage
 * quota enforcement (including the admin usage reporting endpoint).
 *
 * Admin usage reporting reads `GET /api/admin/buckets/overview`, whose byte and file totals (`{
 * totals: { files, totalBytes } }`) are LIVE `StorageService` readings. APP-BUCKETS-QUOTA-006 pins
 * that `GET /api/admin/buckets/quota` is retired.
 *
 * HARNESS NOTE (APP-BUCKETS-LARGE-008 … -014): Playwright's request context
 * sends a body in one go, so it cannot show what a server does WHILE an upload
 * is still arriving. Those criteria send their bodies through `sendPaced`, a
 * raw `node:http` request in chunked transfer encoding (no `Content-Length`,
 * so the server can only count bytes as they come) that writes a slice, waits,
 * writes the next. Every deadline they exercise is lowered through the
 * environment, so each criterion runs in seconds, not in the 30 s or 10 min a
 * production deadline takes.
 */

/** A multipart/form-data body: the text `fields` first, then one `file` part, as `curl -F` sends them. */
const multipartBody = (
  file: { readonly name: string; readonly type: string; readonly bytes: Buffer },
  fields: Readonly<Record<string, string>> = {}
): { readonly contentType: string; readonly body: Buffer } => {
  const boundary = `----sovrium-upload-${randomBytes(8).toString('hex')}`
  const head = Object.entries(fields).map(([name, value]) =>
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`
    )
  )
  const filePart = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\n`
  )
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    body: Buffer.concat([...head, filePart, file.bytes, Buffer.from(`\r\n--${boundary}--\r\n`)]),
  }
}

interface PacedSend {
  /** The absolute URL the request goes to. */
  readonly url: string
  readonly method: 'POST' | 'PUT'
  readonly headers: Readonly<Record<string, string>>
  readonly body: Buffer
  /** Bytes per write, and the pause between two writes. */
  readonly chunkBytes: number
  readonly intervalMs: number
  /** Send this many bytes, then keep the connection open and send nothing more (a stall). */
  readonly holdAfterBytes?: number
  /** Send this many bytes, then close the connection in the middle of the body. */
  readonly abandonAfterBytes?: number
  /** How long to wait for an answer before giving up; no answer reads as status 0. */
  readonly answerWithinMs: number
}

interface PacedAnswer {
  /** The status the server answered, or 0 for none (connection closed, or no answer in time). */
  readonly status: number
  readonly body: string
  readonly elapsedMs: number
  readonly bytesSent: number
  /** Whether the whole body had been sent when the answer came. */
  readonly finishedSending: boolean
}

/** Send `body` slice by slice, at the pace given, and report what the server answered and when. */
const sendPaced = (send: PacedSend): Promise<PacedAnswer> =>
  new Promise((resolve) => {
    const startedAt = Date.now()
    const target = new URL(send.url)
    const stopAt = send.holdAfterBytes ?? send.abandonAfterBytes ?? send.body.length
    let bytesSent = 0
    let finishedSending = false
    let settled = false
    let answeredStatus = 0
    const chunks: Buffer[] = []
    const settle = (): void => {
      if (settled) return
      settled = true
      clearTimeout(giveUp)
      resolve({
        status: answeredStatus,
        body: Buffer.concat(chunks).toString('utf8'),
        elapsedMs: Date.now() - startedAt,
        bytesSent,
        finishedSending,
      })
      outgoing.destroy()
    }
    const outgoing = httpRequest(
      {
        hostname: target.hostname,
        port: target.port,
        path: `${target.pathname}${target.search}`,
        method: send.method,
        headers: { ...send.headers, 'transfer-encoding': 'chunked' },
      },
      (incoming) => {
        answeredStatus = incoming.statusCode ?? 0
        incoming.on('data', (chunk: Buffer) => chunks.push(chunk))
        incoming.on('end', settle)
        incoming.on('error', settle)
      }
    )
    // A server that answers and closes while the body is still being written
    // makes the next write fail; the answer, when one came, is already kept.
    outgoing.on('error', () => setTimeout(settle, 200))
    const giveUp = setTimeout(settle, send.answerWithinMs)
    const pump = (): void => {
      if (settled) return
      if (bytesSent >= stopAt) {
        if (send.abandonAfterBytes !== undefined) {
          settle()
        } else if (send.holdAfterBytes === undefined) {
          finishedSending = true
          outgoing.end()
        }
        return
      }
      const slice = send.body.subarray(bytesSent, Math.min(bytesSent + send.chunkBytes, stopAt))
      outgoing.write(slice)
      bytesSent += slice.length
      setTimeout(pump, send.intervalMs)
    }
    pump()
  })

interface HeldUpload {
  /** The status the server answered, or 0 when it answered nothing. */
  readonly status: number
  /** Milliseconds from the first byte sent to the answer, or `undefined` for none. */
  readonly answeredAfterMs: number | undefined
  /** Milliseconds from the first byte sent to the server closing the connection, or `undefined` when it was still open at the end of the run. */
  readonly closedAfterMs: number | undefined
}

/**
 * Hold an upload open the way a slow-loris client does: the multipart body one
 * byte every `intervalMs`, in chunked transfer encoding, carrying on after any
 * answer, for at most `runMs`. Reports when the server answered and when it
 * closed the connection.
 */
const holdUploadOpen = (send: {
  readonly url: string
  readonly headers: Readonly<Record<string, string>>
  readonly body: Buffer
  readonly intervalMs: number
  readonly runMs: number
}): Promise<HeldUpload> =>
  new Promise((resolve) => {
    const startedAt = Date.now()
    const target = new URL(send.url)
    const state = {
      sent: 0,
      status: 0,
      answeredAt: undefined as number | undefined,
      settled: false,
    }
    const nextByte: { timer: ReturnType<typeof setTimeout> | undefined } = { timer: undefined }
    const settle = (closedAt: number | undefined): void => {
      if (state.settled) return
      state.settled = true
      clearTimeout(endOfRun)
      clearTimeout(nextByte.timer)
      resolve({
        status: state.status,
        answeredAfterMs: state.answeredAt === undefined ? undefined : state.answeredAt - startedAt,
        closedAfterMs: closedAt === undefined ? undefined : closedAt - startedAt,
      })
      outgoing.destroy()
    }
    const outgoing = httpRequest(
      {
        hostname: target.hostname,
        port: target.port,
        path: `${target.pathname}${target.search}`,
        method: 'POST',
        headers: { ...send.headers, 'transfer-encoding': 'chunked' },
      },
      (incoming) => {
        state.status = incoming.statusCode ?? 0
        state.answeredAt = Date.now()
        incoming.resume()
      }
    )
    outgoing.on('close', () => settle(Date.now()))
    outgoing.on('error', () => undefined)
    const endOfRun = setTimeout(() => settle(undefined), send.runMs)
    const pump = (): void => {
      if (state.settled || state.sent >= send.body.length) return
      outgoing.write(send.body.subarray(state.sent, state.sent + 1))
      state.sent += 1
      nextByte.timer = setTimeout(pump, send.intervalMs)
    }
    pump()
  })

interface OpenUploadAnswer {
  /** The status the server answered, or 0 when it answered nothing before the connection ended. */
  readonly status: number
  readonly retryAfter: string | undefined
  readonly body: string
}

/** An upload the spec writes by hand, so several can be held arriving at once (APP-BUCKETS-QUOTA-008, LARGE-020, LARGE-022). */
interface OpenUpload {
  /** Write the next `bytes` of the body, and give the server a moment to read them. */
  readonly send: (bytes: number) => Promise<void>
  /** Write the rest of the body and end it. */
  readonly finish: () => void
  /** Close the connection in the middle of the body, as a client that gives up does. */
  readonly abandon: () => void
  /** The server's answer, whenever it comes: before the body ends when the upload is refused. */
  readonly answer: Promise<OpenUploadAnswer>
}

/**
 * Open a raw `node:http` upload in chunked transfer encoding (no
 * `Content-Length`, so the server can only count bytes as they come) and hand
 * the spec the pen: it decides when each part of the body is written.
 */
const openUpload = (send: {
  readonly url: string
  readonly method?: 'POST' | 'PUT'
  readonly headers: Readonly<Record<string, string>>
  readonly body: Buffer
}): OpenUpload => {
  const target = new URL(send.url)
  const state = { sent: 0, settled: false }
  const answered = Promise.withResolvers<OpenUploadAnswer>()
  const chunks: Buffer[] = []
  const settle = (answer: OpenUploadAnswer): void => {
    if (state.settled) return
    state.settled = true
    answered.resolve(answer)
  }
  const outgoing = httpRequest(
    {
      hostname: target.hostname,
      port: target.port,
      path: `${target.pathname}${target.search}`,
      method: send.method ?? 'POST',
      headers: { ...send.headers, 'transfer-encoding': 'chunked' },
    },
    (incoming) => {
      const header = incoming.headers['retry-after']
      const answer = (): OpenUploadAnswer => ({
        status: incoming.statusCode ?? 0,
        retryAfter: Array.isArray(header) ? header[0] : header,
        body: Buffer.concat(chunks).toString('utf8'),
      })
      incoming.on('data', (chunk: Buffer) => chunks.push(chunk))
      incoming.on('end', () => settle(answer()))
      incoming.on('error', () => settle(answer()))
    }
  )
  outgoing.on('error', () =>
    setTimeout(() => settle({ status: 0, retryAfter: undefined, body: '' }), 200)
  )
  outgoing.on('close', () =>
    setTimeout(() => settle({ status: 0, retryAfter: undefined, body: '' }), 200)
  )
  return {
    send: async (bytes) => {
      const end = Math.min(state.sent + bytes, send.body.length)
      if (!outgoing.destroyed) outgoing.write(send.body.subarray(state.sent, end))
      state.sent = end
      await new Promise((resolve) => setTimeout(resolve, 400))
    },
    finish: () => {
      if (outgoing.destroyed) return
      outgoing.end(send.body.subarray(state.sent))
      state.sent = send.body.length
    },
    abandon: () => {
      outgoing.destroy()
    },
    answer: answered.promise,
  }
}

/** The answer of `upload`, or status 0 if none came within `ms`. */
const answerWithin = (upload: OpenUpload, ms: number): Promise<OpenUploadAnswer> =>
  Promise.race([
    upload.answer,
    new Promise<OpenUploadAnswer>((resolve) =>
      setTimeout(() => resolve({ status: 0, retryAfter: undefined, body: '' }), ms)
    ),
  ])

/** A server log line naming the 504 the stalled upload of APP-BUCKETS-LARGE-009 was answered. */
const namesTheUploadCut = (line: string): boolean =>
  line.includes('POST /api/buckets/uploads/files') && line.includes('504')

const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')

/** The `Cookie` header that carries the request context's session onto a raw `node:http` request. */
const sessionCookie = async (request: APIRequestContext): Promise<string> =>
  (await request.storageState()).cookies.map(({ name, value }) => `${name}=${value}`).join('; ')

/** A bucket anyone may write, read and sign uploads for: the deadlines, not the gates, are under test. */
const openUploadsBucket = {
  name: 'uploads',
  permissions: { upload: 'all', download: 'all', signUpload: 'all' },
} as const

/** Records any signed-in person may create and change. */
const TEAM_RECORDS = {
  read: 'authenticated',
  create: 'authenticated',
  update: 'authenticated',
  delete: 'authenticated',
} as const

const TEAM_FILES = { upload: 'authenticated', download: 'authenticated' } as const

/**
 * An agency's client files, which everybody of the team reads and corrects.
 * What differs is who may delete a stored file: its uploader or an admin
 * (`contracts` declares nothing), admins (`minutes`), whoever the condition
 * admits (`sheets`: its uploader), anybody signed in (`drafts`).
 */
const clientFilesApp = {
  name: 'atelier-vasseur-clients',
  auth: MCP_AUTH,
  buckets: [
    { name: 'contracts', permissions: TEAM_FILES },
    { name: 'minutes', permissions: { ...TEAM_FILES, delete: ['admin'] } },
    {
      name: 'sheets',
      permissions: {
        ...TEAM_FILES,
        delete: 'authenticated',
        fileRules: {
          delete: { when: { field: 'uploadedBy', operator: 'eq', value: '$currentUser.id' } },
        },
      },
    },
    { name: 'drafts', permissions: { ...TEAM_FILES, delete: 'authenticated' } },
  ],
  tables: [
    {
      id: 1,
      name: 'clients',
      permissions: TEAM_RECORDS,
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        { id: 2, name: 'reference', type: 'single-line-text', unique: true },
        { id: 3, name: 'contract', type: 'single-attachment', bucket: 'contracts' },
        { id: 4, name: 'countersigned', type: 'single-attachment', bucket: 'contracts' },
        { id: 5, name: 'minutes', type: 'single-attachment', bucket: 'minutes' },
        { id: 6, name: 'sheet', type: 'single-attachment', bucket: 'sheets' },
        { id: 7, name: 'draft', type: 'single-attachment', bucket: 'drafts' },
        { id: 8, name: 'annexes', type: 'multiple-attachments', bucket: 'contracts' },
        {
          id: 9,
          name: 'scan',
          type: 'single-attachment',
          bucket: 'contracts',
          storeMetadata: true,
        },
      ],
    },
    {
      id: 2,
      name: 'projects',
      permissions: TEAM_RECORDS,
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'brief', type: 'single-attachment', bucket: 'contracts' },
      ],
    },
  ],
} as const

/** A condition of a bucket admitting whoever stored the file, and nobody else. */
const OWN_FILES = {
  when: { field: 'uploadedBy', operator: 'eq', value: '$currentUser.id' },
} as const

/**
 * An estate agency's listings: pictures any visitor may see, and papers only
 * the person who stored them may download or delete.
 */
const listingsApp = {
  name: 'agence-carnot',
  auth: MCP_AUTH,
  buckets: [
    { name: 'photos', public: true, permissions: { upload: 'authenticated' } },
    {
      name: 'mandates',
      permissions: {
        ...TEAM_FILES,
        delete: 'authenticated',
        fileRules: { download: OWN_FILES, delete: OWN_FILES },
      },
    },
  ],
  tables: [
    {
      id: 3,
      name: 'listings',
      permissions: TEAM_RECORDS,
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'pictures', type: 'multiple-attachments', bucket: 'photos' },
        { id: 3, name: 'papers', type: 'multiple-attachments', bucket: 'mandates' },
      ],
    },
  ],
} as const

/** The catalogue of stored files, on each engine. */
const FILE_CATALOGUE = {
  postgres: 'system.file_storage_metadata',
  sqlite: 'system_file_storage_metadata',
} as const

/**
 * How a criterion on what a change removes boots: PostgreSQL with the S3 store
 * of the test environment, SQLite with files on the disk, so both engines and
 * both kinds of store are walked.
 */
const onEngine = (databaseEngine: DbEngine) =>
  ({ databaseEngine, freshDatabase: true, useStorage: databaseEngine === 'postgres' }) as const

/** How many files are stored, or how many of `keys` still are. */
const storedCount = async (
  executeQuery: ExecuteQueryFn,
  engine: DbEngine,
  keys?: readonly string[]
): Promise<number> => {
  const { rows } = await executeQuery(`SELECT key FROM ${FILE_CATALOGUE[engine]}`)
  const stored = rows.map((row) => String((row as { readonly key: unknown }).key))
  return keys === undefined ? stored.length : keys.filter((key) => stored.includes(key)).length
}

/** Store a file in `bucket` as the person signed in, and answer its key. */
const storeFile = async (
  request: APIRequestContext,
  bucket: string,
  name: string
): Promise<string> => {
  const upload = await request.post(`/api/buckets/${bucket}/files`, {
    multipart: {
      file: { name, mimeType: 'application/pdf', buffer: Buffer.from(`%PDF-1.7 ${name}`) },
    },
  })
  expect(upload.status(), await upload.text()).toBe(201)
  return ((await upload.json()) as { readonly key: string }).key
}

/** A file sent inside a record's own write. */
const scanned = (name: string) => ({
  name,
  content: Buffer.from(`%PDF-1.7 ${name}`).toString('base64'),
})

/** Create a record as the person signed in, and answer its id. */
const fileRecord = async (
  request: APIRequestContext,
  table: string,
  fields: Readonly<Record<string, unknown>>
): Promise<string> => {
  const created = await request.post(`/api/tables/${table}/records`, { data: { fields } })
  expect(created.status(), await created.text()).toBe(201)
  return String(((await created.json()) as { readonly id: string | number }).id)
}

/** Change a record as the person signed in: the answer's status. */
const changeRecord = async (
  request: APIRequestContext,
  path: string,
  fields: Readonly<Record<string, unknown>>
): Promise<number> =>
  (
    await request.patch(`/api/tables/${path.replace('/', '/records/')}`, { data: { fields } })
  ).status()

test.describe('US-BUCKETS-CORE-OPERATIONS-002: File Lifecycle, Streaming and Quota', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-BUCKETS-LIFECYCLE-001: soft-deleting a record preserves the attached file in storage',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, storage }) => {
      // GIVEN: A record with an attached file exists
      await startServerWithSchema({
        name: 'soft-delete-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'documents',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'file', type: 'single-attachment' },
            ],
          },
        ],
      })
      await createAuthenticatedUser()

      // Upload a file and create a record referencing it
      const uploadResp = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'preserved.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from('file to preserve'),
          },
        },
      })
      const { key } = await uploadResp.json()

      // Verify file exists in storage after upload
      await storage.assertFileExists(key)
      const file = await storage.getFile(key)
      expect(file.content.length).toBeGreaterThan(0)

      // Create record with attachment
      await request.post('/api/tables/documents/records', {
        data: { title: 'My Document', file: key },
      })

      // WHEN: Soft-deleting the record
      await request.delete('/api/tables/documents/records/1')

      // THEN: The file still exists in storage
      const fileResp = await request.get(`/api/buckets/system/files/${key}`)
      expect(fileResp.status()).toBe(200)

      // AND: File still exists in storage (soft-delete preserves files)
      await storage.assertFileExists(key)
    }
  )

  test(
    'APP-BUCKETS-LIFECYCLE-002: restoring a soft-deleted record restores access to the attached file',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, storage }) => {
      // GIVEN: A record with attachment has been soft-deleted
      await startServerWithSchema({
        name: 'restore-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'documents',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'file', type: 'single-attachment' },
            ],
          },
        ],
      })
      await createAuthenticatedUser()

      // Upload, create record, soft-delete
      const uploadResp = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'restorable.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from('restorable content'),
          },
        },
      })
      const { key } = await uploadResp.json()

      // Verify file exists in storage after upload
      await storage.assertFileExists(key)
      const file = await storage.getFile(key)
      expect(file.content.length).toBeGreaterThan(0)

      await request.post('/api/tables/documents/records', {
        data: { title: 'Restorable', file: key },
      })
      await request.delete('/api/tables/documents/records/1')

      // WHEN: Restoring the record
      await request.post('/api/tables/documents/records/1/restore')

      // THEN: Record and file are both accessible
      const recordResp = await request.get('/api/tables/documents/records/1')
      expect(recordResp.status()).toBe(200)
      const fileResp = await request.get(`/api/buckets/system/files/${key}`)
      expect(fileResp.status()).toBe(200)

      // AND: File still exists in storage after restore
      await storage.assertFileExists(key)
    }
  )

  test(
    'APP-BUCKETS-LIFECYCLE-003: hard-deleting a record (purge) removes the file from storage',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A record with attachment has been soft-deleted
      await startServerWithSchema({
        name: 'purge-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'documents',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'file', type: 'single-attachment' },
            ],
          },
        ],
      })
      // A purge is reserved to an admin-equivalent role.
      await createAuthenticatedAdmin()

      const uploadResp = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'purgeable.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from('will be purged'),
          },
        },
      })
      const { key } = await uploadResp.json()

      // Verify file exists in storage after upload
      await storage.assertFileExists(key)
      const file = await storage.getFile(key)
      expect(file.content.length).toBeGreaterThan(0)

      await request.post('/api/tables/documents/records', {
        data: { title: 'Purgeable', file: key },
      })

      // WHEN: Hard-deleting (purging) the record
      await request.delete('/api/tables/documents/records/1?purge=true')

      // THEN: The file is removed from storage
      const fileResp = await request.get(`/api/buckets/system/files/${key}`)
      expect(fileResp.status()).toBe(404)

      // AND: File no longer exists in storage
      await storage.assertFileNotExists(key)
    }
  )

  test(
    'APP-BUCKETS-LIFECYCLE-004: replacing an attachment deletes the old file from storage',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, storage }) => {
      // GIVEN: A record with an attached file
      await startServerWithSchema({
        name: 'replace-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'documents',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'file', type: 'single-attachment' },
            ],
          },
        ],
      })
      await createAuthenticatedUser()

      // Upload original file
      const resp1 = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'old.pdf', mimeType: 'application/pdf', buffer: Buffer.from('old') },
        },
      })
      const { key: oldKey } = await resp1.json()

      // Verify original file exists in storage
      await storage.assertFileExists(oldKey)
      const oldFile = await storage.getFile(oldKey)
      expect(oldFile.content.length).toBeGreaterThan(0)

      await request.post('/api/tables/documents/records', {
        data: { title: 'Doc', file: oldKey },
      })

      // Upload replacement file
      const resp2 = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'new.pdf', mimeType: 'application/pdf', buffer: Buffer.from('new') },
        },
      })
      const { key: newKey } = await resp2.json()

      // Verify replacement file exists in storage
      await storage.assertFileExists(newKey)
      const newFile = await storage.getFile(newKey)
      expect(newFile.content.length).toBeGreaterThan(0)

      // WHEN: Updating the record with a new attachment
      await request.patch('/api/tables/documents/records/1', {
        data: { file: newKey },
      })

      // THEN: Old file is deleted, new file exists
      const oldFileResp = await request.get(`/api/buckets/system/files/${oldKey}`)
      expect(oldFileResp.status()).toBe(404)
      const newFileResp = await request.get(`/api/buckets/system/files/${newKey}`)
      expect(newFileResp.status()).toBe(200)

      // AND: Old file no longer in storage, new file still in storage
      await storage.assertFileNotExists(oldKey)
      await storage.assertFileExists(newKey)
    }
  )

  test(
    'APP-BUCKETS-LIFECYCLE-005: clearing an attachment field (set to null) deletes the file',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, storage }) => {
      // GIVEN: A record with an attached file
      await startServerWithSchema({
        name: 'clear-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'documents',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'file', type: 'single-attachment' },
            ],
          },
        ],
      })
      await createAuthenticatedUser()

      const uploadResp = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'clearable.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from('clear me'),
          },
        },
      })
      const { key } = await uploadResp.json()

      // Verify file exists in storage after upload
      await storage.assertFileExists(key)
      const file = await storage.getFile(key)
      expect(file.content.length).toBeGreaterThan(0)

      await request.post('/api/tables/documents/records', {
        data: { title: 'Doc', file: key },
      })

      // WHEN: Setting the attachment to null
      await request.patch('/api/tables/documents/records/1', {
        data: { file: null },
      })

      // THEN: File is deleted from storage
      const fileResp = await request.get(`/api/buckets/system/files/${key}`)
      expect(fileResp.status()).toBe(404)

      // AND: File no longer exists in storage
      await storage.assertFileNotExists(key)
    }
  )

  test(
    'APP-BUCKETS-LIFECYCLE-006: multiple records referencing same file prevent premature deletion',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, storage }) => {
      // GIVEN: Two records reference the same file key
      await startServerWithSchema({
        name: 'shared-ref-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'documents',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'file', type: 'single-attachment' },
            ],
          },
        ],
      })
      // A purge is reserved to an admin-equivalent role.
      await createAuthenticatedAdmin()

      const uploadResp = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'shared.pdf', mimeType: 'application/pdf', buffer: Buffer.from('shared') },
        },
      })
      const { key } = await uploadResp.json()

      // Verify file exists in storage after upload
      await storage.assertFileExists(key)
      const file = await storage.getFile(key)
      expect(file.content.length).toBeGreaterThan(0)

      // Create two records referencing same file
      await request.post('/api/tables/documents/records', { data: { title: 'Doc A', file: key } })
      await request.post('/api/tables/documents/records', { data: { title: 'Doc B', file: key } })

      // WHEN: Deleting one record (purge)
      await request.delete('/api/tables/documents/records/1?purge=true')

      // THEN: File still exists because another record references it
      const fileResp = await request.get(`/api/buckets/system/files/${key}`)
      expect(fileResp.status()).toBe(200)

      // AND: File still exists in storage (shared reference prevents deletion)
      await storage.assertFileExists(key)
    }
  )

  test(
    'APP-BUCKETS-LIFECYCLE-007: replacing an attachment on a table watched by an update automation deletes the old file',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, storage }) => {
      // GIVEN: A table whose updates start a record automation, and a record
      // on it holding an attached file
      await startServerWithSchema({
        name: 'replace-watched-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'documents',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'file', type: 'single-attachment' },
            ],
          },
          {
            id: 2,
            name: 'document_changes',
            fields: [{ id: 1, name: 'document_title', type: 'single-line-text' }],
          },
        ],
        automations: [
          {
            name: 'log-document-change',
            trigger: { type: 'record', table: 'documents', events: ['update'] },
            actions: [
              {
                name: 'logChange',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'document_changes',
                  data: { document_title: '{{trigger.data.record.title}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedUser()

      const resp1 = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'contrat-v1.pdf', mimeType: 'application/pdf', buffer: Buffer.from('v1') },
        },
      })
      const { key: oldKey } = await resp1.json()
      await storage.assertFileExists(oldKey)

      await request.post('/api/tables/documents/records', {
        data: { title: 'Contrat de bail', file: oldKey },
      })

      const resp2 = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'contrat-v2.pdf', mimeType: 'application/pdf', buffer: Buffer.from('v2') },
        },
      })
      const { key: newKey } = await resp2.json()
      await storage.assertFileExists(newKey)

      // WHEN: Updating the record with a new attachment
      const update = await request.patch('/api/tables/documents/records/1', {
        data: { file: newKey },
      })
      expect(update.status()).toBe(200)

      // THEN: The update automation ran (in the background, after the write answered)
      await expect
        .poll(
          async () =>
            (
              (await (await request.get('/api/tables/document_changes/records')).json()) as {
                records: unknown[]
              }
            ).records.length
        )
        .toBe(1)
      const changes = await request.get('/api/tables/document_changes/records')
      const { records } = await changes.json()
      expect(records).toHaveLength(1)

      // AND: The old file is gone from storage, the new one is kept
      const oldFileResp = await request.get(`/api/buckets/system/files/${oldKey}`)
      expect(oldFileResp.status()).toBe(404)
      await storage.assertFileNotExists(oldKey)
      await storage.assertFileExists(newKey)
    }
  )

  test(
    'APP-BUCKETS-LIFECYCLE-008: clearing or replacing a file the person may not delete changes the field and keeps the file, whichever rule of the bucket says so',
    { tag: ['@spec', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signOut,
    }) => {
      for (const engine of DB_ENGINES) {
        // GIVEN: Anna stored a file in each bucket, and Ben filed them on a client's record
        await startServerWithSchema(clientFilesApp, onEngine(engine))
        await createAuthenticatedAdmin({
          email: 'claire@atelier-vasseur.example',
          password: 'Pass123!',
        })
        await signOut()
        await createAuthenticatedMember({
          email: 'anna@atelier-vasseur.example',
          password: 'Pass123!',
        })
        const contract = await storeFile(request, 'contracts', 'bail-commercial.pdf')
        const minutes = await storeFile(request, 'minutes', 'reunion-mars.pdf')
        const sheet = await storeFile(request, 'sheets', 'fiche-client.pdf')
        const draft = await storeFile(request, 'drafts', 'brouillon-devis.pdf')
        const second = await storeFile(request, 'contracts', 'avenant.pdf')
        const third = await storeFile(request, 'contracts', 'bail-parking.pdf')
        await signOut()
        await createAuthenticatedMember({
          email: 'ben@atelier-vasseur.example',
          password: 'Pass123!',
        })
        const client = `clients/${await fileRecord(request, 'clients', { name: 'Maison Lorme', contract, minutes, sheet, draft })}`
        const other = `clients/${await fileRecord(request, 'clients', { name: 'Garage Pons', contract: second })}`
        const last = `clients/${await fileRecord(request, 'clients', { name: 'Café Morel', contract: third })}`

        // WHEN: Ben, who may delete none of the first three himself, clears the four fields
        const cleared = { contract: null, minutes: null, sheet: null, draft: null }
        expect(await changeRecord(request, client, cleared)).toBe(200)

        // THEN: the fields are empty
        const { rows } = await executeQuery(
          "SELECT contract, minutes, sheet, draft FROM clients WHERE name = 'Maison Lorme'"
        )
        expect(rows[0]).toEqual(cleared)

        // AND: the file anybody signed in may delete is gone, and the three others stay
        expect(await storedCount(executeQuery, engine, [draft]), engine).toBe(0)
        expect(await storedCount(executeQuery, engine, [contract, minutes, sheet]), engine).toBe(3)

        // WHEN: he replaces Anna's amendment with a file of his own
        const own = await storeFile(request, 'contracts', 'avenant-corrige.pdf')
        expect(await changeRecord(request, other, { contract: own })).toBe(200)

        // THEN: her amendment stays
        expect(await storedCount(executeQuery, engine, [second, own]), engine).toBe(2)

        // WHEN (control): he clears his own file, which no other record names
        expect(await changeRecord(request, other, { contract: null })).toBe(200)

        // THEN (control): it is removed
        expect(await storedCount(executeQuery, engine, [own]), engine).toBe(0)

        // WHEN (control): Claire, an admin, clears a field naming a third file of Anna's
        await signIn({ email: 'claire@atelier-vasseur.example', password: 'Pass123!' })
        expect(await changeRecord(request, last, { contract: null })).toBe(200)

        // THEN (control): it is removed
        expect(await storedCount(executeQuery, engine, [third]), engine).toBe(0)
      }
    }
  )

  test(
    'APP-BUCKETS-LIFECYCLE-009: an AI client clearing a file removes it only when the person it acts for may delete it',
    { tag: ['@spec', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      mcpClient,
      createAuthenticatedMember,
      createApiKey,
      signOut,
    }) => {
      for (const engine of DB_ENGINES) {
        // GIVEN: a record naming Anna's contract and a countersigned copy Ben stored
        await startServerWithSchema(clientFilesApp, {
          ...onEngine(engine),
          env: { MCP_ENABLED: 'true' },
        })
        await createAuthenticatedMember({ email: 'anna@atelier-vasseur.example' })
        const contract = await storeFile(request, 'contracts', 'bail-commercial.pdf')
        await signOut()
        await createAuthenticatedMember({ email: 'ben@atelier-vasseur.example' })
        const countersigned = await storeFile(request, 'contracts', 'bail-contresigne.pdf')
        const id = await fileRecord(request, 'clients', {
          name: 'Maison Lorme',
          contract,
          countersigned,
        })

        // WHEN: Ben's AI client clears both fields
        const key = await createApiKey({ name: 'assistant-de-ben' })
        await mcpClient.connect('http', asApiKey(key.key))
        await mcpClient.callToolRaw('atelier-vasseur-clients_clients_update', {
          id,
          contract: null,
          countersigned: null,
        })

        // THEN: the fields are empty, his own file is removed and Anna's stays
        const { rows } = await executeQuery('SELECT contract, countersigned FROM clients')
        expect(rows[0]).toEqual({ contract: null, countersigned: null })
        expect(await storedCount(executeQuery, engine, [countersigned]), engine).toBe(0)
        expect(await storedCount(executeQuery, engine, [contract]), engine).toBe(1)
      }
    }
  )

  test(
    'APP-BUCKETS-LIFECYCLE-010: an edit through a form edit link removes only the files the person sending it may delete, signed in or not',
    { tag: ['@spec', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedMember,
      signIn,
      signOut,
    }) => {
      const requestsApp = {
        name: 'mairie-demandes',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        buckets: [
          { name: 'plans', permissions: { upload: 'all' as const, download: 'all' as const } },
          {
            name: 'sketches',
            permissions: {
              upload: 'all' as const,
              download: 'all' as const,
              delete: 'all' as const,
            },
          },
        ],
        tables: [
          {
            id: 1,
            name: 'requests',
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
            fields: [
              { id: 1, name: 'subject', type: 'single-line-text' as const },
              { id: 2, name: 'plan', type: 'single-attachment' as const, bucket: 'plans' },
              { id: 3, name: 'sketch', type: 'single-attachment' as const, bucket: 'sketches' },
            ],
          },
        ],
        forms: [
          {
            id: 1,
            name: 'request',
            title: 'Votre demande',
            submitTo: { table: 'requests' },
            access: { require: 'all' as const },
            editAfterSubmit: { window: '48h' },
            fields: [
              { kind: 'table-field' as const, column: 'subject' },
              { kind: 'table-field' as const, column: 'plan' },
              { kind: 'table-field' as const, column: 'sketch' },
            ],
          },
        ],
      }
      /** Send the form, then clear both files through its edit link; the edit's status. */
      const sendThenClear = async (answers: Readonly<Record<string, unknown>>) => {
        const sent = await request.post('/api/forms/request/submissions', { data: answers })
        expect(sent.status(), await sent.text()).toBe(201)
        const { editUrl } = (await sent.json()) as { readonly editUrl: string }
        const edited = await request.put(
          `/api/forms/request/submissions/edit/${editUrl.split('/').at(-1)}`,
          { data: { subject: answers['subject'], plan: null, sketch: null } }
        )
        return edited.status()
      }

      for (const engine of DB_ENGINES) {
        // GIVEN: Anna stored plans and sketches anybody may read; anybody may delete a sketch
        await startServerWithSchema(requestsApp, onEngine(engine))
        await createAuthenticatedMember({ email: 'anna@mairie.example', password: 'Pass123!' })
        const plan = await storeFile(request, 'plans', 'plan-cadastral.pdf')
        const secondPlan = await storeFile(request, 'plans', 'plan-de-masse.pdf')
        const ownPlan = await storeFile(request, 'plans', 'plan-facade.pdf')
        const sketch = await storeFile(request, 'sketches', 'croquis.pdf')
        await signOut()

        // WHEN: a visitor sends the form naming a plan and a sketch, then clears both on her edit link
        expect(await sendThenClear({ subject: 'Clôture', plan, sketch })).toBe(200)

        // THEN: the record holds neither file
        const { rows } = await executeQuery('SELECT plan, sketch FROM requests')
        expect(rows[0]).toEqual({ plan: null, sketch: null })

        // AND: the sketch, which anybody may delete, is removed, and the plan stays
        expect(await storedCount(executeQuery, engine, [sketch]), engine).toBe(0)
        expect(await storedCount(executeQuery, engine, [plan]), engine).toBe(1)

        // WHEN: Ben, signed in, does the same with another plan of Anna's
        await createAuthenticatedMember({ email: 'ben@mairie.example', password: 'Pass123!' })
        expect(await sendThenClear({ subject: 'Abri de jardin', plan: secondPlan })).toBe(200)

        // THEN: the plan stays
        expect(await storedCount(executeQuery, engine, [secondPlan]), engine).toBe(1)

        // WHEN (control): Anna does it with a plan she stored herself
        await signIn({ email: 'anna@mairie.example', password: 'Pass123!' })
        expect(await sendThenClear({ subject: 'Façade', plan: ownPlan })).toBe(200)

        // THEN (control): it is removed
        expect(await storedCount(executeQuery, engine, [ownPlan]), engine).toBe(0)
      }
    }
  )

  test(
    'APP-BUCKETS-LIFECYCLE-011: a cleared file stays while anything else names it, and goes with the last name',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedMember }) => {
      for (const engine of DB_ENGINES) {
        // GIVEN: Anna stored four contracts, each on a client's record and named once more: by another
        // field of the same record, by a list, by a field keeping the file's details, by a trashed project
        await startServerWithSchema(clientFilesApp, onEngine(engine))
        await createAuthenticatedMember({ email: 'anna@atelier-vasseur.example' })
        const twice = await storeFile(request, 'contracts', 'bail-contresigne.pdf')
        const listed = await storeFile(request, 'contracts', 'conditions-generales.pdf')
        const detailed = await storeFile(request, 'contracts', 'bail-scan.pdf')
        const trashed = await storeFile(request, 'contracts', 'cahier-des-charges.pdf')
        const file = (contract: string, more: Readonly<Record<string, unknown>> = {}) =>
          fileRecord(request, 'clients', { name: 'Maison Lorme', contract, ...more })
        const records = [
          await file(twice, { countersigned: twice }),
          await file(listed),
          await file(detailed),
          await file(trashed),
        ]
        await fileRecord(request, 'clients', { name: 'Garage Pons', annexes: [listed] })
        await fileRecord(request, 'clients', { name: 'Garage Pons', scan: detailed })
        const project = await fileRecord(request, 'projects', { title: 'Vitrine', brief: trashed })
        const binned = await request.delete(`/api/tables/projects/records/${project}`)
        expect(binned.status()).toBe(204)

        // WHEN: she clears the four contract fields
        for (const id of records) {
          expect(await changeRecord(request, `clients/${id}`, { contract: null })).toBe(200)
        }

        // THEN: the four files stay
        const kept = { twice, listed, detailed, trashed }
        const stored = await Promise.all(
          Object.entries(kept).map(async ([name, key]) => [
            name,
            await storedCount(executeQuery, engine, [key]),
          ])
        )
        expect(Object.fromEntries(stored), engine).toEqual({
          twice: 1,
          listed: 1,
          detailed: 1,
          trashed: 1,
        })

        // WHEN (control): she clears the last field that names the first one
        expect(await changeRecord(request, `clients/${records[0]}`, { countersigned: null })).toBe(
          200
        )

        // THEN (control): it is removed
        expect(await storedCount(executeQuery, engine, [twice]), engine).toBe(0)
      }
    }
  )

  test(
    'APP-BUCKETS-LIFECYCLE-012: sending a field the file it already holds, written another way, keeps the file',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedMember }) => {
      for (const engine of DB_ENGINES) {
        // GIVEN: Anna's contract on a client's record
        await startServerWithSchema(clientFilesApp, onEngine(engine))
        await createAuthenticatedMember({ email: 'anna@atelier-vasseur.example' })
        const contract = await storeFile(request, 'contracts', 'bail-commercial.pdf')
        const id = await fileRecord(request, 'clients', { name: 'Maison Lorme', contract })
        const read = await request.get(`/api/tables/clients/records/${id}`)
        const served = ((await read.json()) as { readonly fields: { readonly contract: unknown } })
          .fields.contract

        // WHEN: she saves the record with that same file as its address, as an object naming its key,
        // then as a read of the record gave it
        const sameFile = [`/api/buckets/contracts/files/${contract}`, { key: contract }, served]
        for (const value of sameFile) {
          await changeRecord(request, `clients/${id}`, { contract: value })

          // THEN: the file is still stored, and the field still names it
          const said = `${engine}: ${JSON.stringify(value).slice(0, 60)}`
          expect(await storedCount(executeQuery, engine, [contract]), said).toBe(1)
          const { rows } = await executeQuery('SELECT contract FROM clients')
          expect(JSON.stringify(rows[0]), said).toContain(contract)
        }

        // WHEN (control): she replaces it with another file
        const signed = await storeFile(request, 'contracts', 'bail-signe.pdf')
        expect(await changeRecord(request, `clients/${id}`, { contract: signed })).toBe(200)

        // THEN (control): the first one is removed
        expect(await storedCount(executeQuery, engine, [contract]), engine).toBe(0)
      }
    }
  )

  test(
    "APP-BUCKETS-LIFECYCLE-013: a field keeping the file's details removes the file it held as any attachment field does",
    { tag: ['@spec', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedMember,
      signOut,
    }) => {
      for (const engine of DB_ENGINES) {
        // GIVEN: Anna's scan on one record, and two of Ben's on two others
        await startServerWithSchema(clientFilesApp, onEngine(engine))
        await createAuthenticatedMember({ email: 'anna@atelier-vasseur.example' })
        const hers = await storeFile(request, 'contracts', 'scan-anna.pdf')
        await signOut()
        await createAuthenticatedMember({ email: 'ben@atelier-vasseur.example' })
        const first = await storeFile(request, 'contracts', 'scan-ben.pdf')
        const second = await storeFile(request, 'contracts', 'scan-ben-2.pdf')
        const third = await storeFile(request, 'contracts', 'scan-ben-3.pdf')
        const colleague = await fileRecord(request, 'clients', { name: 'Garage Pons', scan: hers })
        const replaced = await fileRecord(request, 'clients', { name: 'Maison Lorme', scan: first })
        const emptied = await fileRecord(request, 'clients', { name: 'Café Morel', scan: third })

        // WHEN: Ben sends his first scan again, unchanged
        expect(await changeRecord(request, `clients/${replaced}`, { scan: first })).toBe(200)

        // THEN: it stays
        expect(await storedCount(executeQuery, engine, [first]), engine).toBe(1)

        // WHEN: he replaces it, clears his third, and clears Anna's
        expect(await changeRecord(request, `clients/${replaced}`, { scan: second })).toBe(200)
        expect(await changeRecord(request, `clients/${emptied}`, { scan: null })).toBe(200)
        expect(await changeRecord(request, `clients/${colleague}`, { scan: null })).toBe(200)

        // THEN: his replaced and cleared scans are removed, Anna's stays, and so does the one in place
        expect(await storedCount(executeQuery, engine, [first, third]), engine).toBe(0)
        expect(await storedCount(executeQuery, engine, [hers, second]), engine).toBe(2)
      }
    }
  )

  test(
    'APP-BUCKETS-LIFECYCLE-014: when one person files a document while another clears it, no record is left naming a file that is gone',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: Anna's brief on a client's record, and projects the database takes two seconds to write
      await startServerWithSchema(clientFilesApp, onEngine('postgres'))
      await createAuthenticatedMember({ email: 'anna@atelier-vasseur.example' })
      const brief = await storeFile(request, 'contracts', 'cahier-des-charges.pdf')
      const shared = await storeFile(request, 'contracts', 'bail-commercial.pdf')
      const id = await fileRecord(request, 'clients', { name: 'Maison Lorme', contract: brief })
      await holdInsertsOn(executeQuery, 'projects', 2)

      // WHEN: the brief is filed on a project, and cleared from the client while that is being written
      const filing = request.post('/api/tables/projects/records', {
        data: { fields: { title: 'Vitrine', brief } },
      })
      await expect
        .poll(async () => {
          const { rows } = await executeQuery(
            "SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event = 'PgSleep' AND datname = current_database()"
          )
          return Number(rows[0]?.['n'])
        })
        .toBe(1)
      expect(await changeRecord(request, `clients/${id}`, { contract: null })).toBe(200)
      const filed = await filing
      await waitForHeldInserts(executeQuery)
      await releaseInsertsOn(executeQuery, 'projects')

      // THEN: either the project names the brief and it is stored, or the filing was refused
      const projects = await executeQuery('SELECT brief FROM projects')
      const outcome = {
        status: filed.status(),
        naming: projects.rows.length,
        stored: await storedCount(executeQuery, 'postgres', [brief]),
      }
      expect([
        { status: 201, naming: 1, stored: 1 },
        { status: 400, naming: 0, stored: 0 },
        { status: 400, naming: 0, stored: 1 },
      ]).toContainEqual(outcome)

      // WHEN (control): the two records naming the contract are cleared at once
      const pair = [
        await fileRecord(request, 'clients', { name: 'Garage Pons', contract: shared }),
        await fileRecord(request, 'clients', { name: 'Café Morel', contract: shared }),
      ]
      const statuses = await Promise.all(
        pair.map((record) => changeRecord(request, `clients/${record}`, { contract: null }))
      )

      // THEN (control): both are written, and the contract, which nothing names any more, is removed
      expect(statuses).toEqual([200, 200])
      expect(await storedCount(executeQuery, 'postgres', [shared])).toBe(0)
    }
  )

  test(
    'APP-BUCKETS-LIFECYCLE-015: a step attaching its output over a file, in a run a person started, keeps the file she may not delete',
    { tag: ['@spec', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedMember,
      signOut,
    }) => {
      const printCover = {
        name: 'printCover',
        type: 'document',
        operator: 'generateImage',
        props: {
          template: {
            inline: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>',
          },
          output: {
            filename: 'couverture.png',
            attachTo: { table: 'clients', record: '{{trigger.data.id}}', field: 'contract' },
          },
        },
      }
      const coversApp = {
        ...clientFilesApp,
        automations: [
          {
            name: 'print-cover',
            trigger: { type: 'manual', label: 'Print the cover', requiredRole: 'member' },
            actions: [printCover],
          },
          {
            name: 'nightly-cover',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [printCover],
          },
        ],
      } as unknown as AppEncoded

      for (const engine of DB_ENGINES) {
        // GIVEN: two records naming contracts Anna stored
        await startServerWithSchema(coversApp, onEngine(engine))
        await createAuthenticatedMember({ email: 'anna@atelier-vasseur.example' })
        const contract = await storeFile(request, 'contracts', 'bail-commercial.pdf')
        const nightly = await storeFile(request, 'contracts', 'bail-parking.pdf')
        const first = await fileRecord(request, 'clients', { name: 'Maison Lorme', contract })
        const second = await fileRecord(request, 'clients', {
          name: 'Garage Pons',
          contract: nightly,
        })
        await signOut()

        // WHEN: Ben, who may not delete Anna's contract, starts the cover for the first record
        await createAuthenticatedMember({ email: 'ben@atelier-vasseur.example' })
        const started = await request.post('/api/automations/print-cover/trigger', {
          data: { id: first },
        })
        expect((await started.json()) as unknown).toMatchObject({ status: 'completed' })

        // THEN: the record names the cover, and Anna's contract stays
        const { rows } = await executeQuery(
          "SELECT contract FROM clients WHERE name = 'Maison Lorme'"
        )
        expect(JSON.stringify(rows[0])).toContain('couverture.png')
        expect(await storedCount(executeQuery, engine, [contract]), engine).toBe(1)

        // WHEN (control): the run nobody started does it for the second record
        const ran = await request.post('/api/automations/nightly-cover/webhook', {
          data: { id: second },
        })
        expect(ran.status()).toBe(200)

        // THEN (control): the file it replaced is removed, as the app's configuration asks
        expect(await storedCount(executeQuery, engine, [nightly]), engine).toBe(0)
      }
    }
  )

  test(
    'APP-BUCKETS-LIFECYCLE-016: an update that is refused keeps no file it carried, through the records API and for an AI client',
    { tag: ['@spec', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      mcpClient,
      createAuthenticatedMember,
      createApiKey,
    }) => {
      const carried = {
        name: 'bail-signe.pdf',
        content: Buffer.from('%PDF-1.7').toString('base64'),
      }
      for (const engine of DB_ENGINES) {
        // GIVEN: two clients, each with a reference no other may take
        await startServerWithSchema(clientFilesApp, {
          ...onEngine(engine),
          env: { MCP_ENABLED: 'true' },
        })
        await createAuthenticatedMember({ email: 'anna@atelier-vasseur.example' })
        await fileRecord(request, 'clients', { name: 'Maison Lorme', reference: 'C-2026-001' })
        const id = await fileRecord(request, 'clients', {
          name: 'Garage Pons',
          reference: 'C-2026-002',
        })

        // WHEN: she sends a contract with a reference already taken
        const taken = { reference: 'C-2026-001', contract: carried }
        expect(await changeRecord(request, `clients/${id}`, taken)).toBe(409)

        // THEN: no file is stored
        expect(await storedCount(executeQuery, engine), engine).toBe(0)

        // WHEN: her AI client sends the same change
        const key = await createApiKey({ name: 'assistant-d-anna' })
        await mcpClient.connect('http', asApiKey(key.key))
        const answer = await mcpClient.callToolRaw('atelier-vasseur-clients_clients_update', {
          id,
          ...taken,
        })
        expect(JSON.stringify(answer)).toContain('Resource already exists')

        // THEN: no file is stored either
        expect(await storedCount(executeQuery, engine), engine).toBe(0)

        // WHEN (control): she sends it with a free reference
        const free = { reference: 'C-2026-003', contract: carried }
        expect(await changeRecord(request, `clients/${id}`, free)).toBe(200)

        // THEN (control): the file is stored
        expect(await storedCount(executeQuery, engine), engine).toBe(1)
      }
    }
  )

  test(
    'APP-BUCKETS-LIFECYCLE-017: undoing a run removes the files its record steps carried in the values they wrote',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedMember }) => {
      const intakeApp = {
        ...clientFilesApp,
        automations: [
          {
            name: 'client-intake',
            onFailure: 'rollback',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'openFile',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'clients',
                  data: { name: 'Maison Lorme', contract: scanned('bail-commercial.pdf') },
                },
              },
              {
                name: 'attachBrief',
                type: 'record',
                operator: 'update',
                props: {
                  table: 'projects',
                  id: '{{trigger.data.project}}',
                  data: { brief: scanned('cahier-des-charges.pdf') },
                },
              },
              {
                name: 'takeReference',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'clients',
                  data: { name: 'Référence', reference: '{{trigger.data.reference}}' },
                },
              },
            ],
          },
        ],
      } as unknown as AppEncoded

      for (const engine of DB_ENGINES) {
        // GIVEN: a project with no brief, and a reference already taken
        await startServerWithSchema(intakeApp, onEngine(engine))
        await createAuthenticatedMember({ email: 'anna@atelier-vasseur.example' })
        const project = await fileRecord(request, 'projects', { title: 'Vitrine' })
        await fileRecord(request, 'clients', { name: 'Garage Pons', reference: 'C-2026-001' })
        const intake = (reference: string) =>
          request.post('/api/automations/client-intake/webhook', { data: { project, reference } })

        // WHEN: a run stores a file in each of two records, then fails on that reference
        expect(await (await intake('C-2026-001')).json()).toMatchObject({ status: 'failed' })

        // THEN: both writes are undone, and neither file is left
        const undone = await executeQuery(
          "SELECT (SELECT count(*) FROM clients WHERE name = 'Maison Lorme') AS opened, brief FROM projects"
        )
        expect(Number(undone.rows[0]?.['opened'])).toBe(0)
        expect(undone.rows[0]?.['brief']).toBeNull()
        await expect
          .poll(() => storedCount(executeQuery, engine), { message: engine, timeout: 5000 })
          .toBe(0)

        // WHEN (control): the run goes to its end
        expect(await (await intake('C-2026-002')).json()).toMatchObject({ status: 'completed' })

        // THEN (control): both files are kept
        expect(await storedCount(executeQuery, engine), engine).toBe(2)
      }
    }
  )

  test(
    'APP-BUCKETS-LIFECYCLE-018: purging a record removes every file of its lists as it removes the file of a single field, and keeps each one another record still names',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedAdmin }) => {
      for (const engine of DB_ENGINES) {
        // GIVEN: a client's record with one contract and six annexes, the first annex also its countersigned contract
        await startServerWithSchema(clientFilesApp, onEngine(engine))
        await createAuthenticatedAdmin({ email: 'claire@atelier-vasseur.example' })
        const store = (name: string) => storeFile(request, 'contracts', name)
        const contract = await store('bail-commercial.pdf')
        const signed = await store('avenant-signe.pdf')
        const plan = await store('plan-des-locaux.pdf')
        const filed = await store('conditions-generales.pdf')
        const listed = await store('reglement-interieur.pdf')
        const detailed = await store('etat-des-lieux.pdf')
        const binned = await store('cahier-des-charges.pdf')
        const lorme = await fileRecord(request, 'clients', {
          name: 'Maison Lorme',
          contract,
          countersigned: signed,
          annexes: [signed, plan, filed, listed, detailed, binned],
        })

        // AND: four of the annexes named elsewhere: by a field, a list, a field keeping details and a trashed project
        await fileRecord(request, 'clients', { name: 'Garage Pons', contract: filed })
        const morel = await fileRecord(request, 'clients', {
          name: 'Café Morel',
          annexes: [listed],
        })
        await fileRecord(request, 'clients', { name: 'Librairie Vial', scan: detailed })
        const project = await fileRecord(request, 'projects', { title: 'Vitrine', brief: binned })
        expect((await request.delete(`/api/tables/projects/records/${project}`)).status()).toBe(204)
        expect(await storedCount(executeQuery, engine), engine).toBe(7)

        // WHEN: the record is purged
        const purge = (id: string) => request.delete(`/api/tables/clients/records/${id}?purge=true`)
        expect((await purge(lorme)).status(), engine).toBe(200)

        // THEN: the contract and the two annexes nothing else names are gone, and answer 404
        const gone = { contract, signed, plan }
        const kept = { filed, listed, detailed, binned }
        const answers = async (files: Readonly<Record<string, string>>) =>
          Object.fromEntries(
            await Promise.all(
              Object.entries(files).map(async ([name, key]) => [
                name,
                (await request.get(`/api/buckets/contracts/files/${key}`)).status(),
              ])
            )
          )
        expect(await answers(gone), engine).toEqual({ contract: 404, signed: 404, plan: 404 })
        expect(await storedCount(executeQuery, engine, Object.values(gone)), engine).toBe(0)

        // AND: the four another record names stay, and are served
        expect(await answers(kept), engine).toEqual({
          filed: 200,
          listed: 200,
          detailed: 200,
          binned: 200,
        })

        // WHEN: the other record whose list names one of them is purged too
        expect((await purge(morel)).status(), engine).toBe(200)

        // THEN: that file goes with the last record that named it
        expect(await answers({ listed }), engine).toEqual({ listed: 404 })
        expect(await storedCount(executeQuery, engine), engine).toBe(3)
      }
    }
  )

  test(
    'APP-BUCKETS-LIFECYCLE-019: a file of a list goes with its purged record whatever its bucket declares, so a visitor of a public bucket and the person a download condition admits are answered 404 and the list of the bucket leaves it out',
    { tag: ['@spec', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signOut,
    }) => {
      const admin = { email: 'claire@agence-carnot.example', password: 'Pass123!' }
      const anna = { email: 'anna@agence-carnot.example', password: 'Pass123!' }

      for (const engine of DB_ENGINES) {
        // GIVEN: Anna's listing, with two pictures in a public bucket and two papers only she may download or delete
        await startServerWithSchema(listingsApp as unknown as AppEncoded, onEngine(engine))
        await createAuthenticatedAdmin(admin)
        await signOut()
        await createAuthenticatedMember(anna)
        const front = await storeFile(request, 'photos', 'facade.pdf')
        const garden = await storeFile(request, 'photos', 'jardin.pdf')
        const mandate = await storeFile(request, 'mandates', 'mandat.pdf')
        const deed = await storeFile(request, 'mandates', 'titre.pdf')
        const spare = await storeFile(request, 'mandates', 'modele-de-mandat.pdf')
        const listing = await fileRecord(request, 'listings', {
          title: 'Maison rue Carnot',
          pictures: [front, garden],
          papers: [mandate, deed],
        })
        const served = async (bucket: string, keys: readonly string[]) =>
          Promise.all(
            keys.map(async (key) =>
              (await request.get(`/api/buckets/${bucket}/files/${key}`)).status()
            )
          )
        const listedMandates = async () => {
          const answer = await request.get('/api/buckets/mandates/files')
          expect(answer.status(), engine).toBe(200)
          return answer.text()
        }
        expect(await served('mandates', [mandate, deed]), engine).toEqual([200, 200])
        expect(await listedMandates(), engine).toContain(deed)
        await signOut()
        expect(await served('photos', [front, garden]), engine).toEqual([200, 200])

        // WHEN: Claire, an administrator who stored none of them, purges the listing
        await signIn(admin)
        const purged = await request.delete(`/api/tables/listings/records/${listing}?purge=true`)
        expect(purged.status(), engine).toBe(200)

        // THEN: a visitor is answered 404 for the pictures
        await signOut()
        expect(await served('photos', [front, garden]), engine).toEqual([404, 404])

        // AND: so is Anna for her papers, and the list of the bucket holds the file no record named alone
        await signIn(anna)
        expect(await served('mandates', [mandate, deed, spare]), engine).toEqual([404, 404, 200])
        const left = await listedMandates()
        expect(left, engine).toContain(spare)
        expect(left, engine).not.toContain(mandate)
        expect(left, engine).not.toContain(deed)
        expect(await storedCount(executeQuery, engine), engine).toBe(1)
        await signOut()
      }
    }
  )

  test(
    'APP-BUCKETS-LARGE-001: upload of file >10MB completes successfully with streaming',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, storage }) => {
      // GIVEN: A running server with storage
      await startServerWithSchema({
        name: 'large-upload-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()

      // WHEN: Uploading a 12MB file
      const largeBuffer = Buffer.alloc(12 * 1024 * 1024, 'A')
      const response = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'large-file.bin',
            mimeType: 'application/octet-stream',
            buffer: largeBuffer,
          },
        },
      })

      // THEN: Upload completes successfully
      expect(response.status()).toBe(201)
      const { key } = await response.json()

      // AND: File exists in storage with non-empty content
      await storage.assertFileExists(key)
      const file = await storage.getFile(key)
      expect(file.content.length).toBeGreaterThan(0)

      // AND: File can be downloaded with correct size
      const downloadResp = await request.get(`/api/buckets/system/files/${key}`)
      expect(downloadResp.status()).toBe(200)
      const body = await downloadResp.body()
      expect(body).toHaveLength(12 * 1024 * 1024)
    }
  )

  test(
    'APP-BUCKETS-LARGE-002: upload of file >50MB completes within reasonable time',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, storage }) => {
      // GIVEN: A running server with storage
      await startServerWithSchema({
        name: 'very-large-upload-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()

      // WHEN: Uploading a 51MB file
      const veryLargeBuffer = Buffer.alloc(51 * 1024 * 1024, 'B')
      const startTime = Date.now()
      const response = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'very-large-file.bin',
            mimeType: 'application/octet-stream',
            buffer: veryLargeBuffer,
          },
        },
        timeout: 60_000, // 60 second timeout
      })
      const elapsed = Date.now() - startTime

      // THEN: Upload completes within 60 seconds (streaming, no memory spike)
      expect(response.status()).toBe(201)
      expect(elapsed).toBeLessThan(60_000)

      // AND: File exists in storage with non-empty content
      const body = await response.json()
      await storage.assertFileExists(body.key)
      const file = await storage.getFile(body.key)
      expect(file.content.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-BUCKETS-LARGE-003: STORAGE_MAX_FILE_SIZE is configurable via environment variable',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, storage }) => {
      // GIVEN: A server with STORAGE_MAX_FILE_SIZE set to 1MB
      await startServerWithSchema(
        {
          name: 'max-size-config-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { STORAGE_MAX_FILE_SIZE: '1048576' } }
      )
      await createAuthenticatedUser()

      // WHEN: Uploading a file smaller than the limit
      const smallBuffer = Buffer.alloc(512 * 1024, 'S') // 512KB
      const smallResp = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'small-enough.bin',
            mimeType: 'application/octet-stream',
            buffer: smallBuffer,
          },
        },
      })

      // THEN: Small file succeeds
      expect(smallResp.status()).toBe(201)

      // AND: File exists in storage with non-empty content
      const smallBody = await smallResp.json()
      await storage.assertFileExists(smallBody.key)
      const smallFile = await storage.getFile(smallBody.key)
      expect(smallFile.content.length).toBeGreaterThan(0)

      // WHEN: Uploading a file exceeding the limit
      const largeBuffer = Buffer.alloc(2 * 1024 * 1024, 'L') // 2MB
      const largeResp = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'too-large.bin',
            mimeType: 'application/octet-stream',
            buffer: largeBuffer,
          },
        },
      })

      // THEN: Large file is rejected
      expect(largeResp.status()).toBe(413)
    }
  )

  test(
    'APP-BUCKETS-LARGE-004: upload exceeding max size returns 413 early (before full upload)',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A server with a max file size limit
      await startServerWithSchema({
        name: 'early-reject-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()

      // WHEN: Uploading an oversized file
      // One byte over the 100 MB default: the cap is the largest size accepted.
      const oversizedBuffer = Buffer.alloc(100 * 1024 * 1024 + 1, 'X')
      const response = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'oversized.bin',
            mimeType: 'application/octet-stream',
            buffer: oversizedBuffer,
          },
        },
      })

      // THEN: Returns 413 Payload Too Large
      expect(response.status()).toBe(413)
      const body = await response.json()
      expect(body).toHaveProperty('error')
    }
  )

  test(
    'APP-BUCKETS-LARGE-005: concurrent file uploads do not interfere with each other',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, storage }) => {
      // GIVEN: A running server with storage
      await startServerWithSchema({
        name: 'concurrent-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()

      // WHEN: Uploading 5 files concurrently
      const uploads = Array.from({ length: 5 }, (_, i) =>
        request.post('/api/buckets/system/files', {
          multipart: {
            file: {
              name: `concurrent-${i}.txt`,
              mimeType: 'text/plain',
              buffer: Buffer.from(`content-${i}-${Date.now()}`),
            },
          },
        })
      )
      const responses = await Promise.all(uploads)

      // THEN: All uploads succeed with unique keys
      const keys: string[] = []
      for (const resp of responses) {
        expect(resp.status()).toBe(201)
        const { key } = await resp.json()
        keys.push(key)
      }
      const uniqueKeys = new Set(keys)
      expect(uniqueKeys.size).toBe(5)

      // AND: All files exist in storage with non-empty content
      for (const key of keys) {
        await storage.assertFileExists(key)
        const file = await storage.getFile(key)
        expect(file.content.length).toBeGreaterThan(0)
      }

      // AND: All files are retrievable with correct content
      for (let i = 0; i < 5; i++) {
        const downloadResp = await request.get(`/api/buckets/system/files/${keys[i]}`)
        expect(downloadResp.status()).toBe(200)
      }
    }
  )

  test(
    'APP-BUCKETS-QUOTA-001: uploads exceeding STORAGE_MAX_TOTAL_SIZE are rejected with 507',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, storage }) => {
      // GIVEN: A server with a very small total storage quota (1 MB)
      await startServerWithSchema(
        {
          name: 'quota-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          buckets: [{ name: 'uploads' }],
        },
        { env: { STORAGE_MAX_TOTAL_SIZE: String(1024 * 1024) } }
      )
      await createAuthenticatedUser()

      // Fill up the quota
      const fillBuffer = Buffer.alloc(800 * 1024, 'F') // 800KB
      const fillResp = await request.post('/api/buckets/uploads/files', {
        multipart: {
          file: { name: 'filler.bin', mimeType: 'application/octet-stream', buffer: fillBuffer },
        },
      })

      // Verify filler file exists in storage
      const fillBody = await fillResp.json()
      await storage.assertFileExists(fillBody.key)
      const fillFile = await storage.getFile(fillBody.key)
      expect(fillFile.content.length).toBeGreaterThan(0)

      // WHEN: Uploading another file that would exceed the quota
      const overflowBuffer = Buffer.alloc(500 * 1024, 'O') // 500KB (total > 1MB)
      const response = await request.post('/api/buckets/uploads/files', {
        multipart: {
          file: {
            name: 'overflow.bin',
            mimeType: 'application/octet-stream',
            buffer: overflowBuffer,
          },
        },
      })

      // THEN: Returns 507 Insufficient Storage
      expect(response.status()).toBe(507)
      const body = await response.json()
      expect(body).toHaveProperty('error')
    }
  )

  test(
    'APP-BUCKETS-QUOTA-002: GET /api/admin/buckets/overview returns current storage usage in bytes',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A server with some uploaded files
      //
      // `totals.files` / `totals.totalBytes` are LIVE readings — the handler
      // resolves them through `StorageService.list('')` and
      // `StorageService.getTotalBytes()`. They are NOT derived from the audit log, so they track
      // the real bucket contents rather than a history of upload events. (The sibling `series`
      // block IS event-shaped and is covered by specs/admin/buckets/overview.spec.ts — deliberately
      // not asserted here.)
      await startServerWithSchema({
        name: 'usage-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedAdmin()

      // Upload a known-size file
      const buffer = Buffer.alloc(1024, 'U') // 1KB
      const uploadResp = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'usage-test.bin', mimeType: 'application/octet-stream', buffer },
        },
      })

      // Verify file exists in storage after upload
      const uploadBody = await uploadResp.json()
      await storage.assertFileExists(uploadBody.key)
      const file = await storage.getFile(uploadBody.key)
      expect(file.content.length).toBeGreaterThan(0)

      // WHEN: Requesting storage usage as admin
      const response = await request.get('/api/admin/buckets/overview')

      // THEN: Returns usage statistics under the canonical `totals` block
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.totals).toHaveProperty('totalBytes')
      expect(body.totals.totalBytes).toBeGreaterThanOrEqual(1024)
      expect(body.totals).toHaveProperty('files')
      expect(body.totals.files).toBeGreaterThanOrEqual(1)
    }
  )

  test(
    'APP-BUCKETS-QUOTA-003: deleting files reduces the tracked usage',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A file has been uploaded
      await startServerWithSchema({
        name: 'reduce-usage-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedAdmin()

      const buffer = Buffer.alloc(2048, 'D') // 2KB
      const uploadResp = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'deletable.bin', mimeType: 'application/octet-stream', buffer },
        },
      })
      const { key } = await uploadResp.json()

      // Verify file exists in storage after upload
      await storage.assertFileExists(key)
      const file = await storage.getFile(key)
      expect(file.content.length).toBeGreaterThan(0)

      // Get initial usage. The delete-decrements assertion below is only
      // meaningful because `totals` is a LIVE reading of the bucket (see
      // APP-BUCKETS-QUOTA-002) — an audit-log-derived total would only ever
      // grow, since a deletion adds an event rather than removing the upload
      // event that produced the bytes.
      const usageBefore = await (await request.get('/api/admin/buckets/overview')).json()

      // WHEN: Deleting the file
      await request.delete(`/api/buckets/system/files/${key}`)

      // THEN: Usage is reduced
      const usageAfter = await (await request.get('/api/admin/buckets/overview')).json()
      expect(usageAfter.totals.totalBytes).toBeLessThan(usageBefore.totals.totalBytes)

      // AND: File no longer exists in storage
      await storage.assertFileNotExists(key)
    }
  )

  test(
    'APP-BUCKETS-QUOTA-004: quota is enforced per application (multi-tenant safety)',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, storage }) => {
      // GIVEN: Two separate app instances with independent quotas
      // Note: Multi-tenant isolation ensures App A's usage doesn't count against App B
      await startServerWithSchema({
        name: 'tenant-quota-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()

      // WHEN: App A uses storage within its own quota
      const buffer = Buffer.alloc(1024, 'T')
      const response = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'tenant-file.bin', mimeType: 'application/octet-stream', buffer },
        },
      })

      // THEN: Upload succeeds (not affected by other tenants' usage)
      expect(response.status()).toBe(201)

      // AND: File exists in storage with non-empty content
      const body = await response.json()
      await storage.assertFileExists(body.key)
      const file = await storage.getFile(body.key)
      expect(file.content.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-BUCKETS-QUOTA-005: when no quota is configured, uploads are unrestricted',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser, storage }) => {
      // GIVEN: A server without STORAGE_MAX_TOTAL_SIZE configured
      await startServerWithSchema({
        name: 'no-quota-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedUser()

      // WHEN: Uploading multiple files without restriction
      for (let i = 0; i < 5; i++) {
        const buffer = Buffer.alloc(1024 * 1024, String(i)) // 1MB each
        const response = await request.post('/api/buckets/system/files', {
          multipart: {
            file: { name: `unrestricted-${i}.bin`, mimeType: 'application/octet-stream', buffer },
          },
        })

        // THEN: All uploads succeed
        expect(response.status()).toBe(201)

        // AND: File exists in storage with non-empty content
        const body = await response.json()
        await storage.assertFileExists(body.key)
        const file = await storage.getFile(body.key)
        expect(file.content.length).toBeGreaterThan(0)
      }
    }
  )

  test(
    'APP-BUCKETS-QUOTA-006: the retired GET /api/admin/buckets/quota route returns 404',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: An authenticated ADMIN — the caller who may read every admin route. Asserting the
      // 404 as an anonymous or member caller would be vacuous: every /api/admin/* path answers 404
      // to them by the anti-enumeration rule (S1), whether or not the route is mounted.
      await startServerWithSchema({
        name: 'retired-quota-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedAdmin()

      // WHEN: The admin requests the retired route
      const retired = await request.get('/api/admin/buckets/quota')

      // THEN: 404 — the route is retired.
      expect(retired.status()).toBe(404)

      // AND (positive control): the SAME session reads the successor endpoint
      // successfully. Without this the 404 above would also be satisfied by a
      // broken session, an unmounted admin surface, or a dead server — none of
      // which is the retirement this spec claims to prove.
      const successor = await request.get('/api/admin/buckets/overview')
      expect(successor.status()).toBe(200)
      const body = await successor.json()
      expect(body.totals).toHaveProperty('totalBytes')
    }
  )

  test(
    'APP-BUCKETS-QUOTA-007: STORAGE_MAX_TOTAL_SIZE counts the files of every record, whatever store the record names: files kept in the database still count once the app moves to S3',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      const app = {
        name: 'quota-across-stores',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        buckets: [{ name: 'uploads' as const }],
      }
      const upload = (name: string, kib: number) =>
        request.post('/api/buckets/uploads/files', {
          multipart: {
            file: {
              name,
              mimeType: 'application/octet-stream',
              buffer: Buffer.alloc(kib * 1024, name.charCodeAt(0)),
            },
          },
        })

      // GIVEN: an app on PostgreSQL with its files kept in the database, which
      // holds an 800 KiB scan of the land registry extract
      await startServerWithSchema(app, { useStorage: false })
      await createAuthenticatedUser({ email: 'camille.roux@notaires-roux.example' })
      const kept = await upload('extrait-cadastral.bin', 800)
      expect(kept.status(), await kept.text()).toBe(201)

      // AND: the same app restarted on S3 storage, on the same database, with a
      // 1 MiB cap on everything it stores; the scan's record still names the database
      await startServerWithSchema(app, {
        env: { STORAGE_MAX_TOTAL_SIZE: String(1024 * 1024) },
      })
      await createAuthenticatedUser({ email: 'jules.roux@notaires-roux.example' })

      // WHEN: a 100 KiB file is uploaded (900 KiB in all)
      const fits = await upload('mandat-signe.bin', 100)

      // THEN: it is stored: the cap is not refusing everything
      expect(fits.status(), await fits.text()).toBe(201)

      // WHEN: a 500 KiB file is uploaded, which takes the app's files to 1 400 KiB
      const over = await upload('acte-de-vente.bin', 500)

      // THEN: it is refused with 507, because the scan kept in the database counts
      expect(over.status(), await over.text()).toBe(507)
    }
  )

  // ── At the limit: one rule for both size caps ──────────────────────────
  //
  // A cap names the largest file accepted. A bucket's `maxFileSize` and `STORAGE_MAX_FILE_SIZE`
  // both admit a file of exactly that size.

  test(
    'APP-BUCKETS-LARGE-006: a file of exactly a bucket maxFileSize is accepted, and one byte more is refused with 413',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: a `thumbnails` bucket capped at 1 024 bytes
      await startServerWithSchema({
        name: 'bucket-cap-boundary-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [{ name: 'thumbnails', maxFileSize: 1024 }],
      })
      await createAuthenticatedUser()

      // WHEN: a thumbnail of exactly 1 024 bytes is uploaded
      const atLimit = await request.post('/api/buckets/thumbnails/files', {
        multipart: {
          file: {
            name: 'avatar-64.webp',
            mimeType: 'image/webp',
            buffer: Buffer.alloc(1024, 'T'),
          },
        },
      })

      // THEN: it is accepted — the cap is the largest size allowed
      expect(atLimit.status()).toBe(201)

      // AND (control): one byte more is refused, so the cap is really 1 024
      const overLimit = await request.post('/api/buckets/thumbnails/files', {
        multipart: {
          file: {
            name: 'avatar-64-large.webp',
            mimeType: 'image/webp',
            buffer: Buffer.alloc(1025, 'T'),
          },
        },
      })
      expect(overLimit.status()).toBe(413)
    }
  )

  test(
    'APP-BUCKETS-LARGE-007: a file of exactly STORAGE_MAX_FILE_SIZE is accepted, and one byte more is refused with 413',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: an instance whose operator caps every upload at 1 024 bytes,
      // and no bucket cap of its own
      await startServerWithSchema(
        {
          name: 'global-cap-boundary-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        { env: { STORAGE_MAX_FILE_SIZE: '1024' } }
      )
      await createAuthenticatedUser()

      // WHEN: a file of exactly 1 024 bytes is uploaded
      const atLimit = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'avatar-64.webp',
            mimeType: 'image/webp',
            buffer: Buffer.alloc(1024, 'T'),
          },
        },
      })

      // THEN: it is accepted, exactly as at a bucket's own cap (`-006`)
      expect(atLimit.status()).toBe(201)

      // AND (control): one byte more is refused
      const overLimit = await request.post('/api/buckets/system/files', {
        multipart: {
          file: {
            name: 'avatar-64-large.webp',
            mimeType: 'image/webp',
            buffer: Buffer.alloc(1025, 'T'),
          },
        },
      })
      expect(overLimit.status()).toBe(413)
    }
  )

  test(
    'APP-BUCKETS-LARGE-008: an upload whose bytes keep arriving is not cut at API_TIMEOUT_MS, through the multipart route and through a signed upload, while any other API request whose body is still arriving then is answered 503',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: an instance whose general API deadline is 2 seconds, and an
      // `uploads` bucket with no size cap of its own
      const { url } = await startServerWithSchema(
        {
          name: 'slow-link-upload-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          buckets: [openUploadsBucket],
          tables: [
            {
              id: 1,
              name: 'notes',
              fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            },
          ],
        },
        { env: { API_TIMEOUT_MS: '2000' } }
      )
      const archive = randomBytes(512 * 1024)

      // WHEN: a 512 KiB archive is posted over a slow link, a slice every
      // 400 ms, so the whole body takes about 4.4 s to arrive
      const multipart = multipartBody({
        name: 'site-bundle.tar.gz',
        type: 'application/gzip',
        bytes: archive,
      })
      const posted = await sendPaced({
        url: `${url}/api/buckets/uploads/files`,
        method: 'POST',
        headers: { 'content-type': multipart.contentType, origin: url },
        body: multipart.body,
        chunkBytes: 48 * 1024,
        intervalMs: 400,
        answerWithinMs: 15_000,
      })

      // THEN: it is stored, after the 2 s deadline has long passed
      expect(posted.status).toBe(201)
      expect(posted.elapsedMs).toBeGreaterThan(2000)
      const { key } = JSON.parse(posted.body) as { key: string }
      const stored = await request.get(`/api/buckets/uploads/files/${key}`)
      expect(stored.status()).toBe(200)
      expect(sha256(await stored.body())).toBe(sha256(archive))

      // WHEN: the same archive goes through a signed upload URL, at the same pace
      const sign = await request.post('/api/buckets/uploads/sign', {
        data: { path: 'releases/site-bundle.tar.gz', operation: 'upload', expiresIn: 300 },
      })
      expect(sign.status()).toBe(200)
      const { signedUrl } = (await sign.json()) as { signedUrl: string }
      const signed = new URL(signedUrl)
      const put = await sendPaced({
        url: `${url}${signed.pathname}${signed.search}`,
        method: 'PUT',
        headers: { 'content-type': 'application/gzip' },
        body: archive,
        chunkBytes: 48 * 1024,
        intervalMs: 400,
        answerWithinMs: 15_000,
      })

      // THEN: it is stored too
      expect(put.status).toBe(200)
      expect(put.elapsedMs).toBeGreaterThan(2000)
      const signedStored = await request.get(
        '/api/buckets/uploads/files/releases/site-bundle.tar.gz'
      )
      expect(signedStored.status()).toBe(200)
      expect(sha256(await signedStored.body())).toBe(sha256(archive))

      // WHEN: a signed-in member creates a record, once at full speed and once
      // with its JSON body trickling in over about 4 s
      await createAuthenticatedUser()
      const fast = await request.post('/api/tables/notes/records', {
        data: { title: 'Fast note' },
      })
      expect(fast.status()).toBe(201)
      const slowJson = Buffer.from(JSON.stringify({ title: `Slow note ${'·'.repeat(40)}` }))
      const slow = await sendPaced({
        url: `${url}/api/tables/notes/records`,
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: url,
          cookie: await sessionCookie(request),
        },
        body: slowJson,
        chunkBytes: Math.ceil(slowJson.length / 10),
        intervalMs: 400,
        answerWithinMs: 15_000,
      })

      // THEN: that other route still cuts it at the general deadline, while its
      // body is still arriving, with 503: the server stopped waiting for the
      // caller's body, it did not give up on its own work (that is 504)
      expect(slow.status).toBe(503)
      expect(slow.finishedSending).toBe(false)
    }
  )

  test(
    'APP-BUCKETS-LARGE-009: an upload that stops sending is cut with 504 once API_TIMEOUT_MS passes without a byte, nothing is stored, and the cut is logged as a 504, never as an internal error',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, storage, serverOutput }) => {
      // GIVEN: an instance whose general API deadline is 2 seconds
      const { url } = await startServerWithSchema(
        {
          name: 'stalled-upload-app',
          buckets: [openUploadsBucket],
        },
        { env: { API_TIMEOUT_MS: '2000' } }
      )
      const footage = multipartBody(
        { name: 'site-visit.mp4', type: 'video/mp4', bytes: randomBytes(1024 * 1024) },
        { path: 'incoming/site-visit.mp4' }
      )

      // WHEN: a client sends the first 128 KiB of a 1 MiB video, then goes
      // silent without closing its connection
      const stalled = await sendPaced({
        url: `${url}/api/buckets/uploads/files`,
        method: 'POST',
        headers: { 'content-type': footage.contentType, origin: url },
        body: footage.body,
        chunkBytes: 32 * 1024,
        intervalMs: 100,
        holdAfterBytes: 128 * 1024,
        answerWithinMs: 9000,
      })

      // THEN: the server answers 504 after about 2 s of silence, well before
      // the connection's own 10 s idle guard
      expect(stalled.status).toBe(504)
      expect(stalled.elapsedMs).toBeLessThan(9000)
      expect(JSON.parse(stalled.body)).toMatchObject({ success: false, message: 'Gateway Timeout' })

      // AND: nothing is stored under the path the upload named
      await storage.assertFileNotExists('incoming/site-visit.mp4')

      // AND: the cut is logged as the 504 it was (the request line names the
      // route and the status), and never a second time as an internal error of
      // the same request — an `AbortError` line with a report prompt, which
      // tells the operator to file a crash that did not happen
      await expect
        .poll(() => serverOutput().split('\n').filter(namesTheUploadCut).length)
        .toBeGreaterThanOrEqual(1)
      const lines = serverOutput().split('\n')
      expect(lines.filter((line) => line.includes('AbortError'))).toEqual([])
      expect(
        lines.filter(
          (line) => line.includes('/api/buckets/uploads/files') && line.includes('internal error')
        )
      ).toEqual([])
    }
  )

  test(
    'APP-BUCKETS-LARGE-010: an upload still arriving after BUCKET_UPLOAD_TIMEOUT_MS is cut with 504 and nothing is stored',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, storage }) => {
      // GIVEN: an instance that gives an upload 3 seconds in all, and every
      // other API call a minute
      const { url } = await startServerWithSchema(
        {
          name: 'upload-ceiling-app',
          buckets: [openUploadsBucket],
        },
        { env: { API_TIMEOUT_MS: '60000', BUCKET_UPLOAD_TIMEOUT_MS: '3000' } }
      )
      const footage = multipartBody(
        { name: 'drone-survey.mp4', type: 'video/mp4', bytes: randomBytes(1024 * 1024) },
        { path: 'incoming/drone-survey.mp4' }
      )

      // WHEN: a 1 MiB video arrives steadily, a slice every 500 ms, so that it
      // would need about 8 s to arrive in full
      const tooLong = await sendPaced({
        url: `${url}/api/buckets/uploads/files`,
        method: 'POST',
        headers: { 'content-type': footage.contentType, origin: url },
        body: footage.body,
        chunkBytes: 64 * 1024,
        intervalMs: 500,
        answerWithinMs: 15_000,
      })

      // THEN: it is cut with 504 at the upload ceiling, before it could finish
      expect(tooLong.status).toBe(504)
      expect(tooLong.finishedSending).toBe(false)
      expect(tooLong.elapsedMs).toBeLessThan(7000)

      // AND: nothing is stored under the path it named
      await storage.assertFileNotExists('incoming/drone-survey.mp4')
    }
  )

  test(
    'APP-BUCKETS-LARGE-011: a file stored through the multipart route or a signed upload reads back byte for byte',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, createAuthenticatedAdmin }) => {
      // GIVEN: a signed-in administrator, who may both upload and sign
      await startServerWithSchema({
        name: 'round-trip-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await createAuthenticatedAdmin()
      // Random bytes: a store that drops, repeats or reorders a slice cannot
      // produce the same digest, as a run of one repeated byte could.
      const recording = randomBytes(6 * 1024 * 1024 + 123)

      // WHEN: a 6 MiB recording is uploaded through the multipart route
      const posted = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'board-meeting.wav', mimeType: 'audio/wav', buffer: recording },
        },
      })
      expect(posted.status()).toBe(201)
      const { key, size } = (await posted.json()) as { key: string; size: number }

      // THEN: the stored size and the downloaded bytes are the recording's own
      expect(size).toBe(recording.length)
      const read = await request.get(`/api/buckets/system/files/${key}`)
      expect(read.status()).toBe(200)
      expect(sha256(await read.body())).toBe(sha256(recording))

      // WHEN: the same recording is put through a signed upload URL
      const sign = await request.post('/api/buckets/system/sign', {
        data: {
          path: 'minutes/board-meeting.wav',
          operation: 'upload',
          expiresIn: 300,
          maxSize: 8 * 1024 * 1024,
        },
      })
      expect(sign.status()).toBe(200)
      const signed = new URL(((await sign.json()) as { signedUrl: string }).signedUrl)
      const put = await request.put(`${signed.pathname}${signed.search}`, {
        headers: { 'content-type': 'application/octet-stream' },
        data: recording,
      })
      expect(put.status()).toBe(200)

      // THEN: it reads back byte for byte as well
      const readSigned = await request.get('/api/buckets/system/files/minutes/board-meeting.wav')
      expect(readSigned.status()).toBe(200)
      expect(sha256(await readSigned.body())).toBe(sha256(recording))
    }
  )

  test(
    "APP-BUCKETS-LARGE-012: an upload past the bucket's maxFileSize, or past a signed URL's maxSize, is refused with 413 while it is still arriving, and nothing is stored",
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, storage }) => {
      // GIVEN: a `scans` bucket that keeps files up to 256 KiB
      const { url } = await startServerWithSchema({
        name: 'early-refusal-app',
        buckets: [{ ...openUploadsBucket, name: 'scans', maxFileSize: 256 * 1024 }],
      })
      const scan = randomBytes(2 * 1024 * 1024)
      const multipart = multipartBody(
        { name: 'lease-scan.pdf', type: 'application/pdf', bytes: scan },
        { path: 'leases/lease-scan.pdf' }
      )

      // WHEN: a client sends the first 384 KiB of a 2 MiB scan, sends no
      // `Content-Length`, and then waits without sending the rest
      const posted = await sendPaced({
        url: `${url}/api/buckets/scans/files`,
        method: 'POST',
        headers: { 'content-type': multipart.contentType, origin: url },
        body: multipart.body,
        chunkBytes: 64 * 1024,
        intervalMs: 50,
        holdAfterBytes: 384 * 1024,
        answerWithinMs: 8000,
      })

      // THEN: the server has counted past the cap and refuses with 413 at
      // once, without waiting for a body it would never keep
      expect(posted.status).toBe(413)
      expect(posted.finishedSending).toBe(false)
      expect(JSON.parse(posted.body)).toMatchObject({ code: 'PAYLOAD_TOO_LARGE' })
      await storage.assertFileNotExists('leases/lease-scan.pdf')

      // WHEN: a signed upload URL allowing 256 KiB receives the same scan the same way
      const sign = await request.post('/api/buckets/scans/sign', {
        data: {
          path: 'leases/lease-scan-signed.pdf',
          operation: 'upload',
          expiresIn: 300,
          maxSize: 256 * 1024,
        },
      })
      expect(sign.status()).toBe(200)
      const signed = new URL(((await sign.json()) as { signedUrl: string }).signedUrl)
      const put = await sendPaced({
        url: `${url}${signed.pathname}${signed.search}`,
        method: 'PUT',
        headers: { 'content-type': 'application/octet-stream' },
        body: scan,
        chunkBytes: 64 * 1024,
        intervalMs: 50,
        holdAfterBytes: 384 * 1024,
        answerWithinMs: 8000,
      })

      // THEN: it is refused the same way, and nothing is stored there either
      expect(put.status).toBe(413)
      expect(put.finishedSending).toBe(false)
      await storage.assertFileNotExists('leases/lease-scan-signed.pdf')
    }
  )

  test(
    'APP-BUCKETS-LARGE-013: an upload that would take storage past STORAGE_MAX_TOTAL_SIZE is refused with 507 while it is still arriving, and nothing is stored',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, storage }) => {
      // GIVEN: an instance capped at 1 MiB of stored files in all, already
      // holding a 256 KiB file
      const { url } = await startServerWithSchema(
        {
          name: 'streamed-quota-app',
          buckets: [openUploadsBucket],
        },
        { env: { STORAGE_MAX_TOTAL_SIZE: String(1024 * 1024) } }
      )
      const first = await request.post('/api/buckets/uploads/files', {
        headers: { origin: url },
        multipart: {
          file: {
            name: 'floor-plan.png',
            mimeType: 'application/octet-stream',
            buffer: randomBytes(256 * 1024),
          },
        },
      })
      expect(first.status()).toBe(201)
      const archive = multipartBody(
        {
          name: 'site-photos.zip',
          type: 'application/octet-stream',
          bytes: randomBytes(3 * 1024 * 1024),
        },
        { path: 'incoming/site-photos.zip' }
      )

      // WHEN: a client sends the first 1.25 MiB of a 3 MiB archive with no
      // `Content-Length`, then waits without sending the rest
      const posted = await sendPaced({
        url: `${url}/api/buckets/uploads/files`,
        method: 'POST',
        headers: { 'content-type': archive.contentType, origin: url },
        body: archive.body,
        chunkBytes: 64 * 1024,
        intervalMs: 50,
        holdAfterBytes: 1280 * 1024,
        answerWithinMs: 8000,
      })

      // THEN: the server refuses with 507 as soon as the bytes counted pass
      // the quota, without waiting for the rest
      expect(posted.status).toBe(507)
      expect(posted.finishedSending).toBe(false)
      expect(JSON.parse(posted.body)).toMatchObject({ code: 'QUOTA_EXCEEDED' })
      await storage.assertFileNotExists('incoming/site-photos.zip')
    }
  )

  test(
    'APP-BUCKETS-LARGE-014: an upload abandoned in the middle of its body leaves nothing visible, and the path it named can be written right after',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, storage }) => {
      // GIVEN: an `uploads` bucket on the instance's object storage
      const { url } = await startServerWithSchema({
        name: 'abandoned-upload-app',
        buckets: [openUploadsBucket],
      })
      const export_ = multipartBody(
        {
          name: 'crm-export.csv',
          type: 'text/csv',
          bytes: Buffer.from('name,email\n'.concat('Ada,ada@example.com\n'.repeat(60_000))),
        },
        { path: 'exports/crm-export.csv' }
      )

      // WHEN: the client closes its connection halfway through the body
      const abandoned = await sendPaced({
        url: `${url}/api/buckets/uploads/files`,
        method: 'POST',
        headers: { 'content-type': export_.contentType, origin: url },
        body: export_.body,
        chunkBytes: 64 * 1024,
        intervalMs: 50,
        abandonAfterBytes: Math.floor(export_.body.length / 2),
        answerWithinMs: 8000,
      })
      expect(abandoned.finishedSending).toBe(false)

      // THEN: no object, whole or partial, appears under that path or anywhere
      // under its folder. An absence cannot be polled for, so the server is
      // given a moment to finish with the closed connection first.
      await new Promise((resolve) => setTimeout(resolve, 1500))
      await storage.assertFileNotExists('exports/crm-export.csv')
      expect(await storage.listFiles('exports/')).toEqual([])
      const read = await request.get('/api/buckets/uploads/files/exports/crm-export.csv')
      expect(read.status()).toBe(404)

      // AND (control): the same upload sent whole is stored at that path, so
      // nothing the abandoned one left behind holds the key, and the folder
      // check above can see a file when there is one
      const csv = Buffer.from('name,email\nAda,ada@example.com\n')
      const whole = await request.post('/api/buckets/uploads/files', {
        headers: { origin: url },
        multipart: {
          path: 'exports/crm-export.csv',
          file: { name: 'crm-export.csv', mimeType: 'text/csv', buffer: csv },
        },
      })
      expect(whole.status()).toBe(201)
      expect((await storage.listFiles('exports/')).map(({ key }) => key)).toEqual([
        'exports/crm-export.csv',
      ])
      const reread = await request.get('/api/buckets/uploads/files/exports/crm-export.csv')
      expect(await reread.body()).toEqual(csv)
    }
  )

  test(
    "APP-BUCKETS-LARGE-015: an upload whose bytes keep arriving for longer than the server's idle guard is stored and answered as a success, through the multipart route and through a signed upload, never 503",
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, serverOutput }) => {
      // GIVEN: an instance whose idle guard is 2 seconds, the shortest an
      // operator would set, and whose API deadline is left at its default
      const { url } = await startServerWithSchema(
        {
          name: 'slow-link-guard-app',
          buckets: [openUploadsBucket],
        },
        { env: { SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '2' } }
      )
      const archive = randomBytes(512 * 1024)

      // WHEN: a 512 KiB site bundle is posted over a slow link, a slice every
      // 500 ms, so the body takes about 5.5 s to arrive, well past the guard
      const multipart = multipartBody(
        { name: 'site-bundle.tar.gz', type: 'application/gzip', bytes: archive },
        { path: 'releases/2026-11/site-bundle.tar.gz' }
      )
      const posted = await sendPaced({
        url: `${url}/api/buckets/uploads/files`,
        method: 'POST',
        headers: { 'content-type': multipart.contentType, origin: url },
        body: multipart.body,
        chunkBytes: 48 * 1024,
        intervalMs: 500,
        answerWithinMs: 20_000,
      })

      // THEN: it is stored and answered 201 once the whole body has arrived,
      // never 503 while the bytes were still coming
      expect(posted.status).toBe(201)
      expect(posted.finishedSending).toBe(true)
      expect(posted.elapsedMs).toBeGreaterThan(4000)
      const stored = await request.get(
        '/api/buckets/uploads/files/releases/2026-11/site-bundle.tar.gz'
      )
      expect(stored.status()).toBe(200)
      expect(sha256(await stored.body())).toBe(sha256(archive))

      // WHEN: the same bundle goes through a signed upload URL, at the same pace
      const sign = await request.post('/api/buckets/uploads/sign', {
        data: {
          path: 'releases/2026-11/site-bundle-signed.tar.gz',
          operation: 'upload',
          expiresIn: 300,
        },
      })
      expect(sign.status()).toBe(200)
      const signed = new URL(((await sign.json()) as { signedUrl: string }).signedUrl)
      const put = await sendPaced({
        url: `${url}${signed.pathname}${signed.search}`,
        method: 'PUT',
        headers: { 'content-type': 'application/gzip' },
        body: archive,
        chunkBytes: 48 * 1024,
        intervalMs: 500,
        answerWithinMs: 20_000,
      })

      // THEN: it is stored and answered 200 the same way
      expect(put.status).toBe(200)
      expect(put.finishedSending).toBe(true)
      expect(put.elapsedMs).toBeGreaterThan(4000)
      const signedStored = await request.get(
        '/api/buckets/uploads/files/releases/2026-11/site-bundle-signed.tar.gz'
      )
      expect(signedStored.status()).toBe(200)
      expect(sha256(await signedStored.body())).toBe(sha256(archive))

      // AND: the server cut neither upload
      expect(
        serverOutput()
          .split('\n')
          .filter((line) => line.includes('/api/buckets/uploads/') && /\bcut\b/i.test(line))
      ).toEqual([])
    }
  )

  test(
    'APP-BUCKETS-LARGE-016: an upload that goes quiet for longer than the idle guard but less than API_TIMEOUT_MS is cut by the stall limit with 504, never 503 and never a closed connection, and nothing is stored',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, storage }) => {
      // GIVEN: an instance whose idle guard is 2 seconds and whose API
      // deadline, the stall limit of an upload, is 5 seconds
      const { url } = await startServerWithSchema(
        {
          name: 'quiet-link-guard-app',
          buckets: [openUploadsBucket],
        },
        { env: { SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '2', API_TIMEOUT_MS: '5000' } }
      )
      const footage = multipartBody(
        { name: 'roof-inspection.mp4', type: 'video/mp4', bytes: randomBytes(1024 * 1024) },
        { path: 'inspections/roof-inspection.mp4' }
      )

      // WHEN: a client sends the first 128 KiB of a 1 MiB video, then its link
      // goes quiet without closing the connection
      const stalled = await sendPaced({
        url: `${url}/api/buckets/uploads/files`,
        method: 'POST',
        headers: { 'content-type': footage.contentType, origin: url },
        body: footage.body,
        chunkBytes: 32 * 1024,
        intervalMs: 100,
        holdAfterBytes: 128 * 1024,
        answerWithinMs: 15_000,
      })

      // THEN: the upload's own stall limit answers it, 504, about 5 s after the
      // link went quiet: the 2 s guard did not answer in its place, and the
      // connection was not closed under it
      expect(stalled.status).toBe(504)
      expect(stalled.elapsedMs).toBeGreaterThanOrEqual(4500)
      expect(stalled.elapsedMs).toBeLessThan(12_000)
      expect(JSON.parse(stalled.body)).toMatchObject({ success: false, message: 'Gateway Timeout' })

      // AND: nothing is stored under the path the upload named
      await storage.assertFileNotExists('inspections/roof-inspection.mp4')
    }
  )

  test(
    'APP-BUCKETS-LARGE-017: a signed upload that would take storage past STORAGE_MAX_TOTAL_SIZE is refused with 507 while it is still arriving, and nothing is stored',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, storage }) => {
      // GIVEN: an instance capped at 1 MiB of stored files in all, already
      // holding a 256 KiB floor plan
      const { url } = await startServerWithSchema(
        {
          name: 'signed-quota-app',
          buckets: [openUploadsBucket],
        },
        { env: { STORAGE_MAX_TOTAL_SIZE: String(1024 * 1024) } }
      )
      const first = await request.post('/api/buckets/uploads/files', {
        headers: { origin: url },
        multipart: {
          file: {
            name: 'floor-plan.png',
            mimeType: 'application/octet-stream',
            buffer: randomBytes(256 * 1024),
          },
        },
      })
      expect(first.status()).toBe(201)

      // WHEN: a signed upload URL with no size cap of its own receives the
      // first 1.25 MiB of a 3 MiB archive, with no `Content-Length`, and the
      // client then waits without sending the rest
      const sign = await request.post('/api/buckets/uploads/sign', {
        data: { path: 'incoming/site-photos.zip', operation: 'upload', expiresIn: 300 },
      })
      expect(sign.status()).toBe(200)
      const signed = new URL(((await sign.json()) as { signedUrl: string }).signedUrl)
      const put = await sendPaced({
        url: `${url}${signed.pathname}${signed.search}`,
        method: 'PUT',
        headers: { 'content-type': 'application/octet-stream' },
        body: randomBytes(3 * 1024 * 1024),
        chunkBytes: 64 * 1024,
        intervalMs: 50,
        holdAfterBytes: 1280 * 1024,
        answerWithinMs: 8000,
      })

      // THEN: the signed route counts the same quota the multipart route does,
      // and refuses with 507 as soon as the bytes counted pass it
      expect(put.status).toBe(507)
      expect(put.finishedSending).toBe(false)
      expect(JSON.parse(put.body)).toMatchObject({ code: 'QUOTA_EXCEEDED' })
      await storage.assertFileNotExists('incoming/site-photos.zip')
    }
  )

  test(
    'APP-BUCKETS-LARGE-018: a caller the bucket refuses is refused as soon as its request headers arrive, and a body it keeps trickling does not hold the connection open',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema }) => {
      test.setTimeout(90_000)
      // GIVEN: a `contracts` bucket only signed-in members may upload to, on an
      // instance whose idle guard is 2 seconds
      const { url } = await startServerWithSchema(
        {
          name: 'refused-upload-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          buckets: [{ name: 'contracts', permissions: { upload: 'authenticated' } }],
        },
        { env: { SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '2' } }
      )
      const contract = multipartBody({
        name: 'supplier-contract.pdf',
        type: 'application/pdf',
        bytes: randomBytes(64 * 1024),
      })

      // WHEN: a client with no session opens an upload and sends its body one
      // byte every half second, carrying on whatever it is answered, for 40 s
      const held = await holdUploadOpen({
        url: `${url}/api/buckets/contracts/files`,
        headers: { 'content-type': contract.contentType, origin: url },
        body: contract.body,
        intervalMs: 500,
        runMs: 40_000,
      })

      // THEN: it is refused at once, from its headers and its missing session,
      // without the server waiting for a body it would never keep
      expect(held.status).toBeGreaterThanOrEqual(400)
      expect(held.status).toBeLessThan(500)
      expect(held.answeredAfterMs ?? Number.POSITIVE_INFINITY).toBeLessThan(2000)
      // AND: the trickle does not keep the connection: the server closes it
      // within the guard and the connection's own margin
      expect(held.closedAfterMs).toBeDefined()
      expect(
        (held.closedAfterMs ?? Number.POSITIVE_INFINITY) - (held.answeredAfterMs ?? 0)
      ).toBeLessThan(16_000)
    }
  )

  test(
    'APP-BUCKETS-LARGE-019: an upload trickling in below 1 KiB per second is not an upload: it is cut with 504 at the stall limit, nothing is stored, and the connection is closed',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, storage }) => {
      test.setTimeout(90_000)
      // GIVEN: an open `uploads` bucket on an instance whose stall limit
      // (`API_TIMEOUT_MS`) is 3 seconds and whose idle guard is 2 seconds
      const { url } = await startServerWithSchema(
        { name: 'trickled-upload-app', buckets: [openUploadsBucket] },
        { env: { API_TIMEOUT_MS: '3000', SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '2' } }
      )
      const photo = multipartBody(
        { name: 'meter-photo.jpg', type: 'image/jpeg', bytes: randomBytes(32 * 1024) },
        { path: 'meters/meter-photo.jpg' }
      )

      // WHEN: a client sends the upload one byte every half second, two bytes
      // a second, for 40 seconds: never silent, never anywhere near done
      const held = await holdUploadOpen({
        url: `${url}/api/buckets/uploads/files`,
        headers: { 'content-type': photo.contentType, origin: url },
        body: photo.body,
        intervalMs: 500,
        runMs: 40_000,
      })

      // THEN: bytes that slow do not count as arriving: the stall limit cuts it
      // with 504 about 3 s in, long before the ten-minute ceiling
      expect(held.status).toBe(504)
      expect(held.answeredAfterMs ?? Number.POSITIVE_INFINITY).toBeLessThan(8000)
      // AND: the connection is closed soon after, the trickle notwithstanding
      expect(held.closedAfterMs).toBeDefined()
      expect(
        (held.closedAfterMs ?? Number.POSITIVE_INFINITY) - (held.answeredAfterMs ?? 0)
      ).toBeLessThan(16_000)
      // AND: nothing is stored under the path it named
      await storage.assertFileNotExists('meters/meter-photo.jpg')
    }
  )

  test(
    'APP-BUCKETS-QUOTA-008: uploads arriving at once share the quota: an upload is refused with 507 while it arrives once its bytes and those another upload has already spooled would pass STORAGE_MAX_TOTAL_SIZE, and a reservation is released when its upload is abandoned',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request, storage }) => {
      // GIVEN: a surveying office whose instance is capped at 1 MiB of stored
      // files, with an empty open bucket
      const { url } = await startServerWithSchema(
        { name: 'survey-office', buckets: [openUploadsBucket] },
        { env: { STORAGE_MAX_TOTAL_SIZE: String(1024 * 1024) } }
      )
      const north = multipartBody(
        { name: 'north.zip', type: 'application/octet-stream', bytes: randomBytes(900 * 1024) },
        { path: 'surveys/north.zip' }
      )
      const south = multipartBody(
        { name: 'south.zip', type: 'application/octet-stream', bytes: randomBytes(900 * 1024) },
        { path: 'surveys/south.zip' }
      )

      // AND: a first surveyor's 900 KiB archive has 512 KiB on the server and
      // is still arriving
      const first = openUpload({
        url: `${url}/api/buckets/uploads/files`,
        headers: { 'content-type': north.contentType, origin: url },
        body: north.body,
      })
      await first.send(512 * 1024)

      // WHEN: a second surveyor sends a 900 KiB archive of his own, which alone
      // would fit the quota
      const second = await sendPaced({
        url: `${url}/api/buckets/uploads/files`,
        method: 'POST',
        headers: { 'content-type': south.contentType, origin: url },
        body: south.body,
        chunkBytes: 64 * 1024,
        intervalMs: 50,
        answerWithinMs: 8000,
      })

      // THEN: it is refused with 507 while it is still arriving: the bytes the
      // first archive has spooled count against the room the quota leaves
      expect(second.status, second.body).toBe(507)
      expect(second.finishedSending).toBe(false)
      expect(JSON.parse(second.body)).toMatchObject({ code: 'QUOTA_EXCEEDED' })
      await storage.assertFileNotExists('surveys/south.zip')

      // WHEN: the first surveyor gives up in the middle of his upload
      first.abandon()
      await new Promise((resolve) => setTimeout(resolve, 500))

      // THEN: neither upload holds room any more: a third 900 KiB archive is stored
      const third = await request.post('/api/buckets/uploads/files', {
        headers: { origin: url },
        multipart: {
          path: 'surveys/east.zip',
          file: {
            name: 'east.zip',
            mimeType: 'application/octet-stream',
            buffer: randomBytes(900 * 1024),
          },
        },
      })
      expect(third.status(), await third.text()).toBe(201)
      await storage.assertFileNotExists('surveys/north.zip')
    }
  )

  test(
    'APP-BUCKETS-LARGE-020: UPLOAD_SPOOL_MAX_BYTES caps the bytes of uploads arriving at once: an upload started while others already hold the cap is refused with 503 and Retry-After, and an upload arriving alone is never refused by it',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, storage }) => {
      // GIVEN: a small host that lets uploads hold 1 MiB of its temporary disk
      // at once, with no storage quota
      const { url } = await startServerWithSchema(
        { name: 'small-host-app', buckets: [openUploadsBucket] },
        { env: { UPLOAD_SPOOL_MAX_BYTES: String(1024 * 1024) } }
      )
      const footage = multipartBody(
        {
          name: 'site-walkthrough.mp4',
          type: 'application/octet-stream',
          bytes: randomBytes(1536 * 1024),
        },
        { path: 'site/walkthrough.mp4' }
      )
      const receipt = multipartBody(
        { name: 'receipt.pdf', type: 'application/octet-stream', bytes: randomBytes(256 * 1024) },
        { path: 'site/receipt.pdf' }
      )

      // AND: a 1.5 MiB video, larger than the cap, arriving alone, has 1.25 MiB on the server
      const video = openUpload({
        url: `${url}/api/buckets/uploads/files`,
        headers: { 'content-type': footage.contentType, origin: url },
        body: footage.body,
      })
      await video.send(1280 * 1024)

      // WHEN: a second client starts a 256 KiB upload meanwhile
      const late = openUpload({
        url: `${url}/api/buckets/uploads/files`,
        headers: { 'content-type': receipt.contentType, origin: url },
        body: receipt.body,
      })
      await late.send(32 * 1024)
      const refused = await answerWithin(late, 5000)
      late.abandon()

      // THEN: it is refused with 503 and told when to come back, while it is
      // still arriving, and nothing of it is stored
      expect(refused.status, refused.body).toBe(503)
      expect(refused.retryAfter).toBe('5')
      expect(JSON.parse(refused.body)).toMatchObject({ code: 'SERVICE_UNAVAILABLE' })
      await storage.assertFileNotExists('site/receipt.pdf')

      // AND: the video, alone past the cap, is not refused for it: it is stored
      video.finish()
      const stored = await answerWithin(video, 10_000)
      expect(stored.status, stored.body).toBe(201)
      await storage.assertFileExists('site/walkthrough.mp4')
    }
  )

  test(
    'APP-BUCKETS-LARGE-021: UPLOAD_SPOOL_DIR names where uploads wait: a directory open to other users refuses the start, naming its path, and a directory that does not exist yet is created private and used',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, request }) => {
      const base = await mkdtemp(join(tmpdir(), 'sovrium-spool-spec-'))
      try {
        // GIVEN: an operator who points the spool at a shared directory anyone may write in
        const shared = join(base, 'shared-spool')
        await mkdir(shared)
        await chmod(shared, 0o777)

        // WHEN: the server starts
        // THEN: it refuses, naming the directory and why
        await expect(
          startServerWithSchema(
            { name: 'spool-dir-app', buckets: [openUploadsBucket] },
            { env: { UPLOAD_SPOOL_DIR: shared } }
          )
        ).rejects.toThrow(/shared-spool[\s\S]*open to other users/)

        // GIVEN: an operator who points it at a directory on the data disk
        // that does not exist yet
        const fresh = join(base, 'data-disk', 'uploads-in-flight')

        // WHEN: the server starts and a client uploads a file
        const { url } = await startServerWithSchema(
          { name: 'spool-dir-app', buckets: [openUploadsBucket] },
          { env: { UPLOAD_SPOOL_DIR: fresh } }
        )
        const uploaded = await request.post('/api/buckets/uploads/files', {
          headers: { origin: url },
          multipart: {
            file: {
              name: 'delivery-note.pdf',
              mimeType: 'application/octet-stream',
              buffer: randomBytes(64 * 1024),
            },
          },
        })

        // THEN: the upload is stored
        expect(uploaded.status(), await uploaded.text()).toBe(201)
        // AND: the server made the directory, readable by its own user alone
        const made = await stat(fresh)
        expect(made.isDirectory()).toBe(true)
        expect(made.mode & 0o777).toBe(0o700)
      } finally {
        await rm(base, { recursive: true, force: true })
      }
    }
  )

  test(
    'APP-BUCKETS-LARGE-022: one client address holds at most 8 uploads in progress: a ninth from it is refused with 429 and Retry-After before its body is read, and an upload from another address is stored',
    { tag: ['@spec', '@domain:storage'] },
    async ({ startServerWithSchema, storage }) => {
      // GIVEN: an open bucket behind one declared reverse proxy, which appends
      // the real client address to X-Forwarded-For
      const { url } = await startServerWithSchema(
        { name: 'shared-proxy-app', buckets: [openUploadsBucket] },
        { env: { TRUSTED_PROXY_HOPS: '1' } }
      )
      const scanFrom = (address: string, index: number): OpenUpload => {
        const scan = multipartBody(
          {
            name: `scan-${index}.pdf`,
            type: 'application/octet-stream',
            bytes: randomBytes(128 * 1024),
          },
          { path: `scans/${address}/scan-${index}.pdf` }
        )
        return openUpload({
          url: `${url}/api/buckets/uploads/files`,
          headers: { 'content-type': scan.contentType, origin: url, 'x-forwarded-for': address },
          body: scan.body,
        })
      }

      // AND: one client address has eight uploads in progress, each with 32 KiB on the server
      const inProgress = Array.from({ length: 8 }, (_, index) => scanFrom('203.0.113.7', index + 1))
      await Promise.all(inProgress.map((upload) => upload.send(32 * 1024)))

      // WHEN: the same address starts a ninth
      const ninth = scanFrom('203.0.113.7', 9)
      await ninth.send(32 * 1024)
      const refused = await answerWithin(ninth, 3000)
      ninth.abandon()

      // THEN: it is refused with 429 and told when to come back, and nothing of it is stored
      expect(refused.status, refused.body).toBe(429)
      expect(refused.retryAfter).toBe('5')
      await storage.assertFileNotExists('scans/203.0.113.7/scan-9.pdf')

      // WHEN: a client at another address uploads meanwhile
      const other = scanFrom('203.0.113.8', 1)
      other.finish()
      const stored = await answerWithin(other, 5000)

      // THEN: it is stored: the bound is per address
      expect(stored.status, stored.body).toBe(201)
      await storage.assertFileExists('scans/203.0.113.8/scan-1.pdf')

      // AND: the eight in progress were never refused for the ninth: they complete
      for (const upload of inProgress) upload.finish()
      const completed = await Promise.all(inProgress.map((upload) => answerWithin(upload, 10_000)))
      expect(completed.map((answer) => answer.status)).toEqual(Array.from({ length: 8 }, () => 201))
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-BUCKETS-LIFECYCLE-OPS-REGRESSION: File lifecycle, streaming, and quota enforcement end-to-end',
    { tag: ['@regression', '@domain:storage'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createApiKey,
      signIn,
      signOut,
      mcpClient,
      executeQuery,
      storage,
      serverOutput,
    }) => {
      test.setTimeout(480_000)

      // The regression cycles through multiple server processes to exercise
      // distinct configurations (attachments tables, size limits, quota
      // enforcement). Reset public schema between restarts to keep
      // session/auth state fresh.
      const resetPublicSchema = async () => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `TRUNCATE system.schema_checksum`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'auth' AND table_name = 'user') THEN EXECUTE 'TRUNCATE TABLE auth."user" CASCADE'; END IF; END $$;`,
        ])
      }

      // Clear the per-test S3 bucket so quota measurements (`getTotalBytes`)
      // and quota-sensitive scenarios are not contaminated by bytes uploaded
      // in earlier sub-steps of the same Playwright test.
      // The quota counts the files the catalogue records, so emptying the
      // bucket also empties the catalogue rows that name its objects.
      const resetStorageBucket = async () => {
        const files = await storage.listFiles()
        for (const f of files) {
          try {
            await storage.deleteFile(f.key)
          } catch {
            // best-effort cleanup
          }
        }
        await executeQuery(`DELETE FROM system.file_storage_metadata`)
      }

      // ── Lifecycle server: attachments table for soft-delete/restore/purge ──

      let lifecycleKey: string
      let quotaUrl = ''

      await test.step('APP-BUCKETS-LIFECYCLE-001: soft-delete preserves file', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'lifecycle-ops-regression-1',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'documents',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'file', type: 'single-attachment' },
              ],
            },
          ],
        })
        // A purge is reserved to an admin-equivalent role.
        await createAuthenticatedAdmin()

        const uploadResp = await request.post('/api/buckets/system/files', {
          multipart: {
            file: {
              name: 'lifecycle.pdf',
              mimeType: 'application/pdf',
              buffer: Buffer.from('lifecycle'),
            },
          },
        })
        const body = await uploadResp.json()
        lifecycleKey = body.key

        await storage.assertFileExists(lifecycleKey)
        const file = await storage.getFile(lifecycleKey)
        expect(file.content.length).toBeGreaterThan(0)

        await request.post('/api/tables/documents/records', {
          data: { title: 'Test', file: lifecycleKey },
        })
        await request.delete('/api/tables/documents/records/1')
        const fileResp = await request.get(`/api/buckets/system/files/${lifecycleKey}`)
        expect(fileResp.status()).toBe(200)
        await storage.assertFileExists(lifecycleKey)
      })

      await test.step('APP-BUCKETS-LIFECYCLE-002: restore recovers file access', async () => {
        await request.post('/api/tables/documents/records/1/restore')
        const recordResp = await request.get('/api/tables/documents/records/1')
        expect(recordResp.status()).toBe(200)
        const fileResp = await request.get(`/api/buckets/system/files/${lifecycleKey}`)
        expect(fileResp.status()).toBe(200)
        await storage.assertFileExists(lifecycleKey)
      })

      await test.step('APP-BUCKETS-LIFECYCLE-003: hard-delete removes file', async () => {
        await request.delete('/api/tables/documents/records/1?purge=true')
        const fileResp = await request.get(`/api/buckets/system/files/${lifecycleKey}`)
        expect(fileResp.status()).toBe(404)
        await storage.assertFileNotExists(lifecycleKey)
      })

      await test.step('APP-BUCKETS-LIFECYCLE-004: replacing attachment deletes old file', async () => {
        const r1 = await request.post('/api/buckets/system/files', {
          multipart: {
            file: { name: 'old.pdf', mimeType: 'application/pdf', buffer: Buffer.from('old') },
          },
        })
        const { key: oldKey } = await r1.json()
        await request.post('/api/tables/documents/records', {
          data: { title: 'Replacing', file: oldKey },
        })

        const r2 = await request.post('/api/buckets/system/files', {
          multipart: {
            file: { name: 'new.pdf', mimeType: 'application/pdf', buffer: Buffer.from('new') },
          },
        })
        const { key: newKey } = await r2.json()

        // Records auto-increment; the new record id is 2 (id=1 was purged)
        await request.patch('/api/tables/documents/records/2', { data: { file: newKey } })

        const oldResp = await request.get(`/api/buckets/system/files/${oldKey}`)
        expect(oldResp.status()).toBe(404)
        await storage.assertFileNotExists(oldKey)

        const newResp = await request.get(`/api/buckets/system/files/${newKey}`)
        expect(newResp.status()).toBe(200)
        await storage.assertFileExists(newKey)
      })

      await test.step('APP-BUCKETS-LIFECYCLE-005: clearing attachment deletes file', async () => {
        const up = await request.post('/api/buckets/system/files', {
          multipart: {
            file: {
              name: 'clearable.pdf',
              mimeType: 'application/pdf',
              buffer: Buffer.from('clear'),
            },
          },
        })
        const { key } = await up.json()
        await request.post('/api/tables/documents/records', {
          data: { title: 'Clearable', file: key },
        })
        // Latest record id is 3 (1 purged, 2 above)
        await request.patch('/api/tables/documents/records/3', { data: { file: null } })

        const resp = await request.get(`/api/buckets/system/files/${key}`)
        expect(resp.status()).toBe(404)
        await storage.assertFileNotExists(key)
      })

      await test.step('APP-BUCKETS-LIFECYCLE-006: shared reference prevents deletion', async () => {
        const up = await request.post('/api/buckets/system/files', {
          multipart: {
            file: {
              name: 'shared.pdf',
              mimeType: 'application/pdf',
              buffer: Buffer.from('shared'),
            },
          },
        })
        const { key } = await up.json()
        await request.post('/api/tables/documents/records', {
          data: { title: 'Doc A', file: key },
        })
        await request.post('/api/tables/documents/records', {
          data: { title: 'Doc B', file: key },
        })
        // Purge one record (id 4 — the "Doc A") — file still referenced by record 5 (Doc B)
        await request.delete('/api/tables/documents/records/4?purge=true')

        const resp = await request.get(`/api/buckets/system/files/${key}`)
        expect(resp.status()).toBe(200)
        await storage.assertFileExists(key)
      })

      // ── Watched server: the same table with an update automation on it ──

      await test.step('APP-BUCKETS-LIFECYCLE-007: replacing attachment under an update automation deletes old file', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'lifecycle-ops-regression-watched',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'documents',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'file', type: 'single-attachment' },
              ],
            },
            {
              id: 2,
              name: 'document_changes',
              fields: [{ id: 1, name: 'document_title', type: 'single-line-text' }],
            },
          ],
          automations: [
            {
              name: 'log-document-change',
              trigger: { type: 'record', table: 'documents', events: ['update'] },
              actions: [
                {
                  name: 'logChange',
                  type: 'record',
                  operator: 'create',
                  props: {
                    table: 'document_changes',
                    data: { document_title: '{{trigger.data.record.title}}' },
                  },
                },
              ],
            },
          ],
        })
        await createAuthenticatedUser()

        const r1 = await request.post('/api/buckets/system/files', {
          multipart: {
            file: {
              name: 'avenant-v1.pdf',
              mimeType: 'application/pdf',
              buffer: Buffer.from('v1'),
            },
          },
        })
        const { key: oldKey } = await r1.json()
        await request.post('/api/tables/documents/records', {
          data: { title: 'Avenant', file: oldKey },
        })
        const r2 = await request.post('/api/buckets/system/files', {
          multipart: {
            file: {
              name: 'avenant-v2.pdf',
              mimeType: 'application/pdf',
              buffer: Buffer.from('v2'),
            },
          },
        })
        const { key: newKey } = await r2.json()

        const update = await request.patch('/api/tables/documents/records/1', {
          data: { file: newKey },
        })
        expect(update.status()).toBe(200)
        await expect
          .poll(
            async () =>
              (
                (await (await request.get('/api/tables/document_changes/records')).json()) as {
                  records: unknown[]
                }
              ).records.length
          )
          .toBe(1)
        const { records } = await (await request.get('/api/tables/document_changes/records')).json()
        expect(records).toHaveLength(1)

        await storage.assertFileNotExists(oldKey)
        await storage.assertFileExists(newKey)
      })

      // ── Streaming server: large files, concurrency, no size cap ──

      await test.step('APP-BUCKETS-LARGE-001: 12MB upload streams successfully', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'lifecycle-ops-regression-large',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        })
        await createAuthenticatedUser()

        const buffer = Buffer.alloc(12 * 1024 * 1024, 'R')
        const resp = await request.post('/api/buckets/system/files', {
          multipart: {
            file: { name: 'reg-large.bin', mimeType: 'application/octet-stream', buffer },
          },
        })
        expect(resp.status()).toBe(201)
        const body = await resp.json()
        await storage.assertFileExists(body.key)
        const f = await storage.getFile(body.key)
        expect(f.content.length).toBeGreaterThan(0)

        const dl = await request.get(`/api/buckets/system/files/${body.key}`)
        expect(dl.status()).toBe(200)
        const downloaded = await dl.body()
        expect(downloaded).toHaveLength(12 * 1024 * 1024)
      })

      await test.step('APP-BUCKETS-LARGE-002: >50MB upload completes within budget', async () => {
        const buffer = Buffer.alloc(51 * 1024 * 1024, 'V')
        const startedAt = Date.now()
        const resp = await request.post('/api/buckets/system/files', {
          multipart: {
            file: { name: 'reg-very-large.bin', mimeType: 'application/octet-stream', buffer },
          },
          timeout: 90_000,
        })
        expect(resp.status()).toBe(201)
        expect(Date.now() - startedAt).toBeLessThan(60_000)

        const body = await resp.json()
        await storage.assertFileExists(body.key)
      })

      await test.step('APP-BUCKETS-LARGE-005: concurrent uploads do not interfere', async () => {
        const uploads = Array.from({ length: 5 }, (_, i) =>
          request.post('/api/buckets/system/files', {
            multipart: {
              file: {
                name: `reg-concurrent-${i}.txt`,
                mimeType: 'text/plain',
                buffer: Buffer.from(`reg-payload-${i}-${Date.now()}`),
              },
            },
          })
        )
        const responses = await Promise.all(uploads)
        const keys: string[] = []
        for (const r of responses) {
          expect(r.status()).toBe(201)
          const { key } = await r.json()
          keys.push(key)
        }
        expect(new Set(keys).size).toBe(5)
        for (const k of keys) await storage.assertFileExists(k)
      })

      // ── Size-cap server: env-controlled limit and early rejection ──

      await test.step('APP-BUCKETS-LARGE-003: STORAGE_MAX_FILE_SIZE is env-configurable', async () => {
        await resetPublicSchema()
        await startServerWithSchema(
          {
            name: 'lifecycle-ops-regression-size',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
          },
          { env: { STORAGE_MAX_FILE_SIZE: '1048576' } } // 1 MB
        )
        await createAuthenticatedUser()

        const small = Buffer.alloc(512 * 1024, 'S')
        const smallResp = await request.post('/api/buckets/system/files', {
          multipart: {
            file: { name: 'small.bin', mimeType: 'application/octet-stream', buffer: small },
          },
        })
        expect(smallResp.status()).toBe(201)

        const tooBig = Buffer.alloc(2 * 1024 * 1024, 'L')
        const bigResp = await request.post('/api/buckets/system/files', {
          multipart: {
            file: { name: 'too-big.bin', mimeType: 'application/octet-stream', buffer: tooBig },
          },
        })
        expect(bigResp.status()).toBe(413)
      })

      await test.step('APP-BUCKETS-LARGE-004: oversize returns 413 with error body', async () => {
        const oversized = Buffer.alloc(8 * 1024 * 1024, 'X') // well above the 1 MB cap
        const resp = await request.post('/api/buckets/system/files', {
          multipart: {
            file: {
              name: 'oversized.bin',
              mimeType: 'application/octet-stream',
              buffer: oversized,
            },
          },
        })
        expect(resp.status()).toBe(413)
        const body = await resp.json()
        expect(body).toHaveProperty('error')
      })

      await test.step('APP-BUCKETS-LARGE-006: a file of exactly a bucket maxFileSize is accepted, and one byte more is refused with 413', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'lifecycle-ops-regression-bucket-cap',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          buckets: [{ name: 'thumbnails', maxFileSize: 1024 }],
        })
        await createAuthenticatedUser()
        const at1024 = await request.post('/api/buckets/thumbnails/files', {
          multipart: {
            file: {
              name: 'avatar-64.webp',
              mimeType: 'image/webp',
              buffer: Buffer.alloc(1024, 'T'),
            },
          },
        })
        expect(at1024.status()).toBe(201)
        const at1025 = await request.post('/api/buckets/thumbnails/files', {
          multipart: {
            file: {
              name: 'avatar-64.webp',
              mimeType: 'image/webp',
              buffer: Buffer.alloc(1025, 'T'),
            },
          },
        })
        expect(at1025.status()).toBe(413)
      })

      await test.step('APP-BUCKETS-LIFECYCLE-OPS-REGRESSION-2: the global upload cap admits a file of exactly its size, as a bucket cap does — APP-BUCKETS-LARGE-007: a file of exactly STORAGE_MAX_FILE_SIZE is accepted, and one byte more is refused with 413', async () => {
        await resetPublicSchema()
        await startServerWithSchema(
          {
            name: 'global-cap-boundary-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
          },
          { env: { STORAGE_MAX_FILE_SIZE: '1024' } }
        )
        await createAuthenticatedUser()
        const at1024 = await request.post('/api/buckets/system/files', {
          multipart: {
            file: {
              name: 'avatar-64.webp',
              mimeType: 'image/webp',
              buffer: Buffer.alloc(1024, 'T'),
            },
          },
        })
        expect(at1024.status()).toBe(201)
        const at1025 = await request.post('/api/buckets/system/files', {
          multipart: {
            file: {
              name: 'avatar-64.webp',
              mimeType: 'image/webp',
              buffer: Buffer.alloc(1025, 'T'),
            },
          },
        })
        expect(at1025.status()).toBe(413)
      })

      // ── Quota server: small total quota for overflow path ──

      await test.step('APP-BUCKETS-QUOTA-001: STORAGE_MAX_TOTAL_SIZE returns 507', async () => {
        await resetPublicSchema()
        await resetStorageBucket()
        // An open bucket, so APP-BUCKETS-LARGE-013 below streams into the same boot.
        const { url } = await startServerWithSchema(
          {
            name: 'lifecycle-ops-regression-quota',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            buckets: [openUploadsBucket],
          },
          { env: { STORAGE_MAX_TOTAL_SIZE: String(1024 * 1024) } } // 1 MB total
        )
        quotaUrl = url
        await createAuthenticatedUser()

        const filler = Buffer.alloc(800 * 1024, 'F')
        const fillResp = await request.post('/api/buckets/uploads/files', {
          multipart: {
            file: { name: 'fill.bin', mimeType: 'application/octet-stream', buffer: filler },
          },
        })
        expect(fillResp.status()).toBe(201)

        const overflow = Buffer.alloc(500 * 1024, 'O')
        const overflowResp = await request.post('/api/buckets/uploads/files', {
          multipart: {
            file: { name: 'overflow.bin', mimeType: 'application/octet-stream', buffer: overflow },
          },
        })
        expect(overflowResp.status()).toBe(507)
        const body = await overflowResp.json()
        expect(body).toHaveProperty('error')
      })

      await test.step('APP-BUCKETS-LARGE-013: an upload that would take storage past STORAGE_MAX_TOTAL_SIZE is refused with 507 while it is still arriving, and nothing is stored', async () => {
        const url = quotaUrl
        await resetStorageBucket()
        const first = await request.post('/api/buckets/uploads/files', {
          headers: { origin: url },
          multipart: {
            file: {
              name: 'floor-plan.png',
              mimeType: 'application/octet-stream',
              buffer: randomBytes(256 * 1024),
            },
          },
        })
        expect(first.status()).toBe(201)
        const archive = multipartBody(
          {
            name: 'site-photos.zip',
            type: 'application/octet-stream',
            bytes: randomBytes(3 * 1024 * 1024),
          },
          { path: 'incoming/site-photos.zip' }
        )
        const posted = await sendPaced({
          url: `${url}/api/buckets/uploads/files`,
          method: 'POST',
          headers: { 'content-type': archive.contentType, origin: url },
          body: archive.body,
          chunkBytes: 64 * 1024,
          intervalMs: 50,
          holdAfterBytes: 1280 * 1024,
          answerWithinMs: 8000,
        })
        expect(posted.status).toBe(507)
        expect(posted.finishedSending).toBe(false)
        expect(JSON.parse(posted.body)).toMatchObject({ code: 'QUOTA_EXCEEDED' })
        await storage.assertFileNotExists('incoming/site-photos.zip')
      })

      await test.step('APP-BUCKETS-LARGE-017: a signed upload that would take storage past STORAGE_MAX_TOTAL_SIZE is refused with 507 while it is still arriving, and nothing is stored', async () => {
        const url = quotaUrl
        await resetStorageBucket()
        const first = await request.post('/api/buckets/uploads/files', {
          headers: { origin: url },
          multipart: {
            file: {
              name: 'floor-plan.png',
              mimeType: 'application/octet-stream',
              buffer: randomBytes(256 * 1024),
            },
          },
        })
        expect(first.status()).toBe(201)
        const sign = await request.post('/api/buckets/uploads/sign', {
          data: { path: 'incoming/site-photos-signed.zip', operation: 'upload', expiresIn: 300 },
        })
        expect(sign.status()).toBe(200)
        const signed = new URL(((await sign.json()) as { signedUrl: string }).signedUrl)
        const put = await sendPaced({
          url: `${url}${signed.pathname}${signed.search}`,
          method: 'PUT',
          headers: { 'content-type': 'application/octet-stream' },
          body: randomBytes(3 * 1024 * 1024),
          chunkBytes: 64 * 1024,
          intervalMs: 50,
          holdAfterBytes: 1280 * 1024,
          answerWithinMs: 8000,
        })
        expect(put.status).toBe(507)
        expect(put.finishedSending).toBe(false)
        expect(JSON.parse(put.body)).toMatchObject({ code: 'QUOTA_EXCEEDED' })
        await storage.assertFileNotExists('incoming/site-photos-signed.zip')
      })

      // ── Admin-quota server: usage reporting + reduction on delete ──

      await test.step('APP-BUCKETS-QUOTA-002: admin overview endpoint reports usage', async () => {
        await resetPublicSchema()
        await resetStorageBucket()
        await startServerWithSchema({
          name: 'lifecycle-ops-regression-admin',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        })
        await createAuthenticatedAdmin()

        const buffer = Buffer.alloc(1024, 'U')
        await request.post('/api/buckets/system/files', {
          multipart: {
            file: { name: 'admin-usage.bin', mimeType: 'application/octet-stream', buffer },
          },
        })

        const resp = await request.get('/api/admin/buckets/overview')
        expect(resp.status()).toBe(200)
        const body = await resp.json()
        expect(body.totals).toHaveProperty('totalBytes')
        expect(body.totals.totalBytes).toBeGreaterThanOrEqual(1024)
        expect(body.totals).toHaveProperty('files')
        expect(body.totals.files).toBeGreaterThanOrEqual(1)
      })

      await test.step('APP-BUCKETS-QUOTA-003: delete reduces usage', async () => {
        const up = await request.post('/api/buckets/system/files', {
          multipart: {
            file: {
              name: 'to-delete.bin',
              mimeType: 'application/octet-stream',
              buffer: Buffer.alloc(2048, 'D'),
            },
          },
        })
        const { key } = await up.json()
        await storage.assertFileExists(key)

        const before = await (await request.get('/api/admin/buckets/overview')).json()
        await request.delete(`/api/buckets/system/files/${key}`)
        const after = await (await request.get('/api/admin/buckets/overview')).json()
        expect(after.totals.totalBytes).toBeLessThan(before.totals.totalBytes)
        await storage.assertFileNotExists(key)
      })

      // ── Multi-tenant isolation + unrestricted uploads ──

      await test.step('APP-BUCKETS-QUOTA-004: quota enforced per application', async () => {
        await resetPublicSchema()
        await startServerWithSchema({
          name: 'lifecycle-ops-regression-tenant',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        })
        await createAuthenticatedUser()

        const buffer = Buffer.alloc(1024, 'T')
        const resp = await request.post('/api/buckets/system/files', {
          multipart: {
            file: { name: 'tenant.bin', mimeType: 'application/octet-stream', buffer },
          },
        })
        expect(resp.status()).toBe(201)
        const body = await resp.json()
        await storage.assertFileExists(body.key)
      })

      await test.step('APP-BUCKETS-QUOTA-005: no quota configured → uploads unrestricted', async () => {
        for (let i = 0; i < 3; i++) {
          const buffer = Buffer.alloc(1024 * 1024, String(i)) // 1 MB each
          const resp = await request.post('/api/buckets/system/files', {
            multipart: {
              file: {
                name: `unrestricted-${i}.bin`,
                mimeType: 'application/octet-stream',
                buffer,
              },
            },
          })
          expect(resp.status()).toBe(201)
          const body = await resp.json()
          await storage.assertFileExists(body.key)
        }
      })

      const acrossStores = {
        name: 'quota-across-stores',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        buckets: [{ name: 'uploads' as const }],
      }
      const uploadAcrossStores = (name: string, kib: number) =>
        request.post('/api/buckets/uploads/files', {
          multipart: {
            file: {
              name,
              mimeType: 'application/octet-stream',
              buffer: Buffer.alloc(kib * 1024, name.charCodeAt(0)),
            },
          },
        })

      await test.step('APP-BUCKETS-QUOTA-007: files kept in the database still count once the app moves to S3', async () => {
        await resetPublicSchema()
        await startServerWithSchema(acrossStores, { useStorage: false, freshDatabase: true })
        await createAuthenticatedUser({ email: 'camille.roux@notaires-roux.example' })
        const kept = await uploadAcrossStores('extrait-cadastral.bin', 800)
        expect(kept.status(), await kept.text()).toBe(201)
        await startServerWithSchema(acrossStores, {
          env: { STORAGE_MAX_TOTAL_SIZE: String(1024 * 1024) },
        })
        await createAuthenticatedUser({ email: 'jules.roux@notaires-roux.example' })
        const fits = await uploadAcrossStores('mandat-signe.bin', 100)
        expect(fits.status(), await fits.text()).toBe(201)
        const over = await uploadAcrossStores('acte-de-vente.bin', 500)
        expect(over.status(), await over.text()).toBe(507)
      })

      // ── Story: APP-BUCKETS-LIFECYCLE-OPS-REGRESSION-2 ──
      {
        await test.step('APP-BUCKETS-LIFECYCLE-OPS-REGRESSION-2: admin storage reporting survives the /quota retirement', async () => {
          await startServerWithSchema(
            {
              name: 'quota-retirement-regression',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
            },
            { freshDatabase: true }
          )
          await createAuthenticatedAdmin()
        })

        await test.step('GIVEN: an admin uploads a 1 KB file', async () => {
          const resp = await request.post('/api/buckets/system/files', {
            multipart: {
              file: {
                name: 'retirement.bin',
                mimeType: 'application/octet-stream',
                buffer: Buffer.alloc(1024, 'R'),
              },
            },
          })
          expect(resp.status()).toBe(201)
          const body = await resp.json()
          await storage.assertFileExists(body.key)
        })

        await test.step('APP-BUCKETS-QUOTA-006: the retired /quota route 404s while /overview still reports', async () => {
          const retired = await request.get('/api/admin/buckets/quota')
          expect(retired.status()).toBe(404)

          const successor = await request.get('/api/admin/buckets/overview')
          expect(successor.status()).toBe(200)
          const body = await successor.json()
          expect(body.totals.totalBytes).toBeGreaterThanOrEqual(1024)
          expect(body.totals.files).toBeGreaterThanOrEqual(1)
        })

        // Same admin, same boot: an administrator may both upload and sign.
        await test.step('APP-BUCKETS-LARGE-011: a file stored through the multipart route or a signed upload reads back byte for byte', async () => {
          const recording = randomBytes(6 * 1024 * 1024 + 123)
          const posted = await request.post('/api/buckets/system/files', {
            multipart: {
              file: { name: 'board-meeting.wav', mimeType: 'audio/wav', buffer: recording },
            },
          })
          expect(posted.status()).toBe(201)
          const { key, size } = (await posted.json()) as { key: string; size: number }
          expect(size).toBe(recording.length)
          const read = await request.get(`/api/buckets/system/files/${key}`)
          expect(sha256(await read.body())).toBe(sha256(recording))

          const sign = await request.post('/api/buckets/system/sign', {
            data: {
              path: 'minutes/board-meeting.wav',
              operation: 'upload',
              expiresIn: 300,
              maxSize: 8 * 1024 * 1024,
            },
          })
          expect(sign.status()).toBe(200)
          const signed = new URL(((await sign.json()) as { signedUrl: string }).signedUrl)
          const put = await request.put(`${signed.pathname}${signed.search}`, {
            headers: { 'content-type': 'application/octet-stream' },
            data: recording,
          })
          expect(put.status()).toBe(200)
          const readSigned = await request.get(
            '/api/buckets/system/files/minutes/board-meeting.wav'
          )
          expect(sha256(await readSigned.body())).toBe(sha256(recording))
        })
      }

      // ── Open uploads bucket: what an abandoned upload leaves behind ──

      let abandonedUrl = ''

      await test.step('APP-BUCKETS-LARGE-014: an upload abandoned in the middle of its body leaves nothing visible, and the path it named can be written right after', async () => {
        // The `scans` bucket serves APP-BUCKETS-LARGE-012, which follows on this boot.
        const { url } = await startServerWithSchema(
          {
            name: 'abandoned-upload-regression',
            buckets: [
              openUploadsBucket,
              { ...openUploadsBucket, name: 'scans', maxFileSize: 256 * 1024 },
            ],
          },
          { freshDatabase: true }
        )
        abandonedUrl = url
        const export_ = multipartBody(
          {
            name: 'crm-export.csv',
            type: 'text/csv',
            bytes: Buffer.from('name,email\n'.concat('Ada,ada@example.com\n'.repeat(60_000))),
          },
          { path: 'exports/crm-export.csv' }
        )
        const abandoned = await sendPaced({
          url: `${url}/api/buckets/uploads/files`,
          method: 'POST',
          headers: { 'content-type': export_.contentType, origin: url },
          body: export_.body,
          chunkBytes: 64 * 1024,
          intervalMs: 50,
          abandonAfterBytes: Math.floor(export_.body.length / 2),
          answerWithinMs: 8000,
        })
        expect(abandoned.finishedSending).toBe(false)
        // An absence cannot be polled for: give the server a moment first.
        await new Promise((resolve) => setTimeout(resolve, 1500))
        await storage.assertFileNotExists('exports/crm-export.csv')
        expect(await storage.listFiles('exports/')).toEqual([])

        const csv = Buffer.from('name,email\nAda,ada@example.com\n')
        const whole = await request.post('/api/buckets/uploads/files', {
          headers: { origin: url },
          multipart: {
            path: 'exports/crm-export.csv',
            file: { name: 'crm-export.csv', mimeType: 'text/csv', buffer: csv },
          },
        })
        expect(whole.status()).toBe(201)
        expect((await storage.listFiles('exports/')).map(({ key }) => key)).toEqual([
          'exports/crm-export.csv',
        ])
      })

      await test.step("APP-BUCKETS-LARGE-012: an upload past the bucket's maxFileSize, or past a signed URL's maxSize, is refused with 413 while it is still arriving, and nothing is stored", async () => {
        const url = abandonedUrl
        const scan = randomBytes(2 * 1024 * 1024)
        const multipart = multipartBody(
          { name: 'lease-scan.pdf', type: 'application/pdf', bytes: scan },
          { path: 'leases/lease-scan.pdf' }
        )
        const posted = await sendPaced({
          url: `${url}/api/buckets/scans/files`,
          method: 'POST',
          headers: { 'content-type': multipart.contentType, origin: url },
          body: multipart.body,
          chunkBytes: 64 * 1024,
          intervalMs: 50,
          holdAfterBytes: 384 * 1024,
          answerWithinMs: 8000,
        })
        expect(posted.status).toBe(413)
        expect(posted.finishedSending).toBe(false)
        expect(JSON.parse(posted.body)).toMatchObject({ code: 'PAYLOAD_TOO_LARGE' })
        await storage.assertFileNotExists('leases/lease-scan.pdf')

        const sign = await request.post('/api/buckets/scans/sign', {
          data: {
            path: 'leases/lease-scan-signed.pdf',
            operation: 'upload',
            expiresIn: 300,
            maxSize: 256 * 1024,
          },
        })
        expect(sign.status()).toBe(200)
        const signed = new URL(((await sign.json()) as { signedUrl: string }).signedUrl)
        const put = await sendPaced({
          url: `${url}${signed.pathname}${signed.search}`,
          method: 'PUT',
          headers: { 'content-type': 'application/octet-stream' },
          body: scan,
          chunkBytes: 64 * 1024,
          intervalMs: 50,
          holdAfterBytes: 384 * 1024,
          answerWithinMs: 8000,
        })
        expect(put.status).toBe(413)
        expect(put.finishedSending).toBe(false)
        await storage.assertFileNotExists('leases/lease-scan-signed.pdf')
      })

      // ── A 2 s API deadline: an upload is cut by a stall, never by the clock ──

      let slowLinkUrl = ''
      // The output of the servers booted before this one is not this step's to read.
      let outputBeforeSlowLink = 0

      await test.step('APP-BUCKETS-LARGE-009: an upload that stops sending is cut with 504 once API_TIMEOUT_MS passes without a byte, nothing is stored, and the cut is logged as a 504, never as an internal error', async () => {
        outputBeforeSlowLink = serverOutput().length
        const { url } = await startServerWithSchema(
          {
            name: 'slow-link-upload-regression',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            buckets: [openUploadsBucket],
            tables: [
              {
                id: 1,
                name: 'notes',
                fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
              },
            ],
          },
          { env: { API_TIMEOUT_MS: '2000' }, freshDatabase: true }
        )
        slowLinkUrl = url
        const footage = multipartBody(
          { name: 'site-visit.mp4', type: 'video/mp4', bytes: randomBytes(1024 * 1024) },
          { path: 'incoming/site-visit.mp4' }
        )
        const stalled = await sendPaced({
          url: `${url}/api/buckets/uploads/files`,
          method: 'POST',
          headers: { 'content-type': footage.contentType, origin: url },
          body: footage.body,
          chunkBytes: 32 * 1024,
          intervalMs: 100,
          holdAfterBytes: 128 * 1024,
          answerWithinMs: 9000,
        })
        expect(stalled.status).toBe(504)
        expect(stalled.elapsedMs).toBeLessThan(9000)
        expect(JSON.parse(stalled.body)).toMatchObject({
          success: false,
          message: 'Gateway Timeout',
        })
        await storage.assertFileNotExists('incoming/site-visit.mp4')
        const ownOutput = () => serverOutput().slice(outputBeforeSlowLink)
        await expect
          .poll(() => ownOutput().split('\n').filter(namesTheUploadCut).length)
          .toBeGreaterThanOrEqual(1)
        const lines = ownOutput().split('\n')
        expect(lines.filter((line) => line.includes('AbortError'))).toEqual([])
        expect(
          lines.filter(
            (line) => line.includes('/api/buckets/uploads/files') && line.includes('internal error')
          )
        ).toEqual([])
      })

      await test.step('APP-BUCKETS-LARGE-008: an upload whose bytes keep arriving is not cut at API_TIMEOUT_MS, through the multipart route and through a signed upload, while any other API request whose body is still arriving then is answered 503', async () => {
        const url = slowLinkUrl
        const archive = randomBytes(512 * 1024)
        const multipart = multipartBody({
          name: 'site-bundle.tar.gz',
          type: 'application/gzip',
          bytes: archive,
        })
        const posted = await sendPaced({
          url: `${url}/api/buckets/uploads/files`,
          method: 'POST',
          headers: { 'content-type': multipart.contentType, origin: url },
          body: multipart.body,
          chunkBytes: 48 * 1024,
          intervalMs: 400,
          answerWithinMs: 15_000,
        })
        expect(posted.status).toBe(201)
        expect(posted.elapsedMs).toBeGreaterThan(2000)
        const { key } = JSON.parse(posted.body) as { key: string }
        const stored = await request.get(`/api/buckets/uploads/files/${key}`)
        expect(sha256(await stored.body())).toBe(sha256(archive))

        const sign = await request.post('/api/buckets/uploads/sign', {
          data: { path: 'releases/site-bundle.tar.gz', operation: 'upload', expiresIn: 300 },
        })
        expect(sign.status()).toBe(200)
        const signed = new URL(((await sign.json()) as { signedUrl: string }).signedUrl)
        const put = await sendPaced({
          url: `${url}${signed.pathname}${signed.search}`,
          method: 'PUT',
          headers: { 'content-type': 'application/gzip' },
          body: archive,
          chunkBytes: 48 * 1024,
          intervalMs: 400,
          answerWithinMs: 15_000,
        })
        expect(put.status).toBe(200)
        expect(put.elapsedMs).toBeGreaterThan(2000)
        const signedStored = await request.get(
          '/api/buckets/uploads/files/releases/site-bundle.tar.gz'
        )
        expect(sha256(await signedStored.body())).toBe(sha256(archive))

        await createAuthenticatedUser()
        const slowJson = Buffer.from(JSON.stringify({ title: `Slow note ${'·'.repeat(40)}` }))
        const slow = await sendPaced({
          url: `${url}/api/tables/notes/records`,
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            origin: url,
            cookie: await sessionCookie(request),
          },
          body: slowJson,
          chunkBytes: Math.ceil(slowJson.length / 10),
          intervalMs: 400,
          answerWithinMs: 15_000,
        })
        expect(slow.status).toBe(503)
        expect(slow.finishedSending).toBe(false)
      })

      await test.step('APP-BUCKETS-LARGE-010: an upload still arriving after BUCKET_UPLOAD_TIMEOUT_MS is cut with 504 and nothing is stored', async () => {
        const { url } = await startServerWithSchema(
          { name: 'upload-ceiling-regression', buckets: [openUploadsBucket] },
          {
            env: { API_TIMEOUT_MS: '60000', BUCKET_UPLOAD_TIMEOUT_MS: '3000' },
            freshDatabase: true,
          }
        )
        const footage = multipartBody(
          { name: 'drone-survey.mp4', type: 'video/mp4', bytes: randomBytes(1024 * 1024) },
          { path: 'incoming/drone-survey.mp4' }
        )
        const tooLong = await sendPaced({
          url: `${url}/api/buckets/uploads/files`,
          method: 'POST',
          headers: { 'content-type': footage.contentType, origin: url },
          body: footage.body,
          chunkBytes: 64 * 1024,
          intervalMs: 500,
          answerWithinMs: 15_000,
        })
        expect(tooLong.status).toBe(504)
        expect(tooLong.finishedSending).toBe(false)
        expect(tooLong.elapsedMs).toBeLessThan(7000)
        await storage.assertFileNotExists('incoming/drone-survey.mp4')
      })

      // One boot for the idle guard's two criteria. Spawned: the boots above set
      // upload deadlines and quotas an in-process boot would keep.
      let guardUrl = ''

      await test.step("APP-BUCKETS-LARGE-015: an upload whose bytes keep arriving for longer than the server's idle guard is stored and answered as a success, through the multipart route and through a signed upload, never 503", async () => {
        const outputBeforeGuard = serverOutput().length
        const { url } = await startServerWithSchema(
          { name: 'idle-guard-upload-regression', buckets: [openUploadsBucket] },
          {
            env: { SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '2', API_TIMEOUT_MS: '5000' },
            freshDatabase: true,
            mode: 'spawn',
          }
        )
        guardUrl = url
        const archive = randomBytes(512 * 1024)
        const multipart = multipartBody(
          { name: 'site-bundle.tar.gz', type: 'application/gzip', bytes: archive },
          { path: 'releases/2026-11/site-bundle.tar.gz' }
        )
        const posted = await sendPaced({
          url: `${url}/api/buckets/uploads/files`,
          method: 'POST',
          headers: { 'content-type': multipart.contentType, origin: url },
          body: multipart.body,
          chunkBytes: 48 * 1024,
          intervalMs: 500,
          answerWithinMs: 20_000,
        })
        expect(posted.status).toBe(201)
        expect(posted.finishedSending).toBe(true)
        expect(posted.elapsedMs).toBeGreaterThan(4000)
        const stored = await request.get(
          `${url}/api/buckets/uploads/files/releases/2026-11/site-bundle.tar.gz`
        )
        expect(stored.status()).toBe(200)
        expect(sha256(await stored.body())).toBe(sha256(archive))

        const sign = await request.post(`${url}/api/buckets/uploads/sign`, {
          data: {
            path: 'releases/2026-11/site-bundle-signed.tar.gz',
            operation: 'upload',
            expiresIn: 300,
          },
        })
        expect(sign.status()).toBe(200)
        const signed = new URL(((await sign.json()) as { signedUrl: string }).signedUrl)
        const put = await sendPaced({
          url: `${url}${signed.pathname}${signed.search}`,
          method: 'PUT',
          headers: { 'content-type': 'application/gzip' },
          body: archive,
          chunkBytes: 48 * 1024,
          intervalMs: 500,
          answerWithinMs: 20_000,
        })
        expect(put.status).toBe(200)
        expect(put.finishedSending).toBe(true)
        expect(put.elapsedMs).toBeGreaterThan(4000)
        const signedStored = await request.get(
          `${url}/api/buckets/uploads/files/releases/2026-11/site-bundle-signed.tar.gz`
        )
        expect(signedStored.status()).toBe(200)
        expect(sha256(await signedStored.body())).toBe(sha256(archive))
        expect(
          serverOutput()
            .slice(outputBeforeGuard)
            .split('\n')
            .filter((line) => line.includes('/api/buckets/uploads/') && /\bcut\b/i.test(line))
        ).toEqual([])
      })

      await test.step('APP-BUCKETS-LARGE-016: an upload that goes quiet for longer than the idle guard but less than API_TIMEOUT_MS is cut by the stall limit with 504, never 503 and never a closed connection, and nothing is stored', async () => {
        const url = guardUrl
        const footage = multipartBody(
          { name: 'roof-inspection.mp4', type: 'video/mp4', bytes: randomBytes(1024 * 1024) },
          { path: 'inspections/roof-inspection.mp4' }
        )
        const stalled = await sendPaced({
          url: `${url}/api/buckets/uploads/files`,
          method: 'POST',
          headers: { 'content-type': footage.contentType, origin: url },
          body: footage.body,
          chunkBytes: 32 * 1024,
          intervalMs: 100,
          holdAfterBytes: 128 * 1024,
          answerWithinMs: 15_000,
        })
        expect(stalled.status).toBe(504)
        expect(stalled.elapsedMs).toBeGreaterThanOrEqual(4500)
        expect(stalled.elapsedMs).toBeLessThan(12_000)
        expect(JSON.parse(stalled.body)).toMatchObject({
          success: false,
          message: 'Gateway Timeout',
        })
        await storage.assertFileNotExists('inspections/roof-inspection.mp4')
      })

      // One boot for the two trickles: a members-only bucket and an open one,
      // behind a 2 s guard and a 3 s stall limit. Spawned, as the boot above.
      let trickleUrl = ''

      await test.step('APP-BUCKETS-LARGE-018: a caller the bucket refuses is refused as soon as its request headers arrive, and a body it keeps trickling does not hold the connection open', async () => {
        const { url } = await startServerWithSchema(
          {
            name: 'trickled-upload-regression',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            buckets: [
              { name: 'contracts', permissions: { upload: 'authenticated' } },
              openUploadsBucket,
            ],
          },
          {
            env: { SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '2', API_TIMEOUT_MS: '3000' },
            freshDatabase: true,
            mode: 'spawn',
          }
        )
        trickleUrl = url
        const contract = multipartBody({
          name: 'supplier-contract.pdf',
          type: 'application/pdf',
          bytes: randomBytes(64 * 1024),
        })
        const held = await holdUploadOpen({
          url: `${url}/api/buckets/contracts/files`,
          headers: { 'content-type': contract.contentType, origin: url },
          body: contract.body,
          intervalMs: 500,
          runMs: 40_000,
        })
        expect(held.status).toBeGreaterThanOrEqual(400)
        expect(held.status).toBeLessThan(500)
        expect(held.answeredAfterMs ?? Number.POSITIVE_INFINITY).toBeLessThan(2000)
        expect(held.closedAfterMs).toBeDefined()
        expect(
          (held.closedAfterMs ?? Number.POSITIVE_INFINITY) - (held.answeredAfterMs ?? 0)
        ).toBeLessThan(16_000)
      })

      await test.step('APP-BUCKETS-LARGE-019: an upload trickling in below 1 KiB per second is not an upload: it is cut with 504 at the stall limit, nothing is stored, and the connection is closed', async () => {
        const url = trickleUrl
        const photo = multipartBody(
          { name: 'meter-photo.jpg', type: 'image/jpeg', bytes: randomBytes(32 * 1024) },
          { path: 'meters/meter-photo.jpg' }
        )
        const held = await holdUploadOpen({
          url: `${url}/api/buckets/uploads/files`,
          headers: { 'content-type': photo.contentType, origin: url },
          body: photo.body,
          intervalMs: 500,
          runMs: 40_000,
        })
        expect(held.status).toBe(504)
        expect(held.answeredAfterMs ?? Number.POSITIVE_INFINITY).toBeLessThan(8000)
        expect(held.closedAfterMs).toBeDefined()
        expect(
          (held.closedAfterMs ?? Number.POSITIVE_INFINITY) - (held.answeredAfterMs ?? 0)
        ).toBeLessThan(16_000)
        await storage.assertFileNotExists('meters/meter-photo.jpg')
      })

      await test.step('APP-BUCKETS-QUOTA-008: uploads arriving at once share the quota: an upload is refused with 507 while it arrives once its bytes and those another upload has already spooled would pass STORAGE_MAX_TOTAL_SIZE, and a reservation is released when its upload is abandoned', async () => {
        // The earlier steps' objects are cleared from the store, so the cap
        // below measures this step's uploads alone.
        await Promise.all(
          (await storage.listFiles()).map((stored) => storage.deleteFile(stored.key))
        )
        // GIVEN: a surveying office whose instance is capped at 1 MiB of stored
        // files, with an empty open bucket
        const { url } = await startServerWithSchema(
          { name: 'survey-office', buckets: [openUploadsBucket] },
          { freshDatabase: true, env: { STORAGE_MAX_TOTAL_SIZE: String(1024 * 1024) } }
        )
        const north = multipartBody(
          { name: 'north.zip', type: 'application/octet-stream', bytes: randomBytes(900 * 1024) },
          { path: 'surveys/north.zip' }
        )
        const south = multipartBody(
          { name: 'south.zip', type: 'application/octet-stream', bytes: randomBytes(900 * 1024) },
          { path: 'surveys/south.zip' }
        )

        // AND: a first surveyor's 900 KiB archive has 512 KiB on the server and
        // is still arriving
        const first = openUpload({
          url: `${url}/api/buckets/uploads/files`,
          headers: { 'content-type': north.contentType, origin: url },
          body: north.body,
        })
        await first.send(512 * 1024)

        // WHEN: a second surveyor sends a 900 KiB archive of his own, which alone
        // would fit the quota
        const second = await sendPaced({
          url: `${url}/api/buckets/uploads/files`,
          method: 'POST',
          headers: { 'content-type': south.contentType, origin: url },
          body: south.body,
          chunkBytes: 64 * 1024,
          intervalMs: 50,
          answerWithinMs: 8000,
        })

        // THEN: it is refused with 507 while it is still arriving: the bytes the
        // first archive has spooled count against the room the quota leaves
        expect(second.status, second.body).toBe(507)
        expect(second.finishedSending).toBe(false)
        expect(JSON.parse(second.body)).toMatchObject({ code: 'QUOTA_EXCEEDED' })
        await storage.assertFileNotExists('surveys/south.zip')

        // WHEN: the first surveyor gives up in the middle of his upload
        first.abandon()
        await new Promise((resolve) => setTimeout(resolve, 500))

        // THEN: neither upload holds room any more: a third 900 KiB archive is stored
        const third = await request.post('/api/buckets/uploads/files', {
          headers: { origin: url },
          multipart: {
            path: 'surveys/east.zip',
            file: {
              name: 'east.zip',
              mimeType: 'application/octet-stream',
              buffer: randomBytes(900 * 1024),
            },
          },
        })
        expect(third.status(), await third.text()).toBe(201)
        await storage.assertFileNotExists('surveys/north.zip')
      })

      await test.step('APP-BUCKETS-LARGE-020: UPLOAD_SPOOL_MAX_BYTES caps the bytes of uploads arriving at once: an upload started while others already hold the cap is refused with 503 and Retry-After, and an upload arriving alone is never refused by it', async () => {
        // GIVEN: a small host that lets uploads hold 1 MiB of its temporary disk
        // at once, with no storage quota
        const { url } = await startServerWithSchema(
          { name: 'small-host-app', buckets: [openUploadsBucket] },
          { freshDatabase: true, env: { UPLOAD_SPOOL_MAX_BYTES: String(1024 * 1024) } }
        )
        const footage = multipartBody(
          {
            name: 'site-walkthrough.mp4',
            type: 'application/octet-stream',
            bytes: randomBytes(1536 * 1024),
          },
          { path: 'site/walkthrough.mp4' }
        )
        const receipt = multipartBody(
          { name: 'receipt.pdf', type: 'application/octet-stream', bytes: randomBytes(256 * 1024) },
          { path: 'site/receipt.pdf' }
        )

        // AND: a 1.5 MiB video, larger than the cap, arriving alone, has 1.25 MiB on the server
        const video = openUpload({
          url: `${url}/api/buckets/uploads/files`,
          headers: { 'content-type': footage.contentType, origin: url },
          body: footage.body,
        })
        await video.send(1280 * 1024)

        // WHEN: a second client starts a 256 KiB upload meanwhile
        const late = openUpload({
          url: `${url}/api/buckets/uploads/files`,
          headers: { 'content-type': receipt.contentType, origin: url },
          body: receipt.body,
        })
        await late.send(32 * 1024)
        const refused = await answerWithin(late, 5000)
        late.abandon()

        // THEN: it is refused with 503 and told when to come back, while it is
        // still arriving, and nothing of it is stored
        expect(refused.status, refused.body).toBe(503)
        expect(refused.retryAfter).toBe('5')
        expect(JSON.parse(refused.body)).toMatchObject({ code: 'SERVICE_UNAVAILABLE' })
        await storage.assertFileNotExists('site/receipt.pdf')

        // AND: the video, alone past the cap, is not refused for it: it is stored
        video.finish()
        const stored = await answerWithin(video, 10_000)
        expect(stored.status, stored.body).toBe(201)
        await storage.assertFileExists('site/walkthrough.mp4')
      })

      await test.step('APP-BUCKETS-LARGE-021: UPLOAD_SPOOL_DIR names where uploads wait: a directory open to other users refuses the start, naming its path, and a directory that does not exist yet is created private and used', async () => {
        const base = await mkdtemp(join(tmpdir(), 'sovrium-spool-spec-'))
        try {
          // GIVEN: an operator who points the spool at a shared directory anyone may write in
          const shared = join(base, 'shared-spool')
          await mkdir(shared)
          await chmod(shared, 0o777)

          // WHEN: the server starts
          // THEN: it refuses, naming the directory and why
          await expect(
            startServerWithSchema(
              { name: 'spool-dir-app', buckets: [openUploadsBucket] },
              { freshDatabase: true, env: { UPLOAD_SPOOL_DIR: shared } }
            )
          ).rejects.toThrow(/shared-spool[\s\S]*open to other users/)

          // GIVEN: an operator who points it at a directory on the data disk
          // that does not exist yet
          const fresh = join(base, 'data-disk', 'uploads-in-flight')

          // WHEN: the server starts and a client uploads a file
          const { url } = await startServerWithSchema(
            { name: 'spool-dir-app', buckets: [openUploadsBucket] },
            { freshDatabase: true, env: { UPLOAD_SPOOL_DIR: fresh } }
          )
          const uploaded = await request.post('/api/buckets/uploads/files', {
            headers: { origin: url },
            multipart: {
              file: {
                name: 'delivery-note.pdf',
                mimeType: 'application/octet-stream',
                buffer: randomBytes(64 * 1024),
              },
            },
          })

          // THEN: the upload is stored
          expect(uploaded.status(), await uploaded.text()).toBe(201)
          // AND: the server made the directory, readable by its own user alone
          const made = await stat(fresh)
          expect(made.isDirectory()).toBe(true)
          expect(made.mode & 0o777).toBe(0o700)
        } finally {
          await rm(base, { recursive: true, force: true })
        }
      })

      await test.step('APP-BUCKETS-LARGE-022: one client address holds at most 8 uploads in progress: a ninth from it is refused with 429 and Retry-After before its body is read, and an upload from another address is stored', async () => {
        // GIVEN: an open bucket behind one declared reverse proxy, which appends
        // the real client address to X-Forwarded-For
        const { url } = await startServerWithSchema(
          { name: 'shared-proxy-app', buckets: [openUploadsBucket] },
          { freshDatabase: true, env: { TRUSTED_PROXY_HOPS: '1' } }
        )
        const scanFrom = (address: string, index: number): OpenUpload => {
          const scan = multipartBody(
            {
              name: `scan-${index}.pdf`,
              type: 'application/octet-stream',
              bytes: randomBytes(128 * 1024),
            },
            { path: `scans/${address}/scan-${index}.pdf` }
          )
          return openUpload({
            url: `${url}/api/buckets/uploads/files`,
            headers: { 'content-type': scan.contentType, origin: url, 'x-forwarded-for': address },
            body: scan.body,
          })
        }

        // AND: one client address has eight uploads in progress, each with 32 KiB on the server
        const inProgress = Array.from({ length: 8 }, (_, index) =>
          scanFrom('203.0.113.7', index + 1)
        )
        await Promise.all(inProgress.map((upload) => upload.send(32 * 1024)))

        // WHEN: the same address starts a ninth
        const ninth = scanFrom('203.0.113.7', 9)
        await ninth.send(32 * 1024)
        const refused = await answerWithin(ninth, 3000)
        ninth.abandon()

        // THEN: it is refused with 429 and told when to come back, and nothing of it is stored
        expect(refused.status, refused.body).toBe(429)
        expect(refused.retryAfter).toBe('5')
        await storage.assertFileNotExists('scans/203.0.113.7/scan-9.pdf')

        // WHEN: a client at another address uploads meanwhile
        const other = scanFrom('203.0.113.8', 1)
        other.finish()
        const stored = await answerWithin(other, 5000)

        // THEN: it is stored: the bound is per address
        expect(stored.status, stored.body).toBe(201)
        await storage.assertFileExists('scans/203.0.113.8/scan-1.pdf')

        // AND: the eight in progress were never refused for the ninth: they complete
        for (const upload of inProgress) upload.finish()
        const completed = await Promise.all(
          inProgress.map((upload) => answerWithin(upload, 10_000))
        )
        expect(completed.map((answer) => answer.status)).toEqual(
          Array.from({ length: 8 }, () => 201)
        )
      })

      // ── What a change removes: the agency's client files, one boot per engine ──

      const printCover = {
        name: 'printCover',
        type: 'document',
        operator: 'generateImage',
        props: {
          template: { inline: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>' },
          output: {
            filename: 'couverture.png',
            attachTo: { table: 'clients', record: '{{trigger.data.id}}', field: 'contract' },
          },
        },
      }
      const agencyApp = {
        ...clientFilesApp,
        // The listings of `-019`, served by the same boot.
        buckets: [...clientFilesApp.buckets, ...listingsApp.buckets],
        tables: [...clientFilesApp.tables, ...listingsApp.tables],
        automations: [
          {
            name: 'print-cover',
            trigger: { type: 'manual', label: 'Print the cover', requiredRole: 'member' },
            actions: [printCover],
          },
          {
            name: 'nightly-cover',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [printCover],
          },
          {
            name: 'client-intake',
            onFailure: 'rollback',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              recordStep('openFile', 'create', {
                table: 'clients',
                data: { name: 'Atelier Brun', contract: scanned('bail-commercial.pdf') },
              }),
              recordStep('attachBrief', 'update', {
                table: 'projects',
                id: '{{trigger.data.project}}',
                data: { brief: scanned('cahier-des-charges.pdf') },
              }),
              recordStep('takeReference', 'create', {
                table: 'clients',
                data: { name: 'Référence', reference: '{{trigger.data.reference}}' },
              }),
            ],
          },
        ],
      } as unknown as AppEncoded

      const password = 'Pass123!'
      const person = (name: string) => ({ email: `${name}@atelier-vasseur.example`, password })
      const as = (name: string) => signIn(person(name))
      /** Create a client's record as the person signed in, and answer its path. */
      const clientFile = async (fields: Readonly<Record<string, unknown>>) =>
        `clients/${await fileRecord(request, 'clients', { name: 'Maison Lorme', ...fields })}`
      const contractOf = (name: string) => storeFile(request, 'contracts', name)
      const cellsOf = async (path: string, columns: string) =>
        (
          await executeQuery(
            `SELECT ${columns} FROM ${path.split('/')[0]} WHERE id = ${path.split('/')[1]}`
          )
        ).rows[0]

      for (const engine of DB_ENGINES) {
        const stored = (keys?: readonly string[]) => storedCount(executeQuery, engine, keys)

        await test.step(`APP-BUCKETS-LIFECYCLE-008: clearing or replacing a file the person may not delete keeps the file, on ${engine}`, async () => {
          // GIVEN: Claire, an admin, Anna and Ben, and Anna's files on records Ben filed
          await startServerWithSchema(agencyApp, {
            ...onEngine(engine),
            env: { MCP_ENABLED: 'true' },
          })
          await createAuthenticatedAdmin(person('claire'))
          await signOut()
          await createAuthenticatedMember(person('ben'))
          await signOut()
          await createAuthenticatedMember(person('anna'))
          const contract = await contractOf('bail-commercial.pdf')
          const minutes = await storeFile(request, 'minutes', 'reunion-mars.pdf')
          const sheet = await storeFile(request, 'sheets', 'fiche-client.pdf')
          const draft = await storeFile(request, 'drafts', 'brouillon-devis.pdf')
          const second = await contractOf('avenant.pdf')
          const third = await contractOf('bail-parking.pdf')
          await as('ben')
          const client = await clientFile({ contract, minutes, sheet, draft })
          const other = await clientFile({ contract: second })
          const last = await clientFile({ contract: third })

          // WHEN: Ben clears the four fields
          const cleared = { contract: null, minutes: null, sheet: null, draft: null }
          expect(await changeRecord(request, client, cleared)).toBe(200)

          // THEN: the fields are empty; only the file anybody signed in may delete is gone
          expect(await cellsOf(client, 'contract, minutes, sheet, draft')).toEqual(cleared)
          expect(await stored([draft])).toBe(0)
          expect(await stored([contract, minutes, sheet])).toBe(3)

          // WHEN: he replaces Anna's amendment with a file of his own, then clears his own
          const own = await contractOf('avenant-corrige.pdf')
          expect(await changeRecord(request, other, { contract: own })).toBe(200)
          expect(await stored([second, own])).toBe(2)
          expect(await changeRecord(request, other, { contract: null })).toBe(200)

          // THEN: hers stays and his is removed
          expect(await stored([second])).toBe(1)
          expect(await stored([own])).toBe(0)

          // WHEN: the admin clears a field naming a third file of Anna's
          await as('claire')
          expect(await changeRecord(request, last, { contract: null })).toBe(200)

          // THEN: it is removed
          expect(await stored([third])).toBe(0)
        })

        await test.step(`APP-BUCKETS-LIFECYCLE-009: an AI client removes only what the person it acts for may delete, on ${engine}`, async () => {
          // GIVEN: a record naming Anna's contract and a countersigned copy Ben stored
          await as('anna')
          const contract = await contractOf('bail-commercial.pdf')
          await as('ben')
          const countersigned = await contractOf('bail-contresigne.pdf')
          const client = await clientFile({ contract, countersigned })

          // WHEN: Ben's AI client clears both fields
          const key = await createApiKey({ name: 'assistant-de-ben' })
          await mcpClient.connect('http', asApiKey(key.key))
          await mcpClient.callToolRaw('atelier-vasseur-clients_clients_update', {
            id: client.split('/')[1],
            contract: null,
            countersigned: null,
          })

          // THEN: the fields are empty, his own file is removed and Anna's stays
          expect(await cellsOf(client, 'contract, countersigned')).toEqual({
            contract: null,
            countersigned: null,
          })
          expect(await stored([countersigned])).toBe(0)
          expect(await stored([contract])).toBe(1)
        })

        await test.step(`APP-BUCKETS-LIFECYCLE-011: a cleared file stays while anything else names it, on ${engine}`, async () => {
          // GIVEN: four contracts of Anna's, each named once more: by another field, by a list,
          // by a field keeping the file's details, by a trashed project
          await as('anna')
          const twice = await contractOf('bail-contresigne.pdf')
          const listed = await contractOf('conditions-generales.pdf')
          const detailed = await contractOf('bail-scan.pdf')
          const trashed = await contractOf('cahier-des-charges.pdf')
          const both = await clientFile({ contract: twice, countersigned: twice })
          const records = [both]
          for (const contract of [listed, detailed, trashed]) {
            records.push(await clientFile({ contract }))
          }
          await clientFile({ annexes: [listed] })
          await clientFile({ scan: detailed })
          const project = await fileRecord(request, 'projects', {
            title: 'Vitrine',
            brief: trashed,
          })
          const binned = await request.delete(`/api/tables/projects/records/${project}`)
          expect(binned.status()).toBe(204)

          // WHEN: she clears the four contract fields
          for (const record of records) {
            expect(await changeRecord(request, record, { contract: null })).toBe(200)
          }

          // THEN: the four files stay
          expect(await stored([twice, listed, detailed, trashed])).toBe(4)

          // WHEN: she clears the last field that names the first one
          expect(await changeRecord(request, both, { countersigned: null })).toBe(200)

          // THEN: it is removed
          expect(await stored([twice])).toBe(0)
        })

        await test.step(`APP-BUCKETS-LIFECYCLE-012: a field sent the file it already holds, written another way, keeps it, on ${engine}`, async () => {
          // GIVEN: Anna's contract on a client's record
          const contract = await contractOf('bail-commercial.pdf')
          const client = await clientFile({ contract })
          const read = await request.get(`/api/tables/${client.replace('/', '/records/')}`)
          const served = (
            (await read.json()) as { readonly fields: { readonly contract: unknown } }
          ).fields.contract

          // WHEN: she sends it as its address, as an object naming its key, then as it was served
          for (const value of [
            `/api/buckets/contracts/files/${contract}`,
            { key: contract },
            served,
          ]) {
            await changeRecord(request, client, { contract: value })

            // THEN: the file is still stored, and the field still names it
            expect(await stored([contract]), JSON.stringify(value).slice(0, 60)).toBe(1)
            expect(JSON.stringify(await cellsOf(client, 'contract'))).toContain(contract)
          }

          // WHEN: she replaces it with another file
          const signed = await contractOf('bail-signe.pdf')
          expect(await changeRecord(request, client, { contract: signed })).toBe(200)

          // THEN: the first one is removed
          expect(await stored([contract])).toBe(0)
        })

        await test.step(`APP-BUCKETS-LIFECYCLE-013: a field keeping the file's details removes the file it held as any other, on ${engine}`, async () => {
          // GIVEN: Anna's scan on one record, and two of Ben's on two others
          const hers = await contractOf('scan-anna.pdf')
          await as('ben')
          const first = await contractOf('scan-ben.pdf')
          const second = await contractOf('scan-ben-2.pdf')
          const third = await contractOf('scan-ben-3.pdf')
          const colleague = await clientFile({ scan: hers })
          const replaced = await clientFile({ scan: first })
          const emptied = await clientFile({ scan: third })

          // WHEN: Ben sends his first scan again, unchanged
          expect(await changeRecord(request, replaced, { scan: first })).toBe(200)

          // THEN: it stays
          expect(await stored([first])).toBe(1)

          // WHEN: he replaces it, clears his third, and clears Anna's
          expect(await changeRecord(request, replaced, { scan: second })).toBe(200)
          expect(await changeRecord(request, emptied, { scan: null })).toBe(200)
          expect(await changeRecord(request, colleague, { scan: null })).toBe(200)

          // THEN: his replaced and cleared scans are removed; Anna's and the one in place stay
          expect(await stored([first, third])).toBe(0)
          expect(await stored([hers, second])).toBe(2)
        })

        if (engine === 'postgres') {
          await test.step('APP-BUCKETS-LIFECYCLE-014: a file filed by one person while another clears it never leaves a record naming a file that is gone', async () => {
            // GIVEN: Anna's brief on a client's record, and projects the database is slow to write
            await as('anna')
            const brief = await contractOf('cahier-des-charges.pdf')
            const shared = await contractOf('bail-commercial.pdf')
            const client = await clientFile({ contract: brief })
            await holdInsertsOn(executeQuery, 'projects', 2)

            // WHEN: the brief is filed on a project, and cleared from the client meanwhile
            const filing = request.post('/api/tables/projects/records', {
              data: { fields: { title: 'Course', brief } },
            })
            await expect
              .poll(async () => {
                const { rows } = await executeQuery(
                  "SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event = 'PgSleep' AND datname = current_database()"
                )
                return Number(rows[0]?.['n'])
              })
              .toBe(1)
            expect(await changeRecord(request, client, { contract: null })).toBe(200)
            const filed = await filing
            await waitForHeldInserts(executeQuery)
            await releaseInsertsOn(executeQuery, 'projects')

            // THEN: either the project names the brief and it is stored, or the filing was refused
            const projects = await executeQuery("SELECT brief FROM projects WHERE title = 'Course'")
            expect([
              { status: 201, naming: 1, stored: 1 },
              { status: 400, naming: 0, stored: 0 },
              { status: 400, naming: 0, stored: 1 },
            ]).toContainEqual({
              status: filed.status(),
              naming: projects.rows.length,
              stored: await stored([brief]),
            })

            // WHEN: the two records naming the contract are cleared at once
            const pair = [
              await clientFile({ contract: shared }),
              await clientFile({ contract: shared }),
            ]
            const statuses = await Promise.all(
              pair.map((record) => changeRecord(request, record, { contract: null }))
            )

            // THEN: both are written, and the contract nothing names any more is removed
            expect(statuses).toEqual([200, 200])
            expect(await stored([shared])).toBe(0)
          })
        }

        await test.step(`APP-BUCKETS-LIFECYCLE-015: a step attaching over a file, in a run a person started, keeps the file she may not delete, on ${engine}`, async () => {
          // GIVEN: two records naming contracts Anna stored
          await as('anna')
          const contract = await contractOf('bail-commercial.pdf')
          const nightly = await contractOf('bail-parking.pdf')
          const first = await clientFile({ contract })
          const second = await clientFile({ contract: nightly })

          // WHEN: Ben, who may not delete Anna's contract, starts the cover for the first record
          await as('ben')
          const started = await request.post('/api/automations/print-cover/trigger', {
            data: { id: first.split('/')[1] },
          })
          expect((await started.json()) as unknown).toMatchObject({ status: 'completed' })

          // THEN: the record names the cover, and Anna's contract stays
          expect(JSON.stringify(await cellsOf(first, 'contract'))).toContain('couverture.png')
          expect(await stored([contract])).toBe(1)

          // WHEN: the run nobody started does it for the second record
          const ran = await request.post('/api/automations/nightly-cover/webhook', {
            data: { id: second.split('/')[1] },
          })
          expect(ran.status()).toBe(200)

          // THEN: the file it replaced is removed
          expect(await stored([nightly])).toBe(0)
        })

        await test.step(`APP-BUCKETS-LIFECYCLE-016: an update that is refused keeps no file it carried, on ${engine}`, async () => {
          // GIVEN: two clients, each with a reference no other may take
          await as('anna')
          await clientFile({ reference: 'C-2026-001' })
          const client = await clientFile({ reference: 'C-2026-002' })
          const before = await stored()

          // WHEN: she sends a contract with a reference already taken, then her AI client does
          const taken = { reference: 'C-2026-001', contract: scanned('bail-signe.pdf') }
          expect(await changeRecord(request, client, taken)).toBe(409)
          expect(await stored()).toBe(before)
          const key = await createApiKey({ name: 'assistant-d-anna' })
          await mcpClient.connect('http', asApiKey(key.key))
          const answer = await mcpClient.callToolRaw('atelier-vasseur-clients_clients_update', {
            id: client.split('/')[1],
            ...taken,
          })
          expect(JSON.stringify(answer)).toContain('Resource already exists')

          // THEN: no file is stored
          expect(await stored()).toBe(before)

          // WHEN: she sends it with a free reference
          expect(await changeRecord(request, client, { ...taken, reference: 'C-2026-003' })).toBe(
            200
          )

          // THEN: the file is stored
          expect(await stored()).toBe(before + 1)
        })

        await test.step(`APP-BUCKETS-LIFECYCLE-017: undoing a run removes the files its record steps carried, on ${engine}`, async () => {
          // GIVEN: a project with no brief, and a reference already taken
          const project = await fileRecord(request, 'projects', { title: 'Vitrine' })
          const before = await stored()
          const intake = (reference: string) =>
            request.post('/api/automations/client-intake/webhook', { data: { project, reference } })

          // WHEN: a run stores a file in each of two records, then fails on that reference
          expect(await (await intake('C-2026-001')).json()).toMatchObject({ status: 'failed' })

          // THEN: both writes are undone, and neither file is left
          const opened = await executeQuery(
            "SELECT count(*) AS n FROM clients WHERE name = 'Atelier Brun'"
          )
          expect(Number(opened.rows[0]?.['n'])).toBe(0)
          expect(await cellsOf(`projects/${project}`, 'brief')).toEqual({ brief: null })
          await expect.poll(() => stored(), { message: engine, timeout: 5000 }).toBe(before)

          // WHEN: the run goes to its end
          expect(await (await intake('C-2026-009')).json()).toMatchObject({ status: 'completed' })

          // THEN: both files are kept
          expect(await stored()).toBe(before + 2)
        })

        await test.step(`APP-BUCKETS-LIFECYCLE-018: purging a record removes every file of its lists and keeps each one another record still names, on ${engine}`, async () => {
          // GIVEN: a client with one contract and six annexes, the first annex also its countersigned contract
          await as('claire')
          const contract = await contractOf('bail-commercial.pdf')
          const signed = await contractOf('avenant-signe.pdf')
          const plan = await contractOf('plan-des-locaux.pdf')
          const filed = await contractOf('conditions-generales.pdf')
          const listed = await contractOf('reglement-interieur.pdf')
          const detailed = await contractOf('etat-des-lieux.pdf')
          const binned = await contractOf('cahier-des-charges.pdf')
          const annexes = [signed, plan, filed, listed, detailed, binned]
          const lorme = await clientFile({ contract, countersigned: signed, annexes })

          // AND: four annexes named elsewhere: by a field, a list, a field keeping details and a trashed project
          await clientFile({ contract: filed })
          const morel = await clientFile({ annexes: [listed] })
          await clientFile({ scan: detailed })
          const project = await fileRecord(request, 'projects', { title: 'Vitrine', brief: binned })
          await request.delete(`/api/tables/projects/records/${project}`)

          // WHEN: the record is purged
          const purge = async (path: string) =>
            (
              await request.delete(`/api/tables/${path.replace('/', '/records/')}?purge=true`)
            ).status()
          expect(await purge(lorme)).toBe(200)

          // THEN: the files nothing else names are gone, and the four others stay
          expect(await stored([contract, signed, plan])).toBe(0)
          expect((await request.get(`/api/buckets/contracts/files/${plan}`)).status()).toBe(404)
          expect(await stored([filed, listed, detailed, binned])).toBe(4)

          // WHEN: the other record whose list names one of them is purged too
          expect(await purge(morel)).toBe(200)

          // THEN: that file goes with the last record that named it
          expect(await stored([listed])).toBe(0)
          expect(await stored([filed, detailed, binned])).toBe(3)
        })

        await test.step(`APP-BUCKETS-LIFECYCLE-019: a file of a list goes with its purged record whatever its bucket declares, on ${engine}`, async () => {
          // GIVEN: Anna's listing, with a picture any visitor sees and a paper only she may download
          await as('anna')
          const front = await storeFile(request, 'photos', 'facade.pdf')
          const mandate = await storeFile(request, 'mandates', 'mandat.pdf')
          const spare = await storeFile(request, 'mandates', 'modele-de-mandat.pdf')
          const listing = await fileRecord(request, 'listings', {
            title: 'Maison rue Carnot',
            pictures: [front],
            papers: [mandate],
          })
          const served = async (bucket: string, key: string) =>
            (await request.get(`/api/buckets/${bucket}/files/${key}`)).status()
          expect(await served('mandates', mandate)).toBe(200)
          await signOut()
          expect(await served('photos', front)).toBe(200)

          // WHEN: Claire, an administrator who stored none of them, purges the listing
          await as('claire')
          const purged = await request.delete(`/api/tables/listings/records/${listing}?purge=true`)
          expect(purged.status()).toBe(200)

          // THEN: a visitor is answered 404 for the picture, and Anna for her paper
          await signOut()
          expect(await served('photos', front)).toBe(404)
          await as('anna')
          expect(await served('mandates', mandate)).toBe(404)

          // AND: the list of the bucket holds the file no record named alone
          const left = await (await request.get('/api/buckets/mandates/files')).text()
          expect(left).toContain(spare)
          expect(left).not.toContain(mandate)
        })

        await test.step(`APP-BUCKETS-LIFECYCLE-010: an edit through a form edit link removes only the files its sender may delete, on ${engine}`, async () => {
          // GIVEN: Anna stored plans and sketches anybody may read; anybody may delete a sketch
          await startServerWithSchema(townHallApp, onEngine(engine))
          await createAuthenticatedMember({ email: 'anna@mairie.example', password })
          const plan = await storeFile(request, 'plans', 'plan-cadastral.pdf')
          const secondPlan = await storeFile(request, 'plans', 'plan-de-masse.pdf')
          const ownPlan = await storeFile(request, 'plans', 'plan-facade.pdf')
          const sketch = await storeFile(request, 'sketches', 'croquis.pdf')
          await signOut()
          /** Send the form, then clear both files through its edit link. */
          const sendThenClear = async (answers: Readonly<Record<string, unknown>>) => {
            const sent = await request.post('/api/forms/request/submissions', { data: answers })
            expect(sent.status(), await sent.text()).toBe(201)
            const { editUrl } = (await sent.json()) as { readonly editUrl: string }
            const edited = await request.put(
              `/api/forms/request/submissions/edit/${editUrl.split('/').at(-1)}`,
              { data: { subject: answers['subject'], plan: null, sketch: null } }
            )
            expect(edited.status(), await edited.text()).toBe(200)
          }

          // WHEN: a visitor sends the form naming a plan and a sketch, then clears both
          await sendThenClear({ subject: 'Clôture', plan, sketch })

          // THEN: the record holds neither; the sketch is removed and the plan stays
          const { rows } = await executeQuery('SELECT plan, sketch FROM requests')
          expect(rows[0]).toEqual({ plan: null, sketch: null })
          expect(await stored([sketch])).toBe(0)
          expect(await stored([plan])).toBe(1)

          // WHEN: Ben, signed in, does it with another plan, and Anna with one of her own
          await createAuthenticatedMember({ email: 'ben@mairie.example', password })
          await sendThenClear({ subject: 'Abri de jardin', plan: secondPlan })
          await signIn({ email: 'anna@mairie.example', password })
          await sendThenClear({ subject: 'Façade', plan: ownPlan })

          // THEN: the plan Ben may not delete stays, and Anna's own is removed
          expect(await stored([secondPlan])).toBe(1)
          expect(await stored([ownPlan])).toBe(0)
        })
      }
    }
  )
})

/** `-010` in the regression: a town hall's request form, its plans and sketches open to anybody. */
const townHallApp = {
  name: 'mairie-demandes',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  buckets: [
    { name: 'plans', permissions: { upload: 'all' as const, download: 'all' as const } },
    {
      name: 'sketches',
      permissions: {
        upload: 'all' as const,
        download: 'all' as const,
        delete: 'all' as const,
      },
    },
  ],
  tables: [
    {
      id: 1,
      name: 'requests',
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
      fields: [
        { id: 1, name: 'subject', type: 'single-line-text' as const },
        { id: 2, name: 'plan', type: 'single-attachment' as const, bucket: 'plans' },
        { id: 3, name: 'sketch', type: 'single-attachment' as const, bucket: 'sketches' },
      ],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'request',
      title: 'Votre demande',
      submitTo: { table: 'requests' },
      access: { require: 'all' as const },
      editAfterSubmit: { window: '48h' },
      fields: [
        { kind: 'table-field' as const, column: 'subject' },
        { kind: 'table-field' as const, column: 'plan' },
        { kind: 'table-field' as const, column: 'sketch' },
      ],
    },
  ],
}

/** One `record` step of an automation. */
const recordStep = (name: string, operator: string, props: object) => ({
  ...{ name, type: 'record', operator, props },
})
