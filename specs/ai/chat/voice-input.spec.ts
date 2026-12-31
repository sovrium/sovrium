/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures'
import { MEETING_RECORDING, readAudioFixture } from '@/specs/fixtures/audio'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { AppEncoded } from '@/domain/models/app'
import type { ExecuteQueryFn } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Chat Voice Input (push-to-talk)
 *
 * Source: docs/user-stories/as-developer/ai/chat/voice-input.md
 *
 * Scenario: a sales team's assistant page. A rep on the road holds the
 * microphone button, asks about a quote out loud, and lets go; the recording
 * is transcribed by the operator's speech endpoint and becomes the message.
 *
 * Speech: the mock (`ai.getSpeechEnv()` → `STT_*`) answers with a SEEDED
 * transcript. Microphone: the `chromium` project's fake device plays
 * `specs/fixtures/audio/reunion-lundi.wav` (playwright.config.ts), so the
 * page's own `getUserMedia` resolves with no setup. That file loops and noise
 * suppression fades it, so nothing here asserts on signal level — only on the
 * request the page makes and what the page shows.
 *
 * `voiceInput` is authored ON THE COMPONENT, where AppSchema validates it (a
 * mistyped `mode` fails `sovrium validate`), and not inside the open `props`
 * bag the older `ai-chat` keys are read from. The renderer receives the whole
 * component (`ComponentDispatchConfig.component`) and forwards `voiceInput` into
 * `data-island-props` from there.
 *
 * The composer's DOM contract, which these specs fix:
 *   - `chat-voice`         button, accessible name « Maintenir pour parler » on these French pages; recording
 *                          while held, `aria-pressed="true"` while recording
 *   - `chat-voice-elapsed` elapsed time while recording, `m:ss`
 *   - the transcript lands in `chat-input` (draft) or is sent (send)
 *
 * The API criteria (004-006) post the WAV fixture straight to
 * `POST /api/ai/transcriptions` and need no microphone.
 */

/** What the mock transcribes the rep's question into. */
const DICTATED_QUESTION = 'Où en est le devis Dupont pour la rénovation des bureaux ?'

/** The assistant's answer to that question, seeded on the chat mock. */
const ASSISTANT_REPLY = 'Le devis Dupont est validé depuis lundi ; la signature est attendue jeudi.'

/**
 * A public intake kiosk: the same dictation, on an app that declares NO `auth`
 * — nobody signs in, so every caller is anonymous and the default anonymous
 * limit (ten a minute per client address) is the only thing between the
 * operator's speech engine and the open internet (009).
 */
const publicKioskApp = {
  name: 'accueil-public',
  pages: [
    {
      name: 'accueil',
      path: '/accueil',
      meta: { lang: 'fr-FR', title: 'Accueil', description: 'Dictée publique' },
      components: [{ type: 'ai-chat', voiceInput: { mode: 'draft', language: 'fr' } }],
    },
  ],
} as AppEncoded

/** The default anonymous limit: ten transcriptions per window. */
const ANONYMOUS_DEFAULT_LIMIT = 10

/** 25 MiB — the chat cap on a recording. One byte more must be refused. */
const CHAT_RECORDING_CAP_BYTES = 25 * 1024 * 1024

/**
 * The sales assistant: one chat that drafts, one that sends, one without a
 * microphone (the negative control for 001). The app declares `auth`, which is
 * what makes an anonymous transcription a 404 (004).
 */
const salesAssistantApp = {
  name: 'assistant-commercial',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  agents: [
    {
      name: 'commercial',
      role: 'member',
      systemPrompt: 'Tu aides les commerciaux à suivre leurs devis.',
    },
  ],
  pages: [
    {
      name: 'assistant',
      path: '/assistant',
      meta: { lang: 'fr-FR', title: 'Assistant', description: 'Dictée en brouillon' },
      components: [
        {
          type: 'ai-chat',
          props: { agent: 'commercial' },
          voiceInput: { mode: 'draft', language: 'fr' },
        },
      ],
    },
    {
      name: 'assistant-vocal',
      path: '/assistant-vocal',
      meta: { lang: 'fr-FR', title: 'Assistant vocal', description: 'Dictée envoyée' },
      components: [
        {
          type: 'ai-chat',
          props: { agent: 'commercial' },
          voiceInput: { mode: 'send', language: 'fr' },
        },
      ],
    },
    {
      name: 'assistant-clavier',
      path: '/assistant-clavier',
      meta: { lang: 'fr-FR', title: 'Assistant', description: 'Sans micro' },
      components: [{ type: 'ai-chat', props: { agent: 'commercial' } }],
    },
  ],
} as AppEncoded

/**
 * Hold the microphone button for at least one second of recording, then let go.
 * Waits on the elapsed counter rather than a bare timeout, so a recorder that
 * never starts fails HERE with a readable locator error.
 */
