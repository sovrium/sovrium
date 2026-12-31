/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Typed Message Parts
 *
 * Source: docs/user-stories/as-developer/ai/chat/message-parts.md
 *
 * A file or image part names an upload made through the chat's attachment
 * route (see attachments.spec.ts) by its `attachmentId`; the client never
 * sends the bytes. Wire contract: `chatRequestSchema` and
 * `conversationMessageSchema` in `src/domain/models/api/ai/`. Storage-level
 * reads go through `system.ai_messages`, whose stored parts hold references
 * only. Engine: the default PostgreSQL.
 */

/**
 * A one-page assistant whose chat accepts CSV, text and PNG uploads into
 * `chat-uploads`, or the types `accept` names.
 */
const assistantApp = (
  accept: readonly string[] = ['text/csv', 'text/plain', 'image/png']
): AppEncoded => ({
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  buckets: [{ name: 'chat-uploads' }],
  agents: [
    {
      name: 'pricing-agent',
      role: 'member',
      systemPrompt: 'You check price lists against our 2026 rates.',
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
          agent: 'pricing-agent',
          attachments: {
            bucket: 'chat-uploads',
            accept: [...accept],
            maxSizeMb: 5,
          },
        },
      ],
    },
  ],
})

/** A 1×1 PNG, the smallest valid image. */
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64'
)

const PRICE_LIST_CSV = 'service,day_rate_eur\ndesign,120\ndevelopment,140\n'

/** Upload one file through the chat; return its attachment id. */
const upload = async (
  request: APIRequestContext,
  file: { readonly name: string; readonly mimeType: string; readonly buffer: Buffer }
): Promise<string> => {
  const response = await request.post('/api/ai/chat/attachments?chat=assistant-chat', {
    multipart: { file },
  })
  expect(response.status()).toBe(201)
  return ((await response.json()) as { attachmentId: string }).attachmentId
}

/**
 * A supplier ledger exactly `length` characters long, rows numbered from
 * `INV-<prefix>-00001`, ending on whatever row the length cuts through.
 */
const ledgerCsv = (prefix: string, length: number): string => {
  const rows = Array.from(
    { length: Math.ceil(length / 30) + 1 },
    (_, index) => `INV-${prefix}-${String(index + 1).padStart(5, '0')},Atelier Durand,1240\n`
  )
  return `invoice,supplier,amount_eur\n${rows.join('')}`.slice(0, length)
}

/** A chart exported as SVG: markup whose words a model can read. */
const REVENUE_CHART_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="40">' +
  '<text x="0" y="24">Q3 revenue: 48,200 EUR</text></svg>'

/** A conversation's current branch, oldest message first, each with its id. */
const readBranch = async (
  request: APIRequestContext,
  sessionId: string
): Promise<{ id: string; role: string; content: string; parts?: Record<string, unknown>[] }[]> => {
  const response = await request.get(`/api/ai/conversations/${sessionId}`)
  expect(response.status()).toBe(200)
  return ((await response.json()) as { messages: never[] }).messages
}

