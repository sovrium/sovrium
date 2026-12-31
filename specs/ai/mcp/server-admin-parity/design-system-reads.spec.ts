/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  brandFacetResponseSchema,
  componentTypeDetailSchema,
  componentTypeListResponseSchema,
  componentTypeOptionsResponseSchema,
  designCoverageResponseSchema,
  designSystemDocumentSchema,
  designSystemExportsResponseSchema,
  designTokenFacetResponseSchema,
  designZonesResponseSchema,
  fieldTypeListResponseSchema,
  flatTokensResponseSchema,
  guidanceListResponseSchema,
  designSystemBundleManifestSchema,
  typeLadderResponseSchema,
  usageResponseSchema,
} from '@/domain/models/api/admin/design-system'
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

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Design System Reads over MCP
 *
 * Source: docs/user-stories/as-developer/ai/mcp/server-admin-parity.md
 * Decision: DEC-292
 *
 *   crm_admin_design_system_json           → GET /api/admin/design-system.json               (config.design.queried)
 *   crm_admin_design_system_markdown       → GET /api/admin/design-system.md                 (config.design.queried)
 *   crm_admin_design_system_specimen_rows  → GET /api/admin/design-system/specimen-rows      (not audited, as the route)
 *   crm_admin_design_system_shares_list    → GET /api/admin/design-system/shares             (not audited, as the route)
 *   crm_admin_design_system_tokens         → GET /api/admin/design-system/tokens             (not audited, as the route)
 *   crm_admin_design_system_guidance       → GET /api/admin/design-system/guidance           (not audited, as the route)
 *   crm_admin_design_system_coverage       → GET /api/admin/design-system/coverage           (not audited, as the route)
 *   crm_admin_design_system_exports        → GET /api/admin/design-system/exports            (not audited, as the route)
 *   crm_admin_design_system_usage          → GET /api/admin/design-system/usage              (not audited, as the route)
 *   crm_admin_design_system_brand          → GET /api/admin/design-system/brand              (not audited, as the route)
 *   crm_admin_design_system_zones          → GET /api/admin/design-system/zones              (not audited, as the route)
 *   crm_admin_design_system_type_ladder    → GET /api/admin/design-system/type-ladder        (not audited, as the route)
 *   crm_admin_design_system_bundle         → GET /api/admin/design-system/bundle
 *   crm_admin_design_system_bundle_file    → GET /api/admin/design-system/bundle/file
 *   crm_admin_design_system_css            → GET /api/admin/design-system.css
 *
 * There is no class-provenance read (`crm_admin_design_system_provenance`): shadcn/ui is the
 * design system, and `-014` asserts that no such tool is offered.
 *   crm_admin_component_types_list         → GET /api/admin/schema/component-types           (config.design.queried)
 *   crm_admin_component_type_read          → GET /api/admin/schema/component-types/:type     (not audited, as the route)
 *   crm_admin_component_type_options       → GET /api/admin/schema/component-types/:type/options (not audited, as the route)
 *   crm_admin_field_types_list             → GET /api/admin/schema/field-types               (not audited, as the route)
 *
 * The share mint and revoke beside the share list are actions and are not
 * mirrored; neither is the anonymous share reader, which is not an admin route.
 * Three of these reads are asserted against the route's own answer: the
 * markdown export, which is text rather than a JSON wire schema, and the
 * specimen rows and the share list, whose tool and endpoint are one registry
 * entry, so equality with the endpoint is the parity the tool promises.
 */

const DESIGN_TOOLS = [
  'crm_admin_design_system_json',
  'crm_admin_design_system_markdown',
  'crm_admin_design_system_specimen_rows',
  'crm_admin_design_system_shares_list',
  'crm_admin_design_system_tokens',
  'crm_admin_design_system_guidance',
  'crm_admin_design_system_coverage',
  'crm_admin_design_system_exports',
  'crm_admin_design_system_usage',
  'crm_admin_design_system_brand',
  'crm_admin_design_system_zones',
  'crm_admin_design_system_type_ladder',
  'crm_admin_component_types_list',
  'crm_admin_component_type_read',
  'crm_admin_component_type_options',
  'crm_admin_field_types_list',
] as const

/** The arguments each tool needs to answer on this app — the parametrised ones name `button`. */
const ARGS_OF: Readonly<Record<(typeof DESIGN_TOOLS)[number], Record<string, unknown>>> = {
  crm_admin_design_system_json: {},
  crm_admin_design_system_markdown: {},
  crm_admin_design_system_specimen_rows: {},
  crm_admin_design_system_shares_list: {},
  crm_admin_design_system_tokens: {},
  crm_admin_design_system_guidance: {},
  crm_admin_design_system_coverage: {},
  crm_admin_design_system_exports: {},
  crm_admin_design_system_usage: {},
  crm_admin_design_system_brand: {},
  crm_admin_design_system_zones: {},
  crm_admin_design_system_type_ladder: {},
  crm_admin_component_types_list: {},
  crm_admin_component_type_read: { type: 'button' },
  crm_admin_component_type_options: { type: 'button' },
  crm_admin_field_types_list: {},
}

const SIGNATURE = '#6b7f5e'
const DARK_BACKGROUND = '#0b0b0c'

/**
 * The class-provenance read, which is not offered; and a name no build ever offered, to compare
 * its refusal with.
 */
const RETIRED_PROVENANCE_TOOL = 'crm_admin_design_system_provenance'
const NEVER_EXISTED_TOOL = 'crm_admin_design_system_never_existed'

/** The three bundle reads. The zip itself is binary and has no tool. */
const BUNDLE_TOOLS = [
  'crm_admin_design_system_bundle',
  'crm_admin_design_system_bundle_file',
  'crm_admin_design_system_css',
] as const

