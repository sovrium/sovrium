/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, findAutomationRunsByName } from '@/specs/fixtures'
import {
  MEETING_RECORDING,
  MEETING_RECORDING_SECONDS,
  readAudioFixture,
} from '@/specs/fixtures/audio'
import { findRunSteps, getLatestRunByName } from '@/specs/fixtures/automations'
import type { AppEncoded } from '@/domain/models/app'
import type { ExecuteQueryFn } from '@/specs/fixtures'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for the AI Transcribe Action
 *
 * Source: docs/user-stories/as-developer/automations/actions/ai.md
 *
 * Scenario: a small consultancy keeps meeting minutes in a `comptes_rendus`
 * table. Someone attaches the recording of Monday's sales meeting to a new
 * record; a record-created automation transcribes it with `ai/transcribe` and
 * writes the text into the record's `transcription` long-text field with
 * `record/update`. That is the documented way to get a transcript onto a
 * record — there is no transcript field type.
 *
 * The speech endpoint is the mock (`ai.getSpeechEnv()` → `STT_*`), which answers
 * with a SEEDED transcript and reads only the WAV header of the upload for the
 * duration it reports (2.5 s for `reunion-lundi.wav`).
 */

/** What the mock transcribes Monday's sales meeting into. */
const MEETING_TRANSCRIPT =
  'Réunion commerciale du lundi : le devis Dupont est validé, relance du cabinet Martin jeudi, point trésorerie la semaine prochaine.'

/** The minutes table: a title, the recording, and the transcript the automation fills in. */
const COMPTES_RENDUS_TABLE = {
  id: 1,
  name: 'comptes_rendus',
  fields: [
    { id: 1, name: 'titre', type: 'single-line-text' },
    { id: 2, name: 'enregistrement', type: 'single-attachment' },
    { id: 3, name: 'transcription', type: 'long-text' },
  ],
}

/** Write `{{steps.transcrire.text}}` back into the record that triggered the run. */
const WRITE_TRANSCRIPT_STEP = {
  name: 'enregistrerTexte',
  type: 'record',
  operator: 'update',
  props: {
    table: 'comptes_rendus',
    data: { transcription: '{{steps.transcrire.text}}' },
    filter: {
      conditions: [{ field: 'id', operator: 'equals', value: '{{trigger.data.record.id}}' }],
    },
  },
}

/**
 * The minutes app: a record-created automation whose first step transcribes the
 * attached recording, optionally followed by further steps.
 */
function minutesApp(options: {
  readonly name: string
  readonly transcribe?: Record<string, unknown>
  readonly retry?: { readonly maxAttempts: number; readonly delayMs?: number }
  readonly then?: readonly Record<string, unknown>[]
}): AppEncoded {
  return {
    name: options.name,
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [COMPTES_RENDUS_TABLE],
    automations: [
      {
        name: 'transcrire-compte-rendu',
        trigger: { type: 'record', table: 'comptes_rendus', events: ['create'] },
        actions: [
          {
            name: 'transcrire',
            type: 'ai',
            operator: 'transcribe',
            ...(options.retry && { retry: options.retry }),
            props: { source: '{{trigger.data.record.enregistrement}}', ...options.transcribe },
          },
          ...(options.then ?? []),
        ],
      },
    ],
  } as AppEncoded
}

/** Upload a file to the default bucket and return its storage key. */
async function uploadFile(
  request: APIRequestContext,
  file: { readonly name: string; readonly mimeType: string; readonly buffer: Buffer }
): Promise<string> {
  const upload = await request.post('/api/buckets/system/files', { multipart: { file } })
  expect(upload.status()).toBe(201)
  const { key } = (await upload.json()) as { key: string }
  return key
}

/** Attach Monday's recording to a new minutes record; returns the record id. */
async function createMinutesWithRecording(request: APIRequestContext): Promise<number> {
  const key = await uploadFile(request, {
    name: MEETING_RECORDING,
    mimeType: 'audio/wav',
    buffer: readAudioFixture(MEETING_RECORDING),
  })
  const created = await request.post('/api/tables/comptes_rendus/records', {
    data: { fields: { titre: 'Réunion commerciale du lundi', enregistrement: key } },
  })
  expect(created.status()).toBe(201)
  const { id } = (await created.json()) as { id: number }
  return id
}

/**
 * Rewrite the size the storage catalog holds for one stored object. The
 * catalog is `system.file_storage_metadata` on Postgres and the flat-prefixed
 * `system_file_storage_metadata` on SQLite (which has no schema namespace).
 */
async function setCatalogSize(
  executeQuery: ExecuteQueryFn,
  engine: 'postgres' | 'sqlite',
  key: string,
  size: number
): Promise<void> {
  const catalog =
    engine === 'postgres' ? 'system.file_storage_metadata' : 'system_file_storage_metadata'
  await executeQuery(`UPDATE ${catalog} SET size = ${String(size)} WHERE key = '${key}'`)
  const check = await executeQuery(`SELECT size FROM ${catalog} WHERE key = '${key}'`)
  // POSITIVE CONTROL: the row exists and now holds the inflated size — without
  // it an UPDATE that matched nothing would leave the spec measuring nothing
  expect(check.rows).toHaveLength(1)
  expect(Number((check.rows[0] as { size: number | string }).size)).toBe(size)
}

/** `STT_MAX_FILE_BYTES` for 006: above the real recording, below the catalogued size. */
const SPEECH_SIZE_LIMIT = 1_000_000

/** The size the catalog is made to claim for the recording in 006. */
const CATALOGUED_OVERSIZE = 5_000_000

/**
 * The name a form's Record control gives a Chromium recording (007): an
 * audio-only WebM, spelled `.weba` so the stored key resolves to `audio/webm`.
 */
const BROWSER_RECORDING_NAME = 'recording-1790000000000.weba'

/** A manual automation any member may start, whose one step transcribes with `props` (011). */
const handTranscribe = (name: string, props: Record<string, unknown>) => ({
  name,
  trigger: { type: 'manual', label: name, requiredRole: 'member' },
  actions: [{ name: 'transcrire', type: 'ai', operator: 'transcribe', props }],
})

/**
 * The recorded-call fixtures of `-012` to `-018` (`specs/fixtures/audio/README.md`):
 * the same 2.5 s tone as Monday's recording, under a 160×120 test pattern, so
 * the picture is most of each file and the audio a small fraction of it.
 */
const VIDEO_CALLS = {
  mp4: { fixture: 'reunion-lundi.mp4', mimeType: 'video/mp4' },
  mov: { fixture: 'reunion-lundi.mov', mimeType: 'video/quicktime' },
  webm: { fixture: 'reunion-lundi.webm', mimeType: 'video/webm' },
  mkv: { fixture: 'reunion-lundi.mkv', mimeType: 'video/x-matroska' },
  mkvAac: { fixture: 'reunion-lundi-aac.mkv', mimeType: 'video/x-matroska' },
  silent: { fixture: 'ecran-sans-son.mp4', mimeType: 'video/mp4' },
  pcm: { fixture: 'reunion-lundi-pcm.mkv', mimeType: 'video/x-matroska' },
} as const

/** Store a recorded call under `name` and file it as a new minutes record; returns its stored key. */
async function fileVideoCall(
  request: APIRequestContext,
  call: { readonly fixture: string; readonly mimeType: string },
  name: string
): Promise<string> {
  const key = await uploadFile(request, {
    name,
    mimeType: call.mimeType,
    buffer: readAudioFixture(call.fixture),
  })
  const created = await request.post('/api/tables/comptes_rendus/records', {
    data: { fields: { titre: `Appel client — ${name}`, enregistrement: key } },
  })
  expect(created.status()).toBe(201)
  return key
}

/**
 * Wait until the minutes automation has `count` runs, none still queued or
 * running; return their statuses, sorted (`created_at` has a one-second grain,
 * so two runs filed within a second have no reliable order).
 */
async function settledRunStatuses(
  executeQuery: ExecuteQueryFn,
  count: number
): Promise<readonly string[]> {
  await expect
    .poll(
      async () => {
        const runs = await findAutomationRunsByName(executeQuery, 'transcrire-compte-rendu')
        return (
          runs.length === count &&
          runs.every((r) => !['queued', 'pending', 'running'].includes(r.status))
        )
      },
      { timeout: 15_000 }
    )
    .toBe(true)
  return (await findAutomationRunsByName(executeQuery, 'transcrire-compte-rendu'))
    .map((r) => r.status)
    .toSorted()
}

/** The file part of the one transcription request sent under `name`. */
async function sentFileNamed(
  ai: {
    getTranscriptionRequests: () => Promise<readonly { readonly body: Record<string, unknown> }[]>
  },
  name: string
): Promise<{ readonly name?: string; readonly type?: string; readonly size?: number } | undefined> {
  const files = (await ai.getTranscriptionRequests()).map(
    (r) => r.body.file as { name?: string; type?: string; size?: number } | undefined
  )
  const matching = files.filter((file) => file?.name === name)
  expect(matching, `one request sent as ${name}, among ${JSON.stringify(files)}`).toHaveLength(1)
  return matching[0]
}

