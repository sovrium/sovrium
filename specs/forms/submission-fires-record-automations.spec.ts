/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { countRunsByName, expect, test } from '@/specs/fixtures'
import { findAutomationRunsByName } from '@/specs/fixtures/automations'
import type { AppEncoded } from '@/domain/models/app'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Form Submissions Firing Record-Create Automations
 *
 * User Story: US-FORMS-SUBMISSION-FIRES-RECORD-AUTOMATIONS
 * Source: src/application/use-cases/forms/submit-form.ts (writeBoundTableRecord / persistSubmission)
 *
 * A record created via a DIRECT records-API create (`POST /api/tables/<t>/records`) fires the
 * bound table's `record` / `create` automations (tapped in `buildCreateRecordProgram`,
 * `src/presentation/api/tables/record-write-handlers.ts`). A record created via a FORM
 * submission (`POST /api/forms/:name/submissions`) writes the bound-table row through the same
 * `createRecordProgram`, and fires them too, beside the FORM-submission trigger family.
 *
 * Contract under test: a form submission that creates a `submitTo.table` row fires that table's
 * `record` / `create` automations exactly once, after the row is persisted, with the created
 * row in `trigger.data.record` — identical to the direct-create path.
 */

/**
 * The worked pattern for a recorded form (APP-FORMS-188): a meeting-minutes
 * form records its audio into `enregistrement`; the bound table's
 * record-created automation transcribes it with `ai/transcribe` and writes the
 * text back with `record/update`. There is no transcript field type — this
 * automation IS how a transcript reaches a form-created record.
 *
 * The recording comes from Chromium's fake microphone (playwright.config.ts);
 * the speech endpoint is the mock, which answers with the seeded transcript.
 */
const MEETING_TRANSCRIPT =
  'Compte rendu du lundi : le devis Dupont est validé, relance du cabinet Martin jeudi.'

