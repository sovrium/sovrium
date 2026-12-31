/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  countRunsByName,
  expect,
  findAutomationRunsByName,
  getLatestSubmissionByFormName,
  test,
} from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * A table whose `created_by` authorship column records WHICH actor a
 * `record/create` attributed its write to — the durable system actor
 * (`'system'`) or the triggering user's id. Generated `TEXT NOT NULL` when
 * auth is configured, so an absent/empty actor loses the row outright rather
 * than passing quietly.
 */
const attributedTicketsTable = {
  id: 2,
  name: 'lead_tickets',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' as const },
    { id: 2, name: 'created_by', type: 'created-by' as const },
  ],
}

/**
 * A `record/create` action that opts into `runAs: 'triggering-user'`
 * (DEC-049). Its `created_by` stamp is the ONLY observable effect of the form
 * submitter being threaded through as the automation run's actor.
 */
const attributeTicketAction = {
  name: 'createTicket',
  type: 'record' as const,
  operator: 'create' as const,
  props: {
    table: 'lead_tickets',
    data: { title: '{{trigger.data.email}}' },
    runAs: 'triggering-user' as const,
  },
}

/**
 * An access-request form (APP-AUTOMATION-TRIGGER-FORM-016): a stored-only form
 * — no bound table — whose automation notes every request with who asked, read
 * from `{{trigger.user.*}}`, so the note sent to the team can name the person.
 */
const ACCESS_REQUEST_APP = {
  name: 'atelier-access',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'access_requests',
      fields: [
        { id: 1, name: 'reason', type: 'long-text' as const },
        { id: 2, name: 'requester_id', type: 'single-line-text' as const },
        { id: 3, name: 'requester_role', type: 'single-line-text' as const },
        { id: 4, name: 'requester_email', type: 'single-line-text' as const },
        { id: 5, name: 'requester_name', type: 'single-line-text' as const },
      ],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'request-access',
      title: 'Request access to the accounting workspace',
      submitTo: { storeSubmission: true },
      fields: [
        {
          kind: 'standalone' as const,
          name: 'reason',
          inputType: 'long-text' as const,
          required: true,
        },
      ],
    },
  ],
  automations: [
    {
      name: 'note-access-request',
      trigger: { type: 'form' as const, form: 'request-access' },
      actions: [
        {
          name: 'noteRequest',
          type: 'record' as const,
          operator: 'create' as const,
          props: {
            table: 'access_requests',
            data: {
              reason: '{{trigger.data.reason}}',
              requester_id: '{{trigger.user.id}}',
              requester_role: '{{trigger.user.role}}',
              requester_email: '{{trigger.user.email}}',
              requester_name: '{{trigger.user.name}}',
            },
          },
        },
      ],
    },
  ],
}

interface AccessRequestRow {
  readonly reason: string | null
  readonly requester_id: string | null
  readonly requester_role: string | null
  readonly requester_email: string | null
  readonly requester_name: string | null
}

/**
 * E2E Tests for Form Trigger
 *
 * User Story: US-AUTOMATIONS-TRIGGERS-FORM
 *
 * The form trigger fires when a top-level form (`app.forms[]`) is submitted, referenced by the
 * form's `name`. A path is not a form name, so a path-shaped reference is refused.
 *
 * Submission endpoint: `POST /api/forms/:name/submissions`. The trigger fires
 * AFTER the bound `submitTo.table` row commits AND AFTER the
 * `system.form_submissions` ledger row commits, exactly once per submission.
 */

