/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { rm } from 'node:fs/promises'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  configDeclarationsResponseSchema,
  configReflectionResponseSchema,
  configSchemaResponseSchema,
  configVersionResponseSchema,
} from '@/domain/models/api/admin/config'
import { decisionsCatalogResponseSchema } from '@/domain/models/api/admin/decisions'
import { envConfigResponseSchema } from '@/domain/models/api/admin/env'
import { instanceFactsResponseSchema } from '@/domain/models/api/admin/instance'
import { mcpToolsResponseSchema } from '@/domain/models/api/admin/mcp'
import {
  releaseDetailResponseSchema,
  releasesListResponseSchema,
} from '@/domain/models/api/admin/releases'
import { test, expect } from '@/specs/fixtures'
import { MCP_AUTH, asApiKey } from '@/specs/fixtures/mcp'
import {
  checkingServerEnv,
  CURRENT_VERSION,
  expectInstanceReleaseStatus,
  FAKE_VERSION,
  freshHome,
  SESSION_ADVISORY,
  startReleaseServer,
} from '@/specs/helpers/release-host'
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

/**
 * E2E Tests for Configuration and Release Reads over MCP
 *
 * Source: docs/user-stories/as-developer/ai/mcp/server-admin-parity.md
 * Decision: DEC-292
 *
 *   crm_admin_releases_list            → GET /api/admin/releases             (not audited, as the route)
 *   crm_admin_release_read             → GET /api/admin/releases/:hash       (not audited, as the route)
 *   crm_admin_decisions_list           → GET /api/admin/decisions            (not audited, as the route)
 *   crm_admin_glossary_list            → GET /api/admin/glossary             (not audited, as the route)
 *   crm_admin_config_schema            → GET /api/admin/config/schema        (config.schema.queried)
 *   crm_admin_env_list                 → GET /api/admin/env                  (config.env.queried)
 *   crm_admin_instance_read            → GET /api/admin/instance             (not audited, as the route)
 *   crm_admin_mcp_tools_list           → GET /api/admin/mcp/tools            (not audited, as the route)
 *   crm_admin_config_reflection        → GET /api/admin/config/reflection    (not audited, as the route)
 *   crm_admin_config_declarations_list → GET /api/admin/config/declarations  (not audited, as the route)
 *   crm_admin_config_version           → GET /api/admin/config/version       (config.version.queried)
 *
 * Every one of these is a READ of the running configuration (ADR-022 A1). None
 * edits it, and no tool of this family can: there is no config write over MCP
 * here, as there is none over HTTP.
 *
 * Redaction parity is asserted on the two surfaces that carry credential
 * material at rest: the schema reflection (a literal API key in a connection)
 * and the environment viewer (a resolved secret value). The tools answer what
 * the routes answer, so neither ever reaches an MCP client.
 */

const CONFIG_TOOLS = [
  'crm_admin_releases_list',
  'crm_admin_release_read',
  'crm_admin_decisions_list',
  'crm_admin_glossary_list',
  'crm_admin_config_schema',
  'crm_admin_env_list',
  'crm_admin_instance_read',
  'crm_admin_mcp_tools_list',
  'crm_admin_config_reflection',
  'crm_admin_config_declarations_list',
  'crm_admin_config_version',
] as const

// Both canaries are assembled at runtime so the committed source holds no secret-shaped
// literal; the value the server sees is still the realistic live-key shape it must withhold.

/** A literal API key hard-coded in a connection — the schema reflection must never answer it. */
const CONNECTION_KEY_CANARY = ['sk', 'live', 'mcpParityConnectionCanary9341'].join('_')

/** The resolved value of a declared environment variable — the env viewer must never answer it. */
const ENV_VALUE_CANARY = ['sk', 'live', 'mcpParityEnvCanary5517'].join('_')

/**
 * A versioned CRM declaring one table, one connection with a literal key, one
 * required environment variable and two architecture decisions, one superseding
 * the other.
 */