const recordedMinutesApp = {
  name: 'recorded-minutes-app',
  buckets: [{ name: 'enregistrements' }],
  tables: [
    {
      id: 1,
      name: 'comptes_rendus',
      fields: [
        { id: 1, name: 'titre', type: 'single-line-text', required: true },
        { id: 2, name: 'enregistrement', type: 'single-attachment', bucket: 'enregistrements' },
        { id: 3, name: 'transcription', type: 'long-text' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'comptes-rendus',
      title: 'Compte rendu de réunion',
      submitTo: { table: 'comptes_rendus' },
      fields: [
        { kind: 'table-field', column: 'titre', required: true },
        { kind: 'table-field', column: 'enregistrement', accept: 'audio/*', recordAudio: {} },
      ],
    },
  ],
  automations: [
    {
      name: 'transcrire-compte-rendu',
      trigger: { type: 'record', table: 'comptes_rendus', events: ['create'] },
      actions: [
        {
          name: 'transcrire',
          type: 'ai',
          operator: 'transcribe',
          props: { source: '{{trigger.data.record.enregistrement}}', language: 'fr' },
        },
        {
          name: 'enregistrerTexte',
          type: 'record',
          operator: 'update',
          props: {
            table: 'comptes_rendus',
            data: { transcription: '{{steps.transcrire.text}}' },
            filter: {
              conditions: [
                { field: 'id', operator: 'equals', value: '{{trigger.data.record.id}}' },
              ],
            },
          },
        },
      ],
    },
  ],
} as AppEncoded

/** Record ~2 s on the fake microphone, stop, title the minutes and submit through the UI. */
async function recordAndSubmitMinutes(page: Page, titre: string): Promise<void> {
  await page.goto('/forms/comptes-rendus')
  await page.getByTestId('record-audio-enregistrement').click()
  await expect(page.getByTestId('recording-elapsed-enregistrement')).toHaveText(/^0:0[2-9]$/)
  await page.getByTestId('stop-recording-enregistrement').click()
  await expect(
    page.locator('[data-form-file-chips="enregistrement"] [data-testid^="file-chip-"]')
  ).toHaveCount(1)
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
 * A callback-request form whose bound table starts a slow follow-up on every new
 * request — a code step that takes `runMs`, the way a transcription of the
 * caller's voice message would. The hosted form redirects to a thank-you page.
 */
const slowCallbackApp = (runMs: number) =>
  ({
    name: 'callback-desk',
    tables: [
      {
        id: 1,
        name: 'callbacks',
        fields: [{ id: 1, name: 'phone', type: 'single-line-text', required: true }],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    forms: [
      {
        id: 1,
        name: 'callback',
        title: 'Être rappelé',
        submitTo: { table: 'callbacks' },
        fields: [{ kind: 'table-field', column: 'phone', required: true }],
        onSuccess: { type: 'redirect', url: '/merci' },
      },
    ],
    pages: [
      {
        name: 'Merci',
        path: '/merci',
        components: [{ type: 'text', content: 'Nous vous rappelons très vite.' }],
      },
    ],
    automations: [
      {
        name: 'slow-callback-follow-up',
        trigger: { type: 'record', table: 'callbacks', events: ['create'] },
        actions: [
          {
            name: 'followUp',
            type: 'code',
            operator: 'runTypescript',
            props: {
              timeout: 60_000,
              code: `async function execute() { await new Promise((resolve) => setTimeout(resolve, ${String(runMs)})); return { followedUp: true } }`,
            },
          },
        ],
      },
    ],
  }) as AppEncoded

/** The statuses of the follow-up's runs, newest first, read off the run table. */
const followUpStatuses = async (executeQuery: ExecuteQueryFn): Promise<readonly string[]> =>
  (await findAutomationRunsByName(executeQuery, 'slow-callback-follow-up')).map((run) => run.status)

test.describe('US-FORMS-SUBMISSION-FIRES-RECORD-AUTOMATIONS: Form submissions fire bound-table record-create automations', () => {
  test(
    'APP-FORMS-160: a form submission that creates a bound-table row fires that table record-create automation',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: A form bound to `leads`, and a record/create automation on `leads`
      //        that writes an observable side-effect row into a second `audit` table
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'leads',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'email', type: 'email' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 2,
            name: 'audit',
            fields: [{ id: 1, name: 'note', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'lead-form',
            title: 'Lead',
            submitTo: { table: 'leads' },
            fields: [
              { kind: 'table-field', column: 'name' },
              { kind: 'table-field', column: 'email' },
            ],
          },
        ],
        automations: [
          {
            name: 'audit-on-lead-create',
            trigger: { type: 'record', table: 'leads', events: ['create'] },
            actions: [
              {
                name: 'writeAudit',
                type: 'record',
                operator: 'create',
                props: { table: 'audit', data: { note: 'lead created' } },
              },
            ],
          },
        ],
      })

      // WHEN: A submission lands at the form route, creating a `leads` row
      const response = await request.post('/api/forms/lead-form/submissions', {
        data: { name: 'Alice', email: 'alice@example.com' },
      })
      expect(response.status()).toBe(201)

      // THEN: The bound-table record-create automation fired — its side-effect
      //       row exists in `audit`
      await expect
        .poll(
          async () => (await (await request.get('/api/tables/audit/records')).json()).records.length
        )
        .toBe(1)
      const auditRes = await request.get('/api/tables/audit/records')
      const audit = await auditRes.json()
      expect(audit.records).toHaveLength(1)
      expect(audit.records[0].fields.note).toBe('lead created')
    }
  )

  test(
    'APP-FORMS-161: the bound table record-create automation fires exactly once per form-created row',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: A form bound to `leads` and a single record/create automation on `leads`
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'leads',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'email', type: 'email' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 2,
            name: 'audit',
            fields: [{ id: 1, name: 'note', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'lead-form',
            title: 'Lead',
            submitTo: { table: 'leads' },
            fields: [
              { kind: 'table-field', column: 'name' },
              { kind: 'table-field', column: 'email' },
            ],
          },
        ],
        automations: [
          {
            name: 'audit-on-lead-create',
            trigger: { type: 'record', table: 'leads', events: ['create'] },
            actions: [
              {
                name: 'writeAudit',
                type: 'record',
                operator: 'create',
                props: { table: 'audit', data: { note: 'lead created' } },
              },
            ],
          },
        ],
      })

      // WHEN: One submission creates one `leads` row
      const response = await request.post('/api/forms/lead-form/submissions', {
        data: { name: 'Bob', email: 'bob@example.com' },
      })
      expect(response.status()).toBe(201)

      // THEN: Exactly one automation run row is persisted (no duplicate, no zero)
      await expect.poll(async () => countRunsByName(executeQuery, 'audit-on-lead-create')).toBe(1)
    }
  )

  test(
    'APP-FORMS-162: the record-create automation receives the created row in trigger.data.record',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: A record/create automation that copies a field value from the new
      //        `leads` row into the `audit` side-effect row via trigger.data.record
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'leads',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'email', type: 'email' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 2,
            name: 'audit',
            fields: [{ id: 1, name: 'subject', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'lead-form',
            title: 'Lead',
            submitTo: { table: 'leads' },
            fields: [
              { kind: 'table-field', column: 'name' },
              { kind: 'table-field', column: 'email' },
            ],
          },
        ],
        automations: [
          {
            name: 'echo-lead-name',
            trigger: { type: 'record', table: 'leads', events: ['create'] },
            actions: [
              {
                name: 'writeAudit',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'audit',
                  data: { subject: '{{trigger.data.record.name}}' },
                },
              },
            ],
          },
        ],
      })

      // WHEN: A submission creates a `leads` row with name "Carol"
      const response = await request.post('/api/forms/lead-form/submissions', {
        data: { name: 'Carol', email: 'carol@example.com' },
      })
      expect(response.status()).toBe(201)

      // THEN: The automation propagated the created row's `name` into the audit row,
      //       proving trigger.data.record carries the persisted row
      await expect
        .poll(
          async () => (await (await request.get('/api/tables/audit/records')).json()).records.length
        )
        .toBe(1)
      const auditRes = await request.get('/api/tables/audit/records')
      const audit = await auditRes.json()
      expect(audit.records).toHaveLength(1)
      expect(audit.records[0].fields.subject).toBe('Carol')
    }
  )

  test(
    'APP-FORMS-163: both the bound table record-create automation AND a form-trigger automation fire for the same submission',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: One form bound to `leads`, with BOTH a record/create automation on
      //        `leads` and a form-trigger automation on the form
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'leads',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'email', type: 'email' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 2,
            name: 'audit',
            fields: [{ id: 1, name: 'note', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'lead-form',
            title: 'Lead',
            submitTo: { table: 'leads' },
            fields: [
              { kind: 'table-field', column: 'name' },
              { kind: 'table-field', column: 'email' },
            ],
          },
        ],
        automations: [
          {
            name: 'record-create-handler',
            trigger: { type: 'record', table: 'leads', events: ['create'] },
            actions: [
              {
                name: 'writeAudit',
                type: 'record',
                operator: 'create',
                props: { table: 'audit', data: { note: 'from record trigger' } },
              },
            ],
          },
          {
            name: 'form-submit-handler',
            trigger: { type: 'form', form: 'lead-form' },
            actions: [
              {
                name: 'writeAuditFromForm',
                type: 'record',
                operator: 'create',
                props: { table: 'audit', data: { note: 'from form trigger' } },
              },
            ],
          },
        ],
      })

      // WHEN: A single submission lands
      const response = await request.post('/api/forms/lead-form/submissions', {
        data: { name: 'Dan', email: 'dan@example.com' },
      })
      expect(response.status()).toBe(201)

      // THEN: BOTH trigger families fired exactly once each (independent)
      await expect.poll(async () => countRunsByName(executeQuery, 'record-create-handler')).toBe(1)
      await expect.poll(async () => countRunsByName(executeQuery, 'form-submit-handler')).toBe(1)

      // AND: each automation wrote its own audit row
      await expect
        .poll(async () =>
          (await (await request.get('/api/tables/audit/records')).json()).records
            .map((r: { fields: { note?: string } }) => r.fields.note)
            .sort()
        )
        .toEqual(['from form trigger', 'from record trigger'])
    }
  )

  test(
    'APP-FORMS-188: a form recording submitted to a table ends with its transcript in the same record, written by a record-created ai/transcribe then record/update automation',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery, ai }) => {
      // GIVEN: The recorded meeting-minutes form, its transcribe-and-write-back
      // automation, a configured speech endpoint, and the transcript it returns
      await ai.seedTranscription(MEETING_TRANSCRIPT, { language: 'fr' })
      await startServerWithSchema(recordedMinutesApp, { env: ai.getSpeechEnv() })

      // WHEN: The sales lead records the meeting in the form and submits it
      await recordAndSubmitMinutes(page, 'Réunion commerciale du lundi')

      // THEN: The same record that holds the recording ends up holding its
      // transcript — nobody opened the record, the automation wrote it
      await expect
        .poll(async () => {
          const result = await executeQuery(
            'SELECT transcription FROM comptes_rendus WHERE titre = $1',
            ['Réunion commerciale du lundi']
          )
          return (result.rows[0] as { transcription?: string } | undefined)?.transcription
        })
        .toBe(MEETING_TRANSCRIPT)

      // THEN: It happened once, from the recording: one form-created record, one
      // automation run, and one speech request carrying an audio file
      const rows = await executeQuery('SELECT id FROM comptes_rendus')
      expect(rows.rows).toHaveLength(1)
      await expect
        .poll(async () => countRunsByName(executeQuery, 'transcrire-compte-rendu'))
        .toBe(1)
      const sent = await ai.getTranscriptionRequests()
      expect(sent).toHaveLength(1)
      const file = sent[0]?.body.file as { type?: string; size?: number } | undefined
      expect(file?.type).toMatch(/^audio\//)
      expect(file?.size).toBeGreaterThan(0)
      expect(sent[0]?.body.language).toBe('fr')
    }
  )

  // APP-FORMS-188 is covered by the -REGRESSION-2 below, which needs the browser
  // recorder — never add its step to this request-only regression.
  // ── @regression: full form-create record-automation lifecycle ────────────
  test(
    'APP-FORMS-SUBMISSION-FIRES-RECORD-AUTOMATIONS-REGRESSION: form submission fires the bound table record-create automation with the created-row payload',
    { tag: ['@regression', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery, page, ai }) => {
      test.setTimeout(60_000)

      await test.step('GIVEN a form bound to leads with a record/create automation that echoes the new row', async () => {
        await startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'leads',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'email', type: 'email' },
              ],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
            {
              id: 2,
              name: 'audit',
              fields: [{ id: 1, name: 'subject', type: 'single-line-text' }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          forms: [
            {
              id: 1,
              name: 'lead-form',
              title: 'Lead',
              submitTo: { table: 'leads' },
              fields: [
                { kind: 'table-field', column: 'name' },
                { kind: 'table-field', column: 'email' },
              ],
            },
          ],
          automations: [
            {
              name: 'audit-on-lead-create',
              trigger: { type: 'record', table: 'leads', events: ['create'] },
              actions: [
                {
                  name: 'writeAudit',
                  type: 'record',
                  operator: 'create',
                  props: {
                    table: 'audit',
                    data: { subject: '{{trigger.data.record.name}}' },
                  },
                },
              ],
            },
            {
              name: 'form-submit-handler',
              trigger: { type: 'form', form: 'lead-form' },
              actions: [
                {
                  name: 'writeAuditFromForm',
                  type: 'record',
                  operator: 'create',
                  props: { table: 'audit', data: { subject: 'from form trigger' } },
                },
              ],
            },
          ],
        })
      })

      await test.step('APP-FORMS-160: the form submission fires the bound table record-create automation (side-effect row written)', async () => {
        const response = await request.post('/api/forms/lead-form/submissions', {
          data: { name: 'Erin', email: 'erin@example.com' },
        })
        expect(response.status()).toBe(201)

        // bound-table row exists
        const leadsRes = await request.get('/api/tables/leads/records')
        const leads = await leadsRes.json()
        expect(leads.records).toHaveLength(1)

        // record-create automation fired in the background — its side-effect row
        // exists in audit, beside the form-trigger automation's
        await expect
          .poll(async () =>
            (await (await request.get('/api/tables/audit/records')).json()).records.map(
              (r: { fields: { subject?: string } }) => r.fields.subject
            )
          )
          .toEqual(expect.arrayContaining(['Erin', 'from form trigger']))
        const auditRes = await request.get('/api/tables/audit/records')
        const audit = await auditRes.json()
        const recordTriggerRow = audit.records.find(
          (r: { fields: { subject?: string } }) => r.fields.subject === 'Erin'
        )
        expect(recordTriggerRow).toBeDefined()
      })

      await test.step('APP-FORMS-161: the record-create automation fired exactly once', async () => {
        await expect.poll(async () => countRunsByName(executeQuery, 'audit-on-lead-create')).toBe(1)
      })

      await test.step('APP-FORMS-162: the record-create automation received the created row in trigger.data.record', async () => {
        // The audit subject "Erin" was templated from {{trigger.data.record.name}},
        // proving the created leads row was carried in the trigger payload.
        const auditRes = await request.get('/api/tables/audit/records')
        const audit = await auditRes.json()
        const subjects = audit.records.map(
          (r: { fields: { subject?: string } }) => r.fields.subject
        )
        expect(subjects).toContain('Erin')
      })

      await test.step('APP-FORMS-163: both the record-create automation AND the form-trigger automation fired for the same submission', async () => {
        await expect.poll(async () => countRunsByName(executeQuery, 'audit-on-lead-create')).toBe(1)
        await expect.poll(async () => countRunsByName(executeQuery, 'form-submit-handler')).toBe(1)
        const auditRes = await request.get('/api/tables/audit/records')
        const audit = await auditRes.json()
        const subjects = audit.records.map(
          (r: { fields: { subject?: string } }) => r.fields.subject
        )
        expect(subjects).toContain('Erin')
        expect(subjects).toContain('from form trigger')
      })

      // ── Story 1: a recorded form submission is transcribed onto its own record

      {
        await test.step('APP-FORMS-SUBMISSION-FIRES-RECORD-AUTOMATIONS-REGRESSION-2: a recorded form submission is transcribed onto its own record', async () => {
          await ai.seedTranscription(MEETING_TRANSCRIPT, { language: 'fr' })
          await startServerWithSchema(recordedMinutesApp, {
            freshDatabase: true,
            env: ai.getSpeechEnv(),
          })
        })

        await test.step('APP-FORMS-188: a recorded submission ends with its transcript in the same record', async () => {
          await recordAndSubmitMinutes(page, 'Réunion commerciale du lundi')
          await expect
            .poll(async () => {
              const result = await executeQuery(
                'SELECT transcription FROM comptes_rendus WHERE titre = $1',
                ['Réunion commerciale du lundi']
              )
              return (result.rows[0] as { transcription?: string } | undefined)?.transcription
            })
            .toBe(MEETING_TRANSCRIPT)
          await expect
            .poll(async () => countRunsByName(executeQuery, 'transcrire-compte-rendu'))
            .toBe(1)
        })
      }

      // ── Story 2: a submission answers before the slow record automation it started
      {
        await test.step('APP-FORMS-SUBMISSION-FIRES-RECORD-AUTOMATIONS-REGRESSION-3: a form submission and a hosted form redirect both happen before the slow record automation they started finishes', async () => {
          await startServerWithSchema(slowCallbackApp(8000), { freshDatabase: true })
        })

        await test.step('APP-FORMS-317: a posted submission answers before its follow-up ends', async () => {
          const startedAt = Date.now()
          const response = await request.post('/api/forms/callback/submissions', {
            data: { phone: '+33 6 39 98 56 78' },
          })
          expect(response.status()).toBe(201)
          expect(Date.now() - startedAt).toBeLessThan(5000)
        })

        await test.step('APP-FORMS-318: the hosted form redirects before its follow-up ends, and both runs complete', async () => {
          await page.goto('/forms/callback')
          await page.getByLabel('Phone').fill('+33 6 39 98 64 32')
          const startedAt = Date.now()
          await page.getByRole('button', { name: /submit/i }).click()
          await page.waitForURL('**/merci', { timeout: 10_000 })
          expect(Date.now() - startedAt).toBeLessThan(5000)
          await expect
            .poll(() => followUpStatuses(executeQuery), { timeout: 45_000, intervals: [1000] })
            .toEqual(['completed', 'completed'])
        })
      }
    }
  )

  test(
    'APP-FORMS-317: a form submission answers within seconds while the bound table twenty-second record automation runs, and the run completes afterwards',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: A callback form whose bound table starts a twenty-second follow-up per request
      await startServerWithSchema(slowCallbackApp(20_000))

      // WHEN: A visitor's request is posted to the form route
      const startedAt = Date.now()
      const response = await request.post('/api/forms/callback/submissions', {
        data: { phone: '+33 6 39 98 56 78' },
      })
      const answeredIn = Date.now() - startedAt

      // THEN: The submission answers 201 as soon as its rows are written
      expect(response.status()).toBe(201)
      expect(answeredIn).toBeLessThan(5000)

      // AND: The follow-up still runs to completion in the background
      await expect
        .poll(() => followUpStatuses(executeQuery), { timeout: 45_000, intervals: [1000] })
        .toEqual(['completed'])
    }
  )

  test(
    'APP-FORMS-318: a hosted form redirecting on success takes the visitor to the next page before the bound table twenty-second record automation has finished',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: The hosted callback form, whose onSuccess redirects to /merci
      await startServerWithSchema(slowCallbackApp(20_000))
      await page.goto('/forms/callback')
      await page.getByLabel('Phone').fill('+33 6 39 98 56 78')

      // WHEN: The visitor submits
      const startedAt = Date.now()
      await page.getByRole('button', { name: /submit/i }).click()

      // THEN: The thank-you page is reached within seconds
      await page.waitForURL('**/merci', { timeout: 10_000 })
      expect(Date.now() - startedAt).toBeLessThan(5000)
      await expect(page.getByText('Nous vous rappelons très vite.')).toBeVisible()

      // AND: At that moment the follow-up had not finished — the redirect did not wait for it
      expect(await followUpStatuses(executeQuery)).not.toContain('completed')

      // AND: It completes afterwards
      await expect
        .poll(() => followUpStatuses(executeQuery), { timeout: 45_000, intervals: [1000] })
        .toEqual(['completed'])
    }
  )
})