test.describe('US-AUTOMATIONS-TRIGGERS-FORM: Form Trigger', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'APP-AUTOMATION-TRIGGER-FORM-001: form trigger references forms[].name (cross-validation rejects unknown names)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: An automation triggered by submissions to the `contact` form
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'messages',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'email', type: 'email' },
              { id: 3, name: 'body', type: 'long-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact Us',
            submitTo: { table: 'messages' },
            fields: [
              { kind: 'table-field', column: 'name' },
              { kind: 'table-field', column: 'email' },
              { kind: 'table-field', column: 'body' },
            ],
          },
        ],
        automations: [
          {
            name: 'contact-handler',
            trigger: { type: 'form', form: 'contact' },
            actions: [
              {
                name: 'saveMessage',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'messages',
                  data: {
                    name: '{{trigger.data.name}}',
                    email: '{{trigger.data.email}}',
                    body: '{{trigger.data.body}}',
                  },
                },
              },
            ],
          },
        ],
      })

      // WHEN: A submission lands at the canonical form route
      const response = await request.post('/api/forms/contact/submissions', {
        data: {
          name: 'Alice Johnson',
          email: 'alice@example.com',
          body: 'I would like to learn more about your services.',
        },
      })
      expect(response.status()).toBe(201)

      // THEN: The bound table got the form row (via submitTo.table)
      // AND: The automation fires, creating a SECOND row in the messages table
      await expect
        .poll(
          async () =>
            (await (await request.get('/api/tables/messages/records')).json()).records.length
        )
        .toBe(2)
      const msgRes = await request.get('/api/tables/messages/records')
      const messages = await msgRes.json()
      expect(messages.records).toHaveLength(2)
      const automationRow = messages.records.find(
        (r: { fields: { body?: string } }) =>
          r.fields.body === 'I would like to learn more about your services.'
      )
      // submitTo.table writes the row; automation fires and creates a duplicate
      // record from the same trigger data — both rows must exist.
      expect(automationRow).toBeDefined()

      // AND: The form trigger persists exactly one run row (canary for the family)
      expect(await countRunsByName(executeQuery, 'contact-handler')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-FORM-002: form trigger with unknown forms[].name is rejected at startup',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: An automation references a `form: '<unknown-name>'` that
      // does not exist in `app.forms[]`
      // THEN: Validation rejects with an error mentioning the form name
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'messages',
              fields: [{ id: 1, name: 'note', type: 'single-line-text' }],
            },
          ],
          forms: [
            {
              id: 1,
              name: 'contact',
              title: 'Contact Us',
              submitTo: { table: 'messages' },
              fields: [{ kind: 'table-field', column: 'note' }],
            },
          ],
          automations: [
            {
              name: 'orphan-handler',
              trigger: { type: 'form', form: 'does-not-exist' },
              actions: [
                {
                  name: 'noop',
                  type: 'code',
                  operator: 'runTypescript',
                  props: { code: 'async function execute() { return {} }' },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/does-not-exist/)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-FORM-003: trigger.data is keyed by form-field name with submitted, validated values',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: An automation that captures the submitted form data into a log table
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'submissions',
            fields: [
              { id: 1, name: 'form_name', type: 'single-line-text' },
              { id: 2, name: 'submitted_name', type: 'single-line-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'subscribe',
            title: 'Subscribe',
            submitTo: { storeSubmission: true }, // ledger only
            fields: [{ kind: 'standalone', name: 'fullName', inputType: 'short-text' }],
          },
        ],
        automations: [
          {
            name: 'capture-context',
            trigger: { type: 'form', form: 'subscribe' },
            actions: [
              {
                name: 'logSubmission',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'submissions',
                  data: {
                    form_name: '{{trigger.data.form}}',
                    submitted_name: '{{trigger.data.fullName}}',
                  },
                },
              },
            ],
          },
        ],
      })

      // WHEN: A form submission arrives with `fullName`
      const response = await request.post('/api/forms/subscribe/submissions', {
        data: { fullName: 'Bob Martinez' },
      })
      expect(response.status()).toBe(201)

      // THEN: The automation read both the form name (envelope) and the
      // submitted field value
      await expect
        .poll(
          async () =>
            (await (await request.get('/api/tables/submissions/records')).json()).records.length
        )
        .toBe(1)
      const subRes = await request.get('/api/tables/submissions/records')
      const subs = await subRes.json()
      expect(subs.records).toHaveLength(1)
      expect(subs.records[0].fields.form_name).toBe('subscribe')
      expect(subs.records[0].fields.submitted_name).toBe('Bob Martinez')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-FORM-004: only the matching form trigger fires (form name disambiguation)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: Two forms with their own automations
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'contacts',
            fields: [{ id: 1, name: 'email', type: 'email' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 2,
            name: 'newsletter',
            fields: [{ id: 1, name: 'email', type: 'email' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'contact-form',
            title: 'Contact',
            submitTo: { storeSubmission: true },
            fields: [{ kind: 'standalone', name: 'email', inputType: 'email' }],
          },
          {
            id: 2,
            name: 'newsletter-form',
            title: 'Newsletter',
            submitTo: { storeSubmission: true },
            fields: [{ kind: 'standalone', name: 'email', inputType: 'email' }],
          },
        ],
        automations: [
          {
            name: 'contact-only',
            trigger: { type: 'form', form: 'contact-form' },
            actions: [
              {
                name: 'saveContact',
                type: 'record',
                operator: 'create',
                props: { table: 'contacts', data: { email: '{{trigger.data.email}}' } },
              },
            ],
          },
          {
            name: 'newsletter-only',
            trigger: { type: 'form', form: 'newsletter-form' },
            actions: [
              {
                name: 'saveNewsletter',
                type: 'record',
                operator: 'create',
                props: { table: 'newsletter', data: { email: '{{trigger.data.email}}' } },
              },
            ],
          },
        ],
      })

      // WHEN: Only the contact form is submitted
      const response = await request.post('/api/forms/contact-form/submissions', {
        data: { email: 'test@example.com' },
      })
      expect(response.status()).toBe(201)

      // THEN: Only the contact automation fires — newsletter table stays empty
      await expect
        .poll(
          async () =>
            (await (await request.get('/api/tables/contacts/records')).json()).records.length
        )
        .toBe(1)
      const contactRes = await request.get('/api/tables/contacts/records')
      const contacts = await contactRes.json()
      expect(contacts.records).toHaveLength(1)
      expect(contacts.records[0].fields.email).toBe('test@example.com')

      const nlRes = await request.get('/api/tables/newsletter/records')
      const newsletters = await nlRes.json()
      expect(newsletters.records).toHaveLength(0)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-FORM-005: trigger.data.{attachmentField} for single-attachment is a {url, name, size, mimeType} object',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: A form with a single-attachment field that an automation reads
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'uploads',
            fields: [
              { id: 1, name: 'filename', type: 'single-line-text' },
              { id: 2, name: 'mime_type', type: 'single-line-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'upload',
            title: 'Upload',
            submitTo: { storeSubmission: true },
            fields: [{ kind: 'standalone', name: 'resume', inputType: 'attachment' }],
          },
        ],
        automations: [
          {
            name: 'process-upload',
            trigger: { type: 'form', form: 'upload' },
            actions: [
              {
                name: 'logFile',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'uploads',
                  data: {
                    filename: '{{trigger.data.resume.name}}',
                    mime_type: '{{trigger.data.resume.mimeType}}',
                  },
                },
              },
            ],
          },
        ],
      })

      // WHEN: A form is submitted with an attachment field carrying file metadata
      const response = await request.post('/api/forms/upload/submissions', {
        data: {
          resume: {
            url: 'https://storage.example.com/resume-abc.pdf',
            name: 'alice-resume.pdf',
            size: 245_760,
            mimeType: 'application/pdf',
          },
        },
      })
      expect(response.status()).toBe(201)

      // THEN: The automation reads `name` and `mimeType` out of the attachment object
      await expect
        .poll(
          async () =>
            (await (await request.get('/api/tables/uploads/records')).json()).records.length
        )
        .toBe(1)
      const uploadRes = await request.get('/api/tables/uploads/records')
      const uploads = await uploadRes.json()
      expect(uploads.records).toHaveLength(1)
      expect(uploads.records[0].fields.filename).toBe('alice-resume.pdf')
      expect(uploads.records[0].fields.mime_type).toBe('application/pdf')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-FORM-006: trigger.data.{attachmentField} for multiple-attachments is an array of file metadata objects',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: A form with a multiple-attachments field
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'gallery',
            fields: [{ id: 1, name: 'file_count', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'gallery',
            title: 'Gallery',
            submitTo: { storeSubmission: true },
            fields: [{ kind: 'standalone', name: 'photos', inputType: 'attachment', maxFiles: 5 }],
          },
        ],
        automations: [
          {
            name: 'process-gallery',
            trigger: { type: 'form', form: 'gallery' },
            actions: [
              {
                name: 'logCount',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'gallery',
                  data: { file_count: '{{length trigger.data.photos}}' },
                },
              },
            ],
          },
        ],
      })

      // WHEN: A form is submitted with an array of three attachments
      const response = await request.post('/api/forms/gallery/submissions', {
        data: {
          photos: [
            {
              url: 'https://storage.example.com/photo1.jpg',
              name: 'sunset.jpg',
              size: 1_024_000,
              mimeType: 'image/jpeg',
            },
            {
              url: 'https://storage.example.com/photo2.png',
              name: 'logo.png',
              size: 51_200,
              mimeType: 'image/png',
            },
            {
              url: 'https://storage.example.com/photo3.jpg',
              name: 'team.jpg',
              size: 2_048_000,
              mimeType: 'image/jpeg',
            },
          ],
        },
      })
      expect(response.status()).toBe(201)

      // THEN: The automation can access the array length via the `length` helper
      await expect
        .poll(
          async () =>
            (await (await request.get('/api/tables/gallery/records')).json()).records.length
        )
        .toBe(1)
      const galleryRes = await request.get('/api/tables/gallery/records')
      const gallery = await galleryRes.json()
      expect(gallery.records).toHaveLength(1)
      expect(gallery.records[0].fields.file_count).toBe('3')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-FORM-007: automation actions can read uploaded file URLs from $trigger.data.{field}.url',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: An automation that pulls the attachment URL into a record
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'processed',
            fields: [{ id: 1, name: 'file_url', type: 'url' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'document',
            title: 'Document Upload',
            submitTo: { storeSubmission: true },
            fields: [{ kind: 'standalone', name: 'document', inputType: 'attachment' }],
          },
        ],
        automations: [
          {
            name: 'extract-url',
            trigger: { type: 'form', form: 'document' },
            actions: [
              {
                name: 'saveUrl',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'processed',
                  data: { file_url: '{{trigger.data.document.url}}' },
                },
              },
            ],
          },
        ],
      })

      // WHEN: A form with an attachment is submitted
      const response = await request.post('/api/forms/document/submissions', {
        data: {
          document: {
            url: 'https://storage.example.com/contract-v2.pdf',
            name: 'contract-v2.pdf',
            size: 512_000,
            mimeType: 'application/pdf',
          },
        },
      })
      expect(response.status()).toBe(201)

      // THEN: The automation extracts and stores the URL
      await expect
        .poll(
          async () =>
            (await (await request.get('/api/tables/processed/records')).json()).records.length
        )
        .toBe(1)
      const procRes = await request.get('/api/tables/processed/records')
      const processed = await procRes.json()
      expect(processed.records).toHaveLength(1)
      expect(processed.records[0].fields.file_url).toBe(
        'https://storage.example.com/contract-v2.pdf'
      )
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-FORM-008: trigger fires on submitTo.table-bound submissions and surfaces linkedRecord through the engine',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: A form bound to a table with an automation that fires after the
      // bound row commits and the ledger row commits — and that templates
      // `{{trigger.data.linkedRecord.id}}` into a sibling audit table to
      // prove the field is observable end-to-end through the engine
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'leads',
            fields: [
              { id: 1, name: 'email', type: 'email' },
              { id: 2, name: 'source', type: 'single-line-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 2,
            name: 'lead_audit',
            fields: [
              { id: 1, name: 'linked_lead_id', type: 'single-line-text' },
              { id: 2, name: 'linked_table', type: 'single-line-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'lead-capture',
            title: 'Lead Capture',
            submitTo: { table: 'leads' }, // ledger + bound table
            fields: [
              { kind: 'table-field', column: 'email' },
              { kind: 'table-field', column: 'source' },
            ],
          },
        ],
        automations: [
          {
            name: 'lead-followup',
            trigger: { type: 'form', form: 'lead-capture' },
            actions: [
              {
                name: 'auditLink',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'lead_audit',
                  data: {
                    linked_lead_id: '{{trigger.data.linkedRecord.id}}',
                    linked_table: '{{trigger.data.linkedRecord.table}}',
                  },
                },
              },
            ],
          },
        ],
      })

      // WHEN: A submission lands and both the bound table row and the ledger
      // row commit, then the automation fires
      const response = await request.post('/api/forms/lead-capture/submissions', {
        data: { email: 'lead@example.com', source: 'launch-promo' },
      })
      expect(response.status()).toBe(201)
      const body = await response.json()
      expect(typeof body.submissionId).toBe('string')
      expect(body.submissionId.length).toBeGreaterThan(0)

      // THEN: Bound table row exists (the form created it — not the automation)
      await expect
        .poll(
          async () => (await (await request.get('/api/tables/leads/records')).json()).records.length
        )
        .toBe(1)
      const leadsRes = await request.get('/api/tables/leads/records')
      const leads = await leadsRes.json()
      expect(leads.records).toHaveLength(1)
      expect(leads.records[0].fields.email).toBe('lead@example.com')
      const leadId = String(leads.records[0].id)

      // AND: The automation captured the linkedRecord shape — both id and table — proving
      // `{{trigger.data.linkedRecord.X}}` is templatable.
      await expect
        .poll(
          async () =>
            (await (await request.get('/api/tables/lead_audit/records')).json()).records.length
        )
        .toBe(1)
      const auditRes = await request.get('/api/tables/lead_audit/records')
      const audit = await auditRes.json()
      expect(audit.records).toHaveLength(1)
      expect(audit.records[0].fields.linked_lead_id).toBe(leadId)
      expect(audit.records[0].fields.linked_table).toBe('leads')

      // AND: Exactly one automation run was persisted (fires once, not twice)
      expect(await countRunsByName(executeQuery, 'lead-followup')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-FORM-009: automation invocation failure does NOT roll back submission writes',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: A form that creates a record, with an automation that fails
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [{ id: 1, name: 'product', type: 'single-line-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'order-form',
            title: 'Order',
            submitTo: { table: 'orders' },
            fields: [{ kind: 'table-field', column: 'product' }],
          },
        ],
        automations: [
          {
            name: 'failing-handler',
            trigger: { type: 'form', form: 'order-form' },
            actions: [
              {
                name: 'failOnPurpose',
                type: 'code',
                operator: 'runTypescript',
                props: { code: 'async function execute() { throw new Error("boom") }' },
              },
            ],
          },
        ],
      })

      // WHEN: A submission lands and the automation fails
      const response = await request.post('/api/forms/order-form/submissions', {
        data: { product: 'Widget Pro' },
      })

      // THEN: Submission still succeeds (201) — automation failure is absorbed
      expect(response.status()).toBe(201)

      // AND: The bound table row exists (was NOT rolled back)
      await expect
        .poll(
          async () =>
            (await (await request.get('/api/tables/orders/records')).json()).records.length
        )
        .toBe(1)
      const orderRes = await request.get('/api/tables/orders/records')
      const orders = await orderRes.json()
      expect(orders.records).toHaveLength(1)
      expect(orders.records[0].fields.product).toBe('Widget Pro')

      // AND: The automation produced one run row (status doesn't matter for this AC —
      // what matters is that the run is persisted as evidence)
      expect(await countRunsByName(executeQuery, 'failing-handler')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-FORM-010: a path-shaped form value (form: /contact) fails validation',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An automation config with the legacy path-shaped form value
      // WHEN: Server starts with that config
      // THEN: Validation rejects (the FormName regex `^[a-z][a-z0-9-]*$`
      // forbids the leading `/`)
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'messages',
              fields: [{ id: 1, name: 'note', type: 'single-line-text' }],
            },
          ],
          forms: [
            {
              id: 1,
              name: 'contact',
              title: 'Contact',
              submitTo: { table: 'messages' },
              fields: [{ kind: 'table-field', column: 'note' }],
            },
          ],
          automations: [
            {
              name: 'legacy-style-trigger',
              trigger: { type: 'form', form: '/contact' },
              actions: [
                {
                  name: 'noop',
                  type: 'code',
                  operator: 'runTypescript',
                  props: { code: 'async function execute() { return {} }' },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow()
    }
  )

  // ── trigger.data.meta envelope (011 / 012 / 013) ─────────────────────────
  //
  // The documented envelope carries a `meta` object alongside `form`,
  // `formId`, `submissionId` and `linkedRecord`. Its members are asserted
  // against the ledger row that the SAME submission wrote
  // (`system.form_submissions`), because the ledger is the one place that
  // already holds concrete, non-synthetic values for the submitter context:
  // `user_agent`, `submitter_ip_hash`, `submitter_user_id`. Comparing the
  // automation-visible value to the persisted value is a real value
  // assertion — a `meta` that is missing, empty, or an unresolved template
  // literal cannot satisfy it.
  //
  // Deliberately NOT asserted: a raw submitter IP. The route boundary hashes
  // the address (`hashIp(resolveIpHashSalt(), ...)` in
  // `src/presentation/api/forms/routes.ts`) before calling
  // `submitFormProgram`, so the application layer never holds one — see
  // `SubmitFormConfig.submitterIpHash` ("the application + persistence
  // layers NEVER see the raw IP", APP-FORMS-101 + rule S5). The envelope
  // therefore exposes `submitterIpHash`, and the user story documents that
  // name.
  //
  // Headers are NOT overridden on these requests. Setting `headers` on a
  // `page.request` call — or `setExtraHTTPHeaders` on the browser context —
  // drops the session cookie, which would silently turn the authenticated
  // case into an anonymous one and make 011 assert nothing.

  test(
    'APP-AUTOMATION-TRIGGER-FORM-011: trigger.data.meta carries submittedAt, submitterUserId, submitterUserAgent and submitterIpHash for an authenticated submission',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: A form whose automation copies every `trigger.data.meta`
      // member into an audit table, so each member is observable end-to-end
      // through the engine rather than only inside the dispatcher
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'leads',
            fields: [{ id: 1, name: 'email', type: 'email' }],
          },
          {
            id: 2,
            name: 'submission_meta_audit',
            fields: [
              { id: 1, name: 'meta_submitted_at', type: 'single-line-text' },
              { id: 2, name: 'meta_user_id', type: 'single-line-text' },
              { id: 3, name: 'meta_user_agent', type: 'long-text' },
              { id: 4, name: 'meta_ip_hash', type: 'single-line-text' },
            ],
          },
        ],
        forms: [
          {
            id: 1,
            name: 'lead-capture',
            title: 'Lead Capture',
            submitTo: { table: 'leads' },
            fields: [{ kind: 'table-field', column: 'email' }],
          },
        ],
        automations: [
          {
            name: 'capture-submitter-meta',
            trigger: { type: 'form', form: 'lead-capture' },
            actions: [
              {
                name: 'auditMeta',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'submission_meta_audit',
                  data: {
                    meta_submitted_at: '{{trigger.data.meta.submittedAt}}',
                    meta_user_id: '{{trigger.data.meta.submitterUserId}}',
                    meta_user_agent: '{{trigger.data.meta.submitterUserAgent}}',
                    meta_ip_hash: '{{trigger.data.meta.submitterIpHash}}',
                  },
                },
              },
            ],
          },
        ],
      })

      const { user } = await createAuthenticatedUser({
        email: 'meta-submitter@example.com',
        password: 'SecurePass123!',
        name: 'Meta Submitter',
      })

      // WHEN: The signed-in user submits the form
      const before = Date.now()
      const response = await request.post('/api/forms/lead-capture/submissions', {
        data: { email: 'meta-submitter@example.com' },
      })
      expect(response.status()).toBe(201)
      const after = Date.now()

      // THEN: The ledger row holds the concrete submitter context that the
      // envelope must mirror. These four assertions are the positive control
      // — without them a comparison against an absent `meta` could pass by
      // matching undefined to undefined.
      const ledger = await getLatestSubmissionByFormName(executeQuery, 'lead-capture')
      expect(ledger.submitter_user_id).toBe(user.id)
      expect(ledger.user_agent).toBeTruthy()
      expect(ledger.submitter_ip_hash).toMatch(/^[0-9a-f]{64}$/)

      // AND: The automation observed the same submitter context under
      // `trigger.data.meta`
      await expect
        .poll(
          async () =>
            (await (await request.get('/api/tables/submission_meta_audit/records')).json()).records
              .length
        )
        .toBe(1)
      const auditRes = await request.get('/api/tables/submission_meta_audit/records')
      const audit = await auditRes.json()
      expect(audit.records).toHaveLength(1)
      const captured = audit.records[0].fields as Record<string, string>

      expect(captured.meta_user_id).toBe(user.id)
      expect(captured.meta_user_agent).toBe(ledger.user_agent)
      expect(captured.meta_ip_hash).toBe(ledger.submitter_ip_hash)

      // AND: `submittedAt` is a real instant bracketing the submission, not a
      // placeholder and not an unresolved template (both parse to NaN)
      const submittedAtMs = Date.parse(captured.meta_submitted_at ?? '')
      expect(Number.isNaN(submittedAtMs)).toBe(false)
      expect(submittedAtMs).toBeGreaterThanOrEqual(before - 5000)
      expect(submittedAtMs).toBeLessThanOrEqual(after + 5000)

      // AND: The form trigger still fired exactly once
      expect(await countRunsByName(executeQuery, 'capture-submitter-meta')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-FORM-012: trigger.data.meta.submitterUserId is empty for an anonymous submission while the remaining meta members stay populated',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: The same audit automation on an app that HAS auth configured —
      // so an empty `submitterUserId` proves the submitter was anonymous, not
      // that the feature was switched off
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'leads',
            fields: [{ id: 1, name: 'email', type: 'email' }],
          },
          {
            id: 2,
            name: 'submission_meta_audit',
            fields: [
              { id: 1, name: 'meta_submitted_at', type: 'single-line-text' },
              { id: 2, name: 'meta_user_id', type: 'single-line-text' },
              { id: 3, name: 'meta_user_agent', type: 'long-text' },
              { id: 4, name: 'meta_ip_hash', type: 'single-line-text' },
            ],
          },
        ],
        forms: [
          {
            id: 1,
            name: 'public-lead-capture',
            title: 'Public Lead Capture',
            submitTo: { table: 'leads' },
            fields: [{ kind: 'table-field', column: 'email' }],
          },
        ],
        automations: [
          {
            name: 'capture-anonymous-meta',
            trigger: { type: 'form', form: 'public-lead-capture' },
            actions: [
              {
                name: 'auditMeta',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'submission_meta_audit',
                  data: {
                    meta_submitted_at: '{{trigger.data.meta.submittedAt}}',
                    meta_user_id: '{{trigger.data.meta.submitterUserId}}',
                    meta_user_agent: '{{trigger.data.meta.submitterUserAgent}}',
                    meta_ip_hash: '{{trigger.data.meta.submitterIpHash}}',
                  },
                },
              },
            ],
          },
        ],
      })

      // WHEN: Nobody signs in and the form is submitted anonymously
      const before = Date.now()
      const response = await request.post('/api/forms/public-lead-capture/submissions', {
        data: { email: 'anonymous@example.com' },
      })
      expect(response.status()).toBe(201)
      const after = Date.now()

      // THEN: The ledger confirms the submission really was anonymous, and
      // still carries the non-identity submitter context
      const ledger = await getLatestSubmissionByFormName(executeQuery, 'public-lead-capture')
      expect(ledger.submitter_user_id ?? null).toBeNull()
      expect(ledger.user_agent).toBeTruthy()
      expect(ledger.submitter_ip_hash).toBeTruthy()
      expect(ledger.submitter_ip_hash).toMatch(/^[0-9a-f]{64}$/)

      // Reading the audit table needs a session (the records API answers
      // anonymous callers with 401). Sign in only NOW — the submission above
      // already fired the trigger anonymously, which is what is under test.
      await createAuthenticatedUser({
        email: 'meta-reader@example.com',
        password: 'SecurePass123!',
        name: 'Meta Reader',
      })

      await expect
        .poll(
          async () =>
            (await (await request.get('/api/tables/submission_meta_audit/records')).json()).records
              .length
        )
        .toBe(1)
      const auditRes = await request.get('/api/tables/submission_meta_audit/records')
      const audit = await auditRes.json()
      expect(audit.records).toHaveLength(1)
      const captured = audit.records[0].fields as Record<string, string | null>

      // AND: `submitterUserId` is blank — and specifically not an unresolved
      // `{{...}}` literal, which would also be "not a user id"
      const capturedUserId = captured.meta_user_id ?? ''
      expect(capturedUserId).toBe('')

      // AND: the three non-identity members are STILL populated with the
      // ledger's real values. This is the positive control: a `meta` object
      // that is absent altogether would blank every member, so an anonymous
      // submission must not be allowed to pass on emptiness alone.
      expect(captured.meta_user_agent).toBe(ledger.user_agent)
      expect(captured.meta_ip_hash).toBe(ledger.submitter_ip_hash)

      const submittedAtMs = Date.parse(captured.meta_submitted_at ?? '')
      expect(Number.isNaN(submittedAtMs)).toBe(false)
      expect(submittedAtMs).toBeGreaterThanOrEqual(before - 5000)
      expect(submittedAtMs).toBeLessThanOrEqual(after + 5000)

      expect(await countRunsByName(executeQuery, 'capture-anonymous-meta')).toBe(1)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-FORM-013: meta members interpolate at {{trigger.data.meta.<key>}} inside a composed action template and survive a step boundary',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: An automation that reads two `meta` members mid-string into a
      // code action's `inputData`, then writes the code action's result to a
      // record. This is the documented reachability contract — envelope keys
      // are exposed at `{{trigger.data.<key>}}` because
      // `buildAutomationContext` flattens every `TriggerData` key alongside
      // the body — exercised the way a real automation uses it (an email
      // subject or webhook body), not just as a whole-value substitution.
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'leads',
            fields: [{ id: 1, name: 'email', type: 'email' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 2,
            name: 'meta_summary',
            fields: [{ id: 1, name: 'line', type: 'long-text' }],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'summary-form',
            title: 'Summary Form',
            submitTo: { table: 'leads' },
            fields: [{ kind: 'table-field', column: 'email' }],
          },
        ],
        automations: [
          {
            name: 'summarise-meta',
            trigger: { type: 'form', form: 'summary-form' },
            actions: [
              {
                name: 'buildSummary',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: 'async function execute(context: CodeContext) { return { line: context.inputData.summary } }',
                  inputData: {
                    summary:
                      'ua={{trigger.data.meta.submitterUserAgent}}|hash={{trigger.data.meta.submitterIpHash}}',
                  },
                },
              },
              {
                name: 'persistSummary',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'meta_summary',
                  data: { line: '{{steps.buildSummary.result.line}}' },
                },
              },
            ],
          },
        ],
      })

      // WHEN: A submission fires the automation
      const response = await request.post('/api/forms/summary-form/submissions', {
        data: { email: 'summary@example.com' },
      })
      expect(response.status()).toBe(201)

      // THEN: The composed line carries BOTH interpolated meta members
      // verbatim, in position, exactly as the ledger recorded them
      const ledger = await getLatestSubmissionByFormName(executeQuery, 'summary-form')
      expect(ledger.user_agent).toBeTruthy()
      expect(ledger.submitter_ip_hash).toMatch(/^[0-9a-f]{64}$/)

      await expect
        .poll(
          async () =>
            (await (await request.get('/api/tables/meta_summary/records')).json()).records.length
        )
        .toBe(1)
      const summaryRes = await request.get('/api/tables/meta_summary/records')
      const summary = await summaryRes.json()
      expect(summary.records).toHaveLength(1)
      expect(summary.records[0].fields.line).toBe(
        `ua=${ledger.user_agent}|hash=${ledger.submitter_ip_hash}`
      )

      expect(await countRunsByName(executeQuery, 'summarise-meta')).toBe(1)
    }
  )

  // ── the submitter is the run's ACTOR (014 / 015) ─────────────────────────
  //
  // `submitFormProgram` threads `submitterUserId` into `triggerFormSubmissionAutomations` as
  // `userId`, which becomes `AutomationContext.userId` — the run's actor.
  //
  // The actor is NOT observable by reading a run row: `system.automation_runs`
  // has no actor column in either dialect, and no audit row or permission gate
  // reads it either. It is only observable through its EFFECTS. The clearest
  // one is `runAs: 'triggering-user'` on a `record` action (DEC-049), whose
  // `resolveRunAsActor` resolves to `automation.userId` when the trigger
  // carries a user and to the literal `SYSTEM_USER_ID` (`'system'`) otherwise
  // — and stamps that id into the target table's `created-by` column.
  //
  // Both specs configure auth so `created_by` is generated `TEXT NOT NULL`:
  // an actor that resolved to empty/null would violate the constraint and
  // lose the row, which the `rowCount` assertion catches rather than letting
  // an "empty equals empty" comparison pass.

  test(
    'APP-AUTOMATION-TRIGGER-FORM-014: an authenticated submitter becomes the run actor — a runAs=triggering-user record action stamps created-by with the submitter',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A form whose automation creates a ticket with
      // `runAs: 'triggering-user'`, on a table carrying a `created-by` column
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          { id: 1, name: 'leads', fields: [{ id: 1, name: 'email', type: 'email' }] },
          attributedTicketsTable,
        ],
        forms: [
          {
            id: 1,
            name: 'lead-capture',
            title: 'Lead Capture',
            submitTo: { table: 'leads' },
            fields: [{ kind: 'table-field', column: 'email' }],
          },
        ],
        automations: [
          {
            name: 'attribute-ticket',
            trigger: { type: 'form', form: 'lead-capture' },
            actions: [attributeTicketAction],
          },
        ],
      })

      const { user } = await createAuthenticatedUser({
        email: 'attributed-submitter@example.com',
        password: 'SecurePass123!',
        name: 'Attributed Submitter',
      })

      // WHEN: The signed-in user submits the form
      const response = await request.post('/api/forms/lead-capture/submissions', {
        data: { email: 'attributed-submitter@example.com' },
      })
      expect(response.status()).toBe(201)

      // THEN: The ledger confirms the submission really was authenticated —
      // the positive control that makes the attribution assertion below
      // meaningful rather than a comparison of two blanks
      const ledger = await getLatestSubmissionByFormName(executeQuery, 'lead-capture')
      expect(ledger.submitter_user_id).toBe(user.id)

      // AND: The automation ran exactly once off that submission
      await expect
        .poll(async () =>
          (await findAutomationRunsByName(executeQuery, 'attribute-ticket')).map((r) => r.status)
        )
        .toEqual(['completed'])

      // AND: The row the automation created is attributed to the SUBMITTER,
      // not to the durable system actor. This is the one observable effect of
      // the submitter reaching the engine as the run's actor.
      const ticket = await executeQuery(`SELECT created_by FROM lead_tickets WHERE title = $1`, [
        'attributed-submitter@example.com',
      ])
      expect(ticket.rowCount).toBe(1)
      expect(ticket.created_by).toBe(user.id)
      expect(ticket.created_by).not.toBe('system')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-FORM-015: an anonymous submitter leaves no actor — the same runAs=triggering-user action falls back to the system actor and still writes the row',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: The SAME `runAs: 'triggering-user'` automation on an app that
      // HAS auth configured — so a system-actor stamp proves the submitter was
      // anonymous, not that authorship was switched off
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          { id: 1, name: 'leads', fields: [{ id: 1, name: 'email', type: 'email' }] },
          attributedTicketsTable,
        ],
        forms: [
          {
            id: 1,
            name: 'public-lead-capture',
            title: 'Public Lead Capture',
            submitTo: { table: 'leads' },
            fields: [{ kind: 'table-field', column: 'email' }],
          },
        ],
        automations: [
          {
            name: 'attribute-ticket',
            trigger: { type: 'form', form: 'public-lead-capture' },
            actions: [attributeTicketAction],
          },
        ],
      })

      // WHEN: Nobody signs in and the form is submitted anonymously
      const response = await request.post('/api/forms/public-lead-capture/submissions', {
        data: { email: 'anonymous@example.com' },
      })
      expect(response.status()).toBe(201)

      // THEN: The ledger confirms the submission really was anonymous
      const ledger = await getLatestSubmissionByFormName(executeQuery, 'public-lead-capture')
      expect(ledger.submitter_user_id ?? null).toBeNull()

      // AND: The automation still ran
      await expect
        .poll(async () =>
          (await findAutomationRunsByName(executeQuery, 'attribute-ticket')).map((r) => r.status)
        )
        .toEqual(['completed'])

      // AND: The row was written (a user-less trigger must never fail a
      // `runAs: 'triggering-user'` action — it degrades to system authority),
      // and `created_by` is the durable system actor CONCRETELY. Asserting the
      // literal — not merely "falsy" or "not a user id" — is what stops this
      // from passing on emptiness: an actor that arrived as `''`, `null` or
      // `undefined` would violate the NOT-NULL column and lose the row.
      const ticket = await executeQuery(`SELECT created_by FROM lead_tickets WHERE title = $1`, [
        'anonymous@example.com',
      ])
      expect(ticket.rowCount).toBe(1)
      expect(ticket.created_by).toBe('system')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-FORM-016: a signed-in submitter is the run’s trigger.user, with id, role, email and name; an anonymous submission has none',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedMember,
      signOut,
    }) => {
      // GIVEN: A stored-only access-request form whose automation notes who asked
      await startServerWithSchema(ACCESS_REQUEST_APP)
      const { user: kofi } = await createAuthenticatedMember({
        email: 'kofi.mensah@example.com',
        name: 'Kofi Mensah',
      })

      // WHEN: Kofi, signed in as a member, asks for access
      const signedIn = await request.post('/api/forms/request-access/submissions', {
        data: { reason: 'Closing the September books with Inès' },
      })
      expect(signedIn.status(), await signedIn.text()).toBe(201)

      // THEN: The ledger holds him as the submitter — the positive control that
      // makes the comparison below one of two real values
      const ledger = await getLatestSubmissionByFormName(executeQuery, 'request-access')
      expect(ledger.submitter_user_id).toBe(kofi.id)

      // AND: The run read him whole from trigger.user: id, role, email and name
      await expect
        .poll(async () =>
          (await findAutomationRunsByName(executeQuery, 'note-access-request')).map((r) => r.status)
        )
        .toEqual(['completed'])
      const asked = await executeQuery(
        'SELECT reason, requester_id, requester_role, requester_email, requester_name FROM access_requests'
      )
      expect(asked.rows as readonly AccessRequestRow[]).toEqual([
        {
          reason: 'Closing the September books with Inès',
          requester_id: kofi.id,
          requester_role: 'member',
          requester_email: 'kofi.mensah@example.com',
          requester_name: 'Kofi Mensah',
        },
      ])

      // WHEN: A visitor who has not signed in asks too
      await signOut()
      const anonymous = await request.post('/api/forms/request-access/submissions', {
        data: { reason: 'I would like to see the invoices' },
      })
      expect(anonymous.status(), await anonymous.text()).toBe(201)

      // THEN: That run names nobody: every trigger.user member is empty
      await expect
        .poll(async () =>
          (await findAutomationRunsByName(executeQuery, 'note-access-request')).map((r) => r.status)
        )
        .toEqual(['completed', 'completed'])
      const visitor = await executeQuery(
        'SELECT requester_id, requester_role, requester_email, requester_name FROM access_requests WHERE reason = $1',
        ['I would like to see the invoices']
      )
      const row = visitor.rows[0] as AccessRequestRow
      expect(row.requester_id ?? '').toBe('')
      expect(row.requester_role ?? '').toBe('')
      expect(row.requester_email ?? '').toBe('')
      expect(row.requester_name ?? '').toBe('')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-TRIGGER-FORM-REGRESSION: user can complete full form trigger workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedUser,
      createAuthenticatedMember,
      signOut,
    }) => {
      test.setTimeout(120_000)

      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'messages',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              { id: 2, name: 'form_name', type: 'single-line-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
        forms: [
          {
            id: 1,
            name: 'contact',
            title: 'Contact Us',
            submitTo: { storeSubmission: true },
            fields: [{ kind: 'standalone', name: 'name', inputType: 'short-text' }],
          },
        ],
        automations: [
          {
            name: 'contact-handler',
            trigger: { type: 'form', form: 'contact' },
            actions: [
              {
                name: 'saveMsg',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'messages',
                  data: {
                    name: '{{trigger.data.name}}',
                    form_name: '{{trigger.data.form}}',
                  },
                },
              },
            ],
          },
        ],
      })

      await test.step('APP-AUTOMATION-TRIGGER-FORM-001: trigger references forms[].name', async () => {
        const res = await request.post('/api/forms/contact/submissions', {
          data: { name: 'Regression User' },
        })
        expect(res.status()).toBe(201)
        await expect
          .poll(
            async () =>
              (await (await request.get('/api/tables/messages/records')).json()).records.length
          )
          .toBeGreaterThanOrEqual(1)
        const msgRes = await request.get('/api/tables/messages/records')
        const msgs = await msgRes.json()
        expect(msgs.records.length).toBeGreaterThanOrEqual(1)
      })

      await test.step('APP-AUTOMATION-TRIGGER-FORM-002: unknown forms[].name rejected', async () => {
        // Covered in @spec test (validation runs at startup)
      })

      await test.step('APP-AUTOMATION-TRIGGER-FORM-003: trigger.data keyed by form-field name', async () => {
        const msgRes = await request.get('/api/tables/messages/records')
        const msgs = await msgRes.json()
        expect(msgs.records[0].fields.form_name).toBe('contact')
        expect(msgs.records[0].fields.name).toBe('Regression User')
      })

      await test.step('APP-AUTOMATION-TRIGGER-FORM-004: only matching form fires', async () => {
        // Covered in @spec test
      })

      await test.step('APP-AUTOMATION-TRIGGER-FORM-005: single-attachment file metadata', async () => {
        // Covered in @spec test
      })

      await test.step('APP-AUTOMATION-TRIGGER-FORM-006: multiple-attachments array', async () => {
        // Covered in @spec test
      })

      await test.step('APP-AUTOMATION-TRIGGER-FORM-007: file URLs accessible from trigger data', async () => {
        // Covered in @spec test
      })

      await test.step('APP-AUTOMATION-TRIGGER-FORM-008: linkedRecord populated for table-bound forms', async () => {
        // Covered in @spec test
      })

      await test.step('APP-AUTOMATION-TRIGGER-FORM-009: failure does not roll back writes', async () => {
        // Covered in @spec test
      })

      await test.step('APP-AUTOMATION-TRIGGER-FORM-010: a path-shaped value is rejected', async () => {
        // Covered in @spec test
      })

      // Final assertion: regression run produced one persisted automation run
      expect(await countRunsByName(executeQuery, 'contact-handler')).toBeGreaterThanOrEqual(1)

      // ── Story 2: APP-AUTOMATION-TRIGGER-FORM-REGRESSION-2
      {
        const readAuditRows = async (): Promise<
          readonly { readonly fields: Record<string, string | null> }[]
        > => {
          const res = await request.get('/api/tables/submission_meta_audit/records')
          const body = await res.json()
          return body.records
        }
        // A submission answers 201 before its form automations run (they are
        // forked in the background), so a step reading what a run wrote waits
        // for every run it caused to finish first.
        const waitForCompletedMetaRuns = async (count: number): Promise<void> => {
          await expect
            .poll(async () =>
              (await findAutomationRunsByName(executeQuery, 'capture-submitter-meta')).map(
                (r) => r.status
              )
            )
            .toEqual(Array.from({ length: count }, () => 'completed'))
        }

        await test.step('APP-AUTOMATION-TRIGGER-FORM-REGRESSION-2: submitter meta envelope holds across anonymous and authenticated submissions', async () => {
          await startServerWithSchema(
            {
              name: 'test-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                { id: 1, name: 'leads', fields: [{ id: 1, name: 'email', type: 'email' }] },
                {
                  id: 2,
                  name: 'submission_meta_audit',
                  fields: [
                    { id: 1, name: 'meta_submitted_at', type: 'single-line-text' },
                    { id: 2, name: 'meta_user_id', type: 'single-line-text' },
                    { id: 3, name: 'meta_user_agent', type: 'long-text' },
                    { id: 4, name: 'meta_ip_hash', type: 'single-line-text' },
                    { id: 5, name: 'summary_line', type: 'long-text' },
                  ],
                },
                {
                  id: 3,
                  name: 'lead_tickets',
                  fields: [
                    { id: 1, name: 'title', type: 'single-line-text' },
                    { id: 2, name: 'created_by', type: 'created-by' },
                  ],
                },
              ],
              forms: [
                {
                  id: 1,
                  name: 'lead-capture',
                  title: 'Lead Capture',
                  submitTo: { table: 'leads' },
                  fields: [{ kind: 'table-field', column: 'email' }],
                },
              ],
              automations: [
                {
                  name: 'capture-submitter-meta',
                  trigger: { type: 'form', form: 'lead-capture' },
                  actions: [
                    {
                      name: 'buildSummary',
                      type: 'code',
                      operator: 'runTypescript',
                      props: {
                        code: 'async function execute(context: CodeContext) { return { line: context.inputData.summary } }',
                        inputData: {
                          summary:
                            'ua={{trigger.data.meta.submitterUserAgent}}|hash={{trigger.data.meta.submitterIpHash}}',
                        },
                      },
                    },
                    {
                      name: 'auditMeta',
                      type: 'record',
                      operator: 'create',
                      props: {
                        table: 'submission_meta_audit',
                        data: {
                          meta_submitted_at: '{{trigger.data.meta.submittedAt}}',
                          meta_user_id: '{{trigger.data.meta.submitterUserId}}',
                          meta_user_agent: '{{trigger.data.meta.submitterUserAgent}}',
                          meta_ip_hash: '{{trigger.data.meta.submitterIpHash}}',
                          summary_line: '{{steps.buildSummary.result.line}}',
                        },
                      },
                    },
                    {
                      name: 'createTicket',
                      type: 'record',
                      operator: 'create',
                      props: {
                        table: 'lead_tickets',
                        data: { title: '{{trigger.data.email}}' },
                        runAs: 'triggering-user',
                      },
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
        })

        await test.step('APP-AUTOMATION-TRIGGER-FORM-012: anonymous submission leaves submitterUserId empty but keeps the rest', async () => {
          const before = Date.now()
          const res = await request.post('/api/forms/lead-capture/submissions', {
            data: { email: 'anonymous@example.com' },
          })
          expect(res.status()).toBe(201)
          const after = Date.now()

          const ledger = await getLatestSubmissionByFormName(executeQuery, 'lead-capture')
          expect(ledger.submitter_user_id ?? null).toBeNull()
          expect(ledger.user_agent).toBeTruthy()
          expect(ledger.submitter_ip_hash).toMatch(/^[0-9a-f]{64}$/)

          // The records API answers anonymous callers with 401, so read the
          // audit rows through a session created AFTER the anonymous
          // submission already fired the trigger.
          await createAuthenticatedUser({
            email: 'meta-reader@example.com',
            password: 'SecurePass123!',
            name: 'Meta Reader',
          })

          await waitForCompletedMetaRuns(1)
          const rows = await readAuditRows()
          expect(rows).toHaveLength(1)
          const captured = rows[0]!.fields
          expect(captured.meta_user_id ?? '').toBe('')
          expect(captured.meta_user_agent).toBe(ledger.user_agent)
          expect(captured.meta_ip_hash).toBe(ledger.submitter_ip_hash)
          const ms = Date.parse(captured.meta_submitted_at ?? '')
          expect(Number.isNaN(ms)).toBe(false)
          expect(ms).toBeGreaterThanOrEqual(before - 5000)
          expect(ms).toBeLessThanOrEqual(after + 5000)
        })

        await test.step('APP-AUTOMATION-TRIGGER-FORM-011: authenticated submission carries the submitter identity', async () => {
          const { user } = await createAuthenticatedUser({
            email: 'meta-submitter@example.com',
            password: 'SecurePass123!',
            name: 'Meta Submitter',
          })

          const res = await request.post('/api/forms/lead-capture/submissions', {
            data: { email: 'meta-submitter@example.com' },
          })
          expect(res.status()).toBe(201)

          const ledger = await getLatestSubmissionByFormName(executeQuery, 'lead-capture')
          expect(ledger.submitter_user_id).toBe(user.id)

          await waitForCompletedMetaRuns(2)
          const rows = await readAuditRows()
          expect(rows).toHaveLength(2)
          const authenticated = rows.find((r) => (r.fields.meta_user_id ?? '') !== '')
          expect(authenticated).toBeDefined()
          expect(authenticated!.fields.meta_user_id).toBe(user.id)
          expect(authenticated!.fields.meta_user_agent).toBe(ledger.user_agent)
          expect(authenticated!.fields.meta_ip_hash).toBe(ledger.submitter_ip_hash)
        })

        await test.step('APP-AUTOMATION-TRIGGER-FORM-013: meta members interpolate mid-string and survive a step boundary', async () => {
          const ledger = await getLatestSubmissionByFormName(executeQuery, 'lead-capture')
          const rows = await readAuditRows()
          const authenticated = rows.find((r) => (r.fields.meta_user_id ?? '') !== '')
          expect(authenticated!.fields.summary_line).toBe(
            `ua=${ledger.user_agent}|hash=${ledger.submitter_ip_hash}`
          )
        })

        await test.step('APP-AUTOMATION-TRIGGER-FORM-015: the anonymous submission left no actor — runAs=triggering-user fell back to the system actor', async () => {
          const ticket = await executeQuery(
            `SELECT created_by FROM lead_tickets WHERE title = $1`,
            ['anonymous@example.com']
          )
          expect(ticket.rowCount).toBe(1)
          expect(ticket.created_by).toBe('system')
        })

        await test.step('APP-AUTOMATION-TRIGGER-FORM-014: the authenticated submission became the actor — runAs=triggering-user stamped created-by with the submitter', async () => {
          // The latest ledger row is the authenticated submission from step 011.
          const ledger = await getLatestSubmissionByFormName(executeQuery, 'lead-capture')
          expect(ledger.submitter_user_id).toBeTruthy()

          const ticket = await executeQuery(
            `SELECT created_by FROM lead_tickets WHERE title = $1`,
            ['meta-submitter@example.com']
          )
          expect(ticket.rowCount).toBe(1)
          expect(ticket.created_by).toBe(ledger.submitter_user_id)
          expect(ticket.created_by).not.toBe('system')
        })

        expect(await countRunsByName(executeQuery, 'capture-submitter-meta')).toBe(2)
      }

      // ── Story 3: APP-AUTOMATION-TRIGGER-FORM-REGRESSION-3
      {
        await test.step('APP-AUTOMATION-TRIGGER-FORM-REGRESSION-3: an access request names who asked, by email and name, and an anonymous one names nobody', async () => {
          await signOut()
          await startServerWithSchema(ACCESS_REQUEST_APP, { freshDatabase: true })
        })

        await test.step('APP-AUTOMATION-TRIGGER-FORM-016: the signed-in submitter is trigger.user, whole', async () => {
          const { user: kofi } = await createAuthenticatedMember({
            email: 'kofi.mensah@example.com',
            name: 'Kofi Mensah',
          })
          const response = await request.post('/api/forms/request-access/submissions', {
            data: { reason: 'Closing the September books with Inès' },
          })
          expect(response.status()).toBe(201)
          await expect
            .poll(async () =>
              (await findAutomationRunsByName(executeQuery, 'note-access-request')).map(
                (r) => r.status
              )
            )
            .toEqual(['completed'])
          const asked = await executeQuery(
            'SELECT requester_id, requester_role, requester_email, requester_name FROM access_requests'
          )
          expect(asked.rows).toEqual([
            {
              requester_id: kofi.id,
              requester_role: 'member',
              requester_email: 'kofi.mensah@example.com',
              requester_name: 'Kofi Mensah',
            },
          ])
        })
      }

      // ── Story 4: the language a submission was made in
      {
        await test.step('APP-AUTOMATION-TRIGGER-FORM-017: trigger.data.meta.language is the declared locale of the language the submission was made in: its ?lang=, else the page it was posted from, else the default language', async () => {
          await signOut()
          await startServerWithSchema(WAITLIST_APP, { freshDatabase: true })
          const viaQuery = await request.post('/api/forms/waitlist/submissions?lang=fr', {
            data: { email: 'chloe.bernard@fr.example' },
          })
          const viaPage = await request.post('/api/forms/waitlist/submissions', {
            data: { email: 'yanis.roux@fr.example' },
            headers: { referer: 'http://localhost/fr/waitlist' },
          })
          const plain = await request.post('/api/forms/waitlist/submissions', {
            data: { email: 'oliver.hughes@uk.example' },
          })
          for (const response of [viaQuery, viaPage, plain]) expect(response.status()).toBe(201)
          const replies = async () =>
            (
              (await (await request.get('/api/tables/waitlist_replies/records')).json()) as {
                readonly records: readonly { readonly fields: Readonly<Record<string, unknown>> }[]
              }
            ).records.map(({ fields }) => [fields['email'], fields['language'] ?? ''])
          await expect.poll(async () => (await replies()).length).toBe(3)
          expect(new Map((await replies()) as [string, string][])).toEqual(
            new Map([
              ['chloe.bernard@fr.example', 'fr-FR'],
              ['yanis.roux@fr.example', 'fr-FR'],
              ['oliver.hughes@uk.example', 'en-GB'],
            ])
          )
        })
      }
    }
  )
})

// ── the language a submission was made in (017) ─────────────────────────────
//
// An anonymous waitlist entry has no account to read a language from, so its
// reply could only be sent in the app's default language. `meta.language` is
// the language the submission was made in, the same one its translatable
// answers are filed under, read as a person's saved language is: the declared
// locale of that language.

/** A bilingual waitlist whose automation notes the language of each entry. */
const WAITLIST_APP = {
  name: 'atelier-waitlist',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
    ],
  },
  tables: [
    {
      id: 1,
      name: 'waitlist',
      fields: [{ id: 1, name: 'email', type: 'email' }],
      permissions: { read: 'all', create: 'all' },
    },
    {
      id: 2,
      name: 'waitlist_replies',
      fields: [
        { id: 1, name: 'email', type: 'email' },
        { id: 2, name: 'language', type: 'single-line-text' },
      ],
      permissions: { read: 'all', create: 'all' },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'waitlist',
      title: 'Join the waitlist',
      submitTo: { table: 'waitlist' },
      fields: [{ kind: 'table-field', column: 'email' }],
    },
  ],
  pages: [
    {
      name: 'waitlist',
      path: '/waitlist',
      meta: { title: 'Waitlist', description: 'Join the waitlist' },
      components: [{ type: 'text', element: 'h1', content: 'Join the waitlist' }],
    },
  ],
  automations: [
    {
      name: 'reply-to-waitlist',
      trigger: { type: 'form', form: 'waitlist' },
      actions: [
        {
          name: 'noteReply',
          type: 'record',
          operator: 'create',
          props: {
            table: 'waitlist_replies',
            data: {
              email: '{{trigger.data.email}}',
              language: '{{trigger.data.meta.language}}',
            },
          },
        },
      ],
    },
  ],
} as const

