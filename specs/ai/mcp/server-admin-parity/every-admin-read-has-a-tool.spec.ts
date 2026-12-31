/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { mcpToolsResponseSchema } from '@/domain/models/api/admin/mcp'
import { test, expect } from '@/specs/fixtures'
import { MCP_AUTH, asApiKey } from '@/specs/fixtures/mcp'
import { bootAdmin, rpcErrorOf } from './_helpers'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the Admin Read Parity Contract over MCP
 *
 * Source: docs/user-stories/as-developer/ai/mcp/server-admin-parity.md
 * Decision: DEC-292 (inventory, naming, exclusions, redaction and audit parity)
 *
 * The contract: every `GET /api/admin/*` route that READS has exactly one MCP admin read tool,
 * and no admin read tool exists without a route. This file holds the E2E half — what a running
 * instance offers. The static half is a two-direction diff of the admin routes against the admin
 * read registry, which fails the build.
 *
 * `PARITY_TOOLS` below is the inventory DEC-292 records: the four automation
 * reads `US-AI-MCP-SERVER-ADMIN-READS` specifies, and every other admin read —
 * the eight areas specified beside this file, then the reads whose own stories
 * the list names. Two admin GETs are left out on purpose, both actions: the
 * OAuth callback (`/api/admin/connections/:name/callback`), which stores a
 * token, and the export of one person's data (`/api/admin/users/:userId/export`),
 * which records a privileged act on the account and would hand an assistant one
 * person's whole data (DEC-1271).
 */

const PARITY_TOOLS = [
  // automations — US-AI-MCP-SERVER-ADMIN-READS
  'crm_admin_automation_runs_list',
  'crm_admin_automation_run_read',
  'crm_admin_automations_overview',
  'crm_admin_automations_catalog',
  // people and access
  'crm_admin_users_overview',
  'crm_admin_users_list',
  'crm_admin_invitations_list',
  'crm_admin_roles_list',
  'crm_admin_groups_list',
  'crm_admin_organisation_graph',
  'crm_admin_record_access_read',
  'crm_admin_audit_log_list',
  'crm_admin_audit_log_entry_read',
  'crm_admin_audit_log_facets',
  // agents
  'crm_admin_agents_list',
  'crm_admin_agent_read',
  'crm_admin_agent_conversations_list',
  'crm_admin_agent_conversation_read',
  // forms
  'crm_admin_forms_list',
  'crm_admin_form_read',
  'crm_admin_form_submissions_list',
  'crm_admin_form_submission_read',
  'crm_admin_form_analytics',
  'crm_admin_form_submissions_export',
  // buckets
  'crm_admin_buckets_list',
  'crm_admin_buckets_overview',
  'crm_admin_bucket_read',
  'crm_admin_bucket_files_list',
  // links and connections
  'crm_admin_links_list',
  'crm_admin_link_read',
  'crm_admin_connections_list',
  'crm_admin_connection_read',
  // configuration and releases
  'crm_admin_releases_list',
  'crm_admin_release_read',
  'crm_admin_decisions_list',
  'crm_admin_glossary_list',
  'crm_admin_config_schema',
  'crm_admin_env_list',
  'crm_admin_instance_read',
  'crm_admin_mcp_tools_list',
  // the AI clients people connected — US-ADMIN-CONSOLE-DASHBOARD-DEVELOPER-DOCS
  'crm_admin_mcp_clients_list',
  'crm_admin_config_reflection',
  'crm_admin_config_declarations_list',
  'crm_admin_config_version',
  // console overview
  'crm_admin_overview_read',
  'crm_admin_attention_read',
  'crm_admin_search',
  'crm_admin_footprint_overview',
  'crm_admin_storage_status',
  'crm_admin_tables_overview',
  // design system
  'crm_admin_design_system_json',
  'crm_admin_design_system_markdown',
  'crm_admin_design_system_specimen_rows',
  'crm_admin_design_system_specimen_graph',
  'crm_admin_design_system_shares_list',
  'crm_admin_design_system_tokens',
  'crm_admin_design_system_guidance',
  'crm_admin_design_system_coverage',
  'crm_admin_design_system_exports',
  'crm_admin_design_system_usage',
  'crm_admin_design_system_brand',
  'crm_admin_design_system_zones',
  'crm_admin_design_system_type_ladder',
  // The portable bundle, read file by file. The binary zip has no tool, like
  // the OAuth callback: it is an archive whose MCP equivalent is these first
  // two reads. See design-system-reads.spec.ts -023 to -025.
  'crm_admin_design_system_bundle',
  'crm_admin_design_system_bundle_file',
  'crm_admin_design_system_css',
  'crm_admin_component_types_list',
  'crm_admin_component_type_read',
  'crm_admin_component_type_options',
  'crm_admin_field_types_list',
  // templates — US-ADMIN-CONSOLE-DASHBOARD-TEMPLATES-PREVIEW
  'crm_admin_templates_list',
  'crm_admin_template_preview_read',
  // reports — US-ADMIN-REPORTS-ADDRESSES
  'crm_admin_report_request_read',
  'crm_admin_report_run_read',
  // reports — US-ADMIN-REPORTS-INSTALLATION
  'crm_admin_report_installation_read',
  'crm_admin_report_latest_read',
  // signatures — US-ADMIN-CONSOLE-DASHBOARD-SIGNATURES
  'crm_admin_signature_requests_list',
] as const