async function holdToTalk(page: Page): Promise<void> {
  // A quiet chat mounts on first use; until then the server-drawn microphone
  // is disabled and its addon takes the pointer, so bring the island up first.
  await waitForIslandReady(page, '[data-island="ai-chat"]')
  const mic = page.getByTestId('chat-voice')
  await mic.hover()
  await page.mouse.down()
  await expect(mic).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('chat-voice-elapsed')).toHaveText(/^0:0[1-9]$/)
  await page.mouse.up()
}

/** Count every POST the page makes to a given API path, from now on. */
function countPosts(page: Page, path: string): string[] {
  const posts: string[] = []
  page.on('request', (outgoing) => {
    if (outgoing.method() === 'POST' && outgoing.url().includes(path)) posts.push(outgoing.url())
  })
  return posts
}

/**
 * Objects in the storage catalog, across every bucket. On Postgres the default
 * storage provider (bytea) writes one `system.file_storage_metadata` row per
 * stored object, which is why the no-storage specs pin `databaseEngine`.
 */
async function countStoredObjects(executeQuery: ExecuteQueryFn): Promise<number> {
  const result = await executeQuery('SELECT COUNT(*)::int AS n FROM system.file_storage_metadata')
  return Number((result.rows[0] as { n: number | string }).n)
}

/** The WAV fixture as a multipart `file` part. */
function recordingPart(buffer: Buffer = readAudioFixture(MEETING_RECORDING)) {
  return { name: 'question.wav', mimeType: 'audio/wav', buffer }
}

