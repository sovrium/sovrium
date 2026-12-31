/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  formAdminDetailResponseSchema,
  formSubmissionDetailResponseSchema,
  formsListResponseSchema,
  formsSubmissionsListResponseSchema,
} from '@/domain/models/api/admin/forms'
import { test, expect } from '@/specs/fixtures'
import { MCP_AUTH, asApiKey } from '@/specs/fixtures/mcp'
import {
  bootAdmin,
  callJson,
  expectAdminOffered,
  expectHiddenAndRefusedForLesserRoles,
  expectIndistinguishableNotFound,
  mintLesserKeys,
  readAuditOf,
  rpcErrorOf,
  textOf,
} from './_helpers'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Form and Submission Reads over MCP
 *
 * Source: docs/user-stories/as-developer/ai/mcp/server-admin-parity.md
 * Decision: DEC-292
 *
 *   crm_admin_forms_list              → GET /api/admin/forms                                   (form.list.queried)
 *   crm_admin_form_read               → GET /api/admin/forms/:formName                         (form.detail.queried)
 *   crm_admin_form_submissions_list   → GET /api/admin/forms/:formName/submissions             (form.submission.list.queried)
 *   crm_admin_form_submission_read    → GET /api/admin/forms/:formName/submissions/:submissionId (form.submission.detail.queried, + form.submission.body.revealed on reveal)
 *   crm_admin_form_analytics          → GET /api/admin/forms/:formName/analytics               (form.analytics.queried)
 *   crm_admin_form_submissions_export → GET /api/admin/forms/:formName/submissions/export      (form.export.queried)
 *
 * Two reads are asserted against the route's own answer, byte for byte: the
 * analytics read, whose two bodies (aggregate or opt-out) are easiest to pin
 * whole, and the export, which answers CSV rather than a JSON wire schema.
 */

const FORM_TOOLS = [
  'crm_admin_forms_list',
  'crm_admin_form_read',
  'crm_admin_form_submissions_list',
  'crm_admin_form_submission_read',
  'crm_admin_form_analytics',
  'crm_admin_form_submissions_export',
] as const

/**
 * A contact form whose submissions land in `leads`, and an intake form that
 * opted out of analytics. `invoices` is the table every role sees — the
 * positive control for every absence below.
 */
const FORMS_APP = {
  name: 'crm',
  auth: MCP_AUTH,
  tables: [
    {
      name: 'invoices',
      // Every signed-in role reads the invoices, so each is offered their tools.
      permissions: { read: ['admin', 'member', 'viewer'] },
      fields: [{ id: 1, name: 'number', type: 'single-line-text', required: true }],
    },
    {
      name: 'leads',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text', required: true },
        { id: 2, name: 'email', type: 'email', required: true },
        { id: 3, name: 'message', type: 'long-text' },
      ],
    },
    {
      name: 'intakes',
      fields: [{ id: 1, name: 'symptoms', type: 'long-text', required: true }],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'contact-us',
      title: 'Contact Us',
      description: 'Tell us how we can help.',
      path: '/contact',
      submitTo: { table: 'leads' },
      fields: [
        { kind: 'table-field', column: 'name', label: 'Your name' },
        { kind: 'table-field', column: 'email', label: 'Work email' },
        { kind: 'table-field', column: 'message', label: 'Message' },
      ],
    },
    {
      id: 2,
      name: 'medical-intake',
      title: 'Medical Intake',
      path: '/intake',
      submitTo: { table: 'intakes' },
      analytics: { enabled: false },
      fields: [{ kind: 'table-field', column: 'symptoms', label: 'Symptoms' }],
    },
  ],
} as const

/** The three contact submissions, oldest first. */
const CONTACTS = [
  {
    name: 'Hartley and Sons',
    email: 'accounts@hartley.example',
    message: 'We would like a quote for 40 seats.',
  },
  {
    name: 'Mia Keller',
    email: 'mia@keller.example',
    message: 'Cheap watches, click here.',
  },
  {
    name: 'Oakfield Dental',
    email: 'office@oakfield.example',
    message: 'Can you migrate our patient reminders?',
  },
] as const