/** One no-argument read per area, for the checks that must touch every area. */
const ONE_READ_PER_AREA = [
  'crm_admin_automations_catalog',
  'crm_admin_users_overview',
  'crm_admin_agents_list',
  'crm_admin_forms_list',
  'crm_admin_buckets_list',
  'crm_admin_links_list',
  'crm_admin_releases_list',
  'crm_admin_overview_read',
  'crm_admin_field_types_list',
] as const

/**
 * The smallest app an admin read tool family can stand on: no form, no bucket,
 * no agent, no automation. The family is compiled from the app name alone, so
 * it is the same here as on the richest instance. `invoices` is the positive
 * control — the data tools a list with no admin tool still carries.
 */
const MINIMAL_APP = {
  name: 'crm',
  auth: MCP_AUTH,
  tables: [
    {
      name: 'invoices',
      fields: [{ id: 1, name: 'number', type: 'single-line-text', required: true }],
    },
  ],
} as const

/** The same app plus a table whose `list` tool compiles to exactly `crm_admin_forms_list`. */
const COLLIDING_APP = {
  ...MINIMAL_APP,
  tables: [
    ...MINIMAL_APP.tables,
    {
      name: 'admin_forms',
      fields: [{ id: 1, name: 'label', type: 'single-line-text' }],
    },
  ],
} as const