/** Whether a bundle file is text the per-file read answers, rather than a binary one. */
const isText = (mediaType: string): boolean =>
  mediaType.startsWith('text/') || mediaType === 'application/json'
const PREFER_RULE = 'Lead a call to action with its verb.'

/**
 * A CRM whose operator declared a palette with a dark variant, a logo with a
 * dark variant, principles, a voice and two zones, and whose home page writes
 * one button nested in a container.
 */
const DESIGN_APP = {
  name: 'crm',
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
  design: {
    principles: ['Say the mechanism, not the adjective.'],
    voice: { prefer: [PREFER_RULE], avoid: ['Never say simply.'] },
    colors: { signature: SIGNATURE, background: '#fbfaf7' },
    darkColors: { background: '#0b0b0c' },
    logo: {
      src: '/logo.svg',
      srcDark: '/logo-dark.svg',
      alt: 'Acme CRM',
      clearSpace: 'The height of the mark on every side.',
      minWidth: '96px',
      misuse: ['Never recolour the mark.'],
    },
    zones: [
      { pattern: '/blog/*', zone: 'marketing', voice: { avoid: ['No jargon above the fold.'] } },
      { pattern: '/app/*', zone: 'product' },
    ],
  },
  pages: [
    {
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Acme CRM', description: 'Invoices without the spreadsheet.' },
      components: [
        {
          type: 'container',
          children: [{ type: 'button', label: 'Start a free trial' }],
        },
      ],
    },
  ],
} as const

