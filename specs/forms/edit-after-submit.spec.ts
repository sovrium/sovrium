/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { countRunsByName, expect, test } from '@/specs/fixtures'
import { DB_ENGINES } from '@/specs/helpers/db-engines'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Form Edit After Submit
 *
 * User Story: US-FORMS-EDIT-AFTER-SUBMIT
 * Schema: src/domain/models/app/forms/edit-after-submit.ts
 *
 * A form declaring `editAfterSubmit: { window }` answers a successful
 * submission with an `editUrl` (`/forms/{name}/edit/<token>`), also shown on
 * the success page. Opening it reopens the form with the submitted answers;
 * `PUT /api/forms/{name}/submissions/edit/<token>` updates the SAME ledger row
 * and the SAME bound-table row. The window is measured from the ledger row's
 * `submitted_at`; once it has passed, and for a token never issued, both the
 * page and the endpoint answer 404. Every edit leaves an `update` entry in the
 * activity log naming the changed fields. The form's submit automation does
 * not fire again; a record-update automation on the table does.

 */

const registrationsTable = {
  id: 1,
  name: 'registrations',
  fields: [
    { id: 1, name: 'attendee', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'email', type: 'email' as const, required: true },
    { id: 3, name: 'workshop', type: 'single-line-text' as const, required: true },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

const registrationForm = (editAfterSubmit?: { readonly window: string }) => ({
  id: 1,
  name: 'summit-registration',
  title: 'Open Data Summit — Registration',
  submitTo: { table: 'registrations' },
  ...(editAfterSubmit === undefined ? {} : { editAfterSubmit }),
  fields: [
    { kind: 'table-field' as const, column: 'attendee', required: true },
    { kind: 'table-field' as const, column: 'email', required: true },
    { kind: 'table-field' as const, column: 'workshop', required: true },
  ],
})

const firstAnswer = {
  attendee: 'Juliette Roussel',
  email: 'juliette.roussel@example.org',
  workshop: 'Open procurement data',
}

const editUrlPattern = /^\/forms\/summit-registration\/edit\/[A-Za-z0-9_-]{32,}$/

/** The summit's badges: a required photo per attendee, kept in a bucket the office tends. */
const badgePhotosApp = {
  name: 'summit-badges',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  buckets: [
    {
      name: 'photos',
      permissions: { upload: ['admin'], download: ['admin'], delete: ['admin'] },
    },
  ],
  tables: [
    {
      id: 1,
      name: 'registrations',
      fields: [
        { id: 1, name: 'attendee', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'photo', type: 'single-attachment' as const, bucket: 'photos' },
      ],
      permissions: { read: ['admin'], create: 'all' as const, update: ['admin'] },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'badge-photo',
      title: 'Your badge photo',
      submitTo: { table: 'registrations' },
      editAfterSubmit: { window: '48h' },
      fields: [
        { kind: 'table-field' as const, column: 'attendee', required: true },
        { kind: 'table-field' as const, column: 'photo', required: true },
      ],
    },
  ],
}

/** A small PDF called `name`, as a multipart file. */
const pdfNamed = (name: string) => ({
  name,
  mimeType: 'application/pdf',
  buffer: Buffer.from(`%PDF-1.7 ${name}`),
})

/** The office sets, or clears, the photo of registration `id`. */
const setPhoto = (request: APIRequestContext, id: string, photo: string | null) =>
  request.patch(`/api/tables/registrations/records/${id}`, { data: { fields: { photo } } })

/**
 * A design studio logging billable hours on public forms. Its client list
 * carries no permissions block, so a visitor who is not signed in cannot read
 * it through the records API; the forms read it with their own authority.
 * `log-hours` asks for the client from a list of the ACTIVE clients only;
 * `hours-by-reference` asks for a client reference in a text box the mapping
 * files into the link, so it draws no list. Both are editable for two days.
 */
const studioHoursApp = {
  name: 'studio-hours',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'clients',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'stage', type: 'single-line-text' as const },
      ],
    },
    {
      id: 2,
      name: 'time_entries',
      fields: [
        { id: 1, name: 'hours', type: 'decimal' as const, required: true },
        {
          id: 2,
          name: 'client',
          type: 'relationship' as const,
          relatedTable: 'clients',
          relationType: 'many-to-one' as const,
          displayField: 'name',
        },
        {
          id: 3,
          name: 'client_name',
          type: 'lookup' as const,
          relationshipField: 'client',
          relatedField: 'name',
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all' } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'log-hours',
      title: 'Log your hours',
      submitTo: { table: 'time_entries' },
      editAfterSubmit: { window: '48h' },
      fields: [
        { kind: 'table-field' as const, column: 'hours', required: true },
        {
          kind: 'table-field' as const,
          column: 'client',
          optionsSource: {
            table: 'clients',
            displayField: 'name',
            valueField: 'id',
            filter: [{ field: 'stage', operator: 'eq' as const, value: 'active' }],
          },
        },
      ],
    },
    {
      id: 2,
      name: 'hours-by-reference',
      title: 'Log hours against a client reference',
      submitTo: {
        table: 'time_entries',
        mapping: { logged_hours: 'hours', client_reference: 'client' },
      },
      editAfterSubmit: { window: '48h' },
      fields: [
        {
          kind: 'standalone' as const,
          name: 'logged_hours',
          inputType: 'short-text' as const,
          label: 'Hours',
          required: true,
        },
        {
          kind: 'standalone' as const,
          name: 'client_reference',
          inputType: 'short-text' as const,
          label: 'Client reference',
        },
      ],
    },
  ],
}

const studioClients = [
  "INSERT INTO clients (id, name, stage) VALUES (300, 'Atelier Lumière', 'active')",
  "INSERT INTO clients (id, name, stage) VALUES (301, 'Maison Verte', 'prospect')",
  "INSERT INTO clients (id, name, stage) VALUES (302, 'Studio Nord', 'active')",
]

