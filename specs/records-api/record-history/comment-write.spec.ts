/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { request as httpRequest } from 'node:http'
import { test, expect } from '@/specs/fixtures'
import { INTERNAL_SCHEDULER_HEADERS } from '@/specs/fixtures/automation-alerts'
import type { ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/** A PDF of about `size` bytes named `name`. */
const pdfOf = (name: string, size: number) => ({
  name,
  mimeType: 'application/pdf',
  buffer: Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(size, 0x25)]),
})

/** A comment post sent as a slow client sends it, a slice at a time. */
interface OpenCommentUpload {
  readonly send: (bytes: number) => Promise<void>
  readonly finish: () => void
  readonly abandon: () => void
  readonly answerWithin: (
    ms: number
  ) => Promise<{ readonly status: number; readonly retryAfter?: string; readonly body: string }>
}

/**
 * Open a comment post on order 1 in chunked transfer encoding (no
 * `Content-Length`, so the server counts bytes as they come), as the signed-in
 * person `cookie` names; the spec decides when each part of the body is written.
 */
/** What API-TABLES-RECORDS-COMMENTS-CREATE-015 reaches. */
type CommentUploadAdmissionFixtures = Pick<
  ServerFixtures,
  'startServerWithSchema' | 'createAuthenticatedMember' | 'executeQuery' | 'signOut'
> & { readonly request: APIRequestContext }

const openCommentUpload = (
  url: string,
  cookie: string,
  content: string,
  file: { readonly name: string; readonly mimeType: string; readonly buffer: Buffer }
): OpenCommentUpload => {
  const boundary = `----sovrium-comment-${file.name}`
  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="content"\r\n\r\n${content}\r\n` +
        `--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="${file.name}"\r\n` +
        `Content-Type: ${file.mimeType}\r\n\r\n`
    ),
    file.buffer,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ])
  const target = new URL('/api/tables/orders/records/1/comments', url)
  const state = { sent: 0 }
  const answered = Promise.withResolvers<{ status: number; retryAfter?: string; body: string }>()
  const chunks: Buffer[] = []
  const outgoing = httpRequest(
    {
      hostname: target.hostname,
      port: target.port,
      path: target.pathname,
      method: 'POST',
      headers: {
        'content-type': `multipart/form-data; boundary=${boundary}`,
        'transfer-encoding': 'chunked',
        cookie,
        origin: url,
      },
    },
    (incoming) => {
      const header = incoming.headers['retry-after']
      incoming.on('data', (chunk: Buffer) => chunks.push(chunk))
      incoming.on('end', () =>
        answered.resolve({
          status: incoming.statusCode ?? 0,
          ...(header === undefined ? {} : { retryAfter: String(header) }),
          body: Buffer.concat(chunks).toString('utf8'),
        })
      )
    }
  )
  outgoing.on('error', () => answered.resolve({ status: 0, body: '' }))
  return {
    send: async (bytes) => {
      const end = Math.min(state.sent + bytes, body.length)
      outgoing.write(body.subarray(state.sent, end))
      state.sent = end
      await new Promise((resolve) => setTimeout(resolve, 400))
    },
    finish: () => {
      outgoing.end(body.subarray(state.sent))
    },
    abandon: () => {
      outgoing.destroy()
    },
    answerWithin: (ms) =>
      Promise.race([
        answered.promise,
        new Promise<{ status: number; body: string }>((resolve) =>
          setTimeout(() => resolve({ status: 0, body: '' }), ms)
        ),
      ]),
  }
}

/**
 * A comment post written by hand, as a browser form sends it: its text, then
 * one `files` part named `filename` (possibly empty) holding `bytes`.
 */
const rawMultipart = (
  content: string,
  filename: string,
  bytes: Buffer
): { readonly headers: Record<string, string>; readonly data: Buffer } => {
  const boundary = '----sovrium-comment-file-part'
  return {
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    data: Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="content"\r\n\r\n${content}\r\n` +
          `--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="${filename}"\r\n` +
          'Content-Type: application/octet-stream\r\n\r\n'
      ),
      bytes,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]),
  }
}

/** A 1×1 PNG: the photo of the oak chair's armrest. */
const ARMREST_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

/** Post a comment carrying one photo as the signed-in person; answers the file's address. */
const postPhoto = async (
  request: APIRequestContext,
  table: string,
  content: string,
  photo: { readonly name: string; readonly buffer: Buffer }
): Promise<{ readonly commentId: string; readonly url: string }> => {
  const posted = await request.post(`/api/tables/${table}/records/1/comments`, {
    multipart: { content, files: { ...photo, mimeType: 'image/png' } },
  })
  expect(posted.status(), await posted.text()).toBe(201)
  const { comment } = (await posted.json()) as {
    comment: { id: string; attachments?: readonly { url: string }[] }
  }
  const url = comment.attachments?.[0]?.url ?? ''
  expect(url, 'the comment lists no attached file').not.toBe('')
  return { commentId: comment.id, url }
}

/**
 * A supplier register: removing a supplier for good takes its contracts with it,
 * and the visits older than thirty days go with the daily sweep.
 */
const supplierRegister = {
  name: 'supplier-register',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'suppliers',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, required: true }],
      permissions: {
        read: ['admin', 'member'],
        create: ['admin', 'member'],
        comment: ['admin', 'member'],
      },
    },
    {
      id: 2,
      name: 'contracts',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'supplier',
          type: 'relationship' as const,
          relatedTable: 'suppliers',
          relationType: 'many-to-one' as const,
          onDelete: 'cascade' as const,
        },
      ],
      permissions: { read: ['admin', 'member'], comment: ['admin', 'member'] },
    },
    {
      id: 3,
      name: 'visits',
      fields: [
        { id: 1, name: 'purpose', type: 'single-line-text' as const },
        { id: 2, name: 'visited_on', type: 'datetime' as const },
      ],
      retention: { field: 'visited_on', days: 30 },
      permissions: { read: ['admin', 'member'], comment: ['admin', 'member'] },
    },
  ],
}

/** What is left of every comment: its text, its file's row and its entry in storage. */
const keptComments = async (
  executeQuery: ServerFixtures['executeQuery'],
  dialect: 'sqlite' | 'postgres'
) => {
  const listed = async (column: string, table: string): Promise<readonly string[]> => {
    const from = dialect === 'sqlite' ? `system_${table}` : `system.${table}`
    const { rows } = await executeQuery(`SELECT ${column} AS v FROM ${from}`)
    return rows.map((row: { v: unknown }) => String(row.v)).toSorted()
  }
  return {
    comments: await listed('content', 'record_comments'),
    files: await listed('name', 'record_comment_attachments'),
    stored: await listed('filename', 'file_storage_metadata'),
  }
}

/** The same reading, when exactly the comments holding `documents` are left. */
const storedAs = (documents: readonly string[]) => ({
  comments: documents.map((document) => `See ${document}`).toSorted(),
  files: documents.map((document) => `${document}.pdf`).toSorted(),
  stored: documents.map((document) => `${document}.pdf`).toSorted(),
})

