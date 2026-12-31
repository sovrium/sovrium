/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { test, expect } from '@/specs/fixtures'
import { MCP_AUTH, asApiKey } from '@/specs/fixtures/mcp'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for MCP Tool Risk Annotations
 *
 * Source: docs/user-stories/as-developer/ai/mcp/server-annotations.md
 *
 * Validates that the four MCP risk-hint annotations (`readOnlyHint`,
 * `destructiveHint`, `idempotentHint`, `openWorldHint`) are the engine's,
 * derived from each tool's operation: no config value changes them, a table's
 * `readOnlyHint` follows its verb, a manual automation is always destructive,
 * and `MCP_CONFIRM_DESTRUCTIVE=false` leaves every operation's hints as they are.
 *
 * APP-AI-MCP-ANNOT-008 to -011 (DEC-1734) add the tool `title` and the names
 * Claude accepts: at most 64 characters of `A-Z a-z 0-9 _ -`.
 */

/** The `title` a listed tool carries (MCP 2025-11-25), or `undefined` when it carries none. */
const titleOf = (
  tools: ReadonlyArray<{ readonly name: string }>,
  name: string
): string | undefined => {
  const tool = tools.find((candidate) => candidate.name === name)
  expect(tool, `tool ${name} is listed`).toBeDefined()
  return (tool as { readonly title?: string } | undefined)?.title
}

/** Two 58-character tables sharing their first 53 characters. */
const NORTH_TABLE = 'regional_sales_pipeline_weekly_forecast_review_notes_north'
const SOUTH_TABLE = 'regional_sales_pipeline_weekly_forecast_review_notes_south'
/** A table name at the 63-character ceiling. */
const CHECKLIST_TABLE = 'customer_success_business_review_preparation_checklist_for_emea'
/** A manual automation name at the 100-character ceiling. */
const LONG_AUTOMATION =
  'send-the-quarterly-regional-sales-pipeline-forecast-summary-to-every-account-executive-in-the-region'

/** One manual automation that only sets a state key: its actions decide no hint. */
const manualAutomation = (name: string, key: string, label?: string) => ({
  name,
  ...(label === undefined ? {} : { label }),
  trigger: { type: 'manual' as const },
  actions: [
    {
      name: 'remember',
      type: 'state' as const,
      operator: 'set' as const,
      props: { key, value: 'true' },
    },
  ],
})

/**
 * The name DEC-1734 serves for a tool whose full name is `full`: unchanged
 * when it fits in 64 characters, otherwise the head cut to fit, `_`, the first
 * 8 hexadecimal characters of the SHA-256 of the full name, and the operation
 * kept whole at the end when there is one.
 */
const servedToolName = (full: string, operation?: string): string => {
  if (full.length <= 64) return full
  const hash = createHash('sha256').update(full).digest('hex').slice(0, 8)
  const tail = operation === undefined ? '' : `_${operation}`
  const head = full
    .slice(0, full.length - tail.length)
    .slice(0, 64 - 1 - hash.length - tail.length)
    .replace(/[_-]+$/, '')
  return `${head}_${hash}${tail}`
}

/** The practice of APP-AI-MCP-ANNOT-014, in French when `languages` says so, else in English. */
const practice = (languages?: {
  default: string
  supported: ReadonlyArray<{ code: string; locale: string; label: string; direction: 'ltr' }>
}) => ({
  name: 'cabinet',
  auth: MCP_AUTH,
  ...(languages === undefined ? {} : { languages }),
  tables: [
    {
      name: 'Contacts',
      fields: [{ name: 'email', type: 'email' as const }],
    },
  ],
})

