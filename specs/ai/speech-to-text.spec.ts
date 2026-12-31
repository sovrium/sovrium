/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, findAutomationRunsByName } from '@/specs/fixtures'
import { MEETING_RECORDING, readAudioFixture } from '@/specs/fixtures/audio'
import {
  findRunSteps,
  getLatestRunByName,
  respondWithStepOutput,
} from '@/specs/fixtures/automations'
import type { AppEncoded } from '@/domain/models/app'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Speech-to-Text Configuration
 *
 * Source: docs/user-stories/as-developer/ai/speech-to-text.md
 *
 * Contract: the speech engine is INFRASTRUCTURE, configured by `STT_*`
 * environment variables and never in the app schema. Sovrium is a thin HTTP
 * client to ONE operator-run endpoint — an OpenAI-compatible
 * `/audio/transcriptions` route, or whisper.cpp's `/inference` route — and
 * ships no model. The app schema states intent only: a `quality` tier or an
 * exact `model`.
 *
 * Surface under test: the `ai/transcribe` automation action, the only speech surface here. Each
 * test uploads a real WAV recording to the default bucket and hands its storage key to a
 * webhook-triggered transcription, then reads what reached the mock speech endpoint
 * (`ai.getTranscriptionRequests()`).
 *
 * The recording is a 2.5 s PCM WAV tone (see `specs/fixtures/audio.ts`): the
 * mock answers with a SEEDED transcript and only reads the WAV header, so the
 * audio content never decides an assertion.
 */

/** A French SMB owner's voice memo about a quote to chase. */
const MEMO_TRANSCRIPT = 'Point hebdomadaire : relancer le devis Dupont avant vendredi midi.'

/**
 * A webhook-triggered automation whose steps transcribe one uploaded recording,
 * answering with the last step's output.
 */
function transcribeMemoApp(
  name: string,
  steps: readonly { readonly name: string; readonly props: Record<string, unknown> }[]
): AppEncoded {
  return {
    name,
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    automations: [
      {
        name: 'transcrire-memo',
        trigger: { type: 'webhook', method: 'POST' },
        actions: [
          ...steps.map((step) => ({
            name: step.name,
            type: 'ai' as const,
            operator: 'transcribe' as const,
            props: { source: '{{trigger.data.key}}', ...step.props },
          })),
          respondWithStepOutput(`{{steps.${steps[steps.length - 1]!.name}}}`),
        ],
      },
    ],
  } as AppEncoded
}

