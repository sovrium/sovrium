/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { MCP_AUTH, asApiKey } from '@/specs/fixtures/mcp'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Manual Automations as MCP Tools
 *
 * Source: docs/user-stories/as-developer/ai/mcp/server-automations.md
 *
 * An AI connected to a user account may start, through its MCP tool, every
 * manual automation that account may start through the trigger route, with no
 * AI-specific key (DEC-1741): offered exactly when the route would admit the
 * caller, never for a self-firing trigger, always flagged destructive. A
 * config still carrying the removed `aiAccess` key is refused.
 */

/** The owners of the listed tasks, read from an MCP automation tool result. */
const ownersInToolResult = (result: {
  readonly content: ReadonlyArray<{ readonly type: string; readonly text?: string }>
}): { readonly owners: readonly unknown[]; readonly text: string } => {
  const text = result.content
    .filter((c) => c.type === 'text')
    .map((c) => c.text ?? '')
    .join('')
  const body = JSON.parse(text) as {
    readonly output?: { readonly records?: ReadonlyArray<{ readonly owner?: unknown }> }
  }
  return { owners: (body.output?.records ?? []).map((record) => record.owner), text }
}

/** A one-step action chain that records `key` in the run state. */
const stateStep = (key: string) => [
  { name: 'mark', type: 'state' as const, operator: 'set' as const, props: { key, value: 'true' } },
]