const CONFIG_APP = {
  name: 'crm',
  version: '1.0.0',
  auth: MCP_AUTH,
  tables: [
    {
      name: 'invoices',
      // Every signed-in role reads the invoices, so each is offered their tools.
      permissions: { read: ['admin', 'member', 'viewer'] },
      fields: [
        { id: 1, name: 'number', type: 'single-line-text', required: true },
        { id: 2, name: 'amount', type: 'decimal' },
      ],
    },
  ],
  connections: [
    {
      name: 'stripe',
      type: 'apiKey',
      props: { key: CONNECTION_KEY_CANARY, header: 'X-Api-Key' },
    },
  ],
  env: [
    {
      key: 'STRIPE_API_KEY',
      description: 'Stripe secret key for the billing automation',
      required: true,
    },
  ],
  decisions: [
    {
      id: 'ADR-002',
      title: 'SQLite on the office server',
      status: 'superseded',
      date: '2026-02-27',
      deciders: ['Ines Duval'],
      supersededBy: 'ADR-007',
      touches: ['engine › DATABASE_URL'],
      context: 'The pilot ran on one office PC.',
      decision: 'The engine runs on its SQLite default.',
      consequences: 'Two writers hit the write lock daily.',
    },
    {
      id: 'ADR-007',
      title: 'Postgres for the shared instance',
      status: 'accepted',
      date: '2026-06-01',
      deciders: ['Ines Duval'],
      supersedes: 'ADR-002',
      touches: ['engine › DATABASE_URL'],
      context: 'Fourteen accounts write to the app.',
      decision: 'DATABASE_URL points at a managed Postgres.',
      consequences: 'Backups are the provider job.',
    },
  ],
} as const

const CONFIG_ENV = { MCP_ENABLED: 'true', STRIPE_API_KEY: ENV_VALUE_CANARY } as const