test.describe('US-AI-MCP-SERVER-ANNOTATIONS: Compile risk hints onto generated MCP tools', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-ANNOT-001: list tool emits readOnlyHint=true and idempotentHint=true by default',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: A simple table exposing a list tool with no annotation overrides
      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          tables: [
            {
              name: 'contacts',
              fields: [{ name: 'email', type: 'email' }],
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
      const tool = mcpClient.findTool(tools, 'crm_contacts_list')

      // THEN: The default hints are readOnly=true, idempotent=true
      expect(tool?.annotations?.readOnlyHint).toBe(true)
      expect(tool?.annotations?.idempotentHint).toBe(true)
    }
  )

  test(
    'APP-AI-MCP-ANNOT-002: delete tool emits destructiveHint=true by default',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: A table exposing a delete tool
      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          tables: [
            {
              name: 'contacts',
              fields: [{ name: 'email', type: 'email' }],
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
      const tool = mcpClient.findTool(tools, 'crm_contacts_delete')

      // THEN: destructiveHint defaults to true on delete
      expect(tool?.annotations?.destructiveHint).toBe(true)
    }
  )

  test(
    'APP-AI-MCP-ANNOT-005: with MCP_CONFIRM_DESTRUCTIVE=false, every tool keeps the hints its operation sets',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: a CRM with contacts and a manual automation, served with
      // MCP_CONFIRM_DESTRUCTIVE=false and no AI-specific key
      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'email' }] }],
          automations: [manualAutomation('purge-bounced-contacts', 'bounced_purged')],
        },
        {
          env: {
            MCP_ENABLED: 'true',
            MCP_CONFIRM_DESTRUCTIVE: 'false',
          },
        }
      )
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(key.key))

      // WHEN: tools/list is fetched
      const { tools } = await mcpClient.listTools()
      const hintsOf = (name: string) => {
        const tool = mcpClient.findTool(tools, name)
        expect(tool, `tool ${name} is listed`).toBeDefined()
        return tool?.annotations
      }

      // THEN: the delete tool and the automation stay destructive
      expect(hintsOf('crm_contacts_delete')?.destructiveHint).toBe(true)
      expect(hintsOf('crm_automation_purge-bounced-contacts')?.destructiveHint).toBe(true)

      // AND: the create tool stays additive
      expect(hintsOf('crm_contacts_create')?.destructiveHint).toBe(false)
    }
  )

  test(
    'APP-AI-MCP-ANNOT-007: on a table, the read and list tools are always read-only and the create, update and delete tools never are, with no AI-specific key',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: a knowledge base whose documents and tags expose every operation,
      // with no AI-specific key
      await startServerWithSchema(
        {
          name: 'kb',
          auth: MCP_AUTH,
          tables: [
            { name: 'documents', fields: [{ name: 'title', type: 'single-line-text' }] },
            { name: 'tags', fields: [{ name: 'name', type: 'single-line-text' }] },
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(key.key))

      // WHEN: tools/list is fetched
      const { tools } = await mcpClient.listTools()
      const readOnlyHintOf = (name: string) => {
        const tool = mcpClient.findTool(tools, name)
        expect(tool, `tool ${name} is listed`).toBeDefined()
        return tool?.annotations?.readOnlyHint
      }

      // THEN: the verb decides on each table
      for (const table of ['documents', 'tags']) {
        expect(readOnlyHintOf(`kb_${table}_read`)).toBe(true)
        expect(readOnlyHintOf(`kb_${table}_list`)).toBe(true)
        expect(readOnlyHintOf(`kb_${table}_create`)).toBe(false)
        expect(readOnlyHintOf(`kb_${table}_update`)).toBe(false)
        expect(readOnlyHintOf(`kb_${table}_delete`)).toBe(false)
      }
    }
  )

  test(
    'APP-AI-MCP-ANNOT-008: every table and automation tool carries a title built from the names the app declares, in English by default',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: a sales app whose table is called "Open Deals" (capitals and a
      // space), a labelled manual automation and one with no label
      await startServerWithSchema(
        {
          name: 'sales',
          auth: MCP_AUTH,
          tables: [
            {
              name: 'Open Deals',
              fields: [
                { name: 'account', type: 'single-line-text' },
                { name: 'amount', type: 'currency', currency: 'EUR' },
              ],
            },
          ],
          automations: [
            manualAutomation('weekly-digest', 'digest_sent', 'Send the weekly pipeline digest'),
            manualAutomation('archive-record', 'last_archived'),
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(key.key))

      // WHEN: the client lists its tools
      const { tools } = await mcpClient.listTools()

      // THEN: each table tool's title is a verb phrase on the table's name as declared
      expect(titleOf(tools, 'sales_Open_Deals_list')).toBe('List Open Deals')
      expect(titleOf(tools, 'sales_Open_Deals_read')).toBe('Read a record from Open Deals')
      expect(titleOf(tools, 'sales_Open_Deals_create')).toBe('Add a record to Open Deals')
      expect(titleOf(tools, 'sales_Open_Deals_update')).toBe('Change a record in Open Deals')
      expect(titleOf(tools, 'sales_Open_Deals_delete')).toBe('Delete a record from Open Deals')

      // AND: the labelled automation's title is its own label
      expect(titleOf(tools, 'sales_automation_weekly-digest')).toBe(
        'Send the weekly pipeline digest'
      )

      // AND: the unlabelled automation's title is its name read as words
      expect(titleOf(tools, 'sales_automation_archive-record')).toBe('Archive record')
    }
  )

  test(
    'APP-AI-MCP-ANNOT-009: in an app whose default language is French, a table tool title is in French and keeps the table name as written',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: a French-speaking app with a "Contacts" table
      await startServerWithSchema(
        {
          name: 'cabinet',
          auth: MCP_AUTH,
          languages: {
            default: 'fr',
            supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
          },
          tables: [
            {
              name: 'Contacts',
              fields: [{ name: 'email', type: 'email' }],
            },
          ],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(key.key))

      // WHEN: the client lists its tools
      const { tools } = await mcpClient.listTools()

      // THEN: the engine's words are French and the table keeps its own name
      expect(titleOf(tools, 'cabinet_Contacts_list')).toBe('Lister Contacts')
      expect(titleOf(tools, 'cabinet_Contacts_delete')).toBe(
        'Supprimer un enregistrement de Contacts'
      )
    }
  )

  test(
    'APP-AI-MCP-ANNOT-010: every tool offered to an administrator, the engine tools included, states a title and its read-only hint, and every tool that writes states whether it is destructive',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: an app with contacts and a manual automation, served with the
      // engine's own tools (internals, admin reads, config reads) as an
      // administrator's API key sees them
      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'email' }] }],
          automations: [manualAutomation('nightly-cleanup', 'cleaned')],
        },
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(key.key))

      // WHEN: the administrator's client lists its tools
      const { tools } = await mcpClient.listTools()
      const names = tools.map((tool) => tool.name)

      // THEN: the list holds every family, so the checks below are not vacuous
      expect(names).toContain('crm_contacts_update')
      expect(names).toContain('crm_automation_nightly-cleanup')
      expect(names.some((name) => name.startsWith('crm_auth_'))).toBe(true)
      expect(names.some((name) => name.startsWith('crm_system_'))).toBe(true)
      expect(names.some((name) => name.startsWith('crm_admin_'))).toBe(true)
      expect(names).toContain('crm_config_read')

      // AND: every tool states a non-empty title and whether it only reads
      for (const tool of tools) {
        expect.soft(titleOf(tools, tool.name) ?? '', `${tool.name} title`).toMatch(/\S/)
        expect
          .soft(typeof tool.annotations?.readOnlyHint, `${tool.name} readOnlyHint`)
          .toBe('boolean')
        // AND: every tool that writes states whether it is destructive
        if (tool.annotations?.readOnlyHint === false) {
          expect
            .soft(typeof tool.annotations.destructiveHint, `${tool.name} destructiveHint`)
            .toBe('boolean')
        }
      }

      // AND: an update overwrites values, so it is destructive; a create only adds
      expect(mcpClient.findTool(tools, 'crm_contacts_update')?.annotations?.destructiveHint).toBe(
        true
      )
      expect(mcpClient.findTool(tools, 'crm_contacts_create')?.annotations?.destructiveHint).toBe(
        false
      )
    }
  )

  test(
    'APP-AI-MCP-ANNOT-011: with a scoped npm app name, long table names sharing their beginning and a long automation name, every tool name is at most 64 characters Claude accepts, unique, reaches its own table and survives a restart',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
      executeQuery,
    }) => {
      // GIVEN: an app named like a scoped npm package, two 58-character tables
      // that share their first 53 characters, a 63-character table and a
      // 100-character manual automation, with no AI-specific key
      const reviewField = [{ name: 'region_note', type: 'single-line-text' as const }]
      const schema = {
        name: '@acme-holdings/regional-sales-operations-workspace',
        auth: MCP_AUTH,
        tables: [
          { name: NORTH_TABLE, fields: reviewField },
          { name: SOUTH_TABLE, fields: reviewField },
          { name: CHECKLIST_TABLE, fields: reviewField },
        ],
        automations: [manualAutomation(LONG_AUTOMATION, 'forecast_summary_sent')],
      }
      await startServerWithSchema(schema, { env: { MCP_ENABLED: 'true' } })
      await executeQuery(
        `INSERT INTO ${NORTH_TABLE} (region_note) VALUES ('Toronto pipeline up 12%')`
      )
      await executeQuery(
        `INSERT INTO ${SOUTH_TABLE} (region_note) VALUES ('São Paulo pipeline flat')`
      )
      await createAuthenticatedAdmin()
      const key = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(key.key))

      // WHEN: the administrator's client lists every tool
      const { tools } = await mcpClient.listTools()
      const names = tools.map((tool) => tool.name)

      // THEN: every name, the engine's own included, is 1 to 64 letters, digits, `_` or `-`
      for (const name of names) {
        expect.soft(name, `${name} fits Claude's tool-name rule`).toMatch(/^[A-Za-z0-9_-]{1,64}$/)
      }
      // AND: no two tools share a name
      expect(new Set(names).size).toBe(names.length)

      // AND: each long name keeps its operation and carries the hash of its full name
      const prefix = 'acme-holdings_regional-sales-operations-workspace'
      const northList = servedToolName(`${prefix}_${NORTH_TABLE}_list`, 'list')
      const southList = servedToolName(`${prefix}_${SOUTH_TABLE}_list`, 'list')
      expect(northList).not.toBe(southList)
      expect(names).toContain(northList)
      expect(names).toContain(southList)
      for (const operation of ['list', 'read', 'create', 'update', 'delete']) {
        expect(names).toContain(
          servedToolName(`${prefix}_${CHECKLIST_TABLE}_${operation}`, operation)
        )
      }
      expect(names).toContain(servedToolName(`${prefix}_automation_${LONG_AUTOMATION}`))

      // AND: each shortened name reaches its own table
      const north = await mcpClient.callTool(northList, { limit: 10 })
      expect(JSON.stringify(north.content)).toContain('Toronto pipeline up 12%')
      expect(JSON.stringify(north.content)).not.toContain('São Paulo pipeline flat')
      const south = await mcpClient.callTool(southList, { limit: 10 })
      expect(JSON.stringify(south.content)).toContain('São Paulo pipeline flat')

      // WHEN: the server restarts on the same configuration and database
      await startServerWithSchema(schema, { env: { MCP_ENABLED: 'true' } })
      await mcpClient.connect('http', asApiKey(key.key))

      // THEN: every tool keeps exactly the same name
      const restarted = (await mcpClient.listTools()).tools.map((tool) => tool.name)
      expect(restarted.toSorted()).toEqual(names.toSorted())
    }
  )

  test(
    'APP-AI-MCP-ANNOT-012: a manual automation’s tool is always not read-only and destructive, whatever its actions do',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: a CRM with an automation that writes and one whose only action reads
      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          automations: [
            manualAutomation('close-stale-deals', 'stale_deals_closed'),
            {
              name: 'look-up-quota',
              trigger: { type: 'manual' },
              actions: [
                {
                  name: 'quotaGet',
                  type: 'state',
                  operator: 'get',
                  props: { key: 'quarterly_quota' },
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

      // WHEN: the client lists its tools
      const { tools } = await mcpClient.listTools()
      const hintsOf = (name: string) => {
        const tool = mcpClient.findTool(tools, name)
        expect(tool, `tool ${name} is listed`).toBeDefined()
        return tool?.annotations
      }

      // THEN: both are not read-only and destructive
      expect(hintsOf('crm_automation_close-stale-deals')).toMatchObject({
        readOnlyHint: false,
        destructiveHint: true,
      })
      expect(hintsOf('crm_automation_look-up-quota')).toMatchObject({
        readOnlyHint: false,
        destructiveHint: true,
      })
    }
  )

  test(
    'APP-AI-MCP-ANNOT-014: a console tool title says what the tool does in the app’s default language, in French in a French app and in English otherwise, never the tool’s English name',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: the French-speaking practice, whose administrator's client is
      // offered the console's own reads beside the table's tools
      await startServerWithSchema(
        practice({
          default: 'fr',
          supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
        }),
        { env: { MCP_ENABLED: 'true' } }
      )
      await createAuthenticatedAdmin()
      const frenchKey = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(frenchKey.key))

      // WHEN: the client lists its tools
      const { tools: frenchTools } = await mcpClient.listTools()

      // THEN: the audit log's list tool says what it does, in French
      expect(titleOf(frenchTools, 'cabinet_admin_audit_log_list')).toBe(
        'Console : lister le journal d’audit'
      )

      // WHEN: the same practice speaks English, its default
      await startServerWithSchema(practice(), {
        freshDatabase: true,
        env: { MCP_ENABLED: 'true' },
      })
      await createAuthenticatedAdmin()
      const englishKey = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(englishKey.key))
      const { tools: englishTools } = await mcpClient.listTools()

      // THEN: the same tool says it in English, as a phrase, not as its name
      expect(titleOf(englishTools, 'cabinet_admin_audit_log_list')).toBe(
        'Console: list the audit log'
      )
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-ANNOT-REGRESSION: risk-annotation compilation across all entity types',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      startServerWithSchema,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
      executeQuery,
    }) => {
      // SHARED SETUP: a CRM with contacts and two manual automations, no
      // AI-specific key: the engine decides every hint.
      test.setTimeout(240_000)

      await startServerWithSchema(
        {
          name: 'crm',
          auth: MCP_AUTH,
          tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'email' }] }],
          automations: [
            manualAutomation('close-stale-deals', 'stale_deals_closed'),
            {
              name: 'look-up-quota',
              trigger: { type: 'manual' },
              actions: [
                {
                  name: 'quotaGet',
                  type: 'state',
                  operator: 'get',
                  props: { key: 'quarterly_quota' },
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
      const { tools } = await mcpClient.listTools()
      const hintsOf = (name: string) => mcpClient.findTool(tools, name)?.annotations

      await test.step('APP-AI-MCP-ANNOT-001: list tool emits readOnlyHint=true and idempotentHint=true by default', async () => {
        expect(hintsOf('crm_contacts_list')?.readOnlyHint).toBe(true)
        expect(hintsOf('crm_contacts_list')?.idempotentHint).toBe(true)
      })

      await test.step('APP-AI-MCP-ANNOT-002: delete tool emits destructiveHint=true by default', async () => {
        expect(hintsOf('crm_contacts_delete')?.destructiveHint).toBe(true)
      })

      await test.step('APP-AI-MCP-ANNOT-007: a table tool’s readOnly hint follows its verb', async () => {
        expect(hintsOf('crm_contacts_read')?.readOnlyHint).toBe(true)
        expect(hintsOf('crm_contacts_list')?.readOnlyHint).toBe(true)
        expect(hintsOf('crm_contacts_create')?.readOnlyHint).toBe(false)
        expect(hintsOf('crm_contacts_update')?.readOnlyHint).toBe(false)
        expect(hintsOf('crm_contacts_delete')?.readOnlyHint).toBe(false)
      })

      await test.step('APP-AI-MCP-ANNOT-012: a manual automation is never read-only and always destructive', async () => {
        for (const name of ['crm_automation_close-stale-deals', 'crm_automation_look-up-quota']) {
          expect(hintsOf(name)).toMatchObject({ readOnlyHint: false, destructiveHint: true })
        }
      })

      await test.step('APP-AI-MCP-ANNOT-005: MCP_CONFIRM_DESTRUCTIVE=false keeps each operation’s hints', async () => {
        // Re-boot: the env value is read when the server starts
        await startServerWithSchema(
          {
            name: 'crm',
            auth: MCP_AUTH,
            tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'email' }] }],
            automations: [manualAutomation('purge-bounced-contacts', 'bounced_purged')],
          },
          {
            freshDatabase: true,
            env: {
              MCP_ENABLED: 'true',
              MCP_CONFIRM_DESTRUCTIVE: 'false',
            },
          }
        )
        await createAuthenticatedAdmin()
        const optOutKey = await createApiKey({ name: 'mcp-admin' })
        await mcpClient.connect('http', asApiKey(optOutKey.key))
        const optOutTools = (await mcpClient.listTools()).tools
        const optOutHintsOf = (name: string) => mcpClient.findTool(optOutTools, name)?.annotations
        expect(optOutHintsOf('crm_contacts_delete')?.destructiveHint).toBe(true)
        expect(optOutHintsOf('crm_automation_purge-bounced-contacts')?.destructiveHint).toBe(true)
        expect(optOutHintsOf('crm_contacts_create')?.destructiveHint).toBe(false)
      })

      // ── Story 2: APP-AI-MCP-ANNOT-REGRESSION-2
      {
        const { tools } =
          await test.step('APP-AI-MCP-ANNOT-REGRESSION-2: readOnly hints follow the verb on tables exposing reads and writes', async () => {
            await startServerWithSchema(
              {
                name: 'kb',
                auth: MCP_AUTH,
                tables: [
                  { name: 'documents', fields: [{ name: 'title', type: 'single-line-text' }] },
                  { name: 'tags', fields: [{ name: 'name', type: 'single-line-text' }] },
                ],
              },
              { freshDatabase: true, env: { MCP_ENABLED: 'true' } }
            )
            await createAuthenticatedAdmin()
            const key = await createApiKey({ name: 'mcp-admin' })
            await mcpClient.connect('http', asApiKey(key.key))
            return mcpClient.listTools()
          })

        const readOnlyHintOf = (name: string) =>
          mcpClient.findTool(tools, name)?.annotations?.readOnlyHint

        await test.step('APP-AI-MCP-ANNOT-007: on each table the verb decides the readOnly hint', async () => {
          for (const table of ['documents', 'tags']) {
            expect(readOnlyHintOf(`kb_${table}_read`)).toBe(true)
            expect(readOnlyHintOf(`kb_${table}_list`)).toBe(true)
            expect(readOnlyHintOf(`kb_${table}_create`)).toBe(false)
            expect(readOnlyHintOf(`kb_${table}_update`)).toBe(false)
            expect(readOnlyHintOf(`kb_${table}_delete`)).toBe(false)
          }
        })
      }

      // ── Story 3: titles, hints and names Claude accepts
      {
        const { tools } =
          await test.step('APP-AI-MCP-ANNOT-REGRESSION-3: a sales app with a table and two manual automations', async () => {
            await startServerWithSchema(
              {
                name: 'sales',
                auth: MCP_AUTH,
                tables: [
                  { name: 'Open Deals', fields: [{ name: 'account', type: 'single-line-text' }] },
                ],
                automations: [
                  manualAutomation(
                    'weekly-digest',
                    'digest_sent',
                    'Send the weekly pipeline digest'
                  ),
                  manualAutomation('archive-record', 'last_archived'),
                ],
              },
              { freshDatabase: true, env: { MCP_ENABLED: 'true' } }
            )
            await createAuthenticatedAdmin()
            const key = await createApiKey({ name: 'mcp-admin' })
            await mcpClient.connect('http', asApiKey(key.key))
            return mcpClient.listTools()
          })

        await test.step('APP-AI-MCP-ANNOT-008: table and automation tools carry titles built from the declared names', async () => {
          expect(titleOf(tools, 'sales_Open_Deals_list')).toBe('List Open Deals')
          expect(titleOf(tools, 'sales_Open_Deals_read')).toBe('Read a record from Open Deals')
          expect(titleOf(tools, 'sales_Open_Deals_create')).toBe('Add a record to Open Deals')
          expect(titleOf(tools, 'sales_Open_Deals_update')).toBe('Change a record in Open Deals')
          expect(titleOf(tools, 'sales_Open_Deals_delete')).toBe('Delete a record from Open Deals')
          expect(titleOf(tools, 'sales_automation_weekly-digest')).toBe(
            'Send the weekly pipeline digest'
          )
          expect(titleOf(tools, 'sales_automation_archive-record')).toBe('Archive record')
        })

        await test.step('APP-AI-MCP-ANNOT-010: every tool, the engine tools included, states a title and its hints; update is destructive', async () => {
          const names = tools.map((tool) => tool.name)
          expect(names.some((name) => name.startsWith('sales_auth_'))).toBe(true)
          expect(names.some((name) => name.startsWith('sales_admin_'))).toBe(true)
          expect(names).toContain('sales_config_read')
          for (const tool of tools) {
            expect.soft(titleOf(tools, tool.name) ?? '', `${tool.name} title`).toMatch(/\S/)
            expect
              .soft(typeof tool.annotations?.readOnlyHint, `${tool.name} readOnlyHint`)
              .toBe('boolean')
            if (tool.annotations?.readOnlyHint === false) {
              expect
                .soft(typeof tool.annotations.destructiveHint, `${tool.name} destructiveHint`)
                .toBe('boolean')
            }
          }
          const hintOf = (name: string) => mcpClient.findTool(tools, name)?.annotations
          expect(hintOf('sales_Open_Deals_update')?.destructiveHint).toBe(true)
          expect(hintOf('sales_Open_Deals_create')?.destructiveHint).toBe(false)
        })
      }

      await test.step('APP-AI-MCP-ANNOT-009: in a French app a table title is French and keeps the table name', async () => {
        await startServerWithSchema(
          {
            name: 'cabinet',
            auth: MCP_AUTH,
            languages: {
              default: 'fr',
              supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
            },
            tables: [{ name: 'Contacts', fields: [{ name: 'email', type: 'email' }] }],
          },
          { freshDatabase: true, env: { MCP_ENABLED: 'true' } }
        )
        await createAuthenticatedAdmin()
        const key = await createApiKey({ name: 'mcp-admin' })
        await mcpClient.connect('http', asApiKey(key.key))
        const { tools } = await mcpClient.listTools()
        expect(titleOf(tools, 'cabinet_Contacts_list')).toBe('Lister Contacts')
        expect(titleOf(tools, 'cabinet_Contacts_delete')).toBe(
          'Supprimer un enregistrement de Contacts'
        )
      })

      await test.step('APP-AI-MCP-ANNOT-014: a console tool title says what it does in the app’s default language', async () => {
        const { tools: frenchTools } = await mcpClient.listTools()
        expect(titleOf(frenchTools, 'cabinet_admin_audit_log_list')).toBe(
          'Console : lister le journal d’audit'
        )
        // Re-boot: the same practice speaking English, its default
        await startServerWithSchema(practice(), {
          freshDatabase: true,
          env: { MCP_ENABLED: 'true' },
        })
        await createAuthenticatedAdmin()
        const englishKey = await createApiKey({ name: 'mcp-admin' })
        await mcpClient.connect('http', asApiKey(englishKey.key))
        const { tools: englishTools } = await mcpClient.listTools()
        expect(titleOf(englishTools, 'cabinet_admin_audit_log_list')).toBe(
          'Console: list the audit log'
        )
      })

      await test.step('APP-AI-MCP-ANNOT-011: long and scoped names fit in 64 characters, stay unique, reach their table and survive a restart', async () => {
        const reviewField = [{ name: 'region_note', type: 'single-line-text' as const }]
        const schema = {
          name: '@acme-holdings/regional-sales-operations-workspace',
          auth: MCP_AUTH,
          tables: [
            { name: NORTH_TABLE, fields: reviewField },
            { name: SOUTH_TABLE, fields: reviewField },
            { name: CHECKLIST_TABLE, fields: reviewField },
          ],
          automations: [manualAutomation(LONG_AUTOMATION, 'forecast_summary_sent')],
        }
        await startServerWithSchema(schema, { freshDatabase: true, env: { MCP_ENABLED: 'true' } })
        await executeQuery(
          `INSERT INTO ${NORTH_TABLE} (region_note) VALUES ('Toronto pipeline up 12%')`
        )
        await executeQuery(
          `INSERT INTO ${SOUTH_TABLE} (region_note) VALUES ('São Paulo pipeline flat')`
        )
        await createAuthenticatedAdmin()
        const key = await createApiKey({ name: 'mcp-admin' })
        await mcpClient.connect('http', asApiKey(key.key))
        const names = (await mcpClient.listTools()).tools.map((tool) => tool.name)
        for (const name of names) {
          expect.soft(name, `${name} fits Claude's tool-name rule`).toMatch(/^[A-Za-z0-9_-]{1,64}$/)
        }
        expect(new Set(names).size).toBe(names.length)
        const prefix = 'acme-holdings_regional-sales-operations-workspace'
        const northList = servedToolName(`${prefix}_${NORTH_TABLE}_list`, 'list')
        const southList = servedToolName(`${prefix}_${SOUTH_TABLE}_list`, 'list')
        for (const operation of ['list', 'read', 'create', 'update', 'delete']) {
          expect(names).toContain(
            servedToolName(`${prefix}_${CHECKLIST_TABLE}_${operation}`, operation)
          )
        }
        expect(names).toContain(servedToolName(`${prefix}_automation_${LONG_AUTOMATION}`))
        const north = JSON.stringify((await mcpClient.callTool(northList, { limit: 10 })).content)
        expect(north).toContain('Toronto pipeline up 12%')
        expect(north).not.toContain('São Paulo pipeline flat')
        const south = JSON.stringify((await mcpClient.callTool(southList, { limit: 10 })).content)
        expect(south).toContain('São Paulo pipeline flat')

        // Re-boot: the restart is what the criterion tests
        await startServerWithSchema(schema, { env: { MCP_ENABLED: 'true' } })
        await mcpClient.connect('http', asApiKey(key.key))
        const restarted = (await mcpClient.listTools()).tools.map((tool) => tool.name)
        expect(restarted.toSorted()).toEqual(names.toSorted())
      })
    }
  )
})