test.describe('US-AUTOMATIONS-ACTIONS-AI-TRANSCRIBE: AI Audio Transcription', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-ACTION-AI-TRANSCRIBE-001: a record-created automation transcribes the attached recording into text, language, duration and model',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai, executeQuery }) => {
      // GIVEN: The minutes app, a configured speech endpoint, and a seeded transcript
      await ai.seedTranscription(MEETING_TRANSCRIPT)
      await startServerWithSchema(minutesApp({ name: 'minutes-transcribe-app' }), {
        env: ai.getSpeechEnv({ model: 'whisper-large-v3' }),
      })
      await createAuthenticatedAdmin()

      // WHEN: Someone files Monday's meeting with its recording attached
      await createMinutesWithRecording(request)

      // THEN: The run completes
      await expect
        .poll(
          async () =>
            (await findAutomationRunsByName(executeQuery, 'transcrire-compte-rendu'))[0]?.status
        )
        .toBe('completed')

      // AND: The transcribe step output carries the transcript, the language the
      // engine reported, the recording's duration and the model that produced it
      const run = await getLatestRunByName(executeQuery, 'transcrire-compte-rendu')
      const [step] = await findRunSteps(executeQuery, run.id)
      expect(step?.actionName).toBe('transcrire')
      expect(step?.output).toMatchObject({
        text: MEETING_TRANSCRIPT,
        language: 'fr',
        durationSeconds: MEETING_RECORDING_SECONDS,
        model: 'whisper-large-v3',
      })

      // AND: The recording that reached the speech endpoint is the attached one
      const sent = await ai.getTranscriptionRequests()
      expect(sent).toHaveLength(1)
      const file = sent[0]?.body.file as { size?: number } | undefined
      expect(file?.size).toBe(readAudioFixture(MEETING_RECORDING).length)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-TRANSCRIBE-002: a record/update step writes the transcript into the long-text field and reading the record returns it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai, executeQuery }) => {
      // GIVEN: The minutes app, now followed by a step that writes the text back
      await ai.seedTranscription(MEETING_TRANSCRIPT)
      await startServerWithSchema(
        minutesApp({ name: 'minutes-write-back-app', then: [WRITE_TRANSCRIPT_STEP] }),
        { env: ai.getSpeechEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: Monday's meeting is filed with its recording
      const id = await createMinutesWithRecording(request)
      await expect
        .poll(
          async () =>
            (await findAutomationRunsByName(executeQuery, 'transcrire-compte-rendu'))[0]?.status
        )
        .toBe('completed')

      // THEN: Reading the record back returns the transcript in `transcription`,
      // next to the untouched title and recording
      const read = await request.get(`/api/tables/comptes_rendus/records/${id}`)
      expect(read.status()).toBe(200)
      const record = (await read.json()) as { fields: Record<string, unknown> }
      expect(record.fields.transcription).toBe(MEETING_TRANSCRIPT)
      expect(record.fields.titre).toBe('Réunion commerciale du lundi')
      expect(record.fields.enregistrement).toBeTruthy()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-TRANSCRIBE-003: the language and prompt props reach the speech endpoint as its language and prompt fields',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai, executeQuery }) => {
      // GIVEN: A transcribe step that states French and primes the client names and jargon
      await ai.seedTranscription(MEETING_TRANSCRIPT)
      await startServerWithSchema(
        minutesApp({
          name: 'minutes-hints-app',
          transcribe: { language: 'fr', prompt: 'Dupont, cabinet Martin, SIRET, devis' },
        }),
        { env: ai.getSpeechEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: Monday's meeting is filed with its recording
      await createMinutesWithRecording(request)
      await expect
        .poll(
          async () =>
            (await findAutomationRunsByName(executeQuery, 'transcrire-compte-rendu'))[0]?.status
        )
        .toBe('completed')

      // THEN: The request carried both hints verbatim
      const sent = await ai.getTranscriptionRequests()
      expect(sent).toHaveLength(1)
      expect(sent[0]?.body.language).toBe('fr')
      expect(sent[0]?.body.prompt).toBe('Dupont, cabinet Martin, SIRET, devis')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-TRANSCRIBE-004: a non-audio attachment fails the step with an error naming the file type and sends nothing to the speech endpoint',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai, executeQuery }) => {
      // GIVEN: The minutes app with a configured speech endpoint
      await startServerWithSchema(minutesApp({ name: 'minutes-not-audio-app' }), {
        env: ai.getSpeechEnv(),
      })
      await createAuthenticatedAdmin()

      // WHEN: Someone attaches the meeting's PDF agenda instead of its recording
      const key = await uploadFile(request, {
        name: 'ordre-du-jour.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.4\n% Ordre du jour - réunion commerciale du lundi\n'),
      })
      const created = await request.post('/api/tables/comptes_rendus/records', {
        data: { fields: { titre: 'Réunion commerciale du lundi', enregistrement: key } },
      })
      expect(created.status()).toBe(201)

      // THEN: The run fails at the transcribe step, and the error names the file type
      await expect
        .poll(
          async () =>
            (await findAutomationRunsByName(executeQuery, 'transcrire-compte-rendu'))[0]?.status
        )
        .toBe('failed')
      const run = await getLatestRunByName(executeQuery, 'transcrire-compte-rendu')
      const [step] = await findRunSteps(executeQuery, run.id)
      expect(step?.actionName).toBe('transcrire')
      expect(JSON.stringify(step?.error)).toMatch(/application\/pdf/)

      // AND: Sovrium refused it itself — the speech endpoint never saw the PDF
      expect(await ai.getTranscriptionRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-TRANSCRIBE-005: an endpoint slower than STT_TIMEOUT_MS fails the step with a timeout, sent exactly retry.maxAttempts times, and the run ends exhausted',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai, executeQuery }) => {
      // GIVEN: A speech endpoint that takes 3 s to answer, a 1 s STT_TIMEOUT_MS,
      // and a transcribe step allowed two attempts in total
      await ai.seedTranscription(MEETING_TRANSCRIPT, { delayMs: 3000 })
      await startServerWithSchema(
        minutesApp({ name: 'minutes-timeout-app', retry: { maxAttempts: 2 } }),
        { env: ai.getSpeechEnv({ timeoutMs: 1000 }) }
      )
      await createAuthenticatedAdmin()

      // WHEN: Monday's meeting is filed with its recording
      await createMinutesWithRecording(request)

      // THEN: The run ends 'exhausted' — the terminal status for a step that
      // used its whole retry budget (distinct from a plain 'failed') — and the
      // step error says the speech request timed out
      await expect
        .poll(
          async () =>
            (await findAutomationRunsByName(executeQuery, 'transcrire-compte-rendu'))[0]?.status,
          { timeout: 15_000 }
        )
        .toBe('exhausted')
      const run = await getLatestRunByName(executeQuery, 'transcrire-compte-rendu')
      const [step] = await findRunSteps(executeQuery, run.id)
      expect(step?.actionName).toBe('transcrire')
      expect(JSON.stringify(step?.error)).toMatch(/time(d)?[ -]?out/i)

      // AND: The request was sent exactly twice — the step's maxAttempts, no more
      expect(await ai.getTranscriptionRequests()).toHaveLength(2)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-TRANSCRIBE-006: a recording whose catalogued size is above STT_MAX_FILE_BYTES fails the step with an error naming the limit before it is downloaded, and nothing is sent to the speech endpoint',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai, executeQuery }) => {
      // GIVEN: The minutes app with a 1 MB speech limit. Monday's recording is
      // really 80 KB — far UNDER the limit — so the only way the step can
      // refuse it is by reading the size the storage catalog holds, before it
      // downloads a byte. Downloading first and measuring the bytes would find
      // 80 KB and transcribe them.
      expect(readAudioFixture(MEETING_RECORDING).length).toBeLessThan(SPEECH_SIZE_LIMIT)
      await ai.seedTranscription(MEETING_TRANSCRIPT)
      await startServerWithSchema(minutesApp({ name: 'minutes-size-precheck-app' }), {
        env: { ...ai.getSpeechEnv(), STT_MAX_FILE_BYTES: String(SPEECH_SIZE_LIMIT) },
      })
      await createAuthenticatedAdmin()

      // GIVEN: The recording is stored, and its catalog row claims 5 MB — the
      // stand-in for a two-hour recording, without shipping one through the
      // test. The row is rewritten BEFORE the record exists, so the automation
      // can only ever see the inflated size.
      const key = await uploadFile(request, {
        name: MEETING_RECORDING,
        mimeType: 'audio/wav',
        buffer: readAudioFixture(MEETING_RECORDING),
      })
      await setCatalogSize(executeQuery, 'postgres', key, CATALOGUED_OVERSIZE)

      // WHEN: Monday's meeting is filed with that recording
      const created = await request.post('/api/tables/comptes_rendus/records', {
        data: { fields: { titre: 'Réunion commerciale du lundi', enregistrement: key } },
      })
      expect(created.status()).toBe(201)

      // THEN: The run fails at the transcribe step, and the error names the
      // limit the operator set. A step that downloaded first would find 80 KB
      // of real bytes under the limit and transcribe them.
      await expect
        .poll(
          async () =>
            (await findAutomationRunsByName(executeQuery, 'transcrire-compte-rendu'))[0]?.status
        )
        .toBe('failed')
      const run = await getLatestRunByName(executeQuery, 'transcrire-compte-rendu')
      const [step] = await findRunSteps(executeQuery, run.id)
      expect(step?.actionName).toBe('transcrire')
      expect(JSON.stringify(step?.error)).toMatch(/STT_MAX_FILE_BYTES/)
      expect(JSON.stringify(step?.error)).toContain(String(SPEECH_SIZE_LIMIT))

      // AND: The speech endpoint never saw the recording
      expect(await ai.getTranscriptionRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-TRANSCRIBE-007: a browser recording stored as .weba reaches the speech endpoint under a .webm name derived from its audio/webm type, and the stored key keeps its .weba name',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai, executeQuery }) => {
      // GIVEN: The minutes app with a configured OpenAI-compatible speech endpoint
      await ai.seedTranscription(MEETING_TRANSCRIPT)
      await startServerWithSchema(minutesApp({ name: 'minutes-browser-recording-app' }), {
        env: ai.getSpeechEnv({ provider: 'openai-compatible' }),
      })
      await createAuthenticatedAdmin()

      // GIVEN: The recording a form's Record control produces in Chromium — an
      // audio-only WebM named `recording-<timestamp>.weba`. OpenAI-compatible
      // engines read the container from the multipart filename and refuse a
      // `.weba` name with a 400, whatever the bytes.
      const key = await uploadFile(request, {
        name: BROWSER_RECORDING_NAME,
        mimeType: 'audio/webm',
        buffer: readAudioFixture(MEETING_RECORDING),
      })
      // POSITIVE CONTROL: the stored key carries the `.weba` name, so the
      // assertion below measures a rename, not an upload that never had one
      expect(key).toMatch(/recording-1790000000000\.weba$/)

      // WHEN: Monday's meeting is filed with that recording attached
      const created = await request.post('/api/tables/comptes_rendus/records', {
        data: { fields: { titre: 'Réunion commerciale du lundi', enregistrement: key } },
      })
      expect(created.status()).toBe(201)
      const { id } = (await created.json()) as { id: number }
      await expect
        .poll(
          async () =>
            (await findAutomationRunsByName(executeQuery, 'transcrire-compte-rendu'))[0]?.status
        )
        .toBe('completed')

      // THEN: The file part the speech endpoint received is named after its
      // audio type — `.webm` for `audio/webm` — keeping the recording's base
      // name, and still announced as `audio/webm`
      const sent = await ai.getTranscriptionRequests()
      expect(sent).toHaveLength(1)
      const file = sent[0]?.body.file as { name?: string; type?: string } | undefined
      expect(file?.name).toBe('recording-1790000000000.webm')
      expect(file?.type).toBe('audio/webm')

      // AND: Only the name sent to the engine changed — the record still links
      // the stored `.weba` object
      const read = await request.get(`/api/tables/comptes_rendus/records/${String(id)}`)
      expect(read.status()).toBe(200)
      const record = (await read.json()) as { fields: Record<string, unknown> }
      expect(JSON.stringify(record.fields.enregistrement)).toContain('recording-1790000000000.weba')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-TRANSCRIBE-008: a speech endpoint answering 400 fails the step at once under a retry policy: one request is sent and the run ends failed, not exhausted',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai, executeQuery }) => {
      // GIVEN: A speech endpoint that refuses every upload with
      // `400 Invalid file format`, and a transcribe step allowed three attempts.
      // A 400 answers the same way on every try, so the budget buys nothing
      await ai.seedTranscriptionError(400, 'Invalid file format')
      await startServerWithSchema(
        minutesApp({ name: 'minutes-refused-app', retry: { maxAttempts: 3 } }),
        { env: ai.getSpeechEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: Monday's meeting is filed with its recording
      await createMinutesWithRecording(request)

      // THEN: The run ends 'failed' — the status of a step that was not retried —
      // rather than 'exhausted', and the step error carries the endpoint's refusal
      await expect
        .poll(
          async () =>
            (await findAutomationRunsByName(executeQuery, 'transcrire-compte-rendu'))[0]?.status,
          { timeout: 15_000 }
        )
        .toBe('failed')
      const run = await getLatestRunByName(executeQuery, 'transcrire-compte-rendu')
      const [step] = await findRunSteps(executeQuery, run.id)
      expect(step?.actionName).toBe('transcrire')
      expect(JSON.stringify(step?.error)).toMatch(/400|Invalid file format/)

      // AND: The recording was sent once, not three times
      expect(await ai.getTranscriptionRequests()).toHaveLength(1)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-TRANSCRIBE-009: a speech endpoint answering 503 is retried up to retry.maxAttempts and the run ends exhausted',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai, executeQuery }) => {
      // GIVEN: A speech endpoint that is unavailable (503), and a transcribe step
      // allowed three attempts — the transient case the retry budget is for
      await ai.seedTranscriptionError(503, 'Service Unavailable')
      await startServerWithSchema(
        minutesApp({ name: 'minutes-unavailable-app', retry: { maxAttempts: 3 } }),
        { env: ai.getSpeechEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: Monday's meeting is filed with its recording
      await createMinutesWithRecording(request)

      // THEN: The run spends its whole budget and ends 'exhausted'
      await expect
        .poll(
          async () =>
            (await findAutomationRunsByName(executeQuery, 'transcrire-compte-rendu'))[0]?.status,
          { timeout: 15_000 }
        )
        .toBe('exhausted')

      // AND: The recording was sent exactly three times
      expect(await ai.getTranscriptionRequests()).toHaveLength(3)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-TRANSCRIBE-010: a non-audio attachment fails the step at once under a retry policy: the run ends failed, not exhausted',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai, executeQuery }) => {
      // GIVEN: The minutes app with a configured speech endpoint and a
      // transcribe step allowed three attempts
      await startServerWithSchema(
        minutesApp({
          name: 'minutes-not-audio-retry-app',
          retry: { maxAttempts: 3 },
        }),
        { env: ai.getSpeechEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: Someone attaches the meeting's PDF agenda instead of its recording
      const key = await uploadFile(request, {
        name: 'ordre-du-jour.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.4\n% Ordre du jour - réunion commerciale du lundi\n'),
      })
      const created = await request.post('/api/tables/comptes_rendus/records', {
        data: { fields: { titre: 'Réunion commerciale du lundi', enregistrement: key } },
      })
      expect(created.status()).toBe(201)

      // THEN: The run ends 'failed', not 'exhausted': a PDF is refused the same
      // way on every attempt, so the step is not retried
      await expect
        .poll(
          async () =>
            (await findAutomationRunsByName(executeQuery, 'transcrire-compte-rendu'))[0]?.status,
          { timeout: 15_000 }
        )
        .toBe('failed')
      const run = await getLatestRunByName(executeQuery, 'transcrire-compte-rendu')
      const [step] = await findRunSteps(executeQuery, run.id)
      expect(JSON.stringify(step?.error)).toMatch(/application\/pdf/)

      // AND: The speech endpoint never saw the PDF
      expect(await ai.getTranscriptionRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-TRANSCRIBE-011: A run someone started by hand transcribes no file a table field stores, named by key, and a key nothing holds or a file that is not audio fails alike, with nothing sent',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      ai,
    }) => {
      // GIVEN: the minutes app, whose recordings are attached to minutes
      // records, a dictation bucket no field stores into, and two tools any
      // member may start by hand: one transcribes the stored file at the key she
      // types, one the dictation at the key she types
      await ai.seedTranscription(MEETING_TRANSCRIPT)
      await startServerWithSchema(
        {
          ...minutesApp({ name: 'minutes-by-hand-app' }),
          buckets: [{ name: 'dictation' }],
          automations: [
            handTranscribe('transcribe-by-key', { source: '{{trigger.data.key}}' }),
            handTranscribe('transcribe-dictation', {
              source: '{{trigger.data.key}}',
              bucket: 'dictation',
            }),
          ],
        } as AppEncoded,
        { env: ai.getSpeechEnv() }
      )
      await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
      const recordingKey = await uploadFile(request, {
        name: MEETING_RECORDING,
        mimeType: 'audio/wav',
        buffer: readAudioFixture(MEETING_RECORDING),
      })
      await request.post('/api/tables/comptes_rendus/records', {
        data: { fields: { titre: 'Réunion commerciale du lundi', enregistrement: recordingKey } },
      })
      const agendaKey = await uploadFile(request, {
        name: 'ordre-du-jour.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.4\n% Ordre du jour - réunion commerciale du lundi\n'),
      })
      await request.post('/api/tables/comptes_rendus/records', {
        data: { fields: { titre: 'Ordre du jour', enregistrement: agendaKey } },
      })
      const dictation = await request.post('/api/buckets/dictation/files', {
        multipart: {
          file: {
            name: MEETING_RECORDING,
            mimeType: 'audio/wav',
            buffer: readAudioFixture(MEETING_RECORDING),
          },
        },
      })
      expect(dictation.status()).toBe(201)
      const dictationKey = ((await dictation.json()) as { key: string }).key
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })
      const start = async (automation: string, key: string) => {
        const response = await request.post(`/api/automations/${automation}/trigger`, {
          data: { key },
        })
        expect(response.status()).toBe(200)
        return (await response.json()) as { status: string; error?: string; output?: unknown }
      }

      // WHEN: she transcribes, by key, Monday's recording, the agenda PDF, and a key nothing holds
      const recording = await start('transcribe-by-key', recordingKey)
      const agenda = await start('transcribe-by-key', agendaKey)
      const missing = await start('transcribe-by-key', 'reunion-inexistante.wav')

      // THEN: the three runs fail with Resource not found, word for word alike
      expect({ status: recording.status, error: recording.error }).toEqual({
        status: 'failed',
        error: 'Resource not found',
      })
      for (const run of [agenda, missing]) {
        expect({ status: run.status, error: run.error, output: run.output }).toEqual({
          status: recording.status,
          error: recording.error,
          output: recording.output,
        })
      }
      expect(JSON.stringify(recording)).not.toContain('devis Dupont')

      // AND: nothing reached the speech endpoint
      expect(await ai.getTranscriptionRequests()).toHaveLength(0)

      // WHEN (control): she transcribes the dictation, in a bucket no field stores into
      const dictated = await start('transcribe-dictation', dictationKey)

      // THEN (control): the transcript comes back
      expect(dictated.status).toBe('completed')
      expect(JSON.stringify(dictated.output)).toContain('devis Dupont')
      expect(await ai.getTranscriptionRequests()).toHaveLength(1)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-TRANSCRIBE-012: an MP4 video attached to a record is transcribed from its audio track: the speech endpoint receives one .m4a announced as audio/mp4, smaller than the video, and the transcript is written onto the record',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai, executeQuery }) => {
      // GIVEN: the minutes app writing the transcript back onto the record
      await ai.seedTranscription(MEETING_TRANSCRIPT)
      await startServerWithSchema(
        minutesApp({ name: 'minutes-video-mp4-app', then: [WRITE_TRANSCRIPT_STEP] }),
        { env: ai.getSpeechEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: Monday's client call is filed as the MP4 the video-call app recorded
      const video = readAudioFixture(VIDEO_CALLS.mp4.fixture)
      await fileVideoCall(request, VIDEO_CALLS.mp4, 'appel-dupont.mp4')

      // THEN: the run completes, and the transcript is on the record
      expect(await settledRunStatuses(executeQuery, 1)).toEqual(['completed'])
      const records = await request.get('/api/tables/comptes_rendus/records')
      expect(JSON.stringify(await records.json())).toContain(MEETING_TRANSCRIPT)

      // AND: the speech endpoint received the AUDIO, not the video — an `.m4a`
      // named after the call, announced as audio/mp4, a fraction of the MP4's
      // size. Sending the whole MP4 under an audio name would pass the name
      // and type checks and fail this one.
      const file = await sentFileNamed(ai, 'appel-dupont.m4a')
      expect(file?.type).toBe('audio/mp4')
      expect(file?.size).toBeGreaterThan(0)
      expect(file?.size).toBeLessThan(video.length / 3)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-TRANSCRIBE-013: a QuickTime, a WebM and a Matroska video are each transcribed from their audio track: the .mov reaches the speech endpoint as an audio/mp4 .m4a, the WebM and the .mkv as an audio/webm .webm, each smaller than its video',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai, executeQuery }) => {
      // GIVEN: the minutes app with a configured speech endpoint
      await ai.seedTranscription(MEETING_TRANSCRIPT)
      await startServerWithSchema(minutesApp({ name: 'minutes-video-containers-app' }), {
        env: ai.getSpeechEnv(),
      })
      await createAuthenticatedAdmin()

      // WHEN: three calls are filed, one at a time — recorded on a Mac, in a
      // browser and by a screen recorder
      await fileVideoCall(request, VIDEO_CALLS.mov, 'appel-mac.mov')
      expect(await settledRunStatuses(executeQuery, 1)).toEqual(['completed'])
      await fileVideoCall(request, VIDEO_CALLS.webm, 'appel-navigateur.webm')
      expect(await settledRunStatuses(executeQuery, 2)).toEqual(['completed', 'completed'])
      await fileVideoCall(request, VIDEO_CALLS.mkv, 'appel-ecran.mkv')
      expect(await settledRunStatuses(executeQuery, 3)).toEqual([
        'completed',
        'completed',
        'completed',
      ])

      // THEN: each reached the speech endpoint as audio, in the container its
      // codec belongs to, and each is a fraction of the video it came from
      const sent = [
        { name: 'appel-mac.m4a', type: 'audio/mp4', video: VIDEO_CALLS.mov },
        { name: 'appel-navigateur.webm', type: 'audio/webm', video: VIDEO_CALLS.webm },
        { name: 'appel-ecran.webm', type: 'audio/webm', video: VIDEO_CALLS.mkv },
      ]
      for (const expected of sent) {
        const file = await sentFileNamed(ai, expected.name)
        expect(file?.type).toBe(expected.type)
        expect(file?.size).toBeLessThan(readAudioFixture(expected.video.fixture).length / 3)
      }
      expect(await ai.getTranscriptionRequests()).toHaveLength(3)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-TRANSCRIBE-014: STT_MAX_FILE_BYTES applies to the audio extracted from a video, not to the video: a video larger than the limit whose audio track fits under it is transcribed',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai, executeQuery }) => {
      // GIVEN: a 30 KB speech limit — below the 74 KB MP4, above its ~11 KB of
      // AAC. Checking the video's size would refuse the call; checking its
      // audio admits it.
      const limit = 30_000
      expect(readAudioFixture(VIDEO_CALLS.mp4.fixture).length).toBeGreaterThan(limit)
      await ai.seedTranscription(MEETING_TRANSCRIPT)
      await startServerWithSchema(minutesApp({ name: 'minutes-video-limit-app' }), {
        env: { ...ai.getSpeechEnv(), STT_MAX_FILE_BYTES: String(limit) },
      })
      await createAuthenticatedAdmin()

      // WHEN: the MP4 of the call is filed
      await fileVideoCall(request, VIDEO_CALLS.mp4, 'appel-long.mp4')

      // THEN: it is transcribed, from audio that fits under the limit
      expect(await settledRunStatuses(executeQuery, 1)).toEqual(['completed'])
      const file = await sentFileNamed(ai, 'appel-long.m4a')
      expect(file?.size).toBeLessThan(limit)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-TRANSCRIBE-015: a video whose extracted audio is larger than STT_MAX_FILE_BYTES fails the step with an error naming the limit, and nothing is sent to the speech endpoint',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai, executeQuery }) => {
      // GIVEN: a 5 KB speech limit, under the ~11 KB of AAC the call carries
      const limit = 5000
      await ai.seedTranscription(MEETING_TRANSCRIPT)
      await startServerWithSchema(minutesApp({ name: 'minutes-video-audio-limit-app' }), {
        env: { ...ai.getSpeechEnv(), STT_MAX_FILE_BYTES: String(limit) },
      })
      await createAuthenticatedAdmin()

      // GIVEN: the MP4 of the call is stored; it is 74 KB, its audio ~11 KB.
      // Both are over the limit, so what tells the two checks apart is WHICH
      // size the refusal measured: the audio's, never the video's.
      const video = readAudioFixture(VIDEO_CALLS.mp4.fixture)
      const key = await uploadFile(request, {
        name: 'appel-court.mp4',
        mimeType: VIDEO_CALLS.mp4.mimeType,
        buffer: video,
      })

      // WHEN: the call is filed with that recording
      const created = await request.post('/api/tables/comptes_rendus/records', {
        data: { fields: { titre: 'Appel client court', enregistrement: key } },
      })
      expect(created.status()).toBe(201)

      // THEN: the run fails, naming the limit the operator set
      expect(await settledRunStatuses(executeQuery, 1)).toEqual(['failed'])
      const run = await getLatestRunByName(executeQuery, 'transcrire-compte-rendu')
      const [step] = await findRunSteps(executeQuery, run.id)
      expect(JSON.stringify(step?.error)).toMatch(/STT_MAX_FILE_BYTES/)
      expect(JSON.stringify(step?.error)).toContain(String(limit))
      // …and it measured the extracted audio: the video's own byte count,
      // which a check on the video would report, appears nowhere in it
      expect(JSON.stringify(step?.error)).not.toContain(String(video.length))

      // AND: the speech endpoint never saw the call
      expect(await ai.getTranscriptionRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-TRANSCRIBE-016: under a retry policy, a video with no audio track and a video whose audio codec cannot be extracted each fail the step at once with an error saying why: the run ends failed, not exhausted, and nothing is sent',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai, executeQuery }) => {
      // GIVEN: the minutes app, its transcribe step allowed three attempts
      await ai.seedTranscription(MEETING_TRANSCRIPT)
      await startServerWithSchema(
        minutesApp({ name: 'minutes-video-refusal-app', retry: { maxAttempts: 3 } }),
        { env: ai.getSpeechEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: a screen capture recorded with the microphone off is filed
      await fileVideoCall(request, VIDEO_CALLS.silent, 'ecran-sans-son.mp4')

      // THEN: the run ends failed — not exhausted: another attempt would find
      // the same silence — and the error says the video holds no audio track
      expect(await settledRunStatuses(executeQuery, 1)).toEqual(['failed'])
      const silentRun = await getLatestRunByName(executeQuery, 'transcrire-compte-rendu')
      const [silentStep] = await findRunSteps(executeQuery, silentRun.id)
      expect(JSON.stringify(silentStep?.error)).toMatch(/no audio track/i)

      // WHEN: a Matroska capture whose sound is raw PCM is filed
      await fileVideoCall(request, VIDEO_CALLS.pcm, 'ecran-pcm.mkv')

      // THEN: it fails at once too, naming the codec no audio container carries
      expect(await settledRunStatuses(executeQuery, 2)).toEqual(['failed', 'failed'])
      const pcmRun = await getLatestRunByName(executeQuery, 'transcrire-compte-rendu')
      const [pcmStep] = await findRunSteps(executeQuery, pcmRun.id)
      expect(JSON.stringify(pcmStep?.error)).toContain('A_PCM/INT/LIT')

      // AND: the speech endpoint saw neither file
      expect(await ai.getTranscriptionRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-TRANSCRIBE-017: a video whose catalogued size is above the 100 MiB file-read limit fails the step with an error naming that limit before it is downloaded, and nothing is sent to the speech endpoint',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai, executeQuery }) => {
      // GIVEN: the MP4 of the call is stored, and its catalog row claims 2 GB —
      // the stand-in for a long recording. For a video the catalogue is read
      // against the file-read limit, not against STT_MAX_FILE_BYTES: the
      // speech limit is the audio's, measured after extraction.
      await ai.seedTranscription(MEETING_TRANSCRIPT)
      // The speech limit is raised to 4 GB so that only the read limit can
      // refuse the call: today's default speech limit is also 100 MiB, and a
      // refusal from it would satisfy the assertion by accident.
      await startServerWithSchema(minutesApp({ name: 'minutes-video-read-limit-app' }), {
        env: { ...ai.getSpeechEnv(), STT_MAX_FILE_BYTES: '4000000000' },
      })
      await createAuthenticatedAdmin()
      const key = await uploadFile(request, {
        name: 'appel-deux-heures.mp4',
        mimeType: VIDEO_CALLS.mp4.mimeType,
        buffer: readAudioFixture(VIDEO_CALLS.mp4.fixture),
      })
      await setCatalogSize(executeQuery, 'postgres', key, 2_000_000_000)

      // WHEN: the call is filed with that recording
      const created = await request.post('/api/tables/comptes_rendus/records', {
        data: { fields: { titre: 'Séminaire de deux heures', enregistrement: key } },
      })
      expect(created.status()).toBe(201)

      // THEN: the run fails from the catalogued size, naming the read limit —
      // a step that downloaded first would find 74 KB and transcribe them
      expect(await settledRunStatuses(executeQuery, 1)).toEqual(['failed'])
      const run = await getLatestRunByName(executeQuery, 'transcrire-compte-rendu')
      const [step] = await findRunSteps(executeQuery, run.id)
      expect(JSON.stringify(step?.error)).toMatch(/100 MiB|104857600|104 857 600|104,857,600/)
      expect(JSON.stringify(step?.error)).not.toMatch(/STT_MAX_FILE_BYTES/)

      // AND: nothing reached the speech endpoint
      expect(await ai.getTranscriptionRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-TRANSCRIBE-018: a run someone started by hand transcribes a video stored in a bucket no field stores into from its audio track, and a video there with no audio track fails with Resource not found, word for word as a key nothing holds; nothing is sent for either refusal',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      ai,
    }) => {
      // GIVEN: the minutes app with a dictation bucket no field stores into, a
      // tool any member may start to transcribe the dictation at the key she
      // types, the MP4 of a call and a silent screen capture stored there
      await ai.seedTranscription(MEETING_TRANSCRIPT)
      await startServerWithSchema(
        {
          ...minutesApp({ name: 'minutes-video-by-hand-app' }),
          buckets: [{ name: 'dictation' }],
          automations: [
            handTranscribe('transcribe-dictation', {
              source: '{{trigger.data.key}}',
              bucket: 'dictation',
            }),
          ],
        } as AppEncoded,
        { env: ai.getSpeechEnv() }
      )
      await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
      const store = async (
        call: { readonly fixture: string; readonly mimeType: string },
        name: string
      ) => {
        const upload = await request.post('/api/buckets/dictation/files', {
          multipart: {
            file: { name, mimeType: call.mimeType, buffer: readAudioFixture(call.fixture) },
          },
        })
        expect(upload.status()).toBe(201)
        return ((await upload.json()) as { key: string }).key
      }
      const callKey = await store(VIDEO_CALLS.mp4, 'dictee-video.mp4')
      const silentKey = await store(VIDEO_CALLS.silent, 'ecran-muet.mp4')
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })
      const start = async (key: string) => {
        const response = await request.post('/api/automations/transcribe-dictation/trigger', {
          data: { key },
        })
        expect(response.status()).toBe(200)
        return (await response.json()) as { status: string; error?: string; output?: unknown }
      }

      // WHEN: she transcribes the silent capture, and a key nothing holds
      const silent = await start(silentKey)
      const missing = await start('dictee-inexistante.mp4')

      // THEN: both fail with Resource not found, word for word alike — the
      // starter learns nothing about what the stored file holds
      expect({ status: silent.status, error: silent.error }).toEqual({
        status: 'failed',
        error: 'Resource not found',
      })
      expect({ status: missing.status, error: missing.error, output: missing.output }).toEqual({
        status: silent.status,
        error: silent.error,
        output: silent.output,
      })
      expect(await ai.getTranscriptionRequests()).toHaveLength(0)

      // WHEN (control): she transcribes the call's video
      const call = await start(callKey)

      // THEN (control): the transcript comes back, from the call's audio
      expect(call.status).toBe('completed')
      expect(JSON.stringify(call.output)).toContain('devis Dupont')
      const file = await sentFileNamed(ai, 'dictee-video.m4a')
      expect(file?.type).toBe('audio/mp4')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-ACTION-AI-TRANSCRIBE-019: a file filed as a video whose container cannot be read fails the step at once with an error saying so, and nothing is sent to the speech endpoint',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai, executeQuery }) => {
      // GIVEN: the minutes app, its transcribe step allowed three attempts
      await ai.seedTranscription(MEETING_TRANSCRIPT)
      await startServerWithSchema(
        minutesApp({
          name: 'minutes-unreadable-video-app',
          retry: { maxAttempts: 3 },
        }),
        { env: ai.getSpeechEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: a client call whose upload was cut off is filed — the first 4 KiB
      // of the MP4, its header present and its index missing — and then a file
      // a phone saved as a Matroska video whose bytes are no container at all
      const truncated = readAudioFixture(VIDEO_CALLS.mp4.fixture).subarray(0, 4096)
      for (const filed of [
        { name: 'appel-coupe.mp4', mimeType: 'video/mp4', buffer: truncated },
        {
          name: 'appel-illisible.mkv',
          mimeType: 'video/x-matroska',
          buffer: Buffer.from(
            'Ceci n’est pas une vidéo : enregistrement corrompu du lundi.\n'.repeat(64)
          ),
        },
      ]) {
        const key = await uploadFile(request, filed)
        const created = await request.post('/api/tables/comptes_rendus/records', {
          data: { fields: { titre: `Appel client — ${filed.name}`, enregistrement: key } },
        })
        expect(created.status()).toBe(201)
      }

      // THEN: both runs end failed — not exhausted: another attempt would read
      // the same bytes — and each error says the video could not be read
      expect(await settledRunStatuses(executeQuery, 2)).toEqual(['failed', 'failed'])
      const runs = await findAutomationRunsByName(executeQuery, 'transcrire-compte-rendu')
      for (const run of runs) {
        const [step] = await findRunSteps(executeQuery, run.id)
        expect(step?.actionName).toBe('transcrire')
        expect(JSON.stringify(step?.error)).toMatch(/could not be read|cannot be read|unreadable/i)
      }

      // AND: the speech endpoint received neither file, whole or in part
      expect(await ai.getTranscriptionRequests()).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-TRANSCRIBE-020: a Matroska video carrying AAC, as a screen recorder writes it, is transcribed from its audio track: the speech endpoint receives one .m4a announced as audio/mp4, smaller than the video, and the transcript is written onto the record',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, ai, executeQuery }) => {
      // GIVEN: the minutes app writing the transcript back onto the record
      await ai.seedTranscription(MEETING_TRANSCRIPT)
      await startServerWithSchema(
        minutesApp({ name: 'minutes-video-mkv-aac-app', then: [WRITE_TRANSCRIPT_STEP] }),
        { env: ai.getSpeechEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: Monday's call is filed as the `.mkv` the screen recorder wrote by
      // default — H.264 picture, AAC sound
      const video = readAudioFixture(VIDEO_CALLS.mkvAac.fixture)
      await fileVideoCall(request, VIDEO_CALLS.mkvAac, 'appel-obs.mkv')

      // THEN: the run completes — the video is not refused for its codec — and
      // the transcript is on the record
      expect(await settledRunStatuses(executeQuery, 1)).toEqual(['completed'])
      const records = await request.get('/api/tables/comptes_rendus/records')
      expect(JSON.stringify(await records.json())).toContain(MEETING_TRANSCRIPT)

      // AND: the speech endpoint received the AUDIO as an MP4 audio file — the
      // container AAC belongs to, never a `.webm`, which cannot carry AAC —
      // named after the call and a fraction of the video's size
      const file = await sentFileNamed(ai, 'appel-obs.m4a')
      expect(file?.type).toBe('audio/mp4')
      expect(file?.size).toBeGreaterThan(0)
      expect(file?.size).toBeLessThan(video.length / 3)
      expect(await ai.getTranscriptionRequests()).toHaveLength(1)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-TRANSCRIBE-021: a transcribe step that names a `model` is refused at startup, the message naming STT_MODEL, and the same step without it starts',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, ai }) => {
      // GIVEN: the minutes app, whose transcribe step still asks for an exact model
      // WHEN: the server starts
      // THEN: it is refused, saying the key has been removed and that the speech
      // model is the operator's STT_MODEL
      await expect(
        startServerWithSchema(
          minutesApp({
            name: 'minutes-model-app',
            transcribe: { language: 'fr', model: 'whisper-large-v3' },
          }),
          { env: ai.getSpeechEnv({ model: 'whisper-large-v3' }) }
        )
      ).rejects.toThrow(/`model` has been removed from AI step `props`[\s\S]*`STT_MODEL`/)

      // AND: the same step choosing only its language starts
      await startServerWithSchema(
        minutesApp({ name: 'minutes-model-app', transcribe: { language: 'fr' } }),
        { env: ai.getSpeechEnv({ model: 'whisper-large-v3' }), freshDatabase: true }
      )
    }
  )

  test(
    'APP-AUTOMATION-ACTION-AI-TRANSCRIBE-REGRESSION: a recording attached to a record ends up transcribed on that record',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      ai,
      executeQuery,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: The minutes app with language and vocabulary hints, writing the text back
      test.setTimeout(180_000)

      await ai.seedTranscription(MEETING_TRANSCRIPT)
      await startServerWithSchema(
        minutesApp({
          name: 'minutes-regression-app',
          transcribe: { language: 'fr', prompt: 'Dupont, cabinet Martin, SIRET, devis' },
          then: [WRITE_TRANSCRIPT_STEP],
        }),
        { env: ai.getSpeechEnv({ model: 'whisper-large-v3' }) }
      )
      await createAuthenticatedAdmin()
      const id = await createMinutesWithRecording(request)
      await expect
        .poll(
          async () =>
            (await findAutomationRunsByName(executeQuery, 'transcrire-compte-rendu'))[0]?.status
        )
        .toBe('completed')

      await test.step('APP-AUTOMATION-ACTION-AI-TRANSCRIBE-001: the step output carries text, language, duration and model', async () => {
        const run = await getLatestRunByName(executeQuery, 'transcrire-compte-rendu')
        const [step] = await findRunSteps(executeQuery, run.id)
        expect(step?.output).toMatchObject({
          text: MEETING_TRANSCRIPT,
          language: 'fr',
          durationSeconds: MEETING_RECORDING_SECONDS,
          model: 'whisper-large-v3',
        })
      })

      await test.step('APP-AUTOMATION-ACTION-AI-TRANSCRIBE-002: the transcript is written onto the record', async () => {
        const read = await request.get(`/api/tables/comptes_rendus/records/${id}`)
        const record = (await read.json()) as { fields: Record<string, unknown> }
        expect(record.fields.transcription).toBe(MEETING_TRANSCRIPT)
      })

      await test.step('APP-AUTOMATION-ACTION-AI-TRANSCRIBE-003: language and prompt reach the endpoint', async () => {
        const sent = await ai.getTranscriptionRequests()
        expect(sent).toHaveLength(1)
        expect(sent[0]?.body.language).toBe('fr')
        expect(sent[0]?.body.prompt).toBe('Dupont, cabinet Martin, SIRET, devis')
      })

      await test.step('APP-AUTOMATION-ACTION-AI-TRANSCRIBE-004: a non-audio attachment is refused before any request', async () => {
        const key = await uploadFile(request, {
          name: 'ordre-du-jour.pdf',
          mimeType: 'application/pdf',
          buffer: Buffer.from('%PDF-1.4\n% Ordre du jour - réunion commerciale du lundi\n'),
        })
        await request.post('/api/tables/comptes_rendus/records', {
          data: { fields: { titre: 'Ordre du jour seul', enregistrement: key } },
        })
        await expect
          .poll(
            async () =>
              (await findAutomationRunsByName(executeQuery, 'transcrire-compte-rendu'))[0]?.status
          )
          .toBe('failed')
        const run = await getLatestRunByName(executeQuery, 'transcrire-compte-rendu')
        const [step] = await findRunSteps(executeQuery, run.id)
        expect(JSON.stringify(step?.error)).toMatch(/application\/pdf/)
        // Still the single request from the first record: the PDF never left Sovrium
        expect(await ai.getTranscriptionRequests()).toHaveLength(1)
      })

      await test.step('APP-AUTOMATION-ACTION-AI-TRANSCRIBE-012: an MP4 video is transcribed from its audio, sent as a smaller audio/mp4 .m4a', async () => {
        const video = readAudioFixture(VIDEO_CALLS.mp4.fixture)
        await fileVideoCall(request, VIDEO_CALLS.mp4, 'appel-dupont.mp4')
        expect(await settledRunStatuses(executeQuery, 3)).toEqual([
          'completed',
          'completed',
          'failed',
        ])
        const file = await sentFileNamed(ai, 'appel-dupont.m4a')
        expect(file?.type).toBe('audio/mp4')
        expect(file?.size).toBeLessThan(video.length / 3)
      })

      await test.step('APP-AUTOMATION-ACTION-AI-TRANSCRIBE-013: a .mov, a WebM and an .mkv are each sent as their audio track', async () => {
        await fileVideoCall(request, VIDEO_CALLS.mov, 'appel-mac.mov')
        expect(await settledRunStatuses(executeQuery, 4)).toEqual([
          'completed',
          'completed',
          'completed',
          'failed',
        ])
        await fileVideoCall(request, VIDEO_CALLS.webm, 'appel-navigateur.webm')
        expect(await settledRunStatuses(executeQuery, 5)).toEqual([
          'completed',
          'completed',
          'completed',
          'completed',
          'failed',
        ])
        await fileVideoCall(request, VIDEO_CALLS.mkv, 'appel-ecran.mkv')
        expect(await settledRunStatuses(executeQuery, 6)).toEqual([
          'completed',
          'completed',
          'completed',
          'completed',
          'completed',
          'failed',
        ])
        expect((await sentFileNamed(ai, 'appel-mac.m4a'))?.type).toBe('audio/mp4')
        expect((await sentFileNamed(ai, 'appel-navigateur.webm'))?.type).toBe('audio/webm')
        expect((await sentFileNamed(ai, 'appel-ecran.webm'))?.type).toBe('audio/webm')
      })

      await test.step('APP-AUTOMATION-ACTION-AI-TRANSCRIBE-020: an .mkv carrying AAC is sent as a smaller audio/mp4 .m4a', async () => {
        const video = readAudioFixture(VIDEO_CALLS.mkvAac.fixture)
        await fileVideoCall(request, VIDEO_CALLS.mkvAac, 'appel-obs.mkv')
        expect(await settledRunStatuses(executeQuery, 7)).toEqual([
          'completed',
          'completed',
          'completed',
          'completed',
          'completed',
          'completed',
          'failed',
        ])
        const file = await sentFileNamed(ai, 'appel-obs.m4a')
        expect(file?.type).toBe('audio/mp4')
        expect(file?.size).toBeLessThan(video.length / 3)
      })

      await test.step('APP-AUTOMATION-ACTION-AI-TRANSCRIBE-005: a slow endpoint times out — needs its own boot', async () => {
        // Covered in @spec test: it needs STT_TIMEOUT_MS=1000 and a delayed
        // endpoint, which would time out every other step of this workflow.
      })

      // ── Story 2: APP-AUTOMATION-ACTION-AI-TRANSCRIBE-REGRESSION-2
      {
        await test.step('APP-AUTOMATION-ACTION-AI-TRANSCRIBE-REGRESSION-2: an oversized recording is refused from its catalogued size, before download', async () => {
          await ai.reset()

          await ai.seedTranscription(MEETING_TRANSCRIPT)
          await startServerWithSchema(minutesApp({ name: 'minutes-size-regression-app' }), {
            freshDatabase: true,
            env: { ...ai.getSpeechEnv(), STT_MAX_FILE_BYTES: String(SPEECH_SIZE_LIMIT) },
          })
          await createAuthenticatedAdmin()
        })

        await test.step('APP-AUTOMATION-ACTION-AI-TRANSCRIBE-006: the catalogued size is checked before download', async () => {
          const key = await uploadFile(request, {
            name: MEETING_RECORDING,
            mimeType: 'audio/wav',
            buffer: readAudioFixture(MEETING_RECORDING),
          })
          await setCatalogSize(executeQuery, 'postgres', key, CATALOGUED_OVERSIZE)
          await request.post('/api/tables/comptes_rendus/records', {
            data: { fields: { titre: 'Réunion commerciale du lundi', enregistrement: key } },
          })
          await expect
            .poll(
              async () =>
                (await findAutomationRunsByName(executeQuery, 'transcrire-compte-rendu'))[0]?.status
            )
            .toBe('failed')
          const run = await getLatestRunByName(executeQuery, 'transcrire-compte-rendu')
          const [step] = await findRunSteps(executeQuery, run.id)
          expect(JSON.stringify(step?.error)).toMatch(/STT_MAX_FILE_BYTES/)
          expect(await ai.getTranscriptionRequests()).toHaveLength(0)
        })
      }

      // ── The speech limit of a video is its audio's (DEC-698): one boot per limit
      await test.step('APP-AUTOMATION-ACTION-AI-TRANSCRIBE-014: a video above STT_MAX_FILE_BYTES whose audio fits under it is transcribed', async () => {
        await ai.reset()
        await ai.seedTranscription(MEETING_TRANSCRIPT)
        await startServerWithSchema(minutesApp({ name: 'minutes-video-limit-regression-app' }), {
          freshDatabase: true,
          env: { ...ai.getSpeechEnv(), STT_MAX_FILE_BYTES: '30000' },
        })
        await createAuthenticatedAdmin()
        await fileVideoCall(request, VIDEO_CALLS.mp4, 'appel-long.mp4')
        expect(await settledRunStatuses(executeQuery, 1)).toEqual(['completed'])
        expect((await sentFileNamed(ai, 'appel-long.m4a'))?.size).toBeLessThan(30_000)
      })

      await test.step('APP-AUTOMATION-ACTION-AI-TRANSCRIBE-015: a video whose audio is above STT_MAX_FILE_BYTES is refused on its audio size', async () => {
        await ai.reset()
        await ai.seedTranscription(MEETING_TRANSCRIPT)
        await startServerWithSchema(
          minutesApp({ name: 'minutes-video-audio-limit-regression-app' }),
          {
            freshDatabase: true,
            env: { ...ai.getSpeechEnv(), STT_MAX_FILE_BYTES: '5000' },
          }
        )
        await createAuthenticatedAdmin()
        const video = readAudioFixture(VIDEO_CALLS.mp4.fixture)
        await fileVideoCall(request, VIDEO_CALLS.mp4, 'appel-court.mp4')
        expect(await settledRunStatuses(executeQuery, 1)).toEqual(['failed'])
        const run = await getLatestRunByName(executeQuery, 'transcrire-compte-rendu')
        const [step] = await findRunSteps(executeQuery, run.id)
        expect(JSON.stringify(step?.error)).toMatch(/STT_MAX_FILE_BYTES/)
        expect(JSON.stringify(step?.error)).not.toContain(String(video.length))
        expect(await ai.getTranscriptionRequests()).toHaveLength(0)
      })

      await test.step('APP-AUTOMATION-ACTION-AI-TRANSCRIBE-017: a video catalogued above 100 MiB is refused on the read limit before download', async () => {
        await ai.reset()
        await ai.seedTranscription(MEETING_TRANSCRIPT)
        await startServerWithSchema(
          minutesApp({ name: 'minutes-video-read-limit-regression-app' }),
          {
            freshDatabase: true,
            env: { ...ai.getSpeechEnv(), STT_MAX_FILE_BYTES: '4000000000' },
          }
        )
        await createAuthenticatedAdmin()
        const key = await uploadFile(request, {
          name: 'appel-deux-heures.mp4',
          mimeType: VIDEO_CALLS.mp4.mimeType,
          buffer: readAudioFixture(VIDEO_CALLS.mp4.fixture),
        })
        await setCatalogSize(executeQuery, 'postgres', key, 2_000_000_000)
        await request.post('/api/tables/comptes_rendus/records', {
          data: { fields: { titre: 'Séminaire de deux heures', enregistrement: key } },
        })
        expect(await settledRunStatuses(executeQuery, 1)).toEqual(['failed'])
        const run = await getLatestRunByName(executeQuery, 'transcrire-compte-rendu')
        const [step] = await findRunSteps(executeQuery, run.id)
        expect(JSON.stringify(step?.error)).toMatch(/100 MiB/)
        expect(JSON.stringify(step?.error)).not.toMatch(/STT_MAX_FILE_BYTES/)
        expect(await ai.getTranscriptionRequests()).toHaveLength(0)
      })

      // ── Story 3: APP-AUTOMATION-ACTION-AI-TRANSCRIBE-REGRESSION-3
      /**
       * A THIRD regression, kept apart so the speech request naming its file
       * after the audio type (007) replays on its own boot.
       */
      {
        await test.step('APP-AUTOMATION-ACTION-AI-TRANSCRIBE-REGRESSION-3: a browser recording is sent to the speech endpoint under a name its engine accepts', async () => {
          await ai.reset()

          await ai.seedTranscription(MEETING_TRANSCRIPT)
          await startServerWithSchema(
            minutesApp({ name: 'minutes-recording-name-regression-app' }),
            {
              freshDatabase: true,
              env: ai.getSpeechEnv({ provider: 'openai-compatible' }),
            }
          )
          await createAuthenticatedAdmin()
        })

        await test.step('APP-AUTOMATION-ACTION-AI-TRANSCRIBE-007: a .weba recording is sent as .webm and stays stored as .weba', async () => {
          const key = await uploadFile(request, {
            name: BROWSER_RECORDING_NAME,
            mimeType: 'audio/webm',
            buffer: readAudioFixture(MEETING_RECORDING),
          })
          await request.post('/api/tables/comptes_rendus/records', {
            data: { fields: { titre: 'Réunion commerciale du lundi', enregistrement: key } },
          })
          await expect
            .poll(
              async () =>
                (await findAutomationRunsByName(executeQuery, 'transcrire-compte-rendu'))[0]?.status
            )
            .toBe('completed')
          const sent = await ai.getTranscriptionRequests()
          const file = sent[0]?.body.file as { name?: string } | undefined
          expect(file?.name).toBe('recording-1790000000000.webm')
          expect(key).toMatch(/\.weba$/)
        })
      }

      // ── Story 4: APP-AUTOMATION-ACTION-AI-TRANSCRIBE-REGRESSION-4
      /**
       * A FOURTH regression: which speech failures spend the retry budget. One
       * boot, three filings — a refused upload, a PDF, then an unavailable
       * endpoint — with the speech mock re-seeded between them.
       */
      {
        const latestStatus = async () =>
          (await findAutomationRunsByName(executeQuery, 'transcrire-compte-rendu'))[0]?.status

        await test.step('APP-AUTOMATION-ACTION-AI-TRANSCRIBE-REGRESSION-4: a transcribe step retries an unavailable endpoint and fails at once on a refusal', async () => {
          await ai.reset()

          await ai.seedTranscriptionError(400, 'Invalid file format')
          await startServerWithSchema(
            minutesApp({
              name: 'minutes-retry-regression-app',
              retry: { maxAttempts: 3 },
            }),
            { freshDatabase: true, env: ai.getSpeechEnv() }
          )
          await createAuthenticatedAdmin()
        })

        await test.step('APP-AUTOMATION-ACTION-AI-TRANSCRIBE-008: a 400 is sent once and the run ends failed', async () => {
          await createMinutesWithRecording(request)
          await expect.poll(latestStatus, { timeout: 15_000 }).toBe('failed')
          expect(await ai.getTranscriptionRequests()).toHaveLength(1)
        })

        await test.step('APP-AUTOMATION-ACTION-AI-TRANSCRIBE-010: a PDF attachment ends failed without a retry', async () => {
          const key = await uploadFile(request, {
            name: 'ordre-du-jour.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from('%PDF-1.4\n% Ordre du jour - réunion commerciale du lundi\n'),
          })
          await request.post('/api/tables/comptes_rendus/records', {
            data: { fields: { titre: 'Ordre du jour du lundi', enregistrement: key } },
          })
          await expect.poll(latestStatus, { timeout: 15_000 }).toBe('failed')
          expect(await ai.getTranscriptionRequests()).toHaveLength(1)
        })

        await test.step('APP-AUTOMATION-ACTION-AI-TRANSCRIBE-009: a 503 is retried to the budget and the run ends exhausted', async () => {
          await ai.seedTranscriptionError(503, 'Service Unavailable')
          await createMinutesWithRecording(request)
          await expect.poll(latestStatus, { timeout: 15_000 }).toBe('exhausted')
          expect(await ai.getTranscriptionRequests()).toHaveLength(4)
        })

        await test.step('APP-AUTOMATION-ACTION-AI-TRANSCRIBE-016: a silent video and a PCM video fail at once, naming why, and nothing is sent', async () => {
          await fileVideoCall(request, VIDEO_CALLS.silent, 'ecran-sans-son.mp4')
          expect(await settledRunStatuses(executeQuery, 4)).toEqual([
            'exhausted',
            'failed',
            'failed',
            'failed',
          ])
          const silentRun = await getLatestRunByName(executeQuery, 'transcrire-compte-rendu')
          const [silentStep] = await findRunSteps(executeQuery, silentRun.id)
          expect(JSON.stringify(silentStep?.error)).toMatch(/no audio track/i)
          await fileVideoCall(request, VIDEO_CALLS.pcm, 'ecran-pcm.mkv')
          expect(await settledRunStatuses(executeQuery, 5)).toEqual([
            'exhausted',
            'failed',
            'failed',
            'failed',
            'failed',
          ])
          const pcmRun = await getLatestRunByName(executeQuery, 'transcrire-compte-rendu')
          const [pcmStep] = await findRunSteps(executeQuery, pcmRun.id)
          expect(JSON.stringify(pcmStep?.error)).toContain('A_PCM/INT/LIT')
          expect(await ai.getTranscriptionRequests()).toHaveLength(4)
        })

        await test.step('APP-AUTOMATION-ACTION-AI-TRANSCRIBE-019: a cut-off MP4 and an unreadable .mkv fail at once, saying they could not be read, and nothing is sent', async () => {
          const truncated = readAudioFixture(VIDEO_CALLS.mp4.fixture).subarray(0, 4096)
          const unreadable = [
            { name: 'appel-coupe.mp4', mimeType: 'video/mp4', buffer: truncated },
            {
              name: 'appel-illisible.mkv',
              mimeType: 'video/x-matroska',
              buffer: Buffer.from(
                'Ceci n’est pas une vidéo : enregistrement corrompu du lundi.\n'.repeat(64)
              ),
            },
          ]
          for (const [index, filed] of unreadable.entries()) {
            const key = await uploadFile(request, filed)
            const created = await request.post('/api/tables/comptes_rendus/records', {
              data: { fields: { titre: `Appel client — ${filed.name}`, enregistrement: key } },
            })
            expect(created.status()).toBe(201)
            expect(await settledRunStatuses(executeQuery, 6 + index)).toEqual([
              'exhausted',
              ...Array.from({ length: 5 + index }, () => 'failed'),
            ])
            const run = await getLatestRunByName(executeQuery, 'transcrire-compte-rendu')
            const [step] = await findRunSteps(executeQuery, run.id)
            expect(JSON.stringify(step?.error)).toMatch(/could not be read/i)
          }
          expect(await ai.getTranscriptionRequests()).toHaveLength(4)
        })
      }

      await test.step('APP-AUTOMATION-ACTION-AI-TRANSCRIBE-011: A run someone started by hand transcribes no file a table field stores, named by key, and a key nothing holds or a file that is not audio fails alike, with nothing sent', async () => {
        await ai.reset()
        // GIVEN: the minutes app, whose recordings are attached to minutes
        // records, a dictation bucket no field stores into, and two tools any
        // member may start by hand: one transcribes the stored file at the key she
        // types, one the dictation at the key she types
        await ai.seedTranscription(MEETING_TRANSCRIPT)
        await startServerWithSchema(
          {
            ...minutesApp({ name: 'minutes-by-hand-app' }),
            buckets: [{ name: 'dictation' }],
            automations: [
              handTranscribe('transcribe-by-key', { source: '{{trigger.data.key}}' }),
              handTranscribe('transcribe-dictation', {
                source: '{{trigger.data.key}}',
                bucket: 'dictation',
              }),
            ],
          } as AppEncoded,
          { freshDatabase: true, env: ai.getSpeechEnv() }
        )
        await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
        const recordingKey = await uploadFile(request, {
          name: MEETING_RECORDING,
          mimeType: 'audio/wav',
          buffer: readAudioFixture(MEETING_RECORDING),
        })
        await request.post('/api/tables/comptes_rendus/records', {
          data: { fields: { titre: 'Réunion commerciale du lundi', enregistrement: recordingKey } },
        })
        const agendaKey = await uploadFile(request, {
          name: 'ordre-du-jour.pdf',
          mimeType: 'application/pdf',
          buffer: Buffer.from('%PDF-1.4\n% Ordre du jour - réunion commerciale du lundi\n'),
        })
        await request.post('/api/tables/comptes_rendus/records', {
          data: { fields: { titre: 'Ordre du jour', enregistrement: agendaKey } },
        })
        const dictation = await request.post('/api/buckets/dictation/files', {
          multipart: {
            file: {
              name: MEETING_RECORDING,
              mimeType: 'audio/wav',
              buffer: readAudioFixture(MEETING_RECORDING),
            },
          },
        })
        expect(dictation.status()).toBe(201)
        const dictationKey = ((await dictation.json()) as { key: string }).key
        await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })
        const start = async (automation: string, key: string) => {
          const response = await request.post(`/api/automations/${automation}/trigger`, {
            data: { key },
          })
          expect(response.status()).toBe(200)
          return (await response.json()) as { status: string; error?: string; output?: unknown }
        }

        // WHEN: she transcribes, by key, Monday's recording, the agenda PDF, and a key nothing holds
        const recording = await start('transcribe-by-key', recordingKey)
        const agenda = await start('transcribe-by-key', agendaKey)
        const missing = await start('transcribe-by-key', 'reunion-inexistante.wav')

        // THEN: the three runs fail with Resource not found, word for word alike
        expect({ status: recording.status, error: recording.error }).toEqual({
          status: 'failed',
          error: 'Resource not found',
        })
        for (const run of [agenda, missing]) {
          expect({ status: run.status, error: run.error, output: run.output }).toEqual({
            status: recording.status,
            error: recording.error,
            output: recording.output,
          })
        }
        expect(JSON.stringify(recording)).not.toContain('devis Dupont')

        // AND: nothing reached the speech endpoint
        expect(await ai.getTranscriptionRequests()).toHaveLength(0)

        // WHEN (control): she transcribes the dictation, in a bucket no field stores into
        const dictated = await start('transcribe-dictation', dictationKey)

        // THEN (control): the transcript comes back
        expect(dictated.status).toBe('completed')
        expect(JSON.stringify(dictated.output)).toContain('devis Dupont')
        expect(await ai.getTranscriptionRequests()).toHaveLength(1)
      })

      await test.step('APP-AUTOMATION-ACTION-AI-TRANSCRIBE-018: a hand-started run transcribes a dictated video from its audio, and refuses a silent one as a missing key', async () => {
        // Same boot as 011: Inès stores a call video and a silent capture in the dictation bucket
        await signIn({ email: 'ines@verdier.example', password: 'Pass123!' })
        const store = async (
          call: { readonly fixture: string; readonly mimeType: string },
          name: string
        ) => {
          const upload = await request.post('/api/buckets/dictation/files', {
            multipart: {
              file: { name, mimeType: call.mimeType, buffer: readAudioFixture(call.fixture) },
            },
          })
          expect(upload.status()).toBe(201)
          return ((await upload.json()) as { key: string }).key
        }
        const callKey = await store(VIDEO_CALLS.mp4, 'dictee-video.mp4')
        const silentKey = await store(VIDEO_CALLS.silent, 'ecran-muet.mp4')
        await signIn({ email: 'nadia@verdier.example', password: 'Pass123!' })
        const start = async (key: string) => {
          const response = await request.post('/api/automations/transcribe-dictation/trigger', {
            data: { key },
          })
          expect(response.status()).toBe(200)
          return (await response.json()) as { status: string; error?: string; output?: unknown }
        }
        const silent = await start(silentKey)
        const missing = await start('dictee-inexistante.mp4')
        expect({ status: silent.status, error: silent.error }).toEqual({
          status: 'failed',
          error: 'Resource not found',
        })
        expect({ status: missing.status, error: missing.error, output: missing.output }).toEqual({
          status: silent.status,
          error: silent.error,
          output: silent.output,
        })
        expect(await ai.getTranscriptionRequests()).toHaveLength(1)
        const call = await start(callKey)
        expect(call.status).toBe('completed')
        expect((await sentFileNamed(ai, 'dictee-video.m4a'))?.type).toBe('audio/mp4')
      })

      await test.step('APP-AUTOMATION-ACTION-AI-TRANSCRIBE-021: a step naming a model is refused, naming STT_MODEL', async () => {
        await expect(
          startServerWithSchema(
            minutesApp({
              name: 'minutes-model-app',
              transcribe: { model: 'whisper-large-v3' },
            }),
            { env: ai.getSpeechEnv({ model: 'whisper-large-v3' }) }
          )
        ).rejects.toThrow(/`model` has been removed from AI step `props`[\s\S]*`STT_MODEL`/)
      })
    }
  )
})