test.describe('US-AI-MCP-SERVER-ADMIN-PARITY-CONFIG: Configuration and release reads', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-ADMINP-CONFIG-001: an admin credential is offered the eleven configuration and release read tools, each read-only',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: the versioned CRM with MCP on
      await startServerWithSchema(CONFIG_APP, { env: CONFIG_ENV })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })

      // WHEN: the admin credential lists its tools
      await mcpClient.connect('http', asApiKey(adminKey))
      const { tools } = await mcpClient.listTools()

      // THEN: the eleven configuration reads are offered, each read-only, non-destructive, idempotent
      expectAdminOffered(mcpClient, tools, CONFIG_TOOLS)
    }
  )

  test(
    'APP-AI-MCP-ADMINP-CONFIG-002: the releases list answers the boot ledger, its first boot marked current with the app version',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: a database that has never carried this app, booted once
      await startServerWithSchema(CONFIG_APP, { env: CONFIG_ENV })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads the releases
      const ledger = decodeOrThrow(releasesListResponseSchema)(
        await callJson(mcpClient, 'crm_admin_releases_list')
      )

      // THEN: one row — the boot that just happened — current, at version 1.0.0
      expect(ledger.total).toBe(1)
      expect(ledger.releases.map((release) => [release.version, release.current])).toEqual([
        ['1.0.0', true],
      ])
    }
  )

  test(
    'APP-AI-MCP-ADMINP-CONFIG-003: reading one release by its config hash or its id answers the same boot, and an unknown or malformed hash is not found',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: the one-boot ledger
      await startServerWithSchema(CONFIG_APP, { env: CONFIG_ENV })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))
      const [boot] = decodeOrThrow(releasesListResponseSchema)(
        await callJson(mcpClient, 'crm_admin_releases_list')
      ).releases

      // WHEN: the admin reads that release by its config hash, then by its id
      const byHash = decodeOrThrow(releaseDetailResponseSchema)(
        await callJson(mcpClient, 'crm_admin_release_read', { hash: boot!.configHash })
      )
      const byId = decodeOrThrow(releaseDetailResponseSchema)(
        await callJson(mcpClient, 'crm_admin_release_read', { hash: boot!.id })
      )

      // THEN: both answer that boot, which has no previous boot — the same body
      // but for `generatedAt`, which stamps each read, as it does on the route
      expect(byHash.id).toBe(boot!.id)
      expect({ ...byId, generatedAt: '' }).toEqual({ ...byHash, generatedAt: '' })
      expect(byHash.previousBootedAt).toBeNull()

      // WHEN: the admin reads a hash no boot has, then a malformed one
      // THEN: both are the same not-found error
      expectIndistinguishableNotFound(
        await mcpClient.callToolRaw('crm_admin_release_read', { hash: 'e33cc7d32a79' }),
        await mcpClient.callToolRaw('crm_admin_release_read', { hash: '../../etc/passwd' })
      )
    }
  )

  test(
    'APP-AI-MCP-ADMINP-CONFIG-004: the decisions list answers every declared decision with its status and the tally by status',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: two decisions, the newer superseding the older
      await startServerWithSchema(CONFIG_APP, { env: CONFIG_ENV })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads the decisions register
      const register = decodeOrThrow(decisionsCatalogResponseSchema)(
        await callJson(mcpClient, 'crm_admin_decisions_list')
      )

      // THEN: both decisions, each with its status and lineage
      expect(register.decisions.map((decision) => [decision.id, decision.status]).sort()).toEqual([
        ['ADR-002', 'superseded'],
        ['ADR-007', 'accepted'],
      ])
      expect(register.decisions.find((decision) => decision.id === 'ADR-007')?.supersedes).toBe(
        'ADR-002'
      )

      // AND: the tally counts one accepted and one superseded
      expect([register.total, register.accepted, register.superseded]).toEqual([2, 1, 1])
    }
  )

  test(
    'APP-AI-MCP-ADMINP-CONFIG-005: the config schema reflects the running app and never answers a literal credential it holds',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: an app whose stripe connection holds a literal API key
      await startServerWithSchema(CONFIG_APP, { env: CONFIG_ENV })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads the config schema
      const result = await mcpClient.callTool('crm_admin_config_schema', {})
      const reflected = decodeOrThrow(configSchemaResponseSchema)(JSON.parse(textOf(result)))

      // THEN: POSITIVE CONTROL FIRST — the app is reflected, its connection included,
      // so the absence below is not an empty answer
      expect(reflected.app['name']).toBe('crm')
      expect(textOf(result)).toContain('stripe')

      // AND: the literal key is redacted, exactly as the route redacts it
      expect(JSON.stringify(result)).not.toContain(CONNECTION_KEY_CANARY)
    }
  )

  test(
    'APP-AI-MCP-ADMINP-CONFIG-006: the environment viewer answers that a declared variable is set and where from, and never its value',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: STRIPE_API_KEY declared and set in the process environment
      await startServerWithSchema(CONFIG_APP, { env: CONFIG_ENV })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads the declared environment
      const result = await mcpClient.callTool('crm_admin_env_list', {})
      const env = decodeOrThrow(envConfigResponseSchema)(JSON.parse(textOf(result)))

      // THEN: the variable is reported set, from the environment
      const stripe = env.variables.find((variable) => variable.key === 'STRIPE_API_KEY')
      expect(stripe).toMatchObject({ required: true, isSet: true, source: 'environment' })

      // AND: its value is nowhere in the answer
      expect(JSON.stringify(result)).not.toContain(ENV_VALUE_CANARY)
    }
  )

  test(
    'APP-AI-MCP-ADMINP-CONFIG-007: the instance facts answer the tables, the key support and the tool counts of the instance',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: an instance with one table and API keys enabled
      await startServerWithSchema(CONFIG_APP, { env: CONFIG_ENV })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads the instance facts
      const facts = decodeOrThrow(instanceFactsResponseSchema)(
        await callJson(mcpClient, 'crm_admin_instance_read')
      )

      // THEN: one table, the invoices table, and API keys enabled
      expect(facts.tableCount).toBe(1)
      expect(facts.tables.map((table) => table.name)).toEqual(['invoices'])
      expect(facts.apiKeysEnabled).toBe(true)

      // AND: the table tools the config exposes are counted
      expect(facts.mcpToolCountTable).toBeGreaterThan(0)
    }
  )

  test(
    'APP-AI-MCP-ADMINP-CONFIG-008: the console tools listing answers what the tools endpoint answers, narrowed by category',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page, startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: an app exposing the invoices table tools
      await startServerWithSchema(CONFIG_APP, { env: CONFIG_ENV })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads the table tools the config exposes
      const listing = decodeOrThrow(mcpToolsResponseSchema)(
        await callJson(mcpClient, 'crm_admin_mcp_tools_list', { category: 'table' })
      )

      // THEN: the invoices tools are listed, and only table tools
      expect(listing.tools.map((tool) => tool.name)).toContain('crm_invoices_list')
      expect(listing.tools.every((tool) => tool.category === 'table')).toBe(true)

      // AND: it is the tools endpoint body for the same category
      const fromRoute = await (await page.request.get('/api/admin/mcp/tools?category=table')).json()
      expect(listing).toEqual(fromRoute)

      // WHEN: the admin asks for a category that does not exist
      const refused = await mcpClient.callToolRaw('crm_admin_mcp_tools_list', {
        category: 'secrets',
      })

      // THEN: refused as invalid arguments, as the route refuses it
      expect(rpcErrorOf(refused)?.message).toMatch(/category/i)
    }
  )

  test(
    'APP-AI-MCP-ADMINP-CONFIG-009: the config reflection answers the app as JSON with its declaration counts and no credential',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: one table and one connection declared
      await startServerWithSchema(CONFIG_APP, { env: CONFIG_ENV })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads the config reflection
      const result = await mcpClient.callTool('crm_admin_config_reflection', {})
      const reflection = decodeOrThrow(configReflectionResponseSchema)(JSON.parse(textOf(result)))

      // THEN: the app JSON names the app, and the counts match what is declared
      expect((JSON.parse(reflection.appJson) as { readonly name: string }).name).toBe('crm')
      expect([reflection.tableCount, reflection.connectionCount]).toEqual([1, 1])

      // AND: the literal connection key is not in it
      expect(JSON.stringify(result)).not.toContain(CONNECTION_KEY_CANARY)
    }
  )

  test(
    'APP-AI-MCP-ADMINP-CONFIG-010: the declarations list answers the declarations of one family, and an unknown family is refused',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: one table and one connection declared
      await startServerWithSchema(CONFIG_APP, { env: CONFIG_ENV })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin lists the table declarations
      const tables = decodeOrThrow(configDeclarationsResponseSchema)(
        await callJson(mcpClient, 'crm_admin_config_declarations_list', { family: 'tables' })
      )

      // THEN: the invoices table, and only table declarations
      expect(tables.declarations.map((row) => [row.family, row.label])).toEqual([
        ['tables', 'invoices'],
      ])

      // WHEN: the admin asks for a family the config cannot have
      const refused = await mcpClient.callToolRaw('crm_admin_config_declarations_list', {
        family: 'secrets',
      })

      // THEN: refused as invalid arguments, naming the valid families
      expect(rpcErrorOf(refused)?.message).toMatch(/family/i)
    }
  )

  test(
    'APP-AI-MCP-ADMINP-CONFIG-011: the config version answers the engine version, runtime and start time the version endpoint answers',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page, startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: the running CRM
      await startServerWithSchema(CONFIG_APP, { env: CONFIG_ENV })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads the config version
      const version = decodeOrThrow(configVersionResponseSchema)(
        await callJson(mcpClient, 'crm_admin_config_version')
      )

      // THEN: it is the version endpoint answer — same engine, same runtime, same start
      const fromRoute = decodeOrThrow(configVersionResponseSchema)(
        await (await page.request.get('/api/admin/config/version')).json()
      )
      expect(version).toEqual(fromRoute)
      expect(version.version.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-AI-MCP-ADMINP-CONFIG-012: member and viewer credentials are not offered the configuration reads and are refused by name without a credential in the answer',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      mcpClient,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: member and viewer keys, then the admin
      await startServerWithSchema(CONFIG_APP, { env: CONFIG_ENV })
      const keys = await mintLesserKeys({
        createAuthenticatedMember,
        createAuthenticatedViewer,
        createApiKey,
      })
      const { adminId } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })

      // WHEN: each lesser credential lists its tools and calls every configuration read by name
      // THEN: none is offered, every call is refused, and no refusal carries config content
      await expectHiddenAndRefusedForLesserRoles(mcpClient, keys, {
        calls: CONFIG_TOOLS.map((name) =>
          name === 'crm_admin_release_read'
            ? ([name, { hash: 'e33cc7d32a79' }] as const)
            : ([name, {}] as const)
        ),
        positiveControl: 'crm_invoices_list',
        secrets: [CONNECTION_KEY_CANARY, ENV_VALUE_CANARY, 'Postgres for the shared instance'],
      })

      // AND: no read was recorded
      expect(await readAuditOf(page.request, adminId)).toEqual([])
    }
  )

  test(
    'APP-AI-MCP-ADMINP-CONFIG-013: the schema, environment and version reads write the events their endpoints write, over MCP, and the eight others write none',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page, startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: the admin connected
      await startServerWithSchema(CONFIG_APP, { env: CONFIG_ENV })
      const { adminId, adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))
      const [boot] = decodeOrThrow(releasesListResponseSchema)(
        await callJson(mcpClient, 'crm_admin_releases_list')
      ).releases

      // WHEN: the admin calls each of the other ten configuration reads once
      for (const name of CONFIG_TOOLS) {
        if (name === 'crm_admin_releases_list') continue
        await mcpClient.callTool(
          name,
          name === 'crm_admin_release_read' ? { hash: boot!.configHash } : {}
        )
      }

      // THEN: exactly three events — schema, environment, version — each the
      // action its endpoint writes, every one stamped as an MCP read
      const audit = await readAuditOf(page.request, adminId)
      expect(audit.map((entry) => [entry.action, entry.transport]).sort()).toEqual([
        ['config.env.queried', 'mcp'],
        ['config.schema.queried', 'mcp'],
        ['config.version.queried', 'mcp'],
      ])
    }
  )

  test(
    'APP-AI-MCP-ADMINP-CONFIG-014: the instance facts answer the engine version and its release status as the endpoint does, and a member or viewer credential is refused without either',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      mcpClient,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: an instance a published advisory covers, with a member's and a
      // viewer's key, then the admin's
      const release = await startReleaseServer({
        withChecksum: false,
        advisories: [SESSION_ADVISORY],
      })
      const home = await freshHome()
      try {
        await startServerWithSchema(CONFIG_APP, {
          mode: 'spawn',
          env: { ...CONFIG_ENV, ...checkingServerEnv(release, home) },
        })
        const keys = await mintLesserKeys({
          createAuthenticatedMember,
          createAuthenticatedViewer,
          createApiKey,
        })
        const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
        const endpoint = await expectInstanceReleaseStatus(page.request, 'security-update')

        // WHEN: the admin reads the instance facts over MCP
        await mcpClient.connect('http', asApiKey(adminKey))
        const facts = (await callJson(mcpClient, 'crm_admin_instance_read')) as Readonly<
          Record<string, unknown>
        >

        // THEN: the engine, the status and the advisory are the endpoint's own
        expect(facts).toMatchObject({
          engineVersion: CURRENT_VERSION,
          releaseStatus: 'security-update',
          releaseCheckedAt: endpoint['releaseCheckedAt'],
          latestVersion: FAKE_VERSION,
          securityAdvisories: [
            { id: 'GHSA-r7q2-4m8x-9vfc', severity: 'high', fixedIn: FAKE_VERSION },
          ],
        })

        // AND: neither lesser credential is offered the tool or told a word of it
        await expectHiddenAndRefusedForLesserRoles(mcpClient, keys, {
          calls: [['crm_admin_instance_read', {}]],
          positiveControl: 'crm_invoices_list',
          secrets: ['GHSA-r7q2-4m8x-9vfc', FAKE_VERSION],
        })
      } finally {
        await release.close()
        await rm(home, { recursive: true, force: true })
      }
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-ADMINP-CONFIG-REGRESSION: an admin inspects what the instance runs over MCP without a credential leaving the server',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      mcpClient,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // An instance a published advisory covers, checked against a stand-in host
      const release = await startReleaseServer({
        withChecksum: false,
        advisories: [SESSION_ADVISORY],
      })
      const home = await freshHome()
      try {
        // GIVEN: member and viewer keys, then the admin
        await startServerWithSchema(CONFIG_APP, {
          mode: 'spawn',
          env: { ...CONFIG_ENV, ...checkingServerEnv(release, home) },
        })
        const keys = await mintLesserKeys({
          createAuthenticatedMember,
          createAuthenticatedViewer,
          createApiKey,
        })
        const { adminId, adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })

        await test.step('APP-AI-MCP-ADMINP-CONFIG-012: member and viewer credentials are not offered the configuration reads', async () => {
          await expectHiddenAndRefusedForLesserRoles(mcpClient, keys, {
            calls: [
              ['crm_admin_config_schema', {}],
              ['crm_admin_env_list', {}],
            ],
            positiveControl: 'crm_invoices_list',
            secrets: [CONNECTION_KEY_CANARY, ENV_VALUE_CANARY],
          })
          expect(await readAuditOf(page.request, adminId)).toEqual([])
        })

        await mcpClient.connect('http', asApiKey(adminKey))

        await test.step('APP-AI-MCP-ADMINP-CONFIG-001: an admin credential is offered the eleven configuration and release read tools', async () => {
          const { tools } = await mcpClient.listTools()
          expectAdminOffered(mcpClient, tools, CONFIG_TOOLS)
        })

        const [boot] = decodeOrThrow(releasesListResponseSchema)(
          await callJson(mcpClient, 'crm_admin_releases_list')
        ).releases

        await test.step('APP-AI-MCP-ADMINP-CONFIG-002: the releases list answers the boot ledger', async () => {
          expect(boot!.current).toBe(true)
          expect(boot!.version).toBe('1.0.0')
        })

        await test.step('APP-AI-MCP-ADMINP-CONFIG-003: reading one release by its config hash answers that boot', async () => {
          const detail = decodeOrThrow(releaseDetailResponseSchema)(
            await callJson(mcpClient, 'crm_admin_release_read', { hash: boot!.configHash })
          )
          expect(detail.id).toBe(boot!.id)
        })

        await test.step('APP-AI-MCP-ADMINP-CONFIG-004: the decisions list answers every declared decision', async () => {
          const register = decodeOrThrow(decisionsCatalogResponseSchema)(
            await callJson(mcpClient, 'crm_admin_decisions_list')
          )
          expect(register.total).toBe(2)
        })

        await test.step('APP-AI-MCP-ADMINP-CONFIG-005: the config schema never answers a literal credential', async () => {
          const result = await mcpClient.callTool('crm_admin_config_schema', {})
          expect(textOf(result)).toContain('stripe')
          expect(JSON.stringify(result)).not.toContain(CONNECTION_KEY_CANARY)
        })

        await test.step('APP-AI-MCP-ADMINP-CONFIG-006: the environment viewer never answers a value', async () => {
          const result = await mcpClient.callTool('crm_admin_env_list', {})
          decodeOrThrow(envConfigResponseSchema)(JSON.parse(textOf(result)))
          expect(JSON.stringify(result)).not.toContain(ENV_VALUE_CANARY)
        })

        await test.step('APP-AI-MCP-ADMINP-CONFIG-007: the instance facts answer the tables of the instance', async () => {
          const facts = decodeOrThrow(instanceFactsResponseSchema)(
            await callJson(mcpClient, 'crm_admin_instance_read')
          )
          expect(facts.tables.map((table) => table.name)).toEqual(['invoices'])
        })

        await test.step('APP-AI-MCP-ADMINP-CONFIG-008: the console tools listing answers what the tools endpoint answers', async () => {
          const listing = decodeOrThrow(mcpToolsResponseSchema)(
            await callJson(mcpClient, 'crm_admin_mcp_tools_list', { category: 'table' })
          )
          expect(listing.tools.map((tool) => tool.name)).toContain('crm_invoices_list')
        })

        await test.step('APP-AI-MCP-ADMINP-CONFIG-009: the config reflection answers the app with its declaration counts', async () => {
          const reflection = decodeOrThrow(configReflectionResponseSchema)(
            await callJson(mcpClient, 'crm_admin_config_reflection')
          )
          expect(reflection.tableCount).toBe(1)
        })

        await test.step('APP-AI-MCP-ADMINP-CONFIG-010: the declarations list answers the declarations of one family', async () => {
          const tables = decodeOrThrow(configDeclarationsResponseSchema)(
            await callJson(mcpClient, 'crm_admin_config_declarations_list', { family: 'tables' })
          )
          expect(tables.declarations.map((row) => row.label)).toEqual(['invoices'])
        })

        await test.step('APP-AI-MCP-ADMINP-CONFIG-011: the config version answers the engine version and runtime', async () => {
          const version = decodeOrThrow(configVersionResponseSchema)(
            await callJson(mcpClient, 'crm_admin_config_version')
          )
          expect(version.version.length).toBeGreaterThan(0)
        })

        await test.step('APP-AI-MCP-ADMINP-CONFIG-013: the schema, environment and version reads write their endpoint events over MCP', async () => {
          const audit = await readAuditOf(page.request, adminId)
          expect(audit.map((entry) => [entry.action, entry.transport]).sort()).toEqual([
            ['config.env.queried', 'mcp'],
            ['config.schema.queried', 'mcp'],
            ['config.version.queried', 'mcp'],
          ])
        })

        await test.step('APP-AI-MCP-ADMINP-CONFIG-014: the instance facts answer the engine and its releases as the endpoint does, and no lesser credential learns either', async () => {
          const endpoint = await expectInstanceReleaseStatus(page.request, 'security-update')
          expect(await callJson(mcpClient, 'crm_admin_instance_read')).toMatchObject({
            engineVersion: CURRENT_VERSION,
            releaseStatus: 'security-update',
            releaseCheckedAt: endpoint['releaseCheckedAt'],
            latestVersion: FAKE_VERSION,
            securityAdvisories: [
              { id: 'GHSA-r7q2-4m8x-9vfc', severity: 'high', fixedIn: FAKE_VERSION },
            ],
          })
          await expectHiddenAndRefusedForLesserRoles(mcpClient, keys, {
            calls: [['crm_admin_instance_read', {}]],
            positiveControl: 'crm_invoices_list',
            secrets: ['GHSA-r7q2-4m8x-9vfc', FAKE_VERSION],
          })
        })
      } finally {
        await release.close()
        await rm(home, { recursive: true, force: true })
      }
    }
  )
})
