/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { MCP_AUTH, asApiKey } from '@/specs/fixtures/mcp'

// Stays on the spawned server: its steps vary MCP environment variables validated and read at boot, which only the spawned CLI runs.

/**
 * E2E Tests for the Config Read Tools over HTTP (`{app}_config_*`)
 *
 * Source: docs/user-stories/as-developer/ai/mcp/server-config-tools.md
 * US: US-AI-MCP-SERVER-CONFIG-TOOLS
 *
 * ADR-022 authorises four read-only tools — the booted configuration, its validation findings,
 * its JSON Schema, and its run state — over any transport. This file covers the HTTP half:
 * admin-only behind the existing MCP authentication, with every secret redacted. The stdio half
 * is `specs/cli/commands/mcp.spec.ts` (`US-CLI-COMMANDS-MCP`).
 *
 * Redaction is a CONDITION of that authorisation: no secret of the configuration is ever in an
 * answer. `-003` asserts it.
 */

const CONFIG_TOOLS = [
  'crm_config_read',
  'crm_config_validate',
  'crm_config_schema',
  'crm_config_status',
] as const

/** Shaped like a hardcoded key and built when the test runs, so that no file holds one. */
const HARDCODED_KEY = ['sk', 'live', 'NotARealKeyConfigTools'].join('_')

/**
 * The app every spec here boots: `auth` because `MCP_ENABLED=true` requires it,
 * plus three `env[]` entries that exercise the redactor's three branches in one
 * read — a `$env` reference that MUST survive, a hardcoded literal that MUST
 * NOT, and an explicit `secret: false` opt-out that comes back verbatim.
 */
const CONFIG_TOOLS_APP = {
  name: 'crm',
  version: '3.1.0',
  auth: MCP_AUTH,
  env: [
    {
      key: 'UPSTREAM_TOKEN',
      description: 'Token forwarded to the dispatch API',
      default: '$env.DISPATCH_TOKEN',
    },
    {
      key: 'LEGACY_API_KEY',
      description: 'Hardcoded during the 2024 migration, still read by one automation',
      default: HARDCODED_KEY,
    },
    {
      key: 'DISPATCH_PORT',
      description: 'Port the dispatch API listens on',
      default: '8443',
      secret: false,
    },
  ],
  tables: [
    {
      name: 'visits',
      // Every caller whose role may read it is offered `crm_visits_list` and
      // its siblings, with no AI-specific key. Three specs below use
      // `crm_visits_list` as the POSITIVE CONTROL for an absence: with no
      // user-defined tool in the same list, "no config tool is visible" would
      // pass just as happily against an empty catalogue.
      fields: [
        { id: 1, name: 'site', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'visited_on', type: 'date' as const },
      ],
    },
  ],
} as const

/** Parse a tool result — every Sovrium MCP tool answers `content[0].text` as JSON. */
function payloadOf(result: {
  readonly content: ReadonlyArray<{ readonly text?: string }>
}): Record<string, unknown> {
  const text = result.content[0]?.text
  expect(text, 'tool result carried no text content').toBeDefined()
  return JSON.parse(text as string) as Record<string, unknown>
}

