/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { request as httpRequest } from 'node:http'
import { test, expect } from '@/specs/fixtures'
import { TEST_INTERNAL_SCHEDULER_TOKEN } from '@/specs/fixtures/test-constants'
import type { AppEncoded } from '@/domain/models/app'
import type { APIRequestContext, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Chat Attachments
 *
 * Source: docs/user-stories/as-developer/ai/chat/attachments.md
 *
 * Storage-level reads go through `system.ai_chat_attachments` (one row per
 * upload: id, user, chat, conversation, bucket, storage key, name, size,
 * type). An upload's bytes sit in the bucket the chat names, under the key
 * `ai-chat/<id>`. Engine: the default PostgreSQL.
 */

/** A one-page assistant whose chat accepts PDF, CSV and text uploads up to 1 MB. */
const assistantApp = (): AppEncoded => ({
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  buckets: [{ name: 'chat-uploads' }],
  agents: [
    {
      name: 'quote-agent',
      role: 'member',
      systemPrompt: 'You review quotes customers send us.',
    },
  ],
  pages: [
    {
      name: 'assistant',
      path: '/assistant',
      components: [
        {
          type: 'ai-chat',
          id: 'assistant-chat',
          agent: 'quote-agent',
          attachments: {
            bucket: 'chat-uploads',
            accept: ['application/pdf', 'text/csv', 'text/plain'],
            maxSizeMb: 1,
          },
        },
      ],
    },
  ],
})

const QUOTE_CSV = 'line,description,amount_eur\n1,Brand workshop,2400\n2,Logo design,3600\n'

interface UploadAnswer {
  readonly attachmentId: string
  readonly name: string
  readonly size: number
  readonly mimeType: string
  readonly bucket: string
}

const uploadQuote = async (request: APIRequestContext): Promise<UploadAnswer> => {
  const response = await request.post('/api/ai/chat/attachments?chat=assistant-chat', {
    multipart: {
      file: { name: 'quote-Q-2026-114.csv', mimeType: 'text/csv', buffer: Buffer.from(QUOTE_CSV) },
    },
  })
  expect(response.status()).toBe(201)
  return (await response.json()) as UploadAnswer
}

/**
 * A design studio's review chat, which takes SVG and PNG pictures and PDF
 * documents (`APP-AI-CHAT-ATTACH-013`, `-014`).
 */
const designReviewApp = (): AppEncoded => ({
  name: 'studio-review',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  buckets: [{ name: 'design-uploads' }],
  agents: [
    {
      name: 'design-reviewer',
      role: 'member',
      systemPrompt: 'You review logos, mock-ups and briefs our designers send.',
    },
  ],
  pages: [
    {
      name: 'review',
      path: '/review',
      components: [
        {
          type: 'ai-chat',
          id: 'design-chat',
          agent: 'design-reviewer',
          attachments: {
            bucket: 'design-uploads',
            accept: ['image/svg+xml', 'image/png', 'application/pdf'],
            maxSizeMb: 1,
          },
        },
      ],
    },
  ],
})

/** An SVG logo that also carries a script, as a hostile upload would. */
const SCRIPTED_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="40">' +
  '<script>fetch("/api/auth/get-session").then((r) => r.text()).then(alert)</script>' +
  '<text x="4" y="28">Studio Lumen</text></svg>'

/** A PNG mock-up: its signature, then the start of its header chunk. */
const MOCKUP_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89,
])

/** A one-page PDF brief. */
const BRIEF_PDF =
  '%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n'

/** Attach `file` to the design chat as the signed-in person. */
const uploadDesignFile = async (
  request: APIRequestContext,
  file: { readonly name: string; readonly mimeType: string; readonly buffer: Buffer }
): Promise<UploadAnswer> => {
  const response = await request.post('/api/ai/chat/attachments?chat=design-chat', {
    multipart: { file },
  })
  expect(response.status()).toBe(201)
  return (await response.json()) as UploadAnswer
}

/** The password the practice gives to whoever may read its vault page. */
const VAULT_PASSWORD = 'Greffe-2026-Minutes'

/** A chat of the practice named `id`, taking CSV files into its one bucket. */
const practiceChat = (id: string, agent?: string) => ({
  type: 'ai-chat' as const,
  id,
  ...(agent === undefined ? {} : { agent }),
  attachments: { bucket: 'case-files', accept: ['text/csv'], maxSizeMb: 1 },
})

/**
 * A law practice whose top role, `engineer`, is one of its own. Everybody signed
 * in may talk to its intake agent, and administrators alone to its payroll one.
 * The front desk is a page anybody signed in opens, the partners' room a page for
 * administrators, and the vault asks for a password. The help chat is written
 * once, as a template, and drawn on the first two (`APP-AI-CHAT-ATTACH-015`,
 * `-016`).
 */
const practiceApp = (): AppEncoded => ({
  name: 'law-practice',
  env: [{ key: 'VAULT_PASSWORD', description: 'Password of the vault page', required: true }],
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    roles: [{ name: 'engineer', level: 90 }],
  },
  buckets: [{ name: 'case-files' }],
  agents: [
    { name: 'intake', role: 'member', systemPrompt: 'You sort what clients send us.' },
    {
      name: 'payroll',
      role: 'admin',
      systemPrompt: 'You answer questions about salaries.',
      permissions: { type: 'agent', trigger: ['admin'] },
    },
  ],
  components: [{ name: 'help', ...practiceChat('help-chat', 'intake') }],
  pages: [
    {
      name: 'front-desk',
      path: '/front-desk',
      access: 'authenticated',
      components: [
        practiceChat('intake-chat', 'intake'),
        practiceChat('open-chat'),
        practiceChat('payroll-chat', 'payroll'),
        { ...practiceChat('night-chat', 'intake'), visibility: { roles: ['admin'] } },
        { component: 'help' },
      ],
    },
    {
      name: 'partners-room',
      path: '/partners-room',
      access: ['admin'],
      components: [practiceChat('partners-chat', 'intake'), { component: 'help' }],
    },
    {
      name: 'vault',
      path: '/vault',
      access: { require: 'authenticated', password: '$env.VAULT_PASSWORD' },
      components: [practiceChat('vault-chat', 'intake')],
    },
  ],
})

