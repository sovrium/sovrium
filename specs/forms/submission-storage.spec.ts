/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { randomUUID } from 'node:crypto'
import {
  countRunsByName,
  countSubmissionsByFormName,
  expect,
  getLatestSubmissionByFormName,
  test,
} from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { ExecuteQueryFn } from '@/specs/fixtures'

/**
 * E2E Tests for Form Submission Storage
 *
 * User Story: US-FORMS-SUBMISSION-STORAGE
 *
 * Covers transactional dual-write semantics: bound table + form_submissions
 * ledger; submitTo.automation post-commit invocation; storeSubmission: false
 * opt-out; submission lifecycle states; submitTo.mapping; column existence
 * cross-validation.
 */

const leadsTable = {
  id: 1,
  name: 'leads',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'email', type: 'email' as const, required: true },
  ],
}

const notifyAutomation = {
  name: 'notify-sales',
  trigger: { type: 'form' as const, form: 'contact' },
  actions: [
    {
      name: 'logIt',
      type: 'http' as const,
      operator: 'post' as const,
      // An IPv4 literal, never `localhost`: the target must REFUSE at once. On a
      // host whose IPv6 loopback is filtered (the CI runner allows 127.0.0.0/8
      // only), `localhost` dials `::1` first and hangs to the 15 s request
      // timeout, past every ledger poll below.
      props: { url: 'http://127.0.0.1:9999/sink' },
    },
  ],
}

/**
 * A contact form whose form automation hands each lead to a slow enrichment —
 * a code step that takes `runMs`, the way a call to a third-party directory
 * would. Its ledger row is what tells a reader whether that work is done.
 */
const slowEnrichmentApp = (runMs: number) => ({
  name: 'slow-enrichment-app',
  tables: [
    {
      ...leadsTable,
      permissions: {
        read: 'all',
        comment: 'all',
        create: 'all',
        update: 'all',
        delete: 'all',
      } as const,
    },
  ],
  automations: [
    {
      name: 'enrich-lead',
      trigger: { type: 'form' as const, form: 'contact' },
      actions: [
        {
          name: 'enrich',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: {
            timeout: 60_000,
            code: `async function execute() { await new Promise((resolve) => setTimeout(resolve, ${String(runMs)})); return { enriched: true } }`,
          },
        },
      ],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'contact',
      title: 'Contact',
      submitTo: { table: 'leads' },
      fields: [
        { kind: 'table-field' as const, column: 'name', required: true },
        { kind: 'table-field' as const, column: 'email', required: true },
      ],
    },
  ],
})