/**
 * Submit the three contacts through the public form, mark Mia Keller's as spam,
 * and answer the submission ids newest first.
 */
const seedSubmissions = async (
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn
): Promise<ReadonlyArray<string>> => {
  for (const contact of CONTACTS) {
    const response = await request.post('/api/forms/contact-us/submissions', { data: contact })
    expect(response.status()).toBe(201)
  }
  await executeQuery(
    `UPDATE system.form_submissions SET status = 'spam'
      WHERE form_name = 'contact-us' AND data->>'email' = 'mia@keller.example'`
  )
  const { rows } = await executeQuery(
    `SELECT id FROM system.form_submissions WHERE form_name = 'contact-us' ORDER BY submitted_at DESC`
  )
  return rows.map((row) => String(row.id))
}

test.describe('US-AI-MCP-SERVER-ADMIN-PARITY-FORMS: Form and submission reads', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-ADMINP-FORMS-001: an admin credential is offered the six form and submission read tools, each read-only',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: the CRM with two forms and MCP on
      await startServerWithSchema(FORMS_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })

      // WHEN: the admin credential lists its tools
      await mcpClient.connect('http', asApiKey(adminKey))
      const { tools } = await mcpClient.listTools()

      // THEN: the six form reads are offered, each read-only, non-destructive, idempotent
      expectAdminOffered(mcpClient, tools, FORM_TOOLS)
    }
  )

  test(
    'APP-AI-MCP-ADMINP-FORMS-002: the forms list answers every declared form in config order, in the forms list shape',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: two declared forms
      await startServerWithSchema(FORMS_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin lists the forms
      const forms = decodeOrThrow(formsListResponseSchema)(
        await callJson(mcpClient, 'crm_admin_forms_list')
      )

      // THEN: both, in the order the config declares them, with their titles and paths
      expect(forms.items.map((form) => [form.name, form.title, form.path])).toEqual([
        ['contact-us', 'Contact Us', '/contact'],
        ['medical-intake', 'Medical Intake', '/intake'],
      ])
    }
  )

  test(
    'APP-AI-MCP-ADMINP-FORMS-003: reading one form answers that form with its operator envelope, in the form detail shape',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: the contact form
      await startServerWithSchema(FORMS_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads it by name
      const form = decodeOrThrow(formAdminDetailResponseSchema)(
        await callJson(mcpClient, 'crm_admin_form_read', { formName: 'contact-us' })
      )

      // THEN: the contact form, carrying the operator envelope
      expect([form.name, form.title, form.path]).toEqual(['contact-us', 'Contact Us', '/contact'])
      expect(form._admin).toBeDefined()
    }
  )

  test(
    'APP-AI-MCP-ADMINP-FORMS-004: the submissions list answers one form submissions newest first, and narrows by status',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: three contact submissions, the middle one marked spam
      await startServerWithSchema(FORMS_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      const newestFirst = await seedSubmissions(page.request, executeQuery)
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin lists the contact form submissions
      const all = decodeOrThrow(formsSubmissionsListResponseSchema)(
        await callJson(mcpClient, 'crm_admin_form_submissions_list', { formName: 'contact-us' })
      )

      // THEN: all three, newest first, each without its body
      expect(all.items.map((item) => item.id)).toEqual([...newestFirst])
      expect(all.items.every((item) => item.body === undefined)).toBe(true)

      // WHEN: the admin narrows to spam
      const spam = decodeOrThrow(formsSubmissionsListResponseSchema)(
        await callJson(mcpClient, 'crm_admin_form_submissions_list', {
          formName: 'contact-us',
          status: 'spam',
        })
      )

      // THEN: only the submission marked spam
      expect(spam.items.map((item) => [item.id, item.status])).toEqual([[newestFirst[1], 'spam']])
    }
  )

  test(
    'APP-AI-MCP-ADMINP-FORMS-005: reading one submission answers it without its body, and asking to reveal the body is refused while body capture is off',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: three submissions on an instance that does not allow body capture
      await startServerWithSchema(FORMS_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminId, adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      const [oakfield] = await seedSubmissions(page.request, executeQuery)
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads the newest submission
      const detail = decodeOrThrow(formSubmissionDetailResponseSchema)(
        await callJson(mcpClient, 'crm_admin_form_submission_read', {
          formName: 'contact-us',
          submissionId: oakfield,
        })
      )

      // THEN: the submission, without its body
      expect([detail.id, detail.formName]).toEqual([oakfield, 'contact-us'])
      expect(detail.body).toBeUndefined()

      // WHEN: the admin asks for the body
      const revealed = await mcpClient.callToolRaw('crm_admin_form_submission_read', {
        formName: 'contact-us',
        submissionId: oakfield,
        reveal: true,
      })

      // THEN: refused for the reason the route gives, and the body is not in the refusal
      expect(rpcErrorOf(revealed)?.message).toContain('body-capture-disabled')
      expect(JSON.stringify(revealed)).not.toContain('patient reminders')

      // AND: no body-reveal event was written
      const audit = await readAuditOf(page.request, adminId)
      expect(audit.filter((entry) => entry.action === 'form.submission.body.revealed')).toEqual([])
    }
  )

  test(
    'APP-AI-MCP-ADMINP-FORMS-006: where body capture is allowed, revealing a submission answers its body and writes the critical reveal event',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: an instance that allows an admin to reveal submission bodies
      await startServerWithSchema(FORMS_APP, {
        env: { MCP_ENABLED: 'true', ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED: 'true' },
      })
      const { adminId, adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      const [oakfield] = await seedSubmissions(page.request, executeQuery)
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reveals the newest submission
      const detail = decodeOrThrow(formSubmissionDetailResponseSchema)(
        await callJson(mcpClient, 'crm_admin_form_submission_read', {
          formName: 'contact-us',
          submissionId: oakfield,
          reveal: true,
        })
      )

      // THEN: the body is answered
      expect(detail.body).toMatchObject({
        name: 'Oakfield Dental',
        message: 'Can you migrate our patient reminders?',
      })

      // AND: the read and the reveal are both recorded against the submission, over MCP
      const audit = await readAuditOf(page.request, adminId)
      expect(
        audit
          .filter((entry) => entry.resource.id === oakfield)
          .map((entry) => [entry.action, entry.transport])
          .sort()
      ).toEqual([
        ['form.submission.body.revealed', 'mcp'],
        ['form.submission.detail.queried', 'mcp'],
      ])
    }
  )

  test(
    'APP-AI-MCP-ADMINP-FORMS-007: the form analytics answer what the analytics endpoint answers, and an opted-out form answers that it opted out',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: three contact submissions, and an intake form that opted out of analytics
      await startServerWithSchema(FORMS_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await seedSubmissions(page.request, executeQuery)
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads the contact form analytics
      const contact = (await callJson(mcpClient, 'crm_admin_form_analytics', {
        formName: 'contact-us',
      })) as { readonly totalCount: number }

      // THEN: the three submissions are counted
      expect(contact.totalCount).toBe(3)

      // AND: the answer is the analytics endpoint body, key for key — one
      // registry entry serves both, so parity is the contract
      const fromRoute = await (
        await page.request.get('/api/admin/forms/contact-us/analytics')
      ).json()
      expect(contact).toEqual(fromRoute)

      // WHEN: the admin reads the intake form analytics
      const intake = await callJson(mcpClient, 'crm_admin_form_analytics', {
        formName: 'medical-intake',
      })

      // THEN: it says it opted out, and counts nothing
      expect(intake).toEqual({ disabled: true, reason: 'analytics-opted-out' })
    }
  )

  test(
    'APP-AI-MCP-ADMINP-FORMS-008: the submissions export answers the same CSV the export endpoint answers, one row per submission',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: three contact submissions
      await startServerWithSchema(FORMS_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await seedSubmissions(page.request, executeQuery)
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin exports the contact form submissions over MCP
      const csv = textOf(
        await mcpClient.callTool('crm_admin_form_submissions_export', { formName: 'contact-us' })
      )

      // THEN: a header and one line per submission, naming each submitter
      const lines = csv.trim().split(/\r?\n/)
      expect(lines).toHaveLength(1 + CONTACTS.length)
      for (const contact of CONTACTS) {
        expect(csv).toContain(contact.email)
      }

      // AND: it is the export endpoint CSV, byte for byte
      const fromRoute = await (
        await page.request.get('/api/admin/forms/contact-us/submissions/export')
      ).text()
      expect(csv).toBe(fromRoute)
    }
  )

  test(
    'APP-AI-MCP-ADMINP-FORMS-009: an unknown form, a malformed one, an unknown submission and a submission of another form get the same not-found error',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: real submissions exist, so "not found" is not an empty store
      await startServerWithSchema(FORMS_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminId, adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      const [oakfield] = await seedSubmissions(page.request, executeQuery)
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads a form no config declares, then a malformed name
      // THEN: both are the same not-found error
      expectIndistinguishableNotFound(
        await mcpClient.callToolRaw('crm_admin_form_read', { formName: 'job-application' }),
        await mcpClient.callToolRaw('crm_admin_form_read', { formName: "contact-us' OR '1'='1" })
      )

      // WHEN: the admin reads a submission id nobody has, then a real one through the other form
      const unknown = await mcpClient.callToolRaw('crm_admin_form_submission_read', {
        formName: 'contact-us',
        submissionId: 'ffffffff-ffff-4fff-bfff-ffffffffffff',
      })
      const crossForm = await mcpClient.callToolRaw('crm_admin_form_submission_read', {
        formName: 'medical-intake',
        submissionId: oakfield,
      })

      // THEN: a submission of another form is indistinguishable from one that does not exist
      expectIndistinguishableNotFound(unknown, crossForm)

      // AND: no form or submission detail event was written for any of them
      const audit = await readAuditOf(page.request, adminId)
      expect(
        audit.filter((entry) =>
          ['form.detail.queried', 'form.submission.detail.queried'].includes(entry.action)
        )
      ).toEqual([])
    }
  )

  test(
    'APP-AI-MCP-ADMINP-FORMS-010: member and viewer credentials are not offered the form reads and are refused by name without a submitter in the answer',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: three submissions, member and viewer keys, then the admin
      await startServerWithSchema(FORMS_APP, { env: { MCP_ENABLED: 'true' } })
      const keys = await mintLesserKeys({
        createAuthenticatedMember,
        createAuthenticatedViewer,
        createApiKey,
      })
      const { adminId } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      const [oakfield] = await seedSubmissions(page.request, executeQuery)

      // WHEN: each lesser credential lists its tools and calls every form read by name
      // THEN: none is offered, every call is refused, and no refusal names a submitter
      await expectHiddenAndRefusedForLesserRoles(mcpClient, keys, {
        calls: [
          ['crm_admin_forms_list', {}],
          ['crm_admin_form_read', { formName: 'contact-us' }],
          ['crm_admin_form_submissions_list', { formName: 'contact-us' }],
          ['crm_admin_form_submission_read', { formName: 'contact-us', submissionId: oakfield! }],
          ['crm_admin_form_analytics', { formName: 'contact-us' }],
          ['crm_admin_form_submissions_export', { formName: 'contact-us' }],
        ],
        positiveControl: 'crm_invoices_list',
        secrets: CONTACTS.map((contact) => contact.email),
      })

      // AND: no read was recorded
      expect(await readAuditOf(page.request, adminId)).toEqual([])
    }
  )

  test(
    'APP-AI-MCP-ADMINP-FORMS-011: each form read writes the event its endpoint writes, over MCP, naming the form or submission read',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: three submissions and the admin connected
      await startServerWithSchema(FORMS_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminId, adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      const [oakfield] = await seedSubmissions(page.request, executeQuery)
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin calls each of the six form reads once
      await mcpClient.callTool('crm_admin_forms_list', {})
      await mcpClient.callTool('crm_admin_form_read', { formName: 'contact-us' })
      await mcpClient.callTool('crm_admin_form_submissions_list', { formName: 'contact-us' })
      await mcpClient.callTool('crm_admin_form_submission_read', {
        formName: 'contact-us',
        submissionId: oakfield,
      })
      await mcpClient.callTool('crm_admin_form_analytics', { formName: 'contact-us' })
      await mcpClient.callTool('crm_admin_form_submissions_export', { formName: 'contact-us' })

      // THEN: six events, one per read, each the action and resource its endpoint
      // writes, every one stamped as an MCP read
      const audit = await readAuditOf(page.request, adminId)
      expect(audit.map((entry) => [entry.action, entry.resource.id]).sort()).toEqual([
        ['form.analytics.queried', 'contact-us'],
        ['form.detail.queried', 'contact-us'],
        ['form.export.queried', 'contact-us'],
        ['form.list.queried', 'crm'],
        ['form.submission.detail.queried', oakfield],
        ['form.submission.list.queried', 'contact-us'],
      ])
      expect(audit.every((entry) => entry.transport === 'mcp')).toBe(true)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-ADMINP-FORMS-REGRESSION: an admin triages contact form submissions over MCP while member and viewer credentials see none of it',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: three submissions, member and viewer keys, then the admin
      await startServerWithSchema(FORMS_APP, { env: { MCP_ENABLED: 'true' } })
      const keys = await mintLesserKeys({
        createAuthenticatedMember,
        createAuthenticatedViewer,
        createApiKey,
      })
      const { adminId, adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      const newestFirst = await seedSubmissions(page.request, executeQuery)
      const oakfield = newestFirst[0]!

      await test.step('APP-AI-MCP-ADMINP-FORMS-010: member and viewer credentials are not offered the form reads and are refused by name', async () => {
        await expectHiddenAndRefusedForLesserRoles(mcpClient, keys, {
          calls: [
            ['crm_admin_form_submissions_list', { formName: 'contact-us' }],
            ['crm_admin_form_submissions_export', { formName: 'contact-us' }],
          ],
          positiveControl: 'crm_invoices_list',
          secrets: CONTACTS.map((contact) => contact.email),
        })
        expect(await readAuditOf(page.request, adminId)).toEqual([])
      })

      await mcpClient.connect('http', asApiKey(adminKey))

      await test.step('APP-AI-MCP-ADMINP-FORMS-001: an admin credential is offered the six form and submission read tools', async () => {
        const { tools } = await mcpClient.listTools()
        expectAdminOffered(mcpClient, tools, FORM_TOOLS)
      })

      await test.step('APP-AI-MCP-ADMINP-FORMS-002: the forms list answers every declared form in config order', async () => {
        const forms = decodeOrThrow(formsListResponseSchema)(
          await callJson(mcpClient, 'crm_admin_forms_list')
        )
        expect(forms.items.map((form) => form.name)).toEqual(['contact-us', 'medical-intake'])
      })

      await test.step('APP-AI-MCP-ADMINP-FORMS-003: reading one form answers that form with its operator envelope', async () => {
        const form = decodeOrThrow(formAdminDetailResponseSchema)(
          await callJson(mcpClient, 'crm_admin_form_read', { formName: 'contact-us' })
        )
        expect(form.title).toBe('Contact Us')
      })

      await test.step('APP-AI-MCP-ADMINP-FORMS-004: the submissions list answers newest first and narrows by status', async () => {
        const spam = decodeOrThrow(formsSubmissionsListResponseSchema)(
          await callJson(mcpClient, 'crm_admin_form_submissions_list', {
            formName: 'contact-us',
            status: 'spam',
          })
        )
        expect(spam.items.map((item) => item.id)).toEqual([newestFirst[1]])
      })

      await test.step('APP-AI-MCP-ADMINP-FORMS-005: reading one submission answers it without its body, and a reveal is refused while capture is off', async () => {
        const detail = decodeOrThrow(formSubmissionDetailResponseSchema)(
          await callJson(mcpClient, 'crm_admin_form_submission_read', {
            formName: 'contact-us',
            submissionId: oakfield,
          })
        )
        expect(detail.body).toBeUndefined()
        const revealed = await mcpClient.callToolRaw('crm_admin_form_submission_read', {
          formName: 'contact-us',
          submissionId: oakfield,
          reveal: true,
        })
        expect(rpcErrorOf(revealed)?.message).toContain('body-capture-disabled')
      })

      await test.step('APP-AI-MCP-ADMINP-FORMS-007: the form analytics answer what the analytics endpoint answers', async () => {
        const contact = await callJson(mcpClient, 'crm_admin_form_analytics', {
          formName: 'contact-us',
        })
        expect(contact).toMatchObject({ totalCount: 3 })
        expect(
          await callJson(mcpClient, 'crm_admin_form_analytics', { formName: 'medical-intake' })
        ).toEqual({ disabled: true, reason: 'analytics-opted-out' })
      })

      await test.step('APP-AI-MCP-ADMINP-FORMS-008: the submissions export answers one CSV row per submission', async () => {
        const csv = textOf(
          await mcpClient.callTool('crm_admin_form_submissions_export', { formName: 'contact-us' })
        )
        expect(csv.trim().split(/\r?\n/)).toHaveLength(1 + CONTACTS.length)
      })

      await test.step('APP-AI-MCP-ADMINP-FORMS-009: a submission of another form gets the same not-found error as an unknown one', async () => {
        expectIndistinguishableNotFound(
          await mcpClient.callToolRaw('crm_admin_form_submission_read', {
            formName: 'contact-us',
            submissionId: 'ffffffff-ffff-4fff-bfff-ffffffffffff',
          }),
          await mcpClient.callToolRaw('crm_admin_form_submission_read', {
            formName: 'medical-intake',
            submissionId: oakfield,
          })
        )
      })

      await test.step('APP-AI-MCP-ADMINP-FORMS-011: each form read writes the event its endpoint writes, over MCP', async () => {
        const audit = await readAuditOf(page.request, adminId)
        expect([...new Set(audit.map((entry) => entry.action))].sort()).toEqual([
          'form.analytics.queried',
          'form.detail.queried',
          'form.export.queried',
          'form.list.queried',
          'form.submission.detail.queried',
          'form.submission.list.queried',
        ])
        expect(audit.every((entry) => entry.transport === 'mcp')).toBe(true)
      })

      await test.step('APP-AI-MCP-ADMINP-FORMS-006: where body capture is allowed, revealing a submission answers its body and writes the reveal event', async () => {
        await startServerWithSchema(FORMS_APP, {
          env: { MCP_ENABLED: 'true', ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED: 'true' },
          freshDatabase: true,
        })
        const revealer = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
        const [newest] = await seedSubmissions(page.request, executeQuery)
        await mcpClient.connect('http', asApiKey(revealer.adminKey))
        const detail = decodeOrThrow(formSubmissionDetailResponseSchema)(
          await callJson(mcpClient, 'crm_admin_form_submission_read', {
            formName: 'contact-us',
            submissionId: newest,
            reveal: true,
          })
        )
        expect(detail.body).toMatchObject({ name: 'Oakfield Dental' })
        const audit = await readAuditOf(page.request, revealer.adminId)
        expect(audit.map((entry) => entry.action)).toContain('form.submission.body.revealed')
      })
    }
  )
})