test.describe('US-AI-CHAT-MESSAGE-PARTS: Send Text, Images and Files in One Message', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-CHAT-PARTS-001: A message made of a text part and a file part reaches the model as the question plus the extracted text of the file, quoted',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A user who uploaded a price list through the chat
      await startServerWithSchema(assistantApp())
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      const attachmentId = await upload(request, {
        name: 'price-list.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(PRICE_LIST_CSV),
      })
      await ai.seedResponse('2026 rates', 'Both day rates match the 2026 grid.')

      // WHEN: They send a question with the file attached
      const response = await request.post('/api/ai/chat', {
        data: {
          agent: 'pricing-agent',
          sessionId: 'parts001',
          parts: [
            { type: 'text', text: 'Does this price list match our 2026 rates?' },
            { type: 'file', attachmentId },
          ],
        },
      })

      // THEN: The model received the question and the file's content, marked as a document
      expect(response.status()).toBe(200)
      const last = await ai.getLastRequest()
      const sent = JSON.stringify(last?.body.messages)
      expect(sent).toContain('Does this price list match our 2026 rates?')
      expect(sent).toContain('development,140')
      expect(sent).toContain('price-list.csv')
      expect((await response.json()).reply).toBe('Both day rates match the 2026 grid.')
    }
  )

  test(
    'APP-AI-CHAT-PARTS-002: An image part reaches the model as an image when the model is declared vision-capable, and is refused with 422 otherwise',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A user who uploaded a screenshot, on an instance whose model reads images
      await startServerWithSchema(assistantApp(), { env: { AI_VISION: '1' } })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      const attachmentId = await upload(request, {
        name: 'invoice-screenshot.png',
        mimeType: 'image/png',
        buffer: PNG_1X1,
      })
      await ai.seedResponse('screenshot', 'The screenshot shows an empty invoice.')

      // WHEN: They send the image with a question
      const accepted = await request.post('/api/ai/chat', {
        data: {
          agent: 'pricing-agent',
          sessionId: 'parts002a',
          parts: [
            { type: 'text', text: 'What does this screenshot show?' },
            { type: 'image', attachmentId },
          ],
        },
      })

      // THEN: The model received an image part carrying the picture
      expect(accepted.status()).toBe(200)
      const sent = JSON.stringify((await ai.getLastRequest())?.body.messages)
      expect(sent).toContain('"type":"image_url"')
      expect(sent).toContain(`data:image/png;base64,${PNG_1X1.toString('base64')}`)

      // GIVEN: The same app on an instance whose model does not read images
      await startServerWithSchema(assistantApp(), { env: { AI_VISION: '' } })
      await createAuthenticatedUser({
        email: 'v@test.example',
        password: 'Pass123!',
        name: 'Viewer',
      })
      const second = await upload(request, {
        name: 'invoice-screenshot.png',
        mimeType: 'image/png',
        buffer: PNG_1X1,
      })
      await ai.clearRequests()

      // WHEN: They send the image
      const refused = await request.post('/api/ai/chat', {
        data: {
          agent: 'pricing-agent',
          sessionId: 'parts002b',
          parts: [
            { type: 'text', text: 'What does this screenshot show?' },
            { type: 'image', attachmentId: second },
          ],
        },
      })

      // THEN: The message is refused, saying why, and nothing reached the model
      expect(refused.status()).toBe(422)
      expect(JSON.stringify(await refused.json())).toMatch(/cannot read images/i)
      expect(await ai.getChatRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AI-CHAT-PARTS-003: A part naming an attachment the caller did not upload is refused with 404, and nothing reaches the model',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: Alice uploaded a price list
      await startServerWithSchema(assistantApp())
      await createAuthenticatedUser({
        email: 'alice@test.example',
        password: 'Pass123!',
        name: 'Alice',
      })
      const alicesFile = await upload(request, {
        name: 'price-list.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(PRICE_LIST_CSV),
      })

      // WHEN: Bob sends a message naming Alice's upload
      await createAuthenticatedUser({
        email: 'bob@test.example',
        password: 'Pass123!',
        name: 'Bob',
      })
      await ai.clearRequests()
      const response = await request.post('/api/ai/chat', {
        data: {
          agent: 'pricing-agent',
          sessionId: 'parts003',
          parts: [
            { type: 'text', text: 'Summarise this file' },
            { type: 'file', attachmentId: alicesFile },
          ],
        },
      })

      // THEN: The message is refused as if the file did not exist, and the model saw nothing
      expect(response.status()).toBe(404)
      expect(await ai.getChatRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AI-CHAT-PARTS-004: A reloaded conversation returns the parts of each message in the order they were sent',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A user who sent a question with a file
      await startServerWithSchema(assistantApp())
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      const attachmentId = await upload(request, {
        name: 'price-list.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(PRICE_LIST_CSV),
      })
      await ai.seedResponse('2026 rates', 'Both day rates match.')
      await request.post('/api/ai/chat', {
        data: {
          agent: 'pricing-agent',
          sessionId: 'parts004',
          parts: [
            { type: 'text', text: 'Does this price list match our 2026 rates?' },
            { type: 'file', attachmentId },
          ],
        },
      })

      // WHEN: The conversation is reloaded
      const response = await request.get('/api/ai/conversations/parts004')

      // THEN: The user's message carries its two parts, in order, with the file's name
      expect(response.status()).toBe(200)
      const { messages } = (await response.json()) as {
        messages: { role: string; parts?: Record<string, unknown>[] }[]
      }
      const userMessage = messages.find((m) => m.role === 'user')
      expect(userMessage?.parts).toEqual([
        { type: 'text', text: 'Does this price list match our 2026 rates?' },
        { type: 'file', attachmentId, name: 'price-list.csv', mimeType: 'text/csv' },
      ])
    }
  )

  test(
    'APP-AI-CHAT-PARTS-005: A file stays readable on later turns of the same conversation, re-read from its upload each turn, and its extracted text is never stored',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: A user who sent a price list with a question
      await startServerWithSchema(assistantApp())
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      const attachmentId = await upload(request, {
        name: 'price-list.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(PRICE_LIST_CSV),
      })
      await ai.seedResponse('2026 rates', 'Both day rates match the 2026 grid.', { once: true })
      await request.post('/api/ai/chat', {
        data: {
          agent: 'pricing-agent',
          sessionId: 'parts005',
          parts: [
            { type: 'text', text: 'Does this price list match our 2026 rates?' },
            { type: 'file', attachmentId },
          ],
        },
      })
      // Positive control: the file WAS read in its own turn, so its absence below means something
      expect(JSON.stringify((await ai.getLastRequest())?.body.messages)).toContain(
        'development,140'
      )

      // WHEN: They ask a follow-up in the same conversation, without attaching the file again
      await ai.seedResponse('design day rate', 'The design day rate is 120 EUR.', { once: true })
      const followUp = await request.post('/api/ai/chat', {
        data: {
          agent: 'pricing-agent',
          sessionId: 'parts005',
          message: 'What is the design day rate in that file?',
        },
      })

      // THEN: The follow-up's model request carries the file's text again, re-read from the upload
      expect(followUp.status()).toBe(200)
      const history = JSON.stringify((await ai.getLastRequest())?.body.messages)
      expect(history).toContain('What is the design day rate in that file?')
      expect(history).toContain('price-list.csv')
      expect(history).toContain('development,140')
      expect((await followUp.json()).reply).toBe('The design day rate is 120 EUR.')

      // AND: No stored message and no activity-log entry holds the file's text, in any column
      const stored = await executeQuery(
        `SELECT m::text AS row FROM system.ai_messages m
           JOIN system.ai_conversations c ON c.id = m.conversation_id
          WHERE c.session_id = $1`,
        ['parts005']
      )
      expect(stored.rows.length).toBeGreaterThanOrEqual(4)
      expect(stored.rows.map((r: { row: string }) => r.row).join('\n')).not.toContain(
        'development,140'
      )
      const logged = await executeQuery('SELECT l::text AS row FROM system.ai_activity_logs l')
      expect(logged.rows.map((r: { row: string }) => r.row).join('\n')).not.toContain(
        'development,140'
      )
    }
  )

  test(
    'APP-AI-CHAT-PARTS-006: Under local-only AI routing, a file is read by the local model and nothing about it reaches a cloud provider',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: An instance pinned to local-only, with a cloud provider also configured
      const cloud = ai.getEnv({ provider: 'openai' })
      const local = ai.getEnv({ provider: 'ollama' })
      await startServerWithSchema(assistantApp(), {
        useAi: true,
        env: {
          ...cloud,
          ECO_AI_PROVIDER_PRECEDENCE: 'local-only',
          OLLAMA_BASE_URL: local.AI_BASE_URL!,
        },
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      const attachmentId = await upload(request, {
        name: 'price-list.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(PRICE_LIST_CSV),
      })
      await ai.seedResponse('2026 rates', 'Both day rates match the 2026 grid.')
      await ai.clearRequests()

      // WHEN: The user sends a question with the file
      const response = await request.post('/api/ai/chat', {
        data: {
          agent: 'pricing-agent',
          sessionId: 'parts006',
          parts: [
            { type: 'text', text: 'Does this price list match our 2026 rates?' },
            { type: 'file', attachmentId },
          ],
        },
      })

      // THEN: The local model read the file, and every model request went to it
      expect(response.status()).toBe(200)
      const requests = await ai.getChatRequests()
      expect(requests.length).toBeGreaterThan(0)
      expect(requests.map((r) => r.provider)).toEqual(requests.map(() => 'ollama'))
      expect(JSON.stringify(requests.at(-1)?.body)).toContain('development,140')
    }
  )

  test(
    'APP-AI-CHAT-PARTS-007: Regenerating the answer to a question sent with a file sends the model that file again',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A user who asked about a price list and got a first answer
      await startServerWithSchema(assistantApp())
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      const attachmentId = await upload(request, {
        name: 'price-list.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(PRICE_LIST_CSV),
      })
      await ai.seedResponse('2026 rates', 'Both day rates match the 2026 grid.', { once: true })
      await request.post('/api/ai/chat', {
        data: {
          agent: 'pricing-agent',
          sessionId: 'parts007',
          parts: [
            { type: 'text', text: 'Does this price list match our 2026 rates?' },
            { type: 'file', attachmentId },
          ],
        },
      })
      const [, firstAnswer] = await readBranch(request, 'parts007')
      expect(firstAnswer?.content).toBe('Both day rates match the 2026 grid.')
      await ai.clearRequests()

      // WHEN: They ask for another answer
      await ai.seedResponse('2026 rates', 'Design and development are both at the 2026 rate.')
      const regenerated = await request.post(
        `/api/ai/conversations/parts007/messages/${firstAnswer?.id}/regenerate`
      )

      // THEN: The model was asked the same question with the price list's content again
      expect(regenerated.status()).toBe(200)
      const sent = JSON.stringify((await ai.getLastRequest())?.body.messages)
      expect(sent).toContain('Does this price list match our 2026 rates?')
      expect(sent).toContain('price-list.csv')
      expect(sent).toContain('development,140')
      expect((await regenerated.json()).reply).toBe(
        'Design and development are both at the 2026 rate.'
      )
    }
  )

  test(
    'APP-AI-CHAT-PARTS-008: Editing a question sent with a file keeps the file: the model reads it with the new text, and the edited message still lists it',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A user who asked about a price list
      await startServerWithSchema(assistantApp())
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      const attachmentId = await upload(request, {
        name: 'price-list.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(PRICE_LIST_CSV),
      })
      await ai.seedResponse('2026 rates', 'Both day rates match the 2026 grid.', { once: true })
      await request.post('/api/ai/chat', {
        data: {
          agent: 'pricing-agent',
          sessionId: 'parts008',
          parts: [
            { type: 'text', text: 'Does this price list match our 2026 rates?' },
            { type: 'file', attachmentId },
          ],
        },
      })
      const [question] = await readBranch(request, 'parts008')
      await ai.clearRequests()

      // WHEN: They rewrite the question, attaching nothing
      await ai.seedResponse('2025 rates', 'Development rose from 130 to 140 EUR.')
      const edited = await request.post(
        `/api/ai/conversations/parts008/messages/${question?.id}/edit`,
        { data: { content: 'How do these day rates compare with 2025?' } }
      )

      // THEN: The model read the new question together with the price list
      expect(edited.status()).toBe(200)
      const sent = JSON.stringify((await ai.getLastRequest())?.body.messages)
      expect(sent).toContain('How do these day rates compare with 2025?')
      expect(sent).toContain('development,140')
      expect(sent).not.toContain('Does this price list match our 2026 rates?')

      // AND: The edited question, now current, carries the new text and the same file
      const [current] = await readBranch(request, 'parts008')
      expect(current?.parts).toEqual([
        { type: 'text', text: 'How do these day rates compare with 2025?' },
        { type: 'file', attachmentId, name: 'price-list.csv', mimeType: 'text/csv' },
      ])
    }
  )

  test(
    'APP-AI-CHAT-PARTS-009: A file longer than 20,000 characters reaches the model cut at that length, ending with a marker that counts what was left out',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A user who uploaded a year of supplier invoices, 26,000 characters long
      await startServerWithSchema(assistantApp())
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      const ledger = ledgerCsv('2026', 26_000)
      const attachmentId = await upload(request, {
        name: 'supplier-invoices-2026.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(ledger),
      })
      await ai.seedResponse('largest invoice', 'Every invoice is for 1,240 EUR.')

      // WHEN: They ask about the file
      const response = await request.post('/api/ai/chat', {
        data: {
          agent: 'pricing-agent',
          sessionId: 'parts009',
          parts: [
            { type: 'text', text: 'Which supplier sent the largest invoice?' },
            { type: 'file', attachmentId },
          ],
        },
      })

      // THEN: The model read the first 20,000 characters, then a marker counting the other 6,000
      expect(response.status()).toBe(200)
      const sent = JSON.stringify((await ai.getLastRequest())?.body.messages)
      expect(sent).toContain('INV-2026-00001,Atelier Durand,1240')
      expect(sent).toContain(JSON.stringify(ledger.slice(0, 20_000)).slice(1, -1))
      expect(sent).toContain('[…truncated, 6000 more characters]')
      const lateInvoice = ledger.split('\n').at(-2) ?? ''
      expect(lateInvoice).toMatch(/^INV-2026-\d{5},/)
      expect(sent).not.toContain(lateInvoice)
    }
  )

  test(
    "APP-AI-CHAT-PARTS-010: The operator's AI_CHAT_MAX_FILE_CHARS and AI_CHAT_MAX_TURN_FILE_CHARS bound each file and all the files of a turn, every cut file saying how much it lost",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: An instance quoting at most 1,000 characters of a file and 1,500 of a turn
      await startServerWithSchema(assistantApp(), {
        env: { AI_CHAT_MAX_FILE_CHARS: '1000', AI_CHAT_MAX_TURN_FILE_CHARS: '1500' },
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      const january = await upload(request, {
        name: 'invoices-january.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(ledgerCsv('JAN', 1400)),
      })
      const february = await upload(request, {
        name: 'invoices-february.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(ledgerCsv('FEB', 1000)),
      })
      await ai.seedResponse('two months', 'Both months bill the same supplier.')

      // WHEN: They send both files in one message
      const response = await request.post('/api/ai/chat', {
        data: {
          agent: 'pricing-agent',
          sessionId: 'parts010',
          parts: [
            { type: 'text', text: 'Compare these two months of invoices.' },
            { type: 'file', attachmentId: january },
            { type: 'file', attachmentId: february },
          ],
        },
      })

      // THEN: January is cut at the per-file limit (1,000 kept, 400 left out), and February
      // gets what the turn has left (500 kept, 500 left out)
      expect(response.status()).toBe(200)
      const sent = JSON.stringify((await ai.getLastRequest())?.body.messages)
      expect(sent).toContain('INV-JAN-00001')
      expect(sent).toContain('INV-FEB-00001')
      expect(sent).toContain('[…truncated, 400 more characters]')
      expect(sent).toContain('[…truncated, 500 more characters]')
    }
  )

  test(
    'APP-AI-CHAT-PARTS-011: An SVG is read as text, never sent as an image, even to a model declared able to read images',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: A chat that takes SVG uploads, on an instance whose model reads images
      await startServerWithSchema(assistantApp(['text/csv', 'image/png', 'image/svg+xml']), {
        env: { AI_VISION: '1' },
      })
      await createAuthenticatedUser({ email: 'u@test.example', password: 'Pass123!', name: 'User' })
      const attachmentId = await upload(request, {
        name: 'revenue-chart.svg',
        mimeType: 'image/svg+xml',
        buffer: Buffer.from(REVENUE_CHART_SVG),
      })
      await ai.seedResponse('this chart', 'Q3 revenue was 48,200 EUR.')

      // WHEN: They send the chart as an image
      const response = await request.post('/api/ai/chat', {
        data: {
          agent: 'pricing-agent',
          sessionId: 'parts011',
          parts: [
            { type: 'text', text: 'What does this chart say?' },
            { type: 'image', attachmentId },
          ],
        },
      })

      // THEN: The model read the chart's markup as a document, and received no image
      expect(response.status()).toBe(200)
      const sent = JSON.stringify((await ai.getLastRequest())?.body.messages)
      expect(sent).toContain('revenue-chart.svg')
      expect(sent).toContain('Q3 revenue: 48,200 EUR')
      expect(sent).not.toContain('"type":"image_url"')
      expect(sent).not.toContain('data:image/svg+xml')

      // AND: The stored message keeps the chart as the file it is, whatever the request called it
      const [question] = await readBranch(request, 'parts011')
      expect(question?.parts).toEqual([
        { type: 'text', text: 'What does this chart say?' },
        { type: 'file', attachmentId, name: 'revenue-chart.svg', mimeType: 'image/svg+xml' },
      ])
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    "APP-AI-CHAT-PARTS-REGRESSION: a user sends a price list with a question, regenerates and edits it with the file kept, cannot reuse a stranger's file, finds both parts on reload, keeps the file local under local-only routing, and has long files cut and an SVG read as text",
    { tag: ['@regression', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: A vision-capable instance and a user who uploaded a price list
      await startServerWithSchema(assistantApp(), { env: { AI_VISION: '1' } })
      await createAuthenticatedUser({
        email: 'alice@test.example',
        password: 'Pass123!',
        name: 'Alice',
      })
      const attachmentId = await upload(request, {
        name: 'price-list.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(PRICE_LIST_CSV),
      })

      await test.step('APP-AI-CHAT-PARTS-001: text and file reach the model together', async () => {
        await ai.seedResponse('2026 rates', 'Both day rates match.', { once: true })
        await request.post('/api/ai/chat', {
          data: {
            agent: 'pricing-agent',
            sessionId: 'reg_parts001',
            parts: [
              { type: 'text', text: 'Does this price list match our 2026 rates?' },
              { type: 'file', attachmentId },
            ],
          },
        })
        expect(JSON.stringify((await ai.getLastRequest())?.body.messages)).toContain(
          'development,140'
        )
      })

      await test.step('APP-AI-CHAT-PARTS-002: an image reaches a vision-capable model as an image', async () => {
        const image = await upload(request, {
          name: 'invoice-screenshot.png',
          mimeType: 'image/png',
          buffer: PNG_1X1,
        })
        await ai.seedResponse('screenshot', 'An empty invoice.', { once: true })
        await request.post('/api/ai/chat', {
          data: {
            agent: 'pricing-agent',
            sessionId: 'reg_parts002',
            parts: [
              { type: 'text', text: 'What does this screenshot show?' },
              { type: 'image', attachmentId: image },
            ],
          },
        })
        expect(JSON.stringify((await ai.getLastRequest())?.body.messages)).toContain(
          '"type":"image_url"'
        )
      })

      await test.step('APP-AI-CHAT-PARTS-004: the reloaded message keeps its parts', async () => {
        const { messages } = (await (
          await request.get('/api/ai/conversations/reg_parts001')
        ).json()) as { messages: { role: string; parts?: { type: string }[] }[] }
        expect(messages.find((m) => m.role === 'user')?.parts?.map((p) => p.type)).toEqual([
          'text',
          'file',
        ])
      })

      await test.step('APP-AI-CHAT-PARTS-005: a follow-up re-reads the file, and no message or log stores its text', async () => {
        await ai.seedResponse('design day rate', 'The design day rate is 120 EUR.', { once: true })
        await request.post('/api/ai/chat', {
          data: {
            agent: 'pricing-agent',
            sessionId: 'reg_parts001',
            message: 'What is the design day rate in that file?',
          },
        })
        expect(JSON.stringify((await ai.getLastRequest())?.body.messages)).toContain(
          'development,140'
        )
        const stored = await executeQuery(
          `SELECT m::text AS row FROM system.ai_messages m
             JOIN system.ai_conversations c ON c.id = m.conversation_id
            WHERE c.session_id = $1`,
          ['reg_parts001']
        )
        const logged = await executeQuery('SELECT l::text AS row FROM system.ai_activity_logs l')
        expect(
          [...stored.rows, ...logged.rows].map((r: { row: string }) => r.row).join('\n')
        ).not.toContain('development,140')
      })

      await test.step('APP-AI-CHAT-PARTS-007: regenerating an answer sends the file again', async () => {
        const [, firstAnswer] = await readBranch(request, 'reg_parts001')
        await ai.clearRequests()
        await ai.seedResponse('2026 rates', 'Both rates are at the 2026 grid.', { once: true })
        const regenerated = await request.post(
          `/api/ai/conversations/reg_parts001/messages/${firstAnswer?.id}/regenerate`
        )
        expect(regenerated.status()).toBe(200)
        expect(JSON.stringify((await ai.getLastRequest())?.body.messages)).toContain(
          'development,140'
        )
      })

      await test.step('APP-AI-CHAT-PARTS-008: editing the question keeps its file', async () => {
        const [question] = await readBranch(request, 'reg_parts001')
        await ai.clearRequests()
        await ai.seedResponse('2025', 'Development rose from 130 to 140 EUR.', { once: true })
        const edited = await request.post(
          `/api/ai/conversations/reg_parts001/messages/${question?.id}/edit`,
          { data: { content: 'How do these day rates compare with 2025?' } }
        )
        expect(edited.status()).toBe(200)
        expect(JSON.stringify((await ai.getLastRequest())?.body.messages)).toContain(
          'development,140'
        )
        const [current] = await readBranch(request, 'reg_parts001')
        expect(current?.parts?.map((p) => p.type)).toEqual(['text', 'file'])
      })

      await test.step('APP-AI-CHAT-PARTS-009: a file past 20,000 characters is cut and says so', async () => {
        const ledger = await upload(request, {
          name: 'supplier-invoices-2026.csv',
          mimeType: 'text/csv',
          buffer: Buffer.from(ledgerCsv('2026', 26_000)),
        })
        await ai.seedResponse('largest invoice', 'Every invoice is for 1,240 EUR.', { once: true })
        await request.post('/api/ai/chat', {
          data: {
            agent: 'pricing-agent',
            sessionId: 'reg_parts009',
            parts: [
              { type: 'text', text: 'Which supplier sent the largest invoice?' },
              { type: 'file', attachmentId: ledger },
            ],
          },
        })
        expect(JSON.stringify((await ai.getLastRequest())?.body.messages)).toContain(
          '[…truncated, 6000 more characters]'
        )
      })

      await test.step("APP-AI-CHAT-PARTS-003: another user cannot send Alice's file", async () => {
        await createAuthenticatedUser({
          email: 'bob@test.example',
          password: 'Pass123!',
          name: 'Bob',
        })
        const response = await request.post('/api/ai/chat', {
          data: {
            agent: 'pricing-agent',
            sessionId: 'reg_parts003',
            parts: [{ type: 'file', attachmentId }],
          },
        })
        expect(response.status()).toBe(404)
      })

      await test.step('APP-AI-CHAT-PARTS-006: under local-only routing the file goes to the local model alone', async () => {
        await startServerWithSchema(assistantApp(), {
          useAi: true,
          env: {
            ...ai.getEnv({ provider: 'openai' }),
            ECO_AI_PROVIDER_PRECEDENCE: 'local-only',
            OLLAMA_BASE_URL: ai.getEnv({ provider: 'ollama' }).AI_BASE_URL!,
          },
        })
        await createAuthenticatedUser({
          email: 'carol@test.example',
          password: 'Pass123!',
          name: 'Carol',
        })
        const local = await upload(request, {
          name: 'price-list.csv',
          mimeType: 'text/csv',
          buffer: Buffer.from(PRICE_LIST_CSV),
        })
        await ai.seedResponse('2026 rates', 'Both day rates match.', { once: true })
        await ai.clearRequests()
        await request.post('/api/ai/chat', {
          data: {
            agent: 'pricing-agent',
            sessionId: 'reg_parts006',
            parts: [
              { type: 'text', text: 'Does this price list match our 2026 rates?' },
              { type: 'file', attachmentId: local },
            ],
          },
        })
        const requests = await ai.getChatRequests()
        expect(requests.map((r) => r.provider)).toEqual(requests.map(() => 'ollama'))
        expect(JSON.stringify(requests.at(-1)?.body)).toContain('development,140')
      })

      await test.step('APP-AI-CHAT-PARTS-010: the operator limits bound each file and the turn', async () => {
        await startServerWithSchema(assistantApp(['text/csv', 'image/png', 'image/svg+xml']), {
          env: {
            AI_VISION: '1',
            AI_CHAT_MAX_FILE_CHARS: '1000',
            AI_CHAT_MAX_TURN_FILE_CHARS: '1500',
          },
        })
        await createAuthenticatedUser({
          email: 'dan@test.example',
          password: 'Pass123!',
          name: 'Dan',
        })
        const january = await upload(request, {
          name: 'invoices-january.csv',
          mimeType: 'text/csv',
          buffer: Buffer.from(ledgerCsv('JAN', 1400)),
        })
        const february = await upload(request, {
          name: 'invoices-february.csv',
          mimeType: 'text/csv',
          buffer: Buffer.from(ledgerCsv('FEB', 1000)),
        })
        await ai.seedResponse('two months', 'Both months bill the same supplier.', { once: true })
        await request.post('/api/ai/chat', {
          data: {
            agent: 'pricing-agent',
            sessionId: 'reg_parts010',
            parts: [
              { type: 'text', text: 'Compare these two months of invoices.' },
              { type: 'file', attachmentId: january },
              { type: 'file', attachmentId: february },
            ],
          },
        })
        const sent = JSON.stringify((await ai.getLastRequest())?.body.messages)
        expect(sent).toContain('[…truncated, 400 more characters]')
        expect(sent).toContain('[…truncated, 500 more characters]')
      })

      await test.step('APP-AI-CHAT-PARTS-011: an SVG is read as text, not sent as an image', async () => {
        const chart = await upload(request, {
          name: 'revenue-chart.svg',
          mimeType: 'image/svg+xml',
          buffer: Buffer.from(REVENUE_CHART_SVG),
        })
        await ai.seedResponse('this chart', 'Q3 revenue was 48,200 EUR.', { once: true })
        const response = await request.post('/api/ai/chat', {
          data: {
            agent: 'pricing-agent',
            sessionId: 'reg_parts011',
            parts: [
              { type: 'text', text: 'What does this chart say?' },
              { type: 'image', attachmentId: chart },
            ],
          },
        })
        expect(response.status()).toBe(200)
        const sent = JSON.stringify((await ai.getLastRequest())?.body.messages)
        expect(sent).toContain('Q3 revenue: 48,200 EUR')
        expect(sent).not.toContain('"type":"image_url"')
      })
    }
  )
})