/** Upload the meeting recording to the default bucket and return its storage key. */
async function uploadMemo(request: APIRequestContext): Promise<string> {
  const upload = await request.post('/api/buckets/system/files', {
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

test.describe('US-AI-SPEECH-TO-TEXT: Configure Speech-to-Text via Environment Variables', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-CONFIG-SPEECH-001: an OpenAI-compatible endpoint receives the recording and STT_MODEL as a multipart transcription request',
    { tag: ['@spec', '@domain:ai'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: A local OpenAI-compatible speech server (e.g. Speaches) configured by env,
      // with a deterministic transcript seeded on the mock
      await ai.seedTranscription(MEMO_TRANSCRIPT)
      await startServerWithSchema(
        transcribeMemoApp('speech-openai-compatible-app', [{ name: 'transcrire', props: {} }]),
        { env: ai.getSpeechEnv({ provider: 'openai-compatible', model: 'whisper-large-v3' }) }
      )
      await createAuthenticatedAdmin()
      const key = await uploadMemo(request)

      // WHEN: The automation transcribes the uploaded recording
      const response = await request.post('/api/automations/transcrire-memo/webhook', {
        data: { key },
      })

      // THEN: The transcript comes back as the step output, with the model that produced it
      expect(response.status()).toBe(200)
      const body = (await response.json()) as { output?: { text?: string; model?: string } }
      expect(body.output?.text).toBe(MEMO_TRANSCRIPT)
      expect(body.output?.model).toBe('whisper-large-v3')

      // AND: Exactly one request reached {STT_BASE_URL}/audio/transcriptions
      const sent = await ai.getTranscriptionRequests()
      expect(sent).toHaveLength(1)
      expect(sent[0]?.endpoint).toBe('/openai-compat/v1/audio/transcriptions')
      expect(sent[0]?.provider).toBe('openai-compatible')

      // AND: It carried STT_MODEL and the recording itself, byte for byte
      expect(sent[0]?.body.model).toBe('whisper-large-v3')
      const file = sent[0]?.body.file as { type?: string; size?: number } | undefined
      expect(file?.type).toMatch(/^audio\//)
      expect(file?.size).toBe(readAudioFixture(MEETING_RECORDING).length)
    }
  )

  test(
    'APP-AI-CONFIG-SPEECH-002: the fast tier uses STT_MODEL_FAST and a tier without its own variable falls back to STT_MODEL',
    { tag: ['@spec', '@domain:ai'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: STT_MODEL_FAST is set, STT_MODEL_ACCURATE is NOT, and one automation
      // transcribes the same memo once on each tier
      await ai.seedTranscription(MEMO_TRANSCRIPT)
      await startServerWithSchema(
        transcribeMemoApp('speech-tiers-app', [
          { name: 'dicteeRapide', props: { quality: 'fast' } },
          { name: 'archiveFidele', props: { quality: 'accurate' } },
        ]),
        {
          env: ai.getSpeechEnv({
            model: 'whisper-large-v3',
            fastModel: 'whisper-large-v3-turbo',
          }),
        }
      )
      await createAuthenticatedAdmin()
      const key = await uploadMemo(request)

      // WHEN: Both steps run
      const response = await request.post('/api/automations/transcrire-memo/webhook', {
        data: { key },
      })
      expect(response.status()).toBe(200)

      // THEN: The fast step asked for STT_MODEL_FAST, and the accurate step — whose own
      // variable is unset — fell back to STT_MODEL
      const sent = await ai.getTranscriptionRequests()
      expect(sent.map((r) => r.body.model)).toEqual(['whisper-large-v3-turbo', 'whisper-large-v3'])
    }
  )

  test(
    'APP-AI-CONFIG-SPEECH-003: with STT_PROVIDER unset the app starts, reports speech as not configured, and a transcription step fails without contacting any endpoint',
    { tag: ['@spec', '@domain:ai'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai, executeQuery }) => {
      // GIVEN: An app that transcribes, started with NO STT_* variable at all
      // (the language-model AI env stays on, so AI itself is configured)
      await startServerWithSchema(
        transcribeMemoApp('speech-unset-app', [{ name: 'transcrire', props: { language: 'fr' } }])
      )
      await createAuthenticatedAdmin()

      // THEN: The server booted and the health endpoint says speech is off
      const health = await request.get('/api/health')
      expect(health.status()).toBe(200)
      const healthBody = (await health.json()) as { speech?: { status?: string } }
      expect(healthBody.speech?.status).toBe('not_configured')

      // WHEN: The automation tries to transcribe an uploaded memo
      const key = await uploadMemo(request)
      await request.post('/api/automations/transcrire-memo/webhook', { data: { key } })

      // THEN: The step failed with an operator-readable reason
      await expect
        .poll(
          async () => (await findAutomationRunsByName(executeQuery, 'transcrire-memo'))[0]?.status
        )
        .toBe('failed')
      const run = await getLatestRunByName(executeQuery, 'transcrire-memo')
      const [step] = await findRunSteps(executeQuery, run.id)
      expect(step?.actionName).toBe('transcrire')
      expect(JSON.stringify(step?.error)).toMatch(/speech-to-text is not configured/i)

      // AND: Nothing was sent to any speech endpoint
      expect(await ai.getTranscriptionRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AI-CONFIG-SPEECH-004: the health endpoint reports the speech provider and each tier model, never the credential',
    { tag: ['@spec', '@domain:ai'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: A configured speech endpoint with a fast tier and a default model
      const speechEnv = ai.getSpeechEnv({
        provider: 'openai-compatible',
        model: 'whisper-large-v3',
        fastModel: 'whisper-large-v3-turbo',
      })
      await startServerWithSchema(
        transcribeMemoApp('speech-health-app', [{ name: 'transcrire', props: {} }]),
        { env: speechEnv }
      )

      // WHEN: The operator checks the health endpoint with an admin session (the
      // app declares auth, so the speech detail is served to an admin only)
      await createAuthenticatedAdmin()
      const health = await request.get('/api/health')
      expect(health.status()).toBe(200)
      const body = (await health.json()) as {
        speech?: {
          status?: string
          provider?: string
          models?: { fast?: string; accurate?: string }
        }
      }

      // THEN: It names the provider and the model each tier resolves to
      expect(body.speech?.status).toBe('configured')
      expect(body.speech?.provider).toBe('openai-compatible')
      expect(body.speech?.models).toEqual({
        fast: 'whisper-large-v3-turbo',
        accurate: 'whisper-large-v3',
      })

      // AND: The speech credential never appears anywhere in the health payload
      expect(JSON.stringify(body)).not.toContain(speechEnv.STT_API_KEY!)
    }
  )

  test(
    'APP-AI-CONFIG-SPEECH-005: under local-only precedence a cloud speech provider refuses to start with an error naming local-only and the speech provider',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, ai }) => {
      // GIVEN: local-only precedence, a REACHABLE local Ollama for language models (so
      // the language-model side has no reason to refuse), and OpenAI's hosted
      // transcription as the speech provider — a cloud service local-only forbids
      const ollamaEnv = ai.getEnv({ provider: 'ollama' })

      // WHEN: An app that transcribes attempts to start
      const failure = await startServerWithSchema(
        transcribeMemoApp('speech-local-only-app', [{ name: 'transcrire', props: {} }]),
        {
          env: {
            ...ollamaEnv,
            ECO_AI_PROVIDER_PRECEDENCE: 'local-only',
            OLLAMA_BASE_URL: ollamaEnv.AI_BASE_URL!,
            ...ai.getSpeechEnv({ provider: 'openai' }),
          },
        }
      ).then(
        () => undefined,
        (error: unknown) => error
      )

      // THEN: The boot is refused, and the reason names local-only and the speech provider
      expect(failure).toBeInstanceOf(Error)
      const message = (failure as Error).message
      expect(message).toMatch(/local-only/i)
      expect(message).toMatch(/STT_PROVIDER|speech/i)
      expect(message).toMatch(/openai/i)

      // AND: The refusal is about speech, not the (reachable) language-model Ollama
      expect(message).not.toMatch(/ollama[^\n]*unreachable/i)

      // AND: The refused server never sent a transcription request
      expect(await ai.getTranscriptionRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AI-CONFIG-SPEECH-006: a whisper.cpp server receives the recording on its /inference route and its transcript is returned',
    { tag: ['@spec', '@domain:ai'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: whisper.cpp's bundled HTTP server as the speech endpoint (the Mac reference
      // deployment) — no credential, a different route shape
      await ai.seedTranscription(MEMO_TRANSCRIPT)
      await startServerWithSchema(
        transcribeMemoApp('speech-whisper-cpp-app', [
          { name: 'transcrire', props: { language: 'fr' } },
        ]),
        { env: ai.getSpeechEnv({ provider: 'whisper-cpp' }) }
      )
      await createAuthenticatedAdmin()
      const key = await uploadMemo(request)

      // WHEN: The automation transcribes the uploaded recording
      const response = await request.post('/api/automations/transcrire-memo/webhook', {
        data: { key },
      })

      // THEN: whisper.cpp's transcript is the step output
      expect(response.status()).toBe(200)
      const body = (await response.json()) as { output?: { text?: string } }
      expect(body.output?.text).toBe(MEMO_TRANSCRIPT)

      // AND: The request went to {STT_BASE_URL}/inference with whisper.cpp's form fields:
      // the audio `file`, a JSON `response_format`, and the `language` hint
      const sent = await ai.getTranscriptionRequests()
      expect(sent).toHaveLength(1)
      expect(sent[0]?.endpoint).toBe('/inference')
      expect(sent[0]?.provider).toBe('whisper-cpp')
      expect(sent[0]?.body.response_format).toMatch(/^(json|verbose_json)$/)
      expect(sent[0]?.body.language).toBe('fr')
      const file = sent[0]?.body.file as { type?: string; size?: number } | undefined
      expect(file?.size).toBe(readAudioFixture(MEETING_RECORDING).length)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-CONFIG-SPEECH-007: a cloud speech provider with no STT_API_KEY refuses to start with an error naming STT_API_KEY and the speech provider',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, ai }) => {
      // GIVEN: OpenAI's hosted transcription as the speech provider, under the
      // default local-first precedence (which PERMITS a cloud provider, so a
      // refusal can only be about the missing key), and no credential. The key
      // is set to '' rather than dropped so a value inherited from the test
      // runner's environment cannot satisfy it.
      const speechEnv = { ...ai.getSpeechEnv({ provider: 'openai' }), STT_API_KEY: '' }

      // WHEN: An app that transcribes attempts to start
      const failure = await startServerWithSchema(
        transcribeMemoApp('speech-keyless-cloud-app', [{ name: 'transcrire', props: {} }]),
        { env: speechEnv }
      ).then(
        () => undefined,
        (error: unknown) => error
      )

      // THEN: The boot is refused, and the reason names the missing variable and
      // the provider that needs it — the same place a local-only refusal surfaces
      expect(failure).toBeInstanceOf(Error)
      const message = (failure as Error).message
      expect(message).toMatch(/STT_API_KEY/)
      expect(message).toMatch(/openai/i)

      // AND: It is not the local-only refusal wearing another name
      expect(message).not.toMatch(/local-only/i)

      // AND: The refused server never sent a transcription request
      expect(await ai.getTranscriptionRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AI-CONFIG-SPEECH-008: a whisper.cpp transcript whose segments split a word reads as continuous text with no line break inside it',
    { tag: ['@spec', '@domain:ai'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: whisper.cpp's server answering `verbose_json` the way whisper-server 1.9.5
      // does: its `text` joins the segments with line breaks, and one segment boundary
      // falls inside "fatigué" — the second segment continues the word with no space
      const segments = [
        { start: 0, end: 4.2, text: " Question 0. Comment j'arrive, là, maintenant ? Je suis fat" },
        { start: 4.2, end: 7.9, text: "igué, j'ai les épaules tendues, mais je me sens calme." },
        {
          start: 7.9,
          end: 11.4,
          text: " Question 1. Aujourd'hui, à quel moment ai-je pris plus de",
        },
        { start: 11.4, end: 12.6, text: ' place que nécessaire ?' },
      ]
      await ai.seedTranscription(segments.map((segment) => segment.text).join('\n'), { segments })
      await startServerWithSchema(
        transcribeMemoApp('speech-whisper-cpp-joining-app', [
          { name: 'transcrire', props: { language: 'fr' } },
        ]),
        { env: ai.getSpeechEnv({ provider: 'whisper-cpp' }) }
      )
      await createAuthenticatedAdmin()
      const key = await uploadMemo(request)

      // WHEN: The automation transcribes the recording (no timestamps asked)
      const response = await request.post('/api/automations/transcrire-memo/webhook', {
        data: { key },
      })

      // THEN: The text is the segments joined as the server sent them — the split word
      // whole again, one space between sentences, and no line break anywhere
      expect(response.status()).toBe(200)
      const body = (await response.json()) as { output?: { text?: string } }
      expect(body.output?.text).toBe(
        "Question 0. Comment j'arrive, là, maintenant ? Je suis fatigué, j'ai les épaules tendues, mais je me sens calme. Question 1. Aujourd'hui, à quel moment ai-je pris plus de place que nécessaire ?"
      )
      expect(body.output?.text).not.toContain('\n')
    }
  )

  test(
    'APP-AI-CONFIG-SPEECH-REGRESSION: operator can configure speech-to-text and route each tier to its model',
    { tag: ['@regression', '@domain:ai'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai }) => {
      // GIVEN: One configured boot — an OpenAI-compatible endpoint, a fast tier,
      // and an automation that transcribes once per tier
      await ai.seedTranscription(MEMO_TRANSCRIPT)
      const speechEnv = ai.getSpeechEnv({
        provider: 'openai-compatible',
        model: 'whisper-large-v3',
        fastModel: 'whisper-large-v3-turbo',
      })
      await startServerWithSchema(
        transcribeMemoApp('speech-regression-app', [
          { name: 'dicteeRapide', props: { quality: 'fast' } },
          { name: 'archiveFidele', props: { quality: 'accurate' } },
        ]),
        { env: speechEnv }
      )
      await createAuthenticatedAdmin()
      const key = await uploadMemo(request)

      await test.step('APP-AI-CONFIG-SPEECH-001: the endpoint receives the recording as a multipart transcription request', async () => {
        const response = await request.post('/api/automations/transcrire-memo/webhook', {
          data: { key },
        })
        expect(response.status()).toBe(200)
        const body = (await response.json()) as { output?: { text?: string } }
        expect(body.output?.text).toBe(MEMO_TRANSCRIPT)
        const sent = await ai.getTranscriptionRequests()
        expect(sent.every((r) => r.endpoint === '/openai-compat/v1/audio/transcriptions')).toBe(
          true
        )
        const file = sent[0]?.body.file as { size?: number } | undefined
        expect(file?.size).toBe(readAudioFixture(MEETING_RECORDING).length)
      })

      await test.step('APP-AI-CONFIG-SPEECH-002: each tier resolves to its model, with fallback to STT_MODEL', async () => {
        const sent = await ai.getTranscriptionRequests()
        expect(sent.map((r) => r.body.model)).toEqual([
          'whisper-large-v3-turbo',
          'whisper-large-v3',
        ])
      })

      await test.step('APP-AI-CONFIG-SPEECH-003: an unset STT_PROVIDER is inert — needs its own boot', async () => {
        // Covered in @spec test: it requires a boot WITHOUT any STT_* variable,
        // which this configured boot cannot also be.
      })

      await test.step('APP-AI-CONFIG-SPEECH-004: health reports provider and tier models, not the credential', async () => {
        const health = await request.get('/api/health')
        const body = (await health.json()) as {
          speech?: { provider?: string; models?: { fast?: string; accurate?: string } }
        }
        expect(body.speech?.provider).toBe('openai-compatible')
        expect(body.speech?.models).toEqual({
          fast: 'whisper-large-v3-turbo',
          accurate: 'whisper-large-v3',
        })
        expect(JSON.stringify(body)).not.toContain(speechEnv.STT_API_KEY!)
      })

      await test.step('APP-AI-CONFIG-SPEECH-005: local-only refuses a cloud speech provider — needs its own boot', async () => {
        // Covered in @spec test: the assertion IS a refused boot.
      })

      await test.step('APP-AI-CONFIG-SPEECH-006: the whisper.cpp adapter — needs its own boot', async () => {
        // Covered in @spec test: STT_PROVIDER=whisper-cpp is a different boot.
      })

      await test.step('APP-AI-CONFIG-SPEECH-007: a keyless cloud speech provider refuses to start — needs its own boot', async () => {
        // Covered in @spec test: the assertion IS a refused boot.
      })

      await test.step('APP-AI-CONFIG-SPEECH-008: whisper.cpp text joined from its segments — needs its own boot', async () => {
        // Covered in @spec test: STT_PROVIDER=whisper-cpp is a different boot.
      })
    }
  )
})