test.describe('US-FORMS-SUBMISSION-STORAGE: Submission Storage', () => {
  test(
    'APP-FORMS-052: submitTo.table dual-write — one row in table AND one in form_submissions, transactional',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: A contact form bound to the leads table (default storeSubmission: true)
      await startServerWithSchema({
        name: 'dual-write-app',
        tables: [
          {
            ...leadsTable,
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact',
            submitTo: { table: 'leads' },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'email', required: true },
            ],
          },
        ],
      })

      // WHEN: A successful submission arrives
      const r = await request.post('/api/forms/contact/submissions', {
        data: { name: 'Carol', email: 'c@x.example' },
      })
      expect(r.status()).toBe(201)

      // THEN: Exactly one row in leads AND exactly one row in form_submissions
      const leadsRow = await executeQuery('SELECT count(*)::int AS n FROM leads')
      expect((leadsRow.rows[0] as { n: number }).n).toBe(1)
      expect(await countSubmissionsByFormName(executeQuery, 'contact')).toBe(1)
    }
  )

  test(
    'APP-FORMS-053: bound-table failure rolls back the ledger row too',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: A contact form bound to leads where name is required at the column level
      await startServerWithSchema({
        name: 'rollback-app',
        tables: [
          {
            ...leadsTable,
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact',
            submitTo: { table: 'leads' },
            fields: [
              { kind: 'table-field', column: 'name' },
              // Send a malformed email through to trigger a constraint violation
              { kind: 'table-field', column: 'email', required: true },
            ],
          },
        ],
      })

      // WHEN: The submission would violate a NOT NULL constraint (name omitted)
      const r = await request.post('/api/forms/contact/submissions', {
        data: { email: 'r@x.example' },
      })
      expect([400, 409, 422, 500]).toContain(r.status())

      // THEN: Neither leads NOR form_submissions has a row (full rollback)
      const leadsRow = await executeQuery('SELECT count(*)::int AS n FROM leads')
      expect((leadsRow.rows[0] as { n: number }).n).toBe(0)
      expect(await countSubmissionsByFormName(executeQuery, 'contact')).toBe(0)
    }
  )

  test(
    'APP-FORMS-054: submitTo.automation invokes after commit; failure leaves status=failed not rollback',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: A contact form bound to leads + a notify-sales automation pointed at a closed webhook
      await startServerWithSchema({
        name: 'auto-after-commit',
        tables: [
          {
            ...leadsTable,
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
        automations: [notifyAutomation],
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact',
            submitTo: { table: 'leads', automation: 'notify-sales' },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'email', required: true },
            ],
          },
        ],
      })

      // WHEN: A submission lands; the HTTP webhook target (port 9999) is closed
      // so the post-commit automation will fail
      const r = await request.post('/api/forms/contact/submissions', {
        data: { name: 'A', email: 'a@x.example' },
      })
      expect(r.status()).toBe(201)

      // THEN: The leads + ledger writes committed despite the automation failure
      const leadsRow = await executeQuery('SELECT count(*)::int AS n FROM leads')
      expect((leadsRow.rows[0] as { n: number }).n).toBe(1)

      // THEN: The automation ran (and failed) in the background, after the answer
      await expect.poll(async () => countRunsByName(executeQuery, 'notify-sales')).toBe(1)

      // THEN: Submission status is "failed" with a reason
      await expect
        .poll(async () => (await getLatestSubmissionByFormName(executeQuery, 'contact')).status)
        .toBe('failed')
      const ledgerRow = await getLatestSubmissionByFormName(executeQuery, 'contact')
      expect(ledgerRow.status).toBe('failed')
      expect(ledgerRow.status_reason).not.toBeNull()
    }
  )

  test(
    'APP-FORMS-055: storeSubmission: false skips the ledger',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: A contact form bound to leads with storeSubmission: false (table-only)
      await startServerWithSchema({
        name: 'no-ledger-app',
        tables: [
          {
            ...leadsTable,
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact',
            submitTo: { table: 'leads', storeSubmission: false },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'email', required: true },
            ],
          },
        ],
      })

      // WHEN: A successful submission is posted
      const r = await request.post('/api/forms/contact/submissions', {
        data: { name: 'A', email: 'no-ledger@x.example' },
      })
      expect(r.status()).toBe(201)

      // THEN: leads has the row; form_submissions has zero rows for this form
      const leads = await executeQuery('SELECT count(*)::int AS n FROM leads WHERE email = $1', [
        'no-ledger@x.example',
      ])
      expect((leads.rows[0] as { n: number }).n).toBe(1)
      expect(await countSubmissionsByFormName(executeQuery, 'contact')).toBe(0)
    }
  )

  test(
    'APP-FORMS-056: every ledger row has a stable UUID id available as $submission.id',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: A contact form whose onSuccess redirect template references $submission.id
      await startServerWithSchema({
        name: 'uuid-id-app',
        tables: [
          {
            ...leadsTable,
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact',
            submitTo: { table: 'leads' },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'email', required: true },
            ],
            onSuccess: { type: 'redirect', url: '/thanks?sub=$submission.id' },
          },
        ],
      })

      // WHEN: A successful submission is posted
      const r = await request.post('/api/forms/contact/submissions', {
        data: { name: 'X', email: 'uuid@x.example' },
      })
      expect(r.status()).toBe(201)
      const body = await r.json()

      // THEN: The response includes a UUID submission id
      expect(body.submissionId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
      )

      // THEN: That same id exists on the ledger row
      const ledger = await getLatestSubmissionByFormName(executeQuery, 'contact')
      expect(ledger.id).toBe(body.submissionId)
    }
  )

  test(
    'APP-FORMS-057: ledger row records form_name, form_id, timestamps, submitter context, data',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: A contact form with id 7 bound to leads
      await startServerWithSchema({
        name: 'metadata-app',
        tables: [
          {
            ...leadsTable,
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
        forms: [
          {
            id: 7,
            name: 'contact',
            title: 'Contact',
            submitTo: { table: 'leads' },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'email', required: true },
            ],
          },
        ],
      })

      // WHEN: A submission is posted
      await request.post('/api/forms/contact/submissions', {
        data: { name: 'Z', email: 'z@x.example' },
      })

      // THEN: The ledger row records the full metadata bundle
      const row = await getLatestSubmissionByFormName(executeQuery, 'contact')
      expect(row.form_name).toBe('contact')
      expect(row.form_id).toBe(7)
      expect(row.submitted_at).toBeTruthy()
      expect(row.linked_record_table).toBe('leads')
      expect(row.linked_record_id).not.toBeNull()
    }
  )

  test(
    'APP-FORMS-058: ledger.status transitions received -> processing -> done/failed',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: A contact form bound to leads + a notify-sales automation pointed at a closed webhook
      await startServerWithSchema({
        name: 'status-app',
        tables: [
          {
            ...leadsTable,
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
        automations: [
          {
            ...notifyAutomation,
            actions: [
              {
                name: 'noop',
                type: 'http' as const,
                operator: 'get' as const,
                // IPv4 literal for the same reason as `notifyAutomation` above.
                props: { url: 'http://127.0.0.1:9999/healthy' },
              },
            ],
          },
        ],
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact',
            submitTo: { table: 'leads', automation: 'notify-sales' },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'email', required: true },
            ],
          },
        ],
      })

      // WHEN: A submission lands and the post-commit automation is dispatched
      await request.post('/api/forms/contact/submissions', {
        data: { name: 'S', email: 's@x.example' },
      })

      // THEN: After processing: status is "failed" (target unreachable) with non-null reason
      await expect
        .poll(async () => (await getLatestSubmissionByFormName(executeQuery, 'contact')).status)
        .not.toBe('processing')
      const row = await getLatestSubmissionByFormName(executeQuery, 'contact')
      expect(['failed', 'done']).toContain(row.status as string)
      if (row.status === 'failed') {
        expect(row.status_reason).not.toBeNull()
      }
    }
  )

  test(
    'APP-FORMS-059: submitTo.mapping writes a standalone question into the column it names, and a standalone question it does not name writes no column, even one of the same name',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: A contact form whose mapping renames standalone "fullName" -> leads.name,
      // beside a standalone "notes" question the mapping does not name, on a table
      // that has a notes column
      await startServerWithSchema({
        name: 'mapping-app',
        tables: [
          {
            ...leadsTable,
            fields: [...leadsTable.fields, { id: 3, name: 'notes', type: 'long-text' as const }],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact',
            submitTo: { table: 'leads', mapping: { fullName: 'name' } },
            fields: [
              { kind: 'standalone', name: 'fullName', inputType: 'short-text', required: true },
              { kind: 'table-field', column: 'email', required: true },
              { kind: 'standalone', name: 'notes', inputType: 'long-text' },
            ],
          },
        ],
      })

      // WHEN: A submission is posted with fullName, email and notes
      const submitted = await request.post('/api/forms/contact/submissions', {
        data: {
          fullName: 'Mapped Name',
          email: 'm@x.example',
          notes: 'Call back after the trade fair',
        },
      })
      expect(submitted.status()).toBe(201)

      const result = await executeQuery('SELECT name, notes FROM leads WHERE email = $1', [
        'm@x.example',
      ])
      const rows = result.rows as ReadonlyArray<{
        readonly name: string
        readonly notes: string | null
      }>
      // THEN: The form's fullName lands in leads.name (renamed via mapping)
      expect(rows[0]?.name).toBe('Mapped Name')
      // AND: the unmapped standalone notes question wrote nothing to the notes column
      expect(rows[0]?.notes ?? null).toBeNull()
    }
  )

  test(
    'APP-FORMS-395: a signature answer mapped onto a signature column is refused, and no row is created',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: an acceptance form mapping its signature answer straight onto the quotes table's signature column
      await startServerWithSchema({
        name: 'quote-acceptance',
        tables: [
          {
            id: 1,
            name: 'quotes',
            fields: [
              { id: 1, name: 'reference', type: 'single-line-text' },
              { id: 2, name: 'client_signature', type: 'signature' },
            ],
            permissions: {
              read: 'all',
              comment: 'all',
              create: 'all',
              update: 'all',
              delete: 'all',
            },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'accept-quote',
            title: 'Accept your quote',
            submitTo: { table: 'quotes', mapping: { acceptance: 'client_signature' } },
            fields: [
              { kind: 'table-field', column: 'reference', required: true },
              { kind: 'signature', name: 'acceptance', label: 'I accept this quote' },
            ],
          },
        ],
      })

      // WHEN: a visitor posts a signature value of her own making
      const submitted = await request.post('/api/forms/accept-quote/submissions', {
        data: {
          reference: 'Q-2026-031',
          acceptance: {
            image: 'signatures/any.png',
            signerName: 'Hélène Lefort',
            signedAt: '2020-01-01T00:00:00.000Z',
            statement: 'I accept this quote',
            method: 'typed',
          },
        },
      })

      // THEN: it is refused naming the column, and no quote row exists
      expect(submitted.status()).toBe(400)
      expect(JSON.stringify(await submitted.json())).toContain('client_signature')
      const rows = await executeQuery(
        "SELECT COUNT(*)::int AS c FROM quotes WHERE reference = 'Q-2026-031'"
      )
      expect(rows.rows[0]?.c).toBe(0)
    }
  )

  test(
    'APP-FORMS-060: mapping target column not on submitTo.table fails validation',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A mapping target "ghost_column" not declared on submitTo.table = leads
      // WHEN: The schema validator runs
      await expect(
        startServerWithSchema({
          name: 'bad-mapping-app',
          tables: [leadsTable],
          forms: [
            {
              id: 1,
              name: 'contact',
              title: 'Contact',
              submitTo: { table: 'leads', mapping: { fullName: 'ghost_column' } },
              fields: [
                { kind: 'standalone', name: 'fullName', inputType: 'short-text' },
                { kind: 'table-field', column: 'email' },
              ],
            },
          ],
        })
      ).rejects.toThrow(/contact.*fullName.*ghost_column/)
    }
  )

  test(
    'APP-FORMS-640: a standalone question named like a column of submitTo.table that the mapping does not name is read with a warning naming the form, the question and the column, saying its answer is not written there and that submitTo.mapping writes it; a mapped question, a table-field question and a colour, address or location question written into the column it is named after draw none',
    { tag: ['@spec', '@domain:forms'] },
    async () => {
      // GIVEN: a call-back form over the leads table, whose standalone "notes"
      // question shares the name of the table's notes column and is named by no
      // mapping, beside a standalone "fullName" mapped onto leads.name, a
      // table-field email, and a colour question named after a colour column
      const config = {
        name: 'call-back-app',
        tables: [
          {
            ...leadsTable,
            fields: [
              ...leadsTable.fields,
              { id: 3, name: 'notes', type: 'long-text' as const },
              { id: 4, name: 'stand_colour', type: 'color' as const },
            ],
            permissions: { read: 'all', create: 'all' },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'call-back',
            title: 'Ask for a call back',
            submitTo: { table: 'leads', mapping: { fullName: 'name' } },
            fields: [
              { kind: 'standalone', name: 'fullName', inputType: 'short-text', required: true },
              { kind: 'table-field', column: 'email', required: true },
              { kind: 'standalone', name: 'notes', inputType: 'long-text' },
              { kind: 'standalone', name: 'stand_colour', inputType: 'color' },
            ],
          },
        ],
      }
      const configPath = await createTempConfigFile(JSON.stringify(config), 'json')

      // WHEN: the config is checked
      const checked = await captureCliCommand('validate', [configPath]).finally(() =>
        cleanupTempConfigFile(configPath)
      )

      // THEN: it is still accepted
      expect(checked.exitCode).toBe(0)
      const warnings = checked.stderr.split('\n').filter((line) => line.startsWith('Warning:'))

      // AND: exactly one warning, about the notes question
      expect(warnings, checked.stderr).toHaveLength(1)
      const [warning] = warnings
      // AND: it names the form, the question and the column
      expect(warning).toContain('call-back')
      expect(warning).toContain('notes')
      expect(warning).toContain('leads')
      // AND: it says the answer is not written there, and how to write it
      expect(warning).toMatch(/not written/i)
      expect(warning).toContain('submitTo.mapping')
      // AND: no warning names the mapped, the bound or the colour question
      expect(checked.stderr).not.toContain('fullName')
      expect(checked.stderr).not.toContain('stand_colour')
    }
  )

  test(
    'APP-FORMS-110: FK violation on submit returns 400 with fieldErrors naming the offending column',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery: _executeQuery }) => {
      // GIVEN: a form submitting to a table with a user-typed (FK-bearing)
      // column. User
      // columns auto-FK to auth_user.id; submitting a non-UUID string trips
      // SQLite 787 / Postgres 23503. The refusal carries the same envelope as the
      // required-field path.
      await startServerWithSchema({
        name: 'fk-fielderrors-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'clients',
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            fields: [
              { name: 'name', type: 'single-line-text', required: true },
              { name: 'referent_dossier', type: 'user', allowMultiple: false },
            ],
          },
        ],
        forms: [
          {
            id: 1,
            name: 'nouveau-client',
            title: 'Nouveau client',
            submitTo: { table: 'clients' },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'referent_dossier' },
            ],
          },
        ],
      })

      // WHEN: a client is submitted with a string in the user-typed column. No such user
      // exists, so the FK to auth_user.id is violated.
      const r = await request.post('/api/forms/nouveau-client/submissions', {
        data: { name: 'Acme', referent_dossier: 'not-a-real-user-id' },
      })

      // THEN: the response is a structured 400 with fieldErrors naming the
      // offending column, matching the required-field envelope, not a bare 422
      // `submission_invalid`.
      expect(r.status()).toBe(400)
      const body = (await r.json()) as {
        error: string
        message: string
        fieldErrors: ReadonlyArray<{ name: string; message: string }>
      }
      expect(body.error).toBe('validation_failed')
      expect(body.fieldErrors).toBeDefined()
      expect(body.fieldErrors.length).toBeGreaterThan(0)
      const referentErr = body.fieldErrors.find((e) => e.name === 'referent_dossier')
      expect(referentErr).toBeDefined()
      expect(referentErr?.message).toMatch(/(not found|invalid|reference|exist|user)/i)
    }
  )

  test(
    'APP-FORMS-111: email-typed column rejects invalid emails with fieldErrors (server-side validation)',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: a form submitting to a table with an email-typed column. The browser
      // <input type="email"> validates client-side only, so the server judges the value
      // itself, as it judges a URL (`validateFieldFormats` in field-rules.ts), and
      // answers with the same `FieldValidationError`.
      await startServerWithSchema({
        name: 'email-validation-app',
        tables: [
          {
            name: 'clients',
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            fields: [
              { name: 'name', type: 'single-line-text', required: true },
              { name: 'email_contact', type: 'email' },
            ],
          },
        ],
        forms: [
          {
            id: 1,
            name: 'nouveau-client',
            title: 'Nouveau client',
            submitTo: { table: 'clients' },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'email_contact' },
            ],
          },
        ],
      })

      // WHEN: an invalid email is submitted
      const r = await request.post('/api/forms/nouveau-client/submissions', {
        data: { name: 'Acme', email_contact: 'not-an-email' },
      })

      // THEN: 400 with fieldErrors naming the offending column
      expect(r.status()).toBe(400)
      const body = (await r.json()) as {
        error: string
        fieldErrors: ReadonlyArray<{ name: string; message: string }>
      }
      expect(body.error).toBe('validation_failed')
      const emailErr = body.fieldErrors.find((e) => e.name === 'email_contact')
      expect(emailErr).toBeDefined()
      expect(emailErr?.message).toMatch(/email/i)

      // AND: the row was NOT written.
      const count = await executeQuery('SELECT count(*)::int AS n FROM clients')
      expect((count.rows[0] as { n: number }).n).toBe(0)
    }
  )

  test(
    'APP-FORMS-112: email-typed column accepts a valid email (no false positives)',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: a form with an email-typed column receiving a legitimate
      // email (guards against an over-strict regex breaking the happy path).
      await startServerWithSchema({
        name: 'email-validation-happy-app',
        tables: [
          {
            name: 'clients',
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            fields: [
              { name: 'name', type: 'single-line-text', required: true },
              { name: 'email_contact', type: 'email' },
            ],
          },
        ],
        forms: [
          {
            id: 1,
            name: 'nouveau-client',
            title: 'Nouveau client',
            submitTo: { table: 'clients' },
            fields: [
              { kind: 'table-field', column: 'name', required: true },
              { kind: 'table-field', column: 'email_contact' },
            ],
          },
        ],
      })

      // WHEN: a valid email is submitted
      const r = await request.post('/api/forms/nouveau-client/submissions', {
        data: { name: 'Acme', email_contact: 'contact@acme.example' },
      })

      // THEN: 201 created and the row is written verbatim

      expect(r.status()).toBe(201)
      const count = await executeQuery(
        "SELECT count(*)::int AS n FROM clients WHERE email_contact = 'contact@acme.example'"
      )
      expect((count.rows[0] as { n: number }).n).toBe(1)
    }
  )

  // Anonymous submissions leave an audit row. The activity log's `user_id`
  // REFERENCES the user table, and an anonymous submitter is the guest
  // sentinel, which is no row there, so the actor is resolved to NULL
  // (`resolveActorUserId`, `src/domain/models/app/auth/guest-session.ts`)
  // and the audit row is written: pinned here for the hosted-form route, on
  // SQLite.
  test(
    'APP-FORMS-208: an anonymous hosted-form submission records an activity-log row with no user, and logs no foreign-key failure',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery, serverOutput }) => {
      // GIVEN: an app with auth configured and a PUBLIC form bound to `leads`
      await startServerWithSchema(
        {
          name: 'anonymous-audit-app',
          auth: { strategies: [{ type: 'emailAndPassword' as const }] },
          tables: [leadsTable],
          forms: [
            {
              id: 1,
              name: 'contact',
              title: 'Contact',
              submitTo: { table: 'leads' },
              fields: [
                { kind: 'table-field', column: 'name', required: true },
                { kind: 'table-field', column: 'email', required: true },
              ],
            },
          ],
        },
        { databaseEngine: 'sqlite' }
      )

      // WHEN: a visitor who never signed in submits the form
      const submission = await request.post('/api/forms/contact/submissions', {
        data: { name: 'Dana Whitfield', email: 'dana.whitfield@example.org' },
      })
      expect(submission.status()).toBe(201)

      // THEN: the create is in the audit trail, attributed to nobody — NULL,
      // the same "no human caused this" value a system write stores
      const lead = await executeQuery(
        `SELECT id FROM leads WHERE email = 'dana.whitfield@example.org'`
      )
      const audit = await executeQuery(
        `SELECT user_id, action FROM system_activity_logs
         WHERE table_name = 'leads' AND record_id = '${String(lead.id)}'`
      )
      expect(audit.rows).toEqual([{ user_id: null, action: 'create' }])

      // AND: the server printed no audit-write failure. The boot line is the
      // positive control: it proves the captured stream is the live one, so the
      // two absences below cannot pass on an empty capture.
      const output = serverOutput()
      expect(output).toContain('[CLI] App: anonymous-audit-app')
      expect(output).not.toContain('Failed to write the activity-log audit trail')
      expect(output).not.toMatch(/FOREIGN KEY constraint failed/i)
    }
  )

  test(
    'APP-FORMS-SUBMISSION-STORAGE-REGRESSION: full storage path',
    { tag: ['@regression', '@domain:forms'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      webhook,
      page,
      browser,
      createAuthenticatedMember,
    }) => {
      await test.step('APP-FORMS-052 + APP-FORMS-053 + APP-FORMS-054 + APP-FORMS-055 + APP-FORMS-056 + APP-FORMS-057 + APP-FORMS-058 + APP-FORMS-059: Boot five forms over one table covering ledger, automation, opt-out and mapping', async () => {
        await startServerWithSchema({
          name: 'storage-regression',
          tables: [
            {
              ...leadsTable,
              permissions: {
                read: 'all',
                comment: 'all',
                create: 'all',
                update: 'all',
                delete: 'all',
              },
            },
          ],
          automations: [
            notifyAutomation,
            {
              name: 'notify-ok',
              trigger: { type: 'form' as const, form: 'contact-ok' },
              actions: [
                {
                  name: 'reachable',
                  type: 'http' as const,
                  operator: 'post' as const,
                  props: { url: webhook.getEndpointUrl() },
                },
              ],
            },
          ],
          forms: [
            {
              id: 1,
              name: 'contact',
              title: 'Contact',
              submitTo: { table: 'leads', automation: 'notify-sales' },
              fields: [
                { kind: 'table-field', column: 'name', required: true },
                { kind: 'table-field', column: 'email', required: true },
              ],
              onSuccess: { type: 'redirect', url: '/thanks?sub=$submission.id' },
            },
            {
              id: 2,
              name: 'contact-ok',
              title: 'Contact (reachable automation)',
              submitTo: { table: 'leads', automation: 'notify-ok' },
              fields: [
                { kind: 'table-field', column: 'name', required: true },
                { kind: 'table-field', column: 'email', required: true },
              ],
            },
            {
              id: 3,
              name: 'contact-rollback',
              title: 'Contact (name optional at form level)',
              submitTo: { table: 'leads' },
              fields: [
                { kind: 'table-field', column: 'name' },
                { kind: 'table-field', column: 'email', required: true },
              ],
            },
            {
              id: 4,
              name: 'contact-noledger',
              title: 'Contact (no ledger)',
              submitTo: { table: 'leads', storeSubmission: false },
              fields: [
                { kind: 'table-field', column: 'name', required: true },
                { kind: 'table-field', column: 'email', required: true },
              ],
            },
            {
              id: 7,
              name: 'contact-mapped',
              title: 'Contact (mapped)',
              submitTo: { table: 'leads', mapping: { fullName: 'name' } },
              fields: [
                { kind: 'standalone', name: 'fullName', inputType: 'short-text', required: true },
                { kind: 'table-field', column: 'email', required: true },
              ],
            },
          ],
        })
        const rendered = await request.get('/forms/contact')
        expect(rendered.status()).toBe(200)
      })

      await test.step('APP-FORMS-052: submitTo.table dual-writes the bound table AND the ledger, then dispatches the automation', async () => {
        const r = await request.post('/api/forms/contact/submissions', {
          data: { name: 'Reg', email: 'reg@x.example' },
        })
        expect(r.status()).toBe(201)

        const leads = await executeQuery('SELECT count(*)::int AS n FROM leads WHERE email = $1', [
          'reg@x.example',
        ])
        expect((leads.rows[0] as { n: number }).n).toBe(1)
        expect(await countSubmissionsByFormName(executeQuery, 'contact')).toBe(1)
        await expect.poll(async () => countRunsByName(executeQuery, 'notify-sales')).toBe(1)
      })

      await test.step('APP-FORMS-054: the automation runs AFTER commit — its failure marks the ledger failed but does not roll back', async () => {
        const before = await countRunsByName(executeQuery, 'notify-sales')
        const r = await request.post('/api/forms/contact/submissions', {
          data: { name: 'AfterCommit', email: 'after-commit@x.example' },
        })
        expect(r.status()).toBe(201)

        // The bound-table write survived the unreachable webhook target.
        const leads = await executeQuery('SELECT count(*)::int AS n FROM leads WHERE email = $1', [
          'after-commit@x.example',
        ])
        expect((leads.rows[0] as { n: number }).n).toBe(1)
        await expect
          .poll(async () => countRunsByName(executeQuery, 'notify-sales'))
          .toBe(before + 1)
        await expect
          .poll(async () => (await getLatestSubmissionByFormName(executeQuery, 'contact')).status)
          .toBe('failed')

        const ledger = await getLatestSubmissionByFormName(executeQuery, 'contact')
        expect(ledger.status).toBe('failed')
        expect(ledger.status_reason).not.toBeNull()
      })

      await test.step('APP-FORMS-056: the ledger id is a UUID and is echoed back as $submission.id', async () => {
        const r = await request.post('/api/forms/contact/submissions', {
          data: { name: 'X', email: 'uuid@x.example' },
        })
        expect(r.status()).toBe(201)
        const body = (await r.json()) as { submissionId: string }
        expect(body.submissionId).toMatch(
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
        )
        const ledger = await getLatestSubmissionByFormName(executeQuery, 'contact')
        expect(ledger.id).toBe(body.submissionId)
      })

      await test.step('APP-FORMS-057: the ledger row records form_name, form_id, timestamp and the linked record', async () => {
        await request.post('/api/forms/contact-mapped/submissions', {
          data: { fullName: 'Meta Row', email: 'meta@x.example' },
        })
        const row = await getLatestSubmissionByFormName(executeQuery, 'contact-mapped')
        expect(row.form_name).toBe('contact-mapped')
        expect(row.form_id).toBe(7)
        expect(row.submitted_at).toBeTruthy()
        expect(row.linked_record_table).toBe('leads')
        expect(row.linked_record_id).not.toBeNull()
      })

      await test.step('APP-FORMS-059: submitTo.mapping renames a standalone field onto its table column', async () => {
        await request.post('/api/forms/contact-mapped/submissions', {
          data: { fullName: 'Mapped Name', email: 'm@x.example' },
        })
        const result = await executeQuery('SELECT name FROM leads WHERE email = $1', [
          'm@x.example',
        ])
        const rows = result.rows as ReadonlyArray<{ readonly name: string }>
        expect(rows[0]?.name).toBe('Mapped Name')
      })

      await test.step('APP-FORMS-058: a reachable automation drives the ledger to the done terminal state', async () => {
        const r = await request.post('/api/forms/contact-ok/submissions', {
          data: { name: 'Ok', email: 'ok@x.example' },
        })
        expect(r.status()).toBe(201)
        await expect
          .poll(
            async () =>
              (await getLatestSubmissionByFormName(executeQuery, 'contact-ok')).status as string,
            { timeout: 10_000 }
          )
          .toBe('done')
      })

      await test.step('APP-FORMS-053: a bound-table constraint failure rolls the ledger row back too', async () => {
        const ledgerBefore = await countSubmissionsByFormName(executeQuery, 'contact-rollback')
        const r = await request.post('/api/forms/contact-rollback/submissions', {
          data: { email: 'rollback@x.example' },
        })
        expect([400, 409, 422, 500]).toContain(r.status())

        const leads = await executeQuery('SELECT count(*)::int AS n FROM leads WHERE email = $1', [
          'rollback@x.example',
        ])
        expect((leads.rows[0] as { n: number }).n).toBe(0)
        expect(await countSubmissionsByFormName(executeQuery, 'contact-rollback')).toBe(
          ledgerBefore
        )
      })

      await test.step('APP-FORMS-055: storeSubmission: false writes the table but skips the ledger', async () => {
        const r = await request.post('/api/forms/contact-noledger/submissions', {
          data: { name: 'A', email: 'no-ledger@x.example' },
        })
        expect(r.status()).toBe(201)
        const leads = await executeQuery('SELECT count(*)::int AS n FROM leads WHERE email = $1', [
          'no-ledger@x.example',
        ])
        expect((leads.rows[0] as { n: number }).n).toBe(1)
        expect(await countSubmissionsByFormName(executeQuery, 'contact-noledger')).toBe(0)
      })

      await test.step('APP-FORMS-111: invalid email rejected with fieldErrors', async () => {
        const r = await request.post('/api/forms/contact/submissions', {
          data: { name: 'Bad', email: 'not-an-email' },
        })
        expect(r.status()).toBe(400)
        const body = (await r.json()) as {
          error: string
          fieldErrors: ReadonlyArray<{ name: string; message: string }>
        }
        expect(body.error).toBe('validation_failed')
        expect(body.fieldErrors.find((e) => e.name === 'email')).toBeDefined()
      })

      await test.step('APP-FORMS-112: valid email accepted', async () => {
        const r = await request.post('/api/forms/contact/submissions', {
          data: { name: 'Good', email: 'good@example.com' },
        })
        expect(r.status()).toBe(201)
      })

      await test.step('APP-FORMS-060: a mapping target that is not a column on submitTo.table is rejected at boot', async () => {
        await expect(
          startServerWithSchema({
            name: 'storage-regression-bad-mapping',
            tables: [leadsTable],
            forms: [
              {
                id: 1,
                name: 'contact',
                title: 'Contact',
                submitTo: { table: 'leads', mapping: { fullName: 'ghost_column' } },
                fields: [
                  { kind: 'standalone', name: 'fullName', inputType: 'short-text' },
                  { kind: 'table-field', column: 'email' },
                ],
              },
            ],
          })
        ).rejects.toThrow(/contact.*fullName.*ghost_column/)
      })

      // APP-FORMS-110 requires a separate boot: it needs `auth` + a `user`-typed column
      // that auto-FKs to `auth_user.id`. Reset the
      // public schema first so the previous `leads` table doesn't trigger
      // a destructive-migration error against the new schema.
      await test.step('Setup: reset schema for FK-violation boot', async () => {
        await executeQuery([
          `DROP SCHEMA IF EXISTS public CASCADE`,
          `CREATE SCHEMA public`,
          `GRANT ALL ON SCHEMA public TO public`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'system' AND table_name = 'schema_checksum') THEN EXECUTE 'TRUNCATE system.schema_checksum'; END IF; END $$;`,
          `DO $$ BEGIN IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'auth' AND table_name = 'user') THEN EXECUTE 'TRUNCATE TABLE auth."user" CASCADE'; END IF; END $$;`,
        ])
      })

      await test.step('APP-FORMS-110: FK violation on user column returns 400 with fieldErrors', async () => {
        await startServerWithSchema({
          name: 'fk-regression-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              name: 'clients_fk_reg',
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              fields: [
                { name: 'name', type: 'single-line-text', required: true },
                { name: 'referent', type: 'user', allowMultiple: false },
              ],
            },
          ],
          forms: [
            {
              id: 1,
              name: 'fk-form',
              title: 'FK Form',
              submitTo: { table: 'clients_fk_reg' },
              fields: [
                { kind: 'table-field', column: 'name', required: true },
                { kind: 'table-field', column: 'referent' },
              ],
            },
          ],
        })
        const r = await request.post('/api/forms/fk-form/submissions', {
          data: { name: 'Acme', referent: 'not-a-real-user-id' },
        })
        expect(r.status()).toBe(400)
        const body = (await r.json()) as {
          error: string
          fieldErrors: ReadonlyArray<{ name: string; message: string }>
        }
        expect(body.error).toBe('validation_failed')
        expect(body.fieldErrors.find((e) => e.name === 'referent')).toBeDefined()
      })

      await test.step('APP-FORMS-208: an anonymous submission leaves an activity-log row with no user', async () => {
        // `fk-form` is public, so this submitter is anonymous; the `user`
        // column is optional and left out.
        const r = await request.post('/api/forms/fk-form/submissions', {
          data: { name: 'Initech' },
        })
        expect(r.status()).toBe(201)
        const client = await executeQuery(`SELECT id FROM clients_fk_reg WHERE name = 'Initech'`)
        const audit = await executeQuery(
          `SELECT user_id, action FROM system.activity_logs
           WHERE table_name = 'clients_fk_reg' AND record_id = '${String(client.id)}'`
        )
        expect(audit.rows).toEqual([{ user_id: null, action: 'create' }])
      })

      // ── Story: the newsroom's public comment form writes only what it declares ──
      const newsroom =
        await test.step('APP-FORMS-279 + APP-FORMS-280: Boot the newsroom with a published post and a draft', async () => {
          await startServerWithSchema(newsroomApp, { freshDatabase: true })
          return seedNewsroom(executeQuery)
        })

      await test.step('APP-FORMS-279: a status, an id and an author stamp the form never offers are ignored', async () => {
        const forged = await request.post('/api/forms/comment/submissions', {
          data: {
            body: 'Great list — adding two of these to my summer pile.',
            author_name: 'Hugo Lambert',
            post: newsroom.publishedId,
            status: 'Approved',
            id: 4242,
            created_by: 'admin',
          },
        })
        expect(forged.status()).toBe(201)
        const { rows } = await executeQuery('SELECT id, status FROM comments ORDER BY id')
        expect(rows).toHaveLength(1)
        expect(rows[0]!['status']).toBe('Held')
        expect(String(rows[0]!['id'])).not.toBe('4242')
        const ledger = await getLatestSubmissionByFormName(executeQuery, 'comment')
        expect(Object.keys(ledger.data ?? {})).not.toContain('status')
        expect(Object.keys(ledger.data ?? {})).not.toContain('created_by')
      })

      await test.step('APP-FORMS-280: a hidden post rewritten to the draft is answered exactly as a missing post', async () => {
        const missing = await request.post('/api/forms/comment/submissions', {
          data: { body: 'Probe', author_name: 'Probe', post: '99999' },
        })
        expect(missing.status()).toBe(400)
        const draft = await request.post('/api/forms/comment/submissions', {
          data: { body: 'So the merger is real?', author_name: 'Probe', post: newsroom.draftId },
        })
        expect(draft.status()).toBe(missing.status())
        expect(await draft.json()).toEqual(await missing.json())
        const { rows } = await executeQuery('SELECT count(*)::int AS n FROM comments')
        expect(rows[0]!['n']).toBe(1)
      })

      await test.step('APP-FORMS-609: an answer mapped into a link naming a draft is answered exactly as a missing post', async () => {
        await startServerWithSchema(
          {
            ...newsroomApp,
            forms: [
              {
                id: 1,
                name: 'comment',
                title: 'Leave a comment',
                submitTo: { table: 'comments', mapping: { about: 'post' } },
                fields: [
                  { kind: 'table-field' as const, column: 'body', required: true },
                  { kind: 'table-field' as const, column: 'author_name', required: true },
                  {
                    kind: 'standalone' as const,
                    name: 'about',
                    inputType: 'short-text' as const,
                    label: 'Which post is this about?',
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        const posts = await seedNewsroom(executeQuery)
        const intended = await request.post('/api/forms/comment/submissions', {
          data: { body: 'Lovely picks.', author_name: 'Hugo Lambert', about: posts.publishedId },
        })
        expect(intended.status()).toBe(201)
        const missing = await request.post('/api/forms/comment/submissions', {
          data: { body: 'Probe', author_name: 'Probe', about: '99999' },
        })
        expect(missing.status()).toBe(400)
        const draft = await request.post('/api/forms/comment/submissions', {
          data: { body: 'Probe', author_name: 'Probe', about: posts.draftId },
        })
        expect(draft.status()).toBe(400)
        expect(await draft.json()).toEqual(await missing.json())
        const { rows } = await executeQuery('SELECT post FROM comments')
        expect(rows.map((row) => String(row['post']))).toEqual([posts.publishedId])
      })

      // ── Story: the waitlist's consent box is true, false, or refused ──
      await test.step('APP-FORMS-287 + APP-FORMS-288 + APP-FORMS-289: Boot the waitlist with a required consent', async () => {
        await startServerWithSchema(waitlistApp, { freshDatabase: true })
      })

      await test.step('APP-FORMS-287 + APP-FORMS-288: a box posted as on stores true, one left out stores false', async () => {
        const posted = await request.post('/api/forms/join-waitlist/submissions', {
          form: { email: 'lea.moreau@atelier-brun.example', consent: 'on' },
          headers: { accept: 'application/json' },
        })
        expect(posted.status(), await posted.text()).toBe(201)
        expect(await readWaitlist(executeQuery, 'lea.moreau@atelier-brun.example')).toEqual([
          { consent: true, newsletter: false },
        ])
      })

      await test.step('APP-FORMS-289: a required box posted unticked is refused naming the field', async () => {
        const refused = await request.post('/api/forms/join-waitlist/submissions', {
          data: { email: 'noah.petit@maison-vidal.example', consent: false },
        })
        expect(refused.status()).toBe(400)
        const body = (await refused.json()) as {
          readonly fieldErrors?: ReadonlyArray<{ readonly name: string }>
        }
        expect(body.fieldErrors?.map((error) => error.name)).toEqual(['consent'])
        expect(await readWaitlist(executeQuery, 'noah.petit@maison-vidal.example')).toEqual([])
      })

      // ── Story: a repeated submission is answered once ──
      const keyedPost = (data: Record<string, unknown>, key: string) =>
        request.post(CONTACT_SUBMISSIONS, { data, headers: { 'Idempotency-Key': key } })
      const stored = () => countSubmissionsByFormName(executeQuery, 'contact')

      await test.step('APP-FORMS-326 + APP-FORMS-327 + APP-FORMS-328 + APP-FORMS-329 + APP-FORMS-330 + APP-FORMS-331 + APP-FORMS-332 + APP-FORMS-333: Boot the agency contact form, hosted and on its home page', async () => {
        await startServerWithSchema(
          {
            ...agencyContactApp,
            auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
            tables: [leadsTable],
            pages: [
              {
                name: 'home',
                path: '/',
                meta: { lang: 'en-GB', title: 'Atelier Lumen', description: 'A design agency' },
                components: [{ type: 'form', formRef: 'contact' }],
              },
            ],
          },
          { freshDatabase: true }
        )
      })

      await test.step('APP-FORMS-326 + APP-FORMS-327: the same key and values replay the first answer, other values are refused', async () => {
        const key = newIdempotencyKey()
        const first = await keyedPost(MARGOT, key)
        const second = await keyedPost(MARGOT, key)
        expect(second.status()).toBe(201)
        expect(await second.json()).toEqual(await first.json())
        expect(second.headers()['idempotency-replayed']).toBe('true')
        expect(await stored()).toBe(1)
        expect(await countLeads(executeQuery)).toBe(1)

        const reused = await keyedPost(
          { name: 'Hugo Bernard', email: 'hugo.bernard@fr.example' },
          key
        )
        expect(reused.status()).toBe(422)
        expect(((await reused.json()) as { code?: string }).code).toBe('IDEMPOTENCY_MISMATCH')
        expect(await stored()).toBe(1)
      })

      await test.step('APP-FORMS-328: submissions with no key are each stored', async () => {
        await request.post(CONTACT_SUBMISSIONS, { data: MARGOT })
        await request.post(CONTACT_SUBMISSIONS, { data: MARGOT })
        expect(await stored()).toBe(3)
      })

      await test.step('APP-FORMS-330: a refused submission frees its key', async () => {
        const key = newIdempotencyKey()
        expect((await keyedPost({ name: MARGOT.name }, key)).status()).toBe(400)
        const corrected = await keyedPost(MARGOT, key)
        expect(corrected.status()).toBe(201)
        expect(corrected.headers()['idempotency-replayed']).toBeUndefined()
        expect(await stored()).toBe(4)
      })

      await test.step('APP-FORMS-331: two concurrent duplicates store one submission', async () => {
        const key = newIdempotencyKey()
        const [left, right] = await Promise.all([keyedPost(MARGOT, key), keyedPost(MARGOT, key)])
        expect(await right.json()).toEqual(await left.json())
        expect(await stored()).toBe(5)
      })

      await test.step('APP-FORMS-332: a malformed key is refused with 400', async () => {
        for (const key of ['short', 'k'.repeat(129), 'contact key with spaces 0001']) {
          expect((await keyedPost(MARGOT, key)).status(), key).toBe(400)
        }
        expect(await stored()).toBe(5)
      })

      await test.step('APP-FORMS-329: hosted and placed forms carry a fresh key, and a native double post stores once', async () => {
        const keyField = page.locator('input[type="hidden"][name="_idempotency"]')
        await page.goto('/forms/contact')
        await expect(keyField).toHaveValue(/^[A-Za-z0-9_-]{16,128}$/)
        const hostedKey = (await keyField.getAttribute('value')) ?? ''
        await page.goto('/')
        await expect(keyField).toHaveValue(/^[A-Za-z0-9_-]{16,128}$/)
        await expect(keyField).not.toHaveAttribute('value', hostedKey)
        const postNatively = () =>
          request.post(CONTACT_SUBMISSIONS, {
            form: { ...MARGOT, _idempotency: hostedKey },
            headers: {
              Referer: 'https://atelier-lumen.example/forms/contact',
              Accept: 'text/html',
            },
            maxRedirects: 0,
          })
        const first = await postNatively()
        const second = await postNatively()
        expect(second.status()).toBe(303)
        expect(second.headers()['location']).toBe(first.headers()['location'])
        expect(second.headers()['idempotency-replayed']).toBe('true')
        expect(await stored()).toBe(6)
        const latest = await getLatestSubmissionByFormName(executeQuery, 'contact')
        expect(Object.keys(latest.data ?? {})).not.toContain('_idempotency')
      })

      await test.step('APP-FORMS-333: another caller’s same key is a submission of their own', async () => {
        const key = newIdempotencyKey()
        expect((await keyedPost(MARGOT, key)).status()).toBe(201)
        await createAuthenticatedMember({ email: 'paul.marchand@fr.example' })
        const member = await page.request.post(CONTACT_SUBMISSIONS, {
          data: { ...MARGOT, _idempotency: key },
        })
        expect(member.status()).toBe(201)
        expect(member.headers()['idempotency-replayed']).toBeUndefined()
        expect(await stored()).toBe(8)
      })

      await test.step('APP-FORMS-651: two visitors behind one address, each in her own browser, each get their own answer for one key', async () => {
        const origin = new URL(page.url()).origin
        const margotBrowser = await browser.newContext({ baseURL: origin })
        const hugoBrowser = await browser.newContext({ baseURL: origin })
        const key = newIdempotencyKey()
        const margot = await margotBrowser.request.post(CONTACT_SUBMISSIONS, {
          data: { ...MARGOT, _idempotency: key },
        })
        const margotAgain = await margotBrowser.request.post(CONTACT_SUBMISSIONS, {
          data: { ...MARGOT, _idempotency: key },
        })
        expect(margot.status()).toBe(201)
        expect(margotAgain.headers()['idempotency-replayed']).toBe('true')
        const hugo = await hugoBrowser.request.post(CONTACT_SUBMISSIONS, {
          data: { name: 'Hugo Bernard', email: 'hugo.bernard@fr.example', _idempotency: key },
        })
        expect(hugo.status()).toBe(201)
        expect(hugo.headers()['idempotency-replayed']).toBeUndefined()
        expect(await hugo.json()).not.toEqual(await margot.json())
        expect(await stored()).toBe(10)
        await margotBrowser.close()
        await hugoBrowser.close()
      })

      // ── Story: a slow form automation runs after the submission has answered
      {
        await test.step('APP-FORMS-SUBMISSION-STORAGE-REGRESSION-2: a submission whose form automation is slow is answered at once and its ledger row moves from processing to done in the background', async () => {
          await startServerWithSchema(slowEnrichmentApp(8000), { freshDatabase: true })
        })

        await test.step('APP-FORMS-319: answered at once, processing, then done', async () => {
          const startedAt = Date.now()
          const response = await request.post('/api/forms/contact/submissions', {
            data: { name: 'Kofi Mensah', email: 'kofi.mensah@example.com' },
          })
          expect(response.status()).toBe(201)
          expect(Date.now() - startedAt).toBeLessThan(5000)
          expect((await getLatestSubmissionByFormName(executeQuery, 'contact')).status).toBe(
            'processing'
          )
          await expect
            .poll(
              async () => (await getLatestSubmissionByFormName(executeQuery, 'contact')).status,
              {
                timeout: 45_000,
                intervals: [1000],
              }
            )
            .toBe('done')
        })
      }

      await test.step('APP-FORMS-382: a submission answering a rich-text field stores it cleaned as the records API cleans it', async () => {
        await startServerWithSchema(TOWN_HALL_APP, { freshDatabase: true })
        const submitted = await request.post('/api/forms/announce-event/submissions', {
          data: {
            association: 'Les Amis du Vieux Port',
            description:
              '<p>Harbour <strong>clean-up</strong> on Saturday.</p>' +
              '<script>window.__announce = 1</script>' +
              '<p onclick="window.__announce = 2">Gloves provided.</p>' +
              '<a href="javascript:alert(1)">Sign up</a>' +
              '<a href="https://vieux-port.example/benevoles">Volunteers</a>',
          },
        })
        expect(submitted.status(), await submitted.text()).toBe(201)
        const { rows } = await executeQuery('SELECT description FROM announcements')
        expect(rows.map((row) => row['description'])).toEqual([CLEANED_ANNOUNCEMENT])
      })

      await test.step('APP-FORMS-395: a signature answer mapped onto a signature column is refused, and no row is created', async () => {
        // GIVEN: an acceptance form mapping its signature answer straight onto the quotes table's signature column
        await startServerWithSchema(
          {
            name: 'quote-acceptance',
            tables: [
              {
                id: 1,
                name: 'quotes',
                fields: [
                  { id: 1, name: 'reference', type: 'single-line-text' },
                  { id: 2, name: 'client_signature', type: 'signature' },
                ],
                permissions: {
                  read: 'all',
                  comment: 'all',
                  create: 'all',
                  update: 'all',
                  delete: 'all',
                },
              },
            ],
            forms: [
              {
                id: 1,
                name: 'accept-quote',
                title: 'Accept your quote',
                submitTo: { table: 'quotes', mapping: { acceptance: 'client_signature' } },
                fields: [
                  { kind: 'table-field', column: 'reference', required: true },
                  { kind: 'signature', name: 'acceptance', label: 'I accept this quote' },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )

        // WHEN: a visitor posts a signature value of her own making
        const submitted = await request.post('/api/forms/accept-quote/submissions', {
          data: {
            reference: 'Q-2026-031',
            acceptance: {
              image: 'signatures/any.png',
              signerName: 'Hélène Lefort',
              signedAt: '2020-01-01T00:00:00.000Z',
              statement: 'I accept this quote',
              method: 'typed',
            },
          },
        })

        // THEN: it is refused naming the column, and no quote row exists
        expect(submitted.status()).toBe(400)
        expect(JSON.stringify(await submitted.json())).toContain('client_signature')
        const rows = await executeQuery(
          "SELECT COUNT(*)::int AS c FROM quotes WHERE reference = 'Q-2026-031'"
        )
        expect(rows.rows[0]?.c).toBe(0)
      })

      await test.step('APP-FORMS-640: validate warns once about a standalone question named like a column the mapping does not name', async () => {
        // GIVEN: a call-back form whose standalone "notes" shares a leads column and no mapping names it
        const configPath = await createTempConfigFile(
          JSON.stringify({
            name: 'call-back-app',
            tables: [
              {
                ...leadsTable,
                fields: [
                  ...leadsTable.fields,
                  { id: 3, name: 'notes', type: 'long-text' as const },
                  { id: 4, name: 'stand_colour', type: 'color' as const },
                ],
                permissions: { read: 'all', create: 'all' },
              },
            ],
            forms: [
              {
                id: 1,
                name: 'call-back',
                title: 'Ask for a call back',
                submitTo: { table: 'leads', mapping: { fullName: 'name' } },
                fields: [
                  { kind: 'standalone', name: 'fullName', inputType: 'short-text', required: true },
                  { kind: 'table-field', column: 'email', required: true },
                  { kind: 'standalone', name: 'notes', inputType: 'long-text' },
                  { kind: 'standalone', name: 'stand_colour', inputType: 'color' },
                ],
              },
            ],
          }),
          'json'
        )

        // WHEN: the config is checked
        const checked = await captureCliCommand('validate', [configPath]).finally(() =>
          cleanupTempConfigFile(configPath)
        )

        // THEN: it is accepted, with exactly one warning, about the notes question
        expect(checked.exitCode).toBe(0)
        const warnings = checked.stderr.split('\n').filter((line) => line.startsWith('Warning:'))
        expect(warnings, checked.stderr).toHaveLength(1)
        const [warning] = warnings
        expect(warning).toContain('call-back')
        expect(warning).toContain('notes')
        expect(warning).toContain('leads')
        expect(warning).toMatch(/not written/i)
        expect(warning).toContain('submitTo.mapping')
        expect(checked.stderr).not.toContain('fullName')
        expect(checked.stderr).not.toContain('stand_colour')
      })
    }
  )
})

// ============================================================================
// A public submission writes the fields the form declares, and nothing else
// (APP-FORMS-279, APP-FORMS-280)
//
// A blog takes reader comments through a public form. Every comment is filed
// `Held` for moderation, and its post is carried in a hidden input the link
// fills (`/forms/comment?post=<id>`). The endpoint is public, so a reader can
// post by hand: a `status` the form never offers, an `id` of their choosing,
// or the id of a draft post nobody outside the newsroom can read.
// ============================================================================

const newsroomApp = {
  name: 'newsroom',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'posts',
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
      name: 'comments',
      fields: [
        { id: 1, name: 'body', type: 'long-text' as const, required: true },
        { id: 2, name: 'author_name', type: 'single-line-text' as const, required: true },
        {
          id: 3,
          name: 'post',
          type: 'relationship' as const,
          relatedTable: 'posts',
          relationType: 'many-to-one' as const,
          displayField: 'title',
        },
        {
          id: 4,
          name: 'status',
          type: 'single-select' as const,
          options: ['Held', 'Approved', 'Rejected'],
          default: 'Held',
        },
      ],
      permissions: { read: ['admin' as const] },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'comment',
      title: 'Leave a comment',
      submitTo: { table: 'comments' },
      prefill: { post: '$query.post' },
      fields: [
        { kind: 'table-field' as const, column: 'body', label: 'Your comment', required: true },
        { kind: 'table-field' as const, column: 'author_name', label: 'Your name', required: true },
        { kind: 'table-field' as const, column: 'post', hidden: true },
      ],
    },
  ],
}

/** One published post and one draft, with fixed ids; returns both ids. */
async function seedNewsroom(
  executeQuery: Parameters<typeof countSubmissionsByFormName>[0]
): Promise<{ readonly publishedId: string; readonly draftId: string }> {
  await executeQuery([
    "INSERT INTO posts (id, title, status) VALUES (100, 'Our spring reading list', 'published')",
    "INSERT INTO posts (id, title, status) VALUES (101, 'Embargoed: the merger', 'draft')",
  ])
  return { publishedId: '100', draftId: '101' }
}

test.describe('US-FORMS-SUBMISSION-STORAGE: a public submission writes only what the form declares', () => {
  test(
    'APP-FORMS-279: a key the form does not declare is ignored — the comment is stored Held under its own id, and neither the record nor the ledger carries the key',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the newsroom's public comment form, and a published post
      await startServerWithSchema(newsroomApp)
      const { publishedId } = await seedNewsroom(executeQuery)

      // WHEN: a reader posts a comment by hand, adding a status, an id and an
      // author stamp the form never offers
      const forged = await request.post('/api/forms/comment/submissions', {
        data: {
          body: 'Great list — adding two of these to my summer pile.',
          author_name: 'Hugo Lambert',
          post: publishedId,
          status: 'Approved',
          id: 4242,
          created_by: 'admin',
        },
      })

      // THEN: the submission is accepted — the extra keys are ignored, not refused
      expect(forged.status()).toBe(201)

      // AND: the comment is filed Held for moderation, under an id the server chose
      const { rows } = await executeQuery(
        'SELECT id, status, author_name FROM comments ORDER BY id'
      )
      expect(rows).toHaveLength(1)
      expect(rows[0]!['status']).toBe('Held')
      expect(rows[0]!['author_name']).toBe('Hugo Lambert')
      expect(String(rows[0]!['id'])).not.toBe('4242')

      // AND: the ledger keeps the declared answers only
      const ledger = await getLatestSubmissionByFormName(executeQuery, 'comment')
      expect(ledger.data?.['author_name']).toBe('Hugo Lambert')
      expect(Object.keys(ledger.data ?? {})).not.toContain('status')
      expect(Object.keys(ledger.data ?? {})).not.toContain('id')
      expect(Object.keys(ledger.data ?? {})).not.toContain('created_by')
    }
  )

  // The hidden-link pin and the offered-row read judge the posted id through the posts row-level
  // rule
  test(
    'APP-FORMS-280: a hidden link rewritten to a draft post the visitor cannot read is answered exactly as a missing post, and nothing is stored',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the newsroom's public comment form, a published post and a draft
      await startServerWithSchema(newsroomApp)
      const { publishedId, draftId } = await seedNewsroom(executeQuery)

      // AND (control): the link a reader follows fills the hidden post input
      const page = await request.get(`/forms/comment?post=${publishedId}`)
      expect(await page.text()).toMatch(
        new RegExp(`name="post"[^>]*value="${publishedId}"|value="${publishedId}"[^>]*name="post"`)
      )

      // WHEN (control): the reader comments on the published post
      const intended = await request.post('/api/forms/comment/submissions', {
        data: { body: 'Lovely picks.', author_name: 'Hugo Lambert', post: publishedId },
      })
      expect(intended.status()).toBe(201)

      // WHEN (control): a visitor names a post that does not exist
      const missing = await request.post('/api/forms/comment/submissions', {
        data: { body: 'Probe', author_name: 'Probe', post: '99999' },
      })
      expect(missing.status()).toBe(400)

      // WHEN: a visitor rewrites the hidden input to the embargoed draft
      const draft = await request.post('/api/forms/comment/submissions', {
        data: { body: 'So the merger is real?', author_name: 'Probe', post: draftId },
      })

      // THEN: the answer is exactly the missing post's, status and body — the
      // draft's existence does not leak
      expect(draft.status()).toBe(missing.status())
      expect(await draft.json()).toEqual(await missing.json())

      // AND: only the intended comment is stored
      const { rows } = await executeQuery('SELECT body FROM comments ORDER BY id')
      expect(rows).toEqual([{ body: 'Lovely picks.' }])
    }
  )

  test(
    'APP-FORMS-609: an answer the mapping files into a link column is judged as a link question: a draft post the visitor cannot read is answered exactly as a missing post, and nothing is stored',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the newsroom, whose public comment form asks which post the
      // comment is about as a standalone question the mapping files into the
      // comment's post link
      await startServerWithSchema({
        ...newsroomApp,
        forms: [
          {
            id: 1,
            name: 'comment',
            title: 'Leave a comment',
            submitTo: { table: 'comments', mapping: { about: 'post' } },
            fields: [
              {
                kind: 'table-field' as const,
                column: 'body',
                label: 'Your comment',
                required: true,
              },
              {
                kind: 'table-field' as const,
                column: 'author_name',
                label: 'Your name',
                required: true,
              },
              {
                kind: 'standalone' as const,
                name: 'about',
                inputType: 'short-text' as const,
                label: 'Which post is this about?',
              },
            ],
          },
        ],
      })
      const { publishedId, draftId } = await seedNewsroom(executeQuery)

      // WHEN (control): a reader comments on the published post
      const intended = await request.post('/api/forms/comment/submissions', {
        data: { body: 'Lovely picks.', author_name: 'Hugo Lambert', about: publishedId },
      })
      expect(intended.status(), await intended.text()).toBe(201)

      // WHEN (reference answer): a visitor names a post that does not exist
      const missing = await request.post('/api/forms/comment/submissions', {
        data: { body: 'Probe', author_name: 'Probe', about: '99999' },
      })

      // AND: a visitor names the embargoed draft
      const draft = await request.post('/api/forms/comment/submissions', {
        data: { body: 'So the merger is real?', author_name: 'Probe', about: draftId },
      })

      // THEN: the missing post is refused, and the draft is answered exactly
      // as the missing post, status and body, naming nothing of it
      expect(missing.status()).toBe(400)
      expect(draft.status()).toBe(missing.status())
      const draftBody = await draft.text()
      expect(JSON.parse(draftBody)).toEqual(await missing.json())
      expect(draftBody).not.toContain('merger')

      // AND: only the intended comment is stored, linked to the published post
      const { rows } = await executeQuery('SELECT body, post FROM comments ORDER BY id')
      expect(rows.map((row) => [row['body'], String(row['post'])])).toEqual([
        ['Lovely picks.', publishedId],
      ])
    }
  )
})

// ─────────────────────────────────────────────────────────────────────────────
// A ticked box is `true`, and a required box must be ticked (APP-FORMS-287..289)
//
// A browser submits a ticked checkbox as the string `on` (its default `value`)
// and an unticked one not at all. `on` is read as
// ticked on all three roads (JSON, native form, multipart embed) — 287 and 288
// keep that pinned. A box left unticked stores `false`, so "did not agree" and
// "was never asked" read apart in a grid, an export and a filter; and a
// `required: true` box is a consent, so it must be ticked: a posted `false` is
// refused.
// ─────────────────────────────────────────────────────────────────────────────

/** A waitlist: an address, a consent the visitor must give, and an optional opt-in. */
const waitlistTable = {
  id: 1,
  name: 'waitlist',
  permissions: { read: 'all', create: 'all' } as const,
  fields: [
    { id: 1, name: 'email', type: 'email' as const, required: true },
    { id: 2, name: 'consent', type: 'checkbox' as const },
    { id: 3, name: 'newsletter', type: 'checkbox' as const },
  ],
}

/** The public "Join the waitlist" form: consent is required, the newsletter is not. */
const joinWaitlistForm = {
  id: 1,
  name: 'join-waitlist',
  title: 'Join the waitlist',
  submitTo: { table: 'waitlist' },
  fields: [
    { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
    {
      kind: 'table-field' as const,
      column: 'consent',
      label: 'I agree to be contacted about my request',
      required: true,
    },
    { kind: 'table-field' as const, column: 'newsletter', label: 'Send me the monthly newsletter' },
  ],
  onSuccess: { type: 'toast' as const, message: 'You are on the list' },
}

/**
 * The waitlist is offered twice: on its own hosted page (`/forms/join-waitlist`)
 * and embedded in the landing page with `formRef`, the way a product site
 * places its one public form. The embed submits as `multipart/form-data`
 * (`?surface=embed`), a road of its own.
 */
const waitlistApp = {
  name: 'cloud-waitlist',
  tables: [waitlistTable],
  forms: [joinWaitlistForm],
  pages: [
    {
      name: 'landing',
      path: '/',
      meta: { lang: 'en-US', title: 'Sovrium Cloud', description: 'Join the waitlist' },
      components: [
        { type: 'text', element: 'h1', content: 'Your apps, hosted for you' },
        { type: 'form', formRef: 'join-waitlist' },
      ],
    },
  ],
} as const

/** A stored checkbox cell as a boolean: PostgreSQL answers `true`, SQLite `1`; NULL stays null. */
const asStoredBoolean = (value: unknown): boolean | null =>
  value === null || value === undefined ? null : value === true || value === 1 || value === 't'

/** The stored consent and opt-in of one address, as booleans on both engines. */
const readWaitlist = async (
  executeQuery: ExecuteQueryFn,
  email: string
): Promise<readonly { consent: boolean | null; newsletter: boolean | null }[]> => {
  const { rows } = await executeQuery('SELECT consent, newsletter FROM waitlist WHERE email = $1', [
    email,
  ])
  return (rows as readonly { consent: unknown; newsletter: unknown }[]).map((row) => ({
    consent: asStoredBoolean(row.consent),
    newsletter: asStoredBoolean(row.newsletter),
  }))
}

test.describe('US-FORMS-SUBMISSION-STORAGE: a ticked box is true, and a required box must be ticked', () => {
  test(
    'APP-FORMS-287: a box ticked on a hosted form, or on the same form embedded in a page, is stored as true, and a box left unticked as false',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the "Join the waitlist" form, on its own page and embedded in the landing page
      await startServerWithSchema(waitlistApp)
      const surfaces = [
        { url: '/forms/join-waitlist', who: 'hosted' },
        { url: '/', who: 'embedded' },
      ] as const

      for (const { url, who } of surfaces) {
        // WHEN: a visitor gives her address, ticks the consent and the newsletter
        await page.goto(url)
        await page.getByLabel('Email').fill(`lea.moreau+${who}@atelier-brun.example`)
        await page.getByLabel('I agree to be contacted about my request').check()
        await page.getByLabel('Send me the monthly newsletter').check()
        await page.getByRole('button', { name: 'Submit' }).click()

        // THEN: both boxes she ticked are stored as true
        await expect
          .poll(async () => readWaitlist(executeQuery, `lea.moreau+${who}@atelier-brun.example`), {
            message: `${who}: a ticked box must be stored as true`,
          })
          .toEqual([{ consent: true, newsletter: true }])

        // WHEN: another visitor ticks the consent only
        await page.goto(url)
        await page.getByLabel('Email').fill(`noah.petit+${who}@maison-vidal.example`)
        await page.getByLabel('I agree to be contacted about my request').check()
        await page.getByRole('button', { name: 'Submit' }).click()

        // THEN: his consent is true and the newsletter he left alone is false
        await expect
          .poll(async () => readWaitlist(executeQuery, `noah.petit+${who}@maison-vidal.example`), {
            message: `${who}: a box left unticked must be stored as false`,
          })
          .toEqual([{ consent: true, newsletter: false }])
      }
    }
  )

  test(
    'APP-FORMS-288: a submission posting a box as on, true or 1 stores true, and as false, 0 or nothing stores false, whether posted as JSON, as a native form or as multipart',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the "Join the waitlist" form, behind one declared proxy so each
      // encoding's client posts from its own address: a form takes ten answers
      // per address a minute, and this criterion sends nineteen
      await startServerWithSchema(waitlistApp, {
        mode: 'spawn',
        env: { TRUSTED_PROXY_HOPS: '1' },
      })
      const encodings = ['json', 'form', 'multipart'] as const
      const clientAddress = { json: '192.0.2.11', form: '192.0.2.12', multipart: '192.0.2.13' }
      const post = (
        encoding: (typeof encodings)[number],
        fields: Record<string, string | boolean>
      ) =>
        encoding === 'json'
          ? request.post('/api/forms/join-waitlist/submissions', {
              data: fields,
              headers: { 'X-Forwarded-For': clientAddress.json },
            })
          : request.post(
              `/api/forms/join-waitlist/submissions${encoding === 'multipart' ? '?surface=embed' : ''}`,
              {
                [encoding]: Object.fromEntries(
                  Object.entries(fields).map(([key, value]) => [key, String(value)])
                ),
                headers: { accept: 'application/json', 'X-Forwarded-For': clientAddress[encoding] },
              }
            )

      // WHEN: in every encoding, clients post the newsletter opt-in in each
      // spelling a browser, a script or a JSON client uses for "ticked"…
      const ticked = ['on', 'true', '1'] as const
      // …and in each spelling for "not ticked" (`null` leaves the key out)
      const unticked = ['false', '0', null] as const
      for (const encoding of encodings) {
        for (const answer of [...ticked, ...unticked]) {
          const email = `${encoding}-${answer ?? 'absent'}@example.com`
          const posted = await post(encoding, {
            email,
            consent: 'on',
            ...(answer === null ? {} : { newsletter: answer }),
          })
          expect(posted.status(), `${email}: ${await posted.text()}`).toBe(201)
        }
      }
      // AND: a JSON client posts the opt-in as the boolean true
      const jsonTrue = await post('json', {
        email: 'json-boolean@example.com',
        consent: true,
        newsletter: true,
      })
      expect(jsonTrue.status(), await jsonTrue.text()).toBe(201)

      // THEN: every "ticked" spelling stored true, the consent posted as `on` too…
      for (const encoding of encodings) {
        for (const answer of ticked) {
          const email = `${encoding}-${answer}@example.com`
          expect
            .soft(await readWaitlist(executeQuery, email), email)
            .toEqual([{ consent: true, newsletter: true }])
        }
      }
      expect
        .soft(await readWaitlist(executeQuery, 'json-boolean@example.com'))
        .toEqual([{ consent: true, newsletter: true }])

      // …and every "not ticked" spelling stored false, never an empty value
      for (const encoding of encodings) {
        for (const answer of unticked) {
          const email = `${encoding}-${answer ?? 'absent'}@example.com`
          expect
            .soft(await readWaitlist(executeQuery, email), email)
            .toEqual([{ consent: true, newsletter: false }])
        }
      }
    }
  )

  test(
    'APP-FORMS-289: a required box posted unticked or left out is refused naming the field and stores nothing, and posted ticked is accepted',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the "Join the waitlist" form, whose consent box is required
      await startServerWithSchema(waitlistApp)

      // WHEN (control): a visitor posts her consent ticked
      const given = await request.post('/api/forms/join-waitlist/submissions', {
        data: { email: 'ines.carvalho@example.com', consent: true },
      })

      // THEN: she is on the list
      expect(given.status(), await given.text()).toBe(201)

      // WHEN: scripts post the consent as false, as the string "false", as
      // "false" from the embed, and not at all
      const refusals = [
        request.post('/api/forms/join-waitlist/submissions', {
          data: { email: 'false@example.com', consent: false },
        }),
        request.post('/api/forms/join-waitlist/submissions', {
          data: { email: 'false-text@example.com', consent: 'false' },
        }),
        request.post('/api/forms/join-waitlist/submissions?surface=embed', {
          multipart: { email: 'false-embed@example.com', consent: 'false' },
          headers: { accept: 'application/json' },
        }),
        request.post('/api/forms/join-waitlist/submissions', {
          data: { email: 'absent@example.com' },
        }),
      ]
      for (const attempt of refusals) {
        const refused = await attempt

        // THEN: each is refused, the consent named as the field at fault
        expect(refused.status(), await refused.text()).toBe(400)
        const body = (await refused.json()) as {
          readonly fieldErrors?: ReadonlyArray<{ readonly name: string }>
        }
        expect(body.fieldErrors?.map((error) => error.name)).toEqual(['consent'])
      }

      // AND: only the visitor who consented is stored
      const { rows } = await executeQuery('SELECT email FROM waitlist ORDER BY id')
      expect(rows).toEqual([{ email: 'ines.carvalho@example.com' }])
    }
  )

  test(
    'APP-FORMS-319: a submission whose form automation runs for twenty seconds answers within seconds, its ledger row reads processing right after the answer and done once the run has finished',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: A contact form whose form automation enriches each lead for twenty seconds
      await startServerWithSchema(slowEnrichmentApp(20_000))

      // WHEN: A lead is submitted
      const startedAt = Date.now()
      const response = await request.post('/api/forms/contact/submissions', {
        data: { name: 'Inès Carvalho', email: 'ines.carvalho@example.com' },
      })
      const answeredIn = Date.now() - startedAt

      // THEN: The submission answers 201 at once
      expect(response.status()).toBe(201)
      expect(answeredIn).toBeLessThan(5000)

      // AND: Right after the answer, its ledger row says the work is in flight
      expect((await getLatestSubmissionByFormName(executeQuery, 'contact')).status).toBe(
        'processing'
      )

      // AND: Once the enrichment has finished, the ledger row reads done
      await expect
        .poll(async () => (await getLatestSubmissionByFormName(executeQuery, 'contact')).status, {
          timeout: 45_000,
          intervals: [1000],
        })
        .toBe('done')
      expect(await countRunsByName(executeQuery, 'enrich-lead')).toBe(1)
    }
  )
})

// ============================================================================
// A repeated submission is answered once (APP-FORMS-326..333)
//
// The client lock stops a double press in the page; a scripted, retried or replayed
// POST is stopped by the server. A submission may carry an idempotency key — the
// `Idempotency-Key` header, or the `_idempotency` field a hosted form renders — and a
// duplicate inside five minutes is answered with the first answer instead of being
// stored again.
// ============================================================================

/** A fresh idempotency key, as a client would mint one for one render of a form. */
const newIdempotencyKey = (): string => `contact-${randomUUID()}`

/** The contact form of a small agency, bound to its leads table. */
const agencyContactApp = {
  name: 'agency-contact-app',
  // No auth here: the table says outright that a visitor writes it. The
  // variants with sign-in put the plain table back (`tables: [leadsTable]`).
  tables: [
    {
      ...leadsTable,
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  forms: [
    {
      id: 1,
      name: 'contact',
      title: 'Contact the agency',
      submitTo: { table: 'leads' },
      fields: [
        { kind: 'table-field' as const, column: 'name', required: true },
        { kind: 'table-field' as const, column: 'email', required: true },
      ],
    },
  ],
}

const CONTACT_SUBMISSIONS = '/api/forms/contact/submissions'
const MARGOT = { name: 'Margot Lefebvre', email: 'margot.lefebvre@atelier-lumen.example' }

/** How many leads the bound table holds. */
const countLeads = async (executeQuery: ExecuteQueryFn): Promise<number> =>
  Number(
    ((await executeQuery('SELECT COUNT(*) AS n FROM leads')).rows[0] as { n: number | string }).n
  )

test.describe('US-FORMS-SUBMISSION-STORAGE: a repeated submission is answered once', () => {
  test(
    'APP-FORMS-326: two submissions with the same idempotency key and values store one submission, and the second is answered with the first answer',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      for (const dialect of ['sqlite', 'postgres'] as const) {
        // GIVEN: the agency's contact form, on each engine in turn
        await startServerWithSchema(agencyContactApp, { databaseEngine: dialect })
        const key = newIdempotencyKey()

        // WHEN: the same submission is sent twice with one key
        const first = await request.post(CONTACT_SUBMISSIONS, {
          data: MARGOT,
          headers: { 'Idempotency-Key': key },
        })
        const second = await request.post(CONTACT_SUBMISSIONS, {
          data: MARGOT,
          headers: { 'Idempotency-Key': key },
        })

        // THEN: both are answered 201 with the same body, and only the second
        // says it is a replay
        expect(first.status(), dialect).toBe(201)
        expect(second.status(), dialect).toBe(201)
        expect(await second.json(), dialect).toEqual(await first.json())
        expect(first.headers()['idempotency-replayed'], dialect).toBeUndefined()
        expect(second.headers()['idempotency-replayed'], dialect).toBe('true')

        // AND: one submission and one lead were stored
        expect(await countSubmissionsByFormName(executeQuery, 'contact', dialect), dialect).toBe(1)
        expect(await countLeads(executeQuery), dialect).toBe(1)
      }
    }
  )

  test(
    'APP-FORMS-327: the same idempotency key sent again with different values is refused with 422 IDEMPOTENCY_MISMATCH and stores nothing more',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: one submission accepted under a key
      await startServerWithSchema(agencyContactApp)
      const key = newIdempotencyKey()
      const first = await request.post(CONTACT_SUBMISSIONS, {
        data: MARGOT,
        headers: { 'Idempotency-Key': key },
      })
      expect(first.status()).toBe(201)

      // WHEN: the same key comes back carrying someone else's details
      const reused = await request.post(CONTACT_SUBMISSIONS, {
        data: { name: 'Hugo Bernard', email: 'hugo.bernard@fr.example' },
        headers: { 'Idempotency-Key': key },
      })

      // THEN: it is refused as a mismatch, not replayed and not stored
      expect(reused.status()).toBe(422)
      const body = (await reused.json()) as { code?: string; error?: string }
      expect(body.code).toBe('IDEMPOTENCY_MISMATCH')
      expect(reused.headers()['idempotency-replayed']).toBeUndefined()
      expect(await countSubmissionsByFormName(executeQuery, 'contact')).toBe(1)
      expect(await countLeads(executeQuery)).toBe(1)
    }
  )

  test(
    'APP-FORMS-328: submissions with no idempotency key are accepted every time',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the contact form, and an older integration that sends no key
      await startServerWithSchema(agencyContactApp)

      // WHEN: it posts the same values twice
      const first = await request.post(CONTACT_SUBMISSIONS, { data: MARGOT })
      const second = await request.post(CONTACT_SUBMISSIONS, { data: MARGOT })

      // THEN: both are new submissions
      expect(first.status()).toBe(201)
      expect(second.status()).toBe(201)
      expect(second.headers()['idempotency-replayed']).toBeUndefined()
      expect(await countSubmissionsByFormName(executeQuery, 'contact')).toBe(2)
      expect(await countLeads(executeQuery)).toBe(2)

      // CONTROL: the same pair sent under one key is answered once — so the two
      // submissions above are the absent key, not an engine that never replays
      const key = newIdempotencyKey()
      await request.post(CONTACT_SUBMISSIONS, { data: MARGOT, headers: { 'Idempotency-Key': key } })
      const keyed = await request.post(CONTACT_SUBMISSIONS, {
        data: MARGOT,
        headers: { 'Idempotency-Key': key },
      })
      expect(keyed.headers()['idempotency-replayed']).toBe('true')
      expect(await countSubmissionsByFormName(executeQuery, 'contact')).toBe(3)
    }
  )

  test(
    'APP-FORMS-329: a hosted form and a form on a page render a fresh key each time, and the same rendered form posted twice stores one submission without its key',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, request, executeQuery }) => {
      // GIVEN: the contact form, hosted and placed on the agency's home page
      await startServerWithSchema({
        ...agencyContactApp,
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-GB', title: 'Atelier Lumen', description: 'A design agency' },
            components: [{ type: 'form', formRef: 'contact' }],
          },
        ],
      })
      const keyField = page.locator('input[type="hidden"][name="_idempotency"]')

      // WHEN: the hosted form is drawn twice
      const drawnKey = async (): Promise<string> => {
        await expect(keyField).toHaveValue(/^[A-Za-z0-9_-]{16,128}$/)
        return (await keyField.getAttribute('value')) ?? ''
      }
      await page.goto('/forms/contact')
      const hostedKey = await drawnKey()
      await page.reload()
      const redrawnKey = await drawnKey()

      // THEN: each drawing carries its own key
      expect(redrawnKey).not.toBe(hostedKey)

      // AND: the form placed on the page carries one too
      await page.goto('/')
      expect(await drawnKey()).not.toBe(redrawnKey)

      // WHEN: the drawn hosted form is posted natively twice, key and all
      const postNatively = () =>
        request.post(CONTACT_SUBMISSIONS, {
          form: { ...MARGOT, _idempotency: redrawnKey },
          headers: { Referer: 'https://atelier-lumen.example/forms/contact', Accept: 'text/html' },
          maxRedirects: 0,
        })
      const first = await postNatively()
      const second = await postNatively()

      // THEN: both send the visitor to the same place, the second as a replay
      expect(first.status()).toBe(303)
      expect(second.status()).toBe(303)
      expect(second.headers()['location']).toBe(first.headers()['location'])
      expect(second.headers()['idempotency-replayed']).toBe('true')

      // AND: one submission is stored, and its key is not part of it
      expect(await countSubmissionsByFormName(executeQuery, 'contact')).toBe(1)
      const stored = await getLatestSubmissionByFormName(executeQuery, 'contact')
      expect(stored.data?.['name']).toBe(MARGOT.name)
      expect(Object.keys(stored.data ?? {})).not.toContain('_idempotency')
    }
  )

  test(
    'APP-FORMS-330: a refused submission does not hold its key, so the corrected one is accepted',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: a visitor whose first try leaves out the required email
      await startServerWithSchema(agencyContactApp)
      const key = newIdempotencyKey()
      const refused = await request.post(CONTACT_SUBMISSIONS, {
        data: { name: MARGOT.name },
        headers: { 'Idempotency-Key': key },
      })
      expect(refused.status()).toBe(400)

      // WHEN: they fill it in and send again from the same form, same key
      const corrected = await request.post(CONTACT_SUBMISSIONS, {
        data: MARGOT,
        headers: { 'Idempotency-Key': key },
      })

      // THEN: the corrected submission is accepted as new — not refused as a
      // mismatch, not answered with the earlier refusal
      expect(corrected.status()).toBe(201)
      expect(corrected.headers()['idempotency-replayed']).toBeUndefined()
      expect(await countSubmissionsByFormName(executeQuery, 'contact')).toBe(1)
      expect(await countLeads(executeQuery)).toBe(1)

      // AND: it is the accepted submission that now holds the key — sending it
      // once more is answered from the key, not stored again
      const repeated = await request.post(CONTACT_SUBMISSIONS, {
        data: MARGOT,
        headers: { 'Idempotency-Key': key },
      })
      expect(repeated.status()).toBe(201)
      expect(repeated.headers()['idempotency-replayed']).toBe('true')
      expect(await countSubmissionsByFormName(executeQuery, 'contact')).toBe(1)
    }
  )

  test(
    'APP-FORMS-331: two submissions with the same key sent at the same moment store one submission and share its answer',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the contact form
      await startServerWithSchema(agencyContactApp)
      const key = newIdempotencyKey()

      // WHEN: a retrying client fires the same submission twice without waiting
      const [left, right] = await Promise.all([
        request.post(CONTACT_SUBMISSIONS, { data: MARGOT, headers: { 'Idempotency-Key': key } }),
        request.post(CONTACT_SUBMISSIONS, { data: MARGOT, headers: { 'Idempotency-Key': key } }),
      ])

      // THEN: both are answered 201 with the same body, exactly one as a replay
      expect(left.status()).toBe(201)
      expect(right.status()).toBe(201)
      expect(await right.json()).toEqual(await left.json())
      const replayed = [left, right].filter(
        (response) => response.headers()['idempotency-replayed'] === 'true'
      )
      expect(replayed).toHaveLength(1)

      // AND: one submission and one lead
      expect(await countSubmissionsByFormName(executeQuery, 'contact')).toBe(1)
      expect(await countLeads(executeQuery)).toBe(1)
    }
  )

  test(
    'APP-FORMS-332: an idempotency key that is not 16 to 128 letters, digits, dashes or underscores is refused with 400 and stores nothing',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the contact form
      await startServerWithSchema(agencyContactApp)

      // WHEN: a client sends keys too short, too long, or carrying spaces
      for (const key of ['short', 'k'.repeat(129), 'contact key with spaces 0001']) {
        const response = await request.post(CONTACT_SUBMISSIONS, {
          data: MARGOT,
          headers: { 'Idempotency-Key': key },
        })

        // THEN: each is refused as a bad request
        expect(response.status(), key).toBe(400)
      }

      // AND: nothing was stored
      expect(await countSubmissionsByFormName(executeQuery, 'contact')).toBe(0)
      expect(await countLeads(executeQuery)).toBe(0)
    }
  )

  test(
    'APP-FORMS-333: a key one caller used is not another caller’s: a signed-in member sending the same key and values gets a submission of their own',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, page, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: an app with sign-in, and an anonymous visitor's submission under a key
      await startServerWithSchema({
        ...agencyContactApp,
        auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
        tables: [leadsTable],
      })
      const key = newIdempotencyKey()
      const anonymous = await request.post(CONTACT_SUBMISSIONS, {
        data: MARGOT,
        headers: { 'Idempotency-Key': key },
      })
      expect(anonymous.status()).toBe(201)
      // CONTROL: the visitor's own duplicate IS answered from the key, so the
      // member's fresh submission below is the caller scope and not a key
      // nobody reads
      const again = await request.post(CONTACT_SUBMISSIONS, {
        data: MARGOT,
        headers: { 'Idempotency-Key': key },
      })
      expect(again.headers()['idempotency-replayed']).toBe('true')

      // WHEN: a signed-in member sends the same key and the same values. The key
      // rides in the body: any header on `page.request` drops its session.
      await createAuthenticatedMember({ email: 'paul.marchand@fr.example' })
      const member = await page.request.post(CONTACT_SUBMISSIONS, {
        data: { ...MARGOT, _idempotency: key },
      })

      // THEN: the member gets a submission of their own, not the visitor's answer
      expect(member.status()).toBe(201)
      expect(member.headers()['idempotency-replayed']).toBeUndefined()
      expect(await member.json()).not.toEqual(await anonymous.json())
      expect(await countSubmissionsByFormName(executeQuery, 'contact')).toBe(2)
      const latest = await getLatestSubmissionByFormName(executeQuery, 'contact')
      expect(latest.submitter_user_id).toBeTruthy()
    }
  )

  test(
    'APP-FORMS-651: a key one visitor used is not another visitor’s, even from the same address: a second visitor in her own browser who sends the same key gets an answer of her own, never the first visitor’s',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, page, browser, executeQuery }) => {
      // GIVEN: the agency's public contact form, and two visitors in one office,
      // behind one address, each in her own browser
      await startServerWithSchema(agencyContactApp)
      await page.goto('/forms/contact')
      const colleague = await browser.newContext({ baseURL: new URL(page.url()).origin })
      const colleaguePage = await colleague.newPage()
      await colleaguePage.goto('/forms/contact')
      const key = newIdempotencyKey()

      // WHEN: Margot submits under a key, then sends the same submission again
      const margot = await page.request.post(CONTACT_SUBMISSIONS, {
        data: { ...MARGOT, _idempotency: key },
      })
      const margotAgain = await page.request.post(CONTACT_SUBMISSIONS, {
        data: { ...MARGOT, _idempotency: key },
      })

      // THEN (control): her own repeat is answered from the key
      expect(margot.status()).toBe(201)
      expect(margotAgain.headers()['idempotency-replayed']).toBe('true')

      // WHEN: her colleague Hugo, in his own browser, sends his details under the same key
      const hugo = await colleaguePage.request.post(CONTACT_SUBMISSIONS, {
        data: { name: 'Hugo Bernard', email: 'hugo.bernard@fr.example', _idempotency: key },
      })

      // THEN: he gets a submission of his own — neither Margot's answer nor a refusal
      expect(hugo.status()).toBe(201)
      expect(hugo.headers()['idempotency-replayed']).toBeUndefined()
      expect(await hugo.json()).not.toEqual(await margot.json())
      expect(await countSubmissionsByFormName(executeQuery, 'contact')).toBe(2)
      await colleague.close()
    }
  )
})

/**
 * APP-FORMS-382: the announcement as stored. The script and the handler are
 * dropped, the script link loses its address, and every link carries
 * `rel="noopener noreferrer nofollow"` after its own attributes.
 */
const CLEANED_ANNOUNCEMENT =
  '<p>Harbour <strong>clean-up</strong> on Saturday.</p>' +
  '<p>Gloves provided.</p>' +
  '<a rel="noopener noreferrer nofollow">Sign up</a>' +
  '<a href="https://vieux-port.example/benevoles" rel="noopener noreferrer nofollow">Volunteers</a>'

/** APP-FORMS-382: a town hall's public form where associations announce an event. */
const TOWN_HALL_APP = {
  name: 'town-hall',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'announcements',
      fields: [
        { id: 1, name: 'association', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'description', type: 'rich-text' as const, required: true },
      ],
      permissions: { read: ['admin' as const] },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'announce-event',
      title: 'Announce an event',
      submitTo: { table: 'announcements' },
      fields: [
        { kind: 'table-field' as const, column: 'association', required: true },
        { kind: 'table-field' as const, column: 'description', required: true },
      ],
    },
  ],
}

test.describe('US-FORMS-SUBMISSION-STORAGE: a rich-text answer is cleaned before it is stored', () => {
  test(
    'APP-FORMS-382: a submission answering a rich-text field stores it cleaned as the records API cleans it — no script, no event handler, no script link — and keeps its ordinary markup',
    { tag: ['@spec', '@domain:forms'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: a town hall's public form where associations announce an event,
      // whose description is a rich-text field
      await startServerWithSchema(TOWN_HALL_APP)

      // WHEN: an association submits a description carrying a script, a handler
      // and a script link beside its ordinary formatting
      const submitted = await request.post('/api/forms/announce-event/submissions', {
        data: {
          association: 'Les Amis du Vieux Port',
          description:
            '<p>Harbour <strong>clean-up</strong> on Saturday.</p>' +
            '<script>window.__announce = 1</script>' +
            '<p onclick="window.__announce = 2">Gloves provided.</p>' +
            '<a href="javascript:alert(1)">Sign up</a>' +
            '<a href="https://vieux-port.example/benevoles">Volunteers</a>',
        },
      })

      // THEN: the submission is accepted
      expect(submitted.status(), await submitted.text()).toBe(201)

      // AND: the announcement is stored cleaned, its ordinary markup kept
      const { rows } = await executeQuery('SELECT description FROM announcements')
      expect(rows.map((row) => row['description'])).toEqual([CLEANED_ANNOUNCEMENT])
    }
  )
})