/** What the practice answers a file sent to the chat named `chat`. */
const sendCaseFile = async (
  request: APIRequestContext,
  chat: string
): Promise<{ readonly status: number; readonly body: string }> => {
  const response = await request.post(`/api/ai/chat/attachments?chat=${chat}`, {
    multipart: {
      file: { name: 'hours-week-42.csv', mimeType: 'text/csv', buffer: Buffer.from(QUOTE_CSV) },
    },
  })
  return { status: response.status(), body: await response.text() }
}

/**
 * Start to send a file to the chat named `chat` as the person signed in on
 * `page`, and never finish. What is answered was decided without the file;
 * `undefined` when the server still waits for the rest after ten seconds.
 */
const answerToAnUnfinishedFile = async (
  page: Page,
  address: string,
  chat: string
): Promise<{ readonly status: number; readonly body: string } | undefined> => {
  const cookies = await page.context().cookies()
  const target = new URL(address)
  return new Promise((resolve) => {
    const outgoing = httpRequest({
      hostname: target.hostname,
      port: target.port,
      path: `/api/ai/chat/attachments?chat=${chat}`,
      method: 'POST',
      headers: {
        'content-type': 'multipart/form-data; boundary=case-file-parts',
        'transfer-encoding': 'chunked',
        origin: target.origin,
        cookie: cookies.map(({ name, value }) => `${name}=${value}`).join('; '),
      },
    })
    const stillWaiting = setTimeout(() => {
      resolve(undefined)
      outgoing.destroy()
    }, 10_000)
    outgoing.on('response', (incoming) => {
      const received: Buffer[] = []
      incoming.on('data', (chunk: Buffer) => received.push(chunk))
      incoming.on('end', () => {
        clearTimeout(stillWaiting)
        resolve({ status: incoming.statusCode ?? 0, body: Buffer.concat(received).toString() })
        outgoing.destroy()
      })
    })
    // A server that answers and closes makes a later write fail: its answer counts.
    outgoing.on('error', () => undefined)
    outgoing.write(
      '--case-file-parts\r\nContent-Disposition: form-data; name="file"; filename="hours.csv"\r\n' +
        `Content-Type: text/csv\r\n\r\n${QUOTE_CSV}`
    )
  })
}

/** Send one message holding the upload, so the upload belongs to a conversation. */
const sendWithAttachment = async (
  request: APIRequestContext,
  attachmentId: string,
  sessionId: string
): Promise<void> => {
  await request.post('/api/ai/chat', {
    data: {
      agent: 'quote-agent',
      sessionId,
      parts: [
        { type: 'text', text: 'Please review this quote.' },
        { type: 'file', attachmentId },
      ],
    },
  })
}