test.describe('US-FORMS-EDIT-AFTER-SUBMIT: a submitter corrects a submission they already sent', () => {
  // ============================================================================
  // @spec tests
  // ============================================================================

  test(
    'APP-FORMS-EDIT-AFTER-SUBMIT-001: a submission to a form with editAfterSubmit answers with a private edit link, shown on the success page, and a form without it answers with none',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: Two forms over the same table, only one of which allows edits
      await startServerWithSchema({
        name: 'edit-link-app',
        tables: [registrationsTable],
        forms: [
          registrationForm({ window: '48h' }),
          { ...registrationForm(), id: 2, name: 'waitlist', title: 'Waitlist' },
        ],
      })

      // WHEN: An attendee submits the form that allows edits
      const editable = await request.post('/api/forms/summit-registration/submissions', {
        data: firstAnswer,
      })

      // THEN: The answer carries an edit link under the form's own path
      expect(editable.status()).toBe(201)
      const body = (await editable.json()) as { submissionId: string; editUrl?: string }
      expect(body.editUrl).toMatch(editUrlPattern)

      // WHEN: Another attendee submits the waitlist form
      const plain = await request.post('/api/forms/waitlist/submissions', {
        data: { ...firstAnswer, attendee: 'Marc Lefebvre', email: 'marc.lefebvre@example.org' },
      })

      // THEN: That submission succeeds and carries no edit link
      expect(plain.status()).toBe(201)
      expect((await plain.json()) as Record<string, unknown>).not.toHaveProperty('editUrl')

      // WHEN: An attendee submits through the page
      await page.goto('/forms/summit-registration')
      await page.locator('input[name="attendee"]').fill('Nadia Kessler')
      await page.locator('input[name="email"]').fill('nadia.kessler@example.org')
      await page.locator('input[name="workshop"]').fill('Civic tech for cities')
      await page.locator('button[type="submit"]').click()

      // THEN: The confirmation offers the edit link
      const link = page.getByRole('link', { name: /edit your answers/i })
      await expect(link).toBeVisible()
      expect(await link.getAttribute('href')).toMatch(editUrlPattern)
    }
  )

  test(
    'APP-FORMS-EDIT-AFTER-SUBMIT-002: opening the edit link reopens the form with the submitted answers',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: A submitted registration and its edit link
      await startServerWithSchema({
        name: 'edit-reopen-app',
        tables: [registrationsTable],
        forms: [registrationForm({ window: '48h' })],
      })
      const submitted = await request.post('/api/forms/summit-registration/submissions', {
        data: firstAnswer,
      })
      const { editUrl } = (await submitted.json()) as { editUrl: string }

      // WHEN: The attendee opens it in a browser with no session
      await page.context().clearCookies()
      await page.goto(editUrl)

      // THEN: Every input holds what was submitted
      await expect(page.locator('input[name="attendee"]')).toHaveValue('Juliette Roussel')
      await expect(page.locator('input[name="email"]')).toHaveValue('juliette.roussel@example.org')
      await expect(page.locator('input[name="workshop"]')).toHaveValue('Open procurement data')
    }
  )

  test(
    'APP-FORMS-EDIT-AFTER-SUBMIT-003: saving an edit updates the same submission and the same record instead of creating new ones',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: A submitted registration
      await startServerWithSchema({
        name: 'edit-update-app',
        tables: [registrationsTable],
        forms: [registrationForm({ window: '48h' })],
      })
      const submitted = await request.post('/api/forms/summit-registration/submissions', {
        data: firstAnswer,
      })
      const { submissionId, editUrl } = (await submitted.json()) as {
        submissionId: string
        editUrl: string
      }
      const token = editUrl.split('/').at(-1)

      // WHEN: The attendee switches workshop through the edit link
      const edited = await request.put(`/api/forms/summit-registration/submissions/edit/${token}`, {
        data: { ...firstAnswer, workshop: 'Data journalism' },
      })

      // THEN: The edit answers with the same submission id
      expect(edited.status()).toBe(200)
      expect(((await edited.json()) as { submissionId: string }).submissionId).toBe(submissionId)

      // THEN: There is still exactly one record, now with the new workshop
      const records = await executeQuery(`SELECT attendee, workshop FROM registrations`)
      expect(records.rows).toEqual([{ attendee: 'Juliette Roussel', workshop: 'Data journalism' }])

      // THEN: There is still exactly one ledger row, holding the edited answers
      const ledger = await executeQuery(
        `SELECT id, data->>'workshop' AS workshop FROM system.form_submissions
         WHERE form_name = 'summit-registration'`
      )
      expect(ledger.rows).toEqual([{ id: submissionId, workshop: 'Data journalism' }])
    }
  )

  test(
    'APP-FORMS-EDIT-AFTER-SUBMIT-004: an edit is validated like the first submission, and a refused edit changes nothing',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: A submitted registration
      await startServerWithSchema({
        name: 'edit-validation-app',
        tables: [registrationsTable],
        forms: [registrationForm({ window: '48h' })],
      })
      const submitted = await request.post('/api/forms/summit-registration/submissions', {
        data: firstAnswer,
      })
      const token = ((await submitted.json()) as { editUrl: string }).editUrl.split('/').at(-1)

      // WHEN: The edit clears a required field
      const edited = await request.put(`/api/forms/summit-registration/submissions/edit/${token}`, {
        data: { ...firstAnswer, workshop: '' },
      })

      // THEN: It is refused with the same validation body a first submission gets
      expect(edited.status()).toBe(400)
      const body = (await edited.json()) as {
        error: string
        fieldErrors: ReadonlyArray<{ name: string }>
      }
      expect(body.error).toBe('validation_failed')
      expect(body.fieldErrors.map((e) => e.name)).toContain('workshop')

      // THEN: The record keeps its first answer
      const record = await executeQuery(`SELECT workshop FROM registrations`)
      expect(record.workshop).toBe('Open procurement data')
    }
  )

  test(
    'APP-FORMS-EDIT-AFTER-SUBMIT-005: once the window has passed, the edit page and the edit endpoint answer 404 exactly as for a link that never existed',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: A form allowing edits for 24 hours, and a registration sent 25 hours ago
      await startServerWithSchema({
        name: 'edit-window-app',
        tables: [registrationsTable],
        forms: [registrationForm({ window: '24h' })],
      })
      const submitted = await request.post('/api/forms/summit-registration/submissions', {
        data: firstAnswer,
      })
      const { editUrl } = (await submitted.json()) as { editUrl: string }
      const token = editUrl.split('/').at(-1)
      await executeQuery(
        `UPDATE system.form_submissions SET submitted_at = NOW() - INTERVAL '25 hours'
         WHERE form_name = 'summit-registration'`
      )

      // WHEN: The attendee opens the link and tries to save an edit
      const opened = await request.get(editUrl)
      const saved = await request.put(`/api/forms/summit-registration/submissions/edit/${token}`, {
        data: { ...firstAnswer, workshop: 'Data journalism' },
      })

      // THEN: Both answer 404, and the record keeps its first answer
      expect(opened.status()).toBe(404)
      expect(saved.status()).toBe(404)
      const record = await executeQuery(`SELECT workshop FROM registrations`)
      expect(record.workshop).toBe('Open procurement data')

      // WHEN: Someone tries a token that was never issued
      const unknown = await request.put(
        '/api/forms/summit-registration/submissions/edit/c0ffee00c0ffee00c0ffee00c0ffee00',
        { data: { ...firstAnswer, workshop: 'Data journalism' } }
      )

      // THEN: The answer is the same 404, byte for byte
      expect(unknown.status()).toBe(404)
      expect(await unknown.text()).toBe(await saved.text())
    }
  )

  test(
    'APP-FORMS-EDIT-AFTER-SUBMIT-006: every edit leaves an update entry in the activity log naming the fields it changed',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: A submitted registration
      await startServerWithSchema({
        name: 'edit-audit-app',
        tables: [registrationsTable],
        forms: [registrationForm({ window: '48h' })],
      })
      const submitted = await request.post('/api/forms/summit-registration/submissions', {
        data: firstAnswer,
      })
      const token = ((await submitted.json()) as { editUrl: string }).editUrl.split('/').at(-1)
      const record = await executeQuery(`SELECT id FROM registrations`)

      // WHEN: The attendee changes only the workshop
      const edited = await request.put(`/api/forms/summit-registration/submissions/edit/${token}`, {
        data: { ...firstAnswer, workshop: 'Data journalism' },
      })
      expect(edited.status()).toBe(200)

      // THEN: One update entry exists for that record, and its changes name the
      // workshop and not the untouched attendee
      const audit = await executeQuery(
        `SELECT action, changes::text AS changes FROM system.activity_logs
         WHERE table_name = 'registrations' AND record_id = $1 AND action = 'update'`,
        [String(record.id)]
      )
      expect(audit.rows).toHaveLength(1)
      expect(audit.rows[0].changes).toContain('workshop')
      expect(audit.rows[0].changes).toContain('Data journalism')
      expect(audit.rows[0].changes).not.toContain('attendee')
    }
  )

  test(
    "APP-FORMS-EDIT-AFTER-SUBMIT-007: an edit does not fire the form's submit automation again, while the table's record-update automation does fire",
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: A registration form with a submit automation, and an update automation on its table
      await startServerWithSchema({
        name: 'edit-automations-app',
        tables: [
          registrationsTable,
          {
            id: 2,
            name: 'changes',
            fields: [{ id: 1, name: 'note', type: 'single-line-text' as const }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [registrationForm({ window: '48h' })],
        automations: [
          {
            name: 'welcome-attendee',
            trigger: { type: 'form' as const, form: 'summit-registration' },
            actions: [
              {
                name: 'logWelcome',
                type: 'record' as const,
                operator: 'create' as const,
                props: { table: 'changes', data: { note: 'welcome sent' } },
              },
            ],
          },
          {
            name: 'note-registration-change',
            trigger: {
              type: 'record' as const,
              table: 'registrations',
              events: ['update' as const],
            },
            actions: [
              {
                name: 'logChange',
                type: 'record' as const,
                operator: 'create' as const,
                props: { table: 'changes', data: { note: 'registration changed' } },
              },
            ],
          },
        ],
      })
      const submitted = await request.post('/api/forms/summit-registration/submissions', {
        data: firstAnswer,
      })
      const token = ((await submitted.json()) as { editUrl: string }).editUrl.split('/').at(-1)
      await expect.poll(() => countRunsByName(executeQuery, 'welcome-attendee')).toBe(1)

      // WHEN: The attendee edits the registration
      const edited = await request.put(`/api/forms/summit-registration/submissions/edit/${token}`, {
        data: { ...firstAnswer, workshop: 'Data journalism' },
      })
      expect(edited.status()).toBe(200)

      // THEN: The record-update automation ran (proving automations are processed) ...
      await expect.poll(() => countRunsByName(executeQuery, 'note-registration-change')).toBe(1)

      // THEN: ... and the submit automation still ran only once
      expect(await countRunsByName(executeQuery, 'welcome-attendee')).toBe(1)
    }
  )

  // ============================================================================
  test(
    'APP-FORMS-EDIT-AFTER-SUBMIT-008: on a form with a submission cap, saving an edit updates the record the submission wrote, and the stored submission names that record',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: The registration, editable for two days and capped at a hundred attendees
      await startServerWithSchema({
        name: 'edit-capped-app',
        tables: [registrationsTable],
        forms: [{ ...registrationForm({ window: '48h' }), availability: { maxSubmissions: 100 } }],
      })
      const submitted = await request.post('/api/forms/summit-registration/submissions', {
        data: firstAnswer,
      })
      expect(submitted.status()).toBe(201)
      const { editUrl } = (await submitted.json()) as { editUrl: string }
      const token = editUrl.split('/').at(-1)

      // WHEN: The attendee switches workshop through the edit link
      const edited = await request.put(`/api/forms/summit-registration/submissions/edit/${token}`, {
        data: { ...firstAnswer, workshop: 'Data journalism' },
      })
      expect(edited.status()).toBe(200)

      // THEN: The one record holds the new workshop
      const records = await executeQuery(`SELECT attendee, workshop FROM registrations`)
      expect(records.rows).toEqual([{ attendee: 'Juliette Roussel', workshop: 'Data journalism' }])

      // THEN: The stored submission names that record
      const linked = await executeQuery(
        `SELECT s.linked_record_id = CAST(r.id AS TEXT) AS linked
         FROM system.form_submissions s, registrations r
         WHERE s.form_name = 'summit-registration'`
      )
      expect(linked.rows).toEqual([{ linked: true }])
    }
  )

  test(
    'APP-FORMS-EDIT-AFTER-SUBMIT-009: an edit moving an answer the mapping files into a link column to a session the attendee cannot read is answered exactly as an edit naming a missing session, and the record keeps its session',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a summit whose sessions are public once published, and a
      // registration form asking for a session as a standalone question the
      // mapping files into the registration's session link, editable for two days
      await startServerWithSchema({
        name: 'edit-mapped-link-app',
        tables: [
          {
            id: 1,
            name: 'sessions',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
              { id: 2, name: 'status', type: 'single-line-text' as const },
            ],
            permissions: { read: 'all' as const },
            rowLevelPermissions: {
              read: { when: { field: 'status', operator: 'eq' as const, value: 'published' } },
            },
          },
          {
            id: 2,
            name: 'registrations',
            fields: [
              { id: 1, name: 'attendee', type: 'single-line-text' as const, required: true },
              {
                id: 2,
                name: 'session',
                type: 'relationship' as const,
                relatedTable: 'sessions',
                relationType: 'many-to-one' as const,
                displayField: 'title',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all' } as const,
          },
        ],
        forms: [
          {
            id: 1,
            name: 'summit-registration',
            title: 'Open Data Summit — Registration',
            submitTo: { table: 'registrations', mapping: { chosen_session: 'session' } },
            editAfterSubmit: { window: '48h' },
            fields: [
              { kind: 'table-field' as const, column: 'attendee', required: true },
              {
                kind: 'standalone' as const,
                name: 'chosen_session',
                inputType: 'short-text' as const,
                label: 'Session',
              },
            ],
          },
        ],
      })
      await executeQuery([
        "INSERT INTO sessions (id, title, status) VALUES (100, 'Open procurement data', 'published')",
        "INSERT INTO sessions (id, title, status) VALUES (101, 'Unannounced keynote', 'draft')",
      ])
      const submitted = await request.post('/api/forms/summit-registration/submissions', {
        data: { attendee: 'Juliette Roussel', chosen_session: '100' },
      })
      expect(submitted.status(), await submitted.text()).toBe(201)
      const token = ((await submitted.json()) as { editUrl: string }).editUrl.split('/').at(-1)
      const editTo = (session: string) =>
        request.put(`/api/forms/summit-registration/submissions/edit/${token}`, {
          data: { attendee: 'Juliette Roussel', chosen_session: session },
        })

      // WHEN (reference answer): the attendee moves to a session that does not exist
      const missing = await editTo('99999')

      // AND: to the unpublished keynote
      const draft = await editTo('101')

      // THEN: the missing session is refused, and the keynote is answered
      // exactly as the missing session, status and body, naming nothing of it
      expect([missing.status(), draft.status()]).toEqual([400, 400])
      const draftBody = await draft.text()
      expect(JSON.parse(draftBody)).toEqual(await missing.json())
      expect(draftBody).not.toContain('keynote')

      // AND: the registration keeps the published session
      const records = await executeQuery('SELECT session FROM registrations')
      expect(records.rows.map((row) => String(row['session']))).toEqual(['100'])
    }
  )

  test(
    'APP-FORMS-EDIT-AFTER-SUBMIT-010: a link question answers its visitor the same way on the first submission and on the edit: a row the form offers is accepted, and a row it does not offer gets the answer a missing row gets, though she cannot read the linked table',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the studio's hours form, offering only the active clients of a
      // client list a visitor who is not signed in cannot read
      await startServerWithSchema(studioHoursApp)
      await executeQuery(studioClients)
      expect((await request.get('/api/tables/clients/records')).ok()).toBe(false)
      const page = await (await request.get('/forms/log-hours')).text()
      expect(page).toContain('Atelier Lumière')
      expect(page).not.toContain('Maison Verte')

      // WHEN: she logs hours against an active client, then against the
      // prospect the form does not offer, then against a client that does not exist
      const submitTo = (client: string) =>
        request.post('/api/forms/log-hours/submissions', { data: { hours: 6, client } })
      const accepted = await submitTo('300')
      const unofferedOnSubmit = await submitTo('301')
      const missingOnSubmit = await submitTo('99999')

      // THEN: the active client is accepted, and the prospect is answered
      // exactly as the missing client
      expect(accepted.status(), await accepted.text()).toBe(201)
      expect(unofferedOnSubmit.status()).toBe(400)
      const submitRefusal = await missingOnSubmit.json()
      expect(await unofferedOnSubmit.json()).toEqual(submitRefusal)

      // WHEN: through the edit link she moves the entry to the prospect, to a
      // client that does not exist, then to the other active client
      const token = ((await accepted.json()) as { editUrl: string }).editUrl.split('/').at(-1)
      const editTo = (client: string) =>
        request.put(`/api/forms/log-hours/submissions/edit/${token}`, {
          data: { hours: 7, client },
        })
      const unofferedOnEdit = await editTo('301')
      const missingOnEdit = await editTo('99999')
      const entryAfterRefusals = await executeQuery('SELECT hours, client FROM time_entries')
      const moved = await editTo('302')

      // THEN: the edit answers both refusals exactly as the first submission
      // did, naming nothing of the prospect, and stores nothing until the move
      // to the offered client, which is accepted
      expect(await unofferedOnEdit.json()).toEqual(submitRefusal)
      expect(await missingOnEdit.json()).toEqual(submitRefusal)
      expect(entryAfterRefusals.rows).toEqual([{ hours: '6', client: 300 }])
      expect(moved.status(), await moved.text()).toBe(200)
      const entry = await executeQuery('SELECT hours, client FROM time_entries')
      expect(entry.rows).toEqual([{ hours: '7', client: 302 }])
    }
  )

  test(
    'APP-FORMS-EDIT-AFTER-SUBMIT-011: a question the mapping files into a link draws no list, so it accepts any client the form could offer on the first submission and on the edit alike, refuses a missing one the same way on both, and never shows its visitor the name of a client she cannot read',
    { tag: ['@spec', '@domain:forms'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the studio's reference form, whose client reference the
      // mapping files into the link, over a client list the visitor cannot read
      await startServerWithSchema(studioHoursApp)
      await executeQuery(studioClients)

      // WHEN: she logs hours against the prospect's reference, then against a
      // reference that does not exist
      const submitTo = (reference: string) =>
        request.post('/api/forms/hours-by-reference/submissions', {
          data: { logged_hours: '3', client_reference: reference },
        })
      const accepted = await submitTo('301')
      const missingOnSubmit = await submitTo('99999')

      // THEN: the prospect is accepted, and the missing reference is refused
      expect(accepted.status(), await accepted.text()).toBe(201)
      expect(missingOnSubmit.status()).toBe(400)
      const submitRefusal = await missingOnSubmit.json()

      // WHEN: through the edit link she names a missing reference, then an active client
      const editUrl = ((await accepted.json()) as { editUrl: string }).editUrl
      const token = editUrl.split('/').at(-1)
      const editTo = (reference: string) =>
        request.put(`/api/forms/hours-by-reference/submissions/edit/${token}`, {
          data: { logged_hours: '4', client_reference: reference },
        })
      const missingOnEdit = await editTo('99999')
      const moved = await editTo('300')

      // THEN: the edit refuses the missing reference exactly as the first
      // submission did, and accepts the active client
      expect(await missingOnEdit.json()).toEqual(submitRefusal)
      expect(moved.status(), await moved.text()).toBe(200)

      // AND: what she can read back, the entry through the records API and the
      // edit page, names neither client: the linked client's name is not hers to read
      const entries = await request.get('/api/tables/time_entries/records')
      expect(entries.status()).toBe(200)
      const entriesBody = await entries.text()
      expect(entriesBody).toContain('"client":"300"')
      expect(entriesBody).not.toContain('client_name')
      expect(entriesBody).not.toContain('Atelier Lumière')
      const editPage = await (await request.get(editUrl)).text()
      expect(editPage).not.toContain('Atelier Lumière')
      expect(editPage).not.toContain('Maison Verte')

      // AND (control): the studio's admin, who may read the client list, reads that name on the entry
      await createAuthenticatedAdmin({
        email: 'nadia.ferrand@studio.example',
        password: 'StudioAdmin123!',
        name: 'Nadia Ferrand',
      })
      const asAdmin = await (await request.get('/api/tables/time_entries/records')).text()
      expect(asAdmin).toContain('Atelier Lumière')
    }
  )

  test(
    'APP-FORMS-EDIT-AFTER-SUBMIT-013: an edit that leaves a file question alone saves the other answers, whatever the office has done with the file since: its field keeps what the office left there, and the submission no longer lists a file that is gone',
    { tag: ['@spec', '@domain:forms'] },
    async ({
      startServerWithSchema,
      playwright,
      request,
      executeQuery,
      createAuthenticatedAdmin,
    }) => {
      for (const engine of DB_ENGINES) {
        // GIVEN: a registration asking for a badge photo, filed by three visitors
        const { url } = await startServerWithSchema(badgePhotosApp, {
          databaseEngine: engine,
          freshDatabase: true,
          mode: 'spawn',
        })
        await createAuthenticatedAdmin({ email: 'office@opendata.example' })
        const visitor = await playwright.request.newContext({ baseURL: url })
        const register = async (attendee: string) => {
          const sent = await visitor.post('/api/forms/badge-photo/submissions', {
            multipart: { attendee, photo: pdfNamed(`${attendee}.pdf`) },
          })
          expect(sent.status(), await sent.text()).toBe(201)
          const { editUrl, linkedRecordId } = (await sent.json()) as {
            readonly editUrl: string
            readonly linkedRecordId: string
          }
          return { token: editUrl.split('/').at(-1) ?? '', id: linkedRecordId }
        }
        try {
          const cleared = await register('juliette')
          const replaced = await register('karim')
          const untouched = await register('lea')

          // GIVEN: the office has since cleared one photo, and replaced another it keeps elsewhere
          const karim = await executeQuery(
            "SELECT CAST(photo AS TEXT) AS photo FROM registrations WHERE attendee = 'karim'"
          )
          const first = /[\w-]+-karim\.pdf/.exec(String(karim.rows[0]?.['photo']))?.[0]
          const archived = await request.post('/api/tables/registrations/records', {
            data: { fields: { attendee: 'Archive', photo: first } },
          })
          expect(archived.status(), await archived.text()).toBe(201)
          const uploaded = await request.post('/api/buckets/photos/files', {
            multipart: { file: pdfNamed('retaken.pdf') },
          })
          const { key: retaken } = (await uploaded.json()) as { readonly key: string }
          expect((await setPhoto(request, cleared.id, null)).status()).toBe(200)
          expect((await setPhoto(request, replaced.id, retaken)).status()).toBe(200)

          // WHEN: each visitor corrects her name alone
          const save = async (token: string, attendee: string) => {
            const saved = await visitor.put(`/api/forms/badge-photo/submissions/edit/${token}`, {
              data: { attendee },
            })
            return saved.status()
          }
          const saved = [
            await save(cleared.token, 'Juliette Roussel'),
            await save(replaced.token, 'Karim Benali'),
            await save(untouched.token, 'Lea Fournier'),
          ]

          // THEN: every name is saved, and each photo is as the office left it
          expect(saved, engine).toEqual([200, 200, 200])
          const { rows } = await executeQuery(
            'SELECT attendee, CAST(photo AS TEXT) AS photo FROM registrations ORDER BY attendee'
          )
          expect(rows, engine).toEqual([
            { attendee: 'Archive', photo: expect.stringContaining('karim.pdf') },
            { attendee: 'Juliette Roussel', photo: null },
            { attendee: 'Karim Benali', photo: expect.stringContaining('retaken.pdf') },
            { attendee: 'Lea Fournier', photo: expect.stringContaining('lea.pdf') },
          ])

          // THEN: the submissions list no file that is gone, and still list those that are not
          const ledger =
            engine === 'postgres' ? 'system.form_submissions' : 'system_form_submissions'
          const entries = await executeQuery(`SELECT CAST(data AS TEXT) AS data FROM ${ledger}`)
          const listed = entries.rows.map(({ data }) => String(data)).join()
          expect(
            ['juliette.pdf', 'karim.pdf', 'lea.pdf'].filter((name) => listed.includes(name)),
            engine
          ).toEqual(['karim.pdf', 'lea.pdf'])
        } finally {
          await visitor.dispose()
        }
      }
    }
  )

  test(
    'APP-FORMS-EDIT-AFTER-SUBMIT-012: the edit page sends no referrer, and an edit sent from it without JavaScript comes back to the edit page, which sends none either, with the record changed',
    { tag: ['@spec', '@domain:forms'] },
    async ({ page, browser, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: A submitted registration and its edit link
      await startServerWithSchema({
        name: 'edit-no-referrer-app',
        tables: [registrationsTable],
        forms: [registrationForm({ window: '48h' })],
      })
      const submitted = await request.post('/api/forms/summit-registration/submissions', {
        data: firstAnswer,
      })
      const { editUrl } = (await submitted.json()) as { editUrl: string }
      expect(editUrl).toMatch(editUrlPattern)

      // WHEN: The attendee opens the edit link
      await page.context().clearCookies()
      const opened = await page.goto(editUrl)

      // THEN: The page carrying the token in its address tells the browser to send no
      // referrer, so the next page she opens, here or elsewhere, never learns the link
      expect(opened?.headers()['referrer-policy']).toBe('no-referrer')
      await expect(page.locator('input[name="workshop"]')).toHaveValue('Open procurement data')

      // THEN: The same form opened without a link keeps the app's usual policy
      const plain = await request.get('/forms/summit-registration')
      expect(plain.headers()['referrer-policy']).toBe('strict-origin-when-cross-origin')

      // WHEN: She switches workshop in a browser that runs no script, and sends the edit
      const noScript = await browser.newContext({
        baseURL: new URL(page.url()).origin,
        javaScriptEnabled: false,
      })
      try {
        const still = await noScript.newPage()
        await still.goto(editUrl)
        await still.locator('input[name="workshop"]').fill('Data journalism')
        const backOnEditPage = still.waitForResponse(
          (response) =>
            new URL(response.url()).pathname === editUrl && response.request().method() === 'GET'
        )
        await still.getByRole('button', { name: 'Submit' }).click()

        // THEN: The browser comes back to the edit page, which still sends no referrer
        const landed = await backOnEditPage
        expect(landed.headers()['referrer-policy']).toBe('no-referrer')

        // THEN: The record holds the new workshop, still one record
        const records = await executeQuery(`SELECT attendee, workshop FROM registrations`)
        expect(records.rows).toEqual([
          { attendee: 'Juliette Roussel', workshop: 'Data journalism' },
        ])
      } finally {
        await noScript.close()
      }
    }
  )

  // @regression test
  // ============================================================================

  test(
    'APP-FORMS-EDIT-AFTER-SUBMIT-REGRESSION: an attendee registers, reopens the edit link, switches workshop, and the link closes once the window has passed',
    { tag: ['@regression', '@domain:forms'] },
    async ({
      page,
      browser,
      playwright,
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
    }) => {
      await startServerWithSchema({
        name: 'edit-regression-app',
        tables: [
          registrationsTable,
          {
            id: 2,
            name: 'changes',
            fields: [{ id: 1, name: 'note', type: 'single-line-text' as const }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          registrationForm({ window: '24h' }),
          { ...registrationForm(), id: 2, name: 'waitlist', title: 'Waitlist' },
          {
            ...registrationForm({ window: '24h' }),
            id: 3,
            name: 'capped-registration',
            title: 'Capped registration',
            availability: { maxSubmissions: 100 },
          },
        ],
        automations: [
          {
            name: 'welcome-attendee',
            trigger: { type: 'form' as const, form: 'summit-registration' },
            actions: [
              {
                name: 'logWelcome',
                type: 'record' as const,
                operator: 'create' as const,
                props: { table: 'changes', data: { note: 'welcome sent' } },
              },
            ],
          },
          {
            name: 'note-registration-change',
            trigger: {
              type: 'record' as const,
              table: 'registrations',
              events: ['update' as const],
            },
            actions: [
              {
                name: 'logChange',
                type: 'record' as const,
                operator: 'create' as const,
                props: { table: 'changes', data: { note: 'registration changed' } },
              },
            ],
          },
        ],
      })
      let submissionId = ''
      let editUrl = ''
      let token = ''

      await test.step('APP-FORMS-EDIT-AFTER-SUBMIT-001: only the editable form answers with an edit link', async () => {
        const submitted = await request.post('/api/forms/summit-registration/submissions', {
          data: firstAnswer,
        })
        expect(submitted.status()).toBe(201)
        ;({ submissionId, editUrl } = (await submitted.json()) as {
          submissionId: string
          editUrl: string
        })
        expect(editUrl).toMatch(editUrlPattern)
        token = editUrl.split('/').at(-1) ?? ''
        const plain = await request.post('/api/forms/waitlist/submissions', {
          data: { ...firstAnswer, attendee: 'Marc Lefebvre', email: 'marc.lefebvre@example.org' },
        })
        expect((await plain.json()) as Record<string, unknown>).not.toHaveProperty('editUrl')
      })

      await test.step('APP-FORMS-EDIT-AFTER-SUBMIT-002: the link reopens the submitted answers', async () => {
        await page.goto(editUrl)
        await expect(page.locator('input[name="workshop"]')).toHaveValue('Open procurement data')
      })

      await test.step('APP-FORMS-EDIT-AFTER-SUBMIT-004: an invalid edit is refused and changes nothing', async () => {
        const refused = await request.put(
          `/api/forms/summit-registration/submissions/edit/${token}`,
          {
            data: { ...firstAnswer, workshop: '' },
          }
        )
        expect(refused.status()).toBe(400)
      })

      await test.step('APP-FORMS-EDIT-AFTER-SUBMIT-003: a valid edit updates the same rows', async () => {
        const edited = await request.put(
          `/api/forms/summit-registration/submissions/edit/${token}`,
          {
            data: { ...firstAnswer, workshop: 'Data journalism' },
          }
        )
        expect(edited.status()).toBe(200)
        expect(((await edited.json()) as { submissionId: string }).submissionId).toBe(submissionId)
        const records = await executeQuery(
          `SELECT workshop FROM registrations WHERE attendee = 'Juliette Roussel'`
        )
        expect(records.rows).toEqual([{ workshop: 'Data journalism' }])
      })

      await test.step('APP-FORMS-EDIT-AFTER-SUBMIT-006: the edit is in the activity log', async () => {
        const audit = await executeQuery(
          `SELECT changes::text AS changes FROM system.activity_logs
           WHERE table_name = 'registrations' AND action = 'update'`
        )
        expect(audit.rows).toHaveLength(1)
        expect(audit.rows[0].changes).toContain('workshop')
      })

      await test.step('APP-FORMS-EDIT-AFTER-SUBMIT-007: the update automation ran, the submit automation did not re-run', async () => {
        await expect.poll(() => countRunsByName(executeQuery, 'note-registration-change')).toBe(1)
        expect(await countRunsByName(executeQuery, 'welcome-attendee')).toBe(1)
      })

      await test.step('APP-FORMS-EDIT-AFTER-SUBMIT-012: the edit page sends no referrer, and an edit sent from it without JavaScript comes back to it, which sends none either', async () => {
        const opened = await page.goto(editUrl)
        expect(opened?.headers()['referrer-policy']).toBe('no-referrer')
        const plain = await request.get('/forms/summit-registration')
        expect(plain.headers()['referrer-policy']).toBe('strict-origin-when-cross-origin')
        const noScript = await browser.newContext({
          baseURL: new URL(page.url()).origin,
          javaScriptEnabled: false,
        })
        try {
          const still = await noScript.newPage()
          await still.goto(editUrl)
          await still.locator('input[name="workshop"]').fill('Open procurement data')
          const backOnEditPage = still.waitForResponse(
            (response) =>
              new URL(response.url()).pathname === editUrl && response.request().method() === 'GET'
          )
          await still.getByRole('button', { name: 'Submit' }).click()
          const landed = await backOnEditPage
          expect(landed.headers()['referrer-policy']).toBe('no-referrer')
          const records = await executeQuery(
            `SELECT workshop FROM registrations WHERE attendee = 'Juliette Roussel'`
          )
          expect(records.rows).toEqual([{ workshop: 'Open procurement data' }])
        } finally {
          await noScript.close()
        }
      })

      await test.step('APP-FORMS-EDIT-AFTER-SUBMIT-005: past the window, the link answers 404', async () => {
        await executeQuery(
          `UPDATE system.form_submissions SET submitted_at = NOW() - INTERVAL '25 hours'
           WHERE id = $1`,
          [submissionId]
        )
        expect((await request.get(editUrl)).status()).toBe(404)
        const saved = await request.put(
          `/api/forms/summit-registration/submissions/edit/${token}`,
          {
            data: { ...firstAnswer, workshop: 'Open procurement data' },
          }
        )
        expect(saved.status()).toBe(404)
      })

      await test.step('APP-FORMS-EDIT-AFTER-SUBMIT-008: on a capped form, an edit updates the record the submission names', async () => {
        const capped = await request.post('/api/forms/capped-registration/submissions', {
          data: { ...firstAnswer, attendee: 'Hugo Martin', email: 'hugo.martin@example.org' },
        })
        expect(capped.status()).toBe(201)
        const cappedToken = ((await capped.json()) as { editUrl: string }).editUrl.split('/').at(-1)
        const edited = await request.put(
          `/api/forms/capped-registration/submissions/edit/${cappedToken}`,
          {
            data: {
              ...firstAnswer,
              attendee: 'Hugo Martin',
              email: 'hugo.martin@example.org',
              workshop: 'Data journalism',
            },
          }
        )
        expect(edited.status()).toBe(200)
        const records = await executeQuery(
          `SELECT workshop FROM registrations WHERE attendee = 'Hugo Martin'`
        )
        expect(records.rows).toEqual([{ workshop: 'Data journalism' }])
        const linked = await executeQuery(
          `SELECT s.linked_record_id = CAST(r.id AS TEXT) AS linked
           FROM system.form_submissions s, registrations r
           WHERE s.form_name = 'capped-registration' AND r.attendee = 'Hugo Martin'`
        )
        expect(linked.rows).toEqual([{ linked: true }])
      })

      await test.step('APP-FORMS-EDIT-AFTER-SUBMIT-009: an edit mapping an answer into a link to a hidden session is answered as a missing one', async () => {
        await startServerWithSchema(
          {
            name: 'edit-mapped-link-app',
            tables: [
              {
                id: 1,
                name: 'sessions',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
                  { id: 2, name: 'status', type: 'single-line-text' as const },
                ],
                permissions: { read: 'all' as const },
                rowLevelPermissions: {
                  read: { when: { field: 'status', operator: 'eq' as const, value: 'published' } },
                },
              },
              {
                id: 2,
                name: 'registrations',
                fields: [
                  { id: 1, name: 'attendee', type: 'single-line-text' as const, required: true },
                  {
                    id: 2,
                    name: 'session',
                    type: 'relationship' as const,
                    relatedTable: 'sessions',
                    relationType: 'many-to-one' as const,
                    displayField: 'title',
                  },
                ],
                permissions: { read: 'all', create: 'all', update: 'all' } as const,
              },
            ],
            forms: [
              {
                id: 1,
                name: 'summit-registration',
                title: 'Open Data Summit — Registration',
                submitTo: { table: 'registrations', mapping: { chosen_session: 'session' } },
                editAfterSubmit: { window: '48h' },
                fields: [
                  { kind: 'table-field' as const, column: 'attendee', required: true },
                  {
                    kind: 'standalone' as const,
                    name: 'chosen_session',
                    inputType: 'short-text' as const,
                    label: 'Session',
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await executeQuery([
          "INSERT INTO sessions (id, title, status) VALUES (100, 'Open procurement data', 'published')",
          "INSERT INTO sessions (id, title, status) VALUES (101, 'Unannounced keynote', 'draft')",
        ])
        const submitted = await request.post('/api/forms/summit-registration/submissions', {
          data: { attendee: 'Juliette Roussel', chosen_session: '100' },
        })
        expect(submitted.status()).toBe(201)
        const mappedToken = ((await submitted.json()) as { editUrl: string }).editUrl
          .split('/')
          .at(-1)
        const editTo = (session: string) =>
          request.put(`/api/forms/summit-registration/submissions/edit/${mappedToken}`, {
            data: { attendee: 'Juliette Roussel', chosen_session: session },
          })
        const missing = await editTo('99999')
        const draft = await editTo('101')
        expect([missing.status(), draft.status()]).toEqual([400, 400])
        expect(await draft.json()).toEqual(await missing.json())
        const records = await executeQuery('SELECT session FROM registrations')
        expect(records.rows.map((row) => String(row['session']))).toEqual(['100'])
      })

      // One boot of the studio's hours forms serves the two link steps below.
      await startServerWithSchema(studioHoursApp, { freshDatabase: true })
      await executeQuery(studioClients)

      await test.step('APP-FORMS-EDIT-AFTER-SUBMIT-010: a link outside the offer is refused alike on submission and edit', async () => {
        expect((await request.get('/api/tables/clients/records')).ok()).toBe(false)
        const submitTo = (client: string) =>
          request.post('/api/forms/log-hours/submissions', { data: { hours: 6, client } })
        const accepted = await submitTo('300')
        expect(accepted.status()).toBe(201)
        const unofferedOnSubmit = await submitTo('301')
        expect(unofferedOnSubmit.status()).toBe(400)
        const submitRefusal = await (await submitTo('99999')).json()
        expect(await unofferedOnSubmit.json()).toEqual(submitRefusal)
        const logToken = ((await accepted.json()) as { editUrl: string }).editUrl.split('/').at(-1)
        const editTo = (client: string) =>
          request.put(`/api/forms/log-hours/submissions/edit/${logToken}`, {
            data: { hours: 7, client },
          })
        expect(await (await editTo('301')).json()).toEqual(submitRefusal)
        expect(await (await editTo('99999')).json()).toEqual(submitRefusal)
        expect((await editTo('302')).status()).toBe(200)
        const entry = await executeQuery('SELECT hours, client FROM time_entries')
        expect(entry.rows).toEqual([{ hours: '7', client: 302 }])
      })

      await test.step('APP-FORMS-EDIT-AFTER-SUBMIT-011: a mapped link question is judged alike on both doors and names no unreadable client', async () => {
        const submitTo = (reference: string) =>
          request.post('/api/forms/hours-by-reference/submissions', {
            data: { logged_hours: '3', client_reference: reference },
          })
        const accepted = await submitTo('301')
        expect(accepted.status()).toBe(201)
        const missingOnSubmit = await submitTo('99999')
        expect(missingOnSubmit.status()).toBe(400)
        const referenceUrl = ((await accepted.json()) as { editUrl: string }).editUrl
        const editTo = (reference: string) =>
          request.put(
            `/api/forms/hours-by-reference/submissions/edit/${referenceUrl.split('/').at(-1)}`,
            { data: { logged_hours: '4', client_reference: reference } }
          )
        expect(await (await editTo('99999')).json()).toEqual(await missingOnSubmit.json())
        expect((await editTo('300')).status()).toBe(200)
        const entries = await (await request.get('/api/tables/time_entries/records')).text()
        expect(entries).toContain('"client":"300"')
        expect(entries).not.toContain('Atelier Lumière')
        expect(await (await request.get(referenceUrl)).text()).not.toContain('Atelier Lumière')
        await createAuthenticatedAdmin({
          email: 'nadia.ferrand@studio.example',
          password: 'StudioAdmin123!',
          name: 'Nadia Ferrand',
        })
        const asAdmin = await (await request.get('/api/tables/time_entries/records')).text()
        expect(asAdmin).toContain('Atelier Lumière')
      })

      for (const engine of DB_ENGINES) {
        await test.step(`APP-FORMS-EDIT-AFTER-SUBMIT-013: an edit that leaves a file question alone keeps what the office left there, on ${engine}`, async () => {
          const { url } = await startServerWithSchema(badgePhotosApp, {
            databaseEngine: engine,
            freshDatabase: true,
            mode: 'spawn',
          })
          await createAuthenticatedAdmin({ email: 'office@opendata.example' })
          const visitor = await playwright.request.newContext({ baseURL: url })
          const register = async (attendee: string) => {
            const sent = await visitor.post('/api/forms/badge-photo/submissions', {
              multipart: { attendee, photo: pdfNamed(`${attendee}.pdf`) },
            })
            expect(sent.status(), await sent.text()).toBe(201)
            const entry = (await sent.json()) as { editUrl: string; linkedRecordId: string }
            return { address: entry.editUrl.split('/').at(-1), id: entry.linkedRecordId }
          }
          const rename = async (address: string | undefined, attendee: string) =>
            (
              await visitor.put(`/api/forms/badge-photo/submissions/edit/${address}`, {
                data: { attendee },
              })
            ).status()
          try {
            // The office clears one photo, replaces another, and leaves the third
            const [cleared, replaced, untouched] = [
              await register('juliette'),
              await register('karim'),
              await register('lea'),
            ]
            const uploaded = await request.post('/api/buckets/photos/files', {
              multipart: { file: pdfNamed('retaken.pdf') },
            })
            const { key: retaken } = (await uploaded.json()) as { readonly key: string }
            expect((await setPhoto(request, cleared.id, null)).status()).toBe(200)
            expect((await setPhoto(request, replaced.id, retaken)).status()).toBe(200)

            // Each visitor corrects her name alone
            expect([
              await rename(cleared.address, 'Juliette Roussel'),
              await rename(replaced.address, 'Karim Benali'),
              await rename(untouched.address, 'Lea Fournier'),
            ]).toEqual([200, 200, 200])
            const { rows } = await executeQuery(
              'SELECT attendee, CAST(photo AS TEXT) AS photo FROM registrations ORDER BY attendee'
            )
            expect(rows).toEqual([
              { attendee: 'Juliette Roussel', photo: null },
              { attendee: 'Karim Benali', photo: expect.stringContaining('retaken.pdf') },
              { attendee: 'Lea Fournier', photo: expect.stringContaining('lea.pdf') },
            ])
            const ledger =
              engine === 'postgres' ? 'system.form_submissions' : 'system_form_submissions'
            const entries = await executeQuery(`SELECT CAST(data AS TEXT) AS data FROM ${ledger}`)
            const listed = entries.rows.map(({ data }) => String(data)).join()
            expect(listed).toContain('lea.pdf')
            expect(listed).not.toContain('juliette.pdf')
          } finally {
            await visitor.dispose()
          }
        })
      }
    }
  )
})