test.describe('US-AI-CHAT-VOICE-INPUT: Push-to-Talk Dictation in the Chat Composer', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-CHAT-VOICE-001: an ai-chat with voiceInput shows a microphone button in the composer; the same chat without voiceInput shows none',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, page, ai }) => {
      // GIVEN: The sales assistant, with a speech endpoint configured, and a
      // signed-in rep
      await startServerWithSchema(salesAssistantApp, { env: ai.getSpeechEnv() })
      await createAuthenticatedUser({
        email: 'claire.martin@exemple.example',
        password: 'Devis2026!',
        name: 'Claire Martin',
      })

      // WHEN: The rep opens the assistant that declares voiceInput
      await page.goto('/assistant')
      const chat = page.locator('[data-component="ai-chat"]')
      await expect(chat.getByTestId('chat-input')).toBeVisible()

      // THEN: `voiceInput` reached the island — asserted first because it is
      // the invisible half: `resolveAiChatProps` builds `data-island-props` from
      // a fixed key list, so an unforwarded key would be silently dropped and a
      // button drawn only by the SSR skeleton would do nothing when pressed
      const islandProps = JSON.parse((await chat.getAttribute('data-island-props')) ?? '{}') as {
        readonly voiceInput?: { readonly mode?: string; readonly language?: string }
      }
      expect(islandProps.voiceInput).toMatchObject({ mode: 'draft', language: 'fr' })

      // THEN: The composer carries a push-to-talk button beside the input
      await expect(chat.getByRole('button', { name: 'Maintenir pour parler' })).toBeVisible()
      await expect(chat.getByTestId('chat-voice')).toBeVisible()

      // THEN: The keyboard-only assistant, which does not declare voiceInput,
      // has no microphone — the button follows the option
      await page.goto('/assistant-clavier')
      const plainChat = page.locator('[data-component="ai-chat"]')
      await expect(plainChat.getByTestId('chat-input')).toBeVisible()
      await expect(plainChat.getByTestId('chat-voice')).toHaveCount(0)
    }
  )

  test(
    'APP-AI-CHAT-VOICE-002: in draft mode, holding and releasing the microphone button puts the transcript in the message box and sends nothing to the chat',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, page, ai }) => {
      // GIVEN: A draft-mode assistant whose `fast` tier (the chat default) maps
      // to a distinct model, so the request proves which tier was asked for
      await ai.seedTranscription(DICTATED_QUESTION, { language: 'fr' })
      await startServerWithSchema(salesAssistantApp, {
        env: ai.getSpeechEnv({ model: 'whisper-large-v3', fastModel: 'whisper-large-v3-turbo' }),
      })
      await createAuthenticatedUser({
        email: 'claire.martin@exemple.example',
        password: 'Devis2026!',
        name: 'Claire Martin',
      })
      const chatPosts = countPosts(page, '/api/ai/chat')
      const transcriptionPosts = countPosts(page, '/api/ai/transcriptions')
      await page.goto('/assistant')
      const input = page.getByTestId('chat-input')
      await expect(input).toBeVisible()

      // WHEN: The rep holds the button, asks the question, and lets go
      await holdToTalk(page)

      // THEN: The transcript is waiting in the message box, and the caret is
      // there so the rep can fix a word before sending
      await expect(input).toHaveValue(DICTATED_QUESTION)
      await expect(input).toBeFocused()

      // THEN: The recording went to the transcription endpoint once — the
      // POSITIVE control that makes the empty chat count below a measurement —
      // and nothing reached the chat: a draft is never sent on its own
      expect(transcriptionPosts).toHaveLength(1)
      expect(chatPosts).toHaveLength(0)

      // THEN: The speech engine was asked for the fast tier, in French, with
      // an audio file
      const sent = await ai.getTranscriptionRequests()
      expect(sent).toHaveLength(1)
      expect(sent[0]?.model).toBe('whisper-large-v3-turbo')
      expect(sent[0]?.body.language).toBe('fr')
      const file = sent[0]?.body.file as { type?: string; size?: number } | undefined
      expect(file?.type).toMatch(/^audio\//)
      expect(file?.size).toBeGreaterThan(0)
    }
  )

  test(
    'APP-AI-CHAT-VOICE-003: in send mode, releasing the microphone button sends the transcript as the message and the assistant reply streams into the conversation',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, page, ai }) => {
      // GIVEN: A send-mode assistant, the dictated question, and the answer the
      // assistant gives to it
      await ai.seedTranscription(DICTATED_QUESTION, { language: 'fr' })
      await ai.seedStreamResponse('devis Dupont', [ASSISTANT_REPLY])
      await startServerWithSchema(salesAssistantApp, { env: ai.getSpeechEnv() })
      await createAuthenticatedUser({
        email: 'claire.martin@exemple.example',
        password: 'Devis2026!',
        name: 'Claire Martin',
      })
      await page.goto('/assistant-vocal')
      await expect(page.getByTestId('chat-input')).toBeVisible()

      // WHEN: The rep holds the button, asks, and lets go — and waits for the
      // chat request the release triggers
      const chatPost = page.waitForRequest(
        (outgoing) => outgoing.method() === 'POST' && outgoing.url().includes('/api/ai/chat')
      )
      await holdToTalk(page)

      // THEN: The transcript was sent as the message, verbatim
      const sentBody = (await chatPost).postDataJSON() as { readonly message?: string }
      expect(sentBody.message).toBe(DICTATED_QUESTION)

      // THEN: The conversation shows the question as the rep's message and the
      // assistant's reply under it; the message box is empty again
      const log = page.getByTestId('chat-messages')
      await expect(log.locator('[data-message-role="user"]').last()).toHaveText(DICTATED_QUESTION)
      await expect(log.locator('[data-message-role="assistant"]').last()).toHaveText(
        ASSISTANT_REPLY
      )
      await expect(page.getByTestId('chat-input')).toHaveValue('')
    }
  )

  test(
    'APP-AI-CHAT-VOICE-004: on an app that declares auth, a signed-in user gets the transcript (200) and an anonymous caller gets 404 from the transcription endpoint',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: The sales assistant (it declares `auth`) and a configured speech
      // endpoint with a seeded transcript
      await ai.seedTranscription(DICTATED_QUESTION, { language: 'fr' })
      await startServerWithSchema(salesAssistantApp, { env: ai.getSpeechEnv() })

      // WHEN: Someone with no session posts a recording
      const anonymous = await request.post('/api/ai/transcriptions', {
        multipart: { file: recordingPart(), language: 'fr' },
      })

      // THEN: 404 — the endpoint does not reveal that it exists — and the
      // speech engine was never contacted
      expect(anonymous.status()).toBe(404)
      expect(await ai.getTranscriptionRequests()).toHaveLength(0)

      // WHEN: A signed-in rep posts the same recording
      await createAuthenticatedUser({
        email: 'claire.martin@exemple.example',
        password: 'Devis2026!',
        name: 'Claire Martin',
      })
      const signedIn = await request.post('/api/ai/transcriptions', {
        multipart: { file: recordingPart(), language: 'fr' },
      })

      // THEN: 200 with the transcript and the model that produced it. This half
      // is what keeps the 404 above honest: a route that does not exist at all
      // also answers 404 to everyone.
      expect(signedIn.status()).toBe(200)
      const body = (await signedIn.json()) as { readonly text?: string; readonly model?: string }
      expect(body.text).toBe(DICTATED_QUESTION)
      expect(body.model).toBe('whisper-large-v3')
      expect(await ai.getTranscriptionRequests()).toHaveLength(1)
    }
  )

  test(
    'APP-AI-CHAT-VOICE-005: a recording larger than 25 MB is refused with 400 before any speech endpoint is contacted',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: The sales assistant, a configured speech endpoint, a signed-in rep
      await ai.seedTranscription(DICTATED_QUESTION)
      await startServerWithSchema(salesAssistantApp, { env: ai.getSpeechEnv() })
      await createAuthenticatedUser({
        email: 'claire.martin@exemple.example',
        password: 'Devis2026!',
        name: 'Claire Martin',
      })

      // GIVEN: A WAV one byte over the 25 MB chat cap — a valid header over
      // silence, so only its size is wrong
      const oversized = Buffer.alloc(CHAT_RECORDING_CAP_BYTES + 1)
      readAudioFixture(MEETING_RECORDING).copy(oversized, 0, 0, 44)

      // WHEN: The rep's browser posts it
      const response = await request.post('/api/ai/transcriptions', {
        multipart: { file: recordingPart(oversized) },
      })

      // THEN: 400 in the standard error envelope, naming the size problem
      expect(response.status()).toBe(400)
      const body = (await response.json()) as { readonly success?: boolean }
      expect(body.success).toBe(false)
      expect(JSON.stringify(body)).toMatch(/too large|25 ?MB|size/i)

      // THEN: The speech engine never saw it
      expect(await ai.getTranscriptionRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AI-CHAT-VOICE-006: a transcribed recording is never stored: the transcription leaves no file behind in any bucket',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai, executeQuery }) => {
      // GIVEN: The sales assistant on Postgres, where every stored object —
      // whatever its bucket — gets a row in the storage catalog
      await ai.seedTranscription(DICTATED_QUESTION)
      await startServerWithSchema(salesAssistantApp, {
        env: ai.getSpeechEnv(),
        databaseEngine: 'postgres',
      })
      await createAuthenticatedUser({
        email: 'claire.martin@exemple.example',
        password: 'Devis2026!',
        name: 'Claire Martin',
      })
      // GIVEN: A POSITIVE control — an ordinary upload DOES appear in the
      // catalog, so the "unchanged" below measures storage rather than a query
      // that can see nothing
      const before = await countStoredObjects(executeQuery)
      const upload = await request.post('/api/buckets/system/files', {
        multipart: { file: recordingPart() },
      })
      expect(upload.status()).toBe(201)
      expect(await countStoredObjects(executeQuery)).toBe(before + 1)

      // WHEN: The rep transcribes a recording
      const response = await request.post('/api/ai/transcriptions', {
        multipart: { file: recordingPart(), language: 'fr' },
      })
      expect(response.status()).toBe(200)

      // THEN: No object was added anywhere: the recording was transcribed and
      // discarded
      expect(await countStoredObjects(executeQuery)).toBe(before + 1)
    }
  )

  test(
    'APP-AI-CHAT-VOICE-007: a transcription that outlives API_TIMEOUT_MS but finishes within STT_TIMEOUT_MS returns 200 with the transcript, not 504',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // The speech engine takes 3 s; the ordinary /api/* ceiling is 1.5 s.
      test.setTimeout(60_000)

      // GIVEN: The sales assistant behind a 1.5 s general API ceiling, and a
      // speech engine that needs 3 s — a long recording on a modest GPU. The
      // engine's own ceiling (`STT_TIMEOUT_MS`) is left at its default, far
      // above 3 s, so the recording is legitimately still being transcribed
      // when the general ceiling passes.
      await ai.seedTranscription(DICTATED_QUESTION, { language: 'fr', delayMs: 3000 })
      await startServerWithSchema(salesAssistantApp, {
        env: { ...ai.getSpeechEnv(), API_TIMEOUT_MS: '1500' },
      })
      await createAuthenticatedUser({
        email: 'claire.martin@exemple.example',
        password: 'Devis2026!',
        name: 'Claire Martin',
      })

      // WHEN: The rep's browser posts a recording
      const response = await request.post('/api/ai/transcriptions', {
        multipart: { file: recordingPart(), language: 'fr' },
      })

      // THEN: The transcription is bounded by the speech engine's ceiling, not
      // by the one every other API call gets: 200 with the transcript. Under
      // the general guard it would be aborted at 1.5 s with a 504 while the
      // engine is still working — the rep would lose the recording.
      expect(response.status()).toBe(200)
      const body = (await response.json()) as { readonly text?: string }
      expect(body.text).toBe(DICTATED_QUESTION)

      // AND: The engine was asked exactly once — the transcript is its answer,
      // not a retry's
      expect(await ai.getTranscriptionRequests()).toHaveLength(1)
    }
  )

  test(
    'APP-AI-CHAT-VOICE-008: a speech endpoint slower than STT_TIMEOUT_MS returns 504 in the standard error envelope, never 500',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      test.setTimeout(60_000)

      // GIVEN: A speech engine that needs 3 s, and a 1 s engine ceiling
      // (`STT_TIMEOUT_MS=1000`). The general API ceiling keeps its 30 s
      // default, so only the engine's ceiling can fire.
      await ai.seedTranscription(DICTATED_QUESTION, { language: 'fr', delayMs: 3000 })
      await startServerWithSchema(salesAssistantApp, {
        env: ai.getSpeechEnv({ timeoutMs: 1000 }),
      })
      await createAuthenticatedUser({
        email: 'claire.martin@exemple.example',
        password: 'Devis2026!',
        name: 'Claire Martin',
      })

      // WHEN: The rep's browser posts a recording
      const response = await request.post('/api/ai/transcriptions', {
        multipart: { file: recordingPart(), language: 'fr' },
      })

      // THEN: 504 — an upstream that did not answer in time is a gateway
      // timeout the browser can tell the rep about, not a generic 500.
      expect(response.status()).toBe(504)
      expect(response.headers()['content-type']).toContain('application/json')
      const body = (await response.json()) as {
        readonly success?: boolean
        readonly message?: string
        readonly code?: string
      }
      expect(body.success).toBe(false)
      expect(body.code).toBe('GATEWAY_TIMEOUT')
      expect(body.message?.length ?? 0).toBeGreaterThan(0)

      // AND: The engine really was contacted — the POSITIVE control that makes
      // this a timeout rather than a refusal before any request
      expect(await ai.getTranscriptionRequests()).toHaveLength(1)
    }
  )

  test(
    'APP-AI-CHAT-VOICE-009: on an app without auth, the first ten anonymous transcriptions in a minute return 200 and the eleventh returns 429 with Retry-After',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, request, ai }) => {
      test.setTimeout(60_000)

      // GIVEN: The public kiosk (no `auth`, so nobody signs in) with a
      // configured speech endpoint, and NO rate-limit variable set: neither
      // `AI_ANON_RATE_*` nor `AI_CHAT_RATE_*`. The limit under test is the
      // default one.
      await ai.seedTranscription(DICTATED_QUESTION, { language: 'fr' })
      await startServerWithSchema(publicKioskApp, { env: ai.getSpeechEnv() })

      // WHEN: One anonymous visitor posts ten recordings in a row
      const statuses: number[] = []
      for (let attempt = 0; attempt < ANONYMOUS_DEFAULT_LIMIT; attempt++) {
        const accepted = await request.post('/api/ai/transcriptions', {
          multipart: { file: recordingPart(), language: 'fr' },
        })
        statuses.push(accepted.status())
      }

      // THEN: All ten are transcribed — the POSITIVE control: anonymous
      // dictation is open on an app without auth, and a limit that refused
      // the first request would pass the assertion below just as well
      expect(statuses).toEqual(Array.from({ length: ANONYMOUS_DEFAULT_LIMIT }, () => 200))
      expect(await ai.getTranscriptionRequests()).toHaveLength(ANONYMOUS_DEFAULT_LIMIT)

      // WHEN: The same visitor posts an eleventh within the minute
      const refused = await request.post('/api/ai/transcriptions', {
        multipart: { file: recordingPart(), language: 'fr' },
      })

      // THEN: 429 in the standard error envelope, telling the browser when it
      // may try again — even though `AI_CHAT_RATE_LIMIT`, the per-user limit,
      // is unset.
      expect(refused.status()).toBe(429)
      const retryAfter = Number(refused.headers()['retry-after'])
      expect(retryAfter).toBeGreaterThan(0)
      expect(retryAfter).toBeLessThanOrEqual(60)
      const body = (await refused.json()) as { readonly success?: boolean; readonly code?: string }
      expect(body.success).toBe(false)
      expect(body.code).toBe('RATE_LIMITED')

      // AND: The refused recording never reached the speech engine
      expect(await ai.getTranscriptionRequests()).toHaveLength(ANONYMOUS_DEFAULT_LIMIT)
    }
  )

  test(
    'APP-AI-CHAT-VOICE-010: a push-to-talk recording posted as .weba reaches the speech endpoint under a .webm name derived from its audio/webm type; an .m4a recording keeps its name',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      // GIVEN: The sales assistant, an OpenAI-compatible speech endpoint, and a
      // signed-in rep
      await ai.seedTranscription(DICTATED_QUESTION, { language: 'fr' })
      await startServerWithSchema(salesAssistantApp, {
        env: ai.getSpeechEnv({ provider: 'openai-compatible' }),
      })
      await createAuthenticatedUser({
        email: 'claire.martin@exemple.example',
        password: 'Devis2026!',
        name: 'Claire Martin',
      })

      // WHEN: Chromium's composer posts its recording — an audio-only WebM the
      // recorder names `.weba`, a spelling OpenAI-compatible engines refuse
      const webm = await request.post('/api/ai/transcriptions', {
        multipart: {
          file: {
            name: 'recording-1790000000000.weba',
            mimeType: 'audio/webm',
            buffer: readAudioFixture(MEETING_RECORDING),
          },
          language: 'fr',
        },
      })

      // THEN: The rep gets the transcript, and the engine received the file
      // under a `.webm` name — the extension its `audio/webm` type calls for
      expect(webm.status()).toBe(200)
      const [first] = await ai.getTranscriptionRequests()
      const firstFile = first?.body.file as { name?: string; type?: string } | undefined
      expect(firstFile?.name).toBe('recording-1790000000000.webm')
      expect(firstFile?.type).toBe('audio/webm')

      // WHEN: Safari's composer posts its recording, an `audio/mp4` named `.m4a`
      const m4a = await request.post('/api/ai/transcriptions', {
        multipart: {
          file: {
            name: 'recording-1790000000001.m4a',
            mimeType: 'audio/mp4',
            buffer: readAudioFixture(MEETING_RECORDING),
          },
          language: 'fr',
        },
      })

      // THEN: A name that already matches its type is sent unchanged
      expect(m4a.status()).toBe(200)
      const sent = await ai.getTranscriptionRequests()
      expect(sent).toHaveLength(2)
      expect((sent[1]?.body.file as { name?: string } | undefined)?.name).toBe(
        'recording-1790000000001.m4a'
      )
    }
  )

  test(
    'APP-AI-CHAT-VOICE-011: on a hosted model provider with AI_CHAT_RATE_LIMIT unset, a signed-in user gets 60 transcriptions a minute and the 61st returns 429 with Retry-After before the speech endpoint is contacted',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      test.setTimeout(180_000)
      // GIVEN: the sales assistant on the harness default AI_PROVIDER=openai — a
      // hosted, metered provider — with AI_CHAT_RATE_LIMIT left unset, so the
      // per-person default of the chat (60 a minute) is the only budget, and a
      // signed-in rep
      await ai.seedTranscription(DICTATED_QUESTION, { language: 'fr' })
      await startServerWithSchema(salesAssistantApp, { env: ai.getSpeechEnv() })
      await createAuthenticatedUser({
        email: 'claire.martin@exemple.example',
        password: 'Devis2026!',
        name: 'Claire Martin',
      })

      // WHEN: she posts 61 recordings within the same minute
      const statuses: number[] = []
      for (let i = 0; i < 61; i++) {
        const response = await request.post('/api/ai/transcriptions', {
          multipart: { file: recordingPart(), language: 'fr' },
        })
        statuses.push(response.status())
      }

      // THEN: the first 60 are transcribed and the 61st is refused with 429 in
      // the standard envelope, telling her when she may try again
      expect(statuses.slice(0, 60)).toEqual(Array.from({ length: 60 }, () => 200))
      expect(statuses[60]).toBe(429)
      const refused = await request.post('/api/ai/transcriptions', {
        multipart: { file: recordingPart(), language: 'fr' },
      })
      expect(refused.status()).toBe(429)
      expect(Number(refused.headers()['retry-after'])).toBeGreaterThan(0)
      expect(((await refused.json()) as { code?: string }).code).toBe('RATE_LIMITED')

      // AND: only the 60 admitted recordings reached the speech endpoint
      expect(await ai.getTranscriptionRequests()).toHaveLength(60)
    }
  )

  test(
    "APP-AI-CHAT-VOICE-012: a transcription the speech engine takes longer than the server's idle guard to finish returns 200 with the transcript, not 503",
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, ai }) => {
      test.setTimeout(60_000)
      // GIVEN: the sales assistant on an instance whose idle guard is 2
      // seconds, and a speech engine on the operator's own machine that needs
      // 4 seconds for the recording, well within STT_TIMEOUT_MS. The guard is
      // read when the listener starts, so this boot is spawned.
      await ai.seedTranscription(DICTATED_QUESTION, { language: 'fr', delayMs: 4000 })
      await startServerWithSchema(salesAssistantApp, {
        env: { ...ai.getSpeechEnv(), SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '2' },
        mode: 'spawn',
      })
      await createAuthenticatedUser({
        email: 'claire.martin@exemple.example',
        password: 'Devis2026!',
        name: 'Claire Martin',
      })

      // WHEN: the rep's browser posts a recording, which arrives at once, and
      // the server then waits on the speech engine with nothing to send
      const response = await request.post('/api/ai/transcriptions', {
        multipart: { file: recordingPart(), language: 'fr' },
      })

      // THEN: the transcription is bounded by the speech engine's own deadline,
      // not by the idle guard: 200 with the transcript, where the guard would
      // have answered 503 at 2 s and the rep would have lost the recording
      expect(response.status()).toBe(200)
      const body = (await response.json()) as { readonly text?: string }
      expect(body.text).toBe(DICTATED_QUESTION)

      // AND: the engine was asked exactly once
      expect(await ai.getTranscriptionRequests()).toHaveLength(1)
    }
  )

  // ── @regression ───────────────────────────────────────────────────────────

  test(
    'APP-AI-CHAT-VOICE-REGRESSION: push-to-talk in draft and send modes, the anonymous 404, the size cap and the no-storage guarantee on one app',
    { tag: ['@regression', '@domain:ai'] },
    async ({ startServerWithSchema, createAuthenticatedUser, page, request, ai, executeQuery }) => {
      test.setTimeout(180_000)

      await test.step('APP-AI-CHAT-VOICE-004: Boot the sales assistant; an anonymous transcription is a 404', async () => {
        await ai.seedTranscription(DICTATED_QUESTION, { language: 'fr' })
        await ai.seedStreamResponse('devis Dupont', [ASSISTANT_REPLY])
        await startServerWithSchema(salesAssistantApp, {
          env: ai.getSpeechEnv(),
          databaseEngine: 'postgres',
        })
        const anonymous = await request.post('/api/ai/transcriptions', {
          multipart: { file: recordingPart(), language: 'fr' },
        })
        expect(anonymous.status()).toBe(404)
        await createAuthenticatedUser({
          email: 'claire.martin@exemple.example',
          password: 'Devis2026!',
          name: 'Claire Martin',
        })
      })

      await test.step('APP-AI-CHAT-VOICE-001: the voice chat shows a microphone, the keyboard chat does not', async () => {
        await page.goto('/assistant-clavier')
        await expect(page.getByTestId('chat-input')).toBeVisible()
        await expect(page.getByTestId('chat-voice')).toHaveCount(0)
        await page.goto('/assistant')
        await expect(page.getByRole('button', { name: 'Maintenir pour parler' })).toBeVisible()
      })

      await test.step('APP-AI-CHAT-VOICE-002: draft mode puts the transcript in the message box and sends nothing', async () => {
        const chatPosts = countPosts(page, '/api/ai/chat')
        await holdToTalk(page)
        await expect(page.getByTestId('chat-input')).toHaveValue(DICTATED_QUESTION)
        expect(chatPosts).toHaveLength(0)
      })

      await test.step('APP-AI-CHAT-VOICE-003: send mode sends the transcript and the reply streams in', async () => {
        await page.goto('/assistant-vocal')
        await holdToTalk(page)
        await expect(
          page.getByTestId('chat-messages').locator('[data-message-role="assistant"]').last()
        ).toHaveText(ASSISTANT_REPLY)
      })

      await test.step('APP-AI-CHAT-VOICE-005: a recording over 25 MB is a 400', async () => {
        const oversized = Buffer.alloc(CHAT_RECORDING_CAP_BYTES + 1)
        readAudioFixture(MEETING_RECORDING).copy(oversized, 0, 0, 44)
        const response = await request.post('/api/ai/transcriptions', {
          multipart: { file: recordingPart(oversized) },
        })
        expect(response.status()).toBe(400)
      })

      await test.step('APP-AI-CHAT-VOICE-006: a transcription leaves no stored object behind', async () => {
        const before = await countStoredObjects(executeQuery)
        const response = await request.post('/api/ai/transcriptions', {
          multipart: { file: recordingPart(), language: 'fr' },
        })
        expect(response.status()).toBe(200)
        expect(await countStoredObjects(executeQuery)).toBe(before)
      })

      // ── Story 2: APP-AI-CHAT-VOICE-REGRESSION-2
      {
        await test.step('APP-AI-CHAT-VOICE-REGRESSION-2: the transcription time budget and the anonymous default limit, each on its own boot — APP-AI-CHAT-VOICE-007: a transcription longer than API_TIMEOUT_MS but within STT_TIMEOUT_MS is a 200', async () => {
          await ai.reset()

          await ai.seedTranscription(DICTATED_QUESTION, { language: 'fr', delayMs: 3000 })
          await startServerWithSchema(salesAssistantApp, {
            freshDatabase: true,
            env: { ...ai.getSpeechEnv(), API_TIMEOUT_MS: '1500' },
          })
          await createAuthenticatedUser({
            email: 'claire.martin@exemple.example',
            password: 'Devis2026!',
            name: 'Claire Martin',
          })
          const response = await request.post('/api/ai/transcriptions', {
            multipart: { file: recordingPart(), language: 'fr' },
          })
          expect(response.status()).toBe(200)
          expect(((await response.json()) as { readonly text?: string }).text).toBe(
            DICTATED_QUESTION
          )
        })

        await test.step('APP-AI-CHAT-VOICE-008: an engine slower than STT_TIMEOUT_MS is a 504 envelope', async () => {
          await ai.seedTranscription(DICTATED_QUESTION, { language: 'fr', delayMs: 3000 })
          await startServerWithSchema(salesAssistantApp, {
            env: ai.getSpeechEnv({ timeoutMs: 1000 }),
          })
          // The reboot keeps the database, so a second rep signs up
          await createAuthenticatedUser({
            email: 'hugo.bernard@exemple.example',
            password: 'Devis2026!',
            name: 'Hugo Bernard',
          })
          const response = await request.post('/api/ai/transcriptions', {
            multipart: { file: recordingPart(), language: 'fr' },
          })
          expect(response.status()).toBe(504)
          const body = (await response.json()) as {
            readonly success?: boolean
            readonly code?: string
          }
          expect(body.success).toBe(false)
          expect(body.code).toBe('GATEWAY_TIMEOUT')
        })

        await test.step("APP-AI-CHAT-VOICE-012: a transcription the speech engine takes longer than the server's idle guard to finish returns 200 with the transcript, not 503", async () => {
          // The guard is read when the listener starts: this reboot is spawned.
          await ai.reset()
          await ai.seedTranscription(DICTATED_QUESTION, { language: 'fr', delayMs: 4000 })
          await startServerWithSchema(salesAssistantApp, {
            env: { ...ai.getSpeechEnv(), SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '2' },
            freshDatabase: true,
            mode: 'spawn',
          })
          await createAuthenticatedUser({
            email: 'claire.martin@exemple.example',
            password: 'Devis2026!',
            name: 'Claire Martin',
          })
          const response = await request.post('/api/ai/transcriptions', {
            multipart: { file: recordingPart(), language: 'fr' },
          })
          expect(response.status()).toBe(200)
          expect(((await response.json()) as { readonly text?: string }).text).toBe(
            DICTATED_QUESTION
          )
          expect(await ai.getTranscriptionRequests()).toHaveLength(1)
        })

        await test.step('APP-AI-CHAT-VOICE-009: ten anonymous transcriptions pass, the eleventh is a 429 with Retry-After', async () => {
          await ai.seedTranscription(DICTATED_QUESTION, { language: 'fr' })
          await startServerWithSchema(publicKioskApp, { env: ai.getSpeechEnv() })
          for (let attempt = 0; attempt < ANONYMOUS_DEFAULT_LIMIT; attempt++) {
            const accepted = await request.post('/api/ai/transcriptions', {
              multipart: { file: recordingPart(), language: 'fr' },
            })
            expect(accepted.status()).toBe(200)
          }
          const refused = await request.post('/api/ai/transcriptions', {
            multipart: { file: recordingPart(), language: 'fr' },
          })
          expect(refused.status()).toBe(429)
          expect(Number(refused.headers()['retry-after'])).toBeGreaterThan(0)
        })
      }

      // ── Story 3: APP-AI-CHAT-VOICE-REGRESSION-3
      /**
       * A THIRD regression, kept apart so the speech request naming its file
       * after the audio type (010) replays on its own boot.
       */
      {
        await test.step('APP-AI-CHAT-VOICE-REGRESSION-3: a push-to-talk recording reaches the speech endpoint under a name its engine accepts', async () => {
          await ai.reset()

          await ai.seedTranscription(DICTATED_QUESTION, { language: 'fr' })
          await startServerWithSchema(salesAssistantApp, {
            freshDatabase: true,
            env: ai.getSpeechEnv({ provider: 'openai-compatible' }),
          })
          await createAuthenticatedUser({
            email: 'claire.martin@exemple.example',
            password: 'Devis2026!',
            name: 'Claire Martin',
          })
        })

        await test.step('APP-AI-CHAT-VOICE-010: a .weba recording is sent as .webm', async () => {
          const response = await request.post('/api/ai/transcriptions', {
            multipart: {
              file: {
                name: 'recording-1790000000000.weba',
                mimeType: 'audio/webm',
                buffer: readAudioFixture(MEETING_RECORDING),
              },
              language: 'fr',
            },
          })
          expect(response.status()).toBe(200)
          const [sent] = await ai.getTranscriptionRequests()
          expect((sent?.body.file as { name?: string } | undefined)?.name).toBe(
            'recording-1790000000000.webm'
          )
        })
      }

      await test.step('APP-AI-CHAT-VOICE-011: on a hosted provider with AI_CHAT_RATE_LIMIT unset, the 61st transcription in a minute is a 429 that never reaches the speech endpoint', async () => {
        await ai.reset()
        await ai.seedTranscription(DICTATED_QUESTION, { language: 'fr' })
        await startServerWithSchema(salesAssistantApp, {
          freshDatabase: true,
          env: ai.getSpeechEnv(),
        })
        await createAuthenticatedUser({
          email: 'claire.martin@exemple.example',
          password: 'Devis2026!',
          name: 'Claire Martin',
        })
        const statuses: number[] = []
        for (let i = 0; i < 61; i++) {
          const response = await request.post('/api/ai/transcriptions', {
            multipart: { file: recordingPart(), language: 'fr' },
          })
          statuses.push(response.status())
        }
        expect(statuses.slice(0, 60)).toEqual(Array.from({ length: 60 }, () => 200))
        expect(statuses[60]).toBe(429)
        expect(await ai.getTranscriptionRequests()).toHaveLength(60)
      })
    }
  )
})
