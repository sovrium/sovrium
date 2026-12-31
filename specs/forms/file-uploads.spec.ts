/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { randomBytes } from 'node:crypto'
import { request as httpRequest } from 'node:http'
import { countSubmissionsByFormName, expect, test } from '@/specs/fixtures'
import { MEETING_RECORDING, readAudioFixture } from '@/specs/fixtures/audio'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import {
  holdInsertsOn,
  releaseInsertsOn,
  waitForHeldInserts,
} from '@/specs/helpers/held-database-writes'
import type { ExecuteQueryFn } from '@/specs/fixtures'
import type { APIResponse, Locator, Page } from '@playwright/test'

/**
 * E2E Tests for Form File Uploads
 *
 * User Story: US-FORMS-FILE-UPLOADS
 *
 * Covers single-attachment / multiple-attachments inputs, accept restriction,
 * maxFileSize, dropZone, upload progress, removable file chips, maxFiles
 * enforcement, bucket persistence, required-field semantics.
 *
 * Also covers `recordAudio` (APP-FORMS-182…187): a microphone recorder beside
 * the file picker. The `chromium` project feeds a FAKE microphone from
 * `specs/fixtures/audio/reunion-lundi.wav` (playwright.config.ts), so a page's
 * own `getUserMedia({ audio: true })` resolves with no setup. That file LOOPS,
 * and noise suppression fades its tone, so these specs stop the recorder
 * themselves and assert on the stored file, never on signal level.
 *
 * The recorder's DOM contract, which these specs fix:
 *   - `record-audio-<field>`      button, accessible name "Record audio"
 *   - `stop-recording-<field>`    button, accessible name "Stop recording",
 *                                 present only while recording
 *   - `recording-elapsed-<field>` elapsed time while recording, `m:ss`
 *   - `record-audio-error-<field>` inline `role="alert"` when capture fails
 *   - the finished recording joins `[data-form-file-chips="<field>"]` as a
 *     `file-chip-*`, exactly like a picked file
 */