test.describe('US-AI-MCP-SERVER-ADMIN-PARITY-DESIGN-SYSTEM: Design system reads', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-ADMINP-DESIGN-SYSTEM-001: an admin credential is offered the sixteen design system read tools, each read-only, and no share action',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: the CRM with a declared design and MCP on
      await startServerWithSchema(DESIGN_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })

      // WHEN: the admin credential lists its tools
      await mcpClient.connect('http', asApiKey(adminKey))
      const { tools } = await mcpClient.listTools()

      // THEN: the sixteen design reads are offered, each read-only, non-destructive, idempotent
      expectAdminOffered(mcpClient, tools, DESIGN_TOOLS)

      // AND: neither minting nor revoking a public share is mirrored
      expect(
        tools
          .map((tool) => tool.name)
          .filter((name) => /share_(create|mint|revoke|delete)/.test(name))
      ).toEqual([])
    }
  )

  test(
    'APP-AI-MCP-ADMINP-DESIGN-SYSTEM-002: the design system document answers the token document the export endpoint answers, and its flat rows on request',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page, startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: a declared signature colour
      await startServerWithSchema(DESIGN_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads the design system document
      const document = decodeOrThrow(designSystemDocumentSchema)(
        await callJson(mcpClient, 'crm_admin_design_system_json')
      )

      // THEN: it is the JSON export endpoint document, key for key
      const fromRoute = await (await page.request.get('/api/admin/design-system.json')).json()
      expect(document).toEqual(decodeOrThrow(designSystemDocumentSchema)(fromRoute))

      // WHEN: the admin asks for the same tokens as flat rows
      const flat = decodeOrThrow(flatTokensResponseSchema)(
        await callJson(mcpClient, 'crm_admin_design_system_json', { flat: true })
      )

      // THEN: the declared signature colour is one of the rows
      expect(flat.items.map((row) => row.path)).toContain('color.signature')
      expect(flat.total).toBe(flat.items.length)
    }
  )

  test(
    'APP-AI-MCP-ADMINP-DESIGN-SYSTEM-003: the design system markdown answers the markdown export byte for byte',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page, startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: a declared design with a voice
      await startServerWithSchema(DESIGN_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads the design system as markdown
      const markdown = textOf(await mcpClient.callTool('crm_admin_design_system_markdown', {}))

      // THEN: it carries the declared voice rule
      expect(markdown).toContain(PREFER_RULE)

      // AND: it is the markdown export endpoint text, byte for byte
      const fromRoute = await (await page.request.get('/api/admin/design-system.md')).text()
      expect(markdown).toBe(fromRoute)
    }
  )

  test(
    'APP-AI-MCP-ADMINP-DESIGN-SYSTEM-004: the specimen rows answer the capped and paged fixture the specimen endpoint answers',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page, startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: the CRM
      await startServerWithSchema(DESIGN_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))
      type SpecimenPage = { readonly items: ReadonlyArray<unknown>; readonly total: number }

      // WHEN: the admin caps the fixture at three rows
      const capped = (await callJson(mcpClient, 'crm_admin_design_system_specimen_rows', {
        rows: 3,
      })) as SpecimenPage

      // THEN: three rows, counted as three
      expect([capped.items.length, capped.total]).toEqual([3, 3])

      // WHEN: the admin reads the second page of one row out of those three
      const second = (await callJson(mcpClient, 'crm_admin_design_system_specimen_rows', {
        rows: 3,
        page: 2,
        limit: 1,
      })) as SpecimenPage

      // THEN: the second row of the capped window
      expect(second.items).toEqual([capped.items[1]])

      // AND: the specimen endpoint answers the same page — one registry entry
      // serves both, so parity is the contract
      const fromRoute = await (
        await page.request.get('/api/admin/design-system/specimen-rows?rows=3&page=2&limit=1')
      ).json()
      expect(second).toEqual(fromRoute)
    }
  )

  test(
    'APP-AI-MCP-ADMINP-DESIGN-SYSTEM-005: the shares list answers each live public share by id and date and never its link',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page, startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: the admin minted one public share of the design system
      await startServerWithSchema(DESIGN_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      const minted = (await (
        await page.request.post('/api/admin/design-system/shares')
      ).json()) as { readonly id: string; readonly token: string; readonly url: string }
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin lists the shares
      const result = await mcpClient.callTool('crm_admin_design_system_shares_list', {})
      const shares = JSON.parse(textOf(result)) as {
        readonly items: ReadonlyArray<{ readonly id: string; readonly createdAt: string }>
        readonly total: number
      }

      // THEN: the one share, by its id
      expect(shares.items.map((share) => share.id)).toEqual([minted.id])
      expect(shares.total).toBe(1)

      // AND: its token and public URL are nowhere in the answer — the URL is the token
      expect(JSON.stringify(result)).not.toContain(minted.token)
      expect(JSON.stringify(result)).not.toContain(minted.url)
    }
  )

  test(
    'APP-AI-MCP-ADMINP-DESIGN-SYSTEM-006: the tokens read answers the resolved colour tokens and marks the ones the operator declared',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: two declared colours over the platform palette
      await startServerWithSchema(DESIGN_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads the colour tokens
      const tokens = decodeOrThrow(designTokenFacetResponseSchema)(
        await callJson(mcpClient, 'crm_admin_design_system_tokens', { group: 'color' })
      )

      // THEN: only colour tokens, the two declared ones marked overridden
      expect(tokens.items.every((row) => row.path.startsWith('color.'))).toBe(true)
      for (const path of ['color.signature', 'color.background']) {
        expect(tokens.items.find((row) => row.path === path)?.overridden, path).toBe(true)
      }

      // AND: the platform defaults still show, marked inherited
      expect(tokens.items.some((row) => row.inherited)).toBe(true)
    }
  )

  test(
    'APP-AI-MCP-ADMINP-DESIGN-SYSTEM-007: the guidance read answers the declared voice rules of one kind, and an unknown kind is refused',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: one preferred and one avoided voice rule
      await startServerWithSchema(DESIGN_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads the preferred voice rules
      const prefer = decodeOrThrow(guidanceListResponseSchema)(
        await callJson(mcpClient, 'crm_admin_design_system_guidance', { kind: 'voice.prefer' })
      )

      // THEN: the declared rule, and not the avoided one
      expect(prefer.items.map((row) => row.instruction)).toEqual([PREFER_RULE])

      // WHEN: the admin asks for a kind of guidance that does not exist
      const refused = await mcpClient.callToolRaw('crm_admin_design_system_guidance', {
        kind: 'voice.forbid',
      })

      // THEN: refused as invalid arguments, as the route refuses it
      expect(rpcErrorOf(refused)).toBeDefined()
      expect(JSON.stringify(refused)).not.toContain(PREFER_RULE)
    }
  )

  test(
    'APP-AI-MCP-ADMINP-DESIGN-SYSTEM-008: the coverage read answers which design layers the operator declared and which run on defaults',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: a palette with a dark variant and principles, but no type scale
      await startServerWithSchema(DESIGN_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads the coverage
      const coverage = decodeOrThrow(designCoverageResponseSchema)(
        await callJson(mcpClient, 'crm_admin_design_system_coverage')
      )
      const rowFor = (key: string) => coverage.items.find((row) => row.key === key)

      // THEN: the declared layers say so, and the type scale runs on defaults
      expect(rowFor('color-scheme')?.declared).toBe(true)
      expect(rowFor('principles')?.declared).toBe(true)
      expect(rowFor('type-scale')?.declared).toBe(false)
      expect(coverage.declared).toBe(coverage.items.filter((row) => row.declared).length)
    }
  )

  test(
    'APP-AI-MCP-ADMINP-DESIGN-SYSTEM-009: the exports read answers the size of each export, measured against the markdown it hands over',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: the declared design
      await startServerWithSchema(DESIGN_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads the exports ledger and the markdown export itself
      const exports = decodeOrThrow(designSystemExportsResponseSchema)(
        await callJson(mcpClient, 'crm_admin_design_system_exports')
      )
      const markdown = textOf(await mcpClient.callTool('crm_admin_design_system_markdown', {}))

      // THEN: both formats are listed
      expect(exports.items.map((row) => row.format).sort()).toEqual(['json', 'md'])

      // AND: the markdown row measures the markdown actually served
      const md = exports.items.find((row) => row.format === 'md')!
      expect(md.bytes).toBe(new TextEncoder().encode(markdown).length)
      expect(md.lines).toBe(markdown.split('\n').length)
    }
  )

  test(
    'APP-AI-MCP-ADMINP-DESIGN-SYSTEM-010: the usage read answers the routes that write a component type, nested ones included',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: a home page whose only button is nested in a container
      await startServerWithSchema(DESIGN_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads where buttons are used
      const usage = decodeOrThrow(usageResponseSchema)(
        await callJson(mcpClient, 'crm_admin_design_system_usage', { name: 'button' })
      )

      // THEN: the home page writes one
      const button = usage.items.find((row) => row.name === 'button')
      expect(button?.routes).toEqual(['/'])
      expect(button?.count).toBeGreaterThanOrEqual(1)
    }
  )

  test(
    'APP-AI-MCP-ADMINP-DESIGN-SYSTEM-011: the brand read answers the declared logo in its light and dark variants',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: a logo with a dark variant
      await startServerWithSchema(DESIGN_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads the brand facet
      const brand = decodeOrThrow(brandFacetResponseSchema)(
        await callJson(mcpClient, 'crm_admin_design_system_brand')
      )

      // THEN: one row per variant, each carrying the declared alt text
      expect(brand.items.map((row) => row.variant)).toEqual(['light', 'dark'])
      expect(brand.items.map((row) => row.alt)).toEqual(['Acme CRM', 'Acme CRM'])
    }
  )

  test(
    'APP-AI-MCP-ADMINP-DESIGN-SYSTEM-012: the zones read answers each declared route zone and whether it overrides the voice',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: a marketing zone and a product zone
      await startServerWithSchema(DESIGN_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads the zones
      const zones = decodeOrThrow(designZonesResponseSchema)(
        await callJson(mcpClient, 'crm_admin_design_system_zones')
      )

      // THEN: both zones, by pattern, and only the marketing one overrides the voice
      expect(zones.items.map((row) => [row.pattern, row.zone])).toEqual(
        expect.arrayContaining([
          ['/blog/*', 'marketing'],
          ['/app/*', 'product'],
        ])
      )
      expect(zones.items.find((row) => row.zone === 'marketing')?.hasVoiceOverride).toBe(true)
      expect(zones.items.find((row) => row.zone === 'product')?.hasVoiceOverride).toBe(false)
    }
  )

  test(
    'APP-AI-MCP-ADMINP-DESIGN-SYSTEM-013: the type ladder read answers the type scale steps the type ladder endpoint answers',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page, startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: the CRM
      await startServerWithSchema(DESIGN_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads the type ladder
      const ladder = decodeOrThrow(typeLadderResponseSchema)(
        await callJson(mcpClient, 'crm_admin_design_system_type_ladder')
      )

      // THEN: a ladder of several steps, the same the endpoint answers
      expect(ladder.items.length).toBeGreaterThan(3)
      const fromRoute = await (
        await page.request.get('/api/admin/design-system/type-ladder')
      ).json()
      expect(ladder).toEqual(decodeOrThrow(typeLadderResponseSchema)(fromRoute))
    }
  )

  test(
    'APP-AI-MCP-ADMINP-DESIGN-SYSTEM-014: the class provenance read is not offered, and calling it by name is refused as for an unknown tool',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: the CRM, whose home page writes a button
      await startServerWithSchema(DESIGN_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin lists its tools
      const { tools } = await mcpClient.listTools()
      const names = tools.map((tool) => tool.name)

      // THEN: the design reads are offered — the POSITIVE CONTROL, so an empty list cannot
      // satisfy the absence below
      expectAdminOffered(mcpClient, tools, DESIGN_TOOLS)

      // AND: a class-provenance read is not among them: shadcn/ui is the design system.
      expect(names).not.toContain(RETIRED_PROVENANCE_TOOL)

      // WHEN: it is called by name anyway, beside a tool that never existed
      const retired = rpcErrorOf(
        await mcpClient.callToolRaw(RETIRED_PROVENANCE_TOOL, { type: 'button' })
      )
      const neverExisted = rpcErrorOf(
        await mcpClient.callToolRaw(NEVER_EXISTED_TOOL, { type: 'button' })
      )

      // THEN: both are refused, the same way but for the name they echo
      expect(retired).toBeDefined()
      expect(retired?.code).toBe(neverExisted?.code)
      expect(retired?.message.replaceAll(RETIRED_PROVENANCE_TOOL, '<tool>')).toBe(
        neverExisted?.message.replaceAll(NEVER_EXISTED_TOOL, '<tool>')
      )
    }
  )

  test(
    'APP-AI-MCP-ADMINP-DESIGN-SYSTEM-015: the component types list answers the catalogue with its categories, the container and the button among them',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: the CRM
      await startServerWithSchema(DESIGN_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads the component type catalogue
      const catalogue = decodeOrThrow(componentTypeListResponseSchema)(
        await callJson(mcpClient, 'crm_admin_component_types_list')
      )

      // THEN: the two types the home page writes are catalogued, under a category each
      const types = catalogue.items.map((item) => item.type)
      expect(types).toEqual(expect.arrayContaining(['button', 'container']))
      expect(catalogue.total).toBe(catalogue.items.length)
      expect(catalogue.categories.length).toBeGreaterThan(0)
    }
  )

  test(
    'APP-AI-MCP-ADMINP-DESIGN-SYSTEM-016: reading one component type answers its catalogue entry and the routes of this app that write it',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: a home page writing one nested button
      await startServerWithSchema(DESIGN_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads the button type
      const button = decodeOrThrow(componentTypeDetailSchema)(
        await callJson(mcpClient, 'crm_admin_component_type_read', { type: 'button' })
      )

      // THEN: the button, written on exactly one route of this app, the home page
      expect(button.type).toBe('button')
      expect(button.pageCount).toBe(1)
      expect(button.routes.map((row) => row.route)).toEqual(['/'])
    }
  )

  test(
    'APP-AI-MCP-ADMINP-DESIGN-SYSTEM-017: the component type options answer the options a type takes, counted',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: the CRM
      await startServerWithSchema(DESIGN_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads the options of the button type
      const options = decodeOrThrow(componentTypeOptionsResponseSchema)(
        await callJson(mcpClient, 'crm_admin_component_type_options', { type: 'button' })
      )

      // THEN: the button options, counted
      expect(options.type).toBe('button')
      expect(options.items.length).toBeGreaterThan(0)
      expect(options.total).toBeGreaterThanOrEqual(options.items.length)
    }
  )

  test(
    'APP-AI-MCP-ADMINP-DESIGN-SYSTEM-018: the field types list answers every table field type, the two this app uses among them',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: an invoices table with a single-line text and a decimal field
      await startServerWithSchema(DESIGN_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads the field type catalogue
      const fieldTypes = decodeOrThrow(fieldTypeListResponseSchema)(
        await callJson(mcpClient, 'crm_admin_field_types_list')
      )

      // THEN: both field types the invoices table uses are catalogued
      expect(fieldTypes.items.map((item) => item.type)).toEqual(
        expect.arrayContaining(['single-line-text', 'decimal'])
      )
      expect(fieldTypes.total).toBe(fieldTypes.items.length)
    }
  )

  test(
    'APP-AI-MCP-ADMINP-DESIGN-SYSTEM-019: an uncatalogued component type and a malformed one get the same not-found error from the type and options reads',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: the CRM
      await startServerWithSchema(DESIGN_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads a type the catalogue does not list, then a malformed name
      // THEN: the type read answers the same not-found error for both
      expectIndistinguishableNotFound(
        await mcpClient.callToolRaw('crm_admin_component_type_read', { type: 'carousel-3d' }),
        await mcpClient.callToolRaw('crm_admin_component_type_read', { type: '../button' })
      )

      // AND: so does the options read
      expectIndistinguishableNotFound(
        await mcpClient.callToolRaw('crm_admin_component_type_options', { type: 'carousel-3d' }),
        await mcpClient.callToolRaw('crm_admin_component_type_options', { type: '../button' })
      )
    }
  )

  test(
    'APP-AI-MCP-ADMINP-DESIGN-SYSTEM-020: member and viewer credentials are not offered the design system reads and are refused by name',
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
      await startServerWithSchema(DESIGN_APP, { env: { MCP_ENABLED: 'true' } })
      const keys = await mintLesserKeys({
        createAuthenticatedMember,
        createAuthenticatedViewer,
        createApiKey,
      })
      const { adminId } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })

      // WHEN: each lesser credential lists its tools and calls every design read by name
      // THEN: none is offered, every call is refused, and no refusal carries the declared design
      await expectHiddenAndRefusedForLesserRoles(mcpClient, keys, {
        calls: DESIGN_TOOLS.map((name) => [name, ARGS_OF[name]] as const),
        positiveControl: 'crm_invoices_list',
        secrets: [SIGNATURE, PREFER_RULE, 'Acme CRM'],
      })

      // AND: no read was recorded
      expect(await readAuditOf(page.request, adminId)).toEqual([])
    }
  )

  test(
    'APP-AI-MCP-ADMINP-DESIGN-SYSTEM-021: the two exports and the component catalogue write the event their endpoints write, over MCP, and the thirteen others write none',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page, startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: the admin connected
      await startServerWithSchema(DESIGN_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminId, adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin calls each of the sixteen design reads once
      for (const name of DESIGN_TOOLS) {
        await mcpClient.callTool(name, ARGS_OF[name])
      }

      // THEN: three design read events — the JSON export, the markdown export and
      // the component catalogue — every one stamped as an MCP read
      const audit = await readAuditOf(page.request, adminId)
      expect(audit.map((entry) => [entry.action, entry.transport])).toEqual([
        ['config.design.queried', 'mcp'],
        ['config.design.queried', 'mcp'],
        ['config.design.queried', 'mcp'],
      ])
    }
  )

  test(
    'APP-AI-MCP-ADMINP-DESIGN-SYSTEM-022: the design system document takes a mode and answers the dark document the export endpoint answers',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page, startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: the CRM, whose operator declared a dark background
      await startServerWithSchema(DESIGN_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads the document in dark mode
      const dark = decodeOrThrow(designSystemDocumentSchema)(
        await callJson(mcpClient, 'crm_admin_design_system_json', { mode: 'dark' })
      )

      // THEN: it carries the declared dark background
      const colours = (dark as unknown as Record<string, unknown>)['color'] as Record<
        string,
        { readonly $value: { readonly hex?: string } }
      >
      expect(colours['background']?.$value.hex).toBe(DARK_BACKGROUND)

      // AND: it is the dark document the endpoint answers, key for key
      const fromRoute = await (
        await page.request.get('/api/admin/design-system.json?mode=dark')
      ).json()
      expect(dark).toEqual(decodeOrThrow(designSystemDocumentSchema)(fromRoute))

      // AND: an unknown mode is refused rather than read as light
      const unknown = await mcpClient.callToolRaw('crm_admin_design_system_json', { mode: 'sepia' })
      const refused = rpcErrorOf(unknown)
      const result = 'result' in unknown ? unknown.result : undefined
      expect(refused !== undefined || result?.isError === true).toBe(true)
    }
  )

  test(
    'APP-AI-MCP-ADMINP-DESIGN-SYSTEM-023: the bundle read answers the bundle manifest the bundle endpoint answers, and is offered read-only to an admin alone',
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
      await startServerWithSchema(DESIGN_APP, { env: { MCP_ENABLED: 'true' } })
      const keys = await mintLesserKeys({
        createAuthenticatedMember,
        createAuthenticatedViewer,
        createApiKey,
      })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })

      // WHEN/THEN: neither lesser credential is offered the bundle reads, and
      // calling one by name is refused without leaking the design
      await expectHiddenAndRefusedForLesserRoles(mcpClient, keys, {
        calls: [
          ['crm_admin_design_system_bundle', {}],
          ['crm_admin_design_system_bundle_file', { path: 'css/theme.css' }],
          ['crm_admin_design_system_css', {}],
        ],
        positiveControl: 'crm_invoices_list',
        secrets: [SIGNATURE, PREFER_RULE],
      })

      // WHEN: the admin lists its tools
      await mcpClient.connect('http', asApiKey(adminKey))
      const { tools } = await mcpClient.listTools()

      // THEN: the three bundle reads are offered, each read-only
      expectAdminOffered(mcpClient, tools, BUNDLE_TOOLS)

      // AND: the bundle read answers the manifest the endpoint answers
      const manifest = decodeOrThrow(designSystemBundleManifestSchema)(
        await callJson(mcpClient, 'crm_admin_design_system_bundle')
      )
      expect(manifest.app.name).toBe('crm')
      const fromRoute = await (await page.request.get('/api/admin/design-system/bundle')).json()
      expect(manifest).toEqual(decodeOrThrow(designSystemBundleManifestSchema)(fromRoute))
    }
  )

  test(
    'APP-AI-MCP-ADMINP-DESIGN-SYSTEM-024: the bundle file read answers one text file byte for byte, and a binary file and a climbing path get the same not-found error',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page, startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: the admin connected, and the bundle's own list of files
      await startServerWithSchema(DESIGN_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))
      const manifest = decodeOrThrow(designSystemBundleManifestSchema)(
        await callJson(mcpClient, 'crm_admin_design_system_bundle')
      )

      // WHEN: the admin reads the theme stylesheet file by file
      const theme = textOf(
        await mcpClient.callTool('crm_admin_design_system_bundle_file', { path: 'css/theme.css' })
      )

      // THEN: it is the endpoint's answer for that path, byte for byte, and
      // carries the dark block an assistant needs to paint dark mode
      const fromRoute = await (
        await page.request.get('/api/admin/design-system/bundle/file?path=css%2Ftheme.css')
      ).text()
      expect(theme).toBe(fromRoute)
      expect(theme).toMatch(/\.dark\b/)

      // WHEN: a binary file of the bundle is asked for, and a path that climbs out
      const binary = manifest.files.find((file) => !isText(file.mediaType))
      expect(binary, 'the bundle holds no binary file to refuse').toBeDefined()

      // THEN: both get the same not-found error a typo gets — base64 in a tool
      // result is a payload nobody can use, and a distinct answer would let the
      // read probe what exists
      const typo = await mcpClient.callToolRaw('crm_admin_design_system_bundle_file', {
        path: 'tokens/nope.tokens.json',
      })
      expectIndistinguishableNotFound(
        typo,
        await mcpClient.callToolRaw('crm_admin_design_system_bundle_file', {
          path: binary?.path ?? 'fonts/missing.woff2',
        })
      )
      expectIndistinguishableNotFound(
        typo,
        await mcpClient.callToolRaw('crm_admin_design_system_bundle_file', { path: '../app.ts' })
      )
    }
  )

  test(
    'APP-AI-MCP-ADMINP-DESIGN-SYSTEM-025: the stylesheet read answers the theme CSS the stylesheet endpoint answers, byte for byte',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page, startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: the CRM, whose operator declared a dark background
      await startServerWithSchema(DESIGN_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads the stylesheet
      const css = textOf(await mcpClient.callTool('crm_admin_design_system_css', {}))

      // THEN: it is the endpoint's stylesheet, byte for byte
      const fromRoute = await (await page.request.get('/api/admin/design-system.css')).text()
      expect(css).toBe(fromRoute)

      // AND: it paints the declared dark background under `.dark`
      expect(css).toMatch(/\.dark\b/)
      expect(css.toLowerCase()).toContain(DARK_BACKGROUND)
    }
  )

  test(
    'APP-AI-MCP-ADMINP-DESIGN-SYSTEM-026: the bundle and stylesheet reads write the event their endpoints write, stamped as MCP reads, and the bundle file read writes none',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page, startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: the admin connected
      await startServerWithSchema(DESIGN_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminId, adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin walks the bundle file by file, three text files of it
      for (const path of ['css/theme.css', 'tokens/base.tokens.json', 'DESIGN.md']) {
        textOf(await mcpClient.callTool('crm_admin_design_system_bundle_file', { path }))
      }

      // THEN: no read is recorded. The walk reads a bundle the manifest read
      // hands over; one row per file would bury that handover in the trail.
      expect(await readAuditOf(page.request, adminId)).toEqual([])

      // WHEN: the admin reads the manifest and the stylesheet once each
      await callJson(mcpClient, 'crm_admin_design_system_bundle')
      textOf(await mcpClient.callTool('crm_admin_design_system_css', {}))

      // THEN: two design read events, one per handover, each stamped as an MCP
      // read. They are the positive control for the absence above.
      const audit = await readAuditOf(page.request, adminId)
      expect(audit.map((entry) => [entry.action, entry.transport])).toEqual([
        ['config.design.queried', 'mcp'],
        ['config.design.queried', 'mcp'],
      ])
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-ADMINP-DESIGN-SYSTEM-REGRESSION: an assistant reads the operator design system over MCP while member and viewer credentials see none of it',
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
      // GIVEN: member and viewer keys, then the admin, who mints one public share
      await startServerWithSchema(DESIGN_APP, { env: { MCP_ENABLED: 'true' } })
      const keys = await mintLesserKeys({
        createAuthenticatedMember,
        createAuthenticatedViewer,
        createApiKey,
      })
      const { adminId, adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      const minted = (await (
        await page.request.post('/api/admin/design-system/shares')
      ).json()) as { readonly id: string; readonly token: string }

      await test.step('APP-AI-MCP-ADMINP-DESIGN-SYSTEM-020: member and viewer credentials are not offered the design system reads', async () => {
        await expectHiddenAndRefusedForLesserRoles(mcpClient, keys, {
          calls: [
            ['crm_admin_design_system_json', {}],
            ['crm_admin_component_type_read', { type: 'button' }],
          ],
          positiveControl: 'crm_invoices_list',
          secrets: [SIGNATURE],
        })
      })

      await mcpClient.connect('http', asApiKey(adminKey))

      await test.step('APP-AI-MCP-ADMINP-DESIGN-SYSTEM-001: an admin credential is offered the sixteen design system read tools', async () => {
        const { tools } = await mcpClient.listTools()
        expectAdminOffered(mcpClient, tools, DESIGN_TOOLS)
      })

      await test.step('APP-AI-MCP-ADMINP-DESIGN-SYSTEM-002: the design system document answers its flat rows on request', async () => {
        const flat = decodeOrThrow(flatTokensResponseSchema)(
          await callJson(mcpClient, 'crm_admin_design_system_json', { flat: true })
        )
        expect(flat.items.map((row) => row.path)).toContain('color.signature')
      })

      const markdown = textOf(await mcpClient.callTool('crm_admin_design_system_markdown', {}))

      await test.step('APP-AI-MCP-ADMINP-DESIGN-SYSTEM-003: the design system markdown carries the declared voice', async () => {
        expect(markdown).toContain(PREFER_RULE)
      })

      await test.step('APP-AI-MCP-ADMINP-DESIGN-SYSTEM-004: the specimen rows answer the capped fixture', async () => {
        const capped = (await callJson(mcpClient, 'crm_admin_design_system_specimen_rows', {
          rows: 3,
        })) as { readonly total: number }
        expect(capped.total).toBe(3)
      })

      await test.step('APP-AI-MCP-ADMINP-DESIGN-SYSTEM-005: the shares list answers the live share and never its link', async () => {
        const result = await mcpClient.callTool('crm_admin_design_system_shares_list', {})
        expect(textOf(result)).toContain(minted.id)
        expect(JSON.stringify(result)).not.toContain(minted.token)
      })

      await test.step('APP-AI-MCP-ADMINP-DESIGN-SYSTEM-006: the tokens read marks the declared colours', async () => {
        const tokens = decodeOrThrow(designTokenFacetResponseSchema)(
          await callJson(mcpClient, 'crm_admin_design_system_tokens', { group: 'color' })
        )
        expect(tokens.items.find((row) => row.path === 'color.signature')?.overridden).toBe(true)
      })

      await test.step('APP-AI-MCP-ADMINP-DESIGN-SYSTEM-007: the guidance read answers the declared voice rules of one kind', async () => {
        const prefer = decodeOrThrow(guidanceListResponseSchema)(
          await callJson(mcpClient, 'crm_admin_design_system_guidance', { kind: 'voice.prefer' })
        )
        expect(prefer.items.map((row) => row.instruction)).toEqual([PREFER_RULE])
      })

      await test.step('APP-AI-MCP-ADMINP-DESIGN-SYSTEM-008: the coverage read answers which layers were declared', async () => {
        const coverage = decodeOrThrow(designCoverageResponseSchema)(
          await callJson(mcpClient, 'crm_admin_design_system_coverage')
        )
        expect(coverage.items.find((row) => row.key === 'type-scale')?.declared).toBe(false)
      })

      await test.step('APP-AI-MCP-ADMINP-DESIGN-SYSTEM-009: the exports read measures the markdown it hands over', async () => {
        const exports = decodeOrThrow(designSystemExportsResponseSchema)(
          await callJson(mcpClient, 'crm_admin_design_system_exports')
        )
        expect(exports.items.find((row) => row.format === 'md')?.bytes).toBe(
          new TextEncoder().encode(markdown).length
        )
      })

      await test.step('APP-AI-MCP-ADMINP-DESIGN-SYSTEM-010: the usage read answers the routes that write a type', async () => {
        const usage = decodeOrThrow(usageResponseSchema)(
          await callJson(mcpClient, 'crm_admin_design_system_usage', { name: 'button' })
        )
        expect(usage.items.find((row) => row.name === 'button')?.routes).toEqual(['/'])
      })

      await test.step('APP-AI-MCP-ADMINP-DESIGN-SYSTEM-011: the brand read answers the logo variants', async () => {
        const brand = decodeOrThrow(brandFacetResponseSchema)(
          await callJson(mcpClient, 'crm_admin_design_system_brand')
        )
        expect(brand.items.map((row) => row.variant)).toEqual(['light', 'dark'])
      })

      await test.step('APP-AI-MCP-ADMINP-DESIGN-SYSTEM-012: the zones read answers each declared zone', async () => {
        const zones = decodeOrThrow(designZonesResponseSchema)(
          await callJson(mcpClient, 'crm_admin_design_system_zones')
        )
        expect(zones.items.map((row) => row.zone)).toEqual(
          expect.arrayContaining(['marketing', 'product'])
        )
      })

      await test.step('APP-AI-MCP-ADMINP-DESIGN-SYSTEM-013: the type ladder read answers the type scale steps', async () => {
        const ladder = decodeOrThrow(typeLadderResponseSchema)(
          await callJson(mcpClient, 'crm_admin_design_system_type_ladder')
        )
        expect(ladder.items.length).toBeGreaterThan(3)
      })

      await test.step('APP-AI-MCP-ADMINP-DESIGN-SYSTEM-014: the class provenance read is not offered and is refused as an unknown tool', async () => {
        const { tools } = await mcpClient.listTools()
        expect(tools.map((tool) => tool.name)).not.toContain(RETIRED_PROVENANCE_TOOL)
        const retired = rpcErrorOf(
          await mcpClient.callToolRaw(RETIRED_PROVENANCE_TOOL, { type: 'button' })
        )
        const neverExisted = rpcErrorOf(
          await mcpClient.callToolRaw(NEVER_EXISTED_TOOL, { type: 'button' })
        )
        expect(retired).toBeDefined()
        expect(retired?.code).toBe(neverExisted?.code)
      })

      await test.step('APP-AI-MCP-ADMINP-DESIGN-SYSTEM-015: the component types list answers the catalogue', async () => {
        const catalogue = decodeOrThrow(componentTypeListResponseSchema)(
          await callJson(mcpClient, 'crm_admin_component_types_list')
        )
        expect(catalogue.items.map((item) => item.type)).toContain('button')
      })

      await test.step('APP-AI-MCP-ADMINP-DESIGN-SYSTEM-016: reading one component type answers the routes that write it', async () => {
        const button = decodeOrThrow(componentTypeDetailSchema)(
          await callJson(mcpClient, 'crm_admin_component_type_read', { type: 'button' })
        )
        expect(button.routes.map((row) => row.route)).toEqual(['/'])
      })

      await test.step('APP-AI-MCP-ADMINP-DESIGN-SYSTEM-017: the component type options answer the options a type takes', async () => {
        const options = decodeOrThrow(componentTypeOptionsResponseSchema)(
          await callJson(mcpClient, 'crm_admin_component_type_options', { type: 'button' })
        )
        expect(options.items.length).toBeGreaterThan(0)
      })

      await test.step('APP-AI-MCP-ADMINP-DESIGN-SYSTEM-018: the field types list answers every table field type', async () => {
        const fieldTypes = decodeOrThrow(fieldTypeListResponseSchema)(
          await callJson(mcpClient, 'crm_admin_field_types_list')
        )
        expect(fieldTypes.items.map((item) => item.type)).toContain('decimal')
      })

      await test.step('APP-AI-MCP-ADMINP-DESIGN-SYSTEM-019: an uncatalogued component type and a malformed one get the same not-found error', async () => {
        expectIndistinguishableNotFound(
          await mcpClient.callToolRaw('crm_admin_component_type_read', { type: 'carousel-3d' }),
          await mcpClient.callToolRaw('crm_admin_component_type_read', { type: '../button' })
        )
      })

      await test.step('APP-AI-MCP-ADMINP-DESIGN-SYSTEM-021: the two exports and the component catalogue write their endpoint events over MCP', async () => {
        const audit = await readAuditOf(page.request, adminId)
        expect(audit.map((entry) => [entry.action, entry.transport])).toEqual([
          ['config.design.queried', 'mcp'],
          ['config.design.queried', 'mcp'],
          ['config.design.queried', 'mcp'],
        ])
      })

      // After the audit step: each document read writes the design read event.
      await test.step('APP-AI-MCP-ADMINP-DESIGN-SYSTEM-022: the design system document takes a mode and answers the dark document', async () => {
        const dark = decodeOrThrow(designSystemDocumentSchema)(
          await callJson(mcpClient, 'crm_admin_design_system_json', { mode: 'dark' })
        )
        const colours = (dark as unknown as Record<string, unknown>)['color'] as Record<
          string,
          { readonly $value: { readonly hex?: string } }
        >
        expect(colours['background']?.$value.hex).toBe(DARK_BACKGROUND)
        const unknown = await mcpClient.callToolRaw('crm_admin_design_system_json', {
          mode: 'sepia',
        })
        const result = 'result' in unknown ? unknown.result : undefined
        expect(rpcErrorOf(unknown) !== undefined || result?.isError === true).toBe(true)
      })

      await test.step('APP-AI-MCP-ADMINP-DESIGN-SYSTEM-023: the bundle read answers the manifest the bundle endpoint answers', async () => {
        const { tools } = await mcpClient.listTools()
        expectAdminOffered(mcpClient, tools, BUNDLE_TOOLS)
        const manifest = decodeOrThrow(designSystemBundleManifestSchema)(
          await callJson(mcpClient, 'crm_admin_design_system_bundle')
        )
        const fromRoute = await (await page.request.get('/api/admin/design-system/bundle')).json()
        expect(manifest).toEqual(decodeOrThrow(designSystemBundleManifestSchema)(fromRoute))
      })

      await test.step('APP-AI-MCP-ADMINP-DESIGN-SYSTEM-024: the bundle file read answers a text file, and a climbing path is not found', async () => {
        const theme = textOf(
          await mcpClient.callTool('crm_admin_design_system_bundle_file', { path: 'css/theme.css' })
        )
        expect(theme).toMatch(/\.dark\b/)
        expectIndistinguishableNotFound(
          await mcpClient.callToolRaw('crm_admin_design_system_bundle_file', {
            path: 'tokens/nope.tokens.json',
          }),
          await mcpClient.callToolRaw('crm_admin_design_system_bundle_file', { path: '../app.ts' })
        )
      })

      await test.step('APP-AI-MCP-ADMINP-DESIGN-SYSTEM-025: the stylesheet read is the stylesheet endpoint, byte for byte', async () => {
        const css = textOf(await mcpClient.callTool('crm_admin_design_system_css', {}))
        expect(css).toBe(await (await page.request.get('/api/admin/design-system.css')).text())
        expect(css.toLowerCase()).toContain(DARK_BACKGROUND)
      })

      await test.step('APP-AI-MCP-ADMINP-DESIGN-SYSTEM-026: the bundle file read writes no event, the bundle and stylesheet reads one MCP event each', async () => {
        const mcpReads = async () =>
          (await readAuditOf(page.request, adminId)).filter(
            (entry) => entry.action === 'config.design.queried' && entry.transport === 'mcp'
          ).length
        const before = (await readAuditOf(page.request, adminId)).length
        const mcpBefore = await mcpReads()
        for (const path of ['css/theme.css', 'tokens/base.tokens.json', 'DESIGN.md']) {
          textOf(await mcpClient.callTool('crm_admin_design_system_bundle_file', { path }))
        }
        expect(await readAuditOf(page.request, adminId)).toHaveLength(before)
        await callJson(mcpClient, 'crm_admin_design_system_bundle')
        textOf(await mcpClient.callTool('crm_admin_design_system_css', {}))
        expect(await readAuditOf(page.request, adminId)).toHaveLength(before + 2)
        expect(await mcpReads()).toBe(mcpBefore + 2)
      })
    }
  )
})