test.describe('US-AI-MCP-SERVER-CONFIG-TOOLS: Expose the booted configuration, its findings, its schema and its run state as read-only MCP tools', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-CONFIG-001: an admin client sees all four config tools, each annotated readOnlyHint',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: An MCP-enabled instance and an admin caller
      await startServerWithSchema(CONFIG_TOOLS_APP, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })

      // WHEN: The admin lists tools
      await mcpClient.connect('http', asApiKey(adminKey.key))
      const { tools } = await mcpClient.listTools()

      // THEN: All four are present, namespaced by `app.name` like every other tool
      for (const name of CONFIG_TOOLS) {
        expect(mcpClient.findTool(tools, name), `${name} missing from tools/list`).toBeDefined()
      }

      // AND: Each declares itself read-only: no tool here can change what the instance runs, and
      // the annotation is where a client reads that before deciding whether to ask permission.
      for (const name of CONFIG_TOOLS) {
        expect(mcpClient.findTool(tools, name)?.annotations?.readOnlyHint, name).toBe(true)
      }
    }
  )

  test(
    'APP-AI-MCP-CONFIG-002: a member-role client never sees the config tools and cannot call one by name',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedMember, createApiKey }) => {
      // GIVEN: The same instance, reached by a member rather than an admin. `filterToolsForRole`
      // withholds the `_config_` family by its name, as it does the `_auth_` and `_system_` ones:
      // the viewer's mutating-tool filter would not, since `crm_config_read` ends in `_read`.
      await startServerWithSchema(CONFIG_TOOLS_APP, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedMember()
      const memberKey = await createApiKey({ name: 'mcp-member' })

      // WHEN: The member lists tools
      await mcpClient.connect('http', asApiKey(memberKey.key))
      const { tools } = await mcpClient.listTools()

      // THEN: None of the four is offered
      const visible = tools.filter((tool) => tool.name.includes('_config_'))
      expect(visible.map((tool) => tool.name)).toEqual([])

      // AND: POSITIVE CONTROL — the list is populated and matchable. Without this
      //      the assertion above passes just as well against an empty list, which
      //      is what an authentication failure produces.
      expect(mcpClient.findTool(tools, 'crm_visits_list')).toBeDefined()

      // AND: Hiding is not the enforcement. Calling the tool by name — which a
      //      client that read another instance's list can do — is refused too.
      const denied = await mcpClient.callToolRaw('crm_config_read', {})
      expect('error' in denied ? denied.error : denied).toBeDefined()
      expect(JSON.stringify(denied)).not.toContain(HARDCODED_KEY)
    }
  )

  test(
    'APP-AI-MCP-CONFIG-003: `crm_config_read` redacts a hardcoded secret and preserves the $env token beside it',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: An instance whose `env[]` carries all three redaction cases
      await startServerWithSchema(CONFIG_TOOLS_APP, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })

      // WHEN: The admin asks what the instance booted from
      await mcpClient.connect('http', asApiKey(adminKey.key))
      const payload = payloadOf(await mcpClient.callTool('crm_config_read', {}))

      // THEN: The config comes back, identified and hashed
      const config = payload.config as Record<string, unknown>
      expect(config.name).toBe('crm')
      expect(config.version).toBe('3.1.0')
      expect(typeof payload.configHash).toBe('string')

      // AND: A `$env.X` token SURVIVES. A variable name is not a credential, and it
      //      is what tells the operator which variable feeds the field — stripping
      //      it would be a regression, not a hardening.
      const env = config.env as ReadonlyArray<Record<string, unknown>>
      const byKey = (key: string) => env.find((entry) => entry.key === key)
      expect(byKey('UPSTREAM_TOKEN')?.default).toBe('$env.DISPATCH_TOKEN')

      // AND: A hardcoded literal does not — anywhere in the payload, not merely at
      //      the path it was declared on
      expect(byKey('LEGACY_API_KEY')?.default).not.toBe(HARDCODED_KEY)
      expect(JSON.stringify(payload)).not.toContain(HARDCODED_KEY)

      // AND: An explicit `secret: false` opt-out reads verbatim — the redactor's
      //      polarity is safe-by-omission, so an author who knows a default is
      //      harmless says so and gets it back
      expect(byKey('DISPATCH_PORT')?.default).toBe('8443')

      // AND: Structure is preserved — only string leaves are replaced, which is
      //      what the console's count badges and any tree reader depend on
      expect(env).toHaveLength(3)
      expect(config.tables as readonly unknown[]).toHaveLength(1)
    }
  )

  test(
    'APP-AI-MCP-CONFIG-004: `crm_config_validate` reports the booted config valid with an empty findings list',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: An instance that booted, which means its config decoded
      await startServerWithSchema(CONFIG_TOOLS_APP, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })

      // WHEN: The admin asks whether the config still validates
      await mcpClient.connect('http', asApiKey(adminKey.key))
      const payload = payloadOf(await mcpClient.callTool('crm_config_validate', {}))

      // THEN: The verdict speaks `sovrium validate --json`'s vocabulary exactly —
      //       three keys, one shape, so a caller that ASKED and a caller that was
      //       TOLD by the status file do not need two parsers
      expect(payload.valid).toBe(true)
      expect(payload.findings).toEqual([])
      expect(Array.isArray(payload.notices)).toBe(true)
    }
  )

  test(
    'APP-AI-MCP-CONFIG-005: `crm_config_schema` answers the index of the top-level keys within 4,096 bytes with no path, and the sub-schema for a dotted path',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: An MCP-enabled instance and an admin caller
      await startServerWithSchema(CONFIG_TOOLS_APP, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(adminKey.key))

      // WHEN: The schema is requested with no path
      const whole = payloadOf(await mcpClient.callTool('crm_config_schema', {}))

      // THEN: Over HTTP as over stdio it is the index of the top-level keys,
      //       within one answer, never the document (`sovrium schema` prints that)
      expect(Buffer.byteLength(JSON.stringify(whole), 'utf-8')).toBeLessThanOrEqual(4096)
      expect(whole.$id).toBeUndefined()
      expect(JSON.stringify(whole)).toContain('"tables"')
      expect(whole.partial).toBeDefined()

      // WHEN: A dotted config path narrows it
      const narrowed = payloadOf(await mcpClient.callTool('crm_config_schema', { path: 'tables' }))

      // THEN: The argument was honoured — the node of `tables`, not the index again.
      //       "Returns an object" would pass against a tool that ignored `path`.
      expect(narrowed).not.toEqual(whole)
      expect(JSON.stringify(narrowed)).toContain('fields')

      // WHEN: An unresolvable path is asked for
      const refused = await mcpClient.callToolRaw('crm_config_schema', { path: 'tables.nosuchkey' })

      // THEN: It is refused with the keys that DO resolve, rather than with an empty
      //       object a caller would read as "tables declares nothing"
      const text = JSON.stringify(refused)
      expect(text).toContain('nosuchkey')
      expect(text).toContain('fields')
    }
  )

  test(
    'APP-AI-MCP-CONFIG-006: `crm_config_status` returns the running instance state from status.json',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: A booted instance, which by definition has published a status file
      await startServerWithSchema(CONFIG_TOOLS_APP, { env: { MCP_ENABLED: 'true' } })
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })

      // WHEN: The admin asks what the instance is doing NOW
      await mcpClient.connect('http', asApiKey(adminKey.key))
      const payload = payloadOf(await mcpClient.callTool('crm_config_status', {}))

      // THEN: The live document comes back — a server answering this request is by
      //       construction `serving`, and `not-running` here would mean the tool
      //       read the wrong lock directory
      expect(payload.state).toBe('serving')
      expect(typeof payload.seq).toBe('number')
      expect(typeof payload.pid).toBe('number')
      expect(typeof payload.port).toBe('number')

      // AND: `configHash` is the same value the server publishes as `X-Sovrium-Config`,
      //      which is what lets an AI decide whether its edit is the one running
      expect(typeof payload.configHash).toBe('string')
      expect((payload.configHash as string).length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-AI-MCP-CONFIG-007: no config WRITE tool is ever listed on HTTP, while the read tools prove the list matchable',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: An admin caller — the most privileged role there is — and the env
      //        flag that enables write tools on stdio, set here on HTTP, where it must be inert:
      //        the write tools exist on stdio alone.
      await startServerWithSchema(CONFIG_TOOLS_APP, {
        env: { MCP_ENABLED: 'true', MCP_CONFIG_WRITE: '1' },
      })
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })

      // WHEN: The admin lists tools
      await mcpClient.connect('http', asApiKey(adminKey.key))
      const { tools } = await mcpClient.listTools()
      const names = tools.map((tool) => tool.name)

      // THEN: None of the four write tool names is present. They are "refused at
      //       parse time, not on call" — there is no endpoint to reach and no flag
      //       an operator can flip by accident.
      for (const writeTool of [
        'config_list_files',
        'config_read_file',
        'config_write_file',
        'config_undo',
      ]) {
        expect(
          names.filter((name) => name.includes(writeTool)),
          `${writeTool} is listed on HTTP — A8 surface 10 is stdio-only`
        ).toEqual([])
      }

      // AND: POSITIVE CONTROL — this same list DOES carry the read tools, so the
      //      absence above is an absence in a populated, matchable list rather than
      //      in an empty one. Every negative on this surface needs this.
      expect(mcpClient.findTool(tools, 'crm_config_read')).toBeDefined()
      expect(mcpClient.findTool(tools, 'crm_visits_list')).toBeDefined()
    }
  )

  test(
    'APP-AI-MCP-CONFIG-008: a user-defined table named `config` is refused by name instead of shadowing a config tool',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A config declaring a table called exactly `config` — which compiles
      //        to `crm_config_read`, the same name as the config tool.
      //        Two tools cannot answer to one name; whichever resolver runs first
      //        wins and the other is silently unreachable.
      const shadowing = {
        ...CONFIG_TOOLS_APP,
        tables: [
          {
            name: 'config',
            fields: [{ id: 1, name: 'setting', type: 'single-line-text' as const }],
          },
        ],
      }

      // WHEN: The instance is asked to boot with MCP enabled
      // THEN: It refuses, naming the offending table. Refusing loudly is the only
      //       option that never silently drops either the operator's data tool or
      //       the config tool — the same reason `isReservedInternalPrefix`
      //       refuses `auth_*` and `system_*` table names.
      await expect(
        startServerWithSchema(shadowing, { env: { MCP_ENABLED: 'true' } })
      ).rejects.toThrow(/config/i)
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ONE optimized workflow covering every @spec behaviour above as a test.step.
  // ==========================================================================

  test(
    'APP-AI-MCP-CONFIG-REGRESSION: an admin reads, validates, schemas and statuses one instance while a member sees none of it',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      createAuthenticatedMember,
      startServerWithSchema,
      mcpClient,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      test.setTimeout(90_000)

      // GIVEN: One MCP-enabled instance with the write flag set, so the HTTP
      //        parse-time refusal of surface 10 is exercised in the same run
      await startServerWithSchema(CONFIG_TOOLS_APP, {
        env: { MCP_ENABLED: 'true', MCP_CONFIG_WRITE: '1' },
      })
      await createAuthenticatedAdmin()
      const adminKey = await createApiKey({ name: 'mcp-admin' })
      await mcpClient.connect('http', asApiKey(adminKey.key))
      const { tools } = await mcpClient.listTools()

      await test.step('APP-AI-MCP-CONFIG-001: admin sees four read-only config tools', async () => {
        for (const name of CONFIG_TOOLS) {
          expect(mcpClient.findTool(tools, name), name).toBeDefined()
          expect(mcpClient.findTool(tools, name)?.annotations?.readOnlyHint, name).toBe(true)
        }
      })

      await test.step('APP-AI-MCP-CONFIG-007: no write tool is listed on HTTP', async () => {
        const names = tools.map((tool) => tool.name)
        expect(names.filter((name) => name.includes('config_write_file'))).toEqual([])
        expect(names.filter((name) => name.includes('config_undo'))).toEqual([])
        expect(mcpClient.findTool(tools, 'crm_visits_list')).toBeDefined()
      })

      await test.step('APP-AI-MCP-CONFIG-003: _config_read redacts the literal, keeps the $env token', async () => {
        const payload = payloadOf(await mcpClient.callTool('crm_config_read', {}))
        const env = (payload.config as Record<string, unknown>).env as ReadonlyArray<
          Record<string, unknown>
        >
        expect(env.find((entry) => entry.key === 'UPSTREAM_TOKEN')?.default).toBe(
          '$env.DISPATCH_TOKEN'
        )
        expect(env.find((entry) => entry.key === 'DISPATCH_PORT')?.default).toBe('8443')
        expect(JSON.stringify(payload)).not.toContain(HARDCODED_KEY)
      })

      await test.step('APP-AI-MCP-CONFIG-004: _config_validate reports the booted config valid', async () => {
        const payload = payloadOf(await mcpClient.callTool('crm_config_validate', {}))
        expect(payload.valid).toBe(true)
        expect(payload.findings).toEqual([])
      })

      await test.step('APP-AI-MCP-CONFIG-005: _config_schema with no path is the index, and narrows', async () => {
        const whole = payloadOf(await mcpClient.callTool('crm_config_schema', {}))
        expect(whole.$id).toBeUndefined()
        expect(whole.partial).toBeDefined()
        const narrowed = payloadOf(
          await mcpClient.callTool('crm_config_schema', { path: 'tables' })
        )
        expect(narrowed).not.toEqual(whole)
        expect(JSON.stringify(narrowed)).toContain('fields')
      })

      await test.step('APP-AI-MCP-CONFIG-006: _config_status reports the live instance serving', async () => {
        const payload = payloadOf(await mcpClient.callTool('crm_config_status', {}))
        expect(payload.state).toBe('serving')
        expect(typeof payload.port).toBe('number')
      })

      await test.step('APP-AI-MCP-CONFIG-002: a member sees none of them and cannot call one', async () => {
        await createAuthenticatedMember()
        const memberKey = await createApiKey({ name: 'mcp-member' })
        await mcpClient.connect('http', asApiKey(memberKey.key))
        const memberTools = await mcpClient.listTools()
        expect(memberTools.tools.filter((tool) => tool.name.includes('_config_'))).toEqual([])
        expect(mcpClient.findTool(memberTools.tools, 'crm_visits_list')).toBeDefined()
        const denied = await mcpClient.callToolRaw('crm_config_read', {})
        expect(JSON.stringify(denied)).not.toContain(HARDCODED_KEY)
      })

      // LAST, and deliberately so: this step's whole assertion is that a boot
      // FAILS, which leaves no server behind for a later step to talk to. The
      // config it boots collides `crm_config_read` between a user table and the
      // tool every step above just used, so the refusal is what keeps all of
      // them reachable at once.
      await test.step('APP-AI-MCP-CONFIG-008: a table named `config` is refused instead of shadowing a config tool', async () => {
        await expect(
          startServerWithSchema(
            {
              ...CONFIG_TOOLS_APP,
              tables: [
                {
                  name: 'config',
                  fields: [{ id: 1, name: 'setting', type: 'single-line-text' as const }],
                },
              ],
            },
            { env: { MCP_ENABLED: 'true' } }
          )
        ).rejects.toThrow(/config/i)
      })
    }
  )
})