const ticketsTable = {
  id: 1,
  name: 'tickets',
  fields: [
    { id: 1, name: 'email', type: 'email' as const, required: true },
    { id: 2, name: 'subject', type: 'single-line-text' as const, required: true },
    {
      id: 3,
      name: 'screenshot',
      type: 'single-attachment' as const,
      bucket: 'uploads',
    },
    {
      id: 4,
      name: 'attachments',
      type: 'multiple-attachments' as const,
      bucket: 'uploads',
    },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

const buckets = [{ name: 'uploads' as const }]

/**
 * Meeting minutes with a recorded attachment (APP-FORMS-182…187): a title,
 * the recording, a slide deck that is NOT recordable (the negative control for
 * APP-FORMS-182), and the transcript a later automation fills in.
 */
const comptesRendusTable = {
  id: 1,
  name: 'comptes_rendus',
  fields: [
    { id: 1, name: 'titre', type: 'single-line-text' as const, required: true },
    {
      id: 2,
      name: 'enregistrement',
      type: 'single-attachment' as const,
      bucket: 'enregistrements',
    },
    { id: 3, name: 'support', type: 'single-attachment' as const, bucket: 'enregistrements' },
    { id: 4, name: 'transcription', type: 'long-text' as const },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

const enregistrementsBucket = [{ name: 'enregistrements' as const }]

/**
 * A voice memo as a phone saves it: ISO media bytes (an `ftyp` box) carrying
 * AAC, which is what an `.m4a` is. An upload is judged by its content, so the
 * memo must be ISO media for its `.m4a` name and `audio/mp4` type to hold;
 * WAV bytes under that name would be stored as the WAV they are.
 */
const VOICE_MEMO = 'reunion-lundi.mp4'

/** The minutes form; `recordAudio` goes on `enregistrement` only. */
function comptesRendusForm(recordAudio: { readonly maxDurationSeconds?: number } = {}) {
  return {
    id: 1,
    name: 'comptes-rendus',
    title: 'Compte rendu de réunion',
    submitTo: { table: 'comptes_rendus' },
    fields: [
      { kind: 'table-field' as const, column: 'titre', required: true },
      {
        kind: 'table-field' as const,
        column: 'enregistrement',
        accept: 'audio/*',
        recordAudio,
      },
      { kind: 'table-field' as const, column: 'support', accept: 'application/pdf' },
    ],
  }
}

/** The canonical attachment metadata a stored file carries. */
interface StoredFile {
  readonly url: string
  readonly name: string
  readonly size: number
  readonly mimeType: string
}

/**
 * Record on the `enregistrement` field for at least `seconds`, then stop.
 * Waits on the elapsed counter rather than a bare timeout, so a recorder that
 * never starts fails HERE with a readable locator error.
 */
async function recordMeeting(page: Page, seconds: number): Promise<void> {
  await page.getByTestId('record-audio-enregistrement').click()
  await expect(page.getByTestId('recording-elapsed-enregistrement')).toHaveText(
    new RegExp(`^0:0[${seconds}-9]$`)
  )
  await page.getByTestId('stop-recording-enregistrement').click()
  await expect(
    page.locator('[data-form-file-chips="enregistrement"] [data-testid^="file-chip-"]')
  ).toHaveCount(1)
}

/** Fill the title, submit through the UI, and wait for the 201. */
async function submitMinutes(page: Page, titre: string): Promise<void> {
  await page.locator('input[name="titre"]').fill(titre)
  const submitted = page.waitForResponse(
    (response) =>
      response.url().includes('/api/forms/comptes-rendus/submissions') &&
      response.request().method() === 'POST'
  )
  await page.getByRole('button', { name: /submit/i }).click()
  expect((await submitted).status()).toBe(201)
}

/**
 * The minutes form with its attachment fields made required on demand
 * (APP-FORMS-232…237): the recording keeps its recorder, the slide deck can
 * be offered as a drop zone.
 */
function requiredMinutesForm(options: {
  readonly recordingRequired?: boolean
  readonly slidesRequired?: boolean
  readonly slidesDropZone?: boolean
}) {
  return {
    id: 1,
    name: 'comptes-rendus',
    title: 'Compte rendu de réunion',
    submitTo: { table: 'comptes_rendus' },
    fields: [
      { kind: 'table-field' as const, column: 'titre', required: true },
      {
        kind: 'table-field' as const,
        column: 'enregistrement',
        accept: 'audio/*',
        recordAudio: {},
        ...(options.recordingRequired === true && { required: true }),
      },
      {
        kind: 'table-field' as const,
        column: 'support',
        accept: 'application/pdf',
        ...(options.slidesRequired === true && { required: true }),
        ...(options.slidesDropZone === true && { dropZone: true }),
      },
    ],
  }
}

/** Count every POST the page makes to the minutes submission endpoint, from now on. */
function countSubmissionPosts(page: Page): string[] {
  const posts: string[] = []
  page.on('request', (outgoing) => {
    if (
      outgoing.method() === 'POST' &&
      outgoing.url().includes('/api/forms/comptes-rendus/submissions')
    ) {
      posts.push(outgoing.url())
    }
  })
  return posts
}

/** The computed box styling of one button, found by its test id. */
interface ButtonStyle {
  readonly paddingLeft: string
  readonly backgroundColor: string
  readonly borderTopWidth: string
  readonly borderTopLeftRadius?: string
}

async function buttonStyle(page: Page, testId: string): Promise<ButtonStyle> {
  return page.getByTestId(testId).evaluate((element) => {
    const style = window.getComputedStyle(element)
    return {
      paddingLeft: style.paddingLeft,
      backgroundColor: style.backgroundColor,
      borderTopWidth: style.borderTopWidth,
      borderTopLeftRadius: style.borderTopLeftRadius,
    }
  })
}

/**
 * A styled button is padded and rounded, and shows a surface — a fill or a
 * border — that the bare button on the same page does not.
 */
function expectStyledButton(styled: ButtonStyle, bare: ButtonStyle): void {
  expect(parseFloat(styled.paddingLeft)).toBeGreaterThan(0)
  expect(styled.paddingLeft).not.toBe(bare.paddingLeft)
  expect(parseFloat(styled.borderTopLeftRadius ?? '0')).toBeGreaterThan(0)
  const hasFill =
    styled.backgroundColor !== bare.backgroundColor && styled.backgroundColor !== 'rgba(0, 0, 0, 0)'
  const hasBorder = parseFloat(styled.borderTopWidth) > 0
  expect(hasFill || hasBorder).toBe(true)
}

/** Read the stored `enregistrement` metadata of the minutes titled `titre`. */
async function storedRecording(
  executeQuery: ExecuteQueryFn,
  titre: string
): Promise<StoredFile | undefined> {
  const result = await executeQuery('SELECT enregistrement FROM comptes_rendus WHERE titre = $1', [
    titre,
  ])
  const rows = result.rows as ReadonlyArray<{ readonly enregistrement: StoredFile | null }>
  return rows[0]?.enregistrement ?? undefined
}

/**
 * The storage catalog row behind a stored recording: exactly one object, bound
 * to the `enregistrements` bucket, with the byte size and MIME the record
 * announces. Postgres engine (the spec file's default).
 */
async function expectRecordingCatalogued(
  executeQuery: ExecuteQueryFn,
  stored: StoredFile
): Promise<void> {
  const result = await executeQuery(
    `SELECT key, mime_type, size FROM system.file_storage_metadata WHERE bucket = $1`,
    ['enregistrements']
  )
  const rows = result.rows as ReadonlyArray<{
    readonly key: string
    readonly mime_type: string
    readonly size: number | string
  }>
  expect(rows).toHaveLength(1)
  expect(stored.url).toContain(rows[0]!.key.split('/').at(-1))
  expect(rows[0]!.mime_type).toMatch(/^audio\//)
  expect(Number(rows[0]!.size)).toBe(stored.size)
}

test.describe('US-FORMS-FILE-UPLOADS: File Uploads', () => {
  test(
    'APP-FORMS-069: single-attachment vs multiple-attachments input modes',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A support form with both single (screenshot) and multi (attachments) file fields
      await startServerWithSchema({
        name: 'upload-modes-app',
        buckets,
        tables: [ticketsTable],
        forms: [
          {
            id: 1,
            name: 'support',
            title: 'Support',
            submitTo: { table: 'tickets' },
            fields: [
              { kind: 'table-field', column: 'email', required: true },
              { kind: 'table-field', column: 'subject', required: true },
              { kind: 'table-field', column: 'screenshot' },
              { kind: 'table-field', column: 'attachments' },
            ],
          },
        ],
      })

      // WHEN: User loads the form page
      await page.goto('/forms/support')

      // THEN: single-attachment file input has no `multiple` attribute
      const single = page.locator('input[type="file"][name="screenshot"]')
      await expect(single).not.toHaveAttribute('multiple', '')

      // THEN: multiple-attachments file input has the `multiple` attribute
      const multi = page.locator('input[type="file"][name="attachments"]')
      await expect(multi).toHaveAttribute('multiple', '')
    }
  )

  test(
    'APP-FORMS-070: accept prop restricts the file dialog',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A support form with `accept: image/png,image/jpeg` on the screenshot field
      await startServerWithSchema({
        name: 'accept-app',
        buckets,
        tables: [ticketsTable],
        forms: [
          {
            id: 1,
            name: 'support',
            title: 'Support',
            submitTo: { table: 'tickets' },
            fields: [
              { kind: 'table-field', column: 'email' },
              {
                kind: 'table-field',
                column: 'screenshot',
                accept: 'image/png,image/jpeg',
              } as never,
            ],
          },
        ],
      })

      // WHEN: User loads the form page
      await page.goto('/forms/support')

      // THEN: The screenshot input has the accept attribute set
      const input = page.locator('input[type="file"][name="screenshot"]')
      await expect(input).toHaveAttribute('accept', 'image/png,image/jpeg')
    }
  )

  test(
    'APP-FORMS-071: maxFileSize rejects oversize files inline before upload',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A support form with maxFileSize: 1024 (1 KB) on the screenshot field
      await startServerWithSchema({
        name: 'maxsize-app',
        buckets,
        tables: [ticketsTable],
        forms: [
          {
            id: 1,
            name: 'support',
            title: 'Support',
            submitTo: { table: 'tickets' },
            fields: [
              { kind: 'table-field', column: 'email' },
              {
                kind: 'table-field',
                column: 'screenshot',
                maxFileSize: 1024, // 1 KB
              } as never,
            ],
          },
        ],
      })

      await page.goto('/forms/support')

      // WHEN: User attempts to upload a 2KB file (above the 1KB limit)
      const big = Buffer.alloc(2048, 'x')
      const input = page.locator('input[type="file"][name="screenshot"]')
      await input.setInputFiles({
        name: 'big.png',
        mimeType: 'image/png',
        buffer: big,
      })

      // THEN: Inline error appears before any upload network request
      await expect(page.getByText(/file size.*1.?\s*KB/i)).toBeVisible()
    }
  )

  test(
    'APP-FORMS-072: dropZone: true renders a drag-and-drop area',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A support form with `dropZone: true` on the screenshot field
      await startServerWithSchema({
        name: 'dropzone-app',
        buckets,
        tables: [ticketsTable],
        forms: [
          {
            id: 1,
            name: 'support',
            title: 'Support',
            submitTo: { table: 'tickets' },
            fields: [
              { kind: 'table-field', column: 'email' },
              { kind: 'table-field', column: 'screenshot', dropZone: true } as never,
            ],
          },
        ],
      })

      // WHEN: User loads the form page
      await page.goto('/forms/support')

      // THEN: A dropzone container is rendered for the screenshot field
      await expect(page.locator('[data-testid="dropzone-screenshot"]')).toBeVisible()
    }
  )

  test(
    'APP-FORMS-073: upload-in-progress indicator + thumbnail preview',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A support form with a screenshot file field
      await startServerWithSchema({
        name: 'progress-app',
        buckets,
        tables: [ticketsTable],
        forms: [
          {
            id: 1,
            name: 'support',
            title: 'Support',
            submitTo: { table: 'tickets' },
            fields: [
              { kind: 'table-field', column: 'email' },
              { kind: 'table-field', column: 'screenshot' },
            ],
          },
        ],
      })

      await page.goto('/forms/support')

      // WHEN: User uploads a small PNG to the screenshot field
      const input = page.locator('input[type="file"][name="screenshot"]')
      await input.setInputFiles({
        name: 'small.png',
        mimeType: 'image/png',
        buffer: Buffer.from('fake-png-bytes'),
      })

      // THEN: Image thumbnail preview appears post-upload
      const preview = page.locator('img[alt*="screenshot"], [data-testid="preview-screenshot"]')
      await expect(preview).toBeVisible()
    }
  )

  test(
    'APP-FORMS-074: selected files can be removed before submit (keyboard accessible)',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A support form with a multi-attachment field
      await startServerWithSchema({
        name: 'remove-app',
        buckets,
        tables: [ticketsTable],
        forms: [
          {
            id: 1,
            name: 'support',
            title: 'Support',
            submitTo: { table: 'tickets' },
            fields: [
              { kind: 'table-field', column: 'email' },
              { kind: 'table-field', column: 'attachments' },
            ],
          },
        ],
      })

      await page.goto('/forms/support')
      const input = page.locator('input[type="file"][name="attachments"]')
      await input.setInputFiles([
        { name: 'a.png', mimeType: 'image/png', buffer: Buffer.from('a') },
        { name: 'b.png', mimeType: 'image/png', buffer: Buffer.from('b') },
      ])

      // THEN: Two file chips appear
      const chips = page.locator('[data-testid^="file-chip-"]')
      await expect(chips).toHaveCount(2)

      // WHEN: User removes the first file via keyboard
      const removeBtn = page.locator('[data-testid="remove-file-a.png"]')
      await removeBtn.focus()
      await page.keyboard.press('Enter')

      // THEN: Only one chip remains; b.png is preserved
      await expect(chips).toHaveCount(1)
      await expect(page.locator('[data-testid="file-chip-b.png"]')).toBeVisible()
    }
  )

  test(
    'APP-FORMS-075: multiple-attachments enforces maxFiles inline',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A multi-attachment field with maxFiles: 2
      await startServerWithSchema({
        name: 'max-files-app',
        buckets,
        tables: [ticketsTable],
        forms: [
          {
            id: 1,
            name: 'support',
            title: 'Support',
            submitTo: { table: 'tickets' },
            fields: [
              { kind: 'table-field', column: 'email' },
              { kind: 'table-field', column: 'attachments', maxFiles: 2 } as never,
            ],
          },
        ],
      })

      await page.goto('/forms/support')

      // WHEN: User uploads 3 files (above the 2-file limit)
      const input = page.locator('input[type="file"][name="attachments"]')
      await input.setInputFiles([
        { name: 'a.png', mimeType: 'image/png', buffer: Buffer.from('a') },
        { name: 'b.png', mimeType: 'image/png', buffer: Buffer.from('b') },
        { name: 'c.png', mimeType: 'image/png', buffer: Buffer.from('c') },
      ])

      // THEN: Inline error displayed; only first 2 files present
      await expect(page.getByText(/maximum.*2.*files/i)).toBeVisible()
      const chips = page.locator('[data-testid^="file-chip-"]')
      await expect(chips).toHaveCount(2)
    }
  )

  test(
    'APP-FORMS-076: files persist to bucket; payload contains canonical metadata',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: A support form bound to the tickets table with a screenshot file field
      await startServerWithSchema({
        name: 'bucket-persist-app',
        buckets,
        tables: [ticketsTable],
        forms: [
          {
            id: 1,
            name: 'support',
            title: 'Support',
            submitTo: { table: 'tickets' },
            fields: [
              { kind: 'table-field', column: 'email', required: true },
              { kind: 'table-field', column: 'subject', required: true },
              { kind: 'table-field', column: 'screenshot' },
            ],
          },
        ],
      })

      // WHEN: Submit with a multipart upload
      const r = await request.post('/api/forms/support/submissions', {
        multipart: {
          email: 'b@x.example',
          subject: 'Bug',
          screenshot: {
            name: 'shot.png',
            mimeType: 'image/png',
            buffer: pngOfSize(64),
          },
        },
      })
      expect(r.status()).toBe(201)

      // THEN: tickets.screenshot column has canonical { url, name, size, mimeType }
      const result = await executeQuery('SELECT screenshot FROM tickets WHERE email = $1', [
        'b@x.example',
      ])
      const rows = result.rows as ReadonlyArray<{ readonly screenshot: unknown }>
      const sshot = rows[0]?.screenshot as
        | {
            readonly url: string
            readonly name: string
            readonly size: number
            readonly mimeType: string
          }
        | undefined
      expect(sshot?.name).toBe('shot.png')
      expect(sshot?.mimeType).toBe('image/png')
      expect(sshot?.url).toMatch(/uploads\//)
      expect(sshot?.size).toBeGreaterThan(0)
    }
  )

  test(
    'APP-FORMS-077: required attachment with no file blocks submission',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: A support form with required: true on the screenshot file field
      await startServerWithSchema({
        name: 'required-attachment-app',
        buckets,
        tables: [ticketsTable],
        forms: [
          {
            id: 1,
            name: 'support',
            title: 'Support',
            submitTo: { table: 'tickets' },
            fields: [
              { kind: 'table-field', column: 'email', required: true },
              { kind: 'table-field', column: 'subject', required: true },
              { kind: 'table-field', column: 'screenshot', required: true },
            ],
          },
        ],
      })

      // WHEN: Submit without screenshot
      const r = await request.post('/api/forms/support/submissions', {
        multipart: { email: 'a@x.example', subject: 'No file' },
      })

      // THEN: 400 with screenshot required
      expect(r.status()).toBe(400)
      const body = await r.json()
      expect(JSON.stringify(body)).toMatch(/screenshot.*required/i)
    }
  )

  // ── recordAudio (APP-FORMS-182…187) ──────────────────────────────────────
  // Browser-capture specs rely on the fake microphone the `chromium` project provides
  // (playwright.config.ts).

  test(
    'APP-FORMS-182: an attachment field with recordAudio renders a Record control beside its file picker; the same field without recordAudio renders none',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: The meeting-minutes form: `enregistrement` declares recordAudio,
      // `support` (the slide deck) is an ordinary attachment field
      await startServerWithSchema({
        name: 'record-control-app',
        buckets: enregistrementsBucket,
        tables: [comptesRendusTable],
        forms: [comptesRendusForm()],
      })

      // WHEN: Someone opens the form
      await page.goto('/forms/comptes-rendus')

      // THEN: The recording field offers a Record button next to its picker —
      // the picker is still there, the recorder is an addition, not a swap
      const recordingField = page.locator('[data-field-name="enregistrement"]')
      await expect(recordingField.locator('input[type="file"]')).toBeAttached()
      await expect(recordingField.getByRole('button', { name: 'Record audio' })).toBeVisible()
      await expect(page.getByTestId('record-audio-enregistrement')).toBeVisible()

      // THEN: The slide-deck field, which does not declare recordAudio, has a
      // picker and no recorder — the control follows the option, not the type
      const slidesField = page.locator('[data-field-name="support"]')
      await expect(slidesField.locator('input[type="file"]')).toBeAttached()
      await expect(slidesField.getByRole('button', { name: 'Record audio' })).toHaveCount(0)
    }
  )

  test(
    'APP-FORMS-183: a recording made with the Record control is submitted as an audio attachment with an audio MIME type and a size greater than zero',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: The meeting-minutes form, with the fake microphone playing
      // Monday's recording
      await startServerWithSchema({
        name: 'record-submit-app',
        buckets: enregistrementsBucket,
        tables: [comptesRendusTable],
        forms: [comptesRendusForm()],
      })
      await page.goto('/forms/comptes-rendus')

      // WHEN: The sales lead records two seconds, stops, and submits the minutes
      await recordMeeting(page, 2)
      await submitMinutes(page, 'Réunion commerciale du lundi')

      // THEN: The record holds the recording as an audio attachment — an
      // `audio/*` type (never `video/webm`, which is what a `.webm` name alone
      // resolves to) and real bytes
      const stored = await storedRecording(executeQuery, 'Réunion commerciale du lundi')
      expect(stored?.mimeType).toMatch(/^audio\/(webm|mp4)/)
      expect(stored?.size).toBeGreaterThan(0)
      expect(stored?.name).toBeTruthy()
    }
  )

  test(
    'APP-FORMS-184: recordAudio.maxDurationSeconds stops the recording by itself when the limit is reached, and the recording is kept as an attachment',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: A form whose recorder is capped at two seconds
      await startServerWithSchema({
        name: 'record-cap-app',
        buckets: enregistrementsBucket,
        tables: [comptesRendusTable],
        forms: [comptesRendusForm({ maxDurationSeconds: 2 })],
      })
      await page.goto('/forms/comptes-rendus')

      // WHEN: Someone starts recording and never presses Stop
      await page.getByTestId('record-audio-enregistrement').click()
      await expect(page.getByTestId('stop-recording-enregistrement')).toBeVisible()

      // THEN: The recorder stops on its own — the Stop button goes away and
      // Record comes back — without anyone touching it. The fixture WAV loops,
      // so an uncapped recorder would run for as long as the test waits.
      await expect(page.getByTestId('stop-recording-enregistrement')).toHaveCount(0, {
        timeout: 8000,
      })
      await expect(page.getByTestId('record-audio-enregistrement')).toBeEnabled()

      // THEN: What was captured before the cutoff is kept, as the field's file
      await expect(
        page.locator('[data-form-file-chips="enregistrement"] [data-testid^="file-chip-"]')
      ).toHaveCount(1)
      await submitMinutes(page, 'Point hebdomadaire plafonné')
      const stored = await storedRecording(executeQuery, 'Point hebdomadaire plafonné')
      expect(stored?.mimeType).toMatch(/^audio\//)
      expect(stored?.size).toBeGreaterThan(0)
    }
  )

  test(
    'APP-FORMS-185: an .m4a file picked on a recordAudio field is still uploaded and stored as audio/mp4',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: The meeting-minutes form with the recorder enabled
      await startServerWithSchema({
        name: 'record-m4a-app',
        buckets: enregistrementsBucket,
        tables: [comptesRendusTable],
        forms: [comptesRendusForm()],
      })
      await page.goto('/forms/comptes-rendus')

      // WHEN: Instead of recording, someone picks the voice memo their phone
      // already made, and submits
      await page.locator('input[type="file"][name="enregistrement"]').setInputFiles({
        name: 'memo-vocal.m4a',
        mimeType: 'audio/mp4',
        buffer: readAudioFixture(VOICE_MEMO),
      })
      await expect(page.getByTestId('file-chip-memo-vocal.m4a')).toBeVisible()
      await submitMinutes(page, 'Mémo vocal du chantier')

      // THEN: The picked file is stored as the field's attachment, as audio/mp4
      const stored = await storedRecording(executeQuery, 'Mémo vocal du chantier')
      expect(stored?.name).toBe('memo-vocal.m4a')
      expect(stored?.mimeType).toBe('audio/mp4')
      expect(stored?.size).toBe(readAudioFixture(VOICE_MEMO).length)
    }
  )

  test(
    'APP-FORMS-186: a recording is stored in the field resolved bucket and the record links to it: the catalog files it under that bucket with its bytes, and the private bucket refuses an anonymous read with 404',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, request, executeQuery }) => {
      // GIVEN: The meeting-minutes form, whose `enregistrement` column lives in
      // the `enregistrements` bucket
      await startServerWithSchema({
        name: 'record-bucket-app',
        buckets: enregistrementsBucket,
        tables: [comptesRendusTable],
        forms: [comptesRendusForm()],
      })
      await page.goto('/forms/comptes-rendus')

      // WHEN: A recording is made and the minutes submitted
      await recordMeeting(page, 1)
      await submitMinutes(page, 'Comité de direction du mardi')

      // THEN: The record's link points into the `enregistrements` bucket
      const stored = await storedRecording(executeQuery, 'Comité de direction du mardi')
      expect(stored?.url).toMatch(/enregistrements\//)
      expect(stored?.mimeType).toMatch(/^audio\//)

      // THEN: The storage catalog holds exactly that object, bound to the
      // `enregistrements` bucket, with the byte count the record announces —
      // the positive proof the recording landed, independent of who may read it
      await expectRecordingCatalogued(executeQuery, stored!)

      // THEN: The bucket is private (the default), so an anonymous read of that
      // link is refused with 404 — never served, never 403
      const anonymous = await request.get(stored!.url)
      expect(anonymous.status()).toBe(404)
    }
  )

  test(
    'APP-FORMS-187: when microphone access is denied, pressing Record shows an inline error on the field and the file picker still accepts a file',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: A browser that refuses the microphone. The fake-UI flag grants
      // capture for every page, so the refusal is simulated where the page
      // meets it: `getUserMedia` rejects with the error a denied prompt raises.
      await page.addInitScript(() => {
        navigator.mediaDevices.getUserMedia = () =>
          Promise.reject(new DOMException('Permission denied', 'NotAllowedError'))
      })
      await startServerWithSchema({
        name: 'record-denied-app',
        buckets: enregistrementsBucket,
        tables: [comptesRendusTable],
        forms: [comptesRendusForm()],
      })
      await page.goto('/forms/comptes-rendus')

      // WHEN: Someone presses Record
      await page.getByTestId('record-audio-enregistrement').click()

      // THEN: The field says, in place, that the microphone is unavailable —
      // and no recording is in progress
      const error = page.getByTestId('record-audio-error-enregistrement')
      await expect(error).toBeVisible()
      await expect(error).toHaveAttribute('role', 'alert')
      await expect(error).toContainText(/microphone/i)
      await expect(page.getByTestId('stop-recording-enregistrement')).toHaveCount(0)

      // THEN: Uploading a file still works on the same field
      await page.locator('input[type="file"][name="enregistrement"]').setInputFiles({
        name: 'reunion-lundi.wav',
        mimeType: 'audio/wav',
        buffer: readAudioFixture(MEETING_RECORDING),
      })
      await expect(page.getByTestId('file-chip-reunion-lundi.wav')).toBeVisible()
    }
  )

  // ── required attachments filled by the runtime (APP-FORMS-232…235) ───────
  // A recorded or dropped file lives in the runtime's file list, not in the
  // native file input, so `required` must be judged on that list.

  test(
    'APP-FORMS-232: a finished recording satisfies required on its attachment field, and the minutes submit with it',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: The meeting-minutes form, where the recording is required
      await startServerWithSchema({
        name: 'record-required-app',
        buckets: enregistrementsBucket,
        tables: [comptesRendusTable],
        forms: [requiredMinutesForm({ recordingRequired: true })],
      })
      await page.goto('/forms/comptes-rendus')

      // WHEN: The sales lead records two seconds, stops, and submits — the
      // recording is the field's only file, the native picker was never used
      await recordMeeting(page, 2)
      await submitMinutes(page, 'Réunion commerciale obligatoire')

      // THEN: No "required" error was raised on the recording field
      await expect(
        page.locator('[data-field-name="enregistrement"] [data-field-error]')
      ).toHaveCount(0)

      // AND: The record holds the recording as its audio attachment
      const stored = await storedRecording(executeQuery, 'Réunion commerciale obligatoire')
      expect(stored?.mimeType).toMatch(/^audio\//)
      expect(stored?.size).toBeGreaterThan(0)
    }
  )

  test(
    'APP-FORMS-233: a file dropped on the drop zone satisfies required on its attachment field, and the form submits with it',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: The meeting-minutes form, where the slide deck is required and
      // offered as a drop zone
      await startServerWithSchema({
        name: 'drop-required-app',
        buckets: enregistrementsBucket,
        tables: [comptesRendusTable],
        forms: [requiredMinutesForm({ slidesRequired: true, slidesDropZone: true })],
      })
      await page.goto('/forms/comptes-rendus')

      // WHEN: Someone drags the meeting's slide deck onto the drop zone
      const dataTransfer = await page.evaluateHandle(() => {
        const transfer = new DataTransfer()
        transfer.items.add(
          new File(['%PDF-1.4\n% Support - réunion commerciale\n'], 'support-lundi.pdf', {
            type: 'application/pdf',
          })
        )
        return transfer
      })
      await page.getByTestId('dropzone-support').dispatchEvent('drop', { dataTransfer })
      await expect(page.getByTestId('file-chip-support-lundi.pdf')).toBeVisible()

      // AND: Submits the minutes
      await submitMinutes(page, 'Réunion avec support déposé')

      // THEN: The record holds the dropped deck
      const result = await executeQuery('SELECT support FROM comptes_rendus WHERE titre = $1', [
        'Réunion avec support déposé',
      ])
      const rows = result.rows as ReadonlyArray<{ readonly support: StoredFile | null }>
      expect(rows[0]?.support?.name).toBe('support-lundi.pdf')
      expect(rows[0]?.support?.mimeType).toBe('application/pdf')
    }
  )

  test(
    'APP-FORMS-234: removing the only file from a required attachment field blocks submission with an inline required error on that field',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: The meeting-minutes form, where the slide deck is required
      await startServerWithSchema({
        name: 'remove-required-app',
        buckets: enregistrementsBucket,
        tables: [comptesRendusTable],
        forms: [requiredMinutesForm({ slidesRequired: true })],
      })
      await page.goto('/forms/comptes-rendus')
      const submissions = countSubmissionPosts(page)

      // GIVEN: Someone picks the slide deck, then changes their mind and
      // removes it — the chip is gone, the field holds no file any more
      await page.locator('input[type="file"][name="support"]').setInputFiles({
        name: 'support-lundi.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.4\n% Support - réunion commerciale\n'),
      })
      await expect(page.getByTestId('file-chip-support-lundi.pdf')).toBeVisible()
      await page.getByTestId('remove-file-support-lundi.pdf').click()
      await expect(page.getByTestId('file-chip-support-lundi.pdf')).toHaveCount(0)

      // WHEN: They submit the minutes
      await page.locator('input[name="titre"]').fill('Réunion sans support')
      await page.getByRole('button', { name: /submit/i }).click()

      // THEN: The slide-deck field says, in place, that it is required
      await expect(page.locator('[data-field-name="support"] [data-field-error]')).toContainText(
        /required/i
      )

      // AND: Nothing was sent — the browser refused it before any request, the
      // same way an empty required field is refused
      expect(submissions).toHaveLength(0)
    }
  )

  test(
    'APP-FORMS-235: in a one-question form, a finished recording satisfies required and the visitor moves on to the next question',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: The minutes asked one question at a time, the required recording first
      await startServerWithSchema({
        name: 'record-one-question-app',
        buckets: enregistrementsBucket,
        tables: [comptesRendusTable],
        forms: [
          {
            id: 1,
            name: 'comptes-rendus',
            title: 'Compte rendu de réunion',
            submitTo: { table: 'comptes_rendus' },
            layout: 'one-question' as const,
            fields: [
              {
                kind: 'table-field' as const,
                column: 'enregistrement',
                accept: 'audio/*',
                required: true,
                recordAudio: {},
              },
              { kind: 'table-field' as const, column: 'titre', required: true },
            ],
          },
        ],
      })
      await page.goto('/forms/comptes-rendus')
      const record = page.getByTestId('record-audio-enregistrement')

      // GIVEN: CONTROL — with nothing recorded, Enter keeps the visitor on the
      // question with a required error, so the step below measures the
      // recording and not a field that was never required
      await record.focus()
      await page.keyboard.press('Enter')
      await expect(
        page.locator('[data-field-name="enregistrement"] [data-field-error]')
      ).toContainText(/required/i)
      await expect(page.locator('input[name="titre"]')).toBeHidden()

      // WHEN: They record two seconds, stop, and press Enter
      await recordMeeting(page, 2)
      await record.focus()
      await page.keyboard.press('Enter')

      // THEN: The next question — the title — is shown, and the recording
      // question carries no error
      await expect(page.locator('input[name="titre"]')).toBeVisible()
      await expect(
        page.locator('[data-field-name="enregistrement"] [data-field-error]')
      ).toHaveCount(0)
    }
  )

  // ── recorder chrome and error placement (APP-FORMS-236…237) ──────────────

  test(
    'APP-FORMS-236: the Record and Stop recording buttons carry the design system button styling, not the bare browser button',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: The meeting-minutes form with the recorder enabled
      await startServerWithSchema({
        name: 'record-styling-app',
        buckets: enregistrementsBucket,
        tables: [comptesRendusTable],
        forms: [comptesRendusForm()],
      })
      await page.goto('/forms/comptes-rendus')

      // GIVEN: The look of a bare, unclassed <button> on this same page — what
      // the recorder buttons look like when no styling reaches them
      const bare = await page.evaluate(() => {
        const probe = document.createElement('button')
        probe.type = 'button'
        probe.textContent = 'probe'
        document.body.append(probe)
        const style = window.getComputedStyle(probe)
        const snapshot = {
          paddingLeft: style.paddingLeft,
          backgroundColor: style.backgroundColor,
          borderTopWidth: style.borderTopWidth,
        }
        probe.remove()
        return snapshot
      })

      // THEN: The Record button is padded, rounded, and has a visible surface
      // (a fill or a border) that the bare button does not
      const recordStyle = await buttonStyle(page, 'record-audio-enregistrement')
      expectStyledButton(recordStyle, bare)

      // WHEN: Recording starts, the Stop recording button appears
      await page.getByTestId('record-audio-enregistrement').click()
      await expect(page.getByTestId('stop-recording-enregistrement')).toBeVisible()

      // THEN: It is styled as a button too
      const stopStyle = await buttonStyle(page, 'stop-recording-enregistrement')
      expectStyledButton(stopStyle, bare)
      await page.getByTestId('stop-recording-enregistrement').click()
    }
  )

  test(
    'APP-FORMS-237: a required attachment field left empty shows its required error inside its own field, below its own label, never under the field before it',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: The meeting-minutes form: a title, then a required recording
      await startServerWithSchema({
        name: 'record-error-placement-app',
        buckets: enregistrementsBucket,
        tables: [comptesRendusTable],
        forms: [requiredMinutesForm({ recordingRequired: true })],
      })
      await page.goto('/forms/comptes-rendus')

      // WHEN: Someone fills the title and submits without recording anything
      await page.locator('input[name="titre"]').fill('Réunion sans enregistrement')
      await page.getByRole('button', { name: /submit/i }).click()

      // THEN: The required error sits inside the recording field's own wrapper
      const recordingField = page.locator('[data-field-name="enregistrement"]')
      const error = recordingField.locator('[data-field-error]')
      await expect(error).toContainText(/required/i)

      // AND: The title field — the field before it — carries no error. Its
      // wrapper is located through its input, and exists (count 1), so the
      // absence below is measured on a real field
      const titleField = page.locator('.form-field').filter({
        has: page.locator('input[name="titre"]'),
      })
      await expect(titleField).toHaveCount(1)
      await expect(titleField.locator('[data-field-error]')).toHaveCount(0)

      // AND: On screen the error is drawn below the recording field's own
      // label, not up among the previous field
      const labelBox = await recordingField.locator('label').first().boundingBox()
      const errorBox = await error.boundingBox()
      const titleBox = await titleField.boundingBox()
      expect(labelBox).not.toBeNull()
      expect(errorBox).not.toBeNull()
      expect(titleBox).not.toBeNull()
      expect(errorBox!.y).toBeGreaterThan(labelBox!.y)
      expect(errorBox!.y).toBeGreaterThanOrEqual(titleBox!.y + titleBox!.height)
    }
  )

  // `recordAudio` (APP-FORMS-182…187) is covered by its own regression,
  // APP-FORMS-FILE-UPLOADS-REGRESSION-2 below — keep those steps there.
  test(
    'APP-FORMS-FILE-UPLOADS-REGRESSION: single + multi attachment with bucket persist',
    { tag: ['@regression', '@domain:forms'] },
    async ({
      startServerWithSchema,
      page,
      browser,
      request,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      signIn,
      serverOutput,
      storage,
    }) => {
      test.setTimeout(300_000)

      await test.step('APP-FORMS-069 + APP-FORMS-070 + APP-FORMS-071 + APP-FORMS-072 + APP-FORMS-073 + APP-FORMS-074 + APP-FORMS-075 + APP-FORMS-076 + APP-FORMS-077: Boot a form with a restricted single attachment and a capped multi attachment', async () => {
        await startServerWithSchema({
          name: 'upload-regression',
          buckets,
          tables: [ticketsTable],
          forms: [
            {
              id: 1,
              name: 'support',
              title: 'Support',
              submitTo: { table: 'tickets' },
              fields: [
                { kind: 'table-field', column: 'email', required: true },
                { kind: 'table-field', column: 'subject', required: true },
                {
                  kind: 'table-field',
                  column: 'screenshot',
                  required: true,
                  accept: 'image/png,image/jpeg',
                  maxFileSize: 1024,
                  dropZone: true,
                } as never,
                { kind: 'table-field', column: 'attachments', maxFiles: 2 } as never,
              ],
            },
          ],
        })
        await page.goto('/forms/support')
        await expect(page.locator('input[type="file"][name="screenshot"]')).toBeAttached()
      })

      await test.step('APP-FORMS-069: single-attachment has no `multiple`, multiple-attachments does', async () => {
        await expect(page.locator('input[type="file"][name="screenshot"]')).not.toHaveAttribute(
          'multiple',
          ''
        )
        await expect(page.locator('input[type="file"][name="attachments"]')).toHaveAttribute(
          'multiple',
          ''
        )
      })

      await test.step('APP-FORMS-070: accept restricts the file dialog to the declared MIME types', async () => {
        await expect(page.locator('input[type="file"][name="screenshot"]')).toHaveAttribute(
          'accept',
          'image/png,image/jpeg'
        )
      })

      await test.step('APP-FORMS-072: dropZone: true renders a drag-and-drop area', async () => {
        await expect(page.locator('[data-testid="dropzone-screenshot"]')).toBeVisible()
      })

      await test.step('APP-FORMS-073: an uploaded image shows a thumbnail preview', async () => {
        await page.locator('input[type="file"][name="screenshot"]').setInputFiles({
          name: 'small.png',
          mimeType: 'image/png',
          buffer: Buffer.from('fake-png-bytes'),
        })
        await expect(
          page.locator('img[alt*="screenshot"], [data-testid="preview-screenshot"]')
        ).toBeVisible()
      })

      await test.step('APP-FORMS-075: multiple-attachments enforces maxFiles inline', async () => {
        await page.locator('input[type="file"][name="attachments"]').setInputFiles([
          { name: 'a.png', mimeType: 'image/png', buffer: Buffer.from('a') },
          { name: 'b.png', mimeType: 'image/png', buffer: Buffer.from('b') },
          { name: 'c.png', mimeType: 'image/png', buffer: Buffer.from('c') },
        ])
        await expect(page.getByText(/maximum.*2.*files/i)).toBeVisible()
        await expect(
          page.locator('[data-form-file-chips="attachments"] [data-testid^="file-chip-"]')
        ).toHaveCount(2)
      })

      await test.step('APP-FORMS-074: a selected file can be removed with the keyboard before submit', async () => {
        await page.locator('[data-testid="remove-file-a.png"]').focus()
        await page.keyboard.press('Enter')
        await expect(
          page.locator('[data-form-file-chips="attachments"] [data-testid^="file-chip-"]')
        ).toHaveCount(1)
        await expect(page.locator('[data-testid="file-chip-b.png"]')).toBeVisible()
      })

      await test.step('APP-FORMS-071: maxFileSize rejects an oversize file inline', async () => {
        await page.locator('input[type="file"][name="screenshot"]').setInputFiles({
          name: 'big.png',
          mimeType: 'image/png',
          buffer: Buffer.alloc(2048, 'x'),
        })
        await expect(page.getByText(/file size.*1.?\s*KB/i)).toBeVisible()
      })

      await test.step('APP-FORMS-076: files persist to the bucket with canonical metadata', async () => {
        const r = await request.post('/api/forms/support/submissions', {
          multipart: {
            email: 'reg@x.example',
            subject: 'Bug + repro',
            screenshot: {
              name: 'main.png',
              mimeType: 'image/png',
              buffer: pngOfSize(64),
            },
            'attachments[0]': {
              name: 'log1.txt',
              mimeType: 'text/plain',
              buffer: Buffer.from('log1'),
            },
            'attachments[1]': {
              name: 'log2.txt',
              mimeType: 'text/plain',
              buffer: Buffer.from('log2'),
            },
          },
        })
        expect(r.status()).toBe(201)

        const result = await executeQuery(
          'SELECT screenshot, attachments FROM tickets WHERE email = $1',
          ['reg@x.example']
        )
        const rows = result.rows as ReadonlyArray<{
          readonly screenshot: {
            readonly name: string
            readonly url: string
            readonly size: number
            readonly mimeType: string
          }
          readonly attachments: ReadonlyArray<{ readonly name: string }>
        }>
        expect(rows[0]?.screenshot.name).toBe('main.png')
        expect(rows[0]?.screenshot.mimeType).toBe('image/png')
        expect(rows[0]?.screenshot.url).toMatch(/uploads\//)
        expect(rows[0]?.screenshot.size).toBeGreaterThan(0)
        expect(rows[0]?.attachments).toHaveLength(2)
      })

      await test.step('APP-FORMS-077: a required attachment with no file blocks submission', async () => {
        const r = await request.post('/api/forms/support/submissions', {
          multipart: { email: 'nofile@x.example', subject: 'No file' },
        })
        expect(r.status()).toBe(400)
        const body = await r.json()
        expect(JSON.stringify(body)).toMatch(/screenshot.*required/i)
      })

      // ── Story 1: required attachments filled by recording or dropping, emptied by removing, with styled recorder buttons

      {
        /**
         * A THIRD regression: the runtime judges `required` on the files it holds
         * and the recorder buttons are styled — APP-FORMS-232…236, replayed on
         * their own boot beside the live regressions.
         * APP-FORMS-237 already holds on its own `@spec` test and is replayed here
         * because it shares this boot.
         */

        const { submissions } =
          await test.step('APP-FORMS-FILE-UPLOADS-REGRESSION-3: required attachments filled by recording or dropping, emptied by removing, with styled recorder buttons', async () => {
            await startServerWithSchema(
              {
                name: 'required-attachments-regression',
                buckets: enregistrementsBucket,
                tables: [comptesRendusTable],
                forms: [
                  requiredMinutesForm({
                    recordingRequired: true,
                    slidesRequired: true,
                    slidesDropZone: true,
                  }),
                ],
              },
              { freshDatabase: true }
            )
            await page.goto('/forms/comptes-rendus')
            const submissions = countSubmissionPosts(page)
            return { submissions }
          })

        await test.step('APP-FORMS-237: an empty required recording is flagged inside its own field', async () => {
          await page.locator('input[name="titre"]').fill('Réunion commerciale complète')
          await page.getByRole('button', { name: /submit/i }).click()
          await expect(
            page.locator('[data-field-name="enregistrement"] [data-field-error]')
          ).toContainText(/required/i)
          const titleField = page.locator('.form-field').filter({
            has: page.locator('input[name="titre"]'),
          })
          await expect(titleField).toHaveCount(1)
          await expect(titleField.locator('[data-field-error]')).toHaveCount(0)
        })

        await test.step('APP-FORMS-236: the Record and Stop recording buttons are styled buttons', async () => {
          const bare = await page.evaluate(() => {
            const probe = document.createElement('button')
            probe.type = 'button'
            document.body.append(probe)
            const style = window.getComputedStyle(probe)
            const snapshot = {
              paddingLeft: style.paddingLeft,
              backgroundColor: style.backgroundColor,
              borderTopWidth: style.borderTopWidth,
            }
            probe.remove()
            return snapshot
          })
          expectStyledButton(await buttonStyle(page, 'record-audio-enregistrement'), bare)
          await page.getByTestId('record-audio-enregistrement').click()
          await expect(page.getByTestId('recording-elapsed-enregistrement')).toHaveText(
            /^0:0[2-9]$/
          )
          expectStyledButton(await buttonStyle(page, 'stop-recording-enregistrement'), bare)
          await page.getByTestId('stop-recording-enregistrement').click()
          await expect(
            page.locator('[data-form-file-chips="enregistrement"] [data-testid^="file-chip-"]')
          ).toHaveCount(1)
        })

        await test.step('APP-FORMS-234: a slide deck picked then removed leaves the field required, and nothing is sent', async () => {
          await page.locator('input[type="file"][name="support"]').setInputFiles({
            name: 'support-lundi.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from('%PDF-1.4\n% Support - réunion commerciale\n'),
          })
          await page.getByTestId('remove-file-support-lundi.pdf').click()
          await page.getByRole('button', { name: /submit/i }).click()
          await expect(
            page.locator('[data-field-name="support"] [data-field-error]')
          ).toContainText(/required/i)
          expect(submissions).toHaveLength(0)
        })

        await test.step('APP-FORMS-233: a slide deck dropped on the drop zone fills the required field', async () => {
          const dataTransfer = await page.evaluateHandle(() => {
            const transfer = new DataTransfer()
            transfer.items.add(
              new File(['%PDF-1.4\n% Support - réunion commerciale\n'], 'support-lundi.pdf', {
                type: 'application/pdf',
              })
            )
            return transfer
          })
          await page.getByTestId('dropzone-support').dispatchEvent('drop', { dataTransfer })
          await expect(page.getByTestId('file-chip-support-lundi.pdf')).toBeVisible()
        })

        await test.step('APP-FORMS-232: the recording and the dropped deck satisfy required and the minutes submit', async () => {
          const submitted = page.waitForResponse(
            (response) =>
              response.url().includes('/api/forms/comptes-rendus/submissions') &&
              response.request().method() === 'POST'
          )
          await page.getByRole('button', { name: /submit/i }).click()
          expect((await submitted).status()).toBe(201)
          const stored = await storedRecording(executeQuery, 'Réunion commerciale complète')
          expect(stored?.mimeType).toMatch(/^audio\//)
          expect(stored?.size).toBeGreaterThan(0)
        })

        await test.step('APP-FORMS-235: a recording satisfies required in a one-question form — needs its own boot', async () => {
          // Covered in @spec test: `layout: one-question` is a different form,
          // which this boot's classic layout cannot also be.
        })
      }

      // ── Story 2: record, cap, pick, store and refuse audio on a recordAudio field

      {
        await test.step('APP-FORMS-FILE-UPLOADS-REGRESSION-2: record, cap, pick, store and refuse audio on a recordAudio field — APP-FORMS-182 + APP-FORMS-183 + APP-FORMS-184 + APP-FORMS-185 + APP-FORMS-186 + APP-FORMS-187: Boot the meeting-minutes form with a recorder capped at two seconds', async () => {
          await startServerWithSchema(
            {
              name: 'record-audio-regression',
              buckets: enregistrementsBucket,
              tables: [comptesRendusTable],
              forms: [comptesRendusForm({ maxDurationSeconds: 2 })],
            },
            { freshDatabase: true }
          )
          await page.goto('/forms/comptes-rendus')
        })

        await test.step('APP-FORMS-182: the recording field shows a Record control, the slide-deck field does not', async () => {
          await expect(
            page
              .locator('[data-field-name="enregistrement"]')
              .getByRole('button', { name: 'Record audio' })
          ).toBeVisible()
          await expect(
            page
              .locator('[data-field-name="support"]')
              .getByRole('button', { name: 'Record audio' })
          ).toHaveCount(0)
        })

        await test.step('APP-FORMS-183 + APP-FORMS-186: a recording is submitted as audio, catalogued in its private bucket, and refused to an anonymous reader', async () => {
          await recordMeeting(page, 1)
          await submitMinutes(page, 'Réunion commerciale du lundi')
          const stored = await storedRecording(executeQuery, 'Réunion commerciale du lundi')
          expect(stored?.mimeType).toMatch(/^audio\/(webm|mp4)/)
          expect(stored?.size).toBeGreaterThan(0)
          expect(stored?.url).toMatch(/enregistrements\//)
          await expectRecordingCatalogued(executeQuery, stored!)
          const anonymous = await request.get(stored!.url)
          expect(anonymous.status()).toBe(404)
        })

        await test.step('APP-FORMS-184: the two-second cap stops the recorder by itself and keeps the recording', async () => {
          await page.goto('/forms/comptes-rendus')
          await page.getByTestId('record-audio-enregistrement').click()
          await expect(page.getByTestId('stop-recording-enregistrement')).toBeVisible()
          await expect(page.getByTestId('stop-recording-enregistrement')).toHaveCount(0, {
            timeout: 8000,
          })
          await expect(
            page.locator('[data-form-file-chips="enregistrement"] [data-testid^="file-chip-"]')
          ).toHaveCount(1)
        })

        await test.step('APP-FORMS-185: a picked .m4a is still stored as audio/mp4', async () => {
          await page.goto('/forms/comptes-rendus')
          await page.locator('input[type="file"][name="enregistrement"]').setInputFiles({
            name: 'memo-vocal.m4a',
            mimeType: 'audio/mp4',
            buffer: readAudioFixture(VOICE_MEMO),
          })
          await submitMinutes(page, 'Mémo vocal du chantier')
          const stored = await storedRecording(executeQuery, 'Mémo vocal du chantier')
          expect(stored?.mimeType).toBe('audio/mp4')
        })

        await test.step('APP-FORMS-187: a denied microphone shows an inline error and leaves the picker usable', async () => {
          // Last step on purpose: the init script applies to every later
          // navigation of this page, so nothing may record after it — which
          // is why this story runs last.
          await page.addInitScript(() => {
            navigator.mediaDevices.getUserMedia = () =>
              Promise.reject(new DOMException('Permission denied', 'NotAllowedError'))
          })
          await page.goto('/forms/comptes-rendus')
          const denied = page
          await denied.getByTestId('record-audio-enregistrement').click()
          await expect(denied.getByTestId('record-audio-error-enregistrement')).toContainText(
            /microphone/i
          )
          await denied.locator('input[type="file"][name="enregistrement"]').setInputFiles({
            name: 'reunion-lundi.wav',
            mimeType: 'audio/wav',
            buffer: readAudioFixture(MEETING_RECORDING),
          })
          await expect(denied.getByTestId('file-chip-reunion-lundi.wav')).toBeVisible()
        })
      }

      {
        await test.step('APP-FORMS-FILE-UPLOADS-REGRESSION-4: the server refuses what an attachment field does not accept, attributes a signed-in upload, and keeps storage errors to itself', async () => {
          await startServerWithSchema(pressKitApp, { freshDatabase: true })
        })

        await test.step('APP-FORMS-275: HTML declared or disguised as an image is refused on an image/* field', async () => {
          for (const headshot of [
            { name: 'headshot.html', mimeType: 'text/html', buffer: PHISHING_PAGE },
            { name: 'headshot.png', mimeType: 'image/png', buffer: PHISHING_PAGE },
          ]) {
            const refused = await request.post('/api/forms/press-kit/submissions', {
              multipart: { email: 'attacker@mailbox.example', headshot },
            })
            expect(refused.status()).toBe(400)
            expect(JSON.stringify(await refused.json())).toContain('headshot')
          }
          expect(await storedRequests(executeQuery)).toEqual([])
          expect(await catalogCount(executeQuery, 'press')).toBe(0)
        })

        await test.step('APP-FORMS-276: an SVG is refused on image/* and stored where image/svg+xml is named', async () => {
          for (const headshot of [
            { name: 'headshot.svg', mimeType: 'image/svg+xml', buffer: SCRIPTED_SVG },
            { name: 'headshot.png', mimeType: 'image/png', buffer: SCRIPTED_SVG },
          ]) {
            const refused = await request.post('/api/forms/press-kit/submissions', {
              multipart: { email: 'attacker@mailbox.example', headshot },
            })
            expect(refused.status()).toBe(400)
          }
          const svgLogo = await request.post('/api/forms/press-kit/submissions', {
            multipart: {
              email: 'studio@atelier-graphique.example',
              logo: { name: 'logo.svg', mimeType: 'image/svg+xml', buffer: SCRIPTED_SVG },
            },
          })
          expect(svgLogo.status()).toBe(201)
          expect(await catalogCount(executeQuery, 'press')).toBe(1)
        })

        await test.step('APP-FORMS-277: the field limit and the bucket limit both hold, and a file of exactly the limit is stored', async () => {
          const atLimit = await request.post('/api/forms/press-kit/submissions', {
            multipart: {
              email: 'walk-in@mailbox.example',
              headshot: { name: 'walk-in.png', mimeType: 'image/png', buffer: pngOfSize(65_536) },
            },
          })
          expect(atLimit.status()).toBe(201)
          const tooLarge = await request.post('/api/forms/press-kit/submissions', {
            multipart: {
              email: 'bulk@mailbox.example',
              headshot: { name: 'huge.png', mimeType: 'image/png', buffer: pngOfSize(102_400) },
            },
          })
          expect(tooLarge.status()).toBe(413)
          const overBucket = await request.post('/api/forms/press-kit/submissions', {
            multipart: {
              email: 'bulk@mailbox.example',
              clippings: { name: 'scan.png', mimeType: 'image/png', buffer: pngOfSize(40_960) },
            },
          })
          expect(overBucket.status()).toBe(413)
          expect(await catalogCount(executeQuery, 'press')).toBe(2)
          expect(await catalogCount(executeQuery, 'clippings')).toBe(0)
        })

        await test.step('APP-FORMS-278: a signed-in upload names its uploader, an anonymous one names nobody', async () => {
          const { user: clara } = await createAuthenticatedUser({
            email: 'clara.nguyen@lemonde.example',
            password: 'PressOffice123!',
            name: 'Clara Nguyen',
          })
          const signedIn = await request.post('/api/forms/press-kit/submissions', {
            multipart: {
              email: 'clara.nguyen@lemonde.example',
              headshot: { name: 'clara.png', mimeType: 'image/png', buffer: HEADSHOT },
            },
          })
          expect(signedIn.status()).toBe(201)
          const claras = await storedHeadshot(executeQuery, 'clara.nguyen@lemonde.example')
          const walkIn = await storedHeadshot(executeQuery, 'walk-in@mailbox.example')
          expect(await uploaderOf(executeQuery, claras!)).toBe(clara.id)
          expect(await uploaderOf(executeQuery, walkIn!)).toBeNull()
        })

        await test.step('APP-FORMS-282: a storage failure answers a generic 500 and logs its cause', async () => {
          const missingBucket = 'press-office-gone-' + Date.now()
          await startServerWithSchema(pressKitApp, {
            freshDatabase: true,
            env: { STORAGE_S3_BUCKET: missingBucket },
          })
          const bootOutput = serverOutput()
          const response = await request.post('/api/forms/press-kit/submissions', {
            multipart: {
              email: 'clara.nguyen@lemonde.example',
              headshot: { name: 'clara.png', mimeType: 'image/png', buffer: HEADSHOT },
            },
          })
          expect(response.status()).toBe(500)
          const answered = await response.text()
          expect(answered).toContain('upload_failed')
          expect(answered).not.toContain(missingBucket)
          expect(answered).not.toMatch(
            /NoSuchBucket|StorageError|S3|ECONN|endpoint|Upload failed for/i
          )
          const loggedForRequest = serverOutput().slice(bootOutput.length)
          expect(loggedForRequest).toContain('press-kit')
          expect(loggedForRequest).toContain('StorageError')
          expect(await storedRequests(executeQuery)).toEqual([])
        })

        await test.step('APP-FORMS-283: the page refuses an SVG on image/* before uploading, and keeps it where image/svg+xml is named', async () => {
          await startServerWithSchema(pressKitApp, { freshDatabase: true })
          const uploads: string[] = []
          page.on('request', (r) => {
            if (r.url().includes('/api/forms/press-kit/submissions')) uploads.push(r.method())
          })
          await page.goto('/forms/press-kit')
          const headshot = page.locator('input[type="file"][name="headshot"]')
          await headshot.setInputFiles({
            name: 'clara.png',
            mimeType: 'image/png',
            buffer: HEADSHOT,
          })
          await expect(page.getByText(/File type not accepted/)).toHaveCount(0)
          const svg = { name: 'shot.svg', mimeType: 'image/svg+xml', buffer: SCRIPTED_SVG }
          await headshot.setInputFiles(svg)
          await expect(page.getByText(/File type not accepted/)).toBeVisible()
          expect(uploads).toEqual([])
          await headshot.setInputFiles({
            name: 'clara.png',
            mimeType: 'image/png',
            buffer: HEADSHOT,
          })
          await page.locator('input[type="file"][name="logo"]').setInputFiles(svg)
          await expect(page.getByText(/File type not accepted/)).toHaveCount(0)
        })

        await test.step("APP-FORMS-647: a file posted past the field's maxFileSize is refused with 413 while it is still arriving, and nothing is stored", async () => {
          // GIVEN: the press office, as booted fresh for APP-FORMS-283
          const origin = new URL(page.url()).origin
          const sent = await postPaced({
            url: `${origin}/api/forms/press-kit/submissions`,
            ...formBody(
              { email: 'bulk@mailbox.example' },
              {
                field: 'headshot',
                name: 'huge.png',
                type: 'image/png',
                bytes: pngOfSize(4_194_304),
              }
            ),
            chunkBytes: 65_536,
            intervalMs: 50,
            answerWithinMs: 30_000,
          })
          expect(sent.status, sent.body).toBe(413)
          expect(sent.body).toContain('headshot')
          expect(sent.finishedSending).toBe(false)
          expect(sent.bytesSent).toBeLessThan(2_097_152)
          expect(await storedRequests(executeQuery)).toEqual([])
          expect(await catalogCount(executeQuery, 'press')).toBe(0)
          expect(await countSubmissionsByFormName(executeQuery, 'press-kit')).toBe(0)
        })

        await test.step('APP-FORMS-383: a file posted under a name the form does not declare, under a declared field that takes no file, or under an indexed undeclared name refuses the whole submission with 400 and one neutral message that does not repeat the name, and nothing is stored', async () => {
          // GIVEN: the press office, as booted fresh for APP-FORMS-283 (no upload yet)

          // AND (control): a declared attachment field may be left empty
          const textOnly = await request.post('/api/forms/press-kit/submissions', {
            multipart: { email: 'ines.moreau@liberation.example', outlet: 'Libération' },
          })
          expect(textOnly.status()).toBe(201)

          // AND (control): a headshot on the declared headshot field is stored
          const declared = await request.post('/api/forms/press-kit/submissions', {
            multipart: {
              email: 'clara.nguyen@lemonde.example',
              headshot: { name: 'clara.png', mimeType: 'image/png', buffer: HEADSHOT },
            },
          })
          expect(declared.status()).toBe(201)
          expect(await catalogTotal(executeQuery)).toBe(1)

          // WHEN: a visitor sends a valid headshot AND an extra file under `cv`,
          // a name the form does not declare
          const strayName = await request.post('/api/forms/press-kit/submissions', {
            multipart: {
              email: 'visitor@mailbox.example',
              headshot: { name: 'visitor.png', mimeType: 'image/png', buffer: HEADSHOT },
              cv: { name: 'cv.bin', mimeType: 'application/octet-stream', buffer: OPAQUE_BLOB },
            },
          })

          // THEN: the whole submission is refused as a validation error that does
          // not repeat the posted name
          expect(strayName.status()).toBe(400)
          const strayNameMessage = await refusalMessage(strayName)
          expect(strayNameMessage).toBeDefined()
          expect(JSON.stringify(await strayName.json())).not.toContain('cv')

          // WHEN: a file is sent under `outlet`, a declared field that takes text
          const textField = await request.post('/api/forms/press-kit/submissions', {
            multipart: {
              email: 'visitor@mailbox.example',
              outlet: { name: 'outlet.html', mimeType: 'text/html', buffer: PHISHING_PAGE },
            },
          })

          // THEN: it is refused with the same message
          expect(textField.status()).toBe(400)
          expect(await refusalMessage(textField)).toBe(strayNameMessage)

          // WHEN: a file is sent under an indexed undeclared name, `portfolio[0]`
          const indexed = await request.post('/api/forms/press-kit/submissions', {
            multipart: {
              email: 'visitor@mailbox.example',
              'portfolio[0]': {
                name: 'p.bin',
                mimeType: 'application/octet-stream',
                buffer: HEADSHOT,
              },
            },
          })

          // THEN: it is refused with the same message
          expect(indexed.status()).toBe(400)
          expect(await refusalMessage(indexed)).toBe(strayNameMessage)

          // AND: none of the three attempts stored an object, a request or a ledger
          // row — not even the valid headshot that travelled with the stray file
          expect(await catalogTotal(executeQuery)).toBe(1)
          expect(await storedRequests(executeQuery)).toEqual([
            'ines.moreau@liberation.example',
            'clara.nguyen@lemonde.example',
          ])
          expect(await countSubmissionsByFormName(executeQuery, 'press-kit')).toBe(2)
        })
      }

      // ── Story: APP-FORMS-FILE-UPLOADS-REGRESSION-5 ──
      {
        await test.step('APP-FORMS-FILE-UPLOADS-REGRESSION-5: an inspector sends a JPEG on a field that names image/jpg, and a PNG is still turned away', async () => {
          await startServerWithSchema(siteInspectionApp, { freshDatabase: true })
        })

        await test.step('APP-FORMS-290: the page keeps a picked JPEG and the submit stores it as image/jpeg', async () => {
          await page.goto('/forms/site-inspection')
          const photo = page.locator('input[type="file"][name="photo"]')
          await expect(photo).toHaveAttribute('accept', 'image/jpeg')
          await photo.setInputFiles({
            name: 'roof-north-slope.jpg',
            mimeType: 'image/jpeg',
            buffer: SITE_PHOTO,
          })
          await expect(page.getByText(/File type not accepted/)).toHaveCount(0)
          await page.getByLabel('Site address').fill('14 rue des Tanneurs Rêveurs, Lyon')
          const submitted = page.waitForResponse(
            (response) =>
              response.url().includes('/api/forms/site-inspection/submissions') &&
              response.request().method() === 'POST'
          )
          await page.getByRole('button', { name: /submit/i }).click()
          expect((await submitted).status()).toBe(201)
          expect(
            (await storedPhoto(executeQuery, '14 rue des Tanneurs Rêveurs, Lyon'))?.mimeType
          ).toBe('image/jpeg')
        })

        await test.step('APP-FORMS-291: the server takes image/pjpeg and refuses a PNG', async () => {
          const progressive = await request.post('/api/forms/site-inspection/submissions', {
            multipart: {
              address: '3 place du Chapeau Pointu, Lyon',
              photo: { name: 'chimney.jpg', mimeType: 'image/pjpeg', buffer: SITE_PHOTO },
            },
          })
          expect(progressive.status()).toBe(201)
          const png = await request.post('/api/forms/site-inspection/submissions', {
            multipart: {
              address: '9 quai du Canard Boiteux, Lyon',
              photo: { name: 'roof.png', mimeType: 'image/png', buffer: HEADSHOT },
            },
          })
          expect(png.status()).toBe(400)
        })
      }

      // ── Story: one picker per attachment field ──
      // Four boots of the meter-reading form: French, French with a drop zone,
      // French with picker labels, then English with a camera hint, which also
      // serves the several-files step.
      {
        // APP-FORMS-607, 608: the same page in a browser running no script, its
        // native post carrying the photo picked through `opener`.
        const postMeterPhotoWithoutScript = async (opener: string, index: number, size: number) => {
          const noScript = await browser.newContext({ javaScriptEnabled: false })
          const plain = await noScript.newPage()
          await plain.goto(`${new URL(page.url()).origin}/forms/releve-compteur`)
          const form = plain.locator('form[data-form-name="releve-compteur"]')
          await expect(form).toHaveAttribute('enctype', 'multipart/form-data')
          await plain.locator('input[name="index_compteur"]').fill(String(index))
          const chooser = plain.waitForEvent('filechooser')
          await plain.locator(opener).click()
          const name = `compteur-${index}.png`
          await (await chooser).setFiles({ name, mimeType: 'image/png', buffer: pngOfSize(size) })
          const posted = plain.waitForResponse(
            (response) =>
              response.url().includes('/api/forms/releve-compteur/submissions') &&
              response.request().method() === 'POST'
          )
          await form.locator('[type="submit"]').click()
          expect((await posted).status()).toBeLessThan(400)
          await noScript.close()
          const photo = await storedMeterPhoto(executeQuery, index)
          expect(photo).toMatchObject({ name, mimeType: 'image/png', size })
        }

        await test.step('APP-FORMS-473: without dropZone, an attachment field draws one picker in the page language, its file input hidden but labelled, the one tab stop, and described by a status line naming the picked file', async () => {
          await startServerWithSchema(meterReadingApp({ languages: frenchOnly }), {
            freshDatabase: true,
          })
          await page.goto('/forms/releve-compteur')
          const field = page.locator('[data-field-name="photo"]')
          const input = page.locator('input[type="file"][name="photo"]')
          await expect(page.getByLabel('Photo du compteur', { exact: true })).toHaveAttribute(
            'type',
            'file'
          )
          await expectVisuallyHiddenButPresent(input)
          const button = field.getByText('Choisir un fichier', { exact: true })
          await expect(button).toBeVisible()
          await expect(field.getByText(/Choose|Parcourir/)).toHaveCount(0)
          const status = page.locator('[data-form-file-status="photo"]')
          await expect(status).toHaveText('Aucun fichier')
          const statusId = await status.evaluate((el) => el.id)
          expect(statusId).toMatch(/\S/)
          await expect(input).toHaveAttribute(
            'aria-describedby',
            new RegExp(`(^|\\s)${statusId}(\\s|$)`)
          )
          await page.locator('input[name="index_compteur"]').focus()
          await page.keyboard.press('Tab')
          await expect(input).toBeFocused()
          const chooser = page.waitForEvent('filechooser')
          await button.click()
          await (
            await chooser
          ).setFiles({ name: 'compteur-0412.png', mimeType: 'image/png', buffer: pngOfSize(2048) })
          await expect(status).toHaveText('compteur-0412.png')
        })

        await test.step('APP-FORMS-607: with JavaScript off, a photo picked through the picker button and posted natively is stored on the record', async () => {
          await postMeterPhotoWithoutScript('[data-form-file-picker="photo"]', 48_213, 2048)
        })

        await test.step('APP-FORMS-475: with dropZone the drop zone is the only visible picker: clicking it opens the file chooser, and the file picked through it is listed', async () => {
          await startServerWithSchema(
            meterReadingApp({ languages: frenchOnly, photo: { dropZone: true } }),
            { freshDatabase: true }
          )
          await page.goto('/forms/releve-compteur')
          const field = page.locator('[data-field-name="photo"]')
          const zone = page.locator('[data-form-dropzone="photo"]')
          await expect(zone).toBeVisible()
          await expect(zone).toContainText('Déposez des fichiers ici ou cliquez pour parcourir')
          await expect(field.getByText('Choisir un fichier', { exact: true })).toHaveCount(0)
          await expectVisuallyHiddenButPresent(page.locator('input[type="file"][name="photo"]'))
          const chooser = page.waitForEvent('filechooser')
          await zone.click()
          await (
            await chooser
          ).setFiles({ name: 'compteur-0412.png', mimeType: 'image/png', buffer: pngOfSize(2048) })
          await expect(page.locator('[data-form-file-chips="photo"]')).toContainText(
            'compteur-0412.png'
          )
        })

        await test.step('APP-FORMS-608: with JavaScript off, a photo picked through the drop zone and posted natively is stored on the record', async () => {
          await postMeterPhotoWithoutScript('[data-form-dropzone="photo"]', 48_214, 3072)
        })

        await test.step('APP-FORMS-476: pickerLabel renames the picker button, and a $t: key there is read in the page language', async () => {
          await startServerWithSchema(
            meterReadingApp({
              languages: frenchOnly,
              photo: { pickerLabel: '$t:takeMeterPhoto' },
              annexes: { pickerLabel: 'Joindre le rapport' },
            }),
            { freshDatabase: true }
          )
          await page.goto('/forms/releve-compteur')
          const photo = page.locator('[data-field-name="photo"]')
          await expect(photo.getByText('Photographier le compteur', { exact: true })).toBeVisible()
          await expect(photo.getByText('Choisir un fichier', { exact: true })).toHaveCount(0)
          await expect(photo).not.toContainText('$t:')
          const annexes = page.locator('[data-field-name="annexes"]')
          await expect(annexes.getByText('Joindre le rapport', { exact: true })).toBeVisible()
          await expect(annexes.getByText('Choisir des fichiers', { exact: true })).toHaveCount(0)
          await expect(page.getByLabel('Photo du compteur', { exact: true })).toHaveAttribute(
            'type',
            'file'
          )
        })

        await test.step('APP-FORMS-477: capture sets the camera hint on the field file input and a field without it carries none, and validate refuses capture on a field that takes no file and on a page file-upload', async () => {
          await startServerWithSchema(meterReadingApp({ photo: { capture: 'environment' } }), {
            freshDatabase: true,
          })
          await page.goto('/forms/releve-compteur')
          await expect(page.locator('input[type="file"][name="photo"]')).toHaveAttribute(
            'capture',
            'environment'
          )
          const annexesHasCapture = await page
            .locator('input[type="file"][name="annexes"]')
            .evaluate((el) => el.hasAttribute('capture'))
          expect(annexesHasCapture, 'a field without capture emits no capture attribute').toBe(
            false
          )
          const onATextField = {
            name: 'releves-compteurs',
            forms: [
              {
                id: 1,
                name: 'releve-compteur',
                title: 'Relevé de compteur',
                submitTo: { storeSubmission: true },
                fields: [
                  {
                    kind: 'standalone',
                    name: 'index_compteur',
                    inputType: 'number',
                    label: 'Index relevé',
                    capture: 'environment',
                  },
                ],
              },
            ],
          }
          await expectValidateRefuses(onATextField, ['`capture`', 'attachment'])
          await expectValidateRefuses(
            fileUploadPage({
              props: {
                id: 'photo-compteur',
                'aria-label': 'Photo du compteur',
                capture: 'environment',
              },
            }),
            ['`capture`', '`forms[].fields[].capture`']
          )
          await expectValidateRefuses(fileUploadPage({ capture: 'environment' }), [
            '`forms[].fields[].capture`',
          ])
          await expectValidateAccepts({
            ...onATextField,
            forms: [
              {
                ...onATextField.forms[0]!,
                fields: [
                  {
                    kind: 'standalone',
                    name: 'photo',
                    inputType: 'attachment',
                    label: 'Photo du compteur',
                    capture: 'environment',
                  },
                ],
              },
            ],
          })
          await expectValidateAccepts(fileUploadPage({}))
        })

        await test.step('APP-FORMS-474: a field that takes several files reads Choose files on its button, and its status line counts the files once several are picked', async () => {
          // The English boot above: its annexes field is a multiple-attachments column
          const field = page.locator('[data-field-name="annexes"]')
          const status = page.locator('[data-form-file-status="annexes"]')
          await expect(field.getByText('Choose files', { exact: true })).toBeVisible()
          await expect(field.getByText('Choose file', { exact: true })).toHaveCount(0)
          await expect(status).toHaveText('No file chosen')
          await page.locator('input[type="file"][name="annexes"]').setInputFiles([
            {
              name: 'rapport-visite.pdf',
              mimeType: 'application/pdf',
              buffer: Buffer.from('%PDF-1.4 rapport'),
            },
            {
              name: 'bon-livraison.pdf',
              mimeType: 'application/pdf',
              buffer: Buffer.from('%PDF-1.4 bon'),
            },
            { name: 'croquis.png', mimeType: 'image/png', buffer: pngOfSize(1024) },
          ])
          await expect(status).toHaveText('3 files')
        })
      }

      // ── Story: a form stores files only for the fields it declares ──
      // Each boot below carries its own app or env; the STORAGE_MAX_TOTAL_SIZE
      // boot stays last so its env reaches no later step.
      {
        await test.step('APP-FORMS-384: on an app with no auth and no bucket, a public form with no attachment field refuses an anonymous submission carrying files with 400 and stores nothing, not even in the built-in system bucket', async () => {
          // GIVEN: a one-question feedback app — no auth, no bucket, a public form
          // whose only field is a short text
          await startServerWithSchema(
            {
              name: 'quick-feedback',
              tables: [
                {
                  id: 1,
                  name: 'pings',
                  fields: [
                    { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
                  ],
                },
                // APP-FORMS-387's lost-and-found desk shares this no-auth boot
                {
                  id: 2,
                  name: 'found_items',
                  fields: [
                    {
                      id: 1,
                      name: 'description',
                      type: 'single-line-text' as const,
                      required: true,
                    },
                    { id: 2, name: 'photo', type: 'single-attachment' as const },
                  ],
                },
              ],
              forms: [
                {
                  id: 1,
                  name: 'ping',
                  title: 'Tell us in one line',
                  submitTo: { table: 'pings' },
                  fields: [{ kind: 'table-field' as const, column: 'title', required: true }],
                },
                {
                  id: 2,
                  name: 'report-found-item',
                  title: 'Report a found item',
                  submitTo: { table: 'found_items' },
                  fields: [
                    { kind: 'table-field' as const, column: 'description', required: true },
                    { kind: 'table-field' as const, column: 'photo', accept: 'image/*' },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )

          // AND (control): the one-line answer itself is accepted
          const answer = await request.post('/api/forms/ping/submissions', {
            multipart: { title: 'The new opening hours are clearer' },
          })
          expect(answer.status()).toBe(201)

          // WHEN: an anonymous visitor posts the same answer with two files under
          // names the form never declared — an opaque blob and an HTML page
          const withFiles = await request.post('/api/forms/ping/submissions', {
            multipart: {
              title: 'x',
              junk: { name: 'blob.bin', mimeType: 'application/octet-stream', buffer: OPAQUE_BLOB },
              junk2: { name: 'evil.html', mimeType: 'text/html', buffer: PHISHING_PAGE },
            },
          })

          // THEN: the submission is refused as a validation error naming neither part
          expect(withFiles.status()).toBe(400)
          const body = JSON.stringify(await withFiles.json())
          expect(body).not.toContain('junk')

          // AND: no object exists in any bucket, the built-in system bucket included,
          // and the refused answer left no row and no ledger entry
          expect(await catalogTotal(executeQuery)).toBe(0)
          const rows = await executeQuery('SELECT title FROM pings ORDER BY id')
          expect(
            (rows.rows as ReadonlyArray<{ readonly title: string }>).map((r) => r.title)
          ).toEqual(['The new opening hours are clearer'])
          expect(await countSubmissionsByFormName(executeQuery, 'ping')).toBe(1)
        })

        await test.step('APP-FORMS-387: on an app with no auth, a visitor cannot delete or replace a file submitted through a form', async () => {
          const photo = pngOfSize(1024)
          const report = await request.post('/api/forms/report-found-item/submissions', {
            multipart: {
              description: 'Blue umbrella left on platform 2',
              photo: { name: 'umbrella.png', mimeType: 'image/png', buffer: photo },
            },
          })
          expect(report.status()).toBe(201)
          const catalogued = await executeQuery(
            'SELECT key FROM system.file_storage_metadata WHERE bucket = $1',
            ['system']
          )
          const keys = (catalogued.rows as ReadonlyArray<{ readonly key: string }>).map(
            (r) => r.key
          )
          expect(keys).toHaveLength(1)
          const key = keys[0]!

          const removal = await request.delete(`/api/buckets/system/files/${key}`)
          expect(removal.status()).toBe(404)
          await storage.assertFileExists(key)

          const replacement = await request.post('/api/buckets/system/files', {
            multipart: {
              file: { name: 'umbrella.png', mimeType: 'image/png', buffer: pngOfSize(512) },
              path: key,
            },
          })
          expect(replacement.status()).toBe(404)
          const stored = await storage.getFile(key)
          expect(stored.content.equals(photo)).toBe(true)
        })

        await test.step('APP-FORMS-385: through its edit link, a submission takes a new file on its declared attachment field, but an edit carrying a file under any other name is refused with 400 and changes and stores nothing', async () => {
          // GIVEN: a conference call for talks whose slides travel with the
          // proposal, and whose speakers may correct a proposal for 48 hours
          await startServerWithSchema(
            {
              name: 'call-for-talks',
              auth: { strategies: [{ type: 'emailAndPassword' as const }] },
              buckets: [{ name: 'talks' as const }],
              tables: [
                {
                  id: 1,
                  name: 'proposals',
                  fields: [
                    { id: 1, name: 'speaker', type: 'single-line-text' as const, required: true },
                    {
                      id: 2,
                      name: 'talk_title',
                      type: 'single-line-text' as const,
                      required: true,
                    },
                    { id: 3, name: 'slides', type: 'single-attachment' as const, bucket: 'talks' },
                  ],
                },
              ],
              forms: [
                {
                  id: 1,
                  name: 'propose-a-talk',
                  title: 'Propose a talk',
                  submitTo: { table: 'proposals' },
                  editAfterSubmit: { window: '48h' },
                  fields: [
                    { kind: 'table-field' as const, column: 'speaker', required: true },
                    { kind: 'table-field' as const, column: 'talk_title', required: true },
                    { kind: 'table-field' as const, column: 'slides', accept: 'application/pdf' },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          const proposal = await request.post('/api/forms/propose-a-talk/submissions', {
            data: { speaker: 'Amara Diallo', talk_title: 'Open data in small towns' },
          })
          expect(proposal.status()).toBe(201)
          const { editUrl } = (await proposal.json()) as { readonly editUrl: string }
          const token = editUrl.split('/').at(-1)!
          const editEndpoint = `/api/forms/propose-a-talk/submissions/edit/${token}`
          const slidesPdf = Buffer.from('%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n')

          // WHEN: the speaker corrects her title and sends an extra file under
          // `notes`, a name the form does not declare
          const stray = await request.post(editEndpoint, {
            multipart: {
              speaker: 'Amara Diallo',
              talk_title: 'Open data in small towns, revisited',
              notes: {
                name: 'notes.bin',
                mimeType: 'application/octet-stream',
                buffer: OPAQUE_BLOB,
              },
            },
          })

          // THEN: the edit is refused as a validation error that does not repeat the
          // name, the proposal keeps its title, and nothing was stored
          expect(stray.status()).toBe(400)
          expect(JSON.stringify(await stray.json())).not.toContain('notes')
          const unchanged = await executeQuery('SELECT talk_title FROM proposals')
          expect(unchanged.rows).toEqual([{ talk_title: 'Open data in small towns' }])
          expect(await catalogTotal(executeQuery)).toBe(0)

          // WHEN (control): she adds her slides on the declared slides field
          const withSlides = await request.post(editEndpoint, {
            multipart: {
              speaker: 'Amara Diallo',
              talk_title: 'Open data in small towns, revisited',
              slides: { name: 'slides.pdf', mimeType: 'application/pdf', buffer: slidesPdf },
            },
          })

          // THEN: the edit is accepted and the slides are stored in the talks bucket
          expect(withSlides.status()).toBe(200)
          expect(await catalogCount(executeQuery, 'talks')).toBe(1)
          const edited = await executeQuery('SELECT talk_title FROM proposals')
          expect(edited.rows).toEqual([{ talk_title: 'Open data in small towns, revisited' }])
        })

        await test.step('APP-FORMS-386: a set STORAGE_MAX_TOTAL_SIZE applies to form uploads as to bucket uploads: a submission whose files would pass the total is refused with 507 and stores nothing', async () => {
          // GIVEN: the earlier steps' objects are cleared from the store, so the
          // cap below measures this step's uploads alone
          await Promise.all(
            (await storage.listFiles()).map((stored) => storage.deleteFile(stored.key))
          )
          // AND: the press office, run by an operator who caps total storage at
          // 100,000 bytes
          await startServerWithSchema(pressKitApp, {
            freshDatabase: true,
            env: { STORAGE_MAX_TOTAL_SIZE: '100000' },
          })
          const portrait = pngOfSize(60_000)

          // AND (control): a first 60,000-byte headshot fits and is stored
          const first = await request.post('/api/forms/press-kit/submissions', {
            multipart: {
              email: 'clara.nguyen@lemonde.example',
              headshot: { name: 'clara.png', mimeType: 'image/png', buffer: portrait },
            },
          })
          expect(first.status()).toBe(201)
          expect(await catalogTotal(executeQuery)).toBe(1)

          // WHEN: a second reporter sends another 60,000-byte headshot, which the
          // field's own 65,536-byte limit allows but the total cap does not
          const second = await request.post('/api/forms/press-kit/submissions', {
            multipart: {
              email: 'yusuf.kaya@ouest-france.example',
              headshot: { name: 'yusuf.png', mimeType: 'image/png', buffer: portrait },
            },
          })

          // THEN: it is refused as insufficient storage, the bucket endpoint's answer
          expect(second.status()).toBe(507)
          expect(await second.json()).toHaveProperty('error')

          // AND: nothing of it was stored — no object, no request, no ledger row
          expect(await catalogTotal(executeQuery)).toBe(1)
          expect(await storedRequests(executeQuery)).toEqual(['clara.nguyen@lemonde.example'])
          expect(await countSubmissionsByFormName(executeQuery, 'press-kit')).toBe(1)
        })
      }

      // ── Story: two forms on one page, each with its own ids ──
      {
        await test.step('APP-FORMS-649: a file sent to a form counts the bytes other uploads still arriving have spooled: one that would take storage past STORAGE_MAX_TOTAL_SIZE with them is refused with 507 while it arrives, and nothing is stored', async () => {
          // The earlier steps' objects are cleared from the store, so the cap
          // below measures this step's uploads alone
          await Promise.all(
            (await storage.listFiles()).map((stored) => storage.deleteFile(stored.key))
          )
          // GIVEN: the press office, with an open newsroom bucket, on an instance
          // capped at 1 MiB of stored files
          const server = await startServerWithSchema(
            {
              ...pressKitApp,
              buckets: [
                ...pressKitApp.buckets,
                { name: 'newsroom' as const, permissions: { upload: 'all' as const } },
              ],
            },
            { freshDatabase: true, env: { STORAGE_MAX_TOTAL_SIZE: String(1024 * 1024) } }
          )
          // AND: a 900 KiB video for the newsroom has 600 KiB on the server and is still arriving
          const footage = formBody(
            {},
            {
              field: 'file',
              name: 'interview.mp4',
              type: 'application/octet-stream',
              bytes: randomBytes(900 * 1024),
            }
          )
          const arriving = holdUploadArriving({
            url: `${server.url}/api/buckets/newsroom/files`,
            contentType: footage.contentType,
            body: footage.body,
            firstBytes: 600 * 1024,
          })
          await new Promise((resolve) => setTimeout(resolve, 500))

          try {
            // WHEN: a visitor sends the press-kit form with a 600 KiB logo, which
            // alone would fit the quota
            const sent = await postPaced({
              url: `${server.url}/api/forms/press-kit/submissions`,
              ...formBody(
                { email: 'desk@agence.example' },
                { field: 'logo', name: 'logo.png', type: 'image/png', bytes: pngOfSize(600 * 1024) }
              ),
              chunkBytes: 32_768,
              intervalMs: 40,
              answerWithinMs: 15_000,
            })

            // THEN: the form is refused as over the quota while the logo is still
            // arriving: the video's spooled bytes count against the room left
            expect(sent.status, sent.body).toBe(507)
            expect(sent.finishedSending).toBe(false)

            // AND: nothing of the submission was stored
            expect(await storedRequests(executeQuery)).toEqual([])
            expect(await catalogCount(executeQuery, 'press')).toBe(0)
            expect(await countSubmissionsByFormName(executeQuery, 'press-kit')).toBe(0)
          } finally {
            arriving.abandon()
          }
        })

        await test.step('APP-FORMS-604 + APP-FORMS-605: a page drawing two forms scopes each form’s ids by its name, every reference stays in its own form, and a one-form page keeps its plain ids', async () => {
          await startServerWithSchema(studioContactApp, { freshDatabase: true })
          await page.goto('/contact')
          const enquiry = page.locator('form[data-form-name="studio-enquiry"]')
          const bugReport = page.locator('form[data-form-name="bug-report"]')
          await expect(bugReport.locator('[name="body"]')).toHaveAttribute(
            'id',
            'form-bug-report-field-body'
          )
          expect(await repeatedIds(page)).toEqual([])
          expect((await referencesLeavingTheirForm(page)).strays).toEqual([])
          await bugReport.locator('label', { hasText: 'Describe the problem' }).click()
          await expect(bugReport.locator('[name="body"]')).toBeFocused()
          const chooser = page.waitForEvent('filechooser')
          await bugReport.locator('[data-form-file-picker="attachment"]').click()
          await (
            await chooser
          ).setFiles({ name: 'booking-error.png', mimeType: 'image/png', buffer: pngOfSize(2048) })
          await expect(bugReport.locator('[data-form-file-status="attachment"]')).toHaveText(
            'booking-error.png'
          )
          await expect(enquiry.locator('[data-form-file-status="attachment"]')).toHaveText(
            'No file chosen'
          )
          await page.goto('/enquiry')
          await expect(page.locator('[name="body"]')).toHaveAttribute('id', 'field-body')
        })

        await test.step('APP-FORMS-606: a form drawn twice keeps its copies’ field errors apart', async () => {
          await page.goto('/enquiry-twice')
          const main = page.locator('#enquiry-main form[data-form-name="studio-enquiry"]')
          const aside = page.locator('#enquiry-aside form[data-form-name="studio-enquiry"]')
          await main.getByRole('button', { name: /submit/i }).click()
          await expect(main.locator('[data-field-error]')).toHaveCount(1)
          await aside.getByRole('button', { name: /submit/i }).click()
          await expect(aside.locator('[data-field-error]')).toHaveCount(1)
          expect(await repeatedIds(page)).toEqual([])
          expect((await referencesLeavingTheirForm(page)).strays).toEqual([])
        })
      }

      await test.step('APP-FORMS-638: a file is admitted as a PDF by its content, not its name', async () => {
        await startServerWithSchema(
          {
            name: 'pdf-only-app',
            buckets,
            tables: [ticketsTable],
            forms: [
              {
                id: 1,
                name: 'support',
                title: 'Support',
                submitTo: { table: 'tickets' },
                fields: [
                  { kind: 'table-field', column: 'email', required: true },
                  { kind: 'table-field', column: 'subject', required: true },
                  { kind: 'table-field', column: 'screenshot', accept: '.pdf,application/pdf' },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        const refused = await request.post('/api/forms/support/submissions', {
          multipart: {
            email: 'a@x.example',
            subject: 'Invoice dispute',
            screenshot: {
              name: 'report.pdf',
              mimeType: 'application/pdf',
              buffer: Buffer.from([
                0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x08, 0x00, 0x21, 0x43,
              ]),
            },
          },
        })
        expect(refused.status()).toBe(400)
        expect(await refused.text()).toContain('screenshot')
        expect(Number((await executeQuery('SELECT COUNT(*) AS n FROM tickets')).rows[0]?.n)).toBe(0)
        const admitted = await request.post('/api/forms/support/submissions', {
          multipart: {
            email: 'b@x.example',
            subject: 'Invoice dispute',
            screenshot: {
              name: 'report.pdf',
              mimeType: 'application/pdf',
              buffer: Buffer.from(
                '%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n'
              ),
            },
          },
        })
        expect(admitted.status(), await admitted.text()).toBe(201)
        const stored = await executeQuery('SELECT screenshot FROM tickets WHERE email = $1', [
          'b@x.example',
        ])
        const file = stored.rows[0]?.screenshot as { readonly mimeType?: string } | undefined
        expect(file?.mimeType).toBe('application/pdf')
      })

      await test.step('APP-FORMS-641: a file a member sends through a hosted form to a private bucket is stored with its key, and every reader the row rule admits gets a signed link that opens it', async () => {
        // GIVEN: A studio whose project documents sit in a bucket only an admin
        // may download directly; a document is read by the members of its
        // project, and added through a hosted form
        // Reboot: the project-documents app, on a fresh database
        await startServerWithSchema(
          {
            name: 'project-documents',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            buckets: [
              {
                name: 'private-files',
                permissions: { upload: 'authenticated', download: ['admin'], sign: ['admin'] },
              },
            ],
            tables: [
              {
                id: 1,
                name: 'projects',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  { id: 2, name: 'members', type: 'user', allowMultiple: true },
                ],
                permissions: {
                  read: 'authenticated',
                  create: ['admin'],
                  update: ['admin'],
                  delete: ['admin'],
                },
                rowLevelPermissions: {
                  read: {
                    when: { field: 'members', operator: 'contains', value: '$currentUser.id' },
                  },
                },
              },
              {
                id: 2,
                name: 'documents',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  {
                    id: 2,
                    name: 'project',
                    type: 'relationship',
                    relatedTable: 'projects',
                    relationType: 'many-to-one',
                    displayField: 'name',
                  },
                  { id: 3, name: 'file', type: 'single-attachment', bucket: 'private-files' },
                  { id: 4, name: 'annexes', type: 'multiple-attachments', bucket: 'private-files' },
                ],
                permissions: {
                  read: 'authenticated',
                  create: 'authenticated',
                  update: ['admin'],
                  delete: ['admin'],
                },
                rowLevelPermissions: {
                  read: {
                    when: {
                      field: 'project.members',
                      operator: 'contains',
                      value: '$currentUser.id',
                    },
                  },
                  create: {
                    when: {
                      field: 'project.members',
                      operator: 'contains',
                      value: '$currentUser.id',
                    },
                  },
                },
              },
            ],
            forms: [
              {
                id: 1,
                name: 'add-document',
                title: 'Add a document',
                submitTo: { table: 'documents' },
                fields: [
                  { kind: 'table-field', column: 'title', required: true },
                  { kind: 'table-field', column: 'project', required: true },
                  { kind: 'table-field', column: 'file', required: true },
                  { kind: 'table-field', column: 'annexes' },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await createAuthenticatedUser({ email: 'hugo.leroy@atelier-nord.example' })
        const { user: camille } = await createAuthenticatedUser({
          email: 'camille.roux@atelier-nord.example',
        })
        const { user: nadia } = await createAuthenticatedUser({
          email: 'nadia.benali@atelier-nord.example',
        })
        await createAuthenticatedAdmin({ email: 'admin@atelier-nord.example' })
        const project = await request.post('/api/tables/projects/records', {
          data: { name: 'Harbour office renovation', members: [nadia.id, camille.id] },
        })
        expect(project.status()).toBe(201)
        const projectId = (await project.json()).id

        // WHEN: Nadia, a member of the project, sends the site survey through
        // the hosted form, as the rendered form posts it
        await signIn({ email: 'nadia.benali@atelier-nord.example', password: 'TestPassword123!' })
        const survey = Buffer.from('%PDF-1.4 site survey, harbour office, 12 November')
        const submitted = await request.post('/api/forms/add-document/submissions?surface=embed', {
          multipart: {
            title: 'Site survey',
            project: String(projectId),
            file: { name: 'site-survey.pdf', mimeType: 'application/pdf', buffer: survey },
            'annexes[0]': {
              name: 'floor-plan.pdf',
              mimeType: 'application/pdf',
              buffer: Buffer.from('%PDF-1.4 floor plan, ground level'),
            },
          },
        })
        expect(submitted.status(), await submitted.text()).toBe(201)

        // THEN: Reading her document, Nadia gets the file's key and a signed
        // link that opens it, for the file and for each annex
        const listed = await request.get('/api/tables/documents/records')
        expect(listed.status()).toBe(200)
        const document = (await listed.json()).records[0]
        expect(document.fields.file.key).toEqual(expect.any(String))
        expect(document.fields.file.signedUrl).toContain('token=')
        expect(document.fields.file.signedUrlExpiresAt).toEqual(expect.any(String))
        const opened = await request.get(document.fields.file.signedUrl)
        expect(opened.status()).toBe(200)
        expect(Buffer.from(await opened.body())).toEqual(survey)
        expect(document.fields.annexes).toHaveLength(1)
        expect((await request.get(document.fields.annexes[0].signedUrl)).status()).toBe(200)

        // AND: Camille, another member of the project, reads it and opens it too
        await signIn({ email: 'camille.roux@atelier-nord.example', password: 'TestPassword123!' })
        const read = await request.get(`/api/tables/documents/records/${document.id}`)
        expect(read.status()).toBe(200)
        const camilleLink = (await read.json()).fields.file.signedUrl
        expect((await request.get(camilleLink)).status()).toBe(200)

        // AND: Hugo, outside the project, still gets 404 on the document
        await signIn({ email: 'hugo.leroy@atelier-nord.example', password: 'TestPassword123!' })
        expect((await request.get(`/api/tables/documents/records/${document.id}`)).status()).toBe(
          404
        )
      })

      await test.step('APP-FORMS-648: a submission with a file answered 504 keeps nothing once the answer is sent: no request, no stored file, no submission entry, and the same submission sent again is kept exactly once', async () => {
        // A spawned server: its 2-second API deadline is read at boot.
        await startServerWithSchema(pressKitApp, {
          env: { API_TIMEOUT_MS: '2000' },
          mode: 'spawn',
          freshDatabase: true,
        })
        await holdInsertsOn(executeQuery, 'press_requests', 4)
        const submission = {
          timeout: 15_000,
          multipart: {
            email: 'clara.nguyen@lemonde.example',
            outlet: 'Le Monde',
            headshot: { name: 'clara.png', mimeType: 'image/png', buffer: HEADSHOT },
          },
        }
        const cut = await request.post('/api/forms/press-kit/submissions', submission)
        expect(cut.status(), await cut.text()).toBe(504)
        await waitForHeldInserts(executeQuery)
        expect(await storedRequests(executeQuery)).toEqual([])
        expect(await catalogCount(executeQuery, 'press')).toBe(0)
        expect(await countSubmissionsByFormName(executeQuery, 'press-kit')).toBe(0)
        await releaseInsertsOn(executeQuery, 'press_requests')
        const retried = await request.post('/api/forms/press-kit/submissions', submission)
        expect(retried.status(), await retried.text()).toBe(201)
        expect(await storedRequests(executeQuery)).toEqual(['clara.nguyen@lemonde.example'])
        expect(await catalogCount(executeQuery, 'press')).toBe(1)
        expect(await countSubmissionsByFormName(executeQuery, 'press-kit')).toBe(1)
      })
    }
  )
})

// ============================================================================
// The server enforces what an attachment field declares (APP-FORMS-275…278,
// APP-FORMS-282)
//
// `accept` and `maxFileSize` are drawn into the page (APP-FORMS-070/071), but
// the submission endpoint is public and takes any multipart body: a visitor who
// posts by hand skips the page. The upload step judges every file by the field
// it came under, attributes it to the signed-in submitter, and answers a
// storage failure without the adapter's own error text.
//
// The press office below takes media requests: a headshot (`image/*`, at most
// 64 KiB), a logo (PNG or SVG, named explicitly), and press clippings stored in
// a bucket that caps each file at 32 KiB.
// ============================================================================

/** The eight-byte PNG signature, then `size - 8` bytes of payload. */
const pngOfSize = (size: number): Buffer =>
  Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(size - 8, 0x2a),
  ])

/** A small but real-looking headshot. */
const HEADSHOT = pngOfSize(2048)

/** A multipart/form-data body: the text `fields` first, then one file part, as a browser sends a form. */
const formBody = (
  fields: Readonly<Record<string, string>>,
  file: {
    readonly field: string
    readonly name: string
    readonly type: string
    readonly bytes: Buffer
  }
): { readonly contentType: string; readonly body: Buffer } => {
  const boundary = `----sovrium-form-${randomBytes(8).toString('hex')}`
  const head = Object.entries(fields).map(([name, value]) =>
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`
    )
  )
  const filePart = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="${file.field}"; filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\n`
  )
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    body: Buffer.concat([...head, filePart, file.bytes, Buffer.from(`\r\n--${boundary}--\r\n`)]),
  }
}

/**
 * POST `body` slice by slice in chunked transfer encoding (no Content-Length,
 * so the server can only count bytes as they come), and report what the server
 * answered and whether the whole body had been sent by then. Playwright's
 * request context sends a body in one go and cannot show this.
 */
const postPaced = (send: {
  readonly url: string
  readonly contentType: string
  readonly body: Buffer
  readonly chunkBytes: number
  readonly intervalMs: number
  readonly answerWithinMs: number
}): Promise<{
  readonly status: number
  readonly body: string
  readonly bytesSent: number
  readonly finishedSending: boolean
}> =>
  new Promise((resolve) => {
    const target = new URL(send.url)
    let bytesSent = 0
    let finishedSending = false
    let settled = false
    let status = 0
    const chunks: Buffer[] = []
    const settle = (): void => {
      if (settled) return
      settled = true
      clearTimeout(giveUp)
      resolve({ status, body: Buffer.concat(chunks).toString('utf8'), bytesSent, finishedSending })
      outgoing.destroy()
    }
    const outgoing = httpRequest(
      {
        hostname: target.hostname,
        port: target.port,
        path: target.pathname,
        method: 'POST',
        headers: { 'content-type': send.contentType, 'transfer-encoding': 'chunked' },
      },
      (incoming) => {
        status = incoming.statusCode ?? 0
        incoming.on('data', (chunk: Buffer) => chunks.push(chunk))
        incoming.on('end', settle)
        incoming.on('error', settle)
      }
    )
    // A server that answers and closes mid-body makes the next write fail; the answer is already kept.
    outgoing.on('error', () => setTimeout(settle, 200))
    const giveUp = setTimeout(settle, send.answerWithinMs)
    const pump = (): void => {
      if (settled) return
      if (bytesSent >= send.body.length) {
        finishedSending = true
        outgoing.end()
        return
      }
      const slice = send.body.subarray(bytesSent, bytesSent + send.chunkBytes)
      outgoing.write(slice)
      bytesSent += slice.length
      setTimeout(pump, send.intervalMs)
    }
    pump()
  })

/**
 * Start a bucket upload in chunked transfer encoding, send its first
 * `firstBytes`, and keep it arriving (silent, well inside the stall limit)
 * until the spec abandons it: another upload in flight, holding its spooled
 * bytes (APP-FORMS-649).
 */
const holdUploadArriving = (send: {
  readonly url: string
  readonly contentType: string
  readonly body: Buffer
  readonly firstBytes: number
}): { readonly abandon: () => void } => {
  const target = new URL(send.url)
  const outgoing = httpRequest({
    hostname: target.hostname,
    port: target.port,
    path: target.pathname,
    method: 'POST',
    headers: {
      'content-type': send.contentType,
      'transfer-encoding': 'chunked',
      origin: target.origin,
    },
  })
  outgoing.on('error', () => undefined)
  outgoing.write(send.body.subarray(0, send.firstBytes))
  return { abandon: () => outgoing.destroy() }
}

/** A page a browser would run if it were served inline. */
const PHISHING_PAGE = Buffer.from(
  '<!DOCTYPE html><html><body><form action="https://login.example.net">Sign in again</form><script>document.cookie</script></body></html>',
  'utf8'
)

/** An SVG that carries a script. */
const SCRIPTED_SVG = Buffer.from(
  '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>fetch("/api/auth/get-session")</script><rect width="10" height="10"/></svg>',
  'utf8'
)

const pressKitApp = {
  name: 'press-office',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  buckets: [{ name: 'press' as const }, { name: 'clippings' as const, maxFileSize: 32_768 }],
  tables: [
    {
      id: 1,
      name: 'press_requests',
      fields: [
        { id: 1, name: 'email', type: 'email' as const, required: true },
        { id: 2, name: 'outlet', type: 'single-line-text' as const },
        { id: 3, name: 'headshot', type: 'single-attachment' as const, bucket: 'press' },
        { id: 4, name: 'logo', type: 'single-attachment' as const, bucket: 'press' },
        { id: 5, name: 'clippings', type: 'multiple-attachments' as const, bucket: 'clippings' },
      ],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'press-kit',
      title: 'Request a press kit',
      submitTo: { table: 'press_requests' },
      fields: [
        { kind: 'table-field' as const, column: 'email', required: true },
        { kind: 'table-field' as const, column: 'outlet' },
        {
          kind: 'table-field' as const,
          column: 'headshot',
          accept: 'image/*',
          maxFileSize: 65_536,
        },
        { kind: 'table-field' as const, column: 'logo', accept: 'image/png,image/svg+xml' },
        { kind: 'table-field' as const, column: 'clippings' },
      ],
    },
  ],
}

/** How many objects the storage catalog files under `bucket`. */
async function catalogCount(executeQuery: ExecuteQueryFn, bucket: string): Promise<number> {
  const result = await executeQuery(
    'SELECT count(*)::int AS n FROM system.file_storage_metadata WHERE bucket = $1',
    [bucket]
  )
  return Number((result.rows[0] as { readonly n: number } | undefined)?.n ?? 0)
}

/** The emails of the stored press requests, oldest first. */
async function storedRequests(executeQuery: ExecuteQueryFn): Promise<readonly string[]> {
  const result = await executeQuery('SELECT email FROM press_requests ORDER BY id')
  return (result.rows as ReadonlyArray<{ readonly email: string }>).map((row) => row.email)
}

/** The stored headshot metadata of the request sent from `email`. */
async function storedHeadshot(
  executeQuery: ExecuteQueryFn,
  email: string
): Promise<StoredFile | undefined> {
  const result = await executeQuery('SELECT headshot FROM press_requests WHERE email = $1', [email])
  const rows = result.rows as ReadonlyArray<{ readonly headshot: StoredFile | null }>
  return rows[0]?.headshot ?? undefined
}

/** Who the storage catalog says uploaded the object behind `stored`. */
async function uploaderOf(
  executeQuery: ExecuteQueryFn,
  stored: StoredFile
): Promise<string | null | undefined> {
  const result = await executeQuery(
    'SELECT key, uploaded_by_id FROM system.file_storage_metadata WHERE bucket = $1',
    ['press']
  )
  const rows = result.rows as ReadonlyArray<{
    readonly key: string
    readonly uploaded_by_id: string | null
  }>
  const row = rows.find((candidate) => stored.url.endsWith(candidate.key.split('/').at(-1)!))
  return row === undefined ? undefined : row.uploaded_by_id
}

test.describe('US-FORMS-FILE-UPLOADS: the server enforces what an attachment field declares', () => {
  test(
    'APP-FORMS-275: a hand-posted file whose declared type or content is HTML is refused on an image/* field with 400 naming the field, and nothing is stored',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the press office, whose headshot field accepts image/* only
      await startServerWithSchema(pressKitApp)

      // AND (control): a reporter sends a real PNG headshot
      const control = await request.post('/api/forms/press-kit/submissions', {
        multipart: {
          email: 'clara.nguyen@lemonde.example',
          outlet: 'Le Monde',
          headshot: { name: 'clara.png', mimeType: 'image/png', buffer: HEADSHOT },
        },
      })
      expect(control.status()).toBe(201)
      expect(await catalogCount(executeQuery, 'press')).toBe(1)

      // WHEN: a visitor posts a phishing page declared as text/html on the headshot field
      const declaredHtml = await request.post('/api/forms/press-kit/submissions', {
        multipart: {
          email: 'attacker@mailbox.example',
          headshot: { name: 'headshot.html', mimeType: 'text/html', buffer: PHISHING_PAGE },
        },
      })

      // THEN: it is refused as a validation error naming the field
      expect(declaredHtml.status()).toBe(400)
      expect(JSON.stringify(await declaredHtml.json())).toContain('headshot')

      // WHEN: the same page is renamed headshot.png and declared as image/png
      const disguisedHtml = await request.post('/api/forms/press-kit/submissions', {
        multipart: {
          email: 'attacker@mailbox.example',
          headshot: { name: 'headshot.png', mimeType: 'image/png', buffer: PHISHING_PAGE },
        },
      })

      // THEN: its content decides — it is refused the same way
      expect(disguisedHtml.status()).toBe(400)
      expect(JSON.stringify(await disguisedHtml.json())).toContain('headshot')

      // AND: nothing of either attempt was stored — no request, no object, no ledger row
      expect(await storedRequests(executeQuery)).toEqual(['clara.nguyen@lemonde.example'])
      expect(await catalogCount(executeQuery, 'press')).toBe(1)
      expect(await countSubmissionsByFormName(executeQuery, 'press-kit')).toBe(1)
    }
  )

  test(
    'APP-FORMS-276: an SVG is refused on an image/* field with 400 and nothing is stored, and is stored on a field that names image/svg+xml explicitly',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the press office — the headshot accepts image/*, the logo names
      // image/svg+xml explicitly
      await startServerWithSchema(pressKitApp)

      // WHEN: a visitor posts a scripted SVG as the headshot
      const svgHeadshot = await request.post('/api/forms/press-kit/submissions', {
        multipart: {
          email: 'attacker@mailbox.example',
          headshot: { name: 'headshot.svg', mimeType: 'image/svg+xml', buffer: SCRIPTED_SVG },
        },
      })

      // THEN: image/* does not admit a scriptable SVG — refused, naming the field
      expect(svgHeadshot.status()).toBe(400)
      expect(JSON.stringify(await svgHeadshot.json())).toContain('headshot')

      // WHEN: the same SVG is renamed headshot.png and declared as image/png
      const disguisedSvg = await request.post('/api/forms/press-kit/submissions', {
        multipart: {
          email: 'attacker@mailbox.example',
          headshot: { name: 'headshot.png', mimeType: 'image/png', buffer: SCRIPTED_SVG },
        },
      })

      // THEN: its content decides — refused the same way
      expect(disguisedSvg.status()).toBe(400)

      // AND: nothing was stored
      expect(await storedRequests(executeQuery)).toEqual([])
      expect(await catalogCount(executeQuery, 'press')).toBe(0)

      // WHEN (control): a design agency sends its SVG logo on the field that names it
      const svgLogo = await request.post('/api/forms/press-kit/submissions', {
        multipart: {
          email: 'studio@atelier-graphique.example',
          logo: { name: 'logo.svg', mimeType: 'image/svg+xml', buffer: SCRIPTED_SVG },
        },
      })

      // THEN: an explicit image/svg+xml entry admits it, and it is stored as SVG
      expect(svgLogo.status()).toBe(201)
      const logo = await executeQuery('SELECT logo FROM press_requests WHERE email = $1', [
        'studio@atelier-graphique.example',
      ])
      const stored = (logo.rows[0] as { readonly logo: StoredFile | null } | undefined)?.logo
      expect(stored?.mimeType).toBe('image/svg+xml')
      expect(await catalogCount(executeQuery, 'press')).toBe(1)
    }
  )

  test(
    "APP-FORMS-277: a hand-posted file above the field's maxFileSize, or above its bucket's limit, is refused with 413 naming the field and nothing is stored; a file of exactly the limit is stored",
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the press office — the headshot field caps files at 64 KiB, the
      // clippings bucket at 32 KiB
      await startServerWithSchema(pressKitApp)

      // WHEN (control): a reporter sends a headshot of exactly 64 KiB
      const atLimit = await request.post('/api/forms/press-kit/submissions', {
        multipart: {
          email: 'clara.nguyen@lemonde.example',
          headshot: { name: 'clara.png', mimeType: 'image/png', buffer: pngOfSize(65_536) },
        },
      })

      // THEN: the limit is the largest size accepted — it is stored
      expect(atLimit.status()).toBe(201)

      // WHEN: a visitor posts a 100 KiB headshot by hand
      const tooLarge = await request.post('/api/forms/press-kit/submissions', {
        multipart: {
          email: 'bulk@mailbox.example',
          headshot: { name: 'huge.png', mimeType: 'image/png', buffer: pngOfSize(102_400) },
        },
      })

      // THEN: it is refused as too large, naming the field
      expect(tooLarge.status()).toBe(413)
      expect(JSON.stringify(await tooLarge.json())).toContain('headshot')

      // WHEN: a visitor posts a 40 KiB clipping, a field with no limit of its
      // own whose bucket caps files at 32 KiB
      const overBucket = await request.post('/api/forms/press-kit/submissions', {
        multipart: {
          email: 'bulk@mailbox.example',
          clippings: { name: 'scan.png', mimeType: 'image/png', buffer: pngOfSize(40_960) },
        },
      })

      // THEN: the bucket's limit holds on the form road too
      expect(overBucket.status()).toBe(413)
      expect(JSON.stringify(await overBucket.json())).toContain('clippings')

      // AND: only the control request and its one object exist
      expect(await storedRequests(executeQuery)).toEqual(['clara.nguyen@lemonde.example'])
      expect(await catalogCount(executeQuery, 'press')).toBe(1)
      expect(await catalogCount(executeQuery, 'clippings')).toBe(0)
      expect(await countSubmissionsByFormName(executeQuery, 'press-kit')).toBe(1)
    }
  )

  test(
    "APP-FORMS-647: a file posted past the field's maxFileSize is refused with 413 while it is still arriving, without the server waiting for the rest of it, and nothing is stored",
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: the press office, whose headshot field caps files at 64 KiB
      const server = await startServerWithSchema(pressKitApp)

      // WHEN: a visitor posts a 4 MiB headshot by hand, its bytes arriving
      // 64 KiB at a time, with no Content-Length to judge it by in advance
      const sent = await postPaced({
        url: `${server.url}/api/forms/press-kit/submissions`,
        ...formBody(
          { email: 'bulk@mailbox.example' },
          { field: 'headshot', name: 'huge.png', type: 'image/png', bytes: pngOfSize(4_194_304) }
        ),
        chunkBytes: 65_536,
        intervalMs: 50,
        answerWithinMs: 30_000,
      })

      // THEN: it is refused as too large, naming the field
      expect(sent.status, sent.body).toBe(413)
      expect(sent.body).toContain('headshot')

      // AND: the answer came while the file was still arriving: the server
      // stopped reading once the limit was passed, rather than holding the
      // whole file before judging it
      expect(sent.finishedSending).toBe(false)
      expect(sent.bytesSent).toBeLessThan(2_097_152)

      // AND: nothing was stored
      expect(await storedRequests(executeQuery)).toEqual([])
      expect(await catalogCount(executeQuery, 'press')).toBe(0)
      expect(await countSubmissionsByFormName(executeQuery, 'press-kit')).toBe(0)
    }
  )

  test(
    'APP-FORMS-648: a submission with a file answered 504 keeps nothing once the answer is sent: no request, no stored file, no submission entry, and the same submission sent again is kept exactly once',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      test.setTimeout(60_000)
      // GIVEN: the press office on an instance whose API deadline is 2 seconds
      await startServerWithSchema(pressKitApp, { env: { API_TIMEOUT_MS: '2000' }, mode: 'spawn' })
      // AND: a database slow enough that writing a press request takes 4
      // seconds, so the deadline always answers before the write commits
      await holdInsertsOn(executeQuery, 'press_requests', 4)
      const submit = () =>
        request.post('/api/forms/press-kit/submissions', {
          timeout: 15_000,
          multipart: {
            email: 'clara.nguyen@lemonde.example',
            outlet: 'Le Monde',
            headshot: { name: 'clara.png', mimeType: 'image/png', buffer: HEADSHOT },
          },
        })

      // WHEN: a journalist sends her request with her headshot
      const cut = await submit()

      // THEN: she is told it failed: the API deadline answered 504
      expect(cut.status(), await cut.text()).toBe(504)

      // AND: once the database has finished, nothing of that submission was
      // kept: no request, no headshot in storage, no submission entry
      await waitForHeldInserts(executeQuery)
      expect(await storedRequests(executeQuery)).toEqual([])
      expect(await catalogCount(executeQuery, 'press')).toBe(0)
      expect(await countSubmissionsByFormName(executeQuery, 'press-kit')).toBe(0)

      // WHEN: the database is quick again and she sends the same request once more
      await releaseInsertsOn(executeQuery, 'press_requests')
      const retried = await submit()

      // THEN: it is kept, exactly once, with exactly one headshot
      expect(retried.status(), await retried.text()).toBe(201)
      expect(await storedRequests(executeQuery)).toEqual(['clara.nguyen@lemonde.example'])
      expect(await catalogCount(executeQuery, 'press')).toBe(1)
      expect(await countSubmissionsByFormName(executeQuery, 'press-kit')).toBe(1)
    }
  )

  test(
    'APP-FORMS-649: a file sent to a form counts the bytes other uploads still arriving have spooled: one that would take storage past STORAGE_MAX_TOTAL_SIZE with them is refused with 507 while it arrives, and nothing is stored',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: the press office, with an open newsroom bucket, on an instance
      // capped at 1 MiB of stored files
      const server = await startServerWithSchema(
        {
          ...pressKitApp,
          buckets: [
            ...pressKitApp.buckets,
            { name: 'newsroom' as const, permissions: { upload: 'all' as const } },
          ],
        },
        { env: { STORAGE_MAX_TOTAL_SIZE: String(1024 * 1024) } }
      )
      // AND: a 900 KiB video for the newsroom has 600 KiB on the server and is still arriving
      const footage = formBody(
        {},
        {
          field: 'file',
          name: 'interview.mp4',
          type: 'application/octet-stream',
          bytes: randomBytes(900 * 1024),
        }
      )
      const arriving = holdUploadArriving({
        url: `${server.url}/api/buckets/newsroom/files`,
        contentType: footage.contentType,
        body: footage.body,
        firstBytes: 600 * 1024,
      })
      await new Promise((resolve) => setTimeout(resolve, 500))

      try {
        // WHEN: a visitor sends the press-kit form with a 600 KiB logo, which
        // alone would fit the quota
        const sent = await postPaced({
          url: `${server.url}/api/forms/press-kit/submissions`,
          ...formBody(
            { email: 'desk@agence.example' },
            { field: 'logo', name: 'logo.png', type: 'image/png', bytes: pngOfSize(600 * 1024) }
          ),
          chunkBytes: 32_768,
          intervalMs: 40,
          answerWithinMs: 15_000,
        })

        // THEN: the form is refused as over the quota while the logo is still
        // arriving: the video's spooled bytes count against the room left
        expect(sent.status, sent.body).toBe(507)
        expect(sent.finishedSending).toBe(false)

        // AND: nothing of the submission was stored
        expect(await storedRequests(executeQuery)).toEqual([])
        expect(await catalogCount(executeQuery, 'press')).toBe(0)
        expect(await countSubmissionsByFormName(executeQuery, 'press-kit')).toBe(0)
      } finally {
        arriving.abandon()
      }
    }
  )

  test(
    'APP-FORMS-278: a file a signed-in visitor uploads through a form is catalogued against her, and an anonymous visitor’s names nobody',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the press office
      await startServerWithSchema(pressKitApp)

      // AND: an anonymous visitor sends a headshot
      const anonymous = await request.post('/api/forms/press-kit/submissions', {
        multipart: {
          email: 'walk-in@mailbox.example',
          headshot: { name: 'walk-in.png', mimeType: 'image/png', buffer: HEADSHOT },
        },
      })
      expect(anonymous.status()).toBe(201)

      // AND: Clara signs in and sends hers
      const { user: clara } = await createAuthenticatedUser({
        email: 'clara.nguyen@lemonde.example',
        password: 'PressOffice123!',
        name: 'Clara Nguyen',
      })
      const signedIn = await request.post('/api/forms/press-kit/submissions', {
        multipart: {
          email: 'clara.nguyen@lemonde.example',
          headshot: { name: 'clara.png', mimeType: 'image/png', buffer: HEADSHOT },
        },
      })
      expect(signedIn.status()).toBe(201)

      // WHEN: the storage catalog is read for both objects
      const walkIn = await storedHeadshot(executeQuery, 'walk-in@mailbox.example')
      const claras = await storedHeadshot(executeQuery, 'clara.nguyen@lemonde.example')
      expect(walkIn).toBeDefined()
      expect(claras).toBeDefined()

      // THEN: Clara's object names her as its uploader — what erasure removes her files by
      expect(await uploaderOf(executeQuery, claras!)).toBe(clara.id)

      // AND: the anonymous object is catalogued, and names nobody
      expect(await uploaderOf(executeQuery, walkIn!)).toBeNull()
    }
  )

  test(
    "APP-FORMS-282: when storage fails during a form upload the visitor gets 500 with a generic message carrying none of the storage layer's text, the cause is logged on the server, and nothing is stored",
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery, serverOutput }) => {
      // GIVEN: the press office, with its object store pointed at a bucket that does not exist
      const missingBucket = 'press-office-gone-' + Date.now()
      await startServerWithSchema(pressKitApp, { env: { STORAGE_S3_BUCKET: missingBucket } })
      const bootOutput = serverOutput()

      // WHEN: an anonymous reporter sends a headshot
      const response = await request.post('/api/forms/press-kit/submissions', {
        multipart: {
          email: 'clara.nguyen@lemonde.example',
          headshot: { name: 'clara.png', mimeType: 'image/png', buffer: HEADSHOT },
        },
      })

      // THEN: the server's own fault is a 500 with a generic upload error
      expect(response.status()).toBe(500)
      const body = (await response.json()) as { readonly error: string; readonly message: string }
      expect(body.error).toBe('upload_failed')
      expect(body.message.length).toBeGreaterThan(0)

      // AND: nothing of the storage layer reaches the visitor
      const answered = JSON.stringify(body)
      expect(answered).not.toContain(missingBucket)
      expect(answered).not.toMatch(/NoSuchBucket|StorageError|S3|ECONN|endpoint|Upload failed for/i)

      // AND: the operator finds the cause in the server log, written for this
      // request — read only what was logged after it, since the boot warning
      // already names the missing bucket (APP-BUCKETS-VALID-001)
      const loggedForRequest = serverOutput().slice(bootOutput.length)
      expect(loggedForRequest).toContain('press-kit')
      expect(loggedForRequest).toContain('StorageError')

      // AND: nothing was stored
      expect(await storedRequests(executeQuery)).toEqual([])
      expect(await countSubmissionsByFormName(executeQuery, 'press-kit')).toBe(0)
    }
  )

  // The picker and the server must answer the same question. Since the server
  // refuses markup that a wildcard never names (APP-FORMS-276), an SVG picked
  // on an `image/*` field is a file the submit will reject — so the page must
  // refuse it at the moment it is picked, with the field's own message, rather
  // than let the visitor fill the rest of the form and lose it at submit.
  test(
    'APP-FORMS-283: the page refuses an SVG picked on an image/* field before anything is uploaded, and keeps it on a field that names image/svg+xml',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the press office form — a headshot accepting image/* and a logo
      // naming image/png and image/svg+xml explicitly
      await startServerWithSchema(pressKitApp)
      const uploads: string[] = []
      page.on('request', (r) => {
        if (r.url().includes('/api/forms/press-kit/submissions')) uploads.push(r.method())
      })
      await page.goto('/forms/press-kit')
      const headshot = page.locator('input[type="file"][name="headshot"]')
      const logo = page.locator('input[type="file"][name="logo"]')
      await expect(headshot).toHaveAttribute('accept', 'image/*')

      // POSITIVE CONTROL: a PNG headshot is kept with no error, so the refusal
      // below is about the SVG and not about the picker refusing everything
      await headshot.setInputFiles({ name: 'clara.png', mimeType: 'image/png', buffer: HEADSHOT })
      await expect(page.getByText(/File type not accepted/)).toHaveCount(0)

      // WHEN: the visitor picks an SVG for the headshot
      await headshot.setInputFiles({
        name: 'headshot.svg',
        mimeType: 'image/svg+xml',
        buffer: SCRIPTED_SVG,
      })

      // THEN: the field says at once that the type is not accepted — the same
      // answer the server gives — and nothing has been sent
      await expect(page.getByText(/File type not accepted/)).toBeVisible()
      expect(uploads).toEqual([])

      // AND: the same SVG on the logo, which names image/svg+xml, is kept
      await headshot.setInputFiles({ name: 'clara.png', mimeType: 'image/png', buffer: HEADSHOT })
      await logo.setInputFiles({
        name: 'logo.svg',
        mimeType: 'image/svg+xml',
        buffer: SCRIPTED_SVG,
      })
      await expect(page.getByText(/File type not accepted/)).toHaveCount(0)
    }
  )
})

// ============================================================================
// `image/jpg` names a JPEG (APP-FORMS-290, APP-FORMS-291)
//
// `image/jpg` is not a registered type, but it is how authors commonly write "a JPEG",
// and every browser reports a picked `.jpg` as `image/jpeg`. A field declaring `accept:
// image/jpg` therefore admits a JPEG in the page and at submit. The server folds legacy
// audio spellings to their registered type; `image/jpg` and the old progressive
// `image/pjpeg` fold to `image/jpeg` the same way, in the page's picker and in the
// server's check alike. The alias widens nothing: a PNG is still not a JPEG.
// ============================================================================

/** The JPEG start-of-image and JFIF header, then `size - 20` bytes of payload. */
const jpegOfSize = (size: number): Buffer =>
  Buffer.concat([
    Buffer.from([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00,
      0x01, 0x00, 0x01, 0x00, 0x00,
    ]),
    Buffer.alloc(size - 20, 0x2a),
  ])

/** A site photo as a phone camera saves it. */
const SITE_PHOTO = jpegOfSize(4096)

/** A roofing contractor's site inspection report, whose photo field names `image/jpg`. */
const siteInspectionApp = {
  name: 'site-inspections',
  buckets: [{ name: 'site-photos' as const }],
  tables: [
    {
      id: 1,
      name: 'inspections',
      fields: [
        { id: 1, name: 'address', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'photo', type: 'single-attachment' as const, bucket: 'site-photos' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'site-inspection',
      title: 'Site inspection report',
      submitTo: { table: 'inspections' },
      fields: [
        { kind: 'table-field' as const, column: 'address', label: 'Site address', required: true },
        { kind: 'table-field' as const, column: 'photo', label: 'Roof photo', accept: 'image/jpg' },
      ],
    },
  ],
}

/** The stored photo metadata of the inspection at `address`. */
async function storedPhoto(
  executeQuery: ExecuteQueryFn,
  address: string
): Promise<StoredFile | undefined> {
  const result = await executeQuery('SELECT photo FROM inspections WHERE address = $1', [address])
  const rows = result.rows as ReadonlyArray<{ readonly photo: StoredFile | null }>
  return rows[0]?.photo ?? undefined
}

test.describe('US-FORMS-FILE-UPLOADS: image/jpg names a JPEG', () => {
  test(
    'APP-FORMS-290: a JPEG picked on a field that accepts image/jpg is kept by the page and stored as image/jpeg on submit, while a PNG is still refused',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the site inspection form, whose roof photo accepts image/jpg
      await startServerWithSchema(siteInspectionApp)
      await page.goto('/forms/site-inspection')
      const photo = page.locator('input[type="file"][name="photo"]')

      // AND: the file dialog is offered the registered type, which a browser
      // maps to the .jpg and .jpeg extensions
      await expect(photo).toHaveAttribute('accept', 'image/jpeg')

      // WHEN: the inspector picks the JPEG her phone took
      const roofJpeg = {
        name: 'roof-north-slope.jpg',
        mimeType: 'image/jpeg',
        buffer: SITE_PHOTO,
      }
      await photo.setInputFiles(roofJpeg)

      // THEN: the page keeps it with no error
      await expect(page.getByTestId('file-chip-roof-north-slope.jpg')).toBeVisible()
      await expect(page.getByText(/File type not accepted/)).toHaveCount(0)

      // AND (negative control): a PNG picked instead is refused at once, so the
      // picker still judges the type rather than admitting everything
      await photo.setInputFiles({ name: 'roof.png', mimeType: 'image/png', buffer: HEADSHOT })
      await expect(page.getByText(/File type not accepted/)).toBeVisible()

      // WHEN: she picks the JPEG again
      await photo.setInputFiles(roofJpeg)
      await expect(page.getByTestId('file-chip-roof-north-slope.jpg')).toBeVisible()
      await expect(page.getByText(/File type not accepted/)).toHaveCount(0)

      // WHEN: she fills the address and sends the report
      await page.getByLabel('Site address').fill('14 rue des Tanneurs Rêveurs, Lyon')
      const submitted = page.waitForResponse(
        (response) =>
          response.url().includes('/api/forms/site-inspection/submissions') &&
          response.request().method() === 'POST'
      )
      await page.getByRole('button', { name: /submit/i }).click()

      // THEN: the server accepts it and stores the photo as a JPEG
      expect((await submitted).status()).toBe(201)
      const stored = await storedPhoto(executeQuery, '14 rue des Tanneurs Rêveurs, Lyon')
      expect(stored?.name).toBe('roof-north-slope.jpg')
      expect(stored?.mimeType).toBe('image/jpeg')
      expect(stored?.size).toBe(SITE_PHOTO.length)
    }
  )

  test(
    'APP-FORMS-291: the server accepts a JPEG sent as image/jpeg or image/pjpeg on a field that accepts image/jpg, and refuses a PNG there with 400 naming the field',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the site inspection form, whose roof photo accepts image/jpg
      await startServerWithSchema(siteInspectionApp)

      // WHEN: an inspector's app posts a JPEG declared image/jpeg
      const jpeg = await request.post('/api/forms/site-inspection/submissions', {
        multipart: {
          address: '14 rue des Tanneurs Rêveurs, Lyon',
          photo: { name: 'roof.jpg', mimeType: 'image/jpeg', buffer: SITE_PHOTO },
        },
      })

      // THEN: it is stored as a JPEG
      expect(jpeg.status()).toBe(201)
      expect((await storedPhoto(executeQuery, '14 rue des Tanneurs Rêveurs, Lyon'))?.mimeType).toBe(
        'image/jpeg'
      )

      // WHEN: an older camera app posts a JPEG declared with the progressive spelling
      const progressive = await request.post('/api/forms/site-inspection/submissions', {
        multipart: {
          address: '3 place du Chapeau Pointu, Lyon',
          photo: { name: 'chimney.jpg', mimeType: 'image/pjpeg', buffer: SITE_PHOTO },
        },
      })

      // THEN: it is stored under the registered type
      expect(progressive.status()).toBe(201)
      expect((await storedPhoto(executeQuery, '3 place du Chapeau Pointu, Lyon'))?.mimeType).toBe(
        'image/jpeg'
      )

      // WHEN: someone posts a PNG on the same field
      const png = await request.post('/api/forms/site-inspection/submissions', {
        multipart: {
          address: '9 quai du Canard Boiteux, Lyon',
          photo: { name: 'roof.png', mimeType: 'image/png', buffer: HEADSHOT },
        },
      })

      // THEN: it is refused as a validation error naming the field, and not stored
      expect(png.status()).toBe(400)
      expect(JSON.stringify(await png.json())).toContain('photo')
      const { rows } = await executeQuery('SELECT address FROM inspections ORDER BY id')
      expect(rows).toEqual([
        { address: '14 rue des Tanneurs Rêveurs, Lyon' },
        { address: '3 place du Chapeau Pointu, Lyon' },
      ])
    }
  )
})

// ============================================================================
// A form stores files only for the fields it declares (APP-FORMS-383…386)
//
// The rule: a file part is admitted only under a field the form
// declares AND that takes a file (a standalone `attachment` input, or a
// table-bound field over a `single-attachment` / `multiple-attachments`
// column). Any other file part refuses the whole submission with 400, one
// neutral text that does not repeat the posted name, before anything is
// stored. A declared attachment field left empty is still fine.
// ============================================================================

/** A file nobody asked for: three megabytes of opaque bytes. */
const OPAQUE_BLOB = Buffer.alloc(3 * 1024 * 1024, 0x5a)

/** How many objects the storage catalog holds, every bucket together. */
async function catalogTotal(executeQuery: ExecuteQueryFn): Promise<number> {
  const result = await executeQuery('SELECT count(*)::int AS n FROM system.file_storage_metadata')
  return Number((result.rows[0] as { readonly n: number } | undefined)?.n ?? 0)
}

/** The `message` of a JSON refusal, or `undefined` when the body carries none. */
async function refusalMessage(response: APIResponse): Promise<string | undefined> {
  const body = (await response.json()) as { readonly message?: unknown }
  return typeof body.message === 'string' ? body.message : undefined
}

test.describe('US-FORMS-FILE-UPLOADS: a form stores files only for the fields it declares', () => {
  test(
    'APP-FORMS-383: a file posted under a name the form does not declare, under a declared field that takes no file, or under an indexed undeclared name refuses the whole submission with 400 and one neutral message that does not repeat the name, and nothing is stored',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the press office, whose form declares a headshot, a logo and
      // clippings as files, and an email and an outlet as text
      await startServerWithSchema(pressKitApp)

      // AND (control): a declared attachment field may be left empty
      const textOnly = await request.post('/api/forms/press-kit/submissions', {
        multipart: { email: 'ines.moreau@liberation.example', outlet: 'Libération' },
      })
      expect(textOnly.status()).toBe(201)

      // AND (control): a headshot on the declared headshot field is stored
      const declared = await request.post('/api/forms/press-kit/submissions', {
        multipart: {
          email: 'clara.nguyen@lemonde.example',
          headshot: { name: 'clara.png', mimeType: 'image/png', buffer: HEADSHOT },
        },
      })
      expect(declared.status()).toBe(201)
      expect(await catalogTotal(executeQuery)).toBe(1)

      // WHEN: a visitor sends a valid headshot AND an extra file under `cv`,
      // a name the form does not declare
      const strayName = await request.post('/api/forms/press-kit/submissions', {
        multipart: {
          email: 'visitor@mailbox.example',
          headshot: { name: 'visitor.png', mimeType: 'image/png', buffer: HEADSHOT },
          cv: { name: 'cv.bin', mimeType: 'application/octet-stream', buffer: OPAQUE_BLOB },
        },
      })

      // THEN: the whole submission is refused as a validation error that does
      // not repeat the posted name
      expect(strayName.status()).toBe(400)
      const strayNameMessage = await refusalMessage(strayName)
      expect(strayNameMessage).toBeDefined()
      expect(JSON.stringify(await strayName.json())).not.toContain('cv')

      // WHEN: a file is sent under `outlet`, a declared field that takes text
      const textField = await request.post('/api/forms/press-kit/submissions', {
        multipart: {
          email: 'visitor@mailbox.example',
          outlet: { name: 'outlet.html', mimeType: 'text/html', buffer: PHISHING_PAGE },
        },
      })

      // THEN: it is refused with the same message
      expect(textField.status()).toBe(400)
      expect(await refusalMessage(textField)).toBe(strayNameMessage)

      // WHEN: a file is sent under an indexed undeclared name, `portfolio[0]`
      const indexed = await request.post('/api/forms/press-kit/submissions', {
        multipart: {
          email: 'visitor@mailbox.example',
          'portfolio[0]': { name: 'p.bin', mimeType: 'application/octet-stream', buffer: HEADSHOT },
        },
      })

      // THEN: it is refused with the same message
      expect(indexed.status()).toBe(400)
      expect(await refusalMessage(indexed)).toBe(strayNameMessage)

      // AND: none of the three attempts stored an object, a request or a ledger
      // row — not even the valid headshot that travelled with the stray file
      expect(await catalogTotal(executeQuery)).toBe(1)
      expect(await storedRequests(executeQuery)).toEqual([
        'ines.moreau@liberation.example',
        'clara.nguyen@lemonde.example',
      ])
      expect(await countSubmissionsByFormName(executeQuery, 'press-kit')).toBe(2)
    }
  )

  test(
    'APP-FORMS-384: on an app with no auth and no bucket, a public form with no attachment field refuses an anonymous submission carrying files with 400 and stores nothing, not even in the built-in system bucket',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: a one-question feedback app — no auth, no bucket, a public form
      // whose only field is a short text
      await startServerWithSchema({
        name: 'quick-feedback',
        tables: [
          {
            id: 1,
            name: 'pings',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' as const, required: true }],
          },
        ],
        forms: [
          {
            id: 1,
            name: 'ping',
            title: 'Tell us in one line',
            submitTo: { table: 'pings' },
            fields: [{ kind: 'table-field' as const, column: 'title', required: true }],
          },
        ],
      })

      // AND (control): the one-line answer itself is accepted
      const answer = await request.post('/api/forms/ping/submissions', {
        multipart: { title: 'The new opening hours are clearer' },
      })
      expect(answer.status()).toBe(201)

      // WHEN: an anonymous visitor posts the same answer with two files under
      // names the form never declared — an opaque blob and an HTML page
      const withFiles = await request.post('/api/forms/ping/submissions', {
        multipart: {
          title: 'x',
          junk: { name: 'blob.bin', mimeType: 'application/octet-stream', buffer: OPAQUE_BLOB },
          junk2: { name: 'evil.html', mimeType: 'text/html', buffer: PHISHING_PAGE },
        },
      })

      // THEN: the submission is refused as a validation error naming neither part
      expect(withFiles.status()).toBe(400)
      const body = JSON.stringify(await withFiles.json())
      expect(body).not.toContain('junk')

      // AND: no object exists in any bucket, the built-in system bucket included,
      // and the refused answer left no row and no ledger entry
      expect(await catalogTotal(executeQuery)).toBe(0)
      const rows = await executeQuery('SELECT title FROM pings ORDER BY id')
      expect((rows.rows as ReadonlyArray<{ readonly title: string }>).map((r) => r.title)).toEqual([
        'The new opening hours are clearer',
      ])
      expect(await countSubmissionsByFormName(executeQuery, 'ping')).toBe(1)
    }
  )

  test(
    'APP-FORMS-385: through its edit link, a submission takes a new file on its declared attachment field, but an edit carrying a file under any other name is refused with 400 and changes and stores nothing',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: a conference call for talks whose slides travel with the
      // proposal, and whose speakers may correct a proposal for 48 hours
      await startServerWithSchema({
        name: 'call-for-talks',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        buckets: [{ name: 'talks' as const }],
        tables: [
          {
            id: 1,
            name: 'proposals',
            fields: [
              { id: 1, name: 'speaker', type: 'single-line-text' as const, required: true },
              { id: 2, name: 'talk_title', type: 'single-line-text' as const, required: true },
              { id: 3, name: 'slides', type: 'single-attachment' as const, bucket: 'talks' },
            ],
          },
        ],
        forms: [
          {
            id: 1,
            name: 'propose-a-talk',
            title: 'Propose a talk',
            submitTo: { table: 'proposals' },
            editAfterSubmit: { window: '48h' },
            fields: [
              { kind: 'table-field' as const, column: 'speaker', required: true },
              { kind: 'table-field' as const, column: 'talk_title', required: true },
              { kind: 'table-field' as const, column: 'slides', accept: 'application/pdf' },
            ],
          },
        ],
      })
      const proposal = await request.post('/api/forms/propose-a-talk/submissions', {
        data: { speaker: 'Amara Diallo', talk_title: 'Open data in small towns' },
      })
      expect(proposal.status()).toBe(201)
      const { editUrl } = (await proposal.json()) as { readonly editUrl: string }
      const token = editUrl.split('/').at(-1)!
      const editEndpoint = `/api/forms/propose-a-talk/submissions/edit/${token}`
      const slidesPdf = Buffer.from('%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n')

      // WHEN: the speaker corrects her title and sends an extra file under
      // `notes`, a name the form does not declare
      const stray = await request.post(editEndpoint, {
        multipart: {
          speaker: 'Amara Diallo',
          talk_title: 'Open data in small towns, revisited',
          notes: { name: 'notes.bin', mimeType: 'application/octet-stream', buffer: OPAQUE_BLOB },
        },
      })

      // THEN: the edit is refused as a validation error that does not repeat the
      // name, the proposal keeps its title, and nothing was stored
      expect(stray.status()).toBe(400)
      expect(JSON.stringify(await stray.json())).not.toContain('notes')
      const unchanged = await executeQuery('SELECT talk_title FROM proposals')
      expect(unchanged.rows).toEqual([{ talk_title: 'Open data in small towns' }])
      expect(await catalogTotal(executeQuery)).toBe(0)

      // WHEN (control): she adds her slides on the declared slides field
      const withSlides = await request.post(editEndpoint, {
        multipart: {
          speaker: 'Amara Diallo',
          talk_title: 'Open data in small towns, revisited',
          slides: { name: 'slides.pdf', mimeType: 'application/pdf', buffer: slidesPdf },
        },
      })

      // THEN: the edit is accepted and the slides are stored in the talks bucket
      expect(withSlides.status()).toBe(200)
      expect(await catalogCount(executeQuery, 'talks')).toBe(1)
      const edited = await executeQuery('SELECT talk_title FROM proposals')
      expect(edited.rows).toEqual([{ talk_title: 'Open data in small towns, revisited' }])
    }
  )

  test(
    'APP-FORMS-386: a set STORAGE_MAX_TOTAL_SIZE applies to form uploads as to bucket uploads: a submission whose files would pass the total is refused with 507 and stores nothing',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the press office, run by an operator who caps total storage at
      // 100,000 bytes
      await startServerWithSchema(pressKitApp, { env: { STORAGE_MAX_TOTAL_SIZE: '100000' } })
      const portrait = pngOfSize(60_000)

      // AND (control): a first 60,000-byte headshot fits and is stored
      const first = await request.post('/api/forms/press-kit/submissions', {
        multipart: {
          email: 'clara.nguyen@lemonde.example',
          headshot: { name: 'clara.png', mimeType: 'image/png', buffer: portrait },
        },
      })
      expect(first.status()).toBe(201)
      expect(await catalogTotal(executeQuery)).toBe(1)

      // WHEN: a second reporter sends another 60,000-byte headshot, which the
      // field's own 65,536-byte limit allows but the total cap does not
      const second = await request.post('/api/forms/press-kit/submissions', {
        multipart: {
          email: 'yusuf.kaya@ouest-france.example',
          headshot: { name: 'yusuf.png', mimeType: 'image/png', buffer: portrait },
        },
      })

      // THEN: it is refused as insufficient storage, the bucket endpoint's answer
      expect(second.status()).toBe(507)
      expect(await second.json()).toHaveProperty('error')

      // AND: nothing of it was stored — no object, no request, no ledger row
      expect(await catalogTotal(executeQuery)).toBe(1)
      expect(await storedRequests(executeQuery)).toEqual(['clara.nguyen@lemonde.example'])
      expect(await countSubmissionsByFormName(executeQuery, 'press-kit')).toBe(1)
    }
  )

  test(
    'APP-FORMS-387: on an app with no auth, a visitor cannot delete or replace a file submitted through a form: the files API answers 404 and the attachment keeps its bytes',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery, storage }) => {
      // GIVEN: a no-auth lost-and-found desk whose report form takes a photo of
      // the item, stored in the built-in system bucket (the field names no bucket)
      await startServerWithSchema({
        name: 'lost-and-found-desk',
        tables: [
          {
            id: 1,
            name: 'found_items',
            fields: [
              { id: 1, name: 'description', type: 'single-line-text' as const, required: true },
              { id: 2, name: 'photo', type: 'single-attachment' as const },
            ],
          },
        ],
        forms: [
          {
            id: 1,
            name: 'report-found-item',
            title: 'Report a found item',
            submitTo: { table: 'found_items' },
            fields: [
              { kind: 'table-field' as const, column: 'description', required: true },
              { kind: 'table-field' as const, column: 'photo', accept: 'image/*' },
            ],
          },
        ],
      })
      const photo = pngOfSize(1024)
      const report = await request.post('/api/forms/report-found-item/submissions', {
        multipart: {
          description: 'Blue umbrella left on platform 2',
          photo: { name: 'umbrella.png', mimeType: 'image/png', buffer: photo },
        },
      })
      expect(report.status()).toBe(201)
      const catalogued = await executeQuery(
        'SELECT key FROM system.file_storage_metadata WHERE bucket = $1',
        ['system']
      )
      const keys = (catalogued.rows as ReadonlyArray<{ readonly key: string }>).map((r) => r.key)
      expect(keys).toHaveLength(1)
      const key = keys[0]!

      // WHEN: another visitor deletes the photo through the files API
      const removal = await request.delete(`/api/buckets/system/files/${key}`)

      // THEN: refused with a 404, and the photo is still stored
      expect(removal.status()).toBe(404)
      await storage.assertFileExists(key)

      // WHEN: he uploads his own image at the photo's key
      const replacement = await request.post('/api/buckets/system/files', {
        multipart: {
          file: { name: 'umbrella.png', mimeType: 'image/png', buffer: pngOfSize(512) },
          path: key,
        },
      })

      // THEN: refused with a 404, and the photo keeps the bytes the reporter sent
      expect(replacement.status()).toBe(404)
      const stored = await storage.getFile(key)
      expect(stored.content.equals(photo)).toBe(true)
    }
  )
})

/**
 * One picker per attachment field (APP-FORMS-473…477, DEC-1365).
 *
 * A meter-reading form a field technician fills on site: the index she reads,
 * a photo of the meter, and the documents she attaches. The picker's DOM
 * contract these specs fix:
 *   - the browser's `input[type="file"]` stays in the page, visually hidden
 *     (`sr-only`, a 1 px box), labelled by the field label, and the one tab
 *     stop of the picker
 *   - without `dropZone`, one visible button (the `<label>` of that input)
 *     worded `pickerLabel` or `form.chooseFile` / `form.chooseFiles`, then a
 *     status line `[data-form-file-status="<field>"]` the input names in its
 *     `aria-describedby`
 *   - with `dropZone: true`, the zone `[data-form-dropzone="<field>"]` is the
 *     only visible picker
 */
const relevesTable = {
  id: 1,
  name: 'releves',
  fields: [
    { id: 1, name: 'index_compteur', type: 'integer' as const, required: true },
    { id: 2, name: 'photo', type: 'single-attachment' as const, bucket: 'releves' },
    { id: 3, name: 'annexes', type: 'multiple-attachments' as const, bucket: 'releves' },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

const frenchOnly = {
  default: 'fr',
  supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const }],
  translations: { fr: { takeMeterPhoto: 'Photographier le compteur' } },
}

/** The meter-reading form, its photo and annexes fields shaped by `photo` and `annexes`. */
const meterReadingApp = ({
  languages,
  photo = {},
  annexes = {},
}: {
  readonly languages?: typeof frenchOnly
  readonly photo?: Readonly<Record<string, unknown>>
  readonly annexes?: Readonly<Record<string, unknown>>
}) => ({
  name: 'releves-compteurs',
  buckets: [{ name: 'releves' as const }],
  ...(languages === undefined ? {} : { languages }),
  tables: [relevesTable],
  forms: [
    {
      id: 1,
      name: 'releve-compteur',
      title: 'Relevé de compteur',
      submitTo: { table: 'releves' },
      fields: [
        { kind: 'table-field' as const, column: 'index_compteur', label: 'Index relevé' },
        { kind: 'table-field' as const, column: 'photo', label: 'Photo du compteur', ...photo },
        { kind: 'table-field' as const, column: 'annexes', label: 'Annexes', ...annexes },
      ] as never,
    },
  ],
})

/** The rendered box of a file input is the 1 px `sr-only` box, never a drawn control. */
async function expectVisuallyHiddenButPresent(input: Locator): Promise<void> {
  await expect(input).toBeAttached()
  const box = await input.boundingBox()
  expect(box, 'the hidden file input keeps a box: it is not display:none').not.toBeNull()
  expect(box!.width, 'the file input is hidden from view').toBeLessThanOrEqual(1)
  expect(box!.height, 'the file input is hidden from view').toBeLessThanOrEqual(1)
  const style = await input.evaluate((el) => {
    const computed = getComputedStyle(el)
    return { display: computed.display, visibility: computed.visibility }
  })
  expect(style.display).not.toBe('none')
  expect(style.visibility).not.toBe('hidden')
}

/** Validate `config` with the CLI and assert it is refused with every phrase in `mustSay`. */
async function expectValidateRefuses(
  config: Readonly<Record<string, unknown>>,
  mustSay: readonly string[]
): Promise<void> {
  const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const result = await captureCliCommand('validate', [configPath])
    expect(result.exitCode).toBe(1)
    for (const phrase of mustSay) expect(result.stderr).toContain(phrase)
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/** Validate `config` with the CLI and assert it is accepted (the positive control). */
async function expectValidateAccepts(config: Readonly<Record<string, unknown>>): Promise<void> {
  const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const result = await captureCliCommand('validate', [configPath])
    expect(result.stderr).toBe('')
    expect(result.exitCode).toBe(0)
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/** A page drawing a meter-photo `file-upload`, `component` merged over it. */
const fileUploadPage = (component: Readonly<Record<string, unknown>>) => ({
  name: 'releves-compteurs',
  buckets: [{ name: 'releves' }],
  pages: [
    {
      name: 'envoi',
      path: '/envoi',
      components: [
        {
          type: 'file-upload',
          props: { id: 'photo-compteur', 'aria-label': 'Photo du compteur' },
          accept: 'image/*',
          uploadAction: '/api/buckets/releves/files',
          ...component,
        },
      ],
    },
  ],
})

test.describe('US-FORMS-FILE-UPLOADS: one picker per attachment field', () => {
  test(
    'APP-FORMS-473: without dropZone, an attachment field draws one picker in the page language, its browser file input hidden from view but still labelled, the one tab stop, and described by a status line that names the picked file',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the meter-reading form, served in French, its photo field with no drop zone
      await startServerWithSchema(meterReadingApp({ languages: frenchOnly }))
      await page.goto('/forms/releve-compteur')
      const field = page.locator('[data-field-name="photo"]')
      const input = page.locator('input[type="file"][name="photo"]')

      // THEN: the browser's file input is still the field's labelled control,
      // hidden from view rather than drawn full width
      await expect(page.getByLabel('Photo du compteur', { exact: true })).toHaveAttribute(
        'type',
        'file'
      )
      await expectVisuallyHiddenButPresent(input)

      // AND: one button, worded in French, is the only picker drawn
      const button = field.getByText('Choisir un fichier', { exact: true })
      await expect(button).toBeVisible()
      await expect(field.getByText(/Choose|Parcourir/)).toHaveCount(0)

      // AND: a status line says no file is picked, and the input names it as its description
      const status = page.locator('[data-form-file-status="photo"]')
      await expect(status).toHaveText('Aucun fichier')
      await expect(status).toHaveAttribute('id', /\S/)
      const statusId = await status.evaluate((el) => el.id)
      await expect(input).toHaveAttribute(
        'aria-describedby',
        new RegExp(`(^|\\s)${statusId}(\\s|$)`)
      )

      // WHEN: the technician tabs out of the index field
      await page.locator('input[name="index_compteur"]').focus()
      await page.keyboard.press('Tab')

      // THEN: the hidden file input takes the focus: the picker is one tab stop
      await expect(input).toBeFocused()

      // WHEN: she presses the button and picks the photo of the meter
      const chooser = page.waitForEvent('filechooser')
      await button.click()
      await (
        await chooser
      ).setFiles({ name: 'compteur-0412.png', mimeType: 'image/png', buffer: pngOfSize(2048) })

      // THEN: the status line names the picked file
      await expect(status).toHaveText('compteur-0412.png')
    }
  )

  test(
    'APP-FORMS-474: a field that takes several files reads Choose files on its button, and its status line counts the files once several are picked',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the meter-reading form in English, its annexes field over a
      // multiple-attachments column
      await startServerWithSchema(meterReadingApp({}))
      await page.goto('/forms/releve-compteur')
      const field = page.locator('[data-field-name="annexes"]')
      const status = page.locator('[data-form-file-status="annexes"]')

      // THEN: the button says the field takes several files, and nothing is picked yet
      await expect(field.getByText('Choose files', { exact: true })).toBeVisible()
      await expect(field.getByText('Choose file', { exact: true })).toHaveCount(0)
      await expect(status).toHaveText('No file chosen')

      // WHEN: the technician attaches the site report, the delivery note and a sketch
      await page.locator('input[type="file"][name="annexes"]').setInputFiles([
        {
          name: 'rapport-visite.pdf',
          mimeType: 'application/pdf',
          buffer: Buffer.from('%PDF-1.4 rapport'),
        },
        {
          name: 'bon-livraison.pdf',
          mimeType: 'application/pdf',
          buffer: Buffer.from('%PDF-1.4 bon'),
        },
        { name: 'croquis.png', mimeType: 'image/png', buffer: pngOfSize(1024) },
      ])

      // THEN: the status line counts them rather than naming one
      await expect(status).toHaveText('3 files')
    }
  )

  test(
    'APP-FORMS-475: with dropZone the drop zone is the field only visible picker: clicking it opens the file chooser, no button or browser file control is drawn beside it, and the file picked through it is listed',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the French meter-reading form, its photo field drawn as a drop zone
      await startServerWithSchema(
        meterReadingApp({ languages: frenchOnly, photo: { dropZone: true } })
      )
      await page.goto('/forms/releve-compteur')
      const field = page.locator('[data-field-name="photo"]')
      const zone = page.locator('[data-form-dropzone="photo"]')

      // THEN: the zone invites in French, and is the only picker drawn: no
      // picker button beside it, and the browser's file input hidden from view
      await expect(zone).toBeVisible()
      await expect(zone).toContainText('Déposez des fichiers ici ou cliquez pour parcourir')
      await expect(field.getByText('Choisir un fichier', { exact: true })).toHaveCount(0)
      await expectVisuallyHiddenButPresent(page.locator('input[type="file"][name="photo"]'))

      // WHEN: the technician clicks the zone and picks the photo of the meter
      const chooser = page.waitForEvent('filechooser')
      await zone.click()
      await (
        await chooser
      ).setFiles({ name: 'compteur-0412.png', mimeType: 'image/png', buffer: pngOfSize(2048) })

      // THEN: the photo is listed on the field
      await expect(page.locator('[data-form-file-chips="photo"]')).toContainText(
        'compteur-0412.png'
      )
    }
  )

  test(
    'APP-FORMS-476: pickerLabel renames the picker button, and a $t: key there is read in the page language',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the French meter-reading form, its photo button named by a
      // translation key and its annexes button by a literal label
      await startServerWithSchema(
        meterReadingApp({
          languages: frenchOnly,
          photo: { pickerLabel: '$t:takeMeterPhoto' },
          annexes: { pickerLabel: 'Joindre le rapport' },
        })
      )

      // WHEN: the technician opens the form
      await page.goto('/forms/releve-compteur')

      // THEN: each button reads its own label, in place of the engine's words
      const photo = page.locator('[data-field-name="photo"]')
      await expect(photo.getByText('Photographier le compteur', { exact: true })).toBeVisible()
      await expect(photo.getByText('Choisir un fichier', { exact: true })).toHaveCount(0)
      await expect(photo).not.toContainText('$t:')
      const annexes = page.locator('[data-field-name="annexes"]')
      await expect(annexes.getByText('Joindre le rapport', { exact: true })).toBeVisible()
      await expect(annexes.getByText('Choisir des fichiers', { exact: true })).toHaveCount(0)

      // AND: the field label still names the hidden file input, not the button text
      await expect(page.getByLabel('Photo du compteur', { exact: true })).toHaveAttribute(
        'type',
        'file'
      )
    }
  )

  test(
    'APP-FORMS-477: capture sets the camera hint on the field file input and a field without it carries none, and validate refuses capture on a field that takes no file and on a page file-upload, pointing at the attachment field of a form',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the meter-reading form, its photo field asking for the rear camera
      await startServerWithSchema(meterReadingApp({ photo: { capture: 'environment' } }))

      // WHEN: the technician opens the form on her phone
      await page.goto('/forms/releve-compteur')

      // THEN: the photo input carries the camera hint, and the annexes input none
      await expect(page.locator('input[type="file"][name="photo"]')).toHaveAttribute(
        'capture',
        'environment'
      )
      const annexesHasCapture = await page
        .locator('input[type="file"][name="annexes"]')
        .evaluate((el) => el.hasAttribute('capture'))
      expect(annexesHasCapture, 'a field without capture emits no capture attribute').toBe(false)

      // WHEN: capture is declared on the index field, which takes no file
      const onATextField = {
        name: 'releves-compteurs',
        forms: [
          {
            id: 1,
            name: 'releve-compteur',
            title: 'Relevé de compteur',
            submitTo: { storeSubmission: true },
            fields: [
              {
                kind: 'standalone',
                name: 'index_compteur',
                inputType: 'number',
                label: 'Index relevé',
                capture: 'environment',
              },
            ],
          },
        ],
      }
      // THEN: validate refuses it, naming the option and what takes it
      await expectValidateRefuses(onATextField, ['`capture`', 'attachment'])

      // WHEN: capture is declared on a page file-upload component, in its props
      // or on the component itself
      // THEN: validate refuses both, pointing at the attachment field of a form
      await expectValidateRefuses(
        fileUploadPage({
          props: {
            id: 'photo-compteur',
            'aria-label': 'Photo du compteur',
            capture: 'environment',
          },
        }),
        ['`capture`', '`forms[].fields[].capture`']
      )
      await expectValidateRefuses(fileUploadPage({ capture: 'environment' }), [
        '`forms[].fields[].capture`',
      ])

      // AND (controls): the attachment field with capture, and the page
      // file-upload without it, both validate
      await expectValidateAccepts({
        ...onATextField,
        forms: [
          {
            ...onATextField.forms[0]!,
            fields: [
              {
                kind: 'standalone',
                name: 'photo',
                inputType: 'attachment',
                label: 'Photo du compteur',
                capture: 'environment',
              },
            ],
          },
        ],
      })
      await expectValidateAccepts(fileUploadPage({}))
    }
  )
})

// ── Two forms on one page, each with its own ids ─────────────────────────────
//
// A page may draw two different forms that both name a field `body`, or one form twice.
// Every id a form draws (control, label, help text, radio options, file status, field
// error) is scoped to that form, so a label focuses its own form's input and a screen
// reader reads its own form's help text and file status.

/** A pottery studio's contact page: an enquiry form and a bug report form, both asking for `body`. */
const studioContactApp = {
  name: 'atelier-terre-contact',
  buckets: [{ name: 'pieces-jointes' as const }],
  tables: [
    {
      id: 1,
      name: 'enquiries',
      fields: [
        { id: 1, name: 'body', type: 'long-text' as const, required: true },
        {
          id: 2,
          name: 'attachment',
          type: 'single-attachment' as const,
          bucket: 'pieces-jointes',
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
    {
      id: 2,
      name: 'bug_reports',
      fields: [
        { id: 1, name: 'body', type: 'long-text' as const, required: true },
        {
          id: 2,
          name: 'attachment',
          type: 'single-attachment' as const,
          bucket: 'pieces-jointes',
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'studio-enquiry',
      title: 'Ask the studio',
      submitTo: { table: 'enquiries' },
      fields: [
        {
          kind: 'table-field' as const,
          column: 'body',
          label: 'Your message',
          helpText: 'Tell us which class or piece you are asking about.',
          required: true,
        },
        {
          kind: 'standalone' as const,
          name: 'urgency',
          label: 'How soon do you need an answer?',
          inputType: 'radio' as const,
          options: [
            { value: 'this-week', label: 'This week' },
            { value: 'no-rush', label: 'No rush' },
          ],
        },
        { kind: 'table-field' as const, column: 'attachment', label: 'A photo of the piece' },
      ],
    },
    {
      id: 2,
      name: 'bug-report',
      title: 'Report a problem with the booking site',
      submitTo: { table: 'bug_reports' },
      fields: [
        {
          kind: 'table-field' as const,
          column: 'body',
          label: 'Describe the problem',
          helpText: 'Say what you clicked and what you saw instead.',
          required: true,
        },
        {
          kind: 'standalone' as const,
          name: 'urgency',
          label: 'Does it stop you from booking?',
          inputType: 'radio' as const,
          options: [
            { value: 'this-week', label: 'Yes, I cannot book' },
            { value: 'no-rush', label: 'No, it is only odd' },
          ],
        },
        { kind: 'table-field' as const, column: 'attachment', label: 'A screenshot' },
      ],
    },
  ],
  pages: [
    {
      name: 'contact',
      path: '/contact',
      meta: { lang: 'en-US', title: 'Contact the studio', description: 'Questions and problems' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Contact the studio' },
        { type: 'form' as const, formRef: 'studio-enquiry' },
        { type: 'form' as const, formRef: 'bug-report' },
      ],
    },
    {
      name: 'enquiry',
      path: '/enquiry',
      meta: { lang: 'en-US', title: 'Ask the studio', description: 'One question' },
      components: [{ type: 'form' as const, formRef: 'studio-enquiry' }],
    },
    {
      name: 'enquiry-twice',
      path: '/enquiry-twice',
      meta: { lang: 'en-US', title: 'Ask the studio', description: 'The enquiry, twice' },
      components: [
        {
          type: 'container' as const,
          props: { id: 'enquiry-main' },
          children: [{ type: 'form' as const, formRef: 'studio-enquiry' }],
        },
        {
          type: 'container' as const,
          props: { id: 'enquiry-aside' },
          children: [{ type: 'form' as const, formRef: 'studio-enquiry' }],
        },
      ],
    },
  ],
}

/** Every id that more than one element of the page carries. */
async function repeatedIds(page: Page): Promise<readonly string[]> {
  return page.evaluate(() => {
    const counts = new Map<string, number>()
    for (const element of Array.from(document.querySelectorAll('[id]'))) {
      counts.set(element.id, (counts.get(element.id) ?? 0) + 1)
    }
    return [...counts].filter(([, count]) => count > 1).map(([id]) => id)
  })
}

/**
 * Every id reference (`for`, `aria-labelledby`, `aria-describedby`) inside a
 * `<form>` that does not resolve to an element of that same form, and how many
 * references were followed.
 */
async function referencesLeavingTheirForm(
  page: Page
): Promise<{ readonly strays: readonly string[]; readonly followed: number }> {
  return page.evaluate(() => {
    const strays: string[] = []
    let followed = 0
    for (const form of Array.from(document.querySelectorAll('form[data-form-name]'))) {
      const name = form.getAttribute('data-form-name') ?? ''
      for (const element of Array.from(
        form.querySelectorAll('[for], [aria-labelledby], [aria-describedby]')
      )) {
        const ids = ['for', 'aria-labelledby', 'aria-describedby']
          .map((attribute) => element.getAttribute(attribute) ?? '')
          .join(' ')
          .split(/\s+/)
          .filter((id) => id !== '')
        for (const id of ids) {
          followed += 1
          const target = document.getElementById(id)
          if (target === null || !form.contains(target)) strays.push(`${name} → ${id}`)
        }
      }
    }
    return { strays, followed }
  })
}

test.describe('US-FORMS-FILE-UPLOADS: two forms on one page, each with its own ids', () => {
  test(
    'APP-FORMS-604: a page drawing two forms that name a field alike repeats no element id, each form’s controls are scoped by its name, and a page drawing one form keeps its plain field ids',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the studio's contact page, drawing the enquiry form and the bug
      // report form, both with a `body`, an `urgency` and an `attachment` field
      await startServerWithSchema(studioContactApp)

      // WHEN: a visitor opens the contact page
      await page.goto('/contact')
      const enquiry = page.locator('form[data-form-name="studio-enquiry"]')
      const bugReport = page.locator('form[data-form-name="bug-report"]')
      await expect(enquiry.locator('[name="body"]')).toHaveCount(1)
      await expect(bugReport.locator('[name="body"]')).toHaveCount(1)

      // THEN: no element id is repeated on the page
      expect(await repeatedIds(page)).toEqual([])

      // AND: each form's controls carry ids scoped by the form's name
      await expect(enquiry.locator('[name="body"]')).toHaveAttribute(
        'id',
        'form-studio-enquiry-field-body'
      )
      await expect(bugReport.locator('[name="body"]')).toHaveAttribute(
        'id',
        'form-bug-report-field-body'
      )
      await expect(bugReport.locator('input[type="file"][name="attachment"]')).toHaveAttribute(
        'id',
        'form-bug-report-field-attachment'
      )

      // WHEN: the visitor opens the enquiry page, which draws the enquiry form alone
      await page.goto('/enquiry')

      // THEN: its controls keep their plain ids, and the label still names its input
      await expect(page.locator('[name="body"]')).toHaveAttribute('id', 'field-body')
      await expect(page.locator('input[type="file"][name="attachment"]')).toHaveAttribute(
        'id',
        'field-attachment'
      )
      await expect(page.getByLabel('Your message')).toHaveAttribute('name', 'body')
    }
  )

  test(
    'APP-FORMS-605: on a page drawing two forms, every label, help text, legend, option and file status points at its own form’s control, a label focuses its own input, a picked file is named on its own form, and each form still posts its fields under their own names',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the studio's contact page, drawing both forms
      await startServerWithSchema(studioContactApp)
      await page.goto('/contact')
      const enquiry = page.locator('form[data-form-name="studio-enquiry"]')
      const bugReport = page.locator('form[data-form-name="bug-report"]')
      await expect(bugReport.locator('[name="body"]')).toHaveCount(1)

      // THEN: every id reference inside a form resolves to an element of that
      // same form (labels, help text, the radio legend and options, the file status)
      const references = await referencesLeavingTheirForm(page)
      expect(references.strays).toEqual([])
      expect(references.followed, 'both forms carry labelled controls').toBeGreaterThan(10)

      // WHEN: the visitor clicks the bug report's « Describe the problem » label
      await bugReport.locator('label', { hasText: 'Describe the problem' }).click()

      // THEN: the bug report's own message box takes the focus, not the enquiry's
      await expect(bugReport.locator('[name="body"]')).toBeFocused()
      await expect(enquiry.locator('[name="body"]')).not.toBeFocused()

      // AND: each message box is described by its own form's help text
      await expect(bugReport.locator('[name="body"]')).toHaveAccessibleDescription(
        /Say what you clicked and what you saw instead\./
      )
      await expect(enquiry.locator('[name="body"]')).toHaveAccessibleDescription(
        /Tell us which class or piece you are asking about\./
      )

      // WHEN: the visitor picks a screenshot through the bug report's picker
      const chooser = page.waitForEvent('filechooser')
      await bugReport.locator('[data-form-file-picker="attachment"]').click()
      await (
        await chooser
      ).setFiles({ name: 'booking-error.png', mimeType: 'image/png', buffer: pngOfSize(2048) })

      // THEN: the bug report's status line names it, and the enquiry's still says nothing is picked
      await expect(bugReport.locator('[data-form-file-status="attachment"]')).toHaveText(
        'booking-error.png'
      )
      await expect(enquiry.locator('[data-form-file-status="attachment"]')).toHaveText(
        'No file chosen'
      )

      // WHEN: the visitor describes the problem and sends the bug report
      await bugReport
        .locator('[name="body"]')
        .fill('The Saturday wheel class shows no free seat, yet the studio says three are left.')
      const submitted = page.waitForResponse(
        (response) =>
          response.url().includes('/api/forms/bug-report/submissions') &&
          response.request().method() === 'POST'
      )
      await bugReport.getByRole('button', { name: /submit/i }).click()

      // THEN: the report is stored under its own column names, the screenshot with it
      expect((await submitted).status()).toBe(201)
      const { rows } = await executeQuery('SELECT body, attachment FROM bug_reports')
      const stored = rows as ReadonlyArray<{
        readonly body: string
        readonly attachment: StoredFile | null
      }>
      expect(stored).toHaveLength(1)
      expect(stored[0]?.body).toBe(
        'The Saturday wheel class shows no free seat, yet the studio says three are left.'
      )
      expect(stored[0]?.attachment?.name).toBe('booking-error.png')
      expect((await executeQuery('SELECT body FROM enquiries')).rows).toEqual([])
    }
  )

  test(
    'APP-FORMS-606: when one form is drawn twice on a page, the field errors each copy shows carry ids of their own, and each copy’s message box is described by its own error',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page drawing the enquiry form twice, in the main column and in an aside
      await startServerWithSchema(studioContactApp)
      await page.goto('/enquiry-twice')
      const main = page.locator('#enquiry-main form[data-form-name="studio-enquiry"]')
      const aside = page.locator('#enquiry-aside form[data-form-name="studio-enquiry"]')
      await expect(main.locator('[name="body"]')).toHaveCount(1)
      await expect(aside.locator('[name="body"]')).toHaveCount(1)

      // WHEN: the visitor sends both copies with the required message left empty
      await main.getByRole('button', { name: /submit/i }).click()
      await expect(main.locator('[data-field-error]')).toHaveCount(1)
      await aside.getByRole('button', { name: /submit/i }).click()
      await expect(aside.locator('[data-field-error]')).toHaveCount(1)

      // THEN: no element id is repeated, the two field errors included
      expect(await repeatedIds(page)).toEqual([])

      // AND: each copy's message box is described by the error drawn in that copy
      const strays = await referencesLeavingTheirForm(page)
      expect(strays.strays).toEqual([])
      await expect(main.locator('[name="body"]')).toHaveAttribute('aria-invalid', 'true')
      await expect(aside.locator('[name="body"]')).toHaveAttribute('aria-invalid', 'true')
    }
  )
})

// ── A post without JavaScript carries the picked file ────────────────────────
//
// The attachment picker is a label wrapping the hidden file input, so a click
// opens the chooser with no script at all (APP-FORMS-473, -475). What the
// browser then posts natively must still carry the file's bytes, through the
// picker button and through the drop zone alike.

/** The stored photo of the reading whose meter index is `index`. */
async function storedMeterPhoto(
  executeQuery: ExecuteQueryFn,
  index: number
): Promise<StoredFile | undefined> {
  const result = await executeQuery('SELECT photo FROM releves WHERE index_compteur = $1', [index])
  const rows = result.rows as ReadonlyArray<{ readonly photo: StoredFile | null }>
  return rows[0]?.photo ?? undefined
}

test.describe('US-FORMS-FILE-UPLOADS: a post without JavaScript carries the picked file', () => {
  test.use({ javaScriptEnabled: false })

  test(
    'APP-FORMS-607: with JavaScript off, a photo picked through the picker button and posted natively is stored on the record',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the meter-reading form, its photo field drawn with a picker button,
      // in a browser that runs no scripts
      await startServerWithSchema(meterReadingApp({}))
      await page.goto('/forms/releve-compteur')
      await page.locator('input[name="index_compteur"]').fill('48213')

      // WHEN: the technician clicks the picker button and picks the photo of the meter
      const chooser = page.waitForEvent('filechooser')
      await page.locator('[data-form-file-picker="photo"]').click()
      await (
        await chooser
      ).setFiles({ name: 'compteur-0412.png', mimeType: 'image/png', buffer: pngOfSize(2048) })

      // AND: she sends the form, which the browser posts itself
      const posted = page.waitForResponse(
        (response) =>
          response.url().includes('/api/forms/releve-compteur/submissions') &&
          response.request().method() === 'POST'
      )
      await page.getByRole('button', { name: /submit/i }).click()
      expect((await posted).status()).toBeLessThan(400)

      // THEN: the reading is stored with the photo she picked, bytes and all
      const photo = await storedMeterPhoto(executeQuery, 48_213)
      expect(photo?.name).toBe('compteur-0412.png')
      expect(photo?.mimeType).toBe('image/png')
      expect(photo?.size).toBe(2048)
    }
  )

  test(
    'APP-FORMS-608: with JavaScript off, a photo picked through the drop zone and posted natively is stored on the record',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the meter-reading form, its photo field drawn as a drop zone,
      // in a browser that runs no scripts
      await startServerWithSchema(meterReadingApp({ photo: { dropZone: true } }))
      await page.goto('/forms/releve-compteur')
      await page.locator('input[name="index_compteur"]').fill('48214')

      // WHEN: the technician clicks the drop zone and picks the photo of the meter
      const chooser = page.waitForEvent('filechooser')
      await page.locator('[data-form-dropzone="photo"]').click()
      await (
        await chooser
      ).setFiles({ name: 'compteur-0413.png', mimeType: 'image/png', buffer: pngOfSize(3072) })

      // AND: she sends the form, which the browser posts itself
      const posted = page.waitForResponse(
        (response) =>
          response.url().includes('/api/forms/releve-compteur/submissions') &&
          response.request().method() === 'POST'
      )
      await page.getByRole('button', { name: /submit/i }).click()
      expect((await posted).status()).toBeLessThan(400)

      // THEN: the reading is stored with the photo she picked, bytes and all
      const photo = await storedMeterPhoto(executeQuery, 48_214)
      expect(photo?.name).toBe('compteur-0413.png')
      expect(photo?.mimeType).toBe('image/png')
      expect(photo?.size).toBe(3072)
    }
  )

  test(
    'APP-FORMS-638: a file is admitted as a PDF by its content, not its name: an archive renamed .pdf is refused naming the field, and a real PDF is stored as one',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: a support form whose screenshot question takes PDF documents only
      await startServerWithSchema({
        name: 'pdf-only-app',
        buckets,
        tables: [ticketsTable],
        forms: [
          {
            id: 1,
            name: 'support',
            title: 'Support',
            submitTo: { table: 'tickets' },
            fields: [
              { kind: 'table-field', column: 'email', required: true },
              { kind: 'table-field', column: 'subject', required: true },
              { kind: 'table-field', column: 'screenshot', accept: '.pdf,application/pdf' },
            ],
          },
        ],
      })

      // WHEN: a request sends an archive named report.pdf and declared as a PDF
      const refused = await request.post('/api/forms/support/submissions', {
        multipart: {
          email: 'a@x.example',
          subject: 'Invoice dispute',
          screenshot: {
            name: 'report.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from([
              0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x08, 0x00, 0x21, 0x43,
            ]),
          },
        },
      })

      // THEN: it is refused, naming the field, and nothing is filed
      expect(refused.status()).toBe(400)
      expect(await refused.text()).toContain('screenshot')
      expect(Number((await executeQuery('SELECT COUNT(*) AS n FROM tickets')).rows[0]?.n)).toBe(0)

      // WHEN: a request sends a real PDF under the same name
      const admitted = await request.post('/api/forms/support/submissions', {
        multipart: {
          email: 'b@x.example',
          subject: 'Invoice dispute',
          screenshot: {
            name: 'report.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from(
              '%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n'
            ),
          },
        },
      })

      // THEN: it is filed, catalogued as a PDF
      expect(admitted.status(), await admitted.text()).toBe(201)
      const stored = await executeQuery('SELECT screenshot FROM tickets WHERE email = $1', [
        'b@x.example',
      ])
      const file = stored.rows[0]?.screenshot as { readonly mimeType?: string } | undefined
      expect(file?.mimeType).toBe('application/pdf')
    }
  )

  test.fixme(
    'APP-FORMS-639: a text file is admitted under its own text claim: a YAML file under a question naming .yaml, and a CSV that Windows declares as Excel under a question naming only that declaration, are both filed',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: a support form with two questions, one taking a YAML config and
      // one naming only the type Windows declares a CSV export as
      await startServerWithSchema({
        name: 'config-desk',
        buckets,
        tables: [ticketsTable],
        forms: [
          {
            id: 1,
            name: 'support',
            title: 'Support',
            submitTo: { table: 'tickets' },
            fields: [
              { kind: 'table-field', column: 'email', required: true },
              { kind: 'table-field', column: 'subject', required: true },
              { kind: 'table-field', column: 'screenshot', accept: '.yaml,.yml' },
              { kind: 'table-field', column: 'attachments', accept: 'application/vnd.ms-excel' },
            ],
          },
        ],
      })

      // WHEN: a request sends a YAML file and a CSV declared as Excel
      const admitted = await request.post('/api/forms/support/submissions', {
        multipart: {
          email: 'nadia@atelier-nord.example',
          subject: 'Import fails on the March export',
          screenshot: {
            name: 'deploy.yaml',
            mimeType: 'application/yaml',
            buffer: Buffer.from('name: atelier-nord\nregion: eu-west\nreplicas: 2\n'),
          },
          attachments: {
            name: 'march-orders.csv',
            mimeType: 'application/vnd.ms-excel',
            buffer: Buffer.from(
              'order,customer,total\n1042,Atelier Nord,1280.00\n1043,Lumen,96.50\n'
            ),
          },
        },
      })

      // THEN: the ticket is filed with both files
      expect(admitted.status(), await admitted.text()).toBe(201)
      const stored = await executeQuery('SELECT screenshot, attachments FROM tickets')
      expect(stored.rows).toHaveLength(1)
      expect(stored.rows[0]?.screenshot).toBeTruthy()
      expect(stored.rows[0]?.attachments).toBeTruthy()
    }
  )
})

test.describe('US-FORMS-FILE-UPLOADS: a file sent through a form reads back like any attachment', () => {
  test(
    'APP-FORMS-641: a file a member sends through a hosted form to a private bucket is stored with its key, and every reader the row rule admits gets a signed link that opens it',
    { tag: ['@spec', '@domain:forms'] },
    async ({
      startServerWithSchema,
      request,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: A studio whose project documents sit in a bucket only an admin
      // may download directly; a document is read by the members of its
      // project, and added through a hosted form
      await startServerWithSchema({
        name: 'project-documents',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        buckets: [
          {
            name: 'private-files',
            permissions: { upload: 'authenticated', download: ['admin'], sign: ['admin'] },
          },
        ],
        tables: [
          {
            id: 1,
            name: 'projects',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'members', type: 'user', allowMultiple: true },
            ],
            permissions: {
              read: 'authenticated',
              create: ['admin'],
              update: ['admin'],
              delete: ['admin'],
            },
            rowLevelPermissions: {
              read: { when: { field: 'members', operator: 'contains', value: '$currentUser.id' } },
            },
          },
          {
            id: 2,
            name: 'documents',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              {
                id: 2,
                name: 'project',
                type: 'relationship',
                relatedTable: 'projects',
                relationType: 'many-to-one',
                displayField: 'name',
              },
              { id: 3, name: 'file', type: 'single-attachment', bucket: 'private-files' },
              { id: 4, name: 'annexes', type: 'multiple-attachments', bucket: 'private-files' },
            ],
            permissions: {
              read: 'authenticated',
              create: 'authenticated',
              update: ['admin'],
              delete: ['admin'],
            },
            rowLevelPermissions: {
              read: {
                when: { field: 'project.members', operator: 'contains', value: '$currentUser.id' },
              },
              create: {
                when: { field: 'project.members', operator: 'contains', value: '$currentUser.id' },
              },
            },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'add-document',
            title: 'Add a document',
            submitTo: { table: 'documents' },
            fields: [
              { kind: 'table-field', column: 'title', required: true },
              { kind: 'table-field', column: 'project', required: true },
              { kind: 'table-field', column: 'file', required: true },
              { kind: 'table-field', column: 'annexes' },
            ],
          },
        ],
      })
      await createAuthenticatedUser({ email: 'hugo.leroy@atelier-nord.example' })
      const { user: camille } = await createAuthenticatedUser({
        email: 'camille.roux@atelier-nord.example',
      })
      const { user: nadia } = await createAuthenticatedUser({
        email: 'nadia.benali@atelier-nord.example',
      })
      await createAuthenticatedAdmin({ email: 'admin@atelier-nord.example' })
      const project = await request.post('/api/tables/projects/records', {
        data: { name: 'Harbour office renovation', members: [nadia.id, camille.id] },
      })
      expect(project.status()).toBe(201)
      const projectId = (await project.json()).id

      // WHEN: Nadia, a member of the project, sends the site survey through
      // the hosted form, as the rendered form posts it
      await signIn({ email: 'nadia.benali@atelier-nord.example', password: 'TestPassword123!' })
      const survey = Buffer.from('%PDF-1.4 site survey, harbour office, 12 November')
      const submitted = await request.post('/api/forms/add-document/submissions?surface=embed', {
        multipart: {
          title: 'Site survey',
          project: String(projectId),
          file: { name: 'site-survey.pdf', mimeType: 'application/pdf', buffer: survey },
          'annexes[0]': {
            name: 'floor-plan.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from('%PDF-1.4 floor plan, ground level'),
          },
        },
      })
      expect(submitted.status(), await submitted.text()).toBe(201)

      // THEN: Reading her document, Nadia gets the file's key and a signed
      // link that opens it, for the file and for each annex
      const listed = await request.get('/api/tables/documents/records')
      expect(listed.status()).toBe(200)
      const document = (await listed.json()).records[0]
      expect(document.fields.file.key).toEqual(expect.any(String))
      expect(document.fields.file.signedUrl).toContain('token=')
      expect(document.fields.file.signedUrlExpiresAt).toEqual(expect.any(String))
      const opened = await request.get(document.fields.file.signedUrl)
      expect(opened.status()).toBe(200)
      expect(Buffer.from(await opened.body())).toEqual(survey)
      expect(document.fields.annexes).toHaveLength(1)
      expect((await request.get(document.fields.annexes[0].signedUrl)).status()).toBe(200)

      // AND: Camille, another member of the project, reads it and opens it too
      await signIn({ email: 'camille.roux@atelier-nord.example', password: 'TestPassword123!' })
      const read = await request.get(`/api/tables/documents/records/${document.id}`)
      expect(read.status()).toBe(200)
      const camilleLink = (await read.json()).fields.file.signedUrl
      expect((await request.get(camilleLink)).status()).toBe(200)

      // AND: Hugo, outside the project, still gets 404 on the document
      await signIn({ email: 'hugo.leroy@atelier-nord.example', password: 'TestPassword123!' })
      expect((await request.get(`/api/tables/documents/records/${document.id}`)).status()).toBe(404)
    }
  )
})