test.describe('US-AI-MCP-SERVER-ADMIN-PARITY-CONTRACT: Every admin read has a tool', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-ADMINP-CONTRACT-001: an admin credential is offered exactly one admin read tool per admin read route, and no other admin tool',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: the smallest app, MCP on, the default MCP_EXPOSE_INTERNALS
      await startServerWithSchema(MINIMAL_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })

      // WHEN: the admin credential lists its tools
      await mcpClient.connect('http', asApiKey(adminKey))
      const { tools } = await mcpClient.listTools()

      // THEN: the admin family is exactly the inventory — nothing missing, nothing extra
      const adminFamily = tools
        .map((tool) => tool.name)
        .filter((name) => name.startsWith('crm_admin_'))
      expect([...adminFamily].sort()).toEqual([...PARITY_TOOLS].sort())

      // AND: every one of them is read-only, non-destructive and idempotent
      const mislabelled = tools
        .filter((tool) => tool.name.startsWith('crm_admin_'))
        .filter(
          (tool) =>
            tool.annotations?.readOnlyHint !== true ||
            tool.annotations?.destructiveHint !== false ||
            tool.annotations?.idempotentHint !== true
        )
        .map((tool) => tool.name)
      expect(mislabelled).toEqual([])

      // AND: none mirrors an admin action
      expect(
        adminFamily.filter((name) =>
          /_(create|update|delete|retry|pause|resume|approve|reject|upload|enable|disable|authorize|disconnect|callback|revoke|resend|mint)$/.test(
            name
          )
        )
      ).toEqual([])
    }
  )

  test(
    'APP-AI-MCP-ADMINP-CONTRACT-002: the console tools listing answers the whole admin read family under the admin category',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: the smallest app and its admin, signed in on the page session
      await startServerWithSchema(MINIMAL_APP, { env: { MCP_ENABLED: 'true' } })
      await bootAdmin({ createAuthenticatedAdmin, createApiKey })

      // WHEN: the console asks for the admin category of tools
      const listing = decodeOrThrow(mcpToolsResponseSchema)(
        await (await page.request.get('/api/admin/mcp/tools?category=admin')).json()
      )

      // THEN: the whole inventory, every row in the admin category, counted
      expect(listing.tools.map((tool) => tool.name).sort()).toEqual([...PARITY_TOOLS].sort())
      expect(listing.tools.every((tool) => tool.category === 'admin')).toBe(true)
      expect(listing.total).toBe(PARITY_TOOLS.length)
    }
  )

  test(
    'APP-AI-MCP-ADMINP-CONTRACT-003: with MCP_EXPOSE_INTERNALS=false no admin read tool of any area is offered or callable, admins included',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: the smallest app with internal exposure turned off
      await startServerWithSchema(MINIMAL_APP, {
        env: { MCP_ENABLED: 'true', MCP_EXPOSE_INTERNALS: 'false' },
      })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })

      // WHEN: the admin lists its tools
      await mcpClient.connect('http', asApiKey(adminKey))
      const { tools } = await mcpClient.listTools()

      // THEN: no admin read tool is offered
      expect(
        tools.map((tool) => tool.name).filter((name) => name.startsWith('crm_admin_'))
      ).toEqual([])

      // AND: POSITIVE CONTROL — the data tools are still there
      expect(mcpClient.findTool(tools, 'crm_invoices_list')).toBeDefined()

      // AND: one read of every area is refused by name
      for (const name of ONE_READ_PER_AREA) {
        expect(rpcErrorOf(await mcpClient.callToolRaw(name, {})), name).toBeDefined()
      }
    }
  )

  test(
    'APP-AI-MCP-ADMINP-CONTRACT-004: a table whose tools would answer to any admin read tool name refuses the boot and names the table',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a table `admin_forms` whose `list` tool would be named
      // `crm_admin_forms_list` — the forms list read tool name
      // WHEN: the instance boots with MCP on
      // THEN: it refuses, naming the table — the reservation covers every area, not only the
      // automation reads
      await expect(
        startServerWithSchema(COLLIDING_APP, { env: { MCP_ENABLED: 'true' } })
      ).rejects.toThrow(/admin_forms/)
    }
  )

  test(
    'APP-AI-MCP-ADMINP-CONTRACT-005: a read of every area writes its tool-call ledger row with the admin role, and none with the ledger off',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: the smallest app, the MCP tool-call ledger on (the default)
      await startServerWithSchema(MINIMAL_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin calls one read of every area
      for (const name of ONE_READ_PER_AREA) {
        await mcpClient.callTool(name, {})
      }

      // THEN: one ledger row per call, each for the admin role
      const { rows } = await executeQuery(
        "SELECT tool_name, caller_role FROM system.ai_tool_calls WHERE tool_name LIKE 'crm_admin_%' ORDER BY created_at"
      )
      expect(rows.map((row) => [row.tool_name, row.caller_role])).toEqual(
        ONE_READ_PER_AREA.map((name) => [name, 'admin'])
      )

      // GIVEN: the same app with the ledger turned off
      await startServerWithSchema(MINIMAL_APP, {
        env: { MCP_ENABLED: 'true', MCP_AUDIT_ENABLED: 'false' },
        freshDatabase: true,
      })
      const quiet = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(quiet.adminKey))

      // WHEN: the admin calls the same reads
      for (const name of ONE_READ_PER_AREA) {
        await mcpClient.callTool(name, {})
      }

      // THEN: the ledger holds no row for them
      const { rows: silent } = await executeQuery(
        "SELECT count(*)::int AS n FROM system.ai_tool_calls WHERE tool_name LIKE 'crm_admin_%'"
      )
      expect(Number(silent[0]!.n)).toBe(0)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-ADMINP-CONTRACT-REGRESSION: every admin read route has exactly one read-only tool, gated as one family and recorded in the ledger',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      await test.step('APP-AI-MCP-ADMINP-CONTRACT-004: a table colliding with an admin read tool name refuses the boot', async () => {
        await expect(
          startServerWithSchema(COLLIDING_APP, { env: { MCP_ENABLED: 'true' } })
        ).rejects.toThrow(/admin_forms/)
      })

      // GIVEN: the smallest app with MCP on
      await startServerWithSchema(MINIMAL_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      await test.step('APP-AI-MCP-ADMINP-CONTRACT-001: an admin credential is offered exactly one admin read tool per admin read route', async () => {
        const { tools } = await mcpClient.listTools()
        const adminFamily = tools
          .map((tool) => tool.name)
          .filter((name) => name.startsWith('crm_admin_'))
        expect([...adminFamily].sort()).toEqual([...PARITY_TOOLS].sort())
      })

      await test.step('APP-AI-MCP-ADMINP-CONTRACT-002: the console tools listing answers the whole admin read family', async () => {
        const listing = decodeOrThrow(mcpToolsResponseSchema)(
          await (await page.request.get('/api/admin/mcp/tools?category=admin')).json()
        )
        expect(listing.total).toBe(PARITY_TOOLS.length)
      })

      await test.step('APP-AI-MCP-ADMINP-CONTRACT-005: a read of every area writes its ledger row with the admin role', async () => {
        for (const name of ONE_READ_PER_AREA) {
          await mcpClient.callTool(name, {})
        }
        const { rows } = await executeQuery(
          "SELECT caller_role FROM system.ai_tool_calls WHERE tool_name LIKE 'crm_admin_%'"
        )
        expect(rows.map((row) => row.caller_role)).toEqual(ONE_READ_PER_AREA.map(() => 'admin'))
      })

      await test.step('APP-AI-MCP-ADMINP-CONTRACT-003: with MCP_EXPOSE_INTERNALS=false no admin read tool is offered or callable', async () => {
        await startServerWithSchema(MINIMAL_APP, {
          env: { MCP_ENABLED: 'true', MCP_EXPOSE_INTERNALS: 'false' },
          freshDatabase: true,
        })
        const closed = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
        await mcpClient.connect('http', asApiKey(closed.adminKey))
        const { tools } = await mcpClient.listTools()
        expect(tools.filter((tool) => tool.name.startsWith('crm_admin_'))).toEqual([])
        expect(mcpClient.findTool(tools, 'crm_invoices_list')).toBeDefined()
        expect(rpcErrorOf(await mcpClient.callToolRaw('crm_admin_forms_list', {}))).toBeDefined()
      })
    }
  )
})