/** Comment on one record with a signed PDF named after the record's story. */
const postDocument = async (
  request: APIRequestContext,
  record: string,
  document: string
): Promise<string> => {
  const posted = await request.post(`/api/tables/${record}/comments`, {
    multipart: {
      content: `See ${document}`,
      files: { ...pdfOf(`${document}.pdf`, 64) },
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

/**
 * E2E Tests for Comment write operations (create, update, delete)
 *
 * Comments + History Feature:
 * - Authentication required (no anonymous access)
 * - User-scoped (user-level multi-tenancy)
 * - Validates content (not empty, max length)
 * - Supports @mentions stored as @[user_id]
 * - Soft-delete by default; supports permanent delete
 * - History tracked automatically per record
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion - Exhaustive coverage
 * 2. @regression test - ONE optimized integration test - Critical workflow validation
 */

/** `count` distinct attendee ids, `attendee-<from>` onwards. */
function attendeeIds(from: number, count: number): readonly string[] {
  return Array.from({ length: count }, (_, i) => `attendee-${String(from + i).padStart(3, '0')}`)
}

test.describe('US-RECORDS-API-RECORD-HISTORY-COMMENT-WRITE: Comment write', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per acceptance criterion)
  // ============================================================================

  test(
    'API-TABLES-RECORDS-COMMENTS-CREATE-001: should return 201 Created with comment data',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: A running server with valid table and record
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text', required: true },
              { id: 2, name: 'status', type: 'single-line-text' },
            ],
          },
        ],
      })
      const { user } = await createAuthenticatedUser({
        name: 'Alice',
        email: 'alice@example.com',
      })
      await executeQuery(`
        INSERT INTO tasks (id, title, status) VALUES (1, 'Task One', 'active')
      `)

      // WHEN: User creates a comment on the record
      const response = await request.post('/api/tables/1/records/1/comments', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          content: 'This is my first comment on this task.',
        },
      })

      // THEN: Returns 201 Created with comment data
      expect(response.status()).toBe(201)

      const data = await response.json()
      expect(data.comment).toBeDefined()
      expect(data.comment.id).toBeDefined()
      expect(data.comment.content).toBe('This is my first comment on this task.')
      expect(data.comment.userId).toBe(user.id)
      expect(data.comment.recordId).toBe('1')
      expect(data.comment.tableId).toBe('1')
      expect(data.comment.createdAt).toBeDefined()

      // Verify comment exists in database
      const result = await executeQuery(`
        SELECT * FROM system.record_comments WHERE record_id = '1'
      `)
      expect(result.rows).toHaveLength(1)
      expect(result.rows[0].content).toBe('This is my first comment on this task.')
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-CREATE-002: should store @[userId] mention markup verbatim in content',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Table with record and multiple users in the organization
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 2,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
          },
        ],
      })
      // Create second user first (to get their ID for @mention)
      const user2 = await createAuthenticatedUser({
        name: 'Bob',
        email: 'bob@example.com',
      })
      // Create first user (this becomes the authenticated user for the request)
      await createAuthenticatedUser({
        name: 'Alice',
        email: 'alice@example.com',
      })
      await executeQuery(`
        INSERT INTO tasks (id, title) VALUES (1, 'Collaborative Task')
      `)

      // WHEN: User creates comment with @mention
      const response = await request.post('/api/tables/2/records/1/comments', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          content: `Hey @[${user2.user.id}], can you review this task?`,
        },
      })

      // THEN: Comment is created with @mention preserved
      expect(response.status()).toBe(201)

      const data = await response.json()
      expect(data.comment.content).toBe(`Hey @[${user2.user.id}], can you review this task?`)

      // Verify in database
      const result = await executeQuery(`
        SELECT content FROM system.record_comments WHERE id = '${data.comment.id}'
      `)
      expect(result.rows[0].content).toContain(`@[${user2.user.id}]`)
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-CREATE-003: should return 400 Bad Request for empty content',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Table with a valid record
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 3,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
          },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery(`
        INSERT INTO tasks (id, title) VALUES (1, 'Task One')
      `)

      // WHEN: User attempts to create comment with empty content
      const response = await request.post('/api/tables/3/records/1/comments', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          content: '',
        },
      })

      // THEN: Returns 400 Bad Request with validation error
      expect(response.status()).toBe(400)

      const data = await response.json()
      expect(data.success).toBe(false)
      expect(data.code).toBe('VALIDATION_ERROR')
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-CREATE-004: should return 400 Bad Request for content too long',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Table with a valid record
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 4,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
          },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery(`
        INSERT INTO tasks (id, title) VALUES (1, 'Task One')
      `)

      // WHEN: User attempts to create comment exceeding max length (e.g., 10,000 chars)
      const longContent = 'a'.repeat(10_001)
      const response = await request.post('/api/tables/4/records/1/comments', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          content: longContent,
        },
      })

      // THEN: Returns 400 Bad Request with validation error
      expect(response.status()).toBe(400)

      const data = await response.json()
      expect(data.success).toBe(false)
      expect(data.code).toBe('VALIDATION_ERROR')
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-CREATE-005: should return 401 Unauthorized',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: A valid table with record in an authenticated app
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 5,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
          },
        ],
      })
      await executeQuery(`
        INSERT INTO tasks (id, title) VALUES (1, 'Task One')
      `)

      // WHEN: Unauthenticated user attempts to create comment
      const response = await request.post('/api/tables/5/records/1/comments', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          content: 'Attempting to comment without auth',
        },
      })

      // THEN: Returns 401 Unauthorized
      expect(response.status()).toBe(401)
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-CREATE-006: should return 404 Not Found',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: Table exists but record does not
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 6,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
          },
        ],
      })
      await createAuthenticatedUser()

      // WHEN: User attempts to comment on non-existent record
      const response = await request.post('/api/tables/6/records/9999/comments', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          content: 'Comment on non-existent record',
        },
      })

      // THEN: Returns 404 Not Found
      expect(response.status()).toBe(404)

      const data = await response.json()
      expect(data.success).toBe(false)
      expect(data.message).toBe('Resource not found')
      expect(data.code).toBe('NOT_FOUND')
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-CREATE-007: should return 404 Not Found',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Record owned by different user
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 7,
            name: 'tasks',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text', required: true },
              { id: 2, name: 'owner_id', type: 'single-line-text' },
            ],
          },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery(`
        INSERT INTO tasks (id, title, owner_id) VALUES (1, 'Task owned by user_2', 'user_2')
      `)

      // WHEN: user_1 attempts to comment on user_2's record
      const response = await request.post('/api/tables/7/records/1/comments', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          content: 'Cross-user comment attempt',
        },
      })

      // THEN: Returns 404 Not Found (prevent user enumeration)
      expect(response.status()).toBe(404)

      const data = await response.json()
      expect(data.success).toBe(false)
      expect(data.message).toBe('Resource not found')
      expect(data.code).toBe('NOT_FOUND')
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-CREATE-008: should return 404 (S1)',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedViewer }) => {
      // GIVEN: Viewer user without read permission for the record
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 8,
            name: 'confidential_tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
            permissions: {
              read: ['admin', 'member'],
            },
          },
        ],
      })
      await createAuthenticatedViewer()
      await executeQuery(`
        INSERT INTO confidential_tasks (id, title) VALUES (1, 'Secret Task')
      `)

      // WHEN: User without permission attempts to comment
      const response = await request.post('/api/tables/8/records/1/comments', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          content: 'Trying to comment without permission',
        },
      })

      // THEN: Returns 404 (S1: anti-enumeration)
      // S1: anti-enumeration
      expect(response.status()).toBe(404)

      const data = await response.json()
      expect(data.success).toBe(false)
      expect(data.code).toBe('NOT_FOUND')
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-CREATE-009: should auto-inject user_id from session',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Authenticated user attempting to create comment
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 9,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
          },
        ],
      })
      const { user } = await createAuthenticatedUser({
        name: 'Alice',
        email: 'alice@example.com',
      })
      await executeQuery(`
        INSERT INTO tasks (id, title) VALUES (1, 'Task One')
      `)

      // WHEN: User creates comment (user_id auto-injected from session)
      const response = await request.post('/api/tables/9/records/1/comments', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          content: 'Comment from authenticated user',
        },
      })

      // THEN: Comment created with correct user_id from session
      expect(response.status()).toBe(201)

      const data = await response.json()
      expect(data.comment.userId).toBe(user.id)

      // Verify in database
      const result = await executeQuery(`
        SELECT user_id FROM system.record_comments WHERE id = '${data.comment.id}'
      `)
      expect(result.rows[0].user_id).toBe(user.id)
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-CREATE-010: should include user metadata in response',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Authenticated user creating a comment
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 11,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
          },
        ],
      })
      const { user } = await createAuthenticatedUser({
        name: 'Alice Johnson',
        email: 'alice@example.com',
      })
      await executeQuery(`
        INSERT INTO tasks (id, title) VALUES (1, 'Task One')
      `)
      // Update user image (not supported by fixture)
      await executeQuery(
        `
        UPDATE auth.user SET image = 'https://example.com/alice.jpg' WHERE id = $1
      `,
        [user.id]
      )

      // WHEN: User creates comment
      const response = await request.post('/api/tables/11/records/1/comments', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          content: 'My comment with user metadata',
        },
      })

      // THEN: Response includes user metadata (name, email, image)
      expect(response.status()).toBe(201)

      const data = await response.json()
      expect(data.comment.user).toMatchObject({
        id: user.id,
        name: 'Alice Johnson',
        image: 'https://example.com/alice.jpg',
      })
      expect(data.comment.user).not.toHaveProperty('email')
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-DELETE-001: should return 204 No Content',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: User's own comment on a record
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
          },
        ],
      })
      const { user } = await createAuthenticatedUser({ name: 'Alice', email: 'alice@example.com' })
      await executeQuery(`
        INSERT INTO tasks (id, title) VALUES (1, 'Task One')
      `)
      await executeQuery(
        `INSERT INTO system.record_comments (id, record_id, table_id, user_id, content)
        VALUES ('comment_1', '1', '1', $1, 'Comment to delete')`,
        [user.id]
      )

      // WHEN: User deletes their own comment
      const response = await request.delete('/api/tables/1/records/1/comments/comment_1', {})

      // THEN: Returns 204 No Content
      expect(response.status()).toBe(204)

      // Verify comment is soft-deleted (deleted_at IS NOT NULL)
      const result = await executeQuery(`
        SELECT deleted_at FROM system.record_comments WHERE id = 'comment_1'
      `)
      expect(result.rows[0].deleted_at).not.toBeNull()
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-DELETE-002: should return 204 No Content',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: Comment authored by different user, admin user deleting it
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 2,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
          },
        ],
      })
      // Create Bob first (comment author), then admin (active session)
      const bob = await createAuthenticatedUser({ name: 'Bob', email: 'bob@example.com' })
      await createAuthenticatedAdmin()
      await executeQuery(`
        INSERT INTO tasks (id, title) VALUES (1, 'Task One')
      `)
      await executeQuery(
        `INSERT INTO system.record_comments (id, record_id, table_id, user_id, content)
        VALUES ('comment_1', '1', '2', $1, 'Comment by Bob')`,
        [bob.user.id]
      )

      // WHEN: Admin deletes another user's comment
      const response = await request.delete('/api/tables/2/records/1/comments/comment_1', {
        headers: {},
      })

      // THEN: Returns 204 No Content (admin can delete any comment)
      expect(response.status()).toBe(204)

      // Verify comment is soft-deleted
      const result = await executeQuery(`
        SELECT deleted_at FROM system.record_comments WHERE id = 'comment_1'
      `)
      expect(result.rows[0].deleted_at).not.toBeNull()
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-DELETE-003: should return 401 Unauthorized',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: Comment on a record in authenticated app
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 3,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
          },
        ],
      })
      await executeQuery(`
        INSERT INTO tasks (id, title) VALUES (1, 'Task One')
      `)
      await executeQuery(`
        INSERT INTO auth.user (id, name, email) VALUES ('user_1', 'Test User', 'user1@example.com')
      `)
      await executeQuery(`
        INSERT INTO system.record_comments (id, record_id, table_id, user_id, content)
        VALUES ('comment_1', '1', '3', 'user_1', 'Comment to delete')
      `)

      // WHEN: Unauthenticated user attempts to delete comment
      const response = await request.delete('/api/tables/3/records/1/comments/comment_1')

      // THEN: Returns 401 Unauthorized
      expect(response.status()).toBe(401)
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-DELETE-004: should return 404 (S1)',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Comment authored by different user, non-admin attempting to delete
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 4,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
          },
        ],
      })
      // Create Bob first (comment author), then Alice (active session - will try to delete Bob's comment)
      const bob = await createAuthenticatedUser({ name: 'Bob', email: 'bob@example.com' })
      await createAuthenticatedUser({ name: 'Alice', email: 'alice@example.com' })
      await executeQuery(`
        INSERT INTO tasks (id, title) VALUES (1, 'Task One')
      `)
      await executeQuery(
        `INSERT INTO system.record_comments (id, record_id, table_id, user_id, content)
        VALUES ('comment_1', '1', '1', $1, 'Comment by Bob')`,
        [bob.user.id]
      )

      // WHEN: Different non-admin user attempts to delete comment
      const response = await request.delete('/api/tables/4/records/1/comments/comment_1', {})

      // THEN: Returns 404 (S1: anti-enumeration — only author or admin can delete)
      // S1: anti-enumeration
      expect(response.status()).toBe(404)

      const data = await response.json()
      expect(data.success).toBe(false)
      expect(data.code).toBe('NOT_FOUND')
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-DELETE-005: should return 404 Not Found',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Table with record but comment does not exist
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 5,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
          },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery(`
        INSERT INTO tasks (id, title) VALUES (1, 'Task One')
      `)

      // WHEN: User attempts to delete non-existent comment
      const response = await request.delete('/api/tables/5/records/1/comments/nonexistent', {})

      // THEN: Returns 404 Not Found
      expect(response.status()).toBe(404)

      const data = await response.json()
      expect(data.success).toBe(false)
      expect(data.message).toBe('Resource not found')
      expect(data.code).toBe('NOT_FOUND')
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-DELETE-006: should return 404 Not Found',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Comment on record owned by different user
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 6,
            name: 'tasks',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text', required: true },
              { id: 2, name: 'owner_id', type: 'single-line-text' },
            ],
          },
        ],
      })
      // Create Bob first (record/comment author), then Alice (active session)
      const bob = await createAuthenticatedUser({ name: 'Bob', email: 'bob@example.com' })
      await createAuthenticatedUser({ name: 'Alice', email: 'alice@example.com' })
      await executeQuery(
        `INSERT INTO tasks (id, title, owner_id) VALUES (1, 'Task owned by Bob', $1)`,
        [bob.user.id]
      )
      await executeQuery(
        `INSERT INTO system.record_comments (id, record_id, table_id, user_id, content)
        VALUES ('comment_1', '1', '6', $1, 'Comment by Bob')`,
        [bob.user.id]
      )

      // WHEN: user_1 attempts to delete comment on record owned by user_2
      const response = await request.delete('/api/tables/6/records/1/comments/comment_1', {
        headers: {},
      })

      // THEN: Returns 404 Not Found (don't leak existence for cross-user access)
      expect(response.status()).toBe(404)

      const data = await response.json()
      expect(data.success).toBe(false)
      expect(data.message).toBe('Resource not found')
      expect(data.code).toBe('NOT_FOUND')
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-DELETE-007: should return 404 Not Found',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Already soft-deleted comment
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 7,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
          },
        ],
      })
      const { user } = await createAuthenticatedUser({ name: 'Alice', email: 'alice@example.com' })
      await executeQuery(`
        INSERT INTO tasks (id, title) VALUES (1, 'Task One')
      `)
      await executeQuery(
        `INSERT INTO system.record_comments (id, record_id, table_id, user_id, content, deleted_at)
        VALUES ('comment_1', '1', '7', $1, 'Already deleted comment', NOW())`,
        [user.id]
      )

      // WHEN: User attempts to delete already-deleted comment
      const response = await request.delete('/api/tables/7/records/1/comments/comment_1', {})

      // THEN: Returns 404 Not Found (already deleted)
      expect(response.status()).toBe(404)

      const data = await response.json()
      expect(data.success).toBe(false)
      expect(data.message).toBe('Resource not found')
      expect(data.code).toBe('NOT_FOUND')
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-DELETE-008: should soft-delete by default',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: User's own comment
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 8,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
          },
        ],
      })
      const { user } = await createAuthenticatedUser({ name: 'Alice', email: 'alice@example.com' })
      await executeQuery(`
        INSERT INTO tasks (id, title) VALUES (1, 'Task One')
      `)
      await executeQuery(
        `INSERT INTO system.record_comments (id, record_id, table_id, user_id, content)
        VALUES ('comment_1', '1', '8', $1, 'Comment to soft-delete')`,
        [user.id]
      )

      // WHEN: User deletes comment (default behavior)
      const response = await request.delete('/api/tables/8/records/1/comments/comment_1', {})

      // THEN: Comment is soft-deleted (deleted_at set, record still exists)
      expect(response.status()).toBe(204)

      const result = await executeQuery(`
        SELECT id, content, deleted_at FROM system.record_comments WHERE id = 'comment_1'
      `)
      expect(result.rows).toHaveLength(1)
      expect(result.rows[0].content).toBe('Comment to soft-delete')
      expect(result.rows[0].deleted_at).not.toBeNull()
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-DELETE-009: should hide deleted comment from GET requests',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: User's own comment
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 9,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
          },
        ],
      })
      const { user } = await createAuthenticatedUser({ name: 'Alice', email: 'alice@example.com' })
      await executeQuery(`
        INSERT INTO tasks (id, title) VALUES (1, 'Task One')
      `)
      await executeQuery(
        `INSERT INTO system.record_comments (id, record_id, table_id, user_id, content)
        VALUES ('comment_1', '1', '9', $1, 'Comment to delete')`,
        [user.id]
      )

      // WHEN: User deletes comment
      await request.delete('/api/tables/9/records/1/comments/comment_1', {})

      // THEN: Subsequent GET request returns 404
      const getResponse = await request.get('/api/tables/9/records/1/comments/comment_1', {})
      expect(getResponse.status()).toBe(404)

      // THEN: List comments excludes deleted comment
      const listResponse = await request.get('/api/tables/9/records/1/comments', {})
      const listData = await listResponse.json()
      expect(listData.comments).toEqual([])
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-UPDATE-001: should return 200 with updated comment data',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: User's own comment on a record
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
          },
        ],
      })
      const { user } = await createAuthenticatedUser({ name: 'Alice', email: 'alice@example.com' })
      await executeQuery(`
        INSERT INTO tasks (id, title) VALUES (1, 'Task One')
      `)
      await executeQuery(
        `INSERT INTO system.record_comments (id, record_id, table_id, user_id, content, created_at, updated_at)
        VALUES ('comment_1', '1', '1', $1, 'Original comment', NOW() - INTERVAL '1 hour', NOW() - INTERVAL '1 hour')`,
        [user.id]
      )

      // WHEN: User updates their own comment
      const response = await request.patch('/api/tables/1/records/1/comments/comment_1', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          content: 'Updated comment text',
        },
      })

      // THEN: Returns 200 with updated comment data
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.comment.id).toBe('comment_1')
      expect(data.comment.content).toBe('Updated comment text')
      expect(data.comment.userId).toBe(user.id)
      // updatedAt should be more recent than createdAt
      expect(new Date(data.comment.updatedAt).getTime()).toBeGreaterThan(
        new Date(data.comment.createdAt).getTime()
      )

      // Verify in database
      const result = await executeQuery(`
        SELECT content, updated_at FROM system.record_comments WHERE id = 'comment_1'
      `)
      expect(result.rows[0].content).toBe('Updated comment text')
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-UPDATE-002: should update @[userId] mention markup in content',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Comment with original @mention
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 2,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
          },
        ],
      })
      // Create users for @mentions (user2 and user3 first, then user1 for active session)
      const user2 = await createAuthenticatedUser({ name: 'Bob', email: 'bob@example.com' })
      const user3 = await createAuthenticatedUser({ name: 'Carol', email: 'carol@example.com' })
      const { user: user1 } = await createAuthenticatedUser({
        name: 'Alice',
        email: 'alice@example.com',
      })
      await executeQuery(`
        INSERT INTO tasks (id, title) VALUES (1, 'Collaborative Task')
      `)
      await executeQuery(
        `INSERT INTO system.record_comments (id, record_id, table_id, user_id, content)
        VALUES ('comment_1', '1', '2', $1, $2)`,
        [user1.id, `Hey @[${user2.user.id}], check this out`]
      )

      // WHEN: User updates comment with new @mention
      const response = await request.patch('/api/tables/2/records/1/comments/comment_1', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          content: `Actually, @[${user3.user.id}] should review this instead`,
        },
      })

      // THEN: Comment updated with new @mention
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.comment.content).toBe(`Actually, @[${user3.user.id}] should review this instead`)
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-UPDATE-003: should return 400 Bad Request for empty content',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: User's own comment
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 3,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
          },
        ],
      })
      const { user } = await createAuthenticatedUser()
      await executeQuery(`
        INSERT INTO tasks (id, title) VALUES (1, 'Task One')
      `)
      await executeQuery(
        `INSERT INTO system.record_comments (id, record_id, table_id, user_id, content)
        VALUES ('comment_1', '1', '1', $1, 'Original comment')`,
        [user.id]
      )

      // WHEN: User attempts to update with empty content
      const response = await request.patch('/api/tables/3/records/1/comments/comment_1', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          content: '',
        },
      })

      // THEN: Returns 400 Bad Request with validation error
      expect(response.status()).toBe(400)

      const data = await response.json()
      expect(data.success).toBe(false)
      expect(data.code).toBe('VALIDATION_ERROR')
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-UPDATE-004: should return 400 Bad Request for content too long',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: User's own comment
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 4,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
          },
        ],
      })
      const { user } = await createAuthenticatedUser()
      await executeQuery(`
        INSERT INTO tasks (id, title) VALUES (1, 'Task One')
      `)
      await executeQuery(
        `INSERT INTO system.record_comments (id, record_id, table_id, user_id, content)
        VALUES ('comment_1', '1', '1', $1, 'Original comment')`,
        [user.id]
      )

      // WHEN: User attempts to update with content exceeding max length
      const longContent = 'a'.repeat(10_001)
      const response = await request.patch('/api/tables/4/records/1/comments/comment_1', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          content: longContent,
        },
      })

      // THEN: Returns 400 Bad Request with validation error
      expect(response.status()).toBe(400)

      const data = await response.json()
      expect(data.success).toBe(false)
      expect(data.code).toBe('VALIDATION_ERROR')
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-UPDATE-005: should return 401 Unauthorized',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: Comment on a record in authenticated app
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 5,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
          },
        ],
      })
      await executeQuery(`
        INSERT INTO tasks (id, title) VALUES (1, 'Task One')
      `)
      await executeQuery(`
        INSERT INTO auth.user (id, name, email) VALUES ('user_1', 'Test User', 'user1@example.com')
      `)
      await executeQuery(`
        INSERT INTO system.record_comments (id, record_id, table_id, user_id, content)
        VALUES ('comment_1', '1', '1', 'user_1', 'Original comment')
      `)

      // WHEN: Unauthenticated user attempts to update comment
      const response = await request.patch('/api/tables/5/records/1/comments/comment_1', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          content: 'Trying to update without auth',
        },
      })

      // THEN: Returns 401 Unauthorized
      expect(response.status()).toBe(401)
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-UPDATE-006: should return 404 (S1)',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Comment authored by different user
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 6,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
          },
        ],
      })
      // Create Bob first (comment owner), then Alice (active session - will try to edit Bob's comment)
      const bob = await createAuthenticatedUser({ name: 'Bob', email: 'bob@example.com' })
      await createAuthenticatedUser({ name: 'Alice', email: 'alice@example.com' })
      await executeQuery(`
        INSERT INTO tasks (id, title) VALUES (1, 'Task One')
      `)
      await executeQuery(
        `INSERT INTO system.record_comments (id, record_id, table_id, user_id, content)
        VALUES ('comment_1', '1', '1', $1, 'Comment by Bob')`,
        [bob.user.id]
      )

      // WHEN: Different user attempts to edit comment
      const response = await request.patch('/api/tables/6/records/1/comments/comment_1', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          content: 'Alice trying to edit Bobs comment',
        },
      })

      // THEN: Returns 404 (S1: anti-enumeration — only author can edit)
      // S1: anti-enumeration
      expect(response.status()).toBe(404)

      const data = await response.json()
      expect(data.success).toBe(false)
      expect(data.code).toBe('NOT_FOUND')
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-UPDATE-007: should return 404 Not Found',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Table with record but comment does not exist
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 7,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
          },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery(`
        INSERT INTO tasks (id, title) VALUES (1, 'Task One')
      `)

      // WHEN: User attempts to update non-existent comment
      const response = await request.patch('/api/tables/7/records/1/comments/nonexistent', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          content: 'Trying to update non-existent comment',
        },
      })

      // THEN: Returns 404 Not Found
      expect(response.status()).toBe(404)

      const data = await response.json()
      expect(data.success).toBe(false)
      expect(data.message).toBe('Resource not found')
      expect(data.code).toBe('NOT_FOUND')
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-UPDATE-008: should return 404 Not Found',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Comment on record owned by different user
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 8,
            name: 'tasks',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text', required: true },
              { id: 2, name: 'owner_id', type: 'single-line-text' },
            ],
          },
        ],
      })
      // Create user_2 first (record/comment author), then authenticate as different user
      const user2 = await createAuthenticatedUser({ name: 'User Two', email: 'user2@example.com' })
      await createAuthenticatedUser({ name: 'User One', email: 'user1@example.com' })
      await executeQuery(
        `INSERT INTO tasks (id, title, owner_id) VALUES (1, 'Task owned by user_2', $1)`,
        [user2.user.id]
      )
      await executeQuery(
        `INSERT INTO system.record_comments (id, record_id, table_id, user_id, content)
        VALUES ('comment_1', '1', '1', $1, 'Comment by user_2')`,
        [user2.user.id]
      )

      // WHEN: user_1 attempts to update comment on record owned by user_2
      const response = await request.patch('/api/tables/8/records/1/comments/comment_1', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          content: 'Cross-user update attempt',
        },
      })

      // THEN: Returns 404 Not Found (don't leak existence for cross-user access)
      expect(response.status()).toBe(404)

      const data = await response.json()
      expect(data.success).toBe(false)
      expect(data.message).toBe('Resource not found')
      expect(data.code).toBe('NOT_FOUND')
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-UPDATE-009: should return 404 Not Found for soft-deleted comment',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: User's own soft-deleted comment
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 9,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
          },
        ],
      })
      const { user } = await createAuthenticatedUser()
      await executeQuery(`
        INSERT INTO tasks (id, title) VALUES (1, 'Task One')
      `)
      await executeQuery(
        `INSERT INTO system.record_comments (id, record_id, table_id, user_id, content, deleted_at)
        VALUES ('comment_1', '1', '1', $1, 'Deleted comment', NOW())`,
        [user.id]
      )

      // WHEN: User attempts to update soft-deleted comment
      const response = await request.patch('/api/tables/9/records/1/comments/comment_1', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          content: 'Trying to update deleted comment',
        },
      })

      // THEN: Returns 404 Not Found (cannot edit deleted comments)
      expect(response.status()).toBe(404)

      const data = await response.json()
      expect(data.success).toBe(false)
      expect(data.message).toBe('Resource not found')
      expect(data.code).toBe('NOT_FOUND')
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-UPDATE-010: should include user metadata in response',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: User updating their own comment
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 10,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
          },
        ],
      })
      const { user } = await createAuthenticatedUser({
        name: 'Alice Johnson',
        email: 'alice@example.com',
      })
      // Update user with image (fixture doesn't support image field)
      await executeQuery(
        `UPDATE auth.user SET image = 'https://example.com/alice.jpg' WHERE id = $1`,
        [user.id]
      )
      await executeQuery(`
        INSERT INTO tasks (id, title) VALUES (1, 'Task One')
      `)
      await executeQuery(
        `INSERT INTO system.record_comments (id, record_id, table_id, user_id, content)
        VALUES ('comment_1', '1', '10', $1, 'Original comment')`,
        [user.id]
      )

      // WHEN: User updates their comment
      const response = await request.patch('/api/tables/10/records/1/comments/comment_1', {
        headers: {
          'Content-Type': 'application/json',
        },
        data: {
          content: 'Updated comment',
        },
      })

      // THEN: Response includes user metadata
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data.comment.user).toMatchObject({
        id: user.id,
        name: 'Alice Johnson',
        image: 'https://example.com/alice.jpg',
      })
      expect(data.comment.user).not.toHaveProperty('email')
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying the complete comment write (create, update, delete) workflow.
  // Single-server strategy: one startServerWithSchema() boot serves a unioned
  // tables[] schema (29 distinct tasks_NNN/confidential_tasks_008 tables). Each
  // test.step hits its own table via /api/tables/N/... and uses distinct user
  // emails + comment ids to avoid cross-step collisions in the shared database.
  // ============================================================================
  test(
    'API-RECORDS-RECORD-HISTORY-COMMENT-WRITE-REGRESSION: developer can complete the full comment write (create, update, delete) workflow',
    { tag: ['@regression', '@domain:records'] },
    async ({
      page,
      request,
      signIn,
      signOut,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      createAuthenticatedMember,
    }) => {
      test.setTimeout(180_000)

      await test.step('Setup: boot server with unioned tables schema covering all 29 scenarios', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              // Step 1: CREATE-001 (title + status)
              {
                id: 1,
                name: 'tasks_001',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text', required: true },
                  { id: 2, name: 'status', type: 'single-line-text' },
                ],
              },
              // Step 2: CREATE-002
              {
                id: 2,
                name: 'tasks_002',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
              },
              // Step 3: CREATE-003
              {
                id: 3,
                name: 'tasks_003',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
              },
              // Step 4: CREATE-004
              {
                id: 4,
                name: 'tasks_004',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
              },
              // Step 5: CREATE-005 (unauthenticated)
              {
                id: 5,
                name: 'tasks_005',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
              },
              // Step 6: CREATE-006 (404 on missing record)
              {
                id: 6,
                name: 'tasks_006',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
              },
              // Step 7: CREATE-007 (cross-user owner_id)
              {
                id: 7,
                name: 'tasks_007',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text', required: true },
                  { id: 2, name: 'owner_id', type: 'single-line-text' },
                ],
              },
              // Step 8: CREATE-008 (forbidden, restricted read)
              {
                id: 8,
                name: 'confidential_tasks_008',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
                permissions: {
                  read: ['admin', 'member'],
                },
              },
              // Step 9: CREATE-009
              {
                id: 9,
                name: 'tasks_009',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
              },
              // Step 10: CREATE-010 (user metadata in response)
              {
                id: 10,
                name: 'tasks_010',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
              },
              // Step 11: DELETE-001
              {
                id: 11,
                name: 'tasks_011',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
              },
              // Step 12: DELETE-002 (admin deletes another user's comment)
              {
                id: 12,
                name: 'tasks_012',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
              },
              // Step 13: DELETE-003 (unauthenticated)
              {
                id: 13,
                name: 'tasks_013',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
              },
              // Step 14: DELETE-004 (forbidden)
              {
                id: 14,
                name: 'tasks_014',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
              },
              // Step 15: DELETE-005 (404 nonexistent comment)
              {
                id: 15,
                name: 'tasks_015',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
              },
              // Step 16: DELETE-006 (cross-user owner_id)
              {
                id: 16,
                name: 'tasks_016',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text', required: true },
                  { id: 2, name: 'owner_id', type: 'single-line-text' },
                ],
              },
              // Step 17: DELETE-007 (already soft-deleted)
              {
                id: 17,
                name: 'tasks_017',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
              },
              // Step 18: DELETE-008 (soft-delete by default)
              {
                id: 18,
                name: 'tasks_018',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
              },
              // Step 19: DELETE-009 (hide deleted from GET)
              {
                id: 19,
                name: 'tasks_019',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
              },
              // Step 20: UPDATE-001
              {
                id: 20,
                name: 'tasks_020',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
              },
              // Step 21: UPDATE-002 (update @mentions)
              {
                id: 21,
                name: 'tasks_021',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
              },
              // Step 22: UPDATE-003 (empty content)
              {
                id: 22,
                name: 'tasks_022',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
              },
              // Step 23: UPDATE-004 (content too long)
              {
                id: 23,
                name: 'tasks_023',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
              },
              // Step 24: UPDATE-005 (unauthenticated)
              {
                id: 24,
                name: 'tasks_024',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
              },
              // Step 25: UPDATE-006 (forbidden, different user)
              {
                id: 25,
                name: 'tasks_025',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
              },
              // Step 26: UPDATE-007 (404 nonexistent)
              {
                id: 26,
                name: 'tasks_026',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
              },
              // Step 27: UPDATE-008 (cross-user owner_id)
              {
                id: 27,
                name: 'tasks_027',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text', required: true },
                  { id: 2, name: 'owner_id', type: 'single-line-text' },
                ],
              },
              // Step 28: UPDATE-009 (soft-deleted comment)
              {
                id: 28,
                name: 'tasks_028',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
              },
              // Step 29: UPDATE-010 (user metadata)
              {
                id: 29,
                name: 'tasks_029',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
              },
            ],
          },
          // Short rate-limit window so 29 sequential sign-ups across steps
          // don't trip the 20/window limit on sign-in/sign-up endpoints.
          { rateLimitWindowSeconds: 1 }
        )
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-CREATE-001: should return 201 Created with comment data', async () => {
        // GIVEN: A running server with valid table and record
        await signOut().catch(() => {})
        const { user } = await createAuthenticatedUser({
          name: 'Alice',
          email: 'alice-001@example.com',
        })
        await executeQuery(`
          INSERT INTO tasks_001 (id, title, status) VALUES (1, 'Task One', 'active')
        `)

        // WHEN: User creates a comment on the record
        const response = await request.post('/api/tables/1/records/1/comments', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            content: 'This is my first comment on this task.',
          },
        })

        // THEN: Returns 201 Created with comment data
        expect(response.status()).toBe(201)

        const data = await response.json()
        expect(data.comment).toBeDefined()
        expect(data.comment.id).toBeDefined()
        expect(data.comment.content).toBe('This is my first comment on this task.')
        expect(data.comment.userId).toBe(user.id)
        expect(data.comment.recordId).toBe('1')
        expect(data.comment.tableId).toBe('1')
        expect(data.comment.createdAt).toBeDefined()

        // Verify comment exists in database
        const result = await executeQuery(`
          SELECT * FROM system.record_comments WHERE table_id = '1' AND record_id = '1'
        `)
        expect(result.rows).toHaveLength(1)
        expect(result.rows[0].content).toBe('This is my first comment on this task.')
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-CREATE-002: should store @[userId] mention markup verbatim in content', async () => {
        // GIVEN: Table with record and multiple users in the organization
        await signOut().catch(() => {})
        // Create second user first (to get their ID for @mention)
        const user2 = await createAuthenticatedUser({
          name: 'Bob',
          email: 'bob-002@example.com',
        })
        // Create first user (this becomes the authenticated user for the request)
        await createAuthenticatedUser({
          name: 'Alice',
          email: 'alice-002@example.com',
        })
        await executeQuery(`
          INSERT INTO tasks_002 (id, title) VALUES (1, 'Collaborative Task')
        `)

        // WHEN: User creates comment with @mention
        const response = await request.post('/api/tables/2/records/1/comments', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            content: `Hey @[${user2.user.id}], can you review this task?`,
          },
        })

        // THEN: Comment is created with @mention preserved
        expect(response.status()).toBe(201)

        const data = await response.json()
        expect(data.comment.content).toBe(`Hey @[${user2.user.id}], can you review this task?`)

        // Verify in database
        const result = await executeQuery(`
          SELECT content FROM system.record_comments WHERE id = '${data.comment.id}'
        `)
        expect(result.rows[0].content).toContain(`@[${user2.user.id}]`)
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-CREATE-003: should return 400 Bad Request for empty content', async () => {
        // GIVEN: Table with a valid record
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'user-003@example.com' })
        await executeQuery(`
          INSERT INTO tasks_003 (id, title) VALUES (1, 'Task One')
        `)

        // WHEN: User attempts to create comment with empty content
        const response = await request.post('/api/tables/3/records/1/comments', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            content: '',
          },
        })

        // THEN: Returns 400 Bad Request with validation error
        expect(response.status()).toBe(400)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.code).toBe('VALIDATION_ERROR')
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-CREATE-004: should return 400 Bad Request for content too long', async () => {
        // GIVEN: Table with a valid record
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'user-004@example.com' })
        await executeQuery(`
          INSERT INTO tasks_004 (id, title) VALUES (1, 'Task One')
        `)

        // WHEN: User attempts to create comment exceeding max length (e.g., 10,000 chars)
        const longContent = 'a'.repeat(10_001)
        const response = await request.post('/api/tables/4/records/1/comments', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            content: longContent,
          },
        })

        // THEN: Returns 400 Bad Request with validation error
        expect(response.status()).toBe(400)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.code).toBe('VALIDATION_ERROR')
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-CREATE-005: should return 401 Unauthorized', async () => {
        // GIVEN: A valid table with record in an authenticated app
        await signOut().catch(() => {})
        await executeQuery(`
          INSERT INTO tasks_005 (id, title) VALUES (1, 'Task One')
        `)

        // WHEN: Unauthenticated user attempts to create comment
        const response = await request.post('/api/tables/5/records/1/comments', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            content: 'Attempting to comment without auth',
          },
        })

        // THEN: Returns 401 Unauthorized
        expect(response.status()).toBe(401)
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-CREATE-006: should return 404 Not Found', async () => {
        // GIVEN: Table exists but record does not
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'user-006@example.com' })

        // WHEN: User attempts to comment on non-existent record
        const response = await request.post('/api/tables/6/records/9999/comments', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            content: 'Comment on non-existent record',
          },
        })

        // THEN: Returns 404 Not Found
        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.message).toBe('Resource not found')
        expect(data.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-CREATE-007: should return 404 Not Found', async () => {
        // GIVEN: Record owned by different user
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'user-007@example.com' })
        await executeQuery(`
          INSERT INTO tasks_007 (id, title, owner_id) VALUES (1, 'Task owned by user_2', 'owner-007-other')
        `)

        // WHEN: user_1 attempts to comment on user_2's record
        const response = await request.post('/api/tables/7/records/1/comments', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            content: 'Cross-user comment attempt',
          },
        })

        // THEN: Returns 404 Not Found (prevent user enumeration)
        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.message).toBe('Resource not found')
        expect(data.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-CREATE-008: should return 404 (S1)', async () => {
        // GIVEN: Viewer user without read permission for the record
        await signOut().catch(() => {})
        await createAuthenticatedViewer({ email: 'viewer-008@example.com' })
        await executeQuery(`
          INSERT INTO confidential_tasks_008 (id, title) VALUES (1, 'Secret Task')
        `)

        // WHEN: User without permission attempts to comment
        const response = await request.post('/api/tables/8/records/1/comments', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            content: 'Trying to comment without permission',
          },
        })

        // THEN: Returns 404 (S1: anti-enumeration)
        // S1: anti-enumeration
        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-CREATE-009: should auto-inject user_id from session', async () => {
        // GIVEN: Authenticated user attempting to create comment
        await signOut().catch(() => {})
        const { user } = await createAuthenticatedUser({
          name: 'Alice',
          email: 'alice-009@example.com',
        })
        await executeQuery(`
          INSERT INTO tasks_009 (id, title) VALUES (1, 'Task One')
        `)

        // WHEN: User creates comment (user_id auto-injected from session)
        const response = await request.post('/api/tables/9/records/1/comments', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            content: 'Comment from authenticated user',
          },
        })

        // THEN: Comment created with correct user_id from session
        expect(response.status()).toBe(201)

        const data = await response.json()
        expect(data.comment.userId).toBe(user.id)

        // Verify in database
        const result = await executeQuery(`
          SELECT user_id FROM system.record_comments WHERE id = '${data.comment.id}'
        `)
        expect(result.rows[0].user_id).toBe(user.id)
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-CREATE-010: should include user metadata in response', async () => {
        // GIVEN: Authenticated user creating a comment
        await signOut().catch(() => {})
        const { user } = await createAuthenticatedUser({
          name: 'Alice Johnson',
          email: 'alice-010@example.com',
        })
        await executeQuery(`
          INSERT INTO tasks_010 (id, title) VALUES (1, 'Task One')
        `)
        // Update user image (not supported by fixture)
        await executeQuery(
          `
          UPDATE auth.user SET image = 'https://example.com/alice.jpg' WHERE id = $1
        `,
          [user.id]
        )

        // WHEN: User creates comment
        const response = await request.post('/api/tables/10/records/1/comments', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            content: 'My comment with user metadata',
          },
        })

        // THEN: Response includes user metadata (name, email, image)
        expect(response.status()).toBe(201)

        const data = await response.json()
        expect(data.comment.user).toMatchObject({
          id: user.id,
          name: 'Alice Johnson',
          image: 'https://example.com/alice.jpg',
        })
        expect(data.comment.user).not.toHaveProperty('email')
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-DELETE-001: should return 204 No Content', async () => {
        // GIVEN: User's own comment on a record
        await signOut().catch(() => {})
        const { user } = await createAuthenticatedUser({
          name: 'Alice',
          email: 'alice-011@example.com',
        })
        await executeQuery(`
          INSERT INTO tasks_011 (id, title) VALUES (1, 'Task One')
        `)
        await executeQuery(
          `INSERT INTO system.record_comments (id, record_id, table_id, user_id, content)
          VALUES ('comment_011', '1', '11', $1, 'Comment to delete')`,
          [user.id]
        )

        // WHEN: User deletes their own comment
        const response = await request.delete('/api/tables/11/records/1/comments/comment_011', {})

        // THEN: Returns 204 No Content
        expect(response.status()).toBe(204)

        // Verify comment is soft-deleted (deleted_at IS NOT NULL)
        const result = await executeQuery(`
          SELECT deleted_at FROM system.record_comments WHERE id = 'comment_011'
        `)
        expect(result.rows[0].deleted_at).not.toBeNull()
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-DELETE-002: should return 204 No Content', async () => {
        // GIVEN: Comment authored by different user, admin user deleting it
        await signOut().catch(() => {})
        // Create Bob first (comment author), then admin (active session)
        const bob = await createAuthenticatedUser({ name: 'Bob', email: 'bob-012@example.com' })
        await signOut().catch(() => {})
        await createAuthenticatedAdmin({ email: 'admin-012@example.com' })
        await executeQuery(`
          INSERT INTO tasks_012 (id, title) VALUES (1, 'Task One')
        `)
        await executeQuery(
          `INSERT INTO system.record_comments (id, record_id, table_id, user_id, content)
          VALUES ('comment_012', '1', '12', $1, 'Comment by Bob')`,
          [bob.user.id]
        )

        // WHEN: Admin deletes another user's comment
        const response = await request.delete('/api/tables/12/records/1/comments/comment_012', {
          headers: {},
        })

        // THEN: Returns 204 No Content (admin can delete any comment)
        expect(response.status()).toBe(204)

        // Verify comment is soft-deleted
        const result = await executeQuery(`
          SELECT deleted_at FROM system.record_comments WHERE id = 'comment_012'
        `)
        expect(result.rows[0].deleted_at).not.toBeNull()
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-DELETE-003: should return 401 Unauthorized', async () => {
        // GIVEN: Comment on a record in authenticated app
        await signOut().catch(() => {})
        await executeQuery(`
          INSERT INTO tasks_013 (id, title) VALUES (1, 'Task One')
        `)
        await executeQuery(`
          INSERT INTO auth.user (id, name, email) VALUES ('user_013', 'Test User 013', 'user-013@example.com')
        `)
        await executeQuery(`
          INSERT INTO system.record_comments (id, record_id, table_id, user_id, content)
          VALUES ('comment_013', '1', '13', 'user_013', 'Comment to delete')
        `)

        // WHEN: Unauthenticated user attempts to delete comment
        const response = await request.delete('/api/tables/13/records/1/comments/comment_013')

        // THEN: Returns 401 Unauthorized
        expect(response.status()).toBe(401)
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-DELETE-004: should return 404 (S1)', async () => {
        // GIVEN: Comment authored by different user, non-admin attempting to delete
        await signOut().catch(() => {})
        // Create Bob first (comment author), then Alice (active session - will try to delete Bob's comment)
        const bob = await createAuthenticatedUser({ name: 'Bob', email: 'bob-014@example.com' })
        await signOut().catch(() => {})
        await createAuthenticatedUser({ name: 'Alice', email: 'alice-014@example.com' })
        await executeQuery(`
          INSERT INTO tasks_014 (id, title) VALUES (1, 'Task One')
        `)
        await executeQuery(
          `INSERT INTO system.record_comments (id, record_id, table_id, user_id, content)
          VALUES ('comment_014', '1', '14', $1, 'Comment by Bob')`,
          [bob.user.id]
        )

        // WHEN: Different non-admin user attempts to delete comment
        const response = await request.delete('/api/tables/14/records/1/comments/comment_014', {})

        // THEN: Returns 404 (S1: anti-enumeration — only author or admin can delete)
        // S1: anti-enumeration
        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-DELETE-005: should return 404 Not Found', async () => {
        // GIVEN: Table with record but comment does not exist
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'user-015@example.com' })
        await executeQuery(`
          INSERT INTO tasks_015 (id, title) VALUES (1, 'Task One')
        `)

        // WHEN: User attempts to delete non-existent comment
        const response = await request.delete(
          '/api/tables/15/records/1/comments/nonexistent-015',
          {}
        )

        // THEN: Returns 404 Not Found
        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.message).toBe('Resource not found')
        expect(data.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-DELETE-006: should return 404 Not Found', async () => {
        // GIVEN: Comment on record owned by different user
        await signOut().catch(() => {})
        // Create Bob first (record/comment author), then Alice (active session)
        const bob = await createAuthenticatedUser({ name: 'Bob', email: 'bob-016@example.com' })
        await signOut().catch(() => {})
        await createAuthenticatedUser({ name: 'Alice', email: 'alice-016@example.com' })
        await executeQuery(
          `INSERT INTO tasks_016 (id, title, owner_id) VALUES (1, 'Task owned by Bob', $1)`,
          [bob.user.id]
        )
        await executeQuery(
          `INSERT INTO system.record_comments (id, record_id, table_id, user_id, content)
          VALUES ('comment_016', '1', '16', $1, 'Comment by Bob')`,
          [bob.user.id]
        )

        // WHEN: user_1 attempts to delete comment on record owned by user_2
        const response = await request.delete('/api/tables/16/records/1/comments/comment_016', {
          headers: {},
        })

        // THEN: Returns 404 Not Found (don't leak existence for cross-user access)
        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.message).toBe('Resource not found')
        expect(data.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-DELETE-007: should return 404 Not Found', async () => {
        // GIVEN: Already soft-deleted comment
        await signOut().catch(() => {})
        const { user } = await createAuthenticatedUser({
          name: 'Alice',
          email: 'alice-017@example.com',
        })
        await executeQuery(`
          INSERT INTO tasks_017 (id, title) VALUES (1, 'Task One')
        `)
        await executeQuery(
          `INSERT INTO system.record_comments (id, record_id, table_id, user_id, content, deleted_at)
          VALUES ('comment_017', '1', '17', $1, 'Already deleted comment', NOW())`,
          [user.id]
        )

        // WHEN: User attempts to delete already-deleted comment
        const response = await request.delete('/api/tables/17/records/1/comments/comment_017', {})

        // THEN: Returns 404 Not Found (already deleted)
        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.message).toBe('Resource not found')
        expect(data.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-DELETE-008: should soft-delete by default', async () => {
        // GIVEN: User's own comment
        await signOut().catch(() => {})
        const { user } = await createAuthenticatedUser({
          name: 'Alice',
          email: 'alice-018@example.com',
        })
        await executeQuery(`
          INSERT INTO tasks_018 (id, title) VALUES (1, 'Task One')
        `)
        await executeQuery(
          `INSERT INTO system.record_comments (id, record_id, table_id, user_id, content)
          VALUES ('comment_018', '1', '18', $1, 'Comment to soft-delete')`,
          [user.id]
        )

        // WHEN: User deletes comment (default behavior)
        const response = await request.delete('/api/tables/18/records/1/comments/comment_018', {})

        // THEN: Comment is soft-deleted (deleted_at set, record still exists)
        expect(response.status()).toBe(204)

        const result = await executeQuery(`
          SELECT id, content, deleted_at FROM system.record_comments WHERE id = 'comment_018'
        `)
        expect(result.rows).toHaveLength(1)
        expect(result.rows[0].content).toBe('Comment to soft-delete')
        expect(result.rows[0].deleted_at).not.toBeNull()
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-DELETE-009: should hide deleted comment from GET requests', async () => {
        // GIVEN: User's own comment with a record_id unique to this step so the
        // list-comments endpoint's record_id filter cleanly isolates this scenario
        // from other steps in the unioned schema.
        await signOut().catch(() => {})
        const { user } = await createAuthenticatedUser({
          name: 'Alice',
          email: 'alice-019@example.com',
        })
        await executeQuery(`
          INSERT INTO tasks_019 (id, title) VALUES (19, 'Task One')
        `)
        await executeQuery(
          `INSERT INTO system.record_comments (id, record_id, table_id, user_id, content)
          VALUES ('comment_019', '19', '19', $1, 'Comment to delete')`,
          [user.id]
        )

        // WHEN: User deletes comment
        await request.delete('/api/tables/19/records/19/comments/comment_019', {})

        // THEN: Subsequent GET request returns 404
        const getResponse = await request.get('/api/tables/19/records/19/comments/comment_019', {})
        expect(getResponse.status()).toBe(404)

        // THEN: List comments excludes deleted comment
        const listResponse = await request.get('/api/tables/19/records/19/comments', {})
        const listData = await listResponse.json()
        expect(listData.comments).toEqual([])
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-UPDATE-001: should return 200 with updated comment data', async () => {
        // GIVEN: User's own comment on a record
        await signOut().catch(() => {})
        const { user } = await createAuthenticatedUser({
          name: 'Alice',
          email: 'alice-020@example.com',
        })
        await executeQuery(`
          INSERT INTO tasks_020 (id, title) VALUES (1, 'Task One')
        `)
        await executeQuery(
          `INSERT INTO system.record_comments (id, record_id, table_id, user_id, content, created_at, updated_at)
          VALUES ('comment_020', '1', '20', $1, 'Original comment', NOW() - INTERVAL '1 hour', NOW() - INTERVAL '1 hour')`,
          [user.id]
        )

        // WHEN: User updates their own comment
        const response = await request.patch('/api/tables/20/records/1/comments/comment_020', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            content: 'Updated comment text',
          },
        })

        // THEN: Returns 200 with updated comment data
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.comment.id).toBe('comment_020')
        expect(data.comment.content).toBe('Updated comment text')
        expect(data.comment.userId).toBe(user.id)
        // updatedAt should be more recent than createdAt
        expect(new Date(data.comment.updatedAt).getTime()).toBeGreaterThan(
          new Date(data.comment.createdAt).getTime()
        )

        // Verify in database
        const result = await executeQuery(`
          SELECT content, updated_at FROM system.record_comments WHERE id = 'comment_020'
        `)
        expect(result.rows[0].content).toBe('Updated comment text')
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-UPDATE-002: should update @[userId] mention markup in content', async () => {
        // GIVEN: Comment with original @mention
        await signOut().catch(() => {})
        // Create users for @mentions (user2 and user3 first, then user1 for active session)
        const user2 = await createAuthenticatedUser({ name: 'Bob', email: 'bob-021@example.com' })
        await signOut().catch(() => {})
        const user3 = await createAuthenticatedUser({
          name: 'Carol',
          email: 'carol-021@example.com',
        })
        await signOut().catch(() => {})
        const { user: user1 } = await createAuthenticatedUser({
          name: 'Alice',
          email: 'alice-021@example.com',
        })
        await executeQuery(`
          INSERT INTO tasks_021 (id, title) VALUES (1, 'Collaborative Task')
        `)
        await executeQuery(
          `INSERT INTO system.record_comments (id, record_id, table_id, user_id, content)
          VALUES ('comment_021', '1', '21', $1, $2)`,
          [user1.id, `Hey @[${user2.user.id}], check this out`]
        )

        // WHEN: User updates comment with new @mention
        const response = await request.patch('/api/tables/21/records/1/comments/comment_021', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            content: `Actually, @[${user3.user.id}] should review this instead`,
          },
        })

        // THEN: Comment updated with new @mention
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.comment.content).toBe(
          `Actually, @[${user3.user.id}] should review this instead`
        )
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-UPDATE-003: should return 400 Bad Request for empty content', async () => {
        // GIVEN: User's own comment
        await signOut().catch(() => {})
        const { user } = await createAuthenticatedUser({ email: 'user-022@example.com' })
        await executeQuery(`
          INSERT INTO tasks_022 (id, title) VALUES (1, 'Task One')
        `)
        await executeQuery(
          `INSERT INTO system.record_comments (id, record_id, table_id, user_id, content)
          VALUES ('comment_022', '1', '22', $1, 'Original comment')`,
          [user.id]
        )

        // WHEN: User attempts to update with empty content
        const response = await request.patch('/api/tables/22/records/1/comments/comment_022', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            content: '',
          },
        })

        // THEN: Returns 400 Bad Request with validation error
        expect(response.status()).toBe(400)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.code).toBe('VALIDATION_ERROR')
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-UPDATE-004: should return 400 Bad Request for content too long', async () => {
        // GIVEN: User's own comment
        await signOut().catch(() => {})
        const { user } = await createAuthenticatedUser({ email: 'user-023@example.com' })
        await executeQuery(`
          INSERT INTO tasks_023 (id, title) VALUES (1, 'Task One')
        `)
        await executeQuery(
          `INSERT INTO system.record_comments (id, record_id, table_id, user_id, content)
          VALUES ('comment_023', '1', '23', $1, 'Original comment')`,
          [user.id]
        )

        // WHEN: User attempts to update with content exceeding max length
        const longContent = 'a'.repeat(10_001)
        const response = await request.patch('/api/tables/23/records/1/comments/comment_023', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            content: longContent,
          },
        })

        // THEN: Returns 400 Bad Request with validation error
        expect(response.status()).toBe(400)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.code).toBe('VALIDATION_ERROR')
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-UPDATE-005: should return 401 Unauthorized', async () => {
        // GIVEN: Comment on a record in authenticated app
        await signOut().catch(() => {})
        await executeQuery(`
          INSERT INTO tasks_024 (id, title) VALUES (1, 'Task One')
        `)
        await executeQuery(`
          INSERT INTO auth.user (id, name, email) VALUES ('user_024', 'Test User 024', 'user-024@example.com')
        `)
        await executeQuery(`
          INSERT INTO system.record_comments (id, record_id, table_id, user_id, content)
          VALUES ('comment_024', '1', '24', 'user_024', 'Original comment')
        `)

        // WHEN: Unauthenticated user attempts to update comment
        const response = await request.patch('/api/tables/24/records/1/comments/comment_024', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            content: 'Trying to update without auth',
          },
        })

        // THEN: Returns 401 Unauthorized
        expect(response.status()).toBe(401)
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-UPDATE-006: should return 404 (S1)', async () => {
        // GIVEN: Comment authored by different user
        await signOut().catch(() => {})
        // Create Bob first (comment owner), then Alice (active session - will try to edit Bob's comment)
        const bob = await createAuthenticatedUser({ name: 'Bob', email: 'bob-025@example.com' })
        await signOut().catch(() => {})
        await createAuthenticatedUser({ name: 'Alice', email: 'alice-025@example.com' })
        await executeQuery(`
          INSERT INTO tasks_025 (id, title) VALUES (1, 'Task One')
        `)
        await executeQuery(
          `INSERT INTO system.record_comments (id, record_id, table_id, user_id, content)
          VALUES ('comment_025', '1', '25', $1, 'Comment by Bob')`,
          [bob.user.id]
        )

        // WHEN: Different user attempts to edit comment
        const response = await request.patch('/api/tables/25/records/1/comments/comment_025', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            content: 'Alice trying to edit Bobs comment',
          },
        })

        // THEN: Returns 404 (S1: anti-enumeration — only author can edit)
        // S1: anti-enumeration
        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-UPDATE-007: should return 404 Not Found', async () => {
        // GIVEN: Table with record but comment does not exist
        await signOut().catch(() => {})
        await createAuthenticatedUser({ email: 'user-026@example.com' })
        await executeQuery(`
          INSERT INTO tasks_026 (id, title) VALUES (1, 'Task One')
        `)

        // WHEN: User attempts to update non-existent comment
        const response = await request.patch('/api/tables/26/records/1/comments/nonexistent-026', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            content: 'Trying to update non-existent comment',
          },
        })

        // THEN: Returns 404 Not Found
        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.message).toBe('Resource not found')
        expect(data.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-UPDATE-008: should return 404 Not Found', async () => {
        // GIVEN: Comment on record owned by different user
        await signOut().catch(() => {})
        // Create user_2 first (record/comment author), then authenticate as different user
        const user2 = await createAuthenticatedUser({
          name: 'User Two',
          email: 'user2-027@example.com',
        })
        await signOut().catch(() => {})
        await createAuthenticatedUser({ name: 'User One', email: 'user1-027@example.com' })
        await executeQuery(
          `INSERT INTO tasks_027 (id, title, owner_id) VALUES (1, 'Task owned by user_2', $1)`,
          [user2.user.id]
        )
        await executeQuery(
          `INSERT INTO system.record_comments (id, record_id, table_id, user_id, content)
          VALUES ('comment_027', '1', '27', $1, 'Comment by user_2')`,
          [user2.user.id]
        )

        // WHEN: user_1 attempts to update comment on record owned by user_2
        const response = await request.patch('/api/tables/27/records/1/comments/comment_027', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            content: 'Cross-user update attempt',
          },
        })

        // THEN: Returns 404 Not Found (don't leak existence for cross-user access)
        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.message).toBe('Resource not found')
        expect(data.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-UPDATE-009: should return 404 Not Found for soft-deleted comment', async () => {
        // GIVEN: User's own soft-deleted comment
        await signOut().catch(() => {})
        const { user } = await createAuthenticatedUser({ email: 'user-028@example.com' })
        await executeQuery(`
          INSERT INTO tasks_028 (id, title) VALUES (1, 'Task One')
        `)
        await executeQuery(
          `INSERT INTO system.record_comments (id, record_id, table_id, user_id, content, deleted_at)
          VALUES ('comment_028', '1', '28', $1, 'Deleted comment', NOW())`,
          [user.id]
        )

        // WHEN: User attempts to update soft-deleted comment
        const response = await request.patch('/api/tables/28/records/1/comments/comment_028', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            content: 'Trying to update deleted comment',
          },
        })

        // THEN: Returns 404 Not Found (cannot edit deleted comments)
        expect(response.status()).toBe(404)

        const data = await response.json()
        expect(data.success).toBe(false)
        expect(data.message).toBe('Resource not found')
        expect(data.code).toBe('NOT_FOUND')
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-UPDATE-010: should include user metadata in response', async () => {
        // GIVEN: User updating their own comment
        await signOut().catch(() => {})
        const { user } = await createAuthenticatedUser({
          name: 'Alice Johnson',
          email: 'alice-029@example.com',
        })
        // Update user with image (fixture doesn't support image field)
        await executeQuery(
          `UPDATE auth.user SET image = 'https://example.com/alice.jpg' WHERE id = $1`,
          [user.id]
        )
        await executeQuery(`
          INSERT INTO tasks_029 (id, title) VALUES (1, 'Task One')
        `)
        await executeQuery(
          `INSERT INTO system.record_comments (id, record_id, table_id, user_id, content)
          VALUES ('comment_029', '1', '29', $1, 'Original comment')`,
          [user.id]
        )

        // WHEN: User updates their comment
        const response = await request.patch('/api/tables/29/records/1/comments/comment_029', {
          headers: {
            'Content-Type': 'application/json',
          },
          data: {
            content: 'Updated comment',
          },
        })

        // THEN: Response includes user metadata
        expect(response.status()).toBe(200)

        const data = await response.json()
        expect(data.comment.user).toMatchObject({
          id: user.id,
          name: 'Alice Johnson',
          image: 'https://example.com/alice.jpg',
        })
        expect(data.comment.user).not.toHaveProperty('email')
      })

      // ── Story 1: a comment caps its mentions at 50 and answers an edit with its resolved mentions

      {
        const { carol, victor } =
          await test.step('API-RECORDS-RECORD-HISTORY-COMMENT-WRITE-REGRESSION-2: a comment caps its mentions at 50 and answers an edit with its resolved mentions', async () => {
            await startServerWithSchema(mentionCapApp, { freshDatabase: true })
            const { user: carol } = await createAuthenticatedMember({
              email: 'carol.dupont@allhands.example',
              name: 'Carol Dupont',
            })
            const { user: victor } = await createAuthenticatedViewer({
              email: 'victor.lambert@allhands.example',
              name: 'Victor Lambert',
            })
            await createAuthenticatedMember({
              email: 'events@allhands.example',
              name: 'Events Team',
            })
            await executeQuery(
              `INSERT INTO announcements (id, title) VALUES (1, 'Quarterly all-hands, 14 October')`
            )
            return { carol, victor }
          })

        await test.step('API-TABLES-RECORDS-COMMENTS-CREATE-011: a comment naming more than 50 distinct people across its markup and mentions is refused with a 400 naming the limit', async () => {
          const inBody = attendeeIds(1, 40)
            .map((id) => `@[${id}]`)
            .join(' ')
          const atLimit = await request.post('/api/tables/31/records/1/comments', {
            data: { content: `Agenda is out: ${inBody}`, mentions: attendeeIds(31, 20) },
          })
          expect(atLimit.status()).toBe(201)
          const overLimit = await request.post('/api/tables/31/records/1/comments', {
            data: { content: `Agenda is out: ${inBody}`, mentions: attendeeIds(31, 21) },
          })
          expect(overLimit.status()).toBe(400)
          expect(JSON.stringify(await overLimit.json())).toContain('at most 50 people')
        })

        await test.step('API-TABLES-RECORDS-COMMENTS-UPDATE-011: the edited comment carries its resolved mentions, as the created one does', async () => {
          const created = await request.post('/api/tables/31/records/1/comments', {
            data: { content: 'Room B is booked for the rehearsal.' },
          })
          const { id } = ((await created.json()) as { comment: { id: string } }).comment
          const edited = await request.patch(`/api/tables/31/records/1/comments/${id}`, {
            data: {
              content: `Room B is booked — @[${carol.id}] and @[${victor.id}], bring the deck.`,
            },
          })
          expect(edited.status()).toBe(200)
          const { comment } = (await edited.json()) as { comment: { mentions?: unknown } }
          expect(comment.mentions).toEqual([{ id: carol.id, name: 'Carol Dupont' }])
        })
      }

      // ── Story 2: a comment's file downloads for its readers only, and goes with the comment

      await test.step('API-RECORDS-RECORD-HISTORY-COMMENT-WRITE-REGRESSION-3: the purchasing desk, where buyers comment on suppliers with files', async () => {
        await startServerWithSchema(purchasingDesk, { freshDatabase: true })
        await createAuthenticatedViewer({
          email: 'sam@purchasing.example',
          password: 'Purchasing-Desk-2026!',
          name: 'Sam Petit',
        })
        await createAuthenticatedMember({ email: 'lea@purchasing.example', name: 'Léa Moreau' })
        await request.post('/api/tables/suppliers/records', {
          data: { fields: { name: 'Ravel Emballages' } },
        })
      })

      /** Léa posts the signed quote on supplier Ravel; answers its id and address. */
      const postQuote = async () => {
        const posted = await request.post('/api/tables/suppliers/records/1/comments', {
          multipart: {
            content: 'Signed quote attached.',
            files: { name: 'quote-Q-2207.pdf', mimeType: 'application/pdf', buffer: SIGNED_QUOTE },
          },
        })
        expect(posted.status(), await posted.text()).toBe(201)
        const { comment } = (await posted.json()) as {
          comment: {
            id: string
            attachments?: readonly { name: string; type: string; size: number; url: string }[]
          }
        }
        return comment
      }

      await test.step('API-TABLES-RECORDS-COMMENTS-CREATE-012: a file attached to a comment downloads for whoever may read the record comments, and answers 404 to a signed-in reader who may not and to a visitor', async () => {
        const comment = await postQuote()
        expect(comment.attachments).toEqual([
          expect.objectContaining({
            name: 'quote-Q-2207.pdf',
            type: 'application/pdf',
            size: SIGNED_QUOTE.length,
          }),
        ])
        const url = comment.attachments?.[0]?.url ?? ''
        const own = await request.get(url)
        expect(own.status()).toBe(200)
        expect(Buffer.compare(await own.body(), SIGNED_QUOTE)).toBe(0)
        await signIn({ email: 'sam@purchasing.example', password: 'Purchasing-Desk-2026!' })
        const viewer = await request.get(url)
        expect(viewer.status()).toBe(404)
        expect((await viewer.body()).includes(Buffer.from('Quote Q-2207'))).toBe(false)
        await signOut()
        expect((await request.get(url)).status()).toBe(404)
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-DELETE-010: deleting a comment removes its files, whose address then answers 404, its author included, and whose catalogue entry and bytes are gone from storage', async () => {
        await createAuthenticatedMember({ email: 'noe@purchasing.example', name: 'Noé Martin' })
        const comment = await postQuote()
        const url = comment.attachments?.[0]?.url ?? ''
        expect(url, 'the comment lists no attached file').not.toBe('')
        expect((await request.get(url)).status()).toBe(200)
        const catalogued = `SELECT count(*) AS n FROM system.file_storage_metadata WHERE filename = 'quote-Q-2207.pdf'`
        expect(Number((await executeQuery(catalogued)).rows[0]?.['n'])).toBe(2)
        const deleted = await request.delete(
          `/api/tables/suppliers/records/1/comments/${comment.id}`
        )
        expect(deleted.ok(), await deleted.text()).toBe(true)
        expect((await request.get(url)).status()).toBe(404)
        expect(Number((await executeQuery(catalogued)).rows[0]?.['n'])).toBe(1)
      })

      // ── Story 3: a comment's file follows its thread, its name and its post

      await test.step('API-TABLES-RECORDS-COMMENTS-CREATE-013: a comment file and its thumbnail answer a signed-out visitor 404 wherever the thread is closed to her, and 200 once the comment is published where she may read it', async () => {
        await startServerWithSchema(furnitureShop, { freshDatabase: true })
        await createAuthenticatedAdmin({
          name: 'Odile Garnier',
          email: 'odile@furniture.example',
          password: 'Furniture-Shop-2026!',
        })
        await request.post('/api/tables/products/records', {
          data: { fields: { name: 'Oak chair' } },
        })
        await request.post('/api/tables/journal/records', {
          data: { fields: { title: 'How we oil our oak' } },
        })
        await signOut()
        await request.post('/api/auth/sign-up/email', {
          data: {
            name: 'Léa Moreau',
            email: 'lea@customer.example',
            password: 'Customer-Lea-2026!',
          },
        })
        await signIn({ email: 'lea@customer.example', password: 'Customer-Lea-2026!' })
        const onProduct = await postPhoto(request, 'products', 'The armrest is cracked.', {
          name: 'armrest.png',
          buffer: ARMREST_PNG,
        })
        const onJournal = await postPhoto(request, 'journal', 'Mine after two years.', {
          name: 'armrest-journal.png',
          buffer: ARMREST_PNG,
        })
        await signOut()
        expect((await request.get('/api/tables/products/records/1/comments')).status()).toBe(401)
        expect((await request.get(onProduct.url)).status()).toBe(404)
        expect((await request.get(`${onProduct.url}?width=480`)).status()).toBe(404)
        expect((await request.get(onJournal.url)).status()).toBe(404)
        expect((await request.get(`${onJournal.url}?width=480`)).status()).toBe(404)
        await signIn({ email: 'odile@furniture.example', password: 'Furniture-Shop-2026!' })
        const approved = await request.patch(
          `/api/tables/journal/records/1/comments/${onJournal.commentId}`,
          { data: { status: 'approved' } }
        )
        expect(approved.status()).toBe(200)
        await signOut()
        expect((await request.get(onJournal.url)).status()).toBe(200)
        expect((await request.get(`${onJournal.url}?width=480`)).status()).toBe(200)
        expect((await request.get(onProduct.url)).status()).toBe(404)
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-CREATE-015: a comment post with files is admitted as a form upload is, on SQLite and PostgreSQL, and a refused post keeps nothing', async () => {
        await expectCommentUploadAdmission({
          request,
          startServerWithSchema,
          createAuthenticatedMember,
          executeQuery,
          signOut,
        })
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-CREATE-016: a comment image has one thumbnail, 480 wide, never wider than the image, WebP, the same bytes whatever other width is asked', async () => {
        await startServerWithSchema(furnitureShop, { freshDatabase: true })
        await createAuthenticatedMember({ email: 'lea@customer.example', name: 'Léa Moreau' })
        await request.post('/api/tables/products/records', {
          data: { fields: { name: 'Oak chair' } },
        })
        const chairPng = Buffer.from(
          await page.evaluate(() => {
            const canvas = document.createElement('canvas')
            canvas.width = 960
            canvas.height = 640
            const pen = canvas.getContext('2d')!
            pen.fillStyle = '#8b5a2b'
            pen.fillRect(0, 0, 960, 640)
            return canvas.toDataURL('image/png').split(',')[1] ?? ''
          }),
          'base64'
        )
        const chair = await postPhoto(request, 'products', 'The oak chair, front.', {
          name: 'oak-chair.png',
          buffer: chairPng,
        })
        const swatch = await postPhoto(request, 'products', 'The oil shade.', {
          name: 'swatch.png',
          buffer: ARMREST_PNG,
        })
        const sizeOf = async (bytes: Buffer): Promise<readonly [number, number]> =>
          page.evaluate(async (data) => {
            const blob = await (await fetch(`data:image/webp;base64,${data}`)).blob()
            const bitmap = await createImageBitmap(blob)
            return [bitmap.width, bitmap.height] as const
          }, bytes.toString('base64'))
        const thumbnail = await request.get(`${chair.url}?width=480`)
        expect(thumbnail.status()).toBe(200)
        expect(thumbnail.headers()['content-type']).toContain('image/webp')
        const thumbnailBytes = await thumbnail.body()
        expect(await sizeOf(thumbnailBytes)).toEqual([480, 320])
        for (const width of ['2048', '17', '479']) {
          const other = await request.get(`${chair.url}?width=${width}`)
          expect(other.status(), width).toBe(200)
          expect(Buffer.compare(await other.body(), thumbnailBytes), width).toBe(0)
        }
        const small = await request.get(`${swatch.url}?width=2048`)
        expect(small.status()).toBe(200)
        expect(await sizeOf(await small.body())).toEqual([1, 1])
      })

      /** How many files the storage catalogue holds. */
      const stored = async (): Promise<number> =>
        Number(
          (await executeQuery(`SELECT count(*) AS n FROM system.file_storage_metadata`)).rows[0]?.[
            'n'
          ]
        )

      await test.step('API-TABLES-RECORDS-COMMENTS-CREATE-014: a file named only dots or with no name is refused with 400 and nothing is kept, and an empty nameless part is no file', async () => {
        await startServerWithSchema(purchasingDesk, { freshDatabase: true })
        await createAuthenticatedMember({ email: 'lea@purchasing.example', name: 'Léa Moreau' })
        await request.post('/api/tables/suppliers/records', {
          data: { fields: { name: 'Ravel Emballages' } },
        })
        const comments = '/api/tables/suppliers/records/1/comments'
        const dot = await request.post(comments, {
          multipart: {
            content: 'Quote attached.',
            files: { name: '.', mimeType: 'application/pdf', buffer: SIGNED_QUOTE },
          },
        })
        const nameless = await request.post(
          comments,
          rawMultipart('Quote attached.', '', SIGNED_QUOTE)
        )
        expect(dot.status(), await dot.text()).toBe(400)
        expect(nameless.status(), await nameless.text()).toBe(400)
        expect(await stored()).toBe(0)
        expect(await (await request.get(comments)).text()).not.toContain('Quote attached.')
        const noFile = await request.post(
          comments,
          rawMultipart('Called Ravel, quote to follow.', '', Buffer.alloc(0))
        )
        expect(noFile.status(), await noFile.text()).toBe(201)
        const { comment } = (await noFile.json()) as {
          comment: { attachments?: readonly unknown[] }
        }
        expect(comment.attachments ?? []).toEqual([])
        expect(await stored()).toBe(0)
      })

      // ── Story 4: a comment and its file follow their record

      const buyer = { email: 'lea@purchasing.example', password: 'Purchasing-Desk-2026!' }
      const head = { email: 'odile@purchasing.example', password: 'Purchasing-Desk-2026!' }

      await test.step('API-TABLES-RECORDS-COMMENTS-CREATE-017: the file of a comment answers 404 while its record is in the trash, again once it is restored, and 404 once it is deleted for good', async () => {
        await startServerWithSchema(supplierRegister, { freshDatabase: true })
        await createAuthenticatedAdmin({ ...head, name: 'Odile Garnier' })
        await createAuthenticatedMember({ ...buyer, name: 'Léa Moreau' })
        const created = await request.post('/api/tables/suppliers/records', {
          data: { fields: { name: 'Ravel Emballages' } },
        })
        expect(created.status(), await created.text()).toBe(201)
        const { url } = await postPhoto(request, 'suppliers', 'The crate arrived so.', {
          name: 'crate.png',
          buffer: ARMREST_PNG,
        })
        /** What the file answers its author, then the admin. */
        const answers = async (): Promise<readonly number[]> => {
          await signIn(buyer)
          const author = (await request.get(url)).status()
          await signIn(head)
          return [author, (await request.get(url)).status()]
        }
        expect(await answers()).toEqual([200, 200])
        expect((await request.delete('/api/tables/suppliers/records/1')).ok()).toBe(true)
        expect(await answers()).toEqual([404, 404])
        expect((await request.post('/api/tables/suppliers/records/1/restore')).ok()).toBe(true)
        expect(await answers()).toEqual([200, 200])
        const erased = await request.delete('/api/tables/suppliers/records/1?permanent=true')
        expect(erased.ok(), await erased.text()).toBe(true)
        expect(await answers()).toEqual([404, 404])
      })

      await test.step('API-TABLES-RECORDS-COMMENTS-DELETE-011: a record deleted for good takes its comments, their files and those of its cascaded records with it, while a record in the trash keeps its own', async () => {
        const names = ['Tissot', 'Marchand', 'Bertin', 'Aubry']
        const created = await request.post('/api/tables/suppliers/records/batch', {
          data: { records: names.map((name) => ({ fields: { name } })) },
        })
        expect(created.status(), await created.text()).toBe(201)
        const contract = await request.post('/api/tables/contracts/records', {
          data: { fields: { reference: 'C-2207', supplier: 4 } },
        })
        expect(contract.status(), await contract.text()).toBe(201)
        const visited_on = new Date(Date.now() - 60 * 86_400_000).toISOString()
        const visit = await request.post('/api/tables/visits/records', {
          data: { fields: { purpose: 'Yearly audit', visited_on } },
        })
        expect(visit.status(), await visit.text()).toBe(201)
        for (const [record, document] of [
          ['suppliers/records/2', 'purged'],
          ['suppliers/records/3', 'batch'],
          ['suppliers/records/4', 'parent'],
          ['suppliers/records/5', 'in-the-trash'],
          ['contracts/records/1', 'child'],
          ['visits/records/1', 'swept'],
        ] as const) {
          await postDocument(request, record, document)
        }
        expect(await keptComments(executeQuery, 'postgres')).toEqual(
          storedAs(['purged', 'batch', 'parent', 'in-the-trash', 'child', 'swept'])
        )
        for (const address of ['5', '2?purge=true', '4?permanent=true']) {
          const deleted = await request.delete(`/api/tables/suppliers/records/${address}`)
          expect(deleted.ok(), `${address}: ${await deleted.text()}`).toBe(true)
        }
        const batch = await request.delete('/api/tables/suppliers/records/batch', {
          data: { ids: ['3'], permanent: true },
        })
        expect(batch.ok(), await batch.text()).toBe(true)
        const sweep = await request.post('/api/internal/tables/retention-due', {
          headers: INTERNAL_SCHEDULER_HEADERS,
        })
        expect(await sweep.json()).toEqual({ deleted: { visits: 1 } })
        await expect(async () =>
          expect(await keptComments(executeQuery, 'postgres')).toEqual(storedAs(['in-the-trash']))
        ).toPass({ timeout: 5000 })
      })
    }
  )

  // ── A comment mentions at most 50 people ──────────────────────────────────
  //
  // A comment's mentions are the distinct ids of its `@[<user id>]` markup and
  // its optional `mentions` array, merged. Each one is an audience lookup and,
  // for a `mentionsOnly` automation, a recipient — so the list is capped. The
  // cap counts DISTINCT ids across both carriers: an id named in the body and
  // in the array is one mention. Beyond 50, the request is refused whole with a
  // 400 that names the limit; nothing is stored and nothing is silently dropped.
  const mentionCapApp = {
    name: 'all-hands',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        id: 31,
        name: 'announcements',
        fields: [{ id: 1, name: 'title', type: 'single-line-text' as const, required: true }],
        permissions: {
          read: ['admin', 'member'],
          create: ['admin', 'member'],
          comment: ['admin', 'member'],
        },
        comments: { threading: true },
      },
    ],
  } as const

  test(
    'API-TABLES-RECORDS-COMMENTS-CREATE-011: a comment naming more than 50 distinct people across its markup and mentions is refused with a 400 naming the limit',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a member posting on the all-hands announcement
      await startServerWithSchema(mentionCapApp)
      await createAuthenticatedMember({ email: 'events@allhands.example', name: 'Events Team' })
      await executeQuery(
        `INSERT INTO announcements (id, title) VALUES (1, 'Quarterly all-hands, 14 October')`
      )

      // AND (boundary control): 40 people in the body and 20 in the array, 10 of
      // them in both, is exactly 50 distinct mentions — accepted
      const inBody = attendeeIds(1, 40)
      const atLimit = await request.post('/api/tables/31/records/1/comments', {
        data: {
          content: `Agenda is out: ${inBody.map((id) => `@[${id}]`).join(' ')}`,
          mentions: attendeeIds(31, 20),
        },
      })
      expect(atLimit.status()).toBe(201)

      // WHEN: the same body is posted with one more distinct person in the array
      const overLimit = await request.post('/api/tables/31/records/1/comments', {
        data: {
          content: `Agenda is out: ${inBody.map((id) => `@[${id}]`).join(' ')}`,
          mentions: attendeeIds(31, 21),
        },
      })

      // THEN: 400, a validation error whose message names the limit of 50
      expect(overLimit.status()).toBe(400)
      const refusal = (await overLimit.json()) as {
        code: string
        errors: { message: string }[]
      }
      expect(refusal.code).toBe('VALIDATION_ERROR')
      expect(refusal.errors.map((error) => error.message).join(' ')).toContain('at most 50 people')

      // AND: only the comment at the limit was stored
      const stored = await executeQuery(
        `SELECT id FROM system.record_comments WHERE record_id = '1' AND table_id = '31'`
      )
      expect(stored.rowCount).toBe(1)
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-UPDATE-011: the edited comment carries its resolved mentions, as the created one does',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedViewer,
    }) => {
      // GIVEN: Carol (a member, who reads announcements), Victor (a viewer, who does not)
      await startServerWithSchema(mentionCapApp)
      const { user: carol } = await createAuthenticatedMember({
        email: 'carol.dupont@allhands.example',
        name: 'Carol Dupont',
      })
      const { user: victor } = await createAuthenticatedViewer({
        email: 'victor.lambert@allhands.example',
        name: 'Victor Lambert',
      })
      await createAuthenticatedMember({ email: 'events@allhands.example', name: 'Events Team' })
      await executeQuery(
        `INSERT INTO announcements (id, title) VALUES (1, 'Quarterly all-hands, 14 October')`
      )

      // AND (control): the create response already carries a mentions list — empty here
      const created = await request.post('/api/tables/31/records/1/comments', {
        data: { content: 'Room B is booked for the rehearsal.' },
      })
      expect(created.status()).toBe(201)
      const createdComment = (
        (await created.json()) as { comment: { id: string; mentions: unknown } }
      ).comment
      expect(createdComment.mentions).toEqual([])

      // WHEN: the author edits it to mention Carol and Victor
      const edited = await request.patch(`/api/tables/31/records/1/comments/${createdComment.id}`, {
        data: { content: `Room B is booked — @[${carol.id}] and @[${victor.id}], bring the deck.` },
      })

      // THEN: the edit answers with the mentions resolved — Carol by name, and no Victor
      expect(edited.status()).toBe(200)
      const { comment } = (await edited.json()) as { comment: { mentions?: unknown } }
      expect(comment.mentions).toEqual([{ id: carol.id, name: 'Carol Dupont' }])
    }
  )

  // ============================================================================
  // Files attached to a comment (DEC-1819)
  //
  // A comment posted as multipart/form-data carries its files in `files`; the
  // answer lists them under `attachments`, each with the address it downloads
  // from. That address answers to whoever may read the record's comments, 404
  // to anyone else, and 404 to everyone once the comment is deleted.
  // ============================================================================

  /** A purchasing desk: staff read and comment on suppliers, viewers see nothing. */
  const purchasingDesk = {
    name: 'purchasing-desk',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'suppliers',
        fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
        permissions: {
          read: ['admin', 'member'],
          create: ['admin', 'member'],
          comment: ['admin', 'member'],
        },
      },
    ],
  } as const

  const SIGNED_QUOTE = Buffer.from('%PDF-1.4\n% Quote Q-2207, signed\n%%EOF\n')

  test(
    'API-TABLES-RECORDS-COMMENTS-CREATE-012: a file attached to a comment downloads for whoever may read the record comments, and answers 404 to a signed-in reader who may not and to a visitor',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      signIn,
      signOut,
    }) => {
      // GIVEN: Léa, a buyer, comments on supplier Ravel with the signed quote attached
      await startServerWithSchema(purchasingDesk)
      await createAuthenticatedViewer({
        email: 'sam@purchasing.example',
        password: 'Purchasing-Desk-2026!',
        name: 'Sam Petit',
      })
      await createAuthenticatedMember({ email: 'lea@purchasing.example', name: 'Léa Moreau' })
      await request.post('/api/tables/suppliers/records', {
        data: { fields: { name: 'Ravel Emballages' } },
      })
      const posted = await request.post('/api/tables/suppliers/records/1/comments', {
        multipart: {
          content: 'Signed quote attached.',
          files: { name: 'quote-Q-2207.pdf', mimeType: 'application/pdf', buffer: SIGNED_QUOTE },
        },
      })
      expect(posted.status(), await posted.text()).toBe(201)
      const { comment } = (await posted.json()) as {
        comment: {
          attachments?: readonly { name: string; type: string; size: number; url: string }[]
        }
      }

      // THEN: the comment lists its file, by name, type and size
      expect(comment.attachments).toEqual([
        expect.objectContaining({
          name: 'quote-Q-2207.pdf',
          type: 'application/pdf',
          size: SIGNED_QUOTE.length,
        }),
      ])
      const url = comment.attachments?.[0]?.url ?? ''

      // AND: Léa, who reads the comments, downloads it byte for byte
      const own = await request.get(url)
      expect(own.status()).toBe(200)
      expect(Buffer.compare(await own.body(), SIGNED_QUOTE)).toBe(0)

      // WHEN: Sam, a viewer who may not read the suppliers, asks for it
      await signIn({ email: 'sam@purchasing.example', password: 'Purchasing-Desk-2026!' })
      const viewer = await request.get(url)

      // THEN: 404, and not a byte of the quote
      expect(viewer.status()).toBe(404)
      expect((await viewer.body()).includes(Buffer.from('Quote Q-2207'))).toBe(false)

      // WHEN: a visitor who is signed in to nothing asks for it
      await signOut()
      const visitor = await request.get(url)

      // THEN: 404 as well
      expect(visitor.status()).toBe(404)
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-DELETE-010: deleting a comment removes its files, whose address then answers 404, its author included, and whose catalogue entry and bytes are gone from storage',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: Léa's comment on supplier Ravel with the signed quote, which she can download
      await startServerWithSchema(purchasingDesk)
      await createAuthenticatedMember({ email: 'lea@purchasing.example', name: 'Léa Moreau' })
      await request.post('/api/tables/suppliers/records', {
        data: { fields: { name: 'Ravel Emballages' } },
      })
      const posted = await request.post('/api/tables/suppliers/records/1/comments', {
        multipart: {
          content: 'Signed quote attached.',
          files: { name: 'quote-Q-2207.pdf', mimeType: 'application/pdf', buffer: SIGNED_QUOTE },
        },
      })
      expect(posted.status(), await posted.text()).toBe(201)
      const { comment } = (await posted.json()) as {
        comment: { id: string; attachments?: readonly { url: string }[] }
      }
      const url = comment.attachments?.[0]?.url ?? ''
      expect(url, 'the comment lists no attached file').not.toBe('')
      expect((await request.get(url)).status()).toBe(200)
      // Positive control: the file is in the storage catalogue, under its name
      const catalogued = `SELECT count(*) AS n FROM system.file_storage_metadata WHERE filename = 'quote-Q-2207.pdf'`
      expect(Number((await executeQuery(catalogued)).rows[0]?.['n'])).toBe(1)

      // WHEN: she deletes the comment
      const deleted = await request.delete(`/api/tables/suppliers/records/1/comments/${comment.id}`)
      expect(deleted.ok(), await deleted.text()).toBe(true)

      // THEN: the quote no longer downloads, for her either
      expect((await request.get(url)).status()).toBe(404)

      // AND: storage no longer holds it: no catalogue entry bears its name, so
      // no byte of it is kept behind a hidden comment (DEC-1827 point 7)
      expect(Number((await executeQuery(catalogued)).rows[0]?.['n'])).toBe(0)
    }
  )

  // ── A comment's file, its thumbnail and its name (DEC-1837) ──

  /**
   * A furniture shop: its catalogue and its journal are read by everyone.
   * Customers sign in to comment on a product; anyone, signed out included,
   * may comment on the journal, where every comment waits for approval.
   */
  const furnitureShop = {
    name: 'furniture-shop',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'products',
        fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
        permissions: { read: 'all', create: 'authenticated', comment: 'authenticated' },
      },
      {
        id: 2,
        name: 'journal',
        fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
        permissions: { read: 'all', create: 'authenticated', comment: 'all' },
        comments: { guestComments: true, moderation: 'manual' },
      },
    ],
  } as const

  test(
    'API-TABLES-RECORDS-COMMENTS-CREATE-013: a comment file and its thumbnail answer a signed-out visitor 404 wherever the thread is closed to her, a table everyone reads included, and 200 only once the comment is published where she may read it',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signIn, signOut }) => {
      // GIVEN: Odile runs the shop; Léa, a customer, photographs the oak
      // chair's armrest under the product and under the journal's post
      await startServerWithSchema(furnitureShop)
      await createAuthenticatedAdmin({
        name: 'Odile Garnier',
        email: 'odile@furniture.example',
        password: 'Furniture-Shop-2026!',
      })
      await request.post('/api/tables/products/records', {
        data: { fields: { name: 'Oak chair' } },
      })
      await request.post('/api/tables/journal/records', {
        data: { fields: { title: 'How we oil our oak' } },
      })
      await signOut()
      await request.post('/api/auth/sign-up/email', {
        data: { name: 'Léa Moreau', email: 'lea@customer.example', password: 'Customer-Lea-2026!' },
      })
      await signIn({ email: 'lea@customer.example', password: 'Customer-Lea-2026!' })
      const onProduct = await postPhoto(request, 'products', 'The armrest is cracked.', {
        name: 'armrest.png',
        buffer: ARMREST_PNG,
      })
      const onJournal = await postPhoto(request, 'journal', 'Mine after two years.', {
        name: 'armrest-journal.png',
        buffer: ARMREST_PNG,
      })

      // WHEN: a visitor, signed in to nothing, asks for the product's thread,
      // its file and its thumbnail
      await signOut()
      const thread = await request.get('/api/tables/products/records/1/comments')
      const file = await request.get(onProduct.url)
      const thumbnail = await request.get(`${onProduct.url}?width=480`)

      // THEN: the thread is closed to her, and so are the file and its thumbnail
      expect(thread.status()).toBe(401)
      expect(file.status()).toBe(404)
      expect(thumbnail.status()).toBe(404)

      // AND: on the journal, whose thread she may read, the comment still
      // waiting for approval keeps its file from her
      expect((await request.get(onJournal.url)).status()).toBe(404)
      expect((await request.get(`${onJournal.url}?width=480`)).status()).toBe(404)

      // WHEN: Odile approves it
      await signIn({ email: 'odile@furniture.example', password: 'Furniture-Shop-2026!' })
      const approved = await request.patch(
        `/api/tables/journal/records/1/comments/${onJournal.commentId}`,
        { data: { status: 'approved' } }
      )
      expect(approved.status()).toBe(200)
      await signOut()

      // THEN: the visitor reads the file and its thumbnail
      expect((await request.get(onJournal.url)).status()).toBe(200)
      expect((await request.get(`${onJournal.url}?width=480`)).status()).toBe(200)

      // AND: the product's file stays closed to her
      expect((await request.get(onProduct.url)).status()).toBe(404)
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-CREATE-014: a comment file needs a usable name: a file named only dots or with no name is refused with 400 and nothing is kept, and an empty part with no name, as a form sends when no file was chosen, is no file at all',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: Léa, a buyer at the purchasing desk
      await startServerWithSchema(purchasingDesk)
      await createAuthenticatedMember({ email: 'lea@purchasing.example', name: 'Léa Moreau' })
      await request.post('/api/tables/suppliers/records', {
        data: { fields: { name: 'Ravel Emballages' } },
      })
      const comments = '/api/tables/suppliers/records/1/comments'
      const stored = async (): Promise<number> =>
        Number(
          (await executeQuery(`SELECT count(*) AS n FROM system.file_storage_metadata`)).rows[0]?.[
            'n'
          ]
        )

      // WHEN: she posts a file named `.`, then one with an empty name
      const dot = await request.post(comments, {
        multipart: {
          content: 'Quote attached.',
          files: { name: '.', mimeType: 'application/pdf', buffer: SIGNED_QUOTE },
        },
      })
      const nameless = await request.post(
        comments,
        rawMultipart('Quote attached.', '', SIGNED_QUOTE)
      )

      // THEN: each is refused with 400, and neither the comment nor the file is kept
      expect(dot.status(), await dot.text()).toBe(400)
      expect(nameless.status(), await nameless.text()).toBe(400)
      expect(await stored()).toBe(0)
      expect(await (await request.get(comments)).text()).not.toContain('Quote attached.')

      // WHEN: she posts a note whose file part is empty and nameless, as a
      // form does when no file was chosen
      const noFile = await request.post(
        comments,
        rawMultipart('Called Ravel, quote to follow.', '', Buffer.alloc(0))
      )

      // THEN: the note is posted, carrying no file
      expect(noFile.status(), await noFile.text()).toBe(201)
      const { comment } = (await noFile.json()) as { comment: { attachments?: readonly unknown[] } }
      expect(comment.attachments ?? []).toEqual([])
      expect(await stored()).toBe(0)
    }
  )

  /**
   * A shop's back office on a small host: the journal takes guest comments,
   * buyers comment on orders, and only admins comment on suppliers. A body
   * without files may hold 4 KiB, a file 64 KiB, and uploads arriving at once
   * 32 KiB of the host's temporary disk.
   */
  const smallHostShop = {
    name: 'small-host-shop',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'journal',
        fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
        permissions: { read: 'all', create: 'authenticated', comment: 'all' },
        comments: { guestComments: true },
      },
      {
        id: 2,
        name: 'orders',
        fields: [{ id: 1, name: 'reference', type: 'single-line-text', required: true }],
        permissions: { read: 'authenticated', create: 'authenticated', comment: 'authenticated' },
      },
      {
        id: 3,
        name: 'suppliers',
        fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
        permissions: { read: 'authenticated', create: 'authenticated', comment: ['admin'] },
      },
    ],
  } as const
  const SMALL_HOST_ENV = {
    API_BODY_LIMIT_BYTES: '4096',
    STORAGE_MAX_FILE_SIZE: '65536',
    UPLOAD_SPOOL_MAX_BYTES: '32768',
  }

  /**
   * API-TABLES-RECORDS-COMMENTS-CREATE-015 on SQLite then PostgreSQL: a comment
   * post with files is admitted as a form upload is.
   */
  const expectCommentUploadAdmission = async ({
    request,
    startServerWithSchema,
    createAuthenticatedMember,
    executeQuery,
    signOut,
  }: CommentUploadAdmissionFixtures): Promise<void> => {
    const count = async (sql: string): Promise<number> =>
      Number((await executeQuery(sql)).rows[0]?.['n'])
    for (const dialect of ['sqlite', 'postgres'] as const) {
      const sys = (name: string) => (dialect === 'sqlite' ? `system_${name}` : `system.${name}`)
      const cataloguedAs = (prefix: string) =>
        count(
          `SELECT count(*) AS n FROM ${sys('file_storage_metadata')} WHERE filename LIKE '${prefix}%'`
        )
      const commentsSaying = (text: string) =>
        count(`SELECT count(*) AS n FROM ${sys('record_comments')} WHERE content = '${text}'`)

      // GIVEN: the small host's shop, on this engine
      const { url } = await startServerWithSchema(smallHostShop, {
        mode: 'spawn',
        databaseEngine: dialect,
        env: SMALL_HOST_ENV,
        ...(dialect === 'postgres' ? { freshDatabase: true } : {}),
      })
      await createAuthenticatedMember({ email: 'nina@shop.example', name: 'Nina Moreau' })
      for (const [table, field, value] of [
        ['journal', 'title', 'Spring opening hours'],
        ['orders', 'reference', 'ORD-1043'],
        ['suppliers', 'name', 'Ravel Emballages'],
      ] as const) {
        await request.post(`/api/tables/${table}/records`, {
          data: { fields: { [field]: value } },
        })
      }

      // WHEN: a member who may not comment on suppliers posts a file just
      // over the body limit there
      const notWriter = await request.post('/api/tables/suppliers/records/1/comments', {
        multipart: { content: 'Supplier quote.', files: pdfOf('denied-supplier.pdf', 5000) },
      })
      // THEN: refused as too large, keeping nothing
      expect(notWriter.status(), `${dialect}: ${await notWriter.text()}`).toBe(413)
      expect(await cataloguedAs('denied-'), dialect).toBe(0)

      // WHEN: she posts on an order a file larger than the body limit and
      // under the file cap
      const writer = await request.post('/api/tables/orders/records/1/comments', {
        multipart: {
          content: 'Signed delivery note.',
          files: pdfOf('delivery-note.pdf', 10_000),
        },
      })
      // THEN: it is stored
      expect(writer.status(), `${dialect}: ${await writer.text()}`).toBe(201)
      expect(await cataloguedAs('delivery-note'), dialect).toBe(1)

      // WHEN: she posts a file over the file cap, then eleven files
      const overCap = await request.post('/api/tables/orders/records/1/comments', {
        multipart: { content: 'Full scan.', files: pdfOf('over-cap.pdf', 70_000) },
      })
      const eleven = new FormData()
      eleven.append('content', 'Eleven receipts.')
      for (let i = 1; i <= 11; i++) {
        eleven.append(
          'files',
          new Blob([pdfOf(`receipt-${i}.pdf`, 100).buffer]),
          `receipt-${i}.pdf`
        )
      }
      const tooMany = await request.post('/api/tables/orders/records/1/comments', {
        multipart: eleven,
      })
      // THEN: 413, then 400, and neither keeps its comment or a file
      expect(overCap.status(), dialect).toBe(413)
      expect(tooMany.status(), dialect).toBe(400)
      expect(await cataloguedAs('over-cap'), dialect).toBe(0)
      expect(await cataloguedAs('receipt-'), dialect).toBe(0)
      expect(await commentsSaying('Full scan.'), dialect).toBe(0)
      expect(await commentsSaying('Eleven receipts.'), dialect).toBe(0)

      // WHEN: a 48 KiB scan, past the upload room, arrives alone and has 40
      // KiB on the server, and her second post starts meanwhile
      const cookie = (await request.storageState()).cookies
        .map(({ name, value }) => `${name}=${value}`)
        .join('; ')
      const first = openCommentUpload(url, cookie, 'Warehouse scan.', pdfOf('scan.pdf', 48 * 1024))
      await first.send(40 * 1024)
      const second = openCommentUpload(url, cookie, 'Receipt.', pdfOf('late-receipt.pdf', 8 * 1024))
      await second.send(4 * 1024)
      const refused = await second.answerWithin(5000)
      second.abandon()
      // THEN: the late post is refused with 503 and told when to come back,
      // and keeps neither its comment nor its file
      expect(refused.status, `${dialect}: ${refused.body}`).toBe(503)
      expect(refused.retryAfter, dialect).toMatch(/^\d+$/)
      expect(await cataloguedAs('late-receipt'), dialect).toBe(0)
      expect(await commentsSaying('Receipt.'), dialect).toBe(0)
      // AND: the scan that arrived alone is stored
      first.finish()
      expect((await first.answerWithin(10_000)).status, dialect).toBe(201)
      expect(await cataloguedAs('scan'), dialect).toBe(1)

      // WHEN: a signed-out visitor posts a guest comment on the journal
      // carrying a file just over the body limit
      await signOut()
      const guest = await request.post('/api/tables/journal/records/1/comments', {
        multipart: {
          content: 'My loyalty card.',
          guestName: 'Paul Vidal',
          guestEmail: 'paul@visitor.example',
          files: pdfOf('guest-card.pdf', 5000),
        },
      })
      // THEN: refused as too large, keeping nothing
      expect(guest.status(), dialect).toBe(413)
      expect(await cataloguedAs('guest-card'), dialect).toBe(0)
      expect(await commentsSaying('My loyalty card.'), dialect).toBe(0)
    }
  }

  test(
    "API-TABLES-RECORDS-COMMENTS-CREATE-015: a comment post with files is admitted as a form upload is, on SQLite and PostgreSQL: a caller who may not attach is held to the body limit, a writer's file may pass it up to the file cap, a post arriving while others hold the upload room is refused with 503 and Retry-After, and a refused post keeps nothing",
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      executeQuery,
      signOut,
    }) => {
      // GIVEN: a shop on a small host, with a small body limit, file cap and upload room
      // WHEN: a reader who may not attach, a writer, and a late writer post files, on each engine
      // THEN: each is admitted or refused as a form upload is (413, 201, 400, 503), keeping nothing refused
      await expectCommentUploadAdmission({
        request,
        startServerWithSchema,
        createAuthenticatedMember,
        executeQuery,
        signOut,
      })
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-CREATE-016: a comment image has one thumbnail, the width the thread asks for: never wider than the image, served as WebP, and the same bytes whatever other width is asked',
    { tag: ['@spec', '@domain:records'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: Léa attaches a 960 × 640 photo of the oak chair, and a 1 × 1 swatch
      await startServerWithSchema(furnitureShop)
      await createAuthenticatedMember({ email: 'lea@customer.example', name: 'Léa Moreau' })
      await request.post('/api/tables/products/records', {
        data: { fields: { name: 'Oak chair' } },
      })
      const chairPng = Buffer.from(
        await page.evaluate(() => {
          const canvas = document.createElement('canvas')
          canvas.width = 960
          canvas.height = 640
          const pen = canvas.getContext('2d')!
          pen.fillStyle = '#8b5a2b'
          pen.fillRect(0, 0, 960, 640)
          return canvas.toDataURL('image/png').split(',')[1] ?? ''
        }),
        'base64'
      )
      const chair = await postPhoto(request, 'products', 'The oak chair, front.', {
        name: 'oak-chair.png',
        buffer: chairPng,
      })
      const swatch = await postPhoto(request, 'products', 'The oil shade.', {
        name: 'swatch.png',
        buffer: ARMREST_PNG,
      })
      const sizeOf = async (bytes: Buffer): Promise<readonly [number, number]> =>
        page.evaluate(async (data) => {
          const blob = await (await fetch(`data:image/webp;base64,${data}`)).blob()
          const bitmap = await createImageBitmap(blob)
          return [bitmap.width, bitmap.height] as const
        }, bytes.toString('base64'))

      // WHEN: the thread asks for the chair's thumbnail
      const thumbnail = await request.get(`${chair.url}?width=480`)

      // THEN: it is a 480 × 320 WebP
      expect(thumbnail.status()).toBe(200)
      expect(thumbnail.headers()['content-type']).toContain('image/webp')
      const thumbnailBytes = await thumbnail.body()
      expect(await sizeOf(thumbnailBytes)).toEqual([480, 320])

      // AND: any other width answers the same thumbnail, byte for byte
      for (const width of ['2048', '17', '479']) {
        const other = await request.get(`${chair.url}?width=${width}`)
        expect(other.status(), width).toBe(200)
        expect(Buffer.compare(await other.body(), thumbnailBytes), width).toBe(0)
      }

      // AND: the swatch's thumbnail is never wider than the swatch
      const small = await request.get(`${swatch.url}?width=2048`)
      expect(small.status()).toBe(200)
      expect(await sizeOf(await small.body())).toEqual([1, 1])
    }
  )

  test(
    'API-TABLES-RECORDS-COMMENTS-CREATE-017: the file of a comment and its thumbnail follow the record: 404 to its author and to an admin while the record is in the trash, as the comment itself, 200 again once the record is restored, and 404 once it is deleted for good',
    { tag: ['@spec', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      const lea = { email: 'lea@purchasing.example', password: 'Purchasing-Desk-2026!' }
      const odile = { email: 'odile@purchasing.example', password: 'Purchasing-Desk-2026!' }

      for (const dialect of ['sqlite', 'postgres'] as const) {
        // GIVEN: on this engine, Léa's comment on supplier Ravel with a photo of
        // the damaged crate
        await startServerWithSchema(supplierRegister, {
          mode: 'spawn',
          databaseEngine: dialect,
          freshDatabase: true,
        })
        await createAuthenticatedAdmin({ ...odile, name: 'Odile Garnier' })
        await createAuthenticatedMember({ ...lea, name: 'Léa Moreau' })
        const created = await request.post('/api/tables/suppliers/records', {
          data: { fields: { name: 'Ravel Emballages' } },
        })
        expect(created.status(), dialect).toBe(201)
        const { commentId, url } = await postPhoto(request, 'suppliers', 'The crate arrived so.', {
          name: 'crate.png',
          buffer: ARMREST_PNG,
        })
        const addresses = [
          `/api/tables/suppliers/records/1/comments/${commentId}`,
          url,
          `${url}?width=480`,
        ]
        /** What the comment, its file and its thumbnail answer the author, then the admin. */
        const answers = async (): Promise<readonly (readonly number[])[]> => {
          const seen: (readonly number[])[] = []
          for (const reader of [lea, odile]) {
            await signIn(reader)
            const statuses: number[] = []
            for (const address of addresses) {
              statuses.push((await request.get(address)).status())
            }
            seen.push(statuses)
          }
          return seen
        }
        const open = [200, 200, 200]
        const gone = [404, 404, 404]
        // Positive control: both read all three while the record is there
        expect(await answers(), `${dialect} before`).toEqual([open, open])

        // WHEN: Odile, the admin, puts the supplier in the trash
        expect((await request.delete('/api/tables/suppliers/records/1')).ok(), dialect).toBe(true)

        // THEN: the comment, its file and its thumbnail answer 404 to both
        expect.soft(await answers(), `${dialect} in the trash`).toEqual([gone, gone])

        // WHEN: she restores it
        const restored = await request.post('/api/tables/suppliers/records/1/restore')
        expect(restored.ok(), await restored.text()).toBe(true)

        // THEN: all three answer again
        expect.soft(await answers(), `${dialect} restored`).toEqual([open, open])

        // WHEN: she deletes the supplier for good
        const erased = await request.delete('/api/tables/suppliers/records/1?permanent=true')
        expect(erased.ok(), await erased.text()).toBe(true)

        // THEN: none answers any more
        expect.soft(await answers(), `${dialect} deleted for good`).toEqual([gone, gone])
      }
    }
  )

  test(
    "API-TABLES-RECORDS-COMMENTS-DELETE-011: a record deleted for good takes its comments with it, their files and the files' bytes included, whether it is deleted alone, purged, deleted in a batch, removed with the record it belongs to or swept by its table's retention, while a record in the trash keeps its own",
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      for (const dialect of ['sqlite', 'postgres'] as const) {
        // GIVEN: on this engine, six suppliers, a contract of the fifth and a visit
        // made two months ago, each commented on with a document of its own
        await startServerWithSchema(supplierRegister, {
          mode: 'spawn',
          databaseEngine: dialect,
          freshDatabase: true,
        })
        await createAuthenticatedAdmin({ email: 'odile@purchasing.example', name: 'Odile Garnier' })
        const names = ['Ravel', 'Tissot', 'Marchand', 'Lenoir', 'Bertin', 'Aubry']
        const created = await request.post('/api/tables/suppliers/records/batch', {
          data: { records: names.map((name) => ({ fields: { name } })) },
        })
        expect(created.status(), await created.text()).toBe(201)
        const contract = await request.post('/api/tables/contracts/records', {
          data: { fields: { reference: 'C-2207', supplier: 5 } },
        })
        expect(contract.status(), await contract.text()).toBe(201)
        const visit = await request.post('/api/tables/visits/records', {
          data: {
            fields: {
              purpose: 'Yearly audit',
              visited_on: new Date(Date.now() - 60 * 86_400_000).toISOString(),
            },
          },
        })
        expect(visit.status(), await visit.text()).toBe(201)
        for (const [record, document] of [
          ['suppliers/records/1', 'alone'],
          ['suppliers/records/2', 'purged'],
          ['suppliers/records/3', 'batch'],
          ['suppliers/records/4', 'batch-from-the-trash'],
          ['suppliers/records/5', 'parent'],
          ['suppliers/records/6', 'in-the-trash'],
          ['contracts/records/1', 'child'],
          ['visits/records/1', 'swept'],
        ] as const) {
          await postDocument(request, record, document)
        }
        // Positive control: the eight comments and their documents are stored
        expect(await keptComments(executeQuery, dialect), dialect).toEqual(
          storedAs([
            'alone',
            'batch',
            'batch-from-the-trash',
            'child',
            'in-the-trash',
            'parent',
            'purged',
            'swept',
          ])
        )

        // WHEN: the suppliers go for good, one alone, one purged with its files, two
        // in a batch (one of them already in the trash), one taking its contract with
        // it, and the last goes to the trash only
        for (const address of ['4', '6', '1?permanent=true', '2?purge=true', '5?permanent=true']) {
          const deleted = await request.delete(`/api/tables/suppliers/records/${address}`)
          expect(deleted.ok(), `${address}: ${await deleted.text()}`).toBe(true)
        }
        const batch = await request.delete('/api/tables/suppliers/records/batch', {
          data: { ids: ['3', '4'], permanent: true },
        })
        expect(batch.ok(), await batch.text()).toBe(true)

        // AND: the daily sweep removes the visit
        const sweep = await request.post('/api/internal/tables/retention-due', {
          headers: INTERNAL_SCHEDULER_HEADERS,
        })
        expect(await sweep.json(), dialect).toEqual({ deleted: { visits: 1 } })

        // THEN: only the supplier in the trash still has its comment and its document
        await expect
          .soft(
            async () =>
              expect(await keptComments(executeQuery, dialect)).toEqual(storedAs(['in-the-trash'])),
            dialect
          )
          .toPass({ timeout: 5000 })
      }
    }
  )
})