test.describe('US-AUTOMATIONS-TRIGGERS-FORM: the language of a submission', () => {
  test(
    'APP-AUTOMATION-TRIGGER-FORM-017: trigger.data.meta.language is the declared locale of the language the submission was made in: its ?lang=, else the page it was posted from, else the default language',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a bilingual waitlist whose automation notes each entry's language
      await startServerWithSchema(WAITLIST_APP)

      // WHEN: three visitors join, none signed in: one through `?lang=fr`, one
      // from the French address of the page, one with neither
      const viaQuery = await request.post('/api/forms/waitlist/submissions?lang=fr', {
        data: { email: 'chloe.bernard@fr.example' },
      })
      const viaPage = await request.post('/api/forms/waitlist/submissions', {
        data: { email: 'yanis.roux@fr.example' },
        headers: { referer: 'http://localhost/fr/waitlist' },
      })
      const plain = await request.post('/api/forms/waitlist/submissions', {
        data: { email: 'oliver.hughes@uk.example' },
      })
      for (const response of [viaQuery, viaPage, plain]) expect(response.status()).toBe(201)

      // THEN: each reply is noted with the locale of the language its entry was
      // made in: French twice, the default English once
      const replies = async () =>
        (
          (await (await request.get('/api/tables/waitlist_replies/records')).json()) as {
            readonly records: readonly { readonly fields: Readonly<Record<string, unknown>> }[]
          }
        ).records.map(({ fields }) => [fields['email'], fields['language'] ?? ''])
      await expect.poll(async () => (await replies()).length).toBe(3)
      expect(new Map((await replies()) as [string, string][])).toEqual(
        new Map([
          ['chloe.bernard@fr.example', 'fr-FR'],
          ['yanis.roux@fr.example', 'fr-FR'],
          ['oliver.hughes@uk.example', 'en-GB'],
        ])
      )
      expect(await countRunsByName(executeQuery, 'reply-to-waitlist')).toBe(3)
    }
  )
})