test.describe('US-AI-MCP-SERVER-AUTOMATIONS: Expose manual-trigger automations as single-invocation MCP tools', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-AUTOMATIONS-001: with no AI-specific key, a manual automation an admin may start appears in the admin tools/list',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: A manual-trigger automation, and no AI-specific key anywhere in the config
      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          automations: [
            {
              name: 'send-quarterly-report',
              trigger: { type: 'manual' },
              actions: [
                {
                  name: 'log_dispatched',
                  type: 'state',
                  operator: 'set',
                  props: { key: 'last_q_report', value: 'dispatched' },
                },
              ],
            },
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(key.key))

      // WHEN: tools/list is fetched
      const { tools } = await mcpClient.listTools()

      // THEN: The automation appears as `crm_automation_send-quarterly-report`
      expect(mcpClient.findTool(tools, 'crm_automation_send-quarterly-report')).toBeDefined()
    }
  )

  test(
    'APP-AI-MCP-AUTOMATIONS-002: a disabled automation is not in tools/list, and a call by its name answers Tool not found',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: Two manual automations, one of them disabled
      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          automations: [
            {
              name: 'archive-old-leads',
              enabled: false,
              trigger: { type: 'manual' },
              actions: [
                {
                  name: 'mark_archived',
                  type: 'state',
                  operator: 'set',
                  props: { key: 'leads_archived', value: 'true' },
                },
              ],
            },
            {
              name: 'refresh-pipeline',
              trigger: { type: 'manual' },
              actions: [
                {
                  name: 'mark_refreshed',
                  type: 'state',
                  operator: 'set',
                  props: { key: 'pipeline_refreshed', value: 'true' },
                },
              ],
            },
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(key.key))

      // WHEN: tools/list is fetched, then the disabled automation is called by name
      const { tools } = await mcpClient.listTools()
      const called = await mcpClient.callToolRaw('crm_automation_archive-old-leads', {})

      // THEN (control): the enabled automation is offered
      expect(mcpClient.findTool(tools, 'crm_automation_refresh-pipeline')).toBeDefined()

      // AND: the disabled one is absent, and its call is answered as an unknown tool
      expect(mcpClient.findTool(tools, 'crm_automation_archive-old-leads')).toBeUndefined()
      expect(mcpClient.expectJsonRpcError(called, -32_601).error.message).toBe(
        'Tool not found: crm_automation_archive-old-leads'
      )
    }
  )

  // The key is gone from the schema; a config that still carries it is a
  // config written for an older release. Written as a non-literal object so
  // the excess key survives the key's removal from the config type.
  const legacyManualAutomation = {
    name: 'send-quarterly-report',
    trigger: { type: 'manual' },
    actions: [
      {
        name: 'log_dispatched',
        type: 'state',
        operator: 'set',
        props: { key: 'last_q_report', value: 'dispatched' },
      },
    ],
    aiAccess: { description: 'Send the quarterly business report.' },
  } as const

  const legacyCronAutomation = {
    name: 'nightly-cleanup',
    trigger: { type: 'cron', expression: '0 3 * * *' },
    actions: [
      {
        name: 'cleanup',
        type: 'state',
        operator: 'set',
        props: { key: 'cleaned', value: 'true' },
      },
    ],
    aiAccess: true,
  } as const

  test(
    'APP-AI-MCP-AUTOMATIONS-003: a config declaring aiAccess on an automation, whatever its trigger, is refused naming aiAccess as removed',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a manual automation that still declares aiAccess
      // WHEN: the app boots
      // THEN: it is refused, the message naming the key as removed
      await expect(
        startServerWithSchema({ name: 'crm', automations: [legacyManualAutomation] })
      ).rejects.toThrow(/aiAccess[\s\S]*removed|removed[\s\S]*aiAccess/i)

      // AND: a cron automation that declares it is refused the same way
      await expect(
        startServerWithSchema({ name: 'crm', automations: [legacyCronAutomation] })
      ).rejects.toThrow(/aiAccess[\s\S]*removed|removed[\s\S]*aiAccess/i)
    }
  )

  test(
    'APP-AI-MCP-AUTOMATIONS-004: a record, cron or webhook automation is never in tools/list, an admin included, and its would-be name answers Tool not found',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: a CRM with a manual automation beside a record, a cron and a webhook one
      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          tables: [{ id: 1, name: 'contacts', fields: [{ id: 1, name: 'email', type: 'email' }] }],
          automations: [
            {
              name: 'export-contacts',
              trigger: { type: 'manual' },
              actions: stateStep('exported'),
            },
            {
              name: 'on-contact-created',
              trigger: { type: 'record', table: 'contacts', events: ['create'] },
              actions: stateStep('new_contact'),
            },
            {
              name: 'nightly-cleanup',
              trigger: { type: 'cron', expression: '0 3 * * *' },
              actions: stateStep('cleaned'),
            },
            {
              name: 'inbound-webhook',
              trigger: { type: 'webhook', method: 'POST' },
              actions: stateStep('webhook_received'),
            },
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(key.key))

      // WHEN: the admin's client lists its tools
      const listed = (await mcpClient.listTools()).tools
        .map((tool) => tool.name)
        .filter((name) => name.startsWith('crm_automation_'))

      // THEN: only the manual automation is a tool (control: it is offered)
      expect(listed).toEqual(['crm_automation_export-contacts'])

      // AND: calling each self-firing automation by its would-be name answers an unknown tool
      for (const name of ['on-contact-created', 'nightly-cleanup', 'inbound-webhook']) {
        const answer = await mcpClient.callToolRaw(`crm_automation_${name}`, {})
        expect(mcpClient.expectJsonRpcError(answer, -32_601).error.message).toBe(
          `Tool not found: crm_automation_${name}`
        )
      }
    }
  )

  test(
    'APP-AI-MCP-AUTOMATIONS-006: tools/call runs the action chain and returns the engine output',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: A manual automation that returns a known last-action output
      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          automations: [
            {
              name: 'compute-summary',
              trigger: { type: 'manual' },
              actions: [
                {
                  name: 'log_summary',
                  type: 'state',
                  operator: 'set',
                  props: { key: 'computed_value', value: '42' },
                },
              ],
            },
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(key.key))

      // WHEN: An MCP client invokes the automation
      const result = await mcpClient.callTool('crm_automation_compute-summary', {})

      // THEN: The call succeeds and the response references the engine outcome
      expect(result.isError).not.toBe(true)
      const text = result.content
        .filter((c) => c.type === 'text')
        .map((c) => c.text)
        .join('')
      // Per DEC-021 the engine returns the last-action output; we assert success
      expect(text.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-AI-MCP-AUTOMATIONS-007: a manual automation tool is served readOnlyHint false and destructiveHint true whatever its actions, described by the automation description',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: two manual automations whose only step changes nothing outside
      // the run, one with a description and one without
      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          automations: [
            {
              name: 'send-invoice-email',
              description: 'Email the customer their latest invoice.',
              trigger: { type: 'manual' },
              actions: [
                {
                  name: 'log_invoice',
                  type: 'state',
                  operator: 'set',
                  props: { key: 'last_invoice', value: 'sent' },
                },
              ],
            },
            {
              name: 'count-open-deals',
              trigger: { type: 'manual' },
              actions: [
                {
                  name: 'log_count',
                  type: 'state',
                  operator: 'set',
                  props: { key: 'open_deals_counted', value: 'true' },
                },
              ],
            },
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(key.key))

      // WHEN: tools/list is fetched
      const { tools } = await mcpClient.listTools()
      const described = mcpClient.findTool(tools, 'crm_automation_send-invoice-email')
      const plain = mcpClient.findTool(tools, 'crm_automation_count-open-deals')

      // THEN: both are served as changing and destructive, whatever their steps
      for (const tool of [described, plain]) {
        expect(tool?.annotations?.readOnlyHint).toBe(false)
        expect(tool?.annotations?.destructiveHint).toBe(true)
      }

      // AND: the described one carries the automation's own description
      expect(described?.description).toContain('Email the customer their latest invoice.')
      // AND: the other one still gets a description of its own (the engine's)
      expect(plain?.description ?? '').not.toBe('')
    }
  )

  test(
    'APP-AI-MCP-AUTOMATIONS-008: trigger.requiredRole admin restricts callable role to admin',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: A manual automation with requiredRole: admin and a member-token
      await startServerWithSchema(
        {
          name: 'crm',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            apiKeys: true,
            // 'admin' and 'member' are built-in role names; no `roles`
            // array required — RolesConfigSchema rejects redeclaration.
          },
          automations: [
            {
              name: 'admin-only-task',
              trigger: { type: 'manual', requiredRole: 'admin' },
              actions: [
                {
                  name: 'log_admin_task',
                  type: 'state',
                  operator: 'set',
                  props: { key: 'admin_task_ran', value: 'true' },
                },
              ],
            },
          ],
        },
        {
          env: {
            MCP_ENABLED: 'true',
            // No strategy to select: /mcp reads the header a request carries,
            // and the key below rides on x-api-key.
          },
        }
      )
      await createAuthenticatedMember()
      const memberKey = await createApiKey({ name: 'mcp-member' })

      // WHEN: A member-role client calls the admin-only automation
      await mcpClient.connect('http', asApiKey(memberKey.key))
      const response = await mcpClient.callToolRaw('crm_automation_admin-only-task', {})

      // THEN: The call is refused (its exact answer, the one an unknown tool
      // gets, is pinned by APP-AI-MCP-AUTOMATIONS-013)
      expect('error' in response).toBe(true)

      // AND (control): an admin's client runs the same automation
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(adminKey.key))
      const admitted = await mcpClient.callTool('crm_automation_admin-only-task', {})
      expect(admitted.isError).not.toBe(true)
    }
  )

  // The records API answers a caller who may not start an automation exactly
  // as one naming an automation that does not exist: 404 `Automation not
  // found`. A tool call must answer the same way, and never name the role the
  // automation requires: that tells the caller it exists and who may run it.
  test(
    'APP-AI-MCP-AUTOMATIONS-013: a member calling an automation only an admin may start is answered exactly as for a tool the server does not have, naming no role, as the trigger route answers 404, and nothing runs',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      request,
      startServerWithSchema,
      mcpClient,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: a manual automation only an admin may start, and Marc, a member
      // signed in with his own key
      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          automations: [
            {
              name: 'close-the-quarter',
              trigger: { type: 'manual', requiredRole: 'admin' },
              actions: [
                {
                  name: 'mark_quarter_closed',
                  type: 'state',
                  operator: 'set',
                  props: { key: 'quarter_closed', value: 'true' },
                },
              ],
            },
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedMember({ email: 'marc@crm.example' })
      const memberKey = await createApiKey({ name: 'mcp-marc' })

      // AND: the trigger route answers Marc 404, as for an automation that does not exist
      const rest = await request.post('/api/automations/close-the-quarter/trigger', { data: {} })
      const restUnknown = await request.post('/api/automations/no-such-automation/trigger', {
        data: {},
      })
      expect(rest.status()).toBe(404)
      expect(await rest.json()).toEqual(await restUnknown.json())

      // WHEN: Marc calls the automation's tool, then a tool the server does not have
      await mcpClient.connect('http', asApiKey(memberKey.key))
      const refused = await mcpClient.callToolRaw('crm_automation_close-the-quarter', {})
      const unknown = await mcpClient.callToolRaw('crm_automation_no-such-automation', {})

      // THEN: the automation is answered as a tool the server does not have
      expect(mcpClient.expectJsonRpcError(refused, -32_601).error.message).toBe(
        'Tool not found: crm_automation_close-the-quarter'
      )
      expect(mcpClient.expectJsonRpcError(unknown, -32_601).error.message).toBe(
        'Tool not found: crm_automation_no-such-automation'
      )

      // AND: the answer names no role
      expect(JSON.stringify(refused)).not.toMatch(/admin|requires|role/i)

      // AND: nothing ran
      const runs = await executeQuery('SELECT COUNT(*)::int AS count FROM system.automation_runs')
      expect(runs.rows[0]?.count).toBe(0)

      // AND (control): an admin's client is offered the very tool Marc was refused
      await createAuthenticatedAdmin({ email: 'ines@crm.example' })
      const adminKey = await createApiKey({ name: 'mcp-ines' })
      await mcpClient.connect('http', asApiKey(adminKey.key))
      const { tools } = await mcpClient.listTools()
      expect(mcpClient.findTool(tools, 'crm_automation_close-the-quarter')).toBeDefined()
    }
  )

  // The list is a promise about the call: both are judged by the trigger's own
  // `requiredRole`, so a member's tools/list offers no automation the call
  // would refuse, and a viewer's list names every one the call would run.
  const opsDeskSchema = {
    name: 'ops',
    auth: MCP_AUTH,
    automations: [
      {
        name: 'rotate-signing-keys',
        trigger: { type: 'manual' as const, requiredRole: 'admin' },
        actions: [
          {
            name: 'mark_rotation',
            type: 'state' as const,
            operator: 'set' as const,
            props: { key: 'keys_rotated', value: 'true' },
          },
        ],
      },
      {
        name: 'file-weekly-report',
        trigger: { type: 'manual' as const, requiredRole: 'member' },
        actions: [
          {
            name: 'mark_report',
            type: 'state' as const,
            operator: 'set' as const,
            props: { key: 'report_filed', value: 'true' },
          },
        ],
      },
      {
        name: 'check-service-status',
        trigger: { type: 'manual' as const, requiredRole: 'viewer' },
        actions: [
          {
            name: 'mark_status_check',
            type: 'state' as const,
            operator: 'set' as const,
            props: { key: 'status_checked', value: 'true' },
          },
        ],
      },
    ],
  }

  const OPS_AUTOMATION_TOOLS = [
    'ops_automation_rotate-signing-keys',
    'ops_automation_file-weekly-report',
    'ops_automation_check-service-status',
  ] as const

  test(
    'APP-AI-MCP-AUTOMATIONS-009: tools/list offers a role exactly the automations that role may call',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      createApiKey,
    }) => {
      // GIVEN: an ops desk whose automations require admin, member and viewer
      // in turn, and a member and a viewer each holding an API key
      await startServerWithSchema(opsDeskSchema, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedMember({ email: 'member@ops.example.com' })
      const memberKey = await createApiKey({ name: 'mcp-member' })
      await createAuthenticatedViewer({ email: 'viewer@ops.example.com' })
      const viewerKey = await createApiKey({ name: 'mcp-viewer' })

      for (const [role, key] of [
        ['member', memberKey.key],
        ['viewer', viewerKey.key],
      ] as const) {
        // WHEN: the client lists its tools, then calls every automation by name
        await mcpClient.connect('http', asApiKey(key))
        const listed = (await mcpClient.listTools()).tools
          .map((tool) => tool.name)
          .filter((name) => name.startsWith('ops_automation_'))
        const callable: string[] = []
        for (const name of OPS_AUTOMATION_TOOLS) {
          const response = await mcpClient.callToolRaw(name, {})
          if (!('error' in response)) callable.push(name)
        }

        // THEN (control): the role may call at least one automation and not all of them
        expect(callable.length, `${role} calls some automation`).toBeGreaterThan(0)
        expect(callable.length, `${role} is refused some automation`).toBeLessThan(
          OPS_AUTOMATION_TOOLS.length
        )

        // AND: the list offers exactly the automations the call runs
        // Soft, so one run reports both roles.
        expect.soft([...listed].sort(), `${role}: listed = callable`).toEqual([...callable].sort())
      }
    }
  )

  test(
    'APP-AI-MCP-AUTOMATIONS-010: tools/list does not offer a paused automation, and offers it again once resumed',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      request,
      startServerWithSchema,
      mcpClient,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createApiKey,
      signIn,
    }) => {
      // GIVEN: the ops desk with a second automation a member may run, and an
      // operator who pauses the weekly report
      await startServerWithSchema(
        {
          ...opsDeskSchema,
          automations: [
            ...opsDeskSchema.automations,
            {
              name: 'post-standup-notes',
              trigger: { type: 'manual' as const, requiredRole: 'member' },
              actions: [
                {
                  name: 'mark_standup',
                  type: 'state' as const,
                  operator: 'set' as const,
                  props: { key: 'standup_posted', value: 'true' },
                },
              ],
            },
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      const operator = { email: 'operator@ops.example.com', password: 'OperatorPass123!' }
      await createAuthenticatedAdmin(operator)
      const paused = await request.post('/api/admin/automations/file-weekly-report/pause')
      expect(paused.status()).toBe(200)

      // AND: a member holding an API key
      await createAuthenticatedMember({ email: 'member@ops.example.com' })
      const memberKey = await createApiKey({ name: 'mcp-member' })
      await mcpClient.connect('http', asApiKey(memberKey.key))
      const offered = async (): Promise<readonly string[]> =>
        (await mcpClient.listTools()).tools
          .map((tool) => tool.name)
          .filter((name) => name.startsWith('ops_automation_'))
          .sort()

      // WHEN: the member lists its tools
      // THEN: the paused report is not offered; the stand-up notes still are (control)
      expect(await offered()).toEqual(['ops_automation_post-standup-notes'])

      // AND: calling the paused report by name is refused, as the list implies
      const refused = await mcpClient.callToolRaw('ops_automation_file-weekly-report', {})
      expect('error' in refused).toBe(true)

      // WHEN: the operator resumes it
      await signIn(operator)
      const resumed = await request.post('/api/admin/automations/file-weekly-report/resume')
      expect(resumed.status()).toBe(200)

      // THEN: the member is offered it again
      expect(await offered()).toEqual([
        'ops_automation_file-weekly-report',
        'ops_automation_post-standup-notes',
      ])
    }
  )

  // A paused automation is answered 404 `Automation not found` by the trigger route, to everyone,
  // exactly as an unknown name. The tool answers the same way: one answer for a paused
  // automation, one the caller may not run, and one that does not exist (DEC-1714).
  test(
    'APP-AI-MCP-AUTOMATIONS-014: a paused automation is answered exactly as a tool the server does not have, to a caller who may run it and to one who may not, as the trigger route answers 404',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      request,
      startServerWithSchema,
      mcpClient,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createApiKey,
    }) => {
      // GIVEN: the ops desk, an operator who pauses the key rotation (admin
      // only) and the weekly report (members may run it)
      await startServerWithSchema(opsDeskSchema, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin({ email: 'operator@ops.example.com' })
      const adminKey = await createApiKey({ name: 'mcp-operator' })
      for (const name of ['rotate-signing-keys', 'file-weekly-report']) {
        expect((await request.post(`/api/admin/automations/${name}/pause`)).status()).toBe(200)
      }

      // AND: Marc, a member with his own key
      await createAuthenticatedMember({ email: 'marc@ops.example.com' })
      const memberKey = await createApiKey({ name: 'mcp-marc' })

      // AND (control): the trigger route answers Marc the paused report as an unknown name
      const restPaused = await request.post('/api/automations/file-weekly-report/trigger', {
        data: {},
      })
      const restUnknown = await request.post('/api/automations/no-such-automation/trigger', {
        data: {},
      })
      expect(restPaused.status()).toBe(404)
      expect(await restPaused.json()).toEqual(await restUnknown.json())

      // WHEN: Marc calls the paused report, the paused rotation, and a name the server does not have
      await mcpClient.connect('http', asApiKey(memberKey.key))
      const answers = {
        paused: await mcpClient.callToolRaw('ops_automation_file-weekly-report', {}),
        pausedAndRefused: await mcpClient.callToolRaw('ops_automation_rotate-signing-keys', {}),
        unknown: await mcpClient.callToolRaw('ops_automation_no-such-automation', {}),
      }

      // THEN: each is answered as a tool the server does not have, word for word apart from the name
      expect(mcpClient.expectJsonRpcError(answers.paused, -32_601).error.message).toBe(
        'Tool not found: ops_automation_file-weekly-report'
      )
      expect(mcpClient.expectJsonRpcError(answers.pausedAndRefused, -32_601).error.message).toBe(
        'Tool not found: ops_automation_rotate-signing-keys'
      )
      expect(mcpClient.expectJsonRpcError(answers.unknown, -32_601).error.message).toBe(
        'Tool not found: ops_automation_no-such-automation'
      )

      // AND: the admin calling the paused rotation gets the same answer, while
      // (control) the admin is offered the status check nobody paused
      await mcpClient.connect('http', asApiKey(adminKey.key))
      expect(
        mcpClient.findTool(
          (await mcpClient.listTools()).tools,
          'ops_automation_check-service-status'
        )
      ).toBeDefined()
      const adminPaused = await mcpClient.callToolRaw('ops_automation_rotate-signing-keys', {})
      expect(mcpClient.expectJsonRpcError(adminPaused, -32_601).error.message).toBe(
        'Tool not found: ops_automation_rotate-signing-keys'
      )

      // AND: nothing ran
      const runs = await executeQuery('SELECT COUNT(*)::int AS count FROM system.automation_runs')
      expect(runs.rows[0]?.count).toBe(0)
    }
  )

  // A run started over MCP answers the caller with the run's last output, the
  // way the HTTP trigger response does — so it masks a person's address the
  // same way: a caller who is not an admin-equivalent reads each person a
  // record step expanded with the address masked, the run itself and its
  // templates keep the full address, and an admin reads it whole.
  const planningDeskSchema = {
    name: 'planning',
    auth: MCP_AUTH,
    tables: [
      {
        id: 1,
        name: 'tasks',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const },
          { id: 2, name: 'owner', type: 'user' as const, allowMultiple: false },
        ],
        permissions: { read: 'authenticated' as const },
      },
    ],
    automations: [
      {
        name: 'list-open-tasks',
        trigger: { type: 'manual' as const, requiredRole: 'member' },
        actions: [
          {
            name: 'listTasks',
            type: 'record' as const,
            operator: 'list' as const,
            props: { table: 'tasks', sort: [{ field: 'title', direction: 'asc' as const }] },
          },
        ],
        description: 'List the open tasks and who owns each.',
      },
    ],
  }

  const LENA_ADDRESS = 'lena.moreau@planning.example'

  test(
    'APP-AI-MCP-AUTOMATIONS-011: a member who runs an automation over MCP reads each listed person with the address masked, while an admin reads it whole',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      signUp,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createApiKey,
    }) => {
      // GIVEN: a planning desk whose "list open tasks" automation an AI client
      // may run, and one task owned by Léna
      await startServerWithSchema(planningDeskSchema, { env: { MCP_ENABLED: 'true' } })
      const lena = await signUp({
        email: LENA_ADDRESS,
        password: 'SecurePass123!',
        name: 'Léna Moreau',
      })
      await executeQuery(
        `INSERT INTO tasks (title, owner) VALUES ('Draft the Q4 budget', '${lena.user.id}')`
      )
      await createAuthenticatedAdmin({ email: 'ines.admin@planning.example' })
      const adminKey = await createApiKey({ name: 'mcp-admin' })
      await createAuthenticatedMember({ email: 'theo.member@planning.example' })
      const memberKey = await createApiKey({ name: 'mcp-member' })

      // WHEN: the member's AI client runs the automation
      await mcpClient.connect('http', asApiKey(memberKey.key))
      const memberResult = await mcpClient.callTool('planning_automation_list-open-tasks', {})

      // THEN: the owner reaches it by id and name, the address masked as the
      // user picker masks it — first character and domain
      expect(memberResult.isError).not.toBe(true)
      const member = ownersInToolResult(memberResult)
      expect(member.owners).toEqual([
        { id: lena.user.id, name: 'Léna Moreau', email: 'l•••@planning.example' },
      ])
      // AND: the full address appears nowhere in what the member's client reads
      expect(member.text).not.toContain(LENA_ADDRESS)

      // WHEN (positive control): the admin's AI client runs the same automation
      await mcpClient.connect('http', asApiKey(adminKey.key))
      const admin = ownersInToolResult(
        await mcpClient.callTool('planning_automation_list-open-tasks', {})
      )

      // THEN: the admin reads the owner whole, full address included
      expect(admin.owners).toEqual([{ id: lena.user.id, name: 'Léna Moreau', email: LENA_ADDRESS }])
    }
  )

  test(
    'APP-AI-MCP-AUTOMATIONS-012: a tool call whose run is still running when the request budget runs out returns, before the idle guard would cut it, a result that is not an error, names the run and its status and the admin tool that reads it, and the run completes',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      request,
      startServerWithSchema,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      test.setTimeout(90_000)
      // GIVEN: an accounting desk whose month-end reconciliation, offered to AI
      // clients, takes twelve seconds, and its admin's AI client
      await startServerWithSchema(
        {
          name: 'compta',
          auth: MCP_AUTH,
          automations: [
            {
              name: 'reconcile-month',
              trigger: { type: 'manual' },
              actions: [
                {
                  name: 'reconcile',
                  type: 'code',
                  operator: 'runTypescript',
                  props: {
                    timeout: 30_000,
                    code: "async function execute() { await new Promise((resolve) => setTimeout(resolve, 12000)); return { reconciled: '2026-10' } }",
                  },
                },
              ],
            },
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin({ email: 'claire@compta.test' })
      const key = await createApiKey({ name: 'claire-assistant' })
      await mcpClient.connect('http', asApiKey(key.key))

      // WHEN: her AI client runs the reconciliation
      const sentAt = Date.now()
      const result = await mcpClient.callTool('compta_automation_reconcile-month', {})
      const answeredAfterMs = Date.now() - sentAt

      // THEN: the result comes inside the 10-second idle guard, and is not an error
      expect(answeredAfterMs).toBeLessThan(10_000)
      expect(result.isError).not.toBe(true)
      const text = result.content
        .filter((c) => c.type === 'text')
        .map((c) => c.text ?? '')
        .join('\n')

      // AND: it names the run, still running, and the admin tool that reads it
      const runId = /"runId"\s*:\s*"([^"]+)"/.exec(text)?.[1]
      expect(runId, text).toBeDefined()
      expect(text).toMatch(/"status"\s*:\s*"running"/)
      expect(text).toContain('compta_admin_automation_run_read')

      // AND: the run goes on in the background and completes
      await expect
        .poll(
          async () =>
            (
              (await (await request.get(`/api/automations/runs/${String(runId)}`)).json()) as {
                readonly status?: string
              }
            ).status,
          { timeout: 40_000 }
        )
        .toBe('completed')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-AUTOMATIONS-REGRESSION: manual-automation MCP exposure end-to-end',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createApiKey,
      createAuthenticatedViewer,
      request,
      signIn,
      signUp,
      executeQuery,
    }) => {
      // SHARED SETUP: A consolidated catalog with no AI-specific key — one
      // manual automation (-001), one disabled (-002), one executable (-006),
      // one described (-007), one admin-required (-008), and a record-trigger
      // one (-004) — plus admin + member keys. -003 boots its own refused config.
      test.setTimeout(120_000)

      await startServerWithSchema(
        {
          name: 'crm',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            apiKeys: true,
            // 'admin' and 'member' are built-in role names; no `roles`
            // array required — RolesConfigSchema rejects redeclaration.
          },
          tables: [{ id: 1, name: 'contacts', fields: [{ id: 1, name: 'email', type: 'email' }] }],
          automations: [
            {
              name: 'send-quarterly-report',
              trigger: { type: 'manual' },
              actions: [
                {
                  name: 'log_dispatched',
                  type: 'state',
                  operator: 'set',
                  props: { key: 'last_q_report', value: 'dispatched' },
                },
              ],
            },
            {
              name: 'archive-old-leads',
              enabled: false,
              trigger: { type: 'manual' },
              actions: [
                {
                  name: 'mark_archived',
                  type: 'state',
                  operator: 'set',
                  props: { key: 'leads_archived', value: 'true' },
                },
              ],
            },
            {
              name: 'on-contact-created',
              trigger: { type: 'record', table: 'contacts', events: ['create'] },
              actions: [
                {
                  name: 'log_new',
                  type: 'state',
                  operator: 'set',
                  props: { key: 'new_contact', value: 'true' },
                },
              ],
            },
            {
              name: 'compute-summary',
              trigger: { type: 'manual' },
              actions: [
                {
                  name: 'log_summary',
                  type: 'state',
                  operator: 'set',
                  props: { key: 'computed_value', value: '42' },
                },
              ],
            },
            {
              name: 'send-invoice-email',
              description: 'Email the customer their latest invoice.',
              trigger: { type: 'manual' },
              actions: [
                {
                  name: 'log_invoice',
                  type: 'state',
                  operator: 'set',
                  props: { key: 'last_invoice', value: 'sent' },
                },
              ],
            },
            {
              name: 'admin-only-task',
              trigger: { type: 'manual', requiredRole: 'admin' },
              actions: [
                {
                  name: 'log_admin_task',
                  type: 'state',
                  operator: 'set',
                  props: { key: 'admin_task_ran', value: 'true' },
                },
              ],
            },
          ],
        },
        {
          env: {
            MCP_ENABLED: 'true',
            // No strategy to select: /mcp reads the header a request carries,
            // and the key below rides on x-api-key.
          },
        }
      )
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })
      await createAuthenticatedMember()
      const memberKey = await createApiKey({ name: 'mcp-member' })

      await test.step('APP-AI-MCP-AUTOMATIONS-001: a manual automation appears in the admin tools/list', async () => {
        // WHEN: tools/list is fetched as admin
        await mcpClient.connect('http', asApiKey(adminKey.key))
        const { tools } = await mcpClient.listTools()
        // THEN: The send-quarterly-report tool is present
        expect(mcpClient.findTool(tools, 'crm_automation_send-quarterly-report')).toBeDefined()
      })

      await test.step('APP-AI-MCP-AUTOMATIONS-002: a disabled automation is not in tools/list', async () => {
        // WHEN: tools/list is fetched, then the disabled automation is called
        await mcpClient.connect('http', asApiKey(adminKey.key))
        const { tools } = await mcpClient.listTools()
        const called = await mcpClient.callToolRaw('crm_automation_archive-old-leads', {})
        // THEN: it is absent and answered as an unknown tool
        expect(mcpClient.findTool(tools, 'crm_automation_archive-old-leads')).toBeUndefined()
        expect(mcpClient.expectJsonRpcError(called, -32_601).error.message).toBe(
          'Tool not found: crm_automation_archive-old-leads'
        )
      })

      await test.step('APP-AI-MCP-AUTOMATIONS-004: a record-trigger automation is never a tool', async () => {
        // WHEN: the admin lists, then calls the would-be name
        await mcpClient.connect('http', asApiKey(adminKey.key))
        const { tools } = await mcpClient.listTools()
        const called = await mcpClient.callToolRaw('crm_automation_on-contact-created', {})
        // THEN: absent from the list and answered as an unknown tool
        expect(mcpClient.findTool(tools, 'crm_automation_on-contact-created')).toBeUndefined()
        expect(mcpClient.expectJsonRpcError(called, -32_601).error.message).toBe(
          'Tool not found: crm_automation_on-contact-created'
        )
      })

      await test.step('APP-AI-MCP-AUTOMATIONS-006: tools/call runs the action chain and returns the engine output', async () => {
        // WHEN: An MCP client invokes the compute-summary automation
        await mcpClient.connect('http', asApiKey(adminKey.key))
        const result = await mcpClient.callTool('crm_automation_compute-summary', {})
        // THEN: The call succeeds and returns engine output (DEC-021 last-action output)
        expect(result.isError).not.toBe(true)
        const text = result.content
          .filter((c) => c.type === 'text')
          .map((c) => c.text)
          .join('')
        expect(text.length).toBeGreaterThan(0)
      })

      await test.step('APP-AI-MCP-AUTOMATIONS-007: an automation tool is destructive and carries its description', async () => {
        // WHEN: tools/list returns the send-invoice-email tool
        await mcpClient.connect('http', asApiKey(adminKey.key))
        const { tools } = await mcpClient.listTools()
        const tool = mcpClient.findTool(tools, 'crm_automation_send-invoice-email')
        // THEN: served changing and destructive, described by the automation
        expect(tool?.annotations?.readOnlyHint).toBe(false)
        expect(tool?.annotations?.destructiveHint).toBe(true)
        expect(tool?.description).toContain('Email the customer their latest invoice.')
      })

      await test.step('APP-AI-MCP-AUTOMATIONS-008: trigger.requiredRole admin restricts callable role to admin', async () => {
        // WHEN: Member-role client calls the admin-only automation
        await mcpClient.connect('http', asApiKey(memberKey.key))
        const response = await mcpClient.callToolRaw('crm_automation_admin-only-task', {})
        // THEN: refused (the exact answer is APP-AI-MCP-AUTOMATIONS-013's)
        expect('error' in response).toBe(true)
      })

      // Same server, member key and admin-only automation as -008.
      await test.step('APP-AI-MCP-AUTOMATIONS-013: a member calling an automation only an admin may start is answered exactly as for a tool the server does not have, naming no role, as the trigger route answers 404, and nothing runs', async () => {
        // GIVEN: the trigger route answers the member 404, as for an automation that does not exist
        const rest = await request.post('/api/automations/admin-only-task/trigger', { data: {} })
        const restUnknown = await request.post('/api/automations/no-such-automation/trigger', {
          data: {},
        })
        expect(rest.status()).toBe(404)
        expect(await rest.json()).toEqual(await restUnknown.json())
        const runsBefore = await executeQuery(
          'SELECT COUNT(*)::int AS count FROM system.automation_runs'
        )

        // WHEN: the member calls the automation's tool, then a tool the server does not have
        await mcpClient.connect('http', asApiKey(memberKey.key))
        const refused = await mcpClient.callToolRaw('crm_automation_admin-only-task', {})
        const unknown = await mcpClient.callToolRaw('crm_automation_no-such-automation', {})

        // THEN: both get the unknown-tool answer, naming no role, and nothing runs
        expect(mcpClient.expectJsonRpcError(refused, -32_601).error.message).toBe(
          'Tool not found: crm_automation_admin-only-task'
        )
        expect(mcpClient.expectJsonRpcError(unknown, -32_601).error.message).toBe(
          'Tool not found: crm_automation_no-such-automation'
        )
        // (the tool's own name holds "admin", so only the role sentence's words are looked for)
        expect(JSON.stringify(refused)).not.toMatch(/requires|role/i)
        const runsAfter = await executeQuery(
          'SELECT COUNT(*)::int AS count FROM system.automation_runs'
        )
        expect(runsAfter.rows[0]?.count).toBe(runsBefore.rows[0]?.count)
      })

      await test.step('APP-AI-MCP-AUTOMATIONS-003: a config still declaring aiAccess is refused', async () => {
        // WHEN/THEN: a boot whose automation still declares the removed key is refused
        await expect(
          startServerWithSchema({ name: 'crm', automations: [legacyCronAutomation] })
        ).rejects.toThrow(/aiAccess[\s\S]*removed|removed[\s\S]*aiAccess/i)
      })

      // ── Story 2: APP-AI-MCP-AUTOMATIONS-REGRESSION-2
      {
        const { memberKey, viewerKey } =
          await test.step('APP-AI-MCP-AUTOMATIONS-REGRESSION-2: a member and a viewer are each offered exactly the automations they may run', async () => {
            await startServerWithSchema(opsDeskSchema, {
              freshDatabase: true,
              env: { MCP_ENABLED: 'true' },
            })
            await createAuthenticatedMember({ email: 'member@ops.example.com' })
            const memberKey = await createApiKey({ name: 'mcp-member' })
            await createAuthenticatedViewer({ email: 'viewer@ops.example.com' })
            const viewerKey = await createApiKey({ name: 'mcp-viewer' })
            return { memberKey, viewerKey }
          })

        await test.step('APP-AI-MCP-AUTOMATIONS-009: listed automations are the callable ones', async () => {
          for (const key of [memberKey.key, viewerKey.key]) {
            await mcpClient.connect('http', asApiKey(key))
            const listed = (await mcpClient.listTools()).tools
              .map((tool) => tool.name)
              .filter((name) => name.startsWith('ops_automation_'))
            const callable: string[] = []
            for (const name of OPS_AUTOMATION_TOOLS) {
              if (!('error' in (await mcpClient.callToolRaw(name, {})))) callable.push(name)
            }
            expect([...listed].sort()).toEqual([...callable].sort())
          }
        })
      }

      // ── Story 3: APP-AI-MCP-AUTOMATIONS-REGRESSION-3
      {
        const offered = async (): Promise<readonly string[]> =>
          (await mcpClient.listTools()).tools
            .map((tool) => tool.name)
            .filter((name) => name.startsWith('ops_automation_'))

        const { operator, memberKey } =
          await test.step('APP-AI-MCP-AUTOMATIONS-REGRESSION-3: a paused automation leaves the tool list until it is resumed', async () => {
            await startServerWithSchema(opsDeskSchema, {
              freshDatabase: true,
              env: { MCP_ENABLED: 'true' },
            })
            const operator = { email: 'operator@ops.example.com', password: 'OperatorPass123!' }
            await createAuthenticatedAdmin(operator)
            expect(
              (await request.post('/api/admin/automations/file-weekly-report/pause')).status()
            ).toBe(200)
            await createAuthenticatedMember({ email: 'member@ops.example.com' })
            const memberKey = await createApiKey({ name: 'mcp-member' })
            await mcpClient.connect('http', asApiKey(memberKey.key))
            return { operator, memberKey }
          })

        await test.step('APP-AI-MCP-AUTOMATIONS-010: tools/list does not offer a paused automation, and offers it again once resumed', async () => {
          expect(await offered()).not.toContain('ops_automation_file-weekly-report')
          await signIn(operator)
          expect(
            (await request.post('/api/admin/automations/file-weekly-report/resume')).status()
          ).toBe(200)
          expect(await offered()).toContain('ops_automation_file-weekly-report')
        })

        await test.step('APP-AI-MCP-AUTOMATIONS-014: a paused automation is answered exactly as a tool the server does not have, to a caller who may run it and to one who may not, as the trigger route answers 404', async () => {
          // The operator (signed in by -010) pauses the report and the rotation.
          for (const name of ['rotate-signing-keys', 'file-weekly-report']) {
            expect((await request.post(`/api/admin/automations/${name}/pause`)).status()).toBe(200)
          }
          const adminKey = await createApiKey({ name: 'mcp-operator' })
          await mcpClient.connect('http', asApiKey(memberKey.key))
          for (const name of [
            'ops_automation_file-weekly-report',
            'ops_automation_rotate-signing-keys',
            'ops_automation_no-such-automation',
          ]) {
            const answer = await mcpClient.callToolRaw(name, {})
            expect(mcpClient.expectJsonRpcError(answer, -32_601).error.message).toBe(
              `Tool not found: ${name}`
            )
          }
          await mcpClient.connect('http', asApiKey(adminKey.key))
          const adminPaused = await mcpClient.callToolRaw('ops_automation_rotate-signing-keys', {})
          expect(mcpClient.expectJsonRpcError(adminPaused, -32_601).error.message).toBe(
            'Tool not found: ops_automation_rotate-signing-keys'
          )
          const runs = await executeQuery(
            'SELECT COUNT(*)::int AS count FROM system.automation_runs'
          )
          expect(runs.rows[0]?.count).toBe(0)
        })
      }

      // ── Story 4: APP-AI-MCP-AUTOMATIONS-REGRESSION-4
      {
        const { lenaId, adminKey, memberKey } =
          await test.step('APP-AI-MCP-AUTOMATIONS-REGRESSION-4: a planning desk lets an AI client list who owns each task, masking the address for a member', async () => {
            // Plus the month-end reconciliation of APP-AI-MCP-AUTOMATIONS-012: twelve seconds.
            const reconcileMonth = {
              name: 'reconcile-month',
              trigger: { type: 'manual' as const },
              actions: [
                {
                  name: 'reconcile',
                  type: 'code' as const,
                  operator: 'runTypescript' as const,
                  props: {
                    timeout: 30_000,
                    code: "async function execute() { await new Promise((resolve) => setTimeout(resolve, 12000)); return { reconciled: '2026-10' } }",
                  },
                },
              ],
            }
            await startServerWithSchema(
              {
                ...planningDeskSchema,
                automations: [...planningDeskSchema.automations, reconcileMonth],
              },
              { freshDatabase: true, env: { MCP_ENABLED: 'true' } }
            )
            const lena = await signUp({
              email: LENA_ADDRESS,
              password: 'SecurePass123!',
              name: 'Léna Moreau',
            })
            await executeQuery(
              `INSERT INTO tasks (title, owner) VALUES ('Draft the Q4 budget', '${lena.user.id}')`
            )
            await createAuthenticatedAdmin({ email: 'ines.admin@planning.example' })
            const adminKey = await createApiKey({ name: 'mcp-admin' })
            await createAuthenticatedMember({ email: 'theo.member@planning.example' })
            const memberKey = await createApiKey({ name: 'mcp-member' })
            return { lenaId: lena.user.id, adminKey, memberKey }
          })

        await test.step('APP-AI-MCP-AUTOMATIONS-011: a member who runs an automation over MCP reads each listed person with the address masked, while an admin reads it whole', async () => {
          await mcpClient.connect('http', asApiKey(memberKey.key))
          const member = ownersInToolResult(
            await mcpClient.callTool('planning_automation_list-open-tasks', {})
          )
          expect(member.owners).toEqual([
            { id: lenaId, name: 'Léna Moreau', email: 'l•••@planning.example' },
          ])
          expect(member.text).not.toContain(LENA_ADDRESS)
          await mcpClient.connect('http', asApiKey(adminKey.key))
          const admin = ownersInToolResult(
            await mcpClient.callTool('planning_automation_list-open-tasks', {})
          )
          expect(admin.owners).toEqual([{ id: lenaId, name: 'Léna Moreau', email: LENA_ADDRESS }])
        })

        await test.step('APP-AI-MCP-AUTOMATIONS-012: a call whose run outlasts the request returns the run, still running, and the admin tool that reads it', async () => {
          await mcpClient.connect('http', asApiKey(adminKey.key))
          const sentAt = Date.now()
          const result = await mcpClient.callTool('planning_automation_reconcile-month', {})
          expect(Date.now() - sentAt).toBeLessThan(10_000)
          expect(result.isError).not.toBe(true)
          const text = result.content
            .filter((c) => c.type === 'text')
            .map((c) => c.text ?? '')
            .join('\n')
          const runId = /"runId"\s*:\s*"([^"]+)"/.exec(text)?.[1]
          expect(runId, text).toBeDefined()
          expect(text).toMatch(/"status"\s*:\s*"running"/)
          expect(text).toContain('planning_admin_automation_run_read')
          await expect
            .poll(
              async () =>
                (
                  await executeQuery(
                    `SELECT status FROM system.automation_runs WHERE id = '${String(runId)}'`
                  )
                ).rows[0]?.['status'],
              { timeout: 40_000 }
            )
            .toBe('completed')
        })
      }
    }
  )
})