test.describe('US-AI-CHAT-ATTACHMENTS: Attach Files to a Chat, Kept Where the Operator Says', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    "APP-AI-CHAT-ATTACH-001: An upload through the chat is stored in the bucket its ai-chat names and answers with the attachment's id and type",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, executeQuery }) => {
      // GIVEN: A signed-in user on the assistant page
      await startServerWithSchema(assistantApp())
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })

      // WHEN: They attach a quote to the chat
      const answer = await uploadQuote(request)

      // THEN: The answer describes the stored file
      expect(answer).toMatchObject({
        name: 'quote-Q-2026-114.csv',
        size: Buffer.byteLength(QUOTE_CSV),
        mimeType: 'text/csv',
        bucket: 'chat-uploads',
      })
      expect(typeof answer.attachmentId).toBe('string')

      // AND: The file is recorded in the named bucket, and reads back byte for byte
      const stored = await executeQuery(
        'SELECT bucket FROM system.ai_chat_attachments WHERE id = $1',
        [answer.attachmentId]
      )
      expect(stored.rows).toEqual([{ bucket: 'chat-uploads' }])
      const read = await request.get(`/api/ai/chat/attachments/${answer.attachmentId}`)
      expect(read.status()).toBe(200)
      expect(await read.text()).toBe(QUOTE_CSV)
    }
  )

  test(
    'APP-AI-CHAT-ATTACH-002: A file whose content is not an accepted type is refused with 415, whatever its name and declared type say',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, executeQuery }) => {
      // GIVEN: A chat accepting PDF, CSV and text
      await startServerWithSchema(assistantApp())
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })

      // WHEN: A user attaches a Windows executable renamed to look like a PDF
      const disguised = Buffer.concat([
        Buffer.from('MZ'),
        Buffer.alloc(62, 0),
        Buffer.from('This program cannot be run in DOS mode.'),
      ])
      const response = await request.post('/api/ai/chat/attachments?chat=assistant-chat', {
        multipart: {
          file: { name: 'invoice.pdf', mimeType: 'application/pdf', buffer: disguised },
        },
      })

      // THEN: It is refused for what it is, and nothing is stored
      expect(response.status()).toBe(415)
      const stored = await executeQuery('SELECT id FROM system.ai_chat_attachments')
      expect(stored.rows).toHaveLength(0)
    }
  )

  test(
    'APP-AI-CHAT-ATTACH-003: A file larger than maxSizeMb is refused with 413 and nothing is stored',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, executeQuery }) => {
      // GIVEN: A chat capped at 1 MB
      await startServerWithSchema(assistantApp())
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })

      // WHEN: A user attaches a 1.5 MB export
      const rows = 'line,description,amount_eur\n' + '1,Consulting day,1200\n'.repeat(80_000)
      const response = await request.post('/api/ai/chat/attachments?chat=assistant-chat', {
        multipart: {
          file: { name: 'ledger-2025.csv', mimeType: 'text/csv', buffer: Buffer.from(rows) },
        },
      })

      // THEN: It is refused as too large, and nothing is stored
      expect(Buffer.byteLength(rows)).toBeGreaterThan(1024 * 1024)
      expect(response.status()).toBe(413)
      const stored = await executeQuery('SELECT id FROM system.ai_chat_attachments')
      expect(stored.rows).toHaveLength(0)
    }
  )

  test(
    'APP-AI-CHAT-ATTACH-004: An upload is readable by the user who made it, and answers 404 to another user and to an anonymous caller',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, signOut, request }) => {
      // GIVEN: Alice attached a quote
      await startServerWithSchema(assistantApp())
      await createAuthenticatedUser({
        email: 'alice@test.example',
        password: 'Pass123!',
        name: 'Alice',
      })
      const { attachmentId } = await uploadQuote(request)

      // WHEN: Alice reads her upload
      // THEN: It is served to her
      expect((await request.get(`/api/ai/chat/attachments/${attachmentId}`)).status()).toBe(200)

      // WHEN / THEN: Bob gets the same answer as for a file that does not exist
      await createAuthenticatedUser({
        email: 'bob@test.example',
        password: 'Pass123!',
        name: 'Bob',
      })
      const asBob = await request.get(`/api/ai/chat/attachments/${attachmentId}`)
      const missing = await request.get('/api/ai/chat/attachments/att_does_not_exist')
      expect(asBob.status()).toBe(404)
      expect(await asBob.text()).toBe(await missing.text())

      // WHEN / THEN: A signed-out caller gets 404 too
      await signOut()
      expect((await request.get(`/api/ai/chat/attachments/${attachmentId}`)).status()).toBe(404)
    }
  )

  test(
    'APP-AI-CHAT-ATTACH-005: The data export of the user lists each upload with its name, size, type and conversation',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A user who sent a quote in a conversation
      await startServerWithSchema(assistantApp())
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('review this quote', 'The quote totals 6,000 EUR.')
      const { attachmentId } = await uploadQuote(request)
      await sendWithAttachment(request, attachmentId, 'attach005')

      // WHEN: They export their data
      const response = await request.get('/api/account/export')

      // THEN: The export lists the upload and the conversation it belongs to
      expect(response.status()).toBe(200)
      const exported = (await response.json()) as {
        aiChatAttachments?: Record<string, unknown>[]
      }
      expect(exported.aiChatAttachments).toEqual([
        {
          id: attachmentId,
          name: 'quote-Q-2026-114.csv',
          size: Buffer.byteLength(QUOTE_CSV),
          mimeType: 'text/csv',
          sessionId: 'attach005',
          uploadedAt: expect.any(String),
        },
      ])
    }
  )

  test(
    'APP-AI-CHAT-ATTACH-006: Deleting a conversation hard-deletes the bytes of every upload it holds',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: A conversation holding one upload
      await startServerWithSchema(assistantApp())
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('review this quote', 'The quote totals 6,000 EUR.')
      const { attachmentId } = await uploadQuote(request)
      await sendWithAttachment(request, attachmentId, 'attach006')

      // WHEN: The user deletes the conversation
      const deleted = await request.delete('/api/ai/conversations/attach006')
      expect(deleted.status()).toBe(200)

      // THEN: The upload is gone — not hidden: no row, no readable bytes
      const stored = await executeQuery('SELECT id FROM system.ai_chat_attachments WHERE id = $1', [
        attachmentId,
      ])
      expect(stored.rows).toHaveLength(0)
      expect((await request.get(`/api/ai/chat/attachments/${attachmentId}`)).status()).toBe(404)
    }
  )

  test(
    'APP-AI-CHAT-ATTACH-007: Erasing the account hard-deletes every upload the user made',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: A user with two uploads, one of them sent in a conversation
      await startServerWithSchema(assistantApp())
      const { user } = await createAuthenticatedUser({
        email: 'leaving@test.example',
        password: 'Pass123!',
        name: 'Leaving User',
      })
      await ai.seedResponse('review this quote', 'The quote totals 6,000 EUR.')
      const sent = await uploadQuote(request)
      await sendWithAttachment(request, sent.attachmentId, 'attach007')
      await uploadQuote(request)

      // WHEN: Erasure is requested, its grace window collapsed, and the sweep run
      const schedule = await request.post('/api/account/delete', { data: { confirm: true } })
      expect(schedule.status()).toBe(202)
      await executeQuery(
        `UPDATE auth.user SET "scheduledErasureAt" = now() - INTERVAL '1 day' WHERE id = $1`,
        [user.id]
      )
      const purge = await request.post('/api/account/purge-due', {
        headers: { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN },
      })
      expect(purge.status()).toBe(200)

      // THEN: None of the user's uploads survives
      const stored = await executeQuery(
        'SELECT id FROM system.ai_chat_attachments WHERE user_id = $1',
        [user.id]
      )
      expect(stored.rows).toHaveLength(0)
    }
  )

  test(
    'APP-AI-CHAT-ATTACH-008: A chat upload is never served by the bucket files route, to anyone, its owner included: the answer is the 404 of a missing file',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      signIn,
      signOut,
      request,
      executeQuery,
    }) => {
      // GIVEN: Alice attached a quote to the chat
      await startServerWithSchema(assistantApp())
      await createAuthenticatedUser({
        email: 'alice@test.example',
        password: 'Pass123!',
        name: 'Alice',
      })
      const { attachmentId } = await uploadQuote(request)
      const stored = await executeQuery(
        'SELECT bucket, storage_key FROM system.ai_chat_attachments WHERE id = $1',
        [attachmentId]
      )
      const { bucket, storage_key: key } = stored.rows[0] as { bucket: string; storage_key: string }
      const viaBucket = `/api/buckets/${bucket}/files/${key}`
      const missing = `/api/buckets/${bucket}/files/ai-chat/00000000-0000-4000-8000-000000000000`

      // WHEN / THEN: Alice reads it through the chat route (positive control)…
      const own = await request.get(`/api/ai/chat/attachments/${attachmentId}`)
      expect(own.status()).toBe(200)
      expect(await own.text()).toBe(QUOTE_CSV)

      // WHEN: Alice, Bob, an admin and an anonymous caller ask the bucket route for its key
      const answers: {
        readonly who: string
        readonly status: number
        readonly body: string
        readonly missing: string
      }[] = []
      const probe = async (who: string): Promise<void> => {
        const response = await request.get(viaBucket)
        const absent = await request.get(missing)
        answers.push({
          who,
          status: response.status(),
          body: await response.text(),
          missing: await absent.text(),
        })
      }
      await probe('owner')
      await createAuthenticatedUser({
        email: 'bob@test.example',
        password: 'Pass123!',
        name: 'Bob',
      })
      await probe('another user')
      await createAuthenticatedAdmin({ email: 'admin@test.example' })
      await probe('admin')
      await signOut()
      await probe('anonymous')

      // THEN: Every one gets exactly the answer a missing file gets, never the bytes
      for (const answer of answers) {
        expect(answer.status, answer.who).toBe(404)
        expect(answer.body, answer.who).toBe(answer.missing)
        expect(answer.body, answer.who).not.toContain('Brand workshop')
      }

      // AND: The chat route still serves Alice (the upload was not deleted by the probes)
      await signIn({ email: 'alice@test.example', password: 'Pass123!' })
      expect((await request.get(`/api/ai/chat/attachments/${attachmentId}`)).status()).toBe(200)
    }
  )

  test(
    'APP-AI-CHAT-ATTACH-009: An attachments block naming a bucket that buckets does not declare is refused at validation, naming the bucket',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A chat whose attachments name `chat-inbox`, while only `chat-uploads` is declared
      const app = assistantApp()
      const misnamed: AppEncoded = {
        ...app,
        pages: [
          {
            name: 'assistant',
            path: '/assistant',
            components: [
              {
                type: 'ai-chat',
                id: 'assistant-chat',
                agent: 'quote-agent',
                attachments: { bucket: 'chat-inbox', accept: ['text/csv'], maxSizeMb: 1 },
              },
            ],
          },
        ],
      }

      // WHEN: The app boots
      // THEN: The configuration is refused, the message naming the undeclared bucket
      await expect(startServerWithSchema(misnamed)).rejects.toThrow(/chat-inbox/)

      // AND: The same app with the declared bucket boots (positive control)
      await startServerWithSchema(app)
    }
  )

  test(
    'APP-AI-CHAT-ATTACH-010: The AI_MEMORY_MAX_AGE_DAYS retention sweep hard-deletes the uploads of every conversation it removes, row and stored bytes',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedUser,
      request,
      ai,
      executeQuery,
      storage,
    }) => {
      // GIVEN: An instance keeping conversations one day, and a quote sent in a conversation
      // that has since gone three days without activity
      await startServerWithSchema(assistantApp(), { env: { AI_MEMORY_MAX_AGE_DAYS: '1' } })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('review this quote', 'The quote totals 6,000 EUR.')
      const expired = await uploadQuote(request)
      await sendWithAttachment(request, expired.attachmentId, 'attach010_old')
      await executeQuery(
        `UPDATE system.ai_conversations
            SET created_at = NOW() - INTERVAL '3 days', updated_at = NOW() - INTERVAL '3 days'
          WHERE session_id = 'attach010_old'`
      )
      // Positive control: the quote's row and its stored object are there before the sweep
      const storageKeyOf = async (attachmentId: string): Promise<string> => {
        const row = await executeQuery(
          'SELECT storage_key FROM system.ai_chat_attachments WHERE id = $1',
          [attachmentId]
        )
        expect(row.rows).toHaveLength(1)
        return (row.rows[0] as { storage_key: string }).storage_key
      }
      const isStored = async (key: string): Promise<boolean> =>
        (await storage.listFiles()).some((file) => file.key === key)
      const expiredKey = await storageKeyOf(expired.attachmentId)
      expect(await isStored(expiredKey)).toBe(true)

      // WHEN: The user sends a new quote in a new conversation, which runs the sweep
      const recent = await uploadQuote(request)
      await sendWithAttachment(request, recent.attachmentId, 'attach010_new')

      // THEN: The old conversation is gone, and with it the quote's row and its stored bytes
      const conversations = await executeQuery(
        `SELECT session_id FROM system.ai_conversations WHERE session_id LIKE 'attach010%'`
      )
      expect(conversations.rows.map((r: { session_id: string }) => r.session_id)).toEqual([
        'attach010_new',
      ])
      const rows = await executeQuery(
        'SELECT id FROM system.ai_chat_attachments WHERE id = ANY($1)',
        [[expired.attachmentId, recent.attachmentId]]
      )
      expect(rows.rows.map((r: { id: string }) => r.id)).toEqual([recent.attachmentId])
      expect(await isStored(expiredKey)).toBe(false)
      expect((await request.get(`/api/ai/chat/attachments/${expired.attachmentId}`)).status()).toBe(
        404
      )

      // AND: The quote sent in the recent conversation is untouched, bytes included
      expect(await isStored(await storageKeyOf(recent.attachmentId))).toBe(true)
      expect(
        await (await request.get(`/api/ai/chat/attachments/${recent.attachmentId}`)).text()
      ).toBe(QUOTE_CSV)
    }
  )

  test(
    'APP-AI-CHAT-ATTACH-011: A streamed turn runs the same retention sweep, so a user who only streams has her expired conversations and their uploads deleted',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedUser,
      request,
      ai,
      executeQuery,
      storage,
    }) => {
      // GIVEN: An instance keeping conversations one day, and a quote sent in a conversation
      // that has since gone three days without activity
      await startServerWithSchema(assistantApp(), { env: { AI_MEMORY_MAX_AGE_DAYS: '1' } })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      await ai.seedResponse('review this quote', 'The quote totals 6,000 EUR.')
      await ai.seedStreamResponse('opening hours', ['We open at 9:00 on weekdays.'])
      const expired = await uploadQuote(request)
      await sendWithAttachment(request, expired.attachmentId, 'attach011_old')
      await executeQuery(
        `UPDATE system.ai_conversations
            SET created_at = NOW() - INTERVAL '3 days', updated_at = NOW() - INTERVAL '3 days'
          WHERE session_id = 'attach011_old'`
      )
      const row = await executeQuery(
        'SELECT storage_key FROM system.ai_chat_attachments WHERE id = $1',
        [expired.attachmentId]
      )
      const key = (row.rows[0] as { storage_key: string }).storage_key
      // Positive control: the quote's stored object is there before the sweep
      expect((await storage.listFiles()).some((file) => file.key === key)).toBe(true)

      // WHEN: The user asks her next question over the chat stream, in a new conversation
      const streamed = await request.post('/api/ai/chat/stream', {
        data: { agent: 'quote-agent', sessionId: 'attach011_new', message: 'Your opening hours?' },
      })
      expect(streamed.status()).toBe(200)
      expect(await streamed.text()).toContain('We open at 9:00')

      // THEN: The expired conversation is gone, and with it the quote's row and its stored bytes
      const conversations = await executeQuery(
        `SELECT session_id FROM system.ai_conversations WHERE session_id LIKE 'attach011%'`
      )
      expect(conversations.rows.map((r: { session_id: string }) => r.session_id)).toEqual([
        'attach011_new',
      ])
      const rows = await executeQuery('SELECT id FROM system.ai_chat_attachments WHERE id = $1', [
        expired.attachmentId,
      ])
      expect(rows.rows).toHaveLength(0)
      expect((await storage.listFiles()).some((file) => file.key === key)).toBe(false)
    }
  )

  test(
    'APP-AI-CHAT-ATTACH-012: On a hosted model provider with AI_CHAT_RATE_LIMIT unset, a signed-in user may upload 60 attachments a minute and the 61st is refused with 429 and Retry-After, storing nothing',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, executeQuery }) => {
      test.setTimeout(180_000)
      // GIVEN: the assistant page on the harness default AI_PROVIDER=openai — a
      // hosted, metered provider — with AI_CHAT_RATE_LIMIT left unset, so the
      // per-person default of the chat (60 a minute) is the budget, and a
      // signed-in customer
      await startServerWithSchema(assistantApp())
      await createAuthenticatedUser({
        email: 'margaux.lefevre@atelier.example',
        password: 'Pass123!',
        name: 'Margaux Lefèvre',
      })

      // WHEN: she attaches 61 quotes within the same minute
      const statuses: number[] = []
      for (let i = 0; i < 61; i++) {
        const response = await request.post('/api/ai/chat/attachments?chat=assistant-chat', {
          multipart: {
            file: {
              name: `quote-Q-2026-${String(200 + i)}.csv`,
              mimeType: 'text/csv',
              buffer: Buffer.from(QUOTE_CSV),
            },
          },
        })
        statuses.push(response.status())
      }

      // THEN: the first 60 are stored and the 61st is refused with 429, telling
      // her when she may try again
      expect(statuses.slice(0, 60)).toEqual(Array.from({ length: 60 }, () => 201))
      expect(statuses[60]).toBe(429)
      const refused = await request.post('/api/ai/chat/attachments?chat=assistant-chat', {
        multipart: {
          file: {
            name: 'quote-Q-2026-999.csv',
            mimeType: 'text/csv',
            buffer: Buffer.from(QUOTE_CSV),
          },
        },
      })
      expect(refused.status()).toBe(429)
      expect(Number(refused.headers()['retry-after'])).toBeGreaterThan(0)

      // AND: only the 60 admitted uploads were stored
      const stored = await executeQuery('SELECT id FROM system.ai_chat_attachments')
      expect(stored.rows).toHaveLength(60)
    }
  )

  test(
    'APP-AI-CHAT-ATTACH-013: Given a chat that accepts SVG images, when its uploader reads back an SVG she attached, then it is served as a download, never inline on the app origin, with nosniff and a Content-Security-Policy of default-src none',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request }) => {
      // GIVEN: a design chat that takes SVG, PNG and PDF files, and a signed-in designer
      await startServerWithSchema(designReviewApp())
      await createAuthenticatedUser({ email: 'lea@studio.example', password: 'Pass123!' })

      // AND: she attached a logo drawn as an SVG that carries a script
      const { attachmentId, mimeType } = await uploadDesignFile(request, {
        name: 'logo-draft.svg',
        mimeType: 'image/svg+xml',
        buffer: Buffer.from(SCRIPTED_SVG),
      })
      expect(mimeType).toBe('image/svg+xml')

      // WHEN: the logo is read back from the attachments route
      const read = await request.get(`/api/ai/chat/attachments/${attachmentId}`)

      // THEN (control): it is the logo, byte for byte
      expect(read.status()).toBe(200)
      expect(await read.text()).toBe(SCRIPTED_SVG)

      // AND: it is served as a download, so the browser never renders it on the app origin
      const headers = read.headers()
      expect(headers['content-disposition']).toMatch(/^attachment;/)

      // AND: the browser may not sniff it into another type, nor run anything it holds
      expect(headers['x-content-type-options']).toBe('nosniff')
      expect(headers['content-security-policy']).toBe("default-src 'none'")
    }
  )

  test(
    'APP-AI-CHAT-ATTACH-014: Given a chat that accepts PNG images and PDF documents, when their uploader reads them back, then each stays inline for preview and is served with a Content-Security-Policy of default-src none',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request }) => {
      // GIVEN: the design chat, and a designer who attached a mock-up and a brief
      await startServerWithSchema(designReviewApp())
      await createAuthenticatedUser({ email: 'lea@studio.example', password: 'Pass123!' })
      const mockup = await uploadDesignFile(request, {
        name: 'homepage-mockup.png',
        mimeType: 'image/png',
        buffer: MOCKUP_PNG,
      })
      const brief = await uploadDesignFile(request, {
        name: 'brand-brief.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from(BRIEF_PDF),
      })
      expect([mockup.mimeType, brief.mimeType]).toEqual(['image/png', 'application/pdf'])

      for (const { attachmentId } of [mockup, brief]) {
        // WHEN: she reads each back
        const read = await request.get(`/api/ai/chat/attachments/${attachmentId}`)
        expect(read.status()).toBe(200)
        const headers = read.headers()

        // THEN: it stays inline, so the chat can preview it
        expect(headers['content-disposition']).toMatch(/^inline;/)

        // AND: it carries nosniff and the policy that forbids it any active content
        expect(headers['x-content-type-options']).toBe('nosniff')
        expect(headers['content-security-policy']).toBe("default-src 'none'")
      }
    }
  )

  test(
    "APP-AI-CHAT-ATTACH-015: sending a file to a chat asks what talking to its agent asks: a person who may not start that agent gets the answer of a chat the app does not have, before her file is read, nothing is stored and her requests take nothing from her AI limit, while a person who may start it, the app's own top role included, has her file stored",
    { tag: ['@spec', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedViewer,
      createAuthenticatedEngineer,
      request,
      storage,
    }) => {
      // GIVEN: the practice, where a person may send two files a minute, and a
      // signed-in viewer, whom its payroll agent does not admit
      const { url } = await startServerWithSchema(practiceApp(), {
        env: { AI_CHAT_RATE_LIMIT: '2', AI_CHAT_RATE_WINDOW: '600', VAULT_PASSWORD },
      })
      await createAuthenticatedViewer()
      const unknown = await sendCaseFile(request, 'archive-chat')
      expect(unknown.status).toBe(404)

      // WHEN: she sends the payroll chat three files, one more than the limit
      for (const attempt of [1, 2, 3]) {
        const refused = await sendCaseFile(request, 'payroll-chat')

        // THEN: each gets the answer of a chat the practice does not have
        expect(refused, `file ${attempt}`).toEqual(unknown)
      }

      // AND: so does a file whose rest never comes, so it is not waited for
      expect(await answerToAnUnfinishedFile(page, url, 'payroll-chat')).toEqual(unknown)

      // AND: nothing is stored
      expect(await storage.listFiles()).toHaveLength(0)

      // AND (control): the two files she may send are still hers to send, one to
      // the intake agent, one to a chat that names no agent
      expect((await sendCaseFile(request, 'intake-chat')).status).toBe(201)
      expect((await sendCaseFile(request, 'open-chat')).status).toBe(201)
      expect((await sendCaseFile(request, 'intake-chat')).status).toBe(429)

      // AND (control): the practice's own top role sends the payroll agent a file,
      // though the agent names administrators alone
      await createAuthenticatedEngineer({ email: 'solal.benhamou@practice.example' })
      const sent = await sendCaseFile(request, 'payroll-chat')
      expect(sent.status, sent.body).toBe(201)
      expect(await storage.listFiles()).toHaveLength(3)
    }
  )

  test(
    'APP-AI-CHAT-ATTACH-016: a chat takes a file from a person who may open a page that draws it for her: one such page is enough, a chat drawn only on a page closed to her, hidden from her, or behind a password she has not typed answers as a chat the app does not have, and nothing is stored',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      createAuthenticatedViewer,
      createAuthenticatedEngineer,
      request,
      storage,
    }) => {
      // GIVEN: the practice and a signed-in viewer, who may talk to the intake
      // agent of every chat below
      await startServerWithSchema(practiceApp(), { env: { VAULT_PASSWORD } })
      await createAuthenticatedViewer()
      expect((await request.get('/partners-room')).status()).toBe(404)
      const unknown = await sendCaseFile(request, 'archive-chat')
      expect(unknown.status).toBe(404)

      for (const { chat, drawn } of [
        { chat: 'partners-chat', drawn: 'on a page closed to her' },
        { chat: 'night-chat', drawn: 'on a page she opens, hidden from her' },
        { chat: 'vault-chat', drawn: 'behind a password she has not typed' },
      ]) {
        // WHEN: she sends a file to a chat no page draws for her
        const refused = await sendCaseFile(request, chat)

        // THEN: it answers as a chat the practice does not have
        expect(refused, drawn).toEqual(unknown)
      }

      // AND: nothing is stored
      expect(await storage.listFiles()).toHaveLength(0)

      // WHEN: she sends one to the help chat, drawn from a template on the
      // partners' page and on the front desk, which she may open
      const helped = await sendCaseFile(request, 'help-chat')

      // THEN: that one page is enough
      expect(helped.status, helped.body).toBe(201)

      // WHEN: she types the password of the vault and sends its chat a file
      const unlocked = await request.post('/api/pages/unlock?page=%2Fvault', {
        form: { password: VAULT_PASSWORD, returnTo: '/vault' },
        maxRedirects: 0,
      })
      expect(unlocked.status()).toBe(303)
      const kept = await sendCaseFile(request, 'vault-chat')

      // THEN: the page is open to her, and the file is stored
      expect(kept.status, kept.body).toBe(201)

      // AND (control): the practice's own top role opens the partners' page, sees
      // the chat hidden from the others, and sends both a file
      await createAuthenticatedEngineer({ email: 'solal.benhamou@practice.example' })
      expect((await sendCaseFile(request, 'partners-chat')).status).toBe(201)
      expect((await sendCaseFile(request, 'night-chat')).status).toBe(201)
      expect(await storage.listFiles()).toHaveLength(4)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-CHAT-ATTACH-REGRESSION: a customer attaches a quote, the chat refuses a disguised and an oversized file, and the quote follows export, deletion and the retention sweep',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedViewer,
      createAuthenticatedEngineer,
      signIn,
      signOut,
      request,
      ai,
      executeQuery,
      storage,
    }) => {
      test.setTimeout(300_000)
      // GIVEN: The assistant page and a signed-in customer
      await startServerWithSchema(assistantApp())
      const { user } = await createAuthenticatedUser({
        email: 'alice@test.example',
        password: 'Pass123!',
        name: 'Alice',
      })
      await ai.seedResponse('review this quote', 'The quote totals 6,000 EUR.')
      const upload = await uploadQuote(request)

      await test.step('APP-AI-CHAT-ATTACH-001: the upload lands in the named bucket', async () => {
        expect(upload.bucket).toBe('chat-uploads')
        expect(
          await (await request.get(`/api/ai/chat/attachments/${upload.attachmentId}`)).text()
        ).toBe(QUOTE_CSV)
      })

      await test.step('APP-AI-CHAT-ATTACH-008: the bucket route never serves the upload, even to its owner', async () => {
        const stored = await executeQuery(
          'SELECT bucket, storage_key FROM system.ai_chat_attachments WHERE id = $1',
          [upload.attachmentId]
        )
        const { bucket, storage_key: key } = stored.rows[0] as {
          bucket: string
          storage_key: string
        }
        const viaBucket = await request.get(`/api/buckets/${bucket}/files/${key}`)
        expect(viaBucket.status()).toBe(404)
        expect(await viaBucket.text()).not.toContain('Brand workshop')
      })

      await test.step('APP-AI-CHAT-ATTACH-002: a disguised file is refused', async () => {
        const response = await request.post('/api/ai/chat/attachments?chat=assistant-chat', {
          multipart: {
            file: {
              name: 'invoice.pdf',
              mimeType: 'application/pdf',
              buffer: Buffer.concat([Buffer.from('MZ'), Buffer.alloc(62, 0)]),
            },
          },
        })
        expect(response.status()).toBe(415)
      })

      await test.step('APP-AI-CHAT-ATTACH-003: an oversized file is refused', async () => {
        const response = await request.post('/api/ai/chat/attachments?chat=assistant-chat', {
          multipart: {
            file: {
              name: 'ledger.csv',
              mimeType: 'text/csv',
              buffer: Buffer.from('1,Consulting day,1200\n'.repeat(80_000)),
            },
          },
        })
        expect(response.status()).toBe(413)
      })

      await test.step('APP-AI-CHAT-ATTACH-005: the export lists the upload', async () => {
        await sendWithAttachment(request, upload.attachmentId, 'reg_attach005')
        const exported = (await (await request.get('/api/account/export')).json()) as {
          aiChatAttachments?: { id: string }[]
        }
        expect(exported.aiChatAttachments?.map((a) => a.id)).toEqual([upload.attachmentId])
      })

      await test.step('APP-AI-CHAT-ATTACH-004: another user and an anonymous caller get 404', async () => {
        await createAuthenticatedUser({
          email: 'bob@test.example',
          password: 'Pass123!',
          name: 'Bob',
        })
        expect(
          (await request.get(`/api/ai/chat/attachments/${upload.attachmentId}`)).status()
        ).toBe(404)
        await signOut()
        expect(
          (await request.get(`/api/ai/chat/attachments/${upload.attachmentId}`)).status()
        ).toBe(404)
      })

      await test.step('APP-AI-CHAT-ATTACH-006: deleting the conversation deletes the upload', async () => {
        await signIn({ email: 'alice@test.example', password: 'Pass123!' })
        expect((await request.delete('/api/ai/conversations/reg_attach005')).status()).toBe(200)
        const stored = await executeQuery(
          'SELECT id FROM system.ai_chat_attachments WHERE id = $1',
          [upload.attachmentId]
        )
        expect(stored.rows).toHaveLength(0)
      })

      await test.step('APP-AI-CHAT-ATTACH-007: erasing the account deletes every upload', async () => {
        await uploadQuote(request)
        await request.post('/api/account/delete', { data: { confirm: true } })
        await executeQuery(
          `UPDATE auth.user SET "scheduledErasureAt" = now() - INTERVAL '1 day' WHERE id = $1`,
          [user.id]
        )
        await request.post('/api/account/purge-due', {
          headers: { 'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN },
        })
        const stored = await executeQuery(
          'SELECT id FROM system.ai_chat_attachments WHERE user_id = $1',
          [user.id]
        )
        expect(stored.rows).toHaveLength(0)
      })

      await test.step('APP-AI-CHAT-ATTACH-009: an undeclared attachments bucket is refused at validation', async () => {
        const misnamed: AppEncoded = {
          ...assistantApp(),
          pages: [
            {
              name: 'assistant',
              path: '/assistant',
              components: [
                {
                  type: 'ai-chat',
                  id: 'assistant-chat',
                  agent: 'quote-agent',
                  attachments: { bucket: 'chat-inbox', accept: ['text/csv'], maxSizeMb: 1 },
                },
              ],
            },
          ],
        }
        await expect(startServerWithSchema(misnamed)).rejects.toThrow(/chat-inbox/)
      })

      await test.step('APP-AI-CHAT-ATTACH-010: the retention sweep deletes the uploads of an expired conversation', async () => {
        await startServerWithSchema(assistantApp(), { env: { AI_MEMORY_MAX_AGE_DAYS: '1' } })
        await createAuthenticatedUser({
          email: 'carol@test.example',
          password: 'Pass123!',
          name: 'Carol',
        })
        await ai.seedResponse('review this quote', 'The quote totals 6,000 EUR.')
        const old = await uploadQuote(request)
        await sendWithAttachment(request, old.attachmentId, 'reg_attach010_old')
        const key = (
          (
            await executeQuery('SELECT storage_key FROM system.ai_chat_attachments WHERE id = $1', [
              old.attachmentId,
            ])
          ).rows[0] as { storage_key: string }
        ).storage_key
        await executeQuery(
          `UPDATE system.ai_conversations
              SET updated_at = NOW() - INTERVAL '3 days'
            WHERE session_id = 'reg_attach010_old'`
        )
        await sendWithAttachment(
          request,
          (await uploadQuote(request)).attachmentId,
          'reg_attach010'
        )
        const stored = await executeQuery(
          'SELECT id FROM system.ai_chat_attachments WHERE id = $1',
          [old.attachmentId]
        )
        expect(stored.rows).toHaveLength(0)
        expect((await storage.listFiles()).some((file) => file.key === key)).toBe(false)
      })

      await test.step('APP-AI-CHAT-ATTACH-011: a streamed turn runs the same sweep', async () => {
        await ai.seedStreamResponse('opening hours', ['We open at 9:00 on weekdays.'])
        const old = await uploadQuote(request)
        await sendWithAttachment(request, old.attachmentId, 'reg_attach011_old')
        await executeQuery(
          `UPDATE system.ai_conversations
              SET updated_at = NOW() - INTERVAL '3 days'
            WHERE session_id = 'reg_attach011_old'`
        )
        const streamed = await request.post('/api/ai/chat/stream', {
          data: { agent: 'quote-agent', sessionId: 'reg_attach011', message: 'Opening hours?' },
        })
        expect(streamed.status()).toBe(200)
        await streamed.text()
        const stored = await executeQuery(
          'SELECT id FROM system.ai_chat_attachments WHERE id = $1',
          [old.attachmentId]
        )
        expect(stored.rows).toHaveLength(0)
      })

      await test.step('APP-AI-CHAT-ATTACH-012: on a hosted provider with AI_CHAT_RATE_LIMIT unset, the 61st upload in a minute is a 429 and stores nothing', async () => {
        await startServerWithSchema(assistantApp(), { freshDatabase: true })
        await createAuthenticatedUser({
          email: 'margaux.lefevre@atelier.example',
          password: 'Pass123!',
          name: 'Margaux Lefèvre',
        })
        const statuses: number[] = []
        for (let i = 0; i < 61; i++) {
          const response = await request.post('/api/ai/chat/attachments?chat=assistant-chat', {
            multipart: {
              file: {
                name: `quote-Q-2026-${String(200 + i)}.csv`,
                mimeType: 'text/csv',
                buffer: Buffer.from(QUOTE_CSV),
              },
            },
          })
          statuses.push(response.status())
        }
        expect(statuses.slice(0, 60)).toEqual(Array.from({ length: 60 }, () => 201))
        expect(statuses[60]).toBe(429)
        const stored = await executeQuery('SELECT id FROM system.ai_chat_attachments')
        expect(stored.rows).toHaveLength(60)
      })

      await test.step('APP-AI-CHAT-ATTACH-013: an SVG attachment is served as a download with nosniff and default-src none', async () => {
        await startServerWithSchema(designReviewApp(), { freshDatabase: true })
        await createAuthenticatedUser({ email: 'lea@studio.example', password: 'Pass123!' })
        const { attachmentId } = await uploadDesignFile(request, {
          name: 'logo-draft.svg',
          mimeType: 'image/svg+xml',
          buffer: Buffer.from(SCRIPTED_SVG),
        })
        const read = await request.get(`/api/ai/chat/attachments/${attachmentId}`)
        expect(read.status()).toBe(200)
        const headers = read.headers()
        expect(headers['content-disposition']).toMatch(/^attachment;/)
        expect(headers['x-content-type-options']).toBe('nosniff')
        expect(headers['content-security-policy']).toBe("default-src 'none'")
      })

      await test.step('APP-AI-CHAT-ATTACH-014: a PNG and a PDF stay inline under default-src none', async () => {
        const mockup = await uploadDesignFile(request, {
          name: 'homepage-mockup.png',
          mimeType: 'image/png',
          buffer: MOCKUP_PNG,
        })
        const brief = await uploadDesignFile(request, {
          name: 'brand-brief.pdf',
          mimeType: 'application/pdf',
          buffer: Buffer.from(BRIEF_PDF),
        })
        for (const { attachmentId } of [mockup, brief]) {
          const read = await request.get(`/api/ai/chat/attachments/${attachmentId}`)
          expect(read.status()).toBe(200)
          const headers = read.headers()
          expect(headers['content-disposition']).toMatch(/^inline;/)
          expect(headers['content-security-policy']).toBe("default-src 'none'")
        }
      })

      await test.step("APP-AI-CHAT-ATTACH-015: a chat whose agent does not admit her answers as a chat the app does not have, unread and uncounted, and takes the top role's file", async () => {
        const { url } = await startServerWithSchema(practiceApp(), {
          freshDatabase: true,
          env: { AI_CHAT_RATE_LIMIT: '2', AI_CHAT_RATE_WINDOW: '600', VAULT_PASSWORD },
        })
        await createAuthenticatedViewer()
        const before = await storage.listFiles()
        const unknown = await sendCaseFile(request, 'archive-chat')
        expect(unknown.status).toBe(404)
        for (const attempt of [1, 2, 3]) {
          expect(await sendCaseFile(request, 'payroll-chat'), `file ${attempt}`).toEqual(unknown)
        }
        expect(await answerToAnUnfinishedFile(page, url, 'payroll-chat')).toEqual(unknown)
        expect(await storage.listFiles()).toHaveLength(before.length)
        expect((await sendCaseFile(request, 'intake-chat')).status).toBe(201)
        expect((await sendCaseFile(request, 'open-chat')).status).toBe(201)
        expect((await sendCaseFile(request, 'intake-chat')).status).toBe(429)
        await createAuthenticatedEngineer({ email: 'solal.benhamou@practice.example' })
        expect((await sendCaseFile(request, 'payroll-chat')).status).toBe(201)
        expect(await storage.listFiles()).toHaveLength(before.length + 3)
      })

      await test.step('APP-AI-CHAT-ATTACH-016: a chat no page draws for her answers as a chat the app does not have, and one page that does is enough', async () => {
        await startServerWithSchema(practiceApp(), { freshDatabase: true, env: { VAULT_PASSWORD } })
        await createAuthenticatedViewer()
        const before = await storage.listFiles()
        const unknown = await sendCaseFile(request, 'archive-chat')
        for (const chat of ['partners-chat', 'night-chat', 'vault-chat']) {
          expect(await sendCaseFile(request, chat), chat).toEqual(unknown)
        }
        expect(await storage.listFiles()).toHaveLength(before.length)
        expect((await sendCaseFile(request, 'help-chat')).status).toBe(201)
        const unlocked = await request.post('/api/pages/unlock?page=%2Fvault', {
          form: { password: VAULT_PASSWORD, returnTo: '/vault' },
          maxRedirects: 0,
        })
        expect(unlocked.status()).toBe(303)
        expect((await sendCaseFile(request, 'vault-chat')).status).toBe(201)
        await createAuthenticatedEngineer({ email: 'solal.benhamou@practice.example' })
        expect((await sendCaseFile(request, 'partners-chat')).status).toBe(201)
        expect((await sendCaseFile(request, 'night-chat')).status).toBe(201)
      })
    }
  )
})
